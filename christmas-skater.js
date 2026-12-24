/* Festive Illustrated Christmas Ice-Skater Canvas Overlay (Google AI Studio-inspired).
 * Zero external dependencies, CSP-safe, full file:// compatibility, 5-theme aware.
 * Respects prefers-reduced-motion, pauses on document.hidden, and syncs across tabs.
 * Uses a 4-frame animated illustrated sprite sheet by default (with built-in "elf" preset
 * and window.MedicalQuizHoliday.setSprite hook), gracefully falling back to Canvas rendering.
 */
(function () {
  "use strict";

  const STORAGE_KEY = "medical_quiz_holiday_skater_v1";
  const DEFAULT_SPRITE_REL_PATH = "assets/christmas-skater-sheet.png";
  const ELF_SPRITE_REL_PATH = "assets/christmas-skater-elf.png";
  const DEFAULT_SPRITE_WIDTH = 78;
  const DEFAULT_SPRITE_HEIGHT = 78;
  const DEFAULT_SPRITE_ANCHOR_Y = 0.96;
  const MAX_TRAIL_POINTS = 220;
  const TRAIL_LIFETIME = 4.8;
  const MAX_SPARKLES = 72;
  const MAX_SNOWFLAKES_DESKTOP = 76;
  const MAX_SNOWFLAKES_MOBILE = 42;
  const SCARF_SEGMENTS = 8;
  const SCARF_SEG_LEN = 5.4;
  const SKATER_SCALE = 1.28;
  const FIXED_DT_CAP = 0.05;
  const MELT_IN_SPEED = 8.5;
  const REFREEZE_SPEED = 3.2;
  const MELT_PAD_PX = 2;

  const CARD_SELECTOR = [
    "[data-holiday-card]",
    ".portal-card",
    ".course-card",
    ".subject-card",
    ".stat-card",
    ".question-card",
    ".q-card",
    ".answer-panel",
    ".metric-box",
    ".analytics-panel",
    ".panel-card",
    ".exam-leave-card",
    ".home-ch-item",
    ".home-ch-row",
    ".home-part-panel",
    ".home-header",
    ".note-section",
    ".portal-shortcuts",
    ".admin-panel",
    ".admin-create-card",
    ".admin-auth-gate",
    ".admin-state-panel",
    ".admin-card",
    ".microscopy-panel",
    ".microscopy-figure",
    ".microscopy-card",
    ".specimen-card",
    ".sidebar-left",
    ".sidebar-right",
    ".sidebar-ai",
    ".modal-card",
    ".card",
    ".panel",
  ].join(", ");

  const SCRIPT_SRC = (function () {
    if (document.currentScript && document.currentScript.src) {
      return document.currentScript.src;
    }
    if (typeof document.querySelectorAll === "function") {
      const scripts = document.querySelectorAll('script[src*="christmas-skater.js"]');
      if (scripts && scripts.length > 0) {
        const last = scripts[scripts.length - 1];
        return (
          last.src ||
          (typeof last.getAttribute === "function" && last.getAttribute("src")) ||
          ""
        );
      }
    }
    return "";
  })();

  function resolveAssetUrl(relPath) {
    if (SCRIPT_SRC) {
      try {
        if (typeof URL === "function") {
          return new URL(relPath, SCRIPT_SRC).href;
        }
      } catch {}
      const base = SCRIPT_SRC.replace(/[^/]*$/, "");
      return base + relPath;
    }
    return relPath;
  }

  const PALETTES = {
    light: {
      scheme: "light",
      trail: "37, 99, 235",
      trailHighlight: "255, 255, 255",
      trailGlow: "147, 197, 253",
      trailAlpha: 0.34,
      snow: "56, 130, 214",
      snowGlow: "186, 224, 255",
      snowCore: "255, 255, 255",
      snowAlpha: 0.72,
      sparkle: "37, 99, 235",
      sparkleGold: "245, 158, 11",
      sparkleCore: "255, 255, 255",
      frostTop: "rgba(186, 228, 255, 0.36)",
      frostMid: "rgba(146, 206, 252, 0.42)",
      frostBottom: "rgba(118, 188, 248, 0.48)",
      frostEdge: "rgba(235, 248, 255, 0.56)",
      frostCrack: "rgba(255, 255, 255, 0.62)",
      frostCrackShadow: "rgba(37, 99, 235, 0.28)",
      meltRim: "rgba(255, 255, 255, 0.96)",
      meltRimGlow: "rgba(59, 130, 246, 0.45)",
      iceTop: "rgba(219, 241, 255, 0.42)",
      iceMid: "rgba(164, 214, 252, 0.52)",
      iceBottom: "rgba(118, 186, 248, 0.62)",
      iceRim: "rgba(255, 255, 255, 0.95)",
      iceRimStroke: "rgba(59, 130, 246, 0.52)",
      iceRimGlow: "rgba(147, 197, 253, 0.52)",
      iceSheen: "255, 255, 255",
      iceSheenAlpha: 0.34,
      iceScuff: "rgba(255, 255, 255, 0.48)",
      iceGlint: "rgba(255, 255, 255, 0.94)",
      reflectionAlpha: 0.28,
      shadow: "rgba(17, 34, 64, 0.2)",
      coat: "#1D4ED8",
      coatShade: "#1E3A8A",
      coatHighlight: "#60A5FA",
      belt: "#1E293B",
      gold: "#F59E0B",
      goldHighlight: "#FEF08A",
      pants: "#1E293B",
      hair: "#5C3A21",
      hairHighlight: "#8B5A2B",
      skin: "#FDE2C8",
      skinShade: "#F2C09B",
      hat: "#DC2626",
      hatShade: "#991B1B",
      hatHighlight: "#F87171",
      scarfMain: "#DC2626",
      scarfStripe: "#FEF3C7",
      fur: "#FFFFFF",
      furShade: "#E2E8F0",
      furStroke: "rgba(30, 58, 138, 0.3)",
      cheek: "rgba(244, 63, 94, 0.48)",
      eye: "#1F1610",
      eyeSparkle: "#FFFFFF",
      boot: "#1E293B",
      bootHighlight: "#475569",
      blade: "#64748B",
      bladeGlint: "#FFFFFF",
      mitten: "#DC2626",
      mittenShade: "#991B1B",
      outline: "#1E293B",
    },
    paper: {
      scheme: "light",
      trail: "40, 82, 132",
      trailHighlight: "255, 253, 248",
      trailGlow: "160, 196, 232",
      trailAlpha: 0.32,
      snow: "78, 114, 158",
      snowGlow: "194, 214, 236",
      snowCore: "255, 253, 248",
      snowAlpha: 0.68,
      sparkle: "40, 75, 122",
      sparkleGold: "217, 138, 22",
      sparkleCore: "255, 251, 240",
      frostTop: "rgba(196, 222, 246, 0.36)",
      frostMid: "rgba(156, 198, 234, 0.42)",
      frostBottom: "rgba(126, 174, 218, 0.48)",
      frostEdge: "rgba(242, 248, 255, 0.52)",
      frostCrack: "rgba(255, 253, 248, 0.58)",
      frostCrackShadow: "rgba(40, 82, 132, 0.28)",
      meltRim: "rgba(255, 253, 248, 0.95)",
      meltRimGlow: "rgba(56, 98, 148, 0.42)",
      iceTop: "rgba(214, 232, 248, 0.42)",
      iceMid: "rgba(166, 202, 234, 0.52)",
      iceBottom: "rgba(126, 174, 216, 0.6)",
      iceRim: "rgba(255, 253, 248, 0.94)",
      iceRimStroke: "rgba(56, 98, 148, 0.48)",
      iceRimGlow: "rgba(156, 194, 228, 0.48)",
      iceSheen: "255, 253, 248",
      iceSheenAlpha: 0.32,
      iceScuff: "rgba(255, 253, 248, 0.44)",
      iceGlint: "rgba(255, 253, 248, 0.92)",
      reflectionAlpha: 0.26,
      shadow: "rgba(38, 32, 25, 0.18)",
      coat: "#254D7F",
      coatShade: "#1A355B",
      coatHighlight: "#5582B8",
      belt: "#2C221A",
      gold: "#D98A16",
      goldHighlight: "#FDE68A",
      pants: "#2C2620",
      hair: "#52321C",
      hairHighlight: "#7E512E",
      skin: "#FBDCC0",
      skinShade: "#EBB891",
      hat: "#C82828",
      hatShade: "#931A1A",
      hatHighlight: "#EA5858",
      scarfMain: "#C82828",
      scarfStripe: "#FAF3E0",
      fur: "#FFFDF7",
      furShade: "#EAE2D3",
      furStroke: "rgba(44, 34, 26, 0.28)",
      cheek: "rgba(225, 68, 68, 0.44)",
      eye: "#24170E",
      eyeSparkle: "#FFFDF8",
      boot: "#362E26",
      bootHighlight: "#5A4E42",
      blade: "#6B7280",
      bladeGlint: "#FFFDF7",
      mitten: "#C82828",
      mittenShade: "#8F1A1A",
      outline: "#2C221A",
    },
    mint: {
      scheme: "light",
      trail: "15, 118, 110",
      trailHighlight: "240, 253, 250",
      trailGlow: "153, 246, 228",
      trailAlpha: 0.32,
      snow: "20, 132, 122",
      snowGlow: "167, 243, 228",
      snowCore: "255, 255, 255",
      snowAlpha: 0.68,
      sparkle: "13, 148, 136",
      sparkleGold: "245, 158, 11",
      sparkleCore: "255, 255, 255",
      frostTop: "rgba(182, 238, 236, 0.36)",
      frostMid: "rgba(136, 218, 218, 0.42)",
      frostBottom: "rgba(96, 196, 202, 0.48)",
      frostEdge: "rgba(236, 255, 252, 0.54)",
      frostCrack: "rgba(255, 255, 255, 0.6)",
      frostCrackShadow: "rgba(15, 118, 110, 0.28)",
      meltRim: "rgba(248, 255, 254, 0.96)",
      meltRimGlow: "rgba(20, 184, 166, 0.42)",
      iceTop: "rgba(198, 244, 242, 0.42)",
      iceMid: "rgba(142, 224, 222, 0.52)",
      iceBottom: "rgba(94, 198, 202, 0.6)",
      iceRim: "rgba(248, 255, 254, 0.95)",
      iceRimStroke: "rgba(15, 118, 110, 0.48)",
      iceRimGlow: "rgba(94, 234, 212, 0.48)",
      iceSheen: "248, 255, 254",
      iceSheenAlpha: 0.32,
      iceScuff: "rgba(255, 255, 255, 0.46)",
      iceGlint: "rgba(255, 255, 255, 0.92)",
      reflectionAlpha: 0.26,
      shadow: "rgba(18, 38, 32, 0.18)",
      coat: "#0F766E",
      coatShade: "#0B4F4A",
      coatHighlight: "#2DD4BF",
      belt: "#132F28",
      gold: "#F59E0B",
      goldHighlight: "#FEF08A",
      pants: "#163029",
      hair: "#59341E",
      hairHighlight: "#875332",
      skin: "#FDE2C8",
      skinShade: "#F0BE98",
      hat: "#DC2626",
      hatShade: "#991B1B",
      hatHighlight: "#F87171",
      scarfMain: "#DC2626",
      scarfStripe: "#ECFDF5",
      fur: "#FFFFFF",
      furShade: "#DCEAE6",
      furStroke: "rgba(14, 98, 84, 0.28)",
      cheek: "rgba(244, 63, 94, 0.45)",
      eye: "#16241E",
      eyeSparkle: "#FFFFFF",
      boot: "#18322B",
      bootHighlight: "#3A5F55",
      blade: "#5B7A71",
      bladeGlint: "#FFFFFF",
      mitten: "#DC2626",
      mittenShade: "#991B1B",
      outline: "#132F28",
    },
    dark: {
      scheme: "dark",
      trail: "186, 230, 253",
      trailHighlight: "255, 255, 255",
      trailGlow: "56, 189, 248",
      trailAlpha: 0.48,
      snow: "236, 246, 255",
      snowGlow: "147, 197, 253",
      snowCore: "255, 255, 255",
      snowAlpha: 0.9,
      sparkle: "147, 197, 253",
      sparkleGold: "251, 191, 36",
      sparkleCore: "255, 255, 255",
      frostTop: "rgba(154, 220, 255, 0.34)",
      frostMid: "rgba(96, 188, 250, 0.39)",
      frostBottom: "rgba(128, 208, 255, 0.45)",
      frostEdge: "rgba(218, 244, 255, 0.48)",
      frostCrack: "rgba(240, 250, 255, 0.64)",
      frostCrackShadow: "rgba(14, 116, 184, 0.42)",
      meltRim: "rgba(240, 250, 255, 0.98)",
      meltRimGlow: "rgba(56, 189, 248, 0.62)",
      iceTop: "rgba(168, 228, 255, 0.34)",
      iceMid: "rgba(94, 188, 252, 0.44)",
      iceBottom: "rgba(176, 234, 255, 0.54)",
      iceRim: "rgba(245, 252, 255, 0.98)",
      iceRimStroke: "rgba(125, 211, 252, 0.85)",
      iceRimGlow: "rgba(56, 189, 248, 0.6)",
      iceSheen: "238, 249, 255",
      iceSheenAlpha: 0.28,
      iceScuff: "rgba(238, 249, 255, 0.46)",
      iceGlint: "rgba(255, 255, 255, 0.98)",
      reflectionAlpha: 0.42,
      shadow: "rgba(0, 6, 18, 0.44)",
      coat: "#3B82F6",
      coatShade: "#1D4ED8",
      coatHighlight: "#93C5FD",
      belt: "#0F172A",
      gold: "#FBBF24",
      goldHighlight: "#FEF9C3",
      pants: "#334155",
      hair: "#784828",
      hairHighlight: "#A86B3E",
      skin: "#FDE0C6",
      skinShade: "#EFBA92",
      hat: "#EF4444",
      hatShade: "#B91C1C",
      hatHighlight: "#FCA5A5",
      scarfMain: "#F43F5E",
      scarfStripe: "#FEF9C3",
      fur: "#F8FAFC",
      furShade: "#CBD5E1",
      furStroke: "rgba(148, 163, 184, 0.45)",
      cheek: "rgba(251, 113, 133, 0.56)",
      eye: "#0F172A",
      eyeSparkle: "#FFFFFF",
      boot: "#475569",
      bootHighlight: "#94A3B8",
      blade: "#CBD5E1",
      bladeGlint: "#FFFFFF",
      mitten: "#EF4444",
      mittenShade: "#B91C1C",
      outline: "#0F172A",
    },
    midnight: {
      scheme: "dark",
      trail: "165, 232, 255",
      trailHighlight: "255, 255, 255",
      trailGlow: "56, 189, 248",
      trailAlpha: 0.52,
      snow: "224, 244, 255",
      snowGlow: "125, 211, 252",
      snowCore: "255, 255, 255",
      snowAlpha: 0.92,
      sparkle: "124, 196, 250",
      sparkleGold: "252, 211, 77",
      sparkleCore: "255, 255, 255",
      frostTop: "rgba(138, 214, 255, 0.35)",
      frostMid: "rgba(74, 178, 248, 0.41)",
      frostBottom: "rgba(116, 204, 255, 0.47)",
      frostEdge: "rgba(210, 242, 255, 0.5)",
      frostCrack: "rgba(238, 250, 255, 0.66)",
      frostCrackShadow: "rgba(8, 102, 172, 0.44)",
      meltRim: "rgba(240, 250, 255, 0.98)",
      meltRimGlow: "rgba(56, 189, 248, 0.66)",
      iceTop: "rgba(152, 222, 255, 0.36)",
      iceMid: "rgba(76, 180, 250, 0.46)",
      iceBottom: "rgba(160, 230, 255, 0.56)",
      iceRim: "rgba(245, 252, 255, 0.98)",
      iceRimStroke: "rgba(125, 211, 252, 0.88)",
      iceRimGlow: "rgba(56, 189, 248, 0.64)",
      iceSheen: "236, 249, 255",
      iceSheenAlpha: 0.3,
      iceScuff: "rgba(232, 248, 255, 0.48)",
      iceGlint: "rgba(255, 255, 255, 0.98)",
      reflectionAlpha: 0.44,
      shadow: "rgba(3, 10, 22, 0.5)",
      coat: "#38BDF8",
      coatShade: "#0284C7",
      coatHighlight: "#BAE6FD",
      belt: "#0C1E35",
      gold: "#FCD34D",
      goldHighlight: "#FEF9C3",
      pants: "#274163",
      hair: "#7C4B2A",
      hairHighlight: "#AD7043",
      skin: "#FDE0C6",
      skinShade: "#EFBA92",
      hat: "#F04438",
      hatShade: "#B42318",
      hatHighlight: "#FDA29B",
      scarfMain: "#F04438",
      scarfStripe: "#E0F2FE",
      fur: "#F0F9FF",
      furShade: "#BAE6FD",
      furStroke: "rgba(124, 196, 250, 0.45)",
      cheek: "rgba(251, 113, 133, 0.56)",
      eye: "#08192C",
      eyeSparkle: "#FFFFFF",
      boot: "#3B597E",
      bootHighlight: "#7CA4D4",
      blade: "#BAE6FD",
      bladeGlint: "#FFFFFF",
      mitten: "#F04438",
      mittenShade: "#B42318",
      outline: "#08192C",
    },
  };

  function getPalette(themeId) {
    if (typeof themeId === "string" && PALETTES[themeId]) {
      return PALETTES[themeId];
    }
    return PALETTES.dark;
  }

  function detectActiveTheme() {
    if (window.MedicalQuizTheme && typeof window.MedicalQuizTheme.getTheme === "function") {
      return window.MedicalQuizTheme.getTheme();
    }
    const attr = document.documentElement && document.documentElement.getAttribute("data-theme");
    return attr && PALETTES[attr] ? attr : "dark";
  }

  function readStorage(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function writeStorage(key, val) {
    try {
      window.localStorage.setItem(key, val);
    } catch {}
  }

  function prefersReducedMotion() {
    try {
      return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    } catch {
      return false;
    }
  }

  function resolveInitialEnabled() {
    const saved = readStorage(STORAGE_KEY);
    if (saved === "on") return true;
    if (saved === "off") return false;
    return !prefersReducedMotion();
  }

  function clamp(val, min, max) {
    return val < min ? min : val > max ? max : val;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function normalizeAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function randRange(min, max) {
    return min + Math.random() * (max - min);
  }

  function drawRoundedRect(context, x, y, w, h, r) {
    const rad = Math.min(r, w * 0.5, h * 0.5);
    context.beginPath();
    context.moveTo(x + rad, y);
    context.lineTo(x + w - rad, y);
    context.quadraticCurveTo(x + w, y, x + w, y + rad);
    context.lineTo(x + w, y + h - rad);
    context.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    context.lineTo(x + rad, y + h);
    context.quadraticCurveTo(x, y + h, x, y + h - rad);
    context.lineTo(x, y + rad);
    context.quadraticCurveTo(x, y, x + rad, y);
    context.closePath();
  }

  // Runtime state
  let activeTheme = detectActiveTheme();
  let palette = getPalette(activeTheme);
  let enabled = resolveInitialEnabled();
  let destroyed = false;
  let rafId = null;
  let lastTs = 0;
  let viewW = Math.max(320, window.innerWidth || 1024);
  let viewH = Math.max(320, window.innerHeight || 768);
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

  let canvas = null;
  let ctx = null;
  const toggleButtons = [];
  let unsubscribeTheme = null;
  let resizeTimer = null;

  // Animated sprite / sprite-sheet state (gracefully falls back to Canvas-illustrated skater)
  const customSprite = {
    url: null,
    image: null,
    loaded: false,
    failed: false,
    token: 0,
    frames: 1,
    width: DEFAULT_SPRITE_WIDTH,
    height: DEFAULT_SPRITE_HEIGHT,
    anchorY: DEFAULT_SPRITE_ANCHOR_Y,
  };

  function getSprite() {
    return {
      url: customSprite.url,
      loaded: customSprite.loaded,
      failed: customSprite.failed,
      frames: customSprite.frames,
    };
  }

  function setSprite(url, options) {
    customSprite.token += 1;
    const myToken = customSprite.token;
    const opts = options || {};

    if (typeof url !== "string" || !url.trim()) {
      customSprite.url = null;
      customSprite.image = null;
      customSprite.loaded = false;
      customSprite.failed = false;
      customSprite.frames = 1;
      return getSprite();
    }

    const raw = url.trim();
    let nextUrl = raw;
    let defaultFrames = 1;
    let defaultWidth = DEFAULT_SPRITE_WIDTH;
    let defaultHeight = DEFAULT_SPRITE_HEIGHT;
    let defaultAnchorY = DEFAULT_SPRITE_ANCHOR_Y;

    if (raw === "default" || raw === "sheet") {
      nextUrl = resolveAssetUrl(DEFAULT_SPRITE_REL_PATH);
      defaultFrames = 4;
    } else if (raw === "elf") {
      nextUrl = resolveAssetUrl(ELF_SPRITE_REL_PATH);
      defaultFrames = 1;
    }

    customSprite.url = nextUrl;
    customSprite.image = null;
    customSprite.loaded = false;
    customSprite.failed = false;
    customSprite.frames =
      typeof opts.frames === "number" && opts.frames >= 1
        ? Math.floor(opts.frames)
        : defaultFrames;
    customSprite.width =
      typeof opts.width === "number" && opts.width > 0 ? opts.width : defaultWidth;
    customSprite.height =
      typeof opts.height === "number" && opts.height > 0 ? opts.height : defaultHeight;
    customSprite.anchorY =
      typeof opts.anchorY === "number" ? clamp(opts.anchorY, 0.5, 1.05) : defaultAnchorY;

    const ImageCtor = typeof window.Image === "function"
      ? window.Image
      : (typeof Image === "function" ? Image : null);

    if (!ImageCtor) {
      customSprite.failed = true;
      return getSprite();
    }

    const img = new ImageCtor();
    customSprite.image = img;

    img.onload = function () {
      if (destroyed || customSprite.token !== myToken) return;
      const w = img.naturalWidth || img.width || 0;
      const h = img.naturalHeight || img.height || 0;
      if (w > 0 && h > 0) {
        customSprite.loaded = true;
        customSprite.failed = false;
      } else {
        customSprite.loaded = false;
        customSprite.failed = true;
      }
    };

    img.onerror = function () {
      if (destroyed || customSprite.token !== myToken) return;
      customSprite.loaded = false;
      customSprite.failed = true;
    };

    img.src = nextUrl;
    return getSprite();
  }

  // Pointer passive tracking
  const pointer = {
    x: 0,
    y: 0,
    active: false,
    lastMoveTime: 0,
  };

  // Interactive card hover/focus/tap melt tracking
  let hoveredCardEl = null;
  let focusedCardEl = null;
  let tappedCardEl = null;
  const meltedCards = new Map();

  function easeOutCubic(t) {
    const inv = 1 - clamp(t, 0, 1);
    return 1 - inv * inv * inv;
  }

  function resolveCardElement(node) {
    if (!node) return null;
    let el = node;
    if (el.nodeType === 3) {
      el = el.parentElement || el.parentNode;
    }
    if (!el || typeof el.closest !== "function") return null;
    try {
      return el.closest(CARD_SELECTOR);
    } catch {
      return null;
    }
  }

  function resolveCardFromEvent(e) {
    if (!e) return null;
    const direct = resolveCardElement(e.target);
    if (direct) return direct;
    if (
      typeof e.clientX === "number" &&
      typeof e.clientY === "number" &&
      typeof document.elementFromPoint === "function"
    ) {
      try {
        return resolveCardElement(document.elementFromPoint(e.clientX, e.clientY));
      } catch {
        return null;
      }
    }
    return null;
  }

  function measureCardRect(el) {
    if (!el || typeof el.getBoundingClientRect !== "function") return null;
    const rect = el.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    let radius = 12;
    if (typeof window.getComputedStyle === "function") {
      try {
        const cs = window.getComputedStyle(el);
        const parsed = cs && cs.borderRadius ? parseFloat(cs.borderRadius) : NaN;
        if (Number.isFinite(parsed) && parsed >= 0) {
          radius = parsed;
        }
      } catch {}
    }
    return {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
      radius: clamp(radius, 0, Math.min(rect.width, rect.height) * 0.5),
    };
  }

  function setCardMeltedAttr(el, melted) {
    if (!el || typeof el.setAttribute !== "function") return;
    try {
      if (melted) {
        el.setAttribute("data-holiday-melted", "true");
      } else if (typeof el.removeAttribute === "function") {
        el.removeAttribute("data-holiday-melted");
      } else {
        el.setAttribute("data-holiday-melted", "false");
      }
    } catch {}
  }

  function isElementConnected(el) {
    if (!el) return false;
    if (typeof el.isConnected === "boolean") return el.isConnected;
    return true;
  }

  function syncActiveCardTargets() {
    if (hoveredCardEl && !isElementConnected(hoveredCardEl)) {
      hoveredCardEl = null;
      if (pointer.active && typeof document.elementFromPoint === "function") {
        try {
          hoveredCardEl = resolveCardElement(document.elementFromPoint(pointer.x, pointer.y));
        } catch {
          hoveredCardEl = null;
        }
      }
    }
    if (focusedCardEl && !isElementConnected(focusedCardEl)) focusedCardEl = null;
    if (tappedCardEl && !isElementConnected(tappedCardEl)) tappedCardEl = null;

    const activeSet = new Set();
    if (hoveredCardEl) activeSet.add(hoveredCardEl);
    if (focusedCardEl) activeSet.add(focusedCardEl);
    if (tappedCardEl) activeSet.add(tappedCardEl);

    meltedCards.forEach(function (entry, el) {
      entry.target = activeSet.has(el) ? 1 : 0;
    });

    activeSet.forEach(function (el) {
      if (!meltedCards.has(el)) {
        const rect = measureCardRect(el);
        if (rect) {
          meltedCards.set(el, {
            el,
            progress: 0,
            target: 1,
            rect,
          });
        }
      }
    });
  }

  function refreshMeltedCardRects() {
    meltedCards.forEach(function (entry, el) {
      if (!isElementConnected(el)) {
        setCardMeltedAttr(el, false);
        meltedCards.delete(el);
        return;
      }
      const nextRect = measureCardRect(el);
      if (nextRect) {
        entry.rect = nextRect;
      }
    });
  }

  function updateCardMelts(dt) {
    syncActiveCardTargets();
    if (meltedCards.size === 0) return;

    meltedCards.forEach(function (entry, el) {
      if (!isElementConnected(el)) {
        setCardMeltedAttr(el, false);
        meltedCards.delete(el);
        return;
      }
      const nextRect = measureCardRect(el);
      if (nextRect) {
        entry.rect = nextRect;
      }
      if (entry.target > entry.progress) {
        entry.progress = Math.min(1, entry.progress + dt * MELT_IN_SPEED);
      } else if (entry.target < entry.progress) {
        entry.progress = Math.max(0, entry.progress - dt * REFREEZE_SPEED);
      }

      const isVisiblyMelted = entry.progress > 0.15;
      if (entry.attrMelted !== isVisiblyMelted) {
        entry.attrMelted = isVisiblyMelted;
        setCardMeltedAttr(el, isVisiblyMelted);
      }

      if (entry.target === 0 && entry.progress <= 0.004) {
        setCardMeltedAttr(el, false);
        meltedCards.delete(el);
      }
    });
  }

  function clearAllCardMelts() {
    meltedCards.forEach(function (_, el) {
      setCardMeltedAttr(el, false);
    });
    meltedCards.clear();
    hoveredCardEl = null;
    focusedCardEl = null;
    tappedCardEl = null;
  }

  function getMeltedCardsSnapshot() {
    const out = [];
    meltedCards.forEach(function (entry) {
      out.push({
        left: entry.rect.left,
        top: entry.rect.top,
        width: entry.rect.width,
        height: entry.rect.height,
        radius: entry.rect.radius,
        progress: Number(entry.progress.toFixed(3)),
        target: entry.target,
      });
    });
    return out;
  }

  function getRinkMetrics() {
    const height = Math.round(clamp(viewH * 0.27, 148, 244));
    const top = Math.max(120, viewH - height);
    const arch = clamp(viewW * 0.011, 6, 14);
    const skateMinY = top + clamp(height * 0.18, 24, 42);
    const skateMaxY = viewH - clamp(height * 0.12, 18, 30);
    return {
      top,
      bottom: viewH,
      height: viewH - top,
      arch,
      skateMinY,
      skateMaxY,
    };
  }

  function getSkaterDepthScale(y) {
    const rink = getRinkMetrics();
    const span = Math.max(1, rink.skateMaxY - rink.skateMinY);
    const t = clamp((y - rink.skateMinY) / span, 0, 1);
    return lerp(0.84, 1.12, t);
  }

  // Skater physical state (glides across the lower icy skating rink plane)
  const initialRink = getRinkMetrics();
  const skater = {
    x: viewW * 0.24,
    y: lerp(initialRink.skateMinY, initialRink.skateMaxY, 0.54),
    heading: -0.14,
    speed: 102,
    targetSpeed: 112,
    turnRate: 0,
    bankAngle: 0,
    facingBlend: 1,
    stridePhase: 0,
    hopHeight: 0,
    twirlTimer: 0,
    twirlDuration: 0.78,
    twirlDir: 1,
    stopTimer: 0,
    stopPauseTimer: 0,
    blinkTimer: 2.8,
    isBlinking: false,
    // Choreography
    mode: "sweep", // "sweep" | "figure8" | "carve_stop"
    modeTimer: 5.5,
    waypointX: viewW * 0.76,
    waypointY: lerp(initialRink.skateMinY, initialRink.skateMaxY, 0.42),
    fig8CenterX: viewW * 0.5,
    fig8CenterY: lerp(initialRink.skateMinY, initialRink.skateMaxY, 0.5),
    fig8Phase: 0,
    fig8RadiusX: Math.min(viewW * 0.3, 300),
    fig8RadiusY: Math.max(24, (initialRink.skateMaxY - initialRink.skateMinY) * 0.38),
    // Springy hat pom-pom offset (local space relative to skater head)
    pomX: -10.5,
    pomY: -39.2,
    pomVx: 0,
    pomVy: 0,
    // Trail spacing
    lastTrailX: 0,
    lastTrailY: 0,
    trailBreak: true,
    // Scarf world-space nodes
    scarf: [],
  };

  const trails = [];
  const sparkles = [];
  const snowflakes = [];

  function initScarf() {
    skater.scarf.length = 0;
    for (let i = 0; i < SCARF_SEGMENTS; i += 1) {
      skater.scarf.push({
        x: skater.x - i * SCARF_SEG_LEN,
        y: skater.y - 22.5 * SKATER_SCALE + i * 0.7,
      });
    }
  }

  function pickWaypoint() {
    const rink = getRinkMetrics();
    const padX = clamp(viewW * 0.09, 44, 110);
    const minY = rink.skateMinY;
    const maxY = Math.max(minY + 12, rink.skateMaxY);
    let nx = randRange(padX, Math.max(padX + 20, viewW - padX));
    let ny = randRange(minY, maxY);
    // Prefer a point reasonably far horizontally for sweeping ice-rink glides
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const dx = nx - skater.x;
      const dy = ny - skater.y;
      if (dx * dx + dy * dy > 210 * 210) break;
      nx = randRange(padX, Math.max(padX + 20, viewW - padX));
      ny = randRange(minY, maxY);
    }
    skater.waypointX = nx;
    skater.waypointY = ny;
  }

  function createSnowflake(randomY) {
    const roll = Math.random();
    const layer = roll < 0.22 ? 2 : roll < 0.58 ? 1 : 0;
    const depth = layer === 2 ? 1.0 : layer === 1 ? 0.66 : 0.4;
    return {
      x: Math.random() * viewW,
      y: randomY ? Math.random() * viewH : -randRange(8, 38),
      layer,
      depth,
      radius:
        layer === 2
          ? randRange(4.4, 7.0)
          : layer === 1
            ? randRange(2.4, 3.9)
            : randRange(1.4, 2.3),
      vy:
        layer === 2
          ? randRange(40, 64)
          : layer === 1
            ? randRange(26, 44)
            : randRange(15, 28),
      driftAmp: randRange(10, 28) * depth,
      driftFreq: randRange(0.45, 1.35),
      phase: Math.random() * Math.PI * 2,
      rot: Math.random() * Math.PI * 2,
      rotSpeed: randRange(-0.9, 0.9),
      alphaScale: randRange(0.62, 1.0),
    };
  }

  function syncSnowflakeCount() {
    const target = viewW < 640 ? MAX_SNOWFLAKES_MOBILE : MAX_SNOWFLAKES_DESKTOP;
    while (snowflakes.length < target) {
      snowflakes.push(createSnowflake(true));
    }
    if (snowflakes.length > target) {
      snowflakes.length = target;
    }
  }

  function emitIceSpray(x, y, dirAngle, count, boost, goldRatio) {
    const speedBoost = boost || 1;
    const festiveGold = goldRatio || 0;
    for (let i = 0; i < count; i += 1) {
      if (sparkles.length >= MAX_SPARKLES) {
        sparkles.shift();
      }
      const spread = dirAngle + randRange(-0.92, 0.92);
      const spd = randRange(30, 92) * speedBoost;
      sparkles.push({
        x: x + randRange(-4, 4),
        y: y + randRange(-3, 2),
        vx: Math.cos(spread) * spd,
        vy: Math.sin(spread) * spd - randRange(12, 36) * speedBoost,
        life: 0,
        maxLife: randRange(0.38, 0.85),
        size: randRange(1.8, 3.8),
        isStar: Math.random() < (festiveGold > 0 ? 0.72 : 0.5),
        isGold: Math.random() < festiveGold,
        rot: Math.random() * Math.PI,
      });
    }
  }

  function triggerTwirl(dir) {
    if (skater.twirlTimer > 0) return;
    skater.twirlTimer = skater.twirlDuration;
    skater.twirlDir = dir || (Math.random() < 0.5 ? 1 : -1);
    skater.stopTimer = 0;
    skater.stopPauseTimer = 0;
    skater.trailBreak = true;
    emitIceSpray(skater.x, skater.y - 12, skater.heading + Math.PI, 14, 1.25, 0.55);
  }

  function chooseNextChoreography() {
    const rink = getRinkMetrics();
    const rinkMidY = (rink.skateMinY + rink.skateMaxY) * 0.5;
    const rinkSpanY = Math.max(24, rink.skateMaxY - rink.skateMinY);
    const roll = Math.random();
    if (roll < 0.52) {
      skater.mode = "sweep";
      skater.modeTimer = randRange(5.5, 9.0);
      pickWaypoint();
    } else if (roll < 0.82) {
      skater.mode = "figure8";
      skater.modeTimer = randRange(6.5, 9.5);
      skater.fig8CenterX = clamp(skater.x + randRange(-120, 120), viewW * 0.24, viewW * 0.76);
      skater.fig8CenterY = clamp(
        rinkMidY + randRange(-rinkSpanY * 0.14, rinkSpanY * 0.14),
        rink.skateMinY + rinkSpanY * 0.28,
        rink.skateMaxY - rinkSpanY * 0.28,
      );
      skater.fig8RadiusX = clamp(viewW * 0.24, 110, 280);
      skater.fig8RadiusY = clamp(rinkSpanY * 0.4, 22, 62);
      skater.fig8Phase = Math.atan2(skater.y - skater.fig8CenterY, skater.x - skater.fig8CenterX);
    } else {
      skater.mode = "carve_stop";
      skater.stopTimer = 0.72;
      skater.stopPauseTimer = 0.55;
      skater.modeTimer = 1.6;
    }
  }

  function updateSkater(dt, nowMs) {
    // Blink animation
    skater.blinkTimer -= dt;
    if (skater.blinkTimer <= 0) {
      if (skater.isBlinking) {
        skater.isBlinking = false;
        skater.blinkTimer = randRange(2.4, 5.2);
      } else {
        skater.isBlinking = true;
        skater.blinkTimer = 0.13;
      }
    }

    // Check pointer engagement (polite orbit when moving recently)
    const pointerEngaged = pointer.active && (nowMs - pointer.lastMoveTime) < 2800;

    let desiredHeading = skater.heading;
    let desiredSpeed = 104;
    let maxTurnRate = 2.6;
    let carvingNow = false;

    if (skater.stopTimer > 0) {
      // Hockey stop carve
      skater.stopTimer = Math.max(0, skater.stopTimer - dt);
      desiredSpeed = 6;
      skater.turnRate = lerp(skater.turnRate, (skater.facingBlend >= 0 ? 1 : -1) * 3.8, dt * 8);
      skater.heading = normalizeAngle(skater.heading + skater.turnRate * dt * 0.55);
      skater.speed = lerp(skater.speed, desiredSpeed, dt * 4.5);
      carvingNow = skater.speed > 26;
      if (carvingNow && Math.random() < dt * 28) {
        emitIceSpray(skater.x, skater.y, skater.heading + Math.PI * 0.65, 2, 1.0);
      }
    } else if (skater.stopPauseTimer > 0) {
      // Cheerful brief pause after hockey stop before pushing off
      skater.stopPauseTimer = Math.max(0, skater.stopPauseTimer - dt);
      skater.speed = lerp(skater.speed, 0, dt * 7);
      skater.turnRate = lerp(skater.turnRate, 0, dt * 6);
      if (skater.stopPauseTimer <= 0) {
        skater.mode = "sweep";
        skater.modeTimer = randRange(5.5, 8.5);
        pickWaypoint();
        skater.speed = 64;
        emitIceSpray(skater.x, skater.y, skater.heading + Math.PI, 5, 0.85);
      }
    } else {
      skater.modeTimer -= dt;

      let targetX = skater.waypointX;
      let targetY = skater.waypointY;

      const rink = getRinkMetrics();
      if (pointerEngaged) {
        // Gently follow pointer along the ice rink plane without leaving the ice
        const clampedPointerY = clamp(pointer.y, rink.skateMinY + 6, rink.skateMaxY - 6);
        const dx = pointer.x - skater.x;
        const dy = clampedPointerY - skater.y;
        const dist = Math.hypot(dx, dy);
        const orbitRadius = 104;
        if (dist < orbitRadius) {
          const angleFromPointer = Math.atan2(skater.y - clampedPointerY, skater.x - pointer.x);
          targetX = pointer.x + Math.cos(angleFromPointer + 0.72) * orbitRadius;
          targetY = clamp(
            clampedPointerY + Math.sin(angleFromPointer + 0.72) * (orbitRadius * 0.45),
            rink.skateMinY,
            rink.skateMaxY,
          );
          desiredSpeed = 96;
        } else {
          targetX = pointer.x;
          targetY = clampedPointerY;
          desiredSpeed = clamp(88 + dist * 0.14, 96, 156);
        }
        maxTurnRate = 3.1;
      } else if (skater.mode === "figure8") {
        skater.fig8Phase += dt * 0.85;
        targetX = skater.fig8CenterX + Math.sin(skater.fig8Phase) * skater.fig8RadiusX;
        targetY = clamp(
          skater.fig8CenterY + Math.sin(skater.fig8Phase * 2) * skater.fig8RadiusY * 0.75,
          rink.skateMinY,
          rink.skateMaxY,
        );
        desiredSpeed = 112;
        maxTurnRate = 3.0;
        if (skater.modeTimer <= 0) {
          chooseNextChoreography();
        }
      } else {
        // Sweeping arc toward waypoint across the ice rink
        const distToWp = Math.hypot(skater.waypointX - skater.x, skater.waypointY - skater.y);
        if (distToWp < 74) {
          if (Math.random() < 0.26 && skater.twirlTimer <= 0) {
            triggerTwirl();
          }
          pickWaypoint();
        }
        if (skater.modeTimer <= 0) {
          chooseNextChoreography();
        }
        desiredSpeed = 108 + Math.sin(skater.stridePhase * 2) * 14;
      }

      // Soft boundary steering so skater stays gracefully within the ice rink plane
      const marginX = 52;
      const minY = rink.skateMinY + 6;
      const maxY = rink.skateMaxY - 6;
      let steerX = targetX - skater.x;
      let steerY = targetY - skater.y;
      if (skater.x < marginX) steerX += (marginX - skater.x) * 3.6;
      if (skater.x > viewW - marginX) steerX -= (skater.x - (viewW - marginX)) * 3.6;
      if (skater.y < minY) steerY += (minY - skater.y) * 5.2;
      if (skater.y > maxY) steerY -= (skater.y - maxY) * 5.2;

      desiredHeading = Math.atan2(steerY, steerX);
      const angleDiff = normalizeAngle(desiredHeading - skater.heading);
      const desiredTurn = clamp(angleDiff * 2.5, -maxTurnRate, maxTurnRate);

      skater.turnRate = lerp(skater.turnRate, desiredTurn, dt * 5.2);
      skater.heading = normalizeAngle(skater.heading + skater.turnRate * dt);

      // Push-off stride cadence gives subtle natural acceleration surges
      const pushPulse = Math.max(0, Math.sin(skater.stridePhase * 2)) * 12;
      const curveDrag = Math.abs(skater.turnRate) * 7.5;
      skater.targetSpeed = clamp(desiredSpeed + pushPulse - curveDrag, 68, 158);
      skater.speed = lerp(skater.speed, skater.targetSpeed, dt * 2.8);

      carvingNow = Math.abs(skater.turnRate) > 1.3 && skater.speed > 72;
      if (carvingNow && Math.random() < dt * 20) {
        const sprayDir = skater.heading + Math.PI + (skater.turnRate > 0 ? -0.55 : 0.55);
        emitIceSpray(skater.x, skater.y, sprayDir, 2, 0.9);
      }
    }

    // Advance position
    skater.x += Math.cos(skater.heading) * skater.speed * dt;
    skater.y += Math.sin(skater.heading) * skater.speed * dt;

    // Hard safety clamp to the ice rink plane
    const clampRink = getRinkMetrics();
    skater.x = clamp(skater.x, 22, viewW - 22);
    skater.y = clamp(skater.y, clampRink.skateMinY, clampRink.skateMaxY);

    // Advance stride phase proportionally to speed
    if (skater.speed > 10 && skater.twirlTimer <= 0) {
      skater.stridePhase += dt * (2.6 + skater.speed * 0.028);
    }

    // Twirl / playful hop state
    if (skater.twirlTimer > 0) {
      skater.twirlTimer = Math.max(0, skater.twirlTimer - dt);
      const progress = 1 - skater.twirlTimer / skater.twirlDuration;
      skater.hopHeight = Math.sin(progress * Math.PI) * 14;
      if (skater.twirlTimer === 0) {
        skater.hopHeight = 0;
        skater.trailBreak = true;
        emitIceSpray(skater.x, skater.y, skater.heading + Math.PI, 6, 0.75);
      }
    } else {
      skater.hopHeight = 0;
    }

    // Smooth facing direction & body lean proportional to turn curvature
    const rawFacing = Math.cos(skater.heading) >= 0 ? 1 : -1;
    skater.facingBlend = lerp(skater.facingBlend, rawFacing, dt * 7.5);
    const targetBank = clamp(skater.turnRate * (skater.speed / 120) * 0.22, -0.34, 0.34);
    skater.bankAngle = lerp(skater.bankAngle, targetBank, dt * 6.5);

    // Springy pom-pom physics (local space relative to skater head)
    const dirSign = skater.facingBlend >= 0 ? 1 : -1;
    const speedFactor = clamp(skater.speed / 135, 0, 1);
    const restPomX = -dirSign * (10.2 + speedFactor * 2.2) - skater.bankAngle * 11;
    const restPomY = -39.0 + Math.abs(skater.bankAngle) * 3.4 + (skater.hopHeight > 0 ? 4.2 : 0);
    const springK = 56;
    const damping = 5.8;
    skater.pomVx += ((restPomX - skater.pomX) * springK - skater.pomVx * damping) * dt;
    skater.pomVy += ((restPomY - skater.pomY) * springK - skater.pomVy * damping) * dt;
    skater.pomX += skater.pomVx * dt;
    skater.pomY += skater.pomVy * dt;

    // Update multi-segment scarf chain in world space (anchored at skater neck)
    const scarfLocalX = -dirSign * 2.4 * SKATER_SCALE;
    const scarfLocalY = -22.2 * SKATER_SCALE;
    const forwardTilt = dirSign * speedFactor * 0.12;
    const totalLean = skater.bankAngle + forwardTilt;
    const cosBank = Math.cos(totalLean);
    const sinBank = Math.sin(totalLean);
    const neckX = skater.x + scarfLocalX * cosBank - scarfLocalY * sinBank;
    const neckY = skater.y - skater.hopHeight + scarfLocalX * sinBank + scarfLocalY * cosBank;
    if (skater.scarf.length !== SCARF_SEGMENTS) {
      initScarf();
    }
    skater.scarf[0].x = neckX;
    skater.scarf[0].y = neckY;
    const flutterTime = nowMs * 0.0095;
    for (let i = 1; i < skater.scarf.length; i += 1) {
      const prev = skater.scarf[i - 1];
      const curr = skater.scarf[i];
      // Lively wind trailing opposite to heading + rippling wave flutter
      const windX = -Math.cos(skater.heading) * (20 + skater.speed * 0.2) * dt;
      const windY = (
        -Math.sin(skater.heading) * (12 + skater.speed * 0.14) +
        Math.sin(flutterTime + i * 0.85) * (16 + i * 2.2)
      ) * dt;
      curr.x += windX;
      curr.y += windY;

      const dx = curr.x - prev.x;
      const dy = curr.y - prev.y;
      const dist = Math.hypot(dx, dy) || 0.001;
      curr.x = prev.x + (dx / dist) * SCARF_SEG_LEN;
      curr.y = prev.y + (dy / dist) * SCARF_SEG_LEN;
    }

    // Record dual-blade ice trail points when blades are on the ice
    if (skater.hopHeight < 1.5 && skater.speed > 14) {
      const moved = Math.hypot(skater.x - skater.lastTrailX, skater.y - skater.lastTrailY);
      if (skater.trailBreak || moved >= 4.2) {
        const perpX = -Math.sin(skater.heading);
        const perpY = Math.cos(skater.heading);
        const stance = (3.5 + Math.abs(Math.sin(skater.stridePhase)) * 1.9) * SKATER_SCALE;
        const carve = clamp(
          (Math.abs(skater.turnRate) / 2.8) + (skater.stopTimer > 0 ? 0.65 : 0),
          0,
          1,
        );
        trails.push({
          lx: skater.x + perpX * stance,
          ly: skater.y + perpY * stance,
          rx: skater.x - perpX * stance,
          ry: skater.y - perpY * stance,
          carve,
          age: 0,
          isBreak: skater.trailBreak,
        });
        if (trails.length > MAX_TRAIL_POINTS) {
          trails.shift();
        }
        skater.lastTrailX = skater.x;
        skater.lastTrailY = skater.y;
        skater.trailBreak = false;
      }
    } else if (skater.hopHeight >= 1.5) {
      skater.trailBreak = true;
    }
  }

  function updateParticles(dt, nowMs) {
    // Age and prune trails
    for (let i = trails.length - 1; i >= 0; i -= 1) {
      trails[i].age += dt;
      if (trails[i].age >= TRAIL_LIFETIME) {
        trails.splice(i, 1);
      }
    }

    // Update sparkles
    for (let i = sparkles.length - 1; i >= 0; i -= 1) {
      const p = sparkles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        sparkles.splice(i, 1);
        continue;
      }
      p.vx *= Math.pow(0.28, dt);
      p.vy += 88 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += dt * 3.2;
    }

    // Update full-page ambient snowflakes with gentle winter breeze
    const breeze = Math.sin((nowMs || 0) * 0.00038) * 14;
    for (let i = 0; i < snowflakes.length; i += 1) {
      const f = snowflakes[i];
      f.phase += dt * f.driftFreq;
      f.y += f.vy * dt;
      f.x += (Math.sin(f.phase) * f.driftAmp + breeze * f.depth) * dt;
      f.rot += f.rotSpeed * dt;
      if (f.y > viewH + 18) {
        f.y = -randRange(10, 26);
        f.x = Math.random() * viewW;
      } else if (f.x < -22) {
        f.x = viewW + 18;
      } else if (f.x > viewW + 22) {
        f.x = -18;
      }
    }
  }

  function drawFullPageFrost(nowMs) {
    const t = (nowMs || 0) * 0.00042;
    ctx.save();

    // 1. Bold full-viewport translucent frozen ice sheet / frosted winter glaze
    if (typeof ctx.createLinearGradient === "function") {
      const sheetGrad = ctx.createLinearGradient(0, 0, viewW * 0.28, viewH);
      sheetGrad.addColorStop(0, palette.frostTop);
      sheetGrad.addColorStop(0.52, palette.frostMid);
      sheetGrad.addColorStop(1, palette.frostBottom);
      ctx.fillStyle = sheetGrad;
    } else {
      ctx.fillStyle = palette.frostMid;
    }
    ctx.fillRect(0, 0, viewW, viewH);

    // 2. Frosted perimeter vignette (crystalline frost buildup around viewport edges & corners)
    if (typeof ctx.createRadialGradient === "function") {
      const cornerR = Math.max(viewW, viewH) * 0.42;
      const corners = [
        [0, 0],
        [viewW, 0],
        [0, viewH],
        [viewW, viewH],
      ];
      for (let i = 0; i < corners.length; i += 1) {
        const cx = corners[i][0];
        const cy = corners[i][1];
        const cg = ctx.createRadialGradient(cx, cy, 4, cx, cy, cornerR);
        cg.addColorStop(0, palette.frostEdge);
        cg.addColorStop(0.45, `rgba(${palette.iceSheen}, ${(palette.iceSheenAlpha * 0.42).toFixed(3)})`);
        cg.addColorStop(1, `rgba(${palette.iceSheen}, 0)`);
        ctx.fillStyle = cg;
        ctx.fillRect(0, 0, viewW, viewH);
      }
    }

    // 3. Wide diagonal glossy ice-sheen reflection bands sweeping across the entire viewport
    const pageStreaks = [
      { xFrac: 0.08, width: 118, alpha: 0.62 },
      { xFrac: 0.28, width: 54, alpha: 0.48 },
      { xFrac: 0.49, width: 148, alpha: 0.68 },
      { xFrac: 0.72, width: 68, alpha: 0.5 },
      { xFrac: 0.9, width: 112, alpha: 0.58 },
    ];
    const pageSlant = viewH * 0.46;
    for (let i = 0; i < pageStreaks.length; i += 1) {
      const s = pageStreaks[i];
      const shimmer = 0.8 + 0.2 * Math.sin(t * 1.4 + i * 1.25);
      const bx = viewW * s.xFrac + Math.sin(t * 0.8 + i) * 14;
      ctx.fillStyle = `rgba(${palette.iceSheen}, ${(palette.iceSheenAlpha * s.alpha * shimmer).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(bx, -16);
      ctx.lineTo(bx + s.width, -16);
      ctx.lineTo(bx + s.width - pageSlant, viewH + 16);
      ctx.lineTo(bx - pageSlant, viewH + 16);
      ctx.closePath();
      ctx.fill();
    }

    // 4. Crystalline branching glacier cracks & frost veins across the frozen sheet
    const pageCracks = [
      { x: viewW * 0.04, y: viewH * 0.14, dx: 1, dy: 0.42, scale: 1.15 },
      { x: viewW * 0.96, y: viewH * 0.18, dx: -1, dy: 0.5, scale: 1.1 },
      { x: viewW * 0.06, y: viewH * 0.56, dx: 1, dy: -0.35, scale: 0.95 },
      { x: viewW * 0.94, y: viewH * 0.58, dx: -1, dy: 0.32, scale: 1.0 },
      { x: viewW * 0.44, y: viewH * 0.08, dx: 0.85, dy: 0.75, scale: 0.85 },
      { x: viewW * 0.64, y: viewH * 0.44, dx: -0.9, dy: 0.45, scale: 0.8 },
    ];
    const crackScaleBase = clamp(viewW / 1280, 0.62, 1.18);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (let i = 0; i < pageCracks.length; i += 1) {
      const c = pageCracks[i];
      const s = c.scale * crackScaleBase;
      const p1x = c.x + c.dx * 36 * s;
      const p1y = c.y + c.dy * 26 * s;
      const p2x = p1x + c.dx * 42 * s;
      const p2y = p1y + c.dy * 10 * s;
      const p3x = p2x + c.dx * 34 * s;
      const p3y = p2y + c.dy * 28 * s;
      const b1x = p1x + c.dx * 22 * s;
      const b1y = p1y + (c.dy >= 0 ? 28 : -28) * s;
      const b2x = p2x + c.dx * 24 * s;
      const b2y = p2y + (c.dy >= 0 ? -22 : 22) * s;

      // Subtle ice-blue refraction depth behind the crack
      ctx.strokeStyle = palette.frostCrackShadow;
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      ctx.moveTo(c.x, c.y + 1);
      ctx.lineTo(p1x, p1y + 1);
      ctx.lineTo(p2x, p2y + 1);
      ctx.lineTo(p3x, p3y + 1);
      ctx.moveTo(p1x, p1y + 1);
      ctx.lineTo(b1x, b1y + 1);
      ctx.moveTo(p2x, p2y + 1);
      ctx.lineTo(b2x, b2y + 1);
      ctx.stroke();

      // Crisp crystalline white hairline crack
      ctx.strokeStyle = palette.frostCrack;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(c.x, c.y);
      ctx.lineTo(p1x, p1y);
      ctx.lineTo(p2x, p2y);
      ctx.lineTo(p3x, p3y);
      ctx.moveTo(p1x, p1y);
      ctx.lineTo(b1x, b1y);
      ctx.moveTo(p2x, p2y);
      ctx.lineTo(b2x, b2y);
      ctx.stroke();
    }

    // 5. Twinkling frost crystal sparkles across the frozen glass
    const sparkCount = viewW < 640 ? 10 : 18;
    for (let i = 0; i < sparkCount; i += 1) {
      const pulse = Math.sin(t * 3.1 + i * 1.93);
      if (pulse <= 0.3) continue;
      const gx = viewW * ((i * 0.083 + 0.05) % 0.92 + 0.04);
      const gy = viewH * ((i * 0.191 + 0.07) % 0.86 + 0.05);
      const gAlpha = (pulse - 0.3) / 0.7;
      const gSize = 2.2 + gAlpha * 2.6;
      ctx.save();
      ctx.translate(gx, gy);
      ctx.strokeStyle = palette.iceGlint;
      ctx.globalAlpha = gAlpha * 0.78;
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.moveTo(-gSize, 0);
      ctx.lineTo(gSize, 0);
      ctx.moveTo(0, -gSize);
      ctx.lineTo(0, gSize);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }

  function drawCardMeltCutouts(nowMs) {
    if (meltedCards.size === 0) return;
    const t = (nowMs || 0) * 0.0025;

    meltedCards.forEach(function (entry) {
      const alpha = easeOutCubic(entry.progress);
      if (alpha <= 0.01) return;

      const r = entry.rect;
      const x = r.left - MELT_PAD_PX;
      const y = r.top - MELT_PAD_PX;
      const w = r.width + MELT_PAD_PX * 2;
      const h = r.height + MELT_PAD_PX * 2;
      const rad = clamp(r.radius + MELT_PAD_PX, 2, Math.min(w, h) * 0.5);

      // Phase A: Smoothly melt / erase the ice & frost layer off the hovered card
      ctx.save();
      ctx.globalCompositeOperation = "destination-out";

      // Soft outer thawing feather rings for organic melted-ice transition
      ctx.fillStyle = `rgba(0, 0, 0, ${(alpha * 0.24).toFixed(3)})`;
      drawRoundedRect(ctx, x - 6, y - 6, w + 12, h + 12, rad + 5);
      ctx.fill();

      ctx.fillStyle = `rgba(0, 0, 0, ${(alpha * 0.48).toFixed(3)})`;
      drawRoundedRect(ctx, x - 3, y - 3, w + 6, h + 6, rad + 2.5);
      ctx.fill();

      // Core 100%-clear card reveal cutout
      ctx.fillStyle = `rgba(0, 0, 0, ${alpha.toFixed(3)})`;
      drawRoundedRect(ctx, x, y, w, h, rad);
      ctx.fill();
      ctx.restore();

      // Phase B: Luminous melted-frost crystalline rim glow around the cleared card perimeter
      ctx.save();
      ctx.globalCompositeOperation = "source-over";

      ctx.strokeStyle = palette.meltRimGlow;
      ctx.globalAlpha = alpha * 0.68;
      ctx.lineWidth = 7.0;
      drawRoundedRect(ctx, x - 1, y - 1, w + 2, h + 2, rad + 1);
      ctx.stroke();

      ctx.strokeStyle = palette.meltRim;
      ctx.globalAlpha = alpha * 0.92;
      ctx.lineWidth = 1.75;
      drawRoundedRect(ctx, x, y, w, h, rad);
      ctx.stroke();

      // Subtle corner thaw sparkles on the melted frost rim
      const cornerOffsets = [
        [x + rad * 0.65, y + 1],
        [x + w - rad * 0.65, y + 1],
        [x + w - rad * 0.65, y + h - 1],
        [x + rad * 0.65, y + h - 1],
      ];
      for (let i = 0; i < cornerOffsets.length; i += 1) {
        const shimmer = 0.55 + 0.45 * Math.sin(t + i * 1.6);
        const s = 3.2 * shimmer;
        ctx.save();
        ctx.translate(cornerOffsets[i][0], cornerOffsets[i][1]);
        ctx.strokeStyle = palette.meltRim;
        ctx.globalAlpha = alpha * 0.85 * shimmer;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(-s, 0);
        ctx.lineTo(s, 0);
        ctx.moveTo(0, -s);
        ctx.lineTo(0, s);
        ctx.stroke();
        ctx.restore();
      }

      ctx.restore();
    });
  }

  function traceIceRinkPath(rink) {
    const edgeY = rink.top + rink.arch;
    ctx.beginPath();
    ctx.moveTo(0, edgeY);
    ctx.quadraticCurveTo(viewW * 0.5, rink.top - rink.arch * 0.45, viewW, edgeY);
    ctx.lineTo(viewW, rink.bottom);
    ctx.lineTo(0, rink.bottom);
    ctx.closePath();
  }

  function drawIceRink(nowMs) {
    const rink = getRinkMetrics();
    const t = (nowMs || 0) * 0.00045;

    ctx.save();
    traceIceRinkPath(rink);

    // 1. Translucent glacial ice surface gradient
    if (typeof ctx.createLinearGradient === "function") {
      const iceGrad = ctx.createLinearGradient(0, rink.top, 0, rink.bottom);
      iceGrad.addColorStop(0, palette.iceTop);
      iceGrad.addColorStop(0.45, palette.iceMid);
      iceGrad.addColorStop(1, palette.iceBottom);
      ctx.fillStyle = iceGrad;
    } else {
      ctx.fillStyle = palette.iceMid;
    }
    ctx.fill();

    // Clip inner ice details to the rink surface
    ctx.save();
    traceIceRinkPath(rink);
    ctx.clip();

    // 2. Soft overhead winter rink sheen glow near the upper center
    if (typeof ctx.createRadialGradient === "function") {
      const glowRadius = Math.max(viewW * 0.48, 280);
      const sheenGrad = ctx.createRadialGradient(
        viewW * 0.5,
        rink.top + rink.height * 0.16,
        12,
        viewW * 0.5,
        rink.top + rink.height * 0.24,
        glowRadius,
      );
      sheenGrad.addColorStop(0, `rgba(${palette.iceSheen}, ${(palette.iceSheenAlpha * 1.15).toFixed(3)})`);
      sheenGrad.addColorStop(0.55, `rgba(${palette.iceSheen}, ${(palette.iceSheenAlpha * 0.32).toFixed(3)})`);
      sheenGrad.addColorStop(1, `rgba(${palette.iceSheen}, 0)`);
      ctx.fillStyle = sheenGrad;
      ctx.beginPath();
      ctx.ellipse(viewW * 0.5, rink.top + rink.height * 0.2, glowRadius, rink.height * 0.72, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. Diagonal polished-ice light reflection streaks
    const streakDefs = [
      { xFrac: 0.12, width: 86, alpha: 0.9 },
      { xFrac: 0.27, width: 42, alpha: 0.7 },
      { xFrac: 0.46, width: 112, alpha: 1.0 },
      { xFrac: 0.64, width: 54, alpha: 0.75 },
      { xFrac: 0.82, width: 92, alpha: 0.85 },
    ];
    for (let i = 0; i < streakDefs.length; i += 1) {
      const s = streakDefs[i];
      const shimmer = 0.78 + 0.22 * Math.sin(t * 1.6 + i * 1.35);
      const baseX = viewW * s.xFrac + Math.sin(t + i) * 10;
      const slant = rink.height * 0.85;
      ctx.fillStyle = `rgba(${palette.iceSheen}, ${(palette.iceSheenAlpha * s.alpha * shimmer).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(baseX, rink.top - 10);
      ctx.lineTo(baseX + s.width, rink.top - 10);
      ctx.lineTo(baseX + s.width - slant, rink.bottom + 10);
      ctx.lineTo(baseX - slant, rink.bottom + 10);
      ctx.closePath();
      ctx.fill();
    }

    // 4. Perspective horizontal frost glaze bands (receding flat-plane depth cue)
    const bandFracs = [0.09, 0.23, 0.44, 0.72];
    for (let i = 0; i < bandFracs.length; i += 1) {
      const bf = bandFracs[i];
      const by = rink.top + rink.height * bf;
      const bandH = 3 + bf * 11;
      ctx.fillStyle = `rgba(${palette.iceSheen}, ${(palette.iceSheenAlpha * (0.48 - bf * 0.22)).toFixed(3)})`;
      ctx.fillRect(0, by, viewW, bandH);
    }

    // 5. Crisp crystalline hairline ice cracks & carved skate-scuff arcs
    ctx.strokeStyle = palette.iceScuff;
    ctx.lineWidth = 1.15;
    ctx.lineCap = "round";
    for (let i = 0; i < 5; i += 1) {
      const cx = viewW * (0.12 + i * 0.19);
      const cy = rink.top + rink.height * (0.3 + (i % 2) * 0.28);
      const rx = clamp(viewW * 0.11, 68, 165);
      const ry = clamp(rink.height * 0.15, 16, 34);
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, (i % 2 === 0 ? -0.06 : 0.05), 0.12 * Math.PI, 0.88 * Math.PI);
      ctx.stroke();
    }

    // Delicate branching crystalline ice fractures near left & right rink edges
    const crackSeeds = [
      { x: viewW * 0.08, y: rink.top + rink.height * 0.52, dir: 1, scale: 1.0 },
      { x: viewW * 0.34, y: rink.top + rink.height * 0.78, dir: 1, scale: 0.85 },
      { x: viewW * 0.76, y: rink.top + rink.height * 0.62, dir: -1, scale: 0.95 },
      { x: viewW * 0.92, y: rink.top + rink.height * 0.42, dir: -1, scale: 0.8 },
    ];
    ctx.strokeStyle = palette.iceScuff;
    ctx.lineWidth = 1.05;
    for (let i = 0; i < crackSeeds.length; i += 1) {
      const c = crackSeeds[i];
      const s = c.scale * clamp(viewW / 1200, 0.65, 1.15);
      ctx.beginPath();
      ctx.moveTo(c.x, c.y);
      ctx.lineTo(c.x + c.dir * 26 * s, c.y + 8 * s);
      ctx.lineTo(c.x + c.dir * 54 * s, c.y + 4 * s);
      ctx.lineTo(c.x + c.dir * 78 * s, c.y + 15 * s);
      ctx.moveTo(c.x + c.dir * 26 * s, c.y + 8 * s);
      ctx.lineTo(c.x + c.dir * 42 * s, c.y + 21 * s);
      ctx.moveTo(c.x + c.dir * 54 * s, c.y + 4 * s);
      ctx.lineTo(c.x + c.dir * 66 * s, c.y - 7 * s);
      ctx.stroke();
    }

    // 6. Delicate twinkling frost crystal glints on the ice surface
    const glintCount = viewW < 640 ? 6 : 11;
    for (let i = 0; i < glintCount; i += 1) {
      const pulse = Math.sin(t * 3.4 + i * 2.17);
      if (pulse <= 0.35) continue;
      const gx = viewW * ((i * 0.097 + 0.06) % 0.92 + 0.04);
      const gy = rink.top + rink.height * (0.16 + ((i * 0.27) % 0.72));
      const gAlpha = (pulse - 0.35) / 0.65;
      const gSize = 2.0 + gAlpha * 2.2;
      ctx.save();
      ctx.translate(gx, gy);
      ctx.strokeStyle = palette.iceGlint;
      ctx.globalAlpha = gAlpha * 0.72;
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.moveTo(-gSize, 0);
      ctx.lineTo(gSize, 0);
      ctx.moveTo(0, -gSize);
      ctx.lineTo(0, gSize);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();

    // 7. Crisp crystalline top-edge ice rim & frosted horizon bevel
    const edgeY = rink.top + rink.arch;
    const ctrlY = rink.top - rink.arch * 0.45;

    // Soft outer frost halo
    ctx.strokeStyle = palette.iceRimGlow;
    ctx.lineWidth = 9.0;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(0, edgeY);
    ctx.quadraticCurveTo(viewW * 0.5, ctrlY, viewW, edgeY);
    ctx.stroke();

    // Subtle colored glacier edge bevel
    ctx.strokeStyle = palette.iceRimStroke;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(0, edgeY + 1.4);
    ctx.quadraticCurveTo(viewW * 0.5, ctrlY + 1.4, viewW, edgeY + 1.4);
    ctx.stroke();

    // Bright crystalline top-edge specular highlight
    ctx.strokeStyle = palette.iceRim;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(0, edgeY);
    ctx.quadraticCurveTo(viewW * 0.5, ctrlY, viewW, edgeY);
    ctx.stroke();

    ctx.restore();
  }

  function drawTrails() {
    if (trails.length < 2) return;
    const rink = getRinkMetrics();
    ctx.save();
    traceIceRinkPath(rink);
    ctx.clip();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (let i = 1; i < trails.length; i += 1) {
      const prev = trails[i - 1];
      const curr = trails[i];
      if (curr.isBreak) continue;

      const t = curr.age / TRAIL_LIFETIME;
      const fade = (1 - t) * (1 - t);
      if (fade <= 0.01) continue;

      const carve = curr.carve;
      const alpha = fade * (palette.trailAlpha + carve * 0.28);
      const width = 1.2 + carve * 1.05;

      // Soft frosted ice-groove glow beneath blades
      ctx.strokeStyle = `rgba(${palette.trailGlow}, ${(alpha * 0.42).toFixed(3)})`;
      ctx.lineWidth = width + 2.1;
      ctx.beginPath();
      ctx.moveTo(prev.lx, prev.ly);
      ctx.lineTo(curr.lx, curr.ly);
      ctx.moveTo(prev.rx, prev.ry);
      ctx.lineTo(curr.rx, curr.ry);
      ctx.stroke();

      // Left & right carved blade marks
      ctx.strokeStyle = `rgba(${palette.trail}, ${alpha.toFixed(3)})`;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(prev.lx, prev.ly);
      ctx.lineTo(curr.lx, curr.ly);
      ctx.moveTo(prev.rx, prev.ry);
      ctx.lineTo(curr.rx, curr.ry);
      ctx.stroke();

      // Crisp luminous frost-rim glint along freshly etched ice
      ctx.strokeStyle = `rgba(${palette.trailHighlight}, ${(fade * (0.28 + carve * 0.42)).toFixed(3)})`;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(prev.lx + 0.6, prev.ly - 0.8);
      ctx.lineTo(curr.lx + 0.6, curr.ly - 0.8);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawSnowflakes(minLayer, maxLayer) {
    const lo = typeof minLayer === "number" ? minLayer : 0;
    const hi = typeof maxLayer === "number" ? maxLayer : 2;
    for (let i = 0; i < snowflakes.length; i += 1) {
      const f = snowflakes[i];
      if (f.layer < lo || f.layer > hi) continue;

      const alpha = palette.snowAlpha * f.alphaScale * (0.52 + f.depth * 0.48);
      ctx.save();
      ctx.translate(f.x, f.y);

      if (f.layer === 2) {
        // Crisp foreground 6-arm crystal snowflake with branch ticks
        ctx.rotate(f.rot);
        const r = f.radius;

        // Soft halo behind crystal for visibility across all themes
        ctx.fillStyle = `rgba(${palette.snowGlow}, ${(alpha * 0.24).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(0, 0, r * 1.15, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = `rgba(${palette.snow}, ${(alpha * 0.92).toFixed(3)})`;
        ctx.lineWidth = 1.25;
        ctx.lineCap = "round";
        for (let arm = 0; arm < 6; arm += 1) {
          const a = (arm * Math.PI) / 3;
          const cosA = Math.cos(a);
          const sinA = Math.sin(a);
          const bx = cosA * r;
          const by = sinA * r;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(bx, by);
          ctx.stroke();

          // Tiny crystalline V-branch on each arm
          const midX = cosA * r * 0.62;
          const midY = sinA * r * 0.62;
          const branchLen = r * 0.34;
          ctx.lineWidth = 0.95;
          ctx.beginPath();
          ctx.moveTo(midX, midY);
          ctx.lineTo(midX + Math.cos(a + 0.58) * branchLen, midY + Math.sin(a + 0.58) * branchLen);
          ctx.moveTo(midX, midY);
          ctx.lineTo(midX + Math.cos(a - 0.58) * branchLen, midY + Math.sin(a - 0.58) * branchLen);
          ctx.stroke();
          ctx.lineWidth = 1.25;
        }

        // Luminous snow-white crystal core
        ctx.fillStyle = `rgba(${palette.snowCore}, ${Math.min(1, alpha * 1.05).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.26, 0, Math.PI * 2);
        ctx.fill();
      } else if (f.layer === 1) {
        // Medium glowing snowflake
        ctx.fillStyle = `rgba(${palette.snowGlow}, ${(alpha * 0.38).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(0, 0, f.radius * 1.45, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = `rgba(${palette.snow}, ${(alpha * 0.88).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(0, 0, f.radius, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = `rgba(${palette.snowCore}, ${(alpha * 0.92).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(0, 0, f.radius * 0.56, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Delicate soft background snow dot
        ctx.fillStyle = `rgba(${palette.snow}, ${(alpha * 0.72).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(0, 0, f.radius, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }
  }

  function drawSparkles() {
    for (let i = 0; i < sparkles.length; i += 1) {
      const p = sparkles[i];
      const progress = p.life / p.maxLife;
      const alpha = (1 - progress) * (1 - progress);
      if (alpha <= 0.02) continue;

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);

      const sparkRgb = p.isGold ? palette.sparkleGold : palette.sparkle;
      if (p.isStar) {
        const s = p.size * (1 - progress * 0.35);
        ctx.strokeStyle = `rgba(${sparkRgb}, ${(alpha * 0.92).toFixed(3)})`;
        ctx.lineWidth = 1.2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(-s, 0);
        ctx.lineTo(s, 0);
        ctx.moveTo(0, -s);
        ctx.lineTo(0, s);
        ctx.stroke();

        ctx.fillStyle = `rgba(${palette.sparkleCore}, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(0, 0, s * 0.38, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = `rgba(${sparkRgb}, ${(alpha * 0.7).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(0, 0, p.size * 0.58, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }
  }

  function drawScarf() {
    if (skater.scarf.length < 2) return;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Soft outline depth behind the flowing scarf
    for (let i = 1; i < skater.scarf.length; i += 1) {
      const a = skater.scarf[i - 1];
      const b = skater.scarf[i];
      const t = i / (skater.scarf.length - 1);
      ctx.strokeStyle = palette.hatShade;
      ctx.lineWidth = lerp(7.0, 4.2, t);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y + 0.5);
      ctx.lineTo(b.x, b.y + 0.5);
      ctx.stroke();
    }

    // Fuller festive red scarf ribbon with crisp alternating stripes
    for (let i = 1; i < skater.scarf.length; i += 1) {
      const a = skater.scarf[i - 1];
      const b = skater.scarf[i];
      const t = i / (skater.scarf.length - 1);
      ctx.strokeStyle = palette.scarfMain;
      ctx.lineWidth = lerp(5.6, 3.2, t);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();

      // Festive cream/gold accent stripe on alternating segments
      if (i === 2 || i === 4 || i === 6) {
        const mx = (a.x + b.x) * 0.5;
        const my = (a.y + b.y) * 0.5;
        ctx.strokeStyle = palette.scarfStripe;
        ctx.lineWidth = lerp(4.6, 2.5, t);
        ctx.beginPath();
        ctx.moveTo(lerp(a.x, mx, 0.52), lerp(a.y, my, 0.52));
        ctx.lineTo(lerp(b.x, mx, 0.52), lerp(b.y, my, 0.52));
        ctx.stroke();
      }
    }

    // Triple festive scarf fringe tassels at the tail
    const tail = skater.scarf[skater.scarf.length - 1];
    const prev = skater.scarf[skater.scarf.length - 2];
    const tailAngle = Math.atan2(tail.y - prev.y, tail.x - prev.x);
    ctx.strokeStyle = palette.scarfStripe;
    ctx.lineWidth = 1.3;
    for (let f = -1; f <= 1; f += 1) {
      ctx.beginPath();
      ctx.moveTo(tail.x, tail.y);
      ctx.lineTo(
        tail.x + Math.cos(tailAngle + f * 0.32) * 4.5,
        tail.y + Math.sin(tailAngle + f * 0.32) * 4.5,
      );
      ctx.stroke();
    }

    ctx.restore();
  }

  function drawSkateLeg(hipX, hipY, stride, facing, isFront, isStopping) {
    const s = Math.sin(stride);
    let kneeX;
    let kneeY;
    let footX;
    let footY;
    let bootAngle = 0;

    if (isStopping) {
      // Dramatic forward-planted hockey-stop carve stance
      kneeX = hipX + facing * (isFront ? 5.2 : 2.2);
      kneeY = hipY + 4.9;
      footX = hipX + facing * (isFront ? 6.8 : 2.6);
      footY = hipY + 10.6;
      bootAngle = facing * -0.14;
    } else if (s >= 0) {
      // Gliding lead leg with authentic athletic knee bend
      kneeX = hipX + facing * (2.6 + s * 3.8);
      kneeY = hipY + 5.1;
      footX = hipX + facing * (1.0 + s * 6.6);
      footY = hipY + 10.6;
      bootAngle = 0;
    } else {
      // Dynamic kick-back push-off leg with lifted skate toe
      const kick = -s;
      kneeX = hipX + facing * (0.8 - kick * 4.2);
      kneeY = hipY + 5.5 - kick * 0.8;
      footX = hipX + facing * (-kick * 9.4);
      footY = hipY + 10.4 - kick * 3.6;
      bootAngle = facing * kick * 0.34;
    }

    // Winter trousers / skating tights with subtle depth
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = isFront ? 4.3 : 3.8;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(hipX, hipY);
    ctx.quadraticCurveTo(kneeX, kneeY, footX, footY);
    ctx.stroke();

    ctx.strokeStyle = palette.pants;
    ctx.lineWidth = isFront ? 3.1 : 2.6;
    ctx.beginPath();
    ctx.moveTo(hipX, hipY);
    ctx.quadraticCurveTo(kneeX, kneeY, footX, footY);
    ctx.stroke();

    // Skate boot & metallic rocker blade
    ctx.save();
    ctx.translate(footX, footY);
    ctx.rotate(bootAngle);

    // Boot body
    ctx.fillStyle = palette.boot;
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(-facing * 2.2, -1.6);
    ctx.lineTo(facing * 1.4, -1.6);
    ctx.quadraticCurveTo(facing * 2.4, -0.4, facing * 4.8, 0.1);
    ctx.quadraticCurveTo(facing * 5.6, 1.2, facing * 4.5, 2.0);
    ctx.lineTo(-facing * 2.4, 2.0);
    ctx.quadraticCurveTo(-facing * 3.0, 0.8, -facing * 2.2, -1.6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Boot glossy toe highlight
    ctx.fillStyle = palette.bootHighlight;
    ctx.beginPath();
    ctx.ellipse(facing * 2.8, 0.5, 1.5, 0.65, facing * 0.15, 0, Math.PI * 2);
    ctx.fill();

    // Fluffy white fur ankle cuff on skate boot
    ctx.fillStyle = palette.fur;
    ctx.strokeStyle = palette.furStroke;
    ctx.lineWidth = 0.7;
    drawRoundedRect(ctx, -2.4, -2.6, 4.8, 1.9, 0.95);
    ctx.fill();
    ctx.stroke();

    // Blade stanchions (heel & toe posts)
    ctx.strokeStyle = palette.blade;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(-facing * 1.2, 2.0);
    ctx.lineTo(-facing * 1.2, 3.3);
    ctx.moveTo(facing * 2.6, 2.0);
    ctx.lineTo(facing * 2.6, 3.3);
    ctx.stroke();

    // Curved metallic skate blade with front rocker tip
    ctx.strokeStyle = palette.blade;
    ctx.lineWidth = 1.5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-facing * 3.2, 3.4);
    ctx.lineTo(facing * 4.9, 3.4);
    ctx.quadraticCurveTo(facing * 6.6, 3.1, facing * 6.9, 1.5);
    ctx.stroke();

    // Bright specular metallic blade glint
    ctx.strokeStyle = palette.bladeGlint;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(-facing * 1.4, 2.95);
    ctx.lineTo(facing * 3.8, 2.95);
    ctx.stroke();

    ctx.restore();
  }

  function drawWinterArm(shoulderX, shoulderY, swing, facing, lifted, isFront, isStopping) {
    let handX;
    let handY;
    let elbowX;
    let elbowY;

    if (lifted) {
      // Celebratory figure-skater arm lift during twirls
      const side = isFront ? 1 : -0.82;
      handX = shoulderX + facing * 9.2 * side;
      handY = shoulderY - 7.6;
      elbowX = (shoulderX + handX) * 0.5 + facing * 1.4 * side;
      elbowY = (shoulderY + handY) * 0.5 + 1.8;
    } else if (isStopping) {
      // Outstretched balance arms on hockey stop carve
      const side = isFront ? 1 : -0.85;
      handX = shoulderX + facing * 8.6 * side;
      handY = shoulderY - 1.4;
      elbowX = (shoulderX + handX) * 0.5;
      elbowY = (shoulderY + handY) * 0.5 + 1.5;
    } else {
      // Lively counter-swinging skating arms
      const s = Math.sin(swing);
      handX = shoulderX + s * 8.0 * facing;
      handY = shoulderY + 5.2 - Math.abs(s) * 2.4;
      elbowX = (shoulderX + handX) * 0.5 - facing * 1.1;
      elbowY = (shoulderY + handY) * 0.5 + 1.9;
    }

    // Sleeve outline
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 4.2;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(shoulderX, shoulderY);
    ctx.quadraticCurveTo(elbowX, elbowY, handX, handY);
    ctx.stroke();

    // Layered winter coat sleeve
    ctx.strokeStyle = isFront ? palette.coat : palette.coatShade;
    ctx.lineWidth = 3.0;
    ctx.beginPath();
    ctx.moveTo(shoulderX, shoulderY);
    ctx.quadraticCurveTo(elbowX, elbowY, handX, handY);
    ctx.stroke();

    if (isFront) {
      ctx.strokeStyle = palette.coatHighlight;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(shoulderX + facing * 0.4, shoulderY - 0.5);
      ctx.quadraticCurveTo(elbowX + facing * 0.3, elbowY - 0.6, lerp(elbowX, handX, 0.72), lerp(elbowY, handY, 0.72) - 0.5);
      ctx.stroke();
    }

    // Fluffy white fur wrist cuff
    const cuffX = lerp(elbowX, handX, 0.78);
    const cuffY = lerp(elbowY, handY, 0.78);
    ctx.fillStyle = palette.fur;
    ctx.strokeStyle = palette.furStroke;
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.arc(cuffX, cuffY, 2.0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Cozy festive red mitten with thumb bump
    ctx.fillStyle = palette.mitten;
    ctx.strokeStyle = palette.mittenShade;
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.arc(handX, handY, 2.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = palette.mitten;
    ctx.beginPath();
    ctx.arc(handX + facing * 1.1, handY - 1.2, 1.0, 0, Math.PI * 2);
    ctx.fill();
  }

  function traceWinterCoatPath(f) {
    ctx.beginPath();
    ctx.moveTo(f * -6.4, -12.6);
    ctx.quadraticCurveTo(f * -5.8, -19.2, f * -3.6, -22.2);
    ctx.quadraticCurveTo(f * 0.4, -23.0, f * 4.4, -21.8);
    ctx.quadraticCurveTo(f * 6.0, -18.5, f * 6.8, -12.6);
    ctx.quadraticCurveTo(f * 0.2, -10.8, f * -6.4, -12.6);
    ctx.closePath();
  }

  function drawWinterCoat(f) {
    // Base winter coat fill
    traceWinterCoatPath(f);
    ctx.fillStyle = palette.coat;
    ctx.fill();

    // Clipped layered shading, highlight, belt & gold buttons
    ctx.save();
    traceWinterCoatPath(f);
    ctx.clip();

    // Back-side shadow for illustrated 3D volume
    ctx.fillStyle = palette.coatShade;
    ctx.beginPath();
    ctx.moveTo(f * -7.2, -10.5);
    ctx.quadraticCurveTo(f * -5.8, -18.2, f * -3.6, -23.2);
    ctx.lineTo(f * -0.4, -23.2);
    ctx.quadraticCurveTo(f * -2.2, -17.4, f * -1.8, -10.5);
    ctx.closePath();
    ctx.fill();

    // Front chest specular highlight
    ctx.strokeStyle = palette.coatHighlight;
    ctx.lineWidth = 2.0;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(f * 3.1, -21.2);
    ctx.quadraticCurveTo(f * 4.6, -18.2, f * 5.0, -13.8);
    ctx.stroke();

    // Coat front placket line
    ctx.strokeStyle = palette.coatShade;
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(f * 1.6, -22.2);
    ctx.quadraticCurveTo(f * 2.1, -17.6, f * 2.4, -12.2);
    ctx.stroke();

    // Snug waist belt
    ctx.fillStyle = palette.belt;
    ctx.beginPath();
    ctx.moveTo(f * -6.8, -17.4);
    ctx.quadraticCurveTo(f * 0.4, -16.2, f * 7.2, -17.2);
    ctx.lineTo(f * 7.4, -15.3);
    ctx.quadraticCurveTo(f * 0.4, -14.3, f * -7.0, -15.5);
    ctx.closePath();
    ctx.fill();

    ctx.restore();

    // Crisp winter coat outline
    traceWinterCoatPath(f);
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 1.1;
    ctx.lineJoin = "round";
    ctx.stroke();

    // Gleaming gold belt buckle
    ctx.fillStyle = palette.gold;
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 0.7;
    drawRoundedRect(ctx, f * 1.9 - 1.75, -17.2, 3.5, 2.55, 0.65);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = palette.belt;
    drawRoundedRect(ctx, f * 1.9 - 0.85, -16.55, 1.7, 1.25, 0.3);
    ctx.fill();

    ctx.fillStyle = palette.goldHighlight;
    ctx.beginPath();
    ctx.arc(f * 1.9 - 0.9, -16.7, 0.45, 0, Math.PI * 2);
    ctx.fill();

    // Festive gold coat buttons
    ctx.fillStyle = palette.gold;
    ctx.beginPath();
    ctx.arc(f * 1.8, -19.6, 0.82, 0, Math.PI * 2);
    ctx.arc(f * 2.3, -13.9, 0.82, 0, Math.PI * 2);
    ctx.fill();

    // Fluffy layered white fur hem at the bottom of the coat
    const hemX = f * 0.2 - 7.0;
    ctx.fillStyle = palette.fur;
    ctx.strokeStyle = palette.furStroke;
    ctx.lineWidth = 0.85;
    drawRoundedRect(ctx, hemX, -13.5, 14.0, 2.9, 1.45);
    ctx.fill();

    // Subtle underside shading on fur hem
    ctx.fillStyle = palette.furShade;
    drawRoundedRect(ctx, hemX + 0.5, -11.8, 13.0, 1.1, 0.55);
    ctx.fill();

    ctx.strokeStyle = palette.furStroke;
    ctx.lineWidth = 0.85;
    drawRoundedRect(ctx, hemX, -13.5, 14.0, 2.9, 1.45);
    ctx.stroke();
  }

  function drawScarfNeckWrap(f) {
    // Cozy striped scarf wrapped snugly around the neck
    ctx.save();
    ctx.fillStyle = palette.scarfMain;
    ctx.strokeStyle = palette.hatShade;
    ctx.lineWidth = 0.85;
    drawRoundedRect(ctx, -5.2, -23.7, 10.6, 3.5, 1.75);
    ctx.fill();
    ctx.stroke();

    // Cream/gold festive stripes on the neck wrap
    ctx.strokeStyle = palette.scarfStripe;
    ctx.lineWidth = 1.35;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(f * -2.2, -23.2);
    ctx.lineTo(f * -1.4, -20.7);
    ctx.moveTo(f * 1.8, -23.2);
    ctx.lineTo(f * 2.5, -20.7);
    ctx.stroke();

    // Cute scarf knot loop on the front side
    ctx.fillStyle = palette.scarfMain;
    ctx.strokeStyle = palette.hatShade;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.ellipse(f * 2.8, -21.2, 2.0, 1.5, f * 0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function drawSkaterHeadAndHair(f, isHappy) {
    const cx = f * 0.6;
    const cy = -28.2;
    const sway = clamp(skater.bankAngle * 3.5, -1.5, 1.5);

    // Back hair volume peeking behind ear/neck
    ctx.fillStyle = palette.hair;
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(cx - f * 3.4, cy - 2.4);
    ctx.quadraticCurveTo(cx - f * 7.8, cy - 0.8, cx - f * 7.2 - sway, cy + 3.4);
    ctx.quadraticCurveTo(cx - f * 4.8 - sway * 0.6, cy + 4.8, cx - f * 2.2, cy + 3.0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Subtle warm highlight on back hair
    ctx.strokeStyle = palette.hairHighlight;
    ctx.lineWidth = 1.0;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(cx - f * 5.2, cy - 0.6);
    ctx.quadraticCurveTo(cx - f * 6.2, cy + 1.2, cx - f * 5.4 - sway * 0.6, cy + 2.8);
    ctx.stroke();

    // Head / face
    ctx.fillStyle = palette.skin;
    ctx.beginPath();
    ctx.arc(cx, cy, 6.0, 0, Math.PI * 2);
    ctx.fill();

    // Clipped soft face shading along back/chin edge
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, 6.0, 0, Math.PI * 2);
    ctx.clip();
    ctx.strokeStyle = palette.skinShade;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(cx - f * 1.4, cy + 0.9, 5.6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Crisp face outline
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 0.95;
    ctx.beginPath();
    ctx.arc(cx, cy, 6.0, 0, Math.PI * 2);
    ctx.stroke();

    // Warm layered hair bangs peeking out beneath the Santa hat
    ctx.fillStyle = palette.hair;
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(cx - f * 5.8, cy - 1.6);
    ctx.quadraticCurveTo(cx - f * 5.4, cy - 6.2, cx + f * 0.6, cy - 6.2);
    ctx.quadraticCurveTo(cx + f * 5.4, cy - 5.8, cx + f * 5.7, cy - 2.4);
    ctx.quadraticCurveTo(cx + f * 3.8, cy - 2.0, cx + f * 2.5, cy - 3.6);
    ctx.quadraticCurveTo(cx + f * 1.2, cy - 1.6, cx - f * 0.6, cy - 3.4);
    ctx.quadraticCurveTo(cx - f * 2.4, cy - 1.4, cx - f * 3.8, cy + 1.2);
    ctx.quadraticCurveTo(cx - f * 5.4, cy + 0.8, cx - f * 5.8, cy - 1.6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Warm hair bang highlight sheen
    ctx.strokeStyle = palette.hairHighlight;
    ctx.lineWidth = 1.0;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(cx - f * 2.6, cy - 4.2);
    ctx.quadraticCurveTo(cx + f * 0.6, cy - 4.8, cx + f * 3.2, cy - 3.8);
    ctx.stroke();

    // Expressive 3/4-view eyes (glossy catchlights, blink, or joyful ^ ^ twirl eyes)
    const farEyeX = cx + f * 0.3;
    const farEyeY = cy + 0.1;
    const nearEyeX = cx + f * 3.55;
    const nearEyeY = cy + 0.2;

    ctx.strokeStyle = palette.eye;
    ctx.fillStyle = palette.eye;
    ctx.lineCap = "round";

    if (isHappy) {
      // Joyful ^ ^ curved eyes during twirls / hops
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(farEyeX, farEyeY + 0.55, 1.25, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(nearEyeX, nearEyeY + 0.55, 1.35, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    } else if (skater.isBlinking) {
      // Gentle blink arcs
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(farEyeX - 1.1, farEyeY + 0.1);
      ctx.lineTo(farEyeX + 1.1, farEyeY + 0.1);
      ctx.moveTo(nearEyeX - 1.15, nearEyeY + 0.1);
      ctx.lineTo(nearEyeX + 1.15, nearEyeY + 0.1);
      ctx.stroke();
    } else {
      // Glossy dark eyes with dual specular catchlights
      ctx.beginPath();
      ctx.arc(farEyeX, farEyeY, 1.15, 0, Math.PI * 2);
      ctx.arc(nearEyeX, nearEyeY, 1.32, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = palette.eyeSparkle;
      ctx.beginPath();
      ctx.arc(farEyeX + f * 0.34, farEyeY - 0.42, 0.44, 0, Math.PI * 2);
      ctx.arc(nearEyeX + f * 0.38, nearEyeY - 0.46, 0.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.arc(farEyeX - f * 0.25, farEyeY + 0.36, 0.22, 0, Math.PI * 2);
      ctx.arc(nearEyeX - f * 0.28, nearEyeY + 0.38, 0.25, 0, Math.PI * 2);
      ctx.fill();
    }

    // Soft rosy winter cheeks
    ctx.fillStyle = palette.cheek;
    ctx.beginPath();
    ctx.ellipse(cx - f * 0.9, cy + 2.0, 1.35, 0.85, 0, 0, Math.PI * 2);
    ctx.ellipse(cx + f * 4.2, cy + 2.1, 1.45, 0.9, 0, 0, Math.PI * 2);
    ctx.fill();

    // Cheerful smile
    ctx.strokeStyle = palette.eye;
    ctx.lineWidth = 1.15;
    ctx.lineCap = "round";
    ctx.beginPath();
    if (isHappy) {
      ctx.arc(cx + f * 2.1, cy + 2.0, 1.65, Math.PI * 0.12, Math.PI * 0.88);
    } else {
      ctx.arc(cx + f * 2.1, cy + 2.1, 1.4, Math.PI * 0.18, Math.PI * 0.84);
    }
    ctx.stroke();
  }

  function drawSantaHat(f, pomX, pomY) {
    // Plush conical red Santa hat drooping toward the springy bobbing pom-pom
    ctx.fillStyle = palette.hat;
    ctx.strokeStyle = palette.hatShade;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(f * -5.4, -32.2);
    ctx.quadraticCurveTo(f * -5.2, -41.6, pomX, pomY);
    ctx.quadraticCurveTo(f * 3.8, -40.2, f * 6.4, -32.2);
    ctx.closePath();
    ctx.fill();

    // Deeper red fold shading along the back droop
    ctx.fillStyle = palette.hatShade;
    ctx.beginPath();
    ctx.moveTo(f * -5.4, -32.2);
    ctx.quadraticCurveTo(f * -5.4, -38.8, pomX, pomY);
    ctx.quadraticCurveTo(f * -2.0, -37.2, f * -1.4, -32.2);
    ctx.closePath();
    ctx.fill();

    // Warm specular highlight arc cleanly inside the crown
    ctx.strokeStyle = palette.hatHighlight;
    ctx.lineWidth = 1.25;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(f * 0.4, -37.2);
    ctx.quadraticCurveTo(f * 2.4, -35.8, f * 3.5, -33.7);
    ctx.stroke();

    // Crisp outer hat contour
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(f * -5.4, -32.2);
    ctx.quadraticCurveTo(f * -5.2, -41.6, pomX, pomY);
    ctx.quadraticCurveTo(f * 3.8, -40.2, f * 6.4, -32.2);
    ctx.stroke();

    // Fluffy white Santa hat fur brim with subtle underside shade
    const brimX = f * 0.5 - 6.8;
    ctx.fillStyle = palette.fur;
    drawRoundedRect(ctx, brimX, -33.8, 13.6, 3.6, 1.8);
    ctx.fill();

    ctx.fillStyle = palette.furShade;
    drawRoundedRect(ctx, brimX + 0.6, -31.5, 12.4, 1.15, 0.58);
    ctx.fill();

    ctx.strokeStyle = palette.furStroke;
    ctx.lineWidth = 0.85;
    drawRoundedRect(ctx, brimX, -33.8, 13.6, 3.6, 1.8);
    ctx.stroke();

    // Spring-physics bobbing white pom-pom with soft shading
    ctx.fillStyle = palette.fur;
    ctx.strokeStyle = palette.furStroke;
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.arc(pomX, pomY, 2.95, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = palette.furShade;
    ctx.beginPath();
    ctx.arc(pomX - f * 0.45, pomY + 0.6, 2.0, 0.15 * Math.PI, 0.95 * Math.PI);
    ctx.fill();

    ctx.strokeStyle = palette.furStroke;
    ctx.beginPath();
    ctx.arc(pomX, pomY, 2.95, 0, Math.PI * 2);
    ctx.stroke();
  }

  function drawIllustratedSkater(facing, baseFacing, stride, isTwirling, isStopping) {
    const pomLocalX = facing === baseFacing ? skater.pomX : -skater.pomX;

    // Back leg & back arm (behind torso)
    drawSkateLeg(-facing * 1.6, -13.6, stride + Math.PI, facing, false, isStopping);
    drawWinterArm(-facing * 3.4, -20.0, stride, facing, isTwirling, false, isStopping);

    // Layered winter coat with fur hem, belt, gold buckle & festive buttons
    drawWinterCoat(facing);

    // Front gliding / push-off leg with cuffed skate boot & gleaming metallic blade
    drawSkateLeg(facing * 1.5, -13.4, stride, facing, true, isStopping);

    // Cozy striped scarf neck wrap
    drawScarfNeckWrap(facing);

    // Expressive illustrated head, warm hair/bangs, glossy/happy eyes, rosy cheeks & smile
    drawSkaterHeadAndHair(facing, isTwirling || skater.hopHeight > 1.5);

    // Plush red Santa hat with fluffy fur brim & springy bobbing pom-pom
    drawSantaHat(facing, pomLocalX, skater.pomY);

    // Front counter-swinging arm with fur cuff & festive red mitten
    drawWinterArm(facing * 3.1, -19.6, stride + Math.PI, facing, isTwirling, true, isStopping);
  }

  function selectSpriteFrame(isTwirling, isStopping) {
    const frames = customSprite.frames;
    if (frames <= 1) return 0;
    if (frames === 4) {
      // Frame 2: joyful airborne hop/twirl
      if (isTwirling || skater.hopHeight > 1.5) return 2;
      // Frame 3: hockey-stop / sharp carve
      if (
        isStopping ||
        skater.stopPauseTimer > 0 ||
        (Math.abs(skater.turnRate) > 1.35 && skater.speed > 70)
      ) {
        return 3;
      }
      // Frame 0 (push-off stride) <-> Frame 1 (graceful glide)
      if (skater.speed > 20 && Math.sin(skater.stridePhase) < -0.15) {
        return 0;
      }
      return 1;
    }
    return Math.floor(Math.abs(skater.stridePhase) * 0.8) % frames;
  }

  function drawCustomSprite(facing, isTwirling, isStopping) {
    const w = customSprite.width;
    const h = customSprite.height;
    const img = customSprite.image;
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    if ("imageSmoothingQuality" in ctx) {
      ctx.imageSmoothingQuality = "high";
    }
    ctx.scale(facing, 1);
    if (customSprite.frames > 1) {
      const natW = img.naturalWidth || img.width || 0;
      const natH = img.naturalHeight || img.height || 0;
      const frameIdx = selectSpriteFrame(isTwirling, isStopping);
      const frameW = natW / customSprite.frames;
      ctx.drawImage(
        img,
        frameIdx * frameW,
        0,
        frameW,
        natH,
        -w * 0.5,
        -h * customSprite.anchorY,
        w,
        h,
      );
    } else {
      ctx.drawImage(
        img,
        -w * 0.5,
        -h * customSprite.anchorY,
        w,
        h,
      );
    }
    ctx.restore();
  }

  function drawSkater() {
    const bob = skater.speed > 12
      ? Math.abs(Math.sin(skater.stridePhase)) * 2.1
      : Math.sin(performance.now() * 0.004) * 0.7;
    const depthScale = getSkaterDepthScale(skater.y);
    const shadowScale = clamp(1 - skater.hopHeight * 0.025, 0.55, 1) * depthScale;
    const useSprite = Boolean(customSprite.loaded && customSprite.image);

    const baseFacing = skater.facingBlend >= 0 ? 1 : -1;
    const isStopping = skater.stopTimer > 0;
    const speedRatio = clamp(skater.speed / 135, 0, 1);
    const forwardLean = useSprite
      ? 0
      : (isStopping ? -baseFacing * 0.18 : baseFacing * speedRatio * 0.12);
    const bodyTilt = useSprite ? skater.bankAngle * 0.65 : skater.bankAngle + forwardLean;

    let facing = baseFacing;
    let spinScaleX = 1;
    const isTwirling = skater.twirlTimer > 0;
    if (isTwirling) {
      const p = 1 - skater.twirlTimer / skater.twirlDuration;
      const cosSpin = Math.cos(p * Math.PI * 2 * skater.twirlDir);
      spinScaleX = Math.max(0.28, Math.abs(cosSpin));
      facing = cosSpin >= 0 ? facing : -facing;
    }

    // 1. Vertical mirror reflection of the skater on the icy surface
    const rink = getRinkMetrics();
    const reflAlpha = palette.reflectionAlpha * clamp(1 - skater.hopHeight * 0.032, 0.35, 1);
    ctx.save();
    traceIceRinkPath(rink);
    ctx.clip();
    ctx.globalAlpha = reflAlpha;
    ctx.translate(skater.x, skater.y + 3.0 + (skater.hopHeight + bob) * 0.72);
    ctx.scale(depthScale, -depthScale * 0.58);
    ctx.rotate(-bodyTilt * 0.7);
    if (isTwirling) {
      ctx.scale(spinScaleX, 1);
    }
    if (useSprite) {
      drawCustomSprite(facing, isTwirling, isStopping);
    } else {
      ctx.scale(SKATER_SCALE, SKATER_SCALE);
      const stride = skater.speed > 12 ? skater.stridePhase : 0.35;
      drawIllustratedSkater(facing, baseFacing, stride, isTwirling, isStopping);
    }
    ctx.restore();

    // 2. Soft contact shadow on the ice
    ctx.save();
    ctx.fillStyle = palette.shadow;
    ctx.beginPath();
    ctx.ellipse(
      skater.x,
      skater.y + 3.2,
      (useSprite ? 19.0 : 15.2) * shadowScale,
      (useSprite ? 4.8 : 4.4) * shadowScale,
      0,
      0,
      Math.PI * 2,
    );
    ctx.fill();
    ctx.restore();

    // 3. Trailing festive striped scarf (drawn for Canvas-illustrated skater)
    if (!useSprite) {
      drawScarf();
    }

    // 4. Skater body with perspective depth scale, glide posture & turn banking
    ctx.save();
    ctx.translate(skater.x, skater.y - skater.hopHeight - bob);
    ctx.scale(depthScale, depthScale);
    ctx.rotate(bodyTilt);
    if (isTwirling) {
      ctx.scale(spinScaleX, 1);
    }

    if (useSprite) {
      drawCustomSprite(facing, isTwirling, isStopping);
    } else {
      ctx.scale(SKATER_SCALE, SKATER_SCALE);
      const stride = skater.speed > 12 ? skater.stridePhase : 0.35;
      drawIllustratedSkater(facing, baseFacing, stride, isTwirling, isStopping);
    }

    ctx.restore();
  }

  function renderFrame(ts) {
    if (destroyed || !enabled || document.hidden) {
      rafId = null;
      return;
    }

    if (!lastTs) lastTs = ts;
    const dt = Math.min((ts - lastTs) / 1000, FIXED_DT_CAP);
    lastTs = ts;

    updateSkater(dt, ts);
    updateParticles(dt, ts);
    updateCardMelts(dt);

    ctx.clearRect(0, 0, viewW, viewH);
    // Bold full-page frozen ice sheet, diagonal sheen & crystalline frost cracks
    drawFullPageFrost(ts);
    // Lower translucent icy skating rink plane, perspective frost bands & crystalline rim
    drawIceRink(ts);
    // Smoothly melt/clear the ice & frost overlay off hovered/focused cards
    drawCardMeltCutouts(ts);
    // Background & midground full-page snow
    drawSnowflakes(0, 1);
    // Luminous dual-blade skate marks carved on the ice
    drawTrails();
    // Skater + vertical ice reflection + contact shadow
    drawSkater();
    // Frosty ice-crystal spray puffs & twirl sparkles
    drawSparkles();
    // Crisp foreground 6-arm crystal snowflakes across the whole viewport
    drawSnowflakes(2, 2);

    rafId = window.requestAnimationFrame(renderFrame);
  }

  function resizeCanvas() {
    if (!canvas || !ctx) return;
    viewW = Math.max(320, window.innerWidth || 1024);
    viewH = Math.max(320, window.innerHeight || 768);
    dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.round(viewW * dpr);
    canvas.height = Math.round(viewH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const rink = getRinkMetrics();
    skater.x = clamp(skater.x, 32, viewW - 32);
    skater.y = clamp(skater.y, rink.skateMinY, rink.skateMaxY);
    skater.trailBreak = true;
    syncSnowflakeCount();
    refreshMeltedCardRects();
  }

  function ensureCanvas() {
    if (canvas) return;
    canvas = document.createElement("canvas");
    canvas.className = "holiday-skater-canvas";
    canvas.setAttribute("aria-hidden", "true");
    document.body.appendChild(canvas);
    ctx = canvas.getContext("2d");
    resizeCanvas();
    initScarf();
    pickWaypoint();
  }

  function startLoop() {
    if (destroyed || !enabled || document.hidden) return;
    ensureCanvas();
    canvas.classList.remove("hidden");
    if (!rafId) {
      lastTs = 0;
      rafId = window.requestAnimationFrame(renderFrame);
    }
  }

  function stopLoop(clearCanvas) {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastTs = 0;
    if (clearCanvas && canvas && ctx) {
      ctx.clearRect(0, 0, viewW, viewH);
      canvas.classList.add("hidden");
    }
  }

  function syncToggleButtons() {
    for (let i = 0; i < toggleButtons.length; i += 1) {
      const btn = toggleButtons[i];
      btn.setAttribute("aria-pressed", enabled ? "true" : "false");
      btn.classList.toggle("is-active", enabled);
      const label = enabled ? "关闭圣诞滑冰特效" : "开启圣诞滑冰特效";
      btn.title = enabled ? "圣诞滑冰特效：已开启（点击关闭）" : "圣诞滑冰特效：已关闭（点击开启）";
      btn.setAttribute("aria-label", label);
    }
  }

  function syncDocumentIceClass() {
    if (document.documentElement && document.documentElement.classList) {
      document.documentElement.classList.toggle("holiday-ice-active", Boolean(enabled && !destroyed));
    }
  }

  function setEnabled(nextEnabled, options) {
    const opts = options || {};
    const next = Boolean(nextEnabled);
    enabled = next;

    if (opts.persist !== false) {
      writeStorage(STORAGE_KEY, next ? "on" : "off");
    }

    syncToggleButtons();
    syncDocumentIceClass();

    if (enabled) {
      startLoop();
    } else {
      clearAllCardMelts();
      stopLoop(true);
    }

    if (opts.announce && window.LiveAnnouncer && typeof window.LiveAnnouncer.announce === "function") {
      window.LiveAnnouncer.announce(enabled ? "已开启圣诞滑冰特效" : "已关闭圣诞滑冰特效", "polite");
    }

    return enabled;
  }

  function toggle() {
    return setEnabled(!enabled, { persist: true, announce: true });
  }

  function buildSnowflakeIconSvg() {
    return (
      '<svg class="holiday-toggle-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<line x1="12" y1="2.5" x2="12" y2="21.5"/>' +
      '<line x1="3.8" y1="7.2" x2="20.2" y2="16.8"/>' +
      '<line x1="20.2" y1="7.2" x2="3.8" y2="16.8"/>' +
      '<polyline points="9.5 4.8 12 7.2 14.5 4.8"/>' +
      '<polyline points="9.5 19.2 12 16.8 14.5 19.2"/>' +
      '<polyline points="5.2 10.6 7.8 9.6 7.2 6.8"/>' +
      '<polyline points="18.8 13.4 16.2 14.4 16.8 17.2"/>' +
      '<polyline points="16.8 6.8 16.2 9.6 18.8 10.6"/>' +
      '<polyline points="7.2 17.2 7.8 14.4 5.2 13.4"/>' +
      "</svg>"
    );
  }

  function mountToggleControl() {
    if (destroyed || document.querySelector("[data-holiday-toggle]")) return;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("data-holiday-toggle", "1");

    const themeTrigger = document.querySelector("[data-theme-picker]");
    const anchor = themeTrigger ? (themeTrigger.closest(".theme-picker") || themeTrigger) : null;

    if (anchor && anchor.parentNode) {
      const parent = anchor.parentNode;
      const inOverflow = Boolean(anchor.closest(".header-overflow-menu"));
      btn.className = "icon-btn holiday-toggle-btn";
      btn.innerHTML =
        buildSnowflakeIconSvg() +
        (inOverflow ? '<span class="overflow-item-label">圣诞滑冰</span>' : "") +
        '<span class="holiday-toggle-dot" aria-hidden="true"></span>';

      if (parent.classList && parent.classList.contains("portal-header-inner")) {
        const group = document.createElement("div");
        group.className = "portal-header-right holiday-header-group";
        parent.insertBefore(group, anchor);
        group.appendChild(btn);
        group.appendChild(anchor);
      } else {
        parent.insertBefore(btn, anchor);
      }
    } else {
      btn.className = "holiday-toggle-btn holiday-toggle-fab";
      btn.innerHTML =
        buildSnowflakeIconSvg() +
        '<span class="holiday-toggle-label">圣诞滑冰</span>' +
        '<span class="holiday-toggle-dot" aria-hidden="true"></span>';
      document.body.appendChild(btn);
    }

    btn.addEventListener("click", function () {
      toggle();
    });

    toggleButtons.push(btn);
    syncToggleButtons();
  }

  function handleThemeChange(nextTheme) {
    activeTheme = typeof nextTheme === "string" && PALETTES[nextTheme] ? nextTheme : detectActiveTheme();
    palette = getPalette(activeTheme);
  }

  function onThemeEvent(e) {
    if (e && e.detail && e.detail.theme) {
      handleThemeChange(e.detail.theme);
    } else {
      handleThemeChange(detectActiveTheme());
    }
  }

  function onPointerMove(e) {
    if (!enabled || !e) return;
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.active = true;
    pointer.lastMoveTime = performance.now();
    if (e.pointerType !== "touch") {
      hoveredCardEl = resolveCardFromEvent(e);
      syncActiveCardTargets();
    }
  }

  function onPointerOver(e) {
    if (!enabled || !e || e.pointerType === "touch") return;
    hoveredCardEl = resolveCardFromEvent(e);
    syncActiveCardTargets();
  }

  function onPointerLeave() {
    hoveredCardEl = null;
    syncActiveCardTargets();
  }

  function onPointerDown(e) {
    if (!enabled || !e) return;
    const targetCard = resolveCardFromEvent(e);
    if (e.pointerType === "touch" || e.pointerType === "pen") {
      tappedCardEl = targetCard;
    } else {
      hoveredCardEl = targetCard;
      tappedCardEl = null;
    }
    syncActiveCardTargets();

    const dx = e.clientX - skater.x;
    const dy = e.clientY - skater.y;
    if (dx * dx + dy * dy <= 165 * 165) {
      triggerTwirl(dx >= 0 ? 1 : -1);
      emitIceSpray(skater.x, skater.y - 8, Math.atan2(dy, dx), 8, 1.1);
    }
  }

  function onFocusIn(e) {
    if (!enabled || !e) return;
    focusedCardEl = resolveCardElement(e.target);
    syncActiveCardTargets();
  }

  function onFocusOut(e) {
    if (!enabled) return;
    focusedCardEl = e && e.relatedTarget ? resolveCardElement(e.relatedTarget) : null;
    syncActiveCardTargets();
  }

  function onScroll() {
    if (!enabled || meltedCards.size === 0) return;
    refreshMeltedCardRects();
  }

  function onWindowBlur() {
    hoveredCardEl = null;
    syncActiveCardTargets();
  }

  function onVisibilityChange() {
    if (destroyed) return;
    if (document.hidden) {
      stopLoop(false);
    } else if (enabled) {
      startLoop();
    }
  }

  function onResize() {
    if (resizeTimer) window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(function () {
      resizeTimer = null;
      resizeCanvas();
    }, 80);
  }

  function onStorage(e) {
    if (!e || e.key !== STORAGE_KEY) return;
    if (e.newValue === "on" && !enabled) {
      setEnabled(true, { persist: false });
    } else if (e.newValue === "off" && enabled) {
      setEnabled(false, { persist: false });
    }
  }

  function init() {
    if (destroyed) return;
    handleThemeChange(detectActiveTheme());
    mountToggleControl();
    if (!customSprite.url) {
      setSprite("default");
    }

    if (window.MedicalQuizTheme && typeof window.MedicalQuizTheme.onChange === "function") {
      unsubscribeTheme = window.MedicalQuizTheme.onChange(handleThemeChange);
    }
    window.addEventListener("mq-theme-change", onThemeEvent);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerover", onPointerOver, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    window.addEventListener("blur", onWindowBlur);
    window.addEventListener("storage", onStorage);
    document.addEventListener("pointerleave", onPointerLeave, { passive: true });
    document.addEventListener("focusin", onFocusIn, { passive: true });
    document.addEventListener("focusout", onFocusOut, { passive: true });
    document.addEventListener("visibilitychange", onVisibilityChange);
    syncDocumentIceClass();

    if (enabled && !document.hidden) {
      startLoop();
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearAllCardMelts();
    syncDocumentIceClass();
    stopLoop(true);
    if (resizeTimer) {
      window.clearTimeout(resizeTimer);
      resizeTimer = null;
    }
    if (unsubscribeTheme) {
      unsubscribeTheme();
      unsubscribeTheme = null;
    }
    window.removeEventListener("mq-theme-change", onThemeEvent);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerover", onPointerOver);
    window.removeEventListener("pointerdown", onPointerDown);
    window.removeEventListener("resize", onResize);
    window.removeEventListener("scroll", onScroll, { capture: true });
    window.removeEventListener("blur", onWindowBlur);
    window.removeEventListener("storage", onStorage);
    document.removeEventListener("pointerleave", onPointerLeave);
    document.removeEventListener("focusin", onFocusIn);
    document.removeEventListener("focusout", onFocusOut);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    if (canvas && canvas.parentNode) {
      canvas.parentNode.removeChild(canvas);
    }
    canvas = null;
    ctx = null;
    customSprite.token += 1;
    customSprite.image = null;
    customSprite.loaded = false;
    while (toggleButtons.length > 0) {
      const btn = toggleButtons.pop();
      if (btn && btn.parentNode) {
        btn.parentNode.removeChild(btn);
      }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }

  window.MedicalQuizHoliday = {
    STORAGE_KEY,
    CARD_SELECTOR,
    PALETTES,
    getPalette,
    getRinkMetrics,
    isEnabled: function () { return enabled; },
    setEnabled,
    toggle,
    setSprite,
    getSprite,
    get spriteUrl() { return customSprite.url; },
    set spriteUrl(nextUrl) { setSprite(nextUrl); },
    getState: function () {
      const melted = getMeltedCardsSnapshot();
      return {
        enabled,
        theme: activeTheme,
        running: Boolean(rafId),
        reducedMotion: prefersReducedMotion(),
        trailCount: trails.length,
        snowflakeCount: snowflakes.length,
        sparkleCount: sparkles.length,
        skaterX: skater.x,
        skaterY: skater.y,
        rink: getRinkMetrics(),
        spriteUrl: customSprite.url,
        spriteLoaded: customSprite.loaded,
        spriteFrames: customSprite.frames,
        hasActiveCard: Boolean(hoveredCardEl || focusedCardEl || tappedCardEl),
        activeCardCount: melted.length,
        meltedCards: melted,
      };
    },
    destroy,
  };
})();
