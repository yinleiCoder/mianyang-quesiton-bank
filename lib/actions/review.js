// 审批收件箱的「已处理」分页（Server Action）。
//
// 为什么不在客户端直接查：assemble 要把任务行拼成展示行（版本摘要、人名、学校、节点路径），
// 与服务端首屏同一份代码；客户端复制一份迟早漂移。
"use server"

import { getAuthContext } from "@/lib/auth"
import { createClient } from "@/lib/supabase/server"
import { loadDecidedPage } from "@/lib/review-workbench"

export async function loadMoreDecided(offset) {
  const ctx = await getAuthContext()
  const uid = ctx.user?.id
  if (!uid) return { rows: [], total: 0, pageSize: 30 }
  const supabase = await createClient()
  return loadDecidedPage(supabase, uid, { offset: Number(offset) || 0, limit: 30 })
}
