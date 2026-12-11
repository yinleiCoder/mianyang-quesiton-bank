"use client"

// 市 → 学校级联筛选（受控）。原生 select，供筛选条使用；
// 不做 URL 逻辑：调用方拿到 {cityId, schoolId} 后自己写查询串（筛选口径只在服务端一处）。
//
// 规则：
//   · 选市 → 学校列表只留该市，学校选择重置；
//   · 选学校 → 自动回填它所属的市（同一个值只存一处，避免与 URL 漂移）；
//   · 空串 = 全部市 / 全部学校。
import { useMemo } from "react"
import { cn } from "cn"

const selectCls =
  "h-9 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60"

export function CitySchoolFields({
  cities = [],
  schools = [],
  value,
  onChange,
  allCityLabel = "全部市",
  allSchoolLabel = "全部学校",
  compact = false,
}) {
  const cityId = value?.cityId ?? ""
  const schoolId = value?.schoolId ?? ""

  // 市选项从传入的市列表去重；没有市时回退到学校上的 city_id（管理台的部分 loader 只带后者）
  const cityOptions = useMemo(() => {
    const byId = new Map()
    for (const c of cities ?? []) byId.set(c.id, c)
    for (const s of schools ?? []) {
      if (s.city_id && !byId.has(s.city_id)) {
        byId.set(s.city_id, { id: s.city_id, name: s.cities?.name ?? s.city_name ?? "未命名市" })
      }
    }
    return [...byId.values()].sort((a, b) =>
      String(a.name).localeCompare(String(b.name), "zh-Hans-CN")
    )
  }, [cities, schools])

  const schoolOptions = useMemo(
    () => (schools ?? []).filter((s) => !cityId || s.city_id === cityId),
    [schools, cityId]
  )

  function changeCity(nextCity) {
    // 换市后原来的学校可能不属于新市，直接清空
    onChange?.({ cityId: nextCity, schoolId: "" })
  }

  function changeSchool(nextSchoolId) {
    if (!nextSchoolId) {
      onChange?.({ cityId, schoolId: "" })
      return
    }
    const school = (schools ?? []).find((s) => s.id === nextSchoolId)
    onChange?.({ cityId: school?.city_id ?? cityId, schoolId: nextSchoolId })
  }

  return (
    <>
      <label className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">市</span>
        <select
          value={cityId}
          onChange={(e) => changeCity(e.target.value)}
          className={cn(selectCls, compact ? "max-w-36" : "max-w-44")}
        >
          <option value="">{allCityLabel}</option>
          {cityOptions.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {c.is_active === false ? "（已停用）" : ""}
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">学校</span>
        <select
          value={schoolId}
          onChange={(e) => changeSchool(e.target.value)}
          className={cn(selectCls, compact ? "max-w-44" : "max-w-56")}
        >
          <option value="">{allSchoolLabel}</option>
          {schoolOptions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
              {s.is_active === false ? "（已停用）" : ""}
            </option>
          ))}
        </select>
      </label>
    </>
  )
}
