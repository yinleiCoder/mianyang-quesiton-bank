-- 0151: 错题详情（自读）
--
-- 错题本列表（0111 list_my_wrong_questions_v2）只给题干摘要；点开一题要看到完整题干、
-- 选项、解析、正确答案与**当时的那份错答**，需要一次返回整份内容。
--
-- 口径：
--   · 仅本人可读：user_id = require_uid()，不做教师重载；
--   · 最近一次错答 = is_correct is not true 里 answered_at 最新的一条
--     （与 0111 的错题定义同口径：主观题未判分 / 自评错也算错题）；
--   · 内容优先取**错答当时的 version_id**：选项与答案必须和用户当时看到的一致；
--     该版本取不到时退回当前已发布版本，source 标 'current'；
--   · 作答版本已不是当前版本时，另给 current_version_id（UI 据此显示
--     「该题已更新，以下为你作答时的版本」+「查看当前题目」）；
--   · 没有错答记录、且两个版本都取不到 → found=false（UI 给不可用空态）。
--
-- content 原样返回 question_versions.content（stem/options/answer/analysis 的契约由
-- 0003 validate_question_content 保证），不做二次拼装。

create or replace function public.my_wrong_question_detail(p_question_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_wrong record;
  v_current_id uuid;
  v_version_id uuid;
  v_version_no int;
  v_qtype text;
  v_difficulty smallint;
  v_content jsonb;
  v_source text;
  v_wrong_count int := 0;
begin
  if p_question_id is null then
    return jsonb_build_object('found', false);
  end if;

  -- 1) 最近一次错答
  select a.version_id, a.answer, a.grading, a.is_correct,
         a.self_mastered, a.answered_at
    into v_wrong
  from public.practice_answers a
  where a.user_id = v_uid
    and a.question_id = p_question_id
    and a.is_correct is not true
  order by a.answered_at desc, a.id desc
  limit 1;

  if not found then
    return jsonb_build_object('found', false, 'question_id', p_question_id);
  end if;

  -- 2) 当前已发布版本（题目仍在线且当前版本仍 published 才算数）
  select q.current_published_version_id into v_current_id
  from public.questions q
  where q.id = p_question_id
    and q.state = 'live'
    and q.current_published_version_id is not null;

  if v_current_id is not null and not exists (
    select 1 from public.question_versions v
    where v.id = v_current_id and v.status = 'published'
  ) then
    v_current_id := null;
  end if;

  -- 3) 优先取作答当时的版本（与错答严格对齐）
  select v.id, v.version_no, v.qtype, v.difficulty, v.content
    into v_version_id, v_version_no, v_qtype, v_difficulty, v_content
  from public.question_versions v
  where v.id = v_wrong.version_id;

  if found then
    v_source := 'answered';
  elsif v_current_id is not null then
    select v.id, v.version_no, v.qtype, v.difficulty, v.content
      into v_version_id, v_version_no, v_qtype, v_difficulty, v_content
    from public.question_versions v
    where v.id = v_current_id;
    if not found then
      return jsonb_build_object('found', false, 'question_id', p_question_id);
    end if;
    v_source := 'current';
  else
    return jsonb_build_object('found', false, 'question_id', p_question_id);
  end if;

  -- 4) 累计错答次数（含这一次）
  select count(*)::int into v_wrong_count
  from public.practice_answers a
  where a.user_id = v_uid
    and a.question_id = p_question_id
    and a.is_correct is not true;

  return jsonb_build_object(
    'found', true,
    'available', true,
    'source', v_source,
    'question_id', p_question_id,
    'version_id', v_version_id,
    'version_no', v_version_no,
    'qtype', v_qtype,
    'difficulty', v_difficulty,
    'content', v_content,
    'wrong_answer', jsonb_build_object(
      'answer', v_wrong.answer,
      'grading', v_wrong.grading,
      'is_correct', v_wrong.is_correct,
      'self_mastered', v_wrong.self_mastered,
      'answered_at', v_wrong.answered_at,
      'version_id', v_wrong.version_id,
      'version_no', case when v_source = 'answered' then v_version_no
                         else (select v.version_no from public.question_versions v
                               where v.id = v_wrong.version_id) end),
    'wrong_count', v_wrong_count,
    'current_version_id', v_current_id);
end;
$$;

comment on function public.my_wrong_question_detail(uuid) is
  '错题详情（仅本人）：最近一次错答 + 完整题目内容；内容优先取作答当时的版本，取不到才退回当前已发布版本（source=answered/current）。';

revoke execute on function public.my_wrong_question_detail(uuid) from public, anon;
grant execute on function public.my_wrong_question_detail(uuid) to authenticated;

notify pgrst, 'reload schema';
