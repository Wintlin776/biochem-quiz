import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");
const liveAnnouncerSrc = fs.readFileSync(path.join(ROOT, "live-announcer.js"), "utf8");
const focusManagerSrc = fs.readFileSync(path.join(ROOT, "focus-manager.js"), "utf8");
const newyearSrc = fs.readFileSync(path.join(ROOT, "newyear-effect.js"), "utf8");

class MockClassList {
  constructor(el) {
    this._el = el;
    this._set = new Set();
  }
  _syncFromString(str) {
    this._set = new Set(String(str || "").split(/\s+/).filter(Boolean));
  }
  add(...names) {
    names.forEach(n => this._set.add(n));
  }
  remove(...names) {
    names.forEach(n => this._set.delete(n));
  }
  toggle(name, force) {
    if (force === undefined) {
      if (this._set.has(name)) {
        this._set.delete(name);
        return false;
      }
      this._set.add(name);
      return true;
    }
    if (force) this._set.add(name);
    else this._set.delete(name);
    return Boolean(force);
  }
  contains(name) {
    return this._set.has(name);
  }
  toString() {
    return Array.from(this._set).join(" ");
  }
}

function parseSimpleHtml(html, doc) {
  const root = new MockElement("DIV", doc);
  const stack = [root];
  const tokenRe = /<(\/)?([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
  let match;
  while ((match = tokenRe.exec(html)) !== null) {
    const [, isClose, tag, rawAttrs, text] = match;
    const parent = stack[stack.length - 1];
    if (text !== undefined) {
      if (text) parent._textParts.push(text);
      continue;
    }
    if (isClose) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const el = new MockElement(tag, doc);
    const attrRe = /([a-zA-Z0-9_:-]+)(?:=(?:"([^"]*)"|'([^']*)'))?/g;
    let attrMatch;
    while ((attrMatch = attrRe.exec(rawAttrs || "")) !== null) {
      const name = attrMatch[1];
      if (name === "/") continue;
      const val = attrMatch[2] !== undefined ? attrMatch[2] : (attrMatch[3] !== undefined ? attrMatch[3] : "");
      if (name === "id") el.id = val;
      else if (name === "class") el.className = val;
      else if (name === "type") el.type = val;
      el.setAttribute(name, val);
    }
    parent.appendChild(el);
    const selfClosing = /\/\s*$/.test(rawAttrs || "") || ["br", "hr", "img", "input", "line", "rect", "ellipse", "path", "circle"].includes(tag.toLowerCase());
    if (!selfClosing) {
      stack.push(el);
    }
  }
  return root.children;
}

class MockElement {
  constructor(tagName, doc) {
    this.tagName = String(tagName).toUpperCase();
    this._doc = doc;
    this.id = "";
    this.type = "";
    this.classList = new MockClassList(this);
    this.attributes = new Map();
    this.children = [];
    this.parentElement = null;
    this.inert = false;
    this.hidden = false;
    this.disabled = false;
    this.title = "";
    this.style = { display: "", left: "", top: "", right: "", bottom: "" };
    this._listeners = new Map();
    this._textParts = [];
    this.offsetWidth = 44;
    this.offsetHeight = 148;
    this._rect = { left: 0, top: 0, width: 44, height: 148 };
  }
  get className() {
    return this.classList.toString();
  }
  set className(val) {
    this.classList._syncFromString(val);
    this.attributes.set("class", String(val || ""));
  }
  get textContent() {
    if (this.children.length === 0) return this._textParts.join("");
    return this._textParts.join("") + this.children.map(c => c.textContent).join("");
  }
  set textContent(val) {
    this.children = [];
    this._textParts = [String(val == null ? "" : val)];
  }
  set innerHTML(html) {
    this.children = [];
    this._textParts = [];
    const parsed = parseSimpleHtml(String(html || ""), this._doc);
    parsed.forEach(child => this.appendChild(child));
  }
  get innerHTML() {
    return this.textContent;
  }
  get tabIndex() {
    if (this.attributes.has("tabindex")) {
      const n = Number.parseInt(this.attributes.get("tabindex"), 10);
      return Number.isNaN(n) ? -1 : n;
    }
    return ["BUTTON", "A", "INPUT", "SELECT", "TEXTAREA", "SUMMARY"].includes(this.tagName) ? 0 : -1;
  }
  get isConnected() {
    let cur = this;
    while (cur) {
      if (cur === this._doc?.body || cur === this._doc?.head || cur === this._doc?.documentElement) return true;
      cur = cur.parentElement;
    }
    return false;
  }
  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  setAttribute(name, value) {
    const str = String(value);
    this.attributes.set(name, str);
    if (name === "id") this.id = str;
    if (name === "class") this.classList._syncFromString(str);
  }
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  hasAttribute(name) {
    return this.attributes.has(name);
  }
  removeAttribute(name) {
    this.attributes.delete(name);
  }
  addEventListener(type, fn, capture) {
    const key = `${type}:${Boolean(capture)}`;
    if (!this._listeners.has(key)) this._listeners.set(key, []);
    this._listeners.get(key).push(fn);
  }
  removeEventListener(type, fn, capture) {
    const key = `${type}:${Boolean(capture)}`;
    const list = this._listeners.get(key);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  }
  dispatchEvent(event) {
    const evt = {
      defaultPrevented: false,
      propagationStopped: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.propagationStopped = true; },
      target: this,
      ...event,
    };
    const pathNodes = [];
    let cur = this;
    while (cur) {
      pathNodes.push(cur);
      cur = cur.parentElement;
    }
    for (let i = pathNodes.length - 1; i >= 0; i -= 1) {
      const fns = pathNodes[i]._listeners.get(`${evt.type}:true`) || [];
      for (const fn of [...fns]) fn(evt);
      if (evt.propagationStopped) return !evt.defaultPrevented;
    }
    for (let i = 0; i < pathNodes.length; i += 1) {
      const fns = pathNodes[i]._listeners.get(`${evt.type}:false`) || [];
      for (const fn of [...fns]) fn(evt);
      if (evt.propagationStopped) return !evt.defaultPrevented;
    }
    return !evt.defaultPrevented;
  }
  click() {
    this.dispatchEvent({ type: "click" });
  }
  contains(other) {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }
  matches(selector) {
    const parts = selector.split(",").map(s => s.trim()).filter(Boolean);
    return parts.some(part => {
      if (part === "button") return this.tagName === "BUTTON";
      if (part.startsWith(".")) return this.classList.contains(part.slice(1));
      if (part.startsWith("#")) return this.id === part.slice(1);
      const attrMatch = part.match(/^\[([a-zA-Z0-9_-]+)(?:=["']?([^"'\]]+)["']?)?\]$/);
      if (attrMatch) {
        const [, attr, val] = attrMatch;
        if (val === undefined) return this.hasAttribute(attr);
        return this.getAttribute(attr) === val;
      }
      if (part === "[inert]") return Boolean(this.inert);
      return false;
    });
  }
  closest(selector) {
    let cur = this;
    while (cur) {
      if (selector === "[inert]" && cur.inert) return cur;
      if (selector === "details:not([open])") return null;
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const isFocusableQuery = selector && selector.includes("button:not([disabled])");
    const walk = node => {
      for (const child of node.children) {
        if (isFocusableQuery) {
          if (
            (child.tagName === "BUTTON" && !child.disabled) ||
            (child.tagName === "INPUT" && !child.disabled) ||
            (child.hasAttribute("tabindex") && child.getAttribute("tabindex") !== "-1")
          ) {
            out.push(child);
          }
        } else if (child.matches(selector)) {
          out.push(child);
        }
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
  getClientRects() {
    if (this.hidden || this.style.display === "none") return [];
    let cur = this.parentElement;
    while (cur) {
      if (cur.hidden || cur.style.display === "none") return [];
      cur = cur.parentElement;
    }
    return [{ width: 100, height: 44 }];
  }
  getBoundingClientRect() {
    return this._rect;
  }
  focus() {
    if (this._doc && !this.hidden && !this.inert && !this.closest("[inert]")) {
      this._doc.activeElement = this;
    }
  }
  getContext() {
    return this._doc._canvasCtx;
  }
}

function createHarness({
  nowMs = Date.parse("2026-12-30T12:00:00+08:00"),
  accessLocked = false,
  reducedMotion = false,
  footerTop = 760,
  preExistingInert = false,
  initialTrigger = false,
  useAddListenerFallback = false,
} = {}) {
  const docListeners = new Map();
  const winListeners = new Map();
  const recordedDocCaptureAdds = [];
  const localStore = new Map();
  const sessionStore = new Map();
  const rafQueue = new Map();
  let nextRafId = 1;
  let canceledRafIds = [];
  let audioInstances = [];
  let canvasClearCalls = 0;

  const canvasCtx = {
    globalAlpha: 1,
    strokeStyle: "",
    fillStyle: "",
    lineWidth: 1,
    setTransform() {},
    clearRect() { canvasClearCalls += 1; },
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    arc() {},
    fill() {},
    fillRect() {},
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    scale() {},
    bezierCurveTo() {},
    createRadialGradient() {
      return { addColorStop() {} };
    },
  };

  const doc = {
    readyState: "complete",
    hidden: false,
    activeElement: null,
    _canvasCtx: canvasCtx,
    head: null,
    body: null,
    documentElement: null,
    createElement(tag) {
      return new MockElement(tag, doc);
    },
    getElementById(id) {
      const search = node => {
        if (!node) return null;
        if (node.id === id) return node;
        for (const c of node.children) {
          const found = search(c);
          if (found) return found;
        }
        return null;
      };
      return search(doc.body) || search(doc.head);
    },
    querySelectorAll(sel) {
      return doc.body ? doc.body.querySelectorAll(sel) : [];
    },
    querySelector(sel) {
      return doc.body ? doc.body.querySelector(sel) : null;
    },
    addEventListener(type, fn, capture) {
      const key = `${type}:${Boolean(capture)}`;
      if (capture) recordedDocCaptureAdds.push({ type, fn });
      if (!docListeners.has(key)) docListeners.set(key, []);
      docListeners.get(key).push(fn);
    },
    removeEventListener(type, fn, capture) {
      const key = `${type}:${Boolean(capture)}`;
      const list = docListeners.get(key);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchKeydown(key, extra = {}) {
      const evt = {
        type: "keydown",
        key,
        shiftKey: Boolean(extra.shiftKey),
        defaultPrevented: false,
        propagationStopped: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() { this.propagationStopped = true; },
        target: doc.activeElement || doc.body,
      };
      for (const capture of [true, false]) {
        const list = docListeners.get(`keydown:${capture}`) || [];
        for (const fn of [...list]) fn(evt);
      }
      return evt;
    },
  };

  doc.documentElement = new MockElement("HTML", doc);
  doc.head = new MockElement("HEAD", doc);
  doc.body = new MockElement("BODY", doc);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);
  if (accessLocked) {
    doc.documentElement.setAttribute("data-access-locked", "true");
  }

  const header = new MockElement("HEADER", doc);
  const triggerBtn = new MockElement("BUTTON", doc);
  triggerBtn.id = "pageTriggerBtn";
  header.appendChild(triggerBtn);
  doc.body.appendChild(header);

  const main = new MockElement("MAIN", doc);
  main.id = "main-content";
  main.setAttribute("tabindex", "-1");
  const quizBtn = new MockElement("BUTTON", doc);
  quizBtn.id = "quizBtn";
  main.appendChild(quizBtn);
  doc.body.appendChild(main);

  const preInertDrawer = new MockElement("ASIDE", doc);
  preInertDrawer.id = "preInertDrawer";
  preInertDrawer.inert = preExistingInert;
  doc.body.appendChild(preInertDrawer);

  const navFooter = new MockElement("FOOTER", doc);
  navFooter.id = "navFooter";
  navFooter.offsetHeight = 60;
  navFooter._rect = { left: 0, top: footerTop, width: 1280, height: 60 };
  doc.body.appendChild(navFooter);

  doc.activeElement = initialTrigger ? triggerBtn : doc.body;

  const mqlListeners = [];
  const mql = {
    matches: reducedMotion,
    media: "(prefers-reduced-motion: reduce)",
  };
  if (useAddListenerFallback) {
    mql.addListener = fn => mqlListeners.push(fn);
  } else {
    mql.addEventListener = (type, fn) => {
      if (type === "change") mqlListeners.push(fn);
    };
  }

  class MockAudio {
    constructor() {
      this.src = "";
      this.loop = false;
      this.preload = "";
      this.volume = 1;
      this.paused = true;
      this.ended = false;
      this.playCalls = 0;
      this.pauseCalls = 0;
      this._listeners = new Map();
      audioInstances.push(this);
    }
    setAttribute() {}
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    play() {
      this.playCalls += 1;
      this.paused = false;
      const playingFns = this._listeners.get("playing") || [];
      playingFns.forEach(fn => fn());
      return Promise.resolve();
    }
    pause() {
      this.pauseCalls += 1;
      this.paused = true;
      const pauseFns = this._listeners.get("pause") || [];
      pauseFns.forEach(fn => fn());
    }
  }

  const RealDate = Date;
  class MockDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(nowMs);
      else super(...args);
    }
    static now() {
      return nowMs;
    }
  }

  const context = {
    document: doc,
    HTMLElement: MockElement,
    Node: MockElement,
    Element: MockElement,
    Audio: MockAudio,
    Date: MockDate,
    URL,
    console,
    setTimeout: fn => { fn(); return 1; },
    clearTimeout() {},
    requestAnimationFrame(fn) {
      const id = nextRafId++;
      rafQueue.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) {
      canceledRafIds.push(id);
      rafQueue.delete(id);
    },
    getComputedStyle(el) {
      return {
        display: el.hidden || el.style.display === "none" ? "none" : "block",
        visibility: "visible",
      };
    },
    innerWidth: 1280,
    innerHeight: 800,
    devicePixelRatio: 1,
    localStorage: {
      getItem: k => (localStore.has(k) ? localStore.get(k) : null),
      setItem: (k, v) => localStore.set(k, String(v)),
      removeItem: k => localStore.delete(k),
    },
    sessionStorage: {
      getItem: k => (sessionStore.has(k) ? sessionStore.get(k) : null),
      setItem: (k, v) => sessionStore.set(k, String(v)),
      removeItem: k => sessionStore.delete(k),
    },
    matchMedia() {
      return mql;
    },
    addEventListener(type, fn, opts) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push({ fn, once: Boolean(opts && opts.once) });
    },
    dispatchWindowEvent(type, event = {}) {
      const list = winListeners.get(type) || [];
      const remaining = [];
      for (const item of [...list]) {
        item.fn(event);
        if (!item.once) remaining.push(item);
      }
      winListeners.set(type, remaining);
    },
    setReducedMotion(next) {
      mql.matches = Boolean(next);
      mqlListeners.forEach(fn => fn({ matches: Boolean(next) }));
    },
    flushRaf(timestamp = 16) {
      const entries = Array.from(rafQueue.entries());
      rafQueue.clear();
      entries.forEach(([, fn]) => fn(timestamp));
    },
  };
  context.window = context;

  vm.createContext(context);
  vm.runInContext(liveAnnouncerSrc, context);
  vm.runInContext(focusManagerSrc, context);

  // Track only listeners added by newyear-effect.js (after FocusManager)
  const docCapturesBeforeNewyear = recordedDocCaptureAdds.length;
  vm.runInContext(newyearSrc, context);

  const newyearDocCaptureAdds = recordedDocCaptureAdds.slice(docCapturesBeforeNewyear);

  return {
    context,
    doc,
    header,
    main,
    triggerBtn,
    quizBtn,
    preInertDrawer,
    navFooter,
    localStore,
    sessionStore,
    rafQueue,
    canceledRafIds,
    audioInstances,
    newyearDocCaptureAdds,
    getCanvasClearCalls: () => canvasClearCalls,
  };
}

// 1. Modal dialog semantics, focus trap, inert background, pre-existing inert preservation, and Escape close
{
  const h = createHarness({ preExistingInert: true, initialTrigger: true });
  const root = h.doc.getElementById("newYearEffectRoot");
  assert.ok(root, "overlay root should mount before sunset date");

  const greeting = root.querySelector(".ny-greeting");
  const startBtn = greeting.querySelector("[data-ny-start]");
  const musicCardBtn = greeting.querySelector("[data-ny-music-card]");
  const closeBtn = greeting.querySelector("[data-ny-close]");

  assert.equal(greeting.getAttribute("role"), "dialog", "greeting must have role=dialog");
  assert.equal(greeting.getAttribute("aria-modal"), "true", "greeting must have aria-modal=true");
  assert.equal(greeting.getAttribute("aria-labelledby"), "nyTitle", "greeting must reference nyTitle");
  assert.equal(h.doc.activeElement, startBtn, "initial focus must move to primary [data-ny-start] button");
  assert.equal(h.main.inert, true, "background main landmark must be inert while modal is open");
  assert.equal(h.header.inert, true, "background header must be inert while modal is open");
  assert.equal(h.preInertDrawer.inert, true, "pre-existing inert drawer remains inert");

  // Shift+Tab from first button wraps to last button
  const shiftTabEvt = h.doc.dispatchKeydown("Tab", { shiftKey: true });
  assert.equal(shiftTabEvt.defaultPrevented, true, "Shift+Tab at first focusable must be trapped");
  assert.equal(h.doc.activeElement, closeBtn, "Shift+Tab must wrap to [data-ny-close]");

  // Tab from last button wraps to first button
  const tabEvt = h.doc.dispatchKeydown("Tab");
  assert.equal(tabEvt.defaultPrevented, true, "Tab at last focusable must be trapped");
  assert.equal(h.doc.activeElement, startBtn, "Tab must wrap to [data-ny-start]");

  // Verify [data-ny-music-card] aria-pressed and aria-hidden icon
  assert.equal(musicCardBtn.getAttribute("aria-pressed"), "false");
  const cardIcon = musicCardBtn.querySelector("[data-ny-music-card-icon]");
  assert.equal(cardIcon.getAttribute("aria-hidden"), "true");

  // Escape closes dialog, restores background interactivity, preserves pre-existing inert drawer, restores focus
  h.doc.dispatchKeydown("Escape");
  assert.equal(greeting.hidden, true, "Escape must hide greeting dialog");
  assert.equal(h.main.inert, false, "closing modal must remove inert from main");
  assert.equal(h.header.inert, false, "closing modal must remove inert from header");
  assert.equal(h.preInertDrawer.inert, true, "closing modal must preserve pre-existing inert drawer");
  assert.equal(h.doc.activeElement, h.triggerBtn, "closing modal must restore focus to saved trigger");
}

// 2. [data-ny-close] restores focus to a visible control (never document.body) and removes inert
{
  const h = createHarness({ initialTrigger: false });
  const root = h.doc.getElementById("newYearEffectRoot");
  const greeting = root.querySelector(".ny-greeting");
  const closeBtn = greeting.querySelector("[data-ny-close]");
  const toggleBtn = root.querySelector("[data-ny-toggle]");

  assert.equal(h.main.inert, true);
  closeBtn.click();

  assert.equal(greeting.hidden, true, "[data-ny-close] must hide greeting");
  assert.equal(h.main.inert, false, "[data-ny-close] must remove inert from main");
  assert.notEqual(h.doc.activeElement, h.doc.body, "[data-ny-close] must never drop focus to document.body");
  assert.equal(h.doc.activeElement, toggleBtn, "[data-ny-close] should focus visible toggle button when no prior trigger existed");
  assert.equal(toggleBtn.getAttribute("aria-pressed"), "false");
}

// 3. Opt-in audio & zero capture-phase pointerdown/keydown hijacking from newyear-effect.js
{
  const h = createHarness();
  const root = h.doc.getElementById("newYearEffectRoot");
  const startBtn = root.querySelector("[data-ny-start]");
  const musicCardBtn = root.querySelector("[data-ny-music-card]");
  const musicBtn = root.querySelector("[data-ny-music]");
  const toggleBtn = root.querySelector("[data-ny-toggle]");

  assert.equal(h.context.__biochemNewYear2027.musicWanted(), false, "musicWanted must default to false");
  assert.equal(h.audioInstances.length, 0, "Audio must not be instantiated or played on load");

  // Capture-phase listeners added during newyear-effect.js init should NOT include pointerdown
  const pointerCaptures = h.newyearDocCaptureAdds.filter(x => x.type === "pointerdown");
  assert.equal(pointerCaptures.length, 0, "newyear-effect.js must not attach capture-phase pointerdown listener");

  // Verify no interactive <button> sits inside any role="status" element
  const statusEls = h.doc.body.querySelectorAll('[role="status"]');
  for (const el of statusEls) {
    assert.equal(el.querySelectorAll("button").length, 0, "role=status must never wrap interactive buttons");
  }

  // Clicking [data-ny-start] must NOT start music
  startBtn.click();
  assert.equal(h.audioInstances.length, 0, "clicking [data-ny-start] must not auto-start music");
  assert.equal(musicBtn.getAttribute("aria-pressed"), "false");
  assert.equal(toggleBtn.getAttribute("aria-pressed"), "true");

  // Decorative icons inside floating buttons must have aria-hidden="true"
  assert.equal(musicBtn.querySelector("[data-ny-icon]").getAttribute("aria-hidden"), "true");
  assert.equal(toggleBtn.querySelector("[data-ny-icon]").getAttribute("aria-hidden"), "true");

  // Explicit click on music button starts audio and syncs aria-pressed on both buttons
  musicBtn.click();
  assert.equal(h.audioInstances.length, 1);
  assert.equal(h.audioInstances[0].playCalls, 1);
  assert.equal(musicBtn.getAttribute("aria-pressed"), "true");
  assert.equal(musicCardBtn.getAttribute("aria-pressed"), "true");

  // Second click pauses audio
  musicBtn.click();
  assert.equal(h.audioInstances[0].pauseCalls, 1);
  assert.equal(musicBtn.getAttribute("aria-pressed"), "false");
  assert.equal(musicCardBtn.getAttribute("aria-pressed"), "false");
}

// 4. Dock preset cycling through all 4 corners, #navFooter clamping, POS_KEY persistence, and LiveAnnouncer
{
  const h = createHarness({ footerTop: 700 });
  const root = h.doc.getElementById("newYearEffectRoot");
  const startBtn = root.querySelector("[data-ny-start]");
  const controls = root.querySelector(".ny-controls");
  const dockBtn = root.querySelector("[data-ny-dock]");
  const livePolite = h.doc.getElementById("srLivePolite");

  startBtn.click();
  h.context.flushRaf();

  const expectedOrder = [
    { id: "bottom-left", label: "左下角", leftSide: true, topSide: false },
    { id: "top-right", label: "右上角", leftSide: false, topSide: true },
    { id: "top-left", label: "左上角", leftSide: true, topSide: true },
    { id: "bottom-right", label: "右下角", leftSide: false, topSide: false },
  ];

  for (const step of expectedOrder) {
    dockBtn.click();
    h.context.flushRaf();
    assert.equal(controls.getAttribute("data-ny-dock-preset"), step.id);
    const saved = JSON.parse(h.localStore.get(h.context.__biochemNewYear2027.POS_KEY));
    assert.equal(saved.preset, step.id, `POS_KEY should persist preset ${step.id}`);
    // Clamped above #navFooter (footerTop=700, controls height=148, pad=8 -> maxY = 544)
    assert.ok(saved.y <= 700 - 148 - 8, `y=${saved.y} must be clamped above #navFooter`);
    if (step.leftSide) assert.ok(saved.x < 100, `${step.id} should be near left edge`);
    else assert.ok(saved.x > 1000, `${step.id} should be near right edge`);
    if (step.topSide) assert.ok(saved.y < 100, `${step.id} should be near top edge`);
    else assert.ok(saved.y > 400, `${step.id} should be near bottom edge`);
    assert.ok(livePolite.textContent.includes(step.label), `LiveAnnouncer should announce ${step.label}`);
  }
}

// 5. Dynamic prefers-reduced-motion change listener (both addEventListener and addListener fallback)
for (const useFallback of [false, true]) {
  const h = createHarness({ reducedMotion: false, useAddListenerFallback: useFallback });
  const root = h.doc.getElementById("newYearEffectRoot");
  const canvas = root.querySelector(".ny-canvas");
  const glow = root.querySelector(".ny-glow");
  assert.ok(h.rafQueue.size > 0, "animation should schedule rAF when reduced motion is off");

  h.context.setReducedMotion(true);
  assert.ok(h.canceledRafIds.length > 0, "enabling reduced motion must cancel active rAF");
  assert.equal(canvas.style.display, "none", "canvas must be hidden under reduced motion");
  assert.equal(glow.style.display, "none", "glow layer must be hidden under reduced motion");
  assert.ok(root.classList.contains("ny-reduced-motion"), "root must carry ny-reduced-motion class");
  assert.ok(h.getCanvasClearCalls() > 0, "canvas must be cleared when reduced motion turns on");
}

// 6. Access-gate guard: defers initialization while data-access-locked="true"
{
  const h = createHarness({ accessLocked: true });
  assert.equal(h.doc.getElementById("newYearEffectRoot"), null, "must not mount while data-access-locked=true");
  h.doc.documentElement.removeAttribute("data-access-locked");
  h.context.dispatchWindowEvent("mq-access-unlocked");
  const root = h.doc.getElementById("newYearEffectRoot");
  assert.ok(root, "must mount after mq-access-unlocked fires");
  const greeting = root.querySelector(".ny-greeting");
  assert.equal(greeting.getAttribute("aria-modal"), "true");
}

// 7. Seasonal sunset: skips overlay completely after HOLIDAY_SUNSET_ISO
{
  const h = createHarness({ nowMs: Date.parse("2027-01-02T00:00:00+08:00") });
  assert.equal(h.context.__biochemNewYear2027.SUNSET_AT, "2027-01-02T00:00:00+08:00");
  assert.equal(h.context.__biochemNewYear2027.isExpired(), true);
  assert.equal(h.context.__biochemNewYear2027.isEnabled(), false);
  assert.equal(h.doc.getElementById("newYearEffectRoot"), null, "expired overlay must not mount DOM");
}

// 8. Static source checks: fireworks throttling & WCAG 2.3.1 guardrails
{
  assert.ok(!newyearSrc.includes("armGestureStart"), "armGestureStart must be removed");
  assert.ok(!newyearSrc.includes("lastFinale"), "multi-rocket lastFinale salvo must be removed");
  assert.ok(!newyearSrc.includes("Math.random() < 0.35 ? 0.35 : 1"), "random per-frame spark flicker must be removed");
  assert.ok(newyearSrc.includes("Math.min(0.18"), "radial flash alpha must be capped at 0.18");
  assert.ok(newyearSrc.includes("greetingOpen ? 1200 : 1800"), "rocket launch interval must be >= 1200ms");
}

// 9. Verify all 10 user HTML pages load live-announcer.js and focus-manager.js before newyear-effect.js
{
  const pages = [
    "index.html",
    "biochem.html",
    "anatomy/index.html",
    "histology/index.html",
    "histology/subject.html",
    "histology/microscopy/index.html",
    "histology/microscopy/electron.html",
    "immunology/index.html",
    "mayuan/index.html",
    "vocab/index.html",
  ];
  for (const rel of pages) {
    const html = fs.readFileSync(path.join(ROOT, rel), "utf8");
    const liveIdx = html.indexOf("live-announcer.js");
    const focusIdx = html.indexOf("focus-manager.js");
    const nyIdx = html.indexOf("newyear-effect.js");
    assert.ok(liveIdx >= 0, `${rel} must load live-announcer.js`);
    assert.ok(focusIdx >= 0, `${rel} must load focus-manager.js`);
    assert.ok(nyIdx >= 0, `${rel} must load newyear-effect.js`);
    assert.ok(liveIdx < nyIdx, `${rel} must load live-announcer.js before newyear-effect.js`);
    assert.ok(focusIdx < nyIdx, `${rel} must load focus-manager.js before newyear-effect.js`);
  }
}

console.log(
  "OK: New Year modal focus trap, inert preservation, opt-in audio, 4-corner dock presets, LiveAnnouncer, dynamic reduced motion, WCAG 2.3.1 fireworks throttling, seasonal sunset, and 10-page script order verified"
);
