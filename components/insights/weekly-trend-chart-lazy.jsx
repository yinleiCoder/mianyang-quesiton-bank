"use client"

// 每周趋势图的懒加载外壳。理由同 dashboard 的学校贡献图：
// recharts 是本站最大的单块依赖，而 ssr:false 只在客户端组件里生效。
// 占位块 h-72 与真实图表等高，避免分块到达时的布局跳动（CLS）。
import dynamic from "next/dynamic"

export const WeeklyTrendChart = dynamic(
  () =>
    import("@/components/insights/weekly-trend-chart").then((m) => m.WeeklyTrendChart),
  {
    ssr: false,
    loading: () => <div className="h-72 w-full animate-pulse rounded-lg bg-muted" />,
  }
)
