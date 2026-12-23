import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;

function parseHeadersFile(text) {
  const rules = [];
  let current = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (!/^\s/.test(rawLine)) {
      current = { path: trimmed, headers: [] };
      rules.push(current);
    } else {
      assert.ok(current, `Header line before path rule: ${rawLine}`);
      const colon = trimmed.indexOf(":");
      assert.ok(colon > 0, `Invalid header line: ${rawLine}`);
      const name = trimmed.slice(0, colon).trim();
      const value = trimmed.slice(colon + 1).trim();
      current.headers.push({ name, value });
    }
  }
  return rules;
}

function collectHtmlFiles(dir, acc = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === ".git" || entry === "node_modules" || entry === "vendor") continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) collectHtmlFiles(full, acc);
    else if (entry.endsWith(".html")) acc.push(full);
  }
  return acc;
}

const headersText = readFileSync(join(ROOT, "_headers"), "utf8");
const rules = parseHeadersFile(headersText);

// Cloudflare Pages _headers supports up to 100 path rules.
assert.ok(rules.length <= 100, `Expected <= 100 rules in _headers, got ${rules.length}`);

// Ensure no catch-all /* rule exists (prevents duplicate Cache-Control headers).
for (const rule of rules) {
  assert.notEqual(rule.path, "/*", "Must not add catch-all /* rule to _headers");
  const cacheHeaders = rule.headers.filter((h) => h.name.toLowerCase() === "cache-control");
  assert.ok(cacheHeaders.length <= 1, `Duplicate Cache-Control in rule ${rule.path}`);
}

const byPath = new Map(rules.map((r) => [r.path, new Map(r.headers.map((h) => [h.name, h.value]))]));

// Verify /portal.js cache rule.
const portalJs = byPath.get("/portal.js");
assert.ok(portalJs, "Missing /portal.js rule in _headers");
assert.equal(portalJs.get("Cache-Control"), "public, max-age=300, stale-while-revalidate=86400");
assert.equal(portalJs.get("X-Content-Type-Options"), "nosniff");

const STANDARD_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
const MICROSCOPY_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://raw.githubusercontent.com; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

const STANDARD_HTML_ROUTES = [
  "/",
  "/index.html",
  "/admin.html",
  "/biochem.html",
  "/anatomy/",
  "/anatomy/index.html",
  "/histology/",
  "/histology/index.html",
  "/histology/subject.html",
  "/immunology/",
  "/immunology/index.html",
  "/mayuan/",
  "/mayuan/index.html",
];

const MICROSCOPY_HTML_ROUTES = [
  "/histology/microscopy/",
  "/histology/microscopy/index.html",
];

for (const route of STANDARD_HTML_ROUTES) {
  const hdrs = byPath.get(route);
  assert.ok(hdrs, `Missing _headers rule for HTML route: ${route}`);
  assert.equal(hdrs.get("Content-Security-Policy"), STANDARD_CSP, `Unexpected CSP on ${route}`);
  assert.equal(hdrs.get("X-Frame-Options"), "DENY", `Missing X-Frame-Options on ${route}`);
  assert.equal(hdrs.get("X-Content-Type-Options"), "nosniff", `Missing X-Content-Type-Options on ${route}`);
  assert.equal(hdrs.get("Referrer-Policy"), "no-referrer", `Missing Referrer-Policy on ${route}`);
}

for (const route of MICROSCOPY_HTML_ROUTES) {
  const hdrs = byPath.get(route);
  assert.ok(hdrs, `Missing _headers rule for microscopy route: ${route}`);
  assert.equal(hdrs.get("Content-Security-Policy"), MICROSCOPY_CSP, `Unexpected CSP on ${route}`);
  assert.equal(hdrs.get("X-Frame-Options"), "DENY", `Missing X-Frame-Options on ${route}`);
  assert.equal(hdrs.get("X-Content-Type-Options"), "nosniff", `Missing X-Content-Type-Options on ${route}`);
  assert.equal(hdrs.get("Referrer-Policy"), "no-referrer", `Missing Referrer-Policy on ${route}`);
}

// Verify no HTML file has an inline <script> tag and index.html loads portal.js.
const htmlFiles = collectHtmlFiles(ROOT);
assert.equal(htmlFiles.length, 9, `Expected 9 HTML files, found ${htmlFiles.length}`);
for (const file of htmlFiles) {
  const content = readFileSync(file, "utf8");
  const scriptTags = content.match(/<script\b[^>]*>/gi) || [];
  for (const tag of scriptTags) {
    assert.ok(/\bsrc\s*=/i.test(tag), `Found inline <script> in ${relative(ROOT, file)}: ${tag}`);
  }
}

const indexHtml = readFileSync(join(ROOT, "index.html"), "utf8");
assert.ok(indexHtml.includes('<script src="portal.js"></script>'), "index.html must load portal.js");

console.log("OK: _headers HTML CSP/clickjacking rules, /portal.js cache rule, and zero inline <script> tags across all 9 HTML files");
