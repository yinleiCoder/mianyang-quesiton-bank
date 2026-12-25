// 安卓端效果图批量截图（省赛复拍版）。
//
// 用法：node scripts/capture-android-shots.mjs <step>
//   workbench  首页工作台入口（复习资料 / AI 答疑 / 学情洞察）
//   exams      参加考试列表 + 成绩排行
//   practice   开始练习 → 练习中 → 答题 → 答题卡 → 练习复盘
//   bank       题库 + 题目详情
//   wrong      错题本 + 遗忘曲线
//   profile    我的 + 退出登录后的 登录 / 注册 / 找回密码
//
// 前置：模拟器已装好 release APK（com.quiz.mianyang_quiz），已用学生账号登录。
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
  console.log(`  点击「${node.text.slice(0, 24)}」(${c.x},${c.y})`)
  return sleep(wait)
}

function tapAt(x, y, wait = 1500) {
  adb("shell", "input", "tap", String(x), String(y))
  console.log(`  点击 (${x},${y})`)
  return sleep(wait)
}

function swipe(x1, y1, x2, y2, ms = 400, wait = 1200) {
  adb("shell", "input", "swipe", String(x1), String(y1), String(x2), String(y2), String(ms))
  return sleep(wait)
}

function back(wait = 1500) {
  adb("shell", "input", "keyevent", "4")
  return sleep(wait)
}

// 回到页面顶部（内容往下拖）
async function scrollTop(times = 3) {
  for (let i = 0; i < times; i++) {
    await swipe(600, 700, 600, 2150, 300, 700)
  }
}

// 退回到首页：反复按返回，直到 dump 里出现「你好，」
async function goHome(max = 6) {
  for (let i = 0; i < max; i++) {
    const nodes = dumpNodes()
    if (nodes.some((n) => n.text.includes("你好，"))) return
    await back(1800)
  }
  throw new Error("退不回首页")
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

const STEPS = {
  async workbench() {
    await tapText("复习资料", { wait: 3000 })
    await shot("复习资料")
    await back(2000)
    await tapText("AI 答疑", { wait: 3500 })
    await shot("AI答疑")
    await back(2000)
    await tapText("学情洞察", { wait: 3500 })
    await shot("学情洞察")
    await back(2000)
  },

  async exams() {
    // 回到首页顶部，「参加考试」在第一屏工作台宫格
    await goHome()
    await scrollTop()
    await tapText("参加考试", { wait: 3500 })
    await shot("考试")
    // 卷子行右侧的奖杯按钮（无障碍名是「成绩排行」）
    const nodes = dumpNodes()
    const trophies = nodes.filter(
      (n) => n.clickable && (n.text.includes("成绩排行") || /^[🏆]/.test(n.text))
    )
    if (trophies[0]) {
      const c = centerOf(trophies[0].bounds)
      await tapAt(c.x, c.y, 4500)
      await shot("成绩排行")
      await back(2500)
    } else {
      console.log("  ! 没找到奖杯入口")
    }
    const nodes2 = dumpNodes()
    const trophies2 = nodes2.filter(
      (n) => n.clickable && (n.text.includes("成绩排行") || /^[🏆]/.test(n.text))
    )
    if (trophies2[1]) {
      const c = centerOf(trophies2[1].bounds)
      await tapAt(c.x, c.y, 4500)
      await shot("成绩排行2")
      await back(2500)
    }
  },

  async practice() {
    await goHome()
    await tapText("开始练习", { exact: true, wait: 3000 })
    await shot("开始练习2")
    await tapText("开始练习（", { wait: 14000 })
    await shot("刷题练习")
    // 选一个选项 → 出现解析
    await tapAt(600, 1120, 2500)
    await shot("答题页面")
    await tapAt(600, 1500, 2000)
    await shot("答题页面2")
  },

  async bank() {
    await tapText("题库", { wait: 3000 })
    await shot("题库")
  },

  async wrong() {
    await tapText("错题本", { wait: 3000 })
    await shot("错题本")
  },

  async profile() {
    await tapText("我的", { wait: 3000 })
    await shot("我的")
  },
}

const step = process.argv[2]
if (!STEPS[step]) {
  console.error(`未知步骤：${step}\n可用：${Object.keys(STEPS).join(", ")}`)
  process.exit(2)
}
console.log(`== ${step} ==`)
await STEPS[step]()
console.log("done")
