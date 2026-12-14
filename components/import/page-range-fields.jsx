"use client"

// 页码范围输入（题目源 / 答案区共用）。
//
// 输入过程中**不夹紧**：以前 onChange 里立刻 Math.max(from, ...) 会把逐位输入吃掉——
// 起始页 10、总页数 30 时，想在末尾输入 25：先敲 "2" 被夹回 10，再敲 "5" 变成 "105"
// 又夹回 30，于是怎么输都跳回最大页。现在草稿照单全收，失焦或回车时才归一化到
// [1, pages] 且保证 from ≤ to。
import { useState } from "react"
import { Input } from "@/components/ui/input"

function clampInt(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

function parseDraft(text) {
  const n = Number.parseInt(text, 10)
  return Number.isFinite(n) ? n : null
}

export function PageRangeFields({
  label,
  unit,
  pages,
  from,
  to,
  onChange,
  children,
}) {
  const maxPage = Math.max(1, Number(pages) || 1)
  const [fromDraft, setFromDraft] = useState(String(from))
  const [toDraft, setToDraft] = useState(String(to))
  const [synced, setSynced] = useState({ from, to, pages })

  // 外部改了范围（换文件 / 清空）时把草稿拉回新值；渲染期同步，不用 effect。
  if (synced.from !== from || synced.to !== to || synced.pages !== pages) {
    setSynced({ from, to, pages })
    setFromDraft(String(from))
    setToDraft(String(to))
  }

  function commit(nextFromText, nextToText) {
    const nextFrom = clampInt(parseDraft(nextFromText) ?? from, 1, maxPage)
    // 起止都按新草稿算：起始页改大超过原末尾时，末尾跟着抬到起始页
    const nextTo = clampInt(parseDraft(nextToText) ?? to, nextFrom, maxPage)
    const fixedTo = Math.max(nextTo, nextFrom)
    setSynced({ from: nextFrom, to: fixedTo, pages })
    setFromDraft(String(nextFrom))
    setToDraft(String(fixedTo))
    if (nextFrom !== from || fixedTo !== to) onChange?.(nextFrom, fixedTo)
  }

  function handleKeyDown(e) {
    if (e.key === "Enter") {
      e.preventDefault()
      commit(fromDraft, toDraft)
    }
  }

  // 预览的「共 N 页」：草稿处于合法区间时实时跟着变，否则退回已生效的范围
  const draftFrom = parseDraft(fromDraft)
  const draftTo = parseDraft(toDraft)
  const liveValid =
    draftFrom != null &&
    draftTo != null &&
    draftFrom >= 1 &&
    draftFrom <= maxPage &&
    draftTo >= draftFrom &&
    draftTo <= maxPage
  const count = liveValid ? draftTo - draftFrom + 1 : to - from + 1

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <span className="text-xs text-muted-foreground">
        {label}（{unit}）：
      </span>
      <Input
        type="number"
        inputMode="numeric"
        min={1}
        max={maxPage}
        value={fromDraft}
        onChange={(e) => setFromDraft(e.target.value.replace(/\D/g, ""))}
        onBlur={() => commit(fromDraft, toDraft)}
        onKeyDown={handleKeyDown}
        aria-label={`起始${unit}`}
        className="w-20"
      />
      <span className="text-xs text-muted-foreground">到</span>
      <Input
        type="number"
        inputMode="numeric"
        min={from}
        max={maxPage}
        value={toDraft}
        onChange={(e) => setToDraft(e.target.value.replace(/\D/g, ""))}
        onBlur={() => commit(fromDraft, toDraft)}
        onKeyDown={handleKeyDown}
        aria-label={`末尾${unit}`}
        className="w-20"
      />
      <span className="text-xs text-muted-foreground">
        共 {count} {unit}
      </span>
      {children}
    </div>
  )
}
