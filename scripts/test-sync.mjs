import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { onRequestGet, onRequestPut } from "../functions/api/sync.js";
import { onRequestGet as histoGet, onRequestPut as histoPut } from "../functions/histology/api/sync.js";
import { onRequestGet as immunoGet, onRequestPut as immunoPut } from "../functions/immunology/api/sync.js";
import { onRequestGet as mayuanGet, onRequestPut as mayuanPut } from "../functions/mayuan/api/sync.js";
import { onRequestGet as anatomyGet, onRequestPut as anatomyPut } from "../functions/anatomy/api/sync.js";

// Exercise the production SQL and handlers without touching remote bindings.
const sql = new DatabaseSync(":memory:");
sql.exec(readFileSync(new URL("./d1-schema.sql", import.meta.url), "utf8"));
const db = {
  prepare(text) {
    const statement = sql.prepare(text);
    const returnsRows = /^\s*(?:SELECT|WITH|PRAGMA)\b|\bRETURNING\b/i.test(text);
    return {
      bind(...args) {
        return {
          first: async () => statement.get(...args),
          all: async () => ({ results: statement.all(...args) }),
          run: () => ({ results: [], meta: statement.run(...args) }),
          _batchRun: () => returnsRows
            ? { results: statement.all(...args), meta: { changes: 0 } }
            : { results: [], meta: statement.run(...args) },
        };
      },
    };
  },
  async batch(queries) {
    sql.exec("BEGIN");
    try {
      const results = queries.map(q => (q._batchRun ? q._batchRun() : q.run()));
      sql.exec("COMMIT");
      return results;
    } catch (err) {
      sql.exec("ROLLBACK");
      throw err;
    }
  },
};
const kv = new Map();
const env = { SYNC_DB: db, SYNC_KV: { get: async k => kv.get(k) }, SYNC_AUTH_FAIL_LIMIT: "40" };

async function rawApiWith(getFn, putFn, targetEnv, key, url = "/api/sync", body) {
  const request = new Request(new URL(url, "https://quiz.test"), {
    headers: { "X-Sync-Key": key },
    method: body ? "PUT" : "GET",
    body: body ? JSON.stringify(body) : undefined,
  });
  const response = await (body ? putFn : getFn)({ env: targetEnv, request });
  const result = await response.json();
  return { ok: response.ok, status: response.status, body: result };
}
async function apiWith(getFn, putFn, key, url = "/api/sync", body) {
  const res = await rawApiWith(getFn, putFn, env, key, url, body);
  assert(res.ok, JSON.stringify(res.body));
  return res.body;
}
const api = (key, url, body) => apiWith(onRequestGet, onRequestPut, key, url, body);
const histoApi = (key, url, body) => apiWith(histoGet, histoPut, key, url, body);
const immunoApi = (key, url, body) => apiWith(immunoGet, immunoPut, key, url, body);
const mayuanApi = (key, url, body) => apiWith(mayuanGet, mayuanPut, key, url, body);
const anatomyApi = (key, url, body) => apiWith(anatomyGet, anatomyPut, key, url, body);

const key = "legacy-test";
const hash = "sync:v1:" + createHash("sha256").update(key).digest("hex");
const rec = n => ({ status: "correct", attempts: 1, updatedAt: n, note: "test" + n });
const legacy = {
  records: { q1: rec(1), q2: rec(2) },
  prefs: { theme: "dark" }, prefsUpdatedAt: 1,
  lastSession: { questionId: "q1" }, sessionUpdatedAt: 5,
  examHistory: [{ date: 20 }], updatedAt: 5,
};
kv.set(hash, JSON.stringify(legacy));
assert.equal((await api("other-test")).exists, false);
const [a, b] = await Promise.all([api(key), api(key)]);
assert.deepEqual(a, b);
assert.equal(a.data.records.q1.note, "test1");
assert.equal(a.data.lastSession.questionId, "q1");
assert.equal(a.data.examHistory.length, 1);
assert.equal((await api(key, "/?since=" + a.rev)).data, null);

const result = await api(key, "/?since=" + a.rev, { data: { records: { q2: rec(22) } } });
assert.deepEqual(Object.keys(result.data.records), ["q2"]);
assert.equal(result.data.prefs.theme, "dark");
await Promise.all([
  api(key, "/?since=" + result.rev, { records: { q3: rec(3) } }),
  api(key, "/?since=" + result.rev, { records: { q4: rec(4) } }),
]);
const all = await api(key);
assert.equal(Object.keys(all.data.records).length, 4);
assert.equal((await api(key, "/", { records: { q2: rec(12) } })).data.records.q2.note, "test22");
assert.equal((await api(key, "/?since=" + result.rev)).data.records.q1, undefined);

await api(key, "/?force=1", { records: {} });
const stale = await api(key, "/?since=" + all.rev, { records: legacy.records });
assert(stale.reset);
assert.equal(Object.keys(stale.data.records).length, 0);
assert.equal(kv.get(hash), JSON.stringify(legacy));
assert.equal((await api(key)).data.examHistory.length, 0);
assert.equal((await api("other-test")).exists, false);

const records = Object.fromEntries(Array.from({ length: 2174 }, (_, i) => ["ch-" + i, rec(i)]));
assert.equal(Object.keys((await api("bulk-test", "/", { records })).data.records).length, 2174);

// Shared passphrase isolation across biochemistry, histology, immunology, mayuan, and anatomy in the same D1 DB
const sharedKey = "shared-pass-123";
const sharedHex = createHash("sha256").update(sharedKey).digest("hex");
await api(sharedKey, "/api/sync", { records: { "ch01-a1-001": rec(100) } });
await histoApi(sharedKey, "/histology/api/sync", { records: { "h01-a1-001": rec(200) } });
await immunoApi(sharedKey, "/immunology/api/sync", { records: { "ch01-mcq-001": rec(300) } });
await mayuanApi(sharedKey, "/mayuan/api/sync", { records: { "intro-mcq-001": rec(400) } });
await anatomyApi(sharedKey, "/anatomy/api/sync", { records: { "ana-c1613e2681-0": rec(500) } });
const bioShared = await api(sharedKey, "/api/sync");
const histoShared = await histoApi(sharedKey, "/histology/api/sync");
const immunoShared = await immunoApi(sharedKey, "/immunology/api/sync");
const mayuanShared = await mayuanApi(sharedKey, "/mayuan/api/sync");
const anatomyShared = await anatomyApi(sharedKey, "/anatomy/api/sync");
assert.deepEqual(Object.keys(bioShared.data.records), ["ch01-a1-001"]);
assert.deepEqual(Object.keys(histoShared.data.records), ["h01-a1-001"]);
assert.deepEqual(Object.keys(immunoShared.data.records), ["ch01-mcq-001"]);
assert.deepEqual(Object.keys(mayuanShared.data.records), ["intro-mcq-001"]);
assert.deepEqual(Object.keys(anatomyShared.data.records), ["ana-c1613e2681-0"]);

// Force-resetting one course must not affect the others sharing the same passphrase
await api(sharedKey, "/api/sync?force=1", { records: {} });
assert.equal(Object.keys((await api(sharedKey, "/api/sync")).data.records).length, 0);
assert.deepEqual(Object.keys((await histoApi(sharedKey, "/histology/api/sync")).data.records), ["h01-a1-001"]);
assert.deepEqual(Object.keys((await immunoApi(sharedKey, "/immunology/api/sync")).data.records), ["ch01-mcq-001"]);
assert.deepEqual(Object.keys((await mayuanApi(sharedKey, "/mayuan/api/sync")).data.records), ["intro-mcq-001"]);
assert.deepEqual(Object.keys((await anatomyApi(sharedKey, "/anatomy/api/sync")).data.records), ["ana-c1613e2681-0"]);

const owners = sql.prepare("SELECT owner FROM sync_users WHERE owner LIKE ? ORDER BY owner").all("%:" + sharedHex).map(r => r.owner);
assert.deepEqual(owners, ["anatomy:v1:" + sharedHex, "histology:v1:" + sharedHex, "immunology:v1:" + sharedHex, "mayuan:v1:" + sharedHex, "sync:v1:" + sharedHex]);
assert.equal(sql.prepare("SELECT count(*) AS n FROM sync_users").get().n, 7);

// Registration pause enforced at Cloudflare env level (DISABLE_NEW_SYNC_KEYS=1)
const pausedEnv = { ...env, DISABLE_NEW_SYNC_KEYS: "1", SYNC_AUTH_FAIL_LIMIT: "20" };
const usersBeforePause = sql.prepare("SELECT count(*) AS n FROM sync_users").get().n;
for (const [getFn, putFn, path] of [
  [onRequestGet, onRequestPut, "/api/sync"],
  [histoGet, histoPut, "/histology/api/sync"],
  [immunoGet, immunoPut, "/immunology/api/sync"],
  [mayuanGet, mayuanPut, "/mayuan/api/sync"],
  [anatomyGet, anatomyPut, "/anatomy/api/sync"],
]) {
  const g = await rawApiWith(getFn, putFn, pausedEnv, "brand-new-key", path);
  assert.equal(g.status, 403);
  assert.equal(g.body.code, "registration_paused");
  const p = await rawApiWith(getFn, putFn, pausedEnv, "brand-new-key", path, { records: { q9: rec(9) } });
  assert.equal(p.status, 403);
  assert.equal(p.body.code, "registration_paused");
}
assert.equal(sql.prepare("SELECT count(*) AS n FROM sync_users").get().n, usersBeforePause);

// Existing biochem-only passphrase in D1 can still initialize and use histology, immunology, mayuan & anatomy while paused
await api("bio-only-key", "/api/sync", { records: { "ch01-a1-002": rec(10) } });
const bioOnlyPaused = await rawApiWith(onRequestGet, onRequestPut, pausedEnv, "bio-only-key", "/api/sync");
assert.equal(bioOnlyPaused.status, 200);
const bioOnlyHisto = await rawApiWith(histoGet, histoPut, pausedEnv, "bio-only-key", "/histology/api/sync", { records: { "h01-a1-002": rec(11) } });
assert.equal(bioOnlyHisto.status, 200);
assert.deepEqual(Object.keys(bioOnlyHisto.body.data.records), ["h01-a1-002"]);
const bioOnlyImmuno = await rawApiWith(immunoGet, immunoPut, pausedEnv, "bio-only-key", "/immunology/api/sync", { records: { "ch01-x-001": rec(12) } });
assert.equal(bioOnlyImmuno.status, 200);
assert.deepEqual(Object.keys(bioOnlyImmuno.body.data.records), ["ch01-x-001"]);
const bioOnlyMayuan = await rawApiWith(mayuanGet, mayuanPut, pausedEnv, "bio-only-key", "/mayuan/api/sync", { records: { "intro-mcq-002": rec(13) } });
assert.equal(bioOnlyMayuan.status, 200);
assert.deepEqual(Object.keys(bioOnlyMayuan.body.data.records), ["intro-mcq-002"]);
const bioOnlyAnatomy = await rawApiWith(anatomyGet, anatomyPut, pausedEnv, "bio-only-key", "/anatomy/api/sync", { records: { "ana-6ded421435-0": rec(14) } });
assert.equal(bioOnlyAnatomy.status, 200);
assert.deepEqual(Object.keys(bioOnlyAnatomy.body.data.records), ["ana-6ded421435-0"]);

// Legacy KV-only passphrase can still migrate on biochem and initialize histology while paused
const kvOnlyKey = "kv-only-key-123";
const kvOnlyHash = "sync:v1:" + createHash("sha256").update(kvOnlyKey).digest("hex");
kv.set(kvOnlyHash, JSON.stringify(legacy));
const kvOnlyHisto = await rawApiWith(histoGet, histoPut, pausedEnv, kvOnlyKey, "/histology/api/sync");
assert.equal(kvOnlyHisto.status, 200);
const kvOnlyBio = await rawApiWith(onRequestGet, onRequestPut, pausedEnv, kvOnlyKey, "/api/sync");
assert.equal(kvOnlyBio.status, 200);
assert.equal(kvOnlyBio.body.data.records.q1.note, "test1");

// Out-of-scope / poop question tags and chapterTags prefs sync accurately across all five endpoints
const tagPayload = {
  records: { "ch01-a1-009": { status: "unseen", outOfScope: true, poop: false, updatedAt: 500 } },
  prefs: { theme: "dark", chapterTags: { "27": { outOfScope: true, poop: true } } },
  prefsUpdatedAt: 500,
};
for (const [getFn, putFn, path, k] of [
  [onRequestGet, onRequestPut, "/api/sync", "tag-bio-key"],
  [histoGet, histoPut, "/histology/api/sync", "tag-histo-key"],
  [immunoGet, immunoPut, "/immunology/api/sync", "tag-immuno-key"],
  [mayuanGet, mayuanPut, "/mayuan/api/sync", "tag-mayuan-key"],
  [anatomyGet, anatomyPut, "/anatomy/api/sync", "tag-anatomy-key"],
]) {
  await apiWith(getFn, putFn, k, path, tagPayload);
  const fetched = await apiWith(getFn, putFn, k, path);
  assert.equal(fetched.data.records["ch01-a1-009"].outOfScope, true);
  assert.equal(fetched.data.records["ch01-a1-009"].poop, false);
  assert.deepEqual(fetched.data.prefs.chapterTags["27"], { outOfScope: true, poop: true });
}

// CORS: no wildcard; foreign origins rejected, same-origin allowed
const { onRequestOptions } = await import("../functions/api/sync.js");
const evilOpt = await onRequestOptions({ request: new Request("https://quiz.test/api/sync", { method: "OPTIONS", headers: { Origin: "https://evil.example" } }) });
assert.equal(evilOpt.headers.get("Access-Control-Allow-Origin"), null);
const evilGet = await onRequestGet({ env, request: new Request("https://quiz.test/api/sync", { headers: { "X-Sync-Key": key, Origin: "https://evil.example" } }) });
assert.equal(evilGet.status, 403);
assert.equal((await evilGet.json()).code, "forbidden_origin");
const sameGet = await onRequestGet({ env, request: new Request("https://quiz.test/api/sync", { headers: { "X-Sync-Key": key, Origin: "https://quiz.test" } }) });
assert.equal(sameGet.status, 200);
assert.equal(sameGet.headers.get("Access-Control-Allow-Origin"), "https://quiz.test");
assert.equal(sameGet.headers.get("X-Content-Type-Options"), "nosniff");

// Brute force: unknown keys from one IP trip the auth-fail lock (SYNC_AUTH_FAIL_LIMIT=3) on both courses
const bruteEnv = { ...env, SYNC_AUTH_FAIL_LIMIT: "3" };
const guess = (getFn, k, ip) => getFn({ env: bruteEnv, request: new Request("https://quiz.test/api/sync", { headers: { "X-Sync-Key": k, "CF-Connecting-IP": ip } }) });
// Existing keys (incl. first histology visit by a biochem user) never count as failures
for (let i = 0; i < 5; i++) assert.equal((await guess(onRequestGet, key, "203.0.113.7")).status, 200);
assert.equal((await guess(histoGet, "bio-only-key", "203.0.113.7")).status, 200);
for (const k of ["guess-0001", "guess-0002", "guess-0003"]) {
  assert.equal((await guess(onRequestGet, k, "203.0.113.7")).status, 200);
}
const locked = await guess(histoGet, "guess-0004", "203.0.113.7");
assert.equal(locked.status, 429);
assert(Number(locked.headers.get("Retry-After")) >= 1);
assert.equal((await guess(onRequestGet, key, "203.0.113.7")).status, 429);
assert.equal((await guess(onRequestGet, key, "203.0.113.8")).status, 200);

// Per-IP request rate limit (SYNC_IP_RPM_LIMIT=2)
const rpmEnv = { ...env, SYNC_IP_RPM_LIMIT: "2" };
const rpmCall = () => onRequestGet({ env: rpmEnv, request: new Request("https://quiz.test/api/sync", { headers: { "X-Sync-Key": key, "CF-Connecting-IP": "203.0.113.9" } }) });
assert.equal((await rpmCall()).status, 200);
assert.equal((await rpmCall()).status, 200);
assert.equal((await rpmCall()).status, 429);

// D1 round-trip regression & background waitUntil batching test
{
  let rtCount = 0;
  let batchSizes = [];
  const countedDb = {
    prepare(text) {
      const statement = sql.prepare(text);
      const returnsRows = /^\s*(?:SELECT|WITH|PRAGMA)\b|\bRETURNING\b/i.test(text);
      return {
        bind(...args) {
          return {
            first: async () => { rtCount++; return statement.get(...args); },
            all: async () => { rtCount++; return { results: statement.all(...args) }; },
            run: async () => { rtCount++; return { results: [], meta: statement.run(...args) }; },
            _batchRun: () => returnsRows
              ? { results: statement.all(...args), meta: { changes: 0 } }
              : { results: [], meta: statement.run(...args) },
          };
        },
      };
    },
    async batch(queries) {
      rtCount++;
      batchSizes.push(queries.length);
      sql.exec("BEGIN");
      try {
        const results = queries.map(q => (q._batchRun ? q._batchRun() : q.run()));
        sql.exec("COMMIT");
        return results;
      } catch (err) {
        sql.exec("ROLLBACK");
        throw err;
      }
    },
  };

  const rtKey = "rt-regression-key";
  const rtHex = createHash("sha256").update(rtKey).digest("hex");
  const now = Date.now();
  sql.prepare(
    `INSERT INTO passphrase_accounts (
      key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
      ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total,
      last_seen_at, last_ai_at, last_sync_at, created_at, updated_at
    ) VALUES (?, 'RT User', 'rt****ey', 'active', 0, 1, 1, NULL, 0, 0, 0, 0, 0, 0, ?, ?)`
  ).run(rtHex, now, now);

  const rtEnv = { SYNC_DB: countedDb, SYNC_AUTH_FAIL_LIMIT: "40" };
  const makeCtx = (url, method, body, ip = "203.0.113.50", hdrKey = rtKey) => {
    const waitUntilPromises = [];
    const headers = { "CF-Connecting-IP": ip };
    if (hdrKey !== null) headers["X-Sync-Key"] = hdrKey;
    return {
      ctx: {
        env: rtEnv,
        request: new Request(new URL(url, "https://quiz.test"), {
          method,
          headers,
          body: body ? JSON.stringify(body) : undefined,
        }),
        waitUntil: p => waitUntilPromises.push(p),
      },
      waitUntilPromises,
    };
  };

  // Seed initial profile
  const seed = makeCtx("/api/sync", "PUT", { records: { "ch01-rt-1": rec(1000) } });
  const seedRes = await onRequestPut(seed.ctx);
  assert.equal(seedRes.status, 200);
  const seedBody = await seedRes.json();
  await Promise.all(seed.waitUntilPromises);

  // 1) Delta PUT /api/sync?since=<rev> must take at most 4 D1 round trips before returning
  rtCount = 0;
  batchSizes = [];
  const beforeLastSync = sql.prepare("SELECT last_sync_at, sync_pushes_total FROM passphrase_accounts WHERE key_hash = ?").get(rtHex);
  const putCall = makeCtx(`/api/sync?since=${seedBody.rev}`, "PUT", { records: { "ch01-rt-2": rec(2000) } });
  const putRes = await onRequestPut(putCall.ctx);
  const putRTsBeforeReturn = rtCount;
  rtCount = 0;
  batchSizes = [];
  assert.equal(putRes.status, 200);
  assert(putRTsBeforeReturn <= 4, `Expected PUT RTs <= 4, got ${putRTsBeforeReturn}`);
  assert.equal(putCall.waitUntilPromises.length, 1);
  const putBody = await putRes.json();
  assert.deepEqual(Object.keys(putBody.data.records), ["ch01-rt-2"]);

  // Background waitUntil executes activity_logs + passphrase_accounts update in 1 batched D1 call
  await Promise.all(putCall.waitUntilPromises);
  assert.equal(rtCount, 1, `Expected 1 background D1 batch call for PUT, got ${rtCount}`);
  assert.equal(batchSizes.length, 1);
  assert(batchSizes[0] >= 2 && batchSizes[0] <= 3);
  const afterPutAcct = sql.prepare("SELECT last_sync_at, sync_pushes_total FROM passphrase_accounts WHERE key_hash = ?").get(rtHex);
  assert(afterPutAcct.last_sync_at >= beforeLastSync.last_sync_at);
  assert.equal(afterPutAcct.sync_pushes_total, beforeLastSync.sync_pushes_total + 1);
  const putLogCount = sql.prepare("SELECT COUNT(*) AS n FROM activity_logs WHERE key_hash = ? AND action = 'sync_push'").get(rtHex).n;
  assert(putLogCount >= 2);

  // 2) No-op GET /api/sync?since=<rev> must take at most 1 D1 round trip before returning
  rtCount = 0;
  batchSizes = [];
  const getCall = makeCtx(`/api/sync?since=${putBody.rev}`, "GET");
  const getRes = await onRequestGet(getCall.ctx);
  const getNoopRTsBeforeReturn = rtCount;
  rtCount = 0;
  batchSizes = [];
  assert.equal(getRes.status, 200);
  assert(getNoopRTsBeforeReturn <= 1, `Expected no-op GET RTs <= 1, got ${getNoopRTsBeforeReturn}`);
  assert.equal((await getRes.json()).data, null);
  assert.equal(getCall.waitUntilPromises.length, 1);

  await Promise.all(getCall.waitUntilPromises);
  assert.equal(rtCount, 1, `Expected 1 background D1 batch call for no-op GET, got ${rtCount}`);
  assert.equal(batchSizes.length, 1);

  // 3) Invalid/missing X-Sync-Key runs 2-statement rate-limit batch and returns 429 before 400 when rate-limited
  const limitedEnv = { SYNC_DB: countedDb, SYNC_IP_RPM_LIMIT: "1" };
  rtCount = 0;
  batchSizes = [];
  const badKey1 = await onRequestGet({
    env: limitedEnv,
    request: new Request("https://quiz.test/api/sync", { headers: { "CF-Connecting-IP": "203.0.113.51" } }),
  });
  assert.equal(badKey1.status, 400);
  assert.deepEqual(batchSizes, [2]);
  batchSizes = [];
  const badKey2 = await onRequestGet({
    env: limitedEnv,
    request: new Request("https://quiz.test/api/sync", { headers: { "CF-Connecting-IP": "203.0.113.51" } }),
  });
  assert.equal(badKey2.status, 429);
  assert.deepEqual(batchSizes, [2]);

  // 4) Missing optional tables (rate_limits, passphrase_accounts) gracefully fall back to sequential calls
  const minimalSql = new DatabaseSync(":memory:");
  minimalSql.exec(`
    CREATE TABLE sync_users (owner TEXT PRIMARY KEY, rev INTEGER NOT NULL, epoch INTEGER NOT NULL DEFAULT 0, meta TEXT NOT NULL, token TEXT NOT NULL);
    CREATE TABLE sync_records (owner TEXT NOT NULL, qid TEXT NOT NULL, rev INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (owner, qid));
  `);
  const minimalDb = {
    prepare(text) {
      const statement = minimalSql.prepare(text);
      const returnsRows = /^\s*(?:SELECT|WITH|PRAGMA)\b|\bRETURNING\b/i.test(text);
      return {
        bind(...args) {
          return {
            first: async () => statement.get(...args),
            all: async () => ({ results: statement.all(...args) }),
            run: () => ({ results: [], meta: statement.run(...args) }),
            _batchRun: () => returnsRows
              ? { results: statement.all(...args), meta: { changes: 0 } }
              : { results: [], meta: statement.run(...args) },
          };
        },
      };
    },
    async batch(queries) {
      minimalSql.exec("BEGIN");
      try {
        const results = queries.map(q => (q._batchRun ? q._batchRun() : q.run()));
        minimalSql.exec("COMMIT");
        return results;
      } catch (err) {
        minimalSql.exec("ROLLBACK");
        throw err;
      }
    },
  };
  const fallbackRes = await onRequestPut({
    env: { SYNC_DB: minimalDb },
    request: new Request("https://quiz.test/api/sync", {
      method: "PUT",
      headers: { "X-Sync-Key": "fallback-key-123" },
      body: JSON.stringify({ records: { "ch01-fb-1": rec(3000) } }),
    }),
  });
  assert.equal(fallbackRes.status, 200);
  const fallbackBody = await fallbackRes.json();
  assert.deepEqual(Object.keys(fallbackBody.data.records), ["ch01-fb-1"]);
  minimalSql.close();
}

sql.close();
console.log("OK: KV migration, isolation, shared passphrase dual-course isolation, registration pause gating, exclusion tags sync, concurrent updates, deltas, resets, full quiz, CORS allowlist, brute-force lock, IP rate limit, D1 batch round-trip budget, waitUntil offload, missing-table fallback");
