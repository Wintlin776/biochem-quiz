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
  if (selector.startsWith(".")) {
    return el.classList.contains(selector.slice(1));
  }
  if (selector.startsWith("#")) {
    return el.id === selector.slice(1);
  }
  return el.tagName === selector.toUpperCase();
}

function createHarness() {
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

  const modeBtns = ["practice", "study", "review", "wrong", "bookmark", "exam", "excluded"].map(m => {
    const b = createElement("button");
    b.classList.add("mode-btn");
    b.dataset.mode = m;
    return b;
  });

  // Pre-create key elements that app.js reads
  for (const id of [
    "homeView", "examSetupView", "examResultView", "quizView", "navFooter",
    "questionGrid", "chapterTree", "mainStage", "leftSidebar", "rightSidebar",
    "drawerBackdrop", "mcqOptions", "subjectiveArea", "answerPanel", "selfGradeBar",
    "noteEditorWrap", "noteInput", "notePreview", "noteSavedTag", "noteToggleLabel",
    "btnPrev", "btnNext", "btnSubmitMulti", "btnSubmitExam", "btnToggleNav", "btnToggleSheet",
    "btnCloseSheet", "sheetProgressText",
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
    "examDuration", "examIncludeSubj", "mcqArea", "multiHint"
  ]) {
    ensureEl(id);
  }
  ensureEl("btnBookmark").appendChild(createElement("span"));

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

  const questions = [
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

  const data = {
    meta: { title: "Test", totalChapters: 1, totalQuestions: questions.length },
    chapters: [{ chapter: 1, part: 1, partTitle: "Part 1", title: "Chapter 1" }],
    questions,
  };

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
    FocusManager: {
      setOverlayDrawerState() {},
      openModalDialog() {},
      closeModalDialog() {},
    },
    getSelection: () => ({ toString: () => "" }),
    confirm: () => true,
    addEventListener() {},
    removeEventListener() {},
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

  vm.runInContext(appSource, context, { filename: "app.js" });
  document.getElementById("btnAllChapters").click();

  return {
    window: windowObj,
    document,
    workspace,
    modeBtns,
    activeTimers,
    $: id => document.getElementById(id),
  };
}

// ---------------------------------------------------------------------------
// Test 1: Desktop starts with #rightSidebar collapsed and live topbar pill,
//         then opening #btnToggleSheet renders 4 cells and #questionGrid click
//         preserves button nodes, updates .current, cancels auto-next, and
//         resets mainStage.scrollTop
// ---------------------------------------------------------------------------
{
  const h = createHarness();
  assert.equal(h.workspace.classList.contains("right-collapsed"), true, "Desktop must start with right-collapsed");
  assert.equal(h.workspace.classList.contains("right-open"), false, "Desktop must start with right-open unset");
  assert.equal(h.$("sheetProgressText").textContent, "0 / 4", "Topbar progress pill should show 0 / 4 initially");

  // Answer Q1 correctly while collapsed -> topbar progress pill updates live
  const optA = h.$("mcqOptions").children[0];
  assert.ok(optA, "Option A should exist on Q1");
  optA.click();
  assert.ok(h.activeTimers.size > 0, "Correct answer should schedule auto-next timer");
  assert.equal(h.$("sheetProgressText").textContent, "1 / 4", "Topbar progress pill should update to 1 / 4 while collapsed");

  // Open slide-over answer sheet rail via #btnToggleSheet
  h.$("btnToggleSheet").click();
  assert.equal(h.workspace.classList.contains("right-open"), true, "#btnToggleSheet must open right-open slide-over");
  assert.equal(h.workspace.classList.contains("right-collapsed"), false, "#btnToggleSheet must clear right-collapsed");

  const grid = h.$("questionGrid");
  assert.equal(grid.children.length, 4, "Opened grid should render 4 cells");

  const originalButtons = [...grid.children];
  const writesBefore = grid._innerHTMLWrites;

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
  assert.equal(h.workspace.classList.contains("right-open"), false, "Slide-over answer sheet must close after cell click");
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
  h.$("btnToggleSheet").click();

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
  h.$("btnToggleSheet").click();
  const grid = h.$("questionGrid");
  // Navigate to Q2 (index 1, subType X)
  grid.children[1].click();
  // Re-open slide-over sheet so incremental updates run live while sheet is visible
  h.$("btnToggleSheet").click();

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

  h.$("btnToggleSheet").click();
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
  assert.equal(h.$("sheetProgressText").textContent, "1 / 4", "Topbar progress pill should reflect 1 / 4 in active exam");

  // Also test navigating to every other cell in exam and clicking an option (covers both A1 and X)
  for (let idx = 1; idx < 4; idx++) {
    if (!h.workspace.classList.contains("right-open")) h.$("btnToggleSheet").click();
    grid.children[idx].click();
    h.$("btnToggleSheet").click();
    h.$("mcqOptions").children[0].click();
  }
  assert.equal(
    grid._innerHTMLWrites,
    writesBefore,
    "Subsequent exam grid clicks and option clicks (A1 & X) must NOT replace grid.innerHTML"
  );
  assert.equal(String(h.$("statDone").textContent), "4", "#statDone should reflect all 4 answered exam questions");
  assert.equal(h.$("sheetProgressText").textContent, "4 / 4", "Topbar progress pill should reflect 4 / 4 in active exam");

  // Submit exam -> enters examResult view
  h.$("btnSubmitExam").click();
  assert.equal(h.$("examResultView").classList.contains("hidden"), false, "examResultView should be visible after submit");
  assert.equal(h.$("quizView").classList.contains("hidden"), true, "quizView should be hidden in examResult view");

  // Clicking a cell in #questionGrid from examResult must switch back to quiz view
  if (!h.workspace.classList.contains("right-open")) h.$("btnToggleSheet").click();
  grid.children[2].click();
  assert.equal(h.$("examResultView").classList.contains("hidden"), true, "examResultView should hide after grid click");
  assert.equal(h.$("quizView").classList.contains("hidden"), false, "quizView should appear after grid click from examResult");
  assert.equal(h.$("navFooter").classList.contains("hidden"), false, "navFooter should appear after grid click from examResult");
}

console.log("OK: incremental right-sheet updates preserve #questionGrid nodes on grid clicks, multi-select toggles, and active exam option clicks, and preserve examResult navigation");
