// 智能组卷的「AI 精选」：校验模型返回并补齐缺额。
//
// 边界：
//   · 候选池已经由 paper_ai_candidates 按范围/关键词/知识点硬过滤；模型只能从这里选；
//   · 模型不写库、不碰答案；只返回 question_ids 与一句理由；
//   · 未知 ID/重复/跨题型/超量一律剔除；缺额用本地优化方案补位；
//   · 提示词与候选截断在 lib/paper-ai-select-prompt.js；这里只做校验与补位。
import { asArray, num, sectionKey, sectionQtypes, textOf } from "@/lib/paper-ai-select-shared"

export {
  MAX_AI_CANDIDATES,
  buildPaperSelectMessages,
  capCandidates,
} from "@/lib/paper-ai-select-prompt"

/** 校验模型返回；未知 ID/重复/跨题型/超量都剔除，缺额交给调用方补位。 */
export function validatePaperSelection(value, { spec = {}, candidates = [] } = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, reason: "返回的不是对象", warnings: [] }
  }
  const rawSections = asArray(value.sections)
  if (rawSections.length === 0) {
    return { ok: false, reason: "没有返回 sections", warnings: [] }
  }

  const byId = new Map(asArray(candidates).map((c) => [textOf(c?.question_id), c]))
  const byKey = new Map()
  for (const section of rawSections) {
    const key = textOf(section?.key)
    if (key) byKey.set(key, section)
  }

  const used = new Set()
  const warnings = []
  let valid = 0
  const sections = asArray(spec?.sections).map((section, index) => {
    const key = sectionKey(section, index)
    const raw = byKey.get(key) ?? rawSections[index] ?? null
    const expected = num(section?.count, 0)
    const qtypes = sectionQtypes(section)
    const picked = []
    for (const rawId of asArray(raw?.question_ids)) {
      const id = textOf(rawId)
      if (!id) continue
      const candidate = byId.get(id)
      if (!candidate) {
        warnings.push(`第 ${index + 1} 大题有题目不在候选池，已忽略`)
        continue
      }
      if (used.has(id)) {
        warnings.push(`第 ${index + 1} 大题有重复题目，已忽略`)
        continue
      }
      if (qtypes && !qtypes.includes(candidate.qtype)) {
        warnings.push(`第 ${index + 1} 大题有题型不匹配的题，已忽略`)
        continue
      }
      if (picked.length >= expected) {
        warnings.push(`第 ${index + 1} 大题超出题量，已截断`)
        continue
      }
      picked.push(id)
      used.add(id)
      valid += 1
    }
    if (picked.length < expected) {
      warnings.push(`第 ${index + 1} 大题缺 ${expected - picked.length} 道，已由本地优化补位`)
    }
    return {
      key,
      question_ids: picked,
      reason: textOf(raw?.reason),
    }
  })

  if (valid === 0) {
    return { ok: false, reason: "模型没有选出任何可用题目", warnings }
  }

  return {
    ok: true,
    selection: {
      sections,
      summary: textOf(value.summary),
      caveats: textOf(value.caveats),
    },
    warnings,
  }
}

/** 缺额用本地优化方案的题补齐；标记 ai+local。 */
export function fillSelectionFromPlan(selection, localPlan, spec = {}) {
  const aiSections = asArray(selection?.sections)
  const localSections = asArray(localPlan?.sections)
  const used = new Set(aiSections.flatMap((section) => asArray(section?.question_ids)))
  let filled = 0

  const sections = asArray(spec?.sections).map((section, index) => {
    const key = sectionKey(section, index)
    const ai = aiSections.find((item) => item?.key === key) ?? aiSections[index] ?? null
    const expected = num(section?.count, 0)
    const picked = asArray(ai?.question_ids).map(textOf).filter(Boolean)
    if (picked.length < expected) {
      const local = localSections.find((item) => item?.key === key) ?? localSections[index] ?? null
      for (const item of asArray(local?.items)) {
        if (picked.length >= expected) break
        const id = textOf(item?.question_id)
        if (!id || used.has(id)) continue
        picked.push(id)
        used.add(id)
        filled += 1
      }
    }
    return {
      key,
      question_ids: picked,
      reason: textOf(ai?.reason),
    }
  })

  return {
    selection: {
      sections,
      summary: textOf(selection?.summary),
      caveats: textOf(selection?.caveats),
    },
    filled,
    source: filled > 0 ? "ai+local" : "ai",
  }
}
