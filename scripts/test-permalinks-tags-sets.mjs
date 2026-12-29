import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import syncMergeEsm from "../sync-merge.js";
import { extractFunctionSource, extractAsyncFunctionSource } from "./_lib/source-extract.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const appSrc = readFileSync(path.join(repoRoot, "app.js"), "utf8");
const syncMergeSrc = readFileSync(path.join(repoRoot, "sync-merge.js"), "utf8");
const loaderSrc = readFileSync(path.join(repoRoot, "course-loader.js"), "utf8");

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
    "tagSuggestionsEmpty",
    "deepLinkLoadingView",
    "deepLinkLoadingStatus",
    "btnDeepLinkHome",
    "btnMobileFiltersToggle",
    "mobileFilterSummary",
    "mobileFilterCountBadge",
  ];
  for (const page of coursePages) {
    const html = readFileSync(path.join(repoRoot, page), "utf8");
    assert(
      html.includes('<section id="quizView" class="quiz-view hidden">'),
      `${page} must render #quizView hidden by default`
    );
    for (const id of requiredIds) {
      assert(html.includes(`id="${id}"`), `${page} must include id="${id}"`);
    }
    assert(
      /id="tagInput"[^>]*role="combobox"/.test(html) &&
      /id="tagInput"[^>]*aria-autocomplete="list"/.test(html) &&
      /id="tagInput"[^>]*aria-controls="tagSuggestions"/.test(html) &&
      /id="tagInput"[^>]*aria-expanded="false"/.test(html),
      `${page} #tagInput must declare combobox ARIA attributes`
    );
    assert(
      /id="tagSuggestionsEmpty"[^>]*role="status"[^>]*aria-live="polite"/.test(html),
      `${page} #tagSuggestionsEmpty must declare polite status live region`
    );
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

// 3. Verify shared sync-merge.js in both browser-global (classic script) and ESM-import modes
{
  const browserCtx = {
    Object,
    Array,
    Map,
    Set,
    Number,
    Boolean,
    Math,
  };
  browserCtx.globalThis = browserCtx;
  browserCtx.self = browserCtx;
  vm.createContext(browserCtx);
  vm.runInContext(syncMergeSrc, browserCtx, { filename: "sync-merge.js" });

  const browserApi = browserCtx.SyncMerge;
  assert.ok(browserApi && typeof browserApi === "object", "Browser global SyncMerge must be registered");
  assert.ok(syncMergeEsm && typeof syncMergeEsm === "object", "ESM default import of sync-merge.js must resolve");
  assert.equal(browserApi.MAX_TAGS_PER_QUESTION, 10);
  assert.equal(browserApi.MAX_TAG_LENGTH, 24);
  assert.equal(syncMergeEsm.MAX_TAGS_PER_QUESTION, 10);
  assert.equal(syncMergeEsm.MAX_TAG_LENGTH, 24);

  // Tag normalization & prototype-pollution guard
  for (const api of [browserApi, syncMergeEsm]) {
    assert.equal(api.normalizeTagName("  Midterm   Review  "), "Midterm Review");
    assert.equal(api.normalizeTagName("toString"), "");
    assert.equal(api.normalizeTagName("constructor"), "");
    assert.equal(api.normalizeTagName("a".repeat(40)).length, 24);
  }

  const recA = {
    updatedAt: 1000,
    attempts: 2,
    wrongCount: 1,
    note: "Keep this note on tie",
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
    note: "Updated note",
    tags: ["Enzymes"],
    tagMeta: {
      Enzymes: { active: true, ts: 1500 },
      RemovedLater: { active: false, ts: 1400 },
    },
  };

  const toPlain = x => JSON.parse(JSON.stringify(x));
  const browserMerged = toPlain(browserApi.mergeRecord(recA, recB));
  const esmMerged = toPlain(syncMergeEsm.mergeRecord(recA, recB));
  assert.deepEqual(browserMerged.tags, ["Enzymes", "Midterm"]);
  assert.deepEqual(esmMerged, browserMerged);
  assert.equal(browserMerged.tagMeta.RemovedLater.active, false);
  assert.equal(browserMerged.attempts, 2);
  assert.equal(browserMerged.wrongCount, 2);

  // Commutativity check
  const browserRev = toPlain(browserApi.mergeRecord(recB, recA));
  assert.deepEqual(browserRev.tags, browserMerged.tags);
  assert.deepEqual(browserRev.tagMeta, browserMerged.tagMeta);

  // Note preservation when timestamps tie and newer side has empty note
  const noteTie = toPlain(syncMergeEsm.mergeRecord(
    { updatedAt: 1000, note: "Important enzyme note" },
    { updatedAt: 1000, note: "   " }
  ));
  assert.equal(noteTie.note, "Important enzyme note");

  // 10-tag cap enforcement
  const manyA = { updatedAt: 100, tagMeta: {} };
  const manyB = { updatedAt: 200, tagMeta: {} };
  for (let i = 1; i <= 7; i++) manyA.tagMeta[`TagA${i}`] = { active: true, ts: 100 + i };
  for (let i = 1; i <= 7; i++) manyB.tagMeta[`TagB${i}`] = { active: true, ts: 200 + i };
  const cappedBrowser = toPlain(browserApi.mergeRecord(manyA, manyB));
  const cappedEsm = toPlain(syncMergeEsm.mergeRecord(manyA, manyB));
  assert.equal(cappedBrowser.tags.length, 10, "Merged active tags must be capped at 10");
  assert.deepEqual(cappedEsm, cappedBrowser);

  // mergeMemories & examHistory deduplication, pendingSelfGrade tie-break, 20-item cap
  const memA = {
    version: 1,
    updatedAt: 2000,
    prefsUpdatedAt: 1200,
    sessionUpdatedAt: 1800,
    records: { q1: recA },
    prefs: { theme: "dark" },
    lastSession: { chapter: 3 },
    examHistory: [
      { date: 5000, score: 80, pendingSelfGrade: 2 },
      { date: 3000, score: 75, pendingSelfGrade: 0 },
      ...Array.from({ length: 12 }, (_, i) => ({ date: 100 + i, score: 60 + i })),
    ],
  };
  const memB = {
    version: 1,
    updatedAt: 2500,
    prefsUpdatedAt: 1900,
    sessionUpdatedAt: 1100,
    records: { q1: recB, q2: { updatedAt: 2100, attempts: 1 } },
    prefs: { theme: "light" },
    lastSession: { chapter: 1 },
    examHistory: [
      { date: 5000, score: 92, pendingSelfGrade: 0, graded: true },
      { date: 4000, score: 88, pendingSelfGrade: 0 },
      ...Array.from({ length: 12 }, (_, i) => ({ date: 200 + i, score: 70 + i })),
    ],
  };

  const mergedMemBrowser = toPlain(browserApi.mergeMemories(memA, memB));
  const mergedMemEsm = toPlain(syncMergeEsm.mergeMemories(memA, memB));
  assert.deepEqual(mergedMemEsm, mergedMemBrowser);
  assert.equal(mergedMemEsm.updatedAt, 2500);
  assert.deepEqual(mergedMemEsm.prefs, { theme: "light" });
  assert.deepEqual(mergedMemEsm.lastSession, { chapter: 3 });
  assert.deepEqual(mergedMemEsm.records.q1.tags, ["Enzymes", "Midterm"]);
  assert.equal(mergedMemEsm.records.q2.attempts, 1);
  assert.equal(mergedMemEsm.examHistory.length, 20, "Merged examHistory must be capped at 20");
  assert.equal(mergedMemEsm.examHistory[0].date, 5000);
  assert.equal(mergedMemEsm.examHistory[0].score, 92, "Lower pendingSelfGrade entry should win examHistory dedup");
  assert.equal(mergedMemEsm.examHistory[0].pendingSelfGrade, 0);
  assert.equal(mergedMemEsm.examHistory[1].date, 4000);
  assert.equal(mergedMemEsm.examHistory[2].date, 3000);

  // Server minUpdatedAt floor option
  const floored = syncMergeEsm.mergeMemories(memA, memB, { minUpdatedAt: 9999 });
  assert.equal(floored.updatedAt, 9999);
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

// 5. Verify applyCloudData() skips buildFilteredList()/render() during state.view === "loading"
//    and invalidates + refreshes chapter count and due-time stats caches
{
  let buildCalls = 0;
  let renderCalls = 0;
  let counterCalls = 0;
  let treeCalls = 0;
  let mergedRemote = false;
  let tagCacheInvalidations = 0;
  let sawInvalidatedBeforeCounters = false;
  let sawInvalidatedBeforeTree = false;
  const remoteDueAt = 25000;
  const cloudCtx = {
    state: { view: "loading", list: [], index: 0, multiDrafts: {}, sessionAnswers: {}, tagPopoverOpen: false },
    memory: { records: {}, examHistory: [], lastSession: {} },
    dirtyIds: new Map(),
    document: { activeElement: null },
    Object,
    Map,
    cachedGlobalStats: { total: 10, done: 0, good: 0, wrongBook: 0, bookmarks: 0, notes: 0, due: 0 },
    cachedGlobalStatsAt: 500,
    cachedNextDueAt: 5000,
    cachedChapterStats: new Map([[15, { total: 10, done: 0, good: 0, wrong: 0 }]]),
    chapterTreeDirty: false,
    getRec: () => null,
    recTs: () => 0,
    mergeMemories: (local, remote) => {
      mergedRemote = true;
      return { ...local, records: { ...local.records, ...(remote.records || {}) } };
    },
    invalidateUserTagsCache: () => { tagCacheInvalidations++; },
    saveMemory: () => {},
    saveSession: () => {},
    applyPrefs: () => {},
    buildFilteredList: () => { buildCalls++; return []; },
    render: () => { renderCalls++; },
    renderQuizView: () => { renderCalls++; },
    renderRightSheet: () => {},
    syncTagFilterOptions: () => {},
    renderTagSuggestions: () => {},
    updateSidebarCounters: () => {
      counterCalls++;
      sawInvalidatedBeforeCounters =
        cloudCtx.cachedGlobalStats === null &&
        cloudCtx.cachedGlobalStatsAt === 0 &&
        cloudCtx.cachedNextDueAt === Infinity;
      const recs = Object.values(cloudCtx.memory.records || {});
      const done = recs.filter(r => r && r.status && r.status !== "unseen").length;
      let nextDueAt = Infinity;
      for (const r of recs) {
        if (r && r.nextReviewAt > 1000 && r.nextReviewAt < nextDueAt) nextDueAt = r.nextReviewAt;
      }
      cloudCtx.cachedGlobalStats = { total: 10, done, good: done, wrongBook: 0, bookmarks: 0, notes: 0, due: 0 };
      cloudCtx.cachedGlobalStatsAt = 1000;
      cloudCtx.cachedNextDueAt = nextDueAt;
    },
    renderChapterTree: () => {
      treeCalls++;
      sawInvalidatedBeforeTree =
        cloudCtx.cachedChapterStats.size === 0 &&
        cloudCtx.chapterTreeDirty === true;
      const doneCh15 = Object.entries(cloudCtx.memory.records || {})
        .filter(([id, r]) => id.startsWith("ch15-") && r && r.status && r.status !== "unseen").length;
      cloudCtx.cachedChapterStats.set(15, { total: 10, done: doneCh15, good: doneCh15, wrong: 0 });
      cloudCtx.chapterTreeDirty = false;
    },
    $: () => ({ open: false }),
    computeGlobalStats: () => ({ done: 0, total: 0, good: 0, wrongBook: 0, bookmarks: 0, notes: 0 }),
  };
  vm.createContext(cloudCtx);
  vm.runInContext(
    [
      extractFunctionSource(appSrc, "invalidateGlobalStatsCache"),
      extractFunctionSource(appSrc, "invalidateStatsCache"),
      extractFunctionSource(appSrc, "applyCloudData"),
    ].join("\n"),
    cloudCtx,
    { filename: "apply-cloud-subset.js" }
  );

  cloudCtx.applyCloudData(
    { records: { "ch15-term-001": { updatedAt: 1000, status: "good", nextReviewAt: remoteDueAt } } },
    false,
    0,
    new Set()
  );
  assert.equal(mergedRemote, true, "applyCloudData must still merge remote records during loading");
  assert.equal(tagCacheInvalidations, 1, "applyCloudData must invalidate user tags cache during loading");
  assert.equal(counterCalls, 1, "applyCloudData must update sidebar counters during loading");
  assert.equal(treeCalls, 1, "applyCloudData must refresh chapter tree during loading");
  assert.equal(buildCalls, 0, "applyCloudData must not call buildFilteredList() during loading");
  assert.equal(renderCalls, 0, "applyCloudData must not render Chapter 1 during loading");
  assert.equal(sawInvalidatedBeforeCounters, true, "applyCloudData must invalidate global/due-time caches before updateSidebarCounters()");
  assert.equal(sawInvalidatedBeforeTree, true, "applyCloudData must clear chapter stats cache and mark chapterTreeDirty before renderChapterTree()");
  assert.equal(cloudCtx.cachedChapterStats.get(15)?.done, 1, "applyCloudData must refresh chapter count cache after cloud sync");
  assert.equal(cloudCtx.cachedNextDueAt, remoteDueAt, "applyCloudData must refresh due-time cache after cloud sync");
  assert.equal(cloudCtx.chapterTreeDirty, false, "renderChapterTree should clear chapterTreeDirty after refreshing");
}

// 6. Verify clearQueryParams() and deep-link URL cleanup + cancellation guards
{
  const replacedUrls = [];
  let currentHref = "https://example.test/biochem.html?q=ch15-term-001&ch=15&keep=1";
  const statusEl = { textContent: "" };
  const toasts = [];
  let defaultStartupCalls = 0;
  let rebuildArgs = null;

  const dlCtx = {
    URL,
    Number,
    Map,
    Array,
    location: { get href() { return currentHref; } },
    history: {
      replaceState(_state, _title, nextUrl) {
        replacedUrls.push(nextUrl);
        currentHref = nextUrl;
      },
    },
    QUESTION_MAP: new Map(),
    state: { view: "loading", sharedSet: null, mode: "practice", chapter: 1 },
    deepLinkToken: 1,
    loader: {
      isChapterLoaded: () => false,
      ensureChapter: async () => {
        dlCtx.QUESTION_MAP.set("ch15-term-001", { id: "ch15-term-001", chapter: 15 });
      },
      isAllLoaded: () => true,
      ensureAll: async () => {},
    },
    isExcluded: () => false,
    $: id => (id === "deepLinkLoadingStatus" ? statusEl : null),
    showToast: msg => toasts.push(msg),
    runDefaultStartup: () => { defaultStartupCalls++; },
    rebuildListAndRender: (...args) => { rebuildArgs = args; },
    decodeStudySetPayload: async raw => {
      if (raw === "bad") throw new Error("corrupt");
      if (raw === "empty") return { title: "空题单", ids: ["other-course-1"] };
      return { title: "测试题单", ids: ["ch15-term-001"] };
    },
  };
  vm.createContext(dlCtx);
  vm.runInContext(
    [
      extractFunctionSource(appSrc, "clearQueryParams"),
      extractAsyncFunctionSource(appSrc, "openDeepLinkQuestion"),
      extractAsyncFunctionSource(appSrc, "openDeepLinkStudySet"),
    ].join("\n"),
    dlCtx,
    { filename: "deep-link-subset.js" }
  );

  // 6a. Question permalink success clears ?q and ?ch via replaceState while keeping other params
  await dlCtx.openDeepLinkQuestion("ch15-term-001", "15", 1);
  assert.equal(currentHref, "https://example.test/biochem.html?keep=1");
  assert.equal(dlCtx.state.view, "quiz");
  assert.equal(dlCtx.state.chapter, 15);
  assert.deepEqual(Array.from(rebuildArgs), [false, "ch15-term-001"]);

  // 6b. Question permalink fallback also clears ?q and ?ch and runs default startup
  currentHref = "https://example.test/biochem.html?q=missing-id&ch=99";
  dlCtx.state.view = "loading";
  dlCtx.deepLinkToken = 2;
  await dlCtx.openDeepLinkQuestion("missing-id", "99", 2);
  assert.equal(currentHref, "https://example.test/biochem.html");
  assert.equal(defaultStartupCalls, 1);
  assert(toasts.length >= 1, "Invalid permalink fallback must show a toast");

  // 6c. Valid shared study set keeps ?set= in URL
  currentHref = "https://example.test/biochem.html?set=valid";
  dlCtx.state.view = "loading";
  dlCtx.deepLinkToken = 3;
  await dlCtx.openDeepLinkStudySet("valid", 3);
  assert.equal(currentHref, "https://example.test/biochem.html?set=valid", "Valid ?set= must remain in URL until dismissed");
  assert.equal(dlCtx.state.view, "quiz");

  // 6d. Invalid shared study set clears ?set= and falls back
  currentHref = "https://example.test/biochem.html?set=bad";
  dlCtx.state.view = "loading";
  dlCtx.deepLinkToken = 4;
  await dlCtx.openDeepLinkStudySet("bad", 4);
  assert.equal(currentHref, "https://example.test/biochem.html", "Corrupt ?set= must be cleared on fallback");
  assert.equal(defaultStartupCalls, 2);

  // 6e. Cancellation guard: navigating away while awaiting shard prevents hijacking
  currentHref = "https://example.test/biochem.html?q=ch16-a1-01&ch=16";
  dlCtx.state.view = "loading";
  dlCtx.deepLinkToken = 5;
  dlCtx.loader.ensureChapter = async () => {
    // Simulate user clicking "返回首页" while shard is in flight
    dlCtx.deepLinkToken++;
    dlCtx.state.view = "home";
    dlCtx.QUESTION_MAP.set("ch16-a1-01", { id: "ch16-a1-01", chapter: 16 });
  };
  await dlCtx.openDeepLinkQuestion("ch16-a1-01", "16", 5);
  assert.equal(dlCtx.state.view, "home", "Cancelled deep link must not hijack view after user returns home");
}

// 7. Verify tag button wrap protection CSS & viewport-aware tag popover placement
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
  const inputEl = {
    value: "",
    focused: false,
    selected: false,
    attrs: new Map(),
    focus() { this.focused = true; },
    select() { this.selected = true; },
    setAttribute(k, v) { this.attrs.set(k, String(v)); },
    removeAttribute(k) { this.attrs.delete(k); },
  };
  const suggestionsEl = {
    innerHTML: "",
    classList: createClassList([]),
    querySelectorAll() { return []; },
  };
  const suggestionsEmptyEl = {
    textContent: "",
    classList: createClassList(["tag-suggestions-empty", "hidden"]),
  };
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
    tagSuggestionsEmpty: suggestionsEmptyEl,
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
      extractFunctionSource(appSrc, "syncTagTriggerExpandedState"),
      extractFunctionSource(appSrc, "setActiveTagSuggestion"),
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

// 8. Verify renderQuestionTags hides #qCustomTagsRow when empty and omits #btnAddTagInline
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
    tagSuggestionIndex: -1,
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
    preserveContainerFocus(_el, fn) { if (typeof fn === "function") fn(); },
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
      extractFunctionSource(appSrc, "syncTagTriggerExpandedState"),
      extractFunctionSource(appSrc, "setActiveTagSuggestion"),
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

// 8. Verify user tag cache reuse, selective #tagFilterSelect rebuilds, (0) placeholder transitions, and all 7 mutation paths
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
  const mockSuggestions = {
    innerHTML: "",
    classList: { add() {}, remove() {} },
  };
  const mockSuggestionsEmpty = {
    textContent: "",
    classList: { add() {}, remove() {} },
  };
  const mockTagInput = {
    value: "",
    setAttribute() {},
    removeAttribute() {},
  };
  const mockBackupSummary = { textContent: "" };
  const mockDataModal = { open: false };

  const elements = {
    tagFilterSelect: mockSelect,
    tagSuggestions: mockSuggestions,
    tagSuggestionsEmpty: mockSuggestionsEmpty,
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
      tagPopoverOpen: false,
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
    invalidateStatsCache() {},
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

  Object.assign(cacheCtx, {normalizeTagName: syncMergeEsm.normalizeTagName, recTs: syncMergeEsm.tsOf});
  vm.createContext(cacheCtx);
  vm.runInContext(
    [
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

  // 8a. First call scans memory.records and builds #tagFilterSelect
  cacheCtx.syncTagFilterOptions();
  assert.equal(recordScans, 1, "First syncTagFilterOptions should scan memory.records once");
  assert.equal(innerHtmlWrites, 1, "First render must populate sel.innerHTML once");
  assert.equal(valueWrites, 0, "sel.value is already '' so no redundant value write");
  assert(
    mockSelect.innerHTML.includes('<option value="Midterm">Midterm (2)</option><option value="Enzymes">Enzymes (1)</option>'),
    "Options should preserve count-descending tag order"
  );

  // 8b. Unchanged repeated navigations and renderTagSuggestions reuse cache with zero scans and zero innerHTML writes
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

  // 8c. Switching state.tagFilter between existing tags skips innerHTML rebuild and only updates sel.value
  cacheCtx.state.tagFilter = "Midterm";
  cacheCtx.syncTagFilterOptions();
  assert.equal(innerHtmlWrites, 1, "Switching to existing tag must not rebuild sel.innerHTML");
  assert.equal(valueWrites, 1, "Switching to existing tag must update sel.value once");
  assert.equal(mockSelect.value, "Midterm");
  cacheCtx.syncTagFilterOptions();
  assert.equal(valueWrites, 1, "Repeated call with same tagFilter must not rewrite sel.value");

  // 8d. Missing-tag (0) placeholder transitions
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

  // 8e. addQuestionTag invalidates on real add, skips invalidation on duplicate
  const prevScans = recordScans;
  const prevWrites = innerHtmlWrites;
  assert.equal(cacheCtx.addQuestionTag({ id: "q1" }, "Midterm"), false, "Duplicate tag add returns false");
  assert.equal(recordScans, prevScans, "Duplicate tag add must not invalidate or rescan");
  assert.equal(innerHtmlWrites, prevWrites, "Duplicate tag add must not invalidate or rebuild");

  assert.equal(cacheCtx.addQuestionTag({ id: "q2" }, "Pathways"), true);
  assert.equal(recordScans, prevScans + 1, "addQuestionTag must invalidate cache and rescan once");
  assert.equal(innerHtmlWrites, prevWrites + 1, "addQuestionTag must rebuild sel.innerHTML");
  assert(mockSelect.innerHTML.includes('<option value="Pathways">Pathways (1)</option>'));

  // 8f. removeQuestionTag invalidates and transitions active filter to (0) when count reaches 0
  cacheCtx.state.tagFilter = "Pathways";
  cacheCtx.syncTagFilterOptions();
  const writesBeforeRemove = innerHtmlWrites;
  assert.equal(cacheCtx.removeQuestionTag({ id: "q2" }, "Pathways"), true);
  assert(innerHtmlWrites > writesBeforeRemove, "removeQuestionTag must invalidate and rebuild sel.innerHTML");
  assert(mockSelect.innerHTML.includes('<option value="Pathways">Pathways (0)</option>'), "Removed active tag should show (0) placeholder");
  cacheCtx.state.tagFilter = "";
  cacheCtx.syncTagFilterOptions();

  // 8g. saveSharedSetAsTag invalidates when addedCount > 0, skips when addedCount === 0
  cacheCtx.state.sharedSet = { title: "SharedPack", ids: ["q1", "q3"] };
  const writesBeforeShare = innerHtmlWrites;
  cacheCtx.saveSharedSetAsTag();
  assert.equal(innerHtmlWrites, writesBeforeShare + 1, "saveSharedSetAsTag must invalidate and rebuild when tags are added");
  assert(mockSelect.innerHTML.includes('<option value="SharedPack">SharedPack (2)</option>'));
  cacheCtx.saveSharedSetAsTag();
  assert.equal(innerHtmlWrites, writesBeforeShare + 1, "saveSharedSetAsTag with 0 new additions must not invalidate");

  // 8h. applyCloudData invalidates cache and refreshes #tagFilterSelect even when renderQuizView(false) is skipped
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

  // 8i. applyImportedBackup invalidates cache and updates #tagFilterSelect in both merge and overwrite modes
  const writesBeforeImport = innerHtmlWrites;
  cacheCtx.applyImportedBackup({
    records: {
      q1: { updatedAt: 900, tags: ["ImportedTag"], tagMeta: { ImportedTag: { active: true, ts: 900 } } },
    },
  });
  assert.equal(innerHtmlWrites, writesBeforeImport + 1, "applyImportedBackup (merge) must invalidate and rebuild #tagFilterSelect");
  assert(mockSelect.innerHTML.includes('<option value="ImportedTag">ImportedTag (1)</option>'));
  assert(mockSelect.innerHTML.includes('<option value="CloudTag">CloudTag (1)</option>'), "merge import must preserve existing CloudTag");

  const writesBeforeOverwrite = innerHtmlWrites;
  cacheCtx.applyImportedBackup(
    {
      records: {
        q1: { updatedAt: 950, tags: ["ImportedTag"], tagMeta: { ImportedTag: { active: true, ts: 950 } } },
      },
    },
    { mode: "overwrite" }
  );
  assert.equal(innerHtmlWrites, writesBeforeOverwrite + 1, "applyImportedBackup (overwrite) must invalidate and rebuild #tagFilterSelect");
  assert(mockSelect.innerHTML.includes('<option value="ImportedTag">ImportedTag (1)</option>'));
  assert(!mockSelect.innerHTML.includes("CloudTag"));

  // 8j. Verify #btnResetChapter and #btnResetAll handlers invalidate cache before rebuilding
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

console.log("OK: course HTML IDs, hidden quizView, course-loader query shard prediction, client/server mergeRecord custom-tag LWW & cap, study-set codec, cloud sync loading guard, deep-link URL cleanup, mobile filter/tag UI, and user tag cache / select rebuild guards");
// 8. Verify copyTextToClipboard uses navigator.clipboard.writeText exclusively without document.execCommand
{
  const copySrc = extractAsyncFunctionSource(appSrc, "copyTextToClipboard");
  assert(!copySrc.includes("execCommand"), "copyTextToClipboard must not reference document.execCommand");

  async function runCopyCase(navigatorValue, text) {
    let execCommandCalls = 0;
    let createElementCalls = 0;
    const ctx = {
      navigator: navigatorValue,
      document: {
        execCommand() {
          execCommandCalls++;
          return true;
        },
        createElement() {
          createElementCalls++;
          return {};
        },
        body: {
          appendChild() {},
          removeChild() {},
        },
      },
    };
    vm.createContext(ctx);
    vm.runInContext(copySrc, ctx, { filename: "app-clipboard-subset.js" });
    const ok = await ctx.copyTextToClipboard(text);
    return { ok, execCommandCalls, createElementCalls };
  }

  // Success via navigator.clipboard.writeText
  const written = [];
  const okRes = await runCopyCase(
    {
      clipboard: {
        async writeText(val) {
          written.push(val);
        },
      },
    },
    "https://example.test/biochem.html?q=ch1-a1-01"
  );
  assert.equal(okRes.ok, true, "Should return true when navigator.clipboard.writeText succeeds");
  assert.deepEqual(written, ["https://example.test/biochem.html?q=ch1-a1-01"]);
  assert.equal(okRes.execCommandCalls, 0, "Must never call document.execCommand on success");
  assert.equal(okRes.createElementCalls, 0, "Must never create temporary DOM elements on success");

  // Rejection from navigator.clipboard.writeText
  const rejectRes = await runCopyCase(
    {
      clipboard: {
        async writeText() {
          throw new Error("Permission denied");
        },
      },
    },
    "https://example.test/biochem.html?q=ch1-a1-02"
  );
  assert.equal(rejectRes.ok, false, "Should return false when navigator.clipboard.writeText rejects");
  assert.equal(rejectRes.execCommandCalls, 0, "Must not fall back to document.execCommand on rejection");
  assert.equal(rejectRes.createElementCalls, 0, "Must not create temporary textarea on rejection");

  // Missing navigator.clipboard (e.g., non-secure HTTP or file://)
  const missingClipboardRes = await runCopyCase({}, "https://example.test/biochem.html?q=ch1-a1-03");
  assert.equal(missingClipboardRes.ok, false, "Should return false when navigator.clipboard is missing");
  assert.equal(missingClipboardRes.execCommandCalls, 0, "Must not call document.execCommand when clipboard is missing");
  assert.equal(missingClipboardRes.createElementCalls, 0, "Must not create temporary textarea when clipboard is missing");

  // Missing navigator entirely
  const missingNavigatorRes = await runCopyCase(undefined, "https://example.test/biochem.html?q=ch1-a1-04");
  assert.equal(missingNavigatorRes.ok, false, "Should return false when navigator is undefined");
  assert.equal(missingNavigatorRes.execCommandCalls, 0, "Must not call document.execCommand when navigator is undefined");
  assert.equal(missingNavigatorRes.createElementCalls, 0, "Must not create temporary textarea when navigator is undefined");
}

console.log("OK: course HTML IDs, hidden quizView, course-loader query shard prediction, client/server mergeRecord custom-tag LWW & cap, study-set codec, cloud sync loading guard, deep-link URL cleanup, tag popover placement, mobile filter UI, and clipboard copyTextToClipboard");
