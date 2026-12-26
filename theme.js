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
  let activeMenuCloser = null;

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

  function syncPickerStates() {
    const meta = getThemeMeta(currentTheme);
    const isSystem = currentPreference === SYSTEM_THEME_ID;
    const systemResolvedLabel = getResolvedSchemeLabel(resolveSystemTheme());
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
        p.label.textContent = isSystem ? "跟随系统" : meta.name;
      }
      if (p.trigger) {
        if (isSystem) {
          p.trigger.title = `切换外观主题（当前：跟随系统 · ${systemResolvedLabel}）`;
          p.trigger.setAttribute("aria-label", `切换外观主题，当前：跟随系统，${systemResolvedLabel}`);
        } else {
          p.trigger.title = `切换外观主题（当前：${meta.name}）`;
          p.trigger.setAttribute("aria-label", `切换外观主题，当前：${meta.name}`);
        }
      }
      if (p.systemDesc) {
        p.systemDesc.textContent = `自动切换 · 当前${systemResolvedLabel}`;
      }
      p.items.forEach(item => {
        const checked = item.dataset.themeId === currentPreference;
        item.setAttribute("aria-checked", checked ? "true" : "false");
        item.classList.toggle("is-active", checked);
      });
    });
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

  function mountPicker(triggerEl) {
    if (!triggerEl || triggerEl.dataset.themePickerMounted === "1") return null;
    triggerEl.dataset.themePickerMounted = "1";

    const variant = triggerEl.getAttribute("data-theme-picker") || "icon";
    const overflowLabelText = triggerEl.getAttribute("data-overflow-label")
      || (triggerEl.querySelector(".overflow-item-label") ? triggerEl.querySelector(".overflow-item-label").textContent.trim() : "");
    const wrapper = document.createElement("div");
    wrapper.className = "theme-picker";
    triggerEl.parentNode.insertBefore(wrapper, triggerEl);
    wrapper.appendChild(triggerEl);

    triggerEl.classList.add("theme-trigger");
    triggerEl.setAttribute("type", "button");
    triggerEl.setAttribute("aria-haspopup", "menu");
    triggerEl.setAttribute("aria-expanded", "false");

    let dotEl = null;
    let labelEl = null;

    if (variant === "pill") {
      triggerEl.innerHTML =
        `<span class="theme-swatch-dot" aria-hidden="true"></span>` +
        `<span class="theme-trigger-label"></span>` +
        `<svg class="theme-trigger-caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>`;
      dotEl = triggerEl.querySelector(".theme-swatch-dot");
      labelEl = triggerEl.querySelector(".theme-trigger-label");
    } else {
      triggerEl.innerHTML =
        `<svg class="theme-trigger-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
          `<circle cx="13.5" cy="6.5" r="0.8" fill="currentColor"/>` +
          `<circle cx="17.5" cy="10.5" r="0.8" fill="currentColor"/>` +
          `<circle cx="8.5" cy="7.5" r="0.8" fill="currentColor"/>` +
          `<circle cx="6.5" cy="12.5" r="0.8" fill="currentColor"/>` +
          `<path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.5-.67 1.5-1.5 0-.39-.15-.74-.39-1.01-.23-.26-.38-.61-.38-.99 0-.83.67-1.5 1.5-1.5H16c3.31 0 6-2.69 6-6 0-4.96-4.49-9-10-9z"/>` +
        `</svg>` +
        (overflowLabelText ? `<span class="overflow-item-label"></span>` : "") +
        `<span class="theme-swatch-dot theme-swatch-badge" aria-hidden="true"></span>`;
      dotEl = triggerEl.querySelector(".theme-swatch-dot");
      if (overflowLabelText) {
        const overflowSpan = triggerEl.querySelector(".overflow-item-label");
        if (overflowSpan) overflowSpan.textContent = overflowLabelText;
      }
    }

    const menuId = triggerEl.id ? `${triggerEl.id}Menu` : `themeMenu_${mountedPickers.length + 1}`;
    triggerEl.setAttribute("aria-controls", menuId);

    const menu = document.createElement("div");
    menu.id = menuId;
    menu.className = "theme-menu hidden";
    menu.inert = true;

    const head = document.createElement("div");
    head.id = `${menuId}Head`;
    head.className = "theme-menu-head";
    head.textContent = `外观主题 · ${THEMES.length} 种风格`;
    menu.appendChild(head);

    const menuList = document.createElement("div");
    menuList.className = "theme-menu-list";
    menuList.setAttribute("role", "menu");
    if (head && head.id) {
      menuList.setAttribute("aria-labelledby", head.id);
    } else {
      menuList.setAttribute("aria-label", "选择外观主题");
    }
    menu.appendChild(menuList);

    function selectTheme(themeId, { restoreFocus = true } = {}) {
      const next = setTheme(themeId, { source: "picker" });
      const meta = getThemeMeta(next);
      if (window.LiveAnnouncer && typeof window.LiveAnnouncer.announce === "function") {
        const msg = themeId === SYSTEM_THEME_ID
          ? `已切换至跟随系统主题（当前${getResolvedSchemeLabel(next)}）`
          : `已切换至${meta.name}主题`;
        window.LiveAnnouncer.announce(msg, "polite");
      }
      closeMenu(restoreFocus);
    }

    function buildCheckEl() {
      const check = document.createElement("span");
      check.className = "theme-option-check";
      check.setAttribute("aria-hidden", "true");
      check.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
      return check;
    }

    const systemBtn = document.createElement("button");
    systemBtn.type = "button";
    systemBtn.className = "theme-option theme-option--system";
    systemBtn.setAttribute("role", "menuitemradio");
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

    systemBtn.addEventListener("click", e => {
      const inOpenOverflow = Boolean(wrapper.closest(".header-overflow-menu.is-open"));
      if (!inOpenOverflow) {
        e.stopPropagation();
      }
      selectTheme(SYSTEM_THEME_ID, { restoreFocus: !inOpenOverflow });
    });
    menuList.appendChild(systemBtn);

    const divider = document.createElement("div");
    divider.className = "theme-menu-divider";
    divider.setAttribute("role", "separator");
    menuList.appendChild(divider);

    const manualItems = THEMES.map(theme => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "theme-option";
      btn.setAttribute("role", "menuitemradio");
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

      btn.addEventListener("click", e => {
        const inOpenOverflow = Boolean(wrapper.closest(".header-overflow-menu.is-open"));
        if (!inOpenOverflow) {
          e.stopPropagation();
        }
        selectTheme(theme.id, { restoreFocus: !inOpenOverflow });
      });

      menuList.appendChild(btn);
      return btn;
    });

    const items = [systemBtn].concat(manualItems);

    wrapper.appendChild(menu);

    let isOpen = false;
    let closeTransitionCleanup = null;
    let scrollCueRaf = 0;

    function prefersReducedMotion() {
      return Boolean(
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
      );
    }

    function cancelCloseTransition() {
      if (closeTransitionCleanup) {
        closeTransitionCleanup();
        closeTransitionCleanup = null;
      }
    }

    function updateScrollCue() {
      if (!isOpen) {
        menu.classList.remove("has-scroll-bottom");
        return;
      }
      const scrollHeight = Number(menuList.scrollHeight) || 0;
      const clientHeight = Number(menuList.clientHeight) || 0;
      const scrollTop = Number(menuList.scrollTop) || 0;
      const maxScroll = scrollHeight - clientHeight;
      const hasMoreBelow = maxScroll > 2 && scrollTop < maxScroll - 2;
      menu.classList.toggle("has-scroll-bottom", hasMoreBelow);
    }

    function scheduleScrollCue() {
      updateScrollCue();
      if (typeof requestAnimationFrame === "function") {
        if (scrollCueRaf && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(scrollCueRaf);
        }
        scrollCueRaf = requestAnimationFrame(() => {
          scrollCueRaf = 0;
          updateScrollCue();
        });
      }
    }

    menuList.addEventListener("scroll", updateScrollCue, { passive: true });

    function clampMenuPosition() {
      const setShiftX = val => {
        if (typeof menu.style.setProperty === "function") {
          menu.style.setProperty("--theme-menu-shift-x", val);
        }
      };
      setShiftX("0px");
      const pos = window.getComputedStyle(menu).position;
      if (pos !== "absolute" && pos !== "fixed") return;
      const rect = menu.getBoundingClientRect();
      const width = menu.offsetWidth || rect.width;
      const right = rect.right;
      const left = right - width;
      const pad = 8;
      let shiftX = 0;
      if (left < pad) {
        shiftX = pad - left;
      } else if (right > window.innerWidth - pad) {
        shiftX = (window.innerWidth - pad) - right;
      }
      if (shiftX !== 0) {
        setShiftX(`${Math.round(shiftX)}px`);
      }
    }

    function openMenu(focusTarget) {
      if (activeMenuCloser && activeMenuCloser !== closeMenu) {
        activeMenuCloser(false);
      }
      cancelCloseTransition();
      menu.classList.remove("is-closing", "is-entering");
      menu.inert = false;
      isOpen = true;
      const isStaticInline =
        typeof window !== "undefined" &&
        typeof window.getComputedStyle === "function" &&
        window.getComputedStyle(menu).position === "static";
      if (isStaticInline && !prefersReducedMotion()) {
        menu.classList.add("is-entering");
        menu.classList.remove("hidden");
        void menu.offsetWidth;
        menu.classList.remove("is-entering");
      } else {
        menu.classList.remove("hidden");
      }
      triggerEl.setAttribute("aria-expanded", "true");
      activeMenuCloser = closeMenu;
      menuList.scrollTop = 0;
      clampMenuPosition();

      if (focusTarget === "first") {
        items[0].focus();
      } else if (focusTarget === "last") {
        items[items.length - 1].focus();
      } else if (focusTarget === "active") {
        const active = items.find(i => i.dataset.themeId === currentPreference) || items[0];
        active.focus();
      }
      scheduleScrollCue();
    }

    function closeMenu(restoreFocus) {
      if (!isOpen) return;
      isOpen = false;
      cancelCloseTransition();
      menu.classList.remove("is-entering");
      menu.inert = true;
      if (scrollCueRaf && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(scrollCueRaf);
        scrollCueRaf = 0;
      }
      menu.classList.remove("has-scroll-bottom");
      triggerEl.setAttribute("aria-expanded", "false");
      if (activeMenuCloser === closeMenu) {
        activeMenuCloser = null;
      }
      if (prefersReducedMotion()) {
        menu.classList.remove("is-closing");
        menu.classList.add("hidden");
      } else {
        menu.classList.add("is-closing", "hidden");
        let finished = false;
        let timerId = null;
        const finish = () => {
          if (finished) return;
          finished = true;
          if (timerId !== null) {
            clearTimeout(timerId);
            timerId = null;
          }
          menu.removeEventListener("transitionend", onEnd);
          menu.classList.remove("is-closing");
          if (closeTransitionCleanup === finish) {
            closeTransitionCleanup = null;
          }
        };
        const onEnd = e => {
          if (e && e.target !== menu) return;
          finish();
        };
        closeTransitionCleanup = finish;
        menu.addEventListener("transitionend", onEnd);
        timerId = setTimeout(finish, 220);
        if (timerId && typeof timerId.unref === "function") timerId.unref();
      }
      if (restoreFocus) {
        triggerEl.focus();
      }
    }

    triggerEl.addEventListener("click", e => {
      e.stopPropagation();
      if (isOpen) {
        closeMenu(false);
      } else {
        openMenu(e.detail === 0 ? "active" : null);
      }
    });

    triggerEl.addEventListener("keydown", e => {
      if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        if (!isOpen) {
          openMenu(e.key === "ArrowDown" ? "first" : "active");
        } else if (e.key === "ArrowDown") {
          items[0].focus();
        } else {
          closeMenu(true);
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        openMenu("last");
      } else if (e.key === "Escape" && isOpen) {
        e.preventDefault();
        e.stopPropagation();
        closeMenu(true);
      }
    });

    function getColumnCount() {
      const style = typeof window.getComputedStyle === "function"
        ? window.getComputedStyle(menuList)
        : null;
      const raw = style && typeof style.gridTemplateColumns === "string"
        ? style.gridTemplateColumns.trim()
        : "";
      if (!raw || raw === "none") return 1;
      const tracks = raw.split(/\s+/).filter(Boolean).length;
      return tracks > 0 ? tracks : 1;
    }

    menu.addEventListener("keydown", e => {
      const idx = items.indexOf(document.activeElement);
      const len = items.length;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeMenu(true);
      } else if (e.key === "ArrowRight") {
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
          selectTheme(items[idx].dataset.themeId, { restoreFocus: true });
        }
      } else if (e.key === "Tab") {
        closeMenu(false);
      }
    });

    const record = { wrapper, trigger: triggerEl, dot: dotEl, label: labelEl, menu, menuList, items, systemDesc: systemDescEl, closeMenu };
    mountedPickers.push(record);
    syncPickerStates();
    return record;
  }

  function mountPickers() {
    document.querySelectorAll("[data-theme-picker]").forEach(el => mountPicker(el));
    syncPickerStates();
  }

  function closeMenus(scope, restoreFocus) {
    const container = scope && typeof scope.contains === "function" ? scope : null;
    mountedPickers.forEach(p => {
      if (!container || container.contains(p.wrapper)) {
        p.closeMenu(Boolean(restoreFocus));
      }
    });
  }

  document.addEventListener("click", e => {
    if (!activeMenuCloser) return;
    const hit = mountedPickers.some(p => p.wrapper.contains(e.target));
    if (!hit) activeMenuCloser(false);
  });

  document.addEventListener("keydown", e => {
    if (e.key !== "Escape" || e.defaultPrevented || !activeMenuCloser) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    activeMenuCloser(true);
  });

  window.addEventListener("resize", () => {
    if (activeMenuCloser) activeMenuCloser(false);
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
    closeMenus,
    onChange(fn) {
      if (typeof fn === "function") listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
})();
