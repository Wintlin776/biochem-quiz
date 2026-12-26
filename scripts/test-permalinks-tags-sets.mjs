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
  const braceStart = src.indexOf("{", start);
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

// 5. Verify user tag cache reuse, selective #tagFilterSelect rebuilds, (0) placeholder transitions, and all 7 mutation paths
{
  const cacheStart = appSrc.indexOf("let cachedUserTags = null;");
  const cacheEnd = appSrc.indexOf("function setTagPopoverOpen(", cacheStart);
  assert(cacheStart >= 0 && cacheEnd > cacheStart, "Could not locate tag cache and syncTagFilterOptions block in app.js");
  const tagCacheBlock = appSrc.slice(cacheStart, cacheEnd);

  let recordScans = 0;
  let innerHtmlWrites = 0;
  let valueWrites = 0;
  let currentInnerHtml = "";
  let currentValue = "";
  let renderQuizCalls = 0;
  let rightSheetCalls = 0;
  let rebuildCalls = 0;

  const wrapRecords = obj =>
    new Proxy(obj, {
      ownKeys(target) {
        recordScans++;
        return Reflect.ownKeys(target);
      },
    });

  const mockSelect = {
    get innerHTML() {
      return currentInnerHtml;
    },
    set innerHTML(v) {
      innerHtmlWrites++;
      currentInnerHtml = String(v);
      // Mirror real browser <select>: replacing options resets .value to first option ("")
      currentValue = "";
    },
    get value() {
      return currentValue;
    },
    set value(v) {
      valueWrites++;
      currentValue = String(v);
    },
  };
  const mockSuggestions = { innerHTML: "" };
  const mockTagInput = { value: "" };
  const mockBackupSummary = { textContent: "" };
  const mockDataModal = { open: false };

  const elements = {
    tagFilterSelect: mockSelect,
    tagSuggestions: mockSuggestions,
    tagInput: mockTagInput,
    backupSummary: mockBackupSummary,
    dataModal: mockDataModal,
  };

  const escapeHtml = s =>
    String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const cacheCtx = {
    MAX_TAGS_PER_QUESTION: 10,
    MAX_TAG_LENGTH: 24,
    Object,
    Array,
    Set,
    Map,
    Number,
    Boolean,
    Math,
    Date,
    String,
    QUESTION_MAP: new Map([
      ["q1", { id: "q1", chapter: 1 }],
      ["q2", { id: "q2", chapter: 1 }],
      ["q3", { id: "q3", chapter: 2 }],
    ]),
    dirtyIds: new Map(),
    syncCfg: { key: "" },
    document: { activeElement: null },
    state: {
      view: "quiz",
      list: [{ id: "q1", chapter: 1 }, { id: "q2", chapter: 1 }],
      index: 0,
      tagFilter: "",
      sharedSet: null,
      multiDrafts: {},
      sessionAnswers: {},
    },
    memory: {
      version: 1,
      records: wrapRecords({
        q1: { updatedAt: 100, tags: ["Midterm", "Enzymes"], tagMeta: { Midterm: { active: true, ts: 100 }, Enzymes: { active: true, ts: 100 } } },
        q2: { updatedAt: 100, tags: ["Midterm"], tagMeta: { Midterm: { active: true, ts: 100 } } },
      }),
      prefs: {},
      lastSession: {},
      examHistory: [],
    },
    $(id) {
      return elements[id] || null;
    },
    escapeHtml,
    defaultMemory() {
      return { version: 1, records: {}, prefs: {}, lastSession: {}, examHistory: [] };
    },
    ensureRec(qid) {
      if (!cacheCtx.memory.records[qid]) {
        cacheCtx.memory.records[qid] = { updatedAt: 0, tags: [], tagMeta: {} };
      }
      const r = cacheCtx.memory.records[qid];
      if (!Array.isArray(r.tags)) r.tags = [];
      if (!r.tagMeta || typeof r.tagMeta !== "object") r.tagMeta = {};
      return r;
    },
    getRec(qid) {
      return cacheCtx.memory.records[qid] || { updatedAt: 0, tags: [], tagMeta: {} };
    },
    touchRec(rec) {
      rec.updatedAt = Date.now();
    },
    saveMemory() {},
    saveSession() {},
    applyPrefs() {},
    render() {},
    updateSidebarCounters() {},
    renderChapterTree() {},
    renderQuizView() {
      renderQuizCalls++;
    },
    renderRightSheet() {
      rightSheetCalls++;
    },
    renderQuestionTags() {},
    rebuildListAndRender() {
      rebuildCalls++;
      cacheCtx.syncTagFilterOptions();
    },
    buildFilteredList() {
      return cacheCtx.state.list;
    },
    computeGlobalStats() {
      return { done: 0, total: 3, good: 0, wrongBook: 0, bookmarks: 0, notes: 0 };
    },
    showModalFeedback() {},
    showToast() {},
    mergeMemories(local, remote) {
      return {
        ...local,
        records: wrapRecords({ ...local.records, ...(remote.records || {}) }),
      };
    },
  };

  vm.createContext(cacheCtx);
  vm.runInContext(
    [
      extractFunctionSource(appSrc, "normalizeTagName"),
      extractFunctionSource(appSrc, "recTs"),
      tagCacheBlock,
      extractFunctionSource(appSrc, "renderTagSuggestions"),
      extractFunctionSource(appSrc, "addQuestionTag"),
      extractFunctionSource(appSrc, "removeQuestionTag"),
      extractFunctionSource(appSrc, "saveSharedSetAsTag"),
      extractFunctionSource(appSrc, "applyCloudData"),
      extractFunctionSource(appSrc, "applyImportedBackup"),
    ].join("\n"),
    cacheCtx,
    { filename: "app-tag-cache-subset.js" }
  );

  // 5a. First call scans memory.records and builds #tagFilterSelect
  cacheCtx.syncTagFilterOptions();
  assert.equal(recordScans, 1, "First syncTagFilterOptions should scan memory.records once");
  assert.equal(innerHtmlWrites, 1, "First render must populate sel.innerHTML once");
  assert.equal(valueWrites, 0, "sel.value is already '' so no redundant value write");
  assert(
    mockSelect.innerHTML.includes('<option value="Midterm">Midterm (2)</option><option value="Enzymes">Enzymes (1)</option>'),
    "Options should preserve count-descending tag order"
  );

  // 5b. Unchanged repeated navigations and renderTagSuggestions reuse cache with zero scans and zero innerHTML writes
  const cachedRef = cacheCtx.collectAllUserTags();
  cacheCtx.syncTagFilterOptions();
  cacheCtx.syncTagFilterOptions();
  cacheCtx.state.index = 1;
  cacheCtx.renderTagSuggestions();
  mockTagInput.value = "en";
  cacheCtx.renderTagSuggestions();
  assert(mockSuggestions.innerHTML.includes('data-suggest-tag="Enzymes"'), "renderTagSuggestions should filter cached tags");
  cacheCtx.state.index = 0;
  mockTagInput.value = "";
  assert.strictEqual(cacheCtx.collectAllUserTags(), cachedRef, "collectAllUserTags should return cached array reference");
  assert.equal(recordScans, 1, "Repeated syncTagFilterOptions and renderTagSuggestions must not rescan memory.records");
  assert.equal(innerHtmlWrites, 1, "Unchanged syncTagFilterOptions must skip sel.innerHTML writes");

  // 5c. Switching state.tagFilter between existing tags skips innerHTML rebuild and only updates sel.value
  cacheCtx.state.tagFilter = "Midterm";
  cacheCtx.syncTagFilterOptions();
  assert.equal(innerHtmlWrites, 1, "Switching to existing tag must not rebuild sel.innerHTML");
  assert.equal(valueWrites, 1, "Switching to existing tag must update sel.value once");
  assert.equal(mockSelect.value, "Midterm");
  cacheCtx.syncTagFilterOptions();
  assert.equal(valueWrites, 1, "Repeated call with same tagFilter must not rewrite sel.value");

  // 5d. Missing-tag (0) placeholder transitions
  cacheCtx.state.tagFilter = "GhostTag";
  cacheCtx.syncTagFilterOptions();
  assert.equal(innerHtmlWrites, 2, "Switching to absent tag must rebuild sel.innerHTML to add (0) placeholder");
  assert(mockSelect.innerHTML.includes('<option value="GhostTag">GhostTag (0)</option>'), "Missing-tag (0) option must be rendered");
  assert.equal(mockSelect.value, "GhostTag");

  cacheCtx.syncTagFilterOptions();
  assert.equal(innerHtmlWrites, 2, "Repeated call with same missing-tag placeholder must skip rebuild");

  cacheCtx.state.tagFilter = "AnotherGhost";
  cacheCtx.syncTagFilterOptions();
  assert.equal(innerHtmlWrites, 3, "Switching between two different missing tags must rebuild placeholder");
  assert(mockSelect.innerHTML.includes('<option value="AnotherGhost">AnotherGhost (0)</option>'));
  assert(!mockSelect.innerHTML.includes("GhostTag (0)"));

  cacheCtx.state.tagFilter = "";
  cacheCtx.syncTagFilterOptions();
  assert.equal(innerHtmlWrites, 4, "Clearing missing-tag filter must rebuild sel.innerHTML to remove (0) placeholder");
  assert(!mockSelect.innerHTML.includes("(0)"));

  // 5e. addQuestionTag invalidates on real add, skips invalidation on duplicate
  const prevScans = recordScans;
  const prevWrites = innerHtmlWrites;
  assert.equal(cacheCtx.addQuestionTag({ id: "q1" }, "Midterm"), false, "Duplicate tag add returns false");
  assert.equal(recordScans, prevScans, "Duplicate tag add must not invalidate or rescan");
  assert.equal(innerHtmlWrites, prevWrites, "Duplicate tag add must not invalidate or rebuild");

  assert.equal(cacheCtx.addQuestionTag({ id: "q2" }, "Pathways"), true);
  assert.equal(recordScans, prevScans + 1, "addQuestionTag must invalidate cache and rescan once");
  assert.equal(innerHtmlWrites, prevWrites + 1, "addQuestionTag must rebuild sel.innerHTML");
  assert(mockSelect.innerHTML.includes('<option value="Pathways">Pathways (1)</option>'));

  // 5f. removeQuestionTag invalidates and transitions active filter to (0) when count reaches 0
  cacheCtx.state.tagFilter = "Pathways";
  cacheCtx.syncTagFilterOptions();
  const writesBeforeRemove = innerHtmlWrites;
  assert.equal(cacheCtx.removeQuestionTag({ id: "q2" }, "Pathways"), true);
  assert(innerHtmlWrites > writesBeforeRemove, "removeQuestionTag must invalidate and rebuild sel.innerHTML");
  assert(mockSelect.innerHTML.includes('<option value="Pathways">Pathways (0)</option>'), "Removed active tag should show (0) placeholder");
  cacheCtx.state.tagFilter = "";
  cacheCtx.syncTagFilterOptions();

  // 5g. saveSharedSetAsTag invalidates when addedCount > 0, skips when addedCount === 0
  cacheCtx.state.sharedSet = { title: "SharedPack", ids: ["q1", "q3"] };
  const writesBeforeShare = innerHtmlWrites;
  cacheCtx.saveSharedSetAsTag();
  assert.equal(innerHtmlWrites, writesBeforeShare + 1, "saveSharedSetAsTag must invalidate and rebuild when tags are added");
  assert(mockSelect.innerHTML.includes('<option value="SharedPack">SharedPack (2)</option>'));
  cacheCtx.saveSharedSetAsTag();
  assert.equal(innerHtmlWrites, writesBeforeShare + 1, "saveSharedSetAsTag with 0 new additions must not invalidate");

  // 5h. applyCloudData invalidates cache and refreshes #tagFilterSelect even when renderQuizView(false) is skipped
  const writesBeforeCloud = innerHtmlWrites;
  renderQuizCalls = 0;
  cacheCtx.applyCloudData(
    {
      records: {
        q3: { updatedAt: 500, tags: ["CloudTag"], tagMeta: { CloudTag: { active: true, ts: 500 } } },
      },
    },
    false,
    0,
    new Set()
  );
  assert.equal(renderQuizCalls, 0, "Background cloud merge on another question should skip renderQuizView(false)");
  assert.equal(rightSheetCalls, 1, "Background cloud merge should still refresh right sheet");
  assert.equal(innerHtmlWrites, writesBeforeCloud + 1, "applyCloudData must refresh #tagFilterSelect even when renderQuizView is skipped");
  assert(mockSelect.innerHTML.includes('<option value="CloudTag">CloudTag (1)</option>'));

  // 5i. applyImportedBackup invalidates cache and updates #tagFilterSelect
  const writesBeforeImport = innerHtmlWrites;
  cacheCtx.applyImportedBackup({
    records: {
      q1: { updatedAt: 900, tags: ["ImportedTag"], tagMeta: { ImportedTag: { active: true, ts: 900 } } },
    },
  });
  assert.equal(innerHtmlWrites, writesBeforeImport + 1, "applyImportedBackup must invalidate and rebuild #tagFilterSelect");
  assert(mockSelect.innerHTML.includes('<option value="ImportedTag">ImportedTag (1)</option>'));
  assert(!mockSelect.innerHTML.includes("CloudTag"));

  // 5j. Verify #btnResetChapter and #btnResetAll handlers invalidate cache before rebuilding
  const resetChapterIdx = appSrc.indexOf('$("btnResetChapter").addEventListener("click"');
  const resetAllIdx = appSrc.indexOf('$("btnResetAll").addEventListener("click"');
  assert(resetChapterIdx > 0 && resetAllIdx > resetChapterIdx, "Could not find reset handlers in app.js");
  const resetChapterBody = appSrc.slice(resetChapterIdx, resetAllIdx);
  const resetAllBody = appSrc.slice(resetAllIdx, resetAllIdx + 900);
  assert(
    resetChapterBody.includes("invalidateUserTagsCache();") &&
      resetChapterBody.indexOf("invalidateUserTagsCache();") < resetChapterBody.indexOf("rebuildListAndRender("),
    "#btnResetChapter must call invalidateUserTagsCache() before rebuildListAndRender()"
  );
  assert(
    resetAllBody.includes("invalidateUserTagsCache();") &&
      resetAllBody.indexOf("invalidateUserTagsCache();") < resetAllBody.indexOf("rebuildListAndRender("),
    "#btnResetAll must call invalidateUserTagsCache() before rebuildListAndRender()"
  );
}

console.log("OK: course HTML IDs, course-loader query shard prediction, client/server mergeRecord custom-tag LWW & cap, study-set deflate-raw/fallback codec, and user tag cache / select rebuild guards");
