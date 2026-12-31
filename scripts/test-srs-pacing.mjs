import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createSyncHandler } from "../functions/_lib/sync.js";
import { createMockD1 } from "./_lib/mock-d1.mjs";

const appSrc = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const DAY_MS = 86400000;

function extractFunctionSource(src, name) {
  const sig = `function ${name}(`;
  const start = src.indexOf(sig);
  assert(start >= 0, `Could not find ${sig} in app.js`);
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

function isoOffsetDays(baseMs, offsetDays) {
  const d = new Date(baseMs);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// ---------------------------------------------------------------------------
// 1. Verify all 5 course HTML files include the shared SRS markup hooks
// ---------------------------------------------------------------------------
const courseHtmlPaths = [
  "../biochem.html",
  "../histology/index.html",
  "../immunology/index.html",
  "../mayuan/index.html",
  "../anatomy/index.html",
];
for (const rel of courseHtmlPaths) {
  const html = readFileSync(new URL(rel, import.meta.url), "utf8");
  for (const id of [
    "srsPlanHeader",
    "examCountdownPill",
    "stageExamDateInput",
    "btnClearStageExamDate",
    "reviewQueueBar",
    "reviewSortSelect",
    "reviewCapSelect",
    "srsPresetSelect",
    "btnPostponeBacklog",
    "mcqConfidenceBar",
  ]) {
    assert(html.includes(`id="${id}"`), `${rel} missing #${id}`);
  }
}

// ---------------------------------------------------------------------------
// 2. Build isolated VM harness for SRS engine functions from app.js
// ---------------------------------------------------------------------------
const fixedNow = new Date(2026, 5, 1, 10, 0, 0, 0).getTime(); // 2026-06-01 10:00 local

const fnNames = [
  "normalizeExamDate",
  "normalizeSrsPrefs",
  "defaultMemory",
  "getRec",
  "ensureRec",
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
  "parseExamDateMs",
  "getDaysUntilExam",
  "formatExamCountdown",
  "scheduleNextReview",
  "formatRelativeReview",
  "computeAccuracy",
  "computeDashboardSnapshot",
  "getActiveQuestion",
  "buildFilteredList",
  "postponeReviewBacklog",
  "handleMcqConfidenceOverride",
];

const QUESTIONS = Array.from({ length: 60 }, (_, idx) => ({
  id: `q${idx + 1}`,
  chapter: (idx % 5) + 1,
  num: idx + 1,
  type: "mcq",
  subType: "A1",
  stem: `Question ${idx + 1}`,
  options: { A: "Opt A", B: "Opt B", C: "Opt C", D: "Opt D" },
  answer: "A",
}));
const QUESTION_MAP = new Map(QUESTIONS.map(q => [q.id, q]));

let cancelAutoNextCalls = 0;
let saveCalls = [];
let toastMessages = [];
let renderCalls = 0;
let rebuildCalls = 0;

class MockDate extends Date {
  constructor(...args) {
    if (args.length === 0) super(fixedNow);
    else super(...args);
  }
  static now() {
    return fixedNow;
  }
}

const ctx = {
  communityExcluded: new Set(),
  Date: MockDate,
  DAY_MS,
  DEFAULT_REC: Object.freeze({
    status: "unseen",
    attempts: 0,
    wrongCount: 0,
    correctStreak: 0,
    intervalDays: 0,
    nextReviewAt: 0,
    lastReviewedAt: 0,
    bookmarked: false,
    note: "",
    wrongResolved: false,
    outOfScope: false,
    poop: false,
  }),
  VALID_SRS_PRESETS: new Set(["standard", "cram", "examDate"]),
  VALID_REVIEW_SORTS: new Set(["default", "overdueFirst", "wrongCountDesc", "random"]),
  VALID_REVIEW_CAPS: new Set([0, 20, 30, 50]),
  QUESTIONS,
  QUESTION_MAP,
  CHAPTERS: [1, 2, 3, 4, 5].map(ch => ({ chapter: ch, title: `Ch ${ch}` })),
  CHAPTER_QUESTIONS: new Map([1, 2, 3, 4, 5].map(ch => [ch, QUESTIONS.filter(q => q.chapter === ch)])),
  CHAPTER_MAP: new Map([1, 2, 3, 4, 5].map(ch => [ch, { chapter: ch, title: `Ch ${ch}` }])),
  course: { filters: { mcq: "选择题" } },
  loader: null,
  cachedGlobalStats: null,
  cachedChapterStats: new Map(),
  memory: null,
  state: {
    mode: "review",
    chapter: 0,
    typeFilter: "all",
    statusFilter: "all",
    tagFilter: "",
    excludedFilter: "all",
    searchQuery: "",
    sharedSet: null,
    list: [],
    uncappedTotal: 0,
    randomOrderMap: new Map(),
    index: 0,
    b1PeekQuestion: null,
    exam: { active: false, submitted: false, questions: [] },
  },
  getSearchIndex: () => new Map(),
  touchRec: (rec) => { rec.updatedAt = fixedNow; },
  captureQuestionStatsFlags: () => ({}),
  computeSheetStatsDelta: () => ({ done: 0, good: 0, bad: 0 }),
  applyGlobalStatsDelta: () => {},
  applyChapterStatsDelta: () => {},
  cancelAutoNext: () => { cancelAutoNextCalls++; },
  saveMemory: (immediate, opts) => { saveCalls.push({ immediate, opts }); },
  renderQuizView: () => { renderCalls++; },
  renderRightSheet: () => {},
  rebuildListAndRender: () => { rebuildCalls++; },
  showToast: (msg) => { toastMessages.push(msg); },
};

vm.createContext(ctx);
const code = fnNames.map(n => extractFunctionSource(appSrc, n)).join("\n\n");
vm.runInContext(code, ctx, { filename: "app.js" });
ctx.memory = ctx.defaultMemory();

// ---------------------------------------------------------------------------
// 3. Test normalizeSrsPrefs & defaultMemory
// ---------------------------------------------------------------------------
assert.equal(ctx.memory.prefs.examDate, "");
assert.equal(ctx.memory.prefs.srsPreset, "standard");
assert.equal(ctx.memory.prefs.reviewSort, "overdueFirst");
assert.equal(ctx.memory.prefs.dailyReviewCap, 0);
assert.equal(ctx.memory.prefs.mcqGuessOverrideDelayMs, 2200);

const upgraded = ctx.normalizeSrsPrefs({
  examDate: "2026-06-11",
  srsPreset: "examDate",
  reviewSort: "overdue",
  dailyReviewCap: 30,
  mcqGuessOverrideDelayMs: 3000,
});
assert.deepEqual({ ...upgraded }, {
  examDate: "2026-06-11",
  srsPreset: "examDate",
  reviewSort: "overdueFirst",
  dailyReviewCap: 30,
  mcqGuessOverrideDelayMs: 3000,
});

const sanitized = ctx.normalizeSrsPrefs({
  examDate: "2026-02-30", // invalid calendar date
  srsPreset: "examDate",
  reviewSort: "invalid",
  dailyReviewCap: 999,
  mcqGuessOverrideDelayMs: 50,
});
assert.deepEqual({ ...sanitized }, {
  examDate: "",
  srsPreset: "standard",
  reviewSort: "overdueFirst",
  dailyReviewCap: 0,
  mcqGuessOverrideDelayMs: 2200,
});

// ---------------------------------------------------------------------------
// 4. Test scheduleNextReview with standard, cram, and examDate compression
// ---------------------------------------------------------------------------
// Standard (no examDate): 3 / 7 / 14 / 30
{
  ctx.memory.prefs.examDate = "";
  ctx.memory.prefs.srsPreset = "standard";
  const rec = { correctStreak: 0 };
  const got = [];
  for (let i = 0; i < 4; i++) {
    ctx.scheduleNextReview(rec, "correct");
    got.push(rec.intervalDays);
    assert.equal(rec.examCompressed, false);
  }
  assert.deepEqual(got, [3, 7, 14, 30]);
}

// Cram (no examDate): 1 / 3 / 5 / 10
{
  ctx.memory.prefs.examDate = "";
  ctx.memory.prefs.srsPreset = "cram";
  const rec = { correctStreak: 0 };
  const got = [];
  for (let i = 0; i < 4; i++) {
    ctx.scheduleNextReview(rec, "correct");
    got.push(rec.intervalDays);
  }
  assert.deepEqual(got, [1, 3, 5, 10]);
}

// Exam date 10 days ahead: no correct/mastered item scheduled past exam date
{
  const exam10 = isoOffsetDays(fixedNow, 10);
  const exam10Ms = ctx.parseExamDateMs(exam10);
  ctx.memory.prefs.examDate = exam10;
  ctx.memory.prefs.srsPreset = "examDate";
  const rec = { correctStreak: 0 };
  const got = [];
  for (let i = 0; i < 4; i++) {
    ctx.scheduleNextReview(rec, "correct");
    got.push(rec.intervalDays);
    assert(rec.intervalDays >= 1 && rec.intervalDays <= 9, `interval ${rec.intervalDays} out of [1, 9]`);
    assert(rec.nextReviewAt < exam10Ms + DAY_MS, "nextReviewAt must be before exam day end");
  }
  assert(got[3] === 9, `expected streak 4 compressed to 9 days, got ${got[3]}`);
  assert.equal(rec.examCompressed, true);
  assert.equal(ctx.formatRelativeReview(rec), "已按考期压缩间隔：9 天后复习（考前完成）");

  // Standard preset with examDate 10 days ahead also clamps before exam day
  ctx.memory.prefs.srsPreset = "standard";
  const recStd = { correctStreak: 2 };
  ctx.scheduleNextReview(recStd, "mastered");
  assert.equal(recStd.intervalDays, 9);
  assert.equal(recStd.examCompressed, true);

  // Tomorrow exam: 1-day minimum preserved for fuzzy & correct
  ctx.memory.prefs.examDate = isoOffsetDays(fixedNow, 1);
  ctx.memory.prefs.srsPreset = "examDate";
  const recTom = { correctStreak: 3 };
  ctx.scheduleNextReview(recTom, "correct");
  assert.equal(recTom.intervalDays, 1);
  const recFuzzy = { correctStreak: 3 };
  ctx.scheduleNextReview(recFuzzy, "fuzzy");
  assert.equal(recFuzzy.intervalDays, 1);
  assert.equal(recFuzzy.correctStreak, 0);
}

// ---------------------------------------------------------------------------
// 5. Test queue sorting & daily sprint cap in buildFilteredList
// ---------------------------------------------------------------------------
ctx.memory = ctx.defaultMemory();
ctx.memory.prefs.examDate = isoOffsetDays(fixedNow, 10);
for (let i = 0; i < 50; i++) {
  const qid = `q${i + 1}`;
  ctx.memory.records[qid] = {
    status: i % 2 === 0 ? "wrong" : "fuzzy",
    wrongCount: (i * 7) % 11,
    nextReviewAt: fixedNow - (50 - i) * 3600 * 1000, // q1 is oldest (most overdue)
    lastReviewedAt: fixedNow - 2 * DAY_MS,
    updatedAt: fixedNow - 2 * DAY_MS,
    wrongResolved: false,
  };
}

// overdueFirst + cap 30
ctx.state.mode = "review";
ctx.memory.prefs.reviewSort = "overdueFirst";
ctx.memory.prefs.dailyReviewCap = 30;
let list = ctx.buildFilteredList();
assert.equal(list.length, 30);
assert.equal(ctx.state.uncappedTotal, 50);
assert.equal(list[0].id, "q1");
assert.equal(list[29].id, "q30");

// wrongCountDesc + cap 20
ctx.memory.prefs.reviewSort = "wrongCountDesc";
ctx.memory.prefs.dailyReviewCap = 20;
list = ctx.buildFilteredList();
assert.equal(list.length, 20);
assert.equal(ctx.state.uncappedTotal, 50);
assert(
  (ctx.memory.records[list[0].id].wrongCount || 0) >= (ctx.memory.records[list[1].id].wrongCount || 0),
  "wrongCountDesc should sort highest wrongCount first"
);

// default (textbook order) + uncapped
ctx.memory.prefs.reviewSort = "default";
ctx.memory.prefs.dailyReviewCap = 0;
list = ctx.buildFilteredList();
assert.equal(list.length, 50);
assert.equal(list[0].id, "q1");
assert.equal(list[49].id, "q50");

// random order
ctx.memory.prefs.reviewSort = "random";
ctx.state.randomOrderMap = new Map();
list = ctx.buildFilteredList();
assert.equal(list.length, 50);

// ---------------------------------------------------------------------------
// 6. Test postponeReviewBacklog & 7-day forecast redistribution
// ---------------------------------------------------------------------------
ctx.memory.prefs.dailyReviewCap = 30;
ctx.memory.prefs.examDate = isoOffsetDays(fixedNow, 10);
const forecastBefore = ctx.computeDashboardSnapshot(7).forecast;
assert.equal(forecastBefore.days[0].count, 50);
assert.equal(forecastBefore.days[1].count, 0);

ctx.confirm = () => false;
const beforeCancel = JSON.stringify(ctx.memory.records);
assert.equal(ctx.postponeReviewBacklog(), 0);
assert.equal(JSON.stringify(ctx.memory.records), beforeCancel);
ctx.confirm = () => true;
const postponedCount = ctx.postponeReviewBacklog();
assert.equal(postponedCount, 20);
const forecastAfter = ctx.computeDashboardSnapshot(7).forecast;
assert.equal(forecastAfter.days[0].count, 30);
assert.equal(forecastAfter.days[1].count + forecastAfter.days[2].count + forecastAfter.days[3].count, 20);
assert.equal(forecastAfter.days[1].count, 7);
assert.equal(forecastAfter.days[2].count, 7);
assert.equal(forecastAfter.days[3].count, 6);

// Test bounded postponement when examDate is 3 days ahead (spread across max 2 days)
ctx.memory.records = {};
for (let i = 0; i < 40; i++) {
  ctx.memory.records[`q${i + 1}`] = {
    status: "fuzzy",
    wrongCount: 1,
    nextReviewAt: fixedNow - (40 - i) * 1000,
    lastReviewedAt: fixedNow - DAY_MS,
    updatedAt: fixedNow - DAY_MS,
  };
}
ctx.memory.prefs.dailyReviewCap = 20;
ctx.memory.prefs.examDate = isoOffsetDays(fixedNow, 3);
const postponedNearExam = ctx.postponeReviewBacklog();
assert.equal(postponedNearExam, 20);
const forecastNearExam = ctx.computeDashboardSnapshot(7).forecast;
assert.equal(forecastNearExam.days[0].count, 20);
assert.equal(forecastNearExam.days[1].count, 10);
assert.equal(forecastNearExam.days[2].count, 10);
assert.equal(forecastNearExam.days[3].count, 0);

// ---------------------------------------------------------------------------
// 7. Test handleMcqConfidenceOverride cancels autoNext and updates status
// ---------------------------------------------------------------------------
ctx.state.mode = "practice";
ctx.state.list = [QUESTIONS[0]];
ctx.state.index = 0;
ctx.memory.records.q1 = {
  status: "correct",
  attempts: 1,
  wrongCount: 0,
  correctStreak: 2,
  intervalDays: 7,
  nextReviewAt: fixedNow + 7 * DAY_MS,
  lastReviewedAt: fixedNow,
  updatedAt: fixedNow,
};
cancelAutoNextCalls = 0;
ctx.handleMcqConfidenceOverride("fuzzy");
assert.equal(cancelAutoNextCalls, 1);
assert.equal(ctx.memory.records.q1.status, "fuzzy");
assert.equal(ctx.memory.records.q1.correctStreak, 0);
assert.equal(ctx.memory.records.q1.intervalDays, 1);
assert.equal(ctx.memory.records.q1.nextReviewAt, fixedNow + DAY_MS);
assert.equal(ctx.memory.records.q1.wrongCount, 0);

// Clicking fuzzy again is a no-op
ctx.handleMcqConfidenceOverride("fuzzy");
assert.equal(ctx.memory.records.q1.wrongCount, 0);

// Switching override to wrong increments wrongCount and schedules immediate review
ctx.handleMcqConfidenceOverride("wrong");
assert.equal(ctx.memory.records.q1.status, "wrong");
assert.equal(ctx.memory.records.q1.wrongCount, 1);
assert.equal(ctx.memory.records.q1.nextReviewAt, fixedNow);
ctx.handleMcqConfidenceOverride("fuzzy");
assert.equal(ctx.memory.records.q1.wrongCount, 0);
ctx.handleMcqConfidenceOverride("wrong");
assert.equal(ctx.memory.records.q1.wrongCount, 1);
assert.equal(ctx.memory.records.q1.attempts, 1);

// ---------------------------------------------------------------------------
// 8. Test /api/sync round-trip preserves new SRS memory.prefs with zero schema changes
// ---------------------------------------------------------------------------
const { db } = createMockD1();
const handler = createSyncHandler({ course: "biochem", namespace: "sync" });
const env = { SYNC_DB: db, ALLOW_NEW_SYNC_KEYS: "1" };
const key = "srs-sync-test-passphrase";

const prefsPayload = {
  theme: "dark",
  examDate: "2026-06-15",
  srsPreset: "examDate",
  reviewSort: "wrongCountDesc",
  dailyReviewCap: 30,
  mcqGuessOverrideDelayMs: 2500,
};

const putRes = await handler({
  request: new Request("https://example.test/api/sync", {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "X-Sync-Key": key,
    },
    body: JSON.stringify({
      version: 1,
      updatedAt: fixedNow,
      prefsUpdatedAt: fixedNow,
      sessionUpdatedAt: 0,
      records: { q1: ctx.memory.records.q1 },
      prefs: prefsPayload,
      lastSession: {},
      examHistory: [],
    }),
  }),
  env,
});
assert.equal(putRes.status, 200);
const putJson = await putRes.json();
assert.equal(putJson.ok, true);

const getRes = await handler({
  request: new Request("https://example.test/api/sync", {
    method: "GET",
    headers: { "X-Sync-Key": key },
  }),
  env,
});
assert.equal(getRes.status, 200);
const getJson = await getRes.json();
assert.deepEqual(getJson.data.prefs, prefsPayload);

console.log("OK: SRS exam-date pacing, MCQ confidence override, queue sorting/capping, backlog postponement, 5-course HTML hooks, and /api/sync prefs round-trip verified");
