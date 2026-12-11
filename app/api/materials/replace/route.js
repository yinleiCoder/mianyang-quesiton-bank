// 替换一份复习资料的文件（并同时更新标题/简介/科目）。
//
// 与 /api/materials/delete 同一条安全模型：**客户端只传资料 id 与新对象 key**，
// 归属判断、key 形状校验、旧 key 回传都在 replace_review_material RPC 里完成；
// 旧对象由服务端拿 OSS 密钥删除，客户端伪造不了别人的 key。
//
// 顺序：先改行、后删旧对象。最坏情况是留一个孤儿对象（用户看不见），
// 反过来会留一行指向不存在对象的坏链。
import { getRequestAuth } from "@/lib/api-auth"
import { ossRequestFromEnv } from "@/lib/oss-sign.mjs"

export async function POST(request) {
  try {
    return await replaceMaterial(request)
  } catch (err) {
    console.error("资料替换异常", err)
    return Response.json({ error: "服务端内部错误，请稍后重试" }, { status: 500 })
  }
}

async function replaceMaterial(request) {
  const { user, supabase } = await getRequestAuth(request)
  if (!user) {
    return Response.json({ error: "未登录或会话已过期" }, { status: 401 })
  }

  let body
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: "请求体不是合法 JSON" }, { status: 400 })
  }

  const id = String(body?.id ?? "")
  const objectKey = String(body?.objectKey ?? "")
  if (!id || !objectKey) {
    return Response.json({ error: "缺少资料 id 或新文件路径" }, { status: 400 })
  }

  const { data, error } = await supabase.rpc("replace_review_material", {
    p_id: id,
    p_object_key: objectKey,
    p_bucket: String(body?.bucket ?? ""),
    p_size: Number(body?.size ?? 0),
    p_mime: String(body?.mime ?? ""),
    p_title: String(body?.title ?? ""),
    p_description: body?.description ?? null,
    p_course_node_id: body?.courseNodeId || null,
  })
  if (error) {
    const message = error.message || "替换失败"
    const status = /只能编辑自己|不存在或已被删除/.test(message) ? 403 : 400
    if (status === 500) console.error("replace_review_material 失败", error)
    return Response.json({ error: message }, { status })
  }

  const oldKey = data?.object_key
  if (!oldKey || oldKey === objectKey) {
    return Response.json({ ok: true, replaced: true })
  }

  try {
    const { url, init } = ossRequestFromEnv({ method: "DELETE", key: oldKey })
    const res = await fetch(url, init)
    if (res.ok || res.status === 404) {
      return Response.json({ ok: true, replaced: true })
    }
    const detail = (await res.text().catch(() => "")).slice(0, 300)
    console.error("旧资料 OSS 删除失败", res.status, oldKey, detail)
  } catch (err) {
    console.error("旧资料 OSS 删除异常", oldKey, err)
  }

  return Response.json({ ok: true, replaced: true, cleanupFailed: true })
}
