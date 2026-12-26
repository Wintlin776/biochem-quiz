import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const appSrc = readFileSync(new URL("../app.js", import.meta.url), "utf8");

function extractFunctionSource(src, name) {
  const sig = `function ${name}(`;
  const start = src.indexOf(sig);
  assert(start >= 0, `Could not find ${sig} in app.js`);
  let pDepth = 0;
  let parenEnd = -1;
  for (let i = start + sig.length - 1; i < src.length; i++) {
    if (src[i] === "(") pDepth++;
    else if (src[i] === ")") {
      pDepth--;
      if (pDepth === 0) {
        parenEnd = i;
        break;
      }
    }
  }
  assert(parenEnd >= 0, `Unclosed params for ${name}`);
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

const fnNames = [
  "formatExamDate",
  "computeExamSummary",
  "classifyExamItem",
  "computeExamReviewCounts",
  "filterExamReviewQuestions",
  "renderExamScoreTrendSvg",
];

const combined = fnNames.map(n => extractFunctionSource(appSrc, n)).join("\n\n");
const ctx = {
  state: {
    exam: { questions: [], answers: {}, selfGrades: {} },
    examReviewFilter: "all",
  },
  escapeHtml: s => String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;"),
  Date,
  Math,
  Number,
  String,
  Array,
  Object,
  Set,
};
vm.createContext(ctx);
vm.runInContext(combined, ctx, { filename: "app-exam-review-subset.js" });

// 1. classifyExamItem, computeExamReviewCounts, filterExamReviewQuestions
{
  const questions = [
    { id: "q1", chapter: 1, type: "mcq", subType: "A1", answer: "A" },
    { id: "q2", chapter: 1, type: "mcq", subType: "A1", answer: "B" },
    { id: "q3", chapter: 2, type: "mcq", subType: "A2", answer: "C" },
    { id: "q4", chapter: 2, type: "term", subType: "term" },
    { id: "q5", chapter: 3, type: "short", subType: "short" },
    { id: "q6", chapter: 3, type: "short", subType: "short" },
    { id: "q7", chapter: 3, type: "short", subType: "short" },
  ];
  const answers = { q1: "A", q2: "D" }; // q1 correct, q2 wrong, q3 blank
  const selfGrades = { q4: "mastered", q5: "unmastered", q6: "fuzzy" }; // q7 pending

  assert.equal(ctx.classifyExamItem(questions[0], answers, selfGrades), "correct");
  assert.equal(ctx.classifyExamItem(questions[1], answers, selfGrades), "wrong");
  assert.equal(ctx.classifyExamItem(questions[2], answers, selfGrades), "blank");
  assert.equal(ctx.classifyExamItem(questions[3], answers, selfGrades), "correct");
  assert.equal(ctx.classifyExamItem(questions[4], answers, selfGrades), "wrong");
  assert.equal(ctx.classifyExamItem(questions[5], answers, selfGrades), "fuzzy");
  assert.equal(ctx.classifyExamItem(questions[6], answers, selfGrades), "pending");

  const counts = { ...ctx.computeExamReviewCounts(questions, answers, selfGrades) };
  assert.deepEqual(counts, {
    all: 7,
    correct: 2,
    wrong: 2,
    blank: 1,
    fuzzy: 1,
    pending: 1,
  });

  const beforeLen = questions.length;
  const wrongList = [...ctx.filterExamReviewQuestions(questions, "wrong", answers, selfGrades)];
  const blankList = [...ctx.filterExamReviewQuestions(questions, "blank", answers, selfGrades)];
  const fuzzyList = [...ctx.filterExamReviewQuestions(questions, "fuzzy", answers, selfGrades)];
  const pendingList = [...ctx.filterExamReviewQuestions(questions, "pending", answers, selfGrades)];
  const allList = [...ctx.filterExamReviewQuestions(questions, "all", answers, selfGrades)];

  assert.equal(questions.length, beforeLen, "filterExamReviewQuestions must not mutate paper array");
  assert.deepEqual(wrongList.map(q => q.id), ["q2", "q5"]);
  assert.deepEqual(blankList.map(q => q.id), ["q3"]);
  assert.deepEqual(fuzzyList.map(q => q.id), ["q6"]);
  assert.deepEqual(pendingList.map(q => q.id), ["q7"]);
  assert.deepEqual(allList.map(q => q.id), questions.map(q => q.id));

  // Grading last pending item empties the pending list and updates counts
  selfGrades.q7 = "mastered";
  const nextCounts = { ...ctx.computeExamReviewCounts(questions, answers, selfGrades) };
  assert.equal(nextCounts.pending, 0);
  assert.equal(nextCounts.correct, 3);
  assert.equal(ctx.filterExamReviewQuestions(questions, "pending", answers, selfGrades).length, 0);
}

// 2. computeExamSummary persists compact scopeLabel and types without question snapshots
{
  const questions = [
    { id: "q1", chapter: 1, type: "mcq", subType: "A1", answer: "A" },
    { id: "q2", chapter: 2, type: "short", subType: "short" },
  ];
  const summary = ctx.computeExamSummary(
    questions,
    { q1: "A" },
    {},
    {
      date: 1766640000000,
      elapsedSec: 420,
      scopeLabel: "薄弱章节专项",
      types: ["A1", "short"],
    }
  );
  assert.equal(summary.scopeLabel, "薄弱章节专项");
  assert.deepEqual([...summary.types], ["A1", "short"]);
  assert.equal(summary.pendingSelfGrade, 1);
  assert.equal(summary.score, 100);
  assert.equal(summary.questions, undefined, "examHistory entry must not store question snapshots");
  assert.deepEqual([...summary.questionIds], ["q1", "q2"], "examHistory entry persists compact questionIds");
  assert.deepEqual({ ...summary.answers }, { q1: "A" }, "examHistory entry persists compact submitted answers");

  const payloadBytes = Buffer.byteLength(JSON.stringify(summary), "utf8");
  assert(payloadBytes < 512, `Expected compact examHistory entry (<512 B), got ${payloadBytes} B`);

  // Fallback scopeLabel when omitted (e.g. legacy call)
  const fallback = ctx.computeExamSummary(questions, { q1: "B" }, {}, { date: 1766640001000 });
  assert.equal(fallback.scopeLabel, "模拟试卷");
  assert.deepEqual([...fallback.types], []);
}

// 3. renderExamScoreTrendSvg renders only for >=2 scored attempts, chronologically, with 60/80 lines & tooltips
{
  assert.equal(ctx.renderExamScoreTrendSvg([]), "");
  assert.equal(ctx.renderExamScoreTrendSvg([{ date: 1766640000000, score: 80 }]), "");
  assert.equal(
    ctx.renderExamScoreTrendSvg([
      { date: 1766640000000, score: null },
      { date: 1766553600000, score: 75 },
    ]),
    "",
    "Unscored (null) attempts should not count toward the >=2 threshold"
  );

  // Newest-first history (as stored in memory.examHistory), including legacy item without scopeLabel
  const history = [
    { date: Date.UTC(2025, 11, 25, 10, 0), score: 86, scopeLabel: "全书范围" },
    { date: Date.UTC(2025, 11, 22, 10, 0), score: null, scopeLabel: "主观题专项" },
    { date: Date.UTC(2025, 11, 20, 10, 0), score: 72, scopeLabel: "薄弱章节专项" },
    { date: Date.UTC(2025, 11, 15, 10, 0), score: 64 }, // legacy record without scopeLabel
  ];
  const svgHtml = ctx.renderExamScoreTrendSvg(history);
  assert(svgHtml.includes("<svg"), "Expected inline SVG chart");
  assert(svgHtml.includes(">80</text>"), "Expected 80 reference line label");
  assert(svgHtml.includes(">60</text>"), "Expected 60 reference line label");
  assert(svgHtml.includes("模拟试卷"), "Expected fallback scope label for legacy record");
  assert(svgHtml.includes("86分"), "Expected latest score in readout/tooltip");

  // Chronological order: 64 (oldest) should appear before 72, which should appear before 86 (newest)
  const idx64 = svgHtml.indexOf("64分");
  const idx72 = svgHtml.indexOf("72分");
  const idx86 = svgHtml.lastIndexOf("86分");
  assert(idx64 > 0 && idx72 > idx64 && idx86 > idx72, "Points must be rendered in chronological order");

  // Escaping XSS in scopeLabel
  const xssHtml = ctx.renderExamScoreTrendSvg([
    { date: Date.UTC(2025, 11, 25, 10, 0), score: 90, scopeLabel: '<img src=x onerror=alert(1)>' },
    { date: Date.UTC(2025, 11, 20, 10, 0), score: 70, scopeLabel: "全书范围" },
  ]);
  assert(!xssHtml.includes("<img"), "scopeLabel must be HTML-escaped in SVG tooltips");
}

console.log("OK: exam review filters, compact scope/types persistence, and score trend SVG verified");
