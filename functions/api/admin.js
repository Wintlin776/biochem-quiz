// Cloudflare Pages Function: /api/admin
// Admin console API for managing up to 10 member passphrases, per-member Gemini AI toggles,
// daily quota overrides, study progress stats, and activity logs.
// Protected by the admin passphrase (is_admin=1 in passphrase_accounts, or ADMIN_PASSPHRASE_HASH).

import {
  COURSE_SYNC_NAMESPACES,
  DEFAULT_MAX_MEMBER_KEYS,
  LEGACY_KV_NAMESPACE,
  buildSecurityHeaders,
  consumeRateLimit,
  ensureSyncRecordCountColumn,
  generateReadablePassphrase,
  getClientIpHash,
  getPassphraseAccount,
  getUtcDateKey,
  isAdminAccount,
  isAllowedOrigin,
  isMissingColumnError,
  isMissingTableError,
  isValidKeyHash,
  jsonWithSecurity,
  maskPassphrase,
  parseConsumeRateLimitRow,
  parsePeekRateLimitRow,
  parsePositiveInt,
  peekRateLimit,
  prepareConsumeRateLimit,
  prepareGetPassphraseAccount,
  preparePeekRateLimit,
  readJsonBody,
  serializeAccount,
  sha256Hex,
  syncOwnersForHash,
} from "../_lib/accounts.js";

const METHODS = "GET, POST, PATCH, DELETE, OPTIONS";
const MAX_BODY_BYTES = 16 * 1024; // 16 KB
const ADMIN_IP_RPM = 60;
const ADMIN_AUTH_FAIL_LIMIT = 15;
const MINUTE_MS = 60_000;
const AUTH_FAIL_WINDOW_MS = 600_000;

async function authorizeAdmin(context) {
  const { request, env } = context;
  const origin = request.headers.get("Origin");
  if (origin && !isAllowedOrigin(origin, request.url)) {
    return { errorResponse: jsonWithSecurity({ error: "不允许的跨域请求来源", code: "forbidden_origin" }, 403, request, METHODS) };
  }
  if (!env?.SYNC_DB) {
    return { errorResponse: jsonWithSecurity({ error: "尚未绑定 D1 数据库 SYNC_DB" }, 503, request, METHODS) };
  }

  const db = env.SYNC_DB;
  const nowMs = Date.now();
  const rawKey = request.headers.get("X-Sync-Key");
  const trimmedKey = typeof rawKey === "string" ? rawKey.trim() : "";
  const hasValidKeyFormat = trimmedKey.length >= 6 && trimmedKey.length <= 128;

  const [ipHash, keyHash] = await Promise.all([
    getClientIpHash(request),
    hasValidKeyFormat ? sha256Hex(trimmedKey) : Promise.resolve(""),
  ]);

  const ipBucket = `admin:ip:${ipHash}`;
  const ipExpiresAtMs = nowMs + MINUTE_MS;
  const failBucket = `admin:authfail:${ipHash}`;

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
      ipRate = parseConsumeRateLimitRow(preflightResults[0]?.results?.[0], ADMIN_IP_RPM, ipExpiresAtMs, nowMs);
      failLock = parsePeekRateLimitRow(preflightResults[1]?.results?.[0], ADMIN_AUTH_FAIL_LIMIT, nowMs);
      if (keyHash) {
        account = preflightResults[2]?.results?.[0] || null;
        hasPrefetchedAccount = true;
      }
    } catch (err) {
      if (!isMissingTableError(err)) throw err;
      ipRate = await consumeRateLimit(db, ipBucket, ADMIN_IP_RPM, ipExpiresAtMs, nowMs);
      failLock = await peekRateLimit(db, failBucket, ADMIN_AUTH_FAIL_LIMIT, nowMs);
    }
  } else {
    ipRate = await consumeRateLimit(db, ipBucket, ADMIN_IP_RPM, ipExpiresAtMs, nowMs);
    failLock = await peekRateLimit(db, failBucket, ADMIN_AUTH_FAIL_LIMIT, nowMs);
  }

  if (!ipRate.allowed) {
    return {
      errorResponse: jsonWithSecurity({
        error: `请求过于频繁，请 ${ipRate.retryAfterSec} 秒后再试`,
        code: "rate_limited",
      }, 429, request, METHODS, { "Retry-After": String(ipRate.retryAfterSec) }),
    };
  }

  if (!failLock.allowed) {
    return {
      errorResponse: jsonWithSecurity({
        error: `管理员口令校验失败次数过多，请 ${failLock.retryAfterSec} 秒后再试`,
        code: "rate_limited",
      }, 429, request, METHODS, { "Retry-After": String(failLock.retryAfterSec) }),
    };
  }

  if (!hasValidKeyFormat) {
    await consumeRateLimit(db, failBucket, ADMIN_AUTH_FAIL_LIMIT, nowMs + AUTH_FAIL_WINDOW_MS, nowMs);
    return { errorResponse: jsonWithSecurity({ error: "请先输入管理员口令" }, 401, request, METHODS) };
  }

  if (!hasPrefetchedAccount) {
    account = await getPassphraseAccount(db, keyHash);
  }
  if (!isAdminAccount(env, account, keyHash)) {
    const failRate = await consumeRateLimit(db, failBucket, ADMIN_AUTH_FAIL_LIMIT, nowMs + AUTH_FAIL_WINDOW_MS, nowMs);
    if (!failRate.allowed) {
      return {
        errorResponse: jsonWithSecurity({
          error: `管理员口令校验失败次数过多，请 ${failRate.retryAfterSec} 秒后再试`,
          code: "rate_limited",
        }, 429, request, METHODS, { "Retry-After": String(failRate.retryAfterSec) }),
      };
    }
    return { errorResponse: jsonWithSecurity({ error: "仅管理员口令可访问管理后台", code: "forbidden_admin" }, 403, request, METHODS) };
  }

  return { db, keyHash, account, nowMs };
}

// Pending applications and deleted tombstones do not occupy member slots; quota is enforced on approval/creation.
async function getMemberCount(db) {
  const row = await db.prepare(
    "SELECT COUNT(*) AS cnt FROM passphrase_accounts WHERE is_admin = 0 AND status NOT IN ('pending', 'deleted')"
  ).first();
  return Number(row?.cnt || 0);
}

async function insertMemberAccount(db, { label, passphrase, syncEnabled, aiEnabled, aiDailyLimit, nowMs }) {
  const keyHash = await sha256Hex(passphrase);
  const exists = await db.prepare(
    "SELECT status, is_admin FROM passphrase_accounts WHERE key_hash = ? LIMIT 1"
  ).bind(keyHash).first();
  if (exists && (exists.status !== "deleted" || Number(exists.is_admin) === 1)) {
    throw Object.assign(new Error("该口令已存在，请更换"), { status: 409 });
  }
  const keyHint = maskPassphrase(passphrase);
  const dailyVal = (Number.isFinite(Number(aiDailyLimit)) && Number(aiDailyLimit) > 0)
    ? Math.floor(Number(aiDailyLimit))
    : null;
  if (exists) {
    await db.prepare(
      `UPDATE passphrase_accounts
       SET label = ?, key_hint = ?, status = 'active', sync_enabled = ?, ai_enabled = ?,
           ai_daily_limit = ?, updated_at = ?
       WHERE key_hash = ? AND status = 'deleted'`
    ).bind(label, keyHint, syncEnabled ? 1 : 0, aiEnabled ? 1 : 0, dailyVal, nowMs, keyHash).run();
  } else {
    await db.prepare(
      `INSERT INTO passphrase_accounts (
        key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
        ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total,
        last_seen_at, last_ai_at, last_sync_at, created_at, updated_at
      ) VALUES (?, ?, ?, 'active', 0, ?, ?, ?, 0, 0, 0, 0, 0, 0, ?, ?)`
    ).bind(keyHash, label, keyHint, syncEnabled ? 1 : 0, aiEnabled ? 1 : 0, dailyVal, nowMs, nowMs).run();
  }

  return {
    keyHash,
    label,
    keyHint,
    passphrase,
    status: "active",
    syncEnabled: !!syncEnabled,
    aiEnabled: !!aiEnabled,
    aiDailyLimit: dailyVal,
  };
}

export async function onRequestOptions(context) {
  return new Response(null, {
    status: 204,
    headers: buildSecurityHeaders(context?.request, METHODS),
  });
}

function buildActivityQuery(db, url) {
  const filterKey = (url.searchParams.get("keyHash") || "").trim();
  const filterAction = (url.searchParams.get("action") || "").trim();
  const limit = Math.min(200, Math.max(1, parsePositiveInt(url.searchParams.get("limit"), 80)));

  const where = [];
  const params = [];
  if (filterKey && isValidKeyHash(filterKey)) {
    where.push("key_hash = ?");
    params.push(filterKey);
  }
  if (filterAction && ["ai_ask", "ai_denied", "sync_push", "apply"].includes(filterAction)) {
    where.push("action = ?");
    params.push(filterAction);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  return db.prepare(
    `SELECT id, key_hash, action, course, detail, ip_hash, created_at
     FROM activity_logs ${whereSql}
     ORDER BY created_at DESC
     LIMIT ?`
  ).bind(...params, limit);
}

function formatActivities(rows, labelMap) {
  return (rows || []).map(row => {
    let detail = {};
    try { detail = JSON.parse(row.detail || "{}"); } catch {}
    return {
      id: row.id,
      keyHash: row.key_hash,
      label: labelMap.get(row.key_hash) || detail.label || "未知成员",
      action: row.action,
      course: row.course || "",
      detail,
      ipHash: row.ip_hash ? row.ip_hash.slice(0, 8) : "",
      createdAt: Number(row.created_at || 0),
    };
  });
}

async function batchRead(db, statements) {
  if (typeof db.batch === "function") {
    return db.batch(statements);
  }
  return Promise.all(statements.map(s => s.all()));
}

export async function onRequestGet(context) {
  try {
    const auth = await authorizeAdmin(context);
    if (auth.errorResponse) return auth.errorResponse;
    const { request, env } = context;
    const { db, nowMs } = auth;
    const url = new URL(request.url);

    if (url.searchParams.get("ping") === "1") {
      return jsonWithSecurity({ ok: true, isAdmin: true }, 200, request, METHODS);
    }

    const actStmt = buildActivityQuery(db, url);

    if (url.searchParams.get("section") === "activities") {
      const [actRes, labelRes] = await batchRead(db, [
        actStmt,
        db.prepare("SELECT key_hash, label FROM passphrase_accounts"),
      ]);
      const labelMap = new Map((labelRes?.results || []).map(r => [r.key_hash, r.label]));
      const activities = formatActivities(actRes?.results, labelMap);
      return jsonWithSecurity({ ok: true, activities }, 200, request, METHODS);
    }

    const memberLimit = parsePositiveInt(env?.MAX_MEMBER_KEYS, DEFAULT_MAX_MEMBER_KEYS);
    const todayKey = getUtcDateKey(nowMs);

    const acctStmt = db.prepare(
      `SELECT key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
              ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total,
              last_seen_at, last_ai_at, last_sync_at, created_at, updated_at
       FROM passphrase_accounts
       WHERE status <> 'deleted'
       ORDER BY is_admin DESC,
                CASE status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END,
                created_at DESC`
    );
    const ventStmt = db.prepare("SELECT key_hash, course, thumbs_down, poop FROM user_reactions");
    let acctRes, ventRes, actRes;
    try {
      [acctRes, ventRes, actRes] = await batchRead(db, [acctStmt, ventStmt, actStmt]);
    } catch (err) {
      if (!isMissingTableError(err)) throw err;
      [acctRes, ventRes, actRes] = await Promise.all([
        acctStmt.all(),
        ventStmt.all().catch(() => ({ results: [] })),
        actStmt.all(),
      ]);
    }

    const accountRows = acctRes?.results || [];
    const recordCounts = new Map();
    const todayAiCounts = new Map();

    if (accountRows.length > 0) {
      const keyHashes = accountRows.map(r => r.key_hash);
      const owners = [];
      for (const h of keyHashes) {
        owners.push(...syncOwnersForHash(h));
      }

      const CHUNK_SIZE = 90;
      const buildSyncStmts = () => {
        const stmts = [];
        for (let i = 0; i < owners.length; i += CHUNK_SIZE) {
          const chunk = owners.slice(i, i + CHUNK_SIZE);
          const placeholders = chunk.map(() => "?").join(", ");
          stmts.push(
            db.prepare(`SELECT owner, record_count FROM sync_users WHERE owner IN (${placeholders})`).bind(...chunk)
          );
        }
        return stmts;
      };
      const rateStmts = [];
      const rateBuckets = keyHashes.map(h => `ai:day:${h}:${todayKey}`);
      for (let i = 0; i < rateBuckets.length; i += CHUNK_SIZE) {
        const chunk = rateBuckets.slice(i, i + CHUNK_SIZE);
        const placeholders = chunk.map(() => "?").join(", ");
        rateStmts.push(
          db.prepare(
            `SELECT bucket, count FROM rate_limits WHERE bucket IN (${placeholders}) AND expires_at > ?`
          ).bind(...chunk, nowMs)
        );
      }

      const runSecondBatch = async () => {
        const syncStmts = buildSyncStmts();
        const results = await batchRead(db, [...syncStmts, ...rateStmts]);
        return {
          syncResults: results.slice(0, syncStmts.length),
          rateResults: results.slice(syncStmts.length),
        };
      };

      let syncResults;
      let rateResults;
      const runSecondFallback = async () => {
        let sResults;
        try {
          sResults = await Promise.all(buildSyncStmts().map(s => s.all()));
        } catch (syncErr) {
          if (!isMissingColumnError(syncErr)) throw syncErr;
          if (await ensureSyncRecordCountColumn(db)) {
            sResults = await Promise.all(buildSyncStmts().map(s => s.all()));
          } else {
            const cntRes = await db.prepare("SELECT owner, COUNT(*) AS cnt FROM sync_records GROUP BY owner").all();
            sResults = [{
              results: (cntRes?.results || []).map(r => ({ owner: r.owner, record_count: Number(r.cnt || 0) })),
            }];
          }
        }
        const rRes = await Promise.all(rateStmts.map(s => s.all().catch(() => ({ results: [] }))));
        return { sResults, rRes };
      };
      try {
        ({ syncResults, rateResults } = await runSecondBatch());
      } catch (err) {
        if (isMissingColumnError(err)) {
          const migrated = await ensureSyncRecordCountColumn(db);
          if (migrated) {
            try {
              ({ syncResults, rateResults } = await runSecondBatch());
            } catch (retryErr) {
              if (!isMissingTableError(retryErr) && !isMissingColumnError(retryErr)) throw retryErr;
              ({ sResults: syncResults, rRes: rateResults } = await runSecondFallback());
            }
          } else {
            ({ sResults: syncResults, rRes: rateResults } = await runSecondFallback());
          }
        } else if (isMissingTableError(err)) {
          ({ sResults: syncResults, rRes: rateResults } = await runSecondFallback());
        } else {
          throw err;
        }
      }

      for (const res of syncResults) {
        for (const r of (res?.results || [])) {
          recordCounts.set(r.owner, Number(r.record_count || 0));
        }
      }

      const prefix = "ai:day:";
      const suffix = `:${todayKey}`;
      for (const res of rateResults) {
        for (const r of (res?.results || [])) {
          const b = String(r.bucket || "");
          if (b.startsWith(prefix) && b.endsWith(suffix)) {
            const hash = b.slice(prefix.length, b.length - suffix.length);
            todayAiCounts.set(hash, Number(r.count || 0));
          }
        }
      }
    }

    const userVents = new Map();
    for (const r of (ventRes?.results || [])) {
      const hash = String(r.key_hash || "");
      const course = String(r.course || "");
      if (!hash || !course) continue;
      const down = Math.max(0, Number(r.thumbs_down) || 0);
      const poop = Math.max(0, Number(r.poop) || 0);
      let entry = userVents.get(hash);
      if (!entry) {
        entry = { thumbsDown: 0, poop: 0, byCourse: {} };
        userVents.set(hash, entry);
      }
      entry.thumbsDown += down;
      entry.poop += poop;
      entry.byCourse[course] = { thumbsDown: down, poop };
    }

    const accounts = accountRows.map(row => {
      const v = userVents.get(row.key_hash);
      const courseCounts = {};
      for (const [course, namespace] of Object.entries(COURSE_SYNC_NAMESPACES)) {
        courseCounts[`${course}Done`] = recordCounts.get(`${namespace}:v1:${row.key_hash}`) || 0;
      }
      return serializeAccount(row, {
        ...courseCounts,
        todayAiCount: todayAiCounts.get(row.key_hash) || 0,
        ventThumbsDown: v ? v.thumbsDown : 0,
        ventPoop: v ? v.poop : 0,
        ventByCourse: v ? v.byCourse : {},
      });
    });

    const labelMap = new Map(accounts.map(a => [a.keyHash, a.label]));
    const activities = formatActivities(actRes?.results, labelMap);

    const members = accounts.filter(a => !a.isAdmin);
    const approvedCount = members.filter(a => a.status !== "pending").length;
    const summary = {
      memberCount: approvedCount,
      memberLimit,
      remainingSlots: Math.max(0, memberLimit - approvedCount),
      activeCount: members.filter(a => a.status === "active").length,
      pendingCount: members.filter(a => a.status === "pending").length,
      disabledCount: members.filter(a => a.status === "disabled").length,
      aiEnabledCount: members.filter(a => a.status === "active" && a.aiEnabled).length,
      totalAiRequests: accounts.reduce((s, a) => s + a.aiRequestsTotal, 0),
      totalAiTokens: accounts.reduce((s, a) => s + a.aiTokensTotal, 0),
    };

    return jsonWithSecurity({ ok: true, summary, accounts, activities }, 200, request, METHODS);
  } catch (err) {
    console.error(JSON.stringify({
      level: "error",
      event: "admin_get_failed",
      message: String(err?.message || err),
      ts: new Date().toISOString(),
    }));
    const status = err?.status === 503 ? 503 : 500;
    return jsonWithSecurity({
      error: status === 503 ? "限流存储暂不可用，请稍后重试" : "加载管理数据失败，请稍后重试",
      ...(err?.code ? { code: err.code } : {}),
    }, status, context.request, METHODS);
  }
}

export async function onRequestPost(context) {
  try {
    const auth = await authorizeAdmin(context);
    if (auth.errorResponse) return auth.errorResponse;
    const { request, env } = context;
    const { db, nowMs } = auth;

    const parsed = await readJsonBody(request, MAX_BODY_BYTES);
    if (!parsed.ok) {
      return jsonWithSecurity({ error: parsed.error, code: parsed.code }, parsed.status, request, METHODS);
    }
    const body = parsed.data;

    const memberLimit = parsePositiveInt(env?.MAX_MEMBER_KEYS, DEFAULT_MAX_MEMBER_KEYS);
    const currentCount = await getMemberCount(db);
    const remaining = Math.max(0, memberLimit - currentCount);

    const action = body?.action === "batch_create" ? "batch_create" : "create";
    const syncEnabled = body?.syncEnabled !== false;
    const aiEnabled = body?.aiEnabled === true;
    const aiDailyLimit = body?.aiDailyLimit;

    if (action === "batch_create") {
      const count = Math.floor(Number(body?.count || 0));
      if (!Number.isFinite(count) || count < 1 || count > memberLimit) {
        return jsonWithSecurity({ error: `批量数量需在 1～${memberLimit} 之间` }, 400, request, METHODS);
      }
      if (count > remaining) {
        return jsonWithSecurity({
          error: `当前仅剩 ${remaining} 个可用名额（上限 ${memberLimit} 个）`,
          code: "quota_full",
        }, 403, request, METHODS);
      }
      const prefix = (typeof body?.prefix === "string" && body.prefix.trim() ? body.prefix.trim() : "成员").slice(0, 20);
      const dailyVal = (Number.isFinite(Number(aiDailyLimit)) && Number(aiDailyLimit) > 0)
        ? Math.floor(Number(aiDailyLimit))
        : null;
      const seenPassphrases = new Set();
      const candidates = [];
      for (let i = 1; i <= count; i++) {
        let passphrase = generateReadablePassphrase();
        while (seenPassphrases.has(passphrase)) {
          passphrase = generateReadablePassphrase();
        }
        seenPassphrases.add(passphrase);
        candidates.push({
          label: `${prefix} ${currentCount + i}`,
          passphrase,
        });
      }
      const keyHashes = await Promise.all(candidates.map(c => sha256Hex(c.passphrase)));

      const CHUNK_SIZE = 90;
      const lookupStmts = [];
      for (let i = 0; i < keyHashes.length; i += CHUNK_SIZE) {
        const chunk = keyHashes.slice(i, i + CHUNK_SIZE);
        const placeholders = chunk.map(() => "?").join(", ");
        lookupStmts.push(
          db.prepare(
            `SELECT key_hash, status, is_admin FROM passphrase_accounts WHERE key_hash IN (${placeholders})`
          ).bind(...chunk)
        );
      }
      const lookupResults = await batchRead(db, lookupStmts);
      const existingByHash = new Map();
      for (const res of lookupResults) {
        for (const row of (res?.results || [])) {
          existingByHash.set(row.key_hash, row);
        }
      }

      const syncFlag = syncEnabled ? 1 : 0;
      const aiFlag = aiEnabled ? 1 : 0;
      const writeStmts = [];
      const created = [];
      for (let i = 0; i < candidates.length; i++) {
        const { label, passphrase } = candidates[i];
        const keyHash = keyHashes[i];
        const exists = existingByHash.get(keyHash);
        if (exists && (exists.status !== "deleted" || Number(exists.is_admin) === 1)) {
          throw Object.assign(new Error("该口令已存在，请更换"), { status: 409 });
        }
        const keyHint = maskPassphrase(passphrase);
        if (exists) {
          writeStmts.push(
            db.prepare(
              `UPDATE passphrase_accounts
               SET label = ?, key_hint = ?, status = 'active', sync_enabled = ?, ai_enabled = ?,
                   ai_daily_limit = ?, updated_at = ?
               WHERE key_hash = ? AND status = 'deleted'`
            ).bind(label, keyHint, syncFlag, aiFlag, dailyVal, nowMs, keyHash)
          );
        } else {
          writeStmts.push(
            db.prepare(
              `INSERT INTO passphrase_accounts (
                key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
                ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total,
                last_seen_at, last_ai_at, last_sync_at, created_at, updated_at
              ) VALUES (?, ?, ?, 'active', 0, ?, ?, ?, 0, 0, 0, 0, 0, 0, ?, ?)`
            ).bind(keyHash, label, keyHint, syncFlag, aiFlag, dailyVal, nowMs, nowMs)
          );
        }
        created.push({
          keyHash,
          label,
          keyHint,
          passphrase,
          status: "active",
          syncEnabled: !!syncEnabled,
          aiEnabled: !!aiEnabled,
          aiDailyLimit: dailyVal,
        });
      }

      if (typeof db.batch === "function") {
        await db.batch(writeStmts);
      } else {
        for (const stmt of writeStmts) {
          await stmt.run();
        }
      }

      return jsonWithSecurity({
        ok: true,
        created,
        remainingSlots: Math.max(0, remaining - created.length),
      }, 201, request, METHODS);
    }

    if (remaining <= 0) {
      return jsonWithSecurity({
        error: `成员口令名额已满（上限 ${memberLimit} 个），请先删除旧口令`,
        code: "quota_full",
      }, 403, request, METHODS);
    }

    const label = typeof body?.label === "string" && body.label.trim()
      ? body.label.trim().slice(0, 30)
      : `成员 ${currentCount + 1}`;
    const customPass = typeof body?.passphrase === "string" ? body.passphrase.trim() : "";
    if (customPass && (customPass.length < 6 || customPass.length > 128)) {
      return jsonWithSecurity({ error: "自定义口令长度需在 6～128 个字符之间" }, 400, request, METHODS);
    }
    const passphrase = customPass || generateReadablePassphrase();
    const item = await insertMemberAccount(db, {
      label,
      passphrase,
      syncEnabled,
      aiEnabled,
      aiDailyLimit,
      nowMs,
    });
    return jsonWithSecurity({
      ok: true,
      created: [item],
      remainingSlots: Math.max(0, remaining - 1),
    }, 201, request, METHODS);
  } catch (err) {
    const status = err?.status === 409 ? 409 : err?.status === 503 ? 503 : 500;
    return jsonWithSecurity({
      error: status === 409 ? err.message : status === 503 ? "限流存储暂不可用，请稍后重试" : "创建口令失败，请稍后重试",
      ...(err?.code ? { code: err.code } : {}),
    }, status, context.request, METHODS);
  }
}

export async function onRequestPatch(context) {
  try {
    const auth = await authorizeAdmin(context);
    if (auth.errorResponse) return auth.errorResponse;
    const { request } = context;
    const { db, nowMs } = auth;

    const parsed = await readJsonBody(request, MAX_BODY_BYTES);
    if (!parsed.ok) {
      return jsonWithSecurity({ error: parsed.error, code: parsed.code }, parsed.status, request, METHODS);
    }
    const body = parsed.data;

    const keyHash = typeof body?.keyHash === "string" ? body.keyHash.trim() : "";
    if (!isValidKeyHash(keyHash)) {
      return jsonWithSecurity({ error: "无效的口令 ID" }, 400, request, METHODS);
    }

    const target = await getPassphraseAccount(db, keyHash);
    if (!target || target.status === "deleted") {
      return jsonWithSecurity({ error: "未找到该口令记录" }, 404, request, METHODS);
    }

    const updates = ["updated_at = ?"];
    const binds = [nowMs];
    const isTargetAdmin = Number(target.is_admin) === 1;

    if (body.status !== undefined) {
      const nextStatus = String(body.status);
      if (!["pending", "active", "disabled"].includes(nextStatus)) {
        return jsonWithSecurity({ error: "无效的状态值" }, 400, request, METHODS);
      }
      if (isTargetAdmin && nextStatus !== "active") {
        return jsonWithSecurity({ error: "不能停用管理员主口令" }, 400, request, METHODS);
      }
      if (!isTargetAdmin && target.status === "pending" && nextStatus !== "pending") {
        const memberLimit = parsePositiveInt(context.env?.MAX_MEMBER_KEYS, DEFAULT_MAX_MEMBER_KEYS);
        if (await getMemberCount(db) >= memberLimit) {
          return jsonWithSecurity({
            error: `成员口令名额已满（上限 ${memberLimit} 个），请先删除旧口令再批准`,
            code: "quota_full",
          }, 403, request, METHODS);
        }
      }
      updates.push("status = ?");
      binds.push(nextStatus);
    }

    if (body.syncEnabled !== undefined) {
      if (isTargetAdmin && !body.syncEnabled) {
        return jsonWithSecurity({ error: "不能关闭管理员主口令的同步权限" }, 400, request, METHODS);
      }
      updates.push("sync_enabled = ?");
      binds.push(body.syncEnabled ? 1 : 0);
    }

    if (body.aiEnabled !== undefined) {
      updates.push("ai_enabled = ?");
      binds.push(body.aiEnabled ? 1 : 0);
    }

    if (body.label !== undefined) {
      const label = String(body.label || "").trim().slice(0, 30);
      if (!label) return jsonWithSecurity({ error: "备注名不能为空" }, 400, request, METHODS);
      updates.push("label = ?");
      binds.push(label);
    }

    if (body.aiDailyLimit !== undefined) {
      if (body.aiDailyLimit === null || body.aiDailyLimit === "") {
        updates.push("ai_daily_limit = NULL");
      } else {
        const lim = Math.floor(Number(body.aiDailyLimit));
        if (!Number.isFinite(lim) || lim < 1 || lim > 5000) {
          return jsonWithSecurity({ error: "每日 AI 上限需在 1～5000 之间，或留空使用默认值" }, 400, request, METHODS);
        }
        updates.push("ai_daily_limit = ?");
        binds.push(lim);
      }
    }

    binds.push(keyHash);
    const updated = await db.prepare(
      `UPDATE passphrase_accounts SET ${updates.join(", ")} WHERE key_hash = ?
       RETURNING key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
                 ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total,
                 last_seen_at, last_ai_at, last_sync_at, created_at, updated_at`
    ).bind(...binds).first();

    return jsonWithSecurity({ ok: true, account: serializeAccount(updated) }, 200, request, METHODS);
  } catch (err) {
    console.error(JSON.stringify({
      level: "error",
      event: "admin_patch_failed",
      message: String(err?.message || err),
      ts: new Date().toISOString(),
    }));
    const status = err?.status === 503 ? 503 : 500;
    return jsonWithSecurity({
      error: status === 503 ? "限流存储暂不可用，请稍后重试" : "更新口令权限失败",
      ...(err?.code ? { code: err.code } : {}),
    }, status, context.request, METHODS);
  }
}

export async function onRequestDelete(context) {
  try {
    const auth = await authorizeAdmin(context);
    if (auth.errorResponse) return auth.errorResponse;
    const { request, env } = context;
    const { db, nowMs } = auth;

    const parsed = await readJsonBody(request, MAX_BODY_BYTES);
    if (!parsed.ok) {
      return jsonWithSecurity({ error: parsed.error, code: parsed.code }, parsed.status, request, METHODS);
    }
    const body = parsed.data;

    const keyHash = typeof body?.keyHash === "string" ? body.keyHash.trim() : "";
    if (!isValidKeyHash(keyHash)) {
      return jsonWithSecurity({ error: "无效的口令 ID" }, 400, request, METHODS);
    }

    const purgeActivityLogs = body?.deleteActivityLogs === true || body?.deleteSyncData === true;
    const target = await getPassphraseAccount(db, keyHash);
    if (!target || (target.status === "deleted" && !purgeActivityLogs)) {
      return jsonWithSecurity({ error: "未找到该口令记录" }, 404, request, METHODS);
    }
    if (Number(target.is_admin) === 1) {
      return jsonWithSecurity({ error: "不能删除管理员主口令" }, 400, request, METHODS);
    }

    const owners = syncOwnersForHash(keyHash);
    const ownerPlaceholders = owners.map(() => "?").join(", ");

    if (env?.SYNC_KV && typeof env.SYNC_KV.delete === "function") {
      await env.SYNC_KV.delete(`${LEGACY_KV_NAMESPACE}:v1:${keyHash}`);
    }

    const buildDeleteBatch = includeUserReactions => {
      const statements = [
        db.prepare(
          `UPDATE passphrase_accounts
           SET status = 'deleted', sync_enabled = 0, ai_enabled = 0, updated_at = ?
           WHERE key_hash = ?`
        ).bind(nowMs, keyHash),
        db.prepare(`DELETE FROM sync_records WHERE owner IN (${ownerPlaceholders})`).bind(...owners),
        db.prepare(`DELETE FROM sync_users WHERE owner IN (${ownerPlaceholders})`).bind(...owners),
      ];
      if (includeUserReactions) {
        statements.push(db.prepare("DELETE FROM user_reactions WHERE key_hash = ?").bind(keyHash));
      }
      if (purgeActivityLogs) {
        statements.push(db.prepare("DELETE FROM activity_logs WHERE key_hash = ?").bind(keyHash));
      }
      return statements;
    };

    try {
      await db.batch(buildDeleteBatch(true));
    } catch (batchErr) {
      if (/no such table.*user_reactions/i.test(String(batchErr?.message || batchErr || ""))) {
        await db.batch(buildDeleteBatch(false));
      } else {
        throw batchErr;
      }
    }

    return jsonWithSecurity({ ok: true }, 200, request, METHODS);
  } catch (err) {
    console.error(JSON.stringify({
      level: "error",
      event: "admin_delete_failed",
      message: String(err?.message || err),
      ts: new Date().toISOString(),
    }));
    const status = err?.status === 503 ? 503 : 500;
    return jsonWithSecurity({
      error: status === 503 ? "限流存储暂不可用，请稍后重试" : "删除口令失败",
      ...(err?.code ? { code: err.code } : {}),
    }, status, context.request, METHODS);
  }
}
