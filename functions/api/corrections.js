import {
  COURSE_ID_SET, checkAllowedOrigin, createOptionsHandler, getPassphraseAccount,
  hasLegacySyncProfile, isAdminAccount, jsonWithSecurity, logError, readJsonBody,
  requireSyncDb, runAuthPreflight, sha256Hex,
} from "../_lib/accounts.js";
import { corrections } from "../_lib/corrections.js";

const methods = "GET, POST, OPTIONS";
export const onRequestOptions = createOptionsHandler(methods);

async function handle({ request, env }, writing) {
  const reply = (data, status = 200) => jsonWithSecurity(data, status, request, methods);
  try {
    const error = checkAllowedOrigin(request, methods) || requireSyncDb(env, request, methods);
    if (error) return error;
    const db = env.SYNC_DB;
    const course = new URL(request.url).searchParams.get("course");
    if (!COURSE_ID_SET.has(course)) return reply({ error: "无效学科" }, 400);
    if (!writing) {
      const key = request.headers.get("X-Sync-Key")?.trim();
      return reply(await corrections(db, course, key ? await sha256Hex(key) : ""));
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
    const parsed = await readJsonBody(request, 1024);
    if (!parsed.ok) return reply({ error: parsed.error }, parsed.status);
    const { chapter, question, reason } = parsed.data || {};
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
