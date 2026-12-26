/* Festive Illustrated Christmas Ice-Skater Canvas Overlay (Google AI Studio-inspired).
 * Zero external dependencies, CSP-safe, full file:// compatibility, 5-theme aware.
 * Respects prefers-reduced-motion, pauses on document.hidden, syncs across tabs,
 * exposes a header toggle button, and auto-sunsets after Christmas.
 * Features:
 *   - Bold full-page frozen glacial ice surface with crystalline cracks, specular sheen & reflections
 *   - Smooth hover-to-clear / focus-to-clear ice melting on interactive cards & panels
 *   - Multiple concurrent dynamically-spawning skaters with independent randomized paths
 *   - Heavy dramatic 3-layer full-page Christmas snowfall with offscreen sprite caching
 *   - 4-frame animated illustrated sprite sheet by default (with built-in "elf" preset
 *     and window.MedicalQuizHoliday.setSprite hook), gracefully falling back to Canvas rendering.
 */
(function () {
  "use strict";

  const STORAGE_KEY = "medical_quiz_holiday_skater_v1";
  const HOLIDAY_SUNSET_ISO = "2026-12-27T00:00:00+08:00";
  const HOLIDAY_SUNSET_MS = Date.parse(HOLIDAY_SUNSET_ISO);

  const DEFAULT_SPRITE_REL_PATH = "assets/christmas-skater-sheet.png";
  const ELF_SPRITE_REL_PATH = "assets/christmas-skater-elf.png";
  const DEFAULT_SPRITE_WIDTH = 78;
  const DEFAULT_SPRITE_HEIGHT = 78;
  const DEFAULT_SPRITE_ANCHOR_Y = 0.96;

  const MAX_TRAIL_POINTS = 640;
  const TRAIL_LIFETIME = 5.4;
  const MAX_SPARKLES = 180;
  const MAX_SNOWFLAKES_DESKTOP = 210;
  const MAX_SNOWFLAKES_MOBILE = 112;
  const MIN_SKATERS_DESKTOP = 6;
  const MAX_SKATERS_DESKTOP = 8;
  const MIN_SKATERS_MOBILE = 4;
  const MAX_SKATERS_MOBILE = 5;
  const ICE_SURFACE_RATIO = 1;
  const SCARF_SEGMENTS = 8;
  const SCARF_SEG_LEN = 5.4;
  const SKATER_SCALE = 1.24;
  const FIXED_DT_CAP = 0.05;

  const MELT_IN_SPEED = 5.4;
  const MELT_OUT_SPEED = 2.6;
  const MAX_MELT_CARDS = 10;

  const CARD_SELECTOR = [
    "[data-holiday-card]",
    ".course-card",
    ".portal-card",
    ".subject-card",
    ".stat-card",
    ".question-card",
    ".q-card",
    ".panel-card",
    ".card",
    ".home-ch-row",
    ".home-part-panel",
    ".home-ch-table",
    ".admin-panel",
    ".admin-create-card",
    ".admin-card",
    ".microscopy-panel",
    ".microscopy-figure",
    ".microscopy-workspace",
    ".specimen-card",
    ".microscopy-card",
    ".answer-panel",
    ".modal-card",
    ".exam-preview-panel",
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
      trailGlow: "125, 211, 252",
      trailAlpha: 0.56,
      snow: "56, 130, 214",
      snowGlow: "186, 224, 255",
      snowCore: "255, 255, 255",
      snowAlpha: 0.86,
      sparkle: "37, 99, 235",
      sparkleGold: "245, 158, 11",
      sparkleCore: "255, 255, 255",
      iceTop: "rgba(186, 228, 255, 0.34)",
      iceMid: "rgba(136, 202, 252, 0.42)",
      iceBottom: "rgba(96, 176, 246, 0.52)",
      iceVignette: "rgba(125, 198, 255, 0.42)",
      iceRim: "rgba(255, 255, 255, 0.94)",
      iceRimStroke: "rgba(37, 99, 235, 0.52)",
      iceRimGlow: "rgba(125, 211, 252, 0.52)",
      iceMeltRim: "rgba(255, 255, 255, 0.95)",
      iceMeltGlow: "rgba(59, 130, 246, 0.44)",
      iceSheen: "255, 255, 255",
      iceSheenAlpha: 0.34,
      iceCrack: "rgba(37, 99, 235, 0.32)",
      iceCrackHighlight: "rgba(255, 255, 255, 0.84)",
      iceScuff: "rgba(255, 255, 255, 0.48)",
      iceGlint: "rgba(255, 255, 255, 0.94)",
      reflectionAlpha: 0.34,
      shadow: "rgba(17, 34, 64, 0.24)",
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
      trailAlpha: 0.52,
      snow: "78, 114, 158",
      snowGlow: "194, 214, 236",
      snowCore: "255, 253, 248",
      snowAlpha: 0.84,
      sparkle: "40, 75, 122",
      sparkleGold: "217, 138, 22",
      sparkleCore: "255, 251, 240",
      iceTop: "rgba(196, 222, 246, 0.34)",
      iceMid: "rgba(150, 192, 232, 0.42)",
      iceBottom: "rgba(112, 166, 214, 0.50)",
      iceVignette: "rgba(148, 190, 228, 0.40)",
      iceRim: "rgba(255, 253, 248, 0.94)",
      iceRimStroke: "rgba(40, 82, 132, 0.48)",
      iceRimGlow: "rgba(156, 194, 228, 0.48)",
      iceMeltRim: "rgba(255, 253, 248, 0.94)",
      iceMeltGlow: "rgba(64, 112, 168, 0.42)",
      iceSheen: "255, 253, 248",
      iceSheenAlpha: 0.32,
      iceCrack: "rgba(40, 82, 132, 0.30)",
      iceCrackHighlight: "rgba(255, 253, 248, 0.82)",
      iceScuff: "rgba(255, 253, 248, 0.44)",
      iceGlint: "rgba(255, 253, 248, 0.92)",
      reflectionAlpha: 0.32,
      shadow: "rgba(38, 32, 25, 0.22)",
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
      trailAlpha: 0.52,
      snow: "20, 132, 122",
      snowGlow: "167, 243, 228",
      snowCore: "255, 255, 255",
      snowAlpha: 0.84,
      sparkle: "13, 148, 136",
      sparkleGold: "245, 158, 11",
      sparkleCore: "255, 255, 255",
      iceTop: "rgba(180, 238, 238, 0.34)",
      iceMid: "rgba(124, 218, 220, 0.42)",
      iceBottom: "rgba(82, 194, 204, 0.50)",
      iceVignette: "rgba(94, 214, 212, 0.40)",
      iceRim: "rgba(248, 255, 254, 0.94)",
      iceRimStroke: "rgba(15, 118, 110, 0.48)",
      iceRimGlow: "rgba(94, 234, 212, 0.48)",
      iceMeltRim: "rgba(248, 255, 254, 0.95)",
      iceMeltGlow: "rgba(20, 184, 166, 0.44)",
      iceSheen: "248, 255, 254",
      iceSheenAlpha: 0.32,
      iceCrack: "rgba(15, 118, 110, 0.30)",
      iceCrackHighlight: "rgba(255, 255, 255, 0.84)",
      iceScuff: "rgba(255, 255, 255, 0.46)",
      iceGlint: "rgba(255, 255, 255, 0.94)",
      reflectionAlpha: 0.32,
      shadow: "rgba(18, 38, 32, 0.22)",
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
      trail: "196, 238, 255",
      trailHighlight: "255, 255, 255",
      trailGlow: "56, 189, 248",
      trailAlpha: 0.72,
      snow: "236, 248, 255",
      snowGlow: "147, 210, 255",
      snowCore: "255, 255, 255",
      snowAlpha: 0.96,
      sparkle: "165, 224, 255",
      sparkleGold: "251, 191, 36",
      sparkleCore: "255, 255, 255",
      iceTop: "rgba(112, 202, 255, 0.24)",
      iceMid: "rgba(52, 152, 236, 0.34)",
      iceBottom: "rgba(136, 214, 255, 0.44)",
      iceVignette: "rgba(186, 234, 255, 0.44)",
      iceRim: "rgba(236, 250, 255, 0.94)",
      iceRimStroke: "rgba(125, 211, 252, 0.76)",
      iceRimGlow: "rgba(56, 189, 248, 0.56)",
      iceMeltRim: "rgba(214, 244, 255, 0.95)",
      iceMeltGlow: "rgba(56, 189, 248, 0.58)",
      iceSheen: "228, 248, 255",
      iceSheenAlpha: 0.24,
      iceCrack: "rgba(186, 234, 255, 0.56)",
      iceCrackHighlight: "rgba(255, 255, 255, 0.88)",
      iceScuff: "rgba(224, 246, 255, 0.32)",
      iceGlint: "rgba(255, 255, 255, 0.96)",
      reflectionAlpha: 0.46,
      shadow: "rgba(0, 6, 18, 0.48)",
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
      trail: "180, 236, 255",
      trailHighlight: "255, 255, 255",
      trailGlow: "56, 189, 248",
      trailAlpha: 0.74,
      snow: "230, 246, 255",
      snowGlow: "125, 211, 252",
      snowCore: "255, 255, 255",
      snowAlpha: 0.96,
      sparkle: "148, 218, 255",
      sparkleGold: "252, 211, 77",
      sparkleCore: "255, 255, 255",
      iceTop: "rgba(104, 206, 255, 0.26)",
      iceMid: "rgba(38, 148, 232, 0.36)",
      iceBottom: "rgba(122, 212, 255, 0.46)",
      iceVignette: "rgba(165, 232, 255, 0.46)",
      iceRim: "rgba(232, 248, 255, 0.96)",
      iceRimStroke: "rgba(125, 211, 252, 0.80)",
      iceRimGlow: "rgba(56, 189, 248, 0.60)",
      iceMeltRim: "rgba(208, 244, 255, 0.96)",
      iceMeltGlow: "rgba(56, 189, 248, 0.62)",
      iceSheen: "224, 248, 255",
      iceSheenAlpha: 0.26,
      iceCrack: "rgba(176, 234, 255, 0.58)",
      iceCrackHighlight: "rgba(255, 255, 255, 0.90)",
      iceScuff: "rgba(212, 244, 255, 0.34)",
      iceGlint: "rgba(255, 255, 255, 0.96)",
      reflectionAlpha: 0.48,
      shadow: "rgba(3, 10, 22, 0.52)",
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
    cyberpunk: {
      scheme: "dark",
      trail: "0, 240, 255",
      trailHighlight: "255, 255, 255",
      trailGlow: "255, 42, 133",
      trailAlpha: 0.78,
      snow: "180, 248, 255",
      snowGlow: "0, 240, 255",
      snowCore: "255, 255, 255",
      snowAlpha: 0.96,
      sparkle: "0, 240, 255",
      sparkleGold: "255, 42, 133",
      sparkleCore: "255, 255, 255",
      iceTop: "rgba(0, 240, 255, 0.22)",
      iceMid: "rgba(42, 24, 96, 0.38)",
      iceBottom: "rgba(255, 42, 133, 0.36)",
      iceVignette: "rgba(0, 240, 255, 0.42)",
      iceRim: "rgba(220, 254, 255, 0.96)",
      iceRimStroke: "rgba(0, 240, 255, 0.85)",
      iceRimGlow: "rgba(255, 42, 133, 0.6)",
      iceMeltRim: "rgba(180, 252, 255, 0.96)",
      iceMeltGlow: "rgba(0, 240, 255, 0.65)",
      iceSheen: "190, 252, 255",
      iceSheenAlpha: 0.26,
      iceCrack: "rgba(0, 240, 255, 0.6)",
      iceCrackHighlight: "rgba(255, 255, 255, 0.9)",
      iceScuff: "rgba(255, 180, 225, 0.34)",
      iceGlint: "rgba(255, 255, 255, 0.98)",
      reflectionAlpha: 0.5,
      shadow: "rgba(4, 2, 12, 0.58)",
      coat: "#00D8E8",
      coatShade: "#007A8C",
      coatHighlight: "#80F8FF",
      belt: "#090714",
      gold: "#FFD60A",
      goldHighlight: "#FFF7B2",
      pants: "#1F1A3D",
      hair: "#7C4B2A",
      hairHighlight: "#AD7043",
      skin: "#FDE0C6",
      skinShade: "#EFBA92",
      hat: "#FF2A85",
      hatShade: "#B31259",
      hatHighlight: "#FF85B8",
      scarfMain: "#FF2A85",
      scarfStripe: "#00F0FF",
      fur: "#F2F6FF",
      furShade: "#BFD8F8",
      furStroke: "rgba(0, 240, 255, 0.48)",
      cheek: "rgba(255, 42, 133, 0.55)",
      eye: "#07060F",
      eyeSparkle: "#FFFFFF",
      boot: "#1F1A3D",
      bootHighlight: "#544891",
      blade: "#80F8FF",
      bladeGlint: "#FFFFFF",
      mitten: "#FF2A85",
      mittenShade: "#B31259",
      outline: "#07060F",
    },
    brutalist: {
      scheme: "light",
      trail: "29, 57, 246",
      trailHighlight: "255, 255, 255",
      trailGlow: "255, 230, 0",
      trailAlpha: 0.6,
      snow: "29, 57, 246",
      snowGlow: "255, 230, 0",
      snowCore: "255, 255, 255",
      snowAlpha: 0.88,
      sparkle: "29, 57, 246",
      sparkleGold: "255, 230, 0",
      sparkleCore: "255, 255, 255",
      iceTop: "rgba(255, 230, 0, 0.28)",
      iceMid: "rgba(180, 210, 255, 0.42)",
      iceBottom: "rgba(120, 165, 255, 0.5)",
      iceVignette: "rgba(29, 57, 246, 0.34)",
      iceRim: "rgba(255, 255, 255, 0.96)",
      iceRimStroke: "rgba(9, 9, 11, 0.65)",
      iceRimGlow: "rgba(255, 230, 0, 0.55)",
      iceMeltRim: "rgba(255, 255, 255, 0.96)",
      iceMeltGlow: "rgba(29, 57, 246, 0.45)",
      iceSheen: "255, 255, 255",
      iceSheenAlpha: 0.34,
      iceCrack: "rgba(9, 9, 11, 0.34)",
      iceCrackHighlight: "rgba(255, 255, 255, 0.86)",
      iceScuff: "rgba(255, 255, 255, 0.5)",
      iceGlint: "rgba(255, 255, 255, 0.96)",
      reflectionAlpha: 0.34,
      shadow: "rgba(9, 9, 11, 0.28)",
      coat: "#1D39F6",
      coatShade: "#1226B8",
      coatHighlight: "#6B82FF",
      belt: "#09090B",
      gold: "#FFE600",
      goldHighlight: "#FFF9B0",
      pants: "#09090B",
      hair: "#5C3A21",
      hairHighlight: "#8B5A2B",
      skin: "#FDE2C8",
      skinShade: "#F2C09B",
      hat: "#FF3B00",
      hatShade: "#B82800",
      hatHighlight: "#FF7E57",
      scarfMain: "#FFE600",
      scarfStripe: "#09090B",
      fur: "#FFFFFF",
      furShade: "#E4E4E7",
      furStroke: "rgba(9, 9, 11, 0.5)",
      cheek: "rgba(255, 59, 0, 0.48)",
      eye: "#09090B",
      eyeSparkle: "#FFFFFF",
      boot: "#09090B",
      bootHighlight: "#3F3F46",
      blade: "#52525B",
      bladeGlint: "#FFFFFF",
      mitten: "#FF3B00",
      mittenShade: "#B82800",
      outline: "#09090B",
    },
    terminal: {
      scheme: "dark",
      trail: "57, 255, 110",
      trailHighlight: "210, 255, 220",
      trailGlow: "57, 255, 110",
      trailAlpha: 0.72,
      snow: "190, 255, 205",
      snowGlow: "57, 255, 110",
      snowCore: "235, 255, 240",
      snowAlpha: 0.94,
      sparkle: "57, 255, 110",
      sparkleGold: "255, 184, 0",
      sparkleCore: "235, 255, 240",
      iceTop: "rgba(57, 255, 110, 0.2)",
      iceMid: "rgba(20, 110, 48, 0.34)",
      iceBottom: "rgba(57, 255, 110, 0.36)",
      iceVignette: "rgba(57, 255, 110, 0.38)",
      iceRim: "rgba(210, 255, 220, 0.94)",
      iceRimStroke: "rgba(57, 255, 110, 0.78)",
      iceRimGlow: "rgba(57, 255, 110, 0.52)",
      iceMeltRim: "rgba(210, 255, 220, 0.95)",
      iceMeltGlow: "rgba(57, 255, 110, 0.58)",
      iceSheen: "210, 255, 220",
      iceSheenAlpha: 0.24,
      iceCrack: "rgba(57, 255, 110, 0.54)",
      iceCrackHighlight: "rgba(230, 255, 236, 0.88)",
      iceScuff: "rgba(180, 255, 198, 0.3)",
      iceGlint: "rgba(235, 255, 240, 0.96)",
      reflectionAlpha: 0.44,
      shadow: "rgba(2, 10, 4, 0.56)",
      coat: "#22C55E",
      coatShade: "#15803D",
      coatHighlight: "#86EFAC",
      belt: "#052E16",
      gold: "#FFB800",
      goldHighlight: "#FEF08A",
      pants: "#14532D",
      hair: "#784828",
      hairHighlight: "#A86B3E",
      skin: "#FDE0C6",
      skinShade: "#EFBA92",
      hat: "#EF4444",
      hatShade: "#B91C1C",
      hatHighlight: "#FCA5A5",
      scarfMain: "#39FF6E",
      scarfStripe: "#052E16",
      fur: "#ECFDF5",
      furShade: "#BBF7D0",
      furStroke: "rgba(57, 255, 110, 0.42)",
      cheek: "rgba(248, 113, 113, 0.52)",
      eye: "#050A06",
      eyeSparkle: "#FFFFFF",
      boot: "#166534",
      bootHighlight: "#4ADE80",
      blade: "#BBF7D0",
      bladeGlint: "#FFFFFF",
      mitten: "#EF4444",
      mittenShade: "#B91C1C",
      outline: "#050A06",
    },
    editorial: {
      scheme: "light",
      trail: "185, 28, 44",
      trailHighlight: "255, 253, 248",
      trailGlow: "236, 174, 180",
      trailAlpha: 0.5,
      snow: "140, 56, 64",
      snowGlow: "234, 200, 204",
      snowCore: "255, 253, 248",
      snowAlpha: 0.84,
      sparkle: "185, 28, 44",
      sparkleGold: "194, 120, 18",
      sparkleCore: "255, 253, 248",
      iceTop: "rgba(218, 228, 240, 0.34)",
      iceMid: "rgba(182, 200, 220, 0.42)",
      iceBottom: "rgba(148, 174, 202, 0.5)",
      iceVignette: "rgba(185, 28, 44, 0.24)",
      iceRim: "rgba(255, 253, 248, 0.94)",
      iceRimStroke: "rgba(185, 28, 44, 0.46)",
      iceRimGlow: "rgba(226, 170, 176, 0.44)",
      iceMeltRim: "rgba(255, 253, 248, 0.94)",
      iceMeltGlow: "rgba(185, 28, 44, 0.38)",
      iceSheen: "255, 253, 248",
      iceSheenAlpha: 0.32,
      iceCrack: "rgba(87, 77, 67, 0.28)",
      iceCrackHighlight: "rgba(255, 253, 248, 0.82)",
      iceScuff: "rgba(255, 253, 248, 0.44)",
      iceGlint: "rgba(255, 253, 248, 0.92)",
      reflectionAlpha: 0.32,
      shadow: "rgba(23, 20, 18, 0.22)",
      coat: "#B91C2C",
      coatShade: "#7F121D",
      coatHighlight: "#E05A68",
      belt: "#171412",
      gold: "#C27812",
      goldHighlight: "#FDE68A",
      pants: "#29231E",
      hair: "#4A2E1B",
      hairHighlight: "#754C2E",
      skin: "#FBDCC0",
      skinShade: "#EBB891",
      hat: "#B91C2C",
      hatShade: "#7F121D",
      hatHighlight: "#E05A68",
      scarfMain: "#171412",
      scarfStripe: "#FFFDF8",
      fur: "#FFFDF8",
      furShade: "#EAE2D3",
      furStroke: "rgba(23, 20, 18, 0.3)",
      cheek: "rgba(185, 28, 44, 0.42)",
      eye: "#171412",
      eyeSparkle: "#FFFDF8",
      boot: "#29231E",
      bootHighlight: "#574D43",
      blade: "#6B7280",
      bladeGlint: "#FFFDF8",
      mitten: "#B91C2C",
      mittenShade: "#7F121D",
      outline: "#171412",
    },
    synthwave: {
      scheme: "dark",
      trail: "255, 95, 162",
      trailHighlight: "255, 245, 252",
      trailGlow: "56, 232, 255",
      trailAlpha: 0.76,
      snow: "248, 224, 255",
      snowGlow: "255, 95, 162",
      snowCore: "255, 255, 255",
      snowAlpha: 0.96,
      sparkle: "255, 95, 162",
      sparkleGold: "255, 184, 77",
      sparkleCore: "255, 255, 255",
      iceTop: "rgba(255, 95, 162, 0.24)",
      iceMid: "rgba(123, 63, 201, 0.36)",
      iceBottom: "rgba(56, 232, 255, 0.4)",
      iceVignette: "rgba(255, 95, 162, 0.42)",
      iceRim: "rgba(252, 235, 255, 0.96)",
      iceRimStroke: "rgba(255, 95, 162, 0.8)",
      iceRimGlow: "rgba(56, 232, 255, 0.58)",
      iceMeltRim: "rgba(252, 235, 255, 0.96)",
      iceMeltGlow: "rgba(255, 95, 162, 0.6)",
      iceSheen: "252, 235, 255",
      iceSheenAlpha: 0.26,
      iceCrack: "rgba(255, 160, 210, 0.56)",
      iceCrackHighlight: "rgba(255, 255, 255, 0.9)",
      iceScuff: "rgba(230, 210, 255, 0.34)",
      iceGlint: "rgba(255, 255, 255, 0.96)",
      reflectionAlpha: 0.48,
      shadow: "rgba(12, 4, 24, 0.54)",
      coat: "#FF5FA2",
      coatShade: "#B8286B",
      coatHighlight: "#FFB3D4",
      belt: "#1D1038",
      gold: "#FFB84D",
      goldHighlight: "#FFE9B8",
      pants: "#3B236E",
      hair: "#7C4B2A",
      hairHighlight: "#AD7043",
      skin: "#FDE0C6",
      skinShade: "#EFBA92",
      hat: "#38E8FF",
      hatShade: "#0E9EB5",
      hatHighlight: "#A8F6FF",
      scarfMain: "#FFB84D",
      scarfStripe: "#FF5FA2",
      fur: "#FAF5FF",
      furShade: "#DDD6FE",
      furStroke: "rgba(255, 95, 162, 0.45)",
      cheek: "rgba(255, 95, 162, 0.56)",
      eye: "#120924",
      eyeSparkle: "#FFFFFF",
      boot: "#3B236E",
      bootHighlight: "#7B3FC9",
      blade: "#E9D5FF",
      bladeGlint: "#FFFFFF",
      mitten: "#FF5FA2",
      mittenShade: "#B8286B",
      outline: "#120924",
    },
    biolum: {
      scheme: "dark",
      trail: "34, 230, 184",
      trailHighlight: "232, 251, 255",
      trailGlow: "14, 165, 233",
      trailAlpha: 0.74,
      snow: "214, 252, 246",
      snowGlow: "34, 230, 184",
      snowCore: "255, 255, 255",
      snowAlpha: 0.95,
      sparkle: "34, 230, 184",
      sparkleGold: "250, 204, 21",
      sparkleCore: "255, 255, 255",
      iceTop: "rgba(34, 230, 184, 0.24)",
      iceMid: "rgba(14, 116, 144, 0.36)",
      iceBottom: "rgba(34, 230, 184, 0.42)",
      iceVignette: "rgba(34, 230, 184, 0.42)",
      iceRim: "rgba(232, 255, 250, 0.95)",
      iceRimStroke: "rgba(34, 230, 184, 0.78)",
      iceRimGlow: "rgba(14, 165, 233, 0.56)",
      iceMeltRim: "rgba(218, 255, 248, 0.95)",
      iceMeltGlow: "rgba(34, 230, 184, 0.58)",
      iceSheen: "224, 255, 250",
      iceSheenAlpha: 0.26,
      iceCrack: "rgba(130, 245, 224, 0.56)",
      iceCrackHighlight: "rgba(255, 255, 255, 0.9)",
      iceScuff: "rgba(204, 251, 241, 0.32)",
      iceGlint: "rgba(255, 255, 255, 0.96)",
      reflectionAlpha: 0.46,
      shadow: "rgba(2, 12, 16, 0.54)",
      coat: "#14B8A6",
      coatShade: "#0F766E",
      coatHighlight: "#5EEAD4",
      belt: "#042F2E",
      gold: "#FACC15",
      goldHighlight: "#FEF9C3",
      pants: "#134E4A",
      hair: "#784828",
      hairHighlight: "#A86B3E",
      skin: "#FDE0C6",
      skinShade: "#EFBA92",
      hat: "#FB7185",
      hatShade: "#BE123C",
      hatHighlight: "#FDA4AF",
      scarfMain: "#22E6B8",
      scarfStripe: "#042F2E",
      fur: "#F0FDFA",
      furShade: "#CCFBF1",
      furStroke: "rgba(34, 230, 184, 0.44)",
      cheek: "rgba(251, 113, 133, 0.54)",
      eye: "#041016",
      eyeSparkle: "#FFFFFF",
      boot: "#115E59",
      bootHighlight: "#2DD4BF",
      blade: "#CCFBF1",
      bladeGlint: "#FFFFFF",
      mitten: "#FB7185",
      mittenShade: "#BE123C",
      outline: "#041016",
    },
    swiss: {
      scheme: "light",
      trail: "225, 6, 0",
      trailHighlight: "255, 255, 255",
      trailGlow: "225, 6, 0",
      trailAlpha: 0.52,
      snow: "39, 39, 42",
      snowGlow: "161, 161, 170",
      snowCore: "255, 255, 255",
      snowAlpha: 0.82,
      sparkle: "225, 6, 0",
      sparkleGold: "0, 0, 0",
      sparkleCore: "255, 255, 255",
      iceTop: "rgba(228, 228, 231, 0.36)",
      iceMid: "rgba(212, 212, 216, 0.44)",
      iceBottom: "rgba(161, 161, 170, 0.48)",
      iceVignette: "rgba(0, 0, 0, 0.22)",
      iceRim: "rgba(255, 255, 255, 0.96)",
      iceRimStroke: "rgba(0, 0, 0, 0.56)",
      iceRimGlow: "rgba(225, 6, 0, 0.34)",
      iceMeltRim: "rgba(255, 255, 255, 0.96)",
      iceMeltGlow: "rgba(225, 6, 0, 0.38)",
      iceSheen: "255, 255, 255",
      iceSheenAlpha: 0.34,
      iceCrack: "rgba(0, 0, 0, 0.28)",
      iceCrackHighlight: "rgba(255, 255, 255, 0.88)",
      iceScuff: "rgba(255, 255, 255, 0.5)",
      iceGlint: "rgba(255, 255, 255, 0.96)",
      reflectionAlpha: 0.3,
      shadow: "rgba(0, 0, 0, 0.24)",
      coat: "#18181B",
      coatShade: "#000000",
      coatHighlight: "#52525B",
      belt: "#000000",
      gold: "#E10600",
      goldHighlight: "#FCA5A5",
      pants: "#18181B",
      hair: "#3F2A1D",
      hairHighlight: "#6B4A35",
      skin: "#FDE2C8",
      skinShade: "#F2C09B",
      hat: "#E10600",
      hatShade: "#990400",
      hatHighlight: "#F87171",
      scarfMain: "#E10600",
      scarfStripe: "#FFFFFF",
      fur: "#FFFFFF",
      furShade: "#E4E4E7",
      furStroke: "rgba(0, 0, 0, 0.42)",
      cheek: "rgba(225, 6, 0, 0.42)",
      eye: "#000000",
      eyeSparkle: "#FFFFFF",
      boot: "#000000",
      bootHighlight: "#3F3F46",
      blade: "#52525B",
      bladeGlint: "#FFFFFF",
      mitten: "#E10600",
      mittenShade: "#990400",
      outline: "#000000",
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

  function isHolidayExpired() {
    return Date.now() >= HOLIDAY_SUNSET_MS;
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
    if (isHolidayExpired()) return false;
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

  function easeOutCubic(t) {
    const inv = 1 - clamp(t, 0, 1);
    return 1 - inv * inv * inv;
  }

  function drawRoundedRect(context, x, y, w, h, r) {
    const rad = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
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
  let iceCanvas = null;
  let iceCtx = null;
  let staticIceCanvas = null;
  let staticIceCtx = null;
  let staticIceDirty = true;
  let snowBallStamp = null;
  let snowCrystalStamp = null;
  let iceCracks = [];

  const TRAIL_FADE_BUCKETS = 8;
  const TRAIL_CARVE_TIERS = 2;
  const TRAIL_BUCKET_COUNT = TRAIL_FADE_BUCKETS * TRAIL_CARVE_TIERS;
  const trailBuckets = [];
  for (let b = 0; b < TRAIL_BUCKET_COUNT; b += 1) {
    trailBuckets.push([]);
  }
  let trailStylePalette = null;
  let trailBucketStyles = null;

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
    isDefaultSheet: false,
    explicitlyCleared: false,
  };

  // Optional secondary elf sprite for occasional visual variety alongside the default 4-frame sheet
  const secondaryElfSprite = {
    image: null,
    loaded: false,
    started: false,
  };

  function preloadSecondaryElfSprite() {
    if (secondaryElfSprite.started || destroyed) return;
    secondaryElfSprite.started = true;
    const ImageCtor = typeof window.Image === "function"
      ? window.Image
      : (typeof Image === "function" ? Image : null);
    if (!ImageCtor) return;
    const img = new ImageCtor();
    secondaryElfSprite.image = img;
    img.onload = function () {
      if (destroyed) return;
      const w = img.naturalWidth || img.width || 0;
      const h = img.naturalHeight || img.height || 0;
      if (w > 0 && h > 0) {
        secondaryElfSprite.loaded = true;
      }
    };
    img.onerror = function () {
      secondaryElfSprite.loaded = false;
    };
    img.src = resolveAssetUrl(ELF_SPRITE_REL_PATH);
  }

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
      customSprite.isDefaultSheet = false;
      customSprite.explicitlyCleared = true;
      return getSprite();
    }

    customSprite.explicitlyCleared = false;

    const raw = url.trim();
    let nextUrl = raw;
    let defaultFrames = 1;
    let defaultWidth = DEFAULT_SPRITE_WIDTH;
    let defaultHeight = DEFAULT_SPRITE_HEIGHT;
    let defaultAnchorY = DEFAULT_SPRITE_ANCHOR_Y;
    let isDefaultSheet = false;

    if (raw === "default" || raw === "sheet") {
      nextUrl = resolveAssetUrl(DEFAULT_SPRITE_REL_PATH);
      defaultFrames = 4;
      isDefaultSheet = true;
    } else if (raw === "elf") {
      nextUrl = resolveAssetUrl(ELF_SPRITE_REL_PATH);
      defaultFrames = 1;
    }

    customSprite.url = nextUrl;
    customSprite.image = null;
    customSprite.loaded = false;
    customSprite.failed = false;
    customSprite.isDefaultSheet = isDefaultSheet;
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

  // Pointer & hover-to-clear card melt tracking
  const pointer = {
    x: 0,
    y: 0,
    active: false,
    lastMoveTime: 0,
  };

  let hoveredCardEl = null;
  let focusedCardEl = null;
  const meltCards = [];

  function findCardFromTarget(target) {
    if (!target) return null;
    if (typeof target.closest === "function") {
      try {
        return target.closest(CARD_SELECTOR);
      } catch {
        return null;
      }
    }
    return null;
  }

  function readCardGeometry(el) {
    if (!el || typeof el.getBoundingClientRect !== "function") return null;
    const rect = el.getBoundingClientRect();
    if (!rect || rect.width < 12 || rect.height < 12) return null;
    let radius = 16;
    if (typeof window.getComputedStyle === "function") {
      try {
        const cs = window.getComputedStyle(el);
        const parsed = parseFloat(cs && cs.borderTopLeftRadius);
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
      radius,
    };
  }

  function ensureMeltCardEntry(el) {
    if (!el) return null;
    for (let i = 0; i < meltCards.length; i += 1) {
      if (meltCards[i].el === el) return meltCards[i];
    }
    const geom = readCardGeometry(el);
    if (!geom) return null;
    if (meltCards.length >= MAX_MELT_CARDS) {
      // Evict the entry with lowest melt that is not active
      let evictIdx = 0;
      let lowest = Infinity;
      for (let i = 0; i < meltCards.length; i += 1) {
        if (meltCards[i].el === hoveredCardEl || meltCards[i].el === focusedCardEl) continue;
        if (meltCards[i].melt < lowest) {
          lowest = meltCards[i].melt;
          evictIdx = i;
        }
      }
      meltCards.splice(evictIdx, 1);
    }
    const entry = {
      el,
      melt: 0,
      rect: geom,
    };
    meltCards.push(entry);
    return entry;
  }

  function updateMeltCards(dt) {
    if (hoveredCardEl) ensureMeltCardEntry(hoveredCardEl);
    if (focusedCardEl && focusedCardEl !== hoveredCardEl) ensureMeltCardEntry(focusedCardEl);

    for (let i = meltCards.length - 1; i >= 0; i -= 1) {
      const entry = meltCards[i];
      const isActive = entry.el === hoveredCardEl || entry.el === focusedCardEl;
      const geom = readCardGeometry(entry.el);
      if (geom) {
        entry.rect = geom;
      } else if (!isActive) {
        meltCards.splice(i, 1);
        continue;
      }

      if (isActive) {
        entry.melt = Math.min(1, entry.melt + dt * MELT_IN_SPEED);
      } else {
        entry.melt = Math.max(0, entry.melt - dt * MELT_OUT_SPEED);
        if (entry.melt <= 0.005) {
          meltCards.splice(i, 1);
        }
      }
    }
  }

  function refreshHoveredCardFromPoint() {
    if (!pointer.active || typeof document.elementFromPoint !== "function") return;
    try {
      const under = document.elementFromPoint(pointer.x, pointer.y);
      hoveredCardEl = findCardFromTarget(under);
    } catch {}
  }

  // Fixed 100% full-screen frozen ice surface (unaffected by scrollY) & skater concurrency limits
  function getSkaterLimits() {
    if (viewW < 768) {
      return { min: MIN_SKATERS_MOBILE, max: MAX_SKATERS_MOBILE };
    }
    return { min: MIN_SKATERS_DESKTOP, max: MAX_SKATERS_DESKTOP };
  }

  function getRinkMetrics() {
    const height = Math.round(viewH * ICE_SURFACE_RATIO);
    const top = viewH - height;
    const arch = 0;
    const skateMinY = Math.round(clamp(viewH * 0.08, 48, 72));
    const skateMaxY = Math.max(skateMinY + 40, viewH - 24);
    return {
      left: 0,
      top,
      right: viewW,
      bottom: viewH,
      width: viewW,
      height,
      arch,
      skateMinY,
      skateMaxY,
    };
  }

  function getSkaterDepthScale(y, baseScale) {
    const rink = getRinkMetrics();
    const span = Math.max(1, rink.skateMaxY - rink.skateMinY);
    const t = clamp((y - rink.skateMinY) / span, 0, 1);
    return lerp(0.84, 1.10, t) * (baseScale || 1);
  }

  // Multi-skater state, trails, sparkles, snowflakes
  let nextSkaterId = 1;
  let spawnCooldown = 1.4;
  const skaters = [];
  const trails = [];
  const sparkles = [];
  const snowflakes = [];

  function initSkaterScarf(sk) {
    sk.scarf.length = 0;
    for (let i = 0; i < SCARF_SEGMENTS; i += 1) {
      sk.scarf.push({
        x: sk.x - i * SCARF_SEG_LEN,
        y: sk.y - 22.5 * SKATER_SCALE * sk.scale + i * 0.7,
      });
    }
  }

  function pickWaypointForSkater(sk) {
    const rink = getRinkMetrics();
    const padX = clamp(viewW * 0.08, 42, 110);
    const minY = rink.skateMinY;
    const maxY = Math.max(minY + 20, rink.skateMaxY);
    let nx = randRange(padX, Math.max(padX + 20, viewW - padX));
    let ny = randRange(minY, maxY);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const dx = nx - sk.x;
      const dy = ny - sk.y;
      if (dx * dx + dy * dy > 220 * 220) break;
      nx = randRange(padX, Math.max(padX + 20, viewW - padX));
      ny = randRange(minY, maxY);
    }
    sk.waypointX = nx;
    sk.waypointY = ny;
  }

  function chooseSkaterChoreography(sk) {
    const rink = getRinkMetrics();
    const spanY = Math.max(40, rink.skateMaxY - rink.skateMinY);
    const roll = Math.random();
    if (roll < 0.34) {
      sk.mode = "sweep";
      sk.modeTimer = randRange(4.8, 8.2);
      pickWaypointForSkater(sk);
    } else if (roll < 0.56) {
      sk.mode = "scurve";
      sk.modeTimer = randRange(5.0, 8.0);
      sk.scurveDir = sk.x < viewW * 0.5 ? 1 : -1;
      sk.scurveBaseY = clamp(sk.y + randRange(-120, 120), rink.skateMinY + 36, rink.skateMaxY - 36);
      sk.scurveAmp = clamp(spanY * randRange(0.14, 0.28), 44, 180);
      sk.scurveFreq = randRange(1.25, 2.1);
      sk.scurvePhase = randRange(0, Math.PI * 2);
    } else if (roll < 0.76) {
      sk.mode = "figure8";
      sk.modeTimer = randRange(5.8, 8.8);
      sk.fig8CenterX = clamp(sk.x + randRange(-140, 140), viewW * 0.22, viewW * 0.78);
      sk.fig8CenterY = clamp(
        sk.y + randRange(-110, 110),
        rink.skateMinY + spanY * 0.20,
        rink.skateMaxY - spanY * 0.20,
      );
      sk.fig8RadiusX = clamp(viewW * randRange(0.14, 0.24), 90, 260);
      sk.fig8RadiusY = clamp(spanY * randRange(0.16, 0.28), 54, 180);
      sk.fig8Phase = Math.atan2(sk.y - sk.fig8CenterY, sk.x - sk.fig8CenterX);
    } else if (roll < 0.90) {
      sk.mode = "diagonal_carve";
      sk.modeTimer = randRange(3.6, 5.6);
      const goRight = sk.x < viewW * 0.5;
      const goDown = sk.y < (rink.skateMinY + rink.skateMaxY) * 0.5;
      sk.waypointX = goRight ? randRange(viewW * 0.68, viewW - 56) : randRange(56, viewW * 0.32);
      sk.waypointY = goDown
        ? randRange(rink.skateMinY + spanY * 0.62, rink.skateMaxY - 24)
        : randRange(rink.skateMinY + 24, rink.skateMinY + spanY * 0.38);
    } else {
      sk.mode = "carve_stop";
      sk.stopTimer = randRange(0.58, 0.82);
      sk.stopPauseTimer = randRange(0.4, 0.7);
      sk.modeTimer = 1.6;
    }
  }

  function createSkater(options) {
    const opts = options || {};
    const rink = getRinkMetrics();
    const fromEdge = opts.fromEdge !== false;
    const scale = randRange(0.78, 1.16);
    const cruiseSpeed = randRange(82, 152);

    let x;
    let y;
    let heading;
    let waypointX;
    let waypointY;

    if (fromEdge) {
      const edgeRoll = Math.random();
      if (edgeRoll < 0.28) {
        // Enter from left edge
        x = -38;
        y = randRange(rink.skateMinY + 14, rink.skateMaxY - 14);
        waypointX = randRange(viewW * 0.24, viewW * 0.82);
        waypointY = randRange(rink.skateMinY + 18, rink.skateMaxY - 18);
      } else if (edgeRoll < 0.56) {
        // Enter from right edge
        x = viewW + 38;
        y = randRange(rink.skateMinY + 14, rink.skateMaxY - 14);
        waypointX = randRange(viewW * 0.18, viewW * 0.76);
        waypointY = randRange(rink.skateMinY + 18, rink.skateMaxY - 18);
      } else if (edgeRoll < 0.78) {
        // Enter from top edge
        x = randRange(viewW * 0.10, viewW * 0.90);
        y = -34;
        waypointX = randRange(viewW * 0.15, viewW * 0.85);
        waypointY = randRange(viewH * 0.22, rink.skateMaxY - 24);
      } else {
        // Enter from bottom edge
        x = randRange(viewW * 0.10, viewW * 0.90);
        y = viewH + 34;
        waypointX = randRange(viewW * 0.15, viewW * 0.85);
        waypointY = randRange(rink.skateMinY + 18, viewH * 0.78);
      }
      heading = Math.atan2(waypointY - y, waypointX - x);
    } else {
      const slot = typeof opts.slotIndex === "number" ? opts.slotIndex : 0;
      const totalSlots = Math.max(1, opts.totalSlots || 7);
      const frac = (slot + 0.5) / totalSlots;
      const bandFrac = ((slot * 3 + 1) % totalSlots) / Math.max(1, totalSlots - 1);
      const spanY = Math.max(40, rink.skateMaxY - rink.skateMinY - 36);
      x = clamp(viewW * frac + randRange(-viewW * 0.05, viewW * 0.05), 54, viewW - 54);
      y = clamp(
        rink.skateMinY + 18 + bandFrac * spanY + randRange(-26, 26),
        rink.skateMinY + 14,
        rink.skateMaxY - 14,
      );
      heading = randRange(-Math.PI, Math.PI);
      waypointX = randRange(58, viewW - 58);
      waypointY = randRange(rink.skateMinY + 18, rink.skateMaxY - 18);
    }

    const useElfVariant = !fromEdge && typeof opts.slotIndex === "number"
      ? opts.slotIndex % 3 === 1
      : Math.random() < 0.36;

    const sk = {
      id: nextSkaterId++,
      state: fromEdge ? "entering" : "skating",
      opacity: fromEdge ? 0.02 : 1,
      scale,
      cruiseSpeed,
      useElfVariant,
      x,
      y,
      heading,
      speed: cruiseSpeed * 0.85,
      targetSpeed: cruiseSpeed,
      turnRate: 0,
      bankAngle: 0,
      facingBlend: Math.cos(heading) >= 0 ? 1 : -1,
      stridePhase: randRange(0, Math.PI * 2),
      hopHeight: 0,
      twirlTimer: 0,
      twirlDuration: randRange(0.70, 0.86),
      twirlDir: Math.random() < 0.5 ? 1 : -1,
      stopTimer: 0,
      stopPauseTimer: 0,
      blinkTimer: randRange(1.8, 4.8),
      isBlinking: false,
      lifeTimer: randRange(13, 24),
      mode: "sweep",
      modeTimer: randRange(4.2, 7.6),
      waypointX,
      waypointY,
      scurveDir: Math.cos(heading) >= 0 ? 1 : -1,
      scurveBaseY: y,
      scurveAmp: 72,
      scurveFreq: 1.6,
      scurvePhase: randRange(0, Math.PI * 2),
      fig8CenterX: viewW * 0.5,
      fig8CenterY: (rink.skateMinY + rink.skateMaxY) * 0.5,
      fig8Phase: randRange(0, Math.PI * 2),
      fig8RadiusX: clamp(viewW * 0.2, 100, 240),
      fig8RadiusY: 72,
      exitX: 0,
      exitY: 0,
      pomX: -10.5,
      pomY: -39.2,
      pomVx: 0,
      pomVy: 0,
      lastTrailX: x,
      lastTrailY: y,
      lastLeftX: x,
      lastLeftY: y,
      lastRightX: x,
      lastRightY: y,
      trailBreak: true,
      scarf: [],
    };

    initSkaterScarf(sk);
    if (!fromEdge) {
      chooseSkaterChoreography(sk);
    }
    return sk;
  }

  function startSkaterExit(sk) {
    if (sk.state === "exiting") return;
    sk.state = "exiting";
    sk.stopTimer = 0;
    sk.stopPauseTimer = 0;
    const rink = getRinkMetrics();
    const dLeft = sk.x;
    const dRight = viewW - sk.x;
    const dTop = sk.y;
    const dBottom = viewH - sk.y;
    const minDist = Math.min(dLeft, dRight, dTop, dBottom);
    const useRandomEdge = Math.random() < 0.35;
    let edge;
    if (useRandomEdge) {
      const r = Math.random();
      edge = r < 0.25 ? "left" : r < 0.50 ? "right" : r < 0.75 ? "top" : "bottom";
    } else if (minDist === dTop) {
      edge = "top";
    } else if (minDist === dBottom) {
      edge = "bottom";
    } else if (minDist === dLeft) {
      edge = "left";
    } else {
      edge = "right";
    }

    if (edge === "left") {
      sk.exitX = -72;
      sk.exitY = clamp(sk.y + randRange(-140, 140), rink.skateMinY, rink.skateMaxY);
    } else if (edge === "right") {
      sk.exitX = viewW + 72;
      sk.exitY = clamp(sk.y + randRange(-140, 140), rink.skateMinY, rink.skateMaxY);
    } else if (edge === "top") {
      sk.exitX = clamp(sk.x + randRange(-140, 140), 48, viewW - 48);
      sk.exitY = -72;
    } else {
      sk.exitX = clamp(sk.x + randRange(-140, 140), 48, viewW - 48);
      sk.exitY = viewH + 72;
    }
  }

  function seedInitialSkaters() {
    const limits = getSkaterLimits();
    const initialCount = Math.min(limits.max, limits.min + (viewW >= 1024 ? 1 : 0));
    while (skaters.length < initialCount) {
      skaters.push(
        createSkater({
          fromEdge: false,
          slotIndex: skaters.length,
          totalSlots: initialCount,
        }),
      );
    }
  }

  function createSnowflake(randomY) {
    const roll = Math.random();
    const layer = roll < 0.24 ? 2 : roll < 0.62 ? 1 : 0;
    const depth = layer === 2 ? 1.0 : layer === 1 ? 0.68 : 0.42;
    return {
      x: Math.random() * viewW,
      y: randomY ? Math.random() * viewH : -randRange(12, 48),
      layer,
      depth,
      isCrystal: layer === 2 ? Math.random() < 0.52 : false,
      radius:
        layer === 2
          ? randRange(6.0, 14.0)
          : layer === 1
            ? randRange(3.2, 6.2)
            : randRange(1.6, 3.2),
      vy:
        layer === 2
          ? randRange(54, 92)
          : layer === 1
            ? randRange(34, 58)
            : randRange(18, 36),
      driftAmp: randRange(16, 44) * depth,
      driftFreq: randRange(0.55, 1.55),
      phase: Math.random() * Math.PI * 2,
      rot: Math.random() * Math.PI * 2,
      rotSpeed: randRange(-1.25, 1.25),
      alphaScale: randRange(0.72, 1.0),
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
      const spd = randRange(32, 98) * speedBoost;
      sparkles.push({
        x: x + randRange(-4, 4),
        y: y + randRange(-3, 2),
        vx: Math.cos(spread) * spd,
        vy: Math.sin(spread) * spd - randRange(14, 38) * speedBoost,
        life: 0,
        maxLife: randRange(0.38, 0.88),
        size: randRange(2.0, 4.2),
        isStar: Math.random() < (festiveGold > 0 ? 0.74 : 0.54),
        isGold: Math.random() < festiveGold,
        rot: Math.random() * Math.PI,
      });
    }
  }

  function triggerTwirl(sk, dir) {
    if (!sk || sk.twirlTimer > 0) return;
    sk.twirlTimer = sk.twirlDuration;
    sk.twirlDir = dir || (Math.random() < 0.5 ? 1 : -1);
    sk.stopTimer = 0;
    sk.stopPauseTimer = 0;
    sk.trailBreak = true;
    emitIceSpray(sk.x, sk.y - 10, sk.heading + Math.PI, 14, 1.25, 0.55);
  }

  function updateSingleSkater(sk, dt, nowMs) {
    // Blink animation
    sk.blinkTimer -= dt;
    if (sk.blinkTimer <= 0) {
      if (sk.isBlinking) {
        sk.isBlinking = false;
        sk.blinkTimer = randRange(2.4, 5.2);
      } else {
        sk.isBlinking = true;
        sk.blinkTimer = 0.13;
      }
    }

    const rink = getRinkMetrics();
    let desiredHeading = sk.heading;
    let desiredSpeed = sk.cruiseSpeed;
    let maxTurnRate = 2.8;
    let carvingNow = false;

    if (sk.state === "entering") {
      sk.opacity = Math.min(1, sk.opacity + dt * 1.45);
      const dx = sk.waypointX - sk.x;
      const dy = sk.waypointY - sk.y;
      desiredHeading = Math.atan2(dy, dx);
      desiredSpeed = sk.cruiseSpeed * 1.05;
      const angleDiff = normalizeAngle(desiredHeading - sk.heading);
      sk.turnRate = lerp(sk.turnRate, clamp(angleDiff * 2.4, -maxTurnRate, maxTurnRate), dt * 5.2);
      sk.heading = normalizeAngle(sk.heading + sk.turnRate * dt);
      sk.speed = lerp(sk.speed, desiredSpeed, dt * 3.0);

      if (
        sk.x >= 44 &&
        sk.x <= viewW - 44 &&
        sk.y >= rink.skateMinY &&
        sk.y <= rink.skateMaxY &&
        sk.opacity >= 0.95
      ) {
        sk.state = "skating";
        sk.opacity = 1;
        chooseSkaterChoreography(sk);
      }
    } else if (sk.state === "exiting") {
      const dx = sk.exitX - sk.x;
      const dy = sk.exitY - sk.y;
      desiredHeading = Math.atan2(dy, dx);
      desiredSpeed = sk.cruiseSpeed * 1.15;
      const angleDiff = normalizeAngle(desiredHeading - sk.heading);
      sk.turnRate = lerp(sk.turnRate, clamp(angleDiff * 2.6, -3.2, 3.2), dt * 5.0);
      sk.heading = normalizeAngle(sk.heading + sk.turnRate * dt);
      sk.speed = lerp(sk.speed, desiredSpeed, dt * 3.2);

      // Fade out near any of the four viewport borders
      const edgeDist = Math.min(sk.x + 20, viewW - sk.x + 20, sk.y + 20, viewH - sk.y + 20);
      if (edgeDist < 68) {
        sk.opacity = clamp(edgeDist / 68, 0, 1);
      }
    } else {
      // Active skating lifecycle
      sk.lifeTimer -= dt;
      if (sk.lifeTimer <= 0) {
        startSkaterExit(sk);
      } else if (sk.stopTimer > 0) {
        sk.stopTimer = Math.max(0, sk.stopTimer - dt);
        desiredSpeed = 6;
        sk.turnRate = lerp(sk.turnRate, (sk.facingBlend >= 0 ? 1 : -1) * 3.9, dt * 8);
        sk.heading = normalizeAngle(sk.heading + sk.turnRate * dt * 0.55);
        sk.speed = lerp(sk.speed, desiredSpeed, dt * 4.5);
        carvingNow = sk.speed > 26;
        if (carvingNow && Math.random() < dt * 24) {
          emitIceSpray(sk.x, sk.y, sk.heading + Math.PI * 0.65, 2, 1.0);
        }
      } else if (sk.stopPauseTimer > 0) {
        sk.stopPauseTimer = Math.max(0, sk.stopPauseTimer - dt);
        sk.speed = lerp(sk.speed, 0, dt * 7);
        sk.turnRate = lerp(sk.turnRate, 0, dt * 6);
        if (sk.stopPauseTimer <= 0) {
          chooseSkaterChoreography(sk);
          sk.speed = sk.cruiseSpeed * 0.62;
          emitIceSpray(sk.x, sk.y, sk.heading + Math.PI, 5, 0.85);
        }
      } else {
        sk.modeTimer -= dt;
        let targetX = sk.waypointX;
        let targetY = sk.waypointY;

        if (sk.mode === "figure8") {
          sk.fig8Phase += dt * 0.88;
          targetX = sk.fig8CenterX + Math.sin(sk.fig8Phase) * sk.fig8RadiusX;
          targetY = clamp(
            sk.fig8CenterY + Math.sin(sk.fig8Phase * 2) * sk.fig8RadiusY * 0.78,
            rink.skateMinY,
            rink.skateMaxY,
          );
          desiredSpeed = sk.cruiseSpeed * 1.02;
          maxTurnRate = 3.1;
          if (sk.modeTimer <= 0) chooseSkaterChoreography(sk);
        } else if (sk.mode === "scurve") {
          sk.scurvePhase += dt * sk.scurveFreq;
          targetX = sk.x + sk.scurveDir * 140;
          targetY = clamp(
            sk.scurveBaseY + Math.sin(sk.scurvePhase) * sk.scurveAmp,
            rink.skateMinY + 12,
            rink.skateMaxY - 12,
          );
          if (targetX < 70) sk.scurveDir = 1;
          if (targetX > viewW - 70) sk.scurveDir = -1;
          desiredSpeed = sk.cruiseSpeed * 1.06;
          maxTurnRate = 3.0;
          if (sk.modeTimer <= 0) chooseSkaterChoreography(sk);
        } else if (sk.mode === "diagonal_carve") {
          const distToWp = Math.hypot(sk.waypointX - sk.x, sk.waypointY - sk.y);
          desiredSpeed = sk.cruiseSpeed * 1.18;
          maxTurnRate = 3.2;
          if (distToWp < 72 || sk.modeTimer <= 0) {
            if (Math.random() < 0.35 && sk.twirlTimer <= 0) {
              triggerTwirl(sk);
            }
            chooseSkaterChoreography(sk);
          }
        } else {
          // Sweeping arc toward waypoint
          const distToWp = Math.hypot(sk.waypointX - sk.x, sk.waypointY - sk.y);
          if (distToWp < 78) {
            if (Math.random() < 0.28 && sk.twirlTimer <= 0) {
              triggerTwirl(sk);
            }
            pickWaypointForSkater(sk);
          }
          if (sk.modeTimer <= 0) {
            chooseSkaterChoreography(sk);
          }
          desiredSpeed = sk.cruiseSpeed + Math.sin(sk.stridePhase * 2) * 14;
        }

        // Soft boundary steering
        const marginX = 56;
        const minY = rink.skateMinY + 8;
        const maxY = rink.skateMaxY - 8;
        let steerX = targetX - sk.x;
        let steerY = targetY - sk.y;
        if (sk.x < marginX) steerX += (marginX - sk.x) * 3.6;
        if (sk.x > viewW - marginX) steerX -= (sk.x - (viewW - marginX)) * 3.6;
        if (sk.y < minY) steerY += (minY - sk.y) * 4.8;
        if (sk.y > maxY) steerY -= (sk.y - maxY) * 4.8;

        // Gentle personal-space separation from other skaters so they don't stack on top of each other
        for (let j = 0; j < skaters.length; j += 1) {
          const other = skaters[j];
          if (other === sk) continue;
          const ox = sk.x - other.x;
          const oy = sk.y - other.y;
          const d2 = ox * ox + oy * oy;
          if (d2 > 1 && d2 < 82 * 82) {
            const d = Math.sqrt(d2);
            const push = (82 - d) * 2.0;
            steerX += (ox / d) * push;
            steerY += (oy / d) * push;
          }
        }

        desiredHeading = Math.atan2(steerY, steerX);
        const angleDiff = normalizeAngle(desiredHeading - sk.heading);
        const desiredTurn = clamp(angleDiff * 2.5, -maxTurnRate, maxTurnRate);

        sk.turnRate = lerp(sk.turnRate, desiredTurn, dt * 5.2);
        sk.heading = normalizeAngle(sk.heading + sk.turnRate * dt);

        const pushPulse = Math.max(0, Math.sin(sk.stridePhase * 2)) * 12;
        const curveDrag = Math.abs(sk.turnRate) * 7.5;
        sk.targetSpeed = clamp(desiredSpeed + pushPulse - curveDrag, 64, 175);
        sk.speed = lerp(sk.speed, sk.targetSpeed, dt * 2.8);

        carvingNow = Math.abs(sk.turnRate) > 1.35 && sk.speed > 72;
        if (carvingNow && Math.random() < dt * 16) {
          const sprayDir = sk.heading + Math.PI + (sk.turnRate > 0 ? -0.55 : 0.55);
          emitIceSpray(sk.x, sk.y, sprayDir, 2, 0.9);
        }
      }
    }

    // Advance position
    sk.x += Math.cos(sk.heading) * sk.speed * dt;
    sk.y += Math.sin(sk.heading) * sk.speed * dt;

    // Hard clamp only during active skating
    if (sk.state === "skating") {
      sk.x = clamp(sk.x, 22, viewW - 22);
      sk.y = clamp(sk.y, rink.skateMinY, rink.skateMaxY);
    }

    // Advance stride phase proportionally to speed
    if (sk.speed > 10 && sk.twirlTimer <= 0) {
      sk.stridePhase += dt * (2.6 + sk.speed * 0.028);
    }

    // Twirl / playful hop state
    if (sk.twirlTimer > 0) {
      sk.twirlTimer = Math.max(0, sk.twirlTimer - dt);
      const progress = 1 - sk.twirlTimer / sk.twirlDuration;
      sk.hopHeight = Math.sin(progress * Math.PI) * 14;
      if (sk.twirlTimer === 0) {
        sk.hopHeight = 0;
        sk.trailBreak = true;
        emitIceSpray(sk.x, sk.y, sk.heading + Math.PI, 6, 0.78);
      }
    } else {
      sk.hopHeight = 0;
    }

    // Smooth facing direction & body lean proportional to turn curvature
    const rawFacing = Math.cos(sk.heading) >= 0 ? 1 : -1;
    sk.facingBlend = lerp(sk.facingBlend, rawFacing, dt * 7.5);
    const targetBank = clamp(sk.turnRate * (sk.speed / 120) * 0.22, -0.34, 0.34);
    sk.bankAngle = lerp(sk.bankAngle, targetBank, dt * 6.5);

    // Springy pom-pom physics
    const dirSign = sk.facingBlend >= 0 ? 1 : -1;
    const speedFactor = clamp(sk.speed / 135, 0, 1);
    const restPomX = -dirSign * (10.2 + speedFactor * 2.2) - sk.bankAngle * 11;
    const restPomY = -39.0 + Math.abs(sk.bankAngle) * 3.4 + (sk.hopHeight > 0 ? 4.2 : 0);
    const springK = 56;
    const damping = 5.8;
    sk.pomVx += ((restPomX - sk.pomX) * springK - sk.pomVx * damping) * dt;
    sk.pomVy += ((restPomY - sk.pomY) * springK - sk.pomVy * damping) * dt;
    sk.pomX += sk.pomVx * dt;
    sk.pomY += sk.pomVy * dt;

    // Update multi-segment scarf chain in world space
    const effScale = SKATER_SCALE * sk.scale;
    const scarfLocalX = -dirSign * 2.4 * effScale;
    const scarfLocalY = -22.2 * effScale;
    const forwardTilt = dirSign * speedFactor * 0.12;
    const totalLean = sk.bankAngle + forwardTilt;
    const cosBank = Math.cos(totalLean);
    const sinBank = Math.sin(totalLean);
    const neckX = sk.x + scarfLocalX * cosBank - scarfLocalY * sinBank;
    const neckY = sk.y - sk.hopHeight + scarfLocalX * sinBank + scarfLocalY * cosBank;
    if (sk.scarf.length !== SCARF_SEGMENTS) {
      initSkaterScarf(sk);
    }
    sk.scarf[0].x = neckX;
    sk.scarf[0].y = neckY;
    const flutterTime = nowMs * 0.0095 + sk.id * 1.7;
    for (let i = 1; i < sk.scarf.length; i += 1) {
      const prev = sk.scarf[i - 1];
      const curr = sk.scarf[i];
      const windX = -Math.cos(sk.heading) * (20 + sk.speed * 0.2) * dt;
      const windY = (
        -Math.sin(sk.heading) * (12 + sk.speed * 0.14) +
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

    // Record dual-blade ice trail segments when blades are on the ice
    if (sk.hopHeight < 1.5 && sk.speed > 14 && sk.opacity > 0.25) {
      const moved = Math.hypot(sk.x - sk.lastTrailX, sk.y - sk.lastTrailY);
      if (sk.trailBreak || moved >= 4.5) {
        const perpX = -Math.sin(sk.heading);
        const perpY = Math.cos(sk.heading);
        const stance = (3.4 + Math.abs(Math.sin(sk.stridePhase)) * 1.9) * effScale;
        const lx = sk.x + perpX * stance;
        const ly = sk.y + perpY * stance;
        const rx = sk.x - perpX * stance;
        const ry = sk.y - perpY * stance;
        const carve = clamp(
          (Math.abs(sk.turnRate) / 2.8) + (sk.stopTimer > 0 ? 0.65 : 0),
          0,
          1,
        );
        if (!sk.trailBreak) {
          trails.push({
            sid: sk.id,
            x1l: sk.lastLeftX,
            y1l: sk.lastLeftY,
            x2l: lx,
            y2l: ly,
            x1r: sk.lastRightX,
            y1r: sk.lastRightY,
            x2r: rx,
            y2r: ry,
            carve,
            age: 0,
          });
          if (trails.length > MAX_TRAIL_POINTS) {
            trails.shift();
          }
        }
        sk.lastTrailX = sk.x;
        sk.lastTrailY = sk.y;
        sk.lastLeftX = lx;
        sk.lastLeftY = ly;
        sk.lastRightX = rx;
        sk.lastRightY = ry;
        sk.trailBreak = false;
      }
    } else if (sk.hopHeight >= 1.5) {
      sk.trailBreak = true;
    }
  }

  function updateSkaters(dt, nowMs) {
    const limits = getSkaterLimits();

    for (let i = skaters.length - 1; i >= 0; i -= 1) {
      const sk = skaters[i];
      updateSingleSkater(sk, dt, nowMs);
      if (
        sk.state === "exiting" &&
        (sk.x < -56 || sk.x > viewW + 56 || sk.y < -56 || sk.y > viewH + 56 || sk.opacity <= 0.01)
      ) {
        skaters.splice(i, 1);
      }
    }

    // Dynamic spawning at randomized intervals
    spawnCooldown -= dt;
    if (skaters.length < limits.min && spawnCooldown <= 0) {
      skaters.push(createSkater({ fromEdge: true }));
      spawnCooldown = randRange(0.35, 0.85);
    } else if (skaters.length < limits.max && spawnCooldown <= 0) {
      skaters.push(createSkater({ fromEdge: true }));
      spawnCooldown = randRange(1.4, 3.2);
    }

    // Gracefully trim excess skaters if viewport shrank
    let activeNonExiting = 0;
    for (let i = 0; i < skaters.length; i += 1) {
      if (skaters[i].state !== "exiting") activeNonExiting += 1;
    }
    if (activeNonExiting > limits.max) {
      for (let i = skaters.length - 1; i >= 0 && activeNonExiting > limits.max; i -= 1) {
        if (skaters[i].state !== "exiting") {
          startSkaterExit(skaters[i]);
          activeNonExiting -= 1;
        }
      }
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

    // Update heavy full-page snowflakes with dramatic winter wind gusts & swirl
    const t = (nowMs || 0) * 0.001;
    const windGust = Math.sin(t * 0.42) * 34 + Math.sin(t * 1.12) * 18 + 12;
    for (let i = 0; i < snowflakes.length; i += 1) {
      const f = snowflakes[i];
      f.phase += dt * f.driftFreq;
      f.y += f.vy * dt;
      f.x += (Math.sin(f.phase) * f.driftAmp + windGust * f.depth) * dt;
      f.rot += f.rotSpeed * dt;
      if (f.y > viewH + 24) {
        f.y = -randRange(12, 36);
        f.x = Math.random() * viewW;
      } else if (f.x < -30) {
        f.x = viewW + 24;
      } else if (f.x > viewW + 30) {
        f.x = -24;
      }
    }
  }

  // Deterministic crystalline ice cracks across the full 100% viewport ice surface
  function buildIceCracks() {
    iceCracks = [];
    const rink = getRinkMetrics();
    const seeds = [
      { x: 0.07, yFrac: 0.12, angle: 0.34, segs: 5, len: 68 },
      { x: 0.89, yFrac: 0.14, angle: 2.58, segs: 5, len: 74 },
      { x: 0.46, yFrac: 0.10, angle: 1.24, segs: 4, len: 54 },
      { x: 0.14, yFrac: 0.46, angle: -0.28, segs: 6, len: 76 },
      { x: 0.84, yFrac: 0.52, angle: -2.44, segs: 5, len: 72 },
      { x: 0.28, yFrac: 0.78, angle: -0.36, segs: 5, len: 70 },
      { x: 0.72, yFrac: 0.82, angle: -2.52, segs: 5, len: 68 },
      { x: 0.52, yFrac: 0.92, angle: -1.14, segs: 4, len: 56 },
    ];
    for (let i = 0; i < seeds.length; i += 1) {
      const s = seeds[i];
      const pts = [];
      const branches = [];
      let cx = viewW * s.x;
      let cy = rink.top + rink.height * s.yFrac;
      let ang = s.angle;
      const scale = clamp(viewW / 1280, 0.55, 1.15);
      pts.push({ x: cx, y: cy });
      for (let k = 0; k < s.segs; k += 1) {
        const step = s.len * scale * (0.78 + ((i * 7 + k * 13) % 5) * 0.1);
        ang += (((i + k * 3) % 2 === 0 ? 1 : -1) * (0.18 + ((k * 5) % 4) * 0.07));
        cx += Math.cos(ang) * step;
        cy += Math.sin(ang) * step;
        pts.push({ x: cx, y: cy });
        if (k === 1 || k === 3) {
          const bAng = ang + (k === 1 ? 0.62 : -0.68);
          const bLen = step * 0.58;
          branches.push({
            x1: cx,
            y1: cy,
            x2: cx + Math.cos(bAng) * bLen,
            y2: cy + Math.sin(bAng) * bLen,
          });
        }
      }
      iceCracks.push({ pts, branches });
    }
  }

  // Offscreen ice compositing layer for smooth rounded-rect card melt cutouts (allocated lazily)
  function ensureIceLayer() {
    if (typeof document.createElement !== "function") return false;
    if (!iceCanvas) {
      iceCanvas = document.createElement("canvas");
      iceCtx = iceCanvas && typeof iceCanvas.getContext === "function"
        ? iceCanvas.getContext("2d")
        : null;
    }
    if (
      !iceCanvas ||
      !iceCtx ||
      typeof iceCtx.clearRect !== "function" ||
      typeof iceCtx.fillRect !== "function"
    ) {
      return false;
    }
    const targetW = Math.round(viewW * dpr);
    const targetH = Math.round(viewH * dpr);
    if (iceCanvas.width !== targetW || iceCanvas.height !== targetH) {
      iceCanvas.width = targetW;
      iceCanvas.height = targetH;
      if (typeof iceCtx.setTransform === "function") {
        iceCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    }
    return true;
  }

  // Cached static ice backdrop (glaze, vignette, cracks, scuffs, perimeter borders)
  function ensureStaticIceLayer() {
    if (typeof document.createElement !== "function") return false;
    if (!staticIceCanvas) {
      staticIceCanvas = document.createElement("canvas");
      staticIceCtx = staticIceCanvas && typeof staticIceCanvas.getContext === "function"
        ? staticIceCanvas.getContext("2d")
        : null;
    }
    if (
      !staticIceCanvas ||
      !staticIceCtx ||
      typeof staticIceCtx.clearRect !== "function" ||
      typeof staticIceCtx.fillRect !== "function"
    ) {
      return false;
    }
    const targetW = Math.round(viewW * dpr);
    const targetH = Math.round(viewH * dpr);
    const sizeChanged = staticIceCanvas.width !== targetW || staticIceCanvas.height !== targetH;
    if (staticIceDirty || sizeChanged) {
      if (sizeChanged) {
        staticIceCanvas.width = targetW;
        staticIceCanvas.height = targetH;
      }
      if (typeof staticIceCtx.setTransform === "function") {
        staticIceCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      staticIceCtx.clearRect(0, 0, viewW, viewH);
      drawStaticIceLayer(staticIceCtx);
      staticIceDirty = false;
    }
    return true;
  }

  // Pre-rendered offscreen snowflake sprites for silky 60fps heavy snowfall
  function buildSnowSprites() {
    snowBallStamp = null;
    snowCrystalStamp = null;
    if (typeof document.createElement !== "function") return;

    const size = 64;
    const half = size * 0.5;

    // 1. Soft glowing snowball stamp
    const ballCanvas = document.createElement("canvas");
    const ballCtx = ballCanvas && typeof ballCanvas.getContext === "function"
      ? ballCanvas.getContext("2d")
      : null;
    if (ballCanvas && ballCtx && typeof ballCtx.createRadialGradient === "function") {
      ballCanvas.width = size;
      ballCanvas.height = size;
      const grad = ballCtx.createRadialGradient(half, half, 1, half, half, half - 2);
      grad.addColorStop(0, `rgba(${palette.snowCore}, 1)`);
      grad.addColorStop(0.36, `rgba(${palette.snowCore}, 0.92)`);
      grad.addColorStop(0.68, `rgba(${palette.snow}, 0.58)`);
      grad.addColorStop(1, `rgba(${palette.snowGlow}, 0)`);
      ballCtx.fillStyle = grad;
      ballCtx.beginPath();
      ballCtx.arc(half, half, half - 2, 0, Math.PI * 2);
      ballCtx.fill();
      snowBallStamp = ballCanvas;
    }

    // 2. Crisp 6-arm crystalline star snowflake stamp
    const crysCanvas = document.createElement("canvas");
    const crysCtx = crysCanvas && typeof crysCanvas.getContext === "function"
      ? crysCanvas.getContext("2d")
      : null;
    if (crysCanvas && crysCtx && typeof crysCtx.createRadialGradient === "function") {
      crysCanvas.width = size;
      crysCanvas.height = size;
      crysCtx.translate(half, half);

      const halo = crysCtx.createRadialGradient(0, 0, 2, 0, 0, half - 2);
      halo.addColorStop(0, `rgba(${palette.snowGlow}, 0.55)`);
      halo.addColorStop(0.6, `rgba(${palette.snowGlow}, 0.16)`);
      halo.addColorStop(1, `rgba(${palette.snowGlow}, 0)`);
      crysCtx.fillStyle = halo;
      crysCtx.beginPath();
      crysCtx.arc(0, 0, half - 2, 0, Math.PI * 2);
      crysCtx.fill();

      const r = half - 6;
      crysCtx.strokeStyle = `rgba(${palette.snow}, 0.96)`;
      crysCtx.lineCap = "round";
      for (let arm = 0; arm < 6; arm += 1) {
        const a = (arm * Math.PI) / 3;
        const cosA = Math.cos(a);
        const sinA = Math.sin(a);
        crysCtx.lineWidth = 2.6;
        crysCtx.beginPath();
        crysCtx.moveTo(0, 0);
        crysCtx.lineTo(cosA * r, sinA * r);
        crysCtx.stroke();

        // Two pairs of V-branches per arm for ornate crystal look
        for (let b = 0; b < 2; b += 1) {
          const frac = b === 0 ? 0.48 : 0.76;
          const bLen = r * (b === 0 ? 0.32 : 0.22);
          const mx = cosA * r * frac;
          const my = sinA * r * frac;
          crysCtx.lineWidth = 1.9;
          crysCtx.beginPath();
          crysCtx.moveTo(mx, my);
          crysCtx.lineTo(mx + Math.cos(a + 0.56) * bLen, my + Math.sin(a + 0.56) * bLen);
          crysCtx.moveTo(mx, my);
          crysCtx.lineTo(mx + Math.cos(a - 0.56) * bLen, my + Math.sin(a - 0.56) * bLen);
          crysCtx.stroke();
        }
      }

      crysCtx.fillStyle = `rgba(${palette.snowCore}, 1)`;
      crysCtx.beginPath();
      crysCtx.arc(0, 0, 4.2, 0, Math.PI * 2);
      crysCtx.fill();
      snowCrystalStamp = crysCanvas;
    }
  }

  function getTrailBucketStyles() {
    if (trailStylePalette === palette && trailBucketStyles) {
      return trailBucketStyles;
    }
    const styles = new Array(TRAIL_BUCKET_COUNT);
    for (let c = 0; c < TRAIL_CARVE_TIERS; c += 1) {
      const repCarve = c === 1 ? 0.78 : 0.2;
      const width = 1.35 + repCarve * 1.15;
      const glowWidth = width + 2.6;
      for (let f = 0; f < TRAIL_FADE_BUCKETS; f += 1) {
        const repFade = (f + 0.5) / TRAIL_FADE_BUCKETS;
        const alpha = repFade * (palette.trailAlpha + repCarve * 0.26);
        styles[c * TRAIL_FADE_BUCKETS + f] = {
          glowStyle: `rgba(${palette.trailGlow}, ${(alpha * 0.48).toFixed(3)})`,
          glowWidth,
          bladeStyle: `rgba(${palette.trail}, ${Math.min(1, alpha).toFixed(3)})`,
          bladeWidth: width,
          highlightStyle: `rgba(${palette.trailHighlight}, ${Math.min(1, repFade * (0.42 + repCarve * 0.45)).toFixed(3)})`,
        };
      }
    }
    trailStylePalette = palette;
    trailBucketStyles = styles;
    return styles;
  }

  function compareTrailBucket(a, b) {
    return a.sid - b.sid;
  }

  function drawTrailsOnContext(targetCtx) {
    if (trails.length === 0) return;

    let anyBucket = false;
    for (let i = 0; i < trails.length; i += 1) {
      const seg = trails[i];
      const t = seg.age / TRAIL_LIFETIME;
      const fade = (1 - t) * (1 - t);
      if (fade <= 0.01) continue;

      const fadeIdx = clamp(Math.floor(fade * TRAIL_FADE_BUCKETS), 0, TRAIL_FADE_BUCKETS - 1);
      const carveIdx = seg.carve >= 0.45 ? 1 : 0;
      trailBuckets[carveIdx * TRAIL_FADE_BUCKETS + fadeIdx].push(seg);
      anyBucket = true;
    }
    if (!anyBucket) return;

    const styles = getTrailBucketStyles();
    targetCtx.save();
    targetCtx.lineCap = "round";
    targetCtx.lineJoin = "round";

    for (let b = 0; b < TRAIL_BUCKET_COUNT; b += 1) {
      const bucket = trailBuckets[b];
      const len = bucket.length;
      if (len === 0) continue;

      if (len > 1) {
        bucket.sort(compareTrailBucket);
      }

      const st = styles[b];

      // Build dual-blade path once (coalescing continuous polylines) and stroke for both glow & blade marks
      targetCtx.beginPath();
      let prevX = NaN;
      let prevY = NaN;
      for (let j = 0; j < len; j += 1) {
        const seg = bucket[j];
        if (seg.x1l !== prevX || seg.y1l !== prevY) {
          targetCtx.moveTo(seg.x1l, seg.y1l);
        }
        targetCtx.lineTo(seg.x2l, seg.y2l);
        prevX = seg.x2l;
        prevY = seg.y2l;
      }
      prevX = NaN;
      prevY = NaN;
      for (let j = 0; j < len; j += 1) {
        const seg = bucket[j];
        if (seg.x1r !== prevX || seg.y1r !== prevY) {
          targetCtx.moveTo(seg.x1r, seg.y1r);
        }
        targetCtx.lineTo(seg.x2r, seg.y2r);
        prevX = seg.x2r;
        prevY = seg.y2r;
      }
      targetCtx.strokeStyle = st.glowStyle;
      targetCtx.lineWidth = st.glowWidth;
      targetCtx.stroke();

      targetCtx.strokeStyle = st.bladeStyle;
      targetCtx.lineWidth = st.bladeWidth;
      targetCtx.stroke();

      // Crisp luminous frost-rim glint along freshly etched ice
      targetCtx.strokeStyle = st.highlightStyle;
      targetCtx.lineWidth = 1.0;
      targetCtx.beginPath();
      prevX = NaN;
      prevY = NaN;
      for (let j = 0; j < len; j += 1) {
        const seg = bucket[j];
        if (seg.x1l !== prevX || seg.y1l !== prevY) {
          targetCtx.moveTo(seg.x1l + 0.6, seg.y1l - 0.8);
        }
        targetCtx.lineTo(seg.x2l + 0.6, seg.y2l - 0.8);
        prevX = seg.x2l;
        prevY = seg.y2l;
      }
      targetCtx.stroke();

      bucket.length = 0;
    }

    targetCtx.restore();
  }

  function traceIceSurfacePath(targetCtx, rink) {
    targetCtx.beginPath();
    targetCtx.rect(rink.left, rink.top, rink.width, rink.height);
    targetCtx.closePath();
  }

  function drawStaticIceLayer(targetCtx) {
    const rink = getRinkMetrics();

    targetCtx.save();

    // 1. Rich 100% full-screen glacial ice-blue glaze
    if (typeof targetCtx.createLinearGradient === "function") {
      const iceGrad = targetCtx.createLinearGradient(0, 0, viewW * 0.18, viewH);
      iceGrad.addColorStop(0, palette.iceTop);
      iceGrad.addColorStop(0.48, palette.iceMid);
      iceGrad.addColorStop(1, palette.iceBottom);
      targetCtx.fillStyle = iceGrad;
    } else {
      targetCtx.fillStyle = palette.iceMid;
    }
    targetCtx.fillRect(0, 0, viewW, viewH);

    // 2. Frosted perimeter vignette across the entire 100% viewport
    if (typeof targetCtx.createRadialGradient === "function") {
      const centerY = viewH * 0.5;
      const maxR = Math.hypot(viewW * 0.5, viewH * 0.55);
      const vig = targetCtx.createRadialGradient(
        viewW * 0.5,
        centerY,
        maxR * 0.36,
        viewW * 0.5,
        centerY,
        maxR * 1.06,
      );
      vig.addColorStop(0, "rgba(255, 255, 255, 0)");
      vig.addColorStop(0.72, "rgba(186, 232, 255, 0.08)");
      vig.addColorStop(1, palette.iceVignette);
      targetCtx.fillStyle = vig;
      targetCtx.fillRect(0, 0, viewW, viewH);
    }

    // 3. Crystalline glacial ice cracks & fractures with parallel specular highlight
    targetCtx.lineCap = "round";
    targetCtx.lineJoin = "round";
    for (let i = 0; i < iceCracks.length; i += 1) {
      const crack = iceCracks[i];
      if (crack.pts.length < 2) continue;

      // Primary fracture vein
      targetCtx.strokeStyle = palette.iceCrack;
      targetCtx.lineWidth = 1.6;
      targetCtx.beginPath();
      targetCtx.moveTo(crack.pts[0].x, crack.pts[0].y);
      for (let k = 1; k < crack.pts.length; k += 1) {
        targetCtx.lineTo(crack.pts[k].x, crack.pts[k].y);
      }
      targetCtx.stroke();

      // Specular crystalline highlight edge (+1px offset)
      targetCtx.strokeStyle = palette.iceCrackHighlight;
      targetCtx.lineWidth = 0.9;
      targetCtx.beginPath();
      targetCtx.moveTo(crack.pts[0].x + 1.0, crack.pts[0].y - 0.8);
      for (let k = 1; k < crack.pts.length; k += 1) {
        targetCtx.lineTo(crack.pts[k].x + 1.0, crack.pts[k].y - 0.8);
      }
      targetCtx.stroke();

      // Side fracture branches
      targetCtx.strokeStyle = palette.iceCrack;
      targetCtx.lineWidth = 1.0;
      for (let b = 0; b < crack.branches.length; b += 1) {
        const br = crack.branches[b];
        targetCtx.beginPath();
        targetCtx.moveTo(br.x1, br.y1);
        targetCtx.lineTo(br.x2, br.y2);
        targetCtx.stroke();
      }
    }

    // 4. Ambient curved ice skate-scuff sheen arcs distributed across the full viewport
    targetCtx.strokeStyle = palette.iceScuff;
    targetCtx.lineWidth = 1.15;
    for (let i = 0; i < 8; i += 1) {
      const cx = viewW * (0.10 + i * 0.12);
      const cy = rink.top + rink.height * (0.10 + ((i * 37) % 80) * 0.01);
      const rx = clamp(viewW * 0.11, 68, 165);
      const ry = clamp(rink.height * 0.07, 22, 52);
      targetCtx.beginPath();
      targetCtx.ellipse(cx, cy, rx, ry, (i % 2 === 0 ? -0.14 : 0.12), 0.12 * Math.PI, 0.88 * Math.PI);
      targetCtx.stroke();
    }

    // 5. Subtle glowing icy border frame around the entire 100% viewport perimeter
    targetCtx.strokeStyle = palette.iceRimGlow;
    targetCtx.lineWidth = 10;
    targetCtx.strokeRect(0, 0, viewW, viewH);

    targetCtx.strokeStyle = palette.iceRimStroke;
    targetCtx.lineWidth = 2.5;
    targetCtx.strokeRect(1, 1, viewW - 2, viewH - 2);

    targetCtx.strokeStyle = palette.iceRim;
    targetCtx.lineWidth = 1.1;
    targetCtx.strokeRect(2, 2, viewW - 4, viewH - 4);

    targetCtx.restore();
  }

  function drawDynamicIceDetails(targetCtx, nowMs) {
    const t = (nowMs || 0) * 0.00045;
    const rink = getRinkMetrics();

    targetCtx.save();

    // 1. Sweeping diagonal glossy polished-ice specular reflection bands across full viewport
    const streakDefs = [
      { xFrac: 0.08, width: 124, alpha: 0.88 },
      { xFrac: 0.25, width: 54, alpha: 0.68 },
      { xFrac: 0.44, width: 156, alpha: 1.0 },
      { xFrac: 0.62, width: 66, alpha: 0.74 },
      { xFrac: 0.80, width: 136, alpha: 0.90 },
      { xFrac: 0.98, width: 88, alpha: 0.72 },
    ];
    const slant = viewH * 0.45;
    for (let i = 0; i < streakDefs.length; i += 1) {
      const s = streakDefs[i];
      const shimmer = 0.76 + 0.24 * Math.sin(t * 1.5 + i * 1.3);
      const baseX = viewW * s.xFrac + Math.sin(t + i) * 14;
      targetCtx.fillStyle = `rgba(${palette.iceSheen}, ${(palette.iceSheenAlpha * s.alpha * shimmer).toFixed(3)})`;
      targetCtx.beginPath();
      targetCtx.moveTo(baseX, -10);
      targetCtx.lineTo(baseX + s.width, -10);
      targetCtx.lineTo(baseX + s.width - slant, viewH + 10);
      targetCtx.lineTo(baseX - slant, viewH + 10);
      targetCtx.closePath();
      targetCtx.fill();
    }

    // 2. Twinkling frost crystal star glints across the entire 100% frozen viewport
    const glintCount = viewW < 640 ? 16 : 28;
    targetCtx.save();
    targetCtx.strokeStyle = palette.iceGlint;
    targetCtx.lineWidth = 1.15;
    for (let i = 0; i < glintCount; i += 1) {
      const pulse = Math.sin(t * 3.4 + i * 2.17);
      if (pulse <= 0.25) continue;
      const gx = viewW * ((i * 0.083 + 0.04) % 0.94 + 0.03);
      const gy = rink.top + rink.height * ((i * 0.173 + 0.05) % 0.90 + 0.04);
      const gAlpha = (pulse - 0.25) / 0.75;
      const gSize = 2.6 + gAlpha * 3.2;
      targetCtx.globalAlpha = gAlpha * 0.86;
      targetCtx.beginPath();
      targetCtx.moveTo(gx - gSize, gy);
      targetCtx.lineTo(gx + gSize, gy);
      targetCtx.moveTo(gx, gy - gSize);
      targetCtx.lineTo(gx, gy + gSize);
      targetCtx.stroke();
    }
    targetCtx.restore();

    // 3. Luminous dual-blade skate marks etched onto the ice surface
    drawTrailsOnContext(targetCtx);

    targetCtx.restore();
  }

  function drawFrozenIceOverlay(nowMs) {
    const canBlit = typeof ctx.drawImage === "function";
    const hasStaticCache = canBlit && ensureStaticIceLayer();

    if (meltCards.length > 0) {
      const canUseOffscreen = canBlit && ensureIceLayer();

      if (canUseOffscreen) {
        iceCtx.clearRect(0, 0, viewW, viewH);
        if (hasStaticCache && typeof iceCtx.drawImage === "function") {
          iceCtx.drawImage(staticIceCanvas, 0, 0, viewW, viewH);
        } else {
          drawStaticIceLayer(iceCtx);
        }
        drawDynamicIceDetails(iceCtx, nowMs);

        // Punch smooth rounded-rect reveal holes for hovered / focused cards
        iceCtx.save();
        iceCtx.globalCompositeOperation = "destination-out";
        for (let i = 0; i < meltCards.length; i += 1) {
          const entry = meltCards[i];
          if (entry.melt <= 0.005 || !entry.rect) continue;
          const eased = easeOutCubic(entry.melt);
          const pad = 3;
          const r = entry.rect;
          iceCtx.globalAlpha = eased;
          iceCtx.fillStyle = "#000000";
          drawRoundedRect(
            iceCtx,
            r.left - pad,
            r.top - pad,
            r.width + pad * 2,
            r.height + pad * 2,
            r.radius + pad,
          );
          iceCtx.fill();
        }
        iceCtx.restore();

        ctx.drawImage(iceCanvas, 0, 0, viewW, viewH);
      } else {
        // Fallback when offscreen compositing canvas is unavailable
        ctx.save();
        if (hasStaticCache) {
          ctx.drawImage(staticIceCanvas, 0, 0, viewW, viewH);
        } else {
          drawStaticIceLayer(ctx);
        }
        drawDynamicIceDetails(ctx, nowMs);
        ctx.restore();
      }
    } else {
      // Idle path: bypass offscreen iceCanvas compositing completely
      if (hasStaticCache) {
        ctx.drawImage(staticIceCanvas, 0, 0, viewW, viewH);
        drawDynamicIceDetails(ctx, nowMs);
      } else {
        ctx.save();
        drawStaticIceLayer(ctx);
        drawDynamicIceDetails(ctx, nowMs);
        ctx.restore();
      }
    }

    // Draw subtle melted-frost rim glow around cleared/melting cards where they intersect the ice surface
    if (meltCards.length > 0) {
      const rink = getRinkMetrics();
      ctx.save();
      traceIceSurfacePath(ctx, rink);
      if (typeof ctx.clip === "function") {
        ctx.clip();
      }
      for (let i = 0; i < meltCards.length; i += 1) {
        const entry = meltCards[i];
        if (entry.melt <= 0.02 || !entry.rect) continue;
        const eased = easeOutCubic(entry.melt);
        const pad = 3;
        const r = entry.rect;

        ctx.save();
        // Outer soft frost-melt halo
        ctx.globalAlpha = eased * 0.72;
        ctx.strokeStyle = palette.iceMeltGlow;
        ctx.lineWidth = 6.5;
        drawRoundedRect(
          ctx,
          r.left - pad,
          r.top - pad,
          r.width + pad * 2,
          r.height + pad * 2,
          r.radius + pad,
        );
        ctx.stroke();

        // Crisp crystalline frost edge around the cleared card
        ctx.globalAlpha = eased * 0.92;
        ctx.strokeStyle = palette.iceMeltRim;
        ctx.lineWidth = 1.65;
        drawRoundedRect(
          ctx,
          r.left - pad,
          r.top - pad,
          r.width + pad * 2,
          r.height + pad * 2,
          r.radius + pad,
        );
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    }
  }

  function drawSnowflakes(minLayer, maxLayer) {
    if (snowflakes.length === 0) return;
    const lo = typeof minLayer === "number" ? minLayer : 0;
    const hi = typeof maxLayer === "number" ? maxLayer : 2;
    const hasStamps = Boolean(snowBallStamp && snowCrystalStamp && typeof ctx.drawImage === "function");

    if (hasStamps) {
      ctx.save();
      for (let i = 0; i < snowflakes.length; i += 1) {
        const f = snowflakes[i];
        if (f.layer < lo || f.layer > hi) continue;

        const alpha = clamp(palette.snowAlpha * f.alphaScale * (0.58 + f.depth * 0.42), 0.1, 1);
        ctx.globalAlpha = alpha;
        if (f.layer === 2 && f.isCrystal) {
          const d = f.radius * 2.4;
          ctx.save();
          ctx.translate(f.x, f.y);
          ctx.rotate(f.rot);
          ctx.drawImage(snowCrystalStamp, -d * 0.5, -d * 0.5, d, d);
          ctx.restore();
        } else {
          const d = f.radius * (f.layer === 2 ? 2.5 : f.layer === 1 ? 2.6 : 2.3);
          ctx.drawImage(snowBallStamp, f.x - d * 0.5, f.y - d * 0.5, d, d);
        }
      }
      ctx.restore();
      return;
    }

    // Direct Canvas fallback (for mocked contexts without offscreen gradients)
    for (let i = 0; i < snowflakes.length; i += 1) {
      const f = snowflakes[i];
      if (f.layer < lo || f.layer > hi) continue;

      const alpha = clamp(palette.snowAlpha * f.alphaScale * (0.58 + f.depth * 0.42), 0.1, 1);
      ctx.save();
      ctx.translate(f.x, f.y);
      if (f.layer === 2 && f.isCrystal) {
        ctx.rotate(f.rot);
        const r = f.radius;
        ctx.fillStyle = `rgba(${palette.snowGlow}, ${(alpha * 0.28).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(0, 0, r * 1.15, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = `rgba(${palette.snow}, ${(alpha * 0.94).toFixed(3)})`;
        ctx.lineWidth = 1.4;
        ctx.lineCap = "round";
        for (let arm = 0; arm < 6; arm += 1) {
          const a = (arm * Math.PI) / 3;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
          ctx.stroke();
        }
        ctx.fillStyle = `rgba(${palette.snowCore}, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = `rgba(${palette.snowGlow}, ${(alpha * 0.42).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(0, 0, f.radius * 1.35, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = `rgba(${palette.snowCore}, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(0, 0, f.radius * 0.72, 0, Math.PI * 2);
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
        ctx.strokeStyle = `rgba(${sparkRgb}, ${(alpha * 0.94).toFixed(3)})`;
        ctx.lineWidth = 1.3;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(-s, 0);
        ctx.lineTo(s, 0);
        ctx.moveTo(0, -s);
        ctx.lineTo(0, s);
        ctx.stroke();

        ctx.fillStyle = `rgba(${palette.sparkleCore}, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(0, 0, s * 0.4, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = `rgba(${sparkRgb}, ${(alpha * 0.76).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(0, 0, p.size * 0.62, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }
  }

  function drawScarfForSkater(sk) {
    if (sk.scarf.length < 2) return;
    ctx.save();
    ctx.globalAlpha = sk.opacity;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    for (let i = 1; i < sk.scarf.length; i += 1) {
      const a = sk.scarf[i - 1];
      const b = sk.scarf[i];
      const t = i / (sk.scarf.length - 1);
      ctx.strokeStyle = palette.hatShade;
      ctx.lineWidth = lerp(7.0, 4.2, t) * sk.scale;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y + 0.5);
      ctx.lineTo(b.x, b.y + 0.5);
      ctx.stroke();
    }

    for (let i = 1; i < sk.scarf.length; i += 1) {
      const a = sk.scarf[i - 1];
      const b = sk.scarf[i];
      const t = i / (sk.scarf.length - 1);
      ctx.strokeStyle = palette.scarfMain;
      ctx.lineWidth = lerp(5.6, 3.2, t) * sk.scale;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();

      if (i === 2 || i === 4 || i === 6) {
        const mx = (a.x + b.x) * 0.5;
        const my = (a.y + b.y) * 0.5;
        ctx.strokeStyle = palette.scarfStripe;
        ctx.lineWidth = lerp(4.6, 2.5, t) * sk.scale;
        ctx.beginPath();
        ctx.moveTo(lerp(a.x, mx, 0.52), lerp(a.y, my, 0.52));
        ctx.lineTo(lerp(b.x, mx, 0.52), lerp(b.y, my, 0.52));
        ctx.stroke();
      }
    }

    const tail = sk.scarf[sk.scarf.length - 1];
    const prev = sk.scarf[sk.scarf.length - 2];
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
      kneeX = hipX + facing * (isFront ? 5.2 : 2.2);
      kneeY = hipY + 4.9;
      footX = hipX + facing * (isFront ? 6.8 : 2.6);
      footY = hipY + 10.6;
      bootAngle = facing * -0.14;
    } else if (s >= 0) {
      kneeX = hipX + facing * (2.6 + s * 3.8);
      kneeY = hipY + 5.1;
      footX = hipX + facing * (1.0 + s * 6.6);
      footY = hipY + 10.6;
      bootAngle = 0;
    } else {
      const kick = -s;
      kneeX = hipX + facing * (0.8 - kick * 4.2);
      kneeY = hipY + 5.5 - kick * 0.8;
      footX = hipX + facing * (-kick * 9.4);
      footY = hipY + 10.4 - kick * 3.6;
      bootAngle = facing * kick * 0.34;
    }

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

    ctx.save();
    ctx.translate(footX, footY);
    ctx.rotate(bootAngle);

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

    ctx.fillStyle = palette.bootHighlight;
    ctx.beginPath();
    ctx.ellipse(facing * 2.8, 0.5, 1.5, 0.65, facing * 0.15, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = palette.fur;
    ctx.strokeStyle = palette.furStroke;
    ctx.lineWidth = 0.7;
    drawRoundedRect(ctx, -2.4, -2.6, 4.8, 1.9, 0.95);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = palette.blade;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(-facing * 1.2, 2.0);
    ctx.lineTo(-facing * 1.2, 3.3);
    ctx.moveTo(facing * 2.6, 2.0);
    ctx.lineTo(facing * 2.6, 3.3);
    ctx.stroke();

    ctx.strokeStyle = palette.blade;
    ctx.lineWidth = 1.5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-facing * 3.2, 3.4);
    ctx.lineTo(facing * 4.9, 3.4);
    ctx.quadraticCurveTo(facing * 6.6, 3.1, facing * 6.9, 1.5);
    ctx.stroke();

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
      const side = isFront ? 1 : -0.82;
      handX = shoulderX + facing * 9.2 * side;
      handY = shoulderY - 7.6;
      elbowX = (shoulderX + handX) * 0.5 + facing * 1.4 * side;
      elbowY = (shoulderY + handY) * 0.5 + 1.8;
    } else if (isStopping) {
      const side = isFront ? 1 : -0.85;
      handX = shoulderX + facing * 8.6 * side;
      handY = shoulderY - 1.4;
      elbowX = (shoulderX + handX) * 0.5;
      elbowY = (shoulderY + handY) * 0.5 + 1.5;
    } else {
      const s = Math.sin(swing);
      handX = shoulderX + s * 8.0 * facing;
      handY = shoulderY + 5.2 - Math.abs(s) * 2.4;
      elbowX = (shoulderX + handX) * 0.5 - facing * 1.1;
      elbowY = (shoulderY + handY) * 0.5 + 1.9;
    }

    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 4.2;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(shoulderX, shoulderY);
    ctx.quadraticCurveTo(elbowX, elbowY, handX, handY);
    ctx.stroke();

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
      ctx.quadraticCurveTo(
        elbowX + facing * 0.3,
        elbowY - 0.6,
        lerp(elbowX, handX, 0.72),
        lerp(elbowY, handY, 0.72) - 0.5,
      );
      ctx.stroke();
    }

    const cuffX = lerp(elbowX, handX, 0.78);
    const cuffY = lerp(elbowY, handY, 0.78);
    ctx.fillStyle = palette.fur;
    ctx.strokeStyle = palette.furStroke;
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.arc(cuffX, cuffY, 2.0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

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
    traceWinterCoatPath(f);
    ctx.fillStyle = palette.coat;
    ctx.fill();

    ctx.save();
    traceWinterCoatPath(f);
    ctx.clip();

    ctx.fillStyle = palette.coatShade;
    ctx.beginPath();
    ctx.moveTo(f * -7.2, -10.5);
    ctx.quadraticCurveTo(f * -5.8, -18.2, f * -3.6, -23.2);
    ctx.lineTo(f * -0.4, -23.2);
    ctx.quadraticCurveTo(f * -2.2, -17.4, f * -1.8, -10.5);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = palette.coatHighlight;
    ctx.lineWidth = 2.0;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(f * 3.1, -21.2);
    ctx.quadraticCurveTo(f * 4.6, -18.2, f * 5.0, -13.8);
    ctx.stroke();

    ctx.strokeStyle = palette.coatShade;
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(f * 1.6, -22.2);
    ctx.quadraticCurveTo(f * 2.1, -17.6, f * 2.4, -12.2);
    ctx.stroke();

    ctx.fillStyle = palette.belt;
    ctx.beginPath();
    ctx.moveTo(f * -6.8, -17.4);
    ctx.quadraticCurveTo(f * 0.4, -16.2, f * 7.2, -17.2);
    ctx.lineTo(f * 7.4, -15.3);
    ctx.quadraticCurveTo(f * 0.4, -14.3, f * -7.0, -15.5);
    ctx.closePath();
    ctx.fill();

    ctx.restore();

    traceWinterCoatPath(f);
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 1.1;
    ctx.lineJoin = "round";
    ctx.stroke();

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

    ctx.fillStyle = palette.gold;
    ctx.beginPath();
    ctx.arc(f * 1.8, -19.6, 0.82, 0, Math.PI * 2);
    ctx.arc(f * 2.3, -13.9, 0.82, 0, Math.PI * 2);
    ctx.fill();

    const hemX = f * 0.2 - 7.0;
    ctx.fillStyle = palette.fur;
    ctx.strokeStyle = palette.furStroke;
    ctx.lineWidth = 0.85;
    drawRoundedRect(ctx, hemX, -13.5, 14.0, 2.9, 1.45);
    ctx.fill();

    ctx.fillStyle = palette.furShade;
    drawRoundedRect(ctx, hemX + 0.5, -11.8, 13.0, 1.1, 0.55);
    ctx.fill();

    ctx.strokeStyle = palette.furStroke;
    ctx.lineWidth = 0.85;
    drawRoundedRect(ctx, hemX, -13.5, 14.0, 2.9, 1.45);
    ctx.stroke();
  }

  function drawScarfNeckWrap(f) {
    ctx.save();
    ctx.fillStyle = palette.scarfMain;
    ctx.strokeStyle = palette.hatShade;
    ctx.lineWidth = 0.85;
    drawRoundedRect(ctx, -5.2, -23.7, 10.6, 3.5, 1.75);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = palette.scarfStripe;
    ctx.lineWidth = 1.35;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(f * -2.2, -23.2);
    ctx.lineTo(f * -1.4, -20.7);
    ctx.moveTo(f * 1.8, -23.2);
    ctx.lineTo(f * 2.5, -20.7);
    ctx.stroke();

    ctx.fillStyle = palette.scarfMain;
    ctx.strokeStyle = palette.hatShade;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.ellipse(f * 2.8, -21.2, 2.0, 1.5, f * 0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function drawSkaterHeadAndHair(sk, f, isHappy) {
    const cx = f * 0.6;
    const cy = -28.2;
    const sway = clamp(sk.bankAngle * 3.5, -1.5, 1.5);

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

    ctx.strokeStyle = palette.hairHighlight;
    ctx.lineWidth = 1.0;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(cx - f * 5.2, cy - 0.6);
    ctx.quadraticCurveTo(cx - f * 6.2, cy + 1.2, cx - f * 5.4 - sway * 0.6, cy + 2.8);
    ctx.stroke();

    ctx.fillStyle = palette.skin;
    ctx.beginPath();
    ctx.arc(cx, cy, 6.0, 0, Math.PI * 2);
    ctx.fill();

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

    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 0.95;
    ctx.beginPath();
    ctx.arc(cx, cy, 6.0, 0, Math.PI * 2);
    ctx.stroke();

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

    ctx.strokeStyle = palette.hairHighlight;
    ctx.lineWidth = 1.0;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(cx - f * 2.6, cy - 4.2);
    ctx.quadraticCurveTo(cx + f * 0.6, cy - 4.8, cx + f * 3.2, cy - 3.8);
    ctx.stroke();

    const farEyeX = cx + f * 0.3;
    const farEyeY = cy + 0.1;
    const nearEyeX = cx + f * 3.55;
    const nearEyeY = cy + 0.2;

    ctx.strokeStyle = palette.eye;
    ctx.fillStyle = palette.eye;
    ctx.lineCap = "round";

    if (isHappy) {
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(farEyeX, farEyeY + 0.55, 1.25, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(nearEyeX, nearEyeY + 0.55, 1.35, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    } else if (sk.isBlinking) {
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(farEyeX - 1.1, farEyeY + 0.1);
      ctx.lineTo(farEyeX + 1.1, farEyeY + 0.1);
      ctx.moveTo(nearEyeX - 1.15, nearEyeY + 0.1);
      ctx.lineTo(nearEyeX + 1.15, nearEyeY + 0.1);
      ctx.stroke();
    } else {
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

    ctx.fillStyle = palette.cheek;
    ctx.beginPath();
    ctx.ellipse(cx - f * 0.9, cy + 2.0, 1.35, 0.85, 0, 0, Math.PI * 2);
    ctx.ellipse(cx + f * 4.2, cy + 2.1, 1.45, 0.9, 0, 0, Math.PI * 2);
    ctx.fill();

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
    ctx.fillStyle = palette.hat;
    ctx.strokeStyle = palette.hatShade;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(f * -5.4, -32.2);
    ctx.quadraticCurveTo(f * -5.2, -41.6, pomX, pomY);
    ctx.quadraticCurveTo(f * 3.8, -40.2, f * 6.4, -32.2);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = palette.hatShade;
    ctx.beginPath();
    ctx.moveTo(f * -5.4, -32.2);
    ctx.quadraticCurveTo(f * -5.4, -38.8, pomX, pomY);
    ctx.quadraticCurveTo(f * -2.0, -37.2, f * -1.4, -32.2);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = palette.hatHighlight;
    ctx.lineWidth = 1.25;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(f * 0.4, -37.2);
    ctx.quadraticCurveTo(f * 2.4, -35.8, f * 3.5, -33.7);
    ctx.stroke();

    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(f * -5.4, -32.2);
    ctx.quadraticCurveTo(f * -5.2, -41.6, pomX, pomY);
    ctx.quadraticCurveTo(f * 3.8, -40.2, f * 6.4, -32.2);
    ctx.stroke();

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

  function drawIllustratedSkater(sk, facing, baseFacing, stride, isTwirling, isStopping) {
    const pomLocalX = facing === baseFacing ? sk.pomX : -sk.pomX;

    drawSkateLeg(-facing * 1.6, -13.6, stride + Math.PI, facing, false, isStopping);
    drawWinterArm(-facing * 3.4, -20.0, stride, facing, isTwirling, false, isStopping);
    drawWinterCoat(facing);
    drawSkateLeg(facing * 1.5, -13.4, stride, facing, true, isStopping);
    drawScarfNeckWrap(facing);
    drawSkaterHeadAndHair(sk, facing, isTwirling || sk.hopHeight > 1.5);
    drawSantaHat(facing, pomLocalX, sk.pomY);
    drawWinterArm(facing * 3.1, -19.6, stride + Math.PI, facing, isTwirling, true, isStopping);
  }

  function selectSpriteFrame(sk, isTwirling, isStopping) {
    const frames = customSprite.frames;
    if (frames <= 1) return 0;
    if (frames === 4) {
      if (isTwirling || sk.hopHeight > 1.5) return 2;
      if (
        isStopping ||
        sk.stopPauseTimer > 0 ||
        (Math.abs(sk.turnRate) > 1.35 && sk.speed > 70)
      ) {
        return 3;
      }
      if (sk.speed > 20 && Math.sin(sk.stridePhase) < -0.15) {
        return 0;
      }
      return 1;
    }
    return Math.floor(Math.abs(sk.stridePhase) * 0.8) % frames;
  }

  function drawCustomSprite(sk, facing, isTwirling, isStopping) {
    const useSecondaryElf = Boolean(
      customSprite.isDefaultSheet &&
      sk.useElfVariant &&
      secondaryElfSprite.loaded &&
      secondaryElfSprite.image,
    );
    const w = customSprite.width;
    const h = customSprite.height;
    const img = useSecondaryElf ? secondaryElfSprite.image : customSprite.image;

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    if ("imageSmoothingQuality" in ctx) {
      ctx.imageSmoothingQuality = "high";
    }
    ctx.scale(facing, 1);
    if (!useSecondaryElf && customSprite.frames > 1) {
      const natW = img.naturalWidth || img.width || 0;
      const natH = img.naturalHeight || img.height || 0;
      const frameIdx = selectSpriteFrame(sk, isTwirling, isStopping);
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

  function drawSingleSkater(sk) {
    if (sk.opacity <= 0.01) return;
    const bob = sk.speed > 12
      ? Math.abs(Math.sin(sk.stridePhase)) * 2.1
      : Math.sin(performance.now() * 0.004 + sk.id) * 0.7;
    const depthScale = getSkaterDepthScale(sk.y, sk.scale);
    const shadowScale = clamp(1 - sk.hopHeight * 0.025, 0.55, 1) * depthScale;
    const useSprite = Boolean(customSprite.loaded && customSprite.image);

    const baseFacing = sk.facingBlend >= 0 ? 1 : -1;
    const isStopping = sk.stopTimer > 0;
    const speedRatio = clamp(sk.speed / 135, 0, 1);
    const forwardLean = useSprite
      ? 0
      : (isStopping ? -baseFacing * 0.18 : baseFacing * speedRatio * 0.12);
    const bodyTilt = useSprite ? sk.bankAngle * 0.65 : sk.bankAngle + forwardLean;

    let facing = baseFacing;
    let spinScaleX = 1;
    const isTwirling = sk.twirlTimer > 0;
    if (isTwirling) {
      const p = 1 - sk.twirlTimer / sk.twirlDuration;
      const cosSpin = Math.cos(p * Math.PI * 2 * sk.twirlDir);
      spinScaleX = Math.max(0.28, Math.abs(cosSpin));
      facing = cosSpin >= 0 ? facing : -facing;
    }

    // 1. Clear vertical mirror reflection of the skater on the icy surface
    const reflAlpha = palette.reflectionAlpha * sk.opacity * clamp(1 - sk.hopHeight * 0.032, 0.35, 1);
    ctx.save();
    ctx.globalAlpha = reflAlpha;
    ctx.translate(sk.x, sk.y + 3.0 + (sk.hopHeight + bob) * 0.72);
    ctx.scale(depthScale, -depthScale * 0.62);
    ctx.rotate(-bodyTilt * 0.7);
    if (isTwirling) {
      ctx.scale(spinScaleX, 1);
    }
    if (useSprite) {
      drawCustomSprite(sk, facing, isTwirling, isStopping);
    } else {
      ctx.scale(SKATER_SCALE, SKATER_SCALE);
      const stride = sk.speed > 12 ? sk.stridePhase : 0.35;
      drawIllustratedSkater(sk, facing, baseFacing, stride, isTwirling, isStopping);
    }
    ctx.restore();

    // 2. Soft contact shadow on the ice
    ctx.save();
    ctx.globalAlpha = sk.opacity;
    ctx.fillStyle = palette.shadow;
    ctx.beginPath();
    ctx.ellipse(
      sk.x,
      sk.y + 3.2,
      (useSprite ? 19.5 : 15.2) * shadowScale,
      (useSprite ? 5.0 : 4.4) * shadowScale,
      0,
      0,
      Math.PI * 2,
    );
    ctx.fill();
    ctx.restore();

    // 3. Trailing festive striped scarf (drawn for Canvas-illustrated skater)
    if (!useSprite) {
      drawScarfForSkater(sk);
    }

    // 4. Skater body with perspective depth scale, glide posture & turn banking
    ctx.save();
    ctx.globalAlpha = sk.opacity;
    ctx.translate(sk.x, sk.y - sk.hopHeight - bob);
    ctx.scale(depthScale, depthScale);
    ctx.rotate(bodyTilt);
    if (isTwirling) {
      ctx.scale(spinScaleX, 1);
    }

    if (useSprite) {
      drawCustomSprite(sk, facing, isTwirling, isStopping);
    } else {
      ctx.scale(SKATER_SCALE, SKATER_SCALE);
      const stride = sk.speed > 12 ? sk.stridePhase : 0.35;
      drawIllustratedSkater(sk, facing, baseFacing, stride, isTwirling, isStopping);
    }

    ctx.restore();
  }

  function drawSkaters() {
    if (skaters.length === 0) return;
    // Sort by Y so lower skaters naturally overlap upper skaters
    const ordered = skaters.slice().sort(function (a, b) { return a.y - b.y; });
    for (let i = 0; i < ordered.length; i += 1) {
      drawSingleSkater(ordered[i]);
    }
  }

  function renderFrame(ts) {
    if (isHolidayExpired()) {
      destroy();
      return;
    }
    if (destroyed || !enabled || document.hidden) {
      rafId = null;
      return;
    }

    if (!lastTs) lastTs = ts;
    const dt = Math.min((ts - lastTs) / 1000, FIXED_DT_CAP);
    lastTs = ts;

    updateMeltCards(dt);
    updateSkaters(dt, ts);
    updateParticles(dt, ts);

    ctx.clearRect(0, 0, viewW, viewH);
    // 1. Background & midground heavy snowfall
    drawSnowflakes(0, 1);
    // 2. Bold full-page frozen ice glaze, crystalline cracks, diagonal sheen, etched trails & hover-to-clear melt holes
    drawFrozenIceOverlay(ts);
    // 3. Multiple concurrent skaters + inverted ice reflections + shadows
    drawSkaters();
    // 4. Frosty ice-crystal spray puffs & twirl sparkles
    drawSparkles();
    // 5. Dramatic large foreground snowflakes across the viewport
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

    buildIceCracks();
    staticIceDirty = true;

    const rink = getRinkMetrics();
    for (let i = 0; i < skaters.length; i += 1) {
      const sk = skaters[i];
      if (sk.state === "skating") {
        sk.x = clamp(sk.x, 32, viewW - 32);
        sk.y = clamp(sk.y, rink.skateMinY, rink.skateMaxY);
      }
      sk.trailBreak = true;
    }
    syncSnowflakeCount();
  }

  function ensureCanvas() {
    if (canvas) return;
    canvas = document.createElement("canvas");
    canvas.className = "holiday-skater-canvas";
    canvas.setAttribute("aria-hidden", "true");
    document.body.appendChild(canvas);
    ctx = canvas.getContext("2d");
    buildSnowSprites();
    resizeCanvas();
    seedInitialSkaters();
  }

  function startLoop() {
    if (destroyed || !enabled || document.hidden || isHolidayExpired()) return;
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
      const entry = toggleButtons[i];
      const btn = entry.btn;
      btn.setAttribute("aria-pressed", enabled ? "true" : "false");
      btn.classList.toggle("is-active", enabled);
      btn.title = enabled
        ? "关闭冰面与小人特效（圣诞限定，圣诞后自动下线）"
        : "开启冰面与小人特效（圣诞限定，圣诞后自动下线）";
      btn.setAttribute(
        "aria-label",
        enabled
          ? "关闭冰面与小人特效（圣诞后自动下线）"
          : "开启冰面与小人特效（圣诞后自动下线）"
      );
      if (entry.labelEl) {
        entry.labelEl.textContent = enabled ? "关闭冰面与小人" : "开启冰面与小人";
      }
    }
  }

  function setEnabled(nextEnabled, options) {
    const opts = options || {};
    if (destroyed || isHolidayExpired()) {
      enabled = false;
      stopLoop(true);
      syncToggleButtons();
      return false;
    }
    const next = Boolean(nextEnabled);
    enabled = next;

    if (opts.persist !== false) {
      writeStorage(STORAGE_KEY, next ? "on" : "off");
    }

    syncToggleButtons();

    if (enabled) {
      if (!customSprite.url && !customSprite.explicitlyCleared) {
        setSprite("default");
      }
      startLoop();
    } else {
      stopLoop(true);
    }

    if (opts.announce && window.LiveAnnouncer && typeof window.LiveAnnouncer.announce === "function") {
      window.LiveAnnouncer.announce(
        enabled ? "已开启圣诞冰面与小人特效" : "已关闭圣诞冰面与小人特效，圣诞后将自动下线",
        "polite"
      );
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
      '<line class="holiday-toggle-slash" x1="4" y1="4" x2="20" y2="20"/>' +
      "</svg>"
    );
  }

  function mountToggleControl() {
    if (destroyed || isHolidayExpired() || document.querySelector("[data-holiday-toggle]")) return;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("data-holiday-toggle", "1");
    btn.innerHTML = buildSnowflakeIconSvg();

    const themeTrigger = document.querySelector("[data-theme-picker]");
    const anchor = themeTrigger ? (themeTrigger.closest(".theme-picker") || themeTrigger) : null;

    let labelEl = null;
    let createdGroup = null;

    if (anchor && anchor.parentNode) {
      const parent = anchor.parentNode;
      const inOverflow = Boolean(anchor.closest(".header-overflow-menu"));
      btn.className = "icon-btn holiday-toggle-btn";
      if (inOverflow) {
        labelEl = document.createElement("span");
        labelEl.className = "overflow-item-label";
        btn.appendChild(labelEl);
      }
      const dotEl = document.createElement("span");
      dotEl.className = "holiday-toggle-dot";
      dotEl.setAttribute("aria-hidden", "true");
      btn.appendChild(dotEl);

      if (parent.classList && parent.classList.contains("portal-header-inner")) {
        createdGroup = document.createElement("div");
        createdGroup.className = "portal-header-right holiday-header-group";
        parent.insertBefore(createdGroup, anchor);
        createdGroup.appendChild(btn);
        createdGroup.appendChild(anchor);
      } else {
        parent.insertBefore(btn, anchor);
      }
    } else {
      btn.className = "holiday-toggle-btn holiday-toggle-fab";
      labelEl = document.createElement("span");
      labelEl.className = "holiday-toggle-label";
      btn.appendChild(labelEl);
      const dotEl = document.createElement("span");
      dotEl.className = "holiday-toggle-dot";
      dotEl.setAttribute("aria-hidden", "true");
      btn.appendChild(dotEl);
      document.body.appendChild(btn);
    }

    btn.addEventListener("click", function () {
      toggle();
    });

    toggleButtons.push({ btn, labelEl, createdGroup, anchor });
    syncToggleButtons();
  }

  function handleThemeChange(nextTheme) {
    activeTheme = typeof nextTheme === "string" && PALETTES[nextTheme] ? nextTheme : detectActiveTheme();
    palette = getPalette(activeTheme);
    trailStylePalette = null;
    trailBucketStyles = null;
    staticIceDirty = true;
    buildSnowSprites();
  }

  function onThemeEvent(e) {
    if (e && e.detail && e.detail.theme) {
      handleThemeChange(e.detail.theme);
    } else {
      handleThemeChange(detectActiveTheme());
    }
  }

  function onPointerMove(e) {
    if (destroyed || !enabled || !e) return;
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.active = true;
    pointer.lastMoveTime = performance.now();
    const card = findCardFromTarget(e.target);
    if (card) {
      hoveredCardEl = card;
    } else if (typeof document.elementFromPoint === "function") {
      refreshHoveredCardFromPoint();
    } else {
      hoveredCardEl = null;
    }
  }

  function onPointerOver(e) {
    if (destroyed || !enabled || !e) return;
    hoveredCardEl = findCardFromTarget(e.target);
  }

  function onPointerLeave() {
    hoveredCardEl = null;
    pointer.active = false;
  }

  function onFocusIn(e) {
    if (destroyed || !enabled || !e) return;
    focusedCardEl = findCardFromTarget(e.target);
  }

  function onFocusOut(e) {
    if (!e) {
      focusedCardEl = null;
      return;
    }
    const nextCard = findCardFromTarget(e.relatedTarget);
    focusedCardEl = nextCard;
  }

  function onScroll() {
    if (destroyed || !enabled) return;
    if (pointer.active) {
      refreshHoveredCardFromPoint();
    }
    for (let i = 0; i < meltCards.length; i += 1) {
      const geom = readCardGeometry(meltCards[i].el);
      if (geom) meltCards[i].rect = geom;
    }
  }

  function onPointerDown(e) {
    if (destroyed || !enabled || !e) return;
    for (let i = 0; i < skaters.length; i += 1) {
      const sk = skaters[i];
      const dx = e.clientX - sk.x;
      const dy = e.clientY - sk.y;
      if (dx * dx + dy * dy <= 150 * 150) {
        triggerTwirl(sk, dx >= 0 ? 1 : -1);
        emitIceSpray(sk.x, sk.y - 8, Math.atan2(dy, dx), 8, 1.1);
      }
    }
  }

  function onVisibilityChange() {
    if (destroyed) return;
    if (isHolidayExpired()) {
      destroy();
      return;
    }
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
    if (!e || e.key !== STORAGE_KEY || isHolidayExpired()) return;
    if (e.newValue === "on" && !enabled) {
      setEnabled(true, { persist: false });
    } else if (e.newValue === "off" && enabled) {
      setEnabled(false, { persist: false });
    }
  }

  function init() {
    if (destroyed || isHolidayExpired()) {
      enabled = false;
      return;
    }
    handleThemeChange(detectActiveTheme());
    mountToggleControl();
    if (enabled && !customSprite.url && !customSprite.explicitlyCleared) {
      setSprite("default");
    }

    if (window.MedicalQuizTheme && typeof window.MedicalQuizTheme.onChange === "function") {
      unsubscribeTheme = window.MedicalQuizTheme.onChange(handleThemeChange);
    }
    window.addEventListener("mq-theme-change", onThemeEvent);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    window.addEventListener("blur", onPointerLeave, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    window.addEventListener("resize", onResize, { passive: true });
    window.addEventListener("storage", onStorage);
    document.addEventListener("pointerover", onPointerOver, { passive: true });
    document.addEventListener("pointerleave", onPointerLeave, { passive: true });
    document.addEventListener("focusin", onFocusIn, { passive: true });
    document.addEventListener("focusout", onFocusOut, { passive: true });
    document.addEventListener("visibilitychange", onVisibilityChange);

    if (enabled && !document.hidden) {
      startLoop();
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    enabled = false;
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
    window.removeEventListener("pointerdown", onPointerDown);
    window.removeEventListener("blur", onPointerLeave);
    window.removeEventListener("scroll", onScroll, true);
    window.removeEventListener("resize", onResize);
    window.removeEventListener("storage", onStorage);
    document.removeEventListener("pointerover", onPointerOver);
    document.removeEventListener("pointerleave", onPointerLeave);
    document.removeEventListener("focusin", onFocusIn);
    document.removeEventListener("focusout", onFocusOut);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    if (canvas && canvas.parentNode) {
      canvas.parentNode.removeChild(canvas);
    }
    while (toggleButtons.length > 0) {
      const entry = toggleButtons.pop();
      if (entry.createdGroup && entry.createdGroup.parentNode && entry.anchor) {
        entry.createdGroup.parentNode.insertBefore(entry.anchor, entry.createdGroup);
        entry.createdGroup.parentNode.removeChild(entry.createdGroup);
      } else if (entry.btn && entry.btn.parentNode) {
        entry.btn.parentNode.removeChild(entry.btn);
      }
    }
    canvas = null;
    ctx = null;
    iceCanvas = null;
    iceCtx = null;
    staticIceCanvas = null;
    staticIceCtx = null;
    staticIceDirty = true;
    trailStylePalette = null;
    trailBucketStyles = null;
    for (let b = 0; b < trailBuckets.length; b += 1) {
      trailBuckets[b].length = 0;
    }
    snowBallStamp = null;
    snowCrystalStamp = null;
    hoveredCardEl = null;
    focusedCardEl = null;
    meltCards.length = 0;
    skaters.length = 0;
    trails.length = 0;
    sparkles.length = 0;
    snowflakes.length = 0;
    customSprite.token += 1;
    customSprite.image = null;
    customSprite.loaded = false;
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }

  window.MedicalQuizHoliday = {
    STORAGE_KEY,
    SUNSET_AT: HOLIDAY_SUNSET_ISO,
    CARD_SELECTOR,
    PALETTES,
    getPalette,
    getRinkMetrics,
    isExpired: isHolidayExpired,
    isEnabled: function () { return !isHolidayExpired() && enabled; },
    setEnabled,
    toggle,
    setSprite,
    getSprite,
    get spriteUrl() { return customSprite.url; },
    set spriteUrl(nextUrl) { setSprite(nextUrl); },
    getState: function () {
      const primary = skaters[0] || null;
      const limits = getSkaterLimits();
      let maxMelt = 0;
      let meltedCount = 0;
      for (let i = 0; i < meltCards.length; i += 1) {
        if (meltCards[i].melt > maxMelt) maxMelt = meltCards[i].melt;
        if (meltCards[i].melt > 0.05) meltedCount += 1;
      }
      const expired = isHolidayExpired();
      return {
        enabled: !expired && enabled,
        expired,
        sunsetAt: HOLIDAY_SUNSET_ISO,
        theme: activeTheme,
        running: Boolean(rafId),
        reducedMotion: prefersReducedMotion(),
        trailCount: trails.length,
        snowflakeCount: snowflakes.length,
        sparkleCount: sparkles.length,
        skaterCount: skaters.length,
        maxSkaters: limits.max,
        skaterX: primary ? primary.x : 0,
        skaterY: primary ? primary.y : 0,
        skaters: skaters.map(function (s) {
          return { x: s.x, y: s.y, state: s.state };
        }),
        hoveredCardCount: (hoveredCardEl ? 1 : 0) + (focusedCardEl && focusedCardEl !== hoveredCardEl ? 1 : 0),
        meltedCardCount: meltedCount,
        activeMeltProgress: maxMelt,
        rink: getRinkMetrics(),
        spriteUrl: customSprite.url,
        spriteLoaded: customSprite.loaded,
        spriteFrames: customSprite.frames,
      };
    },
    destroy,
  };
})();
