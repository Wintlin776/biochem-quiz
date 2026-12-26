import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const adminHtml = readFileSync(path.join(repoRoot, "admin.html"), "utf8");
const utilsJs = readFileSync(path.join(repoRoot, "utils.js"), "utf8");
const adminJs = readFileSync(path.join(repoRoot, "admin.js"), "utf8");

// 1. Static HTML checks on admin.html
{
  // Every inline <svg ...> in admin.html must carry aria-hidden="true"
  const svgTags = adminHtml.match(/<svg\b[^>]*>/g) || [];
  assert.ok(svgTags.length >= 6, `expected at least 6 inline <svg> tags, found ${svgTags.length}`);
  for (const tag of svgTags) {
    assert.match(tag, /\baria-hidden="true"/, `decorative SVG missing aria-hidden="true": ${tag}`);
  }

  // #btnAdminRefresh must NOT have a static aria-label attribute
  const refreshTag = adminHtml.match(/<button\b[^>]*id="btnAdminRefresh"[^>]*>/)?.[0];
  assert.ok(refreshTag, "expected #btnAdminRefresh button in admin.html");
  assert.doesNotMatch(refreshTag, /\baria-label=/, `#btnAdminRefresh should not hardcode aria-label: ${refreshTag}`);

  // #adminAuthError and #renameError must declare role="alert"
  assert.match(adminHtml, /<div\b[^>]*id="adminAuthError"[^>]*role="alert"/);
  assert.match(adminHtml, /<div\b[^>]*id="renameError"[^>]*role="alert"/);
}

// 2. Runtime DOM behavior checks for admin.js
function createAdminHarness({ fetchImpl, initialKey = "admin-test-key-123456" } = {}) {
  const elements = new Map();
  const docListeners = new Map();
  const announcements = [];
  const timers = [];
  let nextTimerId = 1;

  class MockElement {
    constructor(id, tagName = "div") {
      this.id = id;
      this.tagName = tagName.toUpperCase();
      this._attrs = new Map();
      this._classes = new Set();
      this._listeners = new Map();
      this.children = [];
      this.value = "";
      this.checked = false;
      this.disabled = false;
      this.open = false;
      this.textContent = "";
      this._innerHTML = "";
      this.focused = 0;
      this.selected = 0;
      this.dataset = {};
    }

    get innerHTML() {
      return this._innerHTML;
    }
    set innerHTML(val) {
      this._innerHTML = String(val);
    }

    get className() {
      return Array.from(this._classes).join(" ");
    }
    set className(val) {
      this._classes = new Set(String(val || "").split(/\s+/).filter(Boolean));
    }

    get classList() {
      return {
        add: (...names) => names.forEach(n => n && this._classes.add(n)),
        remove: (...names) => names.forEach(n => this._classes.delete(n)),
        contains: name => this._classes.has(name),
      };
    }

    setAttribute(name, value) {
      this._attrs.set(name, String(value));
    }
    getAttribute(name) {
      return this._attrs.has(name) ? this._attrs.get(name) : null;
    }
    hasAttribute(name) {
      return this._attrs.has(name);
    }
    removeAttribute(name) {
      this._attrs.delete(name);
    }

    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }

    async dispatch(type, event = {}) {
      const fns = this._listeners.get(type) || [];
      for (const fn of fns) {
        await fn({ preventDefault() {}, target: this, ...event });
      }
    }

    querySelector(sel) {
      if (sel === "span" && this._spanChild) return this._spanChild;
      return null;
    }

    querySelectorAll() {
      return [];
    }

    closest() {
      return null;
    }

    contains() {
      return false;
    }

    focus() {
      this.focused += 1;
      document.activeElement = this;
    }

    select() {
      this.selected += 1;
    }
  }

  const getOrCreate = (id, tag = "div") => {
    if (!elements.has(id)) {
      elements.set(id, new MockElement(id, tag));
    }
    return elements.get(id);
  };

  // Pre-populate key elements referenced by admin.js
  for (const [id, tag] of [
    ["adminAuthGate", "section"],
    ["adminLoadingState", "section"],
    ["adminLoadError", "section"],
    ["adminLoadErrorMsg", "div"],
    ["adminDashboard", "div"],
    ["adminAuthError", "div"],
    ["adminKeyInput", "input"],
    ["btnAdminLogin", "button"],
    ["btnAdminRefresh", "button"],
    ["btnAdminRetry", "button"],
    ["btnAdminBackToLogin", "button"],
    ["btnCreateOne", "button"],
    ["btnBatchCreate", "button"],
    ["admQuota", "strong"],
    ["admPending", "strong"],
    ["admAiEnabled", "strong"],
    ["admAiUsage", "strong"],
    ["admAiTokens", "span"],
    ["remainingSlotsText", "span"],
    ["batchCountInput", "input"],
    ["pendingSection", "section"],
    ["pendingBadge", "span"],
    ["pendingList", "div"],
    ["accountsTbody", "tbody"],
    ["activityList", "div"],
    ["filterMemberSelect", "select"],
    ["filterActionSelect", "select"],
    ["createdModal", "dialog"],
    ["renameModal", "dialog"],
    ["renameLabelInput", "input"],
    ["renameError", "div"],
    ["btnSaveRename", "button"],
    ["btnCancelRename", "button"],
    ["btnCloseRenameModal", "button"],
    ["btnCloseCreatedModal", "button"],
    ["btnDoneCreatedModal", "button"],
    ["btnCopyCreatedKeys", "button"],
    ["createdKeysOutput", "textarea"],
    ["renameForm", "form"],
    ["adminToast", "div"],
    ["main-content", "main"],
  ]) {
    getOrCreate(id, tag);
  }

  const refreshBtn = getOrCreate("btnAdminRefresh", "button");
  const refreshSpan = new MockElement("", "span");
  refreshSpan.textContent = "刷新数据";
  refreshBtn._spanChild = refreshSpan;

  const renameError = getOrCreate("renameError", "div");
  renameError.classList.add("hidden");
  const authError = getOrCreate("adminAuthError", "div");
  authError.classList.add("hidden");
  const dashboard = getOrCreate("adminDashboard", "div");
  dashboard.classList.add("hidden");

  const document = {
    activeElement: null,
    getElementById(id) {
      return getOrCreate(id);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
  };

  const storage = new Map();
  if (initialKey) storage.set("medical_quiz_shared_sync_key_v1", initialKey);

  const windowObj = {
    document,
    QuizCourses: { biochem: { shortName: "生化" } },
    LiveAnnouncer: {
      announce(msg, priority) {
        announcements.push({ msg, priority });
      },
    },
    FocusManager: {
      openModalDialog(dialog, _trigger, initialFocus) {
        dialog.open = true;
        initialFocus?.focus();
      },
      closeModalDialog(dialog) {
        if (!dialog.open) return;
        dialog.open = false;
        dialog.dispatch("close");
      },
      captureFocus() {
        const fn = () => {};
        fn.cancel = () => {};
        return fn;
      },
    },
    confirm: () => true,
  };

  const sandbox = {
    window: windowObj,
    document,
    localStorage: {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    navigator: {},
    fetch: fetchImpl,
    URLSearchParams,
    Map,
    Set,
    Date,
    Promise,
    setTimeout(fn, ms) {
      const id = nextTimerId++;
      if (ms <= 400) {
        // Resolve short animation delays promptly in tests
        Promise.resolve().then(fn);
      } else {
        timers.push({ id, fn, ms, cleared: false });
      }
      return id;
    },
    clearTimeout(id) {
      const t = timers.find(item => item.id === id);
      if (t) t.cleared = true;
    },
  };

  const vmContext = vm.createContext(sandbox);
  vm.runInContext(utilsJs, vmContext, { filename: "utils.js" });
  vm.runInContext(adminJs, vmContext, { filename: "admin.js" });

  return {
    elements,
    get: id => getOrCreate(id),
    refreshSpan,
    announcements,
    flushTimers() {
      for (const t of timers) {
        if (!t.cleared) {
          t.cleared = true;
          t.fn();
        }
      }
    },
  };
}

const sampleAccounts = [
  {
    keyHash: "hash-admin",
    label: "管理员",
    keyHint: "主口令",
    status: "active",
    isAdmin: true,
    syncEnabled: true,
    aiEnabled: true,
    aiDailyLimit: null,
    todayAiCount: 2,
    aiRequestsTotal: 10,
    aiTokensTotal: 1200,
    lastSeenAt: Date.now(),
  },
  {
    keyHash: "hash-active",
    label: '小明 "A" <test>',
    keyHint: "ab****cd",
    status: "active",
    isAdmin: false,
    syncEnabled: true,
    aiEnabled: false,
    aiDailyLimit: 20,
    todayAiCount: 1,
    aiRequestsTotal: 5,
    aiTokensTotal: 500,
    lastSeenAt: Date.now(),
  },
  {
    keyHash: "hash-disabled",
    label: "小红",
    keyHint: "ef****gh",
    status: "disabled",
    isAdmin: false,
    syncEnabled: false,
    aiEnabled: false,
    aiDailyLimit: null,
    todayAiCount: 0,
    aiRequestsTotal: 0,
    aiTokensTotal: 0,
    lastSeenAt: 0,
  },
  {
    keyHash: "hash-pending",
    label: '待审 "B" & C',
    keyHint: "ij****kl",
    status: "pending",
    isAdmin: false,
    syncEnabled: false,
    aiEnabled: false,
    aiDailyLimit: null,
    todayAiCount: 0,
    aiRequestsTotal: 0,
    aiTokensTotal: 0,
    createdAt: Date.now(),
    lastSeenAt: 0,
  },
];

// 3. Test member-scoped ARIA labels, escaping, rename error bindings, and refresh busy/live text
{
  let patchShouldFail = false;
  let releaseRefresh = null;

  const harness = createAdminHarness({
    fetchImpl: async (url, opts = {}) => {
      if (opts.method === "PATCH") {
        if (patchShouldFail) {
          return { ok: false, status: 500, json: async () => ({ error: "服务器错误" }) };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }
      if (releaseRefresh) {
        await new Promise(r => {
          const prev = releaseRefresh;
          releaseRefresh = () => {
            r();
            prev();
          };
        });
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          summary: { memberCount: 3, memberLimit: 10, pendingCount: 1, aiEnabledCount: 1, totalAiRequests: 15, totalAiTokens: 1700, remainingSlots: 7 },
          accounts: sampleAccounts,
          activities: [],
        }),
      };
    },
  });

  // Wait for initial loadDashboard() microtasks
  await new Promise(r => setImmediate(r));

  // Verify pending buttons have escaped member-scoped aria-label
  const pendingHtml = harness.get("pendingList").innerHTML;
  const escapedPendingLabel = "待审 &quot;B&quot; &amp; C";
  assert.ok(
    pendingHtml.includes(`data-approve-sync="hash-pending" aria-label="批准（仅同步） ${escapedPendingLabel}"`),
    `missing/incorrect approve-sync aria-label:\n${pendingHtml}`
  );
  assert.ok(
    pendingHtml.includes(`data-approve-all="hash-pending" aria-label="批准 + 开 Gemini ${escapedPendingLabel}"`),
    `missing/incorrect approve-all aria-label:\n${pendingHtml}`
  );
  assert.ok(
    pendingHtml.includes(`data-reject="hash-pending" aria-label="拒绝删除 ${escapedPendingLabel}"`),
    `missing/incorrect reject aria-label:\n${pendingHtml}`
  );

  // Verify member row buttons have escaped member-scoped aria-label
  const tbodyHtml = harness.get("accountsTbody").innerHTML;
  const escapedActiveLabel = "小明 &quot;A&quot; &lt;test&gt;";
  assert.ok(
    tbodyHtml.includes(`data-rename="hash-active" title="点击修改备注名" aria-label="修改 ${escapedActiveLabel} 备注名"`),
    `missing/incorrect rename aria-label:\n${tbodyHtml}`
  );
  assert.ok(
    tbodyHtml.includes(`data-toggle-status="hash-active" data-next-status="disabled" aria-label="停用 ${escapedActiveLabel}"`),
    `missing/incorrect disable status aria-label:\n${tbodyHtml}`
  );
  assert.ok(
    tbodyHtml.includes(`data-delete="hash-active" aria-label="删除 ${escapedActiveLabel}"`),
    `missing/incorrect delete aria-label:\n${tbodyHtml}`
  );
  assert.ok(
    tbodyHtml.includes(`data-toggle-status="hash-disabled" data-next-status="active" aria-label="启用 小红"`),
    `missing/incorrect enable status aria-label:\n${tbodyHtml}`
  );
  assert.ok(
    tbodyHtml.includes(`data-rename="hash-admin" title="点击修改备注名" aria-label="修改 管理员 备注名"`),
    `missing/incorrect admin rename aria-label:\n${tbodyHtml}`
  );

  // Verify rename modal error bindings: open -> empty submit -> error -> close -> clear
  const renameBtnStub = {
    dataset: { rename: "hash-active" },
    disabled: false,
    getAttribute: () => null,
    closest: sel => (sel === "[data-rename]" ? renameBtnStub : null),
  };
  await harness.get("accountsTbody").dispatch("click", { target: renameBtnStub });

  const renameInput = harness.get("renameLabelInput");
  const renameError = harness.get("renameError");
  assert.equal(harness.get("renameModal").open, true);
  assert.equal(renameInput.getAttribute("aria-invalid"), null);
  assert.equal(renameInput.getAttribute("aria-describedby"), null);

  // Empty submit sets aria-invalid="true" and aria-describedby="renameError"
  renameInput.value = "   ";
  await harness.get("renameForm").dispatch("submit");
  assert.equal(renameError.textContent, "备注名不能为空");
  assert.equal(renameError.classList.contains("hidden"), false);
  assert.equal(renameInput.getAttribute("aria-invalid"), "true");
  assert.equal(renameInput.getAttribute("aria-describedby"), "renameError");

  // Closing dialog clears aria-invalid and aria-describedby
  await harness.get("btnCancelRename").dispatch("click");
  assert.equal(harness.get("renameModal").open, false);
  assert.equal(renameError.textContent, "");
  assert.equal(renameError.classList.contains("hidden"), true);
  assert.equal(renameInput.getAttribute("aria-invalid"), null);
  assert.equal(renameInput.getAttribute("aria-describedby"), null);

  // Re-open, fail PATCH save -> sets aria-invalid="true" and aria-describedby="renameError"
  await harness.get("accountsTbody").dispatch("click", { target: renameBtnStub });
  patchShouldFail = true;
  renameInput.value = "新名字";
  await harness.get("renameForm").dispatch("submit");
  assert.equal(renameError.textContent, "保存失败，请重试");
  assert.equal(renameError.classList.contains("hidden"), false);
  assert.equal(renameInput.getAttribute("aria-invalid"), "true");
  assert.equal(renameInput.getAttribute("aria-describedby"), "renameError");
  // Toast error should still announce via LiveAnnouncer
  assert.ok(
    harness.announcements.some(a => a.priority === "assertive" && a.msg.includes("服务器错误")),
    `expected showToast to keep using LiveAnnouncer, got: ${JSON.stringify(harness.announcements)}`
  );

  // Resubmitting clears aria-invalid/aria-describedby before saving, and succeeds
  patchShouldFail = false;
  renameInput.value = "最终名字";
  await harness.get("renameForm").dispatch("submit");
  assert.equal(harness.get("renameModal").open, false);
  assert.equal(renameInput.getAttribute("aria-invalid"), null);
  assert.equal(renameInput.getAttribute("aria-describedby"), null);

  // Verify #btnAdminRefresh toggles aria-busy and updates live <span> text
  const refreshBtn = harness.get("btnAdminRefresh");
  let refreshDone;
  releaseRefresh = () => { refreshDone?.(); };
  const refreshPromise = refreshBtn.dispatch("click");
  // While loading
  assert.equal(refreshBtn.getAttribute("aria-busy"), "true");
  assert.equal(harness.refreshSpan.textContent, "刷新中…");
  // Release network request
  const releaseFn = releaseRefresh;
  releaseRefresh = null;
  releaseFn();
  await refreshPromise;
  assert.equal(refreshBtn.getAttribute("aria-busy"), null);
  assert.equal(harness.refreshSpan.textContent, "已刷新");
  // After reset timer
  harness.flushTimers();
  assert.equal(harness.refreshSpan.textContent, "刷新数据");
}

// 4. Test setAuthError does NOT call LiveAnnouncer.announce (avoiding duplicate alert)
{
  const harness = createAdminHarness({
    initialKey: "",
    fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ error: "口令无效" }) }),
  });

  await new Promise(r => setImmediate(r));
  harness.announcements.length = 0;

  // Trigger short passphrase error via btnAdminLogin
  harness.get("adminKeyInput").value = "123";
  await harness.get("btnAdminLogin").dispatch("click");

  const authError = harness.get("adminAuthError");
  const authInput = harness.get("adminKeyInput");
  assert.equal(authError.textContent, "请输入 6 位以上管理员主口令");
  assert.equal(authError.classList.contains("hidden"), false);
  assert.equal(authInput.getAttribute("aria-invalid"), "true");
  assert.equal(authInput.getAttribute("aria-describedby"), "adminAuthError");
  assert.equal(
    harness.announcements.length,
    0,
    `setAuthError must not call LiveAnnouncer.announce, got: ${JSON.stringify(harness.announcements)}`
  );
}

console.log("test-admin-a11y: all assertions passed");
