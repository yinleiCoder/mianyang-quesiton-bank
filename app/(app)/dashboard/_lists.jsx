// 工作台的列表区：学校贡献、最近入库、我的进行中。
// 机械搬迁自 page.jsx，不改行为；数据 loader 仍在 _data.js。
import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { loadCities, loadSchools } from "@/lib/reference-data"
import { WORKBENCH_FILTERS } from "@/lib/question-workbench"
import { contentSummary, qtypeLabel, qtypeShortLabel } from "@/lib/question-model"
import { fmtDate } from "@/lib/format"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { SchoolContributionChart } from "@/components/dashboard/school-contribution-chart-lazy"
import { countByFilter, getMyRows, getRecent, getSchoolStats } from "./_data"

export async function SchoolContributionCard() {
  // 市的切换是纯前端过滤：RPC 仍是全量，市/学校映射用已有的参考数据，图表组件自己算汇总。
  const schoolStats = await getSchoolStats()
  if (!schoolStats) return null
  const supabase = await createClient()
  const [cities, schools] = await Promise.all([
    loadCities(supabase).catch(() => []),
    loadSchools().catch(() => []),
  ])
  const cityBySchool = Object.fromEntries(
    (schools ?? []).map((s) => [s.id, s.city_id])
  )
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">学校贡献</CardTitle>
        <CardDescription>各校教师数与贡献题目数（含下线题），全市共建共享进度</CardDescription>
      </CardHeader>
      <CardContent>
        <SchoolContributionChart
          data={schoolStats}
          cities={cities}
          cityBySchool={cityBySchool}
        />
      </CardContent>
    </Card>
  )
}

export async function RecentCard() {
  const { recent, schoolMap, creatorMap } = await getRecent()
  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardTitle className="text-base">最近入库</CardTitle>
          <Link href="/bank" className="text-xs text-muted-foreground underline-offset-2 hover:underline">
            去题库浏览
          </Link>
        </div>
        <CardDescription>全市最近通过审核的题目（改版入库后仅保留最新版本）</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {recent.length === 0 ? (
          <p className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">
            还没有已入库题目
          </p>
        ) : (
          recent.map((v) => (
            <Link
              key={v.id}
              href={`/bank/${v.question_id}`}
              className="flex items-center gap-3 rounded-lg border px-3 py-2 transition-colors hover:border-primary/50 hover:bg-accent/30"
            >
              <span className="min-w-14 shrink-0">
                <Badge variant="outline" className="px-1.5 py-0 text-xs" title={qtypeLabel(v.qtype)}>
                  {qtypeShortLabel(v.qtype)}
                </Badge>
              </span>
              <span className="min-w-0 flex-1 truncate text-sm">{contentSummary(v.content)}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {schoolMap.get(v.question?.school_id) ?? ""}
                {creatorMap.get(v.created_by) ? ` · ${creatorMap.get(v.created_by)}` : " · 已注销"} · {fmtDate(v.published_at)}
              </span>
            </Link>
          ))
        )}
      </CardContent>
    </Card>
  )
}

export async function MyInflightCard() {
  const rows = await getMyRows()
  const stat = countByFilter(rows)
  const myInflight = rows
    .filter((r) => WORKBENCH_FILTERS.find((f) => f.key === "pending").match(r.displayState))
    .slice(0, 3)
  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardTitle className="text-base">我的进行中</CardTitle>
          <Link href="/questions" className="text-xs text-muted-foreground underline-offset-2 hover:underline">
            全部题目
          </Link>
        </div>
        <CardDescription>
          审核中的提交可撤回；被退回的按意见修改后重新提交即全链重审。
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {myInflight.length === 0 ? (
          <p className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">
            当前没有审核中的题目
          </p>
        ) : (
          myInflight.map((r) => {
            const chip = r.displayState === "pending_group" ? "组长审核中" : "专家审核中"
            return (
              <Link
                key={r.question.id}
                href="/questions"
                className="flex items-center gap-3 rounded-lg border px-3 py-2 transition-colors hover:border-primary/50 hover:bg-accent/30"
              >
                <Badge className={`shrink-0 ${r.displayState === "pending_group" ? "bg-amber-100 text-amber-700" : "bg-orange-100 text-orange-700"}`}>
                  {chip}
                </Badge>
                <span className="min-w-0 flex-1 truncate text-sm">{r.summary || "（题干为空）"}</span>
                <span className="shrink-0 text-xs text-muted-foreground">v{r.shownVersion?.version_no ?? ""}</span>
              </Link>
            )
          })
        )}
        {stat.returned > 0 && (
          <Link href="/questions?status=returned" className="text-xs text-rose-600 underline-offset-2 hover:underline">
            还有 {stat.returned} 道被退回的题目等待按意见修改 →
          </Link>
        )}
      </CardContent>
    </Card>
  )
}
