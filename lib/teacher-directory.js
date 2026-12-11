// 「各校老师」名录的服务端装载（第 12/20 项）。
//
// 数据都来自既有 RLS 下 authenticated 可读的表（profiles / schools / cities /
// approver_assignments / user_roles / subject_nodes），本模块只做聚合，
// 不新增数据库权限；页面守卫负责把学生挡在外面。
//
// 分页：PostgREST 默认 Max Rows=1000；教师量级不大，但仍按 range 分页 + 真实总数。
import { indexNodes, subjectNodesQuery } from "@/lib/subject-nodes"

export const TEACHER_PAGE_SIZE = 60
export const TEACHER_FILTER_KEYS = ["city", "school", "kw"]

export function parseTeacherFilters(searchParams = {}) {
  const str = (v) => (typeof v === "string" ? v.trim() : "")
  const page = Number.parseInt(str(searchParams.page), 10)
  return {
    cityId: str(searchParams.city),
    schoolId: str(searchParams.school),
    kw: str(searchParams.kw),
    page: Number.isFinite(page) && page > 1 ? page : 1,
  }
}

export function teacherQueryString(value = {}, page = 1) {
  const sp = new URLSearchParams()
  if (value.cityId) sp.set("city", value.cityId)
  if (value.schoolId) sp.set("school", value.schoolId)
  if (value.kw) sp.set("kw", value.kw)
  if (page > 1) sp.set("page", String(page))
  return sp.toString()
}

export async function loadTeacherDirectory(supabase, {
  cityId = "",
  schoolId = "",
  keyword = "",
  page = 1,
  pageSize = TEACHER_PAGE_SIZE,
} = {}) {
  const [schoolsRes, assignmentsRes, rolesRes, nodesRes] = await Promise.all([
    supabase
      .from("schools")
      .select("id, name, city_id, is_active, cities(id, name)")
      .order("name"),
    supabase
      .from("approver_assignments")
      .select("user_id, role, school_id, node_id")
      .eq("is_active", true),
    supabase.from("user_roles").select("user_id, role").eq("role", "school_admin"),
    subjectNodesQuery(supabase),
  ])
  for (const res of [schoolsRes, assignmentsRes, rolesRes]) {
    if (res.error) throw res.error
  }
  const schools = schoolsRes.data ?? []

  // 市筛选先落到学校 id 集合；没有学校就返回空页（而不是把过滤丢掉）
  let schoolIds = null
  if (cityId) {
    schoolIds = schools.filter((s) => s.city_id === cityId).map((s) => s.id)
    if (schoolIds.length === 0) {
      return { rows: [], total: 0, error: null }
    }
  }
  if (schoolId) {
    schoolIds = schoolIds ? schoolIds.filter((id) => id === schoolId) : [schoolId]
    if (schoolIds.length === 0) return { rows: [], total: 0, error: null }
  }

  let q = supabase
    .from("profiles")
    .select(
      "user_id, name, email, phone, avatar_url, school_id, major_node_id, major_category, major, is_admin, identity",
      { count: "exact" }
    )
    .eq("identity", "teacher")
    .order("name", { nullsFirst: false })
    .order("user_id")
  if (schoolIds) q = q.in("school_id", schoolIds)
  if (keyword) {
    // 只用 or 的三个 ilike；关键字里的逗号/百分号极少见，交给 PostgREST 原样处理
    q = q.or(`name.ilike.%${keyword}%,email.ilike.%${keyword}%,phone.ilike.%${keyword}%`)
  }
  q = q.range((page - 1) * pageSize, page * pageSize - 1)

  const profilesRes = await q
  if (profilesRes.error) return { rows: null, total: 0, error: profilesRes.error }

  const profiles = profilesRes.data ?? []
  const total = profilesRes.count ?? 0
  const schoolById = new Map(schools.map((s) => [s.id, s]))
  const { pathOf } = indexNodes(nodesRes.data ?? [])
  const rolesById = new Map()
  for (const r of rolesRes.data ?? []) rolesById.set(r.user_id, true)
  const assignmentsById = new Map()
  for (const a of assignmentsRes.data ?? []) {
    const list = assignmentsById.get(a.user_id) ?? []
    list.push(a)
    assignmentsById.set(a.user_id, list)
  }

  const rows = profiles.map((p) => {
    const school = p.school_id ? schoolById.get(p.school_id) : null
    const assignments = (assignmentsById.get(p.user_id) ?? []).map((a) => ({
      ...a,
      nodePath: pathOf(a.node_id),
      schoolName: a.school_id ? schoolById.get(a.school_id)?.name ?? "" : "",
    }))
    return {
      ...p,
      schoolName: school?.name ?? "",
      cityId: school?.city_id ?? "",
      cityName: school?.cities?.name ?? "",
      majorPath: p.major_node_id
        ? pathOf(p.major_node_id)
        : [p.major_category, p.major].filter(Boolean).join(" / "),
      isSchoolAdmin: rolesById.has(p.user_id),
      assignments,
    }
  })

  return { rows, total, error: null }
}
