// 需关注学生：久未练习 + 正确率下滑。
// 纯展示；数据来自 0170 teacher_student_alerts（或 0079 同口径）。
// 阈值文案一律读 alerts.thresholds，不在前端另写数字。
import Link from "next/link"
import { percentText } from "@/lib/analytics"
import { fmtDateTime24 } from "@/lib/format"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"

function asArray(value) {
  return Array.isArray(value) ? value : []
}

function StudentLink({ student }) {
  return (
    <Link
      href={`/students/${student.user_id}`}
      className="min-w-0 flex-1 truncate font-medium hover:underline"
    >
      {student.name || "学生"}
    </Link>
  )
}

function ClassLink({ student }) {
  if (!student.class_id) return null
  return (
    <Link
      href={`/classes/${student.class_id}`}
      className="shrink-0 text-xs text-muted-foreground hover:underline"
    >
      {student.class_name || "班级"}
    </Link>
  )
}

export function AttentionLists({ alerts, limit = null, compact = false, showClass = true }) {
  const thresholds = alerts?.thresholds ?? {}
  const counts = alerts?.counts ?? {}
  const inactiveAll = asArray(alerts?.inactive)
  const dropAll = asArray(alerts?.accuracy_drop)
  const inactive = limit ? inactiveAll.slice(0, limit) : inactiveAll
  const drops = limit ? dropAll.slice(0, limit) : dropAll
  const totalStudents = Number(counts.students ?? 0) || new Set([
    ...inactiveAll.map((s) => s.user_id),
    ...dropAll.map((s) => s.user_id),
  ]).size
  const more = compact && (
    Number(counts.inactive ?? inactiveAll.length) > inactive.length ||
    Number(counts.accuracy_drop ?? dropAll.length) > drops.length
  )

  if (inactiveAll.length === 0 && dropAll.length === 0) {
    return (
      <Card>
        <CardContent className="py-6 text-sm text-muted-foreground">
          这段时间没有需要特别关注的学生。
        </CardContent>
      </Card>
    )
  }

  return (
    <div className={compact ? "space-y-3" : "grid gap-4 lg:grid-cols-2"}>
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">
            久未练习（超过 {thresholds.inactive_days ?? 7} 天）
            <span className="ml-2 font-normal text-muted-foreground">
              {Number(counts.inactive ?? inactiveAll.length)} 人
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {inactive.length === 0 ? (
            <p className="py-3 text-sm text-muted-foreground">都练过。</p>
          ) : (
            inactive.map((student) => (
              <div key={student.user_id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <StudentLink student={student} />
                {showClass && <ClassLink student={student} />}
                <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
                  {student.days_idle == null ? "从未练习" : `${student.days_idle} 天未练`}
                  {student.last_practiced_at ? ` · 上次 ${fmtDateTime24(student.last_practiced_at)}` : ""}
                </span>
              </div>
            ))
          )}
          {!compact && Number(counts.inactive ?? 0) > inactive.length && (
            <p className="pt-1 text-xs text-muted-foreground">
              仅显示前 {inactive.length} 人（共 {counts.inactive} 人）
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">
            正确率下滑（近 7 天 vs 前 7 天，各至少 {thresholds.drop_min_sample ?? 10} 题）
            <span className="ml-2 font-normal text-muted-foreground">
              {Number(counts.accuracy_drop ?? dropAll.length)} 人
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {drops.length === 0 ? (
            <p className="py-3 text-sm text-muted-foreground">没有明显下滑的。</p>
          ) : (
            drops.map((student) => (
              <div key={student.user_id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <StudentLink student={student} />
                {showClass && <ClassLink student={student} />}
                <span className="ml-auto shrink-0 text-xs tabular-nums">
                  <span className="text-muted-foreground">{percentText(student.prev_accuracy)} → </span>
                  <span className="text-rose-600">{percentText(student.recent_accuracy)}</span>
                  {student.recent_answered ? ` · ${student.recent_answered} 题` : ""}
                </span>
              </div>
            ))
          )}
          {!compact && Number(counts.accuracy_drop ?? 0) > drops.length && (
            <p className="pt-1 text-xs text-muted-foreground">
              仅显示前 {drops.length} 人（共 {counts.accuracy_drop} 人）
            </p>
          )}
        </CardContent>
      </Card>

      {more && (
        <Link
          href="/insights/attention"
          className="text-xs text-primary underline-offset-2 hover:underline"
        >
          查看全部 {totalStudents} 人 →
        </Link>
      )}
    </div>
  )
}
