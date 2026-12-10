"use client"

// 组卷范围里的「知识点」多选：按试卷节点子树收口，只作用于本次组卷（不落库）。
// 选中项以 tag 对象数组交回；父组件把它变成 spec.tag_ids 做硬过滤。
import { useEffect, useMemo, useState } from "react"
import { tagIndex, tagsInScope } from "@/lib/tag-tree"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { SearchIcon } from "lucide-react"

export function TagScopePicker({ tags = [], nodes = [], subjectNodeId = "", value = [], onChange }) {
  const [query, setQuery] = useState("")
  const { pathOf } = useMemo(() => tagIndex(tags ?? []), [tags])

  const options = useMemo(() => {
    return tagsInScope(tags, subjectNodeId, nodes)
      .map((tag) => ({ ...tag, path: pathOf(tag.id) || tag.name }))
      .sort((a, b) => a.path.localeCompare(b.path, "zh-Hans-CN"))
  }, [tags, subjectNodeId, nodes, pathOf])

  const hits = query.trim()
    ? options.filter((tag) => tag.path.toLowerCase().includes(query.trim().toLowerCase()))
    : options
  const selectedIds = new Set(value.map((tag) => tag.id))

  // 换了组卷范围后，已选但不在新范围内的知识点自动去掉（否则界面显示已选、后端却筛成空）
  useEffect(() => {
    if (value.length === 0) return
    const allowed = new Set(options.map((tag) => tag.id))
    const next = value.filter((tag) => allowed.has(tag.id))
    if (next.length !== value.length) onChange?.(next)
  }, [options, value, onChange])

  function toggle(tag) {
    if (selectedIds.has(tag.id)) {
      onChange?.(value.filter((item) => item.id !== tag.id))
    } else {
      onChange?.([...value, tag])
    }
  }

  return (
    <div className="space-y-2">
      <div className="relative">
        <SearchIcon className="absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索知识点…"
          className="h-8 pl-7 text-sm"
        />
      </div>

      {options.length === 0 ? (
        <p className="rounded-md border px-2 py-3 text-center text-xs text-muted-foreground">
          {subjectNodeId ? "当前科目下还没有知识点" : "先选试卷的科目节点，才能按知识点筛选"}
        </p>
      ) : (
        <div className="max-h-40 overflow-y-auto rounded-md border p-1">
          {hits.length === 0 ? (
            <p className="px-2 py-3 text-center text-xs text-muted-foreground">没有匹配的知识点</p>
          ) : (
            hits.map((tag) => (
              <label
                key={tag.id}
                className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs hover:bg-accent"
              >
                <input
                  type="checkbox"
                  checked={selectedIds.has(tag.id)}
                  onChange={() => toggle(tag)}
                  className="size-3.5"
                />
                <span className="truncate">{tag.path}</span>
              </label>
            ))
          )}
        </div>
      )}

      {value.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted-foreground">已选 {value.length} 个：</span>
          {value.map((tag) => (
            <Badge key={tag.id} variant="secondary" className="gap-1 font-normal">
              {tag.name}
              <button
                type="button"
                className="text-muted-foreground hover:text-foreground"
                onClick={() => onChange?.(value.filter((item) => item.id !== tag.id))}
                aria-label={`移除知识点 ${tag.name}`}
              >
                ×
              </button>
            </Badge>
          ))}
        </div>
      )}
    </div>
  )
}
