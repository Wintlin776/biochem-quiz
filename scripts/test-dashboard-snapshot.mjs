import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const appSrc = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const loaderSrc = readFileSync(new URL("../course-loader.js", import.meta.url), "utf8");
const courseConfigSrc = readFileSync(new URL("../course-config.js", import.meta.url), "utf8");
const biochemBundleSrc = readFileSync(new URL("../data/questions.js", import.meta.url), "utf8");

function loadBiochemData() {
  const ctx = { window: {} };
  vm.createContext(ctx);
  vm.runInContext(biochemBundleSrc, ctx, { filename: "data/questions.js" });
  return ctx.window.BIOCHEM_DATA;
}

function loadCourseConfig() {
  const ctx = { window: {} };
  vm.createContext(ctx);
  vm.runInContext(courseConfigSrc, ctx, { filename: "course-config.js" });
  return ctx.window.QuizCourses;
}

function extractFunctionSource(src, name) {
  const sig = `function ${name}(`;
  const start = src.indexOf(sig);
  assert(start >= 0, `Could not find ${sig} in source`);
  const braceStart = src.indexOf("{", start);
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;
  for (let i = braceStart; i < src.length; i++) {
    const ch = src[i];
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
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === "`") inTemplate = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`Unclosed function ${name}`);
}

const BIOCHEM_DATA = loadBiochemData();
const QUIZ_COURSES = loadCourseConfig();
const DAY_MS = 86400000;

// ---------------------------------------------------------------------------
// 1. Equivalence tests: computeDashboardSnapshot vs legacy helpers
// ---------------------------------------------------------------------------
function createStatsHarness({ data, course, loadedChapters = null, fixedNow = 1766640000000 }) {
  const fnNames = [
    "getRec",
    "getChapterTag",
    "isChapterExcluded",
    "hasEffectiveTag",
    "isExcluded",
    "isMastered",
    "isBad",
    "isFuzzy",
    "isDone",
    "isActiveWrong",
    "isDueForReview",
    "computeAccuracy",
    "computeGlobalStats",
    "computeChapterStats",
    "computeReviewForecast",
    "computeTypeAccuracy",
    "computeWeakChapters",
    "computeDashboardSnapshot",
  ];
  const combined = fnNames.map(n => extractFunctionSource(appSrc, n)).join("\n\n");

  const CHAPTERS = data.chapters;
  const CHAPTER_MAP = new Map(CHAPTERS.map(c => [c.chapter, c]));
  const QUESTIONS = loadedChapters
    ? data.questions.filter(q => loadedChapters.has(q.chapter))
    : data.questions.slice();
  const CHAPTER_QUESTIONS = new Map();
  for (const q of QUESTIONS) {
    if (!CHAPTER_QUESTIONS.has(q.chapter)) CHAPTER_QUESTIONS.set(q.chapter, []);
    CHAPTER_QUESTIONS.get(q.chapter).push(q);
  }

  const loader = loadedChapters
    ? { isChapterLoaded: chNum => loadedChapters.has(chNum) }
    : null;

  const memory = {
    records: {},
    prefs: { chapterTags: {} },
    lastSession: {},
    examHistory: [],
  };

  let getRecAllocations = 0;
  let getChapterTagCalls = 0;
  let questionElementReads = 0;
  let questionsSomeCalls = 0;

  const trackedQuestions = new Proxy(QUESTIONS, {
    get(target, prop, receiver) {
      if (prop === "some") {
        return (...args) => {
          questionsSomeCalls++;
          return Array.prototype.some.apply(target, args);
        };
      }
      if (typeof prop === "string" && /^\d+$/.test(prop)) {
        questionElementReads++;
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  const FakeDate = class extends Date {
    constructor(...args) {
      super(...(args.length ? args : [fixedNow]));
    }
    static now() {
      return fixedNow;
    }
  };

  const preamble = `
    const DEFAULT_REC = Object.freeze({
      status: "unseen",
      userChoice: null,
      attempts: 0,
      wrongCount: 0,
      correctStreak: 0,
      intervalDays: 0,
      lastReviewedAt: 0,
      updatedAt: 0,
      nextReviewAt: 0,
      bookmarked: false,
      note: "",
      wrongResolved: false,
      outOfScope: false,
      poop: false,
    });
    const EMPTY_CHAPTER_TAG = Object.freeze({ outOfScope: false, poop: false });
    const OOS_CHAPTER_TAG = Object.freeze({ outOfScope: true, poop: false });
    const POOP_CHAPTER_TAG = Object.freeze({ outOfScope: false, poop: true });
    const BOTH_CHAPTER_TAG = Object.freeze({ outOfScope: true, poop: true });
    let cachedGlobalStats = null;
    const cachedChapterStats = new Map();
    function __getCachedStats() {
      return { cachedGlobalStats, cachedChapterStats };
    }
  `;
  const ctx = {
    Date: FakeDate,
    DAY_MS,
    CHAPTERS,
    CHAPTER_MAP,
    CHAPTER_QUESTIONS,
    QUESTIONS: trackedQuestions,
    course,
    loader,
    memory,
  };
  vm.createContext(ctx);
  vm.runInContext(`${preamble}\n${combined}`, ctx, { filename: "app-stats-subset.js" });

  // Instrument getRec and getChapterTag after definition
  const origGetRec = ctx.getRec;
  ctx.getRec = qid => {
    if (!memory.records[qid]) getRecAllocations++;
    return origGetRec(qid);
  };
  const origGetChapterTag = ctx.getChapterTag;
  ctx.getChapterTag = chNum => {
    getChapterTagCalls++;
    return origGetChapterTag(chNum);
  };

  return {
    ctx,
    memory,
    QUESTIONS,
    CHAPTERS,
    resetCounters() {
      getRecAllocations = 0;
      getChapterTagCalls = 0;
      questionElementReads = 0;
      questionsSomeCalls = 0;
    },
    getCounters() {
      return { getRecAllocations, getChapterTagCalls, questionElementReads, questionsSomeCalls };
    },
  };
}

function assertSnapshotMatchesLegacy(harness, label) {
  const { ctx, CHAPTERS } = harness;
  harness.resetCounters();
  const snap = ctx.computeDashboardSnapshot(7, 5);
  const snapCounters = harness.getCounters();

  assert.equal(
    snapCounters.questionElementReads,
    harness.QUESTIONS.length,
    `${label}: computeDashboardSnapshot must scan QUESTIONS exactly once`
  );
  assert.equal(snapCounters.questionsSomeCalls, 0, `${label}: zero QUESTIONS.some() calls`);
  assert.equal(snapCounters.getRecAllocations, 0, `${label}: zero getRec() unseen allocations`);
  assert.equal(snapCounters.getChapterTagCalls, 0, `${label}: zero getChapterTag() calls`);

  const cachedAfterSnap = ctx.__getCachedStats();
  assert.deepEqual(cachedAfterSnap.cachedGlobalStats, snap.global, `${label}: cachedGlobalStats must sync with snapshot.global`);
  assert.notStrictEqual(cachedAfterSnap.cachedGlobalStats, snap.global, `${label}: cachedGlobalStats must not alias snapshot.global`);
  for (const c of CHAPTERS) {
    const cachedCh = cachedAfterSnap.cachedChapterStats.get(c.chapter);
    const snapCh = snap.chapters.get(c.chapter);
    assert.deepEqual(cachedCh, snapCh, `${label}: cachedChapterStats[${c.chapter}] must sync with snapshot.chapters`);
    assert.notStrictEqual(cachedCh, snapCh, `${label}: cachedChapterStats[${c.chapter}] must not alias snapshot.chapters`);
  }

  const legacyGlobal = ctx.computeGlobalStats();
  const legacyForecast = ctx.computeReviewForecast(7);
  const legacyTypeAcc = ctx.computeTypeAccuracy();
  const legacyWeak = ctx.computeWeakChapters(5);

  assert.deepEqual(snap.global, legacyGlobal, `${label}: global stats mismatch`);
  assert.deepEqual(snap.forecast, legacyForecast, `${label}: forecast mismatch`);
  assert.equal(snap.forecast.days[0].count, snap.global.due, `${label}: forecast Today bucket must equal global.due`);
  assert.deepEqual(snap.typeAccuracy, legacyTypeAcc, `${label}: typeAccuracy mismatch`);
  assert.deepEqual(snap.weakChapters, legacyWeak, `${label}: weakChapters mismatch`);

  for (const c of CHAPTERS) {
    const legacyCh = ctx.computeChapterStats(c.chapter);
    const snapCh = snap.chapters.get(c.chapter);
    assert.deepEqual(snapCh, legacyCh, `${label}: chapter ${c.chapter} stats mismatch`);
    const legacyTag = ctx.getChapterTag(c.chapter);
    const snapTag = snap.chapterTags.get(c.chapter);
    assert.deepEqual(snapTag, legacyTag, `${label}: chapter ${c.chapter} tag mismatch`);
  }
}

// 1a. 0% answered (all unseen) on full 2,174-question biochem bank
{
  const h = createStatsHarness({ data: BIOCHEM_DATA, course: QUIZ_COURSES.biochem });
  assert.equal(h.QUESTIONS.length, 2174, "Expected 2,174 biochem questions");
  assertSnapshotMatchesLegacy(h, "0% answered (full biochem)");
}

// 1b. 50% answered + mixed statuses, bookmarks, notes, forecast buckets, excluded questions & chapters
{
  const fixedNow = 1766640000000;
  const h = createStatsHarness({ data: BIOCHEM_DATA, course: QUIZ_COURSES.biochem, fixedNow });
  const statuses = ["correct", "mastered", "wrong", "unmastered", "fuzzy"];
  h.QUESTIONS.forEach((q, idx) => {
    if (idx % 2 === 0) {
      const status = statuses[idx % statuses.length];
      const dayOffset = (idx % 10) - 2; // -2 (overdue) .. +7 (beyond 7-day window)
      h.memory.records[q.id] = {
        status,
        userChoice: "A",
        attempts: 1,
        wrongCount: status === "wrong" || status === "unmastered" ? 1 : 0,
        correctStreak: status === "correct" || status === "mastered" ? 2 : 0,
        intervalDays: 3,
        lastReviewedAt: fixedNow - DAY_MS,
        updatedAt: fixedNow - 1000,
        nextReviewAt: idx % 14 === 0 ? 0 : fixedNow + dayOffset * DAY_MS,
        bookmarked: idx % 6 === 0,
        note: idx % 10 === 0 ? "important pathway" : idx % 10 === 2 ? "   " : "",
        wrongResolved: idx % 8 === 0,
        outOfScope: idx % 37 === 0,
        poop: idx % 53 === 0,
      };
    } else if (idx % 19 === 0) {
      // Unseen question with bookmark/note/exclusion tag
      h.memory.records[q.id] = {
        status: "unseen",
        bookmarked: true,
        note: "review later",
        outOfScope: idx % 38 === 0,
        poop: idx % 57 === 0,
      };
    }
  });
  h.memory.prefs.chapterTags = {
    "2": { outOfScope: true, poop: false },
    "5": { outOfScope: false, poop: true },
    "9": { outOfScope: true, poop: true },
  };
  assertSnapshotMatchesLegacy(h, "50% answered + exclusions");
}

// 1c. Partial shard loading (only chapter 1 loaded; chapters 2..27 unloaded)
{
  const h = createStatsHarness({
    data: BIOCHEM_DATA,
    course: QUIZ_COURSES.biochem,
    loadedChapters: new Set([1]),
  });
  h.memory.prefs.chapterTags = {
    "1": { outOfScope: false, poop: false },
    "3": { outOfScope: true, poop: false },
  };
  for (let i = 0; i < Math.min(20, h.QUESTIONS.length); i++) {
    h.memory.records[h.QUESTIONS[i].id] = {
      status: i % 3 === 0 ? "wrong" : "correct",
      nextReviewAt: 1766640000000 + i * 3600000,
      wrongResolved: false,
      bookmarked: i % 4 === 0,
      note: i === 0 ? "ch1 note" : "",
    };
  }
  assertSnapshotMatchesLegacy(h, "partial shard loading (ch1 only)");
}

// 1d. Non-granular MCQ fallback (questions have type="mcq" and subType not in filters)
{
  const syntheticData = {
    chapters: [
      { chapter: 1, part: 1, partTitle: "Part 1", title: "Ch 1", counts: { total: 4 } },
    ],
    questions: [
      { id: "q1", chapter: 1, type: "mcq", subType: "generic" },
      { id: "q2", chapter: 1, type: "mcq", subType: "generic" },
      { id: "q3", chapter: 1, type: "term", subType: "term" },
      { id: "q4", chapter: 1, type: "short", subType: "short" },
    ],
  };
  const h = createStatsHarness({ data: syntheticData, course: QUIZ_COURSES.biochem });
  h.memory.records.q1 = { status: "correct" };
  h.memory.records.q2 = { status: "wrong" };
  h.memory.records.q3 = { status: "fuzzy" };
  assertSnapshotMatchesLegacy(h, "non-granular MCQ fallback");
}

// 1e. Granular MCQ exists only on an excluded question (legacy checks all QUESTIONS before exclusion)
{
  const syntheticData = {
    chapters: [
      { chapter: 1, part: 1, partTitle: "Part 1", title: "Ch 1", counts: { total: 3 } },
    ],
    questions: [
      { id: "q1", chapter: 1, type: "mcq", subType: "A1" },
      { id: "q2", chapter: 1, type: "mcq", subType: "generic" },
      { id: "q3", chapter: 1, type: "term", subType: "term" },
    ],
  };
  const h = createStatsHarness({ data: syntheticData, course: QUIZ_COURSES.biochem });
  h.memory.records.q1 = { status: "correct", outOfScope: true };
  h.memory.records.q3 = { status: "mastered" };
  assertSnapshotMatchesLegacy(h, "granular MCQ only on excluded question");
}

// ---------------------------------------------------------------------------
// 2. Verify render() on home view runs 1 snapshot and 0 duplicate scans
// ---------------------------------------------------------------------------
{
  const renderSrc = extractFunctionSource(appSrc, "render");
  const syncSidebarBadgesSrc = extractFunctionSource(appSrc, "syncSidebarCounterBadges");
  const updateSidebarSrc = extractFunctionSource(appSrc, "updateSidebarCounters");
  const renderChapterTreeSrc = extractFunctionSource(appSrc, "renderChapterTree");
  const computeAccuracySrc = extractFunctionSource(appSrc, "computeAccuracy");
  const renderHomeSrc = extractFunctionSource(appSrc, "renderHome");

  let snapshotCalls = 0;
  let legacyCalls = 0;

  function makeEl(id) {
    return {
      id,
      textContent: "",
      innerHTML: "",
      dataset: {},
      classList: { toggle() {}, add() {}, remove() {} },
      setAttribute() {},
      removeAttribute() {},
      addEventListener() {},
      querySelectorAll() { return []; },
    };
  }
  const els = new Map();
  const $ = id => {
    if (!els.has(id)) els.set(id, makeEl(id));
    return els.get(id);
  };

  const sampleChapter = BIOCHEM_DATA.chapters[0];
  const sampleSnapshot = {
    global: { total: 10, rawTotal: 10, done: 2, good: 2, bad: 0, fuzzy: 0, wrongBook: 0, bookmarks: 1, due: 1, notes: 0, excluded: 0, outOfScope: 0, poop: 0 },
    chapters: new Map([[sampleChapter.chapter, { total: 10, done: 2, good: 2, bad: 0, excluded: 0 }]]),
    chapterTags: new Map([[sampleChapter.chapter, { outOfScope: false, poop: false }]]),
    forecast: { days: [{ offset: 0, label: "今天", count: 1 }], total: 1, max: 1, laterToday: 0 },
    typeAccuracy: [{ key: "A1", label: "A1 型题", total: 10, done: 2, good: 2, bad: 0, fuzzy: 0, acc: 100 }],
    weakChapters: [],
  };

  const ctx = {
    $,
    document: { querySelectorAll: () => [] },
    state: { view: "home", mode: "practice", chapter: 0, list: [], showAllExamHistory: false, exam: { questions: [] } },
    DATA: { meta: { title: "Test Biochem" } },
    CHAPTERS: [sampleChapter],
    CHAPTER_MAP: new Map([[sampleChapter.chapter, sampleChapter]]),
    QUESTION_MAP: new Map(),
    memory: { lastSession: {}, examHistory: [], sessionUpdatedAt: 0 },
    course: QUIZ_COURSES.biochem,
    courses: { biochem: QUIZ_COURSES.biochem },
    courseId: "biochem",
    courseHref: id => `${id}.html`,
    openChapterParts: new Set(),
    aiTutor: { syncContext() {} },
    escapeHtml: s => String(s ?? ""),
    preserveContainerFocus: (_container, renderFn) => renderFn(),
    setCurrentState() {},
    preserveContainerFocus: (_container, fn) => fn(),
    languagePicker() {},
    formatExamDate: () => ({ short: "—", full: "" }),
    formatDuration: () => "0:00",
    renderRightSheet() {},
    renderExamSetup() {},
    renderExamResult() {},
    renderQuizView() {},
    computeDashboardSnapshot() {
      snapshotCalls++;
      return sampleSnapshot;
    },
    computeGlobalStats() { legacyCalls++; return sampleSnapshot.global; },
    computeChapterStats() { legacyCalls++; return { total: 0, done: 0, good: 0, bad: 0, excluded: 0 }; },
    computeReviewForecast() { legacyCalls++; return sampleSnapshot.forecast; },
    computeTypeAccuracy() { legacyCalls++; return sampleSnapshot.typeAccuracy; },
    computeWeakChapters() { legacyCalls++; return sampleSnapshot.weakChapters; },
    getChapterTag() { legacyCalls++; return { outOfScope: false, poop: false }; },
    cachedGlobalStats: null,
    cachedChapterStats: new Map(),
    Map,
    Set,
    Object,
    Array,
    String,
    Number,
    Math,
  };
  vm.createContext(ctx);
  vm.runInContext(
    `${syncSidebarBadgesSrc}\n${updateSidebarSrc}\n${renderChapterTreeSrc}\n${computeAccuracySrc}\n${renderHomeSrc}\n${renderSrc}`,
    ctx,
    { filename: "app-home-render-subset.js" }
  );

  ctx.render(false);
  assert.equal(snapshotCalls, 1, "render() on home view must invoke computeDashboardSnapshot() exactly once");
  assert.equal(legacyCalls, 0, "render() on home view must not call legacy full-scan stats helpers");
  assert.deepEqual({ ...ctx.cachedGlobalStats }, sampleSnapshot.global, "updateSidebarCounters(snapshot.global) must sync cachedGlobalStats");
  assert.notStrictEqual(ctx.cachedGlobalStats, sampleSnapshot.global, "cachedGlobalStats must not alias snapshot.global");
  assert.deepEqual(
    { ...ctx.cachedChapterStats.get(sampleChapter.chapter) },
    sampleSnapshot.chapters.get(sampleChapter.chapter),
    "renderChapterTree(snapshot.chapters, snapshot.chapterTags) must sync cachedChapterStats"
  );
  assert.notStrictEqual(
    ctx.cachedChapterStats.get(sampleChapter.chapter),
    sampleSnapshot.chapters.get(sampleChapter.chapter),
    "cachedChapterStats entry must not alias snapshot.chapters entry"
  );
}

// ---------------------------------------------------------------------------
// 3. Verify course-loader.js source tagging + deferred prefetch refresh
// ---------------------------------------------------------------------------
async function testPrefetchAndDemandRefresh() {
  const manifest = JSON.parse(readFileSync(new URL("../data/manifest.json", import.meta.url), "utf8"));
  const shardMap = new Map();
  for (const ch of manifest.chapters) {
    const pad = String(ch.chapter).padStart(2, "0");
    const url = `data/shards/ch${pad}.json`;
    shardMap.set(url, JSON.parse(readFileSync(new URL(`../${url}`, import.meta.url), "utf8")));
  }

  // Test 3a: HTTP mode — 26 prefetched shards trigger 1 home refresh after completion
  {
    const chunkEvents = [];
    const ctx = {
      window: {},
      location: { protocol: "https:" },
      localStorage: { getItem: () => null },
      fetch: async url => {
        // Simulate realistic async shard arrival across concurrency-4 waves
        await new Promise(r => setTimeout(r, 2));
        if (url === "data/manifest.json") {
          return { ok: true, json: async () => manifest };
        }
        if (shardMap.has(url)) {
          return { ok: true, json: async () => shardMap.get(url) };
        }
        return { ok: false, status: 404 };
      },
      setTimeout,
      clearTimeout,
      Promise,
      Map,
      Set,
      Array,
      Object,
      String,
      Number,
      Error,
      encodeURIComponent,
    };
    vm.createContext(ctx);
    vm.runInContext(loaderSrc, ctx, { filename: "course-loader.js" });

    const loader = ctx.window.CourseLoader.createLoader({
      storageKey: "test_key",
      globalKey: "BIOCHEM_DATA",
    });
    const initial = await loader.loadInitial();
    assert.equal(loader.loadedCount(), 1, "Initial load should load exactly 1 chapter shard");
    assert.equal(loader.isAllLoaded(), false, "All shards should not be loaded yet");

    // Simulate app.js boot() chunk hook & deferred prefetch refresh
    let homeRenders = 0;
    let prefetchInFlight = false;
    let prefetchAddedCount = 0;
    let chunkRefreshTimer = null;
    const seenIds = new Set(initial.questions.map(q => q.id));

    function applyChunkRefresh() {
      homeRenders++;
    }
    function scheduleChunkRefresh() {
      if (chunkRefreshTimer !== null) return;
      chunkRefreshTimer = setTimeout(() => {
        chunkRefreshTimer = null;
        applyChunkRefresh();
      }, 10);
    }

    loader.onChunk((chNum, qs, meta) => {
      chunkEvents.push({ chNum, count: qs.length, source: meta && meta.source });
      let added = 0;
      for (const q of qs) {
        if (!seenIds.has(q.id)) {
          seenIds.add(q.id);
          added++;
        }
      }
      if (added > 0) {
        const isPrefetch = prefetchInFlight && (!meta || meta.source !== "demand");
        if (isPrefetch) {
          prefetchAddedCount += added;
        } else {
          scheduleChunkRefresh();
        }
      }
    });

    prefetchInFlight = true;
    await loader.startBackgroundPrefetch().finally(() => {
      prefetchInFlight = false;
      if (prefetchAddedCount > 0) {
        prefetchAddedCount = 0;
        if (chunkRefreshTimer !== null) {
          clearTimeout(chunkRefreshTimer);
          chunkRefreshTimer = null;
        }
        applyChunkRefresh();
      }
    });

    assert.equal(chunkEvents.length, 26, "Expected 26 prefetched shard notifications");
    assert(chunkEvents.every(e => e.source === "prefetch"), "All background shards should be tagged source='prefetch'");
    assert.equal(seenIds.size, 2174, "All 2,174 questions should be loaded after prefetch");
    assert.equal(homeRenders, 1, "Background prefetch of 26 shards must trigger at most 1 homeView refresh");
  }

  // Test 3b: Explicit ensureChapter during prefetch tags that shard as source='demand'
  {
    const chunkSources = new Map();
    const ctx = {
      window: {},
      location: { protocol: "https:" },
      localStorage: { getItem: () => null },
      fetch: async url => {
        await new Promise(r => setTimeout(r, 3));
        if (url === "data/manifest.json") return { ok: true, json: async () => manifest };
        if (shardMap.has(url)) return { ok: true, json: async () => shardMap.get(url) };
        return { ok: false, status: 404 };
      },
      setTimeout,
      clearTimeout,
      Promise,
      Map,
      Set,
      Array,
      Object,
      String,
      Number,
      Error,
      encodeURIComponent,
    };
    vm.createContext(ctx);
    vm.runInContext(loaderSrc, ctx, { filename: "course-loader.js" });

    const loader = ctx.window.CourseLoader.createLoader({
      storageKey: "test_key",
      globalKey: "BIOCHEM_DATA",
    });
    await loader.loadInitial();
    loader.onChunk((chNum, _qs, meta) => {
      chunkSources.set(chNum, meta && meta.source);
    });

    const prefetchPromise = loader.startBackgroundPrefetch();
    await loader.ensureChapter(10);
    assert.equal(chunkSources.get(10), "demand", "Explicit ensureChapter(10) must emit source='demand'");
    await prefetchPromise;
    assert.equal(chunkSources.get(2), "prefetch", "Background prefetched chapter 2 must emit source='prefetch'");
  }

  // Test 3c: file:// fallback loads full bundle immediately and does not prefetch
  {
    let chunkCount = 0;
    const ctx = {
      window: { BIOCHEM_DATA },
      location: { protocol: "file:" },
      localStorage: { getItem: () => null },
      setTimeout,
      clearTimeout,
      Promise,
      Map,
      Set,
      Array,
      Object,
      String,
      Number,
      Error,
      encodeURIComponent,
    };
    vm.createContext(ctx);
    vm.runInContext(loaderSrc, ctx, { filename: "course-loader.js" });

    const loader = ctx.window.CourseLoader.createLoader({
      storageKey: "test_key",
      globalKey: "BIOCHEM_DATA",
    });
    const full = await loader.loadInitial();
    assert.equal(full.questions.length, 2174, "file:// fallback should load all 2,174 questions at boot");
    assert.equal(loader.isAllLoaded(), true, "file:// fallback must report isAllLoaded() === true");
    loader.onChunk(() => { chunkCount++; });
    await loader.startBackgroundPrefetch();
    assert.equal(chunkCount, 0, "file:// fallback must not emit prefetch chunks");
  }
}

await testPrefetchAndDemandRefresh();

console.log(
  "OK: single-pass computeDashboardSnapshot equivalence (0%, 50%, exclusions, partial shards, MCQ fallback), 1-scan home render(), deferred background prefetch refresh, on-demand ensureChapter refresh, and file:// fallback"
);
