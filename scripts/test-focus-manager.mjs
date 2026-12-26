import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");

class MockClassList {
  constructor(initial = []) {
    this._set = new Set(initial);
  }
  add(...names) {
    names.forEach(n => this._set.add(n));
  }
  remove(...names) {
    names.forEach(n => this._set.delete(n));
  }
  toggle(name, force) {
    if (force === undefined) {
      if (this._set.has(name)) {
        this._set.delete(name);
        return false;
      }
      this._set.add(name);
      return true;
    }
    if (force) this._set.add(name);
    else this._set.delete(name);
    return Boolean(force);
  }
  contains(name) {
    return this._set.has(name);
  }
}

class MockElement {
  constructor(tagName, { id = "", classes = [], attrs = {} } = {}, doc = null) {
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.classList = new MockClassList(classes);
    this.attributes = new Map(Object.entries(attrs));
    this.children = [];
    this.parentElement = null;
    this.inert = false;
    this.hidden = false;
    this.disabled = false;
    this._doc = doc;
    this._listeners = new Map();
  }
  get tabIndex() {
    if (this.attributes.has("tabindex")) {
      const n = Number.parseInt(this.attributes.get("tabindex"), 10);
      return Number.isNaN(n) ? -1 : n;
    }
    return ["BUTTON", "A", "INPUT", "SELECT", "TEXTAREA", "SUMMARY"].includes(this.tagName) ? 0 : -1;
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  dispatchEvent(event) {
    const evt = {
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      target: this,
      ...event,
    };
    let cur = this;
    while (cur) {
      const fns = cur._listeners?.get(evt.type) || [];
      for (const fn of fns) fn(evt);
      cur = cur.parentElement;
    }
    return !evt.defaultPrevented;
  }
  get isConnected() {
    let cur = this;
    while (cur) {
      if (cur === this._doc?.body) return true;
      cur = cur.parentElement;
    }
    return false;
  }
  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  hasAttribute(name) {
    return this.attributes.has(name);
  }
  removeAttribute(name) {
    this.attributes.delete(name);
  }
  contains(other) {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }
  closest(selector) {
    let cur = this;
    while (cur) {
      if (selector === "[inert]" && cur.inert) return cur;
      if (selector === "details:not([open])") return null;
      if (selector === ".header-overflow-wrap" && cur.classList.contains("header-overflow-wrap")) return cur;
      if (selector === '[role="tab"]' && cur.getAttribute("role") === "tab") return cur;
      cur = cur.parentElement;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = node => {
      for (const child of node.children) {
        if (selector === '[role="tab"]') {
          if (child.getAttribute("role") === "tab") out.push(child);
        } else if (selector && selector.includes("button:not([disabled])")) {
          if (
            (child.tagName === "BUTTON" && !child.disabled) ||
            (child.tagName === "INPUT" && !child.disabled) ||
            (child.hasAttribute("tabindex") && child.getAttribute("tabindex") !== "-1")
          ) {
            out.push(child);
          }
        }
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector() {
    return null;
  }
  getClientRects() {
    return [{ width: 100, height: 24 }];
  }
  focus() {
    if (this._doc && !this.inert && !this.closest("[inert]")) {
      this._doc.activeElement = this;
    }
  }
}

function createFocusManagerHarness() {
  const listeners = new Map();
  const doc = {
    body: null,
    documentElement: null,
    activeElement: null,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    getElementById(id) {
      const walk = node => {
        if (!node) return null;
        if (node.id === id) return node;
        for (const child of node.children) {
          const hit = walk(child);
          if (hit) return hit;
        }
        return null;
      };
      return walk(doc.body);
    },
    querySelector(selector) {
      if (typeof selector === "string" && selector.startsWith("#")) {
        return doc.getElementById(selector.slice(1));
      }
      return null;
    },
  };
  doc.body = new MockElement("body", {}, doc);
  doc.documentElement = new MockElement("html", {}, doc);

  const win = {
    document: doc,
    HTMLElement: MockElement,
    Element: MockElement,
    Node: MockElement,
    getComputedStyle() {
      return { display: "block", visibility: "visible" };
    },
  };
  win.window = win;

  const src = fs.readFileSync(path.join(ROOT, "focus-manager.js"), "utf8");
  vm.runInNewContext(src, win, { filename: "focus-manager.js" });
  return {
    doc,
    win,
    FocusManager: win.FocusManager,
    dispatchKeydown(event) {
      const set = listeners.get("keydown");
      if (!set) return;
      for (const fn of Array.from(set)) fn(event);
    },
  };
}

// 1. Portal drawer ancestor walk & restoration
{
  const { doc, FocusManager } = createFocusManagerHarness();
  const skipLink = doc.body.appendChild(new MockElement("a", { classes: ["skip-link"] }, doc));
  const portalHeader = doc.body.appendChild(new MockElement("header", { classes: ["portal-header"] }, doc));
  const btnPortalNav = portalHeader.appendChild(new MockElement("button", { id: "btnPortalNav" }, doc));
  const portalShell = doc.body.appendChild(new MockElement("div", { id: "portalShell", classes: ["portal-shell"] }, doc));
  const portalBackdrop = portalShell.appendChild(new MockElement("div", { id: "portalDrawerBackdrop", classes: ["portal-drawer-backdrop"] }, doc));
  const portalSidebar = portalShell.appendChild(new MockElement("aside", { id: "portalSidebar", classes: ["portal-sidebar"] }, doc));
  const mainContent = portalShell.appendChild(new MockElement("main", { id: "main-content", attrs: { tabindex: "-1" } }, doc));
  const holidayFab = doc.body.appendChild(new MockElement("button", { id: "christmasSkaterToggle", classes: ["holiday-toggle-fab"] }, doc));
  const alreadyInert = doc.body.appendChild(new MockElement("div", { id: "alreadyInert" }, doc));
  alreadyInert.inert = true;

  FocusManager.setOverlayDrawerState(portalSidebar, true, { trigger: btnPortalNav, backdrop: portalBackdrop });

  assert.equal(skipLink.inert, true, "portal: .skip-link should be inert");
  assert.equal(portalHeader.inert, true, "portal: .portal-header should be inert");
  assert.equal(mainContent.inert, true, "portal: #main-content should be inert");
  assert.equal(holidayFab.inert, true, "portal: .holiday-toggle-fab should be inert");
  assert.equal(portalBackdrop.inert, false, "portal: #portalDrawerBackdrop must not be inert");
  assert.equal(portalSidebar.inert, false, "portal: #portalSidebar must not be inert");
  assert.equal(portalShell.inert, false, "portal: ancestor #portalShell must not be inert");
  assert.equal(alreadyInert.inert, true, "portal: pre-existing inert node remains inert");

  FocusManager.setOverlayDrawerState(portalSidebar, false, { restoreFocus: true });

  assert.equal(skipLink.inert, false, "portal close: .skip-link restored");
  assert.equal(portalHeader.inert, false, "portal close: .portal-header restored");
  assert.equal(mainContent.inert, false, "portal close: #main-content restored");
  assert.equal(holidayFab.inert, false, "portal close: .holiday-toggle-fab restored");
  assert.equal(alreadyInert.inert, true, "portal close: pre-existing inert node must stay inert");
  assert.equal(doc.activeElement, btnPortalNav, "portal close: focus restored to trigger");
}

// 2. Quiz workspace ancestor walk, pre-existing inert preservation & direct drawer switching
{
  const { doc, FocusManager } = createFocusManagerHarness();
  const skipLink = doc.body.appendChild(new MockElement("a", { classes: ["skip-link"] }, doc));
  const appShell = doc.body.appendChild(new MockElement("div", { id: "app", classes: ["app-shell"] }, doc));
  const topbar = appShell.appendChild(new MockElement("header", { classes: ["topbar"] }, doc));
  const workspace = appShell.appendChild(new MockElement("div", { classes: ["workspace"] }, doc));
  const backdrop = workspace.appendChild(new MockElement("div", { id: "drawerBackdrop", classes: ["drawer-backdrop"] }, doc));
  const leftSidebar = workspace.appendChild(new MockElement("aside", { id: "leftSidebar" }, doc));
  const mainStage = workspace.appendChild(new MockElement("main", { id: "main-content" }, doc));
  const rightSidebar = workspace.appendChild(new MockElement("aside", { id: "rightSidebar" }, doc));
  const aiSidebar = workspace.appendChild(new MockElement("aside", { id: "aiTutorSection" }, doc));
  const holidayFab = doc.body.appendChild(new MockElement("button", { classes: ["holiday-toggle-fab"] }, doc));

  // Simulate rightSidebar already inert before opening leftSidebar
  rightSidebar.inert = true;

  FocusManager.setOverlayDrawerState(leftSidebar, true, {});
  assert.equal(skipLink.inert, true, "quiz left: .skip-link should be inert");
  assert.equal(topbar.inert, true, "quiz left: .topbar should be inert");
  assert.equal(mainStage.inert, true, "quiz left: #main-content should be inert");
  assert.equal(aiSidebar.inert, true, "quiz left: #aiTutorSection should be inert");
  assert.equal(holidayFab.inert, true, "quiz left: .holiday-toggle-fab should be inert");
  assert.equal(backdrop.inert, false, "quiz left: #drawerBackdrop must stay interactive");
  assert.equal(leftSidebar.inert, false, "quiz left: #leftSidebar must stay interactive");

  // Direct overlapping switch: open AI tutor BEFORE closing leftSidebar
  FocusManager.setOverlayDrawerState(aiSidebar, true, {});
  assert.equal(aiSidebar.inert, false, "direct switch: #aiTutorSection becomes interactive");
  assert.equal(leftSidebar.inert, true, "direct switch: #leftSidebar becomes inert");

  // Now close leftSidebar while AI tutor remains open
  FocusManager.setOverlayDrawerState(leftSidebar, false, { restoreFocus: false });
  assert.equal(skipLink.inert, true, "direct switch: .skip-link must remain inert while AI tutor is open");
  assert.equal(topbar.inert, true, "direct switch: .topbar must remain inert while AI tutor is open");
  assert.equal(mainStage.inert, true, "direct switch: #main-content must remain inert while AI tutor is open");
  assert.equal(holidayFab.inert, true, "direct switch: .holiday-toggle-fab must remain inert while AI tutor is open");
  assert.equal(aiSidebar.inert, false, "direct switch: #aiTutorSection stays interactive");
  assert.equal(rightSidebar.inert, true, "direct switch: pre-existing inert rightSidebar stays inert");

  // Finally close AI tutor
  FocusManager.setOverlayDrawerState(aiSidebar, false, { restoreFocus: false });
  assert.equal(skipLink.inert, false, "all closed: .skip-link restored");
  assert.equal(topbar.inert, false, "all closed: .topbar restored");
  assert.equal(mainStage.inert, false, "all closed: #main-content restored");
  assert.equal(holidayFab.inert, false, "all closed: .holiday-toggle-fab restored");
  assert.equal(leftSidebar.inert, false, "all closed: #leftSidebar restored");
  assert.equal(rightSidebar.inert, true, "all closed: pre-existing inert rightSidebar must remain inert");
}

// 3. Non-modal popover lifecycle: opener tracking, Escape from descendant, IME guard, re-rendered trigger ID recovery & fallback
{
  const { doc, FocusManager, dispatchKeydown } = createFocusManagerHarness();
  const btnToolbar = doc.body.appendChild(new MockElement("button", { id: "btnTagPopover" }, doc));
  const tagList = doc.body.appendChild(new MockElement("div", { id: "qCustomTagsList" }, doc));
  const btnInline = tagList.appendChild(new MockElement("button", { id: "btnAddTagInline" }, doc));
  const popover = doc.body.appendChild(new MockElement("div", { id: "tagPopover" }, doc));
  const input = popover.appendChild(new MockElement("input", { id: "tagInput" }, doc));
  const confirmBtn = popover.appendChild(new MockElement("button", { id: "btnTagAddConfirm" }, doc));

  let closedWith = null;
  FocusManager.setPopoverState(popover, true, {
    trigger: btnInline,
    fallbackTrigger: "#btnTagPopover",
    onClose(opts) {
      closedWith = opts;
      FocusManager.setPopoverState(popover, false, opts);
    },
  });

  // Focus descendant button inside popover
  confirmBtn.focus();
  assert.equal(doc.activeElement, confirmBtn);

  // IME composition Escape should be ignored
  let prevented = false;
  dispatchKeydown({
    key: "Escape",
    isComposing: true,
    defaultPrevented: false,
    target: input,
    preventDefault() { prevented = true; },
    stopPropagation() {},
  });
  assert.equal(prevented, false, "popover: Escape during IME composition must be ignored");
  assert.equal(closedWith, null, "popover: must stay open during IME Escape");

  // Simulate re-render replacing btnInline with a fresh button of the same id
  tagList.children = [];
  btnInline.parentElement = null;
  const btnInlineNew = tagList.appendChild(new MockElement("button", { id: "btnAddTagInline" }, doc));

  // Press Escape from confirmBtn -> should close and restore focus to re-rendered #btnAddTagInline
  dispatchKeydown({
    key: "Escape",
    isComposing: false,
    defaultPrevented: false,
    target: confirmBtn,
    preventDefault() { prevented = true; },
    stopPropagation() {},
  });
  assert.equal(prevented, true, "popover: Escape inside popover should preventDefault");
  assert.equal(closedWith?.restoreFocus, true, "popover: onClose should receive restoreFocus: true");
  assert.equal(doc.activeElement, btnInlineNew, "popover: focus restored to re-rendered #btnAddTagInline");

  // Re-open from btnInlineNew, then remove #btnAddTagInline completely (10-tag cap) -> should fall back to #btnTagPopover
  FocusManager.setPopoverState(popover, true, {
    trigger: btnInlineNew,
    fallbackTrigger: "#btnTagPopover",
    onClose(opts) {
      FocusManager.setPopoverState(popover, false, opts);
    },
  });
  input.focus();
  tagList.children = [];
  btnInlineNew.parentElement = null;
  dispatchKeydown({
    key: "Escape",
    isComposing: false,
    defaultPrevented: false,
    target: input,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(doc.activeElement, btnToolbar, "popover: focus falls back to #btnTagPopover when opener is removed");
}

// 4. getFocusableElements excludes buttons with negative tabindex
{
  const { doc, FocusManager } = createFocusManagerHarness();
  const modal = doc.body.appendChild(new MockElement("dialog", { id: "portalSyncModal" }, doc));
  const closeBtn = modal.appendChild(new MockElement("button", { id: "btnClose" }, doc));
  const activeTab = modal.appendChild(new MockElement("button", { id: "tabLogin", attrs: { role: "tab", tabindex: "0" } }, doc));
  const inactiveTab = modal.appendChild(new MockElement("button", { id: "tabApply", attrs: { role: "tab", tabindex: "-1" } }, doc));
  const input = modal.appendChild(new MockElement("input", { id: "keyInput" }, doc));

  const focusables = FocusManager.getFocusableElements(modal);
  assert.deepEqual(
    [...focusables.map(el => el.id)],
    ["btnClose", "tabLogin", "keyInput"],
    "getFocusableElements must skip buttons with tabindex=-1",
  );
  assert.ok(!focusables.includes(inactiveTab));
  assert.ok(focusables.includes(closeBtn) && focusables.includes(activeTab) && focusables.includes(input));
}

// 5. FocusManager.initTablist single-panel mode, wrapping arrows, Home/End, and WeakMap duplicate guard
{
  const { doc, FocusManager } = createFocusManagerHarness();
  const tablist = doc.body.appendChild(new MockElement("div", { attrs: { role: "tablist" } }, doc));
  const t1 = tablist.appendChild(new MockElement("button", { id: "tab-1", attrs: { role: "tab", "aria-selected": "true" } }, doc));
  const t2 = tablist.appendChild(new MockElement("button", { id: "tab-2", attrs: { role: "tab", "aria-selected": "false" } }, doc));
  const t3 = tablist.appendChild(new MockElement("button", { id: "tab-3", attrs: { role: "tab", "aria-selected": "false" } }, doc));
  const panel = doc.body.appendChild(new MockElement("div", { id: "shared-panel", attrs: { role: "tabpanel" } }, doc));

  const selectedEvents = [];
  const ctrl1 = FocusManager.initTablist(tablist, {
    panel,
    activeClass: "active",
    onSelect(tab, info) {
      selectedEvents.push({ id: tab.id, source: info.source, index: info.index });
    },
  });
  const ctrl2 = FocusManager.initTablist(tablist, {
    panel,
    onSelect() {
      throw new Error("duplicate initTablist must be ignored");
    },
  });
  assert.equal(ctrl1, ctrl2, "duplicate initTablist on same element must return existing controller");

  // Initial sync
  assert.equal(t1.getAttribute("tabindex"), "0");
  assert.equal(t2.getAttribute("tabindex"), "-1");
  assert.equal(t3.getAttribute("tabindex"), "-1");
  assert.equal(panel.getAttribute("aria-labelledby"), "tab-1");

  // ArrowRight from tab-1 -> tab-2
  t1.focus();
  t1.dispatchEvent({ type: "keydown", key: "ArrowRight" });
  assert.equal(doc.activeElement, t2);
  assert.equal(t2.getAttribute("aria-selected"), "true");
  assert.equal(t2.getAttribute("tabindex"), "0");
  assert.equal(t1.getAttribute("tabindex"), "-1");
  assert.equal(panel.getAttribute("aria-labelledby"), "tab-2");

  // End -> tab-3
  t2.dispatchEvent({ type: "keydown", key: "End" });
  assert.equal(doc.activeElement, t3);
  assert.equal(panel.getAttribute("aria-labelledby"), "tab-3");

  // ArrowRight wrap -> tab-1
  t3.dispatchEvent({ type: "keydown", key: "ArrowRight" });
  assert.equal(doc.activeElement, t1);
  assert.equal(panel.getAttribute("aria-labelledby"), "tab-1");

  // ArrowLeft wrap -> tab-3
  t1.dispatchEvent({ type: "keydown", key: "ArrowLeft" });
  assert.equal(doc.activeElement, t3);
  assert.equal(panel.getAttribute("aria-labelledby"), "tab-3");

  // Home -> tab-1
  t3.dispatchEvent({ type: "keydown", key: "Home" });
  assert.equal(doc.activeElement, t1);
  assert.equal(panel.getAttribute("aria-labelledby"), "tab-1");

  assert.deepEqual(
    selectedEvents,
    [
      { id: "tab-2", source: "keyboard", index: 1 },
      { id: "tab-3", source: "keyboard", index: 2 },
      { id: "tab-1", source: "keyboard", index: 0 },
      { id: "tab-3", source: "keyboard", index: 2 },
      { id: "tab-1", source: "keyboard", index: 0 },
    ],
  );
}

// 6. FocusManager.initTablist multi-panel mode & click/setActiveTab sync
{
  const { doc, FocusManager } = createFocusManagerHarness();
  const tablist = doc.body.appendChild(new MockElement("div", { attrs: { role: "tablist" } }, doc));
  const loginTab = tablist.appendChild(new MockElement("button", {
    id: "tabSyncLogin",
    attrs: { role: "tab", "aria-selected": "true", "aria-controls": "syncTabLoginPanel", tabindex: "0" },
  }, doc));
  const applyTab = tablist.appendChild(new MockElement("button", {
    id: "tabSyncApply",
    attrs: { role: "tab", "aria-selected": "false", "aria-controls": "syncTabApplyPanel", tabindex: "-1" },
  }, doc));
  const loginPanel = doc.body.appendChild(new MockElement("div", {
    id: "syncTabLoginPanel",
    attrs: { role: "tabpanel", "aria-labelledby": "tabSyncLogin" },
  }, doc));
  const applyPanel = doc.body.appendChild(new MockElement("div", {
    id: "syncTabApplyPanel",
    classes: ["hidden"],
    attrs: { role: "tabpanel", "aria-labelledby": "tabSyncApply" },
  }, doc));

  const sources = [];
  const ctrl = FocusManager.initTablist(tablist, {
    onSelect(tab, info) {
      sources.push(`${tab.id}:${info.source}`);
    },
  });

  loginTab.focus();
  loginTab.dispatchEvent({ type: "keydown", key: "ArrowRight" });
  assert.equal(doc.activeElement, applyTab);
  assert.equal(applyTab.getAttribute("tabindex"), "0");
  assert.equal(loginTab.getAttribute("tabindex"), "-1");
  assert.equal(loginPanel.classList.contains("hidden"), true);
  assert.equal(applyPanel.classList.contains("hidden"), false);

  // Programmatic reset via setActiveTab
  ctrl.setActiveTab(loginTab);
  assert.equal(loginTab.getAttribute("tabindex"), "0");
  assert.equal(applyTab.getAttribute("tabindex"), "-1");
  assert.equal(loginPanel.classList.contains("hidden"), false);
  assert.equal(applyPanel.classList.contains("hidden"), true);

  // Pointer click triggers onSelect with source="click"
  applyTab.dispatchEvent({ type: "click" });
  assert.equal(applyTab.getAttribute("tabindex"), "0");
  assert.equal(loginTab.getAttribute("tabindex"), "-1");
  assert.deepEqual(sources, ["tabSyncApply:keyboard", "tabSyncApply:click"]);
}

console.log("OK: FocusManager ancestor inert walk, backdrop exclusion, pre-existing inert preservation, direct drawer switching, non-modal popover lifecycle, negative-tabindex filtering, and initTablist");
