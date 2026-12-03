"use client"

// 解析期间的标签页保活：循环播放一段**无声** WAV。
//
// 为什么需要：AI 解析是一条浏览器里的长循环（源文件不上传），而 Chrome/Edge 会把
// 隐藏 5 分钟以上的标签页冻结（定时器降到 1 分钟一次，最终整页丢弃）；Windows 的
// 效率模式、Edge 的「睡眠标签页」也一样。用户想趁解析去做别的事，一最小化就停，
// 这条路就走不通了。浏览器对「正在播放音频」的标签页不冻结、也不做强节流——
// 这是唯一一个不需要把源文件上传到服务器、又能在后台继续跑的办法。
//
// 注意三点：
//   1. play() 必须在用户点击「开始解析」的同一个任务里调用（自动播放策略），
//      所以 startImportKeepAlive 由 start() 在任何 await 之前同步触发。
//   2. 文件本身是全零采样（8-bit PCM 的静音是 0x80），不会发出声音，也不会
//      在标签上显示声音图标以外的干扰；不要把它换成"很小的音量"——音量不影响
//      「是否在播放音频」的判定，却可能被听见。
//   3. 它只能挡住浏览器的冻结/睡眠。关浏览器、系统休眠、内存不足被系统回收
//      仍然会中断——库里的进度还在，回来点「继续解析」即可，已解析的页不会重跑。

let audio = null

/**
 * 生成 0.25 秒、8kHz、8-bit 单声道的静音 WAV（Data URI）。
 * 不放在模块顶层：这个文件会被 SSR 执行到，顶层调用 btoa 会在服务端炸掉。
 */
function silentWavDataUri() {
  const sampleRate = 8000
  const sampleCount = sampleRate / 4
  const buffer = new ArrayBuffer(44 + sampleCount)
  const view = new DataView(buffer)
  const writeTag = (offset, tag) => {
    for (let i = 0; i < tag.length; i += 1) view.setUint8(offset + i, tag.charCodeAt(i))
  }

  writeTag(0, "RIFF")
  view.setUint32(4, 36 + sampleCount, true)
  writeTag(8, "WAVE")
  writeTag(12, "fmt ")
  view.setUint32(16, 16, true) // fmt 块长度
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // 单声道
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate, true) // 8-bit 单声道：byteRate = sampleRate
  view.setUint16(32, 1, true) // blockAlign
  view.setUint16(34, 8, true) // 位深
  writeTag(36, "data")
  view.setUint32(40, sampleCount, true)
  // 8-bit 无符号 PCM 的静音是 128（0 是最小振幅，不是静音）
  new Uint8Array(buffer, 44).fill(128)

  let binary = ""
  const bytes = new Uint8Array(buffer)
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i])
  return `data:audio/wav;base64,${btoa(binary)}`
}

/** 在「开始解析」的点击里同步调用（必须在任何 await 之前）。 */
export function startImportKeepAlive() {
  if (typeof window === "undefined") return
  try {
    if (!audio) {
      audio = new Audio(silentWavDataUri())
      audio.loop = true
      audio.preload = "auto"
      audio.setAttribute("playsinline", "")
      audio.style.display = "none"
      document.body.appendChild(audio)
    }
    const playing = audio.play()
    // 自动播放被拒也不影响解析本身：只是后台可能被冻结，回来还能继续
    if (playing && typeof playing.catch === "function") playing.catch(() => {})
  } catch {
    // 保活失败不挡解析
  }
}

/** 心跳里补一次：某些系统/浏览器会把后台音频暂停，重新 play 一次即可恢复。 */
export function keepImportAlive() {
  if (!audio || !audio.paused) return
  try {
    const playing = audio.play()
    if (playing && typeof playing.catch === "function") playing.catch(() => {})
  } catch {
    // 忽略
  }
}

/** 解析结束/暂停收尾/组件卸载时调用。 */
export function stopImportKeepAlive() {
  if (!audio) return
  try {
    audio.pause()
    audio.remove()
  } catch {
    // 忽略
  }
  audio = null
}
