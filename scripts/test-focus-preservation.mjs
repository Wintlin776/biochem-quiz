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
      return this.hidden ? [] : [{ width: 100, height: 30 }];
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
      return { display: el.hidden ? "none" : "block", visibility: "visible" };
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

  return { window, document, FocusManager: window.FocusManager };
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

console.log("OK: FocusManager.preserveFocus and captureFocus unit tests passed (id/data-* matching, row/heading/container fallbacks, async user focus safety)");
