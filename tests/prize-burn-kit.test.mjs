import test from "node:test";
import assert from "node:assert";
import { createRequire } from "node:module";
const kit = createRequire(import.meta.url)("../prize-burn-kit.js");
const NOW = Date.UTC(2026, 11, 15, 0, 0, 0); // KST 09:00
test("prize sort buckets", () => {
  const items = [{ deadlineDate: "2026-12-14" }, { deadlineDate: "2026-12-15" },
    { deadlineDate: "2027-01-15" }, { deadlineDate: "2026-12-17" }];
  assert.deepEqual(kit.sortPrizes(items, NOW).map((i) => i.deadlineDate),
    ["2026-12-15", "2026-12-17", "2027-01-15", "2026-12-14"]);
  assert.equal(kit.prizeBadgeText({ deadlineDate: "2026-12-15" }, NOW), "오늘 마감 (D-Day)");
});
test("burn pill thresholds", () => {
  assert.equal(kit.renderBurnPill(1000, 15, 31).level, "ok");
  assert.equal(kit.renderBurnPill(2200, 15, 31).level, "urgent");
  assert.equal(kit.renderBurnPill(null, 15, 31).level, "unknown");
});
test("sparkline + claim", () => {
  assert.ok(kit.buildSparklinePath([1, 2, 3]).startsWith("M0,32"));
  assert.equal(kit.transitionClaimState("entered", "MARK_CLAIMED").ok, false);
  assert.equal(kit.transitionClaimState("won", "MARK_CLAIMED").nextState, "claimed");
});
