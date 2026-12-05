/* Round 50 — 2단계 [단순화·효율] 13사이클: 대시보드·토스트의 남은 단일 읽기를 안정 대기로.

   Round 48~49 는 늦게 그려지는 라벨(취소 확인·거절 배지·백오프)을 `waitForFunction` 으로
   기다리게 고쳤다. 그러나 대시보드 건수·목록·토스트에는 `await readText(page, ...)` 한 번으로
   단언하는 자리가 남아 있었다. 그 한 번의 읽기는 목록 응답·기기 저장·다시 그리기 사이에 끼면
   이전 값(3건)이나 빈 토스트를 읽어 라운드와 무관하게 깨진다.

   이 파일이 고정하는 것:
   1. `tests/lib/stable-text.mjs` 의 `escapeRegExp` 가 정규식 특수문자를 그대로 매칭한다.
   2. 대시보드 건수·목록·토스트를 읽던 네 파일에 단일 읽기(`await readText(page, "#dash-…")`)가
      남아 있지 않다 — 다시 들어오면 여기서 잡는다.
   3. 캐시 표식이 `gc127`·`sw v227` 이상이고 index.html·sw.js 가 같은 버전을 가리킨다.
*/

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { assertCacheVersions } from "./lib/cache-version.mjs";
import { escapeRegExp } from "./lib/stable-text.mjs";

const CONVERTED = [
  "round25-open-memos.test.mjs",
  "round27-memo-resync.test.mjs",
  "round28-memo-conflict.test.mjs",
  "round32-memo-refresh-race.test.mjs"
];
const SINGLE_READ = /await page\.textContent\("(?:#dash-[a-z-]+|#toast)"\)/g;

test("escapeRegExp 는 정규식 특수문자를 글자 그대로 매칭한다", () => {
  assert.equal(escapeRegExp("4건"), "4건");
  assert.equal(escapeRegExp("a.b*c"), "a\\.b\\*c");
  assert.equal(escapeRegExp("(1)"), "\\(1\\)");
  assert.match("a.b*c", new RegExp(`^${escapeRegExp("a.b*c")}$`));
});

test("대시보드·토스트에 단일 읽기 textContent 가 남아 있지 않다", async () => {
  const leftovers = [];
  for (const name of CONVERTED) {
    const source = await readFile(new URL(`./${name}`, import.meta.url), "utf8");
    for (const match of source.matchAll(SINGLE_READ)) leftovers.push(`${name}: ${match[0]}`);
  }
  assert.deepEqual(leftovers, [], "waitText/waitTextEquals 로 안정 대기한 뒤 읽으세요: " + leftovers.join(", "));
});

test("안정 대기 헬퍼가 네 파일에서 실제로 쓰인다", async () => {
  for (const name of ["round25-open-memos.test.mjs", "round27-memo-resync.test.mjs", "round28-memo-conflict.test.mjs", "round32-memo-refresh-race.test.mjs"]) {
    const source = await readFile(new URL(`./${name}`, import.meta.url), "utf8");
    assert.match(source, /from "\.\/lib\/stable-text\.mjs"/, `${name} 이 헬퍼를 쓰지 않습니다`);
  }
});

test("큰 e2e 의 첫 탭 토스트도 안정 대기를 쓴다", async () => {
  const source = await readFile(new URL("./unlocked-e2e.test.mjs", import.meta.url), "utf8");
  assert.match(source, /from "\.\/lib\/stable-text\.mjs"/);
  /* Round 54 — 기다림+단언은 `expectText` 하나로 모았다(같은 식을 두 번 적지 않는다). */
  assert.match(source, /expectText\(page, "#toast", \/한 번 더 누르면\/\)/);
  assert.match(source, /expectText\(page, "#dash-events-note"/);
});

test("캐시 표식이 gc127·sw v227 이상이고 파일끼리 같은 버전이다", async () => {
  /* Round 51 — 정확한 값을 못 박으면 라운드마다 이 테스트를 고쳐야 한다(파일 간 일치는 헬퍼가 본다). */
  await assertCacheVersions(assert, { minGc: 127, minSw: 227, label: "Round 50" });
});
