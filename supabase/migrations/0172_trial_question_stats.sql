-- 0172: 讲评模式看到试考卷的逐题统计 + 默认进「本卷有作答的班」
--
-- 2026-12-14 用户报：讲评模式里看不到每题的正确率与选项分布。
-- 线上数据核对：三份「班级错题一键成试考卷」（0170/0171）的场次 is_official 恒为 false
-- （0163 的口径），而 paper_question_stats 只收 is_official 的场次
-- → 每题 correct_rate 全是 null、选项分布全是 0。
-- 成绩榜 paper_leaderboard 在 0163 已经给试考卷单独开了分支，所以开场屏有分数、
-- 翻到题目就全是「—」，看起来像统计坏了。
--
-- 统计口径（与 paper_leaderboard 的试考分支逐条对齐）：
--   · 试考卷：只看**当前入库版本**、每人取**第一场**已交卷场次。
--     不去重会把重考的人算两遍——线上这批 41 场里就有 5 人各考了两场。
--   · 正式卷：一个字不动（仍只收 is_official，沿用 0078/0109 的口径）。
--   · 0163 的「试考不进正式排行/班级学情/试题分析」不变：试题分析页的入口继续隐藏，
--     这里只是让讲评模式（教师投屏）拿得到逐题数据。
--
-- 另外新增 paper_class_attempt_counts：讲评模式没有显式指定班时，默认进哪个班。
-- 教师常带多个班，原先固定取第一个班；而这份卷往往只有其中一个班考过
-- → 一进讲评全是「—」，看着像坏了。现在按「我的班里本卷作答人数最多」选。

-- =====================================================================
-- 1) paper_question_stats：试考卷按「当前版本 + 每人第一场」计入
-- =====================================================================
create or replace function public.paper_question_stats(
  p_paper_id uuid,
  p_scope text default 'class',
  p_class_id uuid default null,
  p_max_students_per_option int default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_scope jsonb;
  v_scope_key text;
  v_class_id uuid;
  v_school_id uuid;
  v_city_id uuid;
  v_paper papers%rowtype;
  v_ver paper_versions%rowtype;
  v_is_trial boolean;
  v_limit int := least(greatest(coalesce(p_max_students_per_option, 50), 1), 200);
  v_items jsonb;
  v_attempts int;
  v_ungraded int;
  v_other int;
begin
  select * into v_paper from papers where id = p_paper_id;
  if not found then raise exception '试卷不存在'; end if;
  if v_paper.current_published_version_id is null then
    raise exception '这份试卷还没有入库的版本，没有分析可言';
  end if;
  select * into v_ver from paper_versions where id = v_paper.current_published_version_id;
  if not found then raise exception '这份试卷还没有入库的版本，没有分析可言'; end if;

  -- 试考卷的场次 is_official 恒为 false（0163），要单独放行，否则整份统计是空表。
  -- 正式卷走原来的 is_official 条件，行为与 0109 完全一致。
  v_is_trial := coalesce(v_paper.kind = 'trial', false);

  -- 权限：教师/管理员恒可看；学生必须在本版本上有一场**已出分**的考试
  if not public.is_paper_grader(p_paper_id) then
    if not exists (
      select 1 from exam_attempts a
      where a.paper_version_id = v_ver.id and a.user_id = v_uid and a.status = 'graded'
    ) then
      raise exception '出分后才能看这份卷子的试题分析' using errcode = '42501';
    end if;
  end if;

  v_scope := public.resolve_paper_scope(p_paper_id, p_scope, p_class_id);
  v_scope_key := v_scope ->> 'scope';
  v_class_id := nullif(v_scope ->> 'class_id', '')::uuid;
  v_school_id := nullif(v_scope ->> 'school_id', '')::uuid;
  v_city_id := nullif(v_scope ->> 'city_id', '')::uuid;

  -- 参与统计的场次：正式卷 = 本版本的官方场次；试考卷 = 本版本每人第一场。
  -- distinct on 对正式卷是恒等（每个 (版本, 学生) 至多一场 is_official），
  -- 对试考卷把重考的人折回第一场（排序与 paper_leaderboard 的试考分支一致）。
  select count(*)::int into v_attempts
  from (
    select distinct on (a.user_id) a.user_id, a.status
    from exam_attempts a
    where a.paper_version_id = v_ver.id
      and (a.is_official or v_is_trial)
      and a.status in ('submitted', 'grading', 'graded')
    order by a.user_id,
             case when v_is_trial then coalesce(a.submitted_at, a.started_at) end asc,
             coalesce(a.submitted_at, a.started_at) desc,
             a.id desc
  ) a
  join profiles p on p.user_id = a.user_id
  left join schools s on s.id = p.school_id
  where case v_scope_key
        when 'class' then v_class_id is not null and p.class_id = v_class_id
        when 'school' then v_school_id is not null and p.school_id = v_school_id
        when 'city' then v_city_id is not null and s.city_id = v_city_id
        else true end;

  select count(*)::int into v_ungraded
  from (
    select distinct on (a.user_id) a.user_id, a.status
    from exam_attempts a
    where a.paper_version_id = v_ver.id
      and (a.is_official or v_is_trial)
      and a.status in ('submitted', 'grading')
    order by a.user_id,
             case when v_is_trial then coalesce(a.submitted_at, a.started_at) end asc,
             coalesce(a.submitted_at, a.started_at) desc,
             a.id desc
  ) a
  join profiles p on p.user_id = a.user_id
  left join schools s on s.id = p.school_id
  where case v_scope_key
        when 'class' then v_class_id is not null and p.class_id = v_class_id
        when 'school' then v_school_id is not null and p.school_id = v_school_id
        when 'city' then v_city_id is not null and s.city_id = v_city_id
        else true end;

  -- 考旧版卷面的场次：试考卷不跨版本合并（0163 改版重新起榜），恒为 0；
  -- 正式卷保留原口径（页面用它提示「旧版场次未计入」）。
  if v_is_trial then
    v_other := 0;
  else
    select count(*)::int into v_other
    from exam_attempts a
    where a.paper_id = p_paper_id and a.paper_version_id <> v_ver.id and a.is_official
      and a.status in ('submitted', 'grading', 'graded');
  end if;

  with parts as (
    select a.id as attempt_id, a.user_id, p.name, p.class_id, c.name as class_name
    from (
      -- 与上面 v_attempts 同一口径：试考卷每人只取第一场
      select distinct on (x.user_id) x.id, x.user_id
      from exam_attempts x
      where x.paper_version_id = v_ver.id
        and (x.is_official or v_is_trial)
        and x.status in ('submitted', 'grading', 'graded')
      order by x.user_id,
               case when v_is_trial then coalesce(x.submitted_at, x.started_at) end asc,
               coalesce(x.submitted_at, x.started_at) desc,
               x.id desc
    ) a
    join profiles p on p.user_id = a.user_id
    left join classes c on c.id = p.class_id
    left join schools s on s.id = p.school_id
    where case v_scope_key
          when 'class' then v_class_id is not null and p.class_id = v_class_id
          when 'school' then v_school_id is not null and p.school_id = v_school_id
          when 'city' then v_city_id is not null and s.city_id = v_city_id
          else true end
  ),
  ans as (
    select aa.paper_item_id, aa.answer, aa.is_correct, aa.grading,
           pa.user_id, pa.name, pa.class_name
    from exam_answers aa
    join parts pa on pa.attempt_id = aa.attempt_id
  ),
  -- 选项被选情况：选择题展开 keys、判断题把 value 变成伪 key（'true'/'false'）。
  -- 多选一人计多个选项——口径是"多少人选了它"，所以计数之和会大于人数。
  picks as (
    select a.paper_item_id, x.opt_key, a.user_id, a.name, a.class_name
    from ans a
    cross join lateral (
      select jsonb_array_elements_text(a.answer -> 'keys') as opt_key
      union all
      select (a.answer ->> 'value')::boolean::text
      where a.answer ? 'value'
    ) x
    where x.opt_key is not null
  ),
  opt_rows as (
    select paper_item_id, opt_key, count(*) as cnt,
           jsonb_agg(jsonb_build_object('user_id', user_id, 'name', name,
                                        'class_name', class_name) order by name) as students
    from picks group by paper_item_id, opt_key
  ),
  -- 填空的文本频次：**只给文本与次数，不给姓名**（自由文本可能含隐私）
  fill_rows as (
    select f.paper_item_id,
           jsonb_agg(jsonb_build_object('text', f.sample, 'count', f.cnt)
                     order by f.cnt desc, f.sample) as rows
    from (
      select a.paper_item_id, public.exam_norm_text(t.val) as norm,
             min(t.val) as sample, count(*) as cnt
      from ans a
      cross join lateral jsonb_array_elements_text(
        coalesce(a.answer -> 'values', '[]'::jsonb)) as t(val)
      where public.exam_norm_text(t.val) <> ''
      group by a.paper_item_id, public.exam_norm_text(t.val)
    ) f
    group by f.paper_item_id
  ),
  agg as (
    select i.id as item_id,
           count(a.paper_item_id) as total,
           count(a.paper_item_id) filter (where a.answer = '{}'::jsonb) as blank,
           count(a.paper_item_id) filter (where a.grading <> 'pending') as graded,
           count(a.paper_item_id) filter (where a.is_correct) as correct,
           count(a.paper_item_id) filter (where a.grading = 'pending') as pending,
           count(a.paper_item_id) filter (where a.is_correct is false) as wrong
    from paper_items i
    left join ans a on a.paper_item_id = i.id
    where i.paper_version_id = v_ver.id
    group by i.id
  ),
  wrongs as (
    select a.paper_item_id,
           jsonb_agg(jsonb_build_object(
             'user_id', a.user_id, 'name', a.name, 'class_name', a.class_name,
             -- 错的"答案"只对选择题与判断题给出；填空/主观留空——
             -- 那两类要把学生写的原文贴出来，与"不暴露自由文本"那条口径冲突
             'label', case
               when a.answer ? 'keys' then (
                 select string_agg(upper(k), '' order by upper(k))
                 from jsonb_array_elements_text(a.answer -> 'keys') k)
               when a.answer ? 'value' then
                 case when (a.answer ->> 'value')::boolean then '正确' else '错误' end
               else null end
           ) order by a.name) as rows
    from ans a
    where a.is_correct is false
    group by a.paper_item_id
  ),
  -- ---------- 综合题逐小题/逐空 ----------
  -- 只展开 composite 的子题。stem 走 v_blocks_text（内容入库前已校验过块结构）。
  sub_layout as (
    select i.id as item_id,
           (s.ord - 1)::int as sub_index,
           s.elem ->> 'type' as sub_type,
           left(coalesce(public.v_blocks_text(s.elem -> 'stem'), ''), 400) as stem_text,
           greatest(public.v_blank_count(public.v_blocks_text(s.elem -> 'stem')), 1) as blank_count,
           s.elem as sub
    from paper_items i
    join question_versions qv on qv.id = i.question_version_id
    cross join lateral jsonb_array_elements(coalesce(qv.content -> 'sub', '[]'::jsonb))
      with ordinality as s(elem, ord)
    where i.paper_version_id = v_ver.id and i.qtype = 'composite'
  ),
  sub_given as (
    select sl.item_id, sl.sub_index, sl.sub_type, sl.blank_count, sl.sub,
           a.answer -> 'subs' -> sl.sub_index as given
    from sub_layout sl
    join ans a on a.paper_item_id = sl.item_id
  ),
  sub_agg as (
    select sg.item_id, sg.sub_index,
           count(*) as total,
           count(*) filter (where
             case when sg.sub_type = 'fill_blank' then
               not exists (
                 select 1 from jsonb_array_elements_text(
                   coalesce(sg.given -> 'values', '[]'::jsonb)) v
                 where public.exam_norm_text(v) <> '')
             else
               sg.given is null or sg.given = '{}'::jsonb
             end) as blank,
           count(*) filter (where
             case when sg.sub_type = 'fill_blank' then
               -- 填空子题：所有空都答对才算这个计分点对（与 grade_exam_units 一致）
               jsonb_array_length(coalesce(sg.given -> 'values', '[]'::jsonb))
                 = sg.blank_count
               and not exists (
                 select 1 from generate_series(1, sg.blank_count) as b(ord)
                 where public.exam_norm_text(sg.given -> 'values' ->> (b.ord - 1)::int)
                       is distinct from
                       public.exam_norm_text(sg.sub -> 'answer' -> 'values' ->> (b.ord - 1)::int)
                   or public.exam_norm_text(sg.given -> 'values' ->> (b.ord - 1)::int) = '')
             else
               public.grade_sub_objective(sg.sub_type, sg.sub,
                                          coalesce(sg.given, '{}'::jsonb))
             end) as correct
    from sub_given sg
    group by 1, 2
  ),
  sub_blank as (
    select sg.item_id, sg.sub_index, (b.ord - 1)::int as blank_index,
           public.exam_norm_text(sg.given -> 'values' ->> (b.ord - 1)::int) <> '' as answered,
           (public.exam_norm_text(sg.given -> 'values' ->> (b.ord - 1)::int) <> ''
            and public.exam_norm_text(sg.given -> 'values' ->> (b.ord - 1)::int)
                = public.exam_norm_text(sg.sub -> 'answer' -> 'values' ->> (b.ord - 1)::int)) as ok
    from sub_given sg
    cross join lateral generate_series(1, sg.blank_count) as b(ord)
    where sg.sub_type = 'fill_blank'
  ),
  sub_blank_agg as (
    select item_id, sub_index, blank_index,
           count(*) as total,
           count(*) filter (where answered) as answered,
           count(*) filter (where ok) as correct
    from sub_blank
    group by 1, 2, 3
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'item_id', i.id, 'seq', i.seq, 'qtype', i.qtype, 'score', i.score,
           -- 题干纯文本：展开后要能直接对着题读，不必回成绩单翻原题
           'stem_text', left(coalesce(public.v_blocks_text(qv.content -> 'stem'), ''), 400),
           'answer', case i.qtype
                       when 'true_false' then jsonb_build_object('value', qv.content -> 'answer' -> 'value')
                       when 'fill_blank' then jsonb_build_object('values', qv.content -> 'answer' -> 'values')
                       when 'short_answer' then jsonb_build_object('samples', qv.content -> 'answer' -> 'samples')
                       else jsonb_build_object('keys', qv.content -> 'answer' -> 'keys') end,
           'total', coalesce(g.total, 0),
           'blank', coalesce(g.blank, 0),
           'graded', coalesce(g.graded, 0),
           'correct', coalesce(g.correct, 0),
           'pending', coalesce(g.pending, 0),
           -- 没有已判分的作答时是 null 而不是 0：0 次作答 ≠ 全错（与 lib/accuracy.js 同一条规矩）
           'correct_rate', case when coalesce(g.graded, 0) > 0
                                then round(g.correct::numeric / g.graded, 4) else null end,
           'options', coalesce((
             select jsonb_agg(jsonb_build_object(
                      'key', d.opt_key, 'text', d.opt_text,
                      'is_answer', case
                        when i.qtype = 'true_false' then
                          coalesce((qv.content -> 'answer' ->> 'value')::boolean::text = d.opt_key, false)
                        else coalesce((qv.content -> 'answer' -> 'keys') ? d.opt_key, false) end,
                      'count', coalesce(o.cnt, 0),
                      'students', coalesce((
                        select jsonb_agg(s) from (
                          select jsonb_array_elements(o.students) as s limit v_limit) t), '[]'::jsonb),
                      'students_truncated', coalesce(o.cnt, 0) > v_limit)
                    order by d.opt_key)
             from (
               -- as o(elem)：jsonb_array_elements 的列默认叫 value，不给列名就只能用 o.value，
               -- 写 o.key 会被当成"表的列"直接报 42703
               select elem ->> 'key' as opt_key,
                      left(coalesce((
                        select string_agg(b ->> 'text', ' ')
                        from jsonb_array_elements(elem -> 'label') b
                        where b ->> 't' = 'text'), ''), 60) as opt_text
               from jsonb_array_elements(coalesce(qv.content -> 'options', '[]'::jsonb)) as o(elem)
               union all
               select v.key, v.label from (values ('true', '正确'), ('false', '错误')) v(key, label)
               where i.qtype = 'true_false'
             ) d
             left join opt_rows o on o.paper_item_id = i.id and o.opt_key = d.opt_key
           ), '[]'::jsonb),
           -- 综合题逐小题；其它题型恒为空数组
           'subs', case when i.qtype = 'composite' then coalesce((
             select jsonb_agg(jsonb_build_object(
                      'index', sl.sub_index + 1,
                      'type', sl.sub_type,
                      'stem_text', sl.stem_text,
                      'total', coalesce(sa.total, 0),
                      'blank', coalesce(sa.blank, 0),
                      'answered', coalesce(sa.total, 0) - coalesce(sa.blank, 0),
                      'correct', coalesce(sa.correct, 0),
                      -- 分母是 answered：没填的空不算答错
                      'correct_rate', case
                        when coalesce(sa.total, 0) - coalesce(sa.blank, 0) > 0
                        then round(sa.correct::numeric
                                   / (sa.total - sa.blank), 4) else null end,
                      'blanks', coalesce((
                        select jsonb_agg(jsonb_build_object(
                                 'index', ba.blank_index + 1,
                                 'total', ba.total,
                                 'answered', ba.answered,
                                 'correct', ba.correct,
                                 'correct_rate', case when ba.answered > 0
                                   then round(ba.correct::numeric / ba.answered, 4) else null end)
                               order by ba.blank_index)
                        from sub_blank_agg ba
                        where ba.item_id = sl.item_id and ba.sub_index = sl.sub_index
                      ), '[]'::jsonb))
                    order by sl.sub_index)
             from sub_layout sl
             left join sub_agg sa
               on sa.item_id = sl.item_id and sa.sub_index = sl.sub_index
             where sl.item_id = i.id
           ), '[]'::jsonb) else '[]'::jsonb end,
           -- 填空题的文本频次（无姓名）；其它题型恒为空数组
           'text_counts', coalesce((select f.rows from fill_rows f where f.paper_item_id = i.id), '[]'::jsonb),
           'wrong_students', coalesce((select jsonb_agg(s) from (
             select jsonb_array_elements(w.rows) as s limit 100) t), '[]'::jsonb),
           'wrong_total', coalesce(g.wrong, 0)
         ) order by i.seq), '[]'::jsonb)
    into v_items
    from paper_items i
    join question_versions qv on qv.id = i.question_version_id
    left join agg g on g.item_id = i.id
    left join wrongs w on w.paper_item_id = i.id
    where i.paper_version_id = v_ver.id;

  return jsonb_build_object(
    'paper', jsonb_build_object(
      'id', v_paper.id, 'title', v_ver.title, 'exam_name', v_ver.exam_name,
      'subject_label', v_ver.subject_label, 'version_id', v_ver.id,
      'version_no', v_ver.version_no, 'full_score', v_ver.total_score,
      'published_at', v_ver.published_at,
      'school_id', v_paper.school_id,
      'school_name', (select name from schools where id = v_paper.school_id)),
    'scope', jsonb_build_object(
      'key', v_scope_key, 'label', v_scope ->> 'label',
      'class_id', v_scope -> 'class_id', 'school_id', v_scope -> 'school_id',
      'city_id', v_scope -> 'city_id',
      'is_staff', v_scope -> 'is_staff', 'note', v_scope -> 'note',
      'options', jsonb_build_array(
        jsonb_build_object('key', 'class', 'label', '全班', 'id', v_scope -> 'class_id'),
        jsonb_build_object('key', 'school', 'label', '全校', 'id', v_scope -> 'school_id'),
        jsonb_build_object('key', 'city', 'label', '全市', 'id', v_scope -> 'city_id'),
        jsonb_build_object('key', 'province', 'label', '全省', 'id', null))),
    'stats', jsonb_build_object(
      'attempts', v_attempts, 'ungraded', v_ungraded, 'other_version_skipped', v_other),
    'items', v_items,
    'student_limit', v_limit);
end;
$$;

revoke execute on function public.paper_question_stats(uuid, text, uuid, int) from public, anon;
grant execute on function public.paper_question_stats(uuid, text, uuid, int) to authenticated;

-- =====================================================================
-- 2) paper_class_attempt_counts：讲评模式选默认班用
--    只回「调用者能看的班」的作答人数，按人数降序；不返回任何学生信息。
-- =====================================================================
create or replace function public.paper_class_attempt_counts(p_paper_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_paper papers%rowtype;
  v_is_trial boolean;
  v_rows jsonb;
begin
  select * into v_paper from papers where id = p_paper_id;
  if not found then raise exception '试卷不存在'; end if;
  v_is_trial := coalesce(v_paper.kind = 'trial', false);

  if not (public.is_teacher() or public.is_admin()
          or public.is_school_admin(v_paper.school_id)) then
    raise exception '只有教师及以上可以查看作答分布' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'class_id', t.class_id, 'attempts', t.n) order by t.n desc, t.class_id), '[]'::jsonb)
    into v_rows
  from (
    select p.class_id, count(distinct a.user_id) as n
    from exam_attempts a
    join profiles p on p.user_id = a.user_id
    where a.paper_id = p_paper_id
      and (a.is_official or v_is_trial)
      and a.status in ('submitted', 'grading', 'graded')
      and p.class_id is not null
      and public.can_view_class(p.class_id)
    group by p.class_id
  ) t;

  return v_rows;
end;
$$;

revoke execute on function public.paper_class_attempt_counts(uuid) from public, anon;
grant execute on function public.paper_class_attempt_counts(uuid) to authenticated;

notify pgrst, 'reload schema';
