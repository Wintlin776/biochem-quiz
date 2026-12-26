import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const utilsSource = readFileSync(path.join(repoRoot, "utils.js"), "utf8");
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

function parseButtonChildren(html, parent) {
  const nodes = [];
  const re = /<button\b([^>]*)>([\s\S]*?)<\/button>/g;
  let match;
  while ((match = re.exec(html)) !== null) {
    const attrs = match[1];
    const text = match[2];
    const btn = createElement("button");
    btn.parentNode = parent;
    btn.textContent = text;
    const attrRe = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
    let am;
    while ((am = attrRe.exec(attrs)) !== null) {
      const [, k, v] = am;
      if (k === "class") btn.className = v;
      else if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        btn.dataset[camel] = v;
      } else {
        btn.setAttribute(k, v);
      }
    }
    nodes.push(btn);
  }
  return nodes;
}

function parseOptionChildren(html, parent) {
  const nodes = [];
  const re = /<div\b([^>]*data-opt="[^"]*"[^>]*)>/g;
  let match;
  while ((match = re.exec(html)) !== null) {
    const attrs = match[1];
    const div = createElement("div");
    div.parentNode = parent;
    const attrRe = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
    let am;
    while ((am = attrRe.exec(attrs)) !== null) {
      const [, k, v] = am;
      if (k === "class") div.className = v;
      else if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        div.dataset[camel] = v;
      } else {
        div.setAttribute(k, v);
      }
    }
    nodes.push(div);
  }
  return nodes;
}

function parseChapterTreeChildren(html, parent) {
  const nodes = [];
  const re = /<button\b([^>]*class="ch-item[^"]*"[^>]*)>([\s\S]*?)<\/button>/g;
  let match;
  while ((match = re.exec(html)) !== null) {
    const attrs = match[1];
    const body = match[2];
    const btn = createElement("button");
    btn.parentNode = parent;
    const attrRe = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
    let am;
    while ((am = attrRe.exec(attrs)) !== null) {
      const [, k, v] = am;
      if (k === "class") btn.className = v;
      else if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        btn.dataset[camel] = v;
      } else {
        btn.setAttribute(k, v);
      }
    }
    const ratioMatch = /<span class="ch-ratio">([^<]*)<\/span>/.exec(body);
    if (ratioMatch) {
      const ratio = createElement("span");
      ratio.className = "ch-ratio";
      ratio.textContent = ratioMatch[1];
      btn.appendChild(ratio);
    }
    const fillMatch = /<div class="ch-bar-fill" style="width:([^"]*)">/.exec(body);
    if (fillMatch) {
      const fill = createElement("div");
      fill.className = "ch-bar-fill";
      fill.style.width = fillMatch[1];
      btn.appendChild(fill);
    }
    nodes.push(btn);
  }
  return nodes;
}

function createElement(tagName = "div", id = "") {
  const listeners = new Map();
  const attributes = new Map();
  const el = {
    tagName: tagName.toUpperCase(),
    id,
    dataset: {},
    style: {},
    children: [],
    childNodes: [],
    parentNode: null,
    _className: "",
    _innerHTML: "",
    _innerHTMLWrites: 0,
    textContent: "",
    value: "",
    disabled: false,
    inert: false,
    open: false,
    scrollTop: 0,
    checked: false,
    classList: null,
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
      this._innerHTMLWrites++;
      this._innerHTML = String(val ?? "");
      if (this.id === "questionGrid") {
        this.children = parseButtonChildren(this._innerHTML, this);
        this.childNodes = this.children;
      } else if (this.id === "mcqOptions") {
        this.children = parseOptionChildren(this._innerHTML, this);
        this.childNodes = this.children;
      } else if (this.id === "chapterTree") {
        this.children = parseChapterTreeChildren(this._innerHTML, this);
        this.childNodes = this.children;
      } else if (this._innerHTML === "") {
        this.children = [];
        this.childNodes = [];
      }
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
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
      const list = listeners.get(ev.type) || [];
      for (const fn of list) fn(ev);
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
      return child;
    },
    replaceChildren(...nodes) {
      this.children = [];
      for (const n of nodes) {
        n.parentNode = this;
        this.children.push(n);
      }
      this.childNodes = this.children;
    },
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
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
    getBoundingClientRect() {
      return { top: 0, bottom: 20, left: 0, right: 20, width: 20, height: 20 };
    },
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

function matchesSelector(el, selector) {
  if (!el || !selector) return false;
  const parts = selector.match(/(\.[a-zA-Z0-9_-]+|#[a-zA-Z0-9_-]+|\[[^\]]+\]|[a-zA-Z][a-zA-Z0-9_-]*)/g);
  if (!parts || parts.join("") !== selector) return false;
  for (const part of parts) {
    if (part.startsWith("[") && part.endsWith("]")) {
      const attr = part.slice(1, -1);
      const [name, rawVal] = attr.split("=");
      if (name.startsWith("data-")) {
        const camel = name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        if (!(camel in el.dataset)) return false;
        if (rawVal !== undefined && el.dataset[camel] !== rawVal.replace(/^["']|["']$/g, "")) return false;
      } else {
        const v = el.getAttribute(name);
        if (v === null) return false;
        if (rawVal !== undefined && v !== rawVal.replace(/^["']|["']$/g, "")) return false;
      }
    } else if (part.startsWith(".")) {
      if (!el.classList.contains(part.slice(1))) return false;
    } else if (part.startsWith("#")) {
      if (el.id !== part.slice(1)) return false;
    } else {
      if (el.tagName !== part.toUpperCase()) return false;
    }
  }
  return true;
}

function createHarness(opts = {}) {
  const byId = new Map();
  function ensureEl(id, tag = "div") {
    if (!byId.has(id)) {
      byId.set(id, createElement(tag, id));
    }
    return byId.get(id);
  }

  const workspace = createElement("div");
  workspace.classList.add("workspace");
  const topbar = createElement("header");
  topbar.classList.add("topbar");

  const modeBtns = ["practice", "study", "review", "wrong", "bookmark", "exam", "excluded", "materials"].map(m => {
    const b = createElement("button");
    b.classList.add("mode-btn");
    b.dataset.mode = m;
    return b;
  });

  // Pre-create key elements that app.js reads
  for (const id of [
    "homeView", "examSetupView", "examResultView", "materialsView", "quizView", "navFooter",
    "questionGrid", "chapterTree", "mainStage", "leftSidebar", "rightSidebar",
    "drawerBackdrop", "mcqOptions", "subjectiveArea", "answerPanel", "selfGradeBar",
    "noteEditorWrap", "noteInput", "notePreview", "noteSavedTag", "noteToggleLabel",
    "btnPrev", "btnNext", "btnSubmitMulti", "btnSubmitExam", "btnToggleNav", "btnToggleSheet",
    "statDone", "statGood", "statBad", "statAcc", "sheetCount", "btnStartExam",
    "examTimer", "examBanner", "btnAutoNext", "navProgress", "qStem", "qHeaderMeta",
    "qNumBadge", "qTypeBadge", "qChapterBadge", "qSourcePage", "qLangBar", "qStemImg",
    "answerExplain", "answerKey", "btnRevealAnswer", "btnWrongResolve", "btnBookmark",
    "btnTagOutOfScope", "btnTagPoop", "btnToggleNote", "btnGoHome", "btnReviewQueue",
    "btnFontSize", "btnTheme", "btnCloudSync", "btnDataMenu", "btnCloseDataModal",
    "btnSyncNow", "btnCloseLightbox", "lightbox", "lightboxImg", "globalSearch",
    "btnClearSearch", "btnToggleSearch", "btnAllChapters", "chapterSelect", "typeSelect",
    "statusSelect", "btnChOutOfScope", "btnChPoop", "btnEmptyReset", "btnExportJson",
    "importJsonInput", "dataModal", "modalFeedback", "dueCountBadge", "navDueCount",
    "navWrongCount", "navBookmarkCount", "navExcludedCount", "emptyState", "questionCard",
    "examTimerVal", "toast", "syncDot", "courseSwitcher", "mobileChapterBar",
    "typeFilters", "excludedTagFilters", "chapterActionBar", "examCount", "examScope",
    "examDuration", "examIncludeSubj", "mcqArea", "multiHint", "sheetLegendPending",
    "examLeaveModal", "examLeaveModalTitle", "examLeaveAnswered", "examLeaveElapsed",
    "btnCloseExamLeaveModal", "btnExamLeaveAbandon", "btnExamLeaveSubmit", "btnExamLeaveContinue"
  ]) {
    ensureEl(id);
  }
  ensureEl("btnBookmark").appendChild(createElement("span"));

  const examLeaveModal = ensureEl("examLeaveModal", "dialog");
  const examLeaveSummary = createElement("div");
  examLeaveSummary.className = "exam-leave-summary";
  const examLeaveAnsWrap = createElement("span");
  const examLeaveAnsLabel = { nodeType: 3, textContent: "已作答 " };
  examLeaveAnsWrap.firstChild = examLeaveAnsLabel;
  examLeaveAnsWrap.appendChild(ensureEl("examLeaveAnswered", "strong"));
  examLeaveSummary.appendChild(examLeaveAnsWrap);
  const examLeaveElapsedWrap = createElement("span");
  examLeaveElapsedWrap.appendChild(ensureEl("examLeaveElapsed", "strong"));
  examLeaveSummary.appendChild(examLeaveElapsedWrap);
  const examLeaveDesc = createElement("p");
  examLeaveDesc.className = "exam-leave-desc";
  examLeaveModal.appendChild(ensureEl("examLeaveModalTitle", "h2"));
  examLeaveModal.appendChild(examLeaveSummary);
  examLeaveModal.appendChild(examLeaveDesc);
  examLeaveModal.appendChild(ensureEl("btnExamLeaveAbandon", "button"));
  examLeaveModal.appendChild(ensureEl("btnExamLeaveSubmit", "button"));
  examLeaveModal.appendChild(ensureEl("btnExamLeaveContinue", "button"));

  const selfGradeBar = ensureEl("selfGradeBar");
  for (const grade of ["mastered", "fuzzy", "unmastered"]) {
    const btn = createElement("button");
    btn.dataset.grade = grade;
    selfGradeBar.appendChild(btn);
  }

  // Wire examSetupView so #btnStartExam is findable when exam setup renders
  const examSetupView = ensureEl("examSetupView");
  const origExamSetupSetter = Object.getOwnPropertyDescriptor(examSetupView, "innerHTML").set;
  Object.defineProperty(examSetupView, "innerHTML", {
    get() {
      return this._innerHTML;
    },
    set(v) {
      origExamSetupSetter.call(this, v);
      // Ensure #btnStartExam exists cleanly for re-binding
      const btn = ensureEl("btnStartExam", "button");
      btn.parentNode = examSetupView;
      examSetupView.children = [btn];
    },
  });

  // Track timers so we can verify cancelAutoNext()
  let nextTimerId = 1;
  const activeTimers = new Map();
  function fakeSetTimeout(fn, delay) {
    const id = nextTimerId++;
    activeTimers.set(id, { fn, delay });
    return id;
  }
  function fakeClearTimeout(id) {
    activeTimers.delete(id);
  }

  const storage = new Map();
  const localStorage = {
    getItem: k => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: k => storage.delete(k),
  };

  const documentElement = createElement("html");
  documentElement.dataset.course = "testcourse";

  const document = {
    documentElement,
    body: createElement("body"),
    getElementById(id) {
      if (id === "examLeaveSubjective") return byId.get(id) || examLeaveSummary.querySelector("#examLeaveSubjective");
      return ensureEl(id);
    },
    querySelector(sel) {
      if (sel === ".workspace") return workspace;
      if (sel === ".topbar") return topbar;
      if (sel === ".mode-btn.active") return modeBtns.find(b => b.classList.contains("active")) || null;
      if (sel.startsWith("#")) return ensureEl(sel.slice(1));
      return null;
    },
    querySelectorAll(sel) {
      if (sel === ".mode-btn") return modeBtns;
      if (sel === "#typeFilters .chip") return [];
      if (sel === "#excludedTagFilters .chip") return [];
      return [];
    },
    createElement(tag) {
      return createElement(tag);
    },
    createDocumentFragment() {
      return createElement("#fragment");
    },
    addEventListener() {},
    removeEventListener() {},
  };

  const questions = opts.questions || [
    {
      id: "ch1-a1-1",
      chapter: 1,
      type: "mcq",
      subType: "A1",
      num: 1,
      stem: "Question 1 (A1)",
      options: { A: "Opt A", B: "Opt B", C: "Opt C", D: "Opt D" },
      answer: "A",
      explanation: "Exp 1",
    },
    {
      id: "ch1-x-2",
      chapter: 1,
      type: "mcq",
      subType: "X",
      num: 2,
      stem: "Question 2 (X multi-select)",
      options: { A: "Opt A", B: "Opt B", C: "Opt C", D: "Opt D" },
      answer: "AC",
      explanation: "Exp 2",
    },
    {
      id: "ch1-a1-3",
      chapter: 1,
      type: "mcq",
      subType: "A1",
      num: 3,
      stem: "Question 3 (A1)",
      options: { A: "Opt A", B: "Opt B", C: "Opt C", D: "Opt D" },
      answer: "B",
      explanation: "Exp 3",
    },
    {
      id: "ch1-x-4",
      chapter: 1,
      type: "mcq",
      subType: "X",
      num: 4,
      stem: "Question 4 (X multi-select)",
      options: { A: "Opt A", B: "Opt B", C: "Opt C", D: "Opt D" },
      answer: "BD",
      explanation: "Exp 4",
    },
  ];

  const chapters = opts.chapters || [{ chapter: 1, part: 1, partTitle: "Part 1", title: "Chapter 1" }];
  const data = {
    meta: { title: "Test", totalChapters: chapters.length, totalQuestions: questions.length },
    chapters,
    questions,
  };

  const windowListeners = new Map();
  const windowObj = {
    innerWidth: 1440,
    innerHeight: 900,
    location: { protocol: "file:", href: "file:///test.html", pathname: "/test.html" },
    localStorage,
    QuizCourses: {
      testcourse: {
        name: "Test Course",
        page: "biochem.html",
        globalKey: "TEST_DATA",
        filters: [],
        parts: [{ part: 1, label: "Part 1" }],
        summary: () => "",
      },
    },
    TEST_DATA: data,
    CourseLoader: opts.courseLoader || undefined,
    FocusManager: {
      modalOpens: [],
      setOverlayDrawerState() {},
      openModalDialog(dialog, opener, initialFocus) {
        if (dialog) dialog.open = true;
        this.modalOpens.push({ dialog, opener, initialFocus });
      },
      closeModalDialog(dialog) {
        if (dialog) dialog.open = false;
      },
    },
    getSelection: () => ({ toString: () => "" }),
    confirmCalls: 0,
    confirm() {
      this.confirmCalls++;
      return true;
    },
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = windowListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(event) {
      const list = windowListeners.get(event.type) || [];
      for (const fn of list) fn(event);
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    setInterval: () => 999,
    clearInterval() {},
    requestAnimationFrame: fn => fn(),
  };

  const context = vm.createContext({
    window: windowObj,
    self: windowObj,
    document,
    localStorage,
    location: windowObj.location,
    navigator: { userAgent: "node-test" },
    HTMLElement: Object,
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    setInterval: windowObj.setInterval,
    clearInterval: windowObj.clearInterval,
    requestAnimationFrame: windowObj.requestAnimationFrame,
    console,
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
    decodeURIComponent,
  });

  const perfCounts = {
    computeGlobalStats: 0,
    computeChapterStats: 0,
    updateRightSheetStats: 0,
  };
  const getRecCounter = { calls: 0 };
  let sourceToRun = appSource;
  if (opts.instrument) {
    sourceToRun = appSource
      .replace("function getRec(qid) {", "function getRec(qid) { globalThis.__getRecCounter.calls++;")
      .replace("function computeGlobalStats() {", "function computeGlobalStats() { globalThis.__perfCounts.computeGlobalStats++;")
      .replace("function computeChapterStats(chNum) {", "function computeChapterStats(chNum) { globalThis.__perfCounts.computeChapterStats++;")
      .replace("function updateRightSheetStats(list, examActive) {", "function updateRightSheetStats(list, examActive) { globalThis.__perfCounts.updateRightSheetStats++;")
      .replace("init();", "globalThis.__testHooks = { getRec, ensureRec, getChapterTag, computeGlobalStats, computeChapterStats, computeDashboardSnapshot, updateRightSheetStats, renderRightSheet, render, renderChapterTree, updateSidebarCounters, applyChunkRefresh, getCacheState: () => ({ global: cachedGlobalStats, chapters: cachedChapterStats }), state, memory }; init();");
    context.__perfCounts = perfCounts;
    context.__getRecCounter = getRecCounter;
  }

  vm.runInContext(utilsSource, context, { filename: "utils.js" });
  vm.runInContext(sourceToRun, context, { filename: "app.js" });
  if (!opts.skipInitialAllChapters) {
    document.getElementById("btnAllChapters").click();
  }

  return {
    window: windowObj,
    document,
    workspace,
    modeBtns,
    activeTimers,
    perfCounts,
    getRecCounter,
    get hooks() { return context.__testHooks || null; },
    $: id => document.getElementById(id),
  };
}

// ---------------------------------------------------------------------------
// Test 1: #questionGrid click in quiz view preserves button nodes, updates
//         .current, cancels auto-next, and resets mainStage.scrollTop
// ---------------------------------------------------------------------------
{
  const h = createHarness();
  const grid = h.$("questionGrid");
  assert.equal(grid.children.length, 4, "Initial grid should render 4 cells");

  const originalButtons = [...grid.children];
  const writesBefore = grid._innerHTMLWrites;

  // Answer Q1 correctly to schedule an auto-next timer (650ms)
  const optA = h.$("mcqOptions").children[0];
  assert.ok(optA, "Option A should exist on Q1");
  optA.click();
  assert.ok(h.activeTimers.size > 0, "Correct answer should schedule auto-next timer");

  h.$("mainStage").scrollTop = 240;

  // Click cell 2 (index 2, Q3)
  grid.children[2].click();

  assert.equal(
    grid._innerHTMLWrites,
    writesBefore,
    "#questionGrid click in quiz view must NOT replace grid.innerHTML"
  );
  assert.equal(grid.children.length, 4);
  for (let i = 0; i < 4; i++) {
    assert.strictEqual(
      grid.children[i],
      originalButtons[i],
      `Button node at index ${i} must be preserved across #questionGrid click`
    );
  }
  assert.equal(grid.children[0].classList.contains("current"), false, "Previous cell should lose .current");
  assert.equal(grid.children[2].classList.contains("current"), true, "Clicked cell should gain .current");
  assert.equal(h.$("mainStage").scrollTop, 0, "mainStage.scrollTop must reset to 0");
  // Auto-next timer (650ms) should have been cancelled by cancelAutoNext()
  const hasAutoNext = [...h.activeTimers.values()].some(t => t.delay === 650);
  assert.equal(hasAutoNext, false, "#questionGrid click must cancel pending auto-next timer");
}

// ---------------------------------------------------------------------------
// Test 2: #questionGrid click on mobile width (<= 1120) with drawer open
//         updates .current incrementally before closing drawer
// ---------------------------------------------------------------------------
{
  const h = createHarness();
  h.window.innerWidth = 390;
  h.workspace.classList.add("right-open");

  const grid = h.$("questionGrid");
  const originalButtons = [...grid.children];
  const writesBefore = grid._innerHTMLWrites;

  grid.children[1].click();

  assert.equal(
    grid._innerHTMLWrites,
    writesBefore,
    "Mobile #questionGrid click in quiz view must NOT replace grid.innerHTML"
  );
  for (let i = 0; i < originalButtons.length; i++) {
    assert.strictEqual(grid.children[i], originalButtons[i]);
  }
  assert.equal(grid.children[1].classList.contains("current"), true, "Clicked cell must have .current on mobile");
  assert.equal(h.workspace.classList.contains("right-open"), false, "Mobile right drawer must close after cell click");
}

// ---------------------------------------------------------------------------
// Test 3: Multi-select (X-type) option toggle in practice mode preserves
//         existing #questionGrid button nodes
// ---------------------------------------------------------------------------
{
  const h = createHarness();
  const grid = h.$("questionGrid");
  // Navigate to Q2 (index 1, subType X)
  grid.children[1].click();

  const originalButtons = [...grid.children];
  const writesBefore = grid._innerHTMLWrites;

  // Toggle option A and then option C on X-type question
  h.$("mcqOptions").children[0].click();
  h.$("mcqOptions").children[2].click();

  assert.equal(
    grid._innerHTMLWrites,
    writesBefore,
    "Multi-select (X) option toggle must NOT replace grid.innerHTML"
  );
  for (let i = 0; i < originalButtons.length; i++) {
    assert.strictEqual(
      grid.children[i],
      originalButtons[i],
      `Button node at index ${i} must be preserved during multi-select toggle`
    );
  }
}

// ---------------------------------------------------------------------------
// Test 4: Active exam option clicks (A1 and X) preserve existing #questionGrid
//         button nodes and update .selected + #statDone, and examResult grid
//         click transitions back to quiz view
// ---------------------------------------------------------------------------
{
  const h = createHarness();
  // Enter exam setup and start exam
  const examModeBtn = h.modeBtns.find(b => b.dataset.mode === "exam");
  examModeBtn.click();
  h.$("btnStartExam").click();

  const grid = h.$("questionGrid");
  assert.equal(grid.children.length, 4, "Exam should render 4 cells");

  const originalButtons = [...grid.children];
  const writesBefore = grid._innerHTMLWrites;

  // Click an option on the first exam question (could be A1 or X)
  const firstOpt = h.$("mcqOptions").children[0];
  assert.ok(firstOpt, "First exam question should have option buttons");
  firstOpt.click();

  assert.equal(
    grid._innerHTMLWrites,
    writesBefore,
    "Active exam option click must NOT replace grid.innerHTML"
  );
  for (let i = 0; i < originalButtons.length; i++) {
    assert.strictEqual(
      grid.children[i],
      originalButtons[i],
      `Button node at index ${i} must be preserved during active exam option click`
    );
  }
  assert.equal(grid.children[0].classList.contains("selected"), true, "Answered exam cell should have .selected");
  assert.equal(String(h.$("statDone").textContent), "1", "#statDone should reflect 1 answered exam question");

  // Also test navigating to every other cell in exam and clicking an option (covers both A1 and X)
  for (let idx = 1; idx < 4; idx++) {
    grid.children[idx].click();
    h.$("mcqOptions").children[0].click();
  }
  assert.equal(
    grid._innerHTMLWrites,
    writesBefore,
    "Subsequent exam grid clicks and option clicks (A1 & X) must NOT replace grid.innerHTML"
  );
  assert.equal(String(h.$("statDone").textContent), "4", "#statDone should reflect all 4 answered exam questions");

  // Submit exam -> enters examResult view
  h.$("btnSubmitExam").click();
  assert.equal(h.$("examResultView").classList.contains("hidden"), false, "examResultView should be visible after submit");
  assert.equal(h.$("quizView").classList.contains("hidden"), true, "quizView should be hidden in examResult view");

  // Clicking a cell in #questionGrid from examResult must switch back to quiz view
  grid.children[2].click();
  assert.equal(h.$("examResultView").classList.contains("hidden"), true, "examResultView should hide after grid click");
  assert.equal(h.$("quizView").classList.contains("hidden"), false, "quizView should appear after grid click from examResult");
  assert.equal(h.$("navFooter").classList.contains("hidden"), false, "navFooter should appear after grid click from examResult");
}

function snapshotUiStats(h, chapterNums) {
  const tree = h.$("chapterTree");
  const chapters = {};
  for (const ch of chapterNums) {
    const btn = tree.querySelector(`.ch-item[data-chapter="${ch}"]`);
    const ratio = btn?.querySelector(".ch-ratio")?.textContent ?? null;
    const width = btn?.querySelector(".ch-bar-fill")?.style.width ?? null;
    chapters[ch] = { ratio, width };
  }
  return {
    due: String(h.$("navDueCount").textContent),
    dueBadge: String(h.$("dueCountBadge").textContent),
    wrong: String(h.$("navWrongCount").textContent),
    bookmark: String(h.$("navBookmarkCount").textContent),
    excluded: String(h.$("navExcludedCount").textContent),
    statDone: String(h.$("statDone").textContent),
    statGood: String(h.$("statGood").textContent),
    statBad: String(h.$("statBad").textContent),
    statAcc: String(h.$("statAcc").textContent),
    chapters,
  };
}

function assertMatchesFullRecompute(h, chapterNums, label) {
  const incremental = snapshotUiStats(h, chapterNums);
  const fullGlobal = h.hooks.computeGlobalStats();
  assert.equal(incremental.due, String(fullGlobal.due), `${label}: navDueCount must match full recompute`);
  assert.equal(incremental.dueBadge, String(fullGlobal.due), `${label}: dueCountBadge must match full recompute`);
  assert.equal(incremental.wrong, String(fullGlobal.wrongBook), `${label}: navWrongCount must match full recompute`);
  assert.equal(incremental.bookmark, String(fullGlobal.bookmarks), `${label}: navBookmarkCount must match full recompute`);
  assert.equal(incremental.excluded, String(fullGlobal.excluded), `${label}: navExcludedCount must match full recompute`);

  for (const ch of chapterNums) {
    const cs = h.hooks.computeChapterStats(ch);
    const pct = cs.total ? Math.round((cs.done / cs.total) * 100) : 0;
    if (incremental.chapters[ch].ratio !== null) {
      assert.equal(incremental.chapters[ch].ratio, `${cs.done}/${cs.total}`, `${label}: ch${ch} ratio must match full recompute`);
    }
    assert.equal(incremental.chapters[ch].width, `${pct}%`, `${label}: ch${ch} bar width must match full recompute`);
  }

  // Verify right-sheet stats match full updateRightSheetStats scan
  const examActive = h.hooks.state.mode === "exam" && h.hooks.state.exam.active;
  h.hooks.updateRightSheetStats(h.hooks.state.list, examActive);
  assert.equal(incremental.statDone, String(h.$("statDone").textContent), `${label}: statDone must match full recompute`);
  assert.equal(incremental.statGood, String(h.$("statGood").textContent), `${label}: statGood must match full recompute`);
  assert.equal(incremental.statBad, String(h.$("statBad").textContent), `${label}: statBad must match full recompute`);
  assert.equal(incremental.statAcc, String(h.$("statAcc").textContent), `${label}: statAcc must match full recompute`);
}

function resetPerfCounts(h) {
  h.perfCounts.computeGlobalStats = 0;
  h.perfCounts.computeChapterStats = 0;
  h.perfCounts.updateRightSheetStats = 0;
}

const multiChapterFixture = {
  chapters: [
    { chapter: 1, part: 1, partTitle: "Part 1", title: "Chapter 1" },
    { chapter: 2, part: 1, partTitle: "Part 1", title: "Chapter 2" },
  ],
  questions: [
    {
      id: "ch1-mcq-1",
      chapter: 1,
      type: "mcq",
      subType: "A1",
      num: 1,
      stem: "Ch1 MCQ 1",
      options: { A: "A", B: "B", C: "C", D: "D" },
      answer: "A",
      explanation: "Exp",
    },
    {
      id: "ch1-mcq-2",
      chapter: 1,
      type: "mcq",
      subType: "A1",
      num: 2,
      stem: "Ch1 MCQ 2",
      options: { A: "A", B: "B", C: "C", D: "D" },
      answer: "B",
      explanation: "Exp",
    },
    {
      id: "ch1-subj-3",
      chapter: 1,
      type: "short",
      subType: "简答题",
      num: 3,
      stem: "Ch1 Subjective 3",
      answer: "Ref answer",
      explanation: "Exp",
    },
    {
      id: "ch2-mcq-1",
      chapter: 2,
      type: "mcq",
      subType: "A1",
      num: 1,
      stem: "Ch2 MCQ 1",
      options: { A: "A", B: "B", C: "C", D: "D" },
      answer: "C",
      explanation: "Exp",
    },
    {
      id: "ch2-subj-2",
      chapter: 2,
      type: "short",
      subType: "简答题",
      num: 2,
      stem: "Ch2 Subjective 2",
      answer: "Ref answer 2",
      explanation: "Exp",
    },
  ],
};

// ---------------------------------------------------------------------------
// Test 5: Practice MCQ answers and subjective self-grade transitions update
//         global, chapter, and right-sheet stats in O(1) without rebuilding
//         #chapterTree or #questionGrid
// ---------------------------------------------------------------------------
{
  const h = createHarness({ ...multiChapterFixture, instrument: true });
  const grid = h.$("questionGrid");
  const tree = h.$("chapterTree");
  const ch1Btn = tree.querySelector('.ch-item[data-chapter="1"]');
  const ch2Btn = tree.querySelector('.ch-item[data-chapter="2"]');
  assert.ok(ch1Btn && ch2Btn, "Both chapter buttons should exist");

  const treeWritesBefore = tree._innerHTMLWrites;
  const gridWritesBefore = grid._innerHTMLWrites;

  // Answer Ch1 Q1 correctly (option A)
  resetPerfCounts(h);
  h.$("mcqOptions").children[0].click();
  assert.equal(tree._innerHTMLWrites, treeWritesBefore, "MCQ correct answer must NOT rebuild #chapterTree");
  assert.equal(grid._innerHTMLWrites, gridWritesBefore, "MCQ correct answer must NOT rebuild #questionGrid");
  assert.deepEqual(h.perfCounts, { computeGlobalStats: 0, computeChapterStats: 0, updateRightSheetStats: 0 });
  assertMatchesFullRecompute(h, [1, 2], "after Ch1 MCQ correct");

  // Answer Ch1 Q2 wrongly (option A, correct is B)
  grid.children[1].click();
  resetPerfCounts(h);
  h.$("mcqOptions").children[0].click();
  assert.equal(tree._innerHTMLWrites, treeWritesBefore, "MCQ wrong answer must NOT rebuild #chapterTree");
  assert.equal(grid._innerHTMLWrites, gridWritesBefore, "MCQ wrong answer must NOT rebuild #questionGrid");
  assert.deepEqual(h.perfCounts, { computeGlobalStats: 0, computeChapterStats: 0, updateRightSheetStats: 0 });
  assertMatchesFullRecompute(h, [1, 2], "after Ch1 MCQ wrong");

  // Self-grade Ch1 Q3 through unseen -> unmastered -> fuzzy -> mastered
  grid.children[2].click();
  const [btnMastered, btnFuzzy, btnUnmastered] = h.$("selfGradeBar").children;
  for (const [step, btn] of [
    ["unseen -> unmastered", btnUnmastered],
    ["unmastered -> fuzzy", btnFuzzy],
    ["fuzzy -> mastered", btnMastered],
  ]) {
    resetPerfCounts(h);
    btn.click();
    assert.equal(tree._innerHTMLWrites, treeWritesBefore, `Self-grade (${step}) must NOT rebuild #chapterTree`);
    assert.equal(grid._innerHTMLWrites, gridWritesBefore, `Self-grade (${step}) must NOT rebuild #questionGrid`);
    assert.deepEqual(h.perfCounts, { computeGlobalStats: 0, computeChapterStats: 0, updateRightSheetStats: 0 }, `Self-grade (${step}) must avoid full scans`);
    assertMatchesFullRecompute(h, [1, 2], `after self-grade ${step}`);
  }
  assert.strictEqual(tree.querySelector('.ch-item[data-chapter="1"]'), ch1Btn, "Chapter 1 button node must be preserved");
  assert.strictEqual(tree.querySelector('.ch-item[data-chapter="2"]'), ch2Btn, "Chapter 2 button node must be preserved");
}

// ---------------------------------------------------------------------------
// Test 6: Exam-review subjective re-grades adjust global, chapter, and
//         right-sheet counts incrementally without rebuilding #chapterTree
// ---------------------------------------------------------------------------
{
  const h = createHarness({ ...multiChapterFixture, instrument: true });
  const examModeBtn = h.modeBtns.find(b => b.dataset.mode === "exam");
  examModeBtn.click();
  h.hooks.state.exam.types.add("short");
  h.$("btnStartExam").click();
  h.$("btnSubmitExam").click();
  assert.equal(h.$("examLeaveModal").open, true, "Incomplete exam submit should open #examLeaveModal");
  h.$("btnExamLeaveSubmit").click();

  const grid = h.$("questionGrid");
  const subjIdx = h.hooks.state.exam.questions.findIndex(q => q.type !== "mcq");
  assert.ok(subjIdx >= 0, "Exam should include a subjective question");

  // Jump from examResult to subjective question in quiz review mode
  grid.children[subjIdx].click();

  const tree = h.$("chapterTree");
  const treeWritesBefore = tree._innerHTMLWrites;
  const gridWritesBefore = grid._innerHTMLWrites;
  const [btnMastered, btnFuzzy, btnUnmastered] = h.$("selfGradeBar").children;

  for (const [step, btn] of [
    ["exam review unseen -> unmastered", btnUnmastered],
    ["exam review unmastered -> fuzzy", btnFuzzy],
    ["exam review fuzzy -> mastered", btnMastered],
    ["exam review mastered -> unmastered", btnUnmastered],
  ]) {
    resetPerfCounts(h);
    btn.click();
    assert.equal(tree._innerHTMLWrites, treeWritesBefore, `${step}: must NOT rebuild #chapterTree`);
    assert.equal(grid._innerHTMLWrites, gridWritesBefore, `${step}: must NOT rebuild #questionGrid`);
    assert.deepEqual(h.perfCounts, { computeGlobalStats: 0, computeChapterStats: 0, updateRightSheetStats: 0 }, `${step}: must avoid full scans`);
    assertMatchesFullRecompute(h, [1, 2], step);
  }
}

// ---------------------------------------------------------------------------
// Test 7: Excluded questions never alter global/chapter active counters while
//         still updating right-sheet stats incrementally in excluded mode
// ---------------------------------------------------------------------------
{
  const h = createHarness({ ...multiChapterFixture, instrument: true });
  // Tag Ch1 Q1 as outOfScope
  h.$("btnTagOutOfScope").click();

  // Switch to excluded mode (contains only Ch1 Q1)
  const excludedBtn = h.modeBtns.find(b => b.dataset.mode === "excluded");
  excludedBtn.click();

  const tree = h.$("chapterTree");
  const grid = h.$("questionGrid");
  const treeWritesBefore = tree._innerHTMLWrites;
  const gridWritesBefore = grid._innerHTMLWrites;
  const beforeSnap = snapshotUiStats(h, [1, 2]);

  resetPerfCounts(h);
  // Answer excluded Ch1 Q1 wrongly (option B, correct is A)
  h.$("mcqOptions").children[1].click();
  assert.equal(tree._innerHTMLWrites, treeWritesBefore, "Excluded answer must NOT rebuild #chapterTree");
  assert.equal(grid._innerHTMLWrites, gridWritesBefore, "Excluded answer must NOT rebuild #questionGrid");
  assert.deepEqual(h.perfCounts, { computeGlobalStats: 0, computeChapterStats: 0, updateRightSheetStats: 0 });

  const afterSnap = snapshotUiStats(h, [1, 2]);
  assert.equal(afterSnap.due, beforeSnap.due, "Excluded question must not alter active due count");
  assert.equal(afterSnap.wrong, beforeSnap.wrong, "Excluded question must not alter active wrong count");
  assert.deepEqual(afterSnap.chapters, beforeSnap.chapters, "Excluded question must not alter chapter progress");
  assert.equal(afterSnap.statDone, "1", "Right sheet in excluded mode must count answered excluded item");
  assert.equal(afterSnap.statBad, "1", "Right sheet in excluded mode must count wrong excluded item");
  assertMatchesFullRecompute(h, [1, 2], "after excluded question answer");
}

// ---------------------------------------------------------------------------
// Test 8: getRec and getChapterTag return shared frozen objects without
//         allocating for unseen questions or untagged chapters
// ---------------------------------------------------------------------------
{
  const h = createHarness({ ...multiChapterFixture, instrument: true });
  const { getRec, ensureRec, getChapterTag } = h.hooks;

  const r1 = getRec("nonexistent-1");
  const r2 = getRec("nonexistent-2");
  assert.strictEqual(r1, r2, "getRec must return the same shared default object for unseen questions");
  assert.equal(Object.isFrozen(r1), true, "Shared default record from getRec must be frozen");

  const mutable = ensureRec("nonexistent-1");
  assert.notStrictEqual(mutable, r1, "ensureRec must allocate a fresh mutable record");
  assert.equal(Object.isFrozen(mutable), false, "Record from ensureRec must be mutable");

  const t1 = getChapterTag(1);
  const t2 = getChapterTag(2);
  assert.strictEqual(t1, t2, "getChapterTag must return the same shared frozen object for untagged chapters");
  assert.equal(Object.isFrozen(t1), true, "Shared empty chapter tag must be frozen");
}

// ---------------------------------------------------------------------------
// Test 9: cachedGlobalStats & cachedChapterStats invalidate on loader.onChunk
//         and resync across applyChunkRefresh() / computeDashboardSnapshot()
// ---------------------------------------------------------------------------
{
  const initialChapters = [
    { chapter: 1, part: 1, partTitle: "Part 1", title: "Chapter 1", counts: { total: 2 } },
    { chapter: 2, part: 1, partTitle: "Part 1", title: "Chapter 2", counts: { total: 2 } },
  ];
  const ch1Questions = [
    {
      id: "chunk-ch1-1",
      chapter: 1,
      type: "mcq",
      subType: "A1",
      num: 1,
      stem: "Ch1 Q1",
      options: { A: "A", B: "B", C: "C", D: "D" },
      answer: "A",
      explanation: "Exp",
    },
    {
      id: "chunk-ch1-2",
      chapter: 1,
      type: "mcq",
      subType: "A1",
      num: 2,
      stem: "Ch1 Q2",
      options: { A: "A", B: "B", C: "C", D: "D" },
      answer: "B",
      explanation: "Exp",
    },
  ];
  const ch2Questions = [
    {
      id: "chunk-ch2-1",
      chapter: 2,
      type: "mcq",
      subType: "A1",
      num: 1,
      stem: "Ch2 Q1",
      options: { A: "A", B: "B", C: "C", D: "D" },
      answer: "C",
      explanation: "Exp",
    },
    {
      id: "chunk-ch2-2",
      chapter: 2,
      type: "mcq",
      subType: "A1",
      num: 2,
      stem: "Ch2 Q2",
      options: { A: "A", B: "B", C: "C", D: "D" },
      answer: "D",
      explanation: "Exp",
    },
  ];

  const loadedChapters = new Set([1]);
  const chunkListeners = [];
  let resolvePrefetch = null;
  const prefetchPromise = new Promise(resolve => {
    resolvePrefetch = resolve;
  });

  const mockLoader = {
    loadInitial: () => Promise.resolve({
      meta: { title: "Chunk Test", totalChapters: 2, totalQuestions: 4 },
      chapters: initialChapters,
      questions: ch1Questions.slice(),
    }),
    onChunk: cb => chunkListeners.push(cb),
    isChapterLoaded: chNum => loadedChapters.has(chNum),
    isAllLoaded: () => loadedChapters.size === 2,
    startBackgroundPrefetch: () => prefetchPromise,
    ensureChapter: () => Promise.resolve(),
    ensureAll: () => Promise.resolve(),
  };

  const h = createHarness({
    chapters: initialChapters,
    questions: ch1Questions,
    instrument: true,
    skipInitialAllChapters: true,
    courseLoader: { createLoader: () => mockLoader },
  });

  // Wait for loadInitial().then(...) microtask to boot app.js
  await Promise.resolve();
  await Promise.resolve();

  assert.ok(h.hooks, "app.js should boot via CourseLoader.loadInitial()");
  const initialCache = h.hooks.getCacheState();
  assert.equal(initialCache.global.total, 2, "Initial cachedGlobalStats should reflect loaded ch1 questions");
  assert.deepEqual(
    { ...initialCache.chapters.get(2) },
    { total: 2, done: 0, good: 0, bad: 0, excluded: 0 },
    "Initial cachedChapterStats should contain unloaded ch2 metadata count"
  );

  // Enter quiz view on chapter 1
  h.$("btnAllChapters").click();

  // Simulate background prefetch delivering chapter 2 while prefetchInFlight is true
  loadedChapters.add(2);
  chunkListeners.forEach(cb => cb(2, ch2Questions, { source: "prefetch" }));

  const invalidated = h.hooks.getCacheState();
  assert.strictEqual(invalidated.global, null, "loader.onChunk must invalidate cachedGlobalStats immediately");
  assert.equal(invalidated.chapters.has(2), false, "loader.onChunk must delete ch2 from cachedChapterStats immediately");

  // Answer ch1-1 wrongly while cachedGlobalStats is invalidated -> must fall back without stale counts
  h.$("mcqOptions").children[1].click();
  const afterFallbackCache = h.hooks.getCacheState();
  assert.equal(afterFallbackCache.global.total, 4, "Fallback recompute after chunk invalidation must include newly added ch2 questions");
  assert.equal(afterFallbackCache.global.done, 1, "Fallback recompute must include the just-answered ch1 question");
  assert.equal(afterFallbackCache.global.wrongBook, 1, "Fallback recompute must count wrong answer");

  // Switch to home view and resolve background prefetch -> triggers applyChunkRefresh() -> computeDashboardSnapshot()
  h.hooks.state.view = "home";
  resolvePrefetch();
  await prefetchPromise;
  await Promise.resolve();
  await Promise.resolve();

  const refreshed = h.hooks.getCacheState();
  assert.equal(refreshed.global.total, 4, "applyChunkRefresh() on home view must sync cachedGlobalStats");
  assert.equal(refreshed.global.done, 1, "applyChunkRefresh() must preserve answered count in cachedGlobalStats");
  assert.deepEqual(
    { ...refreshed.chapters.get(1) },
    { total: 2, done: 1, good: 0, bad: 1, excluded: 0 },
    "applyChunkRefresh() on home view must sync cachedChapterStats for ch1"
  );
  assert.deepEqual(
    { ...refreshed.chapters.get(2) },
    { total: 2, done: 0, good: 0, bad: 0, excluded: 0 },
    "applyChunkRefresh() on home view must sync cachedChapterStats for ch2"
  );

  // Re-enter quiz view with all 4 questions and answer ch2-1 (index 2) -> must use O(1) delta with 0 full scans
  h.$("btnAllChapters").click();
  h.$("questionGrid").children[2].click();
  const tree = h.$("chapterTree");
  const grid = h.$("questionGrid");
  const treeWritesBefore = tree._innerHTMLWrites;
  const gridWritesBefore = grid._innerHTMLWrites;
  resetPerfCounts(h);

  h.$("mcqOptions").children[2].click(); // option C (correct)
  assert.equal(tree._innerHTMLWrites, treeWritesBefore, "Post-prefetch answer must NOT rebuild #chapterTree");
  assert.equal(grid._innerHTMLWrites, gridWritesBefore, "Post-prefetch answer must NOT rebuild #questionGrid");
  assert.deepEqual(h.perfCounts, { computeGlobalStats: 0, computeChapterStats: 0, updateRightSheetStats: 0 });
  assertMatchesFullRecompute(h, [1, 2], "post-prefetch ch2 answer");
}

// ---------------------------------------------------------------------------
// Test 10: Exam review answer sheet scopes to current exam answers & selfGrades,
//          keeps blank previously-mastered MCQs neutral, marks ungraded
//          previously-mastered subjective items as pending, and matches
//          computeExamSummary scorecard
// ---------------------------------------------------------------------------
{
  const h = createHarness({ ...multiChapterFixture, instrument: true });

  // Pre-master all questions in practice history before starting the mock exam
  const { ensureRec, state } = h.hooks;
  for (const q of multiChapterFixture.questions) {
    const rec = ensureRec(q.id);
    rec.attempts = 2;
    rec.status = q.type === "mcq" ? "correct" : "mastered";
    rec.correctStreak = 2;
    rec.lastReviewedAt = Date.now();
  }

  // Start mixed exam containing both MCQs (3) and subjective questions (2)
  const examModeBtn = h.modeBtns.find(b => b.dataset.mode === "exam");
  examModeBtn.click();
  state.exam.types.add("short");
  h.$("btnStartExam").click();

  const grid = h.$("questionGrid");
  const examQs = state.exam.questions;
  const mcqIndices = [];
  const subjIndices = [];
  examQs.forEach((q, idx) => {
    if (q.type === "mcq") mcqIndices.push(idx);
    else subjIndices.push(idx);
  });
  assert.equal(mcqIndices.length, 3, "Mixed exam should contain 3 MCQs");
  assert.equal(subjIndices.length, 2, "Mixed exam should contain 2 subjective questions");

  // Answer 1 MCQ correctly, 1 MCQ wrongly, leave 1 MCQ blank
  const correctIdx = mcqIndices[0];
  const wrongIdx = mcqIndices[1];
  const blankIdx = mcqIndices[2];

  grid.children[correctIdx].click();
  const correctOptIdx = ["A", "B", "C", "D"].indexOf(examQs[correctIdx].answer);
  h.$("mcqOptions").children[correctOptIdx].click();

  grid.children[wrongIdx].click();
  const wrongOptIdx = (["A", "B", "C", "D"].indexOf(examQs[wrongIdx].answer) + 1) % 4;
  h.$("mcqOptions").children[wrongOptIdx].click();

  // Clicking submit with 1 unanswered MCQ must open #examLeaveModal in submit mode (never window.confirm)
  h.$("btnSubmitExam").click();
  assert.equal(h.window.confirmCalls, 0, "btnSubmitExam must never call window.confirm");
  assert.equal(h.$("examLeaveModal").open, true, "Incomplete mixed exam submit must open #examLeaveModal");
  assert.equal(h.$("examLeaveModalTitle").textContent, "确认现在交卷评分？");
  assert.equal(h.$("btnExamLeaveAbandon").classList.contains("hidden"), true, "Submit mode must hide abandon button");
  assert.equal(h.$("examLeaveAnswered").textContent, "2 / 3", "Modal must show answered MCQs over total MCQs");
  const subjNote = h.$("examLeaveSubjective");
  assert.ok(subjNote && !subjNote.classList.contains("hidden"), "Modal must display subjective count separately");
  assert.ok(subjNote.innerHTML.includes("2"), "Modal subjective note should list 2 subjective questions");

  // Confirm submit
  h.$("btnExamLeaveSubmit").click();
  assert.equal(h.$("examLeaveModal").open, false, "Modal should close after confirming submit");
  assert.equal(state.exam.submitted, true, "Exam should be submitted");

  // Pending legend item must be visible for mixed exam review
  assert.equal(h.$("sheetLegendPending").classList.contains("hidden"), false, "待自评 legend item must be visible in mixed exam review");

  // Blank previously-mastered MCQ must be neutral (neither .good nor .bad nor .pending),
  // and its practice record must remain untouched ("correct")
  const blankCell = grid.children[blankIdx];
  assert.equal(blankCell.classList.contains("good"), false, "Blank previously-mastered MCQ must NOT render green");
  assert.equal(blankCell.classList.contains("bad"), false, "Blank MCQ must NOT render red");
  assert.equal(blankCell.classList.contains("pending"), false, "Blank MCQ must NOT render pending");
  assert.ok(blankCell.getAttribute("aria-label").includes("未作答"), "Blank MCQ aria-label must say 未作答");
  assert.equal(h.hooks.getRec(examQs[blankIdx].id).status, "correct", "Practice history for blank MCQ must remain untouched");

  // Correct and wrong MCQs render .good and .bad respectively
  assert.equal(grid.children[correctIdx].classList.contains("good"), true, "Correct MCQ cell must have .good");
  assert.equal(grid.children[wrongIdx].classList.contains("bad"), true, "Wrong MCQ cell must have .bad");

  // Previously-mastered subjective items must render .pending until self-graded in review
  for (const sIdx of subjIndices) {
    assert.equal(grid.children[sIdx].classList.contains("pending"), true, "Ungraded subjective item must have .pending");
    assert.equal(grid.children[sIdx].classList.contains("good"), false, "Ungraded subjective item must NOT inherit practice .good");
    assert.ok(grid.children[sIdx].getAttribute("aria-label").includes("待自评"), "Ungraded subjective aria-label must say 待自评");
  }

  // Right sidebar stats must match computeExamSummary:
  // 1 correct, 1 wrong, 1 blank, 2 pending -> done=2, good=1, bad=1, graded=3, acc=round(1/3*100)=33%
  assert.equal(String(h.$("statDone").textContent), "2", "statDone should count only answered MCQs + graded subjective");
  assert.equal(String(h.$("statGood").textContent), "1", "statGood should exclude blank pre-mastered MCQs and ungraded subjective");
  assert.equal(String(h.$("statBad").textContent), "1", "statBad should count only exam wrong + fuzzy");
  assert.equal(String(h.$("statAcc").textContent), `${state.lastExamSummary.score}%`, "statAcc must match scorecard score");

  // Self-grading a previously-mastered subjective item as mastered updates BOTH scorecard and sidebar cell/stats in O(1)
  grid.children[subjIndices[0]].click();
  const [btnMastered] = h.$("selfGradeBar").children;
  resetPerfCounts(h);
  btnMastered.click();
  assert.deepEqual(h.perfCounts, { computeGlobalStats: 0, computeChapterStats: 0, updateRightSheetStats: 0 });
  assert.equal(grid.children[subjIndices[0]].classList.contains("good"), true, "Self-graded subjective cell must switch to .good");
  assert.equal(grid.children[subjIndices[0]].classList.contains("pending"), false, "Self-graded subjective cell must drop .pending");
  assert.equal(String(h.$("statDone").textContent), "3", "statDone should increment to 3");
  assert.equal(String(h.$("statGood").textContent), "2", "statGood should increment to 2");
  assert.equal(String(h.$("statAcc").textContent), `${state.lastExamSummary.score}%`, "statAcc must stay synced with scorecard (50%)");
}

// ---------------------------------------------------------------------------
// Test 11: Leave modal on mixed exam with all MCQs answered shows complete
//          objective progress and notes subjective items separately
// ---------------------------------------------------------------------------
{
  const h = createHarness({ ...multiChapterFixture, instrument: true });
  const { state } = h.hooks;
  const examModeBtn = h.modeBtns.find(b => b.dataset.mode === "exam");
  examModeBtn.click();
  state.exam.types.add("short");
  h.$("btnStartExam").click();

  const grid = h.$("questionGrid");
  state.exam.questions.forEach((q, idx) => {
    if (q.type === "mcq") {
      grid.children[idx].click();
      h.$("mcqOptions").children[0].click();
    }
  });

  // Attempt to leave active exam by clicking practice mode button
  const practiceBtn = h.modeBtns.find(b => b.dataset.mode === "practice");
  practiceBtn.click();
  assert.equal(h.$("examLeaveModal").open, true, "Leaving active exam must open #examLeaveModal");
  assert.equal(h.$("examLeaveModalTitle").textContent, "离开当前模拟自测？");
  assert.equal(h.$("btnExamLeaveAbandon").classList.contains("hidden"), false, "Leave mode must show abandon button");
  assert.equal(h.$("examLeaveAnswered").textContent, "3 / 3", "Leave modal must report complete objective progress (3 / 3)");
  const subjNote = h.$("examLeaveSubjective");
  assert.ok(subjNote && !subjNote.classList.contains("hidden"), "Leave modal must show subjective items separately");
  assert.ok(subjNote.innerHTML.includes("2"), "Leave modal should mention 2 subjective items");
}

// ---------------------------------------------------------------------------
// Test 12: Subjective-only exam prompts via #examLeaveModal on submit instead
//          of auto-submitting or calling window.confirm
// ---------------------------------------------------------------------------
{
  const h = createHarness({ ...multiChapterFixture, instrument: true });
  const { state } = h.hooks;
  const examModeBtn = h.modeBtns.find(b => b.dataset.mode === "exam");
  examModeBtn.click();
  state.exam.types = new Set(["short"]);
  h.$("btnStartExam").click();

  assert.equal(state.exam.questions.length, 2, "Subjective-only exam should have 2 subjective questions");

  const opensBefore = h.window.FocusManager.modalOpens.length;
  h.$("btnSubmitExam").click();
  assert.equal(h.window.confirmCalls, 0, "Subjective-only submit must never call window.confirm");
  assert.equal(state.exam.submitted, false, "Subjective-only exam must NOT auto-submit without confirmation");
  assert.equal(h.$("examLeaveModal").open, true, "Subjective-only submit must open #examLeaveModal");
  assert.equal(h.window.FocusManager.modalOpens.length, opensBefore + 1, "Modal must open through FocusManager");
  assert.equal(h.$("examLeaveModalTitle").textContent, "确认现在交卷评分？");
  assert.equal(h.$("btnExamLeaveAbandon").classList.contains("hidden"), true);
  assert.equal(h.$("examLeaveAnswered").parentNode.classList.contains("hidden"), true, "Objective counter should be hidden when objective === 0");
  assert.equal(h.$("examLeaveSubjective").classList.contains("hidden"), false, "Subjective count should be shown");

  // Confirm submit -> scorecard and right sheet both show pending state
  h.$("btnExamLeaveSubmit").click();
  assert.equal(state.exam.submitted, true, "Confirming modal should submit subjective-only exam");
  assert.equal(String(h.$("statDone").textContent), "0");
  assert.equal(String(h.$("statGood").textContent), "0");
  assert.equal(String(h.$("statBad").textContent), "0");
  assert.equal(String(h.$("statAcc").textContent), "—", "Subjective-only exam before grading should show — accuracy");
}

// ---------------------------------------------------------------------------
// Test 13: View-aware right sidebar & toggle collapse preserves user preference,
//          sets inert state, and preserves mobile drawer behavior on quiz views
// ---------------------------------------------------------------------------
{
  const h = createHarness({ instrument: true });
  const ws = h.workspace;
  const rightSidebar = h.$("rightSidebar");
  const toggleBtn = h.$("btnToggleSheet");

  // Initial quiz view with rightCollapsed = false
  assert.equal(h.hooks.memory.prefs.rightCollapsed, false);
  assert.equal(ws.classList.contains("right-hidden-by-view"), false, "Quiz view must show right sidebar");
  assert.equal(toggleBtn.classList.contains("hidden"), false, "Quiz view must show #btnToggleSheet");
  assert.equal(rightSidebar.inert, false, "Visible right sidebar on quiz view must not be inert");

  // 1. Switch to materials view
  const materialsBtn = h.modeBtns.find(b => b.dataset.mode === "materials");
  materialsBtn.click();
  assert.equal(h.hooks.state.view, "materials");
  assert.equal(ws.classList.contains("right-hidden-by-view"), true, "Materials view must add .right-hidden-by-view");
  assert.equal(toggleBtn.classList.contains("hidden"), true, "Materials view must hide #btnToggleSheet");
  assert.equal(rightSidebar.inert, true, "Materials view must mark #rightSidebar inert");
  assert.equal(toggleBtn.getAttribute("aria-expanded"), "false");
  assert.equal(h.hooks.memory.prefs.rightCollapsed, false, "Materials view must NOT mutate memory.prefs.rightCollapsed");

  // Clicking toggleRightSheet on materials must be a no-op
  toggleBtn.click();
  assert.equal(h.hooks.memory.prefs.rightCollapsed, false, "toggleRightSheet must be ignored on non-quiz views");

  // 2. Switch to home view
  h.$("btnGoHome").click();
  assert.equal(h.hooks.state.view, "home");
  assert.equal(ws.classList.contains("right-hidden-by-view"), true, "Home view must add .right-hidden-by-view");
  assert.equal(toggleBtn.classList.contains("hidden"), true, "Home view must hide #btnToggleSheet");
  assert.equal(rightSidebar.inert, true, "Home view must mark #rightSidebar inert");
  assert.equal(h.hooks.memory.prefs.rightCollapsed, false);

  // 3. Switch to examSetup view
  const examBtn = h.modeBtns.find(b => b.dataset.mode === "exam");
  examBtn.click();
  assert.equal(h.hooks.state.view, "examSetup");
  assert.equal(ws.classList.contains("right-hidden-by-view"), true, "ExamSetup view must add .right-hidden-by-view");
  assert.equal(toggleBtn.classList.contains("hidden"), true, "ExamSetup view must hide #btnToggleSheet");
  assert.equal(rightSidebar.inert, true, "ExamSetup view must mark #rightSidebar inert");
  assert.equal(h.hooks.memory.prefs.rightCollapsed, false);

  // 4. Start exam -> quiz view restores right sidebar per saved preference (false)
  h.$("btnStartExam").click();
  assert.equal(h.hooks.state.view, "quiz");
  assert.equal(ws.classList.contains("right-hidden-by-view"), false, "Quiz view must remove .right-hidden-by-view");
  assert.equal(toggleBtn.classList.contains("hidden"), false, "Quiz view must restore #btnToggleSheet");
  assert.equal(rightSidebar.inert, false, "Quiz view must un-inert #rightSidebar when rightCollapsed is false");

  // 5. Submit exam -> confirm submit modal -> examResult view keeps right sidebar available
  h.$("btnSubmitExam").click();
  assert.equal(h.$("examLeaveModal").open, true, "Incomplete exam submit opens confirmation modal");
  h.$("btnExamLeaveSubmit").click();
  assert.equal(h.hooks.state.view, "examResult");
  assert.equal(ws.classList.contains("right-hidden-by-view"), false, "ExamResult view must keep right sidebar available");
  assert.equal(toggleBtn.classList.contains("hidden"), false, "ExamResult view must keep #btnToggleSheet visible");
  assert.equal(rightSidebar.inert, false);

  // 6. User manually collapses right sidebar (rightCollapsed = true), visits materials, then returns to quiz
  h.$("btnAllChapters").click();
  toggleBtn.click();
  assert.equal(h.hooks.memory.prefs.rightCollapsed, true);
  assert.equal(ws.classList.contains("right-collapsed"), true);
  assert.equal(rightSidebar.inert, true);

  materialsBtn.click();
  assert.equal(ws.classList.contains("right-hidden-by-view"), true);
  assert.equal(h.hooks.memory.prefs.rightCollapsed, true);

  h.$("btnAllChapters").click();
  assert.equal(h.hooks.state.view, "quiz");
  assert.equal(ws.classList.contains("right-hidden-by-view"), false);
  assert.equal(ws.classList.contains("right-collapsed"), true, "User manual rightCollapsed=true must be preserved");
  assert.equal(toggleBtn.classList.contains("hidden"), false, "#btnToggleSheet must reappear on quiz view");
  assert.equal(rightSidebar.inert, true, "Manually collapsed right sidebar must remain inert on quiz view");

  // 7. Mobile (<= 1120px) overlay drawer still works on quiz view and auto-closes on materials view
  h.window.innerWidth = 390;
  toggleBtn.click();
  assert.equal(ws.classList.contains("right-open"), true, "Mobile right drawer must open on quiz view");
  assert.equal(rightSidebar.inert, false, "Open mobile right drawer must not be inert");

  materialsBtn.click();
  assert.equal(ws.classList.contains("right-open"), false, "Mobile right drawer must close when switching to materials");
  assert.equal(ws.classList.contains("right-hidden-by-view"), true);
  assert.equal(rightSidebar.inert, true);
}

// ---------------------------------------------------------------------------
// Test: Right answer sheet outer ring clearance (CSS scrollport padding &
//       scrollGridCellIntoView vertical breathing room)
// ---------------------------------------------------------------------------
{
  const cssSrc = readFileSync(path.join(repoRoot, "styles.css"), "utf8");
  const gridBlock = cssSrc.match(/\.question-grid\s*\{([^}]*)\}/);
  assert.ok(gridBlock, "styles.css must define .question-grid");
  const gridBody = gridBlock[1];
  assert.match(
    gridBody,
    /grid-template-columns\s*:\s*repeat\(5,\s*minmax\(0,\s*1fr\)\)/,
    ".question-grid must use repeat(5, minmax(0, 1fr)) so 3-digit numbers never squash or overflow columns"
  );
  const padMatch = gridBody.match(/padding\s*:\s*(\d+)px\s+(\d+)px(?:\s+(\d+)px)?/);
  assert.ok(padMatch, ".question-grid must declare explicit top/horizontal padding for outer ring clearance");
  assert.ok(
    Number(padMatch[1]) >= 4 && Number(padMatch[2]) >= 4,
    ".question-grid top and horizontal padding must be >= 4px to avoid clipping .current box-shadow and :focus-visible outline"
  );

  const cellBlock = cssSrc.match(/\.grid-cell\s*\{([^}]*)\}/);
  assert.ok(cellBlock, "styles.css must define .grid-cell");
  assert.match(cellBlock[1], /min-width\s*:\s*0/, ".grid-cell must set min-width: 0");

  // Verify scrollGridCellIntoView keeps vertical clearance when scrolling up or down
  const h = createHarness();
  const grid = h.$("questionGrid");
  grid.scrollTop = 100;
  grid.getBoundingClientRect = () => ({ top: 100, bottom: 300 });
  const targetCell = grid.children[1];
  assert.ok(targetCell, "questionGrid must have at least 2 cells");

  // Cell flush with top edge (cell.top === box.top) -> must scroll up for ring clearance
  targetCell.getBoundingClientRect = () => ({ top: 100, bottom: 135 });
  targetCell.click();
  assert.ok(grid.scrollTop < 100, "scrollGridCellIntoView must scroll up to leave top ring clearance");

  // Cell flush with bottom edge (cell.bottom === box.bottom) -> must scroll down for ring clearance
  grid.scrollTop = 100;
  const thirdCell = grid.children[2];
  thirdCell.getBoundingClientRect = () => ({ top: 265, bottom: 300 });
  thirdCell.click();
  assert.ok(grid.scrollTop > 100, "scrollGridCellIntoView must scroll down to leave bottom ring clearance");
}

// ---------------------------------------------------------------------------
// Test: Right answer sheet virtualization for large banks (2,174 items)
//       - Bounded DOM button count & exact paddingTop/paddingBottom height
//       - Deduplicated getRec() calls per rendered cell
//       - Zero getBoundingClientRect() calls during virtualized renders/scroll/jumps
//       - Scroll-triggered window updates & no-op when row range unchanged
//       - Off-window onlyCurrent jumps & off-window updatedIndex stats preservation
//       - clientHeight === 0 fallback, small/empty list padding reset, resize sync
// ---------------------------------------------------------------------------
{
  const TOTAL = 2174;
  const COLS = 5;
  const CELL_H = 35;
  const GAP = 6;
  const STRIDE = CELL_H + GAP;
  const PAD_TOP = 5;
  const PAD_BOTTOM = 16;
  const TOTAL_ROWS = Math.ceil(TOTAL / COLS); // 435
  const EXPECTED_TOTAL_HEIGHT = PAD_TOP + TOTAL_ROWS * STRIDE - GAP + PAD_BOTTOM; // 17850

  const largeQuestions = [];
  for (let i = 0; i < TOTAL; i++) {
    largeQuestions.push({
      id: `bio-q-${i + 1}`,
      chapter: i < 100 ? 1 : 2,
      type: "mcq",
      subType: "A1",
      num: i + 1,
      stem: `Biochem Q${i + 1}`,
      options: { A: "Opt A", B: "Opt B", C: "Opt C", D: "Opt D" },
      answer: "A",
      explanation: `Exp ${i + 1}`,
    });
  }
  const largeChapters = [
    { chapter: 1, part: 1, partTitle: "Part 1", title: "Chapter 1" },
    { chapter: 2, part: 1, partTitle: "Part 1", title: "Chapter 2" },
  ];

  const h = createHarness({
    questions: largeQuestions,
    chapters: largeChapters,
    instrument: true,
    skipInitialAllChapters: true,
  });
  const grid = h.$("questionGrid");
  grid.clientHeight = 600;

  let bcrCalls = 0;
  grid.getBoundingClientRect = () => {
    bcrCalls++;
    return { top: 0, bottom: 600 };
  };

  // Trigger full render on 2,174 questions
  h.getRecCounter.calls = 0;
  h.perfCounts.updateRightSheetStats = 0;
  h.$("btnAllChapters").click();

  assert.equal(bcrCalls, 0, "Virtualized full render must make zero getBoundingClientRect() calls");
  assert.ok(
    grid.children.length > 0 && grid.children.length < 200,
    `Expected bounded button count (<200) for ${TOTAL} items, got ${grid.children.length}`
  );
  assert.equal(grid.children[0].dataset.goto, "0", "Initial window must start at index 0");
  assert.equal(grid.children[0].classList.contains("current"), true, "Cell 0 must have .current");

  // Verify exact total scroll height geometry: base padding + top spacer + rendered rows + bottom spacer
  function assertExactGeometry(label) {
    const hasTop = grid.getAttribute("data-virtual-top") === "1";
    const hasBottom = grid.getAttribute("data-virtual-bottom") === "1";
    const topSpacer = hasTop ? parseInt(grid.style["--sheet-virtual-top"], 10) : 0;
    const bottomSpacer = hasBottom ? parseInt(grid.style["--sheet-virtual-bottom"], 10) : 0;
    const renderedRows = Math.ceil(grid.children.length / COLS);
    const renderedHeight = renderedRows * CELL_H + Math.max(0, renderedRows - 1) * GAP;
    const totalHeight =
      PAD_TOP +
      (hasTop ? topSpacer + GAP : 0) +
      renderedHeight +
      (hasBottom ? GAP + bottomSpacer : 0) +
      PAD_BOTTOM;
    assert.equal(
      totalHeight,
      EXPECTED_TOTAL_HEIGHT,
      `${label}: computed virtual scroll height (${totalHeight}) must equal ${EXPECTED_TOTAL_HEIGHT}`
    );
  }
  assertExactGeometry("Initial virtualized render");

  // Deduplicated getRec(): 1x per item in stats + 1x per rendered cell (never 3 * TOTAL)
  h.getRecCounter.calls = 0;
  h.hooks.renderRightSheet(h.hooks.state.list);
  const expectedMaxGetRec = TOTAL + grid.children.length;
  assert.equal(
    h.getRecCounter.calls,
    expectedMaxGetRec,
    `Full virtualized render should call getRec() exactly TOTAL + rendered (${expectedMaxGetRec}), got ${h.getRecCounter.calls}`
  );
  assert.equal(bcrCalls, 0, "Repeated virtualized full render must not call getBoundingClientRect()");

  // Scroll within the same row range -> no-op (zero innerHTML writes)
  const writesBeforeSmallScroll = grid._innerHTMLWrites;
  grid.scrollTop = 10;
  grid.dispatchEvent({ type: "scroll" });
  assert.equal(
    grid._innerHTMLWrites,
    writesBeforeSmallScroll,
    "Small scroll within the same [startRow, endRow] must not re-render grid"
  );

  // Scroll down to ~row 100 -> window slides cleanly with exact total height
  grid.scrollTop = 4100;
  grid.dispatchEvent({ type: "scroll" });
  assert.equal(
    grid._innerHTMLWrites,
    writesBeforeSmallScroll + 1,
    "Scrolling to a new row range must re-render the virtualized window"
  );
  const firstGotoAfterScroll = Number(grid.children[0].dataset.goto);
  assert.ok(firstGotoAfterScroll > 400, `Expected scrolled window to start past index 400, got ${firstGotoAfterScroll}`);
  assertExactGeometry("After scrolling to scrollTop=4100");

  // Off-window onlyCurrent jump (index 1500) -> re-windows without recomputing stats or calling getBoundingClientRect()
  const statsBeforeJump = h.perfCounts.updateRightSheetStats;
  h.hooks.state.index = 1500;
  h.hooks.renderRightSheet(h.hooks.state.list, { onlyCurrent: true });
  assert.equal(bcrCalls, 0, "Off-window onlyCurrent jump must make zero getBoundingClientRect() calls");
  assert.equal(
    h.perfCounts.updateRightSheetStats,
    statsBeforeJump,
    "Off-window onlyCurrent jump must not recompute right-sheet stats"
  );
  const cell1500 = grid.children.find(c => c.dataset.goto === "1500");
  assert.ok(cell1500, "Off-window onlyCurrent jump must render target cell 1500");
  assert.equal(cell1500.classList.contains("current"), true, "Target cell 1500 must have .current");
  assert.equal(cell1500.getAttribute("aria-current"), "step", "Target cell 1500 must have aria-current=step");
  assert.ok(grid.scrollTop > 10000, `Expected arithmetic scrollTop > 10000 for index 1500, got ${grid.scrollTop}`);
  assertExactGeometry("After off-window jump to index 1500");

  // In-window onlyCurrent move (1500 -> 1501) -> O(1) DOM preservation (zero innerHTML writes)
  const writesBeforeInWindowMove = grid._innerHTMLWrites;
  h.hooks.state.index = 1501;
  h.hooks.renderRightSheet(h.hooks.state.list, { onlyCurrent: true });
  assert.equal(
    grid._innerHTMLWrites,
    writesBeforeInWindowMove,
    "In-window onlyCurrent move must preserve button nodes without rewriting innerHTML"
  );
  const cell1501 = grid.children.find(c => c.dataset.goto === "1501");
  assert.equal(cell1500.classList.contains("current"), false, "Previous cell 1500 must lose .current");
  assert.equal(cell1501.classList.contains("current"), true, "Next cell 1501 must gain .current");
  assert.equal(bcrCalls, 0, "In-window onlyCurrent move must not call getBoundingClientRect()");

  // Off-window updatedIndex (index 10 while window is around 1500) -> updates stats, skips DOM write, reflects when scrolled back
  const writesBeforeOffWindowUpdate = grid._innerHTMLWrites;
  const rec10 = h.hooks.ensureRec(largeQuestions[10].id);
  rec10.status = "correct";
  rec10.attempts = 1;
  rec10.correct = 1;
  h.hooks.renderRightSheet(h.hooks.state.list, {
    updatedIndex: 10,
    statsDelta: { done: 1, good: 1, bad: 0 },
  });
  assert.equal(
    grid._innerHTMLWrites,
    writesBeforeOffWindowUpdate,
    "Off-window updatedIndex must not rewrite grid.innerHTML"
  );
  assert.equal(h.$("statDone").textContent, 1, "Off-window updatedIndex must update statDone");
  assert.equal(h.$("statGood").textContent, 1, "Off-window updatedIndex must update statGood");
  assert.equal(h.$("statAcc").textContent, "100%", "Off-window updatedIndex must update statAcc");

  // Scroll back to top -> cell 10 now renders with updated .good class and aria-label
  grid.scrollTop = 0;
  grid.dispatchEvent({ type: "scroll" });
  const cell10 = grid.children.find(c => c.dataset.goto === "10");
  assert.ok(cell10, "Scrolling to top must render cell 10");
  assert.equal(cell10.classList.contains("good"), true, "Off-window updated cell 10 must render with .good when scrolled into view");
  assert.match(cell10.getAttribute("aria-label"), /已掌握/, "Off-window updated cell 10 must have updated aria-label");

  // Window resize recomputes virtualized window when viewport height expands
  const countAt600 = grid.children.length;
  grid.clientHeight = 1000;
  h.window.dispatchEvent({ type: "resize" });
  assert.ok(
    grid.children.length > countAt600,
    `Window resize with taller grid (${grid.clientHeight}px) must expand rendered window (${grid.children.length} > ${countAt600})`
  );
  assertExactGeometry("After window resize to clientHeight=1000");

  // Fallback when grid.clientHeight === 0 (e.g., initial mobile drawer transition)
  grid.clientHeight = 0;
  h.hooks.state.index = 500;
  h.hooks.renderRightSheet(h.hooks.state.list);
  assert.ok(grid.children.length > 0 && grid.children.length < 200, "clientHeight=0 fallback must still populate a bounded window");
  const cell500 = grid.children.find(c => c.dataset.goto === "500");
  assert.ok(cell500, "clientHeight=0 fallback must include active cell 500");
  assert.equal(bcrCalls, 0, "clientHeight=0 virtualized render must not call getBoundingClientRect()");

  // Switching to small chapter (100 items <= 150) resets virtual spacers
  grid.clientHeight = 600;
  h.hooks.renderRightSheet(largeQuestions.slice(0, 100));
  assert.equal(grid.children.length, 100, "Small list (<=150) must render all 100 buttons directly");
  assert.equal(grid.getAttribute("data-virtual-top"), null, "Small list must clear data-virtual-top");
  assert.equal(grid.getAttribute("data-virtual-bottom"), null, "Small list must clear data-virtual-bottom");
  assert.equal(grid.style["--sheet-virtual-top"], undefined, "Small list must clear --sheet-virtual-top");
  assert.equal(grid.style["--sheet-virtual-bottom"], undefined, "Small list must clear --sheet-virtual-bottom");
  assert.equal(bcrCalls, 0, "Small list with clientHeight > 0 must use arithmetic scroll without getBoundingClientRect()");

  // Switching from virtualized list to empty list resets virtual spacers
  h.hooks.renderRightSheet(largeQuestions);
  assert.equal(grid.getAttribute("data-virtual-bottom"), "1", "Virtualized list must set data-virtual-bottom");
  h.hooks.renderRightSheet([]);
  assert.equal(grid.children.length, 0, "Empty list must render 0 buttons");
  assert.equal(grid.getAttribute("data-virtual-top"), null, "Empty list must clear data-virtual-top");
  assert.equal(grid.getAttribute("data-virtual-bottom"), null, "Empty list must clear data-virtual-bottom");
  assert.equal(grid.style["--sheet-virtual-top"], undefined, "Empty list must clear --sheet-virtual-top");
  assert.equal(grid.style["--sheet-virtual-bottom"], undefined, "Empty list must clear --sheet-virtual-bottom");
}

console.log("OK: incremental right-sheet, virtualized large-bank grid, exam-scoped answer sheet, unified confirmation modal, view-aware right sidebar, outer ring clearance, and hot-path counter/chapter DOM updates verified");
