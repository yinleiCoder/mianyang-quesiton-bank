// 工作台：教师先看待办，再看统计；管理入口与最近入库保持原位置。
//
// 数据层仍在 _data.js；展示件拆到 _widgets/_stats/_lists；
// 新的教师工作台区块在 _workbench.jsx，各自 Suspense，互不阻塞。
import { Suspense } from "react"
import { getAuthContext } from "@/lib/auth"
import { PageHeader } from "@/components/page-header"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Building2Icon,
  GitBranchIcon,
  GraduationCapIcon,
  LibraryBigIcon,
  MapPinIcon,
  PlusIcon,
  TagsIcon,
  UsersIcon,
} from "lucide-react"
import { CardLink, SectionSkeleton, StatCard, StatCardSkeleton } from "./_widgets"
import {
  AdminScaleCard,
  BankCountCard,
  MyQuestionsCard,
  PlatformScaleCard,
  WaitingCard,
} from "./_stats"
import { MyInflightCard, RecentCard, SchoolContributionCard } from "./_lists"
import { MyClassesSection, StudentAttentionCard, TeacherTodoSection } from "./_workbench"

export const metadata = { title: "工作台" }

export default async function DashboardPage() {
  // 只等鉴权上下文（与布局共用同一次 React cache，不额外打往返）；
  // 姓名在 header 里要用，其余数据全部下沉到各自的 <Suspense>。
  const ctx = await getAuthContext()
  const profile = ctx.profile
  const showWorkbench = ctx.isTeacher || ctx.isSchoolAdmin || ctx.isAdmin

  return (
    <div className="space-y-6">
      <PageHeader
        title={`你好，${profile?.name ?? "用户"} 👋`}
        description={
          ctx.isAdmin || ctx.isSchoolAdmin
            ? "全市共建共享题库：管理基础数据、用户与审批任务。"
            : ctx.isTeacher
              ? "全市共建共享题库：你的题目经两级审核入库后，与各校共享。"
              : ctx.isPendingTeacher
                ? "教师身份审核中：现在可以先浏览题库，审核通过后即可出题与参与审批。"
                : "全市共建共享题库：浏览已入库题目，在客户端随时刷题练习。"
        }
      />

      {/* 教师身份待审核提示（0025：审核通过后才获得出题/审批权限） */}
      {ctx.isPendingTeacher && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          <GraduationCapIcon className="mt-0.5 size-4 shrink-0" />
          <span>教师身份审核中，暂以学生身份使用（可浏览题库）；审核通过后即可出题与参与审批。</span>
        </div>
      )}

      {/* ---------- 教师工作台：待办 + 需关注 + 我的班级 ---------- */}
      {showWorkbench && (
        <>
          <Suspense fallback={<SectionSkeleton lines={2} />}>
            <TeacherTodoSection />
          </Suspense>
          {/* 系统管理员不主动扫全平台：预警/班级卡只给教师与学校管理员 */}
          {(ctx.isTeacher || ctx.isSchoolAdmin) && !ctx.isAdmin && (
            <div className="grid gap-4 lg:grid-cols-2">
              <Suspense fallback={<SectionSkeleton lines={3} />}>
                <StudentAttentionCard />
              </Suspense>
              <Suspense fallback={<SectionSkeleton lines={3} />}>
                <MyClassesSection />
              </Suspense>
            </div>
          )}
        </>
      )}

      {/* ---------- 统计卡：四张各一个边界，骨架先占位，数字各自到各自填 ---------- */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Suspense fallback={<StatCardSkeleton />}>
          <BankCountCard />
        </Suspense>
        {/* 出题/审核入口只属于教师与审批角色；学生与待审核教师看到的是空数据，
            点了还会进到不该进的页面 —— 直接不渲染，连数据查询也省掉。 */}
        {ctx.isTeacher && (
          <Suspense fallback={<StatCardSkeleton />}>
            <MyQuestionsCard />
          </Suspense>
        )}
        {(ctx.isTeacher || ctx.isApprover || ctx.isAdmin || ctx.isSchoolAdmin) && (
          <Suspense fallback={<StatCardSkeleton />}>
            <WaitingCard isApprover={ctx.isApprover} />
          </Suspense>
        )}
        {ctx.isAdmin ? (
          <Suspense fallback={<StatCardSkeleton />}>
            <AdminScaleCard />
          </Suspense>
        ) : ctx.isTeacher ? (
          <StatCard
            href="/questions/new"
            icon={PlusIcon}
            label="快速出题"
            value="出题"
            sub={profile?.school_id ? "为共建题库贡献一道新题" : "绑定学校后即可出题"}
          />
        ) : (
          <StatCard
            href="/bank"
            icon={LibraryBigIcon}
            label="去刷题"
            value="题库"
            sub="浏览已入库题目，在移动端随时刷题练习"
          />
        )}
      </div>

      {/* ---------- 平台规模（全体登录用户，四川全省共享） ---------- */}
      <Suspense fallback={<SectionSkeleton lines={1} />}>
        <PlatformScaleCard />
      </Suspense>

      {/* ---------- 学校贡献图表（全体登录用户） ---------- */}
      <Suspense fallback={<SectionSkeleton lines={4} />}>
        <SchoolContributionCard />
      </Suspense>

      {/* ---------- 管理入口（管理角色）：纯 ctx 驱动，无需等待 ---------- */}
      {(ctx.isAdmin || ctx.isSchoolAdmin) && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">管理台入口</CardTitle>
            <CardDescription>{ctx.isAdmin ? "系统管理员" : "学校管理员"}：任务分配与基础数据维护</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {ctx.isAdmin && (
              <>
                <CardLink href="/admin/cities">
                  <span className="flex items-center gap-2">
                    <MapPinIcon className="size-4" /> 市管理
                  </span>
                </CardLink>
                <CardLink href="/admin/schools">
                  <span className="flex items-center gap-2">
                    <Building2Icon className="size-4" /> 学校管理
                  </span>
                </CardLink>
                <CardLink href="/admin/tree">
                  <span className="flex items-center gap-2">
                    <GitBranchIcon className="size-4" /> 科目树维护
                  </span>
                </CardLink>
                <CardLink href="/admin/users">
                  <span className="flex items-center gap-2">
                    <UsersIcon className="size-4" /> 用户与任命
                  </span>
                </CardLink>
                <CardLink href="/admin/tags">
                  <span className="flex items-center gap-2">
                    <TagsIcon className="size-4" /> 标签管理
                  </span>
                </CardLink>
              </>
            )}
            {!ctx.isAdmin && ctx.isSchoolAdmin && (
              <CardLink href="/admin/users">
                <span className="flex items-center gap-2">
                  <UsersIcon className="size-4" /> 本校用户与任命
                </span>
              </CardLink>
            )}
          </CardContent>
        </Card>
      )}

      <div className={`grid gap-4 ${ctx.isTeacher ? "lg:grid-cols-2" : ""}`}>
        <Suspense fallback={<SectionSkeleton lines={3} />}>
          <RecentCard />
        </Suspense>
        {ctx.isTeacher && (
          <Suspense fallback={<SectionSkeleton lines={3} />}>
            <MyInflightCard />
          </Suspense>
        )}
      </div>
    </div>
  )
}
