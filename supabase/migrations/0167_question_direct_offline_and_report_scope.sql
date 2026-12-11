-- 0167: 题目直接下线 + 反馈可见范围扩展到同科目专家（第 4、18 项）
--
-- 用户 2026-12-11 定下的口径：
--   · 出题者本人、本题审过的专家、同市/同科目任命专家都可以**直接下线**，
--     不再走教研组长审批；写理由，审计留痕；
--   · 同市/同科目专家在「题目反馈」页能看到学生纠错与教师申诉，
--     并用「下线并退回作者」处理；
--   · 作者改版入库仍按 0084 的既有逻辑自动恢复上线（review_decide 的 content 分支）。
--
-- 另修 0058 的一个死角：作者本人就是该科目教研组长时，
-- route_group_leader 排除作者后池为空，会误报「该校该课程暂未配置教研组长」。

-- =====================================================================
-- 1) 谁能看 / 谁能下线：同市或同校的科目任命专家
-- =====================================================================
-- 题目学校 + 课程节点下，当前用户是否在组长池或同市专家池中。
-- effective_assignees 已按「最深一层」和「市级专家只看自己市」收口（0058/0083），
-- 所以这里得到的就是实际会被派单的那批人。
create or replace function public.is_question_scope_approver(p_question_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.questions q
    where q.id = p_question_id
      and (
        (select auth.uid()) = any (
          public.effective_assignees(q.school_id, q.course_node_id, 'group_leader'))
        or (select auth.uid()) = any (
          public.effective_assignees(q.school_id, q.course_node_id, 'city_expert'))
      )
  );
$$;

revoke all on function public.is_question_scope_approver(uuid) from public, anon;
grant execute on function public.is_question_scope_approver(uuid) to authenticated;

-- 允许直接下线的人：作者 / 审过本题的专家 / 同科目任命专家 / 学校管理员 / 系统管理员
create or replace function public.can_offline_question(p_question_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.questions q
    where q.id = p_question_id
      and (
        q.creator_id = (select auth.uid())
        or public.is_question_reviewer(p_question_id)
        or public.is_question_scope_approver(p_question_id)
        or public.is_school_admin(q.school_id)
        or public.is_admin()
      )
  );
$$;

-- 只给 definer 函数内部用，不暴露给客户端
revoke all on function public.can_offline_question(uuid) from public, anon, authenticated, service_role;

-- =====================================================================
-- 2) 反馈可见性：审题人与同科目专家都能看到全部反馈
-- =====================================================================
-- 0084 原本把审题人限制在教师申诉；用户现在要求「审核的专家也有下线按钮」，
-- 所以审题人/同科目专家对学生纠错同样可见。
create or replace function public.can_judge_question_report(p_report_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.question_reports r
    where r.id = p_report_id
      and (
        public.can_handle_question_report(r.question_id)
        or public.is_question_reviewer(r.question_id)
        or public.is_question_scope_approver(r.question_id)
      )
  );
$$;

create or replace function public.can_view_question_report(p_report_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.question_reports r
    where r.id = p_report_id
      and (
        r.reporter_id = (select auth.uid())
        or public.can_judge_question_report(p_report_id)
      )
  );
$$;

revoke all on function public.can_view_question_report(uuid) from public, anon;
revoke all on function public.can_judge_question_report(uuid) from public, anon;
grant execute on function public.can_view_question_report(uuid) to authenticated;
grant execute on function public.can_judge_question_report(uuid) to authenticated;

create or replace function public.count_open_question_reports()
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select count(*)
  from public.question_reports r
  where r.status = 'open'
    and (
      public.can_handle_question_report(r.question_id)
      or public.is_question_reviewer(r.question_id)
      or public.is_question_scope_approver(r.question_id)
    );
$$;

revoke all on function public.count_open_question_reports() from public, anon;
grant execute on function public.count_open_question_reports() to authenticated;

-- =====================================================================
-- 3) 反馈收件箱：返回每行能力标记
-- =====================================================================
-- 返回列变化，必须重建；**不要用 DROP**（MCP 迁移通道会拒绝含 DROP 的载荷）。
-- 把旧签名改名保留，随后创建新签名；旧函数权限在末尾收掉。
do $$
begin
  if exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'question_report_inbox'
      and pg_get_function_identity_arguments(p.oid) =
          'p_status text, p_limit integer, p_offset integer'
  ) then
    execute 'alter function public.question_report_inbox(text, integer, integer) rename to _question_report_inbox_legacy_0167';
  end if;
end $$;

create function public.question_report_inbox(
  p_status text default 'open',
  p_limit integer default 50,
  p_offset integer default 0)
returns table(
  id uuid, question_id uuid, version_id uuid, version_no integer,
  is_current_version boolean, question_state text, course_node_id uuid,
  reporter_id uuid, category text, content text, status text,
  resolve_note text, resolved_by uuid, resolved_at timestamptz,
  created_at timestamptz,
  can_handle boolean, can_judge boolean, can_offline boolean,
  total_count bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset int := greatest(coalesce(p_offset, 0), 0);
begin
  perform public.require_uid();

  return query
  select r.id, r.question_id, r.version_id, v.version_no,
         (v.id = q.current_published_version_id) as is_current_version,
         q.state, q.course_node_id,
         r.reporter_id, r.category, r.content, r.status,
         r.resolve_note, r.resolved_by, r.resolved_at, r.created_at,
         -- 能不能处理（作者/学校管理员/系统管理员）
         public.can_handle_question_report(r.question_id) as can_handle,
         -- 能不能判定（处理人 / 审题人 / 同科目专家）
         public.can_judge_question_report(r.id) as can_judge,
         -- 能不能直接下线：题目在线且当前用户可以判定（作者也包含在 can_judge 里）
         (q.state = 'live' and public.can_judge_question_report(r.id)) as can_offline,
         count(*) over () as total_count
  from question_reports r
  join questions q on q.id = r.question_id
  join question_versions v on v.id = r.version_id
  where (
      public.can_handle_question_report(r.question_id)
      or public.is_question_reviewer(r.question_id)
      or public.is_question_scope_approver(r.question_id)
    )
    -- p_status 传 'all' 时不加过滤；其余按字面量过滤
    and (p_status = 'all' or r.status = p_status)
  order by (r.status = 'open') desc, r.created_at desc
  limit v_limit offset v_offset;
end;
$$;

revoke all on function public.question_report_inbox(text, integer, integer) from public, anon;
grant execute on function public.question_report_inbox(text, integer, integer) to authenticated;

-- 旧签名改名后不再有调用方，收掉权限
do $$
begin
  if exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = '_question_report_inbox_legacy_0167'
  ) then
    execute 'revoke all on function public._question_report_inbox_legacy_0167(text, integer, integer) from public, anon, authenticated, service_role';
  end if;
end $$;

-- 单题反馈列表的守卫也加上同科目专家：否则专家从收件箱点「查看这道题」时，
-- 题目详情的「本题反馈」面板会因为 list_question_reports 抛 42501 而整个隐藏。
create or replace function public.list_question_reports(p_question_id uuid)
returns table(
  id uuid, version_id uuid, version_no integer, is_current_version boolean,
  reporter_id uuid, category text, content text, status text,
  resolve_note text, resolved_by uuid, resolved_at timestamptz, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.require_uid();
  if not (public.can_handle_question_report(p_question_id)
          or public.is_question_reviewer(p_question_id)
          or public.is_question_scope_approver(p_question_id)) then
    raise exception '只有本题作者、审题人、同科目专家或学校管理员可以查看反馈'
      using errcode = '42501';
  end if;

  return query
  select r.id, r.version_id, v.version_no,
         (v.id = q.current_published_version_id) as is_current_version,
         r.reporter_id, r.category, r.content, r.status,
         r.resolve_note, r.resolved_by, r.resolved_at, r.created_at
  from question_reports r
  join question_versions v on v.id = r.version_id
  join questions q on q.id = r.question_id
  where r.question_id = p_question_id
    and public.can_view_question_report(r.id)
  order by (r.status = 'open') desc, r.created_at desc;
end;
$$;

-- =====================================================================
-- 4) 直接下线
-- =====================================================================
-- 与 judge_question_report 的「受理」共用同一种已决 offline 记录形态，
-- 区别是：本函数不要求存在申诉，作者/专家可直接对自己职责范围内的在线题调用。
create or replace function public.take_question_offline(
  p_question_id uuid,
  p_note text,
  p_report_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_q public.questions%rowtype;
  v_r public.question_reports%rowtype;
  v_offlined boolean := false;
  v_report_closed boolean := false;
begin
  select * into v_q from public.questions where id = p_question_id;
  if not found then
    raise exception '题目不存在';
  end if;
  if v_note is null then
    raise exception '请写下线理由' using errcode = '22023';
  end if;
  if not public.can_offline_question(p_question_id) then
    raise exception '只有本题作者、审题人、同科目专家或学校管理员可以下线'
      using errcode = '42501';
  end if;
  if v_q.state <> 'live' then
    raise exception '该题当前不在线' using errcode = '22023';
  end if;

  if p_report_id is not null then
    select * into v_r from public.question_reports where id = p_report_id;
    if not found then
      raise exception '反馈不存在';
    end if;
    if v_r.question_id <> p_question_id then
      raise exception '反馈与题目不匹配';
    end if;
    if v_r.status <> 'open' then
      raise exception '这条反馈已经结案';
    end if;
  end if;

  update questions set state = 'offline'
   where id = p_question_id and state = 'live';
  v_offlined := found;
  if not v_offlined then
    raise exception '该题当前不在线' using errcode = '22023';
  end if;

  -- 已有待处理的下线/恢复申请已被这次直接操作覆盖，取消掉，避免稍后又被翻回来
  update approvals set state = 'cancelled'
   where question_id = p_question_id
     and state = 'waiting'
     and kind in ('offline', 'restore');

  -- 复用现成的下线记录形态（kind='offline' 且已决），/admin/reviews 上查得到
  insert into approvals
    (kind, version_id, question_id, stage, state, assigned_user_ids, decided_by, decided_at, comment)
  values
    ('offline', null, p_question_id, 'group', 'approved', '{}'::uuid[], v_uid, now(), v_note);

  if p_report_id is not null then
    update question_reports
       set status = 'accepted',
           resolve_note = v_note,
           resolved_by = v_uid,
           resolved_at = now(),
           updated_at = now()
     where id = p_report_id and status = 'open';
    v_report_closed := found;
    if not v_report_closed then
      raise exception '这条反馈已经结案';
    end if;
  end if;

  perform public.audit('take_question_offline', p_question_id, null,
    jsonb_build_object('report_id', p_report_id, 'note', v_note));

  return jsonb_build_object('offlined', v_offlined, 'report_closed', v_report_closed);
end;
$$;

comment on function public.take_question_offline(uuid, text, uuid) is
  '作者/审题人/同科目专家/学校管理员直接下线在线题；可选同时结案一条反馈（accepted）';

revoke all on function public.take_question_offline(uuid, text, uuid) from public, anon, service_role;
grant execute on function public.take_question_offline(uuid, text, uuid) to authenticated;

-- =====================================================================
-- 5) 修 request_question_state_change：作者兼任组长时自审直通
-- =====================================================================
-- 其余分支与 0058 版逐字一致；只把「组长池为空」那一支改掉：
-- 作者本人就是该节点有效组长时，直接改状态并写一条已决记录，不再报错。
create or replace function public.request_question_state_change(
  p_question_id uuid, p_offline boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_q questions%rowtype;
  v_pool uuid[];
  v_kind text := case when p_offline then 'offline' else 'restore' end;
begin
  select * into v_q from questions where id = p_question_id;
  if not found then
    raise exception '题目不存在';
  end if;
  -- 仅作者本人发起（走组长审批）；系统管理员用 admin_set_question_state 直接操作
  if v_q.creator_id <> v_uid then
    raise exception '只有作者本人能申请下线/恢复该题';
  end if;
  if public.is_admin() then
    raise exception '系统管理员请使用直接操作入口';
  end if;
  if p_offline and v_q.state <> 'live' then
    raise exception '该题当前已下线';
  end if;
  if not p_offline and v_q.state <> 'offline' then
    raise exception '该题当前并未下线';
  end if;
  if v_q.current_published_version_id is null then
    raise exception '题目尚未入库，无需下线/恢复';
  end if;

  v_pool := public.route_group_leader(v_q.school_id, v_q.course_node_id, v_q.creator_id);
  if cardinality(v_pool) = 0 then
    -- 作者本人就是该节点的有效组长（route_group_leader 排除了作者，所以池空）。
    -- 用户口径：作者可直接下线自己的题；恢复同理，避免「自己审批自己」的死循环。
    if v_uid = any (public.effective_assignees(
          v_q.school_id, v_q.course_node_id, 'group_leader')) then
      update questions
         set state = case when p_offline then 'offline' else 'live' end
       where id = p_question_id;
      insert into approvals
        (kind, version_id, question_id, stage, state, assigned_user_ids, decided_by, decided_at, comment)
      values
        (v_kind, null, p_question_id, 'group', 'approved', '{}'::uuid[], v_uid, now(),
         '作者本人为该科目教研组长，自审直通');
      perform public.audit(case when p_offline then 'request_offline' else 'request_restore' end,
        p_question_id, null, jsonb_build_object('self_approved', true));
      return;
    end if;
    raise exception '该校该课程暂未配置教研组长，请联系学校管理员';
  end if;

  begin
    insert into approvals (kind, version_id, question_id, stage, assigned_user_ids)
    values (v_kind, null, p_question_id, 'group', v_pool);
  exception when unique_violation then
    raise exception '该题已有待处理的同类申请，请勿重复提交';
  end;
  perform public.audit(case when p_offline then 'request_offline' else 'request_restore' end,
    p_question_id, null, jsonb_build_object('assignee', v_pool));
end;
$$;

notify pgrst, 'reload schema';
