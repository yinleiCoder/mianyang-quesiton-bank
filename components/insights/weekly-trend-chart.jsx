"use client"

// 每周趋势（recharts Line）。**只由 lazy 外壳动态引入**。
//
// 两条线共用同一个 0–100% 轴（同一单位，不是双 Y 轴）：
//   · 掌握度：BKT 逐题重放（只有单学生页会算，班级页不传 p_include_mastery_trend）；
//   · 正确率：练习客观题口径。
// **无数据的周留空（null），不画成 0** —— 0% 是"全错"，null 是"没练"。
// X 轴固定补齐最近 12 个北京自然周（周一起）：RPC 若只回有数据的周，
// 直接按数组下标连线会把"隔了一个月"的两周画成相邻，误导性比留空大得多。
import { useMemo } from "react"
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { cn } from "cn"

const WEEKS = 12

function beijingToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date())
}

function addDaysISO(iso, delta) {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + delta)
  return d.toISOString().slice(0, 10)
}

function mondayOf(iso) {
  const day = new Date(`${iso}T00:00:00Z`).getUTCDay() // 0 = 周日
  return addDaysISO(iso, -((day + 6) % 7))
}

function pctOrNull(value) {
  if (value == null || Number.isNaN(Number(value))) return null
  return Math.round(Number(value) * 100)
}

export function buildWeeklySeries(rows, weeks = WEEKS) {
  const byWeek = new Map(
    (rows ?? []).map((r) => [String(r.week_start ?? "").slice(0, 10), r])
  )
  const end = mondayOf(beijingToday())
  const series = []
  for (let i = weeks - 1; i >= 0; i -= 1) {
    const key = addDaysISO(end, -7 * i)
    const row = byWeek.get(key)
    const attempts = Number(row?.attempts) || 0
    series.push({
      week: key.slice(5), // MM-DD，横轴只放得下这么宽
      weekStart: key,
      // 0 次作答时正确率是 0/0，必须留空
      accuracy: attempts > 0 ? pctOrNull(row?.accuracy) : null,
      mastery: pctOrNull(row?.mastery),
    })
  }
  return series
}

export function WeeklyTrendChart({ rows = [], showMastery = false, className }) {
  const data = useMemo(() => buildWeeklySeries(rows), [rows])
  const hasAny = data.some((d) => d.accuracy != null || d.mastery != null)

  if (!hasAny) {
    return (
      <div
        className={cn(
          "flex h-72 items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground",
          className
        )}
      >
        近 {WEEKS} 周还没有练习记录。
      </div>
    )
  }

  return (
    <div className={cn("h-72 w-full", className)}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
          <XAxis
            dataKey="week"
            tick={{ fontSize: 11 }}
            axisLine={false}
            tickLine={false}
            interval="preserveStartEnd"
          />
          <YAxis
            domain={[0, 100]}
            ticks={[0, 25, 50, 75, 100]}
            tickFormatter={(v) => `${v}%`}
            tick={{ fontSize: 11 }}
            width={40}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip
            formatter={(value, name) => [`${value}%`, name]}
            labelFormatter={(label, payload) =>
              payload?.[0]?.payload?.weekStart
                ? `${payload[0].payload.weekStart} 起的一周`
                : label
            }
            contentStyle={{
              background: "var(--popover)",
              border: "1px solid var(--border)",
              color: "var(--popover-foreground)",
              borderRadius: 8,
              fontSize: 12,
            }}
          />
          {/* 单系列（班级页）不需要图例：卡片标题已经点名了这条线 */}
          {showMastery && <Legend wrapperStyle={{ fontSize: 12 }} />}
          {showMastery && (
            <Line
              type="monotone"
              dataKey="mastery"
              name="掌握度"
              stroke="var(--primary)"
              strokeWidth={2}
              dot={{ r: 2.5, strokeWidth: 0, fill: "var(--primary)" }}
              activeDot={{ r: 4 }}
              connectNulls={false}
            />
          )}
          <Line
            type="monotone"
            dataKey="accuracy"
            name="正确率"
            stroke="#059669"
            strokeWidth={2}
            dot={{ r: 2.5, strokeWidth: 0, fill: "#059669" }}
            activeDot={{ r: 4 }}
            connectNulls={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
