// Shared per-course site open/closed (maintenance) state helpers and maintenance page renderer.

import { COURSE_IDS, COURSE_ID_SET, isMissingTableError } from "./accounts.js";

export const DEFAULT_MAINTENANCE_MESSAGE = "正在维护中，请稍后再来访问。";
export const MAX_MAINTENANCE_MESSAGE_LEN = 120;
export const MAINTENANCE_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

export const COURSE_SITE_LABELS = Object.freeze({
  biochem: "生物化学与分子生物学",
  histology: "组织学与胚胎学",
  immunology: "医学免疫学",
  mayuan: "马克思主义基本原理",
  anatomy: "人体解剖学",
});

// Default site availability when no override row exists in D1.
export const DEFAULT_COURSE_SITE_STATUS = Object.freeze({
  biochem: Object.freeze({ isOpen: true, maintenanceMessage: "" }),
  histology: Object.freeze({ isOpen: true, maintenanceMessage: "" }),
  immunology: Object.freeze({ isOpen: true, maintenanceMessage: "" }),
  mayuan: Object.freeze({ isOpen: true, maintenanceMessage: "" }),
  anatomy: Object.freeze({ isOpen: true, maintenanceMessage: "" }),
});

export const CREATE_SITE_STATUS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS course_site_status (
    course TEXT PRIMARY KEY,
    is_open INTEGER NOT NULL DEFAULT 1,
    maintenance_message TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL DEFAULT 0
  )
`;

export async function ensureSiteStatusTable(db) {
  await db.prepare(CREATE_SITE_STATUS_TABLE_SQL).run();
}

export function getDefaultCourseSiteStatus(course) {
  const def = DEFAULT_COURSE_SITE_STATUS[course] || { isOpen: true, maintenanceMessage: "" };
  return {
    course,
    isOpen: def.isOpen !== false,
    maintenanceMessage: String(def.maintenanceMessage || ""),
    updatedAt: 0,
  };
}

export function normalizeSiteStatusRow(course, row) {
  if (!row) return getDefaultCourseSiteStatus(course);
  return {
    course,
    isOpen: Number(row.is_open) !== 0,
    maintenanceMessage: typeof row.maintenance_message === "string" ? row.maintenance_message : "",
    updatedAt: Number(row.updated_at || 0),
  };
}

export function normalizeSiteStatuses(rows) {
  const byCourse = new Map();
  for (const row of (rows || [])) {
    const id = String(row?.course || "").trim();
    if (COURSE_ID_SET.has(id)) {
      byCourse.set(id, row);
    }
  }
  const out = {};
  for (const id of COURSE_IDS) {
    out[id] = normalizeSiteStatusRow(id, byCourse.get(id));
  }
  return out;
}

export async function getAllCourseSiteStatuses(db) {
  if (!db) return normalizeSiteStatuses([]);
  try {
    const res = await db.prepare(
      "SELECT course, is_open, maintenance_message, updated_at FROM course_site_status"
    ).all();
    return normalizeSiteStatuses(res?.results || []);
  } catch (err) {
    if (isMissingTableError(err)) {
      return normalizeSiteStatuses([]);
    }
    throw err;
  }
}

export async function getCourseSiteStatus(db, course) {
  if (!COURSE_ID_SET.has(course)) return null;
  if (!db) return getDefaultCourseSiteStatus(course);
  try {
    const row = await db.prepare(
      "SELECT course, is_open, maintenance_message, updated_at FROM course_site_status WHERE course = ? LIMIT 1"
    ).bind(course).first();
    return normalizeSiteStatusRow(course, row);
  } catch (err) {
    if (isMissingTableError(err)) {
      return getDefaultCourseSiteStatus(course);
    }
    throw err;
  }
}

export async function setCourseSiteStatus(db, { course, isOpen, maintenanceMessage, nowMs = Date.now() }) {
  if (!COURSE_ID_SET.has(course)) {
    throw Object.assign(new Error("无效的学科 ID"), { status: 400 });
  }
  const current = await getCourseSiteStatus(db, course);
  const nextOpen = typeof isOpen === "boolean" ? isOpen : current.isOpen;
  const nextMsg = maintenanceMessage !== undefined
    ? String(maintenanceMessage || "").trim().slice(0, MAX_MAINTENANCE_MESSAGE_LEN)
    : current.maintenanceMessage;

  const upsert = () => db.prepare(
    `INSERT INTO course_site_status (course, is_open, maintenance_message, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(course) DO UPDATE SET
       is_open = excluded.is_open,
       maintenance_message = excluded.maintenance_message,
       updated_at = excluded.updated_at`
  ).bind(course, nextOpen ? 1 : 0, nextMsg, nowMs).run();

  try {
    await upsert();
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
    await ensureSiteStatusTable(db);
    await upsert();
  }

  return {
    course,
    isOpen: nextOpen,
    maintenanceMessage: nextMsg,
    updatedAt: nowMs,
  };
}

export function resolveCourseFromPagePath(canonicalLowerPath) {
  const p = String(canonicalLowerPath || "");
  if (p === "/biochem" || p === "/biochem/" || p === "/biochem.html") {
    return "biochem";
  }
  for (const id of COURSE_IDS) {
    if (id === "biochem") continue;
    if (p === `/${id}` || p === `/${id}/`) return id;
    if (p.startsWith(`/${id}/`)) {
      if (p.startsWith(`/${id}/api/`) || p.startsWith(`/${id}/data/`)) return null;
      if (p.endsWith("/") || p.endsWith(".html") || !/\.[^/]+$/.test(p)) {
        return id;
      }
      return null;
    }
  }
  return null;
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderMaintenanceResponse({ course, maintenanceMessage }) {
  const label = COURSE_SITE_LABELS[course] || course;
  const msg = (maintenanceMessage && maintenanceMessage.trim()) || DEFAULT_MAINTENANCE_MESSAGE;
  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>${escapeHtml(label)} · 正在维护中</title>
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%231E3A8A'/%3E%3Cpath d='M9 10h14M9 16h10M9 22h7' stroke='%23fff' stroke-width='2.6' stroke-linecap='round'/%3E%3C/svg%3E" />
  <link rel="stylesheet" href="/shared.css?v=theme-picker" />
  <script src="/theme.js?v=theme-picker"></script>
  <style>
    * { box-sizing: border-box; }
    @media (prefers-color-scheme: light) {
      html:not([data-theme]) {
        color-scheme: light;
        --bg: #F4F5F8;
        --surface: #FFFFFF;
        --surface-2: #ECEDF3;
        --ink: #111827;
        --ink-2: #374151;
        --muted: #5B6472;
        --border-strong: #C6CCD8;
        --border-control-strong: #687182;
        --accent: #1E3A8A;
        --accent-hover: #172D6B;
        --accent-border: #5C7CC7;
        --on-accent: #FFFFFF;
        --mid-border: #C27803;
        --warn-badge-bg: #FFFBEB;
        --warn-badge-ink: #B45309;
        --card-shadow: 0 2px 8px rgba(17, 24, 39, 0.04);
      }
    }
    :focus-visible {
      outline: 2px solid var(--accent, #93b4f8);
      outline-offset: 2px;
    }
    body {
      margin: 0;
      min-height: 100vh;
      min-height: 100dvh;
      display: grid;
      place-items: center;
      padding: 24px 16px calc(24px + env(safe-area-inset-bottom, 0px));
      background-color: var(--bg, #0c1018);
      color: var(--ink, #f3f4f6);
      font-family: var(--font-body, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif);
      line-height: var(--line-height, 1.62);
    }
    .card {
      width: min(460px, 100%);
      background: var(--surface, #141a26);
      border: var(--border-width, 1px) solid var(--border-strong, #37455e);
      border-radius: var(--card-radius, 16px);
      box-shadow: var(--card-shadow, 0 2px 10px rgba(0, 0, 0, 0.25));
      backdrop-filter: var(--modal-backdrop-filter, none);
      -webkit-backdrop-filter: var(--modal-backdrop-filter, none);
      padding: 32px 28px;
      text-align: center;
    }
    .icon-wrap {
      width: 52px;
      height: 52px;
      margin: 0 auto 16px;
      border-radius: var(--control-radius, 10px);
      display: grid;
      place-items: center;
      background: var(--warn-badge-bg, rgba(251, 191, 36, 0.16));
      border: var(--border-width, 1px) solid var(--mid-border, #d99b16);
      color: var(--warn-badge-ink, #fde68a);
    }
    .icon-wrap svg { width: 26px; height: 26px; }
    .badge {
      display: inline-block;
      padding: 3px 10px;
      border-radius: var(--control-radius, 99px);
      font-size: 0.78rem;
      font-weight: 700;
      background: var(--warn-badge-bg, rgba(251, 191, 36, 0.16));
      border: var(--border-width, 1px) solid var(--mid-border, #d99b16);
      color: var(--warn-badge-ink, #fde68a);
      margin-bottom: 12px;
    }
    h1 {
      margin: 0 0 10px;
      font-family: var(--font-display, var(--font-body, sans-serif));
      font-size: 1.38rem;
      font-weight: var(--heading-weight, 760);
      letter-spacing: -0.015em;
      color: var(--ink, #f3f4f6);
    }
    p {
      margin: 0 0 24px;
      font-size: 0.94rem;
      color: var(--ink-2, #d1d5db);
      overflow-wrap: anywhere;
    }
    .actions {
      display: flex;
      justify-content: center;
      gap: 10px;
      flex-wrap: wrap;
    }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      height: 42px;
      padding: 0 20px;
      border-radius: var(--control-radius, 10px);
      font-family: var(--font-body, inherit);
      font-size: 0.9rem;
      font-weight: 650;
      text-decoration: none;
      cursor: pointer;
      border: var(--border-width, 1px) solid transparent;
    }
    .btn-primary {
      background: var(--accent, #93b4f8);
      color: var(--on-accent, #0b152b);
    }
    .btn-primary:hover { background: var(--accent-hover, #b4ccfb); }
    .btn-secondary {
      background: var(--surface, transparent);
      border-color: var(--border-control-strong, var(--border-strong, #37455e));
      color: var(--ink, #f3f4f6);
    }
    .btn-secondary:hover {
      background: var(--surface-2, rgba(148, 163, 184, 0.14));
      color: var(--ink, #f3f4f6);
      border-color: var(--accent-border, var(--muted, #9ca3af));
    }
  </style>
</head>
<body>
  <main class="card" role="main">
    <div class="icon-wrap" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
        <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>
      </svg>
    </div>
    <span class="badge">正在维护中</span>
    <h1>${escapeHtml(label)}</h1>
    <p>${escapeHtml(msg)}</p>
    <div class="actions">
      <a class="btn btn-primary" href="/">返回题库首页</a>
      <a class="btn btn-secondary" href="">刷新重试</a>
    </div>
  </main>
</body>
</html>`;

  return new Response(html, {
    status: 503,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Retry-After": "3600",
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": MAINTENANCE_CSP,
    },
  });
}
