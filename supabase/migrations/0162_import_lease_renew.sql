-- 0162: 解析租约续命
--
-- 为什么需要：import_claim_pages 给的租约默认 5 分钟。模型一次调用（尤其带图的
-- hybrid 解析）可能超过 5 分钟，租约一过期，这页就会被另一个标签页/设备重新认领；
-- 旧 runner 事后保存冲突（0160 起是 PT409，不会再有日志风暴），但模型的钱已经白花了。
--
-- 客户端在等模型返回期间每 60 秒对本批每一页续一次（lib/import-parse-client.js）。
-- 返回 false = 这页已经被别人接手（lease_token 不匹配或已不是 running），
-- 调用方据此停止等待/放弃这一页，而不是等到保存时才发现。
--
-- 只续租、不认领：attempts 不增加，状态不变；条件里同时带 lease_token 与 status='running'，
-- 不会把已经保存/失败的页重新拉起来。

create or replace function public.import_renew_lease(
  p_job_id uuid,
  p_page_no integer,
  p_lease_token uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
begin
  if not exists (select 1 from import_jobs where id = p_job_id and created_by = v_uid) then
    raise exception '任务不存在，或你不是它的创建者';
  end if;

  update import_job_pages
     set lease_expires_at = now() + interval '5 minutes'
   where job_id = p_job_id
     and page_no = p_page_no
     and lease_token = p_lease_token
     and status = 'running';

  return found;
end;
$$;

revoke all on function public.import_renew_lease(uuid, integer, uuid) from public, anon;
grant execute on function public.import_renew_lease(uuid, integer, uuid) to authenticated;

notify pgrst, 'reload schema';
