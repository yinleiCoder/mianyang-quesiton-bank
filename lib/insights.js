// 学情洞察的取数（0152/0153 的三个 RPC）与筛选参数的唯一口径。
//
// 约定与 lib/students.js / lib/analytics.js 一致：
//   { data: null, denied, error } —— null = "这次没查成"，
//   空对象 / [] = "查成了，就是空的"。两者混为一谈会让一次网络抖动把整块图表清空。
//
// **权限不在这一层**：my_bkt_insight 只算自己；student_bkt_insight / class_bkt_insight
// 在 SQL 里过 can_view_student / can_view_class，越权抛 42501（PostgREST 原样透传
// SQLSTATE），页面据此渲染 AccessDenied 而不是把错误抛给错误边界。
//
// ⚠ 本模块会被 "use client" 组件引用（筛选条、图表外壳），**绝不能 import next/cache**。
//   带 cookie 的标签层级查询也放在这里，但走的是调用方传进来的 authenticated client
//   （0163 起 anon 也能读 tags 的层级列了，但这里的筛选仍按调用方身份走，
//   不依赖 lib/reference-data.js 的公共缓存）。

// 时间窗（与页面筛选条的四个按钮同源）。RPC 的 p_days 没有白名单，
// 所以这里就是 UI 的唯一闸门：URL 里出现别的值一律落回默认。
export const INSIGHT_DAY_OPTIONS = [30, 90, 180, 365]

// 单学生洞察默认一年（与 my_bkt_insight 的 p_days 默认一致）；
// 班级聚合更慢、样本也更稀，默认近 90 天（与 class_bkt_insight 一致）。
export const DEFAULT_STUDENT_DAYS = 365
export const DEFAULT_CLASS_DAYS = 90

/** 单个学生（自己）的 BKT 洞察。 */
export async function loadMyBktInsight(
  supabase,
  { nodeId = "", tagId = "", days = DEFAULT_STUDENT_DAYS, includeMasteryTrend = false } = {}
) {
  return rpcInsight(supabase, "my_bkt_insight", {
    p_node_id: nodeId || null,
    p_tag_id: tagId || null,
    p_days: normalizeDays(days, DEFAULT_STUDENT_DAYS),
    // 逐周掌握度只给单个学生的下钻页用（班级页绝不逐周重放，见 0152 的性能口径）
    p_include_mastery_trend: Boolean(includeMasteryTrend),
  })
}

/** 教师看单个学生（0152 的 student_bkt_insight）。越权 → denied。 */
export async function loadStudentBktInsight(
  supabase,
  studentId,
  { nodeId = "", tagId = "", days = DEFAULT_STUDENT_DAYS, includeMasteryTrend = false } = {}
) {
  return rpcInsight(supabase, "student_bkt_insight", {
    p_student_id: studentId,
    p_node_id: nodeId || null,
    p_tag_id: tagId || null,
    p_days: normalizeDays(days, DEFAULT_STUDENT_DAYS),
    p_include_mastery_trend: Boolean(includeMasteryTrend),
  })
}

/** 班级聚合（0153）。越权 → denied；2–3 秒是正常量级，页面要先建 promise 再进 Suspense。 */
export async function loadClassBktInsight(
  supabase,
  { classId, nodeId = "", tagId = "", days = DEFAULT_CLASS_DAYS } = {}
) {
  return rpcInsight(supabase, "class_bkt_insight", {
    p_class_id: classId,
    p_node_id: nodeId || null,
    p_tag_id: tagId || null,
    p_days: normalizeDays(days, DEFAULT_CLASS_DAYS),
  })
}

/**
 * 知识点层级（id / name / subject_node_id / parent_id），供洞察筛选条按已选科目收口。
 *
 * 必须用**带 cookie 的 authenticated client**：anon 的列级授权只有 (id, name)（0040），
 * 拿 public client 查这几列会 permission denied。所以不走 reference-data 的缓存
 * （那份缓存是 anon 身份，且是全局共享的，不该混进用户态数据）。
 * tags 是全校共享的小字典，authenticated 读一次的成本可以接受。
 */
export async function loadTagOptions(supabase) {
  const { data, error } = await supabase
    .from("tags")
    .select("id, name, subject_node_id, parent_id")
    .order("name")
  if (error) return { data: null, denied: error.code === "42501", error }
  return { data: data ?? [], denied: false, error: null }
}

/**
 * 市 / 学校范围筛选 → 班级（洞察筛选条与页面共用一份口径）。
 * cityId / schoolId 都是范围筛选，空串 = 全部；班级上的 cityId 由调用方从学校表补好。
 */
export function filterInsightClasses(classes = [], { cityId = "", schoolId = "" } = {}) {
  return (classes ?? []).filter(
    (c) =>
      (!cityId || (c.cityId ?? "") === cityId) &&
      (!schoolId || c.schoolId === schoolId)
  )
}

/**
 * 教师洞察页的「市 → 学校 → 班级」默认值。
 *  - city / school 是范围筛选：URL 缺省即「全部」，不从班级反推
 *    （反推会把「全部学校 / 全部市」盖回原学校，选起来像没反应）；
 *  - 班级是主轴：在当前范围内就沿用 URL 的 class，否则落回范围内第一个班；
 *  - 范围为空（筛选值过期 / 无权）时退回全部可见班级，不误报「没有可查看的班级」。
 */
export function resolveInsightClassScope(
  classes = [],
  { cityId = "", schoolId = "", classId = "" } = {}
) {
  const all = classes ?? []
  let effCity = cityId
  let effSchool = schoolId
  let pool = filterInsightClasses(all, { cityId: effCity, schoolId: effSchool })
  if (pool.length === 0 && all.length > 0) {
    pool = all
    effCity = ""
    effSchool = ""
  }
  // 只带学校、没带市（手写 URL）时把市补出来，下拉回显才一致
  if (!effCity && effSchool) effCity = pool[0]?.cityId ?? ""
  const chosen = pool.find((c) => c.id === classId) ?? pool[0] ?? null
  return { classId: chosen?.id ?? "", cityId: effCity, schoolId: effSchool }
}

/**
 * URL 查询参数 → 筛选值。
 * @param searchParams Next 16 的 searchParams（已 await 的普通对象）
 * @param defaultDays  该页面不指定 days 时的默认窗口（学生 365 / 班级 90）
 */
export function parseInsightFilters(searchParams = {}, defaultDays = DEFAULT_STUDENT_DAYS) {
  const str = (v) => (typeof v === "string" ? v.trim() : "")
  const fallback = normalizeDays(defaultDays, DEFAULT_STUDENT_DAYS)
  const days = Number.parseInt(str(searchParams.days), 10)
  return {
    // 空串 = 未筛选（不落 URL 参数）；调用方传给 RPC 前统一转 null
    nodeId: str(searchParams.node),
    tagId: str(searchParams.tag),
    classId: str(searchParams.class),
    // 2026-12-11：教师类洞察的「市 → 学校 → 班级」级联；班级已经能反推学校/市，
    // 但 URL 里保留两者，筛选条才能在刷新后还原。
    cityId: str(searchParams.city),
    schoolId: str(searchParams.school),
    days: INSIGHT_DAY_OPTIONS.includes(days) ? days : fallback,
  }
}

/** 筛选值 → 查询串（空值不落参数）。下钻链接与返回链接共用这一份。 */
export function insightQueryString({ nodeId, tagId, days, classId, cityId, schoolId } = {}) {
  const sp = new URLSearchParams()
  if (nodeId) sp.set("node", nodeId)
  if (tagId) sp.set("tag", tagId)
  if (days) sp.set("days", String(days))
  if (classId) sp.set("class", classId)
  if (cityId) sp.set("city", cityId)
  if (schoolId) sp.set("school", schoolId)
  return sp.toString()
}

function normalizeDays(value, fallback) {
  const n = Number(value)
  return INSIGHT_DAY_OPTIONS.includes(n) ? n : fallback
}

async function rpcInsight(supabase, fn, args) {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) return { data: null, denied: error.code === "42501", error }
  return { data, denied: false, error: null }
}
