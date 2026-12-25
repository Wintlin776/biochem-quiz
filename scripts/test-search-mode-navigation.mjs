import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const appSource = readFileSync(path.join(repoRoot, "app.js"), "utf8");

function createClassList(el) {
  const set = new Set();
  return {
    add(...names) {
      for (const n of names) if (n) set.add(n);
      el._className = [...set].join(" ");
    },
    remove(...names) {
      for (const n of names) set.delete(n);
      el._className = [...set].join(" ");
    },
    toggle(name, force) {
      const next = force === undefined ? !set.has(name) : Boolean(force);
      if (next) set.add(name);
      else set.delete(name);
      el._className = [...set].join(" ");
      return next;
    },
    contains(name) {
      return set.has(name);
    },
    _syncFromString(str) {
      set.clear();
      for (const part of String(str || "").split(/\s+/)) {
        if (part) set.add(part);
      }
      el._className = [...set].join(" ");
    },
  };
}

function matchesSelector(el, selector) {
  if (!el || !selector) return false;
  if (selector.startsWith("[") && selector.endsWith("]")) {
    const attr = selector.slice(1, -1);
    const [name, rawVal] = attr.split("=");
    if (name.startsWith("data-")) {
      const camel = name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      if (!(camel in el.dataset)) return false;
      if (rawVal === undefined) return true;
      return el.dataset[camel] === rawVal.replace(/^["']|["']$/g, "");
    }
    const v = el.getAttribute(name);
    if (v === null) return false;
    return rawVal === undefined ? true : v === rawVal.replace(/^["']|["']$/g, "");
  }
  if (selector.startsWith(".")) return el.classList.contains(selector.slice(1));
  if (selector.startsWith("#")) return el.id === selector.slice(1);
  return el.tagName === selector.toUpperCase();
}

function createHarness(initialMemory = null) {
  const attachedById = new Map();

  function registerTree(node) {
    if (!node) return;
    if (node.id) attachedById.set(node.id, node);
    for (const child of node.children || []) registerTree(child);
  }

  function createElement(tagName = "div", id = "") {
    const listeners = new Map();
    const attributes = new Map();
    const el = {
      tagName: tagName.toUpperCase(),
      _id: id,
      dataset: {},
      style: {},
      children: [],
      childNodes: [],
      parentNode: null,
      _className: "",
      _innerHTML: "",
      textContent: "",
      value: "",
      title: "",
      disabled: false,
      inert: false,
      open: false,
      scrollTop: 0,
      checked: false,
      classList: null,
      get id() {
        return this._id;
      },
      set id(val) {
        this._id = String(val || "");
        if (this._id && this.parentNode) attachedById.set(this._id, this);
      },
      get className() {
        return this._className;
      },
      set className(val) {
        this.classList._syncFromString(val);
      },
      get innerHTML() {
        return this._innerHTML;
      },
      set innerHTML(val) {
        this._innerHTML = String(val ?? "");
        if (this.id === "homeView") {
          this.children = [];
          const homeIds = ["homeLanguage", "homeContinueBtn", "homeReviewBtn", "homeWrongBtn", "homeNotesBtn", "homeExamBtn", "homeExcludedBtn", "homeMaterialsBtn"];
          for (const hid of homeIds) {
            const child = createElement(hid === "homeLanguage" ? "div" : "button", hid);
            this.appendChild(child);
          }
          const ch2Btn = createElement("button");
          ch2Btn.dataset.homeCh = "2";
          this.appendChild(ch2Btn);
          const weakBtn = createElement("button");
          weakBtn.dataset.weakCh = "2";
          this.appendChild(weakBtn);
        }
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatchEvent(event) {
        const ev = {
          type: event.type,
          target: event.target || this,
          currentTarget: this,
          preventDefault() {},
          stopPropagation() {},
          ...event,
        };
        for (const fn of listeners.get(ev.type) || []) fn(ev);
        if (this.parentNode && ev.bubbles !== false) {
          this.parentNode.dispatchEvent({ ...ev, currentTarget: this.parentNode });
        }
      },
      click() {
        this.dispatchEvent({ type: "click", target: this, bubbles: true });
      },
      appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        this.childNodes = this.children;
        registerTree(child);
        return child;
      },
      before(node) {
        if (!this.parentNode) return;
        const idx = this.parentNode.children.indexOf(this);
        node.parentNode = this.parentNode;
        if (idx >= 0) this.parentNode.children.splice(idx, 0, node);
        else this.parentNode.children.push(node);
        this.parentNode.childNodes = this.parentNode.children;
        registerTree(node);
      },
      replaceChildren(...nodes) {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      },
      setAttribute(k, v) {
        attributes.set(k, String(v));
        if (k === "id") this.id = String(v);
        if (k === "class") this.className = String(v);
        if (k.startsWith("data-")) {
          const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          this.dataset[camel] = String(v);
        }
      },
      getAttribute(k) {
        return attributes.has(k) ? attributes.get(k) : null;
      },
      removeAttribute(k) {
        attributes.delete(k);
      },
      focus() {},
      blur() {},
      select() {},
      showModal() {
        this.open = true;
      },
      close() {
        this.open = false;
      },
      scrollIntoView() {},
      closest(selector) {
        let cur = this;
        while (cur) {
          if (matchesSelector(cur, selector)) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
      contains(node) {
        let cur = node;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      querySelector(selector) {
        return this.querySelectorAll(selector)[0] || null;
      },
      querySelectorAll(selector) {
        const out = [];
        const walk = node => {
          for (const child of node.children || []) {
            if (matchesSelector(child, selector)) out.push(child);
            walk(child);
          }
        };
        walk(this);
        return out;
      },
    };
    el.classList = createClassList(el);
    return el;
  }

  const root = createElement("body");
  const workspace = createElement("div");
  workspace.classList.add("workspace");
  const topbar = createElement("header");
  topbar.classList.add("topbar");
  root.appendChild(topbar);
  root.appendChild(workspace);

  const modeBtns = ["practice", "study", "review", "wrong", "bookmark", "notes", "exam", "excluded"].map(m => {
    const b = createElement("button");
    b.classList.add("mode-btn");
    b.dataset.mode = m;
    workspace.appendChild(b);
    return b;
  });

  function mount(id, tag = "div", parent = workspace) {
    if (attachedById.has(id)) return attachedById.get(id);
    const el = createElement(tag, id);
    parent.appendChild(el);
    return el;
  }

  const quizView = mount("quizView", "section");
  mount("stageTitle", "h1", quizView);
  mount("stageMeta", "span", quizView);
  mount("stageProgressFill", "div", quizView);
  mount("filterBar", "div", quizView);
  mount("emptyState", "div", quizView);
  mount("emptyTitle", "h2", attachedById.get("emptyState"));
  mount("emptyDesc", "p", attachedById.get("emptyState"));
  mount("btnEmptyReset", "button", attachedById.get("emptyState"));
  mount("questionCard", "article", quizView);

  for (const id of [
    "homeView", "examSetupView", "examResultView", "materialsView", "navFooter",
    "questionGrid", "chapterTree", "mainStage", "leftSidebar", "rightSidebar",
    "drawerBackdrop", "mcqOptions", "subjectiveArea", "answerPanel", "selfGradeBar",
    "noteEditorWrap", "noteInput", "notePreview", "noteSavedTag", "noteToggleLabel",
    "btnPrev", "btnNext", "btnSubmitMulti", "btnSubmitExam", "btnToggleNav", "btnToggleSheet",
    "statDone", "statGood", "statBad", "statAcc", "sheetCount", "btnStartExam",
    "examTimer", "examTimerWrap", "btnAutoNext", "navProgress", "navCount",
    "qStem", "qImages", "qTypeBadge", "qChapterBadge", "qNumberBadge", "qRecoveredBadge",
    "qStatusPill", "qChapterTagBadge", "groupPromptBanner", "questionLanguage", "sourcePage",
    "answerExplain", "answerKey", "subjectiveAnswer", "btnRevealAnswer", "btnWrongResolve",
    "btnBookmark", "btnTagOutOfScope", "btnTagPoop", "btnToggleNote", "btnGoHome", "btnReviewQueue",
    "btnFontSize", "btnCloudSync", "btnCloseDataModal", "btnSyncNow", "btnCloseLightbox",
    "lightbox", "lightboxImg", "globalSearch", "btnClearSearch", "btnToggleSearch",
    "btnAllChapters", "chapterSelect", "typeSelect", "statusSelect", "btnChOutOfScope", "btnChPoop",
    "btnExportJson", "importJsonInput", "dataModal", "modalFeedback", "dueCountBadge",
    "navDueCount", "navWrongCount", "navBookmarkCount", "navNotesCount", "navExcludedCount",
    "toast", "syncDot", "typeFilters", "excludedTagFilters", "btnResumeHint",
    "chapterTagBar", "notesExportBar", "multiBar", "multiCount", "btnClearNote",
    "examLeaveModal", "examLeaveAnswered", "examLeaveElapsed", "btnCloseExamLeaveModal",
    "btnExamLeaveContinue", "btnExamLeaveSubmit", "btnExamLeaveAbandon",
    "btnImportJson", "btnConfirmImport", "btnCancelImport", "importConfirmBanner",
    "btnResetAll", "btnExportStudy", "studyExportScope", "studyExportFormat", "backupSummary",
    "btnExportNotesMd", "btnExportNotesAnki", "btnKeyboardShortcuts", "ventSection",
    "btnSubjectiveReveal", "btnGradeGood", "btnGradeFuzzy", "btnGradeBad", "btnSaveNote",
    "subjectiveMeta", "answerBox", "mcqAnswerBox", "mcqExplain", "reviewMeta", "btnShowExplain",
    "syncStatusText", "syncMetaText", "syncKeyHint", "btnResetProgress",
  ]) {
    mount(id);
  }
  attachedById.get("btnBookmark").appendChild(createElement("span"));

  const storage = new Map();
  if (initialMemory) {
    storage.set("testcourse_quiz_memory_v1", JSON.stringify(initialMemory));
  }
  const localStorage = {
    getItem: k => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: k => storage.delete(k),
  };

  let nextTimerId = 1;
  const timers = new Map();
  function fakeSetTimeout(fn, delay) {
    const id = nextTimerId++;
    timers.set(id, { fn, delay });
    return id;
  }
  function fakeClearTimeout(id) {
    timers.delete(id);
  }
  function flushTimers() {
    const entries = [...timers.entries()];
    timers.clear();
    for (const [, t] of entries) t.fn();
  }

  const documentElement = createElement("html");
  documentElement.dataset.course = "testcourse";

  const DYNAMIC_IDS = new Set([
    "searchScopeBar",
    "btnSearchScopeCurrent",
    "btnSearchScopeAll",
    "btnExitSearch",
    "btnEmptySearchAll",
    "btnBackToScorecard",
  ]);

  const document = {
    documentElement,
    body: root,
    getElementById(id) {
      if (attachedById.has(id)) return attachedById.get(id);
      if (DYNAMIC_IDS.has(id)) return null;
      return mount(id);
    },
    querySelector(sel) {
      if (sel === ".workspace") return workspace;
      if (sel === ".topbar") return topbar;
      if (sel === ".mode-btn.active") return modeBtns.find(b => b.classList.contains("active")) || null;
      if (sel.startsWith("#")) return attachedById.get(sel.slice(1)) || null;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === ".mode-btn") return modeBtns;
      return [];
    },
    createElement(tag) {
      return createElement(tag);
    },
    createTextNode(text) {
      const n = createElement("#text");
      n.textContent = String(text ?? "");
      return n;
    },
    createDocumentFragment() {
      return createElement("#fragment");
    },
    addEventListener() {},
    removeEventListener() {},
  };

  const questions = [
    {
      id: "ch1-term-1",
      chapter: 1,
      type: "term",
      subType: "名词解释",
      num: 1,
      stem: "蛋白质的一级结构",
      answer: "多肽链中氨基酸的排列顺序",
      explanation: "肽键维系",
    },
    {
      id: "ch1-mcq-2",
      chapter: 1,
      type: "mcq",
      subType: "A1",
      num: 2,
      stem: "蛋白质变性后改变的是",
      options: { A: "空间结构", B: "一级结构" },
      answer: "A",
      explanation: "变性破坏空间结构",
    },
    {
      id: "ch2-mcq-1",
      chapter: 2,
      type: "mcq",
      subType: "A1",
      num: 1,
      stem: "糖酵解的关键酶包括",
      options: { A: "己糖激酶", B: "柠檬酸合酶" },
      answer: "A",
      explanation: "糖酵解发生在胞质",
    },
    {
      id: "ch2-mcq-2",
      chapter: 2,
      type: "mcq",
      subType: "A1",
      num: 2,
      stem: "蛋白质合成的场所是核糖体",
      options: { A: "核糖体", B: "溶酶体" },
      answer: "A",
      explanation: "核糖体负责翻译",
    },
  ];

  const data = {
    meta: { title: "Test Biochem", totalChapters: 2, totalQuestions: questions.length },
    chapters: [
      { chapter: 1, part: 1, partTitle: "第一篇", title: "第一章 蛋白质" },
      { chapter: 2, part: 2, partTitle: "第二篇", title: "第二章 糖代谢" },
    ],
    questions,
  };

  const windowObj = {
    innerWidth: 1440,
    innerHeight: 900,
    location: { protocol: "http:", hostname: "127.0.0.1", pathname: "/biochem.html", search: "", hash: "", href: "http://127.0.0.1/biochem.html" },
    history: { replaceState() {} },
    localStorage,
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    getSelection: () => ({ toString: () => "" }),
    QuizCourses: {
      testcourse: {
        name: "测试课程",
        page: "biochem.html",
        globalKey: "TEST_DATA",
        filters: [
          { key: "all", label: "全部" },
          { key: "mcq", label: "选择题" },
          { key: "term", label: "名词解释" },
        ],
        parts: [{ part: 1, label: "第一篇" }, { part: 2, label: "第二篇" }],
        summary: () => "",
      },
    },
    TEST_DATA: data,
    FocusManager: {
      openModalDialog(dialog) { if (dialog) dialog.open = true; },
      closeModalDialog(dialog) { if (dialog) dialog.open = false; },
      setOverlayDrawerState() {},
      initHeaderOverflowMenus() {},
    },
    LiveAnnouncer: { announce() {} },
    HTMLElement: Object,
  };
  windowObj.window = windowObj;

  const ctx = {
    window: windowObj,
    self: windowObj,
    document,
    localStorage,
    location: windowObj.location,
    navigator: { userAgent: "node-test" },
    console,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    setInterval: () => 1,
    clearInterval() {},
    requestAnimationFrame: fn => fn(),
    URLSearchParams,
    Date,
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    Promise,
    parseInt,
    parseFloat,
    isNaN,
    encodeURIComponent,
    HTMLElement: Object,
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
  };
  vm.createContext(ctx);
  vm.runInContext(appSource, ctx, { filename: "app.js" });

  function typeSearch(query) {
    const input = document.getElementById("globalSearch");
    input.value = query;
    input.dispatchEvent({ type: "input", target: input, bubbles: false });
    flushTimers();
  }

  function clickMode(mode) {
    const btn = modeBtns.find(b => b.dataset.mode === mode);
    assert(btn, `mode button ${mode} should exist`);
    btn.click();
  }

  function getSavedLastSession() {
    flushTimers();
    const raw = storage.get("testcourse_quiz_memory_v1");
    if (!raw) return null;
    return JSON.parse(raw).lastSession || null;
  }

  return {
    document,
    topbar,
    modeBtns,
    typeSearch,
    clickMode,
    flushTimers,
    getSavedLastSession,
    getEl: id => document.getElementById(id),
  };
}

// ---------------------------------------------------------------------------
// 1. Study mode search preserves study mode, keeps answers visible, and shows
//    inline search scope bar with toggle to full book and exit search
// ---------------------------------------------------------------------------
{
  const h = createHarness();
  h.clickMode("study");
  h.getEl("btnAllChapters").click();
  assert(h.modeBtns.find(b => b.dataset.mode === "study").classList.contains("active"), "study mode active");

  h.typeSearch("蛋白质");
  assert(h.modeBtns.find(b => b.dataset.mode === "study").classList.contains("active"), "study mode stays active after search");
  assert.equal(h.getEl("stageTitle").textContent, "背题模式 · 搜索：“蛋白质”");
  assert.equal(h.getEl("stageMeta").textContent, "1 / 3");
  assert(!h.getEl("answerPanel").classList.contains("hidden"), "study mode reference answer remains visible during search");

  const scopeBar = h.getEl("searchScopeBar");
  assert(scopeBar && !scopeBar.classList.contains("hidden"), "inline search scope bar is visible");
  assert.equal(h.getEl("btnSearchScopeCurrent").textContent, "当前范围：背题模式");
  assert(h.getEl("btnSearchScopeCurrent").classList.contains("active"), "current scope pill active");
  assert(!h.getEl("btnSearchScopeAll").classList.contains("hidden"), "full-book toggle visible in study mode");

  // Toggle to full-book search without losing query
  h.getEl("btnSearchScopeAll").click();
  assert.equal(h.getEl("globalSearch").value, "蛋白质");
  assert.equal(h.getEl("stageTitle").textContent, "背题模式 · 全书搜索：“蛋白质”");
  assert(h.getEl("btnSearchScopeAll").classList.contains("active"), "full-book pill active");
  assert(!h.getEl("answerPanel").classList.contains("hidden"), "study mode answer still visible in full-book search");

  // Exit search restores pre-search context
  h.getEl("btnExitSearch").click();
  assert.equal(h.getEl("globalSearch").value, "");
  assert(h.getEl("searchScopeBar").classList.contains("hidden"), "scope bar hidden after exit");
  assert(h.modeBtns.find(b => b.dataset.mode === "study").classList.contains("active"), "study mode restored");
}

// ---------------------------------------------------------------------------
// 2. Collection modes (wrong, bookmark, review) keep collection boundaries,
//    show filter-aware empty states, and support one-click full-book search
// ---------------------------------------------------------------------------
{
  const now = Date.now();
  const h = createHarness({
    version: 1,
    records: {
      "ch1-term-1": { status: "wrong", wrongCount: 1, wrongResolved: false, bookmarked: true, nextReviewAt: now - 1000, note: "一级结构笔记" },
      "ch2-mcq-1": { status: "mastered", wrongCount: 0, wrongResolved: false, bookmarked: false, nextReviewAt: now + 86400000, note: "" },
    },
    lastSession: { mode: "practice", chapter: 1, typeFilter: "all", statusFilter: "all", questionId: "ch1-term-1" },
  });

  for (const [mode, expectedEmptyTitle] of [
    ["wrong", "错题本中暂无匹配题目"],
    ["bookmark", "收藏夹中暂无匹配题目"],
    ["review", "待复习队列中暂无匹配题目"],
  ]) {
    h.clickMode(mode);
    h.typeSearch("蛋白质");
    assert(h.modeBtns.find(b => b.dataset.mode === mode).classList.contains("active"), `${mode} stays active`);
    assert.equal(h.getEl("stageMeta").textContent, "1 / 1", `${mode} search filters only collection matches`);

    // Search a term that exists in the book (糖酵解) but NOT in this collection
    h.typeSearch("糖酵解");
    assert(!h.getEl("emptyState").classList.contains("hidden"), `${mode} shows empty state for non-matching query`);
    assert.equal(h.getEl("emptyTitle").textContent, expectedEmptyTitle);
    assert(!h.getEl("btnEmptyReset").classList.contains("hidden"), "primary reset button visible");
    const searchAllBtn = h.getEl("btnEmptySearchAll");
    assert(searchAllBtn && !searchAllBtn.classList.contains("hidden"), "secondary full-book search button visible");

    // Clicking 在全书中搜索 expands search to full book without losing query
    searchAllBtn.click();
    assert.equal(h.getEl("globalSearch").value, "糖酵解");
    assert(h.getEl("emptyState").classList.contains("hidden"), "full-book match found");
    assert.equal(h.getEl("stageMeta").textContent, "1 / 1");
    assert.equal(h.getEl("stageTitle").textContent, "全书搜索：“糖酵解”");

    // Switching back to current scope pill returns to collection boundary
    h.getEl("btnSearchScopeCurrent").click();
    assert(!h.getEl("emptyState").classList.contains("hidden"), "returns to collection empty state");
    h.getEl("btnExitSearch").click();
  }
}

// ---------------------------------------------------------------------------
// 3. Deliberate navigation clears searchQuery, preSearchContext, topbar UI,
//    resumes persistLastSession(), and prevents teleporting on clear
// ---------------------------------------------------------------------------
{
  const h = createHarness();
  // Start in study mode chapter 1
  h.clickMode("study");
  h.topbar.classList.add("search-open");
  h.typeSearch("蛋白质");
  assert.equal(h.getEl("globalSearch").value, "蛋白质");
  assert(!h.getEl("btnResumeHint").classList.contains("hidden"), "resume hint shown during search");

  // Navigate to Chapter 2 via chapterSelect (calls selectChapter)
  const chSel = h.getEl("chapterSelect");
  chSel.value = "2";
  chSel.dispatchEvent({ type: "change", target: chSel, bubbles: false });

  assert.equal(h.getEl("globalSearch").value, "", "selectChapter clears #globalSearch");
  assert(!h.topbar.classList.contains("search-open"), "selectChapter collapses topbar search");
  assert(!h.getEl("btnToggleSearch").classList.contains("has-query"), "has-query indicator cleared");
  assert(h.getEl("btnResumeHint").classList.contains("hidden"), "resume hint hidden after navigation");
  assert(h.getEl("searchScopeBar").classList.contains("hidden"), "scope bar hidden after navigation");
  assert.equal(h.getSavedLastSession()?.chapter, 2, "persistLastSession() saves chapter 2 after navigation");

  // Clicking clear search now must NOT teleport back to chapter 1
  h.getEl("btnClearSearch").click();
  assert.equal(h.getSavedLastSession()?.chapter, 2, "clearing search after navigation does not teleport");

  // Navigate via switchMode while searching
  h.topbar.classList.add("search-open");
  h.typeSearch("糖酵解");
  h.clickMode("practice");
  assert.equal(h.getEl("globalSearch").value, "", "switchMode clears search");
  assert(!h.topbar.classList.contains("search-open"), "switchMode collapses topbar search");
  assert.equal(h.getSavedLastSession()?.mode, "practice", "persistLastSession() saves new mode");

  // Navigate via #btnGoHome while searching
  h.topbar.classList.add("search-open");
  h.typeSearch("蛋白质");
  h.getEl("btnGoHome").click();
  assert.equal(h.getEl("globalSearch").value, "", "btnGoHome clears search");
  assert(!h.topbar.classList.contains("search-open"), "btnGoHome collapses topbar search");
  assert(!h.getEl("homeView").classList.contains("hidden"), "homeView is visible");

  // Searching from home switches to practice full-book search; clicking home CTA clears search
  h.typeSearch("蛋白质");
  assert(h.modeBtns.find(b => b.dataset.mode === "practice").classList.contains("active"), "search from home uses practice mode");
  assert.equal(h.getEl("stageTitle").textContent, "全书搜索：“蛋白质”");
  assert.equal(h.getEl("stageMeta").textContent, "1 / 3");
  h.getEl("btnGoHome").click();
  h.typeSearch("糖酵解");
  h.getEl("btnGoHome").click();
  // Simulate active search while on home (e.g., programmatic or CTA click)
  const homeChBtn = h.getEl("homeView").querySelector("[data-home-ch]");
  assert(homeChBtn, "home chapter CTA exists");
  homeChBtn.click();
  assert.equal(h.getEl("globalSearch").value, "", "home chapter CTA keeps search cleared");
  assert.equal(h.getSavedLastSession()?.chapter, 2, "home chapter CTA persists chapter 2");
}

console.log("OK: search preserves active mode & collection scope, inline scope bar toggles cleanly, navigation clears search & resumes persistLastSession, and empty states are filter-aware");
