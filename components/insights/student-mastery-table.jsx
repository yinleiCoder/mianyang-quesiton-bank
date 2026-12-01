// 班级洞察里的学生表：一行一个学生，掌握度从低到高（要补的排前面），
// 点姓名下钻到单学生洞察。下钻链接带上当前的 class / node / tag / days，
// 下钻页的「返回」才能落回同一份筛选，而不是一张重新开始的面板。
//
// 数据来自 0153 的 students[]。无数据（mastery 为 null）排最后、显示「—」：
// 0% 是"练了全错"，null 是"没练过"，不能共用同一个 0。
import Link from "next/link"
import { fmtDateTime24 } from "@/lib/format"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"

function pct(value) {
  if (value == null || Number.isNaN(Number(value))) return "—"
  return `${Math.round(Number(value) * 100)}%`
}

function drillHref(userId, query) {
  const base = `/insights/students/${userId}`
  return query ? `${base}?${query}` : base
}

export function StudentMasteryTable({ students = [], query = "", truncated = false }) {
  const rows = [...(students ?? [])].sort((a, b) => {
    // RPC 已经按掌握度升序给（无数据在后）；这里只兜一层 null 排序，保持其余相对顺序
    const av = a.mastery == null ? null : Number(a.mastery)
    const bv = b.mastery == null ? null : Number(b.mastery)
    if (av == null && bv == null) return 0
    if (av == null) return 1
    if (bv == null) return -1
    return av - bv
  })

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">
          学生掌握度
          <span className="ml-2 font-normal text-muted-foreground">
            {rows.length} 人 · 按掌握度从低到高
            {truncated ? "（仅显示前 200 人）" : ""}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        {rows.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            这个范围里还没有可汇总的学生作答。
          </p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>姓名</TableHead>
                  <TableHead className="text-right">掌握度</TableHead>
                  <TableHead className="text-right">覆盖率</TableHead>
                  <TableHead className="text-right">正确率</TableHead>
                  <TableHead className="text-right">练习次数</TableHead>
                  <TableHead>最近练习</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((s) => (
                  <TableRow key={s.user_id}>
                    <TableCell className="font-medium">
                      <Link href={drillHref(s.user_id, query)} className="hover:underline">
                        {s.name || "（未填姓名）"}
                      </Link>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {pct(s.mastery)}
                      {s.insufficient ? (
                        <Badge
                          variant="outline"
                          className="ml-1.5 h-4 px-1 text-[10px] font-normal"
                        >
                          样本少
                        </Badge>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{pct(s.coverage)}</TableCell>
                    <TableCell className="text-right tabular-nums">{pct(s.accuracy)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {Number(s.attempts) || 0}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {fmtDateTime24(s.last_at) || "从未"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
