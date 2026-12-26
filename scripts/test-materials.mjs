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

// 6. Verify format capabilities (inline-viewable vs download-only) and streaming threshold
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

// 7. Verify Histology entry and microscopy status copy omit GitHub infrastructure strings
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

console.log("OK: course materials config, URL/path safety, sorting, escaping, caching, format capabilities, and API fallback states");
