/* Round 54 — 2단계 [단순화·효율]: 상태 픽스처 암호화 사본 12벌을 `tests/lib/office-mocks.mjs` 한 벌로.

   Round 38 이 정적 서버·`?e2e=1` 주소를 `tests/lib/office-page.mjs` 로 모았지만,
   `encryptStatusFixture`(PBKDF2 150000회 + AES-GCM-256)는 12개 라운드 테스트에 그대로 복사돼
   있었다 — 객체를 돌려주는 6벌, 문자열로 돌려주는 6벌. 제품(`app.js` `decryptStatus`)의 복호화
   규칙이 바뀌면 한 벌만 고쳐도 나머지 11개가 **옛 규칙으로 조용히 통과**한다.

   이 파일이 고정하는 것:
   1. 테스트에 `function encryptStatusFixture` 사본이 없다.
   2. 쓰는 파일은 모두 `tests/lib/office-mocks.mjs` 에서 가져온다.
   3. 반복 횟수는 제품(`app.js` 의 `iter || 150000`)과 같은 값 하나(`STATUS_KDF_ITER`).
   4. 봉투 모양(v·alg·kdf·iter·salt·iv·ct·generatedAt)은 파일마다 같다(비밀번호만 다르다).
   5. `listText` 사본이 남아 있지 않다 — 이제 `expectText(page, "#dash-open-tasks", pattern)`.
*/

import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { encryptStatusBody, encryptStatusEnvelope, STATUS_KDF_ITER } from "./lib/office-mocks.mjs";
import { assertCacheVersions } from "./lib/cache-version.mjs";

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

test("제품 복호화의 반복 횟수와 픽스처 상수가 같다", () => {
  const match = app.match(/iterations:\s*Number\(env\.iter\)\s*\|\|\s*(\d+)/);
  assert.ok(match, "app.js 에서 PBKDF2 반복 횟수를 찾지 못했습니다");
  assert.equal(Number(match[1]), STATUS_KDF_ITER, "제품과 픽스처의 반복 횟수가 갈립니다");
});

test("봉투 모양은 한 벌 — 객체와 본문이 같은 값이다", () => {
  const payload = { generatedAt: "2026-12-06T00:00:00Z", dashboard: { openTasks: [] } };
  const envelope = encryptStatusEnvelope(payload, "pass");
  assert.deepEqual(Object.keys(envelope).sort(), ["alg", "ct", "generatedAt", "iter", "iv", "kdf", "salt", "v"]);
  assert.equal(envelope.alg, "AES-GCM-256");
  assert.equal(envelope.kdf, "PBKDF2-SHA256");
  assert.equal(envelope.v, 1);
  const body = encryptStatusBody(payload, "pass");
  const parsed = JSON.parse(body);
  /* salt·iv 는 매번 새로 뽑으므로 값이 아니라 모양·상수를 본다. */
  assert.deepEqual(Object.keys(parsed).sort(), Object.keys(envelope).sort(), "문자열 본문은 같은 봉투 모양이어야 합니다");
  assert.equal(parsed.generatedAt, payload.generatedAt);
  assert.equal(parsed.iter, STATUS_KDF_ITER);
  assert.notEqual(encryptStatusEnvelope(payload, "a").ct, encryptStatusEnvelope(payload, "b").ct, "비밀번호가 다르면 암호문도 달라야 합니다");
});

/* 이 파일 자신은 규칙을 검사하는 문자열(`function encryptStatus` 등)을 담으므로 검사에서 뺀다. */
const SELF = "round54-fixture-guard.test.mjs";
const FIXTURE_USERS = /\b(?:encryptStatusFixture|encryptStatus|encryptedStatus)\(/;

test("테스트에 암호화 함수 사본이 남아 있지 않다", async () => {
  const dir = new URL("../tests/", import.meta.url);
  const files = (await readdir(dir)).filter((name) => name.endsWith(".test.mjs"));
  const offenders = [];
  for (const name of files) {
    if (name === SELF) continue;
    const source = await readFile(new URL(name, dir), "utf8");
    const stripped = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    if (/function encrypt(?:Status|edStatus)/.test(stripped)) offenders.push(`${name}: 함수 사본`);
    if (/pbkdf2Sync\(/.test(stripped)) offenders.push(`${name}: crypto 직접 사용`);
    if (FIXTURE_USERS.test(stripped) && !/from "\.\/lib\/office-mocks\.mjs"/.test(stripped)) {
      offenders.push(`${name}: 공용 픽스처를 가져오지 않음`);
    }
  }
  assert.deepEqual(offenders, [], "상태 픽스처는 tests/lib/office-mocks.mjs 한 벌만 씁니다:\n" + offenders.join("\n"));
});

test("공용 픽스처를 쓰는 파일이 실제로 있다(가드가 빈 검사가 되지 않게)", async () => {
  const dir = new URL("../tests/", import.meta.url);
  const files = (await readdir(dir)).filter((name) => name.endsWith(".test.mjs"));
  const users = [];
  for (const name of files) {
    if (name === SELF) continue;
    const source = await readFile(new URL(name, dir), "utf8");
    if (FIXTURE_USERS.test(source)) users.push(name);
  }
  assert.ok(users.length >= 10, `공용 픽스처 사용 파일이 ${users.length}개뿐입니다: ${users.join(", ")}`);
});

test("열린 작업 목록 읽기 헬퍼 사본(listText)이 남아 있지 않다", async () => {
  const dir = new URL("../tests/", import.meta.url);
  const files = (await readdir(dir)).filter((name) => name.endsWith(".test.mjs"));
  const offenders = [];
  for (const name of files) {
    if (name === SELF) continue;
    const source = await readFile(new URL(name, dir), "utf8");
    if (/\blistText\b/.test(source)) offenders.push(name);
  }
  assert.deepEqual(offenders, [], "expectText(page, \"#dash-open-tasks\", pattern) 로 쓰세요:\n" + offenders.join("\n"));
});

test("배포 캐시 표식은 Round 54 배포(gc131·sw v231)보다 내려가지 않는다", async () => {
  await assertCacheVersions(assert, { minGc: 131, minSw: 231, label: "Round 54" });
});
