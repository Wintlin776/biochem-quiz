# MedQuiz Mac 设计系统（统一浅色 / 深色原生桌面）

本文件记录原生 macOS 桌面客户端（`macos/MedQuizMac/`，macOS 27.3 SDK，最低 macOS 27.0）的独立视觉规范与交互约束。网页端午夜学院蓝规范仍由根目录 [DESIGN.md](../DESIGN.md) 维护，两者互不共用视觉令牌。

## 1. 设计取向

- **气质**：参照 Codex 与 Claude macOS 桌面端的克制质感——取消深色侧栏割裂感，采用柔雾中性浅灰侧栏/检查器搭配纯净白色主画布，并在深色模式下整体同步切换为低眩光石墨深色。
- **去卡片化层级**：依靠温和面色差、`0.5pt` 细线（`ClinicalHairline`）、字重与等宽数字（`monospacedDigitSystemFont`）组织界面；移除外层列表卡片框、带描边次级按钮、带描边选项卡片与冗余灰底工具栏，零投影、零液态玻璃外溢。
- **核心原则**：主画布专注阅读与作答；顶栏与底栏直接融合画布底色；常用入口与操作按使用关系收敛成组。

## 2. 色彩令牌（`DesignSystem/AppTheme.swift`）

### 左侧导航栏与右侧检查器（浅/深色动态切换，不锁定 `.darkAqua`）

| 令牌 | 浅色模式 | 深色模式 | 用途 |
|---|---|---|---|
| `railBg` | `#F6F6F4` | `#161615` | 侧栏与右侧检查器背景 |
| `railBorder` | `#E6E6E2` | `#282826` | 侧栏内细分割线 |
| `railInkPrimary` | `#181817` | `#EDEDEB` | 主文字与选中项文字 |
| `railInkSecondary` | `#575752` | `#A3A39E` | 次级文字与图标 |
| `railInkMuted` | `#64645E` | `#90908A` | 分组标题、占位提示与次要百分比（AA 校准） |
| `railHover` | `#000000` (4.5%) | `#FFFFFF` (6%) | 悬停浅洗 |
| `railActiveBg` | `#000000` (7.5%) | `#FFFFFF` (10%) | 选中项底色（中性单色） |
| `railActiveInk` | `#181817` | `#F5F5F3` | 选中项文字与图标 |
| `railControlBg` | `#000000` (4.5%) | `#FFFFFF` (7%) | 搜索框底槽 |
| `railBadgeAmberBg` / `railBadgeAmberInk` | `#B45309` (12%) / `#9A4608` | `#E8B256` (20%) / `#F4CA7B` | 待复习计数徽章 |

### 工作区画布与表层

| 令牌 | 浅色模式 | 深色模式 | 用途 |
|---|---|---|---|
| `canvasBg` | `#FFFFFF` | `#1C1C1B` | 主画布、顶栏、底栏与开放式列表 |
| `paperBg` | `#FFFFFF` | `#242422` | 输入框、对话输入器与选中分段块 |
| `surfaceTint` | `#F7F7F5` | `#222220` | 无边框软底面板（统计图表、排版预览、表格表头） |
| `chromeBg` | `#FFFFFF` | `#1C1C1B` | 与画布无缝衔接的兼容令牌 |
| `subtleBg` | `#EFEFEC` | `#2A2A28` | 无边框次级按钮、键帽、禁用主按钮 |
| `hoverBg` | `#F2F2EF` | `#272725` | 幽灵按钮、列表行与选项悬停底色 |
| `activePillBg` | `#EAEAE6` | `#2F2F2C` | 筛选标签选中底色、用户对话气泡 |
| `selectedRowBg` | `#EBEBE7` | `#2B2B29` | 词库选中行 |
| `hairline` | `#E6E6E2` | `#32322F` | `0.5pt` 分割线 |
| `strongBorder` | `#D2D2CC` | `#3E3E3B` | 输入框聚焦框与未勾选复选框描边 |

### 文字、操作色与语义令牌

| 令牌 | 浅色模式 | 深色模式 | 用途 |
|---|---|---|---|
| `inkPrimary` / `inkSecondary` / `inkTertiary` | `#181817` / `#4E4E49` / `#767670` | `#EDEDEB` / `#A3A39E` / `#8E8E89` | 文字层级（AA 校准） |
| `primaryBtnBg` / `primaryBtnHover` / `onPrimaryBtn` | `#1A1A19` / `#30302E` / `#FFFFFF` | `#EDEDEB` / `#FFFFFF` / `#161615` | 高对比度单色主按钮与深色激活态反色文字 |
| `accent` / `accentHover` / `accentSoft` / `onAccent` | `#0F6B66` / `#0B5450` / 10% / `#FFFFFF` | `#52C7BF` / `#68D6CE` / 16% / `#0B1514` | Clinical Viridian（仅用于进度、链接与语义提示） |
| `correct` / `wrong` / `fuzzy` / `bookmark` | `#166E4E` / `#B53224` / `#8E5206` / `#2F353B` | `#4CC393` / `#F07264` / `#E8B256` / `#D4D8DC` | 掌握态与标记语义色（收藏采用中性墨灰，与琥珀色模糊/待复习区分） |
| `track` | `#E9E9E5` | `#3A3A37` | 进度条空槽 |

学科低饱和色标：生化 `#0F766E`/`#4FD1C5`，组胚 `#635599`/`#A69AE0`，免疫 `#B8652E`/`#E59B67`，解剖 `#2E669E`/`#73ACE3`，马原 `#993E51`/`#DF7F93`。

## 3. 去卡片化控件体系（`DesignSystem/Platform.swift`）

- **`FlatHoverButton`**：AppKit 无边框按钮（`.ghost` / `.tonal` / `.primary` / `.railGhost`），显式使用 `attributedTitle` 着色以兼容浅/深色切换，支持 `imagePosition = .imageTrailing` 贴合下拉箭头。
- **`FlatInlineTabStrip` & `FlatInlinePicker`**：无边框中性胶囊分段，替代系统凸起/带竖线的 `NSSegmentedControl`。
- **`FlatSearchBoxView`**：无静态边框的 `30pt` 柔色搜索栏，聚焦时显示 `1pt strongBorder`；启动时不抢占 `initialFirstResponder`。
- **`FlatDropdownMenuButton`**：将纯 AppKit `FlatHoverButton` + `NSMenu` 封装供 SwiftUI 调用，避免 macOS 27 SwiftUI `Menu` 将下拉箭头错置于文字左侧。
- **`FlatCheckboxToggleStyle`**：未勾选态带 `strongBorder` 描边，勾选态使用单色高对比填充。
- **`ClinicalButtonStyle` / `ClinicalChip` / `KeycapBadge`**：全系去除静态描边；禁用主按钮采用 `subtleColor` 底色 + `inkTertiaryColor` 文字；`DesktopSectionCard` 改为无边框 `surfaceTintColor` 内嵌区（仅用于图表、历史记录与预览）。
- **`ClinicalMasteryStripView` / `ClinicalMasteryStripNSView`**：4 段比例掌握度条，非零分段最小宽度 `3.5pt`，确保 `1%` 进度清晰可辨。

## 4. 排版与字体级联（`DesignSystem/MacTypography.swift`）

- **界面与数字**：系统无衬线字体；题量、正确率、计时与页码统一使用等宽数字（`monospacedDigitSystemFont`）。
- **题目正文**：通过 AppKit/CoreText `cascadeList` 实现中英混排级联（`MacQuestionTypography`）。英文默认 `Baskerville`（支持切换 `Iowan Old Style`、`Palatino`、`Charter`、`New York`、`SF Pro`）；即使中文字体保持系统默认（黑体），仍会将英文主字体级联至 `PingFangSC-Regular` / `PingFangSC-Semibold`，确保题干与实时预览中的英文专业术语正确呈现衬线体。
- **异步字体下载**：`MacFontDownloader` 将 `CTFontDescriptorMatchFontDescriptorsWithProgressHandler` 隔离至 `nonisolated static` 方法，避免 Swift 6 后台回调触发主队列断言。

## 5. 窗口架构与布局度量

- **窗口**：默认 `1260×800`，最小 `980×620`；启用 `.fullSizeContentView`、`titlebarAppearsTransparent = true`、`titleVisibility = .hidden`、`titlebarSeparatorStyle = .none`，并挂载空 `NSToolbar`（`identifier: "MedQuizEmptyTitlebarSpacer"`，`displayMode = .iconOnly`，`allowsUserCustomization = false`，`toolbarStyle = .unified`）。在 macOS 27.3 上该方案可避免 `toolbar = nil` 回退到旧式 `32pt` 紧凑标题栏，使红绿灯落于同心位置 `(x=19/42/65, y=19)`（中心 `26pt`），且无阴影、无毛玻璃遮挡、不拦截点击；设置 `window.initialFirstResponder = split.view` 避免启动时搜索框残留光标。
- **三栏分栏**：标准 `NSSplitViewController` + `NSSplitViewItem(viewController:)`（左栏 `218–272pt`，主区最小 `520pt`，右检查器 `320–480pt`）。禁止覆写 `splitView.delegate`，改用 KVO 监听 `leftItem.isCollapsed` 动态调整红绿灯避让边距（展开 `18pt` / 收起 `92pt`，避开绿灯右缘 `79pt`）；侧栏 `wordmark` 左边距同步为 `92pt`。
- **固定度量与无缝顶栏**：三栏顶栏统一 `52pt`（背景直接融入 `canvasBg` / `railBg`，顶层浏览页隐藏底部分割线），自定义无阴影表头 `32pt`，底栏 `48pt`，题目阅读列最大宽度 `740pt`，圆角 `cardRadius 10pt` / `controlRadius 7pt` / `keycapRadius 6pt`。
- **纯 AppKit 顶栏**：`DetailContainerController` 右侧所有控件（同步提示、题号计数、`中 ⌄` 语言菜单、考试计时、`交卷`、`AI 助教` 与 `检查器` 开关）全部使用纯 AppKit 控件在同一 `28pt` 垂直中线上对齐，并与右侧检查器统一采用中性单色激活态胶囊；非考试页返回按钮仅保留箭头图标；检查器打开时隐藏顶栏重复的 `sparkles` 图标。

## 6. Codex / Claude 风格布局、去灰字精简与专注刷题

- **侧栏**：顶部置入无边框扁平「继续 · 生化」入口与 `FlatSearchBoxView`（右侧 `⌘K` 键帽）；中部去掉「工作台」冗余分组标题、仅保留「学科」导航（隐藏 `0%`，仅对有进度学科标百分比）；底部细线下方仅保留带角标圆点的图标化「同步」与「设置」。
- **开放式主页面**：题库总览、学科章节、复习中心、纠错讨论、学习统计与医学词库均采用左对齐 `32pt` 边距的无外框开放列表与圆角悬停行。总览页 KPI 仅保留「标签 + 大数字」，课程行压至单行 `42pt`（双语改用 `character.bubble` 图标，0 进度显示 `–`）；学科目录采用紧凑图标+数字摘要（`24 / 2,174 ✓16 ⏱8 ⊗4 ?4 🔖1`）与 `timer`/`play.fill` 按钮；复习中心图标化刷新并去掉重复计数与空态说明；学习统计去除图表外框卡片与虚线竖网格，左右图统一在非零柱顶显示数值，标题精简为「薄弱章节」并提供悬停箭头；医学词库去掉「备注」列（4 列宽排中文释义），词性显示中文标签（含 `词根/词缀`），层级以三种圆点图标（核心/辨识/拓展）+ tooltip 区分。
- **专注模式（Focus Study）**：进入刷题或模拟考试自动收起左侧栏，退出后自动恢复（随时可按 `⌃⌘S` 切换）；去掉 `#1` 题号与「点击查看大图」，将「答案经核定整理」移入 `checkmark.seal` tooltip；主观题揭晓答案后隐藏右上角重复的掌握态标签，自评按钮统一使用「已掌握 / 模糊 / 未掌握」，激活态改用柔化底色（`16%` 语义色）+ `1pt` `55%` 边框 + `checkmark`（快捷键 `1/2/3` 放入 tooltip）；笔记头与编辑入口图标化，正文提升至 `inkPrimary`。
- **居中对齐底栏**：`StudyControls` 与正文严格同宽对齐（`.frame(maxWidth: 740).frame(maxWidth: .infinity).padding(.horizontal, 32)`），左侧为图标化操作（收藏/模糊/笔记/`···`），右侧为纯图标上一题与「下一题 >」成组锚定。
- **统一右检查器**：底色与侧栏一致（`railBg`），容纳答题卡、筛选与排版、笔记标签、纠错、AI 助教、成绩单与词条详情；答题卡移除刷题页「题号索引」标题，格子与图例均采用 `bookmark.fill`/`flag.fill` 图形标记；AI 助教精简未登录门禁、移除「快捷提问」标题，采用 `paperclip + N` 与「提问…」占位；词库检查器复制操作图标化。
- **设置页**：开放式细线分区，左对齐 `32pt`，说明收进 `info.circle` tooltip，口令区显隐/清空/粘贴全部图标化并合并云端数量与版本行，移除「实时排版预览」「已就绪」及冗余开发项，快捷键改为默认折叠的 `DisclosureGroup`，重置覆盖层提供确认弹窗；右侧控件严格右对齐至 `240pt`。
- **滚动条**：`SourceController`、`CatalogController` 与 `VocabularyController` 默认设为 `.overlay`，减少对开放画布的割裂。

## 7. 键盘快捷键

- **全局菜单**：`⌘1` 题库总览 · `⌘2` 复习中心 · `⌘3` 学习统计 · `⌘4` 纠错讨论 · `⌘5` 医学词库 · `⌘K`/`⌘F` 聚焦侧栏搜索 · `⇧⌘R` 继续刷题 · `⌘R` 同步进度 · `⌘[` 返回 · `⌘,` 设置 · `⌃⌘S` 切换左栏 · `⌥⌘I` 切换右检查器 · `⌘L` 筛选与排版 · `⌘J` AI 助教 · `⌃⌘F` 全屏。
- **刷题 / 考试（仅在非文本输入焦点下生效）**：`←`/`→` 切题 · `A–E`/`1–5` 作答或主观自评 · `Return` 提交多选或展开主观答案 · `F` 收藏（考试中为标记待查） · `M` 标为模糊（练习） · `G` 答题卡 · `N` 笔记（练习） · `I` AI 助教（练习） · `Esc` 收起检查器或返回（不拦截输入法组合态）。
