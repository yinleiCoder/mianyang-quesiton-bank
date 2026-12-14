<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## 品牌、Lottie 与熊猫插画（2026-12-01；logo 2026-12-02 换成「职教高考联盟」）

用户这一轮要求：换「爱心熊猫」logo、网站也接入动画、空状态/404/加载用熊猫与 Lottie 增色。
（2026-12-02 起 logo 再换成「职教高考联盟」：深蓝/钢蓝字形 + 米色几何圆角底。）

- **logo 唯一源**：`docs/软件logo/职教高考联盟.svg`，已原地覆盖 `public/mianyang.svg`
  （Flutter 侧是 `mianyang_quiz/assets/mianyang.svg`，两份逐字节一致）。
  新 logo 自带米色几何圆角底，4 个页面内 logo **直接展示原图**，不再垫白色圆角底板
  （旧爱心熊猫是黑色描边，才需要浅色底衬）。
  源图 viewBox 是 1026×1028（不是 1024 见方），生成脚本会先等比归一，别假定尺寸。
- **图标生成**：`node scripts/build-brand-icons.mjs`（sharp，已随 Next 装进 node_modules）
  读 `public/mianyang.svg`，生成 `mianyang_quiz/assets/app_icon.png`（1024 白底圆角、10% 边距）、
  `app/favicon.ico`（16~256 六档）、`app/icon.svg`（原图复制）、`app/apple-icon.png`。
  网页三件产物直接用原图铺满；只有 app_icon.png 加白底板与 10% 边距，那是给 Android
  自适应图标留安全区的（108dp 画布只有中间 72dp 一定可见）。
  ⚠ 拼接底板 SVG 时根节点必须保留 `xmlns:xlink` 与 `fill="none"`：旧「职教」源图里
  有 `<use xlink:href>` 和只描边、不写 `fill` 的路径，漏掉前者 XML 解析失败，
  漏掉后者那些路径会被填成黑色。以后换图同样要防这两种情况。
  改了 logo 就跑一次；Flutter 端再跑 `dart run flutter_launcher_icons`。
- **Lottie（网站）**：`components/lottie-illustration.jsx` 是唯一入口。
  它是客户端组件，用 `next/dynamic(..., { ssr:false })` 加载 `lottie-react`，
  JSON 运行时 `fetch`（模块级 Promise 缓存），**不要把动画 JSON import 进 JS chunk**。
  资源在 `public/lottie/`，文件名一律 ASCII：`empty.json`（没有数据）、`waiting.json`（等待）。
  只放装饰位置（空状态、404、路由加载骨架）；不要把数据卡片改成循环动画。
- **空状态**：`components/empty-state.jsx` 默认渲染 `empty.json`；传
  `illustration={<PandaIllustration name="..." />}` 可换成熊猫，传 `illustration={false}`
  回到中性图标（密集管理表格用）。
- **熊猫 SVG**：12 张在 `public/panda/`（ASCII 名），名称映射在
  `lib/panda-illustrations.js`，组件是 `components/panda-illustration.jsx`（服务端 `<img>`）。
  不要直接写 `/panda/xxx.svg` 路径。
  ⚠ 其中 `excited/tongue/joyful` 原来靠 `<style>` 的 class 填色；**flutter_svg 不认
  CSS 选择器**，客户端那三份会整只画成黑色（2026-12-01 签到弹窗）。两边已内联 `fill`，
  换图后跑 `node mianyang_quiz/tool/flatten_svg_css.mjs mianyang_quiz/assets/svgs public/panda`，
  客户端有 `test/widgets/app_panda_assets_test.dart` 兜底。
- **404**：`app/not-found.jsx` + `app/(app)/not-found.jsx` + `components/not-found-content.jsx`
  （此前没有自定义 404，是 Next 默认页）。
- 验证：`npm run build`（只跑一次，确认有真实路由表）→ `npm run dev` 手测
  `/不存在的路径`、任意空列表页、`/login` 与深色主题 logo；网络面板不应出现
  910KB 的首页签到展览 JSON（网站没有签到/练习页，不复制它）。

## 查重（2026-09-29 接入界面）

引擎早就写好了（0035 的 `import_find_similar`，那个迁移自己标了「v1 未接 UI」），
底层一应俱全：`pg_trgm`、`question_versions.search_text` + GIN 索引、
`question_search_text()` 在建草稿/编辑/导入时都维护、`import_job_items.content_hash`
（`md5(题干 || '|' || 答案)`）写入时算好。缺的只是把结果给到人看。

### ⚠ 阈值 0.55 **不能**直接当"疑似重复"

2026-09-29 拿线上 **380 道已发布题**跑了全部 **72,010 个配对**：`>0.55` 的只有 9 对，
**其中真重复只有 2 对**（都是同题换了个空位写法：`______` vs `( )`）。

其余 7 对是**同一知识点、不同侧面的辨析题**，包括刻意配成一对的：

```
0.563  在单元格中输入数字时，Excel 自动将它左对齐。
       在单元格中输入文本时，Excel 自动将它右对齐。      ← 恰好互为反面
0.789  …对 C3 和 D4 的行地址绝对引用，列地址相对引用
       …对 C3 和 D4 的列地址绝对引用，行地址相对引用      ← 恰好互为反面
```

**在 0.55 上直接报「疑似重复」，会把这类题判死，还会把审核人训练成"这提示一律忽略"**
——那比不做查重更糟。所以两处界面都**分档**，低档明确写「供参考」而不是「疑似重复」：

| 档 | 阈值 | 界面措辞 |
|---|---|---|
| 高度相似 | ≥0.85 | 多半是同一道题换了个写法，请对照后再决定 |
| 较相似 | ≥0.70 | 同一知识点的辨析题也会落在这一档，**不一定是重复** |
| 供参考 | 0.55~0.70 | 这个区间大多是辨析题，是正常的 |

### 三个入口，口径必须一致

| 场景 | 实现 | 落点 |
|---|---|---|
| AI 解析导入 | `import_find_similar(p_job_id)`，**一次问整个任务**（已按相似度降序，同一 item 首条即最优） | `components/import/import-preview.jsx` |
| 手动录入 | `find_similar_questions(p_content)`（0081 新增，不绑 job、守卫是 `is_teacher()`、题干短于 8 字直接返回空） | `components/questions/question-editor.jsx`，防抖 600ms |
| 卷内重复 | 同页：`import-pipeline.js` 的 `dup_in_job`（**丢**掉后出现的）；跨页：预览页**客户端**算（**只标不丢**） | 各自 |

改任何一个的判据之前，先看另一个——"AI 导入提示、手动录入不提示"会让人不知道该信哪个。

### 两个刻意的行为

- **查重失败不挡流程**：导入预览里 RPC 报错只弹一句提示；手动录入里**静默**。
  它是辅助信息，不参与"能不能存"的判断。
- **跨页重复不落库**：预览页客户端算的，换视图看不到。**没有**改
  `import_save_page`（线上 5300 字的解析主链路），为一条提示改它风险不成比例。
  代价是它只是审核时的提示——而那正是它要起作用的地方。

## 试卷导出 PDF（2026-10-08 完成）

网页端能直接**下载**一份试卷 PDF（自己排版、内嵌字体），与原来的「浏览器打印 → 另存为」
两条出口并存。方案与踩过的四颗雷写在 `docs/paper-pdf-export-design.md`，**改这块之前先读那份**。

三条最容易复发的：

- **卷面排版有两份实现**：`components/papers/paper-sheet.jsx`（网页/打印）与
  `components/papers/paper-pdf-document.jsx`（react-pdf）。改一个必须改另一个，否则
  下载到的 PDF 会慢慢和网页上看到的不是同一张纸。
- **字体里 U+002D 的字宽是 0**（`scripts/build-cjk-subset.mjs` 故意做的，为了让断行处
  引擎自动插的连字符隐形）。所以正文里的连字符必须走 `printableText()` 换成 U+2011，
  直接写 `-` 会印不出来。
- **`render` 回调 + `lineHeight` = 文字消失**（页脚踩过）。页脚只能挂在 Page 直下，
  Page 上不能写 lineHeight（行距挂在正文包装层）。
- **取图要用 `mediaUrl(key, { raw: true })`**，不能直接用默认档：默认档会转 webp，
  而 react-pdf 不认 webp，整份导出会挂（不是那一张图降级）。`lib/pdf-prep.js` 另外按
  魔术字节嗅探兜底，认不出来的图退化成一行说明文字。

自检：`npm run test:pdf`（在 node 里渲染真 PDF 再用 pdfjs 抽回文字与文字包围盒核对，
含「长复合题不重叠」回归）；浏览器端用 `/dev-pdf-export` 与 `/dev-approval-flow`
两个夹具页（都不需要登录）。

### 2026-10-27 修的两颗雷（打印重叠 / 行距）

- **`wrap={false}` 的题项高过一整页 = 溢出重叠**：react-pdf 只打一句 `console.warn`，
  PDF 照样生成，纸上后一题会画在前一题上面（真实的材料分析题 + 图 + 5~6 个小问就会超）。
  `lib/pdf-prep.js` 的 `canKeepTogether()` 先估高度，超过 700pt 就不给 `wrap={false}`；
  回归在 `npm run test:pdf` 的「长复合题」一组（同时抓警告与文字包围盒）。
- **无单位 `lineHeight` 乘的是"处理这条样式时能看到的 fontSize"**：只写在 View 上、
  没写 fontSize 时乘的是默认 18 而不是继承的 10.5 —— 行距 28.8pt，一本卷子印出 28 页。
  `S.body` 必须同时写 `fontSize: 10.5` 与 `lineHeight: 1.6`。
- **网页打印的 A4 版式**在 `app/globals.css` 的 `@media print`：`@page size A4 portrait`、
  上下 18mm / 左右 16mm、页码走 `@bottom-center` 的 `counter(page)/counter(pages)`
  （Chrome 131+ 支持，其余浏览器整块忽略），并强制 `body { display: block }`
  —— 屏幕上的 body 是 flex，跨页的 flex 子项曾是重叠来源。

## 教学动画空间（做过，2026-10-09 掐掉了）

前后两版都撤了，**别再建**：

1. 先做的是"教师在站内用 Remotion 写动画、浏览器渲染、走两级审批"（沙箱 + AI 写代码 +
   esbuild 构建 + 三个 npm 包 + 一张源码表），做完 M0-M4 之后用户判断"制作放本站加大了复杂度"。
2. 改成"上传视频 + 播放"之后，用户又决定**整个功能不要了**。

代码、路由、侧栏入口、`PURPOSES.animation`、设计文档都已删除。
**数据库里 `teaching_animations` / 它引用的那几张表和 OSS 上的视频还在**（删表不可逆，
且删完 OSS 上的文件会变成孤儿），要清的话单独说。

留两条将来若重做会立刻用到的结论（原设计文档已删，记在这里）：

- **AI 生成的代码绝不能同源执行** —— `@supabase/ssr` 的会话 cookie **不是 httpOnly**
  （浏览器端直接读写 `document.cookie`），任何同源脚本都能读走登录态。真要执行外部代码，
  唯一可行的载体是 `sandbox="allow-scripts"` 的不透明源 iframe（不给 allow-same-origin）。
- 那种 iframe 里 **CSP 的 `'self'` 不匹配**（规范明写），所以只能加载内联脚本；
  `type="module"` 与 `fetch()` 全被 CORS 拦。而且里面 **`window.localStorage` 是抛异常、
  不是 `undefined`**（`typeof` 也救不了）。

## 复习资料：zip 上传 + 下载按钮（2026-10-12）

- **zip 只对资料区开放**（`lib/media-spec.js` 的 `MATERIAL_ONLY_TYPES`），题库附件那份清单里没有它。
  三个 mime 必须都收——`application/zip`（macOS/Linux）、**`application/x-zip-compressed`
  （Windows 上 Chrome/Edge 报的是这个）**、`application/x-zip`。少收一个，就成了"同一份压缩包
  换个系统传不上来"，而报错只说"不支持该类型"，很难自查到是系统差异。
- **下载走 `/api/materials/download`（302 到签名地址），不是直开 OSS 公网地址**：只有带签名的
  请求 `response-content-disposition` 才生效，而它决定存下来的文件名是《标题.pdf》还是一串 uuid；
  顺带在服务端把 download_count +1。**别改成"服务端转发一遍"**——单份上限 2GB，
  那等于把全市的下载流量压在 Next 函数上（还白多一跳：OSS 在成都、函数在香港）。
- ⚠ **OSS 子资源的值有两副面孔**：URL 里要 `encodeURIComponent` 之后的，**签名串里必须是原文**
  （两处都编码 = SignatureDoesNotMatch，2026-10-12 实测才定下来）。见 `lib/oss-sign.mjs` 的 `ossSignedUrl`。
  文件名口径（洗非法字符 + 用 objectKey 的扩展名补后缀）在 `lib/materials.js` 的 `materialFileName`，
  与 Flutter 端 `material_brief.dart` 的 `suggestedFileName` 逐条一致，改一处要改另一处。

## 客户端下载：双端都由浏览器直连 OSS（2026-10-29 起）

GitHub release 资产国内直连不可用；自家成都 OSS 快。**gh-proxy 已停用**
（2026-10-27 用户拍板：太慢），网页端 `NEXT_PUBLIC_GH_PROXY` 与客户端 `Env.ghProxy`
都已删除。APK 与 Windows 唯一的区别是：阿里云不让 `.apk` 这种"长相"从默认域名出去，
所以 APK 在桶里存 `.bin` 副本，由**浏览器**取回后改名存盘。

### 阿里云发不了 .apk（三条判据，2026-10-27 逐条实测）

阿里云默认域名（`*.aliyuncs.com`）回 400 `ApkDownloadForbidden`，下面三条命中任意一条
就挡，**带签名的地址也一样挡**：

1. 对象 key 以 `.apk` 结尾；
2. 响应的 `Content-Type` 是 `application/vnd.android.package-archive`；
3. `Content-Disposition` 里的文件名以 `.apk` 结尾。

绑定自定义域名要求大陆 ICP 备案（`myquiz.cn` 没有有效备案），短期走不通。
浏览器这边也别指望擦边写法：`filename="…apk."` 在 Chrome 里会存成 `…apk_`（实测）。

### 服务端补文件名也走不通（2026-10-29 实测）

`/api/client/download` 那条转发路由上线后**对任何人都是 502**：Vercel 香港函数（hkg1）
连不上成都 OSS —— 连接稳定地在 ~10 秒后超时（undici 的 connect timeout），而同一个
部署的**构建环境**却能取到清单。更隐蔽的是 `/download` 的服务端 ISR 重新生成也会失败，
版本号与 SHA 列表会静默消失。`preferredRegion` 在 Next 16 已废弃（Vercel 只认
`auto|global|home`），换不了区域。**别再写服务端转发 OSS 的下载路由。**

### 解法：`.bin` 副本 + 浏览器改名

- 发布脚本把每个 APK **另存一份** `client/dist/<资产名>.bin`（`application/octet-stream`、
  不带 `Content-Disposition`，三条都不命中）。口径在客户端仓库
  `tool/upload_to_oss.mjs` 的 `ALIAS_PREFIX`，网页端镜像在 `lib/client-assets.mjs` 的
  `clientApkAliasKey`——改一处必须改另一处。
- **下载在浏览器里完成**：`components/download/apk-download.jsx` 用 `fetch` 直连 OSS
  （桶的 CORS 必须放行本站的 GET，见 `scripts/oss-cors.mjs`），读成 Blob 后
  `<a download="<资产名>">` 存盘。文件名只能这样给——跨源链接的 `download` 属性、
  302 跳转过去都会被浏览器忽略（实测）。
- 代价：整包在内存里过一遍（约 32MB）。换来的是国内用户直连成都 OSS 的速度，
  以及完全不依赖中间服务器；失败时给 `.bin` 直链兜底。
- 清单里 APK 的 `url` 指向 `https://myquiz.cn/download/apk?name=<资产名>&v=<tag>`：
  这是**自动下载落地页**（加载即触发上面的流程），给已安装客户端的「去下载」用。
  **旧客户端不用重发版**，清单改掉就生效。Windows 资产仍是 OSS 直链。
- `/api/client/download` 留作**过渡期 302**：v2.9.2 的清单还指着它，部署后老客户端
  会被送到落地页（302 不碰 OSS，所以在连不上 OSS 的函数里也能用）。清单回填后
  只剩收藏的旧链接会来。
- `/download` 页整体挪到客户端组件（`components/download/download-page-client.jsx`）：
  清单也由浏览器取，避开上面那个"服务端读 OSS 会失败"的坑；页面因此是纯静态。

### Android 安装包发哪个 ABI（2026-11-02 定案，2026-11-23 改成三份并列）

**下载页把三个 ABI 全部列出来**（`lib/client-assets.mjs` 的 `APK_VARIANTS`）：
arm64-v8a 置顶、高亮为「推荐」，32 位与模拟器各配一句适用设备说明与独立下载按钮。
资产名与更新口径没变：推荐/默认仍是 `mianyang_quiz-android.apk`（arm64-v8a）。

为什么不再是"一颗主按钮 + 一条 32 位兜底链接"：装错 ABI 的唯一报错是系统安装器的
一句「应用未安装」，它不指向任何一个文件；把三份并列、每份写清“给谁用”，
比让用户去猜哪颗按钮是给老手机的更可靠。三份名字都从 `APK_VARIANTS` 派生进
`APK_ALIAS_ASSETS`，落地页 `?name=` 的白名单不会漏。

⚠ **ABI 与运行时网络快慢无关**：选错的表现是**安装阶段失败**
（`INSTALL_FAILED_NO_MATCHING_ABIS` / 「应用未安装」），不是装好之后加载慢。
遇到"某机型网络慢"先查 DNS / IPv6 / TLS / 反代线路（`api.myquiz.cn` 是 Cloudflare
反代，见 `mianyang_quiz/AGENTS.md`），别先换 ABI。

两边的可装性是**不对称**的，这决定了怎么选：

| 设备 | armv7 包 | arm64 包 |
|---|---|---|
| 32 位 ARM 真机（老手机、千元机） | ✅ | ❌「应用未安装」 |
| 64 位 ARM 真机 | ✅ | ✅ |
| 64 位-only 系统（Pixel 7 起那批） | ❌ | ✅ |
| x86_64 模拟器 | ❌ | ❌ |

**为什么推荐 arm64**：armv7 的覆盖面更大（32 位 + 64 位真机通吃），但**用户反馈里
没有"装不上"这一类**——唯一的硬信号（闪退）全在 Windows，与 ABI 无关。没有证据说
32 位用户成规模，就先给**性能更好**的那份；32 位作为并列选项显式列出，不再藏。

**更新永远不会跨 ABI**：客户端的更新检查按**自己实际在跑的 ABI** 选包
（`mianyang_quiz/lib/utils/android_abi.dart`，从 `/proc/self/maps` 读出来），
所以网页端默认发哪份，都不影响"装的是 A、更新推的是 A"。

**资产名必须逐字一致**（`release.yml` 的「规整资产名」里定的）：

| 资产名 | ABI | 给谁 |
|---|---|---|
| `mianyang_quiz-android.apk` | arm64-v8a | **默认下发**：64 位真机 |
| `mianyang_quiz-android-armv7.apk` | armeabi-v7a | 32 位老设备（下载页并列列出） |
| `mianyang_quiz-android-x86_64.apk` | x86_64 | 模拟器 |

**三处必须同时改**（改一处就是"装的是 A、更新推的是 B"）：

1. 网页端 `lib/client-assets.mjs` 的 `APK_ASSET`（下载页按钮 + 落地页默认值）；
2. 客户端 `mianyang_quiz/lib/utils/android_abi.dart` 的 `assetByAbi`（ABI → 资产名）；
3. `mianyang_quiz/.github/workflows/release.yml` 的资产名映射注释与 Release 说明。

`APK_ALIAS_ASSETS` 三个名字**都要留着**：它是 `/download/apk` 落地页 `?name=` 的
白名单，而线上清单对三个名字都发过链接，漏一个，收藏的旧链接就变 404。

### 资产名、版本号与上线顺序

- **资产名两端逐字一致**（都不带版本号）：网页端 `lib/client-assets.mjs` 的
  `APK_ASSET` / `WIN_SETUP_ASSET` / `WIN_ZIP_ASSET`，与客户端仓库
  `mianyang_quiz/tool/upload_to_oss.mjs` 推上去的名字是同一套。改一处必须改另一处，
  否则页面点下去是 404。
- **版本号三处同源**：客户端构建注入的 `APP_VERSION`、`client/latest.json` 的 `tag`、
  网页端下载页显示的版本徽标都来自同一个 git tag。客户端个人资料页会显示
  「当前版本 vX.Y.Z」，更新检查与网页端读同一份清单。
- **上线顺序**：客户端打 tag → GitHub Release（留档）→
  `release.yml` 的「上传到阿里云 OSS」把 `assets/*` 推到 `client/`（APK 另带 `.bin` 副本）
  并写 `client/latest.json`（缺 `OSS_ACCESS_KEY_ID` / `OSS_ACCESS_KEY_SECRET` 直接失败，
  避免"GitHub 发了、下载页还停在旧版本"）→ 网页端 1 分钟内跟上（revalidate 60）→
  客户端启动时读同一份清单检查更新。
- ⚠ `release` job 的第一步必须是 `actions/checkout@v4`：它要执行
  `tool/upload_to_oss.mjs`。只下载 artifact 的 job 里没有这个文件
  （2026-10-21 v2.8.3 因此报 `MODULE_NOT_FOUND`；旧流程缺 secrets 时会跳过，所以一直没暴露）。
- `latest.json` 结构：`{ tag, publishedAt, assets: [{ name, size, sha256, url }] }`；
  资产 `url` 都带 `?v=<tag>` 绕开 CDN 旧缓存。
- **给已经发布的那一版补副本 / 改清单**：`node scripts/client-apk-alias.mjs`
  （只加 `.bin` 副本，随时可跑）；网页端部署**之后**再加 `--manifest` 才会改线上清单——
  脚本会先探测 `/download/apk`，没上线就拒绝，免得已装客户端拿到 404 的更新地址。
  2026-10-27 用它接过 v2.9.1；2026-10-29 用它把清单从失效的服务端路由切到落地页。
- 补历史版本（本机）：`node mianyang_quiz/tool/upload_to_oss.mjs --dir <目录> --tag vX.Y.Z`
  （`--site-base` 默认 `https://myquiz.cn`；`--public-base` 只影响 Windows 前缀），
  脚本会校验 `.bin` 副本的长度并写 latest.json。
- 2026-10-21 曾尝试把 `download.myquiz.cn` 绑到大陆 bucket，因备案问题未成功；
  Cloudflare 上还留着 TXT `_dnsauth.download` 与 CNAME `download`，不再使用时可以删掉。

## 试卷改版后的成绩：旧版成绩不迁移、不重算（2026-11-02 口径反转）

2026-10-29 曾按「发布新版时把旧交卷迁到新版、按新版答案重算」实现（0115 触发器）。
**2026-11-02 用户改口**：发布新版大多是某道题有问题，**不应该影响旧版的考试成绩**。

现在的口径：

- **发布触发器已停用**（`trg_papers_rescore_on_publish`，`tgenabled='D'`）。
  发布新版只新增版本，不迁移、不重算旧场次；旧场次留在原版本，成绩原样保留。
- **成绩榜跨版本合并，每人取最新一次官方成绩**（0118 的 `paper_leaderboard`）。
  旧版成绩保留；新版考过就以新版为准。`class_exam_results` 同样每人每卷取最新一次。
- **试题分析仍只绑定当前入库版本**（逐题分析必须对应一份卷面），旧版场次只在
  试题分析页签计为 `other_version_skipped`。
- `rescore_attempts_for_version` 保留只为手工修复，**不要再挂回发布触发器**。
- 0115 草稿期试过「一版一张榜 + 版本切换器」（`resolve_paper_version` + `p_version_id`），
  已废弃；现在不需要版本切换，也不按版本分榜。

⚠ **24年单招的数据事故**：0115 第一版草稿（先 `delete from exam_answers` 再读旧答案）
在 2026-10-29 13:14 UTC 左右把 120 场官方成绩的 7080 条作答清空并重判成 0 分；
autovacuum 在 13:15 UTC 回收了旧行，heap 里已无法恢复。只能从 Supabase 备份/PITR
恢复到 2026-10-29 13:14 UTC 之前，再按 `attempt_id` 回填 `exam_answers`/`exam_attempts`。
这次事故与 2026-11-02 的口径反转无关；反转只是为了不再发生同类迁移。

## 班级 AI 报告用学生真名（2026-11-03 口径反转）

2026-10-24 的初版把错答名单做成「学生N」编号（0088/0113 的隐私口径）。
**2026-11-03 用户明确改口**：班级 AI 报告不匿名，**直接用学生真名**。

- 迁移 `0127_class_ai_real_names.sql` 只改 `_class_ai_data` 的输出：
  `students[].label`、`options[].students`、`wrong[]`、`samples[].student`、
  `sub_samples[].student` 全部换成 `profiles.name`。
- **内部 join 仍用「学生N」label**（同名学生不会互相串数据），只有发给模型/页面的
  JSON 换真名；改名时别把内部 label 一起改掉。
- 提示词（`lib/ai-report-prompt.js`）要求模型**只使用数据里出现的姓名**，不要猜、不要编造；
  改完跑 `npm run test:ai-report`。`lib/lesson-plan-prompt.js` 允许沿用报告里的姓名。
- 旧报告会因 payload 指纹变化自动变 stale（页面提示重新生成），这是预期行为。

## 展示页与「软件架构讲解」分组（2026-11-05）

侧栏有三个分组：**导航 / 管理台 / 软件架构讲解**。最后一个只放只读展示页，
**不做角色分叉**（学生和教师也要看得见）—— 别把它并进 `管理台` 那个
`isAdmin || isSchoolAdmin` 的闸门里。

- 五项：`/showcase/architecture`、`/showcase/animation`、`/showcase/scheduler`（科学抽题算法动画）、
  `/showcase/promo`、`/showcase/algorithms`。
- 标签三处同源：`components/app-sidebar.jsx` 的 `useNavItems`、`lib/breadcrumbs.js` 的
  `SHOWCASE_PAGES`、各页 `PageHeader`。改一处要改另外两处（breadcrumbs 漏登记会让整条空白）。
- Remotion 只在浏览器里跑（`remotion` + `@remotion/player`，**没有** cli/bundler/renderer）：
  组合 → `*-video.jsx`，播放器 → `"use client"` 的 `*-player.jsx`，
  再由 `*-player-lazy.jsx` 以 `dynamic(ssr:false)` 包一层。Server Component 不能直接 import remotion。
- `components/showcase/primitives.jsx` 是两套动画共用的舞台原语（StageGrid / SceneShell /
  EnterCard / Chip / NodeCard）；动画专用原语放在各自目录下。
- **深链**：`/showcase/scheduler?scene=<id>`，章节 id 见 `lib/showcase-scheduler.js` 的
  `SCHEDULER_SCENES`。Flutter 首页四张原理卡片（`science_note.dart`）点的就是它；
  `proxy.js` 必须把查询串一起塞进登录回跳的 `next`，否则登录后落不到章节。
- 动画里的数字**不是编的**：`lib/showcase-scheduler.js` 用 `lib/practice-scheduler-reference.js`
  的 FSRS-6 / BKT 公式现算。改算法或改文案跑 `npm run test:showcase`。

顺带：`lib/algorithm-notes.js` 的 BKT / FSRS 两条与 `lib/showcase-scheduler-notes.js`
是**互相引用**关系，不要把同一段解释复制两份。

## OSS 流量与 CDN（2026-11-05：只出方案，未改代码）

方案与实测数据在 `docs/oss-cdn-optimization.md`。三条最容易复发的：

- **图片压缩早就做了**（`lib/oss-url.js` 的 `x-oss-process`），别再重复优化；
  真正的浪费是**对象没有 `Cache-Control`**，回访反复回源。
- **`myquiz.cn` 没有有效 ICP 备案**，所以阿里云 CDN 与 OSS 自定义域名都开不了。
  现在能用是因为网页在 Vercel 香港、媒体走 OSS 默认域名（都免备案）。
- **别把 OSS 挂 Cloudflare**：大陆会被调度到境外节点，且 `supabase-proxy/README.md` 已写明。
- 切 CDN 时：媒体地址只改 `NEXT_PUBLIC_OSS_PUBLIC_HOST`；
  **签名下载继续签桶自己的域名**（`app/api/materials/download/route.js:63-64`）。

## 交卷前的作答跨设备同步（2026-11-06，0144）

**考试与练习「还没交的作答」都存服务端了**，换台设备 / 关掉软件再打开都能接着答。
两条通道只装草稿，**不碰统计口径**（交卷仍写 `exam_answers` / `practice_answers`）：

| 场景 | 落点 | RPC | 客户端 |
|---|---|---|---|
| 考试 | `exam_attempts.draft_answers` | `save_exam_answers` / `get_exam_drafts` | 本机 `exam.draft.*` 兜底 + `ExamDraftBuffer`（800ms 节流） |
| 练习 | `practice_sessions.draft_answers` | `save_practice_progress`（也登记 `mode`） | `PracticeRunner`，只对批量 / 顺序模式发 |

**考试离开页面会暂停计时**（2026-11-06 用户口径，后来又明确了一次）：
`exam_attempts.remaining_ms` 冻结剩余毫秒，读考试时（`get_my_exam_attempt` /
`start_exam_attempt` 调 `_resume_exam_attempt_if_paused`）用 `now + remaining_ms`
换回一个新截止时刻。客户端只在 `ExamPage.dispose` 发一次 `pause_exam_attempt`。

⚠ 三条边界：

- **切后台 / 回前台不停表**：用户明确要求"时间依然计时"。只 flush 草稿，
  不要动 deadline；`didChangeAppLifecycleState` 里除了草稿不要加别的事。
- **恢复必须挂在读路径上**：旧客户端不会调 resume，它拿到的 `deadline_at`
  还停在暂停那一刻，倒计时一进来就归零，会**当场把卷子交掉**。
  `get_my_exam_attempt` 因此从 `stable` 改成了 volatile，别改回去。
- **用时 = 总时长 − 剩余**（`ExamClock.elapsedOf`），不能用 `now - started_at`：
  隔天回来会被算成"答了 10 小时"。

五条别再踩的：

- **逐题合并，不是整卷覆盖**：客户端只发改过的那几道，服务端 `||` 合并，空对象 = 删除该题。
  整卷覆盖会让两台设备互相盖掉对方刚写的答案。
- **考试的两份草稿按时刻合并**：本机 `exam.draftAt.<id>` 与服务端 `draft_updated_at` 比，
  本机更新才覆盖；否则服务端优先、本机只补服务端没有的题（断网时写的）。
- **考试用时不能再按墙钟差算**：`now - started_at` 会把"离开一晚上"算成答了 10 小时。
  用 `ExamClock.elapsedOf(总时长)` = 总时长 − 剩余；截止时刻缺失时才退回墙钟。
- **练习方式必须存在会话上**（`practice_sessions.mode`）：0144 之前只存在客户端，
  于是「继续练习」永远按即时练习重开——批量练习会被逐题提交，顺序讲练更违反 0090。
  开练时 `startPracticeFlow` **await** 一次 `save_practice_progress` 再进页面。
- **即时练习不走草稿通道**：它每答一题就走 `submit_practice_answer`，再存草稿是重复。
  批量（交卷前不提交）与顺序讲练（0090 一个答案都不交）才需要；它们的
  `answered_count` 由 `save_practice_progress` 按草稿数维护（首页「继续练习」卡读它）。

## AI 智能解析：图片队列 + 答案区（2026-11-06，0146）

两件事一起做的：**图片可以一次传多张**，**答案可以单独传一份**。都只改浏览器侧
（源文件仍然不上传），数据库只加两列 + 三个小函数。

### 图片：队列与切图

- 「多图」原本就有（一张 = 一页），坏在**看不见**：没有缩略图/顺序/追加，续跑时
  `rePick` 只收一张。现在 `components/import/image-queue.jsx` 管缩略图与顺序。
- **队列只在建任务之前可编辑**。页号写进 `import_job_pages` 之后再删/挪一张，
  第 7 页会静默换成另一张照片；跑批页的重选一律 `editable={false}`，只按张数校验。
- **续跑必须一次选齐**：`page_no` 是 `files` 的下标（`buildPagePayload` 的 image 分支）。
  少一张，后面每一页都错位——所以 `rePick` 在数量不足时直接拒绝，不弹确认。
- **上传的图必须切片**（`lib/image-client.js`）：宽度归一到 A4@180dpi（1489px），
  每片 ≤1.6M 像素、最多 8 片。上游会把大图缩到约 800×800，整页照片不切就是糊的
  （PDF 路径早就按同一口径切 1×2，见 `lib/pdf-client.js:194-200`）。
- 片数由 `planImageTiles` 的几何保证——**不要再写 `images.slice(0, 8)` 那种静默截断**，
  它会让页底整块看不见而界面毫无提示。
- 解码改成**按需**（选完只存 `File[]`，`tilesFor` 带 2 条缓存）：选 30 张就先把 30 份
  dataURL 全读进内存，是以前卡顿的来源。

### 答案区：答案键 + 另一份答案

- 形状：`import_jobs.answer_key`（题号 → 答案文本 + 逐页进度）与
  `import_job_items.answer_alt`（与主答案不一致的那一份）。**answer_alt 绝不进 content**——
  `import_questions_draft` 会把 content 原样抄进 `question_versions`。
- 流程：跑题目页**之前**先把答案区读成键（`parseAnswerSource`，逐页落库、`pages[]` 记成败、
  `parsed_at` 只在全部成功时打）。已解析的题目页补不回来，所以顺序不能反。
- 答案键的**文本**放进 user 消息的**最前面**（`buildAnswerKeyBlock`）：system + 答案键
  是每页共享的缓存前缀。规则写在 `ANSWER_KEY_TAIL`，`SYSTEM_PROMPT` / `USER_TAIL` /
  `PAPER_TAIL` **一个字都没改**（它们必须逐字节稳定）。
- **一切以 `ctx.hasAnswerKey` 为闸**：没有键时 `answer_source:"key"`、`answer_alt`、
  两个新 flags 一律不产生。这同时是「迁移没跑」的降级路径——老 CHECK 不会被撞。
- 冲突**只对客观题标**（选择/判断/填空）。简答题措辞不同是常态，见一条标一条，
  这个徽标很快就会被无视（同上一节「查重」的教训）。主观题仍保留两份，只是不打标记。
- 主答案默认放**答案区**那份（2026-11-06 用户选定），另一份进 `answer_alt`，
  预览页「改用这一份」走 `import_switch_item_answer`（**互换**）。
  用 `import_update_item` 代替会把另一份永久丢掉，那不是切换。
- 答案区的 Word 用 `docxBatches(doc.paragraphs, { perBatch: 40, maxChars: 8000 })`：
  答案是一行一题，默认 5 题一批会把 200 行答案切成 40 次调用。

### 三条别再踩的

- **不改 `import_save_page`**。要多写一列就用包装函数 `import_save_page_with_alts`：
  它调原函数再补一次 UPDATE，原函数的租约/幂等/人工修改守卫一条没变。
- **p_alts 的 seq 是 `p_items` 的数组下标**，不是 `it.seq`——`normalizePage` 的 seq
  赋值在去重之前，两者会错位，错位就把答案挂到别的题上。
- **新列读取要能降级**：`loadImportJob` / `loadJobItems` 读不到 `answer_key` /
  `answer_alt` 时退回旧列（`lib/import-jobs.js` 的列阶梯），`loadAnswerZoneSupport`
  探一下 0146 在不在、不在就整个隐藏答案区入口。一条辅助信息不该让整页打不开。

自检：`npm run test:import`（答案键归一/去重、`hasAnswerKey` 闸门、冲突判定、
切图几何、截断抢救）。2026-11-06 用真模型联调过：答案区 7 条全部抽出，
故意写错的那道题主答案取答案区的、AI 的进 `answer_alt` 并标 `answer_conflict`。

## AI 解析任务按教师隔离（2026-11-06，0147）

AI 智能解析的任务**绑定创建它的老师**，不同老师完全隔离（0147）。0034 当初把读放宽成
「本人 / 本校学校管理员 / 系统管理员」，0147 收回了：解析中的整卷内容、答案区和没定稿的
题目不该给同校其他人看，学校管理员与系统管理员也一样。写路径从 0035 起本来就只认创建者。

改可见性时**别只改 `import_jobs` 的策略**：`import_job_pages` / `import_job_items` /
`import_job_sections` 三张表的读策略都走 `is_import_job_owner()`，那个函数才是主开关，
`import_find_similar` 的守卫也用它。`import_jobs` 自己的策略是内联展开的，需要单独改。

## 阅卷分摊：学校 + 专业公共池（2026-11-07，0148）

0124 起填空/综合题全部人工判分，一份全市卷的待批场次会全压在试卷作者一个人身上。
0148 把阅卷资格扩成四类（**不改 `is_paper_grader` 的纸级语义**）：

1. 纸级管理员：作者 / 系统管理员 / 试卷归属学校管理员（`is_paper_grader` 原口径）；
2. 考生所在学校的**同专业教师**：教师 `profiles.major_node_id` 与考生相同，或是考生专业的
   祖先（教师挂「计算机类」、学生挂「计算机应用技术」也匹配）；教师未设置任教专业时按
   本校通用阅卷人；考生专业为空时同校教师都可批；
3. 该科目（`papers.course_node_id` 子树）的**教研组长**（考生学校）/**市级专家**（考生学校同市）；
4. **已认领人**：教师调岗/专业变更后，已认领的场次仍能批完。

默认是**公共池认领，不强制分配**：`exam_attempts.claimed_by/claimed_at` 记认领，
第一次给分自动认领（管理员直接批不占池子）；一份答卷同时只由一位老师批。
管理员可按场次改派、把未认领场次一键平均分配（排除试卷作者与操作人），也可释放。
0149 补了批量入口：`claim_exam_grading_bulk(uuid[])`（勾选多场）与
`claim_all_exam_grading(paper_id)`（一键认领本卷全部可批场次）；阅卷台有「公共池/我的」筛选。

### 三条别再踩的

- **别把新分支塞进 `is_paper_grader`**：它同时是成绩榜/试题分析/质量诊断的纸级权限开关
  （0063 明写）。新口径在 `can_user_grade_attempt(user, attempt)` / `can_grade_attempt(attempt)`；
  `list_exam_attempts_for_paper`、`get_exam_attempt_for_review`、`grade_exam_answer`、
  `finish_exam_grading` 已改用它。
- **RLS 要跟着放**：`exam_attempts` / `exam_answers` 的读策略增加了 `can_grade_attempt`；
  否则公共池教师能打开阅卷页却读不到学生作答。
- **认领是行锁 + 条件更新**：`grade_exam_answer` / `finish_exam_grading` 用 `for update`，
  `claim_exam_grading` 先锁再判；不要改成无锁的 `update ... where claimed_by is null` 单独兜底，
  否则两位老师会互相覆盖同一份卷的分数。

自检：`npm run test:grading`（主观题提示词/验分不变）；SQL 侧用
`select public.can_user_grade_attempt('<teacher_uid>','<attempt_id>')` 核对同校同专业/外校/异专业
三种结果。网页入口：`/grading`（公共池）与 `/papers/[id]/grading`（认领/改派/平均分配）。

## 2026-11-17 修的四个线上问题（计数 / 答案匹配 / 续跑 / 一键提交）

- **题库计数对不上**：`/bank` 的标签筛选用了 `version_tags!inner` 内嵌——**不筛标签时它同样是
  INNER JOIN**，会把「一条标签都没有的已入库版本」整行排除（线上 2026-11-17 有 55 条，页面
  1740、首页统计卡 1795）。现在只有真的按标签筛选时才用 `!inner`，否则用左连接嵌入。
  **别再无条件写 `!inner`。**
- **答案区的答案有时对不上题**：答案文件里同一题号会在多个大题下重复（每个大题都从 1 编号），
  只按题号取会把「三、判断题 31」的答案套到「一、单项选择题 31」上。现在：答案键块开头写死
  「必须带大题匹配」；`buildPageParts` 在有答案键时把**本页卷面抽出的大题标题**一起给模型
  （`extractSectionHeadings`）；`ANSWER_KEY_TAIL` 要求分不清大题时宁缺毋滥（不用答案区、
  自己解并标 low_confidence）；答案区提示词补了「区间写法（1-5 BCDAB）逐题拆开」与
  「分栏/表格按列对齐」；答案区解析固定走 **hybrid（文字 + 页面图）**——表格边框是矢量线，
  `probe` 的 `hasImage` 为 false，auto 会只走文本、把题号与答案的列对应弄错。
  自检：`npm run test:import` 的【22b】。
- **切换浏览器标签页后解析停下、回来点继续解析没反应**：浏览器会休眠/丢弃后台标签页。
  现在：切回可见时按库里的真实进度再同步一次；文件不在内存里时主按钮**不再禁用**，点它直接
  打开选文件并说明「已解析的页不会重跑」；暂停后循环还在收尾的那段时间显示「正在停下」，
  不再提前放出开始按钮（那一下会被 `startedRef` 静默忽略，是"没反应"的直接来源）。
  `ImportPage` 的两个页签（解析进度/校对入库）**共用同一个 `ImportRun` 实例**（hidden 包一层），
  **别改回条件挂载**——切到校对页会触发清理函数停止认领。
  2026-12-03 再补一层：**解析期间用静音音频保活标签页**（`lib/import-keepalive.js`），
  `start()` 在**任何 await 之前**同步 `play()`（自动播放策略要求用户手势），循环 0.25s
  静音 WAV；解析收尾/卸载时停止。浏览器不会冻结"正在播放音频"的标签页，所以切走或
  最小化仍会继续解析。别改成 `muted`/`volume=0`（可能不被算作正在播放），也别指望
  `setTimeout` 或 Worker 能扛住冻结。它挡不住关浏览器/系统休眠/页面被丢弃——库里进度
  仍在，回来点「继续解析」即可。
- **「我的题目」一键提交审核点了没反应**：两种成因一起修了——
  ① `runBulk` 不再回读 `submittable` / `cityIds` 的闭包，ids 在打开确认框时就存进 `bulk` 状态；
  空数组也会给 toast，不再静默 return（与 review-inbox 的批量同口径）。
  ② 页面**切回可见时自动重查一次**（8 秒节流）：这个工作台常开在另一个标签页里，
  刚导入的草稿不出现时，按钮仍是「一键提交审核（0）」的禁用态——点它自然没反应。

## 题库页码输入框 + 刷题/考试草稿画板（2026-11-30）

- **网页端四个分页列表共用 `components/page-jump.jsx`**：props 是 `page` / `totalPages` / `baseHref`
  ——`baseHref` 是当前筛选、**不含 page** 的规范地址，由各页现成的 `*QueryString` 助手生成。
  目标 URL 由客户端克隆它的查询串再按需补 `page`（page=1 不落参），筛选口径不在客户端复制第二份。
  ⚠ **别改成 `useSearchParams`**：Next 16 下静态预渲染会触发 Suspense 构建错误。
- **Flutter 题库分页条**（`bank_pager.dart`）中间是页码输入框：回车/键盘 Done 跳转，
  越界钳到 [1, 页数]，空输入恢复当前页。文字按钮 + 输入组在设计比例下放不进 390 宽的内容区，
  `LayoutBuilder` 在窄屏把上一页/下一页降级为图标按钮（tooltip 保留），桌面宽度仍用文字按钮。
- **草稿画板是共享组件**（`lib/widgets/scratch_*.dart`）：练习/考试顶栏最右的笔按钮打开
  `Dialog.fullscreen` 半透明纸面（题目能透出来），顶栏 X / 撤销 / 清空 / 重做。
  **笔迹表由 `ScratchPadButton` 的 State 持有**（题号 → 笔画，会话级、不落盘），刻意不放进 stage——
  `practice_stage.dart` 已经贴到 200 行红线。
  笔按钮必须带**稳定 key**：考试顶栏的答题卡按钮是条件渲染的，否则宽窄屏切换会重建按钮、丢笔迹表。
  画画走 `Listener` + `CustomPaint`，移动中只推 `ValueNotifier` 重绘、不 setState；
  手势区与左右滑题的 PageView 天然隔离（弹层是另一个路由）。
- **顶栏在 <360 宽时藏掉「已做/总数」**：进度条与答题卡仍表达完成度；不藏的话
  倒计时 + 退出/答题卡/草稿纸三个图标在 320 宽会溢出（`exam_stage_test` 钉着这一条）。

## 学习画像：首页重排 + 详情页（含同班对比，2026-11-30）

- **首页顺序**：「我的学习画像」放在「平台规模」**上方**（`home_page.dart` 的 `_DashboardBody`）。
- **详情页**：`我的 → 学习与成长 → 学习画像`（路由 `/me/learning-profile`）。三种形态：
  我的 / 班级（选同学）/ 我 vs 同学（**一张雷达叠两条线** + 逐轴差值）；底部「六项指标怎么算」
  默认折叠。取数在 `pages/analytics/state/learning_profile_controller.dart`，已看过的同学进 Map 缓存。
- **同学对比的口子是新 RPC `classmate_learning_profile`（0154），不是放宽 `can_view_student()`。**
  那个函数同时是 `my_student_detail` / `class_exam_results` / `paper_leaderboard` 的纸级开关，
  给「同班」放行等于把整份学情明细暴露给同学。0154 把 0133 的函数体抽成
  `_student_learning_profile_json`（内部、不做权限判断），两个对外 RPC 只差一层守卫；
  `student_learning_profile` 的返回体逐字节不变。
- **同学名册直接查 `profiles`**（RLS 是 `select_any_auth`），不需要新接口；排除自己在客户端做。
- **勤奋度的活跃日 = 练习日 ∪ 签到日（0154，2026-11-30 用户口径）**。签到只在
  「刚交卷」的结算弹窗里出现（0150），签到日本来就意味着当天做过题；只数自动判分作答
  会漏掉纯人工判分的日子与跨零点的交卷。**班均 `class_learning_profile` 必须同口径**，
  否则个人与班均对不上。`raw.active_days_28` 现在表示并集。
  ⚠ `record_daily_checkin` 服务端**不校验**当天有没有作答——只有客户端保证。要收紧的话
  是另一个迁移（注意跨零点交卷的误伤）。
- **单人画像按需取、不预取全班**：掌握力要跑 BKT，单人 0.5~1 秒，一个班 40 人会把页面拖死。
- **文案三处修正**（数字本身验过是对的）：① 「数据窗口 90 天」→ 掌握力 365 天、其余 90 天
  （勤奋/进步 28 天）；② 删掉「只对自己可见」（同班已互相可见）；③ 空态的
  「每题至少 5 份已判分作答」写错了，真实门槛各轴独立，见 `widgets/learning_profile_methodology.dart`。

## 2026-12-03 四个交互修复（防连点 / 手机打印字体 / 设备下线 / 测试通知）

### 按钮防连点
- 网页端 `components/ui/button.jsx` 统一兜一层单飞：`onClick` 返回 Promise 时按钮禁用至完成；
  `type="submit"` 且没有异步返回值时按住 600ms。同步的本地按钮（翻页、加减、格式化）**不加延时**
  ——不要改成全局 300ms 节流，那会把正常连点一起吃掉。
- Flutter 主按钮统一走 `DuoButton`，现在套 `TapGate`（`lib/widgets/tap_gate.dart`）：
  350ms 内只认第一下。`TextButton` / `IconButton` 等 Material 按钮不经过它，
  重复提交仍要靠页面自己的 busy/loading。
- 「发送测试提醒」单独加了 `_testing` 禁用；新增的异步按钮优先用 `DuoButton` 或自己的 busy 态。

### 手机打印中文字体
- 2026-12-03 真机反馈「题目详情打印提示没有找到可用的中文字体」：Android 系统字体几乎都是 `.ttc`，
  `pdf` 包解析不了。现在**系统字体优先**（Windows 黑体覆盖面更全），全部读不到再退到随包内置的
  `mianyang_quiz/assets/fonts/noto-sans-sc-regular.ttf`（网页端 `public/fonts` 的同一份 GB2312 子集）
  ——手机端实际走的就是这一条。
- `QuestionPdfService` 用 **Helvetica 作 base、CJK 子集作 `fontFallback`**：子集被网页 PDF 的
  断行手术把 U+002D 改成零宽，且 U+2011 与它共用零宽字形；直接把子集当 base 会让
  `MY-2026-01` 少横杠。正文里的 U+2010/U+2011 先折回 ASCII `-`。
- 这份字体是从网页端 `public/fonts/noto-sans-sc-regular.ttf` **手工复制**过来的；
  重新跑 `scripts/build-cjk-subset.mjs` 之后要再拷一次，否则两端 PDF 的字集不一致。
- `answerText()` 已移到 `lib/apis/question_pdf_text.dart`，`question_pdf_service.dart` 守住 200 行上限。

### 登录设备被踢「没反应」
- Flutter `SessionDeviceGuard` 的前台心跳从 5 分钟改成 **60 秒**；被踢后约 1 分钟内本地登出。
- 网页端新增 `components/session-guard.jsx`（挂在 `app/(app)/layout.jsx`）：可见时每 60 秒调
  `register_user_device`，返回 false 就 `signOut()` 跳登录页。网页会话因此也会登记进设备列表
  （名称「网页端」），被踢不必等 access token 自然过期。
- 设备页文案改成「客户端约 1 分钟；网页端最长约 1 小时」。
- 两端都依赖 0159 已执行；RPC 不存在时静默跳过，不影响刷题。

### 学习提醒测试通知
- 专用纯白通知小图标 `android/app/src/main/res/drawable/ic_stat_study.xml`；
  **不要再用 `@mipmap/ic_launcher`**（自适应图标在部分 OEM 上当通知小图标会不显示）。
- `NotificationService.showTest()` 现在先申请 Android 13+ 运行时权限、查应用级开关与
  「学习提醒」渠道，返回 `TestReminderResult`；页面按 `permissionDenied` / `channelDisabled` /
  `failed` 给具体指引，不再一律谎报「已发送，请检查权限」。
- **⚠ release 包会裁掉通知图标 —— 这是 2026-12-03 线上 v3.0.10/v3.0.11「发送失败」的真正原因**：
  Flutter 的 Gradle 插件对 release **默认开启** R8 + 资源压缩
  （`FlutterPlugin.kt: releaseBuildType.isMinifyEnabled = true; isShrinkResources = true`），
  而 `ic_stat_study` 只在 Dart 里以**字符串**引用，压缩器看不到引用就把它删了。
  后果不是“图标不好看”，而是 `initialize()` 直接抛
  `PlatformException(invalid_icon, The resource ic_stat_study could not be found...)`，
  页面显示「测试提醒发送失败，请稍后重试」。debug 包不压缩，所以本地怎么测都正常
  ——**必须用 release 包验证通知**。
  修复是 `android/app/src/main/res/raw/keep.xml` 里的 `tools:keep="@drawable/ic_stat_study"`
  （flutter_local_notifications README 的「Release build configuration」明确要求）。
  验证口径：`aapt2 dump resources <apk> | grep ic_stat_study` 必须能查到。
- **异常别再静默吞掉**：`showTest` 的 catch 会用 `debugPrint` 打出异常与堆栈，
  页面只有一句「发送失败」，日志是唯一线索——上面那条 invalid_icon 就是靠它定位的。
- **系统时区是固定偏移时也会失败**（另一条独立分支，复现方式是把模拟器时区改成
  `GMT+08:00`）：`ZoneId.systemDefault().id` 可能是 `GMT+08:00` 这类名字，tz 数据库里
  没有它，`tz.getLocation()` 抛 `LocationNotFoundException`，同样被吞成 `failed`。
  `initialize()` 现在走 `resolveLocalLocation()`：IANA 原名 → 固定偏移解析 →
  东八区兜底（回归测试在 `test/state/reminder_store_test.dart` 的「固定偏移时区」组）。
  **别再改回直接 `tz.getLocation(info.identifier)`**。
- OEM 的后台限制/免打扰仍可能拦通知，页面提示里已写明。

## AI 解析在站内切页后继续（2026-12-03，0160/0162）

登录被 AI 解析拖垮的那次事故之后定的口径：**解析循环归模块级单例，不归页面组件**。

- **循环活在哪里**：`lib/import-runner.js` 的 `Map<jobId, runner>`。`ImportRun` 卸载时
  **只取消订阅**，不置 `stopRef`、不停保活音频、不释放运行锁；只有「暂停」或循环自然结束才停。
  以前 cleanup 里那三件事会让"站内切个页面就停"，别再改回去。
- **保活跟着单例**：静音音频（`lib/import-keepalive.js`）在跑批期间一直播；只有最后一个 runner
  结束时才 `stopImportKeepAlive()`（同一标签页可能同时跑两个任务）。切浏览器标签/最小化本来就靠它。
- **回来时怎么恢复**：`ImportRun` 从单例恢复 running/stopping，阶段文本走 `runner.status`；
  8 秒轮询一次 `onProgress`（新实例拿不到旧实例的 setState）。右下角 `ImportRunIndicator`
  （挂在 `app/(app)/layout.jsx`）在任何页面显示「AI 解析中」并可点回 `/questions/import`。
- ⚠ **单例状态必须挂在 `window` 上，不能只放模块顶层变量**：Turbopack 会把
  `lib/import-runner.js` 编进布局与页面两个 chunk，模块级变量会变成两份互不相通的副本
  （2026-12-03 实测：循环在跑，指示器永远空）。key 是 `__mianyangImportRunnerStore`。
- ⚠ **组件必须消费 `useSyncExternalStore` 返回的快照，不能在 render 里调
  `listRunners()/getRunner()`**：React Compiler 会把这种无依赖调用缓存成常量，
  notify 之后重渲染也还是旧值（指示器不出现的第二个原因）。store 每次 notify 重建
  `{ version, runners }` 快照，组件读 `snap.runners`。
- **关浏览器/刷新仍会停**（浏览器进程内跑），断点在 `import_job_pages`，回来继续即可。
- **租约续命**：`parseAndSavePages` 等模型时每 60 秒调 `import_renew_lease`（0162），
  单页跑超过 5 分钟也不会被别的 runner 抢走；0162 没执行时静默降级（PGRST202/42883 停掉定时器）。
- **仍然会冲突时**：`import_save_page` 的租约冲突是 `PT409`（0160），PostgREST 直接回 409、
  不重试；客户端按 conflict 丢弃并停 lane。**不要改回 40001** —— 那会让 PostgREST 每秒重试，
  把连接池占满、全站（含登录）一起卡死。试卷乐观锁同理（0161）：
  `save_paper_draft` / `save_paper_assignment` 的冲突码也是 `PT409`。

## 试考卷 + 智能组卷的范围/关键词（2026-12-10，0163）

### 试考卷（`papers.kind='trial'`）

教师自己发布、**不走两级审核**的小卷，发布后**全市学生可见**；客户端考试页在「试卷库」旁
新增「试考库」。四条口径（用户 2026-12-10 确认）：

- **允许引用作者本人的题目草稿**（`draft`/`returned`）；别人的草稿、在审中的题不行。
- **有独立排行，但不进正式排行/班级学情/试题分析**：`exam_attempts.is_official` 对试考场次
  恒为 `false`（`submit_exam_attempt` 只对 `kind='formal'` 置位）；`paper_leaderboard` 对试考
  单独取数（当前版本、每人第一场已交卷的场次），试考榜只统计当前发布版本（改版重新起榜）。
- **知识点只作组卷筛选，不落库**（不新增 papers 字段）。

四条别再踩的：

- **不要给 `list_papers` 加第五个参数**（比如 `p_kind`）：新旧签名并存时，只传四个参数的调用
  会让 PostgREST 报「无法在候选函数中选择」（PGRST203）。试考库走独立的
  `list_trial_papers`（签名同 `list_papers`），`list_papers` 只保留 `kind='formal'`。
- **建卷类型走 `p_meta.kind`**，不改 `create_paper_draft` 的参数表；发布走
  `publish_trial_paper`（新），上下架走 `set_trial_paper_state`。
- **`paper_version_json` 的 `available`/`stale` 对「试考卷 + 作者本人草稿」要放行**，
  `paper_health` 不报它，`paper_refresh_items` 跳过它（否则「刷新题目」会把老师特意选的
  草稿换回旧入库版）。它同时给每题一个 `own_draft` 标记供界面提示。
- **`submit_paper` 开头挡住试考卷**（提示直接发布试考）；正式卷的 `is_official` 与两级审核链
  一个字不动。

### 智能组卷：范围/关键词/知识点是硬过滤

- 一句话组卷的模型现在能看到**试卷节点的整棵子树**（`allowed_nodes` 带 kind/path），
  并把「Access/SQL」收到对应课程上；`topic_keywords` 抽 1–3 个题干术语。
  提示词明确：**名字对不上时写 clarify，不准用相近的题凑数**。
- 候选池 `paper_ai_candidates` 新增 `keywords`（任一命中 `search_text`）与 `tag_ids`
  （任一命中）；planner 按「范围+关键词+知识点 → 范围+知识点 → 只有范围」三级退让，
  退让会 toast 说明。以前 `requested_tag_ids` 只是优化器的 +0.5 软成本、SQL 根本不读，
  这是「要 Access 却给 Office 题」的根因。
- 「知识点」多选在组卷弹窗里按试卷节点子树收口，不写进卷面；编辑器左栏的
  `QuestionPicker` 也有同样的知识点筛选（同样只在会话里）。

### 其它

- `lib/subject-nodes.js` 新增 `childNodes` / `ancestorChain`（与 Flutter
  `subject_tree.dart` 同口径）；题库筛选与新建试卷都用
  `components/subject-cascade-fields.jsx` 做「科目/专业/课程」三级级联，
  **值仍然只有一个 nodeId**（最深已选节点）。
- 0163 起 anon 可读 `tags` 的 `parent_id/subject_node_id/sort_order`，`loadTags()` 改取
  `TAG_FULL_COLUMNS`；`/bank` 的知识点下拉因此能按当前科目收口。
  这不是隐私放宽：标签本来就是公开词表，原先只是 0040 的最小授权。

## 2026-12-11 市/学校级联、题目直接下线与批量清理（0164–0169）

这一轮做了 22 项网站改进。下面只记**容易改回去**的口径与坑。

### 级联删除（0168）：安全优先

- 删除科目节点/知识点时，**题目被任何试卷（含草稿）引用、或节点下还有试卷/班级/
  AI 解析任务 → 整次删除阻止**，并列出数量。绝不删除 `paper_items`、试卷或考试成绩。
- 可安全删除的题目由 `_delete_questions_cascade()` 统一处理：先清个人数据与审批，
  再删版本、题目；守卫通过事务开关 `app.allow_question_delete` 放行（沿用 0104
  `app.allow_paper_delete` 的模式，**不是常驻后门**）。
- `guard_approval_immutable` 顺带修了 DELETE：**BEFORE DELETE 必须 `return old`**
  （0058 版对非已决行返回 NEW = NULL，会静默取消删除，0048 同一个坑）。
- 删除题目会把 `import_job_items` 的幂等锚点复位成 pending（0055 的配方）；
  并清掉没有明细行的空壳 `practice_sessions`。
- 节点删除前 `review_materials.course_node_id` 置 null；若 0097 未执行（表还在），
  `teaching_animations.course_node_id` 也置 null，否则 RESTRICT 会挡住。
- ⚠ **0168 含 DELETE 语句，Supabase MCP 的 `apply_migration` 会拒绝执行**；
  需在 SQL Editor/psql 手工跑一次。0164–0167、0169 已通过 MCP 应用。

### 题目直接下线（0167）

- 作者本人 / 本题审题人（`approvals.decided_by`）/ 同市同科目任命专家 / 学校管理员 /
  系统管理员可调 `take_question_offline(p_question_id,p_note,p_report_id)` **直接下线**，
  不再走教研组长审批；写理由并留已决 `offline` 审批记录。
- 反馈页的「下线并退回作者」= 下线 + 把反馈置 `accepted`；专家现在能看到该题的学生纠错
  与教师申诉（`can_view_question_report` 已扩展到审题人/同科目专家）。
- 下线后的题**允许改版**：`questions/[id]/revise` 的旧拦截已删除；新版本入库时
  `review_decide` 自动恢复 live。我的题目「已下线」行同时给「改版」与「恢复上线」。
- `request_question_state_change` 增加作者兼任组长的自审直通，不再报
  「该校该课程暂未配置教研组长」。

### 市/学校级联（0166 与前端）

- `loadCities()` 与 `loadCityMap` 共用进程缓存；cities 对 anon 关闭，不能进
  `unstable_cache`。市改名后其他页面最多 10 分钟生效。
- `components/city-school-fields.jsx` 是筛选条共用的市→学校级联（受控、原生 select）。
- `list_my_students` 新增 `p_school_id/p_city_id`；旧 5 参签名已**改名保留**
  （`_list_my_students_legacy_0166`），不要再用 DROP（MCP 会拒含 DROP 的载荷）。
- `question_report_inbox` 同理改名为 `_question_report_inbox_legacy_0167`。
- `/teachers`「各校老师」：教师/学校管理员/系统管理员可见，学生不可见；
  数据来自既有 `profiles` RLS，不新增权限。

### 其余

- 「已处理」不再永远 30：`loadDecidedPage` 单独拿 `count`，`/review` 页签显示真实总数并
  「加载更多」（Server Action `lib/actions/review.js`）。
- 侧栏新增角标：我的题目（审核中）、用户与任命（待审核教师）、审批记录（全站待处理）；
  计数加载器都在布局的 Promise.all 里并行取、失败退 0。
- 复习资料支持编辑/重传：`update_review_material` / `replace_review_material` +
  `/api/materials/replace`（先改行、后删旧 OSS 对象，cleanupFailed 不算失败）。
- 登录/注册/重置/改密统一用 `components/ui/password-input.jsx`。
- 骨架屏不再叠猫 Lottie：`app/(app)/loading.jsx` 与 `app/(auth)/loading.jsx` 只留骨架；
  空状态/404 的 Lottie 不变。
- 修改密码移到 `/settings`（账号设置）；个人资料页新增只读「身份与归属」卡。
- **0164 修复回归**：0101 重写 `guard_version_immutable` 时丢了 0023 的
  `app.user_cleanup` 分支，删除出过已发布题的用户会报「该状态的版本不可直接修改」；
  0168 重写守卫时必须保留这个分支。
- 工作台学校贡献图：市切换在前端过滤（服务端只给全量）；Y 轴宽度按最大刻度动态算并做
  万/k 紧凑格式化，别再写死 `width={30}`。
- 知识点树：`lib/tag-tree.js` 的 `tagTreeRows / tagOptionLabel / tagOptionsInScope` 是
  管理页树形表格与所有知识点下拉的唯一口径；`TAG_COLUMNS` 因此多了 `sort_order`。

## 教师工作台 + 错题成卷 + 试卷蓝图 + AI 精选（2026-12-11，0170/0171）

### 教师工作台（`/dashboard`）

- **角标与待办同源**：`lib/teacher-workbench.js` 的 `getTeacherBadges()` 是侧栏角标
  与工作台待办的唯一入口；布局与页面在同一请求内由 React `cache()` 去重。
  不要在 `app/(app)/layout.jsx` 再直接调五个 loader，否则两边数字会漂。
- **角色陷阱**：系统管理员的工作台不主动加载「需关注学生/我的班级」——
  `visible_student_ids()` 与 `list_my_student_classes()` 对 `is_admin` 会返回全平台，
  成本高。学校管理员班级卡写「本校班级」，全部入口 `/admin/classes`；教师写「我的班级」。
- **预警 RPC `teacher_student_alerts(p_limit)`**：阈值与 0079 `class_learning_report`
  的 `alerts` 逐字一致（7 天、15 个百分点、前后各 ≥10 题）；可见范围用
  `visible_student_ids()`，**不要逐行 `can_view_student()`**（195 人约 290ms）。
  只统计已分班学生；数组按 limit 截断，`counts` 是全量，`counts.students` 是两个
  集合的并集去重。
- ⚠ **CTE 不在 `RETURN` 作用域里**：`counts.students` 必须在主 `select ... into`
  里用 `inactive_rows ∪ drop_rows` 算好，不能在 `RETURN jsonb_build_object()` 的
  子查询里引用 CTE（0170 冒烟时踩过，`relation "inactive_rows" does not exist`）。
- 失败一律返回 null（不是 0）：UI 隐藏对应卡片；只有所有适用 loader 都成功且为 0
  才显示「待处理事项已清零」。

### 班级错题一键成试考卷

- **原子 RPC** `create_review_paper_from_questions(p_class_id, p_question_ids, p_meta)`：
  在一个事务里复用 `create_paper_draft(kind='trial')` + `save_paper_draft`，服务端按
  `questions.current_published_version_id` 解析版本；不要把「建卷 → 保存」拆回客户端
  三步（会留空草稿，且题目下线/换版有竞态）。
- 可选 `include_similar`：为每道原题附 1 道同类题，先按 `version_tags` 同知识点找，
  再退回 `search_text %` 的 trigram；**中职题干短，0.3 的 trigram 阈值经常一个都不命中，
  同标签兜底不能删**。同类题在 `paper_items.note` 标「同类题」，教师可在编辑器删除。
- 生成的是**试考卷草稿**：不走两级审核，发布仍由教师点 `publish_trial_paper`；
  页面绝不自动发布。`target_score = 题数 × 每题分值`，与 `publish_trial_paper`
  的 total==target 校验一致。
- 入口只在 `ctx.isTeacher && profile.school_id` 时显示；`check_can_author_paper`
  只查教师/学校/节点/冻结，不查专业匹配（能看班的教师必然同校同专业）。
- `reviewSelectionSummary` 同时接受数组与 Set（弹窗传的是 Set）。

### 试卷蓝图（只读细目表）

- `paper_blueprint(p_version_id)` 只返回 `paper_versions` 元数据 + `paper_items` +
  `version_tags`，**绝不返回 content/答案**（0116 的答案泄露教训）；标签取卷内
  `question_version_id` 钉住的那一版，不是当前入库版。
- 纯聚合在 `lib/paper-blueprint.js`；展示件 `components/papers/paper-blueprint.jsx`
  同时用于试卷详情与审批详情。蓝图失败/0171 未执行时返回 null，页面不渲染卡片，
  不阻断详情/审批。
- 同一道题挂多个标签时，每个标签各计一次；没有标签的题进 `untagged`。

### 智能组卷 AI 精选

- 用户 2026-12-11 口径：**AI 在硬过滤后的候选池里按条件挑题**，本地优化器只做
  硬约束校验、缺额补位与兜底。不要让本地优化器重新变成主选器。
- `lib/paper-ai-select-prompt.js` 负责提示词/候选截断（最多 240）；`lib/paper-ai-select.js`
  负责校验/补位并 re-export 提示词函数；`lib/paper-ai-select-client.js` 负责浏览器端编排；
  `lib/paper-optimizer.js` 的 `buildPlanFromSelection` 复用内部 `report()` 生成与本地
  优化同形的 plan（保证「换一题」仍可用）。
- ⚠ **deepseek-flash 是推理模型，`max_tokens` 包含 `reasoning_content`**：选 18~36 题时
  3000 会被思考过程吃光，`message.content` 直接为空，校验必失败并静默回退本地。
  `paper-ai-select-client.js` 用 **12000**，候选上限 **240**；真实密钥验收过：AI 返回
  18 个 ID、`source='ai'`、无本地补位，能应用到卷面。改小这两个值之前先用真 key 跑一次。
- **只能在候选池内选**：不在池里的 ID、跨题型、重复、超量一律剔除；缺额用本地方案补，
  标记 `ai+local`。模型只看到截断题干/题型/难度/标签/作答次数，**不发答案与选项全文**。
- **无密钥/模型失败必须回退本地**；AI 精选是增强，不是依赖。每次生成调用一次模型，
  费用由教师自己的 DeepSeek 密钥承担。
- 一句话输入的原话通过 `PaperIntentPanel` 的 `onApplyIntent(..., { text })` 回传给
  planner；不要把原话丢掉——AI 精选靠它判断语义条件。

### AI 功能准确率验收（2026-12-11，真实 key）

- **一句话组卷**：正确解析 90 分 / 排除 30 天 / 范围 / 难度 60-30-10；注意
  `per_blank` 的题量 × 每空分可能不等于目标分，最终以优化器计算的卷面合计为准。
- **变式题**：真实发现模型 `answer.keys=["C"]` 与解析“故选 A”矛盾，而规则检查当时
  显示通过。已在 `lib/question-audit.js` 增加 `analysis_answer_mismatch`（critical）
  并在 `lib/variant-prompt.js` 补“答案必须与解析一致”；`npm run test:audit` 覆盖。
- **审题 AI 复审**：6 条问题与规则检查一致（重复选项、以上都不对、正确项最长、
  缺解析、标签过宽、难度），证据引用原文。
- **评分建议**：5/10（定义 2/4、传染性 3/3、潜伏性 0/3）与考生作答一致；已补
  “未得分/未提及的评分点 evidence 留空”的提示词规则（见 `lib/grading-prompt.js`）。
- **学情问数**：正确识别 `weak_nodes`，数字与班级报告一致；节点路径可能出现
  “计算机 / 计算机”重复，属数据命名，不是意图错误。
- **错因诊断**：3 道题（28/29/43）样本 38、正确率 8/16/16%，原因/证据/教学动作
  与选项分布一致，且对“无样本/图片未提供”主动 caveat。
- **AI 报告**：真实 38 人班级 12000 tokens 连续 3 次截断；改为 **24000 + 240s** 后
  成功，报告数字与班级页/学情问数/错因诊断一致。页面头部「题目 0 道」和教案里的
  `class.participants=0` 是 `class_ai_report` 字段缺口（AI 已自行 caveat），不是模型幻觉。
- **讲评教案**：模板与 AI 精修均成功；AI 精修引用了报告数据，并主动指出
  `class.participants` 与 overview 的字段不一致。生成报告后直接生成教案可能提示
  “成绩或报告在生成期间变了”，刷新页面再生成即可。

### 自检

- `npm run test:review-paper`、`npm run test:blueprint`、`npm run test:paper-ai-select`、
  `npm run test:audit`。
- `npm run build` 只跑一次，确认路由表里有 `/insights/attention`。
- SQL 冒烟：教师 JWT（`set_config('request.jwt.claims', ...)`）下调用
  `teacher_student_alerts` / `paper_blueprint`；原子成卷在 `begin; ... rollback;`
  里验证，别在线上留测试卷。

## Cloudflare Turnstile（2026-12-14）

网站的登录 / 注册 / 忘记密码三个公开表单接入 Turnstile，**只在网站侧校验**：
三个表单的提交改走 `lib/actions/auth.js` 的 Server Action，服务端先由
`lib/turnstile.js` 的 `verifyTurnstileToken` 调 Cloudflare siteverify，通过后才调 Supabase
（会话 cookie 由 `lib/supabase/server.js` 的 SSR client 在 action 内写入）。

- **绝对不要开启 Supabase 项目级 CAPTCHA**（Auth → Bot and Abuse Protection）。
  `GOTRUE_SECURITY_CAPTCHA_ENABLED` 会全局强制 `/token?grant_type=password`、`/signup`、
  `/recover`、`/otp` 携带 captcha token，而 Flutter（尤其 Windows 桌面）无法提供 →
  整个客户端登录全挂。anon key 本就公开，绕开网站直连 Supabase 的旁路依然存在；
  本站侧校验挡的是「操作本站 UI 的脚本」。
- 环境变量：`NEXT_PUBLIC_TURNSTILE_SITE_KEY`（公开）与 `TURNSTILE_SECRET`（仅服务端）。
  **两个都配置才启用**，缺任何一个即整体关闭 —— 这是灰度与紧急回滚开关。
  `TURNSTILE_HOSTNAMES` 可选，默认 `myquiz.cn`；生产值不得含 localhost。
- 可用性口径（2026-12-14 用户选定）：控件加载失败/超时 → 允许无 token 提交；
  siteverify 网络故障 → 放行并告警；**token 存在但校验失败 → 拒绝**。
  因此「故意省略 token」可以绕过——这是可用性优先的取舍，不要擅自改成一律拒绝。
- 本地开发用 Cloudflare 测试 key（sitekey `1x00000000000000000000AA` / secret
  `1x0000000000000000000000000000000AA`）。测试响应恒为 `example.com` 且不带 action，
  `lib/turnstile.js` 遇到测试 secret 会跳过 action/hostname 比对。
- 上线顺序：**先部署代码（env 未配置 → 行为零变化）→ 再配 env → 重新部署**。
  `NEXT_PUBLIC_*` 是构建期内联，改它必须重新构建。
- 自检：`npm run test:turnstile`。

## 讲评模式：试考卷逐题统计 + 默认班（2026-12-14，0172）

用户报「讲评模式看不到每题的正确率和选项分布」。根因有两个，都修了：

- **试考场次 `is_official` 恒为 false（0163），而 `paper_question_stats` 只收官方场次**
  → 每题的 `correct_rate` 全是 null、选项计数全是 0。成绩榜 0163 有试考分支，所以开场屏
  有分数、翻到题目全是「—」，看起来像统计坏了。
  0172 给该 RPC 加了试考分支：**当前入库版本 + 每人第一场**（与 `paper_leaderboard` 的试考
  分支同一排序；不去重会把重考的人算两遍）。正式卷口径一个字没动。
  0163 的「试考不进正式排行/班级学情/试题分析」不变：试题分析页入口仍隐藏，
  逐题统计只在讲评模式（教师投屏）里提供。
- **默认班原先取教师名下第一个班**：教师带多个班时，一份卷往往只有其中一个班考过
  （试考卷尤其明显），一进去整页「—」。0172 新增 `paper_class_attempt_counts(p_paper_id)`
  （守卫：教师/管理员，只回 `can_view_class` 的班），讲评页在**没带 `?class=` 且名下有多个班**
  时按作答人数选默认班；RPC 失败退回第一个班，不阻断页面。

另外：范围里没有任何作答时，正确率卡片会写明「这个范围还没有作答数据」并提示切换班级/全校；
选项计数为 0 时不再显示「0%」（0 次作答 ≠ 0% 的人选了它）。
