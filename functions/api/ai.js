// Cloudflare Pages Function: /api/ai
// Streams Gemini Interactions API (v1) responses contextualized with the active question,
// tables, formulas, built-in page images (env.ASSETS), and user-attached images.
// Protected by the existing Cloudflare D1 passphrase (X-Sync-Key) and per-account ai_enabled flag.

import {
  COURSE_ID_SET,
  COURSE_SYNC_NAMESPACES,
  LEGACY_KV_NAMESPACE,
  MAX_PASSPHRASE_LEN,
  MIN_PASSPHRASE_LEN,
  buildSecurityHeaders,
  checkAllowedOrigin,
  consumeRateLimit,
  createOptionsHandler,
  getClientIpHash,
  getPassphraseAccount,
  getUtcDateKey,
  hasLegacySyncProfile,
  isAdminAccount,
  isMissingTableError,
  isTruthyFlag,
  jsonWithSecurity,
  logError as sharedLogError,
  parseConsumeRateLimitRow,
  parsePeekRateLimitRow,
  parsePositiveInt,
  peekRateLimit,
  prepareConsumeRateLimit,
  prepareGetPassphraseAccount,
  preparePeekRateLimit,
  readJsonBody,
  recordActivity,
  requireSyncDb,
  sha256Hex,
} from "../_lib/accounts.js";

const MAX_BODY_BYTES = 4 * 1024 * 1024; // 4 MB
const MAX_PROMPT_CHARS = 2000;
const MAX_ASSET_IMAGES = 4;
const MAX_ASSET_BYTES = 3 * 1024 * 1024;
const MAX_ATTACHMENTS = 2;
const MAX_ATTACHMENT_B64_LEN = 3_400_000; // ~2.5 MB binary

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
const NON_ROOT_ASSET_COURSES = Object.entries(COURSE_SYNC_NAMESPACES)
  .filter(([, namespace]) => namespace !== LEGACY_KV_NAMESPACE)
  .map(([course]) => course.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
const SAFE_ASSET_PATH_RE = NON_ROOT_ASSET_COURSES.length
  ? new RegExp(
      `^(?:(?:${NON_ROOT_ASSET_COURSES.join("|")})\\/)?assets\\/[a-zA-Z0-9._-]+\\.(?:png|jpe?g|webp|gif)$`,
      "i"
    )
  : /^assets\/[a-zA-Z0-9._-]+\.(?:png|jpe?g|webp|gif)$/i;
const COURSE_TEXTBOOK_LABELS = Object.freeze({
  biochem: "《生物化学与分子生物学》（人民卫生出版社教材口径）",
  histology: "《组织学与胚胎学》（人民卫生出版社教材口径）",
  immunology: "《医学免疫学》（人民卫生出版社教材口径）",
  mayuan: "《马克思主义基本原理》（高等教育出版社统编教材口径）",
  anatomy: "《人体解剖学（全英）》（Human Anatomy，英文授课口径）",
});
const SAFE_ID_RE = /^[a-zA-Z0-9._:-]{1,256}$/;

const DEFAULT_IP_RPM_LIMIT = 30;
const DEFAULT_AUTH_FAIL_LIMIT = 15;
const DEFAULT_USER_RPM_LIMIT = 10;
const DEFAULT_USER_DAILY_LIMIT = 120;
const MINUTE_WINDOW_MS = 60_000;
const AUTH_FAIL_WINDOW_MS = 600_000;
const INTERACTION_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const METHODS = "POST, OPTIONS";
const EXPOSE_HEADERS = "Retry-After, X-RateLimit-Limit-Minute, X-RateLimit-Remaining-Minute, X-RateLimit-Limit-Day, X-RateLimit-Remaining-Day";

function buildResponseHeaders(request, extraHeaders = {}) {
  return buildSecurityHeaders(request, METHODS, {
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

function getNextUtcMidnightMs(nowMs = Date.now()) {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0);
}

function jsonResponse(payload, status = 200, request = null, extraHeaders = {}) {
  return jsonWithSecurity(payload, status, request, METHODS, {
    "Access-Control-Expose-Headers": EXPOSE_HEADERS,
    ...extraHeaders,
  });
}

function logError(event, err, extra, apiKey = "") {
  const rawMsg = err && err.message ? String(err.message) : String(err);
  sharedLogError(event, scrubSecret(rawMsg, apiKey), extra);
}

function maybeCleanupRateLimits(db, context, nowMs) {
  if (!db || Math.random() >= 0.02) return;
  const task = Promise.resolve()
    .then(() => db.prepare("DELETE FROM rate_limits WHERE expires_at <= ?").bind(nowMs).run())
    .catch(() => {});
  if (context && typeof context.waitUntil === "function") {
    context.waitUntil(task);
  }
}

function isMissingInteractionTableError(err) {
  return /no such table.*ai_interactions/i.test(String(err?.message || err || ""));
}

function prepareVerifyInteractionOwner(db, interactionId) {
  return db.prepare(
    "SELECT key_hash FROM ai_interactions WHERE interaction_id = ? LIMIT 1"
  ).bind(interactionId);
}

function prepareConsumeRateLimitIfOwned(db, bucket, expiresAtMs, nowMs, interactionId, keyHash) {
  return db.prepare(
    `INSERT INTO rate_limits(bucket, count, expires_at)
     SELECT ?, 1, ?
     WHERE EXISTS (
       SELECT 1 FROM ai_interactions
       WHERE interaction_id = ? AND key_hash = ?
     )
     ON CONFLICT(bucket) DO UPDATE SET
       count = CASE WHEN rate_limits.expires_at <= ? THEN 1 ELSE rate_limits.count + 1 END,
       expires_at = CASE WHEN rate_limits.expires_at <= ? THEN ? ELSE rate_limits.expires_at END
     RETURNING count, expires_at`
  ).bind(bucket, expiresAtMs, interactionId, keyHash, nowMs, nowMs, expiresAtMs);
}

function prepareConsumeDayRateLimitGated(
  db,
  dayBucket,
  dayExpiresAtMs,
  nowMs,
  rpmBucket,
  userRpmLimit,
  interactionId = "",
  keyHash = ""
) {
  if (interactionId) {
    return db.prepare(
      `INSERT INTO rate_limits(bucket, count, expires_at)
       SELECT ?, 1, ?
       WHERE EXISTS (
         SELECT 1 FROM ai_interactions
         WHERE interaction_id = ? AND key_hash = ?
       )
       AND EXISTS (
         SELECT 1 FROM rate_limits
         WHERE bucket = ? AND count <= ? AND expires_at > ?
       )
       ON CONFLICT(bucket) DO UPDATE SET
         count = CASE WHEN rate_limits.expires_at <= ? THEN 1 ELSE rate_limits.count + 1 END,
         expires_at = CASE WHEN rate_limits.expires_at <= ? THEN ? ELSE rate_limits.expires_at END
       RETURNING count, expires_at`
    ).bind(
      dayBucket,
      dayExpiresAtMs,
      interactionId,
      keyHash,
      rpmBucket,
      userRpmLimit,
      nowMs,
      nowMs,
      nowMs,
      dayExpiresAtMs
    );
  }
  return db.prepare(
    `INSERT INTO rate_limits(bucket, count, expires_at)
     SELECT ?, 1, ?
     WHERE EXISTS (
       SELECT 1 FROM rate_limits
       WHERE bucket = ? AND count <= ? AND expires_at > ?
     )
     ON CONFLICT(bucket) DO UPDATE SET
       count = CASE WHEN rate_limits.expires_at <= ? THEN 1 ELSE rate_limits.count + 1 END,
       expires_at = CASE WHEN rate_limits.expires_at <= ? THEN ? ELSE rate_limits.expires_at END
     RETURNING count, expires_at`
  ).bind(
    dayBucket,
    dayExpiresAtMs,
    rpmBucket,
    userRpmLimit,
    nowMs,
    nowMs,
    nowMs,
    dayExpiresAtMs
  );
}

async function verifyInteractionOwner(db, interactionId, keyHash) {
  if (!db || !interactionId || !keyHash) return false;
  try {
    const row = await prepareVerifyInteractionOwner(db, interactionId).first();
    return !!(row && row.key_hash === keyHash);
  } catch (err) {
    if (isMissingInteractionTableError(err)) {
      logError("ai_interactions_table_missing", err, { op: "verify" });
      return false;
    }
    throw err;
  }
}

async function recordInteractionOwner(db, interactionId, keyHash, nowMs) {
  if (!db || !interactionId || !keyHash || !SAFE_ID_RE.test(interactionId)) return;
  try {
    await db.prepare(
      `INSERT OR IGNORE INTO ai_interactions(interaction_id, key_hash, created_at)
       VALUES(?, ?, ?)`
    ).bind(interactionId, keyHash, nowMs).run();
  } catch (err) {
    if (isMissingInteractionTableError(err)) {
      logError("ai_interactions_table_missing", err, { op: "record" });
      return;
    }
    logError("ai_interaction_record_failed", err, { op: "record" });
  }
}

function maybeCleanupInteractions(db, context, nowMs) {
  if (!db || Math.random() >= 0.02) return;
  const task = Promise.resolve()
    .then(() => db.prepare("DELETE FROM ai_interactions WHERE created_at < ?").bind(nowMs - INTERACTION_RETENTION_MS).run())
    .catch(() => {});
  if (context && typeof context.waitUntil === "function") {
    context.waitUntil(task);
  }
}

async function authorizeRequest(request, env, prefetched = null) {
  const raw = request.headers.get("X-Sync-Key");
  if (!raw || !raw.trim()) {
    return { status: 401, error: "请先在首页设置云同步口令后再使用 AI 助教" };
  }
  const key = raw.trim();
  if (key.length < MIN_PASSPHRASE_LEN || key.length > MAX_PASSPHRASE_LEN) {
    return { status: 401, error: "同步口令格式无效，请返回首页检查" };
  }
  const dbError = requireSyncDb(env, request, METHODS, { "Access-Control-Expose-Headers": EXPOSE_HEADERS });
  if (dbError) {
    return { errorResponse: dbError };
  }
  const hex = (prefetched && typeof prefetched.hex === "string" && prefetched.hex)
    ? prefetched.hex
    : await sha256Hex(key);
  const account = (prefetched && prefetched.hasAccount)
    ? prefetched.account
    : await getPassphraseAccount(env.SYNC_DB, hex);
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
    return { ok: true, hex, account };
  }

  // Env-configured admin passphrase (ADMIN_PASSPHRASE_HASH) may not have a table row.
  if (isAdminAccount(env, null, hex)) {
    return { ok: true, hex, account: null };
  }

  // Unmanaged keys (legacy sync_users / KV-only profiles without a passphrase_accounts row)
  // bypass the admin ai_enabled toggle, so they are denied unless explicitly allowed.
  if (!isTruthyFlag(env?.AI_ALLOW_UNMANAGED_KEYS)) {
    return { status: 403, code: "ai_not_authorized", error: "当前口令尚未加入成员名单，请联系管理员在后台添加并开启 AI 权限" };
  }

  if (await hasLegacySyncProfile(env, hex)) {
    return { ok: true, hex, account: null };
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
      if (!res || !res.ok) {
        logError("ai_asset_fetch_failed", new Error(`HTTP ${res?.status ?? 0}`), { path: clean });
        return null;
      }
      const buf = await res.arrayBuffer();
      if (!buf.byteLength || buf.byteLength > MAX_ASSET_BYTES) {
        logError(
          "ai_asset_fetch_failed",
          new Error(buf.byteLength ? `Asset exceeds max size (${buf.byteLength} bytes)` : "Empty asset"),
          { path: clean }
        );
        return null;
      }
      const mimeType = inferMimeFromPath(clean, res.headers.get("Content-Type"));
      return {
        type: "image",
        data: bytesToBase64(new Uint8Array(buf)),
        mime_type: mimeType,
      };
    } catch (err) {
      logError("ai_asset_fetch_failed", err, { path: clean });
      return null;
    }
  }));
  return fetched.filter(Boolean);
}

function validateAttachments(rawAttachments) {
  if (!Array.isArray(rawAttachments) || !rawAttachments.length) return [];
  const out = [];
  for (const item of rawAttachments.slice(0, MAX_ATTACHMENTS)) {
    if (!item || typeof item !== "object") continue;
    const mimeType = String(item.mimeType || item.mime_type || "").trim().toLowerCase();
    const data = String(item.data || "").replace(/\s+/g, "");
    if (!ALLOWED_MIME_TYPES.has(mimeType)) continue;
    if (!data || data.length > MAX_ATTACHMENT_B64_LEN) continue;
    if (!/^[A-Za-z0-9+/=]+$/.test(data)) continue;
    out.push({ type: "image", data, mime_type: mimeType });
  }
  return out;
}

function clipText(val, max = 8000) {
  if (typeof val !== "string") return "";
  return val.length > max ? val.slice(0, max) + "\n...(内容已截断)" : val;
}

function buildSystemInstruction({ course, language, spoilerFree }) {
  const courseName = Object.hasOwn(COURSE_TEXTBOOK_LABELS, course)
    ? COURSE_TEXTBOOK_LABELS[course]
    : COURSE_TEXTBOOK_LABELS.biochem;
  const langRule = language === "en"
    ? "优先使用准确、自然的英文（English）作答；必要时在括号内补充关键中文术语。"
    : language === "both"
      ? "使用简体中文为主进行讲解，并在关键专业术语旁标注对应英文（中英对照）。"
      : "使用简洁清晰的简体中文作答，关键英文缩写/术语可适当括号标注。";
  const spoilerRule = spoilerFree
    ? "【严格防剧透模式】用户尚未查看参考答案。除非用户在提问中明确要求直接揭晓答案，否则绝不能直接说出正确选项字母、最终结论或原答案文本；请通过概念拆解、排查思路、关键线索与反问来启发用户自己得出答案。"
    : "【深度解析模式】用户已查看答案或处于背题/复盘模式。请结合参考答案与考点解析，讲清底层机制、干扰项为何错误、易混点对比与记忆技巧。";

  return [
    `你是专业的医学基础课助教，精通${courseName}，正在辅导学生理解当前页面上的习题。`,
    langRule,
    spoilerRule,
    "当提供了题目配图、显微照片、曲线图、表格或用户粘贴的截图时，请认真结合图像与表格中的文字、箭头、坐标轴及结构特征进行针对性解析。",
    "输出格式要求（非常重要，前端使用标准 Markdown + KaTeX 渲染）：",
    "- 使用规范 Markdown：小标题（###）、列表（- 或 1.）、加粗（**关键点**）、引用提示（> 提示：...）、对比表格（| 列1 | 列2 |）。",
    "- 数学公式、化学分子/离子式、希腊字母与动力学参数请使用标准 LaTeX：",
    "  - 行内公式用成对单美元符 `$...$`（紧贴内容，首尾不要留空格），例如 `$\\mathrm{NAD}^+$`、`$\\mathrm{NADP}^+$`、`$\\mathrm{FAD}$`、`$\\mathrm{H_2O}$`、`$\\alpha$-酮戊二酸`、`$K_m$`、`$V_{\\max}$`、`$\\Delta G^{\\circ\\prime}$`。",
    "  - 独立成行的方程用成对双美元符 `$$...$$` 单独成段，例如：`$$v = \\frac{V_{\\max}[S]}{K_m + [S]}$$`。",
    "- 严禁把 LaTeX 公式放进反引号代码块（不要写 `` `$...$` ``），严禁输出原始 HTML 标签（不要写 `<sub>`、`<sup>`、`<br>`），确保所有 `$`、`$$`、`**` 正确闭合；如需表示货币美元符号请写作 `\\$`。",
    "- 结构清晰、要点精炼、医学概念严谨；不要编造教材页码或不存在的数据。",
  ].join("\n");
}

function formatQuestionContext(q, spoilerFree, imageCount) {
  if (!q || typeof q !== "object") return "";
  const lines = [];
  const meta = [];
  if (q.courseLabel) meta.push(clipText(q.courseLabel, 60));
  if (q.chapterTitle) meta.push(clipText(q.chapterTitle, 120));
  else if (q.chapter) meta.push(`第 ${q.chapter} 章`);
  if (q.subType || q.type) meta.push(clipText(q.subType || q.type, 20));
  if (q.num !== undefined && q.num !== null) meta.push(`第 ${q.num} 题`);
  if (meta.length) lines.push(`【题目信息】${meta.join(" · ")}`);
  if (q.groupPrompt) lines.push(`【共用备选说明】${clipText(q.groupPrompt, 200)}`);

  if (q.stem) lines.push(`\n【题干（中文）】\n${clipText(q.stem, 6000)}`);
  if (q.stemEn && q.stemEn !== q.stem) lines.push(`\n【题干（英文）】\n${clipText(q.stemEn, 6000)}`);

  if (q.options && typeof q.options === "object") {
    const optLines = [];
    Object.keys(q.options).sort().forEach(k => {
      const zh = clipText(String(q.options[k] || ""), 1000);
      const en = q.optionsEn && q.optionsEn[k] ? clipText(String(q.optionsEn[k]), 1000) : "";
      optLines.push(en ? `- ${k}. ${zh} / ${en}` : `- ${k}. ${zh}`);
    });
    if (optLines.length) lines.push(`\n【选项】\n${optLines.join("\n")}`);
  }

  if (q.userChoice) lines.push(`\n【用户当前作答】${clipText(String(q.userChoice), 40)}`);
  if (q.note && q.note.trim()) lines.push(`\n【用户个人笔记】\n${clipText(q.note, 1500)}`);
  if (imageCount > 0) lines.push(`\n【附带图像】共 ${imageCount} 张（含题目原图或用户上传/粘贴图片），请结合图像分析。`);

  if (!spoilerFree) {
    if (q.answer) lines.push(`\n【参考答案】\n${clipText(q.answer, 4000)}`);
    if (q.answerEn) lines.push(`\n【参考答案（英文）】\n${clipText(q.answerEn, 4000)}`);
    if (q.explanation) lines.push(`\n【原题考点解析】\n${clipText(q.explanation, 4000)}`);
  }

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
    return "Gemini API 请求过于频繁或额度不足（429），请稍后再试或切换到 Flash-Lite 模型";
  }
  if (status === 401 || status === 403) {
    return "Cloudflare 配置的 GEMINI_API_KEY 无效、已过期或无权访问该模型";
  }
  if (status === 404) {
    return "所选模型在当前 API 版本或密钥下暂不可用，请切换模型重试";
  }
  if (status === 400) {
    return upstreamMsg ? `请求参数被拒绝：${upstreamMsg.slice(0, 160)}` : "请求参数无效，请精简问题或图片后重试";
  }
  return upstreamMsg ? `Gemini 服务异常（HTTP ${status}）：${upstreamMsg.slice(0, 160)}` : `Gemini 服务暂时不可用（HTTP ${status}）`;
}

function formatSseEvent(event, data) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export const onRequestOptions = createOptionsHandler(METHODS, {
  "Access-Control-Expose-Headers": EXPOSE_HEADERS,
});

export async function onRequestPost(context) {
  const { request, env } = context;
  let apiKey = "";
  try {
    const originError = checkAllowedOrigin(request, METHODS, {
      "Access-Control-Expose-Headers": EXPOSE_HEADERS,
    });
    if (originError) return originError;

    const nowMs = Date.now();
    const db = env?.SYNC_DB || null;
    const ipRpmLimit = parsePositiveInt(env?.AI_IP_RPM_LIMIT, DEFAULT_IP_RPM_LIMIT);
    const authFailLimit = parsePositiveInt(env?.AI_AUTH_FAIL_LIMIT, DEFAULT_AUTH_FAIL_LIMIT);
    const userRpmLimit = parsePositiveInt(env?.AI_RPM_LIMIT, DEFAULT_USER_RPM_LIMIT);
    const defaultUserDailyLimit = parsePositiveInt(env?.AI_DAILY_LIMIT, DEFAULT_USER_DAILY_LIMIT);
    const rawSyncKey = request.headers.get("X-Sync-Key");
    const trimmedSyncKey = typeof rawSyncKey === "string" ? rawSyncKey.trim() : "";
    const hasValidKeyFormat = trimmedSyncKey.length >= MIN_PASSPHRASE_LEN && trimmedSyncKey.length <= MAX_PASSPHRASE_LEN;
    const [ipHash, keyHash] = await Promise.all([
      getClientIpHash(request),
      hasValidKeyFormat ? sha256Hex(trimmedSyncKey) : Promise.resolve(""),
    ]);

    maybeCleanupRateLimits(db, context, nowMs);
    maybeCleanupInteractions(db, context, nowMs);

    const ipBucket = `ai:ip:${ipHash}`;
    const ipExpiresAtMs = nowMs + MINUTE_WINDOW_MS;
    const authFailBucket = `ai:authfail:${ipHash}`;

    let ipRate;
    let authFailLock;
    let prefetchedAccount = null;
    let hasPrefetchedAccount = false;

    if (db && typeof db.batch === "function") {
      try {
        const preflightQueries = [
          prepareConsumeRateLimit(db, ipBucket, ipExpiresAtMs, nowMs),
          preparePeekRateLimit(db, authFailBucket),
        ];
        if (keyHash) {
          preflightQueries.push(prepareGetPassphraseAccount(db, keyHash));
        }
        const preflightResults = await db.batch(preflightQueries);
        ipRate = parseConsumeRateLimitRow(preflightResults[0]?.results?.[0], ipRpmLimit, ipExpiresAtMs, nowMs);
        authFailLock = parsePeekRateLimitRow(preflightResults[1]?.results?.[0], authFailLimit, nowMs);
        if (keyHash) {
          prefetchedAccount = preflightResults[2]?.results?.[0] || null;
          hasPrefetchedAccount = true;
        }
      } catch (err) {
        if (!isMissingTableError(err)) throw err;
        ipRate = await consumeRateLimit(db, ipBucket, ipRpmLimit, ipExpiresAtMs, nowMs);
        authFailLock = await peekRateLimit(db, authFailBucket, authFailLimit, nowMs);
      }
    } else {
      ipRate = await consumeRateLimit(db, ipBucket, ipRpmLimit, ipExpiresAtMs, nowMs);
      authFailLock = await peekRateLimit(db, authFailBucket, authFailLimit, nowMs);
    }

    if (!ipRate.allowed) {
      return jsonResponse({
        error: `当前 IP 请求过于频繁，请 ${ipRate.retryAfterSec} 秒后再试`,
        code: "rate_limited",
        retryAfter: ipRate.retryAfterSec,
      }, 429, request, { "Retry-After": String(ipRate.retryAfterSec) });
    }

    if (!authFailLock.allowed) {
      return jsonResponse({
        error: `口令校验失败次数过多，请 ${authFailLock.retryAfterSec} 秒后再试`,
        code: "rate_limited",
        retryAfter: authFailLock.retryAfterSec,
      }, 429, request, { "Retry-After": String(authFailLock.retryAfterSec) });
    }

    const auth = await authorizeRequest(request, env, {
      hex: keyHash,
      hasAccount: hasPrefetchedAccount,
      account: prefetchedAccount,
    });
    if (!auth.ok) {
      if (auth.errorResponse) return auth.errorResponse;
      if (auth.deniedAi && auth.code === "ai_disabled") {
        const activityTask = recordActivity(db, context, {
          keyHash: auth.hex,
          action: "ai_denied",
          course: "",
          detail: { code: auth.code },
          ipHash,
        });
        if (!(context && typeof context.waitUntil === "function")) {
          await activityTask;
        }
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

    const userDailyLimit = (auth.account && Number(auth.account.ai_daily_limit) > 0)
      ? Math.floor(Number(auth.account.ai_daily_limit))
      : defaultUserDailyLimit;

    apiKey = typeof env?.GEMINI_API_KEY === "string" ? env.GEMINI_API_KEY.trim() : "";
    if (!apiKey) {
      return jsonResponse({
        error: "尚未在 Cloudflare Pages 配置 GEMINI_API_KEY 密钥，请前往 Cloudflare Dashboard 添加后重新部署",
        code: "missing_api_key",
      }, 503, request);
    }

    const parsed = await readJsonBody(request, MAX_BODY_BYTES);
    if (!parsed.ok) {
      if (parsed.code === "payload_too_large") {
        return jsonResponse({ error: "请求内容超出 4 MB 上限，请减少或压缩图片后重试" }, 413, request);
      }
      return jsonResponse({ error: "JSON 请求格式无效" }, 400, request);
    }
    const body = parsed.data;

    const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt) return jsonResponse({ error: "请输入你想提问的内容" }, 400, request);
    if (prompt.length > MAX_PROMPT_CHARS) {
      return jsonResponse({ error: `单次提问请控制在 ${MAX_PROMPT_CHARS} 字以内` }, 400, request);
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

    const prevIdRaw = typeof body?.previousInteractionId === "string" ? body.previousInteractionId.trim() : "";
    if (prevIdRaw && !SAFE_ID_RE.test(prevIdRaw)) {
      return jsonResponse({
        error: "无效或无权续接该对话，请清空对话后重新提问",
        code: "invalid_interaction",
      }, 403, request);
    }

    const course = COURSE_ID_SET.has(body?.course) ? body.course : "biochem";
    const language = body?.language === "en" || body?.language === "both" ? body.language : "zh";
    const spoilerFree = body?.spoilerFree === true;
    const question = body?.question && typeof body.question === "object" ? body.question : null;

    if (!prevIdRaw && !question) {
      return jsonResponse({ error: "缺少当前题目上下文信息" }, 400, request);
    }

    const rpmBucket = `ai:rpm:${auth.hex}`;
    const rpmExpiresAtMs = nowMs + MINUTE_WINDOW_MS;
    const dayBucket = `ai:day:${auth.hex}:${getUtcDateKey(nowMs)}`;
    const dayExpiresAtMs = getNextUtcMidnightMs(nowMs);

    const runSequentialPostAuthChecks = async () => {
      const owned = prevIdRaw ? await verifyInteractionOwner(db, prevIdRaw, auth.hex) : true;
      if (!owned) {
        return { owned: false, userRpm: null, userDay: null };
      }
      const userRpm = await consumeRateLimit(db, rpmBucket, userRpmLimit, rpmExpiresAtMs, nowMs);
      if (!userRpm.allowed) {
        return { owned: true, userRpm, userDay: null };
      }
      const userDay = await consumeRateLimit(db, dayBucket, userDailyLimit, dayExpiresAtMs, nowMs);
      return { owned: true, userRpm, userDay };
    };

    const runPostAuthChecks = async () => {
      if (db && typeof db.batch === "function") {
        try {
          if (prevIdRaw) {
            const batchResults = await db.batch([
              prepareVerifyInteractionOwner(db, prevIdRaw),
              prepareConsumeRateLimitIfOwned(db, rpmBucket, rpmExpiresAtMs, nowMs, prevIdRaw, auth.hex),
              prepareConsumeDayRateLimitGated(
                db,
                dayBucket,
                dayExpiresAtMs,
                nowMs,
                rpmBucket,
                userRpmLimit,
                prevIdRaw,
                auth.hex
              ),
            ]);
            const ownerRow = batchResults[0]?.results?.[0];
            if (!ownerRow || ownerRow.key_hash !== auth.hex) {
              return { owned: false, userRpm: null, userDay: null };
            }
            const userRpm = parseConsumeRateLimitRow(batchResults[1]?.results?.[0], userRpmLimit, rpmExpiresAtMs, nowMs);
            if (!userRpm.allowed) {
              return { owned: true, userRpm, userDay: null };
            }
            const userDay = parseConsumeRateLimitRow(batchResults[2]?.results?.[0], userDailyLimit, dayExpiresAtMs, nowMs);
            return { owned: true, userRpm, userDay };
          }
          const batchResults = await db.batch([
            prepareConsumeRateLimit(db, rpmBucket, rpmExpiresAtMs, nowMs),
            prepareConsumeDayRateLimitGated(db, dayBucket, dayExpiresAtMs, nowMs, rpmBucket, userRpmLimit),
          ]);
          const userRpm = parseConsumeRateLimitRow(batchResults[0]?.results?.[0], userRpmLimit, rpmExpiresAtMs, nowMs);
          if (!userRpm.allowed) {
            return { owned: true, userRpm, userDay: null };
          }
          const userDay = parseConsumeRateLimitRow(batchResults[1]?.results?.[0], userDailyLimit, dayExpiresAtMs, nowMs);
          return { owned: true, userRpm, userDay };
        } catch (err) {
          if (!isMissingTableError(err)) throw err;
          return runSequentialPostAuthChecks();
        }
      }
      return runSequentialPostAuthChecks();
    };

    const postAuth = await runPostAuthChecks();

    if (!postAuth.owned) {
      return jsonResponse({
        error: "无效或无权续接该对话，请清空对话后重新提问",
        code: "invalid_interaction",
      }, 403, request);
    }
    const previousInteractionId = prevIdRaw;
    const { userRpm, userDay } = postAuth;

    if (!userRpm.allowed) {
      return jsonResponse({
        error: `提问过于频繁（每分钟最多 ${userRpmLimit} 次），请 ${userRpm.retryAfterSec} 秒后再试`,
        code: "rate_limited",
        retryAfter: userRpm.retryAfterSec,
      }, 429, request, {
        "Retry-After": String(userRpm.retryAfterSec),
        "X-RateLimit-Limit-Minute": String(userRpmLimit),
        "X-RateLimit-Remaining-Minute": "0",
      });
    }

    if (!userDay.allowed) {
      return jsonResponse({
        error: `今日 AI 助教提问次数已达上限（${userDailyLimit} 次/天），请明天再试`,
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

    const shouldLoadAssets = Boolean((!previousInteractionId || body?.includePageImages === true) && question);
    const assetImages = shouldLoadAssets
      ? await resolveAssetImages(question.assetImages, request, env)
      : [];
    const userAttachments = validateAttachments(body?.attachments);
    const allImages = [...assetImages, ...userAttachments];

    let textInput = "";
    if (!previousInteractionId || body?.includeQuestionContext === true) {
      const ctxBlock = formatQuestionContext(question, spoilerFree, allImages.length);
      textInput = ctxBlock ? `${ctxBlock}\n\n【学生提问】\n${prompt}` : prompt;
    } else {
      textInput = prompt;
    }

    const input = allImages.length
      ? [{ type: "text", text: textInput }, ...allImages]
      : textInput;

    const thinkingLevel = requestedModel === "gemini-3.5-flash-lite"
      ? "low"
      : requestedModel === "gemini-4-neon"
        ? "high"
        : "medium";
    const defaultMaxTokens = requestedModel === "gemini-4-neon" ? 32768 : 16384;
    const rawEnvMaxTokens = Number(env?.AI_MAX_OUTPUT_TOKENS);
    const maxOutputTokens = Number.isFinite(rawEnvMaxTokens) && rawEnvMaxTokens > 0
      ? Math.min(65536, Math.max(1024, Math.floor(rawEnvMaxTokens)))
      : defaultMaxTokens;

    const payload = {
      model: requestedModel,
      input,
      system_instruction: buildSystemInstruction({ course, language, spoilerFree }),
      generation_config: {
        max_output_tokens: maxOutputTokens,
        thinking_level: thinkingLevel,
      },
      stream: true,
      store: true,
      ...(previousInteractionId ? { previous_interaction_id: previousInteractionId } : {}),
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
      logError("gemini_upstream_error", errText.slice(0, 400), {
        status: upstream.status,
        model: requestedModel,
      }, apiKey);
      return jsonResponse(
        { error: mapUpstreamError(upstream.status, errText, apiKey) },
        upstream.status >= 500 ? 502 : upstream.status,
        request
      );
    }

    if (!upstream.body) {
      return jsonResponse({ error: "Gemini 未返回有效的流式响应" }, 502, request);
    }

    const { readable, writable } = new TransformStream();
    const writer = writable.getWriter();
    const encoder = new TextEncoder();

    const pump = (async () => {
      const reader = upstream.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let currentEvent = "";
      let interactionId = previousInteractionId || "";
      let finalUsage = null;
      let finalStatus = "";
      let sentMeta = false;
      let streamClosed = false;
      const recordedInteractionIds = new Set();
      const pendingInteractionWrites = [];

      const ensureInteractionRecorded = id => {
        if (!id || !SAFE_ID_RE.test(id) || recordedInteractionIds.has(id)) return;
        recordedInteractionIds.add(id);
        const writePromise = recordInteractionOwner(db, id, auth.hex, Date.now());
        pendingInteractionWrites.push(writePromise);
        if (context && typeof context.waitUntil === "function") {
          context.waitUntil(writePromise);
        }
      };

      const emit = async (event, data) => {
        if (streamClosed) return;
        await writer.write(encoder.encode(formatSseEvent(event, data)));
      };

      const heartbeatTimer = setInterval(() => {
        if (streamClosed) return;
        writer.write(encoder.encode(": keep-alive\n\n")).catch(() => {});
      }, 12_000);
      if (heartbeatTimer && typeof heartbeatTimer.unref === "function") {
        heartbeatTimer.unref();
      }

      const processBlock = async block => {
        const lines = block.split(/\r?\n/);
        let evName = "";
        const dataLines = [];
        for (const line of lines) {
          if (line.startsWith("event:")) {
            evName = line.slice(6).trim();
          } else if (line.startsWith("data:")) {
            dataLines.push(line.slice(5).trimStart());
          }
        }
        const rawData = dataLines.join("\n").trim();
        if (!rawData || rawData === "[DONE]") return;

        let parsed;
        try {
          parsed = JSON.parse(rawData);
        } catch {
          return;
        }

        const eventType = parsed.event_type || evName || currentEvent;
        if (eventType === "interaction.created") {
          interactionId = parsed.interaction?.id || parsed.id || interactionId;
          ensureInteractionRecorded(interactionId);
          if (!sentMeta) {
            sentMeta = true;
            await emit("meta", {
              interactionId,
              model: requestedModel,
              attachedImages: allImages.length,
              assetImages: assetImages.length,
              userImages: userAttachments.length,
            });
          }
        } else if (eventType === "step.delta") {
          const delta = parsed.delta;
          if (delta && delta.type === "text" && typeof delta.text === "string" && delta.text) {
            if (!sentMeta) {
              sentMeta = true;
              await emit("meta", {
                interactionId,
                model: requestedModel,
                attachedImages: allImages.length,
                assetImages: assetImages.length,
                userImages: userAttachments.length,
              });
            }
            await emit("delta", { text: delta.text });
          }
        } else if (eventType === "interaction.status_update") {
          if (parsed.status) finalStatus = String(parsed.status);
        } else if (eventType === "interaction.completed" || eventType === "interaction.incomplete") {
          interactionId = parsed.interaction?.id || parsed.id || interactionId;
          ensureInteractionRecorded(interactionId);
          finalUsage = parsed.interaction?.usage || parsed.usage || finalUsage;
          finalStatus = parsed.interaction?.status || parsed.status || (eventType === "interaction.incomplete" ? "incomplete" : "completed");
        } else if (eventType === "error" || eventType === "interaction.error" || eventType === "interaction.failed") {
          const rawMsg = parsed.error?.message || parsed.interaction?.error?.message || "生成过程中断，请重试";
          const msg = scrubSecret(rawMsg, apiKey);
          finalStatus = "failed";
          await emit("error", { error: msg });
        }
      };

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split(/\r?\n\r?\n/);
          buffer = blocks.pop() || "";
          for (const block of blocks) {
            if (block.trim()) await processBlock(block);
          }
        }
        buffer += decoder.decode();
        if (buffer.trim()) await processBlock(buffer);
        const resolvedStatus = finalStatus || "completed";
        ensureInteractionRecorded(interactionId);
        if (pendingInteractionWrites.length) {
          await Promise.allSettled(pendingInteractionWrites);
        }
        await emit("done", {
          interactionId,
          usage: finalUsage,
          status: resolvedStatus,
          truncated: resolvedStatus === "incomplete",
        });
        recordActivity(db, context, {
          keyHash: auth.hex,
          action: "ai_ask",
          course,
          detail: {
            model: requestedModel,
            chapter: question?.chapter ?? null,
            num: question?.num ?? null,
            prompt: prompt.slice(0, 80),
            tokens: Number(finalUsage?.total_tokens || 0),
            status: resolvedStatus,
          },
          ipHash,
          touchField: "last_ai_at",
          addAiReq: 1,
          addAiTokens: Number(finalUsage?.total_tokens || 0),
        });
      } catch (err) {
        logError("gemini_stream_error", err, { model: requestedModel }, apiKey);
        try {
          await emit("error", { error: "流式传输中断，请稍后重试" });
        } catch {}
      } finally {
        streamClosed = true;
        clearInterval(heartbeatTimer);
        try { await writer.close(); } catch {}
      }
    })();

    if (context && typeof context.waitUntil === "function") {
      context.waitUntil(pump);
    }

    return new Response(readable, {
      status: 200,
      headers: buildResponseHeaders(request, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no",
        "X-RateLimit-Limit-Minute": String(userRpmLimit),
        "X-RateLimit-Remaining-Minute": String(userRpm.remaining),
        "X-RateLimit-Limit-Day": String(userDailyLimit),
        "X-RateLimit-Remaining-Day": String(userDay.remaining),
      }),
    });
  } catch (err) {
    logError("ai_handler_failed", err, undefined, apiKey);
    const status = err?.status === 503 ? 503 : 500;
    return jsonResponse({
      error: "AI 助教服务暂不可用，请稍后重试",
      ...(err?.code ? { code: err.code } : {}),
    }, status, request);
  }
}
