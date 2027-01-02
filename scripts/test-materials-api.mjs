import assert from "node:assert/strict";
import {
  ALLOWED_COURSE_PREFIXES,
  EDGE_CACHE_CONTROL,
  FILE_PROXY_ATTACHMENT_CSP,
  FILE_PROXY_INLINE_CSP,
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

// 3. GET /api/materials?action=tree verifies public visibility anonymously before using GITHUB_TOKEN, caches in Cloudflare Cache API, and sets edge cache headers
{
  const fetchLog = [];
  const waitUntilPromises = [];

  await withMocks(
    {
      enableCache: true,
      fetchImpl: async (url, init = {}) => {
        const urlStr = String(url);
        fetchLog.push({
          url: urlStr,
          auth: init.headers?.Authorization || "",
          redirect: init.redirect,
        });
        if (urlStr.endsWith("/repos/Wintlin776/med-quiz-materials")) {
          return new Response(
            JSON.stringify({ private: false, visibility: "public" }),
            {
              status: 200,
              headers: {
                "Content-Type": "application/json",
                "Cache-Control": "public, max-age=60",
              },
            },
          );
        }
        assert.ok(urlStr.includes("/git/trees/main?recursive=1"));
        return new Response(
          JSON.stringify({
            truncated: false,
            tree: [
              { path: "biochem/ch1.pdf", type: "blob", size: 1234 },
              { path: "histology/ch2.md", type: "blob", size: 456 },
            ],
          }),
          {
            status: 200,
            headers: {
              "Content-Type": "application/json",
              "Cache-Control": "private, max-age=60, s-maxage=60",
            },
          },
        );
      },
    },
    async ({ cacheStore }) => {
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
      assert.equal(fetchLog.length, 2);
      // 1st call: anonymous public visibility check with manual redirects
      assert.ok(fetchLog[0].url.endsWith("/repos/Wintlin776/med-quiz-materials"));
      assert.equal(fetchLog[0].auth, "");
      assert.equal(fetchLog[0].redirect, "manual");
      // 2nd call: credentialed tree fetch with manual redirects
      assert.ok(fetchLog[1].url.includes("/git/trees/main?recursive=1"));
      assert.equal(fetchLog[1].auth, "Bearer ghp_secret_test_token");
      assert.equal(fetchLog[1].redirect, "manual");

      const json1 = await res1.json();
      assert.equal(json1.ok, true);
      assert.equal(json1.courses.biochem.entries.length, 1);
      assert.equal(json1.courses.histology.entries.length, 1);

      // Cached entry must NOT retain request-specific Access-Control-Allow-Origin
      assert.equal(cacheStore.size, 1);
      const cachedEntry = [...cacheStore.values()][0];
      assert.equal(cachedEntry.headers.get("Access-Control-Allow-Origin"), null);

      // Second request (without Origin) should hit edge cache without calling GitHub or leaking Origin from req1
      const req2 = new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=tree&nocache=1");
      const res2 = await onRequestGet({
        request: req2,
        env: { GITHUB_TOKEN: "ghp_secret_test_token" },
      });
      assert.equal(res2.status, 200);
      assert.equal(res2.headers.get("Access-Control-Allow-Origin"), null);
      assert.equal(fetchLog.length, 2);

      // Third request (from a different allowed Origin) should get its own Access-Control-Allow-Origin
      const req3 = new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=tree", {
        headers: { Origin: "https://preview-1.biochem-quiz-alo.pages.dev" },
      });
      const res3 = await onRequestGet({
        request: req3,
        env: { GITHUB_TOKEN: "ghp_secret_test_token" },
      });
      assert.equal(res3.status, 200);
      assert.equal(res3.headers.get("Access-Control-Allow-Origin"), "https://preview-1.biochem-quiz-alo.pages.dev");
      assert.equal(fetchLog.length, 2);
    },
  );
}

// 4. GET /api/materials?action=tree handles upstream rate limit (403/429) cleanly without leaking secrets or caching
{
  await withMocks(
    {
      enableCache: true,
      fetchImpl: async () =>
        new Response("rate limited", {
          status: 403,
          headers: { "X-RateLimit-Remaining": "0", "Retry-After": "120" },
        }),
    },
    async ({ cacheStore }) => {
      const res = await onRequestGet({
        request: new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=tree"),
        env: { GITHUB_TOKEN: "ghp_must_never_leak" },
      });
      assert.equal(res.status, 429);
      assert.equal(res.headers.get("Retry-After"), "120");
      assert.equal(res.headers.get("Cache-Control"), "no-store");
      assert.equal(cacheStore.size, 0);
      const text = await res.text();
      assert.ok(!text.includes("ghp_must_never_leak"));
    },
  );
}

// 5. Non-public repository is refused even when GITHUB_TOKEN is configured, and never enters public cache
{
  for (const scenario of [
    {
      name: "private: true metadata",
      metaRes: () => new Response(JSON.stringify({ private: true, visibility: "private" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    },
    {
      name: "internal visibility metadata",
      metaRes: () => new Response(JSON.stringify({ private: false, visibility: "internal" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    },
    {
      name: "404 on anonymous repo lookup (private repo)",
      metaRes: () => new Response(JSON.stringify({ message: "Not Found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      }),
    },
    {
      name: "private Cache-Control on anonymous repo lookup",
      metaRes: () => new Response(JSON.stringify({ private: false, visibility: "public" }), {
        status: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "private, max-age=60" },
      }),
    },
  ]) {
    let treeApiCalled = false;
    await withMocks(
      {
        enableCache: true,
        fetchImpl: async (url, init = {}) => {
          const urlStr = String(url);
          assert.equal(init.redirect, "manual", `redirect must be manual (${scenario.name})`);
          if (urlStr.endsWith("/repos/Wintlin776/med-quiz-materials")) {
            assert.equal(init.headers?.Authorization, undefined, `visibility check must be anonymous (${scenario.name})`);
            return scenario.metaRes();
          }
          treeApiCalled = true;
          return new Response(JSON.stringify({ tree: [{ path: "biochem/secret.pdf", type: "blob", size: 99 }] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        },
      },
      async ({ cacheStore }) => {
        const res = await onRequestGet({
          request: new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=tree"),
          env: { GITHUB_TOKEN: "ghp_privileged_private_reader" },
        });
        assert.equal(res.status, 403, `Expected 403 for ${scenario.name}`);
        assert.equal(res.headers.get("Cache-Control"), "no-store", `Expected no-store for ${scenario.name}`);
        assert.equal(treeApiCalled, false, `Must not call credentialed tree API for ${scenario.name}`);
        assert.equal(cacheStore.size, 0, `Must not cache non-public response for ${scenario.name}`);
        const body = await res.text();
        assert.ok(!body.includes("ghp_privileged_private_reader"));
        assert.ok(!body.includes("secret.pdf"));
      },
    );
  }
}

// 6. Redirects are blocked on visibility checks, credentialed tree requests, and anonymous file requests
{
  // 6a. Redirect on credentialed tree request after public visibility check passes
  await withMocks(
    {
      enableCache: true,
      fetchImpl: async (url, init = {}) => {
        const urlStr = String(url);
        assert.equal(init.redirect, "manual");
        if (urlStr.endsWith("/repos/Wintlin776/med-quiz-materials")) {
          return new Response(JSON.stringify({ private: false, visibility: "public" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        assert.equal(init.headers?.Authorization, "Bearer ghp_redirect_guard");
        return new Response(null, {
          status: 302,
          headers: { Location: "https://evil.example.com/steal-token" },
        });
      },
    },
    async ({ cacheStore }) => {
      const res = await onRequestGet({
        request: new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=tree"),
        env: { GITHUB_TOKEN: "ghp_redirect_guard" },
      });
      assert.equal(res.status, 502);
      assert.equal(res.headers.get("Cache-Control"), "no-store");
      assert.equal(cacheStore.size, 0);
      const body = await res.text();
      assert.ok(!body.includes("ghp_redirect_guard"));
    },
  );

  // 6b. Redirect on anonymous visibility check stops before credentialed tree call
  {
    let treeCalled = false;
    await withMocks(
      {
        enableCache: true,
        fetchImpl: async (url, init = {}) => {
          assert.equal(init.redirect, "manual");
          if (String(url).endsWith("/repos/Wintlin776/med-quiz-materials")) {
            return new Response(null, {
              status: 301,
              headers: { Location: "https://api.github.com/repos/other/private-repo" },
            });
          }
          treeCalled = true;
          return new Response(JSON.stringify({ tree: [] }), { status: 200 });
        },
      },
      async ({ cacheStore }) => {
        const res = await onRequestGet({
          request: new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=tree"),
          env: { GITHUB_TOKEN: "ghp_redirect_guard" },
        });
        assert.equal(res.status, 502);
        assert.equal(res.headers.get("Cache-Control"), "no-store");
        assert.equal(treeCalled, false);
        assert.equal(cacheStore.size, 0);
      },
    );
  }

  // 6c. Redirect on anonymous file fetch (and defensive response.redirected check)
  await withMocks(
    {
      enableCache: true,
      fetchImpl: async (url, init = {}) => {
        assert.equal(init.redirect, "manual");
        assert.equal(init.headers?.Authorization, undefined);
        if (String(url).includes("redir302.pdf")) {
          return new Response(null, {
            status: 302,
            headers: { Location: "https://evil.example.com/payload.pdf" },
          });
        }
        const res = new Response("%PDF-1.7", { status: 200, headers: { "Content-Type": "application/pdf" } });
        Object.defineProperty(res, "redirected", { value: true });
        return res;
      },
    },
    async ({ cacheStore }) => {
      const res302 = await onRequestGet({
        request: new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=file&path=biochem/redir302.pdf"),
        env: { GITHUB_TOKEN: "ghp_must_not_be_used_for_files" },
      });
      assert.equal(res302.status, 502);
      assert.equal(res302.headers.get("Cache-Control"), "no-store");

      const resRedirected = await onRequestGet({
        request: new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=file&path=biochem/redirflag.pdf"),
        env: { GITHUB_TOKEN: "ghp_must_not_be_used_for_files" },
      });
      assert.equal(resRedirected.status, 502);
      assert.equal(resRedirected.headers.get("Cache-Control"), "no-store");
      assert.equal(cacheStore.size, 0);
    },
  );
}

// 7. File proxy always reads anonymously (never sends GITHUB_TOKEN), rejects non-public files, and isolates cache entries
{
  const fetchCalls = [];
  const waitUntilPromises = [];
  await withMocks(
    {
      enableCache: true,
      fetchImpl: async (url, init = {}) => {
        const urlStr = String(url);
        fetchCalls.push({ url: urlStr, auth: init.headers?.Authorization || "", redirect: init.redirect });
        assert.ok(urlStr.startsWith("https://raw.githubusercontent.com/Wintlin776/med-quiz-materials/main/"));
        assert.equal(init.headers?.Authorization, undefined);
        assert.equal(init.redirect, "manual");

        if (urlStr.includes("private-header.pdf")) {
          return new Response("%PDF-1.7 private", {
            status: 200,
            headers: { "Content-Type": "application/pdf", "Cache-Control": "private, max-age=60" },
          });
        }
        if (urlStr.includes("missing-private.pdf")) {
          return new Response("Not Found", { status: 404 });
        }
        if (urlStr.includes("histology/note.md")) {
          return new Response("# Histology Note", {
            status: 200,
            headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300" },
          });
        }
        return new Response("%PDF-1.7 biochem", {
          status: 200,
          headers: { "Content-Type": "application/pdf", "Cache-Control": "public, max-age=300" },
        });
      },
    },
    async ({ cacheStore }) => {
      // Non-public Cache-Control on file upstream -> 403, no-store, not cached
      const privRes = await onRequestGet({
        request: new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=file&path=biochem/private-header.pdf"),
        env: { GITHUB_TOKEN: "ghp_unused_token" },
        waitUntil: p => waitUntilPromises.push(p),
      });
      assert.equal(privRes.status, 403);
      assert.equal(privRes.headers.get("Cache-Control"), "no-store");
      assert.equal(cacheStore.size, 0);

      // 404 (e.g. private repo file on anonymous raw.githubusercontent.com) -> 404, no-store, not cached
      const missRes = await onRequestGet({
        request: new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=file&path=biochem/missing-private.pdf"),
        env: { GITHUB_TOKEN: "ghp_unused_token" },
        waitUntil: p => waitUntilPromises.push(p),
      });
      assert.equal(missRes.status, 404);
      assert.equal(missRes.headers.get("Cache-Control"), "no-store");
      assert.equal(cacheStore.size, 0);

      // Public file inline vs attachment vs different path must be cached under isolated keys
      const inlineRes = await onRequestGet({
        request: new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=file&path=biochem/test.pdf", {
          headers: { Origin: "https://biochem-quiz-alo.pages.dev" },
        }),
        env: { GITHUB_TOKEN: "ghp_unused_token" },
        waitUntil: p => waitUntilPromises.push(p),
      });
      await Promise.all(waitUntilPromises);
      assert.equal(inlineRes.status, 200);
      assert.ok(inlineRes.headers.get("Content-Disposition").startsWith("inline;"));
      assert.equal(inlineRes.headers.get("Access-Control-Allow-Origin"), "https://biochem-quiz-alo.pages.dev");
      const inlineCsp = inlineRes.headers.get("Content-Security-Policy");
      assert.equal(inlineCsp, FILE_PROXY_INLINE_CSP);
      assert.ok(inlineCsp.includes("default-src 'none'"));
      assert.ok(inlineCsp.includes("script-src 'none'"));
      assert.ok(inlineCsp.includes("frame-ancestors 'self'"));
      assert.ok(!inlineCsp.includes("sandbox"));
      assert.ok(!inlineCsp.includes("object-src 'none'"));
      assert.equal(cacheStore.size, 1);

      // Download variant uses separate cache entry (not collided with inline)
      const dlRes = await onRequestGet({
        request: new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=file&download=1&path=biochem/test.pdf"),
        env: { GITHUB_TOKEN: "ghp_unused_token" },
        waitUntil: p => waitUntilPromises.push(p),
      });
      await Promise.all(waitUntilPromises);
      assert.equal(dlRes.status, 200);
      assert.ok(dlRes.headers.get("Content-Disposition").startsWith("attachment;"));
      assert.equal(dlRes.headers.get("Access-Control-Allow-Origin"), null);
      assert.equal(dlRes.headers.get("Content-Security-Policy"), FILE_PROXY_ATTACHMENT_CSP);
      assert.equal(cacheStore.size, 2);

      // Different path uses separate cache entry
      const histRes = await onRequestGet({
        request: new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=file&path=histology/note.md"),
        env: { GITHUB_TOKEN: "ghp_unused_token" },
        waitUntil: p => waitUntilPromises.push(p),
      });
      await Promise.all(waitUntilPromises);
      assert.equal(histRes.status, 200);
      assert.equal(histRes.headers.get("Content-Security-Policy"), FILE_PROXY_INLINE_CSP);
      assert.equal(await histRes.text(), "# Histology Note");
      assert.equal(cacheStore.size, 3);

      // Repeat inline request hits cache without new fetch, preserves CSP, and does not leak previous Origin header
      const countBeforeHit = fetchCalls.length;
      const inlineHit = await onRequestGet({
        request: new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=file&path=biochem/test.pdf"),
        env: { GITHUB_TOKEN: "ghp_unused_token" },
      });
      assert.equal(inlineHit.status, 200);
      assert.equal(inlineHit.headers.get("Access-Control-Allow-Origin"), null);
      const inlineHitCsp = inlineHit.headers.get("Content-Security-Policy");
      assert.equal(inlineHitCsp, FILE_PROXY_INLINE_CSP);
      assert.ok(inlineHitCsp.includes("default-src 'none'"));
      assert.ok(inlineHitCsp.includes("script-src 'none'"));
      assert.ok(inlineHitCsp.includes("frame-ancestors 'self'"));
      assert.equal(await inlineHit.text(), "%PDF-1.7 biochem");
      assert.equal(fetchCalls.length, countBeforeHit);

      // Repeat attachment request hits cache without new fetch and preserves stricter attachment CSP
      const dlHit = await onRequestGet({
        request: new Request("https://biochem-quiz-alo.pages.dev/api/materials?action=file&download=1&path=biochem/test.pdf"),
        env: { GITHUB_TOKEN: "ghp_unused_token" },
      });
      assert.equal(dlHit.status, 200);
      assert.ok(dlHit.headers.get("Content-Disposition").startsWith("attachment;"));
      assert.equal(dlHit.headers.get("Content-Security-Policy"), FILE_PROXY_ATTACHMENT_CSP);
      assert.equal(fetchCalls.length, countBeforeHit);
    },
  );
}

// 8. GET /api/materials?action=file streams allowlisted files inline and enforces security guardrails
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
      assert.equal(okRes.headers.get("Content-Security-Policy"), FILE_PROXY_INLINE_CSP);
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
      assert.equal(dlRes.headers.get("Content-Security-Policy"), FILE_PROXY_ATTACHMENT_CSP);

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
