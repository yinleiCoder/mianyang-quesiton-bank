"use client"

// 建卷表单：只收卷头与科目节点，卷面留给编辑器。
// 先建空卷再进编辑器，而不是在弹窗里一次收完——组卷是长任务，
// 建完立刻能看到卷面结构（大题、分值、合计），比对着表单空想更实在。
import { useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import { indexNodes } from "@/lib/subject-nodes"
import { SubjectCascadeFields } from "@/components/subject-cascade-fields"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

export function NewPaperForm({ nodes, initialKind = "formal" }) {
  const router = useRouter()
  const supabase = createClient()
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({
    kind: initialKind === "trial" ? "trial" : "formal",
    course_node_id: "",
    title: "",
    exam_name: "",
    subject_label: "",
    duration_minutes: 90,
    target_score: "",
  })

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const nodePath = form.course_node_id
    ? indexNodes(nodes).pathOf(form.course_node_id)
    : ""
  const isTrial = form.kind === "trial"

  async function submit(e) {
    e.preventDefault()
    if (!form.course_node_id) {
      toast.error("请先选择科目")
      return
    }
    if (!form.title.trim()) {
      toast.error("请填写试卷标题")
      return
    }
    setBusy(true)
    const { data: versionId, error } = await supabase.rpc("create_paper_draft", {
      p_course_node: form.course_node_id,
      p_meta: {
        kind: form.kind,
        title: form.title.trim(),
        exam_name: form.exam_name.trim(),
        subject_label: form.subject_label.trim(),
        duration_minutes: Number(form.duration_minutes) || 90,
        target_score: form.target_score === "" ? null : Number(form.target_score),
      },
    })
    setBusy(false)
    if (error) {
      toast.error(error.message)
      return
    }
    toast.success(isTrial ? "试考卷已创建，开始挑题吧" : "试卷已创建，开始挑题吧")
    router.push(`/papers/edit/${versionId}`)
  }

  return (
    <form onSubmit={submit} className="max-w-2xl space-y-5">
      <div>
        <Label>试卷类型</Label>
        <div className="mt-1 flex flex-wrap gap-2">
          {[
            { value: "formal", label: "正式试卷", hint: "提交后走教研组长 → 市级专家两级审核" },
            { value: "trial", label: "试考卷", hint: "不走审核，发布后全市学生可见" },
          ].map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => setForm((f) => ({ ...f, kind: option.value }))}
              className={`rounded-lg border px-3 py-2 text-left text-sm transition-colors ${
                form.kind === option.value
                  ? "border-primary bg-primary/5 text-foreground"
                  : "border-input text-muted-foreground hover:bg-accent"
              }`}
            >
              <span className="block font-medium">{option.label}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{option.hint}</span>
            </button>
          ))}
        </div>
        {isTrial && (
          <p className="mt-1.5 text-xs text-muted-foreground">
            试考卷由你直接发布，不送两级审核。可以引用已入库的题，也可以引用
            <span className="font-medium text-foreground">你自己的题目草稿</span>
            （别人的草稿与在审中的题不行）。
          </p>
        )}
      </div>

      <div>
        <Label>科目 / 专业 / 课程</Label>
        <div className="mt-1">
          <SubjectCascadeFields
            nodes={nodes}
            value={form.course_node_id}
            placeholder="请选择"
            onChange={(nodeId) => setForm((f) => ({ ...f, course_node_id: nodeId }))}
          />
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {nodePath ? `已选：${nodePath}。` : ""}
          可挂公共学科、专业大类、专业或课程；挂专业大类/专业时，卷子收纳其下各课程的题。
          {isTrial ? "试考卷不指派审核人。" : "审核人（教研组长 / 市级专家）按这个节点自动指派。"}
        </p>
      </div>

      <div>
        <Label htmlFor="paper-title">试卷标题</Label>
        <Input
          id="paper-title"
          value={form.title}
          onChange={set("title")}
          className="mt-1"
          placeholder={isTrial ? "如：Access 数据库随堂小测" : "如：计算机类模拟卷（一）"}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="paper-exam-name">考试名称</Label>
          <Input
            id="paper-exam-name"
            value={form.exam_name}
            onChange={set("exam_name")}
            className="mt-1"
            placeholder="可留空"
          />
        </div>
        <div>
          <Label htmlFor="paper-subject-label">科目名（卷面用）</Label>
          <Input
            id="paper-subject-label"
            value={form.subject_label}
            onChange={set("subject_label")}
            className="mt-1"
            placeholder="计算机类试题"
          />
        </div>
        <div>
          <Label htmlFor="paper-duration">考试时长（分钟）</Label>
          <Input
            id="paper-duration"
            type="number"
            min="1"
            max="600"
            value={form.duration_minutes}
            onChange={set("duration_minutes")}
            className="mt-1"
          />
        </div>
        <div>
          <Label htmlFor="paper-target">设定总分</Label>
          <Input
            id="paper-target"
            type="number"
            min="0"
            step="0.5"
            value={form.target_score}
            onChange={set("target_score")}
            className="mt-1"
            placeholder="可留空，之后在编辑器里填"
          />
          <p className="mt-1 text-xs text-muted-foreground">提交/发布时会校验卷面合计是否等于它。</p>
        </div>
      </div>

      <Button type="submit" disabled={busy}>
        {busy ? "创建中…" : isTrial ? "创建试考卷并开始组卷" : "创建并开始组卷"}
      </Button>
    </form>
  )
}
