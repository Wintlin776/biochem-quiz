import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
};

function assertToastCssRules() {
  const css = readFileSync(path.join(repoRoot, "styles.css"), "utf8");
  const toastBlock = css.match(/\.toast\s*\{[^}]+\}/);
  assert.ok(toastBlock, "Expected base .toast rule in styles.css");
  assert.match(toastBlock[0], /width:\s*max-content;/);
  assert.match(toastBlock[0], /max-width:\s*calc\(100vw - 24px\);/);
  assert.match(toastBlock[0], /border-radius:\s*var\(--radius-sm\);/);
  assert.match(toastBlock[0], /line-height:\s*1\.4;/);
  assert.match(toastBlock[0], /text-align:\s*center;/);

  const searchOffsetMedia = css.match(
    /@media\s*\(min-width:\s*821px\)\s*and\s*\(max-width:\s*960px\)\s*\{[\s\S]*?\n\}/,
  );
  assert.ok(searchOffsetMedia, "Expected search-open .toast offset scoped to 821px-960px");
  assert.match(searchOffsetMedia[0], /body:has\(\.topbar\.search-open\)\s*\.toast\s*\{\s*top:\s*108px;\s*\}/);

  const mobileMedia = css.match(/@media\s*\(max-width:\s*820px\)\s*\{[\s\S]*?\n\}/);
  assert.ok(mobileMedia, "Expected @media (max-width: 820px) block in styles.css");
  assert.match(mobileMedia[0], /\.toast\s*\{[^}]*top:\s*auto;[^}]*bottom:\s*calc\(16px \+ env\(safe-area-inset-bottom,\s*0px\)\);/);
  assert.match(
    mobileMedia[0],
    /body:has\(\.nav-footer:not\(\.hidden\)\)\s*\.toast\s*\{\s*bottom:\s*calc\(76px \+ env\(safe-area-inset-bottom,\s*0px\)\);\s*\}/,
  );
}

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p)) || null;
}

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = decodeURIComponent((req.url || "/").split("?")[0]);
      const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, "");
      let filePath = path.join(repoRoot, safePath);
      if (existsSync(filePath) && !filePath.includes(".") && existsSync(path.join(filePath, "index.html"))) {
        filePath = path.join(filePath, "index.html");
      }
      if (!existsSync(filePath)) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
      res.end(readFileSync(filePath));
    });
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, port: server.address().port });
    });
  });
}

function intersects(a, b) {
  return !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
}

async function createCdpClient(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(String(event.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    }
  });

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const evalJs = async (expression) => {
    const res = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || "Runtime evaluation failed");
    }
    return res.result?.value;
  };

  const waitFor = async (predicateExpr, timeoutMs = 8000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (await evalJs(predicateExpr)) return;
      await new Promise((r) => setTimeout(r, 40));
    }
    throw new Error(`Timed out waiting for: ${predicateExpr}`);
  };

  return { send, evalJs, waitFor, close: () => ws.close() };
}

async function runHeadlessBrowserCheck(chromePath) {
  const { server, port } = await startStaticServer();
  const chrome = spawn(
    chromePath,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--remote-debugging-port=0",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );

  try {
    const debugPort = await new Promise((resolve, reject) => {
      let stderr = "";
      const timer = setTimeout(() => reject(new Error(`Chrome failed to start: ${stderr}`)), 10000);
      chrome.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
        const match = stderr.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
        if (match) {
          clearTimeout(timer);
          resolve(Number(match[1]));
        }
      });
    });

    const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
    const pageTarget = targets.find((t) => t.type === "page");
    assert.ok(pageTarget?.webSocketDebuggerUrl, "Expected Chromium page target");

    const cdp = await createCdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    // Simulate a returning/unlocked user so the layout test verifies the quiz UI past the passcode gate
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: 'try { localStorage.setItem("medical_quiz_access_granted_v1", "test"); } catch {}',
    });
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });

    // 1. Mobile 390x844 on biochem.html: start 50-question mock exam
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${port}/biochem.html` });
    await cdp.waitFor("Boolean(document.getElementById('homeExamBtn'))");
    await cdp.evalJs("document.getElementById('homeExamBtn').click()");
    await cdp.waitFor("Boolean(document.getElementById('btnStartExam'))");
    await cdp.evalJs("document.getElementById('btnStartExam').click()");
    await cdp.waitFor("!document.getElementById('toast').classList.contains('hidden')");

    const mobileMetrics = await cdp.evalJs(`(() => {
      const r = (sel) => {
        const b = document.querySelector(sel).getBoundingClientRect();
        return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height };
      };
      const t = document.getElementById('toast');
      return {
        text: t.textContent,
        toast: r('#toast'),
        timer: r('#examTimerWrap'),
        title: r('.stage-title'),
        footer: r('#navFooter'),
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        pointerEvents: getComputedStyle(t).pointerEvents,
      };
    })()`);

    assert.match(mobileMetrics.text, /已生成 50 题试卷，开始作答/);
    assert.equal(intersects(mobileMetrics.toast, mobileMetrics.timer), false, "Toast must not intersect #examTimerWrap");
    assert.equal(intersects(mobileMetrics.toast, mobileMetrics.title), false, "Toast must not intersect .stage-title");
    assert.ok(mobileMetrics.toast.bottom <= mobileMetrics.footer.top, "Toast must clear .nav-footer");
    assert.ok(mobileMetrics.toast.height < 60, `Toast height must be < 60px, got ${mobileMetrics.toast.height}`);
    assert.ok(mobileMetrics.toast.left >= 0 && mobileMetrics.toast.right <= 390, "Toast must stay within 390px viewport");
    assert.equal(mobileMetrics.overflow, false, "Mobile viewport must have zero horizontal overflow");
    assert.equal(mobileMetrics.pointerEvents, "none", "Toast must remain pointer-events: none");

    // 2. Open mobile search bar and ensure toast remains bottom-anchored
    const searchOpenRect = await cdp.evalJs(`(() => {
      document.querySelector('.topbar').classList.add('search-open');
      const t = document.getElementById('toast');
      t.classList.remove('hidden');
      const b = t.getBoundingClientRect();
      document.querySelector('.topbar').classList.remove('search-open');
      return { top: b.top, bottom: b.bottom };
    })()`);
    assert.ok(searchOpenRect.top > 600, "Open mobile search bar must not pull toast to top");
    assert.ok(searchOpenRect.bottom <= mobileMetrics.footer.top, "Search-open mobile toast must clear .nav-footer");

    // 3. With .nav-footer hidden (home overview), toast falls back to bottom: 16px
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${port}/biochem.html` });
    await cdp.waitFor("Boolean(document.getElementById('homeExamBtn'))");
    const homeDistFromBottom = await cdp.evalJs(`(() => {
      const t = document.getElementById('toast');
      t.textContent = '云同步完成';
      t.classList.remove('hidden');
      return window.innerHeight - t.getBoundingClientRect().bottom;
    })()`);
    assert.ok(Math.abs(homeDistFromBottom - 16) <= 2, `Expected ~16px from bottom without footer, got ${homeDistFromBottom}`);

    // 4. Desktop 1440x900 keeps top-centered placement below topbar
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${port}/biochem.html` });
    await cdp.waitFor("Boolean(document.getElementById('homeExamBtn'))");
    await cdp.evalJs("document.getElementById('homeExamBtn').click()");
    await cdp.waitFor("Boolean(document.getElementById('btnStartExam'))");
    await cdp.evalJs("document.getElementById('btnStartExam').click()");
    await cdp.waitFor("!document.getElementById('toast').classList.contains('hidden')");
    const desktopMetrics = await cdp.evalJs(`(() => {
      const tb = document.querySelector('.topbar').getBoundingClientRect();
      const t = document.getElementById('toast').getBoundingClientRect();
      return {
        toastTop: t.top,
        toastHeight: t.height,
        topbarBottom: tb.bottom,
        overflow: document.documentElement.scrollWidth > window.innerWidth,
      };
    })()`);
    assert.ok(desktopMetrics.toastTop >= desktopMetrics.topbarBottom, "Desktop toast must sit below topbar");
    assert.ok(desktopMetrics.toastTop < 120, "Desktop toast must stay top-anchored");
    assert.ok(desktopMetrics.toastHeight < 60, "Desktop toast must stay compact");
    assert.equal(desktopMetrics.overflow, false, "Desktop viewport must have zero horizontal overflow");

    cdp.close();
  } finally {
    chrome.kill("SIGKILL");
    server.close();
  }
}

assertToastCssRules();
const chromePath = findChromeBinary();
if (chromePath) {
  await runHeadlessBrowserCheck(chromePath);
  console.log("OK: mobile toast CSS rules and headless Chromium geometry checks passed (390x844 & 1440x900)");
} else {
  console.log("OK: mobile toast CSS rules passed (skipped headless browser check: no Chrome binary found)");
}
