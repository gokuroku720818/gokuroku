import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { assertCacheVersions } from "./lib/cache-version.mjs";
import { REPO_ROOT } from "../scripts/gen-contract-module.mjs";

/* Round 72 — 4단계 [레드팀] 16사이클: 정렬 키 센티널 분리 · Date.parse 우회 차단 · 연-월 두 층.

   이 파일이 고정하는 계약
   1. `stampMs` 는 읽을 수 없는 값에 **null**, `1970-01-01T00:00:00Z`(epoch 0)에 **0** 을 돌려준다
      (계약 `instant.sentinel`). 정렬은 `stampSortMs` 가 null 을 -Infinity 로 보낸다.
   2. 계약 밖 표기(`Dec 6, 2026`·`2026/12/06`)는 `Date.parse` 로 새지 않는다 — 서버가 버리는 값을
      화면만 읽어 정렬·D-Day 가 갈리던 길을 닫는다.
   3. BOM·제로폭 공백·NUL·소수 7자리는 거부하고, 끝 공백·끝 줄바꿈은 다듬는다(계약 `instant.edge_noise`).
   4. 마감의 연-월은 **값은 그대로, 마감 날짜는 그 달 말일**(계약 `deadline.month_cases`)이고,
      날짜 뒤에 계약 밖 꼬리가 붙은 값은 마감으로 그리지 않는다.
*/

const contract = JSON.parse(await readFile(join(REPO_ROOT, "contracts", "ssalmeok.contract.json"), "utf8"));
const appSource = await readFile(join(REPO_ROOT, "app.js"), "utf8");
const CASES = contract.instant.golden_cases;
const MONTH_CASES = contract.deadline.month_cases;

function extractFn(name) {
  const start = appSource.indexOf("function " + name + "(");
  assert.ok(start >= 0, `${name} 함수를 찾지 못했습니다`);
  const open = appSource.indexOf("{", start);
  let depth = 0;
  for (let index = open; index < appSource.length; index += 1) {
    if (appSource[index] === "{") depth += 1;
    else if (appSource[index] === "}") {
      depth -= 1;
      if (depth === 0) return appSource.slice(start, index + 1);
    }
  }
  throw new Error(`${name} 함수 본문이 닫히지 않았습니다`);
}

function buildApi(names, prelude = "") {
  return new Function(
    prelude + names.map(extractFn).join("\n") +
      "\nreturn {" + names.map((name) => `${name}: ${name}`).join(", ") + "};"
  )();
}

const api = buildApi(["stampMs", "stampSortMs", "evDateClean", "evDueDate"], [
  `var INSTANT_OFFSET_MAX_MINUTES = ${contract.instant.offset_max_minutes};`,
  "var EV_DUE_YEAR_MIN = 1900, EV_DUE_YEAR_MAX = 2100;",
  "function pad2(n){ return (n < 10 ? \"0\" : \"\") + n; }",
].join("\n"));

// ── 0. 캐시 버전 ──────────────────────────────────────────────────────
test("캐시 버전이 gc145/sw v245 이상이고 세 파일이 같다", async () => {
  const v = await assertCacheVersions(assert, { minGc: 145, minSw: 245, label: "round72" });
  assert.equal(v.swVersion, v.gc + 100);
});

// ── 1. 계약 v14 — 센티널·하한·레드팀 입력 ────────────────────────────
test("계약 v14 가 센티널 둘과 골든 표 39행을 정한다", () => {
  assert.ok(contract.version >= 14, `계약 버전: ${contract.version}`);
  assert.ok(CASES.length >= 39, `골든 표 ${CASES.length}행`);
  assert.equal(contract.instant.golden_min_rows, 39);
  assert.equal(contract.instant.sentinel.unreadable, null);
  assert.equal(contract.instant.sentinel.epoch_zero, 0);
  assert.ok(contract.instant.edge_noise.reject_chars.includes("\ufeff"));
  assert.ok(contract.instant.edge_noise.reject_chars.includes("\u200b"));
});

test("골든 표 39행을 stampMs 가 전부 같은 답으로 읽는다", () => {
  for (const row of CASES) {
    const got = api.stampMs(row.input);
    if (row.valid) {
      assert.equal(got, Date.parse(row.kst), `stampMs(${JSON.stringify(row.input)}) = ${got}, 기대 ${row.kst}`);
    } else {
      assert.equal(got, null, `거부해야 할 값을 읽었습니다: ${JSON.stringify(row.input)} → ${got}`);
    }
  }
});

// ── 2. 센티널 분리 ───────────────────────────────────────────────────
test("epoch 0 은 0, 읽을 수 없는 값은 null — 정렬은 null 을 가장 이른 자리로 보낸다", () => {
  assert.equal(api.stampMs("1970-01-01T00:00:00Z"), 0);
  assert.equal(api.stampMs("1969-12-31T23:59:59Z"), -1000);
  assert.equal(api.stampMs("그날"), null);
  assert.equal(api.stampMs(""), null);
  assert.equal(api.stampMs(null), null);
  assert.equal(api.stampMs({}), null);
  assert.equal(api.stampSortMs("그날"), -Infinity);
  assert.equal(api.stampSortMs("1970-01-01T00:00:00Z"), 0);

  /* 최신순 정렬에서 읽을 수 없는 값은 맨 뒤 — epoch 0 은 자기 자리(가장 이르다). */
  const rows = [
    { id: "bad", at: "그날" },
    { id: "epoch", at: "1970-01-01T00:00:00Z" },
    { id: "new", at: "2026-12-06T08:26:00+09:00" },
  ];
  const sorted = rows.slice().sort((a, b) => api.stampSortMs(b.at) - api.stampSortMs(a.at)).map((row) => row.id);
  assert.deepEqual(sorted, ["new", "epoch", "bad"]);
});

// ── 3. Date.parse 우회 차단 ──────────────────────────────────────────
test("계약 밖 표기는 Date.parse 로 새지 않는다", () => {
  /* 예전에는 정규식이 맞지 않으면 `Date.parse(s)` 로 넘겼다. 브라우저마다 받는 모양이 달라
     서버(거부)와 화면(정렬)이 갈렸다. */
  for (const text of ["Dec 6, 2026", "2026/12/06 08:26:00", "Thu, 06 Dec 2026 08:26:00 GMT", "2026-12", "12/06/2026"]) {
    assert.equal(api.stampMs(text), null, `계약 밖 표기를 읽었습니다: ${JSON.stringify(text)}`);
  }
  assert.doesNotMatch(extractFn("stampMs"), /Date\.parse\(/, "stampMs 가 아직 Date.parse 폴백을 씁니다");
});

test("BOM·제로폭·NUL·소수 7자리는 거부하고 끝 공백·줄바꿈은 다듬는다", () => {
  for (const text of [
    "\ufeff2026-12-06T08:26:00+09:00",
    "\u200b2026-12-06T08:26:00+09:00",
    "2026-12-06T08:26:00\u0000",
    "2026-12-06T08:26:00.1234567+09:00",
    "2026-12-06T08:26\u0000:00",
  ]) {
    assert.equal(api.stampMs(text), null, `깨진 값을 읽었습니다: ${JSON.stringify(text)}`);
  }
  const base = Date.parse("2026-12-06T08:26:00+09:00");
  assert.equal(api.stampMs("2026-12-06T08:26:00+09:00 "), base);
  assert.equal(api.stampMs("2026-12-06T08:26:00+09:00\n"), base);
  assert.equal(api.stampMs("2026-12-06T8:26:00"), base);
});

// ── 4. 연-월 마감의 두 층 ────────────────────────────────────────────
test("계약 month_cases 의 due 와 evDueDate 가 같다 — 값은 YYYY-MM, 마감은 그 달 말일", () => {
  assert.equal(contract.deadline.month_only.kept, "YYYY-MM");
  assert.equal(contract.deadline.month_only.due, "month_end");
  for (const row of MONTH_CASES) {
    assert.match(row.kept, /^\d{4}-\d{2}$/);
    assert.equal(api.evDueDate(row.input), row.due, `evDueDate(${JSON.stringify(row.input)})`);
  }
});

test("날짜 뒤 계약 밖 꼬리는 마감으로 그리지 않는다(백엔드와 같은 빈 값)", () => {
  assert.equal(api.evDueDate("2026-12-31 추가 모집"), "");
  assert.equal(api.evDueDate("2026-12-06T08:26:00.1234567+09:00"), "");
  assert.equal(api.evDueDate("\ufeff2026-12-06"), "");
  assert.equal(api.evDueDate("2026-12-06\u0000"), "");
  /* 실제 볼트 표기는 그대로 읽는다. */
  assert.equal(api.evDueDate("2026-12-31(회차)"), "2026-12-31");
  assert.equal(api.evDueDate("2027-01 초"), "2027-01-31");
  assert.equal(api.evDueDate("2027년 1월호"), "2027-01-31");
  assert.equal(api.evDueDate("2026-12"), "2026-12-31");
});

// ── 5. 호출부 — 센티널을 숫자처럼 쓰지 않는다 ─────────────────────────
test("기다림 판정·지운 시각 판정이 null 을 0 으로 삼키지 않는다", () => {
  assert.match(appSource, /createdMs !== null && createdMs >= since/, "기다림 판정이 null 을 통과시킵니다");
  assert.match(appSource, /stamp !== null && stamp > gcClearedAt/, "지운 시각 판정이 null 을 통과시킵니다");
  assert.match(appSource, /if \(!best \|\| stampSortMs\(row\.created_at\) > stampSortMs\(best\.created_at\)\)/, "뉴스 최신 선택이 정렬용 키를 쓰지 않습니다");
});
