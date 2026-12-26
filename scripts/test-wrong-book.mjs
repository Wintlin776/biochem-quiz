import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createSyncHandler } from "../functions/_lib/sync.js";
import { createMockDb } from "./_lib/mock-d1.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const appSrc = readFileSync(path.join(repoRoot, "app.js"), "utf8");
const syncSrc = readFileSync(path.join(repoRoot, "functions/_lib/sync.js"), "utf8");

function extractFunctionSource(src, name) {
  const sig = `function ${name}(`;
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
  throw new Error(`Unclosed function ${name}`);
}

// 1. Verify all 5 course HTML pages include all wrong-book DOM IDs
{
  const coursePages = [
    "biochem.html",
    "anatomy/index.html",
    "histology/index.html",
    "immunology/index.html",
    "mayuan/index.html",
  ];
  const requiredIds = [
    "wrongModeBar",
    "wrongStreakSelect",
    "errorCauseFilterSelect",
    "btnChronicFilter",
    "btnBatchWrongResolve",
    "btnBatchWrongReset",
    "qWrongStreakPill",
    "wrongDiagnosisPanel",
    "distractorHistoryRow",
    "distractorHistoryText",
    "errorCauseBar",
    "wrongBatchModal",
    "wrongBatchModalTitle",
    "wrongBatchModalDesc",
    "btnWrongBatchConfirm",
    "btnWrongBatchCancel",
  ];
  for (const page of coursePages) {
    const html = readFileSync(path.join(repoRoot, page), "utf8");
    for (const id of requiredIds) {
      assert(html.includes(`id="${id}"`), `${page} must include id="${id}"`);
    }
    for (const cause of ["概念混淆", "记忆遗忘", "审题失误", "机制推导"]) {
      assert(html.includes(`data-error-cause="${cause}"`), `${page} must include error cause chip "${cause}"`);
    }
  }
}

// 2. Verify isActiveWrong() multi-hit graduation logic & legacy compatibility
{
  const memory = { prefs: { wrongGraduateStreak: 2 } };
  const ctx = { memory, Number };
  vm.createContext(ctx);
  vm.runInContext(
    [
      extractFunctionSource(appSrc, "isBad"),
      extractFunctionSource(appSrc, "isFuzzy"),
      extractFunctionSource(appSrc, "isActiveWrong"),
    ].join("\n"),
    ctx
  );

  // Active wrong when wrong or fuzzy and not resolved
  assert.equal(ctx.isActiveWrong({ status: "wrong", wrongCount: 1, wrongResolved: false, wrongReviewStreak: 0 }), true);
  assert.equal(ctx.isActiveWrong({ status: "fuzzy", wrongCount: 0, wrongResolved: false, wrongReviewStreak: 0 }), true);

  // Answered right once when streak target is 2 -> stays active wrong
  assert.equal(ctx.isActiveWrong({ status: "correct", wrongCount: 1, wrongResolved: false, wrongReviewStreak: 1 }), true);

  // Answered right twice (or streak >= target) -> graduates
  assert.equal(ctx.isActiveWrong({ status: "correct", wrongCount: 1, wrongResolved: false, wrongReviewStreak: 2 }), false);
  assert.equal(ctx.isActiveWrong({ status: "correct", wrongCount: 1, wrongResolved: true, wrongReviewStreak: 1 }), false);

  // Changing target to 3 keeps streak 2 active; changing to 1 graduates streak 1
  memory.prefs.wrongGraduateStreak = 3;
  assert.equal(ctx.isActiveWrong({ status: "correct", wrongCount: 2, wrongResolved: false, wrongReviewStreak: 2 }), true);
  memory.prefs.wrongGraduateStreak = 1;
  assert.equal(ctx.isActiveWrong({ status: "correct", wrongCount: 2, wrongResolved: false, wrongReviewStreak: 1 }), false);

  // Legacy mastered record (wrongReviewStreak missing/0) stays resolved
  memory.prefs.wrongGraduateStreak = 2;
  assert.equal(ctx.isActiveWrong({ status: "correct", wrongCount: 2, wrongResolved: false }), false);
}

// 3. Verify client (app.js) and server (functions/_lib/sync.js) mergeRecord() equivalence & commutativity
{
  const clientCtx = {
    MAX_TAGS_PER_QUESTION: 10,
    MAX_TAG_LENGTH: 24,
    Object,
    Array,
    Set,
    Number,
    Boolean,
    Math,
    String,
  };
  vm.createContext(clientCtx);
  vm.runInContext(
    [
      extractFunctionSource(appSrc, "recTs"),
      extractFunctionSource(appSrc, "normalizeTagName"),
      extractFunctionSource(appSrc, "extractTagMeta"),
      extractFunctionSource(appSrc, "mergeTagMeta"),
      extractFunctionSource(appSrc, "mergeRecord"),
    ].join("\n"),
    clientCtx
  );

  const serverCtx = {
    MAX_TAGS_PER_QUESTION: 10,
    MAX_TAG_LENGTH: 24,
    Object,
    Array,
    Set,
    Number,
    Boolean,
    Math,
    String,
  };
  vm.createContext(serverCtx);
  vm.runInContext(
    [
      extractFunctionSource(syncSrc, "tsOf"),
      extractFunctionSource(syncSrc, "normalizeTagName"),
      extractFunctionSource(syncSrc, "extractTagMeta"),
      extractFunctionSource(syncSrc, "mergeTagMeta"),
      extractFunctionSource(syncSrc, "mergeRecord"),
    ].join("\n"),
    serverCtx
  );

  const toPlain = x => JSON.parse(JSON.stringify(x));

  const devA = {
    status: "wrong",
    attempts: 3,
    wrongCount: 3,
    wrongChoices: { B: 2, C: 1 },
    errorCause: "概念混淆",
    errorCauseUpdatedAt: 2000,
    wrongReviewStreak: 0,
    updatedAt: 2000,
  };
  const devB = {
    status: "correct",
    attempts: 4,
    wrongCount: 2,
    wrongChoices: { B: 1, D: 2 },
    errorCause: "记忆遗忘",
    errorCauseUpdatedAt: 1500,
    wrongReviewStreak: 1,
    updatedAt: 2500,
  };

  const cAB = toPlain(clientCtx.mergeRecord(devA, devB));
  const cBA = toPlain(clientCtx.mergeRecord(devB, devA));
  const sAB = toPlain(serverCtx.mergeRecord(devA, devB));
  const sBA = toPlain(serverCtx.mergeRecord(devB, devA));

  assert.deepEqual(cAB.wrongChoices, { B: 2, C: 1, D: 2 }, "wrongChoices must merge by per-key max");
  assert.equal(cAB.errorCause, "概念混淆", "newer errorCauseUpdatedAt must win even if other record has newer updatedAt");
  assert.equal(cAB.errorCauseUpdatedAt, 2000);
  assert.equal(cAB.wrongReviewStreak, 1, "wrongReviewStreak must come from newer timestamped record");

  assert.deepEqual(cBA.wrongChoices, cAB.wrongChoices, "client merge must be commutative for wrongChoices");
  assert.equal(cBA.errorCause, cAB.errorCause, "client merge must be commutative for errorCause");
  assert.equal(cBA.wrongReviewStreak, cAB.wrongReviewStreak, "client merge must be commutative for wrongReviewStreak");

  assert.deepEqual(sAB.wrongChoices, cAB.wrongChoices, "server & client wrongChoices must match");
  assert.equal(sAB.errorCause, cAB.errorCause, "server & client errorCause must match");
  assert.equal(sAB.errorCauseUpdatedAt, cAB.errorCauseUpdatedAt);
  assert.equal(sAB.wrongReviewStreak, cAB.wrongReviewStreak, "server & client wrongReviewStreak must match");
  assert.deepEqual(sBA, sAB, "server merge must be commutative");

  // Legacy record without diagnostic fields merges cleanly
  const legacy = { status: "wrong", attempts: 1, wrongCount: 1, updatedAt: 1000 };
  const mergedLegacy = toPlain(serverCtx.mergeRecord(legacy, devA));
  assert.deepEqual(mergedLegacy.wrongChoices, { B: 2, C: 1 });
  assert.equal(mergedLegacy.errorCause, "概念混淆");
}

// 4. End-to-end D1 sync handler test with concurrent offline wrong-book updates
{
  const schema = readFileSync(path.join(repoRoot, "scripts/d1-schema.sql"), "utf8");
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(schema);
  const db = createMockDb(sqlite);

  const handler = createSyncHandler({ course: "biochem", namespace: "sync" });
  const env = {
    SYNC_DB: db,
    ALLOW_NEW_SYNC_KEYS: "1",
    SYNC_AUTH_FAIL_LIMIT: "100",
  };
  const syncKey = "wrong-book-test-key-123";
  const headers = {
    "X-Sync-Key": syncKey,
    "Content-Type": "application/json",
    Origin: "https://biochem-quiz.pages.dev",
  };

  // Device 1 pushes wrongChoices B:2, C:1 + errorCause 概念混淆 at t=2000
  const put1 = await handler({
    request: new Request("https://biochem-quiz.pages.dev/api/sync", {
      method: "PUT",
      headers,
      body: JSON.stringify({
        data: {
          version: 1,
          updatedAt: 2000,
          prefsUpdatedAt: 2000,
          prefs: { wrongGraduateStreak: 2 },
          records: {
            "ch01-a1-14": {
              status: "wrong",
              attempts: 3,
              wrongCount: 3,
              wrongChoices: { B: 2, C: 1 },
              errorCause: "概念混淆",
              errorCauseUpdatedAt: 2000,
              wrongReviewStreak: 0,
              wrongResolved: false,
              updatedAt: 2000,
            },
          },
        },
      }),
    }),
    env,
  });
  assert.equal(put1.status, 200);

  // Device 2 pushes concurrent edit with C:2, older errorCause, and wrongReviewStreak: 1 at t=2600
  const put2 = await handler({
    request: new Request("https://biochem-quiz.pages.dev/api/sync", {
      method: "PUT",
      headers,
      body: JSON.stringify({
        data: {
          version: 1,
          updatedAt: 2600,
          prefsUpdatedAt: 1500,
          prefs: { wrongGraduateStreak: 3 },
          records: {
            "ch01-a1-14": {
              status: "correct",
              attempts: 4,
              wrongCount: 2,
              wrongChoices: { C: 2 },
              errorCause: "审题失误",
              errorCauseUpdatedAt: 1800,
              wrongReviewStreak: 1,
              wrongResolved: false,
              updatedAt: 2600,
            },
          },
        },
      }),
    }),
    env,
  });
  assert.equal(put2.status, 200);
  const res2 = await put2.json();
  const rec = res2.data.records["ch01-a1-14"];
  assert.deepEqual(rec.wrongChoices, { B: 2, C: 2 });
  assert.equal(rec.errorCause, "概念混淆");
  assert.equal(rec.errorCauseUpdatedAt, 2000);
  assert.equal(rec.wrongReviewStreak, 1);
  assert.equal(res2.data.prefs.wrongGraduateStreak, 2, "newer prefsUpdatedAt must preserve wrongGraduateStreak=2");
}

console.log("OK: wrong-book HTML IDs, multi-hit graduation logic, client/server mergeRecord equivalence, and D1 sync verified");
