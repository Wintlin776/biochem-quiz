import assert from "node:assert/strict";
import { createMockD1, createMockDb, sha256 } from "./_lib/mock-d1.mjs";
import { getClientIpHash } from "../functions/_lib/accounts.js";
import { onRequestGet, onRequestPut } from "../functions/api/sync.js";
import { onRequestGet as histoGet, onRequestPut as histoPut } from "../functions/histology/api/sync.js";
import { onRequestGet as immunoGet, onRequestPut as immunoPut } from "../functions/immunology/api/sync.js";
import { onRequestGet as mayuanGet, onRequestPut as mayuanPut } from "../functions/mayuan/api/sync.js";
import { onRequestGet as anatomyGet, onRequestPut as anatomyPut } from "../functions/anatomy/api/sync.js";

// Exercise the production SQL and handlers without touching remote bindings.
const { sql, db } = createMockD1();
const kv = new Map();
const env = { SYNC_DB: db, SYNC_KV: { get: async k => kv.get(k) }, SYNC_AUTH_FAIL_LIMIT: "100" };
const openEnv = { ...env, ALLOW_NEW_SYNC_KEYS: "1" };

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
async function apiWithEnv(getFn, putFn, targetEnv, key, url = "/api/sync", body) {
  const res = await rawApiWith(getFn, putFn, targetEnv, key, url, body);
  assert(res.ok, JSON.stringify(res.body));
  return res.body;
}
const apiWith = (getFn, putFn, key, url, body) => apiWithEnv(getFn, putFn, env, key, url, body);
const openApiWith = (getFn, putFn, key, url, body) => apiWithEnv(getFn, putFn, openEnv, key, url, body);
const api = (key, url, body) => apiWith(onRequestGet, onRequestPut, key, url, body);
const openApi = (key, url, body) => openApiWith(onRequestGet, onRequestPut, key, url, body);
const openHistoApi = (key, url, body) => openApiWith(histoGet, histoPut, key, url, body);
const openImmunoApi = (key, url, body) => openApiWith(immunoGet, immunoPut, key, url, body);
const openMayuanApi = (key, url, body) => openApiWith(mayuanGet, mayuanPut, key, url, body);
const openAnatomyApi = (key, url, body) => openApiWith(anatomyGet, anatomyPut, key, url, body);

const key = "legacy-test";
const hash = "sync:v1:" + sha256(key);
const rec = n => ({ status: "correct", attempts: 1, updatedAt: n, note: "test" + n });
const legacy = {
  records: { q1: rec(1), q2: rec(2) },
  prefs: { theme: "dark" }, prefsUpdatedAt: 1,
  lastSession: { questionId: "q1" }, sessionUpdatedAt: 5,
  examHistory: [{ date: 20 }], updatedAt: 5,
};
kv.set(hash, JSON.stringify(legacy));
// Default fail-closed: unknown key is rejected with 403 registration_paused; explicit opt-in allows it
const unapprovedDefault = await rawApiWith(onRequestGet, onRequestPut, env, "other-test", "/api/sync");
assert.equal(unapprovedDefault.status, 403);
assert.equal(unapprovedDefault.body.code, "registration_paused");
assert.equal((await openApi("other-test")).exists, false);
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
assert.equal((await openApi("other-test")).exists, false);

const records = Object.fromEntries(Array.from({ length: 2174 }, (_, i) => ["ch-" + i, rec(i)]));
assert.equal(Object.keys((await openApi("bulk-test", "/", { records })).data.records).length, 2174);

// Shared passphrase isolation across biochemistry, histology, immunology, mayuan, and anatomy in the same D1 DB
const sharedKey = "shared-pass-123";
const sharedHex = sha256(sharedKey);
await openApi(sharedKey, "/api/sync", { records: { "ch01-a1-001": rec(100) } });
await openHistoApi(sharedKey, "/histology/api/sync", { records: { "h01-a1-001": rec(200) } });
await openImmunoApi(sharedKey, "/immunology/api/sync", { records: { "ch01-mcq-001": rec(300) } });
await openMayuanApi(sharedKey, "/mayuan/api/sync", { records: { "intro-mcq-001": rec(400) } });
await openAnatomyApi(sharedKey, "/anatomy/api/sync", { records: { "ana-c1613e2681-0": rec(500) } });
const bioShared = await api(sharedKey, "/api/sync");
const histoShared = await apiWith(histoGet, histoPut, sharedKey, "/histology/api/sync");
const immunoShared = await apiWith(immunoGet, immunoPut, sharedKey, "/immunology/api/sync");
const mayuanShared = await apiWith(mayuanGet, mayuanPut, sharedKey, "/mayuan/api/sync");
const anatomyShared = await apiWith(anatomyGet, anatomyPut, sharedKey, "/anatomy/api/sync");
assert.deepEqual(Object.keys(bioShared.data.records), ["ch01-a1-001"]);
assert.deepEqual(Object.keys(histoShared.data.records), ["h01-a1-001"]);
assert.deepEqual(Object.keys(immunoShared.data.records), ["ch01-mcq-001"]);
assert.deepEqual(Object.keys(mayuanShared.data.records), ["intro-mcq-001"]);
assert.deepEqual(Object.keys(anatomyShared.data.records), ["ana-c1613e2681-0"]);

// Force-resetting one course must not affect the others sharing the same passphrase
await api(sharedKey, "/api/sync?force=1", { records: {} });
assert.equal(Object.keys((await api(sharedKey, "/api/sync")).data.records).length, 0);
assert.deepEqual(Object.keys((await apiWith(histoGet, histoPut, sharedKey, "/histology/api/sync")).data.records), ["h01-a1-001"]);
assert.deepEqual(Object.keys((await apiWith(immunoGet, immunoPut, sharedKey, "/immunology/api/sync")).data.records), ["ch01-mcq-001"]);
assert.deepEqual(Object.keys((await apiWith(mayuanGet, mayuanPut, sharedKey, "/mayuan/api/sync")).data.records), ["intro-mcq-001"]);
assert.deepEqual(Object.keys((await apiWith(anatomyGet, anatomyPut, sharedKey, "/anatomy/api/sync")).data.records), ["ana-c1613e2681-0"]);

const owners = sql.prepare("SELECT owner FROM sync_users WHERE owner LIKE ? ORDER BY owner").all("%:" + sharedHex).map(r => r.owner);
assert.deepEqual(owners, ["anatomy:v1:" + sharedHex, "histology:v1:" + sharedHex, "immunology:v1:" + sharedHex, "mayuan:v1:" + sharedHex, "sync:v1:" + sharedHex]);
assert.equal(sql.prepare("SELECT count(*) AS n FROM sync_users").get().n, 7);

// Fail-closed registration enforced by default (no env flags) AND with DISABLE_NEW_SYNC_KEYS=1
const pausedEnv = { ...env, DISABLE_NEW_SYNC_KEYS: "1" };
const overridePausedEnv = { ...env, DISABLE_NEW_SYNC_KEYS: "1", ALLOW_NEW_SYNC_KEYS: "1" };
const usersBeforePause = sql.prepare("SELECT count(*) AS n FROM sync_users").get().n;
const recordsBeforePause = sql.prepare("SELECT count(*) AS n FROM sync_records").get().n;
for (const targetEnv of [env, pausedEnv, overridePausedEnv]) {
  for (const [getFn, putFn, path] of [
    [onRequestGet, onRequestPut, "/api/sync"],
    [histoGet, histoPut, "/histology/api/sync"],
    [immunoGet, immunoPut, "/immunology/api/sync"],
    [mayuanGet, mayuanPut, "/mayuan/api/sync"],
    [anatomyGet, anatomyPut, "/anatomy/api/sync"],
  ]) {
    const g = await rawApiWith(getFn, putFn, targetEnv, "brand-new-key", path);
    assert.equal(g.status, 403);
    assert.equal(g.body.code, "registration_paused");
    const p = await rawApiWith(getFn, putFn, targetEnv, "brand-new-key", path, { records: { q9: rec(9) } });
    assert.equal(p.status, 403);
    assert.equal(p.body.code, "registration_paused");
  }
}
assert.equal(sql.prepare("SELECT count(*) AS n FROM sync_users").get().n, usersBeforePause);
assert.equal(sql.prepare("SELECT count(*) AS n FROM sync_records").get().n, recordsBeforePause);

// Explicit opt-in aliases DISABLE_NEW_SYNC_KEYS=0 and ALLOW_OPEN_SYNC_REGISTRATION=1 also restore open registration
const legacyOpenEnv = { ...env, DISABLE_NEW_SYNC_KEYS: "0" };
assert.equal((await rawApiWith(onRequestGet, onRequestPut, legacyOpenEnv, "brand-new-key", "/api/sync")).status, 200);
const aliasOpenEnv = { ...env, ALLOW_OPEN_SYNC_REGISTRATION: "1" };
assert.equal((await rawApiWith(onRequestGet, onRequestPut, aliasOpenEnv, "brand-new-key", "/api/sync")).status, 200);

// Env-configured admin without a passphrase_accounts row can sync when registration is closed by default
const envAdminKey = "env-admin-sync-key";
const envAdminHex = sha256(envAdminKey);
const adminDefaultEnv = { ...env, ADMIN_PASSPHRASE_HASH: envAdminHex };
const adminGetRes = await rawApiWith(onRequestGet, onRequestPut, adminDefaultEnv, envAdminKey, "/api/sync");
assert.equal(adminGetRes.status, 200);
assert.equal(adminGetRes.body.exists, false);
const adminPutRes = await rawApiWith(histoGet, histoPut, adminDefaultEnv, envAdminKey, "/histology/api/sync", { records: { "h01-admin-1": rec(50) } });
assert.equal(adminPutRes.status, 200);
assert.deepEqual(Object.keys(adminPutRes.body.data.records), ["h01-admin-1"]);

// Active passphrase_accounts user can sync under default fail-closed env without pre-existing sync_users row
const approvedKey = "approved-member-key";
const approvedHex = sha256(approvedKey);
sql.prepare(
  `INSERT INTO passphrase_accounts
   (key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled, created_at, updated_at)
   VALUES (?, 'Approved', 'ap****ey', 'active', 0, 1, 0, 1, 1)`
).run(approvedHex);
const approvedPut = await rawApiWith(onRequestGet, onRequestPut, env, approvedKey, "/api/sync", { records: { "ch01-app-1": rec(60) } });
assert.equal(approvedPut.status, 200);
assert.deepEqual(Object.keys(approvedPut.body.data.records), ["ch01-app-1"]);

// Existing biochem-only passphrase in D1 can still initialize and use histology, immunology, mayuan & anatomy while paused
await openApi("bio-only-key", "/api/sync", { records: { "ch01-a1-002": rec(10) } });
const bioOnlyDefault = await rawApiWith(onRequestGet, onRequestPut, env, "bio-only-key", "/api/sync");
assert.equal(bioOnlyDefault.status, 200);
const bioOnlyPaused = await rawApiWith(onRequestGet, onRequestPut, pausedEnv, "bio-only-key", "/api/sync");
assert.equal(bioOnlyPaused.status, 200);
const bioOnlyHisto = await rawApiWith(histoGet, histoPut, env, "bio-only-key", "/histology/api/sync", { records: { "h01-a1-002": rec(11) } });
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
const kvOnlyHash = "sync:v1:" + sha256(kvOnlyKey);
kv.set(kvOnlyHash, JSON.stringify(legacy));
const kvOnlyHisto = await rawApiWith(histoGet, histoPut, env, kvOnlyKey, "/histology/api/sync");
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
  await openApiWith(getFn, putFn, k, path, tagPayload);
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

// Loopback origins are rejected on production URLs and allowed on local target URLs
for (const localOrigin of ["http://localhost:9999", "http://127.0.0.1:9999"]) {
  const prodLocalOpt = await onRequestOptions({
    request: new Request("https://biochem-quiz-alo.pages.dev/api/sync", {
      method: "OPTIONS",
      headers: { Origin: localOrigin },
    }),
  });
  assert.equal(prodLocalOpt.headers.get("Access-Control-Allow-Origin"), null);

  const prodLocalGet = await onRequestGet({
    env,
    request: new Request("https://biochem-quiz-alo.pages.dev/api/sync", {
      headers: { "X-Sync-Key": key, Origin: localOrigin },
    }),
  });
  assert.equal(prodLocalGet.status, 403);
  assert.equal(prodLocalGet.headers.get("Access-Control-Allow-Origin"), null);
  assert.equal((await prodLocalGet.json()).code, "forbidden_origin");

  for (const localTarget of ["http://localhost:8788/api/sync", "http://127.0.0.1:8788/api/sync"]) {
    const localOpt = await onRequestOptions({
      request: new Request(localTarget, {
        method: "OPTIONS",
        headers: { Origin: localOrigin },
      }),
    });
    assert.equal(localOpt.headers.get("Access-Control-Allow-Origin"), localOrigin);

    const localGet = await onRequestGet({
      env,
      request: new Request(localTarget, {
        headers: { "X-Sync-Key": key, Origin: localOrigin },
      }),
    });
    assert.equal(localGet.status, 200);
    assert.equal(localGet.headers.get("Access-Control-Allow-Origin"), localOrigin);
  }
}

// Brute force: unknown keys from one IP trip the auth-fail lock (SYNC_AUTH_FAIL_LIMIT=3) on both courses
const bruteEnv = { ...env, SYNC_AUTH_FAIL_LIMIT: "3" };
const guess = (getFn, k, ip) => getFn({ env: bruteEnv, request: new Request("https://quiz.test/api/sync", { headers: { "X-Sync-Key": k, "CF-Connecting-IP": ip } }) });
// Existing keys (incl. first histology visit by a biochem user) never count as failures
for (let i = 0; i < 5; i++) assert.equal((await guess(onRequestGet, key, "203.0.113.7")).status, 200);
assert.equal((await guess(histoGet, "bio-only-key", "203.0.113.7")).status, 200);
for (const k of ["guess-0001", "guess-0002", "guess-0003"]) {
  const res = await guess(onRequestGet, k, "203.0.113.7");
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, "registration_paused");
}
const locked = await guess(histoGet, "guess-0004", "203.0.113.7");
assert.equal(locked.status, 429);
assert(Number(locked.headers.get("Retry-After")) >= 1);
assert.equal((await guess(onRequestGet, key, "203.0.113.7")).status, 429);
assert.equal((await guess(onRequestGet, key, "203.0.113.8")).status, 200);

// Per-IP request rate limit (SYNC_IP_RPM_LIMIT=2) + 429 precedence over 400 validation errors
const rpmEnv = { ...env, SYNC_IP_RPM_LIMIT: "2" };
const rpmCall = () => onRequestGet({ env: rpmEnv, request: new Request("https://quiz.test/api/sync", { headers: { "X-Sync-Key": key, "CF-Connecting-IP": "203.0.113.9" } }) });
assert.equal((await rpmCall()).status, 200);
assert.equal((await rpmCall()).status, 200);
assert.equal((await rpmCall()).status, 429);
const rpmBadKey = await onRequestPut({
  env: rpmEnv,
  request: new Request("https://quiz.test/api/sync", {
    method: "PUT",
    headers: { "CF-Connecting-IP": "203.0.113.9" },
    body: "{not-json",
  }),
});
assert.equal(rpmBadKey.status, 429);

// D1 round-trip regression test: PUT <= 3 RTs, no-op GET <= 1 RT, waitUntil activity in 1 batch
{
  const perfKey = "perf-roundtrip-key";
  const perfHex = sha256(perfKey);
  const now = Date.now();
  sql.prepare(
    `INSERT INTO passphrase_accounts (
      key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
      ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total,
      last_seen_at, last_ai_at, last_sync_at, created_at, updated_at
    ) VALUES (?, 'Perf', 'pe****ey', 'active', 0, 1, 0, NULL, 0, 0, 0, 0, 0, 0, ?, ?)`
  ).run(perfHex, now, now);
  const seed = await api(perfKey, "/api/sync", { records: { q1: rec(100) } });

  let rts = [];
  const countedDb = createMockDb(sql, kind => rts.push(kind));
  const perfEnv = { ...env, SYNC_DB: countedDb };

  // PUT /api/sync?since=<rev> should take <= 3 D1 round trips before returning
  const putBg = [];
  rts = [];
  const putRes = await onRequestPut({
    env: perfEnv,
    request: new Request(`https://quiz.test/api/sync?since=${seed.rev}`, {
      method: "PUT",
      headers: { "X-Sync-Key": perfKey, "CF-Connecting-IP": "203.0.113.20" },
      body: JSON.stringify({ records: { q1: rec(200), q2: rec(201) } }),
    }),
    waitUntil: p => putBg.push(p),
  });
  assert.equal(putRes.status, 200);
  assert(rts.length <= 3, `Expected PUT <= 3 D1 round trips before return, got ${rts.length}: ${rts.join(",")}`);
  const putBody = await putRes.json();
  assert.deepEqual(Object.keys(putBody.data.records).sort(), ["q1", "q2"]);
  assert.equal(putBg.length, 1);

  rts = [];
  await Promise.all(putBg);
  assert.equal(rts.length, 1, `Expected 1 background D1 batch for PUT recordActivity, got ${rts.length}`);
  assert.equal(rts[0], "batch");
  const acctAfterPut = sql.prepare("SELECT last_sync_at, sync_pushes_total FROM passphrase_accounts WHERE key_hash = ?").get(perfHex);
  assert(acctAfterPut.last_sync_at > 0);
  assert.equal(acctAfterPut.sync_pushes_total, 2);
  const logCount = sql.prepare("SELECT count(*) AS n FROM activity_logs WHERE key_hash = ? AND action = 'sync_push'").get(perfHex).n;
  assert(logCount >= 2);

  // No-op GET /api/sync?since=<rev> should take <= 1 D1 round trip before returning
  const getBg = [];
  rts = [];
  const getRes = await onRequestGet({
    env: perfEnv,
    request: new Request(`https://quiz.test/api/sync?since=${putBody.rev}`, {
      headers: { "X-Sync-Key": perfKey, "CF-Connecting-IP": "203.0.113.20" },
    }),
    waitUntil: p => getBg.push(p),
  });
  assert.equal(getRes.status, 200);
  assert(rts.length <= 1, `Expected no-op GET <= 1 D1 round trip before return, got ${rts.length}: ${rts.join(",")}`);
  const getBody = await getRes.json();
  assert.equal(getBody.data, null);
  assert.equal(getBody.rev, putBody.rev);
  assert.equal(getBg.length, 1);

  rts = [];
  await Promise.all(getBg);
  assert.equal(rts.length, 1, `Expected 1 background D1 batch for GET recordActivity, got ${rts.length}`);
  assert.equal(rts[0], "batch");
}

// Missing-table fallback: DB with only sync_users and sync_records still serves PUT and GET
{
  const { sql: minimalSql, db: minimalDb } = createMockD1({
    transformSchema: () => `
      CREATE TABLE sync_users (owner TEXT PRIMARY KEY, rev INTEGER NOT NULL, epoch INTEGER NOT NULL, meta TEXT NOT NULL, token TEXT NOT NULL, record_count INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE sync_records (owner TEXT NOT NULL, qid TEXT NOT NULL, rev INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (owner, qid)) WITHOUT ROWID;
    `,
  });
  try {
    const minimalEnv = { SYNC_DB: minimalDb, ALLOW_OPEN_SYNC_REGISTRATION: "1" };
    const minPut = await rawApiWith(onRequestGet, onRequestPut, minimalEnv, "minimal-key-123", "/api/sync", { records: { q1: rec(50) } });
    assert.equal(minPut.status, 200);
    assert.equal(minPut.body.data.records.q1.note, "test50");
    const minGet = await rawApiWith(onRequestGet, onRequestPut, minimalEnv, "minimal-key-123", `/api/sync?since=${minPut.body.rev}`);
    assert.equal(minGet.status, 200);
    assert.equal(minGet.body.data, null);
  } finally {
    minimalSql.close();
  }
}

// Invalid/missing X-Sync-Key runs 2-statement rate-limit batch and returns 429 before 400 when rate-limited
{
  const batchSizes = [];
  const countedDb = createMockDb(sql, (kind, info) => {
    if (kind === "batch") batchSizes.push(info);
  });
  const limitedEnv = { SYNC_DB: countedDb, SYNC_IP_RPM_LIMIT: "1" };
  const badKey1 = await onRequestGet({
    env: limitedEnv,
    request: new Request("https://quiz.test/api/sync", { headers: { "CF-Connecting-IP": "203.0.113.51" } }),
  });
  assert.equal(badKey1.status, 400);
  assert.deepEqual(batchSizes, [2]);
  batchSizes.length = 0;
  const badKey2 = await onRequestGet({
    env: limitedEnv,
    request: new Request("https://quiz.test/api/sync", { headers: { "CF-Connecting-IP": "203.0.113.51" } }),
  });
  assert.equal(badKey2.status, 429);
  assert.deepEqual(batchSizes, [2]);
}

// Exam history analytics fields (missedIds, chapterStats) sync cleanly alongside legacy entries and stay capped at 20
{
  const examKey = "exam-analytics-sync-key";
  const legacyEntry = { date: 1000, total: 10, correct: 8, wrong: 2, blank: 0, pendingSelfGrade: 0, score: 80, elapsedSec: 120 };
  const pendingEntry = {
    date: 2000, total: 12, correct: 7, wrong: 3, blank: 0, pendingSelfGrade: 2, score: 70, elapsedSec: 240,
    missedIds: ["q1", "q2", "q3"],
    chapterStats: { "1": { total: 6, correct: 4, wrong: 2, blank: 0, pending: 0 }, "2": { total: 6, correct: 3, wrong: 1, blank: 0, pending: 2 } },
  };
  const gradedEntry = {
    date: 2000, total: 12, correct: 8, wrong: 4, blank: 0, pendingSelfGrade: 0, score: 67, elapsedSec: 240,
    missedIds: ["q1", "q2", "q3", "q9"],
    chapterStats: { "1": { total: 6, correct: 4, wrong: 2, blank: 0, pending: 0 }, "2": { total: 6, correct: 4, wrong: 2, blank: 0, pending: 0 } },
  };
  await openApi(examKey, "/api/sync", { records: { q1: rec(10) }, examHistory: [pendingEntry, legacyEntry] });
  const merged = await api(examKey, "/api/sync", { records: { q1: rec(11) }, examHistory: [gradedEntry] });
  assert.equal(merged.data.examHistory.length, 2);
  assert.equal(merged.data.examHistory[0].date, 2000);
  assert.equal(merged.data.examHistory[0].pendingSelfGrade, 0);
  assert.deepEqual(merged.data.examHistory[0].missedIds, ["q1", "q2", "q3", "q9"]);
  assert.equal(merged.data.examHistory[0].chapterStats["2"].pending, 0);
  assert.equal(merged.data.examHistory[1].date, 1000);
  assert.equal(merged.data.examHistory[1].missedIds, undefined);

  // Stale device pushing older pendingEntry must not clobber already self-graded entry
  const afterStale = await api(examKey, "/api/sync", { records: { q1: rec(12) }, examHistory: [pendingEntry] });
  assert.equal(afterStale.data.examHistory[0].pendingSelfGrade, 0);
  assert.deepEqual(afterStale.data.examHistory[0].missedIds, ["q1", "q2", "q3", "q9"]);

  // Cap at 20 entries (newest-first, including across merges)
  const manyExams = Array.from({ length: 25 }, (_, i) => ({
    date: 3000 + (24 - i) * 100, total: 5, correct: 4, wrong: 1, blank: 0, pendingSelfGrade: 0, score: 80, elapsedSec: 60, missedIds: [`m${i}`],
  }));
  const capped = await api(examKey, "/api/sync", { records: { q1: rec(13) }, examHistory: manyExams });
  assert.equal(capped.data.examHistory.length, 20);
  assert.equal(capped.data.examHistory[0].date, 3000 + 24 * 100);
}

// Regression: sync_users.record_count stays exact across initial push, delta update, duplicate qid, concurrent merge retry, KV migration, and force=1 reset
const getStoredCount = owner => sql.prepare("SELECT record_count FROM sync_users WHERE owner = ?").get(owner)?.record_count;
const getActualCount = owner => sql.prepare("SELECT COUNT(*) AS n FROM sync_records WHERE owner = ?").get(owner).n;

// 1) Legacy KV migration count
assert.equal(getStoredCount(kvOnlyHash), 2);
assert.equal(getActualCount(kvOnlyHash), 2);

// 2) Initial push
const rcKey = "record-count-test-key";
const rcOwner = "sync:v1:" + sha256(rcKey);
const rc1 = await openApi(rcKey, "/api/sync", { records: { q1: rec(10), q2: rec(20) } });
assert.equal(getStoredCount(rcOwner), 2);
assert.equal(getActualCount(rcOwner), 2);

// 3) Delta update with mix of duplicate qid + new qid
const rc2 = await api(rcKey, "/api/sync?since=" + rc1.rev, { records: { q2: rec(25), q3: rec(30) } });
assert.equal(getStoredCount(rcOwner), 3);
assert.equal(getActualCount(rcOwner), 3);

// 4) Pure duplicate qid update
const rc3 = await api(rcKey, "/api/sync?since=" + rc2.rev, { records: { q1: rec(35), q3: rec(36) } });
assert.equal(getStoredCount(rcOwner), 3);
assert.equal(getActualCount(rcOwner), 3);

// 5) Concurrent merge retry: distinct new qids AND overlapping new qid
await Promise.all([
  api(rcKey, "/api/sync?since=" + rc3.rev, { records: { q4: rec(40), q6: rec(60) } }),
  api(rcKey, "/api/sync?since=" + rc3.rev, { records: { q5: rec(50), q6: rec(61) } }),
]);
assert.equal(getStoredCount(rcOwner), 6);
assert.equal(getActualCount(rcOwner), 6);

// 6) force=1 reset to non-empty and then to empty
await api(rcKey, "/api/sync?force=1", { records: { r1: rec(100), r2: rec(101) } });
assert.equal(getStoredCount(rcOwner), 2);
assert.equal(getActualCount(rcOwner), 2);

await api(rcKey, "/api/sync?force=1", { records: {} });
assert.equal(getStoredCount(rcOwner), 0);
assert.equal(getActualCount(rcOwner), 0);

// 7) Verify every sync_users row across the entire test DB matches actual sync_records count
for (const row of sql.prepare("SELECT owner, record_count FROM sync_users").all()) {
  assert.equal(row.record_count, getActualCount(row.owner), `record_count mismatch for ${row.owner}`);
}

// 8) Auto-migration on legacy schema missing sync_users.record_count
{
  const legacyMig = createMockD1({
    transformSchema: schema => schema.replace(/,\s*record_count INTEGER NOT NULL DEFAULT 0/, ""),
  });
  try {
    const migKey = "legacy-no-record-count-key";
    const migHash = sha256(migKey);
    const migOwner = `sync:v1:${migHash}`;
    legacyMig.sql.prepare(
      "INSERT INTO sync_users(owner, rev, epoch, meta, token) VALUES(?, 10, 0, ?, 't0')"
    ).run(migOwner, JSON.stringify({ version: 1, updatedAt: 10, prefsUpdatedAt: 0, sessionUpdatedAt: 0, prefs: {}, lastSession: {}, examHistory: [] }));
    legacyMig.sql.prepare(
      "INSERT INTO sync_records(owner, qid, rev, body) VALUES(?, 'q1', 10, ?), (?, 'q2', 10, ?)"
    ).run(migOwner, JSON.stringify(rec(10)), migOwner, JSON.stringify(rec(10)));

    const migEnv = { SYNC_DB: legacyMig.db, SYNC_AUTH_FAIL_LIMIT: "100" };
    const getRes = await apiWithEnv(onRequestGet, onRequestPut, migEnv, migKey, "/api/sync");
    assert.equal(getRes.ok, true);
    assert.equal(Object.keys(getRes.data.records).length, 2);
    assert.equal(
      legacyMig.sql.prepare("SELECT record_count FROM sync_users WHERE owner = ?").get(migOwner)?.record_count,
      2,
      "GET should auto-add and backfill sync_users.record_count"
    );

    const putRes = await apiWithEnv(onRequestGet, onRequestPut, migEnv, migKey, `/api/sync?since=${getRes.rev}`, {
      records: { q2: rec(20), q3: rec(25) },
    });
    assert.equal(putRes.ok, true);
    assert.equal(
      legacyMig.sql.prepare("SELECT record_count FROM sync_users WHERE owner = ?").get(migOwner)?.record_count,
      3,
      "PUT after auto-migration should increment record_count accurately"
    );
  } finally {
    legacyMig.sql.close();
  }
}

// 9) Pre-read authorization and streaming 2 MB body limit enforcement on PUT across all five course sync endpoints
{
  function makeTrackedStream(chunkCount, prefix, suffix, chunkSize = 65536) {
    const enc = new TextEncoder();
    const prefixBytes = enc.encode(prefix);
    const padChunk = new Uint8Array(chunkSize).fill(97);
    const suffixBytes = enc.encode(suffix);
    const stats = { bytesRead: 0, chunksRead: 0, cancelled: false };
    let stage = -1;
    const stream = new ReadableStream({
      pull(controller) {
        if (stage === -1) {
          stage = 0;
          stats.bytesRead += prefixBytes.byteLength;
          stats.chunksRead += 1;
          controller.enqueue(prefixBytes);
          return;
        }
        if (stage < chunkCount) {
          stage += 1;
          stats.bytesRead += padChunk.byteLength;
          stats.chunksRead += 1;
          controller.enqueue(padChunk);
          return;
        }
        if (stage === chunkCount) {
          stage += 1;
          stats.bytesRead += suffixBytes.byteLength;
          stats.chunksRead += 1;
          controller.enqueue(suffixBytes);
          return;
        }
        controller.close();
      },
      cancel() {
        stats.cancelled = true;
      },
    }, { highWaterMark: 0 });
    return { stream, stats };
  }

  const unauthIp = "198.51.100.10";
  const unauthIpHash = await getClientIpHash(new Request("https://quiz.test/api/sync", {
    headers: { "CF-Connecting-IP": unauthIp },
  }));
  const failBucket = `sync:authfail:${unauthIpHash}`;
  const getFailCount = () => sql.prepare("SELECT count FROM rate_limits WHERE bucket = ?").get(failBucket)?.count || 0;
  let expectedFails = getFailCount();

  for (const [putFn, path] of [
    [onRequestPut, "/api/sync"],
    [histoPut, "/histology/api/sync"],
    [immunoPut, "/immunology/api/sync"],
    [mayuanPut, "/mayuan/api/sync"],
    [anatomyPut, "/anatomy/api/sync"],
  ]) {
    const { stream, stats } = makeTrackedStream(40, '{"data":{"records":{},"pad":"', '"}}');
    const res = await putFn({
      request: new Request(`https://quiz.test${path}`, {
        method: "PUT",
        headers: { "X-Sync-Key": "inert-unreg-key", "CF-Connecting-IP": unauthIp },
        body: stream,
        duplex: "half",
      }),
      env: { SYNC_DB: db, DISABLE_NEW_SYNC_KEYS: "1", SYNC_AUTH_FAIL_LIMIT: "100" },
    });
    assert.equal(res.status, 403, `expected 403 for unauthenticated PUT ${path}`);
    assert.equal((await res.json()).code, "registration_paused");
    assert.equal(stats.bytesRead, 0, `expected 0 bytes read for unauthenticated PUT ${path}`);
    expectedFails += 1;
    assert.equal(getFailCount(), expectedFails, `expected authfail count to increment for ${path}`);
  }

  // Pending and sync-disabled accounts are also rejected before reading any PUT body bytes
  const pendingKey = "pending-stream-key";
  const disabledKey = "disabled-stream-key";
  sql.prepare(
    `INSERT INTO passphrase_accounts (key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled, created_at, updated_at)
     VALUES (?, 'Pending', 'pe****ey', 'pending', 0, 1, 0, 1, 1),
            (?, 'Disabled', 'di****ey', 'active', 0, 0, 0, 1, 1)`
  ).run(sha256(pendingKey), sha256(disabledKey));

  for (const [k, expectedCode] of [[pendingKey, "passphrase_pending"], [disabledKey, "sync_disabled"]]) {
    const { stream, stats } = makeTrackedStream(40, '{"data":{"records":{},"pad":"', '"}}');
    const res = await onRequestPut({
      request: new Request("https://quiz.test/api/sync", {
        method: "PUT",
        headers: { "X-Sync-Key": k, "CF-Connecting-IP": unauthIp },
        body: stream,
        duplex: "half",
      }),
      env: { SYNC_DB: db, DISABLE_NEW_SYNC_KEYS: "1", SYNC_AUTH_FAIL_LIMIT: "100" },
    });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).code, expectedCode);
    assert.equal(stats.bytesRead, 0);
    expectedFails += 1;
    assert.equal(getFailCount(), expectedFails);
  }

  // Active key with 2.5 MiB streaming body cancels immediately past 2 MiB and returns 413
  const { stream: oversizedStream, stats: oversizedStats } = makeTrackedStream(40, '{"data":{"records":{},"pad":"', '"}}');
  const oversizedRes = await onRequestPut({
    request: new Request("https://quiz.test/api/sync", {
      method: "PUT",
      headers: { "X-Sync-Key": approvedKey, "CF-Connecting-IP": "198.51.100.11" },
      body: oversizedStream,
      duplex: "half",
    }),
    env: { SYNC_DB: db, DISABLE_NEW_SYNC_KEYS: "1" },
  });
  assert.equal(oversizedRes.status, 413);
  assert.equal((await oversizedRes.json()).error, "同步数据超出 2 MB 上限");
  assert.equal(oversizedStats.cancelled, true);
  assert(
    oversizedStats.bytesRead <= 2 * 1024 * 1024 + 65536,
    `expected sync stream to stop within one 64 KiB chunk past 2 MiB, got ${oversizedStats.bytesRead}`
  );

  // Active key with invalid JSON still returns localized 400 error
  const badJsonRes = await onRequestPut({
    request: new Request("https://quiz.test/api/sync", {
      method: "PUT",
      headers: { "X-Sync-Key": approvedKey, "CF-Connecting-IP": "198.51.100.11" },
      body: "{not-json",
    }),
    env: { SYNC_DB: db, DISABLE_NEW_SYNC_KEYS: "1" },
  });
  assert.equal(badJsonRes.status, 400);
  assert.equal((await badJsonRes.json()).error, "JSON 格式无效");
}

// 10) Custom tags concurrent LWW set merge & tombstone non-resurrection (zero D1 schema changes)
{
  const tagSyncKey = "custom-tag-merge-sync-key";
  const tagD1 = createMockD1();
  try {
    const tagEnv = { SYNC_DB: tagD1.db, ALLOW_OPEN_SYNC_REGISTRATION: "1", SYNC_AUTH_FAIL_LIMIT: "100" };
    // Device A adds "期中重点" at t=1000
    const devA = await apiWithEnv(onRequestGet, onRequestPut, tagEnv, tagSyncKey, "/api/sync", {
      records: {
        "ch1-a1-01": {
          ...rec(1000),
          tags: ["期中重点"],
          tagMeta: { "期中重点": { active: true, ts: 1000 } },
        },
      },
    });
    assert.equal(devA.ok, true);
    assert.deepEqual(devA.data.records["ch1-a1-01"].tags, ["期中重点"]);

    // Device B (offline, older base) adds "酶动力学" at t=1050 without knowing about "期中重点"
    const devB = await apiWithEnv(onRequestGet, onRequestPut, tagEnv, tagSyncKey, "/api/sync?since=0", {
      records: {
        "ch1-a1-01": {
          ...rec(1050),
          tags: ["酶动力学"],
          tagMeta: { "酶动力学": { active: true, ts: 1050 } },
        },
      },
    });
    assert.equal(devB.ok, true);
    assert.deepEqual(
      devB.data.records["ch1-a1-01"].tags,
      ["期中重点", "酶动力学"],
      "Concurrent tag additions on two devices must preserve both tags"
    );

    // Device B deletes "期中重点" at t=2000 (tombstone)
    const devBDel = await apiWithEnv(onRequestGet, onRequestPut, tagEnv, tagSyncKey, `/api/sync?since=${devB.rev}`, {
      records: {
        "ch1-a1-01": {
          ...rec(2000),
          tags: ["酶动力学"],
          tagMeta: {
            "期中重点": { active: false, ts: 2000 },
            "酶动力学": { active: true, ts: 1050 },
          },
        },
      },
    });
    assert.equal(devBDel.ok, true);
    assert.deepEqual(devBDel.data.records["ch1-a1-01"].tags, ["酶动力学"]);

    // Stale Device A pushes its old snapshot where "期中重点" was active at t=1000
    const staleA = await apiWithEnv(onRequestGet, onRequestPut, tagEnv, tagSyncKey, "/api/sync?since=0", {
      records: {
        "ch1-a1-01": {
          ...rec(1000),
          tags: ["期中重点"],
          tagMeta: { "期中重点": { active: true, ts: 1000 } },
        },
      },
    });
    assert.equal(staleA.ok, true);
    assert.deepEqual(
      staleA.data.records["ch1-a1-01"].tags,
      ["酶动力学"],
      "Older device snapshot must NOT resurrect a tag deleted with a newer tombstone"
    );
    assert.equal(staleA.data.records["ch1-a1-01"].tagMeta["期中重点"].active, false);
    assert.equal(staleA.data.records["ch1-a1-01"].tagMeta["期中重点"].ts, 2000);
  } finally {
    tagD1.sql.close();
  }
}

// Theme preference sync round-trip ("system", "paper") & app.js applyPrefs non-silent prefs event dispatch
{
  const themeKey = "theme-sync-test";
  const putSystem = await openApi(themeKey, "/api/sync", {
    records: {},
    prefs: { theme: "system", fontSize: "md" },
    prefsUpdatedAt: 1000,
  });
  assert.equal(putSystem.data.prefs.theme, "system", "Server sync must preserve 'system' theme preference");
  const getSystem = await api(themeKey, "/api/sync");
  assert.equal(getSystem.data.prefs.theme, "system");

  const putPaper = await api(themeKey, `/api/sync?since=${getSystem.rev}`, {
    records: {},
    prefs: { theme: "paper", fontSize: "lg" },
    prefsUpdatedAt: 2000,
  });
  assert.equal(putPaper.data.prefs.theme, "paper", "Server sync must preserve 'paper' theme preference");

  // Verify app.js applyPrefs emits non-silent source:'prefs' event while guarding against sync write loops
  const fs = await import("node:fs");
  const appSource = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");
  assert.match(
    appSource,
    /window\.MedicalQuizTheme\.setTheme\(theme,\s*\{\s*persist:\s*true,\s*silent:\s*false,\s*source:\s*"prefs"\s*\}\)/,
    "applyPrefs must call MedicalQuizTheme.setTheme with silent: false and source: 'prefs'"
  );
  assert.match(
    appSource,
    /detail\.source\s*===\s*"prefs"/,
    "app.js MedicalQuizTheme.onChange listener must guard against detail.source === 'prefs' to avoid sync write loops"
  );
}

sql.close();
console.log("OK: KV migration, isolation, shared passphrase dual-course isolation, registration pause gating, exclusion tags sync, custom tags LWW merge & tombstones, examHistory analytics sync, concurrent updates, deltas, resets, full quiz, CORS allowlist, brute-force lock, IP rate limit, D1 round-trip budgets, missing-table fallback, pre-read auth & 2 MB streaming limit");
