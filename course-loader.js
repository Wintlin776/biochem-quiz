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
      s.onerror = () => {
        if (s.parentNode) s.parentNode.removeChild(s);
        reject(new Error("题库加载失败"));
      };
      document.head.appendChild(s);
    });
  }

  function createLoader(cfg) {
    const {
      storageKey,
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
    const failedChapters = new Set();
    const chapterStates = new Map(); // chNum -> "idle" | "loading" | "loaded" | "error"
    const pendingChapters = new Map();
    const chunkListeners = [];
    let manifest = null;
    let shardPattern = DEFAULT_SHARD_PATTERN;
    let allPromise = null;
    let bundlePromise = null;
    let allDone = false;
    let usedFallback = false;

    function predictInitialChapter() {
      try {
        const raw = localStorage.getItem(storageKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          const sess = parsed && parsed.lastSession;
          const ch = Number(sess && sess.chapter);
          if (Number.isInteger(ch) && ch > 0) return ch;
          const qid = sess && typeof sess.questionId === "string" ? sess.questionId : "";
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
        }
      } catch {}
      return 1;
    }

    function readLastChapter(chapters) {
      try {
        const raw = localStorage.getItem(storageKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          const sess = parsed && parsed.lastSession;
          const ch = Number(sess && sess.chapter);
          if (ch > 0 && chapters.some(c => c.chapter === ch)) return ch;
          const qid = sess && typeof sess.questionId === "string" ? sess.questionId : "";
          const m = qid.match(/^ch(\d+)-/);
          if (m) {
            const qCh = Number(m[1]);
            if (qCh > 0 && chapters.some(c => c.chapter === qCh)) return qCh;
          }
          const mockM = qid.match(/^mock(\d+)-/);
          if (mockM) {
            const mCh = 20 + Number(mockM[1]);
            if (chapters.some(c => c.chapter === mCh)) return mCh;
          }
        }
      } catch {}
      return chapters.length ? chapters[0].chapter : 1;
    }

    function shardUrlFor(chNum) {
      return shardPattern.replace("{num}", pad2(chNum));
    }

    function notifyChunk(chNum, questions) {
      for (let i = 0; i < chunkListeners.length; i++) {
        try { chunkListeners[i](chNum, questions); } catch {}
      }
    }

    function getUnloadedChapters() {
      if (!manifest || !Array.isArray(manifest.chapters)) return [];
      return manifest.chapters
        .map(c => c.chapter)
        .filter(ch => !loadedChapters.has(ch));
    }

    function fetchShard(chNum, isCancelled) {
      if (usedFallback || loadedChapters.has(chNum)) {
        chapterStates.set(chNum, "loaded");
        failedChapters.delete(chNum);
        return Promise.resolve([]);
      }
      if (pendingChapters.has(chNum)) return pendingChapters.get(chNum);
      chapterStates.set(chNum, "loading");
      failedChapters.delete(chNum);
      let p;
      p = fetch(versioned(shardUrlFor(chNum)))
        .then(res => {
          if (!res.ok) throw new Error("HTTP " + res.status);
          return res.json();
        })
        .then(qs => {
          if (pendingChapters.get(chNum) === p) pendingChapters.delete(chNum);
          if (isCancelled && isCancelled()) {
            if (chapterStates.get(chNum) === "loading") chapterStates.set(chNum, "idle");
            return [];
          }
          if (!Array.isArray(qs)) throw new Error("Invalid chapter data");
          loadedChapters.add(chNum);
          failedChapters.delete(chNum);
          chapterStates.set(chNum, "loaded");
          if (manifest && loadedChapters.size >= manifest.chapters.length) {
            allDone = true;
          }
          notifyChunk(chNum, qs);
          return qs;
        })
        .catch(err => {
          if (pendingChapters.get(chNum) === p) pendingChapters.delete(chNum);
          if (isCancelled && isCancelled()) {
            if (chapterStates.get(chNum) === "loading") chapterStates.set(chNum, "idle");
            throw err;
          }
          failedChapters.add(chNum);
          chapterStates.set(chNum, "error");
          throw err;
        });
      pendingChapters.set(chNum, p);
      return p;
    }

    function startBackgroundPrefetch(opts) {
      if (usedFallback || allDone || !manifest) {
        return Promise.resolve({ loaded: true, failedChapters: [] });
      }
      if (allPromise) return allPromise;
      const queue = getUnloadedChapters();
      if (!queue.length) {
        allDone = true;
        return Promise.resolve({ loaded: true, failedChapters: [] });
      }
      const immediate = !!(opts && opts.immediate);
      allPromise = new Promise(resolve => {
        let cursor = 0;
        let inFlight = 0;
        const CONCURRENCY = 4;
        const finish = () => {
          const remainingFailed = getUnloadedChapters();
          allDone = remainingFailed.length === 0;
          if (!allDone) {
            allPromise = null;
          }
          resolve({
            loaded: allDone,
            failedChapters: remainingFailed,
          });
        };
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
                else if (inFlight === 0) finish();
              });
          }
          if (inFlight === 0 && cursor >= queue.length) {
            finish();
          }
        };
        const kickoff = () => pump();
        if (immediate) {
          kickoff();
        } else if (typeof window.requestIdleCallback === "function") {
          window.requestIdleCallback(kickoff, { timeout: 300 });
        } else {
          setTimeout(kickoff, 40);
        }
      });
      return allPromise;
    }

    function loadFullBundle() {
      if (usedFallback || allDone) {
        return Promise.resolve({ loaded: true, failedChapters: [] });
      }
      if (bundlePromise) return bundlePromise;
      bundlePromise = loadFallbackBundle(versioned(bundleUrl), globalKey)
        .then(full => {
          const byChapter = new Map();
          for (let i = 0; i < full.questions.length; i++) {
            const q = full.questions[i];
            let bucket = byChapter.get(q.chapter);
            if (!bucket) {
              bucket = [];
              byChapter.set(q.chapter, bucket);
            }
            bucket.push(q);
          }
          usedFallback = true;
          allDone = true;
          allPromise = null;
          failedChapters.clear();
          const chapters = manifest && Array.isArray(manifest.chapters) ? manifest.chapters : full.chapters;
          chapters.forEach(c => {
            const wasLoaded = loadedChapters.has(c.chapter);
            loadedChapters.add(c.chapter);
            chapterStates.set(c.chapter, "loaded");
            if (!wasLoaded) {
              const qs = byChapter.get(c.chapter);
              if (qs && qs.length) notifyChunk(c.chapter, qs);
            }
          });
          bundlePromise = null;
          return { loaded: true, failedChapters: [] };
        })
        .catch(() => {
          bundlePromise = null;
          return { loaded: false, failedChapters: getUnloadedChapters() };
        });
      return bundlePromise;
    }

    async function loadInitial() {
      const canFetch = location.protocol === "http:" || location.protocol === "https:";
      if (!canFetch) {
        usedFallback = true;
        const full = await loadFallbackBundle(versioned(bundleUrl), globalKey);
        allDone = true;
        full.chapters.forEach(c => {
          loadedChapters.add(c.chapter);
          chapterStates.set(c.chapter, "loaded");
        });
        return full;
      }

      let cancelSpeculative = false;
      try {
        const predictedCh = predictInitialChapter();
        const manifestPromise = fetch(versioned(manifestUrl));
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
        manifest.chapters.forEach(c => {
          if (!chapterStates.has(c.chapter)) chapterStates.set(c.chapter, "idle");
        });
        const initialCh = readLastChapter(manifest.chapters);
        let firstQs;
        if (initialCh === predictedCh && patternMatchesDefault) {
          const spec = await speculativePromise;
          firstQs = spec.ok ? spec.qs : await fetchShard(initialCh);
        } else {
          cancelSpeculative = true;
          loadedChapters.delete(predictedCh);
          pendingChapters.delete(predictedCh);
          failedChapters.delete(predictedCh);
          chapterStates.set(predictedCh, "idle");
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
        failedChapters.clear();
        full.chapters.forEach(c => {
          loadedChapters.add(c.chapter);
          chapterStates.set(c.chapter, "loaded");
        });
        return full;
      }
    }

    return {
      loadInitial,
      startBackgroundPrefetch,
      loadFullBundle,
      ensureChapter(chNum) {
        if (usedFallback || !chNum || loadedChapters.has(chNum)) {
          return Promise.resolve({ loaded: true, failedChapters: [] });
        }
        return fetchShard(chNum)
          .then(() => ({ loaded: true, failedChapters: [] }))
          .catch(() => ({ loaded: false, failedChapters: [chNum] }));
      },
      ensureAll() {
        if (usedFallback || allDone) {
          return Promise.resolve({ loaded: true, failedChapters: [] });
        }
        return startBackgroundPrefetch({ immediate: true });
      },
      getChapterState(chNum) {
        if (usedFallback || allDone || loadedChapters.has(chNum)) return "loaded";
        return chapterStates.get(chNum) || "idle";
      },
      getFailedChapters() {
        return Array.from(failedChapters);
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
    };
  }

  window.CourseLoader = { createLoader };
})();
