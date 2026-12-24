// Cloudflare Pages Function: /api/passphrase-apply
// Public self-service passphrase application endpoint (creates status='pending' rows
// for admin review). Enforces MAX_MEMBER_KEYS (default 10) and IP rate limiting.

import {
  DEFAULT_MAX_MEMBER_KEYS,
  buildSecurityHeaders,
  consumeRateLimit,
  getClientIpHash,
  hasLegacySyncProfile,
  isAllowedOrigin,
  jsonWithSecurity,
  maskPassphrase,
  parsePositiveInt,
  readJsonBody,
  recordActivity,
  sha256Hex,
} from "../_lib/accounts.js";

const METHODS = "POST, OPTIONS";
const MAX_BODY_BYTES = 8 * 1024; // 8 KB
const DEFAULT_APPLY_PER_HOUR = 1;
const APPLY_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const MIN_KEY_LEN = 6;
const MAX_KEY_LEN = 128;
const DEFAULT_MAX_PENDING = 3;

export async function onRequestOptions(context) {
  return new Response(null, {
    status: 204,
    headers: buildSecurityHeaders(context?.request, METHODS),
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    const origin = request.headers.get("Origin");
    if (origin && !isAllowedOrigin(origin, request.url)) {
      return jsonWithSecurity({ error: "不允许的跨域请求来源", code: "forbidden_origin" }, 403, request, METHODS);
    }
    if (!env?.SYNC_DB) {
      return jsonWithSecurity({ error: "尚未绑定 D1 数据库 SYNC_DB" }, 503, request, METHODS);
    }

    const db = env.SYNC_DB;
    const nowMs = Date.now();
    const ipHash = await getClientIpHash(request);
    const rate = await consumeRateLimit(
      db,
      `apply:ip:${ipHash}`,
      parsePositiveInt(env?.MAX_PENDING_PER_IP,
        parsePositiveInt(env?.APPLY_IP_HOUR_LIMIT, DEFAULT_APPLY_PER_HOUR)),
      nowMs + APPLY_WINDOW_MS,
      nowMs
    );
    if (!rate.allowed) {
      return jsonWithSecurity({
        error: `申请过于频繁，请 ${rate.retryAfterSec} 秒后再试`,
        code: "rate_limited",
        retryAfter: rate.retryAfterSec,
      }, 429, request, METHODS, { "Retry-After": String(rate.retryAfterSec) });
    }

    const parsed = await readJsonBody(request, MAX_BODY_BYTES);
    if (!parsed.ok) {
      return jsonWithSecurity({ error: parsed.error, code: parsed.code }, parsed.status, request, METHODS);
    }
    const body = parsed.data;

    const label = typeof body?.label === "string" ? body.label.trim() : "";
    const passphrase = typeof body?.passphrase === "string" ? body.passphrase.trim() : "";
    if (!label || label.length > 30) {
      return jsonWithSecurity({ error: "请填写 1～30 个字的昵称或备注" }, 400, request, METHODS);
    }
    if (passphrase.length < MIN_KEY_LEN || passphrase.length > MAX_KEY_LEN) {
      return jsonWithSecurity({ error: `口令长度需在 ${MIN_KEY_LEN}～${MAX_KEY_LEN} 个字符之间` }, 400, request, METHODS);
    }

    const memberLimit = parsePositiveInt(env?.MAX_MEMBER_KEYS, DEFAULT_MAX_MEMBER_KEYS);
    const pendingLimit = parsePositiveInt(env?.MAX_PENDING_APPLICATIONS, DEFAULT_MAX_PENDING);
    async function checkCapacity() {
      const countRow = await db.prepare(
        `SELECT COUNT(*) AS cnt,
                SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending
         FROM passphrase_accounts WHERE is_admin = 0 AND status <> 'deleted'`
      ).first();
      if (Number(countRow?.cnt || 0) >= memberLimit) {
        return jsonWithSecurity({
          error: `成员口令名额已满（上限 ${memberLimit} 个），请联系管理员释放名额`,
          code: "quota_full",
        }, 403, request, METHODS);
      }
      if (Number(countRow?.pending || 0) >= pendingLimit) {
        return jsonWithSecurity({
          error: "待审核申请已达上限，请等待管理员处理后再提交",
          code: "pending_full",
        }, 403, request, METHODS);
      }
      return null;
    }
    const atCapacity = await checkCapacity();
    if (atCapacity) return atCapacity;

    const keyHint = maskPassphrase(passphrase);
    const accepted = () => jsonWithSecurity({
      ok: true,
      status: "pending",
      keyHint,
      message: "申请已提交，请等待管理员批准后使用",
    }, 201, request, METHODS);

    // Existing keys get the same response as a fresh application so this endpoint
    // cannot be used to probe which passphrases are already in use.
    const keyHash = await sha256Hex(passphrase);
    const existingAcct = await db.prepare(
      "SELECT 1 AS ok FROM passphrase_accounts WHERE key_hash = ? LIMIT 1"
    ).bind(keyHash).first();
    if (existingAcct) return accepted();

    if (await hasLegacySyncProfile(env, keyHash, { includeKv: false })) return accepted();

    const inserted = await db.prepare(
      `INSERT OR IGNORE INTO passphrase_accounts (
        key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
        ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total,
        last_seen_at, last_ai_at, last_sync_at, created_at, updated_at
      )
      SELECT ?, ?, ?, 'pending', 0, 0, 0, NULL, 0, 0, 0, 0, 0, 0, ?, ?
      WHERE (SELECT COUNT(*) FROM passphrase_accounts WHERE is_admin = 0 AND status <> 'deleted') < ?
        AND (SELECT COUNT(*) FROM passphrase_accounts WHERE is_admin = 0 AND status = 'pending') < ?`
    ).bind(keyHash, label, keyHint, nowMs, nowMs, memberLimit, pendingLimit).run();

    if (!Number(inserted.meta?.changes)) return (await checkCapacity()) || accepted();

    await recordActivity(db, context, {
      keyHash,
      action: "apply",
      course: "",
      detail: { label, keyHint },
      ipHash,
    });

    return accepted();
  } catch (err) {
    console.error(JSON.stringify({
      level: "error",
      event: "passphrase_apply_failed",
      message: String(err?.message || err),
      ts: new Date().toISOString(),
    }));
    const status = err?.status === 503 ? 503 : 500;
    return jsonWithSecurity({
      error: status === 503 ? "限流存储暂不可用，请稍后重试" : "提交申请失败，请稍后重试",
      ...(err?.code ? { code: err.code } : {}),
    }, status, request, METHODS);
  }
}
