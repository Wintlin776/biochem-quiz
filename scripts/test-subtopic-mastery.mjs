#!/usr/bin/env node
/**
 * Unit tests for subtopic mastery analytics, weak-subtopic/multi-chapter exam targeting,
 * post-exam subtopic scorecards, and cross-chapter queue subtopic filtering.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { extractFunctionSource } from "./_lib/source-extract.mjs";

const appSrc = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const utilsSrc = readFileSync(new URL("../utils.js", import.meta.url), "utf8");
const syncMergeSrc = readFileSync(new URL("../sync-merge.js", import.meta.url), "utf8");
const courseConfigSrc = readFileSync(new URL("../course-config.js", import.meta.url), "utf8");

function loadCourseConfig() {
  const ctx = { window: {} };
  vm.createContext(ctx);
  vm.runInContext(courseConfigSrc, ctx, { filename: "course-config.js" });
  return ctx.window.QuizCourses;
}

const QUIZ_COURSES = loadCourseConfig();
const DAY_MS = 86400000;

const SAMPLE_CHAPTERS = [
  { chapter: 1, part: 1, partTitle: "第一篇", title: "第一章 蛋白质", counts: { total: 4 }, subtopics: ["氨基酸与肽", "空间结构"] },
  { chapter: 2, part: 1, partTitle: "第一篇", title: "第二章 酶学", counts: { total: 4 }, subtopics: ["酶动力学", "抑制作用"] },
  { chapter: 3, part: 2, partTitle: "第二篇", title: "第三章 糖代谢", counts: { total: 2 }, subtopics: ["糖酵解"] },
];

const SAMPLE_QUESTIONS = [
  { id: "q1", chapter: 1, type: "mcq", subType: "A1", subtopic: "氨基酸与肽", answer: "A" },
  { id: "q2", chapter: 1, type: "mcq", subType: "A1", subtopic: "氨基酸与肽", answer: "B" },
  { id: "q3", chapter: 1, type: "mcq", subType: "A1", subtopic: "空间结构", answer: "C" },
  { id: "q4", chapter: 1, type: "term", subType: "term", subtopic: "空间结构", answer: "..." },
  { id: "q5", chapter: 2, type: "mcq", subType: "A1", subtopic: "酶动力学", answer: "A" },
  { id: "q6", chapter: 2, type: "mcq", subType: "A1", subtopic: "酶动力学", answer: "B" },
  { id: "q7", chapter: 2, type: "mcq", subType: "A1", subtopic: "抑制作用", answer: "C" },
  { id: "q8", chapter: 2, type: "mcq", subType: "A1", subtopic: "抑制作用", answer: "D" },
  { id: "q9", chapter: 3, type: "mcq", subType: "A1", subtopic: "糖酵解", answer: "A" },
  { id: "q10", chapter: 3, type: "mcq", subType: "A1", subtopic: "糖酵解", answer: "B" },
];

function createHarness({ loadedChapters = null, fixedNow = 1766640000000 } = {}) {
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
    "getChapterSubtopics",
    "getChapterSubtopicFilter",
    "hasActiveSubtopicFilter",
    "matchesSubtopicFilter",
    "saveChapterSubtopicEntry",
    "isQueueSubtopicMode",
    "drillChapterSubtopic",
    "computeChapterStats",
    "computeWeakChapters",
    "computeWeakSubtopics",
    "computeDashboardSnapshot",
    "buildFilteredList",
    "computeQueueSubtopicCounts",
    "buildQueueSubtopicFilterBarHtml",
    "examMatchesTypes",
    "getSingleSelectedExamChapter",
    "buildExamPool",
    "getExamSourceSummary",
    "computeExamSummary",
  ];
  const combined = fnNames.map(n => extractFunctionSource(appSrc, n)).join("\n\n");

  const QUESTIONS = loadedChapters
    ? SAMPLE_QUESTIONS.filter(q => loadedChapters.has(q.chapter))
    : SAMPLE_QUESTIONS.slice();
  const CHAPTER_MAP = new Map(SAMPLE_CHAPTERS.map(c => [c.chapter, c]));
  const QUESTION_MAP = new Map(QUESTIONS.map(q => [q.id, q]));
  const CHAPTER_QUESTIONS = new Map();
  for (const c of SAMPLE_CHAPTERS) CHAPTER_QUESTIONS.set(c.chapter, []);
  for (const q of QUESTIONS) CHAPTER_QUESTIONS.get(q.chapter).push(q);

  const memory = {
    records: {},
    prefs: { chapterTags: {}, chapterSubtopics: {}, shuffleQuestions: false },
    prefsUpdatedAt: 0,
    lastSession: {},
    examHistory: [],
  };

  const state = {
    view: "home",
    mode: "practice",
    chapter: 0,
    typeFilter: "all",
    statusFilter: "all",
    tagFilter: "",
    excludedFilter: "all",
    searchQuery: "",
    queueSubtopicFilter: new Set(),
    sharedSet: null,
    uncappedTotal: 0,
    randomOrderMap: new Map(),
    list: [],
    examReplayMode: false,
    exam: {
      sourceMode: "preset",
      scope: "all",
      chapters: new Set(),
      multiSubtopics: new Set(),
      types: new Set(["A1", "term"]),
      questions: [],
    },
  };

  const FakeDate = class extends Date {
    constructor(...args) {
      super(...(args.length ? args : [fixedNow]));
    }
    static now() {
      return fixedNow;
    }
  };

  let rebuildCalls = 0;
  let saveCalls = 0;

  const ctx = {
    communityExcluded: new Set(),
    window: {},
    Date: FakeDate,
    DAY_MS,
    CHAPTERS: SAMPLE_CHAPTERS,
    CHAPTER_MAP,
    QUESTION_MAP,
    CHAPTER_QUESTIONS,
    QUESTIONS,
    course: QUIZ_COURSES.biochem,
    loader: loadedChapters ? { isChapterLoaded: ch => loadedChapters.has(ch) } : null,
    memory,
    state,
    QUEUE_SUBTOPIC_MODES: new Set(["review", "wrong", "bookmark", "notes"]),
    DEFAULT_REC: Object.freeze({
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
    }),
    EMPTY_CHAPTER_TAG: Object.freeze({ outOfScope: false, poop: false }),
    OOS_CHAPTER_TAG: Object.freeze({ outOfScope: true, poop: false }),
    POOP_CHAPTER_TAG: Object.freeze({ outOfScope: false, poop: true }),
    BOTH_CHAPTER_TAG: Object.freeze({ outOfScope: true, poop: true }),
    cachedGlobalStats: null,
    cachedChapterStats: new Map(),
    getSearchIndex: () => new Map(),
    saveMemory: () => { saveCalls++; },
    syncFilterUI: () => {},
    closeMobileDrawers: () => {},
    showToast: () => {},
    rebuildListAndRender: () => { rebuildCalls++; },
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Math,
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(utilsSrc, ctx);
  vm.runInContext("const escapeHtml = window.QuizUtils.escapeHtml;\n" + combined, ctx, { filename: "subtopic-mastery-subset.js" });

  return { ctx, memory, state, getCounts: () => ({ rebuildCalls, saveCalls }) };
}

// 1. Dashboard snapshot subtopicStats + weakSubtopics + exclusions + lazy shards
{
  const h = createHarness();
  // ch1::氨基酸与肽 -> 1 correct, 1 wrong => 50% (done=2, good=1, bad=1)
  h.memory.records.q1 = { status: "correct" };
  h.memory.records.q2 = { status: "wrong", wrongCount: 2 };
  // ch1::空间结构 -> 1 mastered, 1 unseen => 100% (done=1, good=1)
  h.memory.records.q3 = { status: "mastered" };
  // ch2::酶动力学 -> 0 correct, 2 wrong => 0% (done=2, good=0, bad=2)
  h.memory.records.q5 = { status: "wrong", wrongCount: 1 };
  h.memory.records.q6 = { status: "wrong", wrongCount: 1 };
  // ch2::抑制作用 -> 1 wrong + 1 excluded(outOfScope) => total=1, done=1, acc=0% (bad=1)
  h.memory.records.q7 = { status: "wrong", wrongCount: 1 };
  h.memory.records.q8 = { status: "correct", outOfScope: true };
  // ch3 excluded at chapter level
  h.memory.records.q9 = { status: "wrong", wrongCount: 3 };
  h.memory.prefs.chapterTags = { "3": { outOfScope: true, poop: false } };

  const snap = h.ctx.computeDashboardSnapshot(7, 5);
  assert.equal(snap.subtopicStats.has("3::糖酵解"), false, "Excluded chapter must not appear in subtopicStats");
  assert.deepEqual(
    { ...snap.subtopicStats.get("2::抑制作用") },
    { chapter: 2, subtopic: "抑制作用", total: 1, done: 1, good: 0, bad: 1, acc: 0 }
  );
  assert.deepEqual(
    Array.from(snap.weakSubtopics.map(x => `${x.chapter}::${x.subtopic}:${x.acc}%`)),
    [
      "2::酶动力学:0%",
      "2::抑制作用:0%",
      "1::氨基酸与肽:50%",
      "1::空间结构:100%",
    ],
    "weakSubtopics must sort by acc asc, then missed count desc"
  );
  assert.deepEqual(
    structuredClone(snap.weakSubtopics),
    structuredClone(h.ctx.computeWeakSubtopics(5)),
    "computeDashboardSnapshot().weakSubtopics must match computeWeakSubtopics()"
  );
}

// 1b. Partial lazy shard loading gracefully omits unloaded chapter subtopics
{
  const h = createHarness({ loadedChapters: new Set([1]) });
  h.memory.records.q1 = { status: "wrong" };
  const snap = h.ctx.computeDashboardSnapshot(7, 5);
  assert.equal(snap.subtopicStats.has("1::氨基酸与肽"), true);
  assert.equal(snap.subtopicStats.has("2::酶动力学"), false);
  assert.equal(snap.weakSubtopics.length, 1);
}

// 2. computeExamSummary subtopicStats + mergeExamHistory backward compatibility
{
  const h = createHarness();
  const summary = h.ctx.computeExamSummary(
    SAMPLE_QUESTIONS.slice(0, 6),
    { q1: "A", q2: "A", q3: "C", q5: "X" }, // q1 correct, q2 wrong, q3 correct, q4 term(mastered), q5 wrong, q6 blank
    { q4: "mastered" },
    { date: 2000, elapsedSec: 120, scopeLabel: "测试卷" }
  );
  assert.ok(summary.subtopicStats, "computeExamSummary must include subtopicStats");
  assert.deepEqual(structuredClone(summary.subtopicStats["1::氨基酸与肽"]), {
    total: 2, correct: 1, wrong: 1, blank: 0, fuzzy: 0, pending: 0,
  });
  assert.deepEqual(structuredClone(summary.subtopicStats["1::空间结构"]), {
    total: 2, correct: 2, wrong: 0, blank: 0, fuzzy: 0, pending: 0,
  });
  assert.deepEqual(structuredClone(summary.subtopicStats["2::酶动力学"]), {
    total: 2, correct: 0, wrong: 1, blank: 1, fuzzy: 0, pending: 0,
  });

  // Verify sync-merge preserves subtopicStats and coexists with legacy entries
  const syncCtx = { window: {} };
  syncCtx.globalThis = syncCtx;
  vm.createContext(syncCtx);
  vm.runInContext(syncMergeSrc, syncCtx);
  const legacyExam = { date: 1000, scopeLabel: "旧试卷", total: 10, correct: 8, wrong: 2, score: 80, chapterStats: { "1": { total: 10, correct: 8, wrong: 2 } } };
  const merged = syncCtx.SyncMerge.mergeExamHistory([legacyExam], [summary]);
  assert.equal(merged.length, 2);
  assert.deepEqual(merged[0].subtopicStats, summary.subtopicStats);
  assert.equal(merged[1].subtopicStats, undefined);
}

// 3. Mock exam targeting: weakSubtopics preset & multi-chapter subtopic filtering
{
  const h = createHarness();
  h.memory.records.q1 = { status: "wrong" }; // ch1::氨基酸与肽
  h.memory.records.q5 = { status: "wrong" }; // ch2::酶动力学
  h.state.exam.sourceMode = "preset";
  h.state.exam.scope = "weakSubtopics";
  const weakPool = h.ctx.buildExamPool();
  assert.deepEqual(Array.from(weakPool.map(q => q.id)), ["q1", "q2", "q5", "q6"]);
  assert.equal(h.ctx.getExamSourceSummary(), "薄弱子主题专项");

  // Multi-chapter custom selection with grouped subtopics
  h.state.exam.sourceMode = "chapters";
  h.state.exam.chapters = new Set([1, 2]);
  h.state.exam.multiSubtopics = new Set(["1::氨基酸与肽", "2::抑制作用"]);
  const multiPool = h.ctx.buildExamPool();
  assert.deepEqual(Array.from(multiPool.map(q => q.id)), ["q1", "q2", "q7", "q8"]);
  assert.equal(h.ctx.getExamSourceSummary(), "自选 2 个章节（已选 2 个子主题）");
}

// 4. Cross-chapter queue subtopic filtering across review, wrong, bookmark, notes
{
  const fixedNow = 1766640000000;
  const h = createHarness({ fixedNow });
  h.memory.records.q1 = { status: "wrong", wrongCount: 1, nextReviewAt: fixedNow - 1000, bookmarked: true, note: "note 1" };
  h.memory.records.q3 = { status: "wrong", wrongCount: 1, nextReviewAt: fixedNow - 1000, bookmarked: true, note: "note 3" };
  h.memory.records.q5 = { status: "wrong", wrongCount: 1, nextReviewAt: fixedNow - 1000, bookmarked: true, note: "note 5" };
  h.memory.prefs.chapterSubtopics = { "1": { mode: "include", include: ["空间结构"], exclude: [] } };

  for (const mode of ["review", "wrong", "bookmark", "notes"]) {
    h.state.mode = mode;
    h.state.chapter = 0;
    h.state.queueSubtopicFilter = new Set(["氨基酸与肽", "酶动力学"]);
    const filtered = h.ctx.buildFilteredList();
    assert.deepEqual(
      Array.from(filtered.map(q => q.id)).sort(),
      ["q1", "q5"],
      `${mode} queue must filter by state.queueSubtopicFilter`
    );
    const { counts, totalBase } = h.ctx.computeQueueSubtopicCounts();
    assert.equal(totalBase, 3, `${mode} base queue must count all 3 items before subtopic filter`);
    assert.equal(counts.get("氨基酸与肽"), 1);
    const barHtml = h.ctx.buildQueueSubtopicFilterBarHtml(
      ["氨基酸与肽", "空间结构", "酶动力学"],
      h.state.queueSubtopicFilter,
      counts,
      totalBase,
      filtered.length
    );
    assert.ok(barHtml.includes('data-queue-subtopic="氨基酸与肽"'));
    assert.ok(barHtml.includes('data-queue-subtopic-clear="true"'));
  }

  // Ensure chapterSubtopics preference was untouched by queue filtering
  assert.deepEqual(
    structuredClone(h.memory.prefs.chapterSubtopics),
    { "1": { mode: "include", include: ["空间结构"], exclude: [] } },
    "Queue subtopic filtering must not overwrite memory.prefs.chapterSubtopics"
  );
}

// 5. drillChapterSubtopic sets single-subtopic include filter and enters practice mode
{
  const h = createHarness();
  h.state.queueSubtopicFilter.add("酶动力学");
  h.ctx.drillChapterSubtopic(2, "抑制作用");
  assert.equal(h.state.view, "quiz");
  assert.equal(h.state.mode, "practice");
  assert.equal(h.state.chapter, 2);
  assert.equal(h.state.queueSubtopicFilter.size, 0);
  assert.deepEqual(
    structuredClone(h.ctx.getChapterSubtopicFilter(2)),
    { mode: "include", include: ["抑制作用"], exclude: [] }
  );
  assert.equal(h.getCounts().rebuildCalls, 1);
}

console.log("OK: subtopic mastery analytics, weak-subtopic/multi-chapter exam targeting, post-exam subtopic scorecard & sync compatibility, and cross-chapter queue filtering verified.");
