// 洞察正文的骨架：四块统计 + 两张并排图表 + 趋势块。
// 供页面内的 <Suspense> 与 /insights/students 的 loading.jsx 共用。
// 形状贴近真实内容（等高 h-72），数据到位时不跳版（CLS）。
import { Skeleton } from "@/components/ui/skeleton"

export function InsightSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-live="polite">
      <span className="sr-only">学情数据加载中</span>

      <div className="space-y-2">
        <Skeleton className="h-3 w-64" />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="space-y-2 rounded-xl border px-3 py-2.5">
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-6 w-20" />
              <Skeleton className="h-3 w-24" />
            </div>
          ))}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-72 rounded-xl" />
        <Skeleton className="h-72 rounded-xl" />
      </div>

      <Skeleton className="h-72 rounded-xl" />
      <Skeleton className="h-40 rounded-xl" />
    </div>
  )
}
