"use client"

// 试卷分析 / 讲评的班级选择：学校 → 班级级联（0173 起教师可选本校任意班级）。
//
// 数据由服务端按身份筛好传入（见 lib/analytics.js 的 paperClassOptions）：
//   · 教师：学校只有本校一项（不可选）；
//   · 系统管理员：可先选学校，再选该校的班级。
// 选择后只改 URL（scope=class & class=<id>），由服务端页面按新参数重取——
// 与 ScopeTabs / BoardTabs 的「换 URL = 换数据」同一条做法。
import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { analyticsQueryString } from "@/lib/analytics"
import { cn } from "cn"

const selectCls =
  "h-8 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60"

export function ClassScopePicker({
  baseHref,
  tab,
  classId = null,
  classes = [],
  schools = [],
  extraQuery = {},
}) {
  const router = useRouter()

  const schoolOf = (cid) => classes.find((c) => c.class_id === cid)?.school_id ?? null
  const [schoolId, setSchoolId] = useState(
    () => schoolOf(classId) ?? schools[0]?.id ?? classes[0]?.school_id ?? ""
  )

  // URL 里的 class 变了（例如点了别的入口或后退）时，把学校下拉跟上
  useEffect(() => {
    const next = schoolOf(classId)
    if (next && next !== schoolId) setSchoolId(next)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classId])

  const visibleClasses = classes.filter((c) => c.school_id === schoolId)

  function go(nextClassId) {
    if (!nextClassId) return
    const qs = analyticsQueryString({ tab, scope: "class", classId: nextClassId })
    const sp = new URLSearchParams(qs)
    for (const [k, v] of Object.entries(extraQuery ?? {})) {
      if (v !== null && v !== undefined && v !== "") sp.set(k, String(v))
    }
    const out = sp.toString()
    router.push(out ? `${baseHref}?${out}` : baseHref)
  }

  function changeSchool(nextSchoolId) {
    setSchoolId(nextSchoolId)
    const first = classes.find((c) => c.school_id === nextSchoolId && c.is_active !== false)
      ?? classes.find((c) => c.school_id === nextSchoolId)
    if (first) go(first.class_id)
  }

  if (schools.length === 0) return null

  return (
    <div className="flex flex-wrap items-end gap-2 text-xs">
      <label className="flex flex-col gap-1">
        <span className="text-muted-foreground">学校</span>
        <select
          value={schoolId}
          onChange={(e) => changeSchool(e.target.value)}
          disabled={schools.length <= 1}
          className={cn(selectCls, "max-w-56")}
        >
          {schools.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-muted-foreground">班级</span>
        <select
          value={visibleClasses.some((c) => c.class_id === classId) ? classId : ""}
          onChange={(e) => go(e.target.value)}
          disabled={visibleClasses.length === 0}
          className={cn(selectCls, "max-w-56")}
        >
          {!visibleClasses.some((c) => c.class_id === classId) && (
            <option value="" disabled>
              {visibleClasses.length === 0 ? "该校暂无班级" : "请选择班级"}
            </option>
          )}
          {visibleClasses.map((c) => (
            <option key={c.class_id} value={c.class_id}>
              {c.class_name}
              {c.is_active === false ? "（已停用）" : ""}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}
