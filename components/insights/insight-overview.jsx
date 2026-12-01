// 洞察页顶部的纯 CSS 统计卡 + 两个共用小件（节点条形分布 / 口径说明）。
//
// 为什么不上图表库：这里是四个数字块与若干条进度条，用 div 画既没有首屏依赖，
// 也不会把 366KB 的 recharts 拉进这两个页面的包。真正的图表（雷达 / 趋势）才走 lazy。
//
// 数据形状见 0152 / 0153 的 JSON 契约：
//   学生：overall { mastery, attempts, attempted_items, total_items, coverage, insufficient }
//   班级：aggregate { mastery, sample_students, students_with_data, attempted_items,
//                     total_items, coverage, accuracy, sufficient }
import { accuracyBarColor } from "@/lib/analytics"
import { Badge } from "@/components/ui/badge"
import { cn } from "cn"

// percentText(null) 会把 null 当成 0 算成 "0%" —— 0% 是"全错"，null 是"没数据"，
// 两者不能混（与 lib/accuracy.js 的同一条规矩）。洞察页所有百分比都先过这里。
function pct(value) {
  if (value == null || Number.isNaN(Number(value))) return "—"
  return `${Math.round(Number(value) * 100)}%`
}

function int(value) {
  if (value == null || Number.isNaN(Number(value))) return "—"
  return String(Math.round(Number(value)))
}

/** scope 块 → 人读的范围文案（学生页与班级页共用一份，别两处各拼一遍）。 */
export function insightScopeText(scope) {
  const path =
    Array.isArray(scope?.node_path) && scope.node_path.length > 0
      ? scope.node_path.join(" / ")
      : scope?.node_name
  const base = scope?.node_id ? path || "所选科目" : "全部科目"
  return scope?.tag_name ? `${base} · 知识点：${scope.tag_name}` : base
}

function Tile({ label, value, hint }) {
  return (
    <div className="rounded-xl border bg-card px-3 py-2.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-xl font-semibold tabular-nums">{value}</p>
      {hint ? <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  )
}

export function InsightOverview({ insight, variant = "student", scopeText = "", windowDays = null }) {
  const isClass = variant === "class"
  const agg = (isClass ? insight?.aggregate : insight?.overall) ?? {}
  // 展示口径是**筛选窗口**，不是 BKT 取数窗口：
  //   · 班级契约的顶层 window_days 就是筛选窗口（model.window_days 恒 365，别拿错）；
  //   · 学生契约没有顶层字段，由页面把 filters.days 传进来。
  const days = windowDays ?? insight?.window_days ?? insight?.model?.window_days ?? null
  const mastery = agg.mastery == null ? null : Number(agg.mastery)
  const insufficient = isClass ? agg.sufficient === false : agg.insufficient === true

  const tiles = isClass
    ? [
        {
          label: "班级掌握度",
          value: pct(agg.mastery),
          hint: `${insufficient ? "样本不足，仅供参考" : "BKT 逐题加权"}`,
        },
        {
          label: "有数据学生",
          value: `${int(agg.students_with_data)} / ${int(insight?.class?.student_count)}`,
          hint: `参与聚合 ${int(agg.sample_students)} 人`,
        },
        {
          label: "已练题数 / 题库总量",
          value: `${int(agg.attempted_items)} / ${int(agg.total_items)}`,
          hint: "题目按科目子树统计",
        },
        { label: "覆盖率", value: pct(agg.coverage), hint: "已练题数 ÷ 题库总量" },
        { label: "正确率", value: pct(agg.accuracy), hint: "练习客观题口径" },
      ]
    : [
        {
          label: "总掌握度",
          value: pct(mastery),
          hint: insufficient ? "样本不足，仅供参考" : "BKT 逐题加权",
        },
        {
          label: "已练题数 / 题库总量",
          value: `${int(agg.attempted_items)} / ${int(agg.total_items)}`,
          hint: "题目按科目子树统计",
        },
        { label: "覆盖率", value: pct(agg.coverage), hint: "已练题数 ÷ 题库总量" },
        { label: "练习次数", value: int(agg.attempts), hint: "只统计练习作答" },
      ]

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        {scopeText || "全部科目"}
        {days ? ` · 统计窗口 ${days} 天` : ""}
        {insight?.model?.name ? ` · ${insight.model.name} 模型` : ""}
      </p>
      <div
        className={cn(
          "grid gap-3 sm:grid-cols-2",
          tiles.length >= 5 ? "lg:grid-cols-5" : "lg:grid-cols-4"
        )}
      >
        {tiles.map((t) => (
          <Tile key={t.label} {...t} />
        ))}
      </div>
      {insufficient ? (
        <p className="text-xs text-amber-700">
          {isClass
            ? "有数据的学生不足 5 人：这个聚合只作参考，不下结论。"
            : "这个范围内的作答不足 5 次：掌握度只作参考，不下结论。"}
        </p>
      ) : null}
    </div>
  )
}

/**
 * 子节点掌握度的条形列表：雷达图不够画（有值子节点 < 3）时的退路。
 * items 形状与 insight.children 相同（学生版 insufficient / 班级版 sufficient）。
 */
export function NodeMasteryBars({ items = [], emptyText = "所选范围还没有可对比的子节点。" }) {
  const rows = (items ?? [])
    .filter((c) => c.mastery != null)
    .sort((a, b) => Number(a.mastery) - Number(b.mastery))
  if (rows.length === 0) {
    return <p className="rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">{emptyText}</p>
  }
  return (
    <div className="space-y-2">
      {rows.map((c) => {
        const low = c.insufficient === true || c.sufficient === false
        const sample =
          c.attempts != null
            ? `${int(c.attempts)} 次作答`
            : c.sample_students != null
              ? `${int(c.sample_students)} 名学生`
              : ""
        return (
          <div key={c.node_id ?? c.node_name} className="flex items-center gap-2 text-sm">
            <span className="w-28 shrink-0 truncate" title={c.node_name}>
              {c.node_name || "未分类"}
            </span>
            <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-muted">
              <span
                className={`block h-full rounded-full ${accuracyBarColor(Number(c.mastery))}`}
                style={{ width: `${Math.round(Number(c.mastery) * 100)}%` }}
              />
            </span>
            <span className="w-10 shrink-0 text-right tabular-nums">{pct(c.mastery)}</span>
            <span className="w-20 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
              {sample}
            </span>
            {low ? (
              <Badge variant="outline" className="h-4 shrink-0 px-1 text-[10px] font-normal">
                样本少
              </Badge>
            ) : null}
          </div>
        )
      })}
      <p className="pt-1 text-xs text-muted-foreground">最弱的排在最前面；样本不足的只作参考。</p>
    </div>
  )
}

/** 口径说明（caveats 由 RPC 下发，前端不另写一份阈值）。学生页与班级页共用。 */
export function InsightCaveats({ items = [] }) {
  if (!items?.length) return null
  return (
    <div className="rounded-lg border bg-muted/20 p-3 text-xs text-muted-foreground">
      <p className="font-medium text-foreground">口径说明</p>
      <ul className="mt-1 space-y-1">
        {items.map((c, i) => (
          <li key={i}>· {c}</li>
        ))}
      </ul>
    </div>
  )
}
