"use client"

// 班级错题 → 试考卷草稿。一次原子 RPC 完成建卷/填题/可选同类题；
// 这里只负责勾选、参数与错误提示，不自己拼卷面载荷。
import { useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import {
  buildReviewPaperArgs,
  defaultReviewTitle,
  friendlyReviewPaperError,
  reviewSelectionSummary,
} from "@/lib/review-paper"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { FilePlus2Icon } from "lucide-react"
import { ReviewPaperFields } from "./review-paper-fields"
import { ReviewQuestionRow } from "./review-question-row"

export function ReviewPaperDialog({
  classId,
  className,
  candidates = [],
  unavailable = 0,
  windowTo = null,
  onClose,
}) {
  const router = useRouter()
  const [selected, setSelected] = useState(() => new Set(candidates.map((q) => q.question_id)))
  const [title, setTitle] = useState(() => defaultReviewTitle(className, windowTo || new Date()))
  const [duration, setDuration] = useState(30)
  const [scoreEach, setScoreEach] = useState(3)
  const [includeSimilar, setIncludeSimilar] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const summary = reviewSelectionSummary(candidates, selected, scoreEach)

  function toggle(id) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function create() {
    if (busy) return
    if (selected.size === 0) {
      setError("至少选 1 道题")
      return
    }
    setBusy(true)
    setError("")
    try {
      const args = buildReviewPaperArgs({
        classId,
        selectedIds: [...selected],
        title,
        durationMinutes: duration,
        scoreEach,
        includeSimilar,
      })
      const supabase = createClient()
      const { data, error: rpcError } = await supabase.rpc(
        "create_review_paper_from_questions",
        args
      )
      if (rpcError) {
        const message = friendlyReviewPaperError(rpcError)
        setError(message)
        toast.error(message)
        setBusy(false)
        return
      }
      if (!data?.version_id) {
        throw new Error("组卷结果缺少版本号，请先到「组卷库 → 我的试卷」确认是否已生成")
      }
      const itemCount = Number(data?.item_count ?? 0)
      const similarAdded = Number(data?.similar_added ?? 0)
      toast.success(
        `已生成试考卷草稿：${itemCount} 题${similarAdded > 0 ? `（含 ${similarAdded} 道同类题）` : ""}`
      )
      if (Array.isArray(data?.skipped) && data.skipped.length > 0) {
        toast.warning(`${data.skipped.length} 道题已下线，已跳过`)
      }
      onClose()
      router.push(`/papers/edit/${data.version_id}`)
    } catch (e) {
      const message = e?.message || "组卷失败，请稍后重试"
      setError(
        `${message}；如果不确定是否已生成，请先到「组卷库 → 我的试卷」确认再重试`
      )
      toast.error(message)
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(next) => { if (!next && !busy) onClose() }}>
      <DialogContent className="sm:max-w-2xl" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FilePlus2Icon className="size-4" /> 用这些错题组一份试考卷
          </DialogTitle>
          <DialogDescription>
            生成的是可编辑的试考卷草稿；不走两级审核，发布后全市学生可在客户端试考库看到。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <ReviewPaperFields
            title={title}
            onTitleChange={setTitle}
            duration={duration}
            onDurationChange={setDuration}
            scoreEach={scoreEach}
            onScoreEachChange={setScoreEach}
          />

          <div>
            <div className="mb-1 flex items-center justify-between text-sm">
              <span className="font-medium">选中的错题</span>
              <span className="text-xs text-muted-foreground">
                已选 {summary.count} 题 · 合计 {summary.total} 分
              </span>
            </div>
            <div className="max-h-72 overflow-y-auto rounded-lg border">
              {candidates.map((q) => (
                <ReviewQuestionRow
                  key={q.question_id}
                  question={q}
                  selected={selected.has(q.question_id)}
                  onToggle={toggle}
                />
              ))}
            </div>
            {unavailable > 0 && (
              <p className="mt-1 text-xs text-muted-foreground">
                另有 {unavailable} 道题已下线，未列入可选范围。
              </p>
            )}
          </div>

          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4"
              checked={includeSimilar}
              onChange={(e) => setIncludeSimilar(e.target.checked)}
              disabled={busy}
            />
            <span>
              为每道错题再加 1 道同类题（同题型、难度相近，可在编辑器中删除）
            </span>
          </label>

          <p className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            试考卷不走两级审核；发布后全市学生可见；试考成绩不进正式排行与班级学情。
          </p>
          {error && <p className="text-xs text-rose-600">{error}</p>}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button onClick={create} disabled={busy || summary.count === 0}>
            {busy ? "生成中…" : `生成草稿（${summary.count} 题 · ${summary.total} 分）`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
