// 我的题目工作台：行数据装载与合并（服务端 seed 与客户端刷新共用，实例参数区分 server/browser supabase）
import { blocksToText, qtypeLabel, difficultyLabel } from "@/lib/question-model"
import { indexNodes, subjectNodesQuery } from "@/lib/subject-nodes"
import { STAGE_LABELS } from "@/lib/review-workbench"

export const INFLIGHT = ["draft", "pending_group", "pending_city", "returned"]

// 行展示状态：在流版本优先；无在流版本时看题目上下线态，再退到最新版本状态
function questionDisplayState(question, working, latest) {
  if (working) return working.status
  if (question.state === "offline") return "offline"
  return latest ? latest.status : "draft" // 无任何版本（理论不可达）
}

// ⚠ 必须分页：Supabase（PostgREST）的 Max Rows 默认 1000，**不带 range 的 select 会被静默截断**。
// 2026-12-10 的事故现场：作者有 1213 道题，问题表只回最新 1000 道；版本表按 version_no desc
// 只回 1000 条，最新导入的 219 个草稿版本正好被切在尾部。没版本的题在下面会回退成 draft、
// summary 为空——界面上就是「214 条草稿全是（题干为空）」，一键提交按 working?.id 取不到 id，
// 点了只提示没有可处理的题目。只要作者题量过千就会复发，别再改成单次 select。
const PAGE_SIZE = 1000

async function fetchAllRows(build) {
  const out = []
  let from = 0
  for (;;) {
    const { data, error } = await build().range(from, from + PAGE_SIZE - 1)
    if (error) throw error
    const page = data ?? []
    out.push(...page)
    if (page.length === 0) return out
    // 按实际返回行数推进，而不是 PAGE_SIZE：万一项目的 Max Rows 被调到 1000 以下，
    // 请求 1000 只会回更少，用固定步长会把中间的行整段跳过
    from += page.length
  }
}

// `.in()` 的 id 列表会直接进 URL：几百个 uuid 就能把网关的 16KB 请求行顶爆
// （2026-11-03 在别处踩过 HeadersOverflowError）；单次响应同样受 Max Rows 限制。
// 分块后每块的行数也远低于 1000。
async function selectInChunks(supabase, table, columns, column, ids, chunkSize = 150) {
  const chunks = []
  for (let i = 0; i < ids.length; i += chunkSize) chunks.push(ids.slice(i, i + chunkSize))
  const results = await Promise.all(
    chunks.map((part) => supabase.from(table).select(columns).in(column, part))
  )
  const out = []
  for (const res of results) {
    if (res.error) throw res.error
    out.push(...(res.data ?? []))
  }
  return out
}

export async function loadMyQuestions(supabase, uid) {
  // 导入的题 created_at 完全相同（同一条语句写入），翻页必须有唯一兜底排序，
  // 否则页边界会重复/漏行
  const qs = await fetchAllRows(() =>
    supabase
      .from("questions")
      .select("id, school_id, course_node_id, state, created_at, current_published_version_id")
      .eq("creator_id", uid)
      .order("created_at", { ascending: false })
      .order("id")
  )
  if (qs.length === 0) return { rows: [] }

  // ⚠ 不要改回 .in("question_id", qs.map(...))：作者名下的题会一直增长（2026-11-03 实测
  // 558 道题 → 请求 URL 22,003 字符），超过网关 16KB 上限后直接被拒。失败形态很误导：
  // undici 抛 HeadersOverflowError，postgrest-js 又把它包成 {message, details, hint, code}
  // 的普通对象，页面只看到 "Switched to client rendering because the server rendering errored"。
  // 这里改成在**关联的 questions 上过滤作者**（PostgREST 的内嵌资源过滤，服务端 join），
  // 语义与「先取我的题 id 再用 id 查」完全一致，但 URL 长度与题目数量无关。
  // 内嵌的 question 只用于过滤，取回后立刻丢掉，别让它混进 rows 发给客户端。
  const [versionRows, nRes, sRes, approvalRows] = await Promise.all([
    // 版本同样会被 1000 行截断，且它按 version_no 全局排序——题量过千时被切掉的正好是
    // 最新导入的那批（见上面的说明）。分页 + 唯一兜底排序保证每道题都有版本可挂。
    fetchAllRows(() =>
      supabase
        .from("question_versions")
        .select(
          // 摘要只要题干块：JSON 投影 content->stem，不把整题正文（选项/媒体）从 DB 拉回来
          "id, question_id, version_no, change_type, status, qtype, difficulty, stem:content->stem, created_at, submitted_at, published_at, " +
            "question:questions!question_versions_question_id_fkey!inner(creator_id)"
        )
        .eq("question.creator_id", uid)
        .order("version_no", { ascending: false })
        .order("id")
    ),
    subjectNodesQuery(supabase),
    supabase.from("schools").select("id, name").order("name"),
    // 本题的在途审批行，一次查全：
    //   · 下线/恢复申请（题目级事件）：有则隐藏重复按钮、显示“审批中”；
    //   · 内容任务：给作者显示卡在哪一步、谁在处理（作者可见这些行——0009 的
    //     select_approval 策略放行 is_question_creator；没有这一条，作者只能看到
    //     「专家审核中」四个字，任务其实没人处理也看不出来）。
    fetchAllRows(() =>
      supabase
        .from("approvals")
        .select(
          "id, question_id, kind, stage, assigned_user_ids, " +
            "question:questions!approvals_question_id_fkey!inner(creator_id)"
        )
        .eq("state", "waiting")
        .in("kind", ["offline", "restore", "content"])
        .eq("question.creator_id", uid)
        .order("id")
    ),
  ])
  const pendingStateReq = new Map()
  const pendingContent = new Map()
  const assigneeIds = []
  // 同样丢掉只用于过滤的内嵌 question（见上面版本查询处的说明）
  const approvals = approvalRows.map(({ question, ...a }) => a)
  for (const a of approvals) {
    if (a.kind === "content") {
      pendingContent.set(a.question_id, a)
      assigneeIds.push(...(a.assigned_user_ids ?? []))
    } else if (!pendingStateReq.has(a.question_id)) {
      pendingStateReq.set(a.question_id, a.kind)
    }
  }

  // 内嵌的 question 只用于服务端过滤（见上面的说明），不要带进下游 rows
  const versions = versionRows.map(({ question, ...v }) => v)
  const { byId: nodeById, pathOf: nodePath } = indexNodes(nRes.data)
  const schoolMap = new Map((sRes.data ?? []).map((s) => [s.id, s.name]))

  // 版本按题分组（查询已按 version_no 倒序 → 组内首个即最新），顺带收集在流版本用于查标签
  const versionsOfQuestion = new Map()
  const latestOf = new Map()
  const workIds = []
  for (const v of versions) {
    const arr = versionsOfQuestion.get(v.question_id)
    if (arr) arr.push(v)
    else versionsOfQuestion.set(v.question_id, [v])
    if (!latestOf.has(v.question_id)) latestOf.set(v.question_id, v)
    if (INFLIGHT.includes(v.status)) workIds.push(v.id)
  }
  // 标签与处理人姓名并进同一个 Promise.all：两者都依赖上面的结果、彼此不依赖，
  // 串行 await 会白等一轮往返（这是每次打开「我的题目」都要走的路径）
  const [tagRows, peopleRows] = await Promise.all([
    workIds.length
      ? selectInChunks(supabase, "version_tags", "version_id, tag_name", "version_id", workIds)
      : [],
    assigneeIds.length
      ? selectInChunks(supabase, "profiles", "user_id, name", "user_id", assigneeIds)
      : [],
  ])
  const nameOf = new Map(peopleRows.map((p) => [p.user_id, p.name]))
  const tagsByVersion = new Map()
  for (const t of tagRows) {
    const arr = tagsByVersion.get(t.version_id) ?? []
    arr.push(t.tag_name)
    tagsByVersion.set(t.version_id, arr)
  }

  // 送出去之前摘掉正文（content / stem）：一行最多挂 working/latest/shownVersion
  // 三个版本对象，几十道题就能把 RSC 载荷顶到几百 KB —— 客户端对这些子对象只读元信息，
  // 正文根本用不上（Vercel 最佳实践 server-serialization，HIGH）。summary 已由 stem 算出。
  // 只去这两个键、其余原样保留：将来下游多读一个标量字段也不会因为这次瘦身而炸。
  const stripBody = (v) => {
    if (!v) return null
    const { content, stem, ...rest } = v
    return rest
  }

  const rows = qs.map((q) => {
    const versionsOf = versionsOfQuestion.get(q.id) ?? []
    const working = versionsOf.find((v) => INFLIGHT.includes(v.status)) ?? null
    const latest = latestOf.get(q.id) ?? null
    const shown = working ?? latest
    return {
      question: q,
      working: stripBody(working),
      latest: stripBody(latest),
      displayState: questionDisplayState(q, working, latest),
      shownVersion: stripBody(shown),
      qtype: shown?.qtype ?? null,
      qtypeLabel: shown?.qtype ? qtypeLabel(shown.qtype) : "",
      difficulty: shown?.difficulty ?? null,
      difficultyLabel: shown?.difficulty != null ? difficultyLabel(shown.difficulty) : "",
      summary: shown?.stem ? blocksToText(shown.stem) : "",
      nodePath: nodePath(q.course_node_id),
      nodeFrozen: nodeById.get(q.course_node_id)?.is_frozen ?? false,
      schoolName: schoolMap.get(q.school_id) ?? "",
      tags: shown ? (tagsByVersion.get(shown.id) ?? []) : [],
      changeType: shown?.change_type ?? null,
      // 改版中的版本（对已入库题发起的新版本）加注；已入库题本身仍在在线状态
      stateText: shown?.version_no
        ? `v${shown.version_no}${shown.change_type === "edit" && q.state === "live" ? " · 改版" : ""}`
        : "",
      // 在途的下线/恢复申请（'offline' | 'restore' | null）——隐藏按钮并展示“审批中”
      pendingStateReq: pendingStateReq.get(q.id) ?? null,
      // 在途内容审批：卡在哪一步、谁在处理（assignedName 为空 = 任务待指派，没人能看见就没人会处理）
      // 处理人是一组人（岗位池），这里只拼一行给作者看
      pendingApproval: pendingContent.has(q.id)
        ? {
            id: pendingContent.get(q.id).id,
            stageLabel: STAGE_LABELS[pendingContent.get(q.id).stage] ?? pendingContent.get(q.id).stage,
            assignedName: (pendingContent.get(q.id).assigned_user_ids ?? [])
              .map((id) => nameOf.get(id) ?? "")
              .filter(Boolean)
              .join("、"),
          }
        : null,
      // 仅"从未提交过任何版本"的纯草稿可删除（DB 收口，此处对齐展示）
      canDelete:
        (working?.status === "draft" || (!working && !latest)) &&
        versionsOf.length === 1 &&
        versionsOf[0].status === "draft",
      // 历史遗留 / 管理员直编留下的 retracted 版本：没有在流版本、且它就是最新版时，
      // 可以恢复成草稿继续用（0101 的 restore_retracted_question）。
      // 新撤回的版本会直接回到 draft，不再落到这里。
      canRestoreVersion: !working && latest?.status === "retracted",
    }
  })
  return { rows }
}

/**
 * 「审核中」的题目数（侧栏「我的题目」角标）。
 * 只查 count，不拉行；`!inner` 让没有命中版本的题不参与。
 * 与 WORKBENCH_FILTERS 的 pending 同口径（pending_group / pending_city）。
 */
export async function loadMyPendingCount(supabase, uid) {
  const { count, error } = await supabase
    .from("questions")
    .select("id, question_versions!inner(status)", { count: "exact", head: true })
    .eq("creator_id", uid)
    .in("question_versions.status", ["pending_group", "pending_city"])
  if (error) throw error
  return count ?? 0
}

export const WORKBENCH_FILTERS = [
  { key: "all", label: "全部", match: () => true },
  { key: "draft", label: "草稿", match: (s) => s === "draft" },
  {
    key: "pending",
    label: "审核中",
    match: (s) => s === "pending_group" || s === "pending_city",
  },
  { key: "returned", label: "已退回", match: (s) => s === "returned" },
  // 0101 起新撤回的版本直接回 draft；这一档留给历史遗留/管理员直编留下的 retracted，
  // 行内带「恢复为草稿」，否则那些版本没有任何入口。
  { key: "retracted", label: "已撤回", match: (s) => s === "retracted" },
  { key: "live", label: "已入库", match: (s) => s === "published" },
  { key: "offline", label: "已下线", match: (s) => s === "offline" },
]
