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
import {
  INSIGHT_DAY_OPTIONS,
  filterInsightClasses,
  insightQueryString,
} from "@/lib/insights"
import { nodePathOf } from "@/lib/subject-nodes"
import { tagOptionLabel, tagOptionsInScope, tagsInScope } from "@/lib/tag-tree"
import { TreePicker } from "@/components/admin/tree-picker"
import { CitySchoolFields } from "@/components/city-school-fields"
import { Button } from "@/components/ui/button"
import { XIcon } from "lucide-react"

export function InsightScopePicker({
  role = "student",
  classes = [],
  nodes = [],
  tags = [],
  cities = [],
  schools = [],
  value,
}) {
  const router = useRouter()
  const pathname = usePathname() ?? (role === "teacher" ? "/insights/students" : "/insights")
  const [nodeOpen, setNodeOpen] = useState(false)

  const current = {
    classId: value?.classId ?? "",
    nodeId: value?.nodeId ?? "",
    tagId: value?.tagId ?? "",
    cityId: value?.cityId ?? "",
    schoolId: value?.schoolId ?? "",
    days: value?.days ?? INSIGHT_DAY_OPTIONS[INSIGHT_DAY_OPTIONS.length - 1],
  }
  const selectedNode = current.nodeId ? (nodes ?? []).find((n) => n.id === current.nodeId) : null

  // 只列出「有可见班级」的学校/市：教师只能看本校，管理员能看到全部有班级的学校。
  // 选一个完全没有班级的学校只会得到空页，不如不给选项。
  const schoolsWithClasses = useMemo(() => {
    const ids = new Set((classes ?? []).map((c) => c.schoolId).filter(Boolean))
    return (schools ?? []).filter((s) => ids.has(s.id))
  }, [classes, schools])
  const cityOptions = useMemo(() => {
    const ids = new Set(schoolsWithClasses.map((s) => s.city_id).filter(Boolean))
    return (cities ?? []).filter((c) => ids.has(c.id))
  }, [cities, schoolsWithClasses])
  // 市过滤必须比班级上的 cityId（由学校推导），不能拿 schoolId 比 cityId
  const visibleClasses = useMemo(
    () => filterInsightClasses(classes, current),
    [classes, current.cityId, current.schoolId]
  )

  // 按已选科目范围收口知识点（学科隔离口径见 lib/tag-tree.js 的 tagsInScope）
  const scopedTags = useMemo(
    () => tagOptionsInScope(tags, current.nodeId, nodes),
    [tags, nodes, current.nodeId]
  )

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
        <>
          <CitySchoolFields
            cities={cityOptions}
            schools={schoolsWithClasses}
            value={{ cityId: current.cityId, schoolId: current.schoolId }}
            onChange={(next) => {
              // 换市后如果没选学校，自动落该市第一所（班级是这一页的主轴，不能悬空）；
              // 主动选「全部学校 / 全部市」时保留空值，不能再兜底第一所（否则像没反应）。
              const cityChanged = next.cityId !== current.cityId
              const nextSchool =
                next.schoolId ||
                (cityChanged && next.cityId
                  ? (schoolsWithClasses.find((s) => s.city_id === next.cityId)?.id ?? "")
                  : "")
              go({ cityId: next.cityId, schoolId: nextSchool, classId: "" })
            }}
            allCityLabel="全部市"
            allSchoolLabel="全部学校"
            compact
          />
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">班级</span>
            <select
              value={current.classId}
              onChange={(e) => go({ classId: e.target.value })}
              disabled={visibleClasses.length === 0}
              className="h-9 max-w-56 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring disabled:opacity-60"
            >
              {visibleClasses.length === 0 && <option value="">没有可查看的班级</option>}
              {visibleClasses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        </>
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
          {scopedTags.map((row) => (
            <option key={row.tag.id} value={row.tag.id}>
              {tagOptionLabel(row)}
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
