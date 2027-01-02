#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import syncMerge from "../sync-merge.js";
import { extractFunctionSource } from "./_lib/source-extract.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);
const StudyExport = require(path.join(repoRoot, "study-export.js"));

const appSrc = readFileSync(path.join(repoRoot, "app.js"), "utf8");

// 1. Verify all 5 course HTML pages include Tag Manager & Bulk Tag DOM IDs
{
  const coursePages = [
    "biochem.html",
    "anatomy/index.html",
    "histology/index.html",
    "immunology/index.html",
    "mayuan/index.html",
  ];
  const requiredIds = [
    "btnManageTags",
    "btnBulkTagSet",
    "tagManagerBackdrop",
    "tagManagerDrawer",
    "bulkTagModal",
    "bulkTagForm",
    "bulkTagInput",
    "bulkTagChips",
    "btnCloseBulkTagModal",
    "btnCancelBulkTag",
    "btnConfirmBulkTag",
  ];
  for (const page of coursePages) {
    const html = readFileSync(path.join(repoRoot, page), "utf8");
    for (const id of requiredIds) {
      assert.ok(html.includes(`id="${id}"`), `${page} must include id="${id}"`);
    }
  }
}

// 2. Build a VM harness for batch tag operations, study-set summaries, and extended export scopes
function createTagWorkspaceHarness() {
  const fnNames = [
    "seedRecordTagMeta",
    "nextTagMetaTs",
    "rebuildRecordActiveTags",
    "refreshAfterBatchTagChange",
    "renameUserTag",
    "mergeUserTags",
    "deleteUserTag",
    "bulkApplyTagToList",
    "collectStudySetSummaries",
    "slugifyExportTag",
    "isValidExportScope",
    "collectQuestionsByScope",
    "getExportScopeSource",
  ];
  const combined = fnNames.map(n => extractFunctionSource(appSrc, n)).join("\n\n");

  const toasts = [];
  const syncCalls = [];
  let cacheInvalidations = 0;
  let filterSyncs = 0;
  let homeRenders = 0;
  let listRebuilds = 0;

  const QUESTIONS = [
    { id: "q1", chapter: 1, num: 1, type: "mcq", subType: "A1", stem: "S1", answer: "A" },
    { id: "q2", chapter: 1, num: 2, type: "mcq", subType: "A1", stem: "S2", answer: "B" },
    { id: "q3", chapter: 2, num: 1, type: "mcq", subType: "A1", stem: "S3", answer: "C" },
    { id: "q4", chapter: 2, num: 2, type: "mcq", subType: "A1", stem: "S4", answer: "D" },
  ];
  const QUESTION_MAP = new Map(QUESTIONS.map(q => [q.id, q]));

  const memory = {
    updatedAt: 1000,
    records: {},
    prefs: { chapterTags: {} },
  };
  const state = {
    view: "home",
    mode: "practice",
    chapter: 0,
    tagFilter: "",
    list: QUESTIONS.slice(),
    index: 0,
    sharedSet: null,
    tagManager: { open: false, activeAction: null },
    exportDrawer: { open: false, scope: "notes", format: "anki", scientificMode: "html" },
  };

  function getRec(id) {
    return memory.records[id] || {
      status: "unseen",
      tags: [],
      tagMeta: {},
      note: "",
      bookmarked: false,
      wrongResolved: false,
      outOfScope: false,
      poop: false,
      nextReviewAt: 0,
      updatedAt: 0,
    };
  }
  function ensureRec(id) {
    if (!memory.records[id]) {
      memory.records[id] = {
        status: "unseen",
        tags: [],
        tagMeta: {},
        note: "",
        bookmarked: false,
        wrongResolved: false,
        outOfScope: false,
        poop: false,
        nextReviewAt: 0,
        updatedAt: 0,
      };
    }
    return memory.records[id];
  }
  function isExcluded(q) {
    const r = getRec(q.id);
    const ct = memory.prefs.chapterTags[q.chapter];
    return Boolean(r.outOfScope || r.poop || ct?.outOfScope || ct?.poop);
  }

  const ctx = {
    MAX_TAGS_PER_QUESTION: syncMerge.MAX_TAGS_PER_QUESTION,
    MAX_TAG_LENGTH: syncMerge.MAX_TAG_LENGTH,
    normalizeTagName: syncMerge.normalizeTagName,
    QUESTIONS,
    QUESTION_MAP,
    memory,
    state,
    preTagChapter: 2,
    window: { StudyExport },
    getRec,
    ensureRec,
    isExcluded,
    isDone: r => r.status !== "unseen",
    isMastered: r => r.status === "correct" || r.status === "mastered",
    isBad: r => r.status === "wrong" || r.status === "unmastered",
    isActiveWrong: r => (r.status === "wrong" || r.status === "unmastered" || r.status === "fuzzy") && !r.wrongResolved,
    isDueForReview: (r, now) => r.status !== "unseen" && r.nextReviewAt > 0 && r.nextReviewAt <= now,
    getStageTitle: () => "测试视图",
    touchRec: (rec) => { rec.updatedAt = Date.now(); memory.updatedAt = rec.updatedAt; },
    saveMemory: (_imm, opts) => { syncCalls.push(opts || {}); },
    invalidateUserTagsCache: () => { cacheInvalidations++; },
    syncTagFilterOptions: () => { filterSyncs++; },
    renderHome: () => { homeRenders++; },
    rebuildListAndRender: () => { listRebuilds++; },
    renderQuestionTags: () => {},
    renderTagManagerDrawer: () => {},
    renderStudyExportDrawer: () => {},
    showToast: msg => { toasts.push(msg); },
    Date,
    Math,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
  };
  vm.createContext(ctx);
  vm.runInContext(combined, ctx, { filename: "tag-workspace-subset.js" });

  return {
    ctx,
    memory,
    state,
    QUESTIONS,
    toasts,
    syncCalls,
    getCounts: () => ({ cacheInvalidations, filterSyncs, homeRenders, listRebuilds }),
  };
}

// 3. Test renameUserTag + LWW cloud sync round-trip (prevents resurrection of old tag)
{
  const h = createTagWorkspaceHarness();
  const baseTs = Date.now() - 5000;
  h.memory.records.q1 = {
    status: "correct",
    updatedAt: baseTs,
    tags: ["期中错别字", "酶学"],
    tagMeta: {
      "期中错别字": { active: true, ts: baseTs },
      "酶学": { active: true, ts: baseTs },
    },
  };
  const remoteStale = structuredClone(h.memory.records.q1);
  h.state.tagFilter = "期中错别字";
  h.state.exportDrawer.scope = "tag:期中错别字";

  const res = h.ctx.renameUserTag("期中错别字", "期中高频考点");
  assert.equal(res.ok, true);
  assert.equal(res.affected, 1);
  assert.equal(h.state.tagFilter, "期中高频考点");
  assert.equal(h.state.exportDrawer.scope, "tag:期中高频考点");
  assert.equal(h.syncCalls.length, 1);
  assert.equal(h.syncCalls[0].sync, "scheduled");
  assert.equal(h.memory.records.q1.tagMeta["期中错别字"].active, false);
  assert.equal(h.memory.records.q1.tagMeta["期中高频考点"].active, true);

  // Simulate cloud sync merge with stale remote device still having old tag active
  const merged = JSON.parse(JSON.stringify(syncMerge.mergeRecord(remoteStale, h.memory.records.q1)));
  assert.deepEqual(merged.tags, ["期中高频考点", "酶学"], "Renamed old tag must NOT be resurrected by stale remote sync");
  assert.equal(merged.tagMeta["期中错别字"].active, false);
}

// 4. Test mergeUserTags + LWW cloud sync round-trip
{
  const h = createTagWorkspaceHarness();
  const baseTs = Date.now() - 5000;
  h.memory.records.q1 = {
    status: "wrong",
    updatedAt: baseTs,
    tags: ["糖代谢A", "其他"],
    tagMeta: { "糖代谢A": { active: true, ts: baseTs }, "其他": { active: true, ts: baseTs } },
  };
  h.memory.records.q2 = {
    status: "correct",
    updatedAt: baseTs,
    tags: ["糖代谢A", "糖代谢难点"],
    tagMeta: { "糖代谢A": { active: true, ts: baseTs }, "糖代谢难点": { active: true, ts: baseTs } },
  };
  const remoteStaleQ1 = structuredClone(h.memory.records.q1);
  h.state.tagFilter = "糖代谢A";

  const res = h.ctx.mergeUserTags("糖代谢A", "糖代谢难点");
  assert.equal(res.ok, true);
  assert.equal(res.affected, 2);
  assert.equal(h.state.tagFilter, "糖代谢难点");
  assert.deepEqual([...h.memory.records.q1.tags], ["其他", "糖代谢难点"]);
  assert.deepEqual([...h.memory.records.q2.tags], ["糖代谢难点"]);

  const mergedQ1 = JSON.parse(JSON.stringify(syncMerge.mergeRecord(remoteStaleQ1, h.memory.records.q1)));
  assert.deepEqual(mergedQ1.tags, ["其他", "糖代谢难点"], "Merged source tag must stay tombstoned after LWW sync");
  assert.equal(mergedQ1.tagMeta["糖代谢A"].active, false);
}

// 5. Test deleteUserTag + LWW cloud sync round-trip
{
  const h = createTagWorkspaceHarness();
  const baseTs = Date.now() - 5000;
  h.memory.records.q1 = {
    status: "correct",
    updatedAt: baseTs,
    tags: ["过期考前", "保留标签"],
    tagMeta: { "过期考前": { active: true, ts: baseTs }, "保留标签": { active: true, ts: baseTs } },
  };
  const remoteStale = structuredClone(h.memory.records.q1);
  h.state.tagFilter = "过期考前";
  h.state.exportDrawer.scope = "tag:过期考前";

  const res = h.ctx.deleteUserTag("过期考前");
  assert.equal(res.ok, true);
  assert.equal(res.affected, 1);
  assert.equal(h.state.tagFilter, "");
  assert.equal(h.state.exportDrawer.scope, "notes");

  const merged = JSON.parse(JSON.stringify(syncMerge.mergeRecord(remoteStale, h.memory.records.q1)));
  assert.deepEqual(merged.tags, ["保留标签"], "Deleted tag must NOT be resurrected after LWW sync");
  assert.equal(merged.tagMeta["过期考前"].active, false);
}

// 6. Test bulkApplyTagToList enforcing 10-tag cap and reporting skippedCap
{
  const h = createTagWorkspaceHarness();
  const baseTs = Date.now() - 2000;
  const fullTags = Array.from({ length: 10 }, (_, i) => `T${i + 1}`);
  const fullMeta = Object.fromEntries(fullTags.map(t => [t, { active: true, ts: baseTs }]));
  h.memory.records.q1 = { status: "unseen", updatedAt: baseTs, tags: fullTags, tagMeta: fullMeta };
  h.memory.records.q2 = { status: "unseen", updatedAt: baseTs, tags: ["冲刺集"], tagMeta: { "冲刺集": { active: true, ts: baseTs } } };

  const res = h.ctx.bulkApplyTagToList(h.QUESTIONS, "  冲刺集  ");
  assert.equal(res.ok, true);
  assert.equal(res.tag, "冲刺集");
  assert.equal(res.addedCount, 2, "q3 and q4 should receive the new tag");
  assert.equal(res.alreadyCount, 1, "q2 already had the tag");
  assert.equal(res.skippedCap, 1, "q1 at 10-tag cap must be skipped");
  assert.equal(h.memory.records.q1.tags.length, 10, "q1 must remain capped at 10 tags");
  assert.ok(h.memory.records.q3.tags.includes("冲刺集"));
  assert.ok(h.memory.records.q4.tags.includes("冲刺集"));
  assert.ok(h.toasts.at(-1).includes("1 题已达 10 标签上限"), "Toast must report skippedCap count");
}

// 7. Test collectStudySetSummaries excluding outOfScope/poop and computing accurate stats
{
  const h = createTagWorkspaceHarness();
  const now = 200000;
  h.memory.records.q1 = { status: "correct", tags: ["期中"], nextReviewAt: 150000 }; // done, good, due
  h.memory.records.q2 = { status: "wrong", tags: ["期中"], nextReviewAt: 250000 };   // done, bad, not due
  h.memory.records.q3 = { status: "unseen", tags: ["期中"], outOfScope: true };      // excluded!
  h.memory.records.q4 = { status: "unseen", tags: ["期中"], poop: false };           // unseen, active

  const summaries = h.ctx.collectStudySetSummaries(now);
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].tag, "期中");
  assert.equal(summaries[0].total, 3, "Excluded question q3 must not be counted");
  assert.equal(summaries[0].done, 2);
  assert.equal(summaries[0].acc, 50);
  assert.equal(summaries[0].due, 1);
}

// 8. Test extended Study Export scopes (tag:<name> and sharedSet)
{
  const h = createTagWorkspaceHarness();
  h.memory.records.q1 = { status: "correct", tags: ["易错/重点"], note: "笔记1" };
  h.memory.records.q2 = { status: "wrong", tags: ["易错/重点"], outOfScope: true };
  h.memory.records.q3 = { status: "correct", tags: ["其他"] };
  h.state.sharedSet = { title: "周测/题单", ids: ["q1", "q2", "q3"], active: true };

  const tagSrc = h.ctx.getExportScopeSource("tag:易错/重点");
  assert.equal(tagSrc.scope, "tag:易错/重点");
  assert.deepEqual(tagSrc.active.map(q => q.id), ["q1"]);
  assert.ok(!tagSrc.fileTag.includes("/"), "fileTag must sanitize filesystem slashes");

  const sharedSrc = h.ctx.getExportScopeSource("sharedSet");
  assert.equal(sharedSrc.scope, "sharedSet");
  assert.deepEqual(sharedSrc.active.map(q => q.id), ["q1", "q3"]);
  assert.ok(!sharedSrc.fileTag.includes("/"), "sharedSet fileTag must sanitize slashes");
}

console.log("OK: 5 course HTML IDs, LWW rename/merge/delete sync round-trips, bulk-tag 10-tag cap, study-set summaries, and tag/sharedSet export scopes verified");
