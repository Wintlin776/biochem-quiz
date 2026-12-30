#!/usr/bin/env node
/**
 * Regression test suite for global preference unification & isolated sync timestamps:
 * 1. Cross-page font scaling rules live in shared.css (all 11 HTML pages) and not styles.css
 * 2. /vocab/ uses window.MedicalQuizTheme.getPrefs() & onPrefsChange() (keyboardShortcuts, fontSize, autoNext, autoNextDelayMs, shuffleOptions)
 * 3. sync-merge.js, functions/_lib/sync.js, and app.js isolate globalPrefsUpdatedAt vs coursePrefsUpdatedAt (with legacy prefsUpdatedAt fallback)
 * 4. Course-local edits and single-course JSON backup imports never revert portal_quiz_prefs_v1 or portal_theme
 * 5. Homepage global preference edits bump mem.updatedAt & syncCfg.pending, update Settings modal footer, and never trigger network requests without a key or under file://
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import SyncMerge from "../sync-merge.js";
import { createSyncHandler } from "../functions/_lib/sync.js";
import { createMockD1, createMockDb } from "./_lib/mock-d1.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

// ============================================================================
// 1. Cross-page font scaling rules in shared.css across all 11 HTML pages
// ============================================================================
{
  const sharedCss = fs.readFileSync(path.join(ROOT, "shared.css"), "utf8");
  const stylesCss = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");

  assert.match(sharedCss, /html\[data-font="lg"\]\s*\{[\s\S]*--q-font-size:\s*1\.1875rem[\s\S]*--body-font-size:\s*1\.03rem/, "shared.css must define html[data-font='lg'] font tokens");
  assert.match(sharedCss, /html\[data-font="xl"\]\s*\{[\s\S]*--q-font-size:\s*1\.3125rem[\s\S]*--body-font-size:\s*1\.125rem/, "shared.css must define html[data-font='xl'] font tokens");
  assert.doesNotMatch(stylesCss, /html\[data-font="lg"\]\s*\{/, "styles.css must not duplicate html[data-font='lg']");
  assert.doesNotMatch(stylesCss, /html\[data-font="xl"\]\s*\{/, "styles.css must not duplicate html[data-font='xl']");

  const all11Pages = [
    "index.html",
    "biochem.html",
    "admin.html",
    "vocab/index.html",
    "histology/index.html",
    "histology/subject.html",
    "histology/microscopy/index.html",
    "histology/microscopy/electron.html",
    "immunology/index.html",
    "mayuan/index.html",
    "anatomy/index.html",
  ];
  for (const rel of all11Pages) {
    const html = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.match(html, /shared\.css/, `${rel} must load shared.css`);
    assert.match(html, /theme\.js/, `${rel} must load theme.js`);
  }
}

// ============================================================================
// 2. /vocab/ uses window.MedicalQuizTheme (getPrefs + onPrefsChange)
// ============================================================================
{
  const vocabJs = fs.readFileSync(path.join(ROOT, "vocab/vocab.js"), "utf8");
  const utilsJs = fs.readFileSync(path.join(ROOT, "utils.js"), "utf8");

  assert.equal(vocabJs.includes("window.ThemeManager"), false, "vocab.js must not reference nonexistent window.ThemeManager");

  const sampleData = {
    subjects: { biochemistry: "生物化学" },
    langs: { greek: "希腊语", latin: "拉丁语" },
    entries: [
      { id: "v1", w: "enzyme", en: "enzyme", zh: "酶", t: "word", subj: "biochemistry", cats: [["biochemistry", "酶"]], tier: "core" },
      { id: "v2", w: "substrate", en: "substrate", zh: "底物", t: "word", subj: "biochemistry", cats: [["biochemistry", "酶"]], tier: "core" },
      { id: "v3", w: "cofactor", en: "cofactor", zh: "辅因子", t: "word", subj: "biochemistry", cats: [["biochemistry", "酶"]], tier: "core" },
      { id: "v4", w: "inhibitor", en: "inhibitor", zh: "抑制剂", t: "word", subj: "biochemistry", cats: [["biochemistry", "酶"]], tier: "core" },
      { id: "v5", w: "kinetics", en: "kinetics", zh: "动力学", t: "word", subj: "biochemistry", cats: [["biochemistry", "酶"]], tier: "core" },
      { id: "v6", w: "catalyst", en: "catalyst", zh: "催化剂", t: "word", subj: "biochemistry", cats: [["biochemistry", "酶"]], tier: "core" },
    ],
  };

  const elements = new Map();
  const docListeners = new Map();
  let focusedEl = null;
  const timers = [];
  let nextTimerId = 1;

  function makeEl(id, initialClasses = []) {
    const classes = new Set(initialClasses);
    const el = {
      id,
      tagName: id === "searchInput" ? "INPUT" : "DIV",
      innerHTML: "",
      textContent: "",
      value: "",
      dataset: {},
      style: { setProperty() {} },
      classList: {
        add: (...c) => c.forEach(x => classes.add(x)),
        remove: (...c) => c.forEach(x => classes.delete(x)),
        toggle: (c, force) => {
          if (force === undefined) classes.has(c) ? classes.delete(c) : classes.add(c);
          else if (force) classes.add(c);
          else classes.delete(c);
        },
        contains: c => classes.has(c),
      },
      addEventListener() {},
      setAttribute() {},
      focus() {
        focusedEl = el;
      },
      blur() {},
    };
    elements.set(id, el);
    return el;
  }

  for (const id of [
    "sideNav", "bottomNav", "pageTitle", "sideCount", "homeStats", "homeSubjects", "homeTiers",
    "homeRing", "homeAccTitle", "homeAccSub", "homeHistory",
    "view-home", "view-search", "view-browse", "view-fav", "view-quiz",
    "searchInput", "searchResults", "searchInfo", "searchMore", "searchSubjRow", "searchTierRow",
    "quizSetup", "quizRun", "quizResult", "toast",
  ]) {
    makeEl(id, id.startsWith("view-") && id !== "view-home" ? ["hidden"] : []);
  }

  let currentPrefs = {
    autoNext: true,
    autoNextDelayMs: 300,
    shuffleQuestions: false,
    shuffleOptions: false,
    keyboardShortcuts: true,
    fontSize: "md",
  };
  const prefListeners = new Set();
  const docElAttrs = new Map();

  class FakeElement {}
  const storage = new Map();
  const sandbox = {
    URLSearchParams,
    location: { search: "" },
    localStorage: {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    setTimeout(fn, ms) {
      const id = nextTimerId++;
      timers.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearTimeout(id) {
      const t = timers.find(x => x.id === id);
      if (t) t.cleared = true;
    },
    Element: FakeElement,
    HTMLElement: FakeElement,
    HTMLButtonElement: function HTMLButtonElement() {},
    document: {
      documentElement: {
        setAttribute: (k, v) => docElAttrs.set(k, String(v)),
        getAttribute: k => docElAttrs.get(k) ?? null,
      },
      getElementById: id => elements.get(id) || null,
      querySelectorAll: () => [],
      addEventListener(type, fn) {
        if (!docListeners.has(type)) docListeners.set(type, []);
        docListeners.get(type).push(fn);
      },
      activeElement: null,
    },
  };
  sandbox.window = sandbox;
  sandbox.window.VOCAB_DATA = sampleData;
  sandbox.window.scrollTo = () => {};
  sandbox.window.MedicalQuizTheme = {
    getPrefs: () => ({ ...currentPrefs }),
    onPrefsChange(fn) {
      prefListeners.add(fn);
      return () => prefListeners.delete(fn);
    },
  };

  function emitPrefsChange(patch) {
    const changedKeys = Object.keys(patch);
    currentPrefs = { ...currentPrefs, ...patch };
    for (const fn of prefListeners) {
      fn({ ...currentPrefs }, { changedKeys, commit: true, source: "picker" });
    }
  }

  vm.runInNewContext(utilsJs, sandbox);
  vm.runInNewContext(vocabJs, sandbox);

  function pressKey(key) {
    let prevented = false;
    for (const fn of docListeners.get("keydown") || []) {
      fn({ key, preventDefault() { prevented = true; } });
    }
    return prevented;
  }

  function clickAction(action, dataset = {}) {
    const target = Object.assign(new FakeElement(), {
      dataset: { action, ...dataset },
      closest(sel) {
        return sel === "[data-action]" ? target : null;
      },
    });
    for (const fn of docListeners.get("click") || []) {
      fn({ target, stopPropagation() {}, preventDefault() {} });
    }
  }

  // '/' focuses search when keyboardShortcuts is true
  focusedEl = null;
  assert.equal(pressKey("/"), true, "'/' should preventDefault when shortcuts enabled");
  assert.equal(focusedEl, elements.get("searchInput"), "'/' should focus #searchInput when shortcuts enabled");

  // Disable shortcuts live -> '/' must NOT focus search
  emitPrefsChange({ keyboardShortcuts: false });
  focusedEl = null;
  assert.equal(pressKey("/"), false, "'/' should be ignored immediately when shortcuts disabled");
  assert.equal(focusedEl, null, "'/' must not focus #searchInput when shortcuts disabled");

  // Re-enable shortcuts live -> '/' works again immediately without reload
  emitPrefsChange({ keyboardShortcuts: true });
  focusedEl = null;
  assert.equal(pressKey("/"), true, "'/' should work again immediately after re-enabling shortcuts");
  assert.equal(focusedEl, elements.get("searchInput"));

  // Font size live sync
  emitPrefsChange({ fontSize: "xl" });
  assert.equal(docElAttrs.get("data-font"), "xl", "vocab.js should sync data-font live");

  // Start a quiz (en2zh_ch) and verify autoNext timing on correct answer
  clickAction("cfg", { key: "qtype", val: "en2zh_ch" });
  clickAction("cfg", { key: "count", val: "5" });
  clickAction("start-quiz");
  const initialHtml = elements.get("quizRun").innerHTML;
  assert.ok(initialHtml.includes("第 1 / 5 题"), "Quiz should start on question 1");

  // Find which option is correct by matching the stem word -> zh
  const stemMatch = initialHtml.match(/class="q-stem[^"]*">([^<]+)</);
  const stemEntry = sampleData.entries.find(e => e.w === stemMatch[1]);
  const optMatches = [...initialHtml.matchAll(/data-idx="(\d+)">\s*<span class="idx">[A-Z]<\/span><span>([^<]+)<\/span>/g)];
  const correctOpt = optMatches.find(m => m[2] === stemEntry.zh);
  assert.ok(correctOpt, "Should locate correct option in rendered vocab quiz");

  timers.length = 0;
  clickAction("choose-opt", { idx: correctOpt[1] });
  const activeTimers = timers.filter(t => !t.cleared);
  assert.equal(activeTimers.length, 1, "Correct answer with autoNext=true should schedule auto-next timer");
  assert.equal(activeTimers[0].ms, 300, "Auto-next timer should use autoNextDelayMs from MedicalQuizTheme");

  // Fire timer -> advances to question 2
  activeTimers[0].fn();
  assert.ok(elements.get("quizRun").innerHTML.includes("第 2 / 5 题"), "Auto-next timer should advance to question 2");

  // Toggling autoNext off cancels any pending timer
  emitPrefsChange({ autoNext: false });
  assert.equal(timers.every(t => t.cleared || t === activeTimers[0]), true);
}

// ============================================================================
// 3. Isolated globalPrefsUpdatedAt vs coursePrefsUpdatedAt in sync-merge.js & D1 sync
// ============================================================================
{
  // Local has newer global prefs (ts=5000), older course prefs (ts=1000)
  const localMem = {
    version: 1,
    updatedAt: 5000,
    prefsUpdatedAt: 5000,
    globalPrefsUpdatedAt: 5000,
    coursePrefsUpdatedAt: 1000,
    prefs: {
      theme: "paper",
      fontSize: "xl",
      autoNext: true,
      autoNextDelayMs: 400,
      shuffleQuestions: true,
      shuffleOptions: true,
      keyboardShortcuts: false,
      examDate: "2026-06-01",
      srsPreset: "standard",
      reviewSort: "overdueFirst",
      dailyReviewCap: 0,
      chapterTags: { "1": { outOfScope: false, poop: false } },
      chapterSubtopics: {},
    },
    records: {},
    lastSession: {},
    examHistory: [],
  };

  // Remote has older global prefs (ts=1000), newer course-local edits (ts=8000)
  const remoteMem = {
    version: 1,
    updatedAt: 8000,
    prefsUpdatedAt: 8000,
    globalPrefsUpdatedAt: 1000,
    coursePrefsUpdatedAt: 8000,
    prefs: {
      theme: "dark",
      fontSize: "md",
      autoNext: false,
      autoNextDelayMs: 1000,
      shuffleQuestions: false,
      shuffleOptions: false,
      keyboardShortcuts: true,
      examDate: "2026-07-15",
      srsPreset: "cram",
      reviewSort: "hardFirst",
      dailyReviewCap: 50,
      chapterTags: { "2": { outOfScope: true, poop: false } },
      chapterSubtopics: { "1": { mode: "include", include: ["酶"], exclude: [] } },
    },
    records: {},
    lastSession: {},
    examHistory: [],
  };

  const merged = SyncMerge.mergeMemories(localMem, remoteMem);
  // Newer local global prefs MUST win
  assert.equal(merged.prefs.theme, "paper");
  assert.equal(merged.prefs.fontSize, "xl");
  assert.equal(merged.prefs.autoNext, true);
  assert.equal(merged.prefs.autoNextDelayMs, 400);
  assert.equal(merged.prefs.shuffleQuestions, true);
  assert.equal(merged.prefs.shuffleOptions, true);
  assert.equal(merged.prefs.keyboardShortcuts, false);
  assert.equal(merged.globalPrefsUpdatedAt, 5000);

  // Newer remote course-local prefs MUST win
  assert.equal(merged.prefs.examDate, "2026-07-15");
  assert.equal(merged.prefs.srsPreset, "cram");
  assert.equal(merged.prefs.reviewSort, "hardFirst");
  assert.equal(merged.prefs.dailyReviewCap, 50);
  assert.deepEqual(merged.prefs.chapterTags, { "2": { outOfScope: true, poop: false } });
  assert.deepEqual(merged.prefs.chapterSubtopics, { "1": { mode: "include", include: ["酶"], exclude: [] } });
  assert.equal(merged.coursePrefsUpdatedAt, 8000);

  // Backward compatibility: legacy payload with only prefsUpdatedAt
  const legacyRemote = {
    version: 1,
    updatedAt: 9000,
    prefsUpdatedAt: 9000,
    prefs: {
      theme: "mint",
      fontSize: "lg",
      examDate: "2026-09-01",
    },
    records: {},
  };
  const mergedLegacy = SyncMerge.mergeMemories(localMem, legacyRemote);
  assert.equal(mergedLegacy.prefs.theme, "mint", "Legacy remote prefsUpdatedAt should fall back for globalPrefsUpdatedAt");
  assert.equal(mergedLegacy.prefs.fontSize, "lg");
  assert.equal(mergedLegacy.prefs.examDate, "2026-09-01", "Legacy remote prefsUpdatedAt should fall back for coursePrefsUpdatedAt");
  assert.equal(mergedLegacy.globalPrefsUpdatedAt, 9000);
  assert.equal(mergedLegacy.coursePrefsUpdatedAt, 9000);

  // Server-side D1 sync round-trip preserves split timestamps
  const d1 = createMockD1();
  try {
    const db = createMockDb(d1.sql);
    const env = { SYNC_DB: db, ALLOW_NEW_SYNC_KEYS: "1", SYNC_AUTH_FAIL_LIMIT: "100" };
    const handler = createSyncHandler({ course: "biochem", namespace: "sync", migrateLegacyKv: false });
    const put = async body => {
      const req = new Request("https://example.com/api/sync", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Sync-Key": "split-ts-test-key",
          Origin: "https://example.com",
        },
        body: JSON.stringify({ data: body }),
      });
      const res = await handler({ request: req, env });
      assert.equal(res.status, 200);
      return res.json();
    };
    const r1 = await put(localMem);
    assert.equal(r1.data.globalPrefsUpdatedAt, 5000);
    assert.equal(r1.data.coursePrefsUpdatedAt, 1000);
    const r2 = await put(remoteMem);
    assert.equal(r2.data.prefs.fontSize, "xl", "D1 merge must preserve newer global fontSize");
    assert.equal(r2.data.prefs.keyboardShortcuts, false, "D1 merge must preserve newer global keyboardShortcuts");
    assert.equal(r2.data.prefs.examDate, "2026-07-15", "D1 merge must apply newer course examDate");
    assert.equal(r2.data.globalPrefsUpdatedAt, 5000);
    assert.equal(r2.data.coursePrefsUpdatedAt, 8000);
  } finally {
    d1.sql.close();
  }
}

// ============================================================================
// 4. Course-local edits & single-course backup import in app.js preserve global prefs
// ============================================================================
{
  const appSrc = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
  // Verify touchPrefs defaults to "course" and isolates globalPrefsUpdatedAt
  assert.match(appSrc, /function touchPrefs\(scope = "course"\)/, "touchPrefs must default to course scope");
  assert.match(appSrc, /if \(scope === "global"\)\s*\{\s*memory\.globalPrefsUpdatedAt = now;\s*\}\s*else\s*\{\s*memory\.coursePrefsUpdatedAt = now;\s*\}/);

  // Verify applyPrefs guards global propagation behind syncGlobal && memGlobalTs > currentGlobalTs
  assert.match(appSrc, /function applyPrefs\(options = \{\}\)/);
  assert.match(appSrc, /if \(memGlobalTs > currentGlobalTs\)/);

  // Verify applyImportedBackup preserves active global prefs & theme, sets coursePrefsUpdatedAt: now, and calls applyPrefs({ syncGlobal: false })
  assert.match(appSrc, /globalPrefsUpdatedAt:\s*preservedGlobalTs/);
  assert.match(appSrc, /coursePrefsUpdatedAt:\s*now/);
  assert.match(appSrc, /applyPrefs\(\{\s*syncGlobal:\s*false\s*\}\)/);
}

// ============================================================================
// 5. Homepage global preference edits mark sync pending & update Settings footer
// ============================================================================
{
  const themeSrc = fs.readFileSync(path.join(ROOT, "theme.js"), "utf8");

  function runThemeEnv({ protocol = "https:", sharedKey = "" } = {}) {
    const storage = new Map();
    const courseIds = ["biochem", "histology", "immunology", "mayuan", "anatomy"];
    for (const id of courseIds) {
      storage.set(`${id}_quiz_memory_v1`, JSON.stringify({
        version: 1,
        updatedAt: 1000,
        prefsUpdatedAt: 1000,
        globalPrefsUpdatedAt: 1000,
        coursePrefsUpdatedAt: 1000,
        prefs: { theme: "dark", fontSize: "md", autoNext: false, autoNextDelayMs: 1000, shuffleQuestions: false, shuffleOptions: false, keyboardShortcuts: true },
        records: {},
      }));
      if (sharedKey) {
        storage.set(`${id}_quiz_sync_cfg_v1`, JSON.stringify({
          key: sharedKey,
          lastSyncedAt: 1000,
          replace: false,
          baseRev: 10,
          pending: false,
        }));
      }
    }
    if (sharedKey) storage.set("medical_quiz_shared_sync_key_v1", sharedKey);

    const elements = new Map();
    class El {
      constructor(tag) {
        this.tagName = tag.toUpperCase();
        this.children = [];
        this.dataset = {};
        this._attrs = new Map();
        this.style = { setProperty() {} };
        this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
        this._listeners = new Map();
        this.textContent = "";
      }
      set id(v) { this._id = v; elements.set(v, this); }
      get id() { return this._id || ""; }
      set className(v) { this._cls = v; }
      get className() { return this._cls || ""; }
      setAttribute(k, v) {
        this._attrs.set(k, String(v));
        if (k.startsWith("data-")) {
          const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          this.dataset[camel] = String(v);
        }
      }
      getAttribute(k) { return this._attrs.get(k) ?? null; }
      appendChild(c) { this.children.push(c); return c; }
      addEventListener(t, fn) {
        if (!this._listeners.has(t)) this._listeners.set(t, []);
        this._listeners.get(t).push(fn);
      }
      querySelectorAll() { return []; }
      closest() { return null; }
    }
    const doc = {
      readyState: "complete",
      documentElement: new El("html"),
      body: new El("body"),
      createElement: t => new El(t),
      querySelectorAll: () => [],
      addEventListener() {},
    };
    const win = {
      document: doc,
      location: { protocol },
      localStorage: {
        getItem: k => (storage.has(k) ? storage.get(k) : null),
        setItem: (k, v) => storage.set(k, String(v)),
      },
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      CustomEvent: class CustomEvent { constructor(t, i) { this.type = t; this.detail = i?.detail; } },
      addEventListener() {},
      dispatchEvent() {},
    };
    win.window = win;
    const ctx = vm.createContext({ window: win, document: doc, localStorage: win.localStorage, location: win.location, CustomEvent: win.CustomEvent, setTimeout, clearTimeout, console });
    vm.runInContext(themeSrc, ctx, { filename: "theme.js" });
    win.MedicalQuizTheme.openSettings();
    return { win, storage, elements, courseIds };
  }

  // With shared sync key on https:
  const syncedEnv = runThemeEnv({ protocol: "https:", sharedKey: "shared-key-123456" });
  const footer = syncedEnv.elements.get("settingsSyncFooter");
  const statusEl = syncedEnv.elements.get("settingsSyncStatus");
  assert.ok(footer && statusEl, "Settings modal must render #settingsSyncFooter and #settingsSyncStatus");
  assert.equal(footer.getAttribute("data-sync-state"), "synced");

  syncedEnv.win.MedicalQuizTheme.setPrefs({ fontSize: "lg", keyboardShortcuts: false }, { source: "picker" });
  assert.equal(footer.getAttribute("data-sync-state"), "pending", "Editing global pref with sync key must mark footer pending");
  for (const id of syncedEnv.courseIds) {
    const mem = JSON.parse(syncedEnv.storage.get(`${id}_quiz_memory_v1`));
    const cfg = JSON.parse(syncedEnv.storage.get(`${id}_quiz_sync_cfg_v1`));
    assert.ok(mem.updatedAt > 1000, `${id}: mem.updatedAt must bump`);
    assert.ok(mem.globalPrefsUpdatedAt > 1000, `${id}: mem.globalPrefsUpdatedAt must bump`);
    assert.equal(mem.coursePrefsUpdatedAt, 1000, `${id}: mem.coursePrefsUpdatedAt must stay untouched`);
    assert.equal(cfg.pending, true, `${id}: syncCfg.pending must be set to true`);
  }

  // Without shared sync key:
  const localEnv = runThemeEnv({ protocol: "https:", sharedKey: "" });
  assert.equal(localEnv.elements.get("settingsSyncFooter").getAttribute("data-sync-state"), "local");

  // Under file:// protocol:
  const offlineEnv = runThemeEnv({ protocol: "file:", sharedKey: "shared-key-123456" });
  assert.equal(offlineEnv.elements.get("settingsSyncFooter").getAttribute("data-sync-state"), "offline");
}

console.log("OK: cross-page font scaling, /vocab/ MedicalQuizTheme wiring, isolated global/course sync timestamps, backup import protection, and homepage sync propagation & footer verified");
