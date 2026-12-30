(function () {
  const SHARED_SYNC_KEY = "medical_quiz_shared_sync_key_v1";
  const VIEW_MODE_KEY = "portal_course_view";
  const CLOUD_SUPPORTED = location.protocol === "http:" || location.protocol === "https:";
  const isFileProto = location.protocol === "file:";
  const COURSES = Object.entries(window.QuizCourses || {}).map(([key, cfg]) => {
    const entry = cfg.portalEntry || cfg.page || `${key}/`;
    const href = isFileProto && entry.endsWith("/") ? `${entry}index.html` : entry;
    return {
      key,
      pfx: cfg.portalPrefix || key,
      memKey: `${key}_quiz_memory_v1`,
      sessionKey: `${key}_quiz_session_v1`,
      syncKey: `${key}_quiz_sync_cfg_v1`,
      total: Number(cfg.totalQuestions) || 0,
      label: (cfg.portalTitle || cfg.name || key).replace(/（中英双语）$/, ""),
      shortLabel: cfg.name || cfg.portalTitle || key,
      href,
      api: cfg.syncEndpoint || `/${key}/api/sync`,
    };
  });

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

    document.getElementById(pfx + "ProgressText").textContent = `${st.done.toLocaleString()} / ${c.total.toLocaleString()}`;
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
    document.getElementById("btnPortalSyncSave").textContent = active ? "更换口令" : "开启同步";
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
  const syncTabsEl = modal.querySelector(".sync-mode-tabs");
  const tabSyncLogin = document.getElementById("tabSyncLogin");
  const tabSyncApply = document.getElementById("tabSyncApply");
  const loginPanel = document.getElementById("syncTabLoginPanel");
  const applyPanel = document.getElementById("syncTabApplyPanel");

  function syncPortalKeyVis(visible) {
    keyInput.type = visible ? "text" : "password";
    if (visBtn) visBtn.setAttribute("aria-pressed", visible ? "true" : "false");
  }

  let syncTablist = null;

  function setSyncTab(mode) {
    const isApply = mode === "apply";
    const activeTab = isApply ? tabSyncApply : tabSyncLogin;
    if (syncTablist) {
      syncTablist.setActiveTab(activeTab);
    } else {
      tabSyncLogin.setAttribute("aria-selected", String(!isApply));
      tabSyncApply.setAttribute("aria-selected", String(isApply));
      tabSyncLogin.setAttribute("tabindex", isApply ? "-1" : "0");
      tabSyncApply.setAttribute("tabindex", isApply ? "0" : "-1");
    }
    loginPanel.classList.toggle("hidden", isApply);
    applyPanel.classList.toggle("hidden", !isApply);
  }

  if (syncTabsEl && window.FocusManager && typeof window.FocusManager.initTablist === "function") {
    syncTablist = window.FocusManager.initTablist(syncTabsEl, {
      onSelect(tab, { source }) {
        const mode = tab === tabSyncApply ? "apply" : "login";
        setSyncTab(mode);
        if (source === "click") {
          if (mode === "apply") {
            document.getElementById("applyLabelInput")?.focus();
          } else {
            keyInput.focus();
          }
        }
      },
    });
  } else {
    tabSyncLogin.addEventListener("click", () => {
      setSyncTab("login");
      keyInput.focus();
    });
    tabSyncApply.addEventListener("click", () => {
      setSyncTab("apply");
      document.getElementById("applyLabelInput")?.focus();
    });
  }

  function openSyncModal(trigger) {
    activeSharedKey = resolveSharedKey();
    refreshSyncIndicators(activeSharedKey);
    setSyncTab("login");
    keyInput.value = activeSharedKey;
    syncPortalKeyVis(false);
    if (activeSharedKey.length >= 6) {
      setSyncStatus("已开启全科同步", "good");
    } else {
      setSyncStatus("仅保存在本机", "");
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
  const gateLocked = !!(
    window.QuizAccessGate &&
    typeof window.QuizAccessGate.isUnlocked === "function" &&
    !window.QuizAccessGate.isUnlocked()
  );

  if (!gateLocked && new URLSearchParams(location.search).get("sync") === "1") {
    openSyncModal(document.getElementById("btnPortalSync"));
    if (location.protocol !== "file:") {
      try { history.replaceState(null, "", location.pathname); } catch (e) {}
    }
  }

  visBtn.addEventListener("click", () => {
    syncPortalKeyVis(keyInput.type === "password");
  });

  let onPortalAuthChange = null;
  let onPortalSiteStatusesChange = null;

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
      if (typeof onPortalAuthChange === "function") onPortalAuthChange();
      return;
    }

    saveBtn.disabled = true;
    setSyncStatus("正在校验云端同步口令…", "mid");
    try {
      const checks = await Promise.all(COURSES.map(async c => {
        const summaryUrl = c.api + (c.api.includes("?") ? "&" : "?") + "summary=1";
        const res = await fetch(summaryUrl, {
          method: "GET",
          headers: { "X-Sync-Key": key },
          cache: "no-store"
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error || (c.label + " HTTP " + res.status));
        }
        const json = await res.json();
        const count = typeof json?.recordCount === "number" && Number.isFinite(json.recordCount)
          ? json.recordCount
          : (json && json.data && json.data.records ? Object.keys(json.data.records).length : 0);
        return c.shortLabel.split("与")[0] + "云端 " + count + " 题";
      }));
      try { localStorage.setItem(SHARED_SYNC_KEY, key); } catch (e) {}
      activeSharedKey = key;
      applySharedKeyToCourseCfgs(key);
      refreshSyncIndicators(key);
      setSyncStatus("校验通过，已开启全部科目同步（" + checks.join(" · ") + "）。进入题库后自动合并。", "good");
      checkAdminBadge(key);
      window.QuizNotices?.check();
      if (typeof onPortalAuthChange === "function") onPortalAuthChange();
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
    if (typeof onPortalAuthChange === "function") onPortalAuthChange();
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
      showApplyMsg((data.message || "申请已提交") + "（请记好你填写的口令，批准后在「登录」中输入即可开启同步）", "good");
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
    if (typeof onPortalAuthChange === "function") onPortalAuthChange();
  });

  const grandTotal = COURSES.reduce((s, c) => s + c.total, 0);
  document.getElementById("statTotalDone").textContent = `${totalDone.toLocaleString()} / ${grandTotal.toLocaleString()}`;
  document.getElementById("statTotalAcc").textContent = (totalGood + totalBad) > 0 ? Math.round((totalGood / (totalGood + totalBad)) * 100) + "%" : "—";
  document.getElementById("statTotalDue").textContent = totalDue;
  document.getElementById("statTotalWrong").textContent = totalWrong;

  const resumeBtn = document.getElementById("resumePrimaryBtn");
  const resumeLabel = document.getElementById("resumePrimaryLabel");
  const courseActivityList = COURSES.map((c, idx) => ({
    c,
    st: computeStats(courseMems[idx], courseSessions[idx]),
  }));

  function updateResumePrimaryBtn(statusMap) {
    const isOpen = courseKey => {
      if (!statusMap || !statusMap[courseKey]) return true;
      return statusMap[courseKey].isOpen !== false;
    };
    let best = null;
    courseActivityList.forEach(item => {
      if (!isOpen(item.c.key)) return;
      if (item.st.done > 0 && (!best || item.st.latestTs > best.ts)) {
        best = { c: item.c, ts: item.st.latestTs };
      }
    });
    const fallbackOpen = COURSES.find(c => isOpen(c.key)) || COURSES[0];
    if (best) {
      resumeBtn.href = best.c.href;
      resumeLabel.textContent = `继续 · ${best.c.label}`;
    } else if (fallbackOpen) {
      resumeBtn.href = fallbackOpen.href;
      resumeLabel.textContent = fallbackOpen.label;
    }
  }
  updateResumePrimaryBtn(null);

  let siteStatusMap = {};
  let inFlightSiteStatusPromise = null;

  function applySiteStatuses(map) {
    if (map && typeof map === "object") {
      siteStatusMap = map;
    }
    COURSES.forEach(c => {
      const entry = siteStatusMap[c.key];
      const isClosed = Boolean(entry && entry.isOpen === false);
      const enterEl = document.getElementById(c.pfx + "EnterLink");
      const card = enterEl ? enterEl.closest(".course-card") : null;
      if (!card) return;

      card.classList.toggle("is-maintenance", isClosed);
      const heading = enterEl.closest("h3");
      if (heading) {
        let badge = heading.querySelector(".course-maintenance-badge");
        if (isClosed) {
          if (!badge) {
            badge = document.createElement("span");
            badge.className = "course-maintenance-badge";
            badge.textContent = "正在维护中";
            heading.appendChild(badge);
          }
        } else if (badge) {
          badge.remove();
        }
      }

      let note = card.querySelector(".course-maintenance-note");
      if (isClosed) {
        const msg = (entry && typeof entry.maintenanceMessage === "string" && entry.maintenanceMessage.trim())
          ? entry.maintenanceMessage.trim()
          : "正在维护中，请稍后再来访问。";
        if (!note) {
          note = document.createElement("p");
          note.className = "course-maintenance-note";
          const top = card.querySelector(".course-top");
          if (top && top.parentNode === card) {
            top.insertAdjacentElement("afterend", note);
          } else {
            card.appendChild(note);
          }
        }
        note.textContent = msg;
      } else if (note) {
        note.remove();
      }
    });
    updateResumePrimaryBtn(siteStatusMap);
    if (typeof onPortalSiteStatusesChange === "function") onPortalSiteStatusesChange();
  }

  function loadSiteStatuses() {
    if (!CLOUD_SUPPORTED) {
      applySiteStatuses(siteStatusMap);
      return Promise.resolve();
    }
    if (inFlightSiteStatusPromise) return inFlightSiteStatusPromise;
    const req = (async () => {
      try {
        const res = await fetch("/api/site-status", { method: "GET", cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (data && data.courses && typeof data.courses === "object" && !Array.isArray(data.courses)) {
          applySiteStatuses(data.courses);
        }
      } catch {}
    })().finally(() => {
      if (inFlightSiteStatusPromise === req) inFlightSiteStatusPromise = null;
    });
    inFlightSiteStatusPromise = req;
    return req;
  }
  applySiteStatuses(siteStatusMap);
  if (gateLocked && window.QuizAccessGate && typeof window.QuizAccessGate.whenUnlocked === "function") {
    window.QuizAccessGate.whenUnlocked().then(() => {
      activeSharedKey = resolveSharedKey();
      refreshSyncIndicators(activeSharedKey);
      if (activeSharedKey) {
        checkAdminBadge(activeSharedKey);
        window.QuizNotices?.check();
      }
      loadSiteStatuses();
      loadCourseReactions();
    });
  } else {
    loadSiteStatuses();
  }

  const forum = document.getElementById("portalCorrections");
  const forumButton = document.getElementById("btnPortalCorrections");
  if (forum && forumButton && window.QuizForum) {
    const { request, toggleComments, formatCommentLabel } = window.QuizForum;
    const formatCount = typeof formatCommentLabel === "function"
      ? formatCommentLabel
      : (n => (Number(n) > 0 ? `评论 (${Number(n)})` : "评论"));
    const filter = document.getElementById("forumFilter");
    const list = document.getElementById("forumList");
    const status = document.getElementById("forumStatus");
    const retryBtn = document.getElementById("forumRetry");
    const more = document.getElementById("forumMore");
    const chapters = new Map();
    const threads = new Map();
    let rows = [];
    let visible = [];
    let failedCourses = [];
    let shown = 0;
    let version = 0;
    COURSES.forEach(c => filter.add(new Option(c.shortLabel, c.key)));

    function updateForumFilterLabels() {
      for (const c of COURSES) {
        const opt = [...filter.options].find(o => o.value === c.key);
        if (!opt) continue;
        const isClosed = Boolean(siteStatusMap[c.key] && siteStatusMap[c.key].isOpen === false);
        opt.textContent = isClosed ? `${c.shortLabel}（维护中）` : c.shortLabel;
      }
    }
    updateForumFilterLabels();

    async function fillTitle(link, course, item) {
      const path = (course.key === "biochem" ? "" : course.key + "/")
        + "data/shards/ch" + String(item.chapter).padStart(2, "0") + ".json";
      try {
        if (!chapters.has(path)) {
          chapters.set(path, fetch(path).then(res => res.json()).then(qs => new Map(qs.map(q => [q.id, q.stem]))));
        }
        const title = (await chapters.get(path)).get(item.question);
        if (title) link.textContent = title;
      } catch {
        chapters.delete(path);
      }
    }

    function addRow(course, item, threshold) {
      const row = document.createElement("article");
      const key = course.key + "/" + item.question;
      row.dataset.forumKey = key;
      const meta = document.createElement("small");
      const title = document.createElement("a");
      title.href = course.href + "?" + new URLSearchParams({ q: item.question, ch: item.chapter });
      title.textContent = item.question;
      fillTitle(title, course, item);
      const actions = document.createElement("div");
      actions.className = "forum-actions";
      const votes = document.createElement("span");
      const discuss = document.createElement("button");
      discuss.type = "button";
      discuss.dataset.comments = "";
      discuss.setAttribute("aria-expanded", "false");
      function update() {
        const reason = [item.quality && "质量低", item.scope && "超纲"].filter(Boolean).join(" / ");
        const progress = item.votes + (threshold && !item.resolved ? "/" + threshold : "") + " 票";
        meta.textContent = `${course.shortLabel} · 第 ${item.chapter} 章 · ${reason} · ${progress}`;
        discuss.textContent = formatCount(item.commentCount);
        if (item.resolved || item.voted) {
          votes.textContent = item.resolved ? "全站超纲" : "已投票";
        } else if (!activeSharedKey) {
          votes.innerHTML = '<button type="button" class="forum-login-link" data-login="1">登录后投票</button>';
        } else {
          votes.innerHTML = '<button type="button" data-vote="quality">质量低</button> <button type="button" data-vote="scope">超纲</button>';
        }
      }
      update();
      const message = document.createElement("div");
      message.setAttribute("role", "status");
      votes.addEventListener("click", async event => {
        const loginBtn = event.target.closest("[data-login]");
        if (loginBtn) {
          openSyncModal(loginBtn);
          return;
        }
        const voteBtn = event.target.closest("[data-vote]");
        const reason = voteBtn?.dataset.vote;
        if (!reason) return;
        votes.querySelectorAll("button").forEach(btn => btn.disabled = true);
        message.textContent = "正在投票…";
        try {
          const data = await request(course.key, activeSharedKey, { question: item.question, chapter: item.chapter, reason });
          Object.assign(item, data.items.find(r => r.question === item.question));
          threshold = data.threshold;
          message.textContent = "";
        } catch (err) {
          message.textContent = err.message || "投票失败";
        } finally {
          update();
        }
      });
      discuss.addEventListener("click", () => {
        toggleComments(row, course.key, item.question, activeSharedKey, "index.html?sync=1", {
          onLogin: trigger => openSyncModal(trigger),
          onCountChange(delta) {
            item.commentCount = Math.max(0, (Number(item.commentCount) || 0) + delta);
            const liveBtn = threads.get(key)?.closest("article")?.querySelector("[data-comments]") || discuss;
            if (liveBtn) liveBtn.textContent = formatCount(item.commentCount);
          },
          onCountSync(total) {
            item.commentCount = Math.max(0, Number(total) || 0);
            const liveBtn = threads.get(key)?.closest("article")?.querySelector("[data-comments]") || discuss;
            if (liveBtn) liveBtn.textContent = formatCount(item.commentCount);
          },
        });
        threads.set(key, row.querySelector(".forum-thread"));
      });
      const enter = document.createElement("a");
      enter.href = course.href + "?view=corrections";
      enter.textContent = "进入学科 →";
      actions.append(votes, discuss, enter);
      row.append(meta, title, actions, message);
      if (threads.has(key)) {
        const thread = threads.get(key);
        row.appendChild(thread);
        discuss.setAttribute("aria-expanded", String(!thread.hidden));
      }
      list.appendChild(row);
    }

    function showMore() {
      const batch = visible.slice(shown, shown + 15);
      batch.forEach(({ course, item, threshold }) => addRow(course, item, threshold));
      shown += batch.length;
      more.hidden = shown >= visible.length;
    }

    function showRows() {
      visible = rows.filter(r => !filter.value || filter.value === r.course.key);
      shown = 0;
      list.replaceChildren();
      if (!visible.length) {
        const course = COURSES.find(c => c.key === filter.value);
        const entry = course ? siteStatusMap[course.key] : null;
        if (course && entry?.isOpen === false) {
          const msg = (typeof entry.maintenanceMessage === "string" && entry.maintenanceMessage.trim())
            ? entry.maintenanceMessage.trim()
            : `${course.shortLabel}正在维护中，暂不显示纠错反馈。`;
          const p = document.createElement("p");
          p.className = "forum-empty-maintenance";
          p.textContent = msg;
          list.appendChild(p);
        } else {
          list.textContent = "暂无反馈";
          if (course && siteStatusMap[course.key]?.isOpen !== false) {
            const link = document.createElement("a");
            link.href = course.href + "?view=corrections";
            link.textContent = "进入学科纠错中心 →";
            list.append(" · ", link);
          }
        }
      }
      showMore();
    }

    async function fetchForumCourses(coursesToFetch, { reset = false, preserveFilter = "", reopenKeys = [] } = {}) {
      const token = ++version;
      if (reset) {
        rows = [];
        threads.clear();
        failedCourses = [];
        list.replaceChildren();
        more.hidden = true;
        filter.value = preserveFilter;
        filter.disabled = true;
        if (retryBtn) retryBtn.hidden = true;
        status.textContent = "正在读取各科反馈…";
      } else {
        if (retryBtn) retryBtn.disabled = true;
        status.textContent = "正在重试读取失败学科…";
      }
      const results = await Promise.allSettled(coursesToFetch.map(async course => {
        const data = await request(course.key, activeSharedKey);
        return data.items.map(item => ({ course, item, threshold: data.threshold }));
      }));
      if (token !== version || !forum.open) return;
      const succeededKeys = new Set();
      const fetchedRows = [];
      const stillFailed = [];
      coursesToFetch.forEach((course, i) => {
        if (results[i].status === "fulfilled") {
          succeededKeys.add(course.key);
          fetchedRows.push(...results[i].value);
        } else {
          stillFailed.push(course);
        }
      });
      rows = (reset ? fetchedRows : rows.filter(r => !succeededKeys.has(r.course.key)).concat(fetchedRows))
        .sort((a, b) => a.item.resolved - b.item.resolved);
      failedCourses = stillFailed;
      if (failedCourses.length) {
        status.textContent = failedCourses.map(c => c.shortLabel).join("、")
          + (rows.length ? "读取失败，其余学科已加载" : "读取失败");
        if (retryBtn) {
          retryBtn.hidden = false;
          retryBtn.disabled = false;
        }
      } else {
        status.textContent = "反馈和投票每人每题共计一票，评论不计票。";
        if (retryBtn) retryBtn.hidden = true;
      }
      filter.disabled = false;
      showRows();
      if (reopenKeys.length) {
        const reopenSet = new Set(reopenKeys);
        list.querySelectorAll("article[data-forum-key]").forEach(article => {
          if (reopenSet.has(article.dataset.forumKey)) {
            article.querySelector("[data-comments]")?.click();
          }
        });
      }
    }

    async function openForum() {
      if (forum.open) return;
      forum.showModal();
      if (inFlightSiteStatusPromise) {
        try { await inFlightSiteStatusPromise; } catch {}
        if (!forum.open) return;
      }
      updateForumFilterLabels();
      const available = COURSES.filter(c => siteStatusMap[c.key]?.isOpen !== false);
      await fetchForumCourses(available, { reset: true });
    }

    onPortalAuthChange = () => {
      if (!forum.open) return;
      const preserveFilter = filter.value;
      const reopenKeys = [...threads.entries()]
        .filter(([, el]) => el && !el.hidden)
        .map(([k]) => k);
      const available = COURSES.filter(c => siteStatusMap[c.key]?.isOpen !== false);
      fetchForumCourses(available, { reset: true, preserveFilter, reopenKeys });
    };
    onPortalSiteStatusesChange = () => {
      updateForumFilterLabels();
      if (forum.open) showRows();
    };

    if (retryBtn) {
      retryBtn.addEventListener("click", () => {
        if (failedCourses.length) fetchForumCourses(failedCourses, { reset: false });
      });
    }
    more.addEventListener("click", showMore);
    filter.addEventListener("change", showRows);
    forumButton.addEventListener("click", openForum);
    if (new URLSearchParams(location.search).get("view") === "corrections") {
      const url = new URL(location.href);
      url.searchParams.delete("view");
      history.replaceState(history.state, "", url);
      if (gateLocked) window.QuizAccessGate.whenUnlocked().then(openForum);
      else openForum();
    }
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
  if (!gateLocked) {
    loadCourseReactions();
  }
  window.addEventListener("pageshow", event => {
    if (event && event.persisted) {
      loadSiteStatuses();
      return loadCourseReactions();
    }
  });

  // Portal Sidebar & Download Center
  const portalShell = document.getElementById("portalShell");
  const portalSidebar = document.getElementById("portalSidebar");
  const portalBackdrop = document.getElementById("portalDrawerBackdrop");
  const btnPortalNav = document.getElementById("btnPortalNav");
  const btnPortalSidebarClose = document.getElementById("btnPortalSidebarClose");
  const navPortalCourses = document.getElementById("navPortalCourses");
  const navPortalDownloads = document.getElementById("navPortalDownloads");
  const portalSideMaterials = document.getElementById("portalSideMaterials");
  const portalCoursesView = document.getElementById("portalCoursesView");
  const portalDownloadsView = document.getElementById("portalDownloadsView");
  const portalMain = document.getElementById("main-content");
  const mobileMq = window.matchMedia ? window.matchMedia("(max-width: 980px)") : null;

  let activePortalView = "courses";
  let activeMaterialsCourse = COURSES[0] ? COURSES[0].key : "";
  let activeMaterialsPath = "";
  let materialsBrowser = null;
  let mobileSidebarOpen = false;
  let desktopSidebarCollapsed = false;

  function normalizePortalSubPath(rawPath) {
    const fn = window.QuizMaterials && window.QuizMaterials._internals && window.QuizMaterials._internals.normalizeRelPath;
    if (typeof fn === "function") {
      const normalized = fn(rawPath);
      return normalized === null ? "" : normalized;
    }
    return typeof rawPath === "string" ? rawPath.trim().replace(/^\/+|\/+$/g, "") : "";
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
    const isDownloads = activePortalView === "downloads";
    if (navPortalCourses) {
      navPortalCourses.classList.toggle("active", !isDownloads);
      if (!isDownloads) navPortalCourses.setAttribute("aria-current", "page");
      else navPortalCourses.removeAttribute("aria-current");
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

  function updatePortalHistory(view, courseId, subPath = "") {
    if (isFileProto) return;
    try {
      const url = new URL(location.href);
      if (view === "downloads") {
        url.searchParams.set("view", "downloads");
        if (courseId) url.searchParams.set("course", courseId);
        else url.searchParams.delete("course");
        if (subPath) url.searchParams.set("path", subPath);
        else url.searchParams.delete("path");
      } else {
        url.searchParams.delete("view");
        url.searchParams.delete("course");
        url.searchParams.delete("path");
      }
      const next = url.pathname + url.search + url.hash;
      const cur = location.pathname + location.search + location.hash;
      if (next !== cur) history.pushState({ view, course: courseId, path: subPath }, "", next);
    } catch {}
  }

  let materialsLoadInFlight = false;

  function loadMaterialsScript() {
    if (window.QuizMaterials && typeof window.QuizMaterials.createBrowser === "function") {
      return Promise.resolve();
    }
    if (window.QuizScriptLoader && typeof window.QuizScriptLoader.load === "function") {
      return window.QuizScriptLoader.load("materials.js", {
        checkReady: () => Boolean(window.QuizMaterials && typeof window.QuizMaterials.createBrowser === "function"),
      });
    }
    return Promise.reject(new Error("脚本加载器不可用"));
  }

  function renderMaterialsLoadState(mode) {
    if (!portalDownloadsView || materialsBrowser) return;
    portalDownloadsView.innerHTML = "";
    const box = document.createElement("div");
    if (mode === "error") {
      box.className = "materials-state materials-error";
      box.setAttribute("role", "alert");
      const msg = document.createElement("p");
      msg.textContent = "下载中心模块加载失败，请检查网络连接后重试。";
      const actions = document.createElement("div");
      actions.className = "materials-state-actions";
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "btn-primary";
      retryBtn.textContent = "重新加载";
      retryBtn.addEventListener("click", () => {
        setPortalView("downloads", activeMaterialsCourse, {
          subPath: activeMaterialsPath,
          pushHistory: false,
        });
      });
      actions.appendChild(retryBtn);
      box.appendChild(msg);
      box.appendChild(actions);
    } else {
      box.className = "materials-state materials-loading";
      box.setAttribute("role", "status");
      box.setAttribute("aria-live", "polite");
      const msg = document.createElement("p");
      msg.textContent = "正在加载下载中心…";
      box.appendChild(msg);
    }
    portalDownloadsView.appendChild(box);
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
          activeMaterialsPath = "";
          syncSidebarNavUI();
          updatePortalHistory("downloads", nextId, "");
        },
        onNavigate({ courseId: nextId, subPath: nextPath }) {
          activeMaterialsCourse = nextId;
          activeMaterialsPath = normalizePortalSubPath(nextPath);
          syncSidebarNavUI();
          updatePortalHistory("downloads", nextId, activeMaterialsPath);
        },
      });
    }
    return materialsBrowser;
  }

  function setPortalView(view, courseId, { subPath, pushHistory = true } = {}) {
    const isDownloads = view === "downloads";
    const wasDownloads = activePortalView === "downloads";
    const prevCourse = activeMaterialsCourse;
    const validCourse = courseId && COURSES.some(c => c.key === courseId)
      ? courseId
      : (activeMaterialsCourse || (COURSES[0] ? COURSES[0].key : ""));
    const sameCourse = wasDownloads && validCourse === prevCourse;

    activePortalView = isDownloads ? "downloads" : "courses";
    if (isDownloads) activeMaterialsCourse = validCourse;

    if (portalCoursesView) portalCoursesView.classList.toggle("hidden", isDownloads);
    if (portalDownloadsView) portalDownloadsView.classList.toggle("hidden", !isDownloads);
    syncSidebarNavUI();

    if (isDownloads) {
      const hadBrowser = Boolean(materialsBrowser);
      const browser = ensureMaterialsBrowser(validCourse);
      let nextPath = "";
      if (subPath !== undefined) {
        nextPath = normalizePortalSubPath(subPath);
      } else if (sameCourse) {
        nextPath = browser ? browser.getSubPath() : activeMaterialsPath;
      } else if (!wasDownloads && validCourse === prevCourse) {
        nextPath = activeMaterialsPath;
      }
      activeMaterialsPath = nextPath;

      if (browser) {
        const shouldSkipReload =
          hadBrowser &&
          sameCourse &&
          subPath === undefined &&
          browser.getActiveCourseId() === validCourse &&
          browser.getSubPath() === nextPath;
        if (!shouldSkipReload) {
          browser.load(validCourse, nextPath, { resetQuery: false, notify: false });
        }
      } else {
        renderMaterialsLoadState("loading");
        if (!materialsLoadInFlight) {
          materialsLoadInFlight = true;
          loadMaterialsScript()
            .then(() => {
              materialsLoadInFlight = false;
              if (activePortalView !== "downloads") return;
              activeMaterialsPath = normalizePortalSubPath(activeMaterialsPath);
              const lazyBrowser = ensureMaterialsBrowser(activeMaterialsCourse);
              if (lazyBrowser) {
                lazyBrowser.load(activeMaterialsCourse, activeMaterialsPath, { resetQuery: true, notify: false });
              }
            })
            .catch(() => {
              materialsLoadInFlight = false;
              if (activePortalView === "downloads" && !materialsBrowser) {
                renderMaterialsLoadState("error");
              }
            });
        }
      }
      if (portalMain && (!sameCourse || subPath !== undefined)) {
        window.scrollTo({ top: 0, behavior: "auto" });
      }
    }
    if (pushHistory) {
      updatePortalHistory(activePortalView, isDownloads ? validCourse : "", isDownloads ? activeMaterialsPath : "");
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
  if (btnPortalSidebarClose) {
    btnPortalSidebarClose.addEventListener("click", () => closeMobileSidebar({ restoreFocus: true }));
  }
  if (navPortalCourses) {
    navPortalCourses.addEventListener("click", () => {
      setPortalView("courses");
      closeMobileSidebar({ restoreFocus: false, focusTarget: portalMain });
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
      if (activePortalView === "downloads") {
        e.preventDefault();
        setPortalView("courses");
      }
    });
  }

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
    if (params.get("view") === "downloads") {
      setPortalView("downloads", params.get("course") || activeMaterialsCourse, {
        subPath: params.get("path") || "",
        pushHistory,
      });
    } else {
      setPortalView("courses", "", { pushHistory });
    }
  }
  if (!isFileProto) {
    window.addEventListener("popstate", () => applyUrlPortalView({ pushHistory: false }));
  }
  applyUrlPortalView({ pushHistory: false });

  // Specialized tool entry: Medical Vocabulary Workbench
  const vocabHref = isFileProto ? "vocab/index.html" : "vocab/";
  ["navPortalVocab", "vocabToolLink"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.setAttribute("href", vocabHref);
  });
  const vocabMetaEl = document.getElementById("vocabToolMeta");
  if (vocabMetaEl) {
    const vocabFav = readJson("vocab_fav_v1") || readJson("meddic.fav");
    const vocabRecords = readJson("vocab_records_v1");
    const vocabStats = readJson("vocab_stats_v1") || readJson("meddic.stats");
    const favCount = Array.isArray(vocabFav) ? vocabFav.length : 0;
    const wrongCount = vocabRecords && typeof vocabRecords === "object"
      ? Object.values(vocabRecords).filter(r => r && r.status === "wrong").length
      : 0;
    const answered = vocabStats && typeof vocabStats.answered === "number" ? vocabStats.answered : 0;
    if (favCount || wrongCount || answered) {
      const parts = [];
      if (answered) {
        const pct = Math.round(((Number(vocabStats.correct) || 0) / answered) * 100);
        parts.push(`已练 ${answered} 题 (${pct}%)`);
      }
      if (favCount) parts.push(`收藏 ${favCount} 词`);
      if (wrongCount) parts.push(`错词 ${wrongCount} 条`);
      vocabMetaEl.textContent = parts.join(" · ");
    }
  }
})();
