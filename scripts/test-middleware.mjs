import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createMockD1 } from "./_lib/mock-d1.mjs";
import { onRequest } from "../functions/_middleware.js";
import {
  ALLOWLISTED_ROOT_FILES,
  MAX_ROUTES_RULES,
  REQUIRED_COURSE_ENTRY_FILES,
  REQUIRED_TOOL_ENTRY_FILES,
  getExpectedRoutesExclude,
  matchesRoutesPattern,
  validateRoutesConfig,
} from "./build-dist.mjs";

async function invoke(path, env = undefined) {
  let nextCalled = false;
  const response = await onRequest({
    request: new Request(`https://example.test${path}`),
    env,
    next: async () => {
      nextCalled = true;
      return new Response("OK", { status: 200 });
    },
  });
  return { response, nextCalled };
}

async function assertBlocked(path, label = path) {
  const { response, nextCalled } = await invoke(path);
  assert.equal(response.status, 404, `Expected 404 for ${label}, got ${response.status}`);
  assert.equal(nextCalled, false, `Expected context.next() not to be called for ${label}`);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
}

async function assertAllowed(path, label = path) {
  const { response, nextCalled } = await invoke(path);
  assert.equal(response.status, 200, `Expected 200 for ${label}, got ${response.status}`);
  assert.equal(nextCalled, true, `Expected context.next() to be called for ${label}`);
}

// 1. Canonical blocked paths
const CANONICAL_BLOCKED_PATHS = [
  "/AGENTS.md",
  "/AGENT.md",
  "/MEMORY.md",
  "/agents.md",
  "/README.md",
  "/DESIGN.md",
  "/PRODUCT.md",
  "/CLAUDE.md",
  "/scripts",
  "/scripts/d1-schema.sql",
  "/data/raw",
  "/data/raw/marker.txt",
  "/functions",
  "/functions/_middleware.js",
  "/.git/HEAD",
  "/.gitignore",
  "/.dev.vars",
  "/.impeccable/config",
  "/nested/.env",
  "/.well-known-fake/test",
  "/.well-known/.hidden",
  "/anatomy/data/raw/source.pdf",
  "/histology/data/raw/source.pdf",
  "/immunology/data/raw/source.pdf",
  "/mayuan/data/raw/source.pdf",
  "/ios",
  "/ios/MedQuizApp/MedQuizApp.xcodeproj",
];
for (const path of CANONICAL_BLOCKED_PATHS) {
  await assertBlocked(path);
}

// 2. Non-canonical bypass variants: repeated slashes, trailing slashes, mixed case,
//    backslashes, dot segments, multi-encoding, null bytes, and malformed encoding
const BYPASS_BLOCKED_PATHS = [
  "//scripts/d1-schema.sql",
  "///scripts///d1-schema.sql",
  "//AGENTS.md",
  "/AGENTS.md/",
  "/agents.md/",
  "/AGENTS.md///",
  "/AgEnTs.Md",
  "/ReAdMe.Md/",
  "/ScRiPtS/test-sync.mjs",
  "/data//raw/marker.txt",
  "/data//raw/inert-canary.txt",
  "/data/raw/",
  "/data/RAW/marker.txt",
  "/histology/data//raw/canary.txt",
  "/functions/",
  "/FUNCTIONS/_lib/sync.js",
  "/%2fscripts/d1-schema.sql",
  "/%73cripts/d1-schema.sql",
  "/%2573cripts/d1-schema.sql",
  "/%252573cripts/d1-schema.sql",
  "/%41%47%45%4e%54%53.md",
  "/%2541GENTS.md",
  "/%73cripts/d1-schema.sql%ZZ",
  "/%ZZ",
  "/%25ZZ",
  "/%E0%A4%A",
  "/data%5craw%5cmarker.txt",
  "/%5cscripts%5cd1-schema.sql",
  "/foo/%2e%2e/scripts/d1-schema.sql",
  "/foo/%252e%252e/scripts/d1-schema.sql",
  "/%2e/AGENTS.md",
  "/%252e/AGENTS.md",
  "/.well-known/%2e%2e/.git/config",
  "/.well-known/%252e%252e/.git/config",
  "/scripts/%252e%252e/index.html",
  "/AGENTS.md%00",
  "/index.html%00",
  "//ios/Packages/MedQuizKit/Package.swift",
  "/%69os/secret",
];
for (const path of BYPASS_BLOCKED_PATHS) {
  await assertBlocked(path);
}

// 3. Allowed public routes, static assets, API routes, root, and /.well-known/*
for (const path of [
  "/",
  "/index.html",
  "/biochem.html",
  "/admin.html",
  "/forum",
  "/forum.html",
  "/app.js",
  "/styles.css",
  "/histology/",
  "/histology/index.html",
  "/histology/microscopy/electron",
  "/histology/microscopy/electron.html",
  "/immunology/",
  "/immunology/index.html",
  "/mayuan/",
  "/api/sync",
  "/api/ai",
  "/api/admin",
  "/api/reactions",
  "/api/site-status",
  "/api/notices",
  "/histology/api/sync",
  "/immunology/api/sync",
  "/mayuan/api/sync",
  "/anatomy/api/sync",
  "/assets/icon.svg",
  "/vendor/katex/katex.min.js",
  "/data/manifest.json",
  "/data/questions.js",
  "/data/shards/ch1.json",
  "/.well-known/",
  "/.well-known/acme-challenge/token123",
  "/.well-known/security.txt",
  "/scripts-info.html",
  "/functions-guide.html",
]) {
  await assertAllowed(path);
}

// 4. Course maintenance interception: all courses open by default, controlled via D1
{
  const assertMaintenanceSecurity = (response, html, label) => {
    assert.equal(response.headers.get("Cache-Control"), "no-store", `${label}: Cache-Control`);
    assert.equal(response.headers.get("X-Frame-Options"), "DENY", `${label}: X-Frame-Options`);
    assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff", `${label}: X-Content-Type-Options`);
    assert.equal(response.headers.get("Referrer-Policy"), "no-referrer", `${label}: Referrer-Policy`);

    const csp = response.headers.get("Content-Security-Policy") || "";
    const directives = csp.split(";").map((d) => d.trim()).filter(Boolean);
    assert.ok(
      directives.includes("frame-ancestors 'none'"),
      `${label}: CSP must include frame-ancestors 'none', got: ${csp}`,
    );
    const scriptSrc = directives.find((d) => d.startsWith("script-src "));
    assert.equal(
      scriptSrc,
      "script-src 'self'",
      `${label}: CSP script-src must be exactly script-src 'self' (no 'unsafe-inline'), got: ${scriptSrc}`,
    );
    assert.ok(
      directives.includes("object-src 'none'"),
      `${label}: CSP must include object-src 'none', got: ${csp}`,
    );

    const scriptTags = [...html.matchAll(/<script\b([^>]*)>/gi)];
    for (const match of scriptTags) {
      assert.ok(
        /\bsrc\s*=\s*["'][^"']+["']/i.test(match[1]),
        `${label}: Maintenance page must not contain inline <script> tags: ${match[0]}`,
      );
    }
    assert.equal(
      /\bonclick\s*=/i.test(html),
      false,
      `${label}: Maintenance page must not contain inline onclick= attributes`,
    );
    assert.equal(
      /\bon[a-z]+\s*=/i.test(html),
      false,
      `${label}: Maintenance page must not contain inline event handler attributes`,
    );
  };

  const { response, nextCalled } = await invoke("/anatomy/");
  assert.equal(response.status, 200, "Anatomy should be open by default");
  assert.equal(nextCalled, true);

  const { db } = createMockD1();
  // Close anatomy via D1 with custom message
  await db.prepare(
    "INSERT INTO course_site_status (course, is_open, maintenance_message, updated_at) VALUES ('anatomy', 0, '解剖题库升级中', ?)"
  ).bind(Date.now()).run();
  const closedAna = await invoke("/anatomy/", { SYNC_DB: db });
  assert.equal(closedAna.response.status, 503);
  assert.equal(closedAna.nextCalled, false);
  const closedAnaHtml = await closedAna.response.text();
  assert.ok(closedAnaHtml.includes("解剖题库升级中"));
  assertMaintenanceSecurity(closedAna.response, closedAnaHtml, "/anatomy/");

  // Close biochem via D1 with custom message
  await db.prepare(
    "INSERT INTO course_site_status (course, is_open, maintenance_message, updated_at) VALUES ('biochem', 0, '生化题库升级中', ?)"
  ).bind(Date.now()).run();
  const closedBio = await invoke("/biochem.html", { SYNC_DB: db });
  assert.equal(closedBio.response.status, 503);
  assert.equal(closedBio.nextCalled, false);
  const closedBioHtml = await closedBio.response.text();
  assert.ok(closedBioHtml.includes("生化题库升级中"));
  assertMaintenanceSecurity(closedBio.response, closedBioHtml, "/biochem.html");

  // Maintenance page shared theme assets, prefers-color-scheme fallback, reload link, and token usage
  assert.ok(
    closedBioHtml.includes('<link rel="stylesheet" href="/shared.css?v=theme-picker"'),
    "Maintenance page must load root-relative /shared.css?v=theme-picker",
  );
  assert.ok(
    closedBioHtml.includes('<script src="/theme.js?v=theme-picker"></script>'),
    "Maintenance page must load root-relative /theme.js?v=theme-picker",
  );
  assert.ok(
    closedBioHtml.includes("@media (prefers-color-scheme: light)"),
    "Maintenance page must include CSS prefers-color-scheme: light fallback for no-JS users",
  );
  assert.ok(
    closedBioHtml.includes('<a class="btn btn-secondary" href="">刷新重试</a>'),
    "Maintenance page must use a plain anchor link for reload instead of inline onclick",
  );
  assert.equal(
    closedBioHtml.includes("medical_quiz_theme_v1"),
    false,
    "Maintenance page must not read stale medical_quiz_theme_v1 key",
  );
  assert.equal(
    closedBioHtml.includes('localStorage.getItem("theme")'),
    false,
    "Maintenance page must not read stale theme key",
  );
  assert.equal(
    closedBioHtml.includes('"sage"'),
    false,
    "Maintenance page must not reference nonexistent sage theme ID",
  );
  assert.equal(
    closedBioHtml.includes(":root {"),
    false,
    "Maintenance page must not hardcode a :root palette block",
  );
  assert.equal(
    closedBioHtml.includes('html[data-theme="light"]'),
    false,
    "Maintenance page must not hardcode an inline html[data-theme=\"light\"] palette block",
  );
  assert.ok(
    closedBioHtml.includes("background-color: var(--bg,"),
    "Maintenance page body must use background-color so radical theme atmospheres stay visible",
  );

  // Nested closed course route also receives root-relative shared theme assets and security headers
  await db.prepare(
    "INSERT INTO course_site_status (course, is_open, maintenance_message, updated_at) VALUES ('histology', 0, '', ?)"
  ).bind(Date.now()).run();
  const closedNested = await invoke("/histology/microscopy/electron", { SYNC_DB: db });
  assert.equal(closedNested.response.status, 503);
  assert.equal(closedNested.nextCalled, false);
  const closedNestedHtml = await closedNested.response.text();
  assert.ok(closedNestedHtml.includes('href="/shared.css?v=theme-picker"'));
  assert.ok(closedNestedHtml.includes('src="/theme.js?v=theme-picker"'));
  assertMaintenanceSecurity(closedNested.response, closedNestedHtml, "/histology/microscopy/electron");
}

for (const path of ["/biochem", "/histology/", "/anatomy/index.html"]) {
  const { response } = await invoke(path);
  assert.equal(response.headers.get("Cache-Control"), "no-cache");
  assert.equal(response.headers.get("Cloudflare-CDN-Cache-Control"), "no-cache, must-revalidate");
}

// 5. Verify _routes.json routes wildcard paths through middleware and stays synced with build-dist.mjs
const routes = JSON.parse(
  readFileSync(new URL("../_routes.json", import.meta.url), "utf8"),
);
assert.equal(routes.version, 1);
assert.ok(Array.isArray(routes.include) && routes.include.includes("/*"));
assert.ok(Array.isArray(routes.exclude));
const totalRules = routes.include.length + routes.exclude.length;
assert.ok(
  totalRules <= MAX_ROUTES_RULES,
  `Expected <= ${MAX_ROUTES_RULES} total rules in _routes.json, got ${totalRules}`,
);
assert.ok(routes.exclude.includes("/print-sheet.js"));
assert.deepEqual(
  validateRoutesConfig(routes),
  [],
  `Expected _routes.json to pass validateRoutesConfig(): ${validateRoutesConfig(routes).join("; ")}`,
);
assert.deepEqual(
  routes.exclude,
  getExpectedRoutesExclude(),
  "_routes.json exclude rules must match getExpectedRoutesExclude() from scripts/build-dist.mjs",
);

for (const pattern of routes.exclude) {
  assert.ok(pattern.startsWith("/"), `Exclude pattern must start with /: ${pattern}`);
  assert.ok(!pattern.startsWith("/scripts"), `Must not exclude /scripts: ${pattern}`);
  assert.ok(!pattern.startsWith("/functions"), `Must not exclude /functions: ${pattern}`);
  assert.ok(!pattern.startsWith("/data/raw"), `Must not exclude /data/raw: ${pattern}`);
  assert.notEqual(pattern, "/data/*", "Must not exclude /data/* because /data/raw lives under /data/");
  assert.ok(!pattern.includes("/api/"), `Must not exclude API route: ${pattern}`);
}

function isExcludedByRoutes(pathname) {
  return routes.exclude.some((pattern) => matchesRoutesPattern(pattern, pathname));
}

// 5. Verify no blocked path or bypass variant matches any _routes.json exclude rule
for (const blockedPath of [...CANONICAL_BLOCKED_PATHS, ...BYPASS_BLOCKED_PATHS]) {
  assert.equal(
    isExcludedByRoutes(blockedPath),
    false,
    `Blocked path must not match _routes.json exclude: ${blockedPath}`,
  );
  const parsedPathname = new URL(`https://example.test${blockedPath}`).pathname;
  assert.equal(
    isExcludedByRoutes(parsedPathname),
    false,
    `Parsed blocked pathname must not match _routes.json exclude: ${parsedPathname}`,
  );
}

// 6. Verify no API route matches any _routes.json exclude rule
for (const apiPath of [
  "/api/sync",
  "/api/ai",
  "/api/admin",
  "/api/reactions",
  "/api/passphrase-apply",
  "/api/site-status",
  "/api/notices",
  "/histology/api/sync",
  "/immunology/api/sync",
  "/mayuan/api/sync",
  "/anatomy/api/sync",
]) {
  assert.equal(
    isExcludedByRoutes(apiPath),
    false,
    `API route must not match _routes.json exclude: ${apiPath}`,
  );
}

// 7. Verify every public static asset loaded by all HTML pages matches an exclude rule
const ROOT_URL = new URL("../", import.meta.url);
const HTML_PAGES = [
  ...ALLOWLISTED_ROOT_FILES.filter((file) => file.endsWith(".html")),
  ...REQUIRED_COURSE_ENTRY_FILES,
  ...REQUIRED_TOOL_ENTRY_FILES,
];
const QUIZ_PAGES = new Set([
  "biochem.html",
  "histology/index.html",
  "immunology/index.html",
  "mayuan/index.html",
  "anatomy/index.html",
]);

for (const page of HTML_PAGES) {
  const html = readFileSync(new URL(page, ROOT_URL), "utf8");
  const baseUrl = new URL(`https://example.test/${page}`);
  const isCoursePage = page === "biochem.html" || REQUIRED_COURSE_ENTRY_FILES.includes(page);
  if (isCoursePage) {
    assert.equal(
      isExcludedByRoutes(`/${page}`),
      false,
      `Course entry page must route through middleware for maintenance checks: /${page}`,
    );
  }
  const assets = isCoursePage ? [] : [`/${page}`];

  for (const match of html.matchAll(/<link\b[^>]*\bhref=["']([^"']+)["']/gi)) {
    const href = match[1];
    if (href.startsWith("data:") || /^https?:/i.test(href)) continue;
    assets.push(new URL(href, baseUrl).pathname);
  }
  for (const match of html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)) {
    const src = match[1];
    if (src.startsWith("data:") || /^https?:/i.test(src)) continue;
    assets.push(new URL(src, baseUrl).pathname);
  }
  if (QUIZ_PAGES.has(page)) {
    assets.push(new URL("data/manifest.json", baseUrl).pathname);
    assets.push(new URL("data/questions.js", baseUrl).pathname);
    assets.push(new URL("data/shards/ch01.json", baseUrl).pathname);
  }
  if (
    page === "histology/microscopy/index.html" ||
    page === "histology/microscopy/electron.html"
  ) {
    assets.push("/histology/microscopy/light.js");
    assets.push("/histology/microscopy/electron.js");
  }

  for (const assetPath of assets) {
    assert.equal(
      isExcludedByRoutes(assetPath),
      true,
      `Static asset loaded by ${page} must be excluded in _routes.json: ${assetPath}`,
    );
  }
}

// 8. Verify drift detection when a new allowlisted root file is missing from _routes.json
const driftViolations = validateRoutesConfig(routes, {
  rootFiles: [...ALLOWLISTED_ROOT_FILES, "unexcluded-test-asset.js"],
});
assert.ok(
  driftViolations.some((msg) => msg.includes("/unexcluded-test-asset.js")),
  `Expected drift check to flag missing /unexcluded-test-asset.js, got: ${driftViolations.join("; ")}`,
);

console.log("OK: middleware canonicalization, fail-closed decoding, public route allowlist, and _routes.json sync & coverage invariants");
