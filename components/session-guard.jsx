"use client"

// 网页端的登录会话守卫（2026-12-03，配套 0159 的登录设备管理）。
//
// 为什么需要：在手机上「删除该设备」只删了 auth.sessions 行。网页端持有的
// access token 仍能通过本地验签（proxy.js 用 getClaims 不联网），所以最长 1 小时
// 都像没事一样；用户看到的是"踢了没反应"。
//
// 做法与 Flutter 的 SessionDeviceGuard 同一口径：可见时每 60 秒调一次
// register_user_device（顺带把网页会话登记进设备列表），返回 false 就登出。
// 失败/迁移未执行一律静默——设备管理是辅助能力，不该影响正常使用。
//
// 只在受保护的 (app) 布局里挂载；登录页不会轮询。

import { useEffect, useRef } from "react"
import { createClient } from "@/lib/supabase/client"
import { signOut } from "@/lib/actions/auth"

const HEARTBEAT_MS = 60_000
// 0159 没执行时 PostgREST 的两种报错：函数不存在 / schema cache 没刷新
const MISSING_RPC = new Set(["PGRST202", "42883"])

export function SessionGuard() {
  const busyRef = useRef(false)

  useEffect(() => {
    const supabase = createClient()
    let stopped = false
    let timer = null

    const beat = async () => {
      if (stopped || busyRef.current) return
      if (document.visibilityState !== "visible") return
      busyRef.current = true
      try {
        // 先确保浏览器端已从 cookie 恢复会话；否则首个心跳可能没带 Authorization
        const {
          data: { session },
        } = await supabase.auth.getSession()
        if (stopped || !session) return
        const { data, error } = await supabase.rpc("register_user_device", {
          p_device_name: "网页端",
          p_platform:
            navigator.userAgentData?.platform || navigator.platform || "Web",
          p_app_version: "web",
        })
        if (error) {
          // 迁移未执行：停掉轮询，别每分钟刷一次 404
          if (MISSING_RPC.has(error.code)) stopped = true
          return
        }
        if (data !== false) return
        // 会话已被其他设备删除：停表并登出（Server Action 会重定向到 /login）
        stopped = true
        if (timer) clearInterval(timer)
        try {
          await signOut()
        } catch {
          // redirect 在部分环境会以异常形式返回；兜底硬跳
          window.location.replace("/login")
        }
      } catch {
        // 断网等瞬时错误：下个心跳再试
      } finally {
        busyRef.current = false
      }
    }

    const onVisible = () => {
      if (document.visibilityState === "visible") beat()
    }

    beat()
    timer = setInterval(beat, HEARTBEAT_MS)
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      stopped = true
      if (timer) clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [])

  return null
}
