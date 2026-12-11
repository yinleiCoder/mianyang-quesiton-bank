// 试卷蓝图聚合的纯函数断言。不连库。
// 运行：npm run test:blueprint
import assert from "node:assert/strict"
import { buildPaperBlueprint } from "@/lib/paper-blueprint"

let passed = 0
function ok(name, fn) {
  fn()
  passed += 1
  console.log("✓", name)
}

const data = {
  version_id: "v1",
  title: "期末卷",
  total_score: 12,
  target_score: 10,
  items: [
    {
      item_id: "i1",
      qtype: "single_choice",
      difficulty: 1,
      score: 3,
      tag_ids: ["t1", "t2"],
      tag_names: ["SQL 查询", "数据库基础"],
    },
    {
      item_id: "i2",
      qtype: "fill_blank",
      difficulty: 3,
      score: 6,
      tag_ids: ["t1"],
      tag_names: ["SQL 查询"],
    },
    { item_id: "i3", qtype: "single_choice", difficulty: 2, score: 3, tag_ids: [], tag_names: [] },
  ],
}

ok("总题数/总分/目标分/差值", () => {
  const b = buildPaperBlueprint(data)
  assert.equal(b.itemCount, 3)
  assert.equal(b.totalScore, 12)
  assert.equal(b.targetScore, 10)
  assert.equal(b.scoreGap, 2)
})

ok("题型分布", () => {
  const b = buildPaperBlueprint(data)
  const single = b.byQtype.find((row) => row.qtype === "single_choice")
  const fill = b.byQtype.find((row) => row.qtype === "fill_blank")
  assert.equal(single.count, 2)
  assert.equal(single.score, 6)
  assert.equal(fill.count, 1)
  assert.equal(fill.score, 6)
  assert.ok(single.label)
})

ok("难度分布固定为易/中/难三档", () => {
  const b = buildPaperBlueprint(data)
  assert.deepEqual(
    b.byDifficulty.map((row) => [row.difficulty, row.count, row.score]),
    [
      [1, 1, 3],
      [2, 1, 3],
      [3, 1, 6],
    ]
  )
})

ok("知识点 × 难度矩阵：多标签各计一次", () => {
  const b = buildPaperBlueprint(data)
  const sql = b.byTag.find((row) => row.tag_id === "t1")
  const db = b.byTag.find((row) => row.tag_id === "t2")
  assert.equal(sql.count, 2)
  assert.equal(sql.score, 9)
  assert.deepEqual(sql.by_difficulty, { 1: 1, 2: 0, 3: 1 })
  assert.equal(db.count, 1)
  assert.equal(db.score, 3)
  assert.deepEqual(db.by_difficulty, { 1: 1, 2: 0, 3: 0 })
  assert.equal(b.byTag[0].tag_id, "t1")
})

ok("未标知识点的题", () => {
  const b = buildPaperBlueprint(data)
  assert.equal(b.untagged, 1)
})

ok("空数据不抛错", () => {
  const b = buildPaperBlueprint(null)
  assert.equal(b.itemCount, 0)
  assert.equal(b.totalScore, 0)
  assert.equal(b.targetScore, null)
  assert.equal(b.scoreGap, null)
  assert.equal(b.untagged, 0)
  assert.equal(b.byTag.length, 0)
  assert.equal(b.byDifficulty.length, 3)
})

ok("目标分未设置时差值为 null", () => {
  const b = buildPaperBlueprint({ ...data, target_score: null })
  assert.equal(b.targetScore, null)
  assert.equal(b.scoreGap, null)
})

console.log(`\n${passed} groups passed`)
