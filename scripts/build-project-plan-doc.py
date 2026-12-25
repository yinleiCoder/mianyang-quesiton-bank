"""生成《中职AI共建共享题库与科学刷题跨端平台 · 项目计划书》的 DOCX。

为什么要有这个脚本：
    计划书正文要反复改（字数、脱敏口径、插图），手工在 Word 里改必然漏改。
    这里把内容写成**一份数据结构**，用 python-docx 一次渲染成稿；
    排版口径复用 scripts/build-summary-doc.py（Segoe UI + 微软雅黑、正文 10.5pt、
    行距 1.45、靛蓝标题、表头底色），只复用样式，不复用其内容。

    事实来源：技术事实以 supabase/migrations、lib/、app/、mianyang_quiz/lib/ 为准；
    叙事口径与成果数据沿用逐字稿第三版（最终版）与答辩 PPT。
    **不参考**任何既有「项目简介」。

    脱敏：正文不出现人名、学校名、省市/区县名、域名、赛道编号、软著登记号、
    电话、学号与仓库名；技术名词与国家标准编号保留。

用法：
    python scripts/build-project-plan-doc.py
"""

from __future__ import annotations

from pathlib import Path

import docx
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs"
OUT_DIR = DOCS / "移动软件开发" / "2026年新一代信息技术省赛_移动开发" / "11.项目计划书"
DOCX_PATH = OUT_DIR / "中职AI共建共享题库与科学刷题跨端平台-项目计划书.docx"

SHOT_AND = DOCS / "产品效果图" / "android软件效果图"
SHOT_WIN = DOCS / "产品效果图" / "windows软件效果图"
SHOT_DIR = OUT_DIR / "图片"  # 另存后的插图（裁掉标题栏 / 重新编码，不改原图）

# ── 配色（与既有文档一致） ─────────────────────────────────────────────
BRAND = RGBColor(0x4F, 0x46, 0xE5)  # 主色：靛蓝
TEXT = RGBColor(0x1F, 0x23, 0x28)  # 正文
MUTED = RGBColor(0x5B, 0x63, 0x6E)  # 次要文字
WHITE = RGBColor(0xFF, 0xFF, 0xFF)

HEX_BRAND = "4F46E5"
HEX_HEAD = "EEF0FF"  # 表头底色
HEX_LINE = "D8DCE6"  # 表格线

FONT_LATIN = "Segoe UI"
FONT_EA = "微软雅黑"

# ── 标题区 ─────────────────────────────────────────────────────────────
EYEBROW = "新一代信息技术赛道 · 移动应用开发与服务类"
TITLE = "中职AI共建共享题库与科学刷题跨端平台"
SUBTITLE = "项目计划书"
LEAD = (
    "AI 赋能纸质试卷变成可共享的专业课题库，把作答变成可执行的学情，"
    "把学情变成下一轮科学练习——让好题流动起来，让数据回到教学。"
)

# ── 插图（全部通过脱敏审计；原图不改，统一另存到计划书图片目录） ────────
# (源文件, 输出名, 图注, 裁掉顶部像素)
ANDROID_SHOTS = [
    ("首页.jpg", "android-首页.jpg", "图 1　客户端首页：连续签到、今日目标与继续练习", 0),
    ("题库.jpg", "android-题库.jpg", "图 2　题库：题型、难度、知识点与错题率筛选", 0),
    ("开始练习2.jpg", "android-开始练习.jpg", "图 3　开始练习：题目来源、练习方式、题量与筛选条件", 0),
    ("答题页面.jpg", "android-答题页面.jpg", "图 4　作答页：每道题附带可解释的推荐理由", 0),
    ("练习复盘.jpg", "android-练习复盘.jpg", "图 5　练习复盘：成绩概览与逐题回顾", 0),
    ("艾宾浩斯遗忘曲线.jpg", "android-遗忘曲线.jpg", "图 6　遗忘曲线与科学抽题说明", 0),
]

WINDOWS_SHOTS = [
    # 桌面端截图的窗口标题栏带品牌名，裁掉 48 像素后另存
    ("练习页.png", "windows-练习页.jpg", "图 7　桌面端练习页：答题卡、快捷键与草稿纸入口", 48),
    ("考试页.png", "windows-考试页.jpg", "图 8　桌面端考试页：大题说明、分值与交卷控制", 48),
]


def prepare_images() -> None:
    """把选中的效果图另存为标准 JPEG（部分原图缺少 JFIF 段，Word 库无法识别）。"""
    from PIL import Image

    SHOT_DIR.mkdir(parents=True, exist_ok=True)
    for src_dir, shots in ((SHOT_AND, ANDROID_SHOTS), (SHOT_WIN, WINDOWS_SHOTS)):
        for src_name, out_name, _caption, crop_top in shots:
            im = Image.open(src_dir / src_name).convert("RGB")
            if crop_top:
                width, height = im.size
                im = im.crop((0, crop_top, width, height))
            im.save(SHOT_DIR / out_name, "JPEG", quality=93, optimize=True)


# ── 正文内容（一处改，一处生效） ───────────────────────────────────────
# 块类型：h1 / h2 / p / bullet / table / imgrow / note
BLOCKS: list = [
    ("h1", "一、项目总体思路"),
    ("h2", "1. 建设背景与要解决的问题"),
    (
        "p",
        "职业教育考试招生制度正在发生一次结构性变化。按照教育主管部门发布的职业教育考试招生制度改革文件，"
        "从 2027 年开始，单招考试全面实行统一命题、统一考试、统一评卷、统一录取；自 2028 年起实施职教高考制度，"
        "原有的对口招生考试与高职单招考试“两考合一”，并稳步扩大本科层次招生规模。命题从分散走向统一，"
        "题目质量被提到前所未有的高度，题库第一次成为学校的核心竞争力：好题要能被生产出来、被审核住、被反复用。",
    ),
    (
        "p",
        "团队在真实教学与学习过程中反复调研，发现中职教育的四个特殊性：一是专业数量多、专业课题目资源匮乏，"
        "“有题可练”难以保障；二是学生基础薄弱且差异大，千人一面的练习难以因材施教；三是各校反复命制同一个知识点的题目，"
        "好题无法流动、无法复用；四是学校数量相对较少、多校协作需求强。通用题库与通用刷题软件很难真正适配中职教育。",
    ),
    (
        "p",
        "因此，本平台要做的不是一个“专业课题库 + 刷题”的工具，而是把“题源生产—流转共享—质量把关—教学组卷—学情回流”"
        "这条链路整体打通，并用人工智能赋能其中每一个环节：让好题生产出来、流转出去、质量管住、学情回到人。",
    ),
    ("h2", "2. 总体思路：三个转化、一条链路"),
    (
        "bullet",
        "转化一：纸质试卷 → 可共享的专业课题库。AI 完成切页识别、抽取答案与解析、跨页断题合并、卷内去重与题库查重，教师只做校对与勾选。",
    ),
    (
        "bullet",
        "转化二：作答记录 → 可执行的学情数据。把每一次作答当成一次观测，按时间重放计算掌握度与遗忘曲线，让学情从报表变成依据。",
    ),
    (
        "bullet",
        "转化三：学情数据 → 下一轮科学练习。按记忆模型排期，薄弱知识点就是下一轮练习的入口。",
    ),
    (
        "p",
        "三个转化串成一条链路：出题 → 审批 → 组卷 → 刷题 → 学情 → 再练。这条闭环已经在真实教学场景中跑起来。",
    ),
    ("h2", "3. 建设目标与建设内容"),
    (
        "p",
        "建设目标是为中职师生与学校提供一套自主可控、可复制推广的跨端解决方案。建设内容包括三端（网页端面向教师与管理，"
        "Windows 与 Android 客户端面向学生）、一套题库治理机制、一条教学与学习闭环。三端共用同一份设计稿、同一套后端接口、"
        "同一份数据，功能、界面与数据保持一致。",
    ),
    ("h2", "4. 技术路线与系统架构"),
    (
        "p",
        "系统按五层组织：用户端是教师浏览器、Windows 客户端与 Android 客户端；接入与外部是全球加速与反向代理、国产大模型服务；"
        "应用层是 Next.js 全栈网页端与 Flutter 跨端客户端；数据与存储是 Supabase 与 PostgreSQL、对象存储；"
        "交付与可观测是云端托管部署、自动化流水线与错误上报埋点。算法侧另有站内“软件架构讲解”分组，"
        "用可缩放、可平移的画布讲解架构与人员层级、算法说明与科学抽题动画。",
    ),
    ("h2", "5. 研发组织与工作流程"),
    (
        "p",
        "项目按互联网企业完整研发路径推进，设置项目经理、UI 设计师、全栈开发工程师、移动端开发工程师、测试工程师与运维工程师，"
        "一人多岗、角色到人。测试由“开发自测 + 自动化回归 + 集成验收”三层完成，重复用例与回归由自动化脚本承担、重点路径人工复核；"
        "运维由“流水线自动化 + 模块负责人日常运维 + 发布协调”共同完成。",
    ),
    (
        "p",
        "各岗位靠交付物衔接，而不是口头传话：需求文档 → 可行性评审（不合理需求当场退回修改）→ 原型与设计稿（开发按标注 1:1 还原）"
        "→ 接口联调（三端核对同一份数据）。研发闭环分七步：需求评审、原型与设计稿、前后端实现、开发自测、接口联调、集成验收、发布上线；"
        "代码统一进版本管理，缺陷回退开发重测，通过门禁才进入构建；线上报错自动上报，纠错、申诉与使用反馈回流为下一轮需求。",
    ),
    (
        "p",
        "团队协作上，成员之间以交付物与评审衔接。攻克题库治理难题时团队曾出现路线分歧，随即召开会议逐条对比各方案的适用场景与风险，"
        "最终形成兼顾稳定性与效率的融合方案，并沉淀为团队的决策机制；出现故障环节时由相关岗位配合排查，成员可交替分工与讲解、互相补台。"
        "职业素养上坚持把简单动作做到极致：同一流程反复调试、参数与口径反复核对，严格按标准与规范执行；"
        "安全上以行级权限、最小授权与个人信息保护设计守住数据边界。",
    ),
    ("h2", "6. 标准与规范依据"),
    (
        "p",
        "需求、设计、实现、测试与发布参照 GB/T 8566-2022《系统与软件工程 软件生存周期过程》与 GB/T 8567-2006"
        "《计算机软件文档编制规范》组织；测试依据 GB/T 38634-2020《系统与软件工程 软件测试》与 GB/T 25000.51-2016 执行，"
        "并按 GB/T 9386-2008 形成测试计划、测试用例与测试报告；安全与个人信息保护按 GB/T 22239-2019 与 GB/T 35273-2020 设计。",
    ),
    ("h1", "二、技能要点"),
    ("h2", "1. 需求分析与界面设计"),
    (
        "p",
        "把教师与学生的真实教学需求整理成需求文档，组织设计、前端、后端与移动端共同做可行性评审；按需求文档产出原型与设计稿并定义设计系统，"
        "上传协作平台标注，开发按标注 1:1 还原。设计稿与代码约定统一口径（间距、字号、颜色、状态），保证三端界面一致。",
    ),
    ("h2", "2. 网页端全栈开发"),
    (
        "p",
        "使用 Next.js 构建全栈网页端：服务端渲染与服务端动作承担数据读取与写入，组件体系覆盖题库、组卷、审批、阅卷、学情、"
        "复习资料与管理台；试卷导出采用自排版并内嵌中文字体子集，与浏览器打印并存；列表、筛选与分页口径统一，"
        "薄弱知识点排序、掌握分布等统计口径与数据库保持一致。",
    ),
    ("h2", "3. 移动端跨平台开发"),
    (
        "p",
        "使用 Flutter 一套代码同时构建 Windows 与 Android 客户端：统一路由与状态管理，窄屏自动降级按钮形态，桌面端支持键盘快捷键。"
        "草稿纸是本项目的典型难点：用 CustomPainter 只负责绘制、不持有状态，手指移动时只推重绘信号而不触发重建；"
        "用二次贝塞尔曲线经过相邻采样点中点磨平采样锯齿；用双栈实现撤销与重做，落新一笔即清空重做栈；"
        "笔迹按题号独立保存（练习按题目编号、考试按卷面项编号），不落盘、不上云；两个组件测试文件共 14 条断言钉住行为。",
    ),
    (
        "p",
        "此外，考试与练习的未交作答跨设备同步，换设备或重开软件都能接着答；考试离开页面会暂停计时，用时按“总时长 − 剩余”计算；"
        "客户端按 60 秒心跳登记登录设备，被下线后约一分钟内本地登出。",
    ),
    (
        "imgrow",
        [(SHOT_DIR / out, cap) for _src, out, cap, _crop in ANDROID_SHOTS[:3]],
        5.0,
    ),
    ("h2", "4. 数据与后端"),
    (
        "p",
        "后端基于 Supabase 与 PostgreSQL：权限以行级安全策略与安全定义者函数下推到数据库，页面只做展示；"
        "掌握度计算与权限校验在同一函数内完成，无权访问直接抛出权限错误，页面据此渲染“无权查看”而不是当成故障。"
        "数据库以 174 次迁移持续演进；解析任务与试卷保存使用租约与乐观锁，冲突统一返回可识别的冲突码且不重试，避免占满连接池；"
        "交卷幂等，阅卷认领使用行锁与条件更新，防止两位教师互相覆盖同一份答卷。",
    ),
    ("h2", "5. 算法"),
    (
        "p",
        "抽题由两套成熟算法合成一份计划：间隔重复调度器（FSRS-6）为每道题记录稳定性、难度与可提取性，回答“什么时候会忘”；"
        "贝叶斯知识追踪（BKT）把每次作答当成一次观测，用贝叶斯规则更新“已掌握”的后验概率，回答“到底会不会”。"
        "计划配额为新题保底 40%、到期复习 30%、已掌握最多 10%，其余按薄弱、最近发展区与信息增益补位；"
        "当天练过的题不再推送，最长 180 天必再到期；提供均衡、薄弱、复习、挑战四种模式，每道题附带可解释的推荐理由。",
    ),
    (
        "p",
        "组卷侧用贪心填槽加模拟退火交换，在难度配比、知识点覆盖、曝光度、相似度与分值之间做多目标优化，"
        "分值支持按题、按空、按小问三种口径；试卷蓝图给出“题型 × 知识点 × 难度 × 分值”的覆盖矩阵，只读且不返回题目内容与答案。",
    ),
    (
        "imgrow",
        [(SHOT_DIR / out, cap) for _src, out, cap, _crop in ANDROID_SHOTS[3:]],
        5.0,
    ),
    ("h2", "6. 人工智能应用"),
    (
        "p",
        "国产大模型服务承担机械劳动与意图解析：试卷解析（切页切片、识别题型与选项、抽取答案与解析、跨页断题合并、卷内去重、与题库查重）、"
        "一句话组卷的意图解析、班级学情报告、错因诊断、讲评教案与题目审计。原则是模型不替教师做决定："
        "组卷选题与判分由确定性算法与服务端完成；查重按三档阈值给出不同措辞并允许“仅供参考”，避免把辨析题误判为重复；"
        "教师保留最终决策权。",
    ),
    ("h2", "7. 测试与质量"),
    (
        "p",
        "测试分三层：开发自测、自动化回归、集成验收；重复用例与回归由自动化脚本承担，重点路径人工复核。"
        "客户端以组件测试钉住交互行为；试卷导出在渲染真实 PDF 后抽回文字与包围盒核对，防止长题重叠与行距异常；"
        "性能坚持“先量再改”，所有优化结论都来自接近正式版的构建实测，命令与结果留有记录。",
    ),
    ("h2", "8. 工程与运维"),
    (
        "p",
        "代码统一进版本管理；提交后流水线自动执行测试与生产构建，打标签后自动打包双端安装包、校验签名、上传对象存储并生成版本清单，"
        "网页端由云端托管部署；客户端启动时读取同一份清单检查更新，并按设备处理器架构选择对应安装包。"
        "线上错误通过上报服务自动收集，纠错、申诉与使用反馈回流为下一轮需求。",
    ),
    ("h1", "三、主要成果"),
    ("h2", "1. 一套能运行的系统"),
    (
        "p",
        "三个交付端全部就绪：网页端已上线且免安装；Windows 提供安装包；Android 按设备架构拆分安装包，并在下载页标注适用设备。"
        "客户端支持登录设备管理与更新检查，被下线后约一分钟内本地登出。",
    ),
    (
        "imgrow",
        [(SHOT_DIR / out, cap) for _src, out, cap, _crop in WINDOWS_SHOTS],
        8.0,
    ),
    ("h2", "2. 一套题库治理机制"),
    (
        "p",
        "多校共建共享的治理模型解决“题从哪来、怎么共享”：在区域题库联盟内，一道题入库，各校均可组卷。"
        "两级审核解决“质量谁来把关、责任怎么追溯”：教研组长初审、区域终审专家终审，修改题目需重新走完整审批链；"
        "审批记录、操作日志、题目纠错与申诉全程留痕，题目可直接下线并保留已决记录。"
        "教师自发的小卷作为试考卷发布，不走两级审核、独立排行且不进入正式学情。",
    ),
    ("h2", "3. 一条能复现的闭环"),
    (
        "p",
        "管理线：建学校、班级、科目树、用户与任命、审批、审计、反馈与数据维护。"
        "教师线：出题或导入、提交审核、组长把关、专家评审、入库、组卷、发布试卷、学生考试、阅卷、学情与讲评、再出题。"
        "学生线：登录、选题或考试、作答、交卷判分、错题本、遗忘曲线、六轴画像、知识点追踪与科学抽题推荐、再练。"
        "三条线共用同一套题目、卷面、作答与学情数据。",
    ),
    ("h2", "4. 性能与工程指标"),
    (
        "p",
        "以下数据在接近正式版的构建中实测，帧耗时采集界面构建与光栅两条线程，包体积来自按架构拆分后的正式产物。",
    ),
    (
        "table",
        ["指标", "实测结果"],
        [
            ["滚动 200 条题库列表（482 帧）", "界面构建平均 0.8 毫秒、99 分位 5.3 毫秒，没有一帧超出 16 毫秒预算"],
            ["切题与作答", "平均 3 至 4 毫秒，仅首次构建新题偶有 20 至 30 毫秒尖峰"],
            ["答题卡重建", "复用未变化的格子后，单次重建从 3.4 毫秒降到约 1 毫秒"],
            ["首页首帧", "首帧构建从 20.3 毫秒降到 1 毫秒以内；从装配到首帧约 46 至 50 毫秒"],
            ["我的页光栅", "去掉整块透明度层后，99 分位从 17.8 毫秒降到 14.3 毫秒，40 帧测量中超预算帧为 0"],
            ["安装包体积", "按架构拆成三份，分别为 35.7 兆、32.2 兆与 37.4 兆，相比 84.4 兆的通用包减少一半以上"],
            ["图标字体", "构建时自动裁剪，1.65 兆的图标字体只保留 27 千字节"],
            ["单题 PDF 生成", "首次 190 毫秒，缓存后 65 毫秒"],
        ],
    ),
    ("h2", "5. 应用成效"),
    (
        "p",
        "应用价值按四层表达：第一层技术可行性，三个交付端都有完整构建，测试在开发与测试环境全部通过；"
        "第二层场景适应性，在真实机房电脑与学生手机上跑通，真正做到把题库装进口袋；"
        "第三层用户采纳度，已有 10 所学校、180 名用户、314 份交卷、4883 次练习在真实教学中产生；"
        "第四层推广复制性，网页端免安装、双端可用，多校加入即形成联盟，一所学校也能自建自用。",
    ),
    ("h2", "6. 经济性与可持续性"),
    (
        "p",
        "传统方案要自购服务器、自建机房、配专职运维；本方案全程云托管，学校零服务器投入、零专职运维，一套系统顶三套。",
    ),
    (
        "table",
        ["成本项", "传统方案（10 校各建一套 · 自建机房）", "本方案（区域一套 · 云托管）"],
        [
            ["设备投入", "18.5 万/校，合计 185 万", "0（零机房、零折旧、零电子废弃物）"],
            ["人工成本", "10.8 万/校·年，合计 108 万/年", "2.4 万/年（0 名专职运维）"],
            ["维护费用", "4.2 万/校·年，合计 42 万/年", "0.65 万/年（云服务按量 + 域名）"],
            ["首年合计", "约 335 万", "约 3.1 万"],
            ["新增 1 校（按现网平均 18 人）", "约 33 万", "约 3100 元/年"],
            ["人均年成本", "约 1.9 万元/人", "约 172 元/人"],
            ["投入回收期", "—", "约 2 个月"],
        ],
    ),
    (
        "p",
        "首年投入从约 335 万降到约 3.1 万，降幅约 99%；按 10 校每年约 80 套卷、手录 1 人天一套测算，每年节省约 24 万元。"
        "可持续性分三轴：环境上云托管、无自购硬件、无耗材；经济上代码可复制、多校分摊成本、题源持续积累成资产；"
        "社会上优质资源共享促进教育公平、教师减负、学生个性化学习。",
    ),
    ("h2", "7. 育人价值"),
    (
        "p",
        "对学生，刷题从盲目变科学：有题可练、错题可复盘、画像知道差在哪里；对教师，重复劳动变成自动化，经验判断变成数据辅助；"
        "对学校，优质题源跨校共享，教研从口头变成可追溯。",
    ),
    ("h2", "8. 知识产权"),
    ("p", "本项目已取得软件著作权。"),
    ("h1", "四、项目创新"),
    (
        "bullet",
        "国产 AI 题源生产线：把一套卷从“一天”压到“几分钟”。教师把纸质卷扫描成文件，AI 接管切页、识别、抽取答案与解析、"
        "跨页合并、去重与查重，教师只做校对与勾选。",
    ),
    (
        "bullet",
        "多校共建共享的题库治理模型：让好题在一道题的粒度上跨校流动，一道题入库、联盟内各校可组卷，杜绝各校重复命制同一知识点。",
    ),
    (
        "bullet",
        "两级质量把关、责任追溯到人：初审加终审，改题重审，审批与纠错全程留痕，题目可直接下线并保留已决记录。",
    ),
    (
        "bullet",
        "学情数据回到人：掌握度不是正确率，而是把每次作答按时间重放算出的概率；学生能看到六轴学习画像、遗忘曲线与错题本，"
        "知道自己差在哪里、每道题为什么错。",
    ),
    (
        "bullet",
        "今天该练哪道题由算法决定：每道题都记一份“什么时候会忘”的状态，到期才复习；配额与排期铁律解决了传统题库千人一面、"
        "反复刷已会题目、该复习的没复习的问题，且每道题附带可解释的推荐理由。",
    ),
    (
        "bullet",
        "智能组卷：模型只解析意图、不选题，求解交给本地模拟退火加贪心；分值支持按题、按空、按小问三种口径，组好一键导出标准试卷。",
    ),
    (
        "bullet",
        "跨端一致与工程化交付：同一份设计稿、同一套接口、同一份数据，三端功能、界面与数据一致；草稿纸、跨设备续答、"
        "按架构分包与自动更新等细节按“先量再改”落地。",
    ),
    ("h1", "五、推广与后续计划"),
    (
        "p",
        "推广上，网页端免安装，双端安装包按设备架构分发，一所学校可自建自用，多校加入即形成联盟。"
        "后续将继续把题源生产做得更稳、把学情闭环做得更细、把工程与治理做得更可复制，"
        "让这套系统成为更多学校、更多教师、更多学生用得起来的教育基础设施。",
    ),
    ("h1", "附录：术语与指标口径"),
    (
        "bullet",
        "FSRS-6：间隔重复调度器，为每道题记录稳定性、难度与可提取性，用于判断“什么时候会忘”。",
    ),
    ("bullet", "BKT：贝叶斯知识追踪，把每次作答当成一次观测，更新“已掌握”的后验概率。"),
    ("bullet", "掌握度：按时间重放作答算出的概率，不等于正确率。"),
    (
        "bullet",
        "六轴画像：掌握力、准确率、勤奋度、进步力、知识面、稳定性，各轴有独立的数据窗口与给分门槛。",
    ),
    ("bullet", "配额：新题保底 40%、到期复习 30%、已掌握最多 10%，当天练过的题不再推送。"),
    (
        "bullet",
        "接近正式版的构建：用于性能实测的构建，帧耗时分别采集界面构建与光栅两条线程。",
    ),
    ("bullet", "安装包按架构拆分：按设备处理器架构分别打包，用户只下载自己架构的那一份。"),
]

# ── 排版工具 ───────────────────────────────────────────────────────────
def _set_run(run, size=10.5, bold=False, color=TEXT, italic=False):
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.italic = italic
    run.font.color.rgb = color
    run.font.name = FONT_LATIN
    rpr = run._element.get_or_add_rPr()
    rfonts = rpr.find(qn("w:rFonts"))
    if rfonts is None:
        rfonts = OxmlElement("w:rFonts")
        rpr.append(rfonts)
    rfonts.set(qn("w:ascii"), FONT_LATIN)
    rfonts.set(qn("w:hAnsi"), FONT_LATIN)
    rfonts.set(qn("w:eastAsia"), FONT_EA)


def _para(doc, text="", size=10.5, bold=False, color=TEXT, before=0, after=6,
          spacing=1.45, align=None, indent=None, italic=False):
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.space_before = Pt(before)
    pf.space_after = Pt(after)
    pf.line_spacing = spacing
    if align is not None:
        p.alignment = align
    if indent is not None:
        pf.left_indent = Cm(indent)
    if text:
        _set_run(p.add_run(text), size=size, bold=bold, color=color, italic=italic)
    return p


def _shade(cell, hex_color):
    tcpr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), hex_color)
    tcpr.append(shd)


def _table_borders(table, hex_color=HEX_LINE):
    tbl_pr = table._tbl.tblPr
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        el = OxmlElement(f"w:{edge}")
        el.set(qn("w:val"), "single")
        el.set(qn("w:sz"), "4")
        el.set(qn("w:space"), "0")
        el.set(qn("w:color"), hex_color)
        borders.append(el)
    tbl_pr.append(borders)


def _no_borders(table):
    tbl_pr = table._tbl.tblPr
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        el = OxmlElement(f"w:{edge}")
        el.set(qn("w:val"), "nil")
        borders.append(el)
    tbl_pr.append(borders)


def _keep_together(table):
    for row in table.rows:
        for cell in row.cells:
            for p in cell.paragraphs:
                p.paragraph_format.keep_together = True


def _add_table(doc, header, rows):
    table = doc.add_table(rows=1, cols=len(header))
    table.style = "Table Grid"
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    _table_borders(table)
    for idx, text in enumerate(header):
        cell = table.rows[0].cells[idx]
        _shade(cell, HEX_HEAD)
        p = cell.paragraphs[0]
        p.paragraph_format.space_before = Pt(3)
        p.paragraph_format.space_after = Pt(3)
        p.paragraph_format.line_spacing = 1.2
        _set_run(p.add_run(text), size=9.5, bold=True, color=BRAND)
    for row in rows:
        cells = table.add_row().cells
        for idx, text in enumerate(row):
            p = cells[idx].paragraphs[0]
            p.paragraph_format.space_before = Pt(3)
            p.paragraph_format.space_after = Pt(3)
            p.paragraph_format.line_spacing = 1.25
            _set_run(p.add_run(text), size=9.5, color=TEXT)
    _keep_together(table)
    _para(doc, "", after=4)
    return table


def _image_cell(cell, path: Path, width_cm: float, caption: str):
    p = cell.paragraphs[0]
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(2)
    p.paragraph_format.space_after = Pt(2)
    p.add_run().add_picture(str(path), width=Cm(width_cm))
    cap = cell.add_paragraph()
    cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
    cap.paragraph_format.space_before = Pt(2)
    cap.paragraph_format.space_after = Pt(6)
    cap.paragraph_format.line_spacing = 1.15
    _set_run(cap.add_run(caption), size=8.5, color=MUTED)


def _image_row(doc, items, width_cm):
    table = doc.add_table(rows=1, cols=len(items))
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    _no_borders(table)
    for idx, (path, caption) in enumerate(items):
        _image_cell(table.rows[0].cells[idx], path, width_cm, caption)
    _para(doc, "", after=2)
    return table


def _footer_page_number(section):
    p = section.footer.paragraphs[0]
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = p.add_run()
    _set_run(run, size=9, color=MUTED)
    fld_begin = OxmlElement("w:fldChar")
    fld_begin.set(qn("w:fldCharType"), "begin")
    instr = OxmlElement("w:instrText")
    instr.set(qn("xml:space"), "preserve")
    instr.text = "PAGE"
    fld_end = OxmlElement("w:fldChar")
    fld_end.set(qn("w:fldCharType"), "end")
    run._r.append(fld_begin)
    run._r.append(instr)
    run._r.append(fld_end)


def build() -> Path:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    prepare_images()
    doc = docx.Document()

    section = doc.sections[0]
    section.page_width = Cm(21.0)
    section.page_height = Cm(29.7)
    section.top_margin = Cm(2.2)
    section.bottom_margin = Cm(2.2)
    section.left_margin = Cm(2.2)
    section.right_margin = Cm(2.2)
    _footer_page_number(section)

    normal = doc.styles["Normal"]
    normal.font.name = FONT_LATIN
    normal.font.size = Pt(10.5)
    normal.element.rPr.rFonts.set(qn("w:eastAsia"), FONT_EA)

    # 标题区
    _para(doc, EYEBROW, size=9.5, color=MUTED, after=4, spacing=1.2)
    _para(doc, TITLE, size=20, bold=True, color=BRAND, after=2, spacing=1.15)
    _para(doc, SUBTITLE, size=13, bold=True, color=TEXT, after=10, spacing=1.2)
    lead = _para(doc, "", after=12, spacing=1.5)
    _set_run(lead.add_run(LEAD), size=10.5, color=TEXT)
    pPr = lead._p.get_or_add_pPr()
    borders = OxmlElement("w:pBdr")
    left = OxmlElement("w:left")
    left.set(qn("w:val"), "single")
    left.set(qn("w:sz"), "18")
    left.set(qn("w:space"), "8")
    left.set(qn("w:color"), HEX_BRAND)
    borders.append(left)
    pPr.append(borders)
    lead.paragraph_format.left_indent = Cm(0.3)

    for block in BLOCKS:
        kind = block[0]
        if kind == "h1":
            _para(doc, block[1], size=14, bold=True, color=BRAND, before=14, after=6, spacing=1.2)
        elif kind == "h2":
            _para(doc, block[1], size=11.5, bold=True, color=TEXT, before=8, after=4, spacing=1.2)
        elif kind == "p":
            _para(doc, block[1], size=10.5, color=TEXT, after=6, spacing=1.45)
        elif kind == "bullet":
            p = _para(doc, "", after=5, spacing=1.45, indent=0.6)
            p.paragraph_format.first_line_indent = Cm(-0.6)
            _set_run(p.add_run("· "), size=10.5, bold=True, color=BRAND)
            _set_run(p.add_run(block[1]), size=10.5, color=TEXT)
        elif kind == "table":
            _add_table(doc, block[1], block[2])
        elif kind == "imgrow":
            _image_row(doc, block[1], block[2])

    doc.save(DOCX_PATH)
    return DOCX_PATH


if __name__ == "__main__":
    path = build()
    print(f"已生成：{path}")
