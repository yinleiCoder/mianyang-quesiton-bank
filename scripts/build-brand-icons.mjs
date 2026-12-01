// 用 sharp 渲染「爱心熊猫」品牌图，生成：
//   mianyang_quiz/assets/app_icon.png   1024×1024 白底圆角 + 10% 边距（喂 flutter_launcher_icons）
//   app/apple-icon.png                  180×180（iOS 主屏）
//   app/favicon.ico                     16/32/48/64/128/256 六档（PNG 载荷的 ICO）
//   app/icon.svg                        白底圆角 SVG（Next 自动输出 icon link）
//
// 为什么用 sharp：仓库没有 ImageMagick/Inkscape，Next 自带的可选依赖 sharp 能直接读 SVG。
// 这是**离线生成物**：改了 public/mianyang.svg 后手动跑一次
//   node scripts/build-brand-icons.mjs
// 再进 mianyang_quiz 跑 `dart run flutter_launcher_icons`。
// 如果本机 node_modules 没有 sharp：`npm i -D sharp`（Vercel 线上不需要它）。
import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
let sharp
try {
  sharp = require("sharp")
} catch {
  console.error("缺少 sharp：请在仓库根执行 `npm i -D sharp` 后重试")
  process.exit(1)
}

const ROOT = process.cwd()
const LOGO = path.join(ROOT, "public", "mianyang.svg")
const APP_ICON = path.join(ROOT, "mianyang_quiz", "assets", "app_icon.png")
const APPLE_ICON = path.join(ROOT, "app", "apple-icon.png")
const FAVICON = path.join(ROOT, "app", "favicon.ico")
const ICON_SVG = path.join(ROOT, "app", "icon.svg")

/** 取出 SVG 内部内容；统一成 1024 viewBox。 */
function readLogoInner() {
  const raw = fs.readFileSync(LOGO, "utf8")
  const start = raw.indexOf("<svg")
  const end = raw.lastIndexOf("</svg>")
  if (start < 0 || end < 0) throw new Error("public/mianyang.svg 不是合法 SVG")
  const openEnd = raw.indexOf(">", start)
  return raw.slice(openEnd + 1, end)
}

/**
 * 白底圆角板 + 居中 logo。
 * 22% 圆角接近 iOS/Android 的 squircle 观感；logo 占 80%（10% 边距）。
 * 图标必须带白底：熊猫是黑色描边，深色任务栏/标签栏上直接放透明图会看不清。
 */
function platedSvg(inner, { margin = 10, radius = 22 } = {}) {
  const scale = (1024 - margin * 2 * 10.24) / 1024
  const offset = margin * 10.24
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <rect width="1024" height="1024" rx="${radius * 10.24}" fill="#FFFFFF"/>
  <g transform="translate(${offset} ${offset}) scale(${scale.toFixed(6)})">${inner}</g>
</svg>`
}

async function writePng(svg, size, outPath) {
  await sharp(Buffer.from(svg), { density: 300 })
    .resize(size, size, { fit: "contain" })
    .png()
    .toFile(outPath)
}

/** PNG 载荷的 ICO：6 字节头 + 每项 16 字节目录 + 各 PNG。256 的宽高字节写 0。 */
function buildIco(pngBuffers) {
  const sizes = [16, 32, 48, 64, 128, 256]
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(pngBuffers.length, 4)
  const entries = []
  let offset = 6 + pngBuffers.length * 16
  for (let i = 0; i < pngBuffers.length; i++) {
    const size = sizes[i]
    const entry = Buffer.alloc(16)
    entry.writeUInt8(size === 256 ? 0 : size, 0)
    entry.writeUInt8(size === 256 ? 0 : size, 1)
    entry.writeUInt8(0, 2)
    entry.writeUInt8(0, 3)
    entry.writeUInt16LE(1, 4)
    entry.writeUInt16LE(32, 6)
    entry.writeUInt32LE(pngBuffers[i].length, 8)
    entry.writeUInt32LE(offset, 12)
    offset += pngBuffers[i].length
    entries.push(entry)
  }
  return Buffer.concat([header, ...entries, ...pngBuffers])
}

async function main() {
  const inner = readLogoInner()
  const svg = platedSvg(inner)

  await writePng(svg, 1024, APP_ICON)
  await writePng(svg, 180, APPLE_ICON)

  const pngs = []
  for (const size of [16, 32, 48, 64, 128, 256]) {
    pngs.push(await sharp(Buffer.from(svg), { density: 300 }).resize(size, size).png().toBuffer())
  }
  fs.writeFileSync(FAVICON, buildIco(pngs))
  fs.writeFileSync(ICON_SVG, platedSvg(inner) + "\n")

  console.log("已生成：")
  for (const p of [APP_ICON, APPLE_ICON, FAVICON, ICON_SVG]) {
    console.log(`  ${p} (${Math.round(fs.statSync(p).size / 1024)}KB)`)
  }
  console.log("下一步：cd mianyang_quiz && dart run flutter_launcher_icons")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
