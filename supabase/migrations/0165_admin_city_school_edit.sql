-- 0165: 市 / 学校信息编辑（第 6、7 项）
--
-- 市管理此前只有「建市 / 停用启用」，学校管理只有「建校 / 改市 / 停用启用」，
-- 名称和代码建错了只能删了重建（市/学校都挂着外键，实际删不掉）。
-- 这里补两个超管 RPC。
--
-- 口径：
--   · 市：name 与 code 都唯一（0082），冲突转成中文提示；
--   · 学校：code 唯一、name 允许重名（0002）；改市仍走已有的 admin_set_school_city，
--     不在这个函数里混两条写路径。

create or replace function public.admin_update_city(
  p_city_id uuid, p_name text, p_code text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_code text := upper(btrim(coalesce(p_code, '')));
begin
  if not public.is_admin() then
    raise exception '仅系统管理员可维护市';
  end if;
  if v_name = '' or v_code = '' then
    raise exception '市名称与代码不能为空';
  end if;
  begin
    update cities set name = v_name, code = v_code where id = p_city_id;
    if not found then
      raise exception '市不存在';
    end if;
  exception when unique_violation then
    raise exception '该市名称或代码与现有记录重复';
  end;
  perform public.audit('admin_update_city', null, null,
    jsonb_build_object('city_id', p_city_id, 'name', v_name, 'code', v_code));
end;
$$;

comment on function public.admin_update_city(uuid, text, text) is
  '修改市名称与代码（0082 起名称/代码都唯一）。仅系统管理员';

create or replace function public.admin_update_school(
  p_school_id uuid, p_name text, p_code text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_code text := upper(btrim(coalesce(p_code, '')));
begin
  if not public.is_admin() then
    raise exception '仅系统管理员可维护学校';
  end if;
  if v_name = '' or v_code = '' then
    raise exception '学校名称与代码不能为空';
  end if;
  begin
    update schools set name = v_name, code = v_code where id = p_school_id;
    if not found then
      raise exception '学校不存在';
    end if;
  exception when unique_violation then
    raise exception '该校代码与现有学校重复';
  end;
  perform public.audit('admin_update_school', null, null,
    jsonb_build_object('school_id', p_school_id, 'name', v_name, 'code', v_code));
end;
$$;

comment on function public.admin_update_school(uuid, text, text) is
  '修改学校名称与代码（代码唯一，名称允许重名）。仅系统管理员；改市仍走 admin_set_school_city';

revoke all on function public.admin_update_city(uuid, text, text) from public, anon, service_role;
revoke all on function public.admin_update_school(uuid, text, text) from public, anon, service_role;
grant execute on function public.admin_update_city(uuid, text, text) to authenticated;
grant execute on function public.admin_update_school(uuid, text, text) to authenticated;

notify pgrst, 'reload schema';
