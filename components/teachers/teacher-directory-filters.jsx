"use client"

// 「各校老师」筛选条：市 → 学校级联 + 关键词，改动即写 URL（服务端重查）。
import { useState } from "react"
import { useRouter } from "next/navigation"
import { CitySchoolFields } from "@/components/city-school-fields"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { SearchIcon } from "lucide-react"

export function TeacherDirectoryFilters({ cities, schools, value }) {
  const router = useRouter()
  const [kw, setKw] = useState(value?.kw ?? "")
  const [cityId, setCityId] = useState(value?.cityId ?? "")
  const [schoolId, setSchoolId] = useState(value?.schoolId ?? "")

  function submit(e) {
    e.preventDefault()
    const sp = new URLSearchParams()
    if (cityId) sp.set("city", cityId)
    if (schoolId) sp.set("school", schoolId)
    if (kw.trim()) sp.set("kw", kw.trim())
    const qs = sp.toString()
    router.push(qs ? `/teachers?${qs}` : "/teachers")
  }

  return (
    <form
      onSubmit={submit}
      className="flex flex-wrap items-end gap-3 rounded-xl border p-4"
    >
      <CitySchoolFields
        cities={cities}
        schools={schools}
        value={{ cityId, schoolId }}
        onChange={(next) => {
          setCityId(next.cityId)
          setSchoolId(next.schoolId)
        }}
      />
      <label className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">姓名 / 手机号 / 邮箱</span>
        <span className="relative block">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={kw}
            onChange={(e) => setKw(e.target.value)}
            placeholder="搜索老师…"
            className="h-9 w-56 pl-8"
          />
        </span>
      </label>
      <Button type="submit" size="sm">
        筛选
      </Button>
    </form>
  )
}
