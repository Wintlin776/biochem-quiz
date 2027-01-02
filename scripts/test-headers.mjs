import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const ROOT = new URL("../", import.meta.url);
const headersText = readFileSync(new URL("_headers", ROOT), "utf8");

function parseHeadersFile(text) {
  const rules = [];
  let current = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (!/^\s/.test(rawLine)) {
      current = { pattern: trimmed, headers: [] };
      rules.push(current);
    } else {
      assert.ok(current, `Header line appeared before any route pattern: ${rawLine}`);
      const colonIdx = trimmed.indexOf(":");
      assert.ok(colonIdx > 0, `Invalid header line: ${rawLine}`);
      const name = trimmed.slice(0, colonIdx).trim();
      const value = trimmed.slice(colonIdx + 1).trim();
      current.headers.push([name, value]);
    }
  }
  return rules;
}

function matchPattern(pattern, pathname) {
  if (pattern.endsWith("/*")) {
    const prefix = pattern.slice(0, -1); // keep trailing slash
    return pathname.startsWith(prefix);
  }
  return pattern === pathname;
}

function resolveHeaders(rules, pathname) {
  const result = new Map();
  for (const rule of rules) {
    if (!matchPattern(rule.pattern, pathname)) continue;
    for (const [name, value] of rule.headers) {
      const key = name.toLowerCase();
      if (!result.has(key)) result.set(key, []);
      result.get(key).push(value);
    }
  }
  return result;
}

const rules = parseHeadersFile(headersText);

// Cloudflare Pages _headers limits: max 100 rules, no catch-all /*
assert.ok(rules.length <= 100, `Expected <= 100 rules in _headers, got ${rules.length}`);
assert.ok(!rules.some(r => r.pattern === "/*"), "Must not use catch-all /* rule in _headers");

const EXPECTED_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

const REQUIRED_HTML_ROUTES = [
  "/",
  "/index.html",
  "/admin",
  "/admin.html",
  "/forum",
  "/forum.html",
  "/biochem",
  "/biochem.html",
  "/histology/",
  "/histology/index.html",
  "/histology/subject",
  "/histology/subject.html",
  "/histology/microscopy/",
  "/histology/microscopy/index.html",
  "/histology/microscopy/electron",
  "/histology/microscopy/electron.html",
  "/immunology/",
  "/immunology/index.html",
  "/mayuan/",
  "/mayuan/index.html",
  "/anatomy/",
  "/anatomy/index.html",
];

const GITHUB_API_CSP_ROUTES = new Set([
  "/",
  "/index.html",
  "/biochem",
  "/biochem.html",
  "/histology/",
  "/histology/index.html",
  "/immunology/",
  "/immunology/index.html",
  "/mayuan/",
  "/mayuan/index.html",
  "/anatomy/",
  "/anatomy/index.html",
]);

for (const route of REQUIRED_HTML_ROUTES) {
  const resolved = resolveHeaders(rules, route);
  assert.deepEqual(resolved.get("cloudflare-cdn-cache-control"), ["no-cache, must-revalidate"], route);
  assert.deepEqual(resolved.get("cache-control"), ["no-cache"], `Cache-Control mismatch on ${route}`);
  assert.deepEqual(resolved.get("x-frame-options"), ["DENY"], `X-Frame-Options mismatch on ${route}`);
  assert.deepEqual(resolved.get("x-content-type-options"), ["nosniff"], `X-Content-Type-Options mismatch on ${route}`);
  assert.deepEqual(resolved.get("referrer-policy"), ["no-referrer"], `Referrer-Policy mismatch on ${route}`);
  let csp = EXPECTED_CSP;
  if (route.startsWith("/histology/microscopy/")) {
    csp = csp.replace("img-src 'self' data:;", "img-src 'self' data: https://raw.githubusercontent.com;");
  }
  if (GITHUB_API_CSP_ROUTES.has(route)) {
    csp = csp.replace(
      "connect-src 'self';",
      "connect-src 'self' https://api.github.com; frame-src 'self';",
    );
  }
  assert.deepEqual(resolved.get("content-security-policy"), [csp], `CSP mismatch on ${route}`);
}

// Verify script-src forbids unsafe-inline and unsafe-eval, and object-src stays 'none'
const scriptSrc = EXPECTED_CSP.split(";").map(s => s.trim()).find(s => s.startsWith("script-src "));
assert.equal(scriptSrc, "script-src 'self'");
const objectSrc = EXPECTED_CSP.split(";").map(s => s.trim()).find(s => s.startsWith("object-src "));
assert.equal(objectSrc, "object-src 'none'");

// Verify static assets have a single Cache-Control header (no duplicate merging)
// App assets and question banks use no-cache (ETag 304 revalidation) so refreshes pick up updates immediately;
const REVALIDATED_ASSETS = [
  "/vendor/katex/katex.min.js",
  "/vendor/katex/katex.min.css",
  "/print-sheet.js",
  "/assets/version.json",
  "/assets/update.js",
  "/assets/fig15_1.png",
  "/data/shards/ch01.json",
  "/histology/data/shards/ch01.json",
  "/immunology/data/shards/ch01.json",
  "/mayuan/data/shards/ch01.json",
  "/anatomy/data/shards/ch01.json",
  "/data/manifest.json",
  "/data/questions.js",
  "/shared.css",
  "/portal.css",
  "/portal.js",
  "/progress-backup.js",
  "/materials.js",
  "/notices.js",
  "/study-export.js",
  "/sync-merge.js",
  "/focus-manager.js",
  "/live-announcer.js",
  "/styles.css",
  "/app.js",
  "/access-gate.js",
  "/admin.js",
  "/ai-tutor.js",
  "/course-config.js",
  "/course-loader.js",
  "/theme.js",
  "/utils.js",
  "/forum.js",
  "/forum.css",
  "/forum-page.js",
  "/script-loader.js",
  "/holiday-gate.js",
  "/christmas-skater.js",
  "/histology/microscopy/microscopy.css",
  "/histology/microscopy/microscopy.js",
  "/histology/microscopy/light.js",
  "/histology/microscopy/electron.js",
  "/vocab/vocab.css",
  "/vocab/vocab.js",
  "/vocab/data/manifest.json",
  "/vocab/data/shards/biochemistry.json",
  "/vocab/data/vocab.js",
];

for (const asset of REVALIDATED_ASSETS) {
  const resolved = resolveHeaders(rules, asset);
  assert.deepEqual(resolved.get("cloudflare-cdn-cache-control"), ["no-cache, must-revalidate"], asset);
  assert.deepEqual(
    resolved.get("cache-control"),
    ["no-cache"],
    `Expected no-cache Cache-Control on ${asset}`,
  );
  assert.deepEqual(resolved.get("x-content-type-options"), ["nosniff"], `X-Content-Type-Options mismatch on ${asset}`);
}

// Verify zero inline <script> tags across all HTML pages and portal.js is referenced in index.html
const HTML_FILES = [
  "index.html",
  "admin.html",
  "forum.html",
  "biochem.html",
  "histology/index.html",
  "histology/subject.html",
  "histology/microscopy/index.html",
  "histology/microscopy/electron.html",
  "immunology/index.html",
  "mayuan/index.html",
  "anatomy/index.html",
  "vocab/index.html",
];

for (const file of HTML_FILES) {
  const html = readFileSync(new URL(file, ROOT), "utf8");
  const scriptTags = [...html.matchAll(/<script\b([^>]*)>/gi)];
  for (const match of scriptTags) {
    assert.ok(/\bsrc\s*=\s*["'][^"']+["']/i.test(match[1]), `Found inline <script> tag in ${file}: ${match[0]}`);
  }
}

const indexHtml = readFileSync(new URL("index.html", ROOT), "utf8");
assert.ok(indexHtml.includes('<script src="portal.js"></script>'), "index.html must load portal.js");

console.log("OK: _headers HTML security rules, static asset Cache-Control isolation, and zero inline <script> tags");
