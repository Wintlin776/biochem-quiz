import {
  COURSE_ID_SET, checkAllowedOrigin, consumeRateLimit, createOptionsHandler, getPassphraseAccount,
  hasLegacySyncProfile, isAdminAccount, jsonWithSecurity, logError, readJsonBody,
  requireSyncDb, runAuthPreflight, sha256Hex,
} from "../_lib/accounts.js";
import { corrections, forumFeed, readComments, writeComment, deleteComment } from "../_lib/corrections.js";

const methods = "GET, POST, OPTIONS";
export const onRequestOptions = createOptionsHandler(methods);

async function handle({ request, env }, writing) {
  const reply = (data, status = 200) => jsonWithSecurity(data, status, request, methods);
  try {
    const error = checkAllowedOrigin(request, methods) || requireSyncDb(env, request, methods);
    if (error) return error;
    const db = env.SYNC_DB;
    const params = new URL(request.url).searchParams;
    const view = params.get("view");
    const course = params.get("course");
    if (!writing && view === "forum") {
      const targetCourse = !course || course === "all" ? "all" : course;
      if (targetCourse !== "all" && !COURSE_ID_SET.has(targetCourse)) {
        return reply({ error: "无效学科" }, 400);
      }
      const key = request.headers.get("X-Sync-Key")?.trim();
      const hash = key ? await sha256Hex(key) : "";
      return reply(await forumFeed(db, targetCourse, hash));
    }
    if (!COURSE_ID_SET.has(course)) return reply({ error: "无效学科" }, 400);
    if (!writing) {
      const key = request.headers.get("X-Sync-Key")?.trim();
      const hash = key ? await sha256Hex(key) : "";
      if (params.has("thread")) {
        const before = Number(params.get("before") || Number.MAX_SAFE_INTEGER);
        if (!Number.isSafeInteger(before) || before < 1) return reply({ error: "分页参数无效" }, 400);
        const account = hash ? await getPassphraseAccount(db, hash) : null;
        return reply(await readComments(db, course, params.get("thread"), hash,
          isAdminAccount(env, account, hash), before));
      }
      return reply(await corrections(db, course, hash));
    }

    const auth = await runAuthPreflight({
      request, db, methods, ipBucketPrefix: "corrections:ip", ipRpmLimit: 120,
      authFailBucketPrefix: "corrections:fail", authFailLimit: 20,
    });
    if (auth.errorResponse) return auth.errorResponse;
    if (!auth.hasValidKeyFormat) {
      await auth.noteAuthFailure();
      return reply({ error: "请先在首页登录" }, 401);
    }
    const { keyHash } = auth;
    const account = auth.hasPrefetchedAccount ? auth.account : await getPassphraseAccount(db, keyHash);
    const allowed = account ? account.status === "active" :
      isAdminAccount(env, null, keyHash) || await hasLegacySyncProfile(env, keyHash, { ignoreMissingTable: true });
    if (!allowed) {
      await auth.noteAuthFailure();
      return reply({ error: "请使用已启用的口令登录" }, 403);
    }
    const parsed = await readJsonBody(request, 4096);
    if (!parsed.ok) return reply({ error: parsed.error }, parsed.status);
    const { chapter, question, reason, action, content, id } = parsed.data || {};
    if (action === "comment" || action === "delete_comment") {
      if (typeof question !== "string" || !question) return reply({ error: "请选择题目" }, 400);
      if (action === "delete_comment") {
        if (!Number.isSafeInteger(id)) return reply({ error: "评论编号无效" }, 400);
        const result = await deleteComment(db, course, question, keyHash, isAdminAccount(env, account, keyHash), id);
        return result.meta.changes ? reply({ ok: true }) : reply({ error: "评论不存在或无权删除" }, 403);
      }
      if (typeof content !== "string" || !content.trim() || content.trim().length > 500) {
        return reply({ error: "请输入 1 至 500 字评论" }, 400);
      }
      const now = Date.now();
      const rate = await consumeRateLimit(db, "comments:" + keyHash, 10, now + 60000, now);
      if (!rate.allowed) return reply({ error: "评论过于频繁，请稍后再试" }, 429);
      const result = await writeComment(db, course, question, keyHash, content.trim());
      return result.meta.changes ? reply({ ok: true }, 201) : reply({ error: "请先提交题目反馈" }, 404);
    }
    if (!Number.isSafeInteger(chapter) || chapter < 1 || typeof question !== "string"
        || !["quality", "scope"].includes(reason)) return reply({ error: "反馈参数无效" }, 400);

    // Verify against the deployed course shard, including IDs shared by multiple courses.
    const path = (course === "biochem" ? "" : "/" + course)
      + "/data/shards/ch" + String(chapter).padStart(2, "0") + ".json";
    const shard = await env.ASSETS.fetch(new URL(path, request.url).href);
    if (!shard.ok || !(await shard.json()).some(q => q.id === question && q.chapter === chapter)) {
      return reply({ error: "题目不存在，请刷新题库" }, 404);
    }
    return reply(await corrections(db, course, keyHash, { chapter, question, reason }));
  } catch (err) {
    logError("corrections_failed", err);
    return reply({ error: "纠错服务暂不可用" }, 500);
  }
}

export const onRequestGet = context => handle(context, false);
export const onRequestPost = context => handle(context, true);
