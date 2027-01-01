/* Standalone Correction Forum Controller (General Board + Individual Subject Boards). */
(function () {
  "use strict";

  const SHARED_SYNC_STORAGE_KEY = "medical_quiz_shared_sync_key_v1";
  const PAGE_SIZE = 20;
  const CLOUD_SUPPORTED = location.protocol === "http:" || location.protocol === "https:";
  const COURSE_ORDER = ["biochem", "histology", "immunology", "mayuan", "anatomy"];

  function safeGetStorage(key) {
    try {
      return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
    } catch {
      return null;
    }
  }

  function getActiveSyncKey() {
    const raw = safeGetStorage(SHARED_SYNC_STORAGE_KEY);
    return typeof raw === "string" && raw.trim().length >= 6 ? raw.trim() : "";
  }

  function buildCourses() {
    const registry = window.QuizCourses && typeof window.QuizCourses === "object" ? window.QuizCourses : {};
    const keys = COURSE_ORDER.filter(id => registry[id]).concat(
      Object.keys(registry).filter(id => !COURSE_ORDER.includes(id))
    );
    return keys.map(key => {
      const cfg = registry[key];
      return {
        key,
        name: cfg.name || key,
        shortName: cfg.shortName || cfg.name || key,
        portalTitle: cfg.portalTitle || cfg.name || key,
        href: cfg.portalEntry || (key === "biochem" ? "biochem.html" : `${key}/`),
        chapterBadge: typeof cfg.chapterBadge === "function" ? cfg.chapterBadge : (n => `第 ${n} 章`),
        filters: cfg.filters || {},
      };
    });
  }

  function stripMarkup(raw) {
    if (typeof raw !== "string") return "";
    if (!/<[a-z/]/i.test(raw)) return raw;
    if (typeof document !== "undefined" && document.createElement) {
      const tpl = document.createElement("template");
      tpl.innerHTML = raw;
      return (tpl.content.textContent || "").replace(/\s+/g, " ").trim();
    }
    return raw;
  }

  function formatRelativeTime(ts) {
    if (!ts || !Number.isFinite(Number(ts))) return "暂无动态";
    const diff = Math.max(0, Date.now() - Number(ts));
    const min = Math.floor(diff / 60000);
    if (min < 1) return "刚刚";
    if (min < 60) return `${min} 分钟前`;
    const hour = Math.floor(min / 60);
    if (hour < 24) return `${hour} 小时前`;
    const day = Math.floor(hour / 24);
    if (day < 30) return `${day} 天前`;
    return new Date(Number(ts)).toLocaleDateString("zh-CN");
  }

  function formatDateTime(ts) {
    if (!ts) return "";
    try {
      return new Date(Number(ts)).toLocaleString("zh-CN");
    } catch {
      return "";
    }
  }

  function createForumController(options = {}) {
    const courses = options.courses || buildCourses();
    const courseMap = new Map(courses.map(c => [c.key, c]));
    const $ = id => document.getElementById(id);

    const state = {
      board: "all", // "all" or course.key
      threadKey: null, // { course, question } or null
      search: "",
      statusFilter: "all", // "all" | "active" | "resolved"
      reasonFilter: "all", // "all" | "quality" | "scope"
      sort: "recent", // "recent" | "votes" | "comments" | "newest"
      threshold: null,
      items: [],
      boards: new Map(),
      siteStatus: {},
      shown: PAGE_SIZE,
      loading: false,
      error: "",
      syncKey: getActiveSyncKey(),
      comments: [],
      commentsMore: false,
      commentsCursor: null,
      commentsBusy: false,
    };

    const shardCache = new Map(); // path -> Promise<Map<id, questionObj>>
    const questionTextCache = new Map(); // `${course}/${question}` -> questionObj

    function parseUrlState(searchStr = location.search) {
      const params = new URLSearchParams(searchStr);
      const rawBoard = params.get("board") || params.get("course") || "all";
      const board = rawBoard === "all" || courseMap.has(rawBoard) ? rawBoard : "all";
      const threadId = params.get("thread");
      let threadKey = null;
      if (threadId) {
        const threadCourse = params.get("course") || (board !== "all" ? board : "");
        if (courseMap.has(threadCourse)) {
          threadKey = { course: threadCourse, question: threadId };
        }
      }
      return { board, threadKey };
    }

    function buildUrl(board, threadKey) {
      const params = new URLSearchParams();
      if (board && board !== "all") params.set("board", board);
      if (threadKey) {
        if (board === "all" || threadKey.course !== board) {
          params.set("course", threadKey.course);
        }
        params.set("thread", threadKey.question);
      }
      const qs = params.toString();
      return qs ? `${location.pathname}?${qs}` : location.pathname;
    }

    function syncUrl(replace = false) {
      if (typeof history === "undefined" || !history.pushState) return;
      const nextUrl = buildUrl(state.board, state.threadKey);
      const currentUrl = location.pathname + location.search;
      if (nextUrl === currentUrl) return;
      try {
        if (replace) history.replaceState({ board: state.board, threadKey: state.threadKey }, "", nextUrl);
        else history.pushState({ board: state.board, threadKey: state.threadKey }, "", nextUrl);
      } catch {}
    }

    function getShardPath(courseKey, chapter) {
      const prefix = courseKey === "biochem" ? "" : `${courseKey}/`;
      return `${prefix}data/shards/ch${String(chapter).padStart(2, "0")}.json`;
    }

    async function loadQuestionObject(courseKey, chapter, questionId) {
      const cacheKey = `${courseKey}/${questionId}`;
      if (questionTextCache.has(cacheKey)) return questionTextCache.get(cacheKey);
      const path = getShardPath(courseKey, chapter);
      try {
        if (!shardCache.has(path)) {
          shardCache.set(
            path,
            fetch(path).then(res => {
              if (!res.ok) throw new Error("shard load failed");
              return res.json();
            }).then(list => new Map((Array.isArray(list) ? list : []).map(q => [q.id, q])))
          );
        }
        const map = await shardCache.get(path);
        const q = map.get(questionId) || null;
        if (q) questionTextCache.set(cacheKey, q);
        return q;
      } catch {
        shardCache.delete(path);
        return null;
      }
    }

    function recomputeBoardStats() {
      const stats = new Map();
      for (const c of courses) {
        stats.set(c.key, { course: c.key, threads: 0, activeThreads: 0, resolvedThreads: 0, comments: 0, lastActivityAt: 0 });
      }
      for (const item of state.items) {
        const entry = stats.get(item.course);
        if (!entry) continue;
        entry.threads += 1;
        if (item.resolved) entry.resolvedThreads += 1;
        else entry.activeThreads += 1;
        entry.comments += Number(item.commentCount || 0);
        entry.lastActivityAt = Math.max(entry.lastActivityAt, Number(item.lastActivityAt || 0));
      }
      state.boards = stats;
    }

    function getBoardTotals(boardKey) {
      if (boardKey === "all") {
        let threads = 0, activeThreads = 0, resolvedThreads = 0, comments = 0, lastActivityAt = 0;
        for (const entry of state.boards.values()) {
          threads += entry.threads;
          activeThreads += entry.activeThreads;
          resolvedThreads += entry.resolvedThreads;
          comments += entry.comments;
          lastActivityAt = Math.max(lastActivityAt, entry.lastActivityAt);
        }
        return { threads, activeThreads, resolvedThreads, comments, lastActivityAt };
      }
      return state.boards.get(boardKey) || { threads: 0, activeThreads: 0, resolvedThreads: 0, comments: 0, lastActivityAt: 0 };
    }

    function getFilteredItems() {
      const q = state.search.trim().toLowerCase();
      const filtered = state.items.filter(item => {
        if (state.board !== "all" && item.course !== state.board) return false;
        if (state.statusFilter === "active" && item.resolved) return false;
        if (state.statusFilter === "resolved" && !item.resolved) return false;
        if (state.reasonFilter === "quality" && !item.quality) return false;
        if (state.reasonFilter === "scope" && !item.scope) return false;
        if (q) {
          const course = courseMap.get(item.course);
          const cached = questionTextCache.get(`${item.course}/${item.question}`);
          const haystack = [
            item.question,
            course ? course.name : "",
            course ? course.shortName : "",
            course ? course.chapterBadge(item.chapter) : `第 ${item.chapter} 章`,
            cached ? stripMarkup(cached.stem || "") : "",
          ].join(" ").toLowerCase();
          if (!haystack.includes(q)) return false;
        }
        return true;
      });

      const sorters = {
        recent: (a, b) => (a.resolved - b.resolved) || ((b.lastActivityAt || 0) - (a.lastActivityAt || 0)),
        votes: (a, b) => (b.votes - a.votes) || ((b.lastActivityAt || 0) - (a.lastActivityAt || 0)),
        comments: (a, b) => ((b.commentCount || 0) - (a.commentCount || 0)) || ((b.lastActivityAt || 0) - (a.lastActivityAt || 0)),
        newest: (a, b) => ((b.createdAt || 0) - (a.createdAt || 0)),
      };
      return filtered.sort(sorters[state.sort] || sorters.recent);
    }

    function updateAuthBadge() {
      const link = $("forumAuthLink");
      const label = $("forumAuthLabel");
      if (!link || !label) return;
      state.syncKey = getActiveSyncKey();
      const loggedIn = Boolean(state.syncKey);
      link.dataset.loggedIn = String(loggedIn);
      label.textContent = loggedIn ? "已登录" : "登录参与";
      link.title = loggedIn ? "已使用统一同步口令登录（点击前往首页管理）" : "前往首页登录口令以参与投票与评论";
    }

    function updateRuleText() {
      const el = $("forumRuleText");
      if (!el) return;
      const prefix = state.threshold
        ? `满 ${state.threshold} 票将自动全站标记为超纲。`
        : "管理员尚未设置自动超纲票数，当前仅收集投票与讨论。";
      el.textContent = `${prefix}反馈和投票每人每题共计一票，评论不计票。`;
    }

    function renderBoardNavigation() {
      const listEl = $("forumBoardList");
      const tabsEl = $("forumBoardTabs");
      if (!listEl || !tabsEl) return;

      const allTotals = getBoardTotals("all");
      listEl.replaceChildren();
      tabsEl.replaceChildren();

      function makeSidebarButton(boardKey, label, totals, isMaintenance) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "forum-board-item" + (state.board === boardKey ? " active" : "");
        btn.dataset.board = boardKey;
        if (state.board === boardKey) btn.setAttribute("aria-current", "page");

        const top = document.createElement("div");
        top.className = "forum-board-item-top";
        const nameSpan = document.createElement("span");
        nameSpan.className = "forum-board-name";
        nameSpan.textContent = label;
        const countSpan = document.createElement("span");
        countSpan.className = "forum-board-badge";
        countSpan.textContent = String(totals.threads);
        top.append(nameSpan, countSpan);

        const meta = document.createElement("div");
        meta.className = "forum-board-meta";
        const commentText = document.createElement("span");
        commentText.textContent = `${totals.comments} 条评论`;
        const activityText = document.createElement("span");
        if (isMaintenance) {
          activityText.className = "forum-board-maint";
          activityText.textContent = "维护中";
        } else {
          activityText.textContent = totals.lastActivityAt ? formatRelativeTime(totals.lastActivityAt) : "暂无帖子";
        }
        meta.append(commentText, activityText);

        btn.append(top, meta);
        btn.addEventListener("click", () => selectBoard(boardKey));
        return btn;
      }

      function makeMobileTab(boardKey, label, count) {
        const tab = document.createElement("button");
        tab.type = "button";
        tab.role = "tab";
        tab.className = "forum-board-tab" + (state.board === boardKey ? " active" : "");
        tab.dataset.board = boardKey;
        tab.setAttribute("aria-selected", String(state.board === boardKey));
        const nameSpan = document.createElement("span");
        nameSpan.textContent = label;
        const countSpan = document.createElement("span");
        countSpan.className = "forum-board-tab-count";
        countSpan.textContent = String(count);
        tab.append(nameSpan, countSpan);
        tab.addEventListener("click", () => selectBoard(boardKey));
        return tab;
      }

      listEl.appendChild(makeSidebarButton("all", "总讨论区", allTotals, false));
      tabsEl.appendChild(makeMobileTab("all", "总讨论区", allTotals.threads));

      const divider = document.createElement("div");
      divider.className = "forum-board-divider";
      const sublabel = document.createElement("div");
      sublabel.className = "forum-board-sublabel";
      sublabel.textContent = "学科讨论区";
      listEl.append(divider, sublabel);

      for (const c of courses) {
        const totals = getBoardTotals(c.key);
        const isMaint = state.siteStatus[c.key]?.isOpen === false;
        listEl.appendChild(makeSidebarButton(c.key, c.name, totals, isMaint));
        tabsEl.appendChild(makeMobileTab(c.key, c.shortName, totals.threads));
      }
    }

    function renderBoardHeader() {
      const titleEl = $("boardTitle");
      const subEl = $("boardSubtitle");
      const courseLink = $("boardCourseLink");
      if (!titleEl || !subEl || !courseLink) return;

      const totals = getBoardTotals(state.board);
      if (state.board === "all") {
        titleEl.textContent = "总讨论区";
        subEl.textContent = "浏览全站五门课程的题目纠错反馈、投票进展与同学讨论";
        courseLink.classList.add("hidden");
      } else {
        const course = courseMap.get(state.board);
        const isMaint = state.siteStatus[state.board]?.isOpen === false;
        titleEl.textContent = `${course.name} · 讨论区`;
        subEl.textContent = isMaint
          ? "该学科题库当前正在维护中，仍可浏览历史讨论。"
          : `仅显示${course.name}的题目纠错帖与讨论`;
        if (isMaint) {
          courseLink.classList.add("hidden");
        } else {
          courseLink.href = course.href;
          courseLink.textContent = `进入${course.shortName}题库 →`;
          courseLink.classList.remove("hidden");
        }
      }

      $("statBoardThreads").textContent = String(totals.threads);
      $("statBoardActive").textContent = String(totals.activeThreads);
      $("statBoardResolved").textContent = String(totals.resolvedThreads);
      $("statBoardComments").textContent = String(totals.comments);
    }

    function buildQuestionUrl(course, item) {
      return `${course.href}?${new URLSearchParams({ q: item.question, ch: item.chapter })}`;
    }

    function renderReasonAndStatusBadges(container, course, item, showSubjectLink) {
      container.replaceChildren();
      if (showSubjectLink) {
        const subj = document.createElement("button");
        subj.type = "button";
        subj.className = "forum-badge forum-badge-subject";
        subj.textContent = course.shortName;
        subj.title = `进入${course.name}讨论区`;
        subj.addEventListener("click", event => {
          event.stopPropagation();
          selectBoard(course.key);
        });
        container.appendChild(subj);
      } else {
        const subj = document.createElement("span");
        subj.className = "forum-badge forum-badge-subject";
        subj.textContent = course.shortName;
        container.appendChild(subj);
      }

      const ch = document.createElement("span");
      ch.className = "forum-badge";
      ch.textContent = course.chapterBadge(item.chapter);
      container.appendChild(ch);

      if (item.quality) {
        const b = document.createElement("span");
        b.className = "forum-badge forum-badge-reason";
        b.textContent = "质量低";
        container.appendChild(b);
      }
      if (item.scope) {
        const b = document.createElement("span");
        b.className = "forum-badge forum-badge-reason";
        b.textContent = "超纲";
        container.appendChild(b);
      }
      if (item.resolved) {
        const b = document.createElement("span");
        b.className = "forum-badge forum-badge-resolved";
        b.textContent = "全站超纲";
        container.appendChild(b);
      }
    }

    function renderThreadRow(item) {
      const course = courseMap.get(item.course);
      if (!course) return null;

      const row = document.createElement("article");
      row.className = "forum-thread-row";
      row.dataset.course = item.course;
      row.dataset.question = item.question;

      const badges = document.createElement("div");
      badges.className = "forum-badges";
      renderReasonAndStatusBadges(badges, course, item, state.board === "all");

      const time = document.createElement("span");
      time.className = "forum-time";
      time.textContent = formatRelativeTime(item.lastActivityAt || item.createdAt);
      time.title = formatDateTime(item.lastActivityAt || item.createdAt);
      badges.appendChild(time);

      const titleBtn = document.createElement("button");
      titleBtn.type = "button";
      titleBtn.className = "forum-thread-link";
      const cached = questionTextCache.get(`${item.course}/${item.question}`);
      titleBtn.textContent = cached ? stripMarkup(cached.stem || item.question) : item.question;
      titleBtn.addEventListener("click", () => openThread(item.course, item.question));
      if (!cached) {
        loadQuestionObject(item.course, item.chapter, item.question).then(q => {
          if (q && q.stem && titleBtn.isConnected) {
            titleBtn.textContent = stripMarkup(q.stem);
          }
        });
      }

      const footer = document.createElement("div");
      footer.className = "forum-thread-footer";

      const votesMetric = document.createElement("span");
      votesMetric.className = "forum-metric";
      const thresholdPart = state.threshold && !item.resolved ? `/${state.threshold}` : "";
      votesMetric.textContent = `${item.votes}${thresholdPart} 票`;

      const commentsMetric = document.createElement("span");
      commentsMetric.className = "forum-metric";
      commentsMetric.textContent = `${item.commentCount || 0} 条评论`;

      const actions = document.createElement("div");
      actions.className = "forum-row-actions";

      if (item.resolved) {
        const lbl = document.createElement("span");
        lbl.className = "forum-voted-label";
        lbl.textContent = "已生效";
        actions.appendChild(lbl);
      } else if (item.voted) {
        const lbl = document.createElement("span");
        lbl.className = "forum-voted-label";
        lbl.textContent = "已投票";
        actions.appendChild(lbl);
      } else if (state.syncKey) {
        const btnQ = document.createElement("button");
        btnQ.type = "button";
        btnQ.className = "forum-mini-btn";
        btnQ.textContent = "+ 质量低";
        btnQ.addEventListener("click", () => submitVote(item, "quality", btnQ));
        const btnS = document.createElement("button");
        btnS.type = "button";
        btnS.className = "forum-mini-btn";
        btnS.textContent = "+ 超纲";
        btnS.addEventListener("click", () => submitVote(item, "scope", btnS));
        actions.append(btnQ, btnS);
      }

      const discussBtn = document.createElement("button");
      discussBtn.type = "button";
      discussBtn.className = "forum-mini-btn primary";
      discussBtn.textContent = "进入讨论";
      discussBtn.addEventListener("click", () => openThread(item.course, item.question));

      const qLink = document.createElement("a");
      qLink.className = "forum-mini-btn";
      qLink.href = buildQuestionUrl(course, item);
      qLink.textContent = "原题 →";

      actions.append(discussBtn, qLink);
      footer.append(votesMetric, commentsMetric, actions);
      row.append(badges, titleBtn, footer);
      return row;
    }

    function renderThreadList() {
      const listEl = $("forumThreadList");
      const statusEl = $("forumStatus");
      const loadMoreBtn = $("forumLoadMore");
      if (!listEl || !statusEl || !loadMoreBtn) return;

      statusEl.classList.toggle("error", Boolean(state.error));
      if (state.loading) {
        statusEl.textContent = "正在加载讨论帖…";
        listEl.replaceChildren();
        loadMoreBtn.hidden = true;
        return;
      }
      if (state.error) {
        statusEl.textContent = state.error;
        listEl.replaceChildren();
        loadMoreBtn.hidden = true;
        return;
      }

      const filtered = getFilteredItems();
      statusEl.textContent = filtered.length
        ? `共 ${filtered.length} 个讨论帖`
        : "";

      listEl.replaceChildren();
      if (!filtered.length) {
        const empty = document.createElement("div");
        empty.className = "forum-empty-state";
        const p = document.createElement("p");
        if (state.search.trim() || state.statusFilter !== "all" || state.reasonFilter !== "all") {
          p.textContent = "没有符合当前筛选条件的讨论帖。";
          const resetBtn = document.createElement("button");
          resetBtn.type = "button";
          resetBtn.className = "sync-pill-btn";
          resetBtn.textContent = "清除筛选条件";
          resetBtn.addEventListener("click", () => {
            state.search = "";
            state.statusFilter = "all";
            state.reasonFilter = "all";
            syncFilterControls();
            renderThreadList();
          });
          empty.append(p, resetBtn);
        } else if (state.board === "all") {
          p.textContent = "全站暂无题目纠错反馈。刷题时点击题目下方的「反馈题目」即可发起讨论。";
          empty.appendChild(p);
        } else {
          const course = courseMap.get(state.board);
          p.textContent = `${course ? course.name : "当前学科"}暂无纠错讨论帖。`;
          empty.appendChild(p);
          if (course && state.siteStatus[course.key]?.isOpen !== false) {
            const link = document.createElement("a");
            link.className = "sync-pill-btn";
            link.href = course.href;
            link.textContent = `进入${course.shortName}题库 →`;
            empty.appendChild(link);
          }
        }
        listEl.appendChild(empty);
        loadMoreBtn.hidden = true;
        return;
      }

      const slice = filtered.slice(0, state.shown);
      for (const item of slice) {
        const row = renderThreadRow(item);
        if (row) listEl.appendChild(row);
      }
      loadMoreBtn.hidden = slice.length >= filtered.length;
    }

    function syncFilterControls() {
      const searchEl = $("forumSearch");
      if (searchEl && searchEl.value !== state.search) searchEl.value = state.search;
      const reasonEl = $("forumReasonFilter");
      if (reasonEl) reasonEl.value = state.reasonFilter;
      const sortEl = $("forumSortSelect");
      if (sortEl) sortEl.value = state.sort;
      const chips = $("forumStatusFilters");
      if (chips) {
        chips.querySelectorAll("[data-status]").forEach(btn => {
          const active = btn.dataset.status === state.statusFilter;
          btn.classList.toggle("active", active);
          btn.setAttribute("aria-pressed", String(active));
        });
      }
    }

    function renderThreadDetailQuestion(course, item, qObj) {
      const badgesEl = $("threadBadges");
      const titleEl = $("threadTitle");
      const bodyEl = $("threadQuestionBody");
      const openLink = $("threadOpenQuestionLink");

      renderReasonAndStatusBadges(badgesEl, course, item, true);
      if (qObj && (qObj.subType || qObj.type)) {
        const typeBadge = document.createElement("span");
        typeBadge.className = "forum-badge";
        typeBadge.textContent = course.filters[qObj.subType] || course.filters[qObj.type] || qObj.subType || qObj.type;
        badgesEl.appendChild(typeBadge);
      }
      const timeSpan = document.createElement("span");
      timeSpan.className = "forum-time";
      timeSpan.textContent = `最近活跃：${formatRelativeTime(item.lastActivityAt || item.createdAt)}`;
      badgesEl.appendChild(timeSpan);

      openLink.href = buildQuestionUrl(course, item);
      titleEl.textContent = qObj && qObj.stem ? stripMarkup(qObj.stem) : item.question;

      bodyEl.replaceChildren();
      if (!qObj) {
        const loadingNote = document.createElement("p");
        loadingNote.className = "forum-board-subtitle";
        loadingNote.textContent = `题号：${item.question}（正在加载原题内容…）`;
        bodyEl.appendChild(loadingNote);
        return;
      }

      if (qObj.options && typeof qObj.options === "object") {
        const ul = document.createElement("ul");
        ul.className = "forum-options-list";
        const entries = Array.isArray(qObj.options)
          ? qObj.options.map((v, idx) => [String.fromCharCode(65 + idx), v])
          : Object.entries(qObj.options);
        for (const [k, val] of entries) {
          const li = document.createElement("li");
          li.className = "forum-option-item";
          const keyEl = document.createElement("span");
          keyEl.className = "forum-option-key";
          keyEl.textContent = `${k}.`;
          const valEl = document.createElement("span");
          valEl.textContent = stripMarkup(String(val));
          li.append(keyEl, valEl);
          ul.appendChild(li);
        }
        bodyEl.appendChild(ul);
      }

      if (qObj.answer || qObj.explanation) {
        const details = document.createElement("details");
        details.className = "forum-answer-details";
        const summary = document.createElement("summary");
        summary.textContent = "查看参考答案与解析";
        const content = document.createElement("div");
        content.className = "forum-answer-content";
        if (qObj.answer) {
          const pAns = document.createElement("p");
          const strong = document.createElement("strong");
          strong.textContent = "参考答案：";
          pAns.append(strong, document.createTextNode(stripMarkup(String(qObj.answer))));
          content.appendChild(pAns);
        }
        if (qObj.explanation) {
          const pExp = document.createElement("p");
          const strong = document.createElement("strong");
          strong.textContent = "解析：";
          pExp.append(strong, document.createTextNode(stripMarkup(String(qObj.explanation))));
          content.appendChild(pExp);
        }
        details.append(summary, content);
        bodyEl.appendChild(details);
      }
    }

    function renderThreadVotePanel(item) {
      const summaryEl = $("threadVoteSummary");
      const progressWrap = $("threadVoteProgressWrap");
      const progressFill = $("threadVoteProgressFill");
      const actionsEl = $("threadVoteActions");

      const reasons = [item.quality && "质量低", item.scope && "超纲"].filter(Boolean).join(" / ");
      const thresholdText = state.threshold ? ` / ${state.threshold} 票` : " 票";
      summaryEl.textContent = `${item.votes}${thresholdText}${reasons ? ` · ${reasons}` : ""}`;

      if (state.threshold && state.threshold > 0) {
        progressWrap.classList.remove("hidden");
        const pct = item.resolved ? 100 : Math.min(100, Math.round((item.votes / state.threshold) * 100));
        progressFill.style.width = `${pct}%`;
        progressFill.classList.toggle("resolved", Boolean(item.resolved));
      } else {
        progressWrap.classList.add("hidden");
      }

      actionsEl.replaceChildren();
      if (item.resolved) {
        const span = document.createElement("span");
        span.className = "forum-badge forum-badge-resolved";
        span.textContent = "已达票数门槛，全站自动标为超纲";
        actionsEl.appendChild(span);
      } else if (item.voted) {
        const span = document.createElement("span");
        span.className = "forum-voted-label";
        span.textContent = "你已为此题投票（每人每题限投一票）";
        actionsEl.appendChild(span);
      } else if (!state.syncKey) {
        const loginLink = document.createElement("a");
        loginLink.className = "sync-pill-btn";
        loginLink.href = "index.html?sync=1";
        loginLink.textContent = "登录后参与投票";
        actionsEl.appendChild(loginLink);
      } else {
        const btnQ = document.createElement("button");
        btnQ.type = "button";
        btnQ.className = "sync-pill-btn";
        btnQ.textContent = "投「质量低」";
        btnQ.addEventListener("click", () => submitVote(item, "quality", btnQ));

        const btnS = document.createElement("button");
        btnS.type = "button";
        btnS.className = "sync-pill-btn";
        btnS.textContent = "投「超纲」";
        btnS.addEventListener("click", () => submitVote(item, "scope", btnS));

        actionsEl.append(btnQ, btnS);
      }
    }

    function renderThreadComposer(item) {
      const wrap = $("threadComposerWrap");
      wrap.replaceChildren();

      if (!state.syncKey) {
        const box = document.createElement("div");
        box.className = "forum-login-callout";
        const msg = document.createElement("span");
        msg.textContent = "登录后即可发表纠错依据与讨论回复。";
        const link = document.createElement("a");
        link.className = "btn-primary forum-course-enter";
        link.href = "index.html?sync=1";
        link.textContent = "前往首页登录";
        box.append(msg, link);
        wrap.appendChild(box);
        return;
      }

      const form = document.createElement("form");
      form.className = "forum-composer-form";

      const textarea = document.createElement("textarea");
      textarea.className = "forum-composer-textarea";
      textarea.maxLength = 500;
      textarea.required = true;
      textarea.setAttribute("aria-label", "评论内容");
      textarea.placeholder = "分享你的判断依据、教材页码或解析补充（公开可见，限 500 字）";

      const foot = document.createElement("div");
      foot.className = "forum-composer-foot";
      const counter = document.createElement("span");
      counter.className = "forum-char-count";
      counter.textContent = "0 / 500";
      const submitBtn = document.createElement("button");
      submitBtn.type = "submit";
      submitBtn.className = "btn-primary forum-course-enter";
      submitBtn.textContent = "发表评论";

      textarea.addEventListener("input", () => {
        counter.textContent = `${textarea.value.length} / 500`;
      });

      form.addEventListener("submit", async event => {
        event.preventDefault();
        const text = textarea.value.trim();
        const statusEl = $("threadCommentsStatus");
        if (!text) {
          statusEl.textContent = "请输入评论内容";
          statusEl.classList.add("error");
          return;
        }
        submitBtn.disabled = true;
        textarea.readOnly = true;
        statusEl.classList.remove("error");
        statusEl.textContent = "正在发表评论…";
        try {
          await window.QuizForum.request(item.course, state.syncKey, {
            action: "comment",
            question: item.question,
            content: text,
          });
          textarea.value = "";
          counter.textContent = "0 / 500";
          item.commentCount = Number(item.commentCount || 0) + 1;
          item.lastActivityAt = Date.now();
          recomputeBoardStats();
          renderBoardNavigation();
          await loadThreadComments(item, false);
        } catch (err) {
          statusEl.textContent = err && err.message ? err.message : "评论发送失败，请稍后重试";
          statusEl.classList.add("error");
        } finally {
          submitBtn.disabled = false;
          textarea.readOnly = false;
        }
      });

      foot.append(counter, submitBtn);
      form.append(textarea, foot);
      wrap.appendChild(form);
    }

    function renderCommentsList(item) {
      const listEl = $("threadCommentsList");
      const countEl = $("threadCommentCount");
      const olderBtn = $("threadCommentsOlder");

      countEl.textContent = `${item.commentCount || state.comments.length} 条评论`;
      listEl.replaceChildren();

      for (const post of state.comments) {
        const row = document.createElement("div");
        row.className = "forum-comment-item";

        const meta = document.createElement("div");
        meta.className = "forum-comment-meta";
        const author = document.createElement("span");
        author.className = "forum-comment-author" + (post.mine ? " mine" : "");
        author.textContent = post.mine ? "我" : "同学";
        const dot = document.createElement("span");
        dot.textContent = "·";
        const time = document.createElement("span");
        time.textContent = formatDateTime(post.createdAt);
        meta.append(author, dot, time);

        if (post.canDelete) {
          const delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "forum-mini-btn forum-comment-delete";
          delBtn.textContent = "删除";
          delBtn.addEventListener("click", async () => {
            if (typeof confirm === "function" && !confirm("删除这条评论？")) return;
            delBtn.disabled = true;
            const statusEl = $("threadCommentsStatus");
            statusEl.classList.remove("error");
            statusEl.textContent = "正在删除…";
            try {
              await window.QuizForum.request(item.course, state.syncKey, {
                action: "delete_comment",
                question: item.question,
                id: post.id,
              });
              item.commentCount = Math.max(0, Number(item.commentCount || 1) - 1);
              recomputeBoardStats();
              renderBoardNavigation();
              await loadThreadComments(item, false);
            } catch (err) {
              statusEl.textContent = err && err.message ? err.message : "删除失败，请稍后重试";
              statusEl.classList.add("error");
              delBtn.disabled = false;
            }
          });
          meta.appendChild(delBtn);
        }

        const p = document.createElement("p");
        p.className = "forum-comment-text";
        p.textContent = post.content;

        row.append(meta, p);
        listEl.appendChild(row);
      }

      olderBtn.hidden = !state.commentsMore;
    }

    async function loadThreadComments(item, append = false) {
      if (state.commentsBusy) return;
      state.commentsBusy = true;
      const statusEl = $("threadCommentsStatus");
      const olderBtn = $("threadCommentsOlder");
      statusEl.classList.remove("error");
      statusEl.textContent = "正在加载评论…";
      olderBtn.disabled = true;
      try {
        const params = { thread: item.question };
        if (append && state.commentsCursor) params.before = state.commentsCursor;
        const data = await window.QuizForum.request(item.course, state.syncKey, null, params);
        const batch = Array.isArray(data.comments) ? data.comments : [];
        if (append) state.comments = state.comments.concat(batch);
        else state.comments = batch;
        state.commentsMore = Boolean(data.more);
        state.commentsCursor = state.comments.length ? state.comments[state.comments.length - 1].id : null;
        renderCommentsList(item);
        statusEl.textContent = state.comments.length ? "" : "暂无评论，欢迎分享你的判断依据。";
      } catch (err) {
        statusEl.textContent = err && err.message ? err.message : "评论加载失败，请稍后重试";
        statusEl.classList.add("error");
      } finally {
        state.commentsBusy = false;
        olderBtn.disabled = false;
      }
    }

    async function submitVote(item, reason, triggerBtn) {
      if (!state.syncKey) return;
      if (triggerBtn) triggerBtn.disabled = true;
      const voteStatus = $("threadVoteStatus");
      if (voteStatus && state.threadKey) {
        voteStatus.classList.remove("error");
        voteStatus.textContent = "正在提交投票…";
      }
      try {
        const data = await window.QuizForum.request(item.course, state.syncKey, {
          question: item.question,
          chapter: item.chapter,
          reason,
        });
        state.threshold = data.threshold;
        const updated = Array.isArray(data.items) ? data.items.find(r => r.question === item.question) : null;
        if (updated) {
          Object.assign(item, updated, { lastActivityAt: Date.now() });
        }
        recomputeBoardStats();
        updateRuleText();
        renderBoardNavigation();
        if (state.threadKey) {
          renderThreadVotePanel(item);
          const course = courseMap.get(item.course);
          const cached = questionTextCache.get(`${item.course}/${item.question}`);
          renderThreadDetailQuestion(course, item, cached);
          if (voteStatus) voteStatus.textContent = "投票已记录";
        } else {
          renderBoardHeader();
          renderThreadList();
        }
      } catch (err) {
        const msg = err && err.message ? err.message : "投票失败，请稍后重试";
        if (voteStatus && state.threadKey) {
          voteStatus.textContent = msg;
          voteStatus.classList.add("error");
        } else {
          const statusEl = $("forumStatus");
          if (statusEl) {
            statusEl.textContent = msg;
            statusEl.classList.add("error");
          }
        }
        if (triggerBtn) triggerBtn.disabled = false;
      }
    }

    function renderActiveView() {
      const listView = $("forumListView");
      const threadView = $("forumThreadView");
      if (!listView || !threadView) return;

      renderBoardNavigation();

      if (!state.threadKey) {
        threadView.classList.add("hidden");
        listView.classList.remove("hidden");
        renderBoardHeader();
        syncFilterControls();
        renderThreadList();
        return;
      }

      listView.classList.add("hidden");
      threadView.classList.remove("hidden");

      const backLabel = $("backToBoardLabel");
      if (backLabel) {
        const boardCourse = state.board === "all" ? null : courseMap.get(state.board);
        backLabel.textContent = boardCourse ? `返回${boardCourse.shortName}讨论区` : "返回总讨论区";
      }

      const item = state.items.find(
        entry => entry.course === state.threadKey.course && entry.question === state.threadKey.question
      );
      const course = courseMap.get(state.threadKey.course);

      if (!item || !course) {
        $("threadBadges").replaceChildren();
        $("threadTitle").textContent = state.loading ? "正在加载讨论帖…" : "未找到该讨论帖";
        const body = $("threadQuestionBody");
        body.replaceChildren();
        if (!state.loading) {
          const p = document.createElement("p");
          p.className = "forum-board-subtitle";
          p.textContent = "该题目可能尚未有人发起纠错反馈，或链接参数有误。";
          body.appendChild(p);
        }
        $("threadVotePanel").classList.add("hidden");
        $("threadCommentsPanel").classList.add("hidden");
        return;
      }

      $("threadVotePanel").classList.remove("hidden");
      $("threadCommentsPanel").classList.remove("hidden");
      $("threadVoteStatus").textContent = "";

      const cached = questionTextCache.get(`${item.course}/${item.question}`);
      renderThreadDetailQuestion(course, item, cached);
      if (!cached) {
        loadQuestionObject(item.course, item.chapter, item.question).then(qObj => {
          if (state.threadKey && state.threadKey.course === item.course && state.threadKey.question === item.question) {
            renderThreadDetailQuestion(course, item, qObj);
          }
        });
      }

      renderThreadVotePanel(item);
      renderThreadComposer(item);
      state.comments = [];
      state.commentsMore = false;
      state.commentsCursor = null;
      loadThreadComments(item, false);
    }

    function selectBoard(boardKey, pushUrl = true) {
      const normalized = boardKey === "all" || courseMap.has(boardKey) ? boardKey : "all";
      state.board = normalized;
      state.threadKey = null;
      state.shown = PAGE_SIZE;
      if (pushUrl) syncUrl(false);
      renderActiveView();
    }

    function openThread(courseKey, questionId, pushUrl = true) {
      if (!courseMap.has(courseKey) || !questionId) return;
      state.threadKey = { course: courseKey, question: questionId };
      if (pushUrl) syncUrl(false);
      renderActiveView();
      if (typeof window !== "undefined" && typeof window.scrollTo === "function") {
        window.scrollTo({ top: 0, behavior: "auto" });
      }
    }

    async function fetchSiteStatus() {
      try {
        const res = await fetch("/api/site-status", { method: "GET", cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (data && data.statuses && typeof data.statuses === "object") {
          state.siteStatus = data.statuses;
        }
      } catch {}
    }

    async function loadForumData() {
      if (!CLOUD_SUPPORTED) {
        state.loading = false;
        state.error = "请联网打开网站以浏览和参与纠错讨论区。";
        renderActiveView();
        return;
      }
      state.loading = true;
      state.error = "";
      updateAuthBadge();
      renderActiveView();

      try {
        const [, data] = await Promise.all([
          fetchSiteStatus(),
          window.QuizForum.request("all", state.syncKey, null, { view: "forum" }),
        ]);
        state.threshold = data.threshold ?? null;
        state.items = Array.isArray(data.items) ? data.items : [];
        recomputeBoardStats();
        state.loading = false;
        updateRuleText();
        renderActiveView();
      } catch (err) {
        state.loading = false;
        state.error = (err && err.message) ? `加载讨论区失败：${err.message}` : "加载讨论区失败，请稍后重试。";
        renderActiveView();
      }
    }

    function bindEvents() {
      const searchEl = $("forumSearch");
      if (searchEl) {
        searchEl.addEventListener("input", () => {
          state.search = searchEl.value;
          state.shown = PAGE_SIZE;
          renderThreadList();
        });
      }

      const statusChips = $("forumStatusFilters");
      if (statusChips) {
        statusChips.addEventListener("click", event => {
          const btn = event.target.closest("[data-status]");
          if (!btn) return;
          state.statusFilter = btn.dataset.status;
          state.shown = PAGE_SIZE;
          syncFilterControls();
          renderThreadList();
        });
      }

      const reasonEl = $("forumReasonFilter");
      if (reasonEl) {
        reasonEl.addEventListener("change", () => {
          state.reasonFilter = reasonEl.value;
          state.shown = PAGE_SIZE;
          renderThreadList();
        });
      }

      const sortEl = $("forumSortSelect");
      if (sortEl) {
        sortEl.addEventListener("change", () => {
          state.sort = sortEl.value;
          state.shown = PAGE_SIZE;
          renderThreadList();
        });
      }

      const loadMoreBtn = $("forumLoadMore");
      if (loadMoreBtn) {
        loadMoreBtn.addEventListener("click", () => {
          state.shown += PAGE_SIZE;
          renderThreadList();
        });
      }

      const backBtn = $("btnBackToBoard");
      if (backBtn) {
        backBtn.addEventListener("click", () => {
          state.threadKey = null;
          syncUrl(false);
          renderActiveView();
        });
      }

      const brandLink = $("forumBrandLink");
      if (brandLink) {
        brandLink.addEventListener("click", event => {
          event.preventDefault();
          selectBoard("all", true);
        });
      }

      const refreshBtn = $("btnForumRefresh");
      if (refreshBtn) {
        refreshBtn.addEventListener("click", () => loadForumData());
      }

      const olderBtn = $("threadCommentsOlder");
      if (olderBtn) {
        olderBtn.addEventListener("click", () => {
          if (!state.threadKey) return;
          const item = state.items.find(
            entry => entry.course === state.threadKey.course && entry.question === state.threadKey.question
          );
          if (item) loadThreadComments(item, true);
        });
      }

      window.addEventListener("popstate", () => {
        const parsed = parseUrlState(location.search);
        state.board = parsed.board;
        state.threadKey = parsed.threadKey;
        state.shown = PAGE_SIZE;
        renderActiveView();
      });

      window.addEventListener("storage", event => {
        if (event.key === SHARED_SYNC_STORAGE_KEY) {
          updateAuthBadge();
          loadForumData();
        }
      });
    }

    function boot() {
      const parsed = parseUrlState(location.search);
      state.board = parsed.board;
      state.threadKey = parsed.threadKey;
      syncUrl(true);
      updateAuthBadge();
      bindEvents();
      const gate = window.QuizAccessGate;
      if (gate && typeof gate.isUnlocked === "function" && !gate.isUnlocked()) {
        gate.whenUnlocked().then(loadForumData);
      } else {
        loadForumData();
      }
    }

    return {
      state,
      parseUrlState,
      buildUrl,
      getFilteredItems,
      selectBoard,
      openThread,
      loadForumData,
      boot,
    };
  }

  window.QuizForumPage = { createForumController, stripMarkup, formatRelativeTime };

  if (typeof document !== "undefined" && document.getElementById("forumThreadList")) {
    const controller = createForumController();
    window.__forumController = controller;
    controller.boot();
  }
})();
