// 学生学情洞察（教师类）：按班级看「这个班哪里弱、谁要补」，并可下钻到单个学生。
//
// 范围口径：班级来自 list_my_student_classes（内部是 can_view_class：系统管理员 /
// 本校管理员 / 本校本专业教师）。页面不自己筛权限 —— 拿不到越权班级不是因为这里筛过。
//
// 性能：class_bkt_insight 在 36 人班上要 2–3 秒。**先把 promise 建出来，再进 Suspense**：
// 页头 + 筛选条 + 骨架立刻刷出去，不陪班级聚合一起等（阶段 6 的明确要求）。
import { Suspense } from "react"
import { requireUser } from "@/lib/auth"
import { createClient } from "@/lib/supabase/server"
import { loadSubjectNodes } from "@/lib/reference-data"
import { loadMyClassOptions } from "@/lib/students"
import {
  DEFAULT_CLASS_DAYS,
  insightQueryString,
  loadClassBktInsight,
  loadTagOptions,
  parseInsightFilters,
} from "@/lib/insights"
import { tagsInScope } from "@/lib/tag-tree"
import { AccessDenied } from "@/components/access-denied"
import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { InsightScopePicker } from "@/components/insights/insight-scope-picker"
import { ClassInsightBody } from "@/components/insights/class-insight-body"
import { InsightSkeleton } from "@/components/insights/insight-skeleton"
import { UsersRoundIcon } from "lucide-react"

export const metadata = { title: "学生学情洞察" }

export default async function StudentsInsightsPage({ searchParams }) {
  const ctx = await requireUser()
  // 学生不在这一页（他们的自读入口是 /insights）；教师待审核同样不开放。
  if (!(ctx.isTeacher || ctx.isSchoolAdmin || ctx.isAdmin)) {
    return (
      <AccessDenied
        title="仅教师及以上可访问"
        description="学生账号请使用「我的学情洞察」。"
      />
    )
  }

  const filters = parseInsightFilters((await searchParams) ?? {}, DEFAULT_CLASS_DAYS)
  const supabase = await createClient()
  const [classRes, nodes, tagRes] = await Promise.all([
    loadMyClassOptions(supabase),
    loadSubjectNodes(),
    loadTagOptions(supabase),
  ])
  if (classRes.error) throw classRes.error

  // 字段名以 RPC 的返回列为准：class_id / class_name（不是 id / name）
  const classes = (classRes.classes ?? []).map((c) => ({
    id: c.class_id,
    name: c.class_name,
  }))
  const tags = tagRes.data ?? []
  const scopedTags = tagsInScope(tags, filters.nodeId, nodes)
  const tagId =
    tagRes.data && filters.tagId && !scopedTags.some((t) => t.id === filters.tagId)
      ? ""
      : filters.tagId

  // URL 里的 class 不在可见范围（或没带）时落第一个班。班级是这一页的主轴，不能空着。
  const classId = classes.some((c) => c.id === filters.classId)
    ? filters.classId
    : (classes[0]?.id ?? "")

  // ⚠ 关键顺序：promise 必须在进入 <Suspense> 之前创建。见文件头。
  const promise = classId
    ? loadClassBktInsight(supabase, {
        classId,
        nodeId: filters.nodeId,
        tagId,
        days: filters.days,
      })
    : null
  // 下钻链接要带的筛选（班级 + 科目范围 + 知识点 + 时间窗）
  const query = insightQueryString({
    classId,
    nodeId: filters.nodeId,
    tagId,
    days: filters.days,
  })

  return (
    <div className="space-y-4">
      <PageHeader
        title="学生学情洞察"
        description="按科目子树统计的班级 BKT 掌握度：只描述练习作答，不含考试；班级聚合用于找短板，不用于排名。样本不足时不给结论。"
      />

      <InsightScopePicker
        role="teacher"
        classes={classes}
        nodes={nodes}
        tags={tags}
        value={{ classId, nodeId: filters.nodeId, tagId, days: filters.days }}
      />

      {!classId ? (
        <EmptyState
          icon={UsersRoundIcon}
          title="还没有可查看的班级"
          description="你当前没有可见班级：可能是本校还没有建立班级（管理台 → 班级管理），或学校管理员还没有在「本校用户与任命」里为你指定任教专业。联系学校管理员处理后再回来看看。"
        />
      ) : (
        <Suspense
          key={`${classId}|${filters.nodeId}|${tagId}|${filters.days}`}
          fallback={<InsightSkeleton />}
        >
          <ClassInsightBody promise={promise} query={query} />
        </Suspense>
      )}
    </div>
  )
}
