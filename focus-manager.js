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

  function isElementVisible(el) {
    if (!(el instanceof HTMLElement)) return false;
    if (el.hidden || el.inert || el.closest("[inert]")) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    return el.getClientRects().length > 0;
  }

  function getFocusableElements(container) {
    if (!container) return [];
    return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(el => {
      if (el.disabled) return false;
      const closedDetails = el.closest("details:not([open])");
      if (closedDetails && el.tagName !== "SUMMARY") return false;
      return isElementVisible(el);
    });
  }

  function resolveElement(target, container) {
    if (!target) return null;
    if (typeof target === "function") return resolveElement(target(), container);
    if (typeof target === "string") return container ? container.querySelector(target) : document.querySelector(target);
    return target instanceof HTMLElement ? target : null;
  }

  function focusSafely(el) {
    if (!(el instanceof HTMLElement)) return false;
    if (!el.isConnected || el.disabled || !isElementVisible(el)) return false;
    el.focus({ preventScroll: true });
    return document.activeElement === el;
  }

  function focusInitialTarget(container, initialFocus) {
    const preferred = resolveElement(initialFocus, container);
    if (preferred && focusSafely(preferred)) return;
    const focusables = getFocusableElements(container);
    if (focusables.length && focusSafely(focusables[0])) return;
    if (!container.hasAttribute("tabindex")) {
      container.setAttribute("tabindex", "-1");
    }
    container.focus({ preventScroll: true });
  }

  function trapTabWithin(container, event) {
    if (event.key !== "Tab") return;
    const focusables = getFocusableElements(container);
    if (!focusables.length) {
      event.preventDefault();
      if (!container.hasAttribute("tabindex")) container.setAttribute("tabindex", "-1");
      container.focus({ preventScroll: true });
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (!container.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus({ preventScroll: true });
      return;
    }
    if (event.shiftKey && (active === first || active === container)) {
      event.preventDefault();
      last.focus({ preventScroll: true });
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus({ preventScroll: true });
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

      const workspace = drawerEl.closest(".workspace");
      const backdrop = document.getElementById("drawerBackdrop");
      const topbar = workspace?.parentElement?.querySelector(".topbar") || document.querySelector(".topbar");
      const candidates = [...(workspace?.children || [])].filter(node => node !== drawerEl && node !== backdrop);
      if (topbar) candidates.push(topbar);

      const markedInert = [];
      candidates.forEach(region => {
        if (!region.inert) {
          region.inert = true;
          markedInert.push(region);
        }
      });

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
      region.inert = false;
    });
    drawerStates.delete(drawerEl);

    if (opts.restoreFocus !== false) {
      restoreTriggerFocus(opts.trigger || existing.trigger);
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
      if (item.classList.contains("theme-trigger")) return;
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
    } else if (typeof mediaQuery.addListener === "function") {
      mediaQuery.addListener(handleMediaChange);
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

  window.FocusManager = {
    getFocusableElements,
    openModalDialog,
    closeModalDialog,
    setOverlayDrawerState,
    initHeaderOverflowMenu,
    initHeaderOverflowMenus,
  };
})();
