import test from "node:test";
import assert from "node:assert";
import { createRequire } from "node:module";
const gw = createRequire(import.meta.url)("../grocery-watchlist.js");

test("drop boundary", () => {
  const item = { history: [{price:1000},{price:1000},{price:1000}] };
  assert.equal(gw.detectDrop(item, 900), true);
  assert.equal(gw.detectDrop(item, 901), false);
});
test("history cap", () => {
  let item = { history: [] };
  for (let i = 0; i < 15; i++) gw.record(item, 100 + i, i);
  assert.equal(item.history.length, 12);
});
test("corrupt storage", () => {
  const store = { d: { k: "{bad" }, getItem(k){return this.d[k]||null;}, setItem(k,v){this.d[k]=v;} };
  const state = gw.load(store, "k");
  assert.deepEqual(state.items, {});
  assert.ok(store.d["k:corrupt_backup"]);
});
