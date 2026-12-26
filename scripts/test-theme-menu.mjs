#!/usr/bin/env node
/**
 * Unit tests for theme.js + focus-manager.js + live-announcer.js:
 * - ARIA role="menu" only owns role="menuitemradio" direct children
 * - role="menu" is labeled via aria-labelledby pointing to div.theme-menu-head
 * - Keyboard Enter and Space selection shares the same announcement & focus path as pointer clicks
 * - Nested Escape inside #topbarOverflowMenu closes #btnThemeMenu first, then #topbarOverflowMenu
 * - Closing #topbarOverflowMenu via outside click, focus loss, or resize (> 480px) closes #btnThemeMenu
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
    this.style = {};
    this._listeners = new Map();
    this._textContent = "";
    this.disabled = false;
    this.hidden = false;
    this.inert = false;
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

    // Capture phase: document -> ancestors -> target
    invoke(this, "cap");
    for (let i = chain.length - 1; i >= 0 && !event._stopped; i--) {
      invoke(chain[i], "cap");
    }

    // Bubble phase: target -> ancestors -> document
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
      if (el.classList.contains("theme-menu-list") && currentGridTemplateColumns !== undefined) {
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

  // Build mobile overflow header structure matching biochem.html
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
  btnTheme.setAttribute("data-overflow-label", "外观主题");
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

  function setNarrow(matches) {
    mediaQuery.matches = matches;
    win.innerWidth = matches ? 390 : 1280;
    mediaListeners.forEach(fn => fn({ matches }));
    (winListeners.get("resize") || []).forEach(fn => fn({}));
  }

  function setPrefersDark(matches) {
    darkMediaQuery.matches = Boolean(matches);
    darkMediaListeners.forEach(fn => fn({ matches: darkMediaQuery.matches }));
  }

  function setGridTemplateColumns(val) {
    currentGridTemplateColumns = val;
  }

  return { doc, win, btnOverflow, overflowMenu, btnTheme, outsideBtn, flushRaf, setNarrow, setPrefersDark, setGridTemplateColumns };
}

// 1. ARIA structure: role="menu" only has role="menuitemradio" and role="separator" direct children, with "跟随系统" at top
{
  const { doc, setPrefersDark } = createEnv({ narrowViewport: false });
  const menuOuter = doc.getElementById("btnThemeMenu");
  assert.ok(menuOuter, "#btnThemeMenu should exist");
  assert.equal(menuOuter.getAttribute("role"), null, "Outer .theme-menu container should not have role='menu'");

  const head = menuOuter.querySelector(".theme-menu-head");
  assert.ok(head, ".theme-menu-head should exist");
  assert.ok(head.id, ".theme-menu-head should have a unique ID");

  const roleMenu = menuOuter.querySelector('[role="menu"]');
  assert.ok(roleMenu, "Inner role='menu' container should exist");
  assert.equal(roleMenu.getAttribute("aria-labelledby"), head.id, "role='menu' should reference heading via aria-labelledby");
  assert.ok(!roleMenu.contains(head), "div.theme-menu-head must not be inside role='menu'");

  const radioItems = roleMenu.children.filter(c => c.getAttribute("role") === "menuitemradio");
  const separators = roleMenu.children.filter(c => c.getAttribute("role") === "separator");
  assert.equal(radioItems.length, 13, "role='menu' should contain 'system' plus all 12 manual theme options");
  assert.equal(separators.length, 1, "role='menu' should contain 1 separator between 'system' and manual themes");
  assert.equal(roleMenu.children.length, 14, "Every direct child of role='menu' must be menuitemradio or separator");
  assert.equal(roleMenu.children[0].dataset.themeId, "system", "First option must be 'system'");
  assert.equal(roleMenu.children[0].getAttribute("aria-checked"), "true", "'system' must be checked by default");
  assert.equal(roleMenu.children[1].getAttribute("role"), "separator", "Second child must be the divider separator");

  const systemDesc = roleMenu.children[0].querySelector(".theme-option-desc");
  assert.ok(systemDesc && systemDesc.textContent.includes("浅色"), "System option should indicate current light appearance");
  setPrefersDark(true);
  assert.ok(systemDesc.textContent.includes("深色"), "System option should update live to dark appearance when OS switches");
}

// 2. Keyboard Enter and Space selection updates theme, announces politely in #srLivePolite, closes menu, restores focus
{
  const { doc, win, btnTheme, flushRaf } = createEnv({ narrowViewport: false });
  const menuOuter = doc.getElementById("btnThemeMenu");
  const roleMenu = menuOuter.querySelector('[role="menu"]');
  const options = roleMenu.children.filter(c => c.getAttribute("role") === "menuitemradio");

  // Open via Enter on trigger
  btnTheme.focus();
  doc.dispatchEvent(btnTheme, "keydown", { key: "Enter" });
  assert.equal(btnTheme.getAttribute("aria-expanded"), "true");
  assert.ok(!menuOuter.classList.contains("hidden"));
  assert.equal(doc.activeElement, options[0], "Opening active should focus 'system' by default");

  // Navigate with ArrowDown from "system" to "light" (skipping separator) and press Enter
  doc.dispatchEvent(options[0], "keydown", { key: "ArrowDown" });
  assert.equal(doc.activeElement, options[1], "ArrowDown from 'system' should focus 'light'");
  doc.dispatchEvent(options[1], "keydown", { key: "Enter" });
  flushRaf();

  assert.equal(win.MedicalQuizTheme.getTheme(), "light");
  assert.equal(win.MedicalQuizTheme.getThemePreference(), "light");
  assert.equal(options[1].getAttribute("aria-checked"), "true");
  assert.equal(options[0].getAttribute("aria-checked"), "false");
  assert.ok(menuOuter.classList.contains("hidden"), "#btnThemeMenu should close after Enter selection");
  assert.equal(btnTheme.getAttribute("aria-expanded"), "false");
  assert.equal(doc.activeElement, btnTheme, "Focus should restore to #btnTheme after Enter selection");

  const polite = doc.getElementById("srLivePolite");
  assert.ok(polite, "#srLivePolite should exist");
  assert.equal(polite.getAttribute("role"), "status");
  assert.equal(polite.textContent, "已切换至默认浅色主题");

  // Reopen and select "paper" via Space
  doc.dispatchEvent(btnTheme, "keydown", { key: "ArrowDown" });
  options[2].focus();
  doc.dispatchEvent(options[2], "keydown", { key: " " });
  flushRaf();

  assert.equal(win.MedicalQuizTheme.getTheme(), "paper");
  assert.ok(menuOuter.classList.contains("hidden"), "#btnThemeMenu should close after Space selection");
  assert.equal(btnTheme.getAttribute("aria-expanded"), "false");
  assert.equal(doc.activeElement, btnTheme, "Focus should restore to #btnTheme after Space selection");
  assert.equal(polite.textContent, "已切换至护眼暖纸主题");

  // 2b. ArrowRight / ArrowLeft / Home / End navigation and selecting radical & system themes
  doc.dispatchEvent(btnTheme, "keydown", { key: "ArrowDown" });
  options[6].focus(); // cyberpunk
  assert.equal(options[6].dataset.themeId, "cyberpunk");
  doc.dispatchEvent(options[6], "keydown", { key: "ArrowRight" });
  assert.equal(doc.activeElement, options[7], "ArrowRight should move to next theme option ('brutalist')");
  doc.dispatchEvent(options[7], "keydown", { key: "ArrowLeft" });
  assert.equal(doc.activeElement, options[6], "ArrowLeft should move back to previous theme option ('cyberpunk')");
  doc.dispatchEvent(options[6], "keydown", { key: "End" });
  assert.equal(doc.activeElement, options[12], "End should focus last option ('swiss')");
  doc.dispatchEvent(options[12], "keydown", { key: "Home" });
  assert.equal(doc.activeElement, options[0], "Home should focus first option ('system')");
  doc.dispatchEvent(options[0], "keydown", { key: "Enter" });
  flushRaf();
  assert.equal(win.MedicalQuizTheme.getThemePreference(), "system");
  assert.equal(win.MedicalQuizTheme.getTheme(), "light");
  assert.equal(polite.textContent, "已切换至跟随系统主题（当前浅色）");

  doc.dispatchEvent(btnTheme, "keydown", { key: "ArrowDown" });
  options[6].focus();
  doc.dispatchEvent(options[6], "keydown", { key: "Enter" });
  flushRaf();
  assert.equal(win.MedicalQuizTheme.getTheme(), "cyberpunk");
  assert.equal(win.MedicalQuizTheme.isDarkTheme("cyberpunk"), true);
  assert.equal(win.MedicalQuizTheme.isDarkTheme("brutalist"), false);
  assert.equal(win.MedicalQuizTheme.isDarkTheme("swiss"), false);
  assert.equal(polite.textContent, "已切换至赛博霓虹主题");
}

// 3. Nested Escape in #topbarOverflowMenu closes #btnThemeMenu first, then #topbarOverflowMenu
{
  const { doc, btnOverflow, overflowMenu, btnTheme } = createEnv({ narrowViewport: true });
  const menuOuter = doc.getElementById("btnThemeMenu");
  const options = menuOuter.querySelector('[role="menu"]').children;

  // Open overflow menu, then open theme menu via keyboard
  doc.dispatchEvent(btnOverflow, "click");
  assert.ok(overflowMenu.classList.contains("is-open"));
  assert.equal(btnOverflow.getAttribute("aria-expanded"), "true");

  btnTheme.focus();
  doc.dispatchEvent(btnTheme, "keydown", { key: "Enter" });
  assert.ok(!menuOuter.classList.contains("hidden"));
  assert.equal(btnTheme.getAttribute("aria-expanded"), "true");
  assert.ok(options.includes(doc.activeElement));

  // First Escape closes #btnThemeMenu and restores focus to #btnTheme; overflow menu stays open
  doc.dispatchEvent(doc.activeElement, "keydown", { key: "Escape" });
  assert.ok(menuOuter.classList.contains("hidden"), "First Escape should close #btnThemeMenu");
  assert.equal(btnTheme.getAttribute("aria-expanded"), "false", "First Escape should reset #btnTheme aria-expanded");
  assert.equal(doc.activeElement, btnTheme, "First Escape should return focus to #btnTheme");
  assert.ok(overflowMenu.classList.contains("is-open"), "First Escape must keep #topbarOverflowMenu open");
  assert.equal(btnOverflow.getAttribute("aria-expanded"), "true");

  // Second Escape closes #topbarOverflowMenu and restores focus to #btnTopbarOverflow
  doc.dispatchEvent(doc.activeElement, "keydown", { key: "Escape" });
  assert.ok(!overflowMenu.classList.contains("is-open"), "Second Escape should close #topbarOverflowMenu");
  assert.equal(btnOverflow.getAttribute("aria-expanded"), "false");
  assert.equal(doc.activeElement, btnOverflow, "Second Escape should return focus to #btnTopbarOverflow");
}

// 4. Closing #topbarOverflowMenu via outside click, focus loss, or resize (> 480px) closes nested #btnThemeMenu
{
  // 4a. Outside click
  const env1 = createEnv({ narrowViewport: true });
  const menu1 = env1.doc.getElementById("btnThemeMenu");
  env1.doc.dispatchEvent(env1.btnOverflow, "click");
  env1.doc.dispatchEvent(env1.btnTheme, "click");
  assert.ok(!menu1.classList.contains("hidden"));
  assert.equal(env1.btnTheme.getAttribute("aria-expanded"), "true");

  env1.doc.dispatchEvent(env1.outsideBtn, "click");
  assert.ok(!env1.overflowMenu.classList.contains("is-open"));
  assert.ok(menu1.classList.contains("hidden"), "Outside click should close nested #btnThemeMenu");
  assert.equal(env1.btnTheme.getAttribute("aria-expanded"), "false");

  // 4b. Focus loss (focusin outside)
  const env2 = createEnv({ narrowViewport: true });
  const menu2 = env2.doc.getElementById("btnThemeMenu");
  env2.doc.dispatchEvent(env2.btnOverflow, "click");
  env2.doc.dispatchEvent(env2.btnTheme, "click");
  assert.ok(!menu2.classList.contains("hidden"));

  env2.outsideBtn.focus();
  assert.ok(!env2.overflowMenu.classList.contains("is-open"));
  assert.ok(menu2.classList.contains("hidden"), "Focus loss should close nested #btnThemeMenu");
  assert.equal(env2.btnTheme.getAttribute("aria-expanded"), "false");

  // 4c. Resize above 480px
  const env3 = createEnv({ narrowViewport: true });
  const menu3 = env3.doc.getElementById("btnThemeMenu");
  env3.doc.dispatchEvent(env3.btnOverflow, "click");
  env3.doc.dispatchEvent(env3.btnTheme, "click");
  assert.ok(!menu3.classList.contains("hidden"));

  env3.setNarrow(false);
  assert.ok(!env3.overflowMenu.classList.contains("is-open"));
  assert.ok(menu3.classList.contains("hidden"), "Resize above 480px should close nested #btnThemeMenu");
  assert.equal(env3.btnTheme.getAttribute("aria-expanded"), "false");
}

// 5. 2D grid arrow navigation (2-column with full-width system option at index 0, 1-column, and missing/none style fallback)
{
  const { doc, btnTheme, setGridTemplateColumns } = createEnv({
    narrowViewport: false,
    gridTemplateColumns: "210px 210px",
  });
  const menuOuter = doc.getElementById("btnThemeMenu");
  const options = menuOuter.querySelector('[role="menu"]').children.filter(c => c.getAttribute("role") === "menuitemradio");

  doc.dispatchEvent(btnTheme, "keydown", { key: "ArrowDown" });
  assert.equal(doc.activeElement, options[0], "ArrowDown on trigger opens and focuses first item ('system')");

  // 5a. 2-column grid with full-width system option at index 0, and manual grid items at indices 1..12
  doc.dispatchEvent(options[0], "keydown", { key: "ArrowDown" });
  assert.equal(doc.activeElement, options[1], "2-col ArrowDown from full-width 'system' (0) should move to index 1 ('light')");
  doc.dispatchEvent(options[1], "keydown", { key: "ArrowDown" });
  assert.equal(doc.activeElement, options[3], "2-col ArrowDown from index 1 should move to index 3");
  doc.dispatchEvent(options[3], "keydown", { key: "ArrowRight" });
  assert.equal(doc.activeElement, options[4], "2-col ArrowRight should move from index 3 to index 4");
  doc.dispatchEvent(options[4], "keydown", { key: "ArrowUp" });
  assert.equal(doc.activeElement, options[2], "2-col ArrowUp should move from index 4 to index 2");
  doc.dispatchEvent(options[2], "keydown", { key: "ArrowUp" });
  assert.equal(doc.activeElement, options[0], "2-col ArrowUp from top grid row (index 2) should move to 'system' (index 0)");
  doc.dispatchEvent(options[0], "keydown", { key: "ArrowUp" });
  assert.equal(doc.activeElement, options[12], "2-col ArrowUp from 'system' (index 0) should wrap to last item (index 12)");
  doc.dispatchEvent(options[12], "keydown", { key: "ArrowDown" });
  assert.equal(doc.activeElement, options[0], "2-col ArrowDown from last row (index 12) should wrap to 'system' (index 0)");
  options[11].focus();
  doc.dispatchEvent(options[11], "keydown", { key: "ArrowDown" });
  assert.equal(doc.activeElement, options[0], "2-col ArrowDown from bottom-left (index 11) should wrap to 'system' (index 0)");
  options[1].focus();
  doc.dispatchEvent(options[1], "keydown", { key: "ArrowUp" });
  assert.equal(doc.activeElement, options[0], "2-col ArrowUp from top-left (index 1) should move to 'system' (index 0)");
  options[1].focus();
  doc.dispatchEvent(options[1], "keydown", { key: "ArrowLeft" });
  assert.equal(doc.activeElement, options[0], "2-col ArrowLeft should move from index 1 to index 0");

  // 5b. 1-column reflow layout: ArrowDown/ArrowUp and ArrowRight/ArrowLeft step by +/-1 across all 13 items
  setGridTemplateColumns("288px");
  options[0].focus();
  doc.dispatchEvent(options[0], "keydown", { key: "ArrowDown" });
  assert.equal(doc.activeElement, options[1], "1-col ArrowDown should move from index 0 to index 1");
  doc.dispatchEvent(options[1], "keydown", { key: "ArrowUp" });
  assert.equal(doc.activeElement, options[0], "1-col ArrowUp should move from index 1 to index 0");
  doc.dispatchEvent(options[0], "keydown", { key: "ArrowUp" });
  assert.equal(doc.activeElement, options[12], "1-col ArrowUp from index 0 should wrap to index 12");
  doc.dispatchEvent(options[12], "keydown", { key: "ArrowDown" });
  assert.equal(doc.activeElement, options[0], "1-col ArrowDown from index 12 should wrap to index 0");
  doc.dispatchEvent(options[0], "keydown", { key: "ArrowRight" });
  assert.equal(doc.activeElement, options[1], "1-col ArrowRight should move from index 0 to index 1");
  doc.dispatchEvent(options[1], "keydown", { key: "ArrowLeft" });
  assert.equal(doc.activeElement, options[0], "1-col ArrowLeft should move from index 1 to index 0");

  // 5c. Missing, empty, or 'none' gridTemplateColumns fall back to 1 column
  for (const fallbackVal of [undefined, "", "none"]) {
    setGridTemplateColumns(fallbackVal);
    options[0].focus();
    doc.dispatchEvent(options[0], "keydown", { key: "ArrowDown" });
    assert.equal(doc.activeElement, options[1], `Fallback (${String(fallbackVal)}) ArrowDown should step by +1`);
    doc.dispatchEvent(options[1], "keydown", { key: "ArrowUp" });
    assert.equal(doc.activeElement, options[0], `Fallback (${String(fallbackVal)}) ArrowUp should step by -1`);
  }
}

// 6. Scroll-fade cue (.has-scroll-bottom) tracks vertical overflow and clears at bottom or on close
{
  const { doc, btnTheme, flushRaf } = createEnv({ narrowViewport: false });
  const menuOuter = doc.getElementById("btnThemeMenu");
  const menuList = menuOuter.querySelector(".theme-menu-list");

  // Simulate vertical overflow (e.g. 667x375 landscape)
  menuList.scrollHeight = 373;
  menuList.clientHeight = 200;
  menuList.scrollTop = 0;

  doc.dispatchEvent(btnTheme, "click");
  flushRaf();
  assert.ok(menuOuter.classList.contains("has-scroll-bottom"), "Overflowing menu should enable .has-scroll-bottom");

  // Scroll partway down -> cue stays visible
  menuList.scrollTop = 80;
  doc.dispatchEvent(menuList, "scroll");
  assert.ok(menuOuter.classList.contains("has-scroll-bottom"), "Mid-scroll menu should keep .has-scroll-bottom");

  // Scroll to bottom -> cue clears
  menuList.scrollTop = 173;
  doc.dispatchEvent(menuList, "scroll");
  assert.ok(!menuOuter.classList.contains("has-scroll-bottom"), "Bottom-scrolled menu should clear .has-scroll-bottom");

  // Scroll back up -> cue returns
  menuList.scrollTop = 40;
  doc.dispatchEvent(menuList, "scroll");
  assert.ok(menuOuter.classList.contains("has-scroll-bottom"), "Scrolling back up should restore .has-scroll-bottom");

  // Close menu -> cue clears
  doc.dispatchEvent(btnTheme, "click");
  assert.ok(!menuOuter.classList.contains("has-scroll-bottom"), "Closing menu should clear .has-scroll-bottom");

  // Simulate desktop where all 12 items fit without scrolling
  menuList.scrollHeight = 360;
  menuList.clientHeight = 360;
  doc.dispatchEvent(btnTheme, "click");
  flushRaf();
  assert.ok(!menuOuter.classList.contains("has-scroll-bottom"), "Non-overflowing menu should not set .has-scroll-bottom");
}

console.log("OK: theme menu ARIA roles, aria-labelledby, keyboard announcements, 2D grid navigation, nested Escape, overflow close sync, and scroll cue verified");
