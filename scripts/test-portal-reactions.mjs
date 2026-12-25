import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ROOT = new URL("../", import.meta.url);
const portalSource = readFileSync(new URL("portal.js", ROOT), "utf8");

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createMockElement(id = "") {
  const classes = new Set();
  const attrs = new Map();
  const el = {
    id,
    textContent: "",
    innerHTML: "",
    href: "",
    title: "",
    type: "",
    value: "",
    disabled: false,
    inert: false,
    dataset: {},
    style: {},
    children: [],
    parentNode: null,
    classList: {
      add(...names) { names.forEach(n => classes.add(n)); },
      remove(...names) { names.forEach(n => classes.delete(n)); },
      toggle(name, force) {
        if (force === undefined) {
          if (classes.has(name)) { classes.delete(name); return false; }
          classes.add(name); return true;
        }
        if (force) classes.add(name);
        else classes.delete(name);
        return Boolean(force);
      },
      contains(name) { return classes.has(name); },
    },
    get className() { return [...classes].join(" "); },
    set className(val) {
      classes.clear();
      String(val || "").split(/\s+/).filter(Boolean).forEach(n => classes.add(n));
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    removeAttribute(k) { attrs.delete(k); },
    addEventListener() {},
    removeEventListener() {},
    appendChild(child) {
      child.parentNode = el;
      el.children.push(child);
      return child;
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest(selector) {
      let cur = el;
      while (cur) {
        if (selector.startsWith(".") && cur.classList.contains(selector.slice(1))) return cur;
        cur = cur.parentNode;
      }
      return null;
    },
    focus() {},
    select() {},
  };
  return el;
}

function createPortalSandbox({ protocol = "https:", fetchImpl }) {
  const elements = new Map();
  const windowListeners = new Map();
  const documentListeners = new Map();
  const storage = new Map();

  function getEl(id) {
    if (!elements.has(id)) {
      const el = createMockElement(id);
      if (id.endsWith("VentDown") || id.endsWith("VentPoop")) {
        const prefix = id.replace(/Vent(Down|Poop)$/, "");
        const barId = `${prefix}__ventBar`;
        if (!elements.has(barId)) {
          const bar = createMockElement(barId);
          bar.classList.add("course-vent-bar", "hidden");
          elements.set(barId, bar);
        }
        el.parentNode = elements.get(barId);
      }
      elements.set(id, el);
    }
    return elements.get(id);
  }

  const head = createMockElement("head");
  const documentObj = {
    head,
    activeElement: null,
    getElementById(id) {
      return getEl(id);
    },
    querySelector() {
      return null;
    },
    createElement(tag) {
      return createMockElement(tag);
    },
    addEventListener(type, fn) {
      if (!documentListeners.has(type)) documentListeners.set(type, []);
      documentListeners.get(type).push(fn);
    },
  };

  const locationObj = {
    protocol,
    href: protocol === "file:" ? "file:///app/index.html" : `${protocol}//quiz.test/`,
    pathname: protocol === "file:" ? "/app/index.html" : "/",
    search: "",
    hash: "",
  };

  const windowObj = {
    QuizCourses: {
      biochem: {
        portalPrefix: "bio",
        portalTitle: "生物化学与分子生物学",
        portalEntry: "biochem.html",
        totalQuestions: 100,
      },
      anatomy: {
        portalPrefix: "ana",
        portalTitle: "人体解剖学",
        portalEntry: "anatomy/",
        totalQuestions: 50,
      },
    },
    FocusManager: {
      initHeaderOverflowMenus() {},
      openModalDialog() {},
      closeModalDialog() {},
      setOverlayDrawerState() {},
    },
    LiveAnnouncer: { announce() {} },
    innerWidth: 1440,
    scrollTo() {},
    confirm() { return false; },
    matchMedia() {
      return { matches: false, addEventListener() {} };
    },
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
  };

  class MockHTMLElement {}

  const context = vm.createContext({
    window: windowObj,
    document: documentObj,
    location: locationObj,
    localStorage: {
      getItem(k) { return storage.has(k) ? storage.get(k) : null; },
      setItem(k, v) { storage.set(k, String(v)); },
    },
    history: {
      replaceState() {},
      pushState() {},
    },
    URL,
    URLSearchParams,
    HTMLElement: MockHTMLElement,
    crypto: globalThis.crypto,
    fetch: fetchImpl,
    console,
  });

  vm.runInContext(portalSource, context, { filename: "portal.js" });

  function dispatchWindow(type, event) {
    const handlers = windowListeners.get(type) || [];
    return handlers.map(fn => fn(event));
  }

  function dispatchDocument(type, event) {
    const handlers = documentListeners.get(type) || [];
    return handlers.map(fn => fn(event));
  }

  return { elements, getEl, dispatchWindow, dispatchDocument };
}

function makeJsonResponse(courses, ok = true, status = 200) {
  return {
    ok,
    status,
    async json() {
      return { courses };
    },
  };
}

// 1. Initial load (script-exec + DOMContentLoaded + pageshow persisted:false) sends 1 request;
//    bfcache restore (pageshow persisted:true) after settling sends 1 additional request.
{
  const calls = [];
  let payloadIdx = 0;
  const payloads = [
    { biochem: { thumbsDown: 12, poop: 5 }, anatomy: { thumbsDown: 3, poop: 1 } },
    { biochem: { thumbsDown: 14, poop: 7 }, anatomy: { thumbsDown: 4, poop: 2 } },
  ];

  const sandbox = createPortalSandbox({
    fetchImpl: async (url, opts) => {
      calls.push({ url, opts });
      return makeJsonResponse(payloads[payloadIdx++]);
    },
  });

  // Simulate browser lifecycle events on initial load
  sandbox.dispatchDocument("DOMContentLoaded", {});
  sandbox.dispatchWindow("pageshow", { persisted: false });
  sandbox.dispatchWindow("pageshow", {});
  sandbox.dispatchWindow("pageshow", undefined);

  // Flush microtasks so initial load settles
  await new Promise(r => setImmediate(r));

  assert.equal(calls.length, 1, "Initial load lifecycle must send exactly 1 GET /api/reactions");
  assert.equal(calls[0].url, "/api/reactions");
  assert.equal(calls[0].opts.method, "GET");
  assert.equal(calls[0].opts.cache, "no-store");
  assert.equal(sandbox.getEl("bioVentDown").textContent, "12");
  assert.equal(sandbox.getEl("bioVentPoop").textContent, "5");
  assert.equal(sandbox.getEl("bio__ventBar").classList.contains("hidden"), false);

  // Simulate bfcache restore after initial request settled
  const bfcachePromises = sandbox.dispatchWindow("pageshow", { persisted: true });
  await Promise.all(bfcachePromises);

  assert.equal(calls.length, 2, "bfcache restore (persisted:true) must send 1 additional GET /api/reactions");
  assert.equal(calls[1].opts.cache, "no-store");
  assert.equal(sandbox.getEl("bioVentDown").textContent, "14");
  assert.equal(sandbox.getEl("bioVentPoop").textContent, "7");
  assert.equal(sandbox.getEl("anaVentDown").textContent, "4");
  assert.equal(sandbox.getEl("anaVentPoop").textContent, "2");
}

// 2. Overlapping concurrent triggers reuse the single in-flight promise and resolve both callers
{
  const calls = [];
  const firstDeferred = createDeferred();
  const secondDeferred = createDeferred();

  const sandbox = createPortalSandbox({
    fetchImpl: (url, opts) => {
      calls.push({ url, opts });
      return calls.length === 1 ? firstDeferred.promise : secondDeferred.promise;
    },
  });

  // While initial fetch is pending, two bfcache pageshow triggers fire
  const [p1] = sandbox.dispatchWindow("pageshow", { persisted: true });
  const [p2] = sandbox.dispatchWindow("pageshow", { persisted: true });

  assert.equal(calls.length, 1, "Overlapping triggers while initial fetch is pending must not send a second fetch");
  assert.strictEqual(p1, p2, "Overlapping callers must receive the same in-flight promise");

  let settled = false;
  const bothDone = Promise.all([p1, p2]).then(() => { settled = true; });
  await new Promise(r => setImmediate(r));
  assert.equal(settled, false, "Callers must remain pending until the single fetch settles");

  firstDeferred.resolve(makeJsonResponse({ biochem: { thumbsDown: 20, poop: 9 } }));
  await bothDone;
  assert.equal(settled, true);
  assert.equal(sandbox.getEl("bioVentDown").textContent, "20");

  // After settling, two rapid overlapping bfcache triggers start exactly 1 new fetch and share it
  const [p3] = sandbox.dispatchWindow("pageshow", { persisted: true });
  const [p4] = sandbox.dispatchWindow("pageshow", { persisted: true });
  assert.equal(calls.length, 2, "Back-to-back bfcache restores after settling must coalesce into 1 new fetch");
  assert.strictEqual(p3, p4, "Concurrent post-settle callers must share the new in-flight promise");

  secondDeferred.resolve(makeJsonResponse({ biochem: { thumbsDown: 25, poop: 11 } }));
  await Promise.all([p3, p4]);
  assert.equal(sandbox.getEl("bioVentDown").textContent, "25");
}

// 3. Rejected / failed / synchronously-throwing initial fetch clears in-flight state so later bfcache restore retries
{
  // 3a. Network rejection
  const calls = [];
  const sandbox = createPortalSandbox({
    fetchImpl: async (url, opts) => {
      calls.push({ url, opts });
      if (calls.length === 1) throw new Error("network down");
      return makeJsonResponse({ biochem: { thumbsDown: 31, poop: 2 } });
    },
  });

  await new Promise(r => setImmediate(r));
  assert.equal(calls.length, 1);

  const retryPromises = sandbox.dispatchWindow("pageshow", { persisted: true });
  await Promise.all(retryPromises);
  assert.equal(calls.length, 2, "Failed initial fetch must clear in-flight state so bfcache restore retries");
  assert.equal(sandbox.getEl("bioVentDown").textContent, "31");
  assert.equal(sandbox.getEl("bioVentPoop").textContent, "2");
}

{
  // 3b. Non-OK HTTP response
  const calls = [];
  const sandbox = createPortalSandbox({
    fetchImpl: async (url, opts) => {
      calls.push({ url, opts });
      if (calls.length === 1) return makeJsonResponse({}, false, 503);
      return makeJsonResponse({ anatomy: { thumbsDown: 8, poop: 4 } });
    },
  });

  await new Promise(r => setImmediate(r));
  assert.equal(calls.length, 1);

  const retryPromises = sandbox.dispatchWindow("pageshow", { persisted: true });
  await Promise.all(retryPromises);
  assert.equal(calls.length, 2, "Non-OK initial fetch must clear in-flight state so bfcache restore retries");
  assert.equal(sandbox.getEl("anaVentDown").textContent, "8");
  assert.equal(sandbox.getEl("anaVentPoop").textContent, "4");
}

{
  // 3c. Synchronous throw from fetch
  const calls = [];
  const sandbox = createPortalSandbox({
    fetchImpl: (url, opts) => {
      calls.push({ url, opts });
      if (calls.length === 1) throw new Error("sync fetch failure");
      return Promise.resolve(makeJsonResponse({ biochem: { thumbsDown: 99, poop: 0 } }));
    },
  });

  await new Promise(r => setImmediate(r));
  assert.equal(calls.length, 1);

  const retryPromises = sandbox.dispatchWindow("pageshow", { persisted: true });
  await Promise.all(retryPromises);
  assert.equal(calls.length, 2, "Synchronously throwing fetch must still clear in-flight state");
  assert.equal(sandbox.getEl("bioVentDown").textContent, "99");
}

// 4. CLOUD_SUPPORTED === false (file: protocol) never fetches /api/reactions
{
  const calls = [];
  const sandbox = createPortalSandbox({
    protocol: "file:",
    fetchImpl: async (url, opts) => {
      calls.push({ url, opts });
      return makeJsonResponse({});
    },
  });

  sandbox.dispatchDocument("DOMContentLoaded", {});
  sandbox.dispatchWindow("pageshow", { persisted: false });
  await Promise.all(sandbox.dispatchWindow("pageshow", { persisted: true }));

  assert.equal(calls.length, 0, "file: protocol must not fetch /api/reactions");
}

console.log("test-portal-reactions.mjs passed!");
