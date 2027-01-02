/* 元旦 2027 全屏特效（首页与各科目刷题页）
 * - 自包含：无依赖，样式由脚本注入（CSP 允许 'unsafe-inline' 样式，不允许内联脚本）。
 * - 画面：多层烟花（上升拖尾、球形 / 环形 / 柳树 / 双色爆裂、闪烁余烬）、闪烁星光、
 *   飘落的金色纸屑与花瓣、一串会摇摆的灯笼、边缘呼吸光晕，以及贺卡上的“距离 2027 元旦”倒计时。
 * - 配乐：自动循环播放 assets/newyear-2027-bgm.mp3（《好运来》）。
 *   进入页面时会尝试自动播放；若浏览器拦截有声自动播放，则在首次交互时自动开始，
 *   并显示底部提示条与“播放配乐 / 关闭配乐”按钮；关闭特效时配乐一并停止。
 * - 贺卡上的半透明幕布会拦截点击；点击“开始答题”、幕布或按 Esc 后收起贺卡，
 *   特效继续以更淡、不拦截点击的方式播放，答题不受影响。
 * - “关闭特效”会关闭全部特效并写入 localStorage；之后只保留“开启元旦特效”按钮。
 * - 右下角特效控制条支持鼠标 / 触摸自由拖动，位置写入 localStorage，避免遮挡“下一题”等按钮；
 *   拖动与点击分别判定，短按仍能正常开关特效。
 * - 尊重 prefers-reduced-motion：不播放动画，只显示静态贺卡。
 * - 与圣诞特效一致：元旦后自动下线（HOLIDAY_SUNSET_ISO），到期不注入 DOM / 贺卡 / 悬浮按钮 / 配乐，
 *   并停止正在运行的动画与音频；保留全部代码与资源，修改下线时间即可恢复。
 */
(function () {
  "use strict";

  if (window.__biochemNewYear2027) return;

  var STORAGE_KEY = "biochem_newyear_effect_2027_v1";
  var MUSIC_KEY = "biochem_newyear_music_2027_v1";
  var POS_KEY = "biochem_newyear_pos_2027_v1";
  var GREETING_SESSION_KEY = "biochem_newyear_greeting_seen_2027";
  var HOLIDAY_SUNSET_ISO = "2027-01-02T00:00:00+08:00";
  var HOLIDAY_SUNSET_MS = Date.parse(HOLIDAY_SUNSET_ISO);
  var ROOT_ID = "newYearEffectRoot";
  var COLORS = ["#ffd166", "#ff6b6b", "#f94144", "#ffe8a3", "#ff9f1c", "#ffffff", "#f72585", "#4cc9f0", "#b5f26b", "#c77dff"];
  var CONFETTI_COLORS = ["#ffd166", "#f6c453", "#fff1b8", "#ffb703", "#f94144", "#ff8fab"];
  var PETAL_COLORS = ["#ff8fab", "#ffb3c6", "#ff5d8f", "#ffd6e0", "#fb6f92"];

  function isHolidayExpired() {
    return Date.now() >= HOLIDAY_SUNSET_MS;
  }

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

  function readControlsPos() {
    try {
      var raw = window.localStorage.getItem(POS_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (parsed && Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
        return { x: parsed.x, y: parsed.y };
      }
    } catch (e) {}
    return null;
  }

  function writeControlsPos(x, y) {
    try {
      window.localStorage.setItem(POS_KEY, JSON.stringify({ x: Math.round(x), y: Math.round(y) }));
    } catch (e) {}
  }

  var reducedMotion = false;
  try {
    reducedMotion = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  } catch (e) {}

  var enabled = !isHolidayExpired() && readPref() !== "off";
  // 配乐开关单独记忆：用户关掉配乐后，下次进入不再自动播放。
  var musicWanted = (function () {
    try {
      return window.localStorage.getItem(MUSIC_KEY) !== "off";
    } catch (e) {
      return true;
    }
  })();
  var soundHint = null;
  var hintDismissed = false;
  var gestureArmed = false;
  function greetingSeenThisSession() {
    try {
      return window.sessionStorage.getItem(GREETING_SESSION_KEY) === "1";
    } catch (e) {
      return false;
    }
  }

  function markGreetingSeenThisSession() {
    try {
      window.sessionStorage.setItem(GREETING_SESSION_KEY, "1");
    } catch (e) {}
  }

  var greetingOpen = !greetingSeenThisSession();
  var root = null;
  var canvas = null;
  var ctx = null;
  var greeting = null;
  var controls = null;
  var toggleBtn = null;
  var musicBtn = null;
  var liveRegion = null;
  var rafId = 0;
  var rockets = [];
  var sparks = [];
  var glitter = [];
  var confetti = [];
  var petals = [];
  var twinkles = [];
  var flashes = [];
  var lastLaunch = 0;
  var lastFinale = 0;
  var width = 0;
  var height = 0;
  var dpr = 1;
  var isSmall = false;

  var CSS = [
    "#" + ROOT_ID + "{position:fixed;inset:0;z-index:9000;pointer-events:none;font-family:inherit;overflow:hidden;}",
    "#" + ROOT_ID + " .ny-canvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;}",
    "#" + ROOT_ID + " .ny-glow{position:absolute;inset:0;pointer-events:none;background:radial-gradient(ellipse at 50% 110%,rgba(255,120,40,.28),transparent 55%),radial-gradient(ellipse at 0% 0%,rgba(255,60,60,.22),transparent 40%),radial-gradient(ellipse at 100% 0%,rgba(255,60,60,.22),transparent 40%);animation:ny-breathe 3.6s ease-in-out infinite;}",
    "#" + ROOT_ID + ".ny-ambient .ny-glow{opacity:.45;}",
    "#" + ROOT_ID + " .ny-lanterns{position:absolute;inset:0;pointer-events:none;transition:opacity .4s ease;}",
    "#" + ROOT_ID + ".ny-ambient .ny-lanterns{opacity:.7;}",
    "#" + ROOT_ID + " .ny-lantern{position:absolute;top:-4px;width:58px;pointer-events:none;transform-origin:50% 0;animation:ny-swing 3.8s ease-in-out infinite;filter:drop-shadow(0 6px 18px rgba(255,90,40,.75));}",
    "#" + ROOT_ID + " .ny-lantern svg{display:block;width:100%;height:auto;}",
    "#" + ROOT_ID + " .ny-lantern .ny-body{transform-origin:32px 52px;animation:ny-lantern-glow 2.4s ease-in-out infinite;}",
    "#" + ROOT_ID + " .ny-greeting{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:16px;pointer-events:auto;background:radial-gradient(ellipse at center,rgba(20,8,30,.38),rgba(5,8,22,.62));transition:opacity .35s ease;}",
    "#" + ROOT_ID + " .ny-greeting[hidden]{display:none;}",
    "#" + ROOT_ID + " .ny-card{position:relative;width:min(460px,92vw);padding:30px 26px 24px;border-radius:22px;text-align:center;color:#fff7e6;background:linear-gradient(160deg,#b3122a 0%,#8c0f24 55%,#5e0a1a 100%);border:2px solid #f6c453;box-shadow:0 24px 60px rgba(0,0,0,.5),inset 0 0 0 6px rgba(246,196,83,.18),0 0 60px rgba(255,170,60,.35);animation:ny-pop .55s cubic-bezier(.2,.9,.3,1.2) both;overflow:hidden;}",
    "#" + ROOT_ID + " .ny-card::before{content:'';position:absolute;top:-60%;left:-80%;width:60%;height:220%;background:linear-gradient(100deg,transparent,rgba(255,240,190,.28),transparent);transform:rotate(12deg);animation:ny-shine 3.8s ease-in-out infinite;pointer-events:none;}",
    "#" + ROOT_ID + " .ny-kicker{margin:0 0 6px;font-size:15px;letter-spacing:.35em;color:#ffd98a;}",
    "#" + ROOT_ID + " .ny-title{margin:0;font-size:clamp(40px,9vw,64px);line-height:1.15;font-weight:800;letter-spacing:.12em;color:#ffe08a;text-shadow:0 3px 0 #7a0b1c,0 0 22px rgba(255,200,90,.55);animation:ny-title-glow 2.2s ease-in-out infinite;}",
    "#" + ROOT_ID + " .ny-year{margin:6px 0 0;font-size:clamp(34px,8vw,56px);font-weight:800;letter-spacing:.2em;color:#fff;text-shadow:0 0 18px rgba(255,214,102,.7);}",
    "#" + ROOT_ID + " .ny-countdown{display:inline-block;margin:12px 0 0;padding:5px 14px;border-radius:999px;font-size:14px;font-weight:600;color:#6b0a1a;background:linear-gradient(90deg,#ffe08a,#f6c453);box-shadow:0 0 16px rgba(255,214,102,.45);}",
    "#" + ROOT_ID + " .ny-countdown:empty{display:none;}",
    "#" + ROOT_ID + " .ny-sub{margin:12px 0 18px;font-size:15px;line-height:1.7;color:#ffe9c7;}",
    "#" + ROOT_ID + " .ny-actions{display:flex;gap:12px;justify-content:center;flex-wrap:wrap;}",
    "#" + ROOT_ID + " button{font:inherit;cursor:pointer;}",
    "#" + ROOT_ID + " .ny-btn{min-height:44px;padding:10px 20px;border-radius:999px;font-size:16px;font-weight:600;border:2px solid #f6c453;transition:transform .15s ease,background .15s ease;}",
    "#" + ROOT_ID + " .ny-btn:hover{transform:translateY(-1px);}",
    "#" + ROOT_ID + " .ny-btn:focus-visible,#" + ROOT_ID + " .ny-toggle:focus-visible,#" + ROOT_ID + " .ny-music:focus-visible{outline:3px solid #fff;outline-offset:3px;}",
    "#" + ROOT_ID + " .ny-btn-primary{background:#f6c453;color:#6b0a1a;}",
    "#" + ROOT_ID + " .ny-btn-primary:hover{background:#ffd978;}",
    "#" + ROOT_ID + " .ny-btn-ghost{background:transparent;color:#ffe9c7;}",
    "#" + ROOT_ID + " .ny-btn-ghost:hover{background:rgba(246,196,83,.16);}",
    "#" + ROOT_ID + " .ny-music-note{position:relative;margin:14px 0 0;font-size:12.5px;line-height:1.6;color:#ffd9a8;opacity:.9;}",
    "#" + ROOT_ID + " .ny-controls{position:absolute;left:0;top:0;width:max-content;max-width:calc(100vw - 16px);display:flex;flex-direction:column;align-items:flex-end;gap:8px;pointer-events:auto;touch-action:none;cursor:grab;user-select:none;-webkit-user-select:none;}",
    "#" + ROOT_ID + " .ny-controls.dragging{cursor:grabbing;}",
    "#" + ROOT_ID + " .ny-toggle,#" + ROOT_ID + " .ny-music{pointer-events:auto;cursor:grab;display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;padding:0;border-radius:999px;font-size:14px;font-weight:600;color:#fff4dc;background:rgba(140,15,36,.92);border:1.5px solid #f6c453;box-shadow:0 6px 18px rgba(0,0,0,.35);}",
    "#" + ROOT_ID + " .ny-controls.dragging .ny-toggle,#" + ROOT_ID + " .ny-controls.dragging .ny-music{cursor:grabbing;}",
    "#" + ROOT_ID + " .ny-toggle:hover,#" + ROOT_ID + " .ny-music:hover{background:rgba(179,18,42,.96);}",
    "#" + ROOT_ID + " .ny-music[aria-pressed='true']{background:rgba(179,18,42,.96);box-shadow:0 0 0 3px rgba(246,196,83,.35),0 6px 18px rgba(0,0,0,.35);}",
    "#" + ROOT_ID + " .ny-toggle[hidden],#" + ROOT_ID + " .ny-music[hidden]{display:none;}",
    "#" + ROOT_ID + " .ny-sound-hint{position:absolute;left:50%;bottom:calc(max(16px,env(safe-area-inset-bottom)) + 10px);transform:translateX(-50%);pointer-events:auto;display:flex;align-items:center;gap:10px;max-width:min(560px,calc(100vw - 24px));padding:10px 12px 10px 16px;border-radius:16px;font-size:14px;line-height:1.5;color:#fff4dc;background:rgba(120,12,30,.95);border:1.5px solid #f6c453;box-shadow:0 10px 28px rgba(0,0,0,.4);animation:ny-hint-in .35s ease both;}",
    "#" + ROOT_ID + " .ny-sound-hint[hidden]{display:none;}",
    "#" + ROOT_ID + " .ny-sound-hint button{flex:none;min-height:36px;padding:6px 12px;border-radius:999px;font-size:13px;font-weight:700;border:1.5px solid #f6c453;}",
    "#" + ROOT_ID + " .ny-hint-play{background:#f6c453;color:#6b0a1a;}",
    "#" + ROOT_ID + " .ny-hint-x{background:transparent;color:#ffe9c7;}",
    "#" + ROOT_ID + " .ny-sound-hint button:focus-visible{outline:3px solid #fff;outline-offset:2px;}",
    "@keyframes ny-hint-in{from{opacity:0;transform:translate(-50%,10px);}to{opacity:1;transform:translate(-50%,0);}}",
    "#" + ROOT_ID + " .ny-sound-hint [data-ny-hint-text]{flex:1 1 auto;min-width:0;}",
    "@media (max-width:640px){#" + ROOT_ID + " .ny-sound-hint{left:12px;right:12px;transform:none;max-width:none;flex-wrap:wrap;font-size:13px;bottom:calc(max(12px,env(safe-area-inset-bottom)) + 6px);animation:none;}#" + ROOT_ID + " .ny-sound-hint [data-ny-hint-text]{flex:1 1 100%;}}",
    "@media (prefers-reduced-motion:reduce){#" + ROOT_ID + " .ny-sound-hint{animation:none;}}",
    "#" + ROOT_ID + " .ny-live{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;}",
    "@keyframes ny-swing{0%,100%{transform:rotate(-9deg);}50%{transform:rotate(9deg);}}",
    "@keyframes ny-lantern-glow{0%,100%{opacity:.88;}50%{opacity:1;}}",
    "@keyframes ny-breathe{0%,100%{opacity:.55;}50%{opacity:1;}}",
    "@keyframes ny-shine{0%{left:-80%;}55%,100%{left:130%;}}",
    "@keyframes ny-title-glow{0%,100%{text-shadow:0 3px 0 #7a0b1c,0 0 16px rgba(255,200,90,.45);}50%{text-shadow:0 3px 0 #7a0b1c,0 0 34px rgba(255,220,120,.95);}}",
    "@keyframes ny-pop{from{opacity:0;transform:scale(.8) translateY(16px);}to{opacity:1;transform:none;}}",
    "@media (max-width:480px){#" + ROOT_ID + " .ny-lantern{width:46px;}#" + ROOT_ID + " .ny-card{padding:24px 16px 18px;}#" + ROOT_ID + " .ny-toggle,#" + ROOT_ID + " .ny-music{font-size:16px;}}",
    "@media (prefers-reduced-motion:reduce){#" + ROOT_ID + " .ny-lantern,#" + ROOT_ID + " .ny-lantern .ny-body,#" + ROOT_ID + " .ny-glow,#" + ROOT_ID + " .ny-card,#" + ROOT_ID + " .ny-card::before,#" + ROOT_ID + " .ny-title{animation:none;}#" + ROOT_ID + " .ny-card::before{display:none;}}"
  ].join("\n");

  function lanternSvg(char) {
    return (
      '<svg viewBox="0 0 64 128" aria-hidden="true" focusable="false">' +
      '<line x1="32" y1="0" x2="32" y2="18" stroke="#f6c453" stroke-width="2"/>' +
      '<g class="ny-body">' +
      '<rect x="22" y="17" width="20" height="6" rx="2" fill="#f6c453"/>' +
      '<ellipse cx="32" cy="54" rx="27" ry="30" fill="#d81e2c"/>' +
      '<ellipse cx="32" cy="54" rx="17" ry="30" fill="none" stroke="#f6c453" stroke-width="1.4" opacity=".8"/>' +
      '<ellipse cx="32" cy="54" rx="7" ry="30" fill="none" stroke="#f6c453" stroke-width="1.2" opacity=".6"/>' +
      '<rect x="22" y="83" width="20" height="6" rx="2" fill="#f6c453"/>' +
      '<line x1="32" y1="89" x2="32" y2="106" stroke="#f6c453" stroke-width="2"/>' +
      '<path d="M27 106h10l-2 16h-6z" fill="#e0a526"/>' +
      '<text x="32" y="62" text-anchor="middle" font-size="22" font-weight="700" fill="#ffe08a">' + char + "</text>" +
      "</g></svg>"
    );
  }

  function announce(text) {
    if (liveRegion) liveRegion.textContent = text;
  }

  // ---------- 倒计时（按北京时间） ----------
  function countdownText() {
    var target = Date.UTC(2026, 11, 31, 16, 0, 0); // 2027-01-01 00:00 UTC+8
    var now = Date.now();
    var day = 86400000;
    if (now >= target + day) return "";
    if (now >= target) return "🎊 2027 元旦快乐！";
    var days = Math.ceil((target - now) / day);
    if (days <= 1) return "⏳ 今天就是 2027 元旦前夜，一起倒数吧！";
    return "⏳ 距离 2027 元旦还有 " + days + " 天";
  }

  var AUDIO_REL_PATH = "assets/newyear-2027-bgm.mp3";
  var AUDIO_VOLUME = 0.75;
  var SCRIPT_SRC = (function () {
    if (document.currentScript && document.currentScript.src) {
      return document.currentScript.src;
    }
    if (typeof document.querySelectorAll === "function") {
      var scripts = document.querySelectorAll('script[src*="newyear-effect.js"]');
      if (scripts && scripts.length > 0) {
        var last = scripts[scripts.length - 1];
        return last.src || (last.getAttribute && last.getAttribute("src")) || "";
      }
    }
    return "";
  })();

  function resolveAssetUrl(relPath) {
    if (SCRIPT_SRC) {
      try {
        if (typeof URL === "function") return new URL(relPath, SCRIPT_SRC).href;
      } catch (e) {}
      return SCRIPT_SRC.replace(/[^/]*$/, "") + relPath;
    }
    return relPath;
  }

  var AUDIO_URL = resolveAssetUrl(AUDIO_REL_PATH);

  // ---------- 元旦配乐（HTML5 Audio 循环播放） ----------
  var music = {
    audio: null,
    playing: false,
    pausedByHidden: false,
    playAttemptId: 0
  };

  function ensureAudio() {
    if (music.audio) return true;
    if (typeof Audio !== "function") return false;
    var a;
    try {
      a = new Audio();
    } catch (e) {
      return false;
    }
    a.src = AUDIO_URL;
    a.loop = true;
    a.preload = "auto";
    a.volume = AUDIO_VOLUME;
    if (a.setAttribute) {
      a.setAttribute("playsinline", "");
      a.setAttribute("webkit-playsinline", "");
    }
    if (a.addEventListener) {
      a.addEventListener("playing", function () {
        music.playing = true;
        hideSoundHint();
        syncUi();
      });
      a.addEventListener("pause", function () {
        if (!music.pausedByHidden) music.playing = false;
        syncUi();
      });
      a.addEventListener("error", function () {
        music.playing = false;
        syncUi();
        announce("配乐文件加载失败");
      });
    }
    music.audio = a;
    return true;
  }

  function writeMusicPref(on) {
    musicWanted = !!on;
    try {
      window.localStorage.setItem(MUSIC_KEY, on ? "on" : "off");
    } catch (e) {}
  }

  function isAudible() {
    return !!(music.audio && !music.audio.paused && !music.audio.ended);
  }

  function showSoundHint(kind) {
    if (!soundHint || hintDismissed || !enabled) return;
    var text = soundHint.querySelector("[data-ny-hint-text]");
    var play = soundHint.querySelector("[data-ny-hint-play]");
    if (kind === "off") {
      text.textContent = "配乐已关闭";
      play.textContent = "♪ 播放";
    } else {
      text.textContent = "自动播放受限";
      play.textContent = "♪ 播放";
    }
    soundHint.hidden = false;
  }

  function hideSoundHint() {
    if (soundHint) soundHint.hidden = true;
  }

  // 自动播放被拦截时，等用户第一次点击或按键（浏览器视为允许播放的操作）再开始。
  function armGestureStart() {
    if (gestureArmed) return;
    gestureArmed = true;
    var handler = function (e) {
      if (!gestureArmed) return;
      if (e && e.target && e.target.closest && e.target.closest("[data-ny-music],[data-ny-music-card],[data-ny-close],[data-ny-toggle],[data-ny-hint-x]")) return;
      gestureArmed = false;
      document.removeEventListener("pointerdown", handler, true);
      document.removeEventListener("keydown", handler, true);
      if (enabled && musicWanted && !isAudible()) startMusic(false);
    };
    document.addEventListener("pointerdown", handler, true);
    document.addEventListener("keydown", handler, true);
  }

  function tryAutoplayMusic() {
    if (!enabled) return;
    if (!musicWanted) {
      showSoundHint("off");
      syncUi();
      return;
    }
    startMusic(false);
    window.setTimeout(function () {
      if (!enabled || !musicWanted) return;
      if (isAudible()) {
        hideSoundHint();
      } else {
        showSoundHint("blocked");
        armGestureStart();
      }
      syncUi();
    }, 700);
  }

  function startMusic(byUser) {
    if (!enabled) return;
    if (byUser) writeMusicPref(true);
    if (!ensureAudio()) {
      announce("当前浏览器不支持配乐播放");
      return;
    }
    var a = music.audio;
    music.pausedByHidden = false;
    if (!a.paused && !a.ended) {
      music.playing = true;
      if (byUser) hideSoundHint();
      syncUi();
      return;
    }
    var attemptId = ++music.playAttemptId;
    var p;
    try {
      p = a.play();
    } catch (e) {
      p = null;
    }
    if (p && typeof p.then === "function") {
      p.then(function () {
        if (attemptId !== music.playAttemptId) return;
        if (!enabled || !musicWanted) {
          stopMusic(true);
          return;
        }
        music.playing = true;
        hideSoundHint();
        syncUi();
        announce("元旦配乐开始播放");
      }, function () {
        if (attemptId !== music.playAttemptId) return;
        music.playing = false;
        if (enabled && musicWanted) {
          showSoundHint("blocked");
          armGestureStart();
        }
        syncUi();
      });
    } else {
      music.playing = !a.paused;
      if (byUser && music.playing) hideSoundHint();
      syncUi();
    }
  }

  function stopMusic(silent, byUser) {
    music.playAttemptId += 1;
    music.pausedByHidden = false;
    if (byUser) writeMusicPref(false);
    var a = music.audio;
    var wasPlaying = music.playing || !!(a && !a.paused);
    music.playing = false;
    if (a && a.pause) {
      try {
        a.pause();
      } catch (e) {}
    }
    syncUi();
    if (!silent && wasPlaying) announce("配乐已暂停");
  }

  // ---------- DOM ----------
  function buildLanterns() {
    var wrap = document.createElement("div");
    wrap.className = "ny-lanterns";
    wrap.setAttribute("aria-hidden", "true");
    // [side, offset, scale, char, duration, delay]
    var spec = isSmall
      ? [["left", "2%", 1, "元", 3.4, 0], ["right", "2%", 1, "旦", 3.9, -1.6]]
      : [["left", "2.5%", 1.25, "元", 3.6, 0], ["left", "10%", 0.85, "快", 4.4, -1.2],
         ["right", "2.5%", 1.25, "旦", 3.8, -1.8], ["right", "10%", 0.85, "乐", 4.2, -0.6]];
    for (var i = 0; i < spec.length; i += 1) {
      var sp = spec[i];
      var l = document.createElement("div");
      l.className = "ny-lantern";
      l.style[sp[0]] = sp[1];
      l.style.width = Math.round((isSmall ? 46 : 58) * sp[2]) + "px";
      l.style.animationDuration = sp[4] + "s";
      l.style.animationDelay = sp[5] + "s";
      l.innerHTML = lanternSvg(sp[3]);
      wrap.appendChild(l);
    }
    return wrap;
  }

  function buildDom() {
    if (root) return;
    isSmall = window.innerWidth <= 480;
    var style = document.createElement("style");
    style.setAttribute("data-newyear-effect", "1");
    style.textContent = CSS;
    document.head.appendChild(style);

    root = document.createElement("div");
    root.id = ROOT_ID;
    root.setAttribute("data-newyear-effect", "2027");

    var glow = document.createElement("div");
    glow.className = "ny-glow";
    glow.setAttribute("aria-hidden", "true");
    root.appendChild(glow);

    canvas = document.createElement("canvas");
    canvas.className = "ny-canvas";
    canvas.setAttribute("aria-hidden", "true");
    root.appendChild(canvas);

    root.appendChild(buildLanterns());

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
      '<p class="ny-countdown" data-ny-countdown></p>' +
      '<p class="ny-sub">愿新的一年里，每一道题都记得牢、每一场考试都稳稳发挥。<br/>生化与分子生物学题库祝你元旦快乐！</p>' +
      '<div class="ny-actions">' +
      '<button type="button" class="ny-btn ny-btn-primary" data-ny-start>开始答题</button>' +
      '<button type="button" class="ny-btn ny-btn-ghost" data-ny-music-card>♪ 播放</button>' +
      '<button type="button" class="ny-btn ny-btn-ghost" data-ny-close>关闭特效</button>' +
      "</div>" +
      "</div>";
    root.appendChild(greeting);
    greeting.querySelector("[data-ny-countdown]").textContent = countdownText();

    controls = document.createElement("div");
    controls.className = "ny-controls";
    controls.setAttribute("role", "group");
    controls.setAttribute("aria-label", "元旦特效控制，可拖动调整位置");

    musicBtn = document.createElement("button");
    musicBtn.type = "button";
    musicBtn.className = "ny-music";
    musicBtn.setAttribute("data-ny-music", "1");
    controls.appendChild(musicBtn);

    toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "ny-toggle";
    toggleBtn.setAttribute("data-ny-toggle", "1");
    controls.appendChild(toggleBtn);
    root.appendChild(controls);
    setupControlsDrag();

    soundHint = document.createElement("div");
    soundHint.className = "ny-sound-hint";
    soundHint.setAttribute("data-ny-sound-hint", "1");
    soundHint.setAttribute("role", "status");
    soundHint.hidden = true;
    soundHint.innerHTML =
      '<span data-ny-hint-text></span>' +
      '<button type="button" class="ny-hint-play" data-ny-hint-play>♪ 播放</button>' +
      '<button type="button" class="ny-hint-x" data-ny-hint-x aria-label="关闭提示">✕</button>';
    root.appendChild(soundHint);
    soundHint.querySelector("[data-ny-hint-play]").addEventListener("click", function () {
      hintDismissed = false;
      startMusic(true);
      window.setTimeout(function () {
        if (isAudible()) hideSoundHint();
        syncUi();
      }, 300);
    });
    soundHint.querySelector("[data-ny-hint-x]").addEventListener("click", function () {
      hintDismissed = true;
      hideSoundHint();
    });

    liveRegion = document.createElement("div");
    liveRegion.className = "ny-live";
    liveRegion.setAttribute("aria-live", "polite");
    root.appendChild(liveRegion);

    greeting.querySelector("[data-ny-start]").addEventListener("click", function () {
      if (musicWanted && !isAudible()) startMusic(false);
      dismissGreeting();
    });
    greeting.querySelector("[data-ny-music-card]").addEventListener("click", function () {
      if (isAudible()) stopMusic(false, true);
      else startMusic(true);
      syncCardMusic();
    });
    greeting.querySelector("[data-ny-close]").addEventListener("click", function () {
      markGreetingSeenThisSession();
      setEnabled(false, true);
    });
    greeting.addEventListener("click", function (e) {
      if (e.target === greeting) dismissGreeting();
    });
    toggleBtn.addEventListener("click", function () {
      setEnabled(!enabled, true);
    });
    musicBtn.addEventListener("click", function () {
      if (isAudible()) stopMusic(false, true);
      else startMusic(true);
    });

    document.body.appendChild(root);
    resize();
    window.requestAnimationFrame(applyControlsPosition);
  }

  function measureControls() {
    // 先归零，避免已有 left 挤压 width:max-content 的测量
    controls.style.left = "0px";
    controls.style.top = "0px";
    return {
      w: controls.offsetWidth || 152,
      h: controls.offsetHeight || 42
    };
  }

  function clampControlsPos(x, y) {
    var size = measureControls();
    var pad = 8;
    var maxX = Math.max(pad, window.innerWidth - size.w - pad);
    // Keep the whole navigation row tappable, including restored drag positions.
    var footer = document.getElementById("navFooter");
    var bottom = footer && footer.offsetHeight
      ? Math.min(window.innerHeight, footer.getBoundingClientRect().top)
      : window.innerHeight;
    var maxY = Math.max(pad, bottom - size.h - pad);
    return {
      x: Math.min(maxX, Math.max(pad, x)),
      y: Math.min(maxY, Math.max(pad, y))
    };
  }

  function applyControlsPosition() {
    if (!controls || !root) return;
    var size = measureControls();
    var saved = readControlsPos();
    var pos = saved
      ? clampControlsPos(saved.x, saved.y)
      : clampControlsPos(window.innerWidth - size.w - 14, window.innerHeight - size.h - 22);
    controls.style.left = Math.round(pos.x) + "px";
    controls.style.top = Math.round(pos.y) + "px";
    controls.style.right = "auto";
    controls.style.bottom = "auto";
  }

  function setupControlsDrag() {
    if (!controls) return;
    var drag = null;
    var lastPointerDownAt = 0;

    function beginDrag(source, id, clientX, clientY, target) {
      if (drag) return false;
      if (!target || !target.closest || !target.closest("button")) return false;
      var rect = controls.getBoundingClientRect();
      drag = {
        source: source,
        id: id,
        startX: clientX,
        startY: clientY,
        originX: rect.left,
        originY: rect.top,
        moved: false,
        x: rect.left,
        y: rect.top
      };
      return true;
    }

    function moveDrag(source, id, clientX, clientY, pointerId) {
      if (!drag || drag.source !== source || id !== drag.id) return;
      var dx = clientX - drag.startX;
      var dy = clientY - drag.startY;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 6) return;
      if (!drag.moved) {
        drag.moved = true;
        controls.classList.add("dragging");
        if (source === "pointer" && pointerId !== undefined) {
          try { controls.setPointerCapture(pointerId); } catch (err) {}
        }
      }
      var pos = clampControlsPos(drag.originX + dx, drag.originY + dy);
      drag.x = pos.x;
      drag.y = pos.y;
      controls.style.left = Math.round(pos.x) + "px";
      controls.style.top = Math.round(pos.y) + "px";
    }

    function finishDrag(source, id, pointerId) {
      if (!drag || drag.source !== source || id !== drag.id) return;
      var moved = drag.moved;
      var x = drag.x;
      var y = drag.y;
      drag = null;
      if (!moved) return;
      if (source === "pointer" && pointerId !== undefined) {
        try { controls.releasePointerCapture(pointerId); } catch (err) {}
      }
      controls.classList.remove("dragging");
      writeControlsPos(x, y);
      var suppressClick = function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
      };
      controls.addEventListener("click", suppressClick, true);
      window.setTimeout(function () {
        controls.removeEventListener("click", suppressClick, true);
      }, 0);
    }

    controls.addEventListener("pointerdown", function (e) {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      lastPointerDownAt = Date.now();
      beginDrag("pointer", e.pointerId, e.clientX, e.clientY, e.target);
    });
    controls.addEventListener("pointermove", function (e) {
      moveDrag("pointer", e.pointerId, e.clientX, e.clientY, e.pointerId);
    });
    controls.addEventListener("pointerup", function (e) {
      finishDrag("pointer", e.pointerId, e.pointerId);
    });
    controls.addEventListener("pointercancel", function (e) {
      finishDrag("pointer", e.pointerId, e.pointerId);
    });

    // 兼容仅派发 mouse 事件的环境（与 pointer 事件去重）
    controls.addEventListener("mousedown", function (e) {
      if (e.button !== 0 || drag || Date.now() - lastPointerDownAt < 500) return;
      beginDrag("mouse", 0, e.clientX, e.clientY, e.target);
    });
    window.addEventListener("mousemove", function (e) {
      moveDrag("mouse", 0, e.clientX, e.clientY);
    });
    window.addEventListener("mouseup", function (e) {
      finishDrag("mouse", 0);
    });
  }

  function syncCardMusic() {
    if (!greeting) return;
    var b = greeting.querySelector("[data-ny-music-card]");
    if (b) b.textContent = isAudible() ? "⏸ 暂停" : "♪ 播放";
  }

  function syncUi() {
    if (!root) return;
    var expired = isHolidayExpired();
    var active = enabled && !expired;
    var garland = root.querySelector(".ny-lanterns");
    var glow = root.querySelector(".ny-glow");
    if (garland) garland.style.display = active ? "" : "none";
    if (glow) glow.style.display = active ? "" : "none";
    root.classList.toggle("ny-ambient", active && !greetingOpen);
    canvas.style.display = active && !reducedMotion ? "" : "none";
    greeting.hidden = !(active && greetingOpen);
    toggleBtn.hidden = expired || (active && greetingOpen);
    toggleBtn.textContent = "🎆";
    toggleBtn.setAttribute("aria-label", "元旦特效");
    toggleBtn.setAttribute("aria-pressed", active ? "true" : "false");
    toggleBtn.title = active ? "关闭元旦特效" : "开启元旦特效";

    musicBtn.hidden = !(active && !greetingOpen);
    musicBtn.textContent = isAudible() ? "🔊" : "🔇";
    musicBtn.setAttribute("aria-label", "配乐");
    musicBtn.setAttribute("aria-pressed", isAudible() ? "true" : "false");
    musicBtn.title = isAudible() ? "关闭配乐" : "播放《好运来》配乐";
    if (isAudible()) hideSoundHint();
    if (!active) hideSoundHint();
    syncCardMusic();
  }

  function dismissGreeting() {
    if (!enabled || !greetingOpen) return;
    greetingOpen = false;
    markGreetingSeenThisSession();
    syncUi();
    announce("已收起元旦贺卡，特效继续播放，可随时点击特效开关关闭特效或控制配乐，开关可拖动到任意位置");
    try {
      toggleBtn.focus({ preventScroll: true });
    } catch (e) {}
  }

  function setEnabled(next, persist) {
    if (isHolidayExpired()) {
      enabled = false;
      stopAnimation();
      stopMusic(true);
      syncUi();
      return;
    }
    enabled = !!next;
    if (persist) writePref(enabled ? "on" : "off");
    if (enabled) {
      greetingOpen = !greetingSeenThisSession();
      startAnimation();
      announce("已开启元旦特效");
      if (musicWanted) tryAutoplayMusic();
      else showSoundHint("off");
    } else {
      stopAnimation();
      stopMusic(true);
      announce("已关闭元旦特效");
    }
    syncUi();
  }

  // ---------- 粒子 ----------
  function resize() {
    if (!canvas) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    applyControlsPosition();
    seedParticles();
  }

  function seedParticles() {
    var i;
    var scale = Math.max(0.55, Math.min(1.3, width / 1200));
    glitter = [];
    var gCount = Math.round(90 * scale);
    for (i = 0; i < gCount; i += 1) {
      glitter.push({
        x: Math.random() * width,
        y: Math.random() * height,
        r: 0.8 + Math.random() * 1.8,
        vy: 0.25 + Math.random() * 0.7,
        drift: Math.random() * Math.PI * 2,
        phase: Math.random() * Math.PI * 2
      });
    }
    confetti = [];
    var cCount = Math.round(70 * scale);
    for (i = 0; i < cCount; i += 1) confetti.push(makeConfetti(true));
    petals = [];
    var pCount = Math.round(34 * scale);
    for (i = 0; i < pCount; i += 1) petals.push(makePetal(true));
    twinkles = [];
    var tCount = Math.round(60 * scale);
    for (i = 0; i < tCount; i += 1) {
      twinkles.push({
        x: Math.random() * width,
        y: Math.random() * height * 0.8,
        s: 2 + Math.random() * 4,
        phase: Math.random() * Math.PI * 2,
        speed: 0.03 + Math.random() * 0.05
      });
    }
  }

  function makeConfetti(anywhere) {
    return {
      x: Math.random() * width,
      y: anywhere ? Math.random() * height : -12 - Math.random() * 40,
      w: 5 + Math.random() * 6,
      h: 8 + Math.random() * 8,
      vy: 1.1 + Math.random() * 1.8,
      vx: -0.4 + Math.random() * 0.8,
      rot: Math.random() * Math.PI * 2,
      vr: -0.08 + Math.random() * 0.16,
      flip: Math.random() * Math.PI * 2,
      vf: 0.05 + Math.random() * 0.08,
      sway: Math.random() * Math.PI * 2,
      color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)]
    };
  }

  function makePetal(anywhere) {
    return {
      x: Math.random() * width,
      y: anywhere ? Math.random() * height : -14 - Math.random() * 40,
      r: 5 + Math.random() * 5,
      vy: 0.7 + Math.random() * 1.1,
      rot: Math.random() * Math.PI * 2,
      vr: -0.03 + Math.random() * 0.06,
      sway: Math.random() * Math.PI * 2,
      color: PETAL_COLORS[Math.floor(Math.random() * PETAL_COLORS.length)]
    };
  }

  function launchRocket(opts) {
    opts = opts || {};
    var tx = opts.tx != null ? opts.tx : width * (0.08 + Math.random() * 0.84);
    rockets.push({
      x: opts.x != null ? opts.x : tx + (Math.random() - 0.5) * width * 0.12,
      y: height + 4,
      px: 0,
      py: 0,
      tx: tx,
      ty: opts.ty != null ? opts.ty : height * (0.08 + Math.random() * 0.4),
      vy: -(8 + Math.random() * 3.5) * Math.max(0.7, height / 900),
      color: COLORS[Math.floor(Math.random() * COLORS.length)],
      trail: []
    });
  }

  function pick(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }

  function explode(x, y, color) {
    var kinds = ["peony", "peony", "ring", "willow", "double", "crackle"];
    var kind = pick(kinds);
    var n = (isSmall ? 48 : 76) + Math.floor(Math.random() * 40);
    var color2 = pick(COLORS);
    var i, angle, speed;
    flashes.push({ x: x, y: y, life: 1, color: color });
    if (kind === "ring") {
      for (i = 0; i < n; i += 1) {
        angle = (Math.PI * 2 * i) / n;
        speed = 4.4 + Math.random() * 0.4;
        sparks.push(makeSpark(x, y, angle, speed, color, 0.012, false));
      }
      for (i = 0; i < n / 2; i += 1) {
        angle = (Math.PI * 2 * i) / (n / 2) + 0.1;
        sparks.push(makeSpark(x, y, angle, 2.2, color2, 0.014, false));
      }
    } else if (kind === "willow") {
      for (i = 0; i < n; i += 1) {
        angle = (Math.PI * 2 * i) / n + Math.random() * 0.1;
        speed = 1.6 + Math.random() * 3.2;
        var sp = makeSpark(x, y, angle, speed, Math.random() < 0.5 ? "#ffd166" : "#ffb703", 0.005, true);
        sp.gravity = 0.045;
        sparks.push(sp);
      }
    } else {
      for (i = 0; i < n; i += 1) {
        angle = (Math.PI * 2 * i) / n + Math.random() * 0.12;
        speed = 1.2 + Math.random() * 5.2;
        var c = kind === "double" && speed < 2.4 ? color2 : color;
        if (Math.random() < 0.2) c = "#fff4cc";
        sparks.push(makeSpark(x, y, angle, speed, c, 0.009 + Math.random() * 0.01, kind === "crackle"));
      }
    }
  }

  function makeSpark(x, y, angle, speed, color, decay, crackle) {
    return {
      x: x,
      y: y,
      px: x,
      py: y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 1,
      decay: decay,
      color: color,
      size: 2.2 + Math.random() * 2.2,
      gravity: 0.032,
      crackle: !!crackle,
      trail: Math.random() < 0.7
    };
  }

  function drawStar(x, y, s, alpha) {
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = "#fff3c4";
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(x - s, y);
    ctx.lineTo(x + s, y);
    ctx.moveTo(x, y - s);
    ctx.lineTo(x, y + s);
    ctx.stroke();
  }

  function frame(now) {
    rafId = 0;
    if (isHolidayExpired()) {
      enabled = false;
      stopAnimation();
      stopMusic(true);
      syncUi();
      return;
    }
    if (!enabled || reducedMotion || !ctx || document.hidden) return;
    ctx.clearRect(0, 0, width, height);
    // 贺卡收起后，特效变淡，避免干扰阅读
    var dim = greetingOpen ? 1 : 0.72;
    var i;

    // 闪烁星光
    for (i = 0; i < twinkles.length; i += 1) {
      var tw = twinkles[i];
      tw.phase += tw.speed;
      var a = (Math.sin(tw.phase) + 1) / 2;
      if (a > 0.25) drawStar(tw.x, tw.y, tw.s * a, a * 0.8 * dim);
    }

    // 金色光点
    for (i = 0; i < glitter.length; i += 1) {
      var f = glitter[i];
      f.y += f.vy;
      f.drift += 0.012;
      f.phase += 0.06;
      f.x += Math.sin(f.drift) * 0.5;
      if (f.y > height + 4) {
        f.y = -4;
        f.x = Math.random() * width;
      }
      ctx.globalAlpha = (0.35 + 0.5 * ((Math.sin(f.phase) + 1) / 2)) * dim;
      ctx.fillStyle = "#ffd98a";
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 金色纸屑
    for (i = 0; i < confetti.length; i += 1) {
      var c = confetti[i];
      c.y += c.vy;
      c.sway += 0.03;
      c.x += c.vx + Math.sin(c.sway) * 0.9;
      c.rot += c.vr;
      c.flip += c.vf;
      if (c.y > height + 16) confetti[i] = c = makeConfetti(false);
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(c.rot);
      ctx.scale(1, Math.cos(c.flip));
      ctx.globalAlpha = 0.9 * dim;
      ctx.fillStyle = c.color;
      ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
      ctx.restore();
    }

    // 花瓣
    for (i = 0; i < petals.length; i += 1) {
      var pt = petals[i];
      pt.y += pt.vy;
      pt.sway += 0.025;
      pt.x += Math.sin(pt.sway) * 1.3;
      pt.rot += pt.vr;
      if (pt.y > height + 16) petals[i] = pt = makePetal(false);
      ctx.save();
      ctx.translate(pt.x, pt.y);
      ctx.rotate(pt.rot);
      ctx.globalAlpha = 0.85 * dim;
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.moveTo(0, -pt.r);
      ctx.bezierCurveTo(pt.r * 0.9, -pt.r * 0.6, pt.r * 0.7, pt.r * 0.7, 0, pt.r);
      ctx.bezierCurveTo(-pt.r * 0.7, pt.r * 0.7, -pt.r * 0.9, -pt.r * 0.6, 0, -pt.r);
      ctx.fill();
      ctx.restore();
    }

    // 发射烟花
    var interval = greetingOpen ? 340 : 900;
    if (now - lastLaunch > interval) {
      lastLaunch = now;
      launchRocket();
      if (greetingOpen && Math.random() < 0.75) launchRocket();
      if (greetingOpen && Math.random() < 0.35) launchRocket();
    }
    // 周期性齐射
    if (greetingOpen && now - lastFinale > 5200) {
      lastFinale = now;
      for (i = 0; i < (isSmall ? 3 : 5); i += 1) {
        launchRocket({ tx: width * (0.1 + 0.8 * (i + 0.5) / (isSmall ? 3 : 5)), ty: height * (0.12 + Math.random() * 0.2) });
      }
    }

    // 上升的烟花与拖尾
    for (var r = rockets.length - 1; r >= 0; r -= 1) {
      var rk = rockets[r];
      rk.trail.push([rk.x, rk.y]);
      if (rk.trail.length > 9) rk.trail.shift();
      rk.y += rk.vy;
      rk.vy += 0.035;
      rk.x += (rk.tx - rk.x) * 0.03;
      ctx.strokeStyle = rk.color;
      ctx.lineWidth = 2;
      for (var t = 1; t < rk.trail.length; t += 1) {
        ctx.globalAlpha = (t / rk.trail.length) * 0.8 * dim;
        ctx.beginPath();
        ctx.moveTo(rk.trail[t - 1][0], rk.trail[t - 1][1]);
        ctx.lineTo(rk.trail[t][0], rk.trail[t][1]);
        ctx.stroke();
      }
      ctx.globalAlpha = 0.95 * dim;
      ctx.fillStyle = "#fff6d5";
      ctx.beginPath();
      ctx.arc(rk.x, rk.y, 2.4, 0, Math.PI * 2);
      ctx.fill();
      if (Math.random() < 0.6) {
        sparks.push({ x: rk.x + (Math.random() - 0.5) * 3, y: rk.y + 4, px: rk.x, py: rk.y, vx: (Math.random() - 0.5) * 0.6, vy: 1 + Math.random(), life: 0.5, decay: 0.05, color: "#ffcf6b", size: 1, gravity: 0.01, crackle: false, trail: false });
      }
      if (rk.y <= rk.ty || rk.vy >= -0.5) {
        explode(rk.x, rk.y, rk.color);
        rockets.splice(r, 1);
      }
    }

    // 爆炸闪光
    for (i = flashes.length - 1; i >= 0; i -= 1) {
      var fl = flashes[i];
      fl.life -= 0.08;
      if (fl.life <= 0) {
        flashes.splice(i, 1);
        continue;
      }
      var rad = 30 + (1 - fl.life) * 70;
      var g = ctx.createRadialGradient(fl.x, fl.y, 0, fl.x, fl.y, rad);
      g.addColorStop(0, fl.color);
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.globalAlpha = fl.life * 0.45 * dim;
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(fl.x, fl.y, rad, 0, Math.PI * 2);
      ctx.fill();
    }

    // 火花与拖尾
    for (var p = sparks.length - 1; p >= 0; p -= 1) {
      var sp = sparks[p];
      sp.px = sp.x;
      sp.py = sp.y;
      sp.vx *= 0.982;
      sp.vy = sp.vy * 0.982 + sp.gravity;
      sp.x += sp.vx;
      sp.y += sp.vy;
      sp.life -= sp.decay;
      if (sp.life <= 0) {
        if (sp.crackle && Math.random() < 0.5 && sparks.length < 1400) {
          for (var k = 0; k < 3; k += 1) {
            sparks.push({ x: sp.x, y: sp.y, px: sp.x, py: sp.y, vx: (Math.random() - 0.5) * 2.4, vy: (Math.random() - 0.5) * 2.4, life: 0.6, decay: 0.05, color: "#ffffff", size: 1, gravity: 0.02, crackle: false, trail: false });
          }
        }
        sparks.splice(p, 1);
        continue;
      }
      var flick = sp.life < 0.45 && Math.random() < 0.35 ? 0.35 : 1;
      ctx.globalAlpha = Math.max(0, sp.life) * dim * flick;
      if (sp.trail) {
        ctx.strokeStyle = sp.color;
        ctx.lineWidth = sp.size;
        ctx.beginPath();
        ctx.moveTo(sp.px - sp.vx * 1.5, sp.py - sp.vy * 1.5);
        ctx.lineTo(sp.x, sp.y);
        ctx.stroke();
      }
      ctx.fillStyle = sp.color;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, sp.size, 0, Math.PI * 2);
      ctx.fill();
      if (sp.size > 1.6) {
        ctx.globalAlpha = Math.max(0, sp.life) * dim * flick * 0.22;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sp.size * 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    rafId = window.requestAnimationFrame(frame);
  }

  function startAnimation() {
    if (isHolidayExpired()) {
      enabled = false;
      stopAnimation();
      stopMusic(true);
      syncUi();
      return;
    }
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
    flashes = [];
    if (ctx) ctx.clearRect(0, 0, width, height);
  }

  function onKeydown(e) {
    if (e.key === "Escape" && enabled && greetingOpen) {
      dismissGreeting();
    }
  }

  function init() {
    if (isHolidayExpired()) {
      enabled = false;
      return;
    }
    buildDom();
    var footer = document.getElementById("navFooter");
    if (footer && typeof ResizeObserver === "function") {
      new ResizeObserver(applyControlsPosition).observe(footer);
    }
    syncUi();
    if (enabled) startAnimation();
    // 口令验证页锁定时先不播放，解锁后再尝试自动播放。
    if (document.documentElement.getAttribute("data-access-locked") === "true") {
      window.addEventListener("mq-access-unlocked", function () {
        if (enabled) tryAutoplayMusic();
      }, { once: true });
    } else if (enabled) {
      tryAutoplayMusic();
    }
    window.addEventListener("resize", resize);
    document.addEventListener("keydown", onKeydown);
    document.addEventListener("visibilitychange", function () {
      if (isHolidayExpired()) {
        enabled = false;
        stopAnimation();
        stopMusic(true);
        syncUi();
        return;
      }
      if (document.hidden) {
        if (rafId) window.cancelAnimationFrame(rafId);
        rafId = 0;
        if (music.audio && !music.audio.paused) {
          music.pausedByHidden = true;
          try {
            music.audio.pause();
          } catch (e) {}
        }
      } else {
        startAnimation();
        if (music.pausedByHidden && enabled && musicWanted) {
          music.pausedByHidden = false;
          startMusic(false);
        }
      }
    });
    window.addEventListener("storage", function (e) {
      if (e.key === MUSIC_KEY) {
        var want = e.newValue !== "off";
        musicWanted = want;
        if (!want) stopMusic(true);
        syncUi();
        return;
      }
      if (e.key !== STORAGE_KEY || isHolidayExpired()) return;
      var next = e.newValue !== "off";
      if (next !== enabled) setEnabled(next, false);
    });
  }

  window.__biochemNewYear2027 = {
    STORAGE_KEY: STORAGE_KEY,
    SUNSET_AT: HOLIDAY_SUNSET_ISO,
    isExpired: isHolidayExpired,
    isEnabled: function () { return !isHolidayExpired() && enabled; },
    setEnabled: function (v) { setEnabled(v, true); },
    isMusicPlaying: function () { return music.playing; },
    audioState: function () {
      if (!music.audio) return "none";
      return isAudible() ? "running" : "paused";
    },
    isAudible: isAudible,
    audioUrl: AUDIO_URL,
    MUSIC_KEY: MUSIC_KEY,
    musicWanted: function () { return musicWanted; }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
