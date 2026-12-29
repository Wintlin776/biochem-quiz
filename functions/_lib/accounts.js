// Shared account authorization, security headers, rate-limit helpers,
// and lightweight activity logging for Cloudflare Pages Functions.

const ALLOWED_PREVIEW_HOST_RE = /^[a-z0-9-]+\.biochem-quiz-alo\.pages\.dev$/i;
const LOCAL_DEV_ORIGIN_RE = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i;
const SAFE_HEX_RE = /^[0-9a-f]{64}$/;
const UNMISTAKABLE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

// Member passphrases have no total cap; only a single batch-create request is bounded.
export const MAX_BATCH_CREATE = 50;
export const MIN_PASSPHRASE_LEN = 6;
export const MAX_PASSPHRASE_LEN = 128;
export const LOG_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const LEGACY_KV_NAMESPACE = "sync";
export const COURSE_SYNC_NAMESPACES = Object.freeze({
  biochem: LEGACY_KV_NAMESPACE,
  histology: "histology",
  immunology: "immunology",
  mayuan: "mayuan",
  anatomy: "anatomy",
});
export const COURSE_IDS = Object.freeze(Object.keys(COURSE_SYNC_NAMESPACES));
export const COURSE_ID_SET = new Set(COURSE_IDS);
const SYNC_NAMESPACE_LIST = Object.freeze(Object.values(COURSE_SYNC_NAMESPACES));

export function syncOwnersForHash(keyHash) {
  return SYNC_NAMESPACE_LIST.map(ns => `${ns}:v1:${keyHash}`);
}

export function isTruthyFlag(val) {
  const v = String(val ?? "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes" || v === "on";
}

export function parsePositiveInt(val, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  const floored = Math.floor(n);
  return floored > 0 ? floored : fallback;
}

export async function sha256Hex(str) {
  const encoded = new TextEncoder().encode(String(str));
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}

export function maskPassphrase(raw) {
  const s = String(raw || "").trim();
  if (!s) return "****";
  if (s.length >= 8) {
    return `${s.slice(0, 2)}****${s.slice(-2)}`;
  }
  return `****${s.slice(-2)}`;
}

export function generateReadablePassphrase() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const pick = b => UNMISTAKABLE_ALPHABET[b % UNMISTAKABLE_ALPHABET.length];
  const chars = Array.from(bytes, pick);
  return `med-${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}-${chars.slice(8, 12).join("")}`;
}

export function isValidKeyHash(hex) {
  return typeof hex === "string" && SAFE_HEX_RE.test(hex);
}

export function getUtcDateKey(nowMs = Date.now()) {
  const d = new Date(nowMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export async function getClientIpHash(request) {
  const cfIp = request?.headers?.get?.("CF-Connecting-IP");
  const xff = request?.headers?.get?.("X-Forwarded-For");
  const ip = (cfIp && cfIp.trim())
    || (xff && xff.split(",")[0].trim())
    || "local";
  return (await sha256Hex(ip)).slice(0, 24);
}

export function isAllowedOrigin(origin, requestUrl) {
  if (!origin || typeof origin !== "string") return false;
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  let requestOrigin = null;
  if (requestUrl) {
    try {
      requestOrigin = new URL(requestUrl).origin;
      if (parsed.origin === requestOrigin) return true;
    } catch {}
  }
  if (parsed.origin === "https://biochem-quiz-alo.pages.dev") return true;
  if (parsed.protocol === "https:" && ALLOWED_PREVIEW_HOST_RE.test(parsed.hostname) && !parsed.port) {
    return true;
  }
  if (requestOrigin && LOCAL_DEV_ORIGIN_RE.test(requestOrigin) && LOCAL_DEV_ORIGIN_RE.test(parsed.origin)) {
    return true;
  }
  return false;
}

export function buildSecurityHeaders(request, methods = "GET, POST, OPTIONS", extraHeaders = {}) {
  const headers = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
    "Vary": "Origin",
    "Access-Control-Allow-Methods": methods,
    "Access-Control-Allow-Headers": "Content-Type, X-Sync-Key",
    "Access-Control-Expose-Headers": "Retry-After",
    ...extraHeaders,
  };
  const origin = request?.headers?.get?.("Origin");
  if (origin && isAllowedOrigin(origin, request?.url)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

export function jsonWithSecurity(payload, status = 200, request = null, methods = "GET, POST, OPTIONS", extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: buildSecurityHeaders(request, methods, {
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders,
    }),
  });
}

export function createOptionsHandler(methods = "GET, POST, OPTIONS", extraHeaders = {}) {
  return async function onRequestOptions(context) {
    return new Response(null, {
      status: 204,
      headers: buildSecurityHeaders(context?.request, methods, extraHeaders),
    });
  };
}

export function checkAllowedOrigin(request, methods = "GET, POST, OPTIONS", extraHeaders = {}) {
  const origin = request?.headers?.get?.("Origin");
  if (origin && !isAllowedOrigin(origin, request?.url)) {
    return jsonWithSecurity(
      { error: "不允许的跨域请求来源", code: "forbidden_origin" },
      403,
      request,
      methods,
      extraHeaders
    );
  }
  return null;
}

export function requireSyncDb(env, request, methods = "GET, POST, OPTIONS", extraHeaders = {}) {
  if (!env?.SYNC_DB) {
    return jsonWithSecurity(
      { error: "尚未绑定 D1 数据库 SYNC_DB" },
      503,
      request,
      methods,
      extraHeaders
    );
  }
  return null;
}

export function logError(event, err, extra = null) {
  console.error(JSON.stringify({
    level: "error",
    event,
    message: String(err?.message || err),
    ...(extra && typeof extra === "object" ? extra : {}),
    ts: new Date().toISOString(),
  }));
}

export async function readJsonBody(request, maxBytes) {
  const limit = parsePositiveInt(maxBytes, 8 * 1024);
  const tooLarge = () => ({
    ok: false,
    status: 413,
    error: "请求体过大，请精简后重试",
    code: "payload_too_large",
  });
  const invalidJson = () => ({
    ok: false,
    status: 400,
    error: "JSON 请求格式无效",
    code: "invalid_json",
  });

  const contentLengthHeader = request?.headers?.get?.("Content-Length");
  if (typeof contentLengthHeader === "string") {
    const trimmed = contentLengthHeader.trim();
    if (/^\d+$/.test(trimmed) && Number(trimmed) > limit) {
      return tooLarge();
    }
  }

  let rawText = "";
  if (request?.body && typeof request.body.getReader === "function") {
    const reader = request.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = ArrayBuffer.isView(value)
          ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
          : value instanceof ArrayBuffer
            ? new Uint8Array(value)
            : new TextEncoder().encode(String(value));
        totalBytes += chunk.byteLength;
        if (totalBytes > limit) {
          try { await reader.cancel(); } catch {}
          return tooLarge();
        }
        rawText += decoder.decode(chunk, { stream: true });
      }
      rawText += decoder.decode();
    } catch {
      return invalidJson();
    } finally {
      try { reader.releaseLock(); } catch {}
    }
  } else if (request?.body === null) {
    rawText = "";
  } else if (typeof request?.text === "function") {
    try {
      rawText = await request.text();
    } catch {
      return invalidJson();
    }
    if (new TextEncoder().encode(rawText).byteLength > limit) {
      return tooLarge();
    }
  }

  try {
    return { ok: true, data: JSON.parse(rawText) };
  } catch {
    return invalidJson();
  }
}

const CREATE_RATE_LIMITS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS rate_limits (
    bucket TEXT PRIMARY KEY,
    count INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )
`;
const CREATE_RATE_LIMITS_INDEX_SQL =
  "CREATE INDEX IF NOT EXISTS rate_limits_expires ON rate_limits(expires_at)";

export function isMissingTableError(err) {
  return /no such table/i.test(String(err?.message || err || ""));
}

export function isMissingColumnError(err) {
  return /no such column/i.test(String(err?.message || err || ""));
}

async function runDdl(db, sql) {
  const stmt = db.prepare(sql);
  if (typeof stmt.run === "function") {
    return stmt.run();
  }
  return stmt.bind().run();
}

export async function ensureSyncRecordCountColumn(db) {
  try {
    await runDdl(db, "ALTER TABLE sync_users ADD COLUMN record_count INTEGER NOT NULL DEFAULT 0");
  } catch (err) {
    if (!/duplicate column name/i.test(String(err?.message || err || ""))) {
      return false;
    }
  }
  try {
    await runDdl(
      db,
      `UPDATE sync_users
       SET record_count = (
         SELECT COUNT(*) FROM sync_records WHERE sync_records.owner = sync_users.owner
       )`
    );
  } catch {
    return false;
  }
  try {
    await runDdl(
      db,
      "CREATE INDEX IF NOT EXISTS activity_logs_action ON activity_logs(action, created_at DESC)"
    );
  } catch {}
  return true;
}

export async function ensureRateLimitsTable(db) {
  await runDdl(db, CREATE_RATE_LIMITS_TABLE_SQL);
  await runDdl(db, CREATE_RATE_LIMITS_INDEX_SQL);
}

function makeRateLimitUnavailableError(cause) {
  const err = new Error("Rate limit storage unavailable");
  err.status = 503;
  err.code = "rate_limit_unavailable";
  err.cause = cause;
  return err;
}

async function runRateLimitQuery(db, op, fn) {
  try {
    return await fn();
  } catch (err) {
    if (isMissingTableError(err)) {
      try {
        await ensureRateLimitsTable(db);
        return await fn();
      } catch (retryErr) {
        logError("rate_limit_table_init_failed", retryErr, { op });
        throw makeRateLimitUnavailableError(retryErr);
      }
    }
    logError("rate_limit_query_failed", err, { op });
    throw makeRateLimitUnavailableError(err);
  }
}

export function preparePeekRateLimit(db, bucket) {
  return db.prepare(
    "SELECT count, expires_at FROM rate_limits WHERE bucket = ? LIMIT 1"
  ).bind(bucket);
}

export function parsePeekRateLimitRow(row, limit, nowMs) {
  if (!row || Number(row.expires_at) <= nowMs) {
    return { allowed: true, count: 0, remaining: limit, retryAfterSec: 0 };
  }
  const count = Number(row.count || 0);
  const expiresAt = Number(row.expires_at);
  return {
    allowed: count < limit,
    count,
    remaining: Math.max(0, limit - count),
    retryAfterSec: Math.max(1, Math.ceil((expiresAt - nowMs) / 1000)),
  };
}

export async function peekRateLimit(db, bucket, limit, nowMs) {
  if (!db) return { allowed: true, count: 0, remaining: limit, retryAfterSec: 0 };
  const row = await runRateLimitQuery(db, "peek", () =>
    preparePeekRateLimit(db, bucket).first()
  );
  return parsePeekRateLimitRow(row, limit, nowMs);
}

export function prepareConsumeRateLimit(db, bucket, expiresAtMs, nowMs) {
  return db.prepare(
    `INSERT INTO rate_limits(bucket, count, expires_at)
     VALUES(?, 1, ?)
     ON CONFLICT(bucket) DO UPDATE SET
       count = CASE WHEN rate_limits.expires_at <= ? THEN 1 ELSE rate_limits.count + 1 END,
       expires_at = CASE WHEN rate_limits.expires_at <= ? THEN ? ELSE rate_limits.expires_at END
     RETURNING count, expires_at`
  ).bind(bucket, expiresAtMs, nowMs, nowMs, expiresAtMs);
}

export function parseConsumeRateLimitRow(row, limit, expiresAtMs, nowMs) {
  const count = Number(row?.count || 1);
  const expiresAt = Number(row?.expires_at || expiresAtMs);
  return {
    allowed: count <= limit,
    count,
    remaining: Math.max(0, limit - count),
    retryAfterSec: Math.max(1, Math.ceil((expiresAt - nowMs) / 1000)),
  };
}

export async function consumeRateLimit(db, bucket, limit, expiresAtMs, nowMs) {
  if (!db) return { allowed: true, count: 1, remaining: Math.max(0, limit - 1), retryAfterSec: 0 };
  const row = await runRateLimitQuery(db, "consume", () =>
    prepareConsumeRateLimit(db, bucket, expiresAtMs, nowMs).first()
  );
  return parseConsumeRateLimitRow(row, limit, expiresAtMs, nowMs);
}

export function prepareGetPassphraseAccount(db, keyHash) {
  return db.prepare(
    `SELECT key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
            ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total,
            last_seen_at, last_ai_at, last_sync_at, created_at, updated_at
     FROM passphrase_accounts
     WHERE key_hash = ?
     LIMIT 1`
  ).bind(keyHash);
}

export async function getPassphraseAccount(db, keyHash) {
  if (!db || !keyHash) return null;
  try {
    const row = await prepareGetPassphraseAccount(db, keyHash).first();
    return row || null;
  } catch (err) {
    if (isMissingTableError(err)) {
      return null;
    }
    throw err;
  }
}

const DEFAULT_PREFLIGHT_IP_WINDOW_MS = 60_000;
const DEFAULT_PREFLIGHT_AUTH_FAIL_WINDOW_MS = 600_000;

export async function runAuthPreflight({
  request,
  db,
  nowMs = Date.now(),
  ipBucketPrefix,
  authFailBucketPrefix,
  ipRpmLimit,
  authFailLimit,
  ipWindowMs = DEFAULT_PREFLIGHT_IP_WINDOW_MS,
  authFailWindowMs = DEFAULT_PREFLIGHT_AUTH_FAIL_WINDOW_MS,
  methods = "GET, POST, OPTIONS",
  extraHeaders = {},
  ipLimitMessage = retryAfterSec => `请求过于频繁，请 ${retryAfterSec} 秒后再试`,
  authFailMessage = retryAfterSec => `口令校验失败次数过多，请 ${retryAfterSec} 秒后再试`,
  includeRetryAfterBody = false,
  extraBatchQueries = null,
  onMissingColumn = null,
}) {
  const rawKey = request?.headers?.get?.("X-Sync-Key");
  const trimmedKey = typeof rawKey === "string" ? rawKey.trim() : "";
  const hasValidKeyFormat =
    trimmedKey.length >= MIN_PASSPHRASE_LEN && trimmedKey.length <= MAX_PASSPHRASE_LEN;
  const [ipHash, keyHash] = await Promise.all([
    getClientIpHash(request),
    hasValidKeyFormat ? sha256Hex(trimmedKey) : Promise.resolve(""),
  ]);

  const ipBucket = `${ipBucketPrefix}:${ipHash}`;
  const ipExpiresAtMs = nowMs + ipWindowMs;
  const failBucket = `${authFailBucketPrefix}:${ipHash}`;

  let ipRate;
  let failLock;
  let account = null;
  let hasPrefetchedAccount = false;
  let extraResults = [];

  if (db && typeof db.batch === "function") {
    try {
      const preflightQueries = [
        prepareConsumeRateLimit(db, ipBucket, ipExpiresAtMs, nowMs),
        preparePeekRateLimit(db, failBucket),
      ];
      if (keyHash) {
        preflightQueries.push(prepareGetPassphraseAccount(db, keyHash));
      }
      const baseQueryCount = preflightQueries.length;
      const extraQueries = typeof extraBatchQueries === "function"
        ? (extraBatchQueries({ db, ipHash, keyHash, hasValidKeyFormat, nowMs }) || [])
        : Array.isArray(extraBatchQueries)
          ? extraBatchQueries
          : [];
      if (extraQueries.length > 0) {
        preflightQueries.push(...extraQueries);
      }
      const preflightResults = await db.batch(preflightQueries);
      ipRate = parseConsumeRateLimitRow(preflightResults[0]?.results?.[0], ipRpmLimit, ipExpiresAtMs, nowMs);
      failLock = parsePeekRateLimitRow(preflightResults[1]?.results?.[0], authFailLimit, nowMs);
      if (keyHash) {
        account = preflightResults[2]?.results?.[0] || null;
        hasPrefetchedAccount = true;
      }
      if (extraQueries.length > 0) {
        extraResults = preflightResults.slice(baseQueryCount);
      }
    } catch (err) {
      if (typeof onMissingColumn === "function" && isMissingColumnError(err)) {
        await onMissingColumn(err);
      } else if (!isMissingTableError(err)) {
        throw err;
      }
      ipRate = await consumeRateLimit(db, ipBucket, ipRpmLimit, ipExpiresAtMs, nowMs);
      failLock = await peekRateLimit(db, failBucket, authFailLimit, nowMs);
    }
  } else {
    ipRate = await consumeRateLimit(db, ipBucket, ipRpmLimit, ipExpiresAtMs, nowMs);
    failLock = await peekRateLimit(db, failBucket, authFailLimit, nowMs);
  }

  const buildRateLimitResponse = (message, retryAfterSec) => jsonWithSecurity(
    {
      error: message,
      code: "rate_limited",
      ...(includeRetryAfterBody ? { retryAfter: retryAfterSec } : {}),
    },
    429,
    request,
    methods,
    {
      ...extraHeaders,
      "Retry-After": String(retryAfterSec),
    }
  );

  if (!ipRate.allowed) {
    return {
      errorResponse: buildRateLimitResponse(
        typeof ipLimitMessage === "function" ? ipLimitMessage(ipRate.retryAfterSec) : ipLimitMessage,
        ipRate.retryAfterSec
      ),
    };
  }

  if (!failLock.allowed) {
    return {
      errorResponse: buildRateLimitResponse(
        typeof authFailMessage === "function" ? authFailMessage(failLock.retryAfterSec) : authFailMessage,
        failLock.retryAfterSec
      ),
    };
  }

  const noteAuthFailure = () => consumeRateLimit(
    db,
    failBucket,
    authFailLimit,
    nowMs + authFailWindowMs,
    nowMs
  );

  return {
    errorResponse: null,
    ipHash,
    keyHash,
    hasValidKeyFormat,
    account,
    hasPrefetchedAccount,
    extraResults,
    nowMs,
    noteAuthFailure,
  };
}

export async function hasLegacySyncProfile(
  env,
  keyHash,
  { includeKv = true, ignoreMissingTable = false } = {}
) {
  if (!env || !keyHash) return false;
  if (env.SYNC_DB) {
    const owners = syncOwnersForHash(keyHash);
    if (owners.length > 0) {
      const placeholders = owners.map(() => "?").join(", ");
      try {
        const row = await env.SYNC_DB.prepare(
          `SELECT 1 AS ok FROM sync_users WHERE owner IN (${placeholders}) LIMIT 1`
        ).bind(...owners).first();
        if (row) return true;
      } catch (err) {
        if (!ignoreMissingTable || !isMissingTableError(err)) {
          throw err;
        }
      }
    }
  }
  if (includeKv && env.SYNC_KV) {
    const legacy = await env.SYNC_KV.get(`${LEGACY_KV_NAMESPACE}:v1:${keyHash}`, "text");
    if (legacy) return true;
  }
  return false;
}

export function isAdminAccount(env, account, keyHash) {
  if (account && Number(account.is_admin) === 1 && account.status === "active") {
    return true;
  }
  const envAdminHash = typeof env?.ADMIN_PASSPHRASE_HASH === "string"
    ? env.ADMIN_PASSPHRASE_HASH.trim().toLowerCase()
    : "";
  return !!(envAdminHash && keyHash && envAdminHash === keyHash.toLowerCase());
}

export function serializeAccount(row, extras = {}) {
  if (!row) return null;
  const courseDoneCounts = Object.fromEntries(
    COURSE_IDS.map(course => [`${course}Done`, Number(extras[`${course}Done`] || 0)])
  );
  return {
    keyHash: row.key_hash,
    label: row.label,
    keyHint: row.key_hint || "",
    status: row.status,
    isAdmin: Number(row.is_admin) === 1,
    syncEnabled: Number(row.sync_enabled) === 1,
    aiEnabled: Number(row.ai_enabled) === 1,
    aiDailyLimit: row.ai_daily_limit === null || row.ai_daily_limit === undefined
      ? null
      : Number(row.ai_daily_limit),
    aiRequestsTotal: Number(row.ai_requests_total || 0),
    aiTokensTotal: Number(row.ai_tokens_total || 0),
    syncPushesTotal: Number(row.sync_pushes_total || 0),
    lastSeenAt: Number(row.last_seen_at || 0),
    lastAiAt: Number(row.last_ai_at || 0),
    lastSyncAt: Number(row.last_sync_at || 0),
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
    ...courseDoneCounts,
    todayAiCount: Number(extras.todayAiCount || 0),
    ventThumbsDown: Number(extras.ventThumbsDown || 0),
    ventPoop: Number(extras.ventPoop || 0),
    ventByCourse: extras.ventByCourse || {},
  };
}

export function recordActivity(db, context, opts) {
  if (!db || !opts || !opts.keyHash) return Promise.resolve();
  const {
    keyHash,
    action = "",
    course = "",
    detail = {},
    ipHash = "",
    touchField = "",
    addAiTokens = 0,
    addAiReq = 0,
    addSyncPush = 0,
  } = opts;

  const nowMs = Date.now();
  const safeDetail = (() => {
    try {
      const s = JSON.stringify(detail || {});
      return s.length > 1000 ? s.slice(0, 1000) : s;
    } catch {
      return "{}";
    }
  })();

  const deferToBackground = !!(context && typeof context.waitUntil === "function");
  const task = (async () => {
    try {
      if (deferToBackground) {
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      const stmts = [];
      if (action) {
        stmts.push(
          db.prepare(
            `INSERT INTO activity_logs(key_hash, action, course, detail, ip_hash, created_at)
             VALUES(?, ?, ?, ?, ?, ?)`
          ).bind(keyHash, action, course || "", safeDetail, ipHash || "", nowMs)
        );
      }
      const setParts = ["last_seen_at = ?"];
      const binds = [nowMs];
      if (touchField === "last_ai_at") {
        setParts.push("last_ai_at = ?");
        binds.push(nowMs);
      } else if (touchField === "last_sync_at") {
        setParts.push("last_sync_at = ?");
        binds.push(nowMs);
      }
      if (addAiReq > 0) {
        setParts.push("ai_requests_total = ai_requests_total + ?");
        binds.push(Math.floor(addAiReq));
      }
      if (addAiTokens > 0) {
        setParts.push("ai_tokens_total = ai_tokens_total + ?");
        binds.push(Math.floor(addAiTokens));
      }
      if (addSyncPush > 0) {
        setParts.push("sync_pushes_total = sync_pushes_total + ?");
        binds.push(Math.floor(addSyncPush));
      }
      binds.push(keyHash);
      stmts.push(
        db.prepare(
          `UPDATE passphrase_accounts SET ${setParts.join(", ")} WHERE key_hash = ?`
        ).bind(...binds)
      );

      if (Math.random() < 0.02) {
        stmts.push(
          db.prepare(
            "DELETE FROM activity_logs WHERE created_at < ?"
          ).bind(nowMs - LOG_RETENTION_MS)
        );
      }

      if (typeof db.batch === "function") {
        await db.batch(stmts);
      } else {
        for (const stmt of stmts) {
          await stmt.run();
        }
      }
    } catch (err) {
      if (!isMissingTableError(err)) {
        logError("record_activity_failed", err);
      }
    }
  })();

  if (context && typeof context.waitUntil === "function") {
    context.waitUntil(task);
  }
  return task;
}
