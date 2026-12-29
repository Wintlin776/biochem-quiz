#!/usr/bin/env node
/**
 * Automated tests for per-chapter subtopic tags & include/exclude filtering:
 * 1. Data integrity across all 5 courses (questions.js, manifest.json, shards/ch*.json)
 * 2. Course HTML entry hooks (#subtopicFilterBar, #qSubtopicBadge)
 * 3. Filtering, mode switching, state persistence, backward compatibility, and UI HTML generation
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

const COURSES = [
  { id: "biochem", html: "biochem.html", dataDir: "data" },
  { id: "histology", html: "histology/index.html", dataDir: "histology/data" },
  { id: "immunology", html: "immunology/index.html", dataDir: "immunology/data" },
  { id: "mayuan", html: "mayuan/index.html", dataDir: "mayuan/data" },
  { id: "anatomy", html: "anatomy/index.html", dataDir: "anatomy/data" },
];

function loadBundle(filePath) {
  const text = fs.readFileSync(filePath, "utf8");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}") + 1;
  return JSON.parse(text.slice(start, end));
}

function extractFn(source, name) {
  const sig = `function ${name}(`;
  const start = source.indexOf(sig);
  assert.ok(start >= 0, `Could not find ${sig} in app.js`);
  let parenDepth = 0;
  let braceStart = -1;
  for (let i = start + sig.length - 1; i < source.length; i++) {
    const ch = source[i];
    if (ch === "(") parenDepth++;
    else if (ch === ")") parenDepth--;
    else if (ch === "{" && parenDepth === 0) {
      braceStart = i;
      break;
    }
  }
  assert.ok(braceStart >= 0, `Could not find body brace for ${name}`);
  let depth = 0;
  let inStr = null;
  let escaped = false;
  for (let i = braceStart; i < source.length; i++) {
    const ch = source[i];
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      inStr = ch;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`Unterminated function ${name}`);
}

// 1. Verify data integrity across all 5 courses
let totalQuestionsChecked = 0;
let totalChaptersChecked = 0;
let totalDistinctSubtopics = 0;

for (const c of COURSES) {
  const bundlePath = path.join(ROOT, c.dataDir, "questions.js");
  const manifestPath = path.join(ROOT, c.dataDir, "manifest.json");
  const shardsDir = path.join(ROOT, c.dataDir, "shards");

  const bundle = loadBundle(bundlePath);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

  assert.equal(bundle.chapters.length, manifest.chapters.length, `${c.id}: chapter count mismatch between bundle and manifest`);

  const bundleByCh = new Map();
  for (const q of bundle.questions) {
    assert.equal(typeof q.subtopic, "string", `${c.id} ${q.id}: missing string subtopic`);
    assert.ok(q.subtopic.trim().length >= 2, `${c.id} ${q.id}: subtopic too short: "${q.subtopic}"`);
    assert.ok(/[\u4e00-\u9fff]/.test(q.subtopic), `${c.id} ${q.id}: subtopic must use Chinese terminology: "${q.subtopic}"`);
    const chNum = Number(q.chapter);
    if (!bundleByCh.has(chNum)) bundleByCh.set(chNum, []);
    bundleByCh.get(chNum).push(q);
    totalQuestionsChecked++;
  }

  for (let i = 0; i < bundle.chapters.length; i++) {
    const bCh = bundle.chapters[i];
    const mCh = manifest.chapters[i];
    const chNum = Number(bCh.chapter);
    const qs = bundleByCh.get(chNum) || [];

    assert.ok(Array.isArray(bCh.subtopics), `${c.id} ch${chNum}: bundle chapter missing subtopics array`);
    if (qs.length > 0) {
      assert.ok(bCh.subtopics.length > 0, `${c.id} ch${chNum}: bundle chapter missing subtopics`);
    }
    assert.deepEqual(bCh.subtopics, mCh.subtopics, `${c.id} ch${chNum}: manifest subtopics mismatch bundle`);
    assert.equal(new Set(bCh.subtopics).size, bCh.subtopics.length, `${c.id} ch${chNum}: duplicate subtopics in chapter`);

    if (qs.length >= 15) {
      assert.ok(bCh.subtopics.length >= 2, `${c.id} ch${chNum}: expected >= 2 subtopics for ${qs.length} questions`);
    }

    const actualSet = new Set(qs.map(q => q.subtopic));
    assert.deepEqual(
      [...actualSet].sort(),
      [...new Set(bCh.subtopics)].sort(),
      `${c.id} ch${chNum}: chapter subtopics list does not match questions`
    );

    const shardPath = path.join(shardsDir, `ch${String(chNum).padStart(2, "0")}.json`);
    const shardQs = JSON.parse(fs.readFileSync(shardPath, "utf8"));
    assert.equal(shardQs.length, qs.length, `${c.id} ch${chNum}: shard length mismatch`);
    for (let j = 0; j < qs.length; j++) {
      assert.equal(shardQs[j].subtopic, qs[j].subtopic, `${c.id} ch${chNum} q#${j}: shard subtopic mismatch`);
    }

    totalChaptersChecked++;
    totalDistinctSubtopics += bCh.subtopics.length;
  }

  // 2. Verify HTML hooks
  const html = fs.readFileSync(path.join(ROOT, c.html), "utf8");
  assert.ok(html.includes('id="subtopicFilterBar"'), `${c.html}: missing #subtopicFilterBar`);
  assert.ok(html.includes('id="qSubtopicBadge"'), `${c.html}: missing #qSubtopicBadge`);
}

// 3. Unit test extracted subtopic filtering & state logic from app.js
const appSource = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
const utilsSource = fs.readFileSync(path.join(ROOT, "utils.js"), "utf8");

const fnNames = [
  "normalizeChapterSubtopicsMap",
  "getChapterSubtopics",
  "getChapterSubtopicFilter",
  "hasActiveSubtopicFilter",
  "matchesSubtopicFilter",
  "saveChapterSubtopicEntry",
  "setChapterSubtopicMode",
  "toggleChapterSubtopic",
  "clearChapterSubtopicFilter",
  "buildSubtopicFilterBarHtml",
];

const extracted = fnNames.map(n => extractFn(appSource, n)).join("\n\n");

let saveCalls = 0;
let rebuildCalls = 0;
let renderBarCalls = 0;

const sandbox = {
  window: {},
  CHAPTER_MAP: new Map([
    [1, { chapter: 1, title: "第一章", subtopics: ["氨基酸与肽", "蛋白质分子结构", "理化性质与分离纯化"] }],
    [2, { chapter: 2, title: "第二章", subtopics: ["酶的组成与活性中心", "酶促反应动力学"] }],
  ]),
  CHAPTER_QUESTIONS: new Map([
    [1, [
      { id: "q1", chapter: 1, subtopic: "氨基酸与肽" },
      { id: "q2", chapter: 1, subtopic: "氨基酸与肽" },
      { id: "q3", chapter: 1, subtopic: "蛋白质分子结构" },
      { id: "q4", chapter: 1, subtopic: "理化性质与分离纯化" },
    ]],
    [2, [
      { id: "q5", chapter: 2, subtopic: "酶的组成与活性中心" },
      { id: "q6", chapter: 2, subtopic: "酶促反应动力学" },
    ]],
  ]),
  memory: { prefs: {}, prefsUpdatedAt: 0 },
  state: { view: "quiz", chapter: 1 },
  saveMemory: () => { saveCalls++; },
  rebuildListAndRender: () => { rebuildCalls++; },
  renderSubtopicFilterBar: () => { renderBarCalls++; },
  renderExamSetup: () => {},
};
sandbox.globalThis = sandbox;
const ctx = vm.createContext(sandbox);
vm.runInContext(utilsSource, ctx);
vm.runInContext("const escapeHtml = window.QuizUtils.escapeHtml;\n" + extracted, ctx);

// 3a. Backward compatibility: legacy memory without chapterSubtopics
assert.deepEqual(
  structuredClone(ctx.normalizeChapterSubtopicsMap(undefined)),
  {}
);
assert.deepEqual(
  structuredClone(ctx.normalizeChapterSubtopicsMap({ bad: { include: ["x"] }, "1": { mode: "exclude", include: ["A", "A"], exclude: ["A", "B", ""] } })),
  { "1": { mode: "exclude", include: ["A"], exclude: ["B"] } }
);
assert.deepEqual(
  structuredClone(ctx.getChapterSubtopicFilter(1)),
  { mode: "include", include: [], exclude: [] }
);

// 3b. Include mode filtering
ctx.toggleChapterSubtopic(1, "氨基酸与肽");
assert.equal(saveCalls, 1);
assert.equal(rebuildCalls, 1);
let f1 = structuredClone(ctx.getChapterSubtopicFilter(1));
assert.deepEqual(f1, { mode: "include", include: ["氨基酸与肽"], exclude: [] });
const ch1Qs = sandbox.CHAPTER_QUESTIONS.get(1);
assert.deepEqual(
  ch1Qs.filter(q => ctx.matchesSubtopicFilter(q, f1)).map(q => q.id),
  ["q1", "q2"]
);

// 3c. Switching to exclude mode and excluding another subtopic
ctx.setChapterSubtopicMode(1, "exclude");
assert.equal(renderBarCalls, 1);
// Clicking an already-included chip in exclude mode moves it cleanly to exclude
ctx.toggleChapterSubtopic(1, "氨基酸与肽");
f1 = structuredClone(ctx.getChapterSubtopicFilter(1));
assert.deepEqual(f1, { mode: "exclude", include: [], exclude: ["氨基酸与肽"] });
assert.deepEqual(
  ch1Qs.filter(q => ctx.matchesSubtopicFilter(q, f1)).map(q => q.id),
  ["q3", "q4"]
);

// 3d. Excluding all subtopics yields 0 matching questions + warning class in HTML
ctx.toggleChapterSubtopic(1, "蛋白质分子结构");
ctx.toggleChapterSubtopic(1, "理化性质与分离纯化");
f1 = structuredClone(ctx.getChapterSubtopicFilter(1));
const zeroMatched = ch1Qs.filter(q => ctx.matchesSubtopicFilter(q, f1));
assert.equal(zeroMatched.length, 0);

const counts = new Map([["氨基酸与肽", 2], ["蛋白质分子结构", 1], ["理化性质与分离纯化", 1]]);
const htmlZero = ctx.buildSubtopicFilterBarHtml(1, ctx.getChapterSubtopics(1), f1, counts, 4, 0);
assert.ok(htmlZero.includes("subtopic-summary is-zero"), "Zero matches must render .is-zero status class");
assert.ok(htmlZero.includes('data-subtopic-clear="true"'), "Active filter must render clear button");
assert.ok(htmlZero.includes('data-subtopic-state="exclude"'), "Excluded chips must expose exclude state");
assert.ok(htmlZero.includes('aria-pressed="true"'), "Excluded chips must have aria-pressed=true");

// 3e. Per-chapter isolation: chapter 2 remains unaffected
assert.deepEqual(
  structuredClone(ctx.getChapterSubtopicFilter(2)),
  { mode: "include", include: [], exclude: [] }
);

// 3f. Clear resets active filter while keeping mode clean
ctx.clearChapterSubtopicFilter(1);
f1 = structuredClone(ctx.getChapterSubtopicFilter(1));
assert.equal(ctx.hasActiveSubtopicFilter(f1), false);
assert.deepEqual(
  ch1Qs.filter(q => ctx.matchesSubtopicFilter(q, f1)).map(q => q.id),
  ["q1", "q2", "q3", "q4"]
);

console.log(
  `OK: verified ${totalQuestionsChecked} questions across ${totalChaptersChecked} chapters (${totalDistinctSubtopics} subtopics), all 5 course HTML hooks, include/exclude filtering, 0-match edge case, per-chapter isolation, and backward-compatible persistence.`
);
