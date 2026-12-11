// 班级错题一键成卷的纯函数断言。不连库、不调模型。
// 运行：npm run test:review-paper
import assert from "node:assert/strict"
import {
  buildReviewPaperArgs,
  defaultReviewTitle,
  friendlyReviewPaperError,
  pickReviewCandidates,
  reviewDisabledReason,
  reviewSelectionSummary,
} from "@/lib/review-paper"

let passed = 0
function ok(name, fn) {
  fn()
  passed += 1
  console.log("✓", name)
}

ok("候选过滤：不可用/无 id/重复/截断", () => {
  const rows = [
    { question_id: "q1", available: true },
    { question_id: "q1", available: true },
    { question_id: "q2", available: false },
    { question_id: "", available: true },
    { question_id: "q3", available: true },
  ]
  const result = pickReviewCandidates(rows, { max: 2 })
  assert.deepEqual(result.candidates.map((q) => q.question_id), ["q1", "q3"])
  assert.equal(result.unavailable, 2)
  assert.equal(result.duplicates, 1)
})

ok("默认标题：北京日期/字符串/超长截断", () => {
  assert.equal(
    defaultReviewTitle("计算机2班", new Date("2026-12-10T16:30:00Z")),
    "计算机2班 错题复习卷 2026-12-11"
  )
  assert.equal(defaultReviewTitle("计算机2班", "2026-12-11"), "计算机2班 错题复习卷 2026-12-11")
  assert.equal(defaultReviewTitle("", "2026-12-11"), "班级 错题复习卷 2026-12-11")
  const long = defaultReviewTitle("很长的班级名".repeat(30), "2026-12-11")
  assert.equal(long.length, 120)
})

ok("选中合计：按候选去重并保留两位", () => {
  const candidates = [{ question_id: "q1" }, { question_id: "q2" }, { question_id: "q3" }]
  assert.deepEqual(reviewSelectionSummary(candidates, ["q1", "q2", "q1"], 3), {
    count: 2,
    total: 6,
  })
  assert.deepEqual(reviewSelectionSummary(candidates, ["q1"], 2.5), { count: 1, total: 2.5 })
  assert.deepEqual(reviewSelectionSummary(candidates, new Set(["q1", "q3"]), 3), {
    count: 2,
    total: 6,
  })
  assert.deepEqual(reviewSelectionSummary(candidates, [], 3), { count: 0, total: 0 })
})

ok("RPC 参数：去重、trim、缺省与相似题开关", () => {
  const args = buildReviewPaperArgs({
    classId: "c1",
    selectedIds: ["q1", "q1", " q2 ", ""],
    title: "  错题卷  ",
    durationMinutes: 45,
    scoreEach: 4,
    includeSimilar: true,
  })
  assert.equal(args.p_class_id, "c1")
  assert.deepEqual(args.p_question_ids, ["q1", "q2"])
  assert.deepEqual(args.p_meta, {
    title: "错题卷",
    duration_minutes: 45,
    score_each: 4,
    include_similar: true,
  })
  const defaults = buildReviewPaperArgs({ classId: "c1", selectedIds: [], title: "" })
  assert.equal(defaults.p_meta.duration_minutes, 30)
  assert.equal(defaults.p_meta.score_each, 3)
  assert.equal(defaults.p_meta.include_similar, false)
})

ok("禁用原因：非教师/无专业/候选不足/可点", () => {
  assert.match(
    reviewDisabledReason({ canCreatePaper: false, hasMajorNode: true, candidateCount: 5 }),
    /教师身份/
  )
  assert.match(
    reviewDisabledReason({ canCreatePaper: true, hasMajorNode: false, candidateCount: 5 }),
    /专业节点/
  )
  assert.match(
    reviewDisabledReason({ canCreatePaper: true, hasMajorNode: true, candidateCount: 2, days: 30 }),
    /近 90 天/
  )
  assert.match(
    reviewDisabledReason({ canCreatePaper: true, hasMajorNode: true, candidateCount: 0, days: 90 }),
    /只有 0 道/
  )
  assert.equal(
    reviewDisabledReason({ canCreatePaper: true, hasMajorNode: true, candidateCount: 3 }),
    null
  )
})

ok("错误文案：权限/迁移/普通 message", () => {
  assert.match(friendlyReviewPaperError({ code: "42501" }), /教师身份/)
  assert.match(friendlyReviewPaperError({ code: "PGRST202" }), /0170/)
  assert.match(friendlyReviewPaperError({ code: "42883" }), /0170/)
  assert.equal(friendlyReviewPaperError({ message: "班级不存在" }), "班级不存在")
  assert.equal(friendlyReviewPaperError(null), "组卷失败，请稍后重试")
})

console.log(`\n${passed} groups passed`)
