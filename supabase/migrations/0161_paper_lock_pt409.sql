-- 0161: 试卷乐观锁冲突 40001 → PT409
--
-- 与 0136 / 0160 同一个坑：PostgREST 14 把 SQLSTATE 40001 当序列化失败自动重试，
-- 业务冲突永远不会成功 → 一次冲突变成 ~120 秒的重试与连接占用。2026-12-03 的
-- 导入租约事故（0160）就是这条链。这里补掉最后两处：
--   · save_paper_draft      —— 整卷草稿的版本级乐观锁
--   · save_paper_assignment —— 协同组卷的段级乐观锁
--
-- 只改 errcode，函数体其余内容与线上定义逐字一致。客户端
-- （paper-editor.jsx / segment-editor.jsx）同时接受 PT409 与旧 40001。

create or replace function public.save_paper_draft(
  p_version_id uuid,
  p_meta jsonb,
  p_sections jsonb,
  p_expected_us bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_ver paper_versions%rowtype;
  v_cur_us bigint;
  v_sec jsonb;
  v_item jsonb;
  v_sort int := 0;
  v_seq int := 0;
  v_sec_id uuid;
  v_mode text;
  v_each numeric;
  v_qv record;
  v_units numeric[];
  v_custom jsonb;
begin
  if not public.is_teacher() then
    raise exception '仅审核通过的教师可执行该操作';
  end if;
  select * into v_ver from paper_versions where id = p_version_id;
  if not found then
    raise exception '试卷不存在';
  end if;
  if v_ver.created_by is distinct from v_uid then
    raise exception '只能编辑自己的试卷';
  end if;
  if v_ver.status not in ('draft', 'returned') then
    raise exception '只能编辑草稿或被退回的试卷';
  end if;

  v_cur_us := (extract(epoch from v_ver.updated_at) * 1000000)::bigint;
  if p_expected_us is not null and p_expected_us <> v_cur_us then
    raise exception '这份草稿在别处被修改过，请刷新页面后重试' using errcode = 'PT409';
  end if;

  if p_meta is null then p_meta := '{}'::jsonb; end if;
  if p_sections is null then p_sections := '[]'::jsonb; end if;
  if jsonb_typeof(p_sections) <> 'array' then
    raise exception '卷面结构格式错误';
  end if;

  delete from paper_items where paper_version_id = p_version_id;
  delete from paper_sections where paper_version_id = p_version_id;

  for v_sec in select * from jsonb_array_elements(p_sections) loop
    v_sort := v_sort + 1;
    v_mode := coalesce(nullif(v_sec ->> 'score_mode', ''), 'per_item');
    if v_mode not in ('per_item', 'per_blank', 'per_sub') then
      raise exception '第 % 大题的计分口径不合法', v_sort;
    end if;
    v_each := coalesce(nullif(v_sec ->> 'score_each', '')::numeric, 0);
    if v_each < 0 or v_each > 100 then
      raise exception '第 % 大题的每小题分值必须在 0~100 之间', v_sort;
    end if;

    insert into paper_sections
      (paper_version_id, sort_order, title, instruction, score_mode, score_each)
    values
      (p_version_id, v_sort,
       coalesce(nullif(trim(v_sec ->> 'title'), ''), '第' || public.cn_numeral(v_sort) || '大题'),
       nullif(trim(v_sec ->> 'instruction'), ''), v_mode, v_each)
    returning id into v_sec_id;

    for v_item in select * from jsonb_array_elements(coalesce(v_sec -> 'items', '[]'::jsonb)) loop
      v_seq := v_seq + 1;
      begin
        select qv.id as version_id, qv.question_id, qv.qtype, qv.difficulty, qv.content,
               qv.status, qv.created_by, q.state, q.current_published_version_id
          into v_qv
          from question_versions qv
          join questions q on q.id = qv.question_id
          where qv.id = nullif(v_item ->> 'question_version_id', '')::uuid;
        if not found then
          raise exception '第 % 题引用的题库版本不存在', v_seq;
        end if;
        if v_item ->> 'question_id' is not null
           and (v_item ->> 'question_id')::uuid <> v_qv.question_id then
          raise exception '第 % 题的题目与版本不匹配', v_seq;
        end if;

        if not (v_qv.status = 'published' and v_qv.state = 'live')
           and v_qv.created_by is distinct from v_uid then
          raise exception '第 % 题引用的题库版本不可用（未入库或已下线）', v_seq;
        end if;

        v_custom := case when v_item ? 'custom_units' and jsonb_typeof(v_item -> 'custom_units') = 'array'
                         then v_item -> 'custom_units' else null end;
        if v_custom is not null and jsonb_array_length(v_custom) > 0 then
          perform public.jsonb_numeric_sum(v_custom);
        end if;
        v_units := public.paper_item_units(v_qv.qtype, v_qv.content, v_mode, v_each, v_custom);

        insert into paper_items
          (paper_version_id, section_id, seq, question_id, question_version_id,
           qtype, difficulty, score, score_units, origin, note)
        values
          (p_version_id, v_sec_id, v_seq, v_qv.question_id, v_qv.version_id,
           v_qv.qtype, v_qv.difficulty,
           (select coalesce(sum(u), 0) from unnest(v_units) u),
           to_jsonb(v_units),
           coalesce(nullif(v_item ->> 'origin', ''), 'bank'),
           nullif(trim(v_item ->> 'note'), ''));
      exception when unique_violation then
        raise exception '第 % 题与卷内已有题目重复（同一份试卷不能用两道相同的题）', v_seq;
      end;
    end loop;
  end loop;

  update paper_versions set
    title = coalesce(nullif(trim(p_meta ->> 'title'), ''), title),
    exam_name = nullif(trim(coalesce(p_meta ->> 'exam_name', '')), ''),
    subject_label = nullif(trim(coalesce(p_meta ->> 'subject_label', '')), ''),
    duration_minutes = coalesce(nullif(p_meta ->> 'duration_minutes', '')::int, duration_minutes),
    target_score = case when p_meta ? 'target_score'
                        then nullif(p_meta ->> 'target_score', '')::numeric
                        else target_score end,
    header = coalesce(p_meta -> 'header', header),
    instructions = coalesce(p_meta -> 'instructions', instructions)
  where id = p_version_id;

  perform public.paper_audit('save_paper_draft', v_ver.paper_id, p_version_id,
    jsonb_build_object('sections', jsonb_array_length(p_sections), 'items', v_seq));

  return jsonb_build_object(
    'version_id', p_version_id,
    'total_score', (select total_score from paper_versions where id = p_version_id),
    'target_score', (select target_score from paper_versions where id = p_version_id),
    'item_count', v_seq,
    'section_count', v_sort,
    'updated_us', (select (extract(epoch from updated_at) * 1000000)::bigint from paper_versions where id = p_version_id),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', i.id, 'seq', i.seq, 'section_id', i.section_id,
               'score', i.score, 'score_units', i.score_units,
               'stale', (q.current_published_version_id is distinct from i.question_version_id),
               'available', (qv.status = 'published' and q.state = 'live'))
             order by i.seq)
      from paper_items i
      join question_versions qv on qv.id = i.question_version_id
      join questions q on q.id = i.question_id
      where i.paper_version_id = p_version_id), '[]'::jsonb));
end;
$$;

create or replace function public.save_paper_assignment(
  p_assignment_id uuid,
  p_items jsonb,
  p_expected_us bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_a paper_assignments%rowtype;
  v_ver paper_versions%rowtype;
  v_cur_us bigint;
  v_sec paper_sections%rowtype;
  v_item jsonb;
  v_qv record;
  v_units numeric[];
  v_custom jsonb;
  v_pos int := 0;
  v_base int;
  v_cap int;
  v_new_us bigint;
begin
  select * into v_a from paper_assignments where id = p_assignment_id;
  if not found then
    raise exception '分派不存在';
  end if;
  if v_a.assignee_id is distinct from v_uid then
    raise exception '这一段不在你手里' using errcode = '42501';
  end if;
  if v_a.state in ('submitted', 'locked') then
    raise exception '这一段已提交（交了即锁）。要改请联系创始人解锁';
  end if;

  select * into v_ver from paper_versions where id = v_a.version_id;
  if v_ver.status not in ('draft', 'returned') then
    raise exception '卷子已提交或已入库，不能再改';
  end if;

  v_cur_us := (extract(epoch from v_a.updated_at) * 1000000)::bigint;
  if p_expected_us is not null and p_expected_us <> v_cur_us then
    raise exception '这一段在别处被改过（或在另一个标签页里编辑），请刷新页面后重试'
      using errcode = 'PT409';
  end if;

  select * into v_sec from paper_sections
   where paper_version_id = v_a.version_id and sort_order = v_a.section_ord;
  if not found then
    raise exception '第 % 个大题不存在（卷面结构可能被创始人改过，请刷新）', v_a.section_ord;
  end if;

  v_cap := v_a.to_qno - v_a.from_qno + 1;
  if coalesce(jsonb_array_length(coalesce(p_items, '[]'::jsonb)), 0) > v_cap then
    raise exception '这一段是第 %~% 题，最多 % 道题', v_a.from_qno, v_a.to_qno, v_cap;
  end if;

  delete from paper_items where assignment_id = p_assignment_id;

  select coalesce(max(seq), 0) into v_base from paper_items where paper_version_id = v_a.version_id;

  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    v_pos := v_pos + 1;
    select * into v_qv from public.resolve_paper_item(
      nullif(v_item ->> 'question_version_id', '')::uuid);
    if v_item ->> 'question_id' is not null
       and (v_item ->> 'question_id')::uuid <> v_qv.question_id then
      raise exception '第 % 题（段内第 % 题）的题目与版本不匹配', v_a.from_qno + v_pos - 1, v_pos;
    end if;

    v_custom := case when v_item ? 'custom_units' and jsonb_typeof(v_item -> 'custom_units') = 'array'
                     then v_item -> 'custom_units' else null end;
    if v_custom is not null and jsonb_array_length(v_custom) > 0 then
      perform public.jsonb_numeric_sum(v_custom);
    end if;
    v_units := public.paper_item_units(v_qv.qtype, v_qv.content, v_sec.score_mode, v_sec.score_each, v_custom);

    begin
      insert into paper_items
        (paper_version_id, section_id, seq, pos, question_id, question_version_id,
         qtype, difficulty, score, score_units, origin, note, assignment_id)
      values
        (v_a.version_id, v_sec.id, v_base + v_pos, v_a.from_qno + v_pos - 1,
         v_qv.question_id, v_qv.version_id,
         v_qv.qtype, v_qv.difficulty,
         (select coalesce(sum(u), 0) from unnest(v_units) u),
         to_jsonb(v_units),
         coalesce(nullif(v_item ->> 'origin', ''), 'bank'),
         nullif(trim(v_item ->> 'note'), ''), p_assignment_id);
    exception when unique_violation then
      raise exception '第 % 题与卷内已有题目重复（同一份试卷不能用两道相同的题）', v_a.from_qno + v_pos - 1;
    end;
  end loop;

  -- 每次保存都刷新这一段自己的 token（trg_paper_assignments_touch 会写 updated_at）
  update paper_assignments
     set state = case when v_a.state = 'open' and v_pos > 0 then 'claimed' else state end,
         updated_at = now()
   where id = p_assignment_id
   returning (extract(epoch from updated_at) * 1000000)::bigint into v_new_us;

  perform public.recompute_paper_seq(v_a.version_id);
  perform public.paper_audit('save_paper_assignment', v_ver.paper_id, v_a.version_id,
    jsonb_build_object('assignment_id', p_assignment_id, 'items', v_pos));

  return jsonb_build_object(
    'version', public.paper_version_json(v_a.version_id),
    'assignment_us', v_new_us);
end;
$$;

notify pgrst, 'reload schema';
