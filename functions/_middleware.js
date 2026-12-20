const BLOCKED_EXACT = new Set([
  "/agents.md",
  "/readme.md",
  "/design.md",
  "/product.md",
  "/claude.md",
]);

const BLOCKED_PREFIXES = [
  "/scripts",
  "/data/raw",
  "/functions",
];

const DOTFILE_RE = /(^|\/)\.(?!well-known(\/|$))/i;

function isBlockedPath(rawPath) {
  const p = String(rawPath || "").toLowerCase();
  if (BLOCKED_EXACT.has(p)) return true;
  for (const prefix of BLOCKED_PREFIXES) {
    if (p === prefix || p.startsWith(`${prefix}/`)) return true;
  }
  if (DOTFILE_RE.test(p)) return true;
  return false;
}

export async function onRequest(context) {
  const pathname = new URL(context.request.url).pathname;
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    decoded = pathname;
  }

  if (isBlockedPath(pathname) || isBlockedPath(decoded)) {
    return new Response("Not Found", {
      status: 404,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  return context.next();
}
