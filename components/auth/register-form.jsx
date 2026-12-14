"use client"

import { useRef, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { registerWithPassword } from "@/lib/actions/auth"
import { toAuthIdentifier, normalizePhone, formatPhone } from "@/lib/phone"
import { TurnstileWidget } from "@/components/auth/turnstile-widget"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PasswordInput } from "@/components/ui/password-input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Loader2Icon, CircleCheckIcon } from "lucide-react"

export function RegisterForm({ schools, classes = [] }) {
  const router = useRouter()
  const [name, setName] = useState("")
  const [schoolId, setSchoolId] = useState("")
  const [identity, setIdentity] = useState("student")
  const [classId, setClassId] = useState("")
  // 账号标识：学生填手机号，教师手机号或邮箱都行。换算规则见 lib/phone.js
  const [identifier, setIdentifier] = useState("")
  const [password, setPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [error, setError] = useState(null)
  const [pending, startTransition] = useTransition()
  const [done, setDone] = useState(false) // 已提交，等待跳转
  const [doneLabel, setDoneLabel] = useState("") // 提交后回显的账号（手机号或邮箱）
  // Turnstile：拿到 token 才能提交；控件加载失败/超时则放行（可用性优先，见 lib/turnstile.js）
  const configured = Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY)
  const [widgetStatus, setWidgetStatus] = useState(configured ? "loading" : "disabled")
  const [captchaToken, setCaptchaToken] = useState("")
  const widgetRef = useRef(null)
  const captchaSatisfied =
    widgetStatus === "disabled" ||
    widgetStatus === "error" ||
    (widgetStatus === "ready" && Boolean(captchaToken))

  // 班级按所选学校筛。学生端**只选班级**：专业大类与专业由班级带出（服务端 handle_new_user），
  // 不再让学生手输 —— 线上曾经出现过同一个班被写成八种名字的情况，就是这么来的。
  const schoolClasses = classes.filter((c) => c.school_id === schoolId)

  function pickSchool(id) {
    setSchoolId(id)
    // 换学校必须清掉已选班级：旧班级可能不属于新学校，留着会被服务端静默丢弃，
    // 但界面上会显示成一个"选中了却无效"的值
    setClassId("")
  }

  function handleSubmit(e) {
    e.preventDefault()
    setError(null)
    if (password !== confirm) {
      setError("两次输入的密码不一致")
      return
    }

    // 学生必须用手机号：他们大多没有邮箱、也记不住邮箱，用邮箱注册等于给自己埋一个
    // 「找不回账号」的坑（何况现在是免短信、连密码都只能找管理员重置）。
    // 教师两头都行 —— 不少老师的邮箱是学校统一发的，强制改手机号反而添乱。
    const { email, phone } = toAuthIdentifier(identifier)
    if (!email || (identity === "student" && !phone)) {
      setError(
        identity === "student" ? "学生请填写 11 位手机号作为账号" : "请填写正确的手机号或邮箱"
      )
      return
    }

    startTransition(async () => {
      try {
        // 服务端先校验 Turnstile，再做 signUp 并写会话 cookie（见 lib/actions/auth.js）
        const result = await registerWithPassword({
          name,
          identity,
          schoolId,
          classId,
          identifier,
          password,
          captchaToken,
        })
        if (!result.ok) {
          setError(result.error)
          return
        }
        // 已关闭邮箱验证时直接带会话返回；否则提示查收邮件
        if (!result.needsConfirm) {
          router.push("/dashboard")
          router.refresh()
          return
        }
        setDoneLabel(phone ? formatPhone(phone) : email)
        setDone(true)
      } catch {
        setError("注册失败，请稍后再试")
      } finally {
        // token 单次使用：无论成败都换新的
        widgetRef.current?.reset()
        setCaptchaToken("")
      }
    })
  }

  if (done) {
    return (
      <div className="flex flex-col items-center gap-4 py-6 text-center">
        <div className="flex size-12 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600">
          <CircleCheckIcon className="size-6" />
        </div>
        <div className="space-y-1">
          <p className="font-medium">注册申请已提交</p>
          <p className="text-sm text-muted-foreground">
            已用 <span className="font-medium">{doneLabel}</span> 提交。
            请按提示完成验证后即可登录。
          </p>
        </div>
        <Button variant="outline" nativeButton={false} render={<Link href="/login" />}>
          返回登录
        </Button>
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="grid gap-4">
      <div className="grid gap-2">
        <Label htmlFor="reg-name">真实姓名</Label>
        <Input
          id="reg-name"
          required
          maxLength={50}
          placeholder="用于题目署名与审批展示"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="reg-identity">身份</Label>
        <Select value={identity} onValueChange={setIdentity}>
          <SelectTrigger id="reg-identity">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="student">学生</SelectItem>
            <SelectItem value="teacher">教师</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          {identity === "teacher"
            ? "教师身份需学校管理员审核，审核期间可正常刷题；审核通过后可出题、参与审批。"
            : "学生身份仅可刷题练习（网页端可浏览题库，移动端刷题）。"}
        </p>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="reg-school">所属学校</Label>
        {/* 空值必须是 null 不能是 undefined：undefined 会被当成「非受控」，选完学校
            切成受控时 React 会报警告（Base UI 的 placeholder 判定也认 null） */}
        <Select value={schoolId || null} onValueChange={pickSchool}>
          <SelectTrigger id="reg-school" className="text-muted-foreground">
            <SelectValue placeholder="选择你所在的学校（可暂不选择）" />
          </SelectTrigger>
          <SelectContent>
            {schools.length === 0 && (
              <div className="px-2 py-3 text-center text-sm text-muted-foreground">
                暂无学校名单，请先联系系统管理员
              </div>
            )}
            {schools.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          所属学校。若学校尚未上线，可先不选择，随后由管理员在用户管理中绑定。
        </p>
      </div>
      {/* 班级只对学生出现：教师的「任教专业」由学校管理员在用户与任命里设置 */}
      {identity === "student" && (
        <div className="grid gap-2">
          <Label htmlFor="reg-class">班级</Label>
          <Select
            value={classId || null}
            onValueChange={setClassId}
            disabled={!schoolId || schoolClasses.length === 0}
          >
            <SelectTrigger id="reg-class" className="text-muted-foreground">
              <SelectValue
                placeholder={
                  !schoolId
                    ? "请先选择学校"
                    : schoolClasses.length === 0
                      ? "该校暂无可选班级"
                      : "选择你的班级（可暂不选择）"
                }
              />
            </SelectTrigger>
            <SelectContent>
              {schoolClasses.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            {!schoolId
              ? "先选择学校后即可选择班级。"
              : schoolClasses.length === 0
                ? "该校还没有建立班级，可先跳过，注册后由学校管理员分配。"
                : "选择班级后，你的专业大类与专业会由班级自动带出，无需手填。"}
          </p>
        </div>
      )}
      <div className="grid gap-2">
        <Label htmlFor="reg-identifier">
          {identity === "student" ? "手机号（登录账号）" : "手机号 / 邮箱（登录账号）"}
        </Label>
        <Input
          id="reg-identifier"
          // 用 text 而非 email：email 类型会让移动端弹带 @ 的键盘，
          // 而学生要输的是纯数字。inputMode 负责把数字键盘调出来。
          type="text"
          inputMode={identity === "student" ? "numeric" : "text"}
          required
          autoComplete="username"
          placeholder={identity === "student" ? "11 位手机号" : "手机号，或 name@example.com"}
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          {identity === "student"
            ? "手机号就是你的登录账号，请填常用号码。忘记密码可用手机号加姓名自助重置。"
            : "教师可填手机号或邮箱，两种都能登录。"}
        </p>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="reg-password">密码</Label>
        <PasswordInput
          id="reg-password"
          required
          minLength={6}
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <p className="text-xs text-muted-foreground">至少 6 位</p>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="reg-confirm">确认密码</Label>
        <PasswordInput
          id="reg-confirm"
          required
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
      </div>
      <TurnstileWidget
        ref={widgetRef}
        action="register"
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
        {pending && <Loader2Icon className="size-4 animate-spin" />}
        注册
      </Button>
      <div className="text-center text-sm text-muted-foreground">
        已有账号？{" "}
        <Link href="/login" className="font-medium text-primary underline-offset-4 hover:underline">
          直接登录
        </Link>
      </div>
    </form>
  )
}
