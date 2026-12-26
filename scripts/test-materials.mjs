import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const courseConfigSrc = readFileSync(new URL("../course-config.js", import.meta.url), "utf8");
const materialsSrc = readFileSync(new URL("../materials.js", import.meta.url), "utf8");

function createHarness({ fetchImpl, sessionStorageImpl } = {}) {
  const storageMap = new Map();
  const fakeSessionStorage = sessionStorageImpl || {
    getItem: k => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: k => storageMap.delete(k),
    key: i => [...storageMap.keys()][i] ?? null,
    get length() { return storageMap.size; },
  };
  const win = {
    sessionStorage: fakeSessionStorage,
  };
  const context = {
    window: win,
    URL,
    Date,
    console,
    fetch: fetchImpl || (async () => { throw new Error("unexpected fetch"); }),
  };
  vm.createContext(context);
  vm.runInContext(courseConfigSrc, context, { filename: "course-config.js" });
  vm.runInContext(materialsSrc, context, { filename: "materials.js" });
  return { window: win, api: win.QuizMaterials, storageMap };
}

// 1. Verify course-config.js configures QuizMaterialsConfig and all 5 courses
{
  const { window: win, api } = createHarness();
  assert.deepEqual(
    { owner: win.QuizMaterialsConfig.owner, repo: win.QuizMaterialsConfig.repo, branch: win.QuizMaterialsConfig.branch },
    { owner: "Wintlin776", repo: "med-quiz-materials", branch: "main" },
  );

  const expectedCourses = ["biochem", "histology", "immunology", "mayuan", "anatomy"];
  assert.deepEqual(Object.keys(win.QuizCourses), expectedCourses);
  for (const id of expectedCourses) {
    const src = api.resolveSource(id);
    assert.ok(src, `resolveSource failed for ${id}`);
    assert.equal(src.owner, "Wintlin776");
    assert.equal(src.repo, "med-quiz-materials");
    assert.equal(src.branch, "main");
    assert.equal(src.basePath, id);
    assert.equal(src.fullPath, id);
    assert.equal(src.apiUrl, `https://api.github.com/repos/Wintlin776/med-quiz-materials/contents/${id}?ref=main`);
    assert.equal(src.treeUrl, `https://github.com/Wintlin776/med-quiz-materials/tree/main/${id}`);
    assert.ok(src.description.length > 0, `Missing materials description for ${id}`);
  }
}

// 2. Verify custom materials.url parsing, subfolder resolution, and path traversal rejection
{
  const { window: win, api } = createHarness();
  const { parseGitHubTreeUrl, normalizeRelPath } = api._internals;

  assert.equal(normalizeRelPath("/slides/第1章/"), "slides/第1章");
  assert.equal(normalizeRelPath(""), "");
  assert.equal(normalizeRelPath("../secret"), null);
  assert.equal(normalizeRelPath("a/../b"), null);
  assert.equal(normalizeRelPath("a/./b"), null);
  assert.equal(normalizeRelPath("a\\b"), null);

  assert.deepEqual(
    { ...parseGitHubTreeUrl("https://github.com/OtherUser/notes-repo/tree/dev/%E7%94%9F%E5%8C%96/%E8%AF%BE%E4%BB%B6") },
    { owner: "OtherUser", repo: "notes-repo", branch: "dev", path: "生化/课件" },
  );
  assert.deepEqual(
    { ...parseGitHubTreeUrl("https://github.com/OtherUser/notes-repo") },
    { owner: "OtherUser", repo: "notes-repo", branch: "main", path: "" },
  );
  assert.equal(parseGitHubTreeUrl("https://evil.example.com/OtherUser/notes-repo/tree/main/a"), null);
  assert.equal(parseGitHubTreeUrl("https://github.com/OtherUser/notes-repo/tree/main/../../etc"), null);

  win.QuizCourses.biochem.materials = {
    url: "https://github.com/CustomOrg/custom-materials/tree/release/%E7%94%9F%E5%8C%96%E8%AF%BE%E4%BB%B6",
    description: "Custom",
  };
  const customSrc = api.resolveSource("biochem", "第1章 蛋白质");
  assert.equal(customSrc.owner, "CustomOrg");
  assert.equal(customSrc.repo, "custom-materials");
  assert.equal(customSrc.branch, "release");
  assert.equal(customSrc.basePath, "生化课件");
  assert.equal(customSrc.fullPath, "生化课件/第1章 蛋白质");
  assert.ok(customSrc.apiUrl.includes("/contents/%E7%94%9F%E5%8C%96%E8%AF%BE%E4%BB%B6/%E7%AC%AC1%E7%AB%A0%20%E8%9B%8B%E7%99%BD%E8%B4%A8?ref=release"));
  assert.equal(api.resolveSource("biochem", "../histology"), null);
}

// 3. Verify encoding and unsafe URL rejection / canonical fallback
{
  const { api } = createHarness();
  const { encodeGitHubPath, buildEntryUrls, escapeHtml } = api._internals;
  const src = api.resolveSource("biochem");

  assert.equal(encodeGitHubPath("课件/100% 重点#1.pdf"), "%E8%AF%BE%E4%BB%B6/100%25%20%E9%87%8D%E7%82%B9%231.pdf");

  const valid = buildEntryUrls(src, {
    type: "file",
    path: "biochem/100% 重点#1.pdf",
    download_url: "https://raw.githubusercontent.com/Wintlin776/med-quiz-materials/main/biochem/100%25%20%E9%87%8D%E7%82%B9%231.pdf",
    html_url: "https://github.com/Wintlin776/med-quiz-materials/blob/main/biochem/100%25%20%E9%87%8D%E7%82%B9%231.pdf",
  });
  assert.equal(valid.rawUrl, "https://raw.githubusercontent.com/Wintlin776/med-quiz-materials/main/biochem/100%25%20%E9%87%8D%E7%82%B9%231.pdf");
  assert.equal(valid.blobUrl, "https://github.com/Wintlin776/med-quiz-materials/blob/main/biochem/100%25%20%E9%87%8D%E7%82%B9%231.pdf");

  const unsafe = buildEntryUrls(src, {
    type: "file",
    path: "biochem/第1章 notes#2.pdf",
    download_url: "javascript:alert(1)",
    html_url: "https://evil.example.com/phish",
  });
  assert.equal(unsafe.rawUrl, "https://raw.githubusercontent.com/Wintlin776/med-quiz-materials/main/biochem/%E7%AC%AC1%E7%AB%A0%20notes%232.pdf");
  assert.equal(unsafe.blobUrl, "https://github.com/Wintlin776/med-quiz-materials/blob/main/biochem/%E7%AC%AC1%E7%AB%A0%20notes%232.pdf");

  const rawWithWrongHost = buildEntryUrls(src, {
    type: "file",
    path: "biochem/a.pdf",
    download_url: "https://raw.githubusercontent.com.evil.com/a.pdf",
    html_url: "https://github.com.evil.com/a.pdf",
  });
  assert.ok(rawWithWrongHost.rawUrl.startsWith("https://raw.githubusercontent.com/Wintlin776/med-quiz-materials/"));
  assert.ok(rawWithWrongHost.blobUrl.startsWith("https://github.com/Wintlin776/med-quiz-materials/blob/"));

  assert.equal(escapeHtml(`<img src=x onerror="alert('1')">&`), "&lt;img src=x onerror=&quot;alert(&#39;1&#39;)&quot;&gt;&amp;");
}

// 4. Verify dotfile filtering, directory-first sorting, numeric Chinese sorting, badges & bytes
{
  const { api } = createHarness();
  const { filterAndSortEntries, formatBytes, getFileBadge } = api._internals;

  const sorted = filterAndSortEntries([
    null,
    { name: ".gitkeep", type: "file", size: 0 },
    { name: ".DS_Store", type: "file", size: 6148 },
    { name: "第10章 核酸.pdf", type: "file", size: 2048 },
    { name: "第2章 蛋白质.pdf", type: "file", size: 1024 },
    { name: "课件", type: "dir", size: 0 },
    { name: "真题汇总", type: "dir", size: 0 },
    { name: "ignored-symlink", type: "symlink", size: 10 },
  ]);
  assert.deepEqual(
    [...sorted.map(x => `${x.type}:${x.name}`)],
    ["dir:课件", "dir:真题汇总", "file:第2章 蛋白质.pdf", "file:第10章 核酸.pdf"],
  );

  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(2048), "2.0 KB");
  assert.equal(formatBytes(150 * 1024), "150 KB");
  assert.equal(formatBytes(2.5 * 1024 * 1024), "2.5 MB");
  assert.equal(getFileBadge("lecture.pdf").label, "PDF");
  assert.equal(getFileBadge("deck.pptx").label, "PPT");
  assert.equal(getFileBadge("notes.docx").label, "DOC");
  assert.equal(getFileBadge("cards.apkg").label, "ANKI");
  assert.equal(getFileBadge("bundle.zip").label, "ZIP");
  assert.equal(getFileBadge("diagram.png").label, "IMG");
  assert.equal(getFileBadge("README").label, "FILE");
}

// 5. Verify fetchDirectory caching, force refresh, 404 empty, 403/429 rate_limited, and network error
{
  let calls = 0;
  let nextResponse = () => ({
    ok: true,
    status: 200,
    headers: { get: k => (k === "X-RateLimit-Remaining" ? "59" : null) },
    json: async () => [
      { name: ".gitkeep", type: "file", path: "biochem/.gitkeep", size: 0 },
      { name: "ch1.pdf", type: "file", path: "biochem/ch1.pdf", size: 4096 },
    ],
  });
  const { api } = createHarness({
    fetchImpl: async () => {
      calls += 1;
      return nextResponse();
    },
  });
  const src = api.resolveSource("biochem");

  const r1 = await api.fetchDirectory(src);
  assert.equal(r1.status, "ok");
  assert.equal(r1.items.length, 1);
  assert.equal(r1.items[0].name, "ch1.pdf");
  assert.equal(calls, 1);

  // Cached hit
  const r2 = await api.fetchDirectory(src);
  assert.equal(r2.status, "ok");
  assert.equal(r2.cached, true);
  assert.equal(calls, 1);

  // Force refresh hits network again
  const r3 = await api.fetchDirectory(src, { force: true });
  assert.equal(r3.status, "ok");
  assert.equal(r3.cached, false);
  assert.equal(calls, 2);

  // 404 -> empty
  api.clearCache();
  nextResponse = () => ({ ok: false, status: 404, headers: { get: () => null } });
  const r404 = await api.fetchDirectory(src);
  assert.equal(r404.status, "empty");
  assert.equal(r404.reason, "not_found");

  // 403 rate limited
  nextResponse = () => ({
    ok: false,
    status: 403,
    headers: { get: k => (k === "X-RateLimit-Remaining" ? "0" : null) },
  });
  const r403 = await api.fetchDirectory(src);
  assert.equal(r403.status, "rate_limited");
  assert.ok(r403.message.includes("限额"));

  // 429 rate limited
  nextResponse = () => ({ ok: false, status: 429, headers: { get: () => null } });
  const r429 = await api.fetchDirectory(src);
  assert.equal(r429.status, "rate_limited");

  // Network error
  nextResponse = () => { throw new TypeError("Failed to fetch"); };
  const rNet = await api.fetchDirectory(src);
  assert.equal(rNet.status, "error");
  assert.ok(rNet.message.includes("无法连接"));
}

// 6. Verify preview kind detection, proxy URL building, and XSS-safe Markdown rendering
{
  const { api } = createHarness();
  const { getPreviewKind, buildProxyFileUrl, renderMarkdownSafe } = api._internals;

  assert.equal(getPreviewKind("lecture.PDF"), "pdf");
  assert.equal(getPreviewKind("diagram.png"), "image");
  assert.equal(getPreviewKind("photo.jpeg"), "image");
  assert.equal(getPreviewKind("notes.md"), "markdown");
  assert.equal(getPreviewKind("summary.txt"), "text");
  assert.equal(getPreviewKind("slides.pptx"), null);
  assert.equal(getPreviewKind("deck.apkg"), null);
  assert.equal(getPreviewKind("evil.html"), null);

  assert.equal(
    buildProxyFileUrl("biochem/第一篇/第1章.pdf"),
    "/api/materials?action=file&path=biochem%2F%E7%AC%AC%E4%B8%80%E7%AF%87%2F%E7%AC%AC1%E7%AB%A0.pdf",
  );
  assert.equal(
    buildProxyFileUrl("biochem/ch1.pdf", { download: true }),
    "/api/materials?action=file&path=biochem%2Fch1.pdf&download=1",
  );
  assert.equal(buildProxyFileUrl("../etc/passwd"), "");

  const safeHtml = renderMarkdownSafe(
    '# Title <script>alert(1)</script>\n\n- **Bold** & `code`\n- <img src=x onerror=alert(2)>\n\n> Tip',
  );
  assert.ok(!safeHtml.includes("<script>"));
  assert.ok(!safeHtml.includes("<img"));
  assert.ok(safeHtml.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(safeHtml.includes("&lt;img src=x onerror=alert(2)&gt;"));
  assert.ok(safeHtml.includes("<strong>Bold</strong>"));
  assert.ok(safeHtml.includes("<code>code</code>"));
  assert.ok(safeHtml.includes("<blockquote>Tip</blockquote>"));
}

// 7. Verify tree index fetching, caching, unavailable fallback, and recursive/cross-subject search
{
  let calls = 0;
  let treePayload = {
    ok: true,
    owner: "Wintlin776",
    repo: "med-quiz-materials",
    branch: "main",
    courses: {
      biochem: {
        basePath: "biochem",
        entries: [
          { type: "dir", name: "第一篇", path: "biochem/第一篇", relPath: "第一篇", dir: "", size: 0 },
          { type: "file", name: "第1章-蛋白质结构与功能精讲.pdf", path: "biochem/第一篇/第1章-蛋白质结构与功能精讲.pdf", relPath: "第一篇/第1章-蛋白质结构与功能精讲.pdf", dir: "第一篇", size: 2400000 },
          { type: "file", name: "第10章-糖代谢.pdf", path: "biochem/第二篇/第10章-糖代谢.pdf", relPath: "第二篇/第10章-糖代谢.pdf", dir: "第二篇", size: 1800000 },
        ],
      },
      histology: {
        basePath: "histology",
        entries: [
          { type: "file", name: "重点复习提纲.md", path: "histology/笔记/重点复习提纲.md", relPath: "笔记/重点复习提纲.md", dir: "笔记", size: 12000 },
        ],
      },
      anatomy: {
        basePath: "anatomy",
        entries: [
          { type: "file", name: "Anki_上肢神经.apkg", path: "anatomy/Anki/Anki_上肢神经.apkg", relPath: "Anki/Anki_上肢神经.apkg", dir: "Anki", size: 5000000 },
        ],
      },
    },
  };
  let nextStatus = 200;

  const { api } = createHarness({
    fetchImpl: async (url) => {
      calls += 1;
      assert.ok(String(url).includes("/api/materials?action=tree"));
      return {
        ok: nextStatus === 200,
        status: nextStatus,
        json: async () => treePayload,
      };
    },
  });

  const t1 = await api.fetchTreeIndex();
  assert.equal(t1.status, "ok");
  assert.equal(t1.cached, false);
  assert.equal(calls, 1);

  // Cached hit
  const t2 = await api.fetchTreeIndex();
  assert.equal(t2.status, "ok");
  assert.equal(t2.cached, true);
  assert.equal(calls, 1);

  const { searchTreeEntries } = api._internals;
  // Recursive search within biochem finds nested files
  const courseHits = searchTreeEntries(t1.data, { scope: "course", courseId: "biochem", query: "蛋白质" });
  assert.equal(courseHits.length, 1);
  assert.equal(courseHits[0].relPath, "第一篇/第1章-蛋白质结构与功能精讲.pdf");

  // Cross-subject search across all courses
  const allHits = searchTreeEntries(t1.data, { scope: "all", courseId: "biochem", query: "anki" });
  assert.equal(allHits.length, 1);
  assert.equal(allHits[0].courseId, "anatomy");
  assert.equal(allHits[0].courseShortName, "解剖");

  // Fallback status when Pages Function returns 404
  api.clearCache();
  nextStatus = 404;
  const t404 = await api.fetchTreeIndex();
  assert.equal(t404.status, "unavailable");
}

// 8. Verify chapter matching (Arabic/Chinese numbers, non-collision ch1 vs ch10, Mayuan, chapterMap overrides)
{
  const { window: win, api } = createHarness();
  const { matchChapterFiles } = api._internals;

  const biochemEntries = [
    { type: "file", name: "第1章-蛋白质结构与功能.pdf", relPath: "第一篇/第1章-蛋白质结构与功能.pdf" },
    { type: "file", name: "氨基酸速记表.md", relPath: "第一篇/氨基酸速记表.md" },
    { type: "file", name: "第10章-脂质代谢.pdf", relPath: "第二篇/第10章-脂质代谢.pdf" },
    { type: "file", name: "ch01_slides.pdf", relPath: "slides/ch01_slides.pdf" },
    { type: "file", name: "ch11_dna.pdf", relPath: "slides/ch11_dna.pdf" },
  ];

  // Chapter 1 must match 第1章 and ch01, but NOT 第10章 or ch11
  const ch1Matches = matchChapterFiles(
    biochemEntries,
    { chapter: 1, title: "第一章 蛋白质的结构与功能" },
    win.QuizCourses.biochem,
  );
  assert.deepEqual(
    ch1Matches.map(f => f.name),
    ["第1章-蛋白质结构与功能.pdf", "ch01_slides.pdf"],
  );

  // Custom chapterMap override in course-config.js
  win.QuizCourses.biochem.materials.chapterMap = { 1: ["氨基酸速记表"] };
  const ch1WithMap = matchChapterFiles(
    biochemEntries,
    { chapter: 1, title: "第一章 蛋白质的结构与功能" },
    win.QuizCourses.biochem,
  );
  assert.deepEqual(
    ch1WithMap.map(f => f.name),
    ["第1章-蛋白质结构与功能.pdf", "氨基酸速记表.md", "ch01_slides.pdf"],
  );

  // Mayuan chapter 1 (导论) and chapter 2 (Textbook 第1章)
  const mayuanEntries = [
    { type: "file", name: "导论复习提纲.md", relPath: "讲义/导论复习提纲.md" },
    { type: "file", name: "第一章 世界的物质性.pdf", relPath: "讲义/第一章 世界的物质性.pdf" },
    { type: "file", name: "2025考研真题解析.pdf", relPath: "真题/2025考研真题解析.pdf" },
  ];
  assert.deepEqual(
    matchChapterFiles(mayuanEntries, { chapter: 1, title: "导论" }, win.QuizCourses.mayuan).map(f => f.name),
    ["导论复习提纲.md"],
  );
  assert.deepEqual(
    matchChapterFiles(mayuanEntries, { chapter: 2, title: "第一章 世界的物质性及发展规律" }, win.QuizCourses.mayuan).map(f => f.name),
    ["第一章 世界的物质性.pdf"],
  );
  assert.deepEqual(
    matchChapterFiles(mayuanEntries, { chapter: 9, title: "2025 考研真题" }, win.QuizCourses.mayuan).map(f => f.name),
    ["2025考研真题解析.pdf"],
  );
}

console.log("OK: course materials config, URL/path safety, sorting, escaping, caching, tree index, search, chapter matching, and API fallback states");
