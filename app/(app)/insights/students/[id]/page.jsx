// 单个学生的学情洞察（教师下钻）。数据来自 student_bkt_insight（0152），
// 越权时 RPC 抛 42501 → AccessDenied（can_view_student 才是安全边界，UI 不是）。
//
// 返回链接**保留 class / node / tag / days**：教师是从班级洞察按某一份筛选点进来的，
// 返回时落回同一份筛选，而不是一张重新开始的面板。
// 正文与学生自己的 /insights 共用 StudentInsightBody；右下的六轴画像沿用
// 现有的 LearningProfileCard（0128），不另画一套。
import Link from "next/link"
import { requireUser } from "@/lib/auth"
import { createClient } from "@/lib/supabase/server"
import { loadSubjectNodes } from "@/lib/reference-data"
import { loadStudentLearningProfile } from "@/lib/students"
import {
  DEFAULT_STUDENT_DAYS,
  insightQueryString,
  loadStudentBktInsight,
  loadTagOptions,
  parseInsightFilters,
} from "@/lib/insights"
import { tagsInScope } from "@/lib/tag-tree"
import { AccessDenied } from "@/components/access-denied"
import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { StudentInsightBody } from "@/components/insights/student-insight-body"
import { insightScopeText } from "@/components/insights/insight-overview"
import { LearningProfileCard } from "@/components/students/learning-profile-card"
import { ArrowLeftIcon, LineChartIcon } from "lucide-react"

export const metadata = { title: "学生学情洞察" }

export default async function StudentInsightPage({ params, searchParams }) {
  const { id } = await params
  const ctx = await requireUser()
  if (!(ctx.isTeacher || ctx.isSchoolAdmin || ctx.isAdmin)) {
    return (
      <AccessDenied
        title="仅教师及以上可访问"
        description="学生账号请使用「我的学情洞察」。"
      />
    )
  }

  const filters = parseInsightFilters((await searchParams) ?? {}, DEFAULT_STUDENT_DAYS)
  const supabase = await createClient()

  // 标签先取：tag 不在所选科目范围内就当没选（与列表页同一口径）
  const [nodes, tagRes] = await Promise.all([loadSubjectNodes(), loadTagOptions(supabase)])
  const scopedTags = tagsInScope(tagRes.data ?? [], filters.nodeId, nodes)
  const tagId =
    tagRes.data && filters.tagId && !scopedTags.some((t) => t.id === filters.tagId)
      ? ""
      : filters.tagId

  // 洞察与六轴画像并行；画像失败不挡页面（0128 可能还没在某个环境执行）
  const [res, profileRes] = await Promise.all([
    loadStudentBktInsight(supabase, id, {
      nodeId: filters.nodeId,
      tagId,
      days: filters.days,
      includeMasteryTrend: true,
    }),
    loadStudentLearningProfile(supabase, id),
  ])

  if (res.denied) {
    return (
      <AccessDenied
        title="不能查看该学生"
        description="你只能查看本校且专业与你任教专业匹配的学生。若确有需要，请联系学校管理员调整你的任教专业。"
      />
    )
  }
  if (res.error) throw res.error

  const insight = res.data
  const student = insight?.student ?? {}
  const backQs = insightQueryString({
    classId: filters.classId,
    nodeId: filters.nodeId,
    tagId,
    days: filters.days,
    cityId: filters.cityId,
    schoolId: filters.schoolId,
  })
  const backHref = backQs ? `/insights/students?${backQs}` : "/insights/students"

  if (!insight) {
    return (
      <div className="space-y-4">
        <BackLink href={backHref} />
        <EmptyState
          icon={LineChartIcon}
          title="没有该学生的学情数据"
          description="学生可能还没有开始练习，或题目不在所选范围内。"
        />
      </div>
    )
  }

  const scopeText = insightScopeText(insight.scope)
  // student_bkt_insight 没有顶层 window_days（那是班级契约的字段）；
  // 筛选窗口就是 filters.days，model.window_days 恒 365（BKT 取数窗口），不能拿来展示。
  const windowDays = insight.window_days ?? filters.days
  const description = [
    student.class_name,
    scopeText,
    `统计窗口 ${windowDays} 天`,
    "BKT 只统计练习作答",
  ]
    .filter(Boolean)
    .join(" · ")

  return (
    <div className="space-y-4">
      <BackLink href={backHref} />
      <PageHeader
        title={student.name ? `${student.name} · 学情洞察` : "学生学情洞察"}
        description={description}
      />
      <StudentInsightBody insight={insight} days={filters.days} />
      {profileRes.profile && <LearningProfileCard profile={profileRes.profile} />}
    </div>
  )
}

function BackLink({ href }) {
  return (
    <Link
      href={href}
      className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
    >
      <ArrowLeftIcon className="size-4" /> 返回学生学情洞察
    </Link>
  )
}
