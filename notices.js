/* Passphrase-holder popup notice viewer (fetches active notices from /api/notices). */
(function () {
  "use strict";

  const SHARED_SYNC_KEY = "medical_quiz_shared_sync_key_v1";
  const DISMISSED_KEY = "medical_quiz_dismissed_notices_v1";
  const MAX_DISMISSED_IDS = 100;
  const CLOUD_SUPPORTED = location.protocol === "http:" || location.protocol === "https:";

  let inFlightPromise = null;
  let activeNoticeIds = [];

  function resolvePassphrase() {
    try {
      const shared = (localStorage.getItem(SHARED_SYNC_KEY) || "").trim();
      if (shared.length >= 6) return shared;
      const courses = Object.keys(window.QuizCourses || {});
      for (let i = 0; i < courses.length; i++) {
        const raw = localStorage.getItem(`${courses[i]}_quiz_sync_cfg_v1`);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        const k = parsed && typeof parsed.key === "string" ? parsed.key.trim() : "";
        if (k.length >= 6) return k;
      }
    } catch {}
    return "";
  }

  function readDismissedIds() {
    try {
      const raw = localStorage.getItem(DISMISSED_KEY);
      if (!raw) return new Set();
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return new Set();
      return new Set(arr.map(n => Number(n)).filter(n => Number.isFinite(n) && n > 0));
    } catch {
      return new Set();
    }
  }

  function saveDismissedIds(idsSet) {
    try {
      const arr = Array.from(idsSet).slice(-MAX_DISMISSED_IDS);
      localStorage.setItem(DISMISSED_KEY, JSON.stringify(arr));
    } catch {}
  }

  function formatNoticeTime(ts) {
    const n = Number(ts || 0);
    if (!n) return "";
    const d = new Date(n);
    const pad = v => String(v).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function ensureDialog() {
    let dialog = document.getElementById("adminNoticeModal");
    if (dialog) return dialog;

    dialog = document.createElement("dialog");
    dialog.id = "adminNoticeModal";
    dialog.className = "modal-dialog notice-popup-dialog";
    dialog.setAttribute("aria-labelledby", "adminNoticeModalTitle");

    const card = document.createElement("div");
    card.className = "modal-card";

    const header = document.createElement("div");
    header.className = "modal-header";

    const heading = document.createElement("h2");
    heading.id = "adminNoticeModalTitle";
    heading.textContent = "管理员通知";

    const closeBtn = document.createElement("button");
    closeBtn.id = "btnCloseAdminNotice";
    closeBtn.className = "icon-btn";
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "关闭通知");
    closeBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>`;

    header.appendChild(heading);
    header.appendChild(closeBtn);

    const body = document.createElement("div");
    body.id = "adminNoticeModalBody";
    body.className = "modal-body notice-popup-body";

    const footer = document.createElement("div");
    footer.className = "notice-popup-footer";

    const ackBtn = document.createElement("button");
    ackBtn.id = "btnAckAdminNotice";
    ackBtn.className = "btn-primary notice-popup-ack-btn";
    ackBtn.type = "button";
    ackBtn.textContent = "我知道了";

    footer.appendChild(ackBtn);

    card.appendChild(header);
    card.appendChild(body);
    card.appendChild(footer);
    dialog.appendChild(card);
    document.body.appendChild(dialog);

    const dismissAndClose = () => {
      if (activeNoticeIds.length) {
        const dismissed = readDismissedIds();
        activeNoticeIds.forEach(id => dismissed.add(id));
        saveDismissedIds(dismissed);
        activeNoticeIds = [];
      }
      if (window.FocusManager && typeof window.FocusManager.closeModalDialog === "function") {
        window.FocusManager.closeModalDialog(dialog);
      } else if (dialog.open) {
        dialog.close();
      }
    };

    closeBtn.addEventListener("click", dismissAndClose);
    ackBtn.addEventListener("click", dismissAndClose);
    dialog.addEventListener("cancel", e => {
      e.preventDefault();
      dismissAndClose();
    });

    return dialog;
  }

  function showNoticesModal(unread) {
    if (!unread.length || !document.body) return;
    const dialog = ensureDialog();
    const heading = document.getElementById("adminNoticeModalTitle");
    const body = document.getElementById("adminNoticeModalBody");
    const ackBtn = document.getElementById("btnAckAdminNotice");
    if (!heading || !body) return;

    heading.textContent = unread.length === 1
      ? (unread[0].title || "管理员通知")
      : `管理员通知（${unread.length} 条）`;

    body.innerHTML = "";
    unread.forEach(item => {
      const card = document.createElement("article");
      card.className = "notice-popup-item";

      if (unread.length > 1) {
        const titleEl = document.createElement("h3");
        titleEl.className = "notice-popup-item-title";
        titleEl.textContent = item.title || "管理员通知";
        card.appendChild(titleEl);
      }

      const timeStr = formatNoticeTime(item.updatedAt || item.createdAt);
      if (timeStr) {
        const metaEl = document.createElement("div");
        metaEl.className = "notice-popup-item-time";
        metaEl.textContent = timeStr;
        card.appendChild(metaEl);
      }

      const contentEl = document.createElement("div");
      contentEl.className = "notice-popup-item-content";
      contentEl.textContent = item.content || "";
      card.appendChild(contentEl);

      body.appendChild(card);
    });

    activeNoticeIds = unread.map(n => Number(n.id)).filter(n => Number.isFinite(n) && n > 0);

    if (dialog.open) return;
    if (window.FocusManager && typeof window.FocusManager.openModalDialog === "function") {
      window.FocusManager.openModalDialog(dialog, document.activeElement, ackBtn);
    } else if (typeof dialog.showModal === "function") {
      dialog.showModal();
      ackBtn?.focus();
    }
  }

  function checkNotices() {
    if (!CLOUD_SUPPORTED) return Promise.resolve();
    const key = resolvePassphrase();
    if (key.length < 6) return Promise.resolve();
    if (inFlightPromise) return inFlightPromise;

    const p = (async () => {
      try {
        const res = await fetch("/api/notices", {
          method: "GET",
          headers: { "X-Sync-Key": key },
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        const list = Array.isArray(data?.notices) ? data.notices : [];
        if (!list.length) return;
        const dismissed = readDismissedIds();
        const unread = list.filter(n => n && Number.isFinite(Number(n.id)) && !dismissed.has(Number(n.id)));
        if (unread.length) {
          showNoticesModal(unread);
        }
      } catch {}
    })().finally(() => {
      if (inFlightPromise === p) inFlightPromise = null;
    });

    inFlightPromise = p;
    return p;
  }

  window.QuizNotices = { check: checkNotices };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => { checkNotices(); }, { once: true });
  } else {
    checkNotices();
  }
})();
