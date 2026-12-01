// 我的学情洞察（学生自读）：按所选科目子树统计的 BKT 掌握度与练习表现。
//
// 产品口径（2026-11 的「我的处境」改版）：**不含考试成绩与排名**，只描述练习作答。
// 权限：学生自读；教师类账号去 /insights/students（班级视角）；其余（教师待审核等）无权。
//   教师重定向而不是报错：教师从收藏/旧链接点进 /insights 是常见路径，
//   把他送回自己该看的那一页，比甩一句「无权」有用。
import { redirect } from "next/navigation"
import { requireUser } from "@/lib/auth"
import { createClient } from "@/lib/supabase/server"
import { loadSubjectNodes } from "@/lib/reference-data"
import {
  DEFAULT_STUDENT_DAYS,
  loadMyBktInsight,
  loadTagOptions,
  parseInsightFilters,
} from "@/lib/insights"
import { tagsInScope } from "@/lib/tag-tree"
import { AccessDenied } from "@/components/access-denied"
import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { InsightScopePicker } from "@/components/insights/insight-scope-picker"
import { StudentInsightBody } from "@/components/insights/student-insight-body"
import { LineChartIcon } from "lucide-react"

export const metadata = { title: "我的学情洞察" }

export default async function MyInsightsPage({ searchParams }) {
  const ctx = await requireUser()
  if (!ctx.isStudent) {
    if (ctx.isTeacher || ctx.isSchoolAdmin || ctx.isAdmin) redirect("/insights/students")
    return (
      <AccessDenied
        title="仅学生可查看自己的学情洞察"
        description="教师请使用「学生学情洞察」；教师身份审核通过前暂无此功能。"
      />
    )
  }

  const filters = parseInsightFilters((await searchParams) ?? {}, DEFAULT_STUDENT_DAYS)
  const supabase = await createClient()

  // 标签层级要先拿到才能按已选科目收口（学科隔离）——tag 不在范围内就当没选，
  // 否则会出现「下拉显示全部、数字却只算某个标签」的错位。
  const [nodes, tagRes] = await Promise.all([loadSubjectNodes(), loadTagOptions(supabase)])
  const tags = tagRes.data ?? []
  const scopedTags = tagsInScope(tags, filters.nodeId, nodes)
  const tagId =
    tagRes.data && filters.tagId && !scopedTags.some((t) => t.id === filters.tagId)
      ? ""
      : filters.tagId

  const res = await loadMyBktInsight(supabase, {
    nodeId: filters.nodeId,
    tagId,
    days: filters.days,
    // 单学生页要逐周掌握度；班级页绝不传（那是 N 个学生 ×12 次逐题重放）
    includeMasteryTrend: true,
  })
  if (res.denied) {
    return <AccessDenied title="不能查看学情洞察" description="当前账号无法读取这份数据。" />
  }
  if (res.error) throw res.error

  return (
    <div className="space-y-4">
      <PageHeader
        title="我的学情洞察"
        description="按科目子树统计的 BKT 掌握度与练习表现：不含考试成绩与排名，只描述练习作答。题目总数与开始练习的口径一致。"
      />
      <InsightScopePicker
        role="student"
        nodes={nodes}
        tags={tags}
        value={{ ...filters, tagId }}
      />
      {res.data ? (
        <StudentInsightBody insight={res.data} days={filters.days} />
      ) : (
        <EmptyState
          icon={LineChartIcon}
          title="还没有可展示的学情数据"
          description="先在客户端（App）完成一些练习，再回来看看。"
        />
      )}
    </div>
  )
}
