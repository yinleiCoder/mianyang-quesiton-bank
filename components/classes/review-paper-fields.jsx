// 错题成卷弹窗的卷头参数：标题、时长、每题分值。
// 受控输入；状态仍由父组件持有。
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

export function ReviewPaperFields({
  title,
  onTitleChange,
  duration,
  onDurationChange,
  scoreEach,
  onScoreEachChange,
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <Label htmlFor="review-title">试卷标题</Label>
        <Input
          id="review-title"
          value={title}
          maxLength={120}
          onChange={(e) => onTitleChange(e.target.value)}
          className="mt-1"
        />
      </div>
      <div>
        <Label htmlFor="review-duration">考试时长（分钟）</Label>
        <Input
          id="review-duration"
          type="number"
          min="1"
          max="600"
          value={duration}
          onChange={(e) =>
            onDurationChange(e.target.value === "" ? 30 : Number(e.target.value))
          }
          className="mt-1"
        />
      </div>
      <div>
        <Label htmlFor="review-score">每题分值</Label>
        <Input
          id="review-score"
          type="number"
          min="0.5"
          max="100"
          step="0.5"
          value={scoreEach}
          onChange={(e) =>
            onScoreEachChange(e.target.value === "" ? 3 : Number(e.target.value))
          }
          className="mt-1"
        />
      </div>
    </div>
  )
}
