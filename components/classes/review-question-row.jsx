// 错题成卷弹窗里的一行候选：勾选态、题型、错误率、作答人数、题干摘要。
import { qtypeLabel } from "@/lib/question-model"
import { Badge } from "@/components/ui/badge"
import { CheckIcon } from "lucide-react"

function percent(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return "—"
  return `${Math.round(n * 100)}%`
}

export function ReviewQuestionRow({ question, selected, onToggle }) {
  return (
    <button
      type="button"
      onClick={() => onToggle(question.question_id)}
      className={`flex w-full items-start gap-2 border-b px-3 py-2 text-left text-sm last:border-b-0 ${
        selected ? "bg-primary/5" : "hover:bg-muted/40"
      }`}
    >
      <span
        className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border ${
          selected ? "border-primary bg-primary text-primary-foreground" : "border-input"
        }`}
      >
        {selected && <CheckIcon className="size-3" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline" className="px-1.5 py-0 text-xs">
            {qtypeLabel(question.qtype)}
          </Badge>
          <span className="font-medium text-rose-600 tabular-nums">
            {percent(question.error_rate)}
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {question.attempts} 人作答
          </span>
        </span>
        <span className="mt-0.5 block truncate text-muted-foreground">
          {question.stem_text || "（无题干摘要）"}
        </span>
      </span>
    </button>
  )
}
