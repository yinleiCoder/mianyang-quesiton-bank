"use client"

// Lottie 插画（2026-12-01 用户要求网站也接入动画）。
//
// 只用于装饰性位置（404/空状态/路由加载骨架），业务内容不放进动画里。
// 三个实现细节：
//   1. lottie-react 只在客户端加载（next/dynamic + ssr:false），避免 SSR 阶段碰 window；
//   2. JSON 运行时 fetch 而不是 import：55KB 的动画不该打进 JS chunk；
//   3. 模块级 Promise 缓存：一屏多个空状态只下载/解析一次。
import dynamic from "next/dynamic"
import { useEffect, useState } from "react"
import { cn } from "cn"

// lottie-react v3 是具名导出（没有 default），动态导入后要自己取 Lottie。
const Lottie = dynamic(
  () => import("lottie-react").then((mod) => mod.Lottie),
  { ssr: false }
)

const animationCache = new Map()

function loadAnimation(src) {
  if (!animationCache.has(src)) {
    const promise = fetch(src)
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return response.json()
      })
      .catch((error) => {
        // 失败不入缓存，下次挂载可以重试
        animationCache.delete(src)
        throw error
      })
    animationCache.set(src, promise)
  }
  return animationCache.get(src)
}

export function LottieIllustration({
  src,
  className = "size-28",
  loop = true,
  autoplay = true,
  label,
}) {
  const [animationData, setAnimationData] = useState(null)

  useEffect(() => {
    let cancelled = false
    loadAnimation(src)
      .then((data) => {
        if (!cancelled) setAnimationData(data)
      })
      .catch((error) => {
        // 装饰动画失败不该让页面报错，占位保持原尺寸即可
        console.warn("Lottie 加载失败", src, error)
      })
    return () => {
      cancelled = true
    }
  }, [src])

  return (
    <div
      className={cn("pointer-events-none select-none", className)}
      aria-hidden={label ? undefined : "true"}
      role={label ? "img" : undefined}
      aria-label={label}
    >
      {animationData ? (
        <Lottie
          src={animationData}
          loop={loop}
          autoplay={autoplay}
          style={{ width: "100%", height: "100%" }}
        />
      ) : (
        <div className="size-full" />
      )}
    </div>
  )
}
