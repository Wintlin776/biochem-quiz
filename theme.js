/* Shared appearance theme runtime & accessible theme picker.
 * Loaded synchronously in <head> across all pages to apply the saved theme before first paint.
 * Zero build step, zero external dependencies, full file:// compatibility.
 */
(function () {
  "use strict";

  const STORAGE_KEY = "portal_theme";
  const PREFS_STORAGE_KEY = "portal_quiz_prefs_v1";
  const SHARED_SYNC_KEY = "medical_quiz_shared_sync_key_v1";
  const SYSTEM_THEME_ID = "system";
  const AUTO_NEXT_DELAY_MIN_MS = 200;
  const AUTO_NEXT_DELAY_MAX_MS = 3000;
  const AUTO_NEXT_DELAY_STEP_MS = 100;
  const AUTO_NEXT_DELAY_DEFAULT_MS = 1000;
  const VALID_FONT_SIZES = { md: true, lg: true, xl: true };
  const SHARED_PREF_KEYS = [
    "autoNext",
    "autoNextDelayMs",
    "shuffleQuestions",
    "shuffleOptions",
    "examAnswerMode",
    "examAutoNextOnCorrect",
    "keyboardShortcuts",
    "fontSize",
  ];
  const COURSE_IDS = [
    "biochem",
    "histology",
    "immunology",
    "mayuan",
    "anatomy",
  ];
  const COURSE_MEM_KEYS = COURSE_IDS.map(id => `${id}_quiz_memory_v1`);

  const THEMES = [
    {
      id: "light",
      name: "默认浅色",
      desc: "经典素净 · 标准界面",
      scheme: "light",
      swatchBg: "#F4F5F8",
      swatchSurface: "#FFFFFF",
      swatchInk: "#111827",
      swatchBorder: "#C6CCD8",
      swatchAccent: "#1E3A8A",
      previewRadius: "10px",
      previewFont: '"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", -apple-system, BlinkMacSystemFont, sans-serif',
      previewSample: "文A",
      typography: "classic-sans",
      surface: "workbook",
      density: "balanced",
    },
    {
      id: "paper",
      name: "护眼暖纸",
      desc: "暖调纸感 · 衬线阅读",
      scheme: "light",
      swatchBg: "#F3EDE2",
      swatchSurface: "#FAF6EE",
      swatchInk: "#262019",
      swatchBorder: "#B9A88E",
      swatchAccent: "#284B7A",
      previewRadius: "4px",
      previewFont: '"Songti SC", "STSong", "Noto Serif CJK SC", "Source Han Serif SC", Georgia, serif',
      previewSample: "文A",
      typography: "editorial-serif",
      surface: "ruled-flat",
      density: "relaxed",
    },
    {
      id: "mint",
      name: "清新薄荷",
      desc: "柔和护眼 · 圆润无衬线",
      scheme: "light",
      swatchBg: "#ECF4F0",
      swatchSurface: "#F8FCFA",
      swatchInk: "#122620",
      swatchBorder: "#A8C7B9",
      swatchAccent: "#0E6254",
      previewRadius: "14px",
      previewFont: '"Hiragino Maru Gothic ProN", "PingFang SC", "Noto Sans SC", "Trebuchet MS", ui-rounded, sans-serif',
      previewSample: "文A",
      typography: "humanist-sans",
      surface: "bento-soft",
      density: "airy",
    },
    {
      id: "dark",
      name: "深邃暗黑",
      desc: "低光环境 · 舒适暗调",
      scheme: "dark",
      swatchBg: "#0C1018",
      swatchSurface: "#141A26",
      swatchInk: "#F3F4F6",
      swatchBorder: "#37455E",
      swatchAccent: "#93B4F8",
      previewRadius: "12px",
      previewFont: '"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", -apple-system, BlinkMacSystemFont, sans-serif',
      previewSample: "文A",
      typography: "system-sans",
      surface: "night-slate",
      density: "comfortable",
    },
    {
      id: "midnight",
      name: "静谧深蓝",
      desc: "专注夜间 · 等宽精密",
      scheme: "dark",
      swatchBg: "#0A1422",
      swatchSurface: "#111F33",
      swatchInk: "#EBF2FA",
      swatchBorder: "#559FD9",
      swatchAccent: "#7CC4FA",
      previewRadius: "4px",
      previewFont: 'ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace',
      previewSample: "文A",
      typography: "console-mono",
      surface: "hairline-oled",
      density: "compact",
    },
    {
      id: "cyberpunk",
      name: "赛博霓虹",
      desc: "霓虹网格 · 赛博机能",
      scheme: "dark",
      swatchBg: "#07060F",
      swatchSurface: "#0F0D1F",
      swatchInk: "#00F0FF",
      swatchBorder: "#00F0FF",
      swatchBorderWidth: "1.5px",
      swatchShadow: "0 0 8px rgba(0, 240, 255, 0.55)",
      swatchAccent: "linear-gradient(90deg, #00F0FF 0%, #FF2A85 100%)",
      swatchDotAccent: "#00F0FF",
      previewRadius: "2px",
      previewFont: 'ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace',
      previewSample: "C//",
      typography: "cyber-hud",
      surface: "neon-grid",
      density: "compact",
    },
    {
      id: "brutalist",
      name: "波普野兽",
      desc: "撞色硬框 · 偏移硬影",
      scheme: "light",
      swatchBg: "#FFFDF5",
      swatchSurface: "#FFE600",
      swatchInk: "#09090B",
      swatchBorder: "#09090B",
      swatchBorderWidth: "2px",
      swatchShadow: "2px 2px 0 #09090B",
      swatchAccent: "#1D39F6",
      previewRadius: "0px",
      previewFont: '"Arial Black", "PingFang SC", "Noto Sans SC", sans-serif',
      previewSample: "POP",
      typography: "brutalist-heavy",
      surface: "hard-offset",
      density: "punchy",
    },
    {
      id: "terminal",
      name: "复古终端",
      desc: "CRT 绿磷光 · 命令行",
      scheme: "dark",
      swatchBg: "#050A06",
      swatchSurface: "#09140B",
      swatchInk: "#39FF6E",
      swatchBorder: "#2E8544",
      swatchBorderWidth: "1px",
      swatchShadow: "0 0 7px rgba(57, 255, 110, 0.35)",
      swatchAccent: "#39FF6E",
      previewRadius: "0px",
      previewFont: 'ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace',
      previewSample: ">_",
      typography: "crt-mono",
      surface: "scanline-phosphor",
      density: "compact",
    },
    {
      id: "editorial",
      name: "杂志期刊",
      desc: "报刊衬线 · 朱红留白",
      scheme: "light",
      swatchBg: "#F7F3EB",
      swatchSurface: "#FFFDF8",
      swatchInk: "#171412",
      swatchBorder: "#B91C2C",
      swatchBorderWidth: "1.5px",
      swatchAccent: "#B91C2C",
      previewRadius: "1px",
      previewFont: '"Songti SC", "STSong", "Noto Serif CJK SC", Georgia, serif',
      previewSample: "刊A",
      typography: "magazine-serif",
      surface: "print-ruled",
      density: "relaxed",
    },
    {
      id: "synthwave",
      name: "蒸汽落日",
      desc: "暮紫霞光 · 霓虹玻璃",
      scheme: "dark",
      swatchBg: "#120924",
      swatchSurface: "linear-gradient(145deg, #21103F 0%, #31144D 100%)",
      swatchInk: "#FAF5FF",
      swatchBorder: "#FF5FA2",
      swatchBorderWidth: "1.5px",
      swatchShadow: "0 0 8px rgba(255, 95, 162, 0.45)",
      swatchAccent: "linear-gradient(90deg, #FF5FA2 0%, #FFB84D 50%, #38E8FF 100%)",
      swatchDotAccent: "#FF5FA2",
      previewRadius: "10px",
      previewFont: '"Avenir Next", "PingFang SC", "Noto Sans SC", sans-serif',
      previewSample: "SYN",
      typography: "retro-future",
      surface: "vapor-glass",
      density: "balanced",
    },
    {
      id: "biolum",
      name: "深海荧光",
      desc: "深渊微光 · 液态玻璃",
      scheme: "dark",
      swatchBg: "#041016",
      swatchSurface: "linear-gradient(145deg, #081E2A 0%, #0A2E38 100%)",
      swatchInk: "#E8FBFF",
      swatchBorder: "#22E6B8",
      swatchBorderWidth: "1px",
      swatchShadow: "0 0 8px rgba(34, 230, 184, 0.4)",
      swatchAccent: "#22E6B8",
      previewRadius: "14px",
      previewFont: '"Hiragino Maru Gothic ProN", "PingFang SC", "Noto Sans SC", ui-rounded, sans-serif',
      previewSample: "BIO",
      typography: "organic-rounded",
      surface: "abyssal-glass",
      density: "airy",
    },
    {
      id: "swiss",
      name: "瑞士极简",
      desc: "纯黑白网格 · 极锐排版",
      scheme: "light",
      swatchBg: "#FFFFFF",
      swatchSurface: "#FFFFFF",
      swatchInk: "#000000",
      swatchBorder: "#000000",
      swatchBorderWidth: "1.5px",
      swatchAccent: "#E10600",
      previewRadius: "0px",
      previewFont: '"Helvetica Neue", Helvetica, "PingFang SC", "Noto Sans SC", sans-serif',
      previewSample: "CH",
      typography: "swiss-grotesk",
      surface: "grid-monochrome",
      density: "crisp",
    },
  ];

  const THEME_MAP = Object.create(null);
  THEMES.forEach(t => { THEME_MAP[t.id] = t; });

  function getSystemMediaQuery() {
    try {
      if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
        return window.matchMedia("(prefers-color-scheme: dark)");
      }
    } catch {}
    return null;
  }

  function resolveSystemTheme() {
    const mql = getSystemMediaQuery();
    return mql && mql.matches ? "dark" : "light";
  }

  function isValidPreference(id) {
    return id === SYSTEM_THEME_ID || (typeof id === "string" && Boolean(THEME_MAP[id]));
  }

  function normalizeThemePreference(id) {
    if (id === SYSTEM_THEME_ID) return SYSTEM_THEME_ID;
    return typeof id === "string" && THEME_MAP[id] ? id : SYSTEM_THEME_ID;
  }

  function resolveTheme(id) {
    if (id === SYSTEM_THEME_ID) return resolveSystemTheme();
    return typeof id === "string" && THEME_MAP[id] ? id : resolveSystemTheme();
  }

  function normalizeTheme(id) {
    return resolveTheme(id);
  }

  function getThemeMeta(id) {
    return THEME_MAP[normalizeTheme(id)];
  }

  function isDarkTheme(id) {
    return getThemeMeta(id).scheme === "dark";
  }

  function getResolvedSchemeLabel(id) {
    return isDarkTheme(id) ? "深色" : "浅色";
  }

  function readStorage(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function writeStorage(key, val) {
    try {
      localStorage.setItem(key, val);
    } catch {}
  }

  function readLegacyCourseTheme() {
    const course = document.documentElement.getAttribute("data-course");
    const keys = course
      ? [`${course}_quiz_memory_v1`].concat(COURSE_MEM_KEYS.filter(k => k !== `${course}_quiz_memory_v1`))
      : COURSE_MEM_KEYS;
    for (let i = 0; i < keys.length; i++) {
      const raw = readStorage(keys[i]);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        const candidate = parsed && parsed.prefs && parsed.prefs.theme;
        if (isValidPreference(candidate)) {
          return candidate;
        }
      } catch {}
    }
    return null;
  }

  function getConfiguredSharedSyncKey() {
    const raw = readStorage(SHARED_SYNC_KEY);
    const trimmed = typeof raw === "string" ? raw.trim() : "";
    return trimmed.length >= 6 ? trimmed : "";
  }

  function markCourseSyncPending(courseId, sharedKey) {
    const key = sharedKey || getConfiguredSharedSyncKey();
    if (!key) return;
    const cfgKey = `${courseId}_quiz_sync_cfg_v1`;
    let cfg = null;
    try {
      const raw = readStorage(cfgKey);
      if (raw) cfg = JSON.parse(raw);
    } catch {}
    if (!cfg || typeof cfg !== "object") {
      cfg = { key, lastSyncedAt: 0, replace: false, baseRev: 0, pending: true };
    } else {
      if (!cfg.key) cfg.key = key;
      cfg.pending = true;
    }
    writeStorage(cfgKey, JSON.stringify(cfg));
  }

  function markAllConfiguredCoursesPending() {
    const sharedKey = getConfiguredSharedSyncKey();
    if (!sharedKey) return false;
    for (let i = 0; i < COURSE_IDS.length; i++) {
      markCourseSyncPending(COURSE_IDS[i], sharedKey);
    }
    return true;
  }

  function hasAnyPendingCourseSync() {
    if (!getConfiguredSharedSyncKey()) return false;
    for (let i = 0; i < COURSE_IDS.length; i++) {
      const raw = readStorage(`${COURSE_IDS[i]}_quiz_sync_cfg_v1`);
      if (!raw) continue;
      try {
        const cfg = JSON.parse(raw);
        if (cfg && cfg.pending === true) return true;
      } catch {}
    }
    return false;
  }

  function propagateToCourseMemories(themeId) {
    const now = Date.now();
    let anyTouched = false;
    for (let i = 0; i < COURSE_IDS.length; i++) {
      const key = `${COURSE_IDS[i]}_quiz_memory_v1`;
      const raw = readStorage(key);
      if (!raw) continue;
      try {
        const mem = JSON.parse(raw);
        if (mem && mem.prefs && typeof mem.prefs === "object" && mem.prefs.theme !== themeId) {
          mem.prefs.theme = themeId;
          mem.globalPrefsUpdatedAt = Math.max(Number(mem.globalPrefsUpdatedAt) || 0, now);
          mem.prefsUpdatedAt = Math.max(Number(mem.prefsUpdatedAt) || 0, now);
          mem.updatedAt = Math.max(Number(mem.updatedAt) || 0, now);
          writeStorage(key, JSON.stringify(mem));
          anyTouched = true;
        }
      } catch {}
    }
    if (anyTouched || getConfiguredSharedSyncKey()) {
      markAllConfiguredCoursesPending();
    }
  }

  function detectInitialPreference() {
    const saved = readStorage(STORAGE_KEY);
    if (isValidPreference(saved)) return saved;

    const legacy = readLegacyCourseTheme();
    if (legacy) {
      writeStorage(STORAGE_KEY, legacy);
      return legacy;
    }

    return SYSTEM_THEME_ID;
  }

  function normalizeAutoNextDelayMs(raw) {
    const num = Number(raw);
    if (!Number.isFinite(num)) return AUTO_NEXT_DELAY_DEFAULT_MS;
    const clamped = Math.min(AUTO_NEXT_DELAY_MAX_MS, Math.max(AUTO_NEXT_DELAY_MIN_MS, num));
    return Math.round(clamped / AUTO_NEXT_DELAY_STEP_MS) * AUTO_NEXT_DELAY_STEP_MS;
  }

  function formatAutoNextDelaySec(ms) {
    return `${(normalizeAutoNextDelayMs(ms) / 1000).toFixed(1)}s`;
  }

  function normalizeFontSize(raw) {
    return typeof raw === "string" && VALID_FONT_SIZES[raw] ? raw : "md";
  }

  function defaultSharedPrefs() {
    return {
      autoNext: false,
      autoNextDelayMs: AUTO_NEXT_DELAY_DEFAULT_MS,
      shuffleQuestions: false,
      shuffleOptions: false,
      examAnswerMode: "afterSubmit",
      examAutoNextOnCorrect: false,
      keyboardShortcuts: true,
      fontSize: "md",
    };
  }

  function normalizePrefs(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    return {
      autoNext: Boolean(src.autoNext),
      autoNextDelayMs: normalizeAutoNextDelayMs(src.autoNextDelayMs),
      shuffleQuestions: Boolean(src.shuffleQuestions),
      shuffleOptions: Boolean(src.shuffleOptions),
      examAnswerMode: src.examAnswerMode === "perQuestion" ? "perQuestion" : "afterSubmit",
      examAutoNextOnCorrect: Boolean(src.examAutoNextOnCorrect),
      keyboardShortcuts: typeof src.keyboardShortcuts === "boolean" ? src.keyboardShortcuts : true,
      fontSize: normalizeFontSize(src.fontSize),
    };
  }

  function readLegacyCoursePrefsState() {
    const course = document.documentElement.getAttribute("data-course");
    const keys = course
      ? [`${course}_quiz_memory_v1`].concat(COURSE_MEM_KEYS.filter(k => k !== `${course}_quiz_memory_v1`))
      : COURSE_MEM_KEYS;
    let best = null;
    for (let i = 0; i < keys.length; i++) {
      const raw = readStorage(keys[i]);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || !parsed.prefs || typeof parsed.prefs !== "object") continue;
        const ts = parsed.globalPrefsUpdatedAt !== undefined && parsed.globalPrefsUpdatedAt !== null
          ? (Number(parsed.globalPrefsUpdatedAt) || 0)
          : (Number(parsed.prefsUpdatedAt) || Number(parsed.updatedAt) || 0);
        const hasAny = SHARED_PREF_KEYS.some(k => parsed.prefs[k] !== undefined);
        if (!hasAny) continue;
        if (!best || (course && i === 0 && best.ts === 0) || ts > best.ts) {
          best = { prefs: normalizePrefs(parsed.prefs), updatedAt: ts };
        }
      } catch {}
    }
    return best;
  }

  function detectInitialPrefsState() {
    const raw = readStorage(PREFS_STORAGE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          return {
            prefs: normalizePrefs(parsed),
            updatedAt: Number(parsed.updatedAt) || 0,
          };
        }
      } catch {}
    }

    const legacy = readLegacyCoursePrefsState();
    if (legacy) {
      writeStorage(PREFS_STORAGE_KEY, JSON.stringify(Object.assign({}, legacy.prefs, { updatedAt: legacy.updatedAt })));
      return legacy;
    }

    return { prefs: defaultSharedPrefs(), updatedAt: 0 };
  }

  function propagatePrefsToCourseMemories(nextPrefs, updatedAt) {
    const ts = Number(updatedAt) || Date.now();
    const sharedKey = getConfiguredSharedSyncKey();
    for (let i = 0; i < COURSE_IDS.length; i++) {
      const courseId = COURSE_IDS[i];
      const key = `${courseId}_quiz_memory_v1`;
      const raw = readStorage(key);
      if (raw) {
        try {
          const mem = JSON.parse(raw);
          if (mem && typeof mem === "object") {
            if (!mem.prefs || typeof mem.prefs !== "object") mem.prefs = {};
            let dirty = false;
            for (let kIdx = 0; kIdx < SHARED_PREF_KEYS.length; kIdx++) {
              const k = SHARED_PREF_KEYS[kIdx];
              if (mem.prefs[k] !== nextPrefs[k]) {
                mem.prefs[k] = nextPrefs[k];
                dirty = true;
              }
            }
            if (dirty || (Number(mem.globalPrefsUpdatedAt) || 0) < ts) {
              mem.globalPrefsUpdatedAt = Math.max(Number(mem.globalPrefsUpdatedAt) || 0, ts);
              mem.prefsUpdatedAt = Math.max(Number(mem.prefsUpdatedAt) || 0, ts);
              mem.updatedAt = Math.max(Number(mem.updatedAt) || 0, ts);
              writeStorage(key, JSON.stringify(mem));
            }
          }
        } catch {}
      }
      if (sharedKey) {
        markCourseSyncPending(courseId, sharedKey);
      }
    }
  }

  let currentPreference = detectInitialPreference();
  let currentTheme = resolveTheme(currentPreference);
  const initialPrefsState = detectInitialPrefsState();
  let currentPrefs = initialPrefsState.prefs;
  let currentPrefsUpdatedAt = initialPrefsState.updatedAt;
  const listeners = new Set();
  const prefsListeners = new Set();
  const mountedPickers = [];
  let settingsModal = null;
  let activeSettingsTrigger = null;
  let customSyncFooterState = null;

  function refreshSyncFooter(overrideState, overrideMessage) {
    if (overrideState !== undefined) {
      customSyncFooterState = overrideState ? { state: String(overrideState), message: String(overrideMessage || "") } : null;
    }
    if (!settingsModal || !settingsModal.syncFooter || !settingsModal.syncStatus) return;
    let state = "local";
    let message = "全局偏好独立保存于本机 · 开启云同步可跨端生效";
    if (customSyncFooterState) {
      state = customSyncFooterState.state;
      message = customSyncFooterState.message || message;
    } else if (typeof window !== "undefined" && window.location && window.location.protocol === "file:") {
      state = "offline";
      message = "全局偏好独立保存于本机 · 离线模式不触发云同步";
    } else if (getConfiguredSharedSyncKey()) {
      if (hasAnyPendingCourseSync()) {
        state = "pending";
        message = "全局偏好已独立保存 · 待同步至云端";
      } else {
        state = "synced";
        message = "全局偏好已独立保存 · 已开启跨端云同步";
      }
    }
    settingsModal.syncFooter.setAttribute("data-sync-state", state);
    settingsModal.syncStatus.textContent = message;
  }

  function setSyncStatus(state, message) {
    refreshSyncFooter(state, message);
  }

  function applyDomTheme(prefId) {
    const pref = normalizeThemePreference(prefId);
    const resolved = resolveTheme(pref);
    const meta = getThemeMeta(resolved);
    const root = document.documentElement;
    root.setAttribute("data-theme", meta.id);
    root.style.colorScheme = meta.scheme;
    currentPreference = pref;
    currentTheme = meta.id;
    return meta.id;
  }

  function applyDomFontSize(fontSize) {
    const normalized = normalizeFontSize(fontSize);
    document.documentElement.setAttribute("data-font", normalized);
    return normalized;
  }

  // Apply synchronously before first paint to prevent theme & font-size flash.
  applyDomTheme(currentPreference);
  applyDomFontSize(currentPrefs.fontSize);

  function announcePolite(msg) {
    if (window.LiveAnnouncer && typeof window.LiveAnnouncer.announce === "function") {
      window.LiveAnnouncer.announce(msg, "polite");
    }
  }

  function syncPrefsUI() {
    if (!settingsModal || !settingsModal.controls) return;
    const c = settingsModal.controls;
    const on = Boolean(currentPrefs.autoNext);
    const delayMs = normalizeAutoNextDelayMs(currentPrefs.autoNextDelayMs);
    const delaySec = (delayMs / 1000).toFixed(1);
    const pct = ((delayMs - AUTO_NEXT_DELAY_MIN_MS) / (AUTO_NEXT_DELAY_MAX_MS - AUTO_NEXT_DELAY_MIN_MS)) * 100;

    if (c.btnAutoNext) {
      c.btnAutoNext.setAttribute("aria-checked", String(on));
    }
    if (c.autoNextDelayRow) {
      c.autoNextDelayRow.classList.toggle("is-muted", !on);
    }
    if (c.autoNextDelayRange) {
      c.autoNextDelayRange.value = delaySec;
      c.autoNextDelayRange.setAttribute("aria-valuenow", delaySec);
      c.autoNextDelayRange.setAttribute("aria-valuetext", `${delaySec} 秒`);
      if (c.autoNextDelayRange.style && typeof c.autoNextDelayRange.style.setProperty === "function") {
        c.autoNextDelayRange.style.setProperty("--slider-pct", `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`);
      }
    }
    if (c.autoNextDelayValue) {
      c.autoNextDelayValue.textContent = formatAutoNextDelaySec(delayMs);
    }
    if (c.btnShuffleQuestions) {
      c.btnShuffleQuestions.setAttribute("aria-checked", String(Boolean(currentPrefs.shuffleQuestions)));
    }
    if (c.btnShuffleOptions) {
      c.btnShuffleOptions.setAttribute("aria-checked", String(Boolean(currentPrefs.shuffleOptions)));
    }
    if (c.btnKeyboardShortcuts) {
      c.btnKeyboardShortcuts.setAttribute("aria-checked", String(currentPrefs.keyboardShortcuts !== false));
    }
    if (c.fontButtons) {
      c.fontButtons.forEach(btn => {
        const active = btn.dataset.fontSize === currentPrefs.fontSize;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-checked", String(active));
        btn.setAttribute("tabindex", active ? "0" : "-1");
      });
    }
  }

  function notifyPrefsListeners(changedKeys, options) {
    const opts = options || {};
    const detail = {
      prefs: Object.assign({}, currentPrefs),
      changedKeys: changedKeys.slice(),
      updatedAt: currentPrefsUpdatedAt,
      commit: opts.commit !== false,
      source: opts.source || "api",
    };
    prefsListeners.forEach(fn => {
      try { fn(detail.prefs, detail); } catch {}
    });
    try {
      window.dispatchEvent(new CustomEvent("mq-prefs-change", { detail }));
    } catch {}
  }

  function setPrefs(patch, options) {
    const opts = options || {};
    const src = patch && typeof patch === "object" ? patch : {};
    const next = Object.assign({}, currentPrefs);
    const changedKeys = [];

    if (src.autoNext !== undefined) {
      const v = Boolean(src.autoNext);
      if (v !== next.autoNext) {
        next.autoNext = v;
        changedKeys.push("autoNext");
      }
    }
    if (src.autoNextDelayMs !== undefined) {
      const v = normalizeAutoNextDelayMs(src.autoNextDelayMs);
      if (v !== next.autoNextDelayMs) {
        next.autoNextDelayMs = v;
        changedKeys.push("autoNextDelayMs");
      }
    }
    if (src.shuffleQuestions !== undefined) {
      const v = Boolean(src.shuffleQuestions);
      if (v !== next.shuffleQuestions) {
        next.shuffleQuestions = v;
        changedKeys.push("shuffleQuestions");
      }
    }
    if (src.shuffleOptions !== undefined) {
      const v = Boolean(src.shuffleOptions);
      if (v !== next.shuffleOptions) {
        next.shuffleOptions = v;
        changedKeys.push("shuffleOptions");
      }
    }
    if (src.examAnswerMode !== undefined) {
      const v = src.examAnswerMode === "perQuestion" ? "perQuestion" : "afterSubmit";
      if (v !== next.examAnswerMode) {
        next.examAnswerMode = v;
        changedKeys.push("examAnswerMode");
      }
    }
    if (src.examAutoNextOnCorrect !== undefined) {
      const v = Boolean(src.examAutoNextOnCorrect);
      if (v !== next.examAutoNextOnCorrect) {
        next.examAutoNextOnCorrect = v;
        changedKeys.push("examAutoNextOnCorrect");
      }
    }
    if (src.keyboardShortcuts !== undefined) {
      const v = src.keyboardShortcuts !== false;
      if (v !== next.keyboardShortcuts) {
        next.keyboardShortcuts = v;
        changedKeys.push("keyboardShortcuts");
      }
    }
    if (src.fontSize !== undefined) {
      const v = normalizeFontSize(src.fontSize);
      if (v !== next.fontSize) {
        next.fontSize = v;
        changedKeys.push("fontSize");
      }
    }

    currentPrefs = next;
    applyDomFontSize(currentPrefs.fontSize);

    const shouldPersist = opts.persist !== false && (changedKeys.length > 0 || opts.forcePersist === true);
    if (shouldPersist) {
      const nextTs = Number(opts.updatedAt) || Date.now();
      currentPrefsUpdatedAt = Math.max(currentPrefsUpdatedAt, nextTs);
      writeStorage(
        PREFS_STORAGE_KEY,
        JSON.stringify(Object.assign({}, currentPrefs, { updatedAt: currentPrefsUpdatedAt })),
      );
      if (opts.propagateCourses !== false && opts.source !== "storage") {
        propagatePrefsToCourseMemories(currentPrefs, currentPrefsUpdatedAt);
        customSyncFooterState = null;
      }
    } else if (opts.source === "storage" && Number(opts.updatedAt) > 0) {
      currentPrefsUpdatedAt = Math.max(currentPrefsUpdatedAt, Number(opts.updatedAt));
    }

    syncPrefsUI();
    refreshSyncFooter();

    if ((changedKeys.length > 0 || opts.forceNotify === true) && !opts.silent) {
      notifyPrefsListeners(changedKeys, opts);
    }
    return Object.assign({}, currentPrefs);
  }

  function getCurrentThemeSummary() {
    const meta = getThemeMeta(currentTheme);
    if (currentPreference === SYSTEM_THEME_ID) {
      return `跟随系统 · ${getResolvedSchemeLabel(resolveSystemTheme())}`;
    }
    return meta.name;
  }

  function syncPickerStates() {
    const meta = getThemeMeta(currentTheme);
    const isSystem = currentPreference === SYSTEM_THEME_ID;
    const systemResolvedLabel = getResolvedSchemeLabel(resolveSystemTheme());
    const summary = getCurrentThemeSummary();

    mountedPickers.forEach(p => {
      if (p.dot) {
        if (isSystem) {
          p.dot.style.background = "linear-gradient(135deg, #F4F5F8 49%, #0C1018 51%)";
        } else {
          const dotAccent = meta.swatchDotAccent || meta.swatchAccent;
          p.dot.style.background = `linear-gradient(135deg, ${meta.swatchBg} 48%, ${dotAccent} 52%)`;
        }
      }
      if (p.label) {
        p.label.textContent = "设置";
      }
      if (p.trigger) {
        p.trigger.title = `设置（当前主题：${summary}）`;
        p.trigger.setAttribute("aria-label", `设置，当前主题：${summary}`);
      }
    });

    if (settingsModal) {
      if (settingsModal.currentBadge) {
        settingsModal.currentBadge.textContent = summary;
      }
      if (settingsModal.systemDesc) {
        settingsModal.systemDesc.textContent = `自动切换 · 当前${systemResolvedLabel}`;
      }
      settingsModal.items.forEach(item => {
        const checked = item.dataset.themeId === currentPreference;
        item.setAttribute("aria-checked", checked ? "true" : "false");
        item.setAttribute("tabindex", checked ? "0" : "-1");
        item.classList.toggle("is-active", checked);
      });
    }
  }

  function notifyListeners(source) {
    const detail = {
      theme: currentTheme,
      preference: currentPreference,
      meta: getThemeMeta(currentTheme),
      source: source || "api",
    };
    listeners.forEach(fn => {
      try { fn(detail.theme, detail); } catch {}
    });
    try {
      window.dispatchEvent(new CustomEvent("mq-theme-change", { detail }));
    } catch {}
  }

  function setTheme(id, options) {
    const opts = options || {};
    const prevPref = currentPreference;
    const prevTheme = currentTheme;
    const nextPref = normalizeThemePreference(id);
    const nextTheme = resolveTheme(nextPref);
    const domChanged = document.documentElement.getAttribute("data-theme") !== nextTheme;
    const prefChanged = nextPref !== prevPref;
    const themeChanged = nextTheme !== prevTheme || domChanged;

    applyDomTheme(nextPref);
    if (opts.persist !== false) {
      writeStorage(STORAGE_KEY, nextPref);
      if (opts.propagateCourses !== false && opts.source !== "storage") {
        propagateToCourseMemories(nextPref);
      }
    }
    syncPickerStates();
    if ((themeChanged || prefChanged) && !opts.silent) {
      notifyListeners(opts.source || "user");
    }
    return nextTheme;
  }

  const systemMediaQuery = getSystemMediaQuery();

  function handleSystemSchemeChange() {
    if (currentPreference !== SYSTEM_THEME_ID) {
      syncPickerStates();
      return;
    }
    const prevTheme = currentTheme;
    const nextTheme = resolveSystemTheme();
    const domChanged = document.documentElement.getAttribute("data-theme") !== nextTheme;
    applyDomTheme(SYSTEM_THEME_ID);
    syncPickerStates();
    if (nextTheme !== prevTheme || domChanged) {
      notifyListeners("system");
    }
  }

  if (systemMediaQuery) {
    if (typeof systemMediaQuery.addEventListener === "function") {
      systemMediaQuery.addEventListener("change", handleSystemSchemeChange);
    } else if (typeof systemMediaQuery.addListener === "function") {
      systemMediaQuery.addListener(handleSystemSchemeChange);
    }
  }

  function buildSystemSwatchEl() {
    const sw = document.createElement("span");
    sw.className = "theme-option-swatch theme-option-swatch--system";
    sw.setAttribute("aria-hidden", "true");
    sw.style.background = "linear-gradient(135deg, #F4F5F8 0% 50%, #0C1018 50% 100%)";
    sw.style.borderColor = "#7B879B";
    sw.style.borderRadius = "10px";

    const icon = document.createElement("span");
    icon.className = "theme-option-swatch-system-icon";
    icon.innerHTML =
      `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">` +
        `<circle cx="12" cy="12" r="8" fill="#F4F5F8" stroke="#64748B" stroke-width="1.6"/>` +
        `<path d="M12 4a8 8 0 0 1 0 16V4z" fill="#0C1018"/>` +
      `</svg>`;
    sw.appendChild(icon);

    const bar = document.createElement("span");
    bar.className = "theme-option-swatch-bar";
    bar.style.background = "linear-gradient(90deg, #1E3A8A 0% 50%, #93B4F8 50% 100%)";
    sw.appendChild(bar);

    return sw;
  }

  function buildSwatchEl(theme) {
    const sw = document.createElement("span");
    sw.className = "theme-option-swatch";
    sw.setAttribute("aria-hidden", "true");
    sw.style.background = theme.swatchSurface;
    sw.style.color = theme.swatchInk;
    sw.style.borderColor = theme.swatchBorder;
    if (theme.swatchBorderWidth) sw.style.borderWidth = theme.swatchBorderWidth;
    if (theme.swatchShadow) sw.style.boxShadow = theme.swatchShadow;
    sw.style.borderRadius = theme.previewRadius;
    sw.style.fontFamily = theme.previewFont;

    const glyph = document.createElement("span");
    glyph.className = "theme-option-swatch-glyph";
    glyph.textContent = theme.previewSample || "文A";
    sw.appendChild(glyph);

    const bar = document.createElement("span");
    bar.className = "theme-option-swatch-bar";
    bar.style.background = theme.swatchAccent;
    sw.appendChild(bar);

    return sw;
  }

  function buildSettingsIconSvg() {
    return (
      `<svg class="theme-trigger-icon settings-trigger-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
        `<circle cx="12" cy="12" r="3"/>` +
        `<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 .99-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51.99H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>` +
      `</svg>`
    );
  }

  function buildCheckEl() {
    const check = document.createElement("span");
    check.className = "theme-option-check";
    check.setAttribute("aria-hidden", "true");
    check.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
    return check;
  }

  function resetTriggersExpanded() {
    mountedPickers.forEach(p => {
      if (p.trigger) p.trigger.setAttribute("aria-expanded", "false");
    });
  }

  function buildSwitchSvgHtml() {
    return (
      `<svg class="auto-next-track" width="38" height="22" viewBox="0 0 38 22" aria-hidden="true" focusable="false">` +
        `<rect width="38" height="22" rx="11" />` +
        `<circle cx="11" cy="11" r="8" />` +
      `</svg>`
    );
  }

  function buildSettingsSwitchRow(opts) {
    const row = document.createElement("div");
    row.className = opts.stack ? "settings-item settings-item-stack" : "settings-item";

    const top = opts.stack ? document.createElement("div") : row;
    if (opts.stack) {
      top.className = "settings-item-top";
      row.appendChild(top);
    }

    const info = document.createElement("div");
    info.className = "settings-item-info";
    const titleEl = document.createElement("span");
    titleEl.id = opts.labelId;
    titleEl.className = "settings-item-title";
    titleEl.textContent = opts.title;
    const descEl = document.createElement("span");
    descEl.id = opts.descId;
    descEl.className = "settings-item-desc";
    if (opts.descHtml) descEl.innerHTML = opts.descHtml;
    else descEl.textContent = opts.desc;
    info.appendChild(titleEl);
    info.appendChild(descEl);

    const btn = document.createElement("button");
    btn.id = opts.buttonId;
    btn.className = "settings-switch-btn";
    btn.type = "button";
    btn.setAttribute("role", "switch");
    btn.setAttribute("aria-checked", opts.defaultChecked ? "true" : "false");
    btn.setAttribute("aria-labelledby", opts.labelId);
    btn.setAttribute("aria-describedby", opts.descId);
    btn.innerHTML = buildSwitchSvgHtml();

    top.appendChild(info);
    top.appendChild(btn);
    return { row, btn };
  }

  function ensureSettingsModal() {
    if (settingsModal && settingsModal.dialog && settingsModal.dialog.isConnected) {
      return settingsModal;
    }
    if (!document.body) return null;

    const dialog = document.createElement("dialog");
    dialog.id = "settingsModal";
    dialog.className = "modal-dialog settings-dialog";
    dialog.setAttribute("aria-labelledby", "settingsModalTitle");

    const card = document.createElement("div");
    card.className = "modal-card settings-card";
    dialog.appendChild(card);

    const header = document.createElement("div");
    header.className = "modal-header";
    const title = document.createElement("h2");
    title.id = "settingsModalTitle";
    title.textContent = "设置";
    header.appendChild(title);

    const closeBtn = document.createElement("button");
    closeBtn.id = "btnCloseSettingsModal";
    closeBtn.className = "icon-btn";
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "关闭设置");
    closeBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>`;
    header.appendChild(closeBtn);
    card.appendChild(header);

    const body = document.createElement("div");
    body.id = "settingsModalBody";
    body.className = "modal-body settings-body";
    card.appendChild(body);

    const customSections = document.createElement("div");
    customSections.id = "settingsCustomSections";
    customSections.className = "settings-custom-sections hidden";
    body.appendChild(customSections);

    // Section 1: Study & Interaction (shared globally across all subjects)
    const studySection = document.createElement("section");
    studySection.className = "settings-section";
    studySection.setAttribute("aria-labelledby", "settingsStudyHeading");
    body.appendChild(studySection);

    const studyHead = document.createElement("div");
    studyHead.className = "settings-section-head";
    const studyHeading = document.createElement("h3");
    studyHeading.id = "settingsStudyHeading";
    studyHeading.className = "settings-section-title";
    studyHeading.textContent = "刷题与交互";
    const studyScopeBadge = document.createElement("span");
    studyScopeBadge.className = "settings-section-badge";
    studyScopeBadge.textContent = "全学科生效";
    studyHead.appendChild(studyHeading);
    studyHead.appendChild(studyScopeBadge);
    studySection.appendChild(studyHead);

    const studyGroup = document.createElement("div");
    studyGroup.className = "settings-group";
    studySection.appendChild(studyGroup);

    const autoNextRowBuilt = buildSettingsSwitchRow({
      stack: true,
      buttonId: "btnAutoNext",
      labelId: "autoNextLabel",
      descId: "autoNextDesc",
      title: "答对自动下一题",
      desc: "选择题答对或主观题标为「已掌握」后自动跳转下一题",
      defaultChecked: false,
    });
    const btnAutoNext = autoNextRowBuilt.btn;

    const autoNextDelayRow = document.createElement("div");
    autoNextDelayRow.id = "autoNextDelayRow";
    autoNextDelayRow.className = "settings-subrow is-muted";

    const sliderHead = document.createElement("div");
    sliderHead.className = "settings-slider-head";
    const sliderLabel = document.createElement("label");
    sliderLabel.setAttribute("for", "autoNextDelayRange");
    sliderLabel.className = "settings-slider-label";
    sliderLabel.textContent = "自动跳题时间";
    const autoNextDelayValue = document.createElement("output");
    autoNextDelayValue.id = "autoNextDelayValue";
    autoNextDelayValue.setAttribute("for", "autoNextDelayRange");
    autoNextDelayValue.className = "settings-slider-value";
    autoNextDelayValue.textContent = "1.0s";
    sliderHead.appendChild(sliderLabel);
    sliderHead.appendChild(autoNextDelayValue);

    const autoNextDelayRange = document.createElement("input");
    autoNextDelayRange.id = "autoNextDelayRange";
    autoNextDelayRange.className = "settings-range";
    autoNextDelayRange.type = "range";
    autoNextDelayRange.setAttribute("min", "0.2");
    autoNextDelayRange.setAttribute("max", "3");
    autoNextDelayRange.setAttribute("step", "0.1");
    autoNextDelayRange.value = "1.0";
    autoNextDelayRange.setAttribute("aria-valuemin", "0.2");
    autoNextDelayRange.setAttribute("aria-valuemax", "3");
    autoNextDelayRange.setAttribute("aria-valuenow", "1.0");
    autoNextDelayRange.setAttribute("aria-valuetext", "1.0 秒");

    const sliderTicks = document.createElement("div");
    sliderTicks.className = "settings-slider-ticks";
    sliderTicks.setAttribute("aria-hidden", "true");
    ["0.2s", "1.5s", "3.0s"].forEach(text => {
      const tick = document.createElement("span");
      tick.textContent = text;
      sliderTicks.appendChild(tick);
    });

    autoNextDelayRow.appendChild(sliderHead);
    autoNextDelayRow.appendChild(autoNextDelayRange);
    autoNextDelayRow.appendChild(sliderTicks);
    autoNextRowBuilt.row.appendChild(autoNextDelayRow);
    studyGroup.appendChild(autoNextRowBuilt.row);

    const shuffleQuestionsBuilt = buildSettingsSwitchRow({
      buttonId: "btnShuffleQuestions",
      labelId: "shuffleQuestionsLabel",
      descId: "shuffleQuestionsDesc",
      title: "题目乱序",
      desc: "随机打乱题目顺序（B1 共用题干组保持连续；背题模式保持教材顺序）",
      defaultChecked: false,
    });
    const btnShuffleQuestions = shuffleQuestionsBuilt.btn;
    studyGroup.appendChild(shuffleQuestionsBuilt.row);

    const shuffleOptionsBuilt = buildSettingsSwitchRow({
      buttonId: "btnShuffleOptions",
      labelId: "shuffleOptionsLabel",
      descId: "shuffleOptionsDesc",
      title: "选项乱序",
      desc: "随机打乱选择题选项顺序（自动保护判断题与位置依赖选项）",
      defaultChecked: false,
    });
    const btnShuffleOptions = shuffleOptionsBuilt.btn;
    studyGroup.appendChild(shuffleOptionsBuilt.row);

    const keyboardShortcutsBuilt = buildSettingsSwitchRow({
      buttonId: "btnKeyboardShortcuts",
      labelId: "keyboardShortcutsLabel",
      descId: "keyboardShortcutsDesc",
      title: "启用单字符快捷键",
      descHtml: "关闭后停用 <code>/</code>、<code>F</code>、<code>A–H</code>、<code>1–8</code> 避免误触；方向键、<code>Space</code> 与 <code>Esc</code> 仍可用",
      defaultChecked: true,
    });
    const btnKeyboardShortcuts = keyboardShortcutsBuilt.btn;
    studyGroup.appendChild(keyboardShortcutsBuilt.row);

    // Section 2: Reading Font Size (shared globally across all subjects)
    const fontSection = document.createElement("section");
    fontSection.className = "settings-section";
    fontSection.setAttribute("aria-labelledby", "settingsReadingHeading");
    body.appendChild(fontSection);

    const fontHead = document.createElement("div");
    fontHead.className = "settings-section-head";
    const fontHeading = document.createElement("h3");
    fontHeading.id = "settingsReadingHeading";
    fontHeading.className = "settings-section-title";
    fontHeading.textContent = "字体大小";
    const fontScopeBadge = document.createElement("span");
    fontScopeBadge.className = "settings-section-badge";
    fontScopeBadge.textContent = "全学科生效";
    fontHead.appendChild(fontHeading);
    fontHead.appendChild(fontScopeBadge);
    fontSection.appendChild(fontHead);

    const fontSizeGroup = document.createElement("div");
    fontSizeGroup.id = "fontSizeGroup";
    fontSizeGroup.className = "settings-seg-group";
    fontSizeGroup.setAttribute("role", "radiogroup");
    fontSizeGroup.setAttribute("aria-labelledby", "settingsReadingHeading");
    fontSection.appendChild(fontSizeGroup);

    const fontSpecs = [
      { id: "md", label: "标准" },
      { id: "lg", label: "大号" },
      { id: "xl", label: "特大" },
    ];
    const fontButtons = fontSpecs.map(spec => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "settings-seg-btn";
      btn.setAttribute("role", "radio");
      btn.setAttribute("data-font-size", spec.id);
      btn.setAttribute("aria-checked", "false");
      btn.setAttribute("tabindex", "-1");
      btn.textContent = spec.label;
      fontSizeGroup.appendChild(btn);
      return btn;
    });

    btnAutoNext.addEventListener("click", () => {
      const next = !currentPrefs.autoNext;
      setPrefs({ autoNext: next }, { source: "picker" });
      announcePolite(next ? `已开启答对自动下一题（${formatAutoNextDelaySec(currentPrefs.autoNextDelayMs)}）` : "已关闭答对自动下一题");
    });

    const readSliderMs = () => normalizeAutoNextDelayMs(Math.round(parseFloat(autoNextDelayRange.value) * 1000));
    autoNextDelayRange.addEventListener("input", () => {
      setPrefs({ autoNextDelayMs: readSliderMs() }, { persist: false, commit: false, source: "picker" });
    });
    autoNextDelayRange.addEventListener("change", () => {
      const ms = readSliderMs();
      setPrefs({ autoNextDelayMs: ms }, { persist: true, commit: true, forcePersist: true, forceNotify: true, source: "picker" });
      announcePolite(`自动跳题时间已设为 ${formatAutoNextDelaySec(ms)}`);
    });

    btnShuffleQuestions.addEventListener("click", () => {
      const next = !currentPrefs.shuffleQuestions;
      setPrefs({ shuffleQuestions: next }, { source: "picker" });
      announcePolite(next ? "已开启题目乱序（应用于全部学科）" : "已关闭题目乱序");
    });

    btnShuffleOptions.addEventListener("click", () => {
      const next = !currentPrefs.shuffleOptions;
      setPrefs({ shuffleOptions: next }, { source: "picker" });
      announcePolite(next ? "已开启选项乱序（应用于全部学科）" : "已关闭选项乱序");
    });

    btnKeyboardShortcuts.addEventListener("click", () => {
      const next = !(currentPrefs.keyboardShortcuts !== false);
      setPrefs({ keyboardShortcuts: next }, { source: "picker" });
      announcePolite(next ? "已开启单字符快捷键" : "已关闭单字符快捷键");
    });

    function selectFontSize(sizeId) {
      const next = normalizeFontSize(sizeId);
      setPrefs({ fontSize: next }, { source: "picker" });
      const label = next === "md" ? "标准" : next === "lg" ? "大号" : "特大";
      announcePolite(`字体大小已切换为${label}`);
    }

    fontButtons.forEach((btn, idx) => {
      btn.addEventListener("click", () => selectFontSize(btn.dataset.fontSize));
      btn.addEventListener("keydown", e => {
        if (e.key === "ArrowRight" || e.key === "ArrowDown") {
          e.preventDefault();
          e.stopPropagation();
          const target = fontButtons[(idx + 1) % fontButtons.length];
          target.focus();
          selectFontSize(target.dataset.fontSize);
        } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
          e.preventDefault();
          e.stopPropagation();
          const target = fontButtons[(idx - 1 + fontButtons.length) % fontButtons.length];
          target.focus();
          selectFontSize(target.dataset.fontSize);
        }
      });
    });

    // Section 3: Appearance Theme (shared globally across all pages & subjects)
    const themeSection = document.createElement("section");
    themeSection.className = "settings-section settings-theme-section";
    themeSection.setAttribute("aria-labelledby", "settingsThemeHeading");
    body.appendChild(themeSection);

    const themeHead = document.createElement("div");
    themeHead.className = "settings-section-head";
    const themeHeading = document.createElement("h3");
    themeHeading.id = "settingsThemeHeading";
    themeHeading.className = "settings-section-title";
    themeHeading.textContent = `外观主题 · ${THEMES.length} 种风格`;
    const currentBadge = document.createElement("span");
    currentBadge.id = "settingsThemeCurrent";
    currentBadge.className = "settings-section-badge";
    themeHead.appendChild(themeHeading);
    themeHead.appendChild(currentBadge);
    themeSection.appendChild(themeHead);

    const themeGrid = document.createElement("div");
    themeGrid.className = "theme-menu-list settings-theme-grid";
    themeGrid.setAttribute("role", "radiogroup");
    themeGrid.setAttribute("aria-labelledby", "settingsThemeHeading");
    themeSection.appendChild(themeGrid);

    function selectTheme(themeId) {
      const next = setTheme(themeId, { source: "picker" });
      const meta = getThemeMeta(next);
      if (window.LiveAnnouncer && typeof window.LiveAnnouncer.announce === "function") {
        const msg = themeId === SYSTEM_THEME_ID
          ? `已切换至跟随系统主题（当前${getResolvedSchemeLabel(next)}）`
          : `已切换至${meta.name}主题`;
        window.LiveAnnouncer.announce(msg, "polite");
      }
    }

    const systemBtn = document.createElement("button");
    systemBtn.type = "button";
    systemBtn.className = "theme-option theme-option--system";
    systemBtn.setAttribute("role", "radio");
    systemBtn.setAttribute("aria-checked", "false");
    systemBtn.setAttribute("tabindex", "-1");
    systemBtn.dataset.themeId = SYSTEM_THEME_ID;
    systemBtn.appendChild(buildSystemSwatchEl());

    const systemTextWrap = document.createElement("span");
    systemTextWrap.className = "theme-option-text";
    const systemNameEl = document.createElement("span");
    systemNameEl.className = "theme-option-name";
    systemNameEl.textContent = "跟随系统";
    const systemDescEl = document.createElement("span");
    systemDescEl.className = "theme-option-desc";
    systemDescEl.textContent = `自动切换 · 当前${getResolvedSchemeLabel(resolveSystemTheme())}`;
    systemTextWrap.appendChild(systemNameEl);
    systemTextWrap.appendChild(systemDescEl);
    systemBtn.appendChild(systemTextWrap);
    systemBtn.appendChild(buildCheckEl());

    systemBtn.addEventListener("click", () => {
      selectTheme(SYSTEM_THEME_ID);
    });
    themeGrid.appendChild(systemBtn);

    const divider = document.createElement("div");
    divider.className = "theme-menu-divider";
    divider.setAttribute("aria-hidden", "true");
    themeGrid.appendChild(divider);

    const manualItems = THEMES.map(theme => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "theme-option";
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", "false");
      btn.setAttribute("tabindex", "-1");
      btn.dataset.themeId = theme.id;

      btn.appendChild(buildSwatchEl(theme));

      const textWrap = document.createElement("span");
      textWrap.className = "theme-option-text";
      const nameEl = document.createElement("span");
      nameEl.className = "theme-option-name";
      nameEl.textContent = theme.name;
      const descEl = document.createElement("span");
      descEl.className = "theme-option-desc";
      descEl.textContent = theme.desc;
      textWrap.appendChild(nameEl);
      textWrap.appendChild(descEl);
      btn.appendChild(textWrap);
      btn.appendChild(buildCheckEl());

      btn.addEventListener("click", () => {
        selectTheme(theme.id);
      });

      themeGrid.appendChild(btn);
      return btn;
    });

    const items = [systemBtn].concat(manualItems);

    function getColumnCount() {
      const style = typeof window.getComputedStyle === "function"
        ? window.getComputedStyle(themeGrid)
        : null;
      const raw = style && typeof style.gridTemplateColumns === "string"
        ? style.gridTemplateColumns.trim()
        : "";
      if (!raw || raw === "none") return 1;
      const tracks = raw.split(/\s+/).filter(Boolean).length;
      return tracks > 0 ? tracks : 1;
    }

    themeGrid.addEventListener("keydown", e => {
      const idx = items.indexOf(document.activeElement);
      const len = items.length;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        e.stopPropagation();
        const nextIdx = idx < 0 ? 0 : (idx + 1) % len;
        items[nextIdx].focus();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        e.stopPropagation();
        const nextIdx = idx < 0 ? len - 1 : (idx - 1 + len) % len;
        items[nextIdx].focus();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        const cols = getColumnCount();
        let nextIdx;
        if (idx < 0) {
          nextIdx = 0;
        } else if (idx === 0) {
          nextIdx = len > 1 ? 1 : 0;
        } else {
          nextIdx = idx + cols < len ? idx + cols : 0;
        }
        items[nextIdx].focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        const cols = getColumnCount();
        let nextIdx;
        if (idx < 0 || idx === 0) {
          nextIdx = len - 1;
        } else if (idx <= cols) {
          nextIdx = 0;
        } else {
          nextIdx = idx - cols;
        }
        items[nextIdx].focus();
      } else if (e.key === "Home") {
        e.preventDefault();
        e.stopPropagation();
        items[0].focus();
      } else if (e.key === "End") {
        e.preventDefault();
        e.stopPropagation();
        items[items.length - 1].focus();
      } else if (e.key === "Enter" || e.key === " ") {
        if (idx >= 0) {
          e.preventDefault();
          e.stopPropagation();
          selectTheme(items[idx].dataset.themeId);
        }
      }
    });

    closeBtn.addEventListener("click", () => closeSettings(true));

    const syncFooter = document.createElement("div");
    syncFooter.id = "settingsSyncFooter";
    syncFooter.className = "settings-footer";
    syncFooter.setAttribute("data-sync-state", "local");
    const syncDot = document.createElement("span");
    syncDot.className = "settings-sync-dot";
    syncDot.setAttribute("aria-hidden", "true");
    const syncStatus = document.createElement("span");
    syncStatus.id = "settingsSyncStatus";
    syncStatus.className = "settings-sync-status";
    syncStatus.setAttribute("role", "status");
    syncStatus.setAttribute("aria-live", "polite");
    syncFooter.appendChild(syncDot);
    syncFooter.appendChild(syncStatus);
    card.appendChild(syncFooter);

    dialog.addEventListener("close", () => {
      resetTriggersExpanded();
      const usingFocusManager = Boolean(
        window.FocusManager
        && typeof window.FocusManager.openModalDialog === "function"
        && typeof dialog.showModal === "function"
      );
      if (!usingFocusManager && activeSettingsTrigger && typeof activeSettingsTrigger.focus === "function") {
        activeSettingsTrigger.focus();
      }
      activeSettingsTrigger = null;
    });

    dialog.addEventListener("click", e => {
      if (e.target === dialog) {
        const usingFocusManager = Boolean(
          window.FocusManager
          && typeof window.FocusManager.openModalDialog === "function"
          && typeof dialog.showModal === "function"
        );
        if (!usingFocusManager) {
          closeSettings(true);
        }
      }
    });

    dialog.addEventListener("keydown", e => {
      if (e.key === "Escape" && !e.defaultPrevented && dialog.open && typeof dialog.showModal !== "function") {
        e.preventDefault();
        e.stopPropagation();
        closeSettings(true);
      }
    });

    document.body.appendChild(dialog);

    settingsModal = {
      dialog,
      card,
      body,
      closeBtn,
      customSections,
      themeGrid,
      currentBadge,
      systemDesc: systemDescEl,
      syncFooter,
      syncStatus,
      items,
      controls: {
        btnAutoNext,
        autoNextDelayRow,
        autoNextDelayRange,
        autoNextDelayValue,
        btnShuffleQuestions,
        btnShuffleOptions,
        btnKeyboardShortcuts,
        fontSizeGroup,
        fontButtons,
      },
    };
    syncPickerStates();
    syncPrefsUI();
    refreshSyncFooter();
    return settingsModal;
  }

  function openSettings(triggerEl) {
    const modal = ensureSettingsModal();
    if (!modal) return;
    refreshSyncFooter();
    const { dialog, closeBtn } = modal;
    activeSettingsTrigger = triggerEl || document.activeElement || null;
    resetTriggersExpanded();
    if (triggerEl && typeof triggerEl.setAttribute === "function") {
      triggerEl.setAttribute("aria-expanded", "true");
    }

    if (
      window.FocusManager
      && typeof window.FocusManager.openModalDialog === "function"
      && typeof dialog.showModal === "function"
    ) {
      window.FocusManager.openModalDialog(dialog, triggerEl, closeBtn);
      return;
    }

    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.open = true;
      dialog.setAttribute("open", "");
      dialog.classList.remove("hidden");
    }
    if (closeBtn && typeof closeBtn.focus === "function") {
      closeBtn.focus();
    }
  }

  function closeSettings(restoreFocus = true) {
    if (!settingsModal || !settingsModal.dialog) return;
    const { dialog } = settingsModal;
    const triggerToRestore = activeSettingsTrigger;
    resetTriggersExpanded();

    if (
      window.FocusManager
      && typeof window.FocusManager.closeModalDialog === "function"
      && typeof dialog.showModal === "function"
    ) {
      window.FocusManager.closeModalDialog(dialog);
      return;
    }

    if (typeof dialog.close === "function" && dialog.open) {
      if (!restoreFocus) activeSettingsTrigger = null;
      dialog.close();
      return;
    }

    if (dialog.open) {
      dialog.open = false;
      dialog.removeAttribute("open");
      dialog.classList.add("hidden");
      activeSettingsTrigger = null;
      if (restoreFocus && triggerToRestore && typeof triggerToRestore.focus === "function") {
        triggerToRestore.focus();
      }
    }
  }

  function getSettingsContainer() {
    const modal = ensureSettingsModal();
    return modal ? modal.customSections : null;
  }

  function mountPicker(triggerEl) {
    if (!triggerEl || triggerEl.dataset.themePickerMounted === "1") return null;
    triggerEl.dataset.themePickerMounted = "1";
    ensureSettingsModal();

    const variant = triggerEl.getAttribute("data-theme-picker") || "icon";
    const overflowLabelText = triggerEl.getAttribute("data-overflow-label")
      || (triggerEl.querySelector(".overflow-item-label") ? triggerEl.querySelector(".overflow-item-label").textContent.trim() : "");
    const wrapper = document.createElement("div");
    wrapper.className = "theme-picker";
    triggerEl.parentNode.insertBefore(wrapper, triggerEl);
    wrapper.appendChild(triggerEl);

    triggerEl.classList.add("theme-trigger", "settings-trigger");
    triggerEl.setAttribute("type", "button");
    triggerEl.setAttribute("aria-haspopup", "dialog");
    triggerEl.setAttribute("aria-expanded", "false");
    triggerEl.setAttribute("aria-controls", "settingsModal");

    let dotEl = null;
    let labelEl = null;

    if (variant === "pill") {
      triggerEl.innerHTML =
        buildSettingsIconSvg() +
        `<span class="theme-trigger-label">设置</span>` +
        `<span class="theme-swatch-dot" aria-hidden="true"></span>`;
      dotEl = triggerEl.querySelector(".theme-swatch-dot");
      labelEl = triggerEl.querySelector(".theme-trigger-label");
    } else {
      triggerEl.innerHTML =
        buildSettingsIconSvg() +
        (overflowLabelText ? `<span class="overflow-item-label"></span>` : "") +
        `<span class="theme-swatch-dot theme-swatch-badge" aria-hidden="true"></span>`;
      dotEl = triggerEl.querySelector(".theme-swatch-dot");
      if (overflowLabelText) {
        const overflowSpan = triggerEl.querySelector(".overflow-item-label");
        if (overflowSpan) overflowSpan.textContent = overflowLabelText;
      }
    }

    triggerEl.addEventListener("click", e => {
      const inOpenOverflow = Boolean(wrapper.closest(".header-overflow-menu.is-open"));
      if (!inOpenOverflow) {
        e.stopPropagation();
      }
      if (settingsModal && settingsModal.dialog && settingsModal.dialog.open) {
        closeSettings(true);
      } else {
        openSettings(triggerEl);
      }
    });

    const record = { wrapper, trigger: triggerEl, dot: dotEl, label: labelEl };
    mountedPickers.push(record);
    syncPickerStates();
    return record;
  }

  function mountPickers() {
    document.querySelectorAll("[data-theme-picker]").forEach(el => mountPicker(el));
    syncPickerStates();
  }

  function closeMenus(scope, restoreFocus) {
    if (scope && typeof scope.contains === "function") {
      if (!settingsModal || !settingsModal.dialog || !scope.contains(settingsModal.dialog)) {
        return;
      }
    }
    closeSettings(Boolean(restoreFocus));
  }

  document.addEventListener("keydown", e => {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    if (!settingsModal || !settingsModal.dialog || !settingsModal.dialog.open) return;
    if (typeof settingsModal.dialog.showModal === "function") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    closeSettings(true);
  });

  window.addEventListener("storage", e => {
    if (e.key === STORAGE_KEY && e.newValue) {
      const latest = readStorage(STORAGE_KEY);
      const next = isValidPreference(latest) ? latest : e.newValue;
      if (isValidPreference(next) && next !== currentPreference) {
        setTheme(next, { persist: false, propagateCourses: false, source: "storage" });
      }
      return;
    }
    if (e.key === PREFS_STORAGE_KEY && e.newValue) {
      try {
        const raw = readStorage(PREFS_STORAGE_KEY) || e.newValue;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          setPrefs(parsed, {
            persist: false,
            propagateCourses: false,
            commit: true,
            source: "storage",
            updatedAt: Number(parsed.updatedAt) || Date.now(),
          });
        }
      } catch {}
    }
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountPickers, { once: true });
  } else {
    mountPickers();
  }

  window.MedicalQuizTheme = {
    STORAGE_KEY,
    PREFS_STORAGE_KEY,
    SYSTEM_THEME_ID,
    AUTO_NEXT_DELAY_MIN_MS,
    AUTO_NEXT_DELAY_MAX_MS,
    AUTO_NEXT_DELAY_STEP_MS,
    AUTO_NEXT_DELAY_DEFAULT_MS,
    THEMES: THEMES.slice(),
    normalizeTheme,
    normalizeThemePreference,
    resolveTheme,
    getThemeMeta,
    isDarkTheme,
    normalizeAutoNextDelayMs,
    formatAutoNextDelaySec,
    normalizeFontSize,
    normalizePrefs,
    getTheme: () => currentTheme,
    getThemePreference: () => currentPreference,
    setTheme,
    getPrefs: () => Object.assign({}, currentPrefs),
    getPrefsState: () => ({ prefs: Object.assign({}, currentPrefs), updatedAt: currentPrefsUpdatedAt }),
    setPrefs,
    mountPickers,
    openSettings,
    closeSettings,
    getSettingsContainer,
    closeMenus,
    setSyncStatus,
    refreshSyncFooter,
    onChange(fn) {
      if (typeof fn === "function") listeners.add(fn);
      return () => listeners.delete(fn);
    },
    onPrefsChange(fn) {
      if (typeof fn === "function") prefsListeners.add(fn);
      return () => prefsListeners.delete(fn);
    },
  };
})();
