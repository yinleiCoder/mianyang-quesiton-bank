// 鉴权类 Server Actions。注意：Server Action 调用不经过根 proxy.ts 的路径守卫，
// 所以每个 action 都要自行完成鉴权与授权校验。
//
// 2026-12-14 起，登录 / 注册 / 忘记密码三个公开表单改走这里（原先由浏览器直连 Supabase）：
// 服务端先校验 Cloudflare Turnstile，通过后才调用 Supabase —— 口径见 lib/turnstile.js。
// 返回值一律是普通对象（不要 throw）：生产环境的 Server Action 异常会被 Next 抹成
// 通用错误，用户看不到真正的提示。
"use server"

import { redirect } from "next/navigation"
import { headers } from "next/headers"
import { createClient } from "@/lib/supabase/server"
import { translateAuthError } from "@/lib/auth-errors"
import { toAuthIdentifier } from "@/lib/phone"
import { verifyTurnstileToken } from "@/lib/turnstile"

const CAPTCHA_FAILED = "人机验证未通过，请重试"

export async function signOut() {
  const supabase = await createClient()
  await supabase.auth.signOut()
  redirect("/login")
}

function clientIp(headerList) {
  const forwarded = headerList.get("x-forwarded-for") ?? ""
  return forwarded.split(",")[0]?.trim() || null
}

// 注册回填的验证邮件链接默认回登录页（与改造前的 window.location.origin 一致）。
function siteOrigin(headerList) {
  const origin = headerList.get("origin")
  if (origin) return origin
  const host = headerList.get("x-forwarded-host") ?? headerList.get("host")
  if (host) {
    const proto = headerList.get("x-forwarded-proto") ?? "https"
    return `${proto}://${host}`
  }
  return process.env.NEXT_PUBLIC_SITE_URL ?? "https://myquiz.cn"
}

async function verifyCaptcha(headerList, action, captchaToken) {
  return verifyTurnstileToken({
    token: typeof captchaToken === "string" ? captchaToken : "",
    action,
    ip: clientIp(headerList),
  })
}

/** 登录。identifier 可以是手机号或邮箱（分流规则见 lib/phone.js）。 */
export async function loginWithPassword({ identifier, password, captchaToken } = {}) {
  const { email } = toAuthIdentifier(identifier)
  if (!email) return { ok: false, error: "请输入正确的手机号或邮箱" }
  if (typeof password !== "string" || password.length === 0) {
    return { ok: false, error: "请输入密码" }
  }

  const headerList = await headers()
  const verified = await verifyCaptcha(headerList, "login", captchaToken)
  if (!verified.ok) return { ok: false, error: CAPTCHA_FAILED }

  // 手机号账号在 auth.users 里存的是合成邮箱，所以两条路最终都走 email 参数。
  const supabase = await createClient()
  const { error } = await supabase.auth.signInWithPassword({ email, password })
  if (error) return { ok: false, error: translateAuthError(error.message) }
  return { ok: true }
}

/** 自助注册。学生必须用手机号；教师手机号/邮箱都行（与界面口径一致，服务端复查）。 */
export async function registerWithPassword({
  name,
  identity,
  schoolId,
  classId,
  identifier,
  password,
  captchaToken,
} = {}) {
  const safeName = typeof name === "string" ? name.trim() : ""
  if (!safeName) return { ok: false, error: "请填写真实姓名" }
  if (safeName.length > 50) return { ok: false, error: "姓名过长" }
  if (identity !== "student" && identity !== "teacher") {
    return { ok: false, error: "请选择身份" }
  }

  const { email, phone } = toAuthIdentifier(identifier)
  if (!email) return { ok: false, error: "请填写正确的手机号或邮箱" }
  if (identity === "student" && !phone) {
    return { ok: false, error: "学生请填写 11 位手机号作为账号" }
  }
  if (typeof password !== "string" || password.length < 6) {
    return { ok: false, error: "密码长度至少 6 位" }
  }

  const headerList = await headers()
  const verified = await verifyCaptcha(headerList, "register", captchaToken)
  if (!verified.ok) return { ok: false, error: CAPTCHA_FAILED }

  const supabase = await createClient()
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      // 键名与语义见 components/auth/register-form.jsx 与 0025/0063/0064 迁移
      data: {
        name: safeName,
        school_id: schoolId || null,
        identity,
        class_id: identity === "student" ? classId || null : null,
        phone: phone || null,
      },
      emailRedirectTo: `${siteOrigin(headerList)}/login`,
    },
  })
  if (error) return { ok: false, error: translateAuthError(error.message) }

  // 邮箱确认关闭时直接带会话返回（cookie 已由 server client 写入）；否则提示查收邮件。
  return { ok: true, needsConfirm: !data.session }
}

/**
 * 忘记密码（未登录自助重置）。
 *
 * identifier **原样**传给服务端 RPC：归一化由 SQL 统一做，网页端/Flutter/SQL 三处口径
 * 必须一致（见 lib/phone.js 顶部）。RPC 返回 `{ok, error}` 而不是抛错（0073：raise 会回滚
 * 失败计数，限流会被绕过），所以必须判 data.ok。
 */
export async function resetPasswordSelf({
  identifier,
  name,
  password,
  captchaToken,
} = {}) {
  const rawIdentifier = typeof identifier === "string" ? identifier.trim() : ""
  if (!rawIdentifier) return { ok: false, error: "请输入手机号或邮箱" }
  const safeName = typeof name === "string" ? name.trim() : ""
  if (!safeName) return { ok: false, error: "请填写注册时使用的姓名" }
  if (typeof password !== "string" || password.length < 6) {
    return { ok: false, error: "新密码长度至少 6 位" }
  }
  // bcrypt 的 72 是**字节**不是字符（0074 口径）：25 个汉字 = 75 字节，必须先挡。
  if (new TextEncoder().encode(password).length > 72) {
    return { ok: false, error: "新密码过长：最多 72 字节（约 24 个汉字或 72 个字母）" }
  }

  const headerList = await headers()
  const verified = await verifyCaptcha(headerList, "reset_password", captchaToken)
  if (!verified.ok) return { ok: false, error: CAPTCHA_FAILED }

  const supabase = await createClient()
  const { data, error: rpcError } = await supabase.rpc("self_reset_password", {
    p_identifier: rawIdentifier,
    p_name: safeName,
    p_new_password: password,
  })
  if (rpcError) return { ok: false, error: translateAuthError(rpcError.message) }
  if (!data?.ok) {
    return { ok: false, error: data?.error ?? "重置失败，请稍后再试" }
  }

  // 服务端已清掉该账号所有会话；这里用新密码建一条自己的会话，省得再输一遍。
  // 建不起来（网络抖动等）不阻断：密码已经改好了，退回登录页即可。
  const { email } = toAuthIdentifier(rawIdentifier)
  if (!email) return { ok: true, signedIn: false }
  const { error: signInError } = await supabase.auth.signInWithPassword({
    email,
    password,
  })
  return { ok: true, signedIn: !signInError }
}
