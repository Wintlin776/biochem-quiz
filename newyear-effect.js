/* 元旦 2027 全屏特效（仅生化页面 biochem.html / /biochem）
 * - 自包含：无依赖，样式由脚本注入（CSP 允许 'unsafe-inline' 样式，不允许内联脚本）。
 * - 烟花 + 飘落的金色光点 + 两侧灯笼 + “元旦快乐 2027” 贺卡。
 * - 贺卡上的半透明幕布会拦截点击；点击“开始答题”、幕布或按 Esc 后收起贺卡，
 *   烟花继续以不拦截点击的方式播放，答题不受影响。
 * - “关闭特效”会关闭全部特效并写入 localStorage；之后只保留右下角“开启元旦特效”按钮。
 * - 尊重 prefers-reduced-motion：不播放动画，只显示静态贺卡。
 */
(function () {
  "use strict";

  if (window.__biochemNewYear2027) return;

  var STORAGE_KEY = "biochem_newyear_effect_2027_v1";
  var ROOT_ID = "newYearEffectRoot";
  var COLORS = ["#ffd166", "#ff6b6b", "#f94144", "#ffe8a3", "#ff9f1c", "#ffffff", "#f72585", "#4cc9f0"];

  function readPref() {
    try {
      return window.localStorage.getItem(STORAGE_KEY);
    } catch (e) {
      return null;
    }
  }

  function writePref(value) {
    try {
      window.localStorage.setItem(STORAGE_KEY, value);
    } catch (e) {}
  }

  var reducedMotion = false;
  try {
    reducedMotion = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  } catch (e) {}

  var enabled = readPref() !== "off";
  var greetingOpen = true;
  var root = null;
  var canvas = null;
  var ctx = null;
  var greeting = null;
  var toggleBtn = null;
  var liveRegion = null;
  var rafId = 0;
  var rockets = [];
  var sparks = [];
  var snow = [];
  var lastLaunch = 0;
  var width = 0;
  var height = 0;
  var dpr = 1;

  var CSS = [
    "#" + ROOT_ID + "{position:fixed;inset:0;z-index:9000;pointer-events:none;font-family:inherit;}",
    "#" + ROOT_ID + " .ny-canvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;}",
    "#" + ROOT_ID + " .ny-lantern{position:absolute;top:-6px;width:64px;pointer-events:none;transform-origin:50% 0;animation:ny-swing 4.5s ease-in-out infinite;filter:drop-shadow(0 6px 14px rgba(255,80,40,.45));}",
    "#" + ROOT_ID + " .ny-lantern-left{left:max(12px,3vw);}",
    "#" + ROOT_ID + " .ny-lantern-right{right:max(12px,3vw);animation-delay:-2.2s;}",
    "#" + ROOT_ID + " .ny-lantern svg{display:block;width:100%;height:auto;}",
    "#" + ROOT_ID + " .ny-greeting{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:16px;pointer-events:auto;background:radial-gradient(ellipse at center,rgba(20,8,30,.55),rgba(5,8,22,.78));transition:opacity .35s ease;}",
    "#" + ROOT_ID + " .ny-greeting[hidden]{display:none;}",
    "#" + ROOT_ID + " .ny-card{position:relative;width:min(440px,92vw);padding:34px 26px 26px;border-radius:22px;text-align:center;color:#fff7e6;background:linear-gradient(160deg,#b3122a 0%,#8c0f24 55%,#5e0a1a 100%);border:2px solid #f6c453;box-shadow:0 24px 60px rgba(0,0,0,.5),inset 0 0 0 6px rgba(246,196,83,.18);animation:ny-pop .55s cubic-bezier(.2,.9,.3,1.2) both;}",
    "#" + ROOT_ID + " .ny-kicker{margin:0 0 6px;font-size:15px;letter-spacing:.35em;color:#ffd98a;}",
    "#" + ROOT_ID + " .ny-title{margin:0;font-size:clamp(40px,9vw,64px);line-height:1.15;font-weight:800;letter-spacing:.12em;color:#ffe08a;text-shadow:0 3px 0 #7a0b1c,0 0 22px rgba(255,200,90,.55);}",
    "#" + ROOT_ID + " .ny-year{margin:6px 0 0;font-size:clamp(34px,8vw,56px);font-weight:800;letter-spacing:.2em;color:#fff;text-shadow:0 0 18px rgba(255,214,102,.7);}",
    "#" + ROOT_ID + " .ny-sub{margin:14px 0 22px;font-size:15px;line-height:1.7;color:#ffe9c7;}",
    "#" + ROOT_ID + " .ny-actions{display:flex;gap:12px;justify-content:center;flex-wrap:wrap;}",
    "#" + ROOT_ID + " button{font:inherit;cursor:pointer;}",
    "#" + ROOT_ID + " .ny-btn{min-height:44px;padding:10px 22px;border-radius:999px;font-size:16px;font-weight:600;border:2px solid #f6c453;transition:transform .15s ease,background .15s ease;}",
    "#" + ROOT_ID + " .ny-btn:hover{transform:translateY(-1px);}",
    "#" + ROOT_ID + " .ny-btn:focus-visible,#" + ROOT_ID + " .ny-toggle:focus-visible{outline:3px solid #fff;outline-offset:3px;}",
    "#" + ROOT_ID + " .ny-btn-primary{background:#f6c453;color:#6b0a1a;}",
    "#" + ROOT_ID + " .ny-btn-primary:hover{background:#ffd978;}",
    "#" + ROOT_ID + " .ny-btn-ghost{background:transparent;color:#ffe9c7;}",
    "#" + ROOT_ID + " .ny-btn-ghost:hover{background:rgba(246,196,83,.16);}",
    "#" + ROOT_ID + " .ny-toggle{position:absolute;right:max(14px,env(safe-area-inset-right));bottom:calc(max(14px,env(safe-area-inset-bottom)) + 8px);pointer-events:auto;display:inline-flex;align-items:center;gap:6px;min-height:40px;padding:8px 14px;border-radius:999px;font-size:14px;font-weight:600;color:#fff4dc;background:rgba(140,15,36,.92);border:1.5px solid #f6c453;box-shadow:0 6px 18px rgba(0,0,0,.35);}",
    "#" + ROOT_ID + " .ny-toggle:hover{background:rgba(179,18,42,.96);}",
    "#" + ROOT_ID + " .ny-toggle[hidden]{display:none;}",
    "#" + ROOT_ID + " .ny-live{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;}",
    "@keyframes ny-swing{0%,100%{transform:rotate(-4deg);}50%{transform:rotate(4deg);}}",
    "@keyframes ny-pop{from{opacity:0;transform:scale(.8) translateY(16px);}to{opacity:1;transform:none;}}",
    "@media (max-width:480px){#" + ROOT_ID + " .ny-lantern{width:44px;}#" + ROOT_ID + " .ny-card{padding:28px 18px 20px;}}",
    "@media (prefers-reduced-motion:reduce){#" + ROOT_ID + " .ny-lantern,#" + ROOT_ID + " .ny-card{animation:none;}}"
  ].join("\n");

  function lanternSvg(char) {
    return (
      '<svg viewBox="0 0 64 120" aria-hidden="true" focusable="false">' +
      '<line x1="32" y1="0" x2="32" y2="16" stroke="#f6c453" stroke-width="2"/>' +
      '<rect x="22" y="15" width="20" height="6" rx="2" fill="#f6c453"/>' +
      '<ellipse cx="32" cy="52" rx="27" ry="30" fill="#d81e2c"/>' +
      '<ellipse cx="32" cy="52" rx="17" ry="30" fill="none" stroke="#f6c453" stroke-width="1.4" opacity=".8"/>' +
      '<ellipse cx="32" cy="52" rx="7" ry="30" fill="none" stroke="#f6c453" stroke-width="1.2" opacity=".6"/>' +
      '<rect x="22" y="81" width="20" height="6" rx="2" fill="#f6c453"/>' +
      '<line x1="32" y1="87" x2="32" y2="104" stroke="#f6c453" stroke-width="2"/>' +
      '<circle cx="32" cy="106" r="3" fill="#f6c453"/>' +
      '<text x="32" y="60" text-anchor="middle" font-size="22" font-weight="700" fill="#ffe08a">' + char + "</text>" +
      "</svg>"
    );
  }

  function announce(text) {
    if (liveRegion) liveRegion.textContent = text;
  }

  function buildDom() {
    if (root) return;
    var style = document.createElement("style");
    style.setAttribute("data-newyear-effect", "1");
    style.textContent = CSS;
    document.head.appendChild(style);

    root = document.createElement("div");
    root.id = ROOT_ID;
    root.setAttribute("data-newyear-effect", "2027");

    canvas = document.createElement("canvas");
    canvas.className = "ny-canvas";
    canvas.setAttribute("aria-hidden", "true");
    root.appendChild(canvas);

    var left = document.createElement("div");
    left.className = "ny-lantern ny-lantern-left";
    left.setAttribute("aria-hidden", "true");
    left.innerHTML = lanternSvg("元");
    root.appendChild(left);

    var right = document.createElement("div");
    right.className = "ny-lantern ny-lantern-right";
    right.setAttribute("aria-hidden", "true");
    right.innerHTML = lanternSvg("旦");
    root.appendChild(right);

    greeting = document.createElement("div");
    greeting.className = "ny-greeting";
    greeting.setAttribute("role", "dialog");
    greeting.setAttribute("aria-modal", "false");
    greeting.setAttribute("aria-labelledby", "nyTitle");
    greeting.innerHTML =
      '<div class="ny-card">' +
      '<p class="ny-kicker">新年快乐 · HAPPY NEW YEAR</p>' +
      '<h2 class="ny-title" id="nyTitle">元旦快乐</h2>' +
      '<p class="ny-year">2027</p>' +
      '<p class="ny-sub">愿新的一年里，每一道题都记得牢、每一场考试都稳稳发挥。<br/>生化与分子生物学题库祝你元旦快乐！</p>' +
      '<div class="ny-actions">' +
      '<button type="button" class="ny-btn ny-btn-primary" data-ny-start>开始答题</button>' +
      '<button type="button" class="ny-btn ny-btn-ghost" data-ny-close>关闭特效</button>' +
      "</div></div>";
    root.appendChild(greeting);

    toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "ny-toggle";
    toggleBtn.setAttribute("data-ny-toggle", "1");
    root.appendChild(toggleBtn);

    liveRegion = document.createElement("div");
    liveRegion.className = "ny-live";
    liveRegion.setAttribute("aria-live", "polite");
    root.appendChild(liveRegion);

    greeting.querySelector("[data-ny-start]").addEventListener("click", function () {
      dismissGreeting();
    });
    greeting.querySelector("[data-ny-close]").addEventListener("click", function () {
      setEnabled(false, true);
    });
    greeting.addEventListener("click", function (e) {
      if (e.target === greeting) dismissGreeting();
    });
    toggleBtn.addEventListener("click", function () {
      setEnabled(!enabled, true);
    });

    document.body.appendChild(root);
    resize();
  }

  function syncUi() {
    if (!root) return;
    var lanterns = root.querySelectorAll(".ny-lantern");
    for (var i = 0; i < lanterns.length; i += 1) {
      lanterns[i].style.display = enabled && greetingOpen ? "" : "none";
    }
    canvas.style.display = enabled && !reducedMotion ? "" : "none";
    if (enabled && greetingOpen) {
      greeting.hidden = false;
    } else {
      greeting.hidden = true;
    }
    if (enabled && greetingOpen) {
      toggleBtn.hidden = true;
    } else {
      toggleBtn.hidden = false;
    }
    toggleBtn.textContent = enabled ? "🎆 关闭特效" : "🎆 开启元旦特效";
    toggleBtn.setAttribute("aria-pressed", enabled ? "true" : "false");
    toggleBtn.title = enabled ? "关闭元旦特效" : "开启元旦特效";
  }

  function dismissGreeting() {
    if (!enabled || !greetingOpen) return;
    greetingOpen = false;
    syncUi();
    announce("已收起元旦贺卡，烟花特效继续播放，可随时点击右下角关闭特效");
    try {
      toggleBtn.focus({ preventScroll: true });
    } catch (e) {}
  }

  function setEnabled(next, persist) {
    enabled = !!next;
    if (persist) writePref(enabled ? "on" : "off");
    if (enabled) {
      greetingOpen = true;
      startAnimation();
      announce("已开启元旦特效");
    } else {
      stopAnimation();
      announce("已关闭元旦特效");
    }
    syncUi();
  }

  function resize() {
    if (!canvas) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    seedSnow();
  }

  function seedSnow() {
    var count = Math.round(Math.min(70, Math.max(24, width / 18)));
    snow = [];
    for (var i = 0; i < count; i += 1) {
      snow.push({
        x: Math.random() * width,
        y: Math.random() * height,
        r: 1 + Math.random() * 2.2,
        vy: 0.3 + Math.random() * 0.8,
        drift: Math.random() * Math.PI * 2,
        alpha: 0.35 + Math.random() * 0.5
      });
    }
  }

  function launchRocket() {
    rockets.push({
      x: width * (0.12 + Math.random() * 0.76),
      y: height,
      tx: width * (0.12 + Math.random() * 0.76),
      ty: height * (0.1 + Math.random() * 0.38),
      vy: -(7 + Math.random() * 3) * Math.max(0.7, height / 900),
      color: COLORS[Math.floor(Math.random() * COLORS.length)]
    });
  }

  function explode(x, y, color) {
    var n = 46 + Math.floor(Math.random() * 30);
    var ring = Math.random() < 0.35;
    for (var i = 0; i < n; i += 1) {
      var angle = (Math.PI * 2 * i) / n + Math.random() * 0.1;
      var speed = ring ? 3.2 + Math.random() * 0.4 : 1 + Math.random() * 3.6;
      sparks.push({
        x: x,
        y: y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 1,
        decay: 0.008 + Math.random() * 0.012,
        color: Math.random() < 0.25 ? "#fff4cc" : color,
        size: 1.4 + Math.random() * 1.6
      });
    }
  }

  function frame(now) {
    rafId = 0;
    if (!enabled || reducedMotion || !ctx || document.hidden) return;
    ctx.clearRect(0, 0, width, height);

    // 金色光点缓缓飘落
    for (var s = 0; s < snow.length; s += 1) {
      var f = snow[s];
      f.y += f.vy;
      f.drift += 0.01;
      f.x += Math.sin(f.drift) * 0.4;
      if (f.y > height + 4) {
        f.y = -4;
        f.x = Math.random() * width;
      }
      ctx.globalAlpha = f.alpha;
      ctx.fillStyle = "#ffd98a";
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }

    var interval = greetingOpen ? 650 : 1800;
    if (now - lastLaunch > interval) {
      lastLaunch = now;
      launchRocket();
      if (greetingOpen && Math.random() < 0.5) launchRocket();
    }

    for (var r = rockets.length - 1; r >= 0; r -= 1) {
      var rk = rockets[r];
      rk.y += rk.vy;
      rk.x += (rk.tx - rk.x) * 0.02;
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = rk.color;
      ctx.beginPath();
      ctx.arc(rk.x, rk.y, 2.2, 0, Math.PI * 2);
      ctx.fill();
      if (rk.y <= rk.ty || rk.vy >= 0) {
        explode(rk.x, rk.y, rk.color);
        rockets.splice(r, 1);
      }
    }

    // 贺卡收起后，烟花变淡，避免干扰阅读
    var dim = greetingOpen ? 1 : 0.55;
    for (var p = sparks.length - 1; p >= 0; p -= 1) {
      var sp = sparks[p];
      sp.vx *= 0.985;
      sp.vy = sp.vy * 0.985 + 0.035;
      sp.x += sp.vx;
      sp.y += sp.vy;
      sp.life -= sp.decay;
      if (sp.life <= 0) {
        sparks.splice(p, 1);
        continue;
      }
      ctx.globalAlpha = Math.max(0, sp.life) * dim;
      ctx.fillStyle = sp.color;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, sp.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    rafId = window.requestAnimationFrame(frame);
  }

  function startAnimation() {
    if (reducedMotion || !enabled || rafId || !canvas) return;
    ctx = canvas.getContext && canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    rafId = window.requestAnimationFrame(frame);
  }

  function stopAnimation() {
    if (rafId) window.cancelAnimationFrame(rafId);
    rafId = 0;
    rockets = [];
    sparks = [];
    if (ctx) ctx.clearRect(0, 0, width, height);
  }

  function onKeydown(e) {
    if (e.key === "Escape" && enabled && greetingOpen) {
      dismissGreeting();
    }
  }

  function init() {
    buildDom();
    syncUi();
    if (enabled) startAnimation();
    window.addEventListener("resize", resize);
    document.addEventListener("keydown", onKeydown);
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) {
        if (rafId) window.cancelAnimationFrame(rafId);
        rafId = 0;
      } else {
        startAnimation();
      }
    });
    window.addEventListener("storage", function (e) {
      if (e.key !== STORAGE_KEY) return;
      var next = e.newValue !== "off";
      if (next !== enabled) setEnabled(next, false);
    });
  }

  window.__biochemNewYear2027 = {
    STORAGE_KEY: STORAGE_KEY,
    isEnabled: function () { return enabled; },
    setEnabled: function (v) { setEnabled(v, true); }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
