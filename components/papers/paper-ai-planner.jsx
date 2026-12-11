"use client"

// 智能组卷弹窗：收约束 → 调只读候选 RPC → 本地贪心 + 模拟退火 → 预览/换题 → 应用到卷面。
//
// 设计取舍：
//   · 组卷算法完全在浏览器里跑，不走大模型、不产生调用费用；
//   · 服务端只提供紧凑候选特征（无题干全文/选项/答案），选中后才按 version_id 取 content；
//   · “应用”只 dispatch 到编辑器，不直接写库；保存仍走原来的 save_paper_draft。
//
// 2026-12-10 起「组卷范围 / 关键词 / 知识点」是**硬过滤**（服务端 RPC 真筛），
// 三层退让：范围+关键词+知识点 → 范围+知识点 → 只有范围。退让会 toast 说明。
import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import { getDeepSeekKey, getDeepSeekModel } from "@/lib/deepseek-prefs"
import { useDeepSeekPrefs } from "@/lib/use-deepseek-prefs"
import { selectPaperWithAI } from "@/lib/paper-ai-select-client"
import { loadPaperAiCandidates, loadVersionRows } from "@/lib/paper-candidates"
import { optimizePaperPlan, swapPlanItem } from "@/lib/paper-optimizer"
import { itemFromBank } from "@/lib/paper-editor-state"
import { QTYPES } from "@/lib/question-model"
import { indexNodes, subtreeIdsOf } from "@/lib/subject-nodes"
import { TAG_FULL_COLUMNS } from "@/lib/tag-tree"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { PaperAiPlanPreview } from "@/components/papers/paper-ai-plan-preview"
import { PaperIntentPanel } from "@/components/papers/paper-intent-panel"
import { TagScopePicker } from "@/components/papers/tag-scope-picker"
import { intentToRows } from "@/lib/paper-intent-prompt"
import { ChevronDownIcon, Loader2Icon, PlusIcon, SparklesIcon, Trash2Icon } from "lucide-react"

const BAND_LABELS = ["易", "中", "难"]
const DEFAULT_MIX = { 1: 30, 2: 50, 3: 20 }

function newKey() {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `s_${Date.now()}_${Math.random()}`
}

function initialRows(defaultSections) {
  const base = (defaultSections ?? []).filter((section) => (section.items ?? []).length > 0)
  if (base.length === 0) {
    return [
      {
        key: "s0",
        title: "单项选择题",
        qtype: "single_choice",
        count: 10,
        score_mode: "per_item",
        score_each: 3,
        mix: { ...DEFAULT_MIX },
      },
    ]
  }
  return base.map((section, index) => ({
    key: section.key ?? `s${index}`,
    title: section.title ?? "",
    qtype: section.items[0]?.qtype ?? "single_choice",
    count: section.items.length,
    score_mode: section.score_mode ?? "per_item",
    score_each: Number(section.score_each) || 0,
    mix: { ...DEFAULT_MIX },
  }))
}

function buildSpec(
  rows,
  { scopeNodeId, targetScore, excludeRecent, softTagIds = [], hardTagIds = [], keywords = [] }
) {
  return {
    node_id: scopeNodeId || null,
    exclude_recent_days: Number(excludeRecent) || 0,
    limit: 800,
    keywords,
    // 硬过滤：服务端 RPC 真筛（任一命中）
    tag_ids: hardTagIds,
    // 软偏好：优化器按覆盖率+0.5 成本鼓励
    requested_tag_ids: softTagIds,
    target_score: targetScore === "" ? null : Number(targetScore),
    sections: rows.map((row) => ({
      key: row.key,
      title: row.title,
      qtype: row.qtype,
      count: Number(row.count) || 0,
      score_mode: row.score_mode,
      score_each: Number(row.score_each) || 0,
      difficulty_mix: {
        1: (Number(row.mix[1]) || 0) / 100,
        2: (Number(row.mix[2]) || 0) / 100,
        3: (Number(row.mix[3]) || 0) / 100,
      },
      ...(row.max_per_tag ? { max_per_tag: Number(row.max_per_tag) } : {}),
    })),
  }
}

export function PaperAiPlanner({
  open,
  onOpenChange,
  courseNodeId,
  courseNodeName = null,
  nodes = [],
  defaultSections,
  initialTarget,
  onApply,
}) {
  const [rows, setRows] = useState(() => initialRows(defaultSections))
  const [targetScore, setTargetScore] = useState(initialTarget == null ? "" : String(initialTarget))
  const [excludeRecent, setExcludeRecent] = useState(90)
  const [applyMode, setApplyMode] = useState("replace")
  // 本次组卷的范围（默认试卷节点；可收窄到其子课程）
  const [scopeNodeId, setScopeNodeId] = useState(courseNodeId ?? "")
  const [keywords, setKeywords] = useState([])
  const [keywordInput, setKeywordInput] = useState("")
  const [requestedTags, setRequestedTags] = useState([])
  const [allTags, setAllTags] = useState([])
  const [tagError, setTagError] = useState("")
  const [busy, setBusy] = useState(false)
  const [plan, setPlan] = useState(null)
  const [error, setError] = useState("")
  const { ready: aiReady, hasKey, model } = useDeepSeekPrefs()
  const [conditionText, setConditionText] = useState("")
  const [aiSelect, setAiSelect] = useState(false)

  // 有密钥时默认开；用户仍可手动关掉。只在配置读取完成时同步一次，
  // 避免用户手动取消后又被 effect 打开。
  useEffect(() => {
    if (aiReady) setAiSelect(hasKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiReady])

  const { byId: nodeById } = useMemo(() => indexNodes(nodes ?? []), [nodes])
  const scopeOptions = useMemo(() => {
    if (!courseNodeId) return []
    const ids = subtreeIdsOf(nodes ?? [], courseNodeId)
    const { pathOf } = indexNodes(nodes ?? [])
    return ids
      .map((id) => nodeById.get(id))
      .filter(Boolean)
      .map((node) => ({ id: node.id, name: node.name, path: pathOf(node.id) || node.name }))
      .sort((a, b) => a.path.localeCompare(b.path, "zh-Hans-CN"))
  }, [courseNodeId, nodes, nodeById])

  // 每次打开都按“当前卷面”重新播种。defaultSections 每次渲染都是新数组，
  // 不能进依赖，否则输入一个字就会把用户填的约束冲掉。
  useEffect(() => {
    if (!open) return
    setRows(initialRows(defaultSections))
    setTargetScore(initialTarget == null ? "" : String(initialTarget))
    setScopeNodeId(courseNodeId ?? "")
    setKeywords([])
    setKeywordInput("")
    setRequestedTags([])
    setPlan(null)
    setError("")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // 知识点一次加载；标签字典很小，打开一次拉一次就够
  useEffect(() => {
    if (!open || allTags.length > 0) return
    let alive = true
    createClient()
      .from("tags")
      .select(TAG_FULL_COLUMNS)
      .order("name")
      .then(({ data, error: loadError }) => {
        if (!alive) return
        if (loadError) {
          setTagError("标签加载失败：知识点筛选暂不可用")
          return
        }
        setAllTags(data ?? [])
      })
    return () => {
      alive = false
    }
  }, [open, allTags.length])

  const patchRow = (index, patch) =>
    setRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)))
  const patchMix = (index, band, value) =>
    setRows((prev) =>
      prev.map((row, i) =>
        i === index ? { ...row, mix: { ...row.mix, [band]: Number(value) || 0 } } : row
      )
    )

  function addKeyword(raw) {
    const value = raw.trim()
    if (!value) return
    setKeywords((prev) =>
      prev.includes(value) || prev.length >= 5 ? prev : [...prev, value]
    )
    setKeywordInput("")
  }

  async function generate(seed = Math.floor(Math.random() * 1e9)) {
    setBusy(true)
    setError("")
    setPlan(null)
    try {
      const softTagIds = requestedTags.map((tag) => tag.id)
      const attempts = [
        { keywords, hardTagIds: softTagIds, label: "关键词 + 知识点" },
        { keywords: [], hardTagIds: softTagIds, label: "知识点" },
        { keywords: [], hardTagIds: [], label: "仅范围" },
      ]
      const supabase = createClient()
      let accepted = null
      let last = null

      for (let i = 0; i < attempts.length; i++) {
        const attempt = attempts[i]
        const spec = buildSpec(rows, {
          scopeNodeId,
          targetScore,
          excludeRecent,
          softTagIds,
          hardTagIds: attempt.hardTagIds,
          keywords: attempt.keywords,
        })
        const { data, error: loadError } = await loadPaperAiCandidates(supabase, spec)
        if (loadError) throw new Error(loadError.message)
        const candidates = data?.items ?? []
        if (candidates.length === 0) continue
        const result = optimizePaperPlan(spec, candidates, { seed, iterations: 4000 })
        last = { ...result, spec, candidates }
        if (result.feasible) {
          accepted = { ...last, relaxedLabel: i === 0 ? null : attempt.label }
          break
        }
      }

      const chosen = accepted ?? last
      if (!chosen) throw new Error("当前范围下没有可用题目")

      // AI 精选：让模型在候选池里按条件挑题；失败/不合法就保留本地方案。
      let finalPlan = chosen
      if (aiSelect) {
        const key = getDeepSeekKey()
        if (!key) {
          toast.info("未配置 DeepSeek 密钥，已使用本地优化方案")
        } else {
          try {
            const ai = await selectPaperWithAI({
              condition: conditionText,
              spec: chosen.spec,
              candidates: chosen.candidates,
              localPlan: chosen,
              apiKey: key,
              model: getDeepSeekModel() || model || undefined,
              keepIds: chosen.sections.flatMap((section) =>
                section.items.map((item) => item.question_id)
              ),
            })
            if (ai.plan) {
              finalPlan = ai.plan
              toast.success(
                ai.source === "ai+local"
                  ? "AI 已按条件选题，少量缺额由本地优化补齐"
                  : "AI 已按条件选题"
              )
            } else {
              toast.warning(`AI 精选未生效：${ai.error}；已使用本地优化方案`, {
                duration: 6000,
              })
            }
          } catch (e) {
            toast.warning(`AI 精选失败：${e?.message || "未知错误"}；已使用本地优化方案`, {
              duration: 6000,
            })
          }
        }
      }

      setPlan(finalPlan)
      if (!finalPlan.feasible) {
        toast.warning("候选不足，方案不完整；可减少题数或放宽范围")
      } else if (chosen.relaxedLabel) {
        toast.info(`按「${chosen.relaxedLabel}」找到了足够的题（严格筛选不足，已放宽）`, {
          duration: 6000,
        })
      }
    } catch (e) {
      setError(e.message || "生成失败")
      toast.error(e.message || "生成失败")
    } finally {
      setBusy(false)
    }
  }

  // 一句话解析结果只改表单，不自动生成；教师确认后再点「生成方案」。
  function applyIntent(intent, { tags = [], text = "" } = {}) {
    const nextRows = intentToRows(intent)
    if (nextRows.length === 0) {
      toast.warning("还没有解析出大题结构，先补充信息")
      return
    }
    setRows(nextRows)
    setTargetScore(intent.target_score == null ? "" : String(intent.target_score))
    setExcludeRecent(intent.exclude_recent_days ?? 90)
    setRequestedTags(tags)
    setKeywords(intent.topic_keywords ?? [])
    setConditionText(text || "")
    if (intent.node_id) setScopeNodeId(intent.node_id)
    setPlan(null)
    setError("")
    toast.success("已套用到表单；确认后点「生成方案」")
  }

  function swap(sectionIndex, itemIndex) {
    if (!plan) return
    const next = swapPlanItem(plan, sectionIndex, itemIndex, plan.spec, plan.candidates, {
      seed: (plan.seed ?? 0) + 1,
    })
    setPlan({ ...plan, ...next, spec: plan.spec, candidates: plan.candidates })
  }

  async function apply() {
    if (!plan?.feasible) return
    setBusy(true)
    try {
      const versionIds = plan.sections.flatMap((section) =>
        section.items.map((item) => item.version_id)
      )
      const supabase = createClient()
      const { data: rowsData, error: loadError } = await loadVersionRows(supabase, versionIds)
      if (loadError) throw new Error(loadError.message)
      const byVersion = new Map((rowsData ?? []).map((row) => [row.id, row]))
      let missing = 0
      const sections = plan.sections
        .map((section) => ({
          ...section,
          items: section.items
            .map((item) => {
              const row = byVersion.get(item.version_id)
              if (!row) missing += 1
              return row ? itemFromBank(row) : null
            })
            .filter(Boolean),
        }))
        .filter((section) => section.items.length > 0)
      if (missing > 0) toast.warning(`${missing} 道题已不可用，已从方案中跳过`)
      if (sections.length === 0) throw new Error("方案里的题都已不可用，请重新生成")
      onApply({
        sections,
        mode: applyMode,
        meta:
          applyMode === "replace" ? { target_score: plan.metrics.total_score } : null,
      })
    } catch (e) {
      toast.error(e.message || "应用失败")
    } finally {
      setBusy(false)
    }
  }

  const scopeNodeName = nodeById.get(scopeNodeId)?.name ?? null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <SparklesIcon className="size-4" /> 智能组卷（约束优化）
          </DialogTitle>
          <DialogDescription>
            可以直接在上面说一句话，也可以手填下面的表单；难度用真实作答校准，最近用过的题会被降权。
            生成结果只是草稿，保存仍由你确认。
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[70vh] space-y-4 overflow-y-auto pr-1">
          <PaperIntentPanel
            courseNodeId={courseNodeId}
            courseNodeName={courseNodeName}
            scopeNodeId={scopeNodeId || null}
            scopeNodeName={scopeNodeName}
            nodes={nodes}
            tags={allTags}
            tagError={tagError}
            currentTarget={targetScore === "" ? null : Number(targetScore)}
            currentSections={rows.map((row) => ({
              title: row.title,
              qtype: row.qtype,
              count: Number(row.count) || 0,
            }))}
            onApplyIntent={applyIntent}
          />

          <div className="grid gap-4 lg:grid-cols-2">
            {/* ② 组卷范围：范围 / 关键词 / 知识点都是硬过滤 */}
            <section className="space-y-3 rounded-lg border p-3">
              <h3 className="text-sm font-medium">组卷范围</h3>

              <div>
                <Label htmlFor="ai-scope">范围（当前试卷科目及其子目录）</Label>
                <select
                  id="ai-scope"
                  value={scopeNodeId}
                  onChange={(e) => {
                    setScopeNodeId(e.target.value)
                    setPlan(null)
                  }}
                  className="mt-1 h-9 w-full rounded-md border bg-transparent px-2 text-sm"
                >
                  {scopeOptions.length === 0 && <option value="">（试卷还没有科目节点）</option>}
                  {scopeOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.path}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-xs text-muted-foreground">
                  试卷挂的节点不变；这里只决定本次从哪一层开始挑题（选课程 = 只挑该课程）。
                </p>
              </div>

              <div>
                <Label>关键词（命中题干，任一即可）</Label>
                <div className="mt-1 space-y-1.5">
                  {keywords.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {keywords.map((keyword) => (
                        <Badge key={keyword} variant="secondary" className="gap-1 font-normal">
                          {keyword}
                          <button
                            type="button"
                            className="text-muted-foreground hover:text-foreground"
                            onClick={() =>
                              setKeywords((prev) => prev.filter((item) => item !== keyword))
                            }
                            aria-label={`移除关键词 ${keyword}`}
                          >
                            ×
                          </button>
                        </Badge>
                      ))}
                    </div>
                  )}
                  <Input
                    value={keywordInput}
                    onChange={(e) => setKeywordInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault()
                        addKeyword(keywordInput)
                      }
                    }}
                    placeholder="如 SQL、Access；输入后回车"
                    className="h-8 text-sm"
                  />
                </div>
              </div>

              <div>
                <Label>知识点（严格筛选，不足时自动放宽）</Label>
                <div className="mt-1">
                  <TagScopePicker
                    tags={allTags}
                    nodes={nodes}
                    // 跟着「组卷范围」走：选了 Access 课程就只列该课程下的知识点
                    subjectNodeId={scopeNodeId || courseNodeId || ""}
                    value={requestedTags}
                    onChange={setRequestedTags}
                  />
                </div>
              </div>
            </section>

            {/* ③ 生成参数 */}
            <section className="space-y-3 rounded-lg border p-3">
              <h3 className="text-sm font-medium">生成参数</h3>
              <div>
                <Label htmlFor="ai-exclude">排除最近使用（天）</Label>
                <Input
                  id="ai-exclude"
                  type="number"
                  min="0"
                  max="3650"
                  value={excludeRecent}
                  onChange={(e) => setExcludeRecent(e.target.value)}
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="ai-target">目标总分（可空）</Label>
                <Input
                  id="ai-target"
                  type="number"
                  min="0"
                  step="0.5"
                  value={targetScore}
                  onChange={(e) => setTargetScore(e.target.value)}
                  className="mt-1"
                  placeholder="留空 = 不约束总分"
                />
              </div>
              <div>
                <Label htmlFor="ai-apply-mode">应用到卷面</Label>
                <select
                  id="ai-apply-mode"
                  value={applyMode}
                  onChange={(e) => setApplyMode(e.target.value)}
                  className="mt-1 h-9 w-full rounded-md border bg-transparent px-3 text-sm"
                >
                  <option value="replace">替换整卷</option>
                  <option value="append">追加到大题</option>
                </select>
              </div>
              <label className="flex items-start gap-2 rounded-lg border bg-muted/30 p-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4"
                  checked={aiSelect}
                  disabled={!hasKey || busy}
                  onChange={(e) => setAiSelect(e.target.checked)}
                />
                <span className="min-w-0">
                  <span className="font-medium">AI 精选（按条件挑题）</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    让模型在候选池里按条件挑；本地只做硬约束校验与补位。每次生成调用一次你的 DeepSeek 密钥。
                    {!aiReady && " 正在读取 AI 配置…"}
                    {aiReady && !hasKey && (
                      <>
                        {" "}
                        <Link
                          href="/settings/ai"
                          className="text-primary underline-offset-2 hover:underline"
                        >
                          去 AI 配置
                        </Link>
                      </>
                    )}
                  </span>
                </span>
              </label>
              <p className="text-xs text-muted-foreground">
                严格筛选优先；候选不足时会依次放宽关键词、知识点，并在生成后提示。
              </p>
            </section>
          </div>

          {/* ④ 卷面结构 */}
          <section className="space-y-2 rounded-lg border p-3">
            <h3 className="text-sm font-medium">卷面结构</h3>
            {rows.map((row, index) => (
              <div key={row.key} className="rounded-lg border p-3">
                <div className="grid items-end gap-2 sm:grid-cols-12">
                  <div className="sm:col-span-4">
                    <Label>大题标题</Label>
                    <Input
                      value={row.title}
                      onChange={(e) => patchRow(index, { title: e.target.value })}
                      className="mt-1"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <Label>题型</Label>
                    <select
                      value={row.qtype}
                      onChange={(e) => patchRow(index, { qtype: e.target.value })}
                      className="mt-1 h-9 w-full rounded-md border bg-transparent px-2 text-sm"
                    >
                      {QTYPES.map((qtype) => (
                        <option key={qtype.value} value={qtype.value}>
                          {qtype.short ?? qtype.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <Label>题数</Label>
                    <Input
                      type="number"
                      min="1"
                      max="200"
                      value={row.count}
                      onChange={(e) => patchRow(index, { count: e.target.value })}
                      className="mt-1"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <Label>每题/空分值</Label>
                    <Input
                      type="number"
                      min="0"
                      step="0.5"
                      value={row.score_each}
                      onChange={(e) => patchRow(index, { score_each: e.target.value })}
                      className="mt-1"
                    />
                  </div>
                  <div className="flex justify-end sm:col-span-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={rows.length <= 1}
                      title="删除这个大题"
                      onClick={() => setRows((prev) => prev.filter((_, i) => i !== index))}
                    >
                      <Trash2Icon className="size-3.5" />
                    </Button>
                  </div>
                </div>

                <Collapsible>
                  <CollapsibleTrigger className="mt-2 flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                    <ChevronDownIcon className="size-3.5" /> 更多设置（计分口径 / 难度配比）
                  </CollapsibleTrigger>
                  <CollapsibleContent className="pt-2">
                    <div className="grid items-end gap-2 sm:grid-cols-4">
                      <div>
                        <Label>计分口径</Label>
                        <select
                          value={row.score_mode}
                          onChange={(e) => patchRow(index, { score_mode: e.target.value })}
                          className="mt-1 h-9 w-full rounded-md border bg-transparent px-2 text-sm"
                        >
                          <option value="per_item">每题</option>
                          <option value="per_blank">每空</option>
                          <option value="per_sub">每小问</option>
                        </select>
                      </div>
                      <div className="sm:col-span-3">
                        <Label>难度配比（易 / 中 / 难 %）</Label>
                        <div className="mt-1 flex items-center gap-2">
                          {[1, 2, 3].map((band) => (
                            <label key={band} className="flex items-center gap-1 text-xs">
                              {BAND_LABELS[band - 1]}
                              <Input
                                type="number"
                                min="0"
                                max="100"
                                value={row.mix[band]}
                                onChange={(e) => patchMix(index, band, e.target.value)}
                                className="h-8 w-16"
                              />
                              %
                            </label>
                          ))}
                        </div>
                      </div>
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              </div>
            ))}

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                setRows((prev) => [
                  ...prev,
                  {
                    key: newKey(),
                    title: "新大题",
                    qtype: "single_choice",
                    count: 5,
                    score_mode: "per_item",
                    score_each: 2,
                    mix: { ...DEFAULT_MIX },
                  },
                ])
              }
            >
              <PlusIcon className="size-4" /> 添加大题
            </Button>
          </section>

          {error && <p className="text-sm text-rose-600">{error}</p>}
          {plan && <PaperAiPlanPreview plan={plan} busy={busy} onSwap={swap} />}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => generate()} disabled={busy}>
            {busy ? <Loader2Icon className="size-4 animate-spin" /> : <SparklesIcon className="size-4" />}
            {plan ? "换一批" : "生成方案"}
          </Button>
          <Button type="button" onClick={apply} disabled={busy || !plan?.feasible}>
            应用到卷面
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
