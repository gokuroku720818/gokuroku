import test from "node:test";
import assert from "node:assert";
import { createRequire } from "node:module";
const mb = createRequire(import.meta.url)("../morning-briefing.js");
const NOW = 1765743600000;
test("MB-03 all clear + urgent aggregation", () => {
  const clear = mb.buildMorningBriefing({ unreadCount: 0, topDealTitle: "원두", ssalmeokDueToday: 0, renderMonthMb: 1250, bridgeOnline: true, oldestTs: NOW - 900000 }, NOW);
  assert.equal(clear.allClear, true);
  const urgent = mb.buildMorningBriefing({ unreadCount: 4, topDealTitle: "SSD", ssalmeokDueToday: 2, renderMonthMb: 4400, bridgeOnline: false, oldestTs: NOW - 600000 }, NOW);
  assert.equal(urgent.urgentTotal, 3);
});
test("MB-04 missing isolated", () => {
  const b = mb.buildMorningBriefing(null, NOW);
  assert.equal(b.slots.length, 6);
  assert.ok(b.slots.every((s) => s.state === "missing"));
});
test("MB-05 stale badge", () => {
  const b = mb.buildMorningBriefing({ bridgeOnline: true, oldestTs: NOW - 8 * 3600000 }, NOW);
  assert.equal(b.slots[5].state, "stale");
});
