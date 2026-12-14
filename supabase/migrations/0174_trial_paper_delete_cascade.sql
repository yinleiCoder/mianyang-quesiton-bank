-- 0174: 试考卷可删除，并级联删除该卷下全部成绩（exam_attempts / exam_answers）
--
-- 2026-12-14 用户口径：教师自己出的试考卷应该可以删除；删除时级联删除该试考卷下的所有作答与成绩。
-- 正式卷的「有人考过不能删」规则保持不变（0091/0092/0093 的口径不动）。
--
-- 顺序要点：exam_attempts.paper_id / paper_version_id 对 papers / paper_versions 是
-- ON DELETE RESTRICT，所以试考卷必须先显式 delete from exam_attempts（exam_answers 随
-- attempt_id ON DELETE CASCADE 一起删），再删 papers。删除前写 paper_audit，记录删掉的场次数。

create or replace function public.delete_paper(p_paper_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_paper papers%rowtype;
  v_attempts int;
  v_is_trial boolean;
begin
  select * into v_paper from papers where id = p_paper_id;
  if not found then
    raise exception '试卷不存在';
  end if;
  if v_paper.creator_id is distinct from v_uid and not public.is_admin() then
    raise exception '只能删除自己创建的试卷';
  end if;

  v_is_trial := coalesce(v_paper.kind, 'formal') = 'trial';

  select count(*) into v_attempts from exam_attempts where paper_id = p_paper_id;

  -- 正式卷：有人考过不能删（学生还要在成绩单里看它）；试考卷走下面的级联删除
  if not v_is_trial and v_attempts > 0 then
    raise exception '这份试卷已有 % 场考试记录，不能删除（学生还要在成绩单里看它）', v_attempts;
  end if;

  if exists (select 1 from paper_approvals
             where paper_id = p_paper_id and state = 'waiting') then
    raise exception '该试卷有正在审批的任务，请先撤回再删除';
  end if;

  perform public.paper_audit('delete_paper', p_paper_id, null,
    jsonb_build_object(
      'title', (select title from paper_versions where paper_id = p_paper_id
                order by version_no desc limit 1),
      'kind', v_paper.kind,
      'deleted_attempts', case when v_is_trial then v_attempts else 0 end));

  -- 试考卷：先级联清掉该卷全部作答（含进行中/待阅卷/已出分），再删卷
  if v_is_trial and v_attempts > 0 then
    delete from exam_attempts where paper_id = p_paper_id;
  end if;

  -- 事务级开关：放行 paper_versions / paper_approvals / paper_items 的守卫，只影响这一次删除
  perform set_config('app.allow_paper_delete', 'on', true);
  delete from papers where id = p_paper_id;
end;
$$;

-- 协同组卷的「别人的段删不掉」守卫：整卷合法删除时放行（与 0092/0093 同一个开关）
create or replace function public.guard_paper_items_foreign_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_a paper_assignments%rowtype;
begin
  if tg_op = 'DELETE' and current_setting('app.allow_paper_delete', true) = 'on' then
    return old;
  end if;
  if old.assignment_id is null then
    return old;   -- 创始人自己的题，随便删
  end if;
  select * into v_a from paper_assignments where id = old.assignment_id;
  if not found then
    return old;
  end if;
  if v_a.assignee_id = (select auth.uid()) then
    return old;   -- 删自己的段：被指派人自己替换题目时走这条
  end if;
  if v_a.state in ('claimed', 'submitted', 'locked') then
    raise exception '第 % 大题第 %~% 题是「%」正在写/已交的段，不能整卷覆盖；请逐段编辑，或先收回这一段',
      v_a.section_ord, v_a.from_qno, v_a.to_qno,
      coalesce((select name from profiles where user_id = v_a.assignee_id), '其他老师');
  end if;
  return old;
end;
$$;

-- =====================================================================
-- 列表 deletable：试考卷有作答也为 true；正式卷口径不变
-- =====================================================================
create or replace function public.list_trial_papers(
  p_node uuid default null, p_kw text default null,
  p_limit int default 20, p_offset int default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_limit int := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_offset int := greatest(coalesce(p_offset, 0), 0);
  v_rows jsonb;
  v_total int;
begin
  with recursive subtree as (
    select id from subject_nodes where id = p_node
    union all
    select sn.id from subject_nodes sn join subtree st on sn.parent_id = st.id
  ),
  hit as (
    select v.id as version_id, v.paper_id, v.title, v.exam_name, v.subject_label,
           v.total_score, v.duration_minutes, v.version_no, v.published_at,
           p.school_id, p.course_node_id, p.kind,
           p.creator_id,
           (select pr.name from profiles pr where pr.user_id = p.creator_id) as creator_name,
           coalesce((
             select jsonb_agg(distinct pr.name order by pr.name)
             from paper_assignments a
             join paper_versions pv2 on pv2.id = a.version_id
             join profiles pr on pr.user_id = a.assignee_id
             where pv2.paper_id = p.id and pr.name is not null), '[]'::jsonb) as collaborators,
           -- 试考卷有作答也可删（delete_paper 会级联清成绩）
           (not exists (select 1 from paper_approvals a
                        where a.paper_id = p.id and a.state = 'waiting')) as deletable,
           (select count(*) from paper_items i where i.paper_version_id = v.id) as item_count,
           count(*) over () as total_count
    from paper_versions v
    join papers p on p.id = v.paper_id
    where v.status = 'published' and p.state = 'live' and p.current_published_version_id = v.id
      and p.kind = 'trial'
      and (p_node is null or p.course_node_id in (select id from subtree))
      and (p_kw is null or trim(p_kw) = ''
           or strpos(lower(v.title), lower(trim(p_kw))) > 0
           or strpos(lower(coalesce(v.exam_name, '')), lower(trim(p_kw))) > 0)
  ),
  page as (
    select * from hit order by published_at desc nulls last limit v_limit offset v_offset
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'version_id', g.version_id, 'paper_id', g.paper_id, 'title', g.title,
           'exam_name', g.exam_name, 'subject_label', g.subject_label,
           'total_score', g.total_score, 'duration_minutes', g.duration_minutes,
           'version_no', g.version_no, 'published_at', g.published_at,
           'school_id', g.school_id, 'course_node_id', g.course_node_id,
           'creator_id', g.creator_id, 'creator_name', g.creator_name,
           'collaborators', g.collaborators, 'deletable', g.deletable,
           'kind', g.kind,
           'item_count', g.item_count) order by g.published_at desc nulls last), '[]'::jsonb),
         coalesce(max(g.total_count), 0)::int
    into v_rows, v_total
    from page g;

  return jsonb_build_object('total', v_total, 'limit', v_limit, 'offset', v_offset, 'papers', v_rows);
end;
$$;

create or replace function public.list_my_papers(p_limit int default 50, p_offset int default 0)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_limit int := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset int := greatest(coalesce(p_offset, 0), 0);
  v_rows jsonb;
  v_total int;
begin
  select count(*)::int into v_total from papers p
  where p.creator_id = v_uid;

  select coalesce(jsonb_agg(x.payload order by x.sort_key desc), '[]'::jsonb)
    into v_rows
    from (
      select jsonb_build_object(
               'paper_id', p.id, 'version_id', v.id, 'version_no', v.version_no,
               'title', v.title, 'exam_name', v.exam_name, 'subject_label', v.subject_label,
               'status', v.status, 'total_score', v.total_score, 'target_score', v.target_score,
               'duration_minutes', v.duration_minutes,
               'published_version_id', p.current_published_version_id,
               'paper_state', p.state, 'course_node_id', p.course_node_id,
               'kind', p.kind,
               'creator_id', p.creator_id,
               'creator_name', (select pr.name from profiles pr where pr.user_id = p.creator_id),
               'collaborators', coalesce((
                 select jsonb_agg(distinct pr.name order by pr.name)
                 from paper_assignments a
                 join paper_versions pv2 on pv2.id = a.version_id
                 join profiles pr on pr.user_id = a.assignee_id
                 where pv2.paper_id = p.id and pr.name is not null), '[]'::jsonb),
               'item_count', (select count(*) from paper_items i where i.paper_version_id = v.id),
               'health', (select count(*) from paper_items i
                          join questions q on q.id = i.question_id
                          join question_versions qv on qv.id = i.question_version_id
                          where i.paper_version_id = v.id
                            and not (q.state = 'live' and qv.status = 'published'
                                     and q.current_published_version_id = i.question_version_id)
                            and not (p.kind = 'trial' and p.creator_id = v_uid
                                     and qv.status in ('draft', 'returned') and qv.created_by = v_uid)),
               -- 试考卷有作答也可删（delete_paper 会级联清成绩）；正式卷仍要求没人考过
               'deletable', ((p.kind = 'trial'
                              or not exists (select 1 from exam_attempts a where a.paper_id = p.id))
                             and not exists (select 1 from paper_approvals a
                                             where a.paper_id = p.id and a.state = 'waiting')),
               'updated_at', v.updated_at, 'submitted_at', v.submitted_at, 'published_at', v.published_at,
               'waiting_stage', (select a.stage from paper_approvals a
                                 where a.paper_version_id = v.id and a.state = 'waiting' limit 1),
               'waiting_assignees', (select a.assigned_user_ids from paper_approvals a
                                     where a.paper_version_id = v.id and a.state = 'waiting' limit 1)
             ) as payload,
             coalesce(v.published_at, v.submitted_at, v.updated_at) as sort_key
      from papers p
      join lateral (
        select v2.*
        from paper_versions v2
        where v2.paper_id = p.id
          and (v2.status in ('draft','pending_group','pending_city','returned')
               or v2.id = p.current_published_version_id)
        order by
          case when v2.status in ('draft','pending_group','pending_city','returned') then 0 else 1 end,
          v2.version_no desc
        limit 1
      ) v on true
      where p.creator_id = v_uid
      order by sort_key desc
      limit v_limit offset v_offset
    ) x;

  return jsonb_build_object('total', v_total, 'limit', v_limit, 'offset', v_offset, 'papers', v_rows);
end;
$$;

notify pgrst, 'reload schema';
