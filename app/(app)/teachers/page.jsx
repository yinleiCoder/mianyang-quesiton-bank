// 各校老师（第 12/20 项）：市 → 学校级联的教师名录，方便跨校联系。
// 学生不可见（页面守卫 + 侧栏不显示）；数据来自既有 RLS 可读表，不扩大权限。
import Link from "next/link"
import { requireUser } from "@/lib/auth"
import { createClient } from "@/lib/supabase/server"
import { loadCities, loadSchools } from "@/lib/reference-data"
import { formatPhone } from "@/lib/phone"
import {
  loadTeacherDirectory,
  parseTeacherFilters,
  TEACHER_PAGE_SIZE,
  teacherQueryString,
} from "@/lib/teacher-directory"
import { AccessDenied } from "@/components/access-denied"
import { PageHeader } from "@/components/page-header"
import { PageJump } from "@/components/page-jump"
import { TeacherDirectoryFilters } from "@/components/teachers/teacher-directory-filters"
import { Badge } from "@/components/ui/badge"
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  MailIcon,
  SmartphoneIcon,
} from "lucide-react"

export const metadata = { title: "各校老师" }

const ROLE_LABEL = { group_leader: "教研组长", city_expert: "市级专家" }

export default async function TeachersPage({ searchParams }) {
  const ctx = await requireUser()
  if (!(ctx.isTeacher || ctx.isSchoolAdmin || ctx.isAdmin)) {
    return (
      <AccessDenied
        title="仅教师及以上可访问"
        description="教师名录用于跨校联系；学生账号不展示教师的联系方式。"
      />
    )
  }

  const filters = parseTeacherFilters((await searchParams) ?? {})
  const supabase = await createClient()
  const [cities, schools] = await Promise.all([
    loadCities(supabase).catch(() => []),
    loadSchools().catch(() => []),
  ])

  // 默认落本校（学校管理员/教师）；系统管理员默认全部。
  let cityId = filters.cityId
  let schoolId = filters.schoolId
  if (!ctx.isAdmin) {
    const own = (schools ?? []).find((s) => s.id === ctx.profile?.school_id)
    if (!schoolId && own) schoolId = own.id
    if (!cityId && own) cityId = own.city_id ?? ""
  }

  const { rows, total, error } = await loadTeacherDirectory(supabase, {
    cityId,
    schoolId,
    keyword: filters.kw,
    page: filters.page,
    pageSize: TEACHER_PAGE_SIZE,
  })
  if (error) throw error

  const totalPages = Math.max(1, Math.ceil((total ?? 0) / TEACHER_PAGE_SIZE))
  const baseQs = teacherQueryString({ cityId, schoolId, kw: filters.kw })
  const hrefFor = (page) => {
    const qs = teacherQueryString({ cityId, schoolId, kw: filters.kw }, page)
    return qs ? `/teachers?${qs}` : "/teachers"
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="各校老师"
        description="全市教师的公开联系方式与任命信息，方便跨校教研与联系。按市、学校筛选；学生账号不可见。"
      />

      <TeacherDirectoryFilters
        cities={cities}
        schools={schools}
        value={{ cityId, schoolId, kw: filters.kw }}
      />

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>
          共 <span className="font-medium text-foreground">{total}</span> 位老师
          {(cityId || schoolId || filters.kw) && "（已按筛选条件过滤）"}
        </span>
        {baseQs && (
          <Link href="/teachers" className="text-primary underline-offset-2 hover:underline">
            清除筛选
          </Link>
        )}
      </div>

      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed py-12 text-center text-sm text-muted-foreground">
          没有符合条件的老师
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-medium">老师</th>
                <th className="px-4 py-2.5 font-medium">学校 / 市</th>
                <th className="px-4 py-2.5 font-medium">任教专业</th>
                <th className="px-4 py-2.5 font-medium">身份与任命</th>
                <th className="px-4 py-2.5 font-medium">联系方式</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.user_id} className="border-b last:border-b-0 align-top">
                  <td className="px-4 py-3 font-medium">
                    <div className="flex items-center gap-2">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">
                        {(t.name ?? "?").slice(0, 1)}
                      </span>
                      <span>{t.name || "未命名"}</span>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    <p>{t.schoolName || "未绑定学校"}</p>
                    <p className="text-xs">{t.cityName || ""}</p>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {t.majorPath || "—"}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {t.is_admin && <Badge variant="secondary">系统管理员</Badge>}
                      {t.isSchoolAdmin && <Badge variant="secondary">学校管理员</Badge>}
                      {t.assignments.map((a) => (
                        <Badge
                          key={`${a.role}-${a.node_id}-${a.school_id ?? ""}`}
                          variant="outline"
                          title={
                            a.role === "city_expert"
                              ? `市级专家 · ${a.nodePath || "科目"}（${t.cityName || "全市"}）`
                              : `教研组长 · ${a.nodePath || "科目"}（${a.schoolName || "本校"}）`
                          }
                        >
                          {ROLE_LABEL[a.role] ?? a.role}
                          {a.nodePath ? ` · ${a.nodePath}` : ""}
                        </Badge>
                      ))}
                      {!t.is_admin && !t.isSchoolAdmin && t.assignments.length === 0 && (
                        <span className="text-xs text-muted-foreground">教师</span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    <p className="flex items-center gap-1.5">
                      <SmartphoneIcon className="size-3.5" />
                      {t.phone ? (
                        <a href={`tel:${t.phone}`} className="hover:underline">
                          {formatPhone(t.phone)}
                        </a>
                      ) : (
                        "未绑定"
                      )}
                    </p>
                    <p className="mt-0.5 flex items-center gap-1.5 text-xs">
                      <MailIcon className="size-3.5" />
                      {t.email && !t.email.endsWith("@phone.myquiz.cn") ? (
                        <a href={`mailto:${t.email}`} className="hover:underline">
                          {t.email}
                        </a>
                      ) : (
                        "未绑定邮箱"
                      )}
                    </p>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <PagerLink href={filters.page > 1 ? hrefFor(filters.page - 1) : null}>
            <ChevronLeftIcon className="size-4" /> 上一页
          </PagerLink>
          <PageJump page={filters.page} totalPages={totalPages} baseHref={hrefFor(1)} />
          <PagerLink href={filters.page < totalPages ? hrefFor(filters.page + 1) : null}>
            下一页 <ChevronRightIcon className="size-4" />
          </PagerLink>
        </div>
      )}
    </div>
  )
}

function PagerLink({ href, children }) {
  const cls =
    "inline-flex h-9 items-center gap-1.5 rounded-lg border border-input px-3 text-sm"
  if (!href) {
    return <span className={`${cls} text-muted-foreground/60`}>{children}</span>
  }
  return (
    <Link href={href} className={`${cls} bg-background hover:bg-accent`}>
      {children}
    </Link>
  )
}
