// 跑法：node scripts/test-turnstile.mjs
//
// 只测 lib/turnstile.js 的判定口径。这些分支决定「谁能登录」，写错的表现是
// 要么机器人畅通无阻、要么全校师生登不进来，所以钉死在测试里。
//
// 注意：本测试自己管理 process.env 与 globalThis.fetch，不读真实的 .env.local。
import assert from "node:assert/strict"
import { isTurnstileConfigured, verifyTurnstileToken } from "../lib/turnstile.js"

let n = 0
const t = async (name, fn) => {
  try {
    await fn()
    n++
  } catch (e) {
    console.error(`✗ ${name}\n  ${e.message}`)
    process.exitCode = 1
  }
}

const originalFetch = globalThis.fetch
const originalWarn = console.warn
const ENV_KEYS = [
  "NEXT_PUBLIC_TURNSTILE_SITE_KEY",
  "TURNSTILE_SECRET",
  "TURNSTILE_HOSTNAMES",
]

function setEnv(values) {
  for (const key of ENV_KEYS) delete process.env[key]
  Object.assign(process.env, values)
}

function mockFetch(handler) {
  globalThis.fetch = handler
}

const CONFIGURED = {
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: "site-key",
  TURNSTILE_SECRET: "real-secret",
}

let fetchCalls = 0
let lastBody = null

function jsonResponse(payload) {
  return { ok: true, json: async () => payload }
}

// 默认：把云端的成功响应钉住，避免误打真实接口
function defaultFetch(request) {
  fetchCalls++
  lastBody = request.body
}

async function run() {
  console.warn = () => {}

  await t("未配置：整体关闭，直接放行且不出网", async () => {
    setEnv({})
    fetchCalls = 0
    mockFetch(async () => {
      throw new Error("不该请求 siteverify")
    })
    assert.equal(isTurnstileConfigured(), false)
    const r = await verifyTurnstileToken({ token: "whatever", action: "login" })
    assert.deepEqual(r, { ok: true, skipped: "disabled" })
    assert.equal(fetchCalls, 0)
  })

  await t("无 token：放行并标记 missing（可用性口径）", async () => {
    setEnv(CONFIGURED)
    mockFetch(async () => {
      throw new Error("不该请求 siteverify")
    })
    const r = await verifyTurnstileToken({ token: "", action: "login" })
    assert.deepEqual(r, { ok: true, skipped: "missing" })
  })

  await t("校验成功：secret/response/remoteip 都要带上", async () => {
    setEnv(CONFIGURED)
    mockFetch(async (url, init) => {
      defaultFetch(init)
      assert.equal(url, "https://challenges.cloudflare.com/turnstile/v0/siteverify")
      return jsonResponse({ success: true, action: "login", hostname: "myquiz.cn" })
    })
    const r = await verifyTurnstileToken({
      token: "tok",
      action: "login",
      ip: "1.2.3.4",
    })
    assert.deepEqual(r, { ok: true })
    assert.equal(lastBody.get("secret"), "real-secret")
    assert.equal(lastBody.get("response"), "tok")
    assert.equal(lastBody.get("remoteip"), "1.2.3.4")
  })

  await t("success=false：拒绝（重复使用的 token 落在这里）", async () => {
    setEnv(CONFIGURED)
    mockFetch(async () =>
      jsonResponse({ success: false, "error-codes": ["timeout-or-duplicate"] })
    )
    const r = await verifyTurnstileToken({ token: "tok", action: "login" })
    assert.equal(r.ok, false)
    assert.match(r.reason, /timeout-or-duplicate/)
  })

  await t("action 不符：拒绝", async () => {
    setEnv(CONFIGURED)
    mockFetch(async () =>
      jsonResponse({ success: true, action: "register", hostname: "myquiz.cn" })
    )
    const r = await verifyTurnstileToken({ token: "tok", action: "login" })
    assert.deepEqual(r, { ok: false, reason: "action-mismatch" })
  })

  await t("hostname 不在白名单：拒绝", async () => {
    setEnv(CONFIGURED)
    mockFetch(async () =>
      jsonResponse({ success: true, action: "login", hostname: "evil.example" })
    )
    const r = await verifyTurnstileToken({ token: "tok", action: "login" })
    assert.deepEqual(r, { ok: false, reason: "hostname-mismatch" })
  })

  await t("hostname 白名单可用 env 扩展（大小写不敏感）", async () => {
    setEnv({ ...CONFIGURED, TURNSTILE_HOSTNAMES: "myquiz.cn, Preview.MyQuiz.cn" })
    mockFetch(async () =>
      jsonResponse({ success: true, action: "login", hostname: "preview.myquiz.cn" })
    )
    const r = await verifyTurnstileToken({ token: "tok", action: "login" })
    assert.deepEqual(r, { ok: true })
  })

  await t("siteverify 网络故障：放行并标记 network", async () => {
    setEnv(CONFIGURED)
    mockFetch(async () => {
      throw new Error("ECONNRESET")
    })
    const r = await verifyTurnstileToken({ token: "tok", action: "login" })
    assert.deepEqual(r, { ok: true, skipped: "network" })
  })

  await t("siteverify 非 2xx：同样按 network 放行", async () => {
    setEnv(CONFIGURED)
    mockFetch(async () => ({ ok: false, status: 503, json: async () => ({}) }))
    const r = await verifyTurnstileToken({ token: "tok", action: "login" })
    assert.deepEqual(r, { ok: true, skipped: "network" })
  })

  await t("测试 secret：跳过 action/hostname 比对（example.com 也要过）", async () => {
    setEnv({
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
      TURNSTILE_SECRET: "1x0000000000000000000000000000000AA",
    })
    mockFetch(async () =>
      jsonResponse({ success: true, hostname: "example.com" })
    )
    const r = await verifyTurnstileToken({ token: "XXXX.DUMMY.TOKEN.XXXX", action: "login" })
    assert.deepEqual(r, { ok: true })
  })

  await t("超长 token：直接拒绝，不出网", async () => {
    setEnv(CONFIGURED)
    fetchCalls = 0
    mockFetch(async () => {
      throw new Error("不该请求 siteverify")
    })
    const r = await verifyTurnstileToken({ token: "x".repeat(2049), action: "login" })
    assert.deepEqual(r, { ok: false, reason: "invalid-input-response" })
    assert.equal(fetchCalls, 0)
  })
}

await run()
console.warn = originalWarn
globalThis.fetch = originalFetch
setEnv({})
if (process.exitCode) console.error(`turnstile: ${n} 通过，有失败项`)
else console.log(`turnstile: ${n} 项全部通过`)
