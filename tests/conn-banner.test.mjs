import test from "node:test";
import assert from "node:assert";
import { createRequire } from "node:module";
const cb = createRequire(import.meta.url)("../conn-banner.js");
test("transitions", () => {
  let s = cb.createConnState(1000);
  s = cb.transitionConnState(s, { type: "SUCCESS", latencyMs: 3100 }, 2000);
  assert.equal(s.state, "SLOW");
  s = cb.transitionConnState(s, { type: "FAIL", httpStatus: 503 }, 3000, { randFn: () => 1 });
  assert.equal(s.state, "STALE_ERROR");
  assert.equal(s.lastGoodTs, 2000);
  s = cb.transitionConnState(s, { type: "FAIL" }, 4000, { randFn: () => 1 });
  s = cb.transitionConnState(s, { type: "FAIL" }, 5000, { randFn: () => 1 });
  assert.equal(s.state, "DOWN");
});
test("backoff caps", () => {
  assert.equal(cb.computeBackoffMs(1, { randFn: () => 0 }), 700);
  assert.equal(cb.computeBackoffMs(1000, { randFn: () => 1 }), 60000);
  assert.equal(cb.computeBackoffMs(0), 0);
});
