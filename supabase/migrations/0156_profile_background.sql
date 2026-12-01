-- 0156: 「我的」页自定义背景图（2026-12-01 用户要求）。
--
-- 背景图存 OSS 的 backgrounds/YYYY/MM/<uuid>.<ext>，profiles 只存对象 key
-- （与 avatar_url 同一口径；展示时由客户端用 OssUrl.background 拼公网域名）。
--
-- 为什么单独一条 RPC，而不是给 update_own_profile 加默认参数：
--   那个函数是**全量覆盖**（p_name / p_school_id / p_avatar_url，null 即清空）。
--   加一个 p_background_url 默认 null 的参数后，网页端与客户端现有的「改姓名/头像」
--   保存都会静默把背景清掉——这是 0016 注释里已经写过的同类坑（头像漏传即清空）。
--   独立 RPC 只碰 background_url 一列，互不影响。
--
-- 网页端本次不展示背景，所以**不动 auth_context()**：那个函数跨多次迁移，
-- 重写它的收益为零、风险不为零。客户端直接读 profiles.background_url。
--
-- 执行后 PostgREST 需要重载 schema 缓存，末尾已 notify。

alter table public.profiles
  add column if not exists background_url text;

comment on column public.profiles.background_url is
  '「我的」页背景图的 OSS 对象 key（backgrounds/YYYY/MM/<uuid>.<ext>）；null = 用默认封面。';

create or replace function public.update_own_profile_background(p_background_url text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_url text := nullif(trim(coalesce(p_background_url, '')), '');
begin
  -- 只接受服务端签名生成的短 key；超长值多半是拼错或恶意写入。
  if v_url is not null and char_length(v_url) > 1024 then
    raise exception '背景图地址过长';
  end if;

  update public.profiles
     set background_url = v_url,
         updated_at = now()
   where user_id = v_uid;

  if not found then
    raise exception '档案不存在';
  end if;
end;
$$;

revoke execute on function public.update_own_profile_background(text) from public, anon;
grant execute on function public.update_own_profile_background(text) to authenticated;

notify pgrst, 'reload schema';
