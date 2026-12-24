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
      globalKey,
      manifestUrl = "data/manifest.json",
      bundleUrl = "data/questions.js",
      dataVersion,
    } = cfg;
    const versioned = url => dataVersion
      ? url + (url.includes("?") ? "&" : "?") + "v=" + encodeURIComponent(dataVersion)
      : url;

    const loadedChapters = new Set();
    const pendingChapters = new Map();
    const chunkListeners = [];
    let manifest = null;
    let shardPattern = "data/shards/ch{num}.json";
    let allPromise = null;
    let allDone = false;
    let usedFallback = false;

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

    function fetchShard(chNum) {
      if (usedFallback || loadedChapters.has(chNum)) return Promise.resolve([]);
      if (pendingChapters.has(chNum)) return pendingChapters.get(chNum);
      const p = fetch(versioned(shardUrlFor(chNum)))
        .then(res => {
          if (!res.ok) throw new Error("HTTP " + res.status);
          return res.json();
        })
        .then(qs => {
          loadedChapters.add(chNum);
          pendingChapters.delete(chNum);
          if (Array.isArray(qs)) notifyChunk(chNum, qs);
          return Array.isArray(qs) ? qs : [];
        })
        .catch(err => {
          pendingChapters.delete(chNum);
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

      try {
        const manRes = await fetch(versioned(manifestUrl));
        if (!manRes.ok) throw new Error("HTTP " + manRes.status);
        manifest = await manRes.json();
        if (!manifest || !Array.isArray(manifest.chapters) || !manifest.meta) {
          throw new Error("Invalid manifest");
        }
        if (typeof manifest.shardPattern === "string") {
          shardPattern = manifest.shardPattern;
        }
        const initialCh = readLastChapter(manifest.chapters);
        const firstQs = await fetchShard(initialCh);
        if (manifest.chapters.length <= 1) allDone = true;
        return {
          meta: manifest.meta,
          chapters: manifest.chapters,
          questions: firstQs.slice(),
        };
      } catch {
        // Safe fallback to full bundle if shards/manifest are unreachable
        usedFallback = true;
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
        return fetchShard(chNum).then(() => {});
      },
      ensureAll() {
        if (usedFallback || allDone) return Promise.resolve();
        return startBackgroundPrefetch();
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
