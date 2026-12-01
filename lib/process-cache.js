// 进程内 TTL：给「全站同一份、变化极慢」的数据用（平台规模、题库总数、市区字典）。
//
// 为什么不用 unstable_cache：它跑在**没有请求上下文**的缓存作用域里，
// 而 createClient() 要读 cookie，会直接抛；这些 loaders 又必须带登录态。
// 也不能按用户缓存——调用点必须保证这份数据与调用者身份无关。
//
// 缓存的是 Promise：同一时刻的并发调用会共享同一次查询（不会各自打一遍）。
// 失败不占坑，下一次照常重试。
const stores = new Map()

export function processTtl(key, ttlMs, loader) {
  const now = Date.now()
  const hit = stores.get(key)
  if (hit && now - hit.at < ttlMs) return hit.promise

  const promise = Promise.resolve().then(loader)
  stores.set(key, { at: now, promise })
  promise.catch(() => {
    if (stores.get(key)?.promise === promise) stores.delete(key)
  })
  return promise
}
