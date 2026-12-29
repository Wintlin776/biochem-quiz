#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");

function readFile(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

function extractFunctionSource(src, name) {
  const sig = `function ${name}(`;
  const start = src.indexOf(sig);
  assert.notEqual(start, -1, `Could not find ${sig} in source`);
  const bodyStart = src.indexOf("{", start);
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;
  let escaped = false;
  const tplBraceDepths = [];
  let inTemplate = false;

  for (let i = bodyStart; i < src.length; i++) {
    const ch = src[i];
    const next = src[i + 1];
    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inSingle) {
      if (ch === "\\") escaped = true;
      else if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === "\\") escaped = true;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (inTemplate) {
      if (ch === "\\") {
        escaped = true;
      } else if (ch === "`") {
        inTemplate = false;
      } else if (ch === "$" && next === "{") {
        tplBraceDepths.push(depth);
        depth++;
        inTemplate = false;
        i++;
      }
      continue;
    }
    if (ch === "/" && next === "/") {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
    } else if (ch === '"') {
      inDouble = true;
    } else if (ch === "`") {
      inTemplate = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (tplBraceDepths.length && depth === tplBraceDepths[tplBraceDepths.length - 1]) {
        tplBraceDepths.pop();
        inTemplate = true;
      } else if (depth === 0) {
        return src.slice(start, i + 1);
      }
    }
  }
  throw new Error(`Unclosed function body for ${name}`);
}

// 1 & 2. index.html: 5 .course-vent-bar groups + 10 .course-vent-pill sr-only labels
{
  const html = readFile("index.html");
  const ventBars = html.match(/<div class="course-vent-bar hidden"[^>]*>/g) || [];
  assert.equal(ventBars.length, 5, "Expected 5 .course-vent-bar containers in index.html");
  for (const bar of ventBars) {
    assert.match(bar, /\brole="group"/, `Missing role="group" on ${bar}`);
    assert.match(bar, /\baria-label="[^"]+"/, `Missing aria-label on ${bar}`);
  }

  const downPills = html.match(/<span class="course-vent-pill vent-down"[\s\S]*?<\/b><\/span>/g) || [];
  const poopPills = html.match(/<span class="course-vent-pill vent-poop"[\s\S]*?<\/b><\/span>/g) || [];
  assert.equal(downPills.length, 5, "Expected 5 .vent-down pills in index.html");
  assert.equal(poopPills.length, 5, "Expected 5 .vent-poop pills in index.html");

  for (const pill of downPills) {
    assert.match(pill, /<span aria-hidden="true">👎<\/span>/, "Thumbs-down emoji must be aria-hidden");
    assert.match(pill, /<span class="sr-only">[^<]+<\/span>/, "Missing .sr-only label in .vent-down pill");
  }
  for (const pill of poopPills) {
    assert.match(pill, /<span aria-hidden="true">💩<\/span>/, "Poop emoji must be aria-hidden");
    assert.match(pill, /<span class="sr-only">[^<]+<\/span>/, "Missing .sr-only label in .vent-poop pill");
  }
}

// 3. All 5 course quiz pages: #btnTagPoop descriptive aria-label, aria-pressed, and aria-hidden emoji
{
  const quizPages = [
    "biochem.html",
    "histology/index.html",
    "anatomy/index.html",
    "immunology/index.html",
    "mayuan/index.html",
  ];
  for (const rel of quizPages) {
    const html = readFile(rel);
    const match = html.match(/<button id="btnTagPoop"[\s\S]*?<\/button>/);
    assert.ok(match, `Missing #btnTagPoop in ${rel}`);
    const block = match[0];
    const ariaLabel = block.match(/\baria-label="([^"]+)"/);
    assert.ok(ariaLabel, `Missing aria-label on #btnTagPoop in ${rel}`);
    assert.ok(!ariaLabel[1].includes("💩"), `aria-label on #btnTagPoop in ${rel} should not contain raw poop emoji`);
    assert.match(block, /\baria-pressed="false"/, `Missing aria-pressed="false" on #btnTagPoop in ${rel}`);
    assert.match(block, /<span aria-hidden="true">💩<\/span>/, `Emoji span inside #btnTagPoop in ${rel} must be aria-hidden`);
  }
}

// 4, 5, 6. app.js: renderHome() emits chapter-specific [data-ch-tag-poop] aria-label and list-based .forecast-chart
{
  const appSrc = readFile("app.js");
  const computeAccuracySrc = extractFunctionSource(appSrc, "computeAccuracy");
  const renderHomeSrc = extractFunctionSource(appSrc, "renderHome");

  let capturedHtml = "";
  const mockHomeEl = {
    set innerHTML(val) {
      capturedHtml = String(val);
    },
    get innerHTML() {
      return capturedHtml;
    },
    querySelectorAll() {
      return [];
    },
  };

  const elements = new Map([
    ["homeView", mockHomeEl],
  ]);

  const sandbox = {
    $: id => elements.get(id) || { addEventListener() {}, classList: { toggle() {}, add() {}, remove() {} } },
    preserveContainerFocus: (_el, fn) => fn(),
    computeDashboardSnapshot: () => ({
      global: {
        total: 100, rawTotal: 100, done: 20, good: 16, bad: 4, fuzzy: 0,
        wrongBook: 4, bookmarks: 2, due: 5, notes: 1, excluded: 0, outOfScope: 0, poop: 0,
      },
      chapters: new Map([
        [1, { total: 50, done: 10, good: 8, bad: 2 }],
        [2, { total: 50, done: 10, good: 8, bad: 2 }],
      ]),
      chapterTags: new Map([
        [1, { outOfScope: false, poop: false }],
        [2, { outOfScope: false, poop: true }],
      ]),
      forecast: {
        total: 12,
        max: 5,
        days: [
          { label: "今天", count: 5 },
          { label: "明天", count: 2 },
          { label: "12/28", count: 0 },
          { label: "12/29", count: 3 },
          { label: "12/30", count: 1 },
          { label: "12/31", count: 0 },
          { label: "01/01", count: 1 },
        ],
      },
      typeAccuracy: [],
      weakChapters: [],
    }),
    computeChapterStats: () => ({ total: 50, done: 10, good: 8, bad: 2 }),
    getChapterTag: () => ({ outOfScope: false, poop: false }),
    formatExamDate: () => ({ short: "—", full: "" }),
    getPartGroups: () => [{
      part: 1,
      label: "第一篇",
      items: [
        { chapter: 1, title: "第1章 蛋白质的结构与功能", part: 1 },
        { chapter: 2, title: "第2章 核酸的结构与功能", part: 1 },
      ],
    }],
    CHAPTERS: [
      { chapter: 1, title: "第1章 蛋白质的结构与功能", part: 1 },
      { chapter: 2, title: "第2章 核酸的结构与功能", part: 1 },
    ],
    Q_MAP: new Map(),
    QUESTION_MAP: new Map(),
    CHAPTER_MAP: new Map(),
    memory: { lastQuestionId: null, lastSession: { questionId: null }, examHistory: [] },
    course: { name: "生物化学", chapterShortTitle: c => c.title, resumeTypeLabels: {} },
    courses: { biochem: { name: "生物化学", shortName: "生化", path: "biochem.html" } },
    COURSE_ID: "biochem",
    courseId: "biochem",
    courseHref: id => `${id}.html`,
    DATA: { meta: { title: "生物化学与分子生物学" } },
    languagePicker: () => {},
    state: { showAllExamHistory: false },
    syncCfg: { enabled: false },
    CLOUD_SUPPORTED: false,
    loader: null,
    escapeHtml: str => String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;"),
  };

  vm.createContext(sandbox);
  vm.runInContext(`${computeAccuracySrc}\n${renderHomeSrc}\nrenderHome();`, sandbox);

  // Requirement 4: chapter-specific [data-ch-tag-poop]
  const chPoopBtns = capturedHtml.match(/<button[^>]*data-ch-tag-poop="[^"]+"[\s\S]*?<\/button>/g) || [];
  assert.equal(chPoopBtns.length, 2, "Expected 2 [data-ch-tag-poop] buttons in renderHome output");
  assert.match(chPoopBtns[0], /aria-label="[^"]*第1章 蛋白质的结构与功能[^"]*"/, "Chapter 1 poop button must include chapter title");
  assert.match(chPoopBtns[0], /aria-pressed="false"/, "Chapter 1 poop button should have aria-pressed=false");
  assert.match(chPoopBtns[0], /<span aria-hidden="true">💩<\/span>/, "Chapter 1 poop button emoji must be aria-hidden");
  assert.match(chPoopBtns[1], /aria-label="[^"]*第2章 核酸的结构与功能[^"]*"/, "Chapter 2 poop button must include chapter title");
  assert.match(chPoopBtns[1], /aria-pressed="true"/, "Chapter 2 poop button should have aria-pressed=true");
  assert.match(chPoopBtns[1], /<span aria-hidden="true">💩<\/span>/, "Chapter 2 poop button emoji must be aria-hidden");

  // Requirement 5: .forecast-chart uses role="list" (not role="img") with summary aria-label
  assert.match(
    capturedHtml,
    /<div class="forecast-chart" role="list" aria-label="未来7天复习预测，总计12题">/,
    ".forecast-chart must use role=\"list\" with summary aria-label"
  );
  assert.ok(!capturedHtml.includes('class="forecast-chart" role="img"'), ".forecast-chart must not use role=\"img\"");

  // Requirement 6: 7 .forecast-item listitems with interactive .forecast-col buttons, date+count text and aria-hidden .forecast-track
  const forecastCols = capturedHtml.match(/<div class="forecast-item"[^>]*>\s*<button[^>]*class="forecast-col[^"]*"[\s\S]*?<span class="forecast-day"[^>]*>[^<]*<\/span>\s*<\/button>\s*<\/div>/g) || [];
  assert.equal(forecastCols.length, 7, "Expected 7 .forecast-item entries in .forecast-chart");
  const expectedLabels = ["今天待复习 5 题", "明天待复习 2 题", "12/28待复习 0 题", "12/29待复习 3 题", "12/30待复习 1 题", "12/31待复习 0 题", "01/01待复习 1 题"];
  forecastCols.forEach((col, idx) => {
    assert.match(col, /\brole="listitem"/, `Forecast col ${idx} missing role="listitem"`);
    assert.ok(col.includes(`<span class="sr-only">${expectedLabels[idx]}</span>`), `Forecast col ${idx} missing sr-only text "${expectedLabels[idx]}"`);
    assert.match(col, /<div class="forecast-track" aria-hidden="true">/, `Forecast col ${idx} must hide .forecast-track with aria-hidden="true"`);
  });
}

// 7. admin.js: vent cells have .sr-only labels and aria-hidden emojis & dot separator
{
  const adminSrc = readFile("admin.js");
  const ventCellMatch = adminSrc.match(/<td class="admin-num-cell col-vent"[\s\S]*?<\/td>/);
  assert.ok(ventCellMatch, "Could not locate .col-vent template in admin.js");
  const cell = ventCellMatch[0];
  assert.match(cell, /<span aria-hidden="true">👎<\/span><span class="sr-only">[^<]+<\/span>/, "Admin vent cell thumbs-down must hide emoji and provide .sr-only label");
  assert.match(cell, /<span class="admin-sep" aria-hidden="true">·<\/span>/, "Admin vent cell dot separator must be aria-hidden");
  assert.match(cell, /<span aria-hidden="true">💩<\/span><span class="sr-only">[^<]+<\/span>/, "Admin vent cell poop must hide emoji and provide .sr-only label");
}

console.log("OK: portal vent pills, quiz #btnTagPoop, chapter [data-ch-tag-poop], list-based .forecast-chart, and admin vent cell accessibility semantics verified");

// Icon-only navigation must keep its accessible name on every course page.
for (const page of ["biochem.html", "histology/index.html", "immunology/index.html", "mayuan/index.html", "anatomy/index.html"]) {
  const html = readFile(page);
  for (const [id, label] of [["btnPrev", "上一题"], ["btnNext", "下一题"], ["btnToggleAi", "AI 助教"], ["btnMobileAi", "AI 助教"]]) {
    const start = html.indexOf('id="' + id + '"');
    assert.notEqual(start, -1, page + " missing " + id);
    const end = html.indexOf("</button>", start);
    const body = html.slice(html.indexOf(">", start) + 1, end);
    assert.ok(html.slice(start, html.indexOf(">", start)).includes('aria-label="' + label + '"'), page + " " + id);
    assert.ok(body.trimStart().startsWith("<svg "), page + " missing icon " + id);
    const iconEnd = body.indexOf("</svg>");
    assert.notEqual(iconEnd, -1);
    assert.equal(body.slice(iconEnd + 6).trim(), id.endsWith("Ai") ? "<span>AI</span>" : "", page + " " + id);
  }
}
