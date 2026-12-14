import test from "node:test";
import assert from "node:assert";
import { createRequire } from "node:module";
const eb = createRequire(import.meta.url)("../expiry-board.js");
test("tier boundaries", () => {
  assert.equal(eb.classifyExpiryTier(-1), "expired");
  assert.equal(eb.classifyExpiryTier(30), "dispense_warn");
  assert.equal(eb.classifyExpiryTier(90), "return_urgent");
  assert.equal(eb.classifyExpiryTier(180), "notice");
  assert.equal(eb.classifyExpiryTier(181), "ok");
});
test("KST midnight", () => {
  const item = { expiryDate: "2026-12-15" };
  assert.equal(eb.expiryDaysLeft(item, Date.UTC(2026, 11, 14, 14, 59, 59)), 1);
  assert.equal(eb.expiryDaysLeft(item, Date.UTC(2026, 11, 14, 15, 0, 0)), 0);
  assert.equal(eb.expiryDaysLeft({ expiryDate: "2026-02-30" }, 0), null);
});
test("merge + tombstone", () => {
  const local = { schemaVer: 1, rev: 1, items: { a: { id: "a", qty: 1, updatedAt: 100, deviceId: "x" } }, tombstones: {}, dirty: { a: true } };
  const remote = { schemaVer: 1, rev: 2, items: {}, tombstones: { a: { deletedAt: 100, deviceId: "y" } }, dirty: {} };
  const m = eb.mergeExpiryItems(local, remote);
  assert.equal(m.items.a, undefined);
  assert.ok(m.tombstones.a);
});
test("corrupt fallback", () => {
  const data = { k: "{broken" };
  const ls = { getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
  const s = eb.loadExpiryStore(ls, "k");
  assert.deepEqual(s.items, {});
  assert.equal(data["k:corrupt_backup"], "{broken");
});
