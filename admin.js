(function () {
  "use strict";

  const SHARED_SYNC_KEY = "medical_quiz_shared_sync_key_v1";
  const COURSE_ENTRIES = Object.entries(window.QuizCourses || {});
  const COURSE_SHORT_NAMES = new Map(
    COURSE_ENTRIES.map(([id, cfg]) => [id, cfg.shortName || cfg.name || id])
  );
  let adminKey = "";
  let latestAccounts = [];
  let latestSiteStatuses = {};
  let latestNotices = [];
  let toastTimer = null;
  let copyResetTimer = null;
  let isLoggingIn = false;
  let isRenaming = false;
  let renameTarget = null;
  const pendingKeyHashes = new Set();
  const pendingSiteCourses = new Set();
  const pendingNoticeIds = new Set();

  const $ = id => document.getElementById(id);

  const escapeHtml = window.QuizUtils.escapeHtml;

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

  function setRenameError(errMsg) {
    const errEl = $("renameError");
    const inputEl = $("renameLabelInput");
    if (errMsg) {
      if (errEl) {
        errEl.textContent = errMsg;
        errEl.classList.remove("hidden");
      }
      if (inputEl) {
        inputEl.setAttribute("aria-invalid", "true");
        inputEl.setAttribute("aria-describedby", "renameError");
      }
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
    input.value = renameTarget.currentLabel;
    setRenameError("");
    window.FocusManager.openModalDialog($("renameModal"), trigger, input);
    input.select();
  }

  function renderSiteStatuses(siteStatuses) {
    latestSiteStatuses = siteStatuses && typeof siteStatuses === "object" ? siteStatuses : {};
    const wrap = $("siteStatusList");
    if (!wrap) return;
    wrap.innerHTML = COURSE_ENTRIES.map(([id, cfg]) => {
      const st = latestSiteStatuses[id] || { isOpen: id !== "anatomy", maintenanceMessage: "" };
      const isOpen = st.isOpen !== false;
      const msg = typeof st.maintenanceMessage === "string" ? st.maintenanceMessage : "";
      const name = cfg.name || cfg.portalTitle || id;
      const badge = isOpen
        ? `<span class="admin-badge good">开放中</span>`
        : `<span class="admin-badge warn">维护中</span>`;
      const checked = isOpen ? "checked" : "";
      return `
        <div class="admin-site-row${isOpen ? "" : " is-closed"}" data-site-course="${escapeHtml(id)}">
          <div class="admin-site-meta">
            <div class="admin-site-title">
              <strong>${escapeHtml(name)}</strong>
              ${badge}
            </div>
            <label class="admin-switch" title="${isOpen ? "点击关闭该站点进入维护" : "点击重新开放该站点"}">
              <span class="sr-only">${escapeHtml(name)} 站点开放开关</span>
              <input type="checkbox" data-toggle-site="${escapeHtml(id)}" ${checked} />
              <span class="admin-slider"></span>
            </label>
          </div>
          <div class="admin-site-msg-row">
            <input
              type="text"
              maxlength="120"
              class="sync-input admin-site-msg-input"
              data-site-msg-input="${escapeHtml(id)}"
              value="${escapeHtml(msg)}"
              placeholder="维护提示语（留空显示：正在维护中，请稍后再来访问。）"
              aria-label="${escapeHtml(name)} 维护提示语"
            />
            <button type="button" class="admin-mini-btn admin-site-save-btn" data-site-msg-save="${escapeHtml(id)}">保存提示</button>
          </div>
        </div>
      `;
    }).join("");
  }

  function renderNotices(notices) {
    latestNotices = Array.isArray(notices) ? notices : [];
    const wrap = $("noticeList");
    if (!wrap) return;
    if (!latestNotices.length) {
      wrap.innerHTML = `<div class="admin-empty">暂无已发布的弹窗通知。</div>`;
      return;
    }
    wrap.innerHTML = latestNotices.map(n => {
      const active = n.isActive !== false;
      const badge = active
        ? `<span class="admin-badge good">展示中</span>`
        : `<span class="admin-badge">已下线</span>`;
      const checked = active ? "checked" : "";
      return `
        <div class="admin-notice-item${active ? "" : " is-inactive"}" data-notice-id="${escapeHtml(n.id)}">
          <div class="admin-notice-item-head">
            <div class="admin-notice-item-title">
              <strong>${escapeHtml(n.title || "管理员通知")}</strong>
              ${badge}
              <span class="admin-muted" title="${escapeHtml(formatExactTime(n.updatedAt || n.createdAt))}">${escapeHtml(formatRelTime(n.updatedAt || n.createdAt))}</span>
            </div>
            <div class="admin-notice-item-ops">
              <label class="admin-switch" title="${active ? "点击下线该通知" : "点击重新展示该通知"}">
                <span class="sr-only">${escapeHtml(n.title || "通知")} 展示开关</span>
                <input type="checkbox" data-toggle-notice="${escapeHtml(n.id)}" ${checked} />
                <span class="admin-slider"></span>
              </label>
              <button type="button" class="admin-mini-btn danger" data-delete-notice="${escapeHtml(n.id)}">删除</button>
            </div>
          </div>
          <div class="admin-notice-item-body">${escapeHtml(n.content)}</div>
        </div>
      `;
    }).join("");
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
    section.classList.remove("hidden");
    list.innerHTML = pending.map(a => {
      const safeLabel = escapeHtml(a.label);
      const safeHash = escapeHtml(a.keyHash);
      return `
      <div class="admin-pending-item" data-key-hash="${safeHash}">
        <div class="admin-pending-info">
          <strong>${safeLabel}</strong>
          <span class="admin-muted">掩码 ${escapeHtml(a.keyHint)} · 申请于 ${escapeHtml(formatExactTime(a.createdAt))}</span>
        </div>
        <div class="admin-pending-actions">
          <button type="button" class="sync-pill-btn" data-approve-sync="${safeHash}" aria-label="批准（仅同步） ${safeLabel}">批准（仅同步）</button>
          <button type="button" class="sync-pill-btn admin-action-btn" data-approve-all="${safeHash}" aria-label="批准 + 开 Gemini ${safeLabel}">批准 + 开 Gemini</button>
          <button type="button" class="btn-danger-outline admin-btn-sm" data-reject="${safeHash}" aria-label="拒绝删除 ${safeLabel}">拒绝删除</button>
        </div>
      </div>
    `;
    }).join("");
  }

  function getStatusBadgeInfo(a) {
    if (a.isAdmin) return { cls: "accent", text: "管理员" };
    if (a.status === "active") return { cls: "good", text: "已启用" };
    if (a.status === "pending") return { cls: "warn", text: "待审核" };
    return { cls: "bad", text: "已停用" };
  }

  function statusSortRank(status) {
    if (status === "pending") return 0;
    if (status === "active") return 1;
    return 2;
  }

  function compareAccounts(a, b) {
    const adminDiff = (b.isAdmin ? 1 : 0) - (a.isAdmin ? 1 : 0);
    if (adminDiff !== 0) return adminDiff;
    const statusDiff = statusSortRank(a.status) - statusSortRank(b.status);
    if (statusDiff !== 0) return statusDiff;
    return Number(b.createdAt || 0) - Number(a.createdAt || 0);
  }

  function computeSummary(accounts) {
    const members = accounts.filter(a => !a.isAdmin);
    const approvedCount = members.filter(a => a.status !== "pending").length;
    return {
      memberCount: approvedCount,
      activeCount: members.filter(a => a.status === "active").length,
      pendingCount: members.filter(a => a.status === "pending").length,
      disabledCount: members.filter(a => a.status === "disabled").length,
      aiEnabledCount: members.filter(a => a.status === "active" && a.aiEnabled).length,
      totalAiRequests: accounts.reduce((sum, a) => sum + Number(a.aiRequestsTotal || 0), 0),
      totalAiTokens: accounts.reduce((sum, a) => sum + Number(a.aiTokensTotal || 0), 0),
    };
  }

  function renderSummary(s) {
    const summary = s || {};
    $("admQuota").textContent = String(summary.memberCount || 0);
    $("admPending").textContent = String(summary.pendingCount || 0);
    $("admAiEnabled").textContent = String(summary.aiEnabledCount || 0);
    $("admAiUsage").textContent = String(summary.totalAiRequests || 0);
    $("admAiTokens").textContent = `累计 AI 调用 · ${formatTokens(summary.totalAiTokens || 0)} tokens`;
  }

  function mergePatchedAccount(prev, updated) {
    if (!prev) return updated;
    const preserved = {
      todayAiCount: prev.todayAiCount,
      ventThumbsDown: prev.ventThumbsDown,
      ventPoop: prev.ventPoop,
      ventByCourse: prev.ventByCourse,
    };
    for (const [id] of COURSE_ENTRIES) {
      const key = `${id}Done`;
      if (key in prev) preserved[key] = prev[key];
    }
    for (const key of Object.keys(prev)) {
      if (key.endsWith("Done")) preserved[key] = prev[key];
    }
    return {
      ...prev,
      ...updated,
      ...preserved,
    };
  }

  function buildAccountRowHtml(a) {
    const badge = getStatusBadgeInfo(a);
    const statusBadge = `<span class="admin-badge ${badge.cls}">${badge.text}</span>`;
    const syncChecked = a.syncEnabled ? "checked" : "";
    const aiChecked = a.aiEnabled ? "checked" : "";
    const disableSync = a.isAdmin ? "disabled" : "";
    const safeLabel = escapeHtml(a.label);
    const safeHash = escapeHtml(a.keyHash);
    const statusAction = a.status === "active" ? "停用" : "启用";
    const aiLimitVal = a.aiDailyLimit === null ? "" : String(a.aiDailyLimit);
    const ops = a.isAdmin
      ? `<span class="admin-muted">主口令受保护</span>`
      : `<div class="admin-row-ops">
           <button type="button" class="admin-mini-btn" data-toggle-status="${safeHash}" data-next-status="${a.status === "active" ? "disabled" : "active"}" aria-label="${statusAction} ${safeLabel}">${statusAction}</button>
           <button type="button" class="admin-mini-btn danger" data-delete="${safeHash}" aria-label="删除 ${safeLabel}">删除</button>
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
              <button type="button" class="admin-rename-btn" data-rename="${safeHash}" title="点击修改备注名" aria-label="修改 ${safeLabel} 备注名">${safeLabel}</button>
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
              <span><span aria-hidden="true">👎</span><span class="sr-only">倒赞</span> <b>${ventDown.toLocaleString()}</b></span>
              <span class="admin-sep" aria-hidden="true">·</span>
              <span><span aria-hidden="true">💩</span><span class="sr-only">拉完了</span> <b>${ventPoop.toLocaleString()}</b></span>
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
  }

  function renderAccounts(accounts) {
    latestAccounts = accounts;
    const tbody = $("accountsTbody");
    tbody.innerHTML = accounts.map(buildAccountRowHtml).join("");

    // Keep member filter dropdown in sync
    const sel = $("filterMemberSelect");
    const prevVal = sel.value;
    sel.innerHTML = `<option value="">全部成员</option>` + accounts.map(a =>
      `<option value="${escapeHtml(a.keyHash)}">${escapeHtml(a.label)}</option>`
    ).join("");
    if (accounts.some(a => a.keyHash === prevVal)) sel.value = prevVal;
  }

  function updateAccountRowInPlace(account, targetIndex) {
    const tbody = $("accountsTbody");
    if (!tbody) return;
    const currentRows = Array.from(tbody.children);
    let tr = currentRows.find(el => el.dataset.keyHash === account.keyHash);
    if (!tr) {
      const tpl = document.createElement("tbody");
      tpl.innerHTML = buildAccountRowHtml(account);
      tr = tpl.firstElementChild;
      if (!tr) return;
      const refNode = currentRows[targetIndex] || null;
      tbody.insertBefore(tr, refNode);
      return;
    }

    const renameBtn = tr.querySelector("[data-rename]");
    if (renameBtn) {
      renameBtn.textContent = account.label;
      renameBtn.setAttribute("aria-label", `修改 ${account.label} 备注名`);
    }

    const badge = getStatusBadgeInfo(account);
    const badgeEl = tr.querySelector(".admin-name-cell .admin-badge");
    if (badgeEl) {
      badgeEl.className = `admin-badge ${badge.cls}`;
      badgeEl.textContent = badge.text;
    }

    const syncChk = tr.querySelector("[data-toggle-sync]");
    if (syncChk) {
      syncChk.checked = !!account.syncEnabled;
      syncChk.disabled = !!account.isAdmin;
      const sr = syncChk.closest(".admin-switch")?.querySelector(".sr-only");
      if (sr) sr.textContent = `${account.label} 云同步开关`;
    }

    const aiChk = tr.querySelector("[data-toggle-ai]");
    if (aiChk) {
      aiChk.checked = !!account.aiEnabled;
      const sr = aiChk.closest(".admin-switch")?.querySelector(".sr-only");
      if (sr) sr.textContent = `${account.label} Gemini AI 助教开关`;
    }

    const limInput = tr.querySelector("[data-limit-input]");
    if (limInput) {
      limInput.value = account.aiDailyLimit === null ? "" : String(account.aiDailyLimit);
      limInput.setAttribute("aria-label", `${account.label} 每日 AI 上限`);
    }

    const statusBtn = tr.querySelector("[data-toggle-status]");
    if (statusBtn) {
      const statusAction = account.status === "active" ? "停用" : "启用";
      statusBtn.dataset.nextStatus = account.status === "active" ? "disabled" : "active";
      statusBtn.textContent = statusAction;
      statusBtn.setAttribute("aria-label", `${statusAction} ${account.label}`);
    }

    const deleteBtn = tr.querySelector("[data-delete]");
    if (deleteBtn) {
      deleteBtn.setAttribute("aria-label", `删除 ${account.label}`);
    }

    const currentIdx = currentRows.indexOf(tr);
    if (currentIdx !== targetIndex) {
      const refNode = currentRows[targetIndex > currentIdx ? targetIndex + 1 : targetIndex] || null;
      tbody.insertBefore(tr, refNode);
    }
  }

  function syncMemberFilterInPlace(account, targetIndex) {
    const sel = $("filterMemberSelect");
    if (!sel) return;
    const prevVal = sel.value;
    const options = Array.from(sel.options);
    let opt = options.find((o, idx) => idx > 0 && o.value === account.keyHash);
    const desiredIdx = targetIndex + 1;
    if (!opt) {
      opt = document.createElement("option");
      opt.value = account.keyHash;
      opt.textContent = account.label;
      sel.insertBefore(opt, options[desiredIdx] || null);
    } else {
      opt.textContent = account.label;
      const currentIdx = options.indexOf(opt);
      if (currentIdx !== desiredIdx) {
        const refNode = options[desiredIdx > currentIdx ? desiredIdx + 1 : desiredIdx] || null;
        sel.insertBefore(opt, refNode);
      }
    }
    if (prevVal === "" || latestAccounts.some(a => a.keyHash === prevVal)) {
      sel.value = prevVal;
    }
  }

  function reconcilePatchedAccount(updatedAccount) {
    const prev = latestAccounts.find(a => a.keyHash === updatedAccount.keyHash) || null;
    const merged = mergePatchedAccount(prev, updatedAccount);
    const nextAccounts = prev
      ? latestAccounts.map(a => (a.keyHash === merged.keyHash ? merged : a))
      : [...latestAccounts, merged];
    nextAccounts.sort(compareAccounts);
    latestAccounts = nextAccounts;

    const targetIndex = latestAccounts.findIndex(a => a.keyHash === merged.keyHash);
    renderSummary(computeSummary(latestAccounts));
    updateAccountRowInPlace(merged, targetIndex);
    if ((prev && prev.status === "pending") || merged.status === "pending") {
      renderPending(latestAccounts);
    }
    syncMemberFilterInPlace(merged, targetIndex);
  }

  function revertAccountControl(keyHash, control) {
    if (!control) return;
    const cached = latestAccounts.find(a => a.keyHash === keyHash);
    if (!cached) return;
    if (control.hasAttribute("data-toggle-sync")) {
      control.checked = !!cached.syncEnabled;
    } else if (control.hasAttribute("data-toggle-ai")) {
      control.checked = !!cached.aiEnabled;
    } else if (control.hasAttribute("data-limit-input")) {
      control.value = cached.aiDailyLimit === null ? "" : String(cached.aiDailyLimit);
    }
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
        const tok = d.tokens ? ` · ${formatTokens(d.tokens)} tok` : "";
        desc = `${qInfo ? `${qInfo} · ` : ""}${d.model || ""}${tok}${d.prompt ? ` — “${d.prompt}”` : ""}`;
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
    if (!alreadyVisible && !opts.fromLogin) {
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

      const s = data.summary || {};
      renderSummary(s);

      renderPending(data.accounts || []);
      renderSiteStatuses(data.siteStatuses || {});
      renderNotices(data.notices || []);
      const threshold = $("correctionThreshold");
      if (threshold && document.activeElement !== threshold) threshold.value = data.correctionThreshold ?? "";
      renderAccounts(data.accounts || []);
      renderActivities(data.activities || []);
      restorePending?.();
      restoreAccounts?.();
      return true;
    } catch (err) {
      restorePending?.cancel?.();
      restoreAccounts?.cancel?.();
      if (opts.fromLogin) {
        adminKey = "";
        showAuthGate(err.message || "登录校验失败");
      } else if (err.status === 401 || err.status === 403) {
        adminKey = "";
        showAuthGate(err.message);
      } else if (!alreadyVisible) {
        showLoadError(err.message || "加载失败");
      } else {
        showToast(err.message || "加载失败", true);
      }
      return false;
    }
  }

  async function patchSiteStatus(course, patch, successMsg, control) {
    if (!course || pendingSiteCourses.has(course)) return false;
    pendingSiteCourses.add(course);
    setControlBusy(control, true);
    try {
      const res = await apiFetch("PATCH", "/api/admin", { action: "site_status", course, ...patch });
      if (res && res.siteStatuses) {
        renderSiteStatuses(res.siteStatuses);
      } else {
        await loadDashboard({ preserveFocus: false });
      }
      if (successMsg) showToast(successMsg);
      return true;
    } catch (err) {
      showToast(err.message || "更新站点状态失败", true);
      renderSiteStatuses(latestSiteStatuses);
      return false;
    } finally {
      pendingSiteCourses.delete(course);
      setControlBusy(control, false);
    }
  }

  async function patchNotice(id, patch, successMsg, control) {
    const key = String(id || "");
    if (!key || pendingNoticeIds.has(key)) return false;
    pendingNoticeIds.add(key);
    setControlBusy(control, true);
    try {
      const res = await apiFetch("PATCH", "/api/admin", { action: "notice_update", id: Number(id), ...patch });
      if (res && Array.isArray(res.notices)) {
        renderNotices(res.notices);
      } else {
        await loadDashboard({ preserveFocus: false });
      }
      if (successMsg) showToast(successMsg);
      return true;
    } catch (err) {
      showToast(err.message || "更新通知失败", true);
      renderNotices(latestNotices);
      return false;
    } finally {
      pendingNoticeIds.delete(key);
      setControlBusy(control, false);
    }
  }

  async function removeNotice(id, title, control) {
    const key = String(id || "");
    if (!key || pendingNoticeIds.has(key)) return false;
    if (!window.confirm(`确定删除通知「${title || "管理员通知"}」吗？删除后成员将不再收到该弹窗。`)) return false;
    pendingNoticeIds.add(key);
    setControlBusy(control, true);
    try {
      const res = await apiFetch("DELETE", "/api/admin", { action: "notice_delete", id: Number(id) });
      if (res && Array.isArray(res.notices)) {
        renderNotices(res.notices);
      } else {
        await loadDashboard({ preserveFocus: false });
      }
      showToast("已删除通知");
      return true;
    } catch (err) {
      showToast(err.message || "删除通知失败", true);
      return false;
    } finally {
      pendingNoticeIds.delete(key);
      setControlBusy(control, false);
    }
  }

  async function patchAccount(keyHash, patch, successMsg, control) {
    if (!keyHash || pendingKeyHashes.has(keyHash)) return false;
    const focusContainer = resolveAdminFocusContainer(control);
    const restoreFocus = focusContainer && window.FocusManager && typeof window.FocusManager.captureFocus === "function"
      ? window.FocusManager.captureFocus(focusContainer, {
          fallback: [() => getAdminFallbackTarget(keyHash)],
        })
      : null;
    pendingKeyHashes.add(keyHash);
    setControlBusy(control, true);
    let redirectedToAuth = false;
    try {
      const res = await apiFetch("PATCH", "/api/admin", { keyHash, ...patch });
      if (res && res.account) {
        reconcilePatchedAccount(res.account);
      } else {
        await loadDashboard({ preserveFocus: false });
      }
      if (successMsg) showToast(successMsg);
      return true;
    } catch (err) {
      if (err.status === 401 || (err.status === 403 && err.code === "forbidden_admin")) {
        redirectedToAuth = true;
        adminKey = "";
        const renameDialog = $("renameModal");
        if (renameDialog && renameDialog.open) {
          window.FocusManager.closeModalDialog(renameDialog);
        }
        showAuthGate(err.message);
      } else if (err.status === 404) {
        showToast(err.message || "更新失败", true);
        await loadDashboard({ preserveFocus: false });
      } else {
        showToast(err.message || "更新失败", true);
        revertAccountControl(keyHash, control);
      }
      return false;
    } finally {
      pendingKeyHashes.delete(keyHash);
      setControlBusy(control, false);
      if (redirectedToAuth) {
        restoreFocus?.cancel?.();
      } else {
        restoreFocus?.();
      }
    }
  }

  async function deleteAccount(keyHash, label, control) {
    if (!keyHash || pendingKeyHashes.has(keyHash)) return false;
    const wasControlFocused = Boolean(control && document.activeElement === control);
    if (!window.confirm(`确定删除成员「${label}」的口令吗？删除后将同时清除该成员在各科的云端同步进度，对方将立即无法同步、提交发泄计数或使用 Gemini。`)) return false;
    const focusContainer = resolveAdminFocusContainer(control);
    const activeAfterConfirm = document.activeElement;
    const confirmDroppedFocus = wasControlFocused
      && (!activeAfterConfirm || activeAfterConfirm === document.body || activeAfterConfirm === document.documentElement);
    const restoreFocus = focusContainer && window.FocusManager && typeof window.FocusManager.captureFocus === "function"
      ? window.FocusManager.captureFocus(focusContainer, {
          activeElement: confirmDroppedFocus ? control : undefined,
          fallback: [() => getAdminFallbackTarget()],
        })
      : null;
    pendingKeyHashes.add(keyHash);
    setControlBusy(control, true);
    try {
      await apiFetch("DELETE", "/api/admin", { keyHash });
      showToast("已删除口令并清除云端进度");
      await loadDashboard({ preserveFocus: false });
      restoreFocus?.();
      return true;
    } catch (err) {
      restoreFocus?.cancel?.();
      showToast(err.message || "删除失败", true);
      return false;
    } finally {
      pendingKeyHashes.delete(keyHash);
      setControlBusy(control, false);
    }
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
        const ok = await loadDashboard({ fromLogin: true });
        if (ok) {
          try { localStorage.setItem(SHARED_SYNC_KEY, k); } catch {}
        } else {
          adminKey = "";
        }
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
        openCreatedModal(res.created || [], btn);
        await loadDashboard();
      } catch (err) {
        showToast(err.message || "批量生成失败", true);
      } finally {
        setControlBusy(btn, false);
      }
    });

    const siteStatusList = $("siteStatusList");
    if (siteStatusList) {
      siteStatusList.addEventListener("change", e => {
        const siteChk = e.target.closest("[data-toggle-site]");
        if (!siteChk) return;
        const course = siteChk.dataset.toggleSite;
        if (isControlBusy(siteChk) || pendingSiteCourses.has(course)) {
          siteChk.checked = !siteChk.checked;
          return;
        }
        const label = COURSE_SHORT_NAMES.get(course) || course;
        const isOpen = siteChk.checked;
        patchSiteStatus(
          course,
          { isOpen },
          isOpen ? `已开放「${label}」站点` : `已关闭「${label}」站点（维护中）`,
          siteChk
        );
      });
      siteStatusList.addEventListener("click", e => {
        const saveBtn = e.target.closest("[data-site-msg-save]");
        if (!saveBtn) return;
        const course = saveBtn.dataset.siteMsgSave;
        if (isControlBusy(saveBtn) || pendingSiteCourses.has(course)) return;
        const row = saveBtn.closest("[data-site-course]");
        const input = row ? row.querySelector("[data-site-msg-input]") : null;
        const msg = input ? input.value.trim() : "";
        const label = COURSE_SHORT_NAMES.get(course) || course;
        patchSiteStatus(course, { maintenanceMessage: msg }, `已保存「${label}」维护提示语`, saveBtn);
      });
      siteStatusList.addEventListener("keydown", e => {
        if (e.key !== "Enter") return;
        const input = e.target.closest("[data-site-msg-input]");
        if (!input) return;
        e.preventDefault();
        const course = input.dataset.siteMsgInput;
        const row = input.closest("[data-site-course]");
        const saveBtn = row ? row.querySelector("[data-site-msg-save]") : null;
        if (saveBtn) saveBtn.click();
      });
    }

    $("correctionSettings")?.addEventListener("submit", async event => {
      event.preventDefault();
      const button = event.currentTarget.querySelector("button");
      if (isControlBusy(button)) return;
      const threshold = $("correctionThreshold").valueAsNumber;
      if (!confirm(`设为 ${threshold} 票？所有已达标题目将立即在全站标为超纲。`)) return;
      setControlBusy(button, true);
      try {
        await apiFetch("PATCH", "/api/admin", { action: "correction_threshold", threshold });
        showToast("已保存纠错票数");
      } catch (err) {
        showToast(err.message, true);
      } finally {
        setControlBusy(button, false);
      }
    });

    const btnPublishNotice = $("btnPublishNotice");
    if (btnPublishNotice) {
      btnPublishNotice.addEventListener("click", async () => {
        if (isControlBusy(btnPublishNotice)) return;
        const titleEl = $("noticeTitleInput");
        const contentEl = $("noticeContentInput");
        const title = titleEl ? titleEl.value.trim() : "";
        const content = contentEl ? contentEl.value.trim() : "";
        if (!content) {
          showToast("请先输入通知内容", true);
          if (contentEl) contentEl.focus();
          return;
        }
        setControlBusy(btnPublishNotice, true);
        try {
          const res = await apiFetch("POST", "/api/admin", {
            action: "notice_create",
            title,
            content,
            isActive: true,
          });
          if (titleEl) titleEl.value = "";
          if (contentEl) contentEl.value = "";
          if (res && Array.isArray(res.notices)) {
            renderNotices(res.notices);
          } else {
            await loadDashboard({ preserveFocus: false });
          }
          showToast("弹窗通知已发布，有口令成员访问时将收到提示");
        } catch (err) {
          showToast(err.message || "发布通知失败", true);
        } finally {
          setControlBusy(btnPublishNotice, false);
        }
      });
    }

    const noticeList = $("noticeList");
    if (noticeList) {
      noticeList.addEventListener("change", e => {
        const chk = e.target.closest("[data-toggle-notice]");
        if (!chk) return;
        const id = chk.dataset.toggleNotice;
        if (isControlBusy(chk) || pendingNoticeIds.has(String(id))) {
          chk.checked = !chk.checked;
          return;
        }
        patchNotice(id, { isActive: chk.checked }, chk.checked ? "通知已上线展示" : "通知已下线隐藏", chk);
      });
      noticeList.addEventListener("click", e => {
        const delBtn = e.target.closest("[data-delete-notice]");
        if (!delBtn) return;
        const id = delBtn.dataset.deleteNotice;
        if (isControlBusy(delBtn) || pendingNoticeIds.has(String(id))) return;
        const item = latestNotices.find(n => String(n.id) === String(id));
        removeNotice(id, item ? item.title : "", delBtn);
      });
    }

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
        if (isControlBusy(syncChk) || pendingKeyHashes.has(syncChk.dataset.toggleSync)) {
          syncChk.checked = !syncChk.checked;
          return;
        }
        patchAccount(syncChk.dataset.toggleSync, { syncEnabled: syncChk.checked }, syncChk.checked ? "已开启云同步" : "已关闭云同步", syncChk);
        return;
      }
      const aiChk = e.target.closest("[data-toggle-ai]");
      if (aiChk) {
        if (isControlBusy(aiChk) || pendingKeyHashes.has(aiChk.dataset.toggleAi)) {
          aiChk.checked = !aiChk.checked;
          return;
        }
        patchAccount(aiChk.dataset.toggleAi, { aiEnabled: aiChk.checked }, aiChk.checked ? "已授权使用 Gemini AI" : "已关闭 Gemini AI 权限", aiChk);
        return;
      }
      const limInput = e.target.closest("[data-limit-input]");
      if (limInput) {
        if (isControlBusy(limInput) || pendingKeyHashes.has(limInput.dataset.limitInput)) return;
        const val = limInput.value.trim();
        patchAccount(limInput.dataset.limitInput, { aiDailyLimit: val === "" ? null : Number(val) }, val === "" ? "已恢复默认每日上限" : `已设每日上限 ${val} 次`, limInput);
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

    const closeCreatedModal = () => {
      resetCopyButtonState();
      window.FocusManager.closeModalDialog(createdDialog);
    };
    const closeRenameModal = () => {
      if (isRenaming) return;
      window.FocusManager.closeModalDialog(renameDialog);
    };

    createdDialog.addEventListener("close", resetCopyButtonState);
    renameDialog.addEventListener("cancel", e => {
      if (isRenaming) e.preventDefault();
    });
    renameDialog.addEventListener("close", () => {
      renameTarget = null;
      setRenameError("");
    });

    $("btnCloseRenameModal").addEventListener("click", closeRenameModal);
    $("btnCancelRename").addEventListener("click", closeRenameModal);
    $("renameForm").addEventListener("submit", async e => {
      e.preventDefault();
      if (isRenaming || !renameTarget) return;
      const input = $("renameLabelInput");
      const saveBtn = $("btnSaveRename");
      const cancelBtn = $("btnCancelRename");
      const closeBtn = $("btnCloseRenameModal");
      const next = (input.value || "").trim();
      if (!next) {
        setRenameError("备注名不能为空");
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
      setRenameError("");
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
        if (isDashboardVisible()) {
          setRenameError("保存失败，请重试");
          input.focus();
        }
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
