// Cloudflare Pages Function: /api/materials
// Edge-cached recursive tree index and same-origin allowlisted file proxy
// for Wintlin776/med-quiz-materials.

import {
  COURSE_IDS,
  checkAllowedOrigin,
  createOptionsHandler,
  isAllowedOrigin,
  logError,
} from "../_lib/accounts.js";

const METHODS = "GET, OPTIONS";

export const MATERIALS_REPO = Object.freeze({
  owner: "Wintlin776",
  repo: "med-quiz-materials",
  branch: "main",
});

export const ALLOWED_COURSE_PREFIXES = Object.freeze([...COURSE_IDS]);
const ALLOWED_PREFIX_SET = new Set(ALLOWED_COURSE_PREFIXES);

export const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB
export const EDGE_CACHE_CONTROL = "public, max-age=0, s-maxage=60, must-revalidate";
export const FILE_PROXY_INLINE_CSP =
  "default-src 'none'; script-src 'none'; style-src 'none'; img-src 'self'; object-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";
export const FILE_PROXY_ATTACHMENT_CSP =
  "default-src 'none'; frame-ancestors 'none'; sandbox";

export const PREVIEW_MIME_MAP = Object.freeze({
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  md: "text/markdown; charset=utf-8",
  markdown: "text/markdown; charset=utf-8",
  txt: "text/plain; charset=utf-8",
});

function safeDecode(seg) {
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
}

export function normalizeMaterialPath(rawPath) {
  if (typeof rawPath !== "string") return null;
  if (rawPath.includes("\0") || rawPath.includes("\\")) return null;
  if (/[\r\n]/.test(rawPath)) return null;
  const trimmed = rawPath.trim().replace(/^\/+|\/+$/g, "");
  if (!trimmed) return null;

  const segments = trimmed.split("/");
  const out = [];
  for (const seg of segments) {
    if (!seg) return null;
    const decoded = safeDecode(seg);
    if (
      seg === "." ||
      seg === ".." ||
      decoded === "." ||
      decoded === ".." ||
      decoded.includes("/") ||
      decoded.includes("\\") ||
      decoded.includes("\0") ||
      seg.startsWith(".") ||
      decoded.startsWith(".")
    ) {
      return null;
    }
    out.push(seg);
  }
  return out.join("/");
}

export function encodeGitHubPath(relPath) {
  return String(relPath || "")
    .split("/")
    .filter(Boolean)
    .map(seg => encodeURIComponent(seg))
    .join("/");
}

export function getExtension(filename) {
  const name = String(filename || "");
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot >= name.length - 1) return "";
  return name.slice(dot + 1).toLowerCase();
}

export function validateFilePath(rawPath) {
  const norm = normalizeMaterialPath(rawPath);
  if (!norm) {
    return { ok: false, status: 400, error: "Invalid file path" };
  }
  const parts = norm.split("/");
  if (parts.length < 2) {
    return { ok: false, status: 400, error: "File path must include subject prefix and filename" };
  }
  const courseId = parts[0];
  if (!ALLOWED_PREFIX_SET.has(courseId)) {
    return { ok: false, status: 403, error: "Path outside allowed course prefixes" };
  }
  const filename = parts[parts.length - 1];
  const ext = getExtension(filename);
  const contentType = PREVIEW_MIME_MAP[ext];
  if (!contentType) {
    return { ok: false, status: 403, error: "File type not allowed for inline proxy" };
  }
  return {
    ok: true,
    path: norm,
    courseId,
    filename,
    ext,
    contentType,
  };
}

function buildCorsHeaders(request) {
  const headers = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Vary": "Origin",
    "Access-Control-Allow-Methods": METHODS,
    "Access-Control-Allow-Headers": "Content-Type",
  };
  const origin = request?.headers?.get?.("Origin");
  if (origin && isAllowedOrigin(origin, request?.url)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function jsonError(message, status, request, extraHeaders = {}) {
  return new Response(JSON.stringify({ ok: false, error: message }), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...buildCorsHeaders(request),
      ...extraHeaders,
    },
  });
}

function buildAnonymousGitHubHeaders(accept = "application/vnd.github+json") {
  return {
    "Accept": accept,
    "User-Agent": "biochem-quiz-materials-proxy",
  };
}

function buildGitHubHeaders(env, accept = "application/vnd.github+json") {
  const headers = buildAnonymousGitHubHeaders(accept);
  const token = typeof env?.GITHUB_TOKEN === "string" ? env.GITHUB_TOKEN.trim() : "";
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  return headers;
}

function isRedirectResponse(response) {
  if (!response) return false;
  return Boolean(response.redirected) || (response.status >= 300 && response.status < 400);
}

function hasNonPublicCacheControl(response) {
  const cc = response?.headers?.get?.("Cache-Control");
  if (!cc) return false;
  const directives = cc
    .split(",")
    .map(part => part.trim().toLowerCase().split("=")[0]);
  return directives.includes("private") || directives.includes("no-store");
}

function isRateLimitedResponse(response) {
  if (!response || response.ok) return false;
  if (response.status === 429) return true;
  if (response.status === 403) {
    const remaining = response.headers?.get?.("X-RateLimit-Remaining");
    const retryAfter = response.headers?.get?.("Retry-After");
    return remaining === "0" || Boolean(retryAfter);
  }
  return false;
}

async function verifyPublicRepository(request) {
  const repoApiUrl = `https://api.github.com/repos/${encodeURIComponent(MATERIALS_REPO.owner)}/${encodeURIComponent(MATERIALS_REPO.repo)}`;
  let res;
  try {
    res = await fetch(repoApiUrl, {
      headers: buildAnonymousGitHubHeaders(),
      redirect: "manual",
    });
  } catch (err) {
    logError("materials:visibility:fetch", err);
    return {
      ok: false,
      response: jsonError("Failed to verify upstream repository visibility", 502, request),
    };
  }

  if (isRedirectResponse(res)) {
    return {
      ok: false,
      response: jsonError("Upstream redirect rejected", 502, request),
    };
  }

  if (isRateLimitedResponse(res)) {
    const retryAfter = res.headers?.get?.("Retry-After") || "60";
    return {
      ok: false,
      response: jsonError("Upstream rate limit reached", 429, request, { "Retry-After": retryAfter }),
    };
  }

  if (res.status === 401 || res.status === 403 || res.status === 404) {
    return {
      ok: false,
      response: jsonError("Materials repository is not public", 403, request),
    };
  }

  if (!res.ok) {
    return {
      ok: false,
      response: jsonError(`Upstream visibility check error (HTTP ${res.status})`, 502, request),
    };
  }

  if (hasNonPublicCacheControl(res)) {
    return {
      ok: false,
      response: jsonError("Materials repository is not publicly cacheable", 403, request),
    };
  }

  let meta;
  try {
    meta = await res.json();
  } catch {
    return {
      ok: false,
      response: jsonError("Invalid JSON from upstream visibility check", 502, request),
    };
  }

  const visibility = meta && typeof meta.visibility === "string"
    ? meta.visibility.trim().toLowerCase()
    : undefined;
  const isExplicitlyPublic = Boolean(
    meta &&
    typeof meta === "object" &&
    meta.private === false &&
    (visibility === undefined || visibility === "public"),
  );

  if (!isExplicitlyPublic) {
    return {
      ok: false,
      response: jsonError("Materials repository is not public", 403, request),
    };
  }

  return { ok: true };
}

export function normalizeTreePayload(treeItems, { truncated = false } = {}) {
  const courses = {};
  for (const id of ALLOWED_COURSE_PREFIXES) {
    courses[id] = {
      basePath: id,
      entries: [],
    };
  }

  if (Array.isArray(treeItems)) {
    for (const entry of treeItems) {
      if (!entry || typeof entry !== "object") continue;
      if (entry.type !== "blob" && entry.type !== "tree") continue;
      const normPath = normalizeMaterialPath(entry.path);
      if (!normPath) continue;
      const parts = normPath.split("/");
      if (parts.length < 2) continue;
      const courseId = parts[0];
      if (!ALLOWED_PREFIX_SET.has(courseId)) continue;

      const relPath = parts.slice(1).join("/");
      const name = parts[parts.length - 1];
      const dir = parts.length > 2 ? parts.slice(1, -1).join("/") : "";
      const type = entry.type === "tree" ? "dir" : "file";
      const size = type === "file" && Number.isFinite(Number(entry.size))
        ? Math.max(0, Math.floor(Number(entry.size)))
        : 0;

      courses[courseId].entries.push({
        type,
        name,
        path: normPath,
        relPath,
        dir,
        size,
      });
    }
  }

  for (const id of ALLOWED_COURSE_PREFIXES) {
    courses[id].entries.sort((a, b) => {
      if (a.dir !== b.dir) {
        return a.dir.localeCompare(b.dir, "zh-CN", { numeric: true, sensitivity: "base" });
      }
      if (a.type !== b.type) {
        return a.type === "dir" ? -1 : 1;
      }
      return a.name.localeCompare(b.name, "zh-CN", { numeric: true, sensitivity: "base" });
    });
  }

  return {
    ok: true,
    owner: MATERIALS_REPO.owner,
    repo: MATERIALS_REPO.repo,
    branch: MATERIALS_REPO.branch,
    truncated: Boolean(truncated),
    generatedAt: Date.now(),
    courses,
  };
}

function getEdgeCache() {
  try {
    if (typeof caches !== "undefined" && caches && caches.default) {
      return caches.default;
    }
  } catch {
    // ignore in non-Workers environments
  }
  return null;
}

function buildPublicCacheKey(origin, params) {
  const sp = new URLSearchParams();
  sp.set("repo", `${MATERIALS_REPO.owner}/${MATERIALS_REPO.repo}`);
  sp.set("branch", MATERIALS_REPO.branch);
  sp.set("visibility", "public");
  sp.set("policy", "2");
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") {
      sp.set(k, String(v));
    }
  }
  return new Request(`${origin}/api/materials?${sp.toString()}`, { method: "GET" });
}

function putEdgeCache(cache, cacheKey, response, context) {
  if (!cache || !cacheKey || !response) return;
  if (response.status !== 200) return;
  const cc = (response.headers?.get?.("Cache-Control") || "").trim().toLowerCase();
  if (!cc.startsWith("public,")) return;
  try {
    const cloned = response.clone();
    const headers = new Headers(cloned.headers);
    headers.delete("Access-Control-Allow-Origin");
    const cacheable = new Response(cloned.body, {
      status: cloned.status,
      statusText: cloned.statusText,
      headers,
    });
    const promise = cache.put(cacheKey, cacheable);
    if (context && typeof context.waitUntil === "function") {
      context.waitUntil(promise);
    }
  } catch {
    // ignore cache write errors
  }
}

function withCorsHeaders(response, request) {
  const headers = new Headers(response.headers);
  headers.delete("Access-Control-Allow-Origin");
  const cors = buildCorsHeaders(request);
  for (const [k, v] of Object.entries(cors)) {
    headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function handleTreeRequest(request, env, context) {
  const cache = getEdgeCache();
  const reqUrl = new URL(request.url);
  const cacheKey = buildPublicCacheKey(reqUrl.origin, { action: "tree" });

  if (cache) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) {
        return withCorsHeaders(cached, request);
      }
    } catch {
      // fall through to origin fetch
    }
  }

  const token = typeof env?.GITHUB_TOKEN === "string" ? env.GITHUB_TOKEN.trim() : "";
  if (token) {
    const visibility = await verifyPublicRepository(request);
    if (!visibility.ok) {
      return visibility.response;
    }
  }

  const treeApiUrl = `https://api.github.com/repos/${encodeURIComponent(MATERIALS_REPO.owner)}/${encodeURIComponent(MATERIALS_REPO.repo)}/git/trees/${encodeGitHubPath(MATERIALS_REPO.branch)}?recursive=1`;

  let upstream;
  try {
    upstream = await fetch(treeApiUrl, {
      headers: token ? buildGitHubHeaders(env) : buildAnonymousGitHubHeaders(),
      redirect: "manual",
    });
  } catch (err) {
    logError("materials:tree:fetch", err);
    return jsonError("Failed to contact upstream materials repository", 502, request);
  }

  if (isRedirectResponse(upstream)) {
    return jsonError("Upstream redirect rejected", 502, request);
  }

  if (isRateLimitedResponse(upstream)) {
    const retryAfter = upstream.headers?.get?.("Retry-After") || "60";
    return jsonError("Upstream rate limit reached", 429, request, { "Retry-After": retryAfter });
  }

  if (upstream.status === 401 || upstream.status === 403) {
    return jsonError("Materials repository is not public", 403, request);
  }

  if (upstream.status === 404) {
    return jsonError("Materials repository or branch not found", 404, request);
  }

  if (!upstream.ok) {
    return jsonError(`Upstream repository error (HTTP ${upstream.status})`, 502, request);
  }

  if (!token && hasNonPublicCacheControl(upstream)) {
    return jsonError("Materials repository is not publicly cacheable", 403, request);
  }

  let data;
  try {
    data = await upstream.json();
  } catch {
    return jsonError("Invalid JSON from upstream repository", 502, request);
  }

  if (!data || !Array.isArray(data.tree)) {
    return jsonError("Unexpected upstream tree payload", 502, request);
  }

  const normalized = normalizeTreePayload(data.tree, { truncated: Boolean(data.truncated) });
  const response = new Response(JSON.stringify(normalized), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": EDGE_CACHE_CONTROL,
      ...buildCorsHeaders(request),
    },
  });

  putEdgeCache(cache, cacheKey, response, context);
  return response;
}

function buildContentDisposition(filename, forceDownload) {
  const disposition = forceDownload ? "attachment" : "inline";
  const asciiFallback = String(filename || "file")
    .replace(/[^\x20-\x7E]/g, "_")
    .replace(/["\\;]/g, "_");
  const encoded = encodeURIComponent(filename || "file");
  return `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

async function readBoundedBytes(upstream, maxBytes) {
  if (upstream.body && typeof upstream.body.getReader === "function") {
    const reader = upstream.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          return { tooLarge: true, bytes: null };
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { tooLarge: false, bytes: merged };
  }

  const buf = new Uint8Array(await upstream.arrayBuffer());
  if (buf.byteLength > maxBytes) {
    return { tooLarge: true, bytes: null };
  }
  return { tooLarge: false, bytes: buf };
}

async function handleFileRequest(request, env, context, url) {
  const rawPath = url.searchParams.get("path");
  const validated = validateFilePath(rawPath);
  if (!validated.ok) {
    return jsonError(validated.error, validated.status, request);
  }

  const forceDownload = url.searchParams.get("download") === "1";
  const cache = getEdgeCache();
  const cacheKey = buildPublicCacheKey(url.origin, {
    action: "file",
    path: validated.path,
    download: forceDownload ? "1" : "0",
  });

  if (cache) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) {
        return withCorsHeaders(cached, request);
      }
    } catch {
      // fall through
    }
  }

  const encodedPath = encodeGitHubPath(validated.path);
  // Always read public files anonymously so GITHUB_TOKEN can never expose private files into public cache.
  const upstreamUrl = `https://raw.githubusercontent.com/${encodeURIComponent(MATERIALS_REPO.owner)}/${encodeURIComponent(MATERIALS_REPO.repo)}/${encodeGitHubPath(MATERIALS_REPO.branch)}/${encodedPath}`;
  const upstreamHeaders = { "User-Agent": "biochem-quiz-materials-proxy" };

  let upstream;
  try {
    upstream = await fetch(upstreamUrl, {
      headers: upstreamHeaders,
      redirect: "manual",
    });
  } catch (err) {
    logError("materials:file:fetch", err);
    return jsonError("Failed to fetch material file", 502, request);
  }

  if (isRedirectResponse(upstream)) {
    return jsonError("Upstream redirect rejected", 502, request);
  }

  if (upstream.status === 404) {
    return jsonError("File not found", 404, request);
  }

  if (isRateLimitedResponse(upstream)) {
    const retryAfter = upstream.headers?.get?.("Retry-After") || "60";
    return jsonError("Upstream rate limit reached", 429, request, { "Retry-After": retryAfter });
  }

  if (upstream.status === 401 || upstream.status === 403) {
    return jsonError("Material file is not public", 403, request);
  }

  if (!upstream.ok) {
    return jsonError(`Upstream file error (HTTP ${upstream.status})`, 502, request);
  }

  if (hasNonPublicCacheControl(upstream)) {
    return jsonError("Material file is not publicly cacheable", 403, request);
  }

  const upstreamType = (upstream.headers?.get?.("Content-Type") || "").toLowerCase();
  if (upstreamType.includes("text/html") || upstreamType.includes("application/xhtml+xml")) {
    return jsonError("Disallowed upstream content type", 403, request);
  }

  const contentLengthHeader = upstream.headers?.get?.("Content-Length");
  if (contentLengthHeader) {
    const parsedLen = Number(contentLengthHeader);
    if (Number.isFinite(parsedLen) && parsedLen > MAX_FILE_BYTES) {
      return jsonError("File exceeds 25 MB limit", 413, request);
    }
  }

  const { tooLarge, bytes } = await readBoundedBytes(upstream, MAX_FILE_BYTES);
  if (tooLarge) {
    return jsonError("File exceeds 25 MB limit", 413, request);
  }

  const response = new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": validated.contentType,
      "Content-Length": String(bytes.byteLength),
      "Content-Disposition": buildContentDisposition(validated.filename, forceDownload),
      "Cache-Control": EDGE_CACHE_CONTROL,
      "X-Frame-Options": "SAMEORIGIN",
      "Content-Security-Policy": forceDownload ? FILE_PROXY_ATTACHMENT_CSP : FILE_PROXY_INLINE_CSP,
      ...buildCorsHeaders(request),
    },
  });

  putEdgeCache(cache, cacheKey, response, context);
  return response;
}

export const onRequestOptions = createOptionsHandler(METHODS);

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    const originError = checkAllowedOrigin(request, METHODS);
    if (originError) return originError;

    const url = new URL(request.url);
    const action = (url.searchParams.get("action") || "tree").trim().toLowerCase();

    if (action === "tree") {
      return await handleTreeRequest(request, env, context);
    }
    if (action === "file") {
      return await handleFileRequest(request, env, context, url);
    }
    return jsonError("Unknown action", 400, request);
  } catch (err) {
    logError("materials:get", err);
    return jsonError("Internal server error", 500, request);
  }
}
