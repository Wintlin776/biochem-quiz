(function () {
  const SHARED_SYNC_KEY = "medical_quiz_shared_sync_key_v1";
  const CLOUD_SUPPORTED = location.protocol === "http:" || location.protocol === "https:";
  const COURSES = [
    { key: "biochem", pfx: "bio", memKey: "biochem_quiz_memory_v1", syncKey: "biochem_quiz_sync_cfg_v1", total: 2174, label: "生化与分子生物学", href: "biochem.html", api: "/api/sync", btnClass: "" },
    { key: "histology", pfx: "histo", memKey: "histology_quiz_memory_v1", syncKey: "histology_quiz_sync_cfg_v1", total: 1012, label: "组织学与胚胎学", href: location.protocol === "file:" ? "histology/index.html" : "histology/", api: "/histology/api/sync" },
    { key: "immunology", pfx: "immuno", memKey: "immunology_quiz_memory_v1", syncKey: "immunology_quiz_sync_cfg_v1", total: 1785, label: "医学免疫学", href: location.protocol === "file:" ? "immunology/index.html" : "immunology/", api: "/immunology/api/sync" },
    { key: "mayuan", pfx: "mayuan", memKey: "mayuan_quiz_memory_v1", syncKey: "mayuan_quiz_sync_cfg_v1", total: 326, label: "马克思主义基本原理", href: location.protocol === "file:" ? "mayuan/index.html" : "mayuan/", api: "/mayuan/api/sync" },
    { key: "anatomy", pfx: "ana", memKey: "anatomy_quiz_memory_v1", syncKey: "anatomy_quiz_sync_cfg_v1", total: 858, label: "人体解剖学（全英）", href: location.protocol === "file:" ? "anatomy/index.html" : "anatomy/", api: "/anatomy/api/sync" }
  ];

  function readJson(k) {
    try {
      const raw = localStorage.getItem(k);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function computeStats(mem) {
    const recs = mem && mem.records && typeof mem.records === "object" ? mem.records : {};
    const now = Date.now();
    let done = 0, good = 0, bad = 0, due = 0, wrongBook = 0, latestTs = 0;
    Object.values(recs).forEach(r => {
      if (!r || typeof r !== "object") return;
      const ts = Number(r.updatedAt || r.lastReviewedAt || 0) || 0;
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
    const memTs = Math.max(latestTs, Number(mem && mem.sessionUpdatedAt) || 0, Number(mem && mem.updatedAt) || 0);
    return { done, good, bad, due, wrongBook, latestTs: memTs };
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme === "dark" ? "dark" : "light");
  }

  // Sync theme with saved quiz prefs
  const courseMems = COURSES.map(c => readJson(c.memKey));
  const savedTheme = localStorage.getItem("portal_theme")
    || courseMems.map(m => m && m.prefs && m.prefs.theme).find(Boolean)
    || "light";
  applyTheme(savedTheme);

  document.getElementById("btnPortalTheme").addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    applyTheme(next);
    try { localStorage.setItem("portal_theme", next); } catch (e) {}
    // Propagate theme preference gently if records already exist
    COURSES.forEach(c => {
      const m = readJson(c.memKey);
      if (m && m.prefs && typeof m.prefs === "object") {
        m.prefs.theme = next;
        m.prefsUpdatedAt = Date.now();
        try { localStorage.setItem(c.memKey, JSON.stringify(m)); } catch (e) {}
      }
    });
  });

  // Populate live stats
  document.getElementById("immunoEnterLink").href = COURSES[2].href;
  document.getElementById("mayuanEnterLink").href = COURSES[3].href;
  document.getElementById("anaEnterLink").href = COURSES[4].href;
  let totalDone = 0, totalGood = 0, totalBad = 0, totalDue = 0, totalWrong = 0;
  let resumeCourse = null;

  COURSES.forEach((c, idx) => {
    const mem = courseMems[idx];
    const st = computeStats(mem);
    const pct = c.total ? Math.round((st.done / c.total) * 100) : 0;
    const acc = (st.good + st.bad) > 0 ? Math.round((st.good / (st.good + st.bad)) * 100) + "%" : "—";
    const pfx = c.pfx;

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
      pill.querySelector("span").textContent = active ? "已开启云同步" : "未开启同步";
    });
  }

  function setSyncStatus(text, tone) {
    const el = document.getElementById("portalSyncStatus");
    el.textContent = text;
    el.className = "sync-status-text" + (tone ? " " + tone : "");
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

  function syncPortalKeyVis(visible) {
    keyInput.type = visible ? "text" : "password";
    if (visBtn) visBtn.setAttribute("aria-pressed", visible ? "true" : "false");
  }

  function openSyncModal(trigger) {
    activeSharedKey = resolveSharedKey();
    refreshSyncIndicators(activeSharedKey);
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

  document.getElementById("btnPortalSyncGen").addEventListener("click", () => {
    syncPortalKeyVis(true);
    keyInput.value = generateSyncKey();
    keyInput.focus();
    keyInput.select();
    setSyncStatus("已生成随机口令，请点击「开启并校验」并妥善保存。", "mid");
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
      setSyncStatus("已保存统一口令（本地 file:// 预览不请求云端，线上部署后自动生效）。", "good");
      return;
    }

    saveBtn.disabled = true;
    setSyncStatus("正在向 Cloudflare D1 校验口令…", "mid");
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
        return c.label.split("与")[0] + "云端 " + count + " 题";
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
    if (!window.confirm("确定断开当前设备的云同步吗？（生化、组胚、免疫与马原共用同一口令，断开后四科在本机均停止同步，本地与云端已保存的进度都不会被删除）")) return;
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
    };
    if (!CLOUD_SUPPORTED) {
      showApplyMsg("仅在线上 Cloudflare 站点支持提交口令申请。", "bad");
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
      showApplyMsg((data.message || "申请已提交") + "（请记好你填写的口令，批准后在上方输入即可开启同步）", "good");
    } catch {
      showApplyMsg("网络异常，请稍后重试。", "bad");
    } finally {
      btn.disabled = false;
    }
  });

  window.addEventListener("storage", e => {
    if (e.key !== SHARED_SYNC_KEY) return;
    activeSharedKey = (e.newValue || "").trim();
    refreshSyncIndicators(activeSharedKey);
  });

  const grandTotal = COURSES.reduce((s, c) => s + c.total, 0);
  document.getElementById("statTotalDone").textContent = `${totalDone.toLocaleString()} / ${grandTotal.toLocaleString()}`;
  document.getElementById("statTotalAcc").textContent = (totalGood + totalBad) > 0 ? Math.round((totalGood / (totalGood + totalBad)) * 100) + "%" : "—";
  document.getElementById("statTotalDue").textContent = totalDue;
  document.getElementById("statTotalWrong").textContent = totalWrong;

  if (resumeCourse) {
    const btn = document.getElementById("resumePrimaryBtn");
    btn.href = resumeCourse.c.href;
    document.getElementById("resumePrimaryLabel").textContent = `继续上次学习 · ${resumeCourse.c.label}`;
  }

  async function loadCourseReactions() {
    if (!CLOUD_SUPPORTED) return;
    try {
      const res = await fetch("/api/reactions", { method: "GET", cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      const map = data && data.courses && typeof data.courses === "object" ? data.courses : {};
      COURSES.forEach(c => {
        const entry = map[c.key] || {};
        const downEl = document.getElementById(c.pfx + "VentDown");
        const poopEl = document.getElementById(c.pfx + "VentPoop");
        if (downEl) downEl.textContent = Math.max(0, Number(entry.thumbsDown) || 0).toLocaleString();
        if (poopEl) poopEl.textContent = Math.max(0, Number(entry.poop) || 0).toLocaleString();
      });
    } catch {}
  }
  loadCourseReactions();
  window.addEventListener("pageshow", () => { loadCourseReactions(); });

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
    ["bioEnterLink", "immunoEnterLink", "mayuanEnterLink", "anaEnterLink", "resumePrimaryBtn"].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      const go = () => prefetchManifest(el.getAttribute("href") || "");
      el.addEventListener("pointerenter", go, { once: true, passive: true });
      el.addEventListener("touchstart", go, { once: true, passive: true });
    });
  }
})();
