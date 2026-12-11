"use client"

// 学校贡献图表（管理端）：每校 教师数 / 题目数 分组柱状图。
// 数据由服务端 school_contribution_stats RPC 拉取后透传（纯 props，无客户端请求）。
//
// 2026-12-11：
//   · 增加「市」切换（前端过滤，RPC 仍返回全量）；
//   · Y 轴按最大值动态给宽度并做紧凑格式化 —— 原来的固定 width=30 会把 4~5 位数截断。
import { useMemo, useState } from "react"
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { cn } from "cn"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

const shortName = (n) => (n && n.length > 7 ? `${n.slice(0, 7)}…` : n ?? "")

// 紧凑刻度：10000 → 1万，1500 → 1.5k，999 → 999。
const compactNumber = (value) => {
  const n = Number(value) || 0
  if (Math.abs(n) >= 10000) {
    return `${Number((n / 10000).toFixed(1))}万`
  }
  if (Math.abs(n) >= 1000) {
    return `${Number((n / 1000).toFixed(1))}k`
  }
  return String(n)
}

export function SchoolContributionChart({ data, cities = [], cityBySchool = {}, className }) {
  const [cityId, setCityId] = useState("ALL")

  const rows = useMemo(
    () =>
      (data ?? [])
        .map((r) => ({
          ...r,
          teacher_count: Number(r.teacher_count),
          question_count: Number(r.question_count),
        }))
        .filter((r) => cityId === "ALL" || cityBySchool[r.school_id] === cityId),
    [data, cityId, cityBySchool]
  )

  const totals = useMemo(
    () => ({
      schools: rows.length,
      teachers: rows.reduce((a, r) => a + r.teacher_count, 0),
      questions: rows.reduce((a, r) => a + r.question_count, 0),
    }),
    [rows]
  )

  // Y 轴宽度跟着最大刻度的字符数走：固定 30px 是之前 4~5 位数被截断的原因。
  const yAxisWidth = useMemo(() => {
    const max = rows.reduce(
      (m, r) => Math.max(m, r.teacher_count, r.question_count),
      0
    )
    return Math.max(40, compactNumber(max).length * 9 + 10)
  }, [rows])

  const cityOptions = useMemo(() => {
    const byId = new Map()
    for (const c of cities ?? []) byId.set(c.id, c)
    // 没有市字典时从行里的 city 字段兜底（RPC 目前不返回，但以后加了也不用改这里）
    for (const r of data ?? []) {
      if (r.city_id && !byId.has(r.city_id)) {
        byId.set(r.city_id, { id: r.city_id, name: r.city_name ?? r.city_id })
      }
    }
    return [...byId.values()].sort((a, b) =>
      String(a.name).localeCompare(String(b.name), "zh-Hans-CN")
    )
  }, [cities, data])

  const all = data ?? []
  // 学校→市映射缺失（loadSchools 失败）时隐藏市选择器，避免选了市却把整张图筛空
  const hasCityMap = Object.keys(cityBySchool ?? {}).length > 0

  if (all.length === 0) {
    return (
      <p className={cn("rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground", className)}>
        暂无学校数据（学校启用后此处展示各校贡献）
      </p>
    )
  }

  return (
    <div className={cn("space-y-3", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {hasCityMap && (
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">市</span>
            <Select value={cityId} onValueChange={setCityId}>
              <SelectTrigger className="h-8 w-40">
                <SelectValue placeholder="全部市" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">全部市</SelectItem>
                {cityOptions.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <span className="text-xs text-muted-foreground">
          {totals.schools} 所启用学校 · 教师 {totals.teachers} 人 · 题目 {totals.questions} 道
        </span>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">
          该市暂无启用学校
        </p>
      ) : (
        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ top: 4, right: 4, bottom: 0 }} barCategoryGap="26%">
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
              <XAxis
                dataKey="name"
                tick={{ fontSize: 11 }}
                tickFormatter={shortName}
                interval={0}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fontSize: 11 }}
                width={yAxisWidth}
                tickFormatter={compactNumber}
                axisLine={false}
                tickLine={false}
              />
              {/* Tooltip 默认取 Bar 的 name prop（"教师数"/"题目数"），不要用 formatter 按 dataKey 重映射 */}
              <Tooltip
                cursor={{ fill: "var(--accent)", opacity: 0.4 }}
                contentStyle={{ borderRadius: 8, fontSize: 12 }}
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="teacher_count" name="教师数" fill="#2563eb" maxBarSize={40} radius={[4, 4, 0, 0]} />
              <Bar dataKey="question_count" name="题目数" fill="#059669" maxBarSize={40} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  )
}
