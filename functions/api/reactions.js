// Cloudflare Pages Function: /api/reactions
// Aggregates per-course venting reactions ("thumbs_down" / "poop") across all
// registered passphrase users, while allowing everyone to read the global totals.

import {
  buildSecurityHeaders,
  consumeRateLimit,
  getClientIpHash,
  getPassphraseAccount,
  hasLegacySyncProfile,
  isAdminAccount,
  isAllowedOrigin,
  isMissingTableError,
  isTruthyFlag,
  jsonWithSecurity,
  parseConsumeRateLimitRow,
  parsePeekRateLimitRow,
  parsePositiveInt,
  peekRateLimit,
  prepareConsumeRateLimit,
  prepareGetPassphraseAccount,
  preparePeekRateLimit,
  readJsonBody,
  sha256Hex,
} from "../_lib/accounts.js";

const METHODS = "GET, POST, OPTIONS";
const MAX_BODY_BYTES = 8 * 1024; // 8 KB
const ALLOWED_COURSES = ["biochem", "histology", "immunology", "mayuan", "anatomy"];
const ALLOWED_COURSE_SET = new Set(ALLOWED_COURSES);

const MIN_KEY_LEN = 6;
const MAX_KEY_LEN = 128;
const MAX_DELTA_PER_REQUEST = 50;
const DEFAULT_GET_IP_RPM = 240;
const DEFAULT_POST_IP_RPM = 120;
const DEFAULT_AUTH_FAIL_LIMIT = 20;
const MINUTE_WINDOW_MS = 60_000;
const AUTH_FAIL_WINDOW_MS = 600_000;

const CREATE_COURSE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS course_reactions (
    course TEXT PRIMARY KEY,
    thumbs_down INTEGER NOT NULL DEFAULT 0,
    poop INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0
  )
`;
const CREATE_USER_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS user_reactions (
    key_hash TEXT NOT NULL,
    course TEXT NOT NULL,
    thumbs_down INTEGER NOT NULL DEFAULT 0,
    poop INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (key_hash, course)
  ) WITHOUT ROWID
`;

function jsonResponse(payload, status = 200, request = null, extraHeaders = {}) {
  return jsonWithSecurity(payload, status, request, METHODS, extraHeaders);
}

async function ensureReactionsTables(db) {
  await db.prepare(CREATE_COURSE_TABLE_SQL).run();
  await db.prepare(CREATE_USER_TABLE_SQL).run();
}

async function runWithTable(db, fn) {
  try {
    return await fn();
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
    await ensureReactionsTables(db);
    return await fn();
  }
}

function emptyCoursesMap() {
  const out = {};
  for (const id of ALLOWED_COURSES) {
    out[id] = { thumbsDown: 0, poop: 0, updatedAt: 0 };
  }
  return out;
}

export async function onRequestOptions(context) {
  return new Response(null, {
    status: 204,
    headers: buildSecurityHeaders(context?.request, METHODS),
  });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    const origin = request.headers.get("Origin");
    if (origin && !isAllowedOrigin(origin, request.url)) {
      return jsonResponse({ error: "不允许的跨域请求来源", code: "forbidden_origin" }, 403, request);
    }
    if (!env?.SYNC_DB) {
      return jsonResponse({ error: "尚未绑定 D1 数据库 SYNC_DB" }, 503, request);
    }

    const db = env.SYNC_DB;
    const nowMs = Date.now();
    const ipHash = await getClientIpHash(request);
    const ipBucket = `reactions:get:ip:${ipHash}`;
    const ipRpmLimit = parsePositiveInt(env?.REACTIONS_GET_IP_RPM, DEFAULT_GET_IP_RPM);
    const ipExpiresAtMs = nowMs + MINUTE_WINDOW_MS;

    let rate;
    let rows = null;
    if (typeof db.batch === "function") {
      try {
        const batchResults = await db.batch([
          prepareConsumeRateLimit(db, ipBucket, ipExpiresAtMs, nowMs),
          db.prepare("SELECT course, thumbs_down, poop, updated_at FROM course_reactions"),
        ]);
        rate = parseConsumeRateLimitRow(batchResults[0]?.results?.[0], ipRpmLimit, ipExpiresAtMs, nowMs);
        rows = batchResults[1]?.results || [];
      } catch (err) {
        if (!isMissingTableError(err)) throw err;
        rate = await consumeRateLimit(db, ipBucket, ipRpmLimit, ipExpiresAtMs, nowMs);
      }
    } else {
      rate = await consumeRateLimit(db, ipBucket, ipRpmLimit, ipExpiresAtMs, nowMs);
    }

    if (!rate.allowed) {
      return jsonResponse({
        error: `请求过于频繁，请 ${rate.retryAfterSec} 秒后再试`,
        code: "rate_limited",
      }, 429, request, { "Retry-After": String(rate.retryAfterSec) });
    }

    const url = new URL(request.url);
    const courseParam = (url.searchParams.get("course") || "").trim();
    if (courseParam && !ALLOWED_COURSE_SET.has(courseParam)) {
      return jsonResponse({ error: "无效的学科标识", code: "invalid_course" }, 400, request);
    }

    if (rows === null) {
      rows = await runWithTable(db, async () => {
        const res = await db.prepare(
          "SELECT course, thumbs_down, poop, updated_at FROM course_reactions"
        ).all();
        return res?.results || [];
      });
    }

    const courses = emptyCoursesMap();
    for (const row of rows) {
      if (!row || !ALLOWED_COURSE_SET.has(row.course)) continue;
      courses[row.course] = {
        thumbsDown: Math.max(0, Number(row.thumbs_down) || 0),
        poop: Math.max(0, Number(row.poop) || 0),
        updatedAt: Math.max(0, Number(row.updated_at) || 0),
      };
    }

    if (courseParam) {
      return jsonResponse({
        course: courseParam,
        ...courses[courseParam],
        courses,
      }, 200, request);
    }

    return jsonResponse({ courses }, 200, request);
  } catch (err) {
    console.error(JSON.stringify({
      level: "error",
      event: "reactions_get_failed",
      message: String(err?.message || err),
      ts: new Date().toISOString(),
    }));
    const status = err?.status === 503 ? 503 : 500;
    return jsonResponse({
      error: status === 503 ? "限流存储暂不可用，请稍后重试" : "读取学科情绪计数失败",
      ...(err?.code ? { code: err.code } : {}),
    }, status, request);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    const origin = request.headers.get("Origin");
    if (origin && !isAllowedOrigin(origin, request.url)) {
      return jsonResponse({ error: "不允许的跨域请求来源", code: "forbidden_origin" }, 403, request);
    }
    if (!env?.SYNC_DB) {
      return jsonResponse({ error: "尚未绑定 D1 数据库 SYNC_DB" }, 503, request);
    }

    const db = env.SYNC_DB;
    const nowMs = Date.now();
    const rawKey = request.headers.get("X-Sync-Key");
    const trimmedKey = typeof rawKey === "string" ? rawKey.trim() : "";
    const hasValidKeyFormat = trimmedKey.length >= MIN_KEY_LEN && trimmedKey.length <= MAX_KEY_LEN;
    const [ipHash, keyHash] = await Promise.all([
      getClientIpHash(request),
      hasValidKeyFormat ? sha256Hex(trimmedKey) : Promise.resolve(""),
    ]);

    const ipRpmLimit = parsePositiveInt(env?.REACTIONS_POST_IP_RPM, DEFAULT_POST_IP_RPM);
    const ipExpiresAtMs = nowMs + MINUTE_WINDOW_MS;
    const ipBucket = `reactions:post:ip:${ipHash}`;
    const authFailLimit = parsePositiveInt(env?.SYNC_AUTH_FAIL_LIMIT, DEFAULT_AUTH_FAIL_LIMIT);
    const failBucket = `reactions:authfail:${ipHash}`;

    let ipRate;
    let failLock;
    let account = null;
    let hasPrefetchedAccount = false;

    if (typeof db.batch === "function") {
      try {
        const preflightQueries = [
          prepareConsumeRateLimit(db, ipBucket, ipExpiresAtMs, nowMs),
          preparePeekRateLimit(db, failBucket),
        ];
        if (keyHash) {
          preflightQueries.push(prepareGetPassphraseAccount(db, keyHash));
        }
        const preflightResults = await db.batch(preflightQueries);
        ipRate = parseConsumeRateLimitRow(preflightResults[0]?.results?.[0], ipRpmLimit, ipExpiresAtMs, nowMs);
        failLock = parsePeekRateLimitRow(preflightResults[1]?.results?.[0], authFailLimit, nowMs);
        if (keyHash) {
          account = preflightResults[2]?.results?.[0] || null;
          hasPrefetchedAccount = true;
        }
      } catch (err) {
        if (!isMissingTableError(err)) throw err;
        ipRate = await consumeRateLimit(db, ipBucket, ipRpmLimit, ipExpiresAtMs, nowMs);
        failLock = await peekRateLimit(db, failBucket, authFailLimit, nowMs);
      }
    } else {
      ipRate = await consumeRateLimit(db, ipBucket, ipRpmLimit, ipExpiresAtMs, nowMs);
      failLock = await peekRateLimit(db, failBucket, authFailLimit, nowMs);
    }

    if (!ipRate.allowed) {
      return jsonResponse({
        error: `发泄太快啦，请 ${ipRate.retryAfterSec} 秒后再试`,
        code: "rate_limited",
      }, 429, request, { "Retry-After": String(ipRate.retryAfterSec) });
    }

    if (!failLock.allowed) {
      return jsonResponse({
        error: `口令校验失败次数过多，请 ${failLock.retryAfterSec} 秒后再试`,
        code: "rate_limited",
      }, 429, request, { "Retry-After": String(failLock.retryAfterSec) });
    }
    const noteAuthFailure = () => consumeRateLimit(db, failBucket, authFailLimit, nowMs + AUTH_FAIL_WINDOW_MS, nowMs);

    if (!rawKey) {
      return jsonResponse({
        error: "需要已注册的同步口令才能计入全站累计",
        code: "missing_passphrase",
      }, 401, request);
    }
    if (!hasValidKeyFormat) {
      await noteAuthFailure();
      return jsonResponse({
        error: `口令长度需在 ${MIN_KEY_LEN}～${MAX_KEY_LEN} 个字符之间`,
        code: "invalid_passphrase",
      }, 400, request);
    }

    if (!hasPrefetchedAccount) {
      account = await getPassphraseAccount(db, keyHash);
    }
    if (account) {
      if (account.status === "pending") {
        await noteAuthFailure();
        return jsonResponse({
          error: "该口令正在等待管理员审核批准，批准后即可计入全站累计",
          code: "passphrase_pending",
        }, 403, request);
      }
      if (account.status !== "active") {
        await noteAuthFailure();
        return jsonResponse({
          error: "该口令已被停用，无法计入全站累计",
          code: "account_disabled",
        }, 403, request);
      }
    } else if (!isAdminAccount(env, null, keyHash)) {
      // Unmanaged keys (legacy sync_users / KV-only profiles without a passphrase_accounts row)
      // are denied by default unless REACTIONS_ALLOW_UNMANAGED_KEYS is explicitly enabled.
      const legacyRegistered = isTruthyFlag(env?.REACTIONS_ALLOW_UNMANAGED_KEYS)
        ? await hasLegacySyncProfile(env, keyHash, { ignoreMissingTable: true })
        : false;
      if (!legacyRegistered) {
        await noteAuthFailure();
        return jsonResponse({
          error: "仅已注册口令用户的发泄计数会累计到全站，请先在首页申请新口令",
          code: "unregistered_passphrase",
        }, 403, request);
      }
    }

    const parsed = await readJsonBody(request, MAX_BODY_BYTES);
    if (!parsed.ok) {
      return jsonResponse({ error: parsed.error, code: parsed.code }, parsed.status, request);
    }
    const body = parsed.data;

    const course = typeof body?.course === "string" ? body.course.trim() : "";
    if (!ALLOWED_COURSE_SET.has(course)) {
      return jsonResponse({ error: "无效的学科标识", code: "invalid_course" }, 400, request);
    }

    const thumbsDown = body?.thumbsDown === undefined ? 0 : Number(body.thumbsDown);
    const poop = body?.poop === undefined ? 0 : Number(body.poop);
    if (
      !Number.isSafeInteger(thumbsDown) || thumbsDown < 0 || thumbsDown > MAX_DELTA_PER_REQUEST ||
      !Number.isSafeInteger(poop) || poop < 0 || poop > MAX_DELTA_PER_REQUEST ||
      (thumbsDown === 0 && poop === 0)
    ) {
      return jsonResponse({
        error: `单次增量需为非负整数且至少一项大于 0（单次上限 ${MAX_DELTA_PER_REQUEST}）`,
        code: "invalid_delta",
      }, 400, request);
    }

    const updated = await runWithTable(db, async () => {
      const courseStmt = db.prepare(
        `INSERT INTO course_reactions (course, thumbs_down, poop, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(course) DO UPDATE SET
           thumbs_down = course_reactions.thumbs_down + excluded.thumbs_down,
           poop = course_reactions.poop + excluded.poop,
           updated_at = excluded.updated_at
         RETURNING course, thumbs_down, poop, updated_at`
      ).bind(course, thumbsDown, poop, nowMs);

      const userStmt = db.prepare(
        `INSERT INTO user_reactions (key_hash, course, thumbs_down, poop, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(key_hash, course) DO UPDATE SET
           thumbs_down = user_reactions.thumbs_down + excluded.thumbs_down,
           poop = user_reactions.poop + excluded.poop,
           updated_at = excluded.updated_at`
      ).bind(keyHash, course, thumbsDown, poop, nowMs);

      if (typeof db.batch === "function") {
        const batchResults = await db.batch([courseStmt, userStmt]);
        return batchResults[0]?.results?.[0] || null;
      }

      const courseRow = await courseStmt.first();
      await userStmt.run();
      return courseRow;
    });

    return jsonResponse({
      ok: true,
      course,
      thumbsDown: Math.max(0, Number(updated?.thumbs_down) || 0),
      poop: Math.max(0, Number(updated?.poop) || 0),
      updatedAt: Math.max(0, Number(updated?.updated_at) || nowMs),
    }, 200, request);
  } catch (err) {
    console.error(JSON.stringify({
      level: "error",
      event: "reactions_post_failed",
      message: String(err?.message || err),
      ts: new Date().toISOString(),
    }));
    const status = err?.status === 503 ? 503 : 500;
    return jsonResponse({
      error: status === 503 ? "限流存储暂不可用，请稍后重试" : "记录情绪计数失败，请稍后重试",
      ...(err?.code ? { code: err.code } : {}),
    }, status, request);
  }
}
