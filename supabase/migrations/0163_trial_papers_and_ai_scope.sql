-- 0163: 试考卷（papers.kind）+ 智能组卷的范围/关键词硬过滤 + 题库标签的学科列
--
-- 产品口径（2026-12-10 用户确认）：
--   · 试考卷是教师自己发布、不走两级审核的小卷，**全市学生可见**；
--   · 允许引用**作者本人**的 draft/returned 题目（别人的、在审中的不行）；
--   · 试考有独立排行，但**不进正式排行/班级学情/试题分析**（is_official 仍只属于正式卷）；
--   · 「知识点」只作组卷筛选，不落库。
--
-- 改函数一律以**线上定义**为底（repo 里 0045 的 paper_refresh_items 与线上已有小出入），
-- 只改本文件注明的几处；其余逐字保留。

-- =====================================================================
-- 0) papers.kind
-- =====================================================================
alter table public.papers
  add column if not exists kind text not null default 'formal';

alter table public.papers drop constraint if exists papers_kind_check;
alter table public.papers
  add constraint papers_kind_check check (kind in ('formal','trial'));

create index if not exists idx_papers_kind
  on public.papers (kind) where state = 'live';

comment on column public.papers.kind is
  'formal 正式卷（走两级审核）/ trial 试考卷（作者直接发布，全市可见，不进正式排行与学情）';

-- =====================================================================
-- 1) 建卷：类型从 p_meta.kind 取（不改函数签名，避免重载歧义）
-- =====================================================================
create or replace function public.create_paper_draft(p_course_node uuid, p_meta jsonb default '{}'::jsonb)
returns uuid  -- 返回 paper_versions.id
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_school uuid;
  v_paper uuid;
  v_version uuid;
  v_kind text;
begin
  -- 与出题不同：试卷可挂在专业大类/专业层（汇总其下课程的题），见 0060
  v_school := public.check_can_author_paper(p_course_node);

  v_kind := coalesce(nullif(trim(p_meta ->> 'kind'), ''), 'formal');
  if v_kind not in ('formal', 'trial') then
    raise exception '试卷类型只能是 formal 或 trial';
  end if;

  insert into papers (school_id, creator_id, course_node_id, kind)
  values (v_school, v_uid, p_course_node, v_kind)
  returning id into v_paper;

  insert into paper_versions
    (paper_id, version_no, change_type, status, title, exam_name, subject_label,
     duration_minutes, target_score, header, instructions, created_by)
  values
    (v_paper, 1, 'create', 'draft',
     coalesce(nullif(trim(p_meta ->> 'title'), ''), '未命名试卷'),
     nullif(trim(p_meta ->> 'exam_name'), ''),
     nullif(trim(p_meta ->> 'subject_label'), ''),
     coalesce(nullif(p_meta ->> 'duration_minutes', '')::int, 90),
     nullif(p_meta ->> 'target_score', '')::numeric,
     coalesce(p_meta -> 'header', '{}'::jsonb),
     coalesce(p_meta -> 'instructions', '[]'::jsonb),
     v_uid)
  returning id into v_version;

  perform public.paper_audit('create_paper_draft', v_paper, v_version,
    jsonb_build_object('course_node', p_course_node, 'kind', v_kind));
  return v_version;
end;
$$;

-- =====================================================================
-- 2) 试考发布 / 上下架
-- =====================================================================
create or replace function public.publish_trial_paper(p_version_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_ver paper_versions%rowtype;
  v_paper papers%rowtype;
  v_frozen boolean;
  v_items int;
  v_empty text[];
  v_bad text[];
begin
  if not public.is_teacher() then
    raise exception '仅审核通过的教师可执行该操作';
  end if;

  select * into v_ver from paper_versions
  where id = p_version_id and created_by = v_uid and status in ('draft', 'returned');
  if not found then
    raise exception '找不到可发布的试考卷（只能发布自己的草稿或被退回的版本）';
  end if;

  select * into v_paper from papers where id = v_ver.paper_id;
  if not found then raise exception '试卷不存在'; end if;
  if v_paper.kind <> 'trial' then
    raise exception '这不是试考卷，正式卷请走「提交审核」';
  end if;
  if v_paper.creator_id is distinct from v_uid
     and not (public.is_admin() or public.is_school_admin_of_paper(v_paper.id)) then
    raise exception '只有创建者或管理员可以发布这份试考卷' using errcode = '42501';
  end if;

  select is_frozen into v_frozen from subject_nodes where id = v_paper.course_node_id;
  if v_frozen then
    raise exception '该科目节点已冻结，暂不能发布';
  end if;

  select count(*) into v_items from paper_items where paper_version_id = p_version_id;
  if v_items = 0 then
    raise exception '试卷还没有任何题目，无法发布';
  end if;

  select array_agg(sec.title order by sec.sort_order) into v_empty
  from paper_sections sec
  where sec.paper_version_id = p_version_id
    and not exists (select 1 from paper_items i where i.section_id = sec.id);
  if v_empty is not null then
    raise exception '这些大题下面还没有题目：%', array_to_string(v_empty, '、');
  end if;

  -- 已入库（含被新版替换但仍有入库指针的）都行；未入库的只允许作者本人的 draft/returned
  select array_agg(i.seq::text order by i.seq) into v_bad
  from paper_items i
  join questions q on q.id = i.question_id
  join question_versions qv on qv.id = i.question_version_id
  where i.paper_version_id = p_version_id
    and not (q.state = 'live' and (
      qv.status in ('published', 'superseded')
      or (qv.status in ('draft', 'returned') and qv.created_by = v_uid)
    ));
  if v_bad is not null then
    raise exception '第 % 题既不是已入库题，也不是你的草稿，无法发布试考',
      array_to_string(v_bad, '、');
  end if;

  if v_ver.target_score is not null and v_ver.target_score <> v_ver.total_score then
    raise exception '全卷合计 % 分与设定的总分 % 分不一致（相差 %）',
      v_ver.total_score, v_ver.target_score, v_ver.total_score - v_ver.target_score;
  end if;

  update paper_versions
  set status = 'published', published_at = now(),
      submitted_at = coalesce(submitted_at, now())
  where id = p_version_id;

  perform set_config('app.allow_paper_supersede', 'on', true);
  update paper_versions set status = 'superseded'
  where paper_id = v_paper.id and status = 'published' and id <> p_version_id;
  perform set_config('app.allow_paper_supersede', 'off', true);

  update papers set current_published_version_id = p_version_id where id = v_paper.id;

  perform public.paper_audit('publish_trial_paper', v_paper.id, p_version_id,
    jsonb_build_object('items', v_items));
end;
$$;

create or replace function public.set_trial_paper_state(p_paper_id uuid, p_live boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_paper papers%rowtype;
begin
  select * into v_paper from papers where id = p_paper_id;
  if not found then raise exception '试卷不存在'; end if;
  if v_paper.kind <> 'trial' then
    raise exception '只有试考卷可以在这里上下架';
  end if;
  if v_paper.creator_id is distinct from v_uid
     and not (public.is_admin() or public.is_school_admin_of_paper(v_paper.id)) then
    raise exception '只有创建者或管理员可以上下架这份试考卷' using errcode = '42501';
  end if;
  if p_live and v_paper.current_published_version_id is null then
    raise exception '还没有发布过任何版本，不能上架';
  end if;

  update papers
  set state = case when p_live then 'live' else 'offline' end
  where id = p_paper_id;

  perform public.paper_audit(
    case when p_live then 'trial_paper_live' else 'trial_paper_offline' end,
    p_paper_id, null, '{}'::jsonb);
end;
$$;

revoke execute on function public.publish_trial_paper(uuid) from public, anon;
grant execute on function public.publish_trial_paper(uuid) to authenticated;
revoke execute on function public.set_trial_paper_state(uuid, boolean) from public, anon;
grant execute on function public.set_trial_paper_state(uuid, boolean) to authenticated;

-- =====================================================================
-- 3) 正式卷提交入口挡住试考卷
-- =====================================================================
create or replace function public.submit_paper(p_version_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_ver paper_versions%rowtype;
  v_school uuid;
  v_node uuid;
  v_kind text;
  v_frozen boolean;
  v_items int;
  v_empty text[];
  v_bad text[];
  v_stale text[];
  v_leader uuid[];
  v_expert uuid[];
  v_skip_group boolean := false;
begin
  if not public.is_teacher() then
    raise exception '仅审核通过的教师可执行该操作';
  end if;
  select * into v_ver from paper_versions
  where id = p_version_id and created_by = v_uid and status in ('draft', 'returned');
  if not found then
    raise exception '找不到可提交的试卷（只能提交自己的草稿或被退回的版本）';
  end if;

  select p.school_id, p.course_node_id, p.kind
    into v_school, v_node, v_kind
  from papers p where p.id = v_ver.paper_id;
  if v_kind = 'trial' then
    raise exception '试考卷不走审核，请直接「发布试考」';
  end if;
  select is_frozen into v_frozen from subject_nodes where id = v_node;
  if v_frozen then
    raise exception '该课程节点已冻结，暂不能提交';
  end if;

  select count(*) into v_items from paper_items where paper_version_id = p_version_id;
  if v_items = 0 then
    raise exception '试卷还没有任何题目，无法提交';
  end if;

  select array_agg(sec.title order by sec.sort_order) into v_empty
  from paper_sections sec
  where sec.paper_version_id = p_version_id
    and not exists (select 1 from paper_items i where i.section_id = sec.id);
  if v_empty is not null then
    raise exception '这些大题下面还没有题目：%', array_to_string(v_empty, '、');
  end if;

  select array_agg(i.seq::text order by i.seq) into v_bad
  from paper_items i
  join questions q on q.id = i.question_id
  join question_versions qv on qv.id = i.question_version_id
  where i.paper_version_id = p_version_id
    and not (q.state = 'live' and (
      qv.status = 'published'
      or (qv.status = 'superseded' and q.current_published_version_id is not null)
    ));
  if v_bad is not null then
    raise exception '第 % 题尚未入库或已下线，请先在题库完成入库后再提交', array_to_string(v_bad, '、');
  end if;

  select array_agg(i.seq::text order by i.seq) into v_stale
  from paper_items i
  join questions q on q.id = i.question_id
  where i.paper_version_id = p_version_id
    and q.current_published_version_id is distinct from i.question_version_id;
  if v_stale is not null then
    raise exception '第 % 题在题库中已更新到新版本，请点「刷新题目」后再提交', array_to_string(v_stale, '、');
  end if;

  if v_ver.target_score is not null and v_ver.target_score <> v_ver.total_score then
    raise exception '全卷合计 % 分与设定的总分 % 分不一致（相差 %）',
      v_ver.total_score, v_ver.target_score, v_ver.total_score - v_ver.target_score;
  end if;

  -- ============ 审批路由（与 submit_question 逐条对齐）============
  v_leader := public.route_group_leader(v_school, v_node, v_uid);
  if cardinality(v_leader) = 0 then
    if public.effective_assignee(v_school, v_node, 'group_leader') is not null then
      v_skip_group := true;
    else
      raise exception '该校该课程暂未配置教研组长，请联系学校管理员任命后提交';
    end if;
  end if;

  if v_skip_group then
    update paper_versions set status = 'pending_city', submitted_at = now() where id = p_version_id;
    v_expert := public.route_city_experts(v_school, v_node, v_uid);
    begin
      insert into paper_approvals (kind, paper_version_id, paper_id, stage, assigned_user_ids)
      values ('paper', p_version_id, v_ver.paper_id, 'city', v_expert);
    exception when unique_violation then
      raise exception '该试卷已在审核中，请刷新页面查看';
    end;
    perform public.paper_audit('submit_paper', v_ver.paper_id, p_version_id,
      jsonb_build_object('skip_group', 'self_group_leader', 'city_experts', v_expert, 'items', v_items));
    return;
  end if;

  begin
    update paper_versions set status = 'pending_group', submitted_at = now() where id = p_version_id;
    insert into paper_approvals (kind, paper_version_id, paper_id, stage, assigned_user_ids)
    values ('paper', p_version_id, v_ver.paper_id, 'group', v_leader);
  exception when unique_violation then
    raise exception '该试卷已在审核中，请刷新页面查看';
  end;

  perform public.paper_audit('submit_paper', v_ver.paper_id, p_version_id,
    jsonb_build_object('group_leader', v_leader, 'items', v_items));
end;
$$;

-- =====================================================================
-- 4) 读侧：试考卷 + 作者本人的题目草稿
-- =====================================================================
create or replace function public.paper_version_json(p_version_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v jsonb;
  v_sections jsonb;
  v_items jsonb;
  v_paper papers%rowtype;
  v_uid uuid := (select auth.uid());
begin
  select p.* into v_paper
  from paper_versions v2 join papers p on p.id = v2.paper_id
  where v2.id = p_version_id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', sec.id, 'sort_order', sec.sort_order,
           'seq_label', public.cn_numeral(sec.sort_order),
           'title', sec.title, 'instruction', sec.instruction,
           'score_mode', sec.score_mode, 'score_each', sec.score_each,
           'item_count', coalesce(it.cnt, 0), 'section_score', coalesce(it.total_score, 0),
           'items', coalesce(it.items, '[]'::jsonb)
         ) order by sec.sort_order), '[]'::jsonb)
    into v_sections
    from paper_sections sec
    left join lateral (
      select count(*) as cnt, sum(i.score) as total_score,
             jsonb_agg(jsonb_build_object(
               'id', i.id, 'seq', i.seq,
               'question_id', i.question_id, 'question_version_id', i.question_version_id,
               'qtype', i.qtype, 'difficulty', i.difficulty,
               'score', i.score, 'score_units', i.score_units,
               'origin', i.origin, 'note', i.note,
               -- 草稿题没有 current_published_version_id，不能算「题库有新版本」；
               -- 试考卷里作者本人选中的草稿也不能被「刷新题目」换回旧入库版。
               'stale', (q.current_published_version_id is not null
                         and q.current_published_version_id is distinct from i.question_version_id
                         and not (v_paper.kind = 'trial' and v_paper.creator_id = v_uid
                                  and qv.status in ('draft', 'returned')
                                  and qv.created_by = v_uid)),
               -- 已入库/可刷新的旧版，或（试考卷 + 作者本人草稿）都算可用
               'available', (q.state = 'live' and (
                 (q.current_published_version_id is not null
                  and qv.status in ('published', 'superseded'))
                 or (v_paper.kind = 'trial' and v_paper.creator_id = v_uid
                     and qv.status in ('draft', 'returned')
                     and qv.created_by = v_uid))),
               'own_draft', (qv.status in ('draft', 'returned') and qv.created_by = v_uid),
               'content', qv.content
             ) order by i.seq) as items
      from paper_items i
      join question_versions qv on qv.id = i.question_version_id
      join questions q on q.id = i.question_id
      where i.section_id = sec.id
    ) it on true
    where sec.paper_version_id = p_version_id;

  -- 扁平副本：阅卷与考试按题号索引时不必自己拍平 sections
  select coalesce(jsonb_agg(elem order by ord), '[]'::jsonb)
    into v_items
    from jsonb_array_elements(v_sections) sec,
         lateral jsonb_array_elements(sec -> 'items') with ordinality as t(elem, ord);

  select jsonb_build_object(
      'version_id', v2.id, 'paper_id', v2.paper_id, 'version_no', v2.version_no,
      'status', v2.status, 'change_type', v2.change_type, 'base_version_id', v2.base_version_id,
      'exam_name', v2.exam_name, 'subject_label', v2.subject_label, 'title', v2.title,
      'duration_minutes', v2.duration_minutes,
      'total_score', v2.total_score, 'target_score', v2.target_score,
      'header', v2.header, 'instructions', v2.instructions,
      'created_by', v2.created_by, 'submitted_at', v2.submitted_at, 'published_at', v2.published_at,
      'created_at', v2.created_at,
      -- 乐观锁用**整数微秒**而不是时间戳字符串（JS Date 只有毫秒精度）
      'updated_us', (extract(epoch from v2.updated_at) * 1000000)::bigint,
      'school_id', p.school_id, 'course_node_id', p.course_node_id, 'paper_state', p.state,
      'kind', p.kind,
      'sections', v_sections, 'items', v_items)
    into v
    from paper_versions v2 join papers p on p.id = v2.paper_id
    where v2.id = p_version_id;
  return v;
end;
$$;

create or replace function public.paper_health(p_version_id uuid)
returns table(item_id uuid, seq int, question_id uuid, problem text)
language sql
stable
security definer
set search_path = public
as $$
  select i.id, i.seq, i.question_id,
         case
           when q.id is null then 'missing'
           when q.state <> 'live' then 'offline'
           when qv.id is null or qv.status not in ('published', 'superseded') then 'superseded'
           else 'stale'
         end
  from paper_items i
  left join questions q on q.id = i.question_id
  left join question_versions qv on qv.id = i.question_version_id
  join paper_versions pv on pv.id = i.paper_version_id
  join papers p on p.id = pv.paper_id
  where i.paper_version_id = p_version_id
    -- definer 函数自己把可见性补上（这里只暴露"题目是否已下线/改版"，但仍不该跨卷窥探）
    and public.can_read_paper_version(p_version_id)
    and not (q.state = 'live' and qv.status = 'published'
             and q.current_published_version_id = i.question_version_id)
    -- 试考卷里作者本人的草稿是正常内容，不报 superseded
    and not (p.kind = 'trial' and p.creator_id = (select auth.uid())
             and qv.status in ('draft', 'returned') and qv.created_by = (select auth.uid()))
  order by i.seq;
$$;

create or replace function public.paper_refresh_items(p_version_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_ver paper_versions%rowtype;
  v_kind text;
  v_owner uuid;
  v_rec record;
  v_units numeric[];
  v_content jsonb;
  v_qtype text;
  v_difficulty smallint;
  v_fixed int := 0;
  v_bad text[];
begin
  if not public.is_teacher() then
    raise exception '仅审核通过的教师可执行该操作';
  end if;
  select * into v_ver from paper_versions where id = p_version_id;
  if not found or v_ver.created_by is distinct from v_uid then
    raise exception '只能编辑自己的试卷';
  end if;
  if v_ver.status not in ('draft', 'returned') then
    raise exception '只能编辑草稿或被退回的试卷';
  end if;

  select p.kind, p.creator_id into v_kind, v_owner
  from papers p where p.id = v_ver.paper_id;

  select array_agg(i.seq::text order by i.seq) into v_bad
  from paper_items i
  join questions q on q.id = i.question_id
  join question_versions qv on qv.id = i.question_version_id
  where i.paper_version_id = p_version_id
    and (q.state <> 'live'
         or (q.current_published_version_id is null
             and not (v_kind = 'trial' and v_owner = v_uid
                      and qv.status in ('draft', 'returned') and qv.created_by = v_uid)));
  if v_bad is not null then
    raise exception '第 % 题在题库中已下线或尚未入库，无法刷新，请先从卷面移除',
      array_to_string(v_bad, '、');
  end if;

  for v_rec in
    select i.id, sec.score_mode, sec.score_each, q.current_published_version_id as new_qv
    from paper_items i
    join paper_sections sec on sec.id = i.section_id
    join questions q on q.id = i.question_id
    join question_versions qv on qv.id = i.question_version_id
    where i.paper_version_id = p_version_id
      and q.current_published_version_id is not null
      and q.current_published_version_id <> i.question_version_id
      -- 试考卷里作者本人的草稿保持原样，不要被换回旧入库版
      and not (v_kind = 'trial' and v_owner = v_uid
               and qv.status in ('draft', 'returned') and qv.created_by = v_uid)
    order by i.seq
  loop
    select content, qtype, difficulty into v_content, v_qtype, v_difficulty
    from question_versions where id = v_rec.new_qv;
    v_units := public.paper_item_units(v_qtype, v_content, v_rec.score_mode, v_rec.score_each, null);
    update paper_items
    set question_version_id = v_rec.new_qv, qtype = v_qtype, difficulty = v_difficulty,
        score = (select coalesce(sum(u), 0) from unnest(v_units) u),
        score_units = to_jsonb(v_units)
    where id = v_rec.id;
    v_fixed := v_fixed + 1;
  end loop;

  perform public.paper_audit('refresh_paper_items', v_ver.paper_id, p_version_id,
    jsonb_build_object('fixed', v_fixed));
  return jsonb_build_object('fixed', v_fixed);
end;
$$;

-- =====================================================================
-- 5) 列表：正式库/试考库按 kind 分开
-- =====================================================================
-- 正式库：保持原签名（不加参数，避免与旧签名形成重载歧义），只多一个 kind='formal' 过滤
create or replace function public.list_papers(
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
           (not exists (select 1 from exam_attempts a where a.paper_id = p.id)
            and not exists (select 1 from paper_approvals a
                            where a.paper_id = p.id and a.state = 'waiting')) as deletable,
           (select count(*) from paper_items i where i.paper_version_id = v.id) as item_count,
           count(*) over () as total_count
    from paper_versions v
    join papers p on p.id = v.paper_id
    where v.status = 'published' and p.state = 'live' and p.current_published_version_id = v.id
      and p.kind = 'formal'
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

-- 试考库：同一套筛选与装配，只换成 kind='trial'。
-- **不复用 p_kind 参数**：给 list_papers 加第五个参数会与旧签名并存，
-- PostgREST 对只传四个参数的调用会报“无法在候选函数中选择”（PGRST203）。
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
           (not exists (select 1 from exam_attempts a where a.paper_id = p.id)
            and not exists (select 1 from paper_approvals a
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

revoke execute on function public.list_trial_papers(uuid, text, int, int) from public, anon;
grant execute on function public.list_trial_papers(uuid, text, int, int) to authenticated;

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
               'deletable', (not exists (select 1 from exam_attempts a where a.paper_id = p.id)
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

create or replace function public.list_my_exam_attempts(p_limit integer default 20, p_offset integer default 0)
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
  select count(*)::int into v_total from exam_attempts where user_id = v_uid;

  select coalesce(jsonb_agg(x.payload order by x.sort_key desc), '[]'::jsonb)
    into v_rows
    from (
      select jsonb_build_object(
               'attempt_id', a.id, 'paper_id', a.paper_id,
               'paper_version_id', a.paper_version_id,
               'title', v.title, 'exam_name', v.exam_name, 'subject_label', v.subject_label,
               'status', a.status, 'started_at', a.started_at, 'deadline_at', a.deadline_at,
               'submitted_at', a.submitted_at, 'graded_at', a.graded_at,
               'total_score', a.total_score, 'full_score', a.full_score,
               'objective_score', a.objective_score, 'subjective_score', a.subjective_score,
               'pending_review_count', a.pending_review_count, 'duration_ms', a.duration_ms,
               'is_official', a.is_official,
               'is_trial', (select p.kind = 'trial' from papers p where p.id = a.paper_id),
               'item_count', (select count(*) from paper_items i
                              where i.paper_version_id = a.paper_version_id)
             ) as payload,
             coalesce(a.submitted_at, a.started_at) as sort_key
      from exam_attempts a
      join paper_versions v on v.id = a.paper_version_id
      where a.user_id = v_uid
      order by sort_key desc
      limit v_limit offset v_offset
    ) x;

  return jsonb_build_object(
    'total', v_total, 'limit', v_limit, 'offset', v_offset, 'attempts', v_rows);
end;
$$;

-- =====================================================================
-- 6) 交卷：试考场次永远不是「官方成绩」
-- =====================================================================
create or replace function public.submit_exam_attempt(
  p_attempt_id uuid,
  p_answers jsonb,
  p_duration_ms bigint default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_a exam_attempts%rowtype;
  v_kind text;
  v_item record;
  v_given jsonb;
  v_res jsonb;
  v_units jsonb;
  v_n int;
  v_pending int := 0;
  v_obj numeric := 0;
begin
  select * into v_a from exam_attempts where id = p_attempt_id for update;
  if not found then raise exception '考试记录不存在'; end if;
  if v_a.user_id is distinct from v_uid then raise exception '这不是你的考试'; end if;

  if v_a.status in ('submitted', 'graded') then
    return jsonb_build_object(
      'total', v_a.total_score, 'full_score', v_a.full_score,
      'pending_review_count', v_a.pending_review_count,
      'objective_score', v_a.objective_score,
      'objective_full_score', v_a.objective_full_score);
  end if;
  if v_a.status <> 'in_progress' then raise exception '这场考试已经交卷了'; end if;

  select p.kind into v_kind from papers p where p.id = v_a.paper_id;

  for v_item in
    select i.id, i.seq, i.qtype, i.score, i.score_units, qv.content
    from paper_items i
    join question_versions qv on qv.id = i.question_version_id
    where i.paper_version_id = v_a.paper_version_id
    order by i.seq
  loop
    v_given := coalesce(
      (select x from jsonb_array_elements(coalesce(p_answers, '[]'::jsonb)) x
       where x ->> 'paper_item_id' = v_item.id::text limit 1) -> 'answer',
      '{}'::jsonb);
    v_n := greatest(jsonb_array_length(v_item.score_units), 1);
    v_res := public.grade_exam_units(v_item.qtype, v_item.content, v_given, v_n);
    v_units := v_res -> 'units';

    if v_res ->> 'grading' = 'manual' then
      v_pending := v_pending + 1;
      v_units := public.exam_units_jsonb(v_units);
      insert into exam_answers (attempt_id, paper_item_id, seq, answer, units, auto_score, score,
                                grading, is_correct, answered_at)
      values (v_a.id, v_item.id, v_item.seq, v_given, v_units, 0, 0, 'pending', null, now())
      on conflict (attempt_id, paper_item_id) do update
        set answer = excluded.answer, units = excluded.units, grading = 'pending',
            auto_score = 0, score = 0, is_correct = null, answered_at = now();
    else
      declare
        v_score numeric;
        v_scored jsonb;
      begin
        select coalesce(jsonb_agg(jsonb_build_object(
                 'ok', (t.u)::boolean,
                 'score', case when (t.u)::boolean
                               then coalesce((v_item.score_units ->> (t.ord - 1)::int)::numeric, 0)
                               else 0 end) order by t.ord), '[]'::jsonb),
               coalesce(sum(case when (t.u)::boolean
                                 then coalesce((v_item.score_units ->> (t.ord - 1)::int)::numeric, 0)
                                 else 0 end), 0)
          into v_scored, v_score
          from jsonb_array_elements(v_units) with ordinality as t(u, ord);
        v_units := v_scored;
        v_obj := v_obj + v_score;

        insert into exam_answers (attempt_id, paper_item_id, seq, answer, units, auto_score, score,
                                  grading, is_correct, answered_at)
        values (v_a.id, v_item.id, v_item.seq, v_given, v_units, v_score, v_score,
                'auto', (v_res ->> 'is_correct')::boolean, now())
        on conflict (attempt_id, paper_item_id) do update
          set answer = excluded.answer, units = excluded.units, grading = 'auto',
              auto_score = excluded.auto_score, score = excluded.score,
              is_correct = excluded.is_correct, answered_at = now();
      end;
    end if;
  end loop;

  update exam_attempts
  set status = case when v_pending > 0 then 'submitted' else 'graded' end,
      submitted_at = now(),
      graded_at = case when v_pending = 0 then now() else null end,
      objective_score = v_obj, total_score = v_obj,
      pending_review_count = v_pending,
      duration_ms = coalesce(p_duration_ms, 0)
  where id = v_a.id;

  if coalesce(v_kind, 'formal') = 'formal' then
    begin
      update exam_attempts set is_official = true
      where id = v_a.id
        and not exists (
          select 1 from exam_attempts x
          where x.paper_version_id = v_a.paper_version_id
            and x.user_id = v_a.user_id
            and x.id <> v_a.id
            and x.is_official);
    exception when unique_violation then
      update exam_attempts set is_official = false where id = v_a.id;
    end;
  else
    update exam_attempts set is_official = false where id = v_a.id;
  end if;

  return jsonb_build_object(
    'total', v_obj, 'full_score', v_a.full_score,
    'pending_review_count', v_pending,
    'objective_score', v_obj, 'objective_full_score', v_a.objective_full_score);
end;
$$;

-- =====================================================================
-- 7) 成绩榜：正式卷保持 0118 的跨版本合并；试考卷只看当前版本、每人第一场
-- =====================================================================
create or replace function public.paper_leaderboard(
  p_paper_id uuid,
  p_scope text default 'class',
  p_class_id uuid default null,
  p_limit int default 200)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_scope jsonb;
  v_paper papers%rowtype;
  v_ver paper_versions%rowtype;
  v_limit int := least(greatest(coalesce(p_limit, 200), 1), 500);
  v_class_id uuid;
  v_school_id uuid;
  v_city_id uuid;
  v_scope_key text;
  v_is_trial boolean;
  v_payload jsonb;
  v_ungraded int := 0;
  v_other int := 0;
  v_my_official boolean;
  v_my_status text;
  v_note text;
begin
  select * into v_paper from papers where id = p_paper_id;
  if not found then raise exception '试卷不存在'; end if;
  if v_paper.current_published_version_id is null then
    raise exception '这份试卷还没有入库的版本，没有成绩可言';
  end if;
  select * into v_ver from paper_versions where id = v_paper.current_published_version_id;
  if not found then raise exception '这份试卷还没有入库的版本，没有成绩可言'; end if;

  v_is_trial := (v_paper.kind = 'trial');

  v_scope := public.resolve_paper_scope(p_paper_id, p_scope, p_class_id);
  v_scope_key := v_scope ->> 'scope';
  v_class_id := nullif(v_scope ->> 'class_id', '')::uuid;
  v_school_id := nullif(v_scope ->> 'school_id', '')::uuid;
  v_city_id := nullif(v_scope ->> 'city_id', '')::uuid;

  if v_is_trial then
    -- 试考：当前版本、每人第一场（只认已交卷的），不跨版本合并
    select true, x.status into v_my_official, v_my_status
    from exam_attempts x
    where x.paper_version_id = v_ver.id and x.user_id = v_uid
      and x.status in ('submitted', 'grading', 'graded')
    order by coalesce(x.submitted_at, x.started_at), x.id
    limit 1;

    select count(distinct a.user_id)::int into v_ungraded
    from exam_attempts a join profiles p on p.user_id = a.user_id
    left join schools s on s.id = p.school_id
    where a.paper_version_id = v_ver.id
      and a.status in ('submitted', 'grading')
      and case v_scope_key
            when 'class' then v_class_id is not null and p.class_id = v_class_id
            when 'school' then v_school_id is not null and p.school_id = v_school_id
            when 'city' then v_city_id is not null and s.city_id = v_city_id
            else true end;
  else
    -- 我在这场卷子上的状态（整份卷的最新一次官方场次）
    select x.is_official, x.status into v_my_official, v_my_status
    from exam_attempts x
    where x.paper_id = p_paper_id and x.user_id = v_uid
    order by x.is_official desc, (select v.version_no from paper_versions v where v.id = x.paper_version_id) desc, coalesce(x.submitted_at, x.started_at) desc
    limit 1;

    -- 未出分（主观题没判完）：按每人最新一次官方场次算（不是按版本）
    select count(*)::int into v_ungraded
    from (
      select distinct on (a.user_id) a.*
      from exam_attempts a
      join paper_versions v on v.id = a.paper_version_id
      where a.paper_id = p_paper_id and a.is_official
      order by a.user_id, v.version_no desc,
               coalesce(a.submitted_at, a.started_at) desc, a.id desc
    ) a join profiles p on p.user_id = a.user_id
    left join schools s on s.id = p.school_id
    where a.is_official
      and a.status in ('submitted', 'grading')
      and case v_scope_key
            when 'class' then v_class_id is not null and p.class_id = v_class_id
            when 'school' then v_school_id is not null and p.school_id = v_school_id
            when 'city' then v_city_id is not null and s.city_id = v_city_id
            else true end;
  end if;

  v_other := 0; -- 0118 起跨版本合并，旧版不再跳过；试考只看当前版本，同样为 0

  if (v_scope_key = 'class' and v_class_id is null)
     or (v_scope_key = 'school' and v_school_id is null)
     or (v_scope_key = 'city' and v_city_id is null) then
    v_note := coalesce(v_scope ->> 'note', 'empty_scope');
    v_payload := jsonb_build_object('rows', '[]'::jsonb, 'viewer', null, 'nearby', '[]'::jsonb,
      'stats', jsonb_build_object('total', 0, 'graded', 0, 'ungraded', v_ungraded,
                                  'other_version_skipped', v_other,
                                  'avg_score', null, 'avg_percent', null, 'max_score', null,
                                  'min_score', null, 'median_percent', null, 'p25_percent', null,
                                  'p75_percent', null));
  else
    with ranked as (
      select a.id as attempt_id, a.user_id, a.total_score, a.full_score,
             a.duration_ms, a.submitted_at,
             p.name, p.avatar_url, p.class_id, p.school_id,
             c.name as class_name, s.name as school_name, s.city_id, ci.name as city_name,
             rank() over (order by a.total_score desc) as province_rank,
             count(*) over () as province_total,
             case when s.city_id is null then null
                  else rank() over (partition by s.city_id order by a.total_score desc) end as city_rank,
             case when s.city_id is null then null
                  else count(*) over (partition by s.city_id) end as city_total,
             case when p.class_id is null then null
                  else rank() over (partition by p.class_id order by a.total_score desc) end as class_rank,
             case when p.class_id is null then null
                  else count(*) over (partition by p.class_id) end as class_total,
             case when p.school_id is null then null
                  else rank() over (partition by p.school_id order by a.total_score desc) end as school_rank,
             case when p.school_id is null then null
                  else count(*) over (partition by p.school_id) end as school_total
      from (
        -- 正式卷：每人最新一次官方场次（跨版本）；试考卷：当前版本每人第一场
        select distinct on (a.user_id) a.*
        from exam_attempts a
        join paper_versions v on v.id = a.paper_version_id
        where case
                when v_is_trial then a.paper_version_id = v_ver.id
                                 and a.status in ('submitted', 'grading', 'graded')
                else a.paper_id = p_paper_id and a.is_official
              end
        order by a.user_id,
                 case when v_is_trial then coalesce(a.submitted_at, a.started_at) end asc,
                 case when not v_is_trial then v.version_no end desc,
                 coalesce(a.submitted_at, a.started_at) desc, a.id desc
      ) a
      join profiles p on p.user_id = a.user_id
      left join classes c on c.id = p.class_id
      left join schools s on s.id = p.school_id
      left join cities ci on ci.id = s.city_id
      where a.status = 'graded'
    ),
    scoped as (
      select r.*,
             rank() over (order by r.total_score desc) as rank_in_scope,
             count(*) over () as scope_total,
             row_number() over (order by r.total_score desc, r.duration_ms asc nulls last,
                                r.submitted_at asc, r.name) as ord
      from ranked r
      where case v_scope_key
              when 'class' then r.class_id = v_class_id
              when 'school' then r.school_id = v_school_id
              when 'city' then r.city_id = v_city_id
              else true end
    )
    select jsonb_build_object(
      'rows', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'order', sc.ord, 'rank', sc.rank_in_scope, 'user_id', sc.user_id,
                 'name', sc.name, 'avatar_url', sc.avatar_url,
                 'school_id', sc.school_id, 'school_name', sc.school_name,
                 'class_id', sc.class_id, 'class_name', sc.class_name,
                 'city_id', sc.city_id, 'city_name', sc.city_name,
                 'score', sc.total_score, 'full_score', sc.full_score,
                 'percent', round(sc.total_score / nullif(sc.full_score, 0), 4),
                 'duration_ms', sc.duration_ms, 'submitted_at', sc.submitted_at,
                 'is_me', sc.user_id = v_uid)
               order by sc.ord)
        from scoped sc where sc.ord <= v_limit), '[]'::jsonb),
      'nearby', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'order', sc.ord, 'rank', sc.rank_in_scope, 'user_id', sc.user_id,
                 'name', sc.name, 'avatar_url', sc.avatar_url,
                 'school_id', sc.school_id, 'school_name', sc.school_name,
                 'class_id', sc.class_id, 'class_name', sc.class_name,
                 'city_id', sc.city_id, 'city_name', sc.city_name,
                 'score', sc.total_score, 'full_score', sc.full_score,
                 'percent', round(sc.total_score / nullif(sc.full_score, 0), 4),
                 'duration_ms', sc.duration_ms, 'submitted_at', sc.submitted_at,
                 'is_me', sc.user_id = v_uid)
               order by sc.ord)
        from scoped sc
        where abs(sc.ord - (select m.ord from scoped m where m.user_id = v_uid)) <= 2), '[]'::jsonb),
      'viewer', (
        select jsonb_build_object(
                 'user_id', sc.user_id, 'name', sc.name, 'avatar_url', sc.avatar_url,
                 'class_id', sc.class_id, 'class_name', sc.class_name,
                 'city_id', sc.city_id, 'city_name', sc.city_name,
                 'school_id', sc.school_id, 'school_name', sc.school_name,
                 'rank', sc.rank_in_scope, 'scope_total', sc.scope_total,
                 'score', sc.total_score, 'full_score', sc.full_score,
                 'percent', round(sc.total_score / nullif(sc.full_score, 0), 4),
                 'duration_ms', sc.duration_ms, 'submitted_at', sc.submitted_at,
                 'class_rank', sc.class_rank, 'class_total', sc.class_total,
                 'school_rank', sc.school_rank, 'school_total', sc.school_total,
                 'city_rank', sc.city_rank, 'city_total', sc.city_total,
                 'province_rank', sc.province_rank, 'province_total', sc.province_total,
                 'percentile', round((sc.city_total - (sc.city_rank - 1))::numeric
                                     / greatest(sc.city_total, 1), 4),
                 'chase', (
                   select jsonb_build_object('user_id', c2.user_id, 'name', c2.name,
                                             'score', c2.total_score,
                                             'gap', round(c2.total_score - sc.total_score, 2))
                   from scoped c2 where c2.ord = sc.ord - 1))
        from scoped sc where sc.user_id = v_uid),
      'stats', (
        select jsonb_build_object(
                 'total', count(*), 'graded', count(*), 'ungraded', v_ungraded,
                 'other_version_skipped', v_other,
                 'avg_score', round(avg(total_score), 2),
                 'avg_percent', round(avg(total_score / nullif(full_score, 0)), 4),
                 'max_score', max(total_score), 'min_score', min(total_score),
                 'median_percent', round(percentile_cont(0.5) within group
                                   (order by total_score / nullif(full_score, 0))::numeric, 4),
                 'p25_percent', round(percentile_cont(0.25) within group
                                   (order by total_score / nullif(full_score, 0))::numeric, 4),
                 'p75_percent', round(percentile_cont(0.75) within group
                                   (order by total_score / nullif(full_score, 0))::numeric, 4))
        from scoped)
    ) into v_payload;

    if v_payload -> 'viewer' is null or v_payload -> 'viewer' = 'null'::jsonb then
      v_note := case
        when v_my_official is null then 'not_submitted'
        when not v_my_official then 'not_official'
        when v_my_status <> 'graded' then 'not_graded'
        else null end;
    end if;
  end if;

  return jsonb_build_object(
    'paper', jsonb_build_object(
      'id', v_paper.id, 'title', v_ver.title, 'exam_name', v_ver.exam_name,
      'subject_label', v_ver.subject_label, 'version_id', v_ver.id,
      'version_no', v_ver.version_no, 'full_score', v_ver.total_score,
      'published_at', v_ver.published_at, 'kind', v_paper.kind,
      'school_id', v_paper.school_id,
      'school_name', (select name from schools where id = v_paper.school_id)),
    'scope', jsonb_build_object(
      'key', v_scope_key,
      'label', v_scope ->> 'label',
      'class_id', v_scope -> 'class_id',
      'school_id', v_scope -> 'school_id',
      'city_id', v_scope -> 'city_id',
      'is_staff', v_scope -> 'is_staff',
      'note', v_scope -> 'note',
      'options', jsonb_build_array(
        jsonb_build_object('key', 'class', 'label', '全班', 'id', v_scope -> 'class_id'),
        jsonb_build_object('key', 'school', 'label', '全校', 'id', v_scope -> 'school_id'),
        jsonb_build_object('key', 'city', 'label', '全市', 'id', v_scope -> 'city_id'),
        jsonb_build_object('key', 'province', 'label', '全省', 'id', null))),
    'viewer', coalesce(v_payload -> 'viewer', 'null'::jsonb),
    'viewer_note', v_note,
    'rows', coalesce(v_payload -> 'rows', '[]'::jsonb),
    'nearby', coalesce(v_payload -> 'nearby', '[]'::jsonb),
    'stats', v_payload -> 'stats',
    'limit', v_limit,
    'truncated', coalesce((v_payload -> 'stats' ->> 'total')::int, 0) > v_limit);
end;
$$;

-- =====================================================================
-- 8) 智能组卷候选池：关键词数组（任一命中即可）
-- =====================================================================
create or replace function public.paper_ai_candidates(p_spec jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_node uuid;
  v_qtypes text[];
  v_diffs smallint[];
  v_tags uuid[];
  v_kw text;
  v_keywords text[];
  v_recent int;
  v_limit int;
  v_items jsonb;
  v_pool int;
begin
  perform public.require_uid();
  if not public.is_teacher() then
    raise exception '仅教师可使用智能组卷' using errcode = '42501';
  end if;

  v_node := nullif(p_spec ->> 'node_id', '')::uuid;
  if v_node is not null and not exists (select 1 from public.subject_nodes where id = v_node) then
    raise exception '科目节点不存在';
  end if;

  if jsonb_typeof(p_spec -> 'qtypes') = 'array' then
    select array_agg(elem::text) into v_qtypes
    from jsonb_array_elements_text(p_spec -> 'qtypes') elem;
  end if;
  if jsonb_typeof(p_spec -> 'difficulties') = 'array' then
    select array_agg(elem::smallint) into v_diffs
    from jsonb_array_elements_text(p_spec -> 'difficulties') elem;
  end if;
  if jsonb_typeof(p_spec -> 'tag_ids') = 'array' then
    select array_agg(elem::uuid) into v_tags
    from jsonb_array_elements_text(p_spec -> 'tag_ids') elem;
  end if;
  if jsonb_typeof(p_spec -> 'keywords') = 'array' then
    select array_agg(btrim(elem)) into v_keywords
    from jsonb_array_elements_text(p_spec -> 'keywords') elem
    where btrim(elem) <> '';
  end if;

  v_kw := nullif(btrim(coalesce(p_spec ->> 'keyword', '')), '');
  v_recent := greatest(0, least(coalesce((p_spec ->> 'exclude_recent_days')::int, 90), 3650));
  v_limit := greatest(1, least(coalesce((p_spec ->> 'limit')::int, 800), 800));

  with recursive subtree as (
    select sn.id
    from public.subject_nodes sn
    where v_node is not null and sn.id = v_node
    union all
    select sn.id
    from public.subject_nodes sn
    join subtree st on sn.parent_id = st.id
  ),
  base as (
    select q.id as question_id,
           v.id as version_id,
           v.qtype,
           v.difficulty,
           q.course_node_id as node_id,
           sn.name as node_name,
           v.content,
           v.search_text
    from public.questions q
    join public.question_versions v on v.id = q.current_published_version_id
    join public.subject_nodes sn on sn.id = q.course_node_id
    where q.state = 'live'
      and v.status = 'published'
      and (v_node is null or q.course_node_id in (select id from subtree))
      and (v_qtypes is null or v.qtype = any(v_qtypes))
      and (v_diffs is null or v.difficulty = any(v_diffs))
      and (
        v_kw is null
        or v.search_text ilike '%' || replace(replace(replace(v_kw, '\', '\\'), '%', '\%'), '_', '\_') || '%'
      )
      and (
        v_keywords is null
        or exists (
          select 1 from unnest(v_keywords) kw
          where v.search_text ilike '%' || replace(replace(replace(kw, '\', '\\'), '%', '\%'), '_', '\_') || '%'
        )
      )
      and (
        v_tags is null
        or exists (
          select 1 from public.version_tags vt
          where vt.version_id = v.id and vt.tag_id = any(v_tags)
        )
      )
  ),
  stats as (
    select b.*,
           coalesce(pa.attempts, 0) as attempts,
           coalesce(pa.correct, 0) as correct,
           coalesce(used.uses, 0) as uses_recent,
           used.last_used_at
    from base b
    left join lateral (
      select count(*)::int as attempts,
             count(*) filter (where a.is_correct)::int as correct
      from public.practice_answers a
      where a.question_id = b.question_id
        and a.grading = 'auto'
    ) pa on true
    left join lateral (
      select count(*)::int as uses,
             max(pv.published_at) as last_used_at
      from public.paper_items pi
      join public.paper_versions pv on pv.id = pi.paper_version_id
      where pi.question_id = b.question_id
        and pv.status = 'published'
        and pv.published_at >= now() - make_interval(days => v_recent)
    ) used on true
  ),
  shaped as (
    select s.question_id,
           s.version_id,
           s.qtype,
           s.difficulty,
           s.node_id,
           s.node_name,
           s.attempts,
           s.correct,
           s.uses_recent as uses_90d,
           s.last_used_at,
           left(public.v_blocks_text(s.content -> 'stem'), 120) as stem_text,
           case when jsonb_typeof(s.content -> 'options') = 'array'
                then jsonb_array_length(s.content -> 'options') else 0 end as option_count,
           case when s.qtype = 'fill_blank'
                then public.v_blank_count(public.v_blocks_text(s.content -> 'stem')) else 0 end as blank_count,
           coalesce((
             select jsonb_agg(jsonb_build_object(
               'type', sub ->> 'type',
               'blank_count', case when sub ->> 'type' = 'fill_blank'
                 then public.v_blank_count(public.v_blocks_text(sub -> 'stem')) else 0 end
             ))
             from jsonb_array_elements(
               case when jsonb_typeof(s.content -> 'sub') = 'array'
                    then s.content -> 'sub' else '[]'::jsonb end
             ) sub
           ), '[]'::jsonb) as subs,
           coalesce((
             select jsonb_agg(t.id)
             from public.version_tags vt
             join public.tags t on t.id = vt.tag_id
             where vt.version_id = s.version_id
           ), '[]'::jsonb) as tag_ids,
           coalesce((
             select jsonb_agg(t.name)
             from public.version_tags vt
             join public.tags t on t.id = vt.tag_id
             where vt.version_id = s.version_id
           ), '[]'::jsonb) as tag_names
    from stats s
  )
  select coalesce(jsonb_agg(to_jsonb(x) - 'pool_size'), '[]'::jsonb),
         coalesce(max(x.pool_size), 0)::int
  into v_items, v_pool
  from (
    select shaped.*,
           count(*) over () as pool_size
    from shaped
    order by shaped.attempts desc, shaped.question_id
    limit v_limit
  ) x;

  return jsonb_build_object(
    'generated_at', now(),
    'pool_size', v_pool,
    'items', v_items
  );
end;
$$;

-- =====================================================================
-- 9) 题库标签的学科列（/bank 的知识点按科目收口）
-- =====================================================================
grant select (id, name, parent_id, subject_node_id, sort_order) on public.tags to anon;

notify pgrst, 'reload schema';
