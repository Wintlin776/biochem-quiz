import assert from "node:assert/strict";
import { createMockD1, sha256 } from "./_lib/mock-d1.mjs";
import {
  onRequestGet,
  onRequestOptions,
  onRequestPost,
} from "../functions/api/explanations.js";

const { sql, db } = createMockD1();

const now = Date.now();
const memberKey = "member-sync-key-alpha-123";
const memberHex = sha256(memberKey);
const secondKey = "member-sync-key-beta-456";
const secondHex = sha256(secondKey);
const adminKey = "admin-sync-key-root-789";
const adminHex = sha256(adminKey);
const pendingKey = "pending-sync-key-000";
const pendingHex = sha256(pendingKey);
const disabledAiKey = "no-ai-sync-key-111";
const disabledAiHex = sha256(disabledAiKey);

const insertAccount = sql.prepare(
  `INSERT INTO passphrase_accounts(
     key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
     ai_daily_limit, created_at, updated_at
   ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
);
insertAccount.run(memberHex, "Member A", "me****23", "active", 0, 1, 1, 50, now, now);
insertAccount.run(secondHex, "Member B", "me****56", "active", 0, 1, 1, 50, now, now);
insertAccount.run(adminHex, "Admin", "ad****89", "active", 1, 1, 1, 200, now, now);
insertAccount.run(pendingHex, "Pending", "pe****00", "pending", 0, 0, 0, 50, now, now);
insertAccount.run(disabledAiHex, "NoAI", "no****11", "active", 0, 1, 0, 50, now, now);

const baseEnv = {
  SYNC_DB: db,
  GEMINI_API_KEY: "test-secret-explanation-key",
};

const origFetch = globalThis.fetch;
let upstreamCalls = [];
let mockUpstreamResponder = null;

globalThis.fetch = async (url, init) => {
  const body = init?.body ? JSON.parse(init.body) : null;
  upstreamCalls.push({ url: String(url), headers: init?.headers || {}, body });
  return mockUpstreamResponder(url, init, body);
};

function makeGeminiSseStream(chunks, id = "inter_exp_001") {
  const enc = new TextEncoder();
  const events = [
    `event: interaction.created\ndata: ${JSON.stringify({ interaction: { id, status: "in_progress", model: "gemini-helium" }, event_type: "interaction.created" })}\n\n`,
    ...chunks.map(t => `event: step.delta\ndata: ${JSON.stringify({ index: 0, delta: { type: "text", text: t }, event_type: "step.delta" })}\n\n`),
    `event: interaction.completed\ndata: ${JSON.stringify({ interaction: { id, status: "completed", usage: { total_tokens: 95 } }, event_type: "interaction.completed" })}\n\n`,
  ];
  return new ReadableStream({
    start(ctrl) {
      for (const e of events) ctrl.enqueue(enc.encode(e));
      ctrl.close();
    },
  });
}

const pendingTasks = [];
async function flushWaitUntil() {
  while (pendingTasks.length) {
    const batch = pendingTasks.splice(0, pendingTasks.length);
    await Promise.all(batch);
  }
}

async function callGet(params, { key, env = baseEnv, origin } = {}) {
  const qs = Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
  const headers = {};
  if (key) headers["X-Sync-Key"] = key;
  if (origin) headers["Origin"] = origin;
  const req = new Request(`https://biochem-quiz-alo.pages.dev/api/explanations?${qs}`, {
    method: "GET",
    headers,
  });
  return onRequestGet({
    request: req,
    env,
    waitUntil: p => pendingTasks.push(p),
  });
}

async function callPost(body, { key, env = baseEnv, ip = "198.51.100.10", origin } = {}) {
  const headers = {
    "Content-Type": "application/json",
    "CF-Connecting-IP": ip,
  };
  if (key !== undefined && key !== null) headers["X-Sync-Key"] = key;
  if (origin) headers["Origin"] = origin;
  const req = new Request("https://biochem-quiz-alo.pages.dev/api/explanations", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  return onRequestPost({
    request: req,
    env,
    waitUntil: p => pendingTasks.push(p),
  });
}

function getRateCount(bucketPrefix) {
  const row = sql.prepare("SELECT count FROM rate_limits WHERE bucket LIKE ? LIMIT 1").get(`${bucketPrefix}%`);
  return row ? Number(row.count) : 0;
}

const sampleQuestion = {
  id: "imm_ch1_12",
  courseLabel: "医学免疫学",
  chapter: 1,
  chapterTitle: "第一章 免疫学概论",
  type: "mcq",
  subType: "A1",
  num: 12,
  stem: "关于适应性免疫应答的主要特征，下列描述最准确的是？",
  options: {
    A: "出生即有，数分钟内发挥效应",
    B: "依赖 PRR 识别共有模式",
    C: "具有高度抗原特异性和免疫记忆",
    D: "主要由中性粒细胞吞噬介导",
  },
  answer: "C",
};

try {
  // 1. OPTIONS CORS preflight & security headers
  const optRes = await onRequestOptions({
    request: new Request("https://biochem-quiz-alo.pages.dev/api/explanations", {
      method: "OPTIONS",
      headers: { Origin: "https://biochem-quiz-alo.pages.dev" },
    }),
  });
  assert.equal(optRes.status, 204);
  assert.equal(optRes.headers.get("Access-Control-Allow-Origin"), "https://biochem-quiz-alo.pages.dev");
  assert.equal(optRes.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(optRes.headers.get("Referrer-Policy"), "no-referrer");
  assert.equal(optRes.headers.get("Cache-Control"), "no-store");

  const evilGet = await callGet({ course: "immunology", qid: "imm_ch1_12" }, { origin: "https://evil.example" });
  assert.equal(evilGet.status, 403);

  // 2. GET parameter validation
  const badCourse = await callGet({ course: "unknown", qid: "q1" });
  assert.equal(badCourse.status, 400);
  const badQid = await callGet({ course: "immunology", qid: "../etc/passwd" });
  assert.equal(badQid.status, 400);

  // 3. GET cache miss returns cached: false and deducts ZERO quota
  const missGet = await callGet({ course: "immunology", qid: "imm_ch1_12", lang: "zh" });
  assert.equal(missGet.status, 200);
  const missJson = await missGet.json();
  assert.equal(missJson.cached, false);
  assert.equal(missJson.explanation, null);
  assert.equal(missJson.isAdmin, false);
  assert.equal(getRateCount(`ai:rpm:${memberHex}`), 0);
  assert.equal(getRateCount(`ai:day:${memberHex}`), 0);

  // 4. POST auth enforcement
  const noKeyRes = await callPost({ course: "immunology", qid: "imm_ch1_12", question: sampleQuestion });
  assert.equal(noKeyRes.status, 401);

  const pendingRes = await callPost({ course: "immunology", qid: "imm_ch1_12", question: sampleQuestion }, { key: pendingKey });
  assert.equal(pendingRes.status, 403);
  assert.equal((await pendingRes.json()).code, "passphrase_pending");

  const disabledAiRes = await callPost({ course: "immunology", qid: "imm_ch1_12", question: sampleQuestion }, { key: disabledAiKey });
  assert.equal(disabledAiRes.status, 403);
  assert.equal((await disabledAiRes.json()).code, "ai_disabled");

  const unmanagedRes = await callPost({ course: "immunology", qid: "imm_ch1_12", question: sampleQuestion }, { key: "unregistered-key-999" });
  assert.equal(unmanagedRes.status, 403);
  assert.equal((await unmanagedRes.json()).code, "ai_not_authorized");

  // 5. POST cache miss generates via Gemini, persists to D1, and bills quota
  upstreamCalls = [];
  mockUpstreamResponder = async () =>
    new Response(makeGeminiSseStream(["**C 项正确**：", "适应性免疫由 T/B 细胞介导，具有抗原特异性与免疫记忆。"]), {
      status: 200,
      headers: { "Content-Type": "text/event-stream; charset=utf-8" },
    });

  const genRes = await callPost(
    { course: "immunology", qid: "imm_ch1_12", lang: "zh", question: sampleQuestion },
    { key: memberKey }
  );
  assert.equal(genRes.status, 200);
  const genJson = await genRes.json();
  assert.equal(genJson.cached, false);
  assert.equal(genJson.generated, true);
  assert.equal(genJson.explanation, "**C 项正确**：适应性免疫由 T/B 细胞介导，具有抗原特异性与免疫记忆。");
  assert.equal(genJson.isAdmin, false);
  assert.equal(upstreamCalls.length, 1);
  assert.equal(getRateCount(`ai:rpm:${memberHex}`), 1);
  assert.equal(getRateCount(`ai:day:${memberHex}`), 1);
  await flushWaitUntil();

  // Verify persisted D1 row
  const storedRow = sql.prepare(
    "SELECT explanation_md, hit_count, created_by_hash FROM question_explanations WHERE course = ? AND qid = ? AND lang = ?"
  ).get("immunology", "imm_ch1_12", "zh");
  assert.equal(storedRow.explanation_md, genJson.explanation);
  assert.equal(storedRow.hit_count, 0);
  assert.equal(storedRow.created_by_hash, memberHex);

  // 6. GET cache hit returns cached explanation, increments hit_count, deducts ZERO quota
  const hitGet = await callGet({ course: "immunology", qid: "imm_ch1_12", lang: "zh" });
  assert.equal(hitGet.status, 200);
  const hitJson = await hitGet.json();
  assert.equal(hitJson.cached, true);
  assert.equal(hitJson.explanation, genJson.explanation);
  assert.equal(hitJson.hitCount, 1);
  await flushWaitUntil();

  const afterGetRow = sql.prepare(
    "SELECT hit_count FROM question_explanations WHERE course = ? AND qid = ? AND lang = ?"
  ).get("immunology", "imm_ch1_12", "zh");
  assert.equal(afterGetRow.hit_count, 1);
  assert.equal(getRateCount(`ai:rpm:${secondHex}`), 0);
  assert.equal(getRateCount(`ai:day:${secondHex}`), 0);

  // 7. POST cache hit by second learner reuses D1 row with ZERO Gemini calls & ZERO quota deduction
  upstreamCalls = [];
  const secondPostRes = await callPost(
    { course: "immunology", qid: "imm_ch1_12", lang: "zh", question: sampleQuestion },
    { key: secondKey }
  );
  assert.equal(secondPostRes.status, 200);
  const secondPostJson = await secondPostRes.json();
  assert.equal(secondPostJson.cached, true);
  assert.equal(secondPostJson.generated, false);
  assert.equal(secondPostJson.explanation, genJson.explanation);
  assert.equal(secondPostJson.hitCount, 2);
  assert.equal(upstreamCalls.length, 0, "POST cache hit must not call Gemini");
  assert.equal(getRateCount(`ai:rpm:${secondHex}`), 0, "POST cache hit must not consume ai:rpm");
  assert.equal(getRateCount(`ai:day:${secondHex}`), 0, "POST cache hit must not consume ai:day");
  await flushWaitUntil();

  // 8. Concurrent write deduplication (two misses race on the same question)
  let releaseFirst;
  let releaseSecond;
  const firstGate = new Promise(r => { releaseFirst = r; });
  const secondGate = new Promise(r => { releaseSecond = r; });
  let raceIdx = 0;
  mockUpstreamResponder = async () => {
    const idx = ++raceIdx;
    if (idx === 1) {
      await firstGate;
      return new Response(makeGeminiSseStream(["第一次生成的规范解析"]), {
        status: 200,
        headers: { "Content-Type": "text/event-stream; charset=utf-8" },
      });
    }
    await secondGate;
    return new Response(makeGeminiSseStream(["第二次并发生成的解析（应被去重丢弃）"]), {
      status: 200,
      headers: { "Content-Type": "text/event-stream; charset=utf-8" },
    });
  };

  const raceQ = { ...sampleQuestion, id: "imm_ch2_05", missingAnswer: true };
  const p1 = callPost({ course: "immunology", qid: "imm_ch2_05", lang: "zh", question: raceQ }, { key: memberKey });
  const p2 = callPost({ course: "immunology", qid: "imm_ch2_05", lang: "zh", question: raceQ }, { key: secondKey });
  // Let both enter Gemini fetch before resolving
  await new Promise(r => setTimeout(r, 20));
  releaseFirst();
  const r1 = await p1;
  releaseSecond();
  const r2 = await p2;
  const j1 = await r1.json();
  const j2 = await r2.json();
  assert.equal(j1.explanation, "第一次生成的规范解析");
  assert.equal(j2.explanation, "第一次生成的规范解析", "Losing concurrent write must return winning canonical D1 row");
  assert.equal(j2.cached, true);
  assert.equal(j2.generated, false);
  await flushWaitUntil();

  // 9. Rate-limit enforcement on cache miss (ai:day limit)
  const limitedEnv = { ...baseEnv, AI_RPM_LIMIT: "1" };
  // Member A already used >= 2 RPM in this minute window, so next miss must 429
  const rlRes = await callPost(
    { course: "mayuan", qid: "my_ch1_01", lang: "zh", question: { ...sampleQuestion, id: "my_ch1_01" } },
    { key: memberKey, env: limitedEnv }
  );
  assert.equal(rlRes.status, 429);
  assert.equal((await rlRes.json()).code, "rate_limited");
  assert.ok(Number(rlRes.headers.get("Retry-After")) >= 1);

  // 10. Admin force: true regeneration vs non-admin 403
  upstreamCalls = [];
  const nonAdminForce = await callPost(
    { course: "immunology", qid: "imm_ch1_12", lang: "zh", force: true, question: sampleQuestion },
    { key: memberKey }
  );
  assert.equal(nonAdminForce.status, 403);
  assert.equal((await nonAdminForce.json()).code, "admin_required");
  assert.equal(upstreamCalls.length, 0);

  mockUpstreamResponder = async () =>
    new Response(makeGeminiSseStream(["管理员刷新后的最新解析"]), {
      status: 200,
      headers: { "Content-Type": "text/event-stream; charset=utf-8" },
    });

  const adminForce = await callPost(
    { course: "immunology", qid: "imm_ch1_12", lang: "zh", force: true, question: sampleQuestion },
    { key: adminKey }
  );
  assert.equal(adminForce.status, 200);
  const adminForceJson = await adminForce.json();
  assert.equal(adminForceJson.explanation, "管理员刷新后的最新解析");
  assert.equal(adminForceJson.generated, true);
  assert.equal(adminForceJson.isAdmin, true);
  await flushWaitUntil();

  // GET with admin key reports isAdmin: true and returns updated explanation
  const adminGet = await callGet({ course: "immunology", qid: "imm_ch1_12", lang: "zh" }, { key: adminKey });
  const adminGetJson = await adminGet.json();
  assert.equal(adminGetJson.cached, true);
  assert.equal(adminGetJson.explanation, "管理员刷新后的最新解析");
  assert.equal(adminGetJson.isAdmin, true);
  await flushWaitUntil();

  // 11. Missing question_explanations table auto-creation
  const { db: freshDb } = createMockD1({
    transformSchema: schema => schema.replace(/CREATE TABLE IF NOT EXISTS question_explanations[\s\S]*$/i, ""),
  });
  const freshEnv = { SYNC_DB: freshDb, GEMINI_API_KEY: "test-secret-key" };
  const autoGet = await callGet({ course: "histology", qid: "hist_non_mcq_1", lang: "zh" }, { env: freshEnv });
  assert.equal(autoGet.status, 200);
  assert.equal((await autoGet.json()).cached, false);

  console.log("OK: explanations GET/POST cache hit & miss, zero-quota hits, auth gating, concurrent write dedup, rate-limit enforcement, admin force refresh, and table auto-creation");
} finally {
  globalThis.fetch = origFetch;
}
