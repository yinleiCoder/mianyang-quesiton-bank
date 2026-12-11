// AI 选题的提示词与候选截断。
// 模型只能在硬过滤后的候选池里选；候选超 400 时保留本地方案选中题 + 分层样本。
import { asArray, num, sectionKey, textOf } from "@/lib/paper-ai-select-shared"

// 推理模型会逐题“想”候选；候选太多会把 max_tokens 花在 reasoning_content 上。
// 240 道足够覆盖一张 18~36 题的卷子，同时给最终 JSON 留出输出预算。
export const MAX_AI_CANDIDATES = 240

const SYSTEM_PROMPT = `你是中职组卷选题助手。教师已经给出组卷条件；候选题目已按范围/关键词/知识点硬过滤。你的任务：在每个大题内，按条件挑选恰好 count 道题。

硬边界：
- 只能从 candidates 里选 id；不能编造、不能选候选外的题；
- 同一 id 只能出现在一个大题里；
- 每个大题只能选 qtype 与 section.qtype / section.qtypes 匹配的候选；
- 每个大题尽量选满 count 道；候选不足时选尽可能多，并在 caveats 说明；
- 优先贴近 teacher_condition 的语义、覆盖 requested_tags；难度配比参考 difficulty_mix；uses_90d > 0 的题降权，但不要完全排除；
- 不要输出答案、解析或学生数据。

只输出一个 json 对象，不要任何解释文字、不要 Markdown 代码块。对象结构：
{
  "sections": [
    { "key": "s0", "question_ids": ["..."], "reason": "一句话说明这一段怎么选" }
  ],
  "summary": "整体选题思路",
  "caveats": "候选不足或条件不明确时说明"
}`

/** 候选超限时：保留本地方案选中题 + 按题型轮转的样本，避免把整库塞进请求。 */
export function capCandidates(candidates, { max = MAX_AI_CANDIDATES, keepIds = [] } = {}) {
  const list = []
  const seen = new Set()
  for (const candidate of asArray(candidates)) {
    const id = textOf(candidate?.question_id)
    if (!id || seen.has(id)) continue
    seen.add(id)
    list.push(candidate)
  }
  const cap = Math.max(1, num(max, MAX_AI_CANDIDATES))
  if (list.length <= cap) return list

  const keep = new Set(asArray(keepIds).map((id) => textOf(id)))
  const picked = []
  const pickedIds = new Set()
  for (const candidate of list) {
    if (!keep.has(candidate.question_id)) continue
    if (picked.length >= cap) break
    picked.push(candidate)
    pickedIds.add(candidate.question_id)
  }

  const groups = new Map()
  for (const candidate of list) {
    if (pickedIds.has(candidate.question_id)) continue
    const qtype = textOf(candidate.qtype) || "unknown"
    if (!groups.has(qtype)) groups.set(qtype, [])
    groups.get(qtype).push(candidate)
  }
  for (const group of groups.values()) {
    group.sort(
      (a, b) =>
        num(b.attempts, 0) - num(a.attempts, 0) ||
        textOf(a.question_id).localeCompare(textOf(b.question_id))
    )
  }

  const queues = [...groups.values()]
  let cursor = 0
  while (picked.length < cap && queues.some((queue) => queue.length > 0)) {
    const queue = queues[cursor % queues.length]
    cursor += 1
    const next = queue.shift()
    if (!next || pickedIds.has(next.question_id)) continue
    picked.push(next)
    pickedIds.add(next.question_id)
  }
  return picked
}

/** 组 messages：system 稳定，动态上下文全部放 user。 */
export function buildPaperSelectMessages({
  condition = "",
  spec = {},
  candidates = [],
  keepIds = [],
} = {}) {
  const pool = capCandidates(candidates, { max: MAX_AI_CANDIDATES, keepIds })
  const tagNames = new Map()
  for (const candidate of pool) {
    const ids = asArray(candidate?.tag_ids)
    const names = asArray(candidate?.tag_names)
    for (let i = 0; i < ids.length; i += 1) {
      const id = textOf(ids[i])
      if (id && !tagNames.has(id)) tagNames.set(id, textOf(names[i]) || id)
    }
  }

  const payload = {
    teacher_condition: textOf(condition) || null,
    target_score: spec?.target_score ?? null,
    exclude_recent_days: num(spec?.exclude_recent_days, 0),
    keywords: asArray(spec?.keywords).map(textOf).filter(Boolean),
    requested_tags: asArray(spec?.requested_tag_ids)
      .map((id) => tagNames.get(textOf(id)))
      .filter(Boolean),
    sections: asArray(spec?.sections).map((section, index) => ({
      key: sectionKey(section, index),
      title: textOf(section?.title),
      qtype: section?.qtype ?? null,
      qtypes: section?.qtypes ?? null,
      count: num(section?.count, 0),
      score_mode: section?.score_mode ?? "per_item",
      score_each: num(section?.score_each, 0),
      difficulty_mix: section?.difficulty_mix ?? null,
      max_per_tag: section?.max_per_tag ?? null,
    })),
    candidates: pool.map((candidate) => ({
      id: candidate.question_id,
      qtype: candidate.qtype,
      difficulty: candidate.difficulty,
      stem: textOf(candidate.stem_text).slice(0, 120),
      tags: asArray(candidate.tag_names).map(textOf).filter(Boolean).slice(0, 6),
      node: textOf(candidate.node_name),
      attempts: num(candidate.attempts, 0),
      uses_90d: num(candidate.uses_90d, 0),
    })),
  }

  return [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: `请按下面的条件挑选题目，只输出 json 对象：\n${JSON.stringify(payload, null, 2)}`,
    },
  ]
}
