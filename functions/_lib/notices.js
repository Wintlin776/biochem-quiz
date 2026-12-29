// Shared D1 helpers for admin-published notices delivered as popups to passphrase holders.

import { isMissingTableError } from "./accounts.js";

export const DEFAULT_NOTICE_TITLE = "管理员通知";
export const MAX_NOTICE_TITLE_LEN = 80;
export const MAX_NOTICE_CONTENT_LEN = 2000;

export const CREATE_NOTICES_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS admin_notices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )
`;

export const CREATE_NOTICES_INDEX_SQL =
  "CREATE INDEX IF NOT EXISTS admin_notices_active ON admin_notices(is_active, updated_at DESC)";

export async function ensureNoticesTable(db) {
  await db.prepare(CREATE_NOTICES_TABLE_SQL).run();
  await db.prepare(CREATE_NOTICES_INDEX_SQL).run();
}

export function serializeNotice(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    title: typeof row.title === "string" && row.title.trim() ? row.title.trim() : DEFAULT_NOTICE_TITLE,
    content: typeof row.content === "string" ? row.content : "",
    isActive: Number(row.is_active) !== 0,
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
  };
}

export async function listNotices(db, { activeOnly = false, limit = 20 } = {}) {
  if (!db) return [];
  const safeLimit = Math.min(50, Math.max(1, Math.floor(Number(limit) || 20)));
  const sql = activeOnly
    ? `SELECT id, title, content, is_active, created_at, updated_at
       FROM admin_notices
       WHERE is_active = 1
       ORDER BY updated_at DESC, id DESC
       LIMIT ?`
    : `SELECT id, title, content, is_active, created_at, updated_at
       FROM admin_notices
       ORDER BY updated_at DESC, id DESC
       LIMIT ?`;
  try {
    const res = await db.prepare(sql).bind(safeLimit).all();
    return (res?.results || []).map(serializeNotice);
  } catch (err) {
    if (isMissingTableError(err)) return [];
    throw err;
  }
}

export async function createNotice(db, { title = "", content = "", isActive = true, nowMs = Date.now() }) {
  const cleanTitle = String(title || "").trim().slice(0, MAX_NOTICE_TITLE_LEN);
  const cleanContent = String(content || "").trim();
  if (!cleanContent) {
    throw Object.assign(new Error("通知内容不能为空"), { status: 400 });
  }
  if (cleanContent.length > MAX_NOTICE_CONTENT_LEN) {
    throw Object.assign(new Error(`通知内容不能超过 ${MAX_NOTICE_CONTENT_LEN} 个字符`), { status: 400 });
  }

  const insert = () => db.prepare(
    `INSERT INTO admin_notices (title, content, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)
     RETURNING id, title, content, is_active, created_at, updated_at`
  ).bind(cleanTitle, cleanContent, isActive ? 1 : 0, nowMs, nowMs).first();

  let row;
  try {
    row = await insert();
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
    await ensureNoticesTable(db);
    row = await insert();
  }
  return serializeNotice(row);
}

export async function updateNotice(db, { id, title, content, isActive, nowMs = Date.now() }) {
  const noticeId = Math.floor(Number(id));
  if (!Number.isFinite(noticeId) || noticeId <= 0) {
    throw Object.assign(new Error("无效的通知 ID"), { status: 400 });
  }

  const updates = ["updated_at = ?"];
  const binds = [nowMs];

  if (title !== undefined) {
    if (typeof title !== "string") {
      throw Object.assign(new Error("通知标题必须为文本"), { status: 400 });
    }
    updates.push("title = ?");
    binds.push(title.trim().slice(0, MAX_NOTICE_TITLE_LEN));
  }
  if (content !== undefined) {
    if (typeof content !== "string") {
      throw Object.assign(new Error("通知内容必须为文本"), { status: 400 });
    }
    const cleanContent = content.trim();
    if (!cleanContent) {
      throw Object.assign(new Error("通知内容不能为空"), { status: 400 });
    }
    if (cleanContent.length > MAX_NOTICE_CONTENT_LEN) {
      throw Object.assign(new Error(`通知内容不能超过 ${MAX_NOTICE_CONTENT_LEN} 个字符`), { status: 400 });
    }
    updates.push("content = ?");
    binds.push(cleanContent);
  }
  if (isActive !== undefined) {
    if (typeof isActive !== "boolean") {
      throw Object.assign(new Error("通知状态必须为布尔值"), { status: 400 });
    }
    updates.push("is_active = ?");
    binds.push(isActive ? 1 : 0);
  }

  binds.push(noticeId);
  try {
    const row = await db.prepare(
      `UPDATE admin_notices
       SET ${updates.join(", ")}
       WHERE id = ?
       RETURNING id, title, content, is_active, created_at, updated_at`
    ).bind(...binds).first();
    return serializeNotice(row);
  } catch (err) {
    if (isMissingTableError(err)) return null;
    throw err;
  }
}

export async function deleteNotice(db, id) {
  const noticeId = Math.floor(Number(id));
  if (!Number.isFinite(noticeId) || noticeId <= 0) {
    throw Object.assign(new Error("无效的通知 ID"), { status: 400 });
  }
  try {
    const res = await db.prepare("DELETE FROM admin_notices WHERE id = ?").bind(noticeId).run();
    const changes = Number(res?.meta?.changes ?? res?.changes ?? 0);
    return changes > 0;
  } catch (err) {
    if (isMissingTableError(err)) return false;
    throw err;
  }
}
