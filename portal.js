(function () {
  const SHARED_SYNC_KEY = "medical_quiz_shared_sync_key_v1";
  const VIEW_MODE_KEY = "portal_course_view";
  const CLOUD_SUPPORTED = location.protocol === "http:" || location.protocol === "https:";
  const isFileProto = location.protocol === "file:";
  const COURSES = Object.entries(window.QuizCourses || {}).map(([key, cfg]) => {
    const entry = cfg.portalEntry || cfg.page || `${key}/`;
    const href = isFileProto && entry.endsWith("/") ? `${entry}index.html` : entry;
    const quizHref = cfg.page || `${key}/index.html`;
    return {
      key,
      pfx: cfg.portalPrefix || key,
      memKey: `${key}_quiz_memory_v1`,
      sessionKey: `${key}_quiz_session_v1`,
      syncKey: `${key}_quiz_sync_cfg_v1`,
      total: Number(cfg.totalQuestions) || 0,
      label: cfg.portalTitle || cfg.name || key,
      shortLabel: cfg.name || cfg.portalTitle || key,
      href,
      quizHref,
      api: cfg.syncEndpoint || `/${key}/api/sync`,
    };
  });
  const COURSE_BY_KEY = new Map(COURSES.map(c => [c.key, c]));

  function readJson(k) {
    try {
      const raw = localStorage.getItem(k);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function toValidTimestamp(value) {
    const ts = Number(value);
    return Number.isFinite(ts) && ts > 0 ? ts : 0;
  }

  function computeStats(mem, session) {
    const recs = mem && mem.records && typeof mem.records === "object" ? mem.records : {};
    const now = Date.now();
    let done = 0, good = 0, bad = 0, due = 0, wrongBook = 0, latestTs = 0;
    Object.values(recs).forEach(r => {
      if (!r || typeof r !== "object") return;
      const ts = toValidTimestamp(r.updatedAt || r.lastReviewedAt);
      if (ts > latestTs) latestTs = ts;
      if (r.outOfScope || r.poop) return;
      if (r.status && r.status !== "unseen") {
        done++;
        if (r.nextReviewAt > 0 && r.nextReviewAt <= now) due++;
      }
      if (r.status === "correct" || r.status === "mastered") good++;
      if (r.status === "wrong" || r.status === "unmastered") bad++;
      if ((r.status === "wrong" || r.status === "unmastered" || r.status === "fuzzy") && !r.wrongResolved) wrongBook++;
    });
    const sessionTs = session && typeof session === "object" && !Array.isArray(session)
      ? toValidTimestamp(session.sessionUpdatedAt)
      : 0;
    const memTs = Math.max(
      latestTs,
      sessionTs,
      toValidTimestamp(mem && mem.sessionUpdatedAt),
      toValidTimestamp(mem && mem.updatedAt)
    );
    return { done, good, bad, due, wrongBook, latestTs: memTs };
  }

  if (window.FocusManager && typeof window.FocusManager.initHeaderOverflowMenus === "function") {
    window.FocusManager.initHeaderOverflowMenus();
  }

  const courseGrid = document.getElementById("courseGrid");
  const btnViewCard = document.getElementById("btnViewCard");
  const btnViewList = document.getElementById("btnViewList");

  function normalizeViewMode(mode) {
    return mode === "list" ? "list" : "card";
  }

  function readViewMode() {
    try {
      return normalizeViewMode(localStorage.getItem(VIEW_MODE_KEY));
    } catch (e) {
      return "card";
    }
  }

  function applyViewMode(mode, { persist = false, announce = false } = {}) {
    const next = normalizeViewMode(mode);
    if (courseGrid) courseGrid.setAttribute("data-view", next);
    if (btnViewCard) {
      const isCard = next === "card";
      btnViewCard.classList.toggle("active", isCard);
      btnViewCard.setAttribute("aria-pressed", String(isCard));
    }
    if (btnViewList) {
      const isList = next === "list";
      btnViewList.classList.toggle("active", isList);
      btnViewList.setAttribute("aria-pressed", String(isList));
    }
    if (persist) {
      try { localStorage.setItem(VIEW_MODE_KEY, next); } catch (e) {}
    }
    if (announce) {
      window.LiveAnnouncer?.announce(next === "list" ? "已切换为列表视图" : "已切换为卡片视图", "polite");
    }
  }

  applyViewMode(readViewMode());
  if (btnViewCard) {
    btnViewCard.addEventListener("click", () => applyViewMode("card", { persist: true, announce: true }));
  }
  if (btnViewList) {
    btnViewList.addEventListener("click", () => applyViewMode("list", { persist: true, announce: true }));
  }

  const courseMems = COURSES.map(c => readJson(c.memKey));
  const courseSessions = COURSES.map(c => readJson(c.sessionKey));

  // Populate live stats, titles, and entry links from course-config.js
  let totalDone = 0, totalGood = 0, totalBad = 0, totalDue = 0, totalWrong = 0;
  let resumeCourse = null;

  COURSES.forEach((c, idx) => {
    const mem = courseMems[idx];
    const st = computeStats(mem, courseSessions[idx]);
    const pct = c.total ? Math.round((st.done / c.total) * 100) : 0;
    const acc = (st.good + st.bad) > 0 ? Math.round((st.good / (st.good + st.bad)) * 100) + "%" : "—";
    const pfx = c.pfx;

    const titleEl = document.getElementById(pfx + "Title");
    if (titleEl) titleEl.textContent = c.label;
    const enterEl = document.getElementById(pfx + "EnterLink");
    if (enterEl) enterEl.href = c.href;

    document.getElementById(pfx + "ProgressText").textContent = `已完成 ${st.done.toLocaleString()} / ${c.total.toLocaleString()}`;
    document.getElementById(pfx + "ProgressPct").textContent = `${pct}%`;
    document.getElementById(pfx + "ProgressFill").style.width = `${pct}%`;
    document.getElementById(pfx + "Acc").textContent = acc;
    document.getElementById(pfx + "Due").textContent = st.due;
    document.getElementById(pfx + "Wrong").textContent = st.wrongBook;

    const pill = document.getElementById(pfx + "SyncPill");
    if (pill) pill.classList.remove("on");

    totalDone += st.done;
    totalGood += st.good;
    totalBad += st.bad;
    totalDue += st.due;
    totalWrong += st.wrongBook;

    if (st.done > 0 && (!resumeCourse || st.latestTs > resumeCourse.ts)) {
      resumeCourse = { c, ts: st.latestTs };
    }
  });

  function readLegacyKey(cfgKey) {
    const p = readJson(cfgKey);
    const k = p && typeof p.key === "string" ? p.key.trim() : "";
    return k.length >= 6 ? k : "";
  }

  function resolveSharedKey() {
    try {
      const raw = localStorage.getItem(SHARED_SYNC_KEY);
      if (raw !== null) return raw.trim();
      const found = COURSES.map(c => readLegacyKey(c.syncKey)).find(Boolean);
      if (found) {
        localStorage.setItem(SHARED_SYNC_KEY, found);
        return found;
      }
    } catch (e) {}
    return "";
  }

  function applySharedKeyToCourseCfgs(key) {
    COURSES.forEach(c => {
      const p = readJson(c.syncKey) || {};
      if (!key) {
        if (p.key) {
          try { localStorage.setItem(c.syncKey, JSON.stringify({ key: "", lastSyncedAt: 0 })); } catch (e) {}
        }
        return;
      }
      if ((p.key || "") !== key) {
        try {
          localStorage.setItem(c.syncKey, JSON.stringify({
            key,
            lastSyncedAt: 0,
            replace: false,
            baseRev: 0,
            pending: true
          }));
        } catch (e) {}
      }
    });
  }

  function refreshSyncIndicators(key) {
    const active = key.length >= 6;
    const btn = document.getElementById("btnPortalSync");
    btn.setAttribute("data-state", active ? "synced" : "off");
    btn.title = active ? "统一云同步口令（已开启 · 全部科目共用）" : "统一云同步口令（未开启）";
    btn.setAttribute("aria-label", active ? "统一云同步口令：已开启" : "统一云同步口令：未开启");
    document.getElementById("portalSyncBtnLabel").textContent = active ? "云同步 · 已开启" : "云同步口令";
    document.getElementById("btnPortalSyncSave").textContent = active ? "更换口令并校验" : "开启并校验";
    document.getElementById("btnPortalSyncDisconnect").classList.toggle("hidden", !active);
    COURSES.forEach(c => {
      const pill = document.getElementById(c.pfx + "SyncPill");
      if (!pill) return;
      pill.classList.toggle("on", active);
      const pillStatus = active ? "已开启云同步（点击管理口令）" : "未开启云同步（点击设置口令）";
      pill.title = pillStatus;
      pill.setAttribute("aria-label", `${c.shortLabel} · ${pillStatus}`);
      const labelSpan = pill.querySelector("span");
      if (labelSpan) labelSpan.textContent = active ? "已开启云同步" : "未开启同步";
    });
  }

  function setSyncStatus(text, tone) {
    const el = document.getElementById("portalSyncStatus");
    el.textContent = text;
    el.className = "sync-status-text" + (tone ? " " + tone : "");
    if (text) window.LiveAnnouncer?.announce(text, "polite");
  }

  function generateSyncKey() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
    const buf = new Uint8Array(12);
    crypto.getRandomValues(buf);
    let out = "";
    for (let i = 0; i < buf.length; i++) out += chars[buf[i] % chars.length];
    return out.slice(0, 4) + "-" + out.slice(4, 8) + "-" + out.slice(8, 12);
  }

  let activeSharedKey = resolveSharedKey();
  if (activeSharedKey.length >= 6) {
    applySharedKeyToCourseCfgs(activeSharedKey);
  }
  refreshSyncIndicators(activeSharedKey);

  const modal = document.getElementById("portalSyncModal");
  const keyInput = document.getElementById("portalSyncInput");
  const visBtn = document.getElementById("btnPortalSyncVis");
  const tabSyncLogin = document.getElementById("tabSyncLogin");
  const tabSyncApply = document.getElementById("tabSyncApply");
  const loginPanel = document.getElementById("syncTabLoginPanel");
  const applyPanel = document.getElementById("syncTabApplyPanel");

  function syncPortalKeyVis(visible) {
    keyInput.type = visible ? "text" : "password";
    if (visBtn) visBtn.setAttribute("aria-pressed", visible ? "true" : "false");
  }

  function setSyncTab(mode) {
    const isApply = mode === "apply";
    tabSyncLogin.setAttribute("aria-selected", String(!isApply));
    tabSyncApply.setAttribute("aria-selected", String(isApply));
    loginPanel.classList.toggle("hidden", isApply);
    applyPanel.classList.toggle("hidden", !isApply);
  }

  tabSyncLogin.addEventListener("click", () => {
    setSyncTab("login");
    keyInput.focus();
  });
  tabSyncApply.addEventListener("click", () => {
    setSyncTab("apply");
    document.getElementById("applyLabelInput").focus();
  });

  function openSyncModal(trigger) {
    activeSharedKey = resolveSharedKey();
    refreshSyncIndicators(activeSharedKey);
    setSyncTab("login");
    keyInput.value = activeSharedKey;
    syncPortalKeyVis(false);
    if (activeSharedKey.length >= 6) {
      setSyncStatus("当前状态：已开启全部科目共用口令，进入任一题库后会自动合并云端进度。", "good");
    } else {
      setSyncStatus("当前状态：未开启云同步（仅保存在本机浏览器）", "");
    }
    window.FocusManager.openModalDialog(
      modal,
      trigger instanceof HTMLElement ? trigger : document.activeElement,
      keyInput
    );
  }

  function closeSyncModal() {
    window.FocusManager.closeModalDialog(modal);
  }

  document.getElementById("btnPortalSync").addEventListener("click", e => openSyncModal(e.currentTarget));
  COURSES.forEach(c => {
    const pill = document.getElementById(c.pfx + "SyncPill");
    if (pill) pill.addEventListener("click", e => openSyncModal(e.currentTarget));
  });
  document.getElementById("btnClosePortalSync").addEventListener("click", closeSyncModal);
  if (new URLSearchParams(location.search).get("sync") === "1") {
    openSyncModal(document.getElementById("btnPortalSync"));
    if (location.protocol !== "file:") {
      try { history.replaceState(null, "", location.pathname); } catch (e) {}
    }
  }

  visBtn.addEventListener("click", () => {
    syncPortalKeyVis(keyInput.type === "password");
  });

  document.getElementById("btnPortalSyncSave").addEventListener("click", async () => {
    const saveBtn = document.getElementById("btnPortalSyncSave");
    const key = (keyInput.value || "").trim();
    if (key.length < 6 || key.length > 128) {
      setSyncStatus("口令长度需在 6～128 个字符之间。", "bad");
      return;
    }

    if (!CLOUD_SUPPORTED) {
      try { localStorage.setItem(SHARED_SYNC_KEY, key); } catch (e) {}
      activeSharedKey = key;
      applySharedKeyToCourseCfgs(key);
      refreshSyncIndicators(key);
      setSyncStatus("已保存统一口令（本地预览模式不请求云端，线上部署后自动生效）。", "good");
      return;
    }

    saveBtn.disabled = true;
    setSyncStatus("正在校验云端同步口令…", "mid");
    try {
      const checks = await Promise.all(COURSES.map(async c => {
        const res = await fetch(c.api, {
          method: "GET",
          headers: { "X-Sync-Key": key },
          cache: "no-store"
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error || (c.label + " HTTP " + res.status));
        }
        const json = await res.json();
        const count = json && json.data && json.data.records ? Object.keys(json.data.records).length : 0;
        return c.shortLabel.split("与")[0] + "云端 " + count + " 题";
      }));
      try { localStorage.setItem(SHARED_SYNC_KEY, key); } catch (e) {}
      activeSharedKey = key;
      applySharedKeyToCourseCfgs(key);
      refreshSyncIndicators(key);
      setSyncStatus("校验通过，已开启全部科目同步（" + checks.join(" · ") + "）。进入题库后自动合并。", "good");
      checkAdminBadge(key);
    } catch (err) {
      setSyncStatus("未保存口令：" + (err && err.message ? err.message : "网络异常，请稍后重试"), "bad");
    } finally {
      saveBtn.disabled = false;
    }
  });

  document.getElementById("btnPortalSyncDisconnect").addEventListener("click", () => {
    if (!window.confirm("确定断开当前设备的云同步吗？（生化、组胚、免疫、马原与解剖五科共用同一口令，断开后五科在本机均停止同步，本地与云端已保存的进度都不会被删除）")) return;
    try { localStorage.setItem(SHARED_SYNC_KEY, ""); } catch (e) {}
    activeSharedKey = "";
    applySharedKeyToCourseCfgs("");
    keyInput.value = "";
    refreshSyncIndicators("");
    document.getElementById("btnPortalAdmin").classList.add("hidden");
    setSyncStatus("已断开全部科目云同步（本地与云端记录均已保留）。", "");
  });

  async function checkAdminBadge(key) {
    const badge = document.getElementById("btnPortalAdmin");
    if (!badge) return;
    if (!CLOUD_SUPPORTED || !key || key.length < 6) {
      badge.classList.add("hidden");
      return;
    }
    try {
      const res = await fetch("/api/admin?ping=1", {
        method: "GET",
        headers: { "X-Sync-Key": key },
        cache: "no-store"
      });
      if (res.ok) badge.classList.remove("hidden");
      else badge.classList.add("hidden");
    } catch {
      badge.classList.add("hidden");
    }
  }
  if (activeSharedKey) checkAdminBadge(activeSharedKey);

  document.getElementById("btnApplyGen").addEventListener("click", () => {
    const input = document.getElementById("applyKeyInput");
    input.value = generateSyncKey();
    input.focus();
    input.select();
  });

  document.getElementById("btnApplySubmit").addEventListener("click", async () => {
    const btn = document.getElementById("btnApplySubmit");
    const statusEl = document.getElementById("applyStatusText");
    const showApplyMsg = (msg, cls) => {
      statusEl.textContent = msg;
      statusEl.className = "sync-status-text" + (cls ? " " + cls : "");
      statusEl.classList.remove("hidden");
      if (msg) window.LiveAnnouncer?.announce(msg, "polite");
    };
    if (!CLOUD_SUPPORTED) {
      showApplyMsg("仅在线上站点支持提交口令申请。", "bad");
      return;
    }
    const label = (document.getElementById("applyLabelInput").value || "").trim();
    const passphrase = (document.getElementById("applyKeyInput").value || "").trim();
    if (!label) {
      showApplyMsg("请填写你的昵称或备注。", "bad");
      return;
    }
    if (passphrase.length < 6) {
      showApplyMsg("口令长度需在 6～128 个字符之间。", "bad");
      return;
    }
    btn.disabled = true;
    showApplyMsg("正在提交申请…", "mid");
    try {
      const res = await fetch("/api/passphrase-apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label, passphrase }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showApplyMsg(data.error || ("申请失败（HTTP " + res.status + "）"), "bad");
        return;
      }
      showApplyMsg((data.message || "申请已提交") + "（请记好你填写的口令，批准后在「已有口令登录」中输入即可开启同步）", "good");
    } catch {
      showApplyMsg("网络异常，请稍后重试。", "bad");
    } finally {
      btn.disabled = false;
    }
  });

  window.addEventListener("storage", e => {
    if (e.key === VIEW_MODE_KEY) {
      applyViewMode(e.newValue);
      return;
    }
    if (e.key !== SHARED_SYNC_KEY) return;
    activeSharedKey = (e.newValue || "").trim();
    refreshSyncIndicators(activeSharedKey);
  });

  const grandTotal = COURSES.reduce((s, c) => s + c.total, 0);
  document.getElementById("statTotalDone").textContent = `${totalDone.toLocaleString()} / ${grandTotal.toLocaleString()}`;
  document.getElementById("statTotalAcc").textContent = (totalGood + totalBad) > 0 ? Math.round((totalGood / (totalGood + totalBad)) * 100) + "%" : "—";
  document.getElementById("statTotalDue").textContent = totalDue;
  document.getElementById("statTotalWrong").textContent = totalWrong;

  const resumeBtn = document.getElementById("resumePrimaryBtn");
  const resumeLabel = document.getElementById("resumePrimaryLabel");
  if (resumeCourse) {
    resumeBtn.href = resumeCourse.c.href;
    resumeLabel.textContent = `继续上次学习 · ${resumeCourse.c.label}`;
  } else if (COURSES[0]) {
    resumeBtn.href = COURSES[0].href;
    resumeLabel.textContent = `开始刷题 · ${COURSES[0].label}`;
  }

  let inFlightReactionsPromise = null;
  function loadCourseReactions() {
    if (!CLOUD_SUPPORTED) return Promise.resolve();
    if (inFlightReactionsPromise) return inFlightReactionsPromise;
    const requestPromise = (async () => {
      try {
        const res = await fetch("/api/reactions", { method: "GET", cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (!data || !data.courses || typeof data.courses !== "object" || Array.isArray(data.courses)) return;
        const map = data.courses;
        COURSES.forEach(c => {
          const entry = map[c.key] || {};
          const downEl = document.getElementById(c.pfx + "VentDown");
          const poopEl = document.getElementById(c.pfx + "VentPoop");
          if (downEl) downEl.textContent = Math.max(0, Number(entry.thumbsDown) || 0).toLocaleString();
          if (poopEl) poopEl.textContent = Math.max(0, Number(entry.poop) || 0).toLocaleString();
          const bar = (downEl || poopEl)?.closest(".course-vent-bar");
          if (bar) bar.classList.remove("hidden");
        });
      } catch {}
    })().finally(() => {
      if (inFlightReactionsPromise === requestPromise) {
        inFlightReactionsPromise = null;
      }
    });
    inFlightReactionsPromise = requestPromise;
    return requestPromise;
  }
  loadCourseReactions();
  window.addEventListener("pageshow", event => {
    if (event && event.persisted) return loadCourseReactions();
  });

  // Intent prefetch: warm tiny manifest.json (~1.5 KB br) when hovering/touching a course entry
  if (CLOUD_SUPPORTED) {
    const prefetched = new Set();
    const prefetchManifest = href => {
      const base = href.endsWith("/") ? href : href.replace(/[^/]*$/, "");
      const url = (base || "./") + "data/manifest.json";
      if (prefetched.has(url)) return;
      prefetched.add(url);
      const link = document.createElement("link");
      link.rel = "prefetch";
      link.as = "fetch";
      link.href = url;
      document.head.appendChild(link);
    };
    [...COURSES.map(c => `${c.pfx}EnterLink`), "resumePrimaryBtn"].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      const go = () => prefetchManifest(el.getAttribute("href") || "");
      el.addEventListener("pointerenter", go, { once: true, passive: true });
      el.addEventListener("touchstart", go, { once: true, passive: true });
    });
  }

  // Portal Sidebar, Cross-Subject Search & Download Center
  const portalShell = document.getElementById("portalShell");
  const portalSidebar = document.getElementById("portalSidebar");
  const portalBackdrop = document.getElementById("portalDrawerBackdrop");
  const btnPortalNav = document.getElementById("btnPortalNav");
  const btnPortalSearchTrigger = document.getElementById("btnPortalSearchTrigger");
  const portalSearchShortcutHint = document.getElementById("portalSearchShortcutHint");
  const navPortalCourses = document.getElementById("navPortalCourses");
  const navPortalSearch = document.getElementById("navPortalSearch");
  const navPortalDownloads = document.getElementById("navPortalDownloads");
  const portalSideMaterials = document.getElementById("portalSideMaterials");
  const portalCoursesView = document.getElementById("portalCoursesView");
  const portalSearchView = document.getElementById("portalSearchView");
  const portalDownloadsView = document.getElementById("portalDownloadsView");
  const portalMain = document.getElementById("main-content");
  const mobileMq = window.matchMedia ? window.matchMedia("(max-width: 980px)") : null;

  const portalSearchInput = document.getElementById("portalSearchInput");
  const btnPortalSearchClear = document.getElementById("btnPortalSearchClear");
  const portalSearchSubtitle = document.getElementById("portalSearchSubtitle");
  const portalSearchScopeTabs = document.getElementById("portalSearchScopeTabs");
  const portalSearchCourseFilters = document.getElementById("portalSearchCourseFilters");
  const portalSearchBanner = document.getElementById("portalSearchBanner");
  const portalSearchResults = document.getElementById("portalSearchResults");
  const portalSearchMoreWrap = document.getElementById("portalSearchMoreWrap");
  const btnPortalSearchMore = document.getElementById("btnPortalSearchMore");

  if (portalSearchShortcutHint) {
    const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || "");
    portalSearchShortcutHint.textContent = isMac ? "⌘K" : "Ctrl K";
  }

  let activePortalView = "courses";
  let activeMaterialsCourse = COURSES[0] ? COURSES[0].key : "";
  let materialsBrowser = null;
  let mobileSidebarOpen = false;
  let desktopSidebarCollapsed = false;

  // Cross-subject search state (index is strictly lazy-loaded on first search interaction)
  const SEARCH_PAGE_SIZE = 50;
  let searchIndexItems = null;
  let searchIndexCounts = null;
  let searchIndexPromise = null;
  let searchIndexError = "";
  let searchScope = "all";
  let searchCourseFilter = "all";
  let searchQuery = "";
  let searchVisibleLimit = SEARCH_PAGE_SIZE;
  let searchDebounceTimer = null;
  let localRecordMap = new Map();

  function refreshLocalRecordMap() {
    const next = new Map();
    COURSES.forEach(c => {
      const mem = readJson(c.memKey);
      const recs = mem && mem.records && typeof mem.records === "object" ? mem.records : null;
      if (!recs) return;
      Object.entries(recs).forEach(([qid, r]) => {
        if (!r || typeof r !== "object") return;
        const note = typeof r.note === "string" ? r.note.trim() : "";
        const bookmarked = Boolean(r.bookmarked);
        if (!note && !bookmarked) return;
        next.set(`${c.key}:${qid}`, {
          id: qid,
          course: c.key,
          note,
          noteLower: note.toLowerCase(),
          bookmarked,
          updatedAt: Number(r.updatedAt || r.lastReviewedAt || 0) || 0,
        });
      });
    });
    localRecordMap = next;
  }
  refreshLocalRecordMap();

  function buildQuestionDeepLink(courseKey, qid) {
    const c = COURSE_BY_KEY.get(courseKey);
    const base = c ? c.quizHref : `${courseKey}/index.html`;
    return `${base}?q=${encodeURIComponent(qid)}`;
  }

  function buildMicroscopyDeepLink(mt, slideId) {
    const type = mt === "electron" ? "electron" : "light";
    return `histology/microscopy/index.html?type=${type}&slide=${encodeURIComponent(slideId)}`;
  }

  function prepareIndexItems(rawItems) {
    if (!Array.isArray(rawItems)) return [];
    return rawItems.map(raw => {
      const t = typeof raw.t === "string" ? raw.t : "";
      const e = typeof raw.e === "string" ? raw.e : "";
      const x = typeof raw.x === "string" ? raw.x : "";
      const ch = typeof raw.ch === "string" ? raw.ch : "";
      const st = typeof raw.st === "string" ? raw.st : "";
      const id = String(raw.id || "");
      const hay = `${t} ${e} ${x} ${ch} ${id}`.toLowerCase();
      return {
        id,
        c: String(raw.c || ""),
        k: raw.k === "m" ? "m" : "q",
        mt: raw.mt === "electron" ? "electron" : (raw.mt === "light" ? "light" : ""),
        ch,
        st,
        t,
        e,
        x,
        hay,
      };
    });
  }

  function ensureSearchIndex({ forceRetry = false } = {}) {
    if (searchIndexItems) return Promise.resolve(searchIndexItems);
    if (searchIndexPromise && !forceRetry) return searchIndexPromise;
    searchIndexError = "";
    renderSearchView();
    searchIndexPromise = fetch("data/search-index.json")
      .then(res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then(data => {
        if (!data || !Array.isArray(data.items)) {
          throw new Error("索引格式无效");
        }
        searchIndexItems = prepareIndexItems(data.items);
        searchIndexCounts = data.counts || null;
        if (portalSearchSubtitle && searchIndexCounts) {
          const totalStr = Number(searchIndexCounts.total || searchIndexItems.length).toLocaleString();
          const microStr = Number(searchIndexCounts.microscopy || 0).toLocaleString();
          portalSearchSubtitle.textContent = `共 ${totalStr} 条可检索内容 · ${COURSES.length} 门课程与 ${microStr} 张标本图谱`;
        }
        searchIndexError = "";
        return searchIndexItems;
      })
      .catch(err => {
        searchIndexPromise = null;
        searchIndexError = err && err.message ? err.message : "网络异常";
        return null;
      })
      .finally(() => {
        if (activePortalView === "search") {
          renderSearchView({ announce: true });
        }
      });
    return searchIndexPromise;
  }

  function tokenizeQuery(q) {
    return String(q || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  }

  function matchesAllTokens(haystack, tokens) {
    for (let i = 0; i < tokens.length; i++) {
      if (!haystack.includes(tokens[i])) return false;
    }
    return true;
  }

  function extractSnippet(text, tokens, maxLen = 190) {
    const clean = String(text || "").trim();
    if (!clean) return "";
    if (clean.length <= maxLen) return clean;
    if (!tokens.length) return clean.slice(0, maxLen).trimEnd() + "…";
    const lower = clean.toLowerCase();
    let firstIdx = -1;
    for (let i = 0; i < tokens.length; i++) {
      const idx = lower.indexOf(tokens[i]);
      if (idx >= 0 && (firstIdx === -1 || idx < firstIdx)) firstIdx = idx;
    }
    if (firstIdx === -1 || firstIdx < maxLen * 0.6) {
      return clean.slice(0, maxLen).trimEnd() + "…";
    }
    const start = Math.max(0, firstIdx - 48);
    const end = Math.min(clean.length, start + maxLen);
    return (start > 0 ? "…" : "") + clean.slice(start, end).trim() + (end < clean.length ? "…" : "");
  }

  function appendHighlightedText(container, text, tokens) {
    const str = String(text || "");
    if (!str) return;
    if (!tokens.length) {
      container.appendChild(document.createTextNode(str));
      return;
    }
    const escaped = tokens
      .slice()
      .sort((a, b) => b.length - a.length)
      .map(tok => tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const re = new RegExp(`(${escaped.join("|")})`, "gi");
    let lastIndex = 0;
    let match;
    while ((match = re.exec(str)) !== null) {
      if (match.index > lastIndex) {
        container.appendChild(document.createTextNode(str.slice(lastIndex, match.index)));
      }
      const mark = document.createElement("mark");
      mark.className = "portal-search-mark";
      mark.textContent = match[0];
      container.appendChild(mark);
      lastIndex = re.lastIndex;
      if (match[0].length === 0) break;
    }
    if (lastIndex < str.length) {
      container.appendChild(document.createTextNode(str.slice(lastIndex)));
    }
  }

  function getSearchCandidates(tokens) {
    const hasQuery = tokens.length > 0;
    const matched = [];
    const seenLocalKeys = new Set();

    if (searchIndexItems) {
      for (let i = 0; i < searchIndexItems.length; i++) {
        const item = searchIndexItems[i];
        const localKey = item.k === "q" ? `${item.c}:${item.id}` : "";
        const localRec = localKey ? localRecordMap.get(localKey) : null;
        if (localRec) seenLocalKeys.add(localKey);

        if (!hasQuery) {
          if (localRec && (localRec.note || localRec.bookmarked)) {
            matched.push({ item, localRec, score: localRec.updatedAt || 1 });
          }
          continue;
        }

        const combinedHay = localRec && localRec.noteLower ? `${item.hay} ${localRec.noteLower}` : item.hay;
        if (!matchesAllTokens(combinedHay, tokens)) continue;

        let score = 10;
        const primaryLower = `${item.t} ${item.e}`.toLowerCase();
        if (matchesAllTokens(primaryLower, tokens)) score += 20;
        if (localRec && localRec.noteLower && matchesAllTokens(localRec.noteLower, tokens)) score += 15;
        if (localRec && localRec.bookmarked) score += 5;
        matched.push({ item, localRec, score });
      }
    }

    // Include local notes/bookmarks even before the static index loads (or if it failed to load)
    localRecordMap.forEach((localRec, localKey) => {
      if (seenLocalKeys.has(localKey)) return;
      if (hasQuery) {
        const fallbackHay = `${localRec.noteLower} ${localRec.id.toLowerCase()} ${localRec.course}`;
        if (!matchesAllTokens(fallbackHay, tokens)) return;
      }
      matched.push({
        item: {
          id: localRec.id,
          c: localRec.course,
          k: "q",
          mt: "",
          ch: "",
          st: "题目",
          t: "",
          e: "",
          x: "",
          hay: "",
        },
        localRec,
        score: localRec.updatedAt || 12,
      });
    });

    if (hasQuery) {
      matched.sort((a, b) => b.score - a.score);
    } else {
      matched.sort((a, b) => (b.localRec?.updatedAt || 0) - (a.localRec?.updatedAt || 0));
    }
    return matched;
  }

  function itemMatchesScope(entry, scope) {
    if (scope === "question") return entry.item.k === "q";
    if (scope === "microscopy") return entry.item.k === "m";
    if (scope === "notes") return Boolean(entry.localRec && entry.localRec.note);
    if (scope === "bookmarks") return Boolean(entry.localRec && entry.localRec.bookmarked);
    return true;
  }

  function renderSearchBanner() {
    if (!portalSearchBanner) return;
    portalSearchBanner.innerHTML = "";
    portalSearchBanner.classList.remove("is-error");

    if (searchIndexPromise && !searchIndexItems) {
      portalSearchBanner.textContent = "正在加载全站检索索引（首次打开加载一次，后续离线秒查）…";
      portalSearchBanner.classList.remove("hidden");
      return;
    }
    if (searchIndexError && !searchIndexItems) {
      portalSearchBanner.classList.add("is-error");
      const msg = document.createElement("span");
      msg.textContent = `全站题库索引加载失败（${searchIndexError}），当前仍可检索本机已保存的笔记与收藏。`;
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "portal-search-retry-btn";
      retryBtn.textContent = "重试加载";
      retryBtn.addEventListener("click", () => ensureSearchIndex({ forceRetry: true }));
      portalSearchBanner.appendChild(msg);
      portalSearchBanner.appendChild(retryBtn);
      portalSearchBanner.classList.remove("hidden");
      return;
    }
    portalSearchBanner.classList.add("hidden");
  }

  function renderSearchResultRow(entry, tokens) {
    const { item, localRec } = entry;
    const courseObj = COURSE_BY_KEY.get(item.c);
    const courseName = courseObj ? courseObj.shortLabel : item.c;
    const isMicroscopy = item.k === "m";
    const isNoteFocused = searchScope === "notes" || (localRec && localRec.note && tokens.length > 0 && matchesAllTokens(localRec.noteLower, tokens));

    const article = document.createElement("article");
    article.className = "portal-search-row";

    const body = document.createElement("div");
    body.className = "portal-search-row-body";

    const meta = document.createElement("div");
    meta.className = "portal-search-meta";
    const metaParts = [courseName];
    if (isMicroscopy) {
      metaParts.push("标本识图", item.mt === "electron" ? "电镜" : "光镜");
      if (item.ch) metaParts.push(item.ch);
    } else {
      if (isNoteFocused) metaParts.push("我的笔记");
      else if (item.st) metaParts.push(item.st);
      if (item.ch) metaParts.push(item.ch);
      else if (!item.t) metaParts.push(`题目 ${item.id}`);
    }
    meta.appendChild(document.createTextNode(metaParts.join(" · ")));
    if (localRec && localRec.bookmarked) {
      const sep = document.createTextNode(" · ");
      const badge = document.createElement("span");
      badge.className = "portal-search-badge";
      badge.textContent = "已收藏";
      meta.appendChild(sep);
      meta.appendChild(badge);
    }
    body.appendChild(meta);

    // Choose the most informative primary snippet to display
    const primaryP = document.createElement("p");
    primaryP.className = "portal-search-snippet";

    if (isNoteFocused && localRec && localRec.note) {
      appendHighlightedText(primaryP, extractSnippet(localRec.note, tokens, 220), tokens);
      body.appendChild(primaryP);
      const stemText = item.t || item.e;
      if (stemText) {
        const subP = document.createElement("p");
        subP.className = "portal-search-sub-snippet";
        subP.appendChild(document.createTextNode("原题："));
        appendHighlightedText(subP, extractSnippet(stemText, tokens, 140), tokens);
        body.appendChild(subP);
      }
    } else if (isMicroscopy) {
      const labelCombined = item.t && item.e ? `${item.t}（${item.e}）` : (item.t || item.e);
      const showDescPrimary = item.x && tokens.length > 0 && matchesAllTokens(item.x.toLowerCase(), tokens) && !matchesAllTokens(labelCombined.toLowerCase(), tokens);
      if (showDescPrimary) {
        appendHighlightedText(primaryP, extractSnippet(item.x, tokens, 200), tokens);
        body.appendChild(primaryP);
        if (labelCombined) {
          const subP = document.createElement("p");
          subP.className = "portal-search-sub-snippet";
          appendHighlightedText(subP, extractSnippet(labelCombined, tokens, 150), tokens);
          body.appendChild(subP);
        }
      } else {
        appendHighlightedText(primaryP, extractSnippet(labelCombined || item.x, tokens, 200), tokens);
        body.appendChild(primaryP);
        if (item.x) {
          const subP = document.createElement("p");
          subP.className = "portal-search-sub-snippet";
          appendHighlightedText(subP, extractSnippet(item.x, tokens, 150), tokens);
          body.appendChild(subP);
        }
      }
    } else {
      const primaryCombined = item.e && item.t ? `${item.e} ${item.t}` : (item.t || item.e || `题目 ${item.id}`);
      const preferZhFirst = item.t && (!tokens.length || matchesAllTokens(item.t.toLowerCase(), tokens) || !item.e);
      const displayStem = preferZhFirst
        ? (item.e ? `${item.t} ${item.e}` : item.t)
        : primaryCombined;
      appendHighlightedText(primaryP, extractSnippet(displayStem || `题目 ${item.id}`, tokens, 210), tokens);
      body.appendChild(primaryP);

      if (item.x && tokens.length > 0 && matchesAllTokens(item.x.toLowerCase(), tokens) && !matchesAllTokens(displayStem.toLowerCase(), tokens)) {
        const subP = document.createElement("p");
        subP.className = "portal-search-sub-snippet";
        subP.appendChild(document.createTextNode("匹配内容："));
        appendHighlightedText(subP, extractSnippet(item.x, tokens, 150), tokens);
        body.appendChild(subP);
      } else if (localRec && localRec.note) {
        const subP = document.createElement("p");
        subP.className = "portal-search-sub-snippet";
        subP.appendChild(document.createTextNode("笔记："));
        appendHighlightedText(subP, extractSnippet(localRec.note, tokens, 140), tokens);
        body.appendChild(subP);
      }
    }

    const link = document.createElement("a");
    link.className = "portal-search-jump";
    link.href = isMicroscopy ? buildMicroscopyDeepLink(item.mt, item.id) : buildQuestionDeepLink(item.c, item.id);
    link.textContent = isMicroscopy ? "查看切片 →" : "跳转到本题 →";

    article.appendChild(body);
    article.appendChild(link);
    return article;
  }

  function renderSearchView({ announce = false } = {}) {
    if (!portalSearchView || !portalSearchResults) return;
    renderSearchBanner();

    if (btnPortalSearchClear) {
      btnPortalSearchClear.classList.toggle("hidden", !searchQuery.trim());
    }

    const tokens = tokenizeQuery(searchQuery);
    const hasQuery = tokens.length > 0;
    const isPersonalScope = searchScope === "notes" || searchScope === "bookmarks";
    const candidates = getSearchCandidates(tokens);

    // Compute scope counts (ignoring current course filter for tabs so user sees total per scope)
    const scopeCounts = { all: 0, question: 0, microscopy: 0, notes: 0, bookmarks: 0 };
    if (hasQuery) {
      for (let i = 0; i < candidates.length; i++) {
        const entry = candidates[i];
        scopeCounts.all++;
        if (entry.item.k === "q") scopeCounts.question++;
        if (entry.item.k === "m") scopeCounts.microscopy++;
        if (entry.localRec && entry.localRec.note) scopeCounts.notes++;
        if (entry.localRec && entry.localRec.bookmarked) scopeCounts.bookmarks++;
      }
    } else {
      localRecordMap.forEach(r => {
        if (r.note) scopeCounts.notes++;
        if (r.bookmarked) scopeCounts.bookmarks++;
      });
    }

    if (portalSearchScopeTabs) {
      portalSearchScopeTabs.querySelectorAll(".portal-search-tab").forEach(btn => {
        const sc = btn.dataset.scope;
        const active = sc === searchScope;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-selected", String(active));
        const countEl = btn.querySelector(".tab-count");
        if (countEl) {
          const showCount = hasQuery || sc === "notes" || sc === "bookmarks";
          countEl.textContent = showCount ? `(${scopeCounts[sc] || 0})` : "";
        }
      });
    }

    // Filter by active scope first to compute per-course counts
    const scopedEntries = (hasQuery || isPersonalScope)
      ? candidates.filter(entry => itemMatchesScope(entry, searchScope))
      : [];

    const courseCounts = new Map(COURSES.map(c => [c.key, 0]));
    for (let i = 0; i < scopedEntries.length; i++) {
      const ck = scopedEntries[i].item.c;
      if (courseCounts.has(ck)) courseCounts.set(ck, courseCounts.get(ck) + 1);
    }

    if (portalSearchCourseFilters) {
      portalSearchCourseFilters.innerHTML = "";
      const allBtn = document.createElement("button");
      allBtn.type = "button";
      allBtn.className = "portal-search-course-chip" + (searchCourseFilter === "all" ? " active" : "");
      allBtn.setAttribute("aria-pressed", String(searchCourseFilter === "all"));
      allBtn.textContent = "全部学科";
      allBtn.addEventListener("click", () => {
        searchCourseFilter = "all";
        searchVisibleLimit = SEARCH_PAGE_SIZE;
        renderSearchView({ announce: true });
      });
      portalSearchCourseFilters.appendChild(allBtn);

      COURSES.forEach(c => {
        const cnt = courseCounts.get(c.key) || 0;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "portal-search-course-chip" + (searchCourseFilter === c.key ? " active" : "");
        btn.setAttribute("aria-pressed", String(searchCourseFilter === c.key));
        btn.textContent = (hasQuery || isPersonalScope) ? `${c.shortLabel} (${cnt})` : c.shortLabel;
        btn.addEventListener("click", () => {
          searchCourseFilter = c.key;
          searchVisibleLimit = SEARCH_PAGE_SIZE;
          renderSearchView({ announce: true });
        });
        portalSearchCourseFilters.appendChild(btn);
      });
    }

    const finalEntries = searchCourseFilter === "all"
      ? scopedEntries
      : scopedEntries.filter(entry => entry.item.c === searchCourseFilter);

    portalSearchResults.innerHTML = "";

    if (!hasQuery && !isPersonalScope) {
      const empty = document.createElement("div");
      empty.className = "portal-search-empty";
      const heading = document.createElement("strong");
      heading.textContent = "输入中英文关键词，一次检索 5 门课程、452 张标本图谱与个人笔记";
      const desc = document.createElement("div");
      desc.textContent = "支持多关键词空格组合查询，或直接切换到「我的笔记」「我的收藏」浏览各科已记录内容。";
      empty.appendChild(heading);
      empty.appendChild(desc);

      const examples = document.createElement("div");
      examples.className = "portal-search-examples";
      ["macrophage", "mitochondria", "巨噬细胞", "线粒体", "MHC", "collagen"].forEach(term => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "portal-search-example-btn";
        btn.textContent = term;
        btn.addEventListener("click", () => {
          searchQuery = term;
          searchVisibleLimit = SEARCH_PAGE_SIZE;
          if (portalSearchInput) portalSearchInput.value = term;
          renderSearchView({ announce: true });
          portalSearchInput?.focus();
        });
        examples.appendChild(btn);
      });
      empty.appendChild(examples);
      portalSearchResults.appendChild(empty);
      if (portalSearchMoreWrap) portalSearchMoreWrap.classList.add("hidden");
      return;
    }

    if (finalEntries.length === 0) {
      const empty = document.createElement("div");
      empty.className = "portal-search-empty";
      const heading = document.createElement("strong");
      if (isPersonalScope && !hasQuery) {
        heading.textContent = searchScope === "notes" ? "暂未找到已保存的个人笔记" : "暂未找到已收藏的题目";
      } else {
        heading.textContent = "未找到匹配的内容";
      }
      const desc = document.createElement("div");
      desc.textContent = isPersonalScope && !hasQuery
        ? "在任意课程刷题时添加笔记或点击收藏后，会在这里自动汇总显示。"
        : "可以尝试更短的关键词、切换中英文术语，或取消学科/范围筛选。";
      empty.appendChild(heading);
      empty.appendChild(desc);
      portalSearchResults.appendChild(empty);
      if (portalSearchMoreWrap) portalSearchMoreWrap.classList.add("hidden");
      if (announce) {
        window.LiveAnnouncer?.announce("未找到匹配结果", "polite");
      }
      return;
    }

    const frag = document.createDocumentFragment();
    const visibleCount = Math.min(finalEntries.length, searchVisibleLimit);
    for (let i = 0; i < visibleCount; i++) {
      frag.appendChild(renderSearchResultRow(finalEntries[i], tokens));
    }
    portalSearchResults.appendChild(frag);

    if (portalSearchMoreWrap && btnPortalSearchMore) {
      const remaining = finalEntries.length - visibleCount;
      portalSearchMoreWrap.classList.toggle("hidden", remaining <= 0);
      if (remaining > 0) {
        btnPortalSearchMore.textContent = `加载更多结果（剩余 ${remaining.toLocaleString()} 条）`;
      }
    }

    if (announce) {
      window.LiveAnnouncer?.announce(`找到 ${finalEntries.length} 条匹配结果`, "polite");
    }
  }

  if (portalSearchScopeTabs) {
    portalSearchScopeTabs.addEventListener("click", e => {
      const btn = e.target.closest(".portal-search-tab");
      if (!btn || !btn.dataset.scope) return;
      searchScope = btn.dataset.scope;
      searchVisibleLimit = SEARCH_PAGE_SIZE;
      renderSearchView({ announce: true });
    });
  }

  if (portalSearchInput) {
    portalSearchInput.addEventListener("input", e => {
      searchQuery = e.target.value || "";
      searchVisibleLimit = SEARCH_PAGE_SIZE;
      if (searchDebounceTimer !== null) clearTimeout(searchDebounceTimer);
      searchDebounceTimer = setTimeout(() => {
        searchDebounceTimer = null;
        renderSearchView({ announce: true });
      }, 80);
    });
    portalSearchInput.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        if (portalSearchInput.value) {
          e.preventDefault();
          searchQuery = "";
          portalSearchInput.value = "";
          searchVisibleLimit = SEARCH_PAGE_SIZE;
          renderSearchView({ announce: true });
        } else {
          portalSearchInput.blur();
        }
      }
    });
  }

  if (btnPortalSearchClear) {
    btnPortalSearchClear.addEventListener("click", () => {
      searchQuery = "";
      searchVisibleLimit = SEARCH_PAGE_SIZE;
      if (portalSearchInput) {
        portalSearchInput.value = "";
        portalSearchInput.focus();
      }
      renderSearchView({ announce: true });
    });
  }

  if (btnPortalSearchMore) {
    btnPortalSearchMore.addEventListener("click", () => {
      searchVisibleLimit += SEARCH_PAGE_SIZE;
      renderSearchView();
    });
  }

  if (portalSideMaterials) {
    portalSideMaterials.innerHTML = "";
    COURSES.forEach(c => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "portal-side-course-btn";
      btn.dataset.materialsCourse = c.key;
      const label = document.createElement("span");
      label.textContent = c.shortLabel;
      btn.appendChild(label);
      btn.addEventListener("click", () => {
        setPortalView("downloads", c.key);
        closeMobileSidebar({ restoreFocus: false, focusTarget: portalMain });
      });
      portalSideMaterials.appendChild(btn);
    });
  }

  function syncSidebarNavUI() {
    const isCourses = activePortalView === "courses";
    const isSearch = activePortalView === "search";
    const isDownloads = activePortalView === "downloads";
    if (navPortalCourses) {
      navPortalCourses.classList.toggle("active", isCourses);
      if (isCourses) navPortalCourses.setAttribute("aria-current", "page");
      else navPortalCourses.removeAttribute("aria-current");
    }
    if (navPortalSearch) {
      navPortalSearch.classList.toggle("active", isSearch);
      if (isSearch) navPortalSearch.setAttribute("aria-current", "page");
      else navPortalSearch.removeAttribute("aria-current");
    }
    if (navPortalDownloads) {
      navPortalDownloads.classList.toggle("active", isDownloads);
      if (isDownloads) navPortalDownloads.setAttribute("aria-current", "page");
      else navPortalDownloads.removeAttribute("aria-current");
    }
    if (portalSideMaterials) {
      portalSideMaterials.querySelectorAll(".portal-side-course-btn").forEach(btn => {
        const active = isDownloads && btn.dataset.materialsCourse === activeMaterialsCourse;
        btn.classList.toggle("active", active);
        if (active) btn.setAttribute("aria-current", "true");
        else btn.removeAttribute("aria-current");
      });
    }
  }

  function isMobilePortal() {
    return mobileMq ? mobileMq.matches : window.innerWidth <= 980;
  }

  function syncNavToggleAria() {
    if (!btnPortalNav) return;
    const expanded = isMobilePortal() ? mobileSidebarOpen : !desktopSidebarCollapsed;
    btnPortalNav.setAttribute("aria-expanded", String(expanded));
  }

  function openMobileSidebar(trigger) {
    if (!portalShell || !portalSidebar || !isMobilePortal()) return;
    mobileSidebarOpen = true;
    portalShell.classList.add("sidebar-open");
    if (portalBackdrop) portalBackdrop.classList.remove("hidden");
    syncNavToggleAria();
    window.FocusManager?.setOverlayDrawerState(portalSidebar, true, {
      trigger: trigger || btnPortalNav,
      backdrop: portalBackdrop,
      label: "站点导航",
      onClose: () => closeMobileSidebar({ restoreFocus: true }),
    });
  }

  function closeMobileSidebar({ restoreFocus = true, focusTarget = null } = {}) {
    if (!portalShell || !portalSidebar) return;
    if (!mobileSidebarOpen) return;
    mobileSidebarOpen = false;
    portalShell.classList.remove("sidebar-open");
    if (portalBackdrop) portalBackdrop.classList.add("hidden");
    syncNavToggleAria();
    window.FocusManager?.setOverlayDrawerState(portalSidebar, false, { restoreFocus });
    if (!restoreFocus && focusTarget) {
      const target = typeof focusTarget === "function" ? focusTarget() : focusTarget;
      if (target instanceof HTMLElement && target.isConnected) {
        if (!target.hasAttribute("tabindex")) {
          target.setAttribute("tabindex", "-1");
        }
        target.focus({ preventScroll: true });
      }
    }
  }

  function updatePortalHistory(view, courseId) {
    if (isFileProto) return;
    try {
      const url = new URL(location.href);
      if (view === "downloads") {
        url.searchParams.set("view", "downloads");
        if (courseId) url.searchParams.set("course", courseId);
        else url.searchParams.delete("course");
      } else if (view === "search") {
        url.searchParams.set("view", "search");
        url.searchParams.delete("course");
      } else {
        url.searchParams.delete("view");
        url.searchParams.delete("course");
      }
      const next = url.pathname + url.search + url.hash;
      const cur = location.pathname + location.search + location.hash;
      if (next !== cur) history.pushState({ view, course: courseId }, "", next);
    } catch {}
  }

  function ensureMaterialsBrowser(courseId) {
    if (!portalDownloadsView || !window.QuizMaterials || typeof window.QuizMaterials.createBrowser !== "function") {
      return null;
    }
    if (!materialsBrowser) {
      materialsBrowser = window.QuizMaterials.createBrowser(portalDownloadsView, {
        mode: "hub",
        courseId,
        onCourseChange(nextId) {
          activeMaterialsCourse = nextId;
          syncSidebarNavUI();
          updatePortalHistory("downloads", nextId);
        },
      });
    }
    return materialsBrowser;
  }

  function setPortalView(view, courseId, { pushHistory = true, focusSearch = false } = {}) {
    const isDownloads = view === "downloads";
    const isSearch = view === "search";
    const validCourse = courseId && COURSES.some(c => c.key === courseId)
      ? courseId
      : (activeMaterialsCourse || (COURSES[0] ? COURSES[0].key : ""));
    activePortalView = isDownloads ? "downloads" : (isSearch ? "search" : "courses");
    if (isDownloads) activeMaterialsCourse = validCourse;

    if (portalCoursesView) portalCoursesView.classList.toggle("hidden", isDownloads || isSearch);
    if (portalSearchView) portalSearchView.classList.toggle("hidden", !isSearch);
    if (portalDownloadsView) portalDownloadsView.classList.toggle("hidden", !isDownloads);
    syncSidebarNavUI();

    if (isSearch) {
      refreshLocalRecordMap();
      renderSearchView();
      ensureSearchIndex();
      if (focusSearch && portalSearchInput) {
        portalSearchInput.focus();
        portalSearchInput.select();
      }
      if (portalMain) window.scrollTo({ top: 0, behavior: "auto" });
    } else if (isDownloads) {
      const browser = ensureMaterialsBrowser(validCourse);
      if (browser) browser.load(validCourse, "", { resetQuery: true });
      if (portalMain) window.scrollTo({ top: 0, behavior: "auto" });
    }
    if (pushHistory) {
      updatePortalHistory(activePortalView, isDownloads ? validCourse : "");
    }
  }

  if (btnPortalNav) {
    btnPortalNav.addEventListener("click", e => {
      if (isMobilePortal()) {
        if (mobileSidebarOpen) closeMobileSidebar({ restoreFocus: true });
        else openMobileSidebar(e.currentTarget);
      } else {
        desktopSidebarCollapsed = !desktopSidebarCollapsed;
        portalShell?.classList.toggle("sidebar-collapsed", desktopSidebarCollapsed);
        syncNavToggleAria();
      }
    });
  }
  if (portalBackdrop) {
    portalBackdrop.addEventListener("click", () => closeMobileSidebar({ restoreFocus: true }));
  }
  if (navPortalCourses) {
    navPortalCourses.addEventListener("click", () => {
      setPortalView("courses");
      closeMobileSidebar({ restoreFocus: false, focusTarget: portalMain });
    });
  }
  if (navPortalSearch) {
    navPortalSearch.addEventListener("click", () => {
      setPortalView("search", "", { focusSearch: true });
      closeMobileSidebar({ restoreFocus: false });
    });
  }
  if (btnPortalSearchTrigger) {
    btnPortalSearchTrigger.addEventListener("click", () => {
      setPortalView("search", "", { focusSearch: true });
      closeMobileSidebar({ restoreFocus: false });
    });
  }
  if (navPortalDownloads) {
    navPortalDownloads.addEventListener("click", () => {
      setPortalView("downloads", activeMaterialsCourse);
      closeMobileSidebar({ restoreFocus: false, focusTarget: portalMain });
    });
  }
  const portalBrandLink = document.querySelector(".portal-brand");
  if (portalBrandLink) {
    portalBrandLink.addEventListener("click", e => {
      if (activePortalView !== "courses") {
        e.preventDefault();
        setPortalView("courses");
      }
    });
  }

  document.addEventListener("keydown", e => {
    if (e.defaultPrevented) return;
    const modalOpen = modal && modal.open;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") {
      if (modalOpen) return;
      e.preventDefault();
      setPortalView("search", "", { focusSearch: true });
      closeMobileSidebar({ restoreFocus: false });
      return;
    }
    if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (modalOpen) return;
      const target = e.target;
      const inEditable = target instanceof HTMLElement && (
        target.isContentEditable ||
        target.closest("input, textarea, select")
      );
      if (inEditable) return;
      e.preventDefault();
      setPortalView("search", "", { focusSearch: true });
      closeMobileSidebar({ restoreFocus: false });
    }
  });

  function handlePortalResize() {
    if (!isMobilePortal() && mobileSidebarOpen) {
      closeMobileSidebar({ restoreFocus: false });
    }
    syncNavToggleAria();
  }
  if (mobileMq && typeof mobileMq.addEventListener === "function") {
    mobileMq.addEventListener("change", handlePortalResize);
  } else {
    window.addEventListener("resize", handlePortalResize);
  }
  syncNavToggleAria();

  function applyUrlPortalView({ pushHistory = false } = {}) {
    const params = new URLSearchParams(location.search);
    const v = params.get("view");
    if (v === "downloads") {
      setPortalView("downloads", params.get("course") || activeMaterialsCourse, { pushHistory });
    } else if (v === "search") {
      const initialQ = (params.get("q") || "").trim();
      if (initialQ) {
        searchQuery = initialQ;
        if (portalSearchInput) portalSearchInput.value = initialQ;
      }
      setPortalView("search", "", { pushHistory });
    } else {
      setPortalView("courses", "", { pushHistory });
    }
  }
  if (!isFileProto) {
    window.addEventListener("popstate", () => applyUrlPortalView({ pushHistory: false }));
  }
  applyUrlPortalView({ pushHistory: false });
})();
