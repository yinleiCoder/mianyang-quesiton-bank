// 生成「省赛脱敏还原」SQL。
//
// 用法（在仓库根目录）：
//   node scripts/competition/restore-journal.mjs \
//     --key <口令文件> [--force] <journal-*.pgp.b64> ...
//
// 脚本不连接数据库、不把口令写进日志；产出的 SQL 含口令与密文，请直接在
// Supabase SQL Editor 执行，执行完删除该 SQL 文件。
// 默认只还原「当前值仍等于脱敏值」的单元格；比赛期间被改过的单元格列为冲突，
// 确认后再加 --force 生成一份强制还原的 SQL。

import fs from "node:fs"
import path from "node:path"

function fail(msg) {
  console.error(`错误：${msg}`)
  process.exit(1)
}

const argv = process.argv.slice(2)
let keyPath = process.env.JOURNAL_PASSPHRASE_FILE || ""
let outPath = ""
let force = false
const journals = []
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (a === "--key") keyPath = argv[++i] || ""
  else if (a === "--out") outPath = argv[++i] || ""
  else if (a === "--force") force = true
  else if (a.startsWith("--")) fail(`未知参数 ${a}`)
  else journals.push(a)
}
if (!keyPath) fail("缺少 --key <口令文件> 或 JOURNAL_PASSPHRASE_FILE")
if (!journals.length) fail("至少要给一个 journal-*.pgp.b64 文件")

const passphrase = fs.readFileSync(keyPath, "utf8").replace(/[\r\n]+/g, "")
if (!passphrase) fail("口令文件为空")
const blobs = journals.map((file) => {
  const raw = fs.readFileSync(file, "utf8").replace(/\s+/g, "")
  if (!raw) fail(`还原包为空：${file}`)
  return { file: path.basename(file), raw }
})

// 这些触发器在脱敏时被临时关掉过；还原同样临时关掉，避免守卫/自动改时间戳。
const triggers = [
  ["profiles", "trg_profiles_touch"],
  ["profiles", "trg_guard_profile_class"],
  ["cities", "trg_cities_touch"],
  ["schools", "trg_schools_touch"],
  ["classes", "trg_classes_touch"],
  ["classes", "trg_classes_validate"],
  ["question_versions", "trg_versions_guard"],
  ["paper_versions", "trg_paper_versions_guard"],
  ["paper_versions", "trg_paper_versions_touch"],
  ["paper_sections", "trg_paper_sections_guard"],
  ["paper_items", "trg_paper_items_guard"],
  ["paper_items", "trg_paper_items_fill_pos"],
  ["paper_items", "trg_paper_items_total"],
  ["paper_assignments", "trg_paper_assignments_touch"],
  ["approvals", "trg_approvals_guard"],
  ["paper_approvals", "trg_paper_approvals_guard"],
  ["import_jobs", "trg_import_jobs_touch"],
  ["import_job_items", "trg_import_job_items_touch"],
  ["import_job_pages", "trg_import_job_pages_touch"],
  ["feedback", "trg_feedback_touch"],
  ["class_ai_lesson_plans", "trg_class_ai_lesson_plans_touch"],
  ["class_ai_reports", "trg_class_ai_reports_touch"],
  ["review_materials", "trg_review_materials_touch"],
]

const sqlQuote = (s) => `'${String(s).replace(/'/g, "''")}'`

const inserts = blobs
  .map(
    (b, i) => `-- ${b.file}
insert into _restore_conv(tbl, pk, col, before, after)
select x->>'t', x->>'pk', x->>'c', x->'b', x->'a'
from jsonb_array_elements(
  extensions.pgp_sym_decrypt(decode(${sqlQuote(b.raw)}, 'base64'), ${sqlQuote(passphrase)})
) x
where x->>'t' <> 'user_devices'
  and not (x->>'t' = 'profiles' and x->>'c' in ('email', 'phone', 'avatar_url', 'background_url'));`
  )
  .join("\n")

const conflictBlock = force
  ? ""
  : `    -- 姓名当前可能是随机数字或角色名（教研组长/市级专家），不与脱敏时的 after 比对，直接恢复原名。
    if not (rec.tbl = 'profiles' and rec.col = 'name') and cur is distinct from rec.after->'v' then
      insert into _restore_report values (rec.tbl, rec.pk, rec.col, 'conflict');
      continue;
    end if;
`

const sql = `-- 省赛数据还原脚本（由 restore-journal.mjs 生成）
-- 执行完请立刻删除本文件；不要提交到仓库或上传到网盘。
begin;

-- 脱敏期间装的设备名触发器会挡住还原，先拆掉。
drop trigger if exists trg_comp_device_name on public.user_devices;
drop function if exists public.comp_scrub_device_name();

create temp table _restore_conv(tbl text, pk text, col text, before jsonb, after jsonb);
${inserts}

create temp table _restore_report(tbl text, pk text, col text, state text);

${triggers.map(([t, trg]) => `alter table public.${t} disable trigger ${trg};`).join("\n")}

do $restore$
declare
  rec record;
  pkcol text;
  v_type text;
  cur jsonb;
  val text;
begin
  for rec in select * from _restore_conv order by tbl, pk, col loop
    pkcol := case rec.tbl when 'profiles' then 'user_id' when 'user_devices' then 'session_id' else 'id' end;
    select data_type into v_type from information_schema.columns
      where table_schema = 'public' and table_name = rec.tbl and column_name = rec.col;
    if v_type is null then
      insert into _restore_report values (rec.tbl, rec.pk, rec.col, 'missing-column');
      continue;
    end if;

    execute format('select coalesce(to_jsonb(t.%I), ''null''::jsonb) from public.%I t where t.%I::text = $1', rec.col, rec.tbl, pkcol)
      into cur using rec.pk;
    if not found then
      insert into _restore_report values (rec.tbl, rec.pk, rec.col, 'missing-row');
      continue;
    end if;

${conflictBlock}    if rec.before->'v' = 'null'::jsonb then
      val := 'null';
    elsif v_type = 'jsonb' then
      val := quote_literal((rec.before->'v')::text) || '::jsonb';
    elsif v_type in ('text', 'character varying') then
      val := quote_literal(rec.before->>'v');
    else
      raise exception '未支持的列类型 %.%: %', rec.tbl, rec.col, v_type;
    end if;

    execute format('update public.%I set %I = %s where %I::text = $1', rec.tbl, rec.col, val, pkcol)
      using rec.pk;
    insert into _restore_report values (rec.tbl, rec.pk, rec.col, 'restored');
  end loop;
end $restore$;

${triggers.map(([t, trg]) => `alter table public.${t} enable trigger ${trg};`).join("\n")}

commit;

select state, count(*) as cells from _restore_report group by state order by state;
select tbl, pk, col from _restore_report where state <> 'restored' order by tbl, pk, col;
`

if (outPath) {
  fs.writeFileSync(outPath, sql, "utf8")
  console.error(`已生成 ${outPath}（含口令，执行后请删除）`)
} else {
  process.stdout.write(sql)
}
