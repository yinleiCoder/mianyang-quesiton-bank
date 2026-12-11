// 工作台的统计卡：题库/我的题目/待我审核/平台规模。
// 机械搬迁自 page.jsx，不改行为；数据 loader 仍在 _data.js。
import Link from "next/link"
import { WORKBENCH_FILTERS } from "@/lib/question-workbench"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { FileTextIcon, GraduationCapIcon, InboxIcon, LibraryBigIcon } from "lucide-react"
import { StatCard } from "./_widgets"
import {
  countByFilter,
  getAdminStats,
  getBankCount,
  getMyRows,
  getMyWaiting,
  getPlatformStats,
} from "./_data"

export async function BankCountCard() {
  const count = await getBankCount()
  return (
    <StatCard
      href="/bank"
      icon={LibraryBigIcon}
      label="全市题库"
      value={count}
      sub="已入库、全市可见的题目总数"
      tone="primary"
    />
  )
}

export async function MyQuestionsCard() {
  const rows = await getMyRows()
  const stat = countByFilter(rows)
  const countText = WORKBENCH_FILTERS.filter((f) => f.key !== "all" && stat[f.key] > 0)
    .map((f) => `${f.label} ${stat[f.key]}`)
    .join(" · ")
  return (
    <StatCard
      href="/questions"
      icon={FileTextIcon}
      label="我的题目"
      value={rows.length}
      sub={rows.length ? countText : "去出第一题"}
    />
  )
}

export async function WaitingCard({ isApprover }) {
  const myWaiting = await getMyWaiting()
  return (
    <StatCard
      href={isApprover ? "/review" : undefined}
      icon={InboxIcon}
      label="待我审核"
      value={myWaiting}
      sub={isApprover ? "审批收件箱中的等待任务" : "被任命为组长/专家后此处可见"}
    />
  )
}

export async function AdminScaleCard() {
  const s = await getAdminStats()
  return (
    <StatCard
      // 这张卡的副标题最常被看的是「待指派任务」，点进去应该去处理，而不是去题库
      href="/review"
      icon={GraduationCapIcon}
      label="平台规模"
      value={`${s.schools} 校 / ${s.users} 人`}
      sub={`${s.nodes} 个科目节点 · ${s.tags} 个标签 · ${s.unassigned} 个待指派任务`}
    />
  )
}

// 平台规模：所有角色都能看到同一组数字（与上面的角色统计卡分开）。
export async function PlatformScaleCard() {
  const s = await getPlatformStats()
  const items = [
    { label: "学校", value: s.schools, unit: "所" },
    { label: "学生", value: s.students, unit: "人" },
    { label: "教师", value: s.teachers, unit: "人" },
    { label: "市区", value: s.cities, unit: "个" },
  ]
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">平台规模</CardTitle>
        <CardDescription>四川全省共享：学校、学生、教师与市区数量</CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {items.map((it) => (
          <div key={it.label} className="rounded-xl border bg-muted/20 px-3 py-2.5">
            <p className="text-xs text-muted-foreground">{it.label}</p>
            <p className="mt-0.5 text-2xl font-semibold tabular-nums">
              {Number(it.value) || 0}
              <span className="ml-0.5 text-xs font-normal text-muted-foreground">{it.unit}</span>
            </p>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
