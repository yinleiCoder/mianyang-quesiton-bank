// 薄弱知识点排行（纯 CSS 条形）：掌握度从低到高，学生页与班级页共用。
//
// 阈值配色复用 lib/analytics.js 的 accuracyBarColor（<50% 红 / <75% 黄 / 其余绿）——
// 那是"一个知识点要不要关注"的线，与单题高危题的 HIGH_ERROR_RATE 刻意不同（见其注释）。
//
// 样本不足（insufficient）不隐藏、不重排成 0：BKT 给了值，但样本 <5 次时只作参考。
// 直接丢掉会让"练得少的知识点"整块消失，反而看不出薄弱面。
import { accuracyBarColor } from "@/lib/analytics"
import { Badge } from "@/components/ui/badge"

function pct(value) {
  if (value == null || Number.isNaN(Number(value))) return "—"
  return `${Math.round(Number(value) * 100)}%`
}

export function WeakTagRanking({ tags = [], limit = 8 }) {
  const rows = [...(tags ?? [])]
    .filter((t) => t.mastery != null)
    .sort(
      (a, b) =>
        Number(a.mastery) - Number(b.mastery) ||
        (Number(b.attempts) || 0) - (Number(a.attempts) || 0)
    )
    .slice(0, limit)

  if (rows.length === 0) {
    return (
      <p className="rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">
        所选范围内还没有带知识点的练习作答。
      </p>
    )
  }

  return (
    <div className="space-y-2">
      {rows.map((t) => (
        <div key={t.tag_id} className="flex items-center gap-2 text-sm">
          <span className="w-32 shrink-0 truncate" title={t.tag_name}>
            {t.tag_name || "未命名知识点"}
          </span>
          <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-muted">
            <span
              className={`block h-full rounded-full ${accuracyBarColor(Number(t.mastery))}`}
              style={{ width: `${Math.round(Number(t.mastery) * 100)}%` }}
            />
          </span>
          <span className="w-10 shrink-0 text-right tabular-nums">{pct(t.mastery)}</span>
          <span className="w-16 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
            {Number(t.attempts) || 0} 次
          </span>
          {t.insufficient ? (
            <Badge variant="outline" className="h-4 shrink-0 px-1 text-[10px] font-normal">
              样本少
            </Badge>
          ) : null}
        </div>
      ))}
      <p className="pt-1 text-xs text-muted-foreground">
        最弱的排在最前面；样本不足 5 次的知识点仅供参考，不作为结论。
      </p>
    </div>
  )
}
