import assert from "node:assert/strict";
import { createMockD1, sha256 } from "./_lib/mock-d1.mjs";
import * as adminFn from "../functions/api/admin.js";
import * as siteStatusFn from "../functions/api/site-status.js";
import * as noticesFn from "../functions/api/notices.js";
import {
  COURSE_IDS,
  COURSE_ID_SET,
  COURSE_SYNC_NAMESPACES,
  serializeAccount,
} from "../functions/_lib/accounts.js";
import * as applyFn from "../functions/api/passphrase-apply.js";
import * as aiFn from "../functions/api/ai.js";
import * as reactionsFn from "../functions/api/reactions.js";
import * as syncFn from "../functions/api/sync.js";
import * as histologySyncFn from "../functions/histology/api/sync.js";
import * as immunologySyncFn from "../functions/immunology/api/sync.js";
import * as mayuanSyncFn from "../functions/mayuan/api/sync.js";
import * as anatomySyncFn from "../functions/anatomy/api/sync.js";

const { sql, db: baseDb } = createMockD1();
const queryLog = [];
const db = {
  ...baseDb,
  prepare(text) {
    queryLog.push(text);
    return baseDb.prepare(text);
  },
};
const adminKey = "owner-admin-pass-999";
const adminHash = sha256(adminKey);
const now = Date.now();
sql.prepare(
  `INSERT INTO passphrase_accounts (
    key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
    ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total,
    last_seen_at, last_ai_at, last_sync_at, created_at, updated_at
  ) VALUES (?, '管理员', '主口令', 'active', 1, 1, 1, NULL, 0, 0, 0, 0, 0, 0, ?, ?)`
).run(adminHash, now, now);

const kvStore = new Map();
const syncKv = {
  async get(key) {
    return kvStore.has(key) ? kvStore.get(key) : null;
  },
  async put(key, val) {
    kvStore.set(key, String(val));
  },
  async delete(key) {
    kvStore.delete(key);
  },
};

const env = {
  SYNC_DB: db,
  SYNC_KV: syncKv,
  GEMINI_API_KEY: "mock-gemini-key",
  DISABLE_NEW_SYNC_KEYS: "1",
  MAX_MEMBER_KEYS: "10", // legacy env var: must be ignored now that member passphrases are uncapped
  APPLY_IP_HOUR_LIMIT: "20",
};

const origFetch = globalThis.fetch;
globalThis.fetch = async () => {
  const enc = new TextEncoder();
  const events = [
    `event: interaction.created\ndata: ${JSON.stringify({ interaction: { id: "inter_adm_1", status: "in_progress" }, event_type: "interaction.created" })}\n\n`,
    `event: step.delta\ndata: ${JSON.stringify({ delta: { type: "text", text: "你好" }, event_type: "step.delta" })}\n\n`,
    `event: interaction.completed\ndata: ${JSON.stringify({ interaction: { id: "inter_adm_1", status: "completed", usage: { total_tokens: 321 } }, event_type: "interaction.completed" })}\n\n`,
  ];
  return new Response(new ReadableStream({
    start(ctrl) { for (const e of events) ctrl.enqueue(enc.encode(e)); ctrl.close(); },
  }), { status: 200, headers: { "Content-Type": "text/event-stream" } });
};

const waitUntilPromises = [];
const ctxFor = (path, method, { key, body, ip = "198.51.100.1", envOverrides = null } = {}) => {
  const headers = { "Content-Type": "application/json", "CF-Connecting-IP": ip };
  if (key) headers["X-Sync-Key"] = key;
  return {
    request: new Request(`https://biochem-quiz-alo.pages.dev${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
    env: envOverrides ? { ...env, ...envOverrides } : env,
    waitUntil: p => waitUntilPromises.push(p),
  };
};

async function flush() {
  while (waitUntilPromises.length) {
    const p = waitUntilPromises.shift();
    await p;
  }
}

try {
  // 1. Non-admin cannot access /api/admin
  assert.equal((await adminFn.onRequestGet(ctxFor("/api/admin", "GET"))).status, 401);
  assert.equal((await adminFn.onRequestGet(ctxFor("/api/admin", "GET", { key: "some-random-key" }))).status, 403);

  // 2. Public self-application creates pending account
  const memberKey = "xiaoming-pass-2026";
  const memberHash = sha256(memberKey);
  const applyRes = await applyFn.onRequestPost(ctxFor("/api/passphrase-apply", "POST", {
    body: { label: "小明", passphrase: memberKey },
    ip: "198.51.100.2",
  }));
  assert.equal(applyRes.status, 201);
  await flush();

  // Duplicate gets an indistinguishable 201 (no existence oracle) and creates nothing new
  const dupRes = await applyFn.onRequestPost(ctxFor("/api/passphrase-apply", "POST", {
    body: { label: "小明2", passphrase: memberKey },
    ip: "198.51.100.2",
  }));
  assert.equal(dupRes.status, 201);
  assert.equal((await dupRes.json()).status, "pending");
  assert.equal(sql.prepare("SELECT label FROM passphrase_accounts WHERE key_hash = ?").get(memberHash).label, "小明");
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM passphrase_accounts WHERE is_admin = 0").get().n, 1);

  const capped = await applyFn.onRequestPost({
    ...ctxFor("/api/passphrase-apply", "POST", {
      body: { label: "重复申请", passphrase: "another-application" },
      ip: "198.51.100.2",
    }),
    env: { ...env, MAX_PENDING_PER_IP: "1" },
  });
  assert.equal(capped.status, 429);
  assert.equal((await capped.json()).code, "rate_limited");
  assert.ok(Number(capped.headers.get("Retry-After")) > 0);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM passphrase_accounts WHERE is_admin = 0").get().n, 1);

  // Pending account blocked on BOTH /api/sync and /api/ai
  const syncPending = await syncFn.onRequestGet(ctxFor("/api/sync", "GET", { key: memberKey }));
  assert.equal(syncPending.status, 403);
  assert.equal((await syncPending.json()).code, "passphrase_pending");

  const aiPending = await aiFn.onRequestPost(ctxFor("/api/ai", "POST", {
    key: memberKey,
    body: { prompt: "hi", question: { stem: "s" } },
  }));
  assert.equal(aiPending.status, 403);
  assert.equal((await aiPending.json()).code, "passphrase_pending");

  // 3. Admin approves with syncEnabled=true, aiEnabled=false
  const approveRes = await adminFn.onRequestPatch(ctxFor("/api/admin", "PATCH", {
    key: adminKey,
    body: { keyHash: memberHash, status: "active", syncEnabled: true, aiEnabled: false },
  }));
  assert.equal(approveRes.status, 200);

  // Sync works (even with DISABLE_NEW_SYNC_KEYS=1!), pushes a record
  const syncPut = await syncFn.onRequestPut(ctxFor("/api/sync", "PUT", {
    key: memberKey,
    body: { data: { records: { "ch01-a1-001": { status: "correct", updatedAt: Date.now() } }, prefs: {}, lastSession: {}, examHistory: [] } },
  }));
  assert.equal(syncPut.status, 200);
  await flush();

  // AI denied + logged as ai_denied
  const aiDenied = await aiFn.onRequestPost(ctxFor("/api/ai", "POST", {
    key: memberKey,
    body: { prompt: "帮我看看", question: { stem: "s" } },
  }));
  assert.equal(aiDenied.status, 403);
  assert.equal((await aiDenied.json()).code, "ai_disabled");
  await flush();

  // 4. Admin enables Gemini AI for member -> immediately works & logs ai_ask + tokens
  assert.equal((await adminFn.onRequestPatch(ctxFor("/api/admin", "PATCH", {
    key: adminKey,
    body: { keyHash: memberHash, aiEnabled: true, aiDailyLimit: 5 },
  }))).status, 200);

  const aiOk = await aiFn.onRequestPost(ctxFor("/api/ai", "POST", {
    key: memberKey,
    body: { course: "biochem", prompt: "解释一下维生素PP", question: { chapter: 10, num: 45, stem: "维生素PP" } },
  }));
  assert.equal(aiOk.status, 200);
  await aiOk.text();
  await flush();

  // 5. Admin revokes Gemini AI -> immediately blocked again
  assert.equal((await adminFn.onRequestPatch(ctxFor("/api/admin", "PATCH", {
    key: adminKey,
    body: { keyHash: memberHash, aiEnabled: false },
  }))).status, 200);
  const aiRevoked = await aiFn.onRequestPost(ctxFor("/api/ai", "POST", {
    key: memberKey,
    body: { prompt: "再问一次", question: { stem: "s" } },
  }));
  assert.equal(aiRevoked.status, 403);
  assert.equal((await aiRevoked.json()).code, "ai_disabled");
  await flush();

  // 6a. Pending queue is capped (MAX_PENDING_APPLICATIONS default 3) and does not occupy member slots
  const pendingKeys = ["pending-a-key-1", "pending-b-key-2", "pending-c-key-3"];
  for (const [i, k] of pendingKeys.entries()) {
    assert.equal((await applyFn.onRequestPost(ctxFor("/api/passphrase-apply", "POST", {
      body: { label: `待审${i}`, passphrase: k },
      ip: "198.51.100.3",
    }))).status, 201);
  }
  const pendingFull = await applyFn.onRequestPost(ctxFor("/api/passphrase-apply", "POST", {
    body: { label: "待审4", passphrase: "pending-d-key-4" },
    ip: "198.51.100.4",
  }));
  assert.equal(pendingFull.status, 403);
  assert.equal((await pendingFull.json()).code, "pending_full");

  // 6b. Batch create 9 more members (total 10) even with 3 pending; no total cap, only a per-request batch bound
  const batchRes = await adminFn.onRequestPost(ctxFor("/api/admin", "POST", {
    key: adminKey,
    body: { action: "batch_create", prefix: "同学", count: 9, syncEnabled: true, aiEnabled: false },
  }));
  assert.equal(batchRes.status, 201);
  const batchData = await batchRes.json();
  assert.equal(batchData.created.length, 9);
  assert.equal(batchData.remainingSlots, null);

  const oversizedBatch = await adminFn.onRequestPost(ctxFor("/api/admin", "POST", {
    key: adminKey,
    body: { action: "batch_create", prefix: "超量", count: 51 },
  }));
  assert.equal(oversizedBatch.status, 400);

  // Self-service applications are still bounded by the pending queue, never by a member total
  const overApply = await applyFn.onRequestPost(ctxFor("/api/passphrase-apply", "POST", {
    body: { label: "第11人", passphrase: "eleventh-person-key" },
    ip: "198.51.100.9",
  }));
  assert.equal(overApply.status, 403);
  assert.equal((await overApply.json()).code, "pending_full");

  // 7. Admin cannot delete self; deleting 1 member frees a slot
  assert.equal((await adminFn.onRequestDelete(ctxFor("/api/admin", "DELETE", {
    key: adminKey,
    body: { keyHash: adminHash },
  }))).status, 400);

  const delTarget = batchData.created[0].keyHash;
  assert.equal((await adminFn.onRequestDelete(ctxFor("/api/admin", "DELETE", {
    key: adminKey,
    body: { keyHash: delTarget },
  }))).status, 200);

  const refill = await adminFn.onRequestPost(ctxFor("/api/admin", "POST", {
    key: adminKey,
    body: { action: "create", label: "补位同学" },
  }));
  assert.equal(refill.status, 201);

  // 8. Admin GET dashboard shows enriched progress, tokens & activities
  const dashRes = await adminFn.onRequestGet(ctxFor("/api/admin", "GET", { key: adminKey }));
  assert.equal(dashRes.status, 200);
  const dash = await dashRes.json();
  assert.equal(dash.summary.memberCount, 10);
  assert.equal(dash.summary.memberLimit, null);
  const xm = dash.accounts.find(a => a.keyHash === memberHash);
  assert.equal(xm.biochemDone, 1);
  assert.equal(xm.immunologyDone, 0);
  assert.equal(xm.mayuanDone, 0);
  assert.equal(xm.anatomyDone, 0);
  assert.equal(xm.todayAiCount, 1);
  assert.equal(xm.aiRequestsTotal, 1);
  assert.equal(xm.aiTokensTotal, 321);
  assert.equal(xm.aiDailyLimit, 5);
  assert(dash.activities.some(a => a.action === "ai_ask" && a.detail.tokens === 321));
  assert(dash.activities.some(a => a.action === "ai_denied"));
  assert(dash.activities.some(a => a.action === "sync_push"));
  assert(dash.activities.some(a => a.action === "apply"));

  // 9. Regression: section=activities&action=ai_denied matches full load without querying sync_records
  queryLog.length = 0;
  const fullDeniedRes = await adminFn.onRequestGet(ctxFor("/api/admin?action=ai_denied", "GET", { key: adminKey }));
  assert.equal(fullDeniedRes.status, 200);
  const fullDenied = await fullDeniedRes.json();
  assert(!queryLog.some(q => /\bsync_records\b/i.test(q)), "Full GET /api/admin must not query sync_records");

  queryLog.length = 0;
  const secDeniedRes = await adminFn.onRequestGet(ctxFor("/api/admin?section=activities&action=ai_denied", "GET", { key: adminKey }));
  assert.equal(secDeniedRes.status, 200);
  const secDenied = await secDeniedRes.json();
  assert.equal(secDenied.ok, true);
  assert.equal(secDenied.summary, undefined);
  assert.equal(secDenied.accounts, undefined);
  assert.deepEqual(secDenied.activities, fullDenied.activities);
  assert(secDenied.activities.length > 0 && secDenied.activities.every(a => a.action === "ai_denied"));
  assert(!queryLog.some(q => /\bsync_records\b/i.test(q)), "section=activities must not query sync_records");
  assert(!queryLog.some(q => /\bsync_users\b/i.test(q)), "section=activities must not query sync_users");
  assert(!queryLog.some(q => /\buser_reactions\b/i.test(q)), "section=activities must not query user_reactions");

  // 10. Regression: verify EXPLAIN QUERY PLAN for indexed admin queries
  const explainText = (q, ...params) => sql.prepare(`EXPLAIN QUERY PLAN ${q}`).all(...params).map(r => r.detail).join(" | ");
  const actPlan = explainText(
    "SELECT id, key_hash, action, course, detail, ip_hash, created_at FROM activity_logs WHERE action = ? ORDER BY created_at DESC LIMIT 80",
    "ai_denied"
  );
  assert(actPlan.includes("SEARCH activity_logs USING INDEX activity_logs_action (action=?)"), `Unexpected activity plan: ${actPlan}`);
  assert(!actPlan.includes("SCAN activity_logs"), `Unexpected full scan in activity plan: ${actPlan}`);
  assert(!actPlan.includes("USE TEMP B-TREE FOR ORDER BY"), `Unexpected temp B-tree in activity plan: ${actPlan}`);

  const ratePlan = explainText(
    "SELECT bucket, count FROM rate_limits WHERE bucket IN (?, ?) AND expires_at > ?",
    "ai:day:a:2026-01-01",
    "ai:day:b:2026-01-01",
    now
  );
  assert(ratePlan.includes("SEARCH rate_limits USING INDEX sqlite_autoindex_rate_limits_1 (bucket=?)"), `Unexpected rate_limits plan: ${ratePlan}`);

  const syncUsersPlan = explainText(
    "SELECT owner, record_count FROM sync_users WHERE owner IN (?, ?)",
    `sync:v1:${memberHash}`,
    `histology:v1:${memberHash}`
  );
  assert(syncUsersPlan.includes("SEARCH sync_users USING INDEX sqlite_autoindex_sync_users_1 (owner=?)"), `Unexpected sync_users plan: ${syncUsersPlan}`);

  // 11. Regression: DELETE /api/admin records a revoked tombstone AND purges sync_users,
  //     sync_records, user_reactions, and SYNC_KV by default, blocking sync/reactions/AI and releasing quota.
  // Seed an unrelated legacy unmanaged sync_users profile to verify it is preserved.
  const legacyKey = "legacy-unmanaged-user-2026";
  const legacyHash = sha256(legacyKey);
  sql.prepare(
    "INSERT INTO sync_users (owner, rev, epoch, meta, token) VALUES (?, 1, 1, '{}', 'tok-legacy')"
  ).run(`sync:v1:${legacyHash}`);

  // Free one slot from the full 10/10 roster and create a member who syncs & reacts
  assert.equal((await adminFn.onRequestDelete(ctxFor("/api/admin", "DELETE", {
    key: adminKey,
    body: { keyHash: batchData.created[1].keyHash },
  }))).status, 200);

  const revokedKey = "revoked-member-2026";
  const revokedHash = sha256(revokedKey);
  const createRevokedRes = await adminFn.onRequestPost(ctxFor("/api/admin", "POST", {
    key: adminKey,
    body: { action: "create", label: "Revoked Member", passphrase: revokedKey, syncEnabled: true, aiEnabled: true },
  }));
  assert.equal(createRevokedRes.status, 201);
  assert.equal((await createRevokedRes.json()).remainingSlots, null);

  // Seed legacy KV entry as well as D1 sync_users/sync_records across all 5 courses and user_reactions
  await syncKv.put(`sync:v1:${revokedHash}`, JSON.stringify({ records: { q0: { status: "correct", updatedAt: 1 } } }));
  assert.equal((await syncFn.onRequestPut(ctxFor("/api/sync", "PUT", {
    key: revokedKey,
    ip: "198.51.100.20",
    body: { data: { records: { q1: { status: "correct", updatedAt: 1 } } } },
  }))).status, 200);
  assert.equal((await histologySyncFn.onRequestPut(ctxFor("/histology/api/sync", "PUT", {
    key: revokedKey,
    ip: "198.51.100.20",
    body: { data: { records: { h0: { status: "correct", updatedAt: 1 } } } },
  }))).status, 200);
  assert.equal((await immunologySyncFn.onRequestPut(ctxFor("/immunology/api/sync", "PUT", {
    key: revokedKey,
    ip: "198.51.100.20",
    body: { data: { records: { i0: { status: "correct", updatedAt: 1 } } } },
  }))).status, 200);
  assert.equal((await mayuanSyncFn.onRequestPut(ctxFor("/mayuan/api/sync", "PUT", {
    key: revokedKey,
    ip: "198.51.100.20",
    body: { data: { records: { m0: { status: "correct", updatedAt: 1 } } } },
  }))).status, 200);
  assert.equal((await anatomySyncFn.onRequestPut(ctxFor("/anatomy/api/sync", "PUT", {
    key: revokedKey,
    ip: "198.51.100.20",
    body: { data: { records: { a0: { status: "correct", updatedAt: 1 } } } },
  }))).status, 200);
  assert.equal((await reactionsFn.onRequestPost(ctxFor("/api/reactions", "POST", {
    key: revokedKey,
    ip: "198.51.100.20",
    body: { course: "biochem", thumbsDown: 1 },
  }))).status, 200);
  await flush();

  // Admin deletes account with { keyHash } (exact Admin Console payload)
  const delRevokedRes = await adminFn.onRequestDelete(ctxFor("/api/admin", "DELETE", {
    key: adminKey,
    body: { keyHash: revokedHash },
  }));
  assert.equal(delRevokedRes.status, 200);

  // Tombstone row persists with status='deleted', sync_enabled=0, ai_enabled=0;
  // D1 sync_users/sync_records/user_reactions and SYNC_KV are purged, while activity_logs remain for auditability
  const revokedOwners = [
    `sync:v1:${revokedHash}`,
    `histology:v1:${revokedHash}`,
    `immunology:v1:${revokedHash}`,
    `mayuan:v1:${revokedHash}`,
    `anatomy:v1:${revokedHash}`,
  ];
  const tombstone = sql.prepare(
    "SELECT status, sync_enabled, ai_enabled, updated_at FROM passphrase_accounts WHERE key_hash = ?"
  ).get(revokedHash);
  assert.equal(tombstone.status, "deleted");
  assert.equal(tombstone.sync_enabled, 0);
  assert.equal(tombstone.ai_enabled, 0);
  assert(tombstone.updated_at >= now);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM sync_users WHERE owner IN (?, ?, ?, ?, ?)").get(...revokedOwners).n, 0);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM sync_records WHERE owner IN (?, ?, ?, ?, ?)").get(...revokedOwners).n, 0);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM user_reactions WHERE key_hash = ?").get(revokedHash).n, 0);
  assert.equal(await syncKv.get(`sync:v1:${revokedHash}`), null);
  assert(sql.prepare("SELECT COUNT(*) AS n FROM activity_logs WHERE key_hash = ?").get(revokedHash).n > 0);

  // Dashboard hides deleted tombstone and reflects freed quota slot (9/10)
  const postDelDash = await (await adminFn.onRequestGet(ctxFor("/api/admin", "GET", { key: adminKey }))).json();
  assert.equal(postDelDash.summary.memberCount, 9);
  assert.equal(postDelDash.summary.remainingSlots, null);
  assert.equal(postDelDash.accounts.some(a => a.keyHash === revokedHash), false);

  // Deleting again without deleteSyncData/deleteActivityLogs returns 404; PATCH on deleted returns 404
  assert.equal((await adminFn.onRequestDelete(ctxFor("/api/admin", "DELETE", {
    key: adminKey,
    body: { keyHash: revokedHash },
  }))).status, 404);
  assert.equal((await adminFn.onRequestPatch(ctxFor("/api/admin", "PATCH", {
    key: adminKey,
    body: { keyHash: revokedHash, status: "active", syncEnabled: true },
  }))).status, 404);

  // Verify immediate HTTP 403 revocation under DISABLE_NEW_SYNC_KEYS=1 across all 5 courses, reactions, and AI
  const postDelSync = await syncFn.onRequestPut(ctxFor("/api/sync", "PUT", {
    key: revokedKey,
    ip: "198.51.100.21",
    body: { data: { records: { q2: { status: "correct", updatedAt: 2 } } } },
  }));
  assert.equal(postDelSync.status, 403);
  assert.equal((await postDelSync.json()).code, "sync_disabled");

  const postDelGetSync = await syncFn.onRequestGet(ctxFor("/api/sync", "GET", {
    key: revokedKey,
    ip: "198.51.100.21",
  }));
  assert.equal(postDelGetSync.status, 403);

  const postDelHistology = await histologySyncFn.onRequestPut(ctxFor("/histology/api/sync", "PUT", {
    key: revokedKey,
    ip: "198.51.100.21",
    body: { data: { records: { h1: { status: "correct", updatedAt: 3 } } } },
  }));
  assert.equal(postDelHistology.status, 403);
  assert.equal((await postDelHistology.json()).code, "sync_disabled");

  const postDelImmunology = await immunologySyncFn.onRequestPut(ctxFor("/immunology/api/sync", "PUT", {
    key: revokedKey,
    ip: "198.51.100.53",
    body: { data: { records: { i1: { status: "correct", updatedAt: 4 } } } },
  }));
  assert.equal(postDelImmunology.status, 403);

  const postDelMayuan = await mayuanSyncFn.onRequestPut(ctxFor("/mayuan/api/sync", "PUT", {
    key: revokedKey,
    ip: "198.51.100.54",
    body: { data: { records: { m1: { status: "correct", updatedAt: 5 } } } },
  }));
  assert.equal(postDelMayuan.status, 403);

  const postDelAnatomy = await anatomySyncFn.onRequestPut(ctxFor("/anatomy/api/sync", "PUT", {
    key: revokedKey,
    ip: "198.51.100.55",
    body: { data: { records: { a1: { status: "correct", updatedAt: 6 } } } },
  }));
  assert.equal(postDelAnatomy.status, 403);

  const postDelReactions = await reactionsFn.onRequestPost(ctxFor("/api/reactions", "POST", {
    key: revokedKey,
    ip: "198.51.100.21",
    body: { course: "biochem", thumbsDown: 1 },
  }));
  assert.equal(postDelReactions.status, 403);
  assert.equal((await postDelReactions.json()).code, "account_disabled");

  const postDelAi = await aiFn.onRequestPost(ctxFor("/api/ai", "POST", {
    key: revokedKey,
    ip: "198.51.100.21",
    body: { prompt: "still allowed?", question: { stem: "s" } },
  }));
  assert.equal(postDelAi.status, 403);
  assert.equal((await postDelAi.json()).code, "passphrase_disabled");

  // Even with DISABLE_NEW_SYNC_KEYS=0 and AI_ALLOW_UNMANAGED_KEYS=1, deleted tombstone still returns 403
  env.DISABLE_NEW_SYNC_KEYS = "0";
  env.AI_ALLOW_UNMANAGED_KEYS = "1";
  try {
    assert.equal((await syncFn.onRequestPut(ctxFor("/api/sync", "PUT", {
      key: revokedKey,
      ip: "198.51.100.22",
      body: { data: { records: { q3: { status: "correct", updatedAt: 4 } } } },
    }))).status, 403);
    assert.equal((await histologySyncFn.onRequestPut(ctxFor("/histology/api/sync", "PUT", {
      key: revokedKey,
      ip: "198.51.100.22",
      body: { data: { records: { h2: { status: "correct", updatedAt: 5 } } } },
    }))).status, 403);
    assert.equal((await reactionsFn.onRequestPost(ctxFor("/api/reactions", "POST", {
      key: revokedKey,
      ip: "198.51.100.22",
      body: { course: "biochem", thumbsDown: 1 },
    }))).status, 403);
    assert.equal((await aiFn.onRequestPost(ctxFor("/api/ai", "POST", {
      key: revokedKey,
      ip: "198.51.100.22",
      body: { prompt: "unmanaged bypass?", question: { stem: "s" } },
    }))).status, 403);
  } finally {
    env.DISABLE_NEW_SYNC_KEYS = "1";
    delete env.AI_ALLOW_UNMANAGED_KEYS;
  }

  // Self-service /api/passphrase-apply cannot overwrite or re-activate a deleted tombstone
  // First reject all 3 pending applications so pending queue and quota allow new applications
  for (const pk of pendingKeys) {
    assert.equal((await adminFn.onRequestDelete(ctxFor("/api/admin", "DELETE", {
      key: adminKey,
      body: { keyHash: sha256(pk) },
    }))).status, 200);
  }
  const reapplyDeleted = await applyFn.onRequestPost(ctxFor("/api/passphrase-apply", "POST", {
    body: { label: "Reapply Deleted", passphrase: revokedKey },
    ip: "198.51.100.23",
  }));
  assert.equal(reapplyDeleted.status, 201);
  assert.equal(
    sql.prepare("SELECT status FROM passphrase_accounts WHERE key_hash = ?").get(revokedHash).status,
    "deleted"
  );

  // Fresh self-service application succeeds because deleted tombstones do not consume quota
  const freshApply = await applyFn.onRequestPost(ctxFor("/api/passphrase-apply", "POST", {
    body: { label: "新同学", passphrase: "brand-new-member-2026" },
    ip: "198.51.100.24",
  }));
  assert.equal(freshApply.status, 201);
  assert.equal(
    sql.prepare("SELECT status FROM passphrase_accounts WHERE key_hash = ?").get(sha256("brand-new-member-2026")).status,
    "pending"
  );

  // Admin can explicitly restore/re-create a deleted passphrase
  const restoreRes = await adminFn.onRequestPost(ctxFor("/api/admin", "POST", {
    key: adminKey,
    body: { action: "create", label: "Restored Member", passphrase: revokedKey, syncEnabled: true, aiEnabled: false },
  }));
  assert.equal(restoreRes.status, 201);
  assert.equal((await restoreRes.json()).remainingSlots, null);

  // No total member cap: with 10 members already active, admin can still create an 11th and approve a pending application
  const eleventhRes = await adminFn.onRequestPost(ctxFor("/api/admin", "POST", {
    key: adminKey,
    body: { action: "create", label: "第11人" },
  }));
  assert.equal(eleventhRes.status, 201);
  const approveBeyond = await adminFn.onRequestPatch(ctxFor("/api/admin", "PATCH", {
    key: adminKey,
    body: { keyHash: sha256("brand-new-member-2026"), status: "active" },
  }));
  assert.equal(approveBeyond.status, 200);
  assert.equal((await approveBeyond.json()).account.status, "active");
  const restoredSync = await syncFn.onRequestGet(ctxFor("/api/sync", "GET", {
    key: revokedKey,
    ip: "198.51.100.25",
  }));
  assert.equal(restoredSync.status, 200);

  // Explicit deleteSyncData: true / deleteActivityLogs: true also purges activity_logs while retaining tombstone
  const purgeRes = await adminFn.onRequestDelete(ctxFor("/api/admin", "DELETE", {
    key: adminKey,
    body: { keyHash: revokedHash, deleteSyncData: true },
  }));
  assert.equal(purgeRes.status, 200);
  assert.equal(
    sql.prepare("SELECT status FROM passphrase_accounts WHERE key_hash = ?").get(revokedHash).status,
    "deleted"
  );
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM sync_records WHERE owner = ?").get(`sync:v1:${revokedHash}`).n, 0);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM sync_users WHERE owner = ?").get(`sync:v1:${revokedHash}`).n, 0);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM activity_logs WHERE key_hash = ?").get(revokedHash).n, 0);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM user_reactions WHERE key_hash = ?").get(revokedHash).n, 0);
  assert.equal((await syncFn.onRequestPut(ctxFor("/api/sync", "PUT", {
    key: revokedKey,
    ip: "198.51.100.26",
    body: { data: { records: { q4: { status: "correct", updatedAt: 6 } } } },
  }))).status, 403);

  assert.equal((await adminFn.onRequestDelete(ctxFor("/api/admin", "DELETE", {
    key: adminKey,
    body: { keyHash: memberHash, deleteActivityLogs: true },
  }))).status, 200);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM activity_logs WHERE key_hash = ?").get(memberHash).n, 0);

  // Unrelated legacy unmanaged sync_users profile remains intact and authorized
  assert.equal((await syncFn.onRequestPut(ctxFor("/api/sync", "PUT", {
    key: legacyKey,
    ip: "198.51.100.59",
    body: { data: { records: { q9: { status: "correct", updatedAt: 9 } } } },
  }))).status, 200);
  assert.equal((await reactionsFn.onRequestPost(ctxFor("/api/reactions", "POST", {
    key: legacyKey,
    ip: "198.51.100.60",
    body: { course: "biochem", poop: 1 },
    envOverrides: { REACTIONS_ALLOW_UNMANAGED_KEYS: "1" },
  }))).status, 200);

  // Bounded JSON body enforcement (413 before JSON.parse, both with Content-Length and chunked streams)
  {
    const makeStreamBody = (totalBytes, chunkSize = 4096) => {
      let emitted = 0;
      let cancelled = false;
      const enc = new TextEncoder();
      const stream = new ReadableStream({
        pull(controller) {
          if (emitted >= totalBytes) {
            controller.close();
            return;
          }
          const size = Math.min(chunkSize, totalBytes - emitted);
          controller.enqueue(enc.encode("a".repeat(size)));
          emitted += size;
        },
        cancel() {
          cancelled = true;
        },
      });
      return { stream, wasCancelled: () => cancelled, bytesEmitted: () => emitted };
    };

    const pad = "a".repeat(1024 * 1024);
    const origJsonParse = JSON.parse;
    let parseCalls = 0;
    JSON.parse = (...args) => {
      parseCalls++;
      return origJsonParse(...args);
    };
    try {
      // POST /api/passphrase-apply with 1 MiB JSON + Content-Length
      const applyBody = JSON.stringify({ label: "VerifyUser", passphrase: "verify-pass-123", pad });
      const applyClRes = await applyFn.onRequestPost({
        request: new Request("https://biochem-quiz-alo.pages.dev/api/passphrase-apply", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "CF-Connecting-IP": "198.51.100.70",
            Origin: "https://biochem-quiz-alo.pages.dev",
            "Content-Length": String(Buffer.byteLength(applyBody, "utf8")),
          },
          body: applyBody,
        }),
        env,
        waitUntil: p => waitUntilPromises.push(p),
      });
      assert.equal(applyClRes.status, 413);
      assert.equal(applyClRes.headers.get("X-Content-Type-Options"), "nosniff");
      assert.equal(applyClRes.headers.get("Access-Control-Allow-Origin"), "https://biochem-quiz-alo.pages.dev");
      assert.equal(parseCalls, 0);

      // POST /api/passphrase-apply with chunked stream (no Content-Length)
      const applyStream = makeStreamBody(1024 * 1024);
      const applyStreamRes = await applyFn.onRequestPost({
        request: new Request("https://biochem-quiz-alo.pages.dev/api/passphrase-apply", {
          method: "POST",
          headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.71" },
          body: applyStream.stream,
          duplex: "half",
        }),
        env,
        waitUntil: p => waitUntilPromises.push(p),
      });
      assert.equal(applyStreamRes.status, 413);
      assert.equal(applyStream.wasCancelled(), true);
      assert.ok(applyStream.bytesEmitted() < 1024 * 1024, "stream should abort before reading 1 MiB");
      assert.equal(parseCalls, 0);

      // POST / PATCH / DELETE /api/admin with 1 MiB JSON + Content-Length and chunked streams
      const adminCases = [
        { method: "POST", fn: adminFn.onRequestPost, payload: { label: "AdminCreated", passphrase: "admin-created-123", pad } },
        { method: "PATCH", fn: adminFn.onRequestPatch, payload: { keyHash: memberHash, label: "Updated", pad } },
        { method: "DELETE", fn: adminFn.onRequestDelete, payload: { keyHash: memberHash, pad } },
      ];
      for (const { method, fn, payload } of adminCases) {
        const serialized = JSON.stringify(payload);
        const clRes = await fn({
          request: new Request("https://biochem-quiz-alo.pages.dev/api/admin", {
            method,
            headers: {
              "Content-Type": "application/json",
              "X-Sync-Key": adminKey,
              "CF-Connecting-IP": "198.51.100.72",
              Origin: "https://biochem-quiz-alo.pages.dev",
              "Content-Length": String(Buffer.byteLength(serialized, "utf8")),
            },
            body: serialized,
          }),
          env,
          waitUntil: p => waitUntilPromises.push(p),
        });
        assert.equal(clRes.status, 413, `${method} /api/admin with Content-Length should return 413`);
        assert.equal(clRes.headers.get("X-Content-Type-Options"), "nosniff");
        assert.equal(clRes.headers.get("Access-Control-Allow-Origin"), "https://biochem-quiz-alo.pages.dev");
        assert.equal(parseCalls, 0, `${method} /api/admin must not invoke JSON.parse on 413`);

        const chunked = makeStreamBody(1024 * 1024);
        const streamRes = await fn({
          request: new Request("https://biochem-quiz-alo.pages.dev/api/admin", {
            method,
            headers: {
              "Content-Type": "application/json",
              "X-Sync-Key": adminKey,
              "CF-Connecting-IP": "198.51.100.73",
              "Content-Length": "16", // underestimated Content-Length must still be caught by stream reader
            },
            body: chunked.stream,
            duplex: "half",
          }),
          env,
          waitUntil: p => waitUntilPromises.push(p),
        });
        assert.equal(streamRes.status, 413, `${method} /api/admin stream should return 413`);
        assert.equal(chunked.wasCancelled(), true);
        assert.ok(chunked.bytesEmitted() < 1024 * 1024);
        assert.equal(parseCalls, 0);
      }
    } finally {
      JSON.parse = origJsonParse;
    }

    // Small malformed JSON still returns 400
    const badJsonRes = await adminFn.onRequestPost({
      request: new Request("https://biochem-quiz-alo.pages.dev/api/admin", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Sync-Key": adminKey,
          "CF-Connecting-IP": "198.51.100.74",
        },
        body: "{bad-json",
      }),
      env,
      waitUntil: p => waitUntilPromises.push(p),
    });
    assert.equal(badJsonRes.status, 400);
  }

  // Legacy D1 schema missing sync_users.record_count should auto-migrate and return exact counts
  {
    const legacyAdmin = createMockD1({
      transformSchema: schema => schema.replace(/,\s*record_count INTEGER NOT NULL DEFAULT 0/, ""),
    });
    try {
      const aKey = "legacy-admin-pass-2026";
      const aHash = sha256(aKey);
      const t = Date.now();
      legacyAdmin.sql.prepare(
        `INSERT INTO passphrase_accounts (
          key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
          ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total,
          last_seen_at, last_ai_at, last_sync_at, created_at, updated_at
        ) VALUES (?, '管理员', '主口令', 'active', 1, 1, 1, NULL, 0, 0, 0, 0, 0, 0, ?, ?)`
      ).run(aHash, t, t);
      legacyAdmin.sql.prepare(
        "INSERT INTO sync_users(owner, rev, epoch, meta, token) VALUES(?, 5, 0, '{}', 'tk1'), (?, 5, 0, '{}', 'tk2')"
      ).run(`sync:v1:${aHash}`, `histology:v1:${aHash}`);
      legacyAdmin.sql.prepare(
        "INSERT INTO sync_records(owner, qid, rev, body) VALUES(?, 'q1', 5, '{}'), (?, 'q2', 5, '{}'), (?, 'h1', 5, '{}')"
      ).run(`sync:v1:${aHash}`, `sync:v1:${aHash}`, `histology:v1:${aHash}`);

      const res = await adminFn.onRequestGet({
        request: new Request("https://biochem-quiz-alo.pages.dev/api/admin", {
          method: "GET",
          headers: { "X-Sync-Key": aKey, "CF-Connecting-IP": "198.51.100.88" },
        }),
        env: { SYNC_DB: legacyAdmin.db, DISABLE_NEW_SYNC_KEYS: "1" },
        waitUntil: p => waitUntilPromises.push(p),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.ok, true);
      const adminRow = body.accounts.find(a => a.keyHash === aHash);
      assert.equal(adminRow.biochemDone, 2);
      assert.equal(adminRow.histologyDone, 1);
      assert.equal(
        legacyAdmin.sql.prepare("SELECT record_count FROM sync_users WHERE owner = ?").get(`sync:v1:${aHash}`)?.record_count,
        2
      );
    } finally {
      legacyAdmin.sql.close();
    }
  }

  // Shared course registry helpers & dynamic serializeAccount <course>Done fields
  {
    assert.equal(Object.isFrozen(COURSE_IDS), true);
    assert.deepEqual([...COURSE_IDS], Object.keys(COURSE_SYNC_NAMESPACES));
    assert.equal(COURSE_ID_SET.size, COURSE_IDS.length);
    for (const course of COURSE_IDS) {
      assert.equal(COURSE_ID_SET.has(course), true);
    }
    assert.equal(COURSE_ID_SET.has("toString"), false);
    assert.equal(COURSE_ID_SET.has("unknown"), false);

    const sampleRow = {
      key_hash: "a".repeat(64),
      label: "Registry Test",
      key_hint: "re****st",
      status: "active",
      is_admin: 0,
      sync_enabled: 1,
      ai_enabled: 0,
      ai_daily_limit: null,
      ai_requests_total: 0,
      ai_tokens_total: 0,
      sync_pushes_total: 0,
      last_seen_at: 0,
      last_ai_at: 0,
      last_sync_at: 0,
      created_at: now,
      updated_at: now,
    };
    const emptySerialized = serializeAccount(sampleRow);
    const extras = {};
    COURSE_IDS.forEach((course, idx) => {
      assert.equal(emptySerialized[`${course}Done`], 0);
      extras[`${course}Done`] = idx + 2;
    });
    const filledSerialized = serializeAccount(sampleRow, extras);
    COURSE_IDS.forEach((course, idx) => {
      assert.equal(filledSerialized[`${course}Done`], idx + 2);
    });
  }

  // Regression: D1 round-trip counts, chunked sync_users (>18 accounts), batched batch_create (N=10 & N=50),
  // UPDATE RETURNING in PATCH, malformed-key handling, and no-batch / missing-table fallbacks
  {
    const roundTrips = [];
    const batchQueryLog = [];
    const perfMock = createMockD1({
      onRoundTrip: (kind, detail) => roundTrips.push({ kind, detail }),
    });
    const trackedDb = {
      ...perfMock.db,
      prepare(text) {
        batchQueryLog.push(text);
        return perfMock.db.prepare(text);
      },
    };
    const resetTracking = () => {
      roundTrips.length = 0;
      batchQueryLog.length = 0;
    };
    try {
      const perfAdminKey = "perf-admin-pass-2026";
      const perfAdminHash = sha256(perfAdminKey);
      const t = Date.now();
      perfMock.sql.prepare(
        `INSERT INTO passphrase_accounts (
          key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
          ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total,
          last_seen_at, last_ai_at, last_sync_at, created_at, updated_at
        ) VALUES (?, '管理员', '主口令', 'active', 1, 1, 1, NULL, 0, 0, 0, 0, 0, 0, ?, ?)`
      ).run(perfAdminHash, t, t);

      const perfEnv = {
        SYNC_DB: trackedDb,
        DISABLE_NEW_SYNC_KEYS: "1",
      };
      const perfCtx = (path, method, { key, body, ip = "198.51.100.90", envOverrides = null } = {}) => {
        const headers = { "Content-Type": "application/json", "CF-Connecting-IP": ip };
        if (key !== undefined) headers["X-Sync-Key"] = key;
        return {
          request: new Request(`https://biochem-quiz-alo.pages.dev${path}`, {
            method,
            headers,
            body: body !== undefined ? JSON.stringify(body) : undefined,
          }),
          env: envOverrides ? { ...perfEnv, ...envOverrides } : perfEnv,
          waitUntil: p => waitUntilPromises.push(p),
        };
      };

      // Malformed / missing X-Sync-Key: 401, counts authfail, never queries passphrase_accounts
      resetTracking();
      const shortKeyRes = await adminFn.onRequestGet(perfCtx("/api/admin?ping=1", "GET", { key: "123", ip: "198.51.100.91" }));
      assert.equal(shortKeyRes.status, 401);
      assert.equal(roundTrips.length, 2, "Malformed key should run 1 preflight batch + 1 authfail consume");
      assert.equal(roundTrips[0].kind, "batch");
      assert.equal(roundTrips[0].detail, 2, "Malformed key preflight batch must omit passphrase_accounts query");
      assert(!batchQueryLog.some(q => /\bpassphrase_accounts\b/i.test(q)), "Malformed key must not query passphrase_accounts");

      // GET ?ping=1: 1 D1 round trip (batched auth preflight)
      resetTracking();
      const pingRes = await adminFn.onRequestGet(perfCtx("/api/admin?ping=1", "GET", { key: perfAdminKey }));
      assert.equal(pingRes.status, 200);
      assert.deepEqual(await pingRes.json(), { ok: true, isAdmin: true });
      assert.equal(roundTrips.length, 1, "GET /api/admin?ping=1 should take 1 D1 round trip");
      assert.equal(roundTrips[0].kind, "batch");
      assert.equal(roundTrips[0].detail, 3);

      // GET ?section=activities: 2 D1 round trips (1 auth batch + 1 activities/labels batch)
      resetTracking();
      const actSecRes = await adminFn.onRequestGet(perfCtx("/api/admin?section=activities", "GET", { key: perfAdminKey }));
      assert.equal(actSecRes.status, 200);
      assert.equal((await actSecRes.json()).ok, true);
      assert.equal(roundTrips.length, 2, "GET /api/admin?section=activities should take 2 D1 round trips");

      // POST batch_create (N=10): 4 D1 round trips
      resetTracking();
      const batch10Res = await adminFn.onRequestPost(perfCtx("/api/admin", "POST", {
        key: perfAdminKey,
        body: { action: "batch_create", prefix: "压测", count: 10, syncEnabled: true, aiEnabled: false, aiDailyLimit: 25 },
      }));
      assert.equal(batch10Res.status, 201);
      const batch10 = await batch10Res.json();
      assert.equal(batch10.ok, true);
      assert.equal(batch10.created.length, 10);
      assert.equal(batch10.remainingSlots, null);
      assert.equal(new Set(batch10.created.map(c => c.keyHash)).size, 10);
      assert.equal(batch10.created[0].aiDailyLimit, 25);
      assert.equal(roundTrips.length, 4, `batch_create N=10 should take 4 D1 round trips, got ${roundTrips.length}`);

      // POST batch_create (N=50): still 4 D1 round trips
      resetTracking();
      const batch50Res = await adminFn.onRequestPost(perfCtx("/api/admin", "POST", {
        key: perfAdminKey,
        body: { action: "batch_create", prefix: "压测", count: 50, syncEnabled: true, aiEnabled: true },
      }));
      assert.equal(batch50Res.status, 201);
      const batch50 = await batch50Res.json();
      assert.equal(batch50.ok, true);
      assert.equal(batch50.created.length, 50);
      assert.equal(batch50.remainingSlots, null);
      assert.equal(new Set(batch50.created.map(c => c.keyHash)).size, 50);
      assert.equal(roundTrips.length, 4, `batch_create N=50 should take 4 D1 round trips, got ${roundTrips.length}`);

      // Seed sync_users and rate_limits across 61 accounts (305 owners) to verify folded 5-statement batch
      const firstMemberHash = batch10.created[0].keyHash;
      const lastMemberHash = batch50.created[49].keyHash;
      perfMock.sql.prepare(
        "INSERT INTO sync_users(owner, rev, epoch, meta, token, record_count) VALUES(?, 1, 0, '{}', 't1', 12), (?, 1, 0, '{}', 't2', 34)"
      ).run(`sync:v1:${firstMemberHash}`, `anatomy:v1:${lastMemberHash}`);
      const todayUtc = new Date().toISOString().slice(0, 10);
      perfMock.sql.prepare(
        "INSERT INTO rate_limits(bucket, count, expires_at) VALUES(?, 7, ?)"
      ).run(`ai:day:${firstMemberHash}:${todayUtc}`, Date.now() + 86_400_000);

      // GET /api/admin with 61 accounts: 2 D1 round trips (1 auth batch + 1 5-statement data batch)
      // and primary-key index lookups for sync_users and rate_limits
      resetTracking();
      const bigDashRes = await adminFn.onRequestGet(perfCtx("/api/admin", "GET", { key: perfAdminKey }));
      assert.equal(bigDashRes.status, 200);
      const bigDash = await bigDashRes.json();
      assert.equal(bigDash.ok, true);
      assert.equal(bigDash.accounts.length, 61);
      assert.equal(bigDash.summary.memberCount, 60);
      assert.equal(bigDash.summary.remainingSlots, null);
      assert.equal(bigDash.accounts.find(a => a.keyHash === firstMemberHash)?.biochemDone, 12);
      assert.equal(bigDash.accounts.find(a => a.keyHash === firstMemberHash)?.todayAiCount, 7);
      assert.equal(bigDash.accounts.find(a => a.keyHash === lastMemberHash)?.anatomyDone, 34);
      assert.equal(roundTrips.length, 2, `GET /api/admin with 61 accounts should take 2 D1 round trips, got ${roundTrips.length}`);
      assert.equal(roundTrips[0].kind, "batch");
      assert.equal(roundTrips[0].detail, 3, "Round trip 1 should be the 3-statement auth batch");
      assert.equal(roundTrips[1].kind, "batch");
      assert.equal(roundTrips[1].detail, 7, "Round trip 2 should be the 7-statement dashboard data batch");

      const syncUserQueries = batchQueryLog.filter(q => /\bFROM\s+sync_users\b/i.test(q));
      assert.equal(syncUserQueries.length, 1, "sync_users should be queried once via indexed subquery");
      assert(/\bWHERE\s+owner\s+IN\s*\(/i.test(syncUserQueries[0]), `Unfiltered sync_users scan detected: ${syncUserQueries[0]}`);
      const syncPlan = perfMock.sql.prepare(`EXPLAIN QUERY PLAN ${syncUserQueries[0]}`)
        .all(...Object.values(COURSE_SYNC_NAMESPACES).map(ns => `${ns}:v1:`));
      const syncPlanText = syncPlan.map(r => r.detail).join("\n");
      assert(/SEARCH\s+sync_users\s+USING\s+INDEX\b/i.test(syncPlanText), `sync_users query must use primary-key index:\n${syncPlanText}`);
      assert(!/\bSCAN\s+sync_users\b/i.test(syncPlanText), `sync_users query must not full-table scan:\n${syncPlanText}`);

      const rateLimitQueries = batchQueryLog.filter(q => /\bFROM\s+rate_limits\b/i.test(q) && /\bWHERE\s+bucket\s+IN\s*\(/i.test(q));
      assert.equal(rateLimitQueries.length, 1, "rate_limits should be queried once via indexed subquery");
      const ratePlan = perfMock.sql.prepare(`EXPLAIN QUERY PLAN ${rateLimitQueries[0]}`)
        .all(todayUtc, Date.now());
      const ratePlanText = ratePlan.map(r => r.detail).join("\n");
      assert(/SEARCH\s+rate_limits\s+USING\s+INDEX\b/i.test(ratePlanText), `rate_limits query must use primary-key index:\n${ratePlanText}`);
      assert(!/\bSCAN\s+rate_limits\b/i.test(ratePlanText), `rate_limits query must not full-table scan:\n${ratePlanText}`);

      // Fallback when optional tables (user_reactions or sync_users) are absent on GET /api/admin
      for (const dropSpec of [
        { name: "user_reactions", re: /CREATE TABLE IF NOT EXISTS user_reactions[\s\S]*?;\s*/ },
        { name: "sync_users", re: /CREATE TABLE IF NOT EXISTS sync_users[\s\S]*?;\s*/ },
      ]) {
        const missingTblMock = createMockD1({
          transformSchema: schema => schema.replace(dropSpec.re, ""),
        });
        try {
          missingTblMock.sql.prepare(
            `INSERT INTO passphrase_accounts (
              key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
              ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total,
              last_seen_at, last_ai_at, last_sync_at, created_at, updated_at
            ) VALUES (?, '管理员', '主口令', 'active', 1, 1, 1, NULL, 0, 0, 0, 0, 0, 0, ?, ?)`
          ).run(perfAdminHash, t, t);
          const fbRes = await adminFn.onRequestGet({
            request: new Request("https://biochem-quiz-alo.pages.dev/api/admin", {
              method: "GET",
              headers: { "X-Sync-Key": perfAdminKey, "CF-Connecting-IP": "198.51.100.98" },
            }),
            env: { SYNC_DB: missingTblMock.db },
            waitUntil: p => waitUntilPromises.push(p),
          });
          assert.equal(fbRes.status, 200, `GET /api/admin should succeed when ${dropSpec.name} table is missing`);
          const fbBody = await fbRes.json();
          assert.equal(fbBody.ok, true);
          assert.equal(fbBody.accounts.length, 1);
        } finally {
          missingTblMock.sql.close();
        }
      }

      // PATCH /api/admin: 3 D1 round trips (1 auth batch + 1 target lookup + 1 UPDATE RETURNING)
      resetTracking();
      const patchRes = await adminFn.onRequestPatch(perfCtx("/api/admin", "PATCH", {
        key: perfAdminKey,
        body: { keyHash: firstMemberHash, label: "已更新成员", aiEnabled: true, aiDailyLimit: 77 },
      }));
      assert.equal(patchRes.status, 200);
      const patched = await patchRes.json();
      assert.equal(patched.ok, true);
      assert.equal(patched.account.keyHash, firstMemberHash);
      assert.equal(patched.account.label, "已更新成员");
      assert.equal(patched.account.aiEnabled, true);
      assert.equal(patched.account.aiDailyLimit, 77);
      assert.equal(roundTrips.length, 3, `PATCH /api/admin should take 3 D1 round trips, got ${roundTrips.length}`);
      assert(batchQueryLog.some(q => /\bUPDATE\s+passphrase_accounts\b[\s\S]*\bRETURNING\b/i.test(q)), "PATCH must use UPDATE ... RETURNING");

      // PATCH approving a pending account: 3 D1 round trips (no member-count check)
      const pendingHash = sha256("perf-pending-key-1");
      perfMock.sql.prepare(
        `INSERT INTO passphrase_accounts (
          key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
          ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total,
          last_seen_at, last_ai_at, last_sync_at, created_at, updated_at
        ) VALUES (?, '待审批', 'pe****-1', 'pending', 0, 1, 0, NULL, 0, 0, 0, 0, 0, 0, ?, ?)`
      ).run(pendingHash, t, t);
      resetTracking();
      const approvePendingRes = await adminFn.onRequestPatch(perfCtx("/api/admin", "PATCH", {
        key: perfAdminKey,
        body: { keyHash: pendingHash, status: "active" },
      }));
      assert.equal(approvePendingRes.status, 200);
      assert.equal((await approvePendingRes.json()).account.status, "active");
      assert.equal(roundTrips.length, 3, `PATCH approving pending should take 3 D1 round trips, got ${roundTrips.length}`);

      // Fallback when db.batch is absent (authorizeAdmin + batch_create)
      const noBatchDb = { prepare: (...args) => perfMock.db.prepare(...args) };
      const noBatchRes = await adminFn.onRequestPost(perfCtx("/api/admin", "POST", {
        key: perfAdminKey,
        body: { action: "batch_create", prefix: "回退", count: 2 },
        envOverrides: { SYNC_DB: noBatchDb },
      }));
      assert.equal(noBatchRes.status, 201);
      assert.equal((await noBatchRes.json()).created.length, 2);

      // Site status management: all courses open by default, admin can toggle & customize message, public /api/site-status reflects it
      {
        const pubBefore = await siteStatusFn.onRequestGet(ctxFor("/api/site-status", "GET", {
          envOverrides: { SYNC_DB: perfMock.db },
        }));
        assert.equal(pubBefore.status, 200);
        const pubBeforeData = await pubBefore.json();
        assert.equal(pubBeforeData.courses.anatomy.isOpen, true);
        assert.equal(pubBeforeData.courses.biochem.isOpen, true);

        const closeAna = await adminFn.onRequestPatch(ctxFor("/api/admin", "PATCH", {
          key: perfAdminKey,
          body: { action: "site_status", course: "anatomy", isOpen: false, maintenanceMessage: "临时维护通知" },
          envOverrides: { SYNC_DB: perfMock.db },
        }));
        assert.equal(closeAna.status, 200);
        const closeAnaData = await closeAna.json();
        assert.equal(closeAnaData.siteStatus.isOpen, false);
        assert.equal(closeAnaData.siteStatuses.anatomy.isOpen, false);

        const closeBio = await adminFn.onRequestPatch(ctxFor("/api/admin", "PATCH", {
          key: perfAdminKey,
          body: { action: "site_status", course: "biochem", isOpen: false, maintenanceMessage: "生化维护中" },
          envOverrides: { SYNC_DB: perfMock.db },
        }));
        assert.equal(closeBio.status, 200);
        const pubAfter = await (await siteStatusFn.onRequestGet(ctxFor("/api/site-status", "GET", {
          envOverrides: { SYNC_DB: perfMock.db },
        }))).json();
        assert.equal(pubAfter.courses.anatomy.isOpen, false);
        assert.equal(pubAfter.courses.anatomy.maintenanceMessage, "临时维护通知");
        assert.equal(pubAfter.courses.biochem.isOpen, false);
        assert.equal(pubAfter.courses.biochem.maintenanceMessage, "生化维护中");

        const badCourse = await adminFn.onRequestPatch(ctxFor("/api/admin", "PATCH", {
          key: perfAdminKey,
          body: { action: "site_status", course: "unknown", isOpen: false },
          envOverrides: { SYNC_DB: perfMock.db },
        }));
        assert.equal(badCourse.status, 400);
      }

      // Admin notices: only valid passphrase holders can fetch active notices; admin can create, toggle, delete
      {
        const anonRes = await noticesFn.onRequestGet(ctxFor("/api/notices", "GET", {
          envOverrides: { SYNC_DB: perfMock.db },
        }));
        assert.equal(anonRes.status, 401);

        const badKeyRes = await noticesFn.onRequestGet(ctxFor("/api/notices", "GET", {
          key: "invalid-passphrase-000",
          envOverrides: { SYNC_DB: perfMock.db },
        }));
        assert.equal(badKeyRes.status, 403);

        const createRes = await adminFn.onRequestPost(ctxFor("/api/admin", "POST", {
          key: perfAdminKey,
          body: { action: "notice_create", title: "维护通知", content: "解剖站正在升级题库，请稍候。" },
          envOverrides: { SYNC_DB: perfMock.db },
        }));
        assert.equal(createRes.status, 201);
        const createdNotice = (await createRes.json()).notice;
        assert.equal(createdNotice.title, "维护通知");
        assert.equal(createdNotice.isActive, true);

        const holderRes = await noticesFn.onRequestGet(ctxFor("/api/notices", "GET", {
          key: perfAdminKey,
          envOverrides: { SYNC_DB: perfMock.db },
        }));
        assert.equal(holderRes.status, 200);
        const holderData = await holderRes.json();
        assert.equal(holderData.notices.length, 1);
        assert.equal(holderData.notices[0].id, createdNotice.id);

        const hideRes = await adminFn.onRequestPatch(ctxFor("/api/admin", "PATCH", {
          key: perfAdminKey,
          body: { action: "notice_update", id: createdNotice.id, isActive: false },
          envOverrides: { SYNC_DB: perfMock.db },
        }));
        assert.equal(hideRes.status, 200);
        assert.equal((await hideRes.json()).notice.isActive, false);

        const afterHide = await (await noticesFn.onRequestGet(ctxFor("/api/notices", "GET", {
          key: perfAdminKey,
          envOverrides: { SYNC_DB: perfMock.db },
        }))).json();
        assert.equal(afterHide.notices.length, 0);

        const delNoticeRes = await adminFn.onRequestDelete(ctxFor("/api/admin", "DELETE", {
          key: perfAdminKey,
          body: { action: "notice_delete", id: createdNotice.id },
          envOverrides: { SYNC_DB: perfMock.db },
        }));
        assert.equal(delNoticeRes.status, 200);
        assert.equal((await delNoticeRes.json()).notices.length, 0);
      }

      // Fallback when rate_limits table is missing on fresh DB (authorizeAdmin auto-creates table)
      const freshNoRateMock = createMockD1({
        transformSchema: schema => schema
          .replace(/CREATE TABLE IF NOT EXISTS rate_limits[\s\S]*?;\s*/, "")
          .replace(/CREATE INDEX IF NOT EXISTS rate_limits_expires[\s\S]*?;\s*/, ""),
      });
      try {
        freshNoRateMock.sql.prepare(
          `INSERT INTO passphrase_accounts (
            key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
            ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total,
            last_seen_at, last_ai_at, last_sync_at, created_at, updated_at
          ) VALUES (?, '管理员', '主口令', 'active', 1, 1, 1, NULL, 0, 0, 0, 0, 0, 0, ?, ?)`
        ).run(perfAdminHash, t, t);
        const freshPingRes = await adminFn.onRequestGet({
          request: new Request("https://biochem-quiz-alo.pages.dev/api/admin?ping=1", {
            method: "GET",
            headers: { "X-Sync-Key": perfAdminKey, "CF-Connecting-IP": "198.51.100.99" },
          }),
          env: { SYNC_DB: freshNoRateMock.db },
          waitUntil: p => waitUntilPromises.push(p),
        });
        assert.equal(freshPingRes.status, 200);
        assert.deepEqual(await freshPingRes.json(), { ok: true, isAdmin: true });
      } finally {
        freshNoRateMock.sql.close();
      }
    } finally {
      perfMock.sql.close();
    }
  }

  // Regression: shared member upsert helper (409 conflicts, aiDailyLimit normalization, deleted-member reactivation)
  {
    const upsertMock = createMockD1();
    try {
      const uAdminKey = "upsert-admin-pass-2026";
      const uAdminHash = sha256(uAdminKey);
      const t = Date.now();
      upsertMock.sql.prepare(
        `INSERT INTO passphrase_accounts (
          key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
          ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total,
          last_seen_at, last_ai_at, last_sync_at, created_at, updated_at
        ) VALUES (?, '管理员', '主口令', 'active', 1, 1, 1, NULL, 0, 0, 0, 0, 0, 0, ?, ?)`
      ).run(uAdminHash, t, t);

      const uEnv = {
        SYNC_DB: upsertMock.db,
        DISABLE_NEW_SYNC_KEYS: "1",
      };
      const uCtx = (method, body, ip = "198.51.100.120") => ({
        request: new Request("https://biochem-quiz-alo.pages.dev/api/admin", {
          method,
          headers: {
            "Content-Type": "application/json",
            "X-Sync-Key": uAdminKey,
            "CF-Connecting-IP": ip,
          },
          body: JSON.stringify(body),
        }),
        env: uEnv,
        waitUntil: p => waitUntilPromises.push(p),
      });

      // Single-member creation with fractional aiDailyLimit -> floored integer
      const activeKey = "upsert-active-member-01";
      const activeHash = sha256(activeKey);
      const createActiveRes = await adminFn.onRequestPost(uCtx("POST", {
        action: "create",
        label: "初始成员",
        passphrase: activeKey,
        syncEnabled: true,
        aiEnabled: true,
        aiDailyLimit: 12.9,
      }));
      assert.equal(createActiveRes.status, 201);
      const createActiveBody = await createActiveRes.json();
      assert.equal(createActiveBody.created.length, 1);
      assert.deepEqual(Object.keys(createActiveBody.created[0]).sort(), [
        "aiDailyLimit",
        "aiEnabled",
        "keyHash",
        "keyHint",
        "label",
        "passphrase",
        "status",
        "syncEnabled",
      ]);
      assert.equal(createActiveBody.created[0].aiDailyLimit, 12);
      assert.equal(
        upsertMock.sql.prepare("SELECT ai_daily_limit FROM passphrase_accounts WHERE key_hash = ?").get(activeHash).ai_daily_limit,
        12
      );

      // 409 conflict against active member, pending member, and admin account
      const pendingKey = "upsert-pending-member-01";
      const pendingHash = sha256(pendingKey);
      upsertMock.sql.prepare(
        `INSERT INTO passphrase_accounts (
          key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
          ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total,
          last_seen_at, last_ai_at, last_sync_at, created_at, updated_at
        ) VALUES (?, '待审成员', 'up****01', 'pending', 0, 1, 0, NULL, 0, 0, 0, 0, 0, 0, ?, ?)`
      ).run(pendingHash, t, t);

      for (const [desc, conflictKey] of [
        ["active member", activeKey],
        ["pending member", pendingKey],
        ["admin account", uAdminKey],
      ]) {
        const conflictRes = await adminFn.onRequestPost(uCtx("POST", {
          action: "create",
          label: `冲突-${desc}`,
          passphrase: conflictKey,
        }));
        assert.equal(conflictRes.status, 409, `Expected 409 when creating duplicate ${desc}`);
        const conflictBody = await conflictRes.json();
        assert.equal(conflictBody.error, "该口令已存在，请更换");
      }

      // aiDailyLimit normalization parity across single create and batch_create
      const limitCases = [
        { input: 0, expected: null, tag: "zero" },
        { input: -5, expected: null, tag: "negative" },
        { input: "not-a-number", expected: null, tag: "non-numeric" },
        { input: 19.8, expected: 19, tag: "fractional" },
        { input: "25", expected: 25, tag: "numeric-string" },
      ];
      for (const { input, expected, tag } of limitCases) {
        const singlePass = `upsert-limit-single-${tag}`;
        const singleRes = await adminFn.onRequestPost(uCtx("POST", {
          action: "create",
          label: `单条-${tag}`,
          passphrase: singlePass,
          aiDailyLimit: input,
        }));
        assert.equal(singleRes.status, 201);
        const singleMember = (await singleRes.json()).created[0];
        assert.equal(singleMember.aiDailyLimit, expected, `single create aiDailyLimit mismatch for ${tag}`);
        assert.equal(
          upsertMock.sql.prepare("SELECT ai_daily_limit FROM passphrase_accounts WHERE key_hash = ?").get(singleMember.keyHash).ai_daily_limit,
          expected
        );

        const batchRes = await adminFn.onRequestPost(uCtx("POST", {
          action: "batch_create",
          prefix: `批量-${tag}`,
          count: 2,
          aiDailyLimit: input,
        }));
        assert.equal(batchRes.status, 201);
        const batchMembers = (await batchRes.json()).created;
        assert.equal(batchMembers.length, 2);
        for (const m of batchMembers) {
          assert.equal(m.aiDailyLimit, expected, `batch_create aiDailyLimit mismatch for ${tag}`);
          assert.equal(
            upsertMock.sql.prepare("SELECT ai_daily_limit FROM passphrase_accounts WHERE key_hash = ?").get(m.keyHash).ai_daily_limit,
            expected
          );
        }
      }

      // Deleted-member reactivation runs UPDATE branch and refreshes fields
      const beforeCount = upsertMock.sql.prepare("SELECT COUNT(*) AS n FROM passphrase_accounts").get().n;
      assert.equal((await adminFn.onRequestDelete(uCtx("DELETE", { keyHash: activeHash }))).status, 200);
      assert.equal(
        upsertMock.sql.prepare("SELECT status FROM passphrase_accounts WHERE key_hash = ?").get(activeHash).status,
        "deleted"
      );

      const reactivateRes = await adminFn.onRequestPost(uCtx("POST", {
        action: "create",
        label: "已恢复成员",
        passphrase: activeKey,
        syncEnabled: false,
        aiEnabled: true,
        aiDailyLimit: 18.7,
      }));
      assert.equal(reactivateRes.status, 201);
      const reactivated = (await reactivateRes.json()).created[0];
      assert.equal(reactivated.keyHash, activeHash);
      assert.equal(reactivated.label, "已恢复成员");
      assert.equal(reactivated.status, "active");
      assert.equal(reactivated.syncEnabled, false);
      assert.equal(reactivated.aiEnabled, true);
      assert.equal(reactivated.aiDailyLimit, 18);
      assert.equal(upsertMock.sql.prepare("SELECT COUNT(*) AS n FROM passphrase_accounts").get().n, beforeCount);
      const reactivatedRow = upsertMock.sql.prepare(
        "SELECT label, status, sync_enabled, ai_enabled, ai_daily_limit FROM passphrase_accounts WHERE key_hash = ?"
      ).get(activeHash);
      assert.equal(reactivatedRow.label, "已恢复成员");
      assert.equal(reactivatedRow.status, "active");
      assert.equal(reactivatedRow.sync_enabled, 0);
      assert.equal(reactivatedRow.ai_enabled, 1);
      assert.equal(reactivatedRow.ai_daily_limit, 18);
    } finally {
      upsertMock.sql.close();
    }
  }

  console.log("OK: admin auth, self-apply pending queue, sync/AI toggles, instant revoke, uncapped member passphrases, delete/refill, progress & activity dashboard, tombstone revocation & default sync/KV/reactions purge on delete");
} finally {
  globalThis.fetch = origFetch;
  sql.close();
}
