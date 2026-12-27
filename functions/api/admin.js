// Cloudflare Pages Function: /api/admin
// Admin console API for managing up to 10 member passphrases, per-member Gemini AI toggles,
// daily quota overrides, study progress stats, and activity logs.
// Protected by the admin passphrase (is_admin=1 in passphrase_accounts, or ADMIN_PASSPHRASE_HASH).

import {
  COURSE_ID_SET,
  COURSE_SYNC_NAMESPACES,
  DEFAULT_MAX_MEMBER_KEYS,
  LEGACY_KV_NAMESPACE,
  MAX_PASSPHRASE_LEN,
  MIN_PASSPHRASE_LEN,
  checkAllowedOrigin,
  createOptionsHandler,
  ensureSyncRecordCountColumn,
  generateReadablePassphrase,
  getPassphraseAccount,
  getUtcDateKey,
  isAdminAccount,
  isMissingColumnError,
  isMissingTableError,
  isValidKeyHash,
  jsonWithSecurity,
  logError,
  maskPassphrase,
  parsePositiveInt,
  readJsonBody,
  requireSyncDb,
  runAuthPreflight,
  serializeAccount,
  sha256Hex,
  syncOwnersForHash,
} from "../_lib/accounts.js";
import {
  MAX_MAINTENANCE_MESSAGE_LEN,
  getAllCourseSiteStatuses,
  normalizeSiteStatuses,
  setCourseSiteStatus,
} from "../_lib/site-status.js";
import {
  createNotice,
  deleteNotice,
  listNotices,
  serializeNotice,
  updateNotice,
} from "../_lib/notices.js";

const METHODS = "GET, POST, PATCH, DELETE, OPTIONS";
const MAX_BODY_BYTES = 16 * 1024; // 16 KB
const ADMIN_IP_RPM = 60;
const ADMIN_AUTH_FAIL_LIMIT = 15;
const MINUTE_MS = 60_000;
const AUTH_FAIL_WINDOW_MS = 600_000;
const SYNC_OWNER_PREFIXES = Object.freeze(
  Object.values(COURSE_SYNC_NAMESPACES).map(ns => `${ns}:v1:`)
);
const SYNC_OWNER_PREFIX_UNION_SQL = SYNC_OWNER_PREFIXES
  .map((_, i) => (i === 0 ? "SELECT ? AS prefix" : "UNION ALL SELECT ?"))
  .join(" ");

async function authorizeAdmin(context) {
  const { request, env } = context;
  const originError = checkAllowedOrigin(request, METHODS);
  if (originError) return { errorResponse: originError };
  const dbError = requireSyncDb(env, request, METHODS);
  if (dbError) return { errorResponse: dbError };

  const db = env.SYNC_DB;
  const preflight = await runAuthPreflight({
    request,
    db,
    ipBucketPrefix: "admin:ip",
    authFailBucketPrefix: "admin:authfail",
    ipRpmLimit: ADMIN_IP_RPM,
    authFailLimit: ADMIN_AUTH_FAIL_LIMIT,
    ipWindowMs: MINUTE_MS,
    authFailWindowMs: AUTH_FAIL_WINDOW_MS,
    methods: METHODS,
    ipLimitMessage: retryAfterSec => `请求过于频繁，请 ${retryAfterSec} 秒后再试`,
    authFailMessage: retryAfterSec => `管理员口令校验失败次数过多，请 ${retryAfterSec} 秒后再试`,
  });
  if (preflight.errorResponse) return { errorResponse: preflight.errorResponse };
  const {
    keyHash,
    hasValidKeyFormat,
    hasPrefetchedAccount,
    nowMs,
    noteAuthFailure,
  } = preflight;
  let account = preflight.account;

  if (!hasValidKeyFormat) {
    await noteAuthFailure();
    return { errorResponse: jsonWithSecurity({ error: "请先输入管理员口令" }, 401, request, METHODS) };
  }

  if (!hasPrefetchedAccount) {
    account = await getPassphraseAccount(db, keyHash);
  }
  if (!isAdminAccount(env, account, keyHash)) {
    const failRate = await noteAuthFailure();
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

function normalizeAiDailyLimit(aiDailyLimit) {
  const parsed = Number(aiDailyLimit);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : null;
}

function prepareMemberUpsert(db, { keyHash, exists, label, passphrase, syncEnabled, aiEnabled, aiDailyLimit, nowMs }) {
  if (exists && (exists.status !== "deleted" || Number(exists.is_admin) === 1)) {
    throw Object.assign(new Error("该口令已存在，请更换"), { status: 409 });
  }
  const keyHint = maskPassphrase(passphrase);
  const syncFlag = syncEnabled ? 1 : 0;
  const aiFlag = aiEnabled ? 1 : 0;
  const dailyVal = normalizeAiDailyLimit(aiDailyLimit);
  const statement = exists
    ? db.prepare(
      `UPDATE passphrase_accounts
       SET label = ?, key_hint = ?, status = 'active', sync_enabled = ?, ai_enabled = ?,
           ai_daily_limit = ?, updated_at = ?
       WHERE key_hash = ? AND status = 'deleted'`
    ).bind(label, keyHint, syncFlag, aiFlag, dailyVal, nowMs, keyHash)
    : db.prepare(
      `INSERT INTO passphrase_accounts (
        key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
        ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total,
        last_seen_at, last_ai_at, last_sync_at, created_at, updated_at
      ) VALUES (?, ?, ?, 'active', 0, ?, ?, ?, 0, 0, 0, 0, 0, 0, ?, ?)`
    ).bind(keyHash, label, keyHint, syncFlag, aiFlag, dailyVal, nowMs, nowMs);

  return {
    statement,
    member: {
      keyHash,
      label,
      keyHint,
      passphrase,
      status: "active",
      syncEnabled: !!syncEnabled,
      aiEnabled: !!aiEnabled,
      aiDailyLimit: dailyVal,
    },
  };
}

async function insertMemberAccount(db, { label, passphrase, syncEnabled, aiEnabled, aiDailyLimit, nowMs }) {
  const keyHash = await sha256Hex(passphrase);
  const exists = await db.prepare(
    "SELECT status, is_admin FROM passphrase_accounts WHERE key_hash = ? LIMIT 1"
  ).bind(keyHash).first();
  const { statement, member } = prepareMemberUpsert(db, {
    keyHash,
    exists,
    label,
    passphrase,
    syncEnabled,
    aiEnabled,
    aiDailyLimit,
    nowMs,
  });
  await statement.run();
  return member;
}

export const onRequestOptions = createOptionsHandler(METHODS);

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
    const buildVentStmt = () => db.prepare("SELECT key_hash, course, thumbs_down, poop FROM user_reactions");
    const buildSyncStmt = () => db.prepare(
      `SELECT owner, record_count
       FROM sync_users
       WHERE owner IN (
         SELECT ns.prefix || pa.key_hash
         FROM passphrase_accounts pa
         CROSS JOIN (${SYNC_OWNER_PREFIX_UNION_SQL}) ns
         WHERE pa.status <> 'deleted'
       )`
    ).bind(...SYNC_OWNER_PREFIXES);
    const buildRateStmt = () => db.prepare(
      `SELECT bucket, count
       FROM rate_limits
       WHERE bucket IN (
         SELECT 'ai:day:' || key_hash || ':' || ?
         FROM passphrase_accounts
         WHERE status <> 'deleted'
       ) AND expires_at > ?`
    ).bind(todayKey, nowMs);
    const buildSiteStatusStmt = () => db.prepare("SELECT course, is_open, maintenance_message, updated_at FROM course_site_status");
    const buildNoticesStmt = () => db.prepare(
      `SELECT id, title, content, is_active, created_at, updated_at
       FROM admin_notices
       ORDER BY updated_at DESC, id DESC
       LIMIT 20`
    );

    const runDashboardBatch = () => batchRead(db, [
      acctStmt,
      buildVentStmt(),
      actStmt,
      buildSyncStmt(),
      buildRateStmt(),
      buildSiteStatusStmt(),
      buildNoticesStmt(),
    ]);
    const runDashboardFallback = async () => {
      const readOptionalTable = async buildStmt => {
        try {
          return await buildStmt().all();
        } catch (err) {
          if (isMissingTableError(err)) return { results: [] };
          throw err;
        }
      };
      const readSyncFallback = async () => {
        try {
          return await buildSyncStmt().all();
        } catch (syncErr) {
          if (isMissingColumnError(syncErr)) {
            if (await ensureSyncRecordCountColumn(db)) {
              return await buildSyncStmt().all();
            }
            try {
              const cntRes = await db.prepare("SELECT owner, COUNT(*) AS cnt FROM sync_records GROUP BY owner").all();
              return {
                results: (cntRes?.results || []).map(r => ({ owner: r.owner, record_count: Number(r.cnt || 0) })),
              };
            } catch (cntErr) {
              if (isMissingTableError(cntErr)) return { results: [] };
              throw cntErr;
            }
          }
          if (isMissingTableError(syncErr)) return { results: [] };
          throw syncErr;
        }
      };
      return Promise.all([
        acctStmt.all(),
        readOptionalTable(buildVentStmt),
        actStmt.all(),
        readSyncFallback(),
        readOptionalTable(buildRateStmt),
        readOptionalTable(buildSiteStatusStmt),
        readOptionalTable(buildNoticesStmt),
      ]);
    };

    let acctRes, ventRes, actRes, syncRes, rateRes, siteStatusRes, noticesRes;
    try {
      [acctRes, ventRes, actRes, syncRes, rateRes, siteStatusRes, noticesRes] = await runDashboardBatch();
    } catch (err) {
      if (isMissingColumnError(err)) {
        const migrated = await ensureSyncRecordCountColumn(db);
        if (migrated) {
          try {
            [acctRes, ventRes, actRes, syncRes, rateRes, siteStatusRes, noticesRes] = await runDashboardBatch();
          } catch (retryErr) {
            if (!isMissingTableError(retryErr) && !isMissingColumnError(retryErr)) throw retryErr;
            [acctRes, ventRes, actRes, syncRes, rateRes, siteStatusRes, noticesRes] = await runDashboardFallback();
          }
        } else {
          [acctRes, ventRes, actRes, syncRes, rateRes, siteStatusRes, noticesRes] = await runDashboardFallback();
        }
      } else if (isMissingTableError(err)) {
        [acctRes, ventRes, actRes, syncRes, rateRes, siteStatusRes, noticesRes] = await runDashboardFallback();
      } else {
        throw err;
      }
    }
    const siteStatuses = normalizeSiteStatuses(siteStatusRes?.results || []);
    const notices = (noticesRes?.results || []).map(serializeNotice);

    const accountRows = acctRes?.results || [];
    const recordCounts = new Map();
    for (const r of (syncRes?.results || [])) {
      recordCounts.set(r.owner, Number(r.record_count || 0));
    }

    const todayAiCounts = new Map();
    const prefix = "ai:day:";
    const suffix = `:${todayKey}`;
    for (const r of (rateRes?.results || [])) {
      const b = String(r.bucket || "");
      if (b.startsWith(prefix) && b.endsWith(suffix)) {
        const hash = b.slice(prefix.length, b.length - suffix.length);
        todayAiCounts.set(hash, Number(r.count || 0));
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

    return jsonWithSecurity({ ok: true, summary, accounts, activities, siteStatuses, notices }, 200, request, METHODS);
  } catch (err) {
    logError("admin_get_failed", err);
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

    if (body?.action === "notice_create") {
      try {
        const notice = await createNotice(db, {
          title: body?.title,
          content: body?.content,
          isActive: body?.isActive !== false,
          nowMs,
        });
        const notices = await listNotices(db, { limit: 20 });
        return jsonWithSecurity({ ok: true, notice, notices }, 201, request, METHODS);
      } catch (err) {
        if (err?.status === 400) {
          return jsonWithSecurity({ error: err.message }, 400, request, METHODS);
        }
        throw err;
      }
    }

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

      const writeStmts = [];
      const created = [];
      for (let i = 0; i < candidates.length; i++) {
        const { label, passphrase } = candidates[i];
        const keyHash = keyHashes[i];
        const { statement, member } = prepareMemberUpsert(db, {
          keyHash,
          exists: existingByHash.get(keyHash),
          label,
          passphrase,
          syncEnabled,
          aiEnabled,
          aiDailyLimit,
          nowMs,
        });
        writeStmts.push(statement);
        created.push(member);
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
    if (customPass && (customPass.length < MIN_PASSPHRASE_LEN || customPass.length > MAX_PASSPHRASE_LEN)) {
      return jsonWithSecurity({ error: `自定义口令长度需在 ${MIN_PASSPHRASE_LEN}～${MAX_PASSPHRASE_LEN} 个字符之间` }, 400, request, METHODS);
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

    if (body?.action === "site_status") {
      const course = typeof body?.course === "string" ? body.course.trim() : "";
      if (!COURSE_ID_SET.has(course)) {
        return jsonWithSecurity({ error: "无效的学科 ID" }, 400, request, METHODS);
      }
      if (body.isOpen !== undefined && typeof body.isOpen !== "boolean") {
        return jsonWithSecurity({ error: "站点开关状态必须为布尔值" }, 400, request, METHODS);
      }
      if (body.maintenanceMessage !== undefined && typeof body.maintenanceMessage !== "string") {
        return jsonWithSecurity({ error: "维护提示语必须为文本" }, 400, request, METHODS);
      }
      if (typeof body.maintenanceMessage === "string" && body.maintenanceMessage.trim().length > MAX_MAINTENANCE_MESSAGE_LEN) {
        return jsonWithSecurity({ error: `维护提示语不能超过 ${MAX_MAINTENANCE_MESSAGE_LEN} 个字符` }, 400, request, METHODS);
      }
      const siteStatus = await setCourseSiteStatus(db, {
        course,
        isOpen: body.isOpen,
        maintenanceMessage: body.maintenanceMessage,
        nowMs,
      });
      const siteStatuses = await getAllCourseSiteStatuses(db);
      return jsonWithSecurity({ ok: true, siteStatus, siteStatuses }, 200, request, METHODS);
    }

    if (body?.action === "notice_update") {
      try {
        const notice = await updateNotice(db, {
          id: body?.id,
          title: body?.title,
          content: body?.content,
          isActive: body?.isActive,
          nowMs,
        });
        if (!notice) {
          return jsonWithSecurity({ error: "未找到该通知记录" }, 404, request, METHODS);
        }
        const notices = await listNotices(db, { limit: 20 });
        return jsonWithSecurity({ ok: true, notice, notices }, 200, request, METHODS);
      } catch (err) {
        if (err?.status === 400) {
          return jsonWithSecurity({ error: err.message }, 400, request, METHODS);
        }
        throw err;
      }
    }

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
    logError("admin_patch_failed", err);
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

    if (body?.action === "notice_delete") {
      try {
        const deleted = await deleteNotice(db, body?.id);
        if (!deleted) {
          return jsonWithSecurity({ error: "未找到该通知记录" }, 404, request, METHODS);
        }
        const notices = await listNotices(db, { limit: 20 });
        return jsonWithSecurity({ ok: true, notices }, 200, request, METHODS);
      } catch (err) {
        if (err?.status === 400) {
          return jsonWithSecurity({ error: err.message }, 400, request, METHODS);
        }
        throw err;
      }
    }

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
    logError("admin_delete_failed", err);
    const status = err?.status === 503 ? 503 : 500;
    return jsonWithSecurity({
      error: status === 503 ? "限流存储暂不可用，请稍后重试" : "删除口令失败",
      ...(err?.code ? { code: err.code } : {}),
    }, status, context.request, METHODS);
  }
}
