"use client"

import Script from "next/script"
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react"

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
const LOAD_TIMEOUT_MS = 10_000
const POLL_INTERVAL_MS = 250

// Turnstile 小部件（显式渲染）。口径见 lib/turnstile.js 顶部：
//   · 加载成功 → 出 token 才允许提交；
//   · 加载失败 / 超时 → 上报 error，表单放行（用户选择可用性优先）；
//   · sitekey 未配置 → 不渲染，功能关闭。
//
// 必须用 forwardRef：token 单次使用，表单每次提交完都要 reset 再取新 token。
export const TurnstileWidget = forwardRef(function TurnstileWidget(
  { action, onToken, onStatus },
  ref
) {
  const sitekey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY
  const containerRef = useRef(null)
  const widgetIdRef = useRef(null)
  const statusRef = useRef("loading")
  const timeoutRef = useRef(null)
  const pollRef = useRef(null)

  function emitStatus(next) {
    if (statusRef.current === next) return
    statusRef.current = next
    onStatus?.(next)
  }

  function clearTimers() {
    if (pollRef.current) {
      clearInterval(pollRef.current)
      pollRef.current = null
    }
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current)
      timeoutRef.current = null
    }
  }

  // 从发起渲染到拿到 token 之间一直挂着超时：控件渲染成功但回调不来（脚本半残）时，
  // 10 秒后也要放开提交，否则按钮永远灰着。
  function armTimeout() {
    if (timeoutRef.current) clearTimeout(timeoutRef.current)
    timeoutRef.current = setTimeout(() => {
      if (statusRef.current === "loading") emitStatus("error")
      timeoutRef.current = null
    }, LOAD_TIMEOUT_MS)
  }

  function renderWidget() {
    if (!sitekey) return false
    if (!containerRef.current || widgetIdRef.current !== null) return true
    if (typeof window === "undefined" || !window.turnstile) return false
    try {
      widgetIdRef.current = window.turnstile.render(containerRef.current, {
        sitekey,
        action,
        language: "zh-cn",
        theme: "auto",
        size: "flexible",
        // managed 模式大多数用户无感；需要交互时才显示控件
        appearance: "interaction-only",
        retry: "never",
        "refresh-expired": "auto",
        callback: (token) => {
          clearTimers()
          emitStatus("ready")
          onToken?.(token)
        },
        "error-callback": () => {
          clearTimers()
          onToken?.("")
          emitStatus("error")
        },
        "expired-callback": () => onToken?.(""),
        "timeout-callback": () => {
          clearTimers()
          onToken?.("")
          emitStatus("error")
        },
      })
      return true
    } catch {
      emitStatus("error")
      return false
    }
  }

  useImperativeHandle(ref, () => ({
    reset() {
      onToken?.("")
      emitStatus("loading")
      armTimeout()
      if (widgetIdRef.current !== null && window.turnstile) {
        try {
          window.turnstile.reset(widgetIdRef.current)
        } catch {
          // 控件已被移除（页面切换中），忽略
        }
      }
    },
  }))

  useEffect(() => {
    if (!sitekey) {
      emitStatus("disabled")
      return
    }

    armTimeout()

    if (!renderWidget()) {
      // 脚本还在加载：轮询等 window.turnstile 出现；超时由 armTimeout 兜底。
      pollRef.current = setInterval(() => {
        if (renderWidget() && pollRef.current) {
          clearInterval(pollRef.current)
          pollRef.current = null
        }
      }, POLL_INTERVAL_MS)
    }

    return () => {
      clearTimers()
      if (widgetIdRef.current !== null && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current)
        } catch {
          // 容器可能已随组件卸载
        }
        widgetIdRef.current = null
      }
    }
    // sitekey 是构建期常量；回调由父组件用稳定的 setState 传入
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sitekey])

  if (!sitekey) return null

  return (
    <>
      <Script
        id="cf-turnstile-api"
        src={SCRIPT_SRC}
        strategy="afterInteractive"
        onReady={() => {
          if (renderWidget() && pollRef.current) {
            clearInterval(pollRef.current)
            pollRef.current = null
          }
        }}
        onError={() => emitStatus("error")}
      />
      <div ref={containerRef} />
    </>
  )
})
