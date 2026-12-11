-- 0170: 教师待办工作台（跨班级学生预警）+ 班级错题一键生成试考卷
--
-- 本文件不含 DROP：仓库的 MCP 迁移通道会拒绝含 DROP 的载荷（见 0166 头注）。
-- 两个函数都是新名字，用 create or replace 即可；不改 create_paper_draft /
-- save_paper_draft 的既有签名。
--
-- 1) teacher_student_alerts(p_limit)
--    跨班级汇总「久未练习」与「正确率下滑」，阈值与 0079 class_learning_report
--    的 alerts 完全一致（同一口径，改一处要改两处）：
--      · 久未练习：最近一次 grading='auto' 的作答早于 now()-7 天，或从未作答；
--        days_idle 用北京时间日界（practice_day_start()）。
--      · 正确率下滑：近 7 天 vs 前 7 天，各至少 10 题，下降 >= 0.15。
--    可见范围用 0143 的 visible_student_ids()（与 can_view_student 同一套判断，
--    但调用者级信息只算一次；逐行调用 can_view_student 在 195 人时要 290ms）。
--    只统计已分班的学生（class_id is not null），便于逐班核对。
--
-- 2) create_review_paper_from_questions(p_class_id, p_question_ids, p_meta)
--    一次事务内完成：校验班级/权限 → 取每题当前入库版本 →（可选）为每题找 1 道
--    相似题 → create_paper_draft(kind='trial') → save_paper_draft（一个大题、per_item）。
--    任一步失败整体回滚，不会留下"空草稿"。内部复用现有两个 RPC，不复制卷面写入逻辑。
--
-- 索引：practice_answers 已有 idx_panswers_user_time (user_id, answered_at desc)，
-- 14 天窗口与每人 max(answered_at) 都走它；线上约 4 万行，先不额外写放大。

-- =====================================================================
-- 1) 跨班级学生预警
-- =====================================================================
create or replace function public.teacher_student_alerts(p_limit int default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_limit int := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_to date := (public.practice_day_start())::date;
  v_student_count bigint;
  v_inactive_count bigint;
  v_drop_count bigint;
  v_student_alert_count bigint;
  v_inactive jsonb;
  v_drop jsonb;
begin
  if not (
    public.is_teacher()
    or public.is_admin()
    or exists (
      select 1 from public.user_roles ur
      where ur.user_id = v_uid and ur.role = 'school_admin'
    )
  ) then
    raise exception '仅教师或管理员可查看学生预警' using errcode = '42501';
  end if;

  with vis as materialized (
    select public.visible_student_ids() as ids
  ),
  stu as (
    select p.user_id, p.name, p.school_id, s.name as school_name,
           p.class_id, c.name as class_name
    from public.profiles p
    cross join vis
    left join public.classes c on c.id = p.class_id
    left join public.schools s on s.id = p.school_id
    where p.identity = 'student'
      and p.class_id is not null
      and p.user_id = any(vis.ids)
  ),
  last_auto as (
    select s.user_id, max(a.answered_at) as last_at
    from stu s
    left join public.practice_answers a
      on a.user_id = s.user_id and a.grading = 'auto'
    group by s.user_id
  ),
  inactive_rows as (
    select s.user_id, s.name, s.school_id, s.school_name,
           s.class_id, s.class_name,
           l.last_at as last_practiced_at,
           case when l.last_at is null then null
                else v_to - (l.last_at at time zone 'Asia/Shanghai')::date
           end as days_idle
    from stu s
    join last_auto l on l.user_id = s.user_id
    where l.last_at is null
       or l.last_at < now() - interval '7 days'
  ),
  drop_agg as (
    select s.user_id, s.name, s.school_id, s.school_name,
           s.class_id, s.class_name,
           count(*) filter (where a.answered_at >= now() - interval '7 days') as recent_answered,
           count(*) filter (where a.answered_at >= now() - interval '7 days'
                              and a.is_correct) as recent_correct,
           count(*) filter (where a.answered_at >= now() - interval '14 days'
                              and a.answered_at < now() - interval '7 days') as prev_answered,
           count(*) filter (where a.answered_at >= now() - interval '14 days'
                              and a.answered_at < now() - interval '7 days'
                              and a.is_correct) as prev_correct
    from stu s
    join public.practice_answers a
      on a.user_id = s.user_id
     and a.grading = 'auto'
     and a.answered_at >= now() - interval '14 days'
    group by s.user_id, s.name, s.school_id, s.school_name,
             s.class_id, s.class_name
  ),
  drop_rows as (
    select user_id, name, school_id, school_name, class_id, class_name,
           recent_answered, prev_answered,
           round(recent_correct::numeric / recent_answered, 4) as recent_accuracy,
           round(prev_correct::numeric / prev_answered, 4) as prev_accuracy,
           round(recent_correct::numeric / recent_answered
                 - prev_correct::numeric / prev_answered, 4) as delta
    from drop_agg
    where recent_answered >= 10
      and prev_answered >= 10
      and recent_correct::numeric / recent_answered
          <= prev_correct::numeric / prev_answered - 0.15
  )
  select
    (select count(*) from stu),
    (select count(*) from inactive_rows),
    (select count(*) from drop_rows),
    (select count(*) from (
      select user_id from inactive_rows
      union
      select user_id from drop_rows
    ) u),
    coalesce((
      select jsonb_agg(to_jsonb(x))
      from (
        select user_id, name, school_id, school_name, class_id, class_name,
               last_practiced_at, days_idle
        from inactive_rows
        order by last_practiced_at nulls first, days_idle desc nulls first, name
        limit v_limit
      ) x
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(to_jsonb(x))
      from (
        select user_id, name, school_id, school_name, class_id, class_name,
               recent_answered, prev_answered,
               recent_accuracy, prev_accuracy, delta
        from drop_rows
        order by delta asc, name
        limit v_limit
      ) x
    ), '[]'::jsonb)
  into v_student_count, v_inactive_count, v_drop_count, v_student_alert_count, v_inactive, v_drop;

  return jsonb_build_object(
    'window', jsonb_build_object(
      'to', v_to::text,
      'day_boundary', 'Asia/Shanghai'),
    'thresholds', jsonb_build_object(
      'inactive_days', 7,
      'drop_recent_days', 7,
      'drop_prev_days', 7,
      'drop_gap', 0.15,
      'drop_min_sample', 10),
    'counts', jsonb_build_object(
      'visible_students', v_student_count,
      'inactive', v_inactive_count,
      'accuracy_drop', v_drop_count,
      'students', v_student_alert_count),
    'inactive', v_inactive,
    'accuracy_drop', v_drop);
end;
$$;

-- =====================================================================
-- 2) 班级高危错题 → 试考卷草稿（原子）
-- =====================================================================
create or replace function public.create_review_paper_from_questions(
  p_class_id uuid,
  p_question_ids uuid[],
  p_meta jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_class public.classes%rowtype;
  v_input jsonb := coalesce(p_meta, '{}'::jsonb);
  v_ids uuid[];
  v_used_ids uuid[];
  v_row record;
  v_sim record;
  v_items jsonb := '[]'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
  v_count int := 0;
  v_similar_added int := 0;
  v_include_similar boolean;
  v_score_each numeric;
  v_duration int;
  v_title text;
  v_subject_label text;
  v_meta jsonb;
  v_sections jsonb;
  v_version uuid;
  v_saved jsonb;
begin
  if not public.is_teacher() then
    raise exception '一键成卷需要审核通过的教师身份；学校管理员请在「组卷库 → 新建试卷」手动组卷'
      using errcode = '42501';
  end if;
  if not public.can_view_class(p_class_id) then
    raise exception '你不能查看这个班级的学情' using errcode = '42501';
  end if;

  select * into v_class from public.classes where id = p_class_id;
  if not found then
    raise exception '班级不存在';
  end if;
  if v_class.major_node_id is null then
    raise exception '这个班级未绑定专业节点，无法一键成卷';
  end if;

  -- 去重、保序、限量。前端传的是报告里的 question_id 列表。
  select array_agg(id order by first_ord)
    into v_ids
  from (
    select x as id, min(ord) as first_ord
    from unnest(coalesce(p_question_ids, '{}'::uuid[])) with ordinality as t(x, ord)
    group by x
  ) s;
  if coalesce(array_length(v_ids, 1), 0) = 0 then
    raise exception '没有选择任何题目';
  end if;
  if array_length(v_ids, 1) > 50 then
    raise exception '一次最多用 50 道题生成试考卷';
  end if;

  -- 相似题不能是任何一道原题（包括本次尚未轮到的题）。
  v_used_ids := v_ids;

  v_include_similar := lower(coalesce(v_input ->> 'include_similar', 'false')) = 'true';

  -- 与编辑器 / paper_sections 的 CHECK 同一区间（0~100）。
  v_score_each := least(greatest(coalesce(nullif(v_input ->> 'score_each', '')::numeric, 3), 0.5), 100);
  v_duration := least(greatest(coalesce(nullif(v_input ->> 'duration_minutes', '')::int, 30), 1), 600);
  v_title := nullif(btrim(coalesce(v_input ->> 'title', '')), '');
  if v_title is null then
    v_title := left(coalesce(v_class.name, '班级') || ' 错题复习卷', 120);
  elsif char_length(v_title) > 120 then
    v_title := left(v_title, 120);
  end if;

  select coalesce(nullif(btrim(coalesce(v_input ->> 'subject_label', '')), ''), n.name, '错题复习')
    into v_subject_label
  from public.subject_nodes n
  where n.id = v_class.major_node_id;
  if v_subject_label is null then
    v_subject_label := '错题复习';
  end if;

  for v_row in
    select w.question_id, w.ord,
           q.id as found_question_id,
           q.state as question_state,
           q.current_published_version_id as version_id,
           qv.id as found_version_id,
           qv.status as version_status,
           qv.search_text, qv.qtype, qv.difficulty
    from (
      select x as question_id, min(ord) as ord
      from unnest(v_ids) with ordinality as t(x, ord)
      group by x
    ) w
    left join public.questions q on q.id = w.question_id
    left join public.question_versions qv on qv.id = q.current_published_version_id
    order by w.ord
  loop
    if v_row.found_question_id is null then
      v_skipped := v_skipped || jsonb_build_array(
        jsonb_build_object('question_id', v_row.question_id, 'reason', '题目不存在'));
    elsif coalesce(v_row.question_state, '') <> 'live'
       or v_row.version_id is null
       or v_row.found_version_id is null
       or coalesce(v_row.version_status, '') <> 'published' then
      v_skipped := v_skipped || jsonb_build_array(
        jsonb_build_object('question_id', v_row.question_id, 'reason', '已下线或没有可用的入库版本'));
    else
      v_count := v_count + 1;
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'question_id', v_row.question_id,
        'question_version_id', v_row.version_id,
        'origin', 'bank'));

      -- 可选：为每道原题附 1 道同题型、难度相近、题干相似的已入库题。
      -- 只作参考；教师可在编辑器里删除。% 走 question_versions.search_text 的 GIN trigram 索引。
      if v_include_similar then
        -- 先按同知识点（version_tags 有交集）找，再退回题干 trigram；
        -- 中职题库题干短，trigram 的 0.3 阈值经常一个都命中不了。
        select q2.id as question_id,
               q2.current_published_version_id as version_id
          into v_sim
          from public.questions q2
          join public.question_versions qv2
            on qv2.id = q2.current_published_version_id
          where q2.state = 'live'
            and qv2.status = 'published'
            and q2.id <> v_row.question_id
            and not (q2.id = any(v_used_ids))
            and qv2.qtype = v_row.qtype
            and abs(coalesce(qv2.difficulty, 2) - coalesce(v_row.difficulty, 2)) <= 1
            and public.is_subject_under(q2.course_node_id, v_class.major_node_id)
            and exists (
              select 1
              from public.version_tags vt1
              join public.version_tags vt2 on vt2.tag_id = vt1.tag_id
              where vt1.version_id = v_row.version_id
                and vt2.version_id = qv2.id
            )
          order by similarity(qv2.search_text, v_row.search_text) desc,
                   qv2.published_at desc nulls last
          limit 1;

        if not found
           and v_row.search_text is not null
           and btrim(v_row.search_text) <> '' then
          select q2.id as question_id,
                 q2.current_published_version_id as version_id
            into v_sim
            from public.questions q2
            join public.question_versions qv2
              on qv2.id = q2.current_published_version_id
            where q2.state = 'live'
              and qv2.status = 'published'
              and q2.id <> v_row.question_id
              and not (q2.id = any(v_used_ids))
              and qv2.qtype = v_row.qtype
              and abs(coalesce(qv2.difficulty, 2) - coalesce(v_row.difficulty, 2)) <= 1
              and public.is_subject_under(q2.course_node_id, v_class.major_node_id)
              and qv2.search_text % v_row.search_text
            order by similarity(qv2.search_text, v_row.search_text) desc,
                     qv2.published_at desc nulls last
            limit 1;
        end if;

        if found then
          v_similar_added := v_similar_added + 1;
          v_items := v_items || jsonb_build_array(jsonb_build_object(
            'question_id', v_sim.question_id,
            'question_version_id', v_sim.version_id,
            'origin', 'bank',
            'note', '同类题'));
          v_used_ids := v_used_ids || v_sim.question_id;
        end if;
      end if;
    end if;
  end loop;

  if v_count = 0 then
    raise exception '选中的题目都已下线或没有可用的入库版本，无法生成试考卷';
  end if;

  v_meta := jsonb_build_object(
    'kind', 'trial',
    'title', v_title,
    'exam_name', nullif(btrim(coalesce(v_input ->> 'exam_name', '')), ''),
    'subject_label', v_subject_label,
    'duration_minutes', v_duration,
    'target_score', round((v_count + v_similar_added) * v_score_each, 2));

  -- 复用既有写入口：建卷（kind='trial'）→ 整卷保存。两者都在本事务里，失败一起回滚。
  v_version := public.create_paper_draft(v_class.major_node_id, v_meta);

  v_sections := jsonb_build_array(jsonb_build_object(
    'title', '错题复习',
    'instruction', '按班级近期错误率最高的题目生成，发布前可在编辑器里调整。',
    'score_mode', 'per_item',
    'score_each', v_score_each,
    'items', v_items));

  v_saved := public.save_paper_draft(v_version, v_meta, v_sections, null);

  return jsonb_build_object(
    'version_id', v_version,
    'item_count', v_count + v_similar_added,
    'original_count', v_count,
    'similar_added', v_similar_added,
    'total_score', coalesce((v_saved ->> 'total_score')::numeric, 0),
    'skipped', v_skipped);
end;
$$;

-- =====================================================================
-- 3) 授权与 PostgREST 缓存
-- =====================================================================
revoke execute on function public.teacher_student_alerts(integer) from public, anon;
grant execute on function public.teacher_student_alerts(integer) to authenticated;

revoke execute on function public.create_review_paper_from_questions(uuid, uuid[], jsonb)
  from public, anon;
grant execute on function public.create_review_paper_from_questions(uuid, uuid[], jsonb)
  to authenticated;

comment on function public.teacher_student_alerts(integer) is
  '教师工作台：跨班级久未练习/正确率下滑预警（阈值同 0079，可见范围同 visible_student_ids）';
comment on function public.create_review_paper_from_questions(uuid, uuid[], jsonb) is
  '班级高危错题 → 试考卷草稿（kind=trial）：原子完成建卷与填题，可选附同类题，返回 version_id 与被跳过的题';

notify pgrst, 'reload schema';
