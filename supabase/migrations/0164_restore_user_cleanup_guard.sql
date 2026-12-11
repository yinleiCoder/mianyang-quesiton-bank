-- 0164: 恢复 guard_version_immutable 的「用户注销清理」分支
--
-- 0101_question_retract_recovery.sql 为了加 retracted → draft 的恢复口子，
-- 重写了 guard_version_immutable()，但把 0023_admin_delete_user_guard_pass.sql
-- 加的 app.user_cleanup 分支弄丢了。后果：
--   删除「出过已发布/已替换/已撤回题」的用户时，auth.users 删除触发的
--   question_versions.created_by ON DELETE SET NULL 级联会撞上守卫，
--   报「该状态的版本不可直接修改」，整个删除回滚。
-- 这正是「删除北川测试账号」时用户看到的错误。
--
-- 本迁移把 0101 的函数体逐字保留，并把 0023 的清理分支补回去。
-- 不修改 admin_delete_user：0058 版已经在 app.user_cleanup 窗口里显式置空引用列。

create or replace function public.guard_version_immutable()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.status in ('published', 'superseded', 'retracted') then
    -- 唯一合法的入库后迁移：新版本发布时系统将旧 published 行标记为 superseded。
    -- 必须带事务级开关授权，且除 status 外所有字段不得变化（内容/归属/时间戳原样）。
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
    -- 撤回恢复：只允许 retracted → draft，且除 status 外所有字段原样。
    -- 开关由 restore_retracted_question 在事务内临时打开，杜绝旁路。
    if tg_op = 'UPDATE'
       and old.status = 'retracted' and new.status = 'draft'
       and current_setting('app.allow_unretract', true) = 'on'
       and (to_jsonb(new) - 'status') is not distinct from (to_jsonb(old) - 'status') then
      return new;
    end if;
    -- 用户注销清理（0023 的分支，0101 漏掉了）：仅 created_by 置空，其余字段原样。
    -- admin_delete_user 在 app.user_cleanup='on' 的事务窗口里显式执行这条更新；
    -- FK 级联发生在窗口关闭之后，届时已经没有需要置空的行了。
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
    -- BEFORE DELETE 触发器必须返回 OLD：返回 NULL 会静默取消删除（0048 的坑）
    return old;
  end if;
  return new;
end;
$$;

notify pgrst, 'reload schema';
