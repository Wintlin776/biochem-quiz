import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { onRequestGet, onRequestPut } from "../functions/api/sync.js";
import { onRequestGet as histoGet, onRequestPut as histoPut } from "../functions/histology/api/sync.js";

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
const env = { SYNC_DB: db, SYNC_KV: { get: async k => kv.get(k) } };

async function apiWith(getFn, putFn, key, url = "/api/sync", body) {
  const request = new Request(new URL(url, "https://quiz.test"), {
    headers: { "X-Sync-Key": key },
    method: body ? "PUT" : "GET",
    body: body ? JSON.stringify(body) : undefined,
  });
  const response = await (body ? putFn : getFn)({ env, request });
  const result = await response.json();
  assert(response.ok, JSON.stringify(result));
  return result;
}
const api = (key, url, body) => apiWith(onRequestGet, onRequestPut, key, url, body);
const histoApi = (key, url, body) => apiWith(histoGet, histoPut, key, url, body);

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

// Shared passphrase isolation across biochemistry and histology in the same D1 DB
const sharedKey = "shared-pass-123";
const sharedHex = createHash("sha256").update(sharedKey).digest("hex");
await api(sharedKey, "/api/sync", { records: { "ch01-a1-001": rec(100) } });
await histoApi(sharedKey, "/histology/api/sync", { records: { "h01-a1-001": rec(200) } });
const bioShared = await api(sharedKey, "/api/sync");
const histoShared = await histoApi(sharedKey, "/histology/api/sync");
assert.deepEqual(Object.keys(bioShared.data.records), ["ch01-a1-001"]);
assert.deepEqual(Object.keys(histoShared.data.records), ["h01-a1-001"]);

// Force-resetting one course must not affect the other sharing the same passphrase
await api(sharedKey, "/api/sync?force=1", { records: {} });
assert.equal(Object.keys((await api(sharedKey, "/api/sync")).data.records).length, 0);
assert.deepEqual(Object.keys((await histoApi(sharedKey, "/histology/api/sync")).data.records), ["h01-a1-001"]);

const owners = sql.prepare("SELECT owner FROM sync_users WHERE owner LIKE ? ORDER BY owner").all("%:" + sharedHex).map(r => r.owner);
assert.deepEqual(owners, ["histology:v1:" + sharedHex, "sync:v1:" + sharedHex]);
assert.equal(sql.prepare("SELECT count(*) AS n FROM sync_users").get().n, 4);
sql.close();
console.log("OK: KV migration, isolation, shared passphrase dual-course isolation, concurrent updates, deltas, resets, full quiz");
