#!/usr/bin/env node
/**
 * Unit tests for debounced live announcements in live-announcer.js and materials.js.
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
  _syncFrom(str) {
    this._set = new Set(String(str || "").split(/\s+/).filter(Boolean));
  }
  add(...names) { names.forEach(n => n && this._set.add(n)); }
  remove(...names) { names.forEach(n => this._set.delete(n)); }
  toggle(name, force) {
    const has = this._set.has(name);
    const next = force === undefined ? !has : Boolean(force);
    if (next) this._set.add(name);
    else this._set.delete(name);
    return next;
  }
  contains(name) { return this._set.has(name); }
  toString() { return [...this._set].join(" "); }
}

class FakeElement {
  constructor(tagName, doc) {
    this.tagName = String(tagName || "div").toUpperCase();
    this.ownerDocument = doc;
    this.id = "";
    this.type = "";
    this.value = "";
    this.placeholder = "";
    this.disabled = false;
    this.dataset = {};
    this.style = {};
    this.children = [];
    this.parentNode = null;
    this._attrs = new Map();
    this._listeners = new Map();
    this._textContent = "";
    this._innerHTML = "";
    this.classList = new FakeClassList(this);
  }
  get className() { return this.classList.toString(); }
  set className(val) { this.classList._syncFrom(val); }
  get textContent() { return this._textContent; }
  set textContent(val) {
    this._textContent = String(val == null ? "" : val);
    if (this.ownerDocument && this.ownerDocument._onTextChange) {
      this.ownerDocument._onTextChange(this, this._textContent);
    }
  }
  get innerHTML() { return this._innerHTML; }
  set innerHTML(val) {
    this._innerHTML = String(val == null ? "" : val);
    this.children = [];
    if (this._innerHTML.includes("materials-course-title")) {
      const make = (tag, cls) => {
        const el = this.ownerDocument.createElement(tag);
        el.className = cls;
        this.appendChild(el);
        return el;
      };
      make("h2", "materials-course-title");
      make("p", "materials-course-desc");
      make("button", "materials-refresh-btn");
      make("nav", "materials-breadcrumbs");
      make("div", "materials-chapter-pills hidden");
      make("span", "materials-count");
      make("input", "materials-search-input");
      make("button", "materials-search-clear hidden");
      make("div", "materials-scope-toggle");
      make("div", "materials-body");
    } else if (this._innerHTML.includes("materials-preview-close-btn")) {
      const make = (tag, cls) => {
        const el = this.ownerDocument.createElement(tag);
        el.className = cls;
        this.appendChild(el);
        return el;
      };
      make("h3", "materials-preview-title");
      make("a", "materials-preview-dl-btn");
      make("a", "materials-preview-gh-btn");
      make("button", "materials-preview-close-btn");
      make("div", "materials-preview-body");
    } else if (this._innerHTML.includes("materials-clear-filter-btn")) {
      const btn = this.ownerDocument.createElement("button");
      btn.className = "materials-retry-btn materials-clear-filter-btn";
      this.appendChild(btn);
    } else if (this._innerHTML.includes("materials-retry-btn")) {
      const btn = this.ownerDocument.createElement("button");
      btn.className = "materials-retry-btn";
      this.appendChild(btn);
    }
  }
  setAttribute(name, value) {
    const str = String(value);
    this._attrs.set(name, str);
    if (name === "id") this.id = str;
    if (name === "class") this.className = str;
  }
  getAttribute(name) {
    if (name === "id") return this.id || null;
    if (name === "class") return this.className || null;
    return this._attrs.has(name) ? this._attrs.get(name) : null;
  }
  removeAttribute(name) { this._attrs.delete(name); }
  appendChild(child) {
    if (child.parentNode) {
      const idx = child.parentNode.children.indexOf(child);
      if (idx >= 0) child.parentNode.children.splice(idx, 1);
    }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }
  contains(node) {
    let cur = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  dispatchEvent(ev) {
    const list = this._listeners.get(ev.type) || [];
    for (const fn of list) fn({ target: this, currentTarget: this, ...ev });
  }
  _matches(sel) {
    if (sel.startsWith(".")) return this.classList.contains(sel.slice(1));
    if (sel.startsWith("#")) return this.id === sel.slice(1);
    return this.tagName === sel.toUpperCase();
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = node => {
      for (const ch of node.children) {
        if (ch._matches(sel)) out.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
}

function createFakeTimers() {
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  const rafs = new Map();

  function setTimeout(fn, delay = 0) {
    const id = nextId++;
    timers.set(id, { id, fn, runAt: now + Math.max(0, Number(delay) || 0) });
    return id;
  }
  function clearTimeout(id) {
    timers.delete(id);
  }
  function requestAnimationFrame(fn) {
    const id = nextId++;
    rafs.set(id, fn);
    return id;
  }
  function cancelAnimationFrame(id) {
    rafs.delete(id);
  }
  function flushRaf() {
    const pending = [...rafs.entries()];
    rafs.clear();
    for (const [, fn] of pending) fn(now);
  }
  function advance(ms) {
    const target = now + ms;
    while (true) {
      let earliest = null;
      for (const t of timers.values()) {
        if (t.runAt <= target && (!earliest || t.runAt < earliest.runAt || (t.runAt === earliest.runAt && t.id < earliest.id))) {
          earliest = t;
        }
      }
      if (!earliest) break;
      timers.delete(earliest.id);
      now = earliest.runAt;
      earliest.fn();
      flushRaf();
    }
    now = target;
    flushRaf();
  }

  return { setTimeout, clearTimeout, requestAnimationFrame, cancelAnimationFrame, flushRaf, advance };
}

function createEnv({ fetchImpl } = {}) {
  const timers = createFakeTimers();
  const politeAnnouncements = [];
  const assertiveAnnouncements = [];

  const doc = {
    readyState: "complete",
    activeElement: null,
    createElement(tag) { return new FakeElement(tag, doc); },
    getElementById(id) {
      return doc.body.querySelector(`#${id}`);
    },
    addEventListener() {},
    _onTextChange(el, text) {
      if (!text) return;
      if (el.id === "srLivePolite") politeAnnouncements.push(text);
      if (el.id === "srLiveAssertive") assertiveAnnouncements.push(text);
    },
  };
  doc.body = new FakeElement("body", doc);

  const storageMap = new Map();
  const fakeSessionStorage = {
    getItem: k => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: k => storageMap.delete(k),
    key: i => [...storageMap.keys()][i] ?? null,
    get length() { return storageMap.size; },
  };

  const win = {
    document: doc,
    sessionStorage: fakeSessionStorage,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    requestAnimationFrame: timers.requestAnimationFrame,
    cancelAnimationFrame: timers.cancelAnimationFrame,
  };
  win.window = win;

  const sandbox = {
    window: win,
    document: doc,
    URL,
    Date,
    Map,
    Set,
    console,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    requestAnimationFrame: timers.requestAnimationFrame,
    cancelAnimationFrame: timers.cancelAnimationFrame,
    fetch: fetchImpl || (async () => { throw new Error("unexpected fetch"); }),
  };
  const ctx = vm.createContext(sandbox);
  for (const file of ["utils.js", "live-announcer.js", "course-config.js", "materials.js"]) {
    const code = fs.readFileSync(path.join(ROOT, file), "utf8");
    vm.runInContext(code, ctx, { filename: file });
  }

  return { doc, win, timers, politeAnnouncements, assertiveAnnouncements };
}

// 1. LiveAnnouncer.announceDebounced & cancelDebounced
{
  const { doc, win, timers, politeAnnouncements, assertiveAnnouncements } = createEnv();
  const politeEl = doc.getElementById("srLivePolite");
  assert.ok(politeEl, "#srLivePolite should be mounted");
  assert.equal(politeEl.getAttribute("role"), "status");
  assert.equal(politeEl.getAttribute("aria-live"), "polite");
  assert.equal(politeEl.getAttribute("aria-atomic"), "true");

  // Rapid calls on same key coalesce into one polite announcement
  win.LiveAnnouncer.announceDebounced("search", "找到 10 题", 300);
  timers.advance(100);
  assert.equal(politeAnnouncements.length, 0, "Should not announce before debounce delay");
  win.LiveAnnouncer.announceDebounced("search", "找到 3 题", 300);
  timers.advance(299);
  assert.equal(politeAnnouncements.length, 0, "Timer should reset on new message");
  timers.advance(1);
  assert.deepEqual([...politeAnnouncements], ["找到 3 题"]);
  assert.equal(assertiveAnnouncements.length, 0, "Debounced announcements must stay polite");

  // Independent keys do not cancel each other
  win.LiveAnnouncer.announceDebounced("chA", "频道 A", 100);
  win.LiveAnnouncer.announceDebounced("chB", "频道 B", 200);
  timers.advance(100);
  assert.deepEqual([...politeAnnouncements], ["找到 3 题", "频道 A"]);
  timers.advance(100);
  assert.deepEqual([...politeAnnouncements], ["找到 3 题", "频道 A", "频道 B"]);

  // cancelDebounced(key) cancels only specified key
  win.LiveAnnouncer.announceDebounced("chA", "将被取消", 150);
  win.LiveAnnouncer.announceDebounced("chB", "保留通知", 150);
  win.LiveAnnouncer.cancelDebounced("chA");
  timers.advance(200);
  assert.deepEqual([...politeAnnouncements], ["找到 3 题", "频道 A", "频道 B", "保留通知"]);

  // Empty message cancels pending timer without announcing
  win.LiveAnnouncer.announceDebounced("chA", "待取消", 150);
  win.LiveAnnouncer.announceDebounced("chA", "   ", 150);
  timers.advance(200);
  assert.equal(politeAnnouncements.length, 4);

  // cancelDebounced() with no key cancels all pending timers
  win.LiveAnnouncer.announceDebounced("chA", "取消1", 100);
  win.LiveAnnouncer.announceDebounced("chB", "取消2", 100);
  win.LiveAnnouncer.cancelDebounced();
  timers.advance(200);
  assert.equal(politeAnnouncements.length, 4);

  // Zero delay announces immediately
  win.LiveAnnouncer.announceDebounced("instant", "立即播报", 0);
  timers.flushRaf();
  assert.equal(politeAnnouncements[4], "立即播报");
}

// 2. Download Center (materials.js) filter & clear live announcements
{
  const mockItems = [
    { name: "课件", type: "dir", path: "biochem/课件", size: 0 },
    { name: "第1章 蛋白质.pdf", type: "file", path: "biochem/第1章 蛋白质.pdf", size: 2048 },
    { name: "第2章 核酸.pdf", type: "file", path: "biochem/第2章 核酸.pdf", size: 4096 },
  ];
  let fetchMode = "ok";
  let pendingResolve = null;

  const { doc, win, timers, politeAnnouncements, assertiveAnnouncements } = createEnv({
    fetchImpl: async () => {
      if (fetchMode === "pending") {
        return new Promise(resolve => { pendingResolve = resolve; });
      }
      if (fetchMode === "error") {
        throw new TypeError("Network error");
      }
      if (fetchMode === "rate_limited") {
        return { ok: false, status: 429, headers: { get: () => null } };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => "59" },
        json: async () => mockItems,
      };
    },
  });

  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const browser = win.QuizMaterials.createBrowser(container, { mode: "single", courseId: "biochem" });
  const searchInput = container.querySelector(".materials-search-input");
  const searchClearBtn = container.querySelector(".materials-search-clear");

  // Load directory
  await browser.load("biochem", "");
  timers.flushRaf();
  assert.equal(politeAnnouncements.length, 1);
  assert.ok(politeAnnouncements[0].includes("共 3 项"));

  // Rapid typing produces ONE debounced polite announcement and keeps focus in input
  searchInput.focus();
  searchInput.value = "p";
  searchInput.dispatchEvent({ type: "input" });
  timers.advance(100);
  searchInput.value = "pd";
  searchInput.dispatchEvent({ type: "input" });
  timers.advance(100);
  searchInput.value = "pdf";
  searchInput.dispatchEvent({ type: "input" });
  assert.equal(politeAnnouncements.length, 1, "Should not announce while rapidly typing");
  timers.advance(350);
  assert.equal(politeAnnouncements.length, 2);
  assert.equal(politeAnnouncements[1], "筛选出 2 项，共 3 项");
  assert.equal(doc.activeElement, searchInput, "Focus must stay on .materials-search-input");

  // Zero-match query announces empty filter state
  searchInput.value = "不存在的文件";
  searchInput.dispatchEvent({ type: "input" });
  timers.advance(350);
  assert.equal(politeAnnouncements.length, 3);
  assert.equal(politeAnnouncements[2], "没有匹配的文件，当前目录共 3 项");

  // Clearing via .materials-clear-filter-btn announces restored count & restores focus
  const clearFilterBtn = container.querySelector(".materials-clear-filter-btn");
  assert.ok(clearFilterBtn, ".materials-clear-filter-btn should exist in empty match state");
  clearFilterBtn.dispatchEvent({ type: "click" });
  timers.flushRaf();
  assert.equal(politeAnnouncements.length, 4);
  assert.equal(politeAnnouncements[3], "已清空筛选，当前目录共 3 项");
  assert.equal(doc.activeElement, searchInput);

  // Clearing via .materials-search-clear cancels pending debounce and announces immediately
  searchInput.value = "蛋白质";
  searchInput.dispatchEvent({ type: "input" });
  timers.advance(100);
  searchClearBtn.dispatchEvent({ type: "click" });
  timers.advance(400);
  assert.equal(politeAnnouncements.length, 5, "Pending filter announcement should be canceled when cleared");
  assert.equal(politeAnnouncements[4], "已清空筛选，当前目录共 3 项");
  assert.equal(doc.activeElement, searchInput);

  // Deleting input text announces restored count after debounce
  searchInput.value = "核酸";
  searchInput.dispatchEvent({ type: "input" });
  timers.advance(350);
  assert.equal(politeAnnouncements.length, 6);
  assert.equal(politeAnnouncements[5], "筛选出 1 项，共 3 项");

  searchInput.value = "";
  searchInput.dispatchEvent({ type: "input" });
  timers.advance(350);
  assert.equal(politeAnnouncements.length, 7);
  assert.equal(politeAnnouncements[6], "已清空筛选，当前目录共 3 项");

  // Starting load() cancels any pending filter announcement and does not announce filter counts while loading
  searchInput.value = "pdf";
  searchInput.dispatchEvent({ type: "input" });
  timers.advance(100);
  fetchMode = "pending";
  const loadPromise = browser.load("biochem", "", { force: true });
  timers.advance(400);
  assert.equal(politeAnnouncements.length, 7, "Pending filter timer must be canceled on load()");

  // Typing while loading produces zero filter announcements
  searchInput.value = "核酸";
  searchInput.dispatchEvent({ type: "input" });
  timers.advance(400);
  assert.equal(politeAnnouncements.length, 7, "Must not announce filter counts while status is loading");

  pendingResolve({ ok: false, status: 429, headers: { get: () => null } });
  await loadPromise;
  timers.flushRaf();
  assert.equal(politeAnnouncements.length, 8);
  assert.ok(politeAnnouncements[7].includes("限额"));

  // Typing while rate_limited produces zero filter announcements
  searchInput.value = "蛋白质";
  searchInput.dispatchEvent({ type: "input" });
  timers.advance(400);
  assert.equal(politeAnnouncements.length, 8, "Must not announce filter counts while status is rate_limited");

  // Error state: typing produces zero filter announcements
  fetchMode = "error";
  await browser.load("biochem", "", { force: true });
  timers.flushRaf();
  assert.equal(politeAnnouncements.length, 9);
  searchInput.value = "课件";
  searchInput.dispatchEvent({ type: "input" });
  timers.advance(400);
  assert.equal(politeAnnouncements.length, 9, "Must not announce filter counts while status is error");
  assert.equal(assertiveAnnouncements.length, 0);
}

console.log("OK: LiveAnnouncer debounce/cancellation and Download Center polite filter announcements verified");
