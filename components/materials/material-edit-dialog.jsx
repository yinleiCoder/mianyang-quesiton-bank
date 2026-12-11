"use client"

// 编辑复习资料：改标题/简介/所属科目；也可以选一份新文件替换（旧 OSS 对象由
// /api/materials/replace 在服务端删除）。权限与删除同口径：作者本人或系统管理员。
import { useCallback, useEffect, useMemo, useState } from "react"
import { useDropzone } from "react-dropzone"
import { toast } from "sonner"
import { cn } from "cn"
import { createClient } from "@/lib/supabase/client"
import { uploadToOSS } from "@/lib/upload"
import { acceptMap, limitsHint, tierFor, tooLargeMessage } from "@/lib/media-spec"
import { nodePathOf } from "@/lib/subject-nodes"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { UploadProgress } from "@/components/upload-progress"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { TreePicker } from "@/components/admin/tree-picker"
import { FileIcon, Loader2Icon, UploadCloudIcon } from "lucide-react"

export function MaterialEditDialog({ material, open, onOpenChange, nodes, onSaved }) {
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [node, setNode] = useState(null)
  const [picking, setPicking] = useState(false)
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(null)

  const accept = useMemo(() => acceptMap("material"), [])

  useEffect(() => {
    if (!open || !material) return
    setTitle(material.title ?? "")
    setDescription(material.description ?? "")
    setNode(material.course_node_id ? { id: material.course_node_id } : null)
    setFile(null)
    setBusy(false)
    setProgress(null)
  }, [open, material])

  const onDrop = useCallback((accepted, rejected) => {
    const first = rejected?.[0]
    if (first) {
      const code = first.errors?.[0]?.code
      toast.error(
        code === "file-too-large" ? tooLargeMessage("material", first.file.type) : "不支持的文件类型"
      )
      return
    }
    const picked = accepted?.[0]
    if (picked) setFile(picked)
  }, [])

  const validator = useCallback((f) => {
    const tier = tierFor("material", f.type)
    if (!tier) return { code: "file-invalid-type", message: "不支持的文件类型" }
    if (f.size > tier.maxBytes) {
      return { code: "file-too-large", message: tooLargeMessage("material", f.type) }
    }
    return null
  }, [])

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept,
    multiple: false,
    validator,
    onDrop,
  })

  async function submit() {
    if (!material) return
    if (!title.trim()) return toast.error("请填写标题")
    setBusy(true)
    setProgress(null)
    try {
      if (file) {
        // 先传新文件，再让服务端改行并删旧对象
        const meta = await uploadToOSS(file, "material", {
          onProgress: (loaded, total) => setProgress({ loaded, total }),
        })
        const res = await fetch("/api/materials/replace", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: material.id,
            objectKey: meta.key,
            bucket: meta.bucket,
            size: meta.size,
            mime: meta.mime,
            title: title.trim(),
            description: description.trim() || null,
            courseNodeId: node?.id ?? null,
          }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data?.error || "替换失败")
        toast.success(
          data.cleanupFailed
            ? "资料已更新（旧文件清理未完成，不影响使用）"
            : "资料已更新"
        )
      } else {
        const supabase = createClient()
        const { error } = await supabase.rpc("update_review_material", {
          p_id: material.id,
          p_title: title.trim(),
          p_description: description.trim() || null,
          p_course_node_id: node?.id ?? null,
        })
        if (error) throw error
        toast.success("资料已更新")
      }
      onOpenChange(false)
      onSaved?.()
    } catch (err) {
      console.error("资料更新失败", err)
      toast.error(err?.message || "更新失败，请稍后重试")
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(v) => !v && !busy && onOpenChange(false)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>编辑复习资料</DialogTitle>
            <DialogDescription>
              改标题/简介/所属科目，或重新上传一份文件。{limitsHint("material")}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="material-edit-title">标题</Label>
              <Input
                id="material-edit-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={120}
                disabled={busy}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="material-edit-desc">简介（可选）</Label>
              <Input
                id="material-edit-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                disabled={busy}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label>所属学科 / 专业大类</Label>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setPicking(true)}
                className="justify-between"
              >
                <span className={cn("truncate", !node && "text-muted-foreground")}>
                  {node ? nodePathOf(nodes, node.id) : "未归类"}
                </span>
                <span className="shrink-0 text-muted-foreground">选择</span>
              </Button>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label>文件</Label>
              <div
                {...getRootProps()}
                className={cn(
                  "flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed p-5 text-center transition-colors",
                  isDragActive ? "border-primary bg-muted/60" : "hover:bg-muted/40",
                  busy && "pointer-events-none opacity-60"
                )}
              >
                <input {...getInputProps()} />
                {file ? (
                  <>
                    <FileIcon className="size-6 text-muted-foreground" />
                    <span className="max-w-full truncate text-sm">{file.name}</span>
                    <span className="text-xs text-muted-foreground">
                      将替换当前文件 · 点击可重新选择
                    </span>
                  </>
                ) : (
                  <>
                    <UploadCloudIcon className="size-6 text-muted-foreground" />
                    <span className="text-sm">点击或拖入新文件（不选则只改信息）</span>
                  </>
                )}
              </div>
            </div>
          </div>

          {busy && (
            <UploadProgress loaded={progress?.loaded ?? 0} total={progress?.total ?? 0} />
          )}

          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button disabled={busy || !title.trim()} onClick={submit}>
              {busy ? (
                <>
                  <Loader2Icon className="size-4 animate-spin" /> 保存中…
                </>
              ) : (
                "保存修改"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <TreePicker
        open={picking}
        onOpenChange={setPicking}
        nodes={nodes}
        title="选择学科 / 专业大类"
        hint="资料按学科与专业大类组织，学生端就按这个筛。任意层级都可以挂。"
        onSelect={(picked) => {
          setNode(picked)
          setPicking(false)
        }}
        pickable={(n) => !n.is_frozen}
      />
    </>
  )
}
