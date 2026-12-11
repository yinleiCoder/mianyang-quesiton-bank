// 需关注学生（教师类）：跨班级的久未练习 + 正确率下滑。
// 数据来自 0170 teacher_student_alerts；阈值与 0079 班级页的 alerts 完全一致。
// 不加侧栏入口，只从工作台的「查看全部」进入。
import Link from "next/link"
import { requireUser } from "@/lib/auth"
import { getStudentAlerts } from "@/lib/teacher-workbench"
import { AccessDenied } from "@/components/access-denied"
import { PageHeader } from "@/components/page-header"
import { AttentionLists } from "@/components/insights/attention-lists"
import { Card, CardContent } from "@/components/ui/card"
import { ArrowLeftIcon, UsersRoundIcon } from "lucide-react"

export const metadata = { title: "需关注学生" }

export default async function AttentionPage() {
  const ctx = await requireUser()
  if (!(ctx.isTeacher || ctx.isSchoolAdmin || ctx.isAdmin)) {
    return (
      <AccessDenied
        title="仅教师及以上可访问"
        description="学生请回到客户端查看自己的学习数据。"
      />
    )
  }

  const res = await getStudentAlerts()
  const thresholds = res?.data?.thresholds ?? {}
  const code = String(res?.error?.code ?? "")

  return (
    <div className="space-y-4">
      <Link
        href="/dashboard"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeftIcon className="size-4" /> 返回工作台
      </Link>
      <PageHeader
        title="需关注学生"
        description={`久未练习超过 ${thresholds.inactive_days ?? 7} 天，或近 7 天正确率比前 7 天下降 ${Math.round(
          (thresholds.drop_gap ?? 0.15) * 100
        )} 个百分点（前后各至少 ${thresholds.drop_min_sample ?? 10} 题）。样本不足不报。`}
      />

      {code === "PGRST202" || code === "42883" ? (
        <Card>
          <CardContent className="flex items-start gap-2 py-6 text-sm text-muted-foreground">
            <UsersRoundIcon className="mt-0.5 size-4 shrink-0" />
            预警功能尚未启用：请先执行数据库迁移 0170（teacher_workbench），再刷新本页。
          </CardContent>
        </Card>
      ) : !res?.data ? (
        <Card>
          <CardContent className="flex items-start gap-2 py-6 text-sm text-muted-foreground">
            <UsersRoundIcon className="mt-0.5 size-4 shrink-0" />
            暂时取不到预警数据，请稍后刷新；这不代表没有需要关注的学生。
          </CardContent>
        </Card>
      ) : (
        <AttentionLists alerts={res.data} />
      )}
    </div>
  )
}
