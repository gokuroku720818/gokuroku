import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  classifyPath, validatePaths, findSecretPatterns, validateDiffBudget,
  readTreeBlobs, needsTreeContentScan, validateTrackedTree,
} from "../scripts/validate-change-set.mjs";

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

/* Round 82 — 전체 트리 내용 검사는 파일마다 `git show` 를 띄우지 않고 `git cat-file --batch` 한 번으로
 * 읽는다. 이 테스트는 그 교체가 **같은 내용**을 주는지와, 읽지 못한 경로를 통과시키지 않는지를
 * 고정한다(방어 기준은 Round 81 그대로다). */
test("한 커밋의 내용을 한 번에 받는다 — 없는 경로·빈 파일도 사실대로", () => {
  const blobs = readTreeBlobs(["app.js", ".nojekyll", "data/status.json", "no-such-file.txt"]);
  assert.equal(blobs.get("app.js").toString("utf8"), readFileSync(new URL("../app.js", import.meta.url), "utf8"));
  assert.equal(blobs.get(".nojekyll").length, 0);
  assert.equal(blobs.get("data/status.json").toString("utf8"), readFileSync(new URL("../data/status.json", import.meta.url), "utf8"));
  /* cat-file 은 없는 객체를 `<입력> missing` 한 줄로 답한다 — 크기 칸이 없으므로 null 이다. */
  assert.equal(blobs.get("no-such-file.txt"), null);
  assert.equal(readTreeBlobs([]).size, 0);
});

test("내용을 읽지 않는 경로는 blob 을 받지도, read 를 부르지도 않는다", () => {
  assert.equal(needsTreeContentScan("app.js"), true);
  assert.equal(needsTreeContentScan("icon-180.png"), false);
  assert.equal(needsTreeContentScan("assets/jarvis-avatar.jpg"), false);
  assert.equal(needsTreeContentScan("data/status.enc.json"), false);
  let calls = 0;
  const errors = validateTrackedTree({
    paths: ["icon-180.png", "data/status.enc.json"],
    read: () => { calls += 1; return null; },
  });
  assert.deepEqual(errors, []);
  assert.equal(calls, 0);
});
