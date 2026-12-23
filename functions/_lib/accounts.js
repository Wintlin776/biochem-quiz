// Shared account authorization, security headers, rate-limit helpers,
// and lightweight activity logging for Cloudflare Pages Functions.

const ALLOWED_PREVIEW_HOST_RE = /^[a-z0-9-]+\.biochem-quiz-alo\.pages\.dev$/i;
const LOCAL_DEV_ORIGIN_RE = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i;
const SAFE_HEX_RE = /^[0-9a-f]{64}$/;
const UNMISTAKABLE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

export const DEFAULT_MAX_MEMBER_KEYS = 10;
export const DEFAULT_MAX_JSON_BODY_BYTES = 16 * 1024; // 16 KiB
export const LOG_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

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
  if (requestUrl) {
    try {
      if (parsed.origin === new URL(requestUrl).origin) return true;
    } catch {}
  }
  if (parsed.origin === "https://biochem-quiz-alo.pages.dev") return true;
  if (parsed.protocol === "https:" && ALLOWED_PREVIEW_HOST_RE.test(parsed.hostname) && !parsed.port) {
    return true;
  }
  if (LOCAL_DEV_ORIGIN_RE.test(parsed.origin)) return true;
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

export async function readJsonBody(request, maxBytes = DEFAULT_MAX_JSON_BODY_BYTES, opts = {}) {
  const limit = Number.isFinite(maxBytes) && maxBytes > 0
    ? Math.floor(maxBytes)
    : DEFAULT_MAX_JSON_BODY_BYTES;
  const tooLargeError = opts.tooLargeError || "请求内容过大";
  const invalidJsonError = opts.invalidJsonError || "JSON 请求格式无效";

  const rawContentLength = request?.headers?.get?.("Content-Length");
  if (rawContentLength !== null && rawContentLength !== undefined && rawContentLength.trim() !== "") {
    const contentLength = Number(rawContentLength);
    if (Number.isFinite(contentLength) && contentLength > limit) {
      return { ok: false, status: 413, code: "payload_too_large", error: tooLargeError };
    }
  }

  let text = "";
  if (request?.body && typeof request.body.getReader === "function") {
    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        const chunk = value instanceof Uint8Array
          ? value
          : ArrayBuffer.isView(value)
            ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
            : new Uint8Array(value);
        totalBytes += chunk.byteLength;
        if (totalBytes > limit) {
          try { await reader.cancel(); } catch {}
          return { ok: false, status: 413, code: "payload_too_large", error: tooLargeError };
        }
        text += decoder.decode(chunk, { stream: true });
      }
      text += decoder.decode();
    } finally {
      try { reader.releaseLock(); } catch {}
    }
  } else if (typeof request?.text === "function") {
    text = await request.text();
    if (new TextEncoder().encode(text).byteLength > limit) {
      return { ok: false, status: 413, code: "payload_too_large", error: tooLargeError };
    }
  }

  try {
    return { ok: true, data: JSON.parse(text) };
  } catch {
    return { ok: false, status: 400, error: invalidJsonError };
  }
}

function isMissingTableError(err) {
  return /no such table/i.test(String(err?.message || err || ""));
}

export async function peekRateLimit(db, bucket, limit, nowMs) {
  if (!db) return { allowed: true, count: 0, remaining: limit, retryAfterSec: 0 };
  try {
    const row = await db.prepare(
      "SELECT count, expires_at FROM rate_limits WHERE bucket = ? LIMIT 1"
    ).bind(bucket).first();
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
  } catch (err) {
    if (isMissingTableError(err)) {
      return { allowed: true, count: 0, remaining: limit, retryAfterSec: 0 };
    }
    throw err;
  }
}

export async function consumeRateLimit(db, bucket, limit, expiresAtMs, nowMs) {
  if (!db) return { allowed: true, count: 1, remaining: Math.max(0, limit - 1), retryAfterSec: 0 };
  try {
    const row = await db.prepare(
      `INSERT INTO rate_limits(bucket, count, expires_at)
       VALUES(?, 1, ?)
       ON CONFLICT(bucket) DO UPDATE SET
         count = CASE WHEN rate_limits.expires_at <= ? THEN 1 ELSE rate_limits.count + 1 END,
         expires_at = CASE WHEN rate_limits.expires_at <= ? THEN ? ELSE rate_limits.expires_at END
       RETURNING count, expires_at`
    ).bind(bucket, expiresAtMs, nowMs, nowMs, expiresAtMs).first();
    const count = Number(row?.count || 1);
    const expiresAt = Number(row?.expires_at || expiresAtMs);
    return {
      allowed: count <= limit,
      count,
      remaining: Math.max(0, limit - count),
      retryAfterSec: Math.max(1, Math.ceil((expiresAt - nowMs) / 1000)),
    };
  } catch (err) {
    if (isMissingTableError(err)) {
      return { allowed: true, count: 1, remaining: Math.max(0, limit - 1), retryAfterSec: 0 };
    }
    throw err;
  }
}

export async function getPassphraseAccount(db, keyHash) {
  if (!db || !keyHash) return null;
  try {
    const row = await db.prepare(
      `SELECT key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
              ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total,
              last_seen_at, last_ai_at, last_sync_at, created_at, updated_at
       FROM passphrase_accounts
       WHERE key_hash = ?
       LIMIT 1`
    ).bind(keyHash).first();
    return row || null;
  } catch (err) {
    if (isMissingTableError(err)) {
      return null;
    }
    throw err;
  }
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
    biochemDone: Number(extras.biochemDone || 0),
    histologyDone: Number(extras.histologyDone || 0),
    immunologyDone: Number(extras.immunologyDone || 0),
    mayuanDone: Number(extras.mayuanDone || 0),
    anatomyDone: Number(extras.anatomyDone || 0),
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

  const task = (async () => {
    try {
      if (action) {
        await db.prepare(
          `INSERT INTO activity_logs(key_hash, action, course, detail, ip_hash, created_at)
           VALUES(?, ?, ?, ?, ?, ?)`
        ).bind(keyHash, action, course || "", safeDetail, ipHash || "", nowMs).run();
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
      await db.prepare(
        `UPDATE passphrase_accounts SET ${setParts.join(", ")} WHERE key_hash = ?`
      ).bind(...binds).run();

      if (Math.random() < 0.02) {
        await db.prepare(
          "DELETE FROM activity_logs WHERE created_at < ?"
        ).bind(nowMs - LOG_RETENTION_MS).run();
      }
    } catch (err) {
      if (!isMissingTableError(err)) {
        console.error(JSON.stringify({
          level: "error",
          event: "record_activity_failed",
          message: String(err?.message || err),
          ts: new Date().toISOString(),
        }));
      }
    }
  })();

  if (context && typeof context.waitUntil === "function") {
    context.waitUntil(task);
  }
  return task;
}
