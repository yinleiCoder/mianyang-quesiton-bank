// 新建试卷。教师专属：非教师（学生/待审核教师）看得到入口也只能被 RPC 拦下，
// 这里直接给出明确说明，免得填完一屏才被拒。
import Link from "next/link"
import { requireUser, getAuthContext } from "@/lib/auth"
import { loadSubjectNodes } from "@/lib/reference-data"
import { isPaperNode } from "@/lib/subject-nodes"
import { PageHeader } from "@/components/page-header"
import { AccessDenied } from "@/components/access-denied"
import { NewPaperForm } from "@/components/papers/new-paper-form"
import { Button } from "@/components/ui/button"

export const metadata = { title: "新建试卷" }

export default async function NewPaperPage({ searchParams }) {
  await requireUser()
  const ctx = await getAuthContext()
  if (!ctx.isTeacher) {
    return (
      <AccessDenied
        title="只有教师可以组卷"
        description="教师身份审核通过后才能从题库挑题组成试卷。"
      />
    )
  }

  const sp = (await searchParams) ?? {}
  const initialKind = sp.kind === "trial" ? "trial" : "formal"
  const nodes = await loadSubjectNodes()
  // 可建卷的节点：任意层级（专业大类/专业卷收纳其下各课程的题），冻结的除外——
  // 与 check_can_author_paper 的口径一致（否则选完才被服务端拒绝）
  const pickable = nodes.filter((n) => isPaperNode(n.kind) && !n.is_frozen)

  return (
    <div className="space-y-6">
      <PageHeader
        title={initialKind === "trial" ? "新建试考卷" : "新建试卷"}
        description={
          initialKind === "trial"
            ? "试考卷不走两级审核，发布后全市学生可在客户端「试考库」看到；可引用你自己的题目草稿。先填卷头，创建后进入组卷编辑器。"
            : "先填卷头信息，创建后进入组卷编辑器挑选题目、设定分值；提交后经教研组长 → 市级专家两级审核入库。"
        }
      />
      {pickable.length === 0 ? (
        <AccessDenied
          title="暂无可用的科目节点"
          description="科目树里还没有可建卷的节点，请联系系统管理员维护科目树后再来组卷。"
        />
      ) : (
        <NewPaperForm nodes={pickable} initialKind={initialKind} />
      )}
      <Button variant="ghost" nativeButton={false} render={<Link href="/papers" />}>
        返回组卷库
      </Button>
    </div>
  )
}
