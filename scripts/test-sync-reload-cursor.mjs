import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { createMockD1, createMockDb } from "./_lib/mock-d1.mjs";
import { onRequestGet as bioGet, onRequestPut as bioPut } from "../functions/api/sync.js";
import { onRequestGet as histoGet, onRequestPut as histoPut } from "../functions/histology/api/sync.js";
import { onRequestGet as immunoGet, onRequestPut as immunoPut } from "../functions/immunology/api/sync.js";
import { onRequestGet as mayuanGet, onRequestPut as mayuanPut } from "../functions/mayuan/api/sync.js";
import { onRequestGet as anatomyGet, onRequestPut as anatomyPut } from "../functions/anatomy/api/sync.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const utilsSource = readFileSync(path.join(repoRoot, "utils.js"), "utf8");
const liveAnnouncerSource = readFileSync(path.join(repoRoot, "live-announcer.js"), "utf8");
const courseConfigSource = readFileSync(path.join(repoRoot, "course-config.js"), "utf8");
const courseLoaderSource = readFileSync(path.join(repoRoot, "course-loader.js"), "utf8");
const syncMergeSource = readFileSync(path.join(repoRoot, "sync-merge.js"), "utf8");
const appSource = readFileSync(path.join(repoRoot, "app.js"), "utf8");

const ROUTE_HANDLERS = {
  "/api/sync": { get: bioGet, put: bioPut },
  "/histology/api/sync": { get: histoGet, put: histoPut },
  "/immunology/api/sync": { get: immunoGet, put: immunoPut },
  "/mayuan/api/sync": { get: mayuanGet, put: mayuanPut },
  "/anatomy/api/sync": { get: anatomyGet, put: anatomyPut },
};

function makeRecord(n, extra = {}) {
  return {
    status: n % 3 === 0 ? "wrong" : "mastered",
    userChoice: "A",
    attempts: 2,
    wrongCount: n % 3 === 0 ? 1 : 0,
    correctStreak: n % 3 === 0 ? 0 : 2,
    intervalDays: n % 3 === 0 ? 1 : 6,
    lastReviewedAt: 1700000000000 + n * 1000,
    updatedAt: 1700000000000 + n * 1000,
    nextReviewAt: 1700500000000 + n * 1000,
    bookmarked: n % 10 === 0,
    note: n % 7 === 0 ? `Review note ${n}` : "",
    wrongResolved: false,
    outOfScope: false,
    poop: false,
    ...extra,
  };
}

function makeMemory(records, updatedAt = 1700000050000) {
  return {
    version: 1,
    updatedAt,
    prefsUpdatedAt: updatedAt,
    sessionUpdatedAt: updatedAt,
    records,
    prefs: { theme: "dark", chapterTags: {}, keyboardShortcuts: true },
    lastSession: {
      mode: "practice",
      chapter: 1,
      typeFilter: "all",
      statusFilter: "all",
      questionId: "ch01-001",
    },
    examHistory: [],
  };
}

function makeChapterQuestions(chNum, count = 4) {
  return Array.from({ length: count }, (_, idx) => {
    const i = idx + 1;
    return {
      id: `ch${String(chNum).padStart(2, "0")}-${String(i).padStart(3, "0")}`,
      chapter: chNum,
      num: i,
      type: "mcq",
      subType: "A1",
      stem: `Chapter ${chNum} Question ${i}`,
      options: { A: "A", B: "B", C: "C", D: "D" },
      answer: "A",
      explanation: "Explanation",
    };
  });
}

function createInstrumentedDb(sql) {
  const stats = {
    syncRecordsQueries: 0,
    syncRecordsRowsRead: 0,
    allQueries: [],
  };
  const baseDb = createMockDb(sql);
  const db = {
    prepare(text) {
      const prepared = baseDb.prepare(text);
      const isSyncRecordsSelect = /\bSELECT\b[\s\S]*\bFROM\s+sync_records\b/i.test(text);
      const wrapRunner = runner => ({
        first: async () => {
          stats.allQueries.push(text);
          const res = await runner.first();
          if (isSyncRecordsSelect) {
            stats.syncRecordsQueries++;
            if (res) stats.syncRecordsRowsRead += 1;
          }
          return res;
        },
        all: async () => {
          stats.allQueries.push(text);
          const res = await runner.all();
          if (isSyncRecordsSelect) {
            stats.syncRecordsQueries++;
            stats.syncRecordsRowsRead += Array.isArray(res?.results) ? res.results.length : 0;
          }
          return res;
        },
        run: async () => {
          stats.allQueries.push(text);
          return runner.run();
        },
        _batchExec: () => {
          stats.allQueries.push(text);
          const res = runner._batchExec();
          if (isSyncRecordsSelect) {
            stats.syncRecordsQueries++;
            stats.syncRecordsRowsRead += Array.isArray(res?.results) ? res.results.length : 0;
          }
          return res;
        },
      });
      return {
        ...wrapRunner(prepared),
        bind: (...args) => wrapRunner(prepared.bind(...args)),
        _raw: prepared._raw,
      };
    },
    batch: items => baseDb.batch(items),
  };
  const resetStats = () => {
    stats.syncRecordsQueries = 0;
    stats.syncRecordsRowsRead = 0;
    stats.allQueries.length = 0;
  };
  return { db, stats, resetStats };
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
    get className() { return this._className; },
    set className(val) { this._className = String(val ?? ""); },
    get innerHTML() { return this._innerHTML; },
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
    setAttribute(k, v) { attributes.set(k, String(v)); },
    getAttribute(k) { return attributes.has(k) ? attributes.get(k) : null; },
    removeAttribute(k) { attributes.delete(k); },
    focus() {},
    blur() {},
    select() {},
    showModal() { this.open = true; },
    close() { this.open = false; },
    scrollIntoView() {},
    getBoundingClientRect() { return { top: 0, bottom: 20, left: 0, right: 20, width: 20, height: 20 }; },
    closest() { return null; },
    contains(node) { return node === this; },
    querySelector(sel) {
      const target = String(sel || "").toUpperCase();
      for (const child of this.children) {
        if (child.tagName === target) return child;
      }
      return null;
    },
    querySelectorAll() { return []; },
  };
  el.classList = createMockClassList(el);
  return el;
}

async function bootCourseAgainstServer({ courseId = "biochem", store, serverEnv, failStorageKeys = null }) {
  const elementsById = new Map();
  const docListeners = new Map();
  const winListeners = new Map();
  const timers = new Map();
  let nextTimerId = 1;

  const metrics = {
    setItemCalls: [],
    syncRequests: [],
  };

  function getEl(id, tag = "div") {
    if (!elementsById.has(id)) elementsById.set(id, createElement(tag, id));
    return elementsById.get(id);
  }
  getEl("btnPrev", "button");
  getEl("btnNext", "button");
  getEl("btnResetAll", "button");
  getEl("btnExportJson", "button");
  getEl("importJsonInput", "input");
  getEl("btnConfirmImport", "button");
  getEl("dataModal", "dialog");
  getEl("questionGrid", "div");
  getEl("mcqOptions", "div");
  getEl("btnBookmark", "button").appendChild(createElement("span"));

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
    getElementById: id => getEl(id),
    createElement: tag => createElement(tag),
    createTextNode: text => ({ nodeType: 3, textContent: String(text ?? "") }),
    querySelector(sel) {
      if (sel === ".workspace") return workspaceEl;
      if (sel === ".topbar") return topbarEl;
      if (sel.startsWith("#")) return getEl(sel.slice(1));
      return null;
    },
    querySelectorAll: () => [],
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent(ev) {
      for (const fn of docListeners.get(ev.type) || []) fn(ev);
    },
  };

  const localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem(key, value) {
      const str = String(value);
      metrics.setItemCalls.push({ key, bytes: Buffer.byteLength(str, "utf8"), value: str });
      if (failStorageKeys && failStorageKeys.has(key)) {
        const err = new Error(`QuotaExceededError: failed to persist ${key}`);
        err.name = "QuotaExceededError";
        throw err;
      }
      store.set(key, str);
    },
    removeItem: key => store.delete(key),
  };

  const manifest = {
    meta: { title: `${courseId} test bank` },
    chapters: [
      { chapter: 1, part: 1, title: "Chapter 1", count: 4 },
      { chapter: 2, part: 1, title: "Chapter 2", count: 4 },
    ],
  };
  const shards = {
    1: makeChapterQuestions(1, 4),
    2: makeChapterQuestions(2, 4),
  };

  const syncPromises = [];

  const fetchImpl = async (url, init = {}) => {
    const method = (init.method || "GET").toUpperCase();
    const u = String(url);

    if (u.includes("manifest.json")) {
      return { ok: true, status: 200, json: async () => manifest };
    }
    const shardMatch = u.match(/ch(\d+)\.json/);
    if (shardMatch) {
      const chNum = Number(shardMatch[1]);
      return { ok: true, status: 200, json: async () => shards[chNum] || [] };
    }
    if (u.includes("/api/reactions")) {
      return { ok: true, status: 200, json: async () => ({ ok: true, thumbsDown: 0, poop: 0 }) };
    }
    if (u.includes("/api/sync")) {
      const parsedUrl = new URL(u, "https://quiz.test");
      const route = ROUTE_HANDLERS[parsedUrl.pathname];
      assert(route, `Unknown sync endpoint: ${parsedUrl.pathname}`);
      const handler = method === "PUT" ? route.put : route.get;
      const req = new Request(parsedUrl.toString(), {
        method,
        headers: init.headers || {},
        body: init.body,
      });
      const p = (async () => {
        const res = await handler({ env: serverEnv, request: req });
        const rawText = await res.text();
        const json = JSON.parse(rawText);
        metrics.syncRequests.push({
          url: u,
          pathname: parsedUrl.pathname,
          since: parsedUrl.searchParams.get("since"),
          base: parsedUrl.searchParams.get("base"),
          force: parsedUrl.searchParams.get("force"),
          method,
          requestBody: init.body ? JSON.parse(init.body) : null,
          status: res.status,
          responseBytes: Buffer.byteLength(rawText, "utf8"),
          responseJson: json,
        });
        return {
          ok: res.ok,
          status: res.status,
          json: async () => json,
        };
      })();
      syncPromises.push(p);
      return p;
    }
    return { ok: false, status: 404, json: async () => ({ error: "not found" }) };
  };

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
    Date,
    JSON,
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
    HTMLElement: class HTMLElement {},
    FocusManager: {
      openModalDialog(dlg) { if (dlg) dlg.open = true; },
      closeModalDialog(dlg) { if (dlg) dlg.open = false; },
      initHeaderOverflowMenus() {},
    },
    document: doc,
    localStorage,
    fetch: fetchImpl,
    setTimeout(fn, delay = 0) {
      const id = nextTimerId++;
      timers.set(id, { fn, delay });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    location: { protocol: "https:", search: "", href: `https://quiz.test/${courseId}/` },
    history: { replaceState() {} },
    navigator: { clipboard: { writeText: async () => {} } },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    scrollTo() {},
    innerWidth: 1280,
    innerHeight: 800,
    CSS: { escape: s => String(s) },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(utilsSource, ctx, { filename: "utils.js" });
  vm.runInContext(liveAnnouncerSource, ctx, { filename: "live-announcer.js" });
  vm.runInContext(courseConfigSource, ctx, { filename: "course-config.js" });
  vm.runInContext(courseLoaderSource, ctx, { filename: "course-loader.js" });
  vm.runInContext(syncMergeSource, ctx, { filename: "sync-merge.js" });
  vm.runInContext(appSource, ctx, { filename: "app.js" });

  // Drain microtasks until initial sync completes
  for (let i = 0; i < 20; i++) {
    await Promise.resolve();
    if (syncPromises.length) await Promise.all(syncPromises.slice());
  }
  assert.equal(doc.body.innerHTML, "", `boot() failed with: ${doc.body.innerHTML}`);

  return { metrics, store };
}

async function seedCourse(putFn, pathName, env, key, records) {
  const req = new Request(`https://quiz.test${pathName}`, {
    method: "PUT",
    headers: { "X-Sync-Key": key, "Content-Type": "application/json" },
    body: JSON.stringify({ data: makeMemory(records) }),
  });
  const res = await putFn({ env, request: req });
  assert.equal(res.status, 200);
  return res.json();
}

// ============================================================================
// Main test suite
// ============================================================================
const { sql } = createMockD1();
const { db, stats, resetStats } = createInstrumentedDb(sql);
const serverEnv = {
  SYNC_DB: db,
  ALLOW_NEW_SYNC_KEYS: "1",
  SYNC_AUTH_FAIL_LIMIT: "100",
  SYNC_IP_RPM_LIMIT: "500",
};

const syncKey = "reload-cursor-test-key";
const initialRecords = {
  "ch01-001": makeRecord(1),
  "ch01-002": makeRecord(2),
  "ch02-001": makeRecord(3),
};
const seeded = await seedCourse(bioPut, "/api/sync", serverEnv, syncKey, initialRecords);
const baseRev = seeded.rev;
assert(baseRev > 0);

// 1) Clean reload with unchanged cloud state (direct localStorage read when SESSION_STORAGE_KEY exists)
{
  resetStats();
  const mem = makeMemory(initialRecords);
  const store = new Map([
    ["biochem_quiz_memory_v1", JSON.stringify(mem)],
    ["biochem_quiz_session_v1", JSON.stringify({ lastSession: mem.lastSession, sessionUpdatedAt: mem.sessionUpdatedAt })],
    ["medical_quiz_shared_sync_key_v1", syncKey],
    ["biochem_quiz_sync_cfg_v1", JSON.stringify({ key: syncKey, lastSyncedAt: mem.updatedAt, pending: false, replace: false, baseRev })],
  ]);

  const { metrics } = await bootCourseAgainstServer({ courseId: "biochem", store, serverEnv });
  assert.equal(metrics.syncRequests.length, 1, "Expected exactly 1 startup sync request");
  const req = metrics.syncRequests[0];
  assert.equal(req.method, "GET");
  assert.equal(req.since, String(baseRev), "Clean reload must send since=<baseRev>");
  assert.equal(req.base, null, "Clean reload with non-zero since does not need separate base param");
  assert.equal(req.responseJson.ok, true);
  assert.equal(req.responseJson.exists, true);
  assert.equal(req.responseJson.rev, baseRev);
  assert.equal(req.responseJson.data, null, "Unchanged cloud state must return data: null");
  assert.equal(stats.syncRecordsQueries, 0, "Clean reload must run 0 sync_records queries");
  assert.equal(stats.syncRecordsRowsRead, 0, "Clean reload must read 0 sync_records rows");

  const memWrites = metrics.setItemCalls.filter(c => c.key === "biochem_quiz_memory_v1");
  const sessWrites = metrics.setItemCalls.filter(c => c.key === "biochem_quiz_session_v1");
  assert.equal(memWrites.length, 0, "Clean reload must perform 0 localStorage writes to STORAGE_KEY");
  assert.equal(sessWrites.length, 0, "Clean reload must perform 0 localStorage writes to SESSION_STORAGE_KEY");
}

// 2) Clean reload via course-loader.js handoff (no SESSION_STORAGE_KEY present)
{
  resetStats();
  const mem = makeMemory(initialRecords);
  const store = new Map([
    ["biochem_quiz_memory_v1", JSON.stringify(mem)],
    ["medical_quiz_shared_sync_key_v1", syncKey],
    ["biochem_quiz_sync_cfg_v1", JSON.stringify({ key: syncKey, lastSyncedAt: mem.updatedAt, pending: false, replace: false, baseRev })],
  ]);

  const { metrics } = await bootCourseAgainstServer({ courseId: "biochem", store, serverEnv });
  assert.equal(metrics.syncRequests.length, 1);
  assert.equal(metrics.syncRequests[0].since, String(baseRev), "Loader handoff clean reload must also resume baseRev");
  assert.equal(metrics.syncRequests[0].responseJson.data, null);
  assert.equal(stats.syncRecordsRowsRead, 0);
  assert.equal(metrics.setItemCalls.filter(c => c.key === "biochem_quiz_memory_v1").length, 0);
}

// 3) Course switching across all 5 courses with unchanged cloud state hits fast path
for (const [courseId, putFn, endpoint] of [
  ["histology", histoPut, "/histology/api/sync"],
  ["immunology", immunoPut, "/immunology/api/sync"],
  ["mayuan", mayuanPut, "/mayuan/api/sync"],
  ["anatomy", anatomyPut, "/anatomy/api/sync"],
]) {
  const courseSeed = await seedCourse(putFn, endpoint, serverEnv, syncKey, { "ch01-001": makeRecord(10) });
  resetStats();
  const mem = makeMemory({ "ch01-001": makeRecord(10) });
  const store = new Map([
    [`${courseId}_quiz_memory_v1`, JSON.stringify(mem)],
    ["medical_quiz_shared_sync_key_v1", syncKey],
    [`${courseId}_quiz_sync_cfg_v1`, JSON.stringify({ key: syncKey, lastSyncedAt: mem.updatedAt, pending: false, replace: false, baseRev: courseSeed.rev })],
  ]);
  const { metrics } = await bootCourseAgainstServer({ courseId, store, serverEnv });
  assert.equal(metrics.syncRequests.length, 1, `Expected 1 sync request for ${courseId}`);
  assert.equal(metrics.syncRequests[0].pathname, endpoint);
  assert.equal(metrics.syncRequests[0].since, String(courseSeed.rev));
  assert.equal(metrics.syncRequests[0].responseJson.data, null);
  assert.equal(stats.syncRecordsRowsRead, 0, `Expected 0 sync_records reads for ${courseId}`);
  assert.equal(metrics.setItemCalls.filter(c => c.key === `${courseId}_quiz_memory_v1`).length, 0);
}

// 4) Reload after another device made an incremental edit receives only delta rows
{
  const remoteEditReq = new Request(`https://quiz.test/api/sync?since=${baseRev}`, {
    method: "PUT",
    headers: { "X-Sync-Key": syncKey, "Content-Type": "application/json" },
    body: JSON.stringify({ data: makeMemory({ "ch02-001": makeRecord(99, { note: "from-other-device" }) }, 1700000900000) }),
  });
  const remoteEditRes = await bioPut({ env: serverEnv, request: remoteEditReq });
  assert.equal(remoteEditRes.status, 200);
  const remoteEditJson = await remoteEditRes.json();
  assert(remoteEditJson.rev > baseRev);

  resetStats();
  const mem = makeMemory(initialRecords);
  const store = new Map([
    ["biochem_quiz_memory_v1", JSON.stringify(mem)],
    ["medical_quiz_shared_sync_key_v1", syncKey],
    ["biochem_quiz_sync_cfg_v1", JSON.stringify({ key: syncKey, lastSyncedAt: mem.updatedAt, pending: false, replace: false, baseRev })],
  ]);

  const { metrics } = await bootCourseAgainstServer({ courseId: "biochem", store, serverEnv });
  assert.equal(metrics.syncRequests.length, 1);
  const req = metrics.syncRequests[0];
  assert.equal(req.method, "GET");
  assert.equal(req.since, String(baseRev));
  assert.equal(req.responseJson.reset, false);
  assert.deepEqual(Object.keys(req.responseJson.data.records), ["ch02-001"], "Only incremental delta record should be returned");
  assert.equal(stats.syncRecordsRowsRead, 1, "Only 1 changed sync_records row should be read");

  const updatedMem = JSON.parse(store.get("biochem_quiz_memory_v1"));
  assert.equal(updatedMem.records["ch02-001"].note, "from-other-device");
  assert.equal(updatedMem.records["ch01-001"].attempts, 2, "Unchanged local records remain intact");
  const updatedCfg = JSON.parse(store.get("biochem_quiz_sync_cfg_v1"));
  assert.equal(updatedCfg.baseRev, remoteEditJson.rev);
}

// 5) Dirty reload (syncCfg.pending === true) boots with revision = 0 and uploads all local records
{
  const currentRev = JSON.parse(
    await (await bioGet({
      env: serverEnv,
      request: new Request("https://quiz.test/api/sync", { headers: { "X-Sync-Key": syncKey } }),
    })).text()
  ).rev;

  const offlineRecords = {
    ...initialRecords,
    "ch01-003": makeRecord(500, { note: "edited-offline-before-reload" }),
  };
  const mem = makeMemory(offlineRecords, 1700001000000);
  const store = new Map([
    ["biochem_quiz_memory_v1", JSON.stringify(mem)],
    ["medical_quiz_shared_sync_key_v1", syncKey],
    ["biochem_quiz_sync_cfg_v1", JSON.stringify({ key: syncKey, lastSyncedAt: 1700000050000, pending: true, replace: false, baseRev: currentRev })],
  ]);

  const { metrics } = await bootCourseAgainstServer({ courseId: "biochem", store, serverEnv });
  assert.equal(metrics.syncRequests.length, 1);
  const req = metrics.syncRequests[0];
  assert.equal(req.method, "PUT");
  assert.equal(req.since, "0", "Dirty reload must keep revision = 0");
  assert.equal(req.base, String(currentRev), "Dirty reload must still send base=<baseRev>");
  assert.equal(
    req.requestBody.data.records["ch01-003"].note,
    "edited-offline-before-reload",
    "Offline edit must be uploaded in full record map"
  );
  const updatedCfg = JSON.parse(store.get("biochem_quiz_sync_cfg_v1"));
  assert.equal(updatedCfg.pending, false);
  assert(updatedCfg.baseRev > currentRev);
}

// 6) Pending force replace (syncCfg.replace === true) boots with revision = 0 and sends force=1
{
  const currentRev = (await (await bioGet({
    env: serverEnv,
    request: new Request("https://quiz.test/api/sync", { headers: { "X-Sync-Key": syncKey } }),
  })).json()).rev;

  const replaceRecords = { "ch01-001": makeRecord(777, { note: "replaced-locally" }) };
  const mem = makeMemory(replaceRecords, 1700001100000);
  const store = new Map([
    ["biochem_quiz_memory_v1", JSON.stringify(mem)],
    ["medical_quiz_shared_sync_key_v1", syncKey],
    ["biochem_quiz_sync_cfg_v1", JSON.stringify({ key: syncKey, lastSyncedAt: 1700000050000, pending: true, replace: true, baseRev: currentRev })],
  ]);

  const { metrics } = await bootCourseAgainstServer({ courseId: "biochem", store, serverEnv });
  assert.equal(metrics.syncRequests.length, 1);
  const req = metrics.syncRequests[0];
  assert.equal(req.method, "PUT");
  assert.equal(req.since, "0");
  assert.equal(req.force, "1");
  const updatedCfg = JSON.parse(store.get("biochem_quiz_sync_cfg_v1"));
  assert.equal(updatedCfg.replace, false);
  assert.equal(updatedCfg.pending, false);
}

// 7) Cross-device force=1 reset still returns reset: true and full reset snapshot when queried with since = oldBaseRev
{
  const preReset = await (await bioGet({
    env: serverEnv,
    request: new Request("https://quiz.test/api/sync", { headers: { "X-Sync-Key": syncKey } }),
  })).json();
  const oldBaseRev = preReset.rev;

  // Device B runs a force=1 reset to a brand new record set
  const resetRes = await bioPut({
    env: serverEnv,
    request: new Request("https://quiz.test/api/sync?force=1", {
      method: "PUT",
      headers: { "X-Sync-Key": syncKey, "Content-Type": "application/json" },
      body: JSON.stringify({ data: makeMemory({ "ch02-002": makeRecord(888, { note: "post-reset" }) }, 1700002000000) }),
    }),
  });
  assert.equal(resetRes.status, 200);
  const resetJson = await resetRes.json();

  // Device A reloads cleanly with its stale oldBaseRev and old local records
  const mem = makeMemory({ "ch01-001": makeRecord(777, { note: "stale-before-reset" }) }, 1700001100000);
  const store = new Map([
    ["biochem_quiz_memory_v1", JSON.stringify(mem)],
    ["medical_quiz_shared_sync_key_v1", syncKey],
    ["biochem_quiz_sync_cfg_v1", JSON.stringify({ key: syncKey, lastSyncedAt: 1700001100000, pending: false, replace: false, baseRev: oldBaseRev })],
  ]);

  const { metrics } = await bootCourseAgainstServer({ courseId: "biochem", store, serverEnv });
  assert.equal(metrics.syncRequests.length, 1);
  const req = metrics.syncRequests[0];
  assert.equal(req.method, "GET");
  assert.equal(req.since, String(oldBaseRev));
  assert.equal(req.responseJson.reset, true, "Cross-device force=1 reset must return reset: true");
  assert.deepEqual(Object.keys(req.responseJson.data.records), ["ch02-002"]);

  const restoredMem = JSON.parse(store.get("biochem_quiz_memory_v1"));
  assert.deepEqual(Object.keys(restoredMem.records), ["ch02-002"], "Stale local records must be cleared on reset");
  assert.equal(restoredMem.records["ch02-002"].note, "post-reset");
  const updatedCfg = JSON.parse(store.get("biochem_quiz_sync_cfg_v1"));
  assert.equal(updatedCfg.baseRev, resetJson.rev);
}

// 8) Missing or corrupted STORAGE_KEY while SYNC_CFG_KEY retains baseRev > 0 boots with revision = 0 and recovers from D1
{
  const currentRev = (await (await bioGet({
    env: serverEnv,
    request: new Request("https://quiz.test/api/sync", { headers: { "X-Sync-Key": syncKey } }),
  })).json()).rev;

  for (const [label, rawValue] of [
    ["missing", undefined],
    ["corrupt-json", "{not-valid-json"],
    ["null-json", "null"],
    ["array-json", "[]"],
    ["missing-records", JSON.stringify({ prefs: { theme: "dark" } })],
  ]) {
    const store = new Map([
      ["medical_quiz_shared_sync_key_v1", syncKey],
      ["biochem_quiz_sync_cfg_v1", JSON.stringify({ key: syncKey, lastSyncedAt: 1700002000000, pending: false, replace: false, baseRev: currentRev })],
    ]);
    if (rawValue !== undefined) {
      store.set("biochem_quiz_memory_v1", rawValue);
    }

    const { metrics } = await bootCourseAgainstServer({ courseId: "biochem", store, serverEnv });
    assert.equal(metrics.syncRequests.length, 1, `Expected 1 sync request for ${label}`);
    const req = metrics.syncRequests[0];
    assert.equal(req.method, "GET", `Expected GET for ${label}`);
    assert.equal(req.since, "0", `Case ${label} must fall back to since=0 to recover from D1`);
    assert.equal(req.base, String(currentRev), `Case ${label} must pass base=<baseRev>`);
    assert(req.responseJson.data !== null, `Case ${label} must receive full snapshot from D1`);

    const recoveredMem = JSON.parse(store.get("biochem_quiz_memory_v1"));
    assert.equal(recoveredMem.records["ch02-002"].note, "post-reset", `Case ${label} must restore cloud records`);
  }
}

// 8b) localStorage write failure on STORAGE_KEY must NOT advance baseRev independently
{
  const preFail = await (await bioGet({
    env: serverEnv,
    request: new Request("https://quiz.test/api/sync", { headers: { "X-Sync-Key": syncKey } }),
  })).json();
  const oldRev = preFail.rev;
  const oldMem = makeMemory({ "ch02-002": makeRecord(888, { note: "post-reset" }) }, 1700002000000);

  // Another device writes a new delta record to D1
  const deltaRes = await bioPut({
    env: serverEnv,
    request: new Request(`https://quiz.test/api/sync?since=${oldRev}`, {
      method: "PUT",
      headers: { "X-Sync-Key": syncKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        data: makeMemory({ "ch01-004": makeRecord(404, { note: "must-not-be-skipped" }) }, 1700003000000),
      }),
    }),
  });
  assert.equal(deltaRes.status, 200);
  const deltaJson = await deltaRes.json();
  assert(deltaJson.rev > oldRev);

  // First boot: STORAGE_KEY write throws QuotaExceededError while SYNC_CFG_KEY still writes
  const store = new Map([
    ["biochem_quiz_memory_v1", JSON.stringify(oldMem)],
    ["medical_quiz_shared_sync_key_v1", syncKey],
    ["biochem_quiz_sync_cfg_v1", JSON.stringify({ key: syncKey, lastSyncedAt: 1700002000000, pending: false, replace: false, baseRev: oldRev })],
  ]);

  const firstBoot = await bootCourseAgainstServer({
    courseId: "biochem",
    store,
    serverEnv,
    failStorageKeys: new Set(["biochem_quiz_memory_v1"]),
  });
  assert.equal(firstBoot.metrics.syncRequests.length, 1);
  assert.equal(firstBoot.metrics.syncRequests[0].since, String(oldRev));
  assert.equal(firstBoot.metrics.syncRequests[0].responseJson.rev, deltaJson.rev);

  // STORAGE_KEY still holds oldMem, so SYNC_CFG_KEY.baseRev must NOT have advanced to deltaJson.rev
  const persistedMemAfterFail = JSON.parse(store.get("biochem_quiz_memory_v1"));
  assert.equal(persistedMemAfterFail.records["ch01-004"], undefined, "Failed STORAGE_KEY write must leave old local records untouched");
  const persistedCfgAfterFail = JSON.parse(store.get("biochem_quiz_sync_cfg_v1"));
  assert.equal(
    persistedCfgAfterFail.baseRev,
    oldRev,
    "baseRev must NOT advance when STORAGE_KEY write fails"
  );

  // Second boot (storage recovered): must still request since=oldRev and pull ch01-004
  const secondBoot = await bootCourseAgainstServer({ courseId: "biochem", store, serverEnv });
  assert.equal(secondBoot.metrics.syncRequests.length, 1);
  assert.equal(secondBoot.metrics.syncRequests[0].since, String(oldRev), "Reload after failed write must re-fetch from oldRev");
  assert.deepEqual(Object.keys(secondBoot.metrics.syncRequests[0].responseJson.data.records), ["ch01-004"]);

  const recoveredMem = JSON.parse(store.get("biochem_quiz_memory_v1"));
  assert.equal(recoveredMem.records["ch01-004"].note, "must-not-be-skipped", "Reload after failed write must recover cloud delta");
  const recoveredCfg = JSON.parse(store.get("biochem_quiz_sync_cfg_v1"));
  assert.equal(recoveredCfg.baseRev, deltaJson.rev, "baseRev should advance once STORAGE_KEY write succeeds");
}

// 8c) localStorage write failure during cross-device force=1 reset must NOT advance baseRev
{
  const preReset = await (await bioGet({
    env: serverEnv,
    request: new Request("https://quiz.test/api/sync", { headers: { "X-Sync-Key": syncKey } }),
  })).json();
  const oldRev = preReset.rev;
  const staleMem = makeMemory({ "ch01-004": makeRecord(404, { note: "before-second-reset" }) }, 1700003000000);

  const resetRes = await bioPut({
    env: serverEnv,
    request: new Request("https://quiz.test/api/sync?force=1", {
      method: "PUT",
      headers: { "X-Sync-Key": syncKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        data: makeMemory({ "ch02-003": makeRecord(909, { note: "reset-after-quota-fail" }) }, 1700004000000),
      }),
    }),
  });
  assert.equal(resetRes.status, 200);
  const resetJson = await resetRes.json();
  assert(resetJson.rev > oldRev);

  const store = new Map([
    ["biochem_quiz_memory_v1", JSON.stringify(staleMem)],
    ["medical_quiz_shared_sync_key_v1", syncKey],
    ["biochem_quiz_sync_cfg_v1", JSON.stringify({ key: syncKey, lastSyncedAt: 1700003000000, pending: false, replace: false, baseRev: oldRev })],
  ]);

  const firstBoot = await bootCourseAgainstServer({
    courseId: "biochem",
    store,
    serverEnv,
    failStorageKeys: new Set(["biochem_quiz_memory_v1"]),
  });
  assert.equal(firstBoot.metrics.syncRequests.length, 1);
  assert.equal(firstBoot.metrics.syncRequests[0].responseJson.reset, true);
  assert.equal(JSON.parse(store.get("biochem_quiz_sync_cfg_v1")).baseRev, oldRev, "baseRev must NOT advance on failed reset persistence");

  const secondBoot = await bootCourseAgainstServer({ courseId: "biochem", store, serverEnv });
  assert.equal(secondBoot.metrics.syncRequests.length, 1);
  assert.equal(secondBoot.metrics.syncRequests[0].since, String(oldRev));
  assert.equal(secondBoot.metrics.syncRequests[0].responseJson.reset, true);
  const restoredMem = JSON.parse(store.get("biochem_quiz_memory_v1"));
  assert.deepEqual(Object.keys(restoredMem.records), ["ch02-003"]);
  assert.equal(restoredMem.records["ch02-003"].note, "reset-after-quota-fail");
  assert.equal(JSON.parse(store.get("biochem_quiz_sync_cfg_v1")).baseRev, resetJson.rev);
}

// 9) Local node:sqlite before-and-after benchmark (2,174 Biochemistry records across 20 iterations)
{
  const benchKey = "bench-2174-records-key";
  const bulkRecords = Object.fromEntries(
    Array.from({ length: 2174 }, (_, i) => [`ch${String((i % 20) + 1).padStart(2, "0")}-${String(i + 1).padStart(4, "0")}`, makeRecord(i + 1)])
  );
  const seededBulk = await seedCourse(bioPut, "/api/sync", serverEnv, benchKey, bulkRecords);
  const rev = seededBulk.rev;

  async function measure(query) {
    const times = [];
    let rowsRead = 0;
    let payloadBytes = 0;
    for (let i = 0; i < 20; i++) {
      resetStats();
      const t0 = performance.now();
      const res = await bioGet({
        env: serverEnv,
        request: new Request(`https://quiz.test/api/sync?${query}`, {
          headers: { "X-Sync-Key": benchKey },
        }),
      });
      const text = await res.text();
      const dt = performance.now() - t0;
      assert.equal(res.status, 200);
      times.push(dt);
      rowsRead = stats.syncRecordsRowsRead;
      payloadBytes = Buffer.byteLength(text, "utf8");
    }
    times.sort((a, b) => a - b);
    const medianMs = times[Math.floor(times.length / 2)];
    return { rowsRead, payloadBytes, medianMs };
  }

  const before = await measure(`since=0&base=${rev}`);
  const after = await measure(`since=${rev}`);

  assert.equal(before.rowsRead, 2174, `Baseline should read 2,174 rows, got ${before.rowsRead}`);
  assert.equal(after.rowsRead, 0, `Clean reload should read 0 rows, got ${after.rowsRead}`);
  assert(before.payloadBytes > 300000, `Baseline payload should exceed 300 KB, got ${before.payloadBytes}`);
  assert(after.payloadBytes <= 128, `Clean reload payload should be ~98 bytes, got ${after.payloadBytes}`);

  console.log(
    `BENCH (2174 records, 20 iters): before(since=0&base=${rev}) = ${before.rowsRead} rows, ${before.payloadBytes} B, ${before.medianMs.toFixed(3)} ms median | ` +
    `after(since=${rev}) = ${after.rowsRead} rows, ${after.payloadBytes} B, ${after.medianMs.toFixed(3)} ms median`
  );
}

sql.close();
console.log("OK: reload cursor resume (clean reload, loader handoff, 5-course switch, incremental delta, dirty pending upload, force replace, cross-device force=1 reset, missing/corrupt storage recovery, storage write failure baseRev guard, 2174-record benchmark)");
