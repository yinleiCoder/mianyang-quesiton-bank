// 学生洞察的正文（服务端）：概览 → 科目分布（雷达/条形）→ 薄弱知识点 → 趋势 → 活跃度 → 口径。
//
// 学生自己的页面与教师下钻页共用这一份布局 —— 两处各写一遍，图表与文案迟早会走样。
// 这里**不 import recharts**：两个图表都走 lazy 外壳（ssr:false），首屏包里没有它。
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

export function StudentInsightBody({ insight, days = null }) {
  if (!insight) return null

  const children = insight.children ?? []
  const scored = children.filter((c) => c.mastery != null)
  const lowSample = scored.filter((c) => c.insufficient === true)

  return (
    <div className="space-y-4">
      <InsightOverview
        insight={insight}
        variant="student"
        scopeText={insightScopeText(insight.scope)}
        windowDays={days}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">科目掌握分布</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {scored.length >= 3 ? (
              <>
                <NodeMasteryRadar items={scored} />
                {lowSample.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    样本不足的子节点：{lowSample.map((c) => c.node_name).join("、")}（只作参考）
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
            <CardTitle className="text-sm">薄弱知识点</CardTitle>
          </CardHeader>
          <CardContent>
            <WeakTagRanking tags={insight.tags ?? []} />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">掌握度 / 正确率趋势</CardTitle>
          <p className="text-xs text-muted-foreground">
            按北京时间的自然周（周一起）。掌握度来自 BKT 逐题重放，只统计练习作答；
            没有作答的周留空，不按 0 画。
          </p>
        </CardHeader>
        <CardContent>
          <WeeklyTrendChart rows={insight.trend_weekly ?? []} showMastery />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">练习活跃度</CardTitle>
        </CardHeader>
        <CardContent>
          <ActivityHeatmap days={insight.activity_daily ?? []} />
        </CardContent>
      </Card>

      <InsightCaveats items={insight.caveats ?? []} />
    </div>
  )
}
