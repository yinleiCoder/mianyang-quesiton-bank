-- 0150: 签到月历 + 打卡返回值追加今日已答
--
-- 背景（2026-11-30）：打卡从「进软件即签到」改成「完成练习后弹窗，点一下才签到」。
-- 首页的热力图换成可滑月的签到日历，需要一次拿到：
--   · 某个月的已签到日期；· 全局连续/累计天数；· 今日目标与今日已答。
--
-- 口径：
--   · 日界一律北京时间（0107 的 (now() at time zone 'Asia/Shanghai')::date，
--     今日已答与 practice_dashboard 同款：practice_day_start()）；
--   · p_month 归一到月初；未来月份夹回当前月（日历最后一页就是本月）；
--   · days 只含本月已签到的日期；streak/total 始终是全局数据，不随查看月份变化；
--   · 连续段沿用 0107 的 gap/anchor 逻辑：今天已签到取含今天那段；
--     今天未签到、且最后一次签到是「昨天」时，取到昨天为止的那段；否则 0。
--   · **不加「必须练过才能签」的服务端硬闸**：顺序练习不写 practice_answers，
--     签到资格由客户端「完成练习后弹窗」控制（计划阶段 1 的刻意取舍）。
--
-- record_daily_checkin 只做**追加**：复制 0107 函数体，返回值多一个 today_answers。
-- 旧客户端忽略新字段，签名/幂等/授权一律不变。

-- =====================================================================
-- 1) 签到月历
-- =====================================================================
create or replace function public.my_checkin_calendar(p_month date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_today date := (now() at time zone 'Asia/Shanghai')::date;
  v_month_start date := date_trunc('month', v_today::timestamp)::date;
  v_month date;
  v_today_checked boolean := false;
  v_days jsonb;
  v_total_days int := 0;
  v_streak int := 0;
  v_goal smallint;
  v_today_answers int := 0;
begin
  -- p_month 归一到月初；未来月夹回当前月（36 个月窗口的最后一页是本月）
  v_month := date_trunc('month', coalesce(p_month, v_today)::timestamp)::date;
  if v_month > v_month_start then
    v_month := v_month_start;
  end if;

  select exists (
    select 1 from public.daily_checkins
    where user_id = v_uid and day = v_today
  ) into v_today_checked;

  select coalesce(jsonb_agg(to_char(d.day, 'YYYY-MM-DD') order by d.day), '[]'::jsonb)
    into v_days
  from public.daily_checkins d
  where d.user_id = v_uid
    and d.day >= v_month
    and d.day < (v_month + interval '1 month')::date;

  select count(*)::int into v_total_days
  from public.daily_checkins where user_id = v_uid;

  -- 连续段：把日期按行号错位（day - row_number），同一段连续日期的 anchor 相同。
  -- 今天已签到 → 取 last_day = 今天的段；今天未签到 → 只有 last_day = 昨天时才取，
  -- 断档两天以上直接 0。
  with days as (
    select day from public.daily_checkins where user_id = v_uid
  ),
  gaps as (
    select day, day - (row_number() over (order by day))::int as anchor
    from days
  ),
  seg as (
    select anchor, count(*)::int as len, max(day) as last_day
    from gaps
    group by anchor
  )
  select coalesce((
    select s.len
    from seg s
    where (v_today_checked and s.last_day = v_today)
       or (not v_today_checked and s.last_day = v_today - 1)
    limit 1), 0)
  into v_streak;

  select coalesce(daily_goal, 20) into v_goal
  from public.profiles where user_id = v_uid;

  -- 今日已答：与 practice_dashboard 同口径（北京时间当天 0 点起，含全部题型）
  select count(*)::int into v_today_answers
  from public.practice_answers
  where user_id = v_uid
    and answered_at >= public.practice_day_start();

  return jsonb_build_object(
    'month', to_char(v_month, 'YYYY-MM'),
    'today', to_char(v_today, 'YYYY-MM-DD'),
    'today_checked', v_today_checked,
    'days', v_days,
    'streak_days', v_streak,
    'total_days', v_total_days,
    'daily_goal', coalesce(v_goal, 20),
    'today_answers', v_today_answers,
    'generated_at', now());
end;
$$;

comment on function public.my_checkin_calendar(date) is
  '签到月历：p_month 归一到月初（未来月夹回本月），返回本月已签到日期、全局连续/累计天数、今日目标与今日已答。日界北京时间。';

revoke execute on function public.my_checkin_calendar(date) from public, anon;
grant execute on function public.my_checkin_calendar(date) to authenticated;

-- =====================================================================
-- 2) record_daily_checkin：只追加 today_answers（0107 函数体原样保留）
-- =====================================================================
create or replace function public.record_daily_checkin()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_today date := (now() at time zone 'Asia/Shanghai')::date;
  v_goal smallint;
  v_streak int := 0;
  v_total int;
  v_today_answers int := 0;
begin
  insert into public.daily_checkins (user_id, day)
  values (v_uid, v_today)
  on conflict (user_id, day) do nothing;

  select daily_goal into v_goal from public.profiles where user_id = v_uid;

  select count(*) into v_total
  from public.daily_checkins where user_id = v_uid;

  -- 连续段：把日期按行号错位（day - row_number），同一段连续日期的 anchor 相同。
  -- 取"最后一天所在的那一段"的长度 —— 今天刚插入，所以最后一天就是今天。
  with days as (
    select day from public.daily_checkins where user_id = v_uid
  ),
  gaps as (
    select day, day - (row_number() over (order by day))::int as anchor
    from days
  )
  select count(*) into v_streak
  from gaps
  where anchor = (select anchor from gaps order by day desc limit 1);

  -- 追加：今日已答（与 practice_dashboard / my_checkin_calendar 同口径）
  select count(*)::int into v_today_answers
  from public.practice_answers
  where user_id = v_uid
    and answered_at >= public.practice_day_start();

  return jsonb_build_object(
    'day', to_char(v_today, 'YYYY-MM-DD'),
    'streak_days', coalesce(v_streak, 0),
    'total_days', coalesce(v_total, 0),
    'daily_goal', coalesce(v_goal, 20),
    'today_answers', v_today_answers);
end;
$$;

comment on function public.record_daily_checkin() is
  '记录今天已打卡（幂等）并返回连续打卡天数、累计天数、今日目标与今日已答。客户端在完成练习后的签到弹窗里调用。';

revoke execute on function public.record_daily_checkin() from public, anon;
grant execute on function public.record_daily_checkin() to authenticated;

notify pgrst, 'reload schema';
