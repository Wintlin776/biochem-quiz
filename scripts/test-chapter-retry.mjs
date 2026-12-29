import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const calls = new Map();
const window = { requestIdleCallback: fn => queueMicrotask(fn) };
vm.runInNewContext(readFileSync(new URL("../course-loader.js", import.meta.url), "utf8"), {
  window,
  location: { protocol: "https:", search: "" },
  URLSearchParams,
  fetch: async (url, options) => {
    assert.equal(options.cache, "no-cache");
    const n = (calls.get(url) || 0) + 1;
    calls.set(url, n);
    if (url.endsWith("manifest.json")) {
      return Response.json({ meta: {}, chapters: [1, 2, 3].map(chapter => ({ chapter })) });
    }
    if (url.endsWith("ch02.json") && n === 1) return new Response("", { status: 503 });
    if (url.endsWith("ch02.json") && n === 2) return Response.json({ error: true });
    return Response.json([{ id: url }]);
  },
});
const loader = window.CourseLoader.createLoader({});
await loader.loadInitial();
await loader.startBackgroundPrefetch();
assert.equal(loader.isAllLoaded(), false);
await assert.rejects(loader.ensureAll(), /Incomplete question bank/);
await Promise.all([loader.ensureAll(), loader.ensureAll()]);
assert.equal(loader.isAllLoaded(), true);
assert.deepEqual([1, 2, 3].map(n => calls.get(`data/shards/ch0${n}.json`)), [1, 3, 1]);
console.log("OK: partial prefetch recovery, invalid payload rejection, shared retry");
