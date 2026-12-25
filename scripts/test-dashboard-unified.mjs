import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const appSrc = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const courseConfigSrc = readFileSync(new URL("../course-config.js", import.meta.url), "utf8");

function extractFunctionSource(src, name) {
  const sig = `function ${name}(`;
  const start = src.indexOf(sig);
  assert(start >= 0, `Could not find ${sig} in source`);
  const parenStart = src.indexOf("(", start);
  let parenDepth = 0;
  let parenEnd = -1;
  for (let i = parenStart; i < src.length; i++) {
    if (src[i] === "(") parenDepth++;
    else if (src[i] === ")") {
      parenDepth--;
      if (parenDepth === 0) {
        parenEnd = i;
        break;
      }
    }
  }
  assert(parenEnd >= 0, `Could not find parameter end for ${name}`);
  const braceStart = src.indexOf("{", parenEnd);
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

const courseCtx = { window: {} };
vm.createContext(courseCtx);
vm.runInContext(courseConfigSrc, courseCtx, { filename: "course-config.js" });
const BIOCHEM_COURSE = courseCtx.window.QuizCourses.biochem;

const DAY_MS = 86400000;
// Pick a fixed local-noon-ish timestamp so +2h is strictly later today (< todayEnd)
const baseDate = new Date(2026, 11, 25, 10, 0, 0, 0);
const FIXED_NOW = baseDate.getTime();
const HOUR_MS = 3600000;

const CHAPTERS = [
  { chapter: 1, part: 1, partTitle: "第一篇 生物分子", title: "第一章 蛋白质" },
  { chapter: 2, part: 1, partTitle: "第一篇 生物分子", title: "第二章 核酸" },
];
const QUESTIONS = [
  { id: "q1", chapter: 1, type: "mcq", subType: "A1", answer: "A" },
  { id: "q2", chapter: 1, type: "mcq", subType: "A1", answer: "B" },
  { id: "q3", chapter: 1, type: "term", subType: "term", answer: "ref3" },
  { id: "q4", chapter: 1, type: "short", subType: "short", answer: "ref4" },
  { id: "q5", chapter: 2, type: "mcq", subType: "A1", answer: "C" },
  { id: "q6", chapter: 2, type: "term", subType: "term", answer: "ref6" },
  { id: "q7", chapter: 2, type: "short", subType: "short", answer: "ref7" },
];

const CHAPTER_MAP = new Map(CHAPTERS.map(c => [c.chapter, c]));
const QUESTION_MAP = new Map(QUESTIONS.map(q => [q.id, q]));
const CHAPTER_QUESTIONS = new Map();
for (const q of QUESTIONS) {
  if (!CHAPTER_QUESTIONS.has(q.chapter)) CHAPTER_QUESTIONS.set(q.chapter, []);
  CHAPTER_QUESTIONS.get(q.chapter).push(q);
}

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
  "collectForecastDayItems",
  "computeTypeAccuracy",
  "computeWeakChapters",
  "computeDashboardSnapshot",
  "computeExamSummary",
  "hydrateExamHistoryItem",
  "openExamHistoryScorecard",
  "resumeExamSelfGrading",
];

const FakeDate = class extends Date {
  constructor(...args) {
    super(...(args.length ? args : [FIXED_NOW]));
  }
  static now() {
    return FIXED_NOW;
  }
};

const memory = {
  records: {
    // Chapter 1: 2 mastered (q1, q3), 1 wrong (q2), 1 fuzzy (q4) -> 2 / 4 = 50%
    q1: { status: "correct", nextReviewAt: FIXED_NOW - HOUR_MS }, // due now
    q2: { status: "wrong", nextReviewAt: FIXED_NOW }, // due now
    q3: { status: "mastered", nextReviewAt: FIXED_NOW + 2 * HOUR_MS }, // later today
    q4: { status: "fuzzy", nextReviewAt: FIXED_NOW + DAY_MS }, // tomorrow (offset 1)
    // Chapter 2: 1 mastered (q5), 1 fuzzy (q6) -> 1 / 2 = 50%; q7 unseen
    q5: { status: "correct", nextReviewAt: FIXED_NOW + DAY_MS + HOUR_MS }, // tomorrow (offset 1)
    q6: { status: "fuzzy", nextReviewAt: FIXED_NOW + 3 * DAY_MS }, // day 4 (offset 3)
  },
  prefs: { chapterTags: {} },
  lastSession: {},
  examHistory: [],
};

const state = {
  view: "home",
  mode: "practice",
  chapter: 0,
  list: [],
  index: 0,
  revealed: false,
  noteOpen: false,
  lastExamSummary: null,
  exam: {
    active: false,
    submitted: false,
    questions: [],
    answers: {},
    selfGrades: {},
    selfGradeBaseline: new Map(),
    elapsedSec: 0,
  },
};

let renderCalls = 0;
let toasts = [];
const ctx = {
  Date: FakeDate,
  DAY_MS,
  CHAPTERS,
  CHAPTER_MAP,
  CHAPTER_QUESTIONS,
  QUESTION_MAP,
  QUESTIONS,
  course: BIOCHEM_COURSE,
  loader: null,
  memory,
  state,
  cancelAutoNext() {},
  stopExamTimer() {},
  closeMobileDrawers() {},
  render() { renderCalls++; },
  showToast(msg) { toasts.push(msg); },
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
`;

vm.createContext(ctx);
vm.runInContext(
  `${preamble}\n${fnNames.map(n => extractFunctionSource(appSrc, n)).join("\n\n")}`,
  ctx,
  { filename: "app-unified-subset.js" }
);

// 1. Accuracy parity across global, chapter progress, weak chapters, and type accuracy (including fuzzy)
const snap = ctx.computeDashboardSnapshot(7, 5);
const globalAcc = ctx.computeAccuracy(snap.global);
assert.equal(globalAcc.good, 3);
assert.equal(globalAcc.bad, 1);
assert.equal(globalAcc.fuzzy, 2);
assert.equal(globalAcc.attempted, 6);
assert.equal(globalAcc.pct, 50, "Global accuracy must include fuzzy in denominator (3/6 = 50%)");

const ch1Stats = snap.chapters.get(1);
const ch1Acc = ctx.computeAccuracy(ch1Stats);
const ch1Weak = snap.weakChapters.find(c => c.chapter === 1);
assert.equal(ch1Acc.pct, 50, "Chapter 1 progress accuracy must include fuzzy (2/4 = 50%)");
assert.equal(ch1Weak.acc, ch1Acc.pct, "Weak chapter accuracy must match chapter progress accuracy");

const ch2Stats = snap.chapters.get(2);
const ch2Acc = ctx.computeAccuracy(ch2Stats);
const ch2Weak = snap.weakChapters.find(c => c.chapter === 2);
assert.equal(ch2Acc.pct, 50, "Chapter 2 progress accuracy must include fuzzy (1/2 = 50%)");
assert.equal(ch2Weak.acc, ch2Acc.pct, "Chapter 2 weak accuracy must match chapter progress accuracy");

const shortType = snap.typeAccuracy.find(t => t.key === "short");
assert.equal(shortType.acc, 0, "Short-answer type with 1 fuzzy and 0 mastered must be 0%");

// 2. Forecast Today == global.due and laterToday separation + future day preview
assert.equal(snap.global.due, 2, "Only q1 and q2 are due now");
assert.equal(snap.forecast.days[0].count, 2, "Forecast Today bar must match global.due");
assert.equal(snap.forecast.laterToday, 1, "q3 due in +2h must be counted under laterToday");
assert.equal(snap.forecast.days[1].count, 2, "q4 and q5 are due tomorrow");
assert.equal(snap.forecast.days[3].count, 1, "q6 is due on day 4");
assert.equal(snap.forecast.total, 5, "Forecast total is sum of 7 day buckets (2+2+0+1)");

const tomorrowItems = ctx.collectForecastDayItems(1);
assert.deepEqual([...tomorrowItems.ids], ["q4", "q5"], "Tomorrow preview must collect exact scheduled IDs");
assert.equal(tomorrowItems.chapters.length, 2, "Tomorrow preview must summarize chapters");

// 3. Exam summary persistence, resume self-grading, and legacy scorecard compatibility
const examQuestions = [QUESTIONS[0], QUESTIONS[1], QUESTIONS[2], QUESTIONS[3]];
const examAnswers = { q1: "A", q2: "C" }; // q1 correct, q2 wrong
const examSelfGrades = { q3: "fuzzy" }; // q3 fuzzy, q4 pending
const summary = ctx.computeExamSummary(examQuestions, examAnswers, examSelfGrades, { date: FIXED_NOW, elapsedSec: 125 });
assert.equal(summary.correct, 1);
assert.equal(summary.wrong, 1);
assert.equal(summary.fuzzy, 1);
assert.equal(summary.blank, 0);
assert.equal(summary.pendingSelfGrade, 1);
assert.deepEqual([...summary.questionIds], ["q1", "q2", "q3", "q4"]);
assert.deepEqual({ ...summary.answers }, { q1: "A", q2: "C" });
assert.deepEqual({ ...summary.selfGrades }, { q3: "fuzzy" });

// Resume pending subjective self-grading -> must jump to q4 (index 3, first ungraded subjective)
renderCalls = 0;
ctx.resumeExamSelfGrading(summary);
assert.equal(renderCalls, 1);
assert.equal(state.view, "quiz");
assert.equal(state.mode, "exam");
assert.equal(state.exam.submitted, true);
assert.equal(state.index, 3, "resumeExamSelfGrading must open first ungraded subjective question (q4)");
assert.equal(state.list[state.index].id, "q4");

// Open completed scorecard -> must restore examResult view
renderCalls = 0;
ctx.openExamHistoryScorecard(summary);
assert.equal(renderCalls, 1);
assert.equal(state.view, "examResult");
assert.equal(state.exam.questions.length, 4);

// Legacy exam entry without questionIds -> scorecard opens cleanly, resume shows toast gracefully
const legacyEntry = {
  date: FIXED_NOW - DAY_MS,
  total: 2,
  correct: 1,
  wrong: 1,
  fuzzy: 0,
  blank: 0,
  pendingSelfGrade: 1,
  score: 50,
  elapsedSec: 60,
  missedIds: ["q2"],
  chapterStats: { "1": { total: 2, correct: 1, wrong: 1, blank: 0, fuzzy: 0, pending: 0 } },
};
renderCalls = 0;
ctx.openExamHistoryScorecard(legacyEntry);
assert.equal(renderCalls, 1);
assert.equal(state.view, "examResult");
assert.equal(state.exam.questions.length, 0, "Legacy entry without questionIds should open scorecard with empty paper questions");

toasts = [];
ctx.resumeExamSelfGrading(legacyEntry);
assert.equal(toasts.length, 1, "Legacy entry without questionIds should fail gracefully with toast");

console.log("OK: unified computeAccuracy parity, forecast Today/laterToday reconciliation, future day preview, exam persistence, resume self-grading, and legacy entry compatibility verified");
