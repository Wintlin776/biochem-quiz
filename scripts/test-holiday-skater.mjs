import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { ALLOWLISTED_ROOT_FILES } from "./build-dist.mjs";

const ROOT = new URL("../", import.meta.url);
const ROOT_PATH = fileURLToPath(ROOT);
const scriptSource = readFileSync(new URL("christmas-skater.js", ROOT), "utf8");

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
    removeAttribute(k) { attrs.delete(k); },
    isConnected: true,
    _rect: { left: 0, top: 0, width: 0, height: 0 },
    getBoundingClientRect() { return el._rect; },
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
          if (part.startsWith(".") && curr.classList.contains(part.slice(1))) return curr;
          if (part.startsWith("[") && part.endsWith("]")) {
            const attrName = part.slice(1, -1).split("=")[0].trim();
            if (curr.getAttribute(attrName) !== null) return curr;
          }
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
  initialTheme = "light",
  withThemePicker = true,
  headerClass = "portal-header-right",
  scriptSrc = null,
  innerWidth = 1280,
  innerHeight = 800,
} = {}) {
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
      if (sel === "[data-holiday-toggle]") {
        const stack = [body];
        while (stack.length) {
          const node = stack.pop();
          if (node.getAttribute && node.getAttribute("data-holiday-toggle") !== null) return node;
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
    Date,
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
    stepFrame(deltaMs = 16.67) {
      now += deltaMs;
      const entries = [...rafQueue.entries()];
      rafQueue.clear();
      for (const [, cb] of entries) cb(now);
    },
  };
}

// 1. Default enabled state when reduced motion is off
{
  const env = createSandbox({ reducedMotion: false });
  const api = env.win.MedicalQuizHoliday;
  assert.ok(api, "window.MedicalQuizHoliday should be exposed");
  assert.equal(api.isEnabled(), true, "Should be enabled by default when reduced motion is false");
  assert.equal(api.getState().running, true, "Animation loop should start automatically");

  // Run 40 frames and verify multiple concurrent skaters, bounded trails/snowflakes, ice rink confinement, and zero runtime errors
  for (let i = 0; i < 40; i += 1) env.stepFrame(20);
  const st = api.getState();
  assert.ok(st.skaterCount >= 8 && st.skaterCount <= 12, `Expected 8-12 concurrent skaters on desktop, got ${st.skaterCount}`);
  assert.equal(st.skaters.length, st.skaterCount);
  assert.ok(st.trailCount > 0 && st.trailCount <= st.maxTrailPoints, `Expected bounded trails (<= ${st.maxTrailPoints}), got ${st.trailCount}`);
  assert.ok(st.snowflakeCount >= 160 && st.snowflakeCount <= 240, `Expected heavy bounded full-page desktop snowflakes (160..240), got ${st.snowflakeCount}`);
  assert.equal(st.snowflakeCount, st.maxSnowflakes, "Desktop snowflakes should fill heavy snowstorm cap");
  assert.ok(st.sparkleCount <= st.maxSparkles, `Expected bounded sparkles (<= ${st.maxSparkles}), got ${st.sparkleCount}`);
  assert.ok(st.rink && st.rink.height >= 520 && st.rink.top >= 64 && st.rink.bottom === 800, "Rink metrics should define expansive viewport-fixed ice plane");
  for (const s of st.skaters) {
    assert.ok(
      s.y >= st.rink.skateMinY && s.y <= st.rink.skateMaxY,
      `Skater #${s.id} should glide on the ice rink plane (${st.rink.skateMinY}..${st.rink.skateMaxY}), got ${s.y}`,
    );
  }
  assert.ok(
    st.skaterY >= st.rink.skateMinY && st.skaterY <= st.rink.skateMaxY,
    `Primary skater should glide on the ice rink plane (${st.rink.skateMinY}..${st.rink.skateMaxY}), got ${st.skaterY}`,
  );

  // Toggle button mounted in header with accessible state
  const toggleBtn = env.doc.querySelector("[data-holiday-toggle]");
  assert.ok(toggleBtn, "Toggle button should be mounted");
  assert.equal(toggleBtn.getAttribute("aria-pressed"), "true");

  // Clicking toggle turns effect off and persists
  toggleBtn.click();
  assert.equal(api.isEnabled(), false);
  assert.equal(api.getState().running, false);
  assert.equal(toggleBtn.getAttribute("aria-pressed"), "false");
  assert.equal(env.storage.get(api.STORAGE_KEY), "off");
  assert.equal(env.announcements.length, 1);

  api.destroy();
  assert.equal(env.doc.querySelector("[data-holiday-toggle]"), null, "destroy() should remove toggle button");
}

// 2. Respects prefers-reduced-motion: reduce by default, allows explicit user override
{
  const env = createSandbox({ reducedMotion: true });
  const api = env.win.MedicalQuizHoliday;
  assert.equal(api.isEnabled(), false, "Should not auto-animate under prefers-reduced-motion: reduce");
  assert.equal(api.getState().running, false);

  api.toggle();
  assert.equal(api.isEnabled(), true, "Explicit toggle should enable even under reduced motion");
  assert.equal(env.storage.get(api.STORAGE_KEY), "on");
  assert.equal(api.getState().running, true);
  api.destroy();
}

// 3. Honors saved localStorage preference ("off" and "on") and cross-tab storage sync
{
  const envOff = createSandbox({ reducedMotion: false, savedPref: "off" });
  assert.equal(envOff.win.MedicalQuizHoliday.isEnabled(), false);

  // Cross-tab storage event turns it on
  envOff.win.dispatchEvent("storage", { key: envOff.win.MedicalQuizHoliday.STORAGE_KEY, newValue: "on" });
  assert.equal(envOff.win.MedicalQuizHoliday.isEnabled(), true);
  assert.equal(envOff.win.MedicalQuizHoliday.getState().running, true);

  // Cross-tab storage event turns it off
  envOff.win.dispatchEvent("storage", { key: envOff.win.MedicalQuizHoliday.STORAGE_KEY, newValue: "off" });
  assert.equal(envOff.win.MedicalQuizHoliday.isEnabled(), false);
  envOff.win.MedicalQuizHoliday.destroy();

  const envOn = createSandbox({ reducedMotion: true, savedPref: "on" });
  assert.equal(envOn.win.MedicalQuizHoliday.isEnabled(), true, "Saved 'on' overrides reduced-motion default");
  envOn.win.MedicalQuizHoliday.destroy();
}

// 4. All 5 themes have distinct palettes and update dynamically on theme change
{
  const env = createSandbox({ initialTheme: "light" });
  const api = env.win.MedicalQuizHoliday;
  const themes = ["light", "paper", "mint", "dark", "midnight"];
  for (const themeId of themes) {
    const pal = api.getPalette(themeId);
    assert.ok(
      pal && pal.trail && pal.snow && pal.snowGlow &&
      pal.frostTop && pal.frostMid && pal.frostBottom && pal.frostEdge && pal.frostCrack &&
      pal.meltRim && pal.meltRimGlow &&
      pal.iceTop && pal.iceMid && pal.iceBottom &&
      pal.iceRim && pal.iceSheen && typeof pal.reflectionAlpha === "number" &&
      pal.coat && pal.coatShade && pal.coatHighlight &&
      pal.hair && pal.skin && pal.gold && pal.hat && pal.scarfMain && pal.fur && pal.boot && pal.blade,
      `Valid illustrated Christmas skater, full-page frost, ice rink & snow palette for ${themeId}`,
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
  const defaultImg = env.createdImages[env.createdImages.length - 1];
  assert.ok(defaultImg && defaultImg.src === "https://quiz.example.com/assets/christmas-skater-sheet.png");
  defaultImg.naturalWidth = 1024;
  defaultImg.naturalHeight = 256;
  defaultImg.onload();
  assert.equal(api.getState().spriteLoaded, true);
  // Step multiple frames across stride/glide phases to verify 9-arg drawImage slicing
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

// 5b. Card hover-to-clear / melt state tracking, focus & touch support, re-freeze, and destroy() cleanup
{
  const env = createSandbox({ reducedMotion: false, initialTheme: "dark" });
  const api = env.win.MedicalQuizHoliday;
  assert.ok(typeof api.CARD_SELECTOR === "string" && api.CARD_SELECTOR.includes(".course-card"), "CARD_SELECTOR should include .course-card");

  const cardA = env.doc.createElement("article");
  cardA.className = "course-card biochem";
  cardA._rect = { left: 100, top: 180, width: 320, height: 220 };
  const innerBtn = env.doc.createElement("button");
  cardA.appendChild(innerBtn);
  env.doc.body.appendChild(cardA);

  const cardB = env.doc.createElement("div");
  cardB.className = "question-card";
  cardB._rect = { left: 460, top: 180, width: 520, height: 300 };
  env.doc.body.appendChild(cardB);

  // Initially no card is melted
  assert.equal(api.getState().hasActiveCard, false);
  assert.equal(api.getState().activeCardCount, 0);

  // Hovering a child inside cardA resolves cardA and melts its ice rect
  env.win.dispatchEvent("pointermove", { clientX: 200, clientY: 240, target: innerBtn, pointerType: "mouse" });
  for (let i = 0; i < 12; i += 1) env.stepFrame(25);
  let st = api.getState();
  assert.equal(st.hasActiveCard, true, "Hovering inside a card should mark an active melted card");
  assert.equal(st.activeCardCount, 1);
  assert.equal(st.meltedCards[0].left, 100);
  assert.equal(st.meltedCards[0].width, 320);
  assert.ok(st.meltedCards[0].progress >= 0.95, `Expected cardA to melt quickly, got ${st.meltedCards[0].progress}`);
  assert.equal(cardA.getAttribute("data-holiday-melted"), "true", "Melted card should carry data-holiday-melted=true");

  // Leaving viewport re-freezes cardA smoothly back to 0
  env.doc.dispatchEvent("pointerleave", {});
  for (let i = 0; i < 24; i += 1) env.stepFrame(25);
  st = api.getState();
  assert.equal(st.hasActiveCard, false, "Leaving should deactivate hover melt");
  assert.equal(st.activeCardCount, 0, "Card should be pruned once fully re-frozen");
  assert.equal(cardA.getAttribute("data-holiday-melted"), null, "data-holiday-melted should be removed after re-freeze");

  // Keyboard focusin melts cardB, focusout re-freezes it
  env.doc.dispatchEvent("focusin", { target: cardB });
  for (let i = 0; i < 10; i += 1) env.stepFrame(25);
  st = api.getState();
  assert.equal(st.hasActiveCard, true, "Keyboard focusin should melt focused card");
  assert.equal(st.meltedCards[0].left, 460);
  assert.equal(cardB.getAttribute("data-holiday-melted"), "true");

  // Touch tap on cardA melts cardA
  env.doc.dispatchEvent("focusout", { target: cardB, relatedTarget: null });
  env.win.dispatchEvent("pointerdown", { clientX: 150, clientY: 220, target: cardA, pointerType: "touch" });
  for (let i = 0; i < 10; i += 1) env.stepFrame(25);
  assert.equal(cardA.getAttribute("data-holiday-melted"), "true", "Touch tap should melt tapped card");

  // destroy() clears all melted cards and attributes cleanly
  api.destroy();
  st = api.getState();
  assert.equal(st.hasActiveCard, false, "destroy() must clear active card state");
  assert.equal(st.activeCardCount, 0, "destroy() must clear meltedCards map");
  assert.equal(cardA.getAttribute("data-holiday-melted"), null, "destroy() must remove data-holiday-melted from cardA");
  assert.equal(cardB.getAttribute("data-holiday-melted"), null, "destroy() must remove data-holiday-melted from cardB");
}

// 5c. Multiple concurrent skaters: desktop vs mobile sizing, independent trajectories, dynamic spawning & bounded caps
{
  // Desktop troupe (8-12 skaters) with dynamic entry/exit, expansive 70%-viewport rink & bounded trails/sparkles
  const desk = createSandbox({ reducedMotion: false, initialTheme: "dark", innerWidth: 1440, innerHeight: 900 });
  const deskApi = desk.win.MedicalQuizHoliday;
  desk.stepFrame(20);
  const initState = deskApi.getState();
  assert.ok(initState.skaterCount >= 8 && initState.skaterCount <= 12, `Desktop initial skaterCount should be 8..12, got ${initState.skaterCount}`);
  assert.ok(
    initState.rink.height >= 900 * 0.65 && initState.rink.bottom === 900,
    `Ice rink should occupy most of the viewport (>=65% height), got height=${initState.rink.height} on 900px`,
  );
  // Scrolling must not shift the viewport-fixed ice rink metrics
  const rinkBeforeScroll = { ...deskApi.getRinkMetrics() };
  desk.win.dispatchEvent("scroll", {});
  desk.stepFrame(20);
  const rinkAfterScroll = { ...deskApi.getRinkMetrics() };
  assert.deepEqual(rinkAfterScroll, rinkBeforeScroll, "Ice rink metrics must remain unaffected by scrolling");

  const distinctPositions = new Set(initState.skaters.map(s => `${Math.round(s.x)}:${Math.round(s.y)}`));
  assert.ok(distinctPositions.size >= 8, "Concurrent skaters should spawn at distinct positions");

  const seenIds = new Set(initState.skaters.map(s => s.id));
  const seenModes = new Set(initState.skaters.map(s => s.mode));
  // Simulate ~25 seconds (500 frames @ 50ms) so skaters complete runs, exit, and new skaters spawn dynamically
  for (let i = 0; i < 500; i += 1) {
    desk.stepFrame(50);
    const cur = deskApi.getState();
    assert.ok(cur.skaterCount <= 12, `Desktop skaterCount must not exceed 12, got ${cur.skaterCount}`);
    assert.ok(cur.trailCount <= cur.maxTrailPoints, `Trail count must stay capped <= ${cur.maxTrailPoints}, got ${cur.trailCount}`);
    assert.ok(cur.sparkleCount <= cur.maxSparkles, `Sparkle count must stay capped <= ${cur.maxSparkles}, got ${cur.sparkleCount}`);
    for (const s of cur.skaters) {
      seenIds.add(s.id);
      seenModes.add(s.mode);
    }
  }
  assert.ok(seenIds.size > initState.skaterCount, `Dynamic spawning should introduce new skater IDs over time (initial=${initState.skaterCount}, totalSeen=${seenIds.size})`);
  assert.ok(seenModes.size >= 2, `Skaters should exhibit varied randomized trajectory modes, saw: ${[...seenModes].join(", ")}`);
  const finalDesk = deskApi.getState();
  assert.ok(finalDesk.skaterCount >= 8 && finalDesk.skaterCount <= 12, `Desktop troupe should stay lively (8..12), got ${finalDesk.skaterCount}`);

  // Clicking near a skater triggers a playful twirl on that skater
  const targetSkater = finalDesk.skaters[0];
  desk.win.dispatchEvent("pointerdown", { clientX: targetSkater.x, clientY: targetSkater.y, target: desk.doc.body, pointerType: "mouse" });
  desk.stepFrame(25);
  const afterClick = deskApi.getState();
  assert.ok(afterClick.skaters.some(s => s.isTwirling), "Clicking near a skater should trigger a twirl");
  deskApi.destroy();

  // Mobile troupe (5-7 skaters) stays lively yet bounded on narrower viewports
  const mob = createSandbox({ reducedMotion: false, initialTheme: "dark", innerWidth: 390, innerHeight: 844 });
  const mobApi = mob.win.MedicalQuizHoliday;
  for (let i = 0; i < 120; i += 1) mob.stepFrame(40);
  const mobState = mobApi.getState();
  assert.ok(mobState.skaterCount >= 5 && mobState.skaterCount <= 7, `Mobile skaterCount should be 5..7, got ${mobState.skaterCount}`);
  assert.ok(mobState.rink.height >= 844 * 0.65, `Mobile ice rink should occupy most of the screen, got ${mobState.rink.height}`);
  assert.ok(mobState.snowflakeCount >= 90 && mobState.snowflakeCount <= 130, `Expected heavy bounded mobile snowflakes (90..130), got ${mobState.snowflakeCount}`);
  assert.equal(mobState.snowflakeCount, mobState.maxSnowflakes, "Mobile snowflakes should fill mobile heavy snowstorm cap");
  assert.ok(mobState.trailCount <= mobState.maxTrailPoints, "Mobile trail count must stay bounded");
  assert.ok(mobState.sparkleCount <= mobState.maxSparkles, "Mobile sparkle count must stay bounded");
  mobApi.destroy();
}

// 6. EVERY HTML page in the repository includes christmas-skater.js and build-dist allowlists it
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
      /<html\b[^>]*\bdata-theme=["']dark["'][^>]*>/i.test(html),
      `${relFile} must default to data-theme="dark" for snow visibility`,
    );
  }

  assert.ok(
    ALLOWLISTED_ROOT_FILES.includes("christmas-skater.js"),
    "build-dist.mjs ALLOWLISTED_ROOT_FILES must include christmas-skater.js",
  );
}

// 7. theme.js defaults to dark theme and force-migrates existing users' light/saved profiles once
{
  const themeSrc = readFileSync(path.join(ROOT_PATH, "theme.js"), "utf8");
  function runThemeVm(initialStorageEntries = []) {
    const attrs = new Map();
    const rootEl = {
      style: {},
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    };
    const storage = new Map(initialStorageEntries);
    const mockWin = {
      localStorage: {
        getItem: (k) => (storage.has(k) ? storage.get(k) : null),
        setItem: (k, v) => { storage.set(k, String(v)); },
      },
      matchMedia: () => ({ matches: false }),
      addEventListener: () => {},
      dispatchEvent: () => {},
    };
    const mockDoc = {
      readyState: "complete",
      documentElement: rootEl,
      querySelectorAll: () => [],
      addEventListener: () => {},
    };
    const ctx = vm.createContext({
      window: mockWin,
      document: mockDoc,
      localStorage: mockWin.localStorage,
      CustomEvent: class CustomEvent { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
    });
    vm.runInContext(themeSrc, ctx, { filename: "theme.js" });
    return { win: mockWin, attrs, storage };
  }

  // 7a. Fresh visitor (empty storage) defaults to dark and sets migration flag
  const fresh = runThemeVm();
  assert.equal(fresh.win.MedicalQuizTheme.getTheme(), "dark", "theme.js must default to dark theme");
  assert.equal(fresh.attrs.get("data-theme"), "dark", "documentElement data-theme must default to dark");
  assert.equal(fresh.win.MedicalQuizTheme.normalizeTheme("unknown"), "dark", "normalizeTheme must fallback to dark");
  assert.equal(fresh.storage.get("portal_theme"), "dark", "Fresh visitor must persist dark theme");
  assert.equal(fresh.storage.get(fresh.win.MedicalQuizTheme.DARK_DEFAULT_MIGRATION_KEY), "1", "Migration flag must be recorded");

  // 7b. Existing user with saved "light" portal_theme & course memory is force-migrated to "dark"
  const existing = runThemeVm([
    ["portal_theme", "light"],
    ["biochem_quiz_memory_v1", JSON.stringify({ prefs: { theme: "light" }, prefsUpdatedAt: 100 })],
  ]);
  assert.equal(existing.win.MedicalQuizTheme.getTheme(), "dark", "Existing light user must be force-migrated to dark");
  assert.equal(existing.attrs.get("data-theme"), "dark", "Migrated DOM data-theme must be dark");
  assert.equal(existing.storage.get("portal_theme"), "dark", "Migrated portal_theme must be updated to dark");
  const migratedCourse = JSON.parse(existing.storage.get("biochem_quiz_memory_v1"));
  assert.equal(migratedCourse.prefs.theme, "dark", "Course memory prefs.theme must be propagated to dark");
  assert.ok(migratedCourse.prefsUpdatedAt > 100, "Course memory prefsUpdatedAt must be bumped for cloud sync");

  // 7c. Subsequent manual theme switch after migration is preserved across reloads
  existing.win.MedicalQuizTheme.setTheme("paper", { source: "picker" });
  assert.equal(existing.storage.get("portal_theme"), "paper");
  const reloaded = runThemeVm([...existing.storage.entries()]);
  assert.equal(reloaded.win.MedicalQuizTheme.getTheme(), "paper", "Post-migration user theme choice must be preserved on reload");
}

console.log("OK: christmas-skater toggle, persistence, reduced-motion, 5-theme palettes, visibility pause, dark default theme, and all repo HTML pages verified");
