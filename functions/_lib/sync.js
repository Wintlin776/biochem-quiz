// Shared Cloudflare Pages progress sync handler.

import {
  MAX_PASSPHRASE_LEN,
  MIN_PASSPHRASE_LEN,
  checkAllowedOrigin,
  createOptionsHandler,
  ensureSyncRecordCountColumn,
  getPassphraseAccount,
  hasLegacySyncProfile,
  isAdminAccount,
  isMissingColumnError,
  isTruthyFlag,
  jsonWithSecurity,
  logError,
  parsePositiveInt,
  readJsonBody,
  recordActivity,
  requireSyncDb,
  runAuthPreflight,
} from "./accounts.js";
import syncMerge from "../../sync-merge.js";

const {
  tsOf,
  mergeMemories: mergeNormalizedMemories,
} = syncMerge;

const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB

const METHODS = "GET, PUT, OPTIONS";
const DEFAULT_IP_RPM_LIMIT = 240;
const DEFAULT_AUTH_FAIL_LIMIT = 20;
const MINUTE_WINDOW_MS = 60_000;
const AUTH_FAIL_WINDOW_MS = 600_000;

function jsonResponse(payload, status = 200, request = null, extraHeaders = {}) {
  return jsonWithSecurity(payload, status, request, METHODS, extraHeaders);
}

function isFalsyFlag(val) {
  const v = String(val ?? "").trim().toLowerCase();
  return v === "0" || v === "false" || v === "no" || v === "off";
}

function isRegistrationPaused(env) {
  if (isTruthyFlag(env?.DISABLE_NEW_SYNC_KEYS)) return true;
  if (isTruthyFlag(env?.ALLOW_NEW_SYNC_KEYS) || isTruthyFlag(env?.ALLOW_OPEN_SYNC_REGISTRATION)) return false;
  if (isFalsyFlag(env?.DISABLE_NEW_SYNC_KEYS)) return false;
  return true;
}

function normalizeMemory(raw) {
  const now = Date.now();
  const base = raw && typeof raw === "object" ? raw : {};
  const records = base.records && typeof base.records === "object" && !Array.isArray(base.records)
    ? base.records
    : {};
  const prefs = base.prefs && typeof base.prefs === "object" && !Array.isArray(base.prefs)
    ? base.prefs
    : {};
  const lastSession = base.lastSession && typeof base.lastSession === "object" && !Array.isArray(base.lastSession)
    ? base.lastSession
    : {};
  const examHistory = Array.isArray(base.examHistory) ? base.examHistory.slice(0, 20) : [];
  const prefsUpdatedAt = Number(base.prefsUpdatedAt) || 0;
  const globalPrefsUpdatedAt = base.globalPrefsUpdatedAt !== undefined && base.globalPrefsUpdatedAt !== null
    ? (Number(base.globalPrefsUpdatedAt) || 0)
    : prefsUpdatedAt;
  const coursePrefsUpdatedAt = base.coursePrefsUpdatedAt !== undefined && base.coursePrefsUpdatedAt !== null
    ? (Number(base.coursePrefsUpdatedAt) || 0)
    : prefsUpdatedAt;
  return {
    version: 1,
    updatedAt: Number(base.updatedAt) || now,
    prefsUpdatedAt: Math.max(prefsUpdatedAt, globalPrefsUpdatedAt, coursePrefsUpdatedAt),
    globalPrefsUpdatedAt,
    coursePrefsUpdatedAt,
    sessionUpdatedAt: Number(base.sessionUpdatedAt) || 0,
    records,
    prefs,
    lastSession,
    examHistory,
  };
}

function mergeMemories(existingRaw, incomingRaw) {
  const existing = normalizeMemory(existingRaw);
  const incoming = normalizeMemory(incomingRaw);
  return mergeNormalizedMemories(existing, incoming, { minUpdatedAt: Date.now() });
}

export const onRequestOptions = createOptionsHandler(METHODS);

// The profile revision is a server cursor. Device timestamps only resolve edits.
function prepareProfile(db, owner) {
  return db.prepare("SELECT rev, epoch, meta, record_count FROM sync_users WHERE owner = ?").bind(owner);
}

async function profile(db, owner) {
  try {
    return await prepareProfile(db, owner).first();
  } catch (err) {
    if (!isMissingColumnError(err)) throw err;
    if (await ensureSyncRecordCountColumn(db)) {
      return await prepareProfile(db, owner).first();
    }
    return db.prepare("SELECT rev, epoch, meta FROM sync_users WHERE owner = ?").bind(owner).first();
  }
}

// All statements run in a single transaction. A concurrent winner changes the
// revision, so the other batch cannot acquire its token or modify any records.
async function commit(db, owner, head, data, replace, recordCount, delta = null) {
  const { records, ...meta } = data;
  const rev = Math.max(Date.now(), (head?.rev || 0) + 1);
  const epoch = replace ? rev : head?.epoch || 0;
  const token = crypto.randomUUID();
  const body = JSON.stringify({ ...meta, updatedAt: rev });
  const nextCount = Number.isFinite(recordCount) ? recordCount : Object.keys(records).length;
  const reset = delta ? (delta.base < epoch || delta.base > rev) : false;
  const wantDelta = !!delta && delta.since !== rev;
  const buildQueries = () => {
    const queries = [head
      ? db.prepare("UPDATE sync_users SET rev=?, epoch=?, meta=?, token=?, record_count=? WHERE owner=? AND rev=?")
          .bind(rev, epoch, body, token, nextCount, owner, head.rev)
      : db.prepare("INSERT OR IGNORE INTO sync_users(owner,rev,epoch,meta,token,record_count) VALUES(?,?,?,?,?,?)")
          .bind(owner, rev, epoch, body, token, nextCount)];
    const guard = "EXISTS (SELECT 1 FROM sync_users WHERE owner=? AND token=?)";
    if (replace && head) {
      queries.push(db.prepare(`DELETE FROM sync_records WHERE owner=? AND ${guard}`).bind(owner, owner, token));
    }
    if (Object.keys(records).length) {
      queries.push(db.prepare(`
        INSERT INTO sync_records(owner,qid,rev,body)
        SELECT ?, key, ?, value FROM json_each(?) WHERE ${guard}
        ON CONFLICT(owner,qid) DO UPDATE SET rev=excluded.rev, body=excluded.body
        WHERE sync_records.body <> excluded.body
      `).bind(owner, rev, JSON.stringify(records), owner, token));
    }
    if (wantDelta) {
      queries.push(db.prepare(
        `SELECT qid, body FROM sync_records WHERE owner=? AND rev>? AND rev<=? AND ${guard}`
      ).bind(owner, reset ? 0 : delta.since, rev, owner, token));
    }
    return queries;
  };
  let batchResults;
  try {
    batchResults = await db.batch(buildQueries());
  } catch (err) {
    if (!isMissingColumnError(err) || !(await ensureSyncRecordCountColumn(db))) throw err;
    batchResults = await db.batch(buildQueries());
  }
  const result = batchResults[0];
  if (result.meta.changes !== 1) return null;
  if (delta) {
    const rows = wantDelta ? (batchResults[batchResults.length - 1]?.results || []) : [];
    return { rev, epoch, meta: body, record_count: nextCount, reset, rows };
  }
  return { rev, epoch, meta: body, record_count: nextCount };
}

async function loadProfile(env, owner, prefetchedHead) {
  const db = env.SYNC_DB;
  const head = prefetchedHead !== undefined ? prefetchedHead : await profile(db, owner);
  if (head || !env.SYNC_KV) return head;
  // Never mutate the original KV snapshot, including on import/reset.
  const old = await env.SYNC_KV.get(owner, "text");
  if (!old) return null;
  const legacy = JSON.parse(old);
  if (!legacy?.records || typeof legacy.records !== "object" || Array.isArray(legacy.records)) {
    throw new Error("Invalid legacy record");
  }
  return await commit(db, owner, null, normalizeMemory(legacy), false) || await profile(db, owner);
}

async function writeChanges(db, owner, head, input, replace, base, since) {
  for (let attempt = 0; attempt < 4; attempt++) {
    let data = input;
    let nextCount;
    if (head && !replace) {
      // A reset/import supersedes stale snapshots on other devices.
      if (base < head.epoch) {
        data = { ...input,
          records: Object.fromEntries(Object.entries(input.records).filter(([, r]) => tsOf(r) > head.epoch)),
          examHistory: input.examHistory.filter(item => item?.date > head.epoch),
        };
      }
      const ids = Object.keys(data.records);
      const existing = JSON.parse(head.meta);
      let existingRecordKeys = new Set();
      if (ids.length) {
        const rows = await db.prepare(
          "SELECT qid, body FROM sync_records WHERE owner=? AND qid IN (SELECT value FROM json_each(?))"
        ).bind(owner, JSON.stringify(ids)).all();
        existing.records = Object.fromEntries(rows.results.map(r => [r.qid, JSON.parse(r.body)]));
        existingRecordKeys = new Set(rows.results.map(r => r.qid));
      }
      let addedCount = 0;
      for (const id of ids) {
        if (!existingRecordKeys.has(id)) addedCount++;
      }
      nextCount = Number(head.record_count || 0) + addedCount;
      data = mergeMemories(existing, data);
    } else {
      nextCount = Object.keys(data.records).length;
    }
    const result = await commit(db, owner, head, data, replace, nextCount, { since, base });
    if (result) return result;
    head = await profile(db, owner);
  }
  throw new Error("Concurrent updates, please retry");
}

async function sync(context, { course, namespace, migrateLegacyKv }) {
  const { request, env } = context;
  try {
    const dbError = requireSyncDb(env, request, METHODS);
    if (dbError) return dbError;
    const originError = checkAllowedOrigin(request, METHODS);
    if (originError) return originError;
    const db = env.SYNC_DB;
    const preflight = await runAuthPreflight({
      request,
      db,
      ipBucketPrefix: "sync:ip",
      authFailBucketPrefix: "sync:authfail",
      ipRpmLimit: parsePositiveInt(env?.SYNC_IP_RPM_LIMIT, DEFAULT_IP_RPM_LIMIT),
      authFailLimit: parsePositiveInt(env?.SYNC_AUTH_FAIL_LIMIT, DEFAULT_AUTH_FAIL_LIMIT),
      ipWindowMs: MINUTE_WINDOW_MS,
      authFailWindowMs: AUTH_FAIL_WINDOW_MS,
      methods: METHODS,
      ipLimitMessage: retryAfterSec => `同步请求过于频繁，请 ${retryAfterSec} 秒后再试`,
      authFailMessage: retryAfterSec => `口令校验失败次数过多，请 ${retryAfterSec} 秒后再试`,
      extraBatchQueries: ({ keyHash }) => (
        keyHash ? [prepareProfile(db, `${namespace}:v1:${keyHash}`)] : []
      ),
      onMissingColumn: () => ensureSyncRecordCountColumn(db),
    });
    if (preflight.errorResponse) return preflight.errorResponse;
    // Unknown, pending or disabled keys count as failed guesses to slow down online brute force.
    const {
      ipHash,
      keyHash: hex,
      hasValidKeyFormat,
      hasPrefetchedAccount,
      extraResults,
      noteAuthFailure,
    } = preflight;
    let account = preflight.account;
    if (!hasValidKeyFormat) {
      const rawKey = request.headers.get("X-Sync-Key");
      const keyError = !rawKey
        ? "缺少同步口令请求头 X-Sync-Key"
        : `同步口令长度需在 ${MIN_PASSPHRASE_LEN}～${MAX_PASSPHRASE_LEN} 个字符之间`;
      return jsonResponse({ error: keyError }, 400, request);
    }
    const owner = `${namespace}:v1:${hex}`;
    const prefetchedHead = extraResults[0]?.results?.[0] || null;
    const prefetchedAccountAndHead = hasPrefetchedAccount && extraResults.length > 0;
    const url = new URL(request.url);
    const summary = request.method === "GET" && url.searchParams.get("summary") === "1";
    const since = Number(url.searchParams.get("since") || 0);
    if (!Number.isSafeInteger(since) || since < 0) return jsonResponse({ error: "同步版本无效" }, 400, request);
    const base = since || Number(url.searchParams.get("base") || 0);
    if (!Number.isSafeInteger(base) || base < 0) return jsonResponse({ error: "本机版本无效" }, 400, request);
    if (!prefetchedAccountAndHead) {
      account = await getPassphraseAccount(db, hex);
    }
    if (account) {
      if (account.status === "pending") {
        await noteAuthFailure();
        return jsonResponse({ error: "该口令正在等待管理员审核批准，批准后即可开启云同步", code: "passphrase_pending" }, 403, request);
      }
      if (account.status !== "active" || !Number(account.sync_enabled)) {
        await noteAuthFailure();
        return jsonResponse({ error: "该口令的云同步权限已被管理员停用", code: "sync_disabled" }, 403, request);
      }
    }
    let head = prefetchedAccountAndHead
      ? (migrateLegacyKv ? await loadProfile(env, owner, prefetchedHead) : prefetchedHead)
      : (migrateLegacyKv ? await loadProfile(env, owner) : await profile(db, owner));
    if (!account && !head && !isAdminAccount(env, account, hex)) {
      const registered = await hasLegacySyncProfile(env, hex);
      if (!registered) await noteAuthFailure();
      if (!registered && isRegistrationPaused(env)) {
        return jsonResponse({ error: "已暂停新口令注册，仅允许已有口令同步，请先在首页提交口令申请并等待管理员批准", code: "registration_paused" }, 403, request);
      }
    }
    let input;
    if (request.method === "PUT") {
      const parsed = await readJsonBody(request, MAX_BODY_BYTES);
      if (!parsed.ok) {
        if (parsed.code === "payload_too_large") {
          return jsonResponse({ error: "同步数据超出 2 MB 上限" }, 413, request);
        }
        return jsonResponse({ error: "JSON 格式无效" }, 400, request);
      }
      const payload = parsed.data;
      const raw = payload?.data || payload;
      if (!raw?.records || typeof raw.records !== "object" || Array.isArray(raw.records) ||
          Object.entries(raw.records).some(([id, r]) => !/^[a-zA-Z0-9_-]{1,100}$/.test(id)
            || Object.hasOwn(Object.prototype, id) || !r || typeof r !== "object" || Array.isArray(r))) {
        return jsonResponse({ error: "题目记录无效" }, 400, request);
      }
      input = normalizeMemory(raw);
    }
    const replace = !!input && url.searchParams.get("force") === "1";
    const writtenCount = input ? Object.keys(input.records).length : 0;
    if (input) head = await writeChanges(db, owner, head, input, replace, base, since);
    const activityTask = (input && (writtenCount > 0 || replace))
      ? recordActivity(db, context, {
          keyHash: hex,
          action: "sync_push",
          course,
          detail: { changed: writtenCount, replace },
          ipHash,
          touchField: "last_sync_at",
          addSyncPush: 1,
        })
      : recordActivity(db, context, {
          keyHash: hex,
          action: "",
          course,
          ipHash,
          touchField: "last_sync_at",
        });
    if (typeof context?.waitUntil !== "function") {
      await activityTask;
    }
    const rev = head?.rev || 0;
    const reply = { backend: "d1", ok: true, exists: !!head, updatedAt: rev, rev };
    if (summary) {
      let recordCount = 0;
      if (head) {
        if (head.record_count !== undefined && head.record_count !== null && Number.isFinite(Number(head.record_count))) {
          recordCount = Number(head.record_count);
        } else {
          const countRow = await db.prepare("SELECT COUNT(*) AS n FROM sync_records WHERE owner = ?").bind(owner).first();
          recordCount = Number(countRow?.n) || 0;
        }
      }
      return jsonResponse({ ...reply, recordCount, data: null }, 200, request);
    }
    if (!head || since === rev) {
      return jsonResponse({ ...reply, data: null }, 200, request);
    }

    // Clients without a cursor (including older builds) receive a full snapshot.
    const reset = typeof head.reset === "boolean" ? head.reset : (base < head.epoch || base > rev);
    const rowList = Array.isArray(head.rows)
      ? head.rows
      : (await db.prepare(
          "SELECT qid, body FROM sync_records WHERE owner=? AND rev>? AND rev<=?"
        ).bind(owner, reset ? 0 : since, rev).all()).results;
    const records = Object.fromEntries(rowList.map(r => [r.qid, JSON.parse(r.body)]));
    return jsonResponse({ ...reply, reset, epoch: head.epoch, data: { ...JSON.parse(head.meta), records } }, 200, request);
  } catch (err) {
    logError("d1_sync_failed", err);
    return jsonResponse({ error: "同步暂未完成，请稍后重试" }, 503, request);
  }
}

export function createSyncHandler({ course, namespace = course, migrateLegacyKv = false }) {
  return context => sync(context, { course, namespace, migrateLegacyKv });
}
