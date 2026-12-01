// 熊猫情绪插画（服务端可用的 <img>）。
//
// 资源来自 mianyang_quiz/assets/svgs，网站侧按 ASCII 名放在 public/panda/，
// 名称映射见 lib/panda-illustrations.js。装饰用途，alt 默认为空；
// 需要无障碍说明时由调用方传 alt。
import { pandaSrc } from "@/lib/panda-illustrations"
import { cn } from "cn"

export function PandaIllustration({ name = "happy", className = "size-28", alt = "" }) {
  return (
    <img
      src={pandaSrc(name)}
      alt={alt}
      loading="lazy"
      decoding="async"
      draggable={false}
      className={cn("select-none object-contain", className)}
    />
  )
}
