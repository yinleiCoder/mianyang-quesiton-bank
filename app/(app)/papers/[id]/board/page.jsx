// 试卷的成绩与试题分析：两个页签（成绩排行 / 试题分析）× 四档范围（全班/全校/全市/全省，
// 键表在 lib/analytics.js —— 0086 加 province，同一次把"全市"从全平台收成真按市筛）。
//
// 数据来自两个 SECURITY DEFINER 的 RPC（0077 / 0078），各自**一次取齐**整页所需的全部内容
// （与 /students/[id] 同一条做法：一个 RPC = 一个 await，不拆多个 Suspense 边界）。
//
// 三处口径必须在页面上说清楚，否则会被当成 bug：
//   · 只统计**官方成绩**——重做是自主练习；
//   · 排行榜只收**已出分**的；**试题分析收已交卷的**（含待阅卷）——客观题交卷即定稿，
//     而讲评往往在最后一题判完之前就要开；
//   · **成绩排行跨版本合并，每人取最新一次官方成绩**（发布新版不影响旧版成绩，
//     0118）；**试题分析只绑定当前入库版本**（逐题分析必须对应一份卷面），
//     旧版场次在试题分析页签单独计数。
//
// 试题分析还有一条硬门禁（0078）：**学生必须自己已经出分**才能看——
// 选项分布 + 标准答案合起来就是答案本身。教师不受此限。
import { requireUser, getAuthContext } from "@/lib/auth"
import { createClient } from "@/lib/supabase/server"
import { loadClasses, loadSchools } from "@/lib/reference-data"
import {
  SCOPE_KEYS,
  loadPaperLeaderboard,
  loadPaperQuestionStats,
  paperClassOptions,
  parseAnalyticsFilters,
  percentText,
} from "@/lib/analytics"
import { loadPaperQuality } from "@/lib/quality"
import { AutoRefresh } from "@/components/analytics/auto-refresh"
import { AskData } from "@/components/analytics/ask-data"
import { BoardTabs } from "@/components/analytics/board-tabs"
import { ScopeTabs } from "@/components/analytics/scope-tabs"
import { LeaderboardTable } from "@/components/analytics/leaderboard-table"
import { MyRankCard } from "@/components/analytics/my-rank-card"
import { QuestionStatsList } from "@/components/analytics/question-stats-list"
import { QuestionQualityPanel } from "@/components/analytics/question-quality-panel"
import { AccessDenied } from "@/components/access-denied"
import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import Link from "next/link"
import { SparklesIcon } from "lucide-react"

export async function generateMetadata({ params }) {
  const { id } = await params
  return { title: `成绩与分析 ${id.slice(0, 8)}` }
}

export default async function PaperBoardPage({ params, searchParams }) {
  const { id } = await params
  await requireUser()
  const ctx = await getAuthContext()
  const supabase = await createClient()

  const sp = (await searchParams) ?? {}
  const filters = parseAnalyticsFilters(sp)
  const { tab, scope } = filters

  const { data: paper, error: paperError } = await supabase
    .from("papers")
    .select("id, state, current_published_version_id")
    .eq("id", id)
    .maybeSingle()
  if (paperError) throw paperError
  if (!paper) {
    return <AccessDenied title="试卷不存在" description="它可能已被删除，或链接有误。" />
  }
  if (!paper.current_published_version_id) {
    return (
      <AccessDenied
        title="这份试卷还没有入库"
        description="草稿与审核中的卷子没有成绩可言：入库后学生才能考，考完才有数据。"
      />
    )
  }

  const isStaff = Boolean(ctx.isAdmin || ctx.isSchoolAdmin || ctx.isTeacher)
  const restrictedStaff = isStaff && !ctx.isAdmin
  // 0173 起班级选项来自公开参考数据并按身份收口（教师=本校任意班级，管理员=全部学校），
  // 不再用 list_my_student_classes（那是按任教专业子树筛的，还会带一堆练习聚合）。
  let classes = []
  let schools = []
  if (isStaff) {
    const [allClasses, allSchools] = await Promise.all([loadClasses(), loadSchools()])
    const opts = paperClassOptions({
      classes: allClasses,
      schools: allSchools,
      isAdmin: ctx.isAdmin,
      schoolId: ctx.profile?.school_id ?? null,
    })
    classes = opts.classes
    schools = opts.schools
  }
  const allowedClassIds = new Set(classes.map((c) => c.class_id))
  const selectedClassId =
    filters.classId && allowedClassIds.has(filters.classId) ? filters.classId : null
  const activeClassId = selectedClassId || classes[0]?.class_id || null

  // 教师看试题分析只允许「全班 / 全校」；URL 带来 city/province 时归一到全校。
  // 教职工一个可选班都没有时也退到全校，避免拿空 classId 去撞 22023。
  const statsAllowedScopes = restrictedStaff ? ["class", "school"] : SCOPE_KEYS
  let effectiveScope = scope
  if (tab === "questions" && restrictedStaff && !statsAllowedScopes.includes(effectiveScope)) {
    effectiveScope = "school"
  }
  if (isStaff && effectiveScope === "class" && !activeClassId) effectiveScope = "school"
  // 换班/换校的链接与 RPC 参数：class 档用当前班；其它档保留显式选中的班（用于推导学校）
  const urlClassId = isStaff
    ? (selectedClassId ?? (effectiveScope === "class" ? activeClassId : null))
    : filters.classId
  const rpcClassId = effectiveScope === "class" ? activeClassId : selectedClassId

  const shared = {
    paperId: id,
    tab,
    scope: effectiveScope,
    classId: urlClassId,
    classes,
    schools,
    activeClassId,
    allowedScopes: tab === "questions" ? statsAllowedScopes : SCOPE_KEYS,
  }

  // AI 分析入口（0088 是「卷 + 班」粒度，所以要有选中的班才给；学生不给——那页是教师看的）。
  // 挂在这一页是因为：看完成绩单最自然的下一步就是"让 AI 说说这个班"，而班级学情页那条路
  // 得先想到"去班级看"，实际没人找得到（用户 2026-10-08 的反馈）。
  const aiLink =
    isStaff && activeClassId ? (
      <div className="flex justify-end">
        <Button
          size="sm"
          variant="outline"
          nativeButton={false}
          render={<Link href={`/classes/${activeClassId}/ai/${id}`} />}
        >
          <SparklesIcon className="size-4" />
          让 AI 分析这个班
        </Button>
      </div>
    ) : null

  // ---------- 试题分析 ----------
  if (tab === "questions") {
    const { stats, needClass, denied, error } = await loadPaperQuestionStats(supabase, {
      paperId: id,
      scope: effectiveScope,
      classId: rpcClassId,
    })
    // 试题质量诊断是教师/管理员口径；学生即使能看到选项分布，也不显示质量分。
    const quality = isStaff ? await loadPaperQuality(supabase, id) : null
    if (denied) {
      return (
        <AccessDenied
          title={isStaff ? "不能查看这份试题分析" : "出分后才能看试题分析"}
          description={
            isStaff
              ? "教师只能查看本校范围的作答（可选择本校任意班级或全校）。"
              : "这份分析包含标准答案与选项分布，你这场卷子判完出分后就能看了。"
          }
        />
      )
    }
    if (error && !needClass) throw error

    const info = stats?.paper ?? {}
    const counts = stats?.stats ?? {}
    return (
      <div className="space-y-4">
        <PageHeader
          title={`试题分析 · ${info.title || "试卷"}`}
          description={
            <>
              本次考试 <b className="tabular-nums">{counts.attempts ?? 0}</b> 人参与
              {Number(counts.ungraded) > 0 && ` · 其中 ${counts.ungraded} 人待阅卷`}
              {Number(counts.other_version_skipped) > 0 &&
                ` · 另有 ${counts.other_version_skipped} 场考的是旧版卷面，未计入`}
            </>
          }
        />
        <BoardTabs {...shared} />
        <AutoRefresh />
        {needClass ? (
          <p className="rounded-xl border border-dashed py-10 text-center text-sm text-muted-foreground">
            你的学校还没有可选的班级（请先绑定学校，或联系学校管理员建立班级）。先切到「全校」查看。
          </p>
        ) : (
          <>
            <ScopeTabs {...shared} />
            {aiLink}
            {isStaff && (
              <AskData
                paperId={id}
                paperTitle={info.title || ""}
                scope={effectiveScope}
                activeClassId={activeClassId}
                isStaff={isStaff}
              />
            )}
            {quality?.data && <QuestionQualityPanel data={quality.data} />}
            <QuestionStatsList items={stats?.items ?? []} studentLimit={stats?.student_limit ?? 50} />
          </>
        )}
      </div>
    )
  }

  // ---------- 成绩排行 ----------
  const { board, needClass, denied, error } = await loadPaperLeaderboard(supabase, {
    paperId: id,
    scope: effectiveScope,
    classId: rpcClassId,
  })
  if (denied) {
    return (
      <AccessDenied
        title="不能查看这个班级的榜单"
        description="只有本校教师（或管理员）能查看本校范围的榜单。"
      />
    )
  }
  if (error) throw error

  const stats = board?.stats ?? {}
  const paperInfo = board?.paper ?? {}

  return (
    <div className="space-y-4">
      <PageHeader
        title={`成绩排行 · ${paperInfo.title || "试卷"}`}
        description={
          <>
            满分 {Number(paperInfo.full_score) || 0} 分
            {paperInfo.exam_name ? ` · ${paperInfo.exam_name}` : ""}
            <span className="mx-2 text-muted-foreground">·</span>
            <span className="text-muted-foreground">
              每人取<b className="font-medium text-foreground">最新一次官方成绩</b>（含旧版本，
              发布新版不影响旧版成绩；重做算自主练习），主观题判完出分后才进榜。
            </span>
          </>
        }
      />
      <BoardTabs {...shared} />
      <AutoRefresh />

      {needClass ? (
        <p className="rounded-xl border border-dashed py-10 text-center text-sm text-muted-foreground">
          你的学校还没有可选的班级（请先绑定学校，或联系学校管理员建立班级）。先切到「全校」「全市」或「全省」。
        </p>
      ) : (
        <>
          <ScopeTabs {...shared} />
          {aiLink}
          {isStaff && (
            <AskData
              paperId={id}
              paperTitle={paperInfo.title || ""}
              scope={effectiveScope}
              activeClassId={activeClassId}
              isStaff={isStaff}
            />
          )}
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border bg-muted/30 px-4 py-3 text-sm">
            <span>
              上榜 <b className="tabular-nums">{stats.total ?? 0}</b> 人
            </span>
            {stats.avg_score != null && (
              <span className="text-muted-foreground">
                平均 <b className="text-foreground tabular-nums">{Number(stats.avg_score)}</b> 分
                （{percentText(stats.avg_percent)}）
              </span>
            )}
            {stats.max_score != null && (
              <span className="text-muted-foreground tabular-nums">
                最高 {Number(stats.max_score)} · 最低 {Number(stats.min_score)}
              </span>
            )}
            {Number(stats.ungraded) > 0 && (
              <span className="text-amber-600">还有 {stats.ungraded} 人待阅卷，出分后才进榜</span>
            )}
            {Number(stats.other_version_skipped) > 0 && (
              <span className="text-muted-foreground">
                另有 {stats.other_version_skipped} 场考的是旧版卷面，未计入本榜
              </span>
            )}
          </div>

          <MyRankCard board={board} viewerNote={board?.viewer_note} />
          <LeaderboardTable board={board} />
        </>
      )}
    </div>
  )
}
