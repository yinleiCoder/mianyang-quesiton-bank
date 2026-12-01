// /insights/students 段的导航骨架：班级聚合要 2–3 秒，切页时先给形状。
// 页面内部还有一层 <Suspense>（只围正文、保住筛选条），两者共用同一份骨架。
import { InsightSkeleton } from "@/components/insights/insight-skeleton"

export default function Loading() {
  return <InsightSkeleton />
}
