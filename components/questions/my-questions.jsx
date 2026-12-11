"use client"

// 我的题目工作台：状态筛选、行内操作（编辑/提交/撤回/删除）、批量动作（一键提交审核 / 一键入库）。
// 数据自管理：SSR seed + 操作后浏览器重查。
import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import { statusChip } from "@/lib/question-model"
import { WORKBENCH_FILTERS, loadMyQuestions } from "@/lib/question-workbench"
import { bulkResultMessage, progressReporter, runEachRpc } from "@/lib/bulk-rpc"
import { EmptyState } from "@/components/empty-state"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  CheckCircle2Icon,
  ClipboardListIcon,
  ListChecksIcon,
  Loader2Icon,
  PenLineIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  SendIcon,
  Trash2Icon,
  Undo2Icon,
  XIcon,
} from "lucide-react"
import { Input } from "@/components/ui/input"

// 在流版本的状态（与行内 kind 同源：有在流版本看它，否则看展示状态）
const workingKind = (r) => r.working?.status ?? r.displayState

// 可提交审核：草稿或被退回。行内「提交审核」按钮与「一键提交审核」共用这一判据，
// 否则批量会把行内按钮根本不让点的题（节点冻结）也送去被 RPC 拒。
// ⚠ 必须同时有真实的在流版本 id：没有版本数据的行会被 questionDisplayState 回退成
// "draft"，把它算进 submittable 就会出现「按钮显示 N 道、点下去 ids 全是 undefined」
// （2026-12-10 的 1000 行截断事故）。
const isSubmittable = (r) => Boolean(r.working?.id) && (r.working.status === "draft" || r.working.status === "returned")
const canSubmit = (r) => isSubmittable(r) && !r.nodeFrozen

const CONFIRM_TEXT = {
  submit: {
    title: "提交审核？",
    desc: (r) =>
      `提交后进入审核链：${r.nodeFrozen ? "（警告：科目节点已冻结，提交会被拒绝）" : "教研组长 → 市级专家 → 入库"}。退回后可修改再重提；审核中可撤回。`,
    action: "确认提交",
    busy: "正在提交…",
  },
  retract: {
    title: "撤回该提交？",
    desc: () => "撤回后题目回到草稿态，已等待中的审批任务将被取消；可修改后重新提交。",
    action: "确认撤回",
    busy: "正在撤回…",
  },
  restoreVersion: {
    title: "恢复为草稿？",
    desc: () => "恢复后这个版本回到草稿态，可以继续修改并重新提交审核。",
    action: "确认恢复",
    busy: "正在恢复…",
  },
  delete: {
    title: "删除这道题目？",
    desc: () => "该题从未提交过，删除后不可恢复。",
    action: "确认删除",
    busy: "正在删除…",
  },
  restore: {
    title: "申请恢复上线？",
    desc: () =>
      "恢复需经教研组长审批。通过后题目重新对全市教师可见；线下期间内容不可改动。",
    action: "确认申请",
    busy: "正在提交申请…",
  },
}

export function MyQuestions({ initialRows, initialFilter = "all", publishableIds = [] }) {
  const router = useRouter()
  const [rows, setRows] = useState(initialRows)
  const [filter, setFilter] = useState(initialFilter)
  const [q, setQ] = useState("") // 题干搜索（本地过滤，行已全量加载）
  const [pending, setPending] = useState(null) // {kind, row}
  const [offlining, setOfflining] = useState(null) // 直接下线：{ row }
  // 正在操作的行 id：单布尔会让整列表所有行一起转圈、一起禁用
  const [busyId, setBusyId] = useState(null)
  // 批量动作：{ kind: "submit"（提交我名下可提交的题）| "publish"（通过待我入库的任务）, ids }
  // **ids 在打开确认框那一刻就定下来**（与 review-inbox 同口径），runBulk 不再回读
  // submittable / cityIds 的闭包：条件挂载的确认框可能拿到旧闭包（空数组 → 静默 return，
  // 表现就是"点了没反应"）。2026-11-17 用户报的正是这个。
  const [bulk, setBulk] = useState(null)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [progress, setProgress] = useState(null) // {done, total}
  // 待我入库的任务 id（市级专家账号才有；见 lib/review-workbench.js 的口径）。
  // 本页批量通过的记进 processed 里摘掉：这些任务都不是我出的题，行列表不受影响、不必重查
  const [processed, setProcessed] = useState([])
  const cityIds = publishableIds.filter((id) => !processed.includes(id))

  async function refresh() {
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return
    const { rows: next } = await loadMyQuestions(supabase, user.id)
    setRows(next)
  }

  // 切回本页时按库里的真实状态重查一次。这个工作台很常在**另一个标签页**里开着
  // （导入、批量审核都在别处），列表不刷新就会停在旧值：刚导入的草稿不出现，
  // 「一键提交审核（0）」按钮是禁用的——点它当然没反应（2026-11-17 的反馈现场）。
  // 8 秒内重进不重复查；失败静默，下次切回来再试。
  const refreshRef = useRef(refresh)
  const lastAutoRefreshRef = useRef(0)
  useEffect(() => {
    refreshRef.current = refresh
  })
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return
      const now = Date.now()
      if (now - lastAutoRefreshRef.current < 8000) return
      lastAutoRefreshRef.current = now
      refreshRef.current?.().catch(() => {})
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => document.removeEventListener("visibilitychange", onVisible)
  }, [])

  // **row 直接由调用方传进来，不再只依赖 pending 状态**：
  // 确认框是条件挂载的，React Compiler 记忆化的闭包偶尔会拿着上一次的 pending
  // （null）进来，于是"确认恢复"点了像没反应 —— 2026-10-24 用户报的就是这个。
  // 把本次操作的行作为参数显式传下去，闭包拿错状态也不会影响真正要操作的那一行。
  async function run(kind, targetRow) {
    const row = targetRow ?? pending?.row
    if (!row) return
    const qid = row.question.id
    // 行内动作 → RPC 与参数（版本级：提交/撤回；题目级：删除/上下线申请）
    const action = {
      submit: { fn: "submit_question", arg: { p_version_id: row.working?.id } },
      retract: { fn: "retract_question", arg: { p_version_id: row.working?.id } },
      restoreVersion: { fn: "restore_retracted_question", arg: { p_version_id: row.latest?.id } },
      delete: { fn: "delete_question_draft", arg: { p_question_id: qid } },
      restore: {
        fn: "request_question_state_change",
        arg: { p_question_id: qid, p_offline: false },
      },
    }[kind]

    // 参数缺 id 时当场说清楚，别给一条指向 undefined 的请求
    if (!action || Object.values(action.arg).some((v) => v === undefined)) {
      toast.error("这条记录缺少可操作的版本，请刷新页面后重试")
      setPending(null)
      return
    }

    setBusyId(qid)
    try {
      const supabase = createClient()
      const { error } = await supabase.rpc(action.fn, action.arg)
      if (error) {
        toast.error(error.message)
        return
      }
      toast.success({
        submit: "已提交审核",
        retract: "已撤回",
        restoreVersion: "已恢复为草稿，可以继续修改",
        delete: "已删除",
        restore: "恢复申请已提交，等待教研组长审批",
      }[kind])
      await refresh()
      // 让布局重算侧栏角标（审核中数量）——刷新保留客户端筛选，不会把页面打回默认
      router.refresh()
      // 撤回/恢复之后版本回到 draft：留在「审核中」页签会让这一行凭空消失，
      // 老师会以为题丢了。切到草稿页签，行和它的「编辑 / 提交审核」就在眼前。
      if (kind === "retract" || kind === "restoreVersion") setFilter("draft")
    } catch (err) {
      // 网络异常/客户端异常也要给一句话，不能让按钮看起来"点了没反应"
      toast.error(err?.message ?? "操作失败，请稍后重试")
    } finally {
      setBusyId(null)
      setPending(null)
    }
  }

  /* ---------- 批量动作 ---------- */

  // 两个批量动作的 RPC 不同，但「确认 → 逐条 → 汇总」的流程一致，合在一个函数里。
  // 逐条而不是批量 RPC 的原因见 lib/bulk-rpc.js。
  //
  // ids 由确认框在打开时传入（见 bulk 状态的说明）：**不要回读 submittable / cityIds**。
  // 空数组也要说一句话——静默 return 在界面上就是"按钮点了没反应"。
  async function runBulk(kind, ids) {
    if (!ids?.length) {
      toast.error("这批操作没有可处理的题目，请刷新页面后重试")
      setBulk(null)
      return
    }
    setBulkBusy(true)
    setProgress({ done: 0, total: ids.length })
    try {
      const supabase = createClient()
      const { ok, failed } = await runEachRpc(
        ids,
        kind === "submit"
          ? (versionId) => supabase.rpc("submit_question", { p_version_id: versionId })
          : (approvalId) =>
              supabase.rpc("review_decide", {
                p_approval_id: approvalId,
                p_pass: true,
                p_comment: null,
              }),
        progressReporter(setProgress)
      )
      const failedIds = new Set(failed.map((f) => f.id))
      if (kind === "submit") {
        await refresh() // 行状态变成「审核中」，得重查
      } else {
        // 只有通过的才摘掉：失败的点开还能看到原因
        setProcessed((prev) => [...prev, ...ids.filter((id) => !failedIds.has(id))])
      }
      // 让布局重算角标（批量提交的审核中数 / 批量入库的待办数）
      router.refresh()
      const label = kind === "submit" ? "提交" : "入库"
      const text = bulkResultMessage(label, ok, failed)
      if (failed.length > 0) toast.warning(text)
      else toast.success(text)
    } catch (err) {
      // runEachRpc 不抛（error 是返回值），这里兜的是 createClient/refresh 这类意外
      toast.error(err?.message ?? "批量操作失败")
    } finally {
      setBulkBusy(false)
      setProgress(null)
      setBulk(null)
    }
  }

  const counts = useMemo(() => {
    const c = { all: rows.length }
    for (const f of WORKBENCH_FILTERS) if (f.key !== "all") c[f.key] = rows.filter((r) => f.match(r.displayState)).length
    return c
  }, [rows])

  const shown = useMemo(() => {
    const match = WORKBENCH_FILTERS.find((f) => f.key === filter) ?? WORKBENCH_FILTERS[0]
    const keyword = q.trim().toLowerCase()
    return rows.filter(
      (r) =>
        match.match(r.displayState) &&
        (!keyword || String(r.summary ?? "").toLowerCase().includes(keyword))
    )
  }, [rows, filter, q])

  // 批量提交的范围 = **当前筛选下看得见的那几道**（与导入页的「全部保留 / 本页全不选」同规矩）：
  // 按钮上的数字必须等于按下去会发生的事，否则筛到「已退回」却提交了全部草稿，没人预料得到。
  const submittable = useMemo(() => shown.filter(canSubmit), [shown])
  // 节点冻结的那几道：行内按钮是灰的，批量也不带上（RPC 会拒，白白刷一屏失败）
  const frozenCount = useMemo(
    () => shown.filter((r) => isSubmittable(r) && r.nodeFrozen).length,
    [shown]
  )

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {WORKBENCH_FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              className={`rounded-full px-3 py-1 text-sm transition-colors ${
                filter === f.key
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:bg-muted/60"
              }`}
            >
              {f.label} {counts[f.key] > 0 && <span className="opacity-70">{counts[f.key]}</span>}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="relative block">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="搜索题干…"
              className="h-9 w-44 pl-8 pr-7"
            />
            {q && (
              <button
                type="button"
                aria-label="清除搜索"
                onClick={() => setQ("")}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
              >
                <XIcon className="size-3.5" />
              </button>
            )}
          </span>
          {/* 待我入库的任务（市级专家账号）：与「一键提交审核」并列，都挨着出题。
              0 道时整块不渲染——组长/教师恒为 0，不会看到一个按不动的按钮 */}
          {cityIds.length > 0 && (
            <Button
              variant="outline"
              title="把分给我审核的题目一次性通过：通过即入库、全市可见（等同逐题点「通过」）"
              onClick={() => setBulk({ kind: "publish", ids: cityIds })}
              disabled={bulkBusy}
            >
              <CheckCircle2Icon className="size-4" /> 一键入库（{cityIds.length}）
            </Button>
          )}
          <Button
            variant="outline"
            title="把当前筛选下的草稿与被退回的题一次性提交审核"
            onClick={() =>
              setBulk({ kind: "submit", ids: submittable.map((r) => r.working?.id).filter(Boolean) })
            }
            disabled={bulkBusy || submittable.length === 0}
          >
            <SendIcon className="size-4" /> 一键提交审核（{submittable.length}）
          </Button>
          <Button nativeButton={false} render={<Link href="/questions/new" />}>
            <PlusIcon className="size-4" /> 出题
          </Button>
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          icon={ClipboardListIcon}
          title="还没有题目"
          description="全省共建题库靠各校教师贡献。选择科目节点，用六种题型出一题试试；提交后由你校教研组长与市级专家两级审核入库。"
          action={
            <Button nativeButton={false} render={<Link href="/questions/new" />}>
              <PlusIcon className="size-4" /> 出第一题
            </Button>
          }
        />
      ) : shown.length === 0 ? (
        <div className="rounded-xl border border-dashed py-12 text-center text-sm text-muted-foreground">
          {q.trim() ? `没有匹配「${q.trim()}」的题目` : "该状态下暂无题目"}
        </div>
      ) : (
        <div className="space-y-2">
          {shown.map((r) => (
            <Row
              key={r.question.id}
              row={r}
              busy={busyId === r.question.id}
              onAction={(kind) =>
                kind === "offline" ? setOfflining({ row: r }) : setPending({ kind, row: r })
              }
            />
          ))}
        </div>
      )}

      {/* 批量确认：两个动作共用。进度写进确认按钮——几百条要跑一会儿，
          没有进度会让人以为卡死了（批量无法附意见，通过意见请逐题处理） */}
      {bulk && (
        <ConfirmDialog
          title={bulk.kind === "submit" ? "一键提交审核？" : "一键入库？"}
          description={
            bulk.kind === "submit"
              ? `将把当前筛选下的 ${bulk.ids.length} 道草稿/被退回的题一次性提交，进入「教研组长 → 市级专家 → 入库」审核链。` +
                (frozenCount > 0 ? `\n另有 ${frozenCount} 道因科目节点冻结被跳过。` : "") +
                `\n提交后可逐题撤回；退回后按意见修改重提会全链重审。`
              : `将把分配给您的 ${bulk.ids.length} 道待办一次性通过，通过后题目立即入库、全市教师可见。\n批量通过不附审批意见；需要写明意见的题目请到「审批收件箱」逐题处理。`
          }
          confirmText={
            bulkBusy
              ? `处理中… ${progress?.done ?? 0}/${progress?.total ?? 0}`
              : bulk.kind === "submit"
                ? "确认提交"
                : "确认入库"
          }
          busy={bulkBusy}
          onConfirm={() => runBulk(bulk.kind, bulk.ids)}
          onClose={() => setBulk(null)}
        />
      )}

      {/* 条件挂载：pending=null 时不构造元素，避免 React Compiler 记忆化闭包在 null 上做缓存比较（TypeError） */}
      {pending && (
        <ConfirmDialog
          title={CONFIRM_TEXT[pending.kind].title}
          description={CONFIRM_TEXT[pending.kind].desc(pending.row)}
          confirmText={CONFIRM_TEXT[pending.kind].action}
          busy={busyId !== null}
          onConfirm={() => run(pending.kind, pending.row)}
          onClose={() => setPending(null)}
        />
      )}

      {offlining && (
        <OfflineQuestionDialog
          row={offlining.row}
          onClose={() => setOfflining(null)}
          onDone={async () => {
            await refresh()
            router.refresh()
          }}
        />
      )}
    </div>
  )
}

// 直接下线（0167）：作者/审题人/同科目专家/学校管理员可写理由后立即下线，
// 不再走教研组长审批。作者改版入库时自动恢复上线。
function OfflineQuestionDialog({ row, onClose, onDone }) {
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)

  async function submit() {
    const text = note.trim()
    if (busy || !text) return
    setBusy(true)
    try {
      const supabase = createClient()
      const { error } = await supabase.rpc("take_question_offline", {
        p_question_id: row.question.id,
        p_note: text,
        p_report_id: null,
      })
      if (error) {
        toast.error(error.message)
        return
      }
      toast.success("已下线；作者可发起改版，新版本入库后自动恢复上线")
      onClose()
      await onDone?.()
    } catch (err) {
      toast.error(err?.message ?? "下线失败，请稍后重试")
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !v && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <div className="space-y-4">
          <DialogHeader>
            <DialogTitle>下线这道题？</DialogTitle>
            <DialogDescription>
              下线立即生效：题目从共享题库撤下，学生不会再练到。题目会回到你的「已下线」列表，
              可发起改版，新版本审批通过后自动恢复上线。
            </DialogDescription>
          </DialogHeader>
          <p className="rounded-lg border bg-muted/40 p-3 text-sm">
            {row.summary || "（题干为空）"}
          </p>
          <div className="space-y-1.5">
            <Label htmlFor="my-offline-note">下线理由</Label>
            <Textarea
              id="my-offline-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              minRows={3}
              maxLength={500}
              placeholder="例如：答案有误，已核对，先下线整改。"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={onClose} disabled={busy}>
              取消
            </Button>
            <Button disabled={busy || !note.trim()} onClick={submit}>
              {busy && <Loader2Icon className="size-4 animate-spin" />}
              确认下线
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Row({ row, onAction, busy }) {
  const chip = statusChip(row.displayState)
  const editorHref = `/questions/${row.question.id}/edit`
  const reviseHref = `/questions/${row.question.id}/revise`
  const kind = workingKind(row)
  // 冻结的仍显示按钮但禁用（旁边有「节点已冻结（无法提交）」提示），
  // 批量则直接跳过它们（canSubmit）——两者判据同源，只差这一层显示
  const showSubmit = isSubmittable(row)
  const showRetract = kind === "pending_group" || kind === "pending_city"
  // 入库在线（无在流版本、无在途上下线申请）才可操作改版/下线
  const liveIdle = kind === "published" && !row.pendingStateReq
  const offlineIdle = row.displayState === "offline" && !row.pendingStateReq

  return (
    <div
      className={`rounded-xl border p-3 transition-colors sm:p-4 ${
        row.displayState === "returned" ? "border-rose-200 bg-rose-50/40" : ""
      }`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span className={`inline-flex rounded px-1.5 py-0.5 text-xs font-medium ${chip.cls}`}>
              {chip.text}
            </span>
            {row.qtypeLabel && (
              <Badge variant="outline" className="px-1.5 py-0 text-xs">
                {row.qtypeLabel}
              </Badge>
            )}
            {row.difficultyLabel && (
              <span className="text-muted-foreground/80">难度 {row.difficultyLabel}</span>
            )}
            {row.stateText && <span>{row.stateText}</span>}
            {row.schoolName && <span>{row.schoolName}</span>}
            {row.pendingStateReq === "offline" && <span className="text-amber-600">下线申请审批中…</span>}
            {row.pendingStateReq === "restore" && <span className="text-amber-600">恢复申请审批中…</span>}
            {/* 审核走到哪一步、谁在处理。**没有处理人时标黄**：任务待指派是作者唯一可能被
                永久卡住的故障（任命缺失/唯一候选是作者本人），不写出来就只能看到「审核中」干等 */}
            {row.pendingApproval && (
              <span
                className={row.pendingApproval.assignedName ? "text-muted-foreground" : "text-amber-600"}
                title={
                  row.pendingApproval.assignedName
                    ? ""
                    : "该任务暂无处理人（该科目没有对应审核人，或唯一候选就是作者本人）。请联系系统管理员补任命，或在审批详情里转派。"
                }
              >
                {row.pendingApproval.stageLabel}审核中
                {row.pendingApproval.assignedName
                  ? ` · ${row.pendingApproval.assignedName}`
                  : " · 待指派"}
              </span>
            )}
            {row.nodeFrozen && row.displayState === "draft" && (
              <span className="text-amber-600">节点已冻结（无法提交）</span>
            )}
          </div>
          <p className="line-clamp-2 text-sm text-foreground/90">
            {row.summary || <span className="text-muted-foreground">（题干为空）</span>}
          </p>
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span className="truncate">{row.nodePath || "未选节点"}</span>
            {row.tags.length > 0 &&
              row.tags.slice(0, 4).map((t, i) => (
                <Badge key={i} variant="secondary" className="px-1.5 py-0 text-xs">
                  {t}
                </Badge>
              ))}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {showSubmit && (
            <Button size="sm" variant="secondary" onClick={() => onAction("submit")} disabled={busy || row.nodeFrozen}>
              <SendIcon className="size-3.5" />
              {kind === "returned" ? "重新提交" : "提交审核"}
            </Button>
          )}
          {(kind === "draft" || kind === "returned") && (
            <Button size="sm" variant="outline" nativeButton={false} render={<Link href={editorHref} />}>
              <PenLineIcon className="size-3.5" />
              {kind === "returned" ? "按意见修改" : "编辑"}
            </Button>
          )}
          {showRetract && (
            <Button size="sm" variant="outline" onClick={() => onAction("retract")} disabled={busy}>
              <Undo2Icon className="size-3.5" /> 撤回
            </Button>
          )}
          {/* 0101：历史 retracted 版本的唯一入口。恢复后它变成 draft，
              下一次刷新就会出现在「草稿」页签里。 */}
          {row.canRestoreVersion && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onAction("restoreVersion")}
              disabled={busy}
            >
              <Undo2Icon className="size-3.5" /> 恢复为草稿
            </Button>
          )}
          {/* 审批详情对作者只读（RLS 放行 is_question_creator）：步骤条 + 时间线就是"审核流程" */}
          {row.pendingApproval && (
            <Button
              size="sm"
              variant="ghost"
              nativeButton={false}
              render={<Link href={`/review/${row.pendingApproval.id}`} />}
            >
              <ListChecksIcon className="size-3.5" /> 审批流程
            </Button>
          )}
          {liveIdle && (
            <Button size="sm" variant="secondary" nativeButton={false} render={<Link href={reviseHref} />}>
              <RefreshCwIcon className="size-3.5" /> 改版
            </Button>
          )}
          {liveIdle && (
            <Button
              size="sm"
              variant="outline"
              title="直接下线：写理由后立即从共享题库撤下（不经过教研组长审批）"
              onClick={() => onAction("offline")}
              disabled={busy}
            >
              下线
            </Button>
          )}
          {offlineIdle && (
            <>
              {/* 专家/作者直接下线后，作者要能改版整改；0084 起 create_edit_draft 允许下线题改版 */}
              <Button size="sm" variant="secondary" nativeButton={false} render={<Link href={reviseHref} />}>
                <RefreshCwIcon className="size-3.5" /> 改版
              </Button>
              <Button
                size="sm"
                variant="outline"
                title="申请恢复：经教研组长审批后重新对全市可见；若作者本人是组长则自动通过"
                onClick={() => onAction("restore")}
                disabled={busy}
              >
                恢复上线
              </Button>
            </>
          )}
          {row.canDelete && (
            <Button size="sm" variant="ghost" onClick={() => onAction("delete")} disabled={busy}>
              <Trash2Icon className="size-3.5" /> 删除
            </Button>
          )}
          {busy && <Loader2Icon className="size-4 animate-spin text-muted-foreground" />}
        </div>
      </div>
    </div>
  )
}

