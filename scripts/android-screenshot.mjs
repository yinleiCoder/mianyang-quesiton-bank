// 安卓模拟器截图 / 点击小工具（adb + sharp）。
//
// 用法：
//   node scripts/android-screenshot.mjs --shot 首页
//   node scripts/android-screenshot.mjs --tap-text 题库 --wait 1200
//   node scripts/android-screenshot.mjs --tap 540,2200 --wait 800
//   node scripts/android-screenshot.mjs --text 18282554435
//   node scripts/android-screenshot.mjs --keyevent 4        # 返回
//   node scripts/android-screenshot.mjs --dump              # 打印 UI 树里的文字与坐标
//
// 截图同时产出两份：
//   docs/产品效果图/android软件效果图/<name>.jpg   1200×2670（与既有素材同尺寸）
//   public/showcase/promo/android/<slug>.jpg      600×1335（传 --slug）
import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"
import sharp from "sharp"

const argv = process.argv.slice(2)
const args = {}
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (!a.startsWith("--")) continue
  const eq = a.indexOf("=")
  if (eq > 0) {
    args[a.slice(2, eq)] = a.slice(eq + 1)
  } else if (argv[i + 1] && !argv[i + 1].startsWith("--")) {
    args[a.slice(2)] = argv[++i]
  } else {
    args[a.slice(2)] = "true"
  }
}
const ADB = process.env.ADB ?? "E:/Android/Sdk/platform-tools/adb.exe"
const adb = (...a) => execFileSync(ADB, a, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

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

if (args.dump) {
  for (const n of dumpNodes()) console.log(JSON.stringify(n))
  process.exit(0)
}

if (args["tap-text"]) {
  const target = args["tap-text"]
  const node = dumpNodes().find((n) => n.text.includes(target))
  if (!node) {
    console.error(`找不到文字：${target}`)
    process.exit(2)
  }
  const c = centerOf(node.bounds)
  adb("shell", "input", "tap", String(c.x), String(c.y))
  console.log(`点击「${node.text}」(${c.x},${c.y})`)
}

if (args.tap) {
  const [x, y] = args.tap.split(",")
  adb("shell", "input", "tap", x, y)
  console.log(`点击 (${x},${y})`)
}

if (args.text) {
  // adb input text 不接受空格；用 %s 代替
  adb("shell", "input", "text", args.text.replace(/ /g, "%s"))
  console.log(`输入：${args.text}`)
}

if (args.keyevent) {
  adb("shell", "input", "keyevent", args.keyevent)
  console.log(`按键：${args.keyevent}`)
}

if (args.swipe) {
  const [x1, y1, x2, y2] = args.swipe.split(",")
  adb("shell", "input", "swipe", x1, y1, x2, y2, "300")
  console.log(`滑动：${args.swipe}`)
}

await sleep(Number(args.wait ?? 800))

if (args.shot) {
  const png = execFileSync(ADB, ["exec-out", "screencap", "-p"], {
    maxBuffer: 64 * 1024 * 1024,
  })
  const meta = await sharp(png).metadata()
  const docFile = path.join("docs/产品效果图/android软件效果图", `${args.shot}.jpg`)
  await sharp(png).resize(1200, 2670, { fit: "cover", position: "top" }).jpeg({ quality: 90 }).toFile(docFile)
  console.log(`已保存 ${docFile}（源 ${meta.width}x${meta.height}）`)
  if (args.slug) {
    const promoFile = path.join("public/showcase/promo/android", `${args.slug}.jpg`)
    await sharp(png).resize(600, 1335, { fit: "cover", position: "top" }).jpeg({ quality: 86 }).toFile(promoFile)
    console.log(`已保存 ${promoFile}`)
  }
}
