(function () {
  "use strict";

  const SHARED_SYNC_KEY = "medical_quiz_shared_sync_key_v1";
  const THEME_KEY = "portal_theme";
  let adminKey = "";
  let latestAccounts = [];
  let latestErrata = [];
  let toastTimer = null;
  let copyResetTimer = null;
  let isLoggingIn = false;
  let isRenaming = false;
  let renameTarget = null;
  const pendingKeyHashes = new Set();

  const ERRATA_COURSE_LABELS = {
    biochem: "生化",
    histology: "组胚",
    immunology: "免疫",
    mayuan: "马原",
    anatomy: "解剖",
    microscopy: "标本识图",
  };
  const ERRATA_CATEGORY_LABELS = {
    wrong_answer: "答案有误",
    typo: "题干/选项错别字",
    translation: "双语翻译问题",
    broken_image: "配图缺失/模糊",
    other: "其他问题",
  };
  const ERRATA_STATUS_META = {
    open: { text: "待处理", cls: "warn" },
    resolved: { text: "已修复", cls: "good" },
    dismissed: { text: "已忽略", cls: "" },
  };

  const $ = id => document.getElementById(id);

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
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2600);
  }

  function applyTheme(theme) {
    if (window.QuizTheme && typeof window.QuizTheme.setTheme === "function") {
      window.QuizTheme.setTheme(theme);
      return;
    }
    const t = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", t);
    try { localStorage.setItem(THEME_KEY, t); } catch {}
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
    const errEl = $("adminAuthError");
    if (errMsg) {
      errEl.textContent = errMsg;
      errEl.classList.remove("hidden");
    } else {
      errEl.textContent = "";
      errEl.classList.add("hidden");
    }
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

  function setControlBusy(control, busy) {
    if (!control) return;
    control.disabled = !!busy;
    if (busy) {
      control.setAttribute("aria-busy", "true");
    } else {
      control.removeAttribute("aria-busy");
    }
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
    renameTarget = { keyHash, currentLabel: acct ? acct.label : "" };
    const input = $("renameLabelInput");
    const errEl = $("renameError");
    input.value = renameTarget.currentLabel;
    errEl.textContent = "";
    errEl.classList.add("hidden");
    window.FocusManager.openModalDialog($("renameModal"), trigger, input);
    input.select();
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
    list.innerHTML = pending.map(a => `
      <div class="admin-pending-item" data-key-hash="${escapeHtml(a.keyHash)}">
        <div class="admin-pending-info">
          <strong>${escapeHtml(a.label)}</strong>
          <span class="admin-muted">掩码 ${escapeHtml(a.keyHint)} · 申请于 ${escapeHtml(formatExactTime(a.createdAt))}</span>
        </div>
        <div class="admin-pending-actions">
          <button type="button" class="sync-pill-btn" data-approve-sync="${escapeHtml(a.keyHash)}">批准（仅同步）</button>
          <button type="button" class="sync-pill-btn admin-action-btn" data-approve-all="${escapeHtml(a.keyHash)}">批准 + 开 Gemini</button>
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
        : `<div class="admin-row-ops">
             <button type="button" class="admin-mini-btn" data-toggle-status="${escapeHtml(a.keyHash)}" data-next-status="${a.status === "active" ? "disabled" : "active"}">${a.status === "active" ? "停用" : "启用"}</button>
             <button type="button" class="admin-mini-btn danger" data-delete="${escapeHtml(a.keyHash)}">删除</button>
           </div>`;

      const ventDown = Number(a.ventThumbsDown || 0);
      const ventPoop = Number(a.ventPoop || 0);
      const ventTotal = ventDown + ventPoop;
      const ventCourseLabels = { biochem: "生化", histology: "组胚", immunology: "免疫", mayuan: "马原", anatomy: "解剖" };
      const ventBreakdown = Object.entries(a.ventByCourse || {})
        .filter(([, c]) => (Number(c?.thumbsDown) || 0) + (Number(c?.poop) || 0) > 0)
        .map(([id, c]) => `${ventCourseLabels[id] || id} 👎${Number(c.thumbsDown) || 0} 💩${Number(c.poop) || 0}`)
        .join(" · ");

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
              <span>生化 <b>${a.biochemDone}</b></span>
              <span class="admin-sep">·</span>
              <span>组胚 <b>${a.histologyDone}</b></span>
              <span class="admin-sep">·</span>
              <span>免疫 <b>${a.immunologyDone || 0}</b></span>
              <span class="admin-sep">·</span>
              <span>马原 <b>${a.mayuanDone || 0}</b></span>
              <span class="admin-sep">·</span>
              <span>解剖 <b>${a.anatomyDone || 0}</b></span>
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
      const courseName = act.course === "histology" ? "组胚" : (act.course === "immunology" ? "免疫" : (act.course === "mayuan" ? "马原" : (act.course === "anatomy" ? "解剖" : (act.course === "biochem" ? "生化" : ""))));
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

  function renderErrata(items, openCount) {
    latestErrata = Array.isArray(items) ? items : [];
    const badge = $("errataOpenBadge");
    if (badge) {
      const n = Number(openCount || 0);
      badge.textContent = `${n} 待处理`;
      badge.className = "admin-badge " + (n > 0 ? "warn" : "good");
    }
    const list = $("errataList");
    if (!list) return;
    if (!latestErrata.length) {
      list.innerHTML = `<div class="admin-empty">暂无符合筛选条件的题目勘误记录。</div>`;
      return;
    }
    list.innerHTML = latestErrata.map(item => {
      const st = ERRATA_STATUS_META[item.status] || { text: item.status, cls: "" };
      const courseLabel = ERRATA_COURSE_LABELS[item.course] || item.course;
      const catLabel = ERRATA_CATEGORY_LABELS[item.category] || item.category;
      const locParts = [courseLabel];
      if (item.chapter) locParts.push(item.chapter);
      if (item.questionNum) locParts.push(`第 ${item.questionNum} 题`);
      const locText = locParts.join(" · ");

      const statusBtns = [];
      if (item.status !== "resolved") {
        statusBtns.push(`<button type="button" class="admin-mini-btn good" data-errata-status="resolved" data-errata-id="${item.id}">标为已修复</button>`);
      }
      if (item.status !== "dismissed") {
        statusBtns.push(`<button type="button" class="admin-mini-btn" data-errata-status="dismissed" data-errata-id="${item.id}">忽略</button>`);
      }
      if (item.status !== "open") {
        statusBtns.push(`<button type="button" class="admin-mini-btn" data-errata-status="open" data-errata-id="${item.id}">重新打开</button>`);
      }
      statusBtns.push(`<button type="button" class="admin-mini-btn danger" data-errata-delete="${item.id}">删除</button>`);

      return `
        <div class="admin-errata-item" data-errata-row="${item.id}">
          <div class="admin-errata-head">
            <div class="admin-errata-tags">
              <span class="admin-badge ${st.cls}">${escapeHtml(st.text)}</span>
              <span class="admin-badge accent">${escapeHtml(catLabel)}</span>
              <strong class="admin-errata-loc">${escapeHtml(locText)}</strong>
              <code class="admin-code">${escapeHtml(item.questionId)}</code>
            </div>
            <div class="admin-errata-meta">
              <span>${escapeHtml(item.reporterLabel || "匿名访客")}</span>
              <span>·</span>
              <span title="${escapeHtml(formatExactTime(item.createdAt))}">${escapeHtml(formatRelTime(item.createdAt))}</span>
            </div>
          </div>
          ${item.stemExcerpt ? `<div class="admin-errata-excerpt">${escapeHtml(item.stemExcerpt)}</div>` : ""}
          ${item.note ? `<div class="admin-errata-note">反馈说明：${escapeHtml(item.note)}</div>` : `<div class="admin-errata-note is-empty">未填写补充说明</div>`}
          <div class="admin-errata-footer">
            <input type="text" maxlength="500" class="admin-errata-res-input" data-errata-note-input="${item.id}" value="${escapeHtml(item.resolutionNote || "")}" placeholder="处理备注（选填，点击右侧按钮保存）" aria-label="第 ${item.id} 条勘误处理备注" />
            <div class="admin-row-ops">${statusBtns.join("")}</div>
          </div>
        </div>
      `;
    }).join("");
  }

  async function loadErrata() {
    if (!adminKey) return;
    const qs = new URLSearchParams({ resource: "errata" });
    const fc = $("filterErrataCourse")?.value || "";
    const fs = $("filterErrataStatus")?.value || "";
    const fcat = $("filterErrataCategory")?.value || "";
    if (fc) qs.set("course", fc);
    if (fs) qs.set("status", fs);
    if (fcat) qs.set("category", fcat);
    try {
      const data = await apiFetch("GET", `/api/admin?${qs.toString()}`);
      renderErrata(data.errata || [], data.openCount ?? 0);
    } catch (err) {
      if (err.status !== 401 && err.status !== 403) {
        showToast(err.message || "加载勘误队列失败", true);
      }
    }
  }

  async function updateErrata(id, status) {
    const input = document.querySelector(`[data-errata-note-input="${id}"]`);
    const resolutionNote = input ? input.value.trim() : "";
    try {
      await apiFetch("PATCH", "/api/admin", {
        resource: "errata",
        errataId: Number(id),
        status,
        resolutionNote,
      });
      const label = status === "resolved" ? "已标为已修复" : (status === "dismissed" ? "已忽略该勘误" : "已重新打开该勘误");
      showToast(label);
      await loadErrata();
    } catch (err) {
      showToast(err.message || "更新勘误状态失败", true);
    }
  }

  async function deleteErrata(id) {
    if (!window.confirm("确定删除这条勘误记录吗？此操作不可撤销。")) return;
    try {
      await apiFetch("DELETE", "/api/admin", { resource: "errata", errataId: Number(id) });
      showToast("已删除该勘误记录");
      await loadErrata();
    } catch (err) {
      showToast(err.message || "删除勘误记录失败", true);
    }
  }

  function exportErrataJson() {
    if (!latestErrata.length) {
      showToast("当前筛选结果为空，暂无可导出的勘误", true);
      return;
    }
    const blob = new Blob([JSON.stringify(latestErrata, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    a.href = url;
    a.download = `question-errata-${today}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`已导出 ${latestErrata.length} 条勘误（JSON）`);
  }

  async function exportErrataMarkdown() {
    if (!latestErrata.length) {
      showToast("当前筛选结果为空，暂无可复制的勘误", true);
      return;
    }
    const lines = [
      `# 题目勘误清单（共 ${latestErrata.length} 条）`,
      "",
      ...latestErrata.map(item => {
        const check = item.status === "resolved" ? "x" : " ";
        const courseLabel = ERRATA_COURSE_LABELS[item.course] || item.course;
        const catLabel = ERRATA_CATEGORY_LABELS[item.category] || item.category;
        const loc = [courseLabel, item.chapter, item.questionNum ? `第 ${item.questionNum} 题` : ""].filter(Boolean).join(" · ");
        const notePart = item.note ? ` — ${item.note}` : "";
        const resPart = item.resolutionNote ? `（处理：${item.resolutionNote}）` : "";
        return `- [${check}] **${loc}** \`${item.questionId}\` [${catLabel}]${notePart}${resPart}`;
      }),
    ];
    const md = lines.join("\n");
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(md);
        showToast(`已复制 ${latestErrata.length} 条勘误（Markdown）`);
        return;
      } catch {}
    }
    showToast("复制失败，请使用导出 JSON", true);
  }

  let refreshResetTimer = null;

  async function loadDashboard() {
    if (!adminKey) {
      showAuthGate("");
      return false;
    }
    const alreadyVisible = isDashboardVisible();
    if (!alreadyVisible) {
      showLoadingState();
    }
    const qs = new URLSearchParams();
    const mk = $("filterMemberSelect").value;
    const ma = $("filterActionSelect").value;
    if (mk) qs.set("keyHash", mk);
    if (ma) qs.set("action", ma);
    try {
      const data = await apiFetch("GET", `/api/admin${qs.toString() ? "?" + qs.toString() : ""}`);
      showDashboard();

      const s = data.summary || {};
      $("admQuota").textContent = `${s.memberCount || 0} / ${s.memberLimit || 10}`;
      $("admPending").textContent = String(s.pendingCount || 0);
      $("admAiEnabled").textContent = String(s.aiEnabledCount || 0);
      $("admAiUsage").textContent = String(s.totalAiRequests || 0);
      $("admAiTokens").textContent = `累计 AI 调用 · ${formatTokens(s.totalAiTokens || 0)} tokens`;
      $("remainingSlotsText").textContent = `当前剩余 ${s.remainingSlots ?? 0} 个名额`;
      const batchInput = $("batchCountInput");
      if (s.remainingSlots > 0 && Number(batchInput.value) > s.remainingSlots) {
        batchInput.value = String(s.remainingSlots);
      }

      renderPending(data.accounts || []);
      renderAccounts(data.accounts || []);
      renderActivities(data.activities || []);
      await loadErrata();
      return true;
    } catch (err) {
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

  async function patchAccount(keyHash, patch, successMsg, control) {
    if (!keyHash || pendingKeyHashes.has(keyHash)) return false;
    pendingKeyHashes.add(keyHash);
    setControlBusy(control, true);
    try {
      await apiFetch("PATCH", "/api/admin", { keyHash, ...patch });
      if (successMsg) showToast(successMsg);
      return true;
    } catch (err) {
      showToast(err.message || "更新失败", true);
      return false;
    } finally {
      try {
        await loadDashboard();
      } finally {
        pendingKeyHashes.delete(keyHash);
        setControlBusy(control, false);
      }
    }
  }

  async function deleteAccount(keyHash, label, control) {
    if (!keyHash || pendingKeyHashes.has(keyHash)) return false;
    if (!window.confirm(`确定删除成员「${label}」的口令吗？删除后将同时清除该成员在各科的云端同步进度，对方将立即无法同步、提交发泄计数或使用 Gemini（名额会立即释放）。`)) return false;
    pendingKeyHashes.add(keyHash);
    setControlBusy(control, true);
    try {
      await apiFetch("DELETE", "/api/admin", { keyHash });
      showToast("已删除口令、清除云端进度并释放名额");
      await loadDashboard();
      return true;
    } catch (err) {
      showToast(err.message || "删除失败", true);
      return false;
    } finally {
      pendingKeyHashes.delete(keyHash);
      setControlBusy(control, false);
    }
  }

  function bindEvents() {
    $("btnPortalTheme").addEventListener("click", () => {
      if (window.QuizTheme && typeof window.QuizTheme.toggleTheme === "function") {
        window.QuizTheme.toggleTheme();
        return;
      }
      applyTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark");
    });

    $("btnAdminRefresh").addEventListener("click", async () => {
      const btn = $("btnAdminRefresh");
      const labelEl = btn.querySelector("span");
      if (btn.disabled) return;
      clearTimeout(refreshResetTimer);
      btn.disabled = true;
      btn.classList.remove("is-refreshed");
      btn.classList.add("is-loading");
      if (labelEl) labelEl.textContent = "刷新中…";
      const minDelay = new Promise(r => setTimeout(r, 380));
      let ok = false;
      try {
        const [result] = await Promise.all([loadDashboard(), minDelay]);
        ok = !!result;
      } finally {
        btn.disabled = false;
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
      if (btn.disabled) return;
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
      if (btn.disabled) return;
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
      if (btn.disabled) return;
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

    $("pendingList").addEventListener("click", e => {
      const approveSync = e.target.closest("[data-approve-sync]");
      if (approveSync) {
        patchAccount(approveSync.dataset.approveSync, { status: "active", syncEnabled: true, aiEnabled: false }, "已批准（仅开启云同步）", approveSync);
        return;
      }
      const approveAll = e.target.closest("[data-approve-all]");
      if (approveAll) {
        patchAccount(approveAll.dataset.approveAll, { status: "active", syncEnabled: true, aiEnabled: true }, "已批准并开启 Gemini 权限", approveAll);
        return;
      }
      const rejectBtn = e.target.closest("[data-reject]");
      if (rejectBtn) {
        const kh = rejectBtn.dataset.reject;
        const acct = latestAccounts.find(a => a.keyHash === kh);
        deleteAccount(kh, acct ? acct.label : "该申请", rejectBtn);
      }
    });

    $("accountsTbody").addEventListener("change", e => {
      const syncChk = e.target.closest("[data-toggle-sync]");
      if (syncChk) {
        patchAccount(syncChk.dataset.toggleSync, { syncEnabled: syncChk.checked }, syncChk.checked ? "已开启云同步" : "已关闭云同步", syncChk);
        return;
      }
      const aiChk = e.target.closest("[data-toggle-ai]");
      if (aiChk) {
        patchAccount(aiChk.dataset.toggleAi, { aiEnabled: aiChk.checked }, aiChk.checked ? "已授权使用 Gemini AI" : "已关闭 Gemini AI 权限", aiChk);
        return;
      }
      const limInput = e.target.closest("[data-limit-input]");
      if (limInput) {
        const val = limInput.value.trim();
        patchAccount(limInput.dataset.limitInput, { aiDailyLimit: val === "" ? null : Number(val) }, val === "" ? "已恢复默认每日上限" : `已设每日上限 ${val} 次`, limInput);
      }
    });

    $("accountsTbody").addEventListener("click", e => {
      const renameBtn = e.target.closest("[data-rename]");
      if (renameBtn) {
        const kh = renameBtn.dataset.rename;
        const acct = latestAccounts.find(a => a.keyHash === kh);
        openRenameModal(kh, acct, renameBtn);
        return;
      }
      const statusBtn = e.target.closest("[data-toggle-status]");
      if (statusBtn) {
        const nextStatus = statusBtn.dataset.nextStatus;
        patchAccount(statusBtn.dataset.toggleStatus, { status: nextStatus }, nextStatus === "active" ? "已重新启用口令" : "已停用该口令", statusBtn);
        return;
      }
      const delBtn = e.target.closest("[data-delete]");
      if (delBtn) {
        const kh = delBtn.dataset.delete;
        const acct = latestAccounts.find(a => a.keyHash === kh);
        deleteAccount(kh, acct ? acct.label : "该成员", delBtn);
      }
    });

    $("filterMemberSelect").addEventListener("change", loadDashboard);
    $("filterActionSelect").addEventListener("change", loadDashboard);

    $("filterErrataCourse")?.addEventListener("change", loadErrata);
    $("filterErrataStatus")?.addEventListener("change", loadErrata);
    $("filterErrataCategory")?.addEventListener("change", loadErrata);
    $("btnExportErrataJson")?.addEventListener("click", exportErrataJson);
    $("btnExportErrataMd")?.addEventListener("click", exportErrataMarkdown);
    $("errataList")?.addEventListener("click", e => {
      const statusBtn = e.target.closest("[data-errata-status]");
      if (statusBtn) {
        updateErrata(statusBtn.dataset.errataId, statusBtn.dataset.errataStatus);
        return;
      }
      const delBtn = e.target.closest("[data-errata-delete]");
      if (delBtn) {
        deleteErrata(delBtn.dataset.errataDelete);
      }
    });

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
      const errEl = $("renameError");
      if (errEl) {
        errEl.textContent = "";
        errEl.classList.add("hidden");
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
        const updatedBtn = Array.from(document.querySelectorAll("[data-rename]")).find(el => el.dataset.rename === savedKeyHash);
        if (updatedBtn) updatedBtn.focus();
      } else {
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
  if (window.QuizTheme && typeof window.QuizTheme.applyTheme === "function") {
    window.QuizTheme.applyTheme(window.QuizTheme.getTheme());
  } else {
    const savedTheme = (() => { try { return localStorage.getItem(THEME_KEY); } catch { return null; } })();
    applyTheme(savedTheme || "light");
  }
  adminKey = (() => { try { return (localStorage.getItem(SHARED_SYNC_KEY) || "").trim(); } catch { return ""; } })();
  bindEvents();
  loadDashboard();
})();
