import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

// 1. Static CSS contract checks
function runStaticCssChecks() {
  const portalCss = readFileSync(path.join(ROOT_DIR, "portal.css"), "utf8");
  const microscopyCss = readFileSync(
    path.join(ROOT_DIR, "histology", "microscopy", "microscopy.css"),
    "utf8",
  );

  const mobilePortalMatch = portalCss.match(
    /@media\s*\(max-width:\s*480px\)\s*\{\s*\.portal-header-inner\s*\{([^}]*)\}/,
  );
  assert.ok(mobilePortalMatch, "Expected @media (max-width: 480px) .portal-header-inner rule in portal.css");
  const mobilePortalRule = mobilePortalMatch[1];
  assert.match(mobilePortalRule, /\bheight:\s*auto\b/, "Expected height: auto on .portal-header-inner at <=480px");
  assert.match(mobilePortalRule, /\bmin-height:\s*59px\b/, "Expected min-height: 59px on .portal-header-inner at <=480px");

  assert.match(
    microscopyCss,
    /@media\s*\(max-width:\s*480px\)\s*\{[\s\S]*?\.portal-header-inner:has\(\.microscopy-header-nav\)\s*\{[^}]*padding:\s*8px\s+12px/,
    "Expected mobile padding on .portal-header-inner:has(.microscopy-header-nav) in microscopy.css",
  );
  assert.match(
    microscopyCss,
    /@media\s*\(max-width:\s*480px\)\s*\{[\s\S]*?\.microscopy-header-nav\s*\{[^}]*gap:\s*4px\s+10px/,
    "Expected compact gap on .microscopy-header-nav at <=480px in microscopy.css",
  );
  assert.match(
    microscopyCss,
    /@media\s*\(max-width:\s*480px\)\s*\{[\s\S]*?\.microscopy-portal-link\s*\{[^}]*padding:\s*3px\s+9px/,
    "Expected compact padding on .microscopy-portal-link at <=480px in microscopy.css",
  );
  assert.match(
    microscopyCss,
    /@media\s*\(max-width:\s*380px\)\s*\{[\s\S]*?\.microscopy-filters\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/,
    "Expected single-column .microscopy-filters at <=380px in microscopy.css",
  );
}

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function buildStaticFileMap(rootDir) {
  const fileMap = new Map();
  const skipDirs = new Set([".git", "dist", "node_modules"]);

  function walk(dir, urlPrefix) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name)) continue;
        walk(path.join(dir, entry.name), `${urlPrefix}${entry.name}/`);
      } else if (entry.isFile()) {
        const fullPath = path.join(dir, entry.name);
        fileMap.set(`${urlPrefix}${entry.name}`, fullPath);
        if (entry.name === "index.html") {
          fileMap.set(urlPrefix, fullPath);
          if (urlPrefix.length > 1 && urlPrefix.endsWith("/")) {
            fileMap.set(urlPrefix.slice(0, -1), fullPath);
          }
        }
      }
    }
  }

  walk(rootDir, "/");
  return fileMap;
}

function startStaticServer() {
  const staticFiles = buildStaticFileMap(ROOT_DIR);
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      let urlPath;
      try {
        urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
      } catch {
        res.writeHead(400);
        res.end("Bad Request");
        return;
      }
      if (urlPath === "/favicon.ico") {
        res.writeHead(204);
        res.end();
        return;
      }
      if (urlPath.startsWith("/api/") || urlPath.includes("/api/")) {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      const filePath = staticFiles.get(urlPath);
      if (!filePath) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      });
      res.end(readFileSync(filePath));
    });

    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function launchChrome(chromePath, userDataDir) {
  const proc = spawn(
    chromePath,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--remote-debugging-port=0",
      `--user-data-dir=${userDataDir}`,
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );

  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = "";
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for Chrome DevTools URL. stderr:\n${stderr}`));
    }, 15000);

    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    proc.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early with code ${code}. stderr:\n${stderr}`));
    });
  });

  const debugOrigin = wsUrl.replace(/^ws:/, "http:").replace(/\/devtools\/browser\/.*$/, "");
  return { proc, debugOrigin };
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method && this.listeners.has(msg.method)) {
        for (const fn of this.listeners.get(msg.method)) fn(msg.params);
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  once(method) {
    return new Promise((resolve) => {
      const list = this.listeners.get(method) || [];
      const handler = (params) => {
        const remaining = (this.listeners.get(method) || []).filter((fn) => fn !== handler);
        this.listeners.set(method, remaining);
        resolve(params);
      };
      list.push(handler);
      this.listeners.set(method, list);
    });
  }

  async evaluate(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || "Runtime evaluation failed");
    }
    return res.result?.value;
  }

  close() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.close();
    }
  }
}

async function runBrowserChecks() {
  const chromePath = findChromeBinary();
  if (!chromePath) {
    console.log("Skipping headless browser checks (Chrome/Chromium binary not found)");
    return;
  }

  const userDataDir = mkdtempSync(path.join(os.tmpdir(), "biochem-microscopy-chrome-"));
  const { server, baseUrl } = await startStaticServer();
  let chromeProc = null;
  let client = null;

  try {
    const launched = await launchChrome(chromePath, userDataDir);
    chromeProc = launched.proc;

    const targetRes = await fetch(`${launched.debugOrigin}/json/new?about:blank`, { method: "PUT" });
    const target = await targetRes.json();

    client = new CdpClient(target.webSocketDebuggerUrl);
    await client.connect();
    await client.send("Page.enable");
    await client.send("Runtime.enable");
    // Simulate a returning/unlocked user so the layout test verifies the microscopy UI past the passcode gate
    await client.send("Page.addScriptToEvaluateOnNewDocument", {
      source: 'try { localStorage.setItem("medical_quiz_access_granted_v1", "test"); } catch {}',
    });

    const viewports = [
      { width: 320, height: 568, expectSingleColumnFilters: true },
      { width: 390, height: 844, expectSingleColumnFilters: false },
      { width: 480, height: 800, expectSingleColumnFilters: false },
    ];

    for (const vp of viewports) {
      await client.send("Emulation.setDeviceMetricsOverride", {
        width: vp.width,
        height: vp.height,
        deviceScaleFactor: 2,
        mobile: true,
      });

      const loaded = client.once("Page.loadEventFired");
      await client.send("Page.navigate", {
        url: `${baseUrl}/histology/microscopy/index.html`,
      });
      await loaded;

      // Wait for microscopy bank script to populate #chapter and reveal #practice
      const ready = await client.evaluate(`
        new Promise((resolve) => {
          const deadline = Date.now() + 5000;
          function check() {
            const practice = document.getElementById("practice");
            const chapter = document.getElementById("chapter");
            if (practice && !practice.hidden && chapter && chapter.options.length > 0) {
              resolve(true);
              return;
            }
            if (Date.now() > deadline) {
              resolve(false);
              return;
            }
            setTimeout(check, 50);
          }
          check();
        })
      `);
      assert.equal(ready, true, `Microscopy practice UI did not load at ${vp.width}x${vp.height}`);

      const metrics = await client.evaluate(`
        (() => {
          const header = document.querySelector(".portal-header");
          const headerInner = document.querySelector(".portal-header-inner");
          const brand = document.querySelector(".portal-brand");
          const portalLink = document.querySelector(".microscopy-portal-link");
          const themeBtn = document.getElementById("subjectTheme");
          const chapter = document.getElementById("chapter");
          const mode = document.getElementById("mode");
          const filters = document.querySelector(".microscopy-filters");

          const hRect = header.getBoundingClientRect();
          const hiRect = headerInner.getBoundingClientRect();
          const bRect = brand.getBoundingClientRect();
          const pRect = portalLink.getBoundingClientRect();
          const tRect = themeBtn.getBoundingClientRect();
          const cRect = chapter.getBoundingClientRect();
          const mRect = mode.getBoundingClientRect();

          const chapterStyle = getComputedStyle(chapter);
          const canvas = document.createElement("canvas");
          const ctx = canvas.getContext("2d");
          ctx.font = chapterStyle.font;
          const selectedLabel = chapter.options[chapter.selectedIndex]?.textContent || "";
          const textWidth = ctx.measureText(selectedLabel).width;
          const padLeft = parseFloat(chapterStyle.paddingLeft) || 0;
          const padRight = parseFloat(chapterStyle.paddingRight) || 0;
          const nativeArrowAllowance = 22;
          const usableWidth = chapter.clientWidth - padLeft - padRight - nativeArrowAllowance;

          const filtersColumns = getComputedStyle(filters).gridTemplateColumns.split(" ").filter(Boolean).length;

          // Verify sticky header remains pinned at top when scrolled
          window.scrollTo(0, 120);
          const scrolledHeaderTop = header.getBoundingClientRect().top;
          window.scrollTo(0, 0);

          return {
            innerWidth: window.innerWidth,
            scrollWidth: document.documentElement.scrollWidth,
            headerTop: hRect.top,
            headerBottom: hRect.bottom,
            headerHeight: hRect.height,
            headerInnerTop: hiRect.top,
            headerInnerBottom: hiRect.bottom,
            headerInnerHeight: hiRect.height,
            brandTop: bRect.top,
            brandBottom: bRect.bottom,
            portalLinkTop: pRect.top,
            portalLinkBottom: pRect.bottom,
            themeTop: tRect.top,
            themeBottom: tRect.bottom,
            themeCenterY: tRect.top + tRect.height / 2,
            headerInnerCenterY: hiRect.top + hiRect.height / 2,
            chapterWidth: cRect.width,
            chapterTop: cRect.top,
            modeTop: mRect.top,
            selectedLabel,
            textWidth,
            usableWidth,
            filtersColumns,
            scrolledHeaderTop,
          };
        })()
      `);

      const label = `${vp.width}x${vp.height}`;
      assert.ok(
        metrics.scrollWidth <= metrics.innerWidth,
        `[${label}] Horizontal overflow detected: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
      );
      assert.ok(
        metrics.brandTop >= 0,
        `[${label}] .portal-brand clipped above viewport: top=${metrics.brandTop}`,
      );
      assert.ok(
        metrics.brandTop >= metrics.headerTop,
        `[${label}] .portal-brand top (${metrics.brandTop}) < header top (${metrics.headerTop})`,
      );
      assert.ok(
        metrics.portalLinkBottom <= metrics.headerBottom,
        `[${label}] .microscopy-portal-link bottom (${metrics.portalLinkBottom}) overflows header bottom (${metrics.headerBottom})`,
      );
      assert.ok(
        metrics.themeTop >= metrics.headerInnerTop && metrics.themeBottom <= metrics.headerInnerBottom,
        `[${label}] #subjectTheme escapes header bounds`,
      );
      assert.ok(
        Math.abs(metrics.themeCenterY - metrics.headerInnerCenterY) <= 2,
        `[${label}] #subjectTheme not vertically centered (delta=${Math.abs(metrics.themeCenterY - metrics.headerInnerCenterY)})`,
      );
      assert.ok(
        metrics.textWidth <= metrics.usableWidth,
        `[${label}] #chapter label "${metrics.selectedLabel}" clipped: textWidth=${metrics.textWidth.toFixed(1)} > usableWidth=${metrics.usableWidth.toFixed(1)} (select width=${metrics.chapterWidth.toFixed(1)})`,
      );
      assert.ok(
        metrics.scrolledHeaderTop >= 0,
        `[${label}] Sticky header top moved above viewport on scroll: ${metrics.scrolledHeaderTop}`,
      );

      if (vp.expectSingleColumnFilters) {
        assert.equal(
          metrics.filtersColumns,
          1,
          `[${label}] Expected 1-column .microscopy-filters at <=380px, got ${metrics.filtersColumns}`,
        );
        assert.ok(
          metrics.chapterTop > metrics.modeTop,
          `[${label}] Expected #chapter stacked below #mode at 320px`,
        );
      } else {
        assert.equal(
          metrics.filtersColumns,
          2,
          `[${label}] Expected 2-column .microscopy-filters at ${vp.width}px, got ${metrics.filtersColumns}`,
        );
      }
    }

    // Blast radius check: single-row headers on other portal pages retain 59px height at 390x844
    await client.send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    for (const pagePath of ["/index.html", "/histology/subject.html", "/admin.html"]) {
      const loaded = client.once("Page.loadEventFired");
      await client.send("Page.navigate", { url: `${baseUrl}${pagePath}` });
      await loaded;
      const headerHeight = await client.evaluate(
        `document.querySelector(".portal-header-inner")?.getBoundingClientRect().height || 0`,
      );
      assert.equal(
        Math.round(headerHeight),
        59,
        `Expected single-row header on ${pagePath} at 390x844 to stay 59px, got ${headerHeight}`,
      );
    }
  } finally {
    if (client) client.close();
    if (chromeProc && chromeProc.exitCode === null) {
      const exited = new Promise((resolve) => chromeProc.once("exit", resolve));
      chromeProc.kill("SIGKILL");
      await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 2000))]);
    }
    server.close();
    try {
      rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {}
  }
}

runStaticCssChecks();
await runBrowserChecks();
console.log("test-microscopy-mobile-layout: all checks passed");
