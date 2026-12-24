import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import * as adminFn from "../functions/api/admin.js";
import * as applyFn from "../functions/api/passphrase-apply.js";
import * as aiFn from "../functions/api/ai.js";
import * as reactionsFn from "../functions/api/reactions.js";
import * as syncFn from "../functions/api/sync.js";
import { readJsonBody } from "../functions/_lib/accounts.js";
import * as histologySyncFn from "../functions/histology/api/sync.js";
import * as immunologySyncFn from "../functions/immunology/api/sync.js";
import * as mayuanSyncFn from "../functions/mayuan/api/sync.js";
import * as anatomySyncFn from "../functions/anatomy/api/sync.js";

const sql = new DatabaseSync(":memory:");
sql.exec(readFileSync(new URL("./d1-schema.sql", import.meta.url), "utf8"));

const RETURNS_ROWS_RE = /^\s*(?:SELECT|WITH|PRAGMA|EXPLAIN)\b|\bRETURNING\b/i;
const db = {
  prepare(text) {
    const stmt = sql.prepare(text);
    const returnsRows = RETURNS_ROWS_RE.test(text);
    const makeRunner = args => ({
      first: async () => stmt.get(...args),
      all: async () => ({ results: stmt.all(...args) }),
      run: async () => ({ meta: stmt.run(...args) }),
      _batchExec: () => returnsRows
        ? { results: stmt.all(...args), success: true, meta: { changes: 0 } }
        : { results: [], success: true, meta: stmt.run(...args) },
    });
    return {
      first: async () => stmt.get(),
      all: async () => ({ results: stmt.all() }),
      run: async () => ({ meta: stmt.run() }),
      _batchExec: () => returnsRows
        ? { results: stmt.all(), success: true, meta: { changes: 0 } }
        : { results: [], success: true, meta: stmt.run() },
      bind: (...args) => makeRunner(args),
      _raw: stmt,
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

  // 9. Bounded JSON body reader: Content-Length pre-check, streaming byte cap, UTF-8 split chunks, and 413 on all endpoints
  {
    const makeTrackedStream = (chunkCount, chunkSize) => {
      let pulled = 0;
      let cancelled = false;
      const chunk = new Uint8Array(chunkSize).fill(0x61); // 'a'
      const stream = new ReadableStream({
        pull(ctrl) {
          if (pulled >= chunkCount) {
            ctrl.close();
            return;
          }
          pulled++;
          ctrl.enqueue(chunk);
        },
        cancel() {
          cancelled = true;
        },
      }, { highWaterMark: 0 });
      return { stream, getStats: () => ({ pulled, cancelled }) };
    };

    // 9a. Content-Length > maxBytes rejects immediately without pulling from stream
    const clTracked = makeTrackedStream(10, 4096);
    const clReq = new Request("https://biochem-quiz-alo.pages.dev/api/admin", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": String(20 * 1024) },
      body: clTracked.stream,
      duplex: "half",
    });
    const clParsed = await readJsonBody(clReq, 16 * 1024);
    assert.equal(clParsed.ok, false);
    assert.equal(clParsed.status, 413);
    assert.equal(clTracked.getStats().pulled, 0);

    // 9b. Chunked stream without Content-Length (and with spoofed small Content-Length) aborts early and cancels stream
    const spoofTracked = makeTrackedStream(100, 4096);
    const spoofReq = new Request("https://biochem-quiz-alo.pages.dev/api/admin", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": "10" },
      body: spoofTracked.stream,
      duplex: "half",
    });
    const spoofParsed = await readJsonBody(spoofReq, 16 * 1024);
    assert.equal(spoofParsed.ok, false);
    assert.equal(spoofParsed.status, 413);
    assert.equal(spoofTracked.getStats().cancelled, true);
    assert(spoofTracked.getStats().pulled <= 6, `expected early abort, pulled ${spoofTracked.getStats().pulled}`);

    // 9c. Multi-byte UTF-8 Chinese text split across chunk boundaries decodes cleanly
    const utf8Bytes = new TextEncoder().encode(JSON.stringify({ label: "生化分子生物学测试昵称" }));
    const splitStream = new ReadableStream({
      start(ctrl) {
        for (let i = 0; i < utf8Bytes.length; i += 2) {
          ctrl.enqueue(utf8Bytes.slice(i, i + 2));
        }
        ctrl.close();
      },
    });
    const utf8Parsed = await readJsonBody(new Request("https://biochem-quiz-alo.pages.dev/api/admin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: splitStream,
      duplex: "half",
    }), 16 * 1024);
    assert.equal(utf8Parsed.ok, true);
    assert.equal(utf8Parsed.data.label, "生化分子生物学测试昵称");

    // 9d. Null body returns 400
    const emptyParsed = await readJsonBody(new Request("https://biochem-quiz-alo.pages.dev/api/admin", {
      method: "POST",
    }), 16 * 1024);
    assert.equal(emptyParsed.ok, false);
    assert.equal(emptyParsed.status, 400);

    // 9e. Oversized JSON payloads (>16 KiB and 5 MiB) rejected with 413 + security headers on passphrase-apply & admin POST/PATCH/DELETE
    const assert413WithHeaders = async (res, label) => {
      assert.equal(res.status, 413, `${label}: expected 413, got ${res.status}`);
      assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
      assert.equal(res.headers.get("Referrer-Policy"), "no-referrer");
      assert.equal(res.headers.get("Cache-Control"), "no-store");
      assert.equal(res.headers.get("Access-Control-Allow-Origin"), "https://biochem-quiz-alo.pages.dev");
      const json = await res.json();
      assert.equal(json.code, "payload_too_large");
    };

    const bigPad = "a".repeat(20 * 1024);
    const fiveMibPad = "a".repeat(5 * 1024 * 1024);
    const makeReq = (path, method, payload, extraHeaders = {}) => ({
      request: new Request(`https://biochem-quiz-alo.pages.dev${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          "Origin": "https://biochem-quiz-alo.pages.dev",
          "CF-Connecting-IP": "198.51.100.77",
          ...extraHeaders,
        },
        body: JSON.stringify(payload),
      }),
      env,
      waitUntil: p => waitUntilPromises.push(p),
    });

    await assert413WithHeaders(
      await applyFn.onRequestPost(makeReq("/api/passphrase-apply", "POST", { label: "SizeTest", passphrase: "inert-size-marker-pass-1", pad: fiveMibPad })),
      "passphrase-apply 5MiB"
    );
    await assert413WithHeaders(
      await adminFn.onRequestPost(makeReq("/api/admin", "POST", { action: "create", label: "SizeTest", pad: bigPad }, { "X-Sync-Key": adminKey })),
      "admin POST 20KiB"
    );
    await assert413WithHeaders(
      await adminFn.onRequestPatch(makeReq("/api/admin", "PATCH", { keyHash: memberHash, label: "SizeTest", pad: fiveMibPad }, { "X-Sync-Key": adminKey })),
      "admin PATCH 5MiB"
    );
    await assert413WithHeaders(
      await adminFn.onRequestDelete(makeReq("/api/admin", "DELETE", { keyHash: memberHash, pad: fiveMibPad }, { "X-Sync-Key": adminKey })),
      "admin DELETE 5MiB"
    );

    // 9f. Streamed chunked oversized body without Content-Length on /api/passphrase-apply & /api/admin
    const streamApply = makeTrackedStream(50, 4096);
    const streamApplyRes = await applyFn.onRequestPost({
      request: new Request("https://biochem-quiz-alo.pages.dev/api/passphrase-apply", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Origin": "https://biochem-quiz-alo.pages.dev",
          "CF-Connecting-IP": "198.51.100.78",
        },
        body: streamApply.stream,
        duplex: "half",
      }),
      env,
      waitUntil: p => waitUntilPromises.push(p),
    });
    await assert413WithHeaders(streamApplyRes, "passphrase-apply chunked");
    assert.equal(streamApply.getStats().cancelled, true);
    assert(streamApply.getStats().pulled <= 6);
  }

  // 10. Regression: DELETE /api/admin records a revoked tombstone AND purges sync_users,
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
  assert.equal((await createRevokedRes.json()).remainingSlots, 0);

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
  assert.equal(postDelDash.summary.remainingSlots, 1);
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
  assert.equal((await restoreRes.json()).remainingSlots, 0);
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

  // 11. Bounded JSON body enforcement (413 before JSON.parse, both with Content-Length and chunked streams)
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

  console.log("OK: admin auth, self-apply pending queue, sync/AI toggles, instant revoke, 10-member quota cap, delete/refill, progress & activity dashboard, bounded JSON body limits, tombstone revocation & default sync/KV/reactions purge on delete");
} finally {
  globalThis.fetch = origFetch;
  sql.close();
}
