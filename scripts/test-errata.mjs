import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import * as errataFn from "../functions/api/errata.js";
import * as adminFn from "../functions/api/admin.js";

const sql = new DatabaseSync(":memory:");
// Load base schema WITHOUT question_errata first to verify auto-table creation
const fullSchema = readFileSync(new URL("./d1-schema.sql", import.meta.url), "utf8");
const baseSchema = fullSchema.split("CREATE TABLE IF NOT EXISTS question_errata")[0];
sql.exec(baseSchema);

const RETURNS_ROWS_RE = /^\s*(?:SELECT|WITH|PRAGMA|EXPLAIN)\b|\bRETURNING\b/i;
const db = {
  prepare(text) {
    const makeRunner = args => ({
      first: async () => sql.prepare(text).get(...args),
      all: async () => ({ results: sql.prepare(text).all(...args) }),
      run: async () => ({ meta: sql.prepare(text).run(...args) }),
      _batchExec: () => {
        const stmt = sql.prepare(text);
        return RETURNS_ROWS_RE.test(text)
          ? { results: stmt.all(...args), success: true, meta: { changes: 0 } }
          : { results: [], success: true, meta: stmt.run(...args) };
      },
    });
    return {
      first: async () => sql.prepare(text).get(),
      all: async () => ({ results: sql.prepare(text).all() }),
      run: async () => ({ meta: sql.prepare(text).run() }),
      bind: (...args) => makeRunner(args),
    };
  },
  async batch(items) {
    sql.exec("BEGIN");
    try {
      const out = [];
      for (const it of items) out.push(it._batchExec());
      sql.exec("COMMIT");
      return out;
    } catch (err) {
      sql.exec("ROLLBACK");
      throw err;
    }
  },
};

const sha256 = s => createHash("sha256").update(s).digest("hex");
const adminKey = "owner-admin-pass-errata";
const adminHash = sha256(adminKey);
const memberKey = "active-member-pass-errata";
const memberHash = sha256(memberKey);
const now = Date.now();

sql.prepare(
  `INSERT INTO passphrase_accounts (
    key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
    ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total,
    last_seen_at, last_ai_at, last_sync_at, created_at, updated_at
  ) VALUES (?, '管理员', '主口令', 'active', 1, 1, 1, NULL, 0, 0, 0, 0, 0, 0, ?, ?)`
).run(adminHash, now, now);

sql.prepare(
  `INSERT INTO passphrase_accounts (
    key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
    ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total,
    last_seen_at, last_ai_at, last_sync_at, created_at, updated_at
  ) VALUES (?, '小明', 'ac****ta', 'active', 0, 1, 0, NULL, 0, 0, 0, 0, 0, 0, ?, ?)`
).run(memberHash, now, now);

const env = {
  SYNC_DB: db,
  ERRATA_ANON_IP_RPM: "2",
  ERRATA_AUTH_IP_RPM: "5",
};

const ctxFor = (path, method, { key, body, rawBody, ip = "198.51.100.10", origin = "https://biochem-quiz-alo.pages.dev", envOverrides = null } = {}) => {
  const headers = { "Content-Type": "application/json", "CF-Connecting-IP": ip };
  if (key) headers["X-Sync-Key"] = key;
  if (origin !== null) headers["Origin"] = origin;
  return {
    request: new Request(`https://biochem-quiz-alo.pages.dev${path}`, {
      method,
      headers,
      body: rawBody !== undefined ? rawBody : (body !== undefined ? JSON.stringify(body) : undefined),
    }),
    env: envOverrides ? { ...env, ...envOverrides } : env,
  };
};

// 1. OPTIONS preflight
const optRes = await errataFn.onRequestOptions(ctxFor("/api/errata", "OPTIONS"));
assert.equal(optRes.status, 204);
assert.equal(optRes.headers.get("Access-Control-Allow-Origin"), "https://biochem-quiz-alo.pages.dev");

// 2. Forbidden origin rejected
const badOriginRes = await errataFn.onRequestPost(ctxFor("/api/errata", "POST", {
  origin: "https://evil.example.com",
  body: { course: "biochem", questionId: "bc_1", category: "typo" },
}));
assert.equal(badOriginRes.status, 403);

// 3. Admin GET ?resource=errata before table exists returns empty cleanly
const emptyAdminRes = await adminFn.onRequestGet(ctxFor("/api/admin?resource=errata", "GET", { key: adminKey }));
assert.equal(emptyAdminRes.status, 200);
const emptyAdminData = await emptyAdminRes.json();
assert.equal(emptyAdminData.openCount, 0);
assert.deepEqual(emptyAdminData.errata, []);

// 4. Valid anonymous submission auto-creates question_errata and returns HTTP 201
const anonRes = await errataFn.onRequestPost(ctxFor("/api/errata", "POST", {
  ip: "203.0.113.5",
  body: {
    course: "biochem",
    chapter: "第 3 章",
    questionId: "ch3_q14",
    questionNum: "14",
    category: "wrong_answer",
    note: "第9版教材第65页指出Km增大。",
    stemExcerpt: "关于竞争性抑制剂对酶促反应动力学的影响，下列叙述正确的是：",
  },
}));
assert.equal(anonRes.status, 201);
const anonData = await anonRes.json();
assert.equal(anonData.ok, true);
assert.ok(anonData.id > 0);
assert.equal(anonData.status, "open");

// Verify no raw IP or passphrase is stored in question_errata
const storedAnon = sql.prepare("SELECT * FROM question_errata WHERE id = ?").get(anonData.id);
assert.equal(storedAnon.reporter_key_hash, "");
assert.notEqual(storedAnon.ip_hash, "203.0.113.5");
assert.equal(storedAnon.ip_hash.length, 24);

// 5. Duplicate submission on same question within window returns 429 with Retry-After
const dupRes = await errataFn.onRequestPost(ctxFor("/api/errata", "POST", {
  ip: "203.0.113.5",
  body: {
    course: "biochem",
    chapter: "第 3 章",
    questionId: "ch3_q14",
    questionNum: "14",
    category: "wrong_answer",
    note: "重复提交",
  },
}));
assert.equal(dupRes.status, 429);
assert.ok(Number(dupRes.headers.get("Retry-After")) >= 1);

// 6. Anonymous IP rate limit (ERRATA_ANON_IP_RPM = 2, already used 2 calls above)
const anonRateRes = await errataFn.onRequestPost(ctxFor("/api/errata", "POST", {
  ip: "203.0.113.5",
  body: {
    course: "histology",
    chapter: "第 1 章",
    questionId: "his_q2",
    questionNum: "2",
    category: "typo",
  },
}));
assert.equal(anonRateRes.status, 429);
assert.ok(Number(anonRateRes.headers.get("Retry-After")) >= 1);

// 7. Authenticated active member gets higher rate limit and records hashed key (not raw key)
const authRes1 = await errataFn.onRequestPost(ctxFor("/api/errata", "POST", {
  key: memberKey,
  ip: "203.0.113.9",
  body: {
    course: "microscopy",
    chapter: "光镜 · 第 1 章 细胞与组织概览",
    questionId: "light:001",
    questionNum: "001",
    category: "broken_image",
    note: "图片加载失败",
    stemExcerpt: "箭头指的是什么？",
  },
}));
assert.equal(authRes1.status, 201);
const authData1 = await authRes1.json();
const storedAuth = sql.prepare("SELECT * FROM question_errata WHERE id = ?").get(authData1.id);
assert.equal(storedAuth.reporter_key_hash, memberHash);
assert.notEqual(storedAuth.reporter_key_hash, memberKey);

// 8. Validation errors: invalid category, note > 500 chars, invalid course, payload > 8KB
const badCatRes = await errataFn.onRequestPost(ctxFor("/api/errata", "POST", {
  key: memberKey,
  ip: "203.0.113.9",
  body: { course: "biochem", questionId: "q99", category: "invalid_cat" },
}));
assert.equal(badCatRes.status, 400);

const longNoteRes = await errataFn.onRequestPost(ctxFor("/api/errata", "POST", {
  key: memberKey,
  ip: "203.0.113.9",
  body: { course: "biochem", questionId: "q99", category: "typo", note: "a".repeat(501) },
}));
assert.equal(longNoteRes.status, 400);

const badCourseRes = await errataFn.onRequestPost(ctxFor("/api/errata", "POST", {
  key: memberKey,
  ip: "203.0.113.9",
  body: { course: "unknown_course", questionId: "q99", category: "typo" },
}));
assert.equal(badCourseRes.status, 400);

const bigPayloadRes = await errataFn.onRequestPost(ctxFor("/api/errata", "POST", {
  key: memberKey,
  ip: "203.0.113.11",
  rawBody: JSON.stringify({ course: "biochem", questionId: "q100", category: "other", note: "x".repeat(9000) }),
}));
assert.equal(bigPayloadRes.status, 413);

// 9. Admin triage: non-admin blocked
assert.equal((await adminFn.onRequestGet(ctxFor("/api/admin?resource=errata", "GET"))).status, 401);
assert.equal((await adminFn.onRequestGet(ctxFor("/api/admin?resource=errata", "GET", { key: memberKey }))).status, 403);

// 10. Admin GET ?resource=errata lists all & filters by course/category/status
const listAllRes = await adminFn.onRequestGet(ctxFor("/api/admin?resource=errata", "GET", { key: adminKey }));
assert.equal(listAllRes.status, 200);
const listAll = await listAllRes.json();
assert.equal(listAll.openCount, 2);
assert.equal(listAll.errata.length, 2);
const microItem = listAll.errata.find(e => e.course === "microscopy");
assert.equal(microItem.reporterLabel, "小明");
const biochemItem = listAll.errata.find(e => e.course === "biochem");
assert.equal(biochemItem.reporterLabel, "匿名访客");

const filterCourseRes = await adminFn.onRequestGet(ctxFor("/api/admin?resource=errata&course=microscopy&category=broken_image", "GET", { key: adminKey }));
assert.equal(filterCourseRes.status, 200);
const filterCourse = await filterCourseRes.json();
assert.equal(filterCourse.errata.length, 1);
assert.equal(filterCourse.errata[0].questionId, "light:001");

// 11. Admin PATCH status + resolutionNote persists
const patchRes = await adminFn.onRequestPatch(ctxFor("/api/admin", "PATCH", {
  key: adminKey,
  body: {
    resource: "errata",
    errataId: biochemItem.id,
    status: "resolved",
    resolutionNote: "已核对第9版教材并修正答案",
  },
}));
assert.equal(patchRes.status, 200);
const patchData = await patchRes.json();
assert.equal(patchData.item.status, "resolved");
assert.equal(patchData.item.resolutionNote, "已核对第9版教材并修正答案");

// Verify openCount decreased to 1
const listOpenRes = await adminFn.onRequestGet(ctxFor("/api/admin?resource=errata&status=open", "GET", { key: adminKey }));
const listOpen = await listOpenRes.json();
assert.equal(listOpen.openCount, 1);
assert.equal(listOpen.errata.length, 1);

// Verify dashboard summary includes openErrataCount
const dashRes = await adminFn.onRequestGet(ctxFor("/api/admin", "GET", { key: adminKey }));
const dashData = await dashRes.json();
assert.equal(dashData.summary.openErrataCount, 1);

// 12. Admin DELETE removes spam entry
const delRes = await adminFn.onRequestDelete(ctxFor("/api/admin", "DELETE", {
  key: adminKey,
  body: { resource: "errata", errataId: microItem.id },
}));
assert.equal(delRes.status, 200);

const afterDelRes = await adminFn.onRequestGet(ctxFor("/api/admin?resource=errata", "GET", { key: adminKey }));
const afterDel = await afterDelRes.json();
assert.equal(afterDel.errata.length, 1);
assert.equal(afterDel.openCount, 0);

console.log("OK: errata submission, auto-table creation, validation, payload cap, CORS, anon/auth IP rate limits, duplicate throttle, admin filter/patch/delete");
