import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const courseConfigSource = readFileSync(path.join(repoRoot, "course-config.js"), "utf8");
const courseLoaderSource = readFileSync(path.join(repoRoot, "course-loader.js"), "utf8");
const appSource = readFileSync(path.join(repoRoot, "app.js"), "utf8");

function buildLargeRecords(count = 2174) {
  const records = {};
  for (let i = 1; i <= count; i++) {
    const ch = ((i - 1) % 20) + 1;
    const id = `ch${String(ch).padStart(2, "0")}-${String(i).padStart(4, "0")}`;
    records[id] = {
      status: i % 3 === 0 ? "wrong" : "mastered",
      userChoice: "A",
      attempts: 2,
      wrongCount: i % 3 === 0 ? 1 : 0,
      correctStreak: i % 3 === 0 ? 0 : 2,
      intervalDays: i % 3 === 0 ? 1 : 6,
      lastReviewedAt: 1700000000000 + i * 1000,
      updatedAt: 1700000000000 + i * 1000,
      nextReviewAt: 1700500000000 + i * 1000,
      bookmarked: i % 10 === 0,
      note: i % 7 === 0 ? `Review note for item ${i}: key enzyme pathway and regulation.` : "",
      wrongResolved: false,
      outOfScope: false,
      poop: false,
    };
  }
  return records;
}

function makeChapterQuestions(chNum, count = 4) {
  const qs = [];
  for (let i = 1; i <= count; i++) {
    qs.push({
      id: `ch${String(chNum).padStart(2, "0")}-${String(i).padStart(3, "0")}`,
      chapter: chNum,
      num: i,
      type: "mcq",
      subType: "A1",
      stem: `Chapter ${chNum} Question ${i} stem`,
      options: { A: "Option A", B: "Option B", C: "Option C", D: "Option D" },
      answer: "A",
      explanation: "Sample explanation",
    });
  }
  return qs;
}

function createMockClassList(el) {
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
  };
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
    textContent: "",
    value: "",
    disabled: false,
    inert: false,
    open: false,
    scrollTop: 0,
    checked: false,
    files: [],
    options: [],
    classList: null,
    get className() {
      return this._className;
    },
    set className(val) {
      this._className = String(val ?? "");
    },
    get innerHTML() {
      return this._innerHTML;
    },
    set innerHTML(val) {
      this._innerHTML = String(val ?? "");
      if (this._innerHTML === "") {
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
    remove() {},
    setAttribute(k, v) {
      attributes.set(k, String(v));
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
    closest() {
      return null;
    },
    contains(node) {
      return node === this;
    },
    querySelector(sel) {
      const target = String(sel || "").toUpperCase();
      for (const child of this.children) {
        if (child.tagName === target) return child;
      }
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };
  el.classList = createMockClassList(el);
  return el;
}

function createFakeTimers() {
  let nextId = 1;
  const timers = new Map();
  let now = 1700000100000;
  return {
    now: () => now,
    advance(ms) {
      now += ms;
    },
    setTimeout(fn, delay = 0) {
      const id = nextId++;
      timers.set(id, { id, fn, runAt: now + Math.max(0, Number(delay) || 0) });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    flushBy(ms) {
      const target = now + ms;
      while (true) {
        let next = null;
        for (const t of timers.values()) {
          if (t.runAt <= target && (!next || t.runAt < next.runAt)) {
            next = t;
          }
        }
        if (!next) break;
        now = Math.max(now, next.runAt);
        timers.delete(next.id);
        next.fn();
      }
      now = target;
    },
    pendingCount() {
      return timers.size;
    },
  };
}

async function bootCourseEnv({
  courseId = "biochem",
  protocol = "https:",
  store = new Map(),
  cloudGetResponse = null,
  cloudPutResponse = null,
  useLoader = true,
} = {}) {
  const timers = createFakeTimers();
  const elementsById = new Map();
  const docListeners = new Map();
  const winListeners = new Map();

  const metrics = {
    getItemCalls: new Map(),
    setItemCalls: [],
    jsonParseCalls: [],
    jsonStringifyCalls: [],
    fetchCalls: [],
    fetchedShards: [],
  };

  function getEl(id, tag = "div") {
    if (!elementsById.has(id)) {
      elementsById.set(id, createElement(tag, id));
    }
    return elementsById.get(id);
  }

  // Pre-seed commonly queried controls
  getEl("btnPrev", "button");
  getEl("btnNext", "button");
  getEl("btnResetAll", "button");
  getEl("btnExportJson", "button");
  getEl("importJsonInput", "input");
  getEl("btnConfirmImport", "button");
  getEl("dataModal", "dialog");
  getEl("questionGrid", "div");
  getEl("mcqOptions", "div");
  const bookmarkSpan = createElement("span");
  getEl("btnBookmark", "button").appendChild(bookmarkSpan);
  const workspaceEl = createElement("div");
  const topbarEl = createElement("header");

  const documentElement = createElement("html");
  documentElement.dataset.course = courseId;

  const doc = {
    documentElement,
    head: createElement("head"),
    body: createElement("body"),
    hidden: false,
    activeElement: null,
    getElementById(id) {
      return getEl(id);
    },
    createElement(tag) {
      return createElement(tag);
    },
    createTextNode(text) {
      return { nodeType: 3, textContent: String(text ?? "") };
    },
    querySelector(sel) {
      if (sel === ".workspace") return workspaceEl;
      if (sel === ".topbar") return topbarEl;
      if (sel.startsWith("#")) return getEl(sel.slice(1));
      return null;
    },
    querySelectorAll() {
      return [];
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent(ev) {
      for (const fn of docListeners.get(ev.type) || []) fn(ev);
    },
  };

  const localStorage = {
    getItem(key) {
      metrics.getItemCalls.set(key, (metrics.getItemCalls.get(key) || 0) + 1);
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      const str = String(value);
      metrics.setItemCalls.push({ key, bytes: Buffer.byteLength(str, "utf8"), value: str });
      store.set(key, str);
    },
    removeItem(key) {
      store.delete(key);
    },
  };

  const manifest = {
    meta: { title: `${courseId} test bank` },
    chapters: [
      { chapter: 1, part: 1, title: "Chapter 1", count: 4 },
      { chapter: 2, part: 1, title: "Chapter 2", count: 4 },
      { chapter: 3, part: 1, title: "Chapter 3", count: 4 },
    ],
  };
  const shards = {
    1: makeChapterQuestions(1, 4),
    2: makeChapterQuestions(2, 4),
    3: makeChapterQuestions(3, 4),
  };

  const fetchImpl = async (url, init = {}) => {
    const method = (init.method || "GET").toUpperCase();
    const u = String(url);
    metrics.fetchCalls.push({ url: u, method, body: init.body });

    if (u.includes("manifest.json")) {
      return { ok: true, status: 200, json: async () => manifest };
    }
    const shardMatch = u.match(/ch(\d+)\.json/);
    if (shardMatch) {
      const chNum = Number(shardMatch[1]);
      metrics.fetchedShards.push(chNum);
      return { ok: true, status: 200, json: async () => shards[chNum] || [] };
    }
    if (u.includes("/api/sync")) {
      if (method === "PUT") {
        const resp = cloudPutResponse || { ok: true, backend: "d1", rev: 2, exists: true };
        return { ok: true, status: 200, json: async () => resp };
      }
      const resp = cloudGetResponse || { ok: true, backend: "d1", rev: 1, exists: false };
      return { ok: true, status: 200, json: async () => resp };
    }
    if (u.includes("/api/reactions")) {
      return { ok: true, status: 200, json: async () => ({ ok: true, thumbsDown: 0, poop: 0 }) };
    }
    return { ok: false, status: 404, json: async () => ({ error: "not found" }) };
  };

  const trackedJSON = {
    parse(text, reviver) {
      const str = String(text);
      metrics.jsonParseCalls.push({ bytes: Buffer.byteLength(str, "utf8") });
      return JSON.parse(str, reviver);
    },
    stringify(value, replacer, space) {
      const out = JSON.stringify(value, replacer, space);
      metrics.jsonStringifyCalls.push({ bytes: out ? Buffer.byteLength(out, "utf8") : 0 });
      return out;
    },
  };

  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(timers.now());
      else super(...args);
    }
    static now() {
      return timers.now();
    }
  }

  class MockFileReader {
    readAsText(file) {
      this.result = file._content;
      if (typeof this.onload === "function") this.onload();
    }
  }

  const sandbox = {
    console,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    RegExp,
    Error,
    SyntaxError,
    Promise,
    URLSearchParams,
    Blob,
    AbortController,
    Date: FakeDate,
    JSON: trackedJSON,
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
    HTMLElement: class HTMLElement {},
    FocusManager: {
      openModalDialog(dlg) { if (dlg) dlg.open = true; },
      closeModalDialog(dlg) { if (dlg) dlg.open = false; },
      initHeaderOverflowMenus() {},
    },
    FileReader: MockFileReader,
    document: doc,
    localStorage,
    fetch: fetchImpl,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    requestAnimationFrame: fn => timers.setTimeout(fn, 16),
    cancelAnimationFrame: id => timers.clearTimeout(id),
    location: { protocol, search: "", href: `${protocol}//example.test/${courseId}/` },
    history: { replaceState() {} },
    navigator: { clipboard: { writeText: async () => {} } },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    confirm: () => true,
    innerWidth: 1440,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    dispatchEvent(ev) {
      for (const fn of winListeners.get(ev.type) || []) fn(ev);
    },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(courseConfigSource, ctx, { filename: "course-config.js" });

  // Always preload globalKey for offline/fallback tests
  const globalKey = sandbox.QuizCourses[courseId].globalKey;
  sandbox[globalKey] = {
    meta: manifest.meta,
    chapters: manifest.chapters,
    questions: [...shards[1], ...shards[2], ...shards[3]],
  };

  if (useLoader) {
    vm.runInContext(courseLoaderSource, ctx, { filename: "course-loader.js" });
  }
  vm.runInContext(appSource, ctx, { filename: "app.js" });

  // Wait for loadInitial() microtasks and initial fetch promises
  for (let i = 0; i < 20; i++) {
    await Promise.resolve();
  }
  assert.equal(doc.body.innerHTML, "", `boot() failed with: ${doc.body.innerHTML}`);

  return {
    sandbox,
    doc,
    getEl,
    timers,
    metrics,
    store,
    resetMetrics() {
      metrics.getItemCalls.clear();
      metrics.setItemCalls.length = 0;
      metrics.jsonParseCalls.length = 0;
      metrics.jsonStringifyCalls.length = 0;
      metrics.fetchCalls.length = 0;
      metrics.fetchedShards.length = 0;
    },
  };
}

// ============================================================================
// Test 1: Startup with 2,174-record profile (WITH dedicated session key)
// ============================================================================
{
  const records = buildLargeRecords(2174);
  const fullMem = {
    version: 1,
    updatedAt: 1700000050000,
    prefsUpdatedAt: 1700000050000,
    sessionUpdatedAt: 1700000050000,
    records,
    prefs: { theme: "dark" },
    lastSession: {
      mode: "practice",
      chapter: 1,
      typeFilter: "all",
      statusFilter: "all",
      questionId: "ch01-001",
    },
    examHistory: [],
  };
  const fullMemStr = JSON.stringify(fullMem);
  const fullMemBytes = Buffer.byteLength(fullMemStr, "utf8");

  const sessObj = {
    lastSession: {
      mode: "practice",
      chapter: 2,
      typeFilter: "all",
      statusFilter: "all",
      questionId: "ch02-002",
    },
    sessionUpdatedAt: 1700000090000,
  };
  const sessStr = JSON.stringify(sessObj);

  const store = new Map([
    ["biochem_quiz_memory_v1", fullMemStr],
    ["biochem_quiz_session_v1", sessStr],
    ["medical_quiz_shared_sync_key_v1", "sync-token-123456"],
  ]);

  const env = await bootCourseEnv({ courseId: "biochem", store });

  // Assert startup read/parse budget
  assert.equal(
    env.metrics.getItemCalls.get("biochem_quiz_memory_v1") || 0,
    1,
    "Startup must call localStorage.getItem(STORAGE_KEY) at most once when session key exists"
  );
  const largeParses = env.metrics.jsonParseCalls.filter(c => c.bytes > 10000);
  assert.equal(
    largeParses.length,
    1,
    `Startup must JSON.parse STORAGE_KEY at most once (got ${largeParses.length})`
  );
  assert.equal(env.metrics.fetchedShards[0], 2, "Loader should predict chapter 2 from session key");
  assert.ok(
    env.getEl("qStem").innerHTML.includes("Chapter 2 Question 2"),
    `App should resume ch02-002 from newer session key, got: ${env.getEl("qStem").innerHTML}`
  );

  // ============================================================================
  // Test 2: Prev/Next navigation writes only tiny session key & zero cloud PUT
  // ============================================================================
  env.resetMetrics();

  env.getEl("btnNext").click();
  assert.ok(
    env.getEl("qStem").innerHTML.includes("Chapter 2 Question 3"),
    "Next button should advance to ch02-003"
  );

  // Flush debounce timer (120 ms) AND sync timer (5000 ms)
  env.timers.flushBy(5000);
  for (let i = 0; i < 5; i++) await Promise.resolve();

  const memWrites = env.metrics.setItemCalls.filter(c => c.key === "biochem_quiz_memory_v1");
  const sessWrites = env.metrics.setItemCalls.filter(c => c.key === "biochem_quiz_session_v1");
  const largeStringifies = env.metrics.jsonStringifyCalls.filter(c => c.bytes > 1000);
  const putSyncCalls = env.metrics.fetchCalls.filter(c => c.method === "PUT" && c.url.includes("/api/sync"));

  assert.equal(memWrites.length, 0, "Navigation must NOT write to STORAGE_KEY");
  assert.equal(largeStringifies.length, 0, "Navigation must NOT call JSON.stringify(memory)");
  assert.equal(putSyncCalls.length, 0, "Browse-only navigation must trigger zero PUT /api/sync requests");
  assert.equal(sessWrites.length, 1, "Navigation should write once to SESSION_STORAGE_KEY");
  assert.ok(
    sessWrites[0].bytes < 200,
    `Session write must be under 200 bytes (got ${sessWrites[0].bytes} bytes)`
  );

  // Navigate Prev and verify
  env.resetMetrics();
  env.getEl("btnPrev").click();
  env.timers.flushBy(200);
  assert.equal(
    env.metrics.setItemCalls.filter(c => c.key === "biochem_quiz_memory_v1").length,
    0,
    "Prev navigation must NOT write to STORAGE_KEY"
  );
  const prevSessParsed = JSON.parse(store.get("biochem_quiz_session_v1"));
  assert.equal(prevSessParsed.lastSession.questionId, "ch02-002");

  // ============================================================================
  // Test 3: Synchronous flush on visibilitychange (hidden) and pagehide
  // ============================================================================
  env.resetMetrics();
  env.getEl("btnNext").click(); // ch02-003, debounced 120ms (not yet written)
  assert.equal(
    env.metrics.setItemCalls.filter(c => c.key === "biochem_quiz_session_v1").length,
    0,
    "Debounced write should not fire synchronously before 120ms"
  );
  env.doc.hidden = true;
  env.doc.dispatchEvent({ type: "visibilitychange" });
  assert.equal(
    env.metrics.setItemCalls.filter(c => c.key === "biochem_quiz_session_v1").length,
    1,
    "visibilitychange(hidden) must flush pending session write synchronously"
  );
  assert.equal(JSON.parse(store.get("biochem_quiz_session_v1")).lastSession.questionId, "ch02-003");

  // Now test pagehide flush
  env.doc.hidden = false;
  env.resetMetrics();
  env.getEl("btnNext").click(); // ch02-004, debounced
  assert.equal(
    env.metrics.setItemCalls.filter(c => c.key === "biochem_quiz_session_v1").length,
    0
  );
  env.sandbox.dispatchEvent({ type: "pagehide" });
  assert.equal(
    env.metrics.setItemCalls.filter(c => c.key === "biochem_quiz_session_v1").length,
    1,
    "pagehide must flush pending session write synchronously"
  );
  assert.equal(JSON.parse(store.get("biochem_quiz_session_v1")).lastSession.questionId, "ch02-004");

  // Benchmark comparison: full memory vs session key stringify
  const ITER = 50;
  const t0 = performance.now();
  for (let i = 0; i < ITER; i++) JSON.stringify(fullMem);
  const fullMs = (performance.now() - t0) / ITER;

  const t1 = performance.now();
  for (let i = 0; i < ITER; i++) JSON.stringify(sessObj);
  const sessMs = (performance.now() - t1) / ITER;

  const sessBytes = sessWrites[0].bytes;
  const reductionPct = ((1 - sessBytes / fullMemBytes) * 100).toFixed(2);
  console.log(
    `BENCH: 2174-record full memory = ${fullMemBytes} B (${fullMs.toFixed(3)} ms/stringify) vs session key = ${sessBytes} B (${sessMs.toFixed(4)} ms/stringify) -> ${reductionPct}% smaller`
  );
}

// ============================================================================
// Test 4: Legacy profile (ONLY STORAGE_KEY, no session key)
// ============================================================================
{
  const records = buildLargeRecords(2174);
  const legacyMem = {
    version: 1,
    updatedAt: 1700000050000,
    prefsUpdatedAt: 1700000050000,
    sessionUpdatedAt: 1700000050000,
    records,
    prefs: { theme: "dark" },
    lastSession: {
      mode: "practice",
      chapter: 3,
      typeFilter: "all",
      statusFilter: "all",
      questionId: "ch03-003",
    },
    examHistory: [],
  };
  const store = new Map([["biochem_quiz_memory_v1", JSON.stringify(legacyMem)]]);

  const env = await bootCourseEnv({ courseId: "biochem", store });

  assert.equal(
    env.metrics.getItemCalls.get("biochem_quiz_memory_v1") || 0,
    1,
    "Legacy profile must call localStorage.getItem(STORAGE_KEY) exactly once across loader + app"
  );
  const largeParses = env.metrics.jsonParseCalls.filter(c => c.bytes > 10000);
  assert.equal(
    largeParses.length,
    1,
    `Legacy profile must JSON.parse STORAGE_KEY exactly once across loader + app (got ${largeParses.length})`
  );
  assert.equal(env.metrics.fetchedShards[0], 3, "Legacy profile should predict chapter 3");
  assert.ok(
    env.getEl("qStem").innerHTML.includes("Chapter 3 Question 3"),
    "Legacy profile should resume exact saved question ch03-003"
  );
}

// ============================================================================
// Test 5: Reload after browse-only navigation across all five courses
// ============================================================================
for (const courseId of ["biochem", "histology", "immunology", "mayuan", "anatomy"]) {
  const memKey = `${courseId}_quiz_memory_v1`;
  const sessKey = `${courseId}_quiz_session_v1`;
  const initialMem = {
    version: 1,
    updatedAt: 1700000010000,
    prefsUpdatedAt: 1700000010000,
    sessionUpdatedAt: 1700000010000,
    records: { "ch01-001": { status: "mastered", updatedAt: 1700000010000 } },
    prefs: { theme: "dark" },
    lastSession: {
      mode: "practice",
      chapter: 1,
      typeFilter: "all",
      statusFilter: "all",
      questionId: "ch01-001",
    },
    examHistory: [],
  };
  const store = new Map([[memKey, JSON.stringify(initialMem)]]);

  // First load: navigate Next twice to ch01-003 (browse-only)
  const env1 = await bootCourseEnv({ courseId, store });
  env1.getEl("btnNext").click();
  env1.getEl("btnNext").click();
  env1.timers.flushBy(200);

  // Confirm STORAGE_KEY still has ch01-001 while SESSION_STORAGE_KEY has ch01-003
  assert.equal(JSON.parse(store.get(memKey)).lastSession.questionId, "ch01-001");
  assert.equal(JSON.parse(store.get(sessKey)).lastSession.questionId, "ch01-003");

  // Reload in a fresh VM sharing the same localStorage
  const env2 = await bootCourseEnv({ courseId, store });
  assert.equal(
    env2.metrics.getItemCalls.get(memKey) || 0,
    1,
    `${courseId}: reload should read ${memKey} at most once`
  );
  assert.ok(
    env2.getEl("qStem").innerHTML.includes("Chapter 1 Question 3"),
    `${courseId}: reload must resume ch01-003 after browse-only navigation`
  );
}

// ============================================================================
// Test 6: Cloud sync (applyCloudData), backup import, and btnResetAll sync session key
// ============================================================================
{
  const memKey = "biochem_quiz_memory_v1";
  const sessKey = "biochem_quiz_session_v1";
  const localMem = {
    version: 1,
    updatedAt: 1700000010000,
    prefsUpdatedAt: 1700000010000,
    sessionUpdatedAt: 1700000010000,
    records: { "ch01-001": { status: "mastered", updatedAt: 1700000010000 } },
    prefs: { theme: "dark" },
    lastSession: {
      mode: "practice",
      chapter: 1,
      typeFilter: "all",
      statusFilter: "all",
      questionId: "ch01-001",
    },
    examHistory: [],
  };
  const store = new Map([
    [memKey, JSON.stringify(localMem)],
    ["medical_quiz_shared_sync_key_v1", "sync-token-abcdef"],
    [
      "biochem_quiz_sync_cfg_v1",
      JSON.stringify({ key: "sync-token-abcdef", lastSyncedAt: 1700000010000, pending: false, baseRev: 1 }),
    ],
  ]);

  // 6A. Cloud sync GET returns a newer lastSession
  const remoteData = {
    version: 1,
    updatedAt: 1700000500000,
    prefsUpdatedAt: 1700000010000,
    sessionUpdatedAt: 1700000500000,
    records: { "ch01-001": { status: "mastered", updatedAt: 1700000010000 } },
    prefs: { theme: "dark" },
    lastSession: {
      mode: "practice",
      chapter: 2,
      typeFilter: "all",
      statusFilter: "all",
      questionId: "ch02-004",
    },
    examHistory: [],
  };

  const env = await bootCourseEnv({
    courseId: "biochem",
    store,
    cloudGetResponse: { ok: true, backend: "d1", rev: 5, exists: true, data: remoteData },
  });
  for (let i = 0; i < 10; i++) await Promise.resolve();

  const afterCloudSess = JSON.parse(store.get(sessKey));
  assert.equal(
    afterCloudSess.lastSession.questionId,
    "ch02-004",
    "applyCloudData must immediately update SESSION_STORAGE_KEY when cloud has newer lastSession"
  );
  assert.equal(afterCloudSess.sessionUpdatedAt, 1700000500000);

  // 6B. Backup import immediately updates SESSION_STORAGE_KEY
  const backupPayload = {
    course: "biochem",
    version: 1,
    records: { "ch03-002": { status: "mastered", updatedAt: 1700000600000 } },
    prefs: { theme: "dark" },
    lastSession: {
      mode: "practice",
      chapter: 3,
      typeFilter: "all",
      statusFilter: "all",
      questionId: "ch03-002",
    },
    examHistory: [],
  };
  const importInput = env.getEl("importJsonInput");
  importInput.files = [{ _content: JSON.stringify(backupPayload) }];
  importInput.dispatchEvent({ type: "change", target: importInput });
  env.getEl("btnConfirmImport").click();

  const afterImportSess = JSON.parse(store.get(sessKey));
  assert.equal(
    afterImportSess.lastSession.questionId,
    "ch03-002",
    "applyImportedBackup must immediately update SESSION_STORAGE_KEY"
  );

  // 6C. Reset all immediately updates SESSION_STORAGE_KEY
  env.getEl("btnResetAll").click();
  const afterResetSess = JSON.parse(store.get(sessKey));
  assert.equal(
    afterResetSess.lastSession.chapter,
    1,
    "btnResetAll must reset SESSION_STORAGE_KEY to chapter 1"
  );
  assert.equal(
    afterResetSess.sessionUpdatedAt,
    0,
    "btnResetAll must reset sessionUpdatedAt to 0 in SESSION_STORAGE_KEY"
  );

  // 6D. Browse-only nav followed by a real progress save rides along updated lastSession
  env.timers.flushBy(5000);
  for (let i = 0; i < 5; i++) await Promise.resolve();
  env.resetMetrics();

  env.getEl("btnNext").click(); // navigate to ch01-002 (browse-only)
  env.timers.flushBy(200);
  assert.equal(
    env.metrics.fetchCalls.filter(c => c.method === "PUT" && c.url.includes("/api/sync")).length,
    0,
    "Browse-only navigation before bookmark must not trigger PUT /api/sync"
  );
  // Real progress edit: toggle bookmark on ch01-002
  env.getEl("btnBookmark").click();
  env.timers.flushBy(5000);
  for (let i = 0; i < 10; i++) await Promise.resolve();

  const putCalls = env.metrics.fetchCalls.filter(c => c.method === "PUT" && c.url.includes("/api/sync"));
  assert.ok(putCalls.length >= 1, "Real progress edit should trigger PUT /api/sync");
  const putBody = JSON.parse(putCalls[putCalls.length - 1].body);
  assert.equal(
    putBody.data.lastSession.questionId,
    "ch01-002",
    "Cloud PUT /api/sync payload must ride along the latest lastSession"
  );
  assert.ok(
    putBody.data.sessionUpdatedAt > 0,
    "Cloud PUT /api/sync payload must include updated sessionUpdatedAt"
  );
  assert.equal(
    JSON.parse(store.get(memKey)).lastSession.questionId,
    "ch01-002",
    "STORAGE_KEY saved on real progress edit must include latest lastSession"
  );
}

// ============================================================================
// Test 7: Offline file:// fallback mode works cleanly
// ============================================================================
{
  const store = new Map([
    [
      "biochem_quiz_memory_v1",
      JSON.stringify({
        version: 1,
        updatedAt: 1700000010000,
        sessionUpdatedAt: 1700000010000,
        records: { "ch01-001": { status: "mastered", updatedAt: 1700000010000 } },
        prefs: { theme: "dark" },
        lastSession: { mode: "practice", chapter: 1, typeFilter: "all", statusFilter: "all", questionId: "ch01-001" },
        examHistory: [],
      }),
    ],
    [
      "biochem_quiz_session_v1",
      JSON.stringify({
        lastSession: { mode: "practice", chapter: 2, typeFilter: "all", statusFilter: "all", questionId: "ch02-003" },
        sessionUpdatedAt: 1700000099000,
      }),
    ],
  ]);

  const env = await bootCourseEnv({ courseId: "biochem", protocol: "file:", store, useLoader: false });
  assert.equal(env.metrics.getItemCalls.get("biochem_quiz_memory_v1") || 0, 1);
  assert.ok(
    env.getEl("qStem").innerHTML.includes("Chapter 2 Question 3"),
    "Offline file:// mode should overlay newer session key and resume ch02-003"
  );
}

console.log(
  "OK: startup single-parse (session + legacy), tiny session-key navigation writes (<200 B, zero full stringify, zero PUT /api/sync), visibilitychange/pagehide flush, 5-course reload resume, cloud/import/reset sync, and file:// fallback verified"
);
