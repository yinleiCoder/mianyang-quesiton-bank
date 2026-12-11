// 教师工作台的三个 async 区块。每个区块自己 await 自己的 loader，
// 由 page.jsx 分别包 Suspense：预警 RPC 慢时不阻塞待办与班级。
import { getAuthContext } from "@/lib/auth"
import { getMyClasses, getStudentAlerts, getTeacherBadges } from "@/lib/teacher-workbench"
import { AttentionLists } from "@/components/insights/attention-lists"
import {
  MyClassesCard as MyClassesCardUI,
  TodoGrid,
} from "@/components/dashboard/workbench-ui"
import {
  ClipboardCheckIcon,
  FlagIcon,
  InboxIcon,
  ListChecksIcon,
  MessageSquareIcon,
} from "lucide-react"

function gradingCount(value) {
  if (!value) return 0
  return Number(value.mine ?? 0) + Number(value.pool ?? 0)
}

export async function TeacherTodoSection() {
  const ctx = await getAuthContext()
  const badges = await getTeacherBadges()

  const canSeeReview = ctx.isAdmin || ctx.isApprover || ctx.isSchoolAdmin
  const canSeeTeacher = ctx.isTeacher || ctx.isSchoolAdmin || ctx.isAdmin
  const canSeeFeedback = ctx.isAdmin

  const items = []
  const grading = gradingCount(badges?.grading)
  if (canSeeTeacher && grading > 0) {
    items.push({
      key: "grading",
      label: "待阅卷",
      count: grading,
      detail: `我已认领 ${Number(badges.grading.mine ?? 0)} · 公共池 ${Number(badges.grading.pool ?? 0)}`,
      href: "/grading",
      icon: ClipboardCheckIcon,
      tone: "amber",
    })
  }
  if (canSeeReview && Number(badges?.reviews ?? 0) > 0) {
    items.push({
      key: "reviews",
      label: "待审批",
      count: Number(badges.reviews),
      detail: "分给我的题目/试卷审批",
      href: "/review",
      icon: InboxIcon,
      tone: "sky",
    })
  }
  if (canSeeTeacher && Number(badges?.paperTasks ?? 0) > 0) {
    items.push({
      key: "paperTasks",
      label: "组卷任务",
      count: Number(badges.paperTasks),
      detail: "别人分给我的子卷段落",
      href: "/papers?tab=assigned",
      icon: ListChecksIcon,
      tone: "violet",
    })
  }
  if (canSeeTeacher && Number(badges?.reports ?? 0) > 0) {
    items.push({
      key: "reports",
      label: "题目反馈",
      count: Number(badges.reports),
      detail: "学生纠错与教师申诉",
      href: "/questions/reports",
      icon: FlagIcon,
      tone: "rose",
    })
  }
  if (canSeeFeedback && Number(badges?.feedback ?? 0) > 0) {
    items.push({
      key: "feedback",
      label: "意见反馈",
      count: Number(badges.feedback),
      detail: "全站意见反馈待处理",
      href: "/admin/feedback",
      icon: MessageSquareIcon,
      tone: "emerald",
    })
  }

  const hasUnknown =
    !badges ||
    (canSeeReview && badges.reviews == null) ||
    (canSeeFeedback && badges.feedback == null) ||
    (canSeeTeacher &&
      (badges.reports == null || badges.paperTasks == null || badges.grading == null))

  const allZero =
    !hasUnknown &&
    Number(badges?.reviews ?? 0) === 0 &&
    Number(badges?.feedback ?? 0) === 0 &&
    Number(badges?.reports ?? 0) === 0 &&
    Number(badges?.paperTasks ?? 0) === 0 &&
    grading === 0

  return <TodoGrid items={items} allZero={allZero} hasUnknown={hasUnknown} />
}

export async function StudentAttentionCard() {
  const ctx = await getAuthContext()
  // 系统管理员不主动扫全平台；需要时走 /insights/attention 按需打开。
  if (!ctx.user || ctx.isAdmin) return null
  const res = await getStudentAlerts()
  if (!res?.data) return null
  return <AttentionLists alerts={res.data} compact limit={3} />
}

export async function MyClassesSection() {
  const ctx = await getAuthContext()
  if (!ctx.user || ctx.isAdmin) return null
  const classes = await getMyClasses()
  if (!classes) return null
  return <MyClassesCardUI classes={classes} isSchoolAdmin={ctx.isSchoolAdmin} />
}
