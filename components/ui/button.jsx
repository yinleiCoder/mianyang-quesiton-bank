"use client"

// 所有按钮的公共入口。除了样式，这里还兜一层**单飞**（single-flight）：
//   · onClick 返回 Promise（异步保存/提交/发送）→ 完成前禁用，挡住连点；
//   · type="submit" 且没有异步返回值 → 600ms 内忽略后续点击，挡住双击提交。
//     注意这只拦「后续点击」，不能把按钮置成 disabled（会取消表单默认提交）。
// 同步的本地按钮（翻页、加减、格式化）不加延时——那是要能连点的。
// 不用全局 300ms 节流：那会把「上一页/下一页」这类正常连点一起吃掉。
import { useCallback, useEffect, useRef, useState } from "react"
import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva } from "class-variance-authority";
import { cn } from "cn"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/80",
        outline:
          "border-border bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
        ghost:
          "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default:
          "h-8 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        xs: "h-6 gap-1 rounded-[min(var(--radius-md),10px)] px-2 text-xs in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-9 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        icon: "size-8",
        "icon-xs":
          "size-6 rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-lg [&_svg:not([class*='size-'])]:size-3",
        "icon-sm":
          "size-7 rounded-[min(var(--radius-md),12px)] in-data-[slot=button-group]:rounded-lg",
        "icon-lg": "size-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  onClick,
  disabled,
  type,
  ...props
}) {
  const lockedRef = useRef(false)
  const [locked, setLocked] = useState(false)
  const timerRef = useRef(null)

  useEffect(() => () => clearTimeout(timerRef.current), [])

  const release = useCallback(() => {
    lockedRef.current = false
    setLocked(false)
  }, [])

  const handleClick = useCallback(
    (event) => {
      // 用 ref 同步挡住第二下：setState 要等下一次渲染才生效
      if (lockedRef.current) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      const result = onClick?.(event)
      if (result && typeof result.then === "function") {
        lockedRef.current = true
        setLocked(true)
        // 错误由调用方自己处理；这里两个分支都只负责解锁
        Promise.resolve(result).then(release, release)
        return
      }
      // 表单提交：600ms 内挡掉后续点击。⚠ 这里**只能**用 ref 挡，
      // 绝不能同步 setLocked(true)：React 对受信任事件会在事件派发后、浏览器
      // 执行表单默认提交动作之前刷新状态，按钮一旦变成 disabled，浏览器就
      // 取消提交 —— 表现是「点登录没有任何反应」（2026-12-03 线上事故）。
      // el.click() 是非受信任事件，React 不会同步刷新，所以自动化测试测不出来。
      if (type === "submit") {
        lockedRef.current = true
        timerRef.current = setTimeout(release, 600)
      }
    },
    [onClick, release, type]
  )

  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      onClick={onClick || type === "submit" ? handleClick : undefined}
      disabled={disabled || locked}
      type={type}
      {...props}
    />
  )
}

export { Button, buttonVariants }
