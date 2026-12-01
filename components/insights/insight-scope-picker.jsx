"use client"

// 学情洞察的筛选条：班级（教师）/ 科目范围 / 知识点 / 时间窗。
//
// 改动即 router.replace 改写 URL —— 与服务端页面"换 URL = 换数据"的约定一致
//（同 components/bank/bank-filters.jsx）。页面本身不在客户端持有数据或筛选状态。
//
// 为什么用 TreePicker 而不是 NodeField：NodeField 的文案/可选谓词是"选择题目所属科目"
//（冻结节点不可选），而这里是**筛选范围**，任意节点（含冻结）及其子树都能看。
// TreePicker 正是 bank-filters 的同一用法，口径一致。
import { useMemo, useState } from "react"
import { usePathname, useRouter } from "next/navigation"
import { INSIGHT_DAY_OPTIONS, insightQueryString } from "@/lib/insights"
import { nodePathOf } from "@/lib/subject-nodes"
import { tagIndex, tagsInScope } from "@/lib/tag-tree"
import { TreePicker } from "@/components/admin/tree-picker"
import { Button } from "@/components/ui/button"
import { XIcon } from "lucide-react"

export function InsightScopePicker({ role = "student", classes = [], nodes = [], tags = [], value }) {
  const router = useRouter()
  const pathname = usePathname() ?? (role === "teacher" ? "/insights/students" : "/insights")
  const [nodeOpen, setNodeOpen] = useState(false)

  const current = {
    classId: value?.classId ?? "",
    nodeId: value?.nodeId ?? "",
    tagId: value?.tagId ?? "",
    days: value?.days ?? INSIGHT_DAY_OPTIONS[INSIGHT_DAY_OPTIONS.length - 1],
  }
  const selectedNode = current.nodeId ? (nodes ?? []).find((n) => n.id === current.nodeId) : null

  // 按已选科目范围收口知识点（学科隔离口径见 lib/tag-tree.js 的 tagsInScope）
  const scopedTags = useMemo(() => {
    const index = tagIndex(tags)
    return tagsInScope(tags, current.nodeId, nodes)
      .map((t) => ({ ...t, path: index.pathOf(t.id) }))
      .sort((a, b) => a.path.localeCompare(b.path, "zh-Hans-CN"))
  }, [tags, nodes, current.nodeId])

  function go(patch) {
    const next = { ...current, ...patch }
    // 换了科目范围后原标签可能已不在范围内：不能让下拉显示一个选不中的值
    if (patch.nodeId !== undefined && next.tagId) {
      const allowed = tagsInScope(tags, next.nodeId, nodes)
      if (!allowed.some((t) => t.id === next.tagId)) next.tagId = ""
    }
    const qs = insightQueryString(next)
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false })
  }

  return (
    <div className="flex flex-wrap items-end gap-2">
      {role === "teacher" && (
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">班级</span>
          <select
            value={current.classId}
            onChange={(e) => go({ classId: e.target.value })}
            disabled={classes.length === 0}
            className="h-9 max-w-56 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring disabled:opacity-60"
          >
            {classes.length === 0 && <option value="">没有可查看的班级</option>}
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">科目范围</span>
        <span className="flex items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="max-w-56 justify-start font-normal"
            onClick={() => setNodeOpen(true)}
          >
            {selectedNode ? (
              <span className="truncate">{nodePathOf(nodes, selectedNode.id)}</span>
            ) : (
              <span className="text-muted-foreground">全部科目（按节点及其后代）</span>
            )}
          </Button>
          {current.nodeId && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="清除科目筛选"
              onClick={() => go({ nodeId: "" })}
            >
              <XIcon className="size-3.5" />
            </Button>
          )}
        </span>
      </div>

      <label className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">知识点</span>
        <select
          value={current.tagId}
          onChange={(e) => go({ tagId: e.target.value })}
          disabled={scopedTags.length === 0}
          className="h-9 max-w-56 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring disabled:opacity-60"
        >
          <option value="">全部知识点</option>
          {scopedTags.map((t) => (
            <option key={t.id} value={t.id}>
              {t.path !== t.name ? t.path : t.name}
            </option>
          ))}
        </select>
      </label>

      <div className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">时间窗口</span>
        <div className="flex items-center gap-1.5">
          {INSIGHT_DAY_OPTIONS.map((d) => (
            <Button
              key={d}
              type="button"
              size="sm"
              variant={d === current.days ? "default" : "outline"}
              onClick={() => go({ days: d })}
            >
              近 {d} 天
            </Button>
          ))}
        </div>
      </div>

      {(current.nodeId || current.tagId) && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => go({ nodeId: "", tagId: "" })}
        >
          <XIcon className="size-3.5" /> 清除科目 / 知识点
        </Button>
      )}

      <TreePicker
        open={nodeOpen}
        onOpenChange={setNodeOpen}
        nodes={nodes}
        title="按科目范围筛选"
        hint="选择任意节点：统计该节点及其全部后代科目。题目总数按所选子树统计，与开始练习的口径一致。"
        onSelect={(node) => go({ nodeId: node.id })}
      />
    </div>
  )
}
