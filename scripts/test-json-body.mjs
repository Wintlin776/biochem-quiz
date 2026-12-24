import assert from "node:assert/strict";
import { readJsonBody } from "../functions/_lib/accounts.js";

const payload = { prompt: "题目 💬" };
const bytes = new TextEncoder().encode(JSON.stringify(payload));
function makeRequest(onCancel) {
  let offset = 0;
  const stream = new ReadableStream({
    pull(controller) {
      if (offset === bytes.length) controller.close();
      else controller.enqueue(bytes.subarray(offset, ++offset));
    },
    cancel: onCancel,
  }, { highWaterMark: 0 });
  return new Request("https://quiz.test/api", { method: "POST", body: stream, duplex: "half" });
}

assert.deepEqual(await readJsonBody(makeRequest(), bytes.length), { ok: true, data: payload });
let cancelled = false;
const rejected = await readJsonBody(makeRequest(() => { cancelled = true; }), bytes.length - 1);
assert.equal(rejected.status, 413);
assert.equal(rejected.code, "payload_too_large");
assert.equal(cancelled, true);
console.log("OK: bounded JSON stream, split UTF-8, exact limit, cancellation");
