-- 0153: 班级学情洞察（BKT，学生等权）
--
-- 教师网页端「学生学情洞察」的班级页：班级掌握度、子节点/知识点拆解、学生名单（薄弱优先）、
-- 12 周正确率趋势与 84 天练习活跃度。
--
-- 口径（与 0152 / 0138 对齐）：
--   · 权限：require_uid() + can_view_class(p_class_id)，否则 42501；
--   · 学生：profiles.class_id = p_class_id、identity='student'、can_view_student(id)；
--   · 逐学生 BKT **一次性物化**：students × lateral _my_bkt_items(uid, 365, 600)，
--     之后的 per-student / per-child / per-tag 聚合全部从这一份 CTE 派生，
--     绝不做「每桶再调一次 insight」的 36 次重放；班级侧也不做逐周掌握度回放；
--   · 班级掌握度 = 有数据学生的逐题加权掌握度的**等权平均**（0138 同哲学），
--     不是把全班的作答合并成一个 pooled item 平均；
--     参与班均的学生需达到个人样本门槛 attempts >= 5；
--   · children/tags 同样用「学生平均」，且需 >=5 名达标学生才 sufficient=true；
--   · attempted_items / coverage 来自 practice_answers 的 distinct question（窗口内），
--     不受 BKT 600 条上限截断；attempts（BKT）才来自 items；
--   · 学生最多 200 行，超出时 truncated=true；无数据/样本不足的学生排在后面。
--
-- 题目总数口径与 0152 完全一致：questions.current_published_version_id + published + live，
-- 标签用 exists(version_tags of 当前版本)，不使用 !inner。
-- 日/周边界一律北京时间；窗口 p_days 默认 90 天（夹在 30~365）。
-- 性能：真班级（约 65 人）目标 <4s；网页端用 Suspense 先出 shell。

create or replace function public.class_bkt_insight(
  p_class_id uuid,
  p_node_id uuid default null,
  p_tag_id uuid default null,
  p_days int default 90)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_days int := greatest(30, least(coalesce(p_days, 90), 365));
  v_today date := (now() at time zone 'Asia/Shanghai')::date;
  v_week_start date;
  v_class public.classes%rowtype;
  v_school_name text;
  v_node_name text;
  v_node_path text[] := '{}';
  v_tag_name text;
  v_scope_ids uuid[];
  v_aggregate jsonb;
  v_children jsonb;
  v_tags jsonb;
  v_students_json jsonb;
  v_trend jsonb;
  v_activity jsonb;
  v_student_count int := 0;
  v_student_rows_total int := 0;
  v_truncated boolean := false;
  v_caveats text[];
begin
  -- 1) 权限与班级信息
  if not public.can_view_class(p_class_id) then
    raise exception '你不能查看这个班级的学情洞察' using errcode = '42501';
  end if;
  select * into v_class from public.classes where id = p_class_id;
  if not found then
    raise exception '班级不存在' using errcode = '22023';
  end if;
  select name into v_school_name from public.schools where id = v_class.school_id;

  -- 2) 范围：节点子树 / 节点路径 / 标签名（与 0152 同口径）
  if p_node_id is not null then
    select sn.name into v_node_name
    from public.subject_nodes sn where sn.id = p_node_id;
    if not found then
      raise exception '科目节点不存在' using errcode = '22023';
    end if;

    with recursive up as (
      select sn.id, sn.parent_id, sn.name, 0 as depth
      from public.subject_nodes sn where sn.id = p_node_id
      union all
      select sn.id, sn.parent_id, sn.name, up.depth + 1
      from public.subject_nodes sn
      join up on sn.id = up.parent_id
    )
    select array_agg(up.name order by up.depth desc) into v_node_path from up;

    with recursive sub as (
      select sn.id from public.subject_nodes sn where sn.id = p_node_id
      union all
      select sn.id from public.subject_nodes sn
      join sub on sn.parent_id = sub.id
    )
    select array_agg(sub.id) into v_scope_ids from sub;
  end if;

  if p_tag_id is not null then
    select t.name::text into v_tag_name
    from public.tags t where t.id = p_tag_id;
  end if;

  -- 12 周窗口的起点：北京时间本周一（date_trunc('week') 以周一为一周首日）
  v_week_start := date_trunc('week', v_today::timestamp)::date;

  -- 3) 一次查询取全班所有聚合
  with recursive students as materialized (
    select p.user_id, p.name
    from public.profiles p
    where p.class_id = p_class_id
      and p.identity = 'student'
      and public.can_view_student(p.user_id)
  ),
  items as materialized (
    -- 每个学生只调用一次 _my_bkt_items，之后所有聚合都从这份物化结果派生
    select s.user_id, i.question_id, i.node_id, i.tag_ids, i.attempts, i.p_mastery
    from students s
    cross join lateral public._my_bkt_items(s.user_id, 365, 600) i
    where (p_node_id is null or i.node_id = any(v_scope_ids))
      and (p_tag_id is null or p_tag_id = any(i.tag_ids))
  ),
  bucket_defs as (
    select sn.id as bucket_id,
           sn.name as bucket_name,
           sn.kind::text as bucket_kind,
           0 as grp,
           sn.sort_order as sort_key,
           sn.name as name_key
    from public.subject_nodes sn
    where (p_node_id is not null and sn.parent_id = p_node_id)
       or (p_node_id is null and sn.parent_id is null)
    union all
    select sn.id, sn.name, sn.kind::text, 1, 0, sn.name
    from public.subject_nodes sn
    where sn.id = p_node_id
    union all
    select null::uuid, '未归类'::text, null::text, 2, 0, '未归类'::text
    where p_node_id is null
  ),
  bucket_walk as (
    select b.bucket_id, sn.id as node_id
    from bucket_defs b
    join public.subject_nodes sn on sn.id = b.bucket_id
    where b.grp = 0
    union all
    select w.bucket_id, sn.id
    from bucket_walk w
    join public.subject_nodes sn on sn.parent_id = w.node_id
  ),
  bucket_map as (
    select bucket_id, node_id from bucket_walk
    union all
    select bucket_id, bucket_id from bucket_defs where grp = 1
  ),
  item_rollup as (
    -- 每个学生 × 每个桶的加权掌握度
    select i.user_id,
           bm.bucket_id,
           sum(i.attempts)::int as attempts,
           sum(i.p_mastery * (1 + least(i.attempts, 3))) as weighted,
           sum(1 + least(i.attempts, 3)) as weight
    from items i
    join bucket_map bm on bm.node_id = i.node_id
    group by i.user_id, bm.bucket_id
    union all
    select i.user_id,
           null::uuid,
           sum(i.attempts)::int,
           sum(i.p_mastery * (1 + least(i.attempts, 3))),
           sum(1 + least(i.attempts, 3))
    from items i
    where i.node_id is null
    group by i.user_id
  ),
  student_item_agg as (
    -- 每个学生的整体 BKT 掌握度
    select i.user_id,
           sum(i.attempts)::int as attempts,
           sum(i.p_mastery * (1 + least(i.attempts, 3))) as weighted,
           sum(1 + least(i.attempts, 3)) as weight
    from items i
    group by i.user_id
  ),
  child_rollup as (
    -- 桶级：达标学生（attempts >= 5）的等权平均
    select r.bucket_id,
           (count(*) filter (where r.attempts >= 5))::int as sample_students,
           avg(r.weighted / r.weight) filter (where r.attempts >= 5) as mastery
    from item_rollup r
    where r.weight > 0
    group by r.bucket_id
  ),
  question_totals as (
    select q.course_node_id as node_id,
           count(*)::int as total_items
    from public.questions q
    join public.question_versions v on v.id = q.current_published_version_id
    where q.state = 'live'
      and v.status = 'published'
      and (p_node_id is null or q.course_node_id = any(v_scope_ids))
      and (p_tag_id is null or exists (
            select 1 from public.version_tags vt
            where vt.version_id = v.id and vt.tag_id = p_tag_id))
    group by q.course_node_id
  ),
  bucket_totals as (
    select b.bucket_id,
           coalesce(sum(t.total_items), 0)::int as total_items
    from bucket_defs b
    left join bucket_map bm on bm.bucket_id = b.bucket_id
    left join question_totals t on t.node_id = bm.node_id
    where b.grp in (0, 1)
    group by b.bucket_id
    union all
    select b.bucket_id, coalesce(sum(t.total_items), 0)::int
    from bucket_defs b
    left join question_totals t on t.node_id is null
    where b.grp = 2
    group by b.bucket_id
  ),
  practice_rows as materialized (
    -- 练习口径（客观题、窗口内）的逐条作答；一次物化供分子、正确率、趋势、活跃度复用。
    -- 限定 live + 当前版本 published，保证 attempted <= total。
    select a.user_id,
           a.question_id,
           a.is_correct,
           a.answered_at,
           q.course_node_id as node_id
    from public.practice_answers a
    join students s on s.user_id = a.user_id
    join public.questions q on q.id = a.question_id
    join public.question_versions cv
      on cv.id = q.current_published_version_id and cv.status = 'published'
    where a.grading = 'auto'
      and a.is_correct is not null
      and a.answered_at >= now() - make_interval(days => v_days)
      and q.state = 'live'
      and (p_node_id is null or q.course_node_id = any(v_scope_ids))
      and (p_tag_id is null or exists (
            select 1 from public.version_tags vt
            where vt.version_id = cv.id and vt.tag_id = p_tag_id))
  ),
  child_attempted as (
    select bm.bucket_id,
           count(distinct pr.question_id)::int as attempted_items
    from practice_rows pr
    join bucket_map bm on bm.node_id = pr.node_id
    group by bm.bucket_id
    union all
    select null::uuid, count(distinct pr.question_id)::int
    from practice_rows pr
    where pr.node_id is null
  ),
  class_practice as (
    select count(distinct question_id)::int as attempted_items,
           count(*)::int as attempts,
           (count(*) filter (where is_correct))::int as correct
    from practice_rows
  ),
  student_practice as (
    select pr.user_id,
           count(distinct pr.question_id)::int as attempted_items,
           count(*)::int as attempts,
           (count(*) filter (where pr.is_correct))::int as correct,
           max(pr.answered_at) as last_at
    from practice_rows pr
    group by pr.user_id
  ),
  class_total as (
    -- 与 children 同源（question_totals 按节点分组后求和），保证合计一致
    select coalesce(sum(t.total_items), 0)::int as total_items
    from question_totals t
  ),
  tag_rows as (
    select i.user_id,
           u.tag_id,
           sum(i.attempts)::int as attempts,
           sum(i.p_mastery * (1 + least(i.attempts, 3))) as weighted,
           sum(1 + least(i.attempts, 3)) as weight
    from items i
    cross join lateral unnest(i.tag_ids) as u(tag_id)
    group by i.user_id, u.tag_id
  ),
  tag_rollup as (
    select t.tag_id,
           (count(*) filter (where t.attempts >= 5))::int as students,
           sum(t.attempts)::int as attempts,
           avg(t.weighted / t.weight) filter (where t.attempts >= 5) as mastery
    from tag_rows t
    where t.weight > 0
    group by t.tag_id
  ),
  student_rows as (
    select s.user_id,
           s.name,
           sia.attempts as item_attempts,
           case when sia.weight > 0 then sia.weighted / sia.weight end as mastery,
           coalesce(sp.attempted_items, 0) as attempted_items,
           (sp.user_id is not null) as has_practice,
           sp.attempts as answer_attempts,
           sp.correct,
           sp.last_at,
           count(*) over () as total_rows,
           row_number() over (
             order by (coalesce(sia.attempts, 0) < 5),
                      case when sia.weight > 0 then sia.weighted / sia.weight end asc nulls last,
                      s.name nulls last,
                      s.user_id
           ) as rn
    from students s
    left join student_item_agg sia on sia.user_id = s.user_id
    left join student_practice sp on sp.user_id = s.user_id
  ),
  week_rows as (
    select date_trunc('week', (pr.answered_at at time zone 'Asia/Shanghai'))::date as week_start,
           count(*)::int as attempts,
           (count(*) filter (where pr.is_correct))::int as correct,
           count(distinct pr.user_id)::int as active_students
    from practice_rows pr
    group by 1
  ),
  weeks as (
    select (v_week_start - (11 - n) * 7)::date as week_start
    from generate_series(0, 11) as g(n)
  ),
  activity_rows as (
    select (pr.answered_at at time zone 'Asia/Shanghai')::date as day,
           count(*)::int as attempts
    from practice_rows pr
    where pr.answered_at >= public.practice_day_start() - interval '83 days'
    group by 1
  )
  select
    -- 班级聚合
    (select jsonb_build_object(
       'mastery', case when m.mastery is null then null
                       else round(m.mastery::numeric, 3) end,
       'sample_students', m.sample_students,
       'students_with_data', m.students_with_data,
       'attempted_items', cp.attempted_items,
       'total_items', ct.total_items,
       'coverage', case when ct.total_items > 0
                        then round(cp.attempted_items::numeric / ct.total_items, 3)
                   end,
       'accuracy', case when cp.attempts > 0
                        then round(cp.correct::numeric / cp.attempts, 3)
                   end,
       'sufficient', m.sample_students >= 5)
     from (
       select
         (select count(*)::int from student_item_agg x where x.attempts >= 5) as sample_students,
         (select count(*)::int from student_item_agg x where x.attempts > 0) as students_with_data,
         (select avg(x.weighted / x.weight)
            from student_item_agg x
            where x.attempts >= 5 and x.weight > 0) as mastery
     ) m
     cross join class_practice cp
     cross join class_total ct),
    -- 子节点 / 本级 / 未归类
    (select coalesce(jsonb_agg(jsonb_build_object(
        'node_id', b.bucket_id,
        'node_name', b.bucket_name,
        'kind', b.bucket_kind,
        'mastery', case when cr.mastery is null then null
                        else round(cr.mastery::numeric, 3) end,
        'sample_students', coalesce(cr.sample_students, 0),
        'attempted_items', coalesce(ca.attempted_items, 0),
        'total_items', coalesce(bt.total_items, 0),
        'coverage', case when coalesce(bt.total_items, 0) > 0
                         then round(coalesce(ca.attempted_items, 0)::numeric
                                    / bt.total_items, 3)
                    end,
        'sufficient', coalesce(cr.sample_students, 0) >= 5
      ) order by b.grp, b.sort_key, b.name_key), '[]'::jsonb)
     from bucket_defs b
     left join child_rollup cr on cr.bucket_id is not distinct from b.bucket_id
     left join child_attempted ca on ca.bucket_id is not distinct from b.bucket_id
     left join bucket_totals bt on bt.bucket_id is not distinct from b.bucket_id),
    -- 知识点标签
    (select coalesce(jsonb_agg(jsonb_build_object(
        'tag_id', t.tag_id,
        'tag_name', tg.name::text,
        'mastery', case when t.mastery is null then null
                        else round(t.mastery::numeric, 3) end,
        'attempts', t.attempts,
        'students', t.students,
        'insufficient', t.students < 5
      ) order by t.mastery asc nulls last, t.attempts desc), '[]'::jsonb)
     from tag_rollup t
     left join public.tags tg on tg.id = t.tag_id),
    -- 学生名单（薄弱优先；无数据/样本不足排后；最多 200 行）
    (select coalesce(jsonb_agg(jsonb_build_object(
        'user_id', sr.user_id,
        'name', sr.name,
        'mastery', case when sr.mastery is null then null
                        else round(sr.mastery::numeric, 3) end,
        'attempts', coalesce(sr.item_attempts, 0),
        'attempted_items', sr.attempted_items,
        'coverage', case when sr.has_practice and ct2.total_items > 0
                         then round(sr.attempted_items::numeric / ct2.total_items, 3)
                    end,
        'accuracy', case when coalesce(sr.answer_attempts, 0) > 0
                         then round(sr.correct::numeric / sr.answer_attempts, 3)
                    end,
        'last_at', sr.last_at,
        'insufficient', coalesce(sr.item_attempts, 0) < 5
      ) order by sr.rn), '[]'::jsonb)
     from student_rows sr
     cross join class_total ct2
     where sr.rn <= 200),
    -- 12 周正确率（北京周一起）
    (select coalesce(jsonb_agg(jsonb_build_object(
        'week_start', to_char(w.week_start, 'YYYY-MM-DD'),
        'attempts', coalesce(wr.attempts, 0),
        'correct', coalesce(wr.correct, 0),
        'accuracy', case when coalesce(wr.attempts, 0) > 0
                         then round(wr.correct::numeric / wr.attempts, 3)
                    end,
        'active_students', coalesce(wr.active_students, 0)
      ) order by w.week_start), '[]'::jsonb)
     from weeks w
     left join week_rows wr on wr.week_start = w.week_start),
    -- 84 天活跃度（稀疏）
    (select coalesce(jsonb_agg(jsonb_build_object(
        'date', to_char(d.day, 'YYYY-MM-DD'),
        'attempts', d.attempts) order by d.day), '[]'::jsonb)
     from activity_rows d),
    (select count(*)::int from students),
    (select count(*)::int from student_rows)
  into v_aggregate, v_children, v_tags, v_students_json,
       v_trend, v_activity, v_student_count, v_student_rows_total;

  v_truncated := v_student_rows_total > 200;

  v_caveats := array[
    '班级掌握度是有数据学生的等权平均，不是合并全班作答的加权平均',
    'BKT 只统计练习作答（客观题）；课堂讲练、考试与主观自评不计入',
    '单个学生样本少于 5 次作答不计入班均；子节点/知识点需至少 5 名达标学生才给结论',
    '班级聚合不用于排名；题目总数按所选科目节点子树统计，覆盖率为近 ' || v_days || ' 天'
  ];

  return jsonb_build_object(
    'class', jsonb_build_object(
      'id', v_class.id,
      'name', v_class.name,
      'school_name', v_school_name,
      'student_count', v_student_count),
    'scope', jsonb_build_object(
      'is_root', p_node_id is null,
      'node_id', p_node_id,
      'node_name', v_node_name,
      'node_path', to_jsonb(coalesce(v_node_path, '{}'::text[])),
      'tag_id', p_tag_id,
      'tag_name', v_tag_name),
    'window_days', v_days,
    'model', jsonb_build_object(
      'name', 'BKT',
      'p_t', 0.15,
      'p_s', 0.10,
      'window_days', 365),
    'aggregate', v_aggregate,
    'children', v_children,
    'tags', v_tags,
    'students', v_students_json,
    'truncated', v_truncated,
    'trend_weekly', v_trend,
    'activity_daily', v_activity,
    'caveats', to_jsonb(v_caveats),
    'generated_at', to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SSOF'));
end;
$$;

comment on function public.class_bkt_insight(uuid, uuid, uuid, int) is
  '班级 BKT 学情洞察：学生等权班均、子节点/标签拆解、学生名单（薄弱优先，最多 200 行）、12 周正确率与 84 天活跃度。权限 can_view_class。';

revoke execute on function public.class_bkt_insight(uuid, uuid, uuid, int) from public, anon;
grant execute on function public.class_bkt_insight(uuid, uuid, uuid, int) to authenticated;

notify pgrst, 'reload schema';
