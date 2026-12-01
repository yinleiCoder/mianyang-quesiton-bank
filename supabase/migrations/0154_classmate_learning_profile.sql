-- 0154: 同班同学的六轴学习画像（学生视角）+ 勤奋度计入签到（2026-11-30）
--
-- 两件事合并成一条迁移，因为它们改的是同一个函数体——分开写就要把 230 行的
-- _student_learning_profile_json 重放两遍，而且**先后顺序跑反会静默覆盖**。
--
-- 第一件：用户要求「我的 → 学习画像」详情页可以选一位同班同学，与我的画像叠在一张雷达上对比。
--
-- 第二件（同日另一条用户口径）：勤奋度的活跃日改为「练习日 ∪ 签到日」。
-- 签到只在「刚交卷」的结算弹窗里出现（0150），签到日本来就意味着当天做过题；
-- 只数 `grading='auto'` 的作答会漏掉纯人工判分的日子与跨零点交卷的。
-- 班均 class_learning_profile 同步改，否则个人勤奋度与班均对不上。
--
-- 现口径下学生只能看自己：can_view_student() 只认管理员/学校管理员/同校同专业教师，
-- 学生传别人的 id 必然 42501；class_learning_profile() 又只给班均、不给个人。
--
-- 做法：
--   1. 把 0133 的函数体（去掉开头的权限判断）原样搬进内部函数
--      _student_learning_profile_json(p_target, p_days)：只算，不管权限；
--   2. student_learning_profile 变成薄包装：权限仍是「自己 / can_view_student」。
--      返回体与 0133 **逐字节不变**，教师端网页与首页不受影响；
--   3. 新增 classmate_learning_profile(p_student_id, p_days)：
--      自己 / 同班同学（同 class_id 且非空）/ can_view_student 三种放行。
--      返回体与 student_learning_profile 完全一致（含 raw 计数，2026-11-30 用户选定）。
--
-- 为什么复用 helper 而不是复制一份公式：六轴公式一旦两处维护，早晚会漂。
-- **为什么不动 can_view_student**：它同时是 my_student_detail / class_exam_results /
-- paper_leaderboard 等一批 RPC 的纸级开关。给「同班」放行等于把整份学情明细暴露给同学，
-- 那是另一个产品决定，不该由学习画像顺手带出去。
--
-- 权限：helper 只对函数属主可见（revoke all from public/anon/authenticated）；
-- 两个对外 RPC 都只 grant 给 authenticated。

-- =====================================================================
-- 1) 内部计算函数（无权限判断）
-- =====================================================================
create or replace function public._student_learning_profile_json(
  p_target uuid,
  p_days int default 90)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_days int := greatest(30, least(coalesce(p_days, 90), 365));
  v_profile profiles%rowtype;
  v_major_name text;
  v_attempts int := 0;
  v_correct int := 0;
  v_active_days int := 0;
  v_recent_attempts int := 0;
  v_recent_correct int := 0;
  v_prev_attempts int := 0;
  v_prev_correct int := 0;
  v_distinct_tags int := 0;
  v_stability_sd numeric;
  v_stability_days int := 0;
  v_bkt_weighted numeric;
  v_bkt_weight numeric;
  v_bkt_attempts int := 0;
  v_mastery numeric;
  v_accuracy numeric;
  v_effort numeric;
  v_growth numeric;
  v_breadth numeric;
  v_stability numeric;
  v_mastery_score int;
  v_accuracy_score int;
  v_effort_score int;
  v_growth_score int;
  v_breadth_score int;
  v_stability_score int;
  v_caveats text[];
begin
  select * into v_profile from profiles where user_id = p_target;
  if not found then
    raise exception '学生不存在';
  end if;
  select name into v_major_name from subject_nodes where id = v_profile.major_node_id;

  -- 1) 总作答 / 正确（90 天，客观题）
  select count(*)::int,
         count(*) filter (where is_correct)::int
    into v_attempts, v_correct
  from practice_answers
  where user_id = p_target
    and grading = 'auto'
    and is_correct is not null
    and answered_at >= now() - make_interval(days => v_days);

  -- 2) 28 天活跃天数（北京时间日界）：练习日 ∪ 签到日
  --    union 去重：同一天既练习又签到只算一天。
  select count(*)::int
    into v_active_days
  from (
    select (answered_at at time zone 'Asia/Shanghai')::date as day
    from practice_answers
    where user_id = p_target
      and grading = 'auto'
      and is_correct is not null
      and answered_at >= now() - interval '28 days'
    union
    select day
    from daily_checkins
    where user_id = p_target
      and day >= (now() at time zone 'Asia/Shanghai')::date - 27
  ) d;

  -- 3) 近 14 天 vs 前 14 天
  select count(*) filter (where answered_at >= now() - interval '14 days')::int,
         count(*) filter (where answered_at >= now() - interval '14 days' and is_correct)::int,
         count(*) filter (where answered_at < now() - interval '14 days')::int,
         count(*) filter (where answered_at < now() - interval '14 days' and is_correct)::int
    into v_recent_attempts, v_recent_correct, v_prev_attempts, v_prev_correct
  from practice_answers
  where user_id = p_target
    and grading = 'auto'
    and is_correct is not null
    and answered_at >= now() - interval '28 days';

  -- 4) 知识面：不同知识点标签数（90 天）
  select count(distinct vt.tag_id)::int
    into v_distinct_tags
  from practice_answers pa
  join version_tags vt on vt.version_id = pa.version_id
  where pa.user_id = p_target
    and pa.grading = 'auto'
    and pa.is_correct is not null
    and pa.answered_at >= now() - make_interval(days => v_days);

  -- 5) 稳定性：每日正确率的标准差（活跃日 ≥5 才有结论）
  select stddev_samp(day_acc), count(*)::int
    into v_stability_sd, v_stability_days
  from (
    select (pa.answered_at at time zone 'Asia/Shanghai')::date as day,
           count(*) filter (where pa.is_correct)::numeric / count(*) as day_acc
    from practice_answers pa
    where pa.user_id = p_target
      and pa.grading = 'auto'
      and pa.is_correct is not null
      and pa.answered_at >= now() - make_interval(days => v_days)
    group by 1
  ) d;

  -- 6) 掌握力：BKT 加权掌握度（365 天，与 my_bkt_profile 同口径）
  select sum(p_mastery * (1 + least(attempts, 3))),
         sum(1 + least(attempts, 3)),
         sum(attempts)::int
    into v_bkt_weighted, v_bkt_weight, v_bkt_attempts
  from public._my_bkt_items(p_target, 365, 600);
  v_bkt_attempts := coalesce(v_bkt_attempts, 0);

  v_mastery := case
    when v_bkt_weight > 0 then v_bkt_weighted / v_bkt_weight
    else null
  end;
  v_accuracy := case when v_attempts > 0 then v_correct::numeric / v_attempts else null end;
  v_effort := least(1, v_active_days / 20.0);
  v_growth := case
    when v_recent_attempts >= 10 and v_prev_attempts >= 10 then
      greatest(0, least(100,
        50 + ((v_recent_correct::numeric / v_recent_attempts)
            - (v_prev_correct::numeric / v_prev_attempts)) * 100))
    when v_recent_attempts >= 10 and v_prev_attempts = 0 then 50
    else null
  end;
  v_breadth := 100 * (1 - exp(-v_distinct_tags / 5.0));
  v_stability := case
    when v_stability_days >= 5 then
      100 * greatest(0, least(1, 1 - coalesce(v_stability_sd, 0) / 0.35))
    else null
  end;

  v_mastery_score := case when v_bkt_attempts >= 5 then round(v_mastery * 100)::int end;
  v_accuracy_score := case when v_attempts >= 20 then round(v_accuracy * 100)::int end;
  v_effort_score := case when v_attempts >= 10 then round(v_effort * 100)::int end;
  v_growth_score := case when v_growth is not null then round(v_growth)::int end;
  v_breadth_score := case when v_distinct_tags >= 3 then round(v_breadth)::int end;
  v_stability_score := case
    when v_stability_days >= 5 and v_attempts >= 20 then round(v_stability)::int
  end;

  v_caveats := array[
    '画像只反映最近 ' || v_days || ' 天的练习数据，不代表能力全貌'
  ];
  if v_bkt_attempts < 5 then
    v_caveats := array_append(v_caveats, '掌握力样本不足 5 次作答');
  end if;
  if v_attempts < 20 then
    v_caveats := array_append(v_caveats, '准确率/稳定性样本不足 20 次作答');
  end if;
  if v_stability_days < 5 then
    v_caveats := array_append(v_caveats, '稳定性样本不足 5 个活跃日');
  end if;
  if v_recent_attempts < 10 then
    v_caveats := array_append(v_caveats, '进步力近 14 天样本不足 10 次');
  end if;
  if v_distinct_tags < 3 then
    v_caveats := array_append(v_caveats, '知识面样本不足 3 个知识点');
  end if;

  return jsonb_build_object(
    'student', jsonb_build_object(
      'user_id', p_target,
      'name', v_profile.name,
      'class_name', v_profile.class_name,
      'major_name', v_major_name),
    'window_days', v_days,
    'axes', jsonb_build_array(
      jsonb_build_object(
        'key', 'mastery', 'label', '掌握力', 'score', v_mastery_score,
        'raw', jsonb_build_object(
          'mastery', case when v_mastery is null then null else round(v_mastery, 3) end,
          'attempts', v_bkt_attempts, 'window_days', 365),
        'sample', v_bkt_attempts, 'sufficient', v_mastery_score is not null,
        'hint', 'BKT 加权掌握度'),
      jsonb_build_object(
        'key', 'accuracy', 'label', '准确率', 'score', v_accuracy_score,
        'raw', jsonb_build_object(
          'correct', v_correct, 'attempts', v_attempts, 'window_days', v_days),
        'sample', v_attempts, 'sufficient', v_accuracy_score is not null,
        'hint', '客观题正确率'),
      jsonb_build_object(
        'key', 'effort', 'label', '勤奋度', 'score', v_effort_score,
        'raw', jsonb_build_object(
          'active_days_28', v_active_days, 'goal_days', 20, 'window_days', 28),
        'sample', v_attempts, 'sufficient', v_effort_score is not null,
        'hint', '28 天练习或签到 20 天记满分'),
      jsonb_build_object(
        'key', 'growth', 'label', '进步力', 'score', v_growth_score,
        'raw', jsonb_build_object(
          'recent_attempts', v_recent_attempts, 'recent_correct', v_recent_correct,
          'prev_attempts', v_prev_attempts, 'prev_correct', v_prev_correct,
          'window_days', 28),
        'sample', v_recent_attempts + v_prev_attempts,
        'sufficient', v_growth_score is not null,
        'hint', '近 14 天相对前 14 天的正确率变化'),
      jsonb_build_object(
        'key', 'breadth', 'label', '知识面', 'score', v_breadth_score,
        'raw', jsonb_build_object(
          'distinct_tags', v_distinct_tags, 'window_days', v_days),
        'sample', v_distinct_tags, 'sufficient', v_breadth_score is not null,
        'hint', '不同知识点（标签）数的指数饱和'),
      jsonb_build_object(
        'key', 'stability', 'label', '稳定性', 'score', v_stability_score,
        'raw', jsonb_build_object(
          'daily_accuracy_sd', case when v_stability_sd is null then null
            else round(v_stability_sd, 3) end,
          'active_days', v_stability_days, 'window_days', v_days),
        'sample', v_stability_days, 'sufficient', v_stability_score is not null,
        'hint', '每日正确率的波动')
    ),
    'caveats', to_jsonb(v_caveats),
    'generated_at', to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SSOF'));
end;
$$;

comment on function public._student_learning_profile_json(uuid, int) is
  '学习画像六轴的内部计算（不做权限判断）；只允许 student_learning_profile / classmate_learning_profile 调用。';

-- 内部辅助：与 visible_student_ids() 同口径，不对客户端开放
revoke all on function public._student_learning_profile_json(uuid, int)
  from public, anon, authenticated;
grant execute on function public._student_learning_profile_json(uuid, int) to service_role;

-- =====================================================================
-- 2) 原接口：自己 / 教师看学生（口径与 0133 完全一致）
-- =====================================================================
create or replace function public.student_learning_profile(
  p_student_id uuid default null,
  p_days int default 90)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_target uuid := coalesce(p_student_id, v_uid);
begin
  if v_target <> v_uid and not public.can_view_student(v_target) then
    raise exception '你只能查看本校且专业匹配的学生' using errcode = '42501';
  end if;

  return public._student_learning_profile_json(v_target, p_days);
end;
$$;

comment on function public.student_learning_profile(uuid, int) is
  '学习画像六轴（掌握力/准确率/勤奋度/进步力/知识面/稳定性）；知识面按 version_tags 的知识点数；自己看自己，教师看学生走 can_view_student；persona/summary 由两端纯函数拼装。';

revoke execute on function public.student_learning_profile(uuid, int) from public, anon;
grant execute on function public.student_learning_profile(uuid, int) to authenticated;

-- =====================================================================
-- 3) 新接口：自己 / 同班同学 / 教师看学生
-- =====================================================================
create or replace function public.classmate_learning_profile(
  p_student_id uuid default null,
  p_days int default 90)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_target uuid := coalesce(p_student_id, v_uid);
  v_same_class boolean := false;
begin
  if v_target <> v_uid and not public.can_view_student(v_target) then
    -- 学生看同学：必须是同一个班，且双方都是学生。
    -- class_id 为空（未分班）不构成"同班"，避免所有未分班学生互相可见。
    select exists (
      select 1
      from public.profiles me
      join public.profiles t on t.user_id = v_target
      where me.user_id = v_uid
        and me.identity = 'student'
        and me.class_id is not null
        and me.class_id = t.class_id
        and t.identity = 'student'
    ) into v_same_class;

    if not v_same_class then
      raise exception '你只能查看同班同学的学习画像' using errcode = '42501';
    end if;
  end if;

  return public._student_learning_profile_json(v_target, p_days);
end;
$$;

comment on function public.classmate_learning_profile(uuid, int) is
  '学习画像六轴（同班同学视角）：自己 / 同班同学 / 教师（can_view_student）可读；返回体与 student_learning_profile 一致。';

revoke execute on function public.classmate_learning_profile(uuid, int) from public, anon;
grant execute on function public.classmate_learning_profile(uuid, int) to authenticated;

-- =====================================================================
-- 4) 班均画像：勤奋度同一口径（练习日 ∪ 签到日）
-- =====================================================================
create or replace function public.class_learning_profile(
  p_class_id uuid,
  p_days int default 90)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_days int := greatest(30, least(coalesce(p_days, 90), 365));
  v_class classes%rowtype;
  v_axes jsonb;
  v_students int := 0;
  v_with_data int := 0;
  v_caveats text[];
begin
  if not public.can_view_class(p_class_id) then
    raise exception '你不能查看这个班级的画像' using errcode = '42501';
  end if;
  select * into v_class from public.classes where id = p_class_id;
  if not found then
    raise exception '班级不存在';
  end if;

  with students as (
    select p.user_id
    from public.profiles p
    where p.class_id = p_class_id and public.can_view_student(p.user_id)
  ),
  attempts as (
    select a.user_id,
           count(*)::int as attempts,
           count(*) filter (where a.is_correct)::int as correct
    from public.practice_answers a
    join students s on s.user_id = a.user_id
    where a.grading = 'auto' and a.is_correct is not null
      and a.answered_at >= now() - make_interval(days => v_days)
    group by a.user_id
  ),
  -- 28 天活跃日：练习日 ∪ 签到日（与 _student_learning_profile_json 同口径）
  active_days as (
    select u.user_id, count(*)::int as days
    from (
      select a.user_id,
             (a.answered_at at time zone 'Asia/Shanghai')::date as day
      from public.practice_answers a
      join students s on s.user_id = a.user_id
      where a.grading = 'auto' and a.is_correct is not null
        and a.answered_at >= now() - interval '28 days'
      union
      select c.user_id, c.day
      from public.daily_checkins c
      join students s on s.user_id = c.user_id
      where c.day >= (now() at time zone 'Asia/Shanghai')::date - 27
    ) u
    group by u.user_id
  ),
  growth as (
    select a.user_id,
           count(*) filter (where a.answered_at >= now() - interval '14 days')::int as recent_attempts,
           count(*) filter (where a.answered_at >= now() - interval '14 days' and a.is_correct)::int as recent_correct,
           count(*) filter (where a.answered_at < now() - interval '14 days')::int as prev_attempts,
           count(*) filter (where a.answered_at < now() - interval '14 days' and a.is_correct)::int as prev_correct
    from public.practice_answers a
    join students s on s.user_id = a.user_id
    where a.grading = 'auto' and a.is_correct is not null
      and a.answered_at >= now() - interval '28 days'
    group by a.user_id
  ),
  tags as (
    select a.user_id, count(distinct vt.tag_id)::int as distinct_tags
    from public.practice_answers a
    join students s on s.user_id = a.user_id
    join public.version_tags vt on vt.version_id = a.version_id
    where a.grading = 'auto' and a.is_correct is not null
      and a.answered_at >= now() - make_interval(days => v_days)
    group by a.user_id
  ),
  stability as (
    select d.user_id,
           stddev_samp(d.day_acc) as sd,
           count(*)::int as active_days
    from (
      select a.user_id,
             (a.answered_at at time zone 'Asia/Shanghai')::date as day,
             count(*) filter (where a.is_correct)::numeric / count(*) as day_acc
      from public.practice_answers a
      join students s on s.user_id = a.user_id
      where a.grading = 'auto' and a.is_correct is not null
        and a.answered_at >= now() - make_interval(days => v_days)
      group by a.user_id, 2
    ) d
    group by d.user_id
  ),
  bkt as (
    select p.user_id,
           sum(i.p_mastery * (1 + least(i.attempts, 3))) as weighted,
           sum(1 + least(i.attempts, 3)) as weight,
           sum(i.attempts)::int as bkt_attempts
    from students s
    join public.profiles p on p.user_id = s.user_id
    cross join lateral public._my_bkt_items(p.user_id, 365, 600) i
    group by p.user_id
  ),
  per_student as materialized (
    select s.user_id,
      case when b.bkt_attempts >= 5 and b.weight > 0
           then round(b.weighted / b.weight * 100)::int end as mastery_score,
      case when a.attempts >= 20
           then round(a.correct::numeric / a.attempts * 100)::int end as accuracy_score,
      case when a.attempts >= 10
           then round(least(1, coalesce(ad.days, 0) / 20.0) * 100)::int end as effort_score,
      case when g.recent_attempts >= 10 and g.prev_attempts >= 10
           then round(greatest(0, least(100,
                  50 + (g.recent_correct::numeric / g.recent_attempts
                      - g.prev_correct::numeric / g.prev_attempts) * 100)))::int
           when g.recent_attempts >= 10 and g.prev_attempts = 0 then 50 end as growth_score,
      case when t.distinct_tags >= 3
           then round(100 * (1 - exp(-t.distinct_tags / 5.0)))::int end as breadth_score,
      case when st.active_days >= 5 and a.attempts >= 20
           then round(100 * greatest(0, least(1, 1 - coalesce(st.sd, 0) / 0.35)))::int end as stability_score
    from students s
    left join attempts a on a.user_id = s.user_id
    left join active_days ad on ad.user_id = s.user_id
    left join growth g on g.user_id = s.user_id
    left join tags t on t.user_id = s.user_id
    left join stability st on st.user_id = s.user_id
    left join bkt b on b.user_id = s.user_id
  ),
  axis_rows as (
    select 1 as ord, 'mastery' as key, '掌握力' as label,
           round(avg(mastery_score))::int as score,
           count(mastery_score)::int as sample,
           'BKT 加权掌握度（365 天）的班均' as hint
    from per_student
    union all
    select 2, 'accuracy', '准确率', round(avg(accuracy_score))::int,
           count(accuracy_score)::int, '客观题正确率的班均'
    from per_student
    union all
    select 3, 'effort', '勤奋度', round(avg(effort_score))::int,
           count(effort_score)::int, '28 天练习或签到 20 天记满分的班均'
    from per_student
    union all
    select 4, 'growth', '进步力', round(avg(growth_score))::int,
           count(growth_score)::int, '近 14 天相对前 14 天正确率变化的班均'
    from per_student
    union all
    select 5, 'breadth', '知识面', round(avg(breadth_score))::int,
           count(breadth_score)::int, '不同知识点（标签）数的班均'
    from per_student
    union all
    select 6, 'stability', '稳定性', round(avg(stability_score))::int,
           count(stability_score)::int, '每日正确率波动的班均'
    from per_student
  )
  select
    (select jsonb_agg(jsonb_build_object(
              'key', key, 'label', label,
              'score', score,
              'sample', sample,
              'sufficient', sample >= 5,
              'hint', hint,
              'raw', jsonb_build_object('students', sample))
            order by ord)
     from axis_rows),
    (select count(*)::int from students),
    (select count(*)::int from per_student
     where mastery_score is not null or accuracy_score is not null
        or effort_score is not null or growth_score is not null
        or breadth_score is not null or stability_score is not null)
  into v_axes, v_students, v_with_data;

  v_caveats := array[
    '班均画像只反映最近 ' || v_days || ' 天的练习数据，不代表班级能力全貌',
    '掌握力用 BKT 365 天窗口，其余轴用 ' || v_days || ' 天',
    '勤奋度的活跃日 = 练习日 ∪ 签到日（近 28 天）',
    '每轴只统计达到个人样本门槛的学生；某轴不足 5 人时不给分',
    '只展示班级聚合值，不展示单个学生，也不用于排名'
  ];

  return jsonb_build_object(
    'class', jsonb_build_object(
      'id', v_class.id, 'name', v_class.name, 'student_count', v_students),
    'window_days', v_days,
    'axes', coalesce(v_axes, '[]'::jsonb),
    'students_with_data', v_with_data,
    'caveats', to_jsonb(v_caveats),
    'generated_at', to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SSOF'));
end;
$$;

comment on function public.class_learning_profile(uuid, int) is
  '班级六轴平均画像；只返回班均与每轴参与人数，不返回个人值；勤奋度的活跃日 = 练习日 ∪ 签到日。';

revoke execute on function public.class_learning_profile(uuid, int) from public, anon;
grant execute on function public.class_learning_profile(uuid, int) to authenticated;

notify pgrst, 'reload schema';
