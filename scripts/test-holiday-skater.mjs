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

// 0. Default theme in theme.js is "dark", one-time forced migration overrides legacy "light", and post-migration manual switching persists
{
  function runThemeInSandbox(initialEntries = {}) {
    const storage = new Map(Object.entries(initialEntries));
    let attrTheme = "dark";
    const docEl = {
      style: {},
      setAttribute(k, v) { if (k === "data-theme") attrTheme = String(v); },
      getAttribute(k) { return k === "data-theme" ? attrTheme : null; },
    };
    const win = {
      matchMedia() { return { matches: false }; },
      addEventListener() {},
      dispatchEvent() {},
      CustomEvent: class CustomEvent { constructor(name, init) { this.type = name; this.detail = init?.detail; } },
    };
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
    const ctx = vm.createContext({ window: win, document: doc, localStorage: ls });
    vm.runInContext(themeSource, ctx, { filename: "theme.js" });
    return {
      themeApi: win.MedicalQuizTheme,
      storage,
      docEl,
      getAttrTheme: () => attrTheme,
    };
  }

  // 0a. Fresh visit (empty localStorage) -> defaults to "dark" and sets migration flag
  const fresh = runThemeInSandbox();
  assert.ok(fresh.themeApi, "window.MedicalQuizTheme should be exposed");
  assert.equal(fresh.themeApi.getTheme(), "dark", "Default theme must be 'dark' when localStorage is empty");
  assert.equal(fresh.getAttrTheme(), "dark", "data-theme attribute must default to 'dark'");
  assert.equal(fresh.docEl.style.colorScheme, "dark");
  assert.equal(fresh.storage.get("portal_theme"), "dark");
  assert.equal(fresh.storage.get(fresh.themeApi.MIGRATION_KEY), "1");
  assert.equal(fresh.themeApi.normalizeTheme("unknown-theme"), "dark", "Unknown theme should fall back to 'dark'");

  // 0b. Returning visitor with legacy "light" in portal_theme & course memory (no migration flag yet) -> force-migrated to "dark" once
  const legacy = runThemeInSandbox({
    portal_theme: "light",
    biochem_quiz_memory_v1: JSON.stringify({ prefs: { theme: "light" } }),
  });
  assert.equal(legacy.themeApi.getTheme(), "dark", "Legacy 'light' user must be force-migrated to 'dark' once");
  assert.equal(legacy.getAttrTheme(), "dark");
  assert.equal(legacy.storage.get("portal_theme"), "dark");
  assert.equal(legacy.storage.get(legacy.themeApi.MIGRATION_KEY), "1");
  assert.equal(
    JSON.parse(legacy.storage.get("biochem_quiz_memory_v1")).prefs.theme,
    "dark",
    "Course memory prefs.theme should also migrate to 'dark'",
  );

  // 0c. Post-migration manual switching across all 5 themes persists and is respected on reload
  for (const id of ["light", "paper", "mint", "dark", "midnight"]) {
    legacy.themeApi.setTheme(id);
    assert.equal(legacy.themeApi.getTheme(), id);
    assert.equal(legacy.getAttrTheme(), id);
    assert.equal(legacy.storage.get("portal_theme"), id);
  }

  // Simulate reload after user manually switched to "light" post-migration
  legacy.themeApi.setTheme("light");
  const reloaded = runThemeInSandbox(Object.fromEntries(legacy.storage.entries()));
  assert.equal(
    reloaded.themeApi.getTheme(),
    "light",
    "Post-migration manual choice ('light') must be respected on subsequent reloads",
  );
  assert.equal(reloaded.getAttrTheme(), "light");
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
  toggleBtn.click();
  assert.equal(api.isEnabled(), true, "User can opt in via toggle under reduced-motion");
  assert.equal(api.getState().running, true);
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

// 4. All 5 themes have distinct palettes and update dynamically on theme change
{
  const env = createSandbox({ initialTheme: "dark" });
  const api = env.win.MedicalQuizHoliday;
  const themes = ["light", "paper", "mint", "dark", "midnight"];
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
  assert.equal(api.getPalette("light").scheme, "light");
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
  assert.equal(api.spriteUrl, "https://quiz.example.com/assets/christmas-skater-sheet.png");
  assert.equal(api.getSprite().frames, 4);
  assert.equal(api.getState().spriteFrames, 4);
  assert.equal(api.getState().spriteLoaded, false);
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
    const expectedSrc = `${"../".repeat(depth)}christmas-skater.js`;
    const html = readFileSync(path.join(ROOT_PATH, relFile), "utf8");
    const escaped = expectedSrc.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const scriptRe = new RegExp(
      `<script\\b[^>]*\\bsrc=["']${escaped}(?:\\?[^"']*)?["'][^>]*>`,
      "i",
    );
    assert.ok(
      scriptRe.test(html),
      `${relFile} must include <script> with src="${expectedSrc}"`,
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
}

console.log("OK: dark default theme, holiday toggle, persistence, reduced-motion, post-Christmas auto-sunset, multi-skaters, heavy snowfall, card hover-to-clear melt, 5-theme palettes, visibility pause, and all repo HTML pages verified");
