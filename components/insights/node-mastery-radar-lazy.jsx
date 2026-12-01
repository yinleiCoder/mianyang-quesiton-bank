"use client"

// 子节点掌握度雷达的懒加载外壳。理由同 components/dashboard/school-contribution-chart-lazy.jsx：
// recharts 是本站最大的单块依赖，且 ssr:false 只在客户端组件里生效。
// 占位块 h-72 与真实图表等高，分块到达时不会造成布局跳动（CLS）。
import dynamic from "next/dynamic"

export const NodeMasteryRadar = dynamic(
  () => import("@/components/insights/node-mastery-radar").then((m) => m.NodeMasteryRadar),
  {
    ssr: false,
    loading: () => <div className="h-72 w-full animate-pulse rounded-lg bg-muted" />,
  }
)
