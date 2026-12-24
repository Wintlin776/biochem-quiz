(function () {
  "use strict";

  const POLITE_ID = "srLivePolite";
  const ASSERTIVE_ID = "srLiveAssertive";

  let politeEl = null;
  let assertiveEl = null;
  const pendingFrames = { polite: null, assertive: null };
  const pendingTimers = { polite: null, assertive: null };

  function createRegion(id, role, politeness) {
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement("div");
      el.id = id;
      el.className = "sr-only";
      el.setAttribute("role", role);
      el.setAttribute("aria-live", politeness);
      el.setAttribute("aria-atomic", "true");
      document.body.appendChild(el);
    }
    return el;
  }

  function ensureMounted() {
    if (!document.body) return false;
    if (!politeEl || !document.body.contains(politeEl)) {
      politeEl = createRegion(POLITE_ID, "status", "polite");
    }
    if (!assertiveEl || !document.body.contains(assertiveEl)) {
      assertiveEl = createRegion(ASSERTIVE_ID, "alert", "assertive");
    }
    return true;
  }

  function cancelPending(level) {
    if (pendingFrames[level] !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(pendingFrames[level]);
      pendingFrames[level] = null;
    }
    if (pendingTimers[level] !== null) {
      clearTimeout(pendingTimers[level]);
      pendingTimers[level] = null;
    }
  }

  function announce(message, priority) {
    const text = String(message == null ? "" : message).replace(/\s+/g, " ").trim();
    if (!text) return;
    if (!ensureMounted()) return;

    const rawLevel = typeof priority === "object" && priority !== null
      ? priority.politeness || priority.priority
      : priority;
    const level = rawLevel === "assertive" ? "assertive" : "polite";
    const target = level === "assertive" ? assertiveEl : politeEl;
    if (!target) return;

    cancelPending(level);
    target.textContent = "";

    const commit = () => {
      pendingFrames[level] = null;
      pendingTimers[level] = null;
      target.textContent = text;
    };

    if (typeof requestAnimationFrame === "function") {
      pendingFrames[level] = requestAnimationFrame(commit);
    } else {
      pendingTimers[level] = setTimeout(commit, 16);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", ensureMounted, { once: true });
  } else {
    ensureMounted();
  }

  window.LiveAnnouncer = {
    announce,
    announcePolite(message) {
      announce(message, "polite");
    },
    announceAssertive(message) {
      announce(message, "assertive");
    },
    ensureMounted,
  };
})();
