export function createClassList(target = null) {
  const set = new Set();
  const sync = () => {
    const joined = [...set].join(" ");
    if (target) target._className = joined;
    return joined;
  };
  return {
    add(...names) {
      for (const n of names) if (n) set.add(n);
      sync();
    },
    remove(...names) {
      for (const n of names) set.delete(n);
      sync();
    },
    toggle(name, force) {
      const next = force === undefined ? !set.has(name) : Boolean(force);
      if (next) set.add(name);
      else set.delete(name);
      sync();
      return next;
    },
    contains(name) {
      return set.has(name);
    },
    _syncFromString(str) {
      set.clear();
      for (const part of String(str || "").split(/\s+/)) {
        if (part) set.add(part);
      }
      sync();
    },
  };
}

function toDatasetKey(attrName) {
  return attrName.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

export function matchesSelector(el, selector) {
  if (!el || !selector) return false;
  const groups = String(selector).split(",").map(s => s.trim()).filter(Boolean);
  for (const group of groups) {
    const parts = group.match(/(\.[a-zA-Z0-9_-]+|#[a-zA-Z0-9_-]+|\[[^\]]+\]|[a-zA-Z][a-zA-Z0-9_-]*)/g);
    if (!parts || parts.join("") !== group) continue;
    let matched = true;
    for (const part of parts) {
      if (part.startsWith("[") && part.endsWith("]")) {
        const attr = part.slice(1, -1);
        const eqIdx = attr.indexOf("=");
        const name = (eqIdx >= 0 ? attr.slice(0, eqIdx) : attr).trim();
        const rawVal = eqIdx >= 0 ? attr.slice(eqIdx + 1).trim() : undefined;
        if (name.startsWith("data-") && el.dataset) {
          const camel = toDatasetKey(name);
          const hasDataset = camel in el.dataset;
          const attrVal = el.getAttribute ? el.getAttribute(name) : null;
          if (!hasDataset && attrVal === null) {
            matched = false;
            break;
          }
          const actual = hasDataset ? el.dataset[camel] : attrVal;
          if (rawVal !== undefined && actual !== rawVal.replace(/^["']|["']$/g, "")) {
            matched = false;
            break;
          }
        } else {
          const v = el.getAttribute ? el.getAttribute(name) : null;
          if (v === null) {
            matched = false;
            break;
          }
          if (rawVal !== undefined && v !== rawVal.replace(/^["']|["']$/g, "")) {
            matched = false;
            break;
          }
        }
      } else if (part.startsWith(".")) {
        if (!el.classList || !el.classList.contains(part.slice(1))) {
          matched = false;
          break;
        }
      } else if (part.startsWith("#")) {
        if (el.id !== part.slice(1)) {
          matched = false;
          break;
        }
      } else if (el.tagName !== part.toUpperCase()) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

export function createMockElement(tagName = "div", {
  id = "",
  syncAttributes = false,
  onInnerHTML = null,
  matchesSelector: matcher = null,
  props = null,
} = {}) {
  const listeners = new Map();
  const attributes = new Map();
  const el = {
    tagName: String(tagName || "div").toUpperCase(),
    nodeType: 1,
    id,
    dataset: {},
    style: {},
    children: [],
    childNodes: [],
    parentNode: null,
    _className: "",
    _innerHTML: "",
    textContent: "",
    value: "",
    title: "",
    type: "",
    href: "",
    disabled: false,
    inert: false,
    open: false,
    scrollTop: 0,
    checked: false,
    files: [],
    options: [],
    classList: null,
    get className() {
      return this._className;
    },
    set className(val) {
      this.classList._syncFromString(val);
    },
    get innerHTML() {
      return this._innerHTML;
    },
    set innerHTML(val) {
      this._innerHTML = String(val ?? "");
      if (onInnerHTML) {
        onInnerHTML(this, this._innerHTML, val);
      } else if (this._innerHTML === "") {
        this.children = [];
        this.childNodes = [];
      }
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      const list = listeners.get(type);
      if (!list.includes(fn)) list.push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(event) {
      const ev = {
        type: event.type,
        target: event.target || this,
        currentTarget: this,
        preventDefault() {},
        stopPropagation() {},
        ...event,
      };
      for (const fn of listeners.get(ev.type) || []) fn(ev);
      if (this.parentNode && ev.bubbles !== false) {
        this.parentNode.dispatchEvent({ ...ev, currentTarget: this.parentNode });
      }
    },
    click() {
      this.dispatchEvent({ type: "click", target: this, bubbles: true });
    },
    appendChild(child) {
      if (child.parentNode && child.parentNode.removeChild) {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      this.children.push(child);
      this.childNodes = this.children;
      return child;
    },
    insertBefore(child, ref) {
      if (child.parentNode && child.parentNode.removeChild) {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      const idx = this.children.indexOf(ref);
      if (idx === -1) this.children.push(child);
      else this.children.splice(idx, 0, child);
      this.childNodes = this.children;
      return child;
    },
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      child.parentNode = null;
      this.childNodes = this.children;
      return child;
    },
    replaceChildren(...nodes) {
      this.children = [];
      for (const n of nodes) {
        n.parentNode = this;
        this.children.push(n);
      }
      this.childNodes = this.children;
    },
    remove() {
      if (!this.parentNode) return;
      this.parentNode.removeChild(this);
    },
    setAttribute(k, v) {
      const str = String(v);
      attributes.set(k, str);
      if (syncAttributes) {
        if (k === "id") this.id = str;
        if (k === "class") this.className = str;
        if (k.startsWith("data-")) this.dataset[toDatasetKey(k)] = str;
      }
    },
    getAttribute(k) {
      return attributes.has(k) ? attributes.get(k) : null;
    },
    removeAttribute(k) {
      attributes.delete(k);
    },
    focus() {},
    blur() {},
    select() {},
    showModal() {
      this.open = true;
    },
    close() {
      this.open = false;
    },
    scrollIntoView() {},
    getBoundingClientRect() {
      return { top: 0, bottom: 20, left: 0, right: 20, width: 20, height: 20 };
    },
    closest(selector) {
      if (!matcher) return null;
      let cur = this;
      while (cur) {
        if (matcher(cur, selector)) return cur;
        cur = cur.parentNode;
      }
      return null;
    },
    contains(node) {
      let cur = node;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    },
    querySelector(selector) {
      return matcher ? (this.querySelectorAll(selector)[0] || null) : null;
    },
    querySelectorAll(selector) {
      if (!matcher) return [];
      const out = [];
      const walk = node => {
        for (const child of node.children || []) {
          if (matcher(child, selector)) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    },
  };
  el.classList = createClassList(el);
  if (props) {
    Object.defineProperties(el, Object.getOwnPropertyDescriptors(props));
  }
  return el;
}
