import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createMockD1 } from "./_lib/mock-d1.mjs";
import { onRequestGet as syncGet } from "../functions/api/sync.js";
import { sha256Hex } from "../functions/_lib/accounts.js";

const ROOT = new URL("../", import.meta.url);
const gateCode = readFileSync(new URL("access-gate.js", ROOT), "utf8");

function createMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial).map(([k, v]) => [String(k), String(v)]));
  return {
    getItem(k) {
      return store.has(String(k)) ? store.get(String(k)) : null;
    },
    setItem(k, v) {
      store.set(String(k), String(v));
    },
    removeItem(k) {
      store.delete(String(k));
    },
    clear() {
      store.clear();
    },
    get length() {
      return store.size;
    },
    _dump() {
      return Object.fromEntries(store.entries());
    },
  };
}

class MockElement {
  constructor(tagName) {
    this.tagName = String(tagName || "DIV").toUpperCase();
    this.id = "";
    this.className = "";
    this.textContent = "";
    this.value = "";
    this.type = "";
    this.disabled = false;
    this.placeholder = "";
    this.autocomplete = "";
    this.spellcheck = false;
    this.maxLength = 0;
    this.noValidate = false;
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
    this.focused = false;
    const self = this;
    this.classList = {
      add(...cls) {
        const set = new Set(self.className.split(/\s+/).filter(Boolean));
        cls.forEach((c) => set.add(c));
        self.className = [...set].join(" ");
      },
      remove(...cls) {
        const set = new Set(self.className.split(/\s+/).filter(Boolean));
        cls.forEach((c) => set.delete(c));
        self.className = [...set].join(" ");
      },
      toggle(c, force) {
        const set = new Set(self.className.split(/\s+/).filter(Boolean));
        const shouldHave = force !== undefined ? Boolean(force) : !set.has(c);
        if (shouldHave) set.add(c);
        else set.delete(c);
        self.className = [...set].join(" ");
        return shouldHave;
      },
      contains(c) {
        return self.className.split(/\s+/).includes(c);
      },
    };
  }
  setAttribute(name, val) {
    this.attributes.set(String(name), String(val));
  }
  getAttribute(name) {
    return this.attributes.has(String(name)) ? this.attributes.get(String(name)) : null;
  }
  removeAttribute(name) {
    this.attributes.delete(String(name));
  }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  dispatchEvent(ev) {
    const list = this.listeners.get(ev.type) || [];
    for (const fn of list) fn(ev);
  }
  focus() {
    this.focused = true;
  }
  select() {}
}

function findById(node, id) {
  if (!node) return null;
  if (node.id === id) return node;
  for (const child of node.children || []) {
    const found = findById(child, id);
    if (found) return found;
  }
  return null;
}

function loadGateSandbox({
  storage = {},
  protocol = "https:",
  readyState = "complete",
  fetchImpl = null,
} = {}) {
  const localStorage = createMemoryStorage(storage);
  const documentElement = new MockElement("HTML");
  const body = new MockElement("BODY");
  const docListeners = new Map();
  const winListeners = new Map();

  const document = {
    readyState,
    documentElement,
    body,
    createElement(tag) {
      return new MockElement(tag);
    },
    createElementNS(_ns, tag) {
      return new MockElement(tag);
    },
    getElementById(id) {
      return findById(body, id);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
  };

  const windowObj = {
    document,
    localStorage,
    location: { protocol, origin: `${protocol}//biochem-quiz-alo.pages.dev`, pathname: "/biochem.html" },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    dispatchEvent(ev) {
      const list = winListeners.get(ev.type) || [];
      for (const fn of list) fn(ev);
    },
  };

  const sandbox = {
    window: windowObj,
    document,
    localStorage,
    location: windowObj.location,
    fetch: fetchImpl || (async () => { throw new Error("Unexpected fetch"); }),
    crypto: globalThis.crypto,
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    },
    console,
  };

  vm.runInNewContext(gateCode, sandbox, { filename: "access-gate.js" });

  return {
    gate: windowObj.QuizAccessGate,
    document,
    documentElement,
    body,
    localStorage,
    windowObj,
    triggerStorage(key, newValue) {
      windowObj.dispatchEvent({ type: "storage", key, newValue });
    },
  };
}

// Prepare real in-memory D1 + functions/api/sync.js backend for end-to-end verification
const { db } = createMockD1();
const now = Date.now();
const ACTIVE_KEY = "med-valid-member-2026";
const PENDING_KEY = "med-pending-user-2026";
const DISABLED_KEY = "med-disabled-user-2026";
const LEGACY_CLOUD_KEY = "med-legacy-cloud-2026";
const ADMIN_KEY = "med-admin-master-2026";

const activeHash = await sha256Hex(ACTIVE_KEY);
const pendingHash = await sha256Hex(PENDING_KEY);
const disabledHash = await sha256Hex(DISABLED_KEY);
const legacyHash = await sha256Hex(LEGACY_CLOUD_KEY);
const adminHash = await sha256Hex(ADMIN_KEY);

await db.prepare(
  `INSERT INTO passphrase_accounts (
    key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
    ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total,
    last_seen_at, last_ai_at, last_sync_at, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0, 0, 0, 0, 0, 0, ?, ?)`
).bind(activeHash, "Active Member", "me****26", "active", 0, 1, 1, now, now).run();

await db.prepare(
  `INSERT INTO passphrase_accounts (
    key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
    ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total,
    last_seen_at, last_ai_at, last_sync_at, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0, 0, 0, 0, 0, 0, ?, ?)`
).bind(pendingHash, "Pending User", "me****26", "pending", 0, 0, 0, now, now).run();

await db.prepare(
  `INSERT INTO passphrase_accounts (
    key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled,
    ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total,
    last_seen_at, last_ai_at, last_sync_at, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0, 0, 0, 0, 0, 0, ?, ?)`
).bind(disabledHash, "Disabled User", "me****26", "disabled", 0, 0, 0, now, now).run();

await db.prepare(
  "INSERT INTO sync_users (owner, rev, epoch, meta, token, record_count) VALUES (?, ?, 0, ?, 'tok', 3)"
).bind(`sync:v1:${legacyHash}`, now, JSON.stringify({ version: 1, updatedAt: now })).run();

const mockEnv = {
  SYNC_DB: db,
  ADMIN_PASSPHRASE_HASH: adminHash,
};

function makeRealBackendFetch(ip = "198.51.100.10") {
  return async (url, init = {}) => {
    const fullUrl = new URL(url, "https://biochem-quiz-alo.pages.dev");
    const headers = new Headers(init.headers || {});
    headers.set("CF-Connecting-IP", ip);
    headers.set("Origin", "https://biochem-quiz-alo.pages.dev");
    const request = new Request(fullUrl.toString(), {
      method: init.method || "GET",
      headers,
    });
    return syncGet({ request, env: mockEnv });
  };
}

// 1. Brand-new visitor is strictly locked and cannot boot questions
{
  const env = loadGateSandbox({ storage: {}, fetchImpl: makeRealBackendFetch("198.51.100.11") });
  assert.equal(env.gate.isUnlocked(), false, "New visitor must start locked");
  assert.equal(env.documentElement.getAttribute("data-access-locked"), "true");
  assert.ok(env.document.getElementById("accessGateRoot"), "Gate overlay must be mounted");

  let booted = false;
  env.gate.whenUnlocked().then(() => { booted = true; });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(booted, false, "Question boot promise must not resolve while locked");
  assert.deepEqual(env.localStorage._dump(), {}, "Locked new visitor must not write anything to localStorage");
}

// 2. Invalid, short, pending, and disabled passcodes are rejected with clear Chinese feedback
{
  const env = loadGateSandbox({ storage: {}, fetchImpl: makeRealBackendFetch("198.51.100.12") });
  const form = env.document.getElementById("accessGateVerifyPanel");
  const input = env.document.getElementById("accessGateInput");
  const statusEl = env.document.getElementById("accessGateStatus");

  // Too short
  input.value = "123";
  form.dispatchEvent({ type: "submit", preventDefault() {} });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(env.gate.isUnlocked(), false);
  assert.ok(statusEl.textContent.includes("6～128"), `Expected length error, got: ${statusEl.textContent}`);

  // Unregistered / invalid passcode
  input.value = "wrong-passcode-999";
  form.dispatchEvent({ type: "submit", preventDefault() {} });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(env.gate.isUnlocked(), false);
  assert.ok(statusEl.textContent.includes("口令无效"), `Expected invalid error, got: ${statusEl.textContent}`);
  assert.deepEqual(env.localStorage._dump(), {}, "Invalid passcode must not persist anything");

  // Pending passcode
  input.value = PENDING_KEY;
  form.dispatchEvent({ type: "submit", preventDefault() {} });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(env.gate.isUnlocked(), false);
  assert.ok(statusEl.textContent.includes("等待管理员审核"), `Expected pending error, got: ${statusEl.textContent}`);

  // Disabled passcode
  input.value = DISABLED_KEY;
  form.dispatchEvent({ type: "submit", preventDefault() {} });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(env.gate.isUnlocked(), false);
  assert.ok(statusEl.textContent.includes("停用"), `Expected disabled error, got: ${statusEl.textContent}`);
}

// 3. Valid passcodes (active member, admin, legacy cloud sync) unlock and persist across reloads
for (const [label, validKey, ip] of [
  ["active member", ACTIVE_KEY, "198.51.100.21"],
  ["admin", ADMIN_KEY, "198.51.100.22"],
  ["legacy cloud user", LEGACY_CLOUD_KEY, "198.51.100.23"],
]) {
  const env = loadGateSandbox({ storage: {}, fetchImpl: makeRealBackendFetch(ip) });
  let booted = false;
  env.gate.whenUnlocked().then(() => { booted = true; });

  const form = env.document.getElementById("accessGateVerifyPanel");
  const input = env.document.getElementById("accessGateInput");
  input.value = validKey;
  form.dispatchEvent({ type: "submit", preventDefault() {} });
  await new Promise((r) => setTimeout(r, 25));

  assert.equal(env.gate.isUnlocked(), true, `${label} must unlock`);
  assert.equal(booted, true, `${label} must resolve whenUnlocked()`);
  assert.equal(env.documentElement.getAttribute("data-access-locked"), null, `${label} must remove lock attribute`);
  assert.equal(env.document.getElementById("accessGateRoot"), null, `${label} must unmount gate overlay`);
  assert.equal(env.localStorage.getItem("medical_quiz_shared_sync_key_v1"), validKey);
  assert.ok(env.localStorage.getItem("medical_quiz_access_granted_v1"));

  // Simulate page reload with persisted localStorage
  const reloaded = loadGateSandbox({ storage: env.localStorage._dump() });
  assert.equal(reloaded.gate.isUnlocked(), true, `${label} must remain unlocked across reloads`);
  assert.equal(reloaded.documentElement.getAttribute("data-access-locked"), null);
  assert.equal(reloaded.document.getElementById("accessGateRoot"), null);
}

// 4. Existing/returning users ("老用户") with ANY prior marker bypass the gate immediately
const returningUserCases = [
  ["shared sync key", { medical_quiz_shared_sync_key_v1: "old-user-key-123" }],
  ["legacy per-course sync key", { biochem_quiz_sync_cfg_v1: JSON.stringify({ key: "legacy-bio-key" }) }],
  ["quiz progress records", { biochem_quiz_memory_v1: JSON.stringify({ records: { "ch01-q1": { status: "wrong" } } }) }],
  ["quiz exam history", { immunology_quiz_memory_v1: JSON.stringify({ examHistory: [{ score: 85 }] }) }],
  ["quiz memory updatedAt", { anatomy_quiz_memory_v1: JSON.stringify({ updatedAt: 1700000000000 }) }],
  ["quiz session", { histology_quiz_session_v1: JSON.stringify({ lastSession: { chapter: 2 } }) }],
  ["course language pref", { biochem_question_language: "both" }],
  ["saved theme", { portal_theme: "paper" }],
  ["saved quiz prefs", { portal_quiz_prefs_v1: JSON.stringify({ autoNext: true }) }],
  ["saved portal view mode", { portal_course_view: "list" }],
  ["microscopy grades", { "histology-light-microscope-v1": JSON.stringify({ lm01: "right" }) }],
  ["vocab favorites", { vocab_fav_v1: JSON.stringify(["me1"]) }],
  ["vocab stats", { vocab_stats_v1: JSON.stringify({ total: 10, right: 8 }) }],
  ["ai model pref", { ai_tutor_model_pref_v1: "gemini-helium" }],
];

for (const [label, storage] of returningUserCases) {
  const env = loadGateSandbox({ storage });
  assert.equal(env.gate.isUnlocked(), true, `Returning user (${label}) must bypass gate immediately`);
  assert.equal(env.documentElement.getAttribute("data-access-locked"), null, `Returning user (${label}) must not be locked`);
  assert.equal(env.document.getElementById("accessGateRoot"), null, `Returning user (${label}) must not see gate UI`);
  assert.ok(
    env.localStorage.getItem("medical_quiz_access_granted_v1"),
    `Returning user (${label}) should be grandfathered in localStorage`
  );
}

// 5. Empty or malformed stubs must NOT bypass the gate
const nonReturningStubs = [
  ["empty shared key", { medical_quiz_shared_sync_key_v1: "" }],
  ["too-short shared key", { medical_quiz_shared_sync_key_v1: "abc" }],
  ["empty course memory object", { biochem_quiz_memory_v1: "{}" }],
  ["empty microscopy object", { "histology-light-microscope-v1": "{}" }],
  ["empty vocab array", { vocab_fav_v1: "[]" }],
  ["empty sync config", { biochem_quiz_sync_cfg_v1: JSON.stringify({ key: "", lastSyncedAt: 0 }) }],
];

for (const [label, storage] of nonReturningStubs) {
  const env = loadGateSandbox({ storage });
  assert.equal(env.gate.isUnlocked(), false, `Empty stub (${label}) must NOT bypass gate`);
  assert.equal(env.documentElement.getAttribute("data-access-locked"), "true");
}

// 6. Offline file:// mode remains unaffected
{
  const env = loadGateSandbox({ storage: {}, protocol: "file:" });
  assert.equal(env.gate.isUnlocked(), true, "Offline file:// mode must remain unlocked");
  assert.equal(env.documentElement.getAttribute("data-access-locked"), null);
}

// 7. Cross-tab storage unlock synchronizes open tabs
{
  const env = loadGateSandbox({ storage: {} });
  assert.equal(env.gate.isUnlocked(), false);
  let booted = false;
  env.gate.whenUnlocked().then(() => { booted = true; });
  env.triggerStorage("medical_quiz_shared_sync_key_v1", ACTIVE_KEY);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(env.gate.isUnlocked(), true, "Cross-tab storage event must unlock open tab");
  assert.equal(booted, true);
}

// 8. Static wiring checks across all content HTML entry pages
const GATED_HTML_PAGES = [
  ["index.html", "access-gate.js"],
  ["biochem.html", "access-gate.js"],
  ["histology/index.html", "../access-gate.js"],
  ["histology/subject.html", "../access-gate.js"],
  ["histology/microscopy/index.html", "../../access-gate.js"],
  ["histology/microscopy/electron.html", "../../access-gate.js"],
  ["immunology/index.html", "../access-gate.js"],
  ["mayuan/index.html", "../access-gate.js"],
  ["anatomy/index.html", "../access-gate.js"],
  ["vocab/index.html", "../access-gate.js"],
  ["forum.html", "access-gate.js"],
];

for (const [page, expectedSrc] of GATED_HTML_PAGES) {
  const html = readFileSync(new URL(page, ROOT), "utf8");
  const themeSrc = expectedSrc.replace("access-gate.js", "theme.js");
  const themeIdx = html.indexOf(`<script src="${themeSrc}">`);
  const gateIdx = html.indexOf(`<script src="${expectedSrc}">`);
  assert.ok(themeIdx >= 0, `${page} must load ${themeSrc}`);
  assert.ok(gateIdx > themeIdx, `${page} must load ${expectedSrc} synchronously right after ${themeSrc}`);
}

console.log(
  "OK: mandatory passcode gate locks new visitors, rejects invalid/pending/disabled passcodes, unlocks & persists valid passcodes via real sync backend, grandfathers all returning-user markers, preserves file:// mode, and is wired into all 10 content HTML pages"
);
