// 用 sharp 渲染「职教高考联盟」品牌图，生成：
//   mianyang_quiz/assets/app_icon.png   1024×1024 白底圆角 + 10% 边距（喂 flutter_launcher_icons）
//   app/apple-icon.png                  180×180（iOS 主屏，方角白底：iOS 会把透明像素合成成黑色）
//   app/favicon.ico                     16/32/48/64/128/256 六档（PNG 载荷的 ICO）
//   app/icon.svg                        原样复制品牌 SVG（Next 自动输出 icon link）
//
// 2026-12-02 起源图换成「职教高考联盟」：它自带米色几何圆角底，本身就是一枚完整图标，
// 所以网页图标直接用原图铺满；只有 app_icon.png 仍套白底板 + 10% 边距——
// 那是给 Android 自适应图标留安全区的（108dp 画布只有中间 72dp 一定可见）。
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

/**
 * 取出 SVG 内部内容，并按根节点 viewBox 等比缩放到 1024×1024 居中。
 * 源图不一定是 1024 见方（2026-12-02 的「职教高考联盟」就是 1026×1028），
 * 不归一的话底板边距与 favicon 裁切都会跟着源图尺寸漂移。
 */
function readLogoInner() {
  const raw = fs.readFileSync(LOGO, "utf8")
  const start = raw.indexOf("<svg")
  const end = raw.lastIndexOf("</svg>")
  if (start < 0 || end < 0) throw new Error("public/mianyang.svg 不是合法 SVG")
  const openEnd = raw.indexOf(">", start)
  const openTag = raw.slice(start, openEnd + 1)
  const inner = raw.slice(openEnd + 1, end)

  let viewBox = [0, 0, 1024, 1024]
  const match = openTag.match(/viewBox\s*=\s*"([^"]+)"/i)
  if (match) {
    const parts = match[1].trim().split(/[\s,]+/).map(Number)
    if (parts.length === 4 && parts.every(Number.isFinite) && parts[2] > 0 && parts[3] > 0) {
      viewBox = parts
    }
  }

  const [x, y, w, h] = viewBox
  const scale = Math.min(1024 / w, 1024 / h)
  const dx = (1024 - w * scale) / 2 - x * scale
  const dy = (1024 - h * scale) / 2 - y * scale
  return `<g transform="translate(${dx.toFixed(4)} ${dy.toFixed(4)}) scale(${scale.toFixed(6)})">${inner}</g>`
}

/** 1024 见方的完整 SVG（favicon 栅格化用；源图已归一，不会被 cover 裁边）。 */
function normalizedSvg(inner) {
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 1024 1024" width="1024" height="1024" fill="none">${inner}</svg>`
}

/**
 * 白底圆角板 + 居中 logo。
 * 22% 圆角接近 iOS/Android 的 squircle 观感；logo 占 80%（10% 边距）。
 * 白底板与边距是给 Android 自适应图标留安全区的：源图铺满 108dp 画布时，
 * 边缘会被启动器遮罩切掉；内缩后实际内容落在中央约 64%（safe zone 是 66.7%）。
 *
 * ⚠ 根节点必须带 xmlns:xlink 与 fill="none"：旧「职教」源图里有 <use xlink:href>，
 *   也有只描边、不写 fill 的路径。漏前者 XML 直接解析失败；漏后者描边路径会被
 *   默认填成黑色（2026-12-02 换图时踩过）。新图没有 <use>，属性仍保留以防换图再踩。
 */
function platedSvg(inner, { margin = 10, radius = 22 } = {}) {
  const scale = (1024 - margin * 2 * 10.24) / 1024
  const offset = margin * 10.24
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 1024 1024" width="1024" height="1024" fill="none">
  <rect width="1024" height="1024" rx="${radius * 10.24}" fill="#FFFFFF"/>
  <g transform="translate(${offset} ${offset}) scale(${scale.toFixed(6)})">${inner}</g>
</svg>`
}

/**
 * iOS 主屏图标：方角白底 + 原样 logo。
 * 源图圆角外是透明的，而 iOS 会把透明像素合成成黑色；垫一层方角白底即可，
 * 圆角交给 iOS 自己的遮罩去裁。
 */
function squareBackedSvg(inner) {
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 1024 1024" width="1024" height="1024" fill="none">
  <rect width="1024" height="1024" fill="#FFFFFF"/>
  ${inner}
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
  const rawSvg = fs.readFileSync(LOGO)
  const inner = readLogoInner()

  // 应用图标：白底板 + 10% 边距（Android 自适应图标安全区）
  await writePng(platedSvg(inner), 1024, APP_ICON)

  // 网页图标：源图自带圆角与浅色底，直接铺满——小尺寸下不浪费像素。
  // apple-icon 例外：iOS 把透明像素合成成黑色，所以垫方角白底。
  await writePng(squareBackedSvg(inner), 180, APPLE_ICON)

  const pngs = []
  for (const size of [16, 32, 48, 64, 128, 256]) {
    pngs.push(
      await sharp(Buffer.from(normalizedSvg(inner)), { density: 300 })
        .resize(size, size)
        .png()
        .toBuffer(),
    )
  }
  fs.writeFileSync(FAVICON, buildIco(pngs))
  fs.writeFileSync(ICON_SVG, rawSvg.toString("utf8"))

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
