/* Shared materials browser for the portal Download Center and course quiz pages.
 * Uses edge-cached /api/materials tree & same-origin file preview proxy with
 * automatic fallback to the GitHub Contents API when running without Pages Functions.
 */
(function () {
  "use strict";

  const CACHE_PREFIX = "med_quiz_materials_v1:";
  const TREE_CACHE_KEY = "med_quiz_materials_tree_v1";
  const CACHE_TTL_MS = 5 * 60 * 1000;
  const BLOB_STREAM_MAX_BYTES = 25 * 1024 * 1024;
  const INLINE_PREVIEW_EXTS = new Set([
    "pdf",
    "png",
    "jpg",
    "jpeg",
    "gif",
    "webp",
    "svg",
    "md",
    "txt",
    "csv",
  ]);
  const memoryCache = new Map();
  let memoryTreeCache = null;
  let inFlightTreePromise = null;
  let browserInstanceSeq = 0;

  const PREVIEW_EXT_MAP = {
    pdf: "pdf",
    png: "image",
    jpg: "image",
    jpeg: "image",
    webp: "image",
    gif: "image",
    md: "markdown",
    markdown: "markdown",
    txt: "text",
  };

  const ICONS = {
    folder:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
    chevronRight:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>',
    download:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    external:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>',
    eye:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z"/><circle cx="12" cy="12" r="3"/></svg>',
    refresh:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>',
    search:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
    clear:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>',
    inbox:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>',
    warn:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="12"/><circle cx="12" cy="16" r="0.6" fill="currentColor" stroke="none"/></svg>',
    back:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>',
  };

  const escapeHtml = window.QuizUtils.escapeHtml;

  function normalizeRelPath(rawPath) {
    if (rawPath === undefined || rawPath === null) return "";
    const str = String(rawPath);
    if (str.includes("\0") || str.includes("\\")) return null;
    const trimmed = str.trim().replace(/^\/+|\/+$/g, "");
    if (!trimmed) return "";
    const segments = trimmed.split("/");
    const out = [];
    for (const seg of segments) {
      if (!seg) continue;
      if (seg === "." || seg === "..") return null;
      out.push(seg);
    }
    return out.join("/");
  }

  function encodeGitHubPath(relPath) {
    if (!relPath) return "";
    return String(relPath)
      .split("/")
      .filter(Boolean)
      .map(seg => encodeURIComponent(seg))
      .join("/");
  }

  function safeDecodeSegment(seg) {
    try {
      return decodeURIComponent(seg);
    } catch {
      return seg;
    }
  }

  function parseGitHubTreeUrl(urlStr) {
    if (!urlStr || typeof urlStr !== "string") return null;
    let parsed;
    try {
      parsed = new URL(urlStr.trim());
    } catch {
      return null;
    }
    if (parsed.protocol !== "https:" || parsed.hostname.toLowerCase() !== "github.com") {
      return null;
    }
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts.length < 2) return null;
    const owner = safeDecodeSegment(parts[0]);
    const repo = safeDecodeSegment(parts[1]).replace(/\.git$/i, "");
    if (!owner || !repo || owner === ".." || repo === "..") return null;

    if (parts.length === 2) {
      return { owner, repo, branch: "main", path: "" };
    }
    if (parts[2] === "tree" && parts.length >= 4) {
      const branch = safeDecodeSegment(parts[3]);
      if (!branch || branch === "." || branch === "..") return null;
      const decodedPath = parts.slice(4).map(safeDecodeSegment).join("/");
      const normPath = normalizeRelPath(decodedPath);
      if (normPath === null) return null;
      return { owner, repo, branch, path: normPath };
    }
    return null;
  }

  function getApiEndpoint() {
    const cfg = window.QuizMaterialsConfig || {};
    return typeof cfg.apiEndpoint === "string" && cfg.apiEndpoint.trim()
      ? cfg.apiEndpoint.trim()
      : "/api/materials";
  }

  function isFileProtocol() {
    try {
      return typeof window.location === "object" && window.location && window.location.protocol === "file:";
    } catch {
      return false;
    }
  }

  function usesDefaultMaterialsRepo(source) {
    if (!source) return false;
    const cfg = window.QuizMaterialsConfig || {};
    return (
      source.owner === (cfg.owner || "Wintlin776") &&
      source.repo === (cfg.repo || "med-quiz-materials") &&
      source.branch === (cfg.branch || "main")
    );
  }

  function getPreviewKind(filename) {
    const name = String(filename || "");
    const dot = name.lastIndexOf(".");
    if (dot <= 0 || dot >= name.length - 1) return null;
    const ext = name.slice(dot + 1).toLowerCase();
    return PREVIEW_EXT_MAP[ext] || null;
  }

  function buildProxyFileUrl(fullPath, { download = false } = {}) {
    const norm = normalizeRelPath(fullPath);
    if (!norm) return "";
    const base = getApiEndpoint();
    return `${base}?action=file&path=${encodeURIComponent(norm)}${download ? "&download=1" : ""}`;
  }

  function resolveSource(courseId, subPath = "") {
    const courses = window.QuizCourses || {};
    const course = courses[courseId];
    if (!course) return null;

    const defaults = window.QuizMaterialsConfig || {};
    const mat = course.materials && typeof course.materials === "object" ? course.materials : {};
    const parsedUrl = mat.url ? parseGitHubTreeUrl(mat.url) : null;

    const owner = (parsedUrl && parsedUrl.owner) || mat.owner || defaults.owner || "";
    const repo = (parsedUrl && parsedUrl.repo) || mat.repo || defaults.repo || "";
    const branch = (parsedUrl && parsedUrl.branch) || mat.branch || defaults.branch || "main";
    if (!owner || !repo || !branch) return null;

    const rawBasePath = mat.url
      ? (parsedUrl ? parsedUrl.path : null)
      : (mat.path !== undefined ? mat.path : courseId);
    const basePath = normalizeRelPath(rawBasePath);
    const safeSubPath = normalizeRelPath(subPath);
    if (basePath === null || safeSubPath === null) return null;

    const fullPath = [basePath, safeSubPath].filter(Boolean).join("/");
    const encOwner = encodeURIComponent(owner);
    const encRepo = encodeURIComponent(repo);
    const encFullPath = encodeGitHubPath(fullPath);
    const apiPathPart = encFullPath ? `/${encFullPath}` : "";
    const apiUrl = `https://api.github.com/repos/${encOwner}/${encRepo}/contents${apiPathPart}?ref=${encodeURIComponent(branch)}`;

    return {
      courseId,
      courseName: course.name || course.portalTitle || courseId,
      shortName: course.shortName || course.name || courseId,
      description: mat.description || "",
      owner,
      repo,
      branch,
      basePath,
      subPath: safeSubPath,
      fullPath,
      apiUrl,
    };
  }

  function isSafeGitHubHostUrl(urlStr, expectedHost) {
    if (!urlStr || typeof urlStr !== "string") return false;
    try {
      const u = new URL(urlStr);
      return (
        u.protocol === "https:" &&
        u.hostname.toLowerCase() === expectedHost &&
        !u.username &&
        !u.password
      );
    } catch {
      return false;
    }
  }

  function buildEntryUrls(source, item) {
    const encOwner = encodeURIComponent(source.owner);
    const encRepo = encodeURIComponent(source.repo);
    const encBranchPath = encodeGitHubPath(source.branch);
    const itemPath = normalizeRelPath(item && item.path ? item.path : "") || "";
    const encItemPath = encodeGitHubPath(itemPath);
    const isDir = item && item.type === "dir";

    const fallbackRawUrl = encItemPath && !isDir
      ? `https://raw.githubusercontent.com/${encOwner}/${encRepo}/${encBranchPath}/${encItemPath}`
      : "";
    const fallbackHtmlUrl = `https://github.com/${encOwner}/${encRepo}/${isDir ? "tree" : "blob"}/${encBranchPath}${encItemPath ? `/${encItemPath}` : ""}`;

    const rawUrl = !isDir && isSafeGitHubHostUrl(item && item.download_url, "raw.githubusercontent.com")
      ? item.download_url
      : fallbackRawUrl;
    const htmlUrl = isSafeGitHubHostUrl(item && item.html_url, "github.com")
      ? item.html_url
      : fallbackHtmlUrl;

    const previewKind = !isDir ? getPreviewKind(item && item.name) : null;
    const canProxy = !isDir && Boolean(previewKind) && usesDefaultMaterialsRepo(source) && !isFileProtocol();
    const proxyUrl = canProxy && itemPath ? buildProxyFileUrl(itemPath) : "";
    const proxyDownloadUrl = canProxy && itemPath ? buildProxyFileUrl(itemPath, { download: true }) : "";

    return {
      rawUrl,
      blobUrl: isDir ? "" : htmlUrl,
      htmlUrl,
      previewKind,
      proxyUrl,
      proxyDownloadUrl,
    };
  }

  function filterAndSortEntries(rawList) {
    if (!Array.isArray(rawList)) return [];
    return rawList
      .filter(item => {
        if (!item || typeof item !== "object") return false;
        const name = typeof item.name === "string" ? item.name : "";
        if (!name || name.startsWith(".")) return false;
        return item.type === "dir" || item.type === "file";
      })
      .slice()
      .sort((a, b) => {
        if (a.type !== b.type) {
          return a.type === "dir" ? -1 : 1;
        }
        return a.name.localeCompare(b.name, "zh-CN", { numeric: true, sensitivity: "base" });
      });
  }

  function formatBytes(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n < 0) return "—";
    if (n < 1024) return `${Math.round(n)} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(n >= 100 * 1024 ? 0 : 1)} KB`;
    if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(n >= 100 * 1024 * 1024 ? 0 : 1)} MB`;
    return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function getFileExtension(filename) {
    const name = String(filename || "").trim();
    const dot = name.lastIndexOf(".");
    return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : "";
  }

  function getFileCapabilities(filename) {
    const ext = getFileExtension(filename);
    const canInlinePreview = Boolean(ext && INLINE_PREVIEW_EXTS.has(ext));
    return {
      ext,
      canInlinePreview,
    };
  }

  function getFileBadge(filename) {
    const ext = getFileExtension(filename);

    if (ext === "pdf") return { label: "PDF", category: "pdf" };
    if (["ppt", "pptx", "key", "odp"].includes(ext)) return { label: "PPT", category: "ppt" };
    if (["doc", "docx", "rtf", "odt"].includes(ext)) return { label: "DOC", category: "doc" };
    if (["xls", "xlsx", "csv", "tsv", "ods"].includes(ext)) return { label: "XLS", category: "doc" };
    if (["zip", "rar", "7z", "tar", "gz", "tgz"].includes(ext)) return { label: "ZIP", category: "archive" };
    if (["md", "markdown"].includes(ext)) return { label: "MD", category: "doc" };
    if (ext === "txt") return { label: "TXT", category: "other" };
    if (["apkg", "colpkg"].includes(ext)) return { label: "ANKI", category: "doc" };
    if (["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "tif", "tiff"].includes(ext)) {
      return { label: "IMG", category: "img" };
    }
    if (["mp3", "wav", "m4a", "mp4", "mov", "webm", "mkv"].includes(ext)) {
      return { label: "MEDIA", category: "img" };
    }
    if (ext && /^[a-z0-9]{1,6}$/.test(ext)) {
      return { label: ext.toUpperCase(), category: "other" };
    }
    return { label: "FILE", category: "other" };
  }

  /* Safe Markdown renderer: escapes ALL input with escapeHtml() first so raw HTML can never execute. */
  function renderMarkdownSafe(rawText) {
    const escaped = escapeHtml(String(rawText == null ? "" : rawText)).replace(/\r\n?/g, "\n");
    const lines = escaped.split("\n");
    const out = [];
    let inCode = false;
    let codeLines = [];
    let inList = false;

    function formatInline(line) {
      return line
        .replace(/`([^`\n]+)`/g, "<code>$1</code>")
        .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
        .replace(/__([^_\n]+)__/g, "<strong>$1</strong>")
        .replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
    }

    function closeList() {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
    }

    for (const line of lines) {
      if (/^```/.test(line.trim())) {
        closeList();
        if (inCode) {
          out.push(`<pre class="materials-md-code"><code>${codeLines.join("\n")}</code></pre>`);
          inCode = false;
          codeLines = [];
        } else {
          inCode = true;
          codeLines = [];
        }
        continue;
      }
      if (inCode) {
        codeLines.push(line);
        continue;
      }

      const trimmed = line.trim();
      if (!trimmed) {
        closeList();
        continue;
      }

      const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (hMatch) {
        closeList();
        const level = Math.min(4, hMatch[1].length + 1);
        out.push(`<h${level}>${formatInline(hMatch[2])}</h${level}>`);
        continue;
      }

      if (/^([-*_]){3,}$/.test(trimmed)) {
        closeList();
        out.push("<hr />");
        continue;
      }

      const liMatch = trimmed.match(/^(?:[-*+]|\d+\.)\s+(.+)$/);
      if (liMatch) {
        if (!inList) {
          out.push("<ul>");
          inList = true;
        }
        out.push(`<li>${formatInline(liMatch[1])}</li>`);
        continue;
      }

      const quoteMatch = trimmed.match(/^&gt;\s?(.*)$/);
      if (quoteMatch) {
        closeList();
        out.push(`<blockquote>${formatInline(quoteMatch[1])}</blockquote>`);
        continue;
      }

      closeList();
      out.push(`<p>${formatInline(trimmed)}</p>`);
    }

    closeList();
    if (inCode) {
      out.push(`<pre class="materials-md-code"><code>${codeLines.join("\n")}</code></pre>`);
    }
    return out.join("\n");
  }

  /* Chinese numeral helper for chapter matching (1..99). */
  function toChineseNumeral(n) {
    const num = Math.floor(Number(n));
    if (!Number.isFinite(num) || num <= 0 || num >= 100) return "";
    const digits = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
    if (num < 10) return digits[num];
    const tens = Math.floor(num / 10);
    const ones = num % 10;
    const tensPart = tens === 1 ? "十" : `${digits[tens]}十`;
    return ones === 0 ? tensPart : `${tensPart}${digits[ones]}`;
  }

  function escapeRegex(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function matchesChapterNumber(text, num) {
    if (!num || num <= 0) return false;
    const s = String(text || "");
    const cn = toChineseNumeral(num);
    const numRe = new RegExp(
      `(?:第\\s*0?${num}\\s*[章讲节]|(?:^|[\\/_\\-\\s.])(?:ch(?:apter)?|unit|lec(?:ture)?)\\s*[-_.]?\\s*0?${num}(?=$|[^0-9]))`,
      "i",
    );
    if (numRe.test(s)) return true;

    if (cn) {
      const cnRe = new RegExp(`第\\s*${escapeRegex(cn)}\\s*[章讲节]`);
      if (cnRe.test(s)) return true;
    }

    // Check leading numeric prefix on each path segment (e.g. "01_蛋白质.pdf", "3-酶.pdf", "1. 绪论.pdf")
    const segments = s.split("/");
    const segPrefixRe = new RegExp(`^0?${num}(?:[\\s._\\-—–]|章|讲|单元)(?!\\d)`);
    for (const seg of segments) {
      if (segPrefixRe.test(seg)) return true;
    }
    return false;
  }

  function matchChapterFiles(entries, chapter, courseConfig) {
    if (!Array.isArray(entries) || !chapter) return [];
    const chNum = typeof chapter === "object" ? Number(chapter.chapter) : Number(chapter);
    const chTitle = typeof chapter === "object" && typeof chapter.title === "string" ? chapter.title.trim() : "";
    const courseId = courseConfig && courseConfig.materials && courseConfig.materials.path
      ? courseConfig.materials.path
      : "";
    const chapterMap = courseConfig && courseConfig.materials && courseConfig.materials.chapterMap
      ? courseConfig.materials.chapterMap
      : null;
    const customMatchers = chapterMap && (chapterMap[chNum] || chapterMap[String(chNum)])
      ? chapterMap[chNum] || chapterMap[String(chNum)]
      : null;

    // Extract meaningful core title keywords (stripping leading "第X章" / numbers)
    const strippedTitle = chTitle
      .replace(/^第[一二三四五六七八九十百0-9]+[章讲单元]\s*/u, "")
      .replace(/^(?:chapter|unit)\s*\d+\s*[:：.\-—–]?\s*/i, "")
      .trim();
    const titleKeywords = [];
    if (strippedTitle.length >= 3) {
      titleKeywords.push(strippedTitle.toLowerCase());
      const parts = strippedTitle.split(/[与和及、，,\/]+/).map(p => p.trim()).filter(p => p.length >= 4);
      parts.forEach(p => {
        const lower = p.toLowerCase();
        if (!titleKeywords.includes(lower)) titleKeywords.push(lower);
      });
    }

    const files = entries.filter(e => e && e.type === "file");

    return files.filter(entry => {
      const target = String(entry.relPath || entry.path || entry.name || "");
      const targetLower = target.toLowerCase();

      // 1. Optional per-course chapterMap overrides in course-config.js
      if (customMatchers) {
        const list = Array.isArray(customMatchers) ? customMatchers : [customMatchers];
        for (const m of list) {
          if (m instanceof RegExp && m.test(target)) return true;
          if (typeof m === "string" && m.trim() && targetLower.includes(m.trim().toLowerCase())) {
            return true;
          }
        }
      }

      // 2. Course-specific chapter numbering nuances (Mayuan intro/exam, Immunology mock exams)
      if (courseId === "mayuan") {
        if (chNum === 1) {
          if (targetLower.includes("导论") || targetLower.includes("绪论")) return true;
        } else if (chNum >= 2 && chNum <= 8) {
          if (matchesChapterNumber(target, chNum - 1)) return true;
        } else if (chNum >= 9) {
          if (targetLower.includes("2025") || targetLower.includes("真题")) return true;
        }
      } else if (courseId === "immunology" && chNum >= 21) {
        const roman = ["Ⅰ", "Ⅱ", "Ⅲ"][chNum - 21] || "";
        if (targetLower.includes("模拟") && (!roman || target.includes(roman))) return true;
      } else if (chNum > 0) {
        if (matchesChapterNumber(target, chNum)) return true;
      }

      // 3. Title keyword match
      for (const kw of titleKeywords) {
        if (targetLower.includes(kw)) return true;
      }

      return false;
    });
  }

  function getCacheKey(source) {
    return `${source.owner}/${source.repo}@${source.branch}:${source.fullPath}`;
  }

  function readCache(key) {
    const now = Date.now();
    const mem = memoryCache.get(key);
    if (mem && now - mem.ts < CACHE_TTL_MS && Array.isArray(mem.items)) {
      return mem.items;
    }
    try {
      const raw = window.sessionStorage ? window.sessionStorage.getItem(CACHE_PREFIX + key) : null;
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && now - Number(parsed.ts) < CACHE_TTL_MS && Array.isArray(parsed.items)) {
        memoryCache.set(key, parsed);
        return parsed.items;
      }
      window.sessionStorage?.removeItem(CACHE_PREFIX + key);
    } catch {
      // sessionStorage may be unavailable in restricted contexts
    }
    return null;
  }

  function writeCache(key, items) {
    const entry = { ts: Date.now(), items };
    memoryCache.set(key, entry);
    try {
      window.sessionStorage?.setItem(CACHE_PREFIX + key, JSON.stringify(entry));
    } catch {
      // ignore quota or privacy errors
    }
  }

  function readTreeCache() {
    const now = Date.now();
    if (memoryTreeCache && now - memoryTreeCache.ts < CACHE_TTL_MS && memoryTreeCache.data) {
      return memoryTreeCache.data;
    }
    try {
      const raw = window.sessionStorage ? window.sessionStorage.getItem(TREE_CACHE_KEY) : null;
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && now - Number(parsed.ts) < CACHE_TTL_MS && parsed.data && parsed.data.courses) {
        memoryTreeCache = parsed;
        return parsed.data;
      }
      window.sessionStorage?.removeItem(TREE_CACHE_KEY);
    } catch {
      // ignore storage errors
    }
    return null;
  }

  function writeTreeCache(data) {
    const entry = { ts: Date.now(), data };
    memoryTreeCache = entry;
    try {
      window.sessionStorage?.setItem(TREE_CACHE_KEY, JSON.stringify(entry));
    } catch {
      // ignore storage errors
    }
  }

  function clearCache() {
    memoryCache.clear();
    memoryTreeCache = null;
    inFlightTreePromise = null;
    try {
      if (!window.sessionStorage) return;
      const toRemove = [];
      for (let i = 0; i < window.sessionStorage.length; i += 1) {
        const k = window.sessionStorage.key(i);
        if (k && (k.startsWith(CACHE_PREFIX) || k === TREE_CACHE_KEY)) toRemove.push(k);
      }
      toRemove.forEach(k => window.sessionStorage.removeItem(k));
    } catch {
      // ignore storage errors
    }
  }

  async function fetchTreeIndex({ force = false } = {}) {
    if (isFileProtocol()) {
      return { status: "unavailable", data: null };
    }
    if (!force) {
      const cached = readTreeCache();
      if (cached) {
        return { status: "ok", data: cached, cached: true };
      }
      if (inFlightTreePromise) {
        return inFlightTreePromise;
      }
    }

    const endpoint = getApiEndpoint();
    const promise = (async () => {
      try {
        const res = await fetch(`${endpoint}?action=tree`, {
          cache: force ? "no-store" : "default",
        });
        if (res.status === 429) {
          return {
            status: "rate_limited",
            data: null,
            message: "当前访问人数较多，请求已达限额，请稍后重试。",
          };
        }
        if (!res.ok) {
          return { status: "unavailable", data: null };
        }
        const data = await res.json();
        if (!data || data.ok !== true || !data.courses || typeof data.courses !== "object") {
          return { status: "unavailable", data: null };
        }
        writeTreeCache(data);
        return { status: "ok", data, cached: false };
      } catch {
        return { status: "unavailable", data: null };
      } finally {
        if (inFlightTreePromise === promise) {
          inFlightTreePromise = null;
        }
      }
    })();

    if (!force) {
      inFlightTreePromise = promise;
    }
    return promise;
  }

  function getDirectoryItemsFromTree(treeData, courseId, subPath = "") {
    const courseBucket = treeData && treeData.courses && treeData.courses[courseId];
    if (!courseBucket || !Array.isArray(courseBucket.entries)) return null;
    const normSub = normalizeRelPath(subPath) || "";
    const direct = courseBucket.entries.filter(e => (e.dir || "") === normSub);
    return filterAndSortEntries(direct);
  }

  function searchTreeEntries(treeData, { scope = "course", courseId = "", subPath = "", query = "" } = {}) {
    if (!treeData || !treeData.courses) return [];
    const q = String(query || "").trim().toLowerCase();
    const courses = window.QuizCourses || {};
    const targetIds = scope === "all"
      ? Object.keys(treeData.courses)
      : (courseId && treeData.courses[courseId] ? [courseId] : []);

    const results = [];
    for (const cid of targetIds) {
      const bucket = treeData.courses[cid];
      if (!bucket || !Array.isArray(bucket.entries)) continue;
      const courseMeta = courses[cid] || {};
      const courseLabel = `${courseMeta.name || ""} ${courseMeta.shortName || ""} ${cid}`.toLowerCase();
      for (const entry of bucket.entries) {
        if (!entry || entry.type !== "file") continue;
        if (scope === "folder") {
          const normSub = normalizeRelPath(subPath) || "";
          if ((entry.dir || "") !== normSub) continue;
        }
        if (q) {
          const hay = `${entry.name} ${entry.relPath || ""} ${scope === "all" ? courseLabel : ""}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        results.push({
          ...entry,
          courseId: cid,
          courseShortName: courseMeta.shortName || courseMeta.name || cid,
        });
      }
    }

    results.sort((a, b) => {
      if (a.courseId !== b.courseId && scope === "all") {
        return a.courseId.localeCompare(b.courseId);
      }
      return a.name.localeCompare(b.name, "zh-CN", { numeric: true, sensitivity: "base" });
    });
    return results;
  }

  async function fetchDirectory(source, { force = false } = {}) {
    if (!source || !source.apiUrl) {
      return {
        status: "error",
        items: [],
        message: "当前科目暂未开放资料目录，请稍后再试。",
      };
    }

    const cacheKey = getCacheKey(source);
    if (!force) {
      const cached = readCache(cacheKey);
      if (cached) {
        return { status: "ok", items: cached, cached: true };
      }
    }

    try {
      const res = await fetch(source.apiUrl, {
        cache: force ? "no-store" : "default",
      });

      if (res.status === 404) {
        return { status: "empty", items: [], reason: "not_found" };
      }

      const remaining = res.headers && typeof res.headers.get === "function"
        ? res.headers.get("X-RateLimit-Remaining")
        : null;
      if (!res.ok && (res.status === 403 || res.status === 429 || remaining === "0")) {
        return {
          status: "rate_limited",
          items: [],
          message: "当前访问人数较多，请求已达限额，请稍后重试。",
        };
      }

      if (!res.ok) {
        return {
          status: "error",
          items: [],
          message: `暂时无法加载资料目录（HTTP ${res.status}），请检查网络后重试。`,
        };
      }

      const data = await res.json();
      if (!Array.isArray(data)) {
        return {
          status: "error",
          items: [],
          message: "资料目录数据异常，请稍后重试。",
        };
      }

      const items = filterAndSortEntries(data);
      writeCache(cacheKey, items);
      return { status: "ok", items, cached: false };
    } catch {
      return {
        status: "error",
        items: [],
        message: "无法连接资料服务，请检查网络后重试。",
      };
    }
  }

  const FILTER_ANNOUNCE_KEY = "materialsSearch";
  const FILTER_ANNOUNCE_DELAY_MS = 350;

  function announce(msg, priority = "polite") {
    if (msg && window.LiveAnnouncer && typeof window.LiveAnnouncer.announce === "function") {
      window.LiveAnnouncer.announce(msg, priority === "assertive" ? "assertive" : "polite");
    }
  }

  function cancelDebouncedAnnouncement(key) {
    if (window.LiveAnnouncer && typeof window.LiveAnnouncer.cancelDebounced === "function") {
      window.LiveAnnouncer.cancelDebounced(key);
    }
  }

  function announceDebounced(key, msg, delayMs = FILTER_ANNOUNCE_DELAY_MS) {
    if (!window.LiveAnnouncer) return;
    if (!msg) {
      cancelDebouncedAnnouncement(key);
      return;
    }
    if (typeof window.LiveAnnouncer.announceDebounced === "function") {
      window.LiveAnnouncer.announceDebounced(key, msg, delayMs);
    } else if (typeof window.LiveAnnouncer.announce === "function") {
      window.LiveAnnouncer.announce(msg, "polite");
    }
  }

  function triggerDirectDownload(url, filename) {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename || "download";
    a.rel = "noopener noreferrer";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function clearRowAlert(row) {
    if (!row) return;
    row.querySelector(".materials-row-alert")?.remove();
  }

  function renderRowAlert(row, { filename, summary, directUrl, onRetry }) {
    if (!row) return null;
    clearRowAlert(row);
    const alertEl = document.createElement("div");
    alertEl.className = "materials-row-alert";
    alertEl.setAttribute("role", "alert");
    alertEl.innerHTML = `
      <div class="materials-row-alert-msg">
        <span class="materials-row-alert-icon" aria-hidden="true">${ICONS.warn}</span>
        <span>${escapeHtml(summary)}</span>
      </div>
      <div class="materials-row-alert-actions">
        <button type="button" class="materials-row-retry-btn" aria-label="重试下载 ${escapeHtml(filename || "文件")}">重试</button>
        <a class="materials-row-direct-link" href="${escapeHtml(directUrl)}" target="_blank" rel="noopener noreferrer">直接打开原链接</a>
      </div>
    `;
    const retryBtn = alertEl.querySelector(".materials-row-retry-btn");
    if (retryBtn && typeof onRetry === "function") {
      retryBtn.addEventListener("click", () => {
        clearRowAlert(row);
        onRetry();
      });
    }
    row.appendChild(alertEl);
    return alertEl;
  }

  function createProgressUi(filename, onCancel) {
    const wrap = document.createElement("div");
    wrap.className = "materials-progress-wrap";
    wrap.innerHTML = `
      <div class="materials-progress-meta">
        <div class="materials-progress-track" role="progressbar" aria-label="正在下载 ${escapeHtml(filename || "文件")}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
          <div class="materials-progress-bar" style="width: 0%;"></div>
        </div>
        <span class="materials-progress-text">下载中…</span>
      </div>
      <button type="button" class="materials-cancel-btn" aria-label="取消下载 ${escapeHtml(filename || "文件")}">取消</button>
    `;
    const trackEl = wrap.querySelector(".materials-progress-track");
    const barEl = wrap.querySelector(".materials-progress-bar");
    const textEl = wrap.querySelector(".materials-progress-text");
    const cancelBtn = wrap.querySelector(".materials-cancel-btn");
    if (cancelBtn && typeof onCancel === "function") {
      cancelBtn.addEventListener("click", onCancel);
    }

    function update(loadedBytes, totalBytes) {
      if (Number.isFinite(totalBytes) && totalBytes > 0) {
        const pct = Math.max(0, Math.min(100, Math.round((loadedBytes / totalBytes) * 100)));
        barEl.classList.remove("is-indeterminate");
        barEl.style.width = `${pct}%`;
        trackEl.setAttribute("aria-valuenow", String(pct));
        trackEl.setAttribute("aria-valuetext", `已下载 ${pct}%`);
        textEl.textContent = `已下载 ${pct}%`;
      } else {
        barEl.classList.add("is-indeterminate");
        barEl.style.width = "";
        trackEl.removeAttribute("aria-valuenow");
        const loadedText = loadedBytes > 0 ? `已下载 ${formatBytes(loadedBytes)}` : "下载中…";
        trackEl.setAttribute("aria-valuetext", loadedText);
        textEl.textContent = loadedText;
      }
    }

    return { wrap, cancelBtn, update };
  }

  async function downloadFileViaBlob(url, filename, btn, options = {}) {
    if (!url) return;
    if (btn && (btn.disabled || btn.getAttribute("aria-disabled") === "true" || btn.dataset.downloading === "1")) return;

    const row = options.row || (btn && typeof btn.closest === "function" ? btn.closest(".materials-row") : null);
    const knownSize = Number(options.size);
    const activeControllers = options.activeControllers instanceof Set ? options.activeControllers : null;
    const directUrl = options.directUrl || url;

    clearRowAlert(row);

    const canStream =
      typeof fetch === "function" &&
      typeof AbortController === "function" &&
      typeof ReadableStream !== "undefined" &&
      typeof URL !== "undefined" &&
      typeof URL.createObjectURL === "function";

    if ((Number.isFinite(knownSize) && knownSize > BLOB_STREAM_MAX_BYTES) || !canStream) {
      triggerDirectDownload(url, filename);
      announce(`已交由浏览器直接下载 ${filename || "文件"}`, "polite");
      return;
    }

    const actionsEl = row ? row.querySelector(".materials-row-actions") : null;
    const dlTriggerEl = row ? row.querySelector(".materials-file-dl-trigger") : null;
    const labelEl = btn ? btn.querySelector("span") : null;
    const prevLabel = labelEl ? labelEl.textContent : "";
    const activeEl = document.activeElement;
    const shouldManageFocus = Boolean(
      activeEl &&
      ((btn && activeEl === btn) ||
        (row && row.contains(activeEl) && !activeEl.classList.contains("materials-file-dl-trigger")))
    );

    if (btn) {
      btn.dataset.downloading = "1";
      btn.setAttribute("aria-disabled", "true");
      btn.setAttribute("aria-busy", "true");
      if (labelEl) labelEl.textContent = "下载中…";
    }
    if (dlTriggerEl) {
      dlTriggerEl.disabled = true;
    }

    const controller = new AbortController();
    if (activeControllers) activeControllers.add(controller);

    let cancelled = false;
    let handedOffToNative = false;
    let progressUi = null;
    const hiddenControls = [];

    if (actionsEl) {
      Array.from(actionsEl.children).forEach(child => {
        if (!child.classList.contains("hidden")) {
          child.classList.add("hidden");
          hiddenControls.push(child);
        }
      });
      progressUi = createProgressUi(filename, () => {
        cancelled = true;
        controller.abort();
      });
      actionsEl.appendChild(progressUi.wrap);
      progressUi.update(0, Number.isFinite(knownSize) && knownSize > 0 ? knownSize : 0);
      if (shouldManageFocus && progressUi.cancelBtn) {
        progressUi.cancelBtn.focus();
      }
    }

    let objectUrl = "";
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) {
        const httpErr = new Error(`HTTP ${res.status}`);
        httpErr.httpStatus = res.status;
        throw httpErr;
      }

      const contentLengthHeader = res.headers && typeof res.headers.get === "function"
        ? Number(res.headers.get("content-length"))
        : NaN;
      const totalBytes = Number.isFinite(contentLengthHeader) && contentLengthHeader > 0
        ? contentLengthHeader
        : (Number.isFinite(knownSize) && knownSize > 0 ? knownSize : 0);

      if (totalBytes > BLOB_STREAM_MAX_BYTES) {
        handedOffToNative = true;
        controller.abort();
        triggerDirectDownload(url, filename);
        announce(`已交由浏览器直接下载 ${filename || "文件"}`, "polite");
        return;
      }

      if (!res.body || typeof res.body.getReader !== "function") {
        handedOffToNative = true;
        controller.abort();
        triggerDirectDownload(url, filename);
        announce(`已交由浏览器直接下载 ${filename || "文件"}`, "polite");
        return;
      }

      const reader = res.body.getReader();
      const chunks = [];
      let loadedBytes = 0;
      if (progressUi) progressUi.update(0, totalBytes);

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          loadedBytes += value.byteLength;
          if (loadedBytes > BLOB_STREAM_MAX_BYTES) {
            handedOffToNative = true;
            try {
              await reader.cancel();
            } catch {
              // ignore cancel errors
            }
            controller.abort();
            triggerDirectDownload(url, filename);
            announce(`已交由浏览器直接下载 ${filename || "文件"}`, "polite");
            return;
          }
          chunks.push(value);
          if (progressUi) progressUi.update(loadedBytes, totalBytes);
        }
      }

      const contentType = res.headers && typeof res.headers.get === "function"
        ? (res.headers.get("content-type") || "application/octet-stream")
        : "application/octet-stream";
      const blob = new Blob(chunks, { type: contentType });
      objectUrl = URL.createObjectURL(blob);
      triggerDirectDownload(objectUrl, filename);
      const urlToRevoke = objectUrl;
      objectUrl = "";
      window.setTimeout(() => {
        try {
          URL.revokeObjectURL(urlToRevoke);
        } catch {
          // ignore revoke errors
        }
      }, 1000);
      announce(`开始下载 ${filename || "文件"}`, "polite");
    } catch (err) {
      if (objectUrl) {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {
          // ignore revoke errors
        }
      }
      if (handedOffToNative) {
        return;
      }
      if (cancelled || (err && err.name === "AbortError")) {
        if (cancelled) {
          announce(`已取消下载 ${filename || "文件"}`, "polite");
        }
        return;
      }

      const status = err && err.httpStatus ? err.httpStatus : null;
      const summary = status
        ? `下载失败（HTTP ${status}），请重试或直接打开原链接。`
        : "下载失败（网络异常），请重试或直接打开原链接。";

      renderRowAlert(row, {
        filename,
        summary,
        directUrl,
        onRetry: () => {
          downloadFileViaBlob(url, filename, btn, options);
        },
      });
      announce(`${filename || "文件"} ${summary}`, "assertive");
    } finally {
      if (activeControllers) activeControllers.delete(controller);
      const focusWasOnCancel = Boolean(
        progressUi && progressUi.cancelBtn && document.activeElement === progressUi.cancelBtn
      );
      if (progressUi && progressUi.wrap.parentNode) {
        progressUi.wrap.remove();
      }
      hiddenControls.forEach(child => child.classList.remove("hidden"));
      if (btn) {
        delete btn.dataset.downloading;
        btn.removeAttribute("aria-disabled");
        btn.removeAttribute("aria-busy");
        if (labelEl) labelEl.textContent = prevLabel || "直链下载";
      }
      if (dlTriggerEl) {
        dlTriggerEl.disabled = false;
      }
      if (focusWasOnCancel && btn && btn.isConnected) {
        btn.focus();
      }
    }
  }

  function formatChapterLabel(courseConfig, chapter) {
    if (!chapter) return "";
    if (courseConfig && typeof courseConfig.chapterShortTitle === "function") {
      try {
        return courseConfig.chapterShortTitle(chapter);
      } catch {
        // fallback below
      }
    }
    const badge = courseConfig && typeof courseConfig.chapterBadge === "function"
      ? courseConfig.chapterBadge(chapter.chapter)
      : `第 ${chapter.chapter} 章`;
    const cleanTitle = String(chapter.title || "")
      .replace(/^第[一二三四五六七八九十百0-9]+章\s*/u, "")
      .trim();
    return cleanTitle && !cleanTitle.startsWith(badge) ? `${badge} ${cleanTitle}` : (chapter.title || badge);
  }

  function renderPreviewContent(bodyContainer, item, urls, apiAvailable) {
    bodyContainer.innerHTML = "";
    const kind = urls.previewKind;
    const downloadUrl = urls.proxyDownloadUrl || urls.rawUrl || urls.blobUrl;

    if (!kind || !urls.proxyUrl || !apiAvailable) {
      bodyContainer.innerHTML = `
        <div class="materials-preview-fallback">
          <span class="materials-state-icon">${ICONS.warn}</span>
          <h4>当前环境暂不支持在线预览</h4>
          <p>请使用下方按钮直接下载或在 GitHub 查看原文件。</p>
          <div class="materials-state-actions">
            <a class="materials-dl-btn" href="${escapeHtml(downloadUrl)}" target="_blank" rel="noopener noreferrer">${ICONS.download}<span>直链下载</span></a>
            <a class="materials-gh-btn" href="${escapeHtml(urls.blobUrl || urls.htmlUrl)}" target="_blank" rel="noopener noreferrer">${ICONS.external}<span>在 GitHub 查看</span></a>
          </div>
        </div>
      `;
      return;
    }

    if (kind === "pdf") {
      const iframe = document.createElement("iframe");
      iframe.className = "materials-preview-iframe";
      iframe.src = urls.proxyUrl;
      iframe.title = `在线预览 ${item.name}`;
      bodyContainer.appendChild(iframe);
      return;
    }

    if (kind === "image") {
      const wrap = document.createElement("div");
      wrap.className = "materials-preview-img-wrap";
      const img = document.createElement("img");
      img.className = "materials-preview-img";
      img.src = urls.proxyUrl;
      img.alt = item.name;
      img.loading = "eager";
      wrap.appendChild(img);
      bodyContainer.appendChild(wrap);
      return;
    }

    // Markdown or TXT: fetch same-origin and sanitize via escapeHtml
    bodyContainer.innerHTML = `
      <div class="materials-state materials-loading" role="status" aria-live="polite">
        <span class="materials-spinner" aria-hidden="true"></span>
        <p>正在加载预览内容…</p>
      </div>
    `;

    const previewToken = String(Date.now()) + ":" + Math.random();
    bodyContainer.dataset.previewToken = previewToken;

    fetch(urls.proxyUrl)
      .then(res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      })
      .then(text => {
        if (bodyContainer.dataset.previewToken !== previewToken) return;
        bodyContainer.innerHTML = "";
        if (kind === "markdown") {
          const article = document.createElement("article");
          article.className = "materials-preview-md";
          article.innerHTML = renderMarkdownSafe(text);
          bodyContainer.appendChild(article);
        } else {
          const pre = document.createElement("pre");
          pre.className = "materials-preview-text";
          pre.innerHTML = escapeHtml(text);
          bodyContainer.appendChild(pre);
        }
      })
      .catch(() => {
        if (bodyContainer.dataset.previewToken !== previewToken) return;
        bodyContainer.innerHTML = `
          <div class="materials-preview-fallback">
            <span class="materials-state-icon">${ICONS.warn}</span>
            <h4>预览加载失败</h4>
            <p>无法获取文件内容，可直接下载或在 GitHub 查看。</p>
            <div class="materials-state-actions">
              <a class="materials-dl-btn" href="${escapeHtml(downloadUrl)}" target="_blank" rel="noopener noreferrer">${ICONS.download}<span>直链下载</span></a>
              <a class="materials-gh-btn" href="${escapeHtml(urls.blobUrl || urls.htmlUrl)}" target="_blank" rel="noopener noreferrer">${ICONS.external}<span>在 GitHub 查看</span></a>
            </div>
          </div>
        `;
      });
  }

  function createBrowser(container, options = {}) {
    if (!container) return null;
    const courses = window.QuizCourses || {};
    const courseIds = Object.keys(courses);
    const mode = options.mode === "hub" ? "hub" : "single";
    const onCourseChange = typeof options.onCourseChange === "function" ? options.onCourseChange : null;
    const onNavigate = typeof options.onNavigate === "function" ? options.onNavigate : null;
    const chapters = Array.isArray(options.chapters) ? options.chapters : [];

    let activeCourseId = options.courseId && courses[options.courseId]
      ? options.courseId
      : (courseIds[0] || "");
    let subPath = "";
    let query = "";
    let searchScope = "course"; // "folder" | "course" | "all"
    let activeChapterNum = Number(options.activeChapter) > 0 ? Number(options.activeChapter) : 0;
    let chapterFilterEnabled = false;
    let treeData = null;
    let apiAvailable = !isFileProtocol();
    let lastResult = { status: "idle", items: [] };
    let selectedPreviewItem = null;
    let requestToken = 0;
    let isLoading = false;
    let pendingFocusRestore = null;
    const activeDownloadControllers = new Set();

    function abortActiveDownloads() {
      activeDownloadControllers.forEach(ctrl => {
        try {
          ctrl.abort();
        } catch {
          // ignore abort errors
        }
      });
      activeDownloadControllers.clear();
    }

    container.classList.add("materials-browser");
    container.innerHTML = "";

    const mainCol = document.createElement("div");
    mainCol.className = "materials-main-col";

    const instanceSeq = ++browserInstanceSeq;
    const panelId = instanceSeq === 1 ? "materials-panel" : `materials-panel-${instanceSeq}`;
    const tabIdFor = id => (instanceSeq === 1 ? `materials-tab-${id}` : `materials-tab-${instanceSeq}-${id}`);

    let tabsEl = null;
    let tablistController = null;
    if (mode === "hub") {
      const heading = document.createElement("div");
      heading.className = "materials-hub-head";
      heading.innerHTML = `
        <h1>下载中心</h1>
        <p class="materials-hub-sub">按学科浏览、跨科搜索并在线预览课件、讲义与复习资料。</p>
      `;
      mainCol.appendChild(heading);

      tabsEl = document.createElement("div");
      tabsEl.className = "materials-tabs";
      tabsEl.setAttribute("role", "tablist");
      tabsEl.setAttribute("aria-label", "选择资料科目");
      courseIds.forEach(id => {
        const selected = id === activeCourseId;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.id = tabIdFor(id);
        btn.className = "materials-tab";
        btn.setAttribute("role", "tab");
        btn.setAttribute("aria-controls", panelId);
        btn.setAttribute("aria-selected", String(selected));
        btn.setAttribute("tabindex", selected ? "0" : "-1");
        btn.dataset.courseId = id;
        btn.textContent = courses[id].name || id;
        tabsEl.appendChild(btn);
      });
      mainCol.appendChild(tabsEl);
    } else {
      const heading = document.createElement("div");
      heading.className = "materials-hub-head materials-single-head";
      heading.innerHTML = `<h1>资料下载</h1>`;
      mainCol.appendChild(heading);
    }

    const panel = document.createElement("div");
    panel.className = "materials-panel";
    if (mode === "hub") {
      panel.id = panelId;
      panel.setAttribute("role", "tabpanel");
      if (activeCourseId) {
        panel.setAttribute("aria-labelledby", tabIdFor(activeCourseId));
      }
    }
    panel.setAttribute("data-holiday-card", "");
    panel.innerHTML = `
      <div class="materials-panel-head">
        <div class="materials-title-block">
          <h2 class="materials-course-title"></h2>
          <p class="materials-course-desc"></p>
        </div>
        <div class="materials-actions">
          <button type="button" class="materials-refresh-btn">${ICONS.refresh}<span>刷新</span></button>
        </div>
      </div>
      <div class="materials-toolbar">
        <div class="materials-path-group">
          <nav class="materials-breadcrumbs" aria-label="目录路径"></nav>
          <div class="materials-chapter-pills hidden" role="group" aria-label="章节筛选"></div>
          <span class="materials-count"></span>
        </div>
        <div class="materials-search-controls">
          <div class="materials-search-wrap">
            <span class="materials-search-icon" aria-hidden="true">${ICONS.search}</span>
            <input type="search" class="materials-search-input" placeholder="搜索本科全部文件夹…" aria-label="搜索资料文件名" autocomplete="off" />
            <button type="button" class="materials-search-clear hidden" aria-label="清空筛选" title="清空筛选">${ICONS.clear}</button>
          </div>
          <div class="materials-scope-toggle" role="group" aria-label="搜索范围">
            <button type="button" class="materials-scope-btn" data-scope="folder" aria-pressed="false">当前目录</button>
            <button type="button" class="materials-scope-btn active" data-scope="course" aria-pressed="true">本科全部</button>
            ${mode === "hub" ? '<button type="button" class="materials-scope-btn" data-scope="all" aria-pressed="false">全部科目</button>' : ""}
          </div>
        </div>
      </div>
      <div class="materials-body"></div>
    `;
    mainCol.appendChild(panel);
    container.appendChild(mainCol);

    // Docked / Slide-over Preview Pane
    const previewBackdrop = document.createElement("div");
    previewBackdrop.className = "materials-preview-backdrop hidden";
    previewBackdrop.setAttribute("aria-hidden", "true");
    container.appendChild(previewBackdrop);

    const previewPane = document.createElement("aside");
    previewPane.className = "materials-preview-pane hidden";
    previewPane.inert = true;
    previewPane.setAttribute("aria-hidden", "true");
    previewPane.setAttribute("aria-label", "文件在线预览");
    previewPane.innerHTML = `
      <div class="materials-preview-head">
        <h3 class="materials-preview-title"></h3>
        <div class="materials-preview-actions">
          <a class="materials-preview-dl-btn" href="#" target="_blank" rel="noopener noreferrer">直链下载</a>
          <a class="materials-preview-gh-btn" href="#" target="_blank" rel="noopener noreferrer">在 GitHub 查看</a>
        </div>
        <button type="button" class="materials-preview-close-btn" aria-label="关闭预览" title="关闭预览">${ICONS.clear}</button>
      </div>
      <div class="materials-preview-body"></div>
    `;
    container.appendChild(previewPane);

    const titleEl = panel.querySelector(".materials-course-title");
    const descEl = panel.querySelector(".materials-course-desc");
    const refreshBtn = panel.querySelector(".materials-refresh-btn");
    const breadcrumbsEl = panel.querySelector(".materials-breadcrumbs");
    const chapterPillsEl = panel.querySelector(".materials-chapter-pills");
    const countEl = panel.querySelector(".materials-count");
    const searchInput = panel.querySelector(".materials-search-input");
    const searchClearBtn = panel.querySelector(".materials-search-clear");
    const scopeToggleEl = panel.querySelector(".materials-scope-toggle");
    const bodyEl = panel.querySelector(".materials-body");

    const previewTitleEl = previewPane.querySelector(".materials-preview-title");
    const previewDlBtn = previewPane.querySelector(".materials-preview-dl-btn");
    const previewGhBtn = previewPane.querySelector(".materials-preview-gh-btn");
    const previewCloseBtn = previewPane.querySelector(".materials-preview-close-btn");
    const previewBodyEl = previewPane.querySelector(".materials-preview-body");

    function setRefreshBusy(busy) {
      isLoading = Boolean(busy);
      if (isLoading) {
        refreshBtn.setAttribute("aria-disabled", "true");
        refreshBtn.setAttribute("aria-busy", "true");
      } else {
        refreshBtn.removeAttribute("aria-disabled");
        refreshBtn.removeAttribute("aria-busy");
      }
    }

    function selectCourseTab(id) {
      if (!id || (id === activeCourseId && lastResult.status !== "idle")) return;
      // Preserve query on tab switch so cross-subject or subject search stays intact
      load(id, "", { resetQuery: false });
      onCourseChange?.(id);
    }

    const TAB_FADE_GUARD_PX = 32;

    function prefersReducedMotion() {
      return typeof window.matchMedia === "function"
        && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    }

    function updateTabsScrollFade() {
      if (!tabsEl) return;
      const scrollWidth = Number(tabsEl.scrollWidth) || 0;
      const clientWidth = Number(tabsEl.clientWidth) || 0;
      const scrollLeft = Number(tabsEl.scrollLeft) || 0;
      const maxScroll = Math.max(0, scrollWidth - clientWidth);
      const hasOverflow = maxScroll > 1;
      const hasLeft = hasOverflow && scrollLeft > 1;
      const hasRight = hasOverflow && scrollLeft < maxScroll - 1;
      tabsEl.classList.toggle("has-scroll-left", hasLeft);
      tabsEl.classList.toggle("has-scroll-right", hasRight);
    }

    function scrollTabIntoView(tab) {
      if (!tabsEl || !tab) return;
      const scrollWidth = Number(tabsEl.scrollWidth) || 0;
      const clientWidth = Number(tabsEl.clientWidth) || 0;
      const maxScroll = Math.max(0, scrollWidth - clientWidth);
      if (maxScroll <= 1) return;

      let tabLeft = 0;
      let tabWidth = 0;
      if (typeof tabsEl.getBoundingClientRect === "function" && typeof tab.getBoundingClientRect === "function") {
        const tabsRect = tabsEl.getBoundingClientRect();
        const tabRect = tab.getBoundingClientRect();
        tabLeft = tabRect.left - tabsRect.left + (Number(tabsEl.scrollLeft) || 0);
        tabWidth = tabRect.width;
      } else {
        tabLeft = Number(tab.offsetLeft) || 0;
        tabWidth = Number(tab.offsetWidth) || 0;
      }
      const tabRight = tabLeft + tabWidth;
      const viewLeft = Number(tabsEl.scrollLeft) || 0;
      const viewRight = viewLeft + clientWidth;
      const leftMargin = tabLeft <= TAB_FADE_GUARD_PX ? 0 : TAB_FADE_GUARD_PX;
      const rightMargin = (scrollWidth - tabRight) <= TAB_FADE_GUARD_PX ? 0 : TAB_FADE_GUARD_PX;

      let targetScrollLeft = null;
      if (tabLeft < viewLeft + leftMargin) {
        targetScrollLeft = Math.max(0, tabLeft - leftMargin);
      } else if (tabRight > viewRight - rightMargin) {
        targetScrollLeft = Math.min(maxScroll, tabRight - clientWidth + rightMargin);
      }
      if (targetScrollLeft === null || Math.abs(targetScrollLeft - viewLeft) <= 0.5) return;

      const behavior = prefersReducedMotion() ? "auto" : "smooth";
      if (typeof tabsEl.scrollTo === "function") {
        tabsEl.scrollTo({ left: targetScrollLeft, behavior });
      } else {
        tabsEl.scrollLeft = targetScrollLeft;
      }
      if (behavior === "auto" || typeof tabsEl.scrollTo !== "function") {
        updateTabsScrollFade();
      }
    }

    if (tabsEl) {
      if (window.FocusManager && typeof window.FocusManager.initTablist === "function") {
        tablistController = window.FocusManager.initTablist(tabsEl, {
          panel,
          activeClass: "active",
          onSelect(tab) {
            selectCourseTab(tab.dataset.courseId);
          },
        });
      } else {
        tabsEl.querySelectorAll(".materials-tab").forEach(btn => {
          btn.addEventListener("click", () => selectCourseTab(btn.dataset.courseId));
        });
      }

      tabsEl.addEventListener("scroll", updateTabsScrollFade, { passive: true });
      tabsEl.addEventListener("focusin", e => {
        const target = e && e.target;
        const tab = target && typeof target.closest === "function"
          ? target.closest(".materials-tab")
          : (target && target.classList && target.classList.contains("materials-tab") ? target : null);
        if (tab) scrollTabIntoView(tab);
      });

      if (typeof ResizeObserver === "function") {
        const ro = new ResizeObserver(() => updateTabsScrollFade());
        ro.observe(tabsEl);
      } else if (typeof window.addEventListener === "function") {
        window.addEventListener("resize", updateTabsScrollFade, { passive: true });
      }

      updateTabsScrollFade();
      if (typeof window.requestAnimationFrame === "function") {
        window.requestAnimationFrame(updateTabsScrollFade);
      }
    }

    function updateTabs() {
      if (!tabsEl) return;
      let activeBtn = null;
      tabsEl.querySelectorAll(".materials-tab").forEach(btn => {
        const selected = btn.dataset.courseId === activeCourseId;
        if (selected) activeBtn = btn;
        btn.classList.toggle("active", selected);
        btn.setAttribute("aria-selected", String(selected));
        btn.setAttribute("tabindex", selected ? "0" : "-1");
      });
      if (tablistController && activeBtn) {
        tablistController.setActiveTab(activeBtn);
      } else if (activeBtn && activeBtn.id) {
        panel.setAttribute("aria-labelledby", activeBtn.id);
      }
      updateTabsScrollFade();
    }

    function updateScopeUI() {
      const canRecursive = Boolean(treeData && treeData.courses);
      const loadedWithoutTree = !canRecursive && lastResult.status !== "idle" && lastResult.status !== "loading";
      if (loadedWithoutTree && searchScope !== "folder") {
        searchScope = "folder";
      }
      scopeToggleEl.querySelectorAll(".materials-scope-btn").forEach(btn => {
        const sc = btn.dataset.scope;
        const disabled = loadedWithoutTree && sc !== "folder";
        btn.disabled = disabled;
        const active = sc === searchScope;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-pressed", String(active));
      });
      if (searchScope === "all") {
        searchInput.placeholder = "搜索全部五个科目资料…";
      } else if (searchScope === "course") {
        searchInput.placeholder = "搜索本科全部文件夹…";
      } else {
        searchInput.placeholder = "筛选当前目录文件名…";
      }
    }

    function updateChapterPills() {
      if (mode !== "single" || !chapters.length || !activeChapterNum || !treeData) {
        chapterPillsEl.classList.add("hidden");
        chapterPillsEl.innerHTML = "";
        return;
      }
      const chObj = chapters.find(c => Number(c.chapter) === activeChapterNum);
      if (!chObj) {
        chapterPillsEl.classList.add("hidden");
        chapterPillsEl.innerHTML = "";
        return;
      }
      const courseConfig = courses[activeCourseId];
      const chLabel = formatChapterLabel(courseConfig, chObj);
      chapterPillsEl.classList.remove("hidden");
      chapterPillsEl.innerHTML = `
        <button type="button" class="materials-ch-pill ${chapterFilterEnabled ? "" : "active"}" data-ch-mode="all" aria-pressed="${String(!chapterFilterEnabled)}">全部章节</button>
        <button type="button" class="materials-ch-pill ${chapterFilterEnabled ? "active" : ""}" data-ch-mode="active" aria-pressed="${String(chapterFilterEnabled)}">${escapeHtml(chLabel)}</button>
      `;
      chapterPillsEl.querySelectorAll(".materials-ch-pill").forEach(btn => {
        btn.addEventListener("click", () => {
          chapterFilterEnabled = btn.dataset.chMode === "active";
          updateChapterPills();
          renderBody(resolveSource(activeCourseId, subPath));
        });
      });
    }

    function updateHeader(source) {
      if (!source) {
        titleEl.textContent = "暂未找到该科目";
        descEl.textContent = "";
        descEl.classList.add("hidden");
        return;
      }
      titleEl.textContent = source.courseName;
      descEl.textContent = source.description || "";
      descEl.classList.toggle("hidden", !source.description);
    }

    function updateBreadcrumbs(source) {
      breadcrumbsEl.innerHTML = "";
      if (!source) return;
      const parts = source.subPath ? source.subPath.split("/").filter(Boolean) : [];
      const rootLabel = source.basePath || source.courseName;

      if (parts.length === 0) {
        const span = document.createElement("span");
        span.className = "materials-crumb-current";
        span.setAttribute("aria-current", "location");
        span.textContent = rootLabel;
        breadcrumbsEl.appendChild(span);
        return;
      }

      const rootBtn = document.createElement("button");
      rootBtn.type = "button";
      rootBtn.className = "materials-crumb-btn";
      rootBtn.dataset.crumbPath = "";
      rootBtn.textContent = rootLabel;
      rootBtn.addEventListener("click", () => {
        chapterFilterEnabled = false;
        updateChapterPills();
        load(activeCourseId, "", { resetQuery: false });
      });
      breadcrumbsEl.appendChild(rootBtn);

      let accum = "";
      parts.forEach((seg, idx) => {
        const sep = document.createElement("span");
        sep.className = "materials-crumb-sep";
        sep.setAttribute("aria-hidden", "true");
        sep.textContent = "/";
        breadcrumbsEl.appendChild(sep);

        accum = accum ? `${accum}/${seg}` : seg;
        const target = accum;
        if (idx === parts.length - 1) {
          const cur = document.createElement("span");
          cur.className = "materials-crumb-current";
          cur.setAttribute("aria-current", "location");
          cur.textContent = seg;
          breadcrumbsEl.appendChild(cur);
        } else {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "materials-crumb-btn";
          btn.dataset.crumbPath = target;
          btn.textContent = seg;
          btn.addEventListener("click", () => {
            chapterFilterEnabled = false;
            updateChapterPills();
            load(activeCourseId, target, { resetQuery: false });
          });
          breadcrumbsEl.appendChild(btn);
        }
      });
    }

    let previewCloseTimer = null;
    let previewTriggerEl = null;

    function clearPreviewCloseTimer() {
      if (previewCloseTimer !== null) {
        clearTimeout(previewCloseTimer);
        previewCloseTimer = null;
      }
    }

    function openPreview(item, itemSource) {
      if (!item || item.type !== "file") return;
      const src = itemSource || resolveSource(item.courseId || activeCourseId, subPath);
      if (!src) return;
      clearPreviewCloseTimer();
      const activeEl = typeof document !== "undefined" ? document.activeElement : null;
      const isFocusableActiveEl = Boolean(
        activeEl && (typeof HTMLElement === "undefined" ? typeof activeEl.focus === "function" : activeEl instanceof HTMLElement)
      );
      if (isFocusableActiveEl && (typeof previewPane.contains !== "function" || !previewPane.contains(activeEl))) {
        previewTriggerEl = activeEl;
      }
      const urls = buildEntryUrls(src, item);
      selectedPreviewItem = { path: item.path, name: item.name };

      previewTitleEl.textContent = item.name;
      previewTitleEl.title = item.name;
      previewDlBtn.href = urls.proxyDownloadUrl || urls.rawUrl || urls.blobUrl;
      previewGhBtn.href = urls.blobUrl || urls.htmlUrl;

      previewPane.inert = false;
      if (typeof previewPane.removeAttribute === "function") previewPane.removeAttribute("aria-hidden");
      previewPane.classList.remove("hidden");
      previewBackdrop.classList.remove("hidden");
      container.classList.add("has-preview");
      container.closest(".materials-view")?.classList.add("has-preview");

      renderPreviewContent(previewBodyEl, item, urls, apiAvailable);
      renderBody(resolveSource(activeCourseId, subPath));
      announce(`正在预览 ${item.name}`);
    }

    function closePreview() {
      if (!selectedPreviewItem) return;
      selectedPreviewItem = null;
      const activeEl = typeof document !== "undefined" ? document.activeElement : null;
      const hadFocusInside = Boolean(
        activeEl
        && (typeof HTMLElement === "undefined" ? typeof activeEl.focus === "function" : activeEl instanceof HTMLElement)
        && typeof previewPane.contains === "function"
        && previewPane.contains(activeEl)
      );
      previewPane.classList.add("hidden");
      previewPane.inert = true;
      previewPane.setAttribute("aria-hidden", "true");
      previewBackdrop.classList.add("hidden");
      container.classList.remove("has-preview");
      container.closest(".materials-view")?.classList.remove("has-preview");
      renderBody(resolveSource(activeCourseId, subPath));
      if (hadFocusInside && previewTriggerEl && previewTriggerEl.isConnected) {
        previewTriggerEl.focus();
      }
      clearPreviewCloseTimer();
      const reducedMotion = typeof window !== "undefined"
        && typeof window.matchMedia === "function"
        && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (reducedMotion) {
        previewBodyEl.innerHTML = "";
      } else {
        previewCloseTimer = setTimeout(() => {
          previewCloseTimer = null;
          if (!selectedPreviewItem && previewPane.classList.contains("hidden")) {
            previewBodyEl.innerHTML = "";
          }
        }, 200);
      }
    }

    previewCloseBtn.addEventListener("click", closePreview);
    previewBackdrop.addEventListener("click", closePreview);
    previewPane.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closePreview();
      }
    });

    function renderCount(items, filtered, isRecursiveMode) {
      if (lastResult.status !== "ok") {
        countEl.textContent = "";
        return;
      }
      if (isRecursiveMode || chapterFilterEnabled) {
        countEl.textContent = filtered.length ? `共 ${filtered.length} 个文件` : "暂无匹配文件";
        return;
      }
      const totalDirs = items.filter(i => i.type === "dir").length;
      const totalFiles = items.filter(i => i.type === "file").length;
      if (totalDirs === 0 && totalFiles === 0) {
        countEl.textContent = "暂无文件";
        return;
      }
      const parts = [];
      if (totalDirs > 0) parts.push(`${totalDirs} 个文件夹`);
      if (totalFiles > 0) parts.push(`${totalFiles} 个文件`);
      const baseText = totalDirs > 0 ? parts.join(" · ") : `共 ${totalFiles} 个文件`;
      if (query.trim()) {
        countEl.textContent = `筛选 ${filtered.length} / ${items.length}`;
      } else {
        countEl.textContent = baseText;
      }
    }

    function renderBody(source) {
      abortActiveDownloads();
      bodyEl.innerHTML = "";
      searchClearBtn.classList.toggle("hidden", !query);

      if (!source) {
        countEl.textContent = "";
        bodyEl.innerHTML = `
          <div class="materials-state">
            <span class="materials-state-icon">${ICONS.warn}</span>
            <h3>暂未找到该科目的资料目录</h3>
            <p>当前科目的资料目录尚未开放，请稍后再试。</p>
          </div>
        `;
        return;
      }

      if (lastResult.status === "loading") {
        countEl.textContent = "加载中…";
        bodyEl.innerHTML = `
          <div class="materials-state materials-loading" role="status" aria-live="polite">
            <span class="materials-spinner" aria-hidden="true"></span>
            <p>正在加载资料目录…</p>
          </div>
        `;
        return;
      }

      if (lastResult.status === "rate_limited" || lastResult.status === "error") {
        countEl.textContent = "";
        const heading = lastResult.status === "rate_limited"
          ? "请求过于频繁，请稍后再试"
          : "目录加载失败";
        const box = document.createElement("div");
        box.className = "materials-state materials-error";
        box.setAttribute("role", "alert");
        box.innerHTML = `
          <span class="materials-state-icon">${ICONS.warn}</span>
          <h3>${escapeHtml(heading)}</h3>
          <p>${escapeHtml(lastResult.message || "请检查网络连接后点击重试。")}</p>
          <div class="materials-state-actions">
            <button type="button" class="materials-retry-btn">${ICONS.refresh}<span>重试</span></button>
          </div>
        `;
        box.querySelector(".materials-retry-btn")?.addEventListener("click", () => {
          load(activeCourseId, subPath, { force: true, notify: false });
        });
        bodyEl.appendChild(box);
        return;
      }

      const q = query.trim();
      const useRecursiveSearch = Boolean(
        treeData &&
        treeData.courses &&
        ((q && (searchScope === "course" || searchScope === "all")) || searchScope === "all"),
      );

      let items = Array.isArray(lastResult.items) ? lastResult.items : [];
      let filtered = items;

      if (chapterFilterEnabled && treeData && treeData.courses && treeData.courses[activeCourseId]) {
        const chObj = chapters.find(c => Number(c.chapter) === activeChapterNum);
        const courseEntries = treeData.courses[activeCourseId].entries || [];
        let matched = matchChapterFiles(courseEntries, chObj, courses[activeCourseId]);
        if (q) {
          const ql = q.toLowerCase();
          matched = matched.filter(item =>
            `${item.name} ${item.relPath || ""}`.toLowerCase().includes(ql),
          );
        }
        items = matched;
        filtered = matched;
      } else if (useRecursiveSearch) {
        filtered = searchTreeEntries(treeData, {
          scope: searchScope,
          courseId: activeCourseId,
          subPath,
          query: q,
        });
        items = filtered;
      } else {
        if (lastResult.status === "empty" || items.length === 0) {
          countEl.textContent = "暂无文件";
          const emptyHeading = subPath ? "当前文件夹暂无文件" : "该科目暂未上传资料";
          const emptyDesc = subPath
            ? "该文件夹中目前没有可下载的资料，可点击刷新或返回上一级目录。"
            : "相关课件与复习资料整理完成后将在此开放下载。";
          const box = document.createElement("div");
          box.className = "materials-state materials-empty";
          box.innerHTML = `
            <span class="materials-state-icon">${ICONS.inbox}</span>
            <h3>${escapeHtml(emptyHeading)}</h3>
            <p>${escapeHtml(emptyDesc)}</p>
            <div class="materials-state-actions">
              <button type="button" class="materials-retry-btn">${ICONS.refresh}<span>刷新</span></button>
            </div>
          `;
          box.querySelector(".materials-retry-btn")?.addEventListener("click", () => {
            load(activeCourseId, subPath, { force: true, notify: false });
          });
          bodyEl.appendChild(box);
          return;
        }
        const ql = q.toLowerCase();
        filtered = ql
          ? items.filter(item => item.name.toLowerCase().includes(ql))
          : items;
      }

      renderCount(items, filtered, useRecursiveSearch);

      if (filtered.length === 0) {
        const box = document.createElement("div");
        box.className = "materials-state materials-empty";
        const emptyMsg = chapterFilterEnabled
          ? "当前章节暂未匹配到配套资料，可切换“全部章节”查看本科全部文件。"
          : q
            ? `未找到包含“${escapeHtml(q)}”的文件或文件夹。`
            : "暂无可展示的文件。";
        box.innerHTML = `
          <span class="materials-state-icon">${ICONS.search}</span>
          <h3>没有匹配的文件</h3>
          <p>${emptyMsg}</p>
          <div class="materials-state-actions">
            ${q ? '<button type="button" class="materials-retry-btn materials-clear-filter-btn">清空筛选</button>' : ""}
            ${chapterFilterEnabled ? '<button type="button" class="materials-retry-btn materials-show-all-ch-btn">查看全部章节</button>' : ""}
          </div>
        `;
        box.querySelector(".materials-clear-filter-btn")?.addEventListener("click", () => {
          const hadQuery = Boolean(query.trim());
          query = "";
          searchInput.value = "";
          renderBody(source);
          if (hadQuery) announceFilterCleared();
          searchInput.focus();
        });
        box.querySelector(".materials-show-all-ch-btn")?.addEventListener("click", () => {
          chapterFilterEnabled = false;
          updateChapterPills();
          renderBody(source);
        });
        bodyEl.appendChild(box);
        return;
      }

      const list = document.createElement("ul");
      list.className = "materials-list";

      filtered.forEach(item => {
        const li = document.createElement("li");
        const itemCourseId = item.courseId || activeCourseId;
        const itemSource = itemCourseId === activeCourseId ? source : (resolveSource(itemCourseId, "") || source);
        const urls = buildEntryUrls(itemSource, item);
        const isSelected = Boolean(selectedPreviewItem && selectedPreviewItem.path === item.path);
        li.className = item.type === "dir"
          ? "materials-row is-dir"
          : `materials-row is-file${isSelected ? " is-selected" : ""}`;

        if (item.type === "dir") {
          const nextSub = subPath ? `${subPath}/${item.name}` : item.name;
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "materials-dir-btn";
          btn.dataset.dirPath = nextSub;
          btn.innerHTML = `
            <span class="materials-folder-icon" aria-hidden="true">${ICONS.folder}</span>
            <span class="materials-item-main">
              <span class="materials-item-name">${escapeHtml(item.name)}</span>
              <span class="materials-item-meta">文件夹</span>
            </span>
            <span class="materials-dir-chevron" aria-hidden="true">${ICONS.chevronRight}</span>
          `;
          btn.addEventListener("click", () => {
            load(activeCourseId, nextSub, { resetQuery: false });
          });
          li.appendChild(btn);
        } else {
          const badge = getFileBadge(item.name);
          const sizeText = formatBytes(item.size);
          const canInlinePreview = Boolean(urls.previewKind && urls.proxyUrl && apiAvailable);
          const capabilities = getFileCapabilities(item.name);
          const canExternalPreview = !canInlinePreview && Boolean(capabilities.canInlinePreview && urls.blobUrl);
          const downloadUrl = urls.proxyDownloadUrl || urls.rawUrl || urls.blobUrl;
          const folderSubtitle = item.dir ? item.dir.split("/").join(" / ") : "";
          const metaParts = [];
          if (folderSubtitle && (useRecursiveSearch || chapterFilterEnabled || searchScope !== "folder")) {
            metaParts.push(folderSubtitle);
          }
          metaParts.push(sizeText);
          const subjectTagHtml = searchScope === "all" && item.courseShortName
            ? `<span class="materials-subject-tag">${escapeHtml(item.courseShortName)}</span>`
            : "";

          const fileNameMarkup = canInlinePreview
            ? `<button type="button" class="materials-item-name materials-file-preview-trigger" title="在线预览文件">${escapeHtml(item.name)}</button>`
            : canExternalPreview
              ? `<a class="materials-item-name materials-file-link" href="${escapeHtml(urls.blobUrl)}" target="_blank" rel="noopener noreferrer" title="在线查看文件">${escapeHtml(item.name)}</a>`
              : `<button type="button" class="materials-item-name materials-file-link materials-file-dl-trigger" title="下载文件">${escapeHtml(item.name)}</button>`;

          const previewActionMarkup = canInlinePreview
            ? `<button type="button" class="materials-preview-btn${isSelected ? " active" : ""}" aria-label="预览 ${escapeHtml(item.name)}">${ICONS.eye}<span>预览</span></button>`
            : canExternalPreview
              ? `<a class="materials-gh-btn" href="${escapeHtml(urls.blobUrl)}" target="_blank" rel="noopener noreferrer" title="在线查看文件" aria-label="在线查看 ${escapeHtml(item.name)}">${ICONS.external}<span>在线查看</span></a>`
              : "";

          li.innerHTML = `
            <div class="materials-file-main">
              <div class="materials-file-info">
                <span class="materials-badge materials-badge-${escapeHtml(badge.category)}">${escapeHtml(badge.label)}</span>
                <div class="materials-item-main">
                  ${fileNameMarkup}
                  <span class="materials-item-meta">${subjectTagHtml}${escapeHtml(metaParts.join(" · "))}</span>
                </div>
              </div>
              <div class="materials-row-actions">
                ${previewActionMarkup}
                <button type="button" class="materials-dl-btn" aria-label="下载 ${escapeHtml(item.name)}">${ICONS.download}<span>下载</span></button>
              </div>
            </div>
          `;

          if (canInlinePreview) {
            const triggerBtn = li.querySelector(".materials-file-preview-trigger");
            const previewBtn = li.querySelector(".materials-preview-btn");
            const onPreview = () => openPreview(item, itemSource);
            triggerBtn?.addEventListener("click", onPreview);
            previewBtn?.addEventListener("click", onPreview);
          }

          const dlBtn = li.querySelector(".materials-dl-btn");
          const triggerDownload = () => {
            downloadFileViaBlob(downloadUrl, item.name, dlBtn, {
              size: item.size,
              row: li,
              directUrl: downloadUrl,
              activeControllers: activeDownloadControllers,
            });
          };
          if (dlBtn) {
            dlBtn.addEventListener("click", triggerDownload);
          }
          const dlTrigger = li.querySelector(".materials-file-dl-trigger");
          if (dlTrigger) {
            dlTrigger.addEventListener("click", triggerDownload);
          }
        }
        list.appendChild(li);
      });

      bodyEl.appendChild(list);
    }

    function getFilteredItems(items, rawQuery) {
      const q = String(rawQuery || "").trim().toLowerCase();
      return q ? items.filter(item => item.name.toLowerCase().includes(q)) : items;
    }

    function buildFilterClearedMessage(items) {
      return items.length > 0
        ? `已清空筛选，当前目录共 ${items.length} 项`
        : "已清空筛选，当前目录暂无文件";
    }

    function announceFilterStatus(prevTrimmed) {
      if (lastResult.status !== "ok") {
        cancelDebouncedAnnouncement(FILTER_ANNOUNCE_KEY);
        return;
      }
      const items = Array.isArray(lastResult.items) ? lastResult.items : [];
      if (items.length === 0) {
        cancelDebouncedAnnouncement(FILTER_ANNOUNCE_KEY);
        return;
      }
      const trimmed = query.trim();
      if (!trimmed) {
        if (prevTrimmed) {
          announceDebounced(FILTER_ANNOUNCE_KEY, buildFilterClearedMessage(items), FILTER_ANNOUNCE_DELAY_MS);
        } else {
          cancelDebouncedAnnouncement(FILTER_ANNOUNCE_KEY);
        }
        return;
      }
      const filtered = getFilteredItems(items, trimmed);
      const msg = filtered.length > 0
        ? `筛选出 ${filtered.length} 项，共 ${items.length} 项`
        : `没有匹配的文件，当前目录共 ${items.length} 项`;
      announceDebounced(FILTER_ANNOUNCE_KEY, msg, FILTER_ANNOUNCE_DELAY_MS);
    }

    function announceFilterCleared() {
      cancelDebouncedAnnouncement(FILTER_ANNOUNCE_KEY);
      if (lastResult.status !== "ok") return;
      const items = Array.isArray(lastResult.items) ? lastResult.items : [];
      if (items.length === 0) return;
      announce(buildFilterClearedMessage(items));
    }

    async function load(nextCourseId, nextSubPath = "", opts = {}) {
      const targetCourseId = nextCourseId && courses[nextCourseId] ? nextCourseId : activeCourseId;
      const safeSub = normalizeRelPath(nextSubPath);
      if (safeSub === null) return;
      cancelDebouncedAnnouncement(FILTER_ANNOUNCE_KEY);

      if (pendingFocusRestore) {
        pendingFocusRestore.cancel?.();
        pendingFocusRestore = null;
      }
      const restoreFocus = window.FocusManager && typeof window.FocusManager.captureFocus === "function"
        ? window.FocusManager.captureFocus(panel, {
            preferFallbackFirst: true,
            fallback: [
              () => (typeof window.FocusManager.getFirstFocusableElement === "function"
                ? window.FocusManager.getFirstFocusableElement(bodyEl)
                : (window.FocusManager.getFocusableElements(bodyEl)[0] || null)),
              () => {
                const crumbs = breadcrumbsEl.querySelectorAll(".materials-crumb-btn");
                return crumbs.length ? crumbs[crumbs.length - 1] : null;
              },
              () => bodyEl,
            ],
          })
        : null;
      pendingFocusRestore = restoreFocus;

      activeCourseId = targetCourseId;
      subPath = safeSub;
      if (opts.resetQuery) {
        query = "";
        searchInput.value = "";
      }
      if (opts.notify !== false) {
        onNavigate?.({ courseId: activeCourseId, subPath });
      }

      const source = resolveSource(activeCourseId, subPath);
      updateTabs();
      updateHeader(source);
      updateBreadcrumbs(source);

      if (!source) {
        lastResult = { status: "error", items: [], message: "当前科目暂未开放资料目录，请稍后再试。" };
        renderBody(null);
        if (pendingFocusRestore === restoreFocus) pendingFocusRestore = null;
        restoreFocus?.();
        return;
      }

      const token = ++requestToken;
      lastResult = { status: "loading", items: [] };
      setRefreshBusy(true);
      renderBody(source);

      let res = null;
      if (usesDefaultMaterialsRepo(source) && !isFileProtocol()) {
        const treeRes = await fetchTreeIndex({ force: Boolean(opts.force) });
        if (token !== requestToken) {
          restoreFocus?.cancel?.();
          return;
        }
        if (treeRes.status === "ok" && treeRes.data) {
          treeData = treeRes.data;
          apiAvailable = true;
          const dirItems = getDirectoryItemsFromTree(treeData, activeCourseId, subPath);
          if (dirItems !== null) {
            res = dirItems.length > 0
              ? { status: "ok", items: dirItems, cached: treeRes.cached }
              : { status: "empty", items: [] };
          }
        } else if (treeRes.status === "rate_limited") {
          res = { status: "rate_limited", items: [], message: treeRes.message };
        } else {
          apiAvailable = false;
        }
      }

      // Automatic fallback to GitHub Contents API when Pages Function is unavailable
      if (!res) {
        res = await fetchDirectory(source, { force: Boolean(opts.force) });
        if (token !== requestToken) {
          restoreFocus?.cancel?.();
          return;
        }
      }

      setRefreshBusy(false);
      lastResult = res;
      updateScopeUI();
      updateChapterPills();
      renderBody(source);
      if (pendingFocusRestore === restoreFocus) pendingFocusRestore = null;
      restoreFocus?.();

      if (res.status === "ok") {
        announce(`${source.courseName} 资料已加载，共 ${res.items.length} 项`);
      } else if (res.status === "empty") {
        announce(`${source.courseName} 暂未上传资料`);
      } else if (res.status === "rate_limited") {
        announce("当前请求已达限额，请稍后重试");
      } else {
        announce("资料目录加载失败");
      }
    }

    refreshBtn.addEventListener("click", () => {
      if (isLoading || refreshBtn.getAttribute("aria-disabled") === "true") return;
      load(activeCourseId, subPath, { force: true, notify: false });
    });

    scopeToggleEl.querySelectorAll(".materials-scope-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        if (btn.disabled) return;
        const nextScope = btn.dataset.scope;
        if (nextScope === searchScope) return;
        searchScope = nextScope;
        if (searchScope === "all") {
          chapterFilterEnabled = false;
          updateChapterPills();
        }
        updateScopeUI();
        if (lastResult.status === "ok" || lastResult.status === "empty") {
          renderBody(resolveSource(activeCourseId, subPath));
        }
      });
    });

    searchInput.addEventListener("input", () => {
      const prevTrimmed = query.trim();
      query = searchInput.value;
      const source = resolveSource(activeCourseId, subPath);
      if (lastResult.status === "ok" || lastResult.status === "empty") {
        renderBody(source);
        announceFilterStatus(prevTrimmed);
      } else {
        cancelDebouncedAnnouncement(FILTER_ANNOUNCE_KEY);
        searchClearBtn.classList.toggle("hidden", !query);
      }
    });

    searchClearBtn.addEventListener("click", () => {
      const hadQuery = Boolean(query.trim());
      query = "";
      searchInput.value = "";
      const source = resolveSource(activeCourseId, subPath);
      if (lastResult.status === "ok" || lastResult.status === "empty") {
        renderBody(source);
        if (hadQuery) announceFilterCleared();
      } else {
        cancelDebouncedAnnouncement(FILTER_ANNOUNCE_KEY);
        searchClearBtn.classList.add("hidden");
      }
      searchInput.focus();
    });

    updateTabs();
    updateScopeUI();
    updateHeader(resolveSource(activeCourseId, subPath));
    updateBreadcrumbs(resolveSource(activeCourseId, subPath));

    return {
      load,
      getActiveCourseId: () => activeCourseId,
      getSubPath: () => subPath,
      setActiveChapter(chNum, { enableFilter = false } = {}) {
        activeChapterNum = Number(chNum) > 0 ? Number(chNum) : 0;
        if (!activeChapterNum) {
          chapterFilterEnabled = false;
        } else if (enableFilter) {
          chapterFilterEnabled = true;
        }
        updateChapterPills();
        if (lastResult.status === "ok" || lastResult.status === "empty") {
          renderBody(resolveSource(activeCourseId, subPath));
        }
      },
      closePreview,
    };
  }

  /* Chapter-linked materials lookup (uses cached tree index; 0 extra calls per chapter switch). */
  async function getChapterMaterials(courseId, chapter) {
    const courses = window.QuizCourses || {};
    const courseConfig = courses[courseId];
    const source = resolveSource(courseId, "");
    if (!courseConfig || !source || !chapter) {
      return { files: [], source, apiAvailable: false };
    }
    const treeRes = await fetchTreeIndex();
    if (treeRes.status !== "ok" || !treeRes.data || !treeRes.data.courses?.[courseId]) {
      return { files: [], source, apiAvailable: false };
    }
    const entries = treeRes.data.courses[courseId].entries || [];
    const files = matchChapterFiles(entries, chapter, courseConfig);
    return { files, source, apiAvailable: true };
  }

  /* Slide-over Chapter Materials Drawer that preserves quiz state. */
  let activeDrawerEl = null;

  function closeChapterDrawer({ restoreFocus = true } = {}) {
    if (!activeDrawerEl) return;
    const drawer = activeDrawerEl;
    activeDrawerEl = null;
    const backdrop = drawer._backdrop;
    const triggerEl = drawer._triggerEl;
    if (drawer._onKeydown) {
      document.removeEventListener("keydown", drawer._onKeydown);
    }
    window.FocusManager?.setOverlayDrawerState?.(drawer, false, { restoreFocus });
    drawer.remove();
    backdrop?.remove();
    if (restoreFocus && triggerEl instanceof HTMLElement && triggerEl.isConnected) {
      triggerEl.focus({ preventScroll: true });
    }
  }

  async function openChapterDrawer({ courseId, chapter, triggerEl = null, onOpenAllMaterials = null } = {}) {
    closeChapterDrawer({ restoreFocus: false });

    const courses = window.QuizCourses || {};
    const courseConfig = courses[courseId];
    const chLabel = formatChapterLabel(courseConfig, chapter) || "本章资料";

    const backdrop = document.createElement("div");
    backdrop.className = "ch-materials-backdrop";
    backdrop.addEventListener("click", () => closeChapterDrawer({ restoreFocus: true }));

    const drawer = document.createElement("aside");
    drawer.className = "ch-materials-drawer";
    drawer.setAttribute("role", "dialog");
    drawer.setAttribute("aria-modal", "true");
    drawer.setAttribute("aria-label", `${chLabel} 配套资料`);
    drawer._backdrop = backdrop;
    drawer._triggerEl = triggerEl;

    drawer.innerHTML = `
      <div class="ch-materials-drawer-head">
        <div class="ch-materials-drawer-titles">
          <h2>本章资料</h2>
          <p class="ch-materials-drawer-sub">${escapeHtml(chLabel)}</p>
        </div>
        <div class="ch-materials-drawer-head-actions">
          ${typeof onOpenAllMaterials === "function"
            ? '<button type="button" class="materials-gh-btn ch-materials-all-btn">全部资料</button>'
            : ""}
          <button type="button" class="materials-preview-close-btn ch-materials-close-btn" aria-label="关闭本章资料" title="关闭">${ICONS.clear}</button>
        </div>
      </div>
      <div class="ch-materials-drawer-split">
        <div class="ch-materials-drawer-list-col">
          <div class="materials-state materials-loading" role="status" aria-live="polite">
            <span class="materials-spinner" aria-hidden="true"></span>
            <p>正在加载本章配套资料…</p>
          </div>
        </div>
        <div class="ch-materials-drawer-preview-col hidden">
          <div class="materials-preview-head">
            <button type="button" class="ch-materials-back-btn" aria-label="返回文件列表">${ICONS.back}<span>返回</span></button>
            <h3 class="materials-preview-title"></h3>
            <div class="materials-preview-actions">
              <a class="materials-preview-dl-btn" href="#" target="_blank" rel="noopener noreferrer">直链下载</a>
              <a class="materials-preview-gh-btn" href="#" target="_blank" rel="noopener noreferrer">GitHub</a>
            </div>
          </div>
          <div class="materials-preview-body"></div>
        </div>
      </div>
    `;

    const onKeydown = e => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeChapterDrawer({ restoreFocus: true });
      }
    };
    drawer._onKeydown = onKeydown;
    document.addEventListener("keydown", onKeydown);

    document.body.appendChild(backdrop);
    document.body.appendChild(drawer);
    activeDrawerEl = drawer;

    drawer.querySelector(".ch-materials-close-btn")?.addEventListener("click", () => {
      closeChapterDrawer({ restoreFocus: true });
    });
    drawer.querySelector(".ch-materials-all-btn")?.addEventListener("click", () => {
      closeChapterDrawer({ restoreFocus: false });
      onOpenAllMaterials?.();
    });

    window.FocusManager?.setOverlayDrawerState?.(drawer, true, {
      trigger: triggerEl,
      backdrop,
      label: `${chLabel} 配套资料`,
      onClose: () => closeChapterDrawer({ restoreFocus: true }),
    });

    const listCol = drawer.querySelector(".ch-materials-drawer-list-col");
    const previewCol = drawer.querySelector(".ch-materials-drawer-preview-col");
    const previewTitleEl = previewCol.querySelector(".materials-preview-title");
    const previewDlBtn = previewCol.querySelector(".materials-preview-dl-btn");
    const previewGhBtn = previewCol.querySelector(".materials-preview-gh-btn");
    const previewBodyEl = previewCol.querySelector(".materials-preview-body");
    const backBtn = previewCol.querySelector(".ch-materials-back-btn");

    backBtn?.addEventListener("click", () => {
      drawer.classList.remove("mobile-preview-active");
    });

    const { files, source, apiAvailable } = await getChapterMaterials(courseId, chapter);
    if (activeDrawerEl !== drawer) return;

    if (!files.length) {
      listCol.innerHTML = `
        <div class="materials-state materials-empty">
          <span class="materials-state-icon">${ICONS.inbox}</span>
          <h3>本章暂无匹配资料</h3>
          <p>可在“资料下载”中查看本科全部文件夹。</p>
        </div>
      `;
      return;
    }

    let selectedPath = "";

    function selectFile(file) {
      const urls = buildEntryUrls(source, file);
      selectedPath = file.path;
      listCol.querySelectorAll(".materials-row").forEach(row => {
        row.classList.toggle("is-selected", row.dataset.filePath === selectedPath);
      });
      previewCol.classList.remove("hidden");
      drawer.classList.add("has-preview", "mobile-preview-active");
      previewTitleEl.textContent = file.name;
      previewTitleEl.title = file.name;
      previewDlBtn.href = urls.proxyDownloadUrl || urls.rawUrl || urls.blobUrl;
      previewGhBtn.href = urls.blobUrl || urls.htmlUrl;
      renderPreviewContent(previewBodyEl, file, urls, apiAvailable);
    }

    const list = document.createElement("ul");
    list.className = "materials-list";

    files.forEach(file => {
      const urls = buildEntryUrls(source, file);
      const badge = getFileBadge(file.name);
      const canInlinePreview = Boolean(urls.previewKind && urls.proxyUrl && apiAvailable);
      const downloadUrl = urls.proxyDownloadUrl || urls.rawUrl || urls.blobUrl;
      const metaParts = [];
      if (file.dir) metaParts.push(file.dir.split("/").join(" / "));
      metaParts.push(formatBytes(file.size));

      const li = document.createElement("li");
      li.className = "materials-row is-file";
      li.dataset.filePath = file.path;
      li.innerHTML = `
        <div class="materials-file-main">
          <div class="materials-file-info">
            <span class="materials-badge materials-badge-${escapeHtml(badge.category)}">${escapeHtml(badge.label)}</span>
            <div class="materials-item-main">
              ${canInlinePreview
                ? `<button type="button" class="materials-item-name materials-file-preview-trigger">${escapeHtml(file.name)}</button>`
                : `<button type="button" class="materials-item-name materials-file-link materials-file-dl-trigger" title="下载文件">${escapeHtml(file.name)}</button>`}
              <span class="materials-item-meta">${escapeHtml(metaParts.join(" · "))}</span>
            </div>
          </div>
          <div class="materials-row-actions">
            ${canInlinePreview
              ? `<button type="button" class="materials-preview-btn" aria-label="预览 ${escapeHtml(file.name)}">${ICONS.eye}<span>预览</span></button>`
              : ""}
            <button type="button" class="materials-dl-btn" aria-label="下载 ${escapeHtml(file.name)}">${ICONS.download}<span>下载</span></button>
          </div>
        </div>
      `;

      if (canInlinePreview) {
        li.querySelector(".materials-file-preview-trigger")?.addEventListener("click", () => selectFile(file));
        li.querySelector(".materials-preview-btn")?.addEventListener("click", () => selectFile(file));
      }
      const dlBtn = li.querySelector(".materials-dl-btn");
      const triggerDownload = () => {
        downloadFileViaBlob(downloadUrl, file.name, dlBtn, {
          size: file.size,
          row: li,
          directUrl: downloadUrl,
        });
      };
      dlBtn?.addEventListener("click", triggerDownload);
      li.querySelector(".materials-file-dl-trigger")?.addEventListener("click", triggerDownload);
      list.appendChild(li);
    });

    listCol.innerHTML = "";
    listCol.appendChild(list);

    // On wide viewports, auto-preview the first previewable file for instant study access
    const firstPreviewable = files.find(f => getPreviewKind(f.name) && apiAvailable);
    if (firstPreviewable && window.innerWidth >= 960) {
      selectFile(firstPreviewable);
      drawer.classList.remove("mobile-preview-active");
    }
  }

  window.QuizMaterials = {
    createBrowser,
    resolveSource,
    fetchDirectory,
    fetchTreeIndex,
    getChapterMaterials,
    openChapterDrawer,
    closeChapterDrawer,
    clearCache,
    _internals: {
      normalizeRelPath,
      encodeGitHubPath,
      parseGitHubTreeUrl,
      buildEntryUrls,
      buildProxyFileUrl,
      filterAndSortEntries,
      formatBytes,
      getFileExtension,
      getFileCapabilities,
      getFileBadge,
      getPreviewKind,
      renderMarkdownSafe,
      matchChapterFiles,
      searchTreeEntries,
      toChineseNumeral,
      escapeHtml,
      isSafeGitHubHostUrl,
      BLOB_STREAM_MAX_BYTES,
      downloadFileViaBlob,
      CACHE_TTL_MS,
      CACHE_PREFIX,
    },
  };
})();
