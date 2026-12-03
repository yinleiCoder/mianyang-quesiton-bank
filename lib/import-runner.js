"use client"

// 本标签页内的「跑批单例」：AI 解析循环活在这里，而不是 React 组件里。
//
// 为什么需要：ImportRun 是页面组件，用户站内切到别的页面时它会卸载；卸载时的
// 清理函数以前会置 stopRef + 停保活音频，于是"切个页面就停了"。2026-12-03 起
// 把运行状态放到模块级单例：
//   · 组件卸载只**取消订阅**，循环继续跑（浏览器标签仍在，File 引用由循环闭包持有）；
//   · 回到任务页时从 getRunner(jobId) 恢复界面，并定时向数据库拉一次进度；
//   · 只有显式「暂停」或循环自然结束才停止循环、停保活、释放运行锁。
//
// ⚠ 两个已经踩过的坑，改这个文件前先读完：
//
//   1. **状态必须挂在 window 上**，不能只放模块顶层变量：Turbopack 会把同一个模块
//      编进不同的 chunk（布局里的 ImportRunIndicator 与页面里的 ImportRun 各一份），
//      模块级变量会变成两份互不相通的副本——实测：循环在跑，指示器却永远是空的。
//      window 上的 key 是跨 chunk 唯一的。
//
//   2. **必须通过 useSyncExternalStore 返回快照**，组件不要在自己的 render 里调
//      listRunners()/getRunner()：React Compiler 会把这种"无依赖调用"缓存住，
//      通知来了重渲染也还是旧值（实测指示器不出现）。所以 store 每次 notify 重建一份
//      不可变快照，组件只消费 getRunnerSnapshot() 的返回值。
//
// 它只管**本标签页**。关浏览器/刷新仍然会停——真正的断点在数据库里
// （import_job_pages），回来点「继续解析」即可。跨标签页/跨设备仍由数据库租约
// 与 0160 的 PT409 兜底。

const STORE_KEY = "__mianyangImportRunnerStore"
const EMPTY_SNAPSHOT = Object.freeze({ version: 0, runners: [] })

function createStore() {
  return {
    runners: new Map(),
    listeners: new Set(),
    version: 0,
    unloadAttached: false,
    // 不可变快照：只有 notify 时重建；useSyncExternalStore 直接返回它
    snapshot: EMPTY_SNAPSHOT,
  }
}

// SSR 期间也会被调用（组件会被服务端渲染一次）；服务端没有跑批，给个临时 store 即可。
let serverStore = null
function getStore() {
  if (typeof window === "undefined") {
    if (!serverStore) serverStore = createStore()
    return serverStore
  }
  if (!window[STORE_KEY]) window[STORE_KEY] = createStore()
  return window[STORE_KEY]
}

export function subscribeRunner(fn) {
  const store = getStore()
  store.listeners.add(fn)
  return () => store.listeners.delete(fn)
}

// 快照对象只在 notify 时换新；同一份快照重复返回是 useSyncExternalStore 的要求。
// 兼容热更新留下的旧 store（可能没有 snapshot 字段）。
export function getRunnerSnapshot() {
  const store = getStore()
  if (!store.snapshot) {
    store.snapshot = { version: store.version, runners: [...store.runners.values()] }
  }
  return store.snapshot
}

export function getServerRunnerSnapshot() {
  return EMPTY_SNAPSHOT
}

// 非 render 场合用（事件处理、effect、跑批循环内部）
export function getRunner(jobId) {
  return getStore().runners.get(jobId) ?? null
}

export function listRunners() {
  return [...getStore().runners.values()]
}

function notify() {
  const store = getStore()
  store.version += 1
  store.snapshot = { version: store.version, runners: [...store.runners.values()] }
  for (const fn of store.listeners) {
    try {
      fn()
    } catch {
      // 订阅者自己的异常不该影响跑批
    }
  }
}

// 运行期间刷新/关窗给一次浏览器确认（在途那一批会白花钱）。
// 以前它挂在解析页的组件里，切页就失效；现在跟着单例走——任何页面都会提示。
function onBeforeUnload(e) {
  e.preventDefault()
  e.returnValue = ""
}
function ensureUnloadGuard() {
  const store = getStore()
  if (typeof window === "undefined" || store.unloadAttached) return
  window.addEventListener("beforeunload", onBeforeUnload)
  store.unloadAttached = true
}
function releaseUnloadGuard() {
  const store = getStore()
  if (typeof window === "undefined" || !store.unloadAttached) return
  window.removeEventListener("beforeunload", onBeforeUnload)
  store.unloadAttached = false
}

export function registerRunner(runner) {
  const store = getStore()
  store.runners.set(runner.jobId, runner)
  ensureUnloadGuard()
  notify()
  return runner
}

export function unregisterRunner(runner) {
  const store = getStore()
  if (!runner || store.runners.get(runner.jobId) !== runner) return
  store.runners.delete(runner.jobId)
  if (store.runners.size === 0) releaseUnloadGuard()
  notify()
}

export function updateRunner(runner, patch) {
  const store = getStore()
  if (!runner || store.runners.get(runner.jobId) !== runner) return
  Object.assign(runner, patch)
  notify()
}
