"use client"

import { useRef, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { loginWithPassword } from "@/lib/actions/auth"
import { toAuthIdentifier } from "@/lib/phone"
import { TurnstileWidget } from "@/components/auth/turnstile-widget"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PasswordInput } from "@/components/ui/password-input"
import { Loader2Icon } from "lucide-react"

export function LoginForm({ next }) {
  const router = useRouter()
  // 一个输入框收两种标识：学生用手机号，教师/管理员用邮箱。
  // 分流规则在 lib/phone.js 的 toAuthIdentifier —— 含 @ 走邮箱，否则走手机号。
  const [identifier, setIdentifier] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState(null)
  const [pending, startTransition] = useTransition()
  // Turnstile：拿到 token 才能提交；控件加载失败/超时则放行（可用性优先，见 lib/turnstile.js）
  const configured = Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY)
  const [widgetStatus, setWidgetStatus] = useState(configured ? "loading" : "disabled")
  const [captchaToken, setCaptchaToken] = useState("")
  const widgetRef = useRef(null)
  const captchaSatisfied =
    widgetStatus === "disabled" ||
    widgetStatus === "error" ||
    (widgetStatus === "ready" && Boolean(captchaToken))

  function handleSubmit(e) {
    e.preventDefault()
    setError(null)

    const { email } = toAuthIdentifier(identifier)
    // 走到这里说明既不像邮箱、也不是合法手机号。**不能**把它原样丢给
    // signInWithPassword —— Supabase 会把 "1380013" 当成邮箱去查，报回
    // "Invalid login credentials"，用户看到「密码不对」却根本没意识到是号码打错了。
    if (!email) {
      setError("请输入正确的手机号或邮箱")
      return
    }

    startTransition(async () => {
      try {
        // 服务端先校验 Turnstile，通过后才调 Supabase 并写会话 cookie（见 lib/actions/auth.js）
        const result = await loginWithPassword({ identifier, password, captchaToken })
        if (!result.ok) {
          setError(result.error)
          return
        }
        router.push(next)
        router.refresh()
      } catch {
        setError("登录失败，请稍后再试")
      } finally {
        // token 单次使用：无论成败都换新的
        widgetRef.current?.reset()
        setCaptchaToken("")
      }
    })
  }

  return (
    <form onSubmit={handleSubmit} className="grid gap-4">
      <div className="grid gap-2">
        <Label htmlFor="login-identifier">手机号 / 邮箱</Label>
        <Input
          id="login-identifier"
          // 用 text 而不是 email：email 类型会让移动端弹带 @ 的键盘，
          // 而学生大多数时候要输的是纯数字
          type="text"
          required
          autoComplete="username"
          placeholder="学生填手机号，教师填邮箱"
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
        />
      </div>
      <div className="grid gap-2">
        <div className="flex items-center justify-between">
          <Label htmlFor="login-password">密码</Label>
        </div>
        <PasswordInput
          id="login-password"
          required
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>
      <TurnstileWidget
        ref={widgetRef}
        action="login"
        onToken={setCaptchaToken}
        onStatus={setWidgetStatus}
      />
      {error && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {error}
        </p>
      )}
      <Button type="submit" disabled={pending || !captchaSatisfied} className="w-full">
        {pending && <Loader2Icon className="animate-spin" />}
        登录
      </Button>
      <div className="text-center text-sm text-muted-foreground">
        还没有账号？{" "}
        <Link href="/register" className="font-medium text-primary underline-offset-4 hover:underline">
          注册账号
        </Link>
      </div>
      {/* 人工通道仍然留着（姓名记错、手机号换了的同学只能走这条），
          但绝大多数情况可以自助：凭手机号/邮箱 + 注册姓名自己设新密码。 */}
      <p className="text-center text-xs text-muted-foreground">
        忘记密码？{" "}
        <Link href="/reset-password" className="font-medium text-primary underline-offset-4 hover:underline">
          用手机号/邮箱和姓名重置
        </Link>
        ；姓名也记不清或号码已换，联系你所在学校的管理员或任课教师。
      </p>
    </form>
  )
}
