// 审批收件箱：我的待办 + 已处理 + 管理员管理视图（学校管理员=本校；系统管理员=全量含待指派）
import { requireUser } from "@/lib/auth"
import { createClient } from "@/lib/supabase/server"
import { loadSchools, loadSubjectNodes } from "@/lib/reference-data"
import { flowableIdsOf, loadInbox, publishableIdsOf } from "@/lib/review-workbench"
import { ReviewInbox } from "@/components/review/review-inbox"
import { PageHeader } from "@/components/page-header"

export const metadata = { title: "审批收件箱" }

export default async function ReviewPage() {
  const ctx = await requireUser()
  const supabase = await createClient()
  // 科目树/学校名是缓存的共享字典：三批 assemble 共用这一份，避免每批各查一次
  const [nodes, schools] = await Promise.all([loadSubjectNodes(), loadSchools()])
  const { mineRows, decidedRows, decidedTotal, decidedPageSize, manageRows } = await loadInbox(
    supabase,
    ctx.user.id,
    ctx.isAdmin ? "admin" : ctx.isSchoolAdmin ? "school" : null,
    ctx.profile?.school_id,
    { nodes, schools }
  )

  const canManage = ctx.isAdmin || ctx.isSchoolAdmin
  // 两种批量通过的待办：市级专家环节=「一键入库」、教研组长环节=「一键流转」
  //（上下线申请与试卷任务都不在批量范围内，见 lib/review-workbench.js）
  const publishableIds = publishableIdsOf(mineRows)
  const flowableIds = flowableIdsOf(mineRows)

  return (
    <div className="space-y-4">
      <PageHeader
        title="审批收件箱"
        description={
          ctx.isAdmin || ctx.isSchoolAdmin
            ? "审批与转派在此统一收口；退回将回到作者并全链重审。"
            : "逐题审阅后通过或退回（退回必填意见）；也可到题目详情发起转派。"
        }
      />
      <ReviewInbox
        mineRows={mineRows}
        decidedRows={decidedRows}
        decidedTotal={decidedTotal}
        decidedPageSize={decidedPageSize}
        manageRows={manageRows}
        canManage={canManage}
        publishableIds={publishableIds}
        flowableIds={flowableIds}
      />
    </div>
  )
}
