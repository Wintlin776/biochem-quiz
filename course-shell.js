/* Shared course quiz shell renderer.
 * Runs in document order after course-config.js and before app.js so all DOM IDs
 * exist before app.js executes boot(), over both HTTP(S) and file://.
 */
(function () {
  "use strict";

  if (!document.body || document.getElementById("app")) return;

  const courseId = document.documentElement.dataset.course || "";
  const courses = window.QuizCourses || {};
  const course = courses[courseId] || {};
  const shell = course.shell || {};
  const isRoot = Boolean(course.page);

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  const brandHeading = shell.brandHeading || (course.name ? `${course.name}题库` : "题库");
  const searchPlaceholder = shell.searchPlaceholder || course.searchPlaceholder || "搜索题干、选项、答案或笔记";
  const backHref = shell.backHref || (isRoot ? "index.html" : "../index.html");
  const backLabel = shell.backLabel || "首页";
  const backTitle = shell.backTitle || "返回题库首页";
  const initialStageTitle = shell.initialStageTitle || "";
  const initialStageMeta = shell.initialStageMeta || "";
  const missingAnswerBadgeText = shell.missingAnswerBadgeText || "缺答提示";
  const missingAnswerBadgeTitle = shell.missingAnswerBadgeTitle || "原题缺少印刷答案，可供复习参考";
  const explanationSubtitle = shell.explanationSubtitle || "考点解析";
  const portalSyncHref = shell.portalSyncHref || (isRoot ? "index.html?sync=1" : "../index.html?sync=1");
  const showLangRow = Boolean(course.bilingual || course.showSourcePage);

  const html = `
  <a class="skip-link" href="#main-content">跳转到主要内容</a>
  <div id="app" class="app-shell">
    <!-- Top Header -->
    <header class="topbar">
      <div class="topbar-left">
        <button id="btnToggleNav" class="icon-btn" title="展开/收起章节目录" aria-label="章节目录">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h10"/></svg>
        </button>
        <a class="portal-back" href="${escapeHtml(backHref)}" title="${escapeHtml(backTitle)}" aria-label="${escapeHtml(backTitle)}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/></svg>
          <span>${escapeHtml(backLabel)}</span>
        </a>
        <button id="btnGoHome" class="brand" type="button" title="返回学习总览" aria-label="返回学习总览">
          <svg class="brand-overview-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/>
            <rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/>
            <rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/>
            <rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>
          </svg>
          <span class="brand-compact-label">总览</span>
          <span class="brand-text">
            <strong>${escapeHtml(brandHeading)}</strong>
          </span>
        </button>
      </div>

      <div id="topbarSearch" class="topbar-center">
        <div class="search-wrap">
          <label for="globalSearch" class="sr-only">搜索题目</label>
          <svg class="search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
          <input id="globalSearch" type="search" placeholder="${escapeHtml(searchPlaceholder)}" autocomplete="off" />
          <button id="btnClearSearch" class="search-clear hidden" title="清除搜索" aria-label="清除搜索">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
          </button>
        </div>
      </div>

      <div class="topbar-right">
        <button id="btnToggleSearch" class="icon-btn search-toggle-btn" type="button" title="搜索题目（/）" aria-label="搜索题目" aria-expanded="false" aria-controls="topbarSearch">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
          <span class="search-active-dot" aria-hidden="true"></span>
        </button>
        <button id="btnReviewQueue" class="pill-btn accent-subtle" title="进入今日待复习队列">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg>
          <span class="pill-label">待复习</span>
          <span id="dueCountBadge" class="badge-num">0</span>
        </button>
        <button id="btnFontSize" class="icon-btn" title="切换字号（标准/大号/特大）" aria-label="切换字号">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 18L9 6l5 12"/><path d="M6.2 13.5h5.6"/><path d="M15.5 18v-6.5a2.5 2.5 0 0 1 5 0V18"/><path d="M15.5 15h5"/></svg>
        </button>
        <button id="btnTheme" class="icon-btn" title="切换深浅色主题" aria-label="切换主题">
          <svg class="icon-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>
          <svg class="icon-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>
        </button>
        <button id="btnCloudSync" class="icon-btn sync-btn" title="多端云同步（未开启）" aria-label="多端云同步">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17.5 19H7a4.5 4.5 0 0 1-.8-8.93A5.5 5.5 0 0 1 16.9 8.5a4 4 0 0 1 .6 10.5z"/></svg>
          <span id="syncDot" class="sync-dot" aria-hidden="true"></span>
        </button>
        <button id="btnDataMenu" class="icon-btn" title="数据备份与设置" aria-label="数据备份与设置">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m0 0l-4-4m4 4l4-4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>
        </button>
        <button id="btnToggleSheet" class="icon-btn" title="展开/收起答题卡" aria-label="答题卡">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="4" width="7" height="7" rx="1.5"/><rect x="14" y="4" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>
        </button>
      </div>
    </header>

    <!-- Main 3-Column Workspace -->
    <div class="workspace">
      <!-- Backdrop for mobile drawers -->
      <div id="drawerBackdrop" class="drawer-backdrop hidden"></div>

      <!-- Left Sidebar: Modes + Chapters -->
      <aside id="leftSidebar" class="sidebar-left" aria-label="章节目录">
        <nav class="mode-nav" aria-label="学习模式">
          <button class="mode-btn active" data-mode="practice">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
            <span>刷题模式</span>
          </button>
          <button class="mode-btn" data-mode="study">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H2z"/><path d="M22 4h-7a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h8z"/></svg>
            <span>背题模式</span>
          </button>
          <button class="mode-btn" data-mode="review">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>
            <span>记忆复习</span>
            <span id="navDueCount" class="nav-count">0</span>
          </button>
          <button class="mode-btn" data-mode="wrong">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M15 9l-6 6M9 9l6 6"/></svg>
            <span>错题本</span>
            <span id="navWrongCount" class="nav-count danger">0</span>
          </button>
          <button class="mode-btn" data-mode="bookmark">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
            <span>收藏夹</span>
            <span id="navBookmarkCount" class="nav-count">0</span>
          </button>
          <button class="mode-btn" data-mode="exam">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2"/><path d="M9 2h6"/></svg>
            <span>模拟自测</span>
          </button>
          <button class="mode-btn" data-mode="notes">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>
            <span>我的笔记</span>
            <span id="navNotesCount" class="nav-count">0</span>
          </button>
          <button class="mode-btn" data-mode="excluded">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>
            <span>超纲 / 💩</span>
            <span id="navExcludedCount" class="nav-count">0</span>
          </button>
        </nav>

        <div class="sidebar-divider"></div>

        <div class="chapter-header-row">
          <span class="sidebar-label">章节目录</span>
          <button id="btnAllChapters" class="link-btn">全书</button>
        </div>
        <div id="chapterTree" class="chapter-tree"></div>
      </aside>

      <!-- Center Content Stage -->
      <main id="main-content" class="study-column" tabindex="-1">
        <div id="mainStage" class="main-stage">
        <!-- Dashboard / Home View -->
        <section id="homeView" class="home-view hidden"></section>

        <!-- Exam Setup View -->
        <section id="examSetupView" class="exam-setup-view hidden"></section>

        <!-- Exam Result Summary View -->
        <section id="examResultView" class="exam-result-view hidden"></section>

        <!-- Quiz / Study Stage -->
        <section id="quizView" class="quiz-view">
          <!-- Context & Filter Bar -->
          <div class="stage-toolbar">
            <div class="stage-title-group">
              <h1 id="stageTitle" class="stage-title">${escapeHtml(initialStageTitle)}</h1>
              <span id="stageMeta" class="stage-meta">${escapeHtml(initialStageMeta)}</span>
            </div>
            <div id="chapterTagBar" class="chapter-tag-bar hidden" role="group" aria-label="本章标签">
              <button id="btnChOutOfScope" class="ch-tag-btn tag-oos" type="button" aria-pressed="false" title="将整章标为超纲（刷题与组卷时自动跳过）">整章超纲</button>
              <button id="btnChPoop" class="ch-tag-btn tag-poop" type="button" aria-pressed="false" title="将整章标为 💩（刷题与组卷时自动跳过）">整章 💩</button>
            </div>
            <div id="notesExportBar" class="notes-export-bar hidden" role="group" aria-label="导出学习资料">
              <button id="btnExportNotesMd" class="export-action-btn" type="button" title="导出当前筛选笔记为 Markdown 复习讲义">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
                <span>导出 Markdown</span>
              </button>
              <button id="btnExportNotesAnki" class="export-action-btn" type="button" title="导出当前筛选笔记为 Anki 制表符卡片（TSV）">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="9" y1="10" x2="9" y2="20"/></svg>
                <span>导出 Anki TSV</span>
              </button>
            </div>
            <div id="examTimerWrap" class="exam-timer hidden">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2"/></svg>
              <span id="examTimer">00:00</span>
              <button id="btnSubmitExam" class="btn-primary btn-sm">交卷评分</button>
            </div>
          </div>

          <div id="filterBar" class="filter-bar">
            <div class="mobile-filters">
              <select id="chapterSelect" class="compact-select" aria-label="选择章节"></select>
              <select id="typeSelect" class="compact-select" aria-label="题型筛选"></select>
            </div>
            <div class="filter-group hidden" id="excludedTagFilters" role="group" aria-label="标签筛选">
              <button class="chip active" data-ex-tag="all">全部已排除</button>
              <button class="chip" data-ex-tag="outOfScope">仅看超纲</button>
              <button class="chip" data-ex-tag="poop">仅看 💩</button>
            </div>
            <div class="filter-group" id="typeFilters" role="group" aria-label="题型筛选"></div>
            <div class="filter-group" id="statusFilters" role="group" aria-label="状态筛选">
              <select id="statusSelect" class="compact-select" aria-label="按掌握状态筛选">
                <option value="all">全部状态</option>
                <option value="unseen">未作答</option>
                <option value="wrong">答错 / 未掌握</option>
                <option value="fuzzy">有点模糊</option>
                <option value="mastered">答对 / 已掌握</option>
                <option value="due">待复习</option>
              </select>
              <button id="btnAutoNext" class="auto-next-switch" type="button" role="switch" aria-checked="false" title="选择题答对或主观题标为「已掌握」后自动跳转下一题">
                <span class="auto-next-content">
                  <svg class="auto-next-track" width="38" height="22" viewBox="0 0 38 22" aria-hidden="true" focusable="false">
                    <rect width="38" height="22" rx="11" fill="#6b7280" />
                    <circle cx="11" cy="11" r="8" fill="#fff" />
                  </svg>
                  <span>答对自动下一题</span>
                </span>
              </button>
              <button id="btnResumeHint" class="link-btn hidden">回到上次题号</button>
            </div>
          </div>

          <!-- Progress Track -->
          <div class="thin-progress" aria-hidden="true">
            <div id="stageProgressFill" class="thin-progress-fill" style="width: 0%"></div>
          </div>

          <!-- Empty State -->
          <div id="emptyState" class="empty-state hidden">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9 10h.01M15 10h.01M9.5 15.5c1.5-1 3.5-1 5 0"/></svg>
            <h2 id="emptyTitle">当前筛选下暂无题目</h2>
            <p id="emptyDesc">试试切换筛选条件、清空搜索关键词或选择其他章节。</p>
            <button id="btnEmptyReset" class="btn-secondary">重置筛选条件</button>
          </div>

          <!-- Question Card -->
          <article id="questionCard" class="question-card">
            <div class="q-meta-row">
              <div class="q-badges">
                <span id="qTypeBadge" class="q-badge">A1 型题</span>
                <span id="qChapterBadge" class="q-badge subtle">第 1 章</span>
                <span id="qNumberBadge" class="q-num">第 1 题</span>
                <span id="qStatusPill" class="q-status hidden"></span>
                <span id="qChapterTagBadge" class="q-badge tag-badge hidden"></span>
                <span id="qRecoveredBadge" class="q-badge recovered hidden" title="${escapeHtml(missingAnswerBadgeTitle)}">${escapeHtml(missingAnswerBadgeText)}</span>
              </div>
              <div class="q-actions">
                <button id="btnWrongResolve" class="tool-btn hidden" title="将此题移出错题本">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>
                  <span>移出错题</span>
                </button>
                <button id="btnToggleAi" class="tool-btn ai-btn" type="button" title="打开 Gemini AI 助教（针对当前题目提问）" aria-expanded="false" aria-controls="aiTutorSection">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/></svg>
                  <span>AI 助教</span>
                </button>
                <button id="btnTagOutOfScope" class="tool-btn tag-oos" type="button" title="标为超纲（刷题与组卷将跳过）" aria-pressed="false">
                  <span>超纲</span>
                </button>
                <button id="btnTagPoop" class="tool-btn tag-poop" type="button" title="标为 💩（刷题与组卷将跳过）" aria-pressed="false">
                  <span>💩</span>
                </button>
                <button id="btnBookmark" class="tool-btn" title="收藏题目（F）" aria-pressed="false">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
                  <span>收藏</span>
                </button>
              </div>
            </div>

            <div class="lang-row${showLangRow ? "" : " hidden"}">
              <div id="questionLanguage" class="lang-switch" role="group" aria-label="题目语言"></div>
              <span id="sourcePage" class="muted-small"></span>
            </div>
            <div id="groupPromptBanner" class="group-prompt hidden"></div>

            <div id="qStem" class="q-stem"></div>

            <div id="qImages" class="q-images hidden"></div>

            <!-- MCQ Options -->
            <div id="mcqOptions" class="options-list"></div>

            <div id="multiBar" class="multi-bar hidden">
              <span id="multiCount" class="muted-small" aria-live="polite"></span>
              <button id="btnSubmitMulti" class="btn-primary" disabled>提交答案</button>
            </div>

            <!-- Subjective Recall Area (名词解释 / 简答题) -->
            <div id="subjectiveArea" class="subjective-area hidden">
              <div class="reveal-bar">
                <button id="btnRevealAnswer" class="btn-primary">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>
                  <span>显示答案<span class="key-hint">（Space）</span></span>
                </button>
              </div>
            </div>

            <!-- Feedback / Answer / Explanation Drawer -->
            <div id="answerPanel" tabindex="-1" aria-labelledby="answerHeader" class="answer-panel hidden">
              <div id="answerHeader" class="answer-header"></div>
              <div id="refAnswerBlock" class="ref-answer-block hidden">
                <div class="section-subtitle">参考答案</div>
                <div id="refAnswerContent" class="rich-content"></div>
              </div>
              <div id="explanationBlock" class="explanation-block">
                <div class="section-subtitle">${escapeHtml(explanationSubtitle)}</div>
                <div id="explanationContent" class="rich-content"></div>
              </div>
              <div id="selfGradeBar" class="self-grade-bar hidden">
                <span class="self-grade-label">本次掌握程度（自动安排下次复习）：</span>
                <div class="self-grade-btns">
                  <button class="grade-btn bad" data-grade="unmastered">完全不会（立即复习）</button>
                  <button class="grade-btn mid" data-grade="fuzzy">有点模糊（1 天后）</button>
                  <button class="grade-btn good" data-grade="mastered">已掌握（间隔复习）</button>
                </div>
              </div>
              <div id="reviewScheduleHint" class="review-schedule-hint hidden"></div>
            </div>

            <!-- Personal Note -->
            <div class="note-section">
              <button id="btnToggleNote" class="note-toggle">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>
                <span id="noteToggleLabel">添加个人笔记</span>
                <span id="noteSavedTag" class="saved-tag hidden">已自动保存</span>
              </button>
              <div id="noteEditorWrap" class="note-editor-wrap hidden">
                <label for="noteInput" class="form-label">个人笔记</label>
                <textarea id="noteInput" class="note-input" rows="3" placeholder="记录易错点、记忆口诀或教材页码（实时保存在浏览器本地）"></textarea>
                <div id="notePreview" class="note-preview hidden"></div>
              </div>
            </div>
          </article>
        </section>
        </div>

        <!-- Bottom Navigation Bar -->
        <nav id="navFooter" class="nav-footer hidden" aria-label="题目导航">
          <button id="btnPrev" class="btn-secondary nav-step-btn">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
            <span>上一题</span>
          </button>
          <button id="navProgress" class="nav-progress" type="button" aria-controls="rightSidebar" title="打开答题卡">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
              <rect x="1" y="1" width="5.5" height="5.5" rx="1"/><rect x="9.5" y="1" width="5.5" height="5.5" rx="1"/>
              <rect x="1" y="9.5" width="5.5" height="5.5" rx="1"/><rect x="9.5" y="9.5" width="5.5" height="5.5" rx="1"/>
            </svg>
            <span id="navCount"></span>
          </button>
          <button id="btnMobileAi" class="mobile-ai-launcher hidden" type="button" aria-expanded="false" aria-haspopup="dialog" aria-controls="aiTutorSection">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 16l.7 1.9L21.5 19l-1.8.7L19 21.5l-.7-1.8L16.5 19l1.8-.7L19 16z"/></svg>
            <span>问 AI<span class="sr-only"> 助教</span></span>
          </button>
          <div class="shortcut-hint" aria-hidden="true">
            <kbd>A–E</kbd> / <kbd>1–5</kbd> 作答 · <kbd>Space</kbd> 解析 · <kbd>←</kbd><kbd>→</kbd> 切题 · <kbd>F</kbd> 收藏
          </div>
          <button id="btnNext" class="btn-primary nav-step-btn">
            <span>下一题</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"/></svg>
          </button>
        </nav>
      </main>

      <!-- Right Sidebar: Answer Sheet / Stats -->
      <aside id="rightSidebar" class="sidebar-right" aria-label="答题卡">
        <div class="sheet-stats">
          <div class="stat-cell">
            <strong id="statDone">0</strong>
            <span>已做</span>
          </div>
          <div class="stat-cell good">
            <strong id="statGood">0</strong>
            <span>正确/掌握</span>
          </div>
          <div class="stat-cell bad">
            <strong id="statBad">0</strong>
            <span>错误/待巩固</span>
          </div>
          <div class="stat-cell">
            <strong id="statAcc">—</strong>
            <span>正确率</span>
          </div>
        </div>

        <div class="sheet-legend">
          <span><i class="dot unseen"></i>未做</span>
          <span><i class="dot good"></i>掌握</span>
          <span><i class="dot mid"></i>模糊</span>
          <span><i class="dot bad"></i>错题</span>
        </div>

        <div class="sheet-title-row">
          <span class="sidebar-label">答题卡</span>
          <span id="sheetCount" class="muted-small">0 题</span>
        </div>
        <div id="questionGrid" class="question-grid"></div>
      </aside>

      <!-- Gemini AI Tutor Sidebar -->
      <aside id="aiTutorSection" class="sidebar-ai hidden" aria-label="Gemini AI 助教"></aside>
    </div>
  </div>

  <!-- Data Backup & Settings Modal -->
  <dialog id="dataModal" class="modal-dialog" aria-labelledby="dataModalTitle">
    <div class="modal-card">
      <div class="modal-header">
        <h2 id="dataModalTitle">学习记忆备份与管理</h2>
        <button id="btnCloseDataModal" class="icon-btn" aria-label="关闭">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
        </button>
      </div>
      <div class="modal-body">
        <div class="sync-section">
          <h3 class="modal-subheading">多端云同步</h3>
          <p id="syncHint" class="modal-desc">所有科目共用首页统一设置的同步口令（云端按学科独立隔离，互不覆盖）。本页仅显示同步状态与手动触发同步，口令请在首页统一管理。</p>
          <div class="sync-actions">
            <button id="btnSyncNow" class="btn-primary hidden" type="button">立即同步</button>
            <a id="btnManagePortalSync" class="btn-secondary" href="${escapeHtml(portalSyncHref)}">前往首页设置口令</a>
          </div>
          <div id="syncStatusText" class="sync-status-text">当前状态：未开启云同步（请前往首页统一设置口令）</div>
        </div>

        <div class="modal-divider"></div>

        <div class="modal-section setting-section">
          <h3 class="modal-subheading">键盘快捷键</h3>
          <p id="keyboardShortcutsDesc" class="modal-desc">关闭后将停用单字符快捷键（<code>/</code>、<code>F</code>、<code>A–H</code>、<code>1–8</code>），避免语音输入或误触锁定答案；方向键、<code>Space</code> 与 <code>Esc</code> 仍保持可用。</p>
          <div class="modal-setting-row">
            <button id="btnKeyboardShortcuts" class="auto-next-switch modal-setting-switch" type="button" aria-pressed="true" aria-describedby="keyboardShortcutsDesc">
              <span class="auto-next-content">
                <svg class="auto-next-track" width="38" height="22" viewBox="0 0 38 22" aria-hidden="true" focusable="false">
                  <rect width="38" height="22" rx="11" fill="#6b7280" />
                  <circle cx="11" cy="11" r="8" fill="#fff" />
                </svg>
                <span>启用单字符快捷键</span>
              </span>
            </button>
          </div>
        </div>

        <div class="modal-divider"></div>

        <h3 class="modal-subheading">导出学习资料（Markdown / Anki）</h3>
        <p class="modal-desc">将笔记、错题或收藏题目本地导出为可打印的 Markdown 讲义，或可直接导入 Anki 的 UTF-8 制表符卡片（TSV）。</p>
        <div class="study-export-row">
          <select id="studyExportScope" class="compact-select" aria-label="选择导出范围">
            <option value="notes">我的笔记</option>
            <option value="wrong">错题本</option>
            <option value="bookmark">收藏夹</option>
          </select>
          <div class="study-export-actions">
            <button id="btnModalExportMd" class="btn-secondary" type="button">导出 Markdown</button>
            <button id="btnModalExportAnki" class="btn-secondary" type="button">导出 Anki TSV</button>
          </div>
        </div>

        <div class="modal-divider"></div>

        <h3 class="modal-subheading">本地备份与管理</h3>
        <p class="modal-desc">进度也会实时保存在当前浏览器本地，无网络时仍可正常刷题，也可随时导出 JSON 备份。</p>
        <div id="backupSummary" class="backup-summary"></div>
        <div class="modal-action-list">
          <button id="btnExportJson" class="btn-primary">导出进度备份（JSON）</button>
          <label class="btn-secondary file-label">
            <span>导入恢复备份（JSON）</span>
            <input id="importJsonInput" type="file" accept=".json,application/json" hidden />
          </label>
          <button id="btnResetChapter" class="btn-danger-outline">重置当前章节记录</button>
          <button id="btnResetAll" class="btn-danger-outline">清空全部学习记录</button>
        </div>
        <div id="importConfirmBanner" class="import-confirm-banner hidden" role="alert">
          <p id="importConfirmText" class="import-confirm-text"></p>
          <div class="import-confirm-actions">
            <button id="btnConfirmImport" class="btn-danger-outline" type="button">确认覆盖导入</button>
            <button id="btnCancelImport" class="btn-secondary" type="button">取消</button>
          </div>
        </div>
        <div id="modalFeedback" class="modal-feedback hidden"></div>
      </div>
    </div>
  </dialog>

  <!-- Exam Leave Confirmation Modal -->
  <dialog id="examLeaveModal" class="modal-dialog" aria-labelledby="examLeaveModalTitle">
    <div class="modal-card exam-leave-card">
      <div class="modal-header">
        <h2 id="examLeaveModalTitle">离开当前模拟自测？</h2>
        <button id="btnCloseExamLeaveModal" class="icon-btn" type="button" aria-label="关闭">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
        </button>
      </div>
      <div class="modal-body">
        <div class="exam-leave-summary">
          <span>已作答 <strong id="examLeaveAnswered">0 / 0</strong> 题</span>
          <span>用时 <strong id="examLeaveElapsed">00:00</strong></span>
        </div>
        <p class="exam-leave-desc">直接离开将清空本次未交卷的作答记录，你可以继续作答或立即交卷评分。</p>
      </div>
      <div class="modal-footer">
        <button id="btnExamLeaveAbandon" class="btn-danger-outline" type="button">放弃本次自测</button>
        <button id="btnExamLeaveSubmit" class="btn-secondary" type="button">交卷评分</button>
        <button id="btnExamLeaveContinue" class="btn-primary" type="button">继续作答</button>
      </div>
    </div>
  </dialog>

  <!-- Image Lightbox -->
  <dialog id="lightbox" class="lightbox" aria-label="图片放大预览">
    <button id="btnCloseLightbox" class="lightbox-close" type="button" aria-label="关闭预览">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
    </button>
    <img id="lightboxImg" alt="题目配图放大" />
  </dialog>

  <!-- Toast -->
  <div id="toast" class="toast hidden" role="status" aria-live="polite"></div>`;

  document.body.insertAdjacentHTML("afterbegin", html);
})();
