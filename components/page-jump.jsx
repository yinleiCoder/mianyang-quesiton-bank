"use client"

// 分页器中央的「第 [n] / N 页」——输入页码后回车或点「跳转」直接跳过去。
//
// 三条刻意的写法：
// 1. 草稿页码在**渲染期间**跟着 prop 同步（不用 useEffect）；**不在 blur 时重置**——
//    点「跳转」会先触发 mousedown→blur，blur 重置会把刚输入的页码吃掉。
// 2. 提交按钮不可省：iOS 的数字键盘没有回车/Go 键，没有它就只能靠上一页/下一页翻。
// 3. 目标 URL 从 baseHref 派生（删掉 page 再按需补），不使用 useSearchParams——
//    Next 16 下它会触发 Suspense/预渲染的坑。
import { useState } from "react"
import { useRouter } from "next/navigation"
import { Input } from "@/components/ui/input"

export function PageJump({ page, totalPages, baseHref }) {
  const router = useRouter()
  const [draft, setDraft] = useState(String(page))
  const [lastPage, setLastPage] = useState(page)

  // prop 变化（上一页/下一页点了之后）把草稿拉回当前页
  if (page !== lastPage) {
    setLastPage(page)
    setDraft(String(page))
  }

  const max = Math.max(1, totalPages)

  function handleSubmit(e) {
    e.preventDefault()
    const parsed = Number.parseInt(draft, 10)
    if (!Number.isFinite(parsed)) {
      setDraft(String(page))
      return
    }
    const target = Math.min(Math.max(parsed, 1), max)
    setDraft(String(target))
    if (target === page) return
    const [path, search = ""] = baseHref.split("?")
    const params = new URLSearchParams(search)
    params.delete("page")
    if (target > 1) params.set("page", String(target))
    const qs = params.toString()
    router.push(qs ? `${path}?${qs}` : path)
  }

  return (
    <form onSubmit={handleSubmit} className="flex items-center gap-1.5 text-sm text-muted-foreground">
      <span>第</span>
      <Input
        value={draft}
        onChange={(e) => setDraft(e.target.value.replace(/\D/g, ""))}
        onFocus={(e) => e.target.select()}
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        aria-label={`输入页码，共 ${max} 页`}
        className="h-9 w-14 px-1 text-center tabular-nums"
      />
      <span>/ {max} 页</span>
      <button
        type="submit"
        aria-label="跳转到该页"
        className="inline-flex h-9 items-center rounded-lg border border-input bg-background px-2 text-sm hover:bg-accent"
      >
        跳转
      </button>
    </form>
  )
}
