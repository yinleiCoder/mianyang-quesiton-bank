"use client"

// 「最该讲的题」右侧的一键成卷入口。条件/候选由服务端面板传入；
// 这里只做候选筛选、禁用原因与弹窗挂载。
import { useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { pickReviewCandidates, reviewDisabledReason } from "@/lib/review-paper"
import { FilePlus2Icon } from "lucide-react"
import { ReviewPaperDialog } from "./review-paper-dialog"

export function CreateReviewPaperButton({
  classId,
  className,
  candidates = [],
  days = 30,
  windowTo = null,
  canCreatePaper = false,
  hasMajorNode = false,
}) {
  const [open, setOpen] = useState(false)
  const { candidates: available, unavailable } = pickReviewCandidates(candidates)
  const reason = reviewDisabledReason({
    canCreatePaper,
    hasMajorNode,
    candidateCount: available.length,
    days,
  })

  if (reason) {
    return (
      <div className="max-w-64 text-right">
        <Button size="sm" variant="outline" disabled title={reason}>
          <FilePlus2Icon className="size-4" /> 用这些错题组一份试考卷
        </Button>
        <p className="mt-1 text-xs leading-snug text-muted-foreground">{reason}</p>
        {canCreatePaper && hasMajorNode && available.length < 3 && days < 90 && (
          <Link
            href={`/classes/${classId}?days=90`}
            className="mt-0.5 inline-block text-xs text-primary underline-offset-2 hover:underline"
          >
            扩大到近 90 天 →
          </Link>
        )}
      </div>
    )
  }

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <FilePlus2Icon className="size-4" /> 用这些错题组一份试考卷
      </Button>
      {open && (
        <ReviewPaperDialog
          classId={classId}
          className={className}
          candidates={available}
          unavailable={unavailable}
          windowTo={windowTo}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}
