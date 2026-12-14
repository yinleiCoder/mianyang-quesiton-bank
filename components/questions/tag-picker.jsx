"use client"

// 知识点标签选择器：搜索已有标签（同名不区分大小写）+ 回车新建（create_tag RPC）。
// value: [{id,name}]（新标签即时回调）；标签随草稿保存，改名校验在提交时走 DB 快照。
//
// **学科隔离 + 层级（0096）**：候选只出**这道题所属科目子树下**的知识点，
// 新键的标签直接落在那个科目上。隔离靠的是"新建时就归位"这一条——
// 只筛不建，教师一敲回车就又造出一个跨学科的裸标签，隔离当天就漏。
//
// subjectNodeId 为空时（题目还没选科目）**不过滤**：那时连"属于哪个学科"都还没定，
// 按 null 硬筛只会把候选清空，是坏掉而不是隔离。
import { useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import { refreshReferenceQuietly } from "@/lib/reference-refresh"
import { createFuse, searchFuse } from "@/lib/fuzzy"
import { useDebounced } from "@/lib/use-debounced"
import { tagIndex, tagOptionsInScope, TAG_FULL_COLUMNS } from "@/lib/tag-tree"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Loader2Icon, PlusIcon, SearchIcon, XIcon } from "lucide-react"

export function TagPicker({
  value = [],
  onChange,
  allowCreate = true,
  subjectNodeId = null,
  nodes = [],
}) {
  const [all, setAll] = useState(null) // null=加载中；全量标签列表（量级小）
  const [q, setQ] = useState("")
  const [creating, setCreating] = useState(false)
  const [focused, setFocused] = useState(false)
  // 下拉渲染到 body（portal）：卡片 Card 自带 overflow-hidden，absolute 定位的下拉
  // 一旦超出卡片底部就会被裁掉，看起来像被下方区域盖住了。fixed + portal 不受任何
  // 祖先裁剪/层叠上下文影响。
  const anchorRef = useRef(null)
  const [menuRect, setMenuRect] = useState(null)

  function placeMenu() {
    const rect = anchorRef.current?.getBoundingClientRect()
    if (!rect) return
    setMenuRect({ top: rect.bottom + 4, left: rect.left, width: rect.width })
  }

  useEffect(() => {
    if (!focused) {
      setMenuRect(null)
      return
    }
    const update = () => placeMenu()
    update()
    window.addEventListener("resize", update)
    window.addEventListener("scroll", update, true)
    return () => {
      window.removeEventListener("resize", update)
      window.removeEventListener("scroll", update, true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focused])

  useEffect(() => {
    let alive = true
    ;(async () => {
      const supabase = createClient()
      const { data } = await supabase.from("tags").select(TAG_FULL_COLUMNS).order("name")
      if (alive) setAll(data ?? [])
    })()
    return () => {
      alive = false
    }
  }, [])

  // 调用方可能用空串表示"还没选科目"（表单初始值常见），但空串传给 PostgREST 的
  // uuid 参数不会被当成"没传"，而是报 `invalid input syntax for type uuid: ""`。
  // 组件对外口径是"空 = null"，这里归一一次，新建标签与候选过滤都用它。
  const scopeId = subjectNodeId || null

  // 卡在"科目还没选"上：这时不筛（见文件头），但要说一句，
  // 否则教师会以为知识点怎么变少了。
  const scoped = Boolean(scopeId)
  // DFS 顺序：父知识点先出现，子知识点紧随其后；搜索仍走 fuzzy
  const pool = useMemo(
    () => tagOptionsInScope(all, scopeId, nodes).map((row) => row.tag),
    [all, scopeId, nodes]
  )
  const { ancestorPathOf } = useMemo(() => tagIndex(all ?? []), [all])

  const selectedIds = new Set(value.map((t) => t.id))
  const s = q.trim().toLowerCase()
  // 候选：未选中的标签。空输入 = 前 8 个；输入时走**模糊匹配**——
  // 标签是人手敲的，"excel函数" 与 "函数 Excel" 该搜到同一个（includes 做不到）。
  // 列表小（全量在客户端），防抖只为统一口径，150ms 感觉不出来。
  const qd = useDebounced(q.trim(), 150)
  const fuse = useMemo(() => createFuse(pool, ["name"]), [pool])
  const suggestions = useMemo(() => {
    if (!qd) return pool.filter((t) => !selectedIds.has(t.id)).slice(0, 8)
    return searchFuse(fuse, qd, 8).filter((t) => !selectedIds.has(t.id))
    // selectedIds 每次渲染都是新的 Set，但语义只跟 value 走
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pool, fuse, qd, value])

  const addExisting = (t) => {
    onChange([...value, t])
    setQ("")
  }

  async function createAndAdd() {
    if (creating) return
    // 没有科目就**不建**：裸标签（subject_node_id 为 null）不会出现在任何学科的候选里，
    // 建完就"失踪"，正是 0096 要治的病。这里挡住并说清楚下一步该点什么，
    // 而不是把空值发给 create_tag 换回一句 `invalid input syntax for type uuid: ""`。
    if (!scopeId) {
      toast.warning("请先选择所属科目，再新建知识点标签")
      return
    }
    setCreating(true)
    const supabase = createClient()
    // 带上科目：新知识点从出生起就归在这个学科下（0096）。
    // 只传 p_name 的旧写法会造出"未归类"的裸标签，正是这次要治的病。
    const { data: id, error } = await supabase.rpc("create_tag", {
      p_name: s,
      p_subject_node_id: scopeId,
    })
    setCreating(false)
    if (error) {
      // 同一学科下已有同名 → 找到并选中（**只在候选池里找**：
      // 别的学科下同名的标签不该被这道题选中）
      const dup = pool.find((t) => t.name.toLowerCase() === s)
      if (dup) {
        if (!selectedIds.has(dup.id)) addExisting(dup)
        else toast.info("该标签已在下方列表中")
        return
      }
      toast.error(error.message)
      return
    }
    const tag = { id, name: q.trim(), subject_node_id: scopeId, parent_id: null }
    setAll((prev) => (prev ? [...prev, tag] : [tag]))
    addExisting(tag)
    // 本页候选池已就地补上，但题库 /bank 的筛选条与标签管理页读的是服务端那份缓存，
    // 得喊一声（见 lib/actions/reference.js）
    refreshReferenceQuietly("tags")
  }

  const onKeyDown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault()
      const exact = pool.find(
        (t) => !selectedIds.has(t.id) && t.name.toLowerCase() === s
      )
      if (exact) addExisting(exact)
      else if (allowCreate && s) createAndAdd()
    }
    if (e.key === "Escape") setFocused(false)
  }

  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.map((t) => (
            <Badge key={t.id} variant="secondary" className="gap-1 pr-1">
              {t.name}
              <button
                type="button"
                aria-label={`移除标签 ${t.name}`}
                onClick={() => onChange(value.filter((x) => x.id !== t.id))}
                className="rounded-sm text-muted-foreground hover:text-foreground"
              >
                <XIcon className="size-3" />
              </button>
            </Badge>
          ))}
        </div>
      )}
      <div className="relative" ref={anchorRef}>
        <SearchIcon className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          className="pl-8"
          placeholder="搜索或输入新知识点标签，回车添加"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onFocus={() => {
            setFocused(true)
            placeMenu()
          }}
          onBlur={() => setTimeout(() => setFocused(false), 150)}
          onKeyDown={onKeyDown}
        />
        {focused &&
          menuRect &&
          createPortal(
            <div
              style={{ top: menuRect.top, left: menuRect.left, width: menuRect.width }}
              className="fixed z-50 max-h-56 overflow-y-auto rounded-lg border bg-background p-1 shadow-lg"
              onMouseDown={(e) => {
                // 点在菜单空白/滚动条上时别让输入框失焦，否则 150ms 后菜单自己收起
                if (e.target === e.currentTarget) e.preventDefault()
              }}
            >
              {all === null || creating ? (
                <p className="flex items-center gap-2 px-2 py-1.5 text-sm text-muted-foreground">
                  {creating && <Loader2Icon className="size-3.5 animate-spin" />}
                  {creating ? "正在创建…" : "加载中…"}
                </p>
              ) : suggestions.length > 0 ? (
                suggestions.map((t) => {
                  // 有父级才显示路径，且只显示**祖先**那段（自己的名字已经在左边）
                  const ancestors = ancestorPathOf(t.id)
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault()
                        addExisting(t)
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                    >
                      <span className="truncate">
                        {ancestors && (
                          <span className="text-muted-foreground">{ancestors} / </span>
                        )}
                        {t.name}
                      </span>
                      {q.trim() && (
                        <span className="shrink-0 text-xs text-muted-foreground">已存在</span>
                      )}
                    </button>
                  )
                })
              ) : !scoped && s ? (
                // 没选科目就不给"新建"按钮：摆在面前的按钮点了只会被拒，
                // 不如直接把顺序说清楚（回车时另有一句 toast，见 createAndAdd）
                <p className="px-2 py-1.5 text-sm text-muted-foreground">
                  没有找到「{q.trim()}」。先选定所属科目，再来新建知识点标签。
                </p>
              ) : s ? (
                // 无匹配 → 回车/点击新建（名称即输入值，落在本题所属科目下）
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault()
                    createAndAdd()
                  }}
                  className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                >
                  <PlusIcon className="size-3.5" />
                  新建标签「{q.trim()}」
                </button>
              ) : (
                <p className="px-2 py-1.5 text-sm text-muted-foreground">
                  {value.length
                    ? "已选择全部可选标签"
                    : scoped
                      ? "暂无可选标签，输入名称回车即可创建"
                      : "暂无可选标签。请先选定所属科目，再新建知识点标签。"}
                </p>
              )}
            </div>,
            document.body
          )}
      </div>
      {!scoped && (
        <p className="text-xs text-muted-foreground">
          还没选科目：候选暂列全部知识点；选定科目后才能新建，且只显示该学科下的。
        </p>
      )}
    </div>
  )
}
