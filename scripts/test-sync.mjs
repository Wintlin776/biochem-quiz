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
    return {
      bind(...args) {
        return {
          first: async () => statement.get(...args),
          all: async () => ({ results: statement.all(...args) }),
          run: () => ({ meta: statement.run(...args) }),
        };
      },
    };
  },
  async batch(queries) {
    sql.exec("BEGIN");
    try {
      const results = queries.map(q => q.run());
      sql.exec("COMMIT");
      return results;
    } catch (err) {
      sql.exec("ROLLBACK");
      throw err;
    }
  },
};
const kv = new Map();
const strictEnv = { SYNC_DB: db, SYNC_KV: { get: async k => kv.get(k) }, SYNC_AUTH_FAIL_LIMIT: "100" };
// Legacy (unmanaged) keys below rely on the explicit opt-in; default-deny is tested at the end.
const env = { ...strictEnv, SYNC_ALLOW_UNMANAGED_KEYS: "1" };
const openEnv = { ...strictEnv, ALLOW_OPEN_SYNC_REGISTRATION: "1" };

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
const hash = "sync:v1:" + createHash("sha256").update(key).digest("hex");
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
const sharedHex = createHash("sha256").update(sharedKey).digest("hex");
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
const overridePausedEnv = { ...env, DISABLE_NEW_SYNC_KEYS: "1", ALLOW_OPEN_SYNC_REGISTRATION: "1" };
const usersBeforePause = sql.prepare("SELECT count(*) AS n FROM sync_users").get().n;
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

// Explicit opt-in DISABLE_NEW_SYNC_KEYS=0 also restores open registration
const legacyOpenEnv = { ...strictEnv, DISABLE_NEW_SYNC_KEYS: "0" };
assert.equal((await rawApiWith(onRequestGet, onRequestPut, legacyOpenEnv, "brand-new-key", "/api/sync")).status, 200);

// Env-configured admin without a passphrase_accounts row can sync when registration is closed by default
const envAdminKey = "env-admin-sync-key";
const envAdminHex = createHash("sha256").update(envAdminKey).digest("hex");
const adminDefaultEnv = { ...strictEnv, ADMIN_PASSPHRASE_HASH: envAdminHex };
const adminGetRes = await rawApiWith(onRequestGet, onRequestPut, adminDefaultEnv, envAdminKey, "/api/sync");
assert.equal(adminGetRes.status, 200);
assert.equal(adminGetRes.body.exists, false);
const adminPutRes = await rawApiWith(histoGet, histoPut, adminDefaultEnv, envAdminKey, "/histology/api/sync", { records: { "h01-admin-1": rec(50) } });
assert.equal(adminPutRes.status, 200);
assert.deepEqual(Object.keys(adminPutRes.body.data.records), ["h01-admin-1"]);

// Active passphrase_accounts user can sync under default fail-closed env without pre-existing sync_users row
const approvedKey = "approved-member-key";
const approvedHex = createHash("sha256").update(approvedKey).digest("hex");
sql.prepare(
  `INSERT INTO passphrase_accounts
   (key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled, created_at, updated_at)
   VALUES (?, 'Approved', 'ap****ey', 'active', 0, 1, 0, 1, 1)`
).run(approvedHex);
const approvedPut = await rawApiWith(onRequestGet, onRequestPut, strictEnv, approvedKey, "/api/sync", { records: { "ch01-app-1": rec(60) } });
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
const kvOnlyHash = "sync:v1:" + createHash("sha256").update(kvOnlyKey).digest("hex");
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

// Per-IP request rate limit (SYNC_IP_RPM_LIMIT=2)
const rpmEnv = { ...env, SYNC_IP_RPM_LIMIT: "2" };
const rpmCall = () => onRequestGet({ env: rpmEnv, request: new Request("https://quiz.test/api/sync", { headers: { "X-Sync-Key": key, "CF-Connecting-IP": "203.0.113.9" } }) });
assert.equal((await rpmCall()).status, 200);
assert.equal((await rpmCall()).status, 200);
assert.equal((await rpmCall()).status, 429);

// Default-deny: without SYNC_ALLOW_UNMANAGED_KEYS, unmanaged sync_users / KV keys are rejected (403)
// across all five routes, while active passphrase_accounts members and env admins are allowed.
sql.exec("DELETE FROM rate_limits");
const strictPausedEnv = { ...strictEnv, DISABLE_NEW_SYNC_KEYS: "1" };
for (const [getFn, putFn, path] of [
  [onRequestGet, onRequestPut, "/api/sync"],
  [histoGet, histoPut, "/histology/api/sync"],
  [immunoGet, immunoPut, "/immunology/api/sync"],
  [mayuanGet, mayuanPut, "/mayuan/api/sync"],
  [anatomyGet, anatomyPut, "/anatomy/api/sync"],
]) {
  for (const unmanagedKey of ["bio-only-key", kvOnlyKey]) {
    const gStrict = await rawApiWith(getFn, putFn, strictEnv, unmanagedKey, path);
    assert.equal(gStrict.status, 403);
    assert.equal(gStrict.body.code, "registration_paused");
    const pPaused = await rawApiWith(getFn, putFn, strictPausedEnv, unmanagedKey, path, { records: { q1: rec(1) } });
    assert.equal(pPaused.status, 403);
    assert.equal(pPaused.body.code, "registration_paused");
  }
}

const managedKey = "managed-member-sync-01";
const managedHex = createHash("sha256").update(managedKey).digest("hex");
sql.prepare(
  `INSERT INTO passphrase_accounts (
    key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled, created_at, updated_at
  ) VALUES (?, 'Managed', 'ma****01', 'active', 0, 1, 0, 1, 1)`
).run(managedHex);
const managedPut = await rawApiWith(onRequestGet, onRequestPut, strictPausedEnv, managedKey, "/api/sync", { records: { m1: rec(50) } });
assert.equal(managedPut.status, 200);
const managedGet = await rawApiWith(onRequestGet, onRequestPut, strictPausedEnv, managedKey, "/api/sync");
assert.equal(managedGet.status, 200);
assert.equal(managedGet.body.data.records.m1.note, "test50");

const strictAdminKey = "env-admin-sync-only-key";
const strictAdminEnv = { ...strictPausedEnv, ADMIN_PASSPHRASE_HASH: createHash("sha256").update(strictAdminKey).digest("hex") };
const adminPut = await rawApiWith(histoGet, histoPut, strictAdminEnv, strictAdminKey, "/histology/api/sync", { records: { a1: rec(60) } });
assert.equal(adminPut.status, 200);
const adminGet = await rawApiWith(histoGet, histoPut, strictAdminEnv, strictAdminKey, "/histology/api/sync");
assert.equal(adminGet.status, 200);
assert.equal(adminGet.body.data.records.a1.note, "test60");

sql.close();
console.log("OK: KV migration, isolation, shared passphrase dual-course isolation, registration pause gating, exclusion tags sync, concurrent updates, deltas, resets, full quiz, CORS allowlist, brute-force lock, IP rate limit, managed-account default deny");
