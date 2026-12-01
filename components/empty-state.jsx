import { cn } from "cn"
import { LottieIllustration } from "@/components/lottie-illustration"

// 内容区空态：插画 + 标题 + 说明（+ 可选操作区）。此前 7 处各写一遍同样的排版。
//
// 2026-12-01 用户要求：默认插画换成「没有数据」Lottie（没有数据.json）。
// 传 illustration（React 节点，通常是 <PandaIllustration />）可换成更贴场景的熊猫；
// 传 illustration={false} 则回到旧的中性图标——密集管理表格适合这种紧凑形态。
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  illustration,
  className = "",
}) {
  const art =
    illustration === undefined ? (
      <LottieIllustration src="/lottie/empty.json" className="size-28" />
    ) : illustration

  return (
    <div
      className={cn(
        "flex flex-col items-center gap-3 rounded-xl border border-dashed py-16 text-center",
        className
      )}
    >
      {art === false ? (
        Icon ? <Icon className="size-10 text-muted-foreground/50" /> : null
      ) : (
        art
      )}
      <div className="space-y-1">
        <p className="font-medium">{title}</p>
        {description ? (
          <p className="max-w-md text-sm text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {action}
    </div>
  )
}
