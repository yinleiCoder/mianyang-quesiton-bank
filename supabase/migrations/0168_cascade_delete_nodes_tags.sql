-- 0168: 科目节点 / 知识点级联删除（第 8、13 项）
--
-- 用户 2026-12-11 的口径（**安全优先**）：
--   · 删除专业大类/专业/课程或知识点时，连同其下的题目一起删除；
--   · 但只要有任何题目被试卷（含草稿）引用、或已有考试成绩，**整次删除阻止**，
--     列出数量，要求先把题目移出试卷/迁移；绝不删除试卷、题项或成绩。
--   · 科目节点下还有班级、试卷或 AI 导入任务时同样阻止（这些外键是 RESTRICT）。
--   · 复习资料挂在节点上时置为未归类（资料保留）。
--
-- 题库按设计没有删除入口；这里沿用 0104 `app.allow_paper_delete` 的事务级开关模式，
-- 只在这几个超管 RPC 内部打开，不给守卫留常驻后门。
--
-- ⚠ 本文件包含 DELETE 语句，Supabase MCP 的 apply_migration 会把它判成破坏性载荷并拒绝；
--    必须在 SQL Editor / psql / supabase db 里手工执行一次。
--    只读的 admin_node_delete_preview / admin_tag_delete_preview 已通过 MCP 单独应用。

-- =====================================================================
-- 1) 守卫：允许级联删除题目时穿过「不可变」检查
-- =====================================================================
-- 注意：0164 刚恢复的 user_cleanup 分支不能丢；这里在它之上再加一个 DELETE 口子。
create or replace function public.guard_version_immutable()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- 科目/知识点级联删除题目（只有本迁移的 RPC 会打开这个开关）
  if tg_op = 'DELETE' and current_setting('app.allow_question_delete', true) = 'on' then
    return old;
  end if;

  if old.status in ('published', 'superseded', 'retracted') then
    if tg_op = 'UPDATE'
       and old.status = 'published' and new.status = 'superseded'
       and current_setting('app.allow_supersede', true) = 'on'
       and new.question_id is not distinct from old.question_id
       and new.version_no is not distinct from old.version_no
       and new.change_type is not distinct from old.change_type
       and new.base_version_id is not distinct from old.base_version_id
       and new.qtype is not distinct from old.qtype
       and new.difficulty is not distinct from old.difficulty
       and new.content is not distinct from old.content
       and new.search_text is not distinct from old.search_text
       and new.created_by is not distinct from old.created_by
       and new.submitted_at is not distinct from old.submitted_at
       and new.published_at is not distinct from old.published_at
       and new.created_at is not distinct from old.created_at then
      return new;
    end if;
    if tg_op = 'UPDATE'
       and old.status = 'retracted' and new.status = 'draft'
       and current_setting('app.allow_unretract', true) = 'on'
       and (to_jsonb(new) - 'status') is not distinct from (to_jsonb(old) - 'status') then
      return new;
    end if;
    -- 用户注销清理（0023/0164）
    if tg_op = 'UPDATE'
       and current_setting('app.user_cleanup', true) = 'on'
       and old.created_by is not null and new.created_by is null
       and (to_jsonb(new) - 'created_by') is not distinct from (to_jsonb(old) - 'created_by') then
      return new;
    end if;
    raise exception '该状态的版本不可直接修改';
  end if;

  if tg_op = 'DELETE' then
    if old.status <> 'draft' then
      raise exception '只能删除纯草稿版本';
    end if;
    return old;
  end if;
  return new;
end;
$$;

-- 审批守卫：补 DELETE 口子，并把非已决行的 DELETE 明确 return old（0048 的坑：
-- 返回 NEW 在 BEFORE DELETE 里等于 NULL，会静默取消删除）。
create or replace function public.guard_approval_immutable()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.state in ('approved', 'returned', 'cancelled') then
    if tg_op = 'DELETE' then
      if current_setting('app.allow_question_delete', true) = 'on' then
        return old;
      end if;
      raise exception '已决审批记录不可修改或删除';
    end if;
    -- 用户注销清理：只允许从处理人池里移除人、以及把 decided_by 置空，其余字段原样。
    if current_setting('app.user_cleanup', true) = 'on'
       and new.assigned_user_ids <@ old.assigned_user_ids
       and (new.decided_by is null or new.decided_by = old.decided_by)
       and (to_jsonb(new) - 'assigned_user_ids' - 'decided_by')
           is not distinct from (to_jsonb(old) - 'assigned_user_ids' - 'decided_by') then
      return new;
    end if;
    raise exception '已决审批记录不可修改或删除';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

-- =====================================================================
-- 2) 内部助手：删一批题目及其个人数据（不动试卷/成绩）
-- =====================================================================
create or replace function public._delete_questions_cascade(p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_paper_q bigint;
begin
  if p_ids is null or cardinality(p_ids) = 0 then
    return;
  end if;

  -- 被任何试卷（含草稿）引用的题目 → 整次阻止；绝不动 paper_items / exam_answers
  select count(distinct pi.question_id) into v_paper_q
  from paper_items pi
  where pi.question_id = any (p_ids)
     or pi.question_version_id in (
       select id from question_versions where question_id = any (p_ids));

  if v_paper_q > 0 then
    raise exception '有 % 道题已被试卷引用，请先把这些题移出试卷或迁移到其他节点后再删除', v_paper_q;
  end if;

  perform set_config('app.allow_question_delete', 'on', true);

  -- 顺序：先删引用方，再删版本，最后删题目。
  -- practice_* 的 version_id 没有 ON DELETE 级联，必须先按 question_id 清掉。
  delete from question_comments where question_id = any (p_ids);
  delete from question_reports where question_id = any (p_ids);
  delete from practice_answers where question_id = any (p_ids);
  delete from practice_session_items where question_id = any (p_ids);
  delete from question_favorites where question_id = any (p_ids);
  delete from approvals where question_id = any (p_ids);
  delete from version_tags
   where version_id in (select id from question_versions where question_id = any (p_ids));
  delete from question_versions where question_id = any (p_ids);
  delete from questions where id = any (p_ids);

  perform set_config('app.allow_question_delete', 'off', true);

  -- 0055 的教训：import_job_items 的幂等锚点被 SET NULL 后，同一份文件重跑会空回 id
  update import_job_items
     set status = 'pending', question_id = null, version_id = null
   where status = 'imported' and question_id is null;

  -- 练习会话表头不会自动消失；没有明细行的空壳会让「历史」看起来有 N 题点进去却是空的
  delete from practice_sessions ps
   where not exists (
     select 1 from practice_session_items i where i.session_id = ps.id);
end;
$$;

-- 只给本迁移的超管 RPC 调用，不暴露给客户端
revoke all on function public._delete_questions_cascade(uuid[]) from public, anon, authenticated, service_role;

-- =====================================================================
-- 3) 科目节点：预览 + 级联删除
-- =====================================================================
create or replace function public.admin_node_delete_preview(p_node_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_nodes uuid[];
begin
  if not public.is_admin() then
    raise exception '仅系统管理员可维护科目树' using errcode = '42501';
  end if;

  with recursive sub as (
    select id from subject_nodes where id = p_node_id
    union all
    select sn.id from subject_nodes sn join sub s on sn.parent_id = s.id
  )
  select coalesce(array_agg(id), '{}'::uuid[]) into v_nodes from sub;
  if cardinality(v_nodes) = 0 then
    raise exception '节点不存在';
  end if;

  return jsonb_build_object(
    'nodes', cardinality(v_nodes),
    'questions', (
      select count(*) from questions where course_node_id = any (v_nodes)),
    'paper_questions', (
      select count(distinct pi.question_id)
      from paper_items pi join questions q on q.id = pi.question_id
      where q.course_node_id = any (v_nodes)),
    'papers', (
      select count(*) from papers where course_node_id = any (v_nodes)),
    'classes', (
      select count(*) from classes where major_node_id = any (v_nodes)),
    'import_jobs', (
      select count(*) from import_jobs where course_node_id = any (v_nodes)),
    'materials', (
      select count(*) from review_materials where course_node_id = any (v_nodes)),
    'practice_answers', (
      select count(*) from practice_answers
      where question_id in (select id from questions where course_node_id = any (v_nodes))),
    'exam_answers', (
      select count(*) from exam_answers ea
      join paper_items pi on pi.id = ea.paper_item_id
      join questions q on q.id = pi.question_id
      where q.course_node_id = any (v_nodes))
  );
end;
$$;

create or replace function public.admin_node_delete_cascade(p_node_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_nodes uuid[];
  v_qids uuid[];
  v_papers bigint;
  v_classes bigint;
  v_imports bigint;
  v_q_deleted bigint := 0;
  v_id uuid;
begin
  if not public.is_admin() then
    raise exception '仅系统管理员可维护科目树' using errcode = '42501';
  end if;

  -- depth 从深到浅：父节点的 parent_id 外键是 RESTRICT，必须先删叶子
  with recursive sub as (
    select id, 0 as depth from subject_nodes where id = p_node_id
    union all
    select sn.id, s.depth + 1 from subject_nodes sn join sub s on sn.parent_id = s.id
  )
  select array_agg(id order by depth desc) into v_nodes from sub;
  if v_nodes is null then
    raise exception '节点不存在';
  end if;

  -- 不能静默删除的引用
  select count(*) into v_papers from papers where course_node_id = any (v_nodes);
  if v_papers > 0 then
    raise exception '该节点下还有 % 份试卷，请先迁移或删除试卷后再删节点', v_papers;
  end if;
  select count(*) into v_classes from classes where major_node_id = any (v_nodes);
  if v_classes > 0 then
    raise exception '该节点下还有 % 个班级，请先把班级改到其他专业后再删节点', v_classes;
  end if;
  select count(*) into v_imports from import_jobs where course_node_id = any (v_nodes);
  if v_imports > 0 then
    raise exception '该节点下还有 % 个 AI 解析任务，请先处理这些任务后再删节点', v_imports;
  end if;

  select coalesce(array_agg(id), '{}'::uuid[]) into v_qids
  from questions where course_node_id = any (v_nodes);
  v_q_deleted := cardinality(v_qids);
  if v_q_deleted > 0 then
    perform public._delete_questions_cascade(v_qids);
  end if;

  -- 资料保留为未归类（course_node_id 可空）
  update review_materials set course_node_id = null
   where course_node_id = any (v_nodes);

  -- 教学动画功能已删除；若 0097 还没执行，表/行可能还在线上，先解除引用避免 RESTRICT
  if to_regclass('public.teaching_animations') is not null then
    execute 'update public.teaching_animations set course_node_id = null where course_node_id = any($1)'
      using v_nodes;
  end if;

  foreach v_id in array v_nodes loop
    delete from subject_nodes where id = v_id;
  end loop;

  perform public.audit('admin_delete_node_cascade', null, null,
    jsonb_build_object('node_id', p_node_id, 'nodes', cardinality(v_nodes), 'questions', v_q_deleted));

  return jsonb_build_object(
    'nodes', cardinality(v_nodes),
    'questions', v_q_deleted);
end;
$$;

-- =====================================================================
-- 4) 知识点：预览 + 级联删除
-- =====================================================================
-- 受影响题目 = 任一版本的 version_tags 命中子树标签（含历史版本）。
-- version_tags.tag_id 没有 ON DELETE 级联，所以这些题必须先随标签一起删。
create or replace function public.admin_tag_delete_preview(p_tag_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_tags uuid[];
  v_qids uuid[];
begin
  if not public.is_admin() then
    raise exception '仅系统管理员可维护知识点' using errcode = '42501';
  end if;

  with recursive sub as (
    select id, 0 as depth from tags where id = p_tag_id
    union all
    select t.id, s.depth + 1 from tags t join sub s on t.parent_id = s.id
  )
  select coalesce(array_agg(id order by depth desc), '{}'::uuid[]) into v_tags from sub;
  if cardinality(v_tags) = 0 then
    raise exception '知识点不存在';
  end if;

  select coalesce(array_agg(distinct q.id), '{}'::uuid[]) into v_qids
  from question_versions v
  join version_tags vt on vt.version_id = v.id
  join questions q on q.id = v.question_id
  where vt.tag_id = any (v_tags);

  return jsonb_build_object(
    'tags', cardinality(v_tags),
    'questions', cardinality(v_qids),
    'paper_questions', (
      select count(distinct pi.question_id)
      from paper_items pi
      where pi.question_id = any (v_qids)
         or pi.question_version_id in (
           select id from question_versions where question_id = any (v_qids))),
    'practice_answers', (
      select count(*) from practice_answers where question_id = any (v_qids)),
    'exam_answers', (
      select count(*) from exam_answers ea
      join paper_items pi on pi.id = ea.paper_item_id
      where pi.question_id = any (v_qids))
  );
end;
$$;

create or replace function public.admin_tag_delete_cascade(p_tag_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tags uuid[];
  v_qids uuid[];
  v_id uuid;
begin
  if not public.is_admin() then
    raise exception '仅系统管理员可维护知识点' using errcode = '42501';
  end if;

  with recursive sub as (
    select id, 0 as depth from tags where id = p_tag_id
    union all
    select t.id, s.depth + 1 from tags t join sub s on t.parent_id = s.id
  )
  select array_agg(id order by depth desc) into v_tags from sub;
  if v_tags is null then
    raise exception '知识点不存在';
  end if;

  select coalesce(array_agg(distinct q.id), '{}'::uuid[]) into v_qids
  from question_versions v
  join version_tags vt on vt.version_id = v.id
  join questions q on q.id = v.question_id
  where vt.tag_id = any (v_tags);

  if cardinality(v_qids) > 0 then
    perform public._delete_questions_cascade(v_qids);
  end if;

  -- 先删子节点（tags.parent_id 是 RESTRICT）
  foreach v_id in array v_tags loop
    delete from tags where id = v_id;
  end loop;

  perform public.audit('admin_delete_tag_cascade', null, null,
    jsonb_build_object('tag_id', p_tag_id, 'tags', cardinality(v_tags), 'questions', cardinality(v_qids)));

  return jsonb_build_object(
    'tags', cardinality(v_tags),
    'questions', cardinality(v_qids));
end;
$$;

revoke all on function public.admin_node_delete_preview(uuid) from public, anon, service_role;
revoke all on function public.admin_node_delete_cascade(uuid) from public, anon, service_role;
revoke all on function public.admin_tag_delete_preview(uuid) from public, anon, service_role;
revoke all on function public.admin_tag_delete_cascade(uuid) from public, anon, service_role;
grant execute on function public.admin_node_delete_preview(uuid) to authenticated;
grant execute on function public.admin_node_delete_cascade(uuid) to authenticated;
grant execute on function public.admin_tag_delete_preview(uuid) to authenticated;
grant execute on function public.admin_tag_delete_cascade(uuid) to authenticated;

notify pgrst, 'reload schema';
