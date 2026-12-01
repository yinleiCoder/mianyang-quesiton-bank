-- 0155: 题目评论（学生/教师均可评论，点赞，作者可删自己的评论）
--
-- 产品口径（2026-12-01 用户选定）：
--   · 评论挂在**题目**上，不区分卷面版本（作者改版后，讨论仍属于这道题）；
--   · 只做一级评论 + 点赞，**不做回复**；
--   · 登录用户都能看、都能发；删除只允许作者本人；
--   · 不建 like_count 列：点赞数在 list RPC 里用相关子查询现算。用户注销时
--     profiles/auth 级联删点赞，列计数会漂，现算不会。
--
-- 与 question_report_messages 的区别：那是某条纠错反馈下的双方对话，可见性由
-- can_view_question_report 控制；这里是题目的公开讨论区，所有登录用户可见。
--
-- 权限：表对 authenticated 只读（select true）；写全部走 definer RPC。
-- 客户端 UI 目前只在 Flutter 刷题页，网页端未接。

-- =====================================================================
-- 表
-- =====================================================================
create table if not exists public.question_comments (
  id          uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.questions(id) on delete cascade,
  -- 人群注销后评论仍在（与 question_reports.reporter_id 同口径），展示为「已注销用户」
  author_id   uuid references auth.users(id) on delete set null,
  body        text not null,
  created_at  timestamptz not null default now(),
  constraint question_comments_body_len
    check (char_length(btrim(body)) between 1 and 500)
);

comment on table public.question_comments is
  '题目公开评论。挂在题目上（不区分版本），登录用户可读可发，仅作者本人可删。';

create index if not exists question_comments_question_idx
  on public.question_comments (question_id, created_at desc);

create table if not exists public.question_comment_likes (
  comment_id uuid not null references public.question_comments(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (comment_id, user_id)
);

comment on table public.question_comment_likes is
  '评论点赞。计数由 list_question_comments 现算，不落列，避免注销级联后计数漂移。';

-- =====================================================================
-- RLS
-- =====================================================================
alter table public.question_comments enable row level security;

-- 评论是公开讨论区：登录即可读。写入一律走 definer RPC，因此不建 insert/update/delete 策略。
drop policy if exists qc_select on public.question_comments;
create policy qc_select on public.question_comments
  for select to authenticated
  using (true);

alter table public.question_comment_likes enable row level security;

-- =====================================================================
-- 1) 列表：评论 + 作者 + 点赞数 + 我是否点过
-- =====================================================================
create or replace function public.list_question_comments(
  p_question_id uuid,
  p_limit integer default 100)
returns table(
  id uuid,
  author_id uuid,
  author_name text,
  author_avatar_url text,
  body text,
  like_count integer,
  liked_by_me boolean,
  created_at timestamptz,
  total_count bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 200);
begin
  return query
  select
    c.id,
    c.author_id,
    coalesce(nullif(btrim(p.name), ''), '已注销用户') as author_name,
    p.avatar_url,
    c.body,
    (select count(*)::integer
       from public.question_comment_likes l
      where l.comment_id = c.id) as like_count,
    exists (select 1
              from public.question_comment_likes l
             where l.comment_id = c.id and l.user_id = v_uid) as liked_by_me,
    c.created_at,
    count(*) over () as total_count
  from public.question_comments c
  left join public.profiles p on p.user_id = c.author_id
  where c.question_id = p_question_id
  order by c.created_at desc, c.id desc
  limit v_limit;
end;
$$;

comment on function public.list_question_comments(uuid, integer) is
  '题目评论列表（最新在前，最多 200 条），带作者名/头像、点赞数与「我点过没有」。';

-- =====================================================================
-- 2) 评论数（刷题页评论按钮的徽章）
-- =====================================================================
create or replace function public.count_question_comments(p_question_id uuid)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.require_uid();
  return (
    select count(*)::integer
    from public.question_comments
    where question_id = p_question_id
  );
end;
$$;

comment on function public.count_question_comments(uuid) is
  '某道题当前评论条数；登录后可用。';

-- =====================================================================
-- 3) 发布评论
-- =====================================================================
create or replace function public.create_question_comment(
  p_question_id uuid,
  p_body text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_body text := btrim(coalesce(p_body, ''));
  v_id uuid;
begin
  if char_length(v_body) = 0 then
    raise exception '说点什么吧' using errcode = '22023';
  end if;
  if char_length(v_body) > 500 then
    raise exception '评论最多 500 字' using errcode = '22023';
  end if;
  if not exists (select 1 from public.questions where id = p_question_id) then
    raise exception '题目不存在' using errcode = '22023';
  end if;
  -- 防连点/刷屏：同一人 30 秒内重复发送相同内容直接拒绝。
  if exists (
    select 1
    from public.question_comments
    where question_id = p_question_id
      and author_id = v_uid
      and body = v_body
      and created_at > now() - interval '30 seconds'
  ) then
    raise exception '请勿重复发送相同的评论' using errcode = 'PT409';
  end if;

  insert into public.question_comments (question_id, author_id, body)
  values (p_question_id, v_uid, v_body)
  returning id into v_id;
  return v_id;
end;
$$;

comment on function public.create_question_comment(uuid, text) is
  '发布一条题目评论，返回评论 id；1~500 字，30 秒内禁止重复内容。';

-- =====================================================================
-- 4) 删除自己的评论
-- =====================================================================
create or replace function public.delete_question_comment(p_comment_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_author uuid;
begin
  select author_id into v_author
  from public.question_comments
  where id = p_comment_id
  for update;

  if not found then
    raise exception '评论不存在' using errcode = '22023';
  end if;
  if v_author is distinct from v_uid then
    raise exception '只能删除自己的评论' using errcode = '42501';
  end if;

  delete from public.question_comments where id = p_comment_id;
end;
$$;

comment on function public.delete_question_comment(uuid) is
  '删除自己发的评论；别人的评论一律 42501。';

-- =====================================================================
-- 5) 点赞 / 取消点赞
-- =====================================================================
create or replace function public.toggle_question_comment_like(p_comment_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
begin
  -- 行锁：同一评论的并发点赞/取消串行化，返回的计数不会因交叉事务少算
  perform 1
  from public.question_comments
  where id = p_comment_id
  for update;
  if not found then
    raise exception '评论不存在' using errcode = '22023';
  end if;

  delete from public.question_comment_likes
  where comment_id = p_comment_id and user_id = v_uid;

  if not found then
    insert into public.question_comment_likes (comment_id, user_id)
    values (p_comment_id, v_uid);
  end if;

  return (
    select count(*)::integer
    from public.question_comment_likes
    where comment_id = p_comment_id
  );
end;
$$;

comment on function public.toggle_question_comment_like(uuid) is
  '切换当前用户的点赞状态，返回该评论最新点赞数。';

-- =====================================================================
-- 权限收口（0006 口径：新函数默认对 PUBLIC 开放，必须显式收回再按需授予）
-- =====================================================================
revoke all on public.question_comments from public, anon, authenticated;
grant select on public.question_comments to authenticated;

revoke all on public.question_comment_likes from public, anon, authenticated;

revoke all on function public.list_question_comments(uuid, integer) from public, anon;
revoke all on function public.count_question_comments(uuid) from public, anon;
revoke all on function public.create_question_comment(uuid, text) from public, anon;
revoke all on function public.delete_question_comment(uuid) from public, anon;
revoke all on function public.toggle_question_comment_like(uuid) from public, anon;

grant execute on function public.list_question_comments(uuid, integer) to authenticated;
grant execute on function public.count_question_comments(uuid) to authenticated;
grant execute on function public.create_question_comment(uuid, text) to authenticated;
grant execute on function public.delete_question_comment(uuid) to authenticated;
grant execute on function public.toggle_question_comment_like(uuid) to authenticated;

notify pgrst, 'reload schema';
