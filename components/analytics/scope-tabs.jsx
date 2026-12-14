import Link from "next/link"
import { SCOPE_KEYS, SCOPE_LABELS, analyticsQueryString } from "@/lib/analytics"

// 全班 / 全校 / 全市 / 全省四个口径的切换（外加教师可见的班级切换）。
//
// 用 <Link> 而不是 Tabs 组件：全站的页签都是"换 URL = 换数据"（服务端按新参数重新装配），
// 这样刷新、分享、后退都成立（与 /papers、/questions/reports 的页签同一套做法）。
//
// 讲评模式复用同一套：传 baseHref（落点是 /lecture/paper/[id]）与 extraQuery
// （还要带上当前屏号 i、答案显隐 reveal）。不传时与原先的试题分析页逐字节一致。
export function ScopeTabs({
  paperId,
  baseHref,
  scope,
  classId,
  classes = [],
  activeClassId = null,
  extraQuery = {},
}) {
  const base = baseHref ?? `/papers/${paperId}/board`
  // analyticsQueryString 只认识 tab / scope / class；i / reveal 这类页面私有参数由这里并入。
  // 空值不落参：i=0（开场屏）与 reveal=false 不必写进地址栏。
  const hrefFor = (qs) => {
    const sp = new URLSearchParams(qs)
    for (const [k, v] of Object.entries(extraQuery)) {
      if (v !== null && v !== undefined && v !== "") sp.set(k, String(v))
    }
    const out = sp.toString()
    return out ? `${base}?${out}` : base
  }
  const chip = (active) =>
    `rounded-full px-3 py-1 text-sm transition-colors ${
      active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-muted/60"
    }`

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {SCOPE_KEYS.map((key) => (
          <Link
            key={key}
            href={hrefFor(analyticsQueryString({ scope: key, classId }))}
            aria-current={key === scope ? "page" : undefined}
            className={chip(key === scope)}
          >
            {SCOPE_LABELS[key]}
          </Link>
        ))}
      </div>

      {/* 教师名下有多个班时给一排班级切换；只有一个班就不渲染（没得选，白占一行） */}
      {scope === "class" && classes.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">班级</span>
          {classes.map((c) => (
            <Link
              key={c.class_id}
              href={hrefFor(analyticsQueryString({ scope: "class", classId: c.class_id }))}
              aria-current={c.class_id === activeClassId ? "page" : undefined}
              className={`rounded-full px-2.5 py-0.5 transition-colors ${
                c.class_id === activeClassId
                  ? "bg-foreground text-background"
                  : "bg-muted text-muted-foreground hover:bg-muted/60"
              }`}
            >
              {c.class_name}
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
