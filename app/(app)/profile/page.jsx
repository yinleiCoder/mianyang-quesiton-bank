// 个人资料：头像（OSS avatars/…）、姓名、邮箱（经 Supabase Auth 更换）、绑定学校、角色（只读）。
// 写路径全部收口：update_own_profile RPC（姓名/学校/头像）与 auth.updateUser（邮箱）；
// 邮箱变更由 0019 触发器镜像到 profiles.email。
//
// 2026-12-11（第 17、22 项）：
//   · 增加只读「身份与归属」卡：所属学校/市、任教专业、具体任命科目；
//   · 修改密码移到 /settings（账号设置），本页不再渲染 PasswordCard。
import Link from "next/link"
import { requireUser } from "@/lib/auth"
import { createClient } from "@/lib/supabase/server"
import { ownRoleLabels } from "@/lib/roles"
import { loadCities, loadSchools, loadSubjectNodes } from "@/lib/reference-data"
import { nodePathOf } from "@/lib/subject-nodes"
import { ProfileEditor } from "@/components/profile/profile-editor"
import { PageHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"

export const metadata = { title: "个人资料" }

const ROLE_LABEL = { group_leader: "教研组长", city_expert: "市级专家" }

export default async function ProfilePage() {
  const ctx = await requireUser()
  const profile = ctx.profile
  const supabase = await createClient()

  // 审批任命、学校/市、科目树、班级并行取；资料页不再自己发 PasswordCard
  const [schoolsRes, assignmentsRes, profileRes, allSchools, cities, nodes] =
    await Promise.all([
      supabase.from("schools").select("id, name").eq("is_active", true).order("name"),
      supabase
        .from("approver_assignments")
        .select("role, school_id, node_id")
        .eq("user_id", ctx.user.id)
        .eq("is_active", true),
      supabase
        .from("profiles")
        .select("major_node_id, major_category, major, class_id")
        .eq("user_id", ctx.user.id)
        .maybeSingle(),
      loadSchools().catch(() => []),
      loadCities(supabase).catch(() => []),
      loadSubjectNodes().catch(() => []),
    ])
  const { data: schools, error } = schoolsRes
  if (error) throw error

  const extra = profileRes.data ?? {}
  const assignments = assignmentsRes.data ?? []
  const approverRoles = [...new Set(assignments.map((a) => a.role))]

  const school = (allSchools ?? []).find((s) => s.id === profile?.school_id)
  const cityName = (cities ?? []).find((c) => c.id === school?.city_id)?.name ?? ""
  const schoolNameById = new Map((allSchools ?? []).map((s) => [s.id, s.name]))

  const majorPath =
    nodePathOf(nodes, extra.major_node_id) ||
    [extra.major_category, extra.major].filter(Boolean).join(" / ")

  let className = ""
  if (extra.class_id) {
    const { data: cls } = await supabase
      .from("classes")
      .select("id, name")
      .eq("id", extra.class_id)
      .maybeSingle()
    className = cls?.name ?? ""
  }

  const assignmentRows = assignments.map((a) => ({
    key: `${a.role}-${a.node_id}-${a.school_id ?? ""}`,
    label: ROLE_LABEL[a.role] ?? a.role,
    nodePath: nodePathOf(nodes, a.node_id) || "（未命名节点）",
    where:
      a.role === "group_leader"
        ? schoolNameById.get(a.school_id) ?? "本校"
        : cityName || "全市",
  }))

  return (
    <div className="space-y-4">
      <PageHeader
        title="个人资料"
        description="维护你的姓名、头像与学校归属；这些信息将展示给同系统审核人与管理员。"
      />

      {/* 只读的身份与归属：这些值由系统/管理员维护，所以放在编辑区之外展示 */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">身份与归属</CardTitle>
          <CardDescription>
            任教专业与教研组长/市级专家任命由管理台维护；修改密码请到{" "}
            <Link href="/settings" className="text-primary underline-offset-2 hover:underline">
              「账号设置」
            </Link>
            。
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <p className="text-xs text-muted-foreground">所属学校</p>
            <p className="mt-0.5">
              {school?.name ?? (profile?.school_id ? "（学校已删除）" : "未绑定学校")}
              {cityName ? <span className="text-muted-foreground"> · {cityName}</span> : null}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">任教专业</p>
            <p className="mt-0.5">{majorPath || "未设置（联系学校管理员）"}</p>
          </div>
          {className && (
            <div>
              <p className="text-xs text-muted-foreground">班级</p>
              <p className="mt-0.5">{className}</p>
            </div>
          )}
          <div className="sm:col-span-2">
            <p className="text-xs text-muted-foreground">身份与任命</p>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {ownRoleLabels({ ...ctx, approverRoles }).map((label) => (
                <Badge key={label} variant="secondary" className="font-normal">
                  {label}
                </Badge>
              ))}
            </div>
            {assignmentRows.length > 0 && (
              <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                {assignmentRows.map((a) => (
                  <li key={a.key}>
                    {a.label} · {a.nodePath}（{a.where}）
                  </li>
                ))}
              </ul>
            )}
          </div>
        </CardContent>
      </Card>

      <ProfileEditor
        userId={ctx.user.id}
        email={ctx.user.email}
        // 手机号从 profiles 来（auth.users.phone 在"合成邮箱"方案下恒为 NULL）。
        phone={profile?.phone ?? null}
        roles={ownRoleLabels({ ...ctx, approverRoles })}
        initial={{
          name: profile?.name ?? "",
          schoolId: profile?.school_id ?? null,
          avatarKey: profile?.avatar_url ?? null,
        }}
        schools={schools ?? []}
      />
    </div>
  )
}
