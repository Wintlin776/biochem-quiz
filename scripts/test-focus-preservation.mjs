import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const focusManagerSrc = readFileSync(path.join(repoRoot, "focus-manager.js"), "utf8");

function createMiniDom() {
  const docListeners = new Map();
  const stats = {
    getComputedStyleCalls: 0,
    getClientRectsCalls: 0,
    reset() {
      this.getComputedStyleCalls = 0;
      this.getClientRectsCalls = 0;
    },
  };

  class MiniNode {}

  class MiniElement extends MiniNode {
    constructor(tagName = "div") {
      super();
      this.tagName = tagName.toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.hidden = false;
      this.inert = false;
      this.disabled = false;
      this.isConnected = false;
      this.style = { display: "", visibility: "" };
      this._zeroRects = false;
      this._attrs = new Map();
      this._classes = new Set();
      this.dataset = {};
      this.lastFocusOpts = null;
    }

    get id() {
      return this._attrs.get("id") || "";
    }
    set id(val) {
      if (val) this._attrs.set("id", String(val));
      else this._attrs.delete("id");
    }

    get attributes() {
      return Array.from(this._attrs.entries()).map(([name, value]) => ({ name, value }));
    }

    get classList() {
      const classes = this._classes;
      return {
        add: (...names) => names.forEach(n => n && classes.add(n)),
        remove: (...names) => names.forEach(n => classes.delete(n)),
        contains: name => classes.has(name),
      };
    }

    setAttribute(name, value) {
      this._attrs.set(name, String(value));
      if (name.startsWith("data-")) {
        const camel = name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        this.dataset[camel] = String(value);
      }
    }

    getAttribute(name) {
      return this._attrs.has(name) ? this._attrs.get(name) : null;
    }

    hasAttribute(name) {
      return this._attrs.has(name);
    }

    removeAttribute(name) {
      this._attrs.delete(name);
    }

    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      setConnected(child, this.isConnected);
      return child;
    }

    clearChildren() {
      for (const child of this.children) {
        child.parentNode = null;
        setConnected(child, false);
        if (document.activeElement === child || child.contains(document.activeElement)) {
          document.activeElement = document.body;
        }
      }
      this.children = [];
    }

    contains(node) {
      if (!node) return false;
      if (node === this) return true;
      for (const child of this.children) {
        if (child.contains(node)) return true;
      }
      return false;
    }

    matches(selector) {
      return selector.split(",").some(part => matchesSimple(this, part.trim()));
    }

    closest(selector) {
      let cur = this;
      while (cur) {
        if (cur.matches(selector)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }

    querySelectorAll(selector) {
      const out = [];
      const walk = node => {
        for (const child of node.children) {
          if (child.matches(selector)) out.push(child);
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
      stats.getClientRectsCalls++;
      return (this.hidden || this._zeroRects) ? [] : [{ width: 100, height: 30 }];
    }

    focus(opts) {
      if (!this.isConnected || this.disabled || this.hidden) return;
      this.lastFocusOpts = opts || null;
      document.activeElement = this;
      const listeners = docListeners.get("focusin") || [];
      listeners.slice().forEach(fn => fn({ target: this }));
    }
  }

  function setConnected(node, connected) {
    node.isConnected = connected;
    for (const child of node.children) setConnected(child, connected);
  }

  function matchesSimple(el, sel) {
    if (!sel) return false;
    if (sel.startsWith("#")) return el.id === sel.slice(1);
    if (sel.startsWith(".")) return el.classList.contains(sel.slice(1));
    if (sel === "[inert]") return Boolean(el.inert);
    if (sel === "details:not([open])") return el.tagName === "DETAILS" && !el.hasAttribute("open");
    if (sel.startsWith("button")) {
      if (el.tagName !== "BUTTON") return false;
      if (sel.includes(":not([disabled])") && el.disabled) return false;
      return true;
    }
    if (sel.startsWith("input")) {
      if (el.tagName !== "INPUT") return false;
      if (sel.includes(":not([disabled])") && el.disabled) return false;
      return true;
    }
    if (sel.startsWith("select")) return el.tagName === "SELECT" && !el.disabled;
    if (sel.startsWith("textarea")) return el.tagName === "TEXTAREA" && !el.disabled;
    if (sel === "a[href]" || sel === "area[href]") return el.tagName === "A" && el.hasAttribute("href");
    if (sel === "summary" || sel === "iframe" || sel === "tr" || sel === "li" || sel === "h2") {
      return el.tagName === sel.toUpperCase();
    }
    if (sel === "[tabindex]:not([tabindex='-1'])") {
      return el.hasAttribute("tabindex") && el.getAttribute("tabindex") !== "-1";
    }
    if (sel === "[contenteditable='true']") {
      return el.getAttribute("contenteditable") === "true";
    }
    const attrOnly = sel.match(/^\[([a-zA-Z0-9_-]+)\]$/);
    if (attrOnly) return el.hasAttribute(attrOnly[1]);
    const attrEq = sel.match(/^([a-zA-Z0-9_-]*)\[([a-zA-Z0-9_-]+)="([^"]*)"\]$/);
    if (attrEq) {
      const [, tag, attr, val] = attrEq;
      if (tag && el.tagName !== tag.toUpperCase()) return false;
      return el.getAttribute(attr) === val;
    }
    return false;
  }

  const documentElement = new MiniElement("html");
  documentElement.isConnected = true;
  const body = new MiniElement("body");
  documentElement.appendChild(body);

  const document = {
    documentElement,
    body,
    activeElement: body,
    createElement(tag) {
      return new MiniElement(tag);
    },
    getElementById(id) {
      return body.querySelector(`#${id}`);
    },
    querySelector(sel) {
      return body.querySelector(sel);
    },
    querySelectorAll(sel) {
      return body.querySelectorAll(sel);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = docListeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
  };

  const window = {
    document,
    Node: MiniNode,
    Element: MiniElement,
    HTMLElement: MiniElement,
    getComputedStyle(el) {
      stats.getComputedStyleCalls++;
      return {
        display: el.style?.display || (el.hidden ? "none" : "block"),
        visibility: el.style?.visibility || "visible",
      };
    },
    matchMedia() {
      return { matches: false, addEventListener() {} };
    },
  };

  vm.runInNewContext(focusManagerSrc, {
    window,
    document,
    Node: MiniNode,
    Element: MiniElement,
    HTMLElement: MiniElement,
    queueMicrotask,
  }, { filename: "focus-manager.js" });

  function dispatchKeydown(key, { shiftKey = false } = {}) {
    let defaultPrevented = false;
    let propagationStopped = false;
    const event = {
      key,
      shiftKey,
      get defaultPrevented() { return defaultPrevented; },
      preventDefault() { defaultPrevented = true; },
      stopPropagation() { propagationStopped = true; },
      stopImmediatePropagation() { propagationStopped = true; },
    };
    const listeners = docListeners.get("keydown") || [];
    listeners.slice().forEach(fn => fn(event));
    return { event, defaultPrevented, propagationStopped };
  }

  return { window, document, FocusManager: window.FocusManager, stats, dispatchKeydown };
}

// 1. Synchronous preserveFocus matches by id and data-* with preventScroll: true
{
  const { document, FocusManager } = createMiniDom();
  const container = document.createElement("div");
  document.body.appendChild(container);

  const btn1 = document.createElement("button");
  btn1.setAttribute("data-chapter", "3");
  container.appendChild(btn1);
  btn1.focus();
  assert.equal(document.activeElement, btn1);

  let rebuiltBtn = null;
  FocusManager.preserveFocus(container, () => {
    container.clearChildren();
    assert.equal(document.activeElement, document.body);
    rebuiltBtn = document.createElement("button");
    rebuiltBtn.setAttribute("data-chapter", "3");
    container.appendChild(rebuiltBtn);
  });

  assert.equal(document.activeElement, rebuiltBtn, "Should restore focus to matching data-chapter button");
  assert.equal(rebuiltBtn.lastFocusOpts?.preventScroll, true);
}

// 2. Async captureFocus restores by id and ignores transient data-next-status
{
  const { document, FocusManager } = createMiniDom();
  const tbody = document.createElement("tbody");
  document.body.appendChild(tbody);

  const row = document.createElement("tr");
  row.setAttribute("data-key-hash", "hash-1");
  const statusBtn = document.createElement("button");
  statusBtn.setAttribute("data-next-status", "disabled");
  statusBtn.setAttribute("data-toggle-status", "hash-1");
  row.appendChild(statusBtn);
  tbody.appendChild(row);
  statusBtn.focus();

  const restore = FocusManager.captureFocus(tbody);
  assert.equal(restore.wasInside, true);

  tbody.clearChildren();
  const newRow = document.createElement("tr");
  newRow.setAttribute("data-key-hash", "hash-1");
  const newStatusBtn = document.createElement("button");
  newStatusBtn.setAttribute("data-next-status", "active");
  newStatusBtn.setAttribute("data-toggle-status", "hash-1");
  newRow.appendChild(newStatusBtn);
  tbody.appendChild(newRow);

  assert.equal(restore(), true);
  assert.equal(document.activeElement, newStatusBtn, "Should match data-toggle-status even when data-next-status flipped");
}

// 3. Row deletion moves focus to next remaining row, or heading fallback if empty
{
  const { document, FocusManager } = createMiniDom();
  const heading = document.createElement("h2");
  const tbody = document.createElement("tbody");
  document.body.appendChild(heading);
  document.body.appendChild(tbody);

  const makeRow = hash => {
    const tr = document.createElement("tr");
    tr.setAttribute("data-key-hash", hash);
    const del = document.createElement("button");
    del.setAttribute("data-delete", hash);
    tr.appendChild(del);
    return { tr, del };
  };

  const r1 = makeRow("h1");
  const r2 = makeRow("h2");
  tbody.appendChild(r1.tr);
  tbody.appendChild(r2.tr);
  r1.del.focus();

  const restoreAfterFirstDelete = FocusManager.captureFocus(tbody, {
    fallback: [() => heading],
  });
  tbody.clearChildren();
  const r2Next = makeRow("h2");
  tbody.appendChild(r2Next.tr);

  assert.equal(restoreAfterFirstDelete(), true);
  assert.equal(document.activeElement, r2Next.del, "Should move focus to next remaining row's delete button");

  // Now delete the last remaining row -> should fall back to heading with tabindex="-1"
  const restoreAfterLastDelete = FocusManager.captureFocus(tbody, {
    fallback: [() => heading],
  });
  tbody.clearChildren();
  assert.equal(restoreAfterLastDelete(), true);
  assert.equal(document.activeElement, heading, "Should move focus to fallback heading when all rows disappear");
  assert.equal(heading.getAttribute("tabindex"), "-1");
}

// 4. User-initiated focus safety: tabbing away during async fetch does NOT steal focus
{
  const { document, FocusManager } = createMiniDom();
  const panel = document.createElement("div");
  const outsideBtn = document.createElement("button");
  outsideBtn.id = "btnOutside";
  document.body.appendChild(panel);
  document.body.appendChild(outsideBtn);

  const dirBtn = document.createElement("button");
  dirBtn.setAttribute("data-dir-path", "slides");
  panel.appendChild(dirBtn);
  dirBtn.focus();

  const restore = FocusManager.captureFocus(panel);
  panel.clearChildren();
  assert.equal(document.activeElement, document.body);

  // User tabs to outside button while fetch is pending
  outsideBtn.focus();
  assert.equal(document.activeElement, outsideBtn);

  const newItem = document.createElement("button");
  newItem.setAttribute("data-dir-path", "slides/ch1");
  panel.appendChild(newItem);

  assert.equal(restore(), false, "Should NOT steal focus when user tabbed outside container");
  assert.equal(document.activeElement, outsideBtn);
}

// 5. Container fallback with tabindex="-1" when container becomes empty
{
  const { document, FocusManager } = createMiniDom();
  const container = document.createElement("div");
  document.body.appendChild(container);

  const btn = document.createElement("button");
  btn.id = "onlyBtn";
  container.appendChild(btn);
  btn.focus();

  FocusManager.preserveFocus(container, () => {
    container.clearChildren();
  });

  assert.equal(document.activeElement, container, "Should fall back to container with tabindex=-1");
  assert.equal(container.getAttribute("tabindex"), "-1");
}

// 6. getFirstFocusableElement & getFocusableElements preserve exact visibility/focusability predicates
{
  const { document, FocusManager } = createMiniDom();
  const container = document.createElement("div");
  document.body.appendChild(container);

  const disabledBtn = document.createElement("button");
  disabledBtn.disabled = true;
  const hiddenBtn = document.createElement("button");
  hiddenBtn.hidden = true;
  const inertWrap = document.createElement("div");
  inertWrap.inert = true;
  const inertBtn = document.createElement("button");
  inertWrap.appendChild(inertBtn);
  const displayNoneBtn = document.createElement("button");
  displayNoneBtn.style.display = "none";
  const visibilityHiddenBtn = document.createElement("button");
  visibilityHiddenBtn.style.visibility = "hidden";
  const zeroRectBtn = document.createElement("button");
  zeroRectBtn._zeroRects = true;
  const closedDetails = document.createElement("details");
  const closedDetailsBtn = document.createElement("button");
  closedDetails.appendChild(closedDetailsBtn);
  const visibleSummary = document.createElement("summary");
  closedDetails.appendChild(visibleSummary);
  const visibleBtn = document.createElement("button");
  visibleBtn.id = "firstVisibleBtn";

  container.appendChild(disabledBtn);
  container.appendChild(hiddenBtn);
  container.appendChild(inertWrap);
  container.appendChild(displayNoneBtn);
  container.appendChild(visibilityHiddenBtn);
  container.appendChild(zeroRectBtn);
  container.appendChild(closedDetails);
  container.appendChild(visibleBtn);

  assert.equal(typeof FocusManager.getFirstFocusableElement, "function", "FocusManager must export getFirstFocusableElement");
  assert.equal(FocusManager.getFirstFocusableElement(container), visibleSummary, "Summary in closed details is focusable; hidden/disabled/inert/zero-rect/closed-details descendants are excluded");
  assert.deepEqual(Array.from(FocusManager.getFocusableElements(container)), [visibleSummary, visibleBtn]);
}

// 7. Regression: focusInitialTarget / setOverlayDrawerState and trapTabWithin short-circuit on 2,174 buttons
{
  const { document, FocusManager, stats, dispatchKeydown } = createMiniDom();
  const drawer = document.createElement("aside");
  drawer.id = "rightSidebar";
  const grid = document.createElement("div");
  grid.id = "questionGrid";
  drawer.appendChild(grid);
  document.body.appendChild(drawer);

  const buttons = [];
  for (let i = 0; i < 2174; i++) {
    const btn = document.createElement("button");
    btn.classList.add("grid-cell");
    btn.setAttribute("data-idx", String(i));
    grid.appendChild(btn);
    buttons.push(btn);
  }

  stats.reset();
  FocusManager.setOverlayDrawerState(drawer, true, { label: "答题卡" });
  assert.equal(document.activeElement, buttons[0], "Opening drawer should focus first visible button");
  assert.ok(stats.getComputedStyleCalls <= 2, `setOverlayDrawerState should run <= 2 getComputedStyle calls, got ${stats.getComputedStyleCalls}`);
  assert.ok(stats.getClientRectsCalls <= 2, `setOverlayDrawerState should run <= 2 getClientRects calls, got ${stats.getClientRectsCalls}`);

  // Forward Tab on middle button: no wrap, <= 1 read
  buttons[500].focus();
  stats.reset();
  let res = dispatchKeydown("Tab", { shiftKey: false });
  assert.equal(res.defaultPrevented, false);
  assert.ok(stats.getComputedStyleCalls <= 1, `Non-wrapping Tab should run <= 1 getComputedStyle call, got ${stats.getComputedStyleCalls}`);
  assert.ok(stats.getClientRectsCalls <= 1, `Non-wrapping Tab should run <= 1 getClientRects call, got ${stats.getClientRectsCalls}`);

  // Shift+Tab on middle button: no wrap, <= 1 read
  stats.reset();
  res = dispatchKeydown("Tab", { shiftKey: true });
  assert.equal(res.defaultPrevented, false);
  assert.ok(stats.getComputedStyleCalls <= 1, `Non-wrapping Shift+Tab should run <= 1 getComputedStyle call, got ${stats.getComputedStyleCalls}`);
  assert.ok(stats.getClientRectsCalls <= 1, `Non-wrapping Shift+Tab should run <= 1 getClientRects call, got ${stats.getClientRectsCalls}`);

  // Forward Tab on last button: wraps to first, <= 2 reads
  buttons[2173].focus();
  stats.reset();
  res = dispatchKeydown("Tab", { shiftKey: false });
  assert.equal(res.defaultPrevented, true);
  assert.equal(document.activeElement, buttons[0], "Tab on last button should wrap to first");
  assert.ok(stats.getComputedStyleCalls <= 2, `Wrapping Tab should run <= 2 getComputedStyle calls, got ${stats.getComputedStyleCalls}`);
  assert.ok(stats.getClientRectsCalls <= 2, `Wrapping Tab should run <= 2 getClientRects calls, got ${stats.getClientRectsCalls}`);

  // Shift+Tab on first button: wraps to last, <= 2 reads
  stats.reset();
  res = dispatchKeydown("Tab", { shiftKey: true });
  assert.equal(res.defaultPrevented, true);
  assert.equal(document.activeElement, buttons[2173], "Shift+Tab on first button should wrap to last");
  assert.ok(stats.getComputedStyleCalls <= 2, `Wrapping Shift+Tab should run <= 2 getComputedStyle calls, got ${stats.getComputedStyleCalls}`);
  assert.ok(stats.getClientRectsCalls <= 2, `Wrapping Shift+Tab should run <= 2 getClientRects calls, got ${stats.getClientRectsCalls}`);

  // Shift+Tab on container itself: wraps to last, <= 1 read
  drawer.setAttribute("tabindex", "-1");
  drawer.focus();
  stats.reset();
  res = dispatchKeydown("Tab", { shiftKey: true });
  assert.equal(res.defaultPrevented, true);
  assert.equal(document.activeElement, buttons[2173], "Shift+Tab on container should wrap to last");
  assert.ok(stats.getComputedStyleCalls <= 1);
  assert.ok(stats.getClientRectsCalls <= 1);

  // Focus outside drawer: Tab moves to first, Shift+Tab moves to last, <= 1 read each
  document.activeElement = document.body;
  stats.reset();
  res = dispatchKeydown("Tab", { shiftKey: false });
  assert.equal(res.defaultPrevented, true);
  assert.equal(document.activeElement, buttons[0]);
  assert.ok(stats.getComputedStyleCalls <= 1);
  assert.ok(stats.getClientRectsCalls <= 1);

  document.activeElement = document.body;
  stats.reset();
  res = dispatchKeydown("Tab", { shiftKey: true });
  assert.equal(res.defaultPrevented, true);
  assert.equal(document.activeElement, buttons[2173]);
  assert.ok(stats.getComputedStyleCalls <= 1);
  assert.ok(stats.getClientRectsCalls <= 1);

  // Hidden/disabled leading and trailing controls are skipped when wrapping
  buttons[0].disabled = true;
  buttons[1].hidden = true;
  buttons[2173].style.display = "none";
  buttons[2172].disabled = true;
  buttons[2171].focus();
  res = dispatchKeydown("Tab", { shiftKey: false });
  assert.equal(res.defaultPrevented, true);
  assert.equal(document.activeElement, buttons[2], "Tab should skip hidden/disabled boundary controls and wrap to first visible");
  res = dispatchKeydown("Tab", { shiftKey: true });
  assert.equal(res.defaultPrevented, true);
  assert.equal(document.activeElement, buttons[2171], "Shift+Tab should skip hidden/disabled boundary controls and wrap to last visible");

  FocusManager.setOverlayDrawerState(drawer, false, { restoreFocus: false });
}

// 8. Regression: keyed captureFocus executes 0 style/layout reads on large containers
{
  const { document, FocusManager, stats } = createMiniDom();
  const grid = document.createElement("div");
  document.body.appendChild(grid);
  const buttons = [];
  for (let i = 0; i < 2174; i++) {
    const btn = document.createElement("button");
    btn.setAttribute("data-idx", String(i));
    grid.appendChild(btn);
    buttons.push(btn);
  }
  buttons[1000].focus();

  stats.reset();
  const restore = FocusManager.captureFocus(grid);
  assert.equal(restore.wasInside, true);
  assert.equal(stats.getComputedStyleCalls, 0, "Keyed captureFocus must run 0 getComputedStyle calls");
  assert.equal(stats.getClientRectsCalls, 0, "Keyed captureFocus must run 0 getClientRects calls");
  restore.cancel();

  // Also verify 600-control table (#accountsTbody)
  const tbody = document.createElement("tbody");
  document.body.appendChild(tbody);
  let targetBtn = null;
  for (let r = 0; r < 100; r++) {
    const tr = document.createElement("tr");
    tr.setAttribute("data-key-hash", `hash-${r}`);
    for (let c = 0; c < 6; c++) {
      const btn = document.createElement("button");
      btn.setAttribute("data-toggle-sync", `hash-${r}-${c}`);
      tr.appendChild(btn);
      if (r === 50 && c === 2) targetBtn = btn;
    }
    tbody.appendChild(tr);
  }
  targetBtn.focus();
  stats.reset();
  const restoreTable = FocusManager.captureFocus(tbody);
  assert.equal(restoreTable.wasInside, true);
  assert.equal(stats.getComputedStyleCalls, 0, "Table keyed captureFocus must run 0 getComputedStyle calls");
  assert.equal(stats.getClientRectsCalls, 0, "Table keyed captureFocus must run 0 getClientRects calls");
  restoreTable.cancel();
}

// 9. Regression: unkeyed captureFocus and restore() bound scans to activeIndex without scanning trailing controls
{
  const { document, FocusManager, stats } = createMiniDom();
  const container = document.createElement("div");
  document.body.appendChild(container);
  const buttons = [];
  for (let i = 0; i < 200; i++) {
    const btn = document.createElement("button");
    container.appendChild(btn);
    buttons.push(btn);
  }
  buttons[3].focus();

  stats.reset();
  const restore = FocusManager.captureFocus(container);
  assert.equal(restore.wasInside, true);
  assert.ok(stats.getComputedStyleCalls <= 4, `Unkeyed captureFocus at index 3 should scan <= 4 elements, got ${stats.getComputedStyleCalls}`);
  assert.ok(stats.getClientRectsCalls <= 4, `Unkeyed captureFocus at index 3 should scan <= 4 elements, got ${stats.getClientRectsCalls}`);

  // Re-render without old buttons, keeping 199 unkeyed buttons
  container.clearChildren();
  const rebuilt = [];
  for (let i = 0; i < 199; i++) {
    const btn = document.createElement("button");
    container.appendChild(btn);
    rebuilt.push(btn);
  }

  stats.reset();
  assert.equal(restore(), true);
  assert.equal(document.activeElement, rebuilt[3], "Should restore unkeyed focus to bounded index 3");
  assert.ok(stats.getComputedStyleCalls <= 5, `Bounded restore at index 3 should scan <= 5 elements, got ${stats.getComputedStyleCalls}`);
  assert.ok(stats.getClientRectsCalls <= 5, `Bounded restore at index 3 should scan <= 5 elements, got ${stats.getClientRectsCalls}`);

  // Re-render shrinking container to 2 buttons -> clamps to last remaining button
  const restoreShrink = FocusManager.captureFocus(container);
  container.clearChildren();
  const shrunk0 = document.createElement("button");
  const shrunk1 = document.createElement("button");
  container.appendChild(shrunk0);
  container.appendChild(shrunk1);
  assert.equal(restoreShrink(), true);
  assert.equal(document.activeElement, shrunk1, "Should clamp unkeyed index to last remaining button");
}

console.log("OK: FocusManager.preserveFocus, captureFocus, short-circuit boundary scans, and Tab trap unit tests passed");
