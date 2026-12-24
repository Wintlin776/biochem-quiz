import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  onRequestGet,
  onRequestOptions,
  onRequestPost,
} from "../functions/api/reactions.js";
import * as adminFn from "../functions/api/admin.js";
import * as syncFn from "../functions/api/sync.js";
import * as histSyncFn from "../functions/histology/api/sync.js";

function sha256(str) {
  return createHash("sha256").update(str).digest("hex");
}

function makeDb(loadFullSchema = true) {
  const sql = new DatabaseSync(":memory:");
  if (loadFullSchema) {
    sql.exec(readFileSync(new URL("./d1-schema.sql", import.meta.url), "utf8"));
  } else {
    // Simulate a legacy production DB before course_reactions/user_reactions were created
    const schema = readFileSync(new URL("./d1-schema.sql", import.meta.url), "utf8")
      .replace(/CREATE TABLE IF NOT EXISTS course_reactions[\s\S]*?;/, "")
      .replace(/CREATE TABLE IF NOT EXISTS user_reactions[\s\S]*?;/, "");
    sql.exec(schema);
  }
  const RETURNS_ROWS_RE = /^\s*(?:SELECT|WITH|PRAGMA|EXPLAIN)\b|\bRETURNING\b/i;
  const db = {
    prepare(text) {
      const statement = sql.prepare(text);
      const returnsRows = RETURNS_ROWS_RE.test(text);
      return {
        bind(...args) {
          return {
            first: async () => statement.get(...args),
            all: async () => ({ results: statement.all(...args) }),
            run: async () => ({ meta: statement.run(...args) }),
            _batchExec: () => returnsRows
              ? { results: statement.all(...args), success: true, meta: { changes: 0 } }
              : { results: [], success: true, meta: statement.run(...args) },
          };
        },
        first: async () => statement.get(),
        all: async () => ({ results: statement.all() }),
        run: async () => ({ meta: statement.run() }),
        _batchExec: () => returnsRows
          ? { results: statement.all(), success: true, meta: { changes: 0 } }
          : { results: [], success: true, meta: statement.run() },
      };
    },
    async batch(items) {
      sql.exec("BEGIN");
      try {
        const out = [];
        for (const it of items) out.push(it._batchExec());
        sql.exec("COMMIT");
        return out;
      } catch (err) {
        sql.exec("ROLLBACK");
        throw err;
      }
    },
  };
  return { sql, db };
}

async function callGet(env, url = "/api/reactions", headers = {}) {
  const request = new Request(new URL(url, "https://quiz.test"), {
    method: "GET",
    headers,
  });
  const response = await onRequestGet({ env, request });
  const body = await response.json();
  return { ok: response.ok, status: response.status, headers: response.headers, body };
}

async function callPost(env, payload, key = "", headers = {}) {
  const reqHeaders = { "Content-Type": "application/json", ...headers };
  if (key !== null && key !== "") reqHeaders["X-Sync-Key"] = key;
  const request = new Request(new URL("/api/reactions", "https://quiz.test"), {
    method: "POST",
    headers: reqHeaders,
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  });
  const response = await onRequestPost({ env, request });
  const body = await response.json();
  return { ok: response.ok, status: response.status, headers: response.headers, body };
}

// 1. Self-healing table creation on legacy D1 DB without course_reactions table
{
  const { db } = makeDb(false);
  const env = { SYNC_DB: db };
  const res = await callGet(env);
  assert.equal(res.status, 200);
  assert.equal(res.body.courses.biochem.thumbsDown, 0);
  assert.equal(res.body.courses.anatomy.poop, 0);
}

// 2. Full schema test suite
const { sql, db } = makeDb(true);
const kv = new Map();
const adminKey = "admin-pass-1234";
const env = {
  SYNC_DB: db,
  SYNC_KV: { get: async k => kv.get(k) ?? null },
  ADMIN_PASSPHRASE_HASH: sha256(adminKey),
  SYNC_AUTH_FAIL_LIMIT: "40",
};

// Seed accounts: active user A, active user B, pending user, disabled user, legacy sync_users user, legacy KV user
const now = Date.now();
const userA = "member-alpha-01";
const userB = "member-beta-02";
const pendingUser = "pending-user-03";
const disabledUser = "disabled-user-04";
const legacySyncUser = "legacy-sync-05";
const legacyKvUser = "legacy-kv-06";

const insertAcct = sql.prepare(
  `INSERT INTO passphrase_accounts
   (key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled, created_at, updated_at)
   VALUES (?, ?, 'me****01', ?, 0, 1, 0, ?, ?)`
);
insertAcct.run(sha256(userA), "Alice", "active", now, now);
insertAcct.run(sha256(userB), "Bob", "active", now, now);
insertAcct.run(sha256(pendingUser), "Pending", "pending", now, now);
insertAcct.run(sha256(disabledUser), "Disabled", "disabled", now, now);

sql.prepare(
  "INSERT INTO sync_users (owner, rev, epoch, meta, token) VALUES (?, 1, 0, '{}', 'tok')"
).run(`histology:v1:${sha256(legacySyncUser)}`);
kv.set(`sync:v1:${sha256(legacyKvUser)}`, JSON.stringify({ records: {} }));

// OPTIONS preflight
{
  const req = new Request("https://quiz.test/api/reactions", {
    method: "OPTIONS",
    headers: { Origin: "https://biochem-quiz-alo.pages.dev" },
  });
  const res = await onRequestOptions({ request: req });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), "https://biochem-quiz-alo.pages.dev");
}

// Security headers & public GET without passphrase
{
  const res = await callGet(env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(res.headers.get("Referrer-Policy"), "no-referrer");
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  assert.equal(res.headers.get("Vary"), "Origin");
  assert.deepEqual(Object.keys(res.body.courses).sort(), [
    "anatomy", "biochem", "histology", "immunology", "mayuan"
  ]);
}

// Forbidden Origin blocked on GET & POST
{
  const badGet = await callGet(env, "/api/reactions", { Origin: "https://evil.example" });
  assert.equal(badGet.status, 403);
  assert.equal(badGet.body.code, "forbidden_origin");

  const badPost = await callPost(env, { course: "biochem", thumbsDown: 1 }, userA, { Origin: "https://evil.example" });
  assert.equal(badPost.status, 403);
  assert.equal(badPost.body.code, "forbidden_origin");
}

// Auth enforcement: unregistered, missing, pending, disabled all rejected
assert.equal((await callPost(env, { course: "biochem", thumbsDown: 1 }, "")).status, 401);
assert.equal((await callPost(env, { course: "biochem", thumbsDown: 1 }, "123")).status, 400);

const unreg = await callPost(env, { course: "biochem", thumbsDown: 1 }, "not-registered-999");
assert.equal(unreg.status, 403);
assert.equal(unreg.body.code, "unregistered_passphrase");

const pend = await callPost(env, { course: "biochem", thumbsDown: 1 }, pendingUser);
assert.equal(pend.status, 403);
assert.equal(pend.body.code, "passphrase_pending");

const dis = await callPost(env, { course: "biochem", thumbsDown: 1 }, disabledUser);
assert.equal(dis.status, 403);
assert.equal(dis.body.code, "account_disabled");

// Validation: invalid course, zero delta, negative delta, >50 delta
assert.equal((await callPost(env, { course: "unknown", thumbsDown: 1 }, userA)).status, 400);
assert.equal((await callPost(env, { course: "biochem", thumbsDown: 0, poop: 0 }, userA)).status, 400);
assert.equal((await callPost(env, { course: "biochem", thumbsDown: -1 }, userA)).status, 400);
assert.equal((await callPost(env, { course: "biochem", poop: 51 }, userA)).status, 400);
assert.equal((await callPost(env, "{bad-json", userA)).status, 400);

// Repeatable clicks from User A across multiple questions in biochem
const r1 = await callPost(env, { course: "biochem", thumbsDown: 3, poop: 2, questionId: "ch01-a1-001" }, userA);
assert.equal(r1.status, 200);
assert.equal(r1.body.thumbsDown, 3);
assert.equal(r1.body.poop, 2);

const r2 = await callPost(env, { course: "biochem", thumbsDown: 4, poop: 0, questionId: "ch02-a1-010" }, userA);
assert.equal(r2.status, 200);
assert.equal(r2.body.thumbsDown, 7);
assert.equal(r2.body.poop, 2);

// User B also vents on biochem -> accumulated globally
const r3 = await callPost(env, { course: "biochem", thumbsDown: 5, poop: 10, questionId: "ch05-mcq-003" }, userB);
assert.equal(r3.status, 200);
assert.equal(r3.body.thumbsDown, 12);
assert.equal(r3.body.poop, 12);

// Unmanaged legacy sync_users and KV keys are denied by default (fail closed)
const rLegacySyncDenied = await callPost(env, { course: "histology", poop: 6 }, legacySyncUser);
assert.equal(rLegacySyncDenied.status, 403);
assert.equal(rLegacySyncDenied.body.code, "unregistered_passphrase");

const rLegacyKvDenied = await callPost(env, { course: "immunology", thumbsDown: 2, poop: 3 }, legacyKvUser);
assert.equal(rLegacyKvDenied.status, 403);
assert.equal(rLegacyKvDenied.body.code, "unregistered_passphrase");

// Explicit opt-in (REACTIONS_ALLOW_UNMANAGED_KEYS=1) allows legacy sync_users / KV keys, while unknown keys remain blocked
const legacyEnv = { ...env, REACTIONS_ALLOW_UNMANAGED_KEYS: "1" };
const rLegacyUnknown = await callPost(legacyEnv, { course: "histology", poop: 1 }, "still-unknown-999");
assert.equal(rLegacyUnknown.status, 403);
assert.equal(rLegacyUnknown.body.code, "unregistered_passphrase");

const rLegacySync = await callPost(legacyEnv, { course: "histology", poop: 6 }, legacySyncUser);
assert.equal(rLegacySync.status, 200);
assert.equal(rLegacySync.body.poop, 6);

const rLegacyKv = await callPost(legacyEnv, { course: "immunology", thumbsDown: 2, poop: 3 }, legacyKvUser);
assert.equal(rLegacyKv.status, 200);
assert.equal(rLegacyKv.body.thumbsDown, 2);
assert.equal(rLegacyKv.body.poop, 3);

// Env-configured admin is allowed by default without REACTIONS_ALLOW_UNMANAGED_KEYS
const rAdmin = await callPost(env, { course: "anatomy", thumbsDown: 9, poop: 1 }, adminKey);
assert.equal(rAdmin.status, 200);
assert.equal(rAdmin.body.thumbsDown, 9);
assert.equal(rAdmin.body.poop, 1);

// Public GET reflects all accumulated totals across all courses
const allRes = await callGet(env);
assert.equal(allRes.status, 200);
assert.equal(allRes.body.courses.biochem.thumbsDown, 12);
assert.equal(allRes.body.courses.biochem.poop, 12);
assert.equal(allRes.body.courses.histology.thumbsDown, 0);
assert.equal(allRes.body.courses.histology.poop, 6);
assert.equal(allRes.body.courses.immunology.thumbsDown, 2);
assert.equal(allRes.body.courses.immunology.poop, 3);
assert.equal(allRes.body.courses.mayuan.thumbsDown, 0);
assert.equal(allRes.body.courses.mayuan.poop, 0);
assert.equal(allRes.body.courses.anatomy.thumbsDown, 9);
assert.equal(allRes.body.courses.anatomy.poop, 1);

// Per-course GET returns course fields + full courses map
const oneRes = await callGet(env, "/api/reactions?course=biochem");
assert.equal(oneRes.status, 200);
assert.equal(oneRes.body.course, "biochem");
assert.equal(oneRes.body.thumbsDown, 12);
assert.equal(oneRes.body.poop, 12);
assert.equal(oneRes.body.courses.anatomy.thumbsDown, 9);

// Invalid course query on GET -> 400
const badCourseGet = await callGet(env, "/api/reactions?course=bogus");
assert.equal(badCourseGet.status, 400);

// Admin dashboard API returns per-user reaction counts and course breakdowns
{
  const rA2 = await callPost(env, { course: "anatomy", thumbsDown: 2, poop: 1 }, userA);
  assert.equal(rA2.status, 200);

  const adminReq = new Request("https://quiz.test/api/admin", {
    method: "GET",
    headers: { "X-Sync-Key": adminKey },
  });
  const adminRes = await adminFn.onRequestGet({ env, request: adminReq });
  assert.equal(adminRes.status, 200);
  const adminJson = await adminRes.json();
  const alice = adminJson.accounts.find(a => a.label === "Alice");
  const bob = adminJson.accounts.find(a => a.label === "Bob");
  assert(alice, "Alice account present");
  assert(bob, "Bob account present");
  assert.equal(alice.ventThumbsDown, 9); // 3 + 4 (biochem) + 2 (anatomy)
  assert.equal(alice.ventPoop, 3);       // 2 (biochem) + 1 (anatomy)
  assert.deepEqual(alice.ventByCourse, {
    biochem: { thumbsDown: 7, poop: 2 },
    anatomy: { thumbsDown: 2, poop: 1 },
  });
  assert.equal(bob.ventThumbsDown, 5);
  assert.equal(bob.ventPoop, 10);
  assert.deepEqual(bob.ventByCourse, {
    biochem: { thumbsDown: 5, poop: 10 },
  });

  // Deleting a user with deleteSyncData cleans user_reactions while keeping global course_reactions
  const delReq = new Request("https://quiz.test/api/admin", {
    method: "DELETE",
    headers: { "Content-Type": "application/json", "X-Sync-Key": adminKey },
    body: JSON.stringify({ keyHash: sha256(userB), deleteSyncData: true }),
  });
  const delRes = await adminFn.onRequestDelete({ env, request: delReq });
  assert.equal(delRes.status, 200);
  assert.equal(
    sql.prepare("SELECT COUNT(*) AS n FROM user_reactions WHERE key_hash = ?").get(sha256(userB)).n,
    0
  );
  const afterDel = await callGet(env, "/api/reactions?course=biochem");
  assert.equal(afterDel.body.thumbsDown, 12);
  assert.equal(afterDel.body.poop, 12);

  // Deleting a synced member with default payload { keyHash } immediately revokes sync & reactions
  const userDel = "member-del-pass-2026";
  sql.prepare(
    `INSERT INTO passphrase_accounts (
      key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
      ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total,
      last_seen_at, last_ai_at, last_sync_at, created_at, updated_at
    ) VALUES (?, 'DelUser', 'de****26', 'active', 0, 1, 0, NULL, 0, 0, 0, 0, 0, 0, ?, ?)`
  ).run(sha256(userDel), now, now);

  const syncPutBefore = await syncFn.onRequestPut({
    env,
    request: new Request("https://quiz.test/api/sync", {
      method: "PUT",
      headers: { "Content-Type": "application/json", "X-Sync-Key": userDel },
      body: JSON.stringify({ records: { q1: { updatedAt: 1, status: "correct" } } }),
    }),
  });
  assert.equal(syncPutBefore.status, 200);

  const delUserRes = await adminFn.onRequestDelete({
    env,
    request: new Request("https://quiz.test/api/admin", {
      method: "DELETE",
      headers: { "Content-Type": "application/json", "X-Sync-Key": adminKey },
      body: JSON.stringify({ keyHash: sha256(userDel) }),
    }),
  });
  assert.equal(delUserRes.status, 200);

  const postReactAfterDel = await callPost(env, { course: "biochem", thumbsDown: 1 }, userDel);
  assert.equal(postReactAfterDel.status, 403);
  assert.equal(postReactAfterDel.body.code, "account_disabled");

  const getSyncAfterDel = await syncFn.onRequestGet({
    env,
    request: new Request("https://quiz.test/api/sync", {
      method: "GET",
      headers: { "X-Sync-Key": userDel },
    }),
  });
  assert.equal(getSyncAfterDel.status, 403);

  const putSyncAfterDel = await syncFn.onRequestPut({
    env,
    request: new Request("https://quiz.test/api/sync", {
      method: "PUT",
      headers: { "Content-Type": "application/json", "X-Sync-Key": userDel },
      body: JSON.stringify({ records: { q2: { updatedAt: 2 } } }),
    }),
  });
  assert.equal(putSyncAfterDel.status, 403);

  const putHistAfterDel = await histSyncFn.onRequestPut({
    env,
    request: new Request("https://quiz.test/histology/api/sync", {
      method: "PUT",
      headers: { "Content-Type": "application/json", "X-Sync-Key": userDel },
      body: JSON.stringify({ records: { h1: { updatedAt: 3 } } }),
    }),
  });
  assert.equal(putHistAfterDel.status, 403);
}

// Bounded JSON body enforcement on POST /api/reactions (413 before JSON.parse)
{
  const pad = "a".repeat(1024 * 1024);
  const bigBody = JSON.stringify({ course: "biochem", thumbsDown: 1, pad });
  const origJsonParse = JSON.parse;
  let parseCalls = 0;
  JSON.parse = (...args) => {
    parseCalls++;
    return origJsonParse(...args);
  };
  try {
    // 1 MiB body with Content-Length -> 413 + security headers
    const clReq = new Request("https://quiz.test/api/reactions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Sync-Key": userA,
        Origin: "https://biochem-quiz-alo.pages.dev",
        "Content-Length": String(Buffer.byteLength(bigBody, "utf8")),
      },
      body: bigBody,
    });
    const clRes = await onRequestPost({ env, request: clReq });
    assert.equal(clRes.status, 413);
    assert.equal(clRes.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(clRes.headers.get("Access-Control-Allow-Origin"), "https://biochem-quiz-alo.pages.dev");
    assert.equal(parseCalls, 0);

    // 1 MiB chunked stream with omitted Content-Length -> 413 + early cancel
    let emitted = 0;
    let cancelled = false;
    const enc = new TextEncoder();
    const stream = new ReadableStream({
      pull(controller) {
        if (emitted >= 1024 * 1024) {
          controller.close();
          return;
        }
        controller.enqueue(enc.encode("x".repeat(4096)));
        emitted += 4096;
      },
      cancel() {
        cancelled = true;
      },
    });
    const streamReq = new Request("https://quiz.test/api/reactions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Sync-Key": userA,
      },
      body: stream,
      duplex: "half",
    });
    const streamRes = await onRequestPost({ env, request: streamReq });
    assert.equal(streamRes.status, 413);
    assert.equal(cancelled, true);
    assert.ok(emitted < 1024 * 1024, "stream should abort before reading 1 MiB");
    assert.equal(parseCalls, 0);
  } finally {
    JSON.parse = origJsonParse;
  }
}

console.log("test-reactions.mjs: all assertions passed!");
