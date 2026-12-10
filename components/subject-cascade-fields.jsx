"use client"

// 科目级联（科目 → 专业 → 课程；公共学科只有两级：学科 → 课程）。
//
// 与 Flutter lib/widgets/subject_cascade_field.dart 同一套语义：
//   · **筛选值只有一个**（最深已选节点），各级选中态由 ancestorChain 反推；
//   · 某级选「不限」= 停在上一级（选了大类不选专业，就是整个大类）；
//   · 选项只显示节点名：同一父节点下不会重名，不必印整条路径。
//
// 节点可以挂在任意层级（0075/0060），所以三级都能选；页面不要自己再按 kind 过滤。
import { ancestorChain, childNodes, kindLabel } from "@/lib/subject-nodes"

// 这一级的选项是什么类型（专业 / 课程）。跟着数据走：公共科目树只有两级，
// 写死「专业」会在公共科目上撒谎；同级混了多种类型（脏数据）时才退回默认词。
function kindLabelOf(children, fallback) {
  const kinds = new Set(children.map((node) => node.kind))
  return kinds.size === 1 ? kindLabel([...kinds][0]) : fallback
}

function LevelSelect({ label, nodes, value, onChange, placeholder = "不限", compact }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <select
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value || null)}
        className={
          compact
            ? "h-9 min-w-28 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring"
            : "h-9 w-full rounded-md border bg-transparent px-3 text-sm outline-none focus-visible:border-ring"
        }
      >
        <option value="">{placeholder}</option>
        {nodes.map((node) => (
          <option key={node.id} value={node.id}>
            {node.name}
          </option>
        ))}
      </select>
    </label>
  )
}

export function SubjectCascadeFields({
  nodes = [],
  value = "",
  onChange,
  compact = false,
  placeholder = "不限",
}) {
  const chain = ancestorChain(nodes, value)
  const picked1 = chain[0] ?? null
  const picked2 = chain[1] ?? null
  const picked3 = chain[2] ?? null

  // 顶级是两棵树的根混在一起：公共学科（语文…）与专业大类（汽修…）。
  const level1 = childNodes(nodes, null)
  const level2 = picked1 ? childNodes(nodes, picked1) : []
  const level3 = picked2 ? childNodes(nodes, picked2) : []

  return (
    <div className={compact ? "flex flex-wrap items-end gap-2" : "grid gap-3 sm:grid-cols-3"}>
      <LevelSelect
        label="科目"
        nodes={level1}
        value={picked1}
        placeholder={placeholder}
        compact={compact}
        onChange={(id) => onChange?.(id ?? "")}
      />
      {level2.length > 0 && (
        <LevelSelect
          label={kindLabelOf(level2, "专业")}
          nodes={level2}
          value={picked2}
          placeholder={placeholder}
          compact={compact}
          // 「不限」= 停在上一级：选了大类不选专业，就是整个大类
          onChange={(id) => onChange?.(id ?? picked1 ?? "")}
        />
      )}
      {level3.length > 0 && (
        <LevelSelect
          label={kindLabelOf(level3, "课程")}
          nodes={level3}
          value={picked3}
          placeholder={placeholder}
          compact={compact}
          onChange={(id) => onChange?.(id ?? picked2 ?? picked1 ?? "")}
        />
      )}
    </div>
  )
}
