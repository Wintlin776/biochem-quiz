(function () {
  "use strict";

  const SHARED_SYNC_KEY = "medical_quiz_shared_sync_key_v1";
  const COURSE_ENTRIES = Object.entries(window.QuizCourses || {});
  const COURSE_SHORT_NAMES = new Map(
    COURSE_ENTRIES.map(([id, cfg]) => [id, cfg.shortName || cfg.name || id])
  );
  const MODEL_DISPLAY_NAMES = new Map([
    ["gemini-helium", "Gemini Helium"],
    ["gemini-4-hydrogen", "Gemini 4 Hydrogen"],
    ["gemini-3.5-flash-lite", "Flash-Lite"],
    ["gemini-4-neon", "Gemini 4 Neon"],
  ]);
  let adminKey = "";
  let latestAccounts = [];
  let latestMemberLimit = 10;
  let latestRemainingSlots = 10;
  let toastTimer = null;
  let copyResetTimer = null;
  let pendingHighlightTimer = null;
  let isLoggingIn = false;
  let isRenaming = false;
  let renameTarget = null;
  let isDeleting = false;
  let deleteTarget = null;
  const pendingKeyHashes = new Set();

  const $ = id => document.getElementById(id);

  function formatModelName(modelId) {
    const id = String(modelId || "").trim();
    if (!id) return "";
    return MODEL_DISPLAY_NAMES.get(id) || id;
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showToast(msg, isErr) {
    const el = $("adminToast");
    if (!el) return;
    el.textContent = msg;
    el.className = "admin-toast" + (isErr ? " is-err" : "");
    window.LiveAnnouncer?.announce(msg, isErr ? "assertive" : "polite");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2600);
  }

  function formatRelTime(ts) {
    const n = Number(ts || 0);
    if (!n) return "—";
    const diffSec = Math.max(0, Math.floor((Date.now() - n) / 1000));
    if (diffSec < 60) return "刚刚";
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
    const d = new Date(n);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }

  function formatExactTime(ts) {
    const n = Number(ts || 0);
    if (!n) return "";
    const d = new Date(n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
  }

  function formatTokens(n) {
    const num = Number(n || 0);
    if (num >= 10000) return `${(num / 10000).toFixed(1)}w`;
    if (num >= 1000) return `${(num / 1000).toFixed(1)}k`;
    return String(num);
  }

  async function apiFetch(method, path, body) {
    const res = await fetch(path, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-Sync-Key": adminKey,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `请求失败（HTTP ${res.status}）`);
      err.status = res.status;
      err.code = data.code;
      throw err;
    }
    return data;
  }

  function setAuthError(errMsg) {
    const errEl = $("adminAuthError");
    const inputEl = $("adminKeyInput");
    if (errMsg) {
      if (errEl) {
        errEl.textContent = errMsg;
        errEl.classList.remove("hidden");
      }
      if (inputEl) {
        inputEl.setAttribute("aria-invalid", "true");
        inputEl.setAttribute("aria-describedby", "adminAuthError");
      }
      window.LiveAnnouncer?.announce(errMsg, "assertive");
    } else {
      if (errEl) {
        errEl.textContent = "";
        errEl.classList.add("hidden");
      }
      if (inputEl) {
        inputEl.removeAttribute("aria-invalid");
        inputEl.removeAttribute("aria-describedby");
      }
    }
  }

  function isDashboardVisible() {
    const dash = $("adminDashboard");
    return !!(dash && !dash.classList.contains("hidden"));
  }

  function showAuthGate(errMsg) {
    $("adminLoadingState").classList.add("hidden");
    $("adminLoadError").classList.add("hidden");
    $("adminAuthGate").classList.remove("hidden");
    $("adminDashboard").classList.add("hidden");
    $("btnAdminRefresh").classList.add("hidden");
    setAuthError(errMsg);
  }

  function showLoadingState() {
    $("adminAuthGate").classList.add("hidden");
    $("adminLoadError").classList.add("hidden");
    $("adminDashboard").classList.add("hidden");
    $("btnAdminRefresh").classList.add("hidden");
    $("adminLoadingState").classList.remove("hidden");
  }

  function showLoadError(errMsg) {
    $("adminAuthGate").classList.add("hidden");
    $("adminLoadingState").classList.add("hidden");
    $("adminDashboard").classList.add("hidden");
    $("btnAdminRefresh").classList.add("hidden");
    $("adminLoadErrorMsg").textContent = errMsg || "加载管理后台数据失败，请稍后重试。";
    $("adminLoadError").classList.remove("hidden");
  }

  function showDashboard() {
    $("adminAuthGate").classList.add("hidden");
    $("adminLoadingState").classList.add("hidden");
    $("adminLoadError").classList.add("hidden");
    $("adminDashboard").classList.remove("hidden");
    $("btnAdminRefresh").classList.remove("hidden");
  }

  function isControlBusy(control) {
    return Boolean(control && (control.disabled || control.getAttribute("aria-disabled") === "true" || control.getAttribute("aria-busy") === "true"));
  }

  function setControlBusy(control, busy) {
    if (!control) return;
    if (busy) {
      control.setAttribute("aria-disabled", "true");
      control.setAttribute("aria-busy", "true");
    } else {
      control.removeAttribute("aria-disabled");
      control.removeAttribute("aria-busy");
    }
  }

  function getAdminFallbackTarget(preferredKeyHash) {
    const tbody = $("accountsTbody");
    if (preferredKeyHash && tbody) {
      const renamed = Array.from(tbody.querySelectorAll("[data-rename]"))
        .find(el => el.dataset.rename === preferredKeyHash);
      if (renamed) return renamed;
    }
    const accountsHeading = tbody?.closest("section")?.querySelector("h2");
    if (accountsHeading) return accountsHeading;
    return $("main-content");
  }

  function resolveAdminFocusContainer(control) {
    if (!control) return null;
    const pendingList = $("pendingList");
    if (pendingList && pendingList.contains(control)) return pendingList;
    const accountsTbody = $("accountsTbody");
    if (accountsTbody && accountsTbody.contains(control)) return accountsTbody;
    return null;
  }

  function resetCopyButtonState() {
    clearTimeout(copyResetTimer);
    copyResetTimer = null;
    const btn = $("btnCopyCreatedKeys");
    if (!btn) return;
    btn.classList.remove("is-refreshed");
    btn.textContent = "一键全部复制";
  }

  function openCreatedModal(items, trigger) {
    resetCopyButtonState();
    const lines = items.map(it => `${it.label}：${it.passphrase}（同步：${it.syncEnabled ? "开" : "关"}，Gemini：${it.aiEnabled ? "开" : "关"}）`);
    $("createdKeysOutput").value = lines.join("\n");
    window.FocusManager.openModalDialog($("createdModal"), trigger, $("btnCopyCreatedKeys"));
  }

  function openRenameModal(keyHash, acct, trigger) {
    if (pendingKeyHashes.has(keyHash) || isRenaming) return;
    renameTarget = { keyHash, currentLabel: acct ? acct.label : "", trigger: trigger || null };
    const input = $("renameLabelInput");
    const errEl = $("renameError");
    input.value = renameTarget.currentLabel;
    errEl.textContent = "";
    errEl.classList.add("hidden");
    window.FocusManager.openModalDialog($("renameModal"), trigger, input);
    input.select();
  }

  function computeLocalSummary(accounts) {
    const members = accounts.filter(a => !a.isAdmin);
    const memberCount = members.filter(a => a.status !== "pending").length;
    const memberLimit = latestMemberLimit || 10;
    return {
      memberCount,
      memberLimit,
      remainingSlots: Math.max(0, memberLimit - memberCount),
      pendingCount: members.filter(a => a.status === "pending").length,
      aiEnabledCount: members.filter(a => a.status === "active" && a.aiEnabled).length,
      totalAiRequests: accounts.reduce((sum, a) => sum + Number(a.aiRequestsTotal || 0), 0),
      totalAiTokens: accounts.reduce((sum, a) => sum + Number(a.aiTokensTotal || 0), 0),
    };
  }

  function applyQuotaControls(remainingSlots, memberCount, memberLimit) {
    const slots = Math.max(0, Number(remainingSlots ?? 0));
    const limit = Math.max(1, Number(memberLimit || latestMemberLimit || 10));
    const used = Math.max(0, Number(memberCount ?? (limit - slots)));
    const isFull = slots <= 0;
    latestMemberLimit = limit;
    latestRemainingSlots = slots;

    const slotsText = $("remainingSlotsText");
    if (slotsText) {
      slotsText.textContent = `当前剩余 ${slots} 个名额`;
      slotsText.classList.toggle("is-full", isFull);
    }

    const quotaHint = $("quotaFullHint");
    if (quotaHint) {
      if (isFull) {
        quotaHint.textContent = `名额已满（${used}/${limit}），请先删除旧口令释放名额`;
        quotaHint.classList.remove("hidden");
      } else {
        quotaHint.textContent = "";
        quotaHint.classList.add("hidden");
      }
    }

    const createOneBtn = $("btnCreateOne");
    const batchCreateBtn = $("btnBatchCreate");
    const batchInput = $("batchCountInput");
    if (createOneBtn) createOneBtn.disabled = isFull;
    if (batchCreateBtn) batchCreateBtn.disabled = isFull;
    if (batchInput) {
      batchInput.disabled = isFull;
      if (!isFull) {
        batchInput.max = String(slots);
        if (Number(batchInput.value) > slots) {
          batchInput.value = String(slots);
        } else if (!batchInput.value || Number(batchInput.value) < 1) {
          batchInput.value = "1";
        }
      }
    }

    const pendingList = $("pendingList");
    if (pendingList) {
      pendingList.querySelectorAll("[data-approve-sync], [data-approve-all]").forEach(btn => {
        btn.disabled = isFull;
        if (isFull) {
          btn.title = "名额已满，请先删除旧口令释放名额";
        } else {
          btn.removeAttribute("title");
        }
      });
    }
  }

  function applySummary(summary) {
    const s = summary || {};
    const memberCount = Number(s.memberCount || 0);
    const memberLimit = Number(s.memberLimit || latestMemberLimit || 10);
    const remainingSlots = s.remainingSlots !== undefined
      ? Number(s.remainingSlots)
      : Math.max(0, memberLimit - memberCount);

    $("admQuota").textContent = `${memberCount} / ${memberLimit}`;
    $("admPending").textContent = String(s.pendingCount || 0);
    $("admAiEnabled").textContent = String(s.aiEnabledCount || 0);
    $("admAiUsage").textContent = String(s.totalAiRequests || 0);
    $("admAiTokens").textContent = `累计 AI 调用 · ${formatTokens(s.totalAiTokens || 0)} tokens`;
    applyQuotaControls(remainingSlots, memberCount, memberLimit);
  }

  function applyAccountPatchToRow(keyHash, updatedAccount) {
    const idx = latestAccounts.findIndex(a => a.keyHash === keyHash);
    if (idx >= 0) {
      latestAccounts[idx] = { ...latestAccounts[idx], ...updatedAccount };
    }
    const merged = idx >= 0 ? latestAccounts[idx] : updatedAccount;
    const tbody = $("accountsTbody");
    const row = tbody
      ? Array.from(tbody.querySelectorAll("tr")).find(tr => tr.dataset.keyHash === keyHash)
      : null;
    if (row && merged) {
      const syncInput = row.querySelector("[data-toggle-sync]");
      if (syncInput && merged.syncEnabled !== undefined) {
        syncInput.checked = Boolean(merged.syncEnabled);
      }
      const aiInput = row.querySelector("[data-toggle-ai]");
      if (aiInput && merged.aiEnabled !== undefined) {
        aiInput.checked = Boolean(merged.aiEnabled);
      }
      const limInput = row.querySelector("[data-limit-input]");
      if (limInput && merged.aiDailyLimit !== undefined) {
        limInput.value = merged.aiDailyLimit === null ? "" : String(merged.aiDailyLimit);
      }
    }
    applySummary(computeLocalSummary(latestAccounts));
  }

  function openDeleteModal(keyHash, label, trigger) {
    if (!keyHash || pendingKeyHashes.has(keyHash) || isDeleting) return;
    const displayLabel = label || "该成员";
    deleteTarget = { keyHash, label: displayLabel, trigger: trigger || null };
    const descEl = $("deleteModalDesc");
    const errEl = $("deleteError");
    if (descEl) {
      descEl.textContent = `确定删除成员「${displayLabel}」的口令吗？删除后将同时清除该成员在各科的云端同步进度，并立即释放 1 个成员名额。`;
    }
    if (errEl) {
      errEl.textContent = "";
      errEl.classList.add("hidden");
    }
    window.FocusManager.openModalDialog($("deleteModal"), trigger, $("btnCancelDelete"));
  }

  function focusPendingCard(keyHash) {
    const pendingList = $("pendingList");
    if (!pendingList) return;
    const card = Array.from(pendingList.querySelectorAll(".admin-pending-item"))
      .find(el => el.dataset.keyHash === keyHash);
    if (!card) return;

    const prefersReducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (typeof card.scrollIntoView === "function") {
      card.scrollIntoView({ behavior: prefersReducedMotion ? "auto" : "smooth", block: "center" });
    }
    pendingList.querySelectorAll(".admin-pending-item.is-highlighted")
      .forEach(el => el.classList.remove("is-highlighted"));
    card.classList.add("is-highlighted");
    clearTimeout(pendingHighlightTimer);
    pendingHighlightTimer = setTimeout(() => {
      card.classList.remove("is-highlighted");
    }, 1800);

    const focusTarget = card.querySelector("[data-approve-sync]:not([disabled]), [data-approve-all]:not([disabled]), [data-reject]:not([disabled])");
    if (focusTarget) {
      focusTarget.focus({ preventScroll: true });
    } else {
      if (!card.hasAttribute("tabindex")) card.setAttribute("tabindex", "-1");
      card.focus({ preventScroll: true });
    }
  }

  function renderPending(accounts) {
    const pending = accounts.filter(a => a.status === "pending");
    const section = $("pendingSection");
    const list = $("pendingList");
    $("pendingBadge").textContent = String(pending.length);
    if (!pending.length) {
      section.classList.add("hidden");
      list.innerHTML = "";
      return;
    }
    const isFull = latestRemainingSlots <= 0;
    const disabledAttr = isFull ? ` disabled title="名额已满，请先删除旧口令释放名额"` : "";
    section.classList.remove("hidden");
    list.innerHTML = pending.map(a => `
      <div class="admin-pending-item" data-key-hash="${escapeHtml(a.keyHash)}">
        <div class="admin-pending-info">
          <strong>${escapeHtml(a.label)}</strong>
          <span class="admin-muted">掩码 ${escapeHtml(a.keyHint)} · 申请于 ${escapeHtml(formatExactTime(a.createdAt))}</span>
        </div>
        <div class="admin-pending-actions">
          <button type="button" class="sync-pill-btn" data-approve-sync="${escapeHtml(a.keyHash)}"${disabledAttr}>批准（仅同步）</button>
          <button type="button" class="sync-pill-btn admin-action-btn" data-approve-all="${escapeHtml(a.keyHash)}"${disabledAttr}>批准 + 开 Gemini</button>
          <button type="button" class="btn-danger-outline admin-btn-sm" data-reject="${escapeHtml(a.keyHash)}">拒绝删除</button>
        </div>
      </div>
    `).join("");
  }

  function renderAccounts(accounts) {
    latestAccounts = accounts;
    const tbody = $("accountsTbody");
    tbody.innerHTML = accounts.map(a => {
      const statusBadge = a.isAdmin
        ? `<span class="admin-badge accent">管理员</span>`
        : a.status === "active"
          ? `<span class="admin-badge good">已启用</span>`
          : a.status === "pending"
            ? `<span class="admin-badge warn">待审核</span>`
            : `<span class="admin-badge bad">已停用</span>`;
      const syncChecked = a.syncEnabled ? "checked" : "";
      const aiChecked = a.aiEnabled ? "checked" : "";
      const disableSync = a.isAdmin ? "disabled" : "";
      const aiLimitVal = a.aiDailyLimit === null ? "" : String(a.aiDailyLimit);
      const ops = a.isAdmin
        ? `<span class="admin-muted">主口令受保护</span>`
        : a.status === "pending"
          ? `<div class="admin-row-ops">
               <button type="button" class="admin-mini-btn" data-review-pending="${escapeHtml(a.keyHash)}">去审核</button>
               <button type="button" class="admin-mini-btn danger" data-delete="${escapeHtml(a.keyHash)}">删除</button>
             </div>`
          : `<div class="admin-row-ops">
               <button type="button" class="admin-mini-btn" data-toggle-status="${escapeHtml(a.keyHash)}" data-next-status="${a.status === "active" ? "disabled" : "active"}">${a.status === "active" ? "停用" : "启用"}</button>
               <button type="button" class="admin-mini-btn danger" data-delete="${escapeHtml(a.keyHash)}">删除</button>
             </div>`;

      const ventDown = Number(a.ventThumbsDown || 0);
      const ventPoop = Number(a.ventPoop || 0);
      const ventTotal = ventDown + ventPoop;
      const ventBreakdown = Object.entries(a.ventByCourse || {})
        .filter(([, c]) => (Number(c?.thumbsDown) || 0) + (Number(c?.poop) || 0) > 0)
        .map(([id, c]) => `${COURSE_SHORT_NAMES.get(id) || id} 👎${Number(c.thumbsDown) || 0} 💩${Number(c.poop) || 0}`)
        .join(" · ");
      const progressSpans = COURSE_ENTRIES
        .map(([id, cfg]) => `<span>${escapeHtml(cfg.shortName || cfg.name || id)} <b>${a[`${id}Done`] || 0}</b></span>`)
        .join(`\n              <span class="admin-sep">·</span>\n              `);

      return `
        <tr data-key-hash="${escapeHtml(a.keyHash)}">
          <td class="col-name">
            <div class="admin-name-cell">
              <button type="button" class="admin-rename-btn" data-rename="${escapeHtml(a.keyHash)}" title="点击修改备注名">${escapeHtml(a.label)}</button>
              ${statusBadge}
            </div>
          </td>
          <td class="col-mask" data-label="口令掩码"><code class="admin-code">${escapeHtml(a.keyHint || "****")}</code></td>
          <td class="col-sync" data-label="云同步">
            <label class="admin-switch" title="开关云同步">
              <span class="sr-only">${escapeHtml(a.label)} 云同步开关</span>
              <input type="checkbox" data-toggle-sync="${escapeHtml(a.keyHash)}" ${syncChecked} ${disableSync} />
              <span class="admin-slider"></span>
            </label>
          </td>
          <td class="col-ai" data-label="Gemini AI">
            <label class="admin-switch" title="开关 Gemini AI 助教">
              <span class="sr-only">${escapeHtml(a.label)} Gemini AI 助教开关</span>
              <input type="checkbox" data-toggle-ai="${escapeHtml(a.keyHash)}" ${aiChecked} />
              <span class="admin-slider"></span>
            </label>
          </td>
          <td class="admin-num-cell col-progress" data-label="刷题进度">
            <div class="admin-metric-val">
              ${progressSpans}
            </div>
          </td>
          <td class="admin-num-cell col-vent" data-label="发泄计数" title="${escapeHtml(ventBreakdown || "暂无发泄记录")}">
            <div class="admin-metric-val">
              <span>👎 <b>${ventDown.toLocaleString()}</b></span>
              <span class="admin-sep">·</span>
              <span>💩 <b>${ventPoop.toLocaleString()}</b></span>
              <div class="admin-sub-num">共 ${ventTotal.toLocaleString()} 次</div>
            </div>
          </td>
          <td class="admin-num-cell col-usage" data-label="AI 用量">
            <div class="admin-metric-val">
              <b>${a.todayAiCount}</b> / ${a.aiRequestsTotal}
              <div class="admin-sub-num">${formatTokens(a.aiTokensTotal)} tok</div>
            </div>
          </td>
          <td class="col-limit" data-label="每日上限">
            <input type="number" inputmode="numeric" min="1" max="5000" class="admin-limit-input" data-limit-input="${escapeHtml(a.keyHash)}" value="${escapeHtml(aiLimitVal)}" placeholder="默认" aria-label="${escapeHtml(a.label)} 每日 AI 上限" title="留空使用全局默认每日上限，修改后失焦保存" />
          </td>
          <td class="col-seen" data-label="最近活跃" title="${escapeHtml(formatExactTime(a.lastSeenAt))}">
            <div class="admin-metric-val">
              ${escapeHtml(formatRelTime(a.lastSeenAt))}
              ${a.lastAiAt ? `<div class="admin-sub-num">AI ${escapeHtml(formatRelTime(a.lastAiAt))}</div>` : ""}
            </div>
          </td>
          <td class="col-ops">${ops}</td>
        </tr>
      `;
    }).join("");

    // Keep member filter dropdown in sync
    const sel = $("filterMemberSelect");
    const prevVal = sel.value;
    sel.innerHTML = `<option value="">全部成员</option>` + accounts.map(a =>
      `<option value="${escapeHtml(a.keyHash)}">${escapeHtml(a.label)}</option>`
    ).join("");
    if (accounts.some(a => a.keyHash === prevVal)) sel.value = prevVal;
  }

  function renderActivities(activities) {
    const wrap = $("activityList");
    if (!activities.length) {
      wrap.innerHTML = `<div class="admin-empty">暂无符合筛选条件的活动记录。</div>`;
      return;
    }
    const labels = {
      ai_ask: { text: "AI 提问", cls: "accent" },
      ai_denied: { text: "AI 被拒", cls: "bad" },
      sync_push: { text: "云同步", cls: "good" },
      apply: { text: "口令申请", cls: "warn" },
    };
    wrap.innerHTML = activities.map(act => {
      const meta = labels[act.action] || { text: act.action, cls: "" };
      const courseName = COURSE_SHORT_NAMES.get(act.course) || "";
      const d = act.detail || {};
      let desc = "";
      if (act.action === "ai_ask") {
        const qInfo = d.chapter ? `${courseName} 第${d.chapter}章 第${d.num ?? "?"}题` : courseName;
        const modelLabel = formatModelName(d.model);
        const tok = d.tokens ? ` · ${formatTokens(d.tokens)} tok` : "";
        desc = `${qInfo ? `${qInfo} · ` : ""}${modelLabel}${tok}${d.prompt ? ` — “${d.prompt}”` : ""}`;
      } else if (act.action === "sync_push") {
        desc = `${courseName} ${d.replace ? "覆盖上传" : "增量同步"} ${d.changed || 0} 道题目记录`;
      } else if (act.action === "ai_denied") {
        desc = "尝试调用 Gemini AI 但当前未开启权限，已拦截";
      } else if (act.action === "apply") {
        desc = `提交新口令申请（掩码 ${d.keyHint || "****"}）`;
      }
      return `
        <div class="admin-act-row">
          <span class="admin-badge ${meta.cls}">${escapeHtml(meta.text)}</span>
          <strong class="admin-act-user">${escapeHtml(act.label)}</strong>
          <span class="admin-act-desc">${escapeHtml(desc)}</span>
          <span class="admin-act-time" title="${escapeHtml(formatExactTime(act.createdAt))}">${escapeHtml(formatRelTime(act.createdAt))}</span>
        </div>
      `;
    }).join("");
  }

  let refreshResetTimer = null;
  let activitiesReqSeq = 0;

  async function loadActivities() {
    if (!adminKey) {
      showAuthGate("");
      return false;
    }
    const reqSeq = ++activitiesReqSeq;
    const qs = new URLSearchParams();
    qs.set("section", "activities");
    const mk = $("filterMemberSelect").value;
    const ma = $("filterActionSelect").value;
    if (mk) qs.set("keyHash", mk);
    if (ma) qs.set("action", ma);
    try {
      const data = await apiFetch("GET", `/api/admin?${qs.toString()}`);
      if (reqSeq !== activitiesReqSeq) return true;
      const labelMap = new Map(latestAccounts.map(a => [a.keyHash, a.label]));
      const activities = (data.activities || []).map(act => {
        if (act.label && act.label !== "未知成员") return act;
        const resolved = labelMap.get(act.keyHash);
        return resolved ? { ...act, label: resolved } : act;
      });
      renderActivities(activities);
      return true;
    } catch (err) {
      if (reqSeq !== activitiesReqSeq) return false;
      if (err.status === 401 || err.status === 403) {
        showAuthGate(err.message);
      } else {
        showToast(err.message || "加载活动记录失败", true);
      }
      return false;
    }
  }

  async function loadDashboard(opts = {}) {
    if (!adminKey) {
      showAuthGate("");
      return false;
    }
    const alreadyVisible = isDashboardVisible();
    if (!alreadyVisible) {
      showLoadingState();
    }
    const shouldPreserve = opts.preserveFocus !== false && alreadyVisible && window.FocusManager && typeof window.FocusManager.captureFocus === "function";
    const restorePending = shouldPreserve
      ? window.FocusManager.captureFocus($("pendingList"), {
          fallback: [() => getAdminFallbackTarget()],
        })
      : null;
    const restoreAccounts = shouldPreserve
      ? window.FocusManager.captureFocus($("accountsTbody"), {
          fallback: [() => getAdminFallbackTarget()],
        })
      : null;
    const qs = new URLSearchParams();
    const mk = $("filterMemberSelect").value;
    const ma = $("filterActionSelect").value;
    if (mk) qs.set("keyHash", mk);
    if (ma) qs.set("action", ma);
    try {
      const data = await apiFetch("GET", `/api/admin${qs.toString() ? "?" + qs.toString() : ""}`);
      setAuthError("");
      showDashboard();

      applySummary(data.summary || {});

      renderPending(data.accounts || []);
      renderAccounts(data.accounts || []);
      renderActivities(data.activities || []);
      restorePending?.();
      restoreAccounts?.();
      return true;
    } catch (err) {
      restorePending?.cancel?.();
      restoreAccounts?.cancel?.();
      if (err.status === 401 || err.status === 403) {
        showAuthGate(err.message);
      } else if (!alreadyVisible) {
        showLoadError(err.message || "加载失败");
      } else {
        showToast(err.message || "加载失败", true);
      }
      return false;
    }
  }

  async function patchAccount(keyHash, patch, successMsg, control, opts = {}) {
    if (!keyHash || pendingKeyHashes.has(keyHash)) return false;
    const isInline = Boolean(opts.inline);
    const focusContainer = !isInline ? resolveAdminFocusContainer(control) : null;
    const restoreFocus = focusContainer && window.FocusManager && typeof window.FocusManager.captureFocus === "function"
      ? window.FocusManager.captureFocus(focusContainer, {
          fallback: [() => getAdminFallbackTarget(keyHash)],
        })
      : null;
    pendingKeyHashes.add(keyHash);
    setControlBusy(control, true);
    try {
      const res = await apiFetch("PATCH", "/api/admin", { keyHash, ...patch });
      if (isInline) {
        applyAccountPatchToRow(keyHash, res?.account || patch);
      }
      if (successMsg) showToast(successMsg);
      return true;
    } catch (err) {
      if (isInline) {
        opts.rollback?.();
      }
      showToast(err.message || "更新失败", true);
      if (isInline && control && control.isConnected && document.activeElement !== control) {
        control.focus({ preventScroll: true });
      }
      return false;
    } finally {
      if (isInline) {
        pendingKeyHashes.delete(keyHash);
        setControlBusy(control, false);
      } else {
        try {
          await loadDashboard({ preserveFocus: false });
        } finally {
          pendingKeyHashes.delete(keyHash);
          setControlBusy(control, false);
          restoreFocus?.();
        }
      }
    }
  }

  function deleteAccount(keyHash, label, control) {
    if (!keyHash || pendingKeyHashes.has(keyHash) || isDeleting) return false;
    openDeleteModal(keyHash, label, control);
    return true;
  }

  function bindEvents() {
    $("btnAdminRefresh").addEventListener("click", async () => {
      const btn = $("btnAdminRefresh");
      const labelEl = btn.querySelector("span");
      if (isControlBusy(btn)) return;
      clearTimeout(refreshResetTimer);
      setControlBusy(btn, true);
      btn.classList.remove("is-refreshed");
      btn.classList.add("is-loading");
      if (labelEl) labelEl.textContent = "刷新中…";
      const minDelay = new Promise(r => setTimeout(r, 380));
      let ok = false;
      try {
        const [result] = await Promise.all([loadDashboard(), minDelay]);
        ok = !!result;
      } finally {
        setControlBusy(btn, false);
        btn.classList.remove("is-loading");
      }
      if (ok) {
        btn.classList.add("is-refreshed");
        if (labelEl) labelEl.textContent = "已刷新";
        const now = new Date();
        const hhmmss = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`;
        showToast(`数据已刷新（${hhmmss}）`);
        refreshResetTimer = setTimeout(() => {
          btn.classList.remove("is-refreshed");
          if (labelEl) labelEl.textContent = "刷新数据";
        }, 1400);
      } else {
        if (labelEl) labelEl.textContent = "刷新数据";
      }
    });

    $("btnAdminRetry").addEventListener("click", async () => {
      const btn = $("btnAdminRetry");
      if (isControlBusy(btn)) return;
      setControlBusy(btn, true);
      try {
        await loadDashboard();
      } finally {
        setControlBusy(btn, false);
      }
    });

    $("btnAdminBackToLogin").addEventListener("click", () => {
      showAuthGate("");
      const input = $("adminKeyInput");
      if (input) input.focus();
    });

    $("btnAdminLogin").addEventListener("click", async () => {
      const btn = $("btnAdminLogin");
      const input = $("adminKeyInput");
      if (isLoggingIn || btn.disabled) return;
      const k = (input.value || "").trim();
      if (k.length < 6) {
        showAuthGate("请输入 6 位以上管理员主口令");
        return;
      }
      isLoggingIn = true;
      btn.disabled = true;
      input.disabled = true;
      btn.setAttribute("aria-busy", "true");
      btn.textContent = "验证中…";
      adminKey = k;
      try {
        await apiFetch("GET", "/api/admin?ping=1");
        try { localStorage.setItem(SHARED_SYNC_KEY, k); } catch {}
        await loadDashboard();
      } catch (err) {
        adminKey = "";
        showAuthGate(err.message || "登录校验失败");
      } finally {
        isLoggingIn = false;
        btn.disabled = false;
        input.disabled = false;
        btn.removeAttribute("aria-busy");
        btn.textContent = "登录后台";
      }
    });
    $("adminKeyInput").addEventListener("keydown", e => {
      if (e.key === "Enter" && !isLoggingIn) $("btnAdminLogin").click();
    });

    $("btnCreateOne").addEventListener("click", async () => {
      const btn = $("btnCreateOne");
      if (isControlBusy(btn)) return;
      setControlBusy(btn, true);
      try {
        const res = await apiFetch("POST", "/api/admin", {
          action: "create",
          label: $("newLabelInput").value.trim(),
          passphrase: $("newPassInput").value.trim(),
          syncEnabled: $("newSyncChk").checked,
          aiEnabled: $("newAiChk").checked,
        });
        $("newLabelInput").value = "";
        $("newPassInput").value = "";
        if (typeof res.remainingSlots === "number") {
          applyQuotaControls(res.remainingSlots);
        }
        openCreatedModal(res.created || [], btn);
        await loadDashboard();
      } catch (err) {
        showToast(err.message || "创建失败", true);
      } finally {
        setControlBusy(btn, false);
      }
    });

    $("btnBatchCreate").addEventListener("click", async () => {
      const btn = $("btnBatchCreate");
      if (isControlBusy(btn)) return;
      setControlBusy(btn, true);
      try {
        const res = await apiFetch("POST", "/api/admin", {
          action: "batch_create",
          prefix: $("batchPrefixInput").value.trim() || "同学",
          count: Number($("batchCountInput").value || 0),
          syncEnabled: $("batchSyncChk").checked,
          aiEnabled: $("batchAiChk").checked,
        });
        if (typeof res.remainingSlots === "number") {
          applyQuotaControls(res.remainingSlots);
        }
        openCreatedModal(res.created || [], btn);
        await loadDashboard();
      } catch (err) {
        showToast(err.message || "批量生成失败", true);
      } finally {
        setControlBusy(btn, false);
      }
    });

    $("pendingList").addEventListener("click", e => {
      const approveSync = e.target.closest("[data-approve-sync]");
      if (approveSync) {
        if (isControlBusy(approveSync)) return;
        patchAccount(approveSync.dataset.approveSync, { status: "active", syncEnabled: true, aiEnabled: false }, "已批准（仅开启云同步）", approveSync);
        return;
      }
      const approveAll = e.target.closest("[data-approve-all]");
      if (approveAll) {
        if (isControlBusy(approveAll)) return;
        patchAccount(approveAll.dataset.approveAll, { status: "active", syncEnabled: true, aiEnabled: true }, "已批准并开启 Gemini 权限", approveAll);
        return;
      }
      const rejectBtn = e.target.closest("[data-reject]");
      if (rejectBtn) {
        if (isControlBusy(rejectBtn)) return;
        const kh = rejectBtn.dataset.reject;
        const acct = latestAccounts.find(a => a.keyHash === kh);
        deleteAccount(kh, acct ? acct.label : "该申请", rejectBtn);
      }
    });

    $("accountsTbody").addEventListener("change", e => {
      const syncChk = e.target.closest("[data-toggle-sync]");
      if (syncChk) {
        const kh = syncChk.dataset.toggleSync;
        const prevChecked = !syncChk.checked;
        if (isControlBusy(syncChk) || pendingKeyHashes.has(kh)) {
          syncChk.checked = prevChecked;
          return;
        }
        patchAccount(
          kh,
          { syncEnabled: syncChk.checked },
          syncChk.checked ? "已开启云同步" : "已关闭云同步",
          syncChk,
          {
            inline: true,
            rollback: () => {
              syncChk.checked = prevChecked;
            },
          }
        );
        return;
      }
      const aiChk = e.target.closest("[data-toggle-ai]");
      if (aiChk) {
        const kh = aiChk.dataset.toggleAi;
        const prevChecked = !aiChk.checked;
        if (isControlBusy(aiChk) || pendingKeyHashes.has(kh)) {
          aiChk.checked = prevChecked;
          return;
        }
        patchAccount(
          kh,
          { aiEnabled: aiChk.checked },
          aiChk.checked ? "已授权使用 Gemini AI" : "已关闭 Gemini AI 权限",
          aiChk,
          {
            inline: true,
            rollback: () => {
              aiChk.checked = prevChecked;
            },
          }
        );
        return;
      }
      const limInput = e.target.closest("[data-limit-input]");
      if (limInput) {
        const kh = limInput.dataset.limitInput;
        const acct = latestAccounts.find(a => a.keyHash === kh);
        const prevLimit = acct && acct.aiDailyLimit !== null && acct.aiDailyLimit !== undefined
          ? String(acct.aiDailyLimit)
          : "";
        if (isControlBusy(limInput) || pendingKeyHashes.has(kh)) {
          limInput.value = prevLimit;
          return;
        }
        const val = limInput.value.trim();
        if (val === prevLimit) return;
        patchAccount(
          kh,
          { aiDailyLimit: val === "" ? null : Number(val) },
          val === "" ? "已恢复默认每日上限" : `已设每日上限 ${val} 次`,
          limInput,
          {
            inline: true,
            rollback: () => {
              limInput.value = prevLimit;
            },
          }
        );
      }
    });

    $("accountsTbody").addEventListener("click", e => {
      const renameBtn = e.target.closest("[data-rename]");
      if (renameBtn) {
        if (isControlBusy(renameBtn)) return;
        const kh = renameBtn.dataset.rename;
        const acct = latestAccounts.find(a => a.keyHash === kh);
        openRenameModal(kh, acct, renameBtn);
        return;
      }
      const reviewBtn = e.target.closest("[data-review-pending]");
      if (reviewBtn) {
        if (isControlBusy(reviewBtn)) return;
        focusPendingCard(reviewBtn.dataset.reviewPending);
        return;
      }
      const statusBtn = e.target.closest("[data-toggle-status]");
      if (statusBtn) {
        if (isControlBusy(statusBtn)) return;
        const nextStatus = statusBtn.dataset.nextStatus;
        patchAccount(statusBtn.dataset.toggleStatus, { status: nextStatus }, nextStatus === "active" ? "已重新启用口令" : "已停用该口令", statusBtn);
        return;
      }
      const delBtn = e.target.closest("[data-delete]");
      if (delBtn) {
        if (isControlBusy(delBtn)) return;
        const kh = delBtn.dataset.delete;
        const acct = latestAccounts.find(a => a.keyHash === kh);
        deleteAccount(kh, acct ? acct.label : "该成员", delBtn);
      }
    });

    $("filterMemberSelect").addEventListener("change", loadActivities);
    $("filterActionSelect").addEventListener("change", loadActivities);

    const createdDialog = $("createdModal");
    const renameDialog = $("renameModal");
    const deleteDialog = $("deleteModal");

    const closeCreatedModal = () => {
      resetCopyButtonState();
      window.FocusManager.closeModalDialog(createdDialog);
    };
    const closeRenameModal = () => {
      if (isRenaming) return;
      window.FocusManager.closeModalDialog(renameDialog);
    };
    const closeDeleteModal = () => {
      if (isDeleting) return;
      window.FocusManager.closeModalDialog(deleteDialog);
    };

    createdDialog.addEventListener("close", resetCopyButtonState);
    renameDialog.addEventListener("cancel", e => {
      if (isRenaming) e.preventDefault();
    });
    renameDialog.addEventListener("close", () => {
      renameTarget = null;
      const errEl = $("renameError");
      if (errEl) {
        errEl.textContent = "";
        errEl.classList.add("hidden");
      }
    });
    deleteDialog.addEventListener("cancel", e => {
      if (isDeleting) e.preventDefault();
    });
    deleteDialog.addEventListener("close", () => {
      deleteTarget = null;
      const errEl = $("deleteError");
      if (errEl) {
        errEl.textContent = "";
        errEl.classList.add("hidden");
      }
    });

    $("btnCloseDeleteModal").addEventListener("click", closeDeleteModal);
    $("btnCancelDelete").addEventListener("click", closeDeleteModal);
    $("btnConfirmDelete").addEventListener("click", async () => {
      if (isDeleting || !deleteTarget) return;
      const { keyHash, trigger } = deleteTarget;
      const errEl = $("deleteError");
      const confirmBtn = $("btnConfirmDelete");
      const cancelBtn = $("btnCancelDelete");
      const closeBtn = $("btnCloseDeleteModal");
      const focusContainer = resolveAdminFocusContainer(trigger);
      const restoreDeleteFocus = focusContainer && window.FocusManager && typeof window.FocusManager.captureFocus === "function"
        ? window.FocusManager.captureFocus(focusContainer, {
            activeElement: trigger,
            trackFocusOut: false,
            fallback: [() => getAdminFallbackTarget()],
          })
        : null;

      isDeleting = true;
      pendingKeyHashes.add(keyHash);
      setControlBusy(trigger, true);
      if (errEl) {
        errEl.textContent = "";
        errEl.classList.add("hidden");
      }
      cancelBtn.disabled = true;
      closeBtn.disabled = true;
      setControlBusy(confirmBtn, true);
      confirmBtn.textContent = "删除中…";

      let ok = false;
      try {
        await apiFetch("DELETE", "/api/admin", { keyHash });
        ok = true;
        latestAccounts = latestAccounts.filter(a => a.keyHash !== keyHash);
        applySummary(computeLocalSummary(latestAccounts));
        showToast("已删除口令、清除云端进度并释放名额");
        await loadDashboard({ preserveFocus: false });
      } catch (err) {
        const msg = err.message || "删除失败";
        if (errEl) {
          errEl.textContent = msg;
          errEl.classList.remove("hidden");
        }
        showToast(msg, true);
      } finally {
        isDeleting = false;
        pendingKeyHashes.delete(keyHash);
        setControlBusy(trigger, false);
        cancelBtn.disabled = false;
        closeBtn.disabled = false;
        setControlBusy(confirmBtn, false);
        confirmBtn.textContent = "确认删除";
      }

      if (ok) {
        window.FocusManager.closeModalDialog(deleteDialog);
        restoreDeleteFocus?.({ force: true });
      } else {
        restoreDeleteFocus?.cancel?.();
        cancelBtn.focus();
      }
    });

    $("btnCloseRenameModal").addEventListener("click", closeRenameModal);
    $("btnCancelRename").addEventListener("click", closeRenameModal);
    $("renameForm").addEventListener("submit", async e => {
      e.preventDefault();
      if (isRenaming || !renameTarget) return;
      const input = $("renameLabelInput");
      const errEl = $("renameError");
      const saveBtn = $("btnSaveRename");
      const cancelBtn = $("btnCancelRename");
      const closeBtn = $("btnCloseRenameModal");
      const next = (input.value || "").trim();
      if (!next) {
        errEl.textContent = "备注名不能为空";
        errEl.classList.remove("hidden");
        input.focus();
        return;
      }
      if (next === renameTarget.currentLabel) {
        closeRenameModal();
        return;
      }
      const savedKeyHash = renameTarget.keyHash;
      const restoreRenameFocus = window.FocusManager && typeof window.FocusManager.captureFocus === "function"
        ? window.FocusManager.captureFocus($("accountsTbody"), {
            activeElement: renameTarget.trigger,
            trackFocusOut: false,
            fallback: [() => getAdminFallbackTarget(savedKeyHash)],
          })
        : null;
      isRenaming = true;
      errEl.textContent = "";
      errEl.classList.add("hidden");
      input.disabled = true;
      cancelBtn.disabled = true;
      closeBtn.disabled = true;
      setControlBusy(saveBtn, true);
      saveBtn.textContent = "保存中…";
      let ok = false;
      try {
        ok = await patchAccount(savedKeyHash, { label: next }, "备注名已更新", null);
      } finally {
        isRenaming = false;
        input.disabled = false;
        cancelBtn.disabled = false;
        closeBtn.disabled = false;
        setControlBusy(saveBtn, false);
        saveBtn.textContent = "保存备注名";
      }
      if (ok) {
        window.FocusManager.closeModalDialog(renameDialog);
        restoreRenameFocus?.({ force: true });
      } else {
        restoreRenameFocus?.cancel?.();
        errEl.textContent = "保存失败，请重试";
        errEl.classList.remove("hidden");
        input.focus();
      }
    });

    $("btnCloseCreatedModal").addEventListener("click", closeCreatedModal);
    $("btnDoneCreatedModal").addEventListener("click", closeCreatedModal);

    document.addEventListener("keydown", e => {
      if (e.key !== "Escape") return;
      if (createdDialog.open) {
        e.preventDefault();
        closeCreatedModal();
      } else if (renameDialog.open) {
        e.preventDefault();
        closeRenameModal();
      } else if (deleteDialog.open) {
        e.preventDefault();
        closeDeleteModal();
      }
    });

    const markCopied = () => {
      const btn = $("btnCopyCreatedKeys");
      showToast("已复制全部新口令");
      if (!btn) return;
      clearTimeout(copyResetTimer);
      btn.textContent = "已复制";
      btn.classList.add("is-refreshed");
      copyResetTimer = setTimeout(() => {
        resetCopyButtonState();
      }, 2000);
    };

    $("btnCopyCreatedKeys").addEventListener("click", async () => {
      const output = $("createdKeysOutput");
      const text = output.value;
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        try {
          await navigator.clipboard.writeText(text);
          markCopied();
          return;
        } catch {}
      }
      output.select();
      showToast("请手动全选复制", true);
    });
  }

  // Init
  adminKey = (() => { try { return (localStorage.getItem(SHARED_SYNC_KEY) || "").trim(); } catch { return ""; } })();
  bindEvents();
  loadDashboard();
})();
