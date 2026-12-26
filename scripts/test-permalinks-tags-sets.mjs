import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const appSrc = readFileSync(path.join(repoRoot, "app.js"), "utf8");
const syncSrc = readFileSync(path.join(repoRoot, "functions/_lib/sync.js"), "utf8");
const loaderSrc = readFileSync(path.join(repoRoot, "course-loader.js"), "utf8");

function extractFnBySig(src, sig) {
  const start = src.indexOf(sig);
  assert(start >= 0, `Could not find ${sig}`);
  const parenStart = src.indexOf("(", start);
  let parenDepth = 0;
  let bodySearchStart = start;
  for (let i = parenStart; i < src.length; i++) {
    if (src[i] === "(") parenDepth++;
    else if (src[i] === ")") {
      parenDepth--;
      if (parenDepth === 0) {
        bodySearchStart = i + 1;
        break;
      }
    }
  }
  const braceStart = src.indexOf("{", bodySearchStart);
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let escaped = false;
  for (let i = braceStart; i < src.length; i++) {
    const ch = src[i];
    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && (inSingle || inDouble || inTemplate)) {
      escaped = true;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '"') inDouble = false;
      continue;
    }
    if (inTemplate) {
      if (ch === "`") inTemplate = false;
      continue;
    }
    if (ch === "/" && src[i + 1] === "/") {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === "`") inTemplate = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`Unclosed ${sig}`);
}

function extractFunctionSource(src, name) {
  return extractFnBySig(src, `function ${name}(`);
}

function extractAsyncFunctionSource(src, name) {
  return extractFnBySig(src, `async function ${name}(`);
}

// 1. Verify all 5 course HTML files include the required permalink, tag, and study-set DOM IDs
{
  const coursePages = [
    "biochem.html",
    "anatomy/index.html",
    "histology/index.html",
    "immunology/index.html",
    "mayuan/index.html",
  ];
  const requiredIds = [
    "sharedSetBanner",
    "sharedSetTitle",
    "sharedSetMeta",
    "btnSharedSetPractice",
    "btnSharedSetExam",
    "btnSharedSetSaveTag",
    "btnSharedSetDismiss",
    "tagFilterSelect",
    "btnShareSet",
    "btnCopyLink",
    "btnTagPopover",
    "qCustomTagsRow",
    "qCustomTagsList",
    "tagPopover",
    "tagInput",
    "btnTagAddConfirm",
    "tagSuggestions",
    "btnMobileFiltersToggle",
    "mobileFilterSummary",
    "mobileFilterCountBadge",
  ];
  for (const page of coursePages) {
    const html = readFileSync(path.join(repoRoot, page), "utf8");
    for (const id of requiredIds) {
      assert(html.includes(`id="${id}"`), `${page} must include id="${id}"`);
    }
  }
}

// 2. Verify course-loader.js query chapter prediction (?ch=, ?q=chN-, ?q=mockN-, fallback)
{
  async function testLoaderPrediction(search, savedSession) {
    const fetchedUrls = [];
    const ctx = {
      window: {},
      document: { head: { appendChild() {} }, createElement() { return {}; } },
      location: { protocol: "https:", search },
      URLSearchParams,
      localStorage: {
        getItem() {
          return savedSession ? JSON.stringify({ lastSession: savedSession }) : null;
        },
      },
      setTimeout,
      clearTimeout,
      fetch: async url => {
        fetchedUrls.push(url);
        if (url.includes("manifest.json")) {
          return {
            ok: true,
            json: async () => ({
              meta: { title: "Test" },
              chapters: [
                { chapter: 1, title: "Ch 1" },
                { chapter: 5, title: "Ch 5" },
                { chapter: 12, title: "Ch 12" },
                { chapter: 22, title: "Mock 2" },
              ],
            }),
          };
        }
        return { ok: true, json: async () => [] };
      },
    };
    vm.createContext(ctx);
    vm.runInContext(loaderSrc, ctx, { filename: "course-loader.js" });
    const loader = ctx.window.CourseLoader.createLoader({
      storageKey: "test_mem",
      globalKey: "TEST_DATA",
    });
    await loader.loadInitial();
    return fetchedUrls;
  }

  const urlsCh = await testLoaderPrediction("?q=ana-c1613e2681-0&ch=5", { chapter: 1 });
  assert(urlsCh.some(u => u.includes("ch05.json")), "Explicit ?ch=5 should load shard ch05 first");

  const urlsPrefix = await testLoaderPrediction("?q=ch12-a1-03", { chapter: 1 });
  assert(urlsPrefix.some(u => u.includes("ch12.json")), "?q=ch12-... should predict shard ch12 first");

  const urlsMock = await testLoaderPrediction("?q=mock2-a1-01", { chapter: 1 });
  assert(urlsMock.some(u => u.includes("ch22.json")), "?q=mock2-... should predict shard ch22 first");

  const urlsFallback = await testLoaderPrediction("?q=intro-mcq-001", { chapter: 5 });
  assert(urlsFallback.some(u => u.includes("ch05.json")), "Non-numeric ?q= without ch should fall back to saved chapter");
}

// 3. Verify client app.js and server sync.js mergeRecord produce identical deterministic tag merges
{
  const clientCtx = {
    MAX_TAGS_PER_QUESTION: 10,
    MAX_TAG_LENGTH: 24,
    Object,
    Array,
    Set,
    Number,
    Boolean,
    Math,
  };
  vm.createContext(clientCtx);
  vm.runInContext(
    [
      extractFunctionSource(appSrc, "recTs"),
      extractFunctionSource(appSrc, "normalizeTagName"),
      extractFunctionSource(appSrc, "extractTagMeta"),
      extractFunctionSource(appSrc, "mergeTagMeta"),
      extractFunctionSource(appSrc, "mergeRecord"),
    ].join("\n"),
    clientCtx,
    { filename: "app-merge-subset.js" }
  );

  const serverCtx = {
    MAX_TAGS_PER_QUESTION: 10,
    MAX_TAG_LENGTH: 24,
    Object,
    Array,
    Set,
    Number,
    Boolean,
    Math,
  };
  vm.createContext(serverCtx);
  vm.runInContext(
    [
      extractFunctionSource(syncSrc, "tsOf"),
      extractFunctionSource(syncSrc, "normalizeTagName"),
      extractFunctionSource(syncSrc, "extractTagMeta"),
      extractFunctionSource(syncSrc, "mergeTagMeta"),
      extractFunctionSource(syncSrc, "mergeRecord"),
    ].join("\n"),
    serverCtx,
    { filename: "sync-merge-subset.js" }
  );

  const recA = {
    updatedAt: 1000,
    attempts: 2,
    wrongCount: 1,
    tags: ["Midterm", "RemovedLater"],
    tagMeta: {
      Midterm: { active: true, ts: 1000 },
      RemovedLater: { active: true, ts: 900 },
    },
  };
  const recB = {
    updatedAt: 1500,
    attempts: 1,
    wrongCount: 2,
    tags: ["Enzymes"],
    tagMeta: {
      Enzymes: { active: true, ts: 1500 },
      RemovedLater: { active: false, ts: 1400 },
    },
  };

  const toPlain = x => JSON.parse(JSON.stringify(x));
  const clientMerged = toPlain(clientCtx.mergeRecord(recA, recB));
  const serverMerged = toPlain(serverCtx.mergeRecord(recA, recB));
  assert.deepEqual(clientMerged.tags, ["Enzymes", "Midterm"]);
  assert.deepEqual(serverMerged.tags, clientMerged.tags);
  assert.deepEqual(serverMerged.tagMeta, clientMerged.tagMeta);
  assert.equal(clientMerged.tagMeta.RemovedLater.active, false);

  // Commutativity check
  const clientRev = toPlain(clientCtx.mergeRecord(recB, recA));
  assert.deepEqual(clientRev.tags, clientMerged.tags);
  assert.deepEqual(clientRev.tagMeta, clientMerged.tagMeta);

  // 10-tag cap enforcement
  const manyA = { updatedAt: 100, tagMeta: {} };
  const manyB = { updatedAt: 200, tagMeta: {} };
  for (let i = 1; i <= 7; i++) manyA.tagMeta[`TagA${i}`] = { active: true, ts: 100 + i };
  for (let i = 1; i <= 7; i++) manyB.tagMeta[`TagB${i}`] = { active: true, ts: 200 + i };
  const capped = clientCtx.mergeRecord(manyA, manyB);
  assert.equal(capped.tags.length, 10, "Merged active tags must be capped at 10");
}

// 4. Verify study-set codec (deflate-raw compressed + uncompressed fallback + malformed guards)
{
  const codecCtx = {
    MAX_STUDY_SET_IDS: 150,
    MAX_STUDY_SET_URL_CHARS: 4000,
    MAX_DECOMPRESSED_SET_BYTES: 262144,
    CompressionStream,
    DecompressionStream,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Set,
    Array,
    String,
    JSON,
    Error,
    btoa,
    atob,
  };
  vm.createContext(codecCtx);
  vm.runInContext(
    [
      extractFunctionSource(appSrc, "bytesToBase64Url"),
      extractFunctionSource(appSrc, "base64UrlToBytes"),
      extractAsyncFunctionSource(appSrc, "streamTransformBytes"),
      extractAsyncFunctionSource(appSrc, "encodeStudySetPayload"),
      extractAsyncFunctionSource(appSrc, "decodeStudySetPayload"),
    ].join("\n"),
    codecCtx,
    { filename: "study-set-codec.js" }
  );

  // Compressed round-trip with 150 IDs
  const ids150 = Array.from({ length: 150 }, (_, i) => `ch${(i % 20) + 1}-a1-${String(i + 1).padStart(2, "0")}`);
  const encoded = await codecCtx.encodeStudySetPayload("期中高频酶学 150 题", ids150);
  assert(encoded.startsWith("z."), "Should use deflate-raw compression when CompressionStream is available");
  assert(encoded.length < 3800, `150-ID compressed payload should stay well under 4000 chars (got ${encoded.length})`);
  const decoded = await codecCtx.decodeStudySetPayload(encoded);
  assert.equal(decoded.title, "期中高频酶学 150 题");
  assert.deepEqual(Array.from(decoded.ids), ids150);

  // Uncompressed fallback round-trip
  codecCtx.CompressionStream = undefined;
  const fallbackEnc = await codecCtx.encodeStudySetPayload("回退测试", ["ch1-a1-01", "ch1-a1-02"]);
  assert(fallbackEnc.startsWith("u."), "Should fall back to u. base64url when CompressionStream is absent");
  const fallbackDec = await codecCtx.decodeStudySetPayload(fallbackEnc);
  assert.equal(fallbackDec.title, "回退测试");
  assert.deepEqual(Array.from(fallbackDec.ids), ["ch1-a1-01", "ch1-a1-02"]);

  // Malformed payload rejection
  for (const bad of ["", "abc", "z.!!!not-base64!!!", "u.bm90LWpzb24", "x.AAAA", "z.AAAA"]) {
    await assert.rejects(
      () => codecCtx.decodeStudySetPayload(bad),
      `Malformed payload ${JSON.stringify(bad)} must reject cleanly`
    );
  }
}

// 5. Verify tag button wrap protection CSS & viewport-aware tag popover placement
{
  const cssSrc = readFileSync(path.join(repoRoot, "styles.css"), "utf8");
  assert(
    /\.tag-popover-input-row\s+#btnTagAddConfirm\s*\{[^}]*white-space:\s*nowrap/s.test(cssSrc),
    "styles.css must set white-space: nowrap on .tag-popover-input-row #btnTagAddConfirm"
  );
  assert(
    /\.tag-popover-input-row\s+#btnTagAddConfirm\s*\{[^}]*flex-shrink:\s*0/s.test(cssSrc),
    "styles.css must set flex-shrink: 0 on .tag-popover-input-row #btnTagAddConfirm"
  );
  assert(
    /\.tag-popover-input-row\s+#btnTagAddConfirm\s*\{[^}]*min-width:\s*fit-content/s.test(cssSrc),
    "styles.css must set min-width: fit-content on .tag-popover-input-row #btnTagAddConfirm"
  );
  assert(
    /@media\s*\(max-width:\s*820px\)[\s\S]*\.tag-popover-input-row\s+#btnTagAddConfirm\s*\{[^}]*height:\s*40px/s.test(cssSrc),
    "styles.css must raise #btnTagAddConfirm height to 40px inside @media (max-width: 820px)"
  );
  assert(
    /\.tag-popover\.tag-popover--above\s*\{[^}]*bottom:\s*calc\(100%\s*\+\s*8px\)/s.test(cssSrc),
    "styles.css must define .tag-popover.tag-popover--above"
  );
  assert(
    /\.tag-popover\.tag-popover--fixed-bottom\s*\{[^}]*position:\s*fixed/s.test(cssSrc),
    "styles.css must define .tag-popover.tag-popover--fixed-bottom with position: fixed"
  );

  function createClassList(initial = []) {
    const set = new Set(initial);
    return {
      add(...cls) { for (const c of cls) set.add(c); },
      remove(...cls) { for (const c of cls) set.delete(c); },
      contains(c) { return set.has(c); },
      toggle(c, force) {
        const next = force === undefined ? !set.has(c) : !!force;
        if (next) set.add(c);
        else set.delete(c);
        return next;
      },
      values() { return Array.from(set); },
    };
  }

  let rects = {
    topbar: { top: 0, bottom: 52, height: 52 },
    navFooter: { top: 502, bottom: 568, height: 66 },
    mainStage: { top: 52, bottom: 502, height: 450 },
    row: { top: 380, bottom: 410, height: 30 },
    pop: { top: 418, bottom: 588, height: 170 },
  };
  let listenerCounts = { winResize: 0, vvResize: 0, vvScroll: 0, stageScroll: 0 };

  const popEl = {
    classList: createClassList(["tag-popover", "hidden"]),
    style: {
      bottom: "",
      maxHeight: "",
      removeProperty(prop) { this[prop] = ""; },
    },
    getBoundingClientRect: () => rects.pop,
  };
  const rowEl = {
    classList: createClassList(["q-custom-tags-row"]),
    getBoundingClientRect: () => rects.row,
  };
  const btnEl = {};
  const inputEl = { value: "", focused: false, selected: false, focus() { this.focused = true; }, select() { this.selected = true; } };
  const suggestionsEl = { innerHTML: "" };
  const navFooterEl = { classList: createClassList([]), getBoundingClientRect: () => rects.navFooter };
  const topbarEl = { getBoundingClientRect: () => rects.topbar };
  const mainStageEl = {
    getBoundingClientRect: () => rects.mainStage,
    addEventListener(type) { if (type === "scroll") listenerCounts.stageScroll++; },
    removeEventListener(type) { if (type === "scroll") listenerCounts.stageScroll--; },
  };

  const elementsById = {
    tagPopover: popEl,
    qCustomTagsRow: rowEl,
    btnTagPopover: btnEl,
    tagInput: inputEl,
    tagSuggestions: suggestionsEl,
    navFooter: navFooterEl,
  };

  const popCtx = {
    state: { mode: "practice", exam: { active: false }, tagPopoverOpen: false, list: [{ id: "q1" }], index: 0 },
    window: {
      innerHeight: 568,
      visualViewport: {
        height: 568,
        offsetTop: 0,
        addEventListener(type) {
          if (type === "resize") listenerCounts.vvResize++;
          if (type === "scroll") listenerCounts.vvScroll++;
        },
        removeEventListener(type) {
          if (type === "resize") listenerCounts.vvResize--;
          if (type === "scroll") listenerCounts.vvScroll--;
        },
      },
      addEventListener(type) { if (type === "resize") listenerCounts.winResize++; },
      removeEventListener(type) { if (type === "resize") listenerCounts.winResize--; },
    },
    document: {
      querySelector(sel) {
        if (sel === ".topbar") return topbarEl;
        if (sel === ".nav-footer") return navFooterEl;
        if (sel === ".main-stage") return mainStageEl;
        return null;
      },
    },
    $: id => elementsById[id] || null,
    setExpandedState() {},
    getRec: () => ({ tags: [] }),
    collectAllUserTags: () => [{ tag: "高频", count: 3 }],
    escapeHtml: s => String(s),
    normalizeTagName: s => String(s).trim(),
    Array,
    Number,
    Math,
    Set,
  };
  vm.createContext(popCtx);
  vm.runInContext(
    [
      "let tagPopoverListenersAttached = false;",
      "let tagPopoverScrollTarget = null;",
      extractFunctionSource(appSrc, "resetTagPopoverPlacement"),
      extractFunctionSource(appSrc, "handleTagPopoverViewportChange"),
      extractFunctionSource(appSrc, "syncTagPopoverListeners"),
      extractFunctionSource(appSrc, "positionTagPopover"),
      extractFunctionSource(appSrc, "setTagPopoverOpen"),
      extractFunctionSource(appSrc, "renderTagSuggestions"),
    ].join("\n"),
    popCtx,
    { filename: "tag-popover-placement.js" }
  );

  // Case A: Downward fits (desktop 1440x900)
  popCtx.window.innerHeight = 900;
  popCtx.window.visualViewport.height = 900;
  rects = {
    topbar: { top: 0, bottom: 56, height: 56 },
    navFooter: { top: 830, bottom: 900, height: 70 },
    mainStage: { top: 56, bottom: 830, height: 774 },
    row: { top: 200, bottom: 230, height: 30 },
    pop: { top: 238, bottom: 408, height: 170 },
  };
  popCtx.setTagPopoverOpen(true, { focus: true });
  assert.equal(popEl.classList.contains("hidden"), false);
  assert.equal(popEl.classList.contains("tag-popover--above"), false, "Should stay downward when room exists below");
  assert.equal(popEl.classList.contains("tag-popover--fixed-bottom"), false);
  assert.equal(listenerCounts.winResize, 1);
  assert.equal(listenerCounts.stageScroll, 1);

  // Case B: Flips upward when below is tight but space above fits (320x568 with row near bottom)
  popCtx.window.innerHeight = 568;
  popCtx.window.visualViewport.height = 568;
  rects = {
    topbar: { top: 0, bottom: 52, height: 52 },
    navFooter: { top: 502, bottom: 568, height: 66 },
    mainStage: { top: 52, bottom: 502, height: 450 },
    row: { top: 430, bottom: 460, height: 30 },
    pop: { top: 468, bottom: 638, height: 170 },
  };
  popCtx.positionTagPopover();
  assert.equal(popEl.classList.contains("tag-popover--above"), true, "Should flip upward when space above fits");
  assert.equal(popEl.classList.contains("tag-popover--fixed-bottom"), false);

  // Case C: Fixed-bottom fallback when neither below nor above fits (667x375 landscape phone)
  popCtx.window.innerHeight = 375;
  popCtx.window.visualViewport.height = 375;
  rects = {
    topbar: { top: 0, bottom: 48, height: 48 },
    navFooter: { top: 320, bottom: 375, height: 55 },
    mainStage: { top: 48, bottom: 320, height: 272 },
    row: { top: 180, bottom: 210, height: 30 },
    pop: { top: 218, bottom: 398, height: 180 },
  };
  popCtx.positionTagPopover();
  assert.equal(popEl.classList.contains("tag-popover--fixed-bottom"), true, "Should use fixed-bottom when neither direction fits");
  assert.equal(popEl.classList.contains("tag-popover--above"), false);
  assert.equal(popEl.style.bottom, "67px", "Fixed bottom offset must sit 12px above navFooter (375 - 320 + 12)");
  assert.equal(popEl.style.maxHeight, "248px", "Fixed maxHeight must clamp between topbar and navFooter (320 - 12 - (48 + 12))");

  // Case D: Closing cleans up classes, inline styles, and listeners
  popCtx.setTagPopoverOpen(false);
  assert.equal(popEl.classList.contains("hidden"), true);
  assert.equal(popEl.classList.contains("tag-popover--above"), false);
  assert.equal(popEl.classList.contains("tag-popover--fixed-bottom"), false);
  assert.equal(popEl.style.bottom, "");
  assert.equal(popEl.style.maxHeight, "");
  assert.equal(listenerCounts.winResize, 0);
  assert.equal(listenerCounts.vvResize, 0);
  assert.equal(listenerCounts.vvScroll, 0);
  assert.equal(listenerCounts.stageScroll, 0);
}

// 6. Verify renderQuestionTags hides #qCustomTagsRow when empty and omits #btnAddTagInline
{
  function makeEl() {
    const classes = new Set();
    const attrs = new Map();
    return {
      innerHTML: "",
      textContent: "",
      title: "",
      options: [],
      classList: {
        add(c) { classes.add(c); },
        remove(c) { classes.delete(c); },
        toggle(c, force) {
          if (force === undefined) {
            if (classes.has(c)) classes.delete(c);
            else classes.add(c);
          } else if (force) classes.add(c);
          else classes.delete(c);
        },
        contains(c) { return classes.has(c); },
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k); },
    };
  }

  const els = {
    qCustomTagsRow: makeEl(),
    qCustomTagsList: makeEl(),
    btnTagPopover: makeEl(),
    tagPopover: makeEl(),
    tagPopoverHint: makeEl(),
    quizView: makeEl(),
    btnMobileFiltersToggle: makeEl(),
    mobileFilterSummary: makeEl(),
    mobileFilterCountBadge: makeEl(),
    typeSelect: makeEl(),
  };
  els.typeSelect.options = [
    { value: "all", textContent: "全部题型" },
    { value: "A1", textContent: "题型：A1 型题" },
  ];

  const uiState = {
    mode: "practice",
    typeFilter: "all",
    statusFilter: "all",
    tagFilter: "",
    excludedFilter: "all",
    tagPopoverOpen: false,
    mobileFiltersOpen: false,
    exam: { active: false },
    list: [{ id: "q1" }],
    index: 0,
  };
  const recs = { q1: { tags: [] } };

  const uiCtx = {
    $: id => els[id] || null,
    state: uiState,
    MAX_TAGS_PER_QUESTION: 10,
    MAX_TAG_LENGTH: 24,
    MOBILE_STATUS_LABELS: { unseen: "未作答", wrong: "答错", fuzzy: "模糊", mastered: "已掌握", due: "待复习" },
    MOBILE_EXCLUDED_LABELS: { outOfScope: "仅超纲", poop: "仅 💩" },
    escapeHtml: s => String(s || ""),
    getRec: id => recs[id] || { tags: [] },
    renderTagSuggestions() {},
    positionTagPopover() {},
    syncTagPopoverListeners() {},
    resetTagPopoverPlacement() {},
    Object,
    Array,
    String,
  };
  vm.createContext(uiCtx);
  vm.runInContext(
    [
      extractFunctionSource(appSrc, "setExpandedState"),
      extractFunctionSource(appSrc, "setTagPopoverOpen"),
      extractFunctionSource(appSrc, "renderQuestionTags"),
      extractFunctionSource(appSrc, "getActiveMobileFilterParts"),
      extractFunctionSource(appSrc, "syncMobileFilterDisclosureUI"),
      extractFunctionSource(appSrc, "setMobileFiltersOpen"),
    ].join("\n"),
    uiCtx,
    { filename: "mobile-header-ui-subset.js" }
  );

  // Zero tags -> row hidden, no #btnAddTagInline
  uiCtx.renderQuestionTags({ id: "q1" }, recs.q1);
  assert.equal(els.qCustomTagsRow.classList.contains("hidden"), true, "#qCustomTagsRow must be hidden when question has 0 tags");
  assert.equal(els.qCustomTagsList.innerHTML.includes("btnAddTagInline"), false, "Must not render #btnAddTagInline");

  // Opening tag popover on 0-tag question reveals row with is-empty class, closing re-hides it
  uiCtx.setTagPopoverOpen(true);
  assert.equal(els.qCustomTagsRow.classList.contains("hidden"), false, "Opening #tagPopover must reveal #qCustomTagsRow");
  assert.equal(els.qCustomTagsRow.classList.contains("is-empty"), true, "0-tag popover open state must mark #qCustomTagsRow as is-empty");
  assert.equal(els.tagPopover.classList.contains("hidden"), false, "#tagPopover must be visible when open");
  uiCtx.setTagPopoverOpen(false);
  assert.equal(els.qCustomTagsRow.classList.contains("hidden"), true, "Closing #tagPopover on 0-tag question must re-hide #qCustomTagsRow");

  // With tags -> row visible, pills rendered, still no #btnAddTagInline
  recs.q1.tags = ["高频", "重点"];
  uiCtx.renderQuestionTags({ id: "q1" }, recs.q1);
  assert.equal(els.qCustomTagsRow.classList.contains("hidden"), false, "#qCustomTagsRow must be visible when tags exist");
  assert.equal(els.qCustomTagsRow.classList.contains("is-empty"), false);
  assert(els.qCustomTagsList.innerHTML.includes("高频") && els.qCustomTagsList.innerHTML.includes("重点"));
  assert.equal(els.qCustomTagsList.innerHTML.includes("btnAddTagInline"), false, "Must not render #btnAddTagInline even when tags exist");

  // Mobile filter disclosure: default collapsed, active filter summary + badge, expand/collapse, exam hiding
  uiCtx.syncMobileFilterDisclosureUI();
  assert.equal(els.quizView.classList.contains("mobile-filters-open"), false);
  assert.equal(els.btnMobileFiltersToggle.getAttribute("aria-expanded"), "false");
  assert.equal(els.mobileFilterCountBadge.classList.contains("hidden"), true);
  assert.equal(els.mobileFilterSummary.classList.contains("hidden"), true);

  uiState.typeFilter = "A1";
  uiState.statusFilter = "wrong";
  uiState.tagFilter = "高频";
  uiCtx.setMobileFiltersOpen(true);
  assert.equal(els.quizView.classList.contains("mobile-filters-open"), true);
  assert.equal(els.btnMobileFiltersToggle.getAttribute("aria-expanded"), "true");
  assert.equal(els.mobileFilterCountBadge.textContent, "3");
  assert.equal(els.mobileFilterCountBadge.classList.contains("hidden"), false);
  assert.equal(els.mobileFilterSummary.textContent, "A1 型题 · 答错 · #高频");

  uiState.mode = "exam";
  uiCtx.syncMobileFilterDisclosureUI();
  assert.equal(els.btnMobileFiltersToggle.classList.contains("hidden"), true, "Exam mode must hide #btnMobileFiltersToggle");
  assert.equal(els.quizView.classList.contains("mobile-filters-open"), false, "Exam mode must keep mobile-filters-open off");
}

console.log("OK: course HTML IDs, course-loader query shard prediction, client/server mergeRecord custom-tag LWW & cap, study-set codec, tag popover placement/button nowrap, and mobile filter/tag UI");
