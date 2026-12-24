/* Festive Christmas Ice-Skater Canvas Overlay (Google AI Studio-inspired).
 * Zero external dependencies, CSP-safe, full file:// compatibility, 5-theme aware.
 * Respects prefers-reduced-motion, pauses on document.hidden, and syncs across tabs.
 */
(function () {
  "use strict";

  const STORAGE_KEY = "medical_quiz_holiday_skater_v1";
  const MAX_TRAIL_POINTS = 220;
  const TRAIL_LIFETIME = 4.6;
  const MAX_SPARKLES = 60;
  const MAX_SNOWFLAKES_DESKTOP = 28;
  const MAX_SNOWFLAKES_MOBILE = 16;
  const SCARF_SEGMENTS = 7;
  const SCARF_SEG_LEN = 4.6;
  const FIXED_DT_CAP = 0.05;

  const PALETTES = {
    light: {
      scheme: "light",
      trail: "30, 58, 138",
      trailHighlight: "59, 130, 246",
      trailAlpha: 0.24,
      snow: "59, 110, 198",
      snowCore: "255, 255, 255",
      snowAlpha: 0.42,
      sparkle: "37, 99, 235",
      sparkleCore: "255, 255, 255",
      shadow: "rgba(17, 24, 39, 0.14)",
      coat: "#1E3A8A",
      coatShade: "#162B66",
      pants: "#1E293B",
      hat: "#D92D20",
      hatShade: "#B42318",
      scarfMain: "#DC2626",
      scarfStripe: "#FEF3C7",
      fur: "#FFFFFF",
      furStroke: "rgba(30, 58, 138, 0.22)",
      skin: "#FDE2C8",
      cheek: "rgba(244, 63, 94, 0.42)",
      eye: "#1F2937",
      boot: "#1E293B",
      blade: "#64748B",
      bladeGlint: "#E2E8F0",
      mitten: "#DC2626",
      outline: "rgba(17, 24, 39, 0.22)",
    },
    paper: {
      scheme: "light",
      trail: "40, 75, 122",
      trailHighlight: "85, 121, 168",
      trailAlpha: 0.23,
      snow: "71, 100, 140",
      snowCore: "250, 246, 238",
      snowAlpha: 0.38,
      sparkle: "40, 75, 122",
      sparkleCore: "255, 251, 240",
      shadow: "rgba(38, 32, 25, 0.14)",
      coat: "#284B7A",
      coatShade: "#1D385C",
      pants: "#2C2620",
      hat: "#C42828",
      hatShade: "#9E1F1F",
      scarfMain: "#C42828",
      scarfStripe: "#FAF3E0",
      fur: "#FFFDF8",
      furStroke: "rgba(40, 75, 122, 0.22)",
      skin: "#FBDCC0",
      cheek: "rgba(225, 76, 76, 0.38)",
      eye: "#262019",
      boot: "#362E26",
      blade: "#6B7280",
      bladeGlint: "#F3EDE2",
      mitten: "#C42828",
      outline: "rgba(38, 32, 25, 0.24)",
    },
    mint: {
      scheme: "light",
      trail: "14, 98, 84",
      trailHighlight: "43, 138, 120",
      trailAlpha: 0.22,
      snow: "14, 98, 84",
      snowCore: "248, 252, 250",
      snowAlpha: 0.38,
      sparkle: "13, 148, 136",
      sparkleCore: "255, 255, 255",
      shadow: "rgba(18, 38, 32, 0.14)",
      coat: "#0E6254",
      coatShade: "#09473D",
      pants: "#163029",
      hat: "#D62828",
      hatShade: "#B01E1E",
      scarfMain: "#D62828",
      scarfStripe: "#ECFDF5",
      fur: "#FFFFFF",
      furStroke: "rgba(14, 98, 84, 0.22)",
      skin: "#FDE2C8",
      cheek: "rgba(244, 63, 94, 0.4)",
      eye: "#122620",
      boot: "#18322B",
      blade: "#5B7A71",
      bladeGlint: "#E1F2EE",
      mitten: "#D62828",
      outline: "rgba(18, 38, 32, 0.22)",
    },
    dark: {
      scheme: "dark",
      trail: "147, 197, 253",
      trailHighlight: "224, 242, 254",
      trailAlpha: 0.32,
      snow: "219, 234, 254",
      snowCore: "255, 255, 255",
      snowAlpha: 0.5,
      sparkle: "147, 197, 253",
      sparkleCore: "255, 255, 255",
      shadow: "rgba(0, 0, 0, 0.36)",
      coat: "#3B82F6",
      coatShade: "#2563EB",
      pants: "#334155",
      hat: "#EF4444",
      hatShade: "#DC2626",
      scarfMain: "#F43F5E",
      scarfStripe: "#FEF9C3",
      fur: "#F8FAFC",
      furStroke: "rgba(148, 163, 184, 0.35)",
      skin: "#FDE0C6",
      cheek: "rgba(251, 113, 133, 0.5)",
      eye: "#0F172A",
      boot: "#475569",
      blade: "#CBD5E1",
      bladeGlint: "#FFFFFF",
      mitten: "#EF4444",
      outline: "rgba(248, 250, 252, 0.26)",
    },
    midnight: {
      scheme: "dark",
      trail: "124, 196, 250",
      trailHighlight: "224, 242, 254",
      trailAlpha: 0.34,
      snow: "186, 230, 253",
      snowCore: "240, 249, 255",
      snowAlpha: 0.52,
      sparkle: "124, 196, 250",
      sparkleCore: "255, 255, 255",
      shadow: "rgba(3, 10, 20, 0.42)",
      coat: "#38BDF8",
      coatShade: "#0284C7",
      pants: "#274163",
      hat: "#F04438",
      hatShade: "#D92D20",
      scarfMain: "#F04438",
      scarfStripe: "#E0F2FE",
      fur: "#F0F9FF",
      furStroke: "rgba(124, 196, 250, 0.35)",
      skin: "#FDE0C6",
      cheek: "rgba(251, 113, 133, 0.5)",
      eye: "#08192C",
      boot: "#3B597E",
      blade: "#BAE6FD",
      bladeGlint: "#FFFFFF",
      mitten: "#F04438",
      outline: "rgba(235, 242, 250, 0.28)",
    },
  };

  function getPalette(themeId) {
    if (typeof themeId === "string" && PALETTES[themeId]) {
      return PALETTES[themeId];
    }
    return PALETTES.light;
  }

  function detectActiveTheme() {
    if (window.MedicalQuizTheme && typeof window.MedicalQuizTheme.getTheme === "function") {
      return window.MedicalQuizTheme.getTheme();
    }
    const attr = document.documentElement && document.documentElement.getAttribute("data-theme");
    return attr && PALETTES[attr] ? attr : "light";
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

  // Pointer passive tracking
  const pointer = {
    x: 0,
    y: 0,
    active: false,
    lastMoveTime: 0,
  };

  // Skater physical state
  const skater = {
    x: viewW * 0.24,
    y: viewH * 0.72,
    heading: -0.35,
    speed: 96,
    targetSpeed: 108,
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
    waypointX: viewW * 0.75,
    waypointY: viewH * 0.35,
    fig8CenterX: viewW * 0.5,
    fig8CenterY: viewH * 0.52,
    fig8Phase: 0,
    fig8RadiusX: Math.min(viewW * 0.26, 260),
    fig8RadiusY: Math.min(viewH * 0.18, 140),
    // Springy hat pom-pom offset (local space)
    pomX: -9,
    pomY: -36,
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
        y: skater.y - 21 + i * 0.6,
      });
    }
  }

  function pickWaypoint() {
    const padX = clamp(viewW * 0.12, 48, 120);
    const padY = clamp(viewH * 0.14, 72, 120);
    let nx = randRange(padX, Math.max(padX + 20, viewW - padX));
    let ny = randRange(padY, Math.max(padY + 20, viewH - padY));
    // Prefer a point reasonably far from current location for sweeping arcs
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const dx = nx - skater.x;
      const dy = ny - skater.y;
      if (dx * dx + dy * dy > 220 * 220) break;
      nx = randRange(padX, Math.max(padX + 20, viewW - padX));
      ny = randRange(padY, Math.max(padY + 20, viewH - padY));
    }
    skater.waypointX = nx;
    skater.waypointY = ny;
  }

  function createSnowflake(randomY) {
    const layer = Math.random() < 0.28 ? 2 : Math.random() < 0.6 ? 1 : 0;
    const depth = layer === 2 ? 1.0 : layer === 1 ? 0.68 : 0.42;
    return {
      x: Math.random() * viewW,
      y: randomY ? Math.random() * viewH : -randRange(6, 28),
      layer,
      depth,
      radius: layer === 2 ? randRange(2.4, 3.8) : layer === 1 ? randRange(1.5, 2.4) : randRange(1.0, 1.7),
      vy: randRange(12, 26) * depth,
      driftAmp: randRange(8, 22) * depth,
      driftFreq: randRange(0.5, 1.3),
      phase: Math.random() * Math.PI * 2,
      rot: Math.random() * Math.PI * 2,
      rotSpeed: randRange(-0.8, 0.8),
      alphaScale: randRange(0.55, 1.0),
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

  function emitIceSpray(x, y, dirAngle, count, boost) {
    const speedBoost = boost || 1;
    for (let i = 0; i < count; i += 1) {
      if (sparkles.length >= MAX_SPARKLES) {
        sparkles.shift();
      }
      const spread = dirAngle + randRange(-0.85, 0.85);
      const spd = randRange(28, 86) * speedBoost;
      sparkles.push({
        x: x + randRange(-3, 3),
        y: y + randRange(-2, 2),
        vx: Math.cos(spread) * spd,
        vy: Math.sin(spread) * spd - randRange(10, 32) * speedBoost,
        life: 0,
        maxLife: randRange(0.35, 0.78),
        size: randRange(1.6, 3.4),
        isStar: Math.random() < 0.48,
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
    emitIceSpray(skater.x, skater.y, skater.heading + Math.PI, 10, 1.15);
  }

  function chooseNextChoreography() {
    const roll = Math.random();
    if (roll < 0.52) {
      skater.mode = "sweep";
      skater.modeTimer = randRange(5.5, 9.0);
      pickWaypoint();
    } else if (roll < 0.82) {
      skater.mode = "figure8";
      skater.modeTimer = randRange(6.5, 9.5);
      skater.fig8CenterX = clamp(skater.x + randRange(-100, 100), viewW * 0.24, viewW * 0.76);
      skater.fig8CenterY = clamp(skater.y + randRange(-70, 70), viewH * 0.26, viewH * 0.74);
      skater.fig8RadiusX = clamp(viewW * 0.18, 95, 220);
      skater.fig8RadiusY = clamp(viewH * 0.14, 65, 130);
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

      if (pointerEngaged) {
        const dx = pointer.x - skater.x;
        const dy = pointer.y - skater.y;
        const dist = Math.hypot(dx, dy);
        const orbitRadius = 112;
        if (dist < orbitRadius) {
          // Gently glide tangentially around the cursor so we never cover it
          const angleFromPointer = Math.atan2(skater.y - pointer.y, skater.x - pointer.x);
          targetX = pointer.x + Math.cos(angleFromPointer + 0.7) * orbitRadius;
          targetY = pointer.y + Math.sin(angleFromPointer + 0.7) * orbitRadius;
          desiredSpeed = 94;
        } else {
          targetX = pointer.x;
          targetY = pointer.y;
          desiredSpeed = clamp(82 + dist * 0.14, 92, 152);
        }
        maxTurnRate = 3.1;
      } else if (skater.mode === "figure8") {
        skater.fig8Phase += dt * 0.85;
        targetX = skater.fig8CenterX + Math.sin(skater.fig8Phase) * skater.fig8RadiusX;
        targetY = skater.fig8CenterY + Math.sin(skater.fig8Phase * 2) * skater.fig8RadiusY * 0.65;
        desiredSpeed = 108;
        maxTurnRate = 3.0;
        if (skater.modeTimer <= 0) {
          chooseNextChoreography();
        }
      } else {
        // Sweeping arc toward waypoint
        const distToWp = Math.hypot(skater.waypointX - skater.x, skater.waypointY - skater.y);
        if (distToWp < 78) {
          if (Math.random() < 0.24 && skater.twirlTimer <= 0) {
            triggerTwirl();
          }
          pickWaypoint();
        }
        if (skater.modeTimer <= 0) {
          chooseNextChoreography();
        }
        desiredSpeed = 104 + Math.sin(skater.stridePhase * 2) * 14;
      }

      // Soft boundary steering so skater stays gracefully within the viewport
      const margin = 56;
      let steerX = targetX - skater.x;
      let steerY = targetY - skater.y;
      if (skater.x < margin) steerX += (margin - skater.x) * 3.2;
      if (skater.x > viewW - margin) steerX -= (skater.x - (viewW - margin)) * 3.2;
      if (skater.y < margin + 24) steerY += (margin + 24 - skater.y) * 3.2;
      if (skater.y > viewH - margin) steerY -= (skater.y - (viewH - margin)) * 3.2;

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

      carvingNow = Math.abs(skater.turnRate) > 1.35 && skater.speed > 75;
      if (carvingNow && Math.random() < dt * 16) {
        const sprayDir = skater.heading + Math.PI + (skater.turnRate > 0 ? -0.55 : 0.55);
        emitIceSpray(skater.x, skater.y, sprayDir, 1, 0.8);
      }
    }

    // Advance position
    skater.x += Math.cos(skater.heading) * skater.speed * dt;
    skater.y += Math.sin(skater.heading) * skater.speed * dt;

    // Hard safety clamp
    skater.x = clamp(skater.x, 18, viewW - 18);
    skater.y = clamp(skater.y, 44, viewH - 18);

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

    // Springy pom-pom physics (local space relative to head)
    const dirSign = skater.facingBlend >= 0 ? 1 : -1;
    const restPomX = -dirSign * 9.5 - skater.bankAngle * 10;
    const restPomY = -36 + Math.abs(skater.bankAngle) * 3 + (skater.hopHeight > 0 ? 3.5 : 0);
    const springK = 54;
    const damping = 6.2;
    skater.pomVx += ((restPomX - skater.pomX) * springK - skater.pomVx * damping) * dt;
    skater.pomVy += ((restPomY - skater.pomY) * springK - skater.pomVy * damping) * dt;
    skater.pomX += skater.pomVx * dt;
    skater.pomY += skater.pomVy * dt;

    // Update multi-segment scarf chain in world space
    const neckX = skater.x + Math.sin(skater.bankAngle) * 18;
    const neckY = skater.y - skater.hopHeight - Math.cos(skater.bankAngle) * 19;
    if (skater.scarf.length !== SCARF_SEGMENTS) {
      initScarf();
    }
    skater.scarf[0].x = neckX;
    skater.scarf[0].y = neckY;
    const flutterTime = nowMs * 0.008;
    for (let i = 1; i < skater.scarf.length; i += 1) {
      const prev = skater.scarf[i - 1];
      const curr = skater.scarf[i];
      // Subtle wind trailing opposite to heading + gentle flutter
      const windX = -Math.cos(skater.heading) * (16 + skater.speed * 0.16) * dt;
      const windY = (-Math.sin(skater.heading) * (10 + skater.speed * 0.12) + Math.sin(flutterTime + i * 0.9) * 16) * dt;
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
        const stance = 3.2 + Math.abs(Math.sin(skater.stridePhase)) * 1.6;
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

  function updateParticles(dt) {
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

    // Update ambient snowflakes
    for (let i = 0; i < snowflakes.length; i += 1) {
      const f = snowflakes[i];
      f.phase += dt * f.driftFreq;
      f.y += f.vy * dt;
      f.x += Math.sin(f.phase) * f.driftAmp * dt;
      f.rot += f.rotSpeed * dt;
      if (f.y > viewH + 16) {
        f.y = -12;
        f.x = Math.random() * viewW;
      } else if (f.x < -18) {
        f.x = viewW + 14;
      } else if (f.x > viewW + 18) {
        f.x = -14;
      }
    }
  }

  function drawTrails() {
    if (trails.length < 2) return;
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
      const alpha = fade * (palette.trailAlpha + carve * 0.24);
      const width = 1.05 + carve * 0.95;

      // Left blade mark
      ctx.strokeStyle = `rgba(${palette.trail}, ${alpha.toFixed(3)})`;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(prev.lx, prev.ly);
      ctx.lineTo(curr.lx, curr.ly);
      ctx.stroke();

      // Right blade mark
      ctx.beginPath();
      ctx.moveTo(prev.rx, prev.ry);
      ctx.lineTo(curr.rx, curr.ry);
      ctx.stroke();

      // Crisp frosted edge glint on sharp carves
      if (carve > 0.35) {
        ctx.strokeStyle = `rgba(${palette.trailHighlight}, ${(fade * carve * 0.28).toFixed(3)})`;
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(prev.lx + 0.7, prev.ly - 0.7);
        ctx.lineTo(curr.lx + 0.7, curr.ly - 0.7);
        ctx.stroke();
      }
    }
  }

  function drawSnowflakes() {
    for (let i = 0; i < snowflakes.length; i += 1) {
      const f = snowflakes[i];
      const alpha = palette.snowAlpha * f.alphaScale * (0.45 + f.depth * 0.55);
      ctx.save();
      ctx.translate(f.x, f.y);

      if (f.layer === 2) {
        // Delicate 6-arm crystal snowflake
        ctx.rotate(f.rot);
        ctx.strokeStyle = `rgba(${palette.snow}, ${alpha.toFixed(3)})`;
        ctx.lineWidth = 1.05;
        ctx.lineCap = "round";
        const r = f.radius;
        for (let arm = 0; arm < 3; arm += 1) {
          const a = (arm * Math.PI) / 3;
          const cx = Math.cos(a) * r;
          const cy = Math.sin(a) * r;
          ctx.beginPath();
          ctx.moveTo(-cx, -cy);
          ctx.lineTo(cx, cy);
          ctx.stroke();
        }
        ctx.fillStyle = `rgba(${palette.snowCore}, ${(alpha * 0.85).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Soft drifting snow dot
        ctx.fillStyle = `rgba(${palette.snow}, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(0, 0, f.radius, 0, Math.PI * 2);
        ctx.fill();
        if (f.layer === 1) {
          ctx.fillStyle = `rgba(${palette.snowCore}, ${(alpha * 0.65).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(0, 0, f.radius * 0.45, 0, Math.PI * 2);
          ctx.fill();
        }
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

      if (p.isStar) {
        const s = p.size * (1 - progress * 0.35);
        ctx.strokeStyle = `rgba(${palette.sparkle}, ${(alpha * 0.9).toFixed(3)})`;
        ctx.lineWidth = 1.1;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(-s, 0);
        ctx.lineTo(s, 0);
        ctx.moveTo(0, -s);
        ctx.lineTo(0, s);
        ctx.stroke();

        ctx.fillStyle = `rgba(${palette.sparkleCore}, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(0, 0, s * 0.35, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = `rgba(${palette.sparkle}, ${(alpha * 0.65).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(0, 0, p.size * 0.55, 0, Math.PI * 2);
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

    // Base festive red scarf ribbon
    for (let i = 1; i < skater.scarf.length; i += 1) {
      const a = skater.scarf[i - 1];
      const b = skater.scarf[i];
      const t = i / (skater.scarf.length - 1);
      ctx.strokeStyle = palette.scarfMain;
      ctx.lineWidth = lerp(4.2, 2.4, t);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();

      // Festive cream/gold accent stripe on alternating segments
      if (i === 2 || i === 4) {
        const mx = (a.x + b.x) * 0.5;
        const my = (a.y + b.y) * 0.5;
        ctx.strokeStyle = palette.scarfStripe;
        ctx.lineWidth = lerp(3.4, 2.0, t);
        ctx.beginPath();
        ctx.moveTo(lerp(a.x, mx, 0.6), lerp(a.y, my, 0.6));
        ctx.lineTo(lerp(b.x, mx, 0.6), lerp(b.y, my, 0.6));
        ctx.stroke();
      }
    }

    // Little scarf fringe at the tail
    const tail = skater.scarf[skater.scarf.length - 1];
    const prev = skater.scarf[skater.scarf.length - 2];
    const tailAngle = Math.atan2(tail.y - prev.y, tail.x - prev.x);
    ctx.strokeStyle = palette.scarfStripe;
    ctx.lineWidth = 1.1;
    for (let f = -1; f <= 1; f += 2) {
      ctx.beginPath();
      ctx.moveTo(tail.x, tail.y);
      ctx.lineTo(
        tail.x + Math.cos(tailAngle + f * 0.35) * 3.4,
        tail.y + Math.sin(tailAngle + f * 0.35) * 3.4,
      );
      ctx.stroke();
    }

    ctx.restore();
  }

  function drawLeg(hipX, hipY, stride, facing, isFront) {
    const kneeX = hipX + Math.sin(stride) * 4.5 * facing;
    const kneeY = hipY + 5.5;
    const footX = hipX + Math.sin(stride) * 7.8 * facing;
    const footY = hipY + 11.2 - Math.max(0, -Math.sin(stride)) * 2.4;

    // Leg
    ctx.strokeStyle = palette.pants;
    ctx.lineWidth = isFront ? 3.2 : 2.8;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(hipX, hipY);
    ctx.quadraticCurveTo(kneeX, kneeY, footX, footY);
    ctx.stroke();

    // Skate boot
    ctx.fillStyle = palette.boot;
    ctx.beginPath();
    ctx.ellipse(footX + facing * 1.4, footY + 0.6, 3.6, 2.2, 0, 0, Math.PI * 2);
    ctx.fill();

    // Skate blade
    ctx.strokeStyle = palette.blade;
    ctx.lineWidth = 1.35;
    ctx.beginPath();
    ctx.moveTo(footX - facing * 2.6, footY + 3.1);
    ctx.lineTo(footX + facing * 4.6, footY + 3.1);
    ctx.quadraticCurveTo(footX + facing * 6.2, footY + 2.8, footX + facing * 6.4, footY + 1.6);
    ctx.stroke();

    // Blade glint
    ctx.strokeStyle = palette.bladeGlint;
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(footX - facing * 1.2, footY + 2.6);
    ctx.lineTo(footX + facing * 3.2, footY + 2.6);
    ctx.stroke();
  }

  function drawArm(shoulderX, shoulderY, swing, facing, lifted) {
    const handX = lifted
      ? shoulderX + facing * 9.5
      : shoulderX + Math.sin(swing) * 7.2 * facing;
    const handY = lifted
      ? shoulderY - 6.5
      : shoulderY + 6.4 - Math.abs(Math.sin(swing)) * 1.8;

    ctx.strokeStyle = palette.coat;
    ctx.lineWidth = 2.9;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(shoulderX, shoulderY);
    ctx.quadraticCurveTo(
      (shoulderX + handX) * 0.5 + facing * 1.2,
      (shoulderY + handY) * 0.5 + 1.6,
      handX,
      handY,
    );
    ctx.stroke();

    // Cozy mitten
    ctx.fillStyle = palette.mitten;
    ctx.beginPath();
    ctx.arc(handX, handY, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawSkater() {
    const bob = skater.speed > 12 ? Math.abs(Math.sin(skater.stridePhase)) * 1.6 : Math.sin(performance.now() * 0.004) * 0.6;
    const shadowScale = clamp(1 - skater.hopHeight * 0.025, 0.55, 1);

    // 1. Soft ground shadow on the ice
    ctx.save();
    ctx.fillStyle = palette.shadow;
    ctx.beginPath();
    ctx.ellipse(skater.x, skater.y + 3.5, 11.5 * shadowScale, 4.0 * shadowScale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 2. Trailing festive scarf
    drawScarf();

    // 3. Skater body
    ctx.save();
    ctx.translate(skater.x, skater.y - skater.hopHeight - bob);
    ctx.rotate(skater.bankAngle);

    // Twirl horizontal spin squeeze
    let facing = skater.facingBlend >= 0 ? 1 : -1;
    let spinScaleX = 1;
    const isTwirling = skater.twirlTimer > 0;
    if (isTwirling) {
      const p = 1 - skater.twirlTimer / skater.twirlDuration;
      const cosSpin = Math.cos(p * Math.PI * 2 * skater.twirlDir);
      spinScaleX = Math.max(0.28, Math.abs(cosSpin));
      facing = cosSpin >= 0 ? facing : -facing;
      ctx.scale(spinScaleX, 1);
    }

    const stride = skater.speed > 12 ? skater.stridePhase : 0.35;

    // Back leg & back arm
    drawLeg(-facing * 1.2, -13.5, stride + Math.PI, facing, false);
    drawArm(-facing * 2.2, -19.5, stride, facing, isTwirling);

    // Cozy winter coat torso
    ctx.fillStyle = palette.coat;
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-5.8, -12.5);
    ctx.quadraticCurveTo(-5.2, -21.5, 0, -22.2);
    ctx.quadraticCurveTo(5.2, -21.5, 5.8, -12.5);
    ctx.quadraticCurveTo(0, -10.8, -5.8, -12.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // White fluffy coat hem
    ctx.fillStyle = palette.fur;
    drawRoundedRect(ctx, -6.0, -13.4, 12.0, 2.5, 1.25);
    ctx.fill();

    // Front leg
    drawLeg(facing * 1.4, -13.2, stride, facing, true);

    // Scarf neck wrap
    ctx.fillStyle = palette.scarfMain;
    drawRoundedRect(ctx, -4.6, -23.0, 9.2, 3.2, 1.6);
    ctx.fill();

    // Head
    ctx.fillStyle = palette.skin;
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.arc(facing * 0.4, -27.2, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Rosy winter cheek
    ctx.fillStyle = palette.cheek;
    ctx.beginPath();
    ctx.ellipse(facing * 3.1, -26.0, 1.5, 1.0, 0, 0, Math.PI * 2);
    ctx.fill();

    // Expressive eyes
    ctx.strokeStyle = palette.eye;
    ctx.fillStyle = palette.eye;
    ctx.lineWidth = 1.1;
    ctx.lineCap = "round";
    const eyeX = facing * 2.6;
    const eyeY = -27.6;
    if (isTwirling || skater.isBlinking) {
      // Happy curved eye during twirl or gentle blink
      ctx.beginPath();
      ctx.arc(eyeX, eyeY + 0.4, 1.3, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(eyeX, eyeY, 1.05, 0, Math.PI * 2);
      ctx.fill();
    }

    // Santa Hat (conical festive red with springy pom-pom)
    ctx.fillStyle = palette.hat;
    ctx.beginPath();
    ctx.moveTo(-5.4, -30.2);
    ctx.quadraticCurveTo(-facing * 2.5, -39.0, skater.pomX, skater.pomY);
    ctx.quadraticCurveTo(facing * 3.5, -36.5, 5.8, -30.2);
    ctx.closePath();
    ctx.fill();

    // Fluffy white Santa hat brim
    ctx.fillStyle = palette.fur;
    ctx.strokeStyle = palette.furStroke;
    ctx.lineWidth = 0.8;
    drawRoundedRect(ctx, -6.0, -31.8, 12.2, 3.2, 1.6);
    ctx.fill();
    ctx.stroke();

    // Bobbing white pom-pom
    ctx.fillStyle = palette.fur;
    ctx.strokeStyle = palette.furStroke;
    ctx.beginPath();
    ctx.arc(skater.pomX, skater.pomY, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Front arm
    drawArm(facing * 2.2, -19.2, stride + Math.PI, facing, isTwirling);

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
    updateParticles(dt);

    ctx.clearRect(0, 0, viewW, viewH);
    drawSnowflakes();
    drawTrails();
    drawSparkles();
    drawSkater();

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

    skater.x = clamp(skater.x, 32, viewW - 32);
    skater.y = clamp(skater.y, 64, viewH - 32);
    skater.trailBreak = true;
    syncSnowflakeCount();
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

  function setEnabled(nextEnabled, options) {
    const opts = options || {};
    const next = Boolean(nextEnabled);
    enabled = next;

    if (opts.persist !== false) {
      writeStorage(STORAGE_KEY, next ? "on" : "off");
    }

    syncToggleButtons();

    if (enabled) {
      startLoop();
    } else {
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
  }

  function onPointerDown(e) {
    if (!enabled || !e) return;
    const dx = e.clientX - skater.x;
    const dy = e.clientY - skater.y;
    if (dx * dx + dy * dy <= 165 * 165) {
      triggerTwirl(dx >= 0 ? 1 : -1);
      emitIceSpray(skater.x, skater.y - 8, Math.atan2(dy, dx), 8, 1.1);
    }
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

    if (window.MedicalQuizTheme && typeof window.MedicalQuizTheme.onChange === "function") {
      unsubscribeTheme = window.MedicalQuizTheme.onChange(handleThemeChange);
    }
    window.addEventListener("mq-theme-change", onThemeEvent);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", onVisibilityChange);

    if (enabled && !document.hidden) {
      startLoop();
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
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
    window.removeEventListener("resize", onResize);
    window.removeEventListener("storage", onStorage);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    if (canvas && canvas.parentNode) {
      canvas.parentNode.removeChild(canvas);
    }
    canvas = null;
    ctx = null;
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
    PALETTES,
    getPalette,
    isEnabled: function () { return enabled; },
    setEnabled,
    toggle,
    getState: function () {
      return {
        enabled,
        theme: activeTheme,
        running: Boolean(rafId),
        reducedMotion: prefersReducedMotion(),
        trailCount: trails.length,
        snowflakeCount: snowflakes.length,
        sparkleCount: sparkles.length,
      };
    },
    destroy,
  };
})();
