/* Mandatory site-entry passcode gate with seamless returning-user grandfathering.
 * Loaded synchronously in <head> right after theme.js on all content entry pages.
 * - Existing/returning users ("老用户") with any prior localStorage state or saved
 *   passphrase bypass the gate immediately with zero flash and zero extra requests.
 * - New visitors on http(s) without prior state are locked before first paint and
 *   must verify a valid passphrase via GET /api/sync?summary=1 (or apply via
 *   POST /api/passphrase-apply) before question data is loaded or rendered.
 * - Offline file:// usage remains unaffected.
 */
(function () {
  "use strict";

  const ACCESS_GRANTED_KEY = "medical_quiz_access_granted_v1";
  const SHARED_SYNC_KEY = "medical_quiz_shared_sync_key_v1";
  const MIN_PASSPHRASE_LEN = 6;
  const MAX_PASSPHRASE_LEN = 128;
  const VERIFY_ENDPOINT = "/api/sync?summary=1";
  const APPLY_ENDPOINT = "/api/passphrase-apply";
  const GATE_ROOT_ID = "accessGateRoot";

  const COURSE_IDS = ["biochem", "histology", "immunology", "mayuan", "anatomy"];

  const LEGACY_NON_EMPTY_KEYS = [
    "portal_theme",
    "medical_quiz_theme_v1",
    "portal_quiz_prefs_v1",
    "portal_course_view",
    "desktop_toolbar_tier_v1",
    "ai_tutor_model_pref_v1",
    "medical_quiz_dismissed_notices_v1",
    "christmas_skater_v1",
  ];

  const LEGACY_JSON_NON_EMPTY_KEYS = [
    "histology-light-microscope-v1",
    "histology-em-microscope-v1",
    "vocab_fav_v1",
    "vocab_hist_v1",
    "vocab_stats_v1",
    "vocab_records_v1",
    "meddic.fav",
    "meddic.hist",
    "meddic.stats",
  ];

  function safeGetItem(key) {
    try {
      return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
    } catch {
      return null;
    }
  }

  function safeSetItem(key, value) {
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(key, value);
      }
    } catch {}
  }

  function safeParseJson(raw) {
    if (typeof raw !== "string" || !raw.trim()) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  function hasNonEmptyObject(obj) {
    return !!(obj && typeof obj === "object" && !Array.isArray(obj) && Object.keys(obj).length > 0);
  }

  function hasValidPassphraseFormat(raw) {
    if (typeof raw !== "string") return false;
    const trimmed = raw.trim();
    return trimmed.length >= MIN_PASSPHRASE_LEN && trimmed.length <= MAX_PASSPHRASE_LEN;
  }

  function hasMeaningfulCourseMemory(mem) {
    if (!mem || typeof mem !== "object" || Array.isArray(mem)) return false;
    if (hasNonEmptyObject(mem.records)) return true;
    if (Array.isArray(mem.examHistory) && mem.examHistory.length > 0) return true;
    if (hasNonEmptyObject(mem.customTags)) return true;
    if (hasNonEmptyObject(mem.chapterTags)) return true;
    if (hasNonEmptyObject(mem.prefs)) return true;
    if (hasNonEmptyObject(mem.lastSession)) return true;
    if (Number(mem.updatedAt) > 0) return true;
    if (Number(mem.prefsUpdatedAt) > 0) return true;
    if (Number(mem.sessionUpdatedAt) > 0) return true;
    return false;
  }

  function hasMeaningfulJsonState(val) {
    if (Array.isArray(val)) return val.length > 0;
    if (val && typeof val === "object") return Object.keys(val).length > 0;
    return false;
  }

  /**
   * Detects whether the current browser belongs to an existing/returning user ("老用户")
   * or has already unlocked the site with a verified passphrase.
   * Returns a non-empty reason string if returning/unlocked, or "" for a brand-new visitor.
   */
  function detectReturningUser() {
    // 1. Explicitly granted / previously grandfathered
    const granted = safeGetItem(ACCESS_GRANTED_KEY);
    if (typeof granted === "string" && granted.trim().length > 0) {
      return "access_granted";
    }

    // 2. Shared cloud sync passphrase
    const sharedKey = safeGetItem(SHARED_SYNC_KEY);
    if (hasValidPassphraseFormat(sharedKey)) {
      return "shared_sync_key";
    }

    // 3. Per-course sync configs, memories, sessions, and language prefs
    for (let i = 0; i < COURSE_IDS.length; i++) {
      const courseId = COURSE_IDS[i];

      const syncCfg = safeParseJson(safeGetItem(`${courseId}_quiz_sync_cfg_v1`));
      if (syncCfg && typeof syncCfg === "object") {
        if (hasValidPassphraseFormat(syncCfg.key) || Number(syncCfg.lastSyncedAt) > 0) {
          return `course_sync:${courseId}`;
        }
      }

      const mem = safeParseJson(safeGetItem(`${courseId}_quiz_memory_v1`));
      if (hasMeaningfulCourseMemory(mem)) {
        return `course_memory:${courseId}`;
      }

      const sess = safeParseJson(safeGetItem(`${courseId}_quiz_session_v1`));
      if (hasNonEmptyObject(sess)) {
        return `course_session:${courseId}`;
      }

      const lang = safeGetItem(`${courseId}_question_language`);
      if (typeof lang === "string" && lang.trim().length > 0) {
        return `course_language:${courseId}`;
      }
    }

    // 4. Microscopy & vocabulary saved progress
    for (let i = 0; i < LEGACY_JSON_NON_EMPTY_KEYS.length; i++) {
      const key = LEGACY_JSON_NON_EMPTY_KEYS[i];
      const parsed = safeParseJson(safeGetItem(key));
      if (hasMeaningfulJsonState(parsed)) {
        return `legacy_data:${key}`;
      }
    }

    // 5. Explicit user theme / preferences / UI settings
    for (let i = 0; i < LEGACY_NON_EMPTY_KEYS.length; i++) {
      const key = LEGACY_NON_EMPTY_KEYS[i];
      const raw = safeGetItem(key);
      if (typeof raw === "string" && raw.trim().length > 0) {
        return `legacy_pref:${key}`;
      }
    }

    return "";
  }

  function persistAccessGranted(mode) {
    safeSetItem(
      ACCESS_GRANTED_KEY,
      JSON.stringify({ mode: mode || "passphrase", grantedAt: Date.now() })
    );
  }

  function propagatePassphraseToCourseCfgs(key) {
    if (!hasValidPassphraseFormat(key)) return;
    for (let i = 0; i < COURSE_IDS.length; i++) {
      const cfgKey = `${COURSE_IDS[i]}_quiz_sync_cfg_v1`;
      const existing = safeParseJson(safeGetItem(cfgKey)) || {};
      if ((existing.key || "") !== key) {
        safeSetItem(
          cfgKey,
          JSON.stringify({
            key,
            lastSyncedAt: 0,
            replace: false,
            baseRev: 0,
            pending: true,
          })
        );
      }
    }
  }

  function generateReadableKey() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
    const buf = new Uint8Array(12);
    crypto.getRandomValues(buf);
    let out = "";
    for (let i = 0; i < buf.length; i++) out += chars[buf[i] % chars.length];
    return `${out.slice(0, 4)}-${out.slice(4, 8)}-${out.slice(8, 12)}`;
  }

  function formatVerifyError(status, payload) {
    const code = payload && typeof payload.code === "string" ? payload.code : "";
    const serverMsg = payload && typeof payload.error === "string" ? payload.error.trim() : "";

    if (code === "passphrase_pending") {
      return "该口令正在等待管理员审核批准，批准后即可进入使用。";
    }
    if (code === "sync_disabled") {
      return "该口令已被管理员停用，请联系管理员处理。";
    }
    if (code === "registration_paused") {
      return "口令无效或尚未获批，请核对口令，或切换到「申请新口令」提交申请。";
    }
    if (status === 429 || code === "rate_limited") {
      return serverMsg || "校验失败次数过多，请稍后再试。";
    }
    if (status === 400) {
      return serverMsg || `口令长度需在 ${MIN_PASSPHRASE_LEN}～${MAX_PASSPHRASE_LEN} 个字符之间。`;
    }
    if (status === 403) {
      return serverMsg || "口令无效或无访问权限，请核对后重试。";
    }
    if (serverMsg) {
      return serverMsg;
    }
    return `口令校验失败（HTTP ${status}），请稍后重试。`;
  }

  async function verifyPassphrase(rawKey, fetchImpl) {
    const key = typeof rawKey === "string" ? rawKey.trim() : "";
    if (key.length < MIN_PASSPHRASE_LEN || key.length > MAX_PASSPHRASE_LEN) {
      return {
        ok: false,
        code: "invalid_length",
        error: `请输入 ${MIN_PASSPHRASE_LEN}～${MAX_PASSPHRASE_LEN} 位有效口令。`,
      };
    }

    const doFetch = typeof fetchImpl === "function" ? fetchImpl : fetch;
    let res;
    try {
      res = await doFetch(VERIFY_ENDPOINT, {
        method: "GET",
        headers: { "X-Sync-Key": key },
        cache: "no-store",
      });
    } catch {
      return {
        ok: false,
        code: "network_error",
        error: "网络连接失败，请检查网络后重试。",
      };
    }

    let payload = null;
    try {
      payload = await res.json();
    } catch {
      payload = null;
    }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        code: (payload && payload.code) || "verify_failed",
        error: formatVerifyError(res.status, payload),
      };
    }

    return { ok: true, key, payload };
  }

  function isCloudOrigin() {
    if (typeof location === "undefined") return true;
    return location.protocol === "http:" || location.protocol === "https:";
  }

  const returningReason = detectReturningUser();
  const cloudMode = isCloudOrigin();

  let unlocked = !cloudMode || Boolean(returningReason);
  let unlockResolve = null;
  const unlockPromise = unlocked
    ? Promise.resolve({ reason: returningReason || "offline_file" })
    : new Promise((resolve) => {
        unlockResolve = resolve;
      });

  // Grandfather existing users immediately so they stay unlocked even if they later clear one key.
  if (returningReason && returningReason !== "access_granted") {
    persistAccessGranted("legacy");
  }

  if (!unlocked && typeof document !== "undefined" && document.documentElement) {
    document.documentElement.setAttribute("data-access-locked", "true");
  }

  function completeUnlock(detail) {
    if (unlocked) return;
    unlocked = true;
    if (typeof document !== "undefined") {
      if (document.documentElement) {
        document.documentElement.removeAttribute("data-access-locked");
      }
      const existingRoot = document.getElementById(GATE_ROOT_ID);
      if (existingRoot) {
        existingRoot.remove();
      }
    }
    if (typeof unlockResolve === "function") {
      const resolve = unlockResolve;
      unlockResolve = null;
      resolve(detail || { reason: "passphrase_verified" });
    }
    try {
      if (typeof window !== "undefined" && typeof CustomEvent === "function") {
        window.dispatchEvent(new CustomEvent("mq-access-unlocked", { detail: detail || {} }));
      }
    } catch {}
  }

  function createSvgIcon(paths) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.9");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    for (let i = 0; i < paths.length; i++) {
      const def = paths[i];
      const el = document.createElementNS(ns, def.tag);
      const attrs = def.attrs || {};
      const keys = Object.keys(attrs);
      for (let j = 0; j < keys.length; j++) {
        el.setAttribute(keys[j], attrs[keys[j]]);
      }
      svg.appendChild(el);
    }
    return svg;
  }

  function mountGateUi() {
    if (unlocked || typeof document === "undefined" || !document.body) return;
    if (document.getElementById(GATE_ROOT_ID)) return;

    const root = document.createElement("div");
    root.id = GATE_ROOT_ID;
    root.className = "access-gate-backdrop";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-labelledby", "accessGateTitle");
    root.setAttribute("aria-describedby", "accessGateDesc");

    const card = document.createElement("div");
    card.className = "access-gate-card";

    // Header
    const head = document.createElement("div");
    head.className = "access-gate-head";

    const badge = document.createElement("div");
    badge.className = "access-gate-badge";
    badge.appendChild(
      createSvgIcon([
        { tag: "rect", attrs: { x: "3", y: "11", width: "18", height: "11", rx: "2", ry: "2" } },
        { tag: "path", attrs: { d: "M7 11V7a5 5 0 0 1 10 0v4" } },
      ])
    );

    const titleWrap = document.createElement("div");
    titleWrap.className = "access-gate-title-wrap";
    const title = document.createElement("h1");
    title.id = "accessGateTitle";
    title.className = "access-gate-title";
    title.textContent = "医学基础题库 · 口令验证";
    const subtitle = document.createElement("p");
    subtitle.id = "accessGateDesc";
    subtitle.className = "access-gate-desc";
    subtitle.textContent = "本站题库需持有有效口令方可访问。验证通过后将自动开启全科云同步并记住本机状态。";
    titleWrap.appendChild(title);
    titleWrap.appendChild(subtitle);
    head.appendChild(badge);
    head.appendChild(titleWrap);
    card.appendChild(head);

    // Tabs
    const tablist = document.createElement("div");
    tablist.className = "access-gate-tabs";
    tablist.setAttribute("role", "tablist");
    tablist.setAttribute("aria-label", "口令验证方式");

    const tabVerify = document.createElement("button");
    tabVerify.id = "accessGateTabVerify";
    tabVerify.type = "button";
    tabVerify.className = "access-gate-tab";
    tabVerify.setAttribute("role", "tab");
    tabVerify.setAttribute("aria-selected", "true");
    tabVerify.setAttribute("aria-controls", "accessGateVerifyPanel");
    tabVerify.setAttribute("tabindex", "0");
    tabVerify.textContent = "输入口令进入";

    const tabApply = document.createElement("button");
    tabApply.id = "accessGateTabApply";
    tabApply.type = "button";
    tabApply.className = "access-gate-tab";
    tabApply.setAttribute("role", "tab");
    tabApply.setAttribute("aria-selected", "false");
    tabApply.setAttribute("aria-controls", "accessGateApplyPanel");
    tabApply.setAttribute("tabindex", "-1");
    tabApply.textContent = "申请新口令";

    tablist.appendChild(tabVerify);
    tablist.appendChild(tabApply);
    card.appendChild(tablist);

    // Panel 1: Verify Passphrase
    const verifyPanel = document.createElement("form");
    verifyPanel.id = "accessGateVerifyPanel";
    verifyPanel.className = "access-gate-panel";
    verifyPanel.setAttribute("role", "tabpanel");
    verifyPanel.setAttribute("aria-labelledby", "accessGateTabVerify");
    verifyPanel.noValidate = true;

    const verifyField = document.createElement("div");
    verifyField.className = "form-field";
    const verifyLabel = document.createElement("label");
    verifyLabel.className = "form-label";
    verifyLabel.setAttribute("for", "accessGateInput");
    verifyLabel.textContent = "访问口令";
    const inputRow = document.createElement("div");
    inputRow.className = "sync-input-row";

    const keyInput = document.createElement("input");
    keyInput.id = "accessGateInput";
    keyInput.type = "password";
    keyInput.className = "sync-input access-gate-input";
    keyInput.placeholder = "输入 6 位以上有效口令";
    keyInput.autocomplete = "off";
    keyInput.spellcheck = false;
    keyInput.maxLength = MAX_PASSPHRASE_LEN;

    const visBtn = document.createElement("button");
    visBtn.id = "accessGateVisBtn";
    visBtn.type = "button";
    visBtn.className = "icon-btn sync-vis-btn";
    visBtn.setAttribute("aria-pressed", "false");
    visBtn.title = "显示/隐藏口令";
    visBtn.setAttribute("aria-label", "显示/隐藏口令");
    visBtn.appendChild(
      createSvgIcon([
        { tag: "path", attrs: { d: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" } },
        { tag: "circle", attrs: { cx: "12", cy: "12", r: "3" } },
      ])
    );

    inputRow.appendChild(keyInput);
    inputRow.appendChild(visBtn);
    verifyField.appendChild(verifyLabel);
    verifyField.appendChild(inputRow);
    verifyPanel.appendChild(verifyField);

    const submitBtn = document.createElement("button");
    submitBtn.id = "accessGateSubmit";
    submitBtn.type = "submit";
    submitBtn.className = "btn-primary access-gate-submit";
    submitBtn.textContent = "验证并进入";
    verifyPanel.appendChild(submitBtn);

    const verifyStatus = document.createElement("div");
    verifyStatus.id = "accessGateStatus";
    verifyStatus.className = "sync-status-text access-gate-status hidden";
    verifyStatus.setAttribute("role", "alert");
    verifyStatus.setAttribute("aria-live", "polite");
    verifyPanel.appendChild(verifyStatus);

    card.appendChild(verifyPanel);

    // Panel 2: Apply for Passphrase
    const applyPanel = document.createElement("form");
    applyPanel.id = "accessGateApplyPanel";
    applyPanel.className = "access-gate-panel hidden";
    applyPanel.setAttribute("role", "tabpanel");
    applyPanel.setAttribute("aria-labelledby", "accessGateTabApply");
    applyPanel.noValidate = true;

    const applyDesc = document.createElement("p");
    applyDesc.className = "modal-desc access-gate-apply-desc";
    applyDesc.textContent = "还没有口令？填写昵称并设置口令提交申请，管理员批准后即可在「输入口令进入」中验证解锁。";
    applyPanel.appendChild(applyDesc);

    const labelField = document.createElement("div");
    labelField.className = "form-field";
    const labelEl = document.createElement("label");
    labelEl.className = "form-label";
    labelEl.setAttribute("for", "accessGateApplyLabel");
    labelEl.textContent = "昵称或备注";
    const applyLabelInput = document.createElement("input");
    applyLabelInput.id = "accessGateApplyLabel";
    applyLabelInput.type = "text";
    applyLabelInput.maxLength = 30;
    applyLabelInput.className = "sync-input access-gate-input";
    applyLabelInput.placeholder = "你的昵称或备注（如：张三）";
    applyLabelInput.autocomplete = "off";
    labelField.appendChild(labelEl);
    labelField.appendChild(applyLabelInput);
    applyPanel.appendChild(labelField);

    const applyKeyField = document.createElement("div");
    applyKeyField.className = "form-field";
    const applyKeyLabel = document.createElement("label");
    applyKeyLabel.className = "form-label";
    applyKeyLabel.setAttribute("for", "accessGateApplyKey");
    applyKeyLabel.textContent = "申请口令";
    const applyKeyRow = document.createElement("div");
    applyKeyRow.className = "sync-input-row";
    const applyKeyInput = document.createElement("input");
    applyKeyInput.id = "accessGateApplyKey";
    applyKeyInput.type = "text";
    applyKeyInput.maxLength = MAX_PASSPHRASE_LEN;
    applyKeyInput.className = "sync-input access-gate-input";
    applyKeyInput.placeholder = "自定义 6 位以上口令或点随机生成";
    applyKeyInput.autocomplete = "off";
    applyKeyInput.spellcheck = false;

    const genBtn = document.createElement("button");
    genBtn.id = "accessGateApplyGen";
    genBtn.type = "button";
    genBtn.className = "btn-secondary btn-sm-rect";
    genBtn.textContent = "随机生成";

    applyKeyRow.appendChild(applyKeyInput);
    applyKeyRow.appendChild(genBtn);
    applyKeyField.appendChild(applyKeyLabel);
    applyKeyField.appendChild(applyKeyRow);
    applyPanel.appendChild(applyKeyField);

    const applySubmitBtn = document.createElement("button");
    applySubmitBtn.id = "accessGateApplySubmit";
    applySubmitBtn.type = "submit";
    applySubmitBtn.className = "btn-primary access-gate-submit";
    applySubmitBtn.textContent = "提交口令申请";
    applyPanel.appendChild(applySubmitBtn);

    const applyStatus = document.createElement("div");
    applyStatus.id = "accessGateApplyStatus";
    applyStatus.className = "sync-status-text access-gate-status hidden";
    applyStatus.setAttribute("role", "status");
    applyStatus.setAttribute("aria-live", "polite");
    applyPanel.appendChild(applyStatus);

    card.appendChild(applyPanel);

    const footerNote = document.createElement("p");
    footerNote.className = "access-gate-foot";
    footerNote.textContent = "口令仅以 SHA-256 摘要校验，不会在服务端保存明文。";
    card.appendChild(footerNote);

    root.appendChild(card);
    document.body.appendChild(root);

    function setVerifyStatus(msg, tone) {
      verifyStatus.textContent = msg || "";
      verifyStatus.className = "sync-status-text access-gate-status" + (tone ? " " + tone : "");
      verifyStatus.classList.toggle("hidden", !msg);
    }

    function setApplyStatus(msg, tone) {
      applyStatus.textContent = msg || "";
      applyStatus.className = "sync-status-text access-gate-status" + (tone ? " " + tone : "");
      applyStatus.classList.toggle("hidden", !msg);
    }

    function switchTab(mode, focusInput) {
      const isApply = mode === "apply";
      tabVerify.setAttribute("aria-selected", String(!isApply));
      tabApply.setAttribute("aria-selected", String(isApply));
      tabVerify.setAttribute("tabindex", isApply ? "-1" : "0");
      tabApply.setAttribute("tabindex", isApply ? "0" : "-1");
      verifyPanel.classList.toggle("hidden", isApply);
      applyPanel.classList.toggle("hidden", !isApply);
      if (focusInput) {
        (isApply ? applyLabelInput : keyInput).focus();
      }
    }

    tabVerify.addEventListener("click", () => switchTab("verify", true));
    tabApply.addEventListener("click", () => switchTab("apply", true));
    tablist.addEventListener("keydown", (ev) => {
      if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") {
        ev.preventDefault();
        const nextIsApply = tabVerify.getAttribute("aria-selected") === "true";
        switchTab(nextIsApply ? "apply" : "verify", false);
        (nextIsApply ? tabApply : tabVerify).focus();
      }
    });

    visBtn.addEventListener("click", () => {
      const show = keyInput.type === "password";
      keyInput.type = show ? "text" : "password";
      visBtn.setAttribute("aria-pressed", show ? "true" : "false");
    });

    genBtn.addEventListener("click", () => {
      applyKeyInput.value = generateReadableKey();
      applyKeyInput.focus();
      applyKeyInput.select();
    });

    let verifying = false;
    verifyPanel.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      if (verifying) return;
      const rawKey = keyInput.value || "";
      const trimmed = rawKey.trim();
      if (trimmed.length < MIN_PASSPHRASE_LEN || trimmed.length > MAX_PASSPHRASE_LEN) {
        setVerifyStatus(`请输入 ${MIN_PASSPHRASE_LEN}～${MAX_PASSPHRASE_LEN} 位有效口令。`, "bad");
        keyInput.focus();
        return;
      }

      verifying = true;
      submitBtn.disabled = true;
      submitBtn.textContent = "正在验证…";
      setVerifyStatus("正在向服务端校验口令…", "mid");

      try {
        const result = await verifyPassphrase(trimmed);
        if (!result.ok) {
          setVerifyStatus(result.error, "bad");
          keyInput.focus();
          return;
        }
        safeSetItem(SHARED_SYNC_KEY, result.key);
        propagatePassphraseToCourseCfgs(result.key);
        persistAccessGranted("passphrase");
        setVerifyStatus("口令验证通过，正在进入…", "good");
        completeUnlock({ reason: "passphrase_verified", key: result.key });
      } finally {
        verifying = false;
        if (!unlocked) {
          submitBtn.disabled = false;
          submitBtn.textContent = "验证并进入";
        }
      }
    });

    let applying = false;
    applyPanel.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      if (applying) return;
      const label = (applyLabelInput.value || "").trim();
      const passphrase = (applyKeyInput.value || "").trim();
      if (!label) {
        setApplyStatus("请填写你的昵称或备注。", "bad");
        applyLabelInput.focus();
        return;
      }
      if (passphrase.length < MIN_PASSPHRASE_LEN || passphrase.length > MAX_PASSPHRASE_LEN) {
        setApplyStatus(`口令长度需在 ${MIN_PASSPHRASE_LEN}～${MAX_PASSPHRASE_LEN} 个字符之间。`, "bad");
        applyKeyInput.focus();
        return;
      }

      applying = true;
      applySubmitBtn.disabled = true;
      setApplyStatus("正在提交申请…", "mid");
      try {
        const res = await fetch(APPLY_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ label, passphrase }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setApplyStatus(data.error || `申请失败（HTTP ${res.status}）`, "bad");
          return;
        }
        setApplyStatus(
          (data.message || "申请已提交") + "（请牢记你填写的口令，管理员批准后即可在「输入口令进入」中验证解锁）",
          "good"
        );
      } catch {
        setApplyStatus("网络异常，请稍后重试。", "bad");
      } finally {
        applying = false;
        applySubmitBtn.disabled = false;
      }
    });

    try {
      keyInput.focus({ preventScroll: true });
    } catch {}
  }

  if (!unlocked && typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", mountGateUi, { once: true });
    } else {
      mountGateUi();
    }
  }

  if (!unlocked && typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("storage", (ev) => {
      if (unlocked || !ev) return;
      if (ev.key === ACCESS_GRANTED_KEY && typeof ev.newValue === "string" && ev.newValue.trim()) {
        completeUnlock({ reason: "storage_sync" });
        return;
      }
      if (ev.key === SHARED_SYNC_KEY && hasValidPassphraseFormat(ev.newValue)) {
        persistAccessGranted("passphrase");
        completeUnlock({ reason: "storage_sync" });
      }
    });
  }

  const api = {
    isUnlocked() {
      return unlocked;
    },
    whenUnlocked() {
      return unlockPromise;
    },
    getReturningReason() {
      return returningReason;
    },
    verifyPassphrase,
    _internals: {
      ACCESS_GRANTED_KEY,
      SHARED_SYNC_KEY,
      COURSE_IDS,
      LEGACY_NON_EMPTY_KEYS,
      LEGACY_JSON_NON_EMPTY_KEYS,
      detectReturningUser,
      hasMeaningfulCourseMemory,
      hasValidPassphraseFormat,
      formatVerifyError,
      propagatePassphraseToCourseCfgs,
      mountGateUi,
      completeUnlock,
    },
  };

  if (typeof window !== "undefined") {
    window.QuizAccessGate = api;
  }
})();
