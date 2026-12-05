/* Round 52 — 4단계 [레드팀] 13사이클: e2e 단일 읽기 전수 금지와 상한·라운드 하드코딩 점검.

   Round 50 은 대시보드 네 파일에서 `page.textContent()` 한 번 읽기를 `waitText` 로 바꿨고,
   Round 51 은 토스트 두 곳만 상태 훅으로 바꿨다. 그런데 나머지 e2e 에는 같은 모양의 단일 읽기가
   수십 자리 남아 있었다 — 목록 응답·다시 그리기 사이에 끼면 이전 값을 읽고, 제품 결함이 아닌
   플레이크로 보인다. 이제 규칙은 하나다: **테스트는 `readText()`(안정 대기)만 쓴다.**

   이 파일이 전수로 고정하는 것:
   1. `tests/*.test.mjs` 어디에도 `page.textContent(...)` 직접 호출이 없다(주석 제외).
   2. 카톡 목록 상한은 `KT_INBOX_LIMIT` 한 곳 — `limit=300` 같은 숫자가 URL 마다 다시 적히지 않는다.
   3. 쌀먹 detail 상한은 계약이 정본 — 테스트가 300 을 다시 적지 않는다.
   4. 캐시 버전은 공용 헬퍼로만 확인하고, 이번 라운드 최소값(gc129·v229)을 지킨다.
*/

import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { assertCacheVersions } from "./lib/cache-version.mjs";
import { selfCheck } from "../scripts/contract-selfcheck.mjs";

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

/* 주석은 코드가 아니다 — 금지 패턴을 설명하는 문장까지 잡으면 가드가 거짓말을 한다. */
export function stripComments(source) {
  const noBlock = source.replace(/\/\*[\s\S]*?\*\//g, "");
  return noBlock
    .split("\n")
    .filter((line) => {
      const trimmed = line.trim();
      return !trimmed.startsWith("//") && !trimmed.startsWith("*");
    })
    .join("\n");
}

const SINGLE_READ = /(?:\bpage|opened\.page)\.textContent\s*\(/;

test("모든 e2e 가 textContent 단일 읽기 대신 readText 를 쓴다", async () => {
  const dir = new URL("../tests/", import.meta.url);
  const files = (await readdir(dir)).filter((name) => name.endsWith(".test.mjs"));
  const offenders = [];
  for (const name of files) {
    const source = stripComments(await readFile(new URL(name, dir), "utf8"));
    source.split("\n").forEach((line, index) => {
      if (SINGLE_READ.test(line)) offenders.push(`${name}:${index + 1} — ${line.trim()}`);
    });
  }
  assert.deepEqual(offenders, [], "단일 읽기는 경합에서 이전 값을 읽습니다. readText(page, selector, 기대값) 로 바꾸세요:\n" + offenders.join("\n"));
});

test("readText 는 기대 패턴이 필수이고, 패턴 없는 읽기는 readTextSettled 로 사유와 함께만 쓴다", async () => {
  const lib = await readFile(new URL("./lib/stable-text.mjs", import.meta.url), "utf8");
  assert.match(lib, /export async function readText\(page, selector, pattern, options = \{\}\)/);
  assert.match(lib, /if \(pattern === undefined \|\| pattern === null \|\| pattern === ""\)/, "패턴 없이 부르면 던진다");
  assert.match(lib, /export async function readTextSettled\(page, selector, why, options = \{\}\)/);
  assert.match(lib, /if \(typeof why !== "string" \|\| !why\.trim\(\)\)/, "사유 없는 안정 읽기는 던진다");
  assert.match(lib, /requestAnimationFrame/);
  assert.match(lib, /now === last/, "그리기 중간 값을 읽지 않도록 같은 값이 두 번 나올 때까지 기다린다");
});

test("카톡 목록 상한은 한 상수에서만 나온다", () => {
  const code = stripComments(app);
  assert.match(code, /var KT_INBOX_LIMIT = 300;/);
  assert.doesNotMatch(code, /limit=300/, "URL 마다 숫자를 다시 적지 않는다");
  const uses = code.match(/"&limit=" \+ KT_INBOX_LIMIT/g) || [];
  assert.equal(uses.length, 2, "첫 페이지와 이전 페이지가 같은 상한을 쓴다");
});

test("쌀먹 detail 상한은 계약이 정본이고 화면이 그 값을 쓴다", () => {
  const result = selfCheck();
  assert.deepEqual(result.problems, [], result.problems.join(" / "));
  const limit = Number(result.contract.detail_limit);
  assert.ok(limit >= 200, "상한이 계약에서 읽혀야 합니다");
  assert.equal(Number(result.contract.app_detail_limit), limit);
  assert.match(app, new RegExp(`var SSAL_INCOME_DETAIL_MAX = ${limit};`), "화면 상한이 계약과 같은 곳에서 확인되어야 합니다");
});

test("캐시 표식은 공용 헬퍼로 확인하고 gc129·v229 이상이다", async () => {
  await assertCacheVersions(assert, { minGc: 129, minSw: 229, label: "Round 52" });
});
