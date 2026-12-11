// 智能组卷「AI 精选」的纯函数断言。不连库、不调模型。
// 运行：npm run test:paper-ai-select
import assert from "node:assert/strict"
import {
  buildPaperSelectMessages,
  capCandidates,
  fillSelectionFromPlan,
  validatePaperSelection,
} from "@/lib/paper-ai-select"
import { buildPlanFromSelection, optimizePaperPlan } from "@/lib/paper-optimizer"
import { selectPaperWithAI } from "@/lib/paper-ai-select-client"

let passed = 0
function ok(name, fn) {
  fn()
  passed += 1
  console.log("✓", name)
}
async function okAsync(name, fn) {
  await fn()
  passed += 1
  console.log("✓", name)
}

function candidate(id, qtype, difficulty, tagIds, tagNames, attempts) {
  return {
    question_id: id,
    version_id: `v_${id}`,
    qtype,
    difficulty,
    tag_ids: tagIds,
    tag_names: tagNames,
    attempts,
    correct: Math.floor(attempts * 0.6),
    uses_90d: 0,
    node_id: "n1",
    node_name: "数据库",
    stem_text: `${id} 的题干 SQL`,
    blank_count: qtype === "fill_blank" ? 2 : 0,
    subs: [],
  }
}

const candidates = [
  candidate("q1", "single_choice", 1, ["t1"], ["SQL"], 20),
  candidate("q2", "single_choice", 2, ["t2"], ["Access"], 18),
  candidate("q3", "single_choice", 3, ["t1"], ["SQL"], 12),
  candidate("q4", "single_choice", 2, [], [], 9),
  candidate("q5", "fill_blank", 1, ["t1"], ["SQL"], 15),
  candidate("q6", "fill_blank", 2, ["t2"], ["Access"], 8),
]

const spec = {
  node_id: "n1",
  exclude_recent_days: 90,
  target_score: null,
  keywords: [],
  requested_tag_ids: ["t1"],
  sections: [
    {
      key: "s0",
      title: "单项选择题",
      qtype: "single_choice",
      count: 2,
      score_mode: "per_item",
      score_each: 3,
      difficulty_mix: { 1: 0.5, 2: 0.5, 3: 0 },
    },
  ],
}

const localPlan = optimizePaperPlan(spec, candidates, { seed: 1, iterations: 50 })
assert.equal(localPlan.feasible, true)

ok("提示词包含条件/大题/候选，且只给截断题干", () => {
  const messages = buildPaperSelectMessages({ condition: "SQL 查询", spec, candidates })
  assert.equal(messages.length, 2)
  assert.equal(messages[0].role, "system")
  const payload = JSON.parse(messages[1].content.slice(messages[1].content.indexOf("\n") + 1))
  assert.equal(payload.teacher_condition, "SQL 查询")
  assert.equal(payload.sections.length, 1)
  assert.equal(payload.sections[0].key, "s0")
  assert.equal(payload.sections[0].count, 2)
  assert.equal(payload.candidates.length, 6)
  assert.ok(payload.requested_tags.includes("SQL"))
  assert.ok(payload.candidates.every((row) => !("answer" in row) && !("content" in row)))
})

ok("候选超限：保留 keepIds + 分层轮转，结果唯一", () => {
  const many = Array.from({ length: 500 }, (_, i) =>
    candidate(`x${i}`, i % 2 === 0 ? "single_choice" : "fill_blank", (i % 3) + 1, [], [], i)
  )
  const capped = capCandidates(many, { max: 400, keepIds: ["x1", "x2"] })
  assert.equal(capped.length, 400)
  assert.ok(capped.some((row) => row.question_id === "x1"))
  assert.ok(capped.some((row) => row.question_id === "x2"))
  assert.equal(new Set(capped.map((row) => row.question_id)).size, 400)
})

ok("校验：合法选择", () => {
  const result = validatePaperSelection(
    {
      sections: [{ key: "s0", question_ids: ["q1", "q2"], reason: "覆盖 SQL/Access" }],
      summary: "优先覆盖 SQL",
      caveats: "",
    },
    { spec, candidates }
  )
  assert.equal(result.ok, true)
  assert.deepEqual(result.selection.sections[0].question_ids, ["q1", "q2"])
  assert.equal(result.warnings.length, 0)
})

ok("校验：未知/重复/跨题型被剔除，缺额提示补位", () => {
  const result = validatePaperSelection(
    {
      sections: [
        {
          key: "s0",
          question_ids: ["q1", "q1", "q5", "q_unknown"],
          reason: "",
        },
      ],
      summary: "",
      caveats: "",
    },
    { spec, candidates }
  )
  assert.equal(result.ok, true)
  assert.deepEqual(result.selection.sections[0].question_ids, ["q1"])
  assert.ok(result.warnings.some((w) => w.includes("重复")))
  assert.ok(result.warnings.some((w) => w.includes("题型")))
  assert.ok(result.warnings.some((w) => w.includes("不在候选池")))
  assert.ok(result.warnings.some((w) => w.includes("缺 1 道")))
})

ok("校验：超量截断；全无效返回 ok=false", () => {
  const over = validatePaperSelection(
    { sections: [{ key: "s0", question_ids: ["q1", "q2", "q3"] }], summary: "", caveats: "" },
    { spec, candidates }
  )
  assert.deepEqual(over.selection.sections[0].question_ids, ["q1", "q2"])
  assert.ok(over.warnings.some((w) => w.includes("超出题量")))

  const none = validatePaperSelection(
    { sections: [{ key: "s0", question_ids: ["q_unknown"] }], summary: "", caveats: "" },
    { spec, candidates }
  )
  assert.equal(none.ok, false)
})

ok("缺额用本地 plan 补齐，标记 ai+local", () => {
  const selection = {
    sections: [{ key: "s0", question_ids: ["q1"], reason: "只选了 1 道" }],
    summary: "",
    caveats: "",
  }
  const filled = fillSelectionFromPlan(selection, localPlan, spec)
  assert.equal(filled.source, "ai+local")
  assert.equal(filled.filled, 1)
  assert.equal(filled.selection.sections[0].question_ids.length, 2)
  assert.equal(new Set(filled.selection.sections[0].question_ids).size, 2)
})

ok("从选择生成同形 plan：可换题、带 spec/candidates", () => {
  const selection = {
    sections: [{ key: "s0", question_ids: ["q1", "q2"], reason: "" }],
    summary: "优先 SQL",
    caveats: "样本一般",
  }
  const plan = buildPlanFromSelection(spec, candidates, selection, {
    seed: 1,
    source: "ai",
    summary: selection.summary,
    caveats: selection.caveats,
  })
  assert.equal(plan.feasible, true)
  assert.equal(plan.source, "ai")
  assert.equal(plan.sections[0].items.length, 2)
  assert.equal(plan.metrics.total_score, 6)
  assert.ok(plan.spec)
  assert.ok(Array.isArray(plan.candidates))
  assert.equal(plan.ai_summary, "优先 SQL")
})

await okAsync("无密钥直接返回 error，不发起请求", async () => {
  const result = await selectPaperWithAI({ apiKey: "", spec, candidates, localPlan })
  assert.match(result.error, /密钥/)
})

console.log(`\n${passed} groups passed`)
