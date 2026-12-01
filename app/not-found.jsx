// 根级 404：未匹配任何路由的 URL（2026-12-01 新增，此前是 Next 默认页）。
import { NotFoundContent } from "@/components/not-found-content"

export const metadata = { title: "页面不存在" }

export default function NotFound() {
  return <NotFoundContent />
}
