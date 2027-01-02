# 项目记忆（MEMORY）

> **强制规则**：开始任何任务前必须完整阅读本文件；**每次改动（PR 或提交）都必须同步更新本文件**。
>
> **结构与维护约定**：
> - **第一部分（时间线记录）**：按**时间从早到晚**（对应 PR / 提交顺序）在末尾追加每次改动记录，写明日期、PR 编号（尚未生成 PR 号时先写分支名，发 PR/合入时补全）或提交标识、变更要点及长期影响；如后续条目修正了早期约定，**以最新条目为准**。
> - **第二部分（项目兼容性经验）**：沉淀跨端（iOS / 网页端）、浏览器、数据存储与部署缓存的长期兼容性经验与踩坑约束；当改动新增或修正兼容性约束时同步维护本部分。
> - **安全红线**：严禁写入口令、密钥、Token 或任何用户学习数据。

---

## 第一部分：时间线记录（按 PR / 提交顺序）

### 2026-12-29 · PR #242（`25b4904`）— 发布更新与缓存策略
- 联网打开或刷新网站优先获取最新发布版本，已打开页面通过构建生成的版本标记提示用户自行刷新，无需手动清理浏览器数据。
- 离线可用性不再作为新增功能或发布的验收条件；保留现有题库整包回退与已加载内容，不增加全站联网门槛；断网时无法确认最新版本，恢复连接后重新检查。
- 新版本由用户选择何时刷新，保留本地进度、笔记、收藏、偏好、口令和待同步记录，避免打断答题、考试和编辑；禁止通过清空站点数据来更新资源。
- 发布前基于最新主分支核对构建配置，并验证 Cloudflare Pages 与浏览器两层缓存（详见 [README.md](README.md) 与 [AGENTS.md](AGENTS.md)）。

### 2026-12-29 · PR #243（`34533c3`）— 首屏交付与章节加载恢复
- 保持按需延迟加载的辅助工具入口可达，避免导航遮挡，并支持章节分片加载失败后重试与恢复。

### 2026-12-29 · PR #244（`98c70e5`）— 界面精简偏好
- 五科、识图与词库统一精简操作文案：切题只显示箭头，助教入口显示 `AI`。
- 图标能说明操作时省略可见文字，保留读屏名称和简短悬停说明；删除重复提示，保留题目内容、关键状态、错误恢复方法和不可逆操作的说明。

### 2026-12-30 · `e2d6240` & `45898c1` — 五科题目反馈、社区排除投票与纠错讨论区
- 五科接入公开题目反馈、管理员控制阈值的社区排除投票及纠错共享评论；D1 表 `correction_settings`、`correction_votes`、`correction_comments` 按需创建并维护于 `scripts/d1-schema.sql`。

### 2026-12-31 · PR #250 / #248 / #253 & `8a95c2b` — 独立纠错论坛、拼写槽与词库分片
- 上线独立纠错论坛（`forum.html`）；优化词库拼写槽 IME 与光标同步；词库拆分为 `vocab/data/manifest.json` + `vocab/data/shards/{subject}.json`（同时保留整包 `vocab/data/vocab.js`）；修复纠错弹窗中 `courseCfg` 未定义导致的启动异常。

### 2026-12-31 · PR #254 & PR #255（`3419443` / `6a17bc2`）— 模拟自测即时核对与自动跳题
- 模拟自测支持选择「交卷后统一显示答案」或「做完每题即时核对」；即时核对模式支持「答对后自动跳到下一题」，沿用设置中的跳题速度。

### 2027-01-01 · PR #252 / #249 / #256（`a8711fa` / `756b4e3` / `8f4a707`）— 论坛恢复、全局偏好同步隔离与回归修复
- 补全纠错论坛恢复与评论计数；统一跨页全局偏好并按维度隔离同步时间戳（`globalPrefsUpdatedAt` / `coursePrefsUpdatedAt` / `sessionUpdatedAt`）；恢复「反馈题目」弹窗、社区排除同步及遗漏功能，同时保留考试即时核对。

### 2027-01-01 · `c4e0bc9` — 题库跨端兼容（iOS & 网页端）与结构修改 PR 审批规则
- 确立所有学科题库及词库必须同时兼容 iOS 与网页端读取，以及协作者/Agent 修改题库结构须在 PR 标题用中文注明需仓库主同意的规则。

### 2027-01-01 · `a347a65` — MEMORY 时间线重构与强制读写约定
- 将 `MEMORY.md` 重构为按 PR/提交时间顺序记录的日志，并在 `AGENT.md` 与 `AGENTS.md` 中设为开工前强制必读、每次改动必更新。

### 2027-01-01 · main（MEMORY 拆分为时间线与兼容性经验两部分）
- 将 `MEMORY.md` 明确拆分为「时间线记录」与「项目兼容性经验」两部分，并同步更新 `AGENT.md` 与 `AGENTS.md` 中的维护指引。

### 2027-01-01 · PR #257（`feat/ios-native-app`）— 原生 iOS 27 App Phase 0 骨架、单源打包与契约测试
- 在 `ios/` 下搭建纯原生 SwiftUI 工程（`MedQuizKit` Swift Package + `MedQuizApp.xcodeproj`），最低目标 **iOS 27.0**（Xcode 27.3 / Swift 6.4 / iOS 27.3 SDK），界面设计完全独立于 Web CSS，零 WebView。
- 引入原生 `SwiftMath` (`1.8.1`) CoreText/CoreGraphics 数学排版库（`MedQuizMath`），并新增 `ChemLatexPreprocessor` 预处理 `\ce{...}` 化学式。
- 新增 `scripts/sync-ios-bundle.mjs`（单源生成 `ContentBundle`，含 `gitBlobSha` 与 `sha256` 索引，不在 `ios/` 下提交重复题库副本）及 `scripts/export-contract-fixtures.mjs`（基于 `sync-merge.js` 与 `app.js` 调度逻辑导出跨语言黄金测试夹具）。
- 运行期 `GitHubContentUpdater` 比对 GitHub Trees API blob SHA 增量拉取并校验后原子切换覆盖层（限流/不可达时自动回退 Cloudflare Pages `assets/version.json`），绝不改动用户学习记录。
- 在 `functions/_middleware.js`、`scripts/build-dist.mjs` 及对应测试中强化 `/ios` 双层阻断，并将 `ios/GeneratedBundle/`、`ios/DerivedData/`、`ios/**/.build/` 写入 `.gitignore`。
- 验证：`MedQuizKit`（`swift test` 14 项全过）、`MedQuizApp` iOS 27.3 Simulator `xcodebuild` 编译成功且自动打包 `ContentBundle`、Web 全套测试及 `build-dist` 全过。

### 2027-01-01 · PR #257（`feat/ios-native-app`）— Phase 1 + 口令门户与 D1 云同步
- **本地优先存储与引擎**：新增 `QuizEngine`（单选/多选规范化/主观自评/标签墓碑/收藏与超纲）、`QuestionFilterEngine` 与基于系统 `SQLite3` + `FTS5 trigram` 的 `StudyDatabase`（隔离于 `MedQuizContent/` 之外的 `MedQuizUserData/study.sqlite`，支持全库 6,553 题中英与符号毫秒级检索，1～2 字回退 `LIKE`）。
- **原生触控刷题体验**：落地五科完整刷题页（水平分页滑动切题、触觉反馈、双语切换、配图双指缩放、Liquid Glass 浮层底栏、答题卡抽屉、笔记与标签 Sheet）、跨科「复习」中心、全局搜索、可搜索分科词表及刷题/SRS 偏好设置。
- **Keychain 口令门户与五科 D1 增量同步**：新增 `KeychainPassphraseStore`（`PassphraseHelpers` 对齐 `accounts.js` 掩码与可读生成规则）与 `CloudSyncService`（无 `Origin` 头直连五科 `?summary=1` / `?since=` 与 `/api/passphrase-apply`，支持 `reset` 保护并发本地修改）；在「设置」页顶部加入口令门户（验证开启同步、申请新口令、立即同步、断开保留本地数据），并在答题后防抖自动同步与退出页面时触发同步。
- **口令粘贴与表单交互修正**：将设置页口令输入框拆为独立 `Form` 行（ASCII 键盘、关闭自动纠正/大写/联想），下方单独放置原生 `PasteButton` 与独立 `.buttonStyle(.borderless)` 的「清空 / 显示」按钮（通过 `.listRowSeparatorLeading` 对齐行分割线），并给 `PassphraseApplySheet` 的同排按钮补齐 `.borderless` 防连带触发。
- **iOS 视觉收敛约定**：学科列表去除所有图标；首页去除全部卡片与灰色小字说明，仅保留色条、学科名、双语标识、题量/进度与右箭头；刷题页除选择题选项保持卡片（且文字与字母圆标严格垂直居中）外，题干、共用备选答案、解析与笔记均直接平铺并用留白与细分割线区分。
- 验证：`ContentRepository.isUsingOverlay()` 改为比对 `contentHash`；`swift test` 22 项单测全过、Web 隔离测试全过、`xcodebuild` 编译成功并在 `iPhone 18 Pro`（iOS 27.3）模拟器完成浅/深色及滑动切题实机验收。

### 2027-01-01 · PR #257（`feat/ios-native-app`）— Phase 2 模拟自测与统计图表 + 章节页精简 + 全局续刷悬浮栏 + 首次真机安装
- **章节首页精简与刷题底栏弹层**：`CourseDetailView` 移除筛选细则标签，仅保留「自选练习」「模拟自测」与章节列表；刷题页 `AnswerSheetDrawer` 升级为「答题卡 | 题目筛选 | 作答设置」三分段弹层，支持会话内实时状态/题型筛选、随机乱序及「答对后自动下一题」等即时偏好调整。
- **全局 Apple Music 风格续刷悬浮栏**：新增 `ResumePlaybackAccessory` 并通过 iOS 27 原生 `.tabViewBottomAccessory(isEnabled:)` 挂载在 `RootTabView`（刷题/考试页自动隐藏；使用 `focusedCourseStack` 在学科页与模拟自测配置页内自动切换为当前学科入口，其余页面回退至全局最近作答学科），移除学科页内重复的续刷大按钮。
- **Phase 2 模拟自测与 `SwiftUI Charts` 统计**：新增 `ExamEngine`（原子 `B1` 分组抽题、全书/分篇/自选章节/错题/薄弱章节组卷、兼容网页端与 D1 的 `ExamHistoryEntry` 评分与复盘）与 `AnalyticsEngine`；`StudyDatabase` 新增 `meta_dirty` 幂等迁移、`saveRecordsBatch`、`loadAllLastSessions` 与考试记录持久化，`CloudSyncService` 支持无脏题目记录时独立上传考试记录；`ReviewHubView` 整合「复习队列 | 学习统计」（14 天刷题节奏、7 天 SRS 负荷、五科进度、模拟成绩趋势与薄弱章节 Top 5）。
- **工程签名与首次真机安装**：`project.pbxproj` 开启 `CODE_SIGN_STYLE = Automatic`（不硬编码个人 Team ID）；`swift test` 27/27 项全过、`test-middleware` / `test-build-dist` 全过、模拟器多页截图验收通过，并完成 `iPhone 16 Pro Max`（iOS 27.3）首次签名构建与 `devicectl` 安装（首次启动需在设备「设置 → 通用 → VPN 与设备管理」信任开发者证书）。

### 2027-01-01 · PR #257（`feat/ios-native-app`）— Phase 3 AI 助教与纠错区 + 同步分工对齐 + 极简矢量图标 + 交互精修
- **同步策略清晰分工**：做题进度（答题、笔记、标签、模拟记录）保持后台自动增量同步，并将首页右上角刷新与下拉刷新改为手动同步五科做题进度；GitHub 题库内容更新独立留在「设置 → 题库自动跟随（GitHub）」中，首页不再显示题库更新横幅。
- **刷题工具栏去重与学科筛选记忆**：移除刷题页右上角重复的九宫格按钮，底栏 `1 / N` 打开纯「答题卡」，右上角保留单一「筛选」图标（含「题目筛选 | 作答设置」两段）与「AI 助教」入口。新增 `CourseFilterMemory`，按学科持久记忆筛选条件且默认选中「选择题（`mcq`）」（复习队列、全局搜索及纠错讨论直达单题时自动绕过默认筛选）。
- **Phase 3 原生 AI 助教与纠错讨论区**：新增 `MarkdownMathParser`、`AITutorService`（无 `Origin` 头 SSE 流式代理 `/api/ai`、`SSEParser` 与 `: keep-alive`）、`QuestionHTMLParser.readableMarkdown`、`CorrectionsService`（`/api/corrections` 兼容 D1 `0`/`1` 布尔字段），以及原生 `MarkdownMathView`（`SwiftMath` + 表格/代码/引用块）、`AITutorSheet`（防剧透/深度解析模式、模型切换、选图与续写）、`QuestionFeedbackSheet` 和「复习 → 纠错讨论」`CorrectionForumView`。
- **iOS 27 液态玻璃交互精修与纯矢量图标**：AI 助教与纠错评论输入框升级为悬浮 `GlassEffectContainer` 液态玻璃胶囊 + 圆形选图按钮，配合 `.scrollDismissesKeyboard(.interactively)` 与 `.presentationContentInteraction(.scrolls)` 防止弹层/底栏误缩回，`RootTabView` 设为 `.tabBarMinimizeBehavior(.never)`，切题按钮动画调柔为 `.smooth(duration: 0.34)`；修复「近 14 天刷题节奏」横轴刻度截断及 `CorrectionForumView` 行尾评论气泡与数字间距偏宽问题；使用纯 CoreGraphics 生成 1024×1024 无透明通道浅/深色瑞士极简矢量 App 图标（`AppIcon.png` / `AppIcon-Dark.png`）。
- 验证：完成 `AGENTS.md` 全套 Web/隔离/缓存/构建校验、`swift test`（34/34 项全过）及 iOS 27.3 模拟器与 `iPhone 16 Pro Max` 无线签名构建安装验收，并保留现有 4-Tab 极简导航结构提交至 `feat/ios-native-app`。

### 2027-01-01 · `fix/ios-aitutor-warning` — 修复 AI 助教页 Swift 6 并发警告
- 在 `ios/MedQuizApp/MedQuizApp/Features/AI/AITutorSheet.swift` 的 `PhotosPicker` 前提前读取 `vm.pendingAttachments.count` 为局部常量，消除 Swift 6 `@Sendable` 闭包访问 `@MainActor` 属性的编译警告。
- 本机通过 `git update-index --skip-worktree` 排除本地 `project.pbxproj` 个人签名改动，保持远端工程模板不硬编码 `DEVELOPMENT_TEAM`。
- 验证：`swift test`（34/34 通过）、`xcodebuild`（iOS Simulator 零 Swift 警告）与 `test-middleware` / `test-build-dist` 全部通过。

### 2027-01-02 · `feat/native-macos` — 原生 macOS 27 客户端
- 新增 `ios/MedQuizApp/MedQuizMac.xcodeproj`，使用 macOS 27.3 SDK，最低 macOS 27.0。与 iOS 共用 SwiftUI 功能页、MedQuizKit、SwiftMath 及构建时生成的 ContentBundle，不改题库结构、同步协议或 iOS 签名配置。
- Mac 使用原生分栏、学习菜单、续刷入口和可调整大小的弹窗。配图使用 NSImage，助教支持相册和用户选取的图片文件，ImageIO 按像素缩放并校正方向。
- 验证覆盖共享包 34 项测试、iOS 模拟器编译、Mac 本机构建与窗口操作、Web 回归及本地公开目录隔离。未接入生产 D1 测试。

### 2027-01-02 · `feat/native-macos` — Mac 全页练习与左右侧栏
- 按用户反馈，续刷、章节、搜索、复习和考试都在主窗口内打开。左栏答题卡支持跳题和状态标记，底栏自适应展开。AI、笔记标签、筛选设置、纠错与成绩单使用右侧检查器，笔记按题保存。
- 独立验证版使用不同的 Bundle ID、钥匙串服务及禁用出站网络的沙盒，避免与已登录的正式版共用记录。iOS 继续保留触屏分页和弹层。

### 2027-01-02 · `feat/native-macos` — 清理同名构建与离线测试入口
- 确认误启动的 localcheck 版没有出站网络权限。退出该版本，清理测试构建和重复注册，归档 iOS 构建副本，重新启动用户应用目录中的联网版。未更改口令验证、钥匙串或学习数据库。

### 2027-01-02 · `feat/native-macos` — 修复 Mac 侧栏输入区玻璃外溢
- 助教的相册和文件入口收进一个圆形加号菜单。Mac 助教和纠错区的输入框与发送按钮共用单层玻璃外观，保留 iOS 原样式。

### 2027-01-02 · `feat/native-macos` — 统一 Mac 学科页字号与章节行
- 学科页练习入口、篇名和章名使用 14 pt，辅助文字和题数使用 13 pt。按字重区分层级，去掉章节按钮底色，错题数、进度条与题数按列对齐。iOS 保留原字号与章节布局。
- 使用模拟数据渲染已答和未答章节，核对行高及数字对齐。

### 2027-01-02 · `feat/native-macos` — Mac 独立 AppKit 工程
- 按用户要求恢复本轮改动前的 iOS 源码，保留用户本地签名配置。Mac 工程迁至 `macos/MedQuizMac/MedQuizMac.xcodeproj`，指定 macOS 27.3 SDK，独立维护 Mac 界面。
- 主窗口、菜单、分栏、学科导航、章节表、词库表和答题操作条使用 AppKit。题目、公式、助教、考试、复习等页面通过原生托管视图复用。按要求仅编译 Mac Release，未运行本次改版的界面验收或测试。

### 2027-01-02 · `feat/ios-classical-serif-typography` — iOS 英文古典衬线体与可切换中文字体（全苹果系统字体）
- 新增 `TypographyModels.swift`（`EnglishFontStyle` 默认 `Baskerville`，可选 `Iowan Old Style`、`Palatino`、`Charter`、`New York`、`SF Pro`；`ChineseFontStyle` 默认系统黑体，可选 `华文宋体 STSongti-SC`、`华文楷体 STKaitiSC`；`QuestionTextScript.detect` 自动识别纯英文术语题干）及 `StudyPreferences` 兼容默认值（老数据库无字段时无损回退）。
- 新增 `QuestionTypography.swift` 与 `SystemFontDownloader`：全方案仅使用 iPhone 自带/Apple MobileAsset 系统字体（零第三方字体打包），通过 `UIFontDescriptor` `cascadeList` 实现中英混排时英文词项沿用古典衬线；将 `CTFontDescriptorMatchFontDescriptorsWithProgressHandler` 隔离至 `nonisolated static` 方法，避免 Swift 6 在 CoreText 后台回调里插入主队列断言引发崩溃。
- 在 `RichContentView`、刷题页、模拟自测、反馈弹窗、词库、设置（「题目字体与排版」实时预览）和刷题「作答设置」弹层全面接入；`swift test` 36/36 全过、`test-middleware` / `test-build-dist` 全过，iOS 27.3 模拟器与真机签名编译零警告并无线安装验收。

### 2027-01-02 · `feat/native-macos` — 独立 Swiss Clinical Pharmacopoeia 桌面重设计与极简专注架构
- **独立外观与图标**：在 `macos/` 下重建完全独立于网页端与 iOS 的桌面视觉体系（详见 [macos/DESIGN.md](macos/DESIGN.md)）——深矿松石色结构侧栏（`#172326`/`#101719`）、冷白纸面（`#F3F5F3`/`#FFFFFF`）、临床松石绿主色（`#0E6B64`/`#4DC7BE`）、`0.5pt` 细线、`KeycapBadge` 选项条、`ClinicalMasteryStripView` 4 段进度条及重绘的 `MacIcon.appiconset`。
- **零阴影桌面铬框与极简主窗口**：移除 `NSToolbar` 与默认 `NSTableHeaderView`，改为 `.fullSizeContentView` + 透明无分隔线标题栏 + `42pt` / `32pt` 自定义平面顶栏与表头；全局搜索（`NSSearchField`）、续刷卡与同步按钮统一移入左侧栏，总览页去除重复续刷横幅，章节页筛选并入摘要行。
- **专注模式与统一右检查器**：进入刷题/模拟考试自动收起左侧栏（`⌃⌘S` 可随时切换），主区顶栏仅留计数/计时、双语开关与单个纯 AppKit 检查器按钮；答题卡、筛选与排版、笔记标签、纠错、AI 助教、成绩单与词条详情全部收口至右侧检查器并由纯 AppKit 标签条切换。
- **核心交互与排版补强**：接入 AppKit/CoreText 级联古典衬线体（`MacTypography.swift` + `MacFontDownloader`）；重做 2 栏模拟自测配置与 `ClinicalFlowLayout` 筛选芯片；统计页五科进度改为 5 行进度条表；词库页拓宽词性列并支持自定义表头排序；设置聚焦安全的本地键盘监听（`←`/`→`、`A–E`/`1–5`、`Return`、`F`/`M`/`G`/`N`/`I`、`Esc`）。
- **边界保持**：仅修改 `macos/` 与说明文档，未改动或构建 `ios/`，未触及根目录网页 `DESIGN.md` 与生产 D1。清理临时离屏截图工具后重新以 macOS 27.3 SDK 编译安装至 `~/Applications/MedQuizMac.app`。

### 2027-01-02 · `macos/MedQuizMac` — 统一浅/深色桌面外观、去卡片化控件、精简灰字图标化与 macOS 27 红绿灯对齐
- **统一浅色并自然兼容深色模式**：取消左侧栏固定 `.darkAqua` 外观，改用柔雾中性浅灰侧栏/检查器（`#F6F6F4` / `#161615`）搭配纯净白色主画布（`#FFFFFF` / `#1C1C1B`）、单色高对比主按钮（`#1A1A19` / `#EDEDEB`）、克制 Clinical Viridian 语义色与中性墨灰收藏色（`#2F353B` / `#D4D8DC`，与琥珀色待复习/模糊区分），校准深色 `hairline`（`#32322F`）/`track`（`#3A3A37`）与 WCAG AA 对比度并同步更新 `AccentColor.colorset`。
- **去卡片化控件与无缝布局**：新增无边框 `FlatHoverButton`、`FlatInlineTabStrip`、`FlatSearchBoxView`、`FlatInlinePicker`、`FlatCheckboxToggleStyle`、`FlatDropdownMenuButton`；移除列表外框卡片、选项静态描边、冗余灰底工具栏与设置页多层卡片，顶栏直接融合画布并隐藏顶层页面底部分割线。
- **Codex/Claude 风格操作重组**：侧栏顶部置入扁平「继续 · 生化」入口与 `⌘K` 搜索框；`DetailContainerController` 右侧改用纯 AppKit 控件统一 `28pt` 垂直中线并新增直达 `AI 助教` / `检查器` 切换（检查器打开时隐藏重复 `sparkles`）；`StudyControls` 严格对齐 `740pt` 阅读列（左侧图标化收藏/模糊/笔记/`···`，右侧图标化上一题与「下一题 >」）；复习中心与纠错区改为 `32pt` 左对齐消除切页跳动；设置页控件统一右对齐至 `240pt`。
- **精简灰体小字与图标化改版（Opus 设计评审 + 终审 `ship`）**：移除侧栏「工作台」标题与 `0%` 进度、底部改为图标化同步（角标圆点）与设置；总览 KPI 精简为「标签 + 大数字」、课程行压至单行 `42pt`（`character.bubble` 标识双语、`–` 表示 0 进度）；目录页采用紧凑图标+数字摘要与 `timer`/`play.fill` 按钮；刷题页移除 `#1`、「点击查看大图」与已揭晓主观题右上重复的掌握态标签，「答案经核定整理」移入 `checkmark.seal` tooltip，主观自评按钮柔化激活态（`16%` 底色 + `1pt` `55%` 边 + `checkmark`）；答题卡移除「题号索引」标题并图形化标记/图例；AI 助教精简未登录门禁、「提问…」占位与 `paperclip + N`；统计页去卡片化并统一左右柱图非零数值标注、标题改为「薄弱章节」；词库去掉「备注」列并采用中文词性与三档圆点层级图标；设置页图标化显隐/清空/粘贴、说明移入 `info.circle` tooltip、合并云端数量与版本行并默认折叠快捷键。
- **macOS 27 红绿灯对齐修复**：将 `window.toolbar = nil` 替换为无阴影空 `.unified` `NSToolbar`（`displayMode = .iconOnly`，`allowsUserCustomization = false`，保留 `titlebarAppearsTransparent` / `titleVisibility = .hidden` / `titlebarSeparatorStyle = .none`），三栏顶栏 `headerHeight` 升至标准 `52pt`，侧栏 `wordmark` 与收起态 `leadingConstraint` 调整为 `92pt`，实测红绿灯落于 `(x=19/42/65, y=19)`、中心 `26pt`。
- **排版与对比度修复**：修复 `MacQuestionTypography` 在系统默认中文字体下未级联 `Baskerville` 等英文字体的缺陷；修复主观题 `correct`/`wrong` 与自评按钮激活态不一致；非零进度条分段最小宽度钳制为 `3.5pt`；启动时禁用搜索框自动聚焦避免残留光标。
- **边界与验证**：仅修改 `macos/`、`.impeccable/surfaces/macos-medquizmac.md` 与 `MEMORY.md`，保留既有 `ios/` 与 `README.md` 未提交改动及生产 D1 不动；清理临时 `SnapshotHarness` 后重新构建安装 Release 至 `~/Applications/MedQuizMac.app`。

### 2027-01-02 · `feat/ios-classical-serif-typography` — iOS 刷题会话默认改为可重做的做题模式并新增背题模式切换
- **根因与会话态解耦**：此前 `QuizSessionViewModel.isAnswered` / `isRevealed` 直接绑定持久化 `StudyRecord`（`QuizEngine.isDone`），导致章节练习、自选练习、续刷栏及复习队列（待复习/错题/模糊/收藏）中已做过的题目进入后直接锁定并展示旧答案。在 `MedQuizCore` 新增 `QuizSessionMode`（`practice`「做题模式」 / `study`「背题模式」）与 `QuizSessionState`，将本轮作答、多选暂存、主观题揭晓/自评状态与持久化历史记录解耦（不改动题库结构、同步协议与 `macos/`）。
- **默认重做与模式切换**：所有 `QuizSessionView` 入口默认以「做题模式」启动（历史记录、统计与 SRS 保留不变，单选/多选/主观题均可重新作答并更新记录）；刷题页顶部新增原生分段控制器实时切换「做题模式 / 背题模式」（保持当前题目与顺序不变；背题模式直接高亮正确答案与解析、禁用误触提交、屏蔽 `autoNext` 且不显示「漏选」或红叉误导）。底栏「···」新增非破坏性「本题再做一次」，原破坏性操作明确文案为「重置为未做」。
- **AI 助教防剧透加固**：`AIQuestionContext.make(..., spoilerFree: true)` 在防剧透模式下不再携带历史 `userChoice`，且 `QuizSessionViewModel.aiTutorRecord(for:)` 仅在本次会话「做题模式」已提交后才向助教透出本次选项，防止重做前剧透旧答案。
- **验证**：`swift test --package-path ios/Packages/MedQuizKit`（38/38 项测试通过，含新增 `QuizSessionState` 与防剧透单测）、`xcodebuild MedQuizApp`（`generic/platform=iOS Simulator`，Debug，`CODE_SIGNING_ALLOWED=NO`，`** BUILD SUCCEEDED **`，零 Swift 编译警告）、`node scripts/test-middleware.mjs` 与 `node scripts/test-build-dist.mjs`（202 个公开文件）全部通过；未改动 `macos/`、`project.pbxproj`、`README.md` 与生产 D1。

---

## 第二部分：项目兼容性经验（长期踩坑与约束）

### 1. iOS 与网页端双端题库/词库兼容
- **纯 JSON 优先，不依赖 JS 运行时**：iOS 原生客户端通过强类型 `Codable` 直接解码各学科 `data/manifest.json`、`data/shards/ch{num}.json` 及 `vocab/data/manifest.json`、`vocab/data/shards/{subject}.json`，不执行 `questions.js` / `vocab.js` 中的 JS 代码；网页端在分片不可达或 `file://` 模式下回退加载整包 `questions.js` / `vocab.js`。
- **题库富文本与词库跨科复用边界**：全库 6,553 题含原始比较符（如 `<10kD`、`<pI`、`IgG<2 g/L`）、18 道 HTML 表格（含 `colspan`）及嵌套 `<span class="math"><span class="frac">` 米氏方程，原生解析器须采用白名单标签解析且正确递归嵌套 `<span>`；词库分片存在跨科复用条目（按分片累加 2,444 条，按 `id` 去重后为 manifest 记录的 2,399 条），原生汇总加载时必须按 `id` 去重。
- **字段名与类型必须稳定**：manifest 保持 `{ meta, chapters, shardPattern }`（`chapter` 为整数，`title` 为字符串，`subtopics` 为字符串数组）；题目对象保持 `id`/`type`/`stem`/`answer`/`answerEn`/`explanation`/`explanationEn`/`stemEn`/`subType`/`groupId`/`groupPrompt`/`subtopic` 为字符串，`chapter`/`num`/`page` 为整数，`options`/`optionsEn` 为键值映射对象（禁止改为数组），`answerRecovered` 为布尔值，`images` 为可解析的相对路径字符串数组；X 型多选答案按字母排序拼接（如 `"AC"`）。
- **分片与审批同步**：改动题目数据后必须运行 `python3 scripts/build_shards.py` 同步 `manifest.json` 与分片。其他协作者或任何 Agent 提交的 PR 若涉及修改题库结构，**必须在 PR 标题中用中文写明需要仓库主同意**（如 `【修改题库结构-需仓库主同意】`），未经仓库主明确同意不得合并。

### 2. 跨端云同步、存储键与旧数据兼容
- **永久稳定的标识与存储键**：课程 ID 发布后不可变更；本地存储键（`<id>_quiz_memory_v1`、`<id>_quiz_sync_cfg_v1`、`<id>_question_language`）、统一口令键（`medical_quiz_shared_sync_key_v1`）及备份中的课程 ID 必须保持向后兼容。
- **D1 命名空间与 UMD 共享合并**：生化沿用历史 `sync:v1:`（含旧版 KV 迁移兼容），其余学科使用 `<id>:v1:`；`sync-merge.js` 保持 UMD 导出，以同时兼容浏览器 `<script>` 和 Node / Cloudflare Pages Functions 模块加载。
- **向后兼容旧客户端载荷**：合并同步数据时，缺失 `globalPrefsUpdatedAt` / `coursePrefsUpdatedAt` 须回退到 `prefsUpdatedAt`，缺失 `updatedAt` 须回退到 `lastReviewedAt`；通过保留未知扩展字段与标签 tombstone 防止旧端或并发同步丢字段、让已删标签复活。
- **生产 D1 平滑演进**：新增列或表（如 `sync_users.record_count`、`correction_*`）须具备按需初始化或缺列兜底；本地测试严禁连接生产 D1，必须仅使用内存 SQLite。

### 3. 移动端 Safari、输入法与前端交互兼容
- **防自动放大与安全区**：移动端输入框保持 `font-size: 16px` 避免 iOS Safari 聚焦自动放大；底部保留 `env(safe-area-inset-bottom)` 适配 Safari 悬浮底栏；移动端 `390×844`（浅色/深色）与桌面 `1440×900` 均须零横向溢出（`scrollWidth <= innerWidth`）。
- **选词复制与拖拽保护**：选择题选项保持 `<div class="option-btn" role="button">`（勿替换为原生 `<button>`），配合 `user-select: text` 与拖拽选区保护，避免 Safari/移动端无法选词复制。
- **IME 合成与自托管字体**：词库拼写槽须妥善处理 IME 合成态与光标同步；KaTeX + `mhchem` 与 `woff2` 字体保持自托管于 `vendor/katex/`，禁止切回外链 CDN。
- **AI 助教流式解析容错**：`htmlToReadableText()` 须安全处理 `DocumentFragment`（`nodeType === 11`）及 `<sub>`/`<sup>`；流式 Markdown + KaTeX `parseBlocks()` 不得因半行输入（如未闭合表格行或标题）死循环，并保持 12 秒 SSE 心跳与宽裕的 `max_output_tokens`。

### 4. 发布更新、缓存分层与 Cloudflare Pages 兼容
- **温和更新、不损本地数据**：联网优先读取最新部署并通过 `assets/version.json` 提示用户自行刷新；绝不强制整页刷新或清空站点数据/本地学习记录，保留已加载内容与题库整包回退。
- **路由与静态资源边界**：新增静态路径须同步维护 `_headers` 与 `_routes.json`（遵守 Cloudflare Pages `_routes.json` 100 条规则上限；课程 HTML 入口走 `functions/_middleware.js` 以执行服务端维护开关）；内部文档（`*.md`）、`scripts/`、`functions/`、`data/raw/`、`ios/` 必须排除在公开 `dist/` 之外，并用 `node scripts/test-headers.mjs`、`node scripts/test-middleware.mjs`、`node scripts/test-build-dist.mjs` 回归校验。

### 5. Apple 原生客户端
- Mac 专项任务只改 `macos/` 下的工程和界面，不改动或构建 iOS 工程。只读引用既有 MedQuizKit 包和打包脚本。Mac 沙盒使用独立本地数据库，通过统一口令与其他端同步。
- macOS 的 sheet 可能仅显示工具栏操作组的首个控件。多项操作使用 `studyActions`。Mac 只渲染当前题。全局搜索在同一个详情页内切换结果与练习，避免嵌套导航反复布局，已验证搜索直达章节中段。右侧检查器以题目 ID 隔离状态，不能覆盖章节标题。验收应覆盖章节、续刷、搜索跳题和模拟考试。
- Mac 构建目录使用 `.noindex` 后缀。离线 UI 验证版须单独命名，测试结束后退出、注销并移除临时应用，使用 Spotlight 核对仅保留安装版。
- macOS 玻璃容器内的文本框和按钮使用 plain 样式，先按轮廓裁切内容，再绘制外层玻璃。相邻独立玻璃控件关闭融合间距。
- **macOS 27 零阴影铬框与分栏约束**：系统 `NSTableHeaderView` 在 macOS 27 上会带出明显投影，而 `window.toolbar = nil` 会退回旧式 `32pt` 紧凑标题栏（红绿灯挤在 `(x=9, y=9)` 紧贴大圆角）。现行推荐解法：保持 `titlebarAppearsTransparent = true`、`titleVisibility = .hidden`、`titlebarSeparatorStyle = .none`，挂载空 `NSToolbar`（`displayMode = .iconOnly`，`allowsUserCustomization = false`，`window.toolbarStyle = .unified`），将三栏自定义平面顶栏设至标准 `52pt`（红绿灯同心落于 `(x=19/42/65, y=19)`、中心 `26pt`），侧栏 `wordmark` 与收起态左侧避让边距设为 `92pt`（避开绿灯右缘 `79pt`）。使用 `NSSplitViewController` 时严禁覆写 `split.splitView.delegate`（触发 `NSInternalInconsistencyException`），改为 KVO 监听 `NSSplitViewItem.isCollapsed`。
- **macOS `NSHostingView` 边框按钮与键盘焦点安全**：在分栏动画调整宽度期间，`NSHostingView` 内带边框按钮易被右侧裁切，顶栏切换与检查器标签应直接使用纯 AppKit `NSButton`。禁止给底部切题按钮绑定裸方向键 `keyEquivalent`（会劫持文本框光标），统一在 `StudyWindow` 用 `NSEvent.addLocalMonitorForEvents(matching: .keyDown)` 拦截并跳过 `NSTextView`/`NSTextField` 焦点及输入法组合态。
- **macOS 命令行构建隔离**：勿在 `xcodebuild` 命令行全局传 `PRODUCT_NAME=...`，否则会覆盖 SPM 依赖包（如 `MedQuizMath`、`SwiftMath`）产物名导致重复编译报错；CoreText 字体异步下载回调需置于 `nonisolated static` 方法以符合 Swift 6 并发检查。
- **macOS 27 AppKit/SwiftUI 混排与动态深色陷阱**：SwiftUI `Menu`（`.menuStyle(.borderlessButton)`）置于 `NSHostingView` 内易导致顶栏垂直偏底并将 `chevron.down` 错置于文字左侧，顶栏与关键下拉控件应使用纯 AppKit `FlatHoverButton`（显式设 `attributedTitle` 着色与 `imagePosition = .imageTrailing`）配合 `NSMenu`；`MacQuestionTypography` 在 `chineseFont == .system` 且 `englishFont != .system` 时仍须将英文主字体级联到 `PingFangSC`；深色模式高亮度语义填充（如 `#4CC393` / `#E8B256`）上的激活态文字禁止硬编码 `.white`，若使用实心填充须改用动态 `onPrimaryBtnColor`（`#FFFFFF` / `#161615`），或如主观自评按钮改用 `16%` 语义浅底 + `1pt` `55%` 边框 + 语义色文字与 `checkmark`。
