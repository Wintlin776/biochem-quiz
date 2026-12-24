import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import vm from "node:vm";

const ROOT = new URL("../", import.meta.url);

// 1. Validate manifest.webmanifest
const manifest = JSON.parse(readFileSync(new URL("manifest.webmanifest", ROOT), "utf8"));
assert.equal(manifest.display, "standalone");
assert.equal(manifest.theme_color, "#1E3A8A");
assert.equal(manifest.background_color, "#F4F5F8");
assert.ok(manifest.name && manifest.short_name, "Manifest must define name and short_name");
assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2, "Manifest must define icons");

function readPngDimensions(relPath) {
  const buf = readFileSync(new URL(relPath, ROOT));
  assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", `Invalid PNG header: ${relPath}`);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

for (const icon of manifest.icons) {
  assert.ok(existsSync(new URL(icon.src, ROOT)), `Manifest icon missing: ${icon.src}`);
  const { width, height } = readPngDimensions(icon.src);
  assert.equal(`${width}x${height}`, icon.sizes, `Icon dimensions mismatch for ${icon.src}`);
}
assert.deepEqual(readPngDimensions("assets/icons/apple-touch-icon.png"), { width: 180, height: 180 });

// 2. Validate PWA head tags and offline-cache.js script across all 8 HTML entry pages
const HTML_ENTRIES = [
  { file: "index.html", prefix: "" },
  { file: "biochem.html", prefix: "" },
  { file: "histology/subject.html", prefix: "../" },
  { file: "histology/index.html", prefix: "../" },
  { file: "histology/microscopy/index.html", prefix: "../../" },
  { file: "immunology/index.html", prefix: "../" },
  { file: "mayuan/index.html", prefix: "../" },
  { file: "anatomy/index.html", prefix: "../" },
];

for (const { file, prefix } of HTML_ENTRIES) {
  const html = readFileSync(new URL(file, ROOT), "utf8");
  assert.ok(
    html.includes(`<link rel="manifest" href="${prefix}manifest.webmanifest"`),
    `${file} must link ${prefix}manifest.webmanifest`,
  );
  assert.ok(
    html.includes(`<link rel="apple-touch-icon" href="${prefix}assets/icons/apple-touch-icon.png"`),
    `${file} must link ${prefix}assets/icons/apple-touch-icon.png`,
  );
  assert.ok(
    html.includes('<meta name="theme-color" content="#1E3A8A"'),
    `${file} must declare theme-color #1E3A8A`,
  );
  assert.ok(
    html.includes(`${prefix}offline-cache.js"`),
    `${file} must load ${prefix}offline-cache.js`,
  );
}

// 3. Validate _headers rules for /sw.js and /manifest.webmanifest
const headersText = readFileSync(new URL("_headers", ROOT), "utf8");
assert.match(headersText, /\/sw\.js\r?\n\s+Cache-Control:\s*no-cache/);
assert.match(headersText, /\/manifest\.webmanifest\r?\n\s+Cache-Control:\s*public,\s*max-age=3600/);

// 4. Validate sw.js bypasses all API and admin endpoints and preserves versioned query params
const swSource = readFileSync(new URL("sw.js", ROOT), "utf8");
const listeners = new Map();
const cacheStore = new Map();

function makeCache(name) {
  if (!cacheStore.has(name)) cacheStore.set(name, new Map());
  const map = cacheStore.get(name);
  return {
    async put(req, res) {
      const key = typeof req === "string" ? req : req.url;
      map.set(key, res);
    },
    async match(req, opts = {}) {
      const key = typeof req === "string" ? req : req.url;
      if (map.has(key)) return map.get(key);
      if (opts.ignoreSearch) {
        const target = key.split("?")[0];
        for (const [k, v] of map.entries()) {
          if (k.split("?")[0] === target) return v;
        }
      }
      return undefined;
    },
  };
}

const networkCalls = [];
const sandbox = {
  URL,
  Request: class MockRequest {
    constructor(url, opts = {}) {
      this.url = url;
      this.method = opts.method || "GET";
      this.mode = opts.mode || "cors";
    }
  },
  Response,
  caches: {
    open: async name => makeCache(name),
    keys: async () => [...cacheStore.keys()],
    delete: async name => cacheStore.delete(name),
  },
  fetch: async req => {
    const url = typeof req === "string" ? req : req.url;
    networkCalls.push(url);
    return new Response(`network:${url}`, { status: 200 });
  },
  self: {
    location: { origin: "https://quiz.example.com" },
    registration: { scope: "https://quiz.example.com/" },
    clients: { claim: async () => {} },
    skipWaiting: async () => {},
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
  },
};
vm.runInNewContext(swSource, sandbox, { filename: "sw.js" });

const fetchListener = listeners.get("fetch");
assert.ok(typeof fetchListener === "function", "sw.js must register a fetch listener");

function dispatchFetch(url, method = "GET", mode = "cors") {
  let responded = false;
  let responsePromise = null;
  fetchListener({
    request: { url, method, mode },
    respondWith(p) {
      responded = true;
      responsePromise = p;
    },
  });
  return { responded, responsePromise };
}

// API and admin endpoints must bypass SW completely
for (const bypassedUrl of [
  "https://quiz.example.com/api/sync",
  "https://quiz.example.com/api/reactions",
  "https://quiz.example.com/api/ai",
  "https://quiz.example.com/api/admin",
  "https://quiz.example.com/histology/api/sync",
  "https://quiz.example.com/immunology/api/sync",
  "https://quiz.example.com/mayuan/api/sync",
  "https://quiz.example.com/anatomy/api/sync",
  "https://quiz.example.com/admin.html",
  "https://quiz.example.com/admin",
  "https://quiz.example.com/admin.js",
  "https://external.example.org/file.js",
]) {
  const { responded } = dispatchFetch(bypassedUrl);
  assert.equal(responded, false, `sw.js must bypass ${bypassedUrl}`);
}

// Non-GET requests must bypass SW
assert.equal(dispatchFetch("https://quiz.example.com/index.html", "POST").responded, false);

// Versioned shard URLs (?v=bilingual) must match strictly and not return unversioned shard
const anaCache = makeCache("medquiz-course-anatomy");
await anaCache.put(
  "https://quiz.example.com/anatomy/data/shards/ch01.json?v=bilingual",
  new Response("cached-bilingual-ch01", { status: 200 }),
);

networkCalls.length = 0;
const hit = dispatchFetch("https://quiz.example.com/anatomy/data/shards/ch01.json?v=bilingual");
assert.equal(hit.responded, true);
assert.equal(await (await hit.responsePromise).text(), "cached-bilingual-ch01");
assert.equal(networkCalls.length, 0, "Cached versioned shard must be served without network");

const miss = dispatchFetch("https://quiz.example.com/anatomy/data/shards/ch01.json");
assert.equal(miss.responded, true);
assert.equal(
  await (await miss.responsePromise).text(),
  "network:https://quiz.example.com/anatomy/data/shards/ch01.json",
);
assert.equal(networkCalls.length, 1, "Unversioned shard must not falsely match ?v=bilingual cache entry");

console.log("OK: PWA manifest, icons, HTML head metadata, _headers rules, and sw.js bypass/versioned-cache checks");
