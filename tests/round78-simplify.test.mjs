/* Round 78 — 2단계 [단순화·효율] 16사이클 (화면 저장소 쪽).
 *
 * 이 파일이 고정하는 계약
 * 1. 계약 v18 `key_name_policy.char_checks` — 보이지 않는 문자 → 비-ASCII 공백 순서의 문자 검문 표를
 *    화면 저장소의 JS 판정도 같은 순서로 돈다. NBSP·전각 공백·좁은 공백·탭은 `공백 흔들림`이다.
 * 2. `trim()` 의 암묵 공백 제거를 쓰지 않는다 — 끝 NBSP·전각 공백이 붙은 이름을 정상 이름으로
 *    오인하던 길을 닫는다(Python `str.strip()` 과 같은 함정).
 * 3. 공백 흔들림 이름은 시각 필드로 읽되 갱신 시각 후보로는 채택하지 않는다.
 * 4. 자가 검사가 `space` 검문 누락·동작하지 않는 정규식을 문제로 올린다.
 * 5. 배포 표식 — `gc151` / `sw v251` / 계약 v18.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { createKeyNamePolicy, checkVectors } from "../scripts/key-name-policy.mjs";
import { selfCheck } from "../scripts/contract-selfcheck.mjs";
import { readCacheVersions } from "./lib/cache-version.mjs";
import { loadContract } from "./lib/contract.mjs";

const contract = loadContract();
const policy = createKeyNamePolicy(contract);
const reasons = contract.key_name_policy.reasons;

const NBSP_KEY = "updated\u00a0_at";
const TRAILING_NBSP_KEY = "updated_at\u00a0";
const FULLWIDTH_SPACE_KEY = "updated\u3000at";
const NARROW_NBSP_KEY = "updated\u2007at";
const TAB_KEY = "updated\t_at";
const ZERO_WIDTH_KEY = "updated\u200b_at";

test("계약 v18 은 순서 있는 문자 검문 표를 싣는다", () => {
  assert.ok(contract.version >= 18, String(contract.version));
  assert.deepEqual(contract.key_name_policy.char_checks.map(item => item.reason), ["invisible", "space"]);
  assert.equal(reasons.space, "공백 흔들림");
  assert.equal(contract.fingerprint.core_keys.includes("key_name_policy"), true);
});

test("계약 vectors 60개를 화면 저장소도 같은 답으로 읽는다", () => {
  const result = checkVectors(contract, policy);
  assert.deepEqual(result.mismatches, []);
  assert.ok(result.total >= 60, String(result.total));
});

test("비-ASCII 공백은 공백 흔들림 — ASCII 공백은 구분자 흔들림", () => {
  for (const key of [NBSP_KEY, TRAILING_NBSP_KEY, FULLWIDTH_SPACE_KEY, NARROW_NBSP_KEY, TAB_KEY]) {
    assert.equal(policy.disguiseReason(key), reasons.space, JSON.stringify(key));
    assert.equal(policy.isTimeField(key), true, JSON.stringify(key));
    assert.equal(policy.isUpdateCandidate(key), false, JSON.stringify(key));
  }
  assert.equal(policy.disguiseReason("updated at"), reasons.separator);
  assert.equal(policy.disguiseReason(" updated_at"), reasons.separator);
  assert.equal(policy.disguiseReason("updated_at "), reasons.separator);
  assert.equal(policy.disguiseReason(ZERO_WIDTH_KEY), reasons.invisible);
});

test("trim() 을 쓰지 않는다 — 끝 공백도 같은 자리로 모아 경보한다", () => {
  assert.equal(policy.normalize(TRAILING_NBSP_KEY), "updated_at");
  assert.notEqual(policy.disguiseReason(TRAILING_NBSP_KEY), "");
  for (const key of ["updated_at", "updatedAt", "UPDATED_AT", "saved_at", "deadline", "note", "prize-key"]) {
    assert.equal(policy.disguiseReason(key), "", key);
  }
});

test("자가 검사가 space 검문 누락·동작하지 않는 정규식을 잡는다", () => {
  const broken = JSON.parse(JSON.stringify(contract));
  broken.key_name_policy.char_checks = broken.key_name_policy.char_checks.filter(item => item.reason !== "space");
  const missing = selfCheck({ contract: broken });
  assert.ok(missing.problems.some(problem => problem.includes("space")), JSON.stringify(missing.problems));

  const weak = JSON.parse(JSON.stringify(contract));
  for (const item of weak.key_name_policy.char_checks) {
    if (item.reason === "space") item.regex = "[\\u00a0]";   // NBSP 만 — 전각 공백·탭을 놓친다
  }
  const narrow = selfCheck({ contract: weak });
  assert.ok(narrow.problems.some(problem => problem.includes("전각 공백")), JSON.stringify(narrow.problems));
  assert.ok(narrow.problems.some(problem => problem.includes("탭")), JSON.stringify(narrow.problems));
});

test("배포 표식 — gc151 / sw v251 / 계약 v18", async () => {
  const versions = await readCacheVersions();
  assert.ok(versions.gc >= 151, versions.asset);
  assert.ok(versions.swVersion >= 251, versions.swCache);
  assert.equal(versions.swVersion, versions.gc + 100);
  const generated = await import("node:fs/promises").then(fs => fs.readFile("contract-generated.js", "utf8"));
  assert.ok(generated.includes(`"version":${contract.version}`), "contract-generated.js 가 계약 v18 이 아닙니다");
  assert.ok(generated.includes(contract.fingerprint.value), "생성 모듈의 규칙 지문이 계약과 다릅니다");
});
