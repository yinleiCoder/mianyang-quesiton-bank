// 统一收件箱的「分给我的待办」计数。
//
// 侧栏角标（app/(app)/layout.jsx）与工作台「我的进行中」（dashboard/_data.js）
// 原本各查一遍同一条 approval_inbox。用 React cache() 按请求去重：
// 同一请求内两边都调用也只打一次——传 supabase 对象会因每次实例不同而去重失效，
// 所以这里自己建 client，只按「当前登录人」隐式去重。
//
// 只查 count、不取行：走 idx_approvals_inbox 那条部分索引，比拉一遍列表便宜得多。
// 本书只在服务端组件链里被引用，不要被客户端组件 import。
import { cache } from "react"
import { getAuthContext } from "@/lib/auth"
import { createClient } from "@/lib/supabase/server"

export const getMyWaitingCount = cache(async () => {
  const ctx = await getAuthContext()
  const uid = ctx.user?.id
  if (!uid) return 0
  const { count, error } = await (await createClient())
    .from("approval_inbox")
    .select("id", { count: "exact", head: true })
    .eq("state", "waiting")
    .contains("assigned_user_ids", [uid])
  if (error) throw error
  return count ?? 0
})
