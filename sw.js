/* Root Service Worker for Medical Quiz PWA.
 * - Precaches the shared app shell (HTML, CSS, JS, KaTeX, static images).
 * - Serves explicitly cached per-course manifests and shards cache-first,
 *   preserving versioned query parameters such as ?v=bilingual.
 * - Strictly bypasses all API endpoints and admin pages (network-only).
 */
"use strict";

const SHELL_CACHE = "medquiz-shell-v1";
const COURSE_CACHE_PREFIX = "medquiz-course-";

const APP_SHELL_URLS = [
  "./",
  "index.html",
  "biochem.html",
  "histology/subject.html",
  "histology/index.html",
  "histology/microscopy/index.html",
  "immunology/index.html",
  "mayuan/index.html",
  "anatomy/index.html",
  "manifest.webmanifest",
  "assets/icons/icon-192.png",
  "assets/icons/icon-512.png",
  "assets/icons/apple-touch-icon.png",
  "shared.css",
  "portal.css",
  "styles.css",
  "histology/microscopy/microscopy.css",
  "theme-sync.js",
  "live-announcer.js",
  "focus-manager.js",
  "course-config.js",
  "course-loader.js",
  "offline-cache.js",
  "portal.js",
  "ai-tutor.js",
  "app.js",
  "histology/subject-theme.js",
  "histology/microscopy/microscopy.js",
  "assets/fig15_1.png",
  "assets/fig17_2.png",
  "vendor/katex/katex.min.css",
  "vendor/katex/katex.min.js",
  "vendor/katex/contrib/mhchem.min.js",
  "vendor/katex/fonts/KaTeX_AMS-Regular.woff2",
  "vendor/katex/fonts/KaTeX_Caligraphic-Bold.woff2",
  "vendor/katex/fonts/KaTeX_Caligraphic-Regular.woff2",
  "vendor/katex/fonts/KaTeX_Fraktur-Bold.woff2",
  "vendor/katex/fonts/KaTeX_Fraktur-Regular.woff2",
  "vendor/katex/fonts/KaTeX_Main-Bold.woff2",
  "vendor/katex/fonts/KaTeX_Main-BoldItalic.woff2",
  "vendor/katex/fonts/KaTeX_Main-Italic.woff2",
  "vendor/katex/fonts/KaTeX_Main-Regular.woff2",
  "vendor/katex/fonts/KaTeX_Math-BoldItalic.woff2",
  "vendor/katex/fonts/KaTeX_Math-Italic.woff2",
  "vendor/katex/fonts/KaTeX_SansSerif-Bold.woff2",
  "vendor/katex/fonts/KaTeX_SansSerif-Italic.woff2",
  "vendor/katex/fonts/KaTeX_SansSerif-Regular.woff2",
  "vendor/katex/fonts/KaTeX_Script-Regular.woff2",
  "vendor/katex/fonts/KaTeX_Size1-Regular.woff2",
  "vendor/katex/fonts/KaTeX_Size2-Regular.woff2",
  "vendor/katex/fonts/KaTeX_Size3-Regular.woff2",
  "vendor/katex/fonts/KaTeX_Size4-Regular.woff2",
  "vendor/katex/fonts/KaTeX_Typewriter-Regular.woff2",
];

function isBypassPath(pathname) {
  const lower = pathname.toLowerCase();
  if (lower === "/api" || lower.startsWith("/api/")) return true;
  if (/^\/[^/]+\/api(?:\/|$)/.test(lower)) return true;
  if (lower === "/admin" || lower === "/admin.html" || lower === "/admin.js") return true;
  return false;
}

function isCourseDataPath(pathname) {
  const lower = pathname.toLowerCase();
  return (
    lower === "/data/manifest.json" ||
    /^\/[^/]+\/data\/manifest\.json$/.test(lower) ||
    lower.startsWith("/data/shards/") ||
    /^\/[^/]+\/data\/shards\//.test(lower)
  );
}

function getCourseCacheNameForPath(pathname) {
  const lower = pathname.toLowerCase();
  if (lower.startsWith("/data/")) return COURSE_CACHE_PREFIX + "biochem";
  const m = lower.match(/^\/([^/]+)\/data\//);
  if (m) return COURSE_CACHE_PREFIX + m[1];
  return null;
}

function isNavigationLike(request, url) {
  if (request.mode === "navigate") return true;
  const p = url.pathname;
  return p.endsWith("/") || p.endsWith(".html");
}

function buildHtmlFallbackUrls(url) {
  const candidates = [];
  const p = url.pathname;
  if (p.endsWith("/")) {
    candidates.push(new URL(p + "index.html", url.origin).href);
  } else if (!p.endsWith(".html") && !/\.[a-z0-9]+$/i.test(p)) {
    candidates.push(new URL(p + ".html", url.origin).href);
    candidates.push(new URL(p + "/index.html", url.origin).href);
  }
  return candidates;
}

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then(async cache => {
      const requests = APP_SHELL_URLS.map(u => new Request(new URL(u, self.registration.scope).href, { cache: "reload" }));
      await Promise.all(
        requests.map(async req => {
          const res = await fetch(req);
          if (res && res.ok) {
            await cache.put(req, res);
          }
        })
      );
    })
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(k => k.startsWith("medquiz-shell-") && k !== SHELL_CACHE)
          .map(k => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("message", event => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

async function matchCourseCache(request, url) {
  const specificName = getCourseCacheNameForPath(url.pathname);
  if (specificName) {
    const cache = await caches.open(specificName);
    // Preserve exact query parameters (e.g. ?v=bilingual) when matching shards & manifests.
    const exact = await cache.match(request, { ignoreSearch: false });
    if (exact) return exact;
  }
  return null;
}

async function matchAnyCourseCacheHtml(request, url) {
  const keys = await caches.keys();
  const courseKeys = keys.filter(k => k.startsWith(COURSE_CACHE_PREFIX));
  const fallbacks = buildHtmlFallbackUrls(url);
  for (const name of courseKeys) {
    const cache = await caches.open(name);
    const direct = await cache.match(request, { ignoreSearch: true });
    if (direct) return direct;
    for (const fb of fallbacks) {
      const m = await cache.match(fb, { ignoreSearch: true });
      if (m) return m;
    }
  }
  return null;
}

async function handleCourseDataFetch(request, url) {
  const cached = await matchCourseCache(request, url);
  if (cached) return cached;
  return fetch(request);
}

async function handleAppShellFetch(request, url) {
  const shellCache = await caches.open(SHELL_CACHE);

  const exact = await shellCache.match(request);
  if (exact) return exact;

  if (isNavigationLike(request, url)) {
    for (const fb of buildHtmlFallbackUrls(url)) {
      const m = await shellCache.match(fb, { ignoreSearch: true });
      if (m) return m;
    }
    const stripped = await shellCache.match(request, { ignoreSearch: true });
    if (stripped) return stripped;
    const courseHtml = await matchAnyCourseCacheHtml(request, url);
    if (courseHtml) return courseHtml;
  } else {
    // Allow versioned app-shell CSS/JS (e.g. styles.css?v=topbar-search) to match precached shell files
    const ignored = await shellCache.match(request, { ignoreSearch: true });
    if (ignored) return ignored;
    // Also check course caches for course-specific assets (e.g. microscopy light.js / electron.js)
    const keys = await caches.keys();
    for (const name of keys) {
      if (!name.startsWith(COURSE_CACHE_PREFIX)) continue;
      const cache = await caches.open(name);
      const hit = await cache.match(request);
      if (hit) return hit;
    }
  }

  return fetch(request);
}

self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isBypassPath(url.pathname)) return;

  if (isCourseDataPath(url.pathname)) {
    event.respondWith(handleCourseDataFetch(request, url));
    return;
  }

  event.respondWith(handleAppShellFetch(request, url));
});
