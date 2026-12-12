/* Round 77 — 1단계 [정확성·논리] 16사이클 (화면 저장소 쪽).
 *
 * 이 파일이 고정하는 계약
 * 1. 계약 v17 `key_name_policy` 가 세 표면의 답을 고정한다 — 화면 저장소의 JS 판정이 볼트 검사기·
 *    백엔드(Python 두 곳)와 **같은 표**를 같은 방식으로 읽는다.
 * 2. ASCII 동형 표기(`updated-at`·`updatedat`·`updated__at`)는 시각 필드로 읽되 이유를 붙여 알리고,
 *    `구분자 흔들림`·`붙여쓰기` 표기는 파일 갱신 시각 후보로 채택하지 않는다.
 * 3. 일반 키(`prize-key`·`start-time`)·사람 메모·camelCase/대문자 표기는 경보가 아니다.
 * 4. 자가 검사(`contract-selfcheck`)가 vectors 불일치·답 표 누락을 문제로 올린다.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { REPO_ROOT, CONTRACT_REL, createKeyNamePolicy, checkVectors, timeTableNames } from "../scripts/key-name-policy.mjs";
import { selfCheck } from "../scripts/contract-selfcheck.mjs";

const contract = JSON.parse(readFileSync(join(REPO_ROOT, CONTRACT_REL), "utf8"));
const policy = createKeyNamePolicy(contract);

test("계약 v17 은 키 이름 표기 검문을 싣고 있다", () => {
  assert.ok(contract.version >= 17, String(contract.version));
  assert.equal(contract.key_name_policy.ascii_only, true);
  assert.equal(contract.key_name_policy.ascii_max_codepoint, 126);
  assert.ok(contract.key_name_policy.vectors.length >= 40);
  assert.ok(contract.fingerprint.core_keys.includes("key_name_policy"));
  assert.ok(timeTableNames(contract).has("updated_at"));
});

test("계약 vectors 를 화면 저장소도 같은 답으로 읽는다", () => {
  const result = checkVectors(contract, policy);
  assert.deepEqual(result.mismatches, []);
  assert.ok(result.total >= 40, String(result.total));
});

test("ASCII 동형 표기 — 시각 필드이되 경보 이유가 붙는다", () => {
  const reasons = contract.key_name_policy.reasons;
  for (const key of ["updated-at", "updated.at", "updated at", "updated__at"]) {
    assert.equal(policy.isTimeField(key), true, key);
    assert.equal(policy.disguiseReason(key), reasons.separator, key);
  }
  for (const key of ["updatedat", "createdat", "lastrunat"]) {
    assert.equal(policy.isTimeField(key), true, key);
    assert.equal(policy.disguiseReason(key), reasons.compacted, key);
  }
});

test("정상 표기·일반 키·사람 메모는 경보가 아니다", () => {
  for (const key of ["updated_at", "updatedAt", "UPDATED_AT", "recieved_ms", "note", "memo",
                     "prize-key", "start-time", "updated_at_note", "candidate", "data", "format"]) {
    assert.equal(policy.disguiseReason(key), "", key);
  }
  assert.equal(policy.isTimeField("prize-key"), false);
  assert.equal(policy.isTimeField("note"), false);
});

test("동형 표기는 파일 갱신 시각 후보로 채택하지 않는다", () => {
  assert.equal(policy.isUpdateCandidate("updated_at"), true);
  assert.equal(policy.isUpdateCandidate("UPDATED_AT"), true);
  assert.equal(policy.isUpdateCandidate("updated-at"), false);
  assert.equal(policy.isUpdateCandidate("updatedat"), false);
  assert.equal(policy.isUpdateCandidate("deadline"), false);
});

test("계약에서 파생하지 않은 하드코딩이 없다 — 규칙을 바꾸면 답도 바뀐다", () => {
  const tweaked = JSON.parse(JSON.stringify(contract));
  tweaked.key_name_policy.reasons.separator = "테스트 구분자";
  const other = createKeyNamePolicy(tweaked);
  assert.equal(other.disguiseReason("updated-at"), "테스트 구분자");
  /* 계약이 구분자 목록을 비우면 `updated-at` 은 더 이상 '구분자 흔들림'이 아니다(붙여쓰기로 내려간다)
     — 판정 재료가 코드가 아니라 계약에 있다는 증거다. */
  const noSeparators = JSON.parse(JSON.stringify(contract));
  noSeparators.key_name_policy.separators = [];
  const strict = createKeyNamePolicy(noSeparators);
  assert.equal(strict.disguiseReason("updated-at"), contract.key_name_policy.reasons.compacted);
  assert.notEqual(strict.disguiseReason("updated-at"), contract.key_name_policy.reasons.separator);
});

test("캐시 버전이 gc150/sw v250 이상이고 세 파일이 같다", async () => {
  const { readFile: read } = await import("node:fs/promises");
  const sw = await read(join(REPO_ROOT, "sw.js"), "utf8");
  const html = await read(join(REPO_ROOT, "index.html"), "utf8");
  const cache = sw.match(/var CACHE = CACHE_PREFIX \+ "(v\d+)";/)[1];
  const match = sw.match(/styles\.css\?v=(\d{8})gc(\d+)/);
  assert.ok(match, "sw.js 에서 gc 표식을 찾지 못했습니다");
  const gc = Number(match[2]);
  const marker = `${match[1]}gc${gc}`;
  assert.ok(gc >= 150, `gc 번호가 낡았습니다: ${gc}`);
  assert.equal(Number(cache.slice(1)) - gc, 100, "gc+100=sw 쌍 정책");
  for (const source of [sw, html]) {
    assert.ok(source.includes(`styles.css?v=${marker}`), `${marker} 가 styles.css 에 없습니다`);
    assert.ok(source.includes(`app.js?v=${marker}`), `${marker} 가 app.js 에 없습니다`);
  }
  assert.ok(sw.includes(`contract-generated.js?v=${marker}`));
});

test("자가 검사가 vectors 불일치와 답 표 누락을 잡는다", () => {
  const broken = JSON.parse(JSON.stringify(contract));
  broken.key_name_policy.vectors = broken.key_name_policy.vectors.filter(vector => vector.key !== "received_ms");
  const result = selfCheck({ contract: broken });
  /* selfCheck 는 파일 지문·생성 모듈도 함께 보므로, 정책 문제만 따로 확인한다. */
  const policyProblems = result.problems.filter(problem => problem.includes("key_name_policy"));
  assert.ok(policyProblems.some(problem => problem.includes("빠졌습니다")), JSON.stringify(policyProblems));

  const wrong = JSON.parse(JSON.stringify(contract));
  wrong.key_name_policy.vectors = wrong.key_name_policy.vectors.map(vector =>
    vector.key === "updated-at" ? { ...vector, reason: "" } : vector);
  const wrongResult = selfCheck({ contract: wrong });
  assert.ok(wrongResult.problems.some(problem => problem.includes("vector 불일치")), JSON.stringify(wrongResult.problems));
});
