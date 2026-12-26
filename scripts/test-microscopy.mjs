import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ROOT = new URL("../", import.meta.url);
const indexHtml = readFileSync(new URL("histology/microscopy/index.html", ROOT), "utf8");
const electronHtml = readFileSync(new URL("histology/microscopy/electron.html", ROOT), "utf8");
const lightJs = readFileSync(new URL("histology/microscopy/light.js", ROOT), "utf8");
const electronJs = readFileSync(new URL("histology/microscopy/electron.js", ROOT), "utf8");
const microscopyJs = readFileSync(new URL("histology/microscopy/microscopy.js", ROOT), "utf8");

function extractScriptSrcs(html) {
  const srcs = [];
  for (const match of html.matchAll(/<script\b([^>]*)>/gi)) {
    const attrs = match[1];
    const srcMatch = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    assert.ok(srcMatch, `Expected non-inline <script> with src, got: ${match[0]}`);
    srcs.push({
      src: srcMatch[1],
      defer: /\bdefer\b/i.test(attrs),
    });
  }
  return srcs;
}

// 1. Verify HTML entry pages: resource hints, static bank scripts, script ordering, and tab links
for (const [name, html, expectedBank, forbiddenBank] of [
  ["histology/microscopy/index.html", indexHtml, "light.js", "electron.js"],
  ["histology/microscopy/electron.html", electronHtml, "electron.js", "light.js"],
]) {
  assert.ok(
    html.includes('<link rel="preconnect" href="https://raw.githubusercontent.com">'),
    `${name} must declare preconnect hint for raw.githubusercontent.com`,
  );
  assert.ok(
    html.includes('<link rel="dns-prefetch" href="https://raw.githubusercontent.com">'),
    `${name} must declare dns-prefetch hint for raw.githubusercontent.com`,
  );
  assert.ok(
    html.includes('<a id="light-tab" href="index.html">'),
    `${name} must link #light-tab directly to index.html`,
  );
  assert.ok(
    html.includes('<a id="electron-tab" href="electron.html">'),
    `${name} must link #electron-tab directly to electron.html`,
  );

  const scripts = extractScriptSrcs(html);
  const bankIdx = scripts.findIndex((s) => s.src === expectedBank);
  const viewerIdx = scripts.findIndex((s) => s.src === "microscopy.js");
  const gateIdx = scripts.findIndex((s) => s.src === "../../holiday-gate.js");
  const skaterIdx = scripts.findIndex((s) => s.src === "../../christmas-skater.js");
  const forbiddenIdx = scripts.findIndex((s) => s.src === forbiddenBank);

  assert.ok(bankIdx >= 0, `${name} must declare static bank script ${expectedBank}`);
  assert.equal(scripts[bankIdx].defer, true, `${name} must defer ${expectedBank}`);
  assert.equal(forbiddenIdx, -1, `${name} must not declare ${forbiddenBank}`);
  assert.equal(skaterIdx, -1, `${name} must not eagerly declare christmas-skater.js`);
  assert.ok(viewerIdx > bankIdx, `${name} must load ${expectedBank} before microscopy.js`);
  assert.equal(scripts[viewerIdx].defer, true, `${name} must defer microscopy.js`);
  assert.ok(gateIdx > viewerIdx, `${name} must place ${expectedBank} and microscopy.js ahead of holiday-gate.js`);
}

// 2. Minimal DOM harness to test microscopy.js runtime behavior
class MockElement {
  constructor(tagName, id = "") {
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.children = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.dataset = {};
    this.style = {
      props: new Map(),
      setProperty(k, v) {
        this.props.set(k, v);
      },
    };
    this.listeners = new Map();
    this.hidden = false;
    this.disabled = false;
    this.value = "";
    this.textContent = "";
    this.className = "";
    this.open = false;
    this._src = "";
  }
  get src() {
    return this._src;
  }
  set src(val) {
    this._src = String(val);
    this.attributes.set("src", this._src);
  }
  setAttribute(name, value) {
    const str = String(value);
    this.attributes.set(name, str);
    if (name === "src") this._src = str;
  }
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  removeAttribute(name) {
    this.attributes.delete(name);
    if (name === "src") this._src = "";
  }
  append(...nodes) {
    for (const node of nodes) {
      if (node && typeof node === "object") {
        node.parentNode = this;
        this.children.push(node);
      }
    }
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this.append(...nodes);
  }
  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }
  contains(node) {
    if (node === this) return true;
    for (const child of this.children) {
      if (child === node || (typeof child.contains === "function" && child.contains(node))) {
        return true;
      }
    }
    return false;
  }
  querySelector(selector) {
    const target = selector.toUpperCase();
    for (const child of this.children) {
      if (child.tagName === target) return child;
      const nested = child.querySelector(selector);
      if (nested) return nested;
    }
    return null;
  }
  querySelectorAll(selector) {
    const parts = selector.split(",").map((s) => s.trim());
    const matches = [];
    const visit = (el) => {
      for (const child of el.children) {
        const hit = parts.some((part) => {
          if (part.startsWith(".")) return child.className.split(/\s+/).includes(part.slice(1));
          return child.tagName === part.toUpperCase();
        });
        if (hit) matches.push(child);
        visit(child);
      }
    };
    visit(this);
    return matches;
  }
  add(option) {
    this.append(option);
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  dispatch(type, event = {}) {
    for (const fn of this.listeners.get(type) || []) fn(event);
  }
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
    this.dispatch("close");
  }
  closest() {
    return null;
  }
}

function runMicroscopySession({
  pathname,
  search = "",
  pageType,
  preloadBankJs = null,
  saveData = false,
}) {
  const byId = new Map();
  const ids = [
    "light-tab",
    "electron-tab",
    "subtitle",
    "bank-status",
    "practice",
    "mode",
    "chapter",
    "chapters",
    "empty",
    "empty-text",
    "all",
    "question",
    "progress",
    "prev",
    "next",
    "photo",
    "stage",
    "image-status",
    "retry-image",
    "prompt",
    "form",
    "entry",
    "reveal",
    "answer",
    "results",
    "meaning",
    "source",
    "right",
    "wrong",
    "zoom",
    "zoom-photo",
    "close",
  ];
  for (const id of ids) {
    const el = new MockElement("div", id);
    if (id === "right") el.dataset.grade = "right";
    if (id === "wrong") el.dataset.grade = "wrong";
    byId.set(id, el);
  }

  const head = new MockElement("head");
  const appendedScripts = [];
  const origAppend = head.append.bind(head);
  head.append = (...nodes) => {
    origAppend(...nodes);
    for (const node of nodes) {
      if (node.tagName === "SCRIPT") {
        appendedScripts.push(node);
      }
    }
  };

  const documentListeners = new Map();
  const document = {
    title: "",
    head,
    documentElement: {
      dataset: pageType ? { microscopyType: pageType } : {},
    },
    getElementById(id) {
      return byId.get(id) || null;
    },
    createElement(tag) {
      return new MockElement(tag);
    },
    createElementNS(_ns, tag) {
      return new MockElement(tag);
    },
    addEventListener(type, fn) {
      if (!documentListeners.has(type)) documentListeners.set(type, []);
      documentListeners.get(type).push(fn);
    },
    dispatch(type, event) {
      for (const fn of documentListeners.get(type) || []) fn(event);
    },
  };

  const prefetchedImages = [];
  class MockImage {
    constructor() {
      this._src = "";
      this.decoding = "";
      this.fetchPriority = "";
      this.onload = null;
      this.onerror = null;
      prefetchedImages.push(this);
    }
    get src() {
      return this._src;
    }
    set src(val) {
      this._src = String(val);
    }
  }

  const storage = new Map();
  const localStorage = {
    getItem(k) {
      return storage.has(k) ? storage.get(k) : null;
    },
    setItem(k, v) {
      storage.set(k, String(v));
    },
  };

  class MockOption extends MockElement {
    constructor(text, value) {
      super("option");
      this.textContent = text;
      this.value = value;
    }
  }

  const windowObj = {};
  const sandbox = {
    window: windowObj,
    document,
    location: { pathname, search },
    navigator: { connection: saveData ? { saveData: true } : { saveData: false } },
    localStorage,
    URLSearchParams,
    Image: MockImage,
    Option: MockOption,
  };
  const context = vm.createContext(sandbox);

  if (preloadBankJs) {
    vm.runInContext(preloadBankJs, context);
  }
  vm.runInContext(microscopyJs, context);

  return {
    context,
    window: windowObj,
    document,
    byId,
    appendedScripts,
    prefetchedImages,
    storage,
    loadDynamicScript(scriptNode) {
      const src = scriptNode.src;
      const code = src === "electron.js" ? electronJs : lightJs;
      vm.runInContext(code, context);
      scriptNode.onload?.();
    },
  };
}

// 2a. Static light entry (index.html): parallel bootstrap, image priority, bounded deduplicated prefetch
{
  const session = runMicroscopySession({
    pathname: "/histology/microscopy/index.html",
    pageType: "light",
    preloadBankJs: lightJs,
  });

  assert.equal(session.appendedScripts.length, 0, "index.html must not dynamically inject light.js");
  assert.equal(session.document.title, "标本识图 · 光镜");
  assert.equal(session.byId.get("light-tab").getAttribute("aria-current"), "page");
  assert.equal(session.byId.get("subtitle").textContent, "305 张图 · 中英对照");

  const photo = session.byId.get("photo");
  const img0 = photo.querySelector("img");
  assert.ok(img0, "First slide image must be rendered");
  assert.equal(img0.fetchPriority, "high");
  assert.equal(img0.decoding, "async");
  assert.equal(session.prefetchedImages.length, 0, "Must not prefetch while active image is still downloading");

  // Finish loading slide 0 -> prefetches slides 1 and 2
  img0.onload();
  assert.equal(session.prefetchedImages.length, 2, "Must prefetch next 2 slides after slide 0 loads");
  assert.ok(session.prefetchedImages[0].src.endsWith("/light/002.jpg"));
  assert.ok(session.prefetchedImages[1].src.endsWith("/light/003.jpg"));
  assert.equal(session.prefetchedImages[0].fetchPriority, "low");
  assert.equal(session.prefetchedImages[0].decoding, "async");
  session.prefetchedImages.forEach((p) => p.onload?.());

  // Advance to slide 1 -> after load, only slide 3 (004a) should be newly prefetched
  session.byId.get("next").onclick();
  const img1 = photo.querySelector("img");
  assert.ok(img1.src.endsWith("/light/002.jpg"));
  assert.equal(img1.fetchPriority, "high");
  assert.equal(img1.decoding, "async");
  assert.equal(session.prefetchedImages.length, 2, "Must wait for active slide onload before prefetching");

  img1.onload();
  assert.equal(session.prefetchedImages.length, 3, "Must deduplicate already prefetched slide 2 and only prefetch slide 3");
  assert.ok(session.prefetchedImages[2].src.endsWith("/light/004a.jpg"));

  // Navigate back to slide 0 -> already prefetched slides 1 and 2 must not be requested again
  session.byId.get("prev").onclick();
  const imgBack = photo.querySelector("img");
  imgBack.onload();
  assert.equal(session.prefetchedImages.length, 3, "Must not re-prefetch already prefetched URLs");

  // Verify localStorage grading key preserved
  session.byId.get("right").onclick();
  assert.ok(session.storage.has("histology-light-microscope-v1"), "Light grading key must be preserved");
}

// 2b. Data-saver mode skips lookahead prefetching
{
  const session = runMicroscopySession({
    pathname: "/histology/microscopy/index.html",
    pageType: "light",
    preloadBankJs: lightJs,
    saveData: true,
  });
  const img0 = session.byId.get("photo").querySelector("img");
  img0.onload();
  assert.equal(session.prefetchedImages.length, 0, "Must skip lookahead prefetch when navigator.connection.saveData is true");
}

// 2c. Static electron entry (electron.html): no dynamic script injection, 147 cards, electron prefetch & key
{
  const session = runMicroscopySession({
    pathname: "/histology/microscopy/electron.html",
    pageType: "electron",
    preloadBankJs: electronJs,
  });

  assert.equal(session.appendedScripts.length, 0, "electron.html must not dynamically inject electron.js");
  assert.equal(session.document.title, "标本识图 · 电镜");
  assert.equal(session.byId.get("electron-tab").getAttribute("aria-current"), "page");
  assert.equal(session.byId.get("subtitle").textContent, "147 张图 · 中英对照");

  const img0 = session.byId.get("photo").querySelector("img");
  assert.ok(img0.src.endsWith("/electron/e1.jpg"));
  assert.equal(img0.fetchPriority, "high");
  assert.equal(img0.decoding, "async");
  img0.onload();
  assert.equal(session.prefetchedImages.length, 2);
  assert.ok(session.prefetchedImages[0].src.endsWith("/electron/e2.jpg"));
  assert.ok(session.prefetchedImages[1].src.endsWith("/electron/e3.jpg"));

  session.byId.get("wrong").onclick();
  assert.ok(session.storage.has("histology-em-microscope-v1"), "Electron grading key must be preserved");
}

// 2d. Legacy bookmark index.html?type=electron still loads 147-card electron bank
{
  const session = runMicroscopySession({
    pathname: "/histology/microscopy/index.html",
    search: "?type=electron",
    pageType: "light",
    preloadBankJs: lightJs,
  });

  assert.equal(session.appendedScripts.length, 1, "index.html?type=electron must load electron.js dynamically");
  assert.equal(session.appendedScripts[0].src, "electron.js");
  session.loadDynamicScript(session.appendedScripts[0]);

  assert.equal(session.document.title, "标本识图 · 电镜");
  assert.equal(session.byId.get("electron-tab").getAttribute("aria-current"), "page");
  assert.equal(session.byId.get("subtitle").textContent, "147 张图 · 中英对照");
  const img0 = session.byId.get("photo").querySelector("img");
  assert.ok(img0.src.endsWith("/electron/e1.jpg"));
}

console.log(
  "OK: microscopy static entry pages, preconnect hints, image priority attributes, bounded lookahead prefetch, saveData guard, and legacy ?type=electron compatibility",
);
