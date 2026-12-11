// 教师工作台 / 侧栏角标共用的服务端 loader。
//
// 只在服务端组件链里引用（依赖 next/headers 的 cookie client），不要被
// "use client" 组件 import。每个 loader 自己建 client：传 supabase 对象会让
// React cache() 的去重失效（与 dashboard/_data.js 的约定一致）。
//
// 失败一律返回 null（不是 0）：装饰性计数查询失败时，UI 应隐藏对应卡片，
// 绝不能把“查不到”显示成“已经清零”。
import { cache } from "react"
import { getAuthContext } from "@/lib/auth"
import { createClient } from "@/lib/supabase/server"
import { getMyWaitingCount } from "@/lib/approval-inbox"
import { loadOpenFeedbackCount } from "@/lib/feedback"
import { loadOpenReportCount } from "@/lib/question-reports"
import { loadMyTaskCount } from "@/lib/paper-assignments"
import { loadMyClassOptions } from "@/lib/students"

const EMPTY_BADGES = {
  reviews: null,
  feedback: null,
  reports: null,
  paperTasks: null,
  grading: null,
}

/** 侧栏角标与工作台待办共用同一组数字：布局与页面在同一次请求内只查一次。 */
export const getTeacherBadges = cache(async () => {
  const ctx = await getAuthContext()
  if (!ctx.user) return EMPTY_BADGES

  const canSeeReview = ctx.isAdmin || ctx.isApprover || ctx.isSchoolAdmin
  const canSeeTeacher = ctx.isTeacher || ctx.isSchoolAdmin || ctx.isAdmin
  if (!canSeeReview && !canSeeTeacher) return EMPTY_BADGES

  const supabase = await createClient()
  const [reviews, feedback, reports, paperTasks, grading] = await Promise.all([
    canSeeReview ? getMyWaitingCount().catch(() => null) : Promise.resolve(null),
    ctx.isAdmin ? loadOpenFeedbackCount(supabase).catch(() => null) : Promise.resolve(null),
    canSeeTeacher ? loadOpenReportCount(supabase).catch(() => null) : Promise.resolve(null),
    canSeeTeacher ? loadMyTaskCount(supabase).catch(() => null) : Promise.resolve(null),
    canSeeTeacher
      ? (async () => {
          try {
            const { data, error } = await supabase.rpc("count_my_grading_pool")
            if (error) return null
            return { mine: Number(data?.mine ?? 0), pool: Number(data?.pool ?? 0) }
          } catch {
            return null
          }
        })()
      : Promise.resolve(null),
  ])

  return { reviews, feedback, reports, paperTasks, grading }
})

/** 跨班学生预警；失败返回 { data:null, error }，由页面决定隐藏/提示。 */
export const getStudentAlerts = cache(async () => {
  const ctx = await getAuthContext()
  if (!ctx.user || !(ctx.isTeacher || ctx.isSchoolAdmin || ctx.isAdmin)) return null
  const supabase = await createClient()
  try {
    const { data, error } = await supabase.rpc("teacher_student_alerts", { p_limit: 50 })
    if (error) return { data: null, error }
    return { data: data ?? null, error: null }
  } catch (error) {
    return { data: null, error }
  }
})

/** 我的/本校班级；失败 null。系统管理员由 UI 决定不加载（避免全平台列表）。 */
export const getMyClasses = cache(async () => {
  const ctx = await getAuthContext()
  if (!ctx.user || !(ctx.isTeacher || ctx.isSchoolAdmin || ctx.isAdmin)) return null
  const supabase = await createClient()
  const { classes, error } = await loadMyClassOptions(supabase)
  if (error) return null
  return classes ?? []
})
