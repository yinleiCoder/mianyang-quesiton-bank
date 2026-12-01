// 练习活跃度热力图（纯 CSS 网格，北京日，按周排列）。
//
// 数据是稀疏的 activity_daily [{ date, attempts }]（近 84 天）；
// 这里补齐成 12 周 × 7 天的网格：缺的日期是 0，不是"没有这一格"——
// 断档本身就是信息。未来的日期留空（不是 0）。
//
// 时区：日界一律按 Asia/Shanghai（库是 UTC，用 date_trunc('day', now()) 会错一天，
// dashboard / 打卡都踩过）。本组件只做展示，不参与任何统计口径。
const WEEKS = 12
const WEEKDAY_LABELS = ["一", "", "三", "", "五", "", "日"]

// 北京时间的今天（YYYY-MM-DD）
function beijingToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date())
}

function addDaysISO(iso, delta) {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + delta)
  return d.toISOString().slice(0, 10)
}

// 所在周的周一
function mondayOf(iso) {
  const day = new Date(`${iso}T00:00:00Z`).getUTCDay() // 0 = 周日
  return addDaysISO(iso, -((day + 6) % 7))
}

// 0 次用底色；其余按数量分四档。单一色相（primary）由浅到深 = 顺序量，
// 不与"正确率"的红黄绿混在同一个视觉系统里。
function cellTone(count) {
  if (count <= 0) return "bg-muted"
  if (count <= 2) return "bg-primary/20"
  if (count <= 5) return "bg-primary/40"
  if (count <= 9) return "bg-primary/60"
  return "bg-primary/80"
}

export function ActivityHeatmap({ days = [] }) {
  const counts = new Map(
    (days ?? []).map((d) => [String(d.date ?? "").slice(0, 10), Number(d.attempts) || 0])
  )
  const today = beijingToday()
  const start = addDaysISO(mondayOf(today), -7 * (WEEKS - 1))

  const cells = []
  let total = 0
  for (let w = 0; w < WEEKS; w += 1) {
    for (let d = 0; d < 7; d += 1) {
      const date = addDaysISO(start, w * 7 + d)
      if (date > today) {
        cells.push({ date, future: true, count: 0 })
        continue
      }
      const count = counts.get(date) ?? 0
      total += count
      cells.push({ date, future: false, count })
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <div className="grid grid-rows-7 gap-1 text-[10px] text-muted-foreground" aria-hidden="true">
          {WEEKDAY_LABELS.map((label, i) => (
            <span key={i} className="flex h-3 items-center justify-end leading-none">
              {label}
            </span>
          ))}
        </div>
        <div className="grid grid-flow-col grid-rows-7 gap-1">
          {cells.map((c) =>
            c.future ? (
              <span key={c.date} className="size-3 rounded-[3px]" aria-hidden="true" />
            ) : (
              <span
                key={c.date}
                className={`size-3 rounded-[3px] ${cellTone(c.count)}`}
                title={`${c.date}：${c.count} 次练习`}
              />
            )
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>近 {WEEKS} 周共 {total} 次练习</span>
        <span className="ml-auto flex items-center gap-1">
          少
          {[0, 2, 5, 9, 10].map((n) => (
            <span key={n} className={`size-3 rounded-[3px] ${cellTone(n)}`} />
          ))}
          多
        </span>
      </div>
    </div>
  )
}
