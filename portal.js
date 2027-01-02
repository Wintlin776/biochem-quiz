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

  const grandTotal = COURSES.reduce((s, c) => s + c.total, 0);
  let courseActivityList = [];
  let siteStatusMap = {};

  function updateResumePrimaryBtn(statusMap) {
    const resumeBtn = document.getElementById("resumePrimaryBtn");
    const resumeLabel = document.getElementById("resumePrimaryLabel");
    if (!resumeBtn || !resumeLabel) return;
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

  function refreshPortalStats() {
    let totalDone = 0, totalGood = 0, totalBad = 0, totalDue = 0, totalWrong = 0;
    const nextActivityList = [];

    COURSES.forEach(c => {
      const mem = readJson(c.memKey);
      const sess = readJson(c.sessionKey);
      const st = computeStats(mem, sess);
      nextActivityList.push({ c, st });
      const pct = c.total ? Math.round((st.done / c.total) * 100) : 0;
      const acc = (st.good + st.bad) > 0 ? Math.round((st.good / (st.good + st.bad)) * 100) + "%" : "—";
      const pfx = c.pfx;

      const titleEl = document.getElementById(pfx + "Title");
      if (titleEl) titleEl.textContent = c.label;
      const enterEl = document.getElementById(pfx + "EnterLink");
      if (enterEl) enterEl.href = c.href;

      const progressTextEl = document.getElementById(pfx + "ProgressText");
      if (progressTextEl) progressTextEl.textContent = `${st.done.toLocaleString()} / ${c.total.toLocaleString()}`;
      const progressPctEl = document.getElementById(pfx + "ProgressPct");
      if (progressPctEl) progressPctEl.textContent = `${pct}%`;
      const progressFillEl = document.getElementById(pfx + "ProgressFill");
      if (progressFillEl) progressFillEl.style.width = `${pct}%`;
      const accEl = document.getElementById(pfx + "Acc");
      if (accEl) accEl.textContent = acc;
      const dueEl = document.getElementById(pfx + "Due");
      if (dueEl) dueEl.textContent = st.due;
      const wrongEl = document.getElementById(pfx + "Wrong");
      if (wrongEl) wrongEl.textContent = st.wrongBook;

      totalDone += st.done;
      totalGood += st.good;
      totalBad += st.bad;
      totalDue += st.due;
      totalWrong += st.wrongBook;
    });

    courseActivityList = nextActivityList;

    const statTotalDone = document.getElementById("statTotalDone");
    if (statTotalDone) statTotalDone.textContent = `${totalDone.toLocaleString()} / ${grandTotal.toLocaleString()}`;
    const statTotalAcc = document.getElementById("statTotalAcc");
    if (statTotalAcc) statTotalAcc.textContent = (totalGood + totalBad) > 0 ? Math.round((totalGood / (totalGood + totalBad)) * 100) + "%" : "—";
    const statTotalDue = document.getElementById("statTotalDue");
    if (statTotalDue) statTotalDue.textContent = totalDue;
    const statTotalWrong = document.getElementById("statTotalWrong");
    if (statTotalWrong) statTotalWrong.textContent = totalWrong;

    updateResumePrimaryBtn(siteStatusMap);
  }

  refreshPortalStats();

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
    if (window.MedicalQuizTheme && typeof window.MedicalQuizTheme.refreshSyncFooter === "function") {
      window.MedicalQuizTheme.refreshSyncFooter(null);
    }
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
  });

  // Unified All-Course Backup & Restore Modal
  const backupLib = window.QuizProgressBackup || null;
  const backupModal = document.getElementById("portalBackupModal");
  const btnPortalBackup = document.getElementById("btnPortalBackup");
  const btnClosePortalBackup = document.getElementById("btnClosePortalBackup");
  const btnCancelPortalBackup = document.getElementById("btnCancelPortalBackup");
  const btnPortalExportAll = document.getElementById("btnPortalExportAll");
  const btnPortalSelectBackup = document.getElementById("btnPortalSelectBackup");
  const portalBackupFileInput = document.getElementById("portalBackupFileInput");
  const portalBackupLiveSummary = document.getElementById("portalBackupLiveSummary");
  const portalBackupPreview = document.getElementById("portalBackupPreview");
  const portalBackupFileName = document.getElementById("portalBackupFileName");
  const portalBackupPreviewList = document.getElementById("portalBackupPreviewList");
  const portalBackupModeMerge = document.getElementById("portalBackupModeMerge");
  const portalBackupModeOverwrite = document.getElementById("portalBackupModeOverwrite");
  const portalBackupOverwriteWarning = document.getElementById("portalBackupOverwriteWarning");
  const portalBackupOverwriteWarningText = document.getElementById("portalBackupOverwriteWarningText");
  const portalBackupOverwriteConfirm = document.getElementById("portalBackupOverwriteConfirm");
  const portalBackupFeedback = document.getElementById("portalBackupFeedback");
  const btnConfirmPortalImport = document.getElementById("btnConfirmPortalImport");

  let pendingPortalBackup = null;
  let portalBackupMode = "merge";

  function setBackupFeedback(message, isError = false) {
    if (!portalBackupFeedback) return;
    if (!message) {
      portalBackupFeedback.textContent = "";
      portalBackupFeedback.classList.add("hidden");
      portalBackupFeedback.classList.remove("is-error");
      return;
    }
    portalBackupFeedback.textContent = message;
    portalBackupFeedback.classList.toggle("is-error", Boolean(isError));
    portalBackupFeedback.setAttribute("role", isError ? "alert" : "status");
    portalBackupFeedback.classList.remove("hidden");
    window.LiveAnnouncer?.announce(message, isError ? "assertive" : "polite");
  }

  function refreshBackupLiveSummary() {
    if (!portalBackupLiveSummary || !backupLib) return;
    const summary = backupLib.getLocalSummary({ courses: window.QuizCourses });
    portalBackupLiveSummary.textContent = `${summary.courseCount} 门学科共 ${summary.totalRecords.toLocaleString()} 题记录 · 标本识图光镜 ${summary.lightCount} 张 · 电镜 ${summary.electronCount} 张`;
  }

  function syncBackupModeUI() {
    const isOverwrite = portalBackupMode === "overwrite";
    if (portalBackupModeMerge) portalBackupModeMerge.checked = !isOverwrite;
    if (portalBackupModeOverwrite) portalBackupModeOverwrite.checked = isOverwrite;
    if (backupModal) {
      backupModal.querySelectorAll("[data-mode-option]").forEach(el => {
        el.classList.toggle("is-selected", el.dataset.modeOption === portalBackupMode);
      });
    }
    if (portalBackupOverwriteWarning) {
      portalBackupOverwriteWarning.classList.toggle("hidden", !isOverwrite);
    }
    if (portalBackupOverwriteWarningText) {
      const hasSync = activeSharedKey.length >= 6;
      portalBackupOverwriteWarningText.textContent = hasSync
        ? "覆盖导入将用备份内容完全替换对应学科与标本识图的当前本地记录，并在下次进入题库时强制覆盖云端进度。"
        : "覆盖导入将用备份内容完全替换对应学科与标本识图的当前本地记录，此操作不可撤销。";
    }
    if (btnConfirmPortalImport) {
      btnConfirmPortalImport.textContent = isOverwrite ? "确认覆盖导入" : "确认智能合并导入";
      btnConfirmPortalImport.classList.toggle("btn-danger-outline", isOverwrite);
      btnConfirmPortalImport.classList.toggle("btn-primary", !isOverwrite);
      const hasFile = Boolean(pendingPortalBackup);
      const confirmedOverwrite = !isOverwrite || Boolean(portalBackupOverwriteConfirm && portalBackupOverwriteConfirm.checked);
      btnConfirmPortalImport.disabled = !(hasFile && confirmedOverwrite);
    }
  }

  function clearPendingPortalBackup() {
    pendingPortalBackup = null;
    portalBackupMode = "merge";
    if (portalBackupOverwriteConfirm) portalBackupOverwriteConfirm.checked = false;
    if (portalBackupPreview) portalBackupPreview.classList.add("hidden");
    if (portalBackupFileName) portalBackupFileName.textContent = "";
    if (portalBackupPreviewList) portalBackupPreviewList.innerHTML = "";
    syncBackupModeUI();
  }

  function renderPortalBackupPreview(fileName, parsed) {
    if (!portalBackupPreview || !portalBackupPreviewList) return;
    if (portalBackupFileName) portalBackupFileName.textContent = fileName || "backup.json";
    portalBackupPreviewList.innerHTML = "";
    const courseLabelMap = Object.fromEntries(COURSES.map(c => [c.key, c.shortLabel]));

    parsed.courseKeys.forEach(courseKey => {
      const row = document.createElement("div");
      row.className = "portal-backup-dl-row";
      const dt = document.createElement("dt");
      dt.textContent = courseLabelMap[courseKey] || courseKey;
      const dd = document.createElement("dd");
      const count = parsed.summary.courseCounts[courseKey] || 0;
      dd.textContent = `${count.toLocaleString()} 条记录`;
      row.appendChild(dt);
      row.appendChild(dd);
      portalBackupPreviewList.appendChild(row);
    });

    if (parsed.hasMicroscopy) {
      const row = document.createElement("div");
      row.className = "portal-backup-dl-row is-microscopy";
      const dt = document.createElement("dt");
      dt.textContent = "标本识图";
      const dd = document.createElement("dd");
      const parts = [];
      if (parsed.microscopy.light !== null) parts.push(`光镜 ${parsed.summary.lightCount} 张`);
      if (parsed.microscopy.electron !== null) parts.push(`电镜 ${parsed.summary.electronCount} 张`);
      dd.textContent = parts.length > 1
        ? `${parsed.summary.microscopyTotal} 张（${parts.join(" · ")}）`
        : `${parsed.summary.microscopyTotal} 张`;
      row.appendChild(dt);
      row.appendChild(dd);
      portalBackupPreviewList.appendChild(row);
    }

    portalBackupPreview.classList.remove("hidden");
  }

  function markCourseSyncAfterPortalImport(course, mode) {
    if (activeSharedKey.length < 6) return;
    const prev = readJson(course.syncKey) || {};
    const nextCfg = {
      key: activeSharedKey,
      lastSyncedAt: Number(prev.lastSyncedAt) || 0,
      replace: mode === "overwrite" ? true : (prev.replace === true),
      baseRev: Number(prev.baseRev) || 0,
      pending: true,
    };
    if (mode === "merge") {
      nextCfg.replace = false;
    }
    try {
      localStorage.setItem(course.syncKey, JSON.stringify(nextCfg));
    } catch {}
  }

  function applyPortalBackupImport(parsed, mode) {
    if (!backupLib || !parsed) return;
    const now = Date.now();
    const courseMap = Object.fromEntries(COURSES.map(c => [c.key, c]));
    let importedCourses = 0;

    parsed.courseKeys.forEach(courseKey => {
      const course = courseMap[courseKey];
      if (!course) return;
      const incoming = parsed.courses[courseKey];
      let nextMem;
      if (mode === "overwrite") {
        nextMem = {
          ...incoming,
          version: 1,
          updatedAt: now,
          prefsUpdatedAt: now,
          sessionUpdatedAt: now,
        };
      } else {
        const localMem = backupLib.readCourseMemory(courseKey);
        nextMem = backupLib.mergeMemories(localMem, incoming);
      }
      try {
        localStorage.setItem(course.memKey, JSON.stringify(nextMem));
      } catch {}

      const existingSess = readJson(course.sessionKey);
      const existingSessTs = existingSess && typeof existingSess === "object"
        ? toValidTimestamp(existingSess.sessionUpdatedAt)
        : 0;
      if (mode === "overwrite" || nextMem.sessionUpdatedAt >= existingSessTs) {
        try {
          localStorage.setItem(course.sessionKey, JSON.stringify({
            sessionUpdatedAt: nextMem.sessionUpdatedAt || 0,
            lastSession: nextMem.lastSession,
          }));
        } catch {}
      }

      markCourseSyncAfterPortalImport(course, mode);
      importedCourses++;
    });

    if (parsed.hasMicroscopy) {
      backupLib.writeMicroscopyGrades(parsed.microscopy, { mode });
    }

    refreshPortalStats();
    refreshBackupLiveSummary();
    clearPendingPortalBackup();

    const syncNote = activeSharedKey.length >= 6
      ? (mode === "overwrite" ? "，进入对应题库后将强制覆盖云端进度。" : "，进入对应题库后将自动合并同步至云端。")
      : "。";
    const summaryParts = [];
    if (importedCourses > 0) summaryParts.push(`${importedCourses} 门学科`);
    if (parsed.hasMicroscopy) summaryParts.push("标本识图成绩");
    const actionLabel = mode === "overwrite" ? "覆盖导入完成" : "智能合并导入完成";
    setBackupFeedback(`${actionLabel}：已更新${summaryParts.join("与")}${syncNote}`, false);
  }

  function openBackupModal(trigger) {
    if (!backupModal) return;
    activeSharedKey = resolveSharedKey();
    refreshBackupLiveSummary();
    clearPendingPortalBackup();
    setBackupFeedback("");
    window.FocusManager?.openModalDialog(
      backupModal,
      trigger instanceof HTMLElement ? trigger : document.activeElement,
      btnPortalExportAll || btnClosePortalBackup
    );
  }

  function closeBackupModal() {
    if (!backupModal) return;
    window.FocusManager?.closeModalDialog(backupModal);
  }

  if (btnPortalBackup && backupModal) {
    btnPortalBackup.addEventListener("click", e => openBackupModal(e.currentTarget));
  }
  if (btnClosePortalBackup) {
    btnClosePortalBackup.addEventListener("click", closeBackupModal);
  }
  if (btnCancelPortalBackup) {
    btnCancelPortalBackup.addEventListener("click", closeBackupModal);
  }
  if (btnPortalExportAll && backupLib) {
    btnPortalExportAll.addEventListener("click", () => {
      const bundle = backupLib.buildAllCourseBundle({ courses: window.QuizCourses });
      const stamp = backupLib.formatDateStamp();
      backupLib.downloadJsonFile(`medical-quiz-all-backup-${stamp}.json`, bundle);
      refreshBackupLiveSummary();
      setBackupFeedback(`已导出全科备份文件 medical-quiz-all-backup-${stamp}.json。`, false);
    });
  }
  if (btnPortalSelectBackup && portalBackupFileInput) {
    btnPortalSelectBackup.addEventListener("click", () => {
      portalBackupFileInput.click();
    });
  }
  if (portalBackupFileInput && backupLib) {
    portalBackupFileInput.addEventListener("change", e => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = backupLib.parseBackupPayload(String(reader.result), { courses: window.QuizCourses });
          pendingPortalBackup = parsed;
          portalBackupMode = "merge";
          if (portalBackupOverwriteConfirm) portalBackupOverwriteConfirm.checked = false;
          renderPortalBackupPreview(file.name, parsed);
          syncBackupModeUI();
          setBackupFeedback("");
          if (btnConfirmPortalImport) btnConfirmPortalImport.focus();
        } catch (err) {
          clearPendingPortalBackup();
          setBackupFeedback(`读取失败：${err && err.message ? err.message : "请选择有效的备份 JSON 文件。"}`, true);
        }
      };
      reader.readAsText(file, "utf-8");
      e.target.value = "";
    });
  }
  if (portalBackupModeMerge) {
    portalBackupModeMerge.addEventListener("change", () => {
      if (!portalBackupModeMerge.checked) return;
      portalBackupMode = "merge";
      syncBackupModeUI();
    });
  }
  if (portalBackupModeOverwrite) {
    portalBackupModeOverwrite.addEventListener("change", () => {
      if (!portalBackupModeOverwrite.checked) return;
      portalBackupMode = "overwrite";
      syncBackupModeUI();
    });
  }
  if (portalBackupOverwriteConfirm) {
    portalBackupOverwriteConfirm.addEventListener("change", () => {
      syncBackupModeUI();
    });
  }
  if (btnConfirmPortalImport) {
    btnConfirmPortalImport.addEventListener("click", () => {
      if (!pendingPortalBackup) return;
      if (portalBackupMode === "overwrite" && !(portalBackupOverwriteConfirm && portalBackupOverwriteConfirm.checked)) {
        setBackupFeedback("请先勾选确认框后再执行覆盖导入。", true);
        return;
      }
      applyPortalBackupImport(pendingPortalBackup, portalBackupMode);
    });
  }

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

  if (new URLSearchParams(location.search).get("view") === "corrections") {
    const incoming = new URLSearchParams(location.search);
    const targetParams = new URLSearchParams();
    const board = incoming.get("board") || incoming.get("course");
    if (board) targetParams.set("board", board);
    const thread = incoming.get("thread");
    if (thread) targetParams.set("thread", thread);
    const qs = targetParams.toString();
    location.replace("forum.html" + (qs ? "?" + qs : ""));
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
  // Propagate homepage global preference edits to cloud sync when a shared sync key is active
  let portalPrefsSyncTimer = null;
  let portalPrefsSyncInFlight = false;
  let portalPrefsSyncQueued = false;

  async function syncPortalGlobalPrefs() {
    if (!CLOUD_SUPPORTED) return;
    const syncKey = resolveSharedKey();
    if (syncKey.length < 6) {
      window.MedicalQuizTheme?.refreshSyncFooter?.(null);
      return;
    }
    if (portalPrefsSyncInFlight) {
      portalPrefsSyncQueued = true;
      return;
    }
    const themeApi = window.MedicalQuizTheme;
    if (!themeApi || typeof themeApi.getPrefsState !== "function") return;
    const state = themeApi.getPrefsState();
    const globalTs = Number(state && state.updatedAt) || Date.now();
    const themePref = typeof themeApi.getThemePreference === "function"
      ? themeApi.getThemePreference()
      : themeApi.getTheme();
    const globalPrefsPayload = Object.assign({}, state && state.prefs ? state.prefs : {}, { theme: themePref });

    const targets = COURSES.filter(c => {
      const mem = readJson(c.memKey);
      const cfg = readJson(c.syncKey);
      return Boolean(mem || (cfg && (Number(cfg.lastSyncedAt) > 0 || Number(cfg.baseRev) > 0)));
    });
    if (!targets.length) {
      themeApi.setSyncStatus?.("pending", "全局偏好已独立保存 · 下次进入课程自动同步");
      return;
    }

    portalPrefsSyncInFlight = true;
    themeApi.setSyncStatus?.("syncing", "正在将全局偏好同步至云端…");
    let anyFailed = false;
    try {
      await Promise.all(targets.map(async c => {
        const cfg = readJson(c.syncKey) || {};
        const mem = readJson(c.memKey);
        const hadRecordPending = Boolean(
          mem &&
          Number(mem.updatedAt) > (Number(cfg.lastSyncedAt) || 0) &&
          Number(mem.updatedAt) > globalTs
        );
        const baseRev = Number(cfg.baseRev) || 0;
        const url = baseRev > 0 ? `${c.api}?base=${baseRev}` : c.api;
        try {
          const res = await fetch(url, {
            method: "PUT",
            headers: {
              "Content-Type": "application/json",
              "X-Sync-Key": syncKey,
            },
            body: JSON.stringify({
              data: {
                version: 1,
                updatedAt: globalTs,
                prefsUpdatedAt: globalTs,
                globalPrefsUpdatedAt: globalTs,
                coursePrefsUpdatedAt: 0,
                sessionUpdatedAt: 0,
                records: {},
                prefs: globalPrefsPayload,
                lastSession: {},
                examHistory: [],
              },
            }),
          });
          if (!res.ok) {
            anyFailed = true;
            return;
          }
          const json = await res.json().catch(() => null);
          if (!json || !json.ok) {
            anyFailed = true;
            return;
          }
          const nextCfg = Object.assign({}, cfg, {
            key: syncKey,
            lastSyncedAt: Date.now(),
            baseRev: Number(json.rev) || baseRev,
            pending: hadRecordPending,
          });
          try { localStorage.setItem(c.syncKey, JSON.stringify(nextCfg)); } catch (e) {}
        } catch (e) {
          anyFailed = true;
        }
      }));
    } finally {
      portalPrefsSyncInFlight = false;
    }

    if (portalPrefsSyncQueued) {
      portalPrefsSyncQueued = false;
      schedulePortalGlobalPrefsSync();
      return;
    }
    if (anyFailed) {
      themeApi.setSyncStatus?.("pending", "全局偏好已独立保存 · 待下次联网自动同步");
    } else {
      themeApi.setSyncStatus?.("synced", "全局偏好已同步至云端");
    }
  }

  function schedulePortalGlobalPrefsSync() {
    if (!CLOUD_SUPPORTED) return;
    const syncKey = resolveSharedKey();
    if (syncKey.length < 6) return;
    window.MedicalQuizTheme?.setSyncStatus?.("pending", "全局偏好已独立保存 · 即将同步至云端…");
    if (portalPrefsSyncTimer) clearTimeout(portalPrefsSyncTimer);
    portalPrefsSyncTimer = setTimeout(() => {
      portalPrefsSyncTimer = null;
      syncPortalGlobalPrefs();
    }, 600);
  }

  if (window.MedicalQuizTheme) {
    if (typeof window.MedicalQuizTheme.onPrefsChange === "function") {
      window.MedicalQuizTheme.onPrefsChange((_prefs, detail) => {
        if (!detail || detail.commit === false || detail.source === "storage") return;
        schedulePortalGlobalPrefsSync();
      });
    }
    if (typeof window.MedicalQuizTheme.onChange === "function") {
      window.MedicalQuizTheme.onChange((_theme, detail) => {
        if (!detail || detail.source === "storage" || detail.source === "system" || detail.source === "prefs") return;
        schedulePortalGlobalPrefsSync();
      });
    }
  }
})();
