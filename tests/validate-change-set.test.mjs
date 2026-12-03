import test from "node:test";
import assert from "node:assert/strict";
import { classifyPath, validatePaths, findSecretPatterns, validateDiffBudget } from "../scripts/validate-change-set.mjs";

test("allows intended application, engineering and selfdev policy paths", () => {
  const paths = [
    "app.js", "index.html", "sw.js", "styles.css",
    "data/status.enc.json", "tests/smoke.test.mjs", "assets/jarvis-avatar.jpg",
    "scripts/validate-change-set.mjs", ".github/workflows/quality-gates.yml",
    "docs/security/hardening.md", "selfdev/config.json",
    "selfdev/OPERATING_POLICY.md", "selfdev/schemas/meeting-input.schema.json", "selfdev/schemas/cycle-result.schema.json", "README.md"
  ];
  assert.deepEqual(validatePaths(paths), []);
});

test("blocks plaintext state, environment files, credentials and raw meeting artifacts", () => {
  const paths = [
    "data/status.json", ".env", ".env.production",
    "handoffs/meeting-raw-20261201.json", "secrets/provider.json",
    "private-key.pem", ".config/gemini-api/config.yaml"
  ];
  const violations = validatePaths(paths);
  assert.equal(violations.length, paths.length);
  assert.match(violations.map(x => x.reason).join(" "), /민감/);
});

test("rejects paths outside the explicit allowlist", () => {
  assert.equal(classifyPath("random.txt").allowed, false);
  assert.equal(classifyPath("node_modules/pkg/index.js").allowed, false);
  assert.equal(classifyPath("selfdev/../.env").allowed, false);
  assert.equal(classifyPath("selfdev/schemas/nested/secret.txt").allowed, false);
});

test("detects common provider tokens and private-key blocks", () => {
  assert.equal(findSecretPatterns("const token = '" + "ghp_" + "123456789012345678901234567890123456" + "';").length > 0, true);
  assert.equal(findSecretPatterns("-----BEGIN " + "PRIVATE KEY-----").length > 0, true);
  assert.deepEqual(findSecretPatterns("const label = 'hello world';"), []);
});

test("enforces an 800-line and four-runtime-file diff budget", () => {
  assert.deepEqual(validateDiffBudget(["90\t40\tsw.js"].join("\n")), []);
  assert.equal(validateDiffBudget(["801\t0\tapp.js"].join("\n")).length, 1);
  assert.deepEqual(validateDiffBudget([
    "1\t1\tapp.js", "1\t1\tindex.html", "1\t1\tstyles.css", "1\t1\tsw.js"
  ].join("\n")), []);
  assert.equal(validateDiffBudget([
    "1\t1\tapp.js", "1\t1\tindex.html", "1\t1\tstyles.css", "1\t1\tsw.js", "1\t1\tmanifest.json"
  ].join("\n")).length, 1);
});
