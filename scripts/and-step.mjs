// 安卓模拟器通用操作脚本：一次执行一串动作，避免每次开进程。
//
// 用法：node scripts/and-step.mjs '[{"tap-text":"题库","wait":2500},{"shot":"题库"}]'
//
// 支持的动作：
//   {"tap-text":"文字"}      点击包含该文字的节点（可选 "exact":true 精确匹配）
//   {"tap":[x,y]}            按坐标点击
//   {"text":"abc"}           输入文本
//   {"keyevent":4}           系统按键（4=返回）
//   {"swipe":[x1,y1,x2,y2]}  滑动
//   {"wait":2000}            等待毫秒
//   {"shot":"名称"}           截图到 docs/产品效果图/android软件效果图/<名称>.jpg
//   {"dump":true}            打印当前 UI 树（文本 + 坐标）
//   {"scroll-top":3}         连续下滑回到页面顶部
import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"
import sharp from "sharp"

const ADB = process.env.ADB ?? "E:/Android/Sdk/platform-tools/adb.exe"
const OUT = "docs/产品效果图/android软件效果图"
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const adb = (...a) =>
  execFileSync(ADB, a, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim()

function dumpNodes() {
  adb("shell", "uiautomator", "dump", "/sdcard/window.xml")
  const xml = adb("exec-out", "cat", "/sdcard/window.xml")
  const nodes = []
  const re = /<node\b[^>]*>/g
  const attr = (tag, name) => {
    const m = tag.match(new RegExp(`${name}="([^"]*)"`))
    return m ? m[1] : ""
  }
  for (const tag of xml.match(re) ?? []) {
    const text = attr(tag, "text") || attr(tag, "content-desc")
    const bounds = attr(tag, "bounds")
    const clickable = attr(tag, "clickable") === "true"
    if (!text && !clickable) continue
    nodes.push({ text, bounds, clickable })
  }
  return nodes
}

function centerOf(bounds) {
  const m = bounds.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/)
  if (!m) return null
  return {
    x: Math.round((Number(m[1]) + Number(m[3])) / 2),
    y: Math.round((Number(m[2]) + Number(m[4])) / 2),
  }
}

async function tapText(text, { exact = false, wait = 1800, retry = 3 } = {}) {
  let node = null
  for (let i = 0; i < retry && !node; i++) {
    const nodes = dumpNodes()
    node = nodes.find((n) => (exact ? n.text === text : n.text.includes(text)))
    if (!node) await sleep(900)
  }
  if (!node) throw new Error(`找不到文字：${text}`)
  const c = centerOf(node.bounds)
  adb("shell", "input", "tap", String(c.x), String(c.y))
  console.log(`  点击「${node.text.slice(0, 28)}」(${c.x},${c.y})`)
  return sleep(wait)
}

async function shot(name) {
  const png = execFileSync(ADB, ["exec-out", "screencap", "-p"], {
    maxBuffer: 64 * 1024 * 1024,
  })
  fs.mkdirSync(OUT, { recursive: true })
  const file = path.join(OUT, `${name}.jpg`)
  await sharp(png)
    .resize(1200, 2670, { fit: "cover", position: "top" })
    .jpeg({ quality: 92 })
    .toFile(file)
  console.log(`  ✓ ${file}`)
}

// 步骤来源：argv[2] 为 JSON 字符串；或 argv[2] 以 @ 开头时读该文件（避免 PowerShell 吞引号）。
const src = process.argv[2] ?? "[]"
const steps = src.startsWith("@")
  ? JSON.parse(fs.readFileSync(src.slice(1), "utf8"))
  : JSON.parse(src)
for (const s of steps) {
  if (s.wait) await sleep(s.wait)
  if (s["tap-text"]) {
    await tapText(s["tap-text"], {
      exact: s.exact ?? false,
      wait: s.wait ?? 1800,
      retry: s.retry ?? 3,
    })
  }
  if (s.tap) {
    adb("shell", "input", "tap", String(s.tap[0]), String(s.tap[1]))
    console.log(`  点击 (${s.tap[0]},${s.tap[1]})`)
    await sleep(s.tapWait ?? 1500)
  }
  if (s.text) {
    adb("shell", "input", "text", String(s.text).replace(/ /g, "%s"))
    console.log(`  输入：${s.text}`)
  }
  if (s.keyevent) {
    adb("shell", "input", "keyevent", String(s.keyevent))
    console.log(`  按键：${s.keyevent}`)
    await sleep(s.wait ?? 1200)
  }
  if (s.swipe) {
    const [x1, y1, x2, y2] = s.swipe
    adb("shell", "input", "swipe", String(x1), String(y1), String(x2), String(y2), String(s.ms ?? 350))
    await sleep(s.wait ?? 1200)
  }
  if (s["scroll-top"]) {
    for (let i = 0; i < s["scroll-top"]; i++) {
      adb("shell", "input", "swipe", "600", "700", "600", "2150", "300")
      await sleep(700)
    }
  }
  if (s.dump) {
    for (const n of dumpNodes()) console.log(JSON.stringify(n))
  }
  if (s.shot) await shot(s.shot)
}
console.log("done")
