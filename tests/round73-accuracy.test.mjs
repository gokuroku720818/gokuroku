import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { assertCacheVersions } from "./lib/cache-version.mjs";
import { REPO_ROOT } from "../scripts/gen-contract-module.mjs";

/* Round 73 — 1단계 [정확성·논리] 16사이클: 남은 `Date.parse` 흡수.

   Round 72 는 화면 정렬 키(`stampMs`)에서 `Date.parse` 폴백을 걷어냈지만, 같은 화면의 다른
   시각 경로 네 곳은 아직 그대로였다 — `ktMs`(카톡), `pickleActTimeMs`(폰 피클 활동),
   `healthServerAt`(서버 관측 시각), `newsDateValue`(뉴스 시트 날짜).

   1. 그 네 곳은 이제 **계약 `instant.golden_cases` 한 표**를 읽는 공통 파서(`stampMs`)로만
      문자열을 읽는다. 골든 표 전 행(39+)에 대해 `ktMs`·`pickleActTimeMs` 가 `stampMs` 와 같은 답.
   2. 오프셋 없는 값은 **KST** 다 — UTC 브라우저에서 `2026-12-06 08:26` 이 9시간 이르게 정렬되던
      비대칭(서버는 KST, 화면은 브라우저 시간대)이 사라진다.
   3. 읽을 수 없는 값은 0(정렬 키의 '모름') — `null` 센티널은 `stampMs` 의 것이고, 이 호출부들은
      숫자를 기대한다.
   4. 화면 스크립트(app.js)의 **코드 줄**에는 `Date.parse(` 가 없다(주석의 설명은 남는다).
*/

const contract = JSON.parse(await readFile(join(REPO_ROOT, "contracts", "ssalmeok.contract.json"), "utf8"));
const appSource = await readFile(join(REPO_ROOT, "app.js"), "utf8");
const CASES = contract.instant.golden_cases;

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

/* Round 74 — 화면의 KST 축이 모듈 상수 하나(`KST_OFFSET_MINUTES`)로 모였다. 날짜 정규식·상수는
   테스트에 다시 적지 않고 app.js 원문에서 그대로 가져온다(사본이 갈라지지 않게). */
function extractVar(name) {
  const match = appSource.match(new RegExp("^\\s*var " + name + " = .*;.*$", "m"));
  assert.ok(match, `${name} 선언을 찾지 못했습니다`);
  return match[0].trim();
}

const api = buildApi(["stampMs", "ktMs", "pickleActTimeMs", "newsDateValue", "kstDayMs", "kstDayOf"], [
  `var INSTANT_OFFSET_MAX_MINUTES = ${contract.instant.offset_max_minutes};`,
  extractVar("KST_OFFSET_MS"),
  extractVar("SHEET_DAY_RE"),
].join("\n"));

const KST = "+09:00";
const kstMs = (text) => Date.parse(text + KST);

// ── 0. 캐시 버전 ──────────────────────────────────────────────────────
test("캐시 버전이 gc146/sw v246 이상이고 세 파일이 같다", async () => {
  const v = await assertCacheVersions(assert, { minGc: 146, minSw: 246, label: "round73" });
  assert.equal(v.swVersion, v.gc + 100);
});

// ── 1. 한 표 — 카톡·활동 시각도 골든 표 전 행에 같은 답 ──────────────────
test("골든 표 전 행을 ktMs·pickleActTimeMs 가 stampMs 와 같은 답으로 읽는다", () => {
  assert.ok(CASES.length >= contract.instant.golden_min_rows, `골든 표 ${CASES.length}행`);
  for (const row of CASES) {
    const expected = row.valid ? Date.parse(row.kst) : 0; // 0 = 정렬 키의 '읽을 수 없음'
    assert.equal(api.ktMs(row.input), expected, `ktMs(${JSON.stringify(row.input)})`);
    assert.equal(api.pickleActTimeMs(row.input), expected, `pickleActTimeMs(${JSON.stringify(row.input)})`);
  }
});

test("네 시각 경로는 공통 파서(stampMs)로 위임하고 Date.parse 를 쓰지 않는다", () => {
  for (const name of ["ktMs", "pickleActTimeMs", "newsDateValue"]) {
    assert.match(extractFn(name), /stampMs\(/, `${name} 이 공통 파서를 쓰지 않습니다`);
    assert.doesNotMatch(extractFn(name), /Date\.parse\(/, `${name} 에 Date.parse 가 남아 있습니다`);
  }
  const health = extractFn("healthServerAt");
  assert.match(health, /stampMs\(/, "healthServerAt 이 공통 파서를 쓰지 않습니다");
  assert.match(health, /if \(ms === null\) return 0;/, "healthServerAt 이 읽을 수 없는 값을 버리지 않습니다");
  assert.doesNotMatch(health, /Date\.parse\(/, "healthServerAt 에 Date.parse 가 남아 있습니다");
});

test("app.js 코드 줄에는 Date.parse( 가 없다 — 주석 설명만 남는다", () => {
  const offenders = appSource.split("\n")
    .map((line, index) => ({ line: line.trim(), no: index + 1 }))
    .filter(({ line }) => !/^(\*|\/\*|\/\/)/.test(line) && /Date\.parse\(/.test(line));
  assert.deepEqual(offenders, [], `남은 Date.parse 호출: ${JSON.stringify(offenders)}`);
});

// ── 2. 오프셋 없는 값은 KST — 브라우저 시간대와 무관 ────────────────────
test("오프셋 없는 카톡·활동 시각은 한국 시각으로 읽는다(TZ 비대칭 제거)", () => {
  /* 이 단언은 KST 기기에서도, UTC CI 에서도 같다 — 기대값이 실행 환경 시간대가 아니라 KST 로
     계산되기 때문이다. 예전 구현(local Date())은 UTC 러너에서 9시간 이른 값을 냈다. */
  assert.equal(api.ktMs("2026-12-06 08:26:00"), kstMs("2026-12-06T08:26:00"));
  assert.equal(api.ktMs("2026-12-06 08:26"), kstMs("2026-12-06T08:26:00"));
  assert.equal(api.ktMs("2026-12-06"), kstMs("2026-12-06T00:00:00"));
  assert.equal(api.pickleActTimeMs("2026-12-04 09:00"), kstMs("2026-12-04T09:00:00"));
  assert.equal(api.pickleActTimeMs("2026-12-04"), kstMs("2026-12-04T00:00:00"));
  /* 오프셋·Z 가 있으면 그 표기를 따른다 — 서버(`received_at`)가 주는 모양. */
  assert.equal(api.ktMs("2026-12-06T11:11:46+00:00"), kstMs("2026-12-06T20:11:46"));
  assert.equal(api.ktMs("2026-12-05T23:26:00Z"), kstMs("2026-12-06T08:26:00"));
  /* 숫자(밀리초)는 그대로 — 서버 `received_ms`. NaN·Infinity 는 0. */
  assert.equal(api.ktMs(1764983160000), 1764983160000);
  assert.equal(api.ktMs(NaN), 0);
  assert.equal(api.ktMs(Infinity), 0);
});

test("정렬 키의 '모름'은 0 이고 epoch 0 은 0 그대로다(카톡·활동 호출부 규칙)", () => {
  for (const bad of ["그날", "", null, {}, "Dec 6, 2026", "2026/12/06 08:26:00", "\ufeff2026-12-06"]) {
    assert.equal(api.ktMs(bad), 0, `ktMs(${JSON.stringify(bad)})`);
    assert.equal(api.pickleActTimeMs(bad), 0, `pickleActTimeMs(${JSON.stringify(bad)})`);
  }
  assert.equal(api.ktMs("1970-01-01T00:00:00Z"), 0);
  assert.equal(api.pickleActTimeMs("1970-01-01T00:00:00Z"), 0);
});

// ── 3. 뉴스 시트 날짜 — 시트 표기는 살리고 계약 밖 표기는 버린다 ───────────
test("뉴스 시트의 사람 표기는 그대로 읽고, Date.parse 만 받던 표기는 버린다", () => {
  /* 시트에 실제로 적히는 세 표기 — 카드가 날짜(일 단위)로만 그리므로 그 날의 **KST 자정**이다.
     (Round 74 — 기기 달력 자정에서 KST 축으로 바뀌었다: UTC 기기에서 하루가 9시간 어긋나지 않게.) */
  const day = Date.UTC(2026, 11, 6) - 9 * 3600000;
  assert.equal(api.newsDateValue("2026.12.06"), day);
  assert.equal(api.newsDateValue("2026-12-06"), day);
  assert.equal(api.newsDateValue("2026년 12월 6일"), day);
  assert.equal(api.newsDateValue("12/06/2026"), day);
  /* ISO 표기도 카드에서는 '그 날' — 시각은 그리지 않는다(시트 계층의 규칙). */
  assert.equal(api.newsDateValue("2026-12-06T08:26:00+09:00"), day);
  assert.equal(api.newsDateValue("2026-12-06T08:26:00Z"), day);
  /* 달력에 없는 날짜는 시트 파서도 0 — 화면이 다음 달로 굴려 정렬하지 않는다. */
  assert.equal(api.newsDateValue("2026-02-30"), 0);
  assert.equal(api.newsDateValue("2026.02.30"), 0);
  /* `Date.parse` 만 받던 표기·BOM·NUL 은 이제 0. */
  for (const bad of ["Dec 6, 2026", "Thu, 06 Dec 2026 08:26:00 GMT", "\ufeff2026-12-06", "2026-12-06\u0000", "2026-12"]) {
    assert.equal(api.newsDateValue(bad), 0, `newsDateValue(${JSON.stringify(bad)})`);
  }
});

test("뉴스 시트의 엑셀 일련번호는 날짜로 남는다(레드팀 회귀)", () => {
  /* 예전 구현도 읽던 값이다 — Date.parse 를 걷어내며 함께 잃지 않았는지 본다. */
  const serial = Math.round((Date.UTC(2026, 11, 6) - Date.UTC(1899, 11, 30)) / 86400000);
  assert.equal(api.newsDateValue(String(serial)), Date.UTC(2026, 11, 6) - 9 * 3600000);
  assert.equal(api.newsDateValue(1000), 0, "일련번호 범위 밖 숫자는 날짜가 아니다");
});
