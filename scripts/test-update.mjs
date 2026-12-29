import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../assets/update.js", import.meta.url), "utf8");
const events = {};
const on = (key, fn) => { events[key] = fn; };
const buttons = [{}, {}];
let notice, timer, stopped, reloads = 0, requests = 0;
let version = "first";
const document = {
  currentScript: { src: "https://example.test/assets/update.js?v=1", dataset: { release: version } },
  addEventListener: on,
  createElement: () => ({
    setAttribute() {},
    querySelectorAll: () => buttons,
    remove() { notice = null; },
  }),
  body: { appendChild(node) { notice = node; } },
};
vm.runInNewContext(source, {
  URL, AbortSignal, document,
  location: { protocol: "https:", reload() { reloads++; } },
  window: { addEventListener: on },
  setInterval(fn, ms) { assert.equal(ms, 60000); timer = fn; return 1; },
  clearInterval(id) { stopped = id; },
  async fetch(url, opts) {
    requests++;
    assert.equal(url.href, "https://example.test/assets/version.json");
    assert.equal(opts.cache, "no-store");
    if (!version) throw new Error("Network unavailable");
    return { ok: true, json: async () => ({ version }) };
  },
});
document.hidden = true;
await timer();
assert.equal(requests, 0);
document.hidden = false;
await events.visibilitychange();
assert.equal(requests, 1);
assert.ok(!notice);
version = null;
await timer();
assert.ok(!notice);
version = "second";
await Promise.all([events.online(), timer()]);
assert.equal(requests, 3);
assert.equal(stopped, 1);
assert.match(notice.innerHTML, /刷新页面/);
assert.equal(reloads, 0);
buttons[1].onclick();
await timer();
assert.ok(!notice);
assert.equal(reloads, 0);
console.log("OK: release checks, connectivity recovery, request coalescing, and dismissal");
