/* Lightweight seasonal holiday skater sunset & preference gate.
 * Defers loading christmas-skater.js until after initial page boot, and skips it
 * completely after the holiday sunset, under prefers-reduced-motion, or when disabled.
 */
(function () {
  "use strict";

  const STORAGE_KEY = "medical_quiz_holiday_skater_v1";
  const HOLIDAY_SUNSET_ISO = "2026-12-27T00:00:00+08:00";
  const HOLIDAY_SUNSET_MS = Date.parse(HOLIDAY_SUNSET_ISO);
  const SKATER_REL_PATH = "christmas-skater.js";

  const GATE_SRC = (function () {
    try {
      if (document.currentScript && document.currentScript.src) {
        return document.currentScript.src;
      }
      if (typeof document.querySelectorAll === "function") {
        const scripts = document.querySelectorAll('script[src*="holiday-gate.js"]');
        if (scripts && scripts.length > 0) {
          const last = scripts[scripts.length - 1];
          return last.src || (typeof last.getAttribute === "function" ? last.getAttribute("src") : "") || "";
        }
      }
    } catch {}
    return "";
  })();

  let loadStarted = false;

  function isExpired() {
    return Date.now() >= HOLIDAY_SUNSET_MS;
  }

  function readSavedPref() {
    try {
      return window.localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  }

  function prefersReducedMotion() {
    try {
      return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    } catch {
      return false;
    }
  }

  function shouldLoad() {
    if (isExpired()) return false;
    const saved = readSavedPref();
    if (saved === "off") return false;
    if (prefersReducedMotion()) return false;
    return true;
  }

  function resolveSkaterUrl() {
    if (window.QuizScriptLoader && typeof window.QuizScriptLoader.resolveUrl === "function") {
      return window.QuizScriptLoader.resolveUrl(SKATER_REL_PATH);
    }
    if (GATE_SRC) {
      try {
        if (typeof URL === "function") {
          return new URL(SKATER_REL_PATH, GATE_SRC).href;
        }
      } catch {}
      return GATE_SRC.replace(/[^/]*$/, "") + SKATER_REL_PATH;
    }
    return SKATER_REL_PATH;
  }

  function loadNow() {
    if (loadStarted || isExpired()) return Promise.resolve(false);
    if (window.MedicalQuizHoliday) {
      loadStarted = true;
      return Promise.resolve(true);
    }
    loadStarted = true;

    if (window.QuizScriptLoader && typeof window.QuizScriptLoader.load === "function") {
      return window.QuizScriptLoader.load(SKATER_REL_PATH, {
        checkReady: () => Boolean(window.MedicalQuizHoliday),
      }).then(
        () => true,
        () => {
          loadStarted = false;
          return false;
        },
      );
    }

    return new Promise(resolve => {
      const parent = document.head || document.documentElement || document.body;
      if (!parent || typeof document.createElement !== "function") {
        loadStarted = false;
        resolve(false);
        return;
      }
      const script = document.createElement("script");
      script.src = resolveSkaterUrl();
      script.async = true;
      script.onload = () => resolve(true);
      script.onerror = () => {
        loadStarted = false;
        if (script.parentNode) script.parentNode.removeChild(script);
        resolve(false);
      };
      parent.appendChild(script);
    });
  }

  function scheduleAfterBoot() {
    if (!shouldLoad()) return;
    const kick = () => {
      if (!shouldLoad()) return;
      if (typeof window.requestIdleCallback === "function") {
        window.requestIdleCallback(() => {
          if (shouldLoad()) loadNow();
        }, { timeout: 1500 });
      } else {
        window.setTimeout(() => {
          if (shouldLoad()) loadNow();
        }, 0);
      }
    };

    if (document.readyState === "complete") {
      kick();
    } else if (typeof window.addEventListener === "function") {
      window.addEventListener("load", kick, { once: true });
    } else {
      kick();
    }
  }

  if (!isExpired()) {
    scheduleAfterBoot();
    if (typeof window.addEventListener === "function") {
      window.addEventListener("storage", e => {
        if (!e || e.key !== STORAGE_KEY || isExpired()) return;
        if (e.newValue === "on" && !loadStarted && !prefersReducedMotion()) {
          loadNow();
        }
      });
    }
  }

  window.MedicalQuizHolidayGate = {
    STORAGE_KEY,
    HOLIDAY_SUNSET_ISO,
    isExpired,
    shouldLoad,
    resolveSkaterUrl,
    loadNow,
  };
})();
