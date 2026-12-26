/* Shared GitHub-backed materials browser for the portal Download Center and course quiz pages. */
(function () {
  "use strict";

  const CACHE_PREFIX = "med_quiz_materials_v1:";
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
  let browserInstanceSeq = 0;

  const ICONS = {
    folder:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
    chevronRight:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>',
    download:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    external:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>',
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

    return {
      rawUrl,
      blobUrl: isDir ? "" : htmlUrl,
      htmlUrl,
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
    if (["md", "markdown"].includes(ext)) return { label: "MD", category: "other" };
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

  function clearCache() {
    memoryCache.clear();
    try {
      if (!window.sessionStorage) return;
      const toRemove = [];
      for (let i = 0; i < window.sessionStorage.length; i += 1) {
        const k = window.sessionStorage.key(i);
        if (k && k.startsWith(CACHE_PREFIX)) toRemove.push(k);
      }
      toRemove.forEach(k => window.sessionStorage.removeItem(k));
    } catch {
      // ignore storage errors
    }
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
        if (labelEl) labelEl.textContent = prevLabel || "下载";
      }
      if (dlTriggerEl) {
        dlTriggerEl.disabled = false;
      }
      if (focusWasOnCancel && btn && btn.isConnected) {
        btn.focus();
      }
    }
  }

  function createBrowser(container, options = {}) {
    if (!container) return null;
    const courses = window.QuizCourses || {};
    const courseIds = Object.keys(courses);
    const mode = options.mode === "hub" ? "hub" : "single";
    const onCourseChange = typeof options.onCourseChange === "function" ? options.onCourseChange : null;
    const onNavigate = typeof options.onNavigate === "function" ? options.onNavigate : null;

    let activeCourseId = options.courseId && courses[options.courseId]
      ? options.courseId
      : (courseIds[0] || "");
    let subPath = "";
    let query = "";
    let lastResult = { status: "idle", items: [] };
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
        <p class="materials-hub-sub">按学科浏览和下载各科课件、讲义与复习资料。</p>
      `;
      container.appendChild(heading);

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
      container.appendChild(tabsEl);
    } else {
      const heading = document.createElement("div");
      heading.className = "materials-hub-head materials-single-head";
      heading.innerHTML = `<h1>资料下载</h1>`;
      container.appendChild(heading);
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
          <span class="materials-count"></span>
        </div>
        <div class="materials-search-wrap">
          <span class="materials-search-icon" aria-hidden="true">${ICONS.search}</span>
          <input type="search" class="materials-search-input" placeholder="筛选当前目录文件名…" aria-label="筛选当前目录文件名" autocomplete="off" />
          <button type="button" class="materials-search-clear hidden" aria-label="清空筛选" title="清空筛选">${ICONS.clear}</button>
        </div>
      </div>
      <div class="materials-body"></div>
    `;
    container.appendChild(panel);

    const titleEl = panel.querySelector(".materials-course-title");
    const descEl = panel.querySelector(".materials-course-desc");
    const refreshBtn = panel.querySelector(".materials-refresh-btn");
    const breadcrumbsEl = panel.querySelector(".materials-breadcrumbs");
    const countEl = panel.querySelector(".materials-count");
    const searchInput = panel.querySelector(".materials-search-input");
    const searchClearBtn = panel.querySelector(".materials-search-clear");
    const bodyEl = panel.querySelector(".materials-body");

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
      load(id, "", { resetQuery: true });
      onCourseChange?.(id);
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
      const rootLabel = source.courseName || source.basePath;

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
      rootBtn.addEventListener("click", () => load(activeCourseId, "", { resetQuery: true }));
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
          btn.addEventListener("click", () => load(activeCourseId, target, { resetQuery: true }));
          breadcrumbsEl.appendChild(btn);
        }
      });
    }

    function renderCount(source, items, filtered) {
      if (lastResult.status !== "ok") {
        countEl.textContent = "";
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

      const items = Array.isArray(lastResult.items) ? lastResult.items : [];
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

      const q = query.trim().toLowerCase();
      const filtered = q
        ? items.filter(item => item.name.toLowerCase().includes(q))
        : items;

      renderCount(source, items, filtered);

      if (filtered.length === 0) {
        const box = document.createElement("div");
        box.className = "materials-state materials-empty";
        box.innerHTML = `
          <span class="materials-state-icon">${ICONS.search}</span>
          <h3>没有匹配的文件</h3>
          <p>当前目录中未找到包含“${escapeHtml(query.trim())}”的文件或文件夹。</p>
          <div class="materials-state-actions">
            <button type="button" class="materials-retry-btn materials-clear-filter-btn">清空筛选</button>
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
        bodyEl.appendChild(box);
        return;
      }

      const list = document.createElement("ul");
      list.className = "materials-list";

      filtered.forEach(item => {
        const li = document.createElement("li");
        li.className = item.type === "dir" ? "materials-row is-dir" : "materials-row is-file";
        const urls = buildEntryUrls(source, item);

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
            load(activeCourseId, nextSub, { resetQuery: true });
          });
          li.appendChild(btn);
        } else {
          const badge = getFileBadge(item.name);
          const sizeText = formatBytes(item.size);
          const capabilities = getFileCapabilities(item.name);
          const downloadUrl = urls.rawUrl || urls.blobUrl;
          const canPreview = Boolean(capabilities.canInlinePreview && urls.blobUrl);
          const previewUrl = canPreview ? urls.blobUrl : "";

          const fileNameMarkup = canPreview
            ? `<a class="materials-item-name materials-file-link" href="${escapeHtml(previewUrl)}" target="_blank" rel="noopener noreferrer" title="在线查看文件">${escapeHtml(item.name)}</a>`
            : `<button type="button" class="materials-item-name materials-file-link materials-file-dl-trigger" title="下载文件">${escapeHtml(item.name)}</button>`;

          const previewActionMarkup = canPreview
            ? `<a class="materials-gh-btn" href="${escapeHtml(previewUrl)}" target="_blank" rel="noopener noreferrer" title="在线查看文件" aria-label="在线查看 ${escapeHtml(item.name)}">${ICONS.external}<span>在线查看</span></a>`
            : "";

          li.innerHTML = `
            <div class="materials-file-main">
              <div class="materials-file-info">
                <span class="materials-badge materials-badge-${escapeHtml(badge.category)}">${escapeHtml(badge.label)}</span>
                <div class="materials-item-main">
                  ${fileNameMarkup}
                  <span class="materials-item-meta">${escapeHtml(sizeText)}</span>
                </div>
              </div>
              <div class="materials-row-actions">
                <button type="button" class="materials-dl-btn" aria-label="下载 ${escapeHtml(item.name)}">${ICONS.download}<span>下载</span></button>
                ${previewActionMarkup}
              </div>
            </div>
          `;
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

      const res = await fetchDirectory(source, { force: Boolean(opts.force) });
      if (token !== requestToken) {
        restoreFocus?.cancel?.();
        return;
      }

      setRefreshBusy(false);
      lastResult = res;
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

    searchInput.addEventListener("input", () => {
      const prevTrimmed = query.trim();
      query = searchInput.value;
      const source = resolveSource(activeCourseId, subPath);
      if (lastResult.status === "ok") {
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
      if (lastResult.status === "ok") {
        renderBody(source);
        if (hadQuery) announceFilterCleared();
      } else {
        cancelDebouncedAnnouncement(FILTER_ANNOUNCE_KEY);
        searchClearBtn.classList.add("hidden");
      }
      searchInput.focus();
    });

    updateTabs();
    updateHeader(resolveSource(activeCourseId, subPath));
    updateBreadcrumbs(resolveSource(activeCourseId, subPath));

    return {
      load,
      getActiveCourseId: () => activeCourseId,
      getSubPath: () => subPath,
    };
  }

  window.QuizMaterials = {
    createBrowser,
    resolveSource,
    fetchDirectory,
    clearCache,
    _internals: {
      normalizeRelPath,
      encodeGitHubPath,
      parseGitHubTreeUrl,
      buildEntryUrls,
      filterAndSortEntries,
      formatBytes,
      getFileExtension,
      getFileCapabilities,
      getFileBadge,
      escapeHtml,
      isSafeGitHubHostUrl,
      BLOB_STREAM_MAX_BYTES,
      downloadFileViaBlob,
      CACHE_TTL_MS,
      CACHE_PREFIX,
    },
  };
})();
