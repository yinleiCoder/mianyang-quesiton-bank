// 学情洞察筛选参数口径的断言。不连库、不调模型。
// 运行：npm run test:insights
import assert from "node:assert/strict"
import {
  DEFAULT_CLASS_DAYS,
  DEFAULT_STUDENT_DAYS,
  INSIGHT_DAY_OPTIONS,
  filterInsightClasses,
  insightQueryString,
  parseInsightFilters,
  resolveInsightClassScope,
} from "@/lib/insights"

let passed = 0
function ok(name, fn) {
  fn()
  passed += 1
  console.log("✓", name)
}

ok("空参数：学生默认 365 天，其余为空串", () => {
  const f = parseInsightFilters({})
  assert.deepEqual(f, {
    nodeId: "",
    tagId: "",
    classId: "",
    cityId: "",
    schoolId: "",
    days: DEFAULT_STUDENT_DAYS,
  })
})

ok("班级页可指定默认 90 天", () => {
  assert.equal(parseInsightFilters({}, DEFAULT_CLASS_DAYS).days, 90)
})

ok("四个合法时间窗原样保留", () => {
  for (const d of INSIGHT_DAY_OPTIONS) {
    assert.equal(parseInsightFilters({ days: String(d) }).days, d)
  }
})

ok("非法 / 缺省的时间窗落回调用方默认值", () => {
  assert.equal(parseInsightFilters({ days: "45" }).days, DEFAULT_STUDENT_DAYS)
  assert.equal(parseInsightFilters({ days: "abc" }, DEFAULT_CLASS_DAYS).days, DEFAULT_CLASS_DAYS)
  assert.equal(parseInsightFilters({ days: "45" }, 999).days, DEFAULT_STUDENT_DAYS)
})

ok("node / tag / class / city / school 去空白；非字符串视为未筛选", () => {
  const f = parseInsightFilters({
    node: " n1 ",
    tag: ["t1"],
    class: " c1 ",
    city: " city1 ",
    school: " s1 ",
  })
  assert.equal(f.nodeId, "n1")
  assert.equal(f.tagId, "")
  assert.equal(f.classId, "c1")
  assert.equal(f.cityId, "city1")
  assert.equal(f.schoolId, "s1")
})

ok("查询串只带非空项，且顺序固定", () => {
  assert.equal(insightQueryString({}), "")
  assert.equal(
    insightQueryString({ nodeId: "n1", tagId: "t1", days: 30, classId: "c1" }),
    "node=n1&tag=t1&days=30&class=c1"
  )
  assert.equal(insightQueryString({ classId: "c1", days: 90 }), "days=90&class=c1")
  assert.equal(
    insightQueryString({ cityId: "city1", schoolId: "s1" }),
    "city=city1&school=s1"
  )
})

ok("查询串 → 解析往返一致（下钻链接保筛选）", () => {
  const source = {
    nodeId: "n1",
    tagId: "t1",
    days: 180,
    classId: "c1",
    cityId: "city1",
    schoolId: "s1",
  }
  const qs = insightQueryString(source)
  const sp = Object.fromEntries(new URLSearchParams(qs))
  assert.deepEqual(parseInsightFilters(sp), source)
})

const CLASSES = [
  { id: "c1", name: "1班何亚章", schoolId: "s1", cityId: "city1" },
  { id: "c2", name: "2班吴昊", schoolId: "s1", cityId: "city1" },
  { id: "c3", name: "3班陶建", schoolId: "s2", cityId: "city2" },
]

ok("filterInsightClasses：空筛选保留全部班级", () => {
  assert.deepEqual(
    filterInsightClasses(CLASSES, {}).map((c) => c.id),
    ["c1", "c2", "c3"]
  )
})

ok("filterInsightClasses：按市过滤用班级的 cityId，不是 schoolId", () => {
  assert.deepEqual(
    filterInsightClasses(CLASSES, { cityId: "city1" }).map((c) => c.id),
    ["c1", "c2"]
  )
})

ok("filterInsightClasses：市 + 空学校 = 该市全部学校；指定学校只留该校", () => {
  assert.deepEqual(
    filterInsightClasses(CLASSES, { cityId: "city1", schoolId: "" }).map((c) => c.id),
    ["c1", "c2"]
  )
  assert.deepEqual(
    filterInsightClasses(CLASSES, { cityId: "city1", schoolId: "s2" }),
    []
  )
  assert.deepEqual(
    filterInsightClasses(CLASSES, { schoolId: "s2" }).map((c) => c.id),
    ["c3"]
  )
})

ok("resolveInsightClassScope：空筛选取第一个班，市/学校保持空（全部）", () => {
  assert.deepEqual(resolveInsightClassScope(CLASSES, {}), {
    classId: "c1",
    cityId: "",
    schoolId: "",
  })
})

ok("resolveInsightClassScope：指定市时保留范围内的 class，否则落回第一个", () => {
  assert.deepEqual(resolveInsightClassScope(CLASSES, { cityId: "city1", classId: "c2" }), {
    classId: "c2",
    cityId: "city1",
    schoolId: "",
  })
  assert.deepEqual(resolveInsightClassScope(CLASSES, { cityId: "city1", classId: "c3" }), {
    classId: "c1",
    cityId: "city1",
    schoolId: "",
  })
})

ok("resolveInsightClassScope：市 + 空学校（全部学校）不被改写回具体学校", () => {
  assert.deepEqual(
    resolveInsightClassScope(CLASSES, { cityId: "city1", schoolId: "" }),
    { classId: "c1", cityId: "city1", schoolId: "" }
  )
})

ok("resolveInsightClassScope：指定学校只留该校；只给学校时回填市", () => {
  assert.deepEqual(resolveInsightClassScope(CLASSES, { schoolId: "s2" }), {
    classId: "c3",
    cityId: "city2",
    schoolId: "s2",
  })
  assert.deepEqual(
    resolveInsightClassScope(CLASSES, { cityId: "city2", schoolId: "s2", classId: "c3" }),
    { classId: "c3", cityId: "city2", schoolId: "s2" }
  )
})

ok("resolveInsightClassScope：范围为空时退回全部可见班级并清空筛选", () => {
  assert.deepEqual(
    resolveInsightClassScope(CLASSES, { cityId: "city1", schoolId: "s2" }),
    { classId: "c1", cityId: "", schoolId: "" }
  )
})

ok("resolveInsightClassScope：没有班级时 classId 为空串", () => {
  assert.deepEqual(resolveInsightClassScope([], { cityId: "city1" }), {
    classId: "",
    cityId: "city1",
    schoolId: "",
  })
})

console.log(`\n${passed} 条通过`)
