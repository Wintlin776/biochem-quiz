import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createMockD1, sha256 } from "./_lib/mock-d1.mjs";
import { onRequestGet, onRequestPost } from "../functions/api/corrections.js";
import { onRequestPatch } from "../functions/api/admin.js";

const { db, sql } = createMockD1();
const [admin, a, b, disabled] = Array.from({ length: 4 }, () => randomUUID());
const env = {
  SYNC_DB: db, ADMIN_PASSPHRASE_HASH: sha256(admin),
  ASSETS: { fetch: url => new Response(readFileSync(new URL(".." + new URL(url).pathname, import.meta.url))) },
};
const insert = sql.prepare(`INSERT INTO passphrase_accounts
  (key_hash,label,key_hint,status,is_admin,sync_enabled,ai_enabled,created_at,updated_at)
  VALUES (?, ?, '***', ?, 0, 0, 0, 1, 1)`);
for (const key of [a,b,disabled]) insert.run(sha256(key), randomUUID(), key === disabled ? "disabled" : "active");

async function call(method, key, body, expected = 200, course = "biochem") {
  const handler = { GET: onRequestGet, POST: onRequestPost, PATCH: onRequestPatch }[method];
  const request = new Request("https://quiz.test/api/" + (method === "PATCH" ? "admin" : "corrections?course=" + course), {
    method, headers: { "X-Sync-Key": key, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const res = await handler({ request, env });
  const data = await res.json();
  assert.equal(res.status, expected, JSON.stringify(data));
  return data;
}

try {
  sql.exec("DROP TABLE correction_votes; DROP TABLE correction_settings");
  const vote = { chapter: 1, question: "ch01-term-001", reason: "quality" };
  const set = (threshold, key = admin, status) => call("PATCH", key, { action: "correction_threshold", threshold }, status);
  assert.equal((await call("GET", "")).threshold, null);
  await call("POST", "", vote, 401);
  await call("POST", disabled, vote, 403);
  await call("POST", a, { ...vote, question: "fake" }, 404);
  await call("POST", a, { ...vote, reason: "other" }, 400);
  await set(1, a, 403);
  await set(0, admin, 400);
  await call("POST", a, vote);
  assert.equal((await call("POST", a, vote)).items[0].votes, 1);
  assert.deepEqual((await call("GET", "", undefined, 200, "immunology")).items, []);
  const publicView = (await call("GET", "")).items[0];
  assert.equal(publicView.voted, 0);
  assert.equal(publicView.resolved, 0);
  assert.ok(!JSON.stringify(publicView).includes(sha256(a)));
  await set(2);
  const result = (await call("POST", b, { ...vote, reason: "scope" })).items[0];
  assert.deepEqual(result, { question: vote.question, chapter: 1, votes: 2, resolved: 1, voted: 1, quality: 1, scope: 1, commentCount: 0 });
  await set(5);
  assert.equal((await call("GET", "")).items[0].resolved, 1);
  await call("POST", a, vote, 200, "immunology");
  await set(1);
  assert.equal((await call("GET", "", undefined, 200, "immunology")).items[0].resolved, 1);
  // Upgrade from the original voting schema without losing votes.
  sql.exec("DROP TABLE correction_comments");
  const thread = "biochem&thread=" + vote.question;
  const post = { action: "comment", question: vote.question, content: "  <b>讨论</b>  " };
  assert.deepEqual((await call("GET", "", undefined, 200, thread)).comments, []);
  await call("POST", "", post, 401);
  await call("POST", disabled, post, 403);
  await call("POST", a, { ...post, question: "unknown" }, 404);
  await call("POST", a, { ...post, content: "  " }, 400);
  await call("POST", a, { ...post, content: "字".repeat(501) }, 400);
  await call("POST", a, post, 201);
  const [comment] = (await call("GET", b, undefined, 200, thread)).comments;
  assert.equal(comment.content, post.content.trim());
  assert.equal(comment.mine, 0);
  assert.equal(comment.canDelete, 0);
  assert.ok(!JSON.stringify(comment).includes(sha256(a)));
  assert.equal((await call("GET", a, undefined, 200, thread)).comments[0].mine, 1);
  const biochemAfterPost = (await call("GET", a)).items[0];
  assert.equal(biochemAfterPost.votes, 2);
  assert.equal(biochemAfterPost.commentCount, 1);
  assert.equal((await call("GET", a, undefined, 200, "immunology")).items[0].commentCount, 0);
  assert.deepEqual((await call("GET", a, undefined, 200, "immunology&thread=" + vote.question)).comments, []);
  const remove = { action: "delete_comment", question: vote.question, id: comment.id };
  await call("POST", b, remove, 403);
  await call("POST", a, remove);
  assert.equal((await call("GET", a)).items[0].commentCount, 0);
  await call("POST", a, post, 201);
  const [next] = (await call("GET", admin, undefined, 200, thread)).comments;
  assert.equal(next.canDelete, 1);
  await call("POST", admin, { ...remove, id: next.id });
  assert.deepEqual((await call("GET", b, undefined, 200, thread)).comments, []);
  assert.equal((await call("GET", b)).items[0].commentCount, 0);
  for (let i = 0; i < 7; i++) await call("POST", a, post, 201);
  await call("POST", a, post, 429);
  const seed = sql.prepare("INSERT INTO correction_comments(course, question, key_hash, content, created_at) VALUES (?, ?, ?, ?, ?)");
  for (let i = 0; i < 25; i++) seed.run("biochem", vote.question, sha256(b), "讨论", i);
  assert.equal((await call("GET", "")).items[0].commentCount, 32);
  const page = await call("GET", "", undefined, 200, thread);
  assert.equal(page.comments.length, 30);
  assert.equal(page.more, true);
  const older = await call("GET", "", undefined, 200, thread + "&before=" + page.comments.at(-1).id);
  assert.equal(older.comments.length, 2);
  assert.equal(older.more, false);
  // Standalone forum feed: general board (all courses) + individual subject board
  const forumAll = await call("GET", a, undefined, 200, "all&view=forum");
  assert.equal(forumAll.threshold, 1);
  assert.equal(forumAll.boards.length, 2);
  const bioBoard = forumAll.boards.find(entry => entry.course === "biochem");
  const immBoard = forumAll.boards.find(entry => entry.course === "immunology");
  assert.equal(bioBoard.threads, 1);
  assert.equal(bioBoard.resolvedThreads, 1);
  assert.equal(bioBoard.comments, 32);
  assert.equal(immBoard.threads, 1);
  assert.equal(immBoard.comments, 0);
  assert.equal(forumAll.items.length, 2);
  const bioThread = forumAll.items.find(entry => entry.course === "biochem");
  assert.equal(bioThread.commentCount, 32);
  assert.equal(bioThread.voted, 1);
  assert.ok(bioThread.lastActivityAt >= bioThread.createdAt);
  assert.ok(!JSON.stringify(forumAll).includes(sha256(a)));
  const forumBio = await call("GET", "", undefined, 200, "biochem&view=forum");
  assert.equal(forumBio.items.length, 1);
  assert.equal(forumBio.items[0].course, "biochem");
  assert.equal(forumBio.items[0].voted, 0);
  assert.equal(forumBio.boards.length, 2);
  await call("GET", "", undefined, 400, "invalid&view=forum");
  // Frontend wiring regression guards: ensure app.js keeps both corrections integration and exam instant-check/auto-next.
  const appSource = readFileSync(new URL("../app.js", import.meta.url), "utf8");
  for (const token of [
    "function initCorrections()",
    "function updateReportButton(q)",
    "function refreshCorrections(vote)",
    "function renderCorrections()",
    '$("reportQuestion").addEventListener("click"',
    '$("openCorrections").addEventListener("click"',
    "communityExcluded",
    "initCorrections();",
    "function getExamAnswerMode()",
    "function isExamInstantCheck()",
    "function autoNextEnabledForCurrentMode()",
    "examAnswerMode",
    "examAutoNextOnCorrect",
  ]) {
    assert.ok(appSource.includes(token), `app.js missing expected wiring: ${token}`);
  }
  const themeSource = readFileSync(new URL("../theme.js", import.meta.url), "utf8");
  assert.ok(themeSource.includes('"examAnswerMode"'), "theme.js missing examAnswerMode pref");
  assert.ok(themeSource.includes('"examAutoNextOnCorrect"'), "theme.js missing examAutoNextOnCorrect pref");
  console.log("Corrections tests passed");
} finally {
  sql.close();
}
