import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import syncMergeEsm from "../sync-merge.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const appSrc = readFileSync(path.join(repoRoot, "app.js"), "utf8");
const syncMergeSrc = readFileSync(path.join(repoRoot, "sync-merge.js"), "utf8");
const loaderSrc = readFileSync(path.join(repoRoot, "course-loader.js"), "utf8");

function extractFnBySig(src, sig) {
  const start = src.indexOf(sig);
  assert(start >= 0, `Could not find ${sig}`);
  const braceStart = src.indexOf("{", start);
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let escaped = false;
  for (let i = braceStart; i < src.length; i++) {
    const ch = src[i];
    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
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
    if (ch === "/" && src[i + 1] === "/") {
      inLineComment = true;
      i++;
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
  throw new Error(`Unclosed ${sig}`);
}

function extractFunctionSource(src, name) {
  return extractFnBySig(src, `function ${name}(`);
}

function extractAsyncFunctionSource(src, name) {
  return extractFnBySig(src, `async function ${name}(`);
}

// 1. Verify all 5 course HTML files include the required permalink, tag, and study-set DOM IDs
{
  const coursePages = [
    "biochem.html",
    "anatomy/index.html",
    "histology/index.html",
    "immunology/index.html",
    "mayuan/index.html",
  ];
  const requiredIds = [
    "sharedSetBanner",
    "sharedSetTitle",
    "sharedSetMeta",
    "btnSharedSetPractice",
    "btnSharedSetExam",
    "btnSharedSetSaveTag",
    "btnSharedSetDismiss",
    "tagFilterSelect",
    "btnShareSet",
    "btnCopyLink",
    "btnTagPopover",
    "qCustomTagsRow",
    "qCustomTagsList",
    "tagPopover",
    "tagInput",
    "btnTagAddConfirm",
    "tagSuggestions",
  ];
  for (const page of coursePages) {
    const html = readFileSync(path.join(repoRoot, page), "utf8");
    for (const id of requiredIds) {
      assert(html.includes(`id="${id}"`), `${page} must include id="${id}"`);
    }
  }
}

// 2. Verify course-loader.js query chapter prediction (?ch=, ?q=chN-, ?q=mockN-, fallback)
{
  async function testLoaderPrediction(search, savedSession) {
    const fetchedUrls = [];
    const ctx = {
      window: {},
      document: { head: { appendChild() {} }, createElement() { return {}; } },
      location: { protocol: "https:", search },
      URLSearchParams,
      localStorage: {
        getItem() {
          return savedSession ? JSON.stringify({ lastSession: savedSession }) : null;
        },
      },
      setTimeout,
      clearTimeout,
      fetch: async url => {
        fetchedUrls.push(url);
        if (url.includes("manifest.json")) {
          return {
            ok: true,
            json: async () => ({
              meta: { title: "Test" },
              chapters: [
                { chapter: 1, title: "Ch 1" },
                { chapter: 5, title: "Ch 5" },
                { chapter: 12, title: "Ch 12" },
                { chapter: 22, title: "Mock 2" },
              ],
            }),
          };
        }
        return { ok: true, json: async () => [] };
      },
    };
    vm.createContext(ctx);
    vm.runInContext(loaderSrc, ctx, { filename: "course-loader.js" });
    const loader = ctx.window.CourseLoader.createLoader({
      storageKey: "test_mem",
      globalKey: "TEST_DATA",
    });
    await loader.loadInitial();
    return fetchedUrls;
  }

  const urlsCh = await testLoaderPrediction("?q=ana-c1613e2681-0&ch=5", { chapter: 1 });
  assert(urlsCh.some(u => u.includes("ch05.json")), "Explicit ?ch=5 should load shard ch05 first");

  const urlsPrefix = await testLoaderPrediction("?q=ch12-a1-03", { chapter: 1 });
  assert(urlsPrefix.some(u => u.includes("ch12.json")), "?q=ch12-... should predict shard ch12 first");

  const urlsMock = await testLoaderPrediction("?q=mock2-a1-01", { chapter: 1 });
  assert(urlsMock.some(u => u.includes("ch22.json")), "?q=mock2-... should predict shard ch22 first");

  const urlsFallback = await testLoaderPrediction("?q=intro-mcq-001", { chapter: 5 });
  assert(urlsFallback.some(u => u.includes("ch05.json")), "Non-numeric ?q= without ch should fall back to saved chapter");
}

// 3. Verify shared sync-merge.js in both browser-global (classic script) and ESM-import modes
{
  const browserCtx = {
    Object,
    Array,
    Map,
    Set,
    Number,
    Boolean,
    Math,
  };
  browserCtx.globalThis = browserCtx;
  browserCtx.self = browserCtx;
  vm.createContext(browserCtx);
  vm.runInContext(syncMergeSrc, browserCtx, { filename: "sync-merge.js" });

  const browserApi = browserCtx.SyncMerge;
  assert.ok(browserApi && typeof browserApi === "object", "Browser global SyncMerge must be registered");
  assert.ok(syncMergeEsm && typeof syncMergeEsm === "object", "ESM default import of sync-merge.js must resolve");
  assert.equal(browserApi.MAX_TAGS_PER_QUESTION, 10);
  assert.equal(browserApi.MAX_TAG_LENGTH, 24);
  assert.equal(syncMergeEsm.MAX_TAGS_PER_QUESTION, 10);
  assert.equal(syncMergeEsm.MAX_TAG_LENGTH, 24);

  // Tag normalization & prototype-pollution guard
  for (const api of [browserApi, syncMergeEsm]) {
    assert.equal(api.normalizeTagName("  Midterm   Review  "), "Midterm Review");
    assert.equal(api.normalizeTagName("toString"), "");
    assert.equal(api.normalizeTagName("constructor"), "");
    assert.equal(api.normalizeTagName("a".repeat(40)).length, 24);
  }

  const recA = {
    updatedAt: 1000,
    attempts: 2,
    wrongCount: 1,
    note: "Keep this note on tie",
    tags: ["Midterm", "RemovedLater"],
    tagMeta: {
      Midterm: { active: true, ts: 1000 },
      RemovedLater: { active: true, ts: 900 },
    },
  };
  const recB = {
    updatedAt: 1500,
    attempts: 1,
    wrongCount: 2,
    note: "Updated note",
    tags: ["Enzymes"],
    tagMeta: {
      Enzymes: { active: true, ts: 1500 },
      RemovedLater: { active: false, ts: 1400 },
    },
  };

  const toPlain = x => JSON.parse(JSON.stringify(x));
  const browserMerged = toPlain(browserApi.mergeRecord(recA, recB));
  const esmMerged = toPlain(syncMergeEsm.mergeRecord(recA, recB));
  assert.deepEqual(browserMerged.tags, ["Enzymes", "Midterm"]);
  assert.deepEqual(esmMerged, browserMerged);
  assert.equal(browserMerged.tagMeta.RemovedLater.active, false);
  assert.equal(browserMerged.attempts, 2);
  assert.equal(browserMerged.wrongCount, 2);

  // Commutativity check
  const browserRev = toPlain(browserApi.mergeRecord(recB, recA));
  assert.deepEqual(browserRev.tags, browserMerged.tags);
  assert.deepEqual(browserRev.tagMeta, browserMerged.tagMeta);

  // Note preservation when timestamps tie and newer side has empty note
  const noteTie = toPlain(syncMergeEsm.mergeRecord(
    { updatedAt: 1000, note: "Important enzyme note" },
    { updatedAt: 1000, note: "   " }
  ));
  assert.equal(noteTie.note, "Important enzyme note");

  // 10-tag cap enforcement
  const manyA = { updatedAt: 100, tagMeta: {} };
  const manyB = { updatedAt: 200, tagMeta: {} };
  for (let i = 1; i <= 7; i++) manyA.tagMeta[`TagA${i}`] = { active: true, ts: 100 + i };
  for (let i = 1; i <= 7; i++) manyB.tagMeta[`TagB${i}`] = { active: true, ts: 200 + i };
  const cappedBrowser = toPlain(browserApi.mergeRecord(manyA, manyB));
  const cappedEsm = toPlain(syncMergeEsm.mergeRecord(manyA, manyB));
  assert.equal(cappedBrowser.tags.length, 10, "Merged active tags must be capped at 10");
  assert.deepEqual(cappedEsm, cappedBrowser);

  // mergeMemories & examHistory deduplication, pendingSelfGrade tie-break, 20-item cap
  const memA = {
    version: 1,
    updatedAt: 2000,
    prefsUpdatedAt: 1200,
    sessionUpdatedAt: 1800,
    records: { q1: recA },
    prefs: { theme: "dark" },
    lastSession: { chapter: 3 },
    examHistory: [
      { date: 5000, score: 80, pendingSelfGrade: 2 },
      { date: 3000, score: 75, pendingSelfGrade: 0 },
      ...Array.from({ length: 12 }, (_, i) => ({ date: 100 + i, score: 60 + i })),
    ],
  };
  const memB = {
    version: 1,
    updatedAt: 2500,
    prefsUpdatedAt: 1900,
    sessionUpdatedAt: 1100,
    records: { q1: recB, q2: { updatedAt: 2100, attempts: 1 } },
    prefs: { theme: "light" },
    lastSession: { chapter: 1 },
    examHistory: [
      { date: 5000, score: 92, pendingSelfGrade: 0, graded: true },
      { date: 4000, score: 88, pendingSelfGrade: 0 },
      ...Array.from({ length: 12 }, (_, i) => ({ date: 200 + i, score: 70 + i })),
    ],
  };

  const mergedMemBrowser = toPlain(browserApi.mergeMemories(memA, memB));
  const mergedMemEsm = toPlain(syncMergeEsm.mergeMemories(memA, memB));
  assert.deepEqual(mergedMemEsm, mergedMemBrowser);
  assert.equal(mergedMemEsm.updatedAt, 2500);
  assert.deepEqual(mergedMemEsm.prefs, { theme: "light" });
  assert.deepEqual(mergedMemEsm.lastSession, { chapter: 3 });
  assert.deepEqual(mergedMemEsm.records.q1.tags, ["Enzymes", "Midterm"]);
  assert.equal(mergedMemEsm.records.q2.attempts, 1);
  assert.equal(mergedMemEsm.examHistory.length, 20, "Merged examHistory must be capped at 20");
  assert.equal(mergedMemEsm.examHistory[0].date, 5000);
  assert.equal(mergedMemEsm.examHistory[0].score, 92, "Lower pendingSelfGrade entry should win examHistory dedup");
  assert.equal(mergedMemEsm.examHistory[0].pendingSelfGrade, 0);
  assert.equal(mergedMemEsm.examHistory[1].date, 4000);
  assert.equal(mergedMemEsm.examHistory[2].date, 3000);

  // Server minUpdatedAt floor option
  const floored = syncMergeEsm.mergeMemories(memA, memB, { minUpdatedAt: 9999 });
  assert.equal(floored.updatedAt, 9999);
}

// 4. Verify study-set codec (deflate-raw compressed + uncompressed fallback + malformed guards)
{
  const codecCtx = {
    MAX_STUDY_SET_IDS: 150,
    MAX_STUDY_SET_URL_CHARS: 4000,
    MAX_DECOMPRESSED_SET_BYTES: 262144,
    CompressionStream,
    DecompressionStream,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Set,
    Array,
    String,
    JSON,
    Error,
    btoa,
    atob,
  };
  vm.createContext(codecCtx);
  vm.runInContext(
    [
      extractFunctionSource(appSrc, "bytesToBase64Url"),
      extractFunctionSource(appSrc, "base64UrlToBytes"),
      extractAsyncFunctionSource(appSrc, "streamTransformBytes"),
      extractAsyncFunctionSource(appSrc, "encodeStudySetPayload"),
      extractAsyncFunctionSource(appSrc, "decodeStudySetPayload"),
    ].join("\n"),
    codecCtx,
    { filename: "study-set-codec.js" }
  );

  // Compressed round-trip with 150 IDs
  const ids150 = Array.from({ length: 150 }, (_, i) => `ch${(i % 20) + 1}-a1-${String(i + 1).padStart(2, "0")}`);
  const encoded = await codecCtx.encodeStudySetPayload("期中高频酶学 150 题", ids150);
  assert(encoded.startsWith("z."), "Should use deflate-raw compression when CompressionStream is available");
  assert(encoded.length < 3800, `150-ID compressed payload should stay well under 4000 chars (got ${encoded.length})`);
  const decoded = await codecCtx.decodeStudySetPayload(encoded);
  assert.equal(decoded.title, "期中高频酶学 150 题");
  assert.deepEqual(Array.from(decoded.ids), ids150);

  // Uncompressed fallback round-trip
  codecCtx.CompressionStream = undefined;
  const fallbackEnc = await codecCtx.encodeStudySetPayload("回退测试", ["ch1-a1-01", "ch1-a1-02"]);
  assert(fallbackEnc.startsWith("u."), "Should fall back to u. base64url when CompressionStream is absent");
  const fallbackDec = await codecCtx.decodeStudySetPayload(fallbackEnc);
  assert.equal(fallbackDec.title, "回退测试");
  assert.deepEqual(Array.from(fallbackDec.ids), ["ch1-a1-01", "ch1-a1-02"]);

  // Malformed payload rejection
  for (const bad of ["", "abc", "z.!!!not-base64!!!", "u.bm90LWpzb24", "x.AAAA", "z.AAAA"]) {
    await assert.rejects(
      () => codecCtx.decodeStudySetPayload(bad),
      `Malformed payload ${JSON.stringify(bad)} must reject cleanly`
    );
  }
}

console.log("OK: course HTML IDs, course-loader query shard prediction, client/server mergeRecord custom-tag LWW & cap, and study-set deflate-raw/fallback codec");
