// 受保护应用外壳：这里才做真正的鉴权（proxy.ts 只是乐观跳转，非安全边界）。
// 布局为 Server Component：先只做本地验签把外壳刷出去，再把要打网络的侧栏数据流式补上。
import { Suspense } from "react"
import { requireSession, requireUser } from "@/lib/auth"
import { createClient } from "@/lib/supabase/server"
import { loadSchools, schoolNameOf } from "@/lib/reference-data"
import { loadOpenFeedbackCount } from "@/lib/feedback"
import { loadOpenReportCount } from "@/lib/question-reports"
import { loadMyTaskCount } from "@/lib/paper-assignments"
import { getMyWaitingCount } from "@/lib/approval-inbox"
import { AppBreadcrumb } from "@/components/app-breadcrumb"
import { AppSidebar } from "@/components/app-sidebar"
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import { Separator } from "@/components/ui/separator"
import { SessionGuard } from "@/components/session-guard"
import { ImportRunIndicator } from "@/components/import/import-run-indicator"

export default async function AppLayout({ children }) {
  // 闸门留在 shell 之前，但只花**本地**验签的时间（requireSession，0 往返）。
  // 档案 / 学校名 / 反馈角标这些真打网络的活全部推进下面的 Suspense：
  // 侧栏骨架与 <main> 里的页面骨架能立刻刷出去，而不是干等一整轮 Supabase 往返。
  // 判定条件与原先的 requireUser() 一致，谁会被踢去登录页没有变化。
  await requireSession()

  return (
    <SidebarProvider>
      {/* 网页端会话守卫：被其它设备踢下线后 1 分钟内自动登出（0159） */}
      <SessionGuard />
      {/* AI 解析在本标签页后台跑时，切到别的页面也能看到进度并点回去 */}
      <ImportRunIndicator />
      <Suspense fallback={<AppSidebarSkeleton />}>
        <AppSidebarData />
      </Suspense>
      <SidebarInset>
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4 print:hidden">
          <SidebarTrigger className="-ml-1" />
          <Separator
            orientation="vertical"
            className="mr-2 data-vertical:h-4 data-vertical:self-auto"
          />
          <AppBreadcrumb />
        </header>
        <main className="flex flex-1 flex-col gap-6 p-4 lg:p-6 print:p-0">{children}</main>
      </SidebarInset>
    </SidebarProvider>
  )
}

// 侧栏的数据 + 渲染：档案、学校名、未处理反馈角标都要打网络，整块进 Suspense。
// 这里调 requireUser()，与页面里各自的 requireUser() 共用同一次 React cache，
// 不会因此多打一次 auth_context（见 lib/auth.js）。
async function AppSidebarData() {
  const ctx = await requireUser()
  const profile = ctx.profile
  const supabase = await createClient()

  // 角标受众的口径（与原来逐段判断一致）：
  //   · 审批收件箱：管理员 / 审批人 / 学校管理员；
  //   · 反馈、题目反馈、子卷任务、阅卷池：普通教师也要看。
  // 各角标互不依赖，**并行**发出；任何一个失败只把它自己退回 0——
  // 它们是装饰性信息，不该让整块侧栏（乃至所有页面）跟着进错误边界。
  const canSeeReviewBadges = ctx.isAdmin || ctx.isApprover || ctx.isSchoolAdmin
  const canSeeTeacherBadges = ctx.isTeacher || ctx.isSchoolAdmin || ctx.isAdmin
  const [schoolName, openReviews, openFeedback, openReports, openPaperTasks, openGrading, approverRoles] =
    await Promise.all([
      // 学校名走缓存的参考数据，失败不显示（装饰性）
      profile?.school_id
        ? loadSchools()
            .then((list) => schoolNameOf(list, profile.school_id))
            .catch(() => null)
        : Promise.resolve(null),
      // 审批收件箱角标（Gmail 式）＝ 分给我的待处理审批任务数。
      // 走统一收件箱视图：题目与试卷两类待办都要算进角标。
      canSeeReviewBadges
        ? getMyWaitingCount().catch(() => 0)
        : Promise.resolve(0),
      ctx.isAdmin
        ? loadOpenFeedbackCount(supabase).catch(() => 0)
        : Promise.resolve(0),
      // 题目反馈：能处理的人 = 作者 / 该校学校管理员 / 系统管理员
      canSeeTeacherBadges
        ? loadOpenReportCount(supabase).catch(() => 0)
        : Promise.resolve(0),
      // 子卷任务（0085）：被指派人的通知面
      canSeeTeacherBadges
        ? loadMyTaskCount(supabase).catch(() => 0)
        : Promise.resolve(0),
      // 阅卷角标（0148）：我认领的待批 + 我能认领的未认领
      canSeeTeacherBadges
        ? supabase
            .rpc("count_my_grading_pool")
            .then(
              ({ data }) =>
                Number(data?.mine ?? 0) + Number(data?.pool ?? 0)
            )
            .catch(() => 0)
        : Promise.resolve(0),
      // 我的审批任命（教研组长 / 市级专家）：用户菜单要列出"所有身份"，
      // 而 auth_context() 只回 is_approver 布尔值（见 lib/roles.js）。
      // 与上面六条**并行**发出，不增加串行等待；失败只当没有任命（纯展示信息）。
      (async () => {
        const { data } = await supabase
          .from("approver_assignments")
          .select("role")
          .eq("user_id", ctx.user.id)
          .eq("is_active", true)
        return [...new Set((data ?? []).map((r) => r.role))]
      })().catch(() => []),
    ])

  return (
    <AppSidebar
      user={{
        name: profile?.name ?? "",
        email: ctx.user.email ?? "",
        avatarUrl: profile?.avatar_url ?? null,
      }}
      schoolName={schoolName}
      isAdmin={ctx.isAdmin}
      isSchoolAdmin={ctx.isSchoolAdmin}
      isApprover={ctx.isApprover}
      isTeacher={ctx.isTeacher}
      isStudent={ctx.isStudent}
      identity={ctx.identity}
      approverRoles={approverRoles}
      openFeedback={openFeedback}
      openReviews={openReviews}
      openReports={openReports}
      openPaperTasks={openPaperTasks}
      openGrading={openGrading}
    />
  )
}

// 与真侧栏同宽同结构（variant="inset" collapsible="icon"），尺寸对齐以免内容到位时抖动。
function AppSidebarSkeleton() {
  return (
    <Sidebar variant="inset" collapsible="icon">
      <SidebarHeader>
        <div className="flex items-center gap-2 rounded-md p-2">
          <div className="aspect-square size-8 shrink-0 animate-pulse rounded-md bg-sidebar-accent" />
          <div className="grid flex-1 gap-1.5 group-data-[collapsible=icon]:hidden">
            <div className="h-3 w-24 animate-pulse rounded bg-sidebar-accent" />
            <div className="h-2.5 w-16 animate-pulse rounded bg-sidebar-accent" />
          </div>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            {[0, 1, 2, 3].map((i) => (
              <SidebarMenuItem key={i}>
                <div className="flex h-8 items-center gap-2 rounded-md px-2">
                  <div className="size-4 shrink-0 animate-pulse rounded bg-sidebar-accent" />
                  <div className="h-3 flex-1 animate-pulse rounded bg-sidebar-accent group-data-[collapsible=icon]:hidden" />
                </div>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
    </Sidebar>
  )
}
