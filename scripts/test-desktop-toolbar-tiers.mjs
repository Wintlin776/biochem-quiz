#!/usr/bin/env node
/**
 * Automated tests for desktop tiered collapse of the quiz page top controls:
 * 1. All 5 course HTML entry pages expose #desktopToolbarControl, summary trigger, and 3 tier buttons with ARIA attributes
 * 2. styles.css scopes desktop tier collapse to desktop viewports, hides it on mobile/compact viewports, and honors prefers-reduced-motion
 * 3. Tier normalization, localStorage persistence, corrupted-value fallback, and storage-error resilience
 * 4. Tier switching (expanded / compact / collapsed), ARIA state synchronization, active filter/option summary accuracy, smart expansion from summary, exam mode hiding, and focus recovery
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

const COURSE_HTML_FILES = [
  "biochem.html",
  "histology/index.html",
  "immunology/index.html",
  "anatomy/index.html",
  "mayuan/index.html",
];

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

function makeEl(id = "") {
  const classes = new Set();
  const attrs = new Map();
  const children = new Set();
  let focused = false;
  return {
    id,
    textContent: "",
    title: "",
    classList: {
      add(...cs) { cs.forEach(c => classes.add(c)); },
      remove(...cs) { cs.forEach(c => classes.delete(c)); },
      toggle(c, force) {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c);
          else classes.add(c);
          return classes.has(c);
        }
        if (force) classes.add(c);
        else classes.delete(c);
        return !!force;
      },
      contains(c) { return classes.has(c); },
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    removeAttribute(k) { attrs.delete(k); },
    addChild(child) { children.add(child); },
    contains(el) {
      if (el === this) return true;
      for (const c of children) {
        if (c === el || (typeof c.contains === "function" && c.contains(el))) return true;
      }
      return false;
    },
    focus() { focused = true; },
    get _focused() { return focused; },
    _resetFocus() { focused = false; },
  };
}

// 1. Verify HTML hooks across all 5 course entry pages
for (const relPath of COURSE_HTML_FILES) {
  const html = fs.readFileSync(path.join(ROOT, relPath), "utf8");
  for (const id of [
    'id="desktopToolbarControl"',
    'id="btnDesktopFilterSummary"',
    'id="desktopFilterSummary"',
    'id="desktopFilterCountBadge"',
    'id="btnDesktopTierCollapsed"',
    'id="btnDesktopTierCompact"',
    'id="btnDesktopTierExpanded"',
  ]) {
    assert.ok(html.includes(id), `${relPath}: missing ${id}`);
  }
  assert.ok(html.includes('data-desktop-tier="collapsed"'), `${relPath}: missing collapsed tier button`);
  assert.ok(html.includes('data-desktop-tier="compact"'), `${relPath}: missing compact tier button`);
  assert.ok(html.includes('data-desktop-tier="expanded"'), `${relPath}: missing expanded tier button`);
  assert.ok(html.includes('aria-controls="filterBar chapterTagBar"'), `${relPath}: missing aria-controls on desktop collapse controls`);
  assert.ok(html.includes('aria-controls="filterBar chapterTagBar subtopicFilterBar"'), `${relPath}: missing expanded aria-controls`);
}

// 2. Verify CSS scoping, mobile isolation, exam-review protection, and prefers-reduced-motion
const css = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");
assert.ok(css.includes("@media (min-width: 821px) and (min-height: 501px)"), "styles.css must scope desktop tier collapse to desktop viewports");
assert.ok(css.includes('#quizView[data-desktop-toolbar-tier="collapsed"] #filterBar:not(.is-exam-review)'), "styles.css must protect .is-exam-review from collapsed tier");
assert.ok(css.includes('#quizView[data-desktop-toolbar-tier="compact"] #subtopicFilterBar'), "styles.css must collapse #subtopicFilterBar in compact tier");
assert.ok(css.includes(".desktop-toolbar-control {\n    display: none !important;"), "styles.css must hide .desktop-toolbar-control on mobile/compact viewports");
assert.ok(
  /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?#quizView #filterBar:not\(\.is-exam-review\)[\s\S]*?transition:\s*none\s*!important;/m.test(css),
  "styles.css must disable desktop toolbar collapse transitions under prefers-reduced-motion: reduce"
);

// 3. Unit test app.js desktop tier logic in isolated VM context
const appSrc = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
const storageMap = new Map();
let throwStorage = false;

const els = {
  quizView: makeEl("quizView"),
  desktopToolbarControl: makeEl("desktopToolbarControl"),
  btnDesktopFilterSummary: makeEl("btnDesktopFilterSummary"),
  desktopFilterSummary: makeEl("desktopFilterSummary"),
  desktopFilterCountBadge: makeEl("desktopFilterCountBadge"),
  btnDesktopTierCollapsed: makeEl("btnDesktopTierCollapsed"),
  btnDesktopTierCompact: makeEl("btnDesktopTierCompact"),
  btnDesktopTierExpanded: makeEl("btnDesktopTierExpanded"),
  chapterTagBar: makeEl("chapterTagBar"),
  filterBar: makeEl("filterBar"),
  subtopicFilterBar: makeEl("subtopicFilterBar"),
  btnShareSet: makeEl("btnShareSet"),
  btnAutoNext: makeEl("btnAutoNext"),
  btnShuffleQuestions: makeEl("btnShuffleQuestions"),
  btnShuffleOptions: makeEl("btnShuffleOptions"),
  btnReshuffle: makeEl("btnReshuffle"),
  typeSelect: makeEl("typeSelect"),
};
els.typeSelect.options = [
  { value: "all", textContent: "全部题型" },
  { value: "A1", textContent: "题型：A1 型题" },
];
const btnSubtopicChip = makeEl("subtopicChip");
const btnTypeChip = makeEl("typeChip");
els.subtopicFilterBar.addChild(btnSubtopicChip);
els.filterBar.addChild(els.subtopicFilterBar);
els.filterBar.addChild(els.btnAutoNext);
els.filterBar.addChild(btnTypeChip);

const uiState = {
  mode: "practice",
  chapter: 1,
  typeFilter: "all",
  statusFilter: "all",
  tagFilter: "",
  excludedFilter: "all",
  sharedSet: null,
  desktopToolbarTier: "expanded",
};
const memory = {
  prefs: {
    autoNext: false,
    shuffleQuestions: false,
    shuffleOptions: false,
  },
};
let mockSubtopicFilter = { mode: "include", include: [], exclude: [] };
let mockChapterTag = { outOfScope: false, poop: false };
const doc = { activeElement: null };

const ctx = {
  DESKTOP_TOOLBAR_TIER_KEY: "quiz_desktop_toolbar_tier_v1",
  DESKTOP_TOOLBAR_TIERS: ["collapsed", "compact", "expanded"],
  MOBILE_STATUS_LABELS: { unseen: "未作答", wrong: "答错", fuzzy: "模糊", mastered: "已掌握", due: "待复习" },
  MOBILE_EXCLUDED_LABELS: { outOfScope: "仅超纲", poop: "仅 💩" },
  $: id => els[id] || null,
  state: uiState,
  memory,
  document: doc,
  localStorage: {
    getItem(k) {
      if (throwStorage) throw new Error("storage blocked");
      return storageMap.has(k) ? storageMap.get(k) : null;
    },
    setItem(k, v) {
      if (throwStorage) throw new Error("storage blocked");
      storageMap.set(k, String(v));
    },
  },
  getChapterSubtopicFilter: () => mockSubtopicFilter,
  getChapterTag: () => mockChapterTag,
  Array,
  String,
  Object,
};

vm.createContext(ctx);
vm.runInContext(
  [
    extractFn(appSrc, "normalizeDesktopToolbarTier"),
    extractFn(appSrc, "loadDesktopToolbarTier"),
    extractFn(appSrc, "saveDesktopToolbarTier"),
    extractFn(appSrc, "getDesktopToolbarTier1Parts"),
    extractFn(appSrc, "getDesktopToolbarTier2Parts"),
    extractFn(appSrc, "getDesktopToolbarHiddenActiveParts"),
    extractFn(appSrc, "isElementHiddenByDesktopTier"),
    extractFn(appSrc, "syncDesktopToolbarUI"),
    extractFn(appSrc, "setDesktopToolbarTier"),
    extractFn(appSrc, "expandDesktopToolbarFromSummary"),
  ].join("\n"),
  ctx,
  { filename: "desktop-toolbar-tiers-subset.js" }
);

// 3a. Default, normalization, persistence, and error resilience
assert.equal(ctx.loadDesktopToolbarTier(), "expanded", "Empty storage should default to expanded");
storageMap.set("quiz_desktop_toolbar_tier_v1", "invalid_tier");
assert.equal(ctx.loadDesktopToolbarTier(), "expanded", "Corrupted tier value should fall back to expanded");

assert.equal(ctx.setDesktopToolbarTier("compact"), "compact");
assert.equal(storageMap.get("quiz_desktop_toolbar_tier_v1"), "compact", "Tier change should persist to localStorage");
assert.equal(ctx.loadDesktopToolbarTier(), "compact");
assert.equal(els.quizView.getAttribute("data-desktop-toolbar-tier"), "compact");
assert.equal(els.btnDesktopTierCompact.getAttribute("aria-pressed"), "true");
assert.equal(els.btnDesktopTierCompact.getAttribute("aria-expanded"), "true");
assert.equal(els.btnDesktopTierExpanded.getAttribute("aria-expanded"), "false");
assert.equal(els.btnDesktopTierCollapsed.getAttribute("aria-expanded"), "true");

throwStorage = true;
assert.equal(ctx.loadDesktopToolbarTier(), "expanded", "Storage error on read should safely fall back to expanded");
assert.equal(ctx.setDesktopToolbarTier("collapsed"), "collapsed", "Storage error on write should not throw");
throwStorage = false;

// 3b. Collapsed tier ARIA & active summary behavior
assert.equal(els.quizView.getAttribute("data-desktop-toolbar-tier"), "collapsed");
assert.equal(els.btnDesktopTierCollapsed.getAttribute("aria-pressed"), "true");
assert.equal(els.btnDesktopTierCollapsed.getAttribute("aria-expanded"), "false");
assert.equal(els.btnDesktopTierCompact.getAttribute("aria-expanded"), "false");
assert.equal(els.btnDesktopTierExpanded.getAttribute("aria-expanded"), "false");
assert.equal(els.btnDesktopFilterSummary.classList.contains("hidden"), true, "No active filters -> summary button hidden");

// Activate Tier 1 + Tier 2 filters
uiState.typeFilter = "A1";
uiState.statusFilter = "wrong";
mockSubtopicFilter = { mode: "include", include: ["蛋白质一级结构", "蛋白质变性"], exclude: [] };
memory.prefs.autoNext = true;
memory.prefs.shuffleQuestions = true;
ctx.syncDesktopToolbarUI();

assert.equal(els.btnDesktopFilterSummary.classList.contains("hidden"), false, "Collapsed tier with active filters must show summary button");
assert.equal(els.desktopFilterCountBadge.textContent, "5");
assert.equal(els.desktopFilterSummary.textContent, "A1 型题 · 答错 · 仅练2主题 · 自动下一题 · 题目乱序");

// Smart expand from collapsed when Tier 1 filters exist -> compact
assert.equal(ctx.expandDesktopToolbarFromSummary(), "compact");
assert.equal(els.desktopFilterCountBadge.textContent, "3", "Compact tier should only count hidden Tier 2 active items");
assert.equal(els.desktopFilterSummary.textContent, "仅练2主题 · 自动下一题 · 题目乱序");

// Smart expand from compact -> expanded (summary hides since all controls visible)
assert.equal(ctx.expandDesktopToolbarFromSummary(), "expanded");
assert.equal(els.btnDesktopFilterSummary.classList.contains("hidden"), true, "Expanded tier must hide summary button");

// Smart expand from collapsed when ONLY Tier 2 options are active -> jumps directly to expanded
uiState.typeFilter = "all";
uiState.statusFilter = "all";
ctx.setDesktopToolbarTier("collapsed");
assert.equal(els.desktopFilterCountBadge.textContent, "3");
assert.equal(ctx.expandDesktopToolbarFromSummary(), "expanded", "Collapsed with only Tier 2 active should expand directly to expanded");

// 3c. Focus management when collapsing hides the focused element
els.btnDesktopTierCompact._resetFocus();
doc.activeElement = btnSubtopicChip;
ctx.setDesktopToolbarTier("compact");
assert.equal(els.btnDesktopTierCompact._focused, true, "Collapsing to compact while focus is inside #subtopicFilterBar must move focus to compact button");

els.btnDesktopTierCompact._resetFocus();
doc.activeElement = btnTypeChip;
ctx.setDesktopToolbarTier("compact");
assert.equal(els.btnDesktopTierCompact._focused, false, "Focus on a visible Tier 1 control must not be stolen in compact tier");

els.btnDesktopTierCollapsed._resetFocus();
doc.activeElement = btnTypeChip;
ctx.setDesktopToolbarTier("collapsed");
assert.equal(els.btnDesktopTierCollapsed._focused, true, "Collapsing to collapsed while focus is inside #filterBar must move focus to collapsed button");

// 3d. Exam mode hides desktop toolbar control and clears tier attribute so exam review bar stays visible
uiState.mode = "exam";
ctx.syncDesktopToolbarUI();
assert.equal(els.desktopToolbarControl.classList.contains("hidden"), true, "Exam mode must hide #desktopToolbarControl");
assert.equal(els.quizView.getAttribute("data-desktop-toolbar-tier"), null, "Exam mode must remove data-desktop-toolbar-tier");

uiState.mode = "practice";
ctx.syncDesktopToolbarUI();
assert.equal(els.desktopToolbarControl.classList.contains("hidden"), false);
assert.equal(els.quizView.getAttribute("data-desktop-toolbar-tier"), "collapsed");

console.log("OK: desktop tiered toolbar collapse verified across all 5 course HTML pages, CSS rules, persistence, ARIA states, summary badges, smart expansion, focus recovery, and exam isolation.");
