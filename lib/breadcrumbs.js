// 路径 → 面包屑（纯数据 + 纯函数，客户端用）。
//
// 为什么是静态表而不是让页面各自声明：面包屑渲染在 (app) 布局的头部，
// 而布局不认识页面。让每个页面去 portal/context 里塞自己的标题，比维护这张表贵得多。
//
// 为什么详情页只显示"类型"（题目详情 / 审批详情）而不显示题干摘要：
// 摘要要布局再打一次库；面包屑的用途是「跳回上一层」，不是复述页面内容。
//
// 标签与侧栏导航（components/app-sidebar.jsx 的 useNavItems）保持一致 —— 改一处记得改另一处。

const C = (label, href) => (href ? { label, href } : { label })

// 软件架构讲解组：路由 → 标题。顺序与侧栏「软件架构讲解」分组一致。
const SHOWCASE_PAGES = [
  ["/showcase/architecture", "软件架构与人员层级管理结构流程图"],
  ["/showcase/animation", "软件架构及人员管理动画"],
  ["/showcase/scheduler", "科学抽题算法动画"],
  ["/showcase/promo", "软件宣传展示"],
  ["/showcase/algorithms", "AI 算法说明"],
]

const RULES = [
  { re: /^\/dashboard$/, crumbs: () => [C("工作台")] },
  { re: /^\/profile$/, crumbs: () => [C("个人资料")] },
  { re: /^\/teachers$/, crumbs: () => [C("各校老师")] },
  // 账号设置（第 22 项）：具体路径在前
  { re: /^\/settings\/ai$/, crumbs: () => [C("账号设置", "/settings"), C("AI 配置")] },
  { re: /^\/settings$/, crumbs: () => [C("账号设置")] },

  // 软件架构讲解（侧栏第三组）：标签与侧栏、页面 PageHeader 三处一致。
  // 用一张表生成，加新展示页只改这里一行 —— 漏登记会让面包屑整条空白
  //（/showcase/algorithms 就这么空了一阵）。
  ...SHOWCASE_PAGES.map(([path, label]) => ({
    re: new RegExp(`^${path}$`),
    crumbs: () => [C("软件架构讲解"), C(label)],
  })),

  { re: /^\/questions$/, crumbs: () => [C("我的题目")] },
  { re: /^\/questions\/new$/, crumbs: () => [C("我的题目", "/questions"), C("出题")] },
  {
    re: /^\/questions\/import$/,
    crumbs: () => [C("我的题目", "/questions"), C("AI智能解析题库资料")],
  },
  // 详情页：前一节可点回列表，末一节是当前页
  {
    re: /^\/questions\/[^/]+\/edit$/,
    crumbs: () => [C("我的题目", "/questions"), C("编辑题目")],
  },
  {
    re: /^\/questions\/[^/]+\/revise$/,
    crumbs: () => [C("我的题目", "/questions"), C("发起改版")],
  },

  { re: /^\/bank$/, crumbs: () => [C("题库")] },
  { re: /^\/bank\/[^/]+$/, crumbs: () => [C("题库", "/bank"), C("题目详情")] },

  { re: /^\/grading$/, crumbs: () => [C("阅卷")] },
  { re: /^\/papers$/, crumbs: () => [C("组卷库")] },
  { re: /^\/papers\/new$/, crumbs: () => [C("组卷库", "/papers"), C("新建试卷")] },
  { re: /^\/papers\/edit\/[^/]+$/, crumbs: () => [C("组卷库", "/papers"), C("组卷")] },
  { re: /^\/papers\/[^/]+\/grading$/, crumbs: () => [C("组卷库", "/papers"), C("阅卷")] },
  // 子路径必须排在 /papers/[^/]+ 之前：RULES.find 取首个命中
  { re: /^\/papers\/[^/]+\/board$/, crumbs: () => [C("组卷库", "/papers"), C("成绩排行")] },
  { re: /^\/papers\/[^/]+$/, crumbs: () => [C("组卷库", "/papers"), C("试卷详情")] },

  { re: /^\/review$/, crumbs: () => [C("审批收件箱")] },
  { re: /^\/review\/[^/]+$/, crumbs: () => [C("审批收件箱", "/review"), C("审批详情")] },

  // 学生名册。标签按角色变（侧栏 app-sidebar.jsx 同步），面包屑里取不了 ctx，
  // 所以用一个中性的「学生」——比按最常用的角色写死更不容易在换角色时读起来别扭。
  { re: /^\/students$/, crumbs: () => [C("学生")] },
  { re: /^\/students\/[^/]+$/, crumbs: () => [C("学生", "/students"), C("学生学情")] },

  // 班级学情看板。父级写「学生」而不是「管理台」：用它的主力是教师（建班才是管理员的事）
  { re: /^\/classes\/[^/]+$/, crumbs: () => [C("学生", "/students"), C("班级学情")] },

  // 学情洞察：具体路径在前（RULES.find 取首个命中）。标签与侧栏、各页 PageHeader 三处一致：
  //   学生 → 我的学情洞察；教师类 → 学生学情洞察（下钻页是它的子级）。
  {
    re: /^\/insights\/students\/[^/]+$/,
    crumbs: () => [C("学生学情洞察", "/insights/students"), C("学生洞察")],
  },
  { re: /^\/insights\/students$/, crumbs: () => [C("学生学情洞察")] },
  // 工作台的「查看全部」落点；不是侧栏入口，父级用工作台。
  { re: /^\/insights\/attention$/, crumbs: () => [C("工作台", "/dashboard"), C("需关注学生")] },
  { re: /^\/insights$/, crumbs: () => [C("我的学情洞察")] },

  // 讲评模式（/lecture/paper/[id]）**刻意不登记**：它是全屏投屏页、不在 (app) 组里，
  // 那套布局与面包屑都不会渲染它。登记进来只会让人以为它挂在侧栏导航下。

  // 管理台：侧栏里「管理台」是个分组标题、没有落地页，所以它只作纯文字前缀
  { re: /^\/admin\/cities$/, crumbs: () => [C("管理台"), C("市管理")] },
  { re: /^\/admin\/schools$/, crumbs: () => [C("管理台"), C("学校管理")] },
  { re: /^\/admin\/tree$/, crumbs: () => [C("管理台"), C("科目树维护")] },
  { re: /^\/admin\/users$/, crumbs: () => [C("管理台"), C("用户与任命")] },
  { re: /^\/admin\/classes$/, crumbs: () => [C("管理台"), C("班级管理")] },
  { re: /^\/admin\/tags$/, crumbs: () => [C("管理台"), C("知识点管理")] },
  { re: /^\/admin\/reviews$/, crumbs: () => [C("管理台"), C("审批记录")] },
  { re: /^\/admin\/audit$/, crumbs: () => [C("管理台"), C("审计日志")] },
  { re: /^\/admin\/feedback$/, crumbs: () => [C("管理台"), C("意见反馈")] },
]

// 命中的规则 → 面包屑数组；没命中返回 []（调用方给兜底展示）
export function trailOf(pathname) {
  const path = (pathname ?? "").replace(/\/+$/, "") || "/"
  return RULES.find((r) => r.re.test(path))?.crumbs() ?? []
}
