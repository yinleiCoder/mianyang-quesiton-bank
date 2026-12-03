"use client"

// 跑批控制台：认领页 → 本地渲染素材 → 用使用者自己的密钥直连 DeepSeek → 回写 → 下一批。
//
// 三条硬约束（都有前车之鉴，改动前先读完）：
//   1. **循环用 ref 不用 state**：dev 下 React 的 StrictMode 会让 effect 跑两次，
//      用 state 触发会双倍认领、双倍花钱。库里还有租约兜底，但别指望它。
//   2. **进度权威在数据库**：这里只做展示，刷新/关页面都不丢——重新打开任务页，
//      已完成的页不会被重跑（认领条件排除了它们）。
//   3. 页面素材只在需要时渲染：一页 6 张切片约 1.2MB，一次拿太多会把内存吃满。

import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import { PAGE_STATES, pageStateChip } from "@/lib/import-jobs"
import { Button } from "@/components/ui/button"
import { buildPagePayload } from "@/components/import/import-wizard"
import { SourceFileError } from "@/lib/image-client"
import { parseAndSavePages, parseAnswerSource, MissingKeyError } from "@/lib/import-parse-client"
import { AiConfigLink } from "@/components/settings/ai-config-link"
import { useDeepSeekPrefs } from "@/lib/use-deepseek-prefs"
import {
  startImportKeepAlive,
  keepImportAlive,
  stopImportKeepAlive,
} from "@/lib/import-keepalive"
import {
  getRunner,
  getRunnerSnapshot,
  getServerRunnerSnapshot,
  listRunners,
  registerRunner,
  subscribeRunner,
  unregisterRunner,
  updateRunner,
} from "@/lib/import-runner"
import { PlayIcon, PauseIcon, RotateCcwIcon, AlertTriangleIcon, Loader2Icon } from "lucide-react"

// 解析节奏：**只有一条车道**，不再提供"多车道并发"档位。
//
// 为什么删掉多车道：车道数 = 同时进行的 import_save_page 调用数，而这些调用写的是**同一个 job**
// —— 每存一页 import_refresh_job 都要 update import_jobs 的同一行、并把该任务的页/题全量重算一遍，
// 所以它们天生互相排队。排队一旦超过 deadlock_timeout（1s），log_lock_waits=on 就会把
// **整条 SQL 原文**写进 Postgres 日志（那条 INSERT ... from jsonb_array_elements 很长）。
// 小规格实例的盘被这些日志写满之后，PostgREST 拿不到连接，站点开始成片报 connection pool timeout。
// 换句话说"快 3 倍"的代价不是多花点 CPU，而是把整个实例拖垮 —— 这不是一个该摆给使用者的选项。
//
// 那速度从哪来？**把并发放在模型调用上，而不是放在写库上。**
// parseAndSavePages 内部本来就是「本批各页并发调 DeepSeek（纯网络，不碰库）→ 再逐页串行写库」，
// 所以只要把「一次认领几页」调大，就同时得到：并发的模型调用 + 唯一的写库通道。
// 模型等待是这条流水线的大头（本地渲染之外就是它），并行掉它就够了。
const PER_CLAIM = 3

// ---------- 跑飞闸门（**改动前先读完**）----------
// 2026-09-19 的事故：客户端存库一直失败、又一直重试，13 小时打了 6,600 万次请求，
// 把实例 CPU 打满、日志管道打到丢包 99.9%（连排查都没法做，只能靠数据库计数器定位）。
// 教训是：**数据库的租约只能保证"不重复入库"，拦不住客户端空转** —— 闸必须设在客户端，
// 而且要设得笨一点：不去猜"什么情况下会空转"，只数「这一轮有没有一页真正存进库」，
// 连着几轮都没有就停手并说明原因。
const MAX_ROUNDS = 200 // 单次「继续解析」最多认领这么多轮（一轮最多 PER_CLAIM 页；与服务端每小时 600 页上限对齐）
const MAX_IDLE_ROUNDS = 8 // 连续这么多轮一页都没落库 → 停下（正常一轮至少能存进一页）
const MIN_ROUND_GAP_MS = 1000 // 两轮之间至少隔一秒：正常一轮要跑模型（十几秒），这行只为拦住"瞬间空转"

// ---------- 单标签页运行锁 ----------
// 为什么需要：两个标签页同时跑同一个任务时，库里的租约会让其中一方**解析完却存不进去**
// （40001「该页已被其他标签页处理」）。两边都花了模型的钱，失败那侧还会不停重试，
// 每次抛错都往 Postgres 日志里写一条 error——实测半秒能写 6 条，是日志暴涨的触发源之一。
// 这不是"安全"问题（租约已经保证了不重复入库），是**白花钱 + 刷日志**的问题。
//
// 用 localStorage + 心跳：看到别人 8 秒内的心跳就**提醒**（不硬拦）。
//
// 为什么不硬拦：这个锁只防"白花钱"，不防"数据出错"——数据库的租约已经保证同一页不会被
// 重复入库。而硬拦的代价很实在：刷新页面后旧实例的标记还在有效期内，使用者会被自己
// 上一秒的页面挡住，只能干等（踩过一次）。所以改成：提示 + 给一个「仍要继续」的入口。
// 拿不到锁也放行（隐私模式下 localStorage 不可用），租约仍是最终防线。
const RUN_LOCK_TTL = 8000
const TAB_ID = Math.random().toString(36).slice(2)
const lockKey = (jobId) => `mianyang.import.running.${jobId}`

function acquireRunLock(jobId) {
  try {
    const raw = localStorage.getItem(lockKey(jobId))
    const cur = raw ? JSON.parse(raw) : null
    if (cur && cur.tab !== TAB_ID && Date.now() - cur.at < RUN_LOCK_TTL) return false
    localStorage.setItem(lockKey(jobId), JSON.stringify({ tab: TAB_ID, at: Date.now() }))
    return true
  } catch {
    return true // 读不到存储就别拦人，交给库里的租约兜底
  }
}

function releaseRunLock(jobId) {
  try {
    const raw = localStorage.getItem(lockKey(jobId))
    if (raw && JSON.parse(raw)?.tab === TAB_ID) localStorage.removeItem(lockKey(jobId))
  } catch {
    // 忽略
  }
}

export function ImportRun({
  job,
  pages,
  fileRef,
  onProgressPatch,
  onProgress,
  onFinished,
  onRePick,
  onRePickAnswer,
}) {
  const [running, setRunning] = useState(false)
  // 已点「暂停」、但还在等在途的那一批跑完并落库。这期间**不能**把开始按钮放出来：
  // startedRef 还挂着，点下去会被 start() 静默忽略——表现就是"继续解析点了没反应"。
  const [stopping, setStopping] = useState(false)
  const [laneState, setLaneState] = useState({})
  // 答案区预解析的进度（0146）：{ pageNo, done, total, status }
  const [answerPrep, setAnswerPrep] = useState(null)
  // 最近一页的耗时拆解：素材（浏览器渲染+编码）与请求（上传+模型+落库）分开计时。
  // 没有这个就只能靠猜——而"慢"的成因完全可能是本地上行带宽而不是模型。
  const [timing, setTiming] = useState(null)
  const [error, setError] = useState(null)
  const stopRef = useRef(false)
  const startedRef = useRef(false)
  // 跑批单例（本标签页常驻）：站内切页后循环仍在跑，见 lib/import-runner.js。
  // 必须消费 hook 返回的快照：render 里直接调 listRunners() 会被 React Compiler
  // 缓存成常量，通知来了也不更新。
  const runnerSnap = useSyncExternalStore(subscribeRunner, getRunnerSnapshot, getServerRunnerSnapshot)
  const activeRunner = runnerSnap.runners.find((r) => r.jobId === job.id) ?? null
  const runnerRef = useRef(null)
  // 组件是否还挂着：卸载后循环里的 setState 都是空操作，但 onFinished 会真查库，要跳过
  const mountedRef = useRef(false)
  const setRunStatus = (patch) => {
    if (runnerRef.current) updateRunner(runnerRef.current, patch)
  }
  // 本次会话里老师选择了「跳过答案区」：之后不再尝试预解析（库里也会记 skipped）
  const answerSkippedRef = useRef(false)
  // 跑批循环读的是**这个 ref**，不是 job.answer_key：预解析刚写完的键还没走到父组件的
  // 下一次渲染，runLane 的闭包里拿到的是旧值（等于这一轮白跑）。
  const answerKeyRef = useRef(job.answer_key ?? null)

  // 密钥在 localStorage 里，SSR 读不到：用 hook 在挂载后读，避免 hydration 不一致
  const { hasKey, ready: keyReady, refresh: refreshKey } = useDeepSeekPrefs()
  const hasFile = Boolean(fileRef.current)
  const hasAnswerFile = Boolean(fileRef.current?.answer)
  const answerKey = job.answer_key ?? null
  const answerMode = job.answer_mode === "separate"
  // 答案区还没读完（且没被主动跳过）时，题目页必须先等它——否则那几页会用"没有答案区"
  // 的方式解析完，而答案区补不回已经解析完的页。
  const needAnswerPrepass =
    answerMode &&
    !answerKey?.parsed_at &&
    !answerKey?.skipped &&
    !answerSkippedRef.current &&
    Number(job.answer_to ?? 0) >= Number(job.answer_from ?? 1)
  const answerEntries = answerKey?.entries?.length ?? 0
  const remaining = pages.filter(
    (p) => p.attempts < 3 && (p.status === "pending" || p.status === "running")
  ).length
  // 失败但还能重试的页：主按钮认领不到它们（import_claim_pages 只认 pending），
  // 要走「重试失败页」那个按钮
  const retryableFailed = pages.filter((p) => p.status === "failed" && p.attempts < 3).length

  // onProgress 每次父组件渲染都是新闭包：挂在 ref 上，effect 只订阅一次
  const progressRef = useRef(onProgress)
  progressRef.current = onProgress

  useEffect(() => {
    // 只处理"整页真的要走了"（刷新/关窗）：交还运行标记，否则残留的标记会把自己挡 8 秒。
    //
    // **卸载时不再停跑批**（2026-12-03）：循环归 lib/import-runner.js 的单例所有。
    // 站内切页只是卸载界面，解析要继续在后台跑；停不停只由「暂停」或循环自然结束决定。
    // 因此这里也不 stopImportKeepAlive：保活音频要跟着单例继续播，标签页才不会被冻结。
    mountedRef.current = true
    const release = () => releaseRunLock(job.id)
    window.addEventListener("pagehide", release)
    return () => {
      mountedRef.current = false
      window.removeEventListener("pagehide", release)
    }
  }, [job.id])

  // 切到别的标签页再回来时，按库里的真实进度同步一次。
  // 浏览器会在后台节流/冻结标签页（甚至整页重新加载），循环可能已经停下，
  // 而页面上还停在"解析中"的旧状态上——那正是"回来点继续解析像是没反应"的来源之一。
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return
      // 后台保活音频若被浏览器/系统暂停，回到前台时补一次 play
      keepImportAlive()
      progressRef.current?.()
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => document.removeEventListener("visibilitychange", onVisible)
  }, [])

  // 单例是跑批状态的唯一权威：组件重挂（切页回来/两个页签共用同一个实例）时从这里恢复。
  // 注意这里只同步"有没有在跑/是不是正在停"，具体阶段文本走 activeRunner.status。
  const hadRunnerRef = useRef(false)
  useEffect(() => {
    const r = getRunner(job.id)
    // 从"有"变"没有" = 后台跑完了：补一次完整刷新，别让界面停在最后一次轮询的旧数字上。
    // refresh 自带节流与合并，和收尾那次 onFinished 撞在一起也只会合并成一次查询。
    if (hadRunnerRef.current && !r) progressRef.current?.()
    hadRunnerRef.current = Boolean(r)
    setRunning(Boolean(r))
    setStopping(Boolean(r?.stopping))
  }, [job.id, runnerSnap])

  // 后台解析期间界面要自己追上进度：循环里的 setState 属于**发起那次运行的组件实例**，
  // 切页回来后这个实例已经换了，只能定时向数据库要一次轻量进度（每页落库本身仍走 RPC 就地合并）。
  useEffect(() => {
    // runnerRef 有值 = 本实例就是发起循环的那个，进度由 RPC 回调就地合并，不用轮询。
    // runnerRef 为空且有单例在跑 = 切页回来的新实例，只能定时拉一次。
    if (!running || !getRunner(job.id) || runnerRef.current) return
    const t = setInterval(() => progressRef.current?.(), 8000)
    return () => clearInterval(t)
  }, [running, job.id])

  // 刷新/关闭页面的确认框由单例统一挂（见 lib/import-runner.js）：切到别的页面也仍然生效。

  async function runLane(laneId) {
    const supabase = createClient()
    const handle = fileRef.current
    let rounds = 0
    let idleRounds = 0
    for (;;) {
      if (stopRef.current) return
      // 闸门一：轮数上限。到了就停，断点都在库里，点「继续解析」接着跑
      if (rounds >= MAX_ROUNDS) {
        setError(`一次最多连续解析 ${MAX_ROUNDS} 轮（约 ${MAX_ROUNDS * PER_CLAIM} 页），已停下。点「继续解析」可以从断点接着跑。`)
        stopRef.current = true
        return
      }
      // 闸门二：连着好几轮一页都没落库 —— 这时候再跑下去只是空转（这次的 6,600 万次请求就是这么来的）
      if (idleRounds >= MAX_IDLE_ROUNDS) {
        setError(
          `连续 ${MAX_IDLE_ROUNDS} 轮都没有一页成功存进数据库，已停下（避免空转和重复花钱）。` +
            `常见原因是数据库连接拥塞或上游限流；过几分钟点「继续解析」再试。`
        )
        stopRef.current = true
        return
      }
      rounds += 1
      setLaneState((s) => ({ ...s, [laneId]: "认领中" }))
      setRunStatus({ status: "认领中" })
      const { data: claimed, error: claimErr } = await supabase.rpc("import_claim_pages", {
        p_job_id: job.id,
        // 一次认领一批 = 本批的模型并发度；写库仍是一条串行通道（见文件头 PER_CLAIM 的说明）
        p_limit: PER_CLAIM,
        p_lease_seconds: 300,
      })
      if (claimErr) {
        setError(claimErr.message)
        toast.error(claimErr.message)
        return
      }
      if (!claimed || claimed.length === 0) {
        setLaneState((s) => ({ ...s, [laneId]: "空闲" }))
        // 点了「继续解析」却一页都认领不到时必须说清为什么——以前这里是静默返回，
        // 表现就是"按钮点了没反应"（2026-11-06 用户反馈）。只在第一轮说：
        // 正常跑完一整个任务后最后一轮也会认领为空，那时不该再弹。
        if (rounds === 1) {
          // 认领为空 = 现在没有任何页可认领（pending 会被拿到，除非 attempts 已用满）。
          // 用本地页状态 + 任务计数两边取大：本地可能比库里旧（另一台设备刚跑完）。
          const localLeft = pages.filter(
            (p) => (p.status === "pending" || p.status === "running") && p.attempts < 3
          ).length
          const jobLeft = Math.max(
            0,
            Number(job.total_pages ?? 0) - Number(job.done_pages ?? 0) - Number(job.failed_pages ?? 0)
          )
          const left = Math.max(localLeft, jobLeft)
          const retryable = pages.filter((p) => p.status === "failed" && p.attempts < 3).length
          if (left > 0) {
            // 还有页没出结果，却没有一页能被认领：只能是「解析中 + 租约未过期」。
            // 典型来源是上一次运行中途关闭/刷新页面，服务端要等租约过期（最长 5 分钟）。
            setError(
              `还有 ${left} 页没有结果、但暂时不能重新认领：多半是上一次运行中途关闭或刷新页面留下的（每页租约 5 分钟）。` +
                `过几分钟再点「继续解析」即可，已完成的页不会重跑。`
            )
          } else if (retryable > 0) {
            toast.info(`没有可认领的页：${retryable} 页解析失败，请点「重试失败页」重新排队`)
          } else {
            toast.info("所有页面都已解析完成，没有需要继续的页")
          }
          // 顺手拉一次，别让页面停在旧状态上
          await onProgress?.()
        }
        return
      }
      // 认领的页行直接并进本地状态：这一批的"待解析 → 解析中"立刻可见，无需查库
      onProgressPatch?.({ pages: claimed })

      let savedThisRound = 0
      try {
        // 本地渲染：这一步最耗 CPU，也是"源文件不上传"的代价所在
        const t0 = Date.now()
        setLaneState((s) => ({ ...s, [laneId]: `渲染第 ${claimed.map((p) => p.page_no).join("/")} 页` }))
        setRunStatus({ status: `渲染第 ${claimed.map((p) => p.page_no).join("/")} 页` })
        const payloads = []
        for (const p of claimed) {
          // 上一页的末尾由 buildPagePayload 按页号现取（文字片段或底部截图），
          // **不再在这里按批内顺序传递**：那样跨批、跨车道的那道跨页题正好断在缝里。
          const payload = await buildPagePayload(handle, p.page_no, "auto", "high")
          // 以前这里有句 `images.length > 8 → slice(0, 8)`：静默截断，页底那几片直接
          // 不送给模型，而界面上看不出任何异常。现在切图几何由 planImageTiles 保证 ≤8，
          // 真超了说明几何算错了——宁可让这一页失败，也不能悄悄少送半页。
          // **租约是每页一份，不是一批一份**：import_claim_pages 逐行
          // gen_random_uuid()，同一批认领回来的三页 token 各不相同。贴在素材上
          // 而不是另外传一个"本批的 token"——token 与它那一页绑死，配错就不可能发生。
          // （2026-09-18 起的写法是给整批用 claimed[0].lease_token：同批只有那一页
          //   存得进去，另外两页被服务端判成「已被其他标签页处理」，白调模型还丢结果。）
          payload.lease_token = p.lease_token
          payloads.push(payload)
        }

        const tReady = Date.now()
        const bytes = payloads.reduce(
          (n, x) =>
            n +
            (x.images ?? []).reduce((m, i) => m + i.data_url.length, 0) +
            // 上一页底部那张（跨页拼接用）也算进"上传了多少"
            (x.prev_images ?? []).reduce((m, i) => m + i.data_url.length, 0),
          0
        )
        setLaneState((s) => ({ ...s, [laneId]: `解析第 ${claimed.map((p) => p.page_no).join("/")} 页` }))
        setRunStatus({ status: `解析第 ${claimed.map((p) => p.page_no).join("/")} 页` })
        const res = await parseAndSavePages({
          jobId: job.id,
          // 租约跟着每页的素材走（见上面 payload.lease_token），这里不再传"本批的 token"
          pages: payloads,
          opts: {
            genAnalysis: job.gen_analysis,
            defaultQtype: job.default_qtype,
            defaultDifficulty: job.default_difficulty,
            // 整卷还原：提示词换成 PAPER_TAIL，并让 normalizePage 额外抽卷头/大题/分值
            paperMode: job.mode === "paper",
            // 答案区（0146）：有答案键就交给模型比对；被跳过时 entries 为空，等于没有
            answerKey: answerKeyRef.current,
          },
          // 每页落库就把服务端回传的进度并进本地状态（不查库）——先跑完的那页立刻变绿
          onPageSaved: (saved) => {
            onProgressPatch?.({ pages: saved?.page ? [saved.page] : [], job: saved?.job })
            // 单例的完成数：后台解析时页面拿不到本实例的 setState，靠它显示进度
            const r = getRunner(job.id)
            if (r && saved?.saved) {
              updateRunner(r, {
                done: Number(r.done ?? 0) + 1,
                status: `第 ${saved.page?.page_no ?? ""} 页已入库`,
              })
            }
          },
        })
        const tDone = Date.now()
        setTiming({
          page: claimed.map((p) => p.page_no).join("/"),
          mode: payloads[0]?.mode ?? "-",
          prepareMs: tReady - t0,
          requestMs: tDone - tReady,
          uploadKB: Math.round(bytes / 1024),
        })
        // 整批都没存进去 = 这页已经被别的标签页/另一台机器接手了。
        // 继续跑只会重复调模型花钱，所以直接停下并说明原因（库里的租约不会被破坏，
        // 对方仍会把结果存好）。
        const saves = res?.saves ?? []
        savedThisRound = saves.filter((s) => s.saved).length
        if (saves.length > 0 && saves.every((s) => s.conflict)) {
          setError("这个任务正被另一个标签页（或另一台设备）处理，本页面已停止，避免重复消耗解析额度。")
          stopRef.current = true
          return
        }
        // 模型的钱已经花了，结果却没进库（多是数据库连接池拥塞：实测一次 504 要等 125 秒）。
        // **必须说出来**——以前这里是静默的：那几页永远停在"解析中"，用户只看到"跑着跑着不动了"，
        // 既不知道发生了什么，也不知道那一页的钱已经白花了。
        const unsaved = saves.filter((s) => !s.saved && !s.conflict)
        if (unsaved.length > 0) {
          setError(
            `第 ${unsaved.map((s) => s.page_no).join("、")} 页的解析结果没能存进数据库` +
              `（${unsaved[0].error ?? "未知原因"}）。这几页要重新解析——` +
              `等 5 分钟让租约过期后点「继续解析」即可（重跑会再花一次模型的钱）。`
          )
        }
        // 有页失败（多为上游限流/抽风）时歇一下再继续：服务端会把可重试的失败放回 pending，
        // 不 backoff 就会立刻重新认领同一页，把限流打得更死
        const failed = (res?.results ?? []).filter((r) => !r.ok).length
        if (failed > 0) {
          setLaneState((s) => ({ ...s, [laneId]: `${failed} 页失败，稍后自动重试` }))
          await sleep(3000 + Math.floor(Math.random() * 2000))
        }
      } catch (err) {
        if (err?.name === "AbortError") return
        if (err instanceof MissingKeyError) {
          // 密钥被清掉了（另一个标签页清除、或换了浏览器）：停下并引导去配置。
          // refreshKey 会重新读一次，读到空就把面板放出来
          refreshKey()
          setError(err.message)
          return
        }
        if (err instanceof SourceFileError) {
          // 源文件的问题（图片数量对不上 / 解码失败）重试变不出那张图，
          // 只会重复认领同一页、重复失败——直接停下，别让那 3 次重试白烧钱
          setError(err.message)
          stopRef.current = true
          return
        }
        setError(err?.message ?? "解析失败")
        await sleep(2000)
      }

      // 这一轮有没有一页真正落库？没有就记一次 idle（连着几轮都没有 → 上面那道闸会停手）。
      // 结尾这一秒是**闸门三**：正常一轮要跑模型（十几秒），它只为拦住"瞬间空转"的循环。
      idleRounds = savedThisRound > 0 ? 0 : idleRounds + 1
      await sleep(MIN_ROUND_GAP_MS)
    }
  }

  /**
   * 题目页之前先把答案区读成答案键（0146）。
   * 返回 false = 这次不要继续解析题目页（失败 / 暂停 / 没文件）。
   */
  async function runAnswerPrepass() {
    if (!hasAnswerFile) {
      setError(
        "答案文件不在内存里了（刷新过页面）。请点「重新选择答案文件」，或者跳过答案区继续——" +
          "已经解析过的题目页不会再重跑。"
      )
      return false
    }
    const from = Number(job.answer_from) || 1
    const to = Number(job.answer_to) || 1
    setAnswerPrep({ total: to - from + 1, done: 0, pageNo: null, status: "running" })
    try {
      const { key, failures, stopped } = await parseAnswerSource({
        jobId: job.id,
        source: fileRef.current.answer,
        from,
        to,
        // 上一次跑到一半的进度（pages 里记着哪几页已 ok）从这个 ref 里接着来
        key: answerKeyRef.current,
        // 答案区**固定走 hybrid（文字 + 页面图）**：答案常用几列对齐的表格排版，
        // 而表格边框是矢量线、probe 的 hasImage 是 false，auto 只会走纯文本路径——
        // 文字抽取把「题号一行、答案一行」按内容顺序吐出来，模型只能猜列对应关系。
        // 纯文本模型不支持图片，parseAnswerSource 会把 hint.hybrid 置 false（退回 auto）。
        buildPayload: (src, n, hint) =>
          buildPagePayload(src, n, hint?.hybrid ? "hybrid" : "auto", "high"),
        shouldStop: () => stopRef.current,
        onPage: (p) => {
          setAnswerPrep({ total: p.total, done: p.done, pageNo: p.pageNo, status: p.status })
          setRunStatus({ status: `解析答案区 ${p.done}/${p.total}` })
        },
        opts: {
          genAnalysis: job.gen_analysis,
          defaultDifficulty: job.default_difficulty,
          paperMode: job.mode === "paper",
        },
      })
      answerKeyRef.current = key
      onProgressPatch?.({ job: { answer_key: key } })
      setAnswerPrep((s) => ({ ...(s ?? {}), status: "done" }))
      if (stopped) return false
      if (failures.length > 0) {
        setError(
          `答案区有 ${failures.length} 页没解析出来（第 ${failures[0].page_no} 页：${failures[0].error}）。` +
            `点「继续解析」会只重试这几页；也可以「跳过答案区继续」，题目页会改用题内答案/AI 推导。`
        )
        return false
      }
      return true
    } catch (err) {
      setError(err?.message ?? "答案区解析失败")
      setAnswerPrep((s) => ({ ...(s ?? {}), status: "failed" }))
      return false
    }
  }

  // 放弃答案区：把 skipped 记进库，之后不再自动尝试（已解析出的条目保留）
  async function skipAnswerZone() {
    if (running) return
    const supabase = createClient()
    const base = job.answer_key ?? {}
    const next = {
      ...base,
      version: 1,
      from: job.answer_from,
      to: job.answer_to,
      entries: base.entries ?? [],
      pages: base.pages ?? [],
      skipped: true,
      parsed_at: new Date().toISOString(),
    }
    const { error: err } = await supabase.rpc("import_set_answer_key", { p_job_id: job.id, p_key: next })
    if (err) return toast.error(err.message)
    answerSkippedRef.current = true
    onProgressPatch?.({ job: { answer_key: next } })
    setError(null)
    setAnswerPrep(null)
    const kept = next.entries.length
    toast.success(
      kept > 0
        ? `已跳过答案区：已解析出的 ${kept} 条仍会用上，其余题目按题内答案 / AI 推导`
        : "已跳过答案区：题目页会按题内答案 / AI 推导解析"
    )
  }

  async function start(force) {
    const forced = force === true // 只认显式 true：onClick 会把事件对象传进来，别让它绕过锁
    // 上一轮还在跑/收尾：**必须说话**。这里以前是静默 return，按钮看起来能点、
    // 点下去什么也不发生（2026-11-17 用户报的"继续解析没响应"）。
    if (startedRef.current || running) {
      toast.info("上一批还在解析或收尾，请等它结束再点（已解析的结果会照常落库）")
      return
    }
    // 本页签已有同一个任务的循环在跑（典型：切到别的页面又回来，界面是新实例）。
    // 单例在这里兜底，否则会双跑、双份模型费。
    if (getRunner(job.id)) {
      toast.info("这个任务正在本页签后台解析：切回「解析进度」即可查看实时状态")
      return
    }
    // 文件不在内存里 = 页面被浏览器重新加载过（休眠标签页/手动刷新）。
    // 直接把选文件的对话框打开，并说清楚已完成的页不会重跑。
    if (!hasFile) {
      toast.info("解析文件不在内存里了（页面被浏览器重新加载过）：请重新选择同一份文件，已解析的页不会重跑")
      onRePick?.()
      return
    }
    if (!hasKey) {
      refreshKey()
      toast.error("需要先配置你自己的 DeepSeek 密钥")
      return
    }
    // 另一个标签页在跑时只提醒、不硬拦：数据库的租约保证不会重复入库，
    // 这里要防的只是"两边都调模型、都花钱"。刷新页面后旧标记仍在有效期内是常见情况，
    // 硬拦会把人挡在门外（而且是自己挡自己），所以给一个明确的"仍要继续"。
    if (!forced && !acquireRunLock(job.id)) {
      toast.warning("检测到另一个标签页可能正在解析这个任务。两边同时跑会重复调用模型、重复付费。", {
        duration: 10000,
        action: { label: "仍要继续", onClick: () => start(true) },
      })
      return
    }
    startedRef.current = true
    stopRef.current = false
    setRunning(true)
    setStopping(false)
    setError(null)
    // **必须在任何 await 之前**：play() 需要这次点击的用户手势，否则被自动播放策略拒绝。
    // 静音音频让标签页在后台不被冻结/强节流，用户切走或最小化也能继续解析。
    startImportKeepAlive()
    // 注册到本页签的单例：组件卸载（站内切页）后循环仍归它所有，回来时也靠它恢复界面。
    const runner = registerRunner({
      jobId: job.id,
      title: job.title ?? "",
      status: "准备中",
      // 从当前页列表数，而不是 job.done_pages：后者是任务计数字段，
      // 手动重置/并发刷新时可能落后一拍
      done: pages.filter((p) => p.status === "done").length,
      total: Number(job.total_pages ?? 0),
      stopping: false,
      startedAt: Date.now(),
      // 「暂停」：只不再认领新页，在途那一批跑完并落库（花掉的钱不该白费）
      requestStop: () => {
        stopRef.current = true
        updateRunner(runner, { stopping: true, status: "正在停下（本批跑完就停）" })
      },
    })
    runnerRef.current = runner
    // 心跳：让其他标签页知道这里在跑（15 秒没心跳就视为已停止）
    const beat = setInterval(() => {
      acquireRunLock(job.id)
      keepImportAlive()
    }, 5000)
    try {
      // 答案区必须先读完：等题目页跑过之后再补答案键，已解析的页补不回来
      if (needAnswerPrepass) {
        const ok = await runAnswerPrepass()
        if (!ok) return
      }
      // 单车道：并发已经在 runLane 内部（一批多页并发调模型），这里再并发就会变成并发写库
      await runLane(0)
    } finally {
      clearInterval(beat)
      releaseRunLock(job.id)
      unregisterRunner(runner)
      runnerRef.current = null
      // 同一标签页里可能还有别的任务在跑：全结束才停保活音频，否则会把另一个循环
      // 暴露在标签页冻结之下（保活是模块级共享的一份音频）
      if (listRunners().length === 0) stopImportKeepAlive()
      // **running 只在循环真正退出后才置 false**：提前放开会让开始按钮在收尾期间
      // 可点，而 start() 又因 startedRef 还在而拒绝——那一下就是"点了没反应"。
      setRunning(false)
      setStopping(false)
      startedRef.current = false
      // 收尾拉一次完整的（含题列表）——中途每页只刷轻量的那部分。
      // 组件已卸载（用户切到了别的页面）时跳过：这个回调属于旧实例，刷新了也看不见。
      if (mountedRef.current) await onFinished?.()
      else toast.info("AI 解析已结束：回到「AI 智能解析」查看结果")
    }
  }

  function stop() {
    // 只不再认领新页；在途那一批跑完并落库（花掉的钱不该白费）。
    // 循环可能属于**上一个组件实例**（切页回来后再点暂停），所以必须走单例，
    // 不能直接改本实例的 stopRef。
    const r = getRunner(job.id)
    if (r) {
      r.requestStop()
      return
    }
    stopRef.current = true
    setStopping(true)
  }

  async function retryFailed() {
    const supabase = createClient()
    const { data, error: err } = await supabase.rpc("import_retry_pages", { p_job_id: job.id })
    if (err) return toast.error(err.message)
    toast.success(`已把 ${data ?? 0} 页重新排队`)
    await onProgress()
  }

  async function skipPage(pageNo) {
    const supabase = createClient()
    const { error: err } = await supabase.rpc("import_skip_page", { p_job_id: job.id, p_page_no: pageNo })
    if (err) return toast.error(err.message)
    await onProgress()
  }

  return (
    <div className="space-y-4">
      {/* 没配密钥就不能跑：面板内联在跑批台顶部，配好即解锁。
          keyReady 之前不渲染面板（服务端与客户端首帧保持一致，否则会 hydration 失败） */}
      {keyReady && !hasKey && <AiConfigLink dialog onChange={refreshKey} />}

      <div className="flex flex-wrap items-center gap-2">
        {!running ? (
          <Button
            onClick={() => start()}
            // **文件不在内存里时不要禁用**：禁用的按钮点了没有任何反应，
            // 而这时恰恰最需要把"重新选择文件"的入口递到用户手上（见 start 的 !hasFile 分支）。
            disabled={!hasKey || !keyReady}
            title={
              !hasKey
                ? "需要先配置你自己的 DeepSeek 密钥"
                : !hasFile
                  ? "文件不在内存里了：点这里重新选择同一份文件（已解析的页不会重跑）"
                  : remaining === 0
                    ? retryableFailed > 0
                      ? `${retryableFailed} 页解析失败：请点「重试失败页」重新排队`
                      : "所有页面都已解析完成，没有需要继续的页"
                    : ""
            }
          >
            <PlayIcon className="size-4" />
            {remaining > 0 ? `继续解析（剩 ${remaining} 页）` : "开始解析"}
            {needAnswerPrepass && " · 先解析答案区"}
          </Button>
        ) : stopping ? (
          // 收尾期间不给"暂停/开始"两个按钮任何一个：循环还没退出，
          // 点了也会被忽略。显示成"正在停下"，等 finally 收干净后自然变回开始按钮。
          <Button variant="outline" disabled>
            <Loader2Icon className="size-4 animate-spin" />
            正在停下（本批跑完就停）
          </Button>
        ) : (
          <Button variant="outline" onClick={stop}>
            <PauseIcon className="size-4" />
            暂停
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={retryFailed}>
          <RotateCcwIcon className="size-4" />
          重试失败页
        </Button>
        <span className="text-xs text-muted-foreground">
          已完成 {job.done_pages}/{job.total_pages} 页 · 失败 {job.failed_pages} · 抽到题 {job.item_count}
          {/* 切页回来后本实例没有 laneState，显示单例里的阶段文本 */}
          {running && ` · ${Object.values(laneState).join(" / ") || activeRunner?.status || ""}`}
        </span>
        {timing && (
          <span className="text-xs text-muted-foreground/80" title="本地准备=浏览器渲染并编码这一页的素材；请求=上传素材给 DeepSeek + 模型生成 + 落库">
            上一页（第 {timing.page} 页 · {timing.mode}）：本地准备 {(timing.prepareMs / 1000).toFixed(1)}s ·
            请求处理 {(timing.requestMs / 1000).toFixed(1)}s · 上传约 {timing.uploadKB} KB
          </span>
        )}
      </div>

      {/* 跑批是浏览器里的循环（源文件不上传），所以用静音音频保活，让标签页在后台不被
          冻结/强节流。提前说清楚能做什么、什么情况仍会中断，比事后让人以为"卡死了"强。 */}
      <p className="text-xs text-muted-foreground/80">
        解析在本标签页里进行。开始后会自动播放一段无声音频保活，切走标签页、最小化窗口，
        或在站内切到别的页面（题库、组卷等）都会继续解析，页面右下角会显示「AI 解析中」。
        只有关闭浏览器、刷新页面、系统休眠或浏览器内存不足丢弃页面才会中断——
        回来点「继续解析」即可（文件被清掉时先「重新选择文件」），已解析的页不会重跑。
      </p>

      {/* 答案区（0146）：单独一行说清它现在是什么状态——「待解析 / 解析中 3/10 / 已解析 N 条 /
          已跳过」。没有这行，老师只会看到题目页迟迟不开始，不知道在等什么。 */}
      {answerMode && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm">
          <span className="font-medium">答案区</span>
          <span className="text-muted-foreground">
            {answerKey?.skipped || answerSkippedRef.current
              ? "已跳过（题目页按题内答案 / AI 推导解析）"
              : answerPrep?.status === "running"
                ? `解析中${answerPrep.pageNo ? `（第 ${answerPrep.pageNo} 页）` : ""} · 已完成 ${answerPrep.done}/${answerPrep.total}`
                : needAnswerPrepass
                  ? hasAnswerFile
                    ? "待解析（会在题目页之前先跑一遍）"
                    : "答案文件不在内存里，需要重新选择"
                  : answerEntries > 0
                    ? `已解析 ${answerEntries} 条${answerKey?.partial ? "（有页失败，可再点继续解析）" : ""}`
                    : "已解析（没有抽到答案条目）"}
          </span>
          {!running && needAnswerPrepass && !hasAnswerFile && onRePickAnswer && (
            <Button size="sm" variant="outline" onClick={onRePickAnswer}>
              重新选择答案文件
            </Button>
          )}
          {!running && needAnswerPrepass && (
            <Button size="sm" variant="ghost" onClick={skipAnswerZone}>
              跳过答案区
            </Button>
          )}
        </div>
      )}

      {/* 后台还在跑的时候「文件不在内存里」是误导：循环用的是它启动时抓住的那份 File，
          切页回来当然看不见——只有循环真的结束了才提示重新选择 */}
      {!hasFile && !activeRunner && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          <AlertTriangleIcon className="size-4 shrink-0" />
          <span>文件不在内存里了（刷新过页面）。重新选择同一个文件即可从断点继续，已解析的页不会重跑。</span>
          <Button size="sm" variant="outline" onClick={onRePick}>
            重新选择文件
          </Button>
        </div>
      )}

      {error && (
        <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {error}
        </p>
      )}

      {/* 解析失败的页把原因直接摆出来（以前只藏在格子的悬停提示里，得挨个去猜） */}
      {pages
        .filter((p) => p.status === "failed" && p.error)
        .slice(0, 3)
        .map((p) => (
          <p key={p.id} className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs text-rose-700">
            第 {p.page_no} 页解析失败：{p.error}
          </p>
        ))}

      <div className="rounded-xl border p-3">
        <div className="flex flex-wrap gap-1.5">
          {pages.map((p) => {
            const chip = pageStateChip(p.status)
            return (
              <button
                key={p.id}
                type="button"
                title={
                  p.error ??
                  `${PAGE_STATES[p.status]?.text ?? p.status}${p.attempts ? ` · 已尝试 ${p.attempts} 次` : ""}`
                }
                onClick={() => (p.status === "pending" || p.status === "failed") && skipPage(p.page_no)}
                className={`h-8 min-w-8 rounded-md px-1.5 text-xs font-medium ${chip.cls} ${
                  p.attempts >= 3 && p.status !== "done" ? "ring-1 ring-rose-300" : ""
                }`}
              >
                {p.page_no}
              </button>
            )
          })}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          点某一页可以跳过它（封面、空白页不值得花钱解析）。答案解析失败的页会显示红色描边。
          {answerMode
            ? " 答案页请放在答案区，不要混进题目范围。"
            : " 答案在卷末时，也可以新建任务时把它上传到「答案区」单独解析。"}
        </p>
      </div>
    </div>
  )
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}
