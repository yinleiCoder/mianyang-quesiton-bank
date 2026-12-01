-- 0158: 批量交卷一次 RPC（批量练习「交卷中」卡 10–30 秒）
--
-- 批量练习（PracticeMode.batch）交卷时，客户端原来对每道未提交的题各调一次
-- submit_practice_answer：20 题 = 20 次跨境往返（每跳 0.4–1.5s），而且每次调用都会
-- `for update` 锁会话并重算 answered_count/correct_count（O(N²)）。
--
-- 本函数把整卷合到一次调用里：
--   · 会话行只锁一次；
--   · 逐条复用 submit_practice_answer 的判分口径（short_answer 自评、unknown 判错、
--     其余走 grade_answer），逐条 upsert；
--   · 循环结束后只重算一次计数。
--
-- 与单题版的**刻意差异**：单题 RPC 遇到「题目不在会话 / 主观题未自评」会 raise；
-- 批量版把这类**单题错误**写进该条结果的 ok:false（不中断整批），只有
-- 「会话不存在 / 不属于你 / 已结束」这类**会话级错误**才 raise。
-- 这与客户端原本「单题失败不中断整卷」的行为一致。
--
-- 返回 {"results":[{question_id, ok, is_correct?, grading?, correct_answer?, error?}...]}，
-- 按输入顺序；同一 question_id 重复出现时后者覆盖前者（结果里两条都在，客户端按 id 取后写）。
--
-- 部署顺序：先执行本迁移，再发客户端。客户端遇到 PGRST202/42883 会自动退回逐题串行。

create or replace function public.submit_practice_answers(
  p_session_id uuid,
  p_answers jsonb
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := public.require_uid();
  v_session practice_sessions%rowtype;
  v_item practice_session_items%rowtype;
  v_entry jsonb;
  v_qid_text text;
  v_qid uuid;
  v_answer jsonb;
  v_qtype text;
  v_content jsonb;
  v_grading text;
  v_correct boolean;
  v_results jsonb := '[]'::jsonb;
begin
  -- 会话级守卫：与单题版文案一致，客户端据此识别「会话已结束」
  select * into v_session from practice_sessions
  where id = p_session_id and user_id = v_uid
  for update;
  if not found then
    raise exception '练习会话不存在或不属于你';
  end if;
  if v_session.status <> 'active' then
    raise exception '本次练习已结束，无法继续作答';
  end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'array' then
    raise exception '作答列表格式不正确';
  end if;
  if jsonb_array_length(p_answers) > 200 then
    raise exception '一次提交的题目过多';
  end if;

  for v_entry in select e.value from jsonb_array_elements(p_answers) e loop
    v_qid_text := v_entry ->> 'question_id';

    -- 单题错误隔离：非法 id / 不在会话里的题只影响它自己
    if v_qid_text is null
       or v_qid_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'question_id', v_qid_text, 'ok', false, 'error', '题目不在本次练习中'));
      continue;
    end if;
    v_qid := v_qid_text::uuid;

    select * into v_item from practice_session_items
    where session_id = p_session_id and question_id = v_qid;
    if not found then
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'question_id', v_qid_text, 'ok', false, 'error', '题目不在本次练习中'));
      continue;
    end if;

    -- 判分与写库整块包在子事务里：某一条失败只回滚它自己，不拖垮整卷
    begin
      select qtype, content into v_qtype, v_content
      from question_versions where id = v_item.version_id;

      v_answer := case
        when jsonb_typeof(v_entry -> 'answer') = 'object' then v_entry -> 'answer'
        else '{}'::jsonb
      end;

      if v_qtype = 'short_answer' then
        if (v_entry ->> 'self_mastered') is null then
          raise exception '主观题请先自评是否掌握';
        end if;
        v_grading := 'self';
        v_correct := (v_entry ->> 'self_mastered')::boolean;
      elsif coalesce(v_answer ->> 'type', '') = 'unknown' then
        v_grading := 'auto';
        v_correct := false;  -- 不会：计一次作答并判错
      else
        v_grading := 'auto';
        v_correct := public.grade_answer(v_qtype, v_content, v_answer);
      end if;

      insert into practice_answers (session_id, user_id, question_id, version_id, answer,
                                    grading, is_correct, self_mastered, duration_ms, answered_at)
      values (p_session_id, v_uid, v_qid, v_item.version_id, v_answer,
              v_grading, v_correct, nullif(v_entry ->> 'self_mastered', '')::boolean,
              greatest(coalesce((v_entry ->> 'duration_ms')::bigint, 0), 0), now())
      on conflict (session_id, question_id) do update
      set answer = excluded.answer,
          grading = excluded.grading,
          is_correct = excluded.is_correct,
          self_mastered = excluded.self_mastered,
          duration_ms = excluded.duration_ms,
          answered_at = excluded.answered_at;

      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'question_id', v_qid_text,
        'ok', true,
        'is_correct', v_correct,
        'grading', v_grading,
        'correct_answer', v_content -> 'answer'));
    exception when others then
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'question_id', v_qid_text, 'ok', false, 'error', sqlerrm));
    end;
  end loop;

  -- 整批只重算一次（原来每题都重算，是 O(N²) 的根源）
  update practice_sessions s
  set answered_count = (select count(*) from practice_answers a where a.session_id = s.id),
      correct_count = (select count(*) from practice_answers a where a.session_id = s.id and a.is_correct)
  where s.id = p_session_id;

  return jsonb_build_object('results', v_results);
end;
$$;

-- 与既有业务 RPC 同规：收回默认授予，只给登录用户
revoke execute on function public.submit_practice_answers(uuid, jsonb) from public, anon;
grant execute on function public.submit_practice_answers(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';
