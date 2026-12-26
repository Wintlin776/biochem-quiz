// Cloudflare Pages Function: /api/notices
// Returns active admin notices exclusively to authenticated passphrase holders.

import {
  MAX_PASSPHRASE_LEN,
  MIN_PASSPHRASE_LEN,
  checkAllowedOrigin,
  consumeRateLimit,
  createOptionsHandler,
  getClientIpHash,
  getPassphraseAccount,
  hasLegacySyncProfile,
  isAdminAccount,
  isMissingTableError,
  jsonWithSecurity,
  logError,
  parseConsumeRateLimitRow,
  parsePeekRateLimitRow,
  parsePositiveInt,
  peekRateLimit,
  prepareConsumeRateLimit,
  prepareGetPassphraseAccount,
  preparePeekRateLimit,
  requireSyncDb,
  sha256Hex,
} from "../_lib/accounts.js";
import { listNotices, serializeNotice } from "../_lib/notices.js";

const METHODS = "GET, OPTIONS";
const DEFAULT_GET_IP_RPM = 120;
const DEFAULT_AUTH_FAIL_LIMIT = 20;
const MINUTE_WINDOW_MS = 60_000;
const AUTH_FAIL_WINDOW_MS = 600_000;

export const onRequestOptions = createOptionsHandler(METHODS);

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    const originError = checkAllowedOrigin(request, METHODS);
    if (originError) return originError;
    const dbError = requireSyncDb(env, request, METHODS);
    if (dbError) return dbError;

    const db = env.SYNC_DB;
    const nowMs = Date.now();
    const rawKey = request.headers.get("X-Sync-Key");
    const trimmedKey = typeof rawKey === "string" ? rawKey.trim() : "";
    const hasValidKeyFormat = trimmedKey.length >= MIN_PASSPHRASE_LEN && trimmedKey.length <= MAX_PASSPHRASE_LEN;

    const [ipHash, keyHash] = await Promise.all([
      getClientIpHash(request),
      hasValidKeyFormat ? sha256Hex(trimmedKey) : Promise.resolve(""),
    ]);

    const ipBucket = `notices:get:ip:${ipHash}`;
    const ipRpmLimit = parsePositiveInt(env?.NOTICES_GET_IP_RPM, DEFAULT_GET_IP_RPM);
    const ipExpiresAtMs = nowMs + MINUTE_WINDOW_MS;
    const failBucket = `notices:authfail:${ipHash}`;
    const failLimit = parsePositiveInt(env?.NOTICES_AUTH_FAIL_LIMIT, DEFAULT_AUTH_FAIL_LIMIT);

    let ipRate;
    let failLock;
    let account = null;
    let hasPrefetchedAccount = false;
    let noticeRows = null;

    if (typeof db.batch === "function") {
      try {
        const queries = [
          prepareConsumeRateLimit(db, ipBucket, ipExpiresAtMs, nowMs),
          preparePeekRateLimit(db, failBucket),
        ];
        if (keyHash) {
          queries.push(prepareGetPassphraseAccount(db, keyHash));
          queries.push(
            db.prepare(
              `SELECT id, title, content, is_active, created_at, updated_at
               FROM admin_notices
               WHERE is_active = 1
               ORDER BY updated_at DESC, id DESC
               LIMIT 20`
            )
          );
        }
        const results = await db.batch(queries);
        ipRate = parseConsumeRateLimitRow(results[0]?.results?.[0], ipRpmLimit, ipExpiresAtMs, nowMs);
        failLock = parsePeekRateLimitRow(results[1]?.results?.[0], failLimit, nowMs);
        if (keyHash) {
          account = results[2]?.results?.[0] || null;
          hasPrefetchedAccount = true;
          noticeRows = results[3]?.results || [];
        }
      } catch (err) {
        if (!isMissingTableError(err)) throw err;
        ipRate = await consumeRateLimit(db, ipBucket, ipRpmLimit, ipExpiresAtMs, nowMs);
        failLock = await peekRateLimit(db, failBucket, failLimit, nowMs);
      }
    } else {
      ipRate = await consumeRateLimit(db, ipBucket, ipRpmLimit, ipExpiresAtMs, nowMs);
      failLock = await peekRateLimit(db, failBucket, failLimit, nowMs);
    }

    if (!ipRate.allowed) {
      return jsonWithSecurity({
        error: `请求过于频繁，请 ${ipRate.retryAfterSec} 秒后再试`,
        code: "rate_limited",
      }, 429, request, METHODS, { "Retry-After": String(ipRate.retryAfterSec) });
    }

    if (!failLock.allowed) {
      return jsonWithSecurity({
        error: `口令校验失败次数过多，请 ${failLock.retryAfterSec} 秒后再试`,
        code: "rate_limited",
      }, 429, request, METHODS, { "Retry-After": String(failLock.retryAfterSec) });
    }

    if (!hasValidKeyFormat) {
      return jsonWithSecurity({ error: "仅支持已登录口令的成员查看通知", code: "passphrase_required" }, 401, request, METHODS);
    }

    if (!hasPrefetchedAccount) {
      account = await getPassphraseAccount(db, keyHash);
    }

    let allowed = false;
    if (isAdminAccount(env, account, keyHash)) {
      allowed = true;
    } else if (account) {
      allowed = account.status === "active";
    } else {
      allowed = await hasLegacySyncProfile(env, keyHash, { ignoreMissingTable: true });
    }

    if (!allowed) {
      await consumeRateLimit(db, failBucket, failLimit, nowMs + AUTH_FAIL_WINDOW_MS, nowMs);
      return jsonWithSecurity({ error: "当前口令未生效或无权查看通知", code: "forbidden_notice" }, 403, request, METHODS);
    }

    const notices = noticeRows !== null
      ? noticeRows.map(serializeNotice)
      : await listNotices(db, { activeOnly: true, limit: 20 });

    return jsonWithSecurity({ ok: true, notices }, 200, request, METHODS);
  } catch (err) {
    logError("notices_get_failed", err);
    const status = err?.status === 503 ? 503 : 500;
    return jsonWithSecurity({
      error: status === 503 ? "限流存储暂不可用，请稍后重试" : "加载通知失败，请稍后重试",
      ...(err?.code ? { code: err.code } : {}),
    }, status, request, METHODS);
  }
}
