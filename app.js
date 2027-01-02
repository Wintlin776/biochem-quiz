(function () {
  "use strict";

  const courseId = document.documentElement.dataset.course;
  const courses = window.QuizCourses;
  const course = courses[courseId];
  const courseRoot = course.page ? "./" : "../";
  const syncEndpoint = course.syncEndpoint || `/${courseId}/api/sync`;
  const STORAGE_KEY = `${courseId}_quiz_memory_v1`;
  const SESSION_STORAGE_KEY = `${courseId}_quiz_session_v1`;
  const SYNC_CFG_KEY = `${courseId}_quiz_sync_cfg_v1`;
  const SHARED_SYNC_KEY = "medical_quiz_shared_sync_key_v1";
  const legacySyncKeys = new Set(["biochem_quiz_sync_cfg_v1", "histology_quiz_sync_cfg_v1", SYNC_CFG_KEY]);

  function courseHref(id) {
    const page = courses[id].page || (location.protocol === "file:" ? `${id}/index.html` : `${id}/`);
    return courseRoot + page;
  }

  function setPressedState(el, pressed) {
    if (!el) return;
    const isPressed = !!pressed;
    el.classList.toggle("active", isPressed);
    el.setAttribute("aria-pressed", isPressed ? "true" : "false");
  }

  function setCurrentState(el, isCurrent, token = "page", className = "active") {
    if (!el) return;
    const active = !!isCurrent;
    el.classList.toggle(className, active);
    if (active) el.setAttribute("aria-current", token);
    else el.removeAttribute("aria-current");
  }

  function setExpandedState(el, expanded, controlsId) {
    if (!el) return;
    el.setAttribute("aria-expanded", expanded ? "true" : "false");
    if (controlsId) el.setAttribute("aria-controls", controlsId);
  }

  const SAVE_DELAY_MS = 2000;
  const MAX_SAVE_WAIT_MS = 10000;
  const IDLE_PULL_MS = 60000;
  const CLOUD_SUPPORTED = location.protocol === "http:" || location.protocol === "https:";
  const DAY_MS = 24 * 60 * 60 * 1000;
  const ALLOWED_TAGS = new Set([
    "SUB", "SUP", "BR", "STRONG", "EM", "B", "I",
    "TABLE", "THEAD", "TBODY", "TR", "TH", "TD",
    "UL", "OL", "LI", "SPAN", "P"
  ]);
  const ALLOWED_SPAN_CLASSES = new Set(["math", "frac", "num", "den"]);

  function boot(DATA, loader) {
  if (!DATA || !Array.isArray(DATA.questions) || !Array.isArray(DATA.chapters)) {
    document.body.innerHTML = '<div style="padding:40px;font-family:sans-serif;text-align:center;"><h2>题库数据未加载</h2><p>请确认 <code>data/questions.js</code> 文件位于与 <code>index.html</code> 相同的目录下。</p></div>';
    return;
  }

  const QUESTIONS = DATA.questions;
  const CHAPTERS = DATA.chapters;
  const CHAPTER_MAP = new Map(CHAPTERS.map(c => [c.chapter, c]));
  const QUESTION_MAP = new Map(QUESTIONS.map(q => [q.id, q]));

  const languageKey = `${courseId}_question_language`;
  const languages = { zh: "中文", en: "English", both: "中英对照" };
  let language = course.defaultLanguage || "zh";
  try {
    const saved = localStorage.getItem(languageKey);
    if (course.bilingual && Object.hasOwn(languages, saved)) language = saved;
  } catch {}

  function renderRich(text) {
    return sanitizeRichHtml(String(text || "").replace(/\n/g, "<br>"));
  }

  function bilingual(zh, en) {
    if (!course.bilingual) return renderRich(zh);
    const zhText = String(zh || "");
    const enText = typeof en === "string" && en.trim() ? en : "";
    const element = zhText.includes("<table") || (course.richEnglish && enText.includes("<table")) ? "div" : "span";
    const chinese = `<${element} class="translation" lang="zh-CN">${sanitizeRichHtml(zhText)}</${element}>`;
    if (!enText) return chinese;
    const englishTag = course.richEnglish ? element : "span";
    const english = `<${englishTag} class="translation" lang="en">${course.richEnglish ? sanitizeRichHtml(enText) : escapeHtml(enText)}</${englishTag}>`;
    return language === "both" ? chinese + english : language === "en" ? english : chinese;
  }
  function languagePicker(container) {
    if (!container) return;
    if (!course.bilingual) {
      container.innerHTML = "";
      container.classList.add("hidden");
      const row = container.closest(".lang-row");
      if (row && !course.showSourcePage) row.classList.add("hidden");
      return;
    }
    container.classList.remove("hidden");
    const row = container.closest(".lang-row");
    if (row) row.classList.remove("hidden");
    container.innerHTML = Object.entries(languages).map(([key, label]) =>
      '<button type="button" data-lang="' + key + '" aria-pressed="' + (language === key) + '">' + label + '</button>'
    ).join("");
    container.onclick = event => {
      const btn = event.target.closest("button[data-lang]");
      if (!btn) return;
      const next = btn.dataset.lang;
      if (!next || next === language) return;
      language = next;
      try { localStorage.setItem(languageKey, next); } catch {}
      if (state.view === "quiz") renderQuizView(false);
      else languagePicker(container);
      const active = container.querySelector('[aria-pressed="true"]');
      if (active) active.focus({ preventScroll: true });
    };
  }

  // Lazy plain-text search index (built on first search instead of blocking startup)
  let searchIndexCache = null;
  function getSearchIndex() {
    if (searchIndexCache) return searchIndexCache;
    searchIndexCache = new Map();
    for (let i = 0; i < QUESTIONS.length; i++) {
      const q = QUESTIONS[i];
      const optsText = q.options ? Object.values(q.options).join(" ") : "";
      const raw = [q.stem, q.stemEn, optsText, ...Object.values(q.optionsEn || {}), q.answer, q.answerEn, q.explanation, q.explanationEn, q.groupPrompt || "", q.subtopic || ""].join(" ");
      searchIndexCache.set(q.id, stripHtml(raw).toLowerCase());
    }
    return searchIndexCache;
  }

  // Pre-grouped questions by chapter (turns O(C*N) chapter stats into O(N))
  const CHAPTER_QUESTIONS = new Map();
  CHAPTERS.forEach(c => CHAPTER_QUESTIONS.set(c.chapter, []));
  const B1_GROUPS = new Map();

  function getGroupKey(q) {
    if (!q) return "";
    if (typeof q.groupId === "string" && q.groupId.trim()) return q.groupId.trim();
    if (typeof q.groupPrompt === "string" && q.groupPrompt.trim()) {
      return `ch${q.chapter}::${q.groupPrompt.trim()}`;
    }
    return "";
  }

  function compareGroupSiblings(a, b) {
    const numDiff = (Number(a.num) || 0) - (Number(b.num) || 0);
    if (numDiff !== 0) return numDiff;
    return String(a.id || "").localeCompare(String(b.id || ""));
  }

  function indexGroupQuestion(q) {
    const key = getGroupKey(q);
    if (!key) return;
    let bucket = B1_GROUPS.get(key);
    if (!bucket) {
      bucket = [];
      B1_GROUPS.set(key, bucket);
    }
    if (!bucket.some(item => item.id === q.id)) {
      bucket.push(q);
      if (bucket.length > 1) bucket.sort(compareGroupSiblings);
    }
  }

  function getGroupSiblings(q) {
    const key = getGroupKey(q);
    if (!key) return [];
    return B1_GROUPS.get(key) || [];
  }

  function sampleAtomicExamQuestions(pool, targetSize, rng = Math.random) {
    if (!Array.isArray(pool) || !pool.length || targetSize <= 0) return [];
    const units = [];
    const groupUnits = new Map();
    for (let i = 0; i < pool.length; i++) {
      const q = pool[i];
      const key = getGroupKey(q);
      if (!key) {
        units.push([q]);
      } else {
        let bucket = groupUnits.get(key);
        if (!bucket) {
          bucket = [];
          groupUnits.set(key, bucket);
          units.push(bucket);
        }
        bucket.push(q);
      }
    }
    for (const bucket of groupUnits.values()) {
      if (bucket.length > 1) bucket.sort(compareGroupSiblings);
    }
    // Fisher-Yates shuffle across atomic units
    for (let i = units.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [units[i], units[j]] = [units[j], units[i]];
    }
    const picked = [];
    for (let i = 0; i < units.length; i++) {
      const unit = units[i];
      if (picked.length + unit.length <= targetSize) {
        for (let k = 0; k < unit.length; k++) picked.push(unit[k]);
        if (picked.length === targetSize) break;
      }
    }
    if (!picked.length && units.length) {
      let smallest = units[0];
      for (let i = 1; i < units.length; i++) {
        if (units[i].length < smallest.length) smallest = units[i];
      }
      for (let k = 0; k < smallest.length; k++) picked.push(smallest[k]);
    }
    return picked;
  }

  for (let i = 0; i < QUESTIONS.length; i++) {
    const q = QUESTIONS[i];
    const bucket = CHAPTER_QUESTIONS.get(q.chapter);
    if (bucket) bucket.push(q);
    indexGroupQuestion(q);
  }

  const SHEET_GRID_COLS = 5;
  const SHEET_CELL_HEIGHT = 35;
  const SHEET_ROW_GAP = 6;
  const SHEET_ROW_STRIDE = SHEET_CELL_HEIGHT + SHEET_ROW_GAP;
  const SHEET_PAD_TOP = 5;
  const SHEET_PAD_BOTTOM = 16;
  const SHEET_SCROLL_CLEARANCE = 6;
  const SHEET_VIRTUAL_THRESHOLD = 150;
  const SHEET_VIRTUAL_OVERSCAN_ROWS = 6;
  const SHEET_DEFAULT_VIEWPORT_HEIGHT = 480;

  let notePreviewTimer = null;
  let rightSheetDirty = false;
  let renderedSheetList = null;
  let renderedSheetKey = "";
  let renderedSheetCurrentIdx = -1;
  let renderedSheetVirtualized = false;
  let renderedSheetStartRow = 0;
  let renderedSheetEndRow = -1;
  let renderedSheetWindowStart = 0;
  let renderedSheetWindowEnd = 0;
  let sheetScrollPending = false;
  let cachedGlobalStats = null;
  let cachedGlobalStatsAt = 0;
  let cachedNextDueAt = Infinity;
  const cachedChapterStats = new Map();
  let chapterTreeDirty = true;
  let renderedSheetStats = null;

  function recordGlobalStatsTiming(now, nextDueAt) {
    cachedGlobalStatsAt = now;
    cachedNextDueAt = nextDueAt;
  }

  function isGlobalStatsCacheFresh(now = Date.now()) {
    return Boolean(cachedGlobalStats) && now < cachedNextDueAt;
  }

  function invalidateGlobalStatsCache() {
    cachedGlobalStats = null;
    cachedGlobalStatsAt = 0;
    cachedNextDueAt = Infinity;
  }

  function invalidateStatsCache(chNum) {
    invalidateGlobalStatsCache();
    if (chNum === undefined || chNum === null) {
      cachedChapterStats.clear();
    } else {
      cachedChapterStats.delete(chNum);
    }
    chapterTreeDirty = true;
  }

  function stripHtml(html) {
    return String(html || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  }

  const escapeHtml = window.QuizUtils.escapeHtml;

  // Allowlist HTML sanitizer for rich textbook content (tables, sub/sup, fractions)
  function sanitizeRichHtml(input) {
    const raw = String(input || "");
    if (!raw.includes("<")) {
      return escapeHtml(raw).replace(/\n/g, "<br>");
    }
    const tpl = document.createElement("template");
    tpl.innerHTML = raw;

    function cleanNode(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        return escapeHtml(node.textContent);
      }
      if (node.nodeType !== Node.ELEMENT_NODE) {
        return "";
      }
      const tag = node.tagName.toUpperCase();
      if (tag === "SCRIPT" || tag === "STYLE") {
        return "";
      }
      const inner = Array.from(node.childNodes).map(cleanNode).join("");
      if (!ALLOWED_TAGS.has(tag)) {
        return inner;
      }
      const low = tag.toLowerCase();
      if (low === "br") return "<br>";
      let attr = "";
      if (low === "span") {
        const cls = (node.getAttribute("class") || "").split(/\s+/).filter(c => ALLOWED_SPAN_CLASSES.has(c));
        if (cls.length) attr = ` class="${cls.join(" ")}"`;
      } else if (low === "td" || low === "th") {
        const cs = parseInt(node.getAttribute("colspan"), 10);
        const rs = parseInt(node.getAttribute("rowspan"), 10);
        if (cs > 1 && cs <= 12) attr += ` colspan="${cs}"`;
        if (rs > 1 && rs <= 12) attr += ` rowspan="${rs}"`;
      }
      if (low === "table") {
        return `<div class="table-wrap"><table>${inner}</table></div>`;
      }
      return `<${low}${attr}>${inner}</${low}>`;
    }

    return Array.from(tpl.content.childNodes).map(cleanNode).join("");
  }

  // SRS preference normalization helpers
  const VALID_SRS_PRESETS = new Set(["standard", "cram", "examDate"]);
  const VALID_REVIEW_SORTS = new Set(["default", "overdueFirst", "wrongCountDesc", "random"]);
  const VALID_REVIEW_CAPS = new Set([0, 20, 30, 50]);

  function normalizeExamDate(raw) {
    if (typeof raw !== "string") return "";
    const trimmed = raw.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return "";
    const [y, m, d] = trimmed.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return "";
    return trimmed;
  }

  function normalizeSrsPrefs(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const examDate = normalizeExamDate(src.examDate);
    let srsPreset = VALID_SRS_PRESETS.has(src.srsPreset) ? src.srsPreset : "standard";
    if (srsPreset === "examDate" && !examDate) srsPreset = "standard";
    let reviewSort = src.reviewSort === "overdue" ? "overdueFirst" : src.reviewSort;
    if (!VALID_REVIEW_SORTS.has(reviewSort)) reviewSort = "overdueFirst";
    const capNum = Number(src.dailyReviewCap) || 0;
    const dailyReviewCap = VALID_REVIEW_CAPS.has(capNum) ? capNum : 0;
    const delayNum = Number(src.mcqGuessOverrideDelayMs);
    const mcqGuessOverrideDelayMs = Number.isFinite(delayNum) && delayNum >= 650 && delayNum <= 10000
      ? Math.round(delayNum)
      : 2200;
    return { examDate, srsPreset, reviewSort, dailyReviewCap, mcqGuessOverrideDelayMs };
  }

  function normalizeChapterSubtopicsMap(raw) {
    const out = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    for (const [k, v] of Object.entries(raw)) {
      if (!/^\d+$/.test(String(k)) || !v || typeof v !== "object" || Array.isArray(v)) continue;
      const mode = v.mode === "exclude" ? "exclude" : "include";
      const include = Array.isArray(v.include)
        ? [...new Set(v.include.filter(s => typeof s === "string" && s.trim()).map(s => s.trim()))]
        : [];
      const exclude = Array.isArray(v.exclude)
        ? [...new Set(v.exclude.filter(s => typeof s === "string" && s.trim()).map(s => s.trim()))]
        : [];
      const includeSet = new Set(include);
      const cleanExclude = exclude.filter(s => !includeSet.has(s));
      if (include.length || cleanExclude.length || mode === "exclude") {
        out[String(k)] = { mode, include, exclude: cleanExclude };
      }
    }
    return out;
  }

  const AUTO_NEXT_DELAY_MIN_MS = 200;
  const AUTO_NEXT_DELAY_MAX_MS = 3000;
  const AUTO_NEXT_DELAY_STEP_MS = 100;
  const AUTO_NEXT_DELAY_DEFAULT_MS = 1000;

  function normalizeAutoNextDelayMs(raw) {
    const num = Number(raw);
    if (!Number.isFinite(num)) return AUTO_NEXT_DELAY_DEFAULT_MS;
    const clamped = Math.min(AUTO_NEXT_DELAY_MAX_MS, Math.max(AUTO_NEXT_DELAY_MIN_MS, num));
    return Math.round(clamped / AUTO_NEXT_DELAY_STEP_MS) * AUTO_NEXT_DELAY_STEP_MS;
  }

  function getAutoNextDelayMs() {
    return normalizeAutoNextDelayMs(memory && memory.prefs ? memory.prefs.autoNextDelayMs : AUTO_NEXT_DELAY_DEFAULT_MS);
  }

  function formatAutoNextDelaySec(ms) {
    return `${(normalizeAutoNextDelayMs(ms) / 1000).toFixed(1)}s`;
  }

  // Memory persistence layer
  function defaultMemory() {
    return {
      version: 1,
      updatedAt: 0,
      prefsUpdatedAt: 0,
      globalPrefsUpdatedAt: 0,
      coursePrefsUpdatedAt: 0,
      sessionUpdatedAt: 0,
      records: {},
      prefs: {
        theme: "system",
        fontSize: "md",
        collapsedParts: {},
        chapterTags: {},
        chapterSubtopics: {},
        autoNext: false,
        autoNextDelayMs: 1000,
        shuffleQuestions: false,
        shuffleOptions: false,
        examAnswerMode: "afterSubmit", // "afterSubmit" | "perQuestion"
        examAutoNextOnCorrect: false, // 即时核对模式下答对自动跳题
        keyboardShortcuts: true,
        leftCollapsed: false,
        rightCollapsed: false,
        examDate: "",
        srsPreset: "standard",
        reviewSort: "overdueFirst",
        dailyReviewCap: 0,
        mcqGuessOverrideDelayMs: 2200,
      },
      lastSession: {
        mode: "practice",
        chapter: 1,
        typeFilter: "all",
        statusFilter: "all",
        questionId: QUESTIONS[0] ? QUESTIONS[0].id : null,
      },
      examHistory: [],
    };
  }

  function readSessionStorage() {
    try {
      const raw = localStorage.getItem(SESSION_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch (e) {
      return null;
    }
  }

  function loadMemory() {
    const base = defaultMemory();
    let parsed = null;
    try {
      const handedOff = loader && typeof loader.consumeInitialMemory === "function"
        ? loader.consumeInitialMemory()
        : null;
      if (handedOff && handedOff.loaded) {
        parsed = handedOff.data;
      } else {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) parsed = JSON.parse(raw);
      }
    } catch (e) {
      parsed = null;
    }

    const legacyPrefsTs = parsed && typeof parsed === "object" ? (Number(parsed.prefsUpdatedAt) || 0) : 0;
    const parsedGlobalPrefsTs = parsed && typeof parsed === "object" && parsed.globalPrefsUpdatedAt !== undefined && parsed.globalPrefsUpdatedAt !== null
      ? (Number(parsed.globalPrefsUpdatedAt) || 0)
      : legacyPrefsTs;
    const parsedCoursePrefsTs = parsed && typeof parsed === "object" && parsed.coursePrefsUpdatedAt !== undefined && parsed.coursePrefsUpdatedAt !== null
      ? (Number(parsed.coursePrefsUpdatedAt) || 0)
      : legacyPrefsTs;
    const mem = parsed && typeof parsed === "object"
      ? {
          version: 1,
          updatedAt: Number(parsed.updatedAt) || 0,
          prefsUpdatedAt: Math.max(legacyPrefsTs, parsedGlobalPrefsTs, parsedCoursePrefsTs),
          globalPrefsUpdatedAt: parsedGlobalPrefsTs,
          coursePrefsUpdatedAt: parsedCoursePrefsTs,
          sessionUpdatedAt: Number(parsed.sessionUpdatedAt) || 0,
          records: parsed.records && typeof parsed.records === "object" ? parsed.records : {},
          prefs: Object.assign(base.prefs, parsed.prefs || {}, {
            chapterTags: parsed.prefs && parsed.prefs.chapterTags && typeof parsed.prefs.chapterTags === "object" && !Array.isArray(parsed.prefs.chapterTags)
              ? parsed.prefs.chapterTags
              : {},
            chapterSubtopics: typeof normalizeChapterSubtopicsMap === "function"
              ? normalizeChapterSubtopicsMap(parsed.prefs && parsed.prefs.chapterSubtopics)
              : {},
            keyboardShortcuts: parsed.prefs && typeof parsed.prefs.keyboardShortcuts === "boolean"
              ? parsed.prefs.keyboardShortcuts
              : true,
            autoNextDelayMs: normalizeAutoNextDelayMs(parsed.prefs && parsed.prefs.autoNextDelayMs),
            shuffleQuestions: Boolean(parsed.prefs && parsed.prefs.shuffleQuestions),
            shuffleOptions: Boolean(parsed.prefs && parsed.prefs.shuffleOptions),
            examAnswerMode: parsed.prefs && parsed.prefs.examAnswerMode === "perQuestion" ? "perQuestion" : "afterSubmit",
            examAutoNextOnCorrect: Boolean(parsed.prefs && parsed.prefs.examAutoNextOnCorrect),
          }, normalizeSrsPrefs(parsed.prefs)),
          lastSession: Object.assign(base.lastSession, parsed.lastSession || {}),
          examHistory: Array.isArray(parsed.examHistory) ? parsed.examHistory.slice(0, 20) : [],
        }
      : base;

    let sessPayload = null;
    try {
      const handedOffSess = loader && typeof loader.consumeInitialSession === "function"
        ? loader.consumeInitialSession()
        : null;
      if (handedOffSess && handedOffSess.loaded) {
        sessPayload = handedOffSess.data;
      } else {
        sessPayload = readSessionStorage();
      }
    } catch (e) {
      sessPayload = null;
    }

    if (sessPayload && sessPayload.lastSession && typeof sessPayload.lastSession === "object") {
      const sessTs = Number(sessPayload.sessionUpdatedAt) || 0;
      if (sessTs > mem.sessionUpdatedAt) {
        mem.lastSession = Object.assign(defaultMemory().lastSession, sessPayload.lastSession);
        mem.sessionUpdatedAt = sessTs;
      }
    }

    return mem;
  }

  function readLegacySyncKey(cfgKey) {
    try {
      const raw = localStorage.getItem(cfgKey);
      if (!raw) return "";
      const p = JSON.parse(raw);
      const k = typeof p.key === "string" ? p.key.trim() : "";
      return k.length >= 6 ? k : "";
    } catch (e) {
      return "";
    }
  }

  function resolveSharedSyncKey() {
    try {
      const raw = localStorage.getItem(SHARED_SYNC_KEY);
      if (raw !== null) return raw.trim();
      const found = [...legacySyncKeys].map(readLegacySyncKey).find(Boolean);
      if (found) {
        localStorage.setItem(SHARED_SYNC_KEY, found);
        return found;
      }
    } catch (e) {}
    return "";
  }

  function loadSyncConfig() {
    let p = {};
    try {
      const raw = localStorage.getItem(SYNC_CFG_KEY);
      if (raw) p = JSON.parse(raw) || {};
    } catch (e) {}
    const sharedKey = resolveSharedSyncKey();
    if (!sharedKey) {
      if (p.key) {
        try { localStorage.setItem(SYNC_CFG_KEY, JSON.stringify({ key: "", lastSyncedAt: 0 })); } catch (e) {}
      }
      return { key: "", lastSyncedAt: 0 };
    }
    if (sharedKey !== (p.key || "")) {
      const adopted = {
        key: sharedKey,
        lastSyncedAt: 0,
        replace: false,
        baseRev: 0,
        pending: !!(memory.updatedAt || Object.keys(memory.records).length),
      };
      try { localStorage.setItem(SYNC_CFG_KEY, JSON.stringify(adopted)); } catch (e) {}
      return adopted;
    }
    return {
      key: sharedKey,
      lastSyncedAt: Number(p.lastSyncedAt) || 0,
      replace: p.replace === true,
      baseRev: Number(p.baseRev) || 0,
      pending: p.pending ?? (memory.updatedAt > (Number(p.lastSyncedAt) || 0)),
    };
  }

  let memory = loadMemory();
  if (window.MedicalQuizTheme) {
    memory.prefs.theme = typeof window.MedicalQuizTheme.getThemePreference === "function"
      ? window.MedicalQuizTheme.getThemePreference()
      : window.MedicalQuizTheme.getTheme();
    if (typeof window.MedicalQuizTheme.getPrefsState === "function") {
      const globalState = window.MedicalQuizTheme.getPrefsState();
      const globalPrefs = globalState && globalState.prefs;
      const globalTs = Number(globalState && globalState.updatedAt) || 0;
      const localGlobalTs = Number(memory.globalPrefsUpdatedAt) || 0;
      if (globalPrefs && (globalTs >= localGlobalTs || localGlobalTs === 0)) {
        Object.assign(memory.prefs, globalPrefs);
        if (globalTs > localGlobalTs) {
          memory.globalPrefsUpdatedAt = globalTs;
          memory.prefsUpdatedAt = Math.max(Number(memory.prefsUpdatedAt) || 0, globalTs);
        }
      }
    }
  }
  let syncCfg = loadSyncConfig();
  let saveTimer = null;
  let sessionSaveTimer = null;
  let syncTimer = null;
  let aiTutor = null;
  let lastCheck = 0;
  let retryAt = 0;
  let failures = 0;
  let firstEditAt = 0;
  let lastEditAt = 0;
  let revision = 0; // Reloading starts with a full exchange, including any offline edits.
  const dirtyIds = new Map();
  let activeSync = null;
  let editVersion = 0;
  let replaceVersion = 0;
  let syncUiState = "idle"; // idle | syncing | synced | error
  let syncStatusMessage = "";

  function saveSyncConfig() {
    try { localStorage.setItem(SYNC_CFG_KEY, JSON.stringify(syncCfg)); } catch (e) {}
  }

  function writeSessionStorage() {
    try {
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({
        lastSession: memory.lastSession,
        sessionUpdatedAt: memory.sessionUpdatedAt,
      }));
    } catch (e) {}
  }

  function saveSession(immediate) {
    if (immediate) {
      clearTimeout(sessionSaveTimer);
      sessionSaveTimer = null;
      writeSessionStorage();
    } else {
      clearTimeout(sessionSaveTimer);
      sessionSaveTimer = setTimeout(() => {
        sessionSaveTimer = null;
        writeSessionStorage();
      }, 120);
    }
  }

  function saveMemory(immediate, opts) {
    const options = opts || {};
    const syncMode = options.sync || "none"; // "none" | "scheduled" | "force"
    const now = Date.now();
    if (syncMode !== "none" || options.touch) {
      memory.updatedAt = now;
    }
    if (immediate) {
      clearTimeout(saveTimer);
      saveTimer = null;
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(memory)); } catch (e) {}
    } else {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        saveTimer = null;
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(memory)); } catch (e) {}
      }, 120);
    }
    if (syncMode !== "none" && CLOUD_SUPPORTED && syncCfg.key) {
      editVersion++;
      lastEditAt = Date.now();
      if (!firstEditAt) firstEditAt = lastEditAt;
      if (syncMode === "force") {
        replaceVersion = editVersion;
        syncCfg.replace = true;
      }
      if (!syncCfg.pending || syncMode === "force") {
        syncCfg.pending = true;
        saveSyncConfig();
        updateSyncUI();
      }
      if (syncMode === "force") syncCloud();
      else scheduleSync();
    }
  }

  const {
    MAX_TAGS_PER_QUESTION,
    MAX_TAG_LENGTH,
    tsOf: recTs,
    normalizeTagName,
    mergeMemories: mergeRawMemories,
  } = window.SyncMerge;
  const MAX_STUDY_SET_IDS = 150;
  const MAX_STUDY_SET_URL_CHARS = 4000;
  const MAX_DECOMPRESSED_SET_BYTES = 262144;

  const DEFAULT_REC = Object.freeze({
    status: "unseen",
    userChoice: null,
    attempts: 0,
    wrongCount: 0,
    correctStreak: 0,
    intervalDays: 0,
    lastReviewedAt: 0,
    updatedAt: 0,
    nextReviewAt: 0,
    bookmarked: false,
    note: "",
    wrongResolved: false,
    outOfScope: false,
    poop: false,
    tags: Object.freeze([]),
    tagMeta: Object.freeze({}),
  });

  function createDefaultRec() {
    return {
      status: "unseen",
      userChoice: null,
      attempts: 0,
      wrongCount: 0,
      correctStreak: 0,
      intervalDays: 0,
      lastReviewedAt: 0,
      updatedAt: 0,
      nextReviewAt: 0,
      bookmarked: false,
      note: "",
      wrongResolved: false,
      outOfScope: false,
      poop: false,
      tags: [],
      tagMeta: {},
    };
  }

  function getRec(qid) {
    const rec = memory.records[qid];
    if (!rec) return DEFAULT_REC;
    if (!Array.isArray(rec.tags)) rec.tags = [];
    if (!rec.tagMeta || typeof rec.tagMeta !== "object" || Array.isArray(rec.tagMeta)) rec.tagMeta = {};
    return rec;
  }

  function ensureRec(qid) {
    if (!memory.records[qid]) {
      memory.records[qid] = createDefaultRec();
    }
    const rec = memory.records[qid];
    if (!Array.isArray(rec.tags)) rec.tags = [];
    if (!rec.tagMeta || typeof rec.tagMeta !== "object" || Array.isArray(rec.tagMeta)) rec.tagMeta = {};
    return rec;
  }

  function touchRec(rec, id) {
    if (syncCfg.key) dirtyIds.set(id, editVersion + 1);
    const now = Date.now();
    rec.updatedAt = now;
    memory.updatedAt = now;
  }

  function touchPrefs(scope = "course") {
    const now = Date.now();
    if (scope === "global") {
      memory.globalPrefsUpdatedAt = now;
    } else {
      memory.coursePrefsUpdatedAt = now;
    }
    memory.prefsUpdatedAt = Math.max(
      Number(memory.prefsUpdatedAt) || 0,
      Number(memory.globalPrefsUpdatedAt) || 0,
      Number(memory.coursePrefsUpdatedAt) || 0,
      now
    );
    memory.updatedAt = now;
  }

  function touchSession() {
    memory.sessionUpdatedAt = Date.now();
  }

  function mergeMemories(localMem, remoteMem) {
    const base = defaultMemory();
    const loc = localMem && typeof localMem === "object" ? localMem : {};
    const rem = remoteMem && typeof remoteMem === "object" ? remoteMem : {};
    const merged = mergeRawMemories(loc, rem);
    const mergedPrefs = Object.assign({}, base.prefs, merged.prefs);
    mergedPrefs.chapterTags = mergedPrefs.chapterTags && typeof mergedPrefs.chapterTags === "object" && !Array.isArray(mergedPrefs.chapterTags)
      ? mergedPrefs.chapterTags
      : {};
    mergedPrefs.chapterSubtopics = typeof normalizeChapterSubtopicsMap === "function"
      ? normalizeChapterSubtopicsMap(mergedPrefs.chapterSubtopics)
      : {};
    mergedPrefs.keyboardShortcuts = typeof mergedPrefs.keyboardShortcuts === "boolean"
      ? mergedPrefs.keyboardShortcuts
      : true;
    Object.assign(mergedPrefs, normalizeSrsPrefs(mergedPrefs));
    return {
      version: 1,
      updatedAt: merged.updatedAt,
      prefsUpdatedAt: merged.prefsUpdatedAt,
      globalPrefsUpdatedAt: merged.globalPrefsUpdatedAt,
      coursePrefsUpdatedAt: merged.coursePrefsUpdatedAt,
      sessionUpdatedAt: merged.sessionUpdatedAt,
      records: merged.records,
      prefs: mergedPrefs,
      lastSession: Object.assign({}, base.lastSession, merged.lastSession),
      examHistory: merged.examHistory,
    };
  }

  function formatSyncTime(ts) {
    if (!ts) return "尚未同步";
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    const ss = String(d.getSeconds()).padStart(2, "0");
    return `${hh}:${mm}:${ss}`;
  }

  function updateSyncUI() {
    const btn = $("btnCloudSync");
    if (!btn) return;
    const hasKey = !!(CLOUD_SUPPORTED && syncCfg.key && syncCfg.key.length >= 6);
    if (!hasKey) {
      btn.setAttribute("data-state", "off");
      const label = CLOUD_SUPPORTED ? "云同步与数据备份：未开启同步" : "云同步与数据备份：离线模式仅支持本地备份";
      btn.title = label;
      btn.setAttribute("aria-label", label);
    } else {
      const effectiveState = syncUiState === "synced" && syncCfg.pending
        ? "pending"
        : (syncUiState === "idle" ? "pending" : syncUiState);
      btn.setAttribute("data-state", effectiveState);
      const labelMap = {
        pending: syncCfg.pending ? "本机已保存，等待同步" : "已开启，等待同步",
        syncing: "正在同步…",
        synced: `已同步（${formatSyncTime(syncCfg.lastSyncedAt)}）`,
        error: "同步失败，点击查看",
      };
      const label = `云同步与数据备份：${labelMap[effectiveState] || ""}`;
      btn.title = label;
      btn.setAttribute("aria-label", label);
    }

    const statusEl = $("syncStatusText");
    if (!statusEl) return;
    statusEl.className = "sync-status-text";
    if (!CLOUD_SUPPORTED) {
      statusEl.textContent = "当前为本地离线文件打开（file://），云同步仅在部署后的线上网址可用；本地记录不受影响。";
    } else if (!hasKey) {
      statusEl.textContent = syncStatusMessage || "当前状态：未开启云同步（请前往首页统一设置口令）";
      if (syncUiState === "error") statusEl.classList.add("bad");
    } else if (syncUiState === "syncing") {
      statusEl.textContent = "当前状态：正在与云端合并同步…";
      statusEl.classList.add("mid");
    } else if (syncUiState === "error") {
      statusEl.textContent = `同步异常：${syncStatusMessage || "请检查网络或口令"}（本地记录已安全保存）`;
      statusEl.classList.add("bad");
    } else if (syncCfg.pending) {
      statusEl.textContent = "本机已保存，等待下一次自动同步";
      statusEl.classList.add("mid");
    } else {
      statusEl.textContent = `已开启云同步 · 上次同步 ${formatSyncTime(syncCfg.lastSyncedAt)}`;
      statusEl.classList.add("good");
    }
    const nextSyncText = (statusEl.textContent || "").trim();
    if (lastAnnouncedSyncStatus !== null && nextSyncText && nextSyncText !== lastAnnouncedSyncStatus) {
      window.LiveAnnouncer?.announce(nextSyncText, "polite");
    }
    lastAnnouncedSyncStatus = nextSyncText;

    const nowBtn = $("btnSyncNow");
    if (nowBtn) {
      nowBtn.classList.toggle("hidden", !hasKey);
      nowBtn.disabled = !!activeSync;
    }
    const manageLink = $("btnManagePortalSync");
    if (manageLink) {
      manageLink.textContent = hasKey ? "前往首页管理口令" : "前往首页设置口令";
      manageLink.className = hasKey ? "btn-secondary" : "btn-primary";
    }
  }

  function applyCloudData(remoteData, reset, sentVersion, sentExams) {
    const current = state.list[state.index];
    const previous = current && getRec(current.id);
    if (reset) {
      // Only keep unsent edits made while the request was in flight. The
      // server cursor, not the phone clock, determines whether a reset won.
      memory.records = Object.fromEntries(Object.entries(memory.records)
        .filter(([id]) => dirtyIds.get(id) > sentVersion));
      memory.examHistory = memory.examHistory.filter(it => !sentExams.has(it.date));
      state.multiDrafts = {};
      state.sessionAnswers = {};
    }
    memory = mergeMemories(memory, remoteData);
    invalidateUserTagsCache();
    invalidateStatsCache();
    saveMemory(true);
    saveSession(true);
    applyPrefs({ syncGlobal: true });

    // Keep the current question, revealed answer and cursor during background sync.
    if (state.view === "loading") {
      updateSidebarCounters();
      renderChapterTree();
    } else if (state.view === "home") {
      render();
    } else if (state.view === "quiz" && !current) {
      state.list = buildFilteredList();
      state.index = 0;
      render(false);
    } else {
      updateSidebarCounters();
      renderChapterTree();
      if (state.view === "quiz") {
        const editing = document.activeElement?.matches("input, textarea, select");
        if (current && !editing && (reset || recTs(previous) !== recTs(getRec(current.id)))) {
          renderQuizView(false);
        }
        if (document.activeElement !== $("tagFilterSelect")) {
          syncTagFilterOptions();
        }
        if (state.tagPopoverOpen) {
          renderTagSuggestions();
        }
        renderRightSheet(state.list);
      }
    }
    if ($("dataModal").open) {
      const st = computeGlobalStats();
      $("backupSummary").textContent = `当前已保存：已做 ${st.done}/${st.total} 题 · 掌握 ${st.good} · 错题本 ${st.wrongBook} · 收藏 ${st.bookmarks} · 笔记 ${st.notes}`;
    }
  }

  function scheduleSync() {
    clearTimeout(syncTimer);
    if (!CLOUD_SUPPORTED || !syncCfg.key || document.hidden || activeSync) return;
    const due = syncCfg.pending
      ? Math.min(lastEditAt + SAVE_DELAY_MS, firstEditAt + MAX_SAVE_WAIT_MS)
      : lastCheck + IDLE_PULL_MS;
    syncTimer = setTimeout(() => syncCloud(), Math.max(0, (retryAt || due) - Date.now()));
  }

  async function syncCloud({ silent = true, leaving = false } = {}) {
    if (!CLOUD_SUPPORTED || !syncCfg.key || syncCfg.key.length < 6 || activeSync) return;
    clearTimeout(syncTimer);
    const controller = new AbortController();
    activeSync = controller;
    const timeout = setTimeout(() => controller.abort(), 20000);
    const version = editVersion;
    const sentExams = new Set(memory.examHistory.map(it => it.date));
    const upload = syncCfg.pending;
    const replace = !!syncCfg.replace;
    const all = replace || !revision;
    const records = all ? memory.records : Object.fromEntries(
      [...dirtyIds.keys()].filter(id => memory.records[id]).map(id => [id, memory.records[id]])
    );
    const body = upload ? JSON.stringify({ data: { ...memory, records } }) : undefined;
    const params = new URLSearchParams({ since: String(revision) });
    if (replace) params.set("force", "1");
    if (!revision && syncCfg.baseRev) params.set("base", String(syncCfg.baseRev));
    syncUiState = "syncing";
    updateSyncUI();
    try {
      const headers = { "X-Sync-Key": syncCfg.key };
      if (upload) headers["Content-Type"] = "application/json";
      const res = await fetch(`${syncEndpoint}?${params}`, {
        method: upload ? "PUT" : "GET",
        headers,
        cache: "no-store",
        signal: controller.signal,
        keepalive: !!(leaving && body && new Blob([body]).size < 64000),
        body,
      });
      const json = await res.json();
      if (controller !== activeSync || replaceVersion > version) return;
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      if (!json.ok || json.backend !== "d1" || !Number.isSafeInteger(json.rev)) {
        throw new Error("未收到 D1 同步确认");
      }
      if (json.data && !replace) applyCloudData(json.data, json.reset, version, sentExams);
      revision = syncCfg.baseRev = json.rev;
      for (const [id, edited] of dirtyIds) {
        if (edited <= version) dirtyIds.delete(id);
      }
      if (replace) syncCfg.replace = false;
      if (upload && version === editVersion) {
        syncCfg.pending = false;
        firstEditAt = lastEditAt = 0;
      }
      if (!upload && !json.exists && Object.keys(memory.records).length) {
        syncCfg.pending = true;
        firstEditAt = lastEditAt = Date.now();
      }
      failures = retryAt = 0;
      lastCheck = syncCfg.lastSyncedAt = Date.now();
      saveSyncConfig();
      syncUiState = "synced";
      syncStatusMessage = "";
      if (!silent) showToast("云同步完成");
    } catch (err) {
      if (controller !== activeSync) return;
      retryAt = Date.now() + Math.min(60000, 5000 * 2 ** Math.min(failures++, 4));
      syncUiState = "error";
      syncStatusMessage = controller.signal.aborted ? "请求超时" : err.message || "网络错误";
      if (!silent) showToast("云同步失败：" + syncStatusMessage);
    } finally {
      clearTimeout(timeout);
      if (controller === activeSync) {
        activeSync = null;
        updateSyncUI();
        if (replaceVersion > version) syncCloud();
        else scheduleSync();
      }
    }
  }

  function resetSyncSession() {
    clearTimeout(syncTimer);
    activeSync?.abort();
    activeSync = null;
    revision = lastCheck = retryAt = failures = firstEditAt = lastEditAt = replaceVersion = 0;
    dirtyIds.clear();
  }

  const EMPTY_CHAPTER_TAG = Object.freeze({ outOfScope: false, poop: false });
  const OOS_CHAPTER_TAG = Object.freeze({ outOfScope: true, poop: false });
  const POOP_CHAPTER_TAG = Object.freeze({ outOfScope: false, poop: true });
  const BOTH_CHAPTER_TAG = Object.freeze({ outOfScope: true, poop: true });

  function getChapterTag(chNum) {
    const map = memory.prefs && memory.prefs.chapterTags;
    const t = map && typeof map === "object" ? map[String(chNum)] : null;
    if (!t) return EMPTY_CHAPTER_TAG;
    if (t.outOfScope) return t.poop ? BOTH_CHAPTER_TAG : OOS_CHAPTER_TAG;
    return t.poop ? POOP_CHAPTER_TAG : EMPTY_CHAPTER_TAG;
  }
  function isChapterExcluded(chNum) {
    const t = getChapterTag(chNum);
    return t.outOfScope || t.poop;
  }
  // Community exclusions are a separate layer from personal records and backups.
  const correctionCacheKey = courseId + "_community_excluded_v1";
  let communityExcluded = new Set();
  try {
    communityExcluded = new Set(JSON.parse(localStorage.getItem(correctionCacheKey) || "[]"));
  } catch {}
  let reports = new Map();
  let threshold = null;
  let correctionDialog;
  let reportTarget;
  let correctionBusy = false;

  function correctionProgress(item) {
    if (item.resolved) return "全站超纲 · " + item.votes + " 票";
    return [item.quality && "质量低", item.scope && "超纲"].filter(Boolean).join(" / ")
      + " · " + item.votes + (threshold ? "/" + threshold : "") + " 票";
  }

  function updateReportButton(q) {
    const button = $("reportQuestion");
    if (!button || !q) return;
    button.hidden = state.mode === "exam";
    const item = reports.get(q.id);
    button.textContent = item ? correctionProgress(item) + " · 纠错中心"
      : communityExcluded.has(q.id) ? "全站超纲" : "反馈题目";
  }

  function formatCorrectionCommentLabel(count) {
    if (window.QuizForum && typeof window.QuizForum.formatCommentLabel === "function") {
      return window.QuizForum.formatCommentLabel(count);
    }
    const n = Math.max(0, Number(count) || 0);
    return n > 0 ? `评论 (${n})` : "评论";
  }
  function renderCorrections() {
    const rows = reportTarget ? [reportTarget.id] : [...reports.keys()];
    $("correctionRule").textContent = (threshold ? `满 ${threshold} 票全站标为超纲` : "管理员尚未设置票数，暂只收集投票")
      + "。反馈计一票，每题每人限一票。";
    const threads = new Map([...$("correctionList").querySelectorAll(".forum-thread")]
      .map(node => [node.closest("article").dataset.question, node]));
    $("correctionList").innerHTML = rows.map(id => {
      const q = QUESTION_MAP.get(id);
      const item = reports.get(id);
      const title = q ? escapeHtml(q.stem) : escapeHtml(id);
      const action = item?.resolved || communityExcluded.has(id) ? "已处理" : item?.voted ? "已投票" : !syncCfg.key
        ? `<a href="${courseRoot}index.html?sync=1">登录后投票</a>`
        : `<button data-vote="quality" type="button">质量低</button>
           <button data-vote="scope" type="button">超纲</button>`;
      const commentBtn = item
        ? `<button type="button" data-comments aria-expanded="false">${escapeHtml(formatCorrectionCommentLabel(item.commentCount))}</button>`
        : "";
      return `<article data-question="${escapeHtml(id)}">
        <small>第 ${q?.chapter ?? item.chapter} 章 · ${item ? correctionProgress(item) : "选择反馈原因"}</small>
        <p>${q && !reportTarget ? `<a href="${escapeHtml(buildQuestionPermalink(q))}">${title}</a>` : title}</p>
        <div class="correction-row-actions">${action} ${commentBtn}</div></article>`;
    }).join("") || "本科目暂无反馈";
    $("correctionList").querySelectorAll("article").forEach(row => {
      const thread = threads.get(row.dataset.question);
      if (!thread) return;
      row.appendChild(thread);
      row.querySelector("[data-comments]")?.setAttribute("aria-expanded", String(!thread.hidden));
    });
  }

  async function refreshCorrections(vote) {
    if (correctionBusy) return;
    const retryBtn = $("correctionRetry");
    if (!CLOUD_SUPPORTED) {
      $("correctionStatus").textContent = "请联网打开网站参与投票";
      if (retryBtn) retryBtn.hidden = true;
      return;
    }
    correctionBusy = true;
    // Background refreshes must not interrupt typing in a comment.
    $("correctionList").querySelectorAll("[data-vote]").forEach(button => button.disabled = true);
    if (retryBtn) {
      retryBtn.hidden = true;
      retryBtn.disabled = true;
    }
    const status = $("correctionStatus");
    status.textContent = vote ? "正在提交…" : "正在更新…";
    try {
      const response = await fetch("/api/corrections?course=" + encodeURIComponent(courseId), {
        method: vote ? "POST" : "GET",
        headers: { ...(syncCfg.key ? { "X-Sync-Key": syncCfg.key } : {}),
          ...(vote ? { "Content-Type": "application/json" } : {}) },
        body: vote ? JSON.stringify(vote) : undefined,
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        status.textContent = data.error || "更新失败，请重试";
        if (retryBtn) {
          retryBtn.hidden = false;
          retryBtn.disabled = false;
        }
        return;
      }
      const previous = reports;
      const oldThreshold = threshold;
      threshold = data.threshold;
      reports = new Map(data.items.map(item => [item.question, item]));
      const excluded = new Set(data.items.filter(item => item.resolved).map(item => item.question));
      $("correctionCount").textContent = reports.size - excluded.size;
      const changed = excluded.size !== communityExcluded.size || [...excluded].some(id => !communityExcluded.has(id));
      if (changed) {
        communityExcluded = excluded;
        try { localStorage.setItem(correctionCacheKey, JSON.stringify([...excluded])); } catch {}
        invalidateStatsCache();
        // Keep running exams intact and preserve the current question when possible.
        if (state.view === "quiz" && state.mode !== "exam") {
          const current = state.list[state.index];
          const list = buildFilteredList();
          if (current && !list.includes(current)) rebuildListAndRender(false);
          else {
            state.list = list;
            state.index = current ? list.indexOf(current) : 0;
            render(false);
          }
        } else if (state.view !== "loading") applyChunkRefresh();
      }
      updateReportButton(getActiveQuestion());
      status.textContent = vote ? "投票已记录" : "";
      if (retryBtn) retryBtn.hidden = true;
      if (correctionDialog.open) {
        if (vote || oldThreshold !== threshold || JSON.stringify([...previous.values()]) !== JSON.stringify(data.items)) {
          renderCorrections();
        }
        if (!reportTarget && loader && data.items.some(item => !QUESTION_MAP.has(item.question))) {
          await loader.ensureAll();
          if (correctionDialog.open) renderCorrections();
        }
      }
    } catch {
      status.textContent = "暂时无法更新，请检查网络后重试";
      if (retryBtn) {
        retryBtn.hidden = false;
        retryBtn.disabled = false;
      }
    } finally {
      correctionBusy = false;
      $("correctionList").querySelectorAll("[data-vote]").forEach(button => button.disabled = false);
    }
  }

  function initCorrections() {
    if (!$("openCorrections") || !$("reportQuestion") || !document.createElement) return;
    correctionDialog = document.createElement("dialog");
    if (!correctionDialog.showModal) return;
    correctionDialog.id = "correctionDialog";
    correctionDialog.className = "correction-dialog";
    correctionDialog.setAttribute("aria-labelledby", "correctionTitle");
    correctionDialog.innerHTML = `<header><h2 id="correctionTitle"></h2>
      <form method="dialog"><button aria-label="关闭">关闭</button></form></header>
      <div class="correction-forum-links"><a href="${courseRoot}forum.html?board=${encodeURIComponent(courseId)}">前往${escapeHtml(course.shortName || "")}讨论区 →</a> · <a href="${courseRoot}forum.html">总讨论区</a></div>
      <p id="correctionRule"></p>
      <div class="correction-status-bar"><div role="status" id="correctionStatus"></div><button type="button" id="correctionRetry" hidden>重试</button></div>
      <fieldset id="correctionList" aria-label="题目投票"></fieldset>`;
    document.body.appendChild(correctionDialog);
    function updateCommentCountBtn(question, nextCount) {
      const safeCount = Math.max(0, Number(nextCount) || 0);
      const item = reports.get(question);
      if (item) item.commentCount = safeCount;
      const articles = $("correctionList").querySelectorAll("article");
      for (const article of articles) {
        if (article.dataset.question === question) {
          const btn = article.querySelector("[data-comments]");
          if (btn) btn.textContent = formatCorrectionCommentLabel(safeCount);
          break;
        }
      }
    }
    function open(q) {
      if (reportTarget?.id !== q?.id) $("correctionList").replaceChildren();
      reportTarget = q;
      $("correctionTitle").textContent = q ? "反馈题目" : "纠错中心";
      const retryBtn = $("correctionRetry");
      if (retryBtn) retryBtn.hidden = true;
      renderCorrections();
      correctionDialog.showModal();
      correctionDialog.scrollTop = 0;
      refreshCorrections();
    }
    $("openCorrections").addEventListener("click", () => open(null));
    $("reportQuestion").addEventListener("click", () => open(getActiveQuestion()));
    $("correctionRetry")?.addEventListener("click", () => refreshCorrections());
    correctionDialog.addEventListener("click", event => {
      if (event.target.closest("[data-comments]")) {
        const row = event.target.closest("article");
        const question = row.dataset.question;
        window.QuizForum.toggleComments(row, courseId, question, syncCfg.key, courseRoot + "index.html?sync=1", {
          onCountChange(delta) {
            const current = Number(reports.get(question)?.commentCount) || 0;
            updateCommentCountBtn(question, current + delta);
          },
          onCountSync(total) {
            updateCommentCountBtn(question, total);
          },
        });
        return;
      }
      const button = event.target.closest("[data-vote]");
      if (!button || correctionBusy) return;
      const question = button.closest("article").dataset.question;
      const chapter = QUESTION_MAP.get(question)?.chapter ?? reports.get(question)?.chapter;
      refreshCorrections({ question, chapter, reason: button.dataset.vote });
    });
    const fromPortal = location.search && new URLSearchParams(location.search).get("view") === "corrections";
    if (fromPortal) {
      clearQueryParams(["view"]);
      open(null);
    }
    if (!CLOUD_SUPPORTED) return;
    function poll() {
      if (!document.hidden && !correctionDialog.querySelector("textarea:focus")) refreshCorrections();
    }
    if (!fromPortal) poll();
    window.addEventListener("online", poll);
    document.addEventListener("visibilitychange", poll);
    setInterval(poll, 60000);
  }

  function hasEffectiveTag(q, tag) {
    if (tag === "outOfScope" && communityExcluded.has(q.id)) return true;
    const rec = memory.records[q.id];
    if (rec && rec[tag]) return true;
    const map = memory.prefs && memory.prefs.chapterTags;
    const t = map && typeof map === "object" ? map[String(q.chapter)] : null;
    return !!(t && t[tag]);
  }
  function isExcluded(q) {
    if (communityExcluded.has(q.id)) return true;
    const rec = memory.records[q.id];
    if (rec && (rec.outOfScope || rec.poop)) return true;
    const map = memory.prefs && memory.prefs.chapterTags;
    const t = map && typeof map === "object" ? map[String(q.chapter)] : null;
    return !!(t && (t.outOfScope || t.poop));
  }
  function chapterTagLabel(chNum) {
    const t = getChapterTag(chNum);
    if (t.outOfScope && t.poop) return "超纲·💩";
    if (t.outOfScope) return "超纲";
    if (t.poop) return "💩";
    return "";
  }
  function toggleQuestionTag(q, tag) {
    if (!q) return;
    const rec = ensureRec(q.id);
    rec[tag] = !rec[tag];
    touchRec(rec, q.id);
    invalidateStatsCache(q.chapter);
    saveMemory(false, { sync: "scheduled" });
    const name = tag === "outOfScope" ? "超纲" : "💩";
    if (rec[tag]) {
      showToast(`已标为${name}（刷题与组卷将跳过，可在「超纲 / 💩」单独查看）`);
    } else if (getChapterTag(q.chapter)[tag]) {
      showToast(`已取消单题${name}标记（整章仍标为${name}）`);
    } else {
      showToast(`已取消${name}标记`);
    }
    rebuildListAndRender(false);
  }
  function toggleChapterTag(chNum, tag) {
    if (!memory.prefs.chapterTags || typeof memory.prefs.chapterTags !== "object") {
      memory.prefs.chapterTags = {};
    }
    const key = String(chNum);
    const cur = getChapterTag(chNum);
    const next = { outOfScope: cur.outOfScope, poop: cur.poop };
    next[tag] = !next[tag];
    if (next.outOfScope || next.poop) memory.prefs.chapterTags[key] = next;
    else delete memory.prefs.chapterTags[key];
    touchPrefs("course");
    invalidateStatsCache(chNum);
    saveMemory(false, { sync: "scheduled" });
    const name = tag === "outOfScope" ? "超纲" : "💩";
    showToast(next[tag] ? `已将整章标为${name}（刷题与组卷自动跳过）` : `已取消整章${name}标记`);
    if (state.view === "home") render();
    else rebuildListAndRender(true);
  }

  // Per-chapter subtopic helpers (include / exclude filtering)
  function getChapterSubtopics(chNum) {
    const ch = typeof CHAPTER_MAP !== "undefined" ? CHAPTER_MAP.get(chNum) : null;
    if (ch && Array.isArray(ch.subtopics) && ch.subtopics.length) {
      return ch.subtopics.filter(s => typeof s === "string" && s.trim());
    }
    const qs = typeof CHAPTER_QUESTIONS !== "undefined" ? (CHAPTER_QUESTIONS.get(chNum) || []) : [];
    const seen = [];
    const set = new Set();
    for (let i = 0; i < qs.length; i++) {
      const st = typeof qs[i].subtopic === "string" ? qs[i].subtopic.trim() : "";
      if (st && !set.has(st)) {
        set.add(st);
        seen.push(st);
      }
    }
    return seen;
  }

  function getChapterSubtopicFilter(chNum) {
    const map = memory.prefs && memory.prefs.chapterSubtopics;
    const raw = map && typeof map === "object" ? map[String(chNum)] : null;
    if (!raw || typeof raw !== "object") {
      return { mode: "include", include: [], exclude: [] };
    }
    const mode = raw.mode === "exclude" ? "exclude" : "include";
    const available = getChapterSubtopics(chNum);
    const validSet = available.length ? new Set(available) : null;
    const filterValid = arr => Array.isArray(arr)
      ? [...new Set(arr.filter(s => typeof s === "string" && s.trim() && (!validSet || validSet.has(s.trim()))).map(s => s.trim()))]
      : [];
    const include = filterValid(raw.include);
    const includeSet = new Set(include);
    const exclude = filterValid(raw.exclude).filter(s => !includeSet.has(s));
    return { mode, include, exclude };
  }

  function hasActiveSubtopicFilter(filter) {
    return Boolean(filter && ((Array.isArray(filter.include) && filter.include.length > 0) || (Array.isArray(filter.exclude) && filter.exclude.length > 0)));
  }

  function matchesSubtopicFilter(q, filter) {
    if (!filter || (!filter.include?.length && !filter.exclude?.length)) return true;
    const st = typeof q?.subtopic === "string" ? q.subtopic.trim() : "";
    if (filter.include && filter.include.length > 0 && !filter.include.includes(st)) return false;
    if (filter.exclude && filter.exclude.length > 0 && filter.exclude.includes(st)) return false;
    return true;
  }

  function saveChapterSubtopicEntry(chNum, entry) {
    if (!memory.prefs) memory.prefs = {};
    if (!memory.prefs.chapterSubtopics || typeof memory.prefs.chapterSubtopics !== "object" || Array.isArray(memory.prefs.chapterSubtopics)) {
      memory.prefs.chapterSubtopics = {};
    }
    const key = String(chNum);
    const mode = entry.mode === "exclude" ? "exclude" : "include";
    const include = Array.isArray(entry.include) ? [...new Set(entry.include)] : [];
    const includeSet = new Set(include);
    const exclude = Array.isArray(entry.exclude) ? [...new Set(entry.exclude)].filter(s => !includeSet.has(s)) : [];
    if (!include.length && !exclude.length && mode === "include") {
      delete memory.prefs.chapterSubtopics[key];
    } else {
      memory.prefs.chapterSubtopics[key] = { mode, include, exclude };
    }
    if (typeof touchPrefs === "function") {
      touchPrefs("course");
    } else {
      const now = Date.now();
      memory.coursePrefsUpdatedAt = now;
      memory.prefsUpdatedAt = Math.max(Number(memory.prefsUpdatedAt) || 0, now);
    }
    saveMemory(false, { sync: "scheduled" });
  }

  function setChapterSubtopicMode(chNum, mode, { rerender = true } = {}) {
    if (!(chNum > 0)) return;
    const nextMode = mode === "exclude" ? "exclude" : "include";
    const cur = getChapterSubtopicFilter(chNum);
    if (cur.mode === nextMode) return;
    saveChapterSubtopicEntry(chNum, { mode: nextMode, include: cur.include, exclude: cur.exclude });
    if (rerender) {
      if (state.view === "examSetup") renderExamSetup();
      else renderSubtopicFilterBar();
    }
  }

  function toggleChapterSubtopic(chNum, subtopic, explicitAction, { rerender = true } = {}) {
    if (!(chNum > 0) || typeof subtopic !== "string" || !subtopic.trim()) return;
    const tag = subtopic.trim();
    const cur = getChapterSubtopicFilter(chNum);
    const action = explicitAction === "include" || explicitAction === "exclude" ? explicitAction : cur.mode;
    const include = cur.include.slice();
    const exclude = cur.exclude.slice();
    if (action === "exclude") {
      const exIdx = exclude.indexOf(tag);
      if (exIdx >= 0) {
        exclude.splice(exIdx, 1);
      } else {
        exclude.push(tag);
        const inIdx = include.indexOf(tag);
        if (inIdx >= 0) include.splice(inIdx, 1);
      }
    } else {
      const inIdx = include.indexOf(tag);
      if (inIdx >= 0) {
        include.splice(inIdx, 1);
      } else {
        include.push(tag);
        const exIdx = exclude.indexOf(tag);
        if (exIdx >= 0) exclude.splice(exIdx, 1);
      }
    }
    saveChapterSubtopicEntry(chNum, { mode: cur.mode, include, exclude });
    if (rerender) {
      if (state.view === "examSetup") renderExamSetup();
      else rebuildListAndRender(true);
    }
  }

  function clearChapterSubtopicFilter(chNum, { rerender = true } = {}) {
    if (!(chNum > 0)) return;
    const cur = getChapterSubtopicFilter(chNum);
    if (!hasActiveSubtopicFilter(cur)) return;
    saveChapterSubtopicEntry(chNum, { mode: cur.mode, include: [], exclude: [] });
    if (rerender) {
      if (state.view === "examSetup") renderExamSetup();
      else rebuildListAndRender(true);
    }
  }

  const QUEUE_SUBTOPIC_MODES = new Set(["review", "wrong", "bookmark", "notes"]);
  function isQueueSubtopicMode(mode) {
    return QUEUE_SUBTOPIC_MODES.has(mode);
  }

  function drillChapterSubtopic(chNum, subtopic) {
    const ch = Number(chNum);
    const st = typeof subtopic === "string" ? subtopic.trim() : "";
    if (!(ch > 0) || !st) return;
    if (typeof loader !== "undefined" && loader && !loader.isChapterLoaded(ch)) {
      showToast("正在载入章节题目…");
      loader.ensureChapter(ch).then(() => drillChapterSubtopic(ch, st), reportQuestionLoadFailure);
      return;
    }
    saveChapterSubtopicEntry(ch, { mode: "include", include: [st], exclude: [] });
    if (state.sharedSet) state.sharedSet.active = false;
    state.examReplayMode = false;
    state.mode = "practice";
    state.chapter = ch;
    state.typeFilter = "all";
    state.statusFilter = "all";
    state.tagFilter = "";
    state.searchQuery = "";
    state.queueSubtopicFilter.clear();
    state.view = "quiz";
    if (typeof syncFilterUI === "function") syncFilterUI();
    closeMobileDrawers();
    rebuildListAndRender(true);
  }

  function isMastered(rec) {
    return rec.status === "correct" || rec.status === "mastered";
  }
  function isBad(rec) {
    return rec.status === "wrong" || rec.status === "unmastered";
  }
  function isFuzzy(rec) {
    return rec.status === "fuzzy";
  }
  function isDone(rec) {
    return rec.status !== "unseen";
  }
  function isActiveWrong(rec) {
    return (isBad(rec) || isFuzzy(rec)) && !rec.wrongResolved;
  }
  function isDueForReview(rec, now) {
    if (rec.status === "unseen") return false;
    return rec.nextReviewAt > 0 && rec.nextReviewAt <= now;
  }

  function parseExamDateMs(examDate) {
    const clean = normalizeExamDate(examDate);
    if (!clean) return null;
    const [y, m, d] = clean.split("-").map(Number);
    return new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
  }

  function getDaysUntilExam(examDate, now = Date.now()) {
    const examMs = parseExamDateMs(examDate);
    if (examMs === null) return null;
    const todayStart = new Date(now);
    todayStart.setHours(0, 0, 0, 0);
    return Math.round((examMs - todayStart.getTime()) / DAY_MS);
  }

  function formatExamCountdown(examDate, now = Date.now()) {
    const days = getDaysUntilExam(examDate, now);
    if (days === null) return "";
    if (days > 0) return `距考试 ${days} 天`;
    if (days === 0) return "今日考试";
    return `考期已过 ${Math.abs(days)} 天`;
  }

  function scheduleNextReview(rec, outcome, opts = null) {
    const now = opts && Number.isFinite(opts.now) ? opts.now : Date.now();
    rec.lastReviewedAt = now;
    if (outcome === "wrong" || outcome === "unmastered") {
      rec.correctStreak = 0;
      rec.intervalDays = 0;
      rec.nextReviewAt = now; // immediate review
      rec.wrongResolved = false;
      rec.examCompressed = false;
      return;
    }
    if (outcome === "fuzzy") {
      rec.correctStreak = 0;
      rec.intervalDays = 1;
      rec.nextReviewAt = now + DAY_MS;
      rec.wrongResolved = false;
      rec.examCompressed = false;
      return;
    }
    rec.correctStreak = (rec.correctStreak || 0) + 1;
    const preset = (opts && VALID_SRS_PRESETS.has(opts.srsPreset))
      ? opts.srsPreset
      : (memory.prefs && VALID_SRS_PRESETS.has(memory.prefs.srsPreset) ? memory.prefs.srsPreset : "standard");
    const examDate = opts && opts.examDate !== undefined
      ? opts.examDate
      : (memory.prefs ? memory.prefs.examDate : "");
    const baseIntervals = preset === "cram" ? [1, 3, 5, 10] : [3, 7, 14, 30];
    const streakIdx = Math.min(Math.max(0, rec.correctStreak - 1), baseIntervals.length - 1);
    const baseDays = baseIntervals[streakIdx];
    let days = baseDays;
    let compressed = false;

    const daysUntilExam = getDaysUntilExam(examDate, now);
    if (daysUntilExam !== null && daysUntilExam >= 1) {
      const maxBeforeExam = Math.max(1, daysUntilExam - 1);
      if (preset === "examDate") {
        const ratios = [0.3, 0.55, 0.8, 1.0];
        const scaled = Math.max(1, Math.round(maxBeforeExam * ratios[streakIdx]));
        days = Math.min(baseDays, maxBeforeExam, scaled);
      } else {
        days = Math.min(baseDays, maxBeforeExam);
      }
      days = Math.max(1, days);
      compressed = days < baseDays;
    }

    rec.intervalDays = days;
    rec.nextReviewAt = now + days * DAY_MS;
    rec.examCompressed = compressed;
  }

  function formatRelativeReview(rec) {
    if (!rec.nextReviewAt) return "";
    const now = Date.now();
    const diff = rec.nextReviewAt - now;
    if (diff <= 0) return "已纳入今日待复习队列（建议立即巩固）";
    const days = Math.ceil(diff / DAY_MS);
    const daysUntilExam = getDaysUntilExam(memory.prefs && memory.prefs.examDate, now);
    if (rec.examCompressed && daysUntilExam !== null && daysUntilExam >= 1) {
      return `已按考期压缩间隔：${days} 天后复习（考前完成）`;
    }
    if (daysUntilExam !== null && daysUntilExam >= 1 && days <= daysUntilExam) {
      return `已按考期安排：约 ${days} 天后复习（考前完成 · 连续掌握 ${rec.correctStreak || 0} 次）`;
    }
    return `已加入间隔复习计划：约 ${days} 天后提醒复习（当前连续掌握 ${rec.correctStreak || 0} 次）`;
  }

  // Application runtime state
  const state = {
    view: "quiz", // "home" | "quiz" | "examSetup" | "examResult" | "materials" | "loading"
    mode: memory.lastSession.mode || "practice", // practice | study | review | wrong | bookmark | exam
    chapter: memory.lastSession.chapter ?? 1, // 0 = all chapters
    typeFilter: memory.lastSession.typeFilter || "all", // all | mcq | A1 | A2 | B1 | X | term | short | essay
    statusFilter: memory.lastSession.statusFilter || "all", // all | unseen | wrong | fuzzy | mastered | due
    tagFilter: "",
    excludedFilter: "all", // all | outOfScope | poop
    searchQuery: "",
    queueSubtopicFilter: new Set(), // ephemeral session-only subtopic filter for cross-chapter queues
    homeWeakView: null, // null (auto) | "subtopics" | "chapters"
    expandedHomeChapters: new Set(), // chapter numbers expanded under 全书章节进度
    sharedSet: null, // { title, ids, missingCount, active }
    tagPopoverOpen: false,
    tagSuggestionIndex: -1,
    mobileFiltersOpen: false,
    desktopToolbarTier: "expanded",
    list: [],
    uncappedTotal: 0,
    randomOrderMap: new Map(),
    index: 0,
    revealed: false,
    multiDrafts: {},
    sessionAnswers: {}, // for practice/review/wrong instant answers during current view
    shuffleSeed: ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 1,
    b1CompareOpen: false,
    b1LastGroupKey: "",
    b1PeekQuestion: null,
    noteOpen: null,
    exportDrawer: {
      open: false,
      scope: "notes",
      format: "anki",
      scientificMode: "html",
      showRawPreview: false,
      loading: false,
      printPreset: "exam-paper",
      includeAnswerGrid: true,
      includeAnswerKey: true,
      includeExplanations: true,
      includeNotes: true,
      includeBilingual: false,
      twoColumn: false,
      customQuestions: null,
      customScopeLabel: "",
    },
    tagManager: {
      open: false,
      activeAction: null,
    },
    // Exam state
    exam: {
      active: false,
      submitted: false,
      questions: [],
      answers: {},
      selfGrades: {},
      selfGradeBaseline: new Map(),
      startTime: 0,
      elapsedSec: 0,
      timerHandle: null,
      sourceMode: "preset", // "preset" | "chapters"
      scope: "all",
      scopeLabel: "",
      size: 50,
      customSize: "",
      chapters: new Set(),
      multiSubtopics: new Set(), // ephemeral "chapter::subtopic" keys when >= 2 custom chapters are selected
      types: null, // null = initialize to objective (auto-graded) types on first setup
      activeTypes: null, // selected type keys captured when the exam starts
      answerMode: "afterSubmit", // "afterSubmit" | "perQuestion", captured when the exam starts
      revealedIds: new Set(), // per-question instant-check reveal state during an active exam
    },
    examReviewFilter: "all", // all | wrong | blank | fuzzy | pending
    examReplayMode: false,
    lastExamSummary: null,
    showAllExamHistory: false,
  };

  // DOM helpers
  const $ = id => document.getElementById(id);

  function getActiveQuestion() {
    return state.b1PeekQuestion || state.list[state.index] || null;
  }

  // Live-region tracking state
  let lastAnnouncedSyncStatus = null;
  let lastExamPoolText = null;
  let noteAnnounceTimer = null;
  let lastNoteAnnouncedAt = 0;

  // Toast
  let toastTimer = null;
  function reportQuestionLoadFailure() {
    showToast("部分章节加载失败，请检查网络后重试");
  }

  function reportExportLoadFailure() {
    if (state.exportDrawer.open && state.exportDrawer.loading) closeStudyExportDrawer();
    reportQuestionLoadFailure();
  }

  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    window.LiveAnnouncer?.announce(msg, "polite");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2200);
  }

  let autoNextTimer = null;
  function cancelAutoNext() {
    if (autoNextTimer !== null) {
      clearTimeout(autoNextTimer);
      autoNextTimer = null;
    }
  }
  function autoNextEnabledForCurrentMode() {
    if (state.mode === "exam") {
      return isExamInstantCheck() && !!memory.prefs.examAutoNextOnCorrect;
    }
    return !!memory.prefs.autoNext;
  }
  function scheduleAutoNext(expectedQid, delayMs) {
    cancelAutoNext();
    if (!autoNextEnabledForCurrentMode()) return;
    if (state.mode === "study" || state.view !== "quiz") return;
    if (aiTutor && aiTutor.isOpen()) return;
    if (state.index >= state.list.length - 1) {
      showToast("已是最后一题");
      return;
    }
    autoNextTimer = setTimeout(() => {
      autoNextTimer = null;
      if (!autoNextEnabledForCurrentMode() || state.view !== "quiz") return;
      if (state.mode === "study") return;
      if (aiTutor && aiTutor.isOpen()) return;
      const cur = state.list[state.index];
      if (!cur || cur.id !== expectedQid) return;
      if (state.index < state.list.length - 1) {
        state.index++;
        state.revealed = false;
        state.noteOpen = null;
        renderQuizView();
        renderRightSheet(state.list, { onlyCurrent: true });
        $("mainStage").scrollTop = 0;
      }
    }, delayMs);
  }
  function isKeyboardShortcutsEnabled() {
    return !(memory.prefs && memory.prefs.keyboardShortcuts === false);
  }
  function syncAutoNextUI() {
    const on = !!memory.prefs.autoNext;
    const btn = $("btnAutoNext");
    if (btn) {
      btn.setAttribute("aria-checked", String(on));
    }
    const delayMs = getAutoNextDelayMs();
    const delaySec = (delayMs / 1000).toFixed(1);
    const delayRow = $("autoNextDelayRow");
    if (delayRow) {
      delayRow.classList.toggle("is-muted", !on);
    }
    const slider = $("autoNextDelayRange");
    if (slider) {
      slider.value = delaySec;
      slider.setAttribute("aria-valuenow", delaySec);
      slider.setAttribute("aria-valuetext", `${delaySec} 秒`);
      const pct = ((delayMs - AUTO_NEXT_DELAY_MIN_MS) / (AUTO_NEXT_DELAY_MAX_MS - AUTO_NEXT_DELAY_MIN_MS)) * 100;
      if (slider.style && typeof slider.style.setProperty === "function") {
        slider.style.setProperty("--slider-pct", `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`);
      }
    }
    const valueEl = $("autoNextDelayValue");
    if (valueEl) {
      valueEl.textContent = formatAutoNextDelaySec(delayMs);
    }
    if (typeof syncDesktopToolbarUI === "function") syncDesktopToolbarUI();
  }

  function syncFontSizeUI() {
    const size = memory.prefs.fontSize || "md";
    const group = $("fontSizeGroup");
    if (!group) return;
    group.querySelectorAll("[data-font-size]").forEach(btn => {
      const active = btn.dataset.fontSize === size;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-checked", String(active));
      btn.setAttribute("tabindex", active ? "0" : "-1");
    });
  }

  // Deterministic PRNG & B1-safe shuffle / option remapping helpers
  const DISPLAY_OPTION_LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];
  const POSITION_DEPENDENT_OPTION_RE = /(?:以上(?:全?都是|都不是|皆是|均是|均不是|均可|均不可|全对|全错|均不对|均不正确|均正确|均无|均非|均对|均错|各项|选项)|与以上无关|all of the above|none of the above|both\s+[A-H]\s+and\s+[A-H])/i;
  const POSITION_LETTER_PAIR_RE = /^[A-H]\s*[和与及]\s*[A-H]$/;

  function hashString32(str) {
    let h = 2166136261 >>> 0;
    const s = String(str || "");
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function createSeededRng(seed) {
    let a = (Number(seed) >>> 0) || 1;
    return function nextRandom() {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function rotateShuffleSeed() {
    let next = ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 1;
    if (next === state.shuffleSeed) next = ((next + 0x9e3779b9) >>> 0) || 1;
    state.shuffleSeed = next;
    return next;
  }

  function getB1GroupKey(q) {
    if (!q || q.subType !== "B1") return "";
    if (q.groupId) return `b1:${q.groupId}`;
    if (q.groupPrompt) return `b1:${q.chapter}::${q.groupPrompt}`;
    return "";
  }

  function groupQuestionUnits(list) {
    const units = [];
    const groupUnitMap = new Map();
    for (let i = 0; i < list.length; i++) {
      const q = list[i];
      const gk = getB1GroupKey(q);
      if (gk) {
        let unit = groupUnitMap.get(gk);
        if (!unit) {
          unit = [];
          groupUnitMap.set(gk, unit);
          units.push(unit);
        }
        unit.push(q);
      } else {
        units.push([q]);
      }
    }
    return units;
  }

  function shuffleQuestionUnits(list, seed) {
    if (!Array.isArray(list) || list.length <= 1) return Array.isArray(list) ? list.slice() : [];
    const units = groupQuestionUnits(list);
    const rng = seed !== undefined ? createSeededRng(seed) : Math.random;
    for (let i = units.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [units[i], units[j]] = [units[j], units[i]];
    }
    const out = [];
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      for (let k = 0; k < u.length; k++) out.push(u[k]);
    }
    return out;
  }

  function extractOptionPlainText(value) {
    if (value == null) return "";
    const raw = String(value);
    if (!raw.includes("<")) return raw.trim();
    const tpl = document.createElement("template");
    tpl.innerHTML = raw;
    return (tpl.content.textContent || "").trim();
  }

  function shouldLockOptionOrder(q) {
    if (!q || q.type !== "mcq" || !q.options || typeof q.options !== "object") return true;
    if (q.subType === "判断题") return true;
    const keys = Object.keys(q.options);
    if (keys.length < 2) return true;
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const zh = extractOptionPlainText(q.options[k]);
      const en = q.optionsEn ? extractOptionPlainText(q.optionsEn[k]) : "";
      if (zh && (POSITION_DEPENDENT_OPTION_RE.test(zh) || POSITION_LETTER_PAIR_RE.test(zh))) return true;
      if (en && (POSITION_DEPENDENT_OPTION_RE.test(en) || POSITION_LETTER_PAIR_RE.test(en))) return true;
    }
    return false;
  }

  function getDisplayOptionOrder(q, seed = state.shuffleSeed) {
    const canonicalKeys = Object.keys((q && q.options) || {}).sort();
    if (!memory.prefs.shuffleOptions || shouldLockOptionOrder(q)) {
      return canonicalKeys;
    }
    const ordered = canonicalKeys.slice();
    const salt = getB1GroupKey(q) || String(q.id);
    const optSeed = (hashString32(`${seed}::${salt}`) ^ 0x5bd1e995) >>> 0 || 1;
    const rng = createSeededRng(optSeed);
    for (let i = ordered.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
    }
    return ordered;
  }

  function getDisplayOptionMap(q, seed = state.shuffleSeed) {
    const orderedCanonical = getDisplayOptionOrder(q, seed);
    const displayToCanonical = Object.create(null);
    const canonicalToDisplay = Object.create(null);
    const entries = orderedCanonical.map((canonicalKey, idx) => {
      const displayKey = DISPLAY_OPTION_LETTERS[idx] || canonicalKey;
      displayToCanonical[displayKey] = canonicalKey;
      canonicalToDisplay[canonicalKey] = displayKey;
      return { displayKey, canonicalKey };
    });
    return {
      shuffled: Boolean(memory.prefs.shuffleOptions && !shouldLockOptionOrder(q)),
      entries,
      displayToCanonical,
      canonicalToDisplay,
      orderSignature: orderedCanonical.join(","),
    };
  }

  function formatAnswerForDisplay(q, canonicalStr, optMap) {
    const raw = String(canonicalStr || "");
    if (!raw || !q || q.type !== "mcq") return raw;
    const map = optMap || getDisplayOptionMap(q);
    return [...raw]
      .map(ch => map.canonicalToDisplay[ch] || ch)
      .sort()
      .join("");
  }

  function syncShuffleUI() {
    const qOn = !!memory.prefs.shuffleQuestions;
    const optOn = !!memory.prefs.shuffleOptions;
    const qBtn = $("btnShuffleQuestions");
    if (qBtn) {
      qBtn.setAttribute("aria-checked", String(qOn));
    }
    const optBtn = $("btnShuffleOptions");
    if (optBtn) {
      optBtn.setAttribute("aria-checked", String(optOn));
    }
    const examOptBtn = $("btnExamShuffleOptions");
    if (examOptBtn) {
      examOptBtn.setAttribute("aria-checked", String(optOn));
    }
    const reshuffleBtn = $("btnReshuffle");
    if (reshuffleBtn) {
      const showReshuffle = (qOn && state.mode !== "study") || optOn;
      reshuffleBtn.classList.toggle("hidden", !showReshuffle);
    }
    if (typeof syncDesktopToolbarUI === "function") syncDesktopToolbarUI();
  }

  function syncKeyboardShortcutsUI() {
    const on = isKeyboardShortcutsEnabled();
    const btn = $("btnKeyboardShortcuts");
    if (btn) {
      if (btn.getAttribute("role") === "switch") {
        btn.setAttribute("aria-checked", String(on));
      } else {
        btn.setAttribute("aria-pressed", String(on));
      }
    }
  }

  // Apply theme & font size
  function applyPrefs(options = {}) {
    syncAutoNextUI();
    syncShuffleUI();
    syncKeyboardShortcutsUI();
    syncFontSizeUI();
    const theme = memory.prefs.theme || "system";
    const syncGlobal = Boolean(options && options.syncGlobal);
    if (window.MedicalQuizTheme) {
      if (syncGlobal) {
        const globalState = typeof window.MedicalQuizTheme.getPrefsState === "function"
          ? window.MedicalQuizTheme.getPrefsState()
          : null;
        const currentGlobalTs = Number(globalState && globalState.updatedAt) || 0;
        const memGlobalTs = Number(memory.globalPrefsUpdatedAt) || 0;
        if (memGlobalTs > currentGlobalTs) {
          window.MedicalQuizTheme.setTheme(theme, { persist: true, silent: false, source: "prefs" });
          if (typeof window.MedicalQuizTheme.setPrefs === "function") {
            window.MedicalQuizTheme.setPrefs({
              autoNext: !!memory.prefs.autoNext,
              autoNextDelayMs: getAutoNextDelayMs(),
              shuffleQuestions: !!memory.prefs.shuffleQuestions,
              shuffleOptions: !!memory.prefs.shuffleOptions,
              keyboardShortcuts: isKeyboardShortcutsEnabled(),
              fontSize: memory.prefs.fontSize || "md",
            }, {
              persist: true,
              propagateCourses: true,
              silent: false,
              source: "prefs",
              updatedAt: memGlobalTs,
            });
          }
        }
      }
    } else {
      const resolved = theme === "system"
        ? (typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
        : theme;
      document.documentElement.setAttribute("data-theme", resolved);
    }
    document.documentElement.setAttribute("data-font", memory.prefs.fontSize || "md");
    const ws = document.querySelector(".workspace");
    if (window.innerWidth > 820) {
      ws.classList.toggle("left-collapsed", !!memory.prefs.leftCollapsed);
      ws.classList.toggle("right-collapsed", !!memory.prefs.rightCollapsed);
    }
    syncViewChrome();
  }

  // Compute global counts
  function computeGlobalStats() {
    const now = Date.now();
    let activeTotal = 0, done = 0, good = 0, bad = 0, fuzzy = 0, wrongBook = 0, bookmarks = 0, due = 0, notes = 0;
    let excluded = 0, outOfScope = 0, poop = 0;
    let nextDueAt = Infinity;
    QUESTIONS.forEach(q => {
      const oos = hasEffectiveTag(q, "outOfScope");
      const pp = hasEffectiveTag(q, "poop");
      if (oos) outOfScope++;
      if (pp) poop++;
      if (oos || pp) {
        excluded++;
        return;
      }
      activeTotal++;
      const r = getRec(q.id);
      if (isDone(r)) done++;
      if (isMastered(r)) good++;
      if (isBad(r)) bad++;
      if (isFuzzy(r)) fuzzy++;
      if (isActiveWrong(r)) wrongBook++;
      if (r.bookmarked) bookmarks++;
      if (isDueForReview(r, now)) {
        due++;
      } else if (r.status !== "unseen" && r.nextReviewAt > now && r.nextReviewAt < nextDueAt) {
        nextDueAt = r.nextReviewAt;
      }
      if (r.note && r.note.trim()) notes++;
    });
    const stats = { total: activeTotal, rawTotal: QUESTIONS.length, done, good, bad, fuzzy, wrongBook, bookmarks, due, notes, excluded, outOfScope, poop };
    cachedGlobalStats = { ...stats };
    if (typeof recordGlobalStatsTiming === "function") recordGlobalStatsTiming(now, nextDueAt);
    return stats;
  }

  function computeChapterStats(chNum) {
    const list = CHAPTER_QUESTIONS.get(chNum) || [];
    if (!list.length && loader && !loader.isChapterLoaded(chNum)) {
      const metaCh = CHAPTER_MAP.get(chNum);
      const stats = { total: metaCh && metaCh.counts ? metaCh.counts.total : 0, done: 0, good: 0, bad: 0, excluded: 0 };
      cachedChapterStats.set(chNum, { ...stats });
      return stats;
    }
    let total = 0, done = 0, good = 0, bad = 0, excluded = 0;
    for (let i = 0; i < list.length; i++) {
      const q = list[i];
      if (isExcluded(q)) {
        excluded++;
        continue;
      }
      total++;
      const r = getRec(q.id);
      if (isDone(r)) done++;
      if (isMastered(r)) good++;
      if (isBad(r)) bad++;
    }
    const stats = { total, done, good, bad, excluded };
    cachedChapterStats.set(chNum, { ...stats });
    return stats;
  }

  function captureQuestionStatsFlags(q, now = Date.now()) {
    const excluded = isExcluded(q);
    const r = getRec(q.id);
    return {
      excluded,
      done: isDone(r),
      good: isMastered(r),
      bad: isBad(r),
      fuzzy: isFuzzy(r),
      activeWrong: isActiveWrong(r),
      due: isDueForReview(r, now),
      nextReviewAt: r.nextReviewAt || 0,
    };
  }

  function computeWeakChapters(limit = 5) {
    const maxItems = Math.max(1, Number(limit) || 5);
    const shortTitleFn = course.chapterShortTitle || (c => c.title);
    const ranked = [];
    for (let i = 0; i < CHAPTERS.length; i++) {
      const c = CHAPTERS[i];
      if (isChapterExcluded(c.chapter)) continue;
      const cs = computeChapterStats(c.chapter);
      if (cs.total <= 0 || cs.done <= 0) continue;
      const acc = Math.round((cs.good / cs.done) * 100);
      ranked.push({
        chapter: c.chapter,
        title: c.title,
        shortTitle: shortTitleFn(c),
        total: cs.total,
        done: cs.done,
        good: cs.good,
        bad: cs.done - cs.good,
        acc,
      });
    }
    ranked.sort((a, b) => (a.acc - b.acc) || (b.bad - a.bad) || (a.chapter - b.chapter));
    return ranked.slice(0, maxItems);
  }

  function computeWeakSubtopics(limit = 5) {
    const maxItems = Math.max(1, Number(limit) || 5);
    const shortTitleFn = course.chapterShortTitle || (c => c.title);
    const buckets = new Map();
    for (let i = 0; i < QUESTIONS.length; i++) {
      const q = QUESTIONS[i];
      if (isExcluded(q)) continue;
      const st = typeof q.subtopic === "string" ? q.subtopic.trim() : "";
      if (!st) continue;
      const key = `${q.chapter}::${st}`;
      let b = buckets.get(key);
      if (!b) {
        b = { chapter: q.chapter, subtopic: st, total: 0, done: 0, good: 0, bad: 0 };
        buckets.set(key, b);
      }
      b.total++;
      const r = memory.records[q.id];
      if (r) {
        if (isDone(r)) b.done++;
        if (isMastered(r)) b.good++;
        if (isBad(r)) b.bad++;
      }
    }
    const ranked = [];
    buckets.forEach(b => {
      if (b.total <= 0 || b.done <= 0) return;
      const c = CHAPTER_MAP.get(b.chapter);
      const acc = Math.round((b.good / b.done) * 100);
      ranked.push({
        key: `${b.chapter}::${b.subtopic}`,
        chapter: b.chapter,
        chapterTitle: c ? c.title : `第 ${b.chapter} 章`,
        chapterShortTitle: c ? shortTitleFn(c) : `第 ${b.chapter} 章`,
        subtopic: b.subtopic,
        total: b.total,
        done: b.done,
        good: b.good,
        bad: b.done - b.good,
        acc,
      });
    });
    ranked.sort((a, b) => (a.acc - b.acc) || (b.bad - a.bad) || (a.chapter - b.chapter) || a.subtopic.localeCompare(b.subtopic));
    return ranked.slice(0, maxItems);
  }

  // Single-pass dashboard snapshot aggregator for home overview and sidebar
  function computeDashboardSnapshot(forecastDays = 7, weakLimit = 5) {
    const now = Date.now();
    const forecastCount = Math.max(1, Number(forecastDays) || 7);
    const todayStart = new Date(now);
    todayStart.setHours(0, 0, 0, 0);
    const startMs = todayStart.getTime();
    const todayEnd = startMs + DAY_MS;

    const forecastBuckets = Array.from({ length: forecastCount }, (_, i) => ({
      offset: i,
      label: i === 0 ? "今天" : i === 1 ? "明天" : `第${i + 1}天`,
      count: 0,
    }));

    const rawChapterTags = memory.prefs && memory.prefs.chapterTags && typeof memory.prefs.chapterTags === "object"
      ? memory.prefs.chapterTags
      : null;
    const chapterTags = new Map();
    const chapters = new Map();
    const subtopicStats = new Map();

    for (let i = 0; i < CHAPTERS.length; i++) {
      const chNum = CHAPTERS[i].chapter;
      const rawTag = rawChapterTags ? rawChapterTags[String(chNum)] : null;
      chapterTags.set(chNum, {
        outOfScope: !!(rawTag && rawTag.outOfScope),
        poop: !!(rawTag && rawTag.poop),
      });
      const list = CHAPTER_QUESTIONS.get(chNum);
      if ((!list || !list.length) && loader && !loader.isChapterLoaded(chNum)) {
        const metaCh = CHAPTER_MAP.get(chNum);
        chapters.set(chNum, {
          total: metaCh && metaCh.counts ? metaCh.counts.total : 0,
          done: 0,
          good: 0,
          bad: 0,
          excluded: 0,
        });
      } else {
        chapters.set(chNum, { total: 0, done: 0, good: 0, bad: 0, excluded: 0 });
      }
    }

    const filterEntries = Object.entries(course.filters || {});
    const nonMcqStats = [];
    const nonMcqKeys = new Set();
    let mcqStat = null;
    let mcqIndex = -1;
    for (let i = 0; i < filterEntries.length; i++) {
      const [key, label] = filterEntries[i];
      const bucket = {
        key,
        label: key === label && /^[AB]\d$/.test(key) ? `${label} 型题` : label,
        total: 0,
        done: 0,
        good: 0,
        bad: 0,
        fuzzy: 0,
        acc: null,
        _origIdx: i,
      };
      if (key === "mcq") {
        mcqStat = bucket;
        mcqIndex = i;
      } else {
        nonMcqStats.push(bucket);
        nonMcqKeys.add(key);
      }
    }

    let hasGranularMcq = false;
    let activeTotal = 0, done = 0, good = 0, bad = 0, fuzzy = 0, wrongBook = 0, bookmarks = 0, due = 0, notes = 0;
    let excluded = 0, outOfScope = 0, poop = 0;
    let nextDueAt = Infinity;
    const records = memory.records;

    for (let i = 0; i < QUESTIONS.length; i++) {
      const q = QUESTIONS[i];
      if (!hasGranularMcq && q.type === "mcq" && nonMcqKeys.has(q.subType)) {
        hasGranularMcq = true;
      }

      const chNum = q.chapter;
      let chTag = chapterTags.get(chNum);
      if (!chTag) {
        const rawTag = rawChapterTags ? rawChapterTags[String(chNum)] : null;
        chTag = {
          outOfScope: !!(rawTag && rawTag.outOfScope),
          poop: !!(rawTag && rawTag.poop),
        };
        chapterTags.set(chNum, chTag);
      }

      let chStats = chapters.get(chNum);
      if (!chStats) {
        chStats = { total: 0, done: 0, good: 0, bad: 0, excluded: 0 };
        chapters.set(chNum, chStats);
      }

      const r = records[q.id];
      const oos = communityExcluded.has(q.id) || !!(r && r.outOfScope) || chTag.outOfScope;
      const pp = !!(r && r.poop) || chTag.poop;
      if (oos) outOfScope++;
      if (pp) poop++;
      if (oos || pp) {
        excluded++;
        chStats.excluded++;
        continue;
      }

      activeTotal++;
      chStats.total++;

      const stName = typeof q.subtopic === "string" ? q.subtopic.trim() : "";
      let stBucket = null;
      if (stName) {
        const stKey = `${chNum}::${stName}`;
        stBucket = subtopicStats.get(stKey);
        if (!stBucket) {
          stBucket = { chapter: chNum, subtopic: stName, total: 0, done: 0, good: 0, bad: 0, acc: null };
          subtopicStats.set(stKey, stBucket);
        }
        stBucket.total++;
      }

      let matchedNonMcq = null;
      let matchedOrigIdx = Infinity;
      for (let j = 0; j < nonMcqStats.length; j++) {
        const item = nonMcqStats[j];
        if (q.type === item.key || q.subType === item.key) {
          matchedNonMcq = item;
          matchedOrigIdx = item._origIdx;
          item.total++;
          break;
        }
      }
      const matchMcq = mcqStat !== null && (q.type === "mcq" || q.subType === "mcq") && mcqIndex < matchedOrigIdx;
      if (matchMcq) {
        mcqStat.total++;
      }

      if (r) {
        const recDone = isDone(r);
        const recMastered = isMastered(r);
        const recBad = isBad(r);
        const recFuzzy = isFuzzy(r);

        if (recDone) {
          done++;
          chStats.done++;
          if (stBucket) stBucket.done++;
          if (matchedNonMcq) matchedNonMcq.done++;
          if (matchMcq) mcqStat.done++;
        }
        if (recMastered) {
          good++;
          chStats.good++;
          if (stBucket) stBucket.good++;
          if (matchedNonMcq) matchedNonMcq.good++;
          if (matchMcq) mcqStat.good++;
        }
        if (recBad) {
          bad++;
          chStats.bad++;
          if (stBucket) stBucket.bad++;
          if (matchedNonMcq) matchedNonMcq.bad++;
          if (matchMcq) mcqStat.bad++;
        }
        if (recFuzzy) {
          fuzzy++;
          if (matchedNonMcq) matchedNonMcq.fuzzy++;
          if (matchMcq) mcqStat.fuzzy++;
        }
        if (isActiveWrong(r)) wrongBook++;
        if (r.bookmarked) bookmarks++;
        if (isDueForReview(r, now)) {
          due++;
        } else if (r.status !== "unseen" && r.nextReviewAt > now && r.nextReviewAt < nextDueAt) {
          nextDueAt = r.nextReviewAt;
        }
        if (r.note && r.note.trim()) notes++;

        if (r.status !== "unseen" && r.nextReviewAt > 0) {
          if (r.nextReviewAt < todayEnd) {
            forecastBuckets[0].count++;
          } else {
            const offset = Math.floor((r.nextReviewAt - startMs) / DAY_MS);
            if (offset >= 1 && offset < forecastCount) {
              forecastBuckets[offset].count++;
            }
          }
        }
      }
    }

    let forecastTotal = 0;
    let forecastMax = 0;
    for (let i = 0; i < forecastBuckets.length; i++) {
      forecastTotal += forecastBuckets[i].count;
      if (forecastBuckets[i].count > forecastMax) forecastMax = forecastBuckets[i].count;
    }

    const activeTypeBuckets = [];
    if (hasGranularMcq || !mcqStat) {
      for (let i = 0; i < nonMcqStats.length; i++) {
        activeTypeBuckets.push(nonMcqStats[i]);
      }
    } else {
      let insertedMcq = false;
      for (let i = 0; i < nonMcqStats.length; i++) {
        if (!insertedMcq && mcqIndex < nonMcqStats[i]._origIdx) {
          activeTypeBuckets.push(mcqStat);
          insertedMcq = true;
        }
        activeTypeBuckets.push(nonMcqStats[i]);
      }
      if (!insertedMcq) activeTypeBuckets.push(mcqStat);
    }

    const typeAccuracy = [];
    for (let i = 0; i < activeTypeBuckets.length; i++) {
      const item = activeTypeBuckets[i];
      if (item.total <= 0) continue;
      const attempted = item.good + item.bad + item.fuzzy;
      typeAccuracy.push({
        key: item.key,
        label: item.label,
        total: item.total,
        done: item.done,
        good: item.good,
        bad: item.bad,
        fuzzy: item.fuzzy,
        acc: attempted > 0 ? Math.round((item.good / attempted) * 100) : null,
      });
    }

    const maxWeak = Math.max(1, Number(weakLimit) || 5);
    const shortTitleFn = course.chapterShortTitle || (c => c.title);
    const ranked = [];
    for (let i = 0; i < CHAPTERS.length; i++) {
      const c = CHAPTERS[i];
      const ct = chapterTags.get(c.chapter);
      if (ct && (ct.outOfScope || ct.poop)) continue;
      const cs = chapters.get(c.chapter);
      if (!cs || cs.total <= 0 || cs.done <= 0) continue;
      const acc = Math.round((cs.good / cs.done) * 100);
      ranked.push({
        chapter: c.chapter,
        title: c.title,
        shortTitle: shortTitleFn(c),
        total: cs.total,
        done: cs.done,
        good: cs.good,
        bad: cs.done - cs.good,
        acc,
      });
    }
    ranked.sort((a, b) => (a.acc - b.acc) || (b.bad - a.bad) || (a.chapter - b.chapter));
    const weakChapters = ranked.slice(0, maxWeak);

    const rankedSubtopics = [];
    subtopicStats.forEach((stBucket, stKey) => {
      stBucket.acc = stBucket.done > 0 ? Math.round((stBucket.good / stBucket.done) * 100) : null;
      if (stBucket.total <= 0 || stBucket.done <= 0) return;
      const ct = chapterTags.get(stBucket.chapter);
      if (ct && (ct.outOfScope || ct.poop)) return;
      const c = CHAPTER_MAP.get(stBucket.chapter);
      rankedSubtopics.push({
        key: stKey,
        chapter: stBucket.chapter,
        chapterTitle: c ? c.title : `第 ${stBucket.chapter} 章`,
        chapterShortTitle: c ? shortTitleFn(c) : `第 ${stBucket.chapter} 章`,
        subtopic: stBucket.subtopic,
        total: stBucket.total,
        done: stBucket.done,
        good: stBucket.good,
        bad: stBucket.done - stBucket.good,
        acc: stBucket.acc,
      });
    });
    rankedSubtopics.sort((a, b) => (a.acc - b.acc) || (b.bad - a.bad) || (a.chapter - b.chapter) || a.subtopic.localeCompare(b.subtopic));
    const weakSubtopics = rankedSubtopics.slice(0, maxWeak);

    const globalStats = {
      total: activeTotal,
      rawTotal: QUESTIONS.length,
      done,
      good,
      bad,
      fuzzy,
      wrongBook,
      bookmarks,
      due,
      notes,
      excluded,
      outOfScope,
      poop,
    };
    cachedGlobalStats = { ...globalStats };
    if (typeof recordGlobalStatsTiming === "function") recordGlobalStatsTiming(now, nextDueAt);
    cachedChapterStats.clear();
    chapters.forEach((stats, chNum) => {
      cachedChapterStats.set(chNum, { ...stats });
    });

    return {
      global: globalStats,
      chapters,
      chapterTags,
      subtopicStats,
      forecast: { days: forecastBuckets, total: forecastTotal, max: forecastMax },
      typeAccuracy,
      weakChapters,
      weakSubtopics,
    };
  }

  function formatExamDate(ts) {
    const num = Number(ts);
    if (!Number.isFinite(num) || num <= 0) return { short: "—", full: "" };
    const d = new Date(num);
    if (Number.isNaN(d.getTime())) return { short: "—", full: "" };
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const min = String(d.getMinutes()).padStart(2, "0");
    return {
      short: `${mm}-${dd}`,
      full: `${d.getFullYear()}-${mm}-${dd} ${hh}:${min}`,
    };
  }

  function syncSidebarCounterBadges(st) {
    $("dueCountBadge").textContent = st.due;
    $("navDueCount").textContent = st.due;
    $("navWrongCount").textContent = st.wrongBook;
    $("navBookmarkCount").textContent = st.bookmarks;
    if ($("navNotesCount")) $("navNotesCount").textContent = st.notes;
    if ($("navExcludedCount")) $("navExcludedCount").textContent = st.excluded;
  }

  function applyGlobalStatsDelta(beforeFlags, afterFlags) {
    if (!isGlobalStatsCacheFresh()) {
      invalidateGlobalStatsCache();
      updateSidebarCounters();
      return;
    }
    if (beforeFlags.excluded || afterFlags.excluded) return;
    cachedGlobalStats.done += Number(afterFlags.done) - Number(beforeFlags.done);
    cachedGlobalStats.good += Number(afterFlags.good) - Number(beforeFlags.good);
    cachedGlobalStats.bad += Number(afterFlags.bad) - Number(beforeFlags.bad);
    cachedGlobalStats.fuzzy += Number(afterFlags.fuzzy) - Number(beforeFlags.fuzzy);
    cachedGlobalStats.wrongBook += Number(afterFlags.activeWrong) - Number(beforeFlags.activeWrong);
    cachedGlobalStats.due += Number(afterFlags.due) - Number(beforeFlags.due);
    if (afterFlags.nextReviewAt > 0 && !afterFlags.due && afterFlags.nextReviewAt < cachedNextDueAt) {
      cachedNextDueAt = afterFlags.nextReviewAt;
    }
    syncSidebarCounterBadges(cachedGlobalStats);
  }

  function applyChapterStatsDelta(chNum, beforeFlags, afterFlags) {
    if (beforeFlags.excluded || afterFlags.excluded) return;
    const cs = cachedChapterStats.get(chNum);
    const container = $("chapterTree");
    const btn = container ? container.querySelector(`.ch-item[data-chapter="${chNum}"]`) : null;
    if (!cs || !btn) {
      chapterTreeDirty = true;
      renderChapterTree();
      return;
    }
    cs.done += Number(afterFlags.done) - Number(beforeFlags.done);
    cs.good += Number(afterFlags.good) - Number(beforeFlags.good);
    cs.bad += Number(afterFlags.bad) - Number(beforeFlags.bad);
    const pct = cs.total ? Math.round((cs.done / cs.total) * 100) : 0;
    const ratioEl = btn.querySelector(".ch-ratio");
    if (ratioEl) ratioEl.textContent = `${cs.done}/${cs.total}`;
    const fillEl = btn.querySelector(".ch-bar-fill");
    if (fillEl) fillEl.style.width = `${pct}%`;
  }

  function updateSidebarCounters(globalStats) {
    const hasFreshCache = typeof isGlobalStatsCacheFresh === "function"
      ? isGlobalStatsCacheFresh()
      : Boolean(cachedGlobalStats);
    const st = globalStats || (hasFreshCache ? cachedGlobalStats : computeGlobalStats());
    if (globalStats) cachedGlobalStats = { ...globalStats };
    syncSidebarCounterBadges(st);
    const isMaterials = state.view === "materials";
    const isLoading = state.view === "loading";
    document.querySelectorAll(".mode-btn").forEach(btn => {
      if (!btn.dataset.mode) return;
      const active = isMaterials
        ? btn.dataset.mode === "materials"
        : (state.view !== "home" && !isLoading && btn.dataset.mode === state.mode);
      setCurrentState(btn, active, "page", "active");
    });
    $("btnAllChapters").classList.toggle("active", !isMaterials && !isLoading && state.chapter === 0);
  }

  const openChapterParts = new Set();

  let preSearchContext = null;
  let preTagChapter = null;
  let pendingExamLeaveAction = null;
  let deepLinkToken = 0;

  function capturePreSearchContext() {
    const cur = state.list[state.index];
    const mode = state.mode === "exam" && !state.exam.active && !state.exam.submitted ? "practice" : state.mode;
    preSearchContext = {
      view: state.view,
      mode,
      chapter: state.chapter,
      typeFilter: state.typeFilter,
      statusFilter: state.statusFilter,
      excludedFilter: state.excludedFilter,
      questionId: cur ? cur.id : null,
    };
  }

  function getResumeHintLabel(snap) {
    if (!snap) return "回到上次题号";
    if (snap.view === "home") return "返回学习总览";
    if (snap.view === "materials") return "返回资料下载";
    if (snap.view === "examSetup") return "返回模拟自测设置";
    if (snap.view === "examResult") return "返回自测成绩单";
    const q = snap.questionId ? QUESTION_MAP.get(snap.questionId) : null;
    const qSuffix = q ? ` 第 ${q.num} 题` : "";
    if (snap.mode === "wrong") return `返回错题本${qSuffix}`;
    if (snap.mode === "bookmark") return `返回收藏夹${qSuffix}`;
    if (snap.mode === "review") return `返回记忆复习${qSuffix}`;
    if (snap.mode === "notes") return `返回我的笔记${qSuffix}`;
    if (snap.mode === "excluded") return `返回超纲/💩${qSuffix}`;
    if (snap.chapter > 0) {
      const chLabel = course.chapterBadge?.(snap.chapter) || `第 ${snap.chapter} 章`;
      return `返回 ${chLabel}${qSuffix}`;
    }
    return `返回全书${qSuffix}`;
  }

  function syncResumeHintUI() {
    const btn = $("btnResumeHint");
    if (!btn) return;
    const show = Boolean(state.searchQuery.trim() && preSearchContext);
    btn.classList.toggle("hidden", !show);
    if (show) {
      btn.textContent = getResumeHintLabel(preSearchContext);
      btn.title = "退出搜索并恢复搜索前的学习进度";
    }
  }

  function abandonActiveExam() {
    stopExamTimer();
    state.exam.active = false;
  }

  function getExamProgressCounts() {
    const questions = state.exam.questions || [];
    let objective = 0;
    let answered = 0;
    let subjective = 0;
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      if (q.type === "mcq") {
        objective++;
        if (state.exam.answers[q.id]) answered++;
      } else {
        subjective++;
      }
    }
    return {
      total: questions.length,
      objective,
      answered,
      unansweredObjective: Math.max(0, objective - answered),
      subjective,
    };
  }

  function updateExamLeaveModalMeta() {
    const { objective, answered, subjective } = getExamProgressCounts();
    const dialog = $("examLeaveModal");
    const ansEl = $("examLeaveAnswered");
    const elapsedEl = $("examLeaveElapsed");
    const summaryEl = dialog?.querySelector?.(".exam-leave-summary");
    if (ansEl) {
      ansEl.textContent = `${answered} / ${objective}`;
      const ansWrap = ansEl.parentNode;
      if (ansWrap && ansWrap !== summaryEl) {
        ansWrap.classList?.toggle("hidden", objective === 0 && subjective > 0);
        if (ansWrap.firstChild && ansWrap.firstChild.nodeType === 3) {
          ansWrap.firstChild.textContent = subjective > 0 ? "客观题已答 " : "已作答 ";
        }
      }
    }
    if (elapsedEl) {
      elapsedEl.textContent = formatDuration(state.exam.elapsedSec);
    }
    let subjEl = $("examLeaveSubjective");
    if (!subjEl && summaryEl && typeof document.createElement === "function") {
      subjEl = document.createElement("span");
      subjEl.id = "examLeaveSubjective";
      subjEl.className = "exam-leave-subjective hidden";
      summaryEl.appendChild(subjEl);
    }
    if (subjEl) {
      if (subjective > 0) {
        subjEl.classList.remove("hidden");
        subjEl.classList.toggle("is-full-row", objective > 0);
        subjEl.innerHTML = `主观题 <strong>${subjective}</strong> 题（交卷后自评）`;
      } else {
        subjEl.classList.add("hidden");
        subjEl.classList.remove("is-full-row");
        subjEl.textContent = "";
      }
    }
  }

  function configureExamConfirmModal(mode) {
    const dialog = $("examLeaveModal");
    const titleEl = $("examLeaveModalTitle");
    const descEl = dialog?.querySelector?.(".exam-leave-desc");
    const abandonBtn = $("btnExamLeaveAbandon");
    const submitBtn = $("btnExamLeaveSubmit");
    const continueBtn = $("btnExamLeaveContinue");
    if (mode === "submit") {
      const { objective, unansweredObjective, subjective } = getExamProgressCounts();
      if (titleEl) titleEl.textContent = "确认现在交卷评分？";
      if (descEl) {
        if (objective === 0 && subjective > 0) {
          descEl.textContent = `本卷包含 ${subjective} 道主观题，交卷后将在「逐题查看解析」中对照参考答案自评。确定现在交卷吗？`;
        } else if (unansweredObjective > 0 && subjective > 0) {
          descEl.textContent = `还有 ${unansweredObjective} 道客观题未作答（另有 ${subjective} 道主观题待交卷后自评），确定现在交卷评分吗？`;
        } else if (unansweredObjective > 0) {
          descEl.textContent = `还有 ${unansweredObjective} 道客观题未作答，未作答题目将计为未答并收入错题本，确定现在交卷评分吗？`;
        } else {
          descEl.textContent = "确定现在交卷评分吗？";
        }
      }
      if (abandonBtn) abandonBtn.classList.add("hidden");
      if (submitBtn) {
        submitBtn.textContent = "确认交卷";
        submitBtn.className = "btn-primary";
      }
      if (continueBtn) {
        continueBtn.textContent = "继续作答";
        continueBtn.className = "btn-secondary";
      }
    } else {
      if (titleEl) titleEl.textContent = "离开当前模拟自测？";
      if (descEl) {
        descEl.textContent = "直接离开将清空本次未交卷的作答记录，你可以继续作答或立即交卷评分。";
      }
      if (abandonBtn) abandonBtn.classList.remove("hidden");
      if (submitBtn) {
        submitBtn.textContent = "交卷评分";
        submitBtn.className = "btn-secondary";
      }
      if (continueBtn) {
        continueBtn.textContent = "继续作答";
        continueBtn.className = "btn-primary";
      }
    }
  }

  function openExamLeaveModal(trigger) {
    const dialog = $("examLeaveModal");
    if (!dialog) return;
    configureExamConfirmModal("leave");
    updateExamLeaveModalMeta();
    const opener = trigger instanceof HTMLElement ? trigger : undefined;
    window.FocusManager.openModalDialog(dialog, opener, $("btnExamLeaveContinue"));
  }

  function openExamSubmitModal(trigger) {
    const dialog = $("examLeaveModal");
    if (!dialog) return;
    pendingExamLeaveAction = null;
    configureExamConfirmModal("submit");
    updateExamLeaveModalMeta();
    const opener = trigger instanceof HTMLElement ? trigger : undefined;
    window.FocusManager.openModalDialog(dialog, opener, $("btnExamLeaveContinue"));
  }

  function closeExamLeaveModal() {
    const dialog = $("examLeaveModal");
    if (!dialog) return;
    window.FocusManager.closeModalDialog(dialog);
  }

  function guardExamLeave(onConfirm, trigger) {
    if (!state.exam.active) {
      if (typeof onConfirm === "function") onConfirm();
      return true;
    }
    pendingExamLeaveAction = onConfirm;
    openExamLeaveModal(trigger);
    return false;
  }

  function selectChapter(chapter) {
    guardExamLeave(() => {
      if (state.sharedSet) state.sharedSet.active = false;
      state.chapter = chapter;
      state.tagFilter = "";
      preTagChapter = null;
      if (state.mode === "exam") state.mode = "practice";
      state.view = "quiz";
      closeMobileDrawers();
      rebuildListAndRender(true);
    });
  }

  function preserveContainerFocus(container, renderFn, options) {
    if (window.FocusManager && typeof window.FocusManager.preserveFocus === "function") {
      return window.FocusManager.preserveFocus(container, renderFn, options);
    }
    return renderFn();
  }

  // Render chapter tree in left sidebar
  function renderChapterTree(chapterStatsMap, chapterTagMap) {
    const container = $("chapterTree");
    const isTreeDirty = typeof chapterTreeDirty !== "undefined" ? chapterTreeDirty : true;
    if (!chapterStatsMap && !chapterTagMap && !isTreeDirty && container && container.children && container.children.length > 0) {
      const isActiveQuiz = state.view === "quiz" && state.mode !== "exam";
      const activeChObj = isActiveQuiz && state.chapter > 0 && typeof CHAPTER_MAP !== "undefined"
        ? CHAPTER_MAP.get(state.chapter)
        : null;
      const activePart = activeChObj ? String(activeChObj.part) : null;
      container.querySelectorAll(".ch-item").forEach(btn => {
        const active = isActiveQuiz && Number(btn.dataset.chapter) === state.chapter;
        btn.classList.toggle("active", active);
        if (active) btn.setAttribute("aria-current", "true");
        else btn.removeAttribute("aria-current");
      });
      container.querySelectorAll(".part-group").forEach(group => {
        const partKey = String(group.dataset.part ?? "");
        const collapsed = !openChapterParts.has(partKey);
        group.classList.toggle("collapsed", collapsed);
        const toggle = group.querySelector(".part-toggle");
        if (!toggle) return;
        toggle.setAttribute("aria-expanded", String(!collapsed));
        const containsCurrent = activePart !== null && partKey === activePart;
        const badge = toggle.querySelector(".part-current");
        if (containsCurrent && !badge) {
          const span = document.createElement("span");
          span.className = "part-current";
          span.textContent = "当前章节";
          toggle.appendChild(span);
        } else if (!containsCurrent && badge) {
          badge.remove();
        }
      });
      return;
    }

    const byPart = new Map();
    CHAPTERS.forEach(c => {
      if (!byPart.has(c.part)) byPart.set(c.part, { title: c.partTitle, items: [] });
      byPart.get(c.part).items.push(c);
    });

    let html = "";
    byPart.forEach((group, partNum) => {
      const collapsed = !openChapterParts.has(String(partNum));
      const containsCurrent = state.view === "quiz" && state.mode !== "exam" &&
        group.items.some(chapter => chapter.chapter === state.chapter);
      html += `<div class="part-group${collapsed ? " collapsed" : ""}" data-part="${partNum}">`;
      html += `<button class="part-toggle" type="button" data-part-toggle="${partNum}" aria-expanded="${!collapsed}" aria-controls="chapter-part-${partNum}">`;
      html += `<svg class="part-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>`;
      html += `<span>${escapeHtml(group.title)}</span>`;
      if (containsCurrent) html += '<span class="part-current">当前章节</span>';
      html += `</button><div class="part-items" id="chapter-part-${partNum}"><div class="part-items-inner">`;
      group.items.forEach(c => {
        const precomputed = chapterStatsMap && chapterStatsMap.get(c.chapter);
        if (precomputed) cachedChapterStats.set(c.chapter, { ...precomputed });
        const cs = precomputed || cachedChapterStats.get(c.chapter) || computeChapterStats(c.chapter);
        const ct = (chapterTagMap && chapterTagMap.get(c.chapter)) || getChapterTag(c.chapter);
        const chEx = ct.outOfScope || ct.poop;
        const pct = cs.total ? Math.round((cs.done / cs.total) * 100) : 0;
        const active = state.view === "quiz" && state.chapter === c.chapter && state.mode !== "exam";
        const shortTitle = course.chapterShortTitle
          ? course.chapterShortTitle(c)
          : c.part === course.mockExamPart
            ? c.title.replace(/（难度指数([^）]+)）/, " · $1")
            : c.title.replace(/^第([一二三四五六七八九十百]+)章\s*/, `${c.chapter}. `);
        const badges = (ct.outOfScope ? `<span class="ch-mini-tag oos">超纲</span>` : "") + (ct.poop ? `<span class="ch-mini-tag poop">💩</span>` : "");
        html += `<button class="ch-item${active ? " active" : ""}${chEx ? " ch-excluded" : ""}" data-chapter="${c.chapter}"${active ? ' aria-current="true"' : ""}>`;
        html += `<div class="ch-item-top"><span class="ch-title" title="${escapeHtml(c.title)}">${escapeHtml(shortTitle)}</span>${badges ? `<span class="ch-mini-tags">${badges}</span>` : `<span class="ch-ratio">${cs.done}/${cs.total}</span>`}</div>`;
        html += `<div class="ch-bar"><div class="ch-bar-fill" style="width:${pct}%"></div></div>`;
        html += `</button>`;
      });
      html += `</div></div></div>`;
    });
    preserveContainerFocus(container, () => {
      container.innerHTML = html;
    });
    if (typeof chapterTreeDirty !== "undefined") chapterTreeDirty = false;
  }

  // Filtering logic
  function buildFilteredList() {
    if (state.mode === "exam") {
      return state.exam.questions.slice();
    }
    const now = Date.now();
    const qLower = state.searchQuery.trim().toLowerCase();
    const useSharedSet = !!(state.sharedSet && state.sharedSet.active && (state.mode === "practice" || state.mode === "study"));
    const activeSubtopicFilter = !useSharedSet && state.chapter > 0 && typeof getChapterSubtopicFilter === "function"
      ? getChapterSubtopicFilter(state.chapter)
      : null;
    const activeQueueSubtopicFilter = !useSharedSet
      && state.chapter === 0
      && typeof isQueueSubtopicMode === "function"
      && isQueueSubtopicMode(state.mode)
      && state.queueSubtopicFilter instanceof Set
      && state.queueSubtopicFilter.size > 0
      ? state.queueSubtopicFilter
      : null;
    const sourceQuestions = useSharedSet
      ? state.sharedSet.ids.map(id => QUESTION_MAP.get(id)).filter(Boolean)
      : QUESTIONS;

    const matched = sourceQuestions.filter(q => {
      if (!useSharedSet && state.chapter > 0 && q.chapter !== state.chapter) return false;
      if (activeSubtopicFilter && !matchesSubtopicFilter(q, activeSubtopicFilter)) return false;
      if (activeQueueSubtopicFilter) {
        const st = typeof q.subtopic === "string" ? q.subtopic.trim() : "";
        if (!st || !activeQueueSubtopicFilter.has(st)) return false;
      }

      const r = getRec(q.id);
      if (qLower) {
        const hay = getSearchIndex().get(q.id) || "";
        const noteHay = (r.note || "").toLowerCase();
        if (!hay.includes(qLower) && !noteHay.includes(qLower)) return false;
      }

      if (state.mode === "excluded") {
        if (!isExcluded(q)) return false;
        if (state.excludedFilter === "outOfScope" && !hasEffectiveTag(q, "outOfScope")) return false;
        if (state.excludedFilter === "poop" && !hasEffectiveTag(q, "poop")) return false;
      } else {
        if (!useSharedSet && isExcluded(q)) return false;
        if (state.mode === "wrong" && !isActiveWrong(r)) return false;
        if (state.mode === "bookmark" && !r.bookmarked) return false;
        if (state.mode === "notes" && !(r.note && r.note.trim())) return false;
        if (state.mode === "review" && !isDueForReview(r, now)) return false;
      }

      // Custom tag filter
      if (state.tagFilter && !(Array.isArray(r.tags) && r.tags.includes(state.tagFilter))) return false;

      // Type filter
      if (state.typeFilter !== "all" && state.typeFilter !== q.type && state.typeFilter !== q.subType) return false;

      // Status filter
      if (state.statusFilter !== "all") {
        if (state.statusFilter === "unseen" && isDone(r)) return false;
        if (state.statusFilter === "wrong" && !isBad(r)) return false;
        if (state.statusFilter === "fuzzy" && !isFuzzy(r)) return false;
        if (state.statusFilter === "mastered" && !isMastered(r)) return false;
        if (state.statusFilter === "due" && !isDueForReview(r, now)) return false;
      }

      return true;
    });

    state.uncappedTotal = matched.length;
    if (state.mode === "review" || state.mode === "wrong") {
      const sortMode = (memory.prefs && memory.prefs.reviewSort) || "overdueFirst";
      if (sortMode === "overdueFirst") {
        matched.sort((a, b) => {
          const ra = getRec(a.id);
          const rb = getRec(b.id);
          const ta = ra.nextReviewAt > 0 ? ra.nextReviewAt : Number.MAX_SAFE_INTEGER;
          const tb = rb.nextReviewAt > 0 ? rb.nextReviewAt : Number.MAX_SAFE_INTEGER;
          if (ta !== tb) return ta - tb;
          const wa = Number(ra.wrongCount) || 0;
          const wb = Number(rb.wrongCount) || 0;
          if (wb !== wa) return wb - wa;
          return 0;
        });
      } else if (sortMode === "wrongCountDesc") {
        matched.sort((a, b) => {
          const ra = getRec(a.id);
          const rb = getRec(b.id);
          const wa = Number(ra.wrongCount) || 0;
          const wb = Number(rb.wrongCount) || 0;
          if (wb !== wa) return wb - wa;
          const ta = ra.nextReviewAt > 0 ? ra.nextReviewAt : Number.MAX_SAFE_INTEGER;
          const tb = rb.nextReviewAt > 0 ? rb.nextReviewAt : Number.MAX_SAFE_INTEGER;
          if (ta !== tb) return ta - tb;
          return 0;
        });
      } else if (sortMode === "random") {
        const randMap = state.randomOrderMap;
        matched.forEach(q => {
          if (!randMap.has(q.id)) randMap.set(q.id, Math.random());
        });
        matched.sort((a, b) => (randMap.get(a.id) || 0) - (randMap.get(b.id) || 0));
      } else if (memory.prefs.shuffleQuestions) {
        const shuffled = shuffleQuestionUnits(matched, state.shuffleSeed);
        matched.splice(0, matched.length, ...shuffled);
      }
      const cap = Number(memory.prefs && memory.prefs.dailyReviewCap) || 0;
      if (cap > 0 && matched.length > cap) {
        return matched.slice(0, cap);
      }
      return matched;
    }
    if (memory.prefs.shuffleQuestions && state.mode !== "study") {
      return shuffleQuestionUnits(matched, state.shuffleSeed);
    }
    return matched;
  }

  function rebuildListAndRender(resetIndex, targetQuestionId) {
    if (resetIndex) $("mainStage").scrollTop = 0;
    state.list = buildFilteredList();
    if (targetQuestionId) {
      const idx = state.list.findIndex(q => q.id === targetQuestionId);
      state.index = idx >= 0 ? idx : 0;
    } else if (resetIndex) {
      state.index = 0;
    } else if (state.index >= state.list.length) {
      state.index = Math.max(0, state.list.length - 1);
    }
    state.revealed = false;
    state.b1PeekQuestion = null;
    state.noteOpen = null;
    render();
  }

  function persistLastSession() {
    if (state.mode === "exam") return;
    if (state.searchQuery.trim()) return;
    if (state.sharedSet && state.sharedSet.active) return;
    const cur = state.list[state.index];
    const next = {
      mode: state.mode,
      chapter: state.chapter,
      typeFilter: state.typeFilter,
      statusFilter: state.statusFilter,
      questionId: cur ? cur.id : null,
    };
    const prev = memory.lastSession || {};
    const changed = prev.mode !== next.mode || prev.chapter !== next.chapter || prev.typeFilter !== next.typeFilter || prev.statusFilter !== next.statusFilter || prev.questionId !== next.questionId;
    if (!changed) return;
    memory.lastSession = next;
    touchSession();
    saveSession(false);
  }

  function renderNotePreview(text) {
    if (notePreviewTimer) {
      clearTimeout(notePreviewTimer);
      notePreviewTimer = null;
    }
    const preview = $("notePreview");
    if (!preview) return;
    const clean = String(text || "").trim();
    if (clean && window.QuizAiTutor && typeof window.QuizAiTutor.renderMarkdown === "function") {
      preview.classList.add("rich-content");
      preview.innerHTML = window.QuizAiTutor.renderMarkdown(clean);
      preview.classList.remove("hidden");
    } else if (clean) {
      preview.classList.add("rich-content");
      preview.textContent = "";
      clean.split("\n").forEach((line, idx) => {
        if (idx > 0) preview.appendChild(document.createElement("br"));
        preview.appendChild(document.createTextNode(line));
      });
      preview.classList.remove("hidden");
      ensureAiTutorLoaded({ openOnReady: false, silentError: true });
    } else {
      preview.innerHTML = "";
      preview.classList.add("hidden");
    }
  }

  // Main Render Router
  function render(persist = true) {
    const isHome = state.view === "home";
    const snapshot = isHome && typeof computeDashboardSnapshot === "function"
      ? computeDashboardSnapshot()
      : null;
    updateSidebarCounters(snapshot ? snapshot.global : undefined);
    renderChapterTree(snapshot ? snapshot.chapters : undefined, snapshot ? snapshot.chapterTags : undefined);

    const btnGoHome = $("btnGoHome");
    if (btnGoHome) {
      btnGoHome.classList.toggle("active", isHome);
      if (isHome) btnGoHome.setAttribute("aria-current", "page");
      else btnGoHome.removeAttribute("aria-current");
    }
    $("homeView").classList.toggle("hidden", !isHome);
    $("examSetupView").classList.toggle("hidden", state.view !== "examSetup");
    $("examResultView").classList.toggle("hidden", state.view !== "examResult");
    $("materialsView")?.classList.toggle("hidden", state.view !== "materials");
    $("deepLinkLoadingView")?.classList.toggle("hidden", state.view !== "loading");
    $("quizView").classList.toggle("hidden", state.view !== "quiz");
    $("navFooter").classList.toggle("hidden", state.view !== "quiz" || !state.list.length);
    if (typeof syncViewChrome === "function") syncViewChrome();

    if (state.view === "home") {
      renderHome(snapshot);
      renderRightSheet([]);
    } else if (state.view === "examSetup") {
      renderExamSetup();
      renderRightSheet([]);
    } else if (state.view === "examResult") {
      renderExamResult();
      renderRightSheet(state.examReplayMode ? [] : state.exam.questions);
    } else if (state.view === "materials") {
      if (typeof renderMaterials === "function") renderMaterials();
      renderRightSheet([]);
    } else if (state.view === "loading") {
      renderRightSheet([]);
    } else {
      renderQuizView(persist);
      renderRightSheet(state.list);
    }
    if (aiTutor && state.view !== "quiz") aiTutor.syncContext();
    else if (!aiTutor && state.view !== "quiz") {
      aiTutorOpenPending = false;
      const aiSection = $("aiTutorSection");
      if (aiSection && aiSection.dataset.lazyError === "1") {
        aiSection.classList.add("hidden");
        aiSection.removeAttribute("data-lazy-error");
      }
    }
  }

  // Render Home Overview
  function renderHome(snapshot) {
    const snap = snapshot || computeDashboardSnapshot();
    const st = snap.global;
    const acc = (st.good + st.bad) > 0 ? Math.round((st.good / (st.good + st.bad)) * 100) + "%" : "—";
    const lastQ = memory.lastSession.questionId ? QUESTION_MAP.get(memory.lastSession.questionId) : null;
    const lastCh = lastQ ? CHAPTER_MAP.get(lastQ.chapter) : null;

    const byPart = new Map();
    CHAPTERS.forEach(c => {
      if (!byPart.has(c.part)) byPart.set(c.part, { title: c.partTitle, items: [] });
      byPart.get(c.part).items.push(c);
    });

    const expanded = new Set([...$("homeView").querySelectorAll(".home-part-panel[open]")]
      .map(part => part.dataset.homePart));
    const subtopicStatsMap = snap.subtopicStats instanceof Map ? snap.subtopicStats : new Map();
    const expandedChapters = state.expandedHomeChapters instanceof Set ? state.expandedHomeChapters : new Set();
    let partsHtml = "";
    byPart.forEach((g, number) => {
      partsHtml += `<details class="home-part-panel" data-home-part="${number}"${expanded.has(String(number)) ? " open" : ""}>
        <summary>${escapeHtml(g.title)}</summary><div class="home-ch-table">`;
      g.items.forEach(c => {
        const cs = snap.chapters.get(c.chapter) || computeChapterStats(c.chapter);
        const ct = (snap.chapterTags && snap.chapterTags.get(c.chapter)) || getChapterTag(c.chapter);
        const chEx = ct.outOfScope || ct.poop;
        const pct = cs.total ? Math.round((cs.done / cs.total) * 100) : 0;
        const cAcc = (cs.good + cs.bad) > 0 ? Math.round((cs.good / (cs.good + cs.bad)) * 100) + "%" : "—";
        const chSubtopics = typeof getChapterSubtopics === "function"
          ? getChapterSubtopics(c.chapter)
          : (Array.isArray(c.subtopics) ? c.subtopics : []);
        const hasSubtopics = chSubtopics.length > 0;
        const isChExpanded = hasSubtopics && expandedChapters.has(c.chapter);
        const isUnloadedShard = typeof loader !== "undefined" && loader && !loader.isChapterLoaded(c.chapter);
        let subtopicsHtml = "";
        if (hasSubtopics && isChExpanded) {
          const rowsHtml = chSubtopics.map(st => {
            const stStat = subtopicStatsMap.get(`${c.chapter}::${st}`);
            const stTotal = stStat ? stStat.total : 0;
            const stDone = stStat ? stStat.done : 0;
            const stAcc = stStat ? stStat.acc : null;
            const stPct = stTotal > 0 ? Math.round((stDone / stTotal) * 100) : 0;
            const stAccCls = stAcc === null ? "" : stAcc < 60 ? "bad" : stAcc >= 80 ? "good" : "";
            const stFillCls = stAcc !== null && stAcc < 60 ? " is-bad" : "";
            const countText = chEx ? "已排除" : (!stStat && isUnloadedShard ? "加载中…" : `${stDone}/${stTotal}`);
            const accText = chEx || stAcc === null ? "—" : `${stAcc}%`;
            return `<div class="home-st-row">
              <span class="home-st-name" title="${escapeHtml(st)}">${escapeHtml(st)}</span>
              <div class="home-st-meta">
                <div class="ch-bar home-st-bar"><div class="ch-bar-fill${stFillCls}" style="width:${stPct}%"></div></div>
                <span class="home-ch-num home-st-count">${countText}</span>
                <span class="home-ch-num home-st-acc ${stAccCls}">${accText}</span>
                <button type="button" class="analytics-action-btn home-st-drill-btn" data-drill-ch="${c.chapter}" data-drill-subtopic="${escapeHtml(st)}"${chEx ? " disabled" : ""}>专项练习</button>
              </div>
            </div>`;
          }).join("");
          subtopicsHtml = `<div class="home-ch-subtopics" id="home-ch-subtopics-${c.chapter}">${rowsHtml}</div>`;
        }
        partsHtml += `<div class="home-ch-block${isChExpanded ? " is-expanded" : ""}${chEx ? " ch-excluded" : ""}" data-ch-block="${c.chapter}">
          <div class="home-ch-item${chEx ? " ch-excluded" : ""}">
            ${hasSubtopics ? `<button type="button" id="btnExpandCh-${c.chapter}" class="home-ch-expand-btn" data-expand-ch="${c.chapter}" aria-expanded="${isChExpanded ? "true" : "false"}" aria-controls="home-ch-subtopics-${c.chapter}" aria-label="${isChExpanded ? "收起" : "展开"}「${escapeHtml(c.title)}」的 ${chSubtopics.length} 个子主题"><svg class="home-ch-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button>` : ""}
            <button class="home-ch-row" data-home-ch="${c.chapter}">
              <span class="home-ch-name">${escapeHtml(c.title)}</span>
              <div class="ch-bar"><div class="ch-bar-fill" style="width:${pct}%"></div></div>
              <span class="home-ch-num">${chEx ? "已排除" : `${cs.done}/${cs.total}`}</span>
              <span class="home-ch-num home-ch-acc">${chEx ? "—" : cAcc}</span>
            </button>
            <div class="home-ch-tags">
              <button type="button" class="ch-tag-btn tag-oos${ct.outOfScope ? " active" : ""}" data-ch-tag-oos="${c.chapter}" aria-pressed="${ct.outOfScope}">超纲</button>
              <button type="button" class="ch-tag-btn tag-poop${ct.poop ? " active" : ""}" data-ch-tag-poop="${c.chapter}" aria-label="将「${escapeHtml(c.title)}」标为排除章节（刷题与组卷自动跳过）" aria-pressed="${ct.poop}"><span aria-hidden="true">💩</span></button>
            </div>
          </div>${subtopicsHtml}
        </div>`;
      });
      partsHtml += `</div></details>`;
    });

    const resumeChapter = lastCh?.title.split(lastCh.part === course.mockExamPart ? "（" : " ")[0] || "";
    const resumeType = course.resumeTypeLabels?.[lastQ?.subType] || lastQ?.subType;

    // Course analytics data (all exclude outOfScope and poop questions)
    const forecast = snap.forecast;
    const typeAccList = snap.typeAccuracy;
    const weakChapters = snap.weakChapters;
    const weakSubtopics = Array.isArray(snap.weakSubtopics) ? snap.weakSubtopics : [];
    const activeWeakView = state.homeWeakView === "chapters"
      ? "chapters"
      : state.homeWeakView === "subtopics"
        ? "subtopics"
        : (weakSubtopics.length > 0 ? "subtopics" : "chapters");
    const showWeakSubtopics = activeWeakView === "subtopics";
    const examHistory = Array.isArray(memory.examHistory) ? memory.examHistory : [];
    const visibleExams = state.showAllExamHistory ? examHistory : examHistory.slice(0, 5);

    const forecastBarsHtml = forecast.days.map(d => {
      const pct = forecast.max > 0 ? Math.round((d.count / forecast.max) * 100) : 0;
      const barClass = d.count > 0 ? "forecast-bar" : "forecast-bar is-zero";
      return `<div class="forecast-col" role="listitem" title="${escapeHtml(d.label)}待复习 ${d.count} 题">
        <span class="sr-only">${escapeHtml(d.label)}待复习 ${d.count} 题</span>
        <span class="forecast-val" aria-hidden="true">${d.count}</span>
        <div class="forecast-track" aria-hidden="true"><div class="${barClass}" style="height:${d.count > 0 ? Math.max(pct, 8) : 3}%"></div></div>
        <span class="forecast-day" aria-hidden="true">${escapeHtml(d.label)}</span>
      </div>`;
    }).join("");

    const typeAccHtml = typeAccList.length
      ? typeAccList.map(item => {
          const cls = item.acc === null ? "neutral" : item.acc >= 80 ? "good" : item.acc < 60 ? "bad" : "accent";
          const pctLabel = item.acc === null ? "—" : `${item.acc}%`;
          const fillW = item.acc === null ? 0 : item.acc;
          return `<div class="type-acc-item">
            <div class="type-acc-head">
              <span class="type-acc-name">${escapeHtml(item.label)}</span>
              <span class="type-acc-val ${cls}">${pctLabel}<em class="type-acc-sub">${item.done}/${item.total}</em></span>
            </div>
            <div class="type-acc-track"><div class="type-acc-fill ${cls}" style="width:${fillW}%"></div></div>
          </div>`;
        }).join("")
      : `<p class="analytics-empty">暂无可统计题型</p>`;

    const weakSubtopicsHtml = weakSubtopics.length
      ? `<ul class="weak-ch-list">${weakSubtopics.map(item => {
          const accCls = item.acc < 60 ? "bad" : item.acc >= 80 ? "good" : "";
          return `<li class="weak-ch-row">
            <div class="weak-st-info">
              <span class="weak-ch-name" title="${escapeHtml(item.subtopic)}">${escapeHtml(item.subtopic)}</span>
              <span class="weak-st-chapter" title="${escapeHtml(item.chapterTitle)}">${escapeHtml(item.chapterShortTitle)}</span>
            </div>
            <div class="weak-st-right">
              <span class="weak-ch-meta"><span class="weak-ch-acc ${accCls}">${item.acc}%</span><em>${item.good}/${item.done}</em></span>
              <button type="button" class="analytics-action-btn" data-drill-ch="${item.chapter}" data-drill-subtopic="${escapeHtml(item.subtopic)}">专项练习</button>
            </div>
          </li>`;
        }).join("")}</ul>`
      : `<p class="analytics-empty">暂无已作答子主题，开始刷题后将自动识别薄弱子主题。</p>`;

    const weakChHtml = weakChapters.length
      ? `<ul class="weak-ch-list">${weakChapters.map(ch => {
          const accCls = ch.acc < 60 ? "bad" : ch.acc >= 80 ? "good" : "";
          return `<li class="weak-ch-row">
            <div class="weak-ch-info">
              <span class="weak-ch-name" title="${escapeHtml(ch.title)}">${escapeHtml(ch.shortTitle)}</span>
              <span class="weak-ch-meta"><span class="weak-ch-acc ${accCls}">${ch.acc}%</span><em>${ch.good}/${ch.done}</em></span>
            </div>
            <button type="button" class="analytics-action-btn" data-weak-ch="${ch.chapter}">专项练习</button>
          </li>`;
        }).join("")}</ul>`
      : `<p class="analytics-empty">暂无已作答章节，开始刷题后将自动识别薄弱章节。</p>`;

    const weakPanelBodyHtml = showWeakSubtopics ? weakSubtopicsHtml : weakChHtml;
    const weakPanelActionHtml = showWeakSubtopics
      ? (weakSubtopics.length ? `<button type="button" id="btnWeakSubtopicExam" class="analytics-link-btn">薄弱子主题组卷</button>` : `<span class="analytics-panel-meta">按正确率由低到高</span>`)
      : (weakChapters.length ? `<button type="button" id="btnWeakExam" class="analytics-link-btn">薄弱章组卷</button>` : `<span class="analytics-panel-meta">按正确率由低到高</span>`);

    const examTrendHtml = typeof renderExamScoreTrendSvg === "function"
      ? renderExamScoreTrendSvg(examHistory)
      : "";

    const examHistoryHtml = visibleExams.length
      ? `${examTrendHtml}<div class="analytics-table-wrap"><table class="analytics-table exam-history-table">
          <thead>
            <tr>
              <th>日期与范围</th>
              <th>得分</th>
              <th>对/错</th>
              <th>用时</th>
              <th class="col-action">操作</th>
            </tr>
          </thead>
          <tbody>
            ${visibleExams.map((item, idx) => {
              const dt = formatExamDate(item.date);
              const scopeLabel = typeof item.scopeLabel === "string" && item.scopeLabel.trim()
                ? item.scopeLabel.trim()
                : "模拟试卷";
              const hasScore = typeof item.score === "number" && Number.isFinite(item.score);
              const scoreCls = !hasScore ? "" : item.score >= 80 ? "good" : item.score < 60 ? "bad" : "";
              const scoreText = hasScore ? `${item.score}分` : "—";
              const correctNum = Number(item.correct) || 0;
              const wrongNum = Number(item.wrong) || 0;
              const durationText = Number.isFinite(Number(item.elapsedSec)) ? formatDuration(Number(item.elapsedSec)) : "—";
              const hasMissedField = Array.isArray(item.missedIds);
              const actions = [
                `<button type="button" class="analytics-link-btn" data-replay-exam="${idx}">查看成绩单</button>`,
              ];
              if (hasMissedField) {
                if (item.missedIds.length > 0) {
                  actions.push(`<button type="button" class="analytics-link-btn is-secondary" data-retake-exam="${idx}">重做错题</button>`);
                } else if ((Number(item.pendingSelfGrade) || 0) > 0) {
                  actions.push(`<span class="analytics-muted">待自评</span>`);
                } else {
                  actions.push(`<span class="analytics-muted good">全对</span>`);
                }
              }
              return `<tr>
                <td class="col-date" title="${escapeHtml(`${dt.full} · ${scopeLabel}`)}">
                  <div class="exam-date-cell">
                    <span class="exam-date-main">${escapeHtml(dt.short)}</span>
                    <span class="exam-scope-sub">${escapeHtml(scopeLabel)}</span>
                  </div>
                </td>
                <td class="col-score ${scoreCls}">${scoreText}</td>
                <td class="col-ratio">${correctNum}/${wrongNum}</td>
                <td class="col-time">${durationText}</td>
                <td class="col-action"><span class="exam-row-actions">${actions.join("")}</span></td>
              </tr>`;
            }).join("")}
          </tbody>
        </table></div>`
      : `<p class="analytics-empty">暂无模拟自测记录，点击上方「模拟自测」开始第一套试卷。</p>`;

    const studySets = typeof collectStudySetSummaries === "function" ? collectStudySetSummaries() : [];
    const studySetsHtml = studySets.length
      ? `
      <section class="home-study-sets" aria-label="我的题单">
        <div class="home-study-sets-head">
          <h2 class="home-study-sets-title">我的题单 (${studySets.length})</h2>
          <button id="btnHomeManageTags" class="btn-secondary btn-sm" type="button" aria-haspopup="dialog" aria-expanded="${state.tagManager && state.tagManager.open ? "true" : "false"}" aria-controls="tagManagerDrawer">管理标签</button>
        </div>
        <div class="study-sets-grid">
          ${studySets.map(s => {
            const pct = s.total > 0 ? Math.round((s.done / s.total) * 100) : 0;
            const accText = s.acc === null ? "—" : `${s.acc}%`;
            const safeTag = escapeHtml(s.tag);
            return `<article class="study-set-card" data-study-set-tag="${safeTag}">
              <div class="study-set-card-body">
                <h3 class="study-set-title" title="${safeTag}">${safeTag}</h3>
                <p class="study-set-meta">${s.total} 题 · 已完成 ${s.done}/${s.total} · 正确率 ${accText} · 待复习 ${s.due}</p>
                <div class="study-set-progress-track" aria-hidden="true">
                  <div class="study-set-progress-fill" style="width:${pct}%"></div>
                </div>
              </div>
              <div class="study-set-actions" role="group" aria-label="题单「${safeTag}」快捷操作">
                <button type="button" class="study-set-action-btn" data-set-action="practice" data-set-tag="${safeTag}">刷题</button>
                <button type="button" class="study-set-action-btn" data-set-action="review" data-set-tag="${safeTag}">复习</button>
                <button type="button" class="study-set-action-btn" data-set-action="exam" data-set-tag="${safeTag}">模拟</button>
                <button type="button" class="study-set-action-btn" data-set-action="share" data-set-tag="${safeTag}">分享</button>
                <button type="button" class="study-set-action-btn" data-set-action="export" data-set-tag="${safeTag}">导出</button>
              </div>
            </article>`;
          }).join("")}
        </div>
      </section>`
      : "";

    const homeEl = $("homeView");
    preserveContainerFocus(homeEl, () => {
      homeEl.innerHTML = `
      <nav class="course-switch" aria-label="切换题库">${Object.entries(courses).map(([id, item]) =>
        id === courseId ? `<span aria-current="page">${escapeHtml(item.name)}</span>`
          : `<a href="${escapeHtml(courseHref(id))}">${escapeHtml(item.name)}</a>`).join("")}</nav>
      <div class="home-header">
        <h1>${escapeHtml(DATA.meta.title)}</h1>
        ${st.excluded > 0 ? `<p class="home-sub">已排除 ${st.excluded} 道超纲 / 💩 题</p>` : ""}
        ${course.bilingual ? '<div class="lang-switch" id="homeLanguage" role="group" aria-label="题目语言"></div>' : ""}
        <div class="home-cta-row">
          <button id="homeContinueBtn" class="btn-primary">${lastQ && (st.done || memory.sessionUpdatedAt) ? `继续 · ${escapeHtml(resumeChapter)} · ${escapeHtml(resumeType)} ${lastQ.num}` : "刷题"}</button>
          <button id="homeReviewBtn" class="btn-secondary">复习 ${st.due}</button>
          <button id="homeWrongBtn" class="btn-secondary">错题 ${st.wrongBook}</button>
          <button id="homeNotesBtn" class="btn-secondary">笔记 ${st.notes}</button>
          <button id="homeExamBtn" class="btn-secondary">自测</button>
          <button id="homeExcludedBtn" class="btn-secondary">排除 ${st.excluded}</button>
          ${course.microscopyHref ? `<a id="homeMicroscopyBtn" class="btn-secondary" href="${escapeHtml(course.microscopyHref)}">标本识图</a>` : ""}
          <button id="homeMaterialsBtn" class="btn-secondary">资料</button>
        </div>
      </div>

      <div class="home-metrics">
        <div class="metric-box accent"><strong>${st.done} / ${st.total}</strong><span>进度</span></div>
        <div class="metric-box"><strong>${acc}</strong><span>正确率</span></div>
        <div class="metric-box bad"><strong>${st.wrongBook}</strong><span>错题</span></div>
        <div class="metric-box"><strong>${st.bookmarks} / ${st.notes}</strong><span>收藏 / 笔记</span></div>
      </div>
      ${studySetsHtml}

      <section class="home-analytics-grid" aria-label="学习数据分析">
        <div class="analytics-panel">
          <div class="analytics-panel-head">
            <div class="analytics-panel-title-wrap">
              <h2>7 天复习预测</h2>
              ${(memory.prefs && memory.prefs.examDate && typeof formatExamCountdown === "function") ? `<span class="exam-countdown-pill">${escapeHtml(formatExamCountdown(memory.prefs.examDate))}</span>` : ""}
            </div>
            <span class="analytics-panel-meta">${forecast.total} 题${(memory.prefs && memory.prefs.dailyReviewCap > 0) ? ` · 本轮上限 ${memory.prefs.dailyReviewCap}` : ""}</span>
          </div>
          <div class="home-srs-bar" role="group" aria-label="复习考期与节奏设置">
            <label class="home-srs-field">
              <span class="home-srs-label">考期</span>
              <input id="homeExamDateInput" class="home-srs-date" type="date" value="${escapeHtml((memory.prefs && memory.prefs.examDate) || "")}" aria-label="设置本学科考试日期" />
            </label>
            ${(memory.prefs && memory.prefs.examDate) ? `<button id="btnClearHomeExamDate" class="exam-date-clear" type="button" title="清除考试日期" aria-label="清除考试日期">×</button>` : ""}
            <label class="home-srs-field">
              <span class="home-srs-label">节奏</span>
              <select id="homeSrsPresetSelect" class="compact-select" aria-label="间隔复习节奏">
                <option value="standard"${(!memory.prefs || memory.prefs.srsPreset === "standard") ? " selected" : ""}>标准间隔</option>
                <option value="cram"${(memory.prefs && memory.prefs.srsPreset === "cram") ? " selected" : ""}>考前冲刺</option>
                <option value="examDate"${(memory.prefs && memory.prefs.srsPreset === "examDate") ? " selected" : ""}>考期自适应</option>
              </select>
            </label>
          </div>
          <div class="forecast-chart" role="list" aria-label="未来7天复习预测，总计${forecast.total}题">${forecastBarsHtml}</div>
        </div>

        <div class="analytics-panel">
          <div class="analytics-panel-head">
            <h2>题型正确率</h2>
            <span class="analytics-panel-meta">有效题型统计</span>
          </div>
          <div class="type-acc-list">${typeAccHtml}</div>
        </div>

        <div class="analytics-panel">
          <div class="analytics-panel-head weak-panel-head">
            <div class="analytics-panel-title-wrap">
              <h2>${showWeakSubtopics ? "薄弱子主题专项" : "薄弱章节专项"}</h2>
              <div class="weak-view-switch" role="group" aria-label="薄弱项维度切换">
                <button type="button" id="btnWeakView-subtopics" class="weak-view-btn${showWeakSubtopics ? " active" : ""}" data-weak-view="subtopics" aria-pressed="${showWeakSubtopics ? "true" : "false"}">薄弱子主题</button>
                <button type="button" id="btnWeakView-chapters" class="weak-view-btn${!showWeakSubtopics ? " active" : ""}" data-weak-view="chapters" aria-pressed="${!showWeakSubtopics ? "true" : "false"}">薄弱章节</button>
              </div>
            </div>
            ${weakPanelActionHtml}
          </div>
          ${weakPanelBodyHtml}
        </div>

        <div class="analytics-panel">
          <div class="analytics-panel-head">
            <h2>模拟自测记录</h2>
            ${examHistory.length > 5
              ? `<button type="button" id="btnToggleExamHistory" class="analytics-link-btn">${state.showAllExamHistory ? "收起" : `查看全部 (${examHistory.length})`}</button>`
              : `<span class="analytics-panel-meta">最近 ${examHistory.length} 次</span>`}
          </div>
          ${examHistoryHtml}
        </div>
      </section>

      <h2 class="home-section-title">全书章节进度</h2>
      <div class="home-part-list">${partsHtml}</div>
    `;

      languagePicker($("homeLanguage"));
      $("homeContinueBtn").addEventListener("click", () => {
        state.mode = memory.lastSession.mode && memory.lastSession.mode !== "exam" ? memory.lastSession.mode : "practice";
        state.chapter = memory.lastSession.chapter ?? 1;
        state.typeFilter = memory.lastSession.typeFilter || "all";
        state.statusFilter = memory.lastSession.statusFilter || "all";
        state.view = "quiz";
        syncFilterUI();
        rebuildListAndRender(false, memory.lastSession.questionId);
      });
      $("homeReviewBtn").addEventListener("click", () => switchMode("review", 0));
      $("homeWrongBtn").addEventListener("click", () => switchMode("wrong", 0));
      $("homeNotesBtn").addEventListener("click", () => switchMode("notes", 0));
      $("homeExamBtn").addEventListener("click", () => openExamSetup());
      $("homeExcludedBtn").addEventListener("click", () => switchMode("excluded", 0));
      $("homeMaterialsBtn")?.addEventListener("click", () => switchMode("materials"));
      $("btnHomeManageTags")?.addEventListener("click", e => {
        if (typeof openTagManagerDrawer === "function") {
          openTagManagerDrawer({ trigger: e.currentTarget });
        }
      });
      homeEl.querySelectorAll("[data-set-action]").forEach(btn => {
        btn.addEventListener("click", e => {
          const action = btn.dataset.setAction;
          const tag = btn.dataset.setTag;
          if (tag && action && typeof launchStudySetAction === "function") {
            launchStudySetAction(tag, action, e.currentTarget);
          }
        });
      });
      $("btnWeakExam")?.addEventListener("click", () => {
        state.exam.sourceMode = "preset";
        state.exam.scope = "weak";
        state.exam.chapters.clear();
        openExamSetup();
      });
      $("btnWeakSubtopicExam")?.addEventListener("click", () => {
        state.exam.sourceMode = "preset";
        state.exam.scope = "weakSubtopics";
        state.exam.chapters.clear();
        openExamSetup();
      });
      homeEl.querySelectorAll("[data-weak-view]").forEach(btn => {
        btn.addEventListener("click", () => {
          const next = btn.dataset.weakView === "chapters" ? "chapters" : "subtopics";
          if (state.homeWeakView === next) return;
          state.homeWeakView = next;
          renderHome(snap);
        });
      });
      homeEl.querySelectorAll("[data-drill-ch][data-drill-subtopic]").forEach(btn => {
        btn.addEventListener("click", () => {
          const ch = parseInt(btn.dataset.drillCh, 10);
          const st = btn.dataset.drillSubtopic || "";
          if (typeof drillChapterSubtopic === "function") drillChapterSubtopic(ch, st);
        });
      });
      homeEl.querySelectorAll("[data-expand-ch]").forEach(btn => {
        btn.addEventListener("click", () => {
          const ch = parseInt(btn.dataset.expandCh, 10);
          if (!(ch > 0)) return;
          if (!(state.expandedHomeChapters instanceof Set)) state.expandedHomeChapters = new Set();
          if (state.expandedHomeChapters.has(ch)) {
            state.expandedHomeChapters.delete(ch);
            renderHome(snap);
          } else {
            state.expandedHomeChapters.add(ch);
            if (typeof loader !== "undefined" && loader && !loader.isChapterLoaded(ch)) {
              renderHome(snap);
              loader.ensureChapter(ch).then(() => {
                if (state.view === "home") renderHome();
              }, reportQuestionLoadFailure);
            } else {
              renderHome(snap);
            }
          }
        });
      });
      $("btnToggleExamHistory")?.addEventListener("click", () => {
        state.showAllExamHistory = !state.showAllExamHistory;
        renderHome();
      });
      $("homeExamDateInput")?.addEventListener("change", e => {
        updateSrsExamDate(e.target.value, { fromHome: true });
      });
      $("btnClearHomeExamDate")?.addEventListener("click", () => {
        updateSrsExamDate("", { fromHome: true });
      });
      $("homeSrsPresetSelect")?.addEventListener("change", e => {
        updateSrsPreset(e.target.value, { fromHome: true });
      });
      homeEl.querySelectorAll("[data-weak-ch]").forEach(btn => {
        btn.addEventListener("click", () => {
          state.mode = "practice";
          state.chapter = parseInt(btn.dataset.weakCh, 10);
          state.typeFilter = "all";
          state.statusFilter = "all";
          state.view = "quiz";
          syncFilterUI();
          rebuildListAndRender(true);
        });
      });
      homeEl.querySelectorAll("[data-replay-exam]").forEach(btn => {
        btn.addEventListener("click", () => {
          const idx = parseInt(btn.dataset.replayExam, 10);
          const item = visibleExams[idx];
          if (item && typeof openExamHistoryScorecard === "function") {
            openExamHistoryScorecard(item);
          }
        });
      });
      homeEl.querySelectorAll("[data-retake-exam]").forEach(btn => {
        btn.addEventListener("click", () => {
          const idx = parseInt(btn.dataset.retakeExam, 10);
          const item = visibleExams[idx];
          if (item && Array.isArray(item.missedIds)) {
            startMissedRetake(item.missedIds);
          }
        });
      });
      const trendReadout = homeEl.querySelector?.(".exam-trend-readout");
      if (trendReadout) {
        const defaultTip = trendReadout.dataset.defaultTip || trendReadout.textContent;
        const points = homeEl.querySelectorAll(".exam-trend-point");
        const setActiveTip = tip => {
          trendReadout.textContent = tip || defaultTip;
        };
        points.forEach(pt => {
          pt.addEventListener("mouseenter", () => setActiveTip(pt.dataset.trendTip));
          pt.addEventListener("focus", () => setActiveTip(pt.dataset.trendTip));
          pt.addEventListener("mouseleave", () => setActiveTip(defaultTip));
          pt.addEventListener("blur", () => setActiveTip(defaultTip));
        });
      }
      homeEl.querySelectorAll("[data-home-ch]").forEach(btn => {
        btn.addEventListener("click", () => {
          state.mode = "practice";
          state.chapter = parseInt(btn.dataset.homeCh, 10);
          state.typeFilter = "all";
          state.statusFilter = "all";
          state.view = "quiz";
          syncFilterUI();
          rebuildListAndRender(true);
        });
      });
      homeEl.querySelectorAll("[data-ch-tag-oos]").forEach(btn => {
        btn.addEventListener("click", () => toggleChapterTag(parseInt(btn.dataset.chTagOos, 10), "outOfScope"));
      });
      homeEl.querySelectorAll("[data-ch-tag-poop]").forEach(btn => {
        btn.addEventListener("click", () => toggleChapterTag(parseInt(btn.dataset.chTagPoop, 10), "poop"));
      });
    });
  }

  function renderExamScoreTrendSvg(examHistory) {
    if (!Array.isArray(examHistory)) return "";
    const scored = [];
    for (let i = 0; i < examHistory.length && scored.length < 10; i++) {
      const it = examHistory[i];
      if (it && typeof it.score === "number" && Number.isFinite(it.score)) {
        scored.push(it);
      }
    }
    if (scored.length < 2) return "";
    const chrono = scored.reverse();
    const width = 400;
    const height = 104;
    const padLeft = 30;
    const padRight = 16;
    const padTop = 14;
    const padBottom = 14;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    let minScore = 100;
    let maxScore = 0;
    for (let i = 0; i < chrono.length; i++) {
      const sc = Math.max(0, Math.min(100, chrono[i].score));
      if (sc < minScore) minScore = sc;
      if (sc > maxScore) maxScore = sc;
    }
    const yMin = Math.max(0, Math.min(50, Math.floor((minScore - 5) / 5) * 5));
    const yMax = Math.min(100, Math.max(90, Math.ceil((maxScore + 5) / 5) * 5));
    const ySpan = Math.max(10, yMax - yMin);
    const yFor = val => {
      const clamped = Math.max(yMin, Math.min(yMax, val));
      return Number((padTop + ((yMax - clamped) / ySpan) * plotH).toFixed(1));
    };
    const xFor = idx => {
      if (chrono.length === 1) return padLeft + plotW / 2;
      return Number((padLeft + (idx / (chrono.length - 1)) * plotW).toFixed(1));
    };

    const y80 = yFor(80);
    const y60 = yFor(60);
    const pts = chrono.map((it, idx) => {
      const sc = Math.max(0, Math.min(100, it.score));
      const dt = formatExamDate(it.date);
      const scope = typeof it.scopeLabel === "string" && it.scopeLabel.trim()
        ? it.scopeLabel.trim()
        : "模拟试卷";
      const tip = `${dt.short} · ${scope} · ${it.score}分`;
      return {
        x: xFor(idx),
        y: yFor(sc),
        score: it.score,
        tip,
        isLatest: idx === chrono.length - 1,
      };
    });
    const polylinePoints = pts.map(p => `${p.x},${p.y}`).join(" ");
    const latest = pts[pts.length - 1];
    const ariaSummary = `模拟自测成绩趋势图，共 ${pts.length} 次已评分自测，最近一次 ${latest.tip}`;

    return `<div class="exam-trend-wrap">
      <div class="exam-trend-header">
        <span class="exam-trend-caption">成绩趋势（共 ${pts.length} 次）</span>
        <span class="exam-trend-readout" data-default-tip="${escapeHtml(latest.tip)}">${escapeHtml(latest.tip)}</span>
      </div>
      <svg class="exam-trend-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(ariaSummary)}">
        <line class="exam-trend-ref-line" x1="${padLeft}" x2="${width - padRight}" y1="${y80}" y2="${y80}"></line>
        <text class="exam-trend-ref-label" x="4" y="${Number((y80 + 3).toFixed(1))}">80</text>
        <line class="exam-trend-ref-line" x1="${padLeft}" x2="${width - padRight}" y1="${y60}" y2="${y60}"></line>
        <text class="exam-trend-ref-label" x="4" y="${Number((y60 + 3).toFixed(1))}">60</text>
        <polyline class="exam-trend-line" fill="none" points="${polylinePoints}"></polyline>
        ${pts.map(p => `
          <g class="exam-trend-point${p.isLatest ? " is-latest" : ""}" tabindex="0" role="img" aria-label="${escapeHtml(p.tip)}" data-trend-tip="${escapeHtml(p.tip)}">
            <title>${escapeHtml(p.tip)}</title>
            <circle class="exam-trend-hit" cx="${p.x}" cy="${p.y}" r="10"></circle>
            <circle class="exam-trend-dot" cx="${p.x}" cy="${p.y}" r="${p.isLatest ? 4 : 3.2}"></circle>
          </g>
        `).join("")}
      </svg>
    </div>`;
  }

  function openExamHistoryScorecard(item) {
    if (!item || typeof item !== "object") return;
    cancelAutoNext();
    stopExamTimer();
    state.lastExamSummary = item;
    state.examReplayMode = true;
    state.mode = "exam";
    state.view = "examResult";
    closeMobileDrawers();
    render();
  }

  // Render Exam Setup
  function openExamSetup() {
    guardExamLeave(() => {
      cancelAutoNext();
      if (loader && !loader.isAllLoaded()) {
        showToast("正在载入完整题库…");
        loader.ensureAll().then(() => openExamSetup(), reportQuestionLoadFailure);
        return;
      }
      stopExamTimer();
      state.examReplayMode = false;
      state.mode = "exam";
      state.view = "examSetup";
      render();
    });
  }

  function examTypeKeys() {
    return Object.keys(course.filters || {});
  }

  function isObjectiveExamKey(key) {
    const matched = QUESTIONS.filter(q => key === q.type || key === q.subType);
    return matched.length > 0 && matched.every(q => q.type === "mcq");
  }

  function examMatchesTypes(q, types) {
    return !types || !types.size || types.has(q.type) || types.has(q.subType);
  }

  function initExamTypes() {
    if (state.exam.types !== null) return;
    const defaults = examTypeKeys().filter(isObjectiveExamKey);
    state.exam.types = new Set(defaults.length ? defaults : ["mcq"]);
  }

  function getSingleSelectedExamChapter(opts = {}) {
    const mode = opts.sourceMode || state.exam.sourceMode || "preset";
    if (mode === "chapters") {
      if (opts.ignoreChapters || state.exam.chapters.size !== 1) return 0;
      for (const ch of state.exam.chapters) return ch;
      return 0;
    }
    const scope = state.exam.scope || "";
    if (scope.startsWith("ch:")) {
      const ch = parseInt(scope.replace("ch:", ""), 10);
      return Number.isInteger(ch) && ch > 0 ? ch : 0;
    }
    return 0;
  }

  function buildExamPool(opts = {}) {
    const types = state.exam.types;
    let pool = QUESTIONS.filter(q => examMatchesTypes(q, types));
    const mode = opts.sourceMode || state.exam.sourceMode || "preset";
    if (mode === "chapters") {
      pool = pool.filter(q => !isExcluded(q));
      if (!opts.ignoreChapters) {
        if (state.exam.chapters.size === 0) return [];
        pool = pool.filter(q => state.exam.chapters.has(q.chapter));
      }
      if (!opts.ignoreSubtopics && !opts.ignoreChapters) {
        if (state.exam.chapters.size === 1) {
          const singleCh = getSingleSelectedExamChapter(opts);
          const stFilter = singleCh > 0 ? getChapterSubtopicFilter(singleCh) : null;
          if (stFilter && hasActiveSubtopicFilter(stFilter)) {
            pool = pool.filter(q => matchesSubtopicFilter(q, stFilter));
          }
        } else if (state.exam.chapters.size >= 2 && state.exam.multiSubtopics instanceof Set && state.exam.multiSubtopics.size > 0) {
          pool = pool.filter(q => {
            const st = typeof q.subtopic === "string" ? q.subtopic.trim() : "";
            return st && state.exam.multiSubtopics.has(`${q.chapter}::${st}`);
          });
        }
      }
      return pool;
    }
    const scope = state.exam.scope;
    if (scope === "excluded") {
      pool = pool.filter(q => isExcluded(q));
    } else if (scope === "outOfScope") {
      pool = pool.filter(q => hasEffectiveTag(q, "outOfScope"));
    } else if (scope === "poop") {
      pool = pool.filter(q => hasEffectiveTag(q, "poop"));
    } else {
      pool = pool.filter(q => !isExcluded(q));
      if (scope.startsWith("part")) {
        const pNum = parseInt(scope.replace("part", ""), 10);
        const chSet = new Set(CHAPTERS.filter(c => c.part === pNum).map(c => c.chapter));
        pool = pool.filter(q => chSet.has(q.chapter));
      } else if (scope.startsWith("ch:")) {
        const ch = parseInt(scope.replace("ch:", ""), 10);
        pool = pool.filter(q => q.chapter === ch);
        if (!opts.ignoreSubtopics) {
          const stFilter = getChapterSubtopicFilter(ch);
          if (hasActiveSubtopicFilter(stFilter)) {
            pool = pool.filter(q => matchesSubtopicFilter(q, stFilter));
          }
        }
      } else if (scope === "wrong") {
        pool = pool.filter(q => isActiveWrong(getRec(q.id)));
      } else if (scope === "weak") {
        const weakSet = new Set(computeWeakChapters(5).map(c => c.chapter));
        pool = pool.filter(q => weakSet.has(q.chapter));
      } else if (scope === "weakSubtopics") {
        const weakStSet = new Set(computeWeakSubtopics(5).map(item => `${item.chapter}::${item.subtopic}`));
        pool = pool.filter(q => {
          const st = typeof q.subtopic === "string" ? q.subtopic.trim() : "";
          return st && weakStSet.has(`${q.chapter}::${st}`);
        });
      } else if (scope.startsWith("tag:")) {
        const tagName = scope.slice(4);
        pool = pool.filter(q => {
          const r = getRec(q.id);
          return Array.isArray(r.tags) && r.tags.includes(tagName);
        });
      }
    }
    return pool;
  }

  function examTargetSize(poolLength, customSize) {
    const custom = parseInt(customSize ?? state.exam.customSize, 10);
    if (Number.isFinite(custom) && custom > 0) return Math.min(custom, poolLength);
    return state.exam.size > 0 ? Math.min(state.exam.size, poolLength) : poolLength;
  }

  function getExamSourceSummary() {
    if (state.exam.sourceMode === "chapters") {
      const n = state.exam.chapters.size;
      if (n === 1) {
        const singleCh = getSingleSelectedExamChapter();
        const stFilter = singleCh > 0 ? getChapterSubtopicFilter(singleCh) : null;
        if (hasActiveSubtopicFilter(stFilter)) return "自选 1 个章节（子主题筛选）";
      } else if (n >= 2 && state.exam.multiSubtopics instanceof Set && state.exam.multiSubtopics.size > 0) {
        return `自选 ${n} 个章节（已选 ${state.exam.multiSubtopics.size} 个子主题）`;
      }
      return n > 0 ? `自选 ${n} 个章节` : "未选章节";
    }
    const scope = state.exam.scope;
    if (scope === "all") return "全书范围";
    if (scope === "weakSubtopics") return "薄弱子主题专项";
    if (scope === "weak") return "薄弱章节专项";
    if (scope === "wrong") return "错题本专项重测";
    if (scope === "excluded") return "仅抽「超纲 / 💩」";
    if (scope === "outOfScope") return "仅抽「超纲」";
    if (scope === "poop") return "仅抽「💩」";
    if (scope.startsWith("part")) {
      const pNum = parseInt(scope.replace("part", ""), 10);
      return course.parts[pNum - 1] || `第 ${pNum} 部分`;
    }
    if (scope.startsWith("ch:")) {
      const ch = parseInt(scope.replace("ch:", ""), 10);
      const item = CHAPTER_MAP.get(ch);
      const shortTitle = course.chapterShortTitle || (c => c.title);
      const baseTitle = item ? shortTitle(item) : `第 ${ch} 章`;
      const stFilter = getChapterSubtopicFilter(ch);
      return hasActiveSubtopicFilter(stFilter) ? `${baseTitle}（子主题筛选）` : baseTitle;
    }
    if (scope.startsWith("tag:")) {
      return `自定义标签：${scope.slice(4)}`;
    }
    return "全书范围";
  }

  function computeExamPreview(pool) {
    const avail = pool.length;
    const target = examTargetSize(avail);
    let objPool = 0;
    for (let i = 0; i < avail; i++) {
      if (pool[i].type === "mcq") objPool++;
    }
    const subjPool = avail - objPool;
    const isMixedSample = avail > target && objPool > 0 && subjPool > 0;
    let objDisplay = 0;
    let subjDisplay = 0;
    if (avail === 0 || target === 0) {
      objDisplay = 0;
      subjDisplay = 0;
    } else if (subjPool === 0) {
      objDisplay = target;
      subjDisplay = 0;
    } else if (objPool === 0) {
      objDisplay = 0;
      subjDisplay = target;
    } else if (target === avail) {
      objDisplay = objPool;
      subjDisplay = subjPool;
    } else {
      objDisplay = Math.round((target * objPool) / avail);
      subjDisplay = target - objDisplay;
    }
    const prefix = isMixedSample ? "约 " : "";
    let note = "";
    if (avail === 0) {
      note = state.exam.sourceMode === "chapters" && state.exam.chapters.size === 0
        ? "请先勾选至少 1 个章节后再开始组卷。"
        : "当前范围与题型组合暂无可用题目，请调整筛选条件。";
    } else if (objPool === 0) {
      note = "本卷全为主观题，交卷后显示「待自评」，复盘修改自评自动重算得分";
    } else if (subjPool === 0) {
      note = "本卷全为客观题，交卷后自动评分并将错题收录进错题本。";
    } else {
      note = `客观题交卷后自动评分，主观题在复盘时对照参考答案自评并实时重算综合得分。`;
    }
    return {
      sourceLabel: getExamSourceSummary(),
      avail,
      target,
      objPool,
      subjPool,
      objText: `${prefix}${objDisplay} 题`,
      subjText: `${prefix}${subjDisplay} 题`,
      note,
      subjectiveOnly: avail > 0 && objPool === 0,
    };
  }

  function updateExamPreviewDOM(pool) {
    const p = computeExamPreview(pool);
    const set = (id, text) => {
      const el = $(id);
      if (el) el.textContent = text;
    };
    set("examPreviewSource", p.sourceLabel);
    set("examPreviewAvail", `${p.avail} 题`);
    set("examPreviewTarget", `${p.target} 题`);
    set("examPreviewObj", p.objText);
    set("examPreviewSubj", p.subjText);
    set("examPreviewAnswerMode", getExamAnswerMode() === "perQuestion" ? "每题即时核对" : "交卷后统一显示");
    set("examPreviewNote", p.note);
    const noteEl = $("examPreviewNote");
    if (noteEl) noteEl.classList.toggle("is-warn", p.avail === 0);
    const hintEl = $("examSizeHint");
    if (hintEl) hintEl.textContent = p.avail > 0 ? `可输入 1–${p.avail} 之间的题数，留空则使用上方预设` : "当前暂无可用题目，请先调整来源或题型";
    const poolInfo = $("examPoolInfo");
    if (poolInfo) {
      poolInfo.innerHTML = `客观题 <b>${p.objText}</b> · 主观自评 <b>${p.subjText}</b>${p.avail > p.target ? "（随机抽取）" : ""}`;
    }
    const startBtn = $("btnStartExam");
    if (startBtn) startBtn.disabled = p.avail === 0;
    const printBtn = $("btnPrintExamPaper");
    if (printBtn) printBtn.disabled = p.avail === 0;
  }

  function syncExamPreview() {
    updateExamPreviewDOM(buildExamPool());
    const text = ($("examPoolInfo")?.textContent || "").replace(/\s+/g, " ").trim();
    if (lastExamPoolText !== null && text && text !== lastExamPoolText) {
      window.LiveAnnouncer?.announce(text, "polite");
    }
    lastExamPoolText = text;
  }

  function updateExamChapterSelectionDOM() {
    const picks = $("examChapterPicks");
    if (picks) {
      picks.querySelectorAll("input[data-exam-ch]").forEach(input => {
        const checked = state.exam.chapters.has(parseInt(input.dataset.examCh, 10));
        input.checked = checked;
        const label = input.closest(".exam-pick");
        if (label) label.classList.toggle("checked", checked);
      });
    }
    const count = $("examChaptersCount");
    if (count) count.textContent = state.exam.chapters.size ? `已选 ${state.exam.chapters.size} 个章节` : "请勾选至少 1 个章节";
    syncExamPreview();
  }

  function getExamAnswerMode() {
    return memory.prefs.examAnswerMode === "perQuestion" ? "perQuestion" : "afterSubmit";
  }

  function isExamInstantCheck() {
    return state.mode === "exam" && state.exam.active && state.exam.answerMode === "perQuestion";
  }

  function syncExamAnswerModeUI() {
    const mode = getExamAnswerMode();
    const switchEl = $("examAnswerModeSwitch");
    if (switchEl) {
      switchEl.querySelectorAll("button[data-answer-mode]").forEach(btn => {
        const active = btn.dataset.answerMode === mode;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-pressed", String(active));
      });
    }
    const hint = $("examAnswerModeHint");
    if (hint) {
      hint.textContent = mode === "perQuestion"
        ? "单选 / 判断选完即显示正误与解析；多选与主观题可点「核对本题 / 显示答案」即时核对，交卷后统一评分复盘。"
        : "作答期间不显示答案，交卷后统一评分并逐题复盘。";
    }
    const previewEl = $("examPreviewAnswerMode");
    if (previewEl) previewEl.textContent = mode === "perQuestion" ? "每题即时核对" : "交卷后统一显示";
    const autoNextRow = $("examAutoNextRow");
    if (autoNextRow) autoNextRow.classList.toggle("hidden", mode !== "perQuestion");
    const autoNextBtn = $("btnExamAutoNextOnCorrect");
    if (autoNextBtn) autoNextBtn.setAttribute("aria-checked", String(!!memory.prefs.examAutoNextOnCorrect));
    const delayLabel = $("examAutoNextDelayLabel");
    if (delayLabel) delayLabel.textContent = (getAutoNextDelayMs() / 1000).toFixed(1);
  }

  function renderExamSetup() {
    const stage = $("mainStage");
    const prevStageScroll = stage ? stage.scrollTop : 0;
    const prevPicksScroll = $("examChapterPicks") ? $("examChapterPicks").scrollTop : 0;
    initExamTypes();
    const types = state.exam.types;
    const typeMatched = QUESTIONS.filter(q => examMatchesTypes(q, types));
    const activeTypeMatched = typeMatched.filter(q => !isExcluded(q));
    const excludedCount = typeMatched.length - activeTypeMatched.length;
    const oosCount = typeMatched.filter(q => hasEffectiveTag(q, "outOfScope")).length;
    const poopCount = typeMatched.filter(q => hasEffectiveTag(q, "poop")).length;
    const wrongCount = activeTypeMatched.filter(q => isActiveWrong(getRec(q.id))).length;
    const weakChapters = computeWeakChapters(5);
    const weakChSet = new Set(weakChapters.map(c => c.chapter));
    const weakCount = activeTypeMatched.filter(q => weakChSet.has(q.chapter)).length;
    const weakSubtopics = computeWeakSubtopics(5);
    const weakStSet = new Set(weakSubtopics.map(item => `${item.chapter}::${item.subtopic}`));
    const weakSubtopicCount = activeTypeMatched.filter(q => {
      const st = typeof q.subtopic === "string" ? q.subtopic.trim() : "";
      return st && weakStSet.has(`${q.chapter}::${st}`);
    }).length;
    if (state.exam.multiSubtopics instanceof Set && state.exam.multiSubtopics.size > 0) {
      for (const key of Array.from(state.exam.multiSubtopics)) {
        const sep = key.indexOf("::");
        const ch = sep > 0 ? parseInt(key.slice(0, sep), 10) : 0;
        if (!state.exam.chapters.has(ch)) state.exam.multiSubtopics.delete(key);
      }
    }
    const chapterCounts = new Map();
    const customTagCounts = new Map();
    activeTypeMatched.forEach(q => {
      chapterCounts.set(q.chapter, (chapterCounts.get(q.chapter) || 0) + 1);
      const r = getRec(q.id);
      if (Array.isArray(r.tags)) {
        for (let i = 0; i < r.tags.length; i++) {
          const t = r.tags[i];
          if (t) customTagCounts.set(t, (customTagCounts.get(t) || 0) + 1);
        }
      }
    });
    const customTagEntries = [...customTagCounts.entries()]
      .sort((a, b) => (b[1] - a[1]) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

    const validScopes = new Set([
      "all",
      ...(weakSubtopics.length > 0 ? ["weakSubtopics"] : []),
      ...(weakChapters.length > 0 ? ["weak"] : []),
      "wrong",
      ...course.parts.map((_, index) => `part${index + 1}`),
      ...customTagEntries.map(([t]) => `tag:${t}`),
      ...(excludedCount > 0 ? ["excluded"] : []),
      ...(oosCount > 0 ? ["outOfScope"] : []),
      ...(poopCount > 0 ? ["poop"] : []),
      ...CHAPTERS.map(c => `ch:${c.chapter}`),
    ]);
    if (!validScopes.has(state.exam.scope)) state.exam.scope = "all";

    const pool = buildExamPool();
    const preview = computeExamPreview(pool);
    const typeKeys = examTypeKeys();
    const allTypesActive = !types.size || types.size === typeKeys.length;
    const customActive = /^[1-9]\d*$/.test(state.exam.customSize);
    const shortTitle = course.chapterShortTitle || (c => c.title);
    const isChaptersMode = state.exam.sourceMode === "chapters";

    const scopeOpts = [
      `<option value="all">全书范围（${activeTypeMatched.length} 题）</option>`,
      ...(weakSubtopics.length > 0 ? [`<option value="weakSubtopics">薄弱子主题专项（前 ${weakSubtopics.length} 项 · ${weakSubtopicCount} 题）</option>`] : []),
      ...(weakChapters.length > 0 ? [`<option value="weak">薄弱章节专项（前 ${weakChapters.length} 章 · ${weakCount} 题）</option>`] : []),
      ...course.parts.map((label, index) => `<option value="part${index + 1}">${escapeHtml(label)}</option>`),
      `<option value="wrong">错题本专项重测（${wrongCount} 题）</option>`,
      ...customTagEntries.map(([t, cnt]) => `<option value="tag:${escapeHtml(t)}">自定义标签：${escapeHtml(t)}（${cnt} 题）</option>`),
      ...(excludedCount > 0 ? [`<option value="excluded">专项自测：仅抽「超纲 / 💩」（${excludedCount} 题）</option>`] : []),
      ...(oosCount > 0 ? [`<option value="outOfScope">专项自测：仅抽「超纲」（${oosCount} 题）</option>`] : []),
      ...(poopCount > 0 ? [`<option value="poop">专项自测：仅抽「💩」（${poopCount} 题）</option>`] : []),
      ...CHAPTERS.map(c => {
        const lbl = chapterTagLabel(c.chapter);
        const cnt = chapterCounts.get(c.chapter) || 0;
        return `<option value="ch:${c.chapter}">${escapeHtml(c.title)}（${lbl ? `已标${lbl} · ` : ""}${cnt} 题）</option>`;
      }),
    ].join("");

    const byPart = new Map();
    CHAPTERS.forEach(c => {
      if (!byPart.has(c.part)) byPart.set(c.part, { title: c.partTitle, items: [] });
      byPart.get(c.part).items.push(c);
    });
    const chapterPicks = [...byPart.entries()].map(([part, group]) => `
      <div class="exam-pick-group">
        <div class="exam-pick-part">${escapeHtml(group.title || `第 ${part} 部分`)}</div>
        <div class="exam-pick-items">
          ${group.items.map(c => {
            const checked = state.exam.chapters.has(c.chapter);
            return `<label class="exam-pick${checked ? " checked" : ""}"><input type="checkbox" data-exam-ch="${c.chapter}"${checked ? " checked" : ""} /><span>${escapeHtml(shortTitle(c))}</span><em>${chapterCounts.get(c.chapter) || 0} 题</em></label>`;
          }).join("")}
        </div>
      </div>
    `).join("");

    const typePills = [
      `<button type="button" class="chip${allTypesActive ? " active" : ""}" data-exam-type="all" aria-pressed="${allTypesActive ? "true" : "false"}">全部题型</button>`,
      ...typeKeys.map(key => {
        const selected = !allTypesActive && types.has(key);
        return `<button type="button" class="chip${selected ? " active" : ""}" data-exam-type="${escapeHtml(key)}" aria-pressed="${selected ? "true" : "false"}">${escapeHtml(course.filters[key])}${isObjectiveExamKey(key) ? "" : " · 自评"}</button>`;
      }),
    ].join("");

    const singleExamCh = getSingleSelectedExamChapter();
    const singleExamSubtopics = singleExamCh > 0 ? getChapterSubtopics(singleExamCh) : [];
    let examSubtopicHtml = "";
    if (singleExamCh > 0 && singleExamSubtopics.length > 0) {
      const stFilter = getChapterSubtopicFilter(singleExamCh);
      const baseExamPool = buildExamPool({ ignoreSubtopics: true });
      const stCounts = new Map();
      baseExamPool.forEach(q => {
        const st = typeof q.subtopic === "string" ? q.subtopic.trim() : "";
        if (st) stCounts.set(st, (stCounts.get(st) || 0) + 1);
      });
      examSubtopicHtml = `
            <fieldset id="examSubtopicsRow" class="form-row">
              <legend>本章子主题筛选（可选）</legend>
              <div id="examSubtopicFilterBar" class="subtopic-filter-bar is-exam-setup" data-exam-subtopic-ch="${singleExamCh}">
                ${buildSubtopicFilterBarHtml(singleExamCh, singleExamSubtopics, stFilter, stCounts, baseExamPool.length, pool.length)}
              </div>
            </fieldset>`;
    } else if (isChaptersMode && state.exam.chapters.size >= 2) {
      const baseExamPool = buildExamPool({ ignoreSubtopics: true });
      const stCounts = new Map();
      baseExamPool.forEach(q => {
        const st = typeof q.subtopic === "string" ? q.subtopic.trim() : "";
        if (st) {
          const k = `${q.chapter}::${st}`;
          stCounts.set(k, (stCounts.get(k) || 0) + 1);
        }
      });
      const selectedChs = Array.from(state.exam.chapters).sort((a, b) => a - b);
      const selectedSet = state.exam.multiSubtopics instanceof Set ? state.exam.multiSubtopics : new Set();
      const activeCount = selectedSet.size;
      const groupsHtml = selectedChs.map(chNum => {
        const sts = getChapterSubtopics(chNum);
        if (!sts.length) return "";
        const chObj = CHAPTER_MAP.get(chNum);
        const chTitle = chObj ? shortTitle(chObj) : `第 ${chNum} 章`;
        const chipsHtml = sts.map(st => {
          const key = `${chNum}::${st}`;
          const cnt = stCounts.get(key) || 0;
          const isSelected = selectedSet.has(key);
          const stateCls = isSelected ? "include" : "neutral";
          const ariaLabel = `${chTitle} ${st}，${cnt} 题，${isSelected ? "已选" : "未选"}`;
          return `<button type="button" class="subtopic-chip is-${stateCls}" data-exam-multi-st="${escapeHtml(key)}" aria-pressed="${isSelected ? "true" : "false"}" aria-label="${escapeHtml(ariaLabel)}">${isSelected ? `<span class="subtopic-chip-mark" aria-hidden="true">✓</span>` : ""}<span class="subtopic-chip-label">${escapeHtml(st)}</span><span class="subtopic-chip-count">${cnt}</span></button>`;
        }).join("");
        return `<div class="exam-multi-subtopic-group">
          <div class="exam-multi-subtopic-title">${escapeHtml(chTitle)}</div>
          <div class="subtopic-chips" role="group" aria-label="${escapeHtml(chTitle)}子主题">${chipsHtml}</div>
        </div>`;
      }).filter(Boolean).join("");
      if (groupsHtml) {
        const summaryText = activeCount > 0
          ? `已选 ${activeCount} 项 · 匹配 ${pool.length} / ${baseExamPool.length} 题`
          : `共 ${baseExamPool.length} 题（未选则包含全部子主题）`;
        examSubtopicHtml = `
            <fieldset id="examSubtopicsRow" class="form-row">
              <legend>跨章子主题筛选（可选）</legend>
              <div id="examMultiSubtopicBar" class="subtopic-filter-bar is-exam-setup">
                <div class="subtopic-bar-head">
                  <span class="subtopic-bar-title">按章节选择子主题</span>
                  <span class="subtopic-summary${pool.length === 0 && activeCount > 0 ? " is-zero" : ""}" role="status" aria-live="polite">${escapeHtml(summaryText)}</span>
                  ${activeCount > 0 ? `<button type="button" class="subtopic-clear-btn" data-exam-multi-st-clear="true" aria-label="清空跨章子主题筛选">清空</button>` : ""}
                </div>
                <div class="exam-multi-subtopic-groups">${groupsHtml}</div>
              </div>
            </fieldset>`;
      }
    }

    const examSetupEl = $("examSetupView");
    preserveContainerFocus(examSetupEl, () => {
      examSetupEl.innerHTML = `
      <div class="panel-card">
        <div class="exam-setup-header">
          <h1>模拟自测</h1>
          <p class="panel-desc">自由组合章节、题型与题量随机组卷；客观题交卷后自动评分，主观题在复盘时对照参考答案自评，错题自动收录进错题本。${course.multiSelectLabel ? "多选题必须完全选对才得分。" : ""}</p>
          ${excludedCount > 0 ? `<p class="excluded-note">当前已自动排除 ${excludedCount} 道「超纲 / 💩」题；如需专项练习，可在「按预设范围」中单独选择。</p>` : ""}
        </div>

        <div class="exam-setup-layout">
          <div class="exam-setup-config">
            <fieldset class="form-row">
              <legend>抽题来源</legend>
              <div id="examSourceSwitch" class="exam-source-switch" role="group" aria-label="抽题来源模式">
                <button type="button" class="exam-source-btn${!isChaptersMode ? " active" : ""}" data-source-mode="preset" aria-pressed="${!isChaptersMode}">按预设范围</button>
                <button type="button" class="exam-source-btn${isChaptersMode ? " active" : ""}" data-source-mode="chapters" aria-pressed="${isChaptersMode}">按自选章节</button>
              </div>
            </fieldset>

            <div id="examPresetRow" class="form-row${isChaptersMode ? " hidden" : ""}">
              <label for="examScopeSelect">预设范围</label>
              <select id="examScopeSelect" class="form-select">${scopeOpts}</select>
            </div>

            <fieldset id="examChaptersRow" class="form-row${isChaptersMode ? "" : " hidden"}">
              <legend>自选章节</legend>
              <div class="exam-picks-head">
                <span id="examChaptersCount" class="exam-picks-count">${state.exam.chapters.size ? `已选 ${state.exam.chapters.size} 个章节` : "请勾选至少 1 个章节"}</span>
                <div class="exam-picks-actions">
                  <button type="button" class="chip" id="btnExamChAll">全选</button>
                  <button type="button" class="chip" id="btnExamChNone">清空</button>
                </div>
              </div>
              <div id="examChapterPicks" class="exam-picks">${chapterPicks}</div>
            </fieldset>${examSubtopicHtml}

            <fieldset class="form-row">
              <legend>题型（可多选）</legend>
              <div class="option-pills" id="examTypePills">${typePills}</div>
            </fieldset>

            <fieldset class="form-row">
              <legend>题目数量</legend>
              <div class="option-pills" id="examSizePills">
                <button type="button" class="chip${!customActive && state.exam.size === 20 ? " active" : ""}" data-size="20" aria-pressed="${!customActive && state.exam.size === 20 ? "true" : "false"}">20 题</button>
                <button type="button" class="chip${!customActive && state.exam.size === 50 ? " active" : ""}" data-size="50" aria-pressed="${!customActive && state.exam.size === 50 ? "true" : "false"}">50 题</button>
                <button type="button" class="chip${!customActive && state.exam.size === 100 ? " active" : ""}" data-size="100" aria-pressed="${!customActive && state.exam.size === 100 ? "true" : "false"}">100 题</button>
                <button type="button" class="chip${!customActive && state.exam.size === 0 ? " active" : ""}" data-size="0" aria-pressed="${!customActive && state.exam.size === 0 ? "true" : "false"}">全部</button>
              </div>
              <div class="exam-custom-size">
                <input id="examSizeInput" type="number" min="1" max="999" inputmode="numeric" value="${escapeHtml(state.exam.customSize)}" placeholder="自定义题数" aria-label="自定义题目数量" />
                <span id="examSizeHint" class="muted-small">${preview.avail > 0 ? `可输入 1–${preview.avail} 之间的题数，留空则使用上方预设` : "当前暂无可用题目，请先调整来源或题型"}</span>
              </div>
            </fieldset>

            <fieldset class="form-row">
              <legend>答案核对方式</legend>
              <div id="examAnswerModeSwitch" class="exam-source-switch" role="group" aria-label="答案核对方式">
                <button type="button" class="exam-source-btn${getExamAnswerMode() === "afterSubmit" ? " active" : ""}" data-answer-mode="afterSubmit" aria-pressed="${getExamAnswerMode() === "afterSubmit"}">交卷后统一显示答案</button>
                <button type="button" class="exam-source-btn${getExamAnswerMode() === "perQuestion" ? " active" : ""}" data-answer-mode="perQuestion" aria-pressed="${getExamAnswerMode() === "perQuestion"}">做完每题即时核对</button>
              </div>
              <p id="examAnswerModeHint" class="muted-small"></p>
            </fieldset>

            <div id="examAutoNextRow" class="form-row exam-shuffle-row${getExamAnswerMode() === "perQuestion" ? "" : " hidden"}">
              <button id="btnExamAutoNextOnCorrect" class="auto-next-switch exam-shuffle-switch" type="button" role="switch" aria-checked="${!!memory.prefs.examAutoNextOnCorrect}" title="即时核对模式下答对后自动进入下一题，间隔沿用设置中的自动跳题时间">
                <span class="auto-next-content">
                  <svg class="auto-next-track" width="38" height="22" viewBox="0 0 38 22" aria-hidden="true" focusable="false">
                    <rect width="38" height="22" rx="11" />
                    <circle cx="11" cy="11" r="8" />
                  </svg>
                  <span>答对后自动跳到下一题（间隔 <span id="examAutoNextDelayLabel">${(getAutoNextDelayMs() / 1000).toFixed(1)}</span> 秒，沿用设置中的跳题速度）</span>
                </span>
              </button>
            </div>

            <div class="form-row exam-shuffle-row">
              <button id="btnExamShuffleOptions" class="auto-next-switch exam-shuffle-switch" type="button" role="switch" aria-checked="${memory.prefs.shuffleOptions ? "true" : "false"}" title="模拟自测时随机打乱选择题选项顺序（自动保护判断题与位置依赖选项）">
                <span class="auto-next-content">
                  <svg class="auto-next-track" width="38" height="22" viewBox="0 0 38 22" aria-hidden="true" focusable="false">
                    <rect width="38" height="22" rx="11" />
                    <circle cx="11" cy="11" r="8" />
                  </svg>
                  <span>选项乱序（自动保护判断题与位置依赖选项）</span>
                </span>
              </button>
            </div>
          </div>

          <aside id="examPreviewPanel" class="exam-preview-panel" aria-label="组卷预览">
            <h2 class="exam-preview-title">组卷预览</h2>
            <dl class="exam-preview-list">
              <div class="exam-preview-row">
                <dt>抽题来源</dt>
                <dd id="examPreviewSource">${escapeHtml(preview.sourceLabel)}</dd>
              </div>
              <div class="exam-preview-row">
                <dt>可用题库</dt>
                <dd id="examPreviewAvail">${preview.avail} 题</dd>
              </div>
              <div class="exam-preview-row">
                <dt>本次抽题</dt>
                <dd id="examPreviewTarget" class="accent">${preview.target} 题</dd>
              </div>
              <div class="exam-preview-row">
                <dt>客观题自动评分</dt>
                <dd id="examPreviewObj">${preview.objText}</dd>
              </div>
              <div class="exam-preview-row">
                <dt>主观题复盘自评</dt>
                <dd id="examPreviewSubj">${preview.subjText}</dd>
              </div>
              <div class="exam-preview-row">
                <dt>答案核对</dt>
                <dd id="examPreviewAnswerMode">${getExamAnswerMode() === "perQuestion" ? "每题即时核对" : "交卷后统一显示"}</dd>
              </div>
            </dl>
            <p id="examPoolInfo" class="exam-pool-info">客观题 <b>${preview.objText}</b> · 主观自评 <b>${preview.subjText}</b>${preview.avail > preview.target ? "（随机抽取）" : ""}</p>
            <div id="examPreviewNote" class="exam-preview-note${preview.avail === 0 ? " is-warn" : ""}">${escapeHtml(preview.note)}</div>
            <button id="btnStartExam" class="btn-primary exam-start-btn"${preview.avail === 0 ? " disabled" : ""}>开始自测</button>
            <button id="btnPrintExamPaper" class="btn-secondary exam-print-btn" type="button"${preview.avail === 0 ? " disabled" : ""}>打印模拟试卷 / PDF</button>
          </aside>
        </div>
      </div>
    `;

      syncExamPreview();

      $("examSourceSwitch").addEventListener("click", e => {
        const btn = e.target.closest("button[data-source-mode]");
        if (!btn) return;
        const next = btn.dataset.sourceMode;
        if (next !== "preset" && next !== "chapters") return;
        if (state.exam.sourceMode === next) return;
        state.exam.sourceMode = next;
        renderExamSetup();
      });
      $("examScopeSelect").value = state.exam.scope;
      $("examScopeSelect").addEventListener("change", e => {
        state.exam.scope = e.target.value;
        renderExamSetup();
      });
      $("btnExamChAll").addEventListener("click", () => {
        state.exam.chapters = new Set(CHAPTERS.map(c => c.chapter));
        renderExamSetup();
      });
      $("btnExamChNone").addEventListener("click", () => {
        state.exam.chapters.clear();
        state.exam.multiSubtopics.clear();
        renderExamSetup();
      });
      $("examChapterPicks").addEventListener("change", e => {
        const input = e.target.closest("input[data-exam-ch]");
        if (!input) return;
        const ch = parseInt(input.dataset.examCh, 10);
        if (input.checked) state.exam.chapters.add(ch);
        else state.exam.chapters.delete(ch);
        renderExamSetup();
      });
      $("examMultiSubtopicBar")?.addEventListener("click", e => {
        const clearBtn = e.target.closest("button[data-exam-multi-st-clear]");
        if (clearBtn) {
          state.exam.multiSubtopics.clear();
          renderExamSetup();
          return;
        }
        const chipBtn = e.target.closest("button[data-exam-multi-st]");
        if (chipBtn) {
          const key = chipBtn.dataset.examMultiSt;
          if (!key) return;
          if (state.exam.multiSubtopics.has(key)) state.exam.multiSubtopics.delete(key);
          else state.exam.multiSubtopics.add(key);
          renderExamSetup();
        }
      });
      $("examSubtopicFilterBar")?.addEventListener("click", e => {
        const host = e.currentTarget;
        const ch = parseInt(host.dataset.examSubtopicCh, 10);
        if (!(ch > 0)) return;
        const modeBtn = e.target.closest("button[data-subtopic-mode]");
        if (modeBtn) {
          setChapterSubtopicMode(ch, modeBtn.dataset.subtopicMode);
          return;
        }
        const clearBtn = e.target.closest("button[data-subtopic-clear]");
        if (clearBtn) {
          clearChapterSubtopicFilter(ch);
          return;
        }
        const chipBtn = e.target.closest("button[data-subtopic]");
        if (chipBtn) {
          toggleChapterSubtopic(ch, chipBtn.dataset.subtopic);
        }
      });
      $("examTypePills").addEventListener("click", e => {
        const btn = e.target.closest("button[data-exam-type]");
        if (!btn) return;
        const key = btn.dataset.examType;
        if (key === "all") {
          state.exam.types = new Set();
        } else {
          if (allTypesActive) {
            state.exam.types = new Set([key]);
          } else if (state.exam.types.has(key)) {
            if (state.exam.types.size === 1) {
              showToast("至少保留一种题型；如需全选请点击「全部题型」");
              return;
            }
            state.exam.types.delete(key);
          } else {
            state.exam.types.add(key);
          }
          if (state.exam.types.size === typeKeys.length) state.exam.types = new Set();
        }
        renderExamSetup();
      });
      $("examSizePills").addEventListener("click", e => {
        const btn = e.target.closest("button[data-size]");
        if (!btn) return;
        state.exam.size = parseInt(btn.dataset.size, 10);
        state.exam.customSize = "";
        renderExamSetup();
      });
      $("examSizeInput").addEventListener("input", e => {
        const clean = e.target.value.replace(/[^\d]/g, "").slice(0, 4);
        if (e.target.value !== clean) e.target.value = clean;
        state.exam.customSize = clean;
        syncExamPreview();
        const customOn = /^[1-9]\d*$/.test(clean);
        $("examSizePills").querySelectorAll("[data-size]").forEach(b => {
          setPressedState(b, !customOn && parseInt(b.dataset.size, 10) === state.exam.size);
        });
      });
      $("btnExamShuffleOptions")?.addEventListener("click", () => {
        const next = !memory.prefs.shuffleOptions;
        memory.prefs.shuffleOptions = next;
        touchPrefs("global");
        syncShuffleUI();
        window.MedicalQuizTheme?.setPrefs?.(
          { shuffleOptions: next },
          { persist: true, propagateCourses: true, silent: false, source: "prefs", updatedAt: memory.globalPrefsUpdatedAt },
        );
        saveMemory(false, { sync: "scheduled" });
        showToast(next ? "已开启选项乱序（判断题与位置依赖题自动保持原序）" : "已关闭选项乱序");
      });
      $("examAnswerModeSwitch")?.addEventListener("click", e => {
        const btn = e.target.closest("button[data-answer-mode]");
        if (!btn) return;
        const next = btn.dataset.answerMode === "perQuestion" ? "perQuestion" : "afterSubmit";
        if (getExamAnswerMode() === next) return;
        memory.prefs.examAnswerMode = next;
        touchPrefs("global");
        syncExamAnswerModeUI();
        window.MedicalQuizTheme?.setPrefs?.(
          { examAnswerMode: next },
          { persist: true, propagateCourses: true, silent: true, source: "prefs", updatedAt: memory.globalPrefsUpdatedAt },
        );
        saveMemory(false, { sync: "scheduled" });
      });
      $("btnExamAutoNextOnCorrect")?.addEventListener("click", () => {
        const next = !memory.prefs.examAutoNextOnCorrect;
        memory.prefs.examAutoNextOnCorrect = next;
        touchPrefs("global");
        if (!next) cancelAutoNext();
        syncExamAnswerModeUI();
        window.MedicalQuizTheme?.setPrefs?.(
          { examAutoNextOnCorrect: next },
          { persist: true, propagateCourses: true, silent: true, source: "prefs", updatedAt: memory.globalPrefsUpdatedAt },
        );
        saveMemory(false, { sync: "scheduled" });
      });
      $("btnStartExam").addEventListener("click", startExam);
      $("btnPrintExamPaper")?.addEventListener("click", e => openExamPaperPrintStudio(e.currentTarget));
      syncExamAnswerModeUI();
    });

    if (stage) stage.scrollTop = prevStageScroll;
    const picks = $("examChapterPicks");
    if (picks) picks.scrollTop = prevPicksScroll;
  }

  function startExamWithQuestions(picked, toastMessage, meta = {}) {
    cancelAutoNext();
    state.exam.questions = picked;
    state.exam.answers = {};
    state.exam.selfGrades = {};
    state.exam.selfGradeBaseline.clear();
    state.exam.active = true;
    state.exam.submitted = false;
    state.exam.elapsedSec = 0;
    state.exam.startTime = Date.now();
    state.exam.scopeLabel = typeof meta.scopeLabel === "string" && meta.scopeLabel.trim()
      ? meta.scopeLabel.trim().slice(0, 60)
      : getExamSourceSummary();
    state.exam.activeTypes = Array.isArray(meta.types) && meta.types.length
      ? meta.types.filter(t => typeof t === "string" && t.trim()).slice(0, 12)
      : Array.from(new Set(picked.map(q => q.subType).filter(Boolean))).slice(0, 12);
    state.exam.answerMode = getExamAnswerMode();
    state.exam.revealedIds = new Set();
    state.examReviewFilter = "all";
    state.examReplayMode = false;
    state.mode = "exam";
    state.view = "quiz";
    state.list = picked;
    state.index = 0;
    state.revealed = false;
    state.b1PeekQuestion = null;
    state.b1CompareOpen = false;
    state.b1LastGroupKey = "";
    state.noteOpen = null;
    closeMobileDrawers();
    startExamTimer();
    render();
    if (toastMessage) showToast(toastMessage);
  }

  function startMissedRetake(missedIds) {
    if (!Array.isArray(missedIds) || !missedIds.length) {
      showToast("该试卷暂无可重做的错题");
      return;
    }
    if (loader && !loader.isAllLoaded()) {
      showToast("正在载入完整题库…");
      loader.ensureAll().then(() => startMissedRetake(missedIds), reportQuestionLoadFailure);
      return;
    }
    const seen = new Set();
    const picked = [];
    for (let i = 0; i < missedIds.length; i++) {
      const id = missedIds[i];
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const q = QUESTION_MAP.get(id);
      if (q && !isExcluded(q)) picked.push(q);
    }
    if (!picked.length) {
      showToast("该试卷的错题均已排除或不在当前题库中");
      return;
    }
    startExamWithQuestions(
      picked,
      `已载入本卷 ${picked.length} 道错题，开始重测`,
      {
        scopeLabel: "错题重测",
        types: Array.from(new Set(picked.map(q => q.subType).filter(Boolean))),
      }
    );
  }

  function startExam() {
    const pool = buildExamPool();
    if (!pool.length) {
      showToast(state.exam.sourceMode === "chapters" && state.exam.chapters.size === 0
        ? "请先勾选至少 1 个章节"
        : "当前范围与题型组合暂无可用题目");
      return;
    }
    const seed = rotateShuffleSeed();
    const picked = sampleAtomicExamQuestions(pool, examTargetSize(pool.length), createSeededRng(seed));
    const selectedTypes = state.exam.types && state.exam.types.size
      ? Array.from(state.exam.types)
      : Array.from(new Set(picked.map(q => q.subType).filter(Boolean)));
    startExamWithQuestions(
      picked,
      `已生成 ${picked.length} 题试卷，开始作答${picked.length < pool.length ? `（当前条件共 ${pool.length} 题）` : ""}`,
      {
        scopeLabel: getExamSourceSummary(),
        types: selectedTypes,
      }
    );
  }

  function startExamTimer() {
    stopExamTimer();
    updateTimerDisplay();
    state.exam.timerHandle = setInterval(() => {
      state.exam.elapsedSec = Math.floor((Date.now() - state.exam.startTime) / 1000);
      updateTimerDisplay();
    }, 1000);
  }

  function stopExamTimer() {
    if (state.exam.timerHandle) {
      clearInterval(state.exam.timerHandle);
      state.exam.timerHandle = null;
    }
  }

  function formatDuration(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function updateTimerDisplay() {
    const text = formatDuration(state.exam.elapsedSec);
    $("examTimer").textContent = text;
    if ($("examLeaveModal")?.open && $("examLeaveElapsed")) {
      $("examLeaveElapsed").textContent = text;
    }
  }

  function computeExamSummary(questions, answers = {}, selfGrades = {}, meta = {}) {
    let correct = 0;
    let wrong = 0;
    let fuzzy = 0;
    let blank = 0;
    let pendingSelfGrade = 0;
    let objectiveTotal = 0;
    let objectiveCorrect = 0;
    let subjectiveTotal = 0;
    let subjectiveGraded = 0;
    const missedIds = [];
    const chapterStats = {};
    const subtopicStats = {};

    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      const chKey = String(q.chapter);
      if (!chapterStats[chKey]) {
        chapterStats[chKey] = { total: 0, correct: 0, wrong: 0, blank: 0, fuzzy: 0, pending: 0 };
      }
      const cs = chapterStats[chKey];
      cs.total++;
      const stName = typeof q.subtopic === "string" ? q.subtopic.trim() : "";
      let ss = null;
      if (stName) {
        const stKey = `${chKey}::${stName}`;
        if (!subtopicStats[stKey]) {
          subtopicStats[stKey] = { total: 0, correct: 0, wrong: 0, blank: 0, fuzzy: 0, pending: 0 };
        }
        ss = subtopicStats[stKey];
        ss.total++;
      }
      if (q.type !== "mcq") {
        subjectiveTotal++;
        const grade = selfGrades[q.id];
        if (grade === "mastered") {
          correct++;
          subjectiveGraded++;
          cs.correct++;
          if (ss) ss.correct++;
        } else if (grade === "unmastered") {
          wrong++;
          subjectiveGraded++;
          cs.wrong++;
          if (ss) ss.wrong++;
          missedIds.push(q.id);
        } else if (grade === "fuzzy") {
          fuzzy++;
          subjectiveGraded++;
          cs.fuzzy++;
          if (ss) ss.fuzzy++;
          missedIds.push(q.id);
        } else {
          pendingSelfGrade++;
          cs.pending++;
          if (ss) ss.pending++;
        }
      } else {
        objectiveTotal++;
        const choice = answers[q.id];
        if (!choice) {
          blank++;
          cs.blank++;
          if (ss) ss.blank++;
          missedIds.push(q.id);
        } else if (choice === q.answer) {
          correct++;
          objectiveCorrect++;
          cs.correct++;
          if (ss) ss.correct++;
        } else {
          wrong++;
          cs.wrong++;
          if (ss) ss.wrong++;
          missedIds.push(q.id);
        }
      }
    }

    const total = questions.length;
    const graded = total - pendingSelfGrade;
    const score = graded > 0 ? Math.round((correct / graded) * 100) : null;
    const scopeLabel = typeof meta.scopeLabel === "string" && meta.scopeLabel.trim()
      ? meta.scopeLabel.trim().slice(0, 60)
      : "模拟试卷";
    const types = Array.isArray(meta.types)
      ? meta.types.filter(t => typeof t === "string" && t.trim()).slice(0, 12)
      : [];
    const summaryObj = {
      date: meta.date ?? Date.now(),
      scopeLabel,
      types,
      total,
      correct,
      wrong,
      fuzzy,
      blank,
      pendingSelfGrade,
      objectiveTotal,
      objectiveCorrect,
      subjectiveTotal,
      subjectiveGraded,
      score,
      elapsedSec: meta.elapsedSec ?? 0,
      missedIds,
      chapterStats,
    };
    if (Object.keys(subtopicStats).length > 0) {
      summaryObj.subtopicStats = subtopicStats;
    }
    return summaryObj;
  }

  function classifyExamItem(q, answers = state.exam.answers, selfGrades = state.exam.selfGrades) {
    if (!q) return "blank";
    if (q.type !== "mcq") {
      const grade = selfGrades[q.id];
      if (grade === "mastered") return "correct";
      if (grade === "unmastered") return "wrong";
      if (grade === "fuzzy") return "fuzzy";
      return "pending";
    }
    const choice = answers[q.id];
    if (!choice) return "blank";
    return choice === q.answer ? "correct" : "wrong";
  }

  function computeExamReviewCounts(
    questions = state.exam.questions,
    answers = state.exam.answers,
    selfGrades = state.exam.selfGrades
  ) {
    const counts = { all: questions.length, correct: 0, wrong: 0, blank: 0, fuzzy: 0, pending: 0 };
    for (let i = 0; i < questions.length; i++) {
      const cls = classifyExamItem(questions[i], answers, selfGrades);
      if (Object.hasOwn(counts, cls)) counts[cls]++;
    }
    return counts;
  }

  function filterExamReviewQuestions(
    questions = state.exam.questions,
    filter = state.examReviewFilter,
    answers = state.exam.answers,
    selfGrades = state.exam.selfGrades
  ) {
    if (!filter || filter === "all") return questions.slice();
    return questions.filter(q => classifyExamItem(q, answers, selfGrades) === filter);
  }

  function applyExamReviewFilter(filter = "all", opts = {}) {
    const valid = new Set(["all", "wrong", "blank", "fuzzy", "pending"]);
    const nextFilter = valid.has(filter) ? filter : "all";
    const currentId = opts.preserveCurrent && state.list[state.index] ? state.list[state.index].id : null;
    state.examReviewFilter = nextFilter;
    state.b1PeekQuestion = null;
    const filtered = filterExamReviewQuestions(state.exam.questions, nextFilter);
    state.list = filtered;
    if (currentId) {
      const foundIdx = filtered.findIndex(q => q.id === currentId);
      state.index = foundIdx >= 0 ? foundIdx : 0;
    } else if (opts.clampIndex) {
      state.index = filtered.length ? Math.min(state.index, filtered.length - 1) : 0;
    } else {
      state.index = 0;
    }
    state.view = "quiz";
    render();
  }

  function syncExamReviewFilterBar() {
    const bar = $("filterBar");
    if (!bar) return;
    const inExamReview = state.mode === "exam" && state.exam.submitted;
    bar.classList.toggle("is-exam-review", inExamReview);
    let reviewGroup = $("examReviewFilters");
    if (!inExamReview) {
      if (reviewGroup) reviewGroup.classList.add("hidden");
      return;
    }
    if (!reviewGroup) {
      reviewGroup = document.createElement("div");
      reviewGroup.id = "examReviewFilters";
      reviewGroup.className = "filter-group exam-review-filters";
      reviewGroup.setAttribute("role", "group");
      reviewGroup.setAttribute("aria-label", "试卷复盘筛选");
      reviewGroup.addEventListener("click", e => {
        const btn = e.target.closest("[data-exam-filter]");
        if (!btn) return;
        applyExamReviewFilter(btn.dataset.examFilter);
      });
      bar.appendChild(reviewGroup);
    }
    reviewGroup.classList.remove("hidden");
    const counts = computeExamReviewCounts();
    const chips = [
      { key: "all", label: "全部题目", count: counts.all },
      { key: "wrong", label: "答错 / 未掌握", count: counts.wrong },
      { key: "blank", label: "未作答", count: counts.blank },
      { key: "fuzzy", label: "模糊", count: counts.fuzzy },
      { key: "pending", label: "待自评", count: counts.pending },
    ];
    reviewGroup.innerHTML = chips.map(ch => {
      const active = state.examReviewFilter === ch.key;
      const zeroCls = ch.key !== "all" && ch.count === 0 ? " is-zero" : "";
      return `<button type="button" class="chip${active ? " active" : ""}${zeroCls}" data-exam-filter="${ch.key}" aria-pressed="${active ? "true" : "false"}">${escapeHtml(ch.label)}<span class="chip-count">${ch.count}</span></button>`;
    }).join("");
  }

  function submitExam() {
    if (!state.exam.active || state.exam.submitted) return;
    stopExamTimer();
    state.exam.submitted = true;
    state.exam.active = false;
    state.exam.selfGrades = {};
    state.exam.selfGradeBaseline.clear();
    state.examReviewFilter = "all";
    state.examReplayMode = false;
    state.exam.questions.forEach(q => {
      if (q.type !== "mcq") return;
      const choice = state.exam.answers[q.id];
      if (!choice) return;
      const rec = ensureRec(q.id);
      rec.attempts = (rec.attempts || 0) + 1;
      rec.userChoice = choice;
      if (choice === q.answer) {
        rec.status = "correct";
        scheduleNextReview(rec, "correct");
      } else {
        rec.wrongCount = (rec.wrongCount || 0) + 1;
        rec.status = "wrong";
        scheduleNextReview(rec, "wrong");
      }
      touchRec(rec, q.id);
    });
    const summary = computeExamSummary(
      state.exam.questions,
      state.exam.answers,
      state.exam.selfGrades,
      {
        date: Date.now(),
        elapsedSec: state.exam.elapsedSec,
        scopeLabel: state.exam.scopeLabel || getExamSourceSummary(),
        types: state.exam.activeTypes || Array.from(state.exam.types || []),
      }
    );
    state.lastExamSummary = summary;
    memory.examHistory.unshift(summary);
    memory.examHistory = memory.examHistory.slice(0, 20);
    saveMemory(true, { sync: "scheduled" });
    invalidateStatsCache();
    state.view = "examResult";
    render();
  }

  function renderExamResult() {
    const s = state.lastExamSummary;
    if (!s) {
      openExamSetup();
      return;
    }
    const isReplay = !!state.examReplayMode;
    const canReviewLivePaper = !isReplay && state.exam.submitted && Array.isArray(state.exam.questions) && state.exam.questions.length > 0;
    const liveCounts = canReviewLivePaper ? computeExamReviewCounts() : null;
    const wrongCount = liveCounts ? liveCounts.wrong : (Number(s.wrong) || 0);
    const pendingCount = liveCounts ? liveCounts.pending : (Number(s.pendingSelfGrade) || 0);
    const missedIds = Array.isArray(s.missedIds) ? s.missedIds : null;
    const hasRetakeMissed = !!(missedIds && missedIds.length > 0);
    const chStats = s.chapterStats && typeof s.chapterStats === "object" ? s.chapterStats : null;
    const chEntries = chStats
      ? Object.entries(chStats).sort((a, b) => Number(a[0]) - Number(b[0]))
      : [];

    const chapterTableHtml = chEntries.length
      ? `<div class="analytics-table-wrap"><table class="analytics-table">
          <thead>
            <tr>
              <th>章节</th>
              <th>题数</th>
              <th>答对</th>
              <th>错/未答</th>
              <th class="col-action">正确率</th>
            </tr>
          </thead>
          <tbody>
            ${chEntries.map(([chKey, cs]) => {
              const ch = CHAPTER_MAP.get(Number(chKey));
              const chLabel = ch ? (course.chapterShortTitle ? course.chapterShortTitle(ch) : ch.title) : `第 ${chKey} 章`;
              const total = Number(cs.total) || 0;
              const correctNum = Number(cs.correct) || 0;
              const wrongOrBlank = (Number(cs.wrong) || 0) + (Number(cs.blank) || 0) + (Number(cs.fuzzy) || 0);
              const pendingNum = Number(cs.pending) || 0;
              const graded = total - pendingNum;
              const accNum = graded > 0 ? Math.round((correctNum / graded) * 100) : null;
              const accCls = accNum === null ? "" : accNum >= 80 ? "good" : accNum < 60 ? "bad" : "";
              return `<tr>
                <td class="col-ch" title="${escapeHtml(ch ? ch.title : chLabel)}">${escapeHtml(chLabel)}</td>
                <td>${total}</td>
                <td>${correctNum}</td>
                <td>${wrongOrBlank}</td>
                <td class="col-action col-score ${accCls}">${accNum === null ? "—" : `${accNum}%`}</td>
              </tr>`;
            }).join("")}
          </tbody>
        </table></div>`
      : `<p class="analytics-empty">分章节统计：—</p>`;

    const stStats = s.subtopicStats && typeof s.subtopicStats === "object" ? s.subtopicStats : null;
    const stRows = [];
    if (stStats) {
      for (const [stKey, ss] of Object.entries(stStats)) {
        const sep = stKey.indexOf("::");
        if (sep <= 0 || !ss || typeof ss !== "object") continue;
        const chNum = Number(stKey.slice(0, sep));
        const subtopic = stKey.slice(sep + 2).trim();
        if (!(chNum > 0) || !subtopic) continue;
        const total = Number(ss.total) || 0;
        const correctNum = Number(ss.correct) || 0;
        const wrongOrBlank = (Number(ss.wrong) || 0) + (Number(ss.blank) || 0) + (Number(ss.fuzzy) || 0);
        const pendingNum = Number(ss.pending) || 0;
        const graded = total - pendingNum;
        const accNum = graded > 0 ? Math.round((correctNum / graded) * 100) : null;
        stRows.push({ chNum, subtopic, total, correctNum, wrongOrBlank, accNum });
      }
      stRows.sort((a, b) => {
        const aAcc = a.accNum === null ? 101 : a.accNum;
        const bAcc = b.accNum === null ? 101 : b.accNum;
        return (aAcc - bAcc) || (b.wrongOrBlank - a.wrongOrBlank) || (a.chNum - b.chNum) || a.subtopic.localeCompare(b.subtopic);
      });
    }
    const subtopicTableHtml = stRows.length
      ? `<div class="analytics-table-wrap"><table class="analytics-table exam-subtopic-table">
          <thead>
            <tr>
              <th>子主题</th>
              <th>题数</th>
              <th>答对</th>
              <th>错/未答</th>
              <th>正确率</th>
              <th class="col-action">操作</th>
            </tr>
          </thead>
          <tbody>
            ${stRows.map(row => {
              const ch = CHAPTER_MAP.get(row.chNum);
              const chLabel = ch ? (course.chapterShortTitle ? course.chapterShortTitle(ch) : ch.title) : `第 ${row.chNum} 章`;
              const accCls = row.accNum === null ? "" : row.accNum >= 80 ? "good" : row.accNum < 60 ? "bad" : "";
              return `<tr>
                <td class="col-ch">
                  <div class="exam-st-cell">
                    <span class="exam-st-name" title="${escapeHtml(row.subtopic)}">${escapeHtml(row.subtopic)}</span>
                    <span class="exam-st-ch" title="${escapeHtml(ch ? ch.title : chLabel)}">${escapeHtml(chLabel)}</span>
                  </div>
                </td>
                <td>${row.total}</td>
                <td>${row.correctNum}</td>
                <td>${row.wrongOrBlank}</td>
                <td class="col-score ${accCls}">${row.accNum === null ? "—" : `${row.accNum}%`}</td>
                <td class="col-action"><button type="button" class="analytics-action-btn" data-drill-ch="${row.chNum}" data-drill-subtopic="${escapeHtml(row.subtopic)}">专项练习</button></td>
              </tr>`;
            }).join("")}
          </tbody>
        </table></div>`
      : `<p class="analytics-empty">该历史试卷未记录子主题统计，新提交的模拟自测将自动生成分子主题正确率分析。</p>`;

    const scopeLabel = typeof s.scopeLabel === "string" && s.scopeLabel.trim() ? s.scopeLabel.trim() : "模拟试卷";
    const dt = formatExamDate(s.date);
    const correctVal = Number(s.correct) || 0;
    const wrongVal = Number(s.wrong) || 0;
    const blankVal = Number(s.blank) || 0;
    const fuzzy = Number(s.fuzzy) || 0;
    const pendingVal = Number(s.pendingSelfGrade) || 0;
    const totalVal = Number(s.total) || (correctVal + wrongVal + fuzzy + blankVal + pendingVal);
    const subjectiveTotal = s.subjectiveTotal ?? pendingVal;
    const subjectiveGraded = s.subjectiveGraded ?? Math.max(0, subjectiveTotal - pendingVal);
    const objectiveTotal = s.objectiveTotal ?? Math.max(0, totalVal - subjectiveTotal);
    const objectiveCorrect = s.objectiveCorrect ?? 0;
    const scoreText = s.score === null || s.score === undefined ? "待自评" : `${s.score} 分`;
    const scoreLabel = s.score === null || s.score === undefined ? "综合得分（待自评）" : "综合得分";
    const descParts = [];
    if (isReplay && dt.full) descParts.push(`交卷时间 ${dt.full}`);
    descParts.push(`范围：${scopeLabel}`);
    descParts.push(`用时 ${formatDuration(Number(s.elapsedSec) || 0)}`);
    if (objectiveTotal > 0) descParts.push(`客观题答对 ${objectiveCorrect} / ${objectiveTotal} 题`);
    if (subjectiveTotal > 0) descParts.push(`主观题已自评 ${subjectiveGraded} / ${subjectiveTotal} 题`);
    if (pendingVal > 0 && !isReplay) {
      descParts.push(`另有 ${pendingVal} 道主观题待自评，请在「继续自评」或「逐题查看解析」中对照参考答案标记掌握程度`);
    } else if (isReplay) {
      descParts.push("当前为历史成绩单只读回看，可重做本卷错题或重新组卷");
    } else {
      descParts.push("所有答错或未掌握题目已自动收入错题本，便于后续巩固复习");
    }

    const progressPct = subjectiveTotal > 0 ? Math.round((subjectiveGraded / subjectiveTotal) * 100) : 0;
    const progressHtml = subjectiveTotal > 0 ? `
      <div class="exam-result-progress">
        <div class="exam-result-progress-head">
          <span>主观题复盘进度</span>
          <strong>已自评 ${subjectiveGraded} / ${subjectiveTotal} 题</strong>
        </div>
        <div class="exam-result-progress-bar" aria-hidden="true">
          <div class="exam-result-progress-fill" style="width:${progressPct}%"></div>
        </div>
      </div>
    ` : "";

    const ctaHtml = isReplay
      ? `
          <button id="btnBackToHomeFromReplay" class="btn-primary">返回首页</button>
          ${hasRetakeMissed ? `<button id="btnRetakeMissed" class="btn-secondary">重做本卷错题（${missedIds.length}）</button>` : ""}
          <button id="btnPrintExamResult" class="btn-secondary" type="button">打印成绩单 / 错题复盘</button>
          <button id="btnRetakeExam" class="btn-secondary">重新组卷</button>
          <button id="btnGotoWrongFromExam" class="btn-secondary">打开错题本</button>
        `
      : `
          ${canReviewLivePaper ? `<button id="btnReviewPaper" class="btn-primary">逐题查看解析</button>` : ""}
          ${canReviewLivePaper && wrongCount > 0 ? `<button id="btnReviewWrong" class="btn-secondary">只看错题（${wrongCount}）</button>` : ""}
          ${canReviewLivePaper && pendingCount > 0 ? `<button id="btnReviewPending" class="btn-secondary">继续自评（${pendingCount}）</button>` : ""}
          ${hasRetakeMissed ? `<button id="btnRetakeMissed" class="btn-secondary">重做本卷错题（${missedIds.length}）</button>` : ""}
          <button id="btnPrintExamResult" class="btn-secondary" type="button">打印成绩单 / 错题复盘</button>
          <button id="btnRetakeExam" class="btn-secondary">重新组卷</button>
          <button id="btnGotoWrongFromExam" class="btn-secondary">打开错题本</button>
        `;

    $("examResultView").innerHTML = `
      <div class="panel-card">
        <div class="exam-result-head">
          <h1>${isReplay ? "历史模拟成绩单" : "模拟自测成绩单"}</h1>
          <div class="exam-result-badges">
            <span class="exam-scope-pill">${escapeHtml(scopeLabel)}</span>
            ${isReplay ? `<span class="exam-replay-badge">历史回看</span>` : ""}
          </div>
        </div>
        <p class="panel-desc">${escapeHtml(descParts.join(" · "))}。</p>
        ${progressHtml}
        <div class="exam-score-grid">
          <div class="metric-box accent"><strong>${scoreText}</strong><span>${scoreLabel}</span></div>
          <div class="metric-box"><strong>${correctVal}</strong><span>${subjectiveTotal > 0 ? "答对 / 掌握" : "答对题数"}</span></div>
          <div class="metric-box bad"><strong>${wrongVal}</strong><span>${subjectiveTotal > 0 ? "答错 / 未掌握" : "答错题数"}</span></div>
          ${fuzzy > 0 ? `<div class="metric-box mid"><strong>${fuzzy}</strong><span>模糊</span></div>` : ""}
          <div class="metric-box"><strong>${blankVal}</strong><span>未作答</span></div>
          ${pendingVal > 0 ? `<div class="metric-box"><strong>${pendingVal}</strong><span>待自评</span></div>` : ""}
        </div>
        <div class="home-cta-row">
          ${ctaHtml}
        </div>
        <div class="exam-chapter-breakdown">
          <h2 class="home-section-title">分子主题正确率统计</h2>
          ${subtopicTableHtml}
        </div>
        <div class="exam-chapter-breakdown">
          <h2 class="home-section-title">分章节正确率统计</h2>
          ${chapterTableHtml}
        </div>
      </div>
    `;
    $("examResultView").querySelectorAll("[data-drill-ch][data-drill-subtopic]").forEach(btn => {
      btn.addEventListener("click", () => {
        const ch = parseInt(btn.dataset.drillCh, 10);
        const st = btn.dataset.drillSubtopic || "";
        if (typeof drillChapterSubtopic === "function") drillChapterSubtopic(ch, st);
      });
    });
    $("btnBackToHomeFromReplay")?.addEventListener("click", () => {
      state.examReplayMode = false;
      state.view = "home";
      render();
    });
    $("btnReviewPaper")?.addEventListener("click", () => applyExamReviewFilter("all"));
    $("btnReviewWrong")?.addEventListener("click", () => applyExamReviewFilter("wrong"));
    $("btnReviewPending")?.addEventListener("click", () => applyExamReviewFilter("pending"));
    $("btnRetakeMissed")?.addEventListener("click", () => startMissedRetake(missedIds));
    $("btnPrintExamResult")?.addEventListener("click", e => printExamResultSheet(e.currentTarget));
    $("btnRetakeExam").addEventListener("click", openExamSetup);
    $("btnGotoWrongFromExam").addEventListener("click", () => switchMode("wrong", 0));
  }

  // Stage Title Helper
  function getStageTitle() {
    if (state.mode === "exam") return state.exam.submitted ? "试卷复盘" : "自测中";
    const modeLabel = {
      practice: "",
      study: "背题 · ",
      review: "复习 · ",
      wrong: "错题 · ",
      bookmark: "收藏 · ",
      notes: "笔记 · ",
      excluded: "超纲 / 💩 · ",
    }[state.mode] || "";
    const tagSuffix = state.tagFilter ? ` · 标签「${state.tagFilter}」` : "";
    if (state.searchQuery.trim()) {
      return `${modeLabel}搜索：“${state.searchQuery.trim()}”${tagSuffix}`;
    }
    if (state.sharedSet && state.sharedSet.active && (state.mode === "practice" || state.mode === "study")) {
      return modeLabel + (state.sharedSet.title || "分享题单") + tagSuffix;
    }
    if (state.chapter === 0) {
      return (modeLabel ? modeLabel.replace(/ · $/, "") + "（全书）" : "全书习题总览") + tagSuffix;
    }
    const ch = CHAPTER_MAP.get(state.chapter);
    return modeLabel + (ch ? ch.title : `第 ${state.chapter} 章`) + tagSuffix;
  }

  // ---- Custom Tags, Permalinks & URL-Encoded Study Sets ----
  let cachedUserTags = null;
  let cachedUserTagSet = null;
  let userTagsVersion = 0;
  let lastTagFilterSelectVersion = -1;
  let lastTagFilterMissingValue = "";

  function invalidateUserTagsCache() {
    cachedUserTags = null;
    cachedUserTagSet = null;
    userTagsVersion++;
  }

  function collectAllUserTags() {
    if (cachedUserTags !== null) return cachedUserTags;
    const counts = new Map();
    const recs = memory.records || {};
    for (const qid of Object.keys(recs)) {
      const r = recs[qid];
      if (!r || !Array.isArray(r.tags)) continue;
      for (let i = 0; i < r.tags.length; i++) {
        const tag = normalizeTagName(r.tags[i]);
        if (!tag) continue;
        counts.set(tag, (counts.get(tag) || 0) + 1);
      }
    }
    cachedUserTags = [...counts.entries()]
      .sort((a, b) => (b[1] - a[1]) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .map(([tag, count]) => ({ tag, count }));
    cachedUserTagSet = new Set(counts.keys());
    return cachedUserTags;
  }

  function syncTagFilterOptions() {
    const sel = $("tagFilterSelect");
    if (!sel) return;
    const allTags = collectAllUserTags();
    const curVal = state.tagFilter || "";
    const missingVal = curVal && !cachedUserTagSet.has(curVal) ? curVal : "";
    if (lastTagFilterSelectVersion !== userTagsVersion || lastTagFilterMissingValue !== missingVal) {
      let html = '<option value="">标签</option>';
      for (let i = 0; i < allTags.length; i++) {
        const { tag, count } = allTags[i];
        html += `<option value="${escapeHtml(tag)}">${escapeHtml(tag)} (${count})</option>`;
      }
      if (missingVal) {
        html += `<option value="${escapeHtml(missingVal)}">${escapeHtml(missingVal)} (0)</option>`;
      }
      sel.innerHTML = html;
      lastTagFilterSelectVersion = userTagsVersion;
      lastTagFilterMissingValue = missingVal;
    }
    if (sel.value !== curVal) sel.value = curVal;
  }

  let tagPopoverListenersAttached = false;
  let tagPopoverScrollTarget = null;

  function resetTagPopoverPlacement(pop) {
    if (!pop) return;
    pop.classList?.remove("tag-popover--above", "tag-popover--fixed-bottom");
    if (pop.style) {
      if (typeof pop.style.removeProperty === "function") {
        pop.style.removeProperty("--tag-popover-bottom");
        pop.style.removeProperty("--tag-popover-max-height");
      }
      pop.style.bottom = "";
      pop.style.maxHeight = "";
    }
  }

  function handleTagPopoverViewportChange() {
    if (!state.tagPopoverOpen) return;
    positionTagPopover();
  }

  function syncTagPopoverListeners(active) {
    const shouldAttach = !!active;
    if (shouldAttach === tagPopoverListenersAttached) return;
    const mainStage = typeof document !== "undefined" && typeof document.querySelector === "function"
      ? document.querySelector(".main-stage")
      : null;
    if (shouldAttach) {
      if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
        window.addEventListener("resize", handleTagPopoverViewportChange);
        if (window.visualViewport && typeof window.visualViewport.addEventListener === "function") {
          window.visualViewport.addEventListener("resize", handleTagPopoverViewportChange);
          window.visualViewport.addEventListener("scroll", handleTagPopoverViewportChange);
        }
      }
      if (mainStage && typeof mainStage.addEventListener === "function") {
        mainStage.addEventListener("scroll", handleTagPopoverViewportChange, { passive: true });
        tagPopoverScrollTarget = mainStage;
      }
      tagPopoverListenersAttached = true;
    } else {
      if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
        window.removeEventListener("resize", handleTagPopoverViewportChange);
        if (window.visualViewport && typeof window.visualViewport.removeEventListener === "function") {
          window.visualViewport.removeEventListener("resize", handleTagPopoverViewportChange);
          window.visualViewport.removeEventListener("scroll", handleTagPopoverViewportChange);
        }
      }
      if (tagPopoverScrollTarget && typeof tagPopoverScrollTarget.removeEventListener === "function") {
        tagPopoverScrollTarget.removeEventListener("scroll", handleTagPopoverViewportChange);
      }
      tagPopoverScrollTarget = null;
      tagPopoverListenersAttached = false;
    }
  }

  function positionTagPopover() {
    if (!state.tagPopoverOpen) return;
    const pop = $("tagPopover");
    const row = $("qCustomTagsRow");
    if (!pop || !row || typeof pop.getBoundingClientRect !== "function" || typeof row.getBoundingClientRect !== "function") {
      return;
    }
    resetTagPopoverPlacement(pop);

    const layoutVh = (typeof window !== "undefined" && Number.isFinite(window.innerHeight)) ? window.innerHeight : 0;
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    const vvHeight = vv && Number.isFinite(vv.height) ? vv.height : layoutVh;
    const vvOffsetTop = vv && Number.isFinite(vv.offsetTop) ? vv.offsetTop : 0;
    const vpBottom = vvHeight > 0 ? vvOffsetTop + vvHeight : layoutVh;
    if (layoutVh <= 0 && vvHeight <= 0) return;

    const topbar = typeof document !== "undefined" && typeof document.querySelector === "function"
      ? document.querySelector(".topbar")
      : null;
    const navFooter = $("navFooter") || (typeof document !== "undefined" && typeof document.querySelector === "function"
      ? document.querySelector(".nav-footer")
      : null);
    const mainStage = typeof document !== "undefined" && typeof document.querySelector === "function"
      ? document.querySelector(".main-stage")
      : null;

    const topbarRect = topbar && typeof topbar.getBoundingClientRect === "function"
      ? topbar.getBoundingClientRect()
      : null;
    const footerVisible = navFooter && !navFooter.classList?.contains("hidden") && typeof navFooter.getBoundingClientRect === "function";
    const footerRect = footerVisible ? navFooter.getBoundingClientRect() : null;
    const stageRect = mainStage && typeof mainStage.getBoundingClientRect === "function"
      ? mainStage.getBoundingClientRect()
      : null;

    const rowRect = row.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    const popHeight = Math.ceil(popRect.height || pop.offsetHeight || 0);
    if (popHeight <= 0) return;

    const gap = 8;
    const margin = 12;
    const effectiveVh = layoutVh || vvHeight;
    const footerTop = footerRect && footerRect.height > 0 ? footerRect.top : effectiveVh;
    const stageBottom = stageRect && stageRect.height > 0 ? stageRect.bottom : effectiveVh;
    const stageTop = stageRect && stageRect.height > 0 ? stageRect.top : 0;
    const topbarBottom = topbarRect && topbarRect.height > 0 ? topbarRect.bottom : 0;

    const topBound = Math.max(topbarBottom, stageTop, vvOffsetTop) + gap;
    const bottomBound = Math.min(footerTop, stageBottom, vpBottom || effectiveVh) - gap;

    const spaceBelow = bottomBound - (rowRect.bottom + gap);
    const spaceAbove = (rowRect.top - gap) - topBound;

    if (rowRect.bottom + gap >= topBound && spaceBelow >= popHeight) {
      return;
    }
    if (rowRect.top - gap <= bottomBound && spaceAbove >= popHeight) {
      pop.classList.add("tag-popover--above");
      return;
    }

    pop.classList.add("tag-popover--fixed-bottom");
    const visibleBottom = Math.min(footerTop, vpBottom || effectiveVh);
    const bottomOffset = Math.max(margin, Math.round(effectiveVh - visibleBottom + margin));
    const topLimit = Math.max(topbarBottom, vvOffsetTop) + margin;
    const maxHeight = Math.max(120, Math.floor(visibleBottom - margin - topLimit));
    if (pop.style) {
      pop.style.bottom = `${bottomOffset}px`;
      pop.style.maxHeight = `${maxHeight}px`;
    }
  }

  function syncTagTriggerExpandedState(open) {
    const btn = $("btnTagPopover");
    const addInline = $("btnAddTagInline");
    if (btn) setExpandedState(btn, open, "tagPopover");
    if (addInline) setExpandedState(addInline, open, "tagPopover");
  }

  function setActiveTagSuggestion(index, { scroll = true } = {}) {
    const wrap = $("tagSuggestions");
    const inp = $("tagInput");
    const options = wrap ? Array.from(wrap.querySelectorAll('[role="option"]')) : [];
    const nextIdx = (index >= 0 && index < options.length) ? index : -1;
    state.tagSuggestionIndex = nextIdx;
    options.forEach((opt, i) => {
      const active = i === nextIdx;
      opt.setAttribute("aria-selected", active ? "true" : "false");
      opt.classList.toggle("is-active", active);
    });
    if (inp) {
      if (nextIdx >= 0 && options[nextIdx].id) {
        inp.setAttribute("aria-activedescendant", options[nextIdx].id);
        if (scroll && typeof options[nextIdx].scrollIntoView === "function") {
          options[nextIdx].scrollIntoView({ block: "nearest" });
        }
      } else {
        inp.removeAttribute("aria-activedescendant");
      }
    }
  }

  function setTagPopoverOpen(open, { focus = false, trigger = null, restoreFocus = false } = {}) {
    const pop = $("tagPopover");
    const inp = $("tagInput");
    const row = $("qCustomTagsRow");
    const isActiveExam = state.mode === "exam" && state.exam.active;
    const nextOpen = !isActiveExam && !!open;
    state.tagPopoverOpen = nextOpen;
    if (pop) pop.classList.toggle("hidden", !nextOpen);
    syncTagTriggerExpandedState(nextOpen);
    if (row) {
      const q = typeof getActiveQuestion === "function" ? getActiveQuestion() : state.list[state.index];
      const rec = q ? getRec(q.id) : null;
      const hasTags = Array.isArray(rec && rec.tags) && rec.tags.length > 0;
      row.classList.toggle("hidden", isActiveExam || !q || (!hasTags && !nextOpen));
      row.classList.toggle("is-empty", !hasTags);
    }
    const fm = typeof window !== "undefined" ? window.FocusManager : null;
    if (nextOpen) {
      renderTagSuggestions();
      positionTagPopover();
      syncTagPopoverListeners(true);
      if (fm && typeof fm.setPopoverState === "function" && pop) {
        fm.setPopoverState(pop, true, {
          trigger,
          fallbackTrigger: "#btnTagPopover",
          onClose: opts => setTagPopoverOpen(false, opts),
        });
      }
      if (focus && inp) {
        inp.focus();
        inp.select();
      }
    } else {
      syncTagPopoverListeners(false);
      resetTagPopoverPlacement(pop);
      setActiveTagSuggestion(-1, { scroll: false });
      if (inp) inp.setAttribute("aria-expanded", "false");
      if (fm && typeof fm.setPopoverState === "function" && pop) {
        fm.setPopoverState(pop, false, { restoreFocus });
      } else if (restoreFocus) {
        const fallback = trigger || $("btnTagPopover");
        if (fallback && typeof fallback.focus === "function") fallback.focus();
      }
    }
  }

  function renderTagSuggestions() {
    const wrap = $("tagSuggestions");
    const emptyEl = $("tagSuggestionsEmpty");
    const inp = $("tagInput");
    if (!wrap) return;
    const q = state.list[state.index];
    const currentTags = new Set(q ? (getRec(q.id).tags || []) : []);
    const query = (inp ? inp.value : "").trim().toLowerCase();
    const candidates = collectAllUserTags()
      .filter(({ tag }) => !currentTags.has(tag) && (!query || tag.toLowerCase().includes(query)))
      .slice(0, 12);
    state.tagSuggestionIndex = -1;
    if (inp) inp.removeAttribute("aria-activedescendant");
    if (!candidates.length) {
      wrap.innerHTML = "";
      wrap.classList.add("hidden");
      if (emptyEl) {
        emptyEl.textContent = query
          ? `按回车创建新标签「${normalizeTagName(inp ? inp.value : "")}」`
          : "暂无其他已有标签，输入名称回车即可创建";
        emptyEl.classList.remove("hidden");
      }
      if (inp) inp.setAttribute("aria-expanded", "false");
    } else {
      wrap.classList.remove("hidden");
      if (emptyEl) {
        emptyEl.classList.add("hidden");
        emptyEl.textContent = "";
      }
      wrap.innerHTML = candidates
        .map(({ tag, count }, idx) => `<button type="button" id="tagSuggestionOption-${idx}" class="tag-suggestion-item" role="option" aria-selected="false" data-suggest-tag="${escapeHtml(tag)}"><span>${escapeHtml(tag)}</span><em>${count}</em></button>`)
        .join("");
      if (inp) inp.setAttribute("aria-expanded", state.tagPopoverOpen ? "true" : "false");
    }
    if (state.tagPopoverOpen) {
      positionTagPopover();
    }
  }

  function renderQuestionTags(q, rec) {
    const row = $("qCustomTagsRow");
    const listEl = $("qCustomTagsList");
    const popBtn = $("btnTagPopover");
    const isActiveExam = state.mode === "exam" && state.exam.active;
    if (popBtn) popBtn.classList.toggle("hidden", isActiveExam);
    if (!row || !listEl) return;
    if (isActiveExam || !q) {
      row.classList.add("hidden");
      row.classList.remove("is-empty");
      setTagPopoverOpen(false);
      return;
    }
    const tags = Array.isArray(rec && rec.tags) ? rec.tags : [];
    const pillsHtml = tags
      .map(t => `<span class="custom-tag-pill"><span>${escapeHtml(t)}</span><button type="button" class="custom-tag-remove" data-remove-tag="${escapeHtml(t)}" aria-label="移除标签 ${escapeHtml(t)}">×</button></span>`)
      .join("");
    preserveContainerFocus(listEl, () => {
      listEl.innerHTML = pillsHtml;
    }, {
      fallback: [
        (container, info) => {
          const removeBtns = Array.from(container.querySelectorAll(".custom-tag-remove"));
          if (!removeBtns.length) return null;
          const targetIdx = info && info.activeIndex >= 0
            ? Math.min(info.activeIndex, removeBtns.length - 1)
            : 0;
          return removeBtns[targetIdx] || removeBtns[0];
        },
        () => $("btnTagPopover"),
      ],
    });
    const showRow = tags.length > 0 || state.tagPopoverOpen;
    row.classList.toggle("hidden", !showRow);
    row.classList.toggle("is-empty", tags.length === 0);
    syncTagTriggerExpandedState(state.tagPopoverOpen);
    const hint = $("tagPopoverHint");
    if (hint) {
      hint.textContent = `已添加 ${tags.length} / ${MAX_TAGS_PER_QUESTION} 个标签，单个不超过 ${MAX_TAG_LENGTH} 字`;
    }
    if (state.tagPopoverOpen) {
      renderTagSuggestions();
    }
  }

  function addQuestionTag(q, rawTag) {
    if (!q) return false;
    const tag = normalizeTagName(rawTag);
    if (!tag) {
      showToast("请输入有效的标签名称");
      return false;
    }
    const rec = ensureRec(q.id);
    const currentTags = Array.isArray(rec.tags) ? rec.tags : [];
    if (currentTags.includes(tag)) {
      showToast(`标签「${tag}」已存在`);
      return false;
    }
    if (currentTags.length >= MAX_TAGS_PER_QUESTION) {
      showToast(`单题最多添加 ${MAX_TAGS_PER_QUESTION} 个自定义标签`);
      return false;
    }
    const now = Date.now();
    rec.tagMeta[tag] = { active: true, ts: now };
    rec.tags = Object.keys(rec.tagMeta).filter(k => rec.tagMeta[k] && rec.tagMeta[k].active).sort();
    touchRec(rec, q.id);
    invalidateUserTagsCache();
    saveMemory(false, { sync: "scheduled" });
    syncTagFilterOptions();
    renderQuestionTags(q, rec);
    showToast(`已添加标签「${tag}」`);
    return true;
  }

  function removeQuestionTag(q, tag) {
    if (!q || !tag) return false;
    const listEl = $("qCustomTagsList");
    const wasInTagsList = Boolean(listEl && document.activeElement instanceof Node && listEl.contains(document.activeElement));
    const rec = ensureRec(q.id);
    const now = Date.now();
    rec.tagMeta[tag] = { active: false, ts: now };
    rec.tags = Object.keys(rec.tagMeta).filter(k => rec.tagMeta[k] && rec.tagMeta[k].active).sort();
    touchRec(rec, q.id);
    invalidateUserTagsCache();
    saveMemory(false, { sync: "scheduled" });
    syncTagFilterOptions();
    if (state.tagFilter === tag) {
      rebuildListAndRender(false);
      if (wasInTagsList && (!document.activeElement || document.activeElement === document.body || document.activeElement === document.documentElement)) {
        const focusSafely = window.FocusManager && typeof window.FocusManager.focusSafely === "function"
          ? window.FocusManager.focusSafely
          : null;
        if (focusSafely) {
          focusSafely($("qCustomTagsList")?.querySelector(".custom-tag-remove"))
            || focusSafely($("btnAddTagInline"))
            || focusSafely($("btnTagPopover"))
            || focusSafely($("btnEmptyReset"))
            || focusSafely($("stageTitle"), { allowTabindexFallback: true });
        }
      }
    } else {
      renderQuestionTags(q, rec);
    }
    showToast(`已移除标签「${tag}」`);
    return true;
  }

  function seedRecordTagMeta(rec) {
    if (!rec.tagMeta || typeof rec.tagMeta !== "object" || Array.isArray(rec.tagMeta)) {
      rec.tagMeta = {};
    }
    const fallbackTs = Number(rec.updatedAt || rec.lastReviewedAt || 0) || 0;
    if (Array.isArray(rec.tags)) {
      for (let i = 0; i < rec.tags.length; i++) {
        const t = normalizeTagName(rec.tags[i]);
        if (t && !rec.tagMeta[t]) {
          rec.tagMeta[t] = { active: true, ts: fallbackTs };
        }
      }
    }
  }

  function nextTagMetaTs(rec, ...tags) {
    let maxPrev = 0;
    if (rec && rec.tagMeta && typeof rec.tagMeta === "object") {
      for (let i = 0; i < tags.length; i++) {
        const entry = tags[i] ? rec.tagMeta[tags[i]] : null;
        if (entry && Number(entry.ts) > maxPrev) maxPrev = Number(entry.ts);
      }
    }
    return Math.max(Date.now(), maxPrev + 1);
  }

  function rebuildRecordActiveTags(rec) {
    const active = Object.keys(rec.tagMeta)
      .filter(k => rec.tagMeta[k] && rec.tagMeta[k].active)
      .sort();
    rec.tags = active.slice(0, MAX_TAGS_PER_QUESTION);
  }

  function refreshAfterBatchTagChange() {
    invalidateUserTagsCache();
    syncTagFilterOptions();
    if (state.view === "home") {
      renderHome();
    } else if (state.view === "quiz") {
      rebuildListAndRender(false);
    }
    if (state.tagManager && state.tagManager.open) {
      renderTagManagerDrawer();
    }
    if (state.exportDrawer && state.exportDrawer.open) {
      renderStudyExportDrawer();
    }
  }

  function renameUserTag(oldRawTag, newRawTag) {
    const oldTag = normalizeTagName(oldRawTag);
    const newTag = normalizeTagName(newRawTag);
    if (!oldTag) return { ok: false, reason: "invalid_source", affected: 0 };
    if (!newTag) {
      showToast("请输入有效的标签名称");
      return { ok: false, reason: "invalid_target", affected: 0 };
    }
    if (oldTag === newTag) {
      showToast("新标签名称与原名称相同");
      return { ok: false, reason: "same_tag", affected: 0 };
    }
    const recs = memory.records || {};
    let affected = 0;
    for (const qid of Object.keys(recs)) {
      const r = recs[qid];
      if (!r || !Array.isArray(r.tags) || !r.tags.includes(oldTag)) continue;
      seedRecordTagMeta(r);
      const ts = nextTagMetaTs(r, oldTag, newTag);
      r.tagMeta[oldTag] = { active: false, ts };
      r.tagMeta[newTag] = { active: true, ts };
      rebuildRecordActiveTags(r);
      touchRec(r, qid);
      affected++;
    }
    if (affected > 0) {
      if (state.tagFilter === oldTag) state.tagFilter = newTag;
      if (state.exportDrawer && state.exportDrawer.scope === `tag:${oldTag}`) {
        state.exportDrawer.scope = `tag:${newTag}`;
      }
      saveMemory(false, { sync: "scheduled" });
      refreshAfterBatchTagChange();
      showToast(`已将标签「${oldTag}」重命名为「${newTag}」（更新 ${affected} 题）`);
    } else {
      showToast(`未找到带有标签「${oldTag}」的题目`);
    }
    return { ok: affected > 0, affected, oldTag, newTag };
  }

  function mergeUserTags(sourceRawTag, targetRawTag) {
    const sourceTag = normalizeTagName(sourceRawTag);
    const targetTag = normalizeTagName(targetRawTag);
    if (!sourceTag || !targetTag) {
      showToast("请选择有效的目标标签");
      return { ok: false, reason: "invalid", affected: 0 };
    }
    if (sourceTag === targetTag) {
      showToast("不能将标签合并到自身");
      return { ok: false, reason: "same_tag", affected: 0 };
    }
    const recs = memory.records || {};
    let affected = 0;
    for (const qid of Object.keys(recs)) {
      const r = recs[qid];
      if (!r || !Array.isArray(r.tags) || !r.tags.includes(sourceTag)) continue;
      seedRecordTagMeta(r);
      const ts = nextTagMetaTs(r, sourceTag, targetTag);
      r.tagMeta[sourceTag] = { active: false, ts };
      r.tagMeta[targetTag] = { active: true, ts };
      rebuildRecordActiveTags(r);
      touchRec(r, qid);
      affected++;
    }
    if (affected > 0) {
      if (state.tagFilter === sourceTag) state.tagFilter = targetTag;
      if (state.exportDrawer && state.exportDrawer.scope === `tag:${sourceTag}`) {
        state.exportDrawer.scope = `tag:${targetTag}`;
      }
      saveMemory(false, { sync: "scheduled" });
      refreshAfterBatchTagChange();
      showToast(`已将「${sourceTag}」合并至「${targetTag}」（更新 ${affected} 题）`);
    } else {
      showToast(`未找到带有标签「${sourceTag}」的题目`);
    }
    return { ok: affected > 0, affected, sourceTag, targetTag };
  }

  function deleteUserTag(rawTag) {
    const tag = normalizeTagName(rawTag);
    if (!tag) return { ok: false, reason: "invalid", affected: 0 };
    const recs = memory.records || {};
    let affected = 0;
    for (const qid of Object.keys(recs)) {
      const r = recs[qid];
      if (!r || !Array.isArray(r.tags) || !r.tags.includes(tag)) continue;
      seedRecordTagMeta(r);
      const ts = nextTagMetaTs(r, tag);
      r.tagMeta[tag] = { active: false, ts };
      rebuildRecordActiveTags(r);
      touchRec(r, qid);
      affected++;
    }
    if (affected > 0) {
      if (state.tagFilter === tag) {
        state.tagFilter = "";
        if (preTagChapter !== null && !state.sharedSet?.active && state.chapter === 0) {
          state.chapter = preTagChapter;
        }
        preTagChapter = null;
      }
      if (state.exportDrawer && state.exportDrawer.scope === `tag:${tag}`) {
        state.exportDrawer.scope = "notes";
      }
      saveMemory(false, { sync: "scheduled" });
      refreshAfterBatchTagChange();
      showToast(`已删除标签「${tag}」（从 ${affected} 题移除）`);
    } else {
      showToast(`未找到带有标签「${tag}」的题目`);
    }
    return { ok: affected > 0, affected, tag };
  }

  function bulkApplyTagToList(questions, rawTag) {
    const tag = normalizeTagName(rawTag);
    if (!tag) {
      showToast("请输入有效的标签名称");
      return { ok: false, reason: "invalid_tag", tag: "", addedCount: 0, alreadyCount: 0, skippedCap: 0 };
    }
    const list = Array.isArray(questions) ? questions : [];
    if (!list.length) {
      showToast("当前筛选列表暂无可打标签的题目");
      return { ok: false, reason: "empty_list", tag, addedCount: 0, alreadyCount: 0, skippedCap: 0 };
    }
    let addedCount = 0;
    let alreadyCount = 0;
    let skippedCap = 0;
    for (let i = 0; i < list.length; i++) {
      const q = list[i];
      if (!q || !q.id) continue;
      const rec = ensureRec(q.id);
      seedRecordTagMeta(rec);
      if (rec.tags.includes(tag)) {
        alreadyCount++;
        continue;
      }
      if (rec.tags.length >= MAX_TAGS_PER_QUESTION) {
        skippedCap++;
        continue;
      }
      const ts = nextTagMetaTs(rec, tag);
      rec.tagMeta[tag] = { active: true, ts };
      rebuildRecordActiveTags(rec);
      touchRec(rec, q.id);
      addedCount++;
    }
    if (addedCount > 0) {
      saveMemory(false, { sync: "scheduled" });
      invalidateUserTagsCache();
      syncTagFilterOptions();
      const curQ = state.list[state.index];
      if (curQ) renderQuestionTags(curQ, getRec(curQ.id));
      if (state.tagManager && state.tagManager.open) renderTagManagerDrawer();
      if (state.exportDrawer && state.exportDrawer.open) renderStudyExportDrawer();
    }
    const capSuffix = skippedCap > 0 ? `（${skippedCap} 题已达 ${MAX_TAGS_PER_QUESTION} 标签上限已跳过）` : "";
    if (addedCount > 0) {
      showToast(`已为 ${addedCount} 题添加标签「${tag}」${capSuffix}`);
    } else if (skippedCap > 0) {
      showToast(`未新增标签：${skippedCap} 题已达 ${MAX_TAGS_PER_QUESTION} 标签上限${alreadyCount > 0 ? `，${alreadyCount} 题已有该标签` : ""}`);
    } else {
      showToast(`当前列表中的题目均已包含标签「${tag}」`);
    }
    return { ok: addedCount > 0, tag, addedCount, alreadyCount, skippedCap };
  }

  function collectStudySetSummaries(now = Date.now()) {
    const map = new Map();
    const recs = memory.records || {};
    for (const qid of Object.keys(recs)) {
      const r = recs[qid];
      if (!r || !Array.isArray(r.tags) || !r.tags.length) continue;
      const q = QUESTION_MAP.get(qid);
      if (q) {
        if (isExcluded(q)) continue;
      } else if (r.outOfScope || r.poop) {
        continue;
      }
      const done = isDone(r);
      const good = isMastered(r);
      const bad = isBad(r);
      const due = isDueForReview(r, now);
      for (let i = 0; i < r.tags.length; i++) {
        const tag = normalizeTagName(r.tags[i]);
        if (!tag) continue;
        let entry = map.get(tag);
        if (!entry) {
          entry = { tag, total: 0, done: 0, good: 0, bad: 0, due: 0, acc: null };
          map.set(tag, entry);
        }
        entry.total++;
        if (done) entry.done++;
        if (good) entry.good++;
        if (bad) entry.bad++;
        if (due) entry.due++;
      }
    }
    const list = [...map.values()];
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      item.acc = (item.good + item.bad) > 0 ? Math.round((item.good / (item.good + item.bad)) * 100) : null;
    }
    list.sort((a, b) => (b.total - a.total) || (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
    return list;
  }

  function getQuestionsForTag(tag) {
    const clean = normalizeTagName(tag);
    if (!clean) return [];
    return QUESTIONS.filter(q => {
      if (isExcluded(q)) return false;
      const r = getRec(q.id);
      return Array.isArray(r.tags) && r.tags.includes(clean);
    });
  }

  function launchStudySetAction(rawTag, action, trigger) {
    const tag = normalizeTagName(rawTag);
    if (!tag) return;
    if (action === "export") {
      openStudyExportDrawer({ scope: `tag:${tag}`, trigger });
      return;
    }
    const run = () => {
      if (action === "practice" || action === "review") {
        if (state.exam.active) {
          stopExamTimer();
          state.exam.active = false;
        }
        if (state.sharedSet) state.sharedSet.active = false;
        state.mode = action;
        state.view = "quiz";
        state.chapter = 0;
        state.typeFilter = "all";
        state.statusFilter = "all";
        state.tagFilter = tag;
        preTagChapter = null;
        state.searchQuery = "";
        state.multiDrafts = {};
        state.sessionAnswers = {};
        if (action === "review") invalidateGlobalStatsCache();
        closeMobileDrawers();
        rebuildListAndRender(true);
        return;
      }
      const picked = getQuestionsForTag(tag);
      if (action === "exam") {
        if (!picked.length) {
          showToast(`标签「${tag}」下暂无可用于模拟的题目`);
          return;
        }
        startExamWithQuestions(picked, `已载入标签「${tag}」共 ${picked.length} 题，开始模拟自测`, {
          scopeLabel: `标签「${tag}」`,
        });
        return;
      }
      if (action === "share") {
        shareQuestionList(picked, tag);
      }
    };
    if (loader && !loader.isAllLoaded()) {
      showToast("正在载入完整题库…");
      loader.ensureAll().then(run);
      return;
    }
    run();
  }

  function syncTagManagerTriggers() {
    const open = Boolean(state.tagManager && state.tagManager.open);
    $("btnManageTags")?.setAttribute("aria-expanded", open ? "true" : "false");
    $("btnHomeManageTags")?.setAttribute("aria-expanded", open ? "true" : "false");
  }

  function renderTagManagerDrawer() {
    const drawer = $("tagManagerDrawer");
    if (!drawer) return;
    const allTags = collectAllUserTags();
    const act = state.tagManager.activeAction;

    let bodyHtml = "";
    if (!allTags.length) {
      bodyHtml = `<div class="tag-manager-empty">
        <p>暂无自定义标签</p>
        <span>刷题时点击题目右上角「标签」或工具栏「批量打标签」即可创建题单。</span>
      </div>`;
    } else {
      bodyHtml = `<ul class="tag-manager-list">${allTags.map(({ tag, count }) => {
        const safeTag = escapeHtml(tag);
        const isRenaming = act && act.type === "rename" && act.tag === tag;
        const isMerging = act && act.type === "merge" && act.tag === tag;
        const isDeleting = act && act.type === "delete" && act.tag === tag;
        const otherTags = allTags.filter(t => t.tag !== tag);

        let inlineHtml = "";
        if (isRenaming) {
          inlineHtml = `<form class="tag-manager-inline-editor" data-tm-form="rename" data-tm-tag="${safeTag}">
            <input class="tag-manager-inline-input" name="newTag" type="text" maxlength="${MAX_TAG_LENGTH}" value="${safeTag}" placeholder="输入新标签名称" aria-label="重命名标签 ${safeTag}" autocomplete="off" required />
            <div class="tag-manager-inline-btns">
              <button type="submit" class="btn-primary btn-sm">保存</button>
              <button type="button" class="btn-secondary btn-sm" data-tm-cancel="1">取消</button>
            </div>
          </form>`;
        } else if (isMerging) {
          inlineHtml = `<form class="tag-manager-inline-editor" data-tm-form="merge" data-tm-tag="${safeTag}">
            <label class="tag-manager-inline-label">合并「${safeTag}」至：
              <select class="compact-select tag-manager-inline-select" name="targetTag" aria-label="选择合并目标标签">
                ${otherTags.map(o => `<option value="${escapeHtml(o.tag)}">${escapeHtml(o.tag)} (${o.count} 题)</option>`).join("")}
              </select>
            </label>
            <div class="tag-manager-inline-btns">
              <button type="submit" class="btn-primary btn-sm">确认合并</button>
              <button type="button" class="btn-secondary btn-sm" data-tm-cancel="1">取消</button>
            </div>
          </form>`;
        } else if (isDeleting) {
          inlineHtml = `<div class="tag-manager-inline-editor is-danger">
            <p class="tag-manager-confirm-text">确认删除标签「${safeTag}」？将从 ${count} 道题移除。</p>
            <div class="tag-manager-inline-btns">
              <button type="button" class="btn-danger-outline btn-sm" data-tm-confirm-delete="${safeTag}">确认删除</button>
              <button type="button" class="btn-secondary btn-sm" data-tm-cancel="1">取消</button>
            </div>
          </div>`;
        }

        return `<li class="tag-manager-item">
          <div class="tag-manager-item-row">
            <div class="tag-manager-item-info">
              <div class="tag-manager-item-name" title="${safeTag}">${safeTag}</div>
              <div class="tag-manager-item-count">${count} 题</div>
            </div>
            <div class="tag-manager-item-actions">
              <button type="button" class="tag-manager-op-btn${isRenaming ? " active" : ""}" data-tm-op="rename" data-tm-tag="${safeTag}">重命名</button>
              <button type="button" class="tag-manager-op-btn${isMerging ? " active" : ""}" data-tm-op="merge" data-tm-tag="${safeTag}"${otherTags.length === 0 ? " disabled title=\"至少需要 2 个标签才能合并\"" : ""}>合并</button>
              <button type="button" class="tag-manager-op-btn is-danger${isDeleting ? " active" : ""}" data-tm-op="delete" data-tm-tag="${safeTag}">删除</button>
            </div>
          </div>
          ${inlineHtml}
        </li>`;
      }).join("")}</ul>`;
    }

    const html = `
      <div class="tag-manager-header">
        <h2 id="tagManagerTitle" class="tag-manager-title">管理标签</h2>
        <button id="btnCloseTagManager" class="icon-btn" type="button" aria-label="关闭标签管理抽屉">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
        </button>
      </div>
      <div class="tag-manager-body">
        ${bodyHtml}
      </div>
      <div class="tag-manager-footer">
        修改将自动同步至所有设备
      </div>
    `;
    const restore = typeof window.FocusManager?.captureFocus === "function"
      ? window.FocusManager.captureFocus(drawer)
      : null;
    drawer.innerHTML = html;
    if (act && act.type === "rename") {
      const inp = drawer.querySelector(".tag-manager-inline-input");
      if (inp) {
        inp.focus();
        inp.select();
        return;
      }
    }
    if (restore) restore();
  }

  function closeTagManagerDrawer({ restoreFocus = true } = {}) {
    const drawer = $("tagManagerDrawer");
    const backdrop = $("tagManagerBackdrop");
    if (!drawer || !state.tagManager.open) return;
    state.tagManager.open = false;
    state.tagManager.activeAction = null;
    drawer.classList.add("hidden");
    if (backdrop) backdrop.classList.add("hidden");
    syncTagManagerTriggers();
    window.FocusManager?.setOverlayDrawerState(drawer, false, { restoreFocus });
  }

  function openTagManagerDrawer(options = {}) {
    const drawer = $("tagManagerDrawer");
    const backdrop = $("tagManagerBackdrop");
    if (!drawer) return;
    if (state.exportDrawer && state.exportDrawer.open) {
      closeStudyExportDrawer({ restoreFocus: false });
    }
    state.tagManager.open = true;
    state.tagManager.activeAction = null;
    drawer.classList.remove("hidden");
    if (backdrop) backdrop.classList.remove("hidden");
    renderTagManagerDrawer();
    syncTagManagerTriggers();
    const trigger = options.trigger instanceof HTMLElement ? options.trigger : ($("btnManageTags") || $("btnHomeManageTags"));
    window.FocusManager?.setOverlayDrawerState(drawer, true, {
      trigger,
      backdrop,
      initialFocus: "#btnCloseTagManager",
      onClose: () => closeTagManagerDrawer({ restoreFocus: true }),
      label: "管理标签",
    });
  }

  function openBulkTagModal(trigger) {
    const modal = $("bulkTagModal");
    if (!modal) return;
    const count = state.list.length;
    if (!count) {
      showToast("当前筛选列表暂无可打标签的题目");
      return;
    }
    const desc = $("bulkTagDesc");
    if (desc) {
      desc.textContent = `将为当前筛选列表中的 ${count} 道题目批量添加自定义标签。`;
    }
    const inp = $("bulkTagInput");
    if (inp) inp.value = "";
    const chips = $("bulkTagChips");
    if (chips) {
      const allTags = collectAllUserTags();
      if (allTags.length) {
        chips.classList.remove("hidden");
        chips.innerHTML = allTags
          .slice(0, 12)
          .map(({ tag, count: c }) => `<button type="button" class="bulk-tag-chip" data-bulk-chip="${escapeHtml(tag)}">${escapeHtml(tag)} <em>${c}</em></button>`)
          .join("");
      } else {
        chips.classList.add("hidden");
        chips.innerHTML = "";
      }
    }
    const opener = trigger instanceof HTMLElement ? trigger : $("btnBulkTagSet");
    window.FocusManager?.openModalDialog(modal, opener, inp || $("btnCloseBulkTagModal"));
  }

  function closeBulkTagModal() {
    const modal = $("bulkTagModal");
    if (!modal) return;
    window.FocusManager?.closeModalDialog(modal);
  }

  async function copyTextToClipboard(text) {
    if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {}
    }
    return false;
  }

  function buildQuestionPermalink(q) {
    const url = new URL(location.href);
    url.hash = "";
    url.searchParams.delete("set");
    url.searchParams.delete("view");
    url.searchParams.set("q", String(q.id));
    if (Number.isInteger(q.chapter) && q.chapter > 0) {
      url.searchParams.set("ch", String(q.chapter));
    } else {
      url.searchParams.delete("ch");
    }
    return url.toString();
  }

  async function copyQuestionPermalink(q) {
    if (!q) return;
    const link = buildQuestionPermalink(q);
    const ok = await copyTextToClipboard(link);
    showToast(ok ? "已复制本题直达链接" : "复制失败，请手动复制地址栏链接");
  }

  function bytesToBase64Url(bytes) {
    let bin = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function base64UrlToBytes(b64url) {
    if (typeof b64url !== "string" || !/^[A-Za-z0-9_-]+$/.test(b64url)) {
      throw new Error("Invalid base64url");
    }
    const pad = b64url.length % 4 === 0 ? "" : "=".repeat(4 - (b64url.length % 4));
    const bin = atob(b64url.replace(/-/g, "+").replace(/_/g, "/") + pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function streamTransformBytes(bytes, stream, maxBytes) {
    const writer = stream.writable.getWriter();
    const writePromise = writer.write(bytes).then(() => writer.close()).catch(err => err);
    const reader = stream.readable.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (maxBytes && total > maxBytes) {
          await reader.cancel();
          throw new Error("Payload exceeds max size");
        }
        chunks.push(value);
      }
      const writeErr = await writePromise;
      if (writeErr instanceof Error) throw writeErr;
    } finally {
      try { reader.releaseLock(); } catch {}
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (let i = 0; i < chunks.length; i++) {
      out.set(chunks[i], offset);
      offset += chunks[i].byteLength;
    }
    return out;
  }

  async function encodeStudySetPayload(title, ids) {
    const cleanTitle = String(title || "分享题单").trim().slice(0, 60) || "分享题单";
    const cleanIds = [];
    const seen = new Set();
    for (let i = 0; i < ids.length; i++) {
      const id = String(ids[i] || "").trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      cleanIds.push(id);
      if (cleanIds.length >= MAX_STUDY_SET_IDS) break;
    }
    const jsonBytes = new TextEncoder().encode(JSON.stringify({ v: 1, t: cleanTitle, q: cleanIds }));
    if (typeof CompressionStream === "function") {
      try {
        const compressed = await streamTransformBytes(jsonBytes, new CompressionStream("deflate-raw"), MAX_DECOMPRESSED_SET_BYTES);
        return "z." + bytesToBase64Url(compressed);
      } catch {}
    }
    return "u." + bytesToBase64Url(jsonBytes);
  }

  async function decodeStudySetPayload(raw) {
    if (typeof raw !== "string") throw new Error("Empty payload");
    const trimmed = raw.trim();
    if (trimmed.length < 3 || trimmed.length > MAX_STUDY_SET_URL_CHARS) {
      throw new Error("Invalid payload length");
    }
    let bytes;
    if (trimmed.startsWith("z.")) {
      if (typeof DecompressionStream !== "function") {
        throw new Error("DecompressionStream unavailable");
      }
      const compressed = base64UrlToBytes(trimmed.slice(2));
      bytes = await streamTransformBytes(compressed, new DecompressionStream("deflate-raw"), MAX_DECOMPRESSED_SET_BYTES);
    } else if (trimmed.startsWith("u.")) {
      bytes = base64UrlToBytes(trimmed.slice(2));
      if (bytes.byteLength > MAX_DECOMPRESSED_SET_BYTES) throw new Error("Payload too large");
    } else {
      throw new Error("Unsupported study set encoding");
    }
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    if (!parsed || parsed.v !== 1 || !Array.isArray(parsed.q)) {
      throw new Error("Invalid study set schema");
    }
    const title = typeof parsed.t === "string" ? parsed.t.trim().slice(0, 60) : "";
    const seen = new Set();
    const ids = [];
    for (let i = 0; i < parsed.q.length; i++) {
      const id = typeof parsed.q[i] === "string" ? parsed.q[i].trim() : "";
      if (!id || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
      if (ids.length >= MAX_STUDY_SET_IDS) break;
    }
    if (!ids.length) throw new Error("Empty study set");
    return { title: title || "分享题单", ids };
  }

  async function shareQuestionList(list, title) {
    const items = Array.isArray(list) ? list : [];
    if (!items.length) {
      showToast("当前筛选下暂无可分享的题目");
      return;
    }
    if (items.length > MAX_STUDY_SET_IDS) {
      showToast(`当前题单共 ${items.length} 题，超出 ${MAX_STUDY_SET_IDS} 题上限，请先缩小筛选范围后再分享`);
      return;
    }
    try {
      const payload = await encodeStudySetPayload(title || "分享题单", items.map(q => q.id));
      const url = new URL(location.href);
      url.hash = "";
      url.searchParams.delete("q");
      url.searchParams.delete("ch");
      url.searchParams.delete("view");
      url.searchParams.set("set", payload);
      const finalUrl = url.toString();
      if (finalUrl.length > MAX_STUDY_SET_URL_CHARS) {
        showToast(`分享链接超出 ${MAX_STUDY_SET_URL_CHARS} 字符上限，请减少题目数量后重试`);
        return;
      }
      const ok = await copyTextToClipboard(finalUrl);
      showToast(ok ? `已复制分享题单链接（共 ${items.length} 题）` : "复制失败，请检查浏览器剪贴板权限");
    } catch {
      showToast("生成分享题单链接失败，请稍后重试");
    }
  }

  async function handleShareCurrentSet() {
    const list = state.list || [];
    const title = state.tagFilter
      ? state.tagFilter
      : (state.sharedSet && state.sharedSet.active && state.sharedSet.title)
        ? state.sharedSet.title
        : getStageTitle();
    return shareQuestionList(list, title);
  }

  function renderSharedSetBanner() {
    const banner = $("sharedSetBanner");
    if (!banner) return;
    const ss = state.sharedSet;
    if (!ss || !Array.isArray(ss.ids) || !ss.ids.length || state.mode === "exam") {
      banner.classList.add("hidden");
      return;
    }
    banner.classList.remove("hidden");
    const titleEl = $("sharedSetTitle");
    const metaEl = $("sharedSetMeta");
    if (titleEl) titleEl.textContent = `分享题单：${ss.title || "未命名题单"}`;
    if (metaEl) {
      const ignored = ss.missingCount > 0 ? ` · 已忽略 ${ss.missingCount} 道无效题` : "";
      metaEl.textContent = `共 ${ss.ids.length} 题 · 链接只读快照${ignored}`;
    }
    const practiceBtn = $("btnSharedSetPractice");
    if (practiceBtn) {
      practiceBtn.classList.toggle("hidden", !!(ss.active && state.mode === "practice"));
    }
  }

  function startSharedSetPractice() {
    if (!state.sharedSet || !state.sharedSet.ids.length) return;
    state.sharedSet.active = true;
    state.mode = "practice";
    state.view = "quiz";
    state.chapter = 0;
    state.typeFilter = "all";
    state.statusFilter = "all";
    state.tagFilter = "";
    preTagChapter = null;
    state.searchQuery = "";
    rebuildListAndRender(true);
  }

  function startSharedSetExam() {
    if (!state.sharedSet || !state.sharedSet.ids.length) return;
    const picked = state.sharedSet.ids
      .map(id => QUESTION_MAP.get(id))
      .filter(q => q && !isExcluded(q));
    if (!picked.length) {
      showToast("分享题单中的题目均已排除，暂无可用模拟题目");
      return;
    }
    startExamWithQuestions(picked, `已载入分享题单 ${picked.length} 题，开始模拟自测`);
  }

  function saveSharedSetAsTag() {
    if (!state.sharedSet || !state.sharedSet.ids.length) return;
    const tag = normalizeTagName(state.sharedSet.title || "分享题单") || "分享题单";
    const now = Date.now();
    let addedCount = 0;
    let skippedCap = 0;
    for (let i = 0; i < state.sharedSet.ids.length; i++) {
      const qid = state.sharedSet.ids[i];
      if (!QUESTION_MAP.has(qid)) continue;
      const rec = ensureRec(qid);
      if (rec.tags.includes(tag)) continue;
      if (rec.tags.length >= MAX_TAGS_PER_QUESTION) {
        skippedCap++;
        continue;
      }
      rec.tagMeta[tag] = { active: true, ts: now };
      rec.tags = Object.keys(rec.tagMeta).filter(k => rec.tagMeta[k] && rec.tagMeta[k].active).sort();
      touchRec(rec, qid);
      addedCount++;
    }
    if (addedCount > 0) {
      invalidateUserTagsCache();
      saveMemory(false, { sync: "scheduled" });
      syncTagFilterOptions();
      const curQ = state.list[state.index];
      if (curQ) renderQuestionTags(curQ, getRec(curQ.id));
    }
    const suffix = skippedCap > 0 ? `（${skippedCap} 题已达 10 标签上限）` : "";
    showToast(addedCount > 0
      ? `已将 ${addedCount} 题存为标签「${tag}」${suffix}`
      : `该题单题目均已包含标签「${tag}」${suffix}`);
  }

  function clearQueryParams(keys) {
    try {
      if (typeof history !== "undefined" && typeof history.replaceState === "function" && typeof URL === "function") {
        const url = new URL(location.href);
        let changed = false;
        for (let i = 0; i < keys.length; i++) {
          if (url.searchParams.has(keys[i])) {
            url.searchParams.delete(keys[i]);
            changed = true;
          }
        }
        if (changed) {
          history.replaceState(null, "", url.toString());
        }
      }
    } catch {}
  }

  function dismissSharedSet() {
    const banner = $("sharedSetBanner");
    const wasFocusInBanner = Boolean(banner && document.activeElement instanceof Node && banner.contains(document.activeElement));
    state.sharedSet = null;
    clearQueryParams(["set"]);
    rebuildListAndRender(true);
    if (wasFocusInBanner && window.FocusManager && typeof window.FocusManager.focusSafely === "function") {
      window.FocusManager.focusSafely($("stageTitle"), { allowTabindexFallback: true });
    }
  }

  function syncSrsUI() {
    const isQueueMode = state.mode === "review" || state.mode === "wrong";
    const planHeader = $("srsPlanHeader");
    const countdownPill = $("examCountdownPill");
    const dateInput = $("stageExamDateInput");
    const clearBtn = $("btnClearStageExamDate");
    const examDate = (memory.prefs && memory.prefs.examDate) || "";

    if (planHeader) {
      planHeader.classList.toggle("hidden", !isQueueMode);
    }
    if (countdownPill) {
      const label = formatExamCountdown(examDate);
      countdownPill.textContent = label;
      countdownPill.classList.toggle("hidden", !label);
    }
    if (dateInput) {
      if (dateInput.value !== examDate) dateInput.value = examDate;
    }
    if (clearBtn) {
      clearBtn.classList.toggle("hidden", !examDate);
    }

    const queueBar = $("reviewQueueBar");
    if (queueBar) {
      queueBar.classList.toggle("hidden", !isQueueMode);
    }
    const sortSel = $("reviewSortSelect");
    if (sortSel) {
      sortSel.value = (memory.prefs && memory.prefs.reviewSort) || "overdueFirst";
    }
    const capSel = $("reviewCapSelect");
    if (capSel) {
      capSel.value = String(Number(memory.prefs && memory.prefs.dailyReviewCap) || 0);
    }
    const presetSel = $("srsPresetSelect");
    if (presetSel) {
      presetSel.value = (memory.prefs && memory.prefs.srsPreset) || "standard";
    }
    const postponeBtn = $("btnPostponeBacklog");
    if (postponeBtn) {
      postponeBtn.classList.toggle("hidden", state.mode !== "review");
    }
  }

  function updateSrsExamDate(rawValue, opts = {}) {
    const clean = normalizeExamDate(rawValue);
    if (rawValue && !clean) {
      showToast("考试日期格式无效");
      return;
    }
    memory.prefs.examDate = clean;
    const daysLeft = getDaysUntilExam(clean);
    if (clean && daysLeft !== null && daysLeft >= 1 && memory.prefs.srsPreset === "standard") {
      memory.prefs.srsPreset = "examDate";
    } else if (!clean && memory.prefs.srsPreset === "examDate") {
      memory.prefs.srsPreset = "standard";
    }
    touchPrefs();
    saveMemory(false, { sync: "scheduled" });
    if (opts.fromHome || state.view === "home") {
      renderHome();
    } else {
      syncSrsUI();
      renderQuizView(false);
    }
    if (clean) {
      showToast(`已设置考期 ${clean}（${formatExamCountdown(clean)}）`);
    } else {
      showToast("已清除考试日期，恢复常规复习间隔");
    }
  }

  function updateSrsPreset(preset, opts = {}) {
    if (!VALID_SRS_PRESETS.has(preset)) return;
    if (preset === "examDate" && !memory.prefs.examDate) {
      showToast("请先设置考试日期，即可开启考期自适应");
      if (opts.fromHome || state.view === "home") renderHome();
      else syncSrsUI();
      return;
    }
    memory.prefs.srsPreset = preset;
    touchPrefs();
    saveMemory(false, { sync: "scheduled" });
    if (opts.fromHome || state.view === "home") {
      renderHome();
    } else {
      syncSrsUI();
      renderQuizView(false);
    }
    const names = { standard: "标准间隔", cram: "考前冲刺", examDate: "考期自适应" };
    showToast(`复习节奏已切换为「${names[preset]}」`);
  }

  function updateReviewSort(sortMode) {
    if (!VALID_REVIEW_SORTS.has(sortMode)) return;
    memory.prefs.reviewSort = sortMode;
    if (sortMode === "random") {
      state.randomOrderMap = new Map();
    }
    touchPrefs();
    saveMemory(false, { sync: "scheduled" });
    rebuildListAndRender(true);
  }

  function updateDailyReviewCap(capValue) {
    const num = Number(capValue) || 0;
    if (!VALID_REVIEW_CAPS.has(num)) return;
    memory.prefs.dailyReviewCap = num;
    touchPrefs();
    saveMemory(false, { sync: "scheduled" });
    rebuildListAndRender(true);
  }

  function postponeReviewBacklog() {
    const now = Date.now();
    const dueQuestions = QUESTIONS.filter(q => {
      if (isExcluded(q)) return false;
      const r = getRec(q.id);
      return isDueForReview(r, now);
    });
    const cap = Number(memory.prefs && memory.prefs.dailyReviewCap) || 0;
    const keepToday = cap > 0 ? cap : 30;
    if (dueQuestions.length <= keepToday) {
      showToast(`当前待复习 ${dueQuestions.length} 题，在今日目标（${keepToday} 题）内，无需顺延`);
      return 0;
    }
    dueQuestions.sort((a, b) => {
      const ra = getRec(a.id);
      const rb = getRec(b.id);
      const ta = ra.nextReviewAt > 0 ? ra.nextReviewAt : Number.MAX_SAFE_INTEGER;
      const tb = rb.nextReviewAt > 0 ? rb.nextReviewAt : Number.MAX_SAFE_INTEGER;
      if (ta !== tb) return ta - tb;
      return (Number(rb.wrongCount) || 0) - (Number(ra.wrongCount) || 0);
    });
    const excess = dueQuestions.slice(keepToday);
    const daysUntilExam = getDaysUntilExam(memory.prefs && memory.prefs.examDate, now);
    let spreadDays = 3;
    if (daysUntilExam !== null && daysUntilExam >= 1) {
      spreadDays = Math.max(1, Math.min(3, daysUntilExam - 1));
    }
    if (!confirm(`将本科目 ${excess.length} 道到期题顺延至未来 ${spreadDays} 天，今天保留 ${keepToday} 道。确定顺延吗？`)) return 0;
    const todayStart = new Date(now);
    todayStart.setHours(0, 0, 0, 0);
    const baseMs = todayStart.getTime() + 9 * 3600 * 1000;
    excess.forEach((q, idx) => {
      const dayOffset = (idx % spreadDays) + 1;
      const rec = ensureRec(q.id);
      rec.nextReviewAt = baseMs + dayOffset * DAY_MS;
      touchRec(rec, q.id);
    });
    cachedGlobalStats = null;
    cachedChapterStats.clear();
    saveMemory(true, { sync: "scheduled" });
    rebuildListAndRender(true);
    showToast(`已将 ${excess.length} 题积压均匀顺延至未来 ${spreadDays} 天，今日保留 ${keepToday} 题`);
    return excess.length;
  }

  const MOBILE_STATUS_LABELS = {
    unseen: "未作答",
    wrong: "答错",
    fuzzy: "模糊",
    mastered: "已掌握",
    due: "待复习",
  };
  const MOBILE_EXCLUDED_LABELS = {
    outOfScope: "仅超纲",
    poop: "仅 💩",
  };

  function getActiveMobileFilterParts() {
    const parts = [];
    if (state.typeFilter && state.typeFilter !== "all") {
      const sel = $("typeSelect");
      const opt = sel && sel.options ? Array.from(sel.options).find(o => o.value === state.typeFilter) : null;
      const label = opt ? opt.textContent.replace(/^题型[:：]\s*/, "").trim() : state.typeFilter;
      parts.push(label || state.typeFilter);
    }
    if (state.statusFilter && state.statusFilter !== "all") {
      parts.push(MOBILE_STATUS_LABELS[state.statusFilter] || state.statusFilter);
    }
    if (state.tagFilter) {
      parts.push(`#${state.tagFilter}`);
    }
    if (state.mode === "excluded" && state.excludedFilter && state.excludedFilter !== "all") {
      parts.push(MOBILE_EXCLUDED_LABELS[state.excludedFilter] || state.excludedFilter);
    }
    if (state.chapter > 0 && state.mode !== "exam" && !(state.sharedSet && state.sharedSet.active) && typeof getChapterSubtopicFilter === "function") {
      const stFilter = getChapterSubtopicFilter(state.chapter);
      if (stFilter.include.length) parts.push(`仅练${stFilter.include.length}主题`);
      if (stFilter.exclude.length) parts.push(`排${stFilter.exclude.length}主题`);
    } else if (state.chapter === 0 && typeof isQueueSubtopicMode === "function" && isQueueSubtopicMode(state.mode) && !(state.sharedSet && state.sharedSet.active) && state.queueSubtopicFilter instanceof Set && state.queueSubtopicFilter.size > 0) {
      parts.push(`已选${state.queueSubtopicFilter.size}主题`);
    }
    return parts;
  }

  function computeChapterSubtopicCounts(chNum) {
    const counts = new Map();
    let totalBase = 0;
    const qs = CHAPTER_QUESTIONS.get(chNum) || [];
    const now = Date.now();
    const qLower = state.searchQuery.trim().toLowerCase();
    for (let i = 0; i < qs.length; i++) {
      const q = qs[i];
      const r = getRec(q.id);
      if (qLower) {
        const hay = getSearchIndex().get(q.id) || "";
        const noteHay = (r.note || "").toLowerCase();
        if (!hay.includes(qLower) && !noteHay.includes(qLower)) continue;
      }
      if (state.mode === "excluded") {
        if (!isExcluded(q)) continue;
        if (state.excludedFilter === "outOfScope" && !hasEffectiveTag(q, "outOfScope")) continue;
        if (state.excludedFilter === "poop" && !hasEffectiveTag(q, "poop")) continue;
      } else {
        if (isExcluded(q)) continue;
        if (state.mode === "wrong" && !isActiveWrong(r)) continue;
        if (state.mode === "bookmark" && !r.bookmarked) continue;
        if (state.mode === "notes" && !(r.note && r.note.trim())) continue;
        if (state.mode === "review" && !isDueForReview(r, now)) continue;
      }
      if (state.tagFilter && !(Array.isArray(r.tags) && r.tags.includes(state.tagFilter))) continue;
      if (state.typeFilter !== "all" && state.typeFilter !== q.type && state.typeFilter !== q.subType) continue;
      if (state.statusFilter !== "all") {
        if (state.statusFilter === "unseen" && isDone(r)) continue;
        if (state.statusFilter === "wrong" && !isBad(r)) continue;
        if (state.statusFilter === "fuzzy" && !isFuzzy(r)) continue;
        if (state.statusFilter === "mastered" && !isMastered(r)) continue;
        if (state.statusFilter === "due" && !isDueForReview(r, now)) continue;
      }
      totalBase++;
      const st = typeof q.subtopic === "string" ? q.subtopic.trim() : "";
      if (st) counts.set(st, (counts.get(st) || 0) + 1);
    }
    return { counts, totalBase };
  }

  function buildSubtopicFilterBarHtml(chNum, subtopics, filter, countsMap, totalBase, matchedCount) {
    const mode = filter.mode === "exclude" ? "exclude" : "include";
    const includeSet = new Set(filter.include || []);
    const excludeSet = new Set(filter.exclude || []);
    const active = hasActiveSubtopicFilter(filter);
    let summaryText = `共 ${totalBase} 题`;
    if (active) {
      const parts = [];
      if (includeSet.size) parts.push(`仅练 ${includeSet.size} 项`);
      if (excludeSet.size) parts.push(`排除 ${excludeSet.size} 项`);
      summaryText = `${parts.join(" · ")} · 匹配 ${matchedCount} / ${totalBase} 题`;
    }
    const chipsHtml = subtopics.map(st => {
      const cnt = countsMap.get(st) || 0;
      const chipState = includeSet.has(st) ? "include" : excludeSet.has(st) ? "exclude" : "neutral";
      const prefix = chipState === "include" ? "✓" : chipState === "exclude" ? "✕" : "";
      const stateLabel = chipState === "include" ? "已选仅练" : chipState === "exclude" ? "已排除" : "未筛选";
      const ariaLabel = `${st}，${cnt} 题，当前${stateLabel}`;
      return `<button type="button" class="subtopic-chip is-${chipState}" data-subtopic="${escapeHtml(st)}" data-subtopic-state="${chipState}" aria-pressed="${chipState !== "neutral" ? "true" : "false"}" aria-label="${escapeHtml(ariaLabel)}">${prefix ? `<span class="subtopic-chip-mark" aria-hidden="true">${prefix}</span>` : ""}<span class="subtopic-chip-label">${escapeHtml(st)}</span><span class="subtopic-chip-count">${cnt}</span></button>`;
    }).join("");
    return `<div class="subtopic-bar-head">`
      + `<span class="subtopic-bar-title">子主题</span>`
      + `<div class="subtopic-mode-switch" role="group" aria-label="子主题筛选模式">`
      + `<button type="button" class="subtopic-mode-btn${mode === "include" ? " active" : ""}" data-subtopic-mode="include" aria-pressed="${mode === "include" ? "true" : "false"}">仅练选中</button>`
      + `<button type="button" class="subtopic-mode-btn${mode === "exclude" ? " active" : ""}" data-subtopic-mode="exclude" aria-pressed="${mode === "exclude" ? "true" : "false"}">排除选中</button>`
      + `</div>`
      + `<span class="subtopic-summary${matchedCount === 0 && active ? " is-zero" : ""}" role="status" aria-live="polite">${escapeHtml(summaryText)}</span>`
      + (active ? `<button type="button" class="subtopic-clear-btn" data-subtopic-clear="true" aria-label="清空本章子主题筛选">清空</button>` : "")
      + `</div>`
      + `<div class="subtopic-chips" role="group" aria-label="本章子主题标签">${chipsHtml}</div>`;
  }

  function computeQueueSubtopicCounts() {
    const counts = new Map();
    let totalBase = 0;
    const now = Date.now();
    const qLower = state.searchQuery.trim().toLowerCase();
    for (let i = 0; i < QUESTIONS.length; i++) {
      const q = QUESTIONS[i];
      if (isExcluded(q)) continue;
      const r = getRec(q.id);
      if (qLower) {
        const hay = getSearchIndex().get(q.id) || "";
        const noteHay = (r.note || "").toLowerCase();
        if (!hay.includes(qLower) && !noteHay.includes(qLower)) continue;
      }
      if (state.mode === "wrong" && !isActiveWrong(r)) continue;
      if (state.mode === "bookmark" && !r.bookmarked) continue;
      if (state.mode === "notes" && !(r.note && r.note.trim())) continue;
      if (state.mode === "review" && !isDueForReview(r, now)) continue;
      if (state.tagFilter && !(Array.isArray(r.tags) && r.tags.includes(state.tagFilter))) continue;
      if (state.typeFilter !== "all" && state.typeFilter !== q.type && state.typeFilter !== q.subType) continue;
      if (state.statusFilter !== "all") {
        if (state.statusFilter === "unseen" && isDone(r)) continue;
        if (state.statusFilter === "wrong" && !isBad(r)) continue;
        if (state.statusFilter === "fuzzy" && !isFuzzy(r)) continue;
        if (state.statusFilter === "mastered" && !isMastered(r)) continue;
        if (state.statusFilter === "due" && !isDueForReview(r, now)) continue;
      }
      totalBase++;
      const st = typeof q.subtopic === "string" ? q.subtopic.trim() : "";
      if (st) counts.set(st, (counts.get(st) || 0) + 1);
    }
    return { counts, totalBase };
  }

  function buildQueueSubtopicFilterBarHtml(subtopics, selectedSet, countsMap, totalBase, matchedCount) {
    const active = selectedSet.size > 0;
    const summaryText = active
      ? `已选 ${selectedSet.size} 项 · 匹配 ${matchedCount} / ${totalBase} 题`
      : `共 ${totalBase} 题`;
    const chipsHtml = subtopics.map(st => {
      const cnt = countsMap.get(st) || 0;
      const isSelected = selectedSet.has(st);
      const chipState = isSelected ? "include" : "neutral";
      const ariaLabel = `${st}，${cnt} 题，${isSelected ? "已选" : "未选"}`;
      return `<button type="button" class="subtopic-chip is-${chipState}" data-queue-subtopic="${escapeHtml(st)}" data-subtopic-state="${chipState}" aria-pressed="${isSelected ? "true" : "false"}" aria-label="${escapeHtml(ariaLabel)}">${isSelected ? `<span class="subtopic-chip-mark" aria-hidden="true">✓</span>` : ""}<span class="subtopic-chip-label">${escapeHtml(st)}</span><span class="subtopic-chip-count">${cnt}</span></button>`;
    }).join("");
    return `<div class="subtopic-bar-head">`
      + `<span class="subtopic-bar-title">子主题筛选</span>`
      + `<span class="subtopic-summary${matchedCount === 0 && active ? " is-zero" : ""}" role="status" aria-live="polite">${escapeHtml(summaryText)}</span>`
      + (active ? `<button type="button" class="subtopic-clear-btn" data-queue-subtopic-clear="true" aria-label="清空当前队列子主题筛选">清空</button>` : "")
      + `</div>`
      + `<div class="subtopic-chips" role="group" aria-label="当前队列子主题标签">${chipsHtml}</div>`;
  }

  function renderSubtopicFilterBar() {
    const bar = $("subtopicFilterBar");
    if (!bar) return;
    const useSharedSet = !!(state.sharedSet && state.sharedSet.active && (state.mode === "practice" || state.mode === "study"));
    if (state.chapter === 0 && typeof isQueueSubtopicMode === "function" && isQueueSubtopicMode(state.mode) && !useSharedSet) {
      const selectedSet = state.queueSubtopicFilter instanceof Set ? state.queueSubtopicFilter : new Set();
      const { counts, totalBase } = computeQueueSubtopicCounts();
      const allStSet = new Set(counts.keys());
      selectedSet.forEach(st => allStSet.add(st));
      const subtopics = Array.from(allStSet).sort((a, b) => {
        const diff = (counts.get(b) || 0) - (counts.get(a) || 0);
        return diff !== 0 ? diff : a.localeCompare(b);
      });
      if (!subtopics.length) {
        bar.classList.add("hidden");
        return;
      }
      const matchedCount = state.uncappedTotal ?? state.list.length;
      bar.classList.remove("hidden");
      const html = buildQueueSubtopicFilterBarHtml(subtopics, selectedSet, counts, totalBase, matchedCount);
      if (bar._lastRenderedHtml === html) return;
      preserveContainerFocus(bar, () => {
        bar.innerHTML = html;
        bar._lastRenderedHtml = html;
      });
      return;
    }
    const show = state.chapter > 0 && state.mode !== "exam" && !useSharedSet;
    if (!show) {
      bar.classList.add("hidden");
      return;
    }
    const subtopics = getChapterSubtopics(state.chapter);
    if (!subtopics.length) {
      bar.classList.add("hidden");
      return;
    }
    const filter = getChapterSubtopicFilter(state.chapter);
    const { counts, totalBase } = computeChapterSubtopicCounts(state.chapter);
    const matchedCount = state.list.length;
    bar.classList.remove("hidden");
    const html = buildSubtopicFilterBarHtml(state.chapter, subtopics, filter, counts, totalBase, matchedCount);
    if (bar._lastRenderedHtml === html) return;
    preserveContainerFocus(bar, () => {
      bar.innerHTML = html;
      bar._lastRenderedHtml = html;
    });
  }

  function syncMobileFilterDisclosureUI() {
    const quizView = $("quizView");
    const toggleBtn = $("btnMobileFiltersToggle");
    const summaryEl = $("mobileFilterSummary");
    const badgeEl = $("mobileFilterCountBadge");
    const isExam = state.mode === "exam";
    const isOpen = !isExam && !!state.mobileFiltersOpen;
    if (quizView) quizView.classList.toggle("mobile-filters-open", isOpen);
    if (!toggleBtn) return;
    toggleBtn.classList.toggle("hidden", isExam);
    setExpandedState(toggleBtn, isOpen, "filterBar chapterTagBar");
    const activeParts = getActiveMobileFilterParts();
    const hasActive = activeParts.length > 0;
    toggleBtn.classList.toggle("has-active-filters", hasActive);
    if (summaryEl) {
      summaryEl.textContent = hasActive ? activeParts.join(" · ") : "";
      summaryEl.classList.toggle("hidden", !hasActive);
    }
    if (badgeEl) {
      badgeEl.textContent = hasActive ? String(activeParts.length) : "0";
      badgeEl.classList.toggle("hidden", !hasActive);
    }
    toggleBtn.title = hasActive ? `筛选条件：${activeParts.join("、")}` : "筛选";
  }

  function setMobileFiltersOpen(open) {
    state.mobileFiltersOpen = !!open;
    syncMobileFilterDisclosureUI();
  }

  const DESKTOP_TOOLBAR_TIER_KEY = "quiz_desktop_toolbar_tier_v1";
  const DESKTOP_TOOLBAR_TIERS = ["collapsed", "compact", "expanded"];

  function normalizeDesktopToolbarTier(tier) {
    return DESKTOP_TOOLBAR_TIERS.includes(tier) ? tier : "expanded";
  }

  function loadDesktopToolbarTier() {
    try {
      return normalizeDesktopToolbarTier(localStorage.getItem(DESKTOP_TOOLBAR_TIER_KEY));
    } catch (e) {
      return "expanded";
    }
  }

  function saveDesktopToolbarTier(tier) {
    try {
      localStorage.setItem(DESKTOP_TOOLBAR_TIER_KEY, normalizeDesktopToolbarTier(tier));
    } catch (e) {}
  }

  function getDesktopToolbarTier1Parts() {
    const parts = [];
    if (state.typeFilter && state.typeFilter !== "all") {
      const sel = $("typeSelect");
      const opt = sel && sel.options ? Array.from(sel.options).find(o => o.value === state.typeFilter) : null;
      const label = opt ? opt.textContent.replace(/^题型[:：]\s*/, "").trim() : state.typeFilter;
      parts.push(label || state.typeFilter);
    }
    if (state.statusFilter && state.statusFilter !== "all") {
      parts.push(MOBILE_STATUS_LABELS[state.statusFilter] || state.statusFilter);
    }
    if (state.tagFilter) {
      parts.push(`#${state.tagFilter}`);
    }
    if (state.mode === "excluded" && state.excludedFilter && state.excludedFilter !== "all") {
      parts.push(MOBILE_EXCLUDED_LABELS[state.excludedFilter] || state.excludedFilter);
    }
    return parts;
  }

  function getDesktopToolbarTier2Parts() {
    const parts = [];
    if (state.chapter > 0 && state.mode !== "exam" && !(state.sharedSet && state.sharedSet.active) && typeof getChapterSubtopicFilter === "function") {
      const stFilter = getChapterSubtopicFilter(state.chapter);
      if (stFilter.include.length) parts.push(`仅练${stFilter.include.length}主题`);
      if (stFilter.exclude.length) parts.push(`排${stFilter.exclude.length}主题`);
    } else if (state.chapter === 0 && typeof isQueueSubtopicMode === "function" && isQueueSubtopicMode(state.mode) && !(state.sharedSet && state.sharedSet.active) && state.queueSubtopicFilter instanceof Set && state.queueSubtopicFilter.size > 0) {
      parts.push(`已选${state.queueSubtopicFilter.size}主题`);
    }
    const prefs = (typeof memory !== "undefined" && memory && memory.prefs) ? memory.prefs : null;
    if (prefs && prefs.autoNext) parts.push("自动下一题");
    if (prefs && prefs.shuffleQuestions && state.mode !== "study") parts.push("题目乱序");
    if (prefs && prefs.shuffleOptions) parts.push("选项乱序");
    if (state.chapter > 0 && state.mode !== "exam" && typeof getChapterTag === "function") {
      const ct = getChapterTag(state.chapter);
      if (ct && ct.outOfScope) parts.push("整章超纲");
      if (ct && ct.poop) parts.push("整章 💩");
    }
    return parts;
  }

  function getDesktopToolbarHiddenActiveParts(tier) {
    const normalized = normalizeDesktopToolbarTier(tier);
    if (normalized === "expanded") return [];
    const tier2 = getDesktopToolbarTier2Parts();
    if (normalized === "compact") return tier2;
    return getDesktopToolbarTier1Parts().concat(tier2);
  }

  function isElementHiddenByDesktopTier(el, tier) {
    if (!el) return false;
    const normalized = normalizeDesktopToolbarTier(tier);
    if (normalized === "expanded") return false;
    const chTagBar = $("chapterTagBar");
    if (chTagBar && typeof chTagBar.contains === "function" && chTagBar.contains(el)) return true;
    const filterBar = $("filterBar");
    if (normalized === "collapsed") {
      return !!(filterBar && typeof filterBar.contains === "function" && filterBar.contains(el));
    }
    const subtopicBar = $("subtopicFilterBar");
    if (subtopicBar && typeof subtopicBar.contains === "function" && subtopicBar.contains(el)) return true;
    const tier2Ids = ["btnShareSet", "btnBulkTagSet", "btnAutoNext", "btnShuffleQuestions", "btnShuffleOptions", "btnReshuffle"];
    for (const id of tier2Ids) {
      const ctrl = $(id);
      if (ctrl && (ctrl === el || (typeof ctrl.contains === "function" && ctrl.contains(el)))) return true;
    }
    return false;
  }

  function syncDesktopToolbarUI() {
    const quizView = $("quizView");
    const control = $("desktopToolbarControl");
    const summaryBtn = $("btnDesktopFilterSummary");
    const summaryEl = $("desktopFilterSummary");
    const badgeEl = $("desktopFilterCountBadge");
    const isExam = state.mode === "exam";
    const tier = normalizeDesktopToolbarTier(state.desktopToolbarTier);
    state.desktopToolbarTier = tier;

    if (quizView) {
      if (isExam) {
        if (typeof quizView.removeAttribute === "function") quizView.removeAttribute("data-desktop-toolbar-tier");
      } else {
        quizView.setAttribute("data-desktop-toolbar-tier", tier);
      }
    }
    if (control) {
      control.classList.toggle("hidden", isExam);
    }

    const tierBtnMap = [
      { id: "btnDesktopTierCollapsed", key: "collapsed", expanded: tier !== "collapsed" },
      { id: "btnDesktopTierCompact", key: "compact", expanded: tier !== "collapsed" },
      { id: "btnDesktopTierExpanded", key: "expanded", expanded: tier === "expanded" },
    ];
    for (const item of tierBtnMap) {
      const btn = $(item.id);
      if (!btn) continue;
      const isActive = !isExam && tier === item.key;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-pressed", isActive ? "true" : "false");
      btn.setAttribute("aria-expanded", !isExam && item.expanded ? "true" : "false");
    }

    if (summaryBtn) {
      const hiddenParts = isExam ? [] : getDesktopToolbarHiddenActiveParts(tier);
      const hasHidden = hiddenParts.length > 0;
      summaryBtn.classList.toggle("hidden", !hasHidden);
      summaryBtn.setAttribute("aria-expanded", "false");
      if (summaryEl) {
        summaryEl.textContent = hasHidden ? hiddenParts.join(" · ") : "";
      }
      if (badgeEl) {
        badgeEl.textContent = hasHidden ? String(hiddenParts.length) : "0";
      }
      const nextHint = tier === "collapsed" ? "点击展开筛选栏" : "点击展开全部筛选与开关";
      summaryBtn.title = hasHidden ? `已折叠的生效条件：${hiddenParts.join("、")}（${nextHint}）` : "";
      summaryBtn.setAttribute("aria-label", hasHidden ? `已折叠的生效条件：${hiddenParts.join("、")}，${nextHint}` : "展开筛选栏");
    }
  }

  function setDesktopToolbarTier(tier, options = {}) {
    const normalized = normalizeDesktopToolbarTier(tier);
    state.desktopToolbarTier = normalized;
    if (options.persist !== false) {
      saveDesktopToolbarTier(normalized);
    }
    syncDesktopToolbarUI();
    const activeEl = typeof document !== "undefined" ? document.activeElement : null;
    if (activeEl && isElementHiddenByDesktopTier(activeEl, normalized)) {
      const targetId = normalized === "collapsed"
        ? "btnDesktopTierCollapsed"
        : normalized === "compact"
          ? "btnDesktopTierCompact"
          : "btnDesktopTierExpanded";
      const targetBtn = $(targetId);
      if (targetBtn && typeof targetBtn.focus === "function") {
        targetBtn.focus();
      }
    }
    return normalized;
  }

  function expandDesktopToolbarFromSummary() {
    const tier = normalizeDesktopToolbarTier(state.desktopToolbarTier);
    if (tier === "compact") {
      return setDesktopToolbarTier("expanded");
    }
    if (tier === "collapsed") {
      const hasTier1 = getDesktopToolbarTier1Parts().length > 0;
      return setDesktopToolbarTier(hasTier1 ? "compact" : "expanded");
    }
    return tier;
  }

  state.desktopToolbarTier = loadDesktopToolbarTier();

  function syncFilterUI() {
    document.querySelectorAll("#typeFilters .chip").forEach(btn => {
      setPressedState(btn, btn.dataset.type === state.typeFilter);
    });
    const exGroup = $("excludedTagFilters");
    if (exGroup) {
      exGroup.classList.toggle("hidden", state.mode !== "excluded");
      exGroup.querySelectorAll(".chip").forEach(btn => {
        setPressedState(btn, btn.dataset.exTag === state.excludedFilter);
      });
    }
    $("typeSelect").value = state.typeFilter;
    $("chapterSelect").value = String(state.chapter);
    $("statusSelect").value = state.statusFilter;
    syncTagFilterOptions();
    if (typeof renderSubtopicFilterBar === "function") renderSubtopicFilterBar();
    syncSrsUI();
    const shareBtn = $("btnShareSet");
    if (shareBtn) {
      shareBtn.disabled = !state.list.length;
    }
    const bulkTagBtn = $("btnBulkTagSet");
    if (bulkTagBtn) {
      bulkTagBtn.disabled = !state.list.length;
    }
    syncShuffleUI();
    syncResumeHintUI();
    if (typeof syncMobileFilterDisclosureUI === "function") syncMobileFilterDisclosureUI();
    if (typeof syncDesktopToolbarUI === "function") syncDesktopToolbarUI();
  }

  function syncNoteToggleUI(isOpen) {
    const open = !!isOpen;
    $("noteEditorWrap").classList.toggle("hidden", !open);
    setExpandedState($("btnToggleNote"), open, "noteEditorWrap");
  }

  function syncVentVisibility() {
    const sec = $("ventSection");
    if (sec) sec.classList.toggle("hidden", state.mode === "exam");
  }

  function formatB1PromptText(q, siblings) {
    const raw = String(q.groupPrompt || "").trim();
    const zhText = raw
      ? (raw.includes("共用备选答案") ? raw : `${raw}（共用备选答案）`)
      : (siblings.length >= 2 ? `（${siblings[0].num}～${siblings[siblings.length - 1].num}题共用备选答案）` : "");
    if (!course.bilingual || language === "zh") {
      return escapeHtml(zhText);
    }
    let range = "";
    if (raw) {
      range = raw.split("题")[0].replace(/[（(第\s]/g, "").replace(/[～~]/g, "–");
    }
    if (!range && siblings.length >= 2) {
      range = `${siblings[0].num}–${siblings[siblings.length - 1].num}`;
    }
    const enText = `Shared options for questions ${range}`;
    if (language === "en") return escapeHtml(enText);
    return `${escapeHtml(zhText)} <span class="b1-prompt-en">${escapeHtml(enText)}</span>`;
  }

  function getB1SiblingStatus(sib, opts) {
    if (opts.examActive) {
      const answered = Boolean(state.exam.answers[sib.id]);
      return { answered, status: answered ? "answered" : "unseen" };
    }
    if (opts.examReview) {
      const choice = state.exam.answers[sib.id];
      if (!choice) return { answered: false, status: "unseen" };
      return { answered: true, status: choice === sib.answer ? "correct" : "wrong" };
    }
    const sessChoice = state.sessionAnswers[sib.id];
    if (sessChoice) {
      return { answered: true, status: sessChoice === sib.answer ? "correct" : "wrong" };
    }
    const rec = getRec(sib.id);
    if (rec && rec.status && rec.status !== "unseen") {
      return {
        answered: true,
        status: isMastered(rec) ? "correct" : isBad(rec) ? "wrong" : "answered",
      };
    }
    return { answered: false, status: "unseen" };
  }

  function renderB1SiblingStrip(q, siblings, opts) {
    const grp = $("groupPromptBanner");
    if (!grp) return;
    if (!q.groupPrompt && siblings.length < 2) {
      grp.classList.add("hidden");
      grp.classList.remove("b1-sibling-bar");
      grp.innerHTML = "";
      return;
    }

    const promptHtml = formatB1PromptText(q, siblings);
    if (siblings.length < 2) {
      grp.classList.remove("hidden", "b1-sibling-bar");
      grp.innerHTML = promptHtml;
      return;
    }

    const queueIndexById = new Map();
    const sibIdSet = new Set(siblings.map(s => s.id));
    for (let i = 0; i < state.list.length; i++) {
      const id = state.list[i].id;
      if (sibIdSet.has(id) && !queueIndexById.has(id)) {
        queueIndexById.set(id, i);
        if (queueIndexById.size === sibIdSet.size) break;
      }
    }

    let answeredCount = 0;
    const isEn = course.bilingual && language === "en";
    const isBoth = course.bilingual && language === "both";
    const pillsHtml = siblings.map(sib => {
      const { answered, status } = getB1SiblingStatus(sib, opts);
      if (answered) answeredCount++;
      const isActive = sib.id === q.id;
      const inQueue = queueIndexById.has(sib.id);
      const cls = ["b1-sibling-pill", `is-${status}`];
      if (isActive) cls.push("is-active");
      if (!inQueue) cls.push("is-outside");
      const label = isEn ? `Q${sib.num}` : `第 ${sib.num} 题`;
      const statusText = status === "correct"
        ? (isEn ? "correct" : "已答对")
        : status === "wrong"
          ? (isEn ? "wrong" : "错题")
          : status === "answered"
            ? (isEn ? "answered" : "已作答")
            : (isEn ? "unanswered" : "未作答");
      const queueHint = inQueue
        ? ""
        : (isEn ? " (outside current queue — click to peek)" : "（不在当前队列，点击查看）");
      const title = `${label} · ${statusText}${queueHint}`;
      const currentAttr = isActive ? ' aria-current="step"' : "";
      const outsideAttr = !inQueue ? ' data-outside="true"' : "";
      return `<button type="button" class="${cls.join(" ")}" data-b1-sibling="${escapeHtml(sib.id)}"${outsideAttr}${currentAttr} title="${escapeHtml(title)}">${escapeHtml(label)}</button>`;
    }).join("");

    const progressText = isEn
      ? `Group ${answeredCount}/${siblings.length}`
      : `组内进度 ${answeredCount}/${siblings.length}`;

    const compareLabel = isEn
      ? `Compare ${state.b1CompareOpen ? "▴" : "▾"}`
      : isBoth
        ? `同组对比 / Compare ${state.b1CompareOpen ? "▴" : "▾"}`
        : `同组对比 ${state.b1CompareOpen ? "▴" : "▾"}`;
    const compareHtml = opts.canCompare
      ? `<button type="button" class="b1-compare-toggle${state.b1CompareOpen ? " is-open" : ""}" data-b1-compare-toggle="true" aria-expanded="${state.b1CompareOpen ? "true" : "false"}" aria-controls="b1CompareDrawer">${escapeHtml(compareLabel)}</button>`
      : "";

    let peekHtml = "";
    if (state.b1PeekQuestion && state.list[state.index]) {
      const queueQ = state.list[state.index];
      const backLabel = isEn
        ? `Peeking outside queue · Back to Q${queueQ.num}`
        : `正在查看同组题 · 返回当前队列（第 ${queueQ.num} 题）`;
      peekHtml = `<div class="b1-peek-row"><button type="button" class="b1-return-btn" data-b1-return-queue="true">${escapeHtml(backLabel)}</button></div>`;
    }

    grp.classList.remove("hidden");
    grp.classList.add("b1-sibling-bar");
    grp.innerHTML = `<div class="b1-bar-main">`
      + `<div class="b1-bar-meta"><span class="b1-prompt-text">${promptHtml}</span><span class="b1-progress-badge">${escapeHtml(progressText)}</span></div>`
      + `<div class="b1-sibling-pills" role="group" aria-label="${escapeHtml(isEn ? "B1 sibling questions" : "B1 同组题目导航")}">${pillsHtml}</div>`
      + (compareHtml ? `<div class="b1-bar-actions">${compareHtml}</div>` : "")
      + `</div>${peekHtml}`;
  }

  function renderB1CompareDrawer(q, siblings, canCompare) {
    const drawer = $("b1CompareDrawer");
    if (!drawer) return;
    if (!canCompare || !state.b1CompareOpen || siblings.length < 2) {
      drawer.classList.add("hidden");
      drawer.innerHTML = "";
      return;
    }

    const isEn = course.bilingual && language === "en";
    const queueIdSet = new Set(state.list.map(item => item.id));
    const rowsHtml = siblings.map(sib => {
      const isCurrent = sib.id === q.id;
      const inQueue = queueIdSet.has(sib.id);
      const ansKey = String(sib.answer || "").trim();
      const optZh = sib.options && Object.hasOwn(sib.options, ansKey) ? sib.options[ansKey] : "";
      const optEn = sib.optionsEn && Object.hasOwn(sib.optionsEn, ansKey) ? sib.optionsEn[ansKey] : "";
      const optHtml = optZh || optEn ? bilingual(optZh, optEn) : "";
      const displayAnsKey = typeof formatAnswerForDisplay === "function"
        ? formatAnswerForDisplay(sib, ansKey)
        : ansKey;
      const numLabel = isEn ? `Q${sib.num}` : `第 ${sib.num} 题`;
      const rowCls = ["b1-compare-row"];
      if (isCurrent) rowCls.push("is-current");
      if (!inQueue) rowCls.push("is-outside");
      return `<div class="${rowCls.join(" ")}" data-b1-sibling="${escapeHtml(sib.id)}"${!inQueue ? ' data-outside="true"' : ""}>`
        + `<div class="b1-compare-stem"><span class="b1-compare-num">${escapeHtml(numLabel)}</span><span class="b1-compare-sep" aria-hidden="true">·</span><span class="b1-compare-text">${bilingual(sib.stem, sib.stemEn)}</span></div>`
        + `<span class="b1-compare-answer${isCurrent ? " is-current" : ""}"><strong class="b1-compare-key">${escapeHtml(displayAnsKey)}</strong>${optHtml ? `<span class="b1-compare-opt">${optHtml}</span>` : ""}</span>`
        + `</div>`;
    }).join("");

    drawer.setAttribute("aria-label", isEn ? "B1 sibling comparison" : "同组对比");
    drawer.innerHTML = rowsHtml;
    drawer.classList.remove("hidden");
  }

  function handleB1SiblingClick(targetId) {
    if (!targetId) return;
    const activeQ = getActiveQuestion();
    if (activeQ && activeQ.id === targetId) return;
    cancelAutoNext();
    const idx = state.list.findIndex(item => item.id === targetId);
    if (idx >= 0) {
      state.b1PeekQuestion = null;
      state.index = idx;
      state.revealed = false;
      state.noteOpen = null;
      renderQuizView();
      renderRightSheet(state.list, { onlyCurrent: true });
      $("mainStage").scrollTop = 0;
      return;
    }
    const targetQ = QUESTION_MAP.get(targetId);
    if (!targetQ) return;
    state.b1PeekQuestion = targetQ;
    state.revealed = false;
    state.noteOpen = null;
    renderQuizView(false);
    $("mainStage").scrollTop = 0;
  }

  // Render Quiz / Study View
  function renderQuizView(persist = true) {
    // Before the optional module mounts, keep both launchers usable outside exams.
    if (!aiTutor) {
      const hidden = state.view !== "quiz" || !state.list[state.index]
        || (state.mode === "exam" && state.exam.active);
      $("btnToggleAi")?.classList.toggle("hidden", hidden);
      $("btnMobileAi")?.classList.toggle("hidden", hidden);
      if (hidden) aiTutorOpenPending = false;
    }
    $("stageTitle").textContent = getStageTitle();
    const total = state.list.length;
    const isQueueMode = state.mode === "review" || state.mode === "wrong";
    const uncapped = isQueueMode && state.uncappedTotal > total ? state.uncappedTotal : 0;
    const metaText = total
      ? (uncapped ? `${state.index + 1} / ${total} · 共 ${uncapped} 题${state.mode === "review" ? "待复习" : "错题"}` : `${state.index + 1} / ${total}`)
      : "0 / 0";
    $("stageMeta").textContent = metaText;
    $("navCount").textContent = total ? `${state.index + 1} / ${total}` : "0 / 0";
    $("navProgress").setAttribute("aria-label", `第 ${state.index + 1} 题，共 ${total} 题，打开答题卡`);
    $("stageProgressFill").style.width = total ? `${Math.round(((state.index + 1) / total) * 100)}%` : "0%";

    // Hide filters during active exam; show exam-review filter bar after submission
    $("filterBar").classList.toggle("hidden", state.mode === "exam" && !state.exam.submitted);
    if (typeof syncExamReviewFilterBar === "function") syncExamReviewFilterBar();
    $("examTimerWrap").classList.toggle("hidden", state.mode !== "exam" || !state.exam.active);
    const showScorecardBtn = state.mode === "exam" && state.exam.submitted && !!state.lastExamSummary;
    let backScorecardBtn = $("btnBackToScorecard");
    if (showScorecardBtn && !backScorecardBtn) {
      backScorecardBtn = document.createElement("button");
      backScorecardBtn.id = "btnBackToScorecard";
      backScorecardBtn.type = "button";
      backScorecardBtn.className = "btn-secondary btn-sm";
      backScorecardBtn.textContent = "查看成绩单";
      backScorecardBtn.addEventListener("click", () => {
        state.examReplayMode = false;
        state.view = "examResult";
        render();
      });
      $("examTimerWrap")?.parentElement?.appendChild(backScorecardBtn);
    }
    if (backScorecardBtn) backScorecardBtn.classList.toggle("hidden", !showScorecardBtn);

    const chTagBar = $("chapterTagBar");
    if (chTagBar) {
      const showChBar = state.chapter > 0 && state.mode !== "exam";
      chTagBar.classList.toggle("hidden", !showChBar);
      if (showChBar) {
        const ct = getChapterTag(state.chapter);
        $("btnChOutOfScope").classList.toggle("active", ct.outOfScope);
        $("btnChOutOfScope").setAttribute("aria-pressed", ct.outOfScope ? "true" : "false");
        $("btnChPoop").classList.toggle("active", ct.poop);
        $("btnChPoop").setAttribute("aria-pressed", ct.poop ? "true" : "false");
        syncChapterMaterialsButton(state.chapter);
      } else {
        $("btnChapterMaterials")?.classList.add("hidden");
      }
    }

    const notesExportBar = $("notesExportBar");
    if (notesExportBar) {
      const showNotesExport = !(state.mode === "exam" && !state.exam.submitted);
      notesExportBar.classList.toggle("hidden", !showNotesExport);
      if (showNotesExport && typeof syncStudyExportTrigger === "function") {
        syncStudyExportTrigger();
      }
    }

    syncFilterUI();
    if (typeof syncMobileFilterDisclosureUI === "function") syncMobileFilterDisclosureUI();
    if (typeof syncDesktopToolbarUI === "function") syncDesktopToolbarUI();
    if (typeof renderSharedSetBanner === "function") renderSharedSetBanner();

    if (!total) {
      $("emptyState").classList.remove("hidden");
      $("questionCard").classList.add("hidden");
      $("b1CompareDrawer")?.classList.add("hidden");
      $("btnPrev").disabled = true;
      $("btnNext").disabled = true;
      const resetBtn = $("btnEmptyReset");
      resetBtn.classList.remove("hidden");
      resetBtn.textContent = "重置筛选条件";
      if (state.mode === "exam" && state.exam.submitted) {
        if (state.examReviewFilter === "pending") {
          $("emptyTitle").textContent = "待自评题目已全部完成";
          $("emptyDesc").textContent = "本卷所有主观题均已完成自评，综合得分与成绩单已实时更新。";
        } else {
          $("emptyTitle").textContent = "当前复盘筛选下暂无题目";
          $("emptyDesc").textContent = "可切换其他复盘筛选标签，或返回查看本卷全部题目。";
        }
        resetBtn.textContent = "查看全部题目";
      } else if (state.mode === "excluded") {
        $("emptyTitle").textContent = "暂无「超纲 / 💩」题目";
        $("emptyDesc").textContent = "刷题时点击题目右上角「超纲」或「💩」，或在章节栏标记整章，被排除的题目都会集中收录在这里。";
        resetBtn.classList.add("hidden");
      } else if (state.chapter > 0 && isChapterExcluded(state.chapter)) {
        $("emptyTitle").textContent = `本章已标为「${chapterTagLabel(state.chapter)}」并隐藏`;
        $("emptyDesc").textContent = "刷题与模拟自测时将自动跳过本章，点击下方按钮可单独查看，或在上方取消整章标记。";
        resetBtn.textContent = "在「超纲 / 💩」中单独查看本章";
      } else if (state.mode === "wrong") {
        $("emptyTitle").textContent = "错题本当前为空";
        $("emptyDesc").textContent = "继续保持！答错或标为“模糊/不会”的题目会自动收录到这里。";
      } else if (state.mode === "review") {
        $("emptyTitle").textContent = "太棒了，当前没有待复习题目";
        $("emptyDesc").textContent = "系统会根据你的答题熟练度自动安排后续间隔复习。";
      } else if (state.mode === "bookmark") {
        $("emptyTitle").textContent = "收藏夹暂无题目";
        $("emptyDesc").textContent = "刷题时点击“收藏”或按 F 键，即可收藏高频难点题。";
      } else if (state.mode === "notes") {
        const hasFilters = !!(state.searchQuery.trim() || state.typeFilter !== "all" || state.statusFilter !== "all" || state.chapter > 0 || Boolean(state.tagFilter));
        $("emptyTitle").textContent = hasFilters ? "当前筛选下暂无匹配的笔记题目" : "暂无个人笔记";
        $("emptyDesc").textContent = hasFilters
          ? "试试切换筛选条件、清空搜索关键词或查看全书笔记。"
          : "在题目下方添加笔记。";
        if (!hasFilters) resetBtn.classList.add("hidden");
      } else if (state.chapter > 0 && hasActiveSubtopicFilter(getChapterSubtopicFilter(state.chapter))) {
        $("emptyTitle").textContent = "当前子主题筛选下暂无题目";
        $("emptyDesc").textContent = "可取消部分排除、调整子主题选择，或点击下方按钮重置筛选条件。";
      } else {
        $("emptyTitle").textContent = "当前筛选下暂无题目";
        $("emptyDesc").textContent = "试试切换筛选条件、清空搜索关键词或选择其他章节。";
      }
      const emptyMsg = ($("emptyTitle").textContent || "").trim();
      if (renderQuizView._suppressEmptyAnnouncement) {
        renderQuizView._lastEmptyAnnouncement = emptyMsg;
      } else if (emptyMsg && emptyMsg !== renderQuizView._lastEmptyAnnouncement) {
        renderQuizView._lastEmptyAnnouncement = emptyMsg;
        if (typeof window !== "undefined") window.LiveAnnouncer?.announce(emptyMsg, "polite");
      }
      renderQuizView._lastRenderedQid = null;
      if (aiTutor) aiTutor.syncContext();
      return;
    }

    renderQuizView._lastEmptyAnnouncement = "";
    $("emptyState").classList.add("hidden");
    $("questionCard").classList.remove("hidden");
    syncVentVisibility();

    const q = state.b1PeekQuestion || state.list[state.index];
    const rec = getRec(q.id);
    const ch = CHAPTER_MAP.get(q.chapter);

    languagePicker($("questionLanguage"));
    if (course.showSourcePage) $("sourcePage").textContent = q.page ? `PDF · ${q.page}` : "";
    // Badges
    $("qTypeBadge").textContent = q.subType === "X" ? course.multiSelectLabel || "X 多选题"
      : q.type === "mcq" ? course.singleSelectLabel || `${q.subType} 型题` : q.subType;
    $("qChapterBadge").textContent = course.chapterBadge?.(q.chapter) || `第 ${q.chapter} 章`;
    $("qChapterBadge").title = ch ? ch.title : "";
    const stBadge = $("qSubtopicBadge");
    if (stBadge) {
      const stText = typeof q.subtopic === "string" ? q.subtopic.trim() : "";
      stBadge.classList.toggle("hidden", !stText);
      if (stText) {
        stBadge.textContent = stText;
        stBadge.title = `子主题：${stText}`;
      }
    }
    $("qNumberBadge").textContent = `第 ${q.num} 题`;
    $("qRecoveredBadge").classList.toggle("hidden", !(course.missingAnswerBadge ? q.missingAnswer : q.answerRecovered));

    // Status pill
    const pill = $("qStatusPill");
    if (state.mode === "exam" && state.exam.active) {
      pill.classList.add("hidden");
    } else if (rec.status === "unseen") {
      pill.classList.add("hidden");
    } else {
      pill.classList.remove("hidden", "good", "bad", "mid");
      if (isMastered(rec)) {
        pill.classList.add("good");
        pill.textContent = q.type === "mcq" ? "已答对" : "已掌握";
      } else if (isFuzzy(rec)) {
        pill.classList.add("mid");
        pill.textContent = "有点模糊";
      } else {
        pill.classList.add("bad");
        pill.textContent = rec.wrongCount > 1 ? `错 ${rec.wrongCount} 次` : "待巩固";
      }
    }

    // Bookmark & Wrong resolve
    const bmBtn = $("btnBookmark");
    bmBtn.classList.toggle("active", !!rec.bookmarked);
    bmBtn.setAttribute("aria-pressed", rec.bookmarked ? "true" : "false");
    bmBtn.querySelector("span").textContent = rec.bookmarked ? "已收藏" : "收藏";

    const wrBtn = $("btnWrongResolve");
    wrBtn.classList.toggle("hidden", !(isActiveWrong(rec) && state.mode !== "exam"));

    const chTagBadge = $("qChapterTagBadge");
    if (chTagBadge) {
      const chLbl = chapterTagLabel(q.chapter);
      chTagBadge.classList.toggle("hidden", !chLbl);
      if (chLbl) chTagBadge.textContent = `整章${chLbl}`;
    }
    updateReportButton(q);
    const oosBtn = $("btnTagOutOfScope");
    if (oosBtn) {
      const isCommunityLocked = communityExcluded.has(q.id);
      oosBtn.disabled = isCommunityLocked;
      oosBtn.classList.toggle("active", isCommunityLocked || !!rec.outOfScope);
      oosBtn.classList.toggle("is-community-locked", isCommunityLocked);
      oosBtn.setAttribute("aria-pressed", isCommunityLocked || rec.outOfScope ? "true" : "false");
      const labelSpan = oosBtn.querySelector("span");
      const existingLock = oosBtn.querySelector(".oos-lock-icon");
      if (isCommunityLocked) {
        oosBtn.title = "本题已被全站投票标为超纲，已锁定不可取消";
        oosBtn.setAttribute("aria-label", "全站超纲（已锁定，不可取消）");
        if (!existingLock && document.createElementNS) {
          const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
          svg.setAttribute("class", "oos-lock-icon");
          svg.setAttribute("viewBox", "0 0 24 24");
          svg.setAttribute("fill", "none");
          svg.setAttribute("stroke", "currentColor");
          svg.setAttribute("stroke-width", "2");
          svg.setAttribute("stroke-linecap", "round");
          svg.setAttribute("stroke-linejoin", "round");
          svg.setAttribute("aria-hidden", "true");
          const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
          rect.setAttribute("x", "5");
          rect.setAttribute("y", "11");
          rect.setAttribute("width", "14");
          rect.setAttribute("height", "10");
          rect.setAttribute("rx", "2");
          const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
          path.setAttribute("d", "M8 11V7a4 4 0 0 1 8 0v4");
          svg.appendChild(rect);
          svg.appendChild(path);
          oosBtn.insertBefore(svg, labelSpan || oosBtn.firstChild);
        }
        if (labelSpan) labelSpan.textContent = "全站超纲";
      } else {
        oosBtn.title = "标为超纲（刷题与组卷将跳过）";
        oosBtn.removeAttribute("aria-label");
        if (existingLock) existingLock.remove();
        if (labelSpan) labelSpan.textContent = "超纲";
      }
    }
    const poopBtn = $("btnTagPoop");
    if (poopBtn) {
      poopBtn.classList.toggle("active", !!rec.poop);
      poopBtn.setAttribute("aria-pressed", rec.poop ? "true" : "false");
    }
    if (typeof renderQuestionTags === "function") renderQuestionTags(q, rec);

    // Determine whether answer panel should be visible
    const prevRenderedQid = renderQuizView._lastRenderedQid ?? null;
    const prevPanelHidden = $("answerPanel").classList.contains("hidden");
    const multiBarEl = $("multiBar");
    const focusWasInMultiBar = typeof document !== "undefined"
      && typeof multiBarEl?.contains === "function"
      && multiBarEl.contains(document.activeElement);
    renderQuizView._lastRenderedQid = q.id;
    const examActive = state.mode === "exam" && state.exam.active;
    const examReview = state.mode === "exam" && state.exam.submitted;
    const examInstantCheck = examActive && state.exam.answerMode === "perQuestion";
    const localChoice = state.mode === "exam" ? state.exam.answers[q.id] : state.sessionAnswers[q.id];
    const examRevealed = examInstantCheck && (
      state.exam.revealedIds?.has(q.id)
      || (q.type === "mcq" && q.subType !== "X" && Boolean(localChoice))
    );
    const isStudy = state.mode === "study";
    const showAnsPanel = isStudy || examReview || examRevealed || (!examActive && (state.revealed || (q.type === "mcq" && !!localChoice)));

    // B1 shared options interactive sibling strip
    const groupKey = typeof getGroupKey === "function" ? getGroupKey(q) : "";
    const siblings = groupKey && typeof getGroupSiblings === "function" ? getGroupSiblings(q) : [];
    if (groupKey !== state.b1LastGroupKey) {
      state.b1CompareOpen = false;
      state.b1LastGroupKey = groupKey;
    }
    const canCompareB1 = !examActive && showAnsPanel && siblings.length >= 2;
    if (!canCompareB1) state.b1CompareOpen = false;
    if (typeof renderB1SiblingStrip === "function") {
      renderB1SiblingStrip(q, siblings, { examActive, examReview, canCompare: canCompareB1 });
    }

    // Stem
    $("qStem").innerHTML = bilingual(q.stem, q.stemEn);

    // Images
    const imgWrap = $("qImages");
    if (Array.isArray(q.images) && q.images.length) {
      imgWrap.classList.remove("hidden");
      imgWrap.innerHTML = q.images.map(src => {
        const safeSrc = escapeHtml(src);
        const caption = Object.entries(course.imageCaptions || {}).find(([key]) => src.includes(key));
        const cap = caption?.[1] || "题目配图（点击放大）";
        const safeCap = escapeHtml(cap);
        return `<figure class="q-img-fig"><button type="button" class="q-img-trigger" data-lightbox="${safeSrc}" aria-label="放大查看：${safeCap}"><img src="${safeSrc}" alt="${safeCap}" /></button><figcaption>${safeCap}</figcaption></figure>`;
      }).join("");
      imgWrap.querySelectorAll(".q-img-trigger[data-lightbox]").forEach(btn => {
        btn.addEventListener("click", () => openLightbox(btn.dataset.lightbox, btn));
      });
    } else {
      imgWrap.classList.add("hidden");
      imgWrap.innerHTML = "";
    }

    const multi = q.subType === "X";
    const selected = examActive ? localChoice || "" : state.multiDrafts[q.id] || "";
    $("multiBar").classList.toggle("hidden", !multi || showAnsPanel);
    const examMultiCheck = examInstantCheck && multi;
    $("btnSubmitMulti").classList.toggle("hidden", examActive && !examMultiCheck);
    $("btnSubmitMulti").textContent = examMultiCheck ? "核对本题" : "提交答案";
    $("btnSubmitMulti").disabled = !selected;
    $("multiCount").textContent = (examMultiCheck
      ? "可多选，选好后点「核对本题」"
      : (examActive ? "可多选，交卷时评分" : "多选，选全得分")) + " · 已选 " + selected.length + " 项";
    const stem = $("qStem");
    if (q.type !== "mcq" && !showAnsPanel) {
      stem.setAttribute("role", "button");
      stem.setAttribute("aria-controls", "answerPanel");
      stem.tabIndex = 0;
    } else {
      stem.removeAttribute("role");
      stem.removeAttribute("aria-controls");
      stem.removeAttribute("tabindex");
    }

    const optMap = q.type === "mcq" ? getDisplayOptionMap(q) : null;
    const mcqWrap = $("mcqOptions");
    if (q.type === "mcq") {
      $("subjectiveArea").classList.add("hidden");
      mcqWrap.classList.remove("hidden");
      const entries = optMap.entries;
      const existingBtns = mcqWrap.dataset?.qid === String(q.id)
        ? Array.from(mcqWrap.querySelectorAll("[data-opt]"))
        : [];
      const canPatchInPlace = existingBtns.length === entries.length
        && mcqWrap.dataset?.optOrder === optMap.orderSignature
        && existingBtns.every((btn, idx) => btn.dataset.opt === entries[idx].canonicalKey && btn.dataset.displayKey === entries[idx].displayKey);

      if (canPatchInPlace) {
        const langChanged = mcqWrap.dataset.lang !== language;
        existingBtns.forEach((btn, idx) => {
          const k = entries[idx].canonicalKey;
          const cls = ["option-btn"];
          let statusState = "";
          if (!showAnsPanel) {
            if (selected.includes(k)) cls.push("selected");
          } else if (q.answer.includes(k)) {
            cls.push("correct");
            statusState = "correct";
          } else if (localChoice?.includes(k)) {
            cls.push("wrong");
            statusState = "wrong";
          }
          const isDisabled = showAnsPanel;
          if (isDisabled) cls.push("is-disabled");
          btn.className = cls.join(" ");
          btn.setAttribute("tabindex", isDisabled ? "-1" : "0");
          if (isDisabled) {
            btn.setAttribute("aria-disabled", "true");
            btn.removeAttribute("aria-pressed");
          } else {
            btn.removeAttribute("aria-disabled");
            btn.setAttribute("aria-pressed", String(selected.includes(k)));
          }
          if (langChanged) {
            const textEl = btn.querySelector(".opt-text");
            if (textEl) textEl.innerHTML = bilingual(q.options[k], q.optionsEn?.[k]);
          }
          btn.querySelectorAll(".opt-status, .opt-status-sr").forEach(el => el.remove());
          if (statusState === "correct" || statusState === "wrong") {
            const iconSpan = document.createElement("span");
            iconSpan.className = "opt-status";
            iconSpan.setAttribute("aria-hidden", "true");
            iconSpan.textContent = statusState === "correct" ? "✓" : "×";
            const srSpan = document.createElement("span");
            srSpan.className = "sr-only opt-status-sr";
            srSpan.textContent = statusState === "correct" ? "正确" : "错误";
            btn.appendChild(iconSpan);
            btn.appendChild(srSpan);
          }
        });
        mcqWrap.dataset.lang = language;
      } else {
        mcqWrap.innerHTML = entries.map(({ displayKey, canonicalKey: k }) => {
          const cls = ["option-btn"];
          let statusState = "";
          if (!showAnsPanel) {
            if (selected.includes(k)) cls.push("selected");
          } else if (q.answer.includes(k)) {
            cls.push("correct");
            statusState = "correct";
          } else if (localChoice?.includes(k)) {
            cls.push("wrong");
            statusState = "wrong";
          }
          const isDisabled = showAnsPanel;
          if (isDisabled) cls.push("is-disabled");
          const stateAttr = isDisabled ? ' aria-disabled="true"' : ` aria-pressed="${selected.includes(k)}"`;
          const statusMarkup = statusState === "correct"
            ? '<span class="opt-status" aria-hidden="true">✓</span><span class="sr-only opt-status-sr">正确</span>'
            : statusState === "wrong"
              ? '<span class="opt-status" aria-hidden="true">×</span><span class="sr-only opt-status-sr">错误</span>'
              : "";
          return `<div class="${cls.join(" ")}" role="button" tabindex="${isDisabled ? "-1" : "0"}" data-opt="${escapeHtml(k)}" data-display-key="${escapeHtml(displayKey)}"${stateAttr}>
            <span class="opt-key">${escapeHtml(displayKey)}</span>
            <span class="opt-text">${bilingual(q.options[k], q.optionsEn?.[k])}</span>
            ${statusMarkup}
          </div>`;
        }).join("");
        if (mcqWrap.dataset) {
          mcqWrap.dataset.qid = String(q.id);
          mcqWrap.dataset.lang = language;
          mcqWrap.dataset.optOrder = optMap.orderSignature;
        }

        mcqWrap.querySelectorAll("[data-opt]").forEach(btn => {
          btn.addEventListener("click", () => {
            if (btn.classList.contains("is-disabled")) return;
            if (window.getSelection && window.getSelection().toString().trim()) return;
            const cur = state.b1PeekQuestion || state.list[state.index];
            if (cur) handleSelectOption(cur, btn.dataset.opt);
          });
          btn.addEventListener("keydown", e => {
            if (btn.classList.contains("is-disabled")) return;
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              const cur = state.b1PeekQuestion || state.list[state.index];
              if (cur) handleSelectOption(cur, btn.dataset.opt);
            }
          });
        });
      }
    } else {
      mcqWrap.classList.add("hidden");
      mcqWrap.innerHTML = "";
      if (mcqWrap.dataset) {
        delete mcqWrap.dataset.qid;
        delete mcqWrap.dataset.lang;
        delete mcqWrap.dataset.optOrder;
      }
      const examSubjective = examActive;
      $("subjectiveArea").classList.toggle("hidden", !examSubjective && (isStudy || showAnsPanel));
      $("subjectiveArea").querySelector(".reveal-bar")?.classList.toggle("hidden", examSubjective && (!examInstantCheck || showAnsPanel));
      $("examSubjectiveHint")?.classList.toggle("hidden", !examSubjective);
      if ($("examSubjectiveHint")) {
        $("examSubjectiveHint").textContent = examInstantCheck
          ? "可点击「显示答案」即时核对参考答案；交卷后统一自评计分"
          : "主观题请在交卷后「逐题查看解析」中对照参考答案自评";
      }
    }

    // B1 Sibling Comparison Drawer
    if (typeof renderB1CompareDrawer === "function") {
      renderB1CompareDrawer(q, siblings, canCompareB1);
    }

    // Answer & Explanation Panel
    const panel = $("answerPanel");
    if (showAnsPanel) {
      panel.classList.remove("hidden");
      const header = $("answerHeader");
      header.className = "answer-header";
      if (q.type === "mcq") {
        $("refAnswerBlock").classList.add("hidden");
        $("selfGradeBar").classList.add("hidden");
        const displayAnswer = formatAnswerForDisplay(q, q.answer, optMap);
        const displayChoice = localChoice ? formatAnswerForDisplay(q, localChoice, optMap) : "";
        if (isStudy || (!localChoice && state.revealed)) {
          header.classList.add("neutral");
          header.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v4m0 4h.01"/></svg><span>正确答案：${escapeHtml(displayAnswer)}</span>`;
        } else if (localChoice === q.answer) {
          header.classList.add("good");
          header.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg><span>回答正确！答案：${escapeHtml(displayAnswer)}</span>`;
        } else {
          header.classList.add("bad");
          const chosenText = displayChoice ? `你的选择：${escapeHtml(displayChoice)} · ` : "未作答 · ";
          header.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6L6 18M6 6l12 12"/></svg><span>${chosenText}正确答案：${escapeHtml(displayAnswer)}</span>`;
        }
      } else {
        header.classList.add("neutral");
        header.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H2z"/><path d="M22 4h-7a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h8z"/></svg><span>参考答案</span>`;
        $("refAnswerBlock").classList.remove("hidden");
        const answer = bilingual(q.answer, q.answerEn);
        $("refAnswerContent").innerHTML = q.missingAnswer
          ? `<span class="muted-small">${answer}</span><div class="missing-ans-hint">可向 AI 提问。</div>`
          : answer;
        $("selfGradeBar").classList.toggle("hidden", examActive);
        const activeGrade = examReview ? (state.exam.selfGrades[q.id] || "") : rec.status;
        $("selfGradeBar").querySelectorAll("[data-grade]").forEach(b => {
          setPressedState(b, activeGrade === b.dataset.grade);
        });
      }

      if (prevPanelHidden && prevRenderedQid === q.id) {
        const headerText = (header.textContent || "").replace(/\s+/g, " ").trim();
        if (headerText && typeof window !== "undefined") window.LiveAnnouncer?.announce(headerText, "polite");
        if (focusWasInMultiBar) {
          panel.tabIndex = -1;
          panel.focus({ preventScroll: true });
        }
      }

      const explanation = $("explanationContent");
      if (course.plainMcqExplanations) {
        $("explanationBlock").classList.toggle("hidden", q.type !== "mcq");
        explanation.textContent = (q.answerRecovered ? "原书此处缺印，以下为推断补答。 " : "") + (q.explanation || "");
      } else {
        $("explanationBlock").classList.toggle("hidden", !course.richEnglish && !q.explanation);
        explanation.innerHTML = q.explanationEn
          ? bilingual(q.explanation, q.explanationEn)
          : course.richEnglish
            ? sanitizeRichHtml(q.explanation || "暂无解析。")
            : renderRich(q.explanation);
      }
      const mcqConfBar = $("mcqConfidenceBar");
      const showMcqConfidence = q.type === "mcq" && !isStudy && state.mode !== "exam" && localChoice === q.answer;
      if (mcqConfBar) {
        mcqConfBar.classList.toggle("hidden", !showMcqConfidence);
        if (showMcqConfidence) {
          mcqConfBar.querySelectorAll("[data-mcq-override]").forEach(btn => {
            const active = rec.status === btn.dataset.mcqOverride;
            setPressedState(btn, active);
          });
        }
      }
      const schedHint = $("reviewScheduleHint");
      const hintText = (!isStudy && !examReview && rec.lastReviewedAt) ? formatRelativeReview(rec) : "";
      if (hintText) {
        schedHint.textContent = hintText;
        schedHint.classList.toggle("is-compressed", !!rec.examCompressed);
        schedHint.classList.remove("hidden");
      } else {
        schedHint.classList.add("hidden");
        schedHint.classList.remove("is-compressed");
      }
    } else {
      panel.classList.add("hidden");
      $("mcqConfidenceBar")?.classList.add("hidden");
      $("refAnswerContent").replaceChildren();
      $("explanationContent").replaceChildren();
    }

    // Personal Note (strictly escaped / Markdown + KaTeX preview)
    const hasNote = !!(rec.note && rec.note.trim());
    if (state.noteOpen === null || prevRenderedQid !== q.id) {
      state.noteOpen = hasNote;
    }
    const isNoteOpen = !!state.noteOpen;
    $("noteInput").value = rec.note || "";
    renderNotePreview(rec.note || "");
    syncNoteToggleUI(isNoteOpen);
    $("noteEditorWrap")?.closest?.(".note-section")?.classList.remove("note-reading-mode");
    const clearNoteBtn = $("btnClearNote");
    if (clearNoteBtn) clearNoteBtn.classList.toggle("hidden", !hasNote);
    $("noteSavedTag").classList.add("hidden");
    if (aiTutor) aiTutor.syncContext();

    // Prev / Next buttons
    $("btnPrev").disabled = state.index <= 0;
    $("btnNext").disabled = state.index >= total - 1;

    if (persist) persistLastSession();
  }

  function handleSelectOption(q, optKey, submit = false) {
    if (state.mode === "study" || !optKey) return;
    if (q.subType === "X" && !submit) {
      const exam = state.mode === "exam";
      if (exam ? (!state.exam.active || state.exam.revealedIds?.has(q.id)) : state.sessionAnswers[q.id] || state.revealed) return;
      const answers = exam ? state.exam.answers : state.multiDrafts;
      const hadAnswer = exam ? Boolean(answers[q.id]) : false;
      const selected = answers[q.id] || "";
      const next = selected.includes(optKey) ? selected.replace(optKey, "") : [...selected, optKey].sort().join("");
      if (next) answers[q.id] = next;
      else delete answers[q.id];
      const hasAnswer = exam ? Boolean(answers[q.id]) : false;
      renderQuizView(false);
      renderRightSheet(state.list, {
        updatedIndex: state.index,
        statsDelta: { done: Number(hasAnswer) - Number(hadAnswer), good: 0, bad: 0 },
      });
      return;
    }
    if (state.mode === "exam") {
      if (!state.exam.active || state.exam.revealedIds?.has(q.id)) return;
      const hadAnswer = Boolean(state.exam.answers[q.id]);
      state.exam.answers[q.id] = optKey;
      renderQuizView();
      renderRightSheet(state.list, {
        updatedIndex: state.index,
        statsDelta: { done: hadAnswer ? 0 : 1, good: 0, bad: 0 },
      });
      if (isExamInstantCheck() && optKey === q.answer) {
        scheduleAutoNext(q.id, getAutoNextDelayMs());
      }
      return;
    }
    if (state.sessionAnswers[q.id]) return;
    state.sessionAnswers[q.id] = optKey;
    const beforeFlags = captureQuestionStatsFlags(q, Date.now());
    const rec = ensureRec(q.id);
    rec.attempts = (rec.attempts || 0) + 1;
    rec.userChoice = optKey;
    if (optKey === q.answer) {
      rec.status = "correct";
      scheduleNextReview(rec, "correct");
      if (state.mode === "wrong" && rec.correctStreak >= 1) {
        // Keep visible for review; offer quick remove button
      }
    } else {
      rec.wrongCount = (rec.wrongCount || 0) + 1;
      rec.status = "wrong";
      scheduleNextReview(rec, "wrong");
    }
    touchRec(rec, q.id);
    const afterFlags = captureQuestionStatsFlags(q, Date.now());
    saveMemory(false, { sync: "scheduled" });
    applyGlobalStatsDelta(beforeFlags, afterFlags);
    applyChapterStatsDelta(q.chapter, beforeFlags, afterFlags);
    renderQuizView();
    if (!state.b1PeekQuestion) {
      renderRightSheet(state.list, {
        updatedIndex: state.index,
        statsDelta: computeSheetStatsDelta(beforeFlags, afterFlags),
      });
      if (optKey === q.answer) {
        scheduleAutoNext(q.id, getAutoNextDelayMs());
      }
    }
  }

  function handleMcqConfidenceOverride(overrideStatus) {
    cancelAutoNext();
    const q = getActiveQuestion();
    if (!q || q.type !== "mcq") return;
    if (state.mode === "exam" || state.mode === "study") return;
    if (overrideStatus !== "fuzzy" && overrideStatus !== "wrong") return;
    const rec = ensureRec(q.id);
    if (rec.status === overrideStatus) return;
    const beforeFlags = captureQuestionStatsFlags(q, Date.now());
    if (rec.status === "wrong") rec.wrongCount = Math.max(0, (rec.wrongCount || 0) - 1);
    rec.status = overrideStatus;
    if (overrideStatus === "wrong") {
      rec.wrongCount = (rec.wrongCount || 0) + 1;
    }
    scheduleNextReview(rec, overrideStatus);
    touchRec(rec, q.id);
    const afterFlags = captureQuestionStatsFlags(q, Date.now());
    saveMemory(false, { sync: "scheduled" });
    applyGlobalStatsDelta(beforeFlags, afterFlags);
    applyChapterStatsDelta(q.chapter, beforeFlags, afterFlags);
    renderQuizView(false);
    if (!state.b1PeekQuestion) {
      renderRightSheet(state.list, {
        updatedIndex: state.index,
        statsDelta: computeSheetStatsDelta(beforeFlags, afterFlags),
      });
    }
    showToast(overrideStatus === "fuzzy" ? "已标为蒙对模糊（明天复查）" : "已标记未掌握，加入今日待复习");
  }

  function handleSelfGrade(grade) {
    const q = getActiveQuestion();
    if (!q) return;
    const inExamReview = state.mode === "exam" && state.exam.submitted;
    if (state.mode === "exam" && state.exam.active) return;
    const isExamGrade = inExamReview && state.lastExamSummary && q.type !== "mcq";
    const previousGrade = isExamGrade ? state.exam.selfGrades[q.id] : null;
    if (previousGrade === grade) return;
    const beforeFlags = captureQuestionStatsFlags(q, Date.now());
    const rec = ensureRec(q.id);
    if (!previousGrade) rec.attempts = (rec.attempts || 0) + 1;
    if (isExamGrade) {
      const baselines = state.exam.selfGradeBaseline;
      if (!baselines.has(q.id)) {
        baselines.set(q.id, {
          correctStreak: rec.correctStreak,
          intervalDays: rec.intervalDays,
          wrongResolved: rec.wrongResolved,
        });
      } else {
        Object.assign(rec, baselines.get(q.id));
      }
      rec.wrongCount = Math.max(0, (rec.wrongCount || 0) - Number(previousGrade === "unmastered"));
    }
    rec.status = grade;
    if (grade === "unmastered") rec.wrongCount = (rec.wrongCount || 0) + 1;
    scheduleNextReview(rec, grade);
    touchRec(rec, q.id);
    const afterFlags = captureQuestionStatsFlags(q, Date.now());
    let examListChanged = false;
    if (isExamGrade) {
      state.exam.selfGrades[q.id] = grade;
      const nextSummary = computeExamSummary(
        state.exam.questions,
        state.exam.answers,
        state.exam.selfGrades,
        {
          date: state.lastExamSummary.date,
          elapsedSec: state.lastExamSummary.elapsedSec,
          scopeLabel: state.lastExamSummary.scopeLabel,
          types: state.lastExamSummary.types,
        }
      );
      state.lastExamSummary = nextSummary;
      const historyIdx = memory.examHistory.findIndex(it => it && it.date === nextSummary.date);
      if (historyIdx >= 0) {
        memory.examHistory[historyIdx] = nextSummary;
      }
      saveMemory(true, { sync: "scheduled" });
      if (state.examReviewFilter === "pending") {
        state.list = filterExamReviewQuestions(state.exam.questions, "pending");
        state.index = state.list.length ? Math.min(state.index, state.list.length - 1) : 0;
        examListChanged = true;
      }
      renderExamResult();
    } else {
      saveMemory(false, { sync: "scheduled" });
    }
    applyGlobalStatsDelta(beforeFlags, afterFlags);
    applyChapterStatsDelta(q.chapter, beforeFlags, afterFlags);
    renderQuizView();
    if (examListChanged) {
      $("navFooter")?.classList.toggle("hidden", state.view !== "quiz" || !state.list.length);
      renderRightSheet(state.list);
    } else {
      const sheetStatsDelta = isExamGrade
        ? {
            done: previousGrade ? 0 : 1,
            good: Number(grade === "mastered") - Number(previousGrade === "mastered"),
            bad: Number(grade === "unmastered" || grade === "fuzzy") - Number(previousGrade === "unmastered" || previousGrade === "fuzzy"),
            graded: previousGrade ? 0 : 1,
          }
        : computeSheetStatsDelta(beforeFlags, afterFlags);
      renderRightSheet(state.list, {
        updatedIndex: state.index,
        statsDelta: sheetStatsDelta,
      });
    }
    const label = grade === "mastered" ? "已标记为掌握" : grade === "fuzzy" ? "已标记为模糊（1 天后复习）" : "已加入错题本并安排立即复习";
    showToast(label);
    if (grade === "mastered" && !inExamReview) {
      scheduleAutoNext(q.id, getAutoNextDelayMs());
    }
  }

  function isRightSheetAvailableForView(view = state.view) {
    return view === "quiz" || (view === "examResult" && !state.examReplayMode);
  }

  function isRightSheetVisible() {
    if (!isRightSheetAvailableForView()) return false;
    const ws = document.querySelector(".workspace");
    if (!ws || ws.classList.contains("ai-open") || ws.classList.contains("right-hidden-by-view")) return false;
    if (window.innerWidth <= 1120) return ws.classList.contains("right-open");
    return !ws.classList.contains("right-collapsed");
  }

  function isExamReviewMode() {
    return state.mode === "exam" && state.exam.submitted;
  }

  function getSheetCellStatus(q, examActive) {
    if (examActive) {
      if (state.exam.answers[q.id]) return { statusClass: "selected", statusLabel: "已作答" };
      return { statusClass: "", statusLabel: "未作答" };
    }
    if (isExamReviewMode()) {
      if (q.type === "mcq") {
        const choice = state.exam.answers[q.id];
        if (!choice) return { statusClass: "", statusLabel: "未作答" };
        if (choice === q.answer) return { statusClass: "good", statusLabel: "回答正确" };
        return { statusClass: "bad", statusLabel: "错题" };
      }
      const grade = state.exam.selfGrades[q.id];
      if (grade === "mastered") return { statusClass: "good", statusLabel: "已掌握" };
      if (grade === "unmastered") return { statusClass: "bad", statusLabel: "错题" };
      if (grade === "fuzzy") return { statusClass: "mid", statusLabel: "有点模糊" };
      return { statusClass: "pending", statusLabel: "待自评" };
    }
    const r = getRec(q.id);
    if (isMastered(r)) return { statusClass: "good", statusLabel: "已掌握" };
    if (isBad(r)) return { statusClass: "bad", statusLabel: "错题" };
    if (isFuzzy(r)) return { statusClass: "mid", statusLabel: "有点模糊" };
    return { statusClass: "", statusLabel: "未作答" };
  }

  function computeSheetCellClass(q, idx, examActive, precomputedStatus) {
    const cls = ["grid-cell"];
    const { statusClass } = precomputedStatus || getSheetCellStatus(q, examActive);
    if (statusClass) cls.push(statusClass);
    if (state.view === "quiz" && idx === state.index) cls.push("current");
    return cls.join(" ");
  }

  function getSheetCellAriaLabel(q, idx, examActive, precomputedStatus) {
    const { statusLabel } = precomputedStatus || getSheetCellStatus(q, examActive);
    const displayNum = state.mode === "exam" ? idx + 1 : q.num;
    return `第${displayNum}题，${q.subType}，${statusLabel}`;
  }

  function updateSheetCellState(cell, q, idx, examActive) {
    if (!cell) return;
    const status = getSheetCellStatus(q, examActive);
    cell.className = computeSheetCellClass(q, idx, examActive, status);
    setCurrentState(cell, state.view === "quiz" && idx === state.index, "step", "current");
    cell.setAttribute("aria-label", getSheetCellAriaLabel(q, idx, examActive, status));
  }

  function computeSheetStatsDelta(beforeFlags, afterFlags) {
    const beforeBad = beforeFlags.bad || beforeFlags.fuzzy;
    const afterBad = afterFlags.bad || afterFlags.fuzzy;
    return {
      done: Number(afterFlags.done) - Number(beforeFlags.done),
      good: Number(afterFlags.good) - Number(beforeFlags.good),
      bad: Number(afterBad) - Number(beforeBad),
    };
  }

  function applyRightSheetStatsDom(done, good, bad, examActive, examReview = false, graded = 0) {
    $("statDone").textContent = done;
    $("statGood").textContent = examActive ? "—" : good;
    $("statBad").textContent = examActive ? "—" : bad;
    if (examActive) {
      $("statAcc").textContent = "—";
    } else if (examReview) {
      $("statAcc").textContent = graded > 0 ? Math.round((good / graded) * 100) + "%" : "—";
    } else {
      $("statAcc").textContent = (good + bad) > 0 ? Math.round((good / (good + bad)) * 100) + "%" : "—";
    }
  }

  function updateRightSheetStats(list, examActive) {
    const examReview = !examActive && isExamReviewMode();
    let done = 0, good = 0, bad = 0, graded = 0;
    if (examReview) {
      const summary = computeExamSummary(list, state.exam.answers, state.exam.selfGrades);
      done = summary.correct + summary.wrong + summary.fuzzy;
      good = summary.correct;
      bad = summary.wrong + summary.fuzzy;
      graded = summary.total - summary.pendingSelfGrade;
    } else {
      for (let i = 0; i < list.length; i++) {
        const q = list[i];
        if (examActive) {
          if (state.exam.answers[q.id]) done++;
        } else {
          const r = getRec(q.id);
          if (isDone(r)) done++;
          if (isMastered(r)) good++;
          if (isBad(r) || isFuzzy(r)) bad++;
        }
      }
    }
    renderedSheetStats = { done, good, bad, graded, examActive, examReview };
    applyRightSheetStatsDom(done, good, bad, examActive, examReview, graded);
  }

  function flushRightSheetIfDirty() {
    if (!rightSheetDirty) return;
    const list = state.view === "examResult"
      ? (state.examReplayMode ? [] : state.exam.questions)
      : (state.view === "quiz" ? state.list : []);
    renderRightSheet(list);
  }

  function computeSheetTotalHeight(total) {
    const totalRows = Math.ceil(total / SHEET_GRID_COLS);
    if (totalRows <= 0) return 0;
    return SHEET_PAD_TOP + totalRows * SHEET_ROW_STRIDE - SHEET_ROW_GAP + SHEET_PAD_BOTTOM;
  }

  function computeSheetTargetScrollTop(currentScrollTop, idx, total, viewportHeight) {
    const maxScrollTop = Math.max(0, computeSheetTotalHeight(total) - viewportHeight);
    const scrollTop = Math.min(maxScrollTop, Math.max(0, currentScrollTop || 0));
    if (idx < 0 || idx >= total) return scrollTop;
    const row = Math.floor(idx / SHEET_GRID_COLS);
    const rowTop = SHEET_PAD_TOP + row * SHEET_ROW_STRIDE;
    const rowBottom = rowTop + SHEET_CELL_HEIGHT;
    const pad = SHEET_SCROLL_CLEARANCE;
    if (rowTop < scrollTop + pad) {
      return Math.max(0, rowTop - pad);
    }
    if (rowBottom > scrollTop + viewportHeight - pad) {
      return Math.min(maxScrollTop, Math.max(0, rowBottom - viewportHeight + pad));
    }
    return scrollTop;
  }

  function computeSheetWindow(total, scrollTop, viewportHeight) {
    const totalRows = Math.ceil(total / SHEET_GRID_COLS);
    if (totalRows <= 0) {
      return { startRow: 0, endRow: -1, windowStart: 0, windowEnd: 0, topSpacer: 0, bottomSpacer: 0 };
    }
    const clampedTop = Math.max(0, scrollTop || 0);
    const visibleStartRow = Math.floor(Math.max(0, clampedTop - SHEET_PAD_TOP) / SHEET_ROW_STRIDE);
    const visibleEndRow = Math.floor(Math.max(0, clampedTop + viewportHeight - SHEET_PAD_TOP) / SHEET_ROW_STRIDE);
    const startRow = Math.max(0, visibleStartRow - SHEET_VIRTUAL_OVERSCAN_ROWS);
    const endRow = Math.min(totalRows - 1, visibleEndRow + SHEET_VIRTUAL_OVERSCAN_ROWS);
    const windowStart = startRow * SHEET_GRID_COLS;
    const windowEnd = Math.min(total, (endRow + 1) * SHEET_GRID_COLS);
    const rowsAfter = totalRows - 1 - endRow;
    const topSpacer = startRow > 0 ? startRow * SHEET_ROW_STRIDE - SHEET_ROW_GAP : 0;
    const bottomSpacer = rowsAfter > 0 ? rowsAfter * SHEET_ROW_STRIDE - SHEET_ROW_GAP : 0;
    return { startRow, endRow, windowStart, windowEnd, topSpacer, bottomSpacer };
  }

  function setGridVirtualSpacers(grid, topSpacer, bottomSpacer) {
    if (!grid) return;
    if (topSpacer > 0) {
      grid.setAttribute("data-virtual-top", "1");
      if (grid.style && typeof grid.style.setProperty === "function") {
        grid.style.setProperty("--sheet-virtual-top", `${topSpacer}px`);
      } else if (grid.style) {
        grid.style["--sheet-virtual-top"] = `${topSpacer}px`;
      }
    } else {
      grid.removeAttribute("data-virtual-top");
      if (grid.style && typeof grid.style.removeProperty === "function") {
        grid.style.removeProperty("--sheet-virtual-top");
      } else if (grid.style) {
        delete grid.style["--sheet-virtual-top"];
      }
    }
    if (bottomSpacer > 0) {
      grid.setAttribute("data-virtual-bottom", "1");
      if (grid.style && typeof grid.style.setProperty === "function") {
        grid.style.setProperty("--sheet-virtual-bottom", `${bottomSpacer}px`);
      } else if (grid.style) {
        grid.style["--sheet-virtual-bottom"] = `${bottomSpacer}px`;
      }
    } else {
      grid.removeAttribute("data-virtual-bottom");
      if (grid.style && typeof grid.style.removeProperty === "function") {
        grid.style.removeProperty("--sheet-virtual-bottom");
      } else if (grid.style) {
        delete grid.style["--sheet-virtual-bottom"];
      }
    }
  }

  function buildSheetCellsHtml(list, startIdx, endIdx, examActive) {
    const parts = [];
    for (let idx = startIdx; idx < endIdx; idx++) {
      const q = list[idx];
      const isCurrent = state.view === "quiz" && idx === state.index;
      const status = getSheetCellStatus(q, examActive);
      const ariaLabel = getSheetCellAriaLabel(q, idx, examActive, status);
      const cls = computeSheetCellClass(q, idx, examActive, status);
      parts.push(`<button type="button" class="${cls}" data-goto="${idx}" title="${escapeHtml(q.subType)} 第${q.num}题" aria-label="${escapeHtml(ariaLabel)}"${isCurrent ? ' aria-current="step"' : ""}>${state.mode === "exam" ? idx + 1 : q.num}</button>`);
    }
    return parts.join("");
  }

  function renderSheetWindow(grid, list, examActive, win, nextIdx) {
    setGridVirtualSpacers(grid, win.topSpacer, win.bottomSpacer);
    grid.innerHTML = buildSheetCellsHtml(list, win.windowStart, win.windowEnd, examActive);
    renderedSheetVirtualized = true;
    renderedSheetStartRow = win.startRow;
    renderedSheetEndRow = win.endRow;
    renderedSheetWindowStart = win.windowStart;
    renderedSheetWindowEnd = win.windowEnd;
    renderedSheetCurrentIdx = nextIdx;
  }

  function syncVirtualizedSheetWindow() {
    sheetScrollPending = false;
    if (!renderedSheetVirtualized || !renderedSheetList || rightSheetDirty || !isRightSheetVisible()) return;
    const grid = $("questionGrid");
    if (!grid) return;
    const total = renderedSheetList.length;
    if (total <= SHEET_VIRTUAL_THRESHOLD) return;
    const measuredClientHeight = grid.clientHeight || 0;
    const viewportHeight = measuredClientHeight > 0 ? measuredClientHeight : SHEET_DEFAULT_VIEWPORT_HEIGHT;
    const win = computeSheetWindow(total, grid.scrollTop || 0, viewportHeight);
    if (win.startRow === renderedSheetStartRow && win.endRow === renderedSheetEndRow) return;
    const examActive = state.mode === "exam" && state.exam.active;
    const nextIdx = state.view === "quiz" ? state.index : -1;
    renderSheetWindow(grid, renderedSheetList, examActive, win, nextIdx);
  }

  function scheduleSheetWindowSync() {
    if (!renderedSheetVirtualized || sheetScrollPending) return;
    sheetScrollPending = true;
    requestAnimationFrame(syncVirtualizedSheetWindow);
  }

  function scrollGridCellIntoView(grid, curCell, idx, opts) {
    if (!grid) return;
    const options = opts || {};
    const total = options.total !== undefined ? options.total : (renderedSheetList ? renderedSheetList.length : 0);
    const virtualized = options.virtualized !== undefined ? options.virtualized : renderedSheetVirtualized;
    const measuredClientHeight = options.clientHeight !== undefined ? options.clientHeight : (grid.clientHeight || 0);
    if (idx !== undefined && idx >= 0 && (virtualized || measuredClientHeight > 0)) {
      const viewportHeight = measuredClientHeight > 0 ? measuredClientHeight : SHEET_DEFAULT_VIEWPORT_HEIGHT;
      const nextScrollTop = computeSheetTargetScrollTop(grid.scrollTop || 0, idx, total, viewportHeight);
      if (nextScrollTop !== grid.scrollTop) grid.scrollTop = nextScrollTop;
      return;
    }
    if (!curCell) return;
    const cell = curCell.getBoundingClientRect();
    const box = grid.getBoundingClientRect();
    const pad = SHEET_SCROLL_CLEARANCE;
    if (cell.top < box.top + pad) grid.scrollTop += cell.top - (box.top + pad);
    else if (cell.bottom > box.bottom - pad) grid.scrollTop += cell.bottom - (box.bottom - pad);
  }

  // Render Right Answer Sheet (lazy when hidden, O(1) incremental updates, virtualized for large banks)
  function renderRightSheet(list, opts) {
    if (!isRightSheetVisible()) {
      rightSheetDirty = true;
      return;
    }
    const options = opts || {};
    const total = list.length;
    const examActive = state.mode === "exam" && state.exam.active;
    const examReview = !examActive && isExamReviewMode();
    const listKey = `${total}:${total ? list[0].id : ""}:${total ? list[total - 1].id : ""}:${examActive ? 1 : 0}:${state.exam.submitted ? 1 : 0}:${state.mode}:${state.view}`;
    const grid = $("questionGrid");
    const canIncremental = (
      !rightSheetDirty &&
      renderedSheetList === list &&
      renderedSheetKey === listKey &&
      grid.children.length === (renderedSheetWindowEnd - renderedSheetWindowStart)
    );

    if (options.onlyCurrent === true && canIncremental) {
      const nextIdx = state.view === "quiz" ? state.index : -1;
      if (
        renderedSheetVirtualized &&
        nextIdx >= 0 &&
        nextIdx < total &&
        (nextIdx < renderedSheetWindowStart || nextIdx >= renderedSheetWindowEnd)
      ) {
        const measuredClientHeight = grid.clientHeight || 0;
        const viewportHeight = measuredClientHeight > 0 ? measuredClientHeight : SHEET_DEFAULT_VIEWPORT_HEIGHT;
        const currentScrollTop = grid.scrollTop || 0;
        const targetScrollTop = computeSheetTargetScrollTop(currentScrollTop, nextIdx, total, viewportHeight);
        const win = computeSheetWindow(total, targetScrollTop, viewportHeight);
        renderSheetWindow(grid, list, examActive, win, nextIdx);
        if (targetScrollTop !== currentScrollTop) grid.scrollTop = targetScrollTop;
        return;
      }
      if (
        renderedSheetCurrentIdx >= renderedSheetWindowStart &&
        renderedSheetCurrentIdx < renderedSheetWindowEnd
      ) {
        setCurrentState(grid.children[renderedSheetCurrentIdx - renderedSheetWindowStart], false, "step", "current");
      }
      if (nextIdx >= renderedSheetWindowStart && nextIdx < renderedSheetWindowEnd) {
        const nextCell = grid.children[nextIdx - renderedSheetWindowStart];
        setCurrentState(nextCell, true, "step", "current");
        scrollGridCellIntoView(grid, nextCell, nextIdx, {
          total,
          clientHeight: grid.clientHeight || 0,
          virtualized: renderedSheetVirtualized,
        });
      }
      renderedSheetCurrentIdx = nextIdx;
      return;
    }

    if (
      options.updatedIndex !== undefined &&
      canIncremental &&
      options.updatedIndex >= 0 &&
      options.updatedIndex < total
    ) {
      if (
        options.statsDelta &&
        renderedSheetStats &&
        renderedSheetStats.examActive === examActive &&
        renderedSheetStats.examReview === examReview
      ) {
        renderedSheetStats.done += options.statsDelta.done || 0;
        renderedSheetStats.good += options.statsDelta.good || 0;
        renderedSheetStats.bad += options.statsDelta.bad || 0;
        if (examReview) {
          renderedSheetStats.graded += options.statsDelta.graded || 0;
        }
        applyRightSheetStatsDom(
          renderedSheetStats.done,
          renderedSheetStats.good,
          renderedSheetStats.bad,
          examActive,
          examReview,
          renderedSheetStats.graded
        );
      } else {
        updateRightSheetStats(list, examActive);
      }
      const updatedIdx = options.updatedIndex;
      if (updatedIdx >= renderedSheetWindowStart && updatedIdx < renderedSheetWindowEnd) {
        updateSheetCellState(
          grid.children[updatedIdx - renderedSheetWindowStart],
          list[updatedIdx],
          updatedIdx,
          examActive
        );
      }
      renderedSheetCurrentIdx = state.view === "quiz" ? state.index : -1;
      return;
    }

    const hasSubjective = examReview && list.some(q => q.type !== "mcq");
    $("sheetLegendPending")?.classList.toggle("hidden", !hasSubjective);

    $("sheetCount").textContent = `${total} 题`;
    updateRightSheetStats(list, examActive);

    if (!total) {
      setGridVirtualSpacers(grid, 0, 0);
      grid.innerHTML = "";
      renderedSheetList = list;
      renderedSheetKey = listKey;
      renderedSheetCurrentIdx = -1;
      renderedSheetVirtualized = false;
      renderedSheetStartRow = 0;
      renderedSheetEndRow = -1;
      renderedSheetWindowStart = 0;
      renderedSheetWindowEnd = 0;
      rightSheetDirty = false;
      return;
    }

    const nextIdx = state.view === "quiz" ? state.index : -1;
    // Read layout geometry BEFORE writing grid.innerHTML to avoid forced synchronous layout
    const measuredClientHeight = grid.clientHeight || 0;
    const currentScrollTop = grid.scrollTop || 0;

    if (total > SHEET_VIRTUAL_THRESHOLD) {
      const viewportHeight = measuredClientHeight > 0 ? measuredClientHeight : SHEET_DEFAULT_VIEWPORT_HEIGHT;
      const targetScrollTop = computeSheetTargetScrollTop(currentScrollTop, nextIdx, total, viewportHeight);
      const win = computeSheetWindow(total, targetScrollTop, viewportHeight);
      renderSheetWindow(grid, list, examActive, win, nextIdx);
      renderedSheetList = list;
      renderedSheetKey = listKey;
      rightSheetDirty = false;
      if (targetScrollTop !== currentScrollTop) grid.scrollTop = targetScrollTop;
      return;
    }

    setGridVirtualSpacers(grid, 0, 0);
    grid.innerHTML = buildSheetCellsHtml(list, 0, total, examActive);

    renderedSheetList = list;
    renderedSheetKey = listKey;
    renderedSheetCurrentIdx = nextIdx;
    renderedSheetVirtualized = false;
    renderedSheetStartRow = 0;
    renderedSheetEndRow = Math.ceil(total / SHEET_GRID_COLS) - 1;
    renderedSheetWindowStart = 0;
    renderedSheetWindowEnd = total;
    rightSheetDirty = false;

    const curCell = renderedSheetCurrentIdx >= 0 ? grid.children[renderedSheetCurrentIdx] : null;
    // Only scroll the grid. Scrolling its off-screen drawer can shift the whole page.
    scrollGridCellIntoView(grid, curCell, renderedSheetCurrentIdx, {
      total,
      clientHeight: measuredClientHeight,
      virtualized: false,
    });
  }

  let materialsBrowser = null;
  let materialsLoadInFlight = false;
  let chapterMaterialsReqToken = 0;

  function loadMaterialsScript() {
    if (window.QuizMaterials && typeof window.QuizMaterials.createBrowser === "function") {
      return Promise.resolve();
    }
    if (window.QuizScriptLoader && typeof window.QuizScriptLoader.load === "function") {
      return window.QuizScriptLoader.load("materials.js", {
        checkReady: () => Boolean(window.QuizMaterials && typeof window.QuizMaterials.createBrowser === "function"),
      });
    }
    return Promise.reject(new Error("脚本加载器不可用"));
  }

  function renderMaterialsLoadState(viewEl, mode) {
    if (!viewEl || materialsBrowser) return;
    viewEl.innerHTML = "";
    const box = document.createElement("div");
    if (mode === "error") {
      box.className = "materials-state materials-error";
      box.setAttribute("role", "alert");
      const msg = document.createElement("p");
      msg.textContent = "资料模块加载失败，请检查网络连接后重试。";
      const actions = document.createElement("div");
      actions.className = "materials-state-actions";
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "btn-primary";
      retryBtn.textContent = "重新加载";
      retryBtn.addEventListener("click", () => renderMaterials());
      actions.appendChild(retryBtn);
      box.appendChild(msg);
      box.appendChild(actions);
    } else {
      box.className = "materials-state materials-loading";
      box.setAttribute("role", "status");
      box.setAttribute("aria-live", "polite");
      const msg = document.createElement("p");
      msg.textContent = "正在加载学科资料…";
      box.appendChild(msg);
    }
    viewEl.appendChild(box);
  }

  function syncChapterMaterialsButton(chNum) {
    const btn = $("btnChapterMaterials");
    const countEl = $("chapterMaterialsCount");
    const token = ++chapterMaterialsReqToken;
    const chObj = CHAPTER_MAP.get(chNum);
    if (!btn || !chObj || state.mode === "exam") {
      btn?.classList.add("hidden");
      return;
    }
    // Entering a chapter can be the first use of materials on this page.
    loadMaterialsScript().then(() => {
      if (token !== chapterMaterialsReqToken || state.view !== "quiz"
          || state.chapter !== chNum || state.mode === "exam") return;
      return window.QuizMaterials.getChapterMaterials(courseId, chObj);
    }).then(result => {
      if (!result) return;
      const { files } = result;
      if (token !== chapterMaterialsReqToken) return;
      if (state.chapter !== chNum || state.mode === "exam") {
        btn.classList.add("hidden");
        return;
      }
      const count = Array.isArray(files) ? files.length : 0;
      if (count > 0) {
        if (countEl) countEl.textContent = String(count);
        btn.setAttribute("aria-label", `查看本章配套资料（共 ${count} 个文件）`);
        btn.classList.remove("hidden");
      } else {
        btn.classList.add("hidden");
      }
    }).catch(() => {
      if (token === chapterMaterialsReqToken) btn.classList.add("hidden");
    });
  }

  function renderMaterials() {
    const viewEl = $("materialsView");
    if (!viewEl) return;
    if (materialsBrowser) {
      if (typeof materialsBrowser.setActiveChapter === "function") {
        materialsBrowser.setActiveChapter(state.chapter);
      }
      return;
    }
    if (window.QuizMaterials && typeof window.QuizMaterials.createBrowser === "function") {
      materialsBrowser = window.QuizMaterials.createBrowser(viewEl, {
        mode: "single",
        courseId,
        chapters: CHAPTERS,
        activeChapter: state.chapter,
      });
      materialsBrowser?.load(courseId);
      return;
    }
    renderMaterialsLoadState(viewEl, "loading");
    if (materialsLoadInFlight) return;
    materialsLoadInFlight = true;
    loadMaterialsScript()
      .then(() => {
        materialsLoadInFlight = false;
        if (state.view === "materials") {
          renderMaterials();
        }
      })
      .catch(() => {
        materialsLoadInFlight = false;
        if (state.view === "materials" && !materialsBrowser) {
          renderMaterialsLoadState(viewEl, "error");
        }
      });
  }

  function openMaterialsView() {
    guardExamLeave(() => {
      cancelAutoNext();
      if (state.exam.active) {
        stopExamTimer();
        state.exam.active = false;
      }
      state.view = "materials";
      render();
      if ($("mainStage")) $("mainStage").scrollTop = 0;
    });
  }

  // Mode switching
  function switchMode(mode, chapterOverride) {
    guardExamLeave(() => {
      cancelAutoNext();
      if (mode === "exam") {
        openExamSetup();
        closeMobileDrawers();
        return;
      }
      if (mode === "materials") {
        openMaterialsView();
        closeMobileDrawers();
        return;
      }
      if (loader && !loader.isAllLoaded()) {
        const targetCh = chapterOverride !== undefined ? chapterOverride : state.chapter;
        const needAll = mode === "wrong" || mode === "bookmark" || mode === "review" || mode === "excluded" || mode === "notes" || targetCh === 0;
        if (needAll) {
          showToast("正在载入完整题库…");
          loader.ensureAll().then(() => switchMode(mode, chapterOverride), reportQuestionLoadFailure);
          return;
        }
        if (targetCh > 0 && !loader.isChapterLoaded(targetCh)) {
          loader.ensureChapter(targetCh).then(() => switchMode(mode, chapterOverride), reportQuestionLoadFailure);
          return;
        }
      }
      if (state.exam.active) {
        stopExamTimer();
        state.exam.active = false;
      }
      if (state.mode !== mode && state.queueSubtopicFilter instanceof Set) {
        state.queueSubtopicFilter.clear();
      }
      state.mode = mode;
      state.view = "quiz";
      if (mode === "review") invalidateGlobalStatsCache();
      if (chapterOverride !== undefined) {
        if (state.sharedSet) state.sharedSet.active = false;
        state.chapter = chapterOverride;
      } else if (mode === "wrong" || mode === "bookmark" || mode === "review" || mode === "excluded" || mode === "notes") {
        // Show all saved items across the book by default when entering collection modes
        if (state.sharedSet) state.sharedSet.active = false;
        state.chapter = 0;
        state.typeFilter = "all";
        state.tagFilter = "";
        preTagChapter = null;
        if (mode === "excluded") state.excludedFilter = "all";
      }
      state.statusFilter = "all";
      state.multiDrafts = {};
      state.sessionAnswers = {};
      closeMobileDrawers();
      rebuildListAndRender(true);
    });
  }

  // Lightbox
  function openLightbox(src, trigger) {
    $("lightboxImg").src = src;
    window.FocusManager.openModalDialog($("lightbox"), trigger, $("btnCloseLightbox"));
  }
  function closeLightbox() {
    window.FocusManager.closeModalDialog($("lightbox"));
    $("lightboxImg").removeAttribute("src");
  }

  // Data Backup Modal
  let pendingImport = null;

  function clearPendingImport() {
    pendingImport = null;
    const banner = $("importConfirmBanner");
    if (banner) banner.classList.add("hidden");
  }

  function openDataModal(trigger) {
    clearPendingImport();
    const st = computeGlobalStats();
    $("backupSummary").textContent = `当前已保存：已做 ${st.done}/${st.total} 题 · 掌握 ${st.good} · 错题本 ${st.wrongBook} · 收藏 ${st.bookmarks} · 笔记 ${st.notes}`;
    const scopeSel = $("studyExportScope");
    if (scopeSel) {
      const labels = {
        notes: `我的笔记（${st.notes} 题）`,
        wrong: `错题本（${st.wrongBook} 题）`,
        bookmark: `收藏夹（${st.bookmarks} 题）`,
      };
      Array.from(scopeSel.options).forEach(opt => {
        if (labels[opt.value]) opt.textContent = labels[opt.value];
      });
    }
    updateSyncUI();
    $("modalFeedback").classList.add("hidden");
    const opener = trigger instanceof HTMLElement ? trigger : undefined;
    window.FocusManager.openModalDialog($("dataModal"), opener, $("btnCloseDataModal"));
  }
  function closeDataModal() {
    clearPendingImport();
    window.FocusManager.closeModalDialog($("dataModal"));
  }
  function showModalFeedback(msg, isErr) {
    const el = $("modalFeedback");
    el.textContent = msg;
    el.className = "modal-feedback" + (isErr ? " error" : "");
    window.LiveAnnouncer?.announce(msg, "polite");
  }

  function syncViewChrome() {
    const ws = document.querySelector(".workspace");
    const showRightSheet = isRightSheetAvailableForView();
    if (ws) {
      ws.classList.toggle("right-hidden-by-view", !showRightSheet);
      if (!showRightSheet && ws.classList.contains("right-open")) {
        ws.classList.remove("right-open");
        window.FocusManager?.setOverlayDrawerState($("rightSidebar"), false, { restoreFocus: false });
        if (!ws.classList.contains("left-open") && !(aiTutor && aiTutor.isOpen() && window.innerWidth <= 1120)) {
          $("drawerBackdrop")?.classList.add("hidden");
        }
      }
    }
    $("btnToggleSheet")?.classList.toggle("hidden", !showRightSheet);
    syncSidebarInertState();
  }

  function syncSidebarInertState() {
    const ws = document.querySelector(".workspace");
    if (!ws) return;
    const left = $("leftSidebar");
    const right = $("rightSidebar");
    const isMobile = window.innerWidth <= 820;
    const isTabletOrSmaller = window.innerWidth <= 1120;
    const aiOverlayActive = !!(aiTutor && aiTutor.isOpen() && isTabletOrSmaller);

    if (left) {
      const leftHidden = isMobile
        ? !ws.classList.contains("left-open")
        : ws.classList.contains("left-collapsed");
      left.inert = leftHidden || aiOverlayActive || ws.classList.contains("right-open");
      $("btnToggleNav")?.setAttribute("aria-expanded", String(!leftHidden));
    }
    if (right) {
      const rightHiddenByView = !isRightSheetAvailableForView() || ws.classList.contains("right-hidden-by-view");
      const rightHidden = rightHiddenByView
        ? true
        : (isTabletOrSmaller
          ? !ws.classList.contains("right-open")
          : (ws.classList.contains("right-collapsed") || ws.classList.contains("ai-open")));
      right.inert = rightHidden || aiOverlayActive || ws.classList.contains("left-open");
      $("btnToggleSheet")?.setAttribute("aria-expanded", String(!rightHidden));
    }
  }

  // Mobile drawers
  function closeMobileDrawers(opts) {
    const restoreFocus = !(opts && opts.restoreFocus === false);
    const ws = document.querySelector(".workspace");
    const wasLeftOpen = ws.classList.contains("left-open");
    const wasRightOpen = ws.classList.contains("right-open");
    ws.classList.remove("left-open", "right-open");
    if (wasLeftOpen) {
      window.FocusManager.setOverlayDrawerState($("leftSidebar"), false, { restoreFocus });
    }
    if (wasRightOpen) {
      window.FocusManager.setOverlayDrawerState($("rightSidebar"), false, { restoreFocus });
    }
    if (aiTutor && aiTutor.isOpen() && window.innerWidth <= 1120) {
      aiTutor.close({ restoreFocus });
    }
    $("drawerBackdrop").classList.add("hidden");
    syncSidebarInertState();
  }

  function toggleLeftNav(e) {
    const ws = document.querySelector(".workspace");
    const trigger = e?.currentTarget instanceof HTMLElement ? e.currentTarget : $("btnToggleNav");
    if (window.innerWidth <= 820) {
      const opening = !ws.classList.contains("left-open");
      closeMobileDrawers({ restoreFocus: !opening });
      if (opening) {
        ws.classList.add("left-open");
        $("drawerBackdrop").classList.remove("hidden");
        syncSidebarInertState();
        window.FocusManager.setOverlayDrawerState($("leftSidebar"), true, {
          trigger,
          onClose: () => closeMobileDrawers(),
          label: "章节目录",
        });
      }
    } else {
      memory.prefs.leftCollapsed = !memory.prefs.leftCollapsed;
      ws.classList.toggle("left-collapsed", memory.prefs.leftCollapsed);
      syncSidebarInertState();
      saveMemory();
    }
  }

  function toggleRightSheet(e) {
    if (!isRightSheetAvailableForView()) return;
    const ws = document.querySelector(".workspace");
    const trigger = e?.currentTarget instanceof HTMLElement ? e.currentTarget : $("btnToggleSheet");
    if (aiTutor && aiTutor.isOpen()) {
      aiTutor.close({ restoreFocus: false });
      if (window.innerWidth > 1120) {
        memory.prefs.rightCollapsed = false;
        ws.classList.remove("right-collapsed");
        flushRightSheetIfDirty();
        syncSidebarInertState();
        saveMemory();
        return;
      }
    }
    if (window.innerWidth <= 1120) {
      const opening = !ws.classList.contains("right-open");
      closeMobileDrawers({ restoreFocus: !opening });
      if (opening) {
        ws.classList.add("right-open");
        $("drawerBackdrop").classList.remove("hidden");
        flushRightSheetIfDirty();
        syncSidebarInertState();
        window.FocusManager.setOverlayDrawerState($("rightSidebar"), true, {
          trigger,
          onClose: () => closeMobileDrawers(),
          label: "答题卡",
        });
      }
    } else {
      memory.prefs.rightCollapsed = !memory.prefs.rightCollapsed;
      ws.classList.toggle("right-collapsed", memory.prefs.rightCollapsed);
      if (!memory.prefs.rightCollapsed) flushRightSheetIfDirty();
      syncSidebarInertState();
      saveMemory();
    }
  }

  // Unified Study Export Drawer helpers
  function downloadTextFile(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function getQuestionTypeLabel(q) {
    if (q.subType === "X") return course.multiSelectLabel || "X 多选题";
    if (q.type === "mcq") return course.singleSelectLabel || `${q.subType} 型题`;
    return q.subType || "主观题";
  }

  function slugifyExportTag(raw, fallback = "study-set") {
    const cleaned = String(raw || "")
      .trim()
      .replace(/[\\/:*?\x22<>|\s]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 32);
    return cleaned || fallback;
  }

  function isValidExportScope(scope) {
    if (scope === "notes" || scope === "wrong" || scope === "bookmark" || scope === "current") return true;
    if (scope === "custom") {
      return Boolean(state.exportDrawer && Array.isArray(state.exportDrawer.customQuestions) && state.exportDrawer.customQuestions.length);
    }
    if (scope === "sharedSet") return Boolean(state.sharedSet && Array.isArray(state.sharedSet.ids) && state.sharedSet.ids.length);
    if (typeof scope === "string" && scope.startsWith("tag:")) {
      return Boolean(normalizeTagName(scope.slice(4)));
    }
    return false;
  }

  function collectQuestionsByScope(scope) {
    if (typeof scope === "string" && scope.startsWith("tag:")) {
      const tagName = normalizeTagName(scope.slice(4));
      if (!tagName) return [];
      return QUESTIONS.filter(q => {
        if (isExcluded(q)) return false;
        const r = getRec(q.id);
        return Array.isArray(r.tags) && r.tags.includes(tagName);
      });
    }
    if (scope === "sharedSet") {
      if (!state.sharedSet || !Array.isArray(state.sharedSet.ids)) return [];
      return state.sharedSet.ids
        .map(id => QUESTION_MAP.get(id))
        .filter(q => q && !isExcluded(q));
    }
    return QUESTIONS.filter(q => {
      if (isExcluded(q)) return false;
      const r = getRec(q.id);
      if (scope === "notes") return !!(r.note && r.note.trim());
      if (scope === "wrong") return isActiveWrong(r);
      if (scope === "bookmark") return !!r.bookmarked;
      return false;
    });
  }

  function getExportScopeSource(scope) {
    const ds = state.exportDrawer;
    if (ds && Array.isArray(ds.customQuestions) && ds.customQuestions.length && scope === "custom") {
      return {
        scope: "custom",
        scopeLabel: ds.customScopeLabel || "模拟试卷组卷",
        fileTag: "exam-paper",
        active: ds.customQuestions.slice(),
        skippedCount: 0,
        usesCurrentView: true,
      };
    }
    const normalized = isValidExportScope(scope) ? scope : "notes";
    if (normalized === "current") {
      const rawList = state.view === "quiz" && Array.isArray(state.list) ? state.list.slice() : [];
      const active = state.mode === "excluded" ? rawList : rawList.filter(q => q && !isExcluded(q));
      const skippedCount = rawList.length - active.length;
      return {
        scope: "current",
        scopeLabel: state.view === "quiz" ? getStageTitle() : "当前列表",
        fileTag: "current",
        active,
        skippedCount,
        usesCurrentView: true,
      };
    }
    const isTagScope = normalized.startsWith("tag:");
    const tagName = isTagScope ? normalizeTagName(normalized.slice(4)) : "";
    const isSharedScope = normalized === "sharedSet";
    const scopeLabels = { notes: "我的笔记", wrong: "错题本", bookmark: "收藏夹" };

    const usesCurrentView = state.view === "quiz" && (
      (isSharedScope && Boolean(state.sharedSet && state.sharedSet.active))
      || (isTagScope && state.tagFilter === tagName)
      || (!isSharedScope && !isTagScope && state.mode === normalized)
    );
    const rawList = usesCurrentView ? state.list.slice() : collectQuestionsByScope(normalized);
    const filterFn = window.StudyExport?.filterExportableQuestions;
    const predicates = { isExcluded, isActiveWrong };
    if (isSharedScope && state.sharedSet && Array.isArray(state.sharedSet.ids)) {
      predicates.sharedSetIds = new Set(state.sharedSet.ids);
    }
    const filtered = typeof filterFn === "function"
      ? filterFn(rawList, isTagScope ? `tag:${tagName}` : normalized, getRec, predicates)
      : { active: rawList, skippedCount: 0 };

    let scopeLabel;
    let fileTag;
    if (isTagScope) {
      scopeLabel = usesCurrentView ? getStageTitle() : `标签「${tagName}」`;
      fileTag = `tag-${slugifyExportTag(tagName, "custom")}`;
    } else if (isSharedScope) {
      const title = (state.sharedSet && state.sharedSet.title) || "分享题单";
      scopeLabel = `分享题单：${title}`;
      fileTag = `set-${slugifyExportTag(title, "shared")}`;
    } else {
      scopeLabel = usesCurrentView ? getStageTitle() : `${scopeLabels[normalized]}（全书）`;
      fileTag = normalized;
    }

    return {
      scope: isTagScope ? `tag:${tagName}` : normalized,
      scopeLabel,
      fileTag,
      active: filtered.active,
      skippedCount: filtered.skippedCount,
      usesCurrentView,
    };
  }

  function getStudyExportOptions(scopeLabel, fileTag) {
    return {
      courseId,
      courseTitle: DATA?.meta?.title || course.name || "医学题库",
      scopeLabel,
      fileTag,
      chapterMap: CHAPTER_MAP,
      bilingual: Boolean(course.bilingual),
      language,
      scientificMode: state.exportDrawer.scientificMode || "html",
      getQuestionTypeLabel,
    };
  }

  function getDefaultExportScope() {
    if (state.view === "quiz") {
      if (state.sharedSet && state.sharedSet.active) return "sharedSet";
      if (state.tagFilter) return `tag:${state.tagFilter}`;
      if (state.mode === "notes" || state.mode === "wrong" || state.mode === "bookmark") {
        return state.mode;
      }
      if (Array.isArray(state.list) && state.list.length > 0) return "current";
    }
    return "notes";
  }

  function getPrintSheetOptions(scopeLabel) {
    const ds = state.exportDrawer;
    return {
      courseId,
      courseTitle: DATA?.meta?.title || course.name || "医学题库",
      scopeLabel,
      chapterMap: CHAPTER_MAP,
      imageCaptions: course.imageCaptions || {},
      getQuestionTypeLabel,
      sanitizeHtml: sanitizeRichHtml,
      getRec,
      preset: ds.printPreset || "exam-paper",
      includeAnswerGrid: ds.includeAnswerGrid !== false,
      includeAnswerKey: ds.includeAnswerKey !== false,
      includeInlineAnswers: ds.includeExplanations !== false,
      includeExplanations: ds.includeExplanations !== false,
      includeNotes: ds.includeNotes !== false,
      includeBilingual: Boolean(course.bilingual && ds.includeBilingual),
      twoColumn: Boolean(ds.twoColumn),
      stamp: new Date().toISOString().slice(0, 10),
    };
  }

  let activePrintCleanup = null;

  function cleanupPrintSheet(triggerEl) {
    if (typeof activePrintCleanup === "function") {
      const fn = activePrintCleanup;
      activePrintCleanup = null;
      fn();
    }
    const rootEl = $("printSheetRoot");
    if (rootEl) {
      rootEl.innerHTML = "";
      rootEl.setAttribute("aria-hidden", "true");
    }
    document.body?.classList?.remove("is-printing");
    if (triggerEl && typeof triggerEl.focus === "function" && triggerEl.isConnected !== false) {
      try { triggerEl.focus(); } catch {}
    }
  }

  function printHtmlDocument(html, triggerEl) {
    const rootEl = $("printSheetRoot");
    if (!rootEl) {
      showToast("当前页面缺少打印容器，无法启动打印。");
      return false;
    }
    cleanupPrintSheet(null);
    rootEl.innerHTML = html;
    rootEl.setAttribute("aria-hidden", "false");
    document.body?.classList?.add("is-printing");

    let cleaned = false;
    const onDone = () => {
      if (cleaned) return;
      cleaned = true;
      cleanupPrintSheet(triggerEl);
    };

    const mql = typeof window.matchMedia === "function" ? window.matchMedia("print") : null;
    const onMediaChange = e => {
      if (e && !e.matches) onDone();
    };
    if (typeof window.addEventListener === "function") {
      window.addEventListener("afterprint", onDone, { once: true });
    }
    if (mql && typeof mql.addEventListener === "function") {
      mql.addEventListener("change", onMediaChange);
    }
    activePrintCleanup = () => {
      if (typeof window.removeEventListener === "function") {
        window.removeEventListener("afterprint", onDone);
      }
      if (mql && typeof mql.removeEventListener === "function") {
        mql.removeEventListener("change", onMediaChange);
      }
    };

    if (typeof window.print === "function") {
      try {
        window.print();
      } catch {
        onDone();
        showToast("无法调起浏览器打印对话框，请检查浏览器权限。");
        return false;
      }
    }
    return true;
  }

  function sampleCurrentExamPaper() {
    const pool = buildExamPool();
    if (!pool.length) return [];
    const seed = rotateShuffleSeed();
    return sampleAtomicExamQuestions(pool, examTargetSize(pool.length), createSeededRng(seed));
  }

  function openExamPaperPrintStudio(triggerEl) {
    const picked = sampleCurrentExamPaper();
    if (!picked.length) {
      showToast(state.exam.sourceMode === "chapters" && state.exam.chapters.size === 0
        ? "请先勾选至少 1 个章节"
        : "当前范围与题型组合暂无可用题目");
      return;
    }
    state.exportDrawer.customQuestions = picked;
    state.exportDrawer.customScopeLabel = getExamSourceSummary();
    state.exportDrawer.printPreset = "exam-paper";
    openStudyExportDrawer({
      scope: "custom",
      format: "pdf",
      trigger: triggerEl || $("btnPrintExamPaper"),
    });
  }

  function printExamResultSheet(triggerEl) {
    const s = state.lastExamSummary;
    if (!s || !window.PrintSheet) {
      showToast("当前暂无可打印的成绩单。");
      return;
    }
    const isReplay = !!state.examReplayMode;
    const missedIds = Array.isArray(s.missedIds) ? s.missedIds : [];
    if (missedIds.length && loader && !loader.isAllLoaded()) {
      showToast("正在载入错题详情以准备打印…");
      loader.ensureAll().then(() => printExamResultSheet(triggerEl), reportQuestionLoadFailure);
      return;
    }
    const seen = new Set();
    const missedQuestions = [];
    for (let i = 0; i < missedIds.length; i++) {
      const id = missedIds[i];
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const q = QUESTION_MAP.get(id);
      if (q) missedQuestions.push(q);
    }
    const html = window.PrintSheet.buildExamResultHtml(s, missedQuestions, {
      ...getPrintSheetOptions(s.scopeLabel || "模拟试卷"),
      isReplay,
      examAnswers: !isReplay ? state.exam.answers : {},
    });
    printHtmlDocument(html, triggerEl || $("btnPrintExamResult"));
  }

  function syncStudyExportTrigger() {
    const btn = $("btnOpenStudyExport");
    if (!btn) return;
    btn.setAttribute("aria-expanded", state.exportDrawer.open ? "true" : "false");
  }

  function renderStudyExportDrawer() {
    const drawer = $("studyExportDrawer");
    if (!drawer) return;
    const ds = state.exportDrawer;
    const source = getExportScopeSource(ds.scope);
    ds.scope = source.scope;
    const activeCount = source.active.length;
    const skippedCount = source.skippedCount;
    const firstQ = source.active[0] || null;
    const firstRec = firstQ ? getRec(firstQ.id) : null;
    const opts = getStudyExportOptions(source.scopeLabel, source.fileTag);
    const isAnki = ds.format === "anki";
    const isPdf = ds.format === "pdf";
    const isMd = !isAnki && !isPdf;
    const isUnicode = ds.scientificMode === "unicode";
    const isTagScope = source.scope.startsWith("tag:");
    const activeTagName = isTagScope ? source.scope.slice(4) : "";
    const hasSharedSet = Boolean(state.sharedSet && Array.isArray(state.sharedSet.ids) && state.sharedSet.ids.length);
    const allTags = collectAllUserTags();
    const isExamPreset = (ds.printPreset || "exam-paper") === "exam-paper";
    const isCustomExam = ds.scope === "custom" && Array.isArray(ds.customQuestions);
    const showCurrentPill = state.view === "quiz" && Array.isArray(state.list) && state.list.length > 0;

    const skippedLabel = source.scope === "notes"
      ? `已自动跳过 ${skippedCount} 题空白笔记`
      : source.scope === "wrong"
        ? `已自动跳过 ${skippedCount} 题已移出错题`
        : source.scope === "bookmark"
          ? `已自动跳过 ${skippedCount} 题已取消收藏`
          : source.scope === "custom"
            ? "已按 B1 共用选项题组原子抽题"
            : source.scope === "current"
              ? (skippedCount > 0 ? `已自动跳过 ${skippedCount} 道排除题` : "按当前列表顺序导出")
              : `已自动跳过 ${skippedCount} 题已排除或无效题`;

    const tagSelectHtml = (allTags.length > 0 || isTagScope)
      ? `<div class="study-export-tag-row">
          <label class="study-export-tag-label" for="studyExportTagSelect">自定义标签</label>
          <select id="studyExportTagSelect" class="compact-select study-export-tag-select" aria-label="选择要导出的自定义标签">
            <option value="">${isTagScope ? "切换其他标签…" : "按自定义标签导出…"}</option>
            ${allTags.map(({ tag, count }) => `<option value="tag:${escapeHtml(tag)}"${activeTagName === tag ? " selected" : ""}>${escapeHtml(tag)} (${count} 题)</option>`).join("")}
            ${isTagScope && !allTags.some(t => t.tag === activeTagName) ? `<option value="tag:${escapeHtml(activeTagName)}" selected>${escapeHtml(activeTagName)} (0 题)</option>` : ""}
          </select>
        </div>`
      : "";

    let previewBodyHtml = "";
    let rawPreviewText = "";
    if (ds.loading) {
      previewBodyHtml = `<div class="export-preview-empty">正在载入完整题库以生成实时预览…</div>`;
    } else if (isPdf) {
      if (!window.PrintSheet) {
        previewBodyHtml = `<div class="export-preview-empty">打印模块未加载，请刷新页面重试。</div>`;
      } else {
        previewBodyHtml = window.PrintSheet.buildMiniPreviewHtml(
          source.active,
          getRec,
          getPrintSheetOptions(source.scopeLabel),
        );
      }
    } else if (!firstQ || !window.StudyExport) {
      previewBodyHtml = `<div class="export-preview-empty">当前范围内暂无可导出题目。${skippedCount > 0 ? "清空或移出的题目已自动过滤。" : "可切换上方导出范围或先记录笔记。"}</div>`;
    } else if (isAnki) {
      const row = window.StudyExport.serializeQuestionAnkiRow(firstQ, firstRec, opts);
      rawPreviewText = ["#separator:tab", "#html:true", row.tsvLine].join("\n");
      previewBodyHtml = `
        <div class="export-preview-meta">
          <span>第 ${escapeHtml(String(firstQ.num))} 题 · ${escapeHtml(getQuestionTypeLabel(firstQ))}</span>
          <span class="export-preview-badge">TSV</span>
        </div>
        <div class="export-preview-section">
          <div class="export-preview-field-label">正面（Front）</div>
          <div class="export-preview-rich">${row.frontHtml}</div>
        </div>
        <div class="export-preview-section">
          <div class="export-preview-field-label">背面（Back）</div>
          <div class="export-preview-rich">${row.backHtml}</div>
        </div>
      `;
    } else {
      const mdBlock = window.StudyExport.serializeQuestionMarkdown(firstQ, firstRec, opts);
      rawPreviewText = mdBlock;
      previewBodyHtml = `
        <div class="export-preview-meta">
          <span>第 ${escapeHtml(String(firstQ.num))} 题 · ${escapeHtml(getQuestionTypeLabel(firstQ))}</span>
          <span class="export-preview-badge">MD</span>
        </div>
        <pre class="export-preview-code">${escapeHtml(mdBlock)}</pre>
      `;
    }

    const rawInspectorHtml = rawPreviewText && isAnki
      ? `<details class="export-raw-details"${ds.showRawPreview ? " open" : ""}>
           <summary>查看原始 TSV 文本（含 Anki 导入头）</summary>
           <pre class="export-preview-code">${escapeHtml(rawPreviewText)}</pre>
         </details>`
      : "";

    const downloadLabel = isPdf
      ? `打印 / 保存为 PDF（${activeCount} 题）`
      : isAnki
        ? `下载 Anki TSV（${activeCount} 题）`
        : `下载 Markdown 讲义（${activeCount} 题）`;

    const helperHint = isAnki
      ? "自动写入 #separator:tab 与 #html:true 头信息，并转义 < > &"
      : "HTML 表格自动转为标准 Markdown 管道表，保留上下标与 < > 符号";

    const printControlsHtml = isPdf ? `
        <div class="study-export-group">
          <div class="study-export-label">排版预设</div>
          <div class="study-export-preset-grid" role="group" aria-label="选择打印排版预设">
            <button type="button" class="study-export-preset-card${isExamPreset ? " active" : ""}" data-print-preset="exam-paper" aria-pressed="${isExamPreset ? "true" : "false"}">
              <span class="study-export-preset-title">模拟试卷</span>
              <span class="study-export-preset-desc">A4 编号试题 + 分页答案解析</span>
            </button>
            <button type="button" class="study-export-preset-card${!isExamPreset ? " active" : ""}" data-print-preset="study-sheet" aria-pressed="${!isExamPreset ? "true" : "false"}">
              <span class="study-export-preset-title">精简讲义</span>
              <span class="study-export-preset-desc">行内解析与个人笔记，适合平板批注</span>
            </button>
          </div>
        </div>

        <div class="study-export-group">
          <div class="study-export-label">打印选项</div>
          <div class="study-export-toggle-list">
            ${isExamPreset ? `
              <label class="study-export-toggle-row">
                <span>附带答题卡网格</span>
                <input type="checkbox" data-print-toggle="includeAnswerGrid"${ds.includeAnswerGrid ? " checked" : ""} />
              </label>
              <label class="study-export-toggle-row">
                <span>独立分页答案与解析</span>
                <input type="checkbox" data-print-toggle="includeAnswerKey"${ds.includeAnswerKey ? " checked" : ""} />
              </label>
            ` : `
              <label class="study-export-toggle-row">
                <span>显示行内答案与解析</span>
                <input type="checkbox" data-print-toggle="includeExplanations"${ds.includeExplanations ? " checked" : ""} />
              </label>
              <label class="study-export-toggle-row">
                <span>包含个人笔记</span>
                <input type="checkbox" data-print-toggle="includeNotes"${ds.includeNotes ? " checked" : ""} />
              </label>
            `}
            ${course.bilingual ? `
              <label class="study-export-toggle-row">
                <span>保留中英双语</span>
                <input type="checkbox" data-print-toggle="includeBilingual"${ds.includeBilingual ? " checked" : ""} />
              </label>
            ` : ""}
            <label class="study-export-toggle-row">
              <span>双栏紧凑排版</span>
              <input type="checkbox" data-print-toggle="twoColumn"${ds.twoColumn ? " checked" : ""} />
            </label>
          </div>
          <p class="study-export-hint">打印时自动隐藏侧栏并切换白底深字 A4 排版，支持离线 file:// 直接保存 PDF</p>
        </div>
    ` : `
        <div class="study-export-group">
          <div class="study-export-label">科学格式（上下标、表格与 &lt; &gt; 符号）</div>
          <div class="study-export-segmented" role="group" aria-label="选择科学上下标格式">
            <button type="button" class="study-export-seg-btn${!isUnicode ? " active" : ""}" data-scientific-mode="html" aria-pressed="${!isUnicode ? "true" : "false"}">保留 HTML &lt;sub&gt;/&lt;sup&gt;</button>
            <button type="button" class="study-export-seg-btn${isUnicode ? " active" : ""}" data-scientific-mode="unicode" aria-pressed="${isUnicode ? "true" : "false"}">转为 Unicode（H₂O）</button>
          </div>
          <p class="study-export-hint">${escapeHtml(helperHint)}</p>
        </div>
    `;

    const html = `
      <div class="study-export-header">
        <h2 id="studyExportTitle" class="study-export-title">导出学习资料</h2>
        <button id="btnCloseStudyExport" class="icon-btn" type="button" aria-label="关闭导出抽屉">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
        </button>
      </div>
      <div class="study-export-body">
        <div class="study-export-summary-card">
          <div class="study-export-scope-head">
            <div class="study-export-scope-title">导出范围：${escapeHtml(source.scopeLabel)}</div>
            <div class="study-export-scope-pills" role="group" aria-label="切换导出范围">
              ${showCurrentPill ? `<button type="button" class="study-export-pill${source.scope === "current" ? " active" : ""}" data-export-scope="current" aria-pressed="${source.scope === "current" ? "true" : "false"}">当前列表</button>` : ""}
              <button type="button" class="study-export-pill${source.scope === "notes" ? " active" : ""}" data-export-scope="notes" aria-pressed="${source.scope === "notes" ? "true" : "false"}">我的笔记</button>
              <button type="button" class="study-export-pill${source.scope === "wrong" ? " active" : ""}" data-export-scope="wrong" aria-pressed="${source.scope === "wrong" ? "true" : "false"}">错题本</button>
              <button type="button" class="study-export-pill${source.scope === "bookmark" ? " active" : ""}" data-export-scope="bookmark" aria-pressed="${source.scope === "bookmark" ? "true" : "false"}">收藏夹</button>
              ${hasSharedSet ? `<button type="button" class="study-export-pill${source.scope === "sharedSet" ? " active" : ""}" data-export-scope="sharedSet" aria-pressed="${source.scope === "sharedSet" ? "true" : "false"}">分享题单</button>` : ""}
            </div>
            ${tagSelectHtml}
          </div>
          <div class="study-export-custom-bar">
            <div id="studyExportCounts" class="study-export-counts">共 <strong>${activeCount}</strong> 题可导出 · ${escapeHtml(skippedLabel)}</div>
            ${isCustomExam ? `<button id="btnResamplePrintExam" class="study-export-resample-btn" type="button">重新抽题</button>` : ""}
          </div>
        </div>

        <div class="study-export-group">
          <div class="study-export-label">导出格式</div>
          <div class="study-export-segmented is-three-col" role="group" aria-label="选择导出格式">
            <button type="button" class="study-export-seg-btn${isMd ? " active" : ""}" data-export-format="md" aria-pressed="${isMd ? "true" : "false"}">Markdown 讲义</button>
            <button type="button" class="study-export-seg-btn${isAnki ? " active" : ""}" data-export-format="anki" aria-pressed="${isAnki ? "true" : "false"}">Anki TSV 卡片</button>
            <button type="button" class="study-export-seg-btn${isPdf ? " active" : ""}" data-export-format="pdf" aria-pressed="${isPdf ? "true" : "false"}">打印 / 导出 PDF</button>
          </div>
        </div>

        ${printControlsHtml}

        <div class="study-export-group">
          <div class="study-export-label">${isPdf ? "A4 排版预览" : "卡片预览"}${activeCount > 1 ? `（第 1 / ${activeCount} 题）` : ""}</div>
          <div id="studyExportPreview" class="study-export-preview-card${isPdf ? " is-print-preview" : ""}">
            ${previewBodyHtml}
          </div>
          ${rawInspectorHtml}
        </div>
      </div>
      <div class="study-export-footer">
        <button id="btnDownloadStudyExport" class="btn-primary study-export-download-btn" type="button"${activeCount === 0 || ds.loading ? " disabled" : ""}>
          ${escapeHtml(downloadLabel)}
        </button>
      </div>
    `;

    const restore = typeof window.FocusManager?.captureFocus === "function"
      ? window.FocusManager.captureFocus(drawer)
      : null;
    drawer.innerHTML = html;
    if (restore) restore();
  }

  function executeStudyExportDownload() {
    const ds = state.exportDrawer;
    const source = getExportScopeSource(ds.scope);
    if (!source.active.length) {
      showToast("当前范围暂无可导出的题目。");
      return;
    }
    if (ds.format === "pdf") {
      if (!window.PrintSheet) {
        showToast("打印模块未加载，请刷新页面重试。");
        return;
      }
      const printOpts = getPrintSheetOptions(source.scopeLabel);
      const html = (ds.printPreset || "exam-paper") === "study-sheet"
        ? window.PrintSheet.buildStudyHandoutHtml(source.active, getRec, printOpts)
        : window.PrintSheet.buildExamPaperHtml(source.active, printOpts);
      printHtmlDocument(html, $("btnDownloadStudyExport"));
      return;
    }
    if (!window.StudyExport) return;
    const stamp = new Date().toISOString().slice(0, 10);
    const opts = { ...getStudyExportOptions(source.scopeLabel, source.fileTag), stamp };
    if (ds.format === "anki") {
      const content = window.StudyExport.buildAnkiTsvDocument(source.active, getRec, opts);
      downloadTextFile(content, `${courseId}-${source.fileTag}-anki-${stamp}.tsv`, "text/tab-separated-values;charset=utf-8");
      showToast(`已导出 ${source.active.length} 道题目的 Anki TSV 文件。`);
    } else {
      const content = window.StudyExport.buildMarkdownDocument(source.active, getRec, opts);
      downloadTextFile(content, `${courseId}-${source.fileTag}-${stamp}.md`, "text/markdown;charset=utf-8");
      showToast(`已导出 ${source.active.length} 道题目的 Markdown 复习讲义。`);
    }
  }

  function closeStudyExportDrawer({ restoreFocus = true } = {}) {
    const drawer = $("studyExportDrawer");
    const backdrop = $("studyExportBackdrop");
    if (!drawer || !state.exportDrawer.open) return;
    state.exportDrawer.open = false;
    state.exportDrawer.customQuestions = null;
    state.exportDrawer.customScopeLabel = "";
    drawer.classList.add("hidden");
    if (backdrop) backdrop.classList.add("hidden");
    syncStudyExportTrigger();
    window.FocusManager?.setOverlayDrawerState(drawer, false, { restoreFocus });
  }

  function openStudyExportDrawer(options = {}) {
    const drawer = $("studyExportDrawer");
    const backdrop = $("studyExportBackdrop");
    if (!drawer) return;
    if (state.tagManager && state.tagManager.open) {
      closeTagManagerDrawer({ restoreFocus: false });
    }
    const defaultScope = getDefaultExportScope();
    const nextScope = isValidExportScope(options.scope)
      ? options.scope
      : defaultScope;
    if (nextScope !== "custom") {
      state.exportDrawer.customQuestions = null;
      state.exportDrawer.customScopeLabel = "";
    }
    state.exportDrawer.scope = nextScope;
    if (options.format === "md" || options.format === "anki" || options.format === "pdf") {
      state.exportDrawer.format = options.format;
    }
    state.exportDrawer.open = true;

    const usesCurrent = nextScope === "current"
      || nextScope === "custom"
      || (state.view === "quiz" && (
        (nextScope === "sharedSet" && Boolean(state.sharedSet && state.sharedSet.active))
        || (nextScope.startsWith("tag:") && state.tagFilter === nextScope.slice(4))
        || (state.mode === nextScope)
      ));
    const needsFullLoad = loader && !loader.isAllLoaded() && !usesCurrent;
    state.exportDrawer.loading = Boolean(needsFullLoad);

    drawer.classList.remove("hidden");
    if (backdrop) backdrop.classList.remove("hidden");
    renderStudyExportDrawer();
    syncStudyExportTrigger();

    const trigger = options.trigger instanceof HTMLElement ? options.trigger : $("btnOpenStudyExport");
    window.FocusManager?.setOverlayDrawerState(drawer, true, {
      trigger,
      backdrop,
      initialFocus: "#btnCloseStudyExport",
      onClose: () => closeStudyExportDrawer({ restoreFocus: true }),
      label: "导出学习资料",
    });

    if (needsFullLoad) {
      loader.ensureAll().then(() => {
        state.exportDrawer.loading = false;
        if (state.exportDrawer.open) renderStudyExportDrawer();
      }, reportExportLoadFailure);
    }
  }

  // Event Binding
  function bindEvents() {
    const hasSharedSettings = Boolean(
      window.MedicalQuizTheme && typeof window.MedicalQuizTheme.onPrefsChange === "function"
    );
    if (!hasSharedSettings) {
      const autoNextBtn = $("btnAutoNext");
      if (autoNextBtn) {
        autoNextBtn.addEventListener("click", () => {
          const next = !memory.prefs.autoNext;
          memory.prefs.autoNext = next;
          touchPrefs("global");
          if (!next) cancelAutoNext();
          syncAutoNextUI();
          saveMemory(false, { sync: "scheduled" });
          showToast(next ? `已开启：答对/已掌握 ${formatAutoNextDelaySec(getAutoNextDelayMs())} 后自动下一题` : "已关闭自动下一题");
        });
      }
      const autoNextDelaySlider = $("autoNextDelayRange");
      if (autoNextDelaySlider) {
        const readSliderMs = () => normalizeAutoNextDelayMs(Math.round(parseFloat(autoNextDelaySlider.value) * 1000));
        autoNextDelaySlider.addEventListener("input", () => {
          memory.prefs.autoNextDelayMs = readSliderMs();
          syncAutoNextUI();
          syncExamAnswerModeUI();
        });
        autoNextDelaySlider.addEventListener("change", () => {
          memory.prefs.autoNextDelayMs = readSliderMs();
          touchPrefs("global");
          syncAutoNextUI();
          syncExamAnswerModeUI();
          saveMemory(false, { sync: "scheduled" });
          showToast(`自动跳题时间：${formatAutoNextDelaySec(memory.prefs.autoNextDelayMs)}`);
        });
      }
      const shuffleQuestionsBtn = $("btnShuffleQuestions");
      if (shuffleQuestionsBtn) {
        shuffleQuestionsBtn.addEventListener("click", () => {
          const next = !memory.prefs.shuffleQuestions;
          memory.prefs.shuffleQuestions = next;
          touchPrefs("global");
          if (next) rotateShuffleSeed();
          syncShuffleUI();
          saveMemory(false, { sync: "scheduled" });
          if (state.mode === "study") {
            showToast(next ? "已开启题目乱序（背题模式保持教材顺序）" : "已关闭题目乱序");
          } else {
            showToast(next ? "已开启题目乱序（B1 共用题干组保持连续）" : "已恢复教材顺序");
            if (state.view === "quiz") rebuildListAndRender(true);
          }
        });
      }
      const shuffleOptionsBtn = $("btnShuffleOptions");
      if (shuffleOptionsBtn) {
        shuffleOptionsBtn.addEventListener("click", () => {
          const next = !memory.prefs.shuffleOptions;
          memory.prefs.shuffleOptions = next;
          touchPrefs("global");
          syncShuffleUI();
          saveMemory(false, { sync: "scheduled" });
          showToast(next ? "已开启选项乱序（判断题与位置依赖题自动保持原序）" : "已恢复选项默认顺序");
          if (state.view === "quiz") renderQuizView(false);
        });
      }
      const keyboardShortcutsBtn = $("btnKeyboardShortcuts");
      if (keyboardShortcutsBtn) {
        keyboardShortcutsBtn.addEventListener("click", () => {
          const next = !isKeyboardShortcutsEnabled();
          memory.prefs.keyboardShortcuts = next;
          touchPrefs("global");
          syncKeyboardShortcutsUI();
          saveMemory(true, { sync: "scheduled" });
          showToast(next ? "已开启单字符快捷键" : "已关闭单字符快捷键（方向键、空格与 Esc 仍可用）");
        });
      }
    }
    const reshuffleBtn = $("btnReshuffle");
    if (reshuffleBtn) {
      reshuffleBtn.addEventListener("click", () => {
        cancelAutoNext();
        rotateShuffleSeed();
        if (state.view === "quiz") {
          if (memory.prefs.shuffleQuestions && state.mode !== "study") {
            rebuildListAndRender(true);
          } else {
            renderQuizView(false);
          }
        }
        showToast("已重新洗牌");
      });
    }
    $("btnToggleNav").addEventListener("click", toggleLeftNav);
    $("btnToggleSheet").addEventListener("click", toggleRightSheet);
    $("navProgress").addEventListener("click", toggleRightSheet);
    $("drawerBackdrop").addEventListener("click", closeMobileDrawers);

    // Delegated listeners for chapter tree and answer sheet grid (zero re-binding per render)
    $("chapterTree").addEventListener("click", e => {
      const partBtn = e.target.closest("[data-part-toggle]");
      if (partBtn) {
        const part = partBtn.dataset.partToggle;
        const open = !openChapterParts.has(part);
        if (open) openChapterParts.add(part);
        else openChapterParts.delete(part);
        partBtn.closest(".part-group").classList.toggle("collapsed", !open);
        partBtn.setAttribute("aria-expanded", String(open));
        return;
      }
      const chBtn = e.target.closest("[data-chapter]");
      if (chBtn) selectChapter(Number(chBtn.dataset.chapter));
    });

    $("questionGrid").addEventListener("click", e => {
      const cell = e.target.closest("[data-goto]");
      if (!cell) return;
      cancelAutoNext();
      state.b1PeekQuestion = null;
      state.index = parseInt(cell.dataset.goto, 10);
      state.revealed = false;
      state.noteOpen = null;
      if (state.view === "quiz") {
        renderQuizView();
        renderRightSheet(state.list, { onlyCurrent: true });
        closeMobileDrawers();
      } else {
        if (state.view === "examResult") state.view = "quiz";
        closeMobileDrawers();
        render();
      }
      $("mainStage").scrollTop = 0;
    });

    $("questionGrid").addEventListener("scroll", scheduleSheetWindowSync, { passive: true });

    $("btnGoHome").addEventListener("click", e => {
      guardExamLeave(() => {
        cancelAutoNext();
        closeMobileDrawers();
        deepLinkToken++;
        state.view = "home";
        render();
        $("mainStage").scrollTop = 0;
      }, e.currentTarget);
    });

    $("btnDeepLinkHome")?.addEventListener("click", () => {
      deepLinkToken++;
      clearQueryParams(["q", "ch"]);
      closeMobileDrawers();
      state.view = "home";
      render();
      $("mainStage").scrollTop = 0;
    });

    document.querySelectorAll(".portal-back").forEach(link => {
      link.addEventListener("click", e => {
        if (!state.exam.active) return;
        e.preventDefault();
        const href = link.getAttribute("href");
        guardExamLeave(() => {
          if (href) window.location.href = href;
        }, link);
      });
    });

    const examLeaveModal = $("examLeaveModal");
    if (examLeaveModal) {
      examLeaveModal.addEventListener("close", () => {
        pendingExamLeaveAction = null;
      });
      $("btnCloseExamLeaveModal")?.addEventListener("click", () => {
        pendingExamLeaveAction = null;
        closeExamLeaveModal();
      });
      $("btnExamLeaveContinue")?.addEventListener("click", () => {
        pendingExamLeaveAction = null;
        closeExamLeaveModal();
      });
      $("btnExamLeaveSubmit")?.addEventListener("click", () => {
        pendingExamLeaveAction = null;
        closeExamLeaveModal();
        closeMobileDrawers({ restoreFocus: false });
        submitExam();
      });
      $("btnExamLeaveAbandon")?.addEventListener("click", () => {
        const action = pendingExamLeaveAction;
        pendingExamLeaveAction = null;
        closeExamLeaveModal();
        abandonActiveExam();
        if (typeof action === "function") action();
      });
    }

    window.addEventListener("beforeunload", e => {
      if (!state.exam.active) return;
      e.preventDefault();
      e.returnValue = "";
    });

    $("btnReviewQueue").addEventListener("click", () => switchMode("review", 0));

    if (!hasSharedSettings) {
      const setFontSize = next => {
        const valid = next === "lg" || next === "xl" ? next : "md";
        if (memory.prefs.fontSize === valid) return;
        memory.prefs.fontSize = valid;
        touchPrefs("global");
        applyPrefs();
        saveMemory(false, { sync: "scheduled" });
        showToast(valid === "md" ? "字号：标准" : valid === "lg" ? "字号：大号" : "字号：特大");
      };

      const fontSizeGroup = $("fontSizeGroup");
      if (fontSizeGroup) {
        const fontButtons = Array.from(fontSizeGroup.querySelectorAll("[data-font-size]"));
        fontButtons.forEach((btn, idx) => {
          btn.addEventListener("click", () => setFontSize(btn.dataset.fontSize));
          btn.addEventListener("keydown", e => {
            if (e.key === "ArrowRight" || e.key === "ArrowDown") {
              e.preventDefault();
              const target = fontButtons[(idx + 1) % fontButtons.length];
              target.focus();
              setFontSize(target.dataset.fontSize);
            } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
              e.preventDefault();
              const target = fontButtons[(idx - 1 + fontButtons.length) % fontButtons.length];
              target.focus();
              setFontSize(target.dataset.fontSize);
            }
          });
        });
      }

      $("btnFontSize")?.addEventListener("click", () => {
        const order = ["md", "lg", "xl"];
        const next = order[(order.indexOf(memory.prefs.fontSize || "md") + 1) % order.length];
        setFontSize(next);
      });
    }

    if (window.MedicalQuizTheme) {
      window.MedicalQuizTheme.onChange((nextTheme, detail) => {
        if (detail && (detail.source === "prefs" || detail.source === "system")) return;
        const nextPref = (detail && detail.preference) || nextTheme;
        if (memory.prefs.theme !== nextPref) {
          memory.prefs.theme = nextPref;
          if (!detail || detail.source !== "storage") {
            touchPrefs("global");
            saveMemory(false, { sync: "scheduled" });
          }
        }
      });

      if (typeof window.MedicalQuizTheme.onPrefsChange === "function") {
        window.MedicalQuizTheme.onPrefsChange((prefs, detail) => {
          if (detail && detail.source === "prefs") return;
          const changed = new Set(Array.isArray(detail && detail.changedKeys) ? detail.changedKeys : []);
          const isCommit = !detail || detail.commit !== false;
          const isStorage = Boolean(detail && detail.source === "storage");

          memory.prefs.autoNext = !!prefs.autoNext;
          memory.prefs.autoNextDelayMs = normalizeAutoNextDelayMs(prefs.autoNextDelayMs);
          memory.prefs.shuffleQuestions = !!prefs.shuffleQuestions;
          memory.prefs.shuffleOptions = !!prefs.shuffleOptions;
          memory.prefs.examAnswerMode = prefs.examAnswerMode === "perQuestion" ? "perQuestion" : "afterSubmit";
          memory.prefs.examAutoNextOnCorrect = !!prefs.examAutoNextOnCorrect;
          if (changed.has("examAutoNextOnCorrect") && !memory.prefs.examAutoNextOnCorrect) cancelAutoNext();
          if (changed.has("examAnswerMode") || changed.has("examAutoNextOnCorrect") || changed.has("autoNextDelayMs")) syncExamAnswerModeUI();
          memory.prefs.keyboardShortcuts = prefs.keyboardShortcuts !== false;
          memory.prefs.fontSize = prefs.fontSize === "lg" || prefs.fontSize === "xl" ? prefs.fontSize : "md";

          if (changed.has("autoNext")) {
            if (!memory.prefs.autoNext) cancelAutoNext();
            syncAutoNextUI();
            if (!isStorage) {
              showToast(memory.prefs.autoNext
                ? `已开启：答对/已掌握 ${formatAutoNextDelaySec(getAutoNextDelayMs())} 后自动下一题`
                : "已关闭自动下一题");
            }
          } else if (changed.has("autoNextDelayMs") || (isCommit && !changed.size)) {
            syncAutoNextUI();
            if (isCommit && !isStorage) {
              showToast(`自动跳题时间：${formatAutoNextDelaySec(getAutoNextDelayMs())}`);
            }
          }

          if (changed.has("shuffleQuestions")) {
            if (memory.prefs.shuffleQuestions) rotateShuffleSeed();
            syncShuffleUI();
            if (!isStorage) {
              if (state.mode === "study") {
                showToast(memory.prefs.shuffleQuestions ? "已开启题目乱序（背题模式保持教材顺序）" : "已关闭题目乱序");
              } else {
                showToast(memory.prefs.shuffleQuestions ? "已开启题目乱序（B1 共用题干组保持连续）" : "已恢复教材顺序");
              }
            }
            if (state.mode !== "study" && state.view === "quiz") {
              rebuildListAndRender(true);
            }
          }

          if (changed.has("shuffleOptions")) {
            syncShuffleUI();
            if (!isStorage) {
              showToast(memory.prefs.shuffleOptions ? "已开启选项乱序（判断题与位置依赖题自动保持原序）" : "已恢复选项默认顺序");
            }
            if (state.view === "quiz") {
              renderQuizView(false);
            }
          }

          if (changed.has("keyboardShortcuts")) {
            syncKeyboardShortcutsUI();
            if (!isStorage) {
              showToast(memory.prefs.keyboardShortcuts
                ? "已开启单字符快捷键"
                : "已关闭单字符快捷键（方向键、空格与 Esc 仍可用）");
            }
          }

          if (changed.has("fontSize")) {
            document.documentElement.setAttribute("data-font", memory.prefs.fontSize);
            syncFontSizeUI();
            if (!isStorage) {
              const sz = memory.prefs.fontSize;
              showToast(sz === "md" ? "字号：标准" : sz === "lg" ? "字号：大号" : "字号：特大");
            }
          }

          if (isCommit && !isStorage) {
            const nextTs = (detail && Number(detail.updatedAt)) || Date.now();
            memory.globalPrefsUpdatedAt = Math.max(Number(memory.globalPrefsUpdatedAt) || 0, nextTs);
            memory.prefsUpdatedAt = Math.max(Number(memory.prefsUpdatedAt) || 0, memory.globalPrefsUpdatedAt);
            saveMemory(changed.has("keyboardShortcuts"), { sync: "scheduled" });
          }
        });
      }
    }

    $("btnCloudSync")?.addEventListener("click", e => openDataModal(e.currentTarget));
    $("btnCloseDataModal").addEventListener("click", closeDataModal);
    $("dataModal").addEventListener("close", clearPendingImport);

    // Cloud sync controls
    $("btnSyncNow").addEventListener("click", async () => {
      if (!CLOUD_SUPPORTED || !syncCfg.key) return;
      await syncCloud({ silent: false });
    });

    $("btnCloseLightbox").addEventListener("click", closeLightbox);
    $("lightbox").addEventListener("click", closeLightbox);
    $("lightbox").addEventListener("close", () => $("lightboxImg").removeAttribute("src"));

    window.addEventListener("resize", () => {
      const ws = document.querySelector(".workspace");
      if (!ws) return;
      if (window.innerWidth > 820 && ws.classList.contains("left-open")) {
        ws.classList.remove("left-open");
        window.FocusManager.setOverlayDrawerState($("leftSidebar"), false, { restoreFocus: false });
      }
      if (window.innerWidth > 1120 && ws.classList.contains("right-open")) {
        ws.classList.remove("right-open");
        window.FocusManager.setOverlayDrawerState($("rightSidebar"), false, { restoreFocus: false });
      }
      if (!ws.classList.contains("left-open") && !ws.classList.contains("right-open") && !(aiTutor && aiTutor.isOpen() && window.innerWidth <= 1120)) {
        $("drawerBackdrop").classList.add("hidden");
      }
      if (window.innerWidth > 820) {
        ws.classList.toggle("left-collapsed", !!memory.prefs.leftCollapsed);
        ws.classList.toggle("right-collapsed", !!memory.prefs.rightCollapsed);
      }
      syncSidebarInertState();
      if (renderedSheetVirtualized && isRightSheetVisible()) {
        scheduleSheetWindowSync();
      }
    });

    // Search
    if (window.FocusManager && typeof window.FocusManager.initHeaderOverflowMenus === "function") {
      window.FocusManager.initHeaderOverflowMenus();
    }
    let searchTimer = null;
    const topbarEl = document.querySelector(".topbar");
    const searchToggleBtn = $("btnToggleSearch");
    function syncSearchIndicator() {
      if (!searchToggleBtn) return;
      searchToggleBtn.classList.toggle("has-query", Boolean($("globalSearch").value.trim()));
    }
    function setSearchOpen(open, { focus = false } = {}) {
      if (!topbarEl) return;
      topbarEl.classList.toggle("search-open", open);
      if (searchToggleBtn) searchToggleBtn.setAttribute("aria-expanded", open ? "true" : "false");
      if (open && focus) {
        const input = $("globalSearch");
        input.focus();
        if (input.value) input.select();
      }
    }
    if (searchToggleBtn) {
      searchToggleBtn.addEventListener("click", () => {
        const nextOpen = !topbarEl.classList.contains("search-open");
        setSearchOpen(nextOpen, { focus: nextOpen });
      });
    }
    document.addEventListener("click", e => {
      if (!topbarEl || !topbarEl.classList.contains("search-open")) return;
      if (topbarEl.contains(e.target)) return;
      if (!$("globalSearch").value.trim()) setSearchOpen(false);
    });
    const SEARCH_ANNOUNCE_KEY = "globalSearch";
    const SEARCH_ANNOUNCE_DELAY_MS = 300;
    function announceSearchStatus(msg, { immediate = false } = {}) {
      if (typeof window === "undefined" || !window.LiveAnnouncer) return;
      if (!msg) {
        window.LiveAnnouncer.cancelDebounced?.(SEARCH_ANNOUNCE_KEY);
        return;
      }
      if (immediate) {
        window.LiveAnnouncer.cancelDebounced?.(SEARCH_ANNOUNCE_KEY);
        window.LiveAnnouncer.announce?.(msg, "polite");
        return;
      }
      if (typeof window.LiveAnnouncer.announceDebounced === "function") {
        window.LiveAnnouncer.announceDebounced(SEARCH_ANNOUNCE_KEY, msg, SEARCH_ANNOUNCE_DELAY_MS);
      } else {
        window.LiveAnnouncer.announce?.(msg, "polite");
      }
    }
    function buildSearchResultMessage(trimmedQuery, count) {
      if (state.mode === "notes") {
        return count > 0
          ? `找到 ${count} 道匹配的笔记题目`
          : `未找到与“${trimmedQuery}”匹配的笔记题目`;
      }
      return count > 0
        ? `找到 ${count} 道匹配题目`
        : `未找到与“${trimmedQuery}”匹配的题目`;
    }
    function buildSearchClearedMessage() {
      if (state.view === "home") return "已清空搜索，已返回学习总览";
      if (state.view === "materials") return "已清空搜索，已返回资料下载";
      if (state.view === "examSetup") return "已清空搜索，已返回模拟自测设置";
      if (state.view === "examResult") return "已清空搜索，已返回自测成绩单";
      const count = state.list.length;
      const contextLabel = getStageTitle();
      return count > 0
        ? `已清空搜索，当前显示${contextLabel}，共 ${count} 题`
        : `已清空搜索，当前${contextLabel}暂无题目`;
    }
    function restorePreSearchContext({ closeSearch = false, focusSearch = false } = {}) {
      clearTimeout(searchTimer);
      announceSearchStatus("");
      const hadSearchQuery = Boolean(state.searchQuery.trim());
      $("globalSearch").value = "";
      $("btnClearSearch").classList.add("hidden");
      syncSearchIndicator();
      state.searchQuery = "";
      if (closeSearch) setSearchOpen(false);

      if (preSearchContext) {
        const snap = preSearchContext;
        preSearchContext = null;
        state.mode = snap.mode;
        state.chapter = snap.chapter;
        state.typeFilter = snap.typeFilter;
        state.statusFilter = snap.statusFilter;
        state.excludedFilter = snap.excludedFilter;
        state.view = snap.view;
        if (snap.view === "quiz") {
          renderQuizView._suppressEmptyAnnouncement = hadSearchQuery;
          try {
            rebuildListAndRender(true, snap.questionId);
          } finally {
            renderQuizView._suppressEmptyAnnouncement = false;
          }
        } else {
          render();
        }
      } else if (hadSearchQuery) {
        renderQuizView._suppressEmptyAnnouncement = true;
        try {
          rebuildListAndRender(true);
        } finally {
          renderQuizView._suppressEmptyAnnouncement = false;
        }
      } else {
        syncResumeHintUI();
      }
      if (hadSearchQuery) {
        announceSearchStatus(buildSearchClearedMessage(), { immediate: true });
      }
      if (focusSearch) $("globalSearch").focus();
    }

    function applySearchQuery(v) {
      const trimmed = String(v == null ? "" : v).trim();
      if (!trimmed) {
        restorePreSearchContext();
        return;
      }
      if (!preSearchContext) {
        capturePreSearchContext();
      }
      state.searchQuery = v;
      state.view = "quiz";
      if (state.mode !== "excluded" && state.mode !== "notes") state.mode = "practice";
      state.chapter = 0;
      state.typeFilter = "all";
      state.statusFilter = "all";
      renderQuizView._suppressEmptyAnnouncement = true;
      try {
        rebuildListAndRender(true);
      } finally {
        renderQuizView._suppressEmptyAnnouncement = false;
      }
      announceSearchStatus(buildSearchResultMessage(trimmed, state.list.length));
    }

    $("globalSearch").addEventListener("input", e => {
      const v = e.target.value;
      if (state.exam.active && v.trim()) {
        clearTimeout(searchTimer);
        $("globalSearch").value = "";
        $("btnClearSearch").classList.add("hidden");
        syncSearchIndicator();
        if ($("examLeaveModal")?.open) return;
        guardExamLeave(() => {
          $("globalSearch").value = v;
          $("btnClearSearch").classList.toggle("hidden", !v);
          syncSearchIndicator();
          if (loader && !loader.isAllLoaded()) {
            showToast("正在载入完整题库以进行全书搜索…");
            loader.ensureAll().then(() => {
              if ($("globalSearch").value === v) applySearchQuery(v);
            }, reportQuestionLoadFailure);
            return;
          }
          applySearchQuery(v);
        }, $("globalSearch"));
        return;
      }
      $("btnClearSearch").classList.toggle("hidden", !v);
      syncSearchIndicator();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        if (v.trim() && loader && !loader.isAllLoaded()) {
          showToast("正在载入完整题库以进行全书搜索…");
          loader.ensureAll().then(() => {
            if ($("globalSearch").value === v) applySearchQuery(v);
          }, reportQuestionLoadFailure);
          return;
        }
        applySearchQuery(v);
      }, 180);
    });
    $("btnClearSearch").addEventListener("click", () => {
      restorePreSearchContext({ focusSearch: true });
    });
    $("btnResumeHint")?.addEventListener("click", () => {
      restorePreSearchContext({ closeSearch: true });
    });

    // Modes
    document.querySelectorAll(".mode-btn").forEach(btn => {
      if (!btn.dataset.mode) return;
      btn.addEventListener("click", () => switchMode(btn.dataset.mode));
    });

    $("btnAllChapters").addEventListener("click", () => selectChapter(0));
    $("chapterSelect").addEventListener("change", e => selectChapter(Number(e.target.value)));

    function selectType(type) {
      state.typeFilter = type;
      rebuildListAndRender(true);
    }
    document.querySelectorAll("#typeFilters .chip").forEach(btn => {
      btn.addEventListener("click", () => selectType(btn.dataset.type));
    });
    $("typeSelect").addEventListener("change", e => selectType(e.target.value));
    $("statusSelect").addEventListener("change", e => {
      state.statusFilter = e.target.value;
      rebuildListAndRender(true);
    });
    $("tagFilterSelect")?.addEventListener("change", e => {
      const nextTag = e.target.value || "";
      const applyTagFilter = () => {
        if (nextTag) {
          if (state.chapter > 0 && !state.sharedSet?.active) {
            if (preTagChapter === null) preTagChapter = state.chapter;
            state.chapter = 0;
          }
        } else if (preTagChapter !== null) {
          if (!state.sharedSet?.active && state.chapter === 0) {
            state.chapter = preTagChapter;
          }
          preTagChapter = null;
        }
        state.tagFilter = nextTag;
        rebuildListAndRender(true);
      };
      if (nextTag && loader && !loader.isAllLoaded()) {
        showToast("正在载入完整题库以按标签筛选…");
        loader.ensureAll().then(applyTagFilter, reportQuestionLoadFailure);
        return;
      }
      applyTagFilter();
    });
    $("stageExamDateInput")?.addEventListener("change", e => updateSrsExamDate(e.target.value));
    $("btnClearStageExamDate")?.addEventListener("click", () => updateSrsExamDate(""));
    $("reviewSortSelect")?.addEventListener("change", e => updateReviewSort(e.target.value));
    $("reviewCapSelect")?.addEventListener("change", e => updateDailyReviewCap(e.target.value));
    $("srsPresetSelect")?.addEventListener("change", e => updateSrsPreset(e.target.value));
    $("btnPostponeBacklog")?.addEventListener("click", () => postponeReviewBacklog());
    $("btnShareSet")?.addEventListener("click", () => {
      handleShareCurrentSet();
    });
    $("btnManageTags")?.addEventListener("click", e => {
      openTagManagerDrawer({ trigger: e.currentTarget });
    });
    $("btnBulkTagSet")?.addEventListener("click", e => {
      openBulkTagModal(e.currentTarget);
    });
    $("btnCloseBulkTagModal")?.addEventListener("click", closeBulkTagModal);
    $("btnCancelBulkTag")?.addEventListener("click", closeBulkTagModal);
    $("bulkTagChips")?.addEventListener("click", e => {
      const chip = e.target.closest?.("[data-bulk-chip]");
      if (!chip) return;
      const inp = $("bulkTagInput");
      if (inp) {
        inp.value = chip.dataset.bulkChip || "";
        inp.focus();
      }
    });
    $("bulkTagForm")?.addEventListener("submit", e => {
      e.preventDefault();
      const inp = $("bulkTagInput");
      const raw = inp ? inp.value : "";
      const res = bulkApplyTagToList(state.list, raw);
      if (res.tag) {
        closeBulkTagModal();
      }
    });
    $("tagManagerDrawer")?.addEventListener("click", e => {
      if (e.target.closest?.("#btnCloseTagManager")) {
        closeTagManagerDrawer({ restoreFocus: true });
        return;
      }
      if (e.target.closest?.("[data-tm-cancel]")) {
        state.tagManager.activeAction = null;
        renderTagManagerDrawer();
        return;
      }
      const delBtn = e.target.closest?.("[data-tm-confirm-delete]");
      if (delBtn) {
        const tag = delBtn.dataset.tmConfirmDelete;
        state.tagManager.activeAction = null;
        deleteUserTag(tag);
        return;
      }
      const opBtn = e.target.closest?.("[data-tm-op]");
      if (opBtn && !opBtn.disabled) {
        const type = opBtn.dataset.tmOp;
        const tag = opBtn.dataset.tmTag;
        const cur = state.tagManager.activeAction;
        if (cur && cur.type === type && cur.tag === tag) {
          state.tagManager.activeAction = null;
        } else {
          state.tagManager.activeAction = { type, tag };
        }
        renderTagManagerDrawer();
      }
    });
    $("tagManagerDrawer")?.addEventListener("submit", e => {
      const form = e.target.closest?.("[data-tm-form]");
      if (!form) return;
      e.preventDefault();
      const kind = form.dataset.tmForm;
      const tag = form.dataset.tmTag;
      if (kind === "rename") {
        const newVal = form.querySelector("[name='newTag']")?.value || "";
        const res = renameUserTag(tag, newVal);
        if (res.ok) {
          state.tagManager.activeAction = null;
          renderTagManagerDrawer();
        }
      } else if (kind === "merge") {
        const targetVal = form.querySelector("[name='targetTag']")?.value || "";
        const res = mergeUserTags(tag, targetVal);
        if (res.ok) {
          state.tagManager.activeAction = null;
          renderTagManagerDrawer();
        }
      }
    });
    $("tagManagerBackdrop")?.addEventListener("click", () => {
      closeTagManagerDrawer({ restoreFocus: true });
    });
    $("btnSharedSetPractice")?.addEventListener("click", startSharedSetPractice);
    $("btnSharedSetExam")?.addEventListener("click", startSharedSetExam);
    $("btnSharedSetSaveTag")?.addEventListener("click", saveSharedSetAsTag);
    $("btnSharedSetDismiss")?.addEventListener("click", dismissSharedSet);
    document.querySelectorAll("#excludedTagFilters .chip").forEach(btn => {
      btn.addEventListener("click", () => {
        state.excludedFilter = btn.dataset.exTag;
        rebuildListAndRender(true);
      });
    });
    $("btnChapterMaterials")?.addEventListener("click", (e) => {
      if (state.chapter <= 0 || state.mode === "exam") return;
      const chObj = CHAPTER_MAP.get(state.chapter);
      if (!chObj || !window.QuizMaterials || typeof window.QuizMaterials.openChapterDrawer !== "function") return;
      window.QuizMaterials.openChapterDrawer({
        courseId,
        chapter: chObj,
        triggerEl: e.currentTarget,
        onOpenAllMaterials: () => openMaterialsView(),
      });
    });
    $("btnMobileFiltersToggle")?.addEventListener("click", () => {
      setMobileFiltersOpen(!state.mobileFiltersOpen);
    });
    $("btnDesktopFilterSummary")?.addEventListener("click", () => {
      expandDesktopToolbarFromSummary();
    });
    const desktopTierControl = $("desktopToolbarControl");
    if (desktopTierControl) {
      desktopTierControl.addEventListener("click", e => {
        const tierBtn = e.target.closest("button[data-desktop-tier]");
        if (!tierBtn) return;
        setDesktopToolbarTier(tierBtn.dataset.desktopTier);
      });
      desktopTierControl.addEventListener("keydown", e => {
        const tierBtn = e.target.closest("button[data-desktop-tier]");
        if (!tierBtn) return;
        const buttons = Array.from(desktopTierControl.querySelectorAll("button[data-desktop-tier]"));
        const idx = buttons.indexOf(tierBtn);
        if (idx < 0 || !buttons.length) return;
        let nextIdx = -1;
        if (e.key === "ArrowRight") nextIdx = (idx + 1) % buttons.length;
        else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + buttons.length) % buttons.length;
        else if (e.key === "Home") nextIdx = 0;
        else if (e.key === "End") nextIdx = buttons.length - 1;
        if (nextIdx >= 0) {
          e.preventDefault();
          buttons[nextIdx].focus();
        }
      });
    }
    $("subtopicFilterBar")?.addEventListener("click", e => {
      if (state.chapter === 0 && isQueueSubtopicMode(state.mode)) {
        const clearQueueBtn = e.target.closest("button[data-queue-subtopic-clear]");
        if (clearQueueBtn) {
          state.queueSubtopicFilter.clear();
          rebuildListAndRender(true);
          return;
        }
        const queueChip = e.target.closest("button[data-queue-subtopic]");
        if (queueChip) {
          const st = queueChip.dataset.queueSubtopic;
          if (!st) return;
          if (state.queueSubtopicFilter.has(st)) state.queueSubtopicFilter.delete(st);
          else state.queueSubtopicFilter.add(st);
          rebuildListAndRender(true);
        }
        return;
      }
      if (!(state.chapter > 0)) return;
      const modeBtn = e.target.closest("button[data-subtopic-mode]");
      if (modeBtn) {
        setChapterSubtopicMode(state.chapter, modeBtn.dataset.subtopicMode);
        return;
      }
      const clearBtn = e.target.closest("button[data-subtopic-clear]");
      if (clearBtn) {
        clearChapterSubtopicFilter(state.chapter);
        return;
      }
      const chipBtn = e.target.closest("button[data-subtopic]");
      if (chipBtn) {
        toggleChapterSubtopic(state.chapter, chipBtn.dataset.subtopic);
      }
    });
    $("btnChOutOfScope").addEventListener("click", () => {
      if (state.chapter > 0) toggleChapterTag(state.chapter, "outOfScope");
    });
    $("btnChPoop").addEventListener("click", () => {
      if (state.chapter > 0) toggleChapterTag(state.chapter, "poop");
    });
    $("btnEmptyReset").addEventListener("click", () => {
      if (state.mode === "exam" && state.exam.submitted) {
        applyExamReviewFilter("all");
        return;
      }
      if (state.mode !== "excluded" && state.chapter > 0 && isChapterExcluded(state.chapter)) {
        switchMode("excluded", state.chapter);
        return;
      }
      const hadSearchQuery = Boolean(state.searchQuery.trim());
      if (hadSearchQuery && preSearchContext) {
        restorePreSearchContext({ closeSearch: true });
        return;
      }
      clearTimeout(searchTimer);
      announceSearchStatus("");
      state.typeFilter = "all";
      state.statusFilter = "all";
      state.tagFilter = "";
      state.searchQuery = "";
      if (state.chapter > 0 && hasActiveSubtopicFilter(getChapterSubtopicFilter(state.chapter))) {
        clearChapterSubtopicFilter(state.chapter, { rerender: false });
      }
      if (state.queueSubtopicFilter instanceof Set && state.queueSubtopicFilter.size > 0) {
        state.queueSubtopicFilter.clear();
      }
      if (state.mode === "wrong" || state.mode === "bookmark" || state.mode === "review" || state.mode === "excluded" || state.mode === "notes") {
        state.chapter = 0;
      } else if (preTagChapter !== null && state.chapter === 0 && !state.sharedSet?.active) {
        state.chapter = preTagChapter;
      }
      preTagChapter = null;
      $("globalSearch").value = "";
      $("btnClearSearch").classList.add("hidden");
      syncSearchIndicator();
      setSearchOpen(false);
      renderQuizView._suppressEmptyAnnouncement = hadSearchQuery;
      try {
        rebuildListAndRender(true);
      } finally {
        renderQuizView._suppressEmptyAnnouncement = false;
      }
      if (hadSearchQuery) {
        announceSearchStatus(buildSearchClearedMessage(), { immediate: true });
      }
    });

    // Question actions
    for (const id of ["btnToggleAi", "btnMobileAi"]) {
      $(id)?.addEventListener("click", () => {
        cancelAutoNext();
        if (aiTutor) {
          aiTutor.toggle();
        } else {
          ensureAiTutorLoaded({ openOnReady: true, silentError: false });
        }
      });
    }
    $("btnTagOutOfScope").addEventListener("click", () => toggleQuestionTag(getActiveQuestion(), "outOfScope"));
    $("btnTagPoop").addEventListener("click", () => toggleQuestionTag(getActiveQuestion(), "poop"));
    $("btnBookmark").addEventListener("click", () => {
      const q = getActiveQuestion();
      if (!q) return;
      const rec = ensureRec(q.id);
      rec.bookmarked = !rec.bookmarked;
      touchRec(rec, q.id);
      invalidateStatsCache(q.chapter);
      saveMemory(false, { sync: "scheduled" });
      updateSidebarCounters();
      renderQuizView();
      showToast(rec.bookmarked ? "已加入收藏夹" : "已取消收藏");
    });
    $("btnCopyLink")?.addEventListener("click", () => {
      copyQuestionPermalink(getActiveQuestion());
    });
    $("btnTagPopover")?.addEventListener("click", e => {
      e.stopPropagation();
      setTagPopoverOpen(!state.tagPopoverOpen, {
        focus: !state.tagPopoverOpen,
        trigger: $("btnTagPopover"),
      });
    });
    $("qCustomTagsList")?.addEventListener("click", e => {
      const rmBtn = e.target.closest?.("button[data-remove-tag]");
      if (rmBtn) {
        e.stopPropagation();
        removeQuestionTag(getActiveQuestion(), rmBtn.dataset.removeTag);
      }
    });
    $("tagInput")?.addEventListener("input", () => {
      renderTagSuggestions();
    });
    $("tagInput")?.addEventListener("keydown", e => {
      if (e.isComposing || e.keyCode === 229) return;
      const wrap = $("tagSuggestions");
      const options = wrap ? Array.from(wrap.querySelectorAll('[role="option"]')) : [];
      if (e.key === "ArrowDown") {
        if (!options.length) return;
        e.preventDefault();
        const nextIdx = state.tagSuggestionIndex < 0
          ? 0
          : (state.tagSuggestionIndex + 1) % options.length;
        setActiveTagSuggestion(nextIdx);
      } else if (e.key === "ArrowUp") {
        if (!options.length) return;
        e.preventDefault();
        const prevIdx = state.tagSuggestionIndex < 0
          ? options.length - 1
          : (state.tagSuggestionIndex - 1 + options.length) % options.length;
        setActiveTagSuggestion(prevIdx);
      } else if (e.key === "Home") {
        if (!options.length) return;
        e.preventDefault();
        setActiveTagSuggestion(0);
      } else if (e.key === "End") {
        if (!options.length) return;
        e.preventDefault();
        setActiveTagSuggestion(options.length - 1);
      } else if (e.key === "Enter") {
        e.preventDefault();
        const inp = $("tagInput");
        const activeOption = state.tagSuggestionIndex >= 0 ? options[state.tagSuggestionIndex] : null;
        const rawTag = activeOption ? activeOption.dataset.suggestTag : (inp ? inp.value : "");
        if (addQuestionTag(getActiveQuestion(), rawTag)) {
          if (inp) inp.value = "";
          renderTagSuggestions();
          if (inp) {
            if (window.FocusManager && typeof window.FocusManager.focusSafely === "function") {
              window.FocusManager.focusSafely(inp);
            } else {
              inp.focus();
            }
          }
        }
      }
    });
    $("btnTagAddConfirm")?.addEventListener("click", () => {
      const inp = $("tagInput");
      if (!inp) return;
      if (addQuestionTag(getActiveQuestion(), inp.value)) {
        inp.value = "";
        renderTagSuggestions();
        inp.focus();
      }
    });
    $("tagSuggestions")?.addEventListener("mouseover", e => {
      const item = e.target.closest?.('button[role="option"]');
      if (!item) return;
      const options = Array.from($("tagSuggestions").querySelectorAll('[role="option"]'));
      const idx = options.indexOf(item);
      if (idx >= 0 && idx !== state.tagSuggestionIndex) {
        setActiveTagSuggestion(idx, { scroll: false });
      }
    });
    $("tagSuggestions")?.addEventListener("focusin", e => {
      const item = e.target.closest?.('button[role="option"]');
      if (!item) return;
      const options = Array.from($("tagSuggestions").querySelectorAll('[role="option"]'));
      const idx = options.indexOf(item);
      if (idx >= 0 && idx !== state.tagSuggestionIndex) {
        setActiveTagSuggestion(idx, { scroll: false });
      }
    });
    $("tagSuggestions")?.addEventListener("click", e => {
      const item = e.target.closest?.("button[data-suggest-tag]");
      if (!item) return;
      e.stopPropagation();
      const inp = $("tagInput");
      if (addQuestionTag(getActiveQuestion(), item.dataset.suggestTag)) {
        if (inp) inp.value = "";
        renderTagSuggestions();
      }
      if (inp) {
        if (window.FocusManager && typeof window.FocusManager.focusSafely === "function") {
          window.FocusManager.focusSafely(inp);
        } else {
          inp.focus();
        }
      }
    });
    document.addEventListener("click", e => {
      if (!state.tagPopoverOpen) return;
      const pop = $("tagPopover");
      const row = $("qCustomTagsRow");
      const trigger = $("btnTagPopover");
      const path = typeof e.composedPath === "function" ? e.composedPath() : [];
      if (pop && (path.includes(pop) || pop.contains(e.target))) return;
      if (row && (path.includes(row) || row.contains(e.target))) return;
      if (trigger && (path.includes(trigger) || trigger.contains(e.target))) return;
      setTagPopoverOpen(false);
    });

    $("btnWrongResolve").addEventListener("click", () => {
      const q = getActiveQuestion();
      if (!q) return;
      const rec = ensureRec(q.id);
      rec.wrongResolved = true;
      touchRec(rec, q.id);
      invalidateStatsCache(q.chapter);
      saveMemory(false, { sync: "scheduled" });
      showToast("已移出错题本");
      if (state.mode === "wrong") rebuildListAndRender(false);
      else render();
    });

    $("btnSubmitMulti").addEventListener("click", () => {
      const q = getActiveQuestion();
      if (!q || q.subType !== "X") return;
      if (isExamInstantCheck()) {
        if (state.exam.answers[q.id]) {
          state.exam.revealedIds.add(q.id);
          renderQuizView();
          if (state.exam.answers[q.id] === q.answer) {
            scheduleAutoNext(q.id, getAutoNextDelayMs());
          }
        }
        return;
      }
      if (state.mode !== "exam" && !state.revealed) {
        handleSelectOption(q, state.multiDrafts[q.id], true);
      }
    });

    function revealSubjective() {
      const q = getActiveQuestion();
      if (!q || q.type === "mcq") return;
      if (isExamInstantCheck()) {
        state.exam.revealedIds.add(q.id);
        renderQuizView();
        $("answerPanel").focus({ preventScroll: true });
        return;
      }
      if ($("subjectiveArea").classList.contains("hidden")) return;
      state.revealed = true;
      renderQuizView();
      $("answerPanel").focus({ preventScroll: true });
      const panel = $("answerPanel").getBoundingClientRect();
      if (panel.top + 100 > $("navFooter").getBoundingClientRect().top) {
        $("answerPanel").scrollIntoView({ block: "start" });
      }
    }
    $("qStem").addEventListener("click", () => {
      if (window.getSelection && window.getSelection().toString().trim()) return;
      revealSubjective();
    });
    $("qStem").addEventListener("keydown", e => {
      if (e.currentTarget.getAttribute("role") !== "button") return;
      if (e.key === "Enter" || e.key === " " || e.key === "Spacebar") {
        e.preventDefault();
        e.stopPropagation();
        revealSubjective();
      }
    });
    $("btnRevealAnswer").addEventListener("click", revealSubjective);
    const examSubjectiveHint = document.createElement("div");
    examSubjectiveHint.id = "examSubjectiveHint";
    examSubjectiveHint.className = "muted-small hidden";
    examSubjectiveHint.textContent = "主观题请在交卷后「逐题查看解析」中对照参考答案自评";
    $("subjectiveArea").appendChild(examSubjectiveHint);

    $("selfGradeBar").querySelectorAll("[data-grade]").forEach(btn => {
      btn.addEventListener("click", () => handleSelfGrade(btn.dataset.grade));
    });
    const mcqConfBar = $("mcqConfidenceBar");
    if (mcqConfBar) {
      mcqConfBar.addEventListener("pointerenter", cancelAutoNext);
      mcqConfBar.addEventListener("focusin", cancelAutoNext);
      mcqConfBar.querySelectorAll("[data-mcq-override]").forEach(btn => {
        btn.addEventListener("click", () => handleMcqConfidenceOverride(btn.dataset.mcqOverride));
      });
    }

    // B1 sibling strip & comparison drawer interactions
    $("groupPromptBanner")?.addEventListener("click", e => {
      const compareBtn = e.target.closest?.("[data-b1-compare-toggle]");
      if (compareBtn) {
        state.b1CompareOpen = !state.b1CompareOpen;
        renderQuizView(false);
        return;
      }
      const backBtn = e.target.closest?.("[data-b1-return-queue]");
      if (backBtn) {
        cancelAutoNext();
        state.b1PeekQuestion = null;
        state.revealed = false;
        state.noteOpen = null;
        renderQuizView(false);
        return;
      }
      const pill = e.target.closest?.("[data-b1-sibling]");
      if (pill) {
        handleB1SiblingClick(pill.dataset.b1Sibling);
      }
    });

    $("b1CompareDrawer")?.addEventListener("click", e => {
      if (window.getSelection && window.getSelection().toString().trim()) return;
      const row = e.target.closest?.("[data-b1-sibling]");
      if (row) {
        handleB1SiblingClick(row.dataset.b1Sibling);
      }
    });

    // Personal note
    $("btnToggleNote").addEventListener("click", () => {
      const q = getActiveQuestion();
      const rec = q ? getRec(q.id) : null;
      const hasNote = !!(rec && rec.note && rec.note.trim());
      const currentOpen = state.noteOpen === null ? hasNote : !!state.noteOpen;
      state.noteOpen = !currentOpen;
      syncNoteToggleUI(state.noteOpen);
      $("noteEditorWrap")?.closest?.(".note-section")?.classList.remove("note-reading-mode");
      if (state.noteOpen) $("noteInput").focus();
    });
    const applyNoteChange = nextValue => {
      const q = getActiveQuestion();
      if (!q) return;
      const rec = ensureRec(q.id);
      const hadNote = !!(rec.note && rec.note.trim());
      rec.note = nextValue;
      const hasNoteNow = !!(rec.note && rec.note.trim());
      touchRec(rec, q.id);
      saveMemory(false, { sync: "scheduled" });
      if (hadNote !== hasNoteNow) {
        invalidateStatsCache(q.chapter);
        updateSidebarCounters();
      }
      const savedTag = $("noteSavedTag");
      const savedTagWasHidden = savedTag.classList.contains("hidden");
      savedTag.classList.remove("hidden");
      const savedText = (savedTag.textContent || "").trim() || "已自动保存";
      if (savedTagWasHidden) {
        clearTimeout(noteAnnounceTimer);
        noteAnnounceTimer = null;
        lastNoteAnnouncedAt = Date.now();
        window.LiveAnnouncer?.announce(savedText, "polite");
      } else {
        clearTimeout(noteAnnounceTimer);
        noteAnnounceTimer = setTimeout(() => {
          noteAnnounceTimer = null;
          if (Date.now() - lastNoteAnnouncedAt >= 1200) {
            lastNoteAnnouncedAt = Date.now();
            window.LiveAnnouncer?.announce(savedText, "polite");
          }
        }, 1200);
      }
      const clearNoteBtn = $("btnClearNote");
      if (clearNoteBtn) clearNoteBtn.classList.toggle("hidden", !hasNoteNow);
      if (typeof syncStudyExportTrigger === "function") syncStudyExportTrigger();
      if (state.exportDrawer && state.exportDrawer.open && typeof renderStudyExportDrawer === "function") {
        renderStudyExportDrawer();
      }
      clearTimeout(notePreviewTimer);
      const nextNote = rec.note;
      notePreviewTimer = setTimeout(() => {
        notePreviewTimer = null;
        renderNotePreview(nextNote);
      }, 140);
    };
    $("noteInput").addEventListener("input", e => {
      applyNoteChange(e.target.value);
    });
    $("btnClearNote")?.addEventListener("click", () => {
      const input = $("noteInput");
      if (input) {
        input.value = "";
        input.focus();
      }
      applyNoteChange("");
    });

    // Prev / Next
    $("btnPrev").addEventListener("click", () => {
      cancelAutoNext();
      if (state.index > 0) {
        state.b1PeekQuestion = null;
        state.index--;
        state.revealed = false;
        state.noteOpen = null;
        renderQuizView();
        renderRightSheet(state.list, { onlyCurrent: true });
        $("mainStage").scrollTop = 0;
      }
    });
    $("btnNext").addEventListener("click", () => {
      cancelAutoNext();
      if (state.index < state.list.length - 1) {
        state.b1PeekQuestion = null;
        state.index++;
        state.revealed = false;
        state.noteOpen = null;
        renderQuizView();
        renderRightSheet(state.list, { onlyCurrent: true });
        $("mainStage").scrollTop = 0;
      }
    });

    $("btnSubmitExam").addEventListener("click", e => {
      cancelAutoNext();
      if (!state.exam.active || state.exam.submitted) return;
      const { objective, unansweredObjective } = getExamProgressCounts();
      if (objective > 0 && unansweredObjective === 0) {
        submitExam();
        return;
      }
      openExamSubmitModal(e?.currentTarget || $("btnSubmitExam"));
    });

    // Unified Study Export Drawer event bindings
    $("studyExportDrawer")?.addEventListener("click", e => {
      const closeBtn = e.target.closest("#btnCloseStudyExport");
      if (closeBtn) {
        closeStudyExportDrawer({ restoreFocus: true });
        return;
      }
      const scopeBtn = e.target.closest("[data-export-scope]");
      if (scopeBtn) {
        const nextScope = scopeBtn.dataset.exportScope;
        if (nextScope && nextScope !== state.exportDrawer.scope) {
          state.exportDrawer.customQuestions = null;
          state.exportDrawer.customScopeLabel = "";
          state.exportDrawer.scope = nextScope;
          const usesCurrent = nextScope === "current"
            || (state.view === "quiz" && (
              (nextScope === "sharedSet" && Boolean(state.sharedSet && state.sharedSet.active))
              || state.mode === nextScope
            ));
          const needsFullLoad = loader && !loader.isAllLoaded() && !usesCurrent;
          state.exportDrawer.loading = Boolean(needsFullLoad);
          renderStudyExportDrawer();
          if (needsFullLoad) {
            loader.ensureAll().then(() => {
              state.exportDrawer.loading = false;
              if (state.exportDrawer.open) renderStudyExportDrawer();
            }, reportExportLoadFailure);
          }
        }
        return;
      }
      const resampleBtn = e.target.closest("#btnResamplePrintExam");
      if (resampleBtn) {
        const picked = sampleCurrentExamPaper();
        if (picked.length) {
          state.exportDrawer.customQuestions = picked;
          renderStudyExportDrawer();
          showToast(`已重新随机抽取 ${picked.length} 题`);
        }
        return;
      }
      const fmtBtn = e.target.closest("[data-export-format]");
      if (fmtBtn) {
        const nextFmt = fmtBtn.dataset.exportFormat;
        if (nextFmt && nextFmt !== state.exportDrawer.format) {
          state.exportDrawer.format = nextFmt;
          renderStudyExportDrawer();
        }
        return;
      }
      const presetBtn = e.target.closest("[data-print-preset]");
      if (presetBtn) {
        const nextPreset = presetBtn.dataset.printPreset;
        if (nextPreset && nextPreset !== state.exportDrawer.printPreset) {
          state.exportDrawer.printPreset = nextPreset;
          renderStudyExportDrawer();
        }
        return;
      }
      const sciBtn = e.target.closest("[data-scientific-mode]");
      if (sciBtn) {
        const nextMode = sciBtn.dataset.scientificMode;
        if (nextMode && nextMode !== state.exportDrawer.scientificMode) {
          state.exportDrawer.scientificMode = nextMode;
          renderStudyExportDrawer();
        }
        return;
      }
      const downloadBtn = e.target.closest("#btnDownloadStudyExport");
      if (downloadBtn) {
        executeStudyExportDownload();
      }
    });

    $("studyExportDrawer")?.addEventListener("change", e => {
      const sel = e.target.closest?.("#studyExportTagSelect");
      if (sel) {
        if (!sel.value) return;
        const nextScope = sel.value;
        if (nextScope !== state.exportDrawer.scope) {
          state.exportDrawer.customQuestions = null;
          state.exportDrawer.customScopeLabel = "";
          state.exportDrawer.scope = nextScope;
          const usesCurrent = state.view === "quiz" && nextScope.startsWith("tag:") && state.tagFilter === nextScope.slice(4);
          const needsFullLoad = loader && !loader.isAllLoaded() && !usesCurrent;
          state.exportDrawer.loading = Boolean(needsFullLoad);
          renderStudyExportDrawer();
          if (needsFullLoad) {
            loader.ensureAll().then(() => {
              state.exportDrawer.loading = false;
              if (state.exportDrawer.open) renderStudyExportDrawer();
            });
          }
        }
        return;
      }
      const toggle = e.target.closest?.("input[data-print-toggle]");
      if (!toggle) return;
      const key = toggle.dataset.printToggle;
      if (key && Object.prototype.hasOwnProperty.call(state.exportDrawer, key)) {
        state.exportDrawer[key] = Boolean(toggle.checked);
        renderStudyExportDrawer();
      }
    });

    $("studyExportDrawer")?.addEventListener("toggle", e => {
      if (e.target && e.target.classList?.contains("export-raw-details")) {
        state.exportDrawer.showRawPreview = Boolean(e.target.open);
      }
    }, true);

    $("studyExportBackdrop")?.addEventListener("click", () => {
      closeStudyExportDrawer({ restoreFocus: true });
    });

    $("btnOpenStudyExport")?.addEventListener("click", e => {
      openStudyExportDrawer({ trigger: e.currentTarget });
    });

    $("btnModalExportMd")?.addEventListener("click", () => {
      const scope = $("studyExportScope")?.value || "notes";
      closeDataModal();
      openStudyExportDrawer({ scope, format: "md", trigger: $("btnOpenStudyExport") || $("btnCloudSync") });
    });
    $("btnModalExportAnki")?.addEventListener("click", () => {
      const scope = $("studyExportScope")?.value || "notes";
      closeDataModal();
      openStudyExportDrawer({ scope, format: "anki", trigger: $("btnOpenStudyExport") || $("btnCloudSync") });
    });

    // Backup actions
    $("btnExportJson").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify({ ...memory, course: courseId }, null, 2)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const stamp = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `${courseId}-quiz-memory-${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showModalFeedback("已导出备份 JSON 文件。", false);
    });

    $("btnImportJson")?.addEventListener("click", () => {
      $("importJsonInput")?.click();
    });

    function applyImportedBackup(parsed) {
      const base = defaultMemory();
      const now = Date.now();
      const themeApi = typeof window !== "undefined" ? window.MedicalQuizTheme : null;
      const prevGlobalPrefs = {
        theme: themeApi
          ? (typeof themeApi.getThemePreference === "function"
              ? themeApi.getThemePreference()
              : themeApi.getTheme())
          : (memory.prefs && memory.prefs.theme) || base.prefs.theme,
        ...(themeApi && typeof themeApi.getPrefs === "function"
          ? themeApi.getPrefs()
          : {
              fontSize: (memory.prefs && memory.prefs.fontSize) || base.prefs.fontSize,
              autoNext: Boolean(memory.prefs && memory.prefs.autoNext),
              autoNextDelayMs: typeof getAutoNextDelayMs === "function" ? getAutoNextDelayMs() : (Number(memory.prefs && memory.prefs.autoNextDelayMs) || base.prefs.autoNextDelayMs),
              shuffleQuestions: Boolean(memory.prefs && memory.prefs.shuffleQuestions),
              shuffleOptions: Boolean(memory.prefs && memory.prefs.shuffleOptions),
              keyboardShortcuts: typeof isKeyboardShortcutsEnabled === "function" ? isKeyboardShortcutsEnabled() : (memory.prefs && typeof memory.prefs.keyboardShortcuts === "boolean" ? memory.prefs.keyboardShortcuts : true),
            }),
      };
      const themeGlobalTs = themeApi && typeof themeApi.getPrefsState === "function"
        ? (Number(themeApi.getPrefsState()?.updatedAt) || 0)
        : 0;
      const preservedGlobalTs = Math.max(Number(memory.globalPrefsUpdatedAt) || 0, themeGlobalTs);
      memory = {
        version: 1,
        updatedAt: now,
        prefsUpdatedAt: Math.max(now, preservedGlobalTs),
        globalPrefsUpdatedAt: preservedGlobalTs,
        coursePrefsUpdatedAt: now,
        sessionUpdatedAt: now,
        records: parsed.records,
        prefs: Object.assign(base.prefs, parsed.prefs || {}, {
          chapterTags: parsed.prefs && parsed.prefs.chapterTags && typeof parsed.prefs.chapterTags === "object" && !Array.isArray(parsed.prefs.chapterTags)
            ? parsed.prefs.chapterTags
            : {},
          chapterSubtopics: typeof normalizeChapterSubtopicsMap === "function"
            ? normalizeChapterSubtopicsMap(parsed.prefs && parsed.prefs.chapterSubtopics)
            : {},
        }, typeof normalizeSrsPrefs === "function" ? normalizeSrsPrefs(parsed.prefs) : {}, prevGlobalPrefs),
        lastSession: Object.assign(base.lastSession, parsed.lastSession || {}),
        examHistory: Array.isArray(parsed.examHistory) ? parsed.examHistory : [],
      };
      state.multiDrafts = {};
      state.sessionAnswers = {};
      invalidateUserTagsCache();
      invalidateStatsCache();
      saveMemory(true, { sync: "force" });
      saveSession(true);
      applyPrefs({ syncGlobal: false });
      rebuildListAndRender(false);
      const st = computeGlobalStats();
      $("backupSummary").textContent = `当前已保存：已做 ${st.done}/${st.total} 题 · 掌握 ${st.good} · 错题本 ${st.wrongBook} · 收藏 ${st.bookmarks} · 笔记 ${st.notes}`;
      showModalFeedback(syncCfg.key ? "导入成功，并正在覆盖同步至云端。" : "导入成功！所有做题记录与笔记已恢复。", false);
    }

    $("importJsonInput").addEventListener("change", e => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      clearPendingImport();
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          if (!parsed || typeof parsed.records !== "object" || Array.isArray(parsed.records)) {
            throw new Error("格式无效");
          }
          if ((parsed.course || "biochem") !== courseId) {
            throw new Error("请选择本科目的进度备份");
          }
          const importCount = Object.keys(parsed.records).length;
          const currentCount = Object.keys(memory.records || {}).length;
          pendingImport = parsed;
          $("modalFeedback").classList.add("hidden");
          const banner = $("importConfirmBanner");
          const textEl = $("importConfirmText");
          if (banner && textEl) {
            textEl.textContent = `备份文件包含 ${importCount} 条记录，将覆盖当前本地 ${currentCount} 条记录${syncCfg.key ? "并同步覆盖云端进度" : ""}。确认覆盖导入吗？`;
            banner.classList.remove("hidden");
            const confirmBtn = $("btnConfirmImport");
            if (confirmBtn) confirmBtn.focus();
          } else {
            applyImportedBackup(parsed);
            pendingImport = null;
          }
        } catch (err) {
          clearPendingImport();
          const detail = err instanceof SyntaxError
            ? "JSON 文件格式无法解析，请检查备份文件。"
            : (err && err.message ? err.message : "请选择本应用导出的有效 JSON 备份文件。");
          showModalFeedback(`导入失败：${detail}`, true);
        }
      };
      reader.readAsText(file, "utf-8");
      e.target.value = "";
    });

    const btnConfirmImport = $("btnConfirmImport");
    if (btnConfirmImport) {
      btnConfirmImport.addEventListener("click", () => {
        if (!pendingImport) return;
        const parsed = pendingImport;
        clearPendingImport();
        applyImportedBackup(parsed);
      });
    }
    const btnCancelImport = $("btnCancelImport");
    if (btnCancelImport) {
      btnCancelImport.addEventListener("click", () => {
        clearPendingImport();
        showModalFeedback("已取消导入，当前本地进度未受影响。", false);
      });
    }

    $("btnResetChapter").addEventListener("click", () => {
      if (state.chapter <= 0) {
        showModalFeedback("请先在左侧选择具体章节，或点击“清空全部学习记录”。", true);
        return;
      }
      const ch = CHAPTER_MAP.get(state.chapter);
      if (!window.confirm(`确定重置「${ch ? ch.title : "第" + state.chapter + "章"}」的做题记录吗？（笔记与收藏也会清除）`)) return;
      QUESTIONS.forEach(q => {
        if (q.chapter === state.chapter) {
          delete memory.records[q.id];
          delete state.multiDrafts[q.id];
          delete state.sessionAnswers[q.id];
        }
      });
      invalidateUserTagsCache();
      invalidateStatsCache(state.chapter);
      saveMemory(true, { sync: "force" });
      rebuildListAndRender(true);
      openDataModal();
      showModalFeedback(syncCfg.key ? "已重置本机章节记录，正在同步。" : "已重置当前章节记录。", false);
    });

    $("btnResetAll").addEventListener("click", () => {
      if (!window.confirm("确定清空本课程的全部做题记录、错题本、收藏和笔记吗？此操作无法撤销。")) return;
      const prefs = memory.prefs;
      memory = defaultMemory();
      memory.prefs = prefs;
      state.multiDrafts = {};
      state.sessionAnswers = {};
      invalidateUserTagsCache();
      invalidateStatsCache();
      saveMemory(true, { sync: "force" });
      saveSession(true);
      rebuildListAndRender(true);
      openDataModal();
      showModalFeedback(syncCfg.key ? "已清空本机学习记录，正在同步。" : "已清空全部学习记录。", false);
    });

    // Keyboard shortcuts
    document.addEventListener("keydown", e => {
      if ($("correctionDialog")?.open) return;
      const tag = (e.target.tagName || "").toUpperCase();
      if (e.key === "Escape") {
        if (e.defaultPrevented) return;
        if ($("lightbox")?.open) {
          closeLightbox();
          return;
        }
        if ($("examLeaveModal")?.open) {
          closeExamLeaveModal();
          return;
        }
        if ($("dataModal")?.open) {
          closeDataModal();
          return;
        }
        if (state.exportDrawer?.open) {
          closeStudyExportDrawer({ restoreFocus: true });
          return;
        }
        if (topbarEl && topbarEl.classList.contains("search-open")) {
          const wasInSearch = document.activeElement === $("globalSearch");
          setSearchOpen(false);
          if (wasInSearch && searchToggleBtn) searchToggleBtn.focus();
          return;
        }
        if (state.tagPopoverOpen) {
          const pop = $("tagPopover");
          const wasInPopover = Boolean(pop && document.activeElement instanceof Node && pop.contains(document.activeElement));
          setTagPopoverOpen(false, { restoreFocus: wasInPopover });
          return;
        }
        closeMobileDrawers();
        if (aiTutor && aiTutor.isOpen() && window.innerWidth > 1120) {
          aiTutor.close({ restoreFocus: true });
        }
        return;
      }
      if ($("examLeaveModal")?.open || $("dataModal")?.open || $("lightbox")?.open || state.exportDrawer?.open) return;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const charShortcutsEnabled = isKeyboardShortcutsEnabled();

      if (e.key === "/") {
        if (!charShortcutsEnabled) return;
        e.preventDefault();
        setSearchOpen(true, { focus: true });
        return;
      }
      if (state.view !== "quiz" || !state.list.length) return;
      const q = getActiveQuestion();

      if (e.key === "ArrowLeft") {
        e.preventDefault();
        $("btnPrev").click();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        $("btnNext").click();
      } else if (e.key.toLowerCase() === "f") {
        if (!charShortcutsEnabled) return;
        e.preventDefault();
        $("btnBookmark").click();
      } else if (e.key === " " && !(e.target instanceof Element && e.target.closest('button, [role="button"], input, textarea, select, a, summary'))) {
        e.preventDefault();
        if (q.type !== "mcq" && !state.revealed) {
          revealSubjective();
        } else if (q.type === "mcq" && state.mode !== "exam") {
          state.revealed = !state.revealed;
          renderQuizView();
        }
      } else if (q.type === "mcq") {
        if (!charShortcutsEnabled) return;
        const up = e.key.toUpperCase();
        const numMap = { "1": "A", "2": "B", "3": "C", "4": "D", "5": "E", "6": "F", "7": "G", "8": "H" };
        const letter = numMap[up] || up;
        const optMap = getDisplayOptionMap(q);
        const canonicalKey = optMap.displayToCanonical[letter];
        if (canonicalKey && q.options && Object.hasOwn(q.options, canonicalKey)) {
          e.preventDefault();
          handleSelectOption(q, canonicalKey);
        }
      }
    });
  }

  let aiTutorLoadInFlight = false;
  let aiTutorOpenPending = false;
  let katexReadyRegistered = false;

  function rerenderVisibleNotePreview() {
    if (!window.QuizAiTutor || typeof window.QuizAiTutor.renderMarkdown !== "function") return;
    const preview = $("notePreview");
    if (!preview || preview.classList.contains("hidden")) return;
    const q = state.list[state.index];
    const rec = q ? getRec(q.id) : null;
    if (rec && rec.note && rec.note.trim()) {
      renderNotePreview(rec.note);
    }
  }

  function registerKatexNoteListener() {
    if (katexReadyRegistered) return;
    if (window.QuizAiTutor && typeof window.QuizAiTutor.onKatexReady === "function") {
      katexReadyRegistered = true;
      window.QuizAiTutor.onKatexReady(rerenderVisibleNotePreview);
    }
  }

  function setAiButtonsBusy(busy) {
    for (const id of ["btnToggleAi", "btnMobileAi"]) {
      const btn = $(id);
      if (btn) btn.setAttribute("aria-busy", busy ? "true" : "false");
    }
  }

  function showAiTutorLoadError() {
    const section = $("aiTutorSection");
    if (!section || aiTutor) return;
    section.dataset.lazyError = "1";
    section.innerHTML = "";
    const wrap = document.createElement("div");
    wrap.className = "materials-state materials-error";
    wrap.setAttribute("role", "alert");
    wrap.style.margin = "24px 16px";
    const msg = document.createElement("p");
    msg.textContent = "AI 加载失败";
    const actions = document.createElement("div");
    actions.className = "materials-state-actions";
    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "btn-primary";
    retryBtn.textContent = "重新加载";
    retryBtn.addEventListener("click", () => {
      ensureAiTutorLoaded({ openOnReady: true, silentError: false });
    });
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "btn-secondary";
    closeBtn.textContent = "关闭";
    closeBtn.addEventListener("click", () => {
      section.classList.add("hidden");
      section.removeAttribute("data-lazy-error");
    });
    actions.appendChild(retryBtn);
    actions.appendChild(closeBtn);
    wrap.appendChild(msg);
    wrap.appendChild(actions);
    section.appendChild(wrap);
    section.classList.remove("hidden");
    showToast("AI 加载失败");
  }

  function mountAiTutorIfReady() {
    if (aiTutor) return aiTutor;
    if (!window.QuizAiTutor || typeof window.QuizAiTutor.mount !== "function") return null;
    registerKatexNoteListener();
    const section = $("aiTutorSection");
    if (section) section.removeAttribute("data-lazy-error");
    aiTutor = window.QuizAiTutor.mount({
      course: courseId,
      portalSyncHref: courseRoot + "index.html?sync=1",
      showToast,
      onVisibilityChange: showPanel => {
        if (!showPanel) flushRightSheetIfDirty();
        syncSidebarInertState();
      },
      getContext: () => {
        if (state.view !== "quiz") return null;
        const q = getActiveQuestion();
        if (!q) return null;
        const ch = CHAPTER_MAP.get(q.chapter);
        const rec = getRec(q.id);
        const examActive = state.mode === "exam" && state.exam.active;
        const examReview = state.mode === "exam" && state.exam.submitted;
        const localChoice = state.mode === "exam" ? state.exam.answers[q.id] : state.sessionAnswers[q.id];
        const isStudy = state.mode === "study";
        const showAnsPanel = isStudy || examReview || (!examActive && (state.revealed || (q.type === "mcq" && !!localChoice)));
        let displayOptions;
        let displayOptionsEn;
        let displayAnswer;
        let displayLocalChoice = localChoice || "";
        if (q.type === "mcq" && q.options && typeof q.options === "object") {
          const optMap = getDisplayOptionMap(q);
          displayOptions = {};
          if (q.optionsEn && typeof q.optionsEn === "object") displayOptionsEn = {};
          for (let i = 0; i < optMap.entries.length; i++) {
            const { displayKey, canonicalKey } = optMap.entries[i];
            displayOptions[displayKey] = q.options[canonicalKey];
            if (displayOptionsEn && q.optionsEn[canonicalKey] !== undefined) {
              displayOptionsEn[displayKey] = q.optionsEn[canonicalKey];
            }
          }
          displayAnswer = formatAnswerForDisplay(q, q.answer, optMap);
          if (localChoice) displayLocalChoice = formatAnswerForDisplay(q, localChoice, optMap);
        }
        return {
          q,
          chapterTitle: ch ? ch.title : "",
          language,
          localChoice: displayLocalChoice,
          displayOptions,
          displayOptionsEn,
          displayAnswer,
          note: rec.note || "",
          showAnsPanel,
          isExamActive: examActive,
        };
      },
      onAppendNote: text => {
        const q = getActiveQuestion();
        if (!q) return;
        const rec = ensureRec(q.id);
        const clean = String(text || "").trim();
        rec.note = rec.note && rec.note.trim() ? `${rec.note.trim()}\n\n[AI 助教]\n${clean}` : `[AI 助教]\n${clean}`;
        touchRec(rec, q.id);
        invalidateStatsCache(q.chapter);
        saveMemory(false, { sync: "scheduled" });
        updateSidebarCounters();
        state.noteOpen = true;
        $("noteInput").value = rec.note;
        syncNoteToggleUI(true);
        $("noteEditorWrap")?.closest?.(".note-section")?.classList.remove("note-reading-mode");
        $("noteSavedTag").classList.remove("hidden");
        const clearNoteBtn = $("btnClearNote");
        if (clearNoteBtn) clearNoteBtn.classList.remove("hidden");
        if (typeof syncStudyExportTrigger === "function") syncStudyExportTrigger();
        renderNotePreview(rec.note);
        showToast("已存入笔记");
      },
    });
    if (aiTutor) aiTutor.syncContext();
    return aiTutor;
  }

  function loadAiTutorScript() {
    if (window.QuizAiTutor && typeof window.QuizAiTutor.mount === "function") {
      return Promise.resolve();
    }
    if (window.QuizScriptLoader && typeof window.QuizScriptLoader.load === "function") {
      return window.QuizScriptLoader.load("ai-tutor.js", {
        checkReady: () => Boolean(window.QuizAiTutor && typeof window.QuizAiTutor.mount === "function"),
      });
    }
    return Promise.reject(new Error("脚本加载器不可用"));
  }

  function ensureAiTutorLoaded({ openOnReady = false, silentError = false } = {}) {
    if (openOnReady) aiTutorOpenPending = true;
    const existing = mountAiTutorIfReady();
    if (existing) {
      rerenderVisibleNotePreview();
      if (aiTutorOpenPending) {
        aiTutorOpenPending = false;
        if (!existing.isOpen()) existing.toggle();
      }
      return Promise.resolve(existing);
    }
    if (aiTutorLoadInFlight) return Promise.resolve(null);
    aiTutorLoadInFlight = true;
    if (openOnReady) setAiButtonsBusy(true);
    return loadAiTutorScript()
      .then(() => {
        aiTutorLoadInFlight = false;
        setAiButtonsBusy(false);
        const mounted = mountAiTutorIfReady();
        rerenderVisibleNotePreview();
        if (mounted && aiTutorOpenPending) {
          aiTutorOpenPending = false;
          if (!mounted.isOpen()) mounted.toggle();
        }
        return mounted;
      })
      .catch(() => {
        aiTutorLoadInFlight = false;
        setAiButtonsBusy(false);
        const shouldAlert = !silentError || aiTutorOpenPending;
        aiTutorOpenPending = false;
        if (shouldAlert) {
          showAiTutorLoadError();
        }
        return null;
      });
  }

  // Initialize
  function init() {
    applyPrefs();
    if (course.searchPlaceholder && $("globalSearch")) {
      $("globalSearch").placeholder = course.searchPlaceholder;
    }
    if (window.QuizAiTutor) {
      mountAiTutorIfReady();
    }
    const typeOptions = Object.entries({ all: "全部题型", ...course.filters });
    $("typeFilters").innerHTML = typeOptions.map(([type, label]) =>
      `<button type="button" class="chip" data-type="${escapeHtml(type)}">${type === "all" ? "全部" : escapeHtml(label)}</button>`
    ).join("");
    $("typeSelect").innerHTML = typeOptions.map(([type, label]) =>
      `<option value="${escapeHtml(type)}">${escapeHtml(label)}</option>`
    ).join("");
    $("chapterSelect").innerHTML = '<option value="0">全部章节</option>' + CHAPTERS.map(chapter =>
      `<option value="${chapter.chapter}">${escapeHtml(chapter.title)}</option>`
    ).join("");
  // ---- Course Vent Reactions ("科目拉" 👎 / 💩) ----
  const REACTIONS_ENDPOINT = "/api/reactions";
  const VENT_MAX_BATCH = 50;
  const VENT_MAX_PROJECTILES = 16;
  const VENT_MAX_BURSTS = 6;
  const ventAckTimers = new WeakMap();
  const ventFx = {
    layer: null,
    activeProjectiles: [],
    activeBursts: 0,
    titleAnim: null,
    titleHitEl: null,
    titleHitTimer: null,
    lastHitAt: 0,
    comboCount: 0,
  };
  const ventState = {
    serverThumbsDown: 0,
    serverPoop: 0,
    pendingThumbsDown: 0,
    pendingPoop: 0,
    inFlightThumbsDown: 0,
    inFlightPoop: 0,
    localOnlyThumbsDown: 0,
    localOnlyPoop: 0,
    flushTimer: null,
    lastFetchAt: 0,
    hintShown: false,
  };

  function updateVentDisplay() {
    const downEl = $("ventDownCount");
    const poopEl = $("ventPoopCount");
    const downTotal = ventState.serverThumbsDown + ventState.inFlightThumbsDown + ventState.pendingThumbsDown + ventState.localOnlyThumbsDown;
    const poopTotal = ventState.serverPoop + ventState.inFlightPoop + ventState.pendingPoop + ventState.localOnlyPoop;
    if (downEl) downEl.textContent = downTotal.toLocaleString();
    if (poopEl) poopEl.textContent = poopTotal.toLocaleString();
  }

  function mountVentSection() {
    const card = $("questionCard");
    if (!card) return;
    if ($("ventSection")) {
      syncVentVisibility();
      return;
    }
    const sec = document.createElement("div");
    sec.id = "ventSection";
    sec.className = "vent-section";
    sec.setAttribute("aria-label", "科目情绪发泄");
    sec.innerHTML =
      '<div class="vent-actions">' +
        '<button id="btnVentDown" class="vent-btn vent-down" type="button" title="倒赞">' +
          '<span class="vent-emoji" aria-hidden="true">👎</span>' +
          '<span class="sr-only">倒赞</span>' +
          '<span id="ventDownCount" class="vent-count">0</span>' +
        '</button>' +
        '<button id="btnVentPoop" class="vent-btn vent-poop" type="button" title="吐槽">' +
          '<span class="vent-emoji" aria-hidden="true">💩</span>' +
          '<span class="sr-only">吐槽</span>' +
          '<span id="ventPoopCount" class="vent-count">0</span>' +
        '</button>' +
      '</div>';
    const noteHeader = card.querySelector(".note-header-row");
    (noteHeader || card).appendChild(sec);

    $("btnVentDown")?.addEventListener("click", () => triggerVent("thumbsDown", $("btnVentDown")));
    $("btnVentPoop")?.addEventListener("click", () => triggerVent("poop", $("btnVentPoop")));
    updateVentDisplay();
    syncVentVisibility();
  }

  function isReducedMotion() {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  function ensureVentFxLayer() {
    if (ventFx.layer && ventFx.layer.isConnected) return ventFx.layer;
    const existing = $("ventFxLayer");
    if (existing) {
      ventFx.layer = existing;
      return existing;
    }
    const layer = document.createElement("div");
    layer.id = "ventFxLayer";
    layer.className = "vent-fx-layer";
    layer.setAttribute("aria-hidden", "true");
    document.body.appendChild(layer);
    ventFx.layer = layer;
    return layer;
  }

  function clearVentFx() {
    if (ventFx.titleAnim) {
      try { ventFx.titleAnim.cancel(); } catch {}
      ventFx.titleAnim = null;
    }
    if (ventFx.titleHitTimer !== null) {
      clearTimeout(ventFx.titleHitTimer);
      ventFx.titleHitTimer = null;
    }
    for (const el of [ventFx.titleHitEl, $("btnGoHome"), $("stageTitle")]) {
      if (el) el.classList.remove("is-vent-hit-down", "is-vent-hit-poop");
    }
    ventFx.titleHitEl = null;
    const projectiles = ventFx.activeProjectiles.slice();
    ventFx.activeProjectiles = [];
    for (const entry of projectiles) {
      if (entry && typeof entry.dispose === "function") entry.dispose();
    }
    if (ventFx.layer) {
      ventFx.layer.replaceChildren();
    }
    ventFx.activeBursts = 0;
    ventFx.comboCount = 0;
    ventFx.lastHitAt = 0;
  }

  function resolveVentTarget() {
    const brandBtn = $("btnGoHome");
    if (brandBtn) {
      const brandTitle = brandBtn.querySelector(".brand-text strong");
      if (brandTitle) {
        const titleRect = brandTitle.getBoundingClientRect();
        if (titleRect.width > 0 && titleRect.height > 0) {
          return { hostEl: brandBtn, rect: titleRect };
        }
      }
      const btnRect = brandBtn.getBoundingClientRect();
      if (btnRect.width > 0 && btnRect.height > 0) {
        return { hostEl: brandBtn, rect: btnRect };
      }
    }
    const stageTitle = $("stageTitle");
    if (stageTitle) {
      const stageRect = stageTitle.getBoundingClientRect();
      if (stageRect.width > 0 && stageRect.height > 0 && stageRect.bottom > 0 && stageRect.top < (window.innerHeight || 800)) {
        return { hostEl: stageTitle, rect: stageRect };
      }
    }
    const vw = window.innerWidth || 1200;
    return { hostEl: brandBtn || null, rect: { left: vw * 0.25 - 24, top: 12, width: 48, height: 32 } };
  }

  function triggerVentTitleHit(hostEl, kind, { dx = 0, reduced = false } = {}) {
    if (!hostEl) return;
    if (ventFx.titleHitEl && ventFx.titleHitEl !== hostEl) {
      ventFx.titleHitEl.classList.remove("is-vent-hit-down", "is-vent-hit-poop");
    }
    ventFx.titleHitEl = hostEl;
    hostEl.classList.remove("is-vent-hit-down", "is-vent-hit-poop");
    hostEl.classList.add(kind === "poop" ? "is-vent-hit-poop" : "is-vent-hit-down");
    if (ventFx.titleHitTimer !== null) clearTimeout(ventFx.titleHitTimer);
    ventFx.titleHitTimer = setTimeout(() => {
      ventFx.titleHitTimer = null;
      hostEl.classList.remove("is-vent-hit-down", "is-vent-hit-poop");
      if (ventFx.titleHitEl === hostEl) ventFx.titleHitEl = null;
    }, 320);

    if (reduced || typeof hostEl.animate !== "function") return;
    const now = Date.now();
    ventFx.comboCount = now - ventFx.lastHitAt < 450 ? Math.min(6, ventFx.comboCount + 1) : 1;
    ventFx.lastHitAt = now;
    const intensity = 1 + (ventFx.comboCount - 1) * 0.08;
    const hitDir = dx < -8 ? -1 : dx > 8 ? 1 : (Math.random() < 0.5 ? -1 : 1);
    const knockX = hitDir * 3.5 * intensity;
    const knockY = -3.8 * intensity;
    const tilt = hitDir * 2.6 * intensity;

    if (ventFx.titleAnim) {
      try { ventFx.titleAnim.cancel(); } catch {}
      ventFx.titleAnim = null;
    }
    const anim = hostEl.animate(
      [
        { transform: "translate3d(0, 0, 0) rotate(0deg) scale(1)", offset: 0 },
        {
          transform: `translate3d(${knockX.toFixed(2)}px, ${knockY.toFixed(2)}px, 0) rotate(${tilt.toFixed(2)}deg) scale(0.95)`,
          offset: 0.18,
        },
        {
          transform: `translate3d(${(-knockX * 0.65).toFixed(2)}px, ${(-knockY * 0.35).toFixed(2)}px, 0) rotate(${(-tilt * 0.55).toFixed(2)}deg) scale(1.03)`,
          offset: 0.42,
        },
        {
          transform: `translate3d(${(knockX * 0.25).toFixed(2)}px, 0, 0) rotate(${(tilt * 0.22).toFixed(2)}deg) scale(0.99)`,
          offset: 0.7,
        },
        { transform: "translate3d(0, 0, 0) rotate(0deg) scale(1)", offset: 1 },
      ],
      { duration: 290, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
    ventFx.titleAnim = anim;
    const clearRef = () => {
      if (ventFx.titleAnim === anim) ventFx.titleAnim = null;
    };
    anim.onfinish = clearRef;
    anim.oncancel = clearRef;
  }

  function spawnVentImpact(x, y, kind) {
    if (ventFx.activeBursts >= VENT_MAX_BURSTS) return;
    if (typeof Element === "undefined" || typeof Element.prototype.animate !== "function") return;
    const layer = ensureVentFxLayer();
    const tone = kind === "poop" ? "poop" : "down";
    ventFx.activeBursts += 1;

    const nodes = [];
    const animations = [];
    let cleaned = false;
    let failsafeTimer = null;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (failsafeTimer !== null) {
        clearTimeout(failsafeTimer);
        failsafeTimer = null;
      }
      for (const n of nodes) n.remove();
      ventFx.activeBursts = Math.max(0, ventFx.activeBursts - 1);
    };

    const ring = document.createElement("span");
    ring.className = `vent-impact-ring vent-impact-${tone}`;
    ring.setAttribute("aria-hidden", "true");
    layer.appendChild(ring);
    nodes.push(ring);
    animations.push(
      ring.animate(
        [
          {
            transform: `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%) scale(0.35)`,
            opacity: 0.85,
          },
          {
            transform: `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%) scale(1.95)`,
            opacity: 0,
          },
        ],
        { duration: 260, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "forwards" },
      ),
    );

    const sparkCount = 5;
    const baseAngle = Math.random() * Math.PI * 2;
    for (let i = 0; i < sparkCount; i += 1) {
      const spark = document.createElement("span");
      spark.className = `vent-impact-spark vent-impact-${tone}`;
      spark.setAttribute("aria-hidden", "true");
      layer.appendChild(spark);
      nodes.push(spark);

      const angle = baseAngle + (Math.PI * 2 * i) / sparkCount + (Math.random() - 0.5) * 0.48;
      const radius = 18 + Math.random() * 20;
      const tx = x + Math.cos(angle) * radius;
      const ty = y + Math.sin(angle) * radius + 8;
      animations.push(
        spark.animate(
          [
            {
              transform: `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%) scale(1)`,
              opacity: 0.95,
            },
            {
              transform: `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) translate(-50%, -50%) scale(0.25)`,
              opacity: 0,
            },
          ],
          { duration: 280, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "forwards" },
        ),
      );
    }

    let remaining = animations.length;
    const onDone = () => {
      remaining -= 1;
      if (remaining <= 0) cleanup();
    };
    for (const anim of animations) {
      anim.onfinish = onDone;
      anim.oncancel = onDone;
    }
    failsafeTimer = setTimeout(cleanup, 420);
  }

  function spawnVentThrow(btn, kind) {
    if (!btn) return;
    const emoji = kind === "poop" ? "💩" : "👎";
    const tone = kind === "poop" ? "poop" : "down";
    const originEl = btn.querySelector(".vent-emoji") || btn;
    const btnRect = originEl.getBoundingClientRect();
    const target = resolveVentTarget();

    if (isReducedMotion()) {
      const prevTimer = ventAckTimers.get(btn);
      if (prevTimer) clearTimeout(prevTimer);
      btn.classList.add("is-vent-reduced-ack");
      ventAckTimers.set(
        btn,
        setTimeout(() => {
          ventAckTimers.delete(btn);
          btn.classList.remove("is-vent-reduced-ack");
        }, 220),
      );
      triggerVentTitleHit(target.hostEl, kind, { reduced: true });
      return;
    }

    btn.classList.remove("is-popping");
    void btn.offsetWidth;
    btn.classList.add("is-popping");

    const startX = btnRect.left + btnRect.width / 2 + (Math.random() - 0.5) * 10;
    const startY = btnRect.top + btnRect.height / 2 + (Math.random() - 0.5) * 4;
    const endX = target.rect.left + target.rect.width * (0.28 + Math.random() * 0.44);
    const endY = target.rect.top + target.rect.height * (0.38 + Math.random() * 0.24);
    const dx = endX - startX;
    const dy = endY - startY;
    const dist = Math.hypot(dx, dy);
    const flightMs = Math.max(360, Math.min(520, Math.round(310 + dist * 0.25)));

    const nx = dist > 1 ? -dy / dist : 1;
    const ny = dist > 1 ? dx / dist : 0;
    const bowMag = Math.min(130, Math.max(36, dist * 0.16)) * (0.78 + Math.random() * 0.44);
    const vw = window.innerWidth || 1200;
    const vh = window.innerHeight || 800;
    const midX = (startX + endX) / 2;
    const midY = (startY + endY) / 2 - Math.min(44, dist * 0.05);
    let side = dx > 0 && midX > vw * 0.6 ? -1 : 1;
    let ctrlX = midX + nx * bowMag * side;
    if (ctrlX < 28 || ctrlX > vw - 28) {
      side = -side;
      ctrlX = midX + nx * bowMag * side;
    }
    ctrlX = Math.max(28, Math.min(vw - 28, ctrlX));
    const ctrlY = Math.max(24, Math.min(vh - 24, midY + ny * bowMag * side));

    while (ventFx.activeProjectiles.length >= VENT_MAX_PROJECTILES) {
      const oldest = ventFx.activeProjectiles.shift();
      if (oldest && typeof oldest.dispose === "function") oldest.dispose();
    }

    const layer = ensureVentFxLayer();
    const projectile = document.createElement("span");
    projectile.className = `vent-projectile vent-projectile-${tone}`;
    projectile.setAttribute("aria-hidden", "true");
    projectile.textContent = emoji;
    layer.appendChild(projectile);

    if (typeof projectile.animate !== "function") {
      projectile.remove();
      triggerVentTitleHit(target.hostEl, kind, { dx, reduced: true });
      return;
    }

    let removed = false;
    let impacted = false;
    let flightAnim = null;
    let splatAnim = null;
    let cleanupTimer = null;

    const entry = {
      el: projectile,
      dispose() {
        if (removed) return;
        removed = true;
        if (cleanupTimer !== null) {
          clearTimeout(cleanupTimer);
          cleanupTimer = null;
        }
        if (flightAnim) {
          try { flightAnim.cancel(); } catch {}
          flightAnim = null;
        }
        if (splatAnim) {
          try { splatAnim.cancel(); } catch {}
          splatAnim = null;
        }
        const idx = ventFx.activeProjectiles.indexOf(entry);
        if (idx !== -1) ventFx.activeProjectiles.splice(idx, 1);
        projectile.remove();
      },
    };
    ventFx.activeProjectiles.push(entry);

    const spinDir = dx < 0 ? -1 : 1;
    const totalSpin = kind === "poop"
      ? spinDir * (300 + Math.random() * 140)
      : spinDir * 360;
    const frames = [];
    for (let i = 0; i <= 12; i += 1) {
      const t = i / 12;
      const inv = 1 - t;
      const x = inv * inv * startX + 2 * inv * t * ctrlX + t * t * endX;
      const y = inv * inv * startY + 2 * inv * t * ctrlY + t * t * endY;
      const scale = 0.92 + Math.sin(t * Math.PI) * 0.46 + t * 0.2;
      const rot = t * totalSpin;
      frames.push({
        transform: `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%) rotate(${rot.toFixed(1)}deg) scale(${scale.toFixed(3)})`,
        opacity: i === 0 ? 0.92 : 1,
      });
    }

    const scheduleFailsafe = delay => {
      cleanupTimer = setTimeout(() => {
        if (removed) return;
        const activeAnim = splatAnim || flightAnim;
        if (activeAnim && activeAnim.playState === "paused") {
          scheduleFailsafe(500);
          return;
        }
        entry.dispose();
      }, delay);
    };
    scheduleFailsafe(flightMs + 340);
    flightAnim = projectile.animate(frames, {
      duration: flightMs,
      easing: "cubic-bezier(0.26, 0.04, 0.78, 0.96)",
      fill: "forwards",
    });
    flightAnim.onfinish = () => {
      if (removed || impacted) return;
      impacted = true;
      flightAnim = null;
      triggerVentTitleHit(target.hostEl, kind, { dx });
      spawnVentImpact(endX, endY, kind);
      splatAnim = projectile.animate(
        [
          {
            transform: `translate3d(${endX.toFixed(1)}px, ${endY.toFixed(1)}px, 0) translate(-50%, -50%) rotate(${totalSpin.toFixed(1)}deg) scale(1.12, 1.12)`,
            opacity: 1,
            offset: 0,
          },
          {
            transform: `translate3d(${endX.toFixed(1)}px, ${endY.toFixed(1)}px, 0) translate(-50%, -50%) rotate(${(totalSpin * 0.94).toFixed(1)}deg) scale(1.52, 0.48)`,
            opacity: 0.95,
            offset: 0.45,
          },
          {
            transform: `translate3d(${endX.toFixed(1)}px, ${(endY + 7).toFixed(1)}px, 0) translate(-50%, -50%) rotate(${(totalSpin * 0.9).toFixed(1)}deg) scale(1.70, 0.30)`,
            opacity: 0,
            offset: 1,
          },
        ],
        { duration: 170, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "forwards" },
      );
      splatAnim.onfinish = () => entry.dispose();
      splatAnim.oncancel = () => entry.dispose();
    };
    flightAnim.oncancel = () => {
      if (!removed && !impacted) entry.dispose();
    };
  }

  async function fetchReactions({ force = false } = {}) {
    if (!CLOUD_SUPPORTED) return;
    const now = Date.now();
    if (!force && now - ventState.lastFetchAt < 15000) return;
    ventState.lastFetchAt = now;
    try {
      const res = await fetch(`${REACTIONS_ENDPOINT}?course=${encodeURIComponent(courseId)}`, {
        method: "GET",
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data && typeof data === "object") {
        ventState.serverThumbsDown = Math.max(0, Number(data.thumbsDown) || 0);
        ventState.serverPoop = Math.max(0, Number(data.poop) || 0);
        updateVentDisplay();
      }
    } catch {
      // Non-blocking: ignore transient offline errors
    }
  }

  async function flushReactions({ leaving = false } = {}) {
    if (ventState.flushTimer !== null) {
      clearTimeout(ventState.flushTimer);
      ventState.flushTimer = null;
    }
    if (!CLOUD_SUPPORTED || !syncCfg.key || syncCfg.key.length < 6) return;
    if (!leaving && (ventState.inFlightThumbsDown > 0 || ventState.inFlightPoop > 0)) return;
    if (ventState.pendingThumbsDown <= 0 && ventState.pendingPoop <= 0) return;

    const sendDown = Math.min(VENT_MAX_BATCH, ventState.pendingThumbsDown);
    const sendPoop = Math.min(VENT_MAX_BATCH, ventState.pendingPoop);
    ventState.pendingThumbsDown -= sendDown;
    ventState.pendingPoop -= sendPoop;
    ventState.inFlightThumbsDown += sendDown;
    ventState.inFlightPoop += sendPoop;

    const currentQ = state.list && state.list[state.index] ? state.list[state.index].id : "";
    try {
      const res = await fetch(REACTIONS_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Sync-Key": syncCfg.key,
        },
        body: JSON.stringify({
          course: courseId,
          thumbsDown: sendDown,
          poop: sendPoop,
          questionId: currentQ,
        }),
        keepalive: !!leaving,
        cache: "no-store",
      });
      const json = await res.json().catch(() => ({}));
      ventState.inFlightThumbsDown = Math.max(0, ventState.inFlightThumbsDown - sendDown);
      ventState.inFlightPoop = Math.max(0, ventState.inFlightPoop - sendPoop);

      if (res.ok) {
        ventState.serverThumbsDown = Math.max(ventState.serverThumbsDown, Number(json.thumbsDown) || 0);
        ventState.serverPoop = Math.max(ventState.serverPoop, Number(json.poop) || 0);
        updateVentDisplay();
        if (!leaving && (ventState.pendingThumbsDown > 0 || ventState.pendingPoop > 0)) {
          ventState.flushTimer = setTimeout(() => flushReactions(), 250);
        }
        return;
      }

      if (res.status === 401 || res.status === 403) {
        ventState.pendingThumbsDown = 0;
        ventState.pendingPoop = 0;
        updateVentDisplay();
        if (!leaving && !ventState.hintShown) {
          ventState.hintShown = true;
          showToast(json.error || "仅已注册口令用户的发泄计数会累计到全站");
        }
        return;
      }

      // Transient error (429 / 5xx): re-queue so user clicks aren't lost
      ventState.pendingThumbsDown += sendDown;
      ventState.pendingPoop += sendPoop;
      updateVentDisplay();
    } catch {
      ventState.inFlightThumbsDown = Math.max(0, ventState.inFlightThumbsDown - sendDown);
      ventState.inFlightPoop = Math.max(0, ventState.inFlightPoop - sendPoop);
      ventState.pendingThumbsDown += sendDown;
      ventState.pendingPoop += sendPoop;
      updateVentDisplay();
    }
  }

  function triggerVent(kind, btn) {
    spawnVentThrow(btn, kind);
    const hasKey = CLOUD_SUPPORTED && syncCfg.key && syncCfg.key.length >= 6;
    if (hasKey) {
      if (kind === "poop") ventState.pendingPoop += 1;
      else ventState.pendingThumbsDown += 1;
      updateVentDisplay();
      if (ventState.pendingThumbsDown + ventState.pendingPoop >= 20) {
        flushReactions();
      } else {
        if (ventState.flushTimer !== null) clearTimeout(ventState.flushTimer);
        ventState.flushTimer = setTimeout(() => flushReactions(), 500);
      }
    } else {
      if (kind === "poop") ventState.localOnlyPoop += 1;
      else ventState.localOnlyThumbsDown += 1;
      updateVentDisplay();
      if (!ventState.hintShown) {
        ventState.hintShown = true;
        showToast(CLOUD_SUPPORTED
          ? "未设置已注册口令，本次仅本机发泄；在首页设置口令后将计入全站累计"
          : "本地离线预览，仅本机发泄");
      }
    }
  }

    bindEvents();
    mountVentSection();
    updateSyncUI();
    // Restore previous session automatically (resume where user left off!)
    if (state.mode === "exam") state.mode = "practice";

    function runDefaultStartup() {
      if (Object.keys(memory.records).length > 0 && memory.lastSession.questionId) {
        state.view = "quiz";
        rebuildListAndRender(false, memory.lastSession.questionId);
      } else {
        state.view = "home";
        render();
      }
    }

    function enterDeepLinkLoading(message) {
      const token = ++deepLinkToken;
      const statusEl = $("deepLinkLoadingStatus");
      if (statusEl && message) statusEl.textContent = message;
      state.view = "loading";
      render(false);
      return token;
    }

    async function openDeepLinkQuestion(qid, chHint, token = deepLinkToken) {
      let target = QUESTION_MAP.get(qid);
      if (!target && loader) {
        let candCh = null;
        if (chHint && /^\d+$/.test(chHint)) {
          const parsed = Number(chHint);
          if (Number.isInteger(parsed) && parsed > 0) candCh = parsed;
        }
        if (!candCh) {
          const m = qid.match(/^ch(\d+)-/);
          if (m) candCh = Number(m[1]);
          else {
            const mockM = qid.match(/^mock(\d+)-/);
            if (mockM) candCh = 20 + Number(mockM[1]);
          }
        }
        if (candCh && typeof loader.ensureChapter === "function" && !loader.isChapterLoaded(candCh)) {
          try { await loader.ensureChapter(candCh); } catch {}
          if (token !== deepLinkToken || state.view !== "loading") return;
          target = QUESTION_MAP.get(qid);
        }
        if (!target && typeof loader.ensureAll === "function" && !loader.isAllLoaded()) {
          const statusEl = $("deepLinkLoadingStatus");
          if (statusEl) statusEl.textContent = "正在载入题库以定位目标题目…";
          try { await loader.ensureAll(); } catch {}
          if (token !== deepLinkToken || state.view !== "loading") return;
          target = QUESTION_MAP.get(qid);
        }
      }
      if (token !== deepLinkToken || state.view !== "loading") return;
      clearQueryParams(["q", "ch"]);
      if (!target) {
        runDefaultStartup();
        showToast("未找到指定题目（链接 ID 无效或不属于当前学科），已返回正常视图");
        return;
      }
      state.sharedSet = null;
      state.view = "quiz";
      state.mode = isExcluded(target) ? "excluded" : "practice";
      state.excludedFilter = "all";
      state.chapter = target.chapter;
      state.typeFilter = "all";
      state.statusFilter = "all";
      state.tagFilter = "";
      state.searchQuery = "";
      rebuildListAndRender(false, target.id);
    }

    async function openDeepLinkStudySet(rawPayload, token = deepLinkToken) {
      let decoded;
      try {
        decoded = await decodeStudySetPayload(rawPayload);
      } catch {
        if (token !== deepLinkToken || state.view !== "loading") return;
        clearQueryParams(["set"]);
        runDefaultStartup();
        showToast("分享题单链接无效或已损坏，已返回正常视图");
        return;
      }
      if (token !== deepLinkToken || state.view !== "loading") return;
      if (loader && typeof loader.ensureAll === "function" && !loader.isAllLoaded()) {
        const statusEl = $("deepLinkLoadingStatus");
        if (statusEl) statusEl.textContent = "正在载入分享题单…";
        try { await loader.ensureAll(); } catch {}
        if (token !== deepLinkToken || state.view !== "loading") return;
      }
      const validIds = [];
      let missingCount = 0;
      for (let i = 0; i < decoded.ids.length; i++) {
        const id = decoded.ids[i];
        if (QUESTION_MAP.has(id)) validIds.push(id);
        else missingCount++;
      }
      if (!validIds.length) {
        clearQueryParams(["set"]);
        runDefaultStartup();
        showToast("该分享题单中没有当前学科的可用题目，已返回正常视图");
        return;
      }
      state.sharedSet = {
        title: decoded.title,
        ids: validIds,
        missingCount,
        active: true,
      };
      state.view = "quiz";
      state.mode = "practice";
      state.chapter = 0;
      state.typeFilter = "all";
      state.statusFilter = "all";
      state.tagFilter = "";
      state.searchQuery = "";
      rebuildListAndRender(true);
    }

    const startupQuery = (() => {
      try {
        if (typeof location === "undefined" || typeof URLSearchParams !== "function") {
          return { wantsMaterials: false, qid: "", ch: "", setPayload: "" };
        }
        const params = new URLSearchParams(location.search || "");
        return {
          wantsMaterials: params.get("view") === "materials" || location.hash === "#materials",
          qid: (params.get("q") || "").trim(),
          ch: (params.get("ch") || "").trim(),
          setPayload: (params.get("set") || "").trim(),
        };
      } catch {
        return { wantsMaterials: false, qid: "", ch: "", setPayload: "" };
      }
    })();

    if (preBootCancelDeepLink) {
      clearQueryParams(["q", "ch"]);
      state.view = "home";
      render();
    } else if (startupQuery.setPayload) {
      const token = enterDeepLinkLoading("正在载入分享题单…");
      openDeepLinkStudySet(startupQuery.setPayload, token);
    } else if (startupQuery.qid) {
      const token = enterDeepLinkLoading("正在载入目标题目…");
      openDeepLinkQuestion(startupQuery.qid, startupQuery.ch, token);
    } else if (startupQuery.wantsMaterials) {
      state.view = "materials";
      render();
    } else {
      runDefaultStartup();
    }
    if (!document.hidden) {
      syncCloud();
      fetchReactions({ force: true });
    }
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        clearTimeout(syncTimer);
        if (saveTimer !== null) saveMemory(true);
        if (sessionSaveTimer !== null) saveSession(true);
        if (syncCfg.pending && !retryAt) syncCloud({ leaving: true });
        flushReactions({ leaving: true });
        clearVentFx();
      } else {
        if (syncCfg.pending || Date.now() - lastCheck >= 5000) {
          syncCloud();
        } else {
          scheduleSync();
        }
        if (Date.now() - ventState.lastFetchAt >= 30000) {
          fetchReactions();
        }
      }
    });
    window.addEventListener("pagehide", () => {
      if (saveTimer !== null) saveMemory(true);
      if (sessionSaveTimer !== null) saveSession(true);
      flushReactions({ leaving: true });
    });
    window.addEventListener("online", () => {
      if (!document.hidden && (syncCfg.pending || syncUiState === "error")) syncCloud();
      if (!document.hidden && (ventState.pendingThumbsDown > 0 || ventState.pendingPoop > 0)) flushReactions();
    });
    window.addEventListener("storage", e => {
      if (e.key !== SHARED_SYNC_KEY) return;
      const nextKey = (e.newValue || "").trim();
      if (nextKey === (syncCfg.key || "")) return;
      resetSyncSession();
      ventState.hintShown = false;
      ventState.localOnlyThumbsDown = 0;
      ventState.localOnlyPoop = 0;
      if (!nextKey) {
        syncCfg = { key: "", lastSyncedAt: 0 };
        syncUiState = "idle";
        syncStatusMessage = "";
        saveSyncConfig();
        updateSyncUI();
        updateVentDisplay();
      } else {
        syncCfg = {
          key: nextKey,
          lastSyncedAt: 0,
          pending: !!(memory.updatedAt || Object.keys(memory.records).length),
        };
        saveSyncConfig();
        updateSyncUI();
        if (CLOUD_SUPPORTED) {
          syncCloud({ silent: true });
          fetchReactions({ force: true });
        }
      }
    });
  }

  // Hook progressive background shards cleanly without resetting active question
  let chunkRefreshTimer = null;
  let prefetchInFlight = false;
  let prefetchAddedCount = 0;

  function applyChunkRefresh() {
    if (state.view === "home") {
      const snapshot = computeDashboardSnapshot();
      updateSidebarCounters(snapshot.global);
      renderChapterTree(snapshot.chapters, snapshot.chapterTags);
      renderHome(snapshot);
    } else {
      updateSidebarCounters();
      renderChapterTree();
    }
  }

  function scheduleChunkRefresh() {
    if (chunkRefreshTimer !== null) return;
    chunkRefreshTimer = setTimeout(() => {
      chunkRefreshTimer = null;
      applyChunkRefresh();
    }, 120);
  }

  if (loader && typeof loader.onChunk === "function") {
    loader.onChunk((chNum, qs, meta) => {
      if (!Array.isArray(qs) || !qs.length) return;
      const bucket = CHAPTER_QUESTIONS.get(chNum) || [];
      let added = 0;
      for (let i = 0; i < qs.length; i++) {
        const q = qs[i];
        if (!QUESTION_MAP.has(q.id)) {
          QUESTION_MAP.set(q.id, q);
          QUESTIONS.push(q);
          bucket.push(q);
          indexGroupQuestion(q);
          added++;
        }
      }
      if (added > 0) {
        CHAPTER_QUESTIONS.set(chNum, bucket);
        searchIndexCache = null;
        invalidateStatsCache(chNum);
        const isPrefetch = prefetchInFlight && (!meta || meta.source !== "demand");
        if (isPrefetch) {
          prefetchAddedCount += added;
        } else {
          scheduleChunkRefresh();
        }
      }
    });
  }

  registerKatexNoteListener();

  init();
  initCorrections();
  if (loader && typeof loader.startBackgroundPrefetch === "function") {
    const alreadyLoaded = typeof loader.isAllLoaded === "function" && loader.isAllLoaded();
    if (!alreadyLoaded) {
      prefetchInFlight = true;
      prefetchAddedCount = 0;
      Promise.resolve(loader.startBackgroundPrefetch()).finally(() => {
        prefetchInFlight = false;
        if (prefetchAddedCount > 0) {
          prefetchAddedCount = 0;
          if (chunkRefreshTimer !== null) {
            clearTimeout(chunkRefreshTimer);
            chunkRefreshTimer = null;
          }
          applyChunkRefresh();
        }
      });
    }
  }
  } // end boot()

  let preBootCancelDeepLink = false;

  function showPreBootDeepLinkLoading() {
    try {
      if (typeof location === "undefined" || typeof URLSearchParams !== "function" || typeof document === "undefined") return;
      const params = new URLSearchParams(location.search || "");
      const hasSet = !!(params.get("set") || "").trim();
      const hasQid = !!(params.get("q") || "").trim();
      if (!hasSet && !hasQid) return;
      const statusEl = document.getElementById("deepLinkLoadingStatus");
      if (statusEl) {
        statusEl.textContent = hasSet ? "正在载入分享题单…" : "正在载入目标题目…";
      }
      document.getElementById("deepLinkLoadingView")?.classList.remove("hidden");
      document.querySelector(".workspace")?.classList.add("right-hidden-by-view");
      document.getElementById("btnDeepLinkHome")?.addEventListener("click", () => {
        preBootCancelDeepLink = true;
      }, { once: true });
    } catch {}
  }

  function startCourseApp() {
    if (window.CourseLoader && typeof window.CourseLoader.createLoader === "function") {
      showPreBootDeepLinkLoading();
      const loader = window.CourseLoader.createLoader({
        storageKey: STORAGE_KEY,
        sessionKey: SESSION_STORAGE_KEY,
        globalKey: course.globalKey,
        dataVersion: course.dataVersion,
      });
      loader.loadInitial()
        .then(data => boot(data, loader))
        .catch(err => {
          const wrap = document.createElement("div");
          wrap.style.cssText = "padding:40px;font-family:sans-serif;text-align:center;";
          const heading = document.createElement("h2");
          heading.textContent = "题库加载失败";
          const detail = document.createElement("p");
          detail.textContent = String(err && err.message ? err.message : err);
          wrap.appendChild(heading);
          wrap.appendChild(detail);
          document.body.replaceChildren(wrap);
        });
    } else {
      boot(window[course.globalKey], null);
    }
  }

  if (
    window.QuizAccessGate &&
    typeof window.QuizAccessGate.isUnlocked === "function" &&
    !window.QuizAccessGate.isUnlocked()
  ) {
    window.QuizAccessGate.whenUnlocked().then(startCourseApp);
  } else {
    startCourseApp();
  }
})();
