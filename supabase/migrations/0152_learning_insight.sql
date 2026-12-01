-- 0152: 学情洞察（BKT，子树口径）
--
-- 替换「我的处境」里那套考试成绩排名口径：按 科目节点子树 / 知识点标签 看 BKT 掌握度，
-- 并给出题目总数、覆盖率、子节点/标签拆解、12 周正确率趋势与 84 天练习活跃度。
--
-- 三条与 0122/0138 对齐的约定：
--   · BKT 复用 public._my_bkt_items(uid, 365, 2000)（600 → 2000，洞察要尽量吃满窗口）；
--     p_t=0.15、p_s=0.10、p_G 与 p_L0 的算法、信息增益口径全部沿用 0122，不改任何旧函数；
--   · 掌握度加权 = 1 + least(attempts, 3)（与 0122 my_bkt_profile / 0138 班均同口径）；
--   · 掌握力样本闸：attempts < 5 → insufficient=true（仍返回数值，由 UI 标注样本不足）。
--
-- 与 my_bkt_profile 的**刻意差异**（本轮不改旧函数，它仍被 AI 学习路径页使用）：
--   · 本函数的 total_items 是**子树口径**：所选节点及其全部后代；
--     my_bkt_profile 的 nodes[].total_items 仍是 exact-node 口径；
--   · attempted_items / coverage 来自 practice_answers 的 distinct question，
--     **不受 BKT 600/2000 条上限影响**；
--   · children 会补齐「本级 / 未归类」桶，保证 children 合计 = overall。
--
-- 题目总数口径（与 /bank、practice_candidates 一致）：
--   questions q join question_versions v on v.id = q.current_published_version_id
--   where q.state='live' and v.status='published'；
--   标签用 exists(version_tags of 当前版本)，**绝不使用 !inner 语义**（否则无标签题会被整行排除）。
--
-- 日/周边界一律北京时间（Asia/Shanghai / practice_day_start），不用库的 UTC date_trunc。
-- 逐周掌握度（p_include_mastery_trend=true）只给**单个学生**的页面用；
-- 班级页（0153）绝不做逐周重放。

-- =====================================================================
-- 1) 内部：某学生、某范围、截止某个时刻的 BKT 加权掌握度
-- =====================================================================
-- 实现是 0122 _my_bkt_items 的「加一个时间上界 + 范围过滤」版本：
--   · 只看该学生 grading='auto' 且 is_correct 非空的作答；
--   · 作答时刻 <= p_as_of（上界），且 >= p_as_of - p_days；
--   · 题目范围：p_node_ids（已展开的子树 id 数组，null = 全部）与 p_tag_id（当前版本标签）；
--   · 先按范围过滤再截断 2000 题，避免范围外的题挤掉范围内的题；
--   · 全局先验（p_L0）同样只取 answered_at <= p_as_of 的历史，保证「以当时可见的数据回放」。
--
-- 仅单学生成本可接受（12 周 = 最多 12 次调用）；班级侧不要调用它。
create or replace function public._bkt_mastery_asof(
  p_uid uuid,
  p_node_ids uuid[],
  p_tag_id uuid,
  p_as_of timestamptz,
  p_days int)
returns double precision
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_days int := greatest(1, least(coalesce(p_days, 365), 3650));
  v_as_of timestamptz := coalesce(p_as_of, now());
  v_mastery double precision;
begin
  -- 注意：bkt 是自引用 CTE（逐次作答重放），必须是 WITH RECURSIVE。
  with recursive my as (
    select a.question_id,
           count(*)::int as attempts,
           max(a.answered_at) as last_at
    from public.practice_answers a
    join public.questions q on q.id = a.question_id
    join public.question_versions v on v.id = q.current_published_version_id
    where a.user_id = p_uid
      and a.grading = 'auto'
      and a.is_correct is not null
      and a.answered_at <= v_as_of
      and a.answered_at >= v_as_of - make_interval(days => v_days)
      and (p_node_ids is null or q.course_node_id = any(p_node_ids))
      and (p_tag_id is null or exists (
            select 1 from public.version_tags vt
            where vt.version_id = v.id and vt.tag_id = p_tag_id))
    group by a.question_id
    order by max(a.answered_at) desc
    limit 2000
  ),
  meta as (
    select m.question_id,
           m.attempts,
           v.qtype,
           case when jsonb_typeof(v.content -> 'options') = 'array'
                then jsonb_array_length(v.content -> 'options') else 0 end as option_count,
           coalesce(gs.n, 0) as global_n,
           coalesce(gs.c, 0) as global_c
    from my m
    join public.questions q on q.id = m.question_id
    join public.question_versions v on v.id = q.current_published_version_id
    left join (
      select a.question_id,
             count(*)::int as n,
             count(*) filter (where a.is_correct)::int as c
      from public.practice_answers a
      where a.grading = 'auto'
        and a.is_correct is not null
        and a.answered_at <= v_as_of
        and a.question_id in (select m2.question_id from my m2)
      group by a.question_id
    ) gs on gs.question_id = m.question_id
  ),
  shaped as (
    select meta.*,
           least(0.90, greatest(0.05,
             (global_c + 0.6)::double precision / (global_n + 2)::double precision
           )) as p_l0,
           case
             when qtype in ('single_choice', 'multiple_choice')
               then 1.0 / greatest(option_count, 2)::double precision
             when qtype = 'true_false' then 0.5
             else 0.05
           end as p_g
    from meta
  ),
  seq as (
    select a.question_id,
           a.answered_at,
           a.is_correct,
           row_number() over (partition by a.question_id order by a.answered_at) as rn
    from public.practice_answers a
    where a.user_id = p_uid
      and a.grading = 'auto'
      and a.is_correct is not null
      and a.question_id in (select m.question_id from my m)
      and a.answered_at <= v_as_of
      and a.answered_at >= v_as_of - make_interval(days => v_days)
  ),
  bkt as (
    select s.question_id,
           s.rn,
           public.bkt_after(sh.p_l0, s.is_correct, sh.p_g, 0.10, 0.15) as p
    from seq s
    join shaped sh on sh.question_id = s.question_id
    where s.rn = 1
    union all
    select s.question_id,
           s.rn,
           public.bkt_after(b.p, s.is_correct, sh.p_g, 0.10, 0.15)
    from bkt b
    join seq s on s.question_id = b.question_id and s.rn = b.rn + 1
    join shaped sh on sh.question_id = s.question_id
  ),
  final as (
    select distinct on (b.question_id)
           b.question_id,
           b.p
    from bkt b
    order by b.question_id, b.rn desc
  )
  select case when sum(1 + least(m.attempts, 3)) > 0
              then sum(f.p * (1 + least(m.attempts, 3)))
                   / sum(1 + least(m.attempts, 3))
         end
    into v_mastery
  from shaped m
  join final f on f.question_id = m.question_id;

  return v_mastery;
end;
$$;

comment on function public._bkt_mastery_asof(uuid, uuid[], uuid, timestamptz, int) is
  '内部：某学生某范围截止 p_as_of 的 BKT 加权掌握度（0122 回放 + 时间上界）。仅单学生调用。';

revoke execute on function public._bkt_mastery_asof(uuid, uuid[], uuid, timestamptz, int)
  from public, anon, authenticated;

-- =====================================================================
-- 2) 内部：学情洞察主体（单学生）
-- =====================================================================
-- 返回体见文件末尾注释；这里只强调分桶规则：
--   · p_node_id 非空：children = 该节点的直接子节点 + 「本级」（只含直接挂在该节点的题）；
--   · p_node_id 为空（根视图）：children = 全部顶层节点 + 「未归类」（course_node_id is null）；
--   · 子节点桶吃整棵子树；本级桶只吃精确节点，两者不重叠；
--   · 未归类桶只在根视图出现（线上 questions.course_node_id 为 NOT NULL，正常为空桶）。
create or replace function public._bkt_insight(
  p_uid uuid,
  p_node_id uuid default null,
  p_tag_id uuid default null,
  p_days int default 365,
  p_include_mastery_trend boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  -- 与固定 365 天的 BKT 模型窗口保持一致；网页筛选只提供 30/90/180/365
  v_days int := greatest(1, least(coalesce(p_days, 365), 365));
  v_today date := (now() at time zone 'Asia/Shanghai')::date;
  v_week_start date;
  v_node_name text;
  v_node_path text[] := '{}';
  v_tag_name text;
  v_scope_ids uuid[];
  v_overall jsonb;
  v_children jsonb;
  v_weak jsonb;
  v_tags jsonb;
  v_trend jsonb;
  v_activity jsonb;
  v_caveats text[];
begin
  -- 范围：节点子树 / 节点路径 / 标签名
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

  -- -------------------------------------------------------------------
  -- 2.1 总体 / 子节点 / 薄弱节点 / 标签：一次物化 items，避免重复 BKT 回放
  -- -------------------------------------------------------------------
  with recursive items as materialized (
    select i.question_id, i.node_id, i.tag_ids, i.attempts, i.p_mastery
    from public._my_bkt_items(p_uid, 365, 2000) i
    where (p_node_id is null or i.node_id = any(v_scope_ids))
      and (p_tag_id is null or p_tag_id = any(i.tag_ids))
  ),
  bucket_defs as (
    -- 直接子节点（根视图下是全部顶层节点）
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
    -- 本级桶：只含精确挂在该节点上的题（仅选中节点时出现）
    select sn.id, sn.name, sn.kind::text, 1, 0, sn.name
    from public.subject_nodes sn
    where sn.id = p_node_id
    union all
    -- 未归类桶：仅根视图（线上 questions.course_node_id 为 NOT NULL，正常为空）
    select null::uuid, '未归类'::text, null::text, 2, 0, '未归类'::text
    where p_node_id is null
  ),
  bucket_walk as (
    -- 子节点桶覆盖整棵子树；递归边界就是科目树本身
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
    select b.bucket_id,
           coalesce(sum(i.attempts), 0)::int as attempts,
           sum(i.p_mastery * (1 + least(i.attempts, 3))) as weighted,
           sum(1 + least(i.attempts, 3)) as weight
    from bucket_defs b
    left join bucket_map bm on bm.bucket_id = b.bucket_id
    left join items i on i.node_id = bm.node_id
    where b.grp in (0, 1)
    group by b.bucket_id
    union all
    select b.bucket_id,
           coalesce(sum(i.attempts), 0)::int,
           sum(i.p_mastery * (1 + least(i.attempts, 3))),
           sum(1 + least(i.attempts, 3))
    from bucket_defs b
    left join items i on i.node_id is null
    where b.grp = 2
    group by b.bucket_id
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
  attempted_rows as (
    -- 覆盖率分子：practice_answers 的 distinct question，**不受 BKT 上限影响**。
    -- 限制在 live + 当前版本 published 的同一题目宇宙里，保证 attempted <= total。
    select bm.bucket_id, a.question_id
    from public.practice_answers a
    join public.questions q on q.id = a.question_id
    join public.question_versions cv
      on cv.id = q.current_published_version_id and cv.status = 'published'
    join bucket_map bm on bm.node_id = q.course_node_id
    where a.user_id = p_uid
      and a.grading = 'auto'
      and a.is_correct is not null
      and a.answered_at >= now() - make_interval(days => v_days)
      and q.state = 'live'
      and (p_node_id is null or q.course_node_id = any(v_scope_ids))
      and (p_tag_id is null or exists (
            select 1 from public.version_tags vt
            where vt.version_id = cv.id and vt.tag_id = p_tag_id))
    union all
    select null::uuid, a.question_id
    from public.practice_answers a
    join public.questions q on q.id = a.question_id
    join public.question_versions cv
      on cv.id = q.current_published_version_id and cv.status = 'published'
    where a.user_id = p_uid
      and a.grading = 'auto'
      and a.is_correct is not null
      and a.answered_at >= now() - make_interval(days => v_days)
      and q.state = 'live'
      and q.course_node_id is null
      and p_node_id is null
      and (p_tag_id is null or exists (
            select 1 from public.version_tags vt
            where vt.version_id = cv.id and vt.tag_id = p_tag_id))
  ),
  bucket_attempted as (
    select bucket_id, count(distinct question_id)::int as attempted_items
    from attempted_rows
    group by bucket_id
  ),
  overall as (
    select coalesce(sum(i.attempts), 0)::int as attempts,
           case when coalesce(sum(1 + least(i.attempts, 3)), 0) > 0
                then sum(i.p_mastery * (1 + least(i.attempts, 3)))
                     / sum(1 + least(i.attempts, 3))
           end as mastery
    from items i
  ),
  overall_attempted as (
    select count(distinct question_id)::int as attempted_items
    from attempted_rows
  ),
  overall_total as (
    -- 与 children 同源（question_totals 按节点分组后求和），保证合计一致
    select coalesce(sum(t.total_items), 0)::int as total_items
    from question_totals t
  ),
  child_rows as (
    select b.bucket_id,
           b.bucket_name,
           b.bucket_kind,
           b.grp,
           b.sort_key,
           b.name_key,
           coalesce(r.attempts, 0) as attempts,
           coalesce(bat.attempted_items, 0) as attempted_items,
           coalesce(t.total_items, 0) as total_items,
           case when coalesce(r.weight, 0) > 0
                then r.weighted / r.weight end as mastery
    from bucket_defs b
    left join item_rollup r on r.bucket_id is not distinct from b.bucket_id
    left join bucket_attempted bat on bat.bucket_id is not distinct from b.bucket_id
    left join bucket_totals t on t.bucket_id is not distinct from b.bucket_id
  ),
  tag_rollup as (
    select u.tag_id,
           sum(i.attempts)::int as attempts,
           count(distinct i.question_id)::int as items,
           sum(i.p_mastery * (1 + least(i.attempts, 3))) as weighted,
           sum(1 + least(i.attempts, 3)) as weight
    from items i
    cross join lateral unnest(i.tag_ids) as u(tag_id)
    group by u.tag_id
  )
  select
    (select jsonb_build_object(
       'mastery', case when o.mastery is null then null
                       else round(o.mastery::numeric, 3) end,
       'attempts', o.attempts,
       'attempted_items', oa.attempted_items,
       'total_items', ot.total_items,
       'coverage', case when ot.total_items > 0
                        then round(oa.attempted_items::numeric / ot.total_items, 3)
                   end,
       'insufficient', o.attempts < 5)
     from overall o, overall_attempted oa, overall_total ot),
    (select coalesce(jsonb_agg(jsonb_build_object(
        'node_id', c.bucket_id,
        'node_name', c.bucket_name,
        'kind', c.bucket_kind,
        'mastery', case when c.mastery is null then null
                        else round(c.mastery::numeric, 3) end,
        'attempts', c.attempts,
        'attempted_items', c.attempted_items,
        'total_items', c.total_items,
        'coverage', case when c.total_items > 0
                         then round(c.attempted_items::numeric / c.total_items, 3)
                    end,
        'insufficient', c.attempts < 5
      ) order by c.grp, c.sort_key, c.name_key), '[]'::jsonb)
     from child_rows c),
    (select coalesce(jsonb_agg(jsonb_build_object(
        'node_id', c.bucket_id,
        'node_name', c.bucket_name,
        'kind', c.bucket_kind,
        'mastery', case when c.mastery is null then null
                        else round(c.mastery::numeric, 3) end,
        'attempts', c.attempts,
        'attempted_items', c.attempted_items,
        'total_items', c.total_items,
        'coverage', case when c.total_items > 0
                         then round(c.attempted_items::numeric / c.total_items, 3)
                    end,
        'insufficient', c.attempts < 5
      ) order by c.mastery asc nulls last, c.sort_key, c.name_key), '[]'::jsonb)
     from child_rows c
     where c.attempts > 0),
    (select coalesce(jsonb_agg(jsonb_build_object(
        'tag_id', t.tag_id,
        'tag_name', tg.name::text,
        'mastery', case when t.weight is null or t.weight = 0 then null
                        else round((t.weighted / t.weight)::numeric, 3) end,
        'attempts', t.attempts,
        'items', t.items,
        'insufficient', t.attempts < 5
      ) order by (t.weighted / t.weight) asc nulls last), '[]'::jsonb)
     from tag_rollup t
     left join public.tags tg on tg.id = t.tag_id)
  into v_overall, v_children, v_weak, v_tags;

  -- -------------------------------------------------------------------
  -- 2.2 12 周正确率（北京周一起）+ 可选逐周掌握度（仅单学生）
  -- -------------------------------------------------------------------
  v_week_start := date_trunc('week', v_today::timestamp)::date;

  with weeks as (
    select (v_week_start - (11 - n) * 7)::date as week_start
    from generate_series(0, 11) as g(n)
  ),
  week_rows as (
    select date_trunc('week', (a.answered_at at time zone 'Asia/Shanghai'))::date as week_start,
           count(*)::int as attempts,
           count(*) filter (where a.is_correct)::int as correct
    from public.practice_answers a
    join public.questions q on q.id = a.question_id
    join public.question_versions cv
      on cv.id = q.current_published_version_id and cv.status = 'published'
    where a.user_id = p_uid
      and a.grading = 'auto'
      and a.is_correct is not null
      and q.state = 'live'
      and (p_node_id is null or q.course_node_id = any(v_scope_ids))
      and (p_tag_id is null or exists (
            select 1 from public.version_tags vt
            where vt.version_id = cv.id and vt.tag_id = p_tag_id))
      and a.answered_at >= (v_week_start::timestamp at time zone 'Asia/Shanghai')
                          - interval '77 days'
    group by 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'week_start', to_char(w.week_start, 'YYYY-MM-DD'),
    'attempts', coalesce(wr.attempts, 0),
    'correct', coalesce(wr.correct, 0),
    'accuracy', case when coalesce(wr.attempts, 0) > 0
                     then round(wr.correct::numeric / wr.attempts, 3) end,
    -- 只在显式要求时回放（CASE 短路：false 时不会调用 _bkt_mastery_asof）。
    -- 上界取该周周日 23:59:59.999999（北京时间），与核心口径 answered_at <= p_as_of 对齐；
    -- 本周尚未结束，用 least(..., now()) 夹回当前时刻，使本周点与 overall.mastery 同窗。
    'mastery', case when p_include_mastery_trend then
      round(public._bkt_mastery_asof(
        p_uid, v_scope_ids, p_tag_id,
        least(((w.week_start + 7)::timestamp at time zone 'Asia/Shanghai')
              - interval '1 microsecond', now()),
        365)::numeric, 3)
    else null end
  ) order by w.week_start), '[]'::jsonb)
  into v_trend
  from weeks w
  left join week_rows wr on wr.week_start = w.week_start;

  -- -------------------------------------------------------------------
  -- 2.3 84 天练习活跃度（稀疏：只给有作答的北京日）
  -- -------------------------------------------------------------------
  select coalesce(jsonb_agg(jsonb_build_object(
           'date', to_char(d.day, 'YYYY-MM-DD'),
           'attempts', d.n) order by d.day), '[]'::jsonb)
    into v_activity
  from (
    select (a.answered_at at time zone 'Asia/Shanghai')::date as day,
           count(*)::int as n
    from public.practice_answers a
    join public.questions q on q.id = a.question_id
    join public.question_versions cv
      on cv.id = q.current_published_version_id and cv.status = 'published'
    where a.user_id = p_uid
      and a.grading = 'auto'
      and a.is_correct is not null
      and a.answered_at >= public.practice_day_start() - interval '83 days'
      and q.state = 'live'
      and (p_node_id is null or q.course_node_id = any(v_scope_ids))
      and (p_tag_id is null or exists (
            select 1 from public.version_tags vt
            where vt.version_id = cv.id and vt.tag_id = p_tag_id))
    group by 1
  ) d;

  v_caveats := array[
    'BKT 只统计练习作答（即时/批量）；课堂讲练与考试不计入',
    '掌握度为 BKT 估计（365 天窗口、最多 2000 道题），不是正确率',
    '样本少于 5 次作答时不给结论（insufficient）',
    '题目总数按所选科目节点子树统计；覆盖率 = 近 ' || v_days || ' 天练过的题 / 子树题库'
  ];

  return jsonb_build_object(
    'generated_at', to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SSOF'),
    'model', jsonb_build_object(
      'name', 'BKT',
      'p_t', 0.15,
      'p_s', 0.10,
      'window_days', 365),
    'scope', jsonb_build_object(
      'is_root', p_node_id is null,
      'node_id', p_node_id,
      'node_name', v_node_name,
      'node_path', to_jsonb(coalesce(v_node_path, '{}'::text[])),
      'tag_id', p_tag_id,
      'tag_name', v_tag_name),
    'overall', v_overall,
    'children', v_children,
    'tags', v_tags,
    'weak_nodes', v_weak,
    'trend_weekly', v_trend,
    'activity_daily', v_activity,
    'caveats', to_jsonb(v_caveats));
end;
$$;

comment on function public._bkt_insight(uuid, uuid, uuid, int, boolean) is
  '内部：单学生 BKT 学情洞察主体（子树口径）。对外只经 my_bkt_insight / student_bkt_insight 暴露。';

revoke execute on function public._bkt_insight(uuid, uuid, uuid, int, boolean)
  from public, anon, authenticated;

-- =====================================================================
-- 3) 公开：我的学情洞察
-- =====================================================================
create or replace function public.my_bkt_insight(
  p_node_id uuid default null,
  p_tag_id uuid default null,
  p_days int default 365,
  p_include_mastery_trend boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
begin
  return public._bkt_insight(v_uid, p_node_id, p_tag_id, p_days, p_include_mastery_trend);
end;
$$;

comment on function public.my_bkt_insight(uuid, uuid, int, boolean) is
  '我的学情洞察（BKT，子树口径）：overall/children/tags/weak_nodes/trend_weekly/activity_daily。';

revoke execute on function public.my_bkt_insight(uuid, uuid, int, boolean) from public, anon;
grant execute on function public.my_bkt_insight(uuid, uuid, int, boolean) to authenticated;

-- =====================================================================
-- 4) 公开：教师/管理员看某个学生
-- =====================================================================
-- 非本人时必须过 can_view_student（本校 + 任教专业子树，0063 的唯一安全边界）；
-- 越权抛 42501，网页端据此渲染 AccessDenied。结果追加 student{user_id,name,class_id,class_name}。
create or replace function public.student_bkt_insight(
  p_student_id uuid,
  p_node_id uuid default null,
  p_tag_id uuid default null,
  p_days int default 365,
  p_include_mastery_trend boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_stu public.profiles%rowtype;
  v_class_name text;
  v_result jsonb;
begin
  if p_student_id is null then
    raise exception '缺少学生 id' using errcode = '22023';
  end if;
  if p_student_id <> v_uid and not public.can_view_student(p_student_id) then
    raise exception '你只能查看本校且专业匹配的学生' using errcode = '42501';
  end if;

  select * into v_stu from public.profiles where user_id = p_student_id;
  if not found then
    raise exception '学生不存在' using errcode = '22023';
  end if;

  select c.name into v_class_name
  from public.classes c where c.id = v_stu.class_id;

  v_result := public._bkt_insight(
    p_student_id, p_node_id, p_tag_id, p_days, p_include_mastery_trend);

  return v_result || jsonb_build_object(
    'student', jsonb_build_object(
      'user_id', v_stu.user_id,
      'name', v_stu.name,
      'class_id', v_stu.class_id,
      'class_name', coalesce(v_class_name, v_stu.class_name)));
end;
$$;

comment on function public.student_bkt_insight(uuid, uuid, uuid, int, boolean) is
  '教师/管理员看单个学生的 BKT 学情洞察；非本人需 can_view_student（否则 42501），结果追加 student 块。';

revoke execute on function public.student_bkt_insight(uuid, uuid, uuid, int, boolean) from public, anon;
grant execute on function public.student_bkt_insight(uuid, uuid, uuid, int, boolean) to authenticated;

notify pgrst, 'reload schema';
