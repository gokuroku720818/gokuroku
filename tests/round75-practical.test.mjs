import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { REPO_ROOT } from "../scripts/gen-contract-module.mjs";
import { kstDayText, kstToday } from "./lib/kst-day.mjs";

/* Round 75 — 3단계 [실전성·완성도] 16사이클: 고정 날짜 픽스처의 회전 감시.

   2026-12-07 자정에 `prize-events`·`unlocked-e2e` 의 고정 마감일이 과거가 되며 main 테스트가
   실제로 뒤집혔다. 원인은 '앞으로 올 마감'을 **고정 날짜**로 적은 픽스처다 — 그 날이 지나는 순간
   판정(앞/뒤)이 뒤집힌다. 이 테스트는 테스트 소스에 **미래의 `deadline:` 날짜 리터럴**이 다시
   들어오는 것을 막는다. 상대 날짜(`kstDayText`)나 파서 골든 표(문자열 배열)로 적으면 걸리지 않는다.

   과거 날짜는 고정해도 안전하다(계속 과거다). 그래서 오늘보다 **뒤**인 날짜만 본다 — 내일 모레의
   날짜가 오늘의 판정을 바꾸는 순간이 함정이다.
*/

const FILES = [
  "tests/prize-events.test.mjs",
  "tests/round41-ssalmeok.test.mjs",
  "tests/round42-ssalmeok-interactive.test.mjs",
  "tests/round43-frontend-hardening.test.mjs",
  "tests/round44-prize-dedupe-and-ssal-source.test.mjs",
  "tests/round45-prize-key-precision.test.mjs",
  "tests/round48-redteam-load.test.mjs",
  "tests/unlocked-e2e.test.mjs",
];

/* `deadline: "2026-12-20"` / `deadline: "2026-12-20 23:30"` 같은 **날짜 리터럴**만 잡는다.
   변수(`deadline: PRIZE_DUE`)·계산식은 잡지 않는다. */
const DEADLINE_LITERAL = /deadline\s*:\s*["'](20\d{2}-\d{2}-\d{2})(?:[ T][^"']*)?["']/g;

function literalsIn(source) {
  const found = [];
  for (const match of source.matchAll(DEADLINE_LITERAL)) found.push(match[1]);
  return [...new Set(found)];
}

test("kstDayText 는 KST 자정 기준 상대 날짜다", () => {
  /* KST 2026-12-07 00:30 = UTC 2026-12-06 15:30 — UTC 기기에서도 '오늘'은 12-07 이다. */
  const now = Date.parse("2026-12-06T15:30:00Z");
  assert.equal(kstToday(now), "2026-12-07");
  assert.equal(kstDayText(0, now), "2026-12-07");
  assert.equal(kstDayText(-1, now), "2026-12-06");
  assert.equal(kstDayText(3, now), "2026-12-10");
  /* 연·월 경계도 굴러간다. */
  assert.equal(kstDayText(31, Date.parse("2026-12-20T00:00:00+09:00")), "2027-01-20");
});

test("테스트 픽스처에 미래의 deadline 날짜 리터럴이 없다 — 상대 날짜를 쓴다", async () => {
  const today = kstToday();
  const offenders = [];
  for (const file of FILES) {
    const source = await readFile(join(REPO_ROOT, file), "utf8");
    for (const date of literalsIn(source)) {
      if (date > today) offenders.push(`${file}: ${date}`);
    }
  }
  assert.deepEqual(offenders, [],
    `미래의 고정 마감일이 있습니다 — kstDayText(offset) 로 바꾸세요 (오늘 ${today}):\n  ` + offenders.join("\n  "));
});

test("감시가 실제로 날짜 리터럴을 잡는다(빈 검사 아님)", async () => {
  /* 파서가 조용히 아무것도 못 잡으면 위 테스트는 영원히 통과한다 — 규칙 자체를 확인한다. */
  assert.deepEqual(literalsIn('{ deadline: "2099-01-02", event: "x" }'), ["2099-01-02"]);
  assert.deepEqual(literalsIn('{ deadline: "2099-01-02 23:30" }'), ["2099-01-02"]);
  assert.deepEqual(literalsIn('{ deadline: PRIZE_DUE }'), []);
  assert.deepEqual(literalsIn('{ draw_date: "2099-01-02" }'), []);
  const app = await readFile(join(REPO_ROOT, "app.js"), "utf8");
  assert.ok(app.length > 0);
});
