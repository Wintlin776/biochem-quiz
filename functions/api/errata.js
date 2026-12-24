// Cloudflare Pages Function: /api/errata
// Accepts per-question and microscopy errata reports from learners and stores them
// in the D1 `question_errata` table for admin triage.

import {
  buildSecurityHeaders,
  consumeRateLimit,
  getClientIpHash,
  getPassphraseAccount,
  isAdminAccount,
  isAllowedOrigin,
  isMissingTableError,
  jsonWithSecurity,
  parsePositiveInt,
  readJsonBody,
  sha256Hex,
} from "../_lib/accounts.js";

const METHODS = "POST, OPTIONS";
const MAX_BODY_BYTES = 8 * 1024; // 8 KB
const MAX_NOTE_LENGTH = 500;
const MAX_QID_LENGTH = 120;
const MAX_CHAPTER_LENGTH = 80;
const MAX_QNUM_LENGTH = 40;
const MAX_EXCERPT_LENGTH = 240;

const MIN_KEY_LEN = 6;
const MAX_KEY_LEN = 128;

const DEFAULT_ANON_IP_RPM = 3;
const DEFAULT_AUTH_IP_RPM = 10;
const MINUTE_WINDOW_MS = 60_000;
const DEFAULT_DUP_WINDOW_MS = 10 * 60_000; // 10 minutes per question per reporter/IP

export const ALLOWED_COURSES = [
  "biochem",
  "histology",
  "immunology",
  "mayuan",
  "anatomy",
  "microscopy",
];
export const ALLOWED_COURSE_SET = new Set(ALLOWED_COURSES);

export const ALLOWED_CATEGORIES = [
  "wrong_answer",
  "typo",
  "translation",
  "broken_image",
  "other",
];
export const ALLOWED_CATEGORY_SET = new Set(ALLOWED_CATEGORIES);

export const CREATE_ERRATA_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS question_errata (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course TEXT NOT NULL,
    chapter TEXT NOT NULL DEFAULT '',
    question_id TEXT NOT NULL,
    question_num TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    stem_excerpt TEXT NOT NULL DEFAULT '',
    reporter_key_hash TEXT NOT NULL DEFAULT '',
    ip_hash TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open',
    resolution_note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )
`;

const CREATE_ERRATA_IDX_1 = `
  CREATE INDEX IF NOT EXISTS question_errata_status_time
  ON question_errata(status, created_at DESC)
`;
const CREATE_ERRATA_IDX_2 = `
  CREATE INDEX IF NOT EXISTS question_errata_course_status
  ON question_errata(course, status, created_at DESC)
`;

function jsonResponse(payload, status = 200, request = null, extraHeaders = {}) {
  return jsonWithSecurity(payload, status, request, METHODS, extraHeaders);
}

export async function ensureErrataTable(db) {
  await db.prepare(CREATE_ERRATA_TABLE_SQL).run();
  await db.prepare(CREATE_ERRATA_IDX_1).run();
  await db.prepare(CREATE_ERRATA_IDX_2).run();
}

async function runWithErrataTable(db, fn) {
  try {
    return await fn();
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
    await ensureErrataTable(db);
    return await fn();
  }
}

function normalizeShortText(val, maxLen) {
  if (val === undefined || val === null) return "";
  return String(val).replace(/\s+/g, " ").trim().slice(0, maxLen);
}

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
      return jsonResponse({ error: "不允许的跨域请求来源", code: "forbidden_origin" }, 403, request);
    }
    if (!env?.SYNC_DB) {
      return jsonResponse({ error: "尚未绑定 D1 数据库 SYNC_DB" }, 503, request);
    }

    const db = env.SYNC_DB;
    const nowMs = Date.now();
    const ipHash = await getClientIpHash(request);

    // Optional passphrase identification: active accounts get higher rate limits
    // and attach reporter_key_hash; anonymous learners are allowed with stricter IP limits.
    let reporterKeyHash = "";
    let isActiveAccount = false;
    const rawKey = request.headers.get("X-Sync-Key");
    if (typeof rawKey === "string") {
      const trimmedKey = rawKey.trim();
      if (trimmedKey.length >= MIN_KEY_LEN && trimmedKey.length <= MAX_KEY_LEN) {
        const keyHash = await sha256Hex(trimmedKey);
        const account = await getPassphraseAccount(db, keyHash);
        if ((account && account.status === "active") || isAdminAccount(env, account, keyHash)) {
          reporterKeyHash = keyHash;
          isActiveAccount = true;
        }
      }
    }

    // Per-IP rate limit (stricter for unauthenticated IPs than active passphrase accounts)
    const ipLimit = isActiveAccount
      ? parsePositiveInt(env?.ERRATA_AUTH_IP_RPM, DEFAULT_AUTH_IP_RPM)
      : parsePositiveInt(env?.ERRATA_ANON_IP_RPM, DEFAULT_ANON_IP_RPM);
    const ipBucket = isActiveAccount ? `errata:auth:ip:${ipHash}` : `errata:anon:ip:${ipHash}`;
    const ipRate = await consumeRateLimit(db, ipBucket, ipLimit, nowMs + MINUTE_WINDOW_MS, nowMs);
    if (!ipRate.allowed) {
      return jsonResponse({
        error: `提交过于频繁，请 ${ipRate.retryAfterSec} 秒后再试`,
        code: "rate_limited",
      }, 429, request, { "Retry-After": String(ipRate.retryAfterSec) });
    }

    const parsed = await readJsonBody(request, MAX_BODY_BYTES);
    if (!parsed.ok) {
      return jsonResponse({ error: parsed.error, code: parsed.code }, parsed.status, request);
    }
    const body = parsed.data;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonResponse({ error: "请求体格式无效", code: "invalid_payload" }, 400, request);
    }

    const course = typeof body.course === "string" ? body.course.trim() : "";
    if (!ALLOWED_COURSE_SET.has(course)) {
      return jsonResponse({ error: "无效的学科标识", code: "invalid_course" }, 400, request);
    }

    const questionId = typeof body.questionId === "string" ? body.questionId.trim() : "";
    if (!questionId || questionId.length > MAX_QID_LENGTH) {
      return jsonResponse({ error: "无效的题目编号", code: "invalid_question_id" }, 400, request);
    }

    const category = typeof body.category === "string" ? body.category.trim() : "";
    if (!ALLOWED_CATEGORY_SET.has(category)) {
      return jsonResponse({ error: "请选择有效的问题类型", code: "invalid_category" }, 400, request);
    }

    if (body.note !== undefined && body.note !== null && typeof body.note !== "string") {
      return jsonResponse({ error: "补充说明格式无效", code: "invalid_note" }, 400, request);
    }
    const note = typeof body.note === "string" ? body.note.trim() : "";
    if (note.length > MAX_NOTE_LENGTH) {
      return jsonResponse({
        error: `补充说明不能超过 ${MAX_NOTE_LENGTH} 字`,
        code: "note_too_long",
      }, 400, request);
    }

    const chapter = normalizeShortText(body.chapter, MAX_CHAPTER_LENGTH);
    const questionNum = normalizeShortText(body.questionNum, MAX_QNUM_LENGTH);
    const stemExcerpt = normalizeShortText(body.stemExcerpt, MAX_EXCERPT_LENGTH);

    // Per-question duplicate throttle (prevents rapid repeat reports on the same question)
    const dupWindowMs = parsePositiveInt(env?.ERRATA_DUP_WINDOW_MS, DEFAULT_DUP_WINDOW_MS);
    const dupActor = reporterKeyHash || ipHash;
    const dupHash = (await sha256Hex(`${dupActor}:${course}:${questionId}`)).slice(0, 24);
    const dupRate = await consumeRateLimit(
      db,
      `errata:dup:${dupHash}`,
      1,
      nowMs + dupWindowMs,
      nowMs
    );
    if (!dupRate.allowed) {
      return jsonResponse({
        error: `该题目刚刚已提交过勘误，请 ${dupRate.retryAfterSec} 秒后再试`,
        code: "duplicate_report",
      }, 429, request, { "Retry-After": String(dupRate.retryAfterSec) });
    }

    const inserted = await runWithErrataTable(db, async () => {
      return await db.prepare(
        `INSERT INTO question_errata (
          course, chapter, question_id, question_num, category, note, stem_excerpt,
          reporter_key_hash, ip_hash, status, resolution_note, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', '', ?, ?)
        RETURNING id, status, created_at`
      ).bind(
        course,
        chapter,
        questionId,
        questionNum,
        category,
        note,
        stemExcerpt,
        reporterKeyHash,
        ipHash,
        nowMs,
        nowMs
      ).first();
    });

    return jsonResponse({
      ok: true,
      id: Number(inserted?.id || 0),
      status: inserted?.status || "open",
      createdAt: Number(inserted?.created_at || nowMs),
    }, 201, request);
  } catch (err) {
    console.error(JSON.stringify({
      level: "error",
      event: "errata_post_failed",
      message: String(err?.message || err),
      ts: new Date().toISOString(),
    }));
    return jsonResponse({ error: "提交勘误失败，请稍后重试" }, 500, request);
  }
}
