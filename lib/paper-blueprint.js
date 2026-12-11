// 试卷蓝图（只读细目表）的聚合纯函数。
//
// 输入是 0171 paper_blueprint 的返回：题项元数据 + 标签，不含 content/答案。
// 这里只做展示口径：题型/难度/知识点计数与分值、知识点 × 难度矩阵、未标提醒。
// 同一道题挂多个标签时，每个标签各计一次；没有标签的题进 untagged。
import { qtypeLabel } from "@/lib/question-model"
import { round2 } from "@/lib/paper-units"

const DIFFICULTY_LABELS = { 1: "易", 2: "中", 3: "难" }
const DIFFICULTIES = [1, 2, 3]

function asArray(value) {
  return Array.isArray(value) ? value : []
}

function validDifficulty(value) {
  const n = Number(value)
  return DIFFICULTIES.includes(n) ? n : 2
}

/** 把一份 paper_blueprint 返回聚合成页面直接可用的结构。 */
export function buildPaperBlueprint(data) {
  const items = asArray(data?.items)
  const totalScore = round2(items.reduce((sum, item) => sum + (Number(item?.score) || 0), 0))
  const targetScore =
    data?.target_score == null || data.target_score === "" ? null : Number(data.target_score)

  const qtypeMap = new Map()
  const difficultyMap = new Map(DIFFICULTIES.map((d) => [d, { difficulty: d, label: DIFFICULTY_LABELS[d], count: 0, score: 0 }]))
  const tagMap = new Map()
  let untagged = 0

  for (const item of items) {
    const score = Number(item?.score) || 0
    const difficulty = validDifficulty(item?.difficulty)
    const qtype = String(item?.qtype ?? "").trim() || "unknown"

    const qtypeRow = qtypeMap.get(qtype) ?? {
      qtype,
      label: qtype === "unknown" ? "未知题型" : qtypeLabel(qtype),
      count: 0,
      score: 0,
    }
    qtypeRow.count += 1
    qtypeRow.score = round2(qtypeRow.score + score)
    qtypeMap.set(qtype, qtypeRow)

    const diffRow = difficultyMap.get(difficulty)
    diffRow.count += 1
    diffRow.score = round2(diffRow.score + score)

    const tagIds = asArray(item?.tag_ids)
    const tagNames = asArray(item?.tag_names)
    if (tagIds.length === 0) {
      untagged += 1
      continue
    }
    for (let i = 0; i < tagIds.length; i += 1) {
      const tagId = String(tagIds[i] ?? "").trim()
      if (!tagId) continue
      const tagName = String(tagNames[i] ?? "").trim() || tagId
      const row = tagMap.get(tagId) ?? {
        tag_id: tagId,
        tag_name: tagName,
        count: 0,
        score: 0,
        by_difficulty: { 1: 0, 2: 0, 3: 0 },
      }
      row.count += 1
      row.score = round2(row.score + score)
      row.by_difficulty[difficulty] += 1
      tagMap.set(tagId, row)
    }
  }

  return {
    itemCount: items.length,
    totalScore,
    targetScore,
    scoreGap: targetScore == null ? null : round2(totalScore - targetScore),
    byQtype: [...qtypeMap.values()].sort((a, b) => b.count - a.count || a.qtype.localeCompare(b.qtype)),
    byDifficulty: DIFFICULTIES.map((d) => difficultyMap.get(d)),
    byTag: [...tagMap.values()].sort(
      (a, b) => b.count - a.count || a.tag_name.localeCompare(b.tag_name, "zh-Hans-CN")
    ),
    untagged,
  }
}
