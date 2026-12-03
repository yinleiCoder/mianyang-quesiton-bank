-- 登录设备管理（2026-12-02）
--
-- 为什么另建一张表：auth.sessions.user_agent 只有 "Dart/3.14 (dart:io)" / "node"，
-- 分不清手机型号与桌面机；友好名、App 版本、最近心跳放在 public.user_devices。
-- 会话本体仍以 auth.sessions 为准：删除会话 → refresh token 级联失效
--（0072_self_service_password_reset 已用同一条路径）。
--
-- 安全：本表不开放写策略，注册/列举/下线三个动作全走 SECURITY DEFINER RPC；
-- 读策略只允许本人（将来若直接查表也不会越权）。
--
-- 执行后如客户端仍报 PGRST202：notify pgrst, 'reload schema'; 已写在本文件末尾。

create table public.user_devices (
  session_id   uuid primary key references auth.sessions(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  device_name  text not null default '',
  platform     text not null default '',
  app_version  text not null default '',
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create index user_devices_user_id_idx
  on public.user_devices (user_id);

alter table public.user_devices enable row level security;

grant select on public.user_devices to authenticated;
revoke all on public.user_devices from anon;

create policy user_devices_select_own
  on public.user_devices
  for select
  to authenticated
  using (user_id = (select auth.uid()));

-- 注册 / 心跳：返回 false 表示“这个会话已经不在 auth.sessions 里了”（被其他设备下线）。
-- 每次调用同时刷新 last_seen_at；客户端壳层每 60 秒与回前台时各调一次
-- （2026-12-03 从 5 分钟收紧，否则被踢后要等 5 分钟才有反应）。
create or replace function public.register_user_device(
  p_device_name text,
  p_platform text,
  p_app_version text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_session uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
begin
  if v_uid is null or v_session is null then
    return false;
  end if;

  if not exists (
    select 1 from auth.sessions
    where id = v_session and user_id = v_uid
  ) then
    return false;
  end if;

  insert into public.user_devices (
    session_id, user_id, device_name, platform, app_version, last_seen_at
  )
  values (
    v_session,
    v_uid,
    left(coalesce(nullif(btrim(p_device_name), ''), '客户端'), 120),
    left(coalesce(nullif(btrim(p_platform), ''), '未知平台'), 40),
    left(coalesce(btrim(p_app_version), ''), 40),
    now()
  )
  on conflict (session_id) do update
    set device_name = excluded.device_name,
        platform = excluded.platform,
        app_version = excluded.app_version,
        last_seen_at = now();

  return true;
end;
$$;

-- 列出本人的会话。auth.sessions 里有网页端（node）与客户端（Dart/...），
-- 用名称兜底让没有 user_devices 行的旧会话也能显示。
create or replace function public.list_my_devices()
returns table (
  session_id uuid,
  device_name text,
  platform text,
  app_version text,
  ip text,
  user_agent text,
  created_at timestamptz,
  last_seen_at timestamptz,
  is_current boolean
)
language sql
security definer
set search_path = public
as $$
  select
    s.id,
    coalesce(
      nullif(d.device_name, ''),
      case
        when s.user_agent ilike 'Dart/%' then '客户端'
        when s.user_agent ilike '%Mozilla%' or s.user_agent ilike 'node%' then '网页端'
        else coalesce(nullif(s.user_agent, ''), '未知设备')
      end
    ),
    coalesce(d.platform, ''),
    coalesce(d.app_version, ''),
    host(s.ip),
    s.user_agent,
    s.created_at,
    coalesce(d.last_seen_at, s.updated_at, s.created_at),
    s.id = nullif(auth.jwt() ->> 'session_id', '')::uuid
  from auth.sessions s
  left join public.user_devices d on d.session_id = s.id
  where s.user_id = auth.uid()
  order by coalesce(d.last_seen_at, s.updated_at, s.created_at) desc nulls last
  limit 100;
$$;

-- 下线：删除 auth.sessions 行 → auth.refresh_tokens 与 user_devices 级联删除。
-- 已签发的 access token 仍有效到过期（最长 1 小时），客户端心跳会在分钟级发现。
create or replace function public.revoke_user_device(p_session_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_count integer := 0;
begin
  if v_uid is null or p_session_id is null then
    return false;
  end if;

  delete from auth.sessions
  where id = p_session_id and user_id = v_uid;

  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

-- 权限收口：只给登录用户，匿名/公开一律不可执行。
revoke all on function public.register_user_device(text, text, text) from public, anon;
revoke all on function public.list_my_devices() from public, anon;
revoke all on function public.revoke_user_device(uuid) from public, anon;
grant execute on function public.register_user_device(text, text, text) to authenticated;
grant execute on function public.list_my_devices() to authenticated;
grant execute on function public.revoke_user_device(uuid) to authenticated;

notify pgrst, 'reload schema';
