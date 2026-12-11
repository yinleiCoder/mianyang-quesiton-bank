-- 0166: 学生名册按市/学校筛 + 审批记录计数（第 11、15、16 项）
--
-- 1) list_my_students 增加 p_school_id / p_city_id。
--    返回列不变，但**参数表变了，CREATE OR REPLACE 改不了签名**。
--    这里把旧 5 参签名**改名保留**（`_list_my_students_legacy_0166`）并收掉权限，
--    再创建新 7 参签名；旧函数仍留在 schema 里但不再有调用方，避免 MCP 拒绝 DROP。
--    权限仍完全由 can_view_student 逐行收口；新增的只是范围收窄条件。
-- 2) admin_review_counts()：超管一次拿到 approval_inbox 各状态的计数，
--    审批记录页签与侧栏「审批记录」角标共用。
-- 3) decided_by 索引：第 15 项的「已处理」总数与第 16 项的计数都按它过滤。

-- ---------------------------------------------------------------------------
-- 1) list_my_students：加市/学校参数
-- ---------------------------------------------------------------------------
-- 返回列与 0065 完全一致，但参数表变了。**不要用 DROP**：
-- 本仓库的 MCP 迁移通道会把含 DROP 的载荷判成破坏性操作而拒绝执行
-- （2026-12-11 实测）；把旧签名改名保留即可，随后创建新签名。
-- 旧函数不再被任何代码调用，权限也收掉了。
do $$
begin
  if exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'list_my_students'
      and pg_get_function_identity_arguments(p.oid) =
          'p_class_id uuid, p_only_unassigned boolean, p_keyword text, p_limit integer, p_offset integer'
  ) then
    execute 'alter function public.list_my_students(uuid, boolean, text, integer, integer) rename to _list_my_students_legacy_0166';
  end if;
end $$;

create function public.list_my_students(
  p_class_id uuid default null,
  p_only_unassigned boolean default false,
  p_keyword text default null,
  p_limit integer default 100,
  p_offset integer default 0,
  p_school_id uuid default null,
  p_city_id uuid default null)
returns table(
  user_id uuid, name text, email text, phone text, avatar_url text,
  school_id uuid, class_id uuid, class_name text, class_is_active boolean,
  enroll_year smallint, major_category text, major text,
  session_count bigint, answered_count bigint, correct_count bigint, graded_count bigint,
  last_practiced_at timestamp with time zone, total_count bigint)
language plpgsql
stable security definer
set search_path = public
as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 100), 1), 200);
  v_offset int := greatest(coalesce(p_offset, 0), 0);
  v_kw text := nullif(btrim(coalesce(p_keyword, '')), '');
begin
  perform public.require_uid();
  -- 注意：plpgsql 的 OUT 参数名与列名同名，**下面所有列引用都必须带表别名**，
  -- 否则会静默取到 OUT 参数（NULL）而不是表里的列。
  return query
  with page as materialized (
    select pr.user_id as uid, pr.name as pname, pr.email as pemail, pr.phone as pphone,
           pr.avatar_url as pavatar,
           pr.school_id as pschool, pr.class_id as pclass,
           coalesce(c.name, pr.class_name) as cname,
           c.is_active as cactive,
           pr.enroll_year as pyear, pr.major_category as pcat, pr.major as pmajor,
           count(*) over () as tcount
    from profiles pr
    left join classes c on c.id = pr.class_id
    where pr.identity = 'student'
      and public.can_view_student(pr.user_id)
      and (case when p_only_unassigned then pr.class_id is null
                when p_class_id is not null then pr.class_id = p_class_id
                else true end)
      -- 市/学校只是范围收窄：看不到的学生仍由 can_view_student 挡在前面
      and (p_school_id is null or pr.school_id = p_school_id)
      and (p_city_id is null
           or exists (select 1 from schools s
                       where s.id = pr.school_id and s.city_id = p_city_id))
      and (v_kw is null
           or pr.name ilike '%' || v_kw || '%'
           or pr.email ilike '%' || v_kw || '%'
           -- 教师经常直接拿手机号找学生，搜索必须认它
           or pr.phone ilike '%' || v_kw || '%')
    order by pr.name nulls last, pr.user_id
    limit v_limit offset v_offset
  )
  -- materialized 不能省：否则 LIMIT 会在下面两个 lateral 聚合**之后**才生效。
  select g.uid, g.pname, g.pemail, g.pphone, g.pavatar, g.pschool, g.pclass, g.cname, g.cactive,
         g.pyear, g.pcat, g.pmajor,
         coalesce(s.scount, 0), coalesce(a.acount, 0), coalesce(a.ccount, 0), coalesce(a.gcount, 0),
         greatest(s.slast, a.alast), g.tcount
  from page g
  left join lateral (
    select count(*) as scount, max(ps.started_at) as slast
    from practice_sessions ps
    where ps.user_id = g.uid and ps.status <> 'abandoned'
  ) s on true
  left join lateral (
    -- graded_count 只数客观题（grading='auto'）—— 与 question_accuracy 同口径。
    select count(*) as acount,
           count(*) filter (where pa.is_correct) as ccount,
           count(*) filter (where pa.grading = 'auto') as gcount,
           max(pa.answered_at) as alast
    from practice_answers pa
    where pa.user_id = g.uid
  ) a on true
  order by g.pname nulls last, g.uid;
end;
$$;

-- 补回授权：DROP 把它们一起删了。顺序要紧 —— 先 revoke 掉默认继承来的 anon，
-- 再按原样授给 authenticated / service_role / postgres（与 0065 的 ACL 一致）。
revoke all on function public.list_my_students(uuid, boolean, text, integer, integer, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.list_my_students(uuid, boolean, text, integer, integer, uuid, uuid)
  to authenticated;
grant execute on function public.list_my_students(uuid, boolean, text, integer, integer, uuid, uuid)
  to service_role;
grant execute on function public.list_my_students(uuid, boolean, text, integer, integer, uuid, uuid)
  to postgres;

comment on function public.list_my_students(uuid, boolean, text, integer, integer, uuid, uuid) is
  '学生名册（可见性由 can_view_student 逐行收口）。p_school_id/p_city_id 为范围收窄，可空';

-- 旧签名改名后不再有任何调用方，收掉权限避免被当成第二个 RPC 入口
do $$
begin
  if exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = '_list_my_students_legacy_0166'
  ) then
    execute 'revoke all on function public._list_my_students_legacy_0166(uuid, boolean, text, integer, integer) from public, anon, authenticated, service_role';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2) 审批记录计数（超管）
-- ---------------------------------------------------------------------------
-- approval_inbox 是 security_invoker 视图；本函数 security definer，
-- 由 postgres 读取会绕过 RLS —— 所以必须自己用 is_admin() 挡一道。
create or replace function public.admin_review_counts()
returns table(state text, cnt bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception '仅系统管理员可查看审批统计' using errcode = '42501';
  end if;
  return query
  select a.state, count(*)
  from public.approval_inbox a
  group by a.state;
end;
$$;

revoke all on function public.admin_review_counts() from public, anon, service_role;
grant execute on function public.admin_review_counts() to authenticated;

-- ---------------------------------------------------------------------------
-- 3) decided_by 索引（「已处理」计数与记录页按它过滤）
-- ---------------------------------------------------------------------------
create index if not exists idx_approvals_decided_by
  on public.approvals (decided_by) where decided_by is not null;
create index if not exists idx_paper_approvals_decided_by
  on public.paper_approvals (decided_by) where decided_by is not null;

notify pgrst, 'reload schema';
