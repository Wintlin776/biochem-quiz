import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { gzipSync } from "node:zlib";
import {
  DEFAULT_OUT_FILE,
  DEFAULT_ROOT_DIR,
  buildSearchIndexData,
  stripHtml,
  writeSearchIndex,
} from "./build-search-index.mjs";
import { ALLOWLISTED_DATA_FILES, buildDist } from "./build-dist.mjs";

const tmpDir = mkdtempSync(path.join(os.tmpdir(), "biochem-search-test-"));

try {
  // 1. Test build-search-index.mjs output structure, counts, and gzipped size
  const tmpOut = path.join(tmpDir, "search-index.json");
  const buildRes = writeSearchIndex({ rootDir: DEFAULT_ROOT_DIR, outFile: tmpOut });
  assert.equal(buildRes.counts.questions, 6155, "Expected 6,155 questions across 5 courses");
  assert.equal(buildRes.counts.microscopy, 452, "Expected 452 histology micrographs (305 light + 147 electron)");
  assert.equal(buildRes.counts.total, 6607, "Expected 6,607 total indexed items");
  assert.ok(
    buildRes.gzipBytes < 450 * 1024,
    `Expected gzipped search index < 450 KiB, got ${(buildRes.gzipBytes / 1024).toFixed(1)} KiB`,
  );

  // Verify committed data/search-index.json exists and matches fresh build
  assert.equal(existsSync(DEFAULT_OUT_FILE), true, "Expected data/search-index.json to exist");
  const diskRaw = readFileSync(DEFAULT_OUT_FILE, "utf8");
  const diskData = JSON.parse(diskRaw);
  assert.equal(diskData.counts.total, 6607);
  assert.equal(diskData.items.length, 6607);
  const diskGzipBytes = gzipSync(Buffer.from(diskRaw, "utf8"), { level: 9 }).length;
  assert.ok(diskGzipBytes < 450 * 1024, `data/search-index.json gzipped size must be < 450 KiB`);

  // 2. Verify cross-course and microscopy hits for bilingual biomedical terms
  const items = diskData.items;
  const search = (q) => {
    const low = q.toLowerCase();
    return items.filter((it) =>
      `${it.t || ""} ${it.e || ""} ${it.x || ""} ${it.ch || ""}`.toLowerCase().includes(low),
    );
  };

  for (const term of ["macrophage", "mitochondria", "巨噬细胞", "线粒体"]) {
    const hits = search(term);
    assert.ok(hits.length >= 10, `Expected >= 10 hits for "${term}", got ${hits.length}`);
    const buckets = new Set(hits.map((h) => (h.k === "m" ? `microscopy:${h.mt}` : h.c)));
    assert.ok(buckets.size >= 2, `Expected multi-bank hits for "${term}", got ${[...buckets].join(", ")}`);
    assert.ok(hits.some((h) => h.k === "m"), `Expected micrograph hits for "${term}"`);
    assert.ok(hits.some((h) => h.k === "q"), `Expected question hits for "${term}"`);
  }

  // Verify both light (305) and electron (147) micrographs are indexed
  const lightCount = items.filter((it) => it.k === "m" && it.mt === "light").length;
  const electronCount = items.filter((it) => it.k === "m" && it.mt === "electron").length;
  assert.equal(lightCount, 305, "Expected 305 light micrographs");
  assert.equal(electronCount, 147, "Expected 147 electron micrographs");

  // 3. Verify build-dist.mjs allowlist and dist copy
  assert.ok(
    ALLOWLISTED_DATA_FILES.includes("data/search-index.json"),
    "ALLOWLISTED_DATA_FILES must include data/search-index.json",
  );
  const distOut = path.join(tmpDir, "dist");
  const distRes = buildDist({ rootDir: DEFAULT_ROOT_DIR, outDir: distOut, verify: true });
  assert.equal(distRes.verification.ok, true);
  assert.equal(existsSync(path.join(distOut, "data", "search-index.json")), true);

  // 4. Verify course-loader.js predicts initial chapter shard from ?q=<id>
  const loaderCode = readFileSync(path.join(DEFAULT_ROOT_DIR, "course-loader.js"), "utf8");
  async function testLoaderPrediction(searchStr, expectedShard) {
    const requestedUrls = [];
    const sandbox = {
      window: {},
      location: { protocol: "https:", search: searchStr },
      localStorage: { getItem: () => null },
      document: { head: { appendChild() {} }, createElement: () => ({}) },
      fetch: async (url) => {
        requestedUrls.push(url);
        if (url === "data/manifest.json") {
          return {
            ok: true,
            json: async () => ({
              meta: { title: "Test" },
              chapters: Array.from({ length: 23 }, (_, i) => ({ chapter: i + 1, title: `Ch ${i + 1}` })),
            }),
          };
        }
        return {
          ok: true,
          json: async () => [{ id: "dummy", chapter: 1 }],
        };
      },
      URLSearchParams,
      Promise,
      Set,
      Map,
      setTimeout,
    };
    vm.runInNewContext(loaderCode, sandbox);
    const loader = sandbox.window.CourseLoader.createLoader({
      storageKey: "test_mem",
      globalKey: "TEST_DATA",
    });
    await loader.loadInitial();
    assert.ok(
      requestedUrls.includes(expectedShard),
      `Expected ${expectedShard} to be fetched for "${searchStr}", got: ${requestedUrls.join(", ")}`,
    );
  }

  await testLoaderPrediction("?q=ch14-mcq-005", "data/shards/ch14.json");
  await testLoaderPrediction("?q=mock2-a1-003", "data/shards/ch22.json");

  // 5. Verify stripHtml decodes HTML entities in a single pass without double-unescaping
  assert.equal(stripHtml("<p>A&nbsp;&amp;&nbsp;B&lt;C&gt;&quot;D&quot;&#39;E&#39;</p>"), `A & B<C>"D"'E'`);
  assert.equal(stripHtml("&amp;quot; &amp;#39; &amp;lt; &amp;gt; &amp;amp;"), "&quot; &#39; &lt; &gt; &amp;");

  // 6. Verify index.html does not eagerly reference data/search-index.json in markup
  const indexHtml = readFileSync(path.join(DEFAULT_ROOT_DIR, "index.html"), "utf8");
  assert.ok(!indexHtml.includes("search-index.json"), "index.html must not preload/fetch search-index.json in HTML");
  assert.ok(indexHtml.includes('id="navPortalSearch"'), "index.html must contain #navPortalSearch");
  assert.ok(indexHtml.includes('id="btnPortalSearchTrigger"'), "index.html must contain #btnPortalSearchTrigger");
  assert.ok(indexHtml.includes('id="portalSearchView"'), "index.html must contain #portalSearchView");

  console.log(
    `OK: cross-subject search index (${buildRes.counts.total} items, ${(buildRes.gzipBytes / 1024).toFixed(1)} KiB gz), dist packaging, and deep-link loader checks passed`,
  );
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}
