/* Shared light/dark theme helper loaded synchronously in <head> before paint. */
(function () {
  "use strict";

  const THEME_KEY = "portal_theme";
  const COURSE_MEM_KEYS = [
    "biochem_quiz_memory_v1",
    "histology_quiz_memory_v1",
    "immunology_quiz_memory_v1",
    "mayuan_quiz_memory_v1",
    "anatomy_quiz_memory_v1",
  ];
  const listeners = new Set();

  function normalizeTheme(theme) {
    return theme === "dark" ? "dark" : "light";
  }

  function readSavedPortalTheme() {
    try {
      const raw = localStorage.getItem(THEME_KEY);
      if (raw === "dark" || raw === "light") return raw;
    } catch {}
    return null;
  }

  function readFallbackCourseTheme() {
    for (let i = 0; i < COURSE_MEM_KEYS.length; i++) {
      try {
        const raw = localStorage.getItem(COURSE_MEM_KEYS[i]);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        const t = parsed && parsed.prefs && parsed.prefs.theme;
        if (t === "dark" || t === "light") return t;
      } catch {}
    }
    return null;
  }

  function getTheme() {
    return readSavedPortalTheme() || readFallbackCourseTheme() || "light";
  }

  function applyTheme(theme) {
    const next = normalizeTheme(theme);
    document.documentElement.setAttribute("data-theme", next);
    return next;
  }

  function notify(theme) {
    listeners.forEach(fn => {
      try { fn(theme); } catch {}
    });
  }

  function syncCoursePrefs(theme, skipCourseKey) {
    const now = Date.now();
    for (let i = 0; i < COURSE_MEM_KEYS.length; i++) {
      const key = COURSE_MEM_KEYS[i];
      if (skipCourseKey && key === skipCourseKey) continue;
      try {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (parsed && parsed.prefs && typeof parsed.prefs === "object") {
          if (parsed.prefs.theme !== theme) {
            parsed.prefs.theme = theme;
            parsed.prefsUpdatedAt = now;
            localStorage.setItem(key, JSON.stringify(parsed));
          }
        }
      } catch {}
    }
  }

  function setTheme(theme, options) {
    const opts = options || {};
    const next = applyTheme(theme);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {}
    if (opts.syncCourses !== false) {
      syncCoursePrefs(next, opts.skipCourseKey || "");
    }
    notify(next);
    return next;
  }

  function toggleTheme(options) {
    const current = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
    return setTheme(current === "dark" ? "light" : "dark", options);
  }

  function subscribe(fn) {
    if (typeof fn !== "function") return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  // Apply before first paint
  applyTheme(getTheme());

  // Cross-tab synchronization
  window.addEventListener("storage", e => {
    if (e.key !== THEME_KEY) return;
    const next = applyTheme(e.newValue || "light");
    notify(next);
  });

  window.QuizTheme = {
    THEME_KEY,
    COURSE_MEM_KEYS,
    getTheme,
    readSavedPortalTheme,
    applyTheme,
    setTheme,
    toggleTheme,
    subscribe,
  };
})();
