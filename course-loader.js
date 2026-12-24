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
      const existing = document.querySelector('script[data-fallback-bundle="' + globalKey + '"]');
      if (existing) existing.remove();
      const s = document.createElement("script");
      s.src = bundleUrl;
      s.async = true;
      s.dataset.fallbackBundle = globalKey;
      s.onload = () => {
        const d = window[globalKey];
        if (d && Array.isArray(d.questions) && Array.isArray(d.chapters)) resolve(d);
        else {
          s.remove();
          reject(new Error("题库数据格式无效"));
        }
      };
      s.onerror = () => {
        s.remove();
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
    const pendingChapters = new Map();
    const chunkListeners = [];
    const statusListeners = [];
    let manifest = null;
    let shardPattern = DEFAULT_SHARD_PATTERN;
    let allPromise = null;
    let kickoffPrefetch = null;
    let allDone = false;
    let usedFallback = false;
    let fallbackPromise = null;
    let fallbackFailed = false;
    let currentStatus = "idle";

    function getTotalChapters() {
      return manifest ? manifest.chapters.length : loadedChapters.size;
    }

    function emitStatus(nextStatus, detail) {
      currentStatus = nextStatus;
      const payload = Object.assign(
        {
          loaded: loadedChapters.size,
          total: getTotalChapters(),
          usedFallback,
        },
        detail || {}
      );
      for (let i = 0; i < statusListeners.length; i++) {
        try { statusListeners[i](nextStatus, payload); } catch {}
      }
    }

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

    function promoteToFallback(opts) {
      const force = !!(opts && opts.force);
      if (usedFallback && allDone) {
        emitStatus("ready");
        return Promise.resolve(window[globalKey]);
      }
      if (fallbackPromise) return fallbackPromise;
      if (fallbackFailed && !force) {
        emitStatus("error", { reason: "fallback_failed" });
        return Promise.reject(new Error("题库加载失败"));
      }
      fallbackFailed = false;
      emitStatus("fallback_loading", { reason: force ? "manual" : "shard_failed" });
      const baseUrl = versioned(bundleUrl);
      const url = force
        ? baseUrl + (baseUrl.includes("?") ? "&" : "?") + "retry=" + Date.now()
        : baseUrl;
      fallbackPromise = loadFallbackBundle(url, globalKey)
        .then(full => {
          usedFallback = true;
          allDone = true;
          fallbackFailed = false;
          allPromise = null;
          kickoffPrefetch = null;
          const byCh = new Map();
          for (let i = 0; i < full.questions.length; i++) {
            const q = full.questions[i];
            if (!byCh.has(q.chapter)) byCh.set(q.chapter, []);
            byCh.get(q.chapter).push(q);
          }
          full.chapters.forEach(c => {
            const wasLoaded = loadedChapters.has(c.chapter);
            loadedChapters.add(c.chapter);
            if (!wasLoaded) {
              const qs = byCh.get(c.chapter) || [];
              if (qs.length) notifyChunk(c.chapter, qs);
            }
          });
          emitStatus("ready", { fallback: true });
          return full;
        })
        .catch(err => {
          fallbackPromise = null;
          allPromise = null;
          kickoffPrefetch = null;
          fallbackFailed = true;
          emitStatus("error", { reason: "fallback_failed" });
          throw err;
        });
      return fallbackPromise;
    }

    function fetchShard(chNum, isCancelled) {
      if (usedFallback || loadedChapters.has(chNum)) return Promise.resolve([]);
      if (fallbackPromise) return fallbackPromise.then(() => []);
      if (fallbackFailed) return Promise.reject(new Error("题库加载失败"));
      if (pendingChapters.has(chNum)) return pendingChapters.get(chNum);
      let p;
      p = fetch(versioned(shardUrlFor(chNum)))
        .then(res => {
          if (!res.ok) throw new Error("HTTP " + res.status);
          return res.json();
        })
        .then(qs => {
          if (pendingChapters.get(chNum) === p) pendingChapters.delete(chNum);
          if (isCancelled && isCancelled()) return [];
          loadedChapters.add(chNum);
          if (Array.isArray(qs)) notifyChunk(chNum, qs);
          if (manifest && loadedChapters.size >= manifest.chapters.length) {
            allDone = true;
          }
          return Array.isArray(qs) ? qs : [];
        })
        .catch(err => {
          if (pendingChapters.get(chNum) === p) pendingChapters.delete(chNum);
          throw err;
        });
      pendingChapters.set(chNum, p);
      return p;
    }

    function startBackgroundPrefetch(opts) {
      const immediate = !!(opts && opts.immediate);
      if (usedFallback || allDone || !manifest) return Promise.resolve();
      if (fallbackPromise) return fallbackPromise.then(() => {});
      if (fallbackFailed) return Promise.reject(new Error("题库加载失败"));
      if (allPromise) {
        if (immediate && kickoffPrefetch) kickoffPrefetch();
        return allPromise;
      }
      const queue = manifest.chapters
        .map(c => c.chapter)
        .filter(ch => !loadedChapters.has(ch));
      if (!queue.length) {
        allDone = true;
        return Promise.resolve();
      }
      allPromise = new Promise((resolve, reject) => {
        let cursor = 0;
        let inFlight = 0;
        let started = false;
        let settled = false;
        let aborted = false;
        const CONCURRENCY = 4;

        const finishSuccess = () => {
          if (settled) return;
          settled = true;
          kickoffPrefetch = null;
          allDone = loadedChapters.size >= manifest.chapters.length || usedFallback;
          if (!allDone) allPromise = null;
          resolve();
        };

        const triggerFallback = () => {
          if (aborted || settled) return;
          aborted = true;
          kickoffPrefetch = null;
          promoteToFallback()
            .then(() => {
              if (!settled) {
                settled = true;
                resolve();
              }
            })
            .catch(err => {
              if (!settled) {
                settled = true;
                allPromise = null;
                reject(err);
              }
            });
        };

        const pump = () => {
          if (aborted || settled) return;
          if (usedFallback || allDone) {
            finishSuccess();
            return;
          }
          if (fallbackPromise) {
            triggerFallback();
            return;
          }
          while (inFlight < CONCURRENCY && cursor < queue.length && !aborted) {
            const ch = queue[cursor++];
            if (loadedChapters.has(ch)) continue;
            inFlight++;
            fetchShard(ch)
              .catch(() => {
                triggerFallback();
              })
              .finally(() => {
                inFlight--;
                if (aborted || settled) return;
                if (cursor < queue.length) pump();
                else if (inFlight === 0) finishSuccess();
              });
          }
          if (!aborted && inFlight === 0 && cursor >= queue.length) {
            finishSuccess();
          }
        };

        const kickoff = () => {
          if (started || settled) return;
          started = true;
          kickoffPrefetch = null;
          pump();
        };
        kickoffPrefetch = kickoff;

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
        if (fallbackPromise) return fallbackPromise.then(() => {});
        if (fallbackFailed) {
          emitStatus("error", { reason: "fallback_failed", chapter: chNum });
          return Promise.reject(new Error("题库加载失败"));
        }
        emitStatus("loading", { scope: "chapter", chapter: chNum });
        return fetchShard(chNum)
          .then(() => {
            if (!fallbackPromise && !fallbackFailed && currentStatus === "loading") {
              emitStatus("ready", { scope: "chapter", chapter: chNum });
            }
          })
          .catch(() => promoteToFallback().then(() => {}));
      },
      ensureAll() {
        if (usedFallback || allDone) return Promise.resolve();
        if (fallbackPromise) return fallbackPromise.then(() => {});
        if (fallbackFailed) {
          emitStatus("error", { reason: "fallback_failed", scope: "all" });
          return Promise.reject(new Error("题库加载失败"));
        }
        emitStatus("loading", { scope: "all" });
        return startBackgroundPrefetch({ immediate: true })
          .then(() => {
            if (!fallbackPromise && !fallbackFailed && (usedFallback || allDone)) {
              emitStatus("ready", { scope: "all" });
            }
          });
      },
      retry() {
        if (usedFallback && allDone) {
          emitStatus("ready");
          return Promise.resolve();
        }
        return promoteToFallback({ force: true }).then(() => {});
      },
      loadFullBundle() {
        return promoteToFallback({ force: true }).then(() => {});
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
        return getTotalChapters();
      },
      getStatus() {
        return currentStatus;
      },
      onChunk(fn) {
        if (typeof fn === "function") chunkListeners.push(fn);
      },
      onStatus(fn) {
        if (typeof fn === "function") statusListeners.push(fn);
      },
    };
  }

  window.CourseLoader = { createLoader };
})();
