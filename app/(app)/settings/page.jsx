// 账号设置（第 22 项）：修改密码从个人资料页挪到这里。
// AI 配置仍在 /settings/ai；本页只放账号安全。
import Link from "next/link"
import { requireUser } from "@/lib/auth"
import { PageHeader } from "@/components/page-header"
import { PasswordCard } from "@/components/profile/password-card"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"

export const metadata = { title: "账号设置" }

export default async function SettingsPage() {
  const ctx = await requireUser()

  return (
    <div className="space-y-4">
      <PageHeader
        title="账号设置"
        description="修改登录密码；AI 配置与其他设置见下方入口。"
      />
      <PasswordCard email={ctx.user.email} />
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">其他设置</CardTitle>
        </CardHeader>
        <CardContent className="text-sm">
          <Link
            href="/settings/ai"
            className="text-primary underline-offset-2 hover:underline"
          >
            AI 配置（密钥只存本机浏览器）
          </Link>
        </CardContent>
      </Card>
    </div>
  )
}
