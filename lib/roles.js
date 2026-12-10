// 角色 / 身份文案的唯一来源：纯数据 + 纯函数，服务端与客户端共用（无 "use server"）。
// 口径与用户管理、题库作者 chips 一致（见 lib/people.js）：
//   profiles.is_admin = 系统管理员；user_roles school_admin = 学校管理员；
//   approver_assignments is_active = 教研组长 / 市级专家；以上都没有则按 identity 落身份标签（0025 三态）。
// 注意：auth_context() 只回 is_approver 布尔值、不枚举任命角色，所以「当前用户」一侧
// 取不到组长 / 专家具体角色 —— ownRoleLabels() 就是按这个信息量写的，别在这里猜。

export const ROLE_LABELS = {
  school_admin: "学校管理员",
  group_leader: "教研组长",
  city_expert: "市级专家",
}

export const IDENTITY_LABELS = {
  teacher: "教师",
  teacher_pending: "教师（待审核）",
  student: "学生",
}

// profiles.is_admin 不是 user_roles 里的一行，文案单独放
export const ADMIN_LABEL = "系统管理员"

// 审批任命的展示顺序。一个人可能同时挂多个节点（甚至组长 + 专家），
// 顺序固定就不受查询行序影响；与 lib/people.js 的 ROLE_ORDER 同向。
const APPROVER_ROLE_ORDER = ["city_expert", "group_leader"]

// 当前登录用户的展示用标签（侧栏副标题 / 用户菜单 / 个人资料页三处共用）。
// 2026-12-10 用户口径：**所有身份都列出来**，不再"有管理角色就吞掉身份标签"，
// 例如「教师 + 市级专家」要显示成两项。
// approverRoles 是 approver_assignments 的 role（group_leader / city_expert）：
// auth_context() 只回 is_approver 布尔值（见文件头），侧栏会并行补查一次再传进来；
// 调用方不传时只是不显示这两项，其余标签口径不变。
// identity 缺省按教师兜底（历史行，与 lib/auth.js 的 identity 缺省一致）。
export function ownRoleLabels({ isAdmin, isSchoolAdmin, identity, approverRoles = [] }) {
  const labels = []
  if (isAdmin) labels.push(ADMIN_LABEL)
  if (isSchoolAdmin) labels.push(ROLE_LABELS.school_admin)
  for (const role of APPROVER_ROLE_ORDER) {
    if (approverRoles.includes(role)) labels.push(ROLE_LABELS[role])
  }
  labels.push(IDENTITY_LABELS[identity] ?? IDENTITY_LABELS.teacher)
  return labels
}
