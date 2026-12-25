// Cloudflare Pages Function: /api/explanations
// Shared per-question AI explanation cache backed by Cloudflare D1 (question_explanations).
// - GET: read-only cache lookup (zero ai:rpm / ai:day quota deduction, async hit_count increment).
// - POST: cache-first lookup; on true miss (or admin force: true), generates via Gemini Interactions API,
//         deduplicates concurrent writes via INSERT OR IGNORE, and bills per-user quota only on misses.

import {
  buildSecurityHeaders,
  consumeRateLimit,
  getClientIpHash,
  getPassphraseAccount,
  getUtcDateKey,
  hasLegacySyncProfile,
  isAdminAccount,
  isAllowedOrigin,
  isMissingTableError,
  isTruthyFlag,
  jsonWithSecurity,
  parsePositiveInt,
  peekRateLimit,
  readJsonBody,
  recordActivity,
  sha256Hex,
} from "../_lib/accounts.js";

const PROMPT_VERSION = 1;
const MAX_BODY_BYTES = 128 * 1024; // 128 KB JSON payload
const MAX_ASSET_IMAGES = 4;
const MAX_ASSET_BYTES = 3 * 1024 * 1024;

const ALLOWED_COURSES = new Set(["biochem", "histology", "immunology", "mayuan", "anatomy"]);
const ALLOWED_LANGS = new Set(["zh", "en", "both"]);
const ALLOWED_MODELS = new Set([
  "gemini-helium",
  "gemini-4-hydrogen",
  "gemini-3.5-flash-lite",
  "gemini-4-neon",
]);
const DEFAULT_MODEL = "gemini-helium";
const ALLOWED_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);
const SAFE_QID_RE = /^[a-zA-Z0-9._:-]{1,128}$/;
const SAFE_ASSET_PATH_RE = /^(?:(?:histology|immunology|mayuan|anatomy)\/)?assets\/[a-zA-Z0-9._-]+\.(?:png|jpe?g|webp|gif)$/i;

const DEFAULT_IP_RPM_LIMIT = 30;
const DEFAULT_AUTH_FAIL_LIMIT = 15;
const DEFAULT_USER_RPM_LIMIT = 10;
const DEFAULT_USER_DAILY_LIMIT = 120;
const MINUTE_WINDOW_MS = 60_000;
const AUTH_FAIL_WINDOW_MS = 600_000;
const METHODS = "GET, POST, OPTIONS";
const EXPOSE_HEADERS = "Retry-After, X-RateLimit-Limit-Minute, X-RateLimit-Remaining-Minute, X-RateLimit-Limit-Day, X-RateLimit-Remaining-Day";

const CREATE_EXPLANATIONS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS question_explanations (
    course TEXT NOT NULL,
    qid TEXT NOT NULL,
    lang TEXT NOT NULL DEFAULT 'zh',
    explanation_md TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT '',
    prompt_version INTEGER NOT NULL DEFAULT 1,
    created_by_hash TEXT NOT NULL DEFAULT '',
    hit_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (course, qid, lang)
  ) WITHOUT ROWID
`;
const CREATE_EXPLANATIONS_INDEX_SQL =
  "CREATE INDEX IF NOT EXISTS question_explanations_updated ON question_explanations(course, updated_at DESC)";

function jsonResponse(payload, status = 200, request = null, extraHeaders = {}) {
  return jsonWithSecurity(payload, status, request, METHODS, {
    "Access-Control-Expose-Headers": EXPOSE_HEADERS,
    ...extraHeaders,
  });
}

function scrubSecret(text, apiKey = "") {
  let out = text === null || text === undefined ? "" : String(text);
  if (apiKey && typeof apiKey === "string" && apiKey.length >= 6) {
    out = out.split(apiKey).join("[REDACTED]");
  }
  out = out.replace(/AIza[0-9A-Za-z_-]{20,}/g, "[REDACTED]");
  out = out.replace(/([?&]key=)[^&\s"'<>]+/gi, "$1[REDACTED]");
  out = out.replace(/(x-goog-api-key\s*[:=]\s*)[^\s,"';<>]+/gi, "$1[REDACTED]");
  return out;
}

function logError(event, err, extra, apiKey = "") {
  const rawMsg = err && err.message ? String(err.message) : String(err);
  console.error(JSON.stringify({
    level: "error",
    event,
    message: scrubSecret(rawMsg, apiKey),
    ...(extra || {}),
    ts: new Date().toISOString(),
  }));
}

function getNextUtcMidnightMs(nowMs = Date.now()) {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0);
}

function normalizeCourse(raw) {
  const v = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return ALLOWED_COURSES.has(v) ? v : "";
}

function normalizeQid(raw) {
  const v = typeof raw === "string" ? raw.trim() : "";
  return SAFE_QID_RE.test(v) ? v : "";
}

function normalizeLang(raw) {
  const v = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return ALLOWED_LANGS.has(v) ? v : "zh";
}

function scheduleBackground(context, promise) {
  const safe = Promise.resolve(promise).catch(() => {});
  if (context && typeof context.waitUntil === "function") {
    context.waitUntil(safe);
  }
}

async function ensureExplanationsTable(db) {
  const s1 = db.prepare(CREATE_EXPLANATIONS_TABLE_SQL);
  await (typeof s1.run === "function" ? s1.run() : s1.bind().run());
  const s2 = db.prepare(CREATE_EXPLANATIONS_INDEX_SQL);
  await (typeof s2.run === "function" ? s2.run() : s2.bind().run());
}

async function runWithTableInit(db, fn) {
  try {
    return await fn();
  } catch (err) {
    if (isMissingTableError(err)) {
      await ensureExplanationsTable(db);
      return await fn();
    }
    throw err;
  }
}

async function getCachedExplanation(db, course, qid, lang) {
  return runWithTableInit(db, () =>
    db.prepare(
      `SELECT course, qid, lang, explanation_md, model, prompt_version, hit_count, created_at, updated_at
       FROM question_explanations
       WHERE course = ? AND qid = ? AND lang = ?
       LIMIT 1`
    ).bind(course, qid, lang).first()
  );
}

function incrementHitCount(db, context, course, qid, lang) {
  if (!db) return;
  scheduleBackground(
    context,
    runWithTableInit(db, () =>
      db.prepare(
        `UPDATE question_explanations
         SET hit_count = hit_count + 1
         WHERE course = ? AND qid = ? AND lang = ?`
      ).bind(course, qid, lang).run()
    )
  );
}

async function checkOptionalAdmin(request, env) {
  const raw = request.headers.get("X-Sync-Key");
  if (!raw || typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (trimmed.length < 6 || trimmed.length > 128) return false;
  try {
    const hex = await sha256Hex(trimmed);
    const account = env?.SYNC_DB ? await getPassphraseAccount(env.SYNC_DB, hex) : null;
    if (account && account.status !== "active") return false;
    return isAdminAccount(env, account, hex);
  } catch {
    return false;
  }
}

async function authorizePostRequest(request, env) {
  const raw = request.headers.get("X-Sync-Key");
  if (!raw || !raw.trim()) {
    return { status: 401, error: "请先在首页设置云同步口令后再生成 AI 解析" };
  }
  const key = raw.trim();
  if (key.length < 6 || key.length > 128) {
    return { status: 401, error: "同步口令格式无效，请返回首页检查" };
  }
  if (!env?.SYNC_DB) {
    return { status: 503, error: "尚未绑定 D1 数据库 SYNC_DB" };
  }
  const hex = await sha256Hex(key);
  const account = await getPassphraseAccount(env.SYNC_DB, hex);
  if (account) {
    if (account.status === "pending") {
      return { status: 403, code: "passphrase_pending", error: "该口令正在等待管理员审核批准", hex, deniedAi: true };
    }
    if (account.status !== "active") {
      return { status: 403, code: "passphrase_disabled", error: "该口令已被管理员停用", hex, deniedAi: true };
    }
    if (!Number(account.ai_enabled)) {
      return { status: 403, code: "ai_disabled", error: "当前口令暂未开启 Gemini AI 助教权限，请联系管理员授权", hex, deniedAi: true };
    }
    return { ok: true, hex, account, isAdmin: isAdminAccount(env, account, hex) };
  }

  if (isAdminAccount(env, null, hex)) {
    return { ok: true, hex, account: null, isAdmin: true };
  }

  if (!isTruthyFlag(env?.AI_ALLOW_UNMANAGED_KEYS)) {
    return { status: 403, code: "ai_not_authorized", error: "当前口令尚未加入成员名单，请联系管理员在后台添加并开启 AI 权限" };
  }

  if (await hasLegacySyncProfile(env, hex)) {
    return { ok: true, hex, account: null, isAdmin: false };
  }
  return { status: 403, error: "当前口令未授权，请使用首页已注册的同步口令" };
}

function bytesToBase64(bytes) {
  const CHUNK = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    binary += String.fromCharCode.apply(null, slice);
  }
  return btoa(binary);
}

function inferMimeFromPath(path, contentType) {
  const ct = String(contentType || "").split(";")[0].trim().toLowerCase();
  if (ALLOWED_MIME_TYPES.has(ct)) return ct;
  const low = path.toLowerCase();
  if (low.endsWith(".jpg") || low.endsWith(".jpeg")) return "image/jpeg";
  if (low.endsWith(".webp")) return "image/webp";
  if (low.endsWith(".gif")) return "image/gif";
  return "image/png";
}

async function resolveAssetImages(rawPaths, request, env) {
  if (!Array.isArray(rawPaths) || !rawPaths.length || !env?.ASSETS?.fetch) return [];
  const validPaths = [];
  const seen = new Set();
  for (const raw of rawPaths) {
    if (validPaths.length >= MAX_ASSET_IMAGES) break;
    if (typeof raw !== "string") continue;
    const clean = raw.trim().replace(/^\/+/, "");
    if (!clean || clean.includes("..") || !SAFE_ASSET_PATH_RE.test(clean) || seen.has(clean)) {
      continue;
    }
    seen.add(clean);
    validPaths.push(clean);
  }
  if (!validPaths.length) return [];

  const fetched = await Promise.all(validPaths.map(async clean => {
    try {
      const assetUrl = new URL("/" + clean, request.url);
      const res = await env.ASSETS.fetch(assetUrl);
      if (!res || !res.ok) return null;
      const buf = await res.arrayBuffer();
      if (!buf.byteLength || buf.byteLength > MAX_ASSET_BYTES) return null;
      const mimeType = inferMimeFromPath(clean, res.headers.get("Content-Type"));
      return {
        type: "image",
        data: bytesToBase64(new Uint8Array(buf)),
        mime_type: mimeType,
      };
    } catch {
      return null;
    }
  }));
  return fetched.filter(Boolean);
}

function clipText(val, max = 6000) {
  if (typeof val !== "string") return "";
  return val.length > max ? val.slice(0, max) + "\n...(内容已截断)" : val;
}

function buildExplanationSystemInstruction({ course, lang }) {
  const courseName = course === "histology"
    ? "《组织学与胚胎学》（人民卫生出版社教材口径）"
    : course === "immunology"
      ? "《医学免疫学》（人民卫生出版社教材口径）"
      : course === "mayuan"
        ? "《马克思主义基本原理》（高等教育出版社统编教材口径）"
        : course === "anatomy"
          ? "《人体解剖学（全英）》（Human Anatomy，英文授课口径）"
          : "《生物化学与分子生物学》（人民卫生出版社教材口径）";

  const langRule = lang === "en"
    ? "Write the explanation primarily in clear, accurate academic English, adding key Chinese terms in parentheses when helpful."
    : lang === "both"
      ? "使用简体中文为主进行讲解，并在关键专业术语旁标注对应英文（中英对照）。"
      : "使用简洁清晰的简体中文作答，关键英文缩写/术语可适当括号标注。";

  return [
    `你是专业的医学与高校课程助教，精通${courseName}，正在为题库中的题目编写精炼、准确的「共享考点解析」。`,
    langRule,
    "解析将展示给所有作答本题的同学，请保持客观、通用、准确，不要针对某一位同学的个人作答或错误选项进行对话式寒暄。",
    "内容结构要求：",
    "- 先用 1-2 句话点明本题核心考点与正确结论（若题库标注「缺少参考答案」，请先给出基于教材口径的参考答案，并明确注明供参考）。",
    "- 选择题（单选/多选）：用要点列表简明说明正确选项为何成立，并逐一排除主要干扰项（点出易混点）。",
    "- 非选择题（名词解释/填空/判断改错/简答/论述）：梳理标准答题要点、关键机制与高频记忆口诀。",
    "- 篇幅适中（约 150-350 字），重点突出，便于刷题时快速阅读。",
    "输出格式要求（前端使用标准 Markdown + KaTeX 渲染）：",
    "- 使用标准 Markdown（列表 `-`、加粗 `**关键点**`、必要时小标题 `###` 或对比表格）。",
    "- 数学公式、化学分子/离子式与希腊字母使用标准 LaTeX（行内 `$...$`，独立成行 `$$...$$`）。",
    "- 严禁输出原始 HTML 标签（如 `<sub>`、`<sup>`、`<br>`），不要编造教材页码。",
  ].join("\n");
}

function buildExplanationUserPrompt(q, imageCount) {
  const lines = [];
  const meta = [];
  if (q.courseLabel) meta.push(clipText(q.courseLabel, 60));
  if (q.chapterTitle) meta.push(clipText(q.chapterTitle, 120));
  else if (q.chapter) meta.push(`第 ${q.chapter} 章`);
  if (q.subType || q.type) meta.push(clipText(q.subType || q.type, 24));
  if (q.num !== undefined && q.num !== null) meta.push(`第 ${q.num} 题`);
  if (meta.length) lines.push(`【题目信息】${meta.join(" · ")}`);
  if (q.groupPrompt) lines.push(`【共用备选说明】${clipText(q.groupPrompt, 300)}`);

  if (q.stem) lines.push(`\n【题干（中文）】\n${clipText(q.stem, 5000)}`);
  if (q.stemEn && q.stemEn !== q.stem) lines.push(`\n【题干（英文）】\n${clipText(q.stemEn, 5000)}`);

  if (q.options && typeof q.options === "object") {
    const optLines = [];
    Object.keys(q.options).sort().forEach(k => {
      const zh = clipText(String(q.options[k] || ""), 800);
      const en = q.optionsEn && q.optionsEn[k] ? clipText(String(q.optionsEn[k]), 800) : "";
      optLines.push(en ? `- ${k}. ${zh} / ${en}` : `- ${k}. ${zh}`);
    });
    if (optLines.length) lines.push(`\n【选项】\n${optLines.join("\n")}`);
  }

  if (q.missingAnswer) {
    lines.push("\n【参考答案状态】原题库缺少参考答案，请依据权威教材口径给出参考结论与解析。");
  } else {
    if (q.answer) lines.push(`\n【参考答案】\n${clipText(q.answer, 3000)}`);
    if (q.answerEn && q.answerEn !== q.answer) lines.push(`\n【参考答案（英文）】\n${clipText(q.answerEn, 3000)}`);
  }

  if (imageCount > 0) {
    lines.push(`\n【附带图像】共 ${imageCount} 张题目原图，请结合图像特征进行解析。`);
  }

  lines.push("\n请生成适合直接展示在答案面板中的「考点解析」。");
  return lines.join("\n");
}

function mapUpstreamError(status, bodyText, apiKey = "") {
  let upstreamMsg = "";
  try {
    const j = JSON.parse(bodyText);
    upstreamMsg = j?.error?.message || j?.message || "";
  } catch {}
  upstreamMsg = scrubSecret(upstreamMsg, apiKey);
  if (status === 429) {
    return "Gemini API 请求过于频繁或额度不足（429），请稍后再试";
  }
  if (status === 401 || status === 403) {
    return "Cloudflare 配置的 GEMINI_API_KEY 无效、已过期或无权访问该模型";
  }
  if (status === 404) {
    return "所选模型在当前 API 版本或密钥下暂不可用";
  }
  return upstreamMsg ? `Gemini 服务异常（HTTP ${status}）：${upstreamMsg.slice(0, 160)}` : `Gemini 服务暂时不可用（HTTP ${status}）`;
}

async function extractGeminiResult(upstream, apiKey) {
  const contentType = String(upstream.headers.get("Content-Type") || "").toLowerCase();
  if (contentType.includes("application/json")) {
    const json = await upstream.json();
    let text = "";
    if (Array.isArray(json?.outputs)) {
      text = json.outputs
        .filter(o => o && o.type === "text" && typeof o.text === "string")
        .map(o => o.text)
        .join("");
    } else if (typeof json?.text === "string") {
      text = json.text;
    }
    return {
      text: text.trim(),
      usage: json?.usage || null,
      status: json?.status || "completed",
    };
  }

  // Default: parse Gemini Interactions API SSE stream (text/event-stream)
  const raw = await upstream.text();
  const blocks = raw.split(/\r?\n\r?\n/);
  let text = "";
  let usage = null;
  let status = "completed";
  let streamError = "";

  for (const block of blocks) {
    if (!block.trim()) continue;
    let evName = "";
    const dataLines = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith("event:")) evName = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
    }
    const rawData = dataLines.join("\n").trim();
    if (!rawData || rawData === "[DONE]") continue;
    let parsed;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      continue;
    }
    const eventType = parsed.event_type || evName;
    if (eventType === "step.delta") {
      const delta = parsed.delta;
      if (delta && delta.type === "text" && typeof delta.text === "string") {
        text += delta.text;
      }
    } else if (eventType === "interaction.completed" || eventType === "interaction.incomplete") {
      usage = parsed.interaction?.usage || parsed.usage || usage;
      status = parsed.interaction?.status || parsed.status || (eventType === "interaction.incomplete" ? "incomplete" : "completed");
      if (!text && Array.isArray(parsed.interaction?.outputs)) {
        text = parsed.interaction.outputs
          .filter(o => o && o.type === "text" && typeof o.text === "string")
          .map(o => o.text)
          .join("");
      }
    } else if (eventType === "error" || eventType === "interaction.error" || eventType === "interaction.failed") {
      const rawMsg = parsed.error?.message || parsed.interaction?.error?.message || "生成过程中断，请重试";
      streamError = scrubSecret(rawMsg, apiKey);
      status = "failed";
    }
  }

  if (status === "failed" && !text.trim()) {
    throw new Error(streamError || "生成解析失败，请稍后重试");
  }

  return { text: text.trim(), usage, status };
}

function formatExplanationPayload(row, { cached, generated = false, hitCountOverride = null, isAdmin = false }) {
  return {
    cached,
    generated,
    course: row.course,
    qid: row.qid,
    lang: row.lang,
    explanation: row.explanation_md,
    model: row.model || "",
    promptVersion: Number(row.prompt_version || PROMPT_VERSION),
    hitCount: hitCountOverride !== null ? hitCountOverride : Number(row.hit_count || 0),
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
    isAdmin: !!isAdmin,
  };
}

export async function onRequestOptions(context) {
  return new Response(null, {
    status: 204,
    headers: buildSecurityHeaders(context?.request, METHODS, {
      "Access-Control-Expose-Headers": EXPOSE_HEADERS,
    }),
  });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    const origin = request.headers.get("Origin");
    if (origin && !isAllowedOrigin(origin, request.url)) {
      return jsonResponse({ error: "不允许的跨域请求来源", code: "forbidden_origin" }, 403, request);
    }

    const db = env?.SYNC_DB || null;
    if (!db) {
      return jsonResponse({ error: "尚未绑定 D1 数据库 SYNC_DB" }, 503, request);
    }

    const url = new URL(request.url);
    const course = normalizeCourse(url.searchParams.get("course"));
    const qid = normalizeQid(url.searchParams.get("qid"));
    const lang = normalizeLang(url.searchParams.get("lang"));

    if (!course) {
      return jsonResponse({ error: "无效的课程参数", code: "invalid_course" }, 400, request);
    }
    if (!qid) {
      return jsonResponse({ error: "无效的题目 ID", code: "invalid_qid" }, 400, request);
    }

    const [row, isAdmin] = await Promise.all([
      getCachedExplanation(db, course, qid, lang),
      checkOptionalAdmin(request, env),
    ]);

    if (!row || !row.explanation_md) {
      return jsonResponse({
        cached: false,
        course,
        qid,
        lang,
        explanation: null,
        isAdmin,
      }, 200, request);
    }

    incrementHitCount(db, context, course, qid, lang);

    return jsonResponse(
      formatExplanationPayload(row, {
        cached: true,
        generated: false,
        hitCountOverride: Number(row.hit_count || 0) + 1,
        isAdmin,
      }),
      200,
      request
    );
  } catch (err) {
    logError("explanation_get_failed", err);
    return jsonResponse({ error: "查询共享解析失败，请稍后重试" }, 500, request);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  let apiKey = "";
  try {
    const origin = request.headers.get("Origin");
    if (origin && !isAllowedOrigin(origin, request.url)) {
      return jsonResponse({ error: "不允许的跨域请求来源", code: "forbidden_origin" }, 403, request);
    }

    const db = env?.SYNC_DB || null;
    if (!db) {
      return jsonResponse({ error: "尚未绑定 D1 数据库 SYNC_DB" }, 503, request);
    }

    const nowMs = Date.now();
    const ipRpmLimit = parsePositiveInt(env?.AI_IP_RPM_LIMIT, DEFAULT_IP_RPM_LIMIT);
    const authFailLimit = parsePositiveInt(env?.AI_AUTH_FAIL_LIMIT, DEFAULT_AUTH_FAIL_LIMIT);
    const userRpmLimit = parsePositiveInt(env?.AI_RPM_LIMIT, DEFAULT_USER_RPM_LIMIT);
    const defaultUserDailyLimit = parsePositiveInt(env?.AI_DAILY_LIMIT, DEFAULT_USER_DAILY_LIMIT);
    const ipHash = await getClientIpHash(request);

    const ipRate = await consumeRateLimit(db, `ai:ip:${ipHash}`, ipRpmLimit, nowMs + MINUTE_WINDOW_MS, nowMs);
    if (!ipRate.allowed) {
      return jsonResponse({
        error: `当前 IP 请求过于频繁，请 ${ipRate.retryAfterSec} 秒后再试`,
        code: "rate_limited",
        retryAfter: ipRate.retryAfterSec,
      }, 429, request, { "Retry-After": String(ipRate.retryAfterSec) });
    }

    const authFailLock = await peekRateLimit(db, `ai:authfail:${ipHash}`, authFailLimit, nowMs);
    if (!authFailLock.allowed) {
      return jsonResponse({
        error: `口令校验失败次数过多，请 ${authFailLock.retryAfterSec} 秒后再试`,
        code: "rate_limited",
        retryAfter: authFailLock.retryAfterSec,
      }, 429, request, { "Retry-After": String(authFailLock.retryAfterSec) });
    }

    const auth = await authorizePostRequest(request, env);
    if (!auth.ok) {
      if (auth.deniedAi && auth.code === "ai_disabled") {
        await recordActivity(db, context, {
          keyHash: auth.hex,
          action: "ai_denied",
          course: "",
          detail: { code: auth.code, source: "explanations" },
          ipHash,
        });
      } else if (auth.status === 401 || auth.status === 403) {
        const failRate = await consumeRateLimit(
          db,
          `ai:authfail:${ipHash}`,
          authFailLimit,
          nowMs + AUTH_FAIL_WINDOW_MS,
          nowMs
        );
        if (!failRate.allowed) {
          return jsonResponse({
            error: `口令校验失败次数过多，请 ${failRate.retryAfterSec} 秒后再试`,
            code: "rate_limited",
            retryAfter: failRate.retryAfterSec,
          }, 429, request, { "Retry-After": String(failRate.retryAfterSec) });
        }
      }
      return jsonResponse({ error: auth.error, ...(auth.code ? { code: auth.code } : {}) }, auth.status, request);
    }

    const parsedBody = await readJsonBody(request, MAX_BODY_BYTES);
    if (!parsedBody.ok) {
      return jsonResponse({ error: parsedBody.error, code: parsedBody.code }, parsedBody.status, request);
    }
    const body = parsedBody.data;

    const course = normalizeCourse(body?.course);
    const qid = normalizeQid(body?.qid || body?.question?.id);
    const lang = normalizeLang(body?.lang || body?.language);
    const force = body?.force === true;
    const question = body?.question && typeof body.question === "object" ? body.question : null;

    if (!course) {
      return jsonResponse({ error: "无效的课程参数", code: "invalid_course" }, 400, request);
    }
    if (!qid) {
      return jsonResponse({ error: "无效的题目 ID", code: "invalid_qid" }, 400, request);
    }
    if (force && !auth.isAdmin) {
      return jsonResponse({ error: "仅管理员可以重新生成共享解析", code: "admin_required" }, 403, request);
    }

    // Cache-first check BEFORE deducting user AI quota or calling Gemini
    if (!force) {
      const existing = await getCachedExplanation(db, course, qid, lang);
      if (existing && existing.explanation_md) {
        incrementHitCount(db, context, course, qid, lang);
        return jsonResponse(
          formatExplanationPayload(existing, {
            cached: true,
            generated: false,
            hitCountOverride: Number(existing.hit_count || 0) + 1,
            isAdmin: auth.isAdmin,
          }),
          200,
          request
        );
      }
    }

    if (!question || (!question.stem && !question.stemEn && !question.answer)) {
      return jsonResponse({ error: "缺少当前题目内容，无法生成解析", code: "missing_question" }, 400, request);
    }

    apiKey = typeof env?.GEMINI_API_KEY === "string" ? env.GEMINI_API_KEY.trim() : "";
    if (!apiKey) {
      return jsonResponse({
        error: "尚未在 Cloudflare Pages 配置 GEMINI_API_KEY 密钥，请联系管理员配置",
        code: "missing_api_key",
      }, 503, request);
    }

    const envDefaultModel = typeof env?.GEMINI_MODEL === "string" && ALLOWED_MODELS.has(env.GEMINI_MODEL.trim())
      ? env.GEMINI_MODEL.trim()
      : DEFAULT_MODEL;
    const requestedModel = typeof body?.model === "string" && body.model.trim()
      ? body.model.trim()
      : envDefaultModel;
    if (!ALLOWED_MODELS.has(requestedModel)) {
      return jsonResponse({ error: `不支持的模型：${requestedModel}` }, 400, request);
    }

    const userDailyLimit = (auth.account && Number(auth.account.ai_daily_limit) > 0)
      ? Math.floor(Number(auth.account.ai_daily_limit))
      : defaultUserDailyLimit;

    const userRpm = await consumeRateLimit(
      db,
      `ai:rpm:${auth.hex}`,
      userRpmLimit,
      nowMs + MINUTE_WINDOW_MS,
      nowMs
    );
    if (!userRpm.allowed) {
      return jsonResponse({
        error: `请求过于频繁（每分钟最多 ${userRpmLimit} 次），请 ${userRpm.retryAfterSec} 秒后再试`,
        code: "rate_limited",
        retryAfter: userRpm.retryAfterSec,
      }, 429, request, {
        "Retry-After": String(userRpm.retryAfterSec),
        "X-RateLimit-Limit-Minute": String(userRpmLimit),
        "X-RateLimit-Remaining-Minute": "0",
      });
    }

    const userDay = await consumeRateLimit(
      db,
      `ai:day:${auth.hex}:${getUtcDateKey(nowMs)}`,
      userDailyLimit,
      getNextUtcMidnightMs(nowMs),
      nowMs
    );
    if (!userDay.allowed) {
      return jsonResponse({
        error: `今日 AI 生成次数已达上限（${userDailyLimit} 次/天），请明天再试`,
        code: "rate_limited",
        retryAfter: userDay.retryAfterSec,
      }, 429, request, {
        "Retry-After": String(userDay.retryAfterSec),
        "X-RateLimit-Limit-Minute": String(userRpmLimit),
        "X-RateLimit-Remaining-Minute": String(userRpm.remaining),
        "X-RateLimit-Limit-Day": String(userDailyLimit),
        "X-RateLimit-Remaining-Day": "0",
      });
    }

    const assetImages = await resolveAssetImages(question.assetImages, request, env);
    const textInput = buildExplanationUserPrompt(question, assetImages.length);
    const input = assetImages.length
      ? [{ type: "text", text: textInput }, ...assetImages]
      : textInput;

    const thinkingLevel = requestedModel === "gemini-3.5-flash-lite"
      ? "low"
      : requestedModel === "gemini-4-neon"
        ? "high"
        : "medium";
    const defaultMaxTokens = requestedModel === "gemini-4-neon" ? 16384 : 8192;
    const rawEnvMaxTokens = Number(env?.AI_EXPLANATION_MAX_TOKENS || env?.AI_MAX_OUTPUT_TOKENS);
    const maxOutputTokens = Number.isFinite(rawEnvMaxTokens) && rawEnvMaxTokens > 0
      ? Math.min(32768, Math.max(1024, Math.floor(rawEnvMaxTokens)))
      : defaultMaxTokens;

    const payload = {
      model: requestedModel,
      input,
      system_instruction: buildExplanationSystemInstruction({ course, lang }),
      generation_config: {
        max_output_tokens: maxOutputTokens,
        thinking_level: thinkingLevel,
      },
      stream: true,
      store: false,
    };

    const apiBase = (typeof env?.GEMINI_API_BASE === "string" && env.GEMINI_API_BASE.trim())
      ? env.GEMINI_API_BASE.trim().replace(/\/+$/, "")
      : "https://generativelanguage.googleapis.com/v1";

    const upstream = await fetch(`${apiBase}/interactions`, {
      method: "POST",
      headers: {
        "x-goog-api-key": apiKey,
        "Content-Type": "application/json",
        "Accept": "text/event-stream",
      },
      body: JSON.stringify(payload),
    });

    if (!upstream.ok) {
      const errText = await upstream.text().catch(() => "");
      logError("explanation_gemini_error", errText.slice(0, 400), {
        status: upstream.status,
        model: requestedModel,
        course,
        qid,
      }, apiKey);
      return jsonResponse(
        { error: mapUpstreamError(upstream.status, errText, apiKey) },
        upstream.status >= 500 ? 502 : upstream.status,
        request
      );
    }

    const result = await extractGeminiResult(upstream, apiKey);
    if (!result.text) {
      return jsonResponse({ error: "AI 未返回有效解析内容，请稍后重试", code: "empty_explanation" }, 502, request);
    }

    const writeNow = Date.now();
    let finalRow = {
      course,
      qid,
      lang,
      explanation_md: result.text,
      model: requestedModel,
      prompt_version: PROMPT_VERSION,
      hit_count: 0,
      created_at: writeNow,
      updated_at: writeNow,
    };
    let wasCachedWinner = false;

    if (force) {
      await runWithTableInit(db, () =>
        db.prepare(
          `INSERT INTO question_explanations(
             course, qid, lang, explanation_md, model, prompt_version,
             created_by_hash, hit_count, created_at, updated_at
           )
           VALUES(?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
           ON CONFLICT(course, qid, lang) DO UPDATE SET
             explanation_md = excluded.explanation_md,
             model = excluded.model,
             prompt_version = excluded.prompt_version,
             created_by_hash = excluded.created_by_hash,
             updated_at = excluded.updated_at`
        ).bind(
          course,
          qid,
          lang,
          result.text,
          requestedModel,
          PROMPT_VERSION,
          auth.hex,
          writeNow,
          writeNow
        ).run()
      );
      const refreshed = await getCachedExplanation(db, course, qid, lang);
      if (refreshed) finalRow = refreshed;
    } else {
      const insertRes = await runWithTableInit(db, () =>
        db.prepare(
          `INSERT OR IGNORE INTO question_explanations(
             course, qid, lang, explanation_md, model, prompt_version,
             created_by_hash, hit_count, created_at, updated_at
           )
           VALUES(?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
        ).bind(
          course,
          qid,
          lang,
          result.text,
          requestedModel,
          PROMPT_VERSION,
          auth.hex,
          writeNow,
          writeNow
        ).run()
      );

      // Concurrent write deduplication: if another request won the race, serve its canonical row
      const changes = Number(insertRes?.meta?.changes ?? 1);
      if (changes === 0) {
        const winner = await getCachedExplanation(db, course, qid, lang);
        if (winner && winner.explanation_md) {
          finalRow = winner;
          wasCachedWinner = true;
          incrementHitCount(db, context, course, qid, lang);
        }
      }
    }

    const totalTokens = Number(result.usage?.total_tokens || 0);
    recordActivity(db, context, {
      keyHash: auth.hex,
      action: force ? "ai_explanation_regen" : "ai_explanation_gen",
      course,
      detail: {
        qid,
        lang,
        model: requestedModel,
        tokens: totalTokens,
        deduped: wasCachedWinner,
      },
      ipHash,
      touchField: "last_ai_at",
      addAiReq: 1,
      addAiTokens: totalTokens,
    });

    return jsonResponse(
      formatExplanationPayload(finalRow, {
        cached: wasCachedWinner,
        generated: !wasCachedWinner,
        hitCountOverride: wasCachedWinner ? Number(finalRow.hit_count || 0) + 1 : Number(finalRow.hit_count || 0),
        isAdmin: auth.isAdmin,
      }),
      200,
      request,
      {
        "X-RateLimit-Limit-Minute": String(userRpmLimit),
        "X-RateLimit-Remaining-Minute": String(userRpm.remaining),
        "X-RateLimit-Limit-Day": String(userDailyLimit),
        "X-RateLimit-Remaining-Day": String(userDay.remaining),
      }
    );
  } catch (err) {
    logError("explanation_post_failed", err, undefined, apiKey);
    const status = err?.status === 503 ? 503 : 500;
    return jsonResponse({
      error: "生成共享解析失败，请稍后重试",
      ...(err?.code ? { code: err.code } : {}),
    }, status, request);
  }
}
