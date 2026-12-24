/* Shared PWA Service Worker registration, update prompt, and per-course Offline Cache Manager.
 * - On file://: skips SW registration and hides hosted-only offline cache controls.
 * - On http(s): registers /sw.js, detects SW updates cleanly without breaking active sessions,
 *   and powers the #portalOfflineModal manager on index.html.
 */
(function () {
  "use strict";

  const IS_HOSTED = location.protocol === "http:" || location.protocol === "https:";
  const COURSE_CACHE_PREFIX = "medquiz-course-";
  const META_FILENAME = "__offline_meta__.json";
  const CONCURRENCY = 4;

  const COURSE_ASSET_SPEC = {
    biochem: {
      base: "",
      entryPages: ["biochem.html"],
      extraAssets: ["assets/fig15_1.png", "assets/fig17_2.png"],
      approxChapters: 27,
      approxBytes: 2450000,
    },
    histology: {
      base: "histology/",
      entryPages: [
        "histology/subject.html",
        "histology/index.html",
        "histology/microscopy/index.html",
      ],
      extraAssets: [
        "histology/subject-theme.js",
        "histology/microscopy/microscopy.css",
        "histology/microscopy/microscopy.js",
        "histology/microscopy/light.js",
        "histology/microscopy/electron.js",
      ],
      approxChapters: 28,
      approxBytes: 1003520,
    },
    immunology: {
      base: "immunology/",
      entryPages: ["immunology/index.html", "immunology/"],
      extraAssets: [],
      approxChapters: 23,
      approxBytes: 647168,
    },
    mayuan: {
      base: "mayuan/",
      entryPages: ["mayuan/index.html", "mayuan/"],
      extraAssets: [],
      approxChapters: 9,
      approxBytes: 167936,
    },
    anatomy: {
      base: "anatomy/",
      entryPages: ["anatomy/index.html", "anatomy/"],
      extraAssets: [],
      approxChapters: 21,
      approxBytes: 851968,
    },
  };

  function resolveRootUrl() {
    const script = document.currentScript;
    if (script && script.src) {
      try {
        return new URL("./", script.src).href;
      } catch {}
    }
    return location.origin + "/";
  }

  const SITE_ROOT = IS_HOSTED ? resolveRootUrl() : "";

  function toSiteUrl(relPath) {
    return new URL(relPath, SITE_ROOT).href;
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function versionedUrl(url, dataVersion) {
    if (!dataVersion) return url;
    return url + (url.includes("?") ? "&" : "?") + "v=" + encodeURIComponent(dataVersion);
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return "0 B";
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  // ---- Service Worker Registration & Clean Update Prompt ----
  let waitingWorker = null;
  let updateBannerEl = null;
  let reloadingForSw = false;

  function showUpdateBanner(worker) {
    if (!worker || !document.body) return;
    waitingWorker = worker;
    if (updateBannerEl && updateBannerEl.isConnected) return;

    const banner = document.createElement("div");
    banner.id = "swUpdateBanner";
    banner.className = "sw-update-banner";
    banner.setAttribute("role", "status");
    banner.setAttribute("aria-live", "polite");

    const text = document.createElement("span");
    text.className = "sw-update-text";
    text.textContent = "发现新版本，刷新后生效（本地学习记录不会丢失）";

    const actions = document.createElement("div");
    actions.className = "sw-update-actions";

    const btnNow = document.createElement("button");
    btnNow.type = "button";
    btnNow.className = "btn-primary sw-update-btn";
    btnNow.textContent = "立即更新";
    btnNow.addEventListener("click", () => {
      btnNow.disabled = true;
      btnNow.textContent = "更新中…";
      if (waitingWorker) {
        waitingWorker.postMessage({ type: "SKIP_WAITING" });
      } else {
        location.reload();
      }
    });

    const btnLater = document.createElement("button");
    btnLater.type = "button";
    btnLater.className = "btn-secondary sw-update-btn";
    btnLater.textContent = "稍后";
    btnLater.addEventListener("click", () => {
      banner.remove();
      updateBannerEl = null;
    });

    actions.append(btnLater, btnNow);
    banner.append(text, actions);
    document.body.appendChild(banner);
    updateBannerEl = banner;
  }

  function registerServiceWorker() {
    if (!IS_HOSTED || !("serviceWorker" in navigator)) return;

    const swUrl = new URL("sw.js", SITE_ROOT);
    const scopeUrl = new URL("./", SITE_ROOT);

    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (reloadingForSw) return;
      reloadingForSw = true;
      location.reload();
    });

    const doRegister = () => {
      navigator.serviceWorker
        .register(swUrl.href, { scope: scopeUrl.pathname })
        .then(reg => {
          if (reg.waiting && navigator.serviceWorker.controller) {
            showUpdateBanner(reg.waiting);
          }
          reg.addEventListener("updatefound", () => {
            const installing = reg.installing;
            if (!installing) return;
            installing.addEventListener("statechange", () => {
              if (installing.state === "installed" && navigator.serviceWorker.controller) {
                showUpdateBanner(installing);
              }
            });
          });
        })
        .catch(() => {
          // Ignore registration errors in restricted browser contexts
        });
    };

    if (document.readyState === "complete") {
      doRegister();
    } else {
      window.addEventListener("load", doRegister, { once: true });
    }
  }

  // ---- Portal Offline Cache Manager ----
  function hideHostedOfflineUi() {
    const triggerBtn = document.getElementById("btnPortalOffline");
    if (triggerBtn) triggerBtn.classList.add("hidden");
    document.querySelectorAll(".offline-ready-badge").forEach(el => {
      el.classList.add("hidden");
    });
  }

  function buildCourseList() {
    const registry = window.QuizCourses || {};
    return Object.entries(registry).map(([key, cfg]) => {
      const spec = COURSE_ASSET_SPEC[key] || {
        base: `${key}/`,
        entryPages: [cfg.portalEntry || `${key}/index.html`],
        extraAssets: [],
        approxChapters: 0,
        approxBytes: 0,
      };
      return {
        key,
        pfx: cfg.portalPrefix || key,
        title: cfg.portalTitle || cfg.name || key,
        shortName: cfg.name || cfg.portalTitle || key,
        totalQuestions: Number(cfg.totalQuestions) || 0,
        dataVersion: cfg.dataVersion || "",
        base: spec.base,
        entryPages: spec.entryPages,
        extraAssets: spec.extraAssets,
        approxChapters: spec.approxChapters,
        approxBytes: spec.approxBytes,
        cacheName: COURSE_CACHE_PREFIX + key,
      };
    });
  }

  async function inspectCourseCache(course) {
    if (!("caches" in window)) {
      return {
        cached: false,
        cachedChapters: 0,
        totalChapters: course.approxChapters,
        bytes: 0,
      };
    }
    try {
      const exists = await caches.has(course.cacheName);
      if (!exists) {
        return {
          cached: false,
          cachedChapters: 0,
          totalChapters: course.approxChapters,
          bytes: 0,
        };
      }
      const cache = await caches.open(course.cacheName);
      const metaUrl = toSiteUrl(course.base + META_FILENAME);
      const metaRes = await cache.match(metaUrl);
      if (metaRes) {
        const meta = await metaRes.json().catch(() => null);
        if (meta && Number(meta.cachedChapters) > 0 && Number(meta.totalChapters) > 0) {
          const isComplete = Number(meta.cachedChapters) >= Number(meta.totalChapters);
          return {
            cached: isComplete,
            cachedChapters: Number(meta.cachedChapters),
            totalChapters: Number(meta.totalChapters),
            bytes: Number(meta.bytes) || course.approxBytes,
            updatedAt: Number(meta.updatedAt) || 0,
          };
        }
      }
      // Fallback: inspect manifest & shard keys directly
      const manifestUrl = toSiteUrl(versionedUrl(course.base + "data/manifest.json", course.dataVersion));
      const manRes = await cache.match(manifestUrl);
      if (manRes) {
        const man = await manRes.json().catch(() => null);
        const total = man && Array.isArray(man.chapters) ? man.chapters.length : course.approxChapters;
        const keys = await cache.keys();
        const shardCount = keys.filter(req => /\/data\/shards\/ch\d+\.json/i.test(req.url)).length;
        return {
          cached: total > 0 && shardCount >= total,
          cachedChapters: shardCount,
          totalChapters: total,
          bytes: shardCount > 0 ? course.approxBytes : 0,
        };
      }
    } catch {}
    return {
      cached: false,
      cachedChapters: 0,
      totalChapters: course.approxChapters,
      bytes: 0,
    };
  }

  async function fetchAndCache(cache, url, fetchOpts) {
    const req = new Request(url, fetchOpts);
    const res = await fetch(req);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const clone = res.clone();
    await cache.put(url, clone);
    const cl = Number(res.headers.get("Content-Length"));
    if (Number.isFinite(cl) && cl > 0) return cl;
    try {
      const buf = await res.arrayBuffer();
      return buf.byteLength;
    } catch {
      return 0;
    }
  }

  function initPortalOfflineManager() {
    const modal = document.getElementById("portalOfflineModal");
    const triggerBtn = document.getElementById("btnPortalOffline");
    const listEl = document.getElementById("offlineCourseList");
    const footerSummaryEl = document.getElementById("offlineFooterSummary");
    const statusBannerEl = document.getElementById("offlineModalStatus");
    const btnClose = document.getElementById("btnClosePortalOffline");
    const btnClearAll = document.getElementById("btnOfflineClearAll");
    const btnDownloadAll = document.getElementById("btnOfflineDownloadAll");
    const btnInstallApp = document.getElementById("btnOfflineInstallApp");

    if (!modal || !triggerBtn || !listEl) return;

    if (!IS_HOSTED || !("caches" in window)) {
      hideHostedOfflineUi();
      return;
    }

    triggerBtn.classList.remove("hidden");

    const courses = buildCourseList();
    const stateMap = new Map();
    let bulkBusy = false;
    let deferredInstallPrompt = null;
    let isStandalone =
      (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
      window.navigator.standalone === true;

    courses.forEach(c => {
      stateMap.set(c.key, {
        cached: false,
        cachedChapters: 0,
        totalChapters: c.approxChapters,
        bytes: 0,
        downloading: false,
        progressDone: 0,
        progressTotal: c.approxChapters,
        error: "",
      });
    });

    function setModalNotice(msg, tone) {
      if (!statusBannerEl) return;
      if (!msg) {
        statusBannerEl.textContent = "";
        statusBannerEl.className = "offline-modal-notice hidden";
        return;
      }
      statusBannerEl.textContent = msg;
      statusBannerEl.className = "offline-modal-notice" + (tone ? " " + tone : "");
      window.LiveAnnouncer?.announce(msg, "polite");
    }

    function updateInstallUi() {
      if (btnInstallApp) {
        btnInstallApp.classList.toggle("hidden", isStandalone || !deferredInstallPrompt);
      }
      updateFooterSummary();
    }

    window.addEventListener("beforeinstallprompt", event => {
      event.preventDefault();
      deferredInstallPrompt = event;
      updateInstallUi();
    });

    window.addEventListener("appinstalled", () => {
      deferredInstallPrompt = null;
      isStandalone = true;
      updateInstallUi();
      setModalNotice("应用已安装到主屏幕。", "good");
    });

    if (btnInstallApp) {
      btnInstallApp.addEventListener("click", async () => {
        if (!deferredInstallPrompt) return;
        const promptEvent = deferredInstallPrompt;
        deferredInstallPrompt = null;
        try {
          await promptEvent.prompt();
          await promptEvent.userChoice;
        } catch {}
        updateInstallUi();
      });
    }

    function updateHeaderAndCardBadges() {
      let cachedCount = 0;
      courses.forEach(c => {
        const st = stateMap.get(c.key);
        const isCached = Boolean(st && st.cached);
        if (isCached) cachedCount++;
        const cardBadge = document.getElementById(c.pfx + "OfflineBadge");
        if (cardBadge) {
          cardBadge.classList.toggle("hidden", !isCached);
        }
      });

      const labelEl = document.getElementById("portalOfflineBtnLabel");
      if (labelEl) {
        labelEl.textContent = cachedCount > 0 ? `离线缓存 (${cachedCount}/${courses.length})` : "离线缓存";
      }
      triggerBtn.setAttribute("data-state", cachedCount > 0 ? "cached" : "idle");
      triggerBtn.title = cachedCount > 0
        ? `离线缓存管理（已缓存 ${cachedCount} / ${courses.length} 科）`
        : "离线缓存管理";
    }

    function updateFooterSummary() {
      let totalBytes = 0;
      let cachedCount = 0;
      let anyDownloading = false;

      courses.forEach(c => {
        const st = stateMap.get(c.key);
        if (!st) return;
        if (st.cached) {
          cachedCount++;
          totalBytes += Number(st.bytes) || 0;
        }
        if (st.downloading) anyDownloading = true;
      });

      if (footerSummaryEl) {
        const installText = isStandalone ? "已安装到主屏幕" : "支持安装到主屏幕";
        const sizeText = totalBytes > 0 ? `已占用约 ${formatBytes(totalBytes)}` : "尚未缓存学科题库";
        footerSummaryEl.textContent = `${sizeText} · ${installText}`;
      }

      if (btnClearAll) {
        btnClearAll.disabled = bulkBusy || anyDownloading || cachedCount === 0;
      }
      if (btnDownloadAll) {
        btnDownloadAll.disabled = bulkBusy || anyDownloading;
        btnDownloadAll.textContent =
          cachedCount === courses.length ? "全部更新缓存" : "全部离线下载";
      }
    }

    function renderCourseRows() {
      listEl.innerHTML = "";
      courses.forEach(c => {
        const st = stateMap.get(c.key);
        const row = document.createElement("div");
        row.className = "offline-course-row";
        row.dataset.course = c.key;

        const info = document.createElement("div");
        info.className = "offline-course-info";

        const nameEl = document.createElement("div");
        nameEl.className = "offline-course-name";
        nameEl.textContent = c.title;

        const metaEl = document.createElement("div");
        metaEl.className = "offline-course-meta";
        const displayChapters = st.totalChapters || c.approxChapters;
        const displaySize = formatBytes(st.cached && st.bytes > 0 ? st.bytes : c.approxBytes);
        metaEl.textContent = `${displayChapters} 章 · ${displaySize}`;

        info.append(nameEl, metaEl);

        const controls = document.createElement("div");
        controls.className = "offline-course-controls";

        if (st.downloading) {
          controls.classList.add("is-downloading");
          const total = Math.max(1, st.progressTotal || displayChapters || 1);
          const done = Math.min(total, st.progressDone || 0);
          const pct = Math.round((done / total) * 100);

          const progText = document.createElement("span");
          progText.className = "offline-progress-label";
          progText.textContent = `下载中 ${done} / ${total} 章`;

          const track = document.createElement("div");
          track.className = "offline-progress-track";
          track.setAttribute("role", "progressbar");
          track.setAttribute("aria-valuemin", "0");
          track.setAttribute("aria-valuemax", String(total));
          track.setAttribute("aria-valuenow", String(done));
          track.setAttribute("aria-label", `${c.shortName} 离线下载进度`);

          const fill = document.createElement("div");
          fill.className = "offline-progress-fill";
          fill.style.width = `${pct}%`;
          track.appendChild(fill);

          controls.append(progText, track);
        } else if (st.cached) {
          const badge = document.createElement("span");
          badge.className = "offline-status-pill is-ready";
          badge.textContent = "已离线可用";

          const btnUpdate = document.createElement("button");
          btnUpdate.type = "button";
          btnUpdate.className = "offline-row-btn";
          btnUpdate.textContent = "更新";
          btnUpdate.disabled = bulkBusy;
          btnUpdate.addEventListener("click", () => downloadCourse(c.key, { forceReload: true }));

          const btnClear = document.createElement("button");
          btnClear.type = "button";
          btnClear.className = "offline-row-btn is-muted";
          btnClear.textContent = "清除";
          btnClear.disabled = bulkBusy;
          btnClear.addEventListener("click", () => clearCourse(c.key));

          controls.append(badge, btnUpdate, btnClear);
        } else {
          const badge = document.createElement("span");
          badge.className = "offline-status-pill";
          badge.textContent = "未缓存";

          const btnDownload = document.createElement("button");
          btnDownload.type = "button";
          btnDownload.className = "offline-row-btn";
          btnDownload.textContent = "离线下载";
          btnDownload.disabled = bulkBusy;
          btnDownload.addEventListener("click", () => downloadCourse(c.key, { forceReload: false }));

          controls.append(badge, btnDownload);
        }

        row.append(info, controls);
        listEl.appendChild(row);
      });

      updateHeaderAndCardBadges();
      updateFooterSummary();
    }

    async function refreshAllStates() {
      const results = await Promise.all(courses.map(c => inspectCourseCache(c)));
      courses.forEach((c, idx) => {
        const st = stateMap.get(c.key);
        if (!st || st.downloading) return;
        const r = results[idx];
        st.cached = r.cached;
        st.cachedChapters = r.cachedChapters;
        st.totalChapters = r.totalChapters || c.approxChapters;
        st.bytes = r.bytes;
      });
      renderCourseRows();
    }

    async function downloadCourse(courseKey, options) {
      const course = courses.find(c => c.key === courseKey);
      const st = stateMap.get(courseKey);
      if (!course || !st || st.downloading) return false;

      const forceReload = Boolean(options && options.forceReload);
      const fetchOpts = { cache: forceReload ? "reload" : "no-cache" };

      st.downloading = true;
      st.progressDone = 0;
      st.progressTotal = st.totalChapters || course.approxChapters;
      st.error = "";
      setModalNotice("", "");
      renderCourseRows();

      try {
        const manifestRel = versionedUrl(course.base + "data/manifest.json", course.dataVersion);
        const manifestUrl = toSiteUrl(manifestRel);
        const manRes = await fetch(manifestUrl, fetchOpts);
        if (!manRes.ok) throw new Error(`拉取题库目录失败 (HTTP ${manRes.status})`);

        const manClone = manRes.clone();
        const manifest = await manRes.json();
        if (!manifest || !Array.isArray(manifest.chapters) || !manifest.chapters.length) {
          throw new Error("题库目录格式无效");
        }

        const shardPattern =
          typeof manifest.shardPattern === "string" ? manifest.shardPattern : "data/shards/ch{num}.json";
        const chapters = manifest.chapters.map(ch => ch.chapter);

        st.progressTotal = chapters.length;
        st.totalChapters = chapters.length;
        renderCourseRows();

        const cache = await caches.open(course.cacheName);
        let totalBytes = 0;

        await cache.put(manifestUrl, manClone);
        try {
          totalBytes += JSON.stringify(manifest).length;
        } catch {}

        // Cache HTML entry pages and course-specific assets
        const auxUrls = [...course.entryPages, ...course.extraAssets].map(p => toSiteUrl(p));
        await Promise.all(
          auxUrls.map(async u => {
            try {
              totalBytes += await fetchAndCache(cache, u, fetchOpts);
            } catch {}
          })
        );

        // Download all chapter shards with bounded concurrency
        let cursor = 0;
        let completed = 0;
        const worker = async () => {
          while (cursor < chapters.length) {
            const chNum = chapters[cursor++];
            const shardRel = course.base + shardPattern.replace("{num}", pad2(chNum));
            const shardUrl = toSiteUrl(versionedUrl(shardRel, course.dataVersion));
            const size = await fetchAndCache(cache, shardUrl, fetchOpts);
            totalBytes += size;
            completed++;
            st.progressDone = completed;
            renderCourseRows();
          }
        };

        const workers = [];
        const count = Math.min(CONCURRENCY, chapters.length);
        for (let i = 0; i < count; i++) workers.push(worker());
        await Promise.all(workers);

        const metaPayload = {
          course: course.key,
          dataVersion: course.dataVersion || "",
          totalChapters: chapters.length,
          cachedChapters: completed,
          bytes: totalBytes,
          updatedAt: Date.now(),
        };
        await cache.put(
          toSiteUrl(course.base + META_FILENAME),
          new Response(JSON.stringify(metaPayload), {
            headers: { "Content-Type": "application/json; charset=utf-8" },
          })
        );

        st.downloading = false;
        st.cached = true;
        st.cachedChapters = completed;
        st.totalChapters = chapters.length;
        st.bytes = totalBytes;
        renderCourseRows();
        setModalNotice(
          `${course.shortName} 已完成离线缓存（${completed} 章 · ${formatBytes(totalBytes)}）。`,
          "good"
        );
        return true;
      } catch (err) {
        st.downloading = false;
        st.error = err && err.message ? err.message : "网络异常";
        const inspected = await inspectCourseCache(course);
        st.cached = inspected.cached;
        st.cachedChapters = inspected.cachedChapters;
        st.bytes = inspected.bytes;
        renderCourseRows();
        setModalNotice(
          `${course.shortName} 离线下载失败：${st.error}（请确认网络连接后重试）`,
          "bad"
        );
        return false;
      }
    }

    async function clearCourse(courseKey) {
      const course = courses.find(c => c.key === courseKey);
      const st = stateMap.get(courseKey);
      if (!course || !st || st.downloading) return;

      try {
        await caches.delete(course.cacheName);
      } catch {}
      st.cached = false;
      st.cachedChapters = 0;
      st.bytes = 0;
      st.error = "";
      renderCourseRows();
      setModalNotice(`已清除「${course.shortName}」的离线缓存。`, "");
    }

    async function downloadAllCourses() {
      if (bulkBusy) return;
      bulkBusy = true;
      setModalNotice("", "");
      renderCourseRows();
      try {
        const uncached = courses.filter(c => !stateMap.get(c.key)?.cached);
        const targets = uncached.length > 0 ? uncached : courses;
        const forceReload = uncached.length === 0;
        let successCount = 0;
        for (const c of targets) {
          const ok = await downloadCourse(c.key, { forceReload });
          if (ok) successCount++;
        }
        if (successCount === targets.length) {
          setModalNotice(`全部 ${courses.length} 个学科已完成离线缓存，断网也可正常刷题。`, "good");
        }
      } finally {
        bulkBusy = false;
        renderCourseRows();
      }
    }

    async function clearAllCourses() {
      if (bulkBusy) return;
      bulkBusy = true;
      renderCourseRows();
      try {
        await Promise.all(courses.map(c => caches.delete(c.cacheName).catch(() => {})));
        courses.forEach(c => {
          const st = stateMap.get(c.key);
          if (!st) return;
          st.cached = false;
          st.cachedChapters = 0;
          st.bytes = 0;
          st.error = "";
        });
        setModalNotice("已清空全部学科离线缓存。", "");
      } finally {
        bulkBusy = false;
        renderCourseRows();
      }
    }

    function openOfflineModal(trigger) {
      setModalNotice("", "");
      refreshAllStates();
      if (window.FocusManager && typeof window.FocusManager.openModalDialog === "function") {
        window.FocusManager.openModalDialog(
          modal,
          trigger instanceof HTMLElement ? trigger : document.activeElement,
          btnClose
        );
      } else if (!modal.open) {
        modal.showModal();
      }
    }

    function closeOfflineModal() {
      if (window.FocusManager && typeof window.FocusManager.closeModalDialog === "function") {
        window.FocusManager.closeModalDialog(modal);
      } else if (modal.open) {
        modal.close();
      }
    }

    triggerBtn.addEventListener("click", e => openOfflineModal(e.currentTarget));
    if (btnClose) btnClose.addEventListener("click", closeOfflineModal);
    if (btnDownloadAll) btnDownloadAll.addEventListener("click", downloadAllCourses);
    if (btnClearAll) btnClearAll.addEventListener("click", clearAllCourses);

    // Initial inspection so course cards & header badge show cached state on load
    refreshAllStates();
    updateInstallUi();

    window.OfflineCache = {
      refreshAllStates,
      downloadCourse,
      clearCourse,
      downloadAllCourses,
      clearAllCourses,
      openOfflineModal,
      closeOfflineModal,
    };
  }

  // Always run SW registration & portal UI wiring when DOM is ready
  if (IS_HOSTED) {
    registerServiceWorker();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      if (!IS_HOSTED) hideHostedOfflineUi();
      else initPortalOfflineManager();
    }, { once: true });
  } else {
    if (!IS_HOSTED) hideHostedOfflineUi();
    else initPortalOfflineManager();
  }
})();
