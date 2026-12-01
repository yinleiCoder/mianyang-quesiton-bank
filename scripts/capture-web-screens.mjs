// 网页端效果图批量截图（docs/web网页效果图 + public/showcase/promo/web）。
//
// 前置：Chrome 以 --remote-debugging-port=9222 启动（scripts/e2e-chrome.ps1），
// 且已用目标账号登录。脚本复用这个已登录会话，不处理登录。
//
// 用法：node scripts/capture-web-screens.mjs [teacher|admin]
//   teacher：教师/教研组长能看到的主流程页面（含 AI 导入、组卷、讲评）
//   admin：  仅管理员页面（学生名册 / 用户与任命 / 班级）
//
// 同一页面截两张：1920×1080 → docs（中文文件名）；1280×720 → promo（英文 slug）。
// 只截 promo 需要的页面；docs 独有的页面没有 promoSlug。
import fs from "node:fs"
import path from "node:path"

const PORT = process.env.CDP_PORT ?? "9222"
const BASE = `http://127.0.0.1:${PORT}`
const SET = process.argv[2] ?? "teacher"
const ONLY = process.argv[3] ?? ""
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const PAPER = "4a5bf6ed-b521-42c1-8562-b08dfb3b63dd"
const AI_CLASS = "8c864711-f01b-4b70-b99d-fcb8c567878a"
const AI_PAPER = "bb75da92-52ed-4663-817f-211d080b5524"
const QUESTION = "56e8fd85-6d1b-4ed5-a15b-9319c938953d"

const PAGES = {
  teacher: [
    { doc: "工作图.png", promo: "dashboard.png", url: "/dashboard" },
    { doc: "题库.png", promo: "bank.png", url: "/bank" },
    { doc: "我的题目.png", promo: "my-questions.png", url: "/questions" },
    { doc: "AI智能解析题库资料.png", promo: "ai-import.png", url: "/questions/import" },
    { doc: "出题.png", promo: "editor.png", url: "/questions/new" },
    { doc: "审批邮件箱.png", promo: "approvals.png", url: "/review", act: "processed" },
    { doc: "组卷库.png", promo: "papers.png", url: "/papers" },
    { doc: "试卷详情.png", promo: "paper-detail.png", url: `/papers/${PAPER}` },
    {
      doc: "成绩排行.png",
      promo: "leaderboard.png",
      // 直接带 scope=school：默认“全班”可能没出分，全校榜有 38 人真实成绩
      url: `/papers/${PAPER}/board?scope=school`,
    },
    {
      doc: "AI分析学情.png",
      promo: "ai-analytics.png",
      url: `/classes/${AI_CLASS}/ai/${AI_PAPER}`,
    },
    {
      doc: "讲评模式.png",
      promo: "lecture.png",
      url: `/lecture/paper/${PAPER}?i=1&reveal=1`,
      bodyStable: true,
    },
    {
      doc: "讲评模式2.png",
      promo: "lecture-2.png",
      url: `/lecture/paper/${PAPER}?i=2&reveal=1`,
      bodyStable: true,
    },
    { doc: "题目反馈.png", promo: "reports.png", url: "/questions/reports" },
    { doc: "复习资料.png", promo: "materials.png", url: "/materials" },
    { doc: "题目详情.png", url: `/bank/${QUESTION}` },
    { doc: "软件架构流程图.png", url: "/showcase/architecture" },
    { doc: "软件架构动画.png", url: "/showcase/animation" },
  ],
  admin: [
    { doc: "本校学生.png", url: "/students" },
    { doc: "本校用户与任命.png", url: "/admin/users" },
    { doc: "班级.png", url: "/admin/classes" },
  ],
}

async function targetWs() {
  const list = await (await fetch(`${BASE}/json/list`)).json()
  const page = list.find((t) => t.type === "page")
  if (!page) throw new Error("没有可用的标签页：Chrome 是否带 --remote-debugging-port 启动？")
  return page.webSocketDebuggerUrl
}

let nextId = 0
function connect(ws) {
  const pending = new Map()
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data)
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result)
    }
  })
  return (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params }))
    })
}

async function evaluate(send, expression) {
  const r = await send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  })
  if (r.exceptionDetails) {
    throw new Error(r.exceptionDetails.exception?.description ?? "页面求值异常")
  }
  return r.result?.value
}

async function setViewport(send, width, height) {
  await send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  })
}

async function waitStable(send, { bodyStable = false, maxMs = 20000 } = {}) {
  const start = Date.now()
  let last = -1
  let same = 0
  while (Date.now() - start < maxMs) {
    const len = await evaluate(
      send,
      bodyStable
        ? "document.body.innerText.length"
        : "(document.querySelector('main')?.innerText.length ?? 0)"
    )
    if (len === last && len > 0) {
      same += 1
      if (same >= 2) return
    } else {
      same = 0
      last = len
    }
    await sleep(600)
  }
}

async function clickText(send, text) {
  const ok = await evaluate(
    send,
    `(() => {
      const el = [...document.querySelectorAll('button, [role=tab], a, summary')]
        .find((e) => (e.textContent || '').includes(${JSON.stringify(text)}));
      if (!el) return false;
      el.click();
      return true;
    })()`
  )
  if (!ok) throw new Error(`找不到可点击元素：${text}`)
}

function pngSize(buf) {
  // IHDR: 8 字节签名 + 4 长度 + 4 类型 + 8 宽高
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
}

async function capture(send, file, width, height) {
  const { data } = await send("Page.captureScreenshot", { format: "png" })
  const buf = Buffer.from(data, "base64")
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, buf)
  const size = pngSize(buf)
  if (size.width !== width || size.height !== height) {
    console.warn(`  ! ${file} 尺寸 ${size.width}x${size.height}，预期 ${width}x${height}`)
  }
}

const ws = new WebSocket(await targetWs())
await new Promise((res, rej) => {
  ws.addEventListener("open", res)
  ws.addEventListener("error", rej)
})
const send = connect(ws)
await send("Page.enable")
await send("Runtime.enable")

for (const page of PAGES[SET]) {
  if (ONLY && !page.doc.includes(ONLY)) continue
  console.log(`→ ${page.doc}  ${page.url}`)
  await setViewport(send, 1920, 1080)
  await send("Page.navigate", { url: `http://localhost:3000${page.url}` })
  // 等首屏 HTML 完成，再等主区文本稳定（RSC 是流式到达的）
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    if ((await evaluate(send, "document.readyState")) === "complete") break
    await sleep(200)
  }
  await waitStable(send, page)
  if (page.act === "processed") {
    await clickText(send, "已处理")
    await sleep(1500)
  }
  if (page.click) {
    await clickText(send, page.click)
    await sleep(1800)
  }
  await sleep(700)
  await capture(send, path.join("docs/web网页效果图", page.doc), 1920, 1080)

  if (page.promo) {
    await setViewport(send, 1280, 720)
    await sleep(1200)
    await capture(send, path.join("public/showcase/promo/web", page.promo), 1280, 720)
  }
}
ws.close()
console.log(`完成：${PAGES[SET].length} 个页面（${SET}）`)
