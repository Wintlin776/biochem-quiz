import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { onRequest } from "../functions/_middleware.js";

async function invoke(path) {
  let nextCalled = false;
  const response = await onRequest({
    request: new Request(`https://example.test${path}`),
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
for (const path of [
  "/AGENTS.md",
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
]) {
  await assertBlocked(path);
}

// 2. Non-canonical bypass variants: repeated slashes, trailing slashes, mixed case,
//    backslashes, dot segments, multi-encoding, null bytes, and malformed encoding
for (const path of [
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
]) {
  await assertBlocked(path);
}

// 3. Allowed public routes, static assets, API routes, root, and /.well-known/*
for (const path of [
  "/",
  "/index.html",
  "/biochem.html",
  "/admin.html",
  "/app.js",
  "/styles.css",
  "/histology/",
  "/histology/index.html",
  "/immunology/",
  "/immunology/index.html",
  "/mayuan/",
  "/anatomy/",
  "/api/sync",
  "/api/ai",
  "/api/admin",
  "/api/reactions",
  "/histology/api/sync",
  "/immunology/api/sync",
  "/mayuan/api/sync",
  "/anatomy/api/sync",
  "/assets/icon.svg",
  "/vendor/katex/katex.min.js",
  "/data/manifest.json",
  "/data/questions.js",
  "/data/chapters/ch1.json",
  "/data/shards/ch1.json",
  "/.well-known/",
  "/.well-known/acme-challenge/token123",
  "/.well-known/security.txt",
  "/scripts-info.html",
  "/functions-guide.html",
]) {
  await assertAllowed(path);
}

// 4. Verify _routes.json routes wildcard paths through middleware and only excludes safe public folders
const routes = JSON.parse(
  readFileSync(new URL("../_routes.json", import.meta.url), "utf8"),
);
assert.equal(routes.version, 1);
assert.ok(Array.isArray(routes.include) && routes.include.includes("/*"));
assert.ok(Array.isArray(routes.exclude));
for (const pattern of routes.exclude) {
  assert.ok(pattern.startsWith("/"), `Exclude pattern must start with /: ${pattern}`);
  assert.ok(!pattern.startsWith("/scripts"), `Must not exclude /scripts: ${pattern}`);
  assert.ok(!pattern.startsWith("/functions"), `Must not exclude /functions: ${pattern}`);
  assert.ok(!pattern.startsWith("/data/raw"), `Must not exclude /data/raw: ${pattern}`);
  assert.notEqual(pattern, "/data/*", "Must not exclude /data/* because /data/raw lives under /data/");
  assert.ok(!pattern.includes("/api/"), `Must not exclude API route: ${pattern}`);
}

console.log("OK: middleware canonicalization, fail-closed decoding, public route allowlist, and _routes.json invariants");
