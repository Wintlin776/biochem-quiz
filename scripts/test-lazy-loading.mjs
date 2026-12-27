import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = new URL("../", import.meta.url);
const ROOT_PATH = fileURLToPath(ROOT);
const loaderSource = readFileSync(new URL("script-loader.js", ROOT), "utf8");
const gateSource = readFileSync(new URL("holiday-gate.js", ROOT), "utf8");

function createLoaderSandbox({ scriptSrc = "https://quiz.example.com/script-loader.js" } = {}) {
  const appended = [];
  const head = {
    children: [],
    appendChild(el) {
      el.parentNode = head;
      head.children.push(el);
      appended.push(el);
      return el;
    },
    removeChild(el) {
      const idx = head.children.indexOf(el);
      if (idx >= 0) head.children.splice(idx, 1);
      el.parentNode = null;
      return el;
    },
  };
  const doc = {
    head,
    currentScript: { src: scriptSrc },
    querySelectorAll() { return []; },
    createElement(tag) {
      return {
        tagName: tag.toUpperCase(),
        src: "",
        async: false,
        parentNode: null,
        onload: null,
        onerror: null,
      };
    },
  };
  const win = {};
  const ctx = vm.createContext({ window: win, document: doc, URL });
  vm.runInContext(loaderSource, ctx, { filename: "script-loader.js" });
  return { win, doc, head, appended };
}

// 1. script-loader.js: HTTP(S) & file:// resolution, concurrent deduplication, checkReady, and retry after failure
{
  // 1a. HTTP(S) path resolution + concurrent deduplication
  const httpEnv = createLoaderSandbox({
    scriptSrc: "https://quiz.example.com/script-loader.js",
  });
  const api = httpEnv.win.QuizScriptLoader;
  assert.ok(api, "window.QuizScriptLoader must be exposed");
  assert.equal(api.resolveUrl("materials.js"), "https://quiz.example.com/materials.js");
  assert.equal(api.resolveUrl("ai-tutor.js?v=ai-sheet"), "https://quiz.example.com/ai-tutor.js?v=ai-sheet");

  const p1 = api.load("materials.js");
  const p2 = api.load("materials.js?v=2");
  assert.equal(httpEnv.appended.length, 1, "Concurrent loads must deduplicate to a single <script> tag");
  assert.equal(p1, p2, "Concurrent loads must return the same Promise");
  httpEnv.appended[0].onload();
  await Promise.all([p1, p2]);
  assert.equal(api.isLoaded("materials.js"), true);

  // Subsequent load resolves immediately without appending another script
  await api.load("materials.js");
  assert.equal(httpEnv.appended.length, 1, "Already-loaded script must not be injected again");

  // 1b. file:// path resolution (including from nested subdirectories)
  const fileEnv = createLoaderSandbox({
    scriptSrc: "file:///Users/student/biochem-quiz/script-loader.js",
  });
  assert.equal(
    fileEnv.win.QuizScriptLoader.resolveUrl("materials.js"),
    "file:///Users/student/biochem-quiz/materials.js",
  );
  assert.equal(
    fileEnv.win.QuizScriptLoader.resolveUrl("ai-tutor.js?v=ai-sheet"),
    "file:///Users/student/biochem-quiz/ai-tutor.js?v=ai-sheet",
  );

  // 1c. checkReady shortcut avoids network injection
  let readyFlag = true;
  await fileEnv.win.QuizScriptLoader.load("materials.js", { checkReady: () => readyFlag });
  assert.equal(fileEnv.appended.length, 0, "checkReady() === true must skip script injection");

  // 1d. Error evicts cache and allows clean retry
  const retryEnv = createLoaderSandbox();
  const failPromise = retryEnv.win.QuizScriptLoader.load("ai-tutor.js?v=ai-sheet", {
    checkReady: () => Boolean(retryEnv.win.QuizAiTutor),
  });
  assert.equal(retryEnv.appended.length, 1);
  retryEnv.appended[0].onerror();
  await assert.rejects(failPromise, /Failed to load script/);
  assert.equal(retryEnv.head.children.length, 0, "Failed <script> element must be removed");
  assert.equal(retryEnv.win.QuizScriptLoader.isLoaded("ai-tutor.js"), false);

  const retryPromise = retryEnv.win.QuizScriptLoader.load("ai-tutor.js?v=ai-sheet", {
    checkReady: () => Boolean(retryEnv.win.QuizAiTutor),
  });
  assert.equal(retryEnv.appended.length, 2, "Retry after failure must inject a fresh <script>");
  retryEnv.win.QuizAiTutor = { mount() {} };
  retryEnv.appended[1].onload();
  await retryPromise;
  assert.equal(retryEnv.win.QuizScriptLoader.isLoaded("ai-tutor.js"), true);
}

// 2. holiday-gate.js: sunset, reduced-motion, saved pref, post-boot scheduling, cross-tab sync, file://
function createGateSandbox({
  nowMs = Date.parse("2026-12-25T12:00:00+08:00"),
  reducedMotion = false,
  savedPref = null,
  readyState = "interactive",
  scriptSrc = "https://quiz.example.com/holiday-gate.js",
} = {}) {
  const storage = new Map();
  if (savedPref !== null) storage.set("medical_quiz_holiday_skater_v1", savedPref);
  const appended = [];
  const winListeners = new Map();
  const idleCallbacks = [];
  const timeouts = [];

  const head = {
    children: [],
    appendChild(el) {
      el.parentNode = head;
      head.children.push(el);
      appended.push(el);
      return el;
    },
    removeChild(el) {
      const idx = head.children.indexOf(el);
      if (idx >= 0) head.children.splice(idx, 1);
      el.parentNode = null;
      return el;
    },
  };
  const doc = {
    readyState,
    head,
    currentScript: { src: scriptSrc },
    querySelectorAll() { return []; },
    createElement(tag) {
      return {
        tagName: tag.toUpperCase(),
        src: "",
        async: false,
        parentNode: null,
        onload: null,
        onerror: null,
      };
    },
  };
  const win = {
    localStorage: {
      getItem(k) { return storage.has(k) ? storage.get(k) : null; },
      setItem(k, v) { storage.set(k, String(v)); },
    },
    matchMedia(q) {
      return { matches: q.includes("prefers-reduced-motion") ? reducedMotion : false };
    },
    requestIdleCallback(fn) {
      idleCallbacks.push(fn);
      return idleCallbacks.length;
    },
    setTimeout(fn) {
      timeouts.push(fn);
      return timeouts.length;
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    dispatchEvent(type, ev) {
      const set = winListeners.get(type);
      if (set) set.forEach(fn => fn(ev));
    },
  };
  class MockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [nowMs])); }
    static now() { return nowMs; }
  }
  const ctx = vm.createContext({ window: win, document: doc, URL, Date: MockDate });
  vm.runInContext(gateSource, ctx, { filename: "holiday-gate.js" });
  return {
    win,
    doc,
    appended,
    flushLoad() {
      doc.readyState = "complete";
      win.dispatchEvent("load", {});
    },
    flushIdle() {
      while (idleCallbacks.length) idleCallbacks.shift()();
      while (timeouts.length) timeouts.shift()();
    },
  };
}

{
  // 2a. Before sunset + motion allowed: defers until after window load + idle
  const active = createGateSandbox({
    nowMs: Date.parse("2026-12-25T12:00:00+08:00"),
    reducedMotion: false,
    readyState: "interactive",
    scriptSrc: "file:///Users/student/biochem-quiz/holiday-gate.js",
  });
  assert.equal(active.appended.length, 0, "Must not inject christmas-skater.js before window load");
  active.flushLoad();
  assert.equal(active.appended.length, 0, "Must wait for idle callback after window load");
  active.flushIdle();
  assert.equal(active.appended.length, 1, "Must load christmas-skater.js after boot when active");
  assert.equal(active.appended[0].src, "file:///Users/student/biochem-quiz/christmas-skater.js");

  // 2b. After sunset: zero requests even after load + idle + storage event
  const expired = createGateSandbox({
    nowMs: Date.parse("2026-12-27T00:00:01+08:00"),
    reducedMotion: false,
    savedPref: "on",
    readyState: "complete",
  });
  expired.flushIdle();
  expired.win.dispatchEvent("storage", { key: "medical_quiz_holiday_skater_v1", newValue: "on" });
  assert.equal(expired.win.MedicalQuizHolidayGate.isExpired(), true);
  assert.equal(expired.appended.length, 0, "Must make zero requests after holiday sunset");

  // 2c. prefers-reduced-motion: reduce -> zero requests
  const reduced = createGateSandbox({
    nowMs: Date.parse("2026-12-25T12:00:00+08:00"),
    reducedMotion: true,
    readyState: "complete",
  });
  reduced.flushIdle();
  assert.equal(reduced.appended.length, 0, "Must make zero requests when prefers-reduced-motion is active");

  // 2d. Saved "off" -> zero requests until cross-tab storage enables it
  const savedOff = createGateSandbox({
    nowMs: Date.parse("2026-12-25T12:00:00+08:00"),
    reducedMotion: false,
    savedPref: "off",
    readyState: "complete",
  });
  savedOff.flushIdle();
  assert.equal(savedOff.appended.length, 0, "Must make zero requests when saved preference is off");
  savedOff.win.dispatchEvent("storage", { key: "medical_quiz_holiday_skater_v1", newValue: "on" });
  assert.equal(savedOff.appended.length, 1, "Cross-tab storage 'on' should load christmas-skater.js");
}

// 3. Startup script order & initial JS payload regression check across all 9 HTML pages
{
  const COURSE_PAGES = [
    "biochem.html",
    "anatomy/index.html",
    "histology/index.html",
    "immunology/index.html",
    "mayuan/index.html",
  ];
  const OTHER_PAGES = [
    "index.html",
    "admin.html",
    "histology/subject.html",
    "histology/microscopy/index.html",
    "histology/microscopy/electron.html",
    "vocab/index.html",
  ];

  function extractScripts(html) {
    return [...html.matchAll(/<script\b([^>]*)>/gi)].map(m => {
      const attrs = m[1];
      const srcMatch = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
      return {
        src: srcMatch ? srcMatch[1] : "",
        defer: /\bdefer\b/i.test(attrs),
      };
    });
  }

  for (const rel of COURSE_PAGES) {
    const html = readFileSync(path.join(ROOT_PATH, rel), "utf8");
    const scripts = extractScripts(html);
    const names = scripts.map(s => path.basename(s.src.split("?")[0]));

    assert.ok(!names.includes("materials.js"), `${rel} must not statically load materials.js`);
    assert.ok(!names.includes("ai-tutor.js"), `${rel} must not statically load ai-tutor.js`);
    assert.ok(!names.includes("christmas-skater.js"), `${rel} must not statically load christmas-skater.js`);

    const loaderIdx = names.indexOf("script-loader.js");
    const appIdx = names.indexOf("app.js");
    const gateIdx = names.indexOf("holiday-gate.js");
    assert.ok(loaderIdx >= 0 && appIdx > loaderIdx, `${rel} must load script-loader.js before app.js`);
    assert.ok(gateIdx > appIdx, `${rel} must load holiday-gate.js after app.js`);
    assert.equal(scripts[gateIdx].defer, true, `${rel} holiday-gate.js must be deferred`);

    // Verify loader/gate overhead stays tiny and net initial JS savings remain substantial
    const loaderOverheadBytes =
      statSync(path.join(ROOT_PATH, "script-loader.js")).size +
      statSync(path.join(ROOT_PATH, "holiday-gate.js")).size;
    const excludedOptionalBytes =
      statSync(path.join(ROOT_PATH, "materials.js")).size +
      statSync(path.join(ROOT_PATH, "ai-tutor.js")).size +
      statSync(path.join(ROOT_PATH, "christmas-skater.js")).size;
    assert.ok(
      loaderOverheadBytes < 12000,
      `${rel} loader + gate overhead should be < 12,000 B (got ${loaderOverheadBytes} B)`,
    );
    assert.ok(
      excludedOptionalBytes - loaderOverheadBytes > 200000,
      `${rel} net initial JS savings should be > 200,000 B (got ${excludedOptionalBytes - loaderOverheadBytes} B)`,
    );
  }

  for (const rel of OTHER_PAGES) {
    const html = readFileSync(path.join(ROOT_PATH, rel), "utf8");
    const scripts = extractScripts(html);
    const names = scripts.map(s => path.basename(s.src.split("?")[0]));
    assert.ok(!names.includes("christmas-skater.js"), `${rel} must not statically load christmas-skater.js`);
    const gateIdx = names.indexOf("holiday-gate.js");
    assert.ok(gateIdx >= 0, `${rel} must include holiday-gate.js`);
    assert.equal(scripts[gateIdx].defer, true, `${rel} holiday-gate.js must be deferred`);
  }

  const indexScripts = extractScripts(readFileSync(path.join(ROOT_PATH, "index.html"), "utf8"));
  const indexNames = indexScripts.map(s => path.basename(s.src.split("?")[0]));
  assert.ok(!indexNames.includes("materials.js"), "index.html must not statically load materials.js");
  assert.ok(
    indexNames.indexOf("script-loader.js") < indexNames.indexOf("portal.js"),
    "index.html must load script-loader.js before portal.js",
  );
}

console.log("OK: script-loader deduplication/file:// resolution/retry, holiday-gate sunset/reduced-motion/post-boot, and startup script order verified across all 10 HTML pages");
