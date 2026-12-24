import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createMockD1, sha256 } from "./_lib/mock-d1.mjs";
import { onRequestOptions, onRequestPost } from "../functions/api/ai.js";

// In-memory D1 + KV setup matching production schema
const { sql, db } = createMockD1();

const validKey = "valid-ai-key-123";
const validHex = sha256(validKey);
sql.prepare("INSERT INTO sync_users(owner, rev, epoch, meta, token) VALUES(?, 1, 0, '{}', 't')")
  .run(`sync:v1:${validHex}`);

const kvOnlyKey = "kv-only-ai-key";
const kvOnlyHex = sha256(kvOnlyKey);
const kv = new Map([[`sync:v1:${kvOnlyHex}`, JSON.stringify({ records: {} })]]);

const requestedAssetPaths = [];
const realFig = readFileSync(new URL("../assets/fig17_2.png", import.meta.url));
const assets = {
  async fetch(url) {
    const pathname = new URL(url).pathname;
    requestedAssetPaths.push(pathname);
    if (pathname === "/assets/fig17_2.png") {
      return new Response(realFig, { status: 200, headers: { "Content-Type": "image/png" } });
    }
    return new Response("Not found", { status: 404 });
  },
};

const baseEnv = {
  SYNC_DB: db,
  SYNC_KV: { get: async k => kv.get(k) || null },
  ASSETS: assets,
  GEMINI_API_KEY: "test-secret-gemini-key",
  // Legacy (unmanaged) keys below rely on the explicit opt-in; default-deny is tested in step 11.
  AI_ALLOW_UNMANAGED_KEYS: "1",
};

const origFetch = globalThis.fetch;
let capturedUpstream = [];
let mockUpstreamResponder = null;
globalThis.fetch = async (url, init) => {
  const body = init?.body ? JSON.parse(init.body) : null;
  capturedUpstream.push({ url: String(url), headers: init?.headers || {}, body });
  return mockUpstreamResponder(url, init, body);
};

async function callAi(body, { key, env = baseEnv, ip = "198.51.100.1", origin } = {}) {
  const headers = {
    "Content-Type": "application/json",
    "CF-Connecting-IP": ip,
  };
  if (key !== undefined && key !== null) headers["X-Sync-Key"] = key;
  if (origin) headers["Origin"] = origin;
  const req = new Request("https://biochem-quiz-alo.pages.dev/api/ai", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  return onRequestPost({ request: req, env, waitUntil: p => p });
}

function parseSse(text) {
  return text.split(/\r?\n\r?\n/)
    .map(b => b.trim())
    .filter(Boolean)
    .map(b => {
      let event = "";
      const dataLines = [];
      for (const l of b.split(/\r?\n/)) {
        if (l.startsWith("event:")) event = l.slice(6).trim();
        else if (l.startsWith("data:")) dataLines.push(l.slice(5).trimStart());
      }
      return { event, data: JSON.parse(dataLines.join("\n")) };
    });
}

function makeGeminiSseStream(chunks, id = "inter_001") {
  const enc = new TextEncoder();
  const events = [
    `event: interaction.created\ndata: ${JSON.stringify({ interaction: { id, status: "in_progress", model: "gemini-helium" }, event_type: "interaction.created" })}\n\n`,
    `event: step.start\ndata: ${JSON.stringify({ index: 0, step: { type: "model_output" }, event_type: "step.start" })}\n\n`,
    ...chunks.map(t => `event: step.delta\ndata: ${JSON.stringify({ index: 0, delta: { type: "text", text: t }, event_type: "step.delta" })}\n\n`),
    `event: step.stop\ndata: ${JSON.stringify({ index: 0, event_type: "step.stop" })}\n\n`,
    `event: interaction.completed\ndata: ${JSON.stringify({ interaction: { id, status: "completed", usage: { total_tokens: 120 } }, event_type: "interaction.completed" })}\n\n`,
  ];
  return new ReadableStream({
    start(ctrl) {
      for (const e of events) ctrl.enqueue(enc.encode(e));
      ctrl.close();
    },
  });
}

try {
  // 1. OPTIONS preflight & CORS allowlist + security headers
  const optAllowed = await onRequestOptions({
    request: new Request("https://biochem-quiz-alo.pages.dev/api/ai", {
      method: "OPTIONS",
      headers: { Origin: "https://biochem-quiz-alo.pages.dev" },
    }),
  });
  assert.equal(optAllowed.status, 204);
  assert.equal(optAllowed.headers.get("Access-Control-Allow-Origin"), "https://biochem-quiz-alo.pages.dev");
  assert.equal(optAllowed.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(optAllowed.headers.get("Referrer-Policy"), "no-referrer");
  assert.equal(optAllowed.headers.get("Cache-Control"), "no-store");

  const optPreview = await onRequestOptions({
    request: new Request("https://biochem-quiz-alo.pages.dev/api/ai", {
      method: "OPTIONS",
      headers: { Origin: "https://abc123.biochem-quiz-alo.pages.dev" },
    }),
  });
  assert.equal(optPreview.status, 204);
  assert.equal(optPreview.headers.get("Access-Control-Allow-Origin"), "https://abc123.biochem-quiz-alo.pages.dev");

  const optEvil = await onRequestOptions({
    request: new Request("https://biochem-quiz-alo.pages.dev/api/ai", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example" },
    }),
  });
  assert.equal(optEvil.status, 204);
  assert.equal(optEvil.headers.get("Access-Control-Allow-Origin"), null);

  const postEvil = await callAi({ prompt: "hi", question: { stem: "s" } }, { key: validKey, origin: "https://evil.example", ip: "198.51.100.2" });
  assert.equal(postEvil.status, 403);
  const postEvilJson = await postEvil.json();
  assert.equal(postEvilJson.code, "forbidden_origin");

  // Production URLs reject loopback origins, while local target URLs allow loopback origins
  for (const localOrigin of ["http://localhost:9999", "http://127.0.0.1:9999"]) {
    const optProdLocal = await onRequestOptions({
      request: new Request("https://biochem-quiz-alo.pages.dev/api/ai", {
        method: "OPTIONS",
        headers: { Origin: localOrigin },
      }),
    });
    assert.equal(optProdLocal.status, 204);
    assert.equal(optProdLocal.headers.get("Access-Control-Allow-Origin"), null);

    const postProdLocal = await callAi({ prompt: "hi", question: { stem: "s" } }, { key: validKey, origin: localOrigin, ip: "198.51.100.3" });
    assert.equal(postProdLocal.status, 403);
    assert.equal(postProdLocal.headers.get("Access-Control-Allow-Origin"), null);
    assert.equal((await postProdLocal.json()).code, "forbidden_origin");

    for (const localTarget of ["http://localhost:8788/api/ai", "http://127.0.0.1:8788/api/ai"]) {
      const optLocalTarget = await onRequestOptions({
        request: new Request(localTarget, {
          method: "OPTIONS",
          headers: { Origin: localOrigin },
        }),
      });
      assert.equal(optLocalTarget.status, 204);
      assert.equal(optLocalTarget.headers.get("Access-Control-Allow-Origin"), localOrigin);

      const postLocalTarget = await onRequestPost({
        request: new Request(localTarget, {
          method: "POST",
          headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.4", Origin: localOrigin },
          body: JSON.stringify({ prompt: "hi", question: { stem: "s" } }),
        }),
        env: baseEnv,
        waitUntil: p => p,
      });
      assert.equal(postLocalTarget.status, 401);
      assert.equal(postLocalTarget.headers.get("Access-Control-Allow-Origin"), localOrigin);
    }
  }

  // 2. Auth & config guards
  assert.equal((await callAi({ prompt: "hi", question: { stem: "s" } }, { ip: "198.51.100.10" })).status, 401);
  assert.equal((await callAi({ prompt: "hi", question: { stem: "s" } }, { key: "wrong-key-999", ip: "198.51.100.11" })).status, 403);
  assert.equal((await callAi({ prompt: "hi", question: { stem: "s" } }, { key: validKey, env: { ...baseEnv, GEMINI_API_KEY: "" }, ip: "198.51.100.12" })).status, 503);
  assert.equal((await callAi({ prompt: "hi", model: "gemini-1.5-pro", question: { stem: "s" } }, { key: validKey, ip: "198.51.100.12" })).status, 400);

  // 3. Multimodal asset loading + traversal protection + spoiler-free gating + default gemini-helium
  capturedUpstream = [];
  requestedAssetPaths.length = 0;
  mockUpstreamResponder = async () => new Response(makeGeminiSseStream(["你好", "，请看图"]), {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });

  const r1 = await callAi({
    course: "biochem",
    language: "zh",
    spoilerFree: true,
    prompt: "帮我解读这张图",
    question: {
      stem: "Jacob 和 Monod 实验",
      options: { A: "选项A", B: "选项B" },
      answer: "B",
      explanation: "绝不能泄露的解析",
      assetImages: ["../secret.txt", "https://evil.test/x.png", "assets/fig17_2.png"],
    },
  }, { key: validKey });

  assert.equal(r1.status, 200);
  const ev1 = parseSse(await r1.text());
  assert.equal(ev1[0].event, "meta");
  assert.equal(ev1[0].data.interactionId, "inter_001");
  assert.equal(ev1[0].data.assetImages, 1);
  assert.equal(ev1.filter(e => e.event === "delta").map(e => e.data.text).join(""), "你好，请看图");
  assert.equal(ev1[ev1.length - 1].event, "done");

  assert.deepEqual(requestedAssetPaths, ["/assets/fig17_2.png"]);
  assert.equal(capturedUpstream.length, 1);
  assert.equal(capturedUpstream[0].url, "https://generativelanguage.googleapis.com/v1/interactions");
  assert.equal(capturedUpstream[0].headers["x-goog-api-key"], "test-secret-gemini-key");
  const upBody1 = capturedUpstream[0].body;
  assert.equal(upBody1.model, "gemini-helium");
  assert.equal(upBody1.generation_config.max_output_tokens, 16384);
  assert.equal(upBody1.generation_config.thinking_level, "medium");
  assert.equal(upBody1.stream, true);
  assert.equal(upBody1.store, true);
  assert(upBody1.system_instruction.includes("绝不能直接说出正确选项字母"));
  assert(upBody1.system_instruction.includes("Markdown") && upBody1.system_instruction.includes("LaTeX"));
  assert(upBody1.system_instruction.includes("$$...$$"));
  assert(Array.isArray(upBody1.input));
  assert.equal(upBody1.input[0].type, "text");
  assert(!upBody1.input[0].text.includes("绝不能泄露的解析"));
  assert.equal(upBody1.input[1].type, "image");
  assert.equal(upBody1.input[1].mime_type, "image/png");
  assert.equal(upBody1.input[1].data.length, Buffer.from(realFig).toString("base64").length);

  // 4. Same-user multi-turn follow-up with previous_interaction_id + non-spoiler-free context + KV-only auth
  capturedUpstream = [];
  mockUpstreamResponder = async () => new Response(makeGeminiSseStream(["详细解析"], "inter_002"), {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
  const r2 = await callAi({
    course: "histology",
    language: "both",
    spoilerFree: false,
    previousInteractionId: "inter_001",
    includeQuestionContext: true,
    prompt: "为什么选 B？",
    question: {
      stem: "被覆上皮分类",
      answer: "B",
      explanation: "按细胞层数和表层细胞形态分类",
    },
  }, { key: validKey });
  assert.equal(r2.status, 200);
  await r2.text();
  const upBody2 = capturedUpstream[0].body;
  assert.equal(upBody2.previous_interaction_id, "inter_001");
  assert(upBody2.system_instruction.includes("组织学与胚胎学"));
  assert(upBody2.input.includes("按细胞层数和表层细胞形态分类"));

  // KV-only auth still works for its own new interaction
  capturedUpstream = [];
  mockUpstreamResponder = async () => new Response(makeGeminiSseStream(["KV 回答"], "inter_kv_001"), {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
  const rKv = await callAi({
    course: "histology",
    language: "both",
    spoilerFree: false,
    prompt: "帮我总结一下",
    question: {
      stem: "被覆上皮分类",
      answer: "B",
      explanation: "按细胞层数和表层细胞形态分类",
    },
  }, { key: kvOnlyKey });
  assert.equal(rKv.status, 200);
  await rKv.text();
  assert.equal(capturedUpstream.length, 1);

  // 5. Upstream 429 friendly Chinese error
  mockUpstreamResponder = async () => new Response(JSON.stringify({ error: { message: "Quota exceeded" } }), { status: 429 });
  const r3 = await callAi({
    prompt: "再问一次",
    question: { stem: "s" },
  }, { key: validKey });
  assert.equal(r3.status, 429);
  const e3 = await r3.json();
  assert(e3.error.includes("额度不足") || e3.error.includes("频繁"));

  // 6. Secret scrubbing in upstream error responses
  mockUpstreamResponder = async () => new Response(
    JSON.stringify({ error: { message: "Invalid key test-secret-gemini-key and AIzaSyDummyLeakedKey1234567890123" } }),
    { status: 400 }
  );
  const rScrub = await callAi({
    prompt: "触发上游错误脱敏测试",
    question: { stem: "s" },
  }, { key: validKey, ip: "198.51.100.20" });
  assert.equal(rScrub.status, 400);
  const scrubBody = await rScrub.json();
  assert(!scrubBody.error.includes("test-secret-gemini-key"));
  assert(!scrubBody.error.includes("AIzaSyDummyLeakedKey1234567890123"));
  assert(scrubBody.error.includes("[REDACTED]"));

  // 7. Per-user RPM burst limit (AI_RPM_LIMIT=2)
  sql.exec("DELETE FROM rate_limits");
  capturedUpstream = [];
  mockUpstreamResponder = async () => new Response(makeGeminiSseStream(["ok"]), {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
  const rpmEnv = { ...baseEnv, AI_RPM_LIMIT: "2", AI_DAILY_LIMIT: "100" };
  const rpm1 = await callAi({ prompt: "rpm1", question: { stem: "s" } }, { key: validKey, env: rpmEnv, ip: "198.51.100.30" });
  assert.equal(rpm1.status, 200);
  assert.equal(rpm1.headers.get("X-RateLimit-Remaining-Minute"), "1");
  await rpm1.text();
  const rpm2 = await callAi({ prompt: "rpm2", question: { stem: "s" } }, { key: validKey, env: rpmEnv, ip: "198.51.100.30" });
  assert.equal(rpm2.status, 200);
  assert.equal(rpm2.headers.get("X-RateLimit-Remaining-Minute"), "0");
  await rpm2.text();
  const callsBeforeRpmBlock = capturedUpstream.length;
  const rpm3 = await callAi({ prompt: "rpm3", question: { stem: "s" } }, { key: validKey, env: rpmEnv, ip: "198.51.100.30" });
  assert.equal(rpm3.status, 429);
  assert(Number(rpm3.headers.get("Retry-After")) >= 1);
  assert.equal(capturedUpstream.length, callsBeforeRpmBlock);
  assert.equal((await rpm3.json()).code, "rate_limited");

  // 8. Per-user daily quota limit (AI_DAILY_LIMIT=2)
  sql.exec("DELETE FROM rate_limits");
  capturedUpstream = [];
  const dayEnv = { ...baseEnv, AI_RPM_LIMIT: "10", AI_DAILY_LIMIT: "2" };
  const d1 = await callAi({ prompt: "d1", question: { stem: "s" } }, { key: kvOnlyKey, env: dayEnv, ip: "198.51.100.40" });
  assert.equal(d1.status, 200);
  assert.equal(d1.headers.get("X-RateLimit-Remaining-Day"), "1");
  await d1.text();
  const d2 = await callAi({ prompt: "d2", question: { stem: "s" } }, { key: kvOnlyKey, env: dayEnv, ip: "198.51.100.40" });
  assert.equal(d2.status, 200);
  assert.equal(d2.headers.get("X-RateLimit-Remaining-Day"), "0");
  await d2.text();
  const callsBeforeDayBlock = capturedUpstream.length;
  const d3 = await callAi({ prompt: "d3", question: { stem: "s" } }, { key: kvOnlyKey, env: dayEnv, ip: "198.51.100.40" });
  assert.equal(d3.status, 429);
  assert(Number(d3.headers.get("Retry-After")) >= 1);
  assert.equal(capturedUpstream.length, callsBeforeDayBlock);

  // 9. Auth brute-force IP limit (AI_AUTH_FAIL_LIMIT=3)
  sql.exec("DELETE FROM rate_limits");
  const bruteEnv = { ...baseEnv, AI_AUTH_FAIL_LIMIT: "3" };
  const b1 = await callAi({ prompt: "x", question: { stem: "s" } }, { key: "bad-key-1", env: bruteEnv, ip: "203.0.113.55" });
  assert.equal(b1.status, 403);
  const b2 = await callAi({ prompt: "x", question: { stem: "s" } }, { key: "bad-key-2", env: bruteEnv, ip: "203.0.113.55" });
  assert.equal(b2.status, 403);
  const b3 = await callAi({ prompt: "x", question: { stem: "s" } }, { key: "bad-key-3", env: bruteEnv, ip: "203.0.113.55" });
  assert.equal(b3.status, 403);
  const b4 = await callAi({ prompt: "x", question: { stem: "s" } }, { key: "bad-key-4", env: bruteEnv, ip: "203.0.113.55" });
  assert.equal(b4.status, 429);
  assert(Number(b4.headers.get("Retry-After")) >= 1);
  const b5 = await callAi({ prompt: "x", question: { stem: "s" } }, { key: "bad-key-5", env: bruteEnv, ip: "203.0.113.55" });
  assert.equal(b5.status, 429);

  // 10. gemini-4-neon token budget + incomplete truncation flag + interaction.failed scrubbing
  sql.exec("DELETE FROM rate_limits");
  capturedUpstream = [];
  mockUpstreamResponder = async () => {
    const enc = new TextEncoder();
    const events = [
      `event: interaction.created\ndata: ${JSON.stringify({ interaction: { id: "inter_inc", status: "in_progress" }, event_type: "interaction.created" })}\n\n`,
      `event: step.delta\ndata: ${JSON.stringify({ delta: { type: "text", text: "截断前内容" }, event_type: "step.delta" })}\n\n`,
      `event: interaction.completed\ndata: ${JSON.stringify({ interaction: { id: "inter_inc", status: "incomplete", usage: { total_tokens: 16384 } }, event_type: "interaction.completed" })}\n\n`,
    ];
    return new Response(new ReadableStream({
      start(ctrl) { for (const e of events) ctrl.enqueue(enc.encode(e)); ctrl.close(); },
    }), { status: 200, headers: { "Content-Type": "text/event-stream" } });
  };
  const rNeon = await callAi({
    model: "gemini-4-neon",
    prompt: "深度解析",
    question: { stem: "s" },
  }, { key: validKey, ip: "198.51.100.60" });
  assert.equal(rNeon.status, 200);
  const neonEvents = parseSse(await rNeon.text());
  assert.equal(capturedUpstream[0].body.generation_config.max_output_tokens, 32768);
  assert.equal(capturedUpstream[0].body.generation_config.thinking_level, "high");
  const doneNeon = neonEvents.find(e => e.event === "done");
  assert.equal(doneNeon.data.status, "incomplete");
  assert.equal(doneNeon.data.truncated, true);

  mockUpstreamResponder = async () => {
    const enc = new TextEncoder();
    const events = [
      `event: interaction.created\ndata: ${JSON.stringify({ interaction: { id: "inter_fail", status: "in_progress" }, event_type: "interaction.created" })}\n\n`,
      `event: interaction.failed\ndata: ${JSON.stringify({ event_type: "interaction.failed", error: { message: "bad key test-secret-gemini-key" } })}\n\n`,
    ];
    return new Response(new ReadableStream({
      start(ctrl) { for (const e of events) ctrl.enqueue(enc.encode(e)); ctrl.close(); },
    }), { status: 200, headers: { "Content-Type": "text/event-stream" } });
  };
  const rFail = await callAi({
    prompt: "fail test",
    question: { stem: "s" },
  }, { key: validKey, ip: "198.51.100.61" });
  assert.equal(rFail.status, 200);
  const failEvents = parseSse(await rFail.text());
  const errEv = failEvents.find(e => e.event === "error");
  assert(errEv && !errEv.data.error.includes("test-secret-gemini-key") && errEv.data.error.includes("[REDACTED]"));

  // 11. Unmanaged keys (sync_users / KV-only, no passphrase_accounts row) are denied by default
  sql.exec("DELETE FROM rate_limits");
  capturedUpstream = [];
  mockUpstreamResponder = async () => new Response(makeGeminiSseStream(["ok"]), {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
  const { AI_ALLOW_UNMANAGED_KEYS: _omit, ...strictEnv } = baseEnv;
  for (const k of [validKey, kvOnlyKey]) {
    const denied = await callAi({ prompt: "x", question: { stem: "s" } }, { key: k, env: strictEnv, ip: "198.51.100.70" });
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).code, "ai_not_authorized");
  }
  assert.equal(capturedUpstream.length, 0);
  // ...and those denials feed the per-IP auth-fail lock
  const lockEnv = { ...strictEnv, AI_AUTH_FAIL_LIMIT: "2" };
  assert.equal((await callAi({ prompt: "x", question: { stem: "s" } }, { key: validKey, env: lockEnv, ip: "198.51.100.70" })).status, 429);

  // Env-configured admin hash (no table row) still has access
  const envAdminKey = "env-admin-only-key";
  const adminEnv = { ...strictEnv, ADMIN_PASSPHRASE_HASH: sha256(envAdminKey) };
  const adminOk = await callAi({ prompt: "x", question: { stem: "s" } }, { key: envAdminKey, env: adminEnv, ip: "198.51.100.71" });
  assert.equal(adminOk.status, 200);
  await adminOk.text();

  // 12. Immunology course context routes to 《医学免疫学》 system instruction
  capturedUpstream = [];
  const immunoRes = await callAi({
    course: "immunology",
    language: "zh",
    prompt: "解释克隆选择学说",
    question: { chapter: 1, num: 1, stem: "Burnet提出的著名学说是" },
  }, { key: envAdminKey, env: adminEnv, ip: "198.51.100.72" });
  assert.equal(immunoRes.status, 200);
  await immunoRes.text();
  assert(capturedUpstream[0].body.system_instruction.includes("医学免疫学"));

  // 13. MaoYuan course context routes to 《马克思主义基本原理》 system instruction
  capturedUpstream = [];
  const mayuanRes = await callAi({
    course: "mayuan",
    language: "zh",
    prompt: "解释价值规律",
    question: { chapter: 1, num: 1, stem: "马克思主义理论从狭义上说是" },
  }, { key: envAdminKey, env: adminEnv, ip: "198.51.100.73" });
  assert.equal(mayuanRes.status, 200);
  await mayuanRes.text();
  assert(capturedUpstream[0].body.system_instruction.includes("马克思主义基本原理"));

  // 14. Anatomy course context routes to 《人体解剖学（全英）》 system instruction
  capturedUpstream = [];
  const anatomyRes = await callAi({
    course: "anatomy",
    language: "en",
    prompt: "Explain the brachial plexus",
    question: { chapter: 8, num: 1, stem: "Regarding axillary nerve, which is true" },
  }, { key: envAdminKey, env: adminEnv, ip: "198.51.100.74" });
  assert.equal(anatomyRes.status, 200);
  assert.equal(anatomyRes.headers.get("Cache-Control"), "no-store, no-transform");
  assert.equal(
    anatomyRes.headers.get("Access-Control-Expose-Headers"),
    "Retry-After, X-RateLimit-Limit-Minute, X-RateLimit-Remaining-Minute, X-RateLimit-Limit-Day, X-RateLimit-Remaining-Day"
  );
  await anatomyRes.text();
  assert(capturedUpstream[0].body.system_instruction.includes("人体解剖学（全英）"));

  // 15. Cross-user interaction ownership binding (IDOR / CWE-639 protection)
  sql.exec("DELETE FROM rate_limits");
  const userAKey = "managed-user-a-key";
  const userAHex = sha256(userAKey);
  const userBKey = "managed-user-b-key";
  const userBHex = sha256(userBKey);
  const nowSeed = Date.now();
  sql.prepare(
    `INSERT INTO passphrase_accounts(key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled, created_at, updated_at)
     VALUES(?, 'User A', 'ma****ey', 'active', 0, 1, 1, ?, ?)`
  ).run(userAHex, nowSeed, nowSeed);
  sql.prepare(
    `INSERT INTO passphrase_accounts(key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled, created_at, updated_at)
     VALUES(?, 'User B', 'mb****ey', 'active', 0, 1, 1, ?, ?)`
  ).run(userBHex, nowSeed, nowSeed);

  capturedUpstream = [];
  mockUpstreamResponder = async () => new Response(makeGeminiSseStream(["User A turn 1"], "inter_user_a_001"), {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
  const resA1 = await callAi({
    prompt: "User A initial question",
    question: { stem: "Glycolysis rate-limiting enzyme" },
  }, { key: userAKey, env: strictEnv, ip: "198.51.100.80" });
  assert.equal(resA1.status, 200);
  const evA1 = parseSse(await resA1.text());
  const userAInteractionId = evA1.find(e => e.event === "done")?.data?.interactionId;
  assert.equal(userAInteractionId, "inter_user_a_001");

  // User A can continue their own interaction
  capturedUpstream = [];
  mockUpstreamResponder = async () => new Response(makeGeminiSseStream(["User A turn 2"], "inter_user_a_002"), {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
  const resA2 = await callAi({
    prompt: "User A follow-up",
    previousInteractionId: userAInteractionId,
  }, { key: userAKey, env: strictEnv, ip: "198.51.100.80" });
  assert.equal(resA2.status, 200);
  await resA2.text();
  assert.equal(capturedUpstream.length, 1);
  assert.equal(capturedUpstream[0].body.previous_interaction_id, userAInteractionId);

  // User B attempting to continue User A's interaction receives 403 and triggers no upstream call
  capturedUpstream = [];
  const resB = await callAi({
    prompt: "test-marker-user-b-followup",
    previousInteractionId: userAInteractionId,
  }, { key: userBKey, env: strictEnv, ip: "198.51.100.81" });
  assert.equal(resB.status, 403);
  assert.equal((await resB.json()).code, "invalid_interaction");
  assert.equal(capturedUpstream.length, 0);

  // Unknown or malformed previousInteractionId is rejected with 403 and no upstream call
  const resUnknown = await callAi({
    prompt: "follow up unknown",
    previousInteractionId: "inter_nonexistent_999",
  }, { key: userAKey, env: strictEnv, ip: "198.51.100.80" });
  assert.equal(resUnknown.status, 403);
  assert.equal((await resUnknown.json()).code, "invalid_interaction");
  assert.equal(capturedUpstream.length, 0);

  const resMalformed = await callAi({
    prompt: "follow up malformed",
    previousInteractionId: "bad id with spaces!",
  }, { key: userAKey, env: strictEnv, ip: "198.51.100.80" });
  assert.equal(resMalformed.status, 403);
  assert.equal((await resMalformed.json()).code, "invalid_interaction");
  assert.equal(capturedUpstream.length, 0);

  // Env-configured admin (no passphrase_accounts row) can create and continue their own interaction,
  // while User B cannot continue the admin's interaction
  capturedUpstream = [];
  mockUpstreamResponder = async () => new Response(makeGeminiSseStream(["Admin turn 1"], "inter_admin_001"), {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
  const resAdmin1 = await callAi({
    prompt: "Admin initial",
    question: { stem: "TCA cycle" },
  }, { key: envAdminKey, env: adminEnv, ip: "198.51.100.82" });
  assert.equal(resAdmin1.status, 200);
  await resAdmin1.text();

  capturedUpstream = [];
  mockUpstreamResponder = async () => new Response(makeGeminiSseStream(["Admin turn 2"], "inter_admin_002"), {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
  const resAdmin2 = await callAi({
    prompt: "Admin follow-up",
    previousInteractionId: "inter_admin_001",
  }, { key: envAdminKey, env: adminEnv, ip: "198.51.100.82" });
  assert.equal(resAdmin2.status, 200);
  await resAdmin2.text();
  assert.equal(capturedUpstream.length, 1);
  assert.equal(capturedUpstream[0].body.previous_interaction_id, "inter_admin_001");

  capturedUpstream = [];
  const resUserBStealAdmin = await callAi({
    prompt: "steal admin",
    previousInteractionId: "inter_admin_001",
  }, { key: userBKey, env: adminEnv, ip: "198.51.100.81" });
  assert.equal(resUserBStealAdmin.status, 403);
  assert.equal((await resUserBStealAdmin.json()).code, "invalid_interaction");
  assert.equal(capturedUpstream.length, 0);

  // Missing ai_interactions table fails closed on previousInteractionId without calling upstream
  const { sql: noTableSql, db: noTableDb } = createMockD1();
  try {
    noTableSql.exec("DROP TABLE ai_interactions");
    noTableSql.prepare(
      `INSERT INTO passphrase_accounts(key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled, created_at, updated_at)
       VALUES(?, 'User A', 'ma****ey', 'active', 0, 1, 1, ?, ?)`
    ).run(userAHex, nowSeed, nowSeed);
    capturedUpstream = [];
    const resNoTable = await callAi({
      prompt: "follow up before migration",
      previousInteractionId: "inter_user_a_001",
      question: { stem: "s" },
    }, { key: userAKey, env: { ...strictEnv, SYNC_DB: noTableDb }, ip: "198.51.100.83" });
    assert.equal(resNoTable.status, 403);
    assert.equal((await resNoTable.json()).code, "invalid_interaction");
    assert.equal(capturedUpstream.length, 0);
  } finally {
    noTableSql.close();
  }

  // 16. Missing rate_limits table fails open and logs rate_limit_table_missing
  sql.exec("DROP TABLE rate_limits");
  const loggedErrors = [];
  const origConsoleError = console.error;
  console.error = (...args) => { loggedErrors.push(args.join(" ")); };
  try {
    const missingTableRes = await callAi({
      prompt: "test missing rate_limits table",
      question: { chapter: 1, num: 1, stem: "test" },
    }, { key: envAdminKey, env: adminEnv, ip: "198.51.100.75" });
    assert.equal(missingTableRes.status, 200);
    await missingTableRes.text();
  } finally {
    console.error = origConsoleError;
  }
  const missingTableEvents = loggedErrors
    .map(line => { try { return JSON.parse(line); } catch { return null; } })
    .filter(ev => ev && ev.event === "rate_limit_table_missing");
  assert(missingTableEvents.some(ev => ev.op === "consume"), "expected consume rate_limit_table_missing log");
  assert(missingTableEvents.some(ev => ev.op === "peek"), "expected peek rate_limit_table_missing log");

  console.log("OK: AI auth, CORS allowlist, security headers, secret scrubbing, asset image base64, traversal block, spoiler-free, gemini-helium SSE streaming, token budget, incomplete/failed handling, multi-turn chaining, interaction ownership binding, 429 handling, RPM/daily/auth-fail rate limits, unmanaged-key default deny, immunology, mayuan & anatomy prompts, missing rate_limits table fail-open logging");
} finally {
  globalThis.fetch = origFetch;
  sql.close();
}
