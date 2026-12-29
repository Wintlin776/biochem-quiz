/* Shared on-demand script loader with concurrent request deduplication.
 * Resolves repo-root-relative script paths across root, subdirectories, HTTP(S), and file://.
 */
(function () {
  "use strict";

  const BASE_SRC = (function () {
    try {
      if (document.currentScript && document.currentScript.src) {
        return document.currentScript.src;
      }
      if (typeof document.querySelectorAll === "function") {
        const scripts = document.querySelectorAll('script[src*="script-loader.js"]');
        if (scripts && scripts.length > 0) {
          const last = scripts[scripts.length - 1];
          return last.src || (typeof last.getAttribute === "function" ? last.getAttribute("src") : "") || "";
        }
      }
    } catch {}
    return "";
  })();

  const inFlight = new Map();
  const loaded = new Set();

  function resolveUrl(relPath) {
    const raw = String(relPath || "").trim();
    if (!raw) return "";
    if (/^(?:https?:|file:|\/)/i.test(raw)) return raw;
    if (BASE_SRC) {
      try {
        if (typeof URL === "function") {
          return new URL(raw, BASE_SRC).href;
        }
      } catch {}
      return BASE_SRC.replace(/[^/]*$/, "") + raw;
    }
    return raw;
  }

  function cacheKey(resolvedUrl) {
    return String(resolvedUrl || "").replace(/[?#].*$/, "");
  }

  function isLoaded(relPath) {
    const url = resolveUrl(relPath);
    return loaded.has(cacheKey(url));
  }

  function load(relPath, options) {
    const opts = options || {};
    const checkReady = typeof opts.checkReady === "function" ? opts.checkReady : null;
    const release = document.querySelector?.("script[data-release]")?.dataset.release;
    const path = release && /^[\w-]+\.js$/.test(relPath)
      ? relPath + "?v=" + encodeURIComponent(release) : relPath;
    const url = resolveUrl(path);
    const key = cacheKey(url);

    if (!url) {
      return Promise.reject(new Error("Invalid script path"));
    }
    if (checkReady && checkReady()) {
      loaded.add(key);
      return Promise.resolve();
    }
    if (loaded.has(key)) {
      if (!checkReady || checkReady()) {
        return Promise.resolve();
      }
      loaded.delete(key);
    }
    if (inFlight.has(key)) {
      return inFlight.get(key);
    }

    const promise = new Promise((resolve, reject) => {
      const parent = document.head || document.documentElement || document.body;
      if (!parent || typeof document.createElement !== "function") {
        inFlight.delete(key);
        reject(new Error("Cannot inject script element"));
        return;
      }
      const script = document.createElement("script");
      script.src = url;
      script.async = true;

      script.onload = () => {
        inFlight.delete(key);
        if (checkReady && !checkReady()) {
          if (script.parentNode) script.parentNode.removeChild(script);
          reject(new Error("Script loaded without expected global: " + relPath));
          return;
        }
        loaded.add(key);
        resolve();
      };

      script.onerror = () => {
        inFlight.delete(key);
        if (script.parentNode) script.parentNode.removeChild(script);
        reject(new Error("Failed to load script: " + relPath));
      };

      parent.appendChild(script);
    });

    inFlight.set(key, promise);
    return promise;
  }

  window.QuizScriptLoader = {
    resolveUrl,
    isLoaded,
    load,
  };
})();
