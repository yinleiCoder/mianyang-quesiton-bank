"use client"

// 题库筛选条：改动即改写 URL 查询参数，由服务端题库页按新条件重新装配（无本地数据状态）。
import { useState } from "react"
import { useRouter, usePathname } from "next/navigation"
import { QTYPES } from "@/lib/question-model"
import { tagsInScope, tagIndex } from "@/lib/tag-tree"
import { bankQueryString, hasBankFilters } from "@/lib/bank-query"
import { SubjectCascadeFields } from "@/components/subject-cascade-fields"
import { Button } from "@/components/ui/button"
import { SearchIcon, XIcon } from "lucide-react"

export function BankFilters({ nodes, tags, value }) {
  const router = useRouter()
  const pathname = usePathname() ?? "/bank"
  const [kw, setKw] = useState(value.kw ?? "")

  // 知识点跟着「当前科目」收口（0163 起 anon 也能读 tags.subject_node_id）。
  // 没选科目时列全部——这不是隔离漏了，是调用方不知道学科时硬过滤会把列表清空。
  const { pathOf } = tagIndex(tags ?? [])
  const tagOptions = tagsInScope(tags, value.node, nodes)
    .map((tag) => ({ id: tag.id, label: pathOf(tag.id) || tag.name }))
    .sort((a, b) => a.label.localeCompare(b.label, "zh-Hans-CN"))

  // 改动即改写 URL（不带 page：换筛选条件回到第一页）
  function go(patch) {
    const qs = bankQueryString({ ...value, ...patch })
    router.push(qs ? `${pathname}?${qs}` : pathname)
  }

  function changeNode(nodeId) {
    // 换了科目后，原来选的知识点可能已经不在范围内：连同 tag 一起清掉，
    // 否则 URL 里留着它、下拉却显示「全部标签」，两边对不上。
    const stillInScope = nodeId
      ? tagsInScope(tags, nodeId, nodes).some((tag) => tag.id === value.tag)
      : true
    go({ node: nodeId, tag: stillInScope ? undefined : "" })
  }

  const clearable = hasBankFilters(value)

  return (
    <form
      className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-7"
      onSubmit={(e) => {
        e.preventDefault()
        go({ kw: kw.trim() })
      }}
    >
      {/* 每个筛选项一律 flex-col：标签在上、控件在下。裸 <select> 会跟标签排到同一行。 */}
      <label className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">题干关键词</span>
        <span className="relative block">
          <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={kw}
            onChange={(e) => setKw(e.target.value)}
            placeholder="搜题干（含子题）…"
            className="h-9 w-full rounded-lg border border-input bg-background pl-8 pr-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </span>
      </label>

      {/* 科目/专业/课程三级；值仍是同一个 node 参数（最深已选节点，服务端按子树展开） */}
      <div className="sm:col-span-2 xl:col-span-3">
        <SubjectCascadeFields nodes={nodes} value={value.node ?? ""} onChange={changeNode} compact />
      </div>

      <label className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">知识点</span>
        <select
          value={value.tag ?? ""}
          onChange={(e) => go({ tag: e.target.value })}
          className="h-9 w-full rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring"
        >
          <option value="">全部知识点</option>
          {tagOptions.map((tag) => (
            <option key={tag.id} value={tag.id}>
              {tag.label}
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">题型</span>
        <select
          value={value.qtype ?? ""}
          onChange={(e) => go({ qtype: e.target.value })}
          className="h-9 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring"
        >
          <option value="">全部题型</option>
          {QTYPES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
      </label>

      <div className="flex items-end gap-2">
        <label className="flex flex-1 flex-col gap-1">
          <span className="text-xs text-muted-foreground">难度</span>
          <select
            value={value.diff ?? ""}
            onChange={(e) => go({ diff: e.target.value })}
            className="h-9 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring"
          >
            <option value="">全部难度</option>
            <option value="1">易</option>
            <option value="2">中</option>
            <option value="3">难</option>
          </select>
        </label>
        {clearable && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setKw("")
              router.push(pathname)
            }}
          >
            <XIcon className="size-3.5" /> 清除
          </Button>
        )}
      </div>
    </form>
  )
}
