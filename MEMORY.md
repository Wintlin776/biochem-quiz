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

---

## 第二部分：项目兼容性经验（长期踩坑与约束）

### 1. iOS 与网页端双端题库/词库兼容
- **纯 JSON 优先，不依赖 JS 运行时**：iOS 原生客户端通过强类型 `Codable` 直接解码各学科 `data/manifest.json`、`data/shards/ch{num}.json` 及 `vocab/data/manifest.json`、`vocab/data/shards/{subject}.json`，不执行 `questions.js` / `vocab.js` 中的 JS 代码；网页端在分片不可达或 `file://` 模式下回退加载整包 `questions.js` / `vocab.js`。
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
