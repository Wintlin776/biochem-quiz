import assert from "node:assert/strict";
import {
  ALLOWED_COURSE_PREFIXES,
  EDGE_CACHE_CONTROL,
  MAX_FILE_BYTES,
  normalizeMaterialPath,
  normalizeTreePayload,
  onRequestGet,
  onRequestOptions,
  validateFilePath,
} from "../functions/api/materials.js";

// 1. Path normalization & validation unit tests
{
  assert.equal(normalizeMaterialPath("biochem/第一篇/第1章.pdf"), "biochem/第一篇/第1章.pdf");
  assert.equal(normalizeMaterialPath("/biochem/ch1.pdf/"), "biochem/ch1.pdf");
  assert.equal(normalizeMaterialPath(""), null);
  assert.equal(normalizeMaterialPath("../secret.pdf"), null);
  assert.equal(normalizeMaterialPath("biochem/../histology/a.pdf"), null);
  assert.equal(normalizeMaterialPath("biochem/%2e%2e/secret.pdf"), null);
  assert.equal(normalizeMaterialPath("biochem/./a.pdf"), null);
  assert.equal(normalizeMaterialPath("biochem\\a.pdf"), null);
  assert.equal(normalizeMaterialPath("biochem/a.pdf\0"), null);
  assert.equal(normalizeMaterialPath("biochem/.env"), null);
  assert.equal(normalizeMaterialPath("biochem/.hidden/a.pdf"), null);

  assert.deepEqual(ALLOWED_COURSE_PREFIXES, ["biochem", "histology", "immunology", "mayuan", "anatomy"]);

  // Valid allowlisted preview files
  const okPdf = validateFilePath("biochem/第一篇/第1章-蛋白质.pdf");
  assert.equal(okPdf.ok, true);
  assert.equal(okPdf.courseId, "biochem");
  assert.equal(okPdf.contentType, "application/pdf");

  const okMd = validateFilePath("histology/notes/速记.md");
  assert.equal(okMd.ok, true);
  assert.equal(okMd.contentType, "text/markdown; charset=utf-8");

  const okImg = validateFilePath("anatomy/diagrams/plexus.webp");
  assert.equal(okImg.ok, true);
  assert.equal(okImg.contentType, "image/webp");

  const okTxt = validateFilePath("mayuan/outline.txt");
  assert.equal(okTxt.ok, true);
  assert.equal(okTxt.contentType, "text/plain; charset=utf-8");

  // Rejections
  const badTraversal = validateFilePath("biochem/../etc/passwd");
  assert.equal(badTraversal.ok, false);
  assert.equal(badTraversal.status, 400);

  const badPrefix = validateFilePath("other-course/ch1.pdf");
  assert.equal(badPrefix.ok, false);
  assert.equal(badPrefix.status, 403);

  const badRootOnly = validateFilePath("biochem");
  assert.equal(badRootOnly.ok, false);
  assert.equal(badRootOnly.status, 400);

  for (const disallowed of ["biochem/x.html", "biochem/x.svg", "biochem/x.js", "biochem/x.zip", "biochem/x.exe"]) {
    const res = validateFilePath(disallowed);
    assert.equal(res.ok, false, `Expected rejection for ${disallowed}`);
    assert.equal(res.status, 403);
  }
}

// 2. Tree normalization filters dotfiles and unknown prefixes and sorts deterministically
{
  const payload = normalizeTreePayload([
    { path: "README.md", type: "blob", size: 500 },
    { path: "biochem/.gitkeep", type: "blob", size: 0 },
    { path: "biochem/第一篇", type: "tree" },
    { path: "biochem/第一篇/第10章.pdf", type: "blob", size: 2048 },
    { path: "biochem/第一篇/第2章.pdf", type: "blob", size: 1024 },
    { path: "other/hack.pdf", type: "blob", size: 10 },
    { path: "anatomy/Unit1/intro.md", type: "blob", size: 320 },
  ]);

  assert.equal(payload.ok, true);
  assert.equal(payload.owner, "Wintlin776");
  assert.equal(payload.repo, "med-quiz-materials");
  assert.deepEqual(Object.keys(payload.courses), ALLOWED_COURSE_PREFIXES);
  assert.deepEqual(
    payload.courses.biochem.entries.map(e => `${e.type}:${e.relPath}`),
    ["dir:第一篇", "file:第一篇/第2章.pdf", "file:第一篇/第10章.pdf"],
  );
  assert.deepEqual(
    payload.courses.anatomy.entries.map(e => `${e.type}:${e.relPath}`),
    ["file:Unit1/intro.md"],
  );
  assert.equal(payload.courses.histology.entries.length, 0);
}

// Helper to run handler with mocked global fetch and Cloudflare caches.default
async function withMocks({ fetchImpl, enableCache = false }, fn) {
  const origFetch = globalThis.fetch;
  const origCaches = globalThis.caches;
  const cacheStore = new Map();

  globalThis.fetch = fetchImpl;
  if (enableCache) {
    globalThis.caches = {
      default: {
        async match(req) {
          const hit = cacheStore.get(typeof req === "string" ? req : req.url);
          return hit ? hit.clone() : undefined;
        },
        async put(req, res) {
          cacheStore.set(typeof req === "string" ? req : req.url, res.clone());
        },
      },
    };
  } else {
    globalThis.caches = undefined;
  }

  try {
    return await fn({ cacheStore });
  } finally {
    globalThis.fetch = origFetch;
    globalThis.caches = origCaches;
  }
}

// 3. GET /api/materials?action=tree uses GITHUB_TOKEN, caches in Cloudflare Cache API, and sets edge cache headers
{
  let fetchCalls = 0;
  let capturedAuth = "";
  const waitUntilPromises = [];

  await withMocks(
    {
      enableCache: true,
      fetchImpl: async (url, init = {}) => {
        fetchCalls += 1;
        capturedAuth = init.headers?.Authorization || "";
        assert.ok(String(url).includes("/git/trees/main?recursive=1"));
        return new Response(
          JSON.stringify({
            truncated: false,
            tree: [
              { path: "biochem/ch1.pdf", type: "blob", size: 1234 },
              { path: "histology/ch2.md", type: "blob", size: 456 },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    },
    async () => {
      const req1 = new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=tree", {
        headers: { Origin: "https://biochem-quiz-alo.pages.dev" },
      });
      const res1 = await onRequestGet({
        request: req1,
        env: { GITHUB_TOKEN: "ghp_secret_test_token" },
        waitUntil: p => waitUntilPromises.push(p),
      });
      await Promise.all(waitUntilPromises);

      assert.equal(res1.status, 200);
      assert.equal(res1.headers.get("Cache-Control"), EDGE_CACHE_CONTROL);
      assert.equal(res1.headers.get("X-Content-Type-Options"), "nosniff");
      assert.equal(res1.headers.get("Access-Control-Allow-Origin"), "https://biochem-quiz-alo.pages.dev");
      assert.equal(capturedAuth, "Bearer ghp_secret_test_token");
      assert.equal(fetchCalls, 1);

      const json1 = await res1.json();
      assert.equal(json1.ok, true);
      assert.equal(json1.courses.biochem.entries.length, 1);
      assert.equal(json1.courses.histology.entries.length, 1);

      // Second request should be served from Cloudflare edge cache without calling GitHub
      const req2 = new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=tree&nocache=1");
      const res2 = await onRequestGet({
        request: req2,
        env: { GITHUB_TOKEN: "ghp_secret_test_token" },
      });
      assert.equal(res2.status, 200);
      assert.equal(fetchCalls, 1);
    },
  );
}

// 4. GET /api/materials?action=tree handles upstream rate limit (403/429) cleanly without leaking secrets
{
  await withMocks(
    {
      fetchImpl: async () =>
        new Response("rate limited", {
          status: 403,
          headers: { "X-RateLimit-Remaining": "0", "Retry-After": "120" },
        }),
    },
    async () => {
      const res = await onRequestGet({
        request: new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=tree"),
        env: { GITHUB_TOKEN: "ghp_must_never_leak" },
      });
      assert.equal(res.status, 429);
      assert.equal(res.headers.get("Retry-After"), "120");
      const text = await res.text();
      assert.ok(!text.includes("ghp_must_never_leak"));
    },
  );
}

// 5. GET /api/materials?action=file streams allowlisted files inline and enforces security guardrails
{
  const pdfBytes = new TextEncoder().encode("%PDF-1.7 mock content");
  let lastUpstreamUrl = "";

  await withMocks(
    {
      fetchImpl: async (url) => {
        lastUpstreamUrl = String(url);
        if (lastUpstreamUrl.includes("spoof.pdf")) {
          return new Response("<html><script>alert(1)</script></html>", {
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          });
        }
        if (lastUpstreamUrl.includes("huge.pdf")) {
          return new Response("tiny body", {
            status: 200,
            headers: {
              "Content-Type": "application/pdf",
              "Content-Length": String(MAX_FILE_BYTES + 1),
            },
          });
        }
        return new Response(pdfBytes, {
          status: 200,
          headers: {
            "Content-Type": "application/octet-stream",
            "Content-Length": String(pdfBytes.byteLength),
          },
        });
      },
    },
    async () => {
      // Valid PDF inline preview
      const okRes = await onRequestGet({
        request: new Request(
          "https://biochem-quiz-alo.pages.dev/api/materials?action=file&path=" +
            encodeURIComponent("biochem/第一篇/第1章.pdf"),
        ),
        env: {},
      });
      assert.equal(okRes.status, 200);
      assert.equal(okRes.headers.get("Content-Type"), "application/pdf");
      assert.ok(okRes.headers.get("Content-Disposition").startsWith("inline;"));
      assert.equal(okRes.headers.get("X-Content-Type-Options"), "nosniff");
      assert.equal(okRes.headers.get("X-Frame-Options"), "SAMEORIGIN");
      assert.equal(okRes.headers.get("Cache-Control"), EDGE_CACHE_CONTROL);
      assert.equal(await okRes.text(), "%PDF-1.7 mock content");

      // Valid PDF attachment download
      const dlRes = await onRequestGet({
        request: new Request(
          "https://biochem-quiz-alo.pages.dev/api/materials?action=file&download=1&path=" +
            encodeURIComponent("biochem/第一篇/第1章.pdf"),
        ),
        env: {},
      });
      assert.equal(dlRes.status, 200);
      assert.ok(dlRes.headers.get("Content-Disposition").startsWith("attachment;"));

      // Path traversal -> 400
      const travRes = await onRequestGet({
        request: new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=file&path=biochem/../secret.pdf"),
        env: {},
      });
      assert.equal(travRes.status, 400);

      // Unknown prefix -> 403
      const prefixRes = await onRequestGet({
        request: new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=file&path=unknown/ch1.pdf"),
        env: {},
      });
      assert.equal(prefixRes.status, 403);

      // Disallowed file extension -> 403
      const extRes = await onRequestGet({
        request: new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=file&path=biochem/evil.html"),
        env: {},
      });
      assert.equal(extRes.status, 403);

      // HTML MIME spoofing from upstream -> 403
      const spoofRes = await onRequestGet({
        request: new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=file&path=biochem/spoof.pdf"),
        env: {},
      });
      assert.equal(spoofRes.status, 403);

      // > 25 MB file -> 413
      const hugeRes = await onRequestGet({
        request: new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=file&path=biochem/huge.pdf"),
        env: {},
      });
      assert.equal(hugeRes.status, 413);

      // Disallowed Origin -> 403
      const badOriginRes = await onRequestGet({
        request: new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=tree", {
          headers: { Origin: "https://evil.example.com" },
        }),
        env: {},
      });
      assert.equal(badOriginRes.status, 403);

      // OPTIONS preflight
      const optRes = await onRequestOptions({
        request: new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=tree", {
          method: "OPTIONS",
          headers: { Origin: "https://biochem-quiz-alo.pages.dev" },
        }),
      });
      assert.equal(optRes.status, 204);
    },
  );
}

console.log("OK: materials API tree caching, path validation, MIME allowlist, size limit, and CORS");
