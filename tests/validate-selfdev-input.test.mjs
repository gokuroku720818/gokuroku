import test from "node:test";
import assert from "node:assert/strict";
import { validateMeetingInput } from "../scripts/validate-selfdev-input.mjs";

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const SHA = "a".repeat(40);
const decision = (overrides = {}) => ({
  decision_id: "D-001",
  decision_type: "APPROVED",
  problem_statement: "The application has a reproducible failure in the task routing path.",
  evidence: ["tests/router.test.mjs: assertion fails for the documented input"],
  expected_impact: {
    metric: "routing_failure_rate",
    baseline: "3 failures in 20 runs",
    target: "0 failures in 20 runs",
    measurement: "Run the same deterministic routing fixture before and after the change."
  },
  risk_level: "LOW",
  verification_plan: ["Run node --test tests/router.test.mjs", "Run the full test suite"],
  rollback_plan: "Revert the isolated implementation commit and rerun the baseline tests.",
  ...overrides
});
const meeting = (overrides = {}) => ({
  schema_version: "1.0.0",
  meeting_id: "meeting-20261201-1200",
  meeting_timestamp: "2026-12-01T11:00:00.000Z",
  source_commit: SHA,
  decisions: [decision()],
  ...overrides
});

test("accepts a fresh, commit-matched, low-risk approved decision", () => {
  const result = validateMeetingInput(meeting(), { baseSha: SHA, now: NOW });
  assert.equal(result.valid, true);
  assert.deepEqual(result.executable.map(item => item.decision_id), ["D-001"]);
});

test("blocks stale meetings", () => {
  const result = validateMeetingInput(meeting({ meeting_timestamp: "2026-12-01T00:00:00.000Z" }), {
    baseSha: SHA, now: NOW
  });
  assert.ok(result.errors.includes("meeting_too_old"));
  assert.deepEqual(result.executable, []);
});

test("blocks a meeting based on a different repository commit", () => {
  const result = validateMeetingInput(meeting({ source_commit: "b".repeat(40) }), {
    baseSha: SHA, now: NOW
  });
  assert.ok(result.errors.includes("source_commit_mismatch_requires_revalidation"));
});

test("does not auto-execute proposed, rejected, deferred, or medium-risk decisions", () => {
  const decisions = [
    decision({ decision_id: "D-001", decision_type: "PROPOSED" }),
    decision({ decision_id: "D-002", decision_type: "REJECTED" }),
    decision({ decision_id: "D-003", decision_type: "DEFERRED" }),
    decision({ decision_id: "D-004", risk_level: "MEDIUM" }),
    decision({ decision_id: "D-005", requires_human_approval: true })
  ];
  const result = validateMeetingInput(meeting({ decisions }), { baseSha: SHA, now: NOW });
  assert.equal(result.valid, true);
  assert.deepEqual(result.executable, []);
  assert.equal(result.deferred_count, 5);
});

test("blocks duplicate decision IDs", () => {
  const result = validateMeetingInput(meeting({ decisions: [decision(), decision()] }), {
    baseSha: SHA, now: NOW
  });
  assert.ok(result.errors.includes("duplicate_decision_id"));
});

test("blocks missing evidence, impact, verification, and rollback", () => {
  const result = validateMeetingInput(meeting({
    decisions: [decision({
      evidence: [],
      expected_impact: { metric: "x" },
      verification_plan: [],
      rollback_plan: "short"
    })]
  }), { baseSha: SHA, now: NOW });
  assert.ok(result.errors.includes("missing_evidence:D-001"));
  assert.ok(result.errors.includes("invalid_expected_impact:D-001"));
  assert.ok(result.errors.includes("missing_verification_plan:D-001"));
  assert.ok(result.errors.includes("missing_rollback_plan:D-001"));
});

test("blocks future-dated meetings", () => {
  const result = validateMeetingInput(meeting({ meeting_timestamp: "2026-12-01T13:00:00.000Z" }), {
    baseSha: SHA, now: NOW
  });
  assert.ok(result.errors.includes("meeting_timestamp_in_future"));
});

test("returns only identifiers and metadata, not untrusted meeting prose", () => {
  const result = validateMeetingInput(meeting(), { baseSha: SHA, now: NOW });
  assert.equal(JSON.stringify(result).includes("reproducible failure"), false);
});
