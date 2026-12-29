import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createMockD1, sha256 } from "./_lib/mock-d1.mjs";
import { onRequestGet, onRequestPost } from "../functions/api/corrections.js";
import { onRequestPatch } from "../functions/api/admin.js";

const { db, sql } = createMockD1();
const [admin, a, b, disabled] = Array.from({ length: 4 }, () => randomUUID());
const env = {
  SYNC_DB: db, ADMIN_PASSPHRASE_HASH: sha256(admin),
  ASSETS: { fetch: url => new Response(readFileSync(new URL(".." + new URL(url).pathname, import.meta.url))) },
};
const insert = sql.prepare(`INSERT INTO passphrase_accounts
  (key_hash,label,key_hint,status,is_admin,sync_enabled,ai_enabled,created_at,updated_at)
  VALUES (?, ?, '***', ?, 0, 0, 0, 1, 1)`);
for (const key of [a,b,disabled]) insert.run(sha256(key), randomUUID(), key === disabled ? "disabled" : "active");

async function call(method, key, body, expected = 200, course = "biochem") {
  const handler = { GET: onRequestGet, POST: onRequestPost, PATCH: onRequestPatch }[method];
  const request = new Request("https://quiz.test/api/" + (method === "PATCH" ? "admin" : "corrections?course=" + course), {
    method, headers: { "X-Sync-Key": key, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const res = await handler({ request, env });
  const data = await res.json();
  assert.equal(res.status, expected, JSON.stringify(data));
  return data;
}

try {
  sql.exec("DROP TABLE correction_votes; DROP TABLE correction_settings");
  const vote = { chapter: 1, question: "ch01-term-001", reason: "quality" };
  const set = (threshold, key = admin, status) => call("PATCH", key, { action: "correction_threshold", threshold }, status);
  assert.equal((await call("GET", "")).threshold, null);
  await call("POST", "", vote, 401);
  await call("POST", disabled, vote, 403);
  await call("POST", a, { ...vote, question: "fake" }, 404);
  await call("POST", a, { ...vote, reason: "other" }, 400);
  await set(1, a, 403);
  await set(0, admin, 400);
  await call("POST", a, vote);
  assert.equal((await call("POST", a, vote)).items[0].votes, 1);
  assert.deepEqual((await call("GET", "", undefined, 200, "immunology")).items, []);
  const publicView = (await call("GET", "")).items[0];
  assert.equal(publicView.voted, 0);
  assert.equal(publicView.resolved, 0);
  assert.ok(!JSON.stringify(publicView).includes(sha256(a)));
  await set(2);
  const result = (await call("POST", b, { ...vote, reason: "scope" })).items[0];
  assert.deepEqual(result, { question: vote.question, chapter: 1, votes: 2, resolved: 1, voted: 1, quality: 1, scope: 1 });
  await set(5);
  assert.equal((await call("GET", "")).items[0].resolved, 1);
  await call("POST", a, vote, 200, "immunology");
  await set(1);
  assert.equal((await call("GET", "", undefined, 200, "immunology")).items[0].resolved, 1);
  console.log("Corrections tests passed");
} finally {
  sql.close();
}
