// 404 的共用内容：熊猫 + 两个出口。
//
// 根级 404（未匹配 URL）与 (app) 段 404（页面里调 notFound()）共用一份文案，
// 只有外层容器的高度不同：根级要占满整屏，壳内只要占住内容区。
import Link from "next/link"
import { EmptyState } from "@/components/empty-state"
import { PandaIllustration } from "@/components/panda-illustration"
import { Button } from "@/components/ui/button"

export function NotFoundContent({ compact = false }) {
  return (
    <div
      className={
        compact
          ? "flex items-center justify-center py-6"
          : "flex min-h-svh flex-1 items-center justify-center bg-muted/40 p-6"
      }
    >
      <div className="w-full max-w-xl">
        <EmptyState
          illustration={
            <PandaIllustration name="thoughtful" className="size-40" />
          }
          title="页面走丢了"
          description="链接可能已过期，或内容已被移除。可以回工作台继续，或者去登录页重新进入。"
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button nativeButton={false} render={<Link href="/dashboard" />}>
                返回工作台
              </Button>
              <Button
                variant="outline"
                nativeButton={false}
                render={<Link href="/login" />}
              >
                去登录
              </Button>
            </div>
          }
        />
      </div>
    </div>
  )
}
