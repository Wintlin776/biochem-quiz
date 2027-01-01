import {
  getCourseSiteStatus,
  getDefaultCourseSiteStatus,
  renderMaintenanceResponse,
  resolveCourseFromPagePath,
} from "./_lib/site-status.js";

const BLOCKED_EXACT = new Set([
  "/agents.md",
  "/agent.md",
  "/memory.md",
  "/readme.md",
  "/design.md",
  "/product.md",
  "/claude.md",
]);

const BLOCKED_PREFIXES = [
  "/scripts",
  "/data/raw",
  "/functions",
  "/ios",
];

const DOTFILE_RE = /(^|\/)\.(?!well-known(\/|$))/i;
const COURSE_RAW_DATA_RE = /^\/[^/]+\/data\/raw(\/|$)/i;
const MAX_DECODE_PASSES = 3;

function notFoundResponse() {
  return new Response("Not Found", {
    status: 404,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function canonicalizePath(rawPath) {
  const normalized = String(rawPath || "")
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/");

  const resolved = [];
  for (const segment of normalized.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      resolved.pop();
      continue;
    }
    resolved.push(segment);
  }

  return resolved.length === 0 ? "/" : `/${resolved.join("/")}`;
}

function isBlockedPath(rawPath) {
  const str = String(rawPath || "");
  if (str.includes("\0")) return true;

  const p = canonicalizePath(str).toLowerCase();
  if (BLOCKED_EXACT.has(p)) return true;
  for (const prefix of BLOCKED_PREFIXES) {
    if (p === prefix || p.startsWith(`${prefix}/`)) return true;
  }
  if (DOTFILE_RE.test(p)) return true;
  if (COURSE_RAW_DATA_RE.test(p)) return true;
  return false;
}

export async function onRequest(context) {
  const pathname = new URL(context.request.url).pathname;
  if (isBlockedPath(pathname)) {
    return notFoundResponse();
  }

  let current = pathname;
  for (let i = 0; i < MAX_DECODE_PASSES; i += 1) {
    let next;
    try {
      next = decodeURIComponent(current);
    } catch {
      return notFoundResponse();
    }

    if (isBlockedPath(next)) {
      return notFoundResponse();
    }

    if (next === current) {
      break;
    }
    current = next;
  }

  const course = resolveCourseFromPagePath(canonicalizePath(current).toLowerCase());
  if (course) {
    let status;
    try {
      status = await getCourseSiteStatus(context.env?.SYNC_DB || null, course);
    } catch {
      status = getDefaultCourseSiteStatus(course);
    }
    if (status && !status.isOpen) {
      return renderMaintenanceResponse(status);
    }
  }

  const response = await context.next();
  if (!course || !response.ok) return response;
  // Course HTML passes through Functions, where Pages _headers may not apply.
  const page = new Response(response.body, response);
  page.headers.set("Cache-Control", "no-cache");
  page.headers.set("Cloudflare-CDN-Cache-Control", "no-cache, must-revalidate");
  return page;
}
