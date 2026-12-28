import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const utilsSrc = readFileSync(new URL("../utils.js", import.meta.url), "utf8");
const courseConfigSrc = readFileSync(new URL("../course-config.js", import.meta.url), "utf8");
const materialsSrc = readFileSync(new URL("../materials.js", import.meta.url), "utf8");

function createHarness({ fetchImpl, sessionStorageImpl, documentImpl, urlImpl, windowExtra } = {}) {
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
    setTimeout: fn => { fn(); return 1; },
    open: () => null,
    ...(windowExtra || {}),
  };
  const context = {
    window: win,
    document: documentImpl,
    URL: urlImpl || URL,
    AbortController,
    ReadableStream,
    Blob,
    Uint8Array,
    Date,
    console,
    fetch: fetchImpl || (async () => { throw new Error("unexpected fetch"); }),
  };
  vm.createContext(context);
  vm.runInContext(utilsSrc, context, { filename: "utils.js" });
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
  const { window: win, api } = createHarness();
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

  assert.equal(escapeHtml, win.QuizUtils.escapeHtml, "materials._internals.escapeHtml must reference window.QuizUtils.escapeHtml");
  assert.equal(escapeHtml(`<img src=x onerror="alert('1')">&`), "&lt;img src=x onerror=&quot;alert(&#39;1&#39;)&quot;&gt;&amp;");
  assert.equal(win.QuizUtils.escapeHtml("&<>\"'"), "&amp;&lt;&gt;&quot;&#39;");
  assert.equal(win.QuizUtils.escapeHtml(null), "");
  assert.equal(win.QuizUtils.escapeHtml(undefined), "");
  assert.equal(win.QuizUtils.escapeHtml(""), "");
  assert.equal(win.QuizUtils.escapeHtml(0), "0");
  assert.equal(win.QuizUtils.escapeHtml(false), "false");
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

// 9. Verify format capabilities (inline-viewable vs download-only) and streaming threshold
{
  const { api } = createHarness();
  const { getFileCapabilities, getFileExtension, BLOB_STREAM_MAX_BYTES } = api._internals;

  assert.equal(BLOB_STREAM_MAX_BYTES, 25 * 1024 * 1024);
  assert.equal(getFileExtension("lecture.PDF"), "pdf");
  assert.equal(getFileExtension("README"), "");
  assert.equal(getFileExtension(".gitignore"), "");

  for (const name of [
    "ch1.pdf",
    "fig.PNG",
    "slide.jpg",
    "slide.jpeg",
    "anim.gif",
    "photo.webp",
    "diagram.svg",
    "notes.md",
    "readme.txt",
    "table.csv",
  ]) {
    assert.equal(
      getFileCapabilities(name).canInlinePreview,
      true,
      `Expected ${name} to support inline preview`,
    );
  }

  for (const name of [
    "slides.ppt",
    "slides.pptx",
    "outline.doc",
    "outline.docx",
    "sheet.xls",
    "sheet.xlsx",
    "archive.zip",
    "cards.apkg",
    "bundle.7z",
    "noext",
  ]) {
    assert.equal(
      getFileCapabilities(name).canInlinePreview,
      false,
      `Expected ${name} to be download-only`,
    );
  }
}

// 10. Verify Histology entry and microscopy status copy omit GitHub infrastructure strings
{
  const subjectHtml = readFileSync(new URL("../histology/subject.html", import.meta.url), "utf8");
  const microscopyJs = readFileSync(new URL("../histology/microscopy/microscopy.js", import.meta.url), "utf8");

  assert.ok(subjectHtml.includes("<p>课件、图谱与复习资料</p>"));
  assert.equal(subjectHtml.includes("GitHub"), false);
  assert.equal(subjectHtml.includes("直链"), false);

  assert.ok(microscopyJs.includes("正在加载标本图片…"));
  assert.ok(microscopyJs.includes("无法加载标本图片。"));
  assert.equal(microscopyJs.includes("从 GitHub"), false);
}

// 11. Verify downloadFileViaBlob uses aria-disabled + aria-busy (never native disabled), blocks duplicates, avoids window.open on error, and cleans up on success/error
{
  function createMockButton(initialText = "下载") {
    const attrs = new Map();
    const span = { textContent: initialText };
    let disabledMutated = false;
    return {
      dataset: {},
      get disabled() { return false; },
      set disabled(_v) { disabledMutated = true; },
      get _disabledMutated() { return disabledMutated; },
      setAttribute(name, val) { attrs.set(name, String(val)); },
      getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
      removeAttribute(name) { attrs.delete(name); },
      querySelector(sel) { return sel === "span" ? span : null; },
      _span: span,
    };
  }

  function makeStreamResponse(bytes = new Uint8Array([1, 2, 3, 4])) {
    let sent = false;
    return {
      ok: true,
      status: 200,
      headers: {
        get: name => (name.toLowerCase() === "content-length" ? String(bytes.byteLength) : "application/pdf"),
      },
      body: {
        getReader() {
          return {
            async read() {
              if (!sent) {
                sent = true;
                return { done: false, value: bytes };
              }
              return { done: true, value: undefined };
            },
            async cancel() {},
          };
        },
      },
    };
  }

  let resolveFetch = null;
  let fetchCalls = 0;
  let clickedAnchors = [];
  let openedUrls = [];
  let revokedUrls = [];
  let announcements = [];
  let throwCreateObjectUrl = false;

  const mockDocument = {
    activeElement: null,
    body: {
      appendChild(el) { this._last = el; },
    },
    createElement(tag) {
      return {
        tagName: tag.toUpperCase(),
        style: {},
        click() { clickedAnchors.push({ href: this.href, download: this.download }); },
        remove() {},
      };
    },
  };

  class MockURL extends URL {
    static createObjectURL() {
      if (throwCreateObjectUrl) throw new Error("createObjectURL failed");
      return "blob:mock-1";
    }
    static revokeObjectURL(u) {
      revokedUrls.push(u);
    }
  }

  const { api } = createHarness({
    documentImpl: mockDocument,
    urlImpl: MockURL,
    windowExtra: {
      open: (url, target, features) => openedUrls.push({ url, target, features }),
      LiveAnnouncer: { announce: (msg, politeness) => announcements.push({ msg, politeness }) },
    },
    fetchImpl: () => {
      fetchCalls += 1;
      return new Promise((resolve, reject) => {
        resolveFetch = { resolve, reject };
      });
    },
  });

  const { downloadFileViaBlob } = api._internals;
  const btn = createMockButton("下载");

  // Start first download (stays pending)
  const p1 = downloadFileViaBlob("https://raw.githubusercontent.com/Wintlin776/med-quiz-materials/main/biochem/ch1.pdf", "ch1.pdf", btn);
  assert.equal(fetchCalls, 1);
  assert.equal(btn._disabledMutated, false, "downloadFileViaBlob must never mutate native btn.disabled");
  assert.equal(btn.disabled, false);
  assert.equal(btn.getAttribute("aria-disabled"), "true");
  assert.equal(btn.getAttribute("aria-busy"), "true");
  assert.equal(btn.dataset.downloading, "1");
  assert.equal(btn._span.textContent, "下载中…");

  // Duplicate click while in-flight must be blocked
  await downloadFileViaBlob("https://raw.githubusercontent.com/Wintlin776/med-quiz-materials/main/biochem/ch1.pdf", "ch1.pdf", btn);
  assert.equal(fetchCalls, 1, "Duplicate click while downloading must not trigger a second fetch");

  // Resolve first download
  resolveFetch.resolve(makeStreamResponse());
  await p1;

  assert.equal(btn._disabledMutated, false, "finally must not mutate native btn.disabled");
  assert.equal(btn.getAttribute("aria-disabled"), null);
  assert.equal(btn.getAttribute("aria-busy"), null);
  assert.equal(btn.dataset.downloading, undefined);
  assert.equal(btn._span.textContent, "下载");
  assert.equal(clickedAnchors.length, 1);
  assert.equal(clickedAnchors[0].download, "ch1.pdf");
  assert.deepEqual(revokedUrls, ["blob:mock-1"]);
  assert.equal(announcements[0].msg, "开始下载 ch1.pdf");

  // Pre-existing aria-disabled="true" guard blocks click even without dataset.downloading
  btn.setAttribute("aria-disabled", "true");
  await downloadFileViaBlob("https://raw.githubusercontent.com/Wintlin776/med-quiz-materials/main/biochem/ch1.pdf", "ch1.pdf", btn);
  assert.equal(fetchCalls, 1, "aria-disabled=\"true\" alone must block download");
  btn.removeAttribute("aria-disabled");

  // Failure path (fetch rejects): never opens a tab automatically, announces failure assertively, and cleans up attributes
  const pFail = downloadFileViaBlob("https://raw.githubusercontent.com/Wintlin776/med-quiz-materials/main/biochem/fail.pdf", "fail.pdf", btn);
  assert.equal(fetchCalls, 2);
  assert.equal(btn.getAttribute("aria-disabled"), "true");
  assert.equal(btn.getAttribute("aria-busy"), "true");
  resolveFetch.reject(new TypeError("network down"));
  await pFail;

  assert.equal(btn._disabledMutated, false);
  assert.equal(btn.getAttribute("aria-disabled"), null);
  assert.equal(btn.getAttribute("aria-busy"), null);
  assert.equal(btn.dataset.downloading, undefined);
  assert.equal(btn._span.textContent, "下载");
  assert.equal(openedUrls.length, 0, "download failure must not call window.open automatically");
  assert.equal(announcements[1].politeness, "assertive");
  assert.ok(announcements[1].msg.includes("fail.pdf") && announcements[1].msg.includes("下载失败"));

  // Failure path (URL.createObjectURL throws): cleans up attributes without calling window.open
  throwCreateObjectUrl = true;
  const pBlobFail = downloadFileViaBlob("https://raw.githubusercontent.com/Wintlin776/med-quiz-materials/main/biochem/blobfail.pdf", "blobfail.pdf", btn);
  resolveFetch.resolve(makeStreamResponse());
  await pBlobFail;

  assert.equal(btn._disabledMutated, false);
  assert.equal(btn.getAttribute("aria-disabled"), null);
  assert.equal(btn.getAttribute("aria-busy"), null);
  assert.equal(btn.dataset.downloading, undefined);
  assert.equal(btn._span.textContent, "下载");
  assert.equal(openedUrls.length, 0, "blob failure must not call window.open automatically");
}

// 12. Verify createBrowser renders escaped file-specific aria-label on .materials-dl-btn and .materials-preview-btn (and omits preview on download-only files)
{
  class MiniEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.className = "";
      this.children = [];
      this.dataset = {};
      this._attrs = new Map();
      this._classes = new Set();
      this._html = "";
      this.value = "";
      this.textContent = "";
    }
    get innerHTML() { return this._html; }
    set innerHTML(v) { this._html = String(v); }
    get classList() {
      return {
        add: (...names) => names.forEach(n => this._classes.add(n)),
        remove: (...names) => names.forEach(n => this._classes.delete(n)),
        toggle: (n, force) => (force === undefined ? (this._classes.has(n) ? this._classes.delete(n) : this._classes.add(n)) : (force ? this._classes.add(n) : this._classes.delete(n))),
        contains: n => this._classes.has(n),
      };
    }
    setAttribute(k, v) { this._attrs.set(k, String(v)); }
    getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; }
    removeAttribute(k) { this._attrs.delete(k); }
    appendChild(child) { this.children.push(child); return child; }
    addEventListener() {}
    focus() {}
    querySelector(sel) {
      if (this._queryCache && this._queryCache.has(sel)) return this._queryCache.get(sel);
      const stub = new MiniEl("div");
      if (!this._queryCache) this._queryCache = new Map();
      this._queryCache.set(sel, stub);
      return stub;
    }
    querySelectorAll() { return []; }
  }

  const createdLis = [];
  const mockDoc = {
    createElement(tag) {
      const el = new MiniEl(tag);
      if (tag === "li") createdLis.push(el);
      return el;
    },
  };

  const specialName = `第1章 "重点" & <测试>'notes'.pdf`;
  const binaryName = `课件 "精选" & <复习>.pptx`;
  const { api } = createHarness({
    documentImpl: mockDoc,
    fetchImpl: async (url) => {
      if (String(url).includes("/api/materials?action=tree")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            owner: "Wintlin776",
            repo: "med-quiz-materials",
            branch: "main",
            courses: {
              biochem: {
                basePath: "biochem",
                entries: [
                  {
                    name: specialName,
                    type: "file",
                    path: `biochem/${specialName}`,
                    relPath: specialName,
                    dir: "",
                    size: 2048,
                  },
                  {
                    name: binaryName,
                    type: "file",
                    path: `biochem/${binaryName}`,
                    relPath: binaryName,
                    dir: "",
                    size: 4096,
                  },
                ],
              },
            },
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => "59" },
        json: async () => [
          {
            name: specialName,
            type: "file",
            path: `biochem/${specialName}`,
            size: 2048,
          },
          {
            name: binaryName,
            type: "file",
            path: `biochem/${binaryName}`,
            size: 4096,
          },
        ],
      };
    },
  });

  const container = new MiniEl("div");
  const browser = api.createBrowser(container, { mode: "single", courseId: "biochem" });
  await browser.load("biochem", "");

  assert.equal(createdLis.length, 2, "Expected two file row <li>s to be rendered");
  const pdfRowHtml = createdLis.find(li => li.innerHTML.includes(".pdf")).innerHTML;
  const escapedPdf = api._internals.escapeHtml(specialName);
  assert.ok(
    pdfRowHtml.includes(`<button type="button" class="materials-dl-btn" aria-label="下载 ${escapedPdf}">`),
    `Expected escaped aria-label on .materials-dl-btn, got: ${pdfRowHtml}`,
  );
  assert.ok(
    pdfRowHtml.includes(`class="materials-preview-btn"`) && pdfRowHtml.includes(`aria-label="预览 ${escapedPdf}"`),
    `Expected escaped aria-label on .materials-preview-btn, got: ${pdfRowHtml}`,
  );

  const pptxRowHtml = createdLis.find(li => li.innerHTML.includes(".pptx")).innerHTML;
  const escapedPptx = api._internals.escapeHtml(binaryName);
  assert.ok(
    pptxRowHtml.includes(`<button type="button" class="materials-dl-btn" aria-label="下载 ${escapedPptx}">`),
    `Expected escaped aria-label on download-only .materials-dl-btn, got: ${pptxRowHtml}`,
  );
  assert.equal(
    pptxRowHtml.includes(`class="materials-preview-btn"`) || pptxRowHtml.includes(`class="materials-gh-btn"`),
    false,
    "Download-only .pptx row must not render preview action button",
  );
}

// 13. Verify preview header removes '在线预览 · ' prefix, preserves aria-label/title, and .materials-tabs manages scroll-fade & keyboard focus scroll-into-view
{
  class InteractiveMiniEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.className = "";
      this.children = [];
      this.dataset = {};
      this._attrs = new Map();
      this._classes = new Set();
      this._listeners = new Map();
      this._html = "";
      this.value = "";
      this.textContent = "";
      this.title = "";
      this.href = "";
      this.scrollWidth = 0;
      this.clientWidth = 0;
      this.scrollLeft = 0;
      this.offsetLeft = 0;
      this.offsetWidth = 0;
      this.scrollToCalls = [];
    }
    get innerHTML() { return this._html; }
    set innerHTML(v) { this._html = String(v); }
    get classList() {
      return {
        add: (...names) => names.forEach(n => this._classes.add(n)),
        remove: (...names) => names.forEach(n => this._classes.delete(n)),
        toggle: (n, force) => (force === undefined ? (this._classes.has(n) ? this._classes.delete(n) : this._classes.add(n)) : (force ? this._classes.add(n) : this._classes.delete(n))),
        contains: n => this._classes.has(n),
      };
    }
    setAttribute(k, v) { this._attrs.set(k, String(v)); }
    getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; }
    removeAttribute(k) { this._attrs.delete(k); }
    appendChild(child) { this.children.push(child); return child; }
    addEventListener(type, fn, opts) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push({ fn, opts });
    }
    dispatch(type, event = {}) {
      const list = this._listeners.get(type) || [];
      for (const entry of list) entry.fn(event);
    }
    scrollTo(opts) {
      this.scrollToCalls.push(opts);
      if (opts && typeof opts.left === "number") this.scrollLeft = opts.left;
    }
    closest(sel) {
      if (sel === ".materials-tab" && this.className.includes("materials-tab")) return this;
      return null;
    }
    focus() {}
    querySelector(sel) {
      if (this._queryCache && this._queryCache.has(sel)) return this._queryCache.get(sel);
      const stub = new InteractiveMiniEl("div");
      if (!this._queryCache) this._queryCache = new Map();
      this._queryCache.set(sel, stub);
      return stub;
    }
    querySelectorAll(sel) {
      if (sel === ".materials-tab") return this.children.filter(c => c.className.includes("materials-tab"));
      return [];
    }
  }

  let tabsElRef = null;
  let previewPaneRef = null;
  let roCallback = null;
  let reducedMotion = false;

  class MockResizeObserver {
    constructor(cb) { roCallback = cb; }
    observe() {}
    disconnect() {}
  }

  const createdLis = [];
  const mockDoc = {
    createElement(tag) {
      const el = new InteractiveMiniEl(tag);
      if (tag === "li") createdLis.push(el);
      return el;
    },
  };

  const { api } = createHarness({
    documentImpl: mockDoc,
    windowExtra: {
      ResizeObserver: MockResizeObserver,
      matchMedia: q => ({ matches: q.includes("prefers-reduced-motion") ? reducedMotion : false }),
    },
    fetchImpl: async (url) => {
      if (String(url).includes("/api/materials?action=tree")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            owner: "Wintlin776",
            repo: "med-quiz-materials",
            branch: "main",
            courses: {
              biochem: {
                basePath: "biochem",
                entries: [
                  {
                    name: "第一章_蛋白质结构与功能_复习讲义.md",
                    type: "file",
                    path: "biochem/第一章_蛋白质结构与功能_复习讲义.md",
                    relPath: "第一章_蛋白质结构与功能_复习讲义.md",
                    dir: "",
                    size: 1024,
                  },
                ],
              },
            },
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => "59" },
        text: async () => "# 第一章 蛋白质的结构与功能",
        json: async () => [
          {
            name: "第一章_蛋白质结构与功能_复习讲义.md",
            type: "file",
            path: "biochem/第一章_蛋白质结构与功能_复习讲义.md",
            size: 1024,
          },
        ],
      };
    },
  });

  // Inject ResizeObserver into global context by passing via windowExtra + verifying fallback/passive scroll
  const container = new InteractiveMiniEl("div");
  const browser = api.createBrowser(container, { mode: "hub", courseId: "biochem" });
  const mainCol = container.children.find(c => c.className === "materials-main-col");
  tabsElRef = mainCol.children.find(c => c.className === "materials-tabs");
  previewPaneRef = container.children.find(c => c.className.includes("materials-preview-pane"));

  assert.ok(tabsElRef, "Expected .materials-tabs in hub mode");
  assert.ok(previewPaneRef, "Expected .materials-preview-pane");
  assert.equal(previewPaneRef.getAttribute("aria-label"), "文件在线预览");
  assert.ok(
    previewPaneRef.innerHTML.includes(`</div>\n        <button type="button" class="materials-preview-close-btn"`),
    "Close button must sit outside .materials-preview-actions for two-row mobile header layout",
  );

  // Verify scroll listener is passive and toggles has-scroll-left / has-scroll-right
  const scrollListeners = tabsElRef._listeners.get("scroll") || [];
  assert.equal(scrollListeners.length, 1);
  assert.equal(scrollListeners[0].opts?.passive, true);

  tabsElRef.scrollWidth = 600;
  tabsElRef.clientWidth = 300;
  tabsElRef.scrollLeft = 0;
  tabsElRef.dispatch("scroll");
  assert.equal(tabsElRef.classList.contains("has-scroll-left"), false);
  assert.equal(tabsElRef.classList.contains("has-scroll-right"), true);

  tabsElRef.scrollLeft = 120;
  tabsElRef.dispatch("scroll");
  assert.equal(tabsElRef.classList.contains("has-scroll-left"), true);
  assert.equal(tabsElRef.classList.contains("has-scroll-right"), true);

  tabsElRef.scrollLeft = 300;
  tabsElRef.dispatch("scroll");
  assert.equal(tabsElRef.classList.contains("has-scroll-left"), true);
  assert.equal(tabsElRef.classList.contains("has-scroll-right"), false);

  // Focus on an off-screen tab scrolls into view smoothly by default, and auto with reduced motion
  const tabs = tabsElRef.querySelectorAll(".materials-tab");
  tabs[0].offsetLeft = 0;
  tabs[0].offsetWidth = 100;
  tabs[4].offsetLeft = 480;
  tabs[4].offsetWidth = 120;

  tabsElRef.scrollLeft = 0;
  tabsElRef.dispatch("focusin", { target: tabs[4] });
  assert.equal(tabsElRef.scrollToCalls.length, 1);
  assert.equal(tabsElRef.scrollToCalls[0].behavior, "smooth");
  assert.equal(tabsElRef.scrollLeft, 300);

  reducedMotion = true;
  tabsElRef.dispatch("focusin", { target: tabs[0] });
  assert.equal(tabsElRef.scrollToCalls.length, 2);
  assert.equal(tabsElRef.scrollToCalls[1].behavior, "auto");
  assert.equal(tabsElRef.scrollLeft, 0);

  // No overflow removes both classes
  tabsElRef.scrollWidth = 300;
  tabsElRef.clientWidth = 300;
  tabsElRef.scrollLeft = 0;
  tabsElRef.dispatch("scroll");
  assert.equal(tabsElRef.classList.contains("has-scroll-left"), false);
  assert.equal(tabsElRef.classList.contains("has-scroll-right"), false);

  // Verify openPreview sets bare filename without '在线预览 · ' prefix
  await browser.load("biochem", "");
  const previewBtn = createdLis[0].querySelector(".materials-preview-btn");
  previewBtn.dispatch("click");
  const previewTitleEl = previewPaneRef.querySelector(".materials-preview-title");
  assert.equal(previewTitleEl.textContent, "第一章_蛋白质结构与功能_复习讲义.md");
  assert.equal(previewTitleEl.title, "第一章_蛋白质结构与功能_复习讲义.md");
  assert.equal(previewTitleEl.textContent.includes("在线预览"), false);

  // Verify shared.css contains the required responsive rules
  const sharedCss = readFileSync(new URL("../shared.css", import.meta.url), "utf8");
  assert.ok(sharedCss.includes(".materials-tabs.has-scroll-right"), "shared.css must define .materials-tabs.has-scroll-right");
  assert.ok(sharedCss.includes(".materials-tabs.has-scroll-left"), "shared.css must define .materials-tabs.has-scroll-left");
  assert.ok(sharedCss.includes("mask-image: linear-gradient("), "shared.css must use mask-image for theme-agnostic edge fade");
  assert.ok(sharedCss.includes("height: 100dvh;") && sharedCss.includes("min-height: 0;"), "shared.css must reset min-height and use 100dvh on mobile preview drawer");
  assert.ok(sharedCss.includes(".materials-preview-pane .materials-preview-head"), "shared.css must define two-row mobile preview header");
}

console.log("OK: course materials config, URL/path safety, sorting, escaping, caching, tree index, search, chapter matching, format capabilities, API fallbacks, aria-disabled download focus, row aria-labels, preview header, and tab scroll-fade");
