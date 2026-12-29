(function () {
  "use strict";

  const FOCUSABLE_SELECTOR = [
    "a[href]",
    "area[href]",
    "button:not([disabled])",
    "input:not([disabled]):not([type='hidden'])",
    "select:not([disabled])",
    "textarea:not([disabled])",
    "summary",
    "iframe",
    "[tabindex]:not([tabindex='-1'])",
    "[contenteditable='true']",
  ].join(", ");

  const dialogStates = new WeakMap();
  const drawerStates = new WeakMap();
  const popoverStates = new WeakMap();
  const inertOwners = new WeakMap();
  const tablistStates = new WeakMap();

  function isActiveBackdrop(node, explicitBackdrop) {
    if (!node) return false;
    if (explicitBackdrop && node === explicitBackdrop) return true;
    if (node.id === "drawerBackdrop" || node.id === "portalDrawerBackdrop") return true;
    if (node.classList && (node.classList.contains("drawer-backdrop") || node.classList.contains("portal-drawer-backdrop"))) {
      return true;
    }
    return false;
  }

  function isElementVisible(el) {
    if (!(el instanceof HTMLElement)) return false;
    if (el.hidden || el.inert || el.closest("[inert]")) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    return el.getClientRects().length > 0;
  }

  function isFocusableElement(el) {
    if (!(el instanceof HTMLElement)) return false;
    if (el.disabled) return false;
    if (typeof el.tabIndex === "number" && el.tabIndex < 0) return false;
    const tabindexAttr = el.getAttribute("tabindex");
    if (tabindexAttr !== null) {
      const parsed = Number.parseInt(tabindexAttr, 10);
      if (!Number.isNaN(parsed) && parsed < 0) return false;
    }
    const closedDetails = el.closest("details:not([open])");
    if (closedDetails && el.tagName !== "SUMMARY") return false;
    return isElementVisible(el);
  }

  function findFirstFocusable(candidates) {
    for (let i = 0; i < candidates.length; i++) {
      if (isFocusableElement(candidates[i])) return candidates[i];
    }
    return null;
  }

  function findLastFocusable(candidates) {
    for (let i = candidates.length - 1; i >= 0; i--) {
      if (isFocusableElement(candidates[i])) return candidates[i];
    }
    return null;
  }

  function getFirstFocusableElement(container) {
    if (!container) return null;
    return findFirstFocusable(container.querySelectorAll(FOCUSABLE_SELECTOR));
  }

  function getLastFocusableElement(container) {
    if (!container) return null;
    return findLastFocusable(container.querySelectorAll(FOCUSABLE_SELECTOR));
  }

  function getFocusableIndexOf(container, targetEl) {
    if (!container || !targetEl || targetEl === container) return -1;
    if (typeof targetEl.matches === "function" && !targetEl.matches(FOCUSABLE_SELECTOR)) {
      return -1;
    }
    const candidates = container.querySelectorAll(FOCUSABLE_SELECTOR);
    let visibleIndex = 0;
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (!isFocusableElement(el)) {
        if (el === targetEl) return -1;
        continue;
      }
      if (el === targetEl) return visibleIndex;
      visibleIndex++;
    }
    return -1;
  }

  function getFocusableAtBoundedIndex(container, index) {
    if (!container) return { target: null, first: null };
    const boundedIndex = index > 0 ? index : 0;
    const candidates = container.querySelectorAll(FOCUSABLE_SELECTOR);
    let visibleCount = 0;
    let first = null;
    let last = null;
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (!isFocusableElement(el)) continue;
      if (!first) first = el;
      last = el;
      if (visibleCount === boundedIndex) {
        return { target: el, first };
      }
      visibleCount++;
    }
    return { target: last, first };
  }

  function getFocusableElements(container) {
    if (!container) return [];
    return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(isFocusableElement);
  }

  function resolveElement(target, container) {
    if (!target) return null;
    if (typeof target === "function") return resolveElement(target(), container);
    if (typeof target === "string") return container ? container.querySelector(target) : document.querySelector(target);
    return target instanceof HTMLElement ? target : null;
  }

  const STABLE_DATA_ATTRS = [
    "data-chapter",
    "data-part-toggle",
    "data-source-mode",
    "data-exam-ch",
    "data-exam-type",
    "data-size",
    "data-ch-tag-oos",
    "data-ch-tag-poop",
    "data-weak-ch",
    "data-home-ch",
    "data-retake-exam",
    "data-course-id",
    "data-crumb-path",
    "data-dir-path",
    "data-approve-sync",
    "data-approve-all",
    "data-reject",
    "data-rename",
    "data-toggle-sync",
    "data-toggle-ai",
    "data-limit-input",
    "data-toggle-status",
    "data-delete",
    "data-key-hash",
  ];

  const TRANSIENT_DATA_ATTRS = new Set([
    "data-next-status",
    "data-state",
    "data-loading",
  ]);

  const ROW_ITEM_SELECTOR = "tr, .admin-pending-item, li";

  function focusSafely(el, options) {
    if (!(el instanceof HTMLElement)) return false;
    if (!el.isConnected || el.disabled || !isElementVisible(el)) return false;
    const allowTabindexFallback = Boolean(options && options.allowTabindexFallback);
    if (allowTabindexFallback && !el.matches(FOCUSABLE_SELECTOR) && !el.hasAttribute("tabindex")) {
      el.setAttribute("tabindex", "-1");
    }
    el.focus({ preventScroll: true });
    return document.activeElement === el;
  }

  function findByAttribute(container, attrName, attrValue, tagName) {
    if (!container || !attrName) return null;
    const candidates = container.querySelectorAll(`[${attrName}]`);
    let fallbackMatch = null;
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (el.getAttribute(attrName) === attrValue) {
        if (!tagName || el.tagName === tagName) return el;
        if (!fallbackMatch) fallbackMatch = el;
      }
    }
    return fallbackMatch;
  }

  function extractDefaultKey(el, container) {
    if (!(el instanceof HTMLElement)) return null;
    if (el.id) {
      return { type: "id", value: el.id };
    }
    for (let i = 0; i < STABLE_DATA_ATTRS.length; i++) {
      const attr = STABLE_DATA_ATTRS[i];
      if (el.hasAttribute(attr)) {
        return {
          type: "attr",
          attr,
          value: el.getAttribute(attr),
          tagName: el.tagName,
        };
      }
    }
    if (el.attributes) {
      for (let i = 0; i < el.attributes.length; i++) {
        const name = el.attributes[i].name;
        if (name.startsWith("data-") && !TRANSIENT_DATA_ATTRS.has(name)) {
          return {
            type: "attr",
            attr: name,
            value: el.attributes[i].value,
            tagName: el.tagName,
          };
        }
      }
    }
    const row = el.closest(ROW_ITEM_SELECTOR);
    if (row && container && container.contains(row) && row.hasAttribute("data-key-hash")) {
      const indexInRow = getFocusableIndexOf(row, el);
      return {
        type: "row-hash",
        value: row.getAttribute("data-key-hash"),
        indexInRow: indexInRow >= 0 ? indexInRow : 0,
      };
    }
    return null;
  }

  function resolveKeyDescriptor(descriptor, container) {
    if (!descriptor || !container) return null;
    if (typeof descriptor === "function") {
      return resolveElement(descriptor(container), container);
    }
    if (typeof descriptor === "string") {
      return resolveElement(descriptor, container);
    }
    if (descriptor instanceof HTMLElement) {
      return descriptor;
    }
    if (typeof descriptor === "object") {
      if (typeof descriptor.find === "function") {
        const found = resolveElement(descriptor.find(container), container);
        if (found) return found;
      }
      if (typeof descriptor.selector === "string") {
        const found = resolveElement(descriptor.selector, container);
        if (found) return found;
      }
      if (descriptor.type === "id") {
        const byId = document.getElementById(descriptor.value);
        if (byId && (byId === container || container.contains(byId))) return byId;
        return findByAttribute(container, "id", descriptor.value);
      }
      if (descriptor.type === "attr") {
        return findByAttribute(container, descriptor.attr, descriptor.value, descriptor.tagName);
      }
      if (descriptor.type === "row-hash") {
        const row = findByAttribute(container, "data-key-hash", descriptor.value);
        if (row) {
          const { target } = getFocusableAtBoundedIndex(row, descriptor.indexInRow || 0);
          if (target) return target;
        }
      }
    }
    return null;
  }

  function tryFocusCandidates(candidates, container, info) {
    if (!candidates) return false;
    const list = Array.isArray(candidates) ? candidates : [candidates];
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const target = typeof item === "function"
        ? resolveElement(item(container, info), container)
        : resolveElement(item, container);
      if (target && focusSafely(target, { allowTabindexFallback: true })) {
        return true;
      }
    }
    return false;
  }

  function captureFocus(container, options) {
    const noop = () => false;
    noop.wasInside = false;
    noop.cancel = () => {};
    if (!(container instanceof HTMLElement)) return noop;

    const opts = typeof options === "function" ? { resolveKey: options } : (options || {});
    const activeEl = opts.activeElement instanceof HTMLElement
      ? opts.activeElement
      : (document.activeElement instanceof HTMLElement ? document.activeElement : null);

    const wasInside = Boolean(activeEl && (activeEl === container || container.contains(activeEl)));
    if (!wasInside) return noop;

    const customKey = typeof opts.resolveKey === "function"
      ? opts.resolveKey(activeEl, container)
      : null;
    const defaultKey = extractDefaultKey(activeEl, container);

    let rowSelector = null;
    let rowIndex = -1;
    let controlAttr = defaultKey && defaultKey.type === "attr" ? defaultKey.attr : null;
    const activeRow = activeEl.closest(ROW_ITEM_SELECTOR);
    if (activeRow && activeRow !== container && container.contains(activeRow)) {
      if (activeRow.tagName === "TR") rowSelector = "tr";
      else if (activeRow.classList.contains("admin-pending-item")) rowSelector = ".admin-pending-item";
      else if (activeRow.tagName === "LI") rowSelector = "li";
      if (rowSelector) {
        const rowsBefore = Array.from(container.querySelectorAll(rowSelector));
        rowIndex = rowsBefore.indexOf(activeRow);
      }
    }

    const activeIndex = (customKey || defaultKey || rowIndex >= 0)
      ? -1
      : getFocusableIndexOf(container, activeEl);

    let userMovedFocus = false;
    let cleanedUp = false;
    const trackFocusOut = opts.trackFocusOut !== false;
    const onFocusIn = event => {
      if (event.target instanceof HTMLElement && event.target !== activeEl) {
        userMovedFocus = true;
      }
    };
    if (trackFocusOut) {
      document.addEventListener("focusin", onFocusIn, true);
    }

    const cancel = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      if (trackFocusOut) {
        document.removeEventListener("focusin", onFocusIn, true);
      }
    };

    const info = {
      activeEl,
      key: customKey || defaultKey,
      activeIndex,
      rowIndex,
      rowSelector,
      controlAttr,
    };

    const restore = restoreOptions => {
      cancel();
      if (!container.isConnected) return false;

      if (activeEl.isConnected && document.activeElement === activeEl) {
        return true;
      }

      const rOpts = restoreOptions || {};
      const force = Boolean(rOpts.force || opts.force);
      const current = document.activeElement;
      const focusLostToDocument = !current || current === document.body || current === document.documentElement;
      const focusStillInside = current instanceof Node && (current === container || container.contains(current));

      if (!force) {
        if (trackFocusOut && userMovedFocus && !focusLostToDocument) {
          return false;
        }
        if (!focusLostToDocument && !focusStillInside) {
          return false;
        }
      }

      const preferFallbackFirst = Boolean(rOpts.preferFallbackFirst || opts.preferFallbackFirst);

      // 1. Exact match via custom key or default stable key
      const matched = resolveKeyDescriptor(customKey, container)
        || resolveKeyDescriptor(defaultKey, container);
      if (matched && focusSafely(matched)) return true;

      const tryCustomFallbacks = () => {
        if (tryFocusCandidates(rOpts.fallback, container, info)) return true;
        if (customKey && typeof customKey === "object" && tryFocusCandidates(customKey.fallback, container, info)) {
          return true;
        }
        if (tryFocusCandidates(opts.fallback, container, info)) return true;
        return false;
      };

      // 2. If caller prefers custom fallbacks before sibling row matching (e.g. folder navigation)
      if (preferFallbackFirst && tryCustomFallbacks()) return true;

      // 3. Next sibling row/item in container
      if (rowSelector && rowIndex >= 0) {
        const rows = container.querySelectorAll(rowSelector);
        let visibleRowCount = 0;
        let nextRow = null;
        for (let i = 0; i < rows.length; i++) {
          if (!isElementVisible(rows[i])) continue;
          nextRow = rows[i];
          if (visibleRowCount === rowIndex) break;
          visibleRowCount++;
        }
        if (nextRow) {
          if (controlAttr) {
            const sameControl = nextRow.querySelector(`[${controlAttr}]`);
            if (sameControl && focusSafely(sameControl)) return true;
          }
          const firstRowFocusable = getFirstFocusableElement(nextRow);
          if (firstRowFocusable && focusSafely(firstRowFocusable)) return true;
        }
      }

      // 4. Custom fallbacks (from restoreOptions, customKey.fallback, or capture options)
      if (!preferFallbackFirst && tryCustomFallbacks()) return true;

      // 4. Next sibling focusable or first focusable in container
      const { target, first } = getFocusableAtBoundedIndex(container, activeIndex);
      if (target && focusSafely(target)) return true;
      if (first && first !== target && focusSafely(first)) return true;

      // 5. Fallback to container itself with tabindex="-1"
      return focusSafely(container, { allowTabindexFallback: true });
    };

    restore.wasInside = true;
    restore.key = customKey || defaultKey;
    restore.cancel = cancel;
    return restore;
  }

  function preserveFocus(container, renderFn, options) {
    if (typeof renderFn !== "function") return undefined;
    const restore = captureFocus(container, options);
    const result = renderFn();
    restore();
    return result;
  }

  function focusInitialTarget(container, initialFocus) {
    const preferred = resolveElement(initialFocus, container);
    if (preferred && focusSafely(preferred)) return;
    const first = getFirstFocusableElement(container);
    if (first && focusSafely(first)) return;
    if (!container.hasAttribute("tabindex")) {
      container.setAttribute("tabindex", "-1");
    }
    container.focus({ preventScroll: true });
  }

  function trapTabWithin(container, event) {
    if (!container || event.key !== "Tab") return;
    const candidates = container.querySelectorAll(FOCUSABLE_SELECTOR);
    const active = document.activeElement;

    const focusContainerFallback = () => {
      event.preventDefault();
      if (!container.hasAttribute("tabindex")) container.setAttribute("tabindex", "-1");
      container.focus({ preventScroll: true });
    };

    if (!container.contains(active)) {
      const target = event.shiftKey
        ? findLastFocusable(candidates)
        : findFirstFocusable(candidates);
      if (!target) {
        focusContainerFallback();
        return;
      }
      event.preventDefault();
      target.focus({ preventScroll: true });
      return;
    }

    if (event.shiftKey) {
      if (active === container) {
        const last = findLastFocusable(candidates);
        if (!last) {
          focusContainerFallback();
          return;
        }
        event.preventDefault();
        last.focus({ preventScroll: true });
        return;
      }
      const first = findFirstFocusable(candidates);
      if (!first) {
        focusContainerFallback();
        return;
      }
      if (active === first) {
        const last = findLastFocusable(candidates);
        event.preventDefault();
        (last || first).focus({ preventScroll: true });
      }
      return;
    }

    const last = findLastFocusable(candidates);
    if (!last) {
      focusContainerFallback();
      return;
    }
    if (active === last) {
      const first = findFirstFocusable(candidates);
      event.preventDefault();
      (first || last).focus({ preventScroll: true });
    }
  }

  function restoreTriggerFocus(trigger) {
    const el = resolveElement(trigger);
    if (!el || el === document.body || el === document.documentElement) return;
    if (focusSafely(el)) return;
    const overflowWrap = el.closest(".header-overflow-wrap");
    if (overflowWrap) {
      const overflowBtn = overflowWrap.querySelector(".header-overflow-btn");
      if (overflowBtn) focusSafely(overflowBtn);
    }
  }

  function openModalDialog(dialog, trigger, initialFocus) {
    if (!dialog) return;
    let state = dialogStates.get(dialog);
    if (!state) {
      state = { trigger: null, bound: false };
      dialogStates.set(dialog, state);
    }

    if (!dialog.open) {
      const resolvedTrigger = resolveElement(trigger)
        || (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      state.trigger = resolvedTrigger;
    } else if (trigger) {
      const resolvedTrigger = resolveElement(trigger);
      if (resolvedTrigger && !dialog.contains(resolvedTrigger)) {
        state.trigger = resolvedTrigger;
      }
    }

    if (!state.bound) {
      state.bound = true;
      dialog.addEventListener("close", () => {
        const s = dialogStates.get(dialog);
        const returnTo = s ? s.trigger : null;
        if (s) s.trigger = null;
        restoreTriggerFocus(returnTo);
      });
      dialog.addEventListener("click", event => {
        if (event.target === dialog) {
          closeModalDialog(dialog);
        }
      });
      dialog.addEventListener("keydown", event => {
        if (!dialog.open) return;
        if (event.key === "Tab") {
          trapTabWithin(dialog, event);
        }
      });
    }

    if (!dialog.open) {
      dialog.showModal();
    }
    focusInitialTarget(dialog, initialFocus);
  }

  function closeModalDialog(dialog) {
    if (!dialog || !dialog.open) return;
    dialog.close();
  }

  function setOverlayDrawerState(drawerEl, isOpen, options) {
    if (!drawerEl) return;
    const opts = options || {};
    const existing = drawerStates.get(drawerEl);

    if (isOpen) {
      if (existing && existing.open) {
        if (opts.onClose) existing.onClose = opts.onClose;
        if (opts.trigger) existing.trigger = opts.trigger;
        return;
      }

      const trigger = opts.trigger
        || (document.activeElement instanceof HTMLElement ? document.activeElement : null);

      const backdropEl = resolveElement(opts.backdrop);
      const markedInert = [];
      let current = drawerEl;
      while (current && current !== document.body) {
        const parent = current.parentElement;
        if (!parent) break;
        Array.from(parent.children).forEach(node => {
          if (node === current || isActiveBackdrop(node, backdropEl)) return;
          if (!node.inert) {
            node.inert = true;
            inertOwners.set(node, new Set([drawerEl]));
            markedInert.push(node);
          } else if (inertOwners.has(node)) {
            inertOwners.get(node).add(drawerEl);
            markedInert.push(node);
          }
        });
        current = parent;
      }

      drawerEl.inert = false;
      drawerEl.setAttribute("role", "dialog");
      drawerEl.setAttribute("aria-modal", "true");
      if (opts.label && !drawerEl.getAttribute("aria-label") && !drawerEl.getAttribute("aria-labelledby")) {
        drawerEl.setAttribute("aria-label", opts.label);
      }

      const onKeyDown = event => {
        const current = drawerStates.get(drawerEl);
        if (!current || !current.open) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          if (typeof current.onClose === "function") {
            current.onClose();
          } else {
            setOverlayDrawerState(drawerEl, false);
          }
          return;
        }
        if (event.key === "Tab") {
          trapTabWithin(drawerEl, event);
        }
      };

      const state = {
        open: true,
        trigger,
        markedInert,
        onClose: opts.onClose || null,
        onKeyDown,
      };
      drawerStates.set(drawerEl, state);
      document.addEventListener("keydown", onKeyDown, true);
      focusInitialTarget(drawerEl, opts.initialFocus);
      return;
    }

    if (!existing || !existing.open) return;
    existing.open = false;
    document.removeEventListener("keydown", existing.onKeyDown, true);
    drawerEl.removeAttribute("role");
    drawerEl.removeAttribute("aria-modal");
    existing.markedInert.forEach(region => {
      const owners = inertOwners.get(region);
      if (owners) {
        owners.delete(drawerEl);
        if (owners.size === 0) {
          inertOwners.delete(region);
          region.inert = false;
        }
      } else {
        region.inert = false;
      }
    });
    drawerStates.delete(drawerEl);

    if (opts.restoreFocus !== false) {
      restoreTriggerFocus(opts.trigger || existing.trigger);
    }
  }

  function resolvePopoverTrigger(trigger, triggerId, fallbackTrigger) {
    const direct = resolveElement(trigger);
    if (direct && direct.isConnected && isElementVisible(direct)) return direct;
    if (triggerId) {
      const byId = document.getElementById(triggerId);
      if (byId && byId.isConnected && isElementVisible(byId)) return byId;
    }
    const fallback = resolveElement(fallbackTrigger);
    if (fallback && fallback.isConnected && isElementVisible(fallback)) return fallback;
    return direct || fallback || null;
  }

  function setPopoverState(popoverEl, isOpen, options) {
    if (!popoverEl) return;
    const opts = options || {};
    const existing = popoverStates.get(popoverEl);

    if (isOpen) {
      const explicitTrigger = resolveElement(opts.trigger);
      const fallbackActive = document.activeElement instanceof HTMLElement && !popoverEl.contains(document.activeElement)
        ? document.activeElement
        : null;

      if (existing && existing.open) {
        if (typeof opts.onClose === "function") existing.onClose = opts.onClose;
        if (opts.fallbackTrigger !== undefined) existing.fallbackTrigger = opts.fallbackTrigger;
        if (explicitTrigger && !popoverEl.contains(explicitTrigger)) {
          existing.trigger = explicitTrigger;
          existing.triggerId = explicitTrigger.id || null;
        }
        if (opts.initialFocus) {
          focusInitialTarget(popoverEl, opts.initialFocus);
        }
        return;
      }

      const trigger = (explicitTrigger && !popoverEl.contains(explicitTrigger))
        ? explicitTrigger
        : fallbackActive;
      const triggerId = trigger && trigger.id ? trigger.id : null;

      const onKeyDown = event => {
        const current = popoverStates.get(popoverEl);
        if (!current || !current.open || event.defaultPrevented) return;
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key !== "Escape") return;
        const active = document.activeElement;
        const activeInside = active instanceof Node && popoverEl.contains(active);
        const targetInside = event.target instanceof Node && popoverEl.contains(event.target);
        if (!activeInside && !targetInside) return;
        event.preventDefault();
        event.stopPropagation();
        if (typeof current.onClose === "function") {
          current.onClose({ restoreFocus: true });
        } else {
          setPopoverState(popoverEl, false, { restoreFocus: true });
        }
      };

      const state = {
        open: true,
        trigger,
        triggerId,
        fallbackTrigger: opts.fallbackTrigger || null,
        onClose: typeof opts.onClose === "function" ? opts.onClose : null,
        onKeyDown,
      };
      popoverStates.set(popoverEl, state);
      document.addEventListener("keydown", onKeyDown, true);
      if (opts.initialFocus) {
        focusInitialTarget(popoverEl, opts.initialFocus);
      }
      return;
    }

    if (!existing || !existing.open) return;
    existing.open = false;
    document.removeEventListener("keydown", existing.onKeyDown, true);
    popoverStates.delete(popoverEl);

    if (opts.restoreFocus) {
      const explicitTarget = resolveElement(opts.trigger);
      const target = resolvePopoverTrigger(
        explicitTarget || existing.trigger,
        explicitTarget ? (explicitTarget.id || null) : existing.triggerId,
        opts.fallbackTrigger !== undefined ? opts.fallbackTrigger : existing.fallbackTrigger
      );
      restoreTriggerFocus(target);
    }
  }

  const overflowMenus = new WeakSet();

  function initHeaderOverflowMenu(triggerEl, menuEl, options) {
    if (!(triggerEl instanceof HTMLElement) || !(menuEl instanceof HTMLElement)) return null;
    if (overflowMenus.has(triggerEl)) return null;
    overflowMenus.add(triggerEl);

    const opts = options || {};
    const mediaQuery = window.matchMedia(opts.narrowQuery || "(max-width: 480px)");
    const wrapEl = triggerEl.closest(".header-overflow-wrap") || triggerEl.parentElement;

    function isOpen() {
      return menuEl.classList.contains("is-open");
    }

    function hasOpenNestedThemeMenu() {
      return Boolean(menuEl.querySelector(".theme-menu:not(.hidden)"));
    }

    function closeNestedThemeMenus() {
      if (window.MedicalQuizTheme && typeof window.MedicalQuizTheme.closeMenus === "function") {
        window.MedicalQuizTheme.closeMenus(menuEl, false);
        return;
      }
      menuEl.querySelectorAll(".theme-menu:not(.hidden)").forEach(nestedMenu => {
        nestedMenu.classList.add("hidden");
        const picker = nestedMenu.closest(".theme-picker");
        const nestedTrigger = picker ? picker.querySelector(".theme-trigger") : null;
        if (nestedTrigger) nestedTrigger.setAttribute("aria-expanded", "false");
      });
    }

    function setOpen(open, { restoreFocus = false } = {}) {
      const next = Boolean(open) && mediaQuery.matches;
      const wasOpen = isOpen();
      if (!next) {
        closeNestedThemeMenus();
      }
      menuEl.classList.toggle("is-open", next);
      triggerEl.setAttribute("aria-expanded", next ? "true" : "false");
      if (!next && wasOpen && restoreFocus) {
        focusSafely(triggerEl);
      }
    }

    triggerEl.setAttribute("aria-expanded", "false");

    triggerEl.addEventListener("click", event => {
      event.stopPropagation();
      setOpen(!isOpen());
    });

    menuEl.addEventListener("click", event => {
      if (!isOpen()) return;
      const item = event.target instanceof Element ? event.target.closest("button, a[href]") : null;
      if (!item || !menuEl.contains(item)) return;
      if (item.classList.contains("theme-trigger") && menuEl.querySelector(".theme-menu")) return;
      queueMicrotask(() => {
        if (!isOpen()) return;
        const activeInMenu = document.activeElement instanceof Node && menuEl.contains(document.activeElement);
        setOpen(false, { restoreFocus: activeInMenu });
      });
    });

    document.addEventListener("click", event => {
      if (!isOpen()) return;
      if (wrapEl && event.target instanceof Node && wrapEl.contains(event.target)) return;
      setOpen(false);
    });

    document.addEventListener("focusin", event => {
      if (!isOpen()) return;
      if (wrapEl && event.target instanceof Node && wrapEl.contains(event.target)) return;
      setOpen(false);
    });

    document.addEventListener("keydown", event => {
      if (!isOpen() || event.defaultPrevented) return;
      if (event.key === "Escape") {
        if (hasOpenNestedThemeMenu()) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        setOpen(false, { restoreFocus: true });
      }
    });

    const handleMediaChange = e => {
      if (!e.matches && isOpen()) {
        setOpen(false);
      }
    };
    if (typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", handleMediaChange);
    }

    return {
      isOpen,
      open: () => setOpen(true),
      close: restoreFocus => setOpen(false, { restoreFocus: Boolean(restoreFocus) }),
    };
  }

  function initHeaderOverflowMenus(root) {
    const scope = root && typeof root.querySelectorAll === "function" ? root : document;
    scope.querySelectorAll(".header-overflow-btn[aria-controls]").forEach(btn => {
      const targetId = btn.getAttribute("aria-controls");
      if (!targetId) return;
      const menu = document.getElementById(targetId);
      if (menu) initHeaderOverflowMenu(btn, menu);
    });
  }

  function initTablist(tablistEl, options) {
    if (!(tablistEl instanceof HTMLElement)) return null;
    if (tablistStates.has(tablistEl)) return tablistStates.get(tablistEl);

    const opts = options || {};

    function getTabs() {
      return Array.from(tablistEl.querySelectorAll('[role="tab"]')).filter(tab => {
        if (!(tab instanceof HTMLElement)) return false;
        if (tab.disabled || tab.hidden || tab.getAttribute("aria-disabled") === "true") return false;
        return true;
      });
    }

    function resolveActiveTab(tabs, preferredTab) {
      if (preferredTab && tabs.includes(preferredTab)) return preferredTab;
      const selected = tabs.find(tab => tab.getAttribute("aria-selected") === "true");
      if (selected) return selected;
      const focusable = tabs.find(tab => tab.getAttribute("tabindex") === "0");
      if (focusable) return focusable;
      return tabs[0] || null;
    }

    function sync(preferredTab) {
      const tabs = getTabs();
      if (!tabs.length) return null;
      const activeTab = resolveActiveTab(tabs, preferredTab);
      const sharedPanel = resolveElement(opts.panel);

      tabs.forEach(tab => {
        const isSelected = tab === activeTab;
        tab.setAttribute("aria-selected", String(isSelected));
        tab.setAttribute("tabindex", isSelected ? "0" : "-1");
        if (opts.activeClass) {
          tab.classList.toggle(opts.activeClass, isSelected);
        }
        if (!sharedPanel && opts.managePanels !== false) {
          const panelId = tab.getAttribute("aria-controls");
          if (panelId) {
            const controlled = document.getElementById(panelId);
            if (controlled && controlled.getAttribute("role") === "tabpanel") {
              controlled.classList.toggle("hidden", !isSelected);
            }
          }
        }
      });

      if (sharedPanel && activeTab && activeTab.id) {
        sharedPanel.setAttribute("aria-labelledby", activeTab.id);
      }

      return activeTab;
    }

    function activateTab(targetTab, activateOpts) {
      const aOpts = activateOpts || {};
      const tabs = getTabs();
      if (!tabs.length) return null;
      const previousTab = tabs.find(tab => tab.getAttribute("aria-selected") === "true") || null;
      const nextTab = resolveActiveTab(tabs, targetTab);
      if (!nextTab) return null;

      sync(nextTab);

      if (aOpts.focus) {
        focusSafely(nextTab);
      }

      const shouldNotify = aOpts.notify !== false
        && typeof opts.onSelect === "function"
        && (aOpts.source === "click" || aOpts.forceNotify || nextTab !== previousTab);

      if (shouldNotify) {
        opts.onSelect(nextTab, {
          index: tabs.indexOf(nextTab),
          previousTab,
          source: aOpts.source || "api",
        });
      }

      return nextTab;
    }

    tablistEl.addEventListener("keydown", event => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }
      const key = event.key;
      if (key !== "ArrowRight" && key !== "ArrowLeft" && key !== "Home" && key !== "End") {
        return;
      }

      const tabs = getTabs();
      if (!tabs.length) return;

      const currentTab = event.target instanceof Element
        ? event.target.closest('[role="tab"]')
        : null;
      if (!currentTab || !tablistEl.contains(currentTab)) return;

      const currentIndex = tabs.indexOf(currentTab);
      if (currentIndex === -1) return;

      let nextIndex = currentIndex;
      if (key === "ArrowRight") {
        nextIndex = (currentIndex + 1) % tabs.length;
      } else if (key === "ArrowLeft") {
        nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
      } else if (key === "Home") {
        nextIndex = 0;
      } else if (key === "End") {
        nextIndex = tabs.length - 1;
      }

      event.preventDefault();
      const nextTab = tabs[nextIndex];
      if (!nextTab) return;

      activateTab(nextTab, { focus: true, source: "keyboard", notify: true });
    });

    tablistEl.addEventListener("click", event => {
      const clickedTab = event.target instanceof Element
        ? event.target.closest('[role="tab"]')
        : null;
      if (!clickedTab || !tablistEl.contains(clickedTab)) return;
      const tabs = getTabs();
      if (!tabs.includes(clickedTab)) return;

      activateTab(clickedTab, { focus: false, source: "click", notify: true });
    });

    sync();

    const controller = {
      sync: () => sync(),
      setActiveTab: (tab, setOpts) => {
        const active = sync(tab);
        if (active && setOpts && setOpts.focus) {
          focusSafely(active);
        }
        return active;
      },
      getActiveTab: () => resolveActiveTab(getTabs()),
    };

    tablistStates.set(tablistEl, controller);
    return controller;
  }

  window.FocusManager = {
    getFocusableElements,
    getFirstFocusableElement,
    focusSafely,
    focusInitialTarget,
    restoreTriggerFocus,
    captureFocus,
    preserveFocus,
    openModalDialog,
    closeModalDialog,
    setOverlayDrawerState,
    setPopoverState,
    initHeaderOverflowMenu,
    initHeaderOverflowMenus,
    initTablist,
  };
})();
