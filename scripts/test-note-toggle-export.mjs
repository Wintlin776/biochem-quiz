import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");

// 1. Verify all 5 course entry HTML pages contain the required note & export IDs
const COURSE_HTML_FILES = [
  "biochem.html",
  "anatomy/index.html",
  "histology/index.html",
  "immunology/index.html",
  "mayuan/index.html",
];
const REQUIRED_IDS = [
  "notesExportBar",
  "btnOpenStudyExport",
  "btnOpenStudyExportLabel",
  "studyExportDrawer",
  "studyExportBackdrop",
  "btnToggleNote",
  "noteToggleLabel",
  "noteSavedTag",
  "btnClearNote",
  "noteClearedNotice",
  "btnUndoClearNote",
  "noteEditorWrap",
  "noteInput",
  "noteExportHint",
  "notePreview",
];
for (const rel of COURSE_HTML_FILES) {
  const html = fs.readFileSync(path.join(ROOT, rel), "utf8");
  for (const id of REQUIRED_IDS) {
    assert.ok(
      html.includes(`id="${id}"`),
      `${rel} is missing required element id="${id}"`
    );
  }
}

// Helper to extract a function declaration from app.js by name
function extractFunctionSource(src, name) {
  const marker = `function ${name}(`;
  const start = src.indexOf(marker);
  assert.ok(start !== -1, `Could not find ${marker} in app.js`);
  const braceStart = src.indexOf("{", start);
  let depth = 0;
  for (let i = braceStart; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`Unclosed function ${name}`);
}

const appSrc = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");

// 2. Verify note state machine helpers & Notes Mode export filtering
{
  const fns = [
    "resetNoteState",
    "getExportableCurrentNotes",
    "syncNotesExportBar",
    "getInitialNoteState",
    "getNoteToggleLabelText",
    "syncNoteToggleUI",
    "syncNoteSectionUI",
  ].map(name => extractFunctionSource(appSrc, name)).join("\n\n");

  const makeEl = () => {
    const classes = new Set();
    const attrs = new Map();
    return {
      textContent: "",
      disabled: false,
      classList: {
        add: (...cs) => cs.forEach(c => classes.add(c)),
        remove: (...cs) => cs.forEach(c => classes.delete(c)),
        toggle: (c, force) => {
          const on = force === undefined ? !classes.has(c) : Boolean(force);
          if (on) classes.add(c);
          else classes.delete(c);
          return on;
        },
        contains: c => classes.has(c),
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: k => attrs.get(k) ?? null,
      closest: () => noteSectionEl,
    };
  };

  const noteSectionEl = makeEl();
  const dom = new Map();
  const $ = id => {
    if (!dom.has(id)) dom.set(id, makeEl());
    return dom.get(id);
  };

  const records = {
    q1: { note: "existing note" },
    q2: { note: "" },
    q3: { note: "second note" },
  };
  const state = {
    view: "quiz",
    mode: "practice",
    list: [{ id: "q1" }, { id: "q2" }, { id: "q3" }],
    index: 0,
    noteState: null,
    noteQuestionId: null,
    clearedNoteUndo: null,
    exportDrawer: { open: false },
  };

  const ctx = {
    $,
    state,
    isExcluded: () => false,
    getRec: id => records[id] || { note: "" },
    syncStudyExportTrigger: () => {
      const count = ctx.getExportableCurrentNotes().length;
      $("btnOpenStudyExportLabel").textContent = count > 0 ? `导出学习资料 (${count})` : "导出学习资料";
      $("btnOpenStudyExport").setAttribute("aria-expanded", String(!!state.exportDrawer.open));
    },
    setExpandedState: (btn, open, controlsId) => {
      btn.setAttribute("aria-expanded", String(!!open));
      btn.setAttribute("aria-controls", controlsId);
    },
  };
  vm.createContext(ctx);
  vm.runInContext(fns, ctx);

  // 2a. Practice mode with existing note initializes to "editing", aria-expanded="true", label="收起个人笔记"
  ctx.syncNoteSectionUI({ id: "q1" }, records.q1);
  assert.equal(state.noteState, "editing");
  assert.equal($("btnToggleNote").getAttribute("aria-expanded"), "true");
  assert.equal($("noteEditorWrap").classList.contains("hidden"), false);
  assert.equal($("noteToggleLabel").textContent, "收起个人笔记");
  assert.equal($("btnClearNote").classList.contains("hidden"), false);
  assert.equal($("noteExportHint").classList.contains("hidden"), true);

  // 2b. Single toggle transitions "editing" -> "collapsed" immediately
  state.noteState = state.noteState === "editing" ? "collapsed" : "editing";
  ctx.syncNoteSectionUI({ id: "q1" }, records.q1);
  assert.equal(state.noteState, "collapsed");
  assert.equal($("btnToggleNote").getAttribute("aria-expanded"), "false");
  assert.equal($("noteEditorWrap").classList.contains("hidden"), true);
  assert.equal($("noteToggleLabel").textContent, "展开个人笔记");

  // 2c. Reading state renders preview mode with "编辑个人笔记" and aria-expanded="true"
  state.noteState = "reading";
  ctx.syncNoteSectionUI({ id: "q1" }, records.q1);
  assert.equal($("btnToggleNote").getAttribute("aria-expanded"), "true");
  assert.equal(noteSectionEl.classList.contains("note-reading-mode"), true);
  assert.equal($("noteToggleLabel").textContent, "编辑个人笔记");

  // 2d. Question without note initializes to "collapsed" with "添加个人笔记"
  ctx.syncNoteSectionUI({ id: "q2" }, records.q2);
  assert.equal(state.noteState, "collapsed");
  assert.equal($("btnToggleNote").getAttribute("aria-expanded"), "false");
  assert.equal($("noteToggleLabel").textContent, "添加个人笔记");
  assert.equal($("btnClearNote").classList.contains("hidden"), true);

  // 2e. Notes Mode live exportable count & cleared ghost card filtering
  state.mode = "notes";
  ctx.syncNotesExportBar();
  assert.equal($("notesExportBar").classList.contains("hidden"), false);
  assert.equal($("btnOpenStudyExportLabel").textContent, "导出学习资料 (2)");
  assert.deepEqual(ctx.getExportableCurrentNotes().map(q => q.id), ["q1", "q3"]);

  // Clear q1 note -> exportable count drops to 1 and undo notice displays
  records.q1.note = "";
  state.clearedNoteUndo = { qid: "q1", text: "existing note" };
  ctx.syncNotesExportBar();
  ctx.syncNoteSectionUI({ id: "q1" }, records.q1);
  assert.equal($("btnOpenStudyExportLabel").textContent, "导出学习资料 (1)");
  assert.equal($("noteClearedNotice").classList.contains("hidden"), false);
  assert.equal($("noteExportHint").classList.contains("hidden"), false);
  assert.deepEqual(ctx.getExportableCurrentNotes().map(q => q.id), ["q3"]);

  // Clear q3 note -> exportable count drops to 0 and trigger label resets
  records.q3.note = "   ";
  ctx.syncNotesExportBar();
  assert.equal($("btnOpenStudyExportLabel").textContent, "导出学习资料");
  assert.deepEqual(ctx.getExportableCurrentNotes(), []);
}

// 3. Verify StudyExport DOM serializer & lossy strip removal across app.js and study-export.js
{
  const studyExportSrc = fs.readFileSync(path.join(ROOT, "study-export.js"), "utf8");
  assert.ok(studyExportSrc.includes('"#separator:tab"'), "Anki TSV export must include #separator:tab header");
  assert.ok(studyExportSrc.includes('"#html:true"'), "Anki TSV export must include #html:true header");
  assert.ok(!appSrc.includes("function stripHtmlTagsOnce("), "Lossy stripHtmlTagsOnce should be removed");
  assert.ok(!appSrc.includes("function htmlToPlainText("), "Lossy htmlToPlainText should be removed");
  assert.ok(studyExportSrc.includes("function htmlToAnkiHtml("), "htmlToAnkiHtml must exist in study-export.js");
  assert.ok(studyExportSrc.includes("function htmlToMarkdown("), "htmlToMarkdown must exist in study-export.js");
  assert.ok(studyExportSrc.includes("function filterExportableQuestions("), "filterExportableQuestions must exist in study-export.js");
  assert.ok(
    appSrc.includes("window.StudyExport?.filterExportableQuestions"),
    "app.js must filter exportable questions via StudyExport.filterExportableQuestions"
  );
}

console.log("OK: 5-course note/export HTML IDs, note state machine (collapsed/reading/editing), live export count, ghost-card filtering, and DOM export serializer verified");
