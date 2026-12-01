// 受保护区里的 404：页面调用 notFound() 时在应用壳内显示（保留侧栏与顶栏）。
import { NotFoundContent } from "@/components/not-found-content"

export const metadata = { title: "页面不存在" }

export default function AppNotFound() {
  return <NotFoundContent compact />
}
