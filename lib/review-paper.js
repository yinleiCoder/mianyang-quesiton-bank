// 班级错题一键成卷的纯函数（客户端 / 测试共用）。
//
// 真正的写入在 RPC create_review_paper_from_questions 里：它在一个事务内建卷、
// 填题、（可选）附同类题。这里只负责候选筛选、标题、合计、RPC 参数与错误文案，
// 不碰 Supabase、不 import 任何 next/*。
import { round2 } from "@/lib/paper-units"

/** 从 0079 的 high_error_questions 中筛出可用候选。保序、去重、截断。 */
export function pickReviewCandidates(questions, { max = 20 } = {}) {
  const list = Array.isArray(questions) ? questions : []
  const seen = new Set()
  const candidates = []
  let unavailable = 0
  let duplicates = 0
  const cap = Math.max(1, Number(max) || 20)

  for (const question of list) {
    const id = String(question?.question_id ?? "").trim()
    if (!id || question?.available !== true) {
      unavailable += 1
      continue
    }
    if (seen.has(id)) {
      duplicates += 1
      continue
    }
    seen.add(id)
    candidates.push(question)
    if (candidates.length >= cap) break
  }

  return { candidates, unavailable, duplicates }
}

/** 默认标题：班级名 + 错题复习卷 + 北京时间日期；截到 120 字。 */
export function defaultReviewTitle(className, date = new Date()) {
  const day = dayText(date)
  const base = String(className ?? "").trim() || "班级"
  return `${base} 错题复习卷${day ? ` ${day}` : ""}`.slice(0, 120)
}

function dayText(date) {
  if (typeof date === "string") {
    const s = date.trim()
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  }
  const d = date instanceof Date ? date : new Date(date)
  if (Number.isNaN(d.getTime())) return ""
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d)
  const pick = (type) => parts.find((p) => p.type === type)?.value ?? ""
  return `${pick("year")}-${pick("month")}-${pick("day")}`
}

/** 选中题的合计：count = 选中的候选数；total = count × 每题分值。 */
export function reviewSelectionSummary(candidates, selectedIds, scoreEach) {
  const ids = selectedIds instanceof Set
    ? [...selectedIds]
    : Array.isArray(selectedIds)
      ? selectedIds
      : []
  const selected = new Set(ids.map((id) => String(id)))
  const count = (Array.isArray(candidates) ? candidates : []).filter((q) =>
    selected.has(String(q?.question_id ?? ""))
  ).length
  const each = Number(scoreEach)
  return {
    count,
    total: round2(count * (Number.isFinite(each) ? each : 0)),
  }
}

/** 组装 create_review_paper_from_questions 的参数。 */
export function buildReviewPaperArgs({
  classId,
  selectedIds,
  title,
  durationMinutes = 30,
  scoreEach = 3,
  includeSimilar = false,
} = {}) {
  const ids = [...new Set(
    (Array.isArray(selectedIds) ? selectedIds : [])
      .map((id) => String(id ?? "").trim())
      .filter(Boolean)
  )]
  return {
    p_class_id: classId,
    p_question_ids: ids,
    p_meta: {
      title: String(title ?? "").trim(),
      duration_minutes: Number(durationMinutes) || 30,
      score_each: Number(scoreEach) || 3,
      include_similar: Boolean(includeSimilar),
    },
  }
}

/** 按钮禁用原因；null = 可以生成。 */
export function reviewDisabledReason({
  canCreatePaper,
  hasMajorNode,
  candidateCount,
  days = 30,
} = {}) {
  if (!canCreatePaper) {
    return "一键成卷需要审核通过的教师身份；学校管理员请在「组卷库 → 新建试卷」手动组卷"
  }
  if (!hasMajorNode) return "这个班级还没有绑定专业节点，无法自动组卷"
  if ((Number(candidateCount) || 0) < 3) {
    const more = Number(days) < 90 ? "，可以把时间窗扩大到近 90 天" : ""
    return `近 ${Number(days) || 30} 天可用高危题只有 ${Number(candidateCount) || 0} 道，至少需要 3 道${more}`
  }
  return null
}

/** Supabase error → 教师能看懂的一句话。 */
export function friendlyReviewPaperError(error) {
  if (!error) return "组卷失败，请稍后重试"
  const code = String(error.code ?? "")
  if (code === "42501") {
    return "没有权限：一键成卷需要审核通过的教师身份，且你能查看这个班级；学校管理员请在组卷库手动组卷。"
  }
  if (code === "PGRST202" || code === "42883") {
    return "一键成卷功能尚未部署（缺少 0170 迁移），请联系管理员。"
  }
  return String(error.message ?? "").trim() || "组卷失败，请稍后重试"
}
