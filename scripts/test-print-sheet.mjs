#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

const require = createRequire(import.meta.url);
const PrintSheet = require(path.join(ROOT, "print-sheet.js"));

// 1. Sanitization: preserves sub/sup, tables, fractions, and inequalities while stripping XSS
{
  const input = '酶活力 <10U 且 pH<pI，含 H<sub>2</sub>O、Ca<sup>2+</sup>、<span class="math"><i>v</i> = <span class="frac"><span class="num"><i>V</i><sub>max</sub>[S]</span><span class="den"><i>K</i><sub>m</sub> + [S]</span></span></span><script>alert(1)</script><img src=x onerror=alert(2)>';
  const out = PrintSheet.sanitizePrintHtml(input);
  assert.ok(out.includes("&lt;10U"), "Preserves escaped <10U inequality");
  assert.ok(out.includes("pH&lt;pI"), "Preserves escaped pH<pI inequality");
  assert.ok(out.includes("H<sub>2</sub>O"), "Preserves <sub>");
  assert.ok(out.includes("Ca<sup>2+</sup>"), "Preserves <sup>");
  assert.ok(out.includes('<span class="frac">'), "Preserves .frac span");
  assert.ok(out.includes('<span class="num">') && out.includes('<span class="den">'), "Preserves .num and .den spans");
  assert.ok(!out.includes("<script") && !out.includes("alert(1)"), "Strips script tags");
  assert.ok(!out.includes("onerror"), "Strips unsafe img attributes");
}

// 2. B1 atomic grouping, answer grid, figures, tables, and page-broken Answer Key in buildExamPaperHtml
{
  const sharedOpts = { A: "己糖激酶", B: "PFK-1", C: "丙酮酸激酶", D: "异柠檬酸脱氢酶" };
  const questions = [
    {
      id: "bio-b1-1",
      chapter: 4,
      num: 10,
      type: "mcq",
      subType: "B1",
      groupId: "g-ch4-1",
      groupPrompt: "10～11题共用备选答案",
      stem: "糖酵解途径中最关键的限速酶是",
      stemEn: "The key rate-limiting enzyme of glycolysis is",
      options: sharedOpts,
      optionsEn: { A: "Hexokinase", B: "PFK-1", C: "Pyruvate kinase", D: "IDH" },
      answer: "B",
      explanation: "PFK-1 受柠檬酸和 ATP 抑制。",
    },
    {
      id: "bio-b1-2",
      chapter: 4,
      num: 11,
      type: "mcq",
      subType: "B1",
      groupId: "g-ch4-1",
      groupPrompt: "10～11题共用备选答案",
      stem: "催化磷酸烯醇式丙酮酸生成丙酮酸的酶是",
      stemEn: "The enzyme converting PEP to pyruvate is",
      options: sharedOpts,
      optionsEn: { A: "Hexokinase", B: "PFK-1", C: "Pyruvate kinase", D: "IDH" },
      answer: "C",
      explanation: "丙酮酸激酶催化底物水平磷酸化。",
    },
    {
      id: "bio-fig-1",
      chapter: 15,
      num: 1,
      type: "mcq",
      subType: "A1",
      stem: "如图所示细胞类型，含 H<sub>2</sub>O 与表格：<table><thead><tr><th>项目</th><th>数值</th></tr></thead><tbody><tr><td>ΔG°'</td><td>-3.8</td></tr></tbody></table>",
      options: { A: "甲", B: "乙" },
      images: ["assets/fig15_1.png"],
      answer: "A",
      explanation: "参见图15-1。",
    },
    {
      id: "bio-term-1",
      chapter: 1,
      num: 5,
      type: "term",
      subType: "名词解释",
      stem: "米氏常数 K<sub>m</sub>",
      answer: '当反应速度为最大速度一半时的底物浓度：<span class="math"><i>v</i> = <span class="frac"><span class="num"><i>V</i><sub>max</sub>[S]</span><span class="den"><i>K</i><sub>m</sub> + [S]</span></span></span>',
      explanation: "反映酶与底物亲和力。",
    },
  ];

  const html = PrintSheet.buildExamPaperHtml(questions, {
    courseTitle: "生化与分子生物学",
    scopeLabel: "测试组卷",
    includeAnswerGrid: true,
    includeAnswerKey: true,
    includeBilingual: true,
    twoColumn: true,
    imageCaptions: { fig15_1: "图15-1 细胞类型（点击放大）" },
    stamp: "2026-12-28",
  });

  assert.ok(html.includes('class="ps-b1-group"'), "Groups B1 shared-option items into .ps-b1-group");
  assert.ok(html.includes("第 1–2 题共用备选答案"), "Numbers B1 shared-option header sequentially");
  // Shared options rendered once for the B1 group
  assert.equal((html.match(/己糖激酶/g) || []).length, 1, "B1 shared options should appear once per group");
  assert.ok(html.includes('class="ps-answer-grid"'), "Includes answer sheet grid");
  assert.ok(html.includes('class="ps-answer-key ps-page-break"'), "Includes page-broken answer key");
  assert.ok(html.includes("ps-two-col"), "Supports two-column layout");
  assert.ok(html.includes("Hexokinase"), "Includes bilingual option text when enabled");
  assert.ok(html.includes('src="assets/fig15_1.png"'), "Preserves embedded figure image");
  assert.ok(html.includes("图15-1 细胞类型") && !html.includes("点击放大"), "Cleans interactive hint from figure caption");
  assert.ok(html.includes('<table class="ps-table">'), "Preserves HTML table");
  assert.ok(html.includes('<span class="frac">'), "Preserves .frac fraction");
  assert.ok(html.includes("ps-answer-lines"), "Renders writing lines for subjective questions");

  // Compact Study Handout mode
  const recs = { "bio-b1-1": { note: "重点记忆：PFK-1 是核心限速酶（H<sub>2</sub>O 不参与）" } };
  const handout = PrintSheet.buildStudyHandoutHtml(questions, id => recs[id], {
    courseTitle: "生化与分子生物学",
    scopeLabel: "错题本",
    includeInlineAnswers: true,
    includeExplanations: true,
    includeNotes: true,
    includeBilingual: true,
    twoColumn: false,
  });
  assert.ok(handout.includes("ps-study-handout"), "Builds study handout wrapper");
  assert.ok(handout.includes("重点记忆：PFK-1 是核心限速酶（H<sub>2</sub>O 不参与）"), "Includes sanitized personal note");
  assert.ok(handout.includes("PFK-1 受柠檬酸和 ATP 抑制"), "Includes inline explanation");
  assert.ok(handout.includes("is-correct"), "Highlights correct option inline");

  // Miniature drawer preview
  const mini = PrintSheet.buildMiniPreviewHtml(questions, id => recs[id], {
    courseTitle: "生化与分子生物学",
    preset: "exam-paper",
    includeAnswerGrid: true,
    includeAnswerKey: true,
  });
  assert.ok(mini.includes("print-mini-paper"), "Builds miniature A4 preview");
  assert.ok(mini.includes("第 2 页 · 参考答案与解析"), "Shows page-break divider in exam preview");

  // Exam Result Scorecard
  const scorecard = PrintSheet.buildExamResultHtml(
    {
      score: 75,
      total: 4,
      correct: 3,
      wrong: 1,
      blank: 0,
      elapsedSec: 425,
      scopeLabel: "第 4 章测试",
      chapterStats: { 4: { total: 2, correct: 1, wrong: 1, blank: 0, fuzzy: 0, pending: 0 } },
    },
    [questions[0]],
    {
      courseTitle: "生化与分子生物学",
      chapterMap: new Map([[4, { chapter: 4, title: "第四章 糖代谢" }]]),
      examAnswers: { "bio-b1-1": "A" },
      getRec: id => recs[id],
    },
  );
  assert.ok(scorecard.includes("75 分"), "Scorecard renders score");
  assert.ok(scorecard.includes("第四章 糖代谢"), "Scorecard renders chapter breakdown table");
  assert.ok(scorecard.includes("你的作答：<strong>A</strong>"), "Scorecard renders user answer for live missed items");
  assert.ok(scorecard.includes("PFK-1 受柠檬酸和 ATP 抑制"), "Scorecard renders missed-question explanation");
}

// 3. Real question bank smoke check (tables, sub/sup, .frac, figures, B1 groups across biochem)
{
  const code = fs.readFileSync(path.join(ROOT, "data/questions.js"), "utf8");
  const sandbox = { window: {} };
  vm.runInNewContext(code, sandbox);
  const qs = sandbox.window.BIOCHEM_DATA.questions;
  const special = qs.filter(q =>
    (q.stem && (q.stem.includes("<table") || q.stem.includes("frac") || q.stem.includes("<sub>")))
    || (Array.isArray(q.images) && q.images.length > 0)
    || q.subType === "B1"
  ).slice(0, 40);
  const paper = PrintSheet.buildExamPaperHtml(special, {
    courseTitle: "生化与分子生物学",
    includeAnswerGrid: true,
    includeAnswerKey: true,
  });
  assert.ok(paper.includes("<sub>") && paper.includes("ps-b1-group"), "Real biochem items render sub/sup and B1 groups");
}

// 4. All 5 course HTML shells include #printSheetRoot and print-sheet.js
{
  const pages = [
    { file: "biochem.html", script: 'src="print-sheet.js"' },
    { file: "anatomy/index.html", script: 'src="../print-sheet.js"' },
    { file: "histology/index.html", script: 'src="../print-sheet.js"' },
    { file: "immunology/index.html", script: 'src="../print-sheet.js"' },
    { file: "mayuan/index.html", script: 'src="../print-sheet.js"' },
  ];
  for (const p of pages) {
    const html = fs.readFileSync(path.join(ROOT, p.file), "utf8");
    assert.ok(html.includes('id="printSheetRoot"'), `${p.file} missing #printSheetRoot`);
    assert.ok(html.includes(p.script), `${p.file} missing ${p.script}`);
  }
}

// 5. styles.css contains @media print, dark-theme light override, break-inside, and break-before
{
  const css = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");
  assert.ok(css.includes("@media print"), "styles.css missing @media print");
  assert.ok(css.includes('html[data-theme="dark"]'), "styles.css missing dark-theme print override");
  assert.ok(css.includes("#printSheetRoot"), "styles.css missing #printSheetRoot print rules");
  assert.ok(css.includes("break-inside: avoid"), "styles.css missing break-inside: avoid");
  assert.ok(css.includes("break-before: page"), "styles.css missing break-before: page");
}

console.log("OK: PrintSheet unit tests, real biochem rich content, 5 course HTML shells, and @media print rules verified");
