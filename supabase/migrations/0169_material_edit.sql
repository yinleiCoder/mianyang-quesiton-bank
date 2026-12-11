-- 0169: 复习资料编辑与重新上传（第 5 项）
--
-- 0070 只有 create / delete / set_published 三个写路径；传错标题、简介或科目，
-- 或者想换一份文件，只能删了重传（下载次数与创建时间都会丢）。
-- 这里补两条：只改信息，以及换文件（文件已由浏览器直传 OSS，服务端只改行并删旧对象）。
--
-- 权限与删除同口径：作者本人或系统管理员。

create or replace function public.update_review_material(
  p_id uuid,
  p_title text,
  p_description text,
  p_course_node_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_row public.review_materials%rowtype;
  v_title text := btrim(coalesce(p_title, ''));
begin
  select * into v_row from review_materials where id = p_id for update;
  if not found then
    raise exception '资料不存在或已被删除';
  end if;
  if v_row.creator_id is distinct from v_uid and not public.is_admin() then
    raise exception '只能编辑自己上传的资料' using errcode = '42501';
  end if;
  if char_length(v_title) < 1 or char_length(v_title) > 120 then
    raise exception '标题需在 1~120 字之间';
  end if;

  update review_materials
     set title = v_title,
         description = nullif(btrim(coalesce(p_description, '')), ''),
         course_node_id = p_course_node_id
   where id = p_id;

  perform public.audit('update_review_material', null, null,
    jsonb_build_object('material_id', p_id, 'title', v_title));
end;
$$;

comment on function public.update_review_material(uuid, text, text, uuid) is
  '编辑资料标题/简介/所属科目。作者或系统管理员';

create or replace function public.replace_review_material(
  p_id uuid,
  p_object_key text,
  p_bucket text,
  p_size bigint,
  p_mime text,
  p_title text,
  p_description text,
  p_course_node_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_row public.review_materials%rowtype;
  v_title text := btrim(coalesce(p_title, ''));
  v_old jsonb;
begin
  select * into v_row from review_materials where id = p_id for update;
  if not found then
    raise exception '资料不存在或已被删除';
  end if;
  if v_row.creator_id is distinct from v_uid and not public.is_admin() then
    raise exception '只能编辑自己上传的资料' using errcode = '42501';
  end if;

  -- key 必须是服务端 sign 路由生成的那一种，不信任客户端路径
  if p_object_key !~ '^materials/\d{4}/\d{2}/[0-9a-f-]{36}\.[a-z0-9]+$' then
    raise exception '非法的对象路径';
  end if;
  if char_length(v_title) < 1 or char_length(v_title) > 120 then
    raise exception '标题需在 1~120 字之间';
  end if;

  v_old := jsonb_build_object(
    'object_key', v_row.object_key,
    'bucket', v_row.bucket,
    'title', v_row.title);

  begin
    update review_materials
       set object_key = p_object_key,
           bucket = coalesce(p_bucket, ''),
           size = greatest(coalesce(p_size, 0), 0),
           mime = coalesce(p_mime, ''),
           kind = public.material_kind_from_key(p_object_key),
           title = v_title,
           description = nullif(btrim(coalesce(p_description, '')), ''),
           course_node_id = p_course_node_id
     where id = p_id;
  exception when unique_violation then
    raise exception '该文件已被其他资料引用，请重新上传';
  end;

  perform public.audit('replace_review_material', null, null,
    jsonb_build_object('material_id', p_id, 'old_key', v_row.object_key, 'new_key', p_object_key));

  return v_old;
end;
$$;

comment on function public.replace_review_material(uuid, text, text, bigint, text, text, text, uuid) is
  '替换资料文件与信息，返回旧 object_key/bucket 给 /api/materials/replace 删旧对象。作者或系统管理员';

revoke all on function public.update_review_material(uuid, text, text, uuid) from public, anon, service_role;
revoke all on function public.replace_review_material(uuid, text, text, bigint, text, text, text, uuid)
  from public, anon, service_role;
grant execute on function public.update_review_material(uuid, text, text, uuid) to authenticated;
grant execute on function public.replace_review_material(uuid, text, text, bigint, text, text, text, uuid)
  to authenticated;

notify pgrst, 'reload schema';
