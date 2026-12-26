import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");

function matchSingleSelector(el, selector) {
  const s = selector.trim();
  if (!s) return false;
  if (s === "input" || s === "select" || s === "textarea" || s === "button" || s === "summary" || s === "img" || s === "svg") {
    return el.tagName === s.toUpperCase();
  }
  if (s === ".conceal") return el.classList.contains("conceal");
  if (s === ".skip-link") return el.classList.contains("skip-link");
  if (s === "a[href]") return el.tagName === "A" && el.hasAttribute("href");
  if (s === "area[href]") return el.tagName === "AREA" && el.hasAttribute("href");
  if (s === '[contenteditable]:not([contenteditable="false"])') {
    return el.hasAttribute("contenteditable") && el.getAttribute("contenteditable") !== "false";
  }
  if (s === "[contenteditable='true']" || s === '[contenteditable="true"]') {
    return el.getAttribute("contenteditable") === "true";
  }
  if (s === "[inert]") return Boolean(el.inert);
  if (s === "details:not([open])") return el.tagName === "DETAILS" && !el.hasAttribute("open");
  if (s === "button:not([disabled])") return el.tagName === "BUTTON" && !el.disabled;
  if (s === "input:not([disabled]):not([type='hidden'])") {
    return el.tagName === "INPUT" && !el.disabled && el.getAttribute("type") !== "hidden";
  }
  if (s === "select:not([disabled])") return el.tagName === "SELECT" && !el.disabled;
  if (s === "textarea:not([disabled])") return el.tagName === "TEXTAREA" && !el.disabled;
  if (s === "[tabindex]:not([tabindex='-1'])") {
    return el.hasAttribute("tabindex") && el.getAttribute("tabindex") !== "-1";
  }
  const roleMatch = s.match(/^\[role="([^"]+)"\]$/);
  if (roleMatch) return el.getAttribute("role") === roleMatch[1];
  return false;
}

class MockClassList {
  constructor(initial = []) {
    this._set = new Set(initial);
  }
  add(...names) {
    names.forEach((n) => this._set.add(n));
  }
  remove(...names) {
    names.forEach((n) => this._set.delete(n));
  }
  contains(name) {
    return this._set.has(name);
  }
}

class MockElement {
  constructor(tagName, { id = "", classes = [], attrs = {} } = {}, doc = null) {
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.classList = new MockClassList(classes);
    this.attributes = new Map(Object.entries(attrs));
    this.dataset = {};
    this.children = [];
    this.parentElement = null;
    this.hidden = false;
    this.disabled = false;
    this.inert = false;
    this.open = false;
    this.value = "";
    this.textContent = "";
    this.alt = "";
    this.src = "";
    this.width = 0;
    this.height = 0;
    this.lang = "";
    this.isContentEditable = false;
    this.style = {
      _props: new Map(),
      setProperty(k, v) {
        this._props.set(k, String(v));
      },
      getPropertyValue(k) {
        return this._props.get(k) || "";
      },
    };
    this._listeners = new Map();
    this._doc = doc;
    this.onclick = null;
    this.onsubmit = null;
    this.oninput = null;
    this.onload = null;
    this.onerror = null;
  }
  get className() {
    return Array.from(this.classList._set).join(" ");
  }
  set className(val) {
    this.classList = new MockClassList(String(val).split(/\s+/).filter(Boolean));
  }
  get isConnected() {
    let cur = this;
    while (cur) {
      if (cur === this._doc?.body || cur === this._doc?.head) return true;
      cur = cur.parentElement;
    }
    return false;
  }
  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  append(...nodes) {
    for (const node of nodes) {
      if (node instanceof MockElement) {
        this.appendChild(node);
      }
    }
  }
  add(opt) {
    this.appendChild(opt);
  }
  replaceChildren(...nodes) {
    for (const c of this.children) c.parentElement = null;
    this.children = [];
    this.append(...nodes);
  }
  remove() {
    if (!this.parentElement) return;
    const idx = this.parentElement.children.indexOf(this);
    if (idx >= 0) this.parentElement.children.splice(idx, 1);
    this.parentElement = null;
  }
  setAttribute(name, value) {
    const str = String(value);
    this.attributes.set(name, str);
    if (name === "contenteditable") {
      this.isContentEditable = str !== "false";
    }
  }
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  hasAttribute(name) {
    return this.attributes.has(name);
  }
  removeAttribute(name) {
    this.attributes.delete(name);
    if (name === "src") this.src = "";
  }
  contains(other) {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }
  matches(selectorList) {
    return selectorList.split(",").some((sel) => matchSingleSelector(this, sel));
  }
  closest(selectorList) {
    let cur = this;
    while (cur) {
      if (cur.matches(selectorList)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
  querySelectorAll(selectorList) {
    const out = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (child.matches(selectorList)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selectorList) {
    return this.querySelectorAll(selectorList)[0] || null;
  }
  getClientRects() {
    return this.hidden ? [] : [{ width: 100, height: 24 }];
  }
  focus() {
    if (this._doc && !this.disabled && !this.hidden) {
      this._doc.activeElement = this;
    }
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) {
    this._listeners.get(type)?.delete(fn);
  }
  dispatchEvent(event) {
    const evt = {
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      target: this,
      ...event,
    };
    for (const fn of this._listeners.get(evt.type) || []) {
      fn(evt);
    }
    return !evt.defaultPrevented;
  }
  showModal() {
    this.open = true;
  }
  close() {
    if (!this.open) return;
    this.open = false;
    this.dispatchEvent({ type: "close", target: this });
  }
}

function createMicroscopyEnv(search = "") {
  const byId = new Map();
  const docListeners = new Map();
  const rafQueue = [];

  const doc = {
    title: "",
    readyState: "complete",
    activeElement: null,
    head: null,
    body: null,
    documentElement: null,
    getElementById(id) {
      return byId.get(id) || null;
    },
    createElement(tag) {
      return new MockElement(tag, {}, doc);
    },
    createElementNS(_ns, tag) {
      return new MockElement(tag, {}, doc);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      const evt = {
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        ...event,
      };
      for (const fn of docListeners.get(evt.type) || []) {
        fn(evt);
      }
      return evt;
    },
    querySelector(sel) {
      return this.body.querySelector(sel);
    },
    querySelectorAll(sel) {
      return this.body.querySelectorAll(sel);
    },
  };

  doc.documentElement = new MockElement("html", {}, doc);
  doc.head = new MockElement("head", {}, doc);
  doc.body = new MockElement("body", {}, doc);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);

  function addEl(tag, opts = {}, parent = doc.body) {
    const el = new MockElement(tag, opts, doc);
    if (opts.id) byId.set(opts.id, el);
    parent.appendChild(el);
    return el;
  }

  const skipLink = addEl("a", { classes: ["skip-link"], attrs: { href: "#main-content" } });
  const lightTab = addEl("a", { id: "light-tab", attrs: { href: "index.html" } });
  const electronTab = addEl("a", { id: "electron-tab", attrs: { href: "index.html?type=electron" } });
  addEl("p", { id: "subtitle" });
  addEl("p", { id: "bank-status" });
  addEl("div", { id: "practice" });
  addEl("select", { id: "mode" });
  addEl("select", { id: "chapter" });
  addEl("nav", { id: "chapters" });
  addEl("div", { id: "empty" });
  addEl("p", { id: "empty-text" });
  addEl("button", { id: "all" });
  addEl("div", { id: "question" });
  addEl("span", { id: "progress" });
  addEl("button", { id: "prev" });
  addEl("button", { id: "next" });
  const photo = addEl("span", { id: "photo" });
  const stage = addEl("button", { id: "stage" });
  addEl("p", { id: "image-status" });
  addEl("button", { id: "retry-image" });
  addEl("h2", { id: "prompt" });
  const form = addEl("form", { id: "form" });
  addEl("input", { id: "entry" }, form);
  const reveal = addEl("button", { id: "reveal" }, form);
  addEl("section", { id: "answer" });
  addEl("ol", { id: "results" });
  addEl("p", { id: "meaning" });
  addEl("p", { id: "source" });
  const rightBtn = addEl("button", { id: "right" });
  rightBtn.dataset.grade = "right";
  const wrongBtn = addEl("button", { id: "wrong" });
  wrongBtn.dataset.grade = "wrong";
  const zoom = addEl("dialog", { id: "zoom" });
  const closeBtn = addEl("button", { id: "close" }, zoom);
  const zoomPhoto = addEl("div", { id: "zoom-photo" }, zoom);

  const storage = new Map();
  const windowObj = {
    document: doc,
    location: { search },
    HTMLElement: MockElement,
    Element: MockElement,
    Node: MockElement,
    URLSearchParams,
    Option: class MockOption extends MockElement {
      constructor(text, value) {
        super("option", {}, doc);
        this.textContent = text;
        this.value = value;
      }
    },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    getComputedStyle: () => ({ display: "block", visibility: "visible" }),
    requestAnimationFrame(fn) {
      rafQueue.push(fn);
      return rafQueue.length;
    },
    cancelAnimationFrame(id) {
      if (rafQueue[id - 1]) rafQueue[id - 1] = null;
    },
  };
  windowObj.window = windowObj;

  const ctx = vm.createContext(windowObj);

  // Load LiveAnnouncer & FocusManager
  vm.runInContext(fs.readFileSync(path.join(ROOT, "live-announcer.js"), "utf8"), ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "focus-manager.js"), "utf8"), ctx);

  // Spy on LiveAnnouncer.announce while still executing real implementation
  const announcements = [];
  const origAnnounce = windowObj.LiveAnnouncer.announce;
  windowObj.LiveAnnouncer.announce = (msg, priority) => {
    announcements.push({ msg, priority });
    return origAnnounce(msg, priority);
  };

  // Load microscopy.js
  vm.runInContext(
    fs.readFileSync(path.join(ROOT, "histology/microscopy/microscopy.js"), "utf8"),
    ctx,
  );

  // Trigger bank script load
  const bankScript = doc.head.children.find((c) => c.tagName === "SCRIPT");
  assert.ok(bankScript, "microscopy.js should append bank data script");
  const bankFile = path.join(ROOT, "histology/microscopy", bankScript.src);
  vm.runInContext(fs.readFileSync(bankFile, "utf8"), ctx);
  bankScript.onload();

  // Simulate image loaded so #stage is enabled
  const firstImg = photo.querySelector("img");
  if (firstImg && typeof firstImg.onload === "function") {
    firstImg.onload();
  }

  return {
    doc,
    window: windowObj,
    announcements,
    flushRaf() {
      while (rafQueue.length) {
        const fn = rafQueue.shift();
        if (fn) fn();
      }
    },
    els: { skipLink, lightTab, electronTab, photo, stage, form, reveal, rightBtn, wrongBtn, zoom, closeBtn, zoomPhoto },
  };
}

// 1. HTML script include order check
{
  const html = fs.readFileSync(path.join(ROOT, "histology/microscopy/index.html"), "utf8");
  const liveIdx = html.indexOf('<script src="../../live-announcer.js" defer></script>');
  const focusIdx = html.indexOf('<script src="../../focus-manager.js" defer></script>');
  const microIdx = html.indexOf('<script src="microscopy.js" defer></script>');
  assert.ok(liveIdx !== -1, "index.html should load ../../live-announcer.js with defer");
  assert.ok(focusIdx !== -1, "index.html should load ../../focus-manager.js with defer");
  assert.ok(microIdx !== -1, "index.html should load microscopy.js with defer");
  assert.ok(focusIdx < microIdx, "focus-manager.js must load before microscopy.js");
}

// 2. Dynamic alt text (light + electron) before and after reveal + zoom-photo
for (const [label, search, expectedType] of [
  ["light", "", "光镜"],
  ["electron", "?type=electron", "电镜"],
]) {
  const env = createMicroscopyEnv(search);
  const bank = env.window.MicroscopyBank;
  const firstCard = bank.cards[0];
  const img = env.els.photo.querySelector("img");
  assert.ok(img, `${label}: #photo should contain an img`);

  const preAlt = img.alt;
  assert.ok(preAlt.includes(expectedType), `${label}: pre-reveal alt includes microscopy type`);
  assert.ok(preAlt.includes(bank.chapters[firstCard.c]), `${label}: pre-reveal alt includes chapter name`);
  assert.ok(preAlt.includes(`第 1 / ${bank.cards.length} 题`), `${label}: pre-reveal alt includes slide position`);
  assert.ok(preAlt.includes(`共 ${firstCard.m.length} 处标记`), `${label}: pre-reveal alt includes marker count`);
  for (const [, , structureLabel] of firstCard.m) {
    assert.ok(!preAlt.includes(structureLabel), `${label}: pre-reveal alt must NOT spoil structure "${structureLabel}"`);
  }

  // Open zoom before reveal -> zoom-photo gets pre-reveal alt
  env.els.stage.onclick();
  const zoomImgPre = env.els.zoomPhoto.querySelector("img");
  assert.equal(zoomImgPre.alt, preAlt, `${label}: #zoom-photo img gets pre-reveal alt`);
  env.els.closeBtn.onclick();

  // Reveal answer -> #photo img.alt updates with Chinese structure labels
  env.els.reveal.focus();
  env.els.form.onsubmit({ preventDefault() {} });
  const postAlt = env.els.photo.querySelector("img").alt;
  for (const [, , structureLabel] of firstCard.m) {
    assert.ok(postAlt.includes(structureLabel), `${label}: post-reveal alt includes "${structureLabel}"`);
  }
  assert.equal(env.doc.activeElement, env.els.reveal, `${label}: reveal keeps focus on #reveal`);

  // Open zoom after reveal -> #zoom-photo gets post-reveal alt
  env.els.stage.onclick();
  const zoomImgPost = env.els.zoomPhoto.querySelector("img");
  assert.equal(zoomImgPost.alt, postAlt, `${label}: #zoom-photo img gets post-reveal alt`);
  env.els.closeBtn.onclick();

  // Collapse answer -> #photo img.alt reverts to pre-reveal alt
  env.els.form.onsubmit({ preventDefault() {} });
  assert.equal(env.els.photo.querySelector("img").alt, preAlt, `${label}: collapsed alt reverts to pre-reveal`);
}

// 3. LiveAnnouncer polite announcements on reveal, collapse, #right, #wrong without moving focus
{
  const env = createMicroscopyEnv("");
  env.els.reveal.focus();
  env.els.form.onsubmit({ preventDefault() {} });
  assert.equal(env.announcements.length, 1);
  assert.equal(env.announcements[0].priority, "polite");
  assert.ok(env.announcements[0].msg.includes("已显示答案"));
  assert.equal(env.doc.activeElement, env.els.reveal);

  env.els.rightBtn.focus();
  env.els.rightBtn.onclick();
  assert.equal(env.announcements.length, 2);
  assert.equal(env.announcements[1].priority, "polite");
  assert.ok(env.announcements[1].msg.includes("答对"));
  assert.equal(env.doc.activeElement, env.els.rightBtn);

  env.els.wrongBtn.focus();
  env.els.wrongBtn.onclick();
  assert.equal(env.announcements.length, 3);
  assert.equal(env.announcements[2].priority, "polite");
  assert.ok(env.announcements[2].msg.includes("答错"));
  assert.equal(env.doc.activeElement, env.els.wrongBtn);

  env.els.reveal.focus();
  env.els.form.onsubmit({ preventDefault() {} });
  assert.equal(env.announcements.length, 4);
  assert.equal(env.announcements[3].priority, "polite");
  assert.ok(env.announcements[3].msg.includes("已收起答案"));
  assert.equal(env.doc.activeElement, env.els.reveal);
}

// 4. FocusManager modal dialog focus, Tab trap, and restoration to #stage
{
  const env = createMicroscopyEnv("");

  // Triggered from #stage, closed via #close
  env.els.stage.focus();
  env.els.stage.onclick();
  assert.equal(env.els.zoom.open, true);
  assert.equal(env.doc.activeElement, env.els.closeBtn, "Opening #zoom focuses #close");

  // Tab stays trapped on #close (only focusable control inside #zoom)
  let prevented = false;
  env.els.zoom.dispatchEvent({
    type: "keydown",
    key: "Tab",
    shiftKey: false,
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, true, "Tab inside #zoom is trapped");
  assert.equal(env.doc.activeElement, env.els.closeBtn);

  env.els.closeBtn.onclick();
  assert.equal(env.els.zoom.open, false);
  assert.equal(env.doc.activeElement, env.els.stage, "Closing via #close restores focus to #stage");

  // Triggered from #photo (non-focusable), closed via backdrop click -> restores focus to #stage
  env.doc.activeElement = env.doc.body;
  env.els.photo.onclick();
  assert.equal(env.els.zoom.open, true);
  assert.equal(env.doc.activeElement, env.els.closeBtn);
  env.els.zoom.dispatchEvent({ type: "click", target: env.els.zoom });
  assert.equal(env.els.zoom.open, false);
  assert.equal(env.doc.activeElement, env.els.stage, "Backdrop click restores focus to #stage when opened via #photo");

  // Triggered from #photo, closed via native close (Escape) -> restores focus to #stage
  env.els.photo.onclick();
  assert.equal(env.doc.activeElement, env.els.closeBtn);
  env.els.zoom.close();
  assert.equal(env.doc.activeElement, env.els.stage, "Escape/close restores focus to #stage");
}

// 5. Global keydown guards on interactive controls
{
  const env = createMicroscopyEnv("");
  const textarea = env.doc.createElement("textarea");
  const editable = env.doc.createElement("div");
  editable.setAttribute("contenteditable", "true");
  const roleBtn = env.doc.createElement("div");
  roleBtn.setAttribute("role", "button");
  env.doc.body.append(textarea, editable, roleBtn);

  const guardedTargets = [
    [".skip-link", env.els.skipLink],
    ["a[href] (#light-tab)", env.els.lightTab],
    ["textarea", textarea],
    ["[contenteditable]", editable],
    ['[role="button"]', roleBtn],
  ];

  for (const [name, target] of guardedTargets) {
    for (const key of [" ", "ArrowRight", "ArrowLeft"]) {
      const evt = env.doc.dispatchEvent({ type: "keydown", key, target });
      assert.equal(evt.defaultPrevented, false, `${key} on ${name} must not trigger microscopy shortcut`);
      assert.equal(env.doc.getElementById("progress").textContent, "第 1 / 305 题");
      assert.equal(env.doc.getElementById("answer").hidden, true);
    }
  }

  // Non-interactive target (document.body) still triggers shortcuts
  const spaceEvt = env.doc.dispatchEvent({ type: "keydown", key: " ", target: env.doc.body });
  assert.equal(spaceEvt.defaultPrevented, true, "Space on body toggles answer");
  assert.equal(env.doc.getElementById("answer").hidden, false);

  const rightEvt = env.doc.dispatchEvent({ type: "keydown", key: "ArrowRight", target: env.doc.body });
  assert.equal(rightEvt.defaultPrevented, true, "ArrowRight on body advances slide");
  assert.equal(env.doc.getElementById("progress").textContent, "第 2 / 305 题");
}

console.log("OK: microscopy accessibility checks passed");
