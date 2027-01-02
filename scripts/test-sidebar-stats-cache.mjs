import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const appSource = readFileSync(path.join(repoRoot, "app.js"), "utf8");
const utilsSource = readFileSync(path.join(repoRoot, "utils.js"), "utf8");
const syncMergeSource = readFileSync(path.join(repoRoot, "sync-merge.js"), "utf8");
const courseConfigSource = readFileSync(path.join(repoRoot, "course-config.js"), "utf8");
const progressBackupSource = readFileSync(path.join(repoRoot, "progress-backup.js"), "utf8");
const biochemDataSource = readFileSync(path.join(repoRoot, "data/questions.js"), "utf8");

function loadBiochemData() {
  const ctx = { window: {} };
  vm.createContext(ctx);
  vm.runInContext(biochemDataSource, ctx, { filename: "data/questions.js" });
  return ctx.window.BIOCHEM_DATA;
}

const BIOCHEM_DATA = loadBiochemData();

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

function applyAttrs(el, attrStr) {
  const attrRe = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
  let am;
  while ((am = attrRe.exec(attrStr)) !== null) {
    const [, k, v] = am;
    if (k === "class") el.className = v;
    else if (k.startsWith("data-")) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      el.dataset[camel] = v;
    } else {
      el.setAttribute(k, v);
    }
  }
}

function parseChapterTreeDom(html, parent) {
  const groups = [];
  const groupChunks = String(html || "").split('<div class="part-group');
  for (let i = 1; i < groupChunks.length; i++) {
    const chunk = '<div class="part-group' + groupChunks[i];
    const openMatch = /^<div\b([^>]*)>/.exec(chunk);
    if (!openMatch) continue;
    const groupEl = createElement("div");
    groupEl.parentNode = parent;
    applyAttrs(groupEl, openMatch[1]);

    const toggleMatch = /<button\b([^>]*class="part-toggle"[^>]*)>([\s\S]*?)<\/button>/.exec(chunk);
    if (toggleMatch) {
      const toggleEl = createElement("button");
      applyAttrs(toggleEl, toggleMatch[1]);
      if (toggleMatch[2].includes('class="part-current"')) {
        const badge = createElement("span");
        badge.className = "part-current";
        badge.textContent = "当前章节";
        toggleEl.appendChild(badge);
      }
      groupEl.appendChild(toggleEl);
    }

    const chRe = /<button\b([^>]*class="ch-item[^"]*"[^>]*)>([\s\S]*?)<\/button>/g;
    let cm;
    while ((cm = chRe.exec(chunk)) !== null) {
      const btn = createElement("button");
      applyAttrs(btn, cm[1]);
      const body = cm[2];
      const ratioMatch = /<span class="ch-ratio">([^<]*)<\/span>/.exec(body);
      if (ratioMatch) {
        const ratio = createElement("span");
        ratio.className = "ch-ratio";
        ratio.textContent = ratioMatch[1];
        btn.appendChild(ratio);
      }
      const miniTagsMatch = /<span class="ch-mini-tags">([\s\S]*?)<\/span>/.exec(body);
      if (miniTagsMatch) {
        const tagsWrap = createElement("span");
        tagsWrap.className = "ch-mini-tags";
        tagsWrap.textContent = miniTagsMatch[1].includes("超纲")
          ? (miniTagsMatch[1].includes("💩") ? "超纲💩" : "超纲")
          : "💩";
        btn.appendChild(tagsWrap);
      }
      const fillMatch = /<div class="ch-bar-fill" style="width:([^"]*)">/.exec(body);
      if (fillMatch) {
        const fill = createElement("div");
        fill.className = "ch-bar-fill";
        fill.style.width = fillMatch[1];
        btn.appendChild(fill);
      }
      groupEl.appendChild(btn);
    }

    groups.push(groupEl);
  }
  return groups;
}

function parseButtonChildren(html, parent) {
  const nodes = [];
  const re = /<button\b([^>]*)>([\s\S]*?)<\/button>/g;
  let match;
  while ((match = re.exec(html)) !== null) {
    const btn = createElement("button");
    btn.parentNode = parent;
    applyAttrs(btn, match[1]);
    btn.textContent = match[2];
    nodes.push(btn);
  }
  return nodes;
}

function parseOptionChildren(html, parent) {
  const nodes = [];
  const re = /<div\b([^>]*data-opt="[^"]*"[^>]*)>/g;
  let match;
  while ((match = re.exec(html)) !== null) {
    const div = createElement("div");
    div.parentNode = parent;
    applyAttrs(div, match[1]);
    nodes.push(div);
  }
  return nodes;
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
    options: [],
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
      if (this.id === "chapterTree") {
        this.children = parseChapterTreeDom(this._innerHTML, this);
        this.childNodes = this.children;
      } else if (this.id === "questionGrid" || this.id === "typeFilters") {
        this.children = parseButtonChildren(this._innerHTML, this);
        this.childNodes = this.children;
      } else if (this.id === "mcqOptions") {
        this.children = parseOptionChildren(this._innerHTML, this);
        this.childNodes = this.children;
      } else if (this.tagName === "TEMPLATE") {
        this.content = { childNodes: [{ nodeType: 3, textContent: this._innerHTML }] };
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
    matches(selector) {
      return selector.split(",").some(s => matchesSelector(this, s.trim()));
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
      const parts = String(selector || "").trim().split(/\s+/).filter(Boolean);
      if (!parts.length) return [];
      let roots = [this];
      for (const part of parts) {
        const next = [];
        const seen = new Set();
        const walk = node => {
          for (const child of node.children || []) {
            if (matchesSelector(child, part) && !seen.has(child)) {
              seen.add(child);
              next.push(child);
            }
            walk(child);
          }
        };
        for (const r of roots) walk(r);
        roots = next;
      }
      return roots;
    },
  };
  el.classList = createClassList(el);
  return el;
}

function instrumentAppSource(src) {
  let out = src;
  out = out.replace(
    "function computeGlobalStats() {",
    "function computeGlobalStats() { if (window.__testHooks) window.__testHooks.globalScans++;"
  );
  out = out.replace(
    "function computeChapterStats(chNum) {",
    "function computeChapterStats(chNum) { if (window.__testHooks) window.__testHooks.chapterScans++;"
  );
  out = out.replace(
    "function computeDashboardSnapshot(forecastDays = 7, weakLimit = 5) {",
    "function computeDashboardSnapshot(forecastDays = 7, weakLimit = 5) { if (window.__testHooks) window.__testHooks.snapshotScans++;"
  );
  out = out.replace(
    "init();",
    "window.__appInternals = { state, getMemory: () => memory, getCacheState: () => ({ cachedGlobalStats, cachedGlobalStatsAt, cachedNextDueAt, cachedChapterStats, chapterTreeDirty }), openChapterParts, selectChapter, switchMode, toggleChapterTag, submitExam, applyCloudData, render, updateSidebarCounters, renderChapterTree, computeGlobalStats, computeChapterStats, invalidateStatsCache }; init();"
  );
  return out;
}

const INSTRUMENTED_APP_SOURCE = instrumentAppSource(appSource);

function createAppHarness({
  data = BIOCHEM_DATA,
  initialMemory = null,
  startNow = 1766640000000,
  partialChapters = null,
} = {}) {
  let currentNow = startNow;
  class FakeDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [currentNow]));
    }
    static now() {
      return currentNow;
    }
  }

  const byId = new Map();
  function ensureEl(id, tag = "div") {
    if (!byId.has(id)) byId.set(id, createElement(tag, id));
    return byId.get(id);
  }

  const workspace = createElement("div");
  workspace.className = "workspace";
  const topbar = createElement("header");
  topbar.className = "topbar";

  const modeBtns = ["practice", "study", "wrong", "bookmark", "review", "notes", "excluded", "exam", "materials"].map(mode => {
    const b = createElement("button");
    b.className = "mode-btn";
    b.dataset.mode = mode;
    return b;
  });

  const excludedChips = ["all", "outOfScope", "poop"].map(val => {
    const b = createElement("button");
    b.className = "chip";
    b.dataset.excluded = val;
    return b;
  });
  const excludedFilters = ensureEl("excludedFilters");
  excludedChips.forEach(c => excludedFilters.appendChild(c));

  const selfGradeBar = ensureEl("selfGradeBar");
  for (const grade of ["mastered", "fuzzy", "unmastered"]) {
    const b = createElement("button");
    b.dataset.grade = grade;
    selfGradeBar.appendChild(b);
  }

  const examScopeBtns = ["all", "part", "chapter", "wrong"].map(scope => {
    const b = createElement("button");
    b.dataset.scope = scope;
    return b;
  });
  const examScopeGroup = ensureEl("examScopeGroup");
  examScopeBtns.forEach(b => examScopeGroup.appendChild(b));

  const bmBtn = ensureEl("btnBookmark", "button");
  bmBtn.appendChild(createElement("span"));

  const storageMap = new Map();
  if (initialMemory) {
    storageMap.set("biochem_quiz_memory_v1", JSON.stringify(initialMemory));
  }
  const localStorage = {
    getItem(k) {
      return storageMap.has(k) ? storageMap.get(k) : null;
    },
    setItem(k, v) {
      storageMap.set(k, String(v));
    },
    removeItem(k) {
      storageMap.delete(k);
    },
  };

  let timerId = 1;
  const timers = new Map();
  function setTimeoutMock(fn, ms) {
    const id = timerId++;
    timers.set(id, { fn, ms });
    return id;
  }
  function clearTimeoutMock(id) {
    timers.delete(id);
  }
  function flushTimers() {
    const pending = [...timers.entries()];
    timers.clear();
    for (const [, entry] of pending) entry.fn();
  }

  let onChunkCb = null;
  let loadedSet = partialChapters ? new Set(partialChapters) : null;
  const initialData = loadedSet
    ? {
        meta: data.meta,
        chapters: data.chapters,
        questions: data.questions.filter(q => loadedSet.has(q.chapter)),
      }
    : {
        meta: data.meta,
        chapters: data.chapters,
        questions: data.questions.slice(),
      };

  const mockLoader = loadedSet
    ? {
        loadInitial: () => Promise.resolve(initialData),
        onChunk: fn => { onChunkCb = fn; },
        isChapterLoaded: ch => loadedSet.has(ch),
        isAllLoaded: () => true,
        ensureChapter: () => Promise.resolve(),
        ensureAll: () => Promise.resolve(),
        startBackgroundPrefetch: () => Promise.resolve(),
      }
    : null;

  let aiTutorMountOpts = null;
  const testHooks = { globalScans: 0, chapterScans: 0, snapshotScans: 0 };

  const documentListeners = new Map();
  const docEl = createElement("html");
  docEl.dataset.course = "biochem";
  docEl.dataset.theme = "dark";
  const bodyEl = createElement("body");
  bodyEl.dataset.course = "biochem";

  const documentMock = {
    documentElement: docEl,
    body: bodyEl,
    hidden: false,
    activeElement: null,
    getElementById: id => ensureEl(id),
    createElement: tag => createElement(tag),
    createTextNode: text => ({ nodeType: 3, textContent: String(text) }),
    querySelector(sel) {
      if (sel === ".workspace") return workspace;
      if (sel === ".topbar") return topbar;
      if (sel === ".left-sidebar" || sel === "#leftSidebar") return ensureEl("leftSidebar");
      if (sel === ".right-sheet" || sel === "#rightSheet") return ensureEl("rightSheet");
      return null;
    },
    querySelectorAll(sel) {
      if (sel === ".mode-btn") return modeBtns;
      if (sel === "#excludedFilters .chip") return excludedChips;
      return [];
    },
    addEventListener(type, fn) {
      if (!documentListeners.has(type)) documentListeners.set(type, []);
      documentListeners.get(type).push(fn);
    },
    removeEventListener() {},
  };

  class MockFileReader {
    readAsText(file) {
      this.result = file._content;
      if (typeof this.onload === "function") this.onload();
    }
  }

  const windowMock = {
    innerWidth: 1440,
    location: { protocol: "http:", search: "", hash: "", href: "http://localhost/biochem.html", pathname: "/biochem.html" },
    history: { replaceState() {}, pushState() {} },
    localStorage,
    document: documentMock,
    URLSearchParams,
    FileReader: MockFileReader,
    confirm: () => true,
    alert: () => {},
    addEventListener() {},
    removeEventListener() {},
    getSelection: () => ({ toString: () => "" }),
    FocusManager: {
      preserveFocus: (_c, fn) => fn(),
      openModalDialog(dialog) { if (dialog) dialog.open = true; },
      closeModalDialog(dialog) { if (dialog) dialog.open = false; },
    },
    LiveAnnouncer: { announce() {} },
    QuizAiTutor: {
      mount(opts) {
        aiTutorMountOpts = opts;
        return {
          syncContext() {},
          toggle() {},
          isOpen() { return false; },
          close() {},
        };
      },
      renderMarkdown: text => String(text || ""),
      onKatexReady() {},
    },
    __testHooks: testHooks,
    BIOCHEM_DATA: initialData,
  };

  if (mockLoader) {
    windowMock.CourseLoader = { createLoader: () => mockLoader };
  }

  const ctx = {
    window: windowMock,
    document: documentMock,
    localStorage,
    navigator: {},
    location: windowMock.location,
    history: windowMock.history,
    Date: FakeDate,
    setTimeout: setTimeoutMock,
    clearTimeout: clearTimeoutMock,
    setInterval: () => 1,
    clearInterval: () => {},
    requestAnimationFrame: fn => fn(),
    cancelAnimationFrame: () => {},
    FileReader: MockFileReader,
    URLSearchParams,
    HTMLElement: Object,
    Element: Object,
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
    fetch: () => Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) }),
    console,
    Math,
    JSON,
    Object,
    Array,
    Map,
    Set,
    String,
    Number,
    Boolean,
    Promise,
    Error,
    SyntaxError,
  };
  vm.createContext(ctx);
  vm.runInContext(utilsSource, ctx, { filename: "utils.js" });
  vm.runInContext(syncMergeSource, ctx, { filename: "sync-merge.js" });
  ctx.window.SyncMerge = ctx.SyncMerge;
  vm.runInContext(courseConfigSource, ctx, { filename: "course-config.js" });
  vm.runInContext(progressBackupSource, ctx, { filename: "progress-backup.js" });
  vm.runInContext(INSTRUMENTED_APP_SOURCE, ctx, { filename: "app.js" });

  return {
    window: windowMock,
    document: documentMock,
    $,
    ensureEl,
    modeBtns,
    testHooks,
    flushTimers,
    getInternals: () => windowMock.__appInternals,
    getAiTutorOpts: () => aiTutorMountOpts,
    setNow(ts) { currentNow = ts; },
    getNow() { return currentNow; },
    resetCounters() {
      testHooks.globalScans = 0;
      testHooks.chapterScans = 0;
      testHooks.snapshotScans = 0;
      ensureEl("chapterTree")._innerHTMLWrites = 0;
    },
    emitChunk(chNum, qs, meta = { source: "demand" }) {
      if (loadedSet) loadedSet.add(chNum);
      if (onChunkCb) onChunkCb(chNum, qs, meta);
    },
  };

  function $(id) {
    return ensureEl(id);
  }
}

function assertSidebarMatchesGroundTruth(h, label) {
  const internals = h.getInternals();
  const expected = internals.computeGlobalStats();
  assert.equal(h.$("dueCountBadge").textContent, expected.due, `${label}: dueCountBadge mismatch`);
  assert.equal(h.$("navDueCount").textContent, expected.due, `${label}: navDueCount mismatch`);
  assert.equal(h.$("navWrongCount").textContent, expected.wrongBook, `${label}: navWrongCount mismatch`);
  assert.equal(h.$("navBookmarkCount").textContent, expected.bookmarks, `${label}: navBookmarkCount mismatch`);
  assert.equal(h.$("navNotesCount").textContent, expected.notes, `${label}: navNotesCount mismatch`);
  assert.equal(h.$("navExcludedCount").textContent, expected.excluded, `${label}: navExcludedCount mismatch`);
  return expected;
}

// ---------------------------------------------------------------------------
// 1. Read-only transitions: 0 full-bank scans and 0 #chapterTree.innerHTML writes
// ---------------------------------------------------------------------------
{
  const h = createAppHarness();
  const internals = h.getInternals();
  const chapterTree = h.$("chapterTree");
  assert(chapterTree.children.length > 0, "Initial home render must populate #chapterTree");
  assert.equal(h.testHooks.snapshotScans, 1, "Initial boot on home runs 1 dashboard snapshot");

  // 1a. Click chapter 1 (Part 1)
  h.resetCounters();
  internals.selectChapter(1);
  assert.equal(h.testHooks.globalScans, 0, "selectChapter(1): 0 global scans");
  assert.equal(h.testHooks.chapterScans, 0, "selectChapter(1): 0 chapter scans");
  assert.equal(chapterTree._innerHTMLWrites, 0, "selectChapter(1): 0 #chapterTree.innerHTML rebuilds");
  const ch1Btn = chapterTree.querySelector('.ch-item[data-chapter="1"]');
  assert(ch1Btn && ch1Btn.classList.contains("active"), "ch1 must have .active");
  assert.equal(ch1Btn.getAttribute("aria-current"), "true", "ch1 must have aria-current=true");
  const part1Group = chapterTree.querySelector('.part-group[data-part="1"]');
  assert(part1Group.querySelector(".part-toggle").querySelector(".part-current"), "Part 1 must show .part-current badge");

  // 1b. Switch to chapter 10 (different part)
  const ch10Meta = BIOCHEM_DATA.chapters.find(c => c.chapter === 10);
  h.resetCounters();
  internals.selectChapter(10);
  assert.equal(h.testHooks.globalScans, 0, "selectChapter(10): 0 global scans");
  assert.equal(h.testHooks.chapterScans, 0, "selectChapter(10): 0 chapter scans");
  assert.equal(chapterTree._innerHTMLWrites, 0, "selectChapter(10): 0 #chapterTree.innerHTML rebuilds");
  assert(!ch1Btn.classList.contains("active"), "ch1 must lose .active");
  assert.equal(ch1Btn.getAttribute("aria-current"), null, "ch1 must remove aria-current");
  const ch10Btn = chapterTree.querySelector('.ch-item[data-chapter="10"]');
  assert(ch10Btn && ch10Btn.classList.contains("active"), "ch10 must gain .active");
  assert.equal(ch10Btn.getAttribute("aria-current"), "true", "ch10 must gain aria-current=true");
  assert(!part1Group.querySelector(".part-toggle").querySelector(".part-current"), "Part 1 must remove .part-current");
  const ch10PartGroup = chapterTree.querySelector(`.part-group[data-part="${ch10Meta.part}"]`);
  assert(ch10PartGroup.querySelector(".part-toggle").querySelector(".part-current"), `Part ${ch10Meta.part} must gain .part-current`);

  // 1c. Part collapse/expand sync in place
  internals.openChapterParts.add("1");
  h.resetCounters();
  internals.render(false);
  assert.equal(chapterTree._innerHTMLWrites, 0, "part collapse sync must not rewrite innerHTML");
  assert(!part1Group.classList.contains("collapsed"), "Part 1 must uncollapse in place");
  assert.equal(part1Group.querySelector(".part-toggle").getAttribute("aria-expanded"), "true");

  // 1d. Search keystrokes
  h.resetCounters();
  const searchInput = h.$("globalSearch");
  for (const q of ["酶", "酶促", "ATP", ""]) {
    searchInput.value = q;
    searchInput.dispatchEvent({ type: "input", target: searchInput });
    h.flushTimers();
  }
  assert.equal(h.testHooks.globalScans, 0, "search keystrokes: 0 global scans");
  assert.equal(h.testHooks.chapterScans, 0, "search keystrokes: 0 chapter scans");
  assert.equal(chapterTree._innerHTMLWrites, 0, "search keystrokes: 0 #chapterTree.innerHTML rebuilds");

  // 1e. Filter changes (type, status, tag, excluded)
  h.resetCounters();
  const typeSel = h.$("typeSelect");
  typeSel.value = "A1";
  typeSel.dispatchEvent({ type: "change", target: typeSel });
  const statusSel = h.$("statusFilter");
  statusSel.value = "unseen";
  statusSel.dispatchEvent({ type: "change", target: statusSel });
  statusSel.value = "all";
  statusSel.dispatchEvent({ type: "change", target: statusSel });
  typeSel.value = "all";
  typeSel.dispatchEvent({ type: "change", target: typeSel });
  assert.equal(h.testHooks.globalScans, 0, "filter changes: 0 global scans");
  assert.equal(h.testHooks.chapterScans, 0, "filter changes: 0 chapter scans");
  assert.equal(chapterTree._innerHTMLWrites, 0, "filter changes: 0 #chapterTree.innerHTML rebuilds");

  // 1f. Mode switches (study, wrong, bookmark, notes, excluded, practice)
  h.resetCounters();
  for (const mode of ["study", "wrong", "bookmark", "notes", "excluded", "practice"]) {
    internals.switchMode(mode);
  }
  assert.equal(h.testHooks.globalScans, 0, "mode switches: 0 global scans");
  assert.equal(h.testHooks.chapterScans, 0, "mode switches: 0 chapter scans");
  assert.equal(chapterTree._innerHTMLWrites, 0, "mode switches: 0 #chapterTree.innerHTML rebuilds");
}

// ---------------------------------------------------------------------------
// 2. Mutation parity across all 12 mutation paths
// ---------------------------------------------------------------------------
{
  const h = createAppHarness();
  const internals = h.getInternals();
  internals.selectChapter(1);
  const firstQ = internals.state.list[0];
  assert(firstQ, "Chapter 1 must have questions");

  // 2a. #btnBookmark
  h.$("btnBookmark").click();
  let gt = assertSidebarMatchesGroundTruth(h, "#btnBookmark add");
  assert.equal(gt.bookmarks, 1);
  h.$("btnBookmark").click();
  gt = assertSidebarMatchesGroundTruth(h, "#btnBookmark remove");
  assert.equal(gt.bookmarks, 0);

  // 2b. #noteInput (empty -> non-empty invalidates; non-empty -> non-empty stays cached; non-empty -> empty invalidates)
  const noteInput = h.$("noteInput");
  noteInput.value = "重点记住限速酶";
  noteInput.dispatchEvent({ type: "input", target: noteInput });
  gt = assertSidebarMatchesGroundTruth(h, "#noteInput add");
  assert.equal(gt.notes, 1);

  h.resetCounters();
  noteInput.value = "重点记住限速酶（补充）";
  noteInput.dispatchEvent({ type: "input", target: noteInput });
  assert.equal(h.testHooks.globalScans, 0, "#noteInput non-empty edit must not scan bank");

  noteInput.value = "   ";
  noteInput.dispatchEvent({ type: "input", target: noteInput });
  gt = assertSidebarMatchesGroundTruth(h, "#noteInput clear");
  assert.equal(gt.notes, 0);

  // 2c. onAppendNote
  h.getAiTutorOpts().onAppendNote("AI 总结要点");
  gt = assertSidebarMatchesGroundTruth(h, "onAppendNote");
  assert.equal(gt.notes, 1);

  // 2d. #btnWrongResolve
  const mem = internals.getMemory();
  mem.records[firstQ.id] = {
    ...(mem.records[firstQ.id] || {}),
    status: "wrong",
    wrongCount: 1,
    wrongResolved: false,
    nextReviewAt: h.getNow(),
  };
  internals.invalidateStatsCache();
  internals.updateSidebarCounters();
  assert.equal(h.$("navWrongCount").textContent, 1);
  h.$("btnWrongResolve").click();
  gt = assertSidebarMatchesGroundTruth(h, "#btnWrongResolve");
  assert.equal(gt.wrongBook, 0);

  // 2e. toggleQuestionTag (#btnTagOutOfScope)
  const ch1Before = internals.computeChapterStats(1).total;
  h.$("btnTagOutOfScope").click();
  gt = assertSidebarMatchesGroundTruth(h, "toggleQuestionTag outOfScope");
  assert.equal(gt.excluded, 1);
  const ch1RatioAfterTag = h.$("chapterTree").querySelector('.ch-item[data-chapter="1"] .ch-ratio').textContent;
  assert.equal(ch1RatioAfterTag, `0/${ch1Before - 1}`, "toggleQuestionTag must update chapter ratio");

  // 2f. toggleChapterTag (chapter 2 excluded -> .ch-excluded and .ch-mini-tags rebuilt)
  h.resetCounters();
  internals.toggleChapterTag(2, "outOfScope");
  assert(h.$("chapterTree")._innerHTMLWrites >= 1, "toggleChapterTag must rebuild #chapterTree");
  const ch2Btn = h.$("chapterTree").querySelector('.ch-item[data-chapter="2"]');
  assert(ch2Btn.classList.contains("ch-excluded"), "ch2 must have .ch-excluded after toggleChapterTag");
  assert(ch2Btn.querySelector(".ch-mini-tags"), "ch2 must show .ch-mini-tags badge");
  assertSidebarMatchesGroundTruth(h, "toggleChapterTag on");
  internals.toggleChapterTag(2, "outOfScope");
  const ch2BtnCleared = h.$("chapterTree").querySelector('.ch-item[data-chapter="2"]');
  assert(!ch2BtnCleared.classList.contains("ch-excluded"), "ch2 must clear .ch-excluded");
  assertSidebarMatchesGroundTruth(h, "toggleChapterTag off");

  // 2g. submitExam
  const mcqQs = BIOCHEM_DATA.questions.filter(q => q.chapter === 3 && q.type === "mcq").slice(0, 2);
  internals.state.exam.active = true;
  internals.state.exam.submitted = false;
  internals.state.exam.questions = mcqQs;
  internals.state.exam.answers = {
    [mcqQs[0].id]: mcqQs[0].answer,
    [mcqQs[1].id]: mcqQs[1].answer === "A" ? "B" : "A",
  };
  internals.submitExam();
  gt = assertSidebarMatchesGroundTruth(h, "submitExam");
  assert(gt.done >= 2 && gt.wrongBook >= 1, "submitExam must update global stats");
  const ch3Ratio = h.$("chapterTree").querySelector('.ch-item[data-chapter="3"] .ch-ratio').textContent;
  assert(ch3Ratio.startsWith("2/"), `submitExam must update chapter 3 ratio, got ${ch3Ratio}`);

  // 2h. applyCloudData (chapter counts + future due-time cache refresh)
  const ch4Qs = BIOCHEM_DATA.questions.filter(q => q.chapter === 4).slice(0, 2);
  const cloudFutureDueAt = h.getNow() + 60_000;
  internals.applyCloudData({
    version: 1,
    updatedAt: h.getNow() + 1000,
    records: {
      [ch4Qs[0].id]: {
        status: "wrong",
        wrongCount: 1,
        wrongResolved: false,
        bookmarked: true,
        note: "cloud note",
        nextReviewAt: h.getNow(),
        updatedAt: h.getNow() + 1000,
      },
      [ch4Qs[1].id]: {
        status: "mastered",
        nextReviewAt: cloudFutureDueAt,
        updatedAt: h.getNow() + 1000,
      },
    },
  }, false, 0, new Set());
  assertSidebarMatchesGroundTruth(h, "applyCloudData");
  const ch4Ratio = h.$("chapterTree").querySelector('.ch-item[data-chapter="4"] .ch-ratio').textContent;
  assert(ch4Ratio.startsWith("2/"), `applyCloudData must update chapter 4 ratio, got ${ch4Ratio}`);
  const cloudCacheAfter = internals.getCacheState();
  assert.equal(cloudCacheAfter.cachedChapterStats.get(4)?.done, 2, "applyCloudData must refresh cachedChapterStats for chapter 4");
  assert.equal(cloudCacheAfter.cachedNextDueAt, cloudFutureDueAt, "applyCloudData must refresh cachedNextDueAt from cloud record");
  const dueBeforeBoundary = h.$("dueCountBadge").textContent;
  h.setNow(cloudFutureDueAt + 1000);
  internals.updateSidebarCounters();
  assert.equal(h.$("dueCountBadge").textContent, dueBeforeBoundary + 1, "advancing past cloud-synced cachedNextDueAt must refresh due count");

  // 2i. applyImportedBackup (via #importJsonInput + #btnConfirmImport)
  const ch5Q = BIOCHEM_DATA.questions.find(q => q.chapter === 5);
  const backupJson = JSON.stringify({
    course: "biochem",
    records: {
      [ch5Q.id]: {
        status: "correct",
        bookmarked: true,
        note: "imported note",
        nextReviewAt: h.getNow() + 86400000,
      },
    },
    prefs: { chapterTags: {} },
  });
  h.$("importJsonInput").dispatchEvent({
    type: "change",
    target: { files: [{ _content: backupJson }], value: "backup.json" },
  });
  h.$("btnConfirmImport").click();
  gt = assertSidebarMatchesGroundTruth(h, "applyImportedBackup");
  assert.equal(gt.done, 1);
  assert.equal(gt.bookmarks, 1);
  assert.equal(gt.notes, 1);

  // 2j. #btnResetChapter
  internals.selectChapter(5);
  h.$("btnResetChapter").click();
  gt = assertSidebarMatchesGroundTruth(h, "#btnResetChapter");
  assert.equal(gt.done, 0);
  assert.equal(gt.bookmarks, 0);
  assert.equal(gt.notes, 0);

  // 2k. #btnResetAll
  internals.selectChapter(1);
  h.$("btnBookmark").click();
  assert.equal(h.$("navBookmarkCount").textContent, 1);
  h.$("btnResetAll").click();
  gt = assertSidebarMatchesGroundTruth(h, "#btnResetAll");
  assert.equal(gt.done, 0);
  assert.equal(gt.bookmarks, 0);
  assert.equal(gt.notes, 0);
}

// ---------------------------------------------------------------------------
// 2l. loader.onChunk partial shard loading invalidation
// ---------------------------------------------------------------------------
{
  const ch2Qs = BIOCHEM_DATA.questions.filter(q => q.chapter === 2);
  const h = createAppHarness({
    partialChapters: [1],
    initialMemory: {
      version: 1,
      records: {
        [ch2Qs[0].id]: { status: "correct", bookmarked: true, nextReviewAt: 0 },
      },
      prefs: { chapterTags: {} },
      lastSession: {},
      examHistory: [],
    },
  });
  await Promise.resolve();
  const internals = h.getInternals();
  internals.selectChapter(1);
  assert.equal(h.$("navBookmarkCount").textContent, 0, "Unloaded ch2 bookmark not counted yet");

  h.resetCounters();
  h.emitChunk(2, ch2Qs, { source: "demand" });
  h.flushTimers();
  assert(h.$("chapterTree")._innerHTMLWrites >= 1, "loader.onChunk must mark chapterTreeDirty and rebuild");
  const gt = assertSidebarMatchesGroundTruth(h, "loader.onChunk");
  assert.equal(gt.bookmarks, 1, "Loaded ch2 bookmark must be counted after chunk load");
  const ch2Ratio = h.$("chapterTree").querySelector('.ch-item[data-chapter="2"] .ch-ratio').textContent;
  assert.equal(ch2Ratio, `1/${ch2Qs.length}`, "ch2 ratio must reflect newly loaded shard");
}

// ---------------------------------------------------------------------------
// 3. Review-due time boundary & review mode invalidation
// ---------------------------------------------------------------------------
{
  const baseNow = 1766640000000;
  const q1 = BIOCHEM_DATA.questions[0];
  const h = createAppHarness({
    startNow: baseNow,
    initialMemory: {
      version: 1,
      records: {
        [q1.id]: {
          status: "fuzzy",
          attempts: 1,
          nextReviewAt: baseNow + 60_000,
          wrongResolved: false,
        },
      },
      prefs: { chapterTags: {} },
      lastSession: {},
      examHistory: [],
    },
  });
  const internals = h.getInternals();
  internals.selectChapter(1);
  assert.equal(h.$("navDueCount").textContent, 0, "Before due boundary: due === 0");

  // Still before due boundary -> cache stays warm (0 scans)
  h.setNow(baseNow + 30_000);
  h.resetCounters();
  internals.updateSidebarCounters();
  assert.equal(h.testHooks.globalScans, 0, "Before due boundary: cache stays warm");
  assert.equal(h.$("navDueCount").textContent, 0);

  // Cross due boundary -> cache invalidates automatically
  h.setNow(baseNow + 60_001);
  h.resetCounters();
  internals.updateSidebarCounters();
  assert.equal(h.testHooks.globalScans, 1, "Past due boundary: must recompute global stats");
  assert.equal(h.$("navDueCount").textContent, 1, "Past due boundary: due must become 1");
  assert.equal(h.$("dueCountBadge").textContent, 1);

  // Switching to review mode refreshes global stats
  h.resetCounters();
  internals.switchMode("review");
  assert.equal(h.testHooks.globalScans, 1, "switchMode('review') must refresh global stats");
  assert.equal(h.$("chapterTree")._innerHTMLWrites, 0, "switchMode('review') must still sync #chapterTree in place");
}

// ---------------------------------------------------------------------------
// 4. Before-and-after benchmark on the 2,174-question Biochemistry bank
// ---------------------------------------------------------------------------
{
  const h = createAppHarness();
  const internals = h.getInternals();
  internals.selectChapter(1);

  function median(values) {
    const sorted = values.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  const ITERS = 30;
  // Warmup
  for (let i = 0; i < 5; i++) {
    internals.invalidateStatsCache();
    internals.updateSidebarCounters();
    internals.renderChapterTree();
  }

  // Uncached (before): full scan + full #chapterTree.innerHTML rebuild
  const beforeSamples = [];
  for (let i = 0; i < ITERS; i++) {
    internals.invalidateStatsCache();
    const t0 = performance.now();
    internals.updateSidebarCounters();
    internals.renderChapterTree();
    beforeSamples.push(performance.now() - t0);
  }

  // Cached + in-place sync (after)
  const afterSamples = [];
  for (let i = 0; i < ITERS; i++) {
    internals.state.chapter = (i % 20) + 1;
    const t0 = performance.now();
    internals.updateSidebarCounters();
    internals.renderChapterTree();
    afterSamples.push(performance.now() - t0);
  }

  const beforeMed = median(beforeSamples);
  const afterMed = median(afterSamples);
  const speedup = afterMed > 0 ? beforeMed / afterMed : Infinity;
  assert(afterMed < beforeMed, `Cached in-place path (${afterMed.toFixed(4)} ms) must be faster than uncached (${beforeMed.toFixed(4)} ms)`);
  console.log(
    `BENCH: 2174-question sidebar render median = ${beforeMed.toFixed(4)} ms (uncached rebuild) vs ${afterMed.toFixed(4)} ms (cached + in-place sync) -> ${speedup.toFixed(1)}x faster`
  );
}

console.log(
  "OK: sidebar stats cache reuse, in-place #chapterTree DOM sync, all 12 mutation invalidation paths, partial shard loading, and review-due time boundary verified"
);
