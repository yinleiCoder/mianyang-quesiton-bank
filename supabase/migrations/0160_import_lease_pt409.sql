-- 0160: 导入租约冲突 40001 → PT409
--
-- 与 0136 同一个坑：PostgREST 14 把 SQLSTATE 40001 当成「序列化失败」，
-- 会**自动重试整条语句**——而导入租约的 40001 是确定的业务冲突，重试永远不会成功。
-- 实测后果（2026-12-03）：切页/重开后旧 runner 拿旧租约回写，import_save_page 抛 40001，
-- PostgREST 每秒重试一次、单请求挂到 ~120 秒，一批 PostgREST 连接卡在
-- idle in transaction (aborted)，池子被占满 → 全站 PostgREST 请求（含登录后的
-- 资料/页面数据）排队超时。
--
-- 改法：只把租约不匹配的 errcode 从 40001 换成 PT409（PostgREST 不认识的自定义码，
-- 原样作为 HTTP 409 返回，不重试）。函数其余内容与线上定义逐字一致。
--
-- 客户端兼容：lib/import-parse.js 除了 code 还匹配「租约|标签页」文案，
-- 所以旧页面（仍只认 40001）在本次迁移后也能正确判成 conflict。
-- 新客户端已同时接受 PT409。

create or replace function public.import_save_page(
  p_job_id uuid,
  p_page_no integer,
  p_lease_token uuid,
  p_mode text,
  p_status text,
  p_error text default null,
  p_items jsonb default '[]'::jsonb,
  p_usage jsonb default '{}'::jsonb,
  p_raw text default null,
  p_retryable boolean default false,
  p_paper jsonb default '{}'::jsonb,
  p_sections jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.require_uid();
  v_page import_job_pages%rowtype;
  v_count int := coalesce(jsonb_array_length(p_items), 0);
  v_result jsonb;
begin
  if not exists (select 1 from import_jobs where id = p_job_id and created_by = v_uid) then
    raise exception '任务不存在，或你不是它的创建者';
  end if;
  if p_status not in ('done', 'failed') then
    raise exception '页状态不合法（只接受 done / failed）';
  end if;

  select * into v_page from import_job_pages
  where job_id = p_job_id and page_no = p_page_no
  for update;
  if not found then
    raise exception '第 % 页不属于该任务', p_page_no;
  end if;
  -- 租约不符 = 这页已被另一个标签页认领（或租约过期后被人接手）：丢弃这次结果，不覆盖。
  -- PT409 而不是 40001：PostgREST 14 会把 40001 当序列化失败无限重试（见 0136）。
  if v_page.lease_token is distinct from p_lease_token then
    raise exception '该页已被其他标签页处理，本次结果已丢弃' using errcode = 'PT409';
  end if;
  -- 教师已经改过/入过库的页，不允许被重新解析覆盖
  if exists (select 1 from import_job_items
             where job_id = p_job_id and page_no = p_page_no and status in ('kept', 'imported')) then
    raise exception '该页题目已有人工修改或已入库，不能被重新解析覆盖';
  end if;

  delete from import_job_items
  where job_id = p_job_id and page_no = p_page_no and status <> 'imported';

  if coalesce(jsonb_array_length(p_sections), 0) > 0 then
    insert into import_job_sections (job_id, seq, title, instruction, first_page)
    select p_job_id,
           coalesce((select max(s.seq) from import_job_sections s where s.job_id = p_job_id), 0) + t.ord::int,
           t.x ->> 'title',
           nullif(t.x ->> 'instruction', ''),
           p_page_no
    from jsonb_array_elements(p_sections) with ordinality as t(x, ord)
    where coalesce(t.x ->> 'title', '') <> ''
    on conflict (job_id, title) do update
      set instruction = coalesce(import_job_sections.instruction, excluded.instruction);
  end if;

  if v_count > 0 then
    insert into import_job_sections (job_id, seq, title, first_page)
    select p_job_id,
           coalesce((select max(s.seq) from import_job_sections s where s.job_id = p_job_id), 0)
             + row_number() over (order by t.x ->> 'section_title'),
           t.x ->> 'section_title',
           p_page_no
    from (
      select distinct x from jsonb_array_elements(p_items) x
      where coalesce(x ->> 'section_title', '') <> ''
    ) t(x)
    where not exists (
      select 1 from import_job_sections s
      where s.job_id = p_job_id and s.title = t.x ->> 'section_title')
    on conflict (job_id, title) do nothing;
  end if;

  if v_count > 0 then
    insert into import_job_items (
      job_id, page_no, seq, qno, qtype, difficulty, content, flags, confidence, source_quote, content_hash,
      section_id, section_title, score, score_mode)
    select
      p_job_id,
      p_page_no,
      (t.ord - 1),
      nullif(t.x ->> 'qno', ''),
      t.x ->> 'qtype',
      coalesce((t.x ->> 'difficulty')::smallint, 2),
      coalesce(t.x -> 'content', '{}'::jsonb),
      coalesce((select array_agg(e) from jsonb_array_elements_text(coalesce(t.x -> 'flags', '[]'::jsonb)) e), '{}'::text[]),
      (t.x ->> 'confidence')::real,
      t.x ->> 'source_quote',
      md5(coalesce(public.v_blocks_text(t.x -> 'content' -> 'stem'), '')
          || '|' || coalesce(t.x -> 'content' ->> 'answer', '')),
      (select s.id from import_job_sections s
       where s.job_id = p_job_id and s.title = nullif(t.x ->> 'section_title', '')),
      nullif(t.x ->> 'section_title', ''),
      nullif(t.x ->> 'score', '')::numeric,
      nullif(t.x ->> 'score_mode', '')
    from jsonb_array_elements(p_items) with ordinality as t(x, ord);
  end if;

  if p_paper is not null and p_paper <> '{}'::jsonb then
    update import_jobs j
    set paper_meta = j.paper_meta || coalesce(
      (select jsonb_object_agg(kv.key, kv.value)
       from jsonb_each(p_paper) kv
       where not (j.paper_meta ? kv.key)), '{}'::jsonb)
    where j.id = p_job_id;
  end if;

  update import_job_pages
  set status = case
        when p_status = 'failed' and p_retryable and v_page.attempts < 3 then 'pending'
        else p_status
      end,
      mode = coalesce(nullif(p_mode, ''), mode),
      error = p_error,
      usage = coalesce(p_usage, '{}'::jsonb),
      raw_text = left(p_raw, 40000),
      lease_token = null,
      lease_expires_at = null
  where id = v_page.id;

  perform public.import_refresh_job(p_job_id);

  select jsonb_build_object(
           'page', jsonb_build_object(
             'page_no', pg.page_no, 'status', pg.status,
             'attempts', pg.attempts, 'error', pg.error),
           'job', jsonb_build_object(
             'status', j.status, 'total_pages', j.total_pages, 'done_pages', j.done_pages,
             'failed_pages', j.failed_pages, 'item_count', j.item_count,
             'kept_count', j.kept_count, 'imported_count', j.imported_count)
         )
    into v_result
  from import_job_pages pg, import_jobs j
  where pg.job_id = p_job_id and pg.page_no = p_page_no and j.id = p_job_id;

  return v_result;
end;
$$;

notify pgrst, 'reload schema';
