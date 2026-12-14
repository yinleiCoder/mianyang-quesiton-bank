import Link from "next/link"
import { SCOPE_KEYS, SCOPE_LABELS, analyticsQueryString } from "@/lib/analytics"
import { ClassScopePicker } from "@/components/analytics/class-scope-picker"

// 全班 / 全校 / 全市 / 全省四个口径的切换（外加教师可见的班级选择）。
//
// 用 <Link> 而不是 Tabs 组件：全站的页签都是"换 URL = 换数据"（服务端按新参数重新装配），
// 这样刷新、分享、后退都成立（与 /papers、/questions/reports 的页签同一套做法）。
//
// 讲评模式复用同一套：传 baseHref（落点是 /lecture/paper/[id]）与 extraQuery
// （还要带上当前屏号 i、答案显隐 reveal）。不传时与原先的试题分析页逐字节一致。
//
// allowedScopes：教师看试题分析/讲评时只给「全班 / 全校」（0173 限本校）；
// 排行榜仍传四档。班级选择在 0173 起是学校→班级级联（ClassScopePicker）。
export function ScopeTabs({
  paperId,
  baseHref,
  tab,
  scope,
  classId,
  classes = [],
  schools = [],
  activeClassId = null,
  extraQuery = {},
  allowedScopes = SCOPE_KEYS,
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
  const scopes = SCOPE_KEYS.filter((key) => allowedScopes.includes(key))

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {scopes.map((key) => (
          <Link
            key={key}
            href={hrefFor(analyticsQueryString({ tab, scope: key, classId }))}
            aria-current={key === scope ? "page" : undefined}
            className={chip(key === scope)}
          >
            {SCOPE_LABELS[key]}
          </Link>
        ))}
      </div>

      {/* 教师/管理员的班级选择：学校 → 班级级联（教师固定本校；管理员可先选校） */}
      {scope === "class" && schools.length > 0 && classes.length > 0 && (
        <ClassScopePicker
          baseHref={base}
          tab={tab}
          classId={activeClassId ?? classId}
          classes={classes}
          schools={schools}
          extraQuery={extraQuery}
        />
      )}
    </div>
  )
}
