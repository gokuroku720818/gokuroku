/* Round 54 — 2단계 [단순화·효율] 14사이클: e2e 읽기·부재 단언의 중복을 헬퍼 하나로 모은다.

   Round 53 은 `readText(page, sel, pattern)` 의 패턴을 **필수**로 만들고, 기대값을 쓸 수 없는 자리만
   `readTextSettled(page, sel, "사유")` 로 남겼다. 그 결과 두 가지 중복이 남았다.

   1. `assert.match(await readText(page, sel, /X/), /X/)` — 기다린 식을 단언이 **한 번 더** 적었다.
      테스트 전체 58곳(`waitText` 16곳 포함)에서 같은 정규식이 두 번씩 있었다. 한쪽만 고치면
      단언이 조용히 느슨해지고, 실패 메시지도 같은 패턴을 두 번 읽어야 했다.
   2. 부재 단언 `assert.doesNotMatch(await readTextSettled(...), /X/)` 10곳 — "X 가 없다"는 조건이
      있는데도 조건을 기다리지 않고 **두 프레임 안정**만 기다렸다. 늦게 그려지는 X 는 통과 직후
      나타날 수 있었다.

   이번 라운드는 그 자리를 `expectText(page, sel, pattern)`·`expectTextGone(page, sel, pattern)` 두
   헬퍼로 바꾼다. 기다림과 단언이 **같은 식**을 쓰고, 실패 메시지에는 실제 값이 남는다. 이 파일은
   그 계약과, 정리한 자리에 중복이 다시 들어오지 않는지를 지킨다.
*/

import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { expectText, expectTextGone } from "./lib/stable-text.mjs";
import { assertCacheVersions } from "./lib/cache-version.mjs";

/* ── 14사이클 검증표 (단순화·효율) ─────────────────────────────────────
   (공격, 기대 방어) — 아래 테스트가 항목별로 대응한다. */
const SIMPLIFY_CYCLES = [
  ["기다린 정규식을 단언이 한 번 더 적는다(두 사본)", "expectText 가 같은 식으로 기다리고 단언한다"],
  ["`waitText` 반환값을 또 단언해 패턴이 갈린다", "expectText 하나로 통일(중복 74곳 정리)"],
  ["부재 단언을 두 프레임 안정 대기로 읽는다", "expectTextGone 이 조건(사라짐)을 기다린다"],
  ["복합 라벨을 한 라벨로 기다리지 못해 안정 대기를 쓴다", "readText 에 대표 패턴을 준다(4단계 파이프)"],
  ["전후 비교값(before)에 기대 패턴이 없다", "readText(sel, /\\d+건|—/) 로 값까지 기다린다"],
  ["단언 실패 메시지에서 실제 값이 사라진다", "expectText 실패에 셀렉터·패턴·실제 값이 남는다"],
  ["패턴과 단언이 달라 조용히 통과한다", "기다림과 단언이 같은 RegExp 객체를 쓴다"],
  ["사유 붙은 안정 읽기(readTextSettled)가 다시 늘어난다", "정적 가드 — 테스트 호출 0곳"],
  ["패턴 없는 readText 가 다시 들어온다", "Round 53 가드 유지(전 테스트 파일)"],
  ["안정 대기 상한이 사라져 옛 값으로 통과한다", "읽기 타임아웃 8초 유지"],
  ["없는 요소를 '문구 없음'으로 통과시킨다", "expectTextGone 은 요소 존재를 먼저 요구한다"],
  ["문자열 패턴의 정규식 특수문자가 식이 된다", "escapeRegExp 경유(문자열은 그대로 비교)"],
  ["테스트 헬퍼가 제품 번들에 실린다", "index.html·sw.js 는 tests/lib 를 참조하지 않는다"],
  ["import 없는 expectText 호출이 남는다", "모든 사용 파일이 import 한다(정적 검사)"]
];

test("14사이클 검증표가 14개이고 서로 다르다", () => {
  assert.equal(SIMPLIFY_CYCLES.length, 14);
  assert.equal(new Set(SIMPLIFY_CYCLES.map(([attack]) => attack)).size, 14);
});

/* 브라우저 없이 계약만 보는 가짜 page — `waitForFunction(fn, arg)` 이 기다리는 식을 그대로 평가한다.
   `expectMatch: false` 는 사라짐(waitTextGone)을 기다리는 자리다. */
function stubPage(text, { expectMatch = true } = {}) {
  return {
    waitForFunction: async (_fn, { sel, source, flags }) => {
      if (!document_stub(sel, text)) throw new Error("element missing");
      const hit = new RegExp(source, flags).test(text);
      if (expectMatch && !hit) throw new Error("pattern not reached");
      if (!expectMatch && hit) throw new Error("pattern not reached");
    },
    textContent: async () => text
  };
}

function document_stub(selector, text) {
  return Boolean(selector) && text !== null && text !== undefined;
}

test("expectText 는 기다린 식으로 그대로 단언하고 실제 값을 돌려준다", async () => {
  const text = await expectText(stubPage("작업함 4건 · 13:12 갱신"), "#tasks-foot", /4건/);
  assert.equal(text, "작업함 4건 · 13:12 갱신");

  await assert.rejects(
    () => expectText(stubPage("작업함 3건"), "#tasks-foot", /4건/),
    /pattern not reached/,
    "기다리는 식이 다르면 통과하면 안 됩니다"
  );
});

test("expectText 실패 메시지에는 셀렉터·패턴·실제 값이 남는다", async () => {
  const page = {
    waitForFunction: async () => {},
    textContent: async () => "작업함 3건"
  };
  await assert.rejects(
    () => expectText(page, "#tasks-foot", /4건/),
    (error) => /#tasks-foot/.test(error.message) && /작업함 3건/.test(error.message)
  );
});

test("expectTextGone 은 문구가 사라질 때까지 기다리고, 남아 있으면 실패한다", async () => {
  const text = await expectTextGone(stubPage("", { expectMatch: false }), "#toast", /갱신했습니다/);
  assert.equal(text, "");

  await assert.rejects(
    () => expectTextGone(stubPage("대시보드 · 작업함 · 시세를 갱신했습니다"), "#toast", /갱신했습니다/),
    /남으면 안 되는 문구가 있습니다/,
    "남아 있는 문구를 부재로 보면 안 됩니다"
  );
  /* 기다림 자체도 사라짐을 기다린다 — 문구가 남아 있으면 waitForFunction 이 끝나지 않는다(여기선 스텁이 흉내). */
  await assert.rejects(
    () => expectTextGone(stubPage("대시보드 · 작업함 · 시세를 갱신했습니다", { expectMatch: false }), "#toast", /갱신했습니다/),
    /pattern not reached/
  );
});

test("expectTextGone 은 요소가 없으면 부재로 통과시키지 않는다", async () => {
  const page = {
    waitForFunction: async (_fn, { sel }) => {
      if (!document_stub(sel, null)) throw new Error("element missing");
    },
    textContent: async () => null
  };
  await assert.rejects(() => expectTextGone(page, "#toast", /갱신했습니다/), /element missing/);
});

test("문자열 패턴은 정규식 특수문자를 글자로 비교한다", async () => {
  const page = { waitForFunction: async () => {}, textContent: async () => "A-12 (진행)" };
  assert.equal(await expectText(page, "#tm-meta", "A-12 (진행)"), "A-12 (진행)");
  await assert.rejects(() => expectText(page, "#tm-meta", "A-12 (끝)"), /과 다릅니다/);
});

function stripComments(source) {
  const noBlock = source.replace(/\/\*[\s\S]*?\*\//g, "");
  return noBlock.split("\n").filter((line) => !line.trim().startsWith("//")).join("\n");
}

async function testSources() {
  const dir = new URL("../tests/", import.meta.url);
  const files = (await readdir(dir)).filter((name) => name.endsWith(".test.mjs"));
  const out = [];
  for (const name of files) out.push({ name, source: stripComments(await readFile(new URL(name, dir), "utf8")) });
  return out;
}

test("기다린 패턴을 다시 적는 단언이 남아 있지 않다", async () => {
  const offenders = [];
  for (const { name, source } of await testSources()) {
    source.split("\n").forEach((line, index) => {
      if (/assert\.match\(await (?:readText|waitText)\(/.test(line)) offenders.push(`${name}:${index + 1} — ${line.trim()}`);
    });
  }
  assert.deepEqual(offenders, [], "expectText(page, sel, pattern) 로 합치세요 — 같은 식을 두 번 적지 않습니다:\n" + offenders.join("\n"));
});

test("사유 붙은 안정 읽기는 테스트에서 더 쓰지 않는다(부재·전후 모두 조건으로)", async () => {
  const offenders = [];
  for (const { name, source } of await testSources()) {
    if (name === "round53-readtext-guard.test.mjs") continue; /* 헬퍼 계약을 일부러 직접 부른다 */
    source.split("\n").forEach((line, index) => {
      if (/readTextSettled\(/.test(line)) offenders.push(`${name}:${index + 1} — ${line.trim()}`);
    });
  }
  assert.deepEqual(offenders, [], "부재 단언은 expectTextGone, 값 비교는 readText(sel, pattern) 로 쓰세요:\n" + offenders.join("\n"));
});

test("expectText·expectTextGone 을 쓰는 파일은 모두 import 한다", async () => {
  const offenders = [];
  for (const { name, source } of await testSources()) {
    /* 정적 가드 파일은 검사 대상 문자열에 헬퍼 이름을 담는다(자기 자신을 위반으로 보지 않는다). */
    if (name.endsWith("-guard.test.mjs")) continue;
    for (const helper of ["expectText", "expectTextGone"]) {
      const uses = new RegExp(`\\b${helper}\\(`).test(source);
      const imports = new RegExp(`import \\{[^}]*\\b${helper}\\b[^}]*\\} from "\\./lib/stable-text\\.mjs"`).test(source);
      if (uses && !imports) offenders.push(`${name} — ${helper}`);
    }
  }
  assert.deepEqual(offenders, [], "쓰는 헬퍼는 import 해야 합니다:\n" + offenders.join("\n"));
});

test("읽기 타임아웃 기본값(8초)은 헬퍼 한 곳에 남아 있다", async () => {
  const lib = await readFile(new URL("./lib/stable-text.mjs", import.meta.url), "utf8");
  assert.match(lib, /export const DEFAULT_READ_TIMEOUT_MS = 8000;/);
  assert.match(lib, /async function waitForText\(page, selector, pattern, \{ timeout = DEFAULT_READ_TIMEOUT_MS \}/);
  assert.match(lib, /export async function waitTextGone\(page, selector, pattern, \{ timeout = DEFAULT_READ_TIMEOUT_MS \}/);
  assert.match(lib, /export async function expectText\(/, "expectText 가 공용 헬퍼여야 합니다");
  assert.match(lib, /export async function expectTextGone\(/, "expectTextGone 이 공용 헬퍼여야 합니다");
});

test("테스트 헬퍼는 제품 번들에 실리지 않는다", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const sw = await readFile(new URL("../sw.js", import.meta.url), "utf8");
  for (const source of [html, sw]) {
    assert.doesNotMatch(source, /tests\/lib/, "테스트 헬퍼를 제품 번들 목록에 넣지 않습니다");
    assert.doesNotMatch(source, /stable-text/, "테스트 읽기 헬퍼가 서비스워커 캐시에 실리면 안 됩니다");
  }
});

test("배포 캐시 표식은 Round 54 이전 배포(gc131·sw v231)보다 내려가지 않는다", async () => {
  await assertCacheVersions(assert, { minGc: 131, minSw: 231, label: "Round 54" });
});
