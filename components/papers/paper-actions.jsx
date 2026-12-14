"use client"

// 试卷详情页的操作区。按状态与身份决定出现哪些按钮——
// 这只是"少给错误的按钮"，**不替代服务端校验**：每个 RPC 自己会再断言一次。
import { useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { PencilIcon, SendIcon, UndoIcon, Trash2Icon, GitBranchIcon, RefreshCwIcon } from "lucide-react"

export function PaperActions({
  paperId,
  versionId,
  status,
  kind = "formal",
  paperState = "live",
  isOwner,
  isTeacher,
  hasInFlight,
  canDelete,
  attemptCount = 0,
  healthCount,
  // 卷面上不可用的题（未入库的 AI 草稿 / 已下线 / 已删除）：提交按钮先禁用，
  // 避免点了才被服务端拒
  blockedCount = 0,
}) {
  const router = useRouter()
  const supabase = createClient()
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(null)
  const isTrial = kind === "trial"

  async function call(fn, args, okMsg, redirect) {
    setBusy(true)
    const { error } = await supabase.rpc(fn, args)
    setBusy(false)
    setConfirming(null)
    if (error) {
      toast.error(error.message)
      return
    }
    toast.success(okMsg)
    if (redirect) router.push(redirect)
    else router.refresh()
  }

  const canEdit = isTeacher && isOwner && (status === "draft" || status === "returned")
  const canSubmit = isTeacher && isOwner && (status === "draft" || status === "returned")
  const canRetract = !isTrial && isOwner && (status === "pending_group" || status === "pending_city")
  // 能不能删由页面上算好传进来（判据在服务端：没人考过 + 没有在审任务，见 0091）。
  // 这里不再自己拿 status 猜——旧口径"只有纯草稿能删"正是用户报的那个 bug。
  const canRevise = isTeacher && isOwner && status === "published" && !hasInFlight
  // 试考卷没有审批环节，但作者/管理员可以随时下架（学生端立刻看不到）
  const canToggleLive = isTrial && isOwner && status === "published"

  return (
    <div className="flex flex-wrap items-center gap-2">
      {canEdit && (
        <Button nativeButton={false} render={<Link href={`/papers/edit/${versionId}`} />}>
          <PencilIcon className="size-4" /> 编辑卷面
        </Button>
      )}
      {canSubmit && (
        <Button
          variant="outline"
          // stale（题库已有新版本）也要先刷新：submit_paper 会拒绝并提示"已更新到新版本"。
          // 与其让老师点了才看到，不如在这里先禁用并说清楚。
          disabled={busy || blockedCount > 0 || healthCount > 0}
          title={
            blockedCount > 0
              ? `还有 ${blockedCount} 道题不可用（未入库或已下线），先处理卷面题目`
              : healthCount > 0
                ? `还有 ${healthCount} 道题在题库里有新版本，先点「刷新题目」`
                : undefined
          }
          onClick={() => setConfirming("submit")}
        >
          <SendIcon className="size-4" /> {isTrial ? "发布试考" : "提交审核"}
        </Button>
      )}
      {canToggleLive && (
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => setConfirming("toggle-live")}
        >
          {paperState === "live" ? <UndoIcon className="size-4" /> : <SendIcon className="size-4" />}
          {paperState === "live" ? "下架" : "重新上架"}
        </Button>
      )}
      {canRetract && (
        <Button variant="outline" disabled={busy} onClick={() => setConfirming("retract")}>
          <UndoIcon className="size-4" /> 撤回
        </Button>
      )}
      {canRevise && (
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => call("create_paper_edit_draft", { p_paper_id: paperId }, "已创建改版草稿")}
        >
          <GitBranchIcon className="size-4" /> 发起改版
        </Button>
      )}
      {healthCount > 0 && canEdit && (
        <Button
          variant="outline"
          disabled={busy || blockedCount > 0}
          title={
            blockedCount > 0
              ? "还有题没入库，刷新会失败；先在编辑器里提交这些题审核"
              : undefined
          }
          onClick={() => call("paper_refresh_items", { p_version_id: versionId }, "已刷新到题库最新版本")}
        >
          <RefreshCwIcon className="size-4" /> 刷新题目
        </Button>
      )}
      {canDelete && (
        <Button
          variant="ghost"
          className="text-destructive hover:text-destructive"
          disabled={busy}
          onClick={() => setConfirming("delete")}
        >
          <Trash2Icon className="size-4" /> 删除
        </Button>
      )}

      {confirming === "submit" && (
        <ConfirmDialog
          title={isTrial ? "发布这场试考？" : "提交审核？"}
          description={
            isTrial
              ? "试考卷不走两级审核，发布后全市学生可在客户端「试考库」看到并参加。发布后仍可下架或发起改版。"
              : "提交后卷面会被锁定，需经教研组长与市级专家两级审核。审核期间如需修改请先撤回。"
          }
          confirmText={isTrial ? "发布" : "提交"}
          busy={busy}
          onClose={() => setConfirming(null)}
          onConfirm={() =>
            isTrial
              ? call("publish_trial_paper", { p_version_id: versionId }, "已发布试考")
              : call("submit_paper", { p_version_id: versionId }, "已提交审核")
          }
        />
      )}
      {confirming === "toggle-live" && (
        <ConfirmDialog
          title={paperState === "live" ? "下架这份试考卷？" : "重新上架这份试考卷？"}
          description={
            paperState === "live"
              ? "下架后学生端「试考库」立刻看不到它；已交的场次与成绩不受影响，之后可以重新上架。"
              : "上架后全市学生又能看到并参加这份试考卷。"
          }
          confirmText={paperState === "live" ? "下架" : "上架"}
          destructive={paperState === "live"}
          busy={busy}
          onClose={() => setConfirming(null)}
          onConfirm={() =>
            call(
              "set_trial_paper_state",
              { p_paper_id: paperId, p_live: paperState !== "live" },
              paperState === "live" ? "已下架" : "已重新上架"
            )
          }
        />
      )}
      {confirming === "retract" && (
        <ConfirmDialog
          title="撤回这份试卷？"
          description="撤回后试卷回到你自己的名下，可以继续修改再重新提交，审核流程会从头走一遍。"
          confirmText="撤回"
          busy={busy}
          onClose={() => setConfirming(null)}
          onConfirm={() => call("retract_paper", { p_version_id: versionId }, "已撤回")}
        />
      )}
      {confirming === "delete" && (
        <ConfirmDialog
          title={isTrial ? "删除这份试考卷？" : "删除这份试卷？"}
          description={
            isTrial
              ? attemptCount > 0
                ? `删除这份试考卷会同时删除该卷下全部 ${attemptCount} 场作答与成绩（含进行中的作答），且无法恢复。`
                : "删除后无法恢复。"
              : "删除后无法恢复。已有人考过、或正在审批中的试卷不能删除。"
          }
          confirmText="删除"
          destructive
          busy={busy}
          onClose={() => setConfirming(null)}
          onConfirm={() => call("delete_paper", { p_paper_id: paperId }, "已删除", "/papers")}
        />
      )}
    </div>
  )
}
