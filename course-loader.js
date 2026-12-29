/* Shared progressive question-bank loader.
 * - On http(s): fetches tiny data/manifest.json + the active chapter shard first
 *   (93–98% smaller first load), then silently prefetches remaining chapters in background.
 * - On file:// (offline) or on fetch error: falls back to <script src="data/questions.js">.
 */
(function () {
  "use strict";

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function loadFallbackBundle(bundleUrl, globalKey) {
    if (window[globalKey] && Array.isArray(window[globalKey].questions)) {
      return Promise.resolve(window[globalKey]);
    }
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = bundleUrl;
      s.async = true;
      s.onload = () => {
        const d = window[globalKey];
        if (d && Array.isArray(d.questions) && Array.isArray(d.chapters)) resolve(d);
        else reject(new Error("题库数据格式无效"));
      };
      s.onerror = () => reject(new Error("加载题库失败：" + bundleUrl));
      document.head.appendChild(s);
    });
  }

  function createLoader(cfg) {
    const {
      storageKey,
      sessionKey,
      globalKey,
      manifestUrl = "data/manifest.json",
      bundleUrl = "data/questions.js",
      dataVersion,
    } = cfg;
    const versioned = url => dataVersion
      ? url + (url.includes("?") ? "&" : "?") + "v=" + encodeURIComponent(dataVersion)
      : url;

    const DEFAULT_SHARD_PATTERN = "data/shards/ch{num}.json";
    const loadedChapters = new Set();
    const pendingChapters = new Map();
    const demandChapters = new Set();
    const chunkListeners = [];
    let manifest = null;
    let shardPattern = DEFAULT_SHARD_PATTERN;
    let allPromise = null;
    let allDone = false;
    let usedFallback = false;
    let sessionRead = false;
    let cachedSession = null;
    let memoryRead = false;
    let cachedMemory = null;

    function parseChapterFromQuestionId(qid) {
      if (typeof qid !== "string" || !qid) return null;
      const m = qid.match(/^ch(\d+)-/);
      if (m) {
        const qCh = Number(m[1]);
        if (Number.isInteger(qCh) && qCh > 0) return qCh;
      }
      const mockM = qid.match(/^mock(\d+)-/);
      if (mockM) {
        const mCh = 20 + Number(mockM[1]);
        if (Number.isInteger(mCh) && mCh > 0) return mCh;
      }
      return null;
    }

    function parseQueryChapterHint() {
      try {
        if (typeof location === "undefined" || !location.search || typeof URLSearchParams !== "function") {
          return null;
        }
        const params = new URLSearchParams(location.search);
        const chRaw = params.get("ch");
        if (chRaw !== null && /^\d+$/.test(chRaw.trim())) {
          const chNum = Number(chRaw.trim());
          if (Number.isInteger(chNum) && chNum > 0) return chNum;
        }
        const qid = params.get("q");
        if (qid) {
          return parseChapterFromQuestionId(qid.trim());
        }
      } catch {}
      return null;
    }

    function readSessionPayload() {
      if (sessionRead) return cachedSession;
      sessionRead = true;
      if (!sessionKey) return null;
      try {
        const raw = localStorage.getItem(sessionKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === "object" && parsed.lastSession && typeof parsed.lastSession === "object") {
            cachedSession = parsed;
            return cachedSession;
          }
        }
      } catch {}
      return null;
    }

    function readLegacyMemoryOnce() {
      if (memoryRead) return cachedMemory;
      memoryRead = true;
      if (!storageKey) return null;
      try {
        const raw = localStorage.getItem(storageKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === "object") {
            cachedMemory = parsed;
            return cachedMemory;
          }
        }
      } catch {}
      return null;
    }

    function getLastSession() {
      const sessPayload = readSessionPayload();
      if (sessPayload) return sessPayload.lastSession;
      const legacyMem = readLegacyMemoryOnce();
      return legacyMem && typeof legacyMem.lastSession === "object" ? legacyMem.lastSession : null;
    }

    function predictInitialChapter() {
      const queryCh = parseQueryChapterHint();
      if (Number.isInteger(queryCh) && queryCh > 0) return queryCh;
      try {
        const sess = getLastSession();
        if (sess) {
          const ch = Number(sess.chapter);
          if (Number.isInteger(ch) && ch > 0) return ch;
          const qCh = parseChapterFromQuestionId(sess && sess.questionId);
          if (Number.isInteger(qCh) && qCh > 0) return qCh;
        }
      } catch {}
      return 1;
    }

    function readLastChapter(chapters) {
      const queryCh = parseQueryChapterHint();
      if (Number.isInteger(queryCh) && queryCh > 0 && chapters.some(c => c.chapter === queryCh)) {
        return queryCh;
      }
      try {
        const sess = getLastSession();
        if (sess) {
          const ch = Number(sess.chapter);
          if (ch > 0 && chapters.some(c => c.chapter === ch)) return ch;
          const qCh = parseChapterFromQuestionId(sess && sess.questionId);
          if (qCh > 0 && chapters.some(c => c.chapter === qCh)) return qCh;
        }
      } catch {}
      return chapters.length ? chapters[0].chapter : 1;
    }

    function shardUrlFor(chNum) {
      return shardPattern.replace("{num}", pad2(chNum));
    }

    function notifyChunk(chNum, questions, meta) {
      for (let i = 0; i < chunkListeners.length; i++) {
        try { chunkListeners[i](chNum, questions, meta); } catch {}
      }
    }

    function fetchShard(chNum, isCancelled) {
      if (usedFallback || loadedChapters.has(chNum)) return Promise.resolve([]);
      if (pendingChapters.has(chNum)) return pendingChapters.get(chNum);
      let p;
      p = fetch(versioned(shardUrlFor(chNum)), { cache: "no-cache" })
        .then(res => {
          if (!res.ok) throw new Error("HTTP " + res.status);
          return res.json();
        })
        .then(qs => {
          if (pendingChapters.get(chNum) === p) pendingChapters.delete(chNum);
          const isOnDemand = demandChapters.delete(chNum);
          if (isCancelled && isCancelled()) return [];
          if (!Array.isArray(qs)) throw new Error("Invalid chapter data");
          loadedChapters.add(chNum);
          notifyChunk(chNum, qs, { source: isOnDemand ? "demand" : "prefetch" });
          return qs;
        })
        .catch(err => {
          if (pendingChapters.get(chNum) === p) pendingChapters.delete(chNum);
          demandChapters.delete(chNum);
          throw err;
        });
      pendingChapters.set(chNum, p);
      return p;
    }

    function startBackgroundPrefetch() {
      if (usedFallback || allDone || !manifest) return Promise.resolve();
      if (allPromise) return allPromise;
      const queue = manifest.chapters
        .map(c => c.chapter)
        .filter(ch => !loadedChapters.has(ch));
      if (!queue.length) {
        allDone = true;
        return Promise.resolve();
      }
      allPromise = new Promise(resolve => {
        let cursor = 0;
        let inFlight = 0;
        const CONCURRENCY = 4;
        const pump = () => {
          while (inFlight < CONCURRENCY && cursor < queue.length) {
            const ch = queue[cursor++];
            if (loadedChapters.has(ch)) continue;
            inFlight++;
            fetchShard(ch)
              .catch(() => {})
              .finally(() => {
                inFlight--;
                if (cursor < queue.length) pump();
                else if (inFlight === 0) {
                  allDone = loadedChapters.size >= manifest.chapters.length;
                  resolve();
                }
              });
          }
          if (inFlight === 0 && cursor >= queue.length) {
            allDone = loadedChapters.size >= manifest.chapters.length;
            resolve();
          }
        };
        const kickoff = () => pump();
        if (typeof window.requestIdleCallback === "function") {
          window.requestIdleCallback(kickoff, { timeout: 300 });
        } else {
          setTimeout(kickoff, 40);
        }
      }).finally(() => {
        // A later demand must retry missing chapters after a failed prefetch.
        allPromise = null;
      });
      return allPromise;
    }

    async function loadInitial() {
      const canFetch = location.protocol === "http:" || location.protocol === "https:";
      if (!canFetch) {
        usedFallback = true;
        const full = await loadFallbackBundle(versioned(bundleUrl), globalKey);
        allDone = true;
        full.chapters.forEach(c => loadedChapters.add(c.chapter));
        return full;
      }

      let cancelSpeculative = false;
      try {
        const predictedCh = predictInitialChapter();
        const manifestPromise = fetch(versioned(manifestUrl), { cache: "no-cache" });
        const speculativePromise = fetchShard(predictedCh, () => cancelSpeculative)
          .then(qs => ({ ok: true, qs }))
          .catch(() => ({ ok: false, qs: null }));

        const manRes = await manifestPromise;
        if (!manRes.ok) throw new Error("HTTP " + manRes.status);
        manifest = await manRes.json();
        if (!manifest || !Array.isArray(manifest.chapters) || !manifest.meta) {
          throw new Error("Invalid manifest");
        }
        const patternMatchesDefault =
          typeof manifest.shardPattern !== "string" ||
          manifest.shardPattern === DEFAULT_SHARD_PATTERN;
        if (typeof manifest.shardPattern === "string") {
          shardPattern = manifest.shardPattern;
        }
        const initialCh = readLastChapter(manifest.chapters);
        let firstQs;
        if (initialCh === predictedCh && patternMatchesDefault) {
          const spec = await speculativePromise;
          firstQs = spec.ok ? spec.qs : await fetchShard(initialCh);
        } else {
          cancelSpeculative = true;
          loadedChapters.delete(predictedCh);
          pendingChapters.delete(predictedCh);
          firstQs = await fetchShard(initialCh);
        }
        if (manifest.chapters.length <= 1) allDone = true;
        return {
          meta: manifest.meta,
          chapters: manifest.chapters,
          questions: firstQs.slice(),
        };
      } catch {
        // Safe fallback to full bundle if shards/manifest are unreachable
        cancelSpeculative = true;
        usedFallback = true;
        loadedChapters.clear();
        pendingChapters.clear();
        const full = await loadFallbackBundle(versioned(bundleUrl), globalKey);
        allDone = true;
        full.chapters.forEach(c => loadedChapters.add(c.chapter));
        return full;
      }
    }

    return {
      loadInitial,
      startBackgroundPrefetch,
      ensureChapter(chNum) {
        if (usedFallback || !chNum || loadedChapters.has(chNum)) return Promise.resolve();
        demandChapters.add(chNum);
        return fetchShard(chNum).then(() => {});
      },
      ensureAll() {
        if (usedFallback || allDone) return Promise.resolve();
        return startBackgroundPrefetch().then(() => {
          if (!allDone) throw new Error("Incomplete question bank");
        });
      },
      isChapterLoaded(chNum) {
        return usedFallback || allDone || loadedChapters.has(chNum);
      },
      isAllLoaded() {
        return usedFallback || allDone;
      },
      loadedCount() {
        return loadedChapters.size;
      },
      totalChapters() {
        return manifest ? manifest.chapters.length : loadedChapters.size;
      },
      onChunk(fn) {
        if (typeof fn === "function") chunkListeners.push(fn);
      },
      consumeInitialMemory() {
        if (!memoryRead) return { loaded: false, data: null };
        const data = cachedMemory;
        cachedMemory = null;
        return { loaded: true, data };
      },
      consumeInitialSession() {
        if (!sessionRead) return { loaded: false, data: null };
        const data = cachedSession;
        cachedSession = null;
        return { loaded: true, data };
      },
    };
  }

  window.CourseLoader = { createLoader };
})();
