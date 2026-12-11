// 工作台通用展示件：统计卡、骨架、卡片内链接。
// 机械搬迁自 page.jsx，不改行为；页面结构由 page.jsx 组合。
import Link from "next/link"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { ChevronRightIcon } from "lucide-react"

export function StatCard({ href, icon: Icon, label, value, sub, tone = "default" }) {
  const body = (
    <Card className="h-full transition-colors hover:border-primary/50">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-sm text-muted-foreground">
          <Icon className="size-4" />
          {label}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 pb-4">
        <p className={`text-3xl font-semibold tracking-tight ${tone === "primary" ? "text-primary" : ""}`}>
          {value}
        </p>
        {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
      </CardContent>
    </Card>
  )
  if (!href) return body
  return (
    <Link href={href} className="block">
      {body}
    </Link>
  )
}

// 骨架与 StatCard 同结构同高，避免数字到位时整行跳动
export function StatCardSkeleton() {
  return (
    <Card className="h-full">
      <CardHeader className="pb-2">
        <div className="h-4 w-24 animate-pulse rounded bg-muted" />
      </CardHeader>
      <CardContent className="space-y-2 pb-4">
        <div className="h-8 w-20 animate-pulse rounded bg-muted" />
        <div className="h-3 w-32 animate-pulse rounded bg-muted" />
      </CardContent>
    </Card>
  )
}

export function SectionSkeleton({ lines = 3 }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="h-4 w-24 animate-pulse rounded bg-muted" />
        <div className="h-3 w-48 animate-pulse rounded bg-muted" />
      </CardHeader>
      <CardContent className="space-y-2">
        {Array.from({ length: lines }).map((_, i) => (
          <div key={i} className="h-10 animate-pulse rounded-lg bg-muted" />
        ))}
      </CardContent>
    </Card>
  )
}

export function CardLink({ href, children }) {
  return (
    <Link
      href={href}
      className="flex items-center justify-between rounded-lg border border-input bg-background px-3 py-2 text-sm transition-colors hover:bg-accent"
    >
      {children}
      <ChevronRightIcon className="size-4 text-muted-foreground" />
    </Link>
  )
}
