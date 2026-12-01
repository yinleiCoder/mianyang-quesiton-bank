// 班级洞察的正文（async Server Component）：等待 class_bkt_insight 的 promise。
//
// **promise 由页面在进入 Suspense 之前创建**（页面内已调用 loadClassBktInsight），
// 这里只 await —— 这样外壳、页头、筛选条先刷出去，2–3 秒的班级聚合不挡首屏。
// 越权（42501）在这里渲染 AccessDenied，不抛给错误边界（那不是"出错"，是正常拦截）。
import { AccessDenied } from "@/components/access-denied"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  InsightCaveats,
  InsightOverview,
  NodeMasteryBars,
  insightScopeText,
} from "@/components/insights/insight-overview"
import { NodeMasteryRadar } from "@/components/insights/node-mastery-radar-lazy"
import { WeeklyTrendChart } from "@/components/insights/weekly-trend-chart-lazy"
import { WeakTagRanking } from "@/components/insights/weak-tag-ranking"
import { ActivityHeatmap } from "@/components/insights/activity-heatmap"
import { StudentMasteryTable } from "@/components/insights/student-mastery-table"

export async function ClassInsightBody({ promise, query = "" }) {
  const { data: insight, denied, error } = await promise
  if (denied) {
    return (
      <AccessDenied
        title="不能查看这个班级的学情"
        description="只有本校、且专业覆盖这个班的教师（或管理员）能看。"
      />
    )
  }
  if (error) throw error
  if (!insight) return null

  const info = insight.class ?? {}
  const children = insight.children ?? []
  const scored = children.filter((c) => c.mastery != null)
  const lowSample = scored.filter((c) => c.sufficient === false)
  const identity = [info.school_name, info.student_count ? `${info.student_count} 人` : null]
    .filter(Boolean)
    .join(" · ")

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline gap-2">
        <h2 className="text-base font-medium">{info.name || "班级"}</h2>
        {identity ? <span className="text-xs text-muted-foreground">{identity}</span> : null}
      </div>

      <InsightOverview
        insight={insight}
        variant="class"
        scopeText={insightScopeText(insight.scope)}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">班级科目掌握分布</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {scored.length >= 3 ? (
              <>
                <NodeMasteryRadar items={scored} name="班级掌握度" />
                {lowSample.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    有数据学生不足 5 人的子节点：{lowSample.map((c) => c.node_name).join("、")}
                    （只作参考）
                  </p>
                )}
              </>
            ) : (
              <NodeMasteryBars
                items={children}
                emptyText="所选范围还没有可对比的子节点掌握度。"
              />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">班级薄弱知识点</CardTitle>
          </CardHeader>
          <CardContent>
            <WeakTagRanking tags={insight.tags ?? []} />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">班级正确率趋势</CardTitle>
          <p className="text-xs text-muted-foreground">
            按北京时间的自然周（周一起）。班级页只画正确率，不做逐周掌握度重放；
            没有作答的周留空，不按 0 画。
          </p>
        </CardHeader>
        <CardContent>
          <WeeklyTrendChart rows={insight.trend_weekly ?? []} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">班级练习活跃度</CardTitle>
        </CardHeader>
        <CardContent>
          <ActivityHeatmap days={insight.activity_daily ?? []} />
        </CardContent>
      </Card>

      <StudentMasteryTable
        students={insight.students ?? []}
        query={query}
        truncated={Boolean(insight.truncated)}
      />

      <InsightCaveats items={insight.caveats ?? []} />
    </div>
  )
}
