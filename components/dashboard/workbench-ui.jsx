// 教师工作台的纯展示件：待办卡、待办网格、班级行。
// 不 import 任何服务端模块；数据由 app/(app)/dashboard/_workbench.jsx 取好传入。
import Link from "next/link"
import { accuracyPercent } from "@/lib/students"
import { fmtDateTime24 } from "@/lib/format"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  ChevronRightIcon,
  UsersRoundIcon,
} from "lucide-react"

const TONES = {
  amber: "bg-amber-100 text-amber-700",
  rose: "bg-rose-100 text-rose-700",
  sky: "bg-sky-100 text-sky-700",
  emerald: "bg-emerald-100 text-emerald-700",
  violet: "bg-violet-100 text-violet-700",
}

export function TodoCard({ item }) {
  const Icon = item.icon
  return (
    <Link
      href={item.href}
      className="group flex items-start gap-3 rounded-xl border p-4 transition-colors hover:border-primary/50 hover:bg-accent/30"
    >
      <span className={`shrink-0 rounded-lg p-2 ${TONES[item.tone] ?? TONES.sky}`}>
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <b className="text-2xl font-semibold tabular-nums">{item.count}</b>
          <span className="text-sm font-medium">{item.label}</span>
        </span>
        {item.detail && (
          <span className="mt-0.5 block truncate text-xs text-muted-foreground">{item.detail}</span>
        )}
      </span>
      <ChevronRightIcon className="mt-1 size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" />
    </Link>
  )
}

export function TodoGrid({ items = [], allZero = false, hasUnknown = false }) {
  if (items.length > 0) {
    return (
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">待办</CardTitle>
          <CardDescription>
            按“会卡住别人”的顺序排列；处理完这些，今天就没有欠账了。
            {hasUnknown && <span className="ml-1 text-amber-700">部分数据暂不可用。</span>}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-2 sm:grid-cols-2">
          {items.map((item) => (
            <TodoCard key={item.key} item={item} />
          ))}
        </CardContent>
      </Card>
    )
  }

  if (hasUnknown) {
    return (
      <Card>
        <CardContent className="flex items-center gap-3 py-6 text-sm text-muted-foreground">
          <AlertTriangleIcon className="size-5 shrink-0 text-amber-600" />
          部分待办数据暂不可用，刷新页面或稍后再看；这不代表已经清零。
        </CardContent>
      </Card>
    )
  }

  if (!allZero) return null

  return (
    <Card>
      <CardContent className="flex flex-col items-start gap-3 py-6">
        <p className="flex items-center gap-2 text-sm font-medium">
          <CheckCircle2Icon className="size-5 text-emerald-600" />
          待处理事项已清零
        </p>
        <p className="text-sm text-muted-foreground">
          可以去题库看看，或从组卷库出一份新卷。
        </p>
        <div className="flex flex-wrap gap-2">
          <Link href="/bank" className="text-sm text-primary hover:underline">
            去题库浏览 →
          </Link>
          <Link href="/papers/new" className="text-sm text-primary hover:underline">
            去组卷 →
          </Link>
        </div>
      </CardContent>
    </Card>
  )
}

export function ClassRow({ cls }) {
  const accuracy = accuracyPercent({
    correct_count: cls.correct_count,
    graded_count: cls.graded_count,
  })
  return (
    <Link
      href={`/classes/${cls.class_id}`}
      className="flex items-center gap-3 rounded-lg border px-3 py-2 transition-colors hover:border-primary/50 hover:bg-accent/30"
    >
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="truncate text-sm font-medium">{cls.class_name || "未命名班级"}</span>
          {cls.is_active === false && (
            <Badge variant="outline" className="px-1.5 py-0 text-xs text-muted-foreground">
              已停用
            </Badge>
          )}
        </span>
        <span className="mt-0.5 block text-xs text-muted-foreground">
          {Number(cls.student_count) || 0} 人 · 正确率 {accuracy ?? "—"}
          {cls.last_practiced_at ? ` · 最近练习 ${fmtDateTime24(cls.last_practiced_at)}` : " · 从未练习"}
        </span>
      </span>
      <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  )
}

export function MyClassesCard({ classes = [], isSchoolAdmin = false }) {
  if (!classes || classes.length === 0) {
    if (isSchoolAdmin) return null
    return (
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">我的班级</CardTitle>
        </CardHeader>
        <CardContent className="flex items-start gap-2 py-4 text-sm text-muted-foreground">
          <UsersRoundIcon className="mt-0.5 size-4 shrink-0" />
          还没有可查看的班级：请学校管理员在「管理台 → 班级管理」建班，并在「本校用户与任命」里为你设置任教专业。
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">{isSchoolAdmin ? "本校班级" : "我的班级"}</CardTitle>
          <Link
            href={isSchoolAdmin ? "/admin/classes" : "/students"}
            className="text-xs text-muted-foreground underline-offset-2 hover:underline"
          >
            查看全部
          </Link>
        </div>
        <CardDescription>点班级名进学情看板：哪里弱、谁掉队了。</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-2 lg:grid-cols-2">
        {classes.slice(0, 6).map((cls) => (
          <ClassRow key={cls.class_id} cls={cls} />
        ))}
      </CardContent>
    </Card>
  )
}
