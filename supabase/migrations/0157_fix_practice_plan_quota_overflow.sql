-- 0157: 题量=1 时不再发 2 道题（practice_plan 配额叠加越界）
--
-- 0126 的 practice_plan 给「新题保底」和「到期复习」各自留了 greatest(1, …) 的下限：
-- v_limit = 1 时 new_floor = 1、due_quota = 1，两段 union 相加就是 2 道，
-- 超过了用户选的 1 道。实测（2026-12-01，p_limit=1）：
--   item_count = 2，tiers = [0, 1]，new_floor = 1，due_quota = 1。
--
-- 修复：due_quota 在「到期池数量」与「30% 配额」之外再夹一层「剩余名额」
-- （v_limit - new_floor）。题量为 1 时：new_floor = 1、due_quota = 0，只发一道新题；
-- 若没有新题可发，new_floor = 0，due_quota 仍可取到 1（不会反而发不出题）。
-- filler 本来就是按「v_limit - 已选数」取的，因此三段之和现在恒 <= v_limit。
--
-- 打分、排序、返回形状与 0126 完全一致，函数签名不变。

create or replace function public.practice_plan(
  p_uid uuid,
  p_source text,
  p_node_id uuid default null,
  p_qtypes text[] default null,
  p_difficulties smallint[] default null,
  p_tag_id uuid default null,
  p_keyword text default null,
  p_question_ids uuid[] default null,
  p_limit int default 20,
  p_allow_same_day boolean default false,
  p_mode text default 'balanced',
  p_now timestamptz default now())
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_limit int := greatest(1, least(coalesce(p_limit, 20), 100));
  v_mode text := case
    when p_mode in ('balanced', 'weak', 'review', 'challenge') then p_mode
    else 'balanced'
  end;
  v_plan jsonb;
begin
  with cand as (
    select c.*,
           fs.reviews, fs.stability, fs.difficulty as fsrs_difficulty,
           fs.retrievability, fs.due_at as fsrs_due_at,
           coalesce(ex.exposure_count, 0)::int as exposure_count, ex.last_exposed_at,
           b.p_mastery, b.p_correct, b.info_gain,
           coalesce(b.difficulty, 2) as authored_difficulty,
           coalesce(b.node_name, sn.name) as node_name
    from public.practice_candidates(
      p_uid, p_source, p_node_id, p_qtypes, p_difficulties, p_tag_id, p_keyword, p_question_ids
    ) c
    left join public.practice_fsrs_state(p_uid, p_now) fs on fs.question_id = c.question_id
    left join public.practice_exposure_state(p_uid) ex on ex.question_id = c.question_id
    left join public._my_bkt_items(p_uid, 365, 600) b on b.question_id = c.question_id
    left join public.questions q on q.id = c.question_id
    left join public.subject_nodes sn on sn.id = q.course_node_id
  ),
  scored as (
    select c.*,
           case
             when coalesce(c.reviews, 0) = 0 then 0
             when c.fsrs_due_at <= p_now then 1
             when c.stability >= 30 and coalesce(c.p_mastery, 0) >= 0.80 then 3
             else 2
           end as class_tier,
           case when coalesce(c.reviews, 0) = 0 then 0.5 else coalesce(c.p_mastery, 0.5) end as mastery,
           case when coalesce(c.reviews, 0) = 0 then 0.5 else coalesce(c.p_correct, 0.5) end as pc,
           case when coalesce(c.reviews, 0) = 0 then 0.2 else coalesce(c.info_gain, 0.2) end as ig,
           case when coalesce(c.reviews, 0) = 0 then 0.5 else coalesce(c.retrievability, 0.5) end as r
    from cand c
  ),
  weighted as (
    select s.*,
           case
             when s.class_tier = 0 then 'new_item'
             when s.class_tier = 1 then 'due_review'
             when s.class_tier = 3 then 'mastered'
             when s.mastery < 0.6 then 'weak_node'
             when s.ig >= 0.2 then 'high_info'
             else 'consolidate'
           end as reason_code,
           (case v_mode when 'review' then 0.55 when 'weak' then 0.15 when 'challenge' then 0.20 else 0.38 end) * (1 - s.r)
           + (case v_mode when 'weak' then 0.35 when 'review' then 0.12 when 'challenge' then 0.10 else 0.22 end)
             * greatest(0, (0.8 - s.mastery) / 0.8)
           + (case v_mode when 'challenge' then 0.35 when 'weak' then 0.20 when 'review' then 0.08 else 0.14 end)
             * exp(-power(s.pc - (case when v_mode = 'challenge' then 0.55 else 0.70 end), 2) / (2 * 0.15 * 0.15))
           + (case v_mode when 'challenge' then 0.15 when 'weak' then 0.15 when 'review' then 0.05 else 0.10 end)
             * least(1, greatest(0, s.ig / ln(2)))
           + 0.10 * (1 - least(1, s.exposure_count / 2.0))
           + (case when coalesce(s.reviews, 0) = 0 then 0.06 else 0 end)
           - (case when coalesce(s.reviews, 0) = 0 and s.last_exposed_at >= p_now - interval '3 days' then 0.10 else 0 end)
             as score
    from scored s
  ),
  stats as (
    select count(*)::int as total,
           count(*) filter (where p_allow_same_day or not w.today_done)::int as eligible,
           count(*) filter (where w.today_done)::int as same_day_count,
           min(w.fsrs_due_at) filter (where w.fsrs_due_at > p_now) as next_due_at,
           count(*) filter (
             where coalesce(w.reviews, 0) = 0
               and w.exposure_count = 0
               and (p_allow_same_day or not w.today_done)
           )::int as zero_exposure
    from weighted w
  ),
  -- 先单独算新题保底，下面的到期配额要按它夹剩余名额（同一 select 里不能引用同级别名）。
  quota_base as (
    select s.*,
           (case when p_source = 'all'
             then least(
               (select count(*) from weighted w
                 where w.class_tier = 0 and (p_allow_same_day or not w.today_done)),
               greatest(1, round(v_limit * 0.40))
             )
             else 0 end)::int as new_floor
    from stats s
  ),
  quota as (
    select b.*,
           -- 到期复习配额：到期池数量、30% 配额、**剩余名额** 三者取最小。
           -- 最后一项是 0157 的修复：没有它，v_limit=1 时 new_floor=1 与 due_quota=1
           -- 会叠加成 2 道题。
           least(
             (select count(*) from weighted w
               where w.class_tier = 1 and (p_allow_same_day or not w.today_done)),
             greatest(1, round(v_limit * 0.30)),
             greatest(0, v_limit - b.new_floor)
           )::int as due_quota,
           greatest(1, round(v_limit * 0.10))::int as mastered_cap
    from quota_base b
  ),
  new_pick as (
    select * from (
      select w.*,
             row_number() over (
               order by w.exposure_count,
                        w.last_exposed_at nulls first,
                        md5(w.question_id::text || to_char(p_now, 'YYYY-MM-DD')),
                        w.question_id
             ) as ord
      from weighted w
      where p_question_ids is null
        and (p_allow_same_day or not w.today_done)
        and w.class_tier = 0
    ) x
    where x.ord <= (select new_floor from quota)
  ),
  due_pick as (
    select * from (
      select w.*,
             row_number() over (
               order by w.r asc, w.fsrs_due_at asc, w.question_id
             ) as ord
      from weighted w
      where p_question_ids is null
        and (p_allow_same_day or not w.today_done)
        and w.class_tier = 1
    ) x
    where x.ord <= (select due_quota from quota)
  ),
  filler as (
    select * from (
      select w.*,
             row_number() over (partition by w.class_tier order by w.score desc, w.question_id) as class_rn,
             row_number() over (order by w.score desc, w.question_id) as ord
      from weighted w
      where p_question_ids is null
        and (p_allow_same_day or not w.today_done)
        and not exists (select 1 from new_pick n where n.question_id = w.question_id)
        and not exists (select 1 from due_pick d where d.question_id = w.question_id)
    ) x
    where (x.class_tier <> 3 or x.class_rn <= (select mastered_cap from quota))
      and x.ord <= greatest(
        0,
        v_limit - (select count(*) from new_pick) - (select count(*) from due_pick)
      )
  ),
  picked as (
    select question_id, version_id, qtype, class_tier, score, reason_code,
           mastery, pc, ig, stability, fsrs_difficulty, retrievability,
           exposure_count, last_exposed_at, fsrs_due_at, node_name,
           authored_difficulty, ord, 0 as slot
    from new_pick
    union all
    select question_id, version_id, qtype, class_tier, score, reason_code,
           mastery, pc, ig, stability, fsrs_difficulty, retrievability,
           exposure_count, last_exposed_at, fsrs_due_at, node_name,
           authored_difficulty, ord, 1 as slot
    from due_pick
    union all
    select question_id, version_id, qtype, class_tier, score, reason_code,
           mastery, pc, ig, stability, fsrs_difficulty, retrievability,
           exposure_count, last_exposed_at, fsrs_due_at, node_name,
           authored_difficulty, ord, 2 as slot
    from filler
    union all
    select x.question_id, x.version_id, x.qtype, x.class_tier, x.score, x.reason_code,
           x.mastery, x.pc, x.ig, x.stability, x.fsrs_difficulty, x.retrievability,
           x.exposure_count, x.last_exposed_at, x.fsrs_due_at, x.node_name,
           x.authored_difficulty, x.ord, 0 as slot
    from (
      select distinct on (w.question_id)
             w.*, q.ord::int as ord
      from unnest(p_question_ids) with ordinality q(id, ord)
      join weighted w on w.question_id = q.id
      where p_question_ids is not null
        and (p_allow_same_day or not w.today_done)
        and q.ord <= v_limit
      order by w.question_id, q.ord
    ) x
  )
  select jsonb_build_object(
    'status',
    case
      when (select total from stats) = 0 then 'no_candidates'
      when (select eligible from stats) = 0 then 'nothing_due'
      else 'ok'
    end,
    'summary', jsonb_build_object(
      'total', (select total from stats),
      'eligible', (select eligible from stats),
      'same_day_count', (select same_day_count from stats),
      'next_due_at', (select next_due_at from stats),
      'new_floor', (select new_floor from quota),
      'due_quota', (select due_quota from quota),
      'mastered_cap', (select mastered_cap from quota),
      'old_cap', v_limit - (select new_floor from quota),
      'zero_exposure_count', (select zero_exposure from stats),
      'max_starvation_sessions', case
        when (select new_floor from quota) > 0
          then ceil((select zero_exposure from stats)::numeric / (select new_floor from quota))::int
        else null
      end,
      'algorithm', 'fsrs',
      'fsrs_version', 6,
      'target_retention', 0.90,
      'max_interval_days', (select max_interval_days from public.practice_config)
    ),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'question_id', question_id,
        'version_id', version_id,
        'qtype', qtype,
        'tier', class_tier,
        'score', round(score::numeric, 3),
        'reason_code', reason_code,
        'p_mastery', round(mastery::numeric, 3),
        'p_correct', round(pc::numeric, 3),
        'info_gain', round(ig::numeric, 3),
        'stability', round(stability::numeric, 3),
        'difficulty_fsrs', round(fsrs_difficulty::numeric, 3),
        'retrievability', round(retrievability::numeric, 3),
        'difficulty', authored_difficulty,
        'node_name', node_name,
        'exposure_count', exposure_count,
        'last_exposed_at', last_exposed_at,
        'due_at', fsrs_due_at,
        'ord', ord
      ) order by slot, ord)
      from picked
    ), '[]'::jsonb)
  ) into v_plan;

  return v_plan;
end;
$$;

revoke execute on function public.practice_plan(
  uuid, text, uuid, text[], smallint[], uuid, text, uuid[], int, boolean, text, timestamptz
) from public, anon, authenticated;

notify pgrst, 'reload schema';
