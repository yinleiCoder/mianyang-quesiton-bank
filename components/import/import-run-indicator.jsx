"use client"

// 全局「AI 解析中」指示器：跑批循环挂在 lib/import-runner.js 的单例上，
// 用户站内切到别的页面后仍然在跑——这个角标负责让人知道它还在跑、跑到了哪。
// 点击回到 AI 解析页（/questions/import）。
//
// 只在「有任务在跑且当前不在解析页」时出现；解析页自己有完整的状态行。

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useSyncExternalStore } from "react"
import { Loader2Icon } from "lucide-react"
import { getRunnerSnapshot, getServerRunnerSnapshot, subscribeRunner } from "@/lib/import-runner"

export function ImportRunIndicator() {
  // 必须消费 hook 返回的快照：React Compiler 会把 render 里的 listRunners() 缓存住，
  // 通知来了也不会更新（见 lib/import-runner.js 顶部第 2 条）。
  const snap = useSyncExternalStore(subscribeRunner, getRunnerSnapshot, getServerRunnerSnapshot)
  const pathname = usePathname()
  const runners = snap.runners
  if (runners.length === 0) return null
  if (pathname?.startsWith("/questions/import")) return null

  const first = runners[0]
  const extra = runners.length > 1 ? ` 等 ${runners.length} 个任务` : ""
  const progress = first.total
    ? ` · ${Math.min(Number(first.done ?? 0), first.total)}/${first.total} 页`
    : ""

  return (
    <Link
      href="/questions/import"
      className="fixed bottom-4 right-4 z-40 flex max-w-[min(92vw,22rem)] items-center gap-2 rounded-full border bg-card px-3 py-2 text-xs shadow-md transition-colors hover:bg-muted print:hidden"
      title="AI 解析仍在后台运行：点这里回到解析页"
    >
      <Loader2Icon className="size-3.5 shrink-0 animate-spin text-primary" />
      <span className="truncate">
        AI 解析中{extra} · {first.status || "准备中"}
        {progress}
      </span>
    </Link>
  )
}
