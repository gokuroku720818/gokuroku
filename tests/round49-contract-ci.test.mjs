import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { assertCacheVersions } from "./lib/cache-version.mjs";
import { canonicalJson, coreDigest, readAppPlaceholders, selfCheck, CONTRACT_REL, REPO_ROOT } from "../scripts/contract-selfcheck.mjs";
import { classifyPath, validateDiffBudget } from "../scripts/validate-change-set.mjs";
import { join } from "node:path";

/* Round 49 — 1단계 [정확성·논리] 13사이클: 표기 계약의 CI 내장과 단일 읽기 라벨 가드 확장.
 *
 * 이 파일이 고정하는 계약:
 * 1. `contracts/ssalmeok.contract.json` 이 저장소 하나로 스스로를 검증한다(지문·추첨일 표기·마감 규약).
 * 2. 화면(`app.js`)의 추첨일 표기 목록이 계약과 같고, 추첨일 자리는 `미공지`로 모아 보여 준다.
 * 3. `contracts/` 가 변경 허용 목록에 있어 계약 사본을 PR 로 올릴 수 있다(워크플로 수정 없이).
 * 4. 다른 e2e 의 단일 읽기 라벨도 "열린 채로 안정될 때까지" 기다린다(Round 48 가드 확장).
 * 5. 캐시 표식은 `gc126`·`sw v226` 이상이고 index.html·sw.js 가 같은 값을 가리킨다.
 */

const contractBytes = await readFile(join(REPO_ROOT, CONTRACT_REL));
const contract = JSON.parse(contractBytes.toString("utf8"));
const app = await readFile(join(REPO_ROOT, "app.js"), "utf8");

// ── 1. 계약 자가 검증 ─────────────────────────────────────────────────
test("계약이 형제 체크아웃 없이 스스로를 검증한다", () => {
  const result = selfCheck({ repo: REPO_ROOT });
  assert.deepEqual(result.problems, []);
  assert.equal(result.ok, true);
  assert.equal(result.contract.sha256, createHash("sha256").update(contractBytes).digest("hex"));
  assert.equal(result.contract.core_sha256, contract.fingerprint.value);
});

test("규칙 지문은 파이썬과 같은 정규화(정렬·공백 없음)로 계산된다", () => {
  const core = {};
  for (const key of contract.fingerprint.core_keys) core[key] = contract[key];
  assert.equal(typeof canonicalJson(core), "string");
  assert.equal(coreDigest(contract), "893ea3215f496ccd28cbbd5ca2141fb6efa55f478ebd6ddcbcec71c7fde7a1a3");
});

test("계약을 손으로 고치면 지문이 잡는다", () => {
  const broken = JSON.parse(JSON.stringify(contract));
  broken.amount_max = 1;
  const result = selfCheck({ repo: REPO_ROOT, contract: broken });
  assert.equal(result.ok, false);
  assert.ok(result.problems.some(problem => problem.includes("fingerprint.value")), result.problems.join("\n"));
});

test("추첨일 표기·마감 엄격 규약이 계약 모양대로다", () => {
  assert.deepEqual(contract.draw_date.allowed_placeholders, ["미공지", "미정", "없음", "-", "—", "–"]);
  assert.equal(contract.draw_date.placeholder_display, "미공지");
  assert.equal(contract.deadline.strict, true);
  assert.equal(contract.deadline.allow_placeholders, false);
  assert.deepEqual(contract.deadline.year_range, [1900, 2100]);
});

// ── 2. 화면 정합 ──────────────────────────────────────────────────────
test("app.js 의 추첨일 표기 목록이 계약과 같다", () => {
  assert.deepEqual(readAppPlaceholders(app), contract.draw_date.allowed_placeholders);
});

test("추첨일 자리 표기는 '미공지'로 모으고 빈 값(기록 없음)과 구분한다", () => {
  const source = extractFn("esc") + "\n" + extractFn("shortWhen") + "\n" +
    "var EV_DRAW_PLACEHOLDERS = " + JSON.stringify(contract.draw_date.allowed_placeholders) + ";\n" +
    extractFn("evDrawText") + "\nreturn evDrawText;";
  const evDrawText = new Function(source)();
  for (const placeholder of contract.draw_date.allowed_placeholders) {
    assert.equal(evDrawText(placeholder), "미공지", placeholder);
  }
  assert.equal(evDrawText("  2026-12-11  "), "12/11");
  assert.equal(evDrawText(""), "", "빈 값은 아무것도 그리지 않는다(기록 없음)");
  assert.equal(evDrawText(null), "");
  assert.equal(evDrawText("2027-01"), "2027-01");
});

function extractFn(name) {
  const start = app.indexOf("function " + name + "(");
  assert.ok(start >= 0, `${name} 함수를 찾지 못했습니다`);
  const open = app.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < app.length; i += 1) {
    if (app[i] === "{") depth += 1;
    else if (app[i] === "}") {
      depth -= 1;
      if (depth === 0) return app.slice(start, i + 1);
    }
  }
  throw new Error(`${name} 함수 본문이 닫히지 않았습니다`);
}

// ── 3. 변경 허용 목록 — 계약 사본을 PR 로 올릴 수 있는가 ────────────────
test("contracts/ 사본은 변경 허용 목록에 있고 민감 경로로 잡히지 않는다", () => {
  assert.equal(classifyPath(CONTRACT_REL).allowed, true);
  assert.equal(classifyPath("contracts/events.contract.json").allowed, true);
  assert.equal(classifyPath("contracts/notes.md").allowed, true);
});

test("계약·테스트 변경은 런타임 4파일·800줄 예산을 먹지 않는다", () => {
  const numstat = ["12\t3\tapp.js", "20\t2\ttests/round49-contract-ci.test.mjs", "30\t0\tcontracts/ssalmeok.contract.json"].join("\n");
  assert.deepEqual(validateDiffBudget(numstat), []);
  const tooMany = ["1\t1\tapp.js", "1\t1\tindex.html", "1\t1\tstyles.css", "1\t1\tsw.js", "1\t1\tmanifest.json"].join("\n");
  assert.ok(validateDiffBudget(tooMany).some(error => error.includes("런타임 파일")));
});

// ── 4. 단일 읽기 라벨 가드 확장 ────────────────────────────────────────
test("다른 e2e 도 라벨을 한 번에 읽지 않고 열린 채로 안정될 때까지 기다린다", async () => {
  const cases = [
    ["tests/round25-rowkey-and-news.test.mjs", "진행 중 사본", "정말 취소"],
    ["tests/round34-news-sync-and-cancel-badge.test.mjs", "data-task='82'", "중단 불가"],
    ["tests/round39-backoff-ux-and-memory.test.mjs", "news-backoff:not([hidden])", "자동 재시도"]
  ];
  for (const [file, selector, label] of cases) {
    const source = await readFile(join(REPO_ROOT, file), "utf8");
    assert.ok(source.includes("Round 49"), `${file} 에 확장 가드 표식이 없습니다`);
    const guard = source.slice(Math.max(0, source.indexOf("Round 49") - 400));
    assert.ok(guard.includes("waitForFunction("), `${file} 가 라벨을 기다리지 않고 한 번에 읽습니다`);
    assert.ok(guard.includes(selector), `${file} 가 엉뚱한 요소를 기다립니다`);
    assert.ok(guard.includes(label), `${file} 가 기대 라벨을 확인하지 않습니다`);
  }
});

// ── 5. 캐시 표식 ─────────────────────────────────────────────────────
test("캐시 표식은 gc126·sw v226 이상이고 세 파일이 같은 값을 가리킨다", async () => {
  await assertCacheVersions(assert, { minGc: 126, minSw: 226, label: "Round 49" });
});
