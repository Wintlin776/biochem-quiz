import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createMockD1 } from "./_lib/mock-d1.mjs";
import {
  consumeRateLimit,
  ensureRateLimitsTable,
  peekRateLimit,
  runAuthPreflight,
} from "../functions/_lib/accounts.js";
import * as adminFn from "../functions/api/admin.js";
import * as aiFn from "../functions/api/ai.js";
import * as applyFn from "../functions/api/passphrase-apply.js";
import * as reactionsFn from "../functions/api/reactions.js";
import * as syncFn from "../functions/api/sync.js";

function makeDb({ bindOnly = false } = {}) {
  const { sql, db: baseDb } = createMockD1();
  const preparedSql = [];
  const db = {
    ...baseDb,
    prepare(text) {
      preparedSql.push(text);
      const stmt = baseDb.prepare(text);
      return bindOnly ? { bind: stmt.bind } : stmt;
    },
  };
  return { sql, db, preparedSql };
}

function hasRateLimitsTableAndIndex(sql) {
  const tbl = sql.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='rate_limits'").get();
  const idx = sql.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='rate_limits_expires'").get();
  return Boolean(tbl && idx);
}

// 1. Admin endpoint: 17 failed attempts against DB without rate_limits -> creates table & returns 429 from attempt 16
{
  const { sql, db } = makeDb();
  sql.exec("DROP TABLE IF EXISTS rate_limits;");
  assert.equal(hasRateLimitsTableAndIndex(sql), false);

  const env = { SYNC_DB: db };
  const statuses = [];
  let retryAfter16 = null;
  for (let i = 1; i <= 17; i++) {
    const req = new Request("https://biochem-quiz-alo.pages.dev/api/admin", {
      method: "GET",
      headers: {
        "CF-Connecting-IP": "198.51.100.10",
        "X-Sync-Key": `wrong-admin-pass-${i}`,
      },
    });
    const res = await adminFn.onRequestGet({ request: req, env });
    statuses.push(res.status);
    if (i === 16) retryAfter16 = res.headers.get("Retry-After");
  }

  assert.equal(hasRateLimitsTableAndIndex(sql), true, "rate_limits table and index should be auto-created");
  assert.deepEqual(statuses.slice(0, 15), Array(15).fill(403));
  assert.deepEqual(statuses.slice(15), [429, 429]);
  assert(Number(retryAfter16) >= 1, "429 response should include Retry-After header");
  const adminBypassed = !statuses.includes(429) && !statuses.includes(503) && statuses.every(s => s === 403);
  assert.equal(adminBypassed, false);
  sql.close();
}

// 2. AI endpoint: 5 failed attempts with AI_AUTH_FAIL_LIMIT=2 against DB without rate_limits -> 429 from attempt 3
//    Also tests bindOnly D1 mock (matching test-ai.mjs / test-sync.mjs).
{
  const { sql, db } = makeDb({ bindOnly: true });
  sql.exec("DROP TABLE IF EXISTS rate_limits;");
  assert.equal(hasRateLimitsTableAndIndex(sql), false);

  const env = {
    SYNC_DB: db,
    GEMINI_API_KEY: "mock-key",
    AI_AUTH_FAIL_LIMIT: "2",
  };
  const statuses = [];
  let retryAfter3 = null;
  for (let i = 1; i <= 5; i++) {
    const req = new Request("https://biochem-quiz-alo.pages.dev/api/ai", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.20",
        "X-Sync-Key": `wrong-ai-pass-${i}`,
      },
      body: JSON.stringify({ prompt: "hi", question: { stem: "s" } }),
    });
    const res = await aiFn.onRequestPost({ request: req, env, waitUntil: p => p });
    statuses.push(res.status);
    if (i === 3) retryAfter3 = res.headers.get("Retry-After");
  }

  assert.equal(hasRateLimitsTableAndIndex(sql), true, "rate_limits table and index should be auto-created by /api/ai");
  assert.deepEqual(statuses, [403, 403, 429, 429, 429]);
  assert(Number(retryAfter3) >= 1, "429 response should include Retry-After header");
  const aiBypassed = !statuses.includes(429) && !statuses.includes(503) && statuses.every(s => s === 403);
  assert.equal(aiBypassed, false);
  sql.close();
}

// 3. Other endpoints (/api/sync, /api/reactions, /api/passphrase-apply) also auto-create rate_limits and enforce 429
{
  // /api/sync
  const { sql, db } = makeDb({ bindOnly: true });
  sql.exec("DROP TABLE IF EXISTS rate_limits;");
  const env = { SYNC_DB: db, SYNC_AUTH_FAIL_LIMIT: "2" };
  const syncStatuses = [];
  for (let i = 1; i <= 3; i++) {
    const req = new Request("https://biochem-quiz-alo.pages.dev/api/sync", {
      method: "GET",
      headers: { "CF-Connecting-IP": "198.51.100.30", "X-Sync-Key": `unknown-sync-${i}` },
    });
    syncStatuses.push((await syncFn.onRequestGet({ request: req, env })).status);
  }
  assert.equal(hasRateLimitsTableAndIndex(sql), true);
  assert.deepEqual(syncStatuses, [403, 403, 429]);
  sql.close();
}

{
  // /api/reactions
  const { sql, db } = makeDb();
  sql.exec("DROP TABLE IF EXISTS rate_limits;");
  const env = { SYNC_DB: db, REACTIONS_GET_IP_RPM: "2" };
  const reactStatuses = [];
  for (let i = 1; i <= 3; i++) {
    const req = new Request("https://biochem-quiz-alo.pages.dev/api/reactions", {
      method: "GET",
      headers: { "CF-Connecting-IP": "198.51.100.40" },
    });
    reactStatuses.push((await reactionsFn.onRequestGet({ request: req, env })).status);
  }
  assert.equal(hasRateLimitsTableAndIndex(sql), true);
  assert.deepEqual(reactStatuses, [200, 200, 429]);
  sql.close();
}

{
  // /api/passphrase-apply
  const { sql, db } = makeDb();
  sql.exec("DROP TABLE IF EXISTS rate_limits;");
  const env = { SYNC_DB: db, APPLY_IP_HOUR_LIMIT: "2" };
  const applyStatuses = [];
  for (let i = 1; i <= 3; i++) {
    const req = new Request("https://biochem-quiz-alo.pages.dev/api/passphrase-apply", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.50" },
      body: JSON.stringify({ label: `User ${i}`, passphrase: `apply-pass-${i}-1234` }),
    });
    applyStatuses.push((await applyFn.onRequestPost({ request: req, env, waitUntil: p => p })).status);
  }
  assert.equal(hasRateLimitsTableAndIndex(sql), true);
  assert.deepEqual(applyStatuses, [201, 201, 429]);
  sql.close();
}

// 4. Zero DDL overhead on normal requests when rate_limits already exists
{
  const { sql, db, preparedSql } = makeDb();
  const now = Date.now();
  await peekRateLimit(db, "normal:peek", 5, now);
  await consumeRateLimit(db, "normal:consume", 5, now + 60_000, now);
  const ddlCalls = preparedSql.filter(s => /CREATE\s+(TABLE|INDEX)/i.test(s));
  assert.equal(ddlCalls.length, 0, "Normal path must not execute any DDL statements");

  // Also verify peekRateLimit auto-creates if missing
  sql.exec("DROP TABLE IF EXISTS rate_limits;");
  preparedSql.length = 0;
  const peeked = await peekRateLimit(db, "lazy:peek", 5, now);
  assert.equal(peeked.allowed, true);
  assert.equal(hasRateLimitsTableAndIndex(sql), true);
  assert.equal(preparedSql.filter(s => /CREATE\s+(TABLE|INDEX)/i.test(s)).length, 2);
  sql.close();
}

// 5. Fail-closed HTTP 503 + single-retry guard + structured error logging when DDL or retry fails
{
  const logs = [];
  const origConsoleError = console.error;
  console.error = (...args) => logs.push(args.join(" "));

  try {
    // Case A: Read-only DB where table is missing and CREATE TABLE fails
    let ddlAttempts = 0;
    let queryAttempts = 0;
    const readOnlyDb = {
      prepare(text) {
        if (/CREATE\s+(TABLE|INDEX)/i.test(text)) {
          ddlAttempts++;
          return {
            run: async () => { throw new Error("SQLITE_READONLY: attempt to write a readonly database"); },
            bind: () => ({ run: async () => { throw new Error("SQLITE_READONLY: attempt to write a readonly database"); } }),
          };
        }
        queryAttempts++;
        throw new Error("no such table: rate_limits");
      },
    };

    const now = Date.now();
    await assert.rejects(
      () => peekRateLimit(readOnlyDb, "ro:peek", 5, now),
      err => err?.status === 503 && err?.code === "rate_limit_unavailable"
    );
    assert.equal(queryAttempts, 1, "Should not retry query if ensureRateLimitsTable fails");
    assert.equal(ddlAttempts, 1, "Should attempt DDL only once");

    queryAttempts = 0;
    ddlAttempts = 0;
    await assert.rejects(
      () => consumeRateLimit(readOnlyDb, "ro:consume", 5, now + 60_000, now),
      err => err?.status === 503 && err?.code === "rate_limit_unavailable"
    );
    assert.equal(queryAttempts, 1);
    assert.equal(ddlAttempts, 1);

    // Case B: DDL succeeds (no-op) but table still missing -> retry depth capped at 1 (2 total query calls)
    let retryQueryAttempts = 0;
    let retryDdlAttempts = 0;
    const brokenDdlDb = {
      prepare(text) {
        if (/CREATE\s+(TABLE|INDEX)/i.test(text)) {
          retryDdlAttempts++;
          return { run: async () => ({ meta: {} }), bind: () => ({ run: async () => ({ meta: {} }) }) };
        }
        retryQueryAttempts++;
        throw new Error("no such table: rate_limits");
      },
    };
    await assert.rejects(
      () => consumeRateLimit(brokenDdlDb, "broken:ddl", 5, now + 60_000, now),
      err => err?.status === 503 && err?.code === "rate_limit_unavailable"
    );
    assert.equal(retryQueryAttempts, 2, "Must retry query at most once (initial + 1 retry)");
    assert.equal(retryDdlAttempts, 2, "Must run CREATE TABLE + CREATE INDEX once");

    // Verify structured JSON error logs were emitted
    const parsedLogs = logs.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    assert(parsedLogs.some(l => l.event === "rate_limit_table_init_failed" && l.op === "peek"));
    assert(parsedLogs.some(l => l.event === "rate_limit_table_init_failed" && l.op === "consume"));

    // Verify all 5 endpoints return HTTP 503 when rate_limits table creation fails
    const roEnv = { SYNC_DB: readOnlyDb, GEMINI_API_KEY: "mock-key" };

    const adminGet503 = await adminFn.onRequestGet({
      request: new Request("https://biochem-quiz-alo.pages.dev/api/admin", { method: "GET", headers: { "X-Sync-Key": "test-pass-123" } }),
      env: roEnv,
    });
    assert.equal(adminGet503.status, 503);

    const adminPost503 = await adminFn.onRequestPost({
      request: new Request("https://biochem-quiz-alo.pages.dev/api/admin", { method: "POST", headers: { "X-Sync-Key": "test-pass-123" }, body: "{}" }),
      env: roEnv,
    });
    assert.equal(adminPost503.status, 503);

    const adminPatch503 = await adminFn.onRequestPatch({
      request: new Request("https://biochem-quiz-alo.pages.dev/api/admin", { method: "PATCH", headers: { "X-Sync-Key": "test-pass-123" }, body: "{}" }),
      env: roEnv,
    });
    assert.equal(adminPatch503.status, 503);

    const adminDel503 = await adminFn.onRequestDelete({
      request: new Request("https://biochem-quiz-alo.pages.dev/api/admin", { method: "DELETE", headers: { "X-Sync-Key": "test-pass-123" }, body: "{}" }),
      env: roEnv,
    });
    assert.equal(adminDel503.status, 503);

    const aiPost503 = await aiFn.onRequestPost({
      request: new Request("https://biochem-quiz-alo.pages.dev/api/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Sync-Key": "test-pass-123" },
        body: JSON.stringify({ prompt: "hi", question: { stem: "s" } }),
      }),
      env: roEnv,
      waitUntil: p => p,
    });
    assert.equal(aiPost503.status, 503);

    const syncGet503 = await syncFn.onRequestGet({
      request: new Request("https://biochem-quiz-alo.pages.dev/api/sync", { method: "GET", headers: { "X-Sync-Key": "test-pass-123" } }),
      env: roEnv,
    });
    assert.equal(syncGet503.status, 503);

    const reactGet503 = await reactionsFn.onRequestGet({
      request: new Request("https://biochem-quiz-alo.pages.dev/api/reactions", { method: "GET" }),
      env: roEnv,
    });
    assert.equal(reactGet503.status, 503);

    const reactPost503 = await reactionsFn.onRequestPost({
      request: new Request("https://biochem-quiz-alo.pages.dev/api/reactions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Sync-Key": "test-pass-123" },
        body: JSON.stringify({ course: "biochem", thumbsDown: 1 }),
      }),
      env: roEnv,
    });
    assert.equal(reactPost503.status, 503);

    const applyPost503 = await applyFn.onRequestPost({
      request: new Request("https://biochem-quiz-alo.pages.dev/api/passphrase-apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: "Test", passphrase: "apply-pass-1234" }),
      }),
      env: roEnv,
      waitUntil: p => p,
    });
    assert.equal(applyPost503.status, 503);

    // Direct ensureRateLimitsTable works cleanly on fresh DB
    const fresh = new DatabaseSync(":memory:");
    const freshDb = { prepare: t => ({ run: async () => ({ meta: fresh.prepare(t).run() }) }) };
    await ensureRateLimitsTable(freshDb);
    assert.equal(hasRateLimitsTableAndIndex(fresh), true);
    fresh.close();
  } finally {
    console.error = origConsoleError;
  }
}

// 6. Direct runAuthPreflight unit tests & 429 response contract across all four authenticated endpoints
{
  const { sql, db } = makeDb();
  const req = new Request("https://biochem-quiz-alo.pages.dev/api/sync", {
    method: "GET",
    headers: {
      "Origin": "https://biochem-quiz-alo.pages.dev",
      "CF-Connecting-IP": "198.51.100.60",
      "X-Sync-Key": "valid-preflight-key",
    },
  });

  // Batched preflight with extraBatchQueries
  const res1 = await runAuthPreflight({
    request: req,
    db,
    nowMs: 1_700_000_000_000,
    ipBucketPrefix: "unit:ip",
    authFailBucketPrefix: "unit:authfail",
    ipRpmLimit: 2,
    authFailLimit: 2,
    methods: "GET, PUT, OPTIONS",
    extraBatchQueries: ({ db: d }) => [d.prepare("SELECT 42 AS answer").bind()],
  });
  assert.equal(res1.errorResponse, null);
  assert.equal(res1.hasValidKeyFormat, true);
  assert.equal(res1.hasPrefetchedAccount, true);
  assert.equal(res1.account, null);
  assert.equal(res1.nowMs, 1_700_000_000_000);
  assert.equal(res1.ipHash.length, 24);
  assert.equal(res1.keyHash.length, 64);
  assert.equal(res1.extraResults[0]?.results?.[0]?.answer, 42);
  assert.equal(typeof res1.noteAuthFailure, "function");

  // Missing-column fallback invokes onMissingColumn and falls back to sequential rate limits
  let missingColHandled = 0;
  const missingColDb = {
    ...db,
    async batch() {
      throw new Error("no such column: record_count");
    },
  };
  const res2 = await runAuthPreflight({
    request: req,
    db: missingColDb,
    nowMs: 1_700_000_000_000,
    ipBucketPrefix: "unit:ip",
    authFailBucketPrefix: "unit:authfail",
    ipRpmLimit: 2,
    authFailLimit: 2,
    methods: "GET, PUT, OPTIONS",
    onMissingColumn: async () => { missingColHandled++; },
  });
  assert.equal(missingColHandled, 1);
  assert.equal(res2.errorResponse, null);
  assert.equal(res2.hasPrefetchedAccount, false);
  assert.deepEqual(res2.extraResults, []);

  // Third request exceeds ipRpmLimit=2 -> 429 without retryAfter by default
  const res3 = await runAuthPreflight({
    request: req,
    db,
    nowMs: 1_700_000_000_000,
    ipBucketPrefix: "unit:ip",
    authFailBucketPrefix: "unit:authfail",
    ipRpmLimit: 2,
    authFailLimit: 2,
    methods: "GET, PUT, OPTIONS",
    ipLimitMessage: sec => `custom-ip-limit:${sec}`,
  });
  assert.equal(res3.errorResponse.status, 429);
  assert.equal(res3.errorResponse.headers.get("Retry-After"), "60");
  assert.equal(res3.errorResponse.headers.get("Access-Control-Allow-Methods"), "GET, PUT, OPTIONS");
  assert.equal(res3.errorResponse.headers.get("Access-Control-Allow-Origin"), "https://biochem-quiz-alo.pages.dev");
  const body3 = await res3.errorResponse.json();
  assert.deepEqual(body3, { error: "custom-ip-limit:60", code: "rate_limited" });
  assert.equal(Object.hasOwn(body3, "retryAfter"), false);

  // includeRetryAfterBody: true preserves retryAfter + custom extraHeaders
  const res4 = await runAuthPreflight({
    request: req,
    db,
    nowMs: 1_700_000_000_000,
    ipBucketPrefix: "unit:ip",
    authFailBucketPrefix: "unit:authfail",
    ipRpmLimit: 2,
    authFailLimit: 2,
    methods: "POST, OPTIONS",
    extraHeaders: { "Access-Control-Expose-Headers": "Retry-After, X-RateLimit-Limit-Minute" },
    includeRetryAfterBody: true,
    ipLimitMessage: sec => `ai-ip-limit:${sec}`,
  });
  assert.equal(res4.errorResponse.status, 429);
  assert.equal(res4.errorResponse.headers.get("Retry-After"), "60");
  assert.equal(res4.errorResponse.headers.get("Access-Control-Expose-Headers"), "Retry-After, X-RateLimit-Limit-Minute");
  const body4 = await res4.errorResponse.json();
  assert.deepEqual(body4, { error: "ai-ip-limit:60", code: "rate_limited", retryAfter: 60 });

  // Verify 429 body shape across all 4 real endpoints (/api/ai includes retryAfter; sync/reactions/admin omit it)
  const aiEnv = { SYNC_DB: db, GEMINI_API_KEY: "mock-key", AI_IP_RPM_LIMIT: "1" };
  const makeAiReq = () => new Request("https://biochem-quiz-alo.pages.dev/api/ai", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.61", "X-Sync-Key": "test-sync-key-1" },
    body: JSON.stringify({ prompt: "hi", question: { stem: "s" } }),
  });
  await aiFn.onRequestPost({ request: makeAiReq(), env: aiEnv, waitUntil: p => p });
  const ai429 = await aiFn.onRequestPost({ request: makeAiReq(), env: aiEnv, waitUntil: p => p });
  assert.equal(ai429.status, 429);
  assert(ai429.headers.get("Access-Control-Expose-Headers").includes("X-RateLimit-Limit-Minute"));
  const ai429Body = await ai429.json();
  assert.equal(ai429Body.code, "rate_limited");
  assert.equal(typeof ai429Body.retryAfter, "number");

  const syncEnv = { SYNC_DB: db, SYNC_IP_RPM_LIMIT: "1" };
  const makeSyncReq = () => new Request("https://biochem-quiz-alo.pages.dev/api/sync", {
    method: "GET",
    headers: { "CF-Connecting-IP": "198.51.100.62", "X-Sync-Key": "test-sync-key-1" },
  });
  await syncFn.onRequestGet({ request: makeSyncReq(), env: syncEnv });
  const sync429 = await syncFn.onRequestGet({ request: makeSyncReq(), env: syncEnv });
  assert.equal(sync429.status, 429);
  assert.equal(sync429.headers.get("Access-Control-Allow-Methods"), "GET, PUT, OPTIONS");
  const sync429Body = await sync429.json();
  assert.equal(sync429Body.code, "rate_limited");
  assert.equal(Object.hasOwn(sync429Body, "retryAfter"), false);

  const reactEnv = { SYNC_DB: db, REACTIONS_POST_IP_RPM: "1" };
  const makeReactReq = () => new Request("https://biochem-quiz-alo.pages.dev/api/reactions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.63", "X-Sync-Key": "test-sync-key-1" },
    body: JSON.stringify({ course: "biochem", thumbsDown: 1 }),
  });
  await reactionsFn.onRequestPost({ request: makeReactReq(), env: reactEnv });
  const react429 = await reactionsFn.onRequestPost({ request: makeReactReq(), env: reactEnv });
  assert.equal(react429.status, 429);
  assert.equal(react429.headers.get("Access-Control-Allow-Methods"), "GET, POST, OPTIONS");
  const react429Body = await react429.json();
  assert.equal(react429Body.code, "rate_limited");
  assert.equal(Object.hasOwn(react429Body, "retryAfter"), false);

  sql.close();
}

console.log("OK: rate_limits auto-creation, single-retry guard, zero normal-path DDL overhead, unified helpers, and fail-closed HTTP 503 across all endpoints");
