import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createMockD1, createMockDb, sha256 } from "./_lib/mock-d1.mjs";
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

const pendingWaitUntil = [];
async function callAi(body, { key, env = baseEnv, ip = "198.51.100.1", origin, waitUntil } = {}) {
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
  const ctx = { request: req, env };
  if (waitUntil !== undefined) {
    if (typeof waitUntil === "function") {
      ctx.waitUntil = p => {
        pendingWaitUntil.push(p);
        return waitUntil(p);
      };
    }
  } else {
    ctx.waitUntil = p => {
      pendingWaitUntil.push(p);
      return p;
    };
  }
  return onRequestPost(ctx);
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

  // 16. Pre-flight & post-auth D1 queries batch into 2 round trips (Turn 1 & Turn 2) + fallback + gated quotas
  sql.exec("DELETE FROM rate_limits");
  const managedKey = "managed-batch-ai-key";
  const managedHex = sha256(managedKey);
  const nowTs = Date.now();
  sql.prepare(
    `INSERT INTO passphrase_accounts(key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled, ai_daily_limit, created_at, updated_at)
     VALUES(?, 'Batch Tester', 'ma****ey', 'active', 0, 1, 1, 50, ?, ?)`
  ).run(managedHex, nowTs, nowTs);

  const d1Calls = [];
  const instrumentedDb = createMockDb(sql, (op, detail) => {
    d1Calls.push({ op, detail });
  });
  capturedUpstream = [];
  mockUpstreamResponder = async () => new Response(makeGeminiSseStream(["batch-turn-1"], "inter_batch_001"), {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
  const batchWaitTasks = [];
  const batchRes = await callAi({
    prompt: "测试预检与鉴权后批量查询（Turn 1）",
    question: { stem: "s" },
  }, {
    key: managedKey,
    env: { ...strictEnv, SYNC_DB: instrumentedDb, AI_RPM_LIMIT: "2", AI_DAILY_LIMIT: "50" },
    ip: "198.51.100.80",
    waitUntil: p => { batchWaitTasks.push(p); },
  });
  assert.equal(batchRes.status, 200);
  const preStreamCallsTurn1 = d1Calls.slice();
  const batchCallsTurn1 = preStreamCallsTurn1.filter(c => c.op === "batch");
  assert.equal(batchCallsTurn1.length, 2, "Turn 1 should run exactly 2 pre-fetch D1 batches");
  assert.deepEqual(batchCallsTurn1.map(c => c.detail), [3, 2], "Turn 1 batches should be preflight(3) + post-auth(2)");
  assert.equal(preStreamCallsTurn1.filter(c => c.op === "first").length, 0, "Turn 1 should not run sequential .first() queries");
  await batchRes.text();
  await Promise.allSettled(batchWaitTasks);

  // Turn 2 follow-up should also execute only 2 pre-fetch D1 batches (preflight 3 + ownership/rpm/day 3)
  d1Calls.length = 0;
  batchWaitTasks.length = 0;
  mockUpstreamResponder = async () => new Response(makeGeminiSseStream(["batch-turn-2"], "inter_batch_002"), {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
  const batchResTurn2 = await callAi({
    prompt: "测试续接批量查询（Turn 2）",
    previousInteractionId: "inter_batch_001",
  }, {
    key: managedKey,
    env: { ...strictEnv, SYNC_DB: instrumentedDb, AI_RPM_LIMIT: "2", AI_DAILY_LIMIT: "50" },
    ip: "198.51.100.80",
    waitUntil: p => { batchWaitTasks.push(p); },
  });
  assert.equal(batchResTurn2.status, 200);
  const preStreamCallsTurn2 = d1Calls.slice();
  const batchCallsTurn2 = preStreamCallsTurn2.filter(c => c.op === "batch");
  assert.equal(batchCallsTurn2.length, 2, "Turn 2 should run exactly 2 pre-fetch D1 batches");
  assert.deepEqual(batchCallsTurn2.map(c => c.detail), [3, 3], "Turn 2 batches should be preflight(3) + post-auth(3)");
  assert.equal(preStreamCallsTurn2.filter(c => c.op === "first").length, 0, "Turn 2 should not run sequential .first() queries");
  await batchResTurn2.text();
  await Promise.allSettled(batchWaitTasks);

  // Verify invalid ownership does not consume rpm or daily quota even when user already has an active rpm row
  const rpmBucketManaged = `ai:rpm:${managedHex}`;
  const dayBucket = `ai:day:${managedHex}:${new Date().toISOString().slice(0, 10)}`;
  const rpmBeforeInvalidOwner = sql.prepare("SELECT count FROM rate_limits WHERE bucket = ?").get(rpmBucketManaged)?.count || 0;
  const dayBeforeInvalidOwner = sql.prepare("SELECT count FROM rate_limits WHERE bucket = ?").get(dayBucket)?.count || 0;
  const invalidOwnerRes = await callAi({
    prompt: "invalid-owner-followup",
    previousInteractionId: "inter_nonexistent_batch_check",
  }, {
    key: managedKey,
    env: { ...strictEnv, SYNC_DB: instrumentedDb, AI_RPM_LIMIT: "10", AI_DAILY_LIMIT: "50" },
    ip: "198.51.100.80",
  });
  assert.equal(invalidOwnerRes.status, 403);
  assert.equal((await invalidOwnerRes.json()).code, "invalid_interaction");
  assert.equal(
    sql.prepare("SELECT count FROM rate_limits WHERE bucket = ?").get(rpmBucketManaged)?.count || 0,
    rpmBeforeInvalidOwner,
    "invalid ownership must not increment rpm quota"
  );
  assert.equal(
    sql.prepare("SELECT count FROM rate_limits WHERE bucket = ?").get(dayBucket)?.count || 0,
    dayBeforeInvalidOwner,
    "invalid ownership must not increment daily quota"
  );

  // Verify userRpm burst block does not consume daily quota
  const dayBeforeBurst = sql.prepare("SELECT count FROM rate_limits WHERE bucket = ?").get(dayBucket)?.count || 0;
  const burstBlocked = await callAi({
    prompt: "burst-blocked",
    question: { stem: "s" },
  }, {
    key: managedKey,
    env: { ...strictEnv, SYNC_DB: instrumentedDb, AI_RPM_LIMIT: "2", AI_DAILY_LIMIT: "50" },
    ip: "198.51.100.80",
  });
  assert.equal(burstBlocked.status, 429);
  const dayAfterBurst = sql.prepare("SELECT count FROM rate_limits WHERE bucket = ?").get(dayBucket)?.count || 0;
  assert.equal(dayAfterBurst, dayBeforeBurst, "burst-limited request must not consume daily quota");

  // Fallback when db.batch is missing
  sql.exec("DELETE FROM rate_limits");
  const { batch: _noBatch, ...noBatchDb } = createMockDb(sql);
  const noBatchRes = await callAi({
    prompt: "no-batch fallback",
    question: { stem: "s" },
  }, {
    key: managedKey,
    env: { ...strictEnv, SYNC_DB: noBatchDb },
    ip: "198.51.100.81",
  });
  assert.equal(noBatchRes.status, 200);
  await noBatchRes.text();

  // Fallback when db.batch throws no such table (e.g. missing rate_limits table)
  const { sql: missingTableSql, db: missingTableDb } = createMockD1();
  try {
    missingTableSql.exec("DROP TABLE rate_limits");
    missingTableSql.prepare(
      `INSERT INTO passphrase_accounts(key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled, ai_daily_limit, created_at, updated_at)
       VALUES(?, 'Fallback Tester', 'ma****ey', 'active', 0, 1, 1, 50, ?, ?)`
    ).run(managedHex, nowTs, nowTs);
    const missingTableTasks = [];
    const missingTableRes = await callAi({
      prompt: "missing rate_limits fallback",
      question: { stem: "s" },
    }, {
      key: managedKey,
      env: { ...strictEnv, SYNC_DB: missingTableDb },
      ip: "198.51.100.82",
      waitUntil: p => { missingTableTasks.push(p); },
    });
    assert.equal(missingTableRes.status, 200);
    await missingTableRes.text();
    await Promise.allSettled(missingTableTasks);
  } finally {
    missingTableSql.close();
  }

  // 17. Concurrent ordered asset fetches under 4-image cap and 3 MB limit
  sql.exec("DELETE FROM rate_limits");
  capturedUpstream = [];
  const assetLog = [];
  let inFlightAssets = 0;
  let maxInFlightAssets = 0;
  const imgA = Buffer.from("PNG-IMAGE-A");
  const imgB = Buffer.from("PNG-IMAGE-B");
  const oversizedImg = Buffer.alloc(3 * 1024 * 1024 + 1, 65);
  const concurrentAssets = {
    async fetch(url) {
      const pathname = new URL(url).pathname;
      assetLog.push(pathname);
      inFlightAssets += 1;
      maxInFlightAssets = Math.max(maxInFlightAssets, inFlightAssets);
      try {
        // Resolve earlier image slower than later images to test input-order preservation
        const delayMs = pathname === "/assets/img1.png" ? 40 : pathname === "/assets/img4.png" ? 5 : 15;
        await new Promise(resolve => setTimeout(resolve, delayMs));
        if (pathname === "/assets/img1.png") {
          return new Response(imgA, { status: 200, headers: { "Content-Type": "image/png" } });
        }
        if (pathname === "/assets/missing.png") {
          return new Response("Not found", { status: 404 });
        }
        if (pathname === "/assets/huge.png") {
          return new Response(oversizedImg, { status: 200, headers: { "Content-Type": "image/png" } });
        }
        if (pathname === "/assets/img4.png") {
          return new Response(imgB, { status: 200, headers: { "Content-Type": "image/webp" } });
        }
        return new Response(Buffer.from("EXTRA"), { status: 200, headers: { "Content-Type": "image/png" } });
      } finally {
        inFlightAssets -= 1;
      }
    },
  };
  const rConcurrentAssets = await callAi({
    prompt: "对比这些图片",
    question: {
      stem: "多图并行加载测试",
      assetImages: [
        "../escape.png",
        "assets/img1.png",
        "/assets/img1.png", // duplicate after normalization
        "assets/missing.png", // 404 -> skipped
        "assets/huge.png", // > 3 MB -> skipped
        "assets/img4.png",
        "assets/img5_capped.png", // 5th valid path -> capped before fetch
      ],
    },
  }, {
    key: managedKey,
    env: { ...strictEnv, ASSETS: concurrentAssets },
    ip: "198.51.100.83",
  });
  assert.equal(rConcurrentAssets.status, 200);
  await rConcurrentAssets.text();
  assert.deepEqual(assetLog, [
    "/assets/img1.png",
    "/assets/missing.png",
    "/assets/huge.png",
    "/assets/img4.png",
  ], "should validate, deduplicate, and cap to 4 paths before fetching");
  assert(maxInFlightAssets >= 2, `expected concurrent asset fetches, got maxInFlight=${maxInFlightAssets}`);
  const upConcurrentInput = capturedUpstream[0].body.input;
  assert.equal(upConcurrentInput.length, 3, "text + 2 valid images (404 and >3MB skipped)");
  assert.equal(upConcurrentInput[1].data, imgA.toString("base64"), "first image must preserve input order despite slower fetch");
  assert.equal(upConcurrentInput[1].mime_type, "image/png");
  assert.equal(upConcurrentInput[2].data, imgB.toString("base64"), "second surviving image must preserve input order");
  assert.equal(upConcurrentInput[2].mime_type, "image/webp");

  // 18. Non-blocking SSE stream close during delayed activity logging (with and without waitUntil)
  sql.exec("DELETE FROM rate_limits");
  let releaseActivityWrite;
  const activityGate = new Promise(resolve => { releaseActivityWrite = resolve; });
  let activityWriteCompleted = false;
  const baseDelayedDb = createMockDb(sql);
  const delayedActivityDb = {
    prepare(text) {
      const bound = baseDelayedDb.prepare(text);
      return {
        bind(...args) {
          const stmt = bound.bind(...args);
          return {
            ...stmt,
            _sqlText: text,
          };
        },
      };
    },
    async batch(queries) {
      const isActivityBatch = queries.some(q => String(q._sqlText || "").includes("activity_logs"));
      if (isActivityBatch) {
        await activityGate;
        const res = await baseDelayedDb.batch(queries);
        activityWriteCompleted = true;
        return res;
      }
      return baseDelayedDb.batch(queries);
    },
  };
  const deferredTasks = [];
  const rDeferred = await callAi({
    prompt: "流式关闭不等待日志写入",
    question: { stem: "s" },
  }, {
    key: managedKey,
    env: { ...strictEnv, SYNC_DB: delayedActivityDb },
    ip: "198.51.100.84",
    waitUntil: p => { deferredTasks.push(p); },
  });
  assert.equal(rDeferred.status, 200);
  const deferredSseText = await rDeferred.text();
  const deferredEvents = parseSse(deferredSseText);
  assert.equal(deferredEvents[deferredEvents.length - 1].event, "done");
  assert.equal(activityWriteCompleted, false, "SSE stream must close before delayed activity write finishes");
  releaseActivityWrite();
  await Promise.all(deferredTasks);
  assert.equal(activityWriteCompleted, true, "activity write should finish via waitUntil after stream close");

  // Verify missing waitUntil still runs cleanly without unhandled rejections
  const rNoWaitUntil = await callAi({
    prompt: "no waitUntil test",
    question: { stem: "s" },
  }, {
    key: managedKey,
    env: strictEnv,
    ip: "198.51.100.85",
    waitUntil: null,
  });
  assert.equal(rNoWaitUntil.status, 200);
  assert.equal(parseSse(await rNoWaitUntil.text()).at(-1).event, "done");

  // 19. Deferred ai_interactions insert does not block meta or first delta, while done waits for it
  sql.exec("DELETE FROM rate_limits");
  let releaseInteractionInsert;
  const interactionInsertGate = new Promise(resolve => { releaseInteractionInsert = resolve; });
  let interactionInsertStarted = false;
  let interactionInsertCompleted = false;
  const baseInteractionDb = createMockDb(sql);
  const delayedInteractionDb = {
    prepare(text) {
      const bound = baseInteractionDb.prepare(text);
      if (/INSERT OR IGNORE INTO ai_interactions/i.test(text)) {
        return {
          bind(...args) {
            const stmt = bound.bind(...args);
            return {
              ...stmt,
              async run() {
                interactionInsertStarted = true;
                await interactionInsertGate;
                const res = await stmt.run();
                interactionInsertCompleted = true;
                return res;
              },
            };
          },
        };
      }
      return bound;
    },
    batch(queries) {
      return baseInteractionDb.batch(queries);
    },
  };
  mockUpstreamResponder = async () => new Response(makeGeminiSseStream(["首字", "后续"], "inter_deferred_write_001"), {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
  const deferredInteractionWaitTasks = [];
  const rDeferredInteraction = await callAi({
    prompt: "测试流式首字不被 ai_interactions 写入阻塞",
    question: { stem: "s" },
  }, {
    key: managedKey,
    env: { ...strictEnv, SYNC_DB: delayedInteractionDb },
    ip: "198.51.100.86",
    waitUntil: p => { deferredInteractionWaitTasks.push(p); },
  });
  assert.equal(rDeferredInteraction.status, 200);
  const sseReader = rDeferredInteraction.body.getReader();
  const sseDecoder = new TextDecoder();
  let sseBuffer = "";
  const seenEventsBeforeGate = [];
  while (true) {
    const { done, value } = await sseReader.read();
    if (done) break;
    sseBuffer += sseDecoder.decode(value, { stream: true });
    const parts = sseBuffer.split(/\r?\n\r?\n/);
    sseBuffer = parts.pop() || "";
    for (const part of parts) {
      if (part.trim()) seenEventsBeforeGate.push(...parseSse(part));
    }
    if (seenEventsBeforeGate.some(e => e.event === "meta") && seenEventsBeforeGate.some(e => e.event === "delta")) {
      break;
    }
  }
  assert.equal(interactionInsertStarted, true, "ai_interactions insert should have started on interaction.created");
  assert.equal(interactionInsertCompleted, false, "meta and first delta must emit before delayed ai_interactions insert finishes");
  assert.equal(seenEventsBeforeGate[0].event, "meta");
  assert.equal(seenEventsBeforeGate[0].data.interactionId, "inter_deferred_write_001");
  assert.equal(seenEventsBeforeGate.some(e => e.event === "delta" && e.data.text === "首字"), true);
  assert.equal(seenEventsBeforeGate.some(e => e.event === "done"), false, "done must not emit before ai_interactions insert resolves");

  releaseInteractionInsert();
  const remainingEvents = [];
  while (true) {
    const { done, value } = await sseReader.read();
    if (done) break;
    sseBuffer += sseDecoder.decode(value, { stream: true });
    const parts = sseBuffer.split(/\r?\n\r?\n/);
    sseBuffer = parts.pop() || "";
    for (const part of parts) {
      if (part.trim()) remainingEvents.push(...parseSse(part));
    }
  }
  sseBuffer += sseDecoder.decode();
  if (sseBuffer.trim()) remainingEvents.push(...parseSse(sseBuffer));
  assert.equal(interactionInsertCompleted, true, "done must wait for ai_interactions insert to finish");
  assert.equal(remainingEvents.at(-1)?.event, "done");
  assert.equal(remainingEvents.at(-1)?.data?.interactionId, "inter_deferred_write_001");
  await Promise.allSettled(deferredInteractionWaitTasks);

  // 20. ai_disabled returns HTTP 403 before delayed recordActivity completes when waitUntil is provided
  sql.exec("DELETE FROM rate_limits");
  const disabledAiKey = "managed-disabled-ai-key";
  const disabledAiHex = sha256(disabledAiKey);
  sql.prepare(
    `INSERT INTO passphrase_accounts(key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled, created_at, updated_at)
     VALUES(?, 'Disabled AI User', 'ma****ey', 'active', 0, 1, 0, ?, ?)`
  ).run(disabledAiHex, nowTs, nowTs);
  let releaseDisabledActivity;
  const disabledActivityGate = new Promise(resolve => { releaseDisabledActivity = resolve; });
  let disabledActivityCompleted = false;
  const baseDisabledDb = createMockDb(sql);
  const delayedDisabledDb = {
    prepare(text) {
      const bound = baseDisabledDb.prepare(text);
      return {
        bind(...args) {
          const stmt = bound.bind(...args);
          return {
            ...stmt,
            _sqlText: text,
          };
        },
      };
    },
    async batch(queries) {
      const isActivityBatch = queries.some(q => String(q._sqlText || "").includes("activity_logs"));
      if (isActivityBatch) {
        await disabledActivityGate;
        const res = await baseDisabledDb.batch(queries);
        disabledActivityCompleted = true;
        return res;
      }
      return baseDisabledDb.batch(queries);
    },
  };
  const disabledWaitTasks = [];
  const disabledRes = await callAi({
    prompt: "should return 403 immediately",
    question: { stem: "s" },
  }, {
    key: disabledAiKey,
    env: { ...strictEnv, SYNC_DB: delayedDisabledDb },
    ip: "198.51.100.87",
    waitUntil: p => { disabledWaitTasks.push(p); },
  });
  assert.equal(disabledRes.status, 403);
  assert.equal((await disabledRes.json()).code, "ai_disabled");
  assert.equal(disabledActivityCompleted, false, "ai_disabled 403 must return before delayed recordActivity completes when waitUntil exists");
  releaseDisabledActivity();
  await Promise.all(disabledWaitTasks);
  assert.equal(disabledActivityCompleted, true, "delayed recordActivity should finish via waitUntil");

  // 21. Missing rate_limits table is auto-created and rate limiting succeeds
  sql.exec("DROP TABLE rate_limits");
  const missingTableRes = await callAi({
    prompt: "test missing rate_limits table",
    question: { chapter: 1, num: 1, stem: "test" },
  }, { key: envAdminKey, env: adminEnv, ip: "198.51.100.75" });
  assert.equal(missingTableRes.status, 200);
  await missingTableRes.text();
  const recreatedTable = sql.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='rate_limits'"
  ).get();
  const recreatedIndex = sql.prepare(
    "SELECT name FROM sqlite_master WHERE type='index' AND name='rate_limits_expires'"
  ).get();
  assert(recreatedTable, "expected rate_limits table to be auto-created");
  assert(recreatedIndex, "expected rate_limits_expires index to be auto-created");

  // 22. Streaming 4 MB body limit without Content-Length cancels stream early and preserves 413/400 messages
  sql.exec("DELETE FROM rate_limits");
  capturedUpstream = [];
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

  const { stream: oversizedAiStream, stats: oversizedAiStats } = makeTrackedStream(
    72,
    '{"prompt":"hi","question":{"stem":"s"},"pad":"',
    '"}'
  );
  const oversizedAiRes = await onRequestPost({
    request: new Request("https://biochem-quiz-alo.pages.dev/api/ai", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Sync-Key": managedKey,
        "CF-Connecting-IP": "198.51.100.86",
      },
      body: oversizedAiStream,
      duplex: "half",
    }),
    env: strictEnv,
    waitUntil: p => { pendingWaitUntil.push(p); },
  });
  assert.equal(oversizedAiRes.status, 413);
  assert.equal((await oversizedAiRes.json()).error, "请求内容超出 4 MB 上限，请减少或压缩图片后重试");
  assert.equal(oversizedAiStats.cancelled, true);
  assert(
    oversizedAiStats.bytesRead <= 4 * 1024 * 1024 + 65536,
    `expected AI stream to stop within one 64 KiB chunk past 4 MiB, got ${oversizedAiStats.bytesRead}`
  );
  assert.equal(capturedUpstream.length, 0);

  // Oversized Content-Length rejects immediately without reading stream bytes
  const { stream: clStream, stats: clStats } = makeTrackedStream(
    72,
    '{"prompt":"hi","question":{"stem":"s"},"pad":"',
    '"}'
  );
  const clRes = await onRequestPost({
    request: new Request("https://biochem-quiz-alo.pages.dev/api/ai", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(4 * 1024 * 1024 + 1),
        "X-Sync-Key": managedKey,
        "CF-Connecting-IP": "198.51.100.86",
      },
      body: clStream,
      duplex: "half",
    }),
    env: strictEnv,
    waitUntil: p => { pendingWaitUntil.push(p); },
  });
  assert.equal(clRes.status, 413);
  assert.equal((await clRes.json()).error, "请求内容超出 4 MB 上限，请减少或压缩图片后重试");
  assert.equal(clStats.bytesRead, 0);

  // Invalid JSON returns localized 400 error
  const badAiJsonRes = await onRequestPost({
    request: new Request("https://biochem-quiz-alo.pages.dev/api/ai", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Sync-Key": managedKey,
        "CF-Connecting-IP": "198.51.100.86",
      },
      body: "{bad-json",
    }),
    env: strictEnv,
    waitUntil: p => { pendingWaitUntil.push(p); },
  });
  assert.equal(badAiJsonRes.status, 400);
  assert.equal((await badAiJsonRes.json()).error, "JSON 请求格式无效");

  // 23. Rejected 403/429 requests must not invoke ASSETS.fetch
  sql.exec("DELETE FROM rate_limits");
  let rejectedAssetFetchCount = 0;
  const spyAssets = {
    async fetch() {
      rejectedAssetFetchCount += 1;
      return new Response(Buffer.from("SHOULD_NOT_FETCH"), {
        status: 200,
        headers: { "Content-Type": "image/png" },
      });
    },
  };

  // 23a. 403 invalid_interaction with includePageImages=true must not fetch assets
  const invalidOwnerAssetRes = await callAi({
    prompt: "unowned interaction with page images",
    previousInteractionId: "inter_unowned_asset_guard_001",
    includePageImages: true,
    question: { stem: "s", assetImages: ["assets/img1.png"] },
  }, {
    key: managedKey,
    env: { ...strictEnv, ASSETS: spyAssets, AI_RPM_LIMIT: "10", AI_DAILY_LIMIT: "50" },
    ip: "198.51.100.88",
  });
  assert.equal(invalidOwnerAssetRes.status, 403);
  assert.equal((await invalidOwnerAssetRes.json()).code, "invalid_interaction");
  assert.equal(rejectedAssetFetchCount, 0, "403 invalid_interaction must not invoke ASSETS.fetch");

  // 23b. 429 user RPM limit must not fetch assets
  sql.exec("DELETE FROM rate_limits");
  const rpmSeedRes = await callAi({
    prompt: "consume rpm slot",
    question: { stem: "s" },
  }, {
    key: envAdminKey,
    env: { ...adminEnv, AI_RPM_LIMIT: "1", AI_DAILY_LIMIT: "10" },
    ip: "198.51.100.89",
  });
  assert.equal(rpmSeedRes.status, 200);
  await rpmSeedRes.text();

  const rpmBlockedAssetRes = await callAi({
    prompt: "rpm blocked with page images",
    question: { stem: "s", assetImages: ["assets/img1.png"] },
  }, {
    key: envAdminKey,
    env: { ...adminEnv, ASSETS: spyAssets, AI_RPM_LIMIT: "1", AI_DAILY_LIMIT: "10" },
    ip: "198.51.100.89",
  });
  assert.equal(rpmBlockedAssetRes.status, 429);
  assert.equal(rpmBlockedAssetRes.headers.get("X-RateLimit-Remaining-Minute"), "0");
  assert.equal(rejectedAssetFetchCount, 0, "429 RPM rate-limited request must not invoke ASSETS.fetch");

  // 23c. 429 user daily limit must not fetch assets
  sql.exec("DELETE FROM rate_limits");
  const daySeedRes = await callAi({
    prompt: "consume daily slot",
    question: { stem: "s" },
  }, {
    key: envAdminKey,
    env: { ...adminEnv, AI_RPM_LIMIT: "10", AI_DAILY_LIMIT: "1" },
    ip: "198.51.100.90",
  });
  assert.equal(daySeedRes.status, 200);
  await daySeedRes.text();

  const dayBlockedAssetRes = await callAi({
    prompt: "daily blocked with page images",
    question: { stem: "s", assetImages: ["assets/img1.png"] },
  }, {
    key: envAdminKey,
    env: { ...adminEnv, ASSETS: spyAssets, AI_RPM_LIMIT: "10", AI_DAILY_LIMIT: "1" },
    ip: "198.51.100.90",
  });
  assert.equal(dayBlockedAssetRes.status, 429);
  assert.equal(dayBlockedAssetRes.headers.get("X-RateLimit-Remaining-Day"), "0");
  assert.equal(rejectedAssetFetchCount, 0, "429 daily rate-limited request must not invoke ASSETS.fetch");

  // 24. Course normalization fallback (missing, unknown, prototype key -> biochem) & derived asset path prefixes
  sql.exec("DELETE FROM rate_limits");
  for (const fallbackCourse of [undefined, "pathology", "toString", "__proto__"]) {
    capturedUpstream = [];
    const fallbackBody = {
      prompt: "测试课程回退",
      question: { chapter: 1, num: 1, stem: "fallback test" },
    };
    if (fallbackCourse !== undefined) {
      fallbackBody.course = fallbackCourse;
    }
    const fallbackRes = await callAi(fallbackBody, {
      key: envAdminKey,
      env: adminEnv,
      ip: "198.51.100.76",
    });
    assert.equal(fallbackRes.status, 200);
    await fallbackRes.text();
    assert(
      capturedUpstream[0].body.system_instruction.includes("《生物化学与分子生物学》（人民卫生出版社教材口径）"),
      `expected biochem fallback system_instruction for course=${String(fallbackCourse)}`
    );
  }

  // Derived SAFE_ASSET_PATH_RE allows root assets/ and non-root <course>/assets/, rejects biochem/assets/ and unknown prefixes
  const courseAssetLog = [];
  const courseAssets = {
    async fetch(url) {
      const pathname = new URL(url).pathname;
      courseAssetLog.push(pathname);
      return new Response(Buffer.from("IMG"), { status: 200, headers: { "Content-Type": "image/png" } });
    },
  };
  const assetCheck1 = await callAi({
    course: "histology",
    prompt: "检查多学科配图白名单 1",
    question: {
      stem: "asset prefix check 1",
      assetImages: [
        "biochem/assets/rejected.png",
        "unknown/assets/rejected.png",
        "toString/assets/rejected.png",
        "assets/root_ok.png",
        "histology/assets/h1.png",
        "immunology/assets/i1.jpg",
        "mayuan/assets/m1.webp",
      ],
    },
  }, {
    key: envAdminKey,
    env: { ...adminEnv, ASSETS: courseAssets },
    ip: "198.51.100.77",
  });
  assert.equal(assetCheck1.status, 200);
  await assetCheck1.text();
  assert.deepEqual(courseAssetLog, [
    "/assets/root_ok.png",
    "/histology/assets/h1.png",
    "/immunology/assets/i1.jpg",
    "/mayuan/assets/m1.webp",
  ]);

  courseAssetLog.length = 0;
  const assetCheck2 = await callAi({
    course: "anatomy",
    prompt: "检查多学科配图白名单 2",
    question: {
      stem: "asset prefix check 2",
      assetImages: [
        "biochem/assets/still_rejected.png",
        "anatomy/assets/a1.gif",
      ],
    },
  }, {
    key: envAdminKey,
    env: { ...adminEnv, ASSETS: courseAssets },
    ip: "198.51.100.77",
  });
  assert.equal(assetCheck2.status, 200);
  await assetCheck2.text();
  assert.deepEqual(courseAssetLog, ["/anatomy/assets/a1.gif"]);

  // 25. SSE meta event emits once on fallback step.delta (without interaction.created) and once when both arrive
  sql.exec("DELETE FROM rate_limits");
  mockUpstreamResponder = async () => {
    const enc = new TextEncoder();
    const events = [
      `event: step.delta\ndata: ${JSON.stringify({ index: 0, delta: { type: "text", text: "第一段" }, event_type: "step.delta" })}\n\n`,
      `event: step.delta\ndata: ${JSON.stringify({ index: 0, delta: { type: "text", text: "第二段" }, event_type: "step.delta" })}\n\n`,
      `event: interaction.completed\ndata: ${JSON.stringify({ interaction: { id: "inter_no_created_001", status: "completed" }, event_type: "interaction.completed" })}\n\n`,
    ];
    return new Response(new ReadableStream({
      start(ctrl) { for (const e of events) ctrl.enqueue(enc.encode(e)); ctrl.close(); },
    }), { status: 200, headers: { "Content-Type": "text/event-stream" } });
  };
  const rFallbackMeta = await callAi({
    prompt: "测试无 interaction.created 时的 meta 回退发射",
    question: { stem: "s" },
  }, { key: envAdminKey, env: adminEnv, ip: "198.51.100.78" });
  assert.equal(rFallbackMeta.status, 200);
  const fallbackMetaEvents = parseSse(await rFallbackMeta.text());
  const fallbackMetaOnly = fallbackMetaEvents.filter(e => e.event === "meta");
  assert.equal(fallbackMetaOnly.length, 1, "should emit exactly one meta event when interaction.created is absent");
  assert.equal(fallbackMetaEvents[0].event, "meta", "fallback meta must precede first delta");
  assert.deepEqual(fallbackMetaOnly[0].data, {
    interactionId: "",
    model: "gemini-helium",
    attachedImages: 0,
    assetImages: 0,
    userImages: 0,
  });
  assert.equal(fallbackMetaEvents.filter(e => e.event === "delta").map(e => e.data.text).join(""), "第一段第二段");
  assert.equal(fallbackMetaEvents.at(-1)?.event, "done");
  assert.equal(fallbackMetaEvents.at(-1)?.data?.interactionId, "inter_no_created_001");

  mockUpstreamResponder = async () => new Response(makeGeminiSseStream(["甲", "乙"], "inter_single_meta_001"), {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
  const rSingleMeta = await callAi({
    prompt: "测试 interaction.created 与 step.delta 同时到达时仅发射一次 meta",
    question: { stem: "s" },
  }, { key: envAdminKey, env: adminEnv, ip: "198.51.100.78" });
  assert.equal(rSingleMeta.status, 200);
  const singleMetaEvents = parseSse(await rSingleMeta.text());
  const singleMetaOnly = singleMetaEvents.filter(e => e.event === "meta");
  assert.equal(singleMetaOnly.length, 1, "should emit exactly one meta event when both interaction.created and step.delta arrive");
  assert.equal(singleMetaEvents[0].event, "meta");
  assert.equal(singleMetaOnly[0].data.interactionId, "inter_single_meta_001");
  assert.equal(singleMetaEvents.filter(e => e.event === "delta").map(e => e.data.text).join(""), "甲乙");
  assert.equal(singleMetaEvents.at(-1)?.event, "done");
  assert.equal(singleMetaEvents.at(-1)?.data?.interactionId, "inter_single_meta_001");

  console.log("OK: AI auth, CORS allowlist, security headers, secret scrubbing, asset image base64, traversal block, spoiler-free, gemini-helium SSE streaming, token budget, incomplete/failed handling, multi-turn chaining, interaction ownership binding, 429 handling, RPM/daily/auth-fail rate limits, unmanaged-key default deny, immunology, mayuan & anatomy prompts, pre-flight D1 batching, parallel ordered assets, non-blocking activity logging, missing rate_limits table auto-creation, 4 MB streaming body limit, post-auth asset gating, course fallback, derived asset prefixes & single SSE meta emission");
} finally {
  await Promise.allSettled(pendingWaitUntil);
  globalThis.fetch = origFetch;
  sql.close();
}
