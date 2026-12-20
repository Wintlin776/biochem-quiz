import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { onRequestOptions, onRequestPost } from "../functions/api/ai.js";

// In-memory D1 + KV setup matching production schema
const sql = new DatabaseSync(":memory:");
sql.exec(readFileSync(new URL("./d1-schema.sql", import.meta.url), "utf8"));
const db = {
  prepare(text) {
    const stmt = sql.prepare(text);
    return {
      bind(...args) {
        return {
          first: async () => stmt.get(...args),
          all: async () => ({ results: stmt.all(...args) }),
          run: () => ({ meta: stmt.run(...args) }),
        };
      },
    };
  },
};

const validKey = "valid-ai-key-123";
const validHex = createHash("sha256").update(validKey).digest("hex");
sql.prepare("INSERT INTO sync_users(owner, rev, epoch, meta, token) VALUES(?, 1, 0, '{}', 't')")
  .run(`sync:v1:${validHex}`);

const kvOnlyKey = "kv-only-ai-key";
const kvOnlyHex = createHash("sha256").update(kvOnlyKey).digest("hex");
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
};

const origFetch = globalThis.fetch;
let capturedUpstream = [];
let mockUpstreamResponder = null;
globalThis.fetch = async (url, init) => {
  const body = init?.body ? JSON.parse(init.body) : null;
  capturedUpstream.push({ url: String(url), headers: init?.headers || {}, body });
  return mockUpstreamResponder(url, init, body);
};

async function callAi(body, { key, env = baseEnv } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (key !== undefined && key !== null) headers["X-Sync-Key"] = key;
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
  // 1. OPTIONS preflight
  const opt = await onRequestOptions();
  assert.equal(opt.status, 204);

  // 2. Auth & config guards
  assert.equal((await callAi({ prompt: "hi", question: { stem: "s" } })).status, 401);
  assert.equal((await callAi({ prompt: "hi", question: { stem: "s" } }, { key: "wrong-key-999" })).status, 403);
  assert.equal((await callAi({ prompt: "hi", question: { stem: "s" } }, { key: validKey, env: { ...baseEnv, GEMINI_API_KEY: "" } })).status, 503);
  assert.equal((await callAi({ prompt: "hi", model: "gemini-1.5-pro", question: { stem: "s" } }, { key: validKey })).status, 400);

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
  assert.equal(upBody1.stream, true);
  assert.equal(upBody1.store, true);
  assert(upBody1.system_instruction.includes("绝不能直接说出正确选项字母"));
  assert(Array.isArray(upBody1.input));
  assert.equal(upBody1.input[0].type, "text");
  assert(!upBody1.input[0].text.includes("绝不能泄露的解析"));
  assert.equal(upBody1.input[1].type, "image");
  assert.equal(upBody1.input[1].mime_type, "image/png");
  assert.equal(upBody1.input[1].data.length, Buffer.from(realFig).toString("base64").length);

  // 4. Multi-turn follow-up with previous_interaction_id + non-spoiler-free context + KV-only auth
  capturedUpstream = [];
  mockUpstreamResponder = async () => new Response(makeGeminiSseStream(["详细解析"]), {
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
  }, { key: kvOnlyKey });
  assert.equal(r2.status, 200);
  await r2.text();
  const upBody2 = capturedUpstream[0].body;
  assert.equal(upBody2.previous_interaction_id, "inter_001");
  assert(upBody2.system_instruction.includes("组织学与胚胎学"));
  assert(upBody2.input.includes("按细胞层数和表层细胞形态分类"));

  // 5. Upstream 429 friendly Chinese error
  mockUpstreamResponder = async () => new Response(JSON.stringify({ error: { message: "Quota exceeded" } }), { status: 429 });
  const r3 = await callAi({
    prompt: "再问一次",
    question: { stem: "s" },
  }, { key: validKey });
  assert.equal(r3.status, 429);
  const e3 = await r3.json();
  assert(e3.error.includes("额度不足") || e3.error.includes("频繁"));

  console.log("OK: AI auth, secret guard, asset image base64, traversal block, spoiler-free, gemini-helium SSE streaming, multi-turn chaining, 429 handling");
} finally {
  globalThis.fetch = origFetch;
  sql.close();
}
