/* Shared appearance theme runtime & accessible theme picker.
 * Loaded synchronously in <head> across all pages to apply the saved theme before first paint.
 * Zero build step, zero external dependencies, full file:// compatibility.
 */
(function () {
  "use strict";

  const STORAGE_KEY = "portal_theme";
  const SYSTEM_THEME_ID = "system";
  const COURSE_MEM_KEYS = [
    "biochem_quiz_memory_v1",
    "histology_quiz_memory_v1",
    "immunology_quiz_memory_v1",
    "mayuan_quiz_memory_v1",
    "anatomy_quiz_memory_v1",
  ];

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

  function propagateToCourseMemories(themeId) {
    const now = Date.now();
    for (let i = 0; i < COURSE_MEM_KEYS.length; i++) {
      const key = COURSE_MEM_KEYS[i];
      const raw = readStorage(key);
      if (!raw) continue;
      try {
        const mem = JSON.parse(raw);
        if (mem && mem.prefs && typeof mem.prefs === "object" && mem.prefs.theme !== themeId) {
          mem.prefs.theme = themeId;
          mem.prefsUpdatedAt = now;
          writeStorage(key, JSON.stringify(mem));
        }
      } catch {}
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

  let currentPreference = detectInitialPreference();
  let currentTheme = resolveTheme(currentPreference);
  const listeners = new Set();
  const mountedPickers = [];
  let settingsModal = null;
  let activeSettingsTrigger = null;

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

  // Apply synchronously before first paint to prevent theme flash.
  applyDomTheme(currentPreference);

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
      items,
    };
    syncPickerStates();
    return settingsModal;
  }

  function openSettings(triggerEl) {
    const modal = ensureSettingsModal();
    if (!modal) return;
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
    if (e.key !== STORAGE_KEY || !e.newValue) return;
    const latest = readStorage(STORAGE_KEY);
    const next = isValidPreference(latest) ? latest : e.newValue;
    if (isValidPreference(next) && next !== currentPreference) {
      setTheme(next, { persist: false, propagateCourses: false, source: "storage" });
    }
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountPickers, { once: true });
  } else {
    mountPickers();
  }

  window.MedicalQuizTheme = {
    STORAGE_KEY,
    SYSTEM_THEME_ID,
    THEMES: THEMES.slice(),
    normalizeTheme,
    normalizeThemePreference,
    resolveTheme,
    getThemeMeta,
    isDarkTheme,
    getTheme: () => currentTheme,
    getThemePreference: () => currentPreference,
    setTheme,
    mountPickers,
    openSettings,
    closeSettings,
    getSettingsContainer,
    closeMenus,
    onChange(fn) {
      if (typeof fn === "function") listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
})();
