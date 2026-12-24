import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");

// Load real 2,174-question, 27-chapter biochemistry dataset
const manifest = JSON.parse(readFileSync(path.join(ROOT, "data/manifest.json"), "utf8"));
const allQuestions = [];
for (const ch of manifest.chapters) {
  const shardPath = path.join(ROOT, `data/shards/ch${String(ch.chapter).padStart(2, "0")}.json`);
  const qs = JSON.parse(readFileSync(shardPath, "utf8"));
  allQuestions.push(...qs);
}
assert.equal(manifest.chapters.length, 27, "Expected 27 chapters in manifest");
assert.equal(allQuestions.length, 2174, "Expected 2,174 questions across shards");

// Minimal DOM implementation sufficient to mount & exercise app.js exam setup
class MockClassList {
  constructor(el) {
    this.el = el;
    this._set = new Set();
  }
  _syncFromAttr(str) {
    this._set = new Set(String(str || "").split(/\s+/).filter(Boolean));
  }
  _syncToAttr() {
    this.el._attrs.set("class", [...this._set].join(" "));
  }
  add(...names) {
    for (const n of names) if (n) this._set.add(n);
    this._syncToAttr();
  }
  remove(...names) {
    for (const n of names) this._set.delete(n);
    this._syncToAttr();
  }
  toggle(name, force) {
    const on = force === undefined ? !this._set.has(name) : !!force;
    if (on) this._set.add(name);
    else this._set.delete(name);
    this._syncToAttr();
    return on;
  }
  contains(name) {
    return this._set.has(name);
  }
}

class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.nodeType = 1;
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.children = [];
    this._attrs = new Map();
    this.classList = new MockClassList(this);
    this.style = { setProperty() {}, removeProperty() {} };
    this._listeners = new Map();
    this._text = "";
    this._value = "";
    this.checked = false;
    this.disabled = false;
    this.open = false;
    this.inert = false;
    this.scrollTop = 0;
    this.dataset = new Proxy({}, {
      get: (_, prop) => {
        const attr = "data-" + String(prop).replace(/[A-Z]/g, m => "-" + m.toLowerCase());
        return this._attrs.get(attr);
      },
      set: (_, prop, val) => {
        const attr = "data-" + String(prop).replace(/[A-Z]/g, m => "-" + m.toLowerCase());
        this._attrs.set(attr, String(val));
        return true;
      },
    });
  }
  get id() { return this._attrs.get("id") || ""; }
  set id(v) { this.setAttribute("id", v); }
  get className() { return this._attrs.get("class") || ""; }
  set className(v) { this.setAttribute("class", v); }
  get value() {
    if (this.tagName === "SELECT") {
      const opts = this.querySelectorAll("option");
      if (opts.some(o => o.value === this._value)) return this._value;
      return opts.length ? opts[0].value : "";
    }
    return this._value;
  }
  set value(v) {
    this._value = String(v ?? "");
  }
  get nextSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.children.indexOf(this);
    return idx >= 0 && idx + 1 < this.parentNode.children.length
      ? this.parentNode.children[idx + 1]
      : null;
  }
  setAttribute(name, val) {
    const k = name.toLowerCase();
    const s = String(val ?? "");
    this._attrs.set(k, s);
    if (k === "class") this.classList._syncFromAttr(s);
    if (k === "value") this._value = s;
    if (k === "checked") this.checked = true;
    if (k === "id" && s) this.ownerDocument._byId.set(s, this);
  }
  getAttribute(name) {
    const k = name.toLowerCase();
    return this._attrs.has(k) ? this._attrs.get(k) : null;
  }
  hasAttribute(name) {
    return this._attrs.has(name.toLowerCase());
  }
  removeAttribute(name) {
    this._attrs.delete(name.toLowerCase());
  }
  appendChild(child) {
    if (child.parentNode) child.remove();
    child.parentNode = this;
    this.children.push(child);
    this._registerIds(child);
    return child;
  }
  insertBefore(child, refNode) {
    if (child.parentNode) child.remove();
    child.parentNode = this;
    if (!refNode) {
      this.children.push(child);
    } else {
      const idx = this.children.indexOf(refNode);
      if (idx === -1) this.children.push(child);
      else this.children.splice(idx, 0, child);
    }
    this._registerIds(child);
    return child;
  }
  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx !== -1) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }
  _registerIds(node) {
    if (node.id) this.ownerDocument._byId.set(node.id, node);
    for (const c of node.children) this._registerIds(c);
  }
  get textContent() {
    if (!this.children.length) return this._text;
    return this._text + this.children.map(c => c.textContent).join("");
  }
  set textContent(v) {
    this.children = [];
    this._text = String(v ?? "");
  }
  set innerHTML(html) {
    this.children = [];
    this._text = "";
    parseHtmlInto(String(html || ""), this, this.ownerDocument);
  }
  get innerHTML() {
    if (!this.children.length) return this._text;
    return this.children.map(c => `<${c.tagName.toLowerCase()}>${c.innerHTML}</${c.tagName.toLowerCase()}>`).join("");
  }
  matches(selector) {
    const parts = selector.trim().split(/\s+/);
    if (parts.length > 1) {
      if (!matchesSimple(this, parts[parts.length - 1])) return false;
      let cur = this.parentNode;
      let idx = parts.length - 2;
      while (cur && idx >= 0) {
        if (matchesSimple(cur, parts[idx])) idx--;
        cur = cur.parentNode;
      }
      return idx < 0;
    }
    return matchesSimple(this, parts[0]);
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
    const results = [];
    const walk = node => {
      for (const child of node.children) {
        if (child.matches(selector)) results.push(child);
        walk(child);
      }
    };
    walk(this);
    return results;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this._listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx !== -1) list.splice(idx, 1);
  }
  dispatchEvent(ev) {
    ev.target = ev.target || this;
    let cur = this;
    while (cur) {
      ev.currentTarget = cur;
      const list = cur._listeners.get(ev.type);
      if (list) {
        for (const fn of list.slice()) fn(ev);
      }
      cur = ev.bubbles ? cur.parentNode : null;
    }
  }
  focus() {}
  showModal() { this.open = true; }
  close() { this.open = false; }
  getBoundingClientRect() { return { top: 0, left: 0, width: 100, height: 40 }; }
}

function matchesSimple(el, sel) {
  let rem = sel;
  const tagMatch = rem.match(/^([a-zA-Z0-9_-]+)/);
  if (tagMatch) {
    if (el.tagName !== tagMatch[1].toUpperCase()) return false;
    rem = rem.slice(tagMatch[0].length);
  }
  const attrRe = /\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/g;
  let m;
  while ((m = attrRe.exec(rem))) {
    const val = el.getAttribute(m[1]);
    if (m[2] !== undefined) {
      if (val !== m[2]) return false;
    } else if (val === null) {
      return false;
    }
  }
  rem = rem.replace(attrRe, "");
  const idMatch = rem.match(/#([a-zA-Z0-9_-]+)/);
  if (idMatch && el.id !== idMatch[1]) return false;
  const clsMatches = rem.match(/\.([a-zA-Z0-9_-]+)/g) || [];
  for (const c of clsMatches) {
    if (!el.classList.contains(c.slice(1))) return false;
  }
  return true;
}

const VOID_TAGS = new Set(["input", "br", "hr", "img", "meta", "link"]);
function parseHtmlInto(html, root, doc) {
  const stack = [root];
  const tokenRe = /<\/([a-zA-Z0-9]+)\s*>|<([a-zA-Z0-9]+)([^>]*?)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = tokenRe.exec(html))) {
    const parent = stack[stack.length - 1];
    if (m[1]) {
      if (stack.length > 1) stack.pop();
    } else if (m[2]) {
      const tag = m[2].toLowerCase();
      const attrStr = m[3] || "";
      const selfClose = !!m[4] || VOID_TAGS.has(tag);
      const el = new MockElement(tag, doc);
      const attrRe = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
      let am;
      while ((am = attrRe.exec(attrStr))) {
        el.setAttribute(am[1], am[2] ?? "");
      }
      parent.appendChild(el);
      if (!selfClose) stack.push(el);
    } else if (m[5]) {
      const txt = m[5]
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, "&");
      parent._text += txt;
    }
  }
}

function createHarness(initialQuestions = allQuestions) {
  const doc = {
    _byId: new Map(),
    _bySel: new Map(),
    hidden: false,
    documentElement: null,
    body: null,
    createElement(tag) {
      return new MockElement(tag, this);
    },
    getElementById(id) {
      if (!this._byId.has(id)) {
        const el = new MockElement("div", this);
        el.id = id;
        this._byId.set(id, el);
      }
      return this._byId.get(id);
    },
    querySelector(sel) {
      if (!this._bySel.has(sel)) {
        this._bySel.set(sel, new MockElement("div", this));
      }
      return this._bySel.get(sel);
    },
    querySelectorAll() { return []; },
    addEventListener() {},
  };
  doc.documentElement = new MockElement("html", doc);
  doc.documentElement.dataset.course = "biochem";
  doc.body = new MockElement("body", doc);

  const storage = new Map();
  const localStorage = {
    getItem: k => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: k => storage.delete(k),
  };

  const loadedChapters = new Set(initialQuestions.map(q => q.chapter));
  let chunkCallback = null;
  const loader = {
    loadInitial: () => Promise.resolve({
      meta: manifest.meta,
      chapters: manifest.chapters,
      questions: initialQuestions.slice(),
    }),
    isChapterLoaded: ch => loadedChapters.has(ch),
    onChunk(cb) { chunkCallback = cb; },
    startBackgroundPrefetch() {},
  };

  const sandbox = {
    window: null,
    document: doc,
    localStorage,
    location: { protocol: "https:", hostname: "example.test", pathname: "/biochem.html", search: "", hash: "" },
    navigator: { userAgent: "node-test" },
    history: { replaceState() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    innerWidth: 1440,
    innerHeight: 900,
    scrollTo() {},
    setTimeout: fn => { fn(); return 1; },
    clearTimeout() {},
    setInterval: () => 1,
    clearInterval() {},
    requestAnimationFrame: fn => fn(),
    fetch: () => Promise.resolve({ ok: true, status: 200, json: async () => ({}) }),
    console,
    Date,
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    Promise,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    URL,
    URLSearchParams,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.CourseLoader = { createLoader: () => loader };

  const ctx = vm.createContext(sandbox);
  vm.runInContext(readFileSync(path.join(ROOT, "course-config.js"), "utf8"), ctx);

  // Inject test-only export handle inside boot() without altering app.js on disk
  const appSrc = readFileSync(path.join(ROOT, "app.js"), "utf8");
  const marker = "  } // end boot()";
  assert.ok(appSrc.includes(marker), "Expected boot() end marker in app.js");
  const instrumented = appSrc.replace(
    marker,
    `  window.__EXAM_TEST__ = { state, memory, QUESTIONS, CHAPTERS, computeExamSetupStats, buildExamPool, isObjectiveExamKey, renderExamSetup, updateExamSetup, examTypeKeys };\n${marker}`
  );
  vm.runInContext(instrumented, ctx);

  return {
    ctx,
    doc,
    sandbox,
    emitChunk: (chNum, qs) => chunkCallback && chunkCallback(chNum, qs),
  };
}

// --- Test 1: Parity between computeExamSetupStats and buildExamPool across all scopes, chapters, types, and tags ---
{
  const { doc, sandbox } = createHarness(allQuestions);
  await new Promise(r => setImmediate(r));
  const api = sandbox.__EXAM_TEST__;
  assert.ok(api, `Expected app.js boot() to initialize test hooks (body: ${doc.body.textContent})`);

  // Seed realistic tags and wrong records:
  // - Chapter 2 marked outOfScope, Chapter 5 marked poop, Chapter 6 marked both
  api.memory.prefs.chapterTags = {
    "2": { outOfScope: true, poop: false },
    "5": { outOfScope: false, poop: true },
    "6": { outOfScope: true, poop: true },
  };
  // - Individual question tags and wrong/resolved statuses
  const q1 = api.QUESTIONS.find(q => q.chapter === 1 && q.type === "mcq");
  const q2 = api.QUESTIONS.find(q => q.chapter === 1 && q.type === "term");
  const q3 = api.QUESTIONS.find(q => q.chapter === 3 && q.type === "mcq");
  const q4 = api.QUESTIONS.find(q => q.chapter === 7 && q.type === "mcq");
  const q5 = api.QUESTIONS.find(q => q.chapter === 14 && q.type === "short");
  api.memory.records[q1.id] = { status: "wrong", wrongResolved: false, outOfScope: false, poop: false };
  api.memory.records[q2.id] = { status: "fuzzy", wrongResolved: false, outOfScope: true, poop: false };
  api.memory.records[q3.id] = { status: "wrong", wrongResolved: true, outOfScope: false, poop: true };
  api.memory.records[q4.id] = { status: "unmastered", wrongResolved: false, outOfScope: false, poop: false };
  api.memory.records[q5.id] = { status: "wrong", wrongResolved: false, outOfScope: false, poop: false };

  api.state.mode = "exam";
  api.state.view = "examSetup";
  api.renderExamSetup();

  const scopes = [
    "all",
    "part1", "part2", "part3", "part4",
    "wrong", "excluded", "outOfScope", "poop",
    "ch:1", "ch:2", "ch:5", "ch:6", "ch:7", "ch:27",
  ];
  const chapterSets = [
    [],
    [1],
    [1, 2, 5, 7],
    api.CHAPTERS.map(c => c.chapter),
  ];
  const typeSets = [
    new Set(), // all types
    new Set(["mcq", "A1", "A2", "B1"]), // objective defaults
    new Set(["A1"]),
    new Set(["term", "short"]),
    new Set(["short"]),
  ];

  const sourceModes = ["preset", "chapters"];
  let checkedCombos = 0;
  for (const sourceMode of sourceModes) {
    for (const types of typeSets) {
      for (const scope of scopes) {
        for (const chList of chapterSets) {
          api.state.exam.sourceMode = sourceMode;
          api.state.exam.types = new Set(types);
          api.state.exam.scope = scope;
          api.state.exam.chapters = new Set(chList);

          const stats = api.computeExamSetupStats();
          const pool = api.buildExamPool();

          assert.equal(
            stats.poolCount,
            pool.length,
            `poolCount mismatch for mode=${sourceMode}, scope=${scope}, chapters=[${chList}], types=[${[...types]}]`
          );
          const expectedObjCount = pool.filter(q => q.type === "mcq").length;
          assert.equal(
            stats.poolObjCount,
            expectedObjCount,
            `poolObjCount mismatch for mode=${sourceMode}, scope=${scope}, chapters=[${chList}], types=[${[...types]}]`
          );

          // Verify chapterActiveCounts matches active non-excluded type-matched questions per chapter
          const savedMode = api.state.exam.sourceMode;
          const savedScope = api.state.exam.scope;
          const savedChapters = api.state.exam.chapters;
          api.state.exam.sourceMode = "preset";
          api.state.exam.scope = "all";
          api.state.exam.chapters = new Set();
          const allActivePool = api.buildExamPool({ ignoreChapters: true });
          api.state.exam.sourceMode = savedMode;
          api.state.exam.scope = savedScope;
          api.state.exam.chapters = savedChapters;

          const expectedByChapter = new Map();
          for (const q of allActivePool) {
            expectedByChapter.set(q.chapter, (expectedByChapter.get(q.chapter) || 0) + 1);
          }
          for (const c of api.CHAPTERS) {
            assert.equal(
              stats.chapterActiveCounts.get(c.chapter) || 0,
              expectedByChapter.get(c.chapter) || 0,
              `chapterActiveCounts mismatch for ch=${c.chapter}, mode=${sourceMode}, scope=${scope}`
            );
          }
          checkedCombos++;
        }
      }
    }
  }
  assert.equal(checkedCombos, sourceModes.length * scopes.length * chapterSets.length * typeSets.length);

  // --- Test 2: DOM node identity preserved across clicks & keystrokes + PR #78 sourceMode & live scorecard ---
  api.state.exam.sourceMode = "preset";
  api.state.exam.scope = "all";
  api.state.exam.chapters = new Set();
  api.state.exam.types = new Set(["mcq", "A1", "A2", "B1"]);
  api.state.exam.size = 20;
  api.state.exam.customSize = "";
  api.renderExamSetup();

  const sourceSwitch = doc.getElementById("examSourceSwitch");
  const presetModeBtn = sourceSwitch.querySelector('button[data-source-mode="preset"]');
  const chaptersModeBtn = sourceSwitch.querySelector('button[data-source-mode="chapters"]');
  const presetRow = doc.getElementById("examPresetRow");
  const chaptersRow = doc.getElementById("examChaptersRow");
  const scopeSelect = doc.getElementById("examScopeSelect");
  const chapterPicks = doc.getElementById("examChapterPicks");
  const ch1Checkbox = chapterPicks.querySelector('input[data-exam-ch="1"]');
  const typePills = doc.getElementById("examTypePills");
  const allTypeBtn = typePills.querySelector('button[data-exam-type="all"]');
  const termTypeBtn = typePills.querySelector('button[data-exam-type="term"]');
  const sizePills = doc.getElementById("examSizePills");
  const size50Btn = sizePills.querySelector('button[data-size="50"]');
  const sizeInput = doc.getElementById("examSizeInput");
  const previewSource = doc.getElementById("examPreviewSource");
  const previewAvail = doc.getElementById("examPreviewAvail");
  const previewTarget = doc.getElementById("examPreviewTarget");
  const previewObj = doc.getElementById("examPreviewObj");
  const previewSubj = doc.getElementById("examPreviewSubj");
  const previewNote = doc.getElementById("examPreviewNote");
  const startBtn = doc.getElementById("btnStartExam");

  // Trigger scope change in preset mode
  assert.ok(!presetRow.classList.contains("hidden"));
  assert.ok(chaptersRow.classList.contains("hidden"));
  scopeSelect.value = "part2";
  scopeSelect.dispatchEvent({ type: "change", bubbles: true });
  assert.equal(api.state.exam.scope, "part2");
  assert.equal(startBtn.disabled, false);

  // Switch to mutually exclusive chapters mode
  chaptersModeBtn.dispatchEvent({ type: "click", bubbles: true });
  assert.equal(api.state.exam.sourceMode, "chapters");
  assert.ok(presetRow.classList.contains("hidden"));
  assert.ok(!chaptersRow.classList.contains("hidden"));
  assert.equal(chaptersModeBtn.getAttribute("aria-pressed"), "true");
  assert.equal(presetModeBtn.getAttribute("aria-pressed"), "false");
  assert.equal(previewSource.textContent, "未选章节");
  assert.equal(previewAvail.textContent, "0 题");
  assert.equal(startBtn.disabled, true);
  assert.ok(previewNote.classList.contains("is-warn"));

  // Trigger chapter select-all, clear, and individual checkbox
  doc.getElementById("btnExamChAll").dispatchEvent({ type: "click", bubbles: true });
  assert.equal(api.state.exam.chapters.size, 27);
  assert.equal(previewSource.textContent, "自选 27 个章节");
  assert.equal(startBtn.disabled, false);
  assert.ok(!previewNote.classList.contains("is-warn"));

  doc.getElementById("btnExamChNone").dispatchEvent({ type: "click", bubbles: true });
  assert.equal(api.state.exam.chapters.size, 0);
  assert.equal(startBtn.disabled, true);

  ch1Checkbox.checked = true;
  ch1Checkbox.dispatchEvent({ type: "change", bubbles: true });
  assert.ok(api.state.exam.chapters.has(1));
  assert.equal(previewSource.textContent, "自选 1 个章节");
  assert.equal(startBtn.disabled, false);

  // Switch back to preset mode
  presetModeBtn.dispatchEvent({ type: "click", bubbles: true });
  assert.equal(api.state.exam.sourceMode, "preset");
  assert.ok(!presetRow.classList.contains("hidden"));
  assert.ok(chaptersRow.classList.contains("hidden"));

  // Trigger type pill clicks: click "all" to activate all types (individual chips isolated)
  allTypeBtn.dispatchEvent({ type: "click", bubbles: true });
  assert.equal(api.state.exam.types.size, 0, "Clicking 'all' should select all types");
  assert.ok(allTypeBtn.classList.contains("active"));
  assert.equal(allTypeBtn.getAttribute("aria-pressed"), "true");
  assert.ok(!termTypeBtn.classList.contains("active"), "Individual chip must not be active when 'all' is active");
  assert.equal(termTypeBtn.getAttribute("aria-pressed"), "false");

  // Dynamic allTypesActive check: clicking a single subjective pill isolates to that type and updates preview note
  termTypeBtn.dispatchEvent({ type: "click", bubbles: true });
  assert.deepEqual([...api.state.exam.types], ["term"]);
  assert.ok(!allTypeBtn.classList.contains("active"));
  assert.equal(allTypeBtn.getAttribute("aria-pressed"), "false");
  assert.ok(termTypeBtn.classList.contains("active"));
  assert.equal(termTypeBtn.getAttribute("aria-pressed"), "true");
  assert.ok(previewNote.textContent.includes("待自评"), "Subjective-only note must show when only subjective types are selected");
  assert.equal(previewObj.textContent, "0 题");

  // Attempting to deselect the last remaining type must keep it selected
  termTypeBtn.dispatchEvent({ type: "click", bubbles: true });
  assert.deepEqual([...api.state.exam.types], ["term"]);

  // Click size pill 50
  size50Btn.dispatchEvent({ type: "click", bubbles: true });
  assert.equal(api.state.exam.size, 50);
  assert.ok(size50Btn.classList.contains("active"));

  // Type into #examSizeInput -> live scorecard updates in O(1) without DOM replacement
  sizeInput.value = "35";
  sizeInput.dispatchEvent({ type: "input", bubbles: true });
  assert.equal(api.state.exam.customSize, "35");
  assert.ok(!size50Btn.classList.contains("active"));
  assert.equal(previewTarget.textContent, "35 题");
  assert.equal(previewSubj.textContent, "35 题");
  assert.ok(doc.getElementById("examPoolInfo").textContent.includes("主观自评"));
  assert.ok(doc.getElementById("examPoolInfo").textContent.includes("35 题"));

  // Verify every single DOM node retained exact object identity
  assert.strictEqual(doc.getElementById("examSourceSwitch"), sourceSwitch);
  assert.strictEqual(doc.getElementById("examPresetRow"), presetRow);
  assert.strictEqual(doc.getElementById("examChaptersRow"), chaptersRow);
  assert.strictEqual(doc.getElementById("examScopeSelect"), scopeSelect);
  assert.strictEqual(doc.getElementById("examChapterPicks"), chapterPicks);
  assert.strictEqual(chapterPicks.querySelector('input[data-exam-ch="1"]'), ch1Checkbox);
  assert.strictEqual(doc.getElementById("examTypePills"), typePills);
  assert.strictEqual(typePills.querySelector('button[data-exam-type="all"]'), allTypeBtn);
  assert.strictEqual(typePills.querySelector('button[data-exam-type="term"]'), termTypeBtn);
  assert.strictEqual(doc.getElementById("examSizePills"), sizePills);
  assert.strictEqual(sizePills.querySelector('button[data-size="50"]'), size50Btn);
  assert.strictEqual(doc.getElementById("examSizeInput"), sizeInput);
  assert.strictEqual(doc.getElementById("examPreviewSource"), previewSource);
  assert.strictEqual(doc.getElementById("examPreviewAvail"), previewAvail);
  assert.strictEqual(doc.getElementById("examPreviewTarget"), previewTarget);
  assert.strictEqual(doc.getElementById("examPreviewObj"), previewObj);
  assert.strictEqual(doc.getElementById("examPreviewSubj"), previewSubj);
  assert.strictEqual(doc.getElementById("examPreviewNote"), previewNote);
  assert.strictEqual(doc.getElementById("btnStartExam"), startBtn);

  // --- Test 3: Conditional <option> & .excluded-note transitions (0 <-> >0) ---
  // Currently chapterTags has excluded/oos/poop > 0
  const getOptValues = () => scopeSelect.querySelectorAll("option").map(o => o.value);
  const excludedNote = doc.getElementById("examSetupView").querySelector(".excluded-note");
  assert.ok(!excludedNote.classList.contains("hidden"));
  let vals = getOptValues();
  assert.ok(vals.includes("excluded") && vals.includes("outOfScope") && vals.includes("poop"));
  assert.ok(vals.indexOf("wrong") < vals.indexOf("excluded"));
  assert.ok(vals.indexOf("excluded") < vals.indexOf("outOfScope"));
  assert.ok(vals.indexOf("outOfScope") < vals.indexOf("poop"));
  assert.ok(vals.indexOf("poop") < vals.indexOf("ch:1"));

  // Transition all exclusion counts to 0
  api.memory.prefs.chapterTags = {};
  delete api.memory.records[q2.id];
  delete api.memory.records[q3.id];
  api.state.exam.scope = "part2";
  api.renderExamSetup();
  assert.ok(excludedNote.classList.contains("hidden"), ".excluded-note must hide when excludedCount === 0");
  vals = getOptValues();
  assert.ok(!vals.includes("excluded") && !vals.includes("outOfScope") && !vals.includes("poop"));
  assert.equal(scopeSelect.value, "part2");

  // Transition poop only -> > 0, then outOfScope -> > 0 (out of order) to verify option ordering
  api.memory.prefs.chapterTags = { "5": { outOfScope: false, poop: true } };
  api.renderExamSetup();
  assert.ok(!excludedNote.classList.contains("hidden"));
  vals = getOptValues();
  assert.ok(vals.includes("excluded") && !vals.includes("outOfScope") && vals.includes("poop"));
  assert.ok(vals.indexOf("excluded") < vals.indexOf("poop") && vals.indexOf("poop") < vals.indexOf("ch:1"));

  api.memory.prefs.chapterTags = {
    "2": { outOfScope: true, poop: false },
    "5": { outOfScope: false, poop: true },
  };
  api.state.exam.scope = "outOfScope";
  api.renderExamSetup();
  vals = getOptValues();
  assert.ok(vals.indexOf("excluded") < vals.indexOf("outOfScope"));
  assert.ok(vals.indexOf("outOfScope") < vals.indexOf("poop"));
  assert.ok(vals.indexOf("poop") < vals.indexOf("ch:1"));
  assert.equal(scopeSelect.value, "outOfScope", "#examScopeSelect.value must stay synced to state.exam.scope");

  // --- Test 3b: Conditional "weak" scope option ordering, parity & fallback ---
  api.state.exam.sourceMode = "preset";
  api.state.exam.types = new Set();
  api.memory.records = {
    [q1.id]: { status: "wrong", wrongCount: 1, attempts: 1 },
  };
  api.state.exam.scope = "weak";
  api.renderExamSetup();
  vals = getOptValues();
  assert.ok(vals.includes("weak"), "weak option must appear when attempted chapters exist");
  assert.equal(vals.indexOf("weak"), vals.indexOf("all") + 1, "weak option must appear immediately after all");
  assert.equal(scopeSelect.value, "weak", "#examScopeSelect.value must stay synced to weak");
  const weakPool = api.buildExamPool();
  const weakStats = api.computeExamSetupStats();
  assert.equal(weakStats.poolCount, weakPool.length, "computeExamSetupStats poolCount must match buildExamPool for weak scope");
  assert.equal(weakStats.weakCount, weakPool.length, "weakCount must match weak pool length");
  assert.equal(previewAvail.textContent, `${weakPool.length} 题`);

  // Clear all records -> weak option must disappear and scope must fall back to "all"
  api.memory.records = {};
  api.renderExamSetup();
  vals = getOptValues();
  assert.ok(!vals.includes("weak"), "weak option must be removed when no weak chapters exist");
  assert.equal(api.state.exam.scope, "all", "invalid weak scope must fall back to all");
  assert.equal(scopeSelect.value, "all", "#examScopeSelect.value must fall back to all");
}

// --- Test 4: objectiveExamKeyCache invalidation on loader.onChunk ---
{
  const ch1Only = allQuestions.filter(q => q.chapter === 1 && q.type === "mcq");
  const { doc, sandbox, emitChunk } = createHarness(ch1Only);
  await new Promise(r => setImmediate(r));
  const api = sandbox.__EXAM_TEST__;
  assert.ok(api, `Expected Test 4 boot() to succeed (body: ${doc.body.textContent})`);

  assert.equal(api.isObjectiveExamKey("mcq"), true);
  assert.equal(api.isObjectiveExamKey("A1"), true);
  assert.equal(api.isObjectiveExamKey("term"), false);

  // Append a chunk containing a non-mcq question under "term" and a new objective subType "X"
  emitChunk(2, [
    { id: "chunk-term-1", chapter: 2, type: "term", subType: "term", stem: "t", answer: "a" },
    { id: "chunk-x-1", chapter: 2, type: "mcq", subType: "X", stem: "x", answer: "AB" },
  ]);
  assert.equal(api.isObjectiveExamKey("term"), false);
  assert.equal(api.isObjectiveExamKey("X"), true, "objectiveExamKeyCache must invalidate when loader.onChunk adds questions");

  // Append a non-mcq question sharing subType "X" -> must flip "X" from true to false
  emitChunk(3, [
    { id: "chunk-x-subj", chapter: 3, type: "short", subType: "X", stem: "xs", answer: "ans" },
  ]);
  assert.equal(api.isObjectiveExamKey("X"), false, "objectiveExamKeyCache must recompute after subsequent chunk");
}

console.log("OK: exam setup single-pass stats parity, incremental DOM identity, conditional scope options, and objectiveExamKeyCache invalidation");
