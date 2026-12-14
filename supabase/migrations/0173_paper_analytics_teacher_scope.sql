-- 0173: 试卷分析/讲评/排行榜的教师权限：共建共享 + 教师不绑班级
--
-- 2026-12-14 用户口径：
--   · 任何教师/管理员都能查看任意已入库试卷（正式卷与试考卷）的试题分析；
--   · 教师（含学校管理员）的试题分析 / 讲评只能看**本校**：班级可选本校任意班级（不再按任教专业子树限制），
--     全校档即本校；不允许切到全市/全省看外校学生；
--   · 排行榜保留全班/全校/全市/全省四档，但教师的班级选择同样是本校任意班级；
--   · 学生原有「出分后可看自己范围」的口径保持不变。
--
-- 不扩大 can_view_class / can_view_student / visible_student_ids 的全局口径（它们还管班级学情、
-- 学生名册、学生详情等），只给试卷分析与排行榜开一条纸级班级口径 can_view_paper_class。
-- 不改变 is_paper_grader（阅卷/质量诊断仍用）与 paper_leaderboard 主体。
--
-- 做法沿用 0118：读线上定义 + 定点替换 + 逐一断言，不重抄 17KB 的 paper_question_stats。

-- =====================================================================
-- 0) 纸级班级可见性：本校任意班级（不比专业子树）
-- =====================================================================
create or replace function public.can_view_paper_class(p_class_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from classes c
    where c.id = p_class_id
      and (
        public.is_admin()
        or public.is_school_admin(c.school_id)
        or (
          public.is_teacher()
          and c.school_id is not null
          and c.school_id = (
            select me.school_id from profiles me where me.user_id = (select auth.uid())
          )
        )
      )
  );
$$;
comment on function public.can_view_paper_class(uuid) is
  '试卷分析/排行榜的班级可见性：管理员 / 本校管理员 / 本校任意教师（不按专业子树限制）。';
revoke execute on function public.can_view_paper_class(uuid) from public, anon, authenticated;

do $$
declare
  v_def text;
  v_new text;
  v_hits int;
begin
  ------------------------------------------------------------------
  -- 1) resolve_paper_scope：班级权限 can_view_class -> can_view_paper_class（3 处）
  --    （class 档校验 + school/city 档从选中班推导学校/市；保留 0118 管理员补丁）
  ------------------------------------------------------------------
  select pg_get_functiondef(p.oid) into v_def
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'resolve_paper_scope';
  if v_def is null then raise exception '找不到 resolve_paper_scope'; end if;

  v_hits := (length(v_def) - length(replace(v_def, 'public.can_view_class(p_class_id)', '')))
            / length('public.can_view_class(p_class_id)');
  if v_hits <> 3 then
    raise exception 'resolve_paper_scope 中 can_view_class 出现 % 次（预期 3）', v_hits;
  end if;
  v_new := replace(v_def, 'public.can_view_class(p_class_id)', 'public.can_view_paper_class(p_class_id)');
  execute v_new;

  ------------------------------------------------------------------
  -- 2) paper_question_stats：
  --    · 放开权限闸：所有教职工可看任意已入库试卷；学生仍须已出分
  --    · 非系统管理员的教职工只允许 class/school 两档（city/province 42501）
  ------------------------------------------------------------------
  select pg_get_functiondef(p.oid) into v_def
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'paper_question_stats';
  if v_def is null then raise exception '找不到 paper_question_stats'; end if;

  -- 2.1 declare 加 v_me / v_is_staff
  v_new := replace(
    v_def,
    E'  v_uid uuid := public.require_uid();\n  v_scope jsonb;',
    E'  v_uid uuid := public.require_uid();\n  v_me profiles%rowtype;\n  v_is_staff boolean;\n  v_scope jsonb;');
  if v_new = v_def then raise exception 'paper_question_stats declare 与预期不符'; end if;
  v_def := v_new;

  -- 2.2 计算 v_is_staff
  v_new := replace(
    v_def,
    'v_is_trial := coalesce(v_paper.kind = ''trial'', false);',
    E'v_is_trial := coalesce(v_paper.kind = ''trial'', false);\n\n  -- 0173：所有教师/学校管理员/系统管理员可看任意已入库试卷；学生仍须已出分\n  select * into v_me from profiles where user_id = v_uid;\n  v_is_staff := public.is_teacher() or public.is_admin()\n                or public.is_school_admin(v_me.school_id);');
  if v_new = v_def then raise exception 'paper_question_stats v_is_trial 行与预期不符'; end if;
  v_def := v_new;

  -- 2.3 权限闸：is_paper_grader -> v_is_staff（学生分支原样保留）
  v_new := replace(
    v_def,
    'if not public.is_paper_grader(p_paper_id) then',
    'if not v_is_staff then');
  if v_new = v_def then raise exception 'paper_question_stats 权限闸与预期不符'; end if;
  v_def := v_new;

  -- 2.4 范围收口：非管理员教职工的 city/province 拒绝
  v_new := replace(
    v_def,
    'v_city_id := nullif(v_scope ->> ''city_id'', '''')::uuid;',
    E'v_city_id := nullif(v_scope ->> ''city_id'', '''')::uuid;\n\n  -- 0173：非系统管理员的教职工试题分析只看本校（班级已由 resolve 收口到本校任意班）\n  if v_is_staff and not public.is_admin() and v_scope_key in (''city'', ''province'') then\n    raise exception ''试题分析只能查看本校范围的作答'' using errcode = ''42501'';\n  end if;');
  if v_new = v_def then raise exception 'paper_question_stats scope 行与预期不符'; end if;
  execute v_new;

  ------------------------------------------------------------------
  -- 3) paper_class_attempt_counts：可见班级改用 can_view_paper_class
  ------------------------------------------------------------------
  select pg_get_functiondef(p.oid) into v_def
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'paper_class_attempt_counts';
  if v_def is null then raise exception '找不到 paper_class_attempt_counts'; end if;

  v_hits := (length(v_def) - length(replace(v_def, 'public.can_view_class(p.class_id)', '')))
            / length('public.can_view_class(p.class_id)');
  if v_hits <> 1 then
    raise exception 'paper_class_attempt_counts 中 can_view_class 出现 % 次（预期 1）', v_hits;
  end if;
  v_new := replace(v_def, 'public.can_view_class(p.class_id)', 'public.can_view_paper_class(p.class_id)');
  execute v_new;
end $$;

notify pgrst, 'reload schema';
