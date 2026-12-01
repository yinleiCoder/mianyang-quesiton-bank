"use client"

// 子节点掌握度雷达（recharts）。**只由 lazy 外壳动态引入**，避免把 recharts
// 静态打进 /insights 与 /insights/students 的首屏包（同 dashboard 的学校贡献图取舍）。
//
// 只画 mastery != null 的子节点；调用方负责"有值子节点 ≥3 才用雷达"的判据（否则用条形）。
// 0 是合法值（0%~100%），null 不是 —— 传进来之前就该滤掉，别在图上画成 0。
import { useMemo } from "react"
import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from "recharts"

const shortName = (n) => (n && n.length > 7 ? `${n.slice(0, 7)}…` : n ?? "未分类")

export function NodeMasteryRadar({ items = [], name = "掌握度" }) {
  const data = useMemo(
    () =>
      (items ?? [])
        .filter((c) => c.mastery != null)
        .map((c) => ({
          axis: shortName(c.node_name),
          full: c.node_name || "未分类",
          score: Math.round(Number(c.mastery) * 100),
          attempts: Number(c.attempts ?? c.sample_students) || 0,
        })),
    [items]
  )

  if (data.length === 0) return null

  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <RadarChart data={data} outerRadius="70%">
          <PolarGrid stroke="var(--border)" />
          <PolarAngleAxis
            dataKey="axis"
            tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
          />
          <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
          <Tooltip
            formatter={(value, _key, item) => [
              `${value}%（${item?.payload?.attempts ?? 0} 次作答）`,
              item?.payload?.full ?? "掌握度",
            ]}
            contentStyle={{
              background: "var(--popover)",
              border: "1px solid var(--border)",
              color: "var(--popover-foreground)",
              borderRadius: 8,
              fontSize: 12,
            }}
          />
          <Radar
            name={name}
            dataKey="score"
            stroke="var(--primary)"
            fill="var(--primary)"
            fillOpacity={0.25}
            strokeWidth={2}
          />
        </RadarChart>
      </ResponsiveContainer>
    </div>
  )
}
