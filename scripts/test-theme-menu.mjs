#!/usr/bin/env node
/**
 * Unit tests for unified Settings modal (theme.js + focus-manager.js + live-announcer.js + app.js):
 * - Trigger button uses Settings semantics ("设置", aria-haspopup="dialog", aria-controls="settingsModal")
 * - #settingsModal uses aria-labelledby="settingsModalTitle" and role="radiogroup" with 13 role="radio" theme options
 * - Keyboard Enter and Space theme selection updates theme, announces politely in #srLivePolite, and keeps modal open for live preview
 * - Escape & close button dismiss #settingsModal and restore focus to trigger
 * - Opening #settingsModal from mobile #topbarOverflowMenu closes the overflow menu without stealing focus
 * - 2D grid arrow navigation across theme cards (2-col, 1-col, fallback)
 * - Quiz settings centralization & auto-next delay slider (0.2s–3.0s) normalization, UI sync, and scheduleAutoNext timing
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

class FakeClassList {
  constructor(el) {
    this._el = el;
    this._set = new Set();
  }
  _syncFromAttr(val) {
    this._set = new Set(String(val || "").split(/\s+/).filter(Boolean));
  }
  _syncToAttr() {
    this._el._attrs.set("class", [...this._set].join(" "));
  }
  add(...names) {
    names.forEach(n => this._set.add(n));
    this._syncToAttr();
  }
  remove(...names) {
    names.forEach(n => this._set.delete(n));
    this._syncToAttr();
  }
  toggle(name, force) {
    const has = this._set.has(name);
    const next = force === undefined ? !has : Boolean(force);
    if (next) this._set.add(name);
    else this._set.delete(name);
    this._syncToAttr();
    return next;
  }
  contains(name) {
    return this._set.has(name);
  }
}

function matchesSingleSelector(el, sel) {
  if (!el || !el.tagName) return false;
  const s = sel.trim();
  if (!s) return false;
  if (s === ".theme-menu:not(.hidden)") {
    return el.classList.contains("theme-menu") && !el.classList.contains("hidden");
  }
  if (s === ".header-overflow-menu.is-open") {
    return el.classList.contains("header-overflow-menu") && el.classList.contains("is-open");
  }
  if (s === ".header-overflow-btn[aria-controls]") {
    return el.classList.contains("header-overflow-btn") && el.hasAttribute("aria-controls");
  }
  if (s === "[data-theme-picker]") {
    return el.hasAttribute("data-theme-picker");
  }
  if (s === "button, a[href]") {
    return el.tagName === "BUTTON" || (el.tagName === "A" && el.hasAttribute("href"));
  }
  if (s.startsWith("#")) return el.id === s.slice(1);
  if (s.startsWith(".")) return el.classList.contains(s.slice(1));
  if (s.startsWith("[") && s.endsWith("]")) {
    const inner = s.slice(1, -1);
    const eqIdx = inner.indexOf("=");
    if (eqIdx === -1) return el.hasAttribute(inner);
    const k = inner.slice(0, eqIdx);
    const v = inner.slice(eqIdx + 1).replace(/^['"]|['"]$/g, "");
    return el.getAttribute(k) === v;
  }
  return el.tagName.toLowerCase() === s.toLowerCase();
}

class FakeElement {
  constructor(tagName, doc) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = doc;
    this.parentNode = null;
    this.children = [];
    this._attrs = new Map();
    this.classList = new FakeClassList(this);
    this.dataset = {};
    this.style = {
      setProperty(k, v) {
        this[k] = String(v);
      },
    };
    this._listeners = new Map();
    this._textContent = "";
    this.disabled = false;
    this.hidden = false;
    this.inert = false;
    this.open = false;
  }
  get isConnected() {
    let cur = this;
    while (cur) {
      if (cur === this.ownerDocument.documentElement || cur === this.ownerDocument.body) return true;
      cur = cur.parentNode;
    }
    return false;
  }
  get parentElement() {
    return this.parentNode instanceof FakeElement ? this.parentNode : null;
  }
  get id() {
    return this._attrs.get("id") || "";
  }
  set id(v) {
    this._attrs.set("id", String(v));
  }
  get className() {
    return this._attrs.get("class") || "";
  }
  set className(v) {
    this._attrs.set("class", String(v));
    this.classList._syncFromAttr(v);
  }
  get textContent() {
    return this._textContent;
  }
  set textContent(v) {
    this._textContent = String(v);
  }
  set innerHTML(v) {
    this._innerHTML = String(v);
  }
  get innerHTML() {
    return this._innerHTML || "";
  }
  setAttribute(k, v) {
    const str = String(v);
    this._attrs.set(k, str);
    if (k === "class") this.classList._syncFromAttr(str);
    if (k.startsWith("data-")) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      this.dataset[camel] = str;
    }
  }
  getAttribute(k) {
    return this._attrs.has(k) ? this._attrs.get(k) : null;
  }
  hasAttribute(k) {
    return this._attrs.has(k);
  }
  removeAttribute(k) {
    this._attrs.delete(k);
  }
  appendChild(child) {
    if (child.parentNode) {
      const idx = child.parentNode.children.indexOf(child);
      if (idx >= 0) child.parentNode.children.splice(idx, 1);
    }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  insertBefore(newNode, refNode) {
    if (newNode.parentNode) {
      const oldIdx = newNode.parentNode.children.indexOf(newNode);
      if (oldIdx >= 0) newNode.parentNode.children.splice(oldIdx, 1);
    }
    newNode.parentNode = this;
    const idx = this.children.indexOf(refNode);
    if (idx === -1) this.children.push(newNode);
    else this.children.splice(idx, 0, newNode);
    return newNode;
  }
  contains(node) {
    let cur = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
  closest(sel) {
    let cur = this;
    while (cur instanceof FakeElement) {
      if (matchesSingleSelector(cur, sel)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = node => {
      for (const child of node.children) {
        if (matchesSingleSelector(child, sel)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
  addEventListener(type, fn, capture = false) {
    const key = `${type}:${capture ? "cap" : "bub"}`;
    if (!this._listeners.has(key)) this._listeners.set(key, []);
    this._listeners.get(key).push(fn);
  }
  removeEventListener(type, fn, capture = false) {
    const key = `${type}:${capture ? "cap" : "bub"}`;
    const list = this._listeners.get(key);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  }
  focus() {
    this.ownerDocument.activeElement = this;
    this.ownerDocument.dispatchEvent(this, "focusin", { bubbles: true });
  }
  getBoundingClientRect() {
    return { left: 100, right: 300, top: 40, bottom: 240, width: 200, height: 200 };
  }
  getClientRects() {
    if (this.classList.contains("hidden")) return [];
    return [this.getBoundingClientRect()];
  }
}

class FakeDocument {
  constructor() {
    this.readyState = "complete";
    this._listeners = new Map();
    this.documentElement = new FakeElement("html", this);
    this.body = new FakeElement("body", this);
    this.documentElement.appendChild(this.body);
    this.activeElement = this.body;
  }
  createElement(tag) {
    return new FakeElement(tag, this);
  }
  getElementById(id) {
    return this.documentElement.querySelector(`#${id}`);
  }
  querySelector(sel) {
    return this.documentElement.querySelector(sel);
  }
  querySelectorAll(sel) {
    return this.documentElement.querySelectorAll(sel);
  }
  addEventListener(type, fn, capture = false) {
    const key = `${type}:${capture ? "cap" : "bub"}`;
    if (!this._listeners.has(key)) this._listeners.set(key, []);
    this._listeners.get(key).push(fn);
  }
  removeEventListener(type, fn, capture = false) {
    const key = `${type}:${capture ? "cap" : "bub"}`;
    const list = this._listeners.get(key);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  }
  dispatchEvent(target, type, init = {}) {
    const event = {
      type,
      target,
      key: init.key || "",
      detail: init.detail ?? 1,
      defaultPrevented: false,
      _stopped: false,
      _stoppedImmediate: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {
        this._stopped = true;
      },
      stopImmediatePropagation() {
        this._stopped = true;
        this._stoppedImmediate = true;
      },
    };

    const chain = [];
    let cur = target;
    while (cur instanceof FakeElement) {
      chain.push(cur);
      cur = cur.parentNode;
    }

    const invoke = (node, phase) => {
      const key = `${type}:${phase}`;
      const list = (node._listeners.get(key) || []).slice();
      for (const fn of list) {
        if (event._stoppedImmediate) break;
        fn(event);
      }
    };

    invoke(this, "cap");
    for (let i = chain.length - 1; i >= 0 && !event._stopped; i--) {
      invoke(chain[i], "cap");
    }

    for (let i = 0; i < chain.length && !event._stopped; i++) {
      invoke(chain[i], "bub");
    }
    if (!event._stopped) {
      invoke(this, "bub");
    }
    return event;
  }
}

function createEnv({ narrowViewport = true, gridTemplateColumns = "210px 210px" } = {}) {
  const doc = new FakeDocument();
  const storage = new Map();
  let currentGridTemplateColumns = gridTemplateColumns;
  const mediaListeners = [];
  const mediaQuery = {
    matches: narrowViewport,
    addEventListener(type, fn) {
      if (type === "change") mediaListeners.push(fn);
    },
  };
  const darkMediaListeners = [];
  const darkMediaQuery = {
    matches: false,
    addEventListener(type, fn) {
      if (type === "change") darkMediaListeners.push(fn);
    },
  };
  const winListeners = new Map();
  const rafQueue = [];

  const win = {
    document: doc,
    innerWidth: narrowViewport ? 390 : 1440,
    HTMLElement: FakeElement,
    Element: FakeElement,
    Node: FakeElement,
    CustomEvent: class CustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = init?.detail;
      }
    },
    localStorage: {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    matchMedia: q => (q === "(prefers-color-scheme: dark)" ? darkMediaQuery : mediaQuery),
    getComputedStyle: el => {
      const style = {
        display: el.classList.contains("hidden") ? "none" : "block",
        visibility: "visible",
        position: "static",
      };
      if (el.classList.contains("settings-theme-grid") && currentGridTemplateColumns !== undefined) {
        style.gridTemplateColumns = currentGridTemplateColumns;
      }
      return style;
    },
    requestAnimationFrame: fn => {
      rafQueue.push(fn);
      return rafQueue.length;
    },
    cancelAnimationFrame: () => {},
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    dispatchEvent() {},
  };
  win.window = win;

  const wrap = doc.createElement("div");
  wrap.className = "header-overflow-wrap";

  const btnOverflow = doc.createElement("button");
  btnOverflow.id = "btnTopbarOverflow";
  btnOverflow.className = "icon-btn header-overflow-btn";
  btnOverflow.setAttribute("aria-controls", "topbarOverflowMenu");
  btnOverflow.setAttribute("aria-expanded", "false");
  wrap.appendChild(btnOverflow);

  const overflowMenu = doc.createElement("div");
  overflowMenu.id = "topbarOverflowMenu";
  overflowMenu.className = "header-overflow-menu";
  overflowMenu.setAttribute("role", "region");
  wrap.appendChild(overflowMenu);

  const btnTheme = doc.createElement("button");
  btnTheme.id = "btnTheme";
  btnTheme.className = "icon-btn";
  btnTheme.setAttribute("data-theme-picker", "icon");
  btnTheme.setAttribute("data-overflow-label", "设置");
  overflowMenu.appendChild(btnTheme);

  const outsideBtn = doc.createElement("button");
  outsideBtn.id = "outsideBtn";
  doc.body.appendChild(wrap);
  doc.body.appendChild(outsideBtn);

  const sandbox = {
    window: win,
    document: doc,
    HTMLElement: FakeElement,
    Element: FakeElement,
    Node: FakeElement,
    CustomEvent: win.CustomEvent,
    localStorage: win.localStorage,
    requestAnimationFrame: win.requestAnimationFrame,
    cancelAnimationFrame: win.cancelAnimationFrame,
    queueMicrotask,
    setTimeout,
    clearTimeout,
    console,
  };
  const ctx = vm.createContext(sandbox);

  for (const file of ["theme.js", "live-announcer.js", "focus-manager.js"]) {
    const code = fs.readFileSync(path.join(ROOT, file), "utf8");
    vm.runInContext(code, ctx, { filename: file });
  }

  win.FocusManager.initHeaderOverflowMenus();

  function flushRaf() {
    while (rafQueue.length) {
      const fn = rafQueue.shift();
      fn();
    }
  }

  function setPrefersDark(matches) {
    darkMediaQuery.matches = Boolean(matches);
    darkMediaListeners.forEach(fn => fn({ matches: darkMediaQuery.matches }));
  }

  function setGridTemplateColumns(val) {
    currentGridTemplateColumns = val;
  }

  return { doc, win, btnOverflow, overflowMenu, btnTheme, outsideBtn, flushRaf, setPrefersDark, setGridTemplateColumns };
}

// 1. Settings trigger & #settingsModal ARIA structure
{
  const { doc, win, btnTheme, setPrefersDark } = createEnv({ narrowViewport: false });
  assert.equal(btnTheme.getAttribute("aria-haspopup"), "dialog");
  assert.equal(btnTheme.getAttribute("aria-controls"), "settingsModal");
  assert.ok(btnTheme.getAttribute("aria-label").startsWith("设置"), "Trigger aria-label should indicate 设置");

  const modal = doc.getElementById("settingsModal");
  assert.ok(modal, "#settingsModal should exist");
  assert.equal(modal.getAttribute("aria-labelledby"), "settingsModalTitle");

  const title = doc.getElementById("settingsModalTitle");
  assert.equal(title.textContent, "设置");

  const customSlot = win.MedicalQuizTheme.getSettingsContainer();
  assert.ok(customSlot && customSlot.id === "settingsCustomSections", "getSettingsContainer should return #settingsCustomSections");

  const radioGroup = modal.querySelector(".settings-theme-grid");
  assert.ok(radioGroup, "Theme grid should exist");
  assert.equal(radioGroup.getAttribute("role"), "radiogroup", "Theme grid should use role='radiogroup'");
  assert.equal(radioGroup.getAttribute("aria-labelledby"), "settingsThemeHeading");

  // Verify ALL study & reading settings are mounted directly by theme.js (available on homepage index.html too)
  assert.ok(doc.getElementById("btnAutoNext"), "#btnAutoNext must exist in Settings modal on all pages including homepage");
  assert.ok(doc.getElementById("autoNextDelayRange"), "#autoNextDelayRange must exist in Settings modal on all pages including homepage");
  assert.ok(doc.getElementById("autoNextDelayValue"), "#autoNextDelayValue must exist in Settings modal");
  assert.ok(doc.getElementById("btnShuffleQuestions"), "#btnShuffleQuestions must exist in Settings modal");
  assert.ok(doc.getElementById("btnShuffleOptions"), "#btnShuffleOptions must exist in Settings modal");
  assert.ok(doc.getElementById("btnKeyboardShortcuts"), "#btnKeyboardShortcuts must exist in Settings modal");
  const fontGroup = doc.getElementById("fontSizeGroup");
  assert.ok(fontGroup && fontGroup.getAttribute("role") === "radiogroup", "#fontSizeGroup radiogroup must exist in Settings modal");
  assert.equal(fontGroup.querySelectorAll("[data-font-size]").length, 3, "Font size selector should have 3 options (md/lg/xl)");

  const radioItems = radioGroup.children.filter(c => c.getAttribute("role") === "radio");
  assert.equal(radioItems.length, 13, "radiogroup should contain 'system' plus 12 manual theme options");
  assert.equal(radioItems[0].dataset.themeId, "system", "First option must be 'system'");
  assert.equal(radioItems[0].getAttribute("aria-checked"), "true", "'system' must be checked by default");
  assert.equal(radioItems[0].getAttribute("tabindex"), "0", "Active radio should have tabindex='0'");
  assert.equal(radioItems[1].getAttribute("tabindex"), "-1", "Inactive radios should have tabindex='-1'");

  const badge = doc.getElementById("settingsThemeCurrent");
  assert.ok(badge.textContent.includes("浅色"), "Current badge should show current light appearance");
  setPrefersDark(true);
  assert.ok(badge.textContent.includes("深色"), "Current badge should live-update to dark when OS switches");
}

// 2. Opening Settings modal, selecting themes via Enter/Space (keeps modal open for live preview), and closing via Escape
{
  const { doc, win, btnTheme, flushRaf } = createEnv({ narrowViewport: false });
  const modal = doc.getElementById("settingsModal");
  const radioGroup = modal.querySelector(".settings-theme-grid");
  const options = radioGroup.children.filter(c => c.getAttribute("role") === "radio");

  doc.dispatchEvent(btnTheme, "click");
  assert.equal(modal.open, true, "Clicking Settings trigger should open #settingsModal");
  assert.equal(btnTheme.getAttribute("aria-expanded"), "true");

  // Select 'light' via Enter
  options[1].focus();
  doc.dispatchEvent(options[1], "keydown", { key: "Enter" });
  flushRaf();
  assert.equal(win.MedicalQuizTheme.getTheme(), "light");
  assert.equal(options[1].getAttribute("aria-checked"), "true");
  assert.equal(options[1].getAttribute("tabindex"), "0");
  assert.equal(options[0].getAttribute("tabindex"), "-1");
  assert.equal(modal.open, true, "Selecting a theme inside Settings modal should keep modal open for live preview");

  const polite = doc.getElementById("srLivePolite");
  assert.equal(polite.textContent, "已切换至默认浅色主题");

  // Select 'paper' via Space
  options[2].focus();
  doc.dispatchEvent(options[2], "keydown", { key: " " });
  flushRaf();
  assert.equal(win.MedicalQuizTheme.getTheme(), "paper");
  assert.equal(polite.textContent, "已切换至护眼暖纸主题");

  // Select 'cyberpunk' and verify isDarkTheme
  options[6].focus();
  doc.dispatchEvent(options[6], "keydown", { key: "Enter" });
  flushRaf();
  assert.equal(win.MedicalQuizTheme.getTheme(), "cyberpunk");
  assert.equal(win.MedicalQuizTheme.isDarkTheme("cyberpunk"), true);
  assert.equal(win.MedicalQuizTheme.isDarkTheme("brutalist"), false);

  // Close with Escape restores focus to trigger
  doc.dispatchEvent(options[6], "keydown", { key: "Escape" });
  assert.equal(modal.open, false, "Escape should close #settingsModal");
  assert.equal(btnTheme.getAttribute("aria-expanded"), "false");
  assert.equal(doc.activeElement, btnTheme, "Closing #settingsModal should restore focus to trigger");
}

// 3. Mobile overflow menu closes when Settings modal opens, without stealing focus
{
  const { doc, btnOverflow, overflowMenu, btnTheme } = createEnv({ narrowViewport: true });
  const modal = doc.getElementById("settingsModal");

  doc.dispatchEvent(btnOverflow, "click");
  assert.ok(overflowMenu.classList.contains("is-open"));

  doc.dispatchEvent(btnTheme, "click");
  assert.equal(modal.open, true, "Clicking Settings inside overflow menu should open #settingsModal");

  await new Promise(resolve => queueMicrotask(resolve));
  assert.ok(!overflowMenu.classList.contains("is-open"), "Overflow menu should close after opening #settingsModal");
  assert.equal(doc.activeElement, doc.getElementById("btnCloseSettingsModal"), "Focus should remain inside #settingsModal");
}

// 4. 2D grid arrow navigation inside Settings theme grid
{
  const { doc, btnTheme, setGridTemplateColumns } = createEnv({
    narrowViewport: false,
    gridTemplateColumns: "210px 210px",
  });
  const modal = doc.getElementById("settingsModal");
  const options = modal.querySelector(".settings-theme-grid").children.filter(c => c.getAttribute("role") === "radio");
  doc.dispatchEvent(btnTheme, "click");

  options[0].focus();
  doc.dispatchEvent(options[0], "keydown", { key: "ArrowDown" });
  assert.equal(doc.activeElement, options[1], "2-col ArrowDown from system (0) -> index 1");
  doc.dispatchEvent(options[1], "keydown", { key: "ArrowDown" });
  assert.equal(doc.activeElement, options[3], "2-col ArrowDown from index 1 -> index 3");
  doc.dispatchEvent(options[3], "keydown", { key: "ArrowRight" });
  assert.equal(doc.activeElement, options[4], "2-col ArrowRight -> index 4");
  doc.dispatchEvent(options[4], "keydown", { key: "ArrowUp" });
  assert.equal(doc.activeElement, options[2], "2-col ArrowUp -> index 2");
  doc.dispatchEvent(options[2], "keydown", { key: "ArrowUp" });
  assert.equal(doc.activeElement, options[0], "2-col ArrowUp from top row -> system (0)");
  doc.dispatchEvent(options[0], "keydown", { key: "End" });
  assert.equal(doc.activeElement, options[12], "End -> last item");
  doc.dispatchEvent(options[12], "keydown", { key: "Home" });
  assert.equal(doc.activeElement, options[0], "Home -> system (0)");

  setGridTemplateColumns("288px");
  options[0].focus();
  doc.dispatchEvent(options[0], "keydown", { key: "ArrowDown" });
  assert.equal(doc.activeElement, options[1]);
  doc.dispatchEvent(options[1], "keydown", { key: "ArrowUp" });
  assert.equal(doc.activeElement, options[0]);
}

// 5. Quiz HTML pages moved settings out of topbar/filterBar/dataModal and labeled triggers as "设置"
{
  const coursePages = [
    "biochem.html",
    "histology/index.html",
    "immunology/index.html",
    "mayuan/index.html",
    "anatomy/index.html",
  ];
  for (const rel of coursePages) {
    const html = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.ok(html.includes('data-overflow-label="设置"'), `${rel}: #btnTheme should use overflow label "设置"`);
    assert.ok(!html.includes('id="btnFontSize"'), `${rel}: #btnFontSize should be moved into Settings modal`);
    assert.ok(!html.includes('id="btnAutoNext"'), `${rel}: #btnAutoNext should be moved into Settings modal`);
    assert.ok(!html.includes('id="btnShuffleQuestions"'), `${rel}: #btnShuffleQuestions should be moved into Settings modal`);
    assert.ok(!html.includes('id="btnShuffleOptions"'), `${rel}: #btnShuffleOptions should be moved into Settings modal`);
    assert.ok(!html.includes('id="btnKeyboardShortcuts"'), `${rel}: #btnKeyboardShortcuts should be moved into Settings modal`);
    assert.ok(!html.includes("?v=theme-picker"), `${rel}: stale ?v=theme-picker cache-busting query should be removed`);
  }

  for (const rel of ["index.html", "admin.html", "histology/subject.html", "histology/microscopy/index.html", "histology/microscopy/electron.html"]) {
    const html = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.ok(html.includes('aria-label="设置"'), `${rel}: Settings trigger should have aria-label="设置"`);
    assert.ok(!html.includes("?v=theme-picker"), `${rel}: stale ?v=theme-picker query should be removed`);
  }
}

// 6. Auto-next delay slider (0.2s–3.0s) normalization, formatting, and UI sync in app.js
{
  const appSrc = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");

  function extractFn(src, name) {
    const sig = `function ${name}(`;
    const start = src.indexOf(sig);
    assert.ok(start >= 0, `Could not find ${sig} in app.js`);
    const braceStart = src.indexOf("{", start);
    let depth = 0;
    let inStr = null;
    let escaped = false;
    for (let i = braceStart; i < src.length; i++) {
      const ch = src[i];
      if (inStr) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === inStr) inStr = null;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === "`") {
        inStr = ch;
        continue;
      }
      if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) return src.slice(start, i + 1);
      }
    }
    throw new Error(`Unterminated ${name}`);
  }

  const fakeDoc = new FakeDocument();
  const btnAutoNext = fakeDoc.createElement("button");
  btnAutoNext.id = "btnAutoNext";
  const delayRow = fakeDoc.createElement("div");
  delayRow.id = "autoNextDelayRow";
  const slider = fakeDoc.createElement("input");
  slider.id = "autoNextDelayRange";
  const valueEl = fakeDoc.createElement("output");
  valueEl.id = "autoNextDelayValue";
  const elMap = { btnAutoNext, autoNextDelayRow: delayRow, autoNextDelayRange: slider, autoNextDelayValue: valueEl };

  const sandbox = {
    AUTO_NEXT_DELAY_MIN_MS: 200,
    AUTO_NEXT_DELAY_MAX_MS: 3000,
    AUTO_NEXT_DELAY_STEP_MS: 100,
    AUTO_NEXT_DELAY_DEFAULT_MS: 1000,
    memory: { prefs: { autoNext: false, autoNextDelayMs: 1000 } },
    $: id => elMap[id] || null,
    syncDesktopToolbarUI: () => {},
  };
  vm.createContext(sandbox);
  vm.runInContext(
    [
      extractFn(appSrc, "normalizeAutoNextDelayMs"),
      extractFn(appSrc, "getAutoNextDelayMs"),
      extractFn(appSrc, "formatAutoNextDelaySec"),
      extractFn(appSrc, "syncAutoNextUI"),
    ].join("\n"),
    sandbox,
  );

  assert.equal(sandbox.normalizeAutoNextDelayMs(undefined), 1000, "Default delay should be 1000ms (1.0s)");
  assert.equal(sandbox.normalizeAutoNextDelayMs(50), 200, "Below-min delay should clamp to 200ms (0.2s)");
  assert.equal(sandbox.normalizeAutoNextDelayMs(5000), 3000, "Above-max delay should clamp to 3000ms (3.0s)");
  assert.equal(sandbox.normalizeAutoNextDelayMs(749), 700, "Delay should round to nearest 100ms step");
  assert.equal(sandbox.normalizeAutoNextDelayMs(750), 800, "Delay should round to nearest 100ms step");
  assert.equal(sandbox.formatAutoNextDelaySec(200), "0.2s");
  assert.equal(sandbox.formatAutoNextDelaySec(1500), "1.5s");
  assert.equal(sandbox.formatAutoNextDelaySec(3000), "3.0s");

  // Sync UI when autoNext is off
  sandbox.syncAutoNextUI();
  assert.equal(btnAutoNext.getAttribute("aria-checked"), "false");
  assert.ok(delayRow.classList.contains("is-muted"), "Delay row should be muted when autoNext is off");
  assert.equal(slider.value, "1.0");
  assert.equal(valueEl.textContent, "1.0s");

  // Sync UI when autoNext is on and set to 0.2s -> 0%, 3.0s -> 100%
  sandbox.memory.prefs.autoNext = true;
  sandbox.memory.prefs.autoNextDelayMs = 200;
  sandbox.syncAutoNextUI();
  assert.equal(btnAutoNext.getAttribute("aria-checked"), "true");
  assert.ok(!delayRow.classList.contains("is-muted"), "Delay row should unmute when autoNext is on");
  assert.equal(slider.value, "0.2");
  assert.equal(slider.getAttribute("aria-valuetext"), "0.2 秒");
  assert.equal(slider.style["--slider-pct"], "0.0%");
  assert.equal(valueEl.textContent, "0.2s");

  sandbox.memory.prefs.autoNextDelayMs = 3000;
  sandbox.syncAutoNextUI();
  assert.equal(slider.value, "3.0");
  assert.equal(slider.style["--slider-pct"], "100.0%");
  assert.equal(valueEl.textContent, "3.0s");

  // Verify app.js uses getAutoNextDelayMs() for both MCQ correct and subjective mastered auto-next
  assert.match(appSrc, /if \(optKey === q\.answer\) \{\s*scheduleAutoNext\(q\.id, getAutoNextDelayMs\(\)\);/);
  assert.match(appSrc, /if \(grade === "mastered" && !inExamReview\) \{\s*scheduleAutoNext\(q\.id, getAutoNextDelayMs\(\)\);/);
}

// 7. Homepage Settings changes persist globally and propagate to ALL 5 courses
{
  const { doc, win, flushRaf } = createEnv({ narrowViewport: false });
  const courseKeys = [
    "biochem_quiz_memory_v1",
    "histology_quiz_memory_v1",
    "immunology_quiz_memory_v1",
    "mayuan_quiz_memory_v1",
    "anatomy_quiz_memory_v1",
  ];

  // Seed existing memories for all 5 courses with old defaults
  for (const key of courseKeys) {
    win.localStorage.setItem(key, JSON.stringify({
      version: 1,
      updatedAt: 1000,
      prefsUpdatedAt: 1000,
      prefs: {
        theme: "dark",
        fontSize: "md",
        autoNext: false,
        autoNextDelayMs: 1000,
        shuffleQuestions: false,
        shuffleOptions: false,
        keyboardShortcuts: true,
      },
      records: {},
    }));
  }

  const events = [];
  win.MedicalQuizTheme.onPrefsChange((prefs, detail) => {
    events.push({ prefs, detail });
  });

  // Toggle Auto-Next ON from Settings modal
  const btnAutoNext = doc.getElementById("btnAutoNext");
  doc.dispatchEvent(btnAutoNext, "click");
  assert.equal(btnAutoNext.getAttribute("aria-checked"), "true");
  assert.ok(!doc.getElementById("autoNextDelayRow").classList.contains("is-muted"));

  // Adjust delay slider to 0.4s (input preview + change commit)
  const slider = doc.getElementById("autoNextDelayRange");
  slider.value = "0.4";
  doc.dispatchEvent(slider, "input");
  assert.equal(doc.getElementById("autoNextDelayValue").textContent, "0.4s");
  doc.dispatchEvent(slider, "change");

  // Toggle shuffle questions, shuffle options, keyboard shortcuts off, and font size to lg
  doc.dispatchEvent(doc.getElementById("btnShuffleQuestions"), "click");
  doc.dispatchEvent(doc.getElementById("btnShuffleOptions"), "click");
  doc.dispatchEvent(doc.getElementById("btnKeyboardShortcuts"), "click");
  const lgBtn = doc.getElementById("fontSizeGroup").querySelectorAll("[data-font-size]")[1];
  doc.dispatchEvent(lgBtn, "click");
  flushRaf();

  // Verify global storage reflects all changes
  const savedGlobal = JSON.parse(win.localStorage.getItem(win.MedicalQuizTheme.PREFS_STORAGE_KEY));
  assert.equal(savedGlobal.autoNext, true);
  assert.equal(savedGlobal.autoNextDelayMs, 400);
  assert.equal(savedGlobal.shuffleQuestions, true);
  assert.equal(savedGlobal.shuffleOptions, true);
  assert.equal(savedGlobal.keyboardShortcuts, false);
  assert.equal(savedGlobal.fontSize, "lg");
  assert.ok(savedGlobal.updatedAt > 1000, "Global prefs updatedAt should advance");
  assert.equal(doc.documentElement.getAttribute("data-font"), "lg");

  // Verify ALL 5 courses received every preference update
  for (const key of courseKeys) {
    const mem = JSON.parse(win.localStorage.getItem(key));
    assert.equal(mem.prefs.autoNext, true, `${key}: autoNext must propagate`);
    assert.equal(mem.prefs.autoNextDelayMs, 400, `${key}: autoNextDelayMs must propagate`);
    assert.equal(mem.prefs.shuffleQuestions, true, `${key}: shuffleQuestions must propagate`);
    assert.equal(mem.prefs.shuffleOptions, true, `${key}: shuffleOptions must propagate`);
    assert.equal(mem.prefs.keyboardShortcuts, false, `${key}: keyboardShortcuts must propagate`);
    assert.equal(mem.prefs.fontSize, "lg", `${key}: fontSize must propagate`);
    assert.ok(mem.prefsUpdatedAt >= savedGlobal.updatedAt, `${key}: prefsUpdatedAt must advance`);
  }

  assert.ok(events.length >= 6, "onPrefsChange listeners should receive preference change notifications");
}

// 8. Regression checks for Settings modal flex-column layout, width specificity, and slider touch height
{
  const sharedCss = fs.readFileSync(path.join(ROOT, "shared.css"), "utf8");
  const stylesCss = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");

  // Flex-column modal primitives in shared.css
  const modalCardMatch = sharedCss.match(/^\.modal-card\s*\{([^}]+)\}/m);
  assert.ok(modalCardMatch, "shared.css must define .modal-card");
  assert.match(modalCardMatch[1], /display:\s*flex\b/, ".modal-card must use display: flex");
  assert.match(modalCardMatch[1], /flex-direction:\s*column\b/, ".modal-card must use flex-direction: column");
  assert.match(modalCardMatch[1], /max-height:\s*inherit\b/, ".modal-card must inherit max-height");

  const modalHeaderMatch = sharedCss.match(/^\.modal-header\s*\{([^}]+)\}/m);
  assert.ok(modalHeaderMatch, "shared.css must define .modal-header");
  assert.match(modalHeaderMatch[1], /flex-shrink:\s*0\b/, ".modal-header must set flex-shrink: 0");

  const modalBodyMatch = sharedCss.match(/^\.modal-body\s*\{([^}]+)\}/m);
  assert.ok(modalBodyMatch, "shared.css must define .modal-body");
  assert.match(modalBodyMatch[1], /flex:\s*1 1 auto\b/, ".modal-body must set flex: 1 1 auto");
  assert.match(modalBodyMatch[1], /min-height:\s*0\b/, ".modal-body must set min-height: 0");
  assert.match(modalBodyMatch[1], /overflow-y:\s*auto\b/, ".modal-body must set overflow-y: auto");
  assert.match(modalBodyMatch[1], /overscroll-behavior:\s*contain\b/, ".modal-body must set overscroll-behavior: contain");

  // styles.css must not impose a conflicting 78vh max-height on .modal-body
  assert.doesNotMatch(
    stylesCss,
    /\.modal-body\s*\{[^}]*max-height:\s*78vh/,
    "styles.css must not cap .modal-body with fixed max-height: 78vh",
  );

  // Higher-specificity dialog.modal-dialog.settings-dialog width rules and uncapped .settings-card
  const settingsDialogMatches = [...sharedCss.matchAll(/dialog\.modal-dialog\.settings-dialog\s*\{([^}]+)\}/g)];
  assert.ok(
    settingsDialogMatches.length >= 2,
    "shared.css must define dialog.modal-dialog.settings-dialog for both default and <=520px viewports",
  );
  assert.match(settingsDialogMatches[0][1], /width:\s*min\(560px,/, "default settings dialog width must target 560px");
  assert.match(settingsDialogMatches[0][1], /max-width:/, "default settings dialog must override max-width");
  assert.match(settingsDialogMatches[1][1], /width:\s*calc\(100vw\s*-/, "narrow settings dialog must override width");
  assert.match(settingsDialogMatches[1][1], /max-width:\s*calc\(100vw\s*-/, "narrow settings dialog must override max-width");

  const settingsCardMatch = sharedCss.match(/^\.settings-card\s*\{([^}]+)\}/m);
  assert.ok(settingsCardMatch, "shared.css must define .settings-card");
  assert.match(settingsCardMatch[1], /max-width:\s*none\b/, ".settings-card must clear .modal-card's 472px max-width");

  // Slider hit-target height & centered thumb rules
  const rangeMatch = sharedCss.match(/^\.settings-range\s*\{([^}]+)\}/m);
  assert.ok(rangeMatch, "shared.css must define .settings-range");
  assert.match(rangeMatch[1], /height:\s*32px\b/, ".settings-range desktop hit height must be 32px");
  assert.match(rangeMatch[1], /background:\s*transparent\b/, ".settings-range input background must be transparent");

  const webkitTrackMatch = sharedCss.match(/\.settings-range::-webkit-slider-runnable-track\s*\{([^}]+)\}/);
  assert.ok(webkitTrackMatch, "shared.css must style .settings-range::-webkit-slider-runnable-track");
  assert.match(webkitTrackMatch[1], /height:\s*6px\b/, "desktop WebKit track height must remain 6px");
  assert.match(webkitTrackMatch[1], /linear-gradient\(/, "desktop WebKit track must carry the fill gradient");

  const mozTrackMatch = sharedCss.match(/\.settings-range::-moz-range-track\s*\{([^}]+)\}/);
  assert.ok(mozTrackMatch, "shared.css must style .settings-range::-moz-range-track");
  assert.match(mozTrackMatch[1], /height:\s*6px\b/, "desktop Firefox track height must remain 6px");
  assert.match(mozTrackMatch[1], /linear-gradient\(/, "desktop Firefox track must carry the fill gradient");

  const webkitThumbMatch = sharedCss.match(/\.settings-range::-webkit-slider-thumb\s*\{([^}]+)\}/);
  assert.ok(webkitThumbMatch, "shared.css must style .settings-range::-webkit-slider-thumb");
  assert.match(webkitThumbMatch[1], /margin-top:\s*-6px\b/, "desktop WebKit thumb must center on 6px track via -6px margin-top");

  const coarseBlockMatch = sharedCss.match(/@media\s*\(pointer:\s*coarse\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(coarseBlockMatch, "shared.css must define @media (pointer: coarse) block");
  assert.match(coarseBlockMatch[1], /\.settings-range\s*\{[^}]*height:\s*44px\b/, "coarse-pointer .settings-range hit height must be 44px");
  assert.match(coarseBlockMatch[1], /\.settings-range::-webkit-slider-runnable-track\s*\{[^}]*height:\s*8px\b/, "coarse-pointer WebKit track height must be 8px");
  assert.match(coarseBlockMatch[1], /\.settings-range::-moz-range-track\s*\{[^}]*height:\s*8px\b/, "coarse-pointer Firefox track height must be 8px");
  assert.match(coarseBlockMatch[1], /\.settings-range::-webkit-slider-thumb\s*\{[^}]*margin-top:\s*-8px\b/, "coarse-pointer WebKit thumb must center on 8px track via -8px margin-top");
}

console.log("OK: unified Settings modal, global all-course prefs propagation, theme radiogroup & 2D keyboard nav, overflow menu coordination, quiz settings centralization, 0.2s–3.0s auto-next delay slider, and modal layout/width/slider CSS verified");
