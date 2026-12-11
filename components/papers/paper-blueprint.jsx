// 试卷蓝图（只读细目表）：题型 × 知识点 × 难度 × 分值。
// 纯展示；数据来自 0171 paper_blueprint（不含 content/答案）。
// 可被 Server Component 与 Client Component 共用。
import { buildPaperBlueprint } from "@/lib/paper-blueprint"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { AlertTriangleIcon } from "lucide-react"

export function PaperBlueprint({ data }) {
  if (!data || !Array.isArray(data.items) || data.items.length === 0) {
    return (
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">试卷蓝图（细目表）</CardTitle>
        </CardHeader>
        <CardContent className="py-4 text-sm text-muted-foreground">
          这份试卷还没有题项，暂时没有蓝图。
        </CardContent>
      </Card>
    )
  }

  const blueprint = buildPaperBlueprint(data)
  const gap = blueprint.scoreGap

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">试卷蓝图（细目表）</CardTitle>
        <CardDescription>
          题型、知识点与难度覆盖；按卷内钉住的版本统计，不显示题目内容与答案。
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="secondary">共 {blueprint.itemCount} 题</Badge>
          <Badge variant="secondary">满分 {blueprint.totalScore}</Badge>
          {blueprint.targetScore != null && (
            <Badge variant="outline">目标 {blueprint.targetScore}</Badge>
          )}
          {blueprint.byDifficulty.map((row) => (
            <Badge key={row.difficulty} variant="outline">
              {row.label} {row.count}
            </Badge>
          ))}
        </div>

        {gap != null && Math.abs(gap) > 0.009 && (
          <p className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
            卷面合计 {blueprint.totalScore} 分，与设定的目标 {blueprint.targetScore} 分相差{" "}
            {gap} 分。
          </p>
        )}

        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="py-1.5 pr-3 font-medium">知识点</th>
                <th className="w-14 py-1.5 text-right font-medium">易</th>
                <th className="w-14 py-1.5 text-right font-medium">中</th>
                <th className="w-14 py-1.5 text-right font-medium">难</th>
                <th className="w-16 py-1.5 text-right font-medium">合计</th>
                <th className="w-16 py-1.5 text-right font-medium">分值</th>
              </tr>
            </thead>
            <tbody>
              {blueprint.byTag.map((row) => (
                <tr key={row.tag_id} className="border-b last:border-b-0">
                  <td className="py-1.5 pr-3">
                    <span className="line-clamp-2">{row.tag_name}</span>
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{row.by_difficulty[1] || "—"}</td>
                  <td className="py-1.5 text-right tabular-nums">{row.by_difficulty[2] || "—"}</td>
                  <td className="py-1.5 text-right tabular-nums">{row.by_difficulty[3] || "—"}</td>
                  <td className="py-1.5 text-right font-medium tabular-nums">{row.count}</td>
                  <td className="py-1.5 text-right tabular-nums">{row.score}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {blueprint.byTag.length === 0 && (
          <p className="text-xs text-muted-foreground">
            卷内题目没有知识点标签，暂时给不出覆盖矩阵；建议回题库补标签后再看。
          </p>
        )}
        {blueprint.untagged > 0 && (
          <p className="text-xs text-muted-foreground">
            另有 {blueprint.untagged} 道题没有知识点标签，未计入矩阵。
          </p>
        )}

        <div>
          <p className="text-xs font-medium text-muted-foreground">题型分布</p>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {blueprint.byQtype.map((row) => (
              <Badge key={row.qtype} variant="outline" className="font-normal">
                {row.label} {row.count} 题 · {row.score} 分
              </Badge>
            ))}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
