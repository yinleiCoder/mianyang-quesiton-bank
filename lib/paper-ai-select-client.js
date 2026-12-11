// 智能组卷「AI 精选」的浏览器端编排。
//
// 只在这里碰模型与网络：候选 → 提示词 → callChat → salvageJson → 校验 → 补位 → plan。
// 失败返回 { error }，由调用方保留本地优化方案；不在这里抛异常、不写库。
import { callChat, salvageJson } from "@/lib/deepseek"
import {
  buildPaperSelectMessages,
  fillSelectionFromPlan,
  validatePaperSelection,
} from "@/lib/paper-ai-select"
import { buildPlanFromSelection } from "@/lib/paper-optimizer"

export async function selectPaperWithAI({
  condition = "",
  spec,
  candidates = [],
  localPlan = null,
  apiKey,
  model,
  keepIds = [],
} = {}) {
  if (!apiKey) return { error: "未配置 AI 密钥" }
  const messages = buildPaperSelectMessages({ condition, spec, candidates, keepIds })
  let lastReason = ""

  // 最多两次：第一次不合法/网络失败时重试一次；仍失败就回退本地。
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await callChat({
        messages,
        apiKey,
        model,
        // deepseek-flash 是推理模型：max_tokens 里包含 reasoning_content。
        // 选 18~36 道题时 3000 会被思考过程吃光，content 直接为空；
        // 12000 足够完成推理并把最终 JSON 写进 content。
        maxTokens: 12000,
        temperature: 0.2,
      })
      const check = validatePaperSelection(salvageJson(res?.content, "sections"), {
        spec,
        candidates,
      })
      if (!check.ok) {
        lastReason = check.reason || "模型没有返回可用的选题"
        continue
      }
      const filled = fillSelectionFromPlan(check.selection, localPlan, spec)
      const plan = buildPlanFromSelection(spec, candidates, filled.selection, {
        seed: localPlan?.seed ?? null,
        source: filled.source,
        summary: check.selection.summary,
        caveats: check.selection.caveats,
        warnings: check.warnings,
      })
      return { plan, warnings: check.warnings, source: filled.source }
    } catch (e) {
      lastReason = e?.message || "AI 精选失败"
    }
  }

  return { error: lastReason || "AI 精选失败" }
}
