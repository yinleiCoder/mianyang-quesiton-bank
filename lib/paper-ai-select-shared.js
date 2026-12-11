// AI 选题模块共用的极小工具；不 import Supabase / next/*。
export function asArray(value) {
  return Array.isArray(value) ? value : []
}

export function textOf(value) {
  return String(value ?? "").trim()
}

export function num(value, fallback = 0) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

export function sectionKey(section, index) {
  return textOf(section?.key) || `s${index}`
}

export function sectionQtypes(section) {
  const list = asArray(section?.qtypes).filter(Boolean)
  if (list.length > 0) return list
  return section?.qtype ? [section.qtype] : null
}
