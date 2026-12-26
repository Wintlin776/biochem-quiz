import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { ALLOWLISTED_ROOT_FILES } from "./build-dist.mjs";

const ROOT = new URL("../", import.meta.url);
const ROOT_PATH = fileURLToPath(ROOT);
const scriptSource = readFileSync(new URL("christmas-skater.js", ROOT), "utf8");
const themeSource = readFileSync(new URL("theme.js", ROOT), "utf8");

function matchesSimpleSelector(el, sel) {
  const s = sel.trim();
  if (!s) return false;
  if (s.startsWith(".")) return el.classList.contains(s.slice(1));
  if (s.startsWith("[") && s.endsWith("]")) {
    const attr = s.slice(1, -1).split("=")[0].trim();
    return el.getAttribute(attr) !== null;
  }
  return el.tagName === s.toUpperCase();
}

function createMockElement(tagName) {
  const attrs = new Map();
  const listeners = new Map();
  const classes = new Set();
  const el = {
    tagName: tagName.toUpperCase(),
    children: [],
    parentNode: null,
    innerHTML: "",
    title: "",
    type: "",
    width: 0,
    height: 0,
    style: {},
    _rect: { left: 100, top: 120, width: 320, height: 200 },
    getBoundingClientRect() {
      return el._rect;
    },
    classList: {
      add(...names) { names.forEach(n => classes.add(n)); },
      remove(...names) { names.forEach(n => classes.delete(n)); },
      toggle(name, force) {
        if (force === undefined) {
          if (classes.has(name)) { classes.delete(name); return false; }
          classes.add(name); return true;
        }
        if (force) classes.add(name); else classes.delete(name);
        return Boolean(force);
      },
      contains(name) { return classes.has(name); },
    },
    get className() { return [...classes].join(" "); },
    set className(val) {
      classes.clear();
      String(val || "").split(/\s+/).filter(Boolean).forEach(n => classes.add(n));
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = el;
      el.children.push(child);
      return child;
    },
    insertBefore(child, ref) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = el;
      const idx = el.children.indexOf(ref);
      if (idx === -1) el.children.push(child);
      else el.children.splice(idx, 0, child);
      return child;
    },
    removeChild(child) {
      const idx = el.children.indexOf(child);
      if (idx >= 0) el.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    },
    closest(selector) {
      const parts = String(selector || "").split(",").map(s => s.trim()).filter(Boolean);
      let curr = el;
      while (curr) {
        for (const part of parts) {
          if (matchesSimpleSelector(curr, part)) return curr;
        }
        curr = curr.parentNode;
      }
      return null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      if (listeners.has(type)) listeners.get(type).delete(fn);
    },
    click() {
      const set = listeners.get("click");
      if (set) set.forEach(fn => fn({ target: el }));
    },
    getContext() {
      const calls = [];
      const noop = (name) => (...args) => calls.push([name, args.length]);
      return {
        calls,
        setTransform: noop("setTransform"),
        clearRect: noop("clearRect"),
        fillRect: noop("fillRect"),
        strokeRect: noop("strokeRect"),
        save: noop("save"),
        restore: noop("restore"),
        translate: noop("translate"),
        rotate: noop("rotate"),
        scale: noop("scale"),
        beginPath: noop("beginPath"),
        closePath: noop("closePath"),
        moveTo: noop("moveTo"),
        lineTo: noop("lineTo"),
        quadraticCurveTo: noop("quadraticCurveTo"),
        bezierCurveTo: noop("bezierCurveTo"),
        arc: noop("arc"),
        ellipse: noop("ellipse"),
        rect: noop("rect"),
        clip: noop("clip"),
        drawImage: noop("drawImage"),
        stroke: noop("stroke"),
        fill: noop("fill"),
        createLinearGradient() {
          calls.push(["createLinearGradient", 4]);
          return { addColorStop() {} };
        },
        createRadialGradient() {
          calls.push(["createRadialGradient", 6]);
          return { addColorStop() {} };
        },
      };
    },
  };
  return el;
}

function createSandbox({
  reducedMotion = false,
  savedPref = null,
  initialTheme = "dark",
  withThemePicker = true,
  headerClass = "portal-header-right",
  scriptSrc = null,
  innerWidth = 1280,
  innerHeight = 800,
  nowMs = Date.parse("2026-12-25T12:00:00+08:00"),
} = {}) {
  let currentNowMs = nowMs;
  class MockDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(currentNowMs);
      else super(...args);
    }
    static now() { return currentNowMs; }
  }
  const storage = new Map();
  if (savedPref !== null) storage.set("medical_quiz_holiday_skater_v1", savedPref);

  const winListeners = new Map();
  const docListeners = new Map();
  let nextRafId = 1;
  const rafQueue = new Map();
  let now = 1000;

  const body = createMockElement("body");
  const headerContainer = createMockElement("div");
  headerContainer.className = headerClass;
  body.appendChild(headerContainer);

  let themeTrigger = null;
  if (withThemePicker) {
    themeTrigger = createMockElement("button");
    themeTrigger.setAttribute("data-theme-picker", "icon");
    headerContainer.appendChild(themeTrigger);
  }

  let activeTheme = initialTheme;
  const themeCallbacks = new Set();
  const announcements = [];

  const doc = {
    readyState: "complete",
    hidden: false,
    body,
    currentScript: scriptSrc ? { src: scriptSrc } : null,
    documentElement: {
      getAttribute(name) { return name === "data-theme" ? activeTheme : null; },
    },
    createElement: createMockElement,
    querySelector(sel) {
      if (sel === "[data-theme-picker]") return themeTrigger;
      if (sel === "[data-holiday-toggle]" || sel === ".holiday-toggle-btn" || sel === ".holiday-toggle-fab") {
        const stack = [body];
        while (stack.length) {
          const node = stack.pop();
          if (sel === "[data-holiday-toggle]" && node.getAttribute && node.getAttribute("data-holiday-toggle") !== null) return node;
          if (sel === ".holiday-toggle-btn" && node.classList && node.classList.contains("holiday-toggle-btn")) return node;
          if (sel === ".holiday-toggle-fab" && node.classList && node.classList.contains("holiday-toggle-fab")) return node;
          if (node.children) stack.push(...node.children);
        }
        return null;
      }
      return null;
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      if (docListeners.has(type)) docListeners.get(type).delete(fn);
    },
    dispatchEvent(type, ev) {
      const set = docListeners.get(type);
      if (set) set.forEach(fn => fn(ev));
    },
  };

  const createdImages = [];
  class MockImage {
    constructor() {
      this._src = "";
      this.naturalWidth = 0;
      this.naturalHeight = 0;
      this.width = 0;
      this.height = 0;
      this.onload = null;
      this.onerror = null;
      createdImages.push(this);
    }
    get src() { return this._src; }
    set src(val) { this._src = String(val); }
  }

  const win = {
    innerWidth,
    innerHeight,
    devicePixelRatio: 2,
    document: doc,
    Image: MockImage,
    performance: { now: () => now },
    getComputedStyle() {
      return { borderTopLeftRadius: "16px" };
    },
    localStorage: {
      getItem(k) { return storage.has(k) ? storage.get(k) : null; },
      setItem(k, v) { storage.set(k, String(v)); },
    },
    matchMedia(query) {
      return {
        matches: query.includes("prefers-reduced-motion") ? reducedMotion : false,
      };
    },
    requestAnimationFrame(cb) {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id) {
      rafQueue.delete(id);
    },
    setTimeout,
    clearTimeout,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      if (winListeners.has(type)) winListeners.get(type).delete(fn);
    },
    dispatchEvent(type, ev) {
      const set = winListeners.get(type);
      if (set) set.forEach(fn => fn(ev));
    },
    LiveAnnouncer: {
      announce(msg) { announcements.push(msg); },
    },
    MedicalQuizTheme: {
      getTheme: () => activeTheme,
      onChange(fn) {
        themeCallbacks.add(fn);
        return () => themeCallbacks.delete(fn);
      },
      emit(next) {
        activeTheme = next;
        themeCallbacks.forEach(fn => fn(next));
      },
    },
  };

  const context = vm.createContext({
    window: win,
    document: doc,
    Image: MockImage,
    URL,
    performance: win.performance,
    Math,
    Date: MockDate,
    setTimeout,
    clearTimeout,
  });

  vm.runInContext(scriptSource, context, { filename: "christmas-skater.js" });

  return {
    win,
    doc,
    storage,
    rafQueue,
    announcements,
    headerContainer,
    createdImages,
    setNowMs(nextMs) { currentNowMs = nextMs; },
    stepFrame(deltaMs = 16.67) {
      now += deltaMs;
      const entries = [...rafQueue.entries()];
      rafQueue.clear();
      for (const [, cb] of entries) cb(now);
    },
  };
}

// 0. System theme default, preference preservation (no forced dark overwrite), OS fallback, live matchMedia switching, and prefs sync event dispatch
{
  function runThemeInSandbox(initialEntries = {}, { prefersDark = false, hasMatchMedia = true } = {}) {
    const storage = new Map(Object.entries(initialEntries));
    let attrTheme = "dark";
    const docEl = {
      style: {},
      setAttribute(k, v) { if (k === "data-theme") attrTheme = String(v); },
      getAttribute(k) { return k === "data-theme" ? attrTheme : null; },
    };
    const mqlListeners = [];
    const mql = {
      matches: prefersDark,
      addEventListener(type, fn) { if (type === "change") mqlListeners.push(fn); },
    };
    const dispatchedEvents = [];
    const win = {
      addEventListener() {},
      dispatchEvent(ev) { dispatchedEvents.push(ev); },
      CustomEvent: class CustomEvent { constructor(name, init) { this.type = name; this.detail = init?.detail; } },
    };
    if (hasMatchMedia) {
      win.matchMedia = q => (q === "(prefers-color-scheme: dark)" ? mql : { matches: false });
    }
    const doc = {
      readyState: "complete",
      documentElement: docEl,
      querySelectorAll() { return []; },
      addEventListener() {},
    };
    const ls = {
      getItem(k) { return storage.has(k) ? storage.get(k) : null; },
      setItem(k, v) { storage.set(k, String(v)); },
    };
    const ctx = vm.createContext({ window: win, document: doc, localStorage: ls, CustomEvent: win.CustomEvent });
    vm.runInContext(themeSource, ctx, { filename: "theme.js" });
    return {
      themeApi: win.MedicalQuizTheme,
      storage,
      docEl,
      dispatchedEvents,
      getAttrTheme: () => attrTheme,
      setSystemDark(nextDark) {
        mql.matches = Boolean(nextDark);
        mqlListeners.forEach(fn => fn({ matches: mql.matches }));
      },
    };
  }

  // 0a. Fresh visit (empty localStorage) -> defaults to "system", resolving to OS light or dark
  const freshLight = runThemeInSandbox({}, { prefersDark: false });
  assert.ok(freshLight.themeApi, "window.MedicalQuizTheme should be exposed");
  assert.equal(freshLight.themeApi.getThemePreference(), "system", "Fresh visit preference must default to 'system'");
  assert.equal(freshLight.themeApi.getTheme(), "light", "Fresh visit must resolve to 'light' when prefers-color-scheme: dark is false");
  assert.equal(freshLight.getAttrTheme(), "light", "data-theme attribute must resolve to 'light'");
  assert.equal(freshLight.docEl.style.colorScheme, "light");
  assert.equal(freshLight.storage.has("medical_quiz_theme_dark_default_v2"), false, "Must not set obsolete forced-dark migration flag");
  assert.equal(freshLight.themeApi.normalizeTheme("unknown-theme"), "light", "Unknown theme should resolve via OS preference ('light')");

  const freshDark = runThemeInSandbox({}, { prefersDark: true });
  assert.equal(freshDark.themeApi.getThemePreference(), "system");
  assert.equal(freshDark.themeApi.getTheme(), "dark", "Fresh visit must resolve to 'dark' when prefers-color-scheme: dark is true");
  assert.equal(freshDark.getAttrTheme(), "dark");
  assert.equal(freshDark.docEl.style.colorScheme, "dark");
  assert.equal(freshDark.themeApi.normalizeTheme("unknown-theme"), "dark", "Unknown theme should resolve via OS preference ('dark')");

  // 0a-fallback. Environments without window.matchMedia safely fall back to "light"
  const noMatchMedia = runThemeInSandbox({}, { hasMatchMedia: false });
  assert.equal(noMatchMedia.themeApi.getThemePreference(), "system");
  assert.equal(noMatchMedia.themeApi.getTheme(), "light", "Missing matchMedia must fall back safely to 'light'");
  assert.equal(noMatchMedia.getAttrTheme(), "light");

  // 0b. Returning visitors with saved "light", "paper", or "mint" and NO v2 migration flag keep their exact theme and untouched course memories
  for (const savedTheme of ["light", "paper", "mint"]) {
    const courseMemBefore = JSON.stringify({ prefs: { theme: savedTheme }, prefsUpdatedAt: 100 });
    const returning = runThemeInSandbox({
      portal_theme: savedTheme,
      biochem_quiz_memory_v1: courseMemBefore,
      histology_quiz_memory_v1: courseMemBefore,
      immunology_quiz_memory_v1: courseMemBefore,
      mayuan_quiz_memory_v1: courseMemBefore,
      anatomy_quiz_memory_v1: courseMemBefore,
    }, { prefersDark: true });
    assert.equal(returning.themeApi.getThemePreference(), savedTheme, `Returning '${savedTheme}' preference must be preserved`);
    assert.equal(returning.themeApi.getTheme(), savedTheme, `Returning '${savedTheme}' resolved theme must be preserved`);
    assert.equal(returning.getAttrTheme(), savedTheme);
    assert.equal(returning.storage.get("portal_theme"), savedTheme);
    for (const key of [
      "biochem_quiz_memory_v1",
      "histology_quiz_memory_v1",
      "immunology_quiz_memory_v1",
      "mayuan_quiz_memory_v1",
      "anatomy_quiz_memory_v1",
    ]) {
      assert.equal(returning.storage.get(key), courseMemBefore, `Course memory ${key} must not be overwritten`);
    }
  }

  // 0b-legacy. Returning visitor with no portal_theme but legacy course memory prefs.theme -> restores legacy theme
  const legacyCourseOnly = runThemeInSandbox({
    biochem_quiz_memory_v1: JSON.stringify({ prefs: { theme: "paper" } }),
  }, { prefersDark: true });
  assert.equal(legacyCourseOnly.themeApi.getThemePreference(), "paper");
  assert.equal(legacyCourseOnly.themeApi.getTheme(), "paper");
  assert.equal(legacyCourseOnly.storage.get("portal_theme"), "paper");

  // 0c. Live matchMedia changes update data-theme, colorScheme, and listeners in "system" mode, but do not override manual themes
  const liveEvents = [];
  freshLight.themeApi.onChange((theme, detail) => liveEvents.push({ theme, detail }));
  freshLight.setSystemDark(true);
  assert.equal(freshLight.themeApi.getThemePreference(), "system");
  assert.equal(freshLight.themeApi.getTheme(), "dark");
  assert.equal(freshLight.getAttrTheme(), "dark");
  assert.equal(freshLight.docEl.style.colorScheme, "dark");
  assert.equal(liveEvents.length, 1);
  assert.equal(liveEvents[0].theme, "dark");
  assert.equal(liveEvents[0].detail.source, "system");
  assert.equal(liveEvents[0].detail.preference, "system");
  assert.equal(freshLight.dispatchedEvents.at(-1).type, "mq-theme-change");
  assert.equal(freshLight.dispatchedEvents.at(-1).detail.source, "system");

  freshLight.setSystemDark(false);
  assert.equal(freshLight.themeApi.getTheme(), "light");
  assert.equal(freshLight.getAttrTheme(), "light");
  assert.equal(liveEvents.length, 2);

  // Manual theme ignores OS transitions
  freshLight.themeApi.setTheme("paper");
  const countBeforeOsFlip = liveEvents.length;
  freshLight.setSystemDark(true);
  assert.equal(freshLight.themeApi.getTheme(), "paper");
  assert.equal(liveEvents.length, countBeforeOsFlip, "OS switch must not override manual theme");

  // 0d. Manual switching across "system" and all 12 themes persists and is respected on reload
  for (const id of [
    "system", "light", "paper", "mint", "dark", "midnight",
    "cyberpunk", "brutalist", "terminal", "editorial", "synthwave", "biolum", "swiss",
  ]) {
    freshLight.themeApi.setTheme(id);
    assert.equal(freshLight.themeApi.getThemePreference(), id);
    const expectedResolved = id === "system" ? "dark" : id;
    assert.equal(freshLight.themeApi.getTheme(), expectedResolved);
    assert.equal(freshLight.getAttrTheme(), expectedResolved);
    assert.equal(freshLight.storage.get("portal_theme"), id);
  }

  // Simulate reload after user manually switched to "light"
  freshLight.themeApi.setTheme("light");
  const reloaded = runThemeInSandbox(Object.fromEntries(freshLight.storage.entries()), { prefersDark: true });
  assert.equal(reloaded.themeApi.getThemePreference(), "light");
  assert.equal(reloaded.themeApi.getTheme(), "light");
  assert.equal(reloaded.getAttrTheme(), "light");

  // 0e. Prefs sync / JSON import event dispatch (silent: false, source: "prefs") notifies listeners & mq-theme-change
  const prefsEvents = [];
  reloaded.themeApi.onChange((theme, detail) => prefsEvents.push({ theme, detail }));
  reloaded.themeApi.setTheme("mint", { persist: true, silent: false, source: "prefs" });
  assert.equal(reloaded.themeApi.getTheme(), "mint");
  assert.equal(prefsEvents.length, 1);
  assert.equal(prefsEvents[0].theme, "mint");
  assert.equal(prefsEvents[0].detail.source, "prefs");
  assert.equal(prefsEvents[0].detail.preference, "mint");
  assert.equal(reloaded.dispatchedEvents.at(-1).type, "mq-theme-change");
  assert.equal(reloaded.dispatchedEvents.at(-1).detail.source, "prefs");
}

// 1. Default enabled state, 6-8 concurrent desktop skaters, 100% full-screen fixed ice surface, full-viewport roaming, heavy snowfall, and bounded trails/sparkles
{
  const env = createSandbox({ reducedMotion: false, innerWidth: 1440, innerHeight: 900 });
  const api = env.win.MedicalQuizHoliday;
  assert.ok(api, "window.MedicalQuizHoliday should be exposed");
  assert.equal(api.isEnabled(), true, "Should be enabled by default when reduced motion is false");
  assert.equal(api.getState().running, true, "Animation loop should start automatically");
  assert.equal(api.getState().theme, "dark", "Default theme should be dark");

  // Run 80 frames and verify 6-8 concurrent desktop skaters, bounded trails/sparkles, heavy snowfall, 100% full-screen fixed ice surface, and full-viewport skater roaming
  let observedUpperHalf = false;
  let observedLowerHalf = false;
  for (let i = 0; i < 80; i += 1) {
    env.stepFrame(30);
    const frameSt = api.getState();
    for (const s of frameSt.skaters || []) {
      if (s.y < 360) observedUpperHalf = true;
      if (s.y > 540) observedLowerHalf = true;
    }
  }
  const st = api.getState();
  assert.ok(st.skaterCount >= 6 && st.skaterCount <= 8, `Expected 6..8 concurrent desktop skaters, got ${st.skaterCount}`);
  assert.equal(st.maxSkaters, 8, "Desktop maxSkaters should be 8");
  assert.ok(observedUpperHalf, "Skaters must roam freely in the upper viewport (y < 360) on full-screen ice");
  assert.ok(observedLowerHalf, "Skaters must roam freely in the lower viewport (y > 540) on full-screen ice");
  assert.ok(st.trailCount > 0 && st.trailCount <= 640, `Expected bounded trails, got ${st.trailCount}`);
  assert.ok(st.snowflakeCount >= 180 && st.snowflakeCount <= 240, `Expected heavy desktop snowfall (180..240), got ${st.snowflakeCount}`);
  assert.ok(st.sparkleCount <= 180, `Expected bounded sparkles, got ${st.sparkleCount}`);
  assert.ok(
    st.rink &&
      st.rink.left === 0 &&
      st.rink.top === 0 &&
      st.rink.width === 1440 &&
      st.rink.height === 900 &&
      st.rink.bottom === 900 &&
      st.rink.arch === 0 &&
      st.rink.skateMinY < 100 &&
      st.rink.skateMaxY > 840,
    `Ice surface should cover 100% of viewport (top===0, height===900, left===0, width===1440), got ${JSON.stringify(st.rink)}`,
  );

  // Ice surface metrics must be unaffected by page scroll
  env.win.scrollY = 400;
  env.win.dispatchEvent("scroll", {});
  const scrolledRink = api.getRinkMetrics();
  assert.deepEqual(scrolledRink, st.rink, "Fixed 100% full-screen ice surface geometry must be unaffected by window.scrollY");

  // Toggle button mounts in header with accessible state & sunset copy
  const toggleBtn = env.doc.querySelector("[data-holiday-toggle]");
  assert.ok(toggleBtn, "Toggle button [data-holiday-toggle] must be mounted in header");
  assert.equal(toggleBtn.getAttribute("aria-pressed"), "true");
  assert.ok(toggleBtn.classList.contains("is-active"));
  assert.ok(toggleBtn.title.includes("关闭冰面与小人特效"), `Unexpected title: ${toggleBtn.title}`);
  assert.ok(toggleBtn.title.includes("圣诞后自动下线"), `Title must mention auto-sunset: ${toggleBtn.title}`);
  assert.ok(toggleBtn.getAttribute("aria-label").includes("圣诞后自动下线"));

  const canvasEl = env.doc.body.children.find(el => el.tagName === "CANVAS");
  assert.ok(canvasEl, "Canvas element should be mounted when enabled");
  assert.equal(canvasEl.classList.contains("hidden"), false);

  // Clicking toggle turns OFF and persists "off"
  toggleBtn.click();
  assert.equal(api.isEnabled(), false);
  assert.equal(api.getState().running, false);
  assert.equal(canvasEl.classList.contains("hidden"), true);
  assert.equal(env.storage.get(api.STORAGE_KEY), "off");
  assert.equal(toggleBtn.getAttribute("aria-pressed"), "false");
  assert.equal(toggleBtn.classList.contains("is-active"), false);
  assert.ok(toggleBtn.title.includes("开启冰面与小人特效"));

  // Clicking toggle again turns ON and persists "on"
  toggleBtn.click();
  assert.equal(api.isEnabled(), true);
  assert.equal(api.getState().running, true);
  assert.equal(canvasEl.classList.contains("hidden"), false);
  assert.equal(env.storage.get(api.STORAGE_KEY), "on");
  assert.equal(toggleBtn.getAttribute("aria-pressed"), "true");
  assert.ok(toggleBtn.classList.contains("is-active"));

  api.destroy();
  assert.equal(env.doc.querySelector("[data-holiday-toggle]"), null, "destroy() must remove toggle button");
  assert.equal(env.doc.body.children.find(el => el.tagName === "CANVAS"), undefined, "destroy() must remove canvas");
}

// 1a. Fallback FAB toggle button mounts when [data-theme-picker] is absent
{
  const env = createSandbox({ withThemePicker: false, innerWidth: 1440, innerHeight: 900 });
  const api = env.win.MedicalQuizHoliday;
  assert.equal(api.isEnabled(), true);
  assert.equal(api.getState().running, true);
  const fab = env.doc.querySelector(".holiday-toggle-fab");
  assert.ok(fab, "Fallback .holiday-toggle-fab should mount without theme picker");
  assert.equal(fab.getAttribute("aria-pressed"), "true");
  api.destroy();
  assert.equal(env.doc.querySelector(".holiday-toggle-fab"), null);
}

// 1b. Mobile concurrency caps (4-5 skaters) & heavy mobile snowfall bounds (95-130) & 100% full-screen fixed ice surface
{
  const env = createSandbox({ reducedMotion: false, innerWidth: 390, innerHeight: 844 });
  const api = env.win.MedicalQuizHoliday;
  let mobileUpper = false;
  let mobileLower = false;
  for (let i = 0; i < 60; i += 1) {
    env.stepFrame(30);
    for (const s of api.getState().skaters || []) {
      if (s.y < 340) mobileUpper = true;
      if (s.y > 500) mobileLower = true;
    }
  }
  const st = api.getState();
  assert.ok(st.skaterCount >= 4 && st.skaterCount <= 5, `Expected 4..5 concurrent mobile skaters, got ${st.skaterCount}`);
  assert.equal(st.maxSkaters, 5, "Mobile maxSkaters should be 5");
  assert.ok(mobileUpper && mobileLower, "Mobile skaters must roam freely across upper and lower viewport");
  assert.ok(st.snowflakeCount >= 95 && st.snowflakeCount <= 130, `Expected heavy mobile snowfall (95..130), got ${st.snowflakeCount}`);
  assert.ok(
    st.rink &&
      st.rink.left === 0 &&
      st.rink.top === 0 &&
      st.rink.width === 390 &&
      st.rink.height === 844 &&
      st.rink.bottom === 844,
    `Mobile ice surface should cover 100% of viewport (390x844), got ${JSON.stringify(st.rink)}`,
  );
  api.destroy();
}

// 1c. Hover-to-clear & focus-to-clear melt state tracking on cards
{
  const env = createSandbox({ reducedMotion: false, innerWidth: 1440, innerHeight: 900 });
  const api = env.win.MedicalQuizHoliday;
  const card = createMockElement("article");
  card.className = "course-card biochem";
  const childHeading = createMockElement("h3");
  card.appendChild(childHeading);
  env.doc.body.appendChild(card);

  // Initially unhovered -> zero melted cards
  env.stepFrame(30);
  assert.equal(api.getState().hoveredCardCount, 0);
  assert.equal(api.getState().meltedCardCount, 0);

  // Pointer moves over child inside .course-card -> card melts smoothly toward 1
  env.win.dispatchEvent("pointermove", { clientX: 200, clientY: 200, target: childHeading });
  for (let i = 0; i < 15; i += 1) env.stepFrame(30);
  const hoveredState = api.getState();
  assert.equal(hoveredState.hoveredCardCount, 1, "Hovered card should be tracked");
  assert.equal(hoveredState.meltedCardCount, 1, "Hovered card should be melting");
  assert.ok(hoveredState.activeMeltProgress > 0.9, `Expected melt progress near 1, got ${hoveredState.activeMeltProgress}`);

  // Pointer leaves -> card smoothly re-freezes back to 0
  env.doc.dispatchEvent("pointerleave", {});
  for (let i = 0; i < 30; i += 1) env.stepFrame(30);
  const leftState = api.getState();
  assert.equal(leftState.hoveredCardCount, 0, "Unhovered state should clear hoveredCardCount");
  assert.equal(leftState.meltedCardCount, 0, "Card should re-freeze after pointer leaves");

  // Keyboard focusin on card also melts ice, focusout re-freezes
  env.doc.dispatchEvent("focusin", { target: childHeading });
  for (let i = 0; i < 15; i += 1) env.stepFrame(30);
  assert.equal(api.getState().hoveredCardCount, 1, "Focused card should be tracked");
  assert.ok(api.getState().activeMeltProgress > 0.9, "Focused card should melt ice");

  env.doc.dispatchEvent("focusout", { relatedTarget: null });
  for (let i = 0; i < 30; i += 1) env.stepFrame(30);
  assert.equal(api.getState().meltedCardCount, 0, "Card should re-freeze after focusout");

  api.destroy();
}

// 2. Respects prefers-reduced-motion: reduce by default, while mounting toggle so user can opt IN
{
  const env = createSandbox({ reducedMotion: true });
  const api = env.win.MedicalQuizHoliday;
  assert.equal(api.isEnabled(), false, "Should default OFF under prefers-reduced-motion: reduce");
  assert.equal(api.getState().running, false);
  assert.equal(api.getState().reducedMotion, true);
  const toggleBtn = env.doc.querySelector("[data-holiday-toggle]");
  assert.ok(toggleBtn, "Toggle button must still mount under reduced-motion");
  assert.equal(toggleBtn.getAttribute("aria-pressed"), "false");
  assert.equal(env.createdImages.length, 0, "Disabled reduced-motion overlay must not fetch any sprites");
  toggleBtn.click();
  assert.equal(api.isEnabled(), true, "User can opt in via toggle under reduced-motion");
  assert.equal(api.getState().running, true);
  assert.equal(env.createdImages.length, 1, "Opting in via toggle should load default sprite sheet on demand");
  assert.ok(env.createdImages[0].src.endsWith("assets/christmas-skater-sheet.png"));
  api.destroy();
}

// 3. Respects saved localStorage preference and cross-tab storage sync
{
  const envOff = createSandbox({ reducedMotion: false, savedPref: "off" });
  const apiOff = envOff.win.MedicalQuizHoliday;
  assert.equal(apiOff.isEnabled(), false, "Saved 'off' preference must keep effect disabled");
  assert.equal(apiOff.getState().running, false);

  // Cross-tab storage event turns it on
  envOff.win.dispatchEvent("storage", { key: apiOff.STORAGE_KEY, newValue: "on" });
  assert.equal(apiOff.isEnabled(), true);
  assert.equal(apiOff.getState().running, true);

  // Cross-tab storage event turns it off
  envOff.win.dispatchEvent("storage", { key: apiOff.STORAGE_KEY, newValue: "off" });
  assert.equal(apiOff.isEnabled(), false);
  assert.equal(apiOff.getState().running, false);
  apiOff.destroy();

  // Saved "on" overrides reduced-motion default
  const envOn = createSandbox({ reducedMotion: true, savedPref: "on" });
  assert.equal(envOn.win.MedicalQuizHoliday.isEnabled(), true);
  assert.equal(envOn.win.MedicalQuizHoliday.getState().running, true);
  envOn.win.MedicalQuizHoliday.destroy();
}

// 3b. Auto-sunset after Christmas (2026-12-27T00:00:00+08:00)
{
  const expiredEnv = createSandbox({
    reducedMotion: false,
    savedPref: "on",
    nowMs: Date.parse("2026-12-27T00:00:01+08:00"),
  });
  const expiredApi = expiredEnv.win.MedicalQuizHoliday;
  assert.equal(expiredApi.isExpired(), true);
  assert.equal(expiredApi.isEnabled(), false);
  assert.equal(expiredApi.getState().running, false);
  assert.equal(expiredApi.getState().expired, true);
  assert.equal(expiredEnv.doc.body.children.find(el => el.tagName === "CANVAS"), undefined, "No canvas should mount after sunset");
  assert.equal(expiredEnv.doc.querySelector("[data-holiday-toggle]"), null, "No toggle button should mount after sunset");
  assert.equal(expiredEnv.createdImages.length, 0, "Expired overlay must not fetch any sprite sheets");
  assert.equal(expiredApi.toggle(), false, "toggle() must stay false after sunset");
  assert.equal(expiredApi.setEnabled(true), false, "setEnabled(true) must stay false after sunset");
  expiredApi.destroy();

  // Mid-session sunset cleans up canvas & toggle on next frame
  const activeEnv = createSandbox({
    reducedMotion: false,
    nowMs: Date.parse("2026-12-26T23:59:58+08:00"),
  });
  const activeApi = activeEnv.win.MedicalQuizHoliday;
  assert.equal(activeApi.isEnabled(), true);
  assert.ok(activeEnv.doc.querySelector("[data-holiday-toggle]"));
  assert.ok(activeEnv.doc.body.children.find(el => el.tagName === "CANVAS"));

  activeEnv.setNowMs(Date.parse("2026-12-27T00:00:01+08:00"));
  activeEnv.stepFrame(30);
  assert.equal(activeApi.isExpired(), true);
  assert.equal(activeApi.isEnabled(), false);
  assert.equal(activeApi.getState().running, false);
  assert.equal(activeEnv.doc.querySelector("[data-holiday-toggle]"), null, "Mid-session sunset must remove toggle");
  assert.equal(activeEnv.doc.body.children.find(el => el.tagName === "CANVAS"), undefined, "Mid-session sunset must remove canvas");
}

// 4. All 12 themes have distinct palettes and update dynamically on theme change
{
  const env = createSandbox({ initialTheme: "dark" });
  const api = env.win.MedicalQuizHoliday;
  const themes = [
    "light", "paper", "mint", "dark", "midnight",
    "cyberpunk", "brutalist", "terminal", "editorial", "synthwave", "biolum", "swiss",
  ];
  for (const themeId of themes) {
    const pal = api.getPalette(themeId);
    assert.ok(
      pal && pal.trail && pal.snow && pal.snowGlow && pal.iceTop && pal.iceMid && pal.iceBottom &&
      pal.iceRim && pal.iceSheen && pal.iceCrack && pal.iceMeltRim && typeof pal.reflectionAlpha === "number" &&
      pal.coat && pal.coatShade && pal.coatHighlight &&
      pal.hair && pal.skin && pal.gold && pal.hat && pal.scarfMain && pal.fur && pal.boot && pal.blade,
      `Valid illustrated Christmas skater, ice surface & snow palette for ${themeId}`,
    );
    env.win.MedicalQuizTheme.emit(themeId);
    assert.equal(api.getState().theme, themeId, `State theme should update to ${themeId}`);
  }
  assert.equal(api.getPalette("dark").scheme, "dark");
  assert.equal(api.getPalette("midnight").scheme, "dark");
  assert.equal(api.getPalette("cyberpunk").scheme, "dark");
  assert.equal(api.getPalette("terminal").scheme, "dark");
  assert.equal(api.getPalette("synthwave").scheme, "dark");
  assert.equal(api.getPalette("biolum").scheme, "dark");
  assert.equal(api.getPalette("light").scheme, "light");
  assert.equal(api.getPalette("brutalist").scheme, "light");
  assert.equal(api.getPalette("editorial").scheme, "light");
  assert.equal(api.getPalette("swiss").scheme, "light");
  api.destroy();
}

// 4b. Default 4-frame sprite sheet auto-load, "elf" preset, script-relative URL, and graceful Canvas fallback
{
  const env = createSandbox({
    reducedMotion: false,
    scriptSrc: "https://quiz.example.com/christmas-skater.js",
  });
  const api = env.win.MedicalQuizHoliday;

  // Auto-loads default 4-frame sprite sheet resolved relative to christmas-skater.js
  // and does NOT eagerly preload the secondary elf sprite unless "elf" preset is active
  assert.equal(api.spriteUrl, "https://quiz.example.com/assets/christmas-skater-sheet.png");
  assert.equal(api.getSprite().frames, 4);
  assert.equal(api.getState().spriteFrames, 4);
  assert.equal(api.getState().spriteLoaded, false);
  assert.equal(
    env.createdImages.some(img => img.src.includes("christmas-skater-elf.png")),
    false,
    "Elf sprite must not be eagerly preloaded before elf preset is selected",
  );
  // Before onload fires, gracefully renders Canvas fallback
  env.stepFrame(20);

  // Simulate 4-frame sprite sheet load success (1024x256)
  const defaultImg = env.createdImages.find(
    img => img.src === "https://quiz.example.com/assets/christmas-skater-sheet.png",
  );
  assert.ok(defaultImg, "Default 4-frame sprite sheet image should be requested");
  defaultImg.naturalWidth = 1024;
  defaultImg.naturalHeight = 256;
  defaultImg.onload();
  assert.equal(api.getState().spriteLoaded, true);
  for (let i = 0; i < 15; i += 1) env.stepFrame(40);

  // Built-in "elf" preset resolves cleanly with 1 frame
  api.setSprite("elf");
  assert.equal(api.spriteUrl, "https://quiz.example.com/assets/christmas-skater-elf.png");
  assert.equal(api.getSprite().frames, 1);
  const elfImg = env.createdImages[env.createdImages.length - 1];
  elfImg.naturalWidth = 256;
  elfImg.naturalHeight = 256;
  elfImg.onload();
  assert.equal(api.getState().spriteLoaded, true);
  env.stepFrame(20);

  // Custom sprite URL with explicit options
  api.setSprite("assets/custom-skater.png", { width: 64, height: 64, frames: 2 });
  assert.equal(api.spriteUrl, "assets/custom-skater.png");
  assert.equal(api.getSprite().frames, 2);
  const img1 = env.createdImages[env.createdImages.length - 1];
  img1.naturalWidth = 256;
  img1.naturalHeight = 128;
  img1.onload();
  assert.equal(api.getState().spriteLoaded, true);
  env.stepFrame(20);

  // Simulate broken sprite URL via spriteUrl setter -> graceful Canvas fallback
  api.spriteUrl = "assets/broken.png";
  const img2 = env.createdImages[env.createdImages.length - 1];
  assert.equal(api.spriteUrl, "assets/broken.png");
  img2.onerror();
  assert.equal(api.getSprite().failed, true);
  assert.equal(api.getState().spriteLoaded, false);
  env.stepFrame(20);

  // Clearing sprite restores Canvas-only mode cleanly
  api.setSprite(null);
  assert.equal(api.spriteUrl, null);
  assert.equal(api.getSprite().failed, false);
  assert.equal(api.getSprite().frames, 1);
  env.stepFrame(20);

  // Verify bundled PNG sprite assets exist on disk with PNG signature
  for (const relAsset of ["assets/christmas-skater-sheet.png", "assets/christmas-skater-elf.png"]) {
    const fullAssetPath = path.join(ROOT_PATH, relAsset);
    assert.ok(existsSync(fullAssetPath), `${relAsset} must exist on disk`);
    const header = readFileSync(fullAssetPath).subarray(0, 8);
    assert.deepEqual(
      [...header],
      [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      `${relAsset} must be a valid PNG file`,
    );
  }

  api.destroy();
}

// 5. Pauses RAF loop on document.hidden and resumes on visible
{
  const env = createSandbox({ reducedMotion: false });
  const api = env.win.MedicalQuizHoliday;
  assert.equal(api.getState().running, true);

  env.doc.hidden = true;
  env.doc.dispatchEvent("visibilitychange");
  assert.equal(api.getState().running, false, "RAF must pause when document.hidden is true");

  env.doc.hidden = false;
  env.doc.dispatchEvent("visibilitychange");
  assert.equal(api.getState().running, true, "RAF must resume when document becomes visible again");
  api.destroy();
}

// 6. EVERY HTML page in the repository defaults to data-theme="dark", includes christmas-skater.js, and build-dist allowlists it
{
  const IGNORED_DIRS = new Set(["dist", "node_modules", ".git", ".wrangler"]);
  const discoveredHtmlFiles = [];

  function walkHtml(dir, relPrefix) {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        walkHtml(
          path.join(dir, entry.name),
          relPrefix ? `${relPrefix}/${entry.name}` : entry.name,
        );
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".html")) {
        discoveredHtmlFiles.push(relPrefix ? `${relPrefix}/${entry.name}` : entry.name);
      }
    }
  }

  walkHtml(ROOT_PATH, "");
  assert.ok(discoveredHtmlFiles.length >= 9, `Expected at least 9 HTML pages, found ${discoveredHtmlFiles.length}`);

  for (const relFile of discoveredHtmlFiles) {
    const depth = relFile.split("/").length - 1;
    const expectedGateSrc = `${"../".repeat(depth)}holiday-gate.js`;
    const forbiddenSkaterSrc = `${"../".repeat(depth)}christmas-skater.js`;
    const html = readFileSync(path.join(ROOT_PATH, relFile), "utf8");
    const escapedGate = expectedGateSrc.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const escapedSkater = forbiddenSkaterSrc.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const gateRe = new RegExp(
      `<script\\b[^>]*\\bsrc=["']${escapedGate}(?:\\?[^"']*)?["'][^>]*>`,
      "i",
    );
    const skaterRe = new RegExp(
      `<script\\b[^>]*\\bsrc=["']${escapedSkater}(?:\\?[^"']*)?["'][^>]*>`,
      "i",
    );
    assert.ok(
      gateRe.test(html),
      `${relFile} must include <script> with src="${expectedGateSrc}"`,
    );
    assert.equal(
      skaterRe.test(html),
      false,
      `${relFile} must not statically load "${forbiddenSkaterSrc}"`,
    );
    assert.ok(
      /<html\b[^>]*\bdata-theme=["']dark["']/i.test(html),
      `${relFile} must default <html data-theme="dark"> for zero white flash`,
    );
  }

  assert.ok(
    ALLOWLISTED_ROOT_FILES.includes("christmas-skater.js"),
    "build-dist.mjs ALLOWLISTED_ROOT_FILES must include christmas-skater.js",
  );
  assert.ok(
    ALLOWLISTED_ROOT_FILES.includes("holiday-gate.js"),
    "build-dist.mjs ALLOWLISTED_ROOT_FILES must include holiday-gate.js",
  );
  assert.ok(
    ALLOWLISTED_ROOT_FILES.includes("script-loader.js"),
    "build-dist.mjs ALLOWLISTED_ROOT_FILES must include script-loader.js",
  );
}

// 7. Performance regressions: static ice cache, lazy offscreen melt compositing, batched trail strokes (<= 48), snowflake save/restore cap, and fallback rendering
{
  function createInstrumentedSandbox({
    innerWidth = 1440,
    innerHeight = 900,
    disableDrawImage = false,
    disableOffscreenContext = false,
  } = {}) {
    const createdCanvases = [];
    const timeouts = [];
    const storage = new Map();
    const winListeners = new Map();
    const docListeners = new Map();
    const themeCallbacks = new Set();
    let activeTheme = "dark";
    let nextRafId = 1;
    const rafQueue = new Map();
    let now = 1000;

    function createTrackedContext(canvasEl, isPrimary) {
      const counts = new Map();
      const drawImageSources = [];
      const compositeOps = [];
      let currentComposite = "source-over";
      let currentLineJoin = "miter";
      const stateStack = [];
      let trailStrokes = 0;
      const record = (name) => (...args) => {
        counts.set(name, (counts.get(name) || 0) + 1);
        if (name === "save") stateStack.push({ composite: currentComposite, lineJoin: currentLineJoin });
        if (name === "restore" && stateStack.length > 0) {
          const prev = stateStack.pop();
          currentComposite = prev.composite;
          currentLineJoin = prev.lineJoin;
        }
        if (name === "drawImage") drawImageSources.push(args[0]);
        if (name === "stroke" && currentLineJoin === "round") {
          trailStrokes += 1;
        }
        if (name === "fill" && currentComposite === "destination-out") {
          compositeOps.push("destination-out-fill");
        }
      };
      const ctxObj = {
        counts,
        drawImageSources,
        compositeOps,
        get trailStrokes() { return trailStrokes; },
        resetCounts() {
          counts.clear();
          drawImageSources.length = 0;
          compositeOps.length = 0;
          trailStrokes = 0;
        },
        get globalCompositeOperation() { return currentComposite; },
        set globalCompositeOperation(val) { currentComposite = String(val); },
        get lineJoin() { return currentLineJoin; },
        set lineJoin(val) { currentLineJoin = String(val); },
        setTransform: record("setTransform"),
        clearRect: record("clearRect"),
        fillRect: record("fillRect"),
        strokeRect: record("strokeRect"),
        save: record("save"),
        restore: record("restore"),
        translate: record("translate"),
        rotate: record("rotate"),
        scale: record("scale"),
        beginPath: record("beginPath"),
        closePath: record("closePath"),
        moveTo: record("moveTo"),
        lineTo: record("lineTo"),
        quadraticCurveTo: record("quadraticCurveTo"),
        bezierCurveTo: record("bezierCurveTo"),
        arc: record("arc"),
        ellipse: record("ellipse"),
        rect: record("rect"),
        clip: record("clip"),
        stroke: record("stroke"),
        fill: record("fill"),
        createLinearGradient() {
          counts.set("createLinearGradient", (counts.get("createLinearGradient") || 0) + 1);
          return { addColorStop() {} };
        },
        createRadialGradient() {
          counts.set("createRadialGradient", (counts.get("createRadialGradient") || 0) + 1);
          return { addColorStop() {} };
        },
      };
      if (!disableDrawImage) {
        ctxObj.drawImage = record("drawImage");
      }
      canvasEl._trackedCtx = ctxObj;
      canvasEl._isPrimary = isPrimary;
      return ctxObj;
    }

    function createEl(tagName) {
      const el = createMockElement(tagName);
      if (tagName.toLowerCase() === "canvas") {
        createdCanvases.push(el);
        el.getContext = () => {
          const isPrimary = el.classList.contains("holiday-skater-canvas");
          if (!isPrimary && disableOffscreenContext) return null;
          if (!el._trackedCtx) createTrackedContext(el, isPrimary);
          return el._trackedCtx;
        };
      }
      return el;
    }

    const body = createEl("body");
    const doc = {
      readyState: "complete",
      hidden: false,
      body,
      currentScript: null,
      documentElement: {
        getAttribute(name) { return name === "data-theme" ? activeTheme : null; },
      },
      createElement: createEl,
      querySelector() { return null; },
      addEventListener(type, fn) {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        if (docListeners.has(type)) docListeners.get(type).delete(fn);
      },
      dispatchEvent(type, ev) {
        const set = docListeners.get(type);
        if (set) set.forEach(fn => fn(ev));
      },
    };

    const createdImages = [];
    class MockImage {
      constructor() {
        this._src = "";
        this.naturalWidth = 1024;
        this.naturalHeight = 256;
        this.width = 1024;
        this.height = 256;
        this.onload = null;
        this.onerror = null;
        createdImages.push(this);
      }
      get src() { return this._src; }
      set src(val) { this._src = String(val); }
    }

    const win = {
      innerWidth,
      innerHeight,
      devicePixelRatio: 2,
      document: doc,
      Image: MockImage,
      performance: { now: () => now },
      getComputedStyle() { return { borderTopLeftRadius: "16px" }; },
      localStorage: {
        getItem(k) { return storage.has(k) ? storage.get(k) : null; },
        setItem(k, v) { storage.set(k, String(v)); },
      },
      matchMedia() { return { matches: false }; },
      requestAnimationFrame(cb) {
        const id = nextRafId++;
        rafQueue.set(id, cb);
        return id;
      },
      cancelAnimationFrame(id) { rafQueue.delete(id); },
      setTimeout(fn) {
        const id = timeouts.length + 1;
        timeouts.push({ id, fn, cleared: false });
        return id;
      },
      clearTimeout(id) {
        const item = timeouts.find(t => t.id === id);
        if (item) item.cleared = true;
      },
      addEventListener(type, fn) {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        if (winListeners.has(type)) winListeners.get(type).delete(fn);
      },
      dispatchEvent(type, ev) {
        const set = winListeners.get(type);
        if (set) set.forEach(fn => fn(ev));
      },
      MedicalQuizTheme: {
        getTheme: () => activeTheme,
        onChange(fn) {
          themeCallbacks.add(fn);
          return () => themeCallbacks.delete(fn);
        },
        emit(next) {
          activeTheme = next;
          themeCallbacks.forEach(fn => fn(next));
        },
      },
    };

    const nowMs = Date.parse("2026-12-25T12:00:00+08:00");
    class MockDate extends Date {
      constructor(...args) { super(...(args.length ? args : [nowMs])); }
      static now() { return nowMs; }
    }

    const ctx = vm.createContext({
      window: win,
      document: doc,
      Image: MockImage,
      URL,
      performance: win.performance,
      Math,
      Date: MockDate,
      setTimeout: win.setTimeout,
      clearTimeout: win.clearTimeout,
    });
    vm.runInContext(scriptSource, ctx, { filename: "christmas-skater.js" });

    return {
      win,
      doc,
      createdCanvases,
      createdImages,
      resetAllCounts() {
        for (const c of createdCanvases) {
          if (c._trackedCtx) c._trackedCtx.resetCounts();
        }
      },
      sumCalls(methodName) {
        let total = 0;
        for (const c of createdCanvases) {
          if (c._trackedCtx) total += c._trackedCtx.counts.get(methodName) || 0;
        }
        return total;
      },
      flushTimeouts() {
        const pending = timeouts.splice(0, timeouts.length);
        for (const t of pending) {
          if (!t.cleared) t.fn();
        }
      },
      stepFrame(deltaMs = 16.67) {
        now += deltaMs;
        const entries = [...rafQueue.entries()];
        rafQueue.clear();
        for (const [, cb] of entries) cb(now);
      },
    };
  }

  // 7a. Steady-state idle rendering: 0 gradients, <= 1 static ice blit, no iceCanvas allocated, <= 48 trail strokes, reduced snowflake save/restore
  const env = createInstrumentedSandbox({ innerWidth: 1440, innerHeight: 900 });
  const api = env.win.MedicalQuizHoliday;
  // Load default sprite sheet so skater rendering reflects normal steady-state
  for (const img of env.createdImages) {
    if (img.onload) img.onload();
  }
  // Warm up until trails saturate at 640 segments
  for (let i = 0; i < 600 && api.getState().trailCount < 640; i += 1) env.stepFrame(16.67);
  const steadyState = api.getState();
  assert.equal(steadyState.meltedCardCount, 0, "Zero cards should be melted in idle steady state");
  assert.equal(steadyState.trailCount, 640, `Expected 640 trail segments at steady state, got ${steadyState.trailCount}`);
  assert.equal(steadyState.snowflakeCount, 210, `Expected 210 desktop snowflakes, got ${steadyState.snowflakeCount}`);

  // Only 2 full-viewport canvases should exist while idle: primary canvas + staticIceCanvas (iceCanvas is lazy!)
  const fullViewportBeforeHover = env.createdCanvases.filter(c => c.width === 2880 && c.height === 1800);
  assert.equal(
    fullViewportBeforeHover.length,
    2,
    `Expected only primary + staticIceCanvas before any card hover, got ${fullViewportBeforeHover.length}`,
  );
  const primaryCanvas = env.createdCanvases.find(c => c.classList.contains("holiday-skater-canvas"));
  assert.ok(primaryCanvas, "Primary holiday skater canvas should exist");
  const staticIceCanvas = fullViewportBeforeHover.find(c => c !== primaryCanvas);
  assert.ok(staticIceCanvas, "Static ice cache canvas should be created on first frame");

  // Measure a single steady-state frame
  env.resetAllCounts();
  env.stepFrame(16.67);
  assert.equal(env.sumCalls("createLinearGradient"), 0, "Steady-state renderFrame must issue 0 createLinearGradient calls");
  assert.equal(env.sumCalls("createRadialGradient"), 0, "Steady-state renderFrame must issue 0 createRadialGradient calls");

  const staticBlits = primaryCanvas._trackedCtx.drawImageSources.filter(src => src === staticIceCanvas).length;
  assert.equal(staticBlits, 1, `Expected exactly 1 drawImage blit for static ice backdrop, got ${staticBlits}`);

  // Trail stroke() calls in drawTrailsOnContext() must be capped at <= 48 (16 style buckets * 3 passes)
  const trailStrokes = primaryCanvas._trackedCtx.trailStrokes;
  assert.ok(
    trailStrokes > 0 && trailStrokes <= 48,
    `Expected batched trail strokes in 1..48 for 640 trail segments, got ${trailStrokes}`,
  );

  // Total save() calls must be far below 210 (non-rotating snowballs no longer save/restore individually)
  const totalSaves = primaryCanvas._trackedCtx.counts.get("save") || 0;
  assert.ok(
    totalSaves < 160,
    `Expected total save() calls well below 210 snowflakes, got ${totalSaves}`,
  );

  // 7b. Theme change and viewport resize invalidate static ice cache and rebuild once on next frame
  env.win.MedicalQuizTheme.emit("light");
  env.resetAllCounts();
  env.stepFrame(16.67);
  assert.equal(
    staticIceCanvas._trackedCtx.counts.get("createLinearGradient") || 0,
    1,
    "Theme change must rebuild static ice linear gradient on next frame",
  );
  assert.equal(
    staticIceCanvas._trackedCtx.counts.get("createRadialGradient") || 0,
    1,
    "Theme change must rebuild static ice radial vignette on next frame",
  );

  env.resetAllCounts();
  env.stepFrame(16.67);
  assert.equal(env.sumCalls("createLinearGradient"), 0, "Frame after theme rebuild must reuse static ice cache");
  assert.equal(env.sumCalls("createRadialGradient"), 0, "Frame after theme rebuild must reuse static ice cache");

  env.win.innerWidth = 1280;
  env.win.innerHeight = 720;
  env.win.dispatchEvent("resize", {});
  env.flushTimeouts();
  env.resetAllCounts();
  env.stepFrame(16.67);
  assert.equal(staticIceCanvas.width, 2560, "Static ice cache width should update after resize");
  assert.equal(staticIceCanvas.height, 1440, "Static ice cache height should update after resize");
  assert.equal(
    staticIceCanvas._trackedCtx.counts.get("createLinearGradient") || 0,
    1,
    "Resize must rebuild static ice linear gradient on next frame",
  );
  assert.equal(
    staticIceCanvas._trackedCtx.counts.get("createRadialGradient") || 0,
    1,
    "Resize must rebuild static ice radial vignette on next frame",
  );

  env.resetAllCounts();
  env.stepFrame(16.67);
  assert.equal(env.sumCalls("createLinearGradient"), 0, "Frame after resize rebuild must reuse static ice cache");
  assert.equal(env.sumCalls("createRadialGradient"), 0, "Frame after resize rebuild must reuse static ice cache");

  // 7c. Hovering a card lazily allocates iceCanvas, applies destination-out cutouts, and returns to idle bypass after re-freeze
  const card = createMockElement("article");
  card.className = "course-card";
  env.doc.body.appendChild(card);
  env.win.dispatchEvent("pointermove", { clientX: 200, clientY: 200, target: card });
  env.resetAllCounts();
  env.stepFrame(30);

  const fullViewportDuringHover = env.createdCanvases.filter(c => c.width === 2560 && c.height === 1440);
  assert.equal(
    fullViewportDuringHover.length,
    3,
    `Expected lazy iceCanvas allocation on card hover (3 full-viewport canvases), got ${fullViewportDuringHover.length}`,
  );
  const iceCanvas = fullViewportDuringHover.find(c => c !== primaryCanvas && c !== staticIceCanvas);
  assert.ok(iceCanvas, "Lazy offscreen iceCanvas should exist while card is melting");
  assert.ok(
    iceCanvas._trackedCtx.compositeOps.includes("destination-out-fill"),
    "Melting card should punch destination-out cutout on iceCanvas",
  );
  assert.ok(
    primaryCanvas._trackedCtx.drawImageSources.includes(iceCanvas),
    "Primary canvas should blit iceCanvas when meltCards.length > 0",
  );
  assert.equal(env.sumCalls("createLinearGradient"), 0, "Hover compositing must still reuse static ice cache without recreating gradients");

  // Leave card and allow full re-freeze -> iceCanvas is bypassed again
  env.doc.dispatchEvent("pointerleave", {});
  for (let i = 0; i < 30; i += 1) env.stepFrame(30);
  assert.equal(api.getState().meltedCardCount, 0);
  env.resetAllCounts();
  env.stepFrame(16.67);
  assert.equal(
    iceCanvas._trackedCtx.counts.get("clearRect") || 0,
    0,
    "iceCanvas must be bypassed once all melted cards finish re-freezing",
  );
  assert.ok(
    primaryCanvas._trackedCtx.drawImageSources.includes(staticIceCanvas),
    "Idle frame after re-freeze must blit staticIceCanvas directly",
  );
  api.destroy();

  // 7d. Fallback rendering without drawImage or without offscreen 2D contexts must not throw
  const fallbackNoDrawImage = createInstrumentedSandbox({ disableDrawImage: true });
  for (let i = 0; i < 5; i += 1) fallbackNoDrawImage.stepFrame(30);
  fallbackNoDrawImage.win.MedicalQuizHoliday.destroy();

  const fallbackNoOffscreen = createInstrumentedSandbox({ disableOffscreenContext: true });
  const fallbackCard = createMockElement("article");
  fallbackCard.className = "course-card";
  fallbackNoOffscreen.doc.body.appendChild(fallbackCard);
  fallbackNoOffscreen.win.dispatchEvent("pointermove", { clientX: 200, clientY: 200, target: fallbackCard });
  for (let i = 0; i < 5; i += 1) fallbackNoOffscreen.stepFrame(30);
  fallbackNoOffscreen.win.MedicalQuizHoliday.destroy();
}

console.log("OK: dark default theme, holiday toggle, persistence, reduced-motion, post-Christmas auto-sunset, multi-skaters, heavy snowfall, card hover-to-clear melt, 5-theme palettes, visibility pause, performance caching/batching, and all repo HTML pages verified");
