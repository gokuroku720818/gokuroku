import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

import { assertCacheVersions } from "./lib/cache-version.mjs";
import { REPO_ROOT } from "../scripts/gen-contract-module.mjs";

/* Round 74 — 2단계 [단순화·효율] 16사이클: 뉴스 시트 날짜를 KST 하루 한 축으로.

   Round 73 은 `newsDateValue` 의 `Date.parse` 를 공통 파서로 바꿨지만, 시트 날짜는 여전히
   **세 정규식**(한국어·슬래시·미국식)과 **브라우저 달력 자정**(`new Date(y, m-1, d)`)에 기대고
   있었고, `newsRecent` 의 '최근 N일' 창도 기기 달력으로 잘렸다. 그래서

   1. 표기는 정규식 **하나**(`SHEET_DAY_RE`)가 읽고, 순간 표기(ISO·오프셋)만 공통 파서가 읽는다.
   2. 그 날의 자정은 기기 시간대가 아니라 **KST** 다 — UTC 기기와 KST 기기가 같은 답을 낸다.
   3. 순간 표기는 적힌 날짜가 아니라 **한국 날짜**로 내려 앉는다(계약 골든 표 `due` 와 같은 규칙).
   4. '최근 N일' 창도 KST 하루 경계로 계산한다.
   5. 캐시 표식은 gc147 / sw v247 이상이고 세 파일이 같다.
*/

const contract = JSON.parse(await readFile(join(REPO_ROOT, "contracts", "ssalmeok.contract.json"), "utf8"));
const appSource = await readFile(join(REPO_ROOT, "app.js"), "utf8");

const KST_MS = 9 * 60 * 60 * 1000;
const kstDay = (y, m, d) => Date.UTC(y, m - 1, d) - KST_MS;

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

/* 모듈 수준 `var 이름 = …;` 한 줄 — 상수를 테스트 쪽에 손으로 다시 적지 않고 원문에서 가져온다. */
function extractVar(name) {
  const match = appSource.match(new RegExp("^\\s*var " + name + " = .*;.*$", "m"));
  assert.ok(match, `${name} 선언을 찾지 못했습니다`);
  return match[0].trim();
}

function buildApi(names, extraVars = []) {
  return new Function(
    [
      `var INSTANT_OFFSET_MAX_MINUTES = ${contract.instant.offset_max_minutes};`,
          extractVar("KST_OFFSET_MS"),
      extractVar("SHEET_DAY_RE"),
      "var newsRows = [];",
      ...extraVars,
      ...names.map(extractFn),
      "return {" + names.map((name) => `${name}: ${name}`).join(", ") + ", newsRows: newsRows};",
    ].join("\n")
  )();
}

const api = buildApi(["stampMs", "kstDayMs", "kstDayOf", "kstDayStart", "newsDateValue", "newsRecent"]);

// ── 0. 캐시 버전 ──────────────────────────────────────────────────────
test("캐시 버전이 gc147/sw v247 이상이고 세 파일이 같다", async () => {
  const v = await assertCacheVersions(assert, { minGc: 147, minSw: 247, label: "round74" });
  assert.equal(v.swVersion, v.gc + 100);
});

// ── 1. 한 축 — 시트 날짜의 자정은 KST ─────────────────────────────────
test("시트 날짜는 기기 시간대가 아니라 KST 자정으로 내려앉는다", () => {
  assert.equal(api.kstDayMs(2026, 12, 6), kstDay(2026, 12, 6));
  assert.equal(api.kstDayMs(2026, 12, 6), Date.parse("2026-12-06T00:00:00+09:00"));
  /* 실행 기기 시간대와 무관하다 — KST 기기든 UTC 기기든 같은 값이고, 기기 달력 자정
     (`new Date(2026, 11, 6)`)을 쓰는 구현은 UTC 기기에서 9시간 어긋난다(아래 시간대 대조 테스트). */
  assert.equal(api.kstDayMs(2026, 2, 30), 0, "달력에 없는 날은 0");
  assert.equal(api.kstDayMs(2024, 2, 29), kstDay(2024, 2, 29));
});

test("시트 표기는 한 정규식이 읽고, 시간이 붙어도 그 날이다", () => {
  for (const text of ["2026.12.06", "2026-12-06", "2026년 12월 6일", "12/06/2026", "2026/12/06"]) {
    assert.equal(api.newsDateValue(text), kstDay(2026, 12, 6), `newsDateValue(${JSON.stringify(text)})`);
  }
  assert.equal(api.newsDateValue("2026-12-06 08:26"), kstDay(2026, 12, 6));
  assert.equal(api.newsDateValue("2026-12-06 8:26:00"), kstDay(2026, 12, 6), "한 자리 시도 그 날");
  assert.equal(api.newsDateValue("2026.12.06 23:30"), kstDay(2026, 12, 6), "시트의 시각은 KST 벽시계");
  assert.equal(api.newsDateValue("2026-12-06 (수)"), kstDay(2026, 12, 6), "꼬리 주석이 붙어도 그 날");
});

test("순간 표기는 적힌 날짜가 아니라 한국 날짜로 내려앉는다", () => {
  /* 계약 `instant.golden_cases` 의 `due` 규칙과 같은 답 — UTC 23:26 은 KST 로 다음 날이다. */
  assert.equal(api.newsDateValue("2026-12-05T23:26:00Z"), kstDay(2026, 12, 6));
  assert.equal(api.newsDateValue("2026-12-06T08:26:00+09:00"), kstDay(2026, 12, 6));
  assert.equal(api.newsDateValue("2026-12-06T00:30:00+09:00"), kstDay(2026, 12, 6));
  /* KST 00:30 은 UTC 로 전날 15:30 — 적힌 12-07 이 아니라 12-07(한국) 이다. */
  assert.equal(api.newsDateValue("2026-12-06T15:30:00Z"), kstDay(2026, 12, 7));
});

test("읽을 수 없는 값은 0 — 시트 파서가 화면만 성한 날짜를 만들지 않는다", () => {
  for (const bad of ["", null, undefined, "그날", "2026-02-30", "2026.02.30", "2026-12",
    "Dec 6, 2026", "Thu, 06 Dec 2026 08:26:00 GMT", "\ufeff2026-12-06", "2026-12-06\u0000"]) {
    assert.equal(api.newsDateValue(bad), 0, `newsDateValue(${JSON.stringify(bad)})`);
  }
});

test("엑셀 일련번호도 같은 축 — 그 날의 KST 자정", () => {
  const serial = Math.round((Date.UTC(2026, 11, 6) - Date.UTC(1899, 11, 30)) / 86400000);
  assert.equal(api.newsDateValue(String(serial)), kstDay(2026, 12, 6));
  assert.equal(api.newsDateValue(1000), 0, "일련번호 범위 밖 숫자는 날짜가 아니다");
});

// ── 2. '최근 N일' 창도 KST 하루 경계 ──────────────────────────────────
test("newsRecent 의 하루 경계는 KST 자정이다", () => {
  /* KST 12-07 00:30 = UTC 12-06 15:30 — UTC 기기에서 '오늘'은 아직 12-06 이지만 KST 는 12-07 이다. */
  const now = Date.parse("2026-12-06T15:30:00Z");
  assert.equal(api.kstDayStart(0, now), kstDay(2026, 12, 7));
  assert.equal(api.kstDayStart(1, now), kstDay(2026, 12, 8));
  assert.equal(api.kstDayStart(-6, now), kstDay(2026, 12, 1));
});

test("newsRecent(days) 는 오늘부터 days-1 일 전까지, 내일은 넣지 않는다", () => {
  /* 실제 now 를 쓰는 함수라 경계는 '한국 오늘'에서 계산해 고정한다. */
  const today = api.kstDayStart(0);
  const dateAt = (offset) => {
    const d = new Date(today + offset * 86400000 + KST_MS); // KST 자정 → 그 날의 KST 날짜
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
  };
  api.newsRows.length = 0;
  api.newsRows.push(
    { date: dateAt(0), title: "오늘" },
    { date: dateAt(-6), title: "6일 전" },
    { date: dateAt(-7), title: "7일 전" },
    { date: dateAt(1), title: "내일" }
  );
  const week = api.newsRecent(7).map((row) => row.title);
  assert.deepEqual(week, ["오늘", "6일 전"], `최근 7일: ${week.join(",")}`);
  const three = api.newsRecent(3).map((row) => row.title);
  assert.deepEqual(three, ["오늘"], `최근 3일: ${three.join(",")}`);
});

// ── 3. 구조 — 세 정규식·로컬 자정이 남아 있지 않다 ────────────────────
test("뉴스 날짜 경로에는 날짜 정규식이 하나이고, 로컬 자정 생성이 없다", () => {
  assert.equal((appSource.match(/SHEET_DAY_RE/g) || []).length, 2, "정규식 선언 1 + 사용 1");
  const body = extractFn("newsDateValue");
  assert.doesNotMatch(body, /new Date\(Number\(/, "로컬 자정 생성이 남아 있습니다");
  assert.match(body, /stampMs\(/, "순간 표기는 공통 파서로 읽어야 합니다");
  assert.match(body, /kstDayMs\(/, "시트 표기는 KST 축으로 내려앉아야 합니다");
  const recent = extractFn("newsRecent");
  assert.match(recent, /kstDayStart\(/, "최근 N일 창이 KST 경계를 쓰지 않습니다");
  assert.doesNotMatch(recent, /now\.getFullYear\(\)/, "기기 달력 창이 남아 있습니다");
});

// ── 4. 기기 시간대와 무관 — 두 시간대에서 같은 답 ─────────────────────
test("UTC 기기와 KST 기기가 같은 답을 낸다(시간대 비대칭 제거)", () => {
  const probe = `
const fs = require("node:fs");
const src = fs.readFileSync(${JSON.stringify(join(REPO_ROOT, "app.js"))}, "utf8");
function fn(name){const s=src.indexOf("function "+name+"(");const o=src.indexOf("{",s);let d=0;for(let i=o;i<src.length;i+=1){if(src[i]==="{")d+=1;else if(src[i]==="}"){d-=1;if(d===0)return src.slice(s,i+1);}}}
function vr(name){return src.split(String.fromCharCode(10)).find((x)=>x.trim().startsWith("var "+name+" ")).trim();}
const api = new Function([vr("KST_OFFSET_MS"),vr("SHEET_DAY_RE"),
  "var INSTANT_OFFSET_MAX_MINUTES=${contract.instant.offset_max_minutes};",
  fn("stampMs"),fn("kstDayMs"),fn("kstDayOf"),fn("kstDayStart"),fn("newsDateValue"),
  "return {newsDateValue:newsDateValue,kstDayStart:kstDayStart};"].join("\\n"))();
const inputs = ["2026.12.06","2026년 12월 6일","12/06/2026","2026-12-06 08:26","2026-12-05T23:26:00Z","2026-12-06T15:30:00Z"];
console.log(JSON.stringify({values: inputs.map((t) => api.newsDateValue(t)), start: api.kstDayStart(0, Date.parse("2026-12-06T15:30:00Z"))}));
`;
  const run = (tz) => execFileSync(process.execPath, ["-e", probe], {
    cwd: REPO_ROOT,
    env: { ...process.env, TZ: tz },
    encoding: "utf8",
  }).trim();
  const utc = run("UTC");
  const seoul = run("Asia/Seoul");
  assert.equal(utc, seoul, `UTC: ${utc}\nKST: ${seoul}`);
  const parsed = JSON.parse(utc);
  assert.deepEqual(parsed.values.slice(0, 4), [kstDay(2026, 12, 6), kstDay(2026, 12, 6), kstDay(2026, 12, 6), kstDay(2026, 12, 6)]);
});
