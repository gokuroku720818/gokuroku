#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const MAX_AGE_HOURS = 8;
const FUTURE_SKEW_MS = 5 * 60 * 1000;
const ID_PATTERN = /^[A-Za-z0-9._:-]+$/;
const SHA_PATTERN = /^[a-fA-F0-9]{40}$/;

export function validateMeetingInput(input, {
  baseSha,
  now = Date.now(),
  maxAgeHours = MAX_AGE_HOURS
} = {}) {
  const errors = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { valid: false, errors: ["input_not_object"], executable: [] };
  }
  if (input.schema_version !== "1.0.0") errors.push("unsupported_schema_version");
  if (typeof input.meeting_id !== "string" || input.meeting_id.length < 6 ||
      input.meeting_id.length > 120 || !ID_PATTERN.test(input.meeting_id)) {
    errors.push("invalid_meeting_id");
  }
  const timestamp = Date.parse(input.meeting_timestamp);
  if (typeof input.meeting_timestamp !== "string" || !Number.isFinite(timestamp)) {
    errors.push("invalid_meeting_timestamp");
  } else {
    if (timestamp > now + FUTURE_SKEW_MS) errors.push("meeting_timestamp_in_future");
    if (now - timestamp > maxAgeHours * 60 * 60 * 1000) errors.push("meeting_too_old");
  }
  if (typeof input.source_commit !== "string" || !SHA_PATTERN.test(input.source_commit)) {
    errors.push("invalid_source_commit");
  }
  if (typeof baseSha !== "string" || !SHA_PATTERN.test(baseSha)) errors.push("invalid_base_sha");
  else if (SHA_PATTERN.test(input.source_commit || "") &&
           input.source_commit.toLowerCase() !== baseSha.toLowerCase()) {
    errors.push("source_commit_mismatch_requires_revalidation");
  }
  if (!Array.isArray(input.decisions) || input.decisions.length === 0 || input.decisions.length > 30) {
    errors.push("invalid_decisions_array");
  }

  const seen = new Set();
  const executable = [];
  if (Array.isArray(input.decisions)) {
    for (const decision of input.decisions) {
      if (!decision || typeof decision !== "object" || Array.isArray(decision)) {
        errors.push("invalid_decision_object");
        continue;
      }
      const id = decision.decision_id;
      if (typeof id !== "string" || id.length < 3 || id.length > 100 || !ID_PATTERN.test(id)) {
        errors.push("invalid_decision_id");
        continue;
      }
      if (seen.has(id)) errors.push("duplicate_decision_id");
      seen.add(id);

      if (!["APPROVED", "PROPOSED", "REJECTED", "DEFERRED"].includes(decision.decision_type)) {
        errors.push(`invalid_decision_type:${id}`);
        continue;
      }
      if (typeof decision.problem_statement !== "string" ||
          decision.problem_statement.length < 20 || decision.problem_statement.length > 3000) {
        errors.push(`missing_problem_statement:${id}`);
      }
      if (!Array.isArray(decision.evidence) || decision.evidence.length === 0 ||
          decision.evidence.some(item => typeof item !== "string" || item.length < 5 || item.length > 1000)) {
        errors.push(`missing_evidence:${id}`);
      }
      const impact = decision.expected_impact;
      if (!impact || typeof impact !== "object" ||
          !["metric", "baseline", "target", "measurement"].every(key =>
            typeof impact[key] === "string" && impact[key].trim().length > 0)) {
        errors.push(`invalid_expected_impact:${id}`);
      }
      if (!["LOW", "MEDIUM", "HIGH", "CRITICAL"].includes(decision.risk_level)) {
        errors.push(`invalid_risk_level:${id}`);
      }
      if (!Array.isArray(decision.verification_plan) || decision.verification_plan.length === 0 ||
          decision.verification_plan.some(item => typeof item !== "string" || item.length < 3)) {
        errors.push(`missing_verification_plan:${id}`);
      }
      if (typeof decision.rollback_plan !== "string" || decision.rollback_plan.length < 10) {
        errors.push(`missing_rollback_plan:${id}`);
      }

      const structurallyComplete =
        typeof decision.problem_statement === "string" && decision.problem_statement.length >= 20 &&
        Array.isArray(decision.evidence) && decision.evidence.length > 0 &&
        impact && ["metric", "baseline", "target", "measurement"].every(key =>
          typeof impact[key] === "string" && impact[key].trim().length > 0) &&
        Array.isArray(decision.verification_plan) && decision.verification_plan.length > 0 &&
        typeof decision.rollback_plan === "string" && decision.rollback_plan.length >= 10;

      if (structurallyComplete && decision.decision_type === "APPROVED" &&
          decision.risk_level === "LOW" && decision.requires_human_approval !== true) {
        executable.push({
          decision_id: id,
          decision_type: decision.decision_type,
          risk_level: decision.risk_level,
          priority: Number.isInteger(decision.priority) ? decision.priority : 50
        });
      }
    }
  }

  if (errors.length) return { valid: false, errors: [...new Set(errors)], executable: [] };
  executable.sort((a, b) => a.priority - b.priority || a.decision_id.localeCompare(b.decision_id));
  return {
    valid: true,
    errors: [],
    meeting_id: input.meeting_id,
    source_commit: input.source_commit,
    executable,
    deferred_count: input.decisions.length - executable.length
  };
}

function main() {
  const [, , filePath, baseSha] = process.argv;
  if (!filePath || !baseSha) {
    console.error("사용법: node scripts/validate-selfdev-input.mjs <meeting-input.json> <base-sha>");
    process.exit(2);
  }
  let input;
  try {
    input = JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    console.error("BLOCKED: meeting_input_unreadable_or_invalid_json");
    process.exit(2);
  }
  const result = validateMeetingInput(input, { baseSha });
  // 원문/증거 본문은 출력하지 않는다. 식별자와 검증 상태만 출력한다.
  process.stdout.write(JSON.stringify(result) + "\n");
  if (!result.valid) process.exit(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
