// Cloudflare Turnstile 服务端校验 —— 全站唯一口径，只被 Server Action 调用。
//
// 为什么只在网站侧校验：Supabase 项目级 CAPTCHA（GOTRUE_SECURITY_CAPTCHA_ENABLED）
// 会全局强制 /token?grant_type=password、/signup、/recover、/otp 携带 captcha token，
// 而 Flutter 客户端（尤其 Windows 桌面）无法提供 → 整个客户端登录会全挂。所以
// Supabase 仪表盘保持关闭，校验只落在本站服务端（anon key 本就公开，直连旁路与现状相同）。
//
// 口径（2026-12-14 用户确认，可用性优先）：
//   · 未配置 env → 功能整体关闭，直接放行（灰度与紧急关闭开关）
//   · 没有 token（控件加载失败）→ 放行并告警
//   · token 存在但校验失败 → 拒绝
//   · siteverify 网络故障 → 放行并告警（Cloudflare 挂了时没人能出 token）

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
const MAX_TOKEN_LENGTH = 2048

// Cloudflare 官方测试密钥：siteverify 恒返回 example.com，且不带 action/cdata。
// 用测试 secret 时跳过 action 与 hostname 比对（本地开发 / Preview 环境）。
const TEST_SECRETS = new Set([
  "1x0000000000000000000000000000000AA", // always passes
  "2x0000000000000000000000000000000AA", // always fails
  "3x0000000000000000000000000000000AA", // token already spent
])

export function isTurnstileConfigured() {
  return Boolean(
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY && process.env.TURNSTILE_SECRET
  )
}

function expectedHostnames() {
  const raw = process.env.TURNSTILE_HOSTNAMES ?? "myquiz.cn"
  return new Set(
    raw
      .split(",")
      .map((hostname) => hostname.trim().toLowerCase())
      .filter(Boolean)
  )
}

/**
 * 校验一个 Turnstile token。
 *
 * @param {{ token?: string, action: string, ip?: string|null }} input
 * @returns {Promise<{ ok: boolean, skipped?: "disabled"|"missing"|"network", reason?: string }>}
 *   ok=false 时调用方统一回「人机验证未通过，请重试」；reason 只进日志。
 */
export async function verifyTurnstileToken({ token, action, ip }) {
  if (!isTurnstileConfigured()) return { ok: true, skipped: "disabled" }

  if (typeof token !== "string" || token.length === 0) {
    // 控件没加载出来（网络抖动、校园网拦截等）时用户仍能登录 —— 用户选定的口径。
    console.warn("[turnstile] 请求未携带 token，按可用性口径放行", { action })
    return { ok: true, skipped: "missing" }
  }
  if (token.length > MAX_TOKEN_LENGTH) {
    return { ok: false, reason: "invalid-input-response" }
  }

  const secret = process.env.TURNSTILE_SECRET
  const body = new URLSearchParams({ secret, response: token })
  if (ip) body.set("remoteip", ip)

  let result
  try {
    const response = await fetch(SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) throw new Error(`siteverify HTTP ${response.status}`)
    result = await response.json()
  } catch (error) {
    // Cloudflare 不可达时没人能拿到 token，拒绝等于把所有人挡在门外。
    console.warn("[turnstile] siteverify 不可用，放行", { action, error: String(error) })
    return { ok: true, skipped: "network" }
  }

  if (result?.success !== true) {
    console.warn("[turnstile] 校验失败", { action, codes: result?.["error-codes"] })
    return { ok: false, reason: result?.["error-codes"]?.join(",") ?? "failed" }
  }

  if (TEST_SECRETS.has(secret)) return { ok: true }

  if (result.action !== action) {
    console.warn("[turnstile] action 不匹配", { expected: action, actual: result.action })
    return { ok: false, reason: "action-mismatch" }
  }

  const hostname = typeof result.hostname === "string" ? result.hostname.toLowerCase() : ""
  const allowed = expectedHostnames()
  if (!allowed.has(hostname)) {
    console.warn("[turnstile] hostname 不在白名单", { hostname, allowed: [...allowed] })
    return { ok: false, reason: "hostname-mismatch" }
  }

  return { ok: true }
}
