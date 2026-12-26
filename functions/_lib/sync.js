// Shared Cloudflare Pages progress sync handler.

import {
  MAX_PASSPHRASE_LEN,
  MIN_PASSPHRASE_LEN,
  checkAllowedOrigin,
  consumeRateLimit,
  createOptionsHandler,
  ensureSyncRecordCountColumn,
  getClientIpHash,
  getPassphraseAccount,
  hasLegacySyncProfile,
  isAdminAccount,
  isMissingColumnError,
  isMissingTableError,
  isTruthyFlag,
  jsonWithSecurity,
  logError,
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
} from "./accounts.js";

const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB

const METHODS = "GET, PUT, OPTIONS";
const DEFAULT_IP_RPM_LIMIT = 240;
const DEFAULT_AUTH_FAIL_LIMIT = 20;
const MINUTE_WINDOW_MS = 60_000;
const AUTH_FAIL_WINDOW_MS = 600_000;

function jsonResponse(payload, status = 200, request = null, extraHeaders = {}) {
  return jsonWithSecurity(payload, status, request, METHODS, extraHeaders);
}

async function resolveStorageKey(request, namespace) {
  const raw = request.headers.get("X-Sync-Key");
  if (!raw) {
    return { error: "缺少同步口令请求头 X-Sync-Key" };
  }
  const trimmed = raw.trim();
  if (trimmed.length < MIN_PASSPHRASE_LEN || trimmed.length > MAX_PASSPHRASE_LEN) {
    return { error: `同步口令长度需在 ${MIN_PASSPHRASE_LEN}～${MAX_PASSPHRASE_LEN} 个字符之间` };
  }
  const hex = await sha256Hex(trimmed);
  return { owner: `${namespace}:v1:${hex}`, hex };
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

function tsOf(obj) {
  if (!obj || typeof obj !== "object") return 0;
  return Number(obj.updatedAt || obj.lastReviewedAt || 0) || 0;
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
  return {
    version: 1,
    updatedAt: Number(base.updatedAt) || now,
    prefsUpdatedAt: Number(base.prefsUpdatedAt) || 0,
    sessionUpdatedAt: Number(base.sessionUpdatedAt) || 0,
    records,
    prefs,
    lastSession,
    examHistory,
  };
}

const MAX_TAGS_PER_QUESTION = 10;
const MAX_TAG_LENGTH = 24;

function normalizeTagName(raw) {
  if (typeof raw !== "string") return "";
  const cleaned = raw.trim().replace(/\s+/g, " ").slice(0, MAX_TAG_LENGTH);
  if (!cleaned || Object.hasOwn(Object.prototype, cleaned)) return "";
  return cleaned;
}

function extractTagMeta(rec) {
  const out = Object.create(null);
  if (!rec || typeof rec !== "object") return out;
  const fallbackTs = tsOf(rec);
  if (rec.tagMeta && typeof rec.tagMeta === "object" && !Array.isArray(rec.tagMeta)) {
    for (const [rawKey, val] of Object.entries(rec.tagMeta)) {
      const tag = normalizeTagName(rawKey);
      if (!tag || !val || typeof val !== "object") continue;
      const ts = Number(val.ts) || 0;
      const active = Boolean(val.active);
      const prev = out[tag];
      if (!prev || ts > prev.ts || (ts === prev.ts && active && !prev.active)) {
        out[tag] = { active, ts };
      }
    }
  }
  if (Array.isArray(rec.tags)) {
    for (const rawTag of rec.tags) {
      const tag = normalizeTagName(rawTag);
      if (!tag) continue;
      if (!out[tag]) {
        out[tag] = { active: true, ts: fallbackTs };
      }
    }
  }
  return out;
}

function mergeTagMeta(a, b) {
  const ma = extractTagMeta(a);
  const mb = extractTagMeta(b);
  const keys = new Set([...Object.keys(ma), ...Object.keys(mb)]);
  if (!keys.size) return { tags: null, tagMeta: null, maxTs: 0 };

  const mergedMeta = Object.create(null);
  let maxTs = 0;
  for (const tag of [...keys].sort()) {
    const ea = ma[tag];
    const eb = mb[tag];
    let chosen;
    if (!ea) chosen = eb;
    else if (!eb) chosen = ea;
    else if (eb.ts > ea.ts) chosen = eb;
    else if (ea.ts > eb.ts) chosen = ea;
    else chosen = { active: Boolean(ea.active || eb.active), ts: ea.ts };
    mergedMeta[tag] = { active: Boolean(chosen.active), ts: Number(chosen.ts) || 0 };
    if (mergedMeta[tag].ts > maxTs) maxTs = mergedMeta[tag].ts;
  }

  let activeEntries = Object.entries(mergedMeta).filter(([, v]) => v.active);
  if (activeEntries.length > MAX_TAGS_PER_QUESTION) {
    activeEntries.sort((x, y) => (y[1].ts - x[1].ts) || (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
    const keep = new Set(activeEntries.slice(0, MAX_TAGS_PER_QUESTION).map(([k]) => k));
    for (const [k, v] of activeEntries) {
      if (!keep.has(k)) mergedMeta[k] = { active: false, ts: v.ts };
    }
    activeEntries = activeEntries.filter(([k]) => keep.has(k));
  }

  const tags = activeEntries.map(([k]) => k).sort();
  const plainMeta = {};
  for (const k of Object.keys(mergedMeta).sort()) {
    plainMeta[k] = mergedMeta[k];
  }
  return { tags, tagMeta: plainMeta, maxTs };
}

function mergeRecord(a, b) {
  if (!a) return b;
  if (!b) return a;
  const ta = tsOf(a);
  const tb = tsOf(b);
  const newer = tb >= ta ? b : a;
  const older = tb >= ta ? a : b;
  const merged = Object.assign({}, older, newer);

  // Preserve non-empty note if only one side has one and timestamps don't show an explicit newer clear
  const newerNote = typeof newer.note === "string" ? newer.note : "";
  const olderNote = typeof older.note === "string" ? older.note : "";
  if (!newerNote.trim() && olderNote.trim() && (!newer.updatedAt || older.updatedAt === newer.updatedAt || tb === ta)) {
    merged.note = olderNote;
  }

  // Deterministic per-tag LWW set merging (preserves tombstones to prevent tag resurrection)
  const tagMerged = mergeTagMeta(a, b);
  if (tagMerged.tagMeta) {
    merged.tags = tagMerged.tags;
    merged.tagMeta = tagMerged.tagMeta;
  }

  // Keep highest attempts / wrongCount defensively when merging concurrent offline edits
  merged.attempts = Math.max(Number(a.attempts) || 0, Number(b.attempts) || 0);
  merged.wrongCount = Math.max(Number(a.wrongCount) || 0, Number(b.wrongCount) || 0);

  // Merge distractor choice counts via per-key maximum
  const wcA = a.wrongChoices && typeof a.wrongChoices === "object" && !Array.isArray(a.wrongChoices) ? a.wrongChoices : null;
  const wcB = b.wrongChoices && typeof b.wrongChoices === "object" && !Array.isArray(b.wrongChoices) ? b.wrongChoices : null;
  if (wcA || wcB) {
    const wcKeys = new Set([
      ...(wcA ? Object.keys(wcA) : []),
      ...(wcB ? Object.keys(wcB) : []),
    ]);
    const mergedChoices = {};
    let hasChoices = false;
    for (const rawKey of [...wcKeys].sort()) {
      const k = String(rawKey || "").trim().slice(0, 12);
      if (!k || Object.hasOwn(Object.prototype, k)) continue;
      const ca = wcA ? Math.max(0, Math.floor(Number(wcA[rawKey]) || 0)) : 0;
      const cb = wcB ? Math.max(0, Math.floor(Number(wcB[rawKey]) || 0)) : 0;
      const best = Math.max(ca, cb);
      if (best > 0) {
        mergedChoices[k] = best;
        hasChoices = true;
      }
    }
    if (hasChoices) {
      merged.wrongChoices = mergedChoices;
    } else if (Object.hasOwn(merged, "wrongChoices")) {
      merged.wrongChoices = {};
    }
  }

  // Merge errorCause via LWW errorCauseUpdatedAt timestamp
  const ecTsA = Number(a.errorCauseUpdatedAt) || 0;
  const ecTsB = Number(b.errorCauseUpdatedAt) || 0;
  const ecA = typeof a.errorCause === "string" ? a.errorCause.trim().slice(0, 24) : "";
  const ecB = typeof b.errorCause === "string" ? b.errorCause.trim().slice(0, 24) : "";
  if (ecTsA || ecTsB || ecA || ecB || Object.hasOwn(merged, "errorCause")) {
    if (ecTsB > ecTsA) {
      merged.errorCause = ecB;
      merged.errorCauseUpdatedAt = ecTsB;
    } else if (ecTsA > ecTsB) {
      merged.errorCause = ecA;
      merged.errorCauseUpdatedAt = ecTsA;
    } else {
      merged.errorCause = ecA && ecB ? (ecA <= ecB ? ecA : ecB) : (ecA || ecB);
      merged.errorCauseUpdatedAt = ecTsA;
    }
  }

  // Carry wrongReviewStreak from the newer timestamped record (max on exact tie)
  const hasStreakA = Number.isFinite(Number(a.wrongReviewStreak));
  const hasStreakB = Number.isFinite(Number(b.wrongReviewStreak));
  if (hasStreakA || hasStreakB) {
    if (ta === tb) {
      merged.wrongReviewStreak = Math.max(
        hasStreakA ? Math.max(0, Math.floor(Number(a.wrongReviewStreak))) : 0,
        hasStreakB ? Math.max(0, Math.floor(Number(b.wrongReviewStreak))) : 0
      );
    } else {
      const newerStreak = Number(newer.wrongReviewStreak);
      const olderStreak = Number(older.wrongReviewStreak);
      merged.wrongReviewStreak = Number.isFinite(newerStreak)
        ? Math.max(0, Math.floor(newerStreak))
        : (Number.isFinite(olderStreak) ? Math.max(0, Math.floor(olderStreak)) : 0);
    }
  }

  merged.updatedAt = Math.max(ta, tb, tagMerged.maxTs, Number(merged.errorCauseUpdatedAt) || 0);
  return merged;
}

function mergeMemories(existingRaw, incomingRaw) {
  const existing = normalizeMemory(existingRaw);
  const incoming = normalizeMemory(incomingRaw);

  const mergedRecords = Object.create(null);
  const allIds = new Set([...Object.keys(existing.records), ...Object.keys(incoming.records)]);
  for (const id of allIds) {
    mergedRecords[id] = mergeRecord(existing.records[id], incoming.records[id]);
  }

  // Deduplicate examHistory by date timestamp, newest first
  const examMap = new Map();
  for (const item of [...existing.examHistory, ...incoming.examHistory]) {
    if (item && typeof item === "object" && item.date) {
      const prev = examMap.get(item.date);
      if (!prev) {
        examMap.set(item.date, item);
      } else {
        const prevPending = Number(prev.pendingSelfGrade) || 0;
        const nextPending = Number(item.pendingSelfGrade) || 0;
        examMap.set(item.date, nextPending <= prevPending ? { ...prev, ...item } : { ...item, ...prev });
      }
    }
  }
  const mergedExams = Array.from(examMap.values())
    .sort((x, y) => (Number(y.date) || 0) - (Number(x.date) || 0))
    .slice(0, 20);

  const useIncomingPrefs = incoming.prefsUpdatedAt > existing.prefsUpdatedAt;
  const useIncomingSession = incoming.sessionUpdatedAt > existing.sessionUpdatedAt;

  return {
    version: 1,
    updatedAt: Math.max(Date.now(), existing.updatedAt, incoming.updatedAt),
    prefsUpdatedAt: Math.max(existing.prefsUpdatedAt, incoming.prefsUpdatedAt),
    sessionUpdatedAt: Math.max(existing.sessionUpdatedAt, incoming.sessionUpdatedAt),
    records: mergedRecords,
    prefs: useIncomingPrefs ? incoming.prefs : existing.prefs,
    lastSession: useIncomingSession ? incoming.lastSession : existing.lastSession,
    examHistory: mergedExams,
  };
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
    const nowMs = Date.now();
    const [ipHash, keyInfo] = await Promise.all([
      getClientIpHash(request),
      resolveStorageKey(request, namespace),
    ]);
    const { owner, hex, error: keyError } = keyInfo;
    const ipRpmLimit = parsePositiveInt(env?.SYNC_IP_RPM_LIMIT, DEFAULT_IP_RPM_LIMIT);
    const ipExpiresAtMs = nowMs + MINUTE_WINDOW_MS;
    const ipBucket = `sync:ip:${ipHash}`;
    const authFailLimit = parsePositiveInt(env?.SYNC_AUTH_FAIL_LIMIT, DEFAULT_AUTH_FAIL_LIMIT);
    const failBucket = `sync:authfail:${ipHash}`;

    let ipRate;
    let failLock;
    let account = null;
    let prefetchedHead = null;
    let prefetchedAccountAndHead = false;

    if (typeof db.batch === "function") {
      try {
        const preflightQueries = [
          prepareConsumeRateLimit(db, ipBucket, ipExpiresAtMs, nowMs),
          preparePeekRateLimit(db, failBucket),
        ];
        if (!keyError) {
          preflightQueries.push(
            prepareGetPassphraseAccount(db, hex),
            prepareProfile(db, owner),
          );
        }
        const preflightResults = await db.batch(preflightQueries);
        ipRate = parseConsumeRateLimitRow(preflightResults[0]?.results?.[0], ipRpmLimit, ipExpiresAtMs, nowMs);
        failLock = parsePeekRateLimitRow(preflightResults[1]?.results?.[0], authFailLimit, nowMs);
        if (!keyError) {
          account = preflightResults[2]?.results?.[0] || null;
          prefetchedHead = preflightResults[3]?.results?.[0] || null;
          prefetchedAccountAndHead = true;
        }
      } catch (err) {
        if (isMissingColumnError(err)) {
          await ensureSyncRecordCountColumn(db);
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

    if (!ipRate.allowed) {
      return jsonResponse({
        error: `同步请求过于频繁，请 ${ipRate.retryAfterSec} 秒后再试`,
        code: "rate_limited",
      }, 429, request, { "Retry-After": String(ipRate.retryAfterSec) });
    }
    if (!failLock.allowed) {
      return jsonResponse({
        error: `口令校验失败次数过多，请 ${failLock.retryAfterSec} 秒后再试`,
        code: "rate_limited",
      }, 429, request, { "Retry-After": String(failLock.retryAfterSec) });
    }
    // Unknown, pending or disabled keys count as failed guesses to slow down online brute force.
    const noteAuthFailure = () => consumeRateLimit(db, failBucket, authFailLimit, nowMs + AUTH_FAIL_WINDOW_MS, nowMs);
    if (keyError) return jsonResponse({ error: keyError }, 400, request);
    const url = new URL(request.url);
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
