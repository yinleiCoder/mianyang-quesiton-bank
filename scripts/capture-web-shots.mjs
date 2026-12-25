// 网页端效果图批量截图（2026-12 复拍版）。
//
// 与 scripts/capture-web-screens.mjs 的差别：
//   · 自己处理登录（原脚本要求"已用目标账号登录"），支持 teacher / admin 两种角色；
//   · 注入样式隐藏 Next.js 开发模式的悬浮工具条（nextjs-portal），截图里不留开发态标记；
//   · dev 模式下首屏要现编译，等待时间放宽。
//
// 用法：node scripts/capture-web-shots.mjs <teacher|admin> [仅匹配文件名片段]
//   teacher：教研组长看到的页面（工作图/题库/组卷/讲评…）
//   admin  ：系统管理员页面（学生名册/用户与任命/班级）
//
// 前置：Chrome 以 --remote-debugging-port=9222 启动（scripts/e2e-chrome.ps1 或手动），
//       Next.js 服务跑在 localhost:3000。
import fs from "node:fs"
import path from "node:path"

const PORT = process.env.CDP_PORT ?? "9222"
const BASE = `http://127.0.0.1:${PORT}`
const SITE = process.env.SHOT_SITE ?? "https://myquiz.cn"
const SET = process.argv[2] ?? "teacher"
const ONLY = process.argv[3] ?? ""
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// 账号（省赛提供的平台账号，密码见交付清单）
const ACCOUNTS = {
  teacher: { id: "yinlei19980505@qq.com", pwd: "yl13795950539" },
  admin: { id: "1099129793@qq.com", pwd: "yl13795950539" },
}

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

// dev 模式的悬浮工具条（Next.js logo）会出现在左下角，截图前抹掉；
// 另外把赛队成员的头像也去掉（省赛要求截图不暴露队伍信息）。
const HIDE_DEV_UI = `
(() => {
  document.querySelectorAll('nextjs-portal').forEach((n) => n.remove());
  if (!document.getElementById('__shot_css')) {
    const s = document.createElement('style');
    s.id = '__shot_css';
    s.textContent = 'nextjs-portal{display:none !important}::-webkit-scrollbar{width:0;height:0}';
    document.head.appendChild(s);
  }
  return true;
})()`

// 赛队成员（尹磊/尹知夏/尹唐涛/尹小磊）的头像图片：截图里不出现真人照片
const TEAM_AVATARS = [
  "6124b14c", // 尹磊
  "0dd243ed", // 尹知夏
  "f9dc1100", // 尹唐涛
  "55468ffa", // 尹小磊
]

const HIDE_TEAM_AVATARS = `
(() => {
  const ids = ${JSON.stringify(TEAM_AVATARS)};
  let n = 0;
  document.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src') || '';
    if (ids.some((id) => src.includes(id))) {
      img.style.visibility = 'hidden';
      n += 1;
    }
  });
  return n;
})()`

async function waitStable(send, { bodyStable = false, maxMs = 45000 } = {}) {
  const start = Date.now()
  let last = -1
  let same = 0
  while (Date.now() - start < maxMs) {
    const len = await evaluate(
      send,
      bodyStable
        ? "document.body.innerText.length"
        : "(document.querySelector('main')?.innerText.length ?? document.body.innerText.length)"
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

const SET_VALUE = `
function setValue(el, value) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype
              : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
              : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}`

function pngSize(buf) {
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

async function navigate(send, url) {
  await send("Page.navigate", { url })
  const deadline = Date.now() + 60000
  while (Date.now() < deadline) {
    try {
      if ((await evaluate(send, "document.readyState")) === "complete") break
    } catch {
      /* 导航中，忽略 */
    }
    await sleep(200)
  }
}

async function login(send, identifier, password) {
  // 清 cookie，保证是干净登录
  await send("Network.enable")
  await send("Network.clearBrowserCookies")
  await navigate(send, `${SITE}/login`)
  await waitStable(send, {})
  await evaluate(
    send,
    `(() => { ${SET_VALUE}
      const id = document.querySelector('#login-identifier');
      const pw = document.querySelector('#login-password');
      if (!id || !pw) return 'NO_FORM';
      setValue(id, ${JSON.stringify(identifier)});
      setValue(pw, ${JSON.stringify(password)});
      return 'OK';
    })()`
  )
  // Turnstile（interaction-only + managed）：多数情况自动出 token；按钮 disable 时说明还没拿到
  const deadline = Date.now() + 25000
  while (Date.now() < deadline) {
    const state = await evaluate(
      send,
      `(() => {
        const btn = [...document.querySelectorAll('button[type=submit]')][0];
        if (!btn) return 'NOBTN';
        const iframe = document.querySelector('iframe[src*="turnstile"]');
        return (btn.disabled ? 'DISABLED' : 'READY') + (iframe ? '|IFRAME' : '');
      })()`
    )
    if (String(state).startsWith("READY")) break
    await sleep(500)
  }
  const clicked = await evaluate(
    send,
    `(() => {
      const btn = [...document.querySelectorAll('button[type=submit]')][0];
      if (!btn) return false;
      btn.click();
      return true;
    })()`
  )
  if (!clicked) throw new Error("登录页没有提交按钮")
  // 等跳走
  const until = Date.now() + 30000
  while (Date.now() < until) {
    const url = await evaluate(send, "location.pathname")
    const err = await evaluate(send, "document.querySelector('[role=alert]')?.innerText || ''")
    if (err) throw new Error(`登录失败：${err}`)
    if (url && !url.startsWith("/login")) break
    await sleep(500)
  }
  const finalUrl = await evaluate(send, "location.pathname")
  console.log(`  登录完成 → ${finalUrl}`)
  if (finalUrl.startsWith("/login")) throw new Error("登录没跳走")
}

const ws = new WebSocket(await targetWs())
await new Promise((res, rej) => {
  ws.addEventListener("open", res)
  ws.addEventListener("error", rej)
})
const send = connect(ws)
await send("Page.enable")
await send("Runtime.enable")
await setViewport(send, 1920, 1080)

console.log(`=== ${SET} ===`)
await login(send, ACCOUNTS[SET].id, ACCOUNTS[SET].pwd)

let done = 0
for (const page of PAGES[SET]) {
  if (ONLY && !page.doc.includes(ONLY)) continue
  console.log(`→ ${page.doc}  ${page.url}`)
  await navigate(send, `${SITE}${page.url}`)
  await waitStable(send, page)
  await evaluate(send, HIDE_DEV_UI)
  if (page.act === "processed") {
    await clickText(send, "已处理")
    await sleep(1500)
  }
  if (page.click) {
    await clickText(send, page.click)
    await sleep(1800)
  }
  await sleep(700)
  await evaluate(send, HIDE_DEV_UI)
  await evaluate(send, HIDE_TEAM_AVATARS)
  await capture(send, path.join("docs/web网页效果图", page.doc), 1920, 1080)
  done += 1

  if (page.promo) {
    await setViewport(send, 1280, 720)
    await sleep(1200)
    await evaluate(send, HIDE_DEV_UI)
    await evaluate(send, HIDE_TEAM_AVATARS)
    await capture(send, path.join("public/showcase/promo/web", page.promo), 1280, 720)
    await setViewport(send, 1920, 1080)
    await sleep(600)
  }
}
ws.close()
console.log(`完成：${done} 个页面（${SET}）`)
