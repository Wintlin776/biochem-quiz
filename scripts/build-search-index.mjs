#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_ROOT_DIR = path.resolve(__dirname, "..");
export const DEFAULT_OUT_FILE = path.join(DEFAULT_ROOT_DIR, "data", "search-index.json");

const COURSE_SOURCES = [
  { key: "biochem", file: "data/questions.js", globalKey: "BIOCHEM_DATA" },
  { key: "histology", file: "histology/data/questions.js", globalKey: "HISTOLOGY_DATA" },
  { key: "immunology", file: "immunology/data/questions.js", globalKey: "IMMUNOLOGY_DATA" },
  { key: "mayuan", file: "mayuan/data/questions.js", globalKey: "MAYUAN_DATA" },
  { key: "anatomy", file: "anatomy/data/questions.js", globalKey: "ANATOMY_DATA" },
];

const MICROSCOPY_SOURCES = [
  { mt: "light", file: "histology/microscopy/light.js" },
  { mt: "electron", file: "histology/microscopy/electron.js" },
];

const HTML_ENTITIES = {
  "&nbsp;": " ",
  "&lt;": "<",
  "&gt;": ">",
  "&amp;": "&",
  "&quot;": '"',
  "&#39;": "'",
};

export function stripHtml(raw) {
  if (!raw) return "";
  return String(raw)
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(?:nbsp|lt|gt|amp|quot|#39);/gi, (entity) => HTML_ENTITIES[entity.toLowerCase()] ?? entity)
    .replace(/\s+/g, " ")
    .trim();
}

function truncateText(text, maxLen) {
  if (!text || text.length <= maxLen) return text || "";
  return text.slice(0, maxLen).trimEnd() + "…";
}

function loadWindowGlobal(filePath, globalKey) {
  const code = readFileSync(filePath, "utf8");
  const sandbox = { window: {} };
  vm.runInNewContext(code, sandbox, { filename: filePath });
  const data = sandbox.window[globalKey];
  if (!data) {
    throw new Error(`Expected window.${globalKey} in ${filePath}`);
  }
  return data;
}

function formatChapterLabel(courseKey, chapterNum) {
  const n = Number(chapterNum);
  if (!Number.isFinite(n) || n <= 0) return "";
  if (courseKey === "immunology") {
    if (n <= 20) return `第 ${n} 章`;
    return `模拟试题 ${["Ⅰ", "Ⅱ", "Ⅲ"][n - 21] || n - 20}`;
  }
  if (courseKey === "mayuan") {
    if (n === 1) return "导论";
    if (n <= 8) return `第 ${n - 1} 章`;
    return "2025 真题";
  }
  return `第 ${n} 章`;
}

function formatQuestionSubtype(q) {
  const st = String(q.subType || "").trim();
  const t = String(q.type || "").trim();
  if (st === "A1" || st === "A2" || st === "B1") {
    return st === "A1" ? "单选题" : st;
  }
  if (st === "X") return "多选题";
  if (st) return st;
  if (t === "mcq") return "选择题";
  if (t === "term") return "名词解释";
  if (t === "short") return "简答题";
  if (t === "essay") return "论述题";
  if (t === "blank") return "填空题";
  if (t === "judge") return "判断改错";
  return t;
}

function buildExtraQuestionText(q) {
  const parts = [];
  if (q.groupPrompt) parts.push(truncateText(stripHtml(q.groupPrompt), 100));
  if (q.type === "mcq" && q.options && q.answer) {
    const letters = String(q.answer).match(/[A-H]/g) || [];
    const ansOpts = letters
      .map((letter) => stripHtml(q.options[letter] || ""))
      .filter(Boolean);
    if (ansOpts.length) parts.push(truncateText(ansOpts.join(" "), 48));
  } else if (q.type === "blank" && q.answer) {
    parts.push(truncateText(stripHtml(q.answer), 48));
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

export function buildSearchIndexData(rootDir = DEFAULT_ROOT_DIR) {
  const resolvedRoot = path.resolve(rootDir);
  const items = [];
  const courseCounts = {};
  let questionCount = 0;
  let microscopyCount = 0;

  for (const src of COURSE_SOURCES) {
    const fullPath = path.join(resolvedRoot, src.file);
    const bank = loadWindowGlobal(fullPath, src.globalKey);
    const questions = Array.isArray(bank.questions) ? bank.questions : [];
    courseCounts[src.key] = questions.length;
    questionCount += questions.length;

    for (const q of questions) {
      const t = stripHtml(q.stem || "");
      const e = stripHtml(q.stemEn || "");
      const x = buildExtraQuestionText(q);
      const entry = {
        id: String(q.id),
        c: src.key,
        k: "q",
        ch: formatChapterLabel(src.key, q.chapter),
        st: formatQuestionSubtype(q),
        t,
      };
      if (e) entry.e = e;
      if (x) entry.x = x;
      items.push(entry);
    }
  }

  for (const src of MICROSCOPY_SOURCES) {
    const fullPath = path.join(resolvedRoot, src.file);
    const bank = loadWindowGlobal(fullPath, "MicroscopyBank");
    const chapters = Array.isArray(bank.chapters) ? bank.chapters : [];
    const cards = Array.isArray(bank.cards) ? bank.cards : [];
    microscopyCount += cards.length;

    for (const card of cards) {
      const zhLabels = [];
      const enLabels = [];
      const markers = Array.isArray(card.m) ? card.m : [];
      for (const marker of markers) {
        if (!Array.isArray(marker)) continue;
        const zh = stripHtml(marker[2] || "");
        const en = stripHtml(marker[3] || "");
        if (zh && !zhLabels.includes(zh)) zhLabels.push(zh);
        if (en && !enLabels.includes(en)) enLabels.push(en);
      }
      const ch = chapters[card.c] ? stripHtml(chapters[card.c]) : "";
      const d = stripHtml(card.d || "");
      const entry = {
        id: String(card.id),
        c: "histology",
        k: "m",
        mt: src.mt,
        ch,
        t: zhLabels.join(" · "),
      };
      if (enLabels.length) entry.e = enLabels.join(" · ");
      if (d) entry.x = d;
      items.push(entry);
    }
  }

  return {
    v: 1,
    counts: {
      total: items.length,
      questions: questionCount,
      microscopy: microscopyCount,
      courses: courseCounts,
    },
    items,
  };
}

export function writeSearchIndex({
  rootDir = DEFAULT_ROOT_DIR,
  outFile = DEFAULT_OUT_FILE,
} = {}) {
  const data = buildSearchIndexData(rootDir);
  const json = JSON.stringify(data);
  mkdirSync(path.dirname(outFile), { recursive: true });
  writeFileSync(outFile, json, "utf8");
  const rawBytes = Buffer.byteLength(json, "utf8");
  const gzipBytes = gzipSync(Buffer.from(json, "utf8"), { level: 9 }).length;
  return {
    outFile,
    counts: data.counts,
    rawBytes,
    gzipBytes,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  try {
    const start = Date.now();
    const res = writeSearchIndex();
    const elapsedMs = Date.now() - start;
    const rawKiB = (res.rawBytes / 1024).toFixed(1);
    const gzKiB = (res.gzipBytes / 1024).toFixed(1);
    console.log(
      `OK: built ${res.outFile} with ${res.counts.total} items (${res.counts.questions} questions + ${res.counts.microscopy} micrographs), ${rawKiB} KiB raw / ${gzKiB} KiB gzipped (${elapsedMs}ms)`,
    );
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
