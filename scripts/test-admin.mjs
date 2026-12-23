import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import * as adminFn from "../functions/api/admin.js";
import * as applyFn from "../functions/api/passphrase-apply.js";
import * as aiFn from "../functions/api/ai.js";
import * as reactionsFn from "../functions/api/reactions.js";
import * as syncFn from "../functions/api/sync.js";
import * as histologySyncFn from "../functions/histology/api/sync.js";
import * as immunologySyncFn from "../functions/immunology/api/sync.js";
import * as mayuanSyncFn from "../functions/mayuan/api/sync.js";
import * as anatomySyncFn from "../functions/anatomy/api/sync.js";

const sql = new DatabaseSync(":memory:");
sql.exec(readFileSync(new URL("./d1-schema.sql", import.meta.url), "utf8"));

const db = {
  prepare(text) {
    const stmt = sql.prepare(text);
    const makeRunner = args => ({
      first: async () => stmt.get(...args),
      all: async () => ({ results: stmt.all(...args) }),
      run: async () => ({ meta: stmt.run(...args) }),
    });
    return {
      first: async () => stmt.get(),
      all: async () => ({ results: stmt.all() }),
      run: async () => ({ meta: stmt.run() }),
      bind: (...args) => makeRunner(args),
      _raw: stmt,
    };
  },
  async batch(items) {
    sql.exec("BEGIN");
    try {
      const out = [];
      for (const it of items) out.push(await it.run());
      sql.exec("COMMIT");
      return out;
    } catch (err) {
      sql.exec("ROLLBACK");
      throw err;
    }
  },
};

const sha256 = s => createHash("sha256").update(s).digest("hex");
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
  MAX_MEMBER_KEYS: "10",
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

  // 6a. Per-IP pending cap prevents one IP from locking out others, and global pending cap
  //     returns uniform 201 responses without creating a passphrase existence oracle.
  const pendingKeys = ["pending-a-key-1", "pending-b-key-2", "pending-c-key-3"];
  for (const [i, k] of pendingKeys.entries()) {
    const res = await applyFn.onRequestPost(ctxFor("/api/passphrase-apply", "POST", {
      body: { label: `待审${i}`, passphrase: k },
      ip: "198.51.100.3",
    }));
    assert.equal(res.status, 201);
    assert.equal((await res.json()).status, "pending");
  }
  // Only 1 pending row was created by 198.51.100.3
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM passphrase_accounts WHERE status = 'pending'").get().n, 1);

  // Another IP is not locked out and its pending application is persisted
  const otherIpRes = await applyFn.onRequestPost(ctxFor("/api/passphrase-apply", "POST", {
    body: { label: "待审4", passphrase: "pending-d-key-4" },
    ip: "198.51.100.4",
  }));
  assert.equal(otherIpRes.status, 201);
  assert.equal((await otherIpRes.json()).status, "pending");
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM passphrase_accounts WHERE status = 'pending'").get().n, 2);

  // Existence oracle check near MAX_PENDING_APPLICATIONS - 1 (currently 2 pending, limit 3):
  // Probing after an existing admin passphrase vs an unknown passphrase yields identical status & body.
  const applyAdminRes = await applyFn.onRequestPost(ctxFor("/api/passphrase-apply", "POST", {
    body: { label: "探测管理员", passphrase: adminKey },
    ip: "198.51.100.5",
    envOverrides: { MAX_PENDING_APPLICATIONS: "3" },
  }));
  assert.equal(applyAdminRes.status, 201);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM passphrase_accounts WHERE status = 'pending'").get().n, 2);
  assert.equal(sql.prepare("SELECT is_admin, status FROM passphrase_accounts WHERE key_hash = ?").get(adminHash).status, "active");

  const probeAfterExisting = await applyFn.onRequestPost(ctxFor("/api/passphrase-apply", "POST", {
    body: { label: "探针", passphrase: "oracle-probe-key-a" },
    ip: "198.51.100.6",
    envOverrides: { MAX_PENDING_APPLICATIONS: "3" },
  }));
  const probeAfterExistingBody = await probeAfterExisting.json();
  assert.equal(probeAfterExisting.status, 201);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM passphrase_accounts WHERE status = 'pending'").get().n, 3);

  // Now prime limit=4 (3 pending = 4 - 1), submit an unknown passphrase (fills queue to 4), then probe
  const applyUnknownRes = await applyFn.onRequestPost(ctxFor("/api/passphrase-apply", "POST", {
    body: { label: "探测未知", passphrase: "oracle-unknown-candidate-key" },
    ip: "198.51.100.7",
    envOverrides: { MAX_PENDING_APPLICATIONS: "4" },
  }));
  assert.equal(applyUnknownRes.status, 201);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM passphrase_accounts WHERE status = 'pending'").get().n, 4);

  const probeAfterMissing = await applyFn.onRequestPost(ctxFor("/api/passphrase-apply", "POST", {
    body: { label: "探针", passphrase: "oracle-probe-key-b" },
    ip: "198.51.100.8",
    envOverrides: { MAX_PENDING_APPLICATIONS: "4" },
  }));
  const probeAfterMissingBody = await probeAfterMissing.json();
  assert.equal(probeAfterMissing.status, probeAfterExisting.status);
  assert.equal(probeAfterMissingBody.ok, probeAfterExistingBody.ok);
  assert.equal(probeAfterMissingBody.status, probeAfterExistingBody.status);
  assert.equal(probeAfterMissingBody.code, probeAfterExistingBody.code);
  assert.equal(probeAfterMissingBody.message, probeAfterExistingBody.message);
  // Queue remains capped at 4 (probe when full did not insert a 5th pending row)
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM passphrase_accounts WHERE status = 'pending'").get().n, 4);

  // 6b. Batch create 9 more members (total 10) even with 3 pending, 11th rejected (quota_full)
  const batchRes = await adminFn.onRequestPost(ctxFor("/api/admin", "POST", {
    key: adminKey,
    body: { action: "batch_create", prefix: "同学", count: 9, syncEnabled: true, aiEnabled: false },
  }));
  assert.equal(batchRes.status, 201);
  const batchData = await batchRes.json();
  assert.equal(batchData.created.length, 9);
  assert.equal(batchData.remainingSlots, 0);

  const overAdmin = await adminFn.onRequestPost(ctxFor("/api/admin", "POST", {
    key: adminKey,
    body: { action: "create", label: "第11人" },
  }));
  assert.equal(overAdmin.status, 403);
  assert.equal((await overAdmin.json()).code, "quota_full");

  // Approving a pending application is blocked while the quota is full
  const approveOver = await adminFn.onRequestPatch(ctxFor("/api/admin", "PATCH", {
    key: adminKey,
    body: { keyHash: sha256(pendingKeys[0]), status: "active" },
  }));
  assert.equal(approveOver.status, 403);
  assert.equal((await approveOver.json()).code, "quota_full");

  const overApply = await applyFn.onRequestPost(ctxFor("/api/passphrase-apply", "POST", {
    body: { label: "第11人", passphrase: "eleventh-person-key" },
    ip: "198.51.100.9",
  }));
  assert.equal(overApply.status, 403);
  assert.equal((await overApply.json()).code, "quota_full");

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

  // With memberCount == memberLimit - 1 (9 of 10), pending submissions do not trigger quota_full
  // or leak passphrase existence between existing admin and unknown passphrases.
  const quotaOracleAdmin = await applyFn.onRequestPost(ctxFor("/api/passphrase-apply", "POST", {
    body: { label: "名额探测1", passphrase: adminKey },
    ip: "198.51.100.11",
  }));
  assert.equal(quotaOracleAdmin.status, 201);
  const quotaProbeAfterAdmin = await applyFn.onRequestPost(ctxFor("/api/passphrase-apply", "POST", {
    body: { label: "名额探针1", passphrase: "quota-probe-key-a" },
    ip: "198.51.100.12",
  }));
  const quotaProbeAfterAdminBody = await quotaProbeAfterAdmin.json();
  assert.equal(quotaProbeAfterAdmin.status, 201);

  const quotaOracleUnknown = await applyFn.onRequestPost(ctxFor("/api/passphrase-apply", "POST", {
    body: { label: "名额探测2", passphrase: "quota-unknown-candidate-key" },
    ip: "198.51.100.13",
  }));
  assert.equal(quotaOracleUnknown.status, 201);
  const quotaProbeAfterUnknown = await applyFn.onRequestPost(ctxFor("/api/passphrase-apply", "POST", {
    body: { label: "名额探针2", passphrase: "quota-probe-key-b" },
    ip: "198.51.100.14",
  }));
  const quotaProbeAfterUnknownBody = await quotaProbeAfterUnknown.json();
  assert.equal(quotaProbeAfterUnknown.status, quotaProbeAfterAdmin.status);
  assert.equal(quotaProbeAfterUnknownBody.code, quotaProbeAfterAdminBody.code);
  assert.equal(quotaProbeAfterUnknownBody.status, quotaProbeAfterAdminBody.status);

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
  assert.equal(dash.summary.memberLimit, 10);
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

  // 9. Regression: default DELETE /api/admin purges sync_users, sync_records, user_reactions, and SYNC_KV
  //    so deleted accounts cannot fall back to legacy sync_users/KV authorization.
  // Seed an unrelated legacy unmanaged sync_users profile to verify it is preserved.
  const legacyKey = "legacy-unmanaged-user-2026";
  const legacyHash = sha256(legacyKey);
  sql.prepare(
    "INSERT INTO sync_users (owner, rev, epoch, meta, token) VALUES (?, 1, 1, '{}', 'tok-legacy')"
  ).run(`sync:v1:${legacyHash}`);

  // Free one slot so we can create a fresh member to test full delete-then-sync/reactions/AI lifecycle
  const slotTarget = batchData.created[1].keyHash;
  assert.equal((await adminFn.onRequestDelete(ctxFor("/api/admin", "DELETE", {
    key: adminKey,
    body: { keyHash: slotTarget },
  }))).status, 200);

  const revokedKey = "revoked-member-pass-2026";
  const revokedHash = sha256(revokedKey);
  const createRevoked = await adminFn.onRequestPost(ctxFor("/api/admin", "POST", {
    key: adminKey,
    body: { action: "create", label: "Revoked Member", passphrase: revokedKey, syncEnabled: true, aiEnabled: false },
  }));
  assert.equal(createRevoked.status, 201);

  // Seed legacy KV entry as well as D1 sync_users/sync_records across courses and user_reactions
  await syncKv.put(`sync:v1:${revokedHash}`, JSON.stringify({ records: { q0: { status: "correct", updatedAt: 1 } } }));
  assert.equal((await syncFn.onRequestPut(ctxFor("/api/sync", "PUT", {
    key: revokedKey,
    body: { data: { records: { q1: { status: "correct", updatedAt: 1 } } } },
  }))).status, 200);
  assert.equal((await histologySyncFn.onRequestPut(ctxFor("/histology/api/sync", "PUT", {
    key: revokedKey,
    body: { data: { records: { h0: { status: "correct", updatedAt: 1 } } } },
  }))).status, 200);
  assert.equal((await immunologySyncFn.onRequestPut(ctxFor("/immunology/api/sync", "PUT", {
    key: revokedKey,
    body: { data: { records: { i0: { status: "correct", updatedAt: 1 } } } },
  }))).status, 200);
  assert.equal((await mayuanSyncFn.onRequestPut(ctxFor("/mayuan/api/sync", "PUT", {
    key: revokedKey,
    body: { data: { records: { m0: { status: "correct", updatedAt: 1 } } } },
  }))).status, 200);
  assert.equal((await anatomySyncFn.onRequestPut(ctxFor("/anatomy/api/sync", "PUT", {
    key: revokedKey,
    body: { data: { records: { a0: { status: "correct", updatedAt: 1 } } } },
  }))).status, 200);
  assert.equal((await reactionsFn.onRequestPost(ctxFor("/api/reactions", "POST", {
    key: revokedKey,
    body: { course: "biochem", thumbsDown: 1 },
  }))).status, 200);
  await flush();

  // Admin deletes account with exact Admin Console payload { keyHash } (without deleteSyncData)
  assert.equal((await adminFn.onRequestDelete(ctxFor("/api/admin", "DELETE", {
    key: adminKey,
    body: { keyHash: revokedHash },
  }))).status, 200);

  // Verify D1 & KV sync/reaction state is purged, while activity_logs remain for auditability
  const revokedOwners = [
    `sync:v1:${revokedHash}`,
    `histology:v1:${revokedHash}`,
    `immunology:v1:${revokedHash}`,
    `mayuan:v1:${revokedHash}`,
    `anatomy:v1:${revokedHash}`,
  ];
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM passphrase_accounts WHERE key_hash = ?").get(revokedHash).n, 0);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM sync_users WHERE owner IN (?, ?, ?, ?, ?)").get(...revokedOwners).n, 0);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM sync_records WHERE owner IN (?, ?, ?, ?, ?)").get(...revokedOwners).n, 0);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM user_reactions WHERE key_hash = ?").get(revokedHash).n, 0);
  assert.equal(await syncKv.get(`sync:v1:${revokedHash}`), null);
  assert(sql.prepare("SELECT COUNT(*) AS n FROM activity_logs WHERE key_hash = ?").get(revokedHash).n > 0);

  // With DISABLE_NEW_SYNC_KEYS=1, deleted passphrase receives HTTP 403 across all 5 course sync endpoints, reactions, and AI
  const postDelSync = await syncFn.onRequestPut(ctxFor("/api/sync", "PUT", {
    key: revokedKey,
    ip: "198.51.100.51",
    body: { data: { records: { q2: { status: "correct", updatedAt: 2 } } } },
  }));
  assert.equal(postDelSync.status, 403);

  const postDelHistology = await histologySyncFn.onRequestPut(ctxFor("/histology/api/sync", "PUT", {
    key: revokedKey,
    ip: "198.51.100.52",
    body: { data: { records: { h1: { status: "correct", updatedAt: 3 } } } },
  }));
  assert.equal(postDelHistology.status, 403);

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
    ip: "198.51.100.56",
    body: { course: "biochem", thumbsDown: 1 },
  }));
  assert.equal(postDelReactions.status, 403);

  const postDelAi = await aiFn.onRequestPost(ctxFor("/api/ai", "POST", {
    key: revokedKey,
    ip: "198.51.100.57",
    body: { prompt: "hi", question: { stem: "s" } },
  }));
  assert.equal(postDelAi.status, 403);

  const postDelAiUnmanaged = await aiFn.onRequestPost(ctxFor("/api/ai", "POST", {
    key: revokedKey,
    ip: "198.51.100.58",
    body: { prompt: "hi", question: { stem: "s" } },
    envOverrides: { AI_ALLOW_UNMANAGED_KEYS: "1" },
  }));
  assert.equal(postDelAiUnmanaged.status, 403);

  // Explicit deleteActivityLogs: true also purges activity_logs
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
  }))).status, 200);

  console.log("OK: admin auth, self-apply pending queue, sync/AI toggles, instant revoke, 10-member quota cap, delete/refill, progress & activity dashboard, default sync/KV/reactions purge on delete");
} finally {
  globalThis.fetch = origFetch;
  sql.close();
}
