"use client"

import { useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import { refreshReferenceQuietly } from "@/lib/reference-refresh"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  buildTrees,
  childKinds,
  kindLabel,
  scopeLabel,
  KIND_LABELS,
} from "@/lib/subject-nodes"
import {
  GitBranchIcon,
  Loader2Icon,
  PlusIcon,
  PencilIcon,
  SnowflakeIcon,
  Trash2Icon,
  CircleCheckIcon,
} from "lucide-react"

// 以下两个组件必须定义在模块级：放进 TreeManager 内部会因每次渲染都产生新的组件类型，
// 导致整棵子树被卸载重挂（Tooltip 状态、DOM 与焦点全部丢失）。回调一律由 props 传入。

function NodeRow({ entry, depth, onOpenDialog, onFreeze }) {
  const { node, children } = entry
  const childKindsList = childKinds(node.scope, node.kind)
  return (
    <>
      <div
        className="group flex items-center gap-2 rounded-lg px-3 py-2 hover:bg-muted/60"
        style={{ marginLeft: `${depth * 28}px` }}
      >
        <GitBranchIcon className="size-4 shrink-0 text-muted-foreground/60" />
        <span className="truncate font-medium">{node.name}</span>
        <Badge variant="secondary" className="shrink-0 text-xs">
          {kindLabel(node.kind)}
        </Badge>
        {/* 原先这里有个「可挂题」徽标，只标出末端的学科/课程。2026-09-24 起任意层级都能
            挂题（见 lib/subject-nodes.js），徽标会出现在每一行上，纯噪声，故去掉。 */}
        {node.is_frozen && (
          <Badge variant="destructive" className="shrink-0 text-xs">
            已冻结
          </Badge>
        )}
        {/* group-focus-within：键盘 Tab 到操作按钮时同样可见（原先仅 hover 可见） */}
        <div className="ml-auto flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
          {childKindsList.length > 0 && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    aria-label={`添加${kindLabel(childKindsList[0])}`}
                    onClick={() => onOpenDialog("create-child", { node })}
                  >
                    <PlusIcon className="size-3.5" />
                  </Button>
                }
              />
              <TooltipContent>添加{kindLabel(childKindsList[0])}</TooltipContent>
            </Tooltip>
          )}
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  aria-label="重命名"
                  onClick={() => onOpenDialog("rename", { node })}
                >
                  <PencilIcon className="size-3.5" />
                </Button>
              }
            />
            <TooltipContent>重命名</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  aria-label={node.is_frozen ? "解冻" : "冻结"}
                  onClick={() => onFreeze(node)}
                >
                  {node.is_frozen ? (
                    <CircleCheckIcon className="size-3.5 text-emerald-600" />
                  ) : (
                    <SnowflakeIcon className="size-3.5" />
                  )}
                </Button>
              }
            />
            <TooltipContent>
              {node.is_frozen ? "解冻（恢复挂新题）" : "冻结（暂停挂新题，仅本节点）"}
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7 text-destructive"
                  aria-label="删除"
                  onClick={() => onOpenDialog("delete", { node })}
                >
                  <Trash2Icon className="size-3.5" />
                </Button>
              }
            />
            <TooltipContent>删除</TooltipContent>
          </Tooltip>
        </div>
      </div>
      {children.map((c) => (
        <NodeRow
          key={c.node.id}
          entry={c}
          depth={depth + 1}
          onOpenDialog={onOpenDialog}
          onFreeze={onFreeze}
        />
      ))}
    </>
  )
}

// 删除确认单独成一个组件、只在删除时挂载：TreeManager 常挂载时，React Compiler 会把
// handleDelete 的记忆化缓存键提成渲染期求值的 `action.node.id`，action 为 null 就抛
// "Cannot read properties of null (reading 'node')"。挪进只在删除分支挂载的组件后，
// 求值必然发生在 node 非空之后（同 confirm-dialog 顶部那条条件挂载约定）。
function DeleteNodeDialog({ node, onClose, onDeleted }) {
  const [preview, setPreview] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    createClient()
      .rpc("admin_node_delete_preview", { p_node_id: node.id })
      .then(({ data, error: err }) => {
        if (!alive) return
        if (err) setError(err.message)
        else setPreview(data)
      })
    return () => {
      alive = false
    }
  }, [node.id])

  // 这些引用不能静默删除：试卷/班级/导入任务，以及任何被试卷引用的题目
  const blocked =
    Number(preview?.papers ?? 0) > 0 ||
    Number(preview?.classes ?? 0) > 0 ||
    Number(preview?.import_jobs ?? 0) > 0 ||
    Number(preview?.paper_questions ?? 0) > 0

  async function handleDelete() {
    if (busy || blocked) return
    setBusy(true)
    // 单叶、无题的节点仍可用旧的 admin_delete_node（0168 未执行时也能删空节点）；
    // 有子树/题目时必须走级联 RPC。
    const legacy =
      Number(preview?.nodes ?? 0) === 1 && Number(preview?.questions ?? 0) === 0
    const fn = legacy ? "admin_delete_node" : "admin_node_delete_cascade"
    const { error: err } = await createClient().rpc(fn, { p_node_id: node.id })
    setBusy(false)
    if (err) {
      const missing = /admin_node_delete_cascade|Could not find the function|PGRST202/i.test(
        err.message ?? ""
      )
      toast.error(
        missing
          ? "删除接口未部署：请先在数据库执行迁移 0168_cascade_delete_nodes_tags.sql"
          : err.message
      )
      return
    }
    toast.success("节点及其下题目已删除")
    await onDeleted()
    onClose()
  }

  return (
    <Dialog open onOpenChange={(v) => !v && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>删除节点「{node.name}」？</DialogTitle>
          <DialogDescription>
            子节点与节点下的题目会一起删除；题目一旦被任何试卷引用、或节点下还有班级/试卷/
            AI 解析任务，整次删除会被阻止。绝不删除试卷或成绩。
          </DialogDescription>
        </DialogHeader>

        {error ? (
          <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}（若提示函数不存在，请先执行迁移 0168）
          </p>
        ) : !preview ? (
          <p className="flex items-center gap-2 py-3 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" /> 正在统计影响范围…
          </p>
        ) : (
          <div className="space-y-2 rounded-lg border bg-muted/40 p-3 text-sm">
            <p>
              子树节点 <span className="font-medium">{preview.nodes}</span> 个 · 题目{" "}
              <span className="font-medium">{preview.questions}</span> 道
            </p>
            <p className={Number(preview.paper_questions) > 0 ? "font-medium text-rose-600" : "text-muted-foreground"}>
              被试卷引用 {preview.paper_questions} 道
            </p>
            <p className={Number(preview.papers) > 0 ? "font-medium text-rose-600" : "text-muted-foreground"}>
              节点下的试卷 {preview.papers} 份
            </p>
            <p className={Number(preview.classes) > 0 ? "font-medium text-rose-600" : "text-muted-foreground"}>
              节点下的班级 {preview.classes} 个
            </p>
            <p className={Number(preview.import_jobs) > 0 ? "font-medium text-rose-600" : "text-muted-foreground"}>
              节点下的 AI 解析任务 {preview.import_jobs} 个
            </p>
            <p className="text-xs text-muted-foreground">
              资料 {preview.materials} 份会改为「未归类」；练习作答{" "}
              {preview.practice_answers} 条、考试作答 {preview.exam_answers} 条随题删除。
            </p>
            {blocked && (
              <p className="font-medium text-rose-600">
                存在阻断项：请先把试卷/班级/导入任务处理掉，并把被引用的题目移出试卷。
              </p>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button
            className="bg-destructive hover:bg-destructive/90"
            disabled={busy || !preview || blocked}
            onClick={handleDelete}
          >
            {busy && <Loader2Icon className="size-4 animate-spin" />}
            删除节点及其下题目
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ScopePane({ scope, trees, onOpenDialog, onFreeze }) {
  const list = trees[scope]
  const rootKind = scope === "common" ? KIND_LABELS.discipline : KIND_LABELS.category
  return (
    <div className="rounded-xl border">
      {list.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-14 text-center">
          <GitBranchIcon className="size-10 text-muted-foreground/50" />
          <div className="space-y-1">
            <p className="font-medium">{scopeLabel(scope)}为空</p>
            <p className="text-sm text-muted-foreground">
              先创建根{rootKind}，再在节点上逐级添加子节点
            </p>
          </div>
          <Button onClick={() => onOpenDialog("create-root", { scope })}>
            <PlusIcon /> 创建{rootKind}
          </Button>
        </div>
      ) : (
        <div className="p-2">
          <div className="mb-2 flex items-center justify-between px-2 pt-1">
            <p className="text-sm font-medium">
              {scopeLabel(scope)}
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                {countNodes(list)} 个节点
              </span>
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => onOpenDialog("create-root", { scope })}
            >
              <PlusIcon className="size-4" /> 新建{rootKind}
            </Button>
          </div>
          {list.map((t) => (
            <NodeRow
              key={t.node.id}
              entry={t}
              depth={0}
              onOpenDialog={onOpenDialog}
              onFreeze={onFreeze}
            />
          ))}
        </div>
      )}
    </div>
  )
}

export function TreeManager({ nodes, onChanged }) {
  // 数据由 TreeViews 持有（nodes 是那份活数据，onChanged 请它重查一次）——
  // 不在这里自己存一份：视图一切换组件就重建，本地副本会落回页面那一次查询的旧树。
  const [busy, setBusy] = useState(false)
  const trees = useMemo(() => buildTrees(nodes), [nodes])
  const hasAny = nodes.length > 0

  // 动作：{ type, node?, scope?, name?, value }
  const [action, setAction] = useState(null)
  const [name, setName] = useState("")

  // 写成功后：先让本页重查（列表/画布立刻看到），再喊服务端一声把参考数据缓存作废 ——
  // 出题、题库、班级那些页面靠的是后者（见 lib/actions/reference.js）。
  async function afterWrite() {
    await onChanged()
    refreshReferenceQuietly("subjectNodes")
  }

  async function run(fn, params, msg) {
    setBusy(true)
    const supabase = createClient()
    const { error } = await supabase.rpc(fn, params)
    setBusy(false)
    if (error) {
      toast.error(error.message)
      return false
    }
    toast.success(msg)
    await afterWrite()
    return true
  }

  async function handleSubmit() {
    const a = action
    if (!a) return
    const v = name.trim()
    if (!v) return
    let ok = false
    if (a.type === "create-root") {
      const kind = a.scope === "common" ? "discipline" : "category"
      ok = await run(
        "admin_create_subject_node",
        { p_scope: a.scope, p_kind: kind, p_parent_id: null, p_name: v, p_sort_order: 0 },
        "节点已创建"
      )
    } else if (a.type === "create-child") {
      const kinds = childKinds(a.node.scope, a.node.kind)
      ok = await run(
        "admin_create_subject_node",
        { p_scope: a.node.scope, p_kind: kinds[0], p_parent_id: a.node.id, p_name: v, p_sort_order: 0 },
        "子节点已创建"
      )
    } else if (a.type === "rename") {
      ok = await run("admin_rename_node", { p_node_id: a.node.id, p_name: v }, "已重命名")
    }
    if (ok) setAction(null)
  }

  async function handleFreeze(node) {
    await run(
      "admin_set_node_frozen",
      { p_node_id: node.id, p_frozen: !node.is_frozen },
      node.is_frozen ? "已解冻" : "已冻结"
    )
  }

  function openDialog(type, extra = {}) {
    setName("")
    setAction({ type, ...extra })
  }

  const actionTitle = (() => {
    if (!action) return ""
    switch (action.type) {
      case "create-root":
        return `创建${scopeLabel(action.scope)}根${action.scope === "common" ? "学科" : "大类"}`
      case "create-child":
        return `在「${action.node.name}」下添加${kindLabel(childKinds(action.node.scope, action.node.kind)[0])}`
      case "rename":
        return `重命名「${action.node.name}」`
      default:
        return ""
    }
  })()

  return (
    <div className="space-y-4">
      {!hasAny && (
        <div className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
          树是空的：请先创建公共科目（语文、数学…）与专业目录（大类 → 专业 → 课程）的根节点。
        </div>
      )}
      <Tabs defaultValue="common">
        <TabsList>
          <TabsTrigger value="common">公共科目</TabsTrigger>
          <TabsTrigger value="vocational">专业目录</TabsTrigger>
        </TabsList>
        <TabsContent value="common" className="mt-2">
          <ScopePane
            scope="common"
            trees={trees}
            onOpenDialog={openDialog}
            onFreeze={handleFreeze}
          />
        </TabsContent>
        <TabsContent value="vocational" className="mt-2">
          <ScopePane
            scope="vocational"
            trees={trees}
            onOpenDialog={openDialog}
            onFreeze={handleFreeze}
          />
        </TabsContent>
      </Tabs>

      {/* 新建/重命名对话框 */}
      <Dialog open={action && action.type !== "delete"} onOpenChange={(v) => !v && !busy && setAction(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{actionTitle}</DialogTitle>
            <DialogDescription>
              {action?.type === "create-child" &&
                "父级校验自动执行：兄弟节点名称不能重复、层级关系必须正确。"}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <Label htmlFor="node-name">
              {action?.type === "rename" ? "新名称" : "名称"}
            </Label>
            <Input
              id="node-name"
              maxLength={50}
              placeholder={action?.type === "rename" ? action?.node?.name : "节点名称"}
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSubmit()}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAction(null)} disabled={busy}>
              取消
            </Button>
            <Button onClick={handleSubmit} disabled={busy || !name.trim()}>
              {busy && <Loader2Icon className="size-4 animate-spin" />}
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 删除确认：条件挂载 + 独立组件，理由见 DeleteNodeDialog 顶部注释 */}
      {action?.type === "delete" && (
        <DeleteNodeDialog
          node={action.node}
          onClose={() => setAction(null)}
          onDeleted={afterWrite}
        />
      )}
    </div>
  )
}

function countNodes(rows) {
  let n = 0
  const walk = (list) => {
    for (const t of list) {
      n++
      walk(t.children)
    }
  }
  walk(rows)
  return n
}
