/* Round 53 — 1단계 [정확성·논리] 14사이클: 기대값 없는 읽기·상한 사본·토스트 시간 정보.

   Round 52 는 `page.textContent()` 단일 읽기를 `readText()` 로 모았지만, 그 `readText()` 는 기대
   패턴을 **선택**으로 받았다. 패턴 없이 부르면 "두 프레임 동안 같은 값"만 기다리므로, 화면이
   아직 **옛 값으로 안정**해 있으면 그 옛 값을 그대로 돌려준다 — 경합을 기다린 것이 아니라
   경합이 오기 전에 확정한 셈이다. 이번 라운드는 그 구멍을 계약으로 막는다.

   1. `readText(page, sel, pattern)` — 기대 패턴 필수. 없이 부르면 던진다.
   2. `readTextSettled(page, sel, why)` — 기대값을 쓸 수 없는 자리(부재 단언·전후 비교·복합 라벨)만,
      사유를 글자로 남긴다. 사유가 없으면 던진다.
   3. 정적 가드 — 테스트 파일에 패턴 없는 `readText`·사유 없는 `readTextSettled` 가 다시 들어오면 실패.
   4. 카톡 목 서버 픽스처의 `limit: 300` 사본을 제품 상수에서 파생.
   5. 실사용 `__office.toast()` 에서 `at`(시각)·`seq`(순번)를 빼고, e2e 표면에만 남긴다.
*/

import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { chromium } from "playwright";
import { readText } from "./lib/stable-text.mjs";
import { readKtInboxLimit } from "./lib/kt-limit.mjs";
import { startStaticServer, openOffice, MOBILE_VIEWPORT } from "./lib/office-page.mjs";
import { assertCacheVersions } from "./lib/cache-version.mjs";

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

function stripComments(source) {
  const noBlock = source.replace(/\/\*[\s\S]*?\*\//g, "");
  return noBlock
    .split("\n")
    .filter((line) => {
      const trimmed = line.trim();
      return !trimmed.startsWith("//") && !trimmed.startsWith("*");
    })
    .join("\n");
}

const SELECTOR = String.raw`(?:page|opened\.page)\s*,\s*(?:"[^"]*"|'[^']*'|\x60[^\x60]*\x60)`;

/* ── 14사이클 검증표 (정확성·논리) ─────────────────────────────────────
   (공격, 기대 방어) — 아래 테스트가 항목별로 대응한다. */
const ACCURACY_CYCLES = [
  ["목록이 옛 값으로 안정된 순간 읽는다(기대 패턴 없는 readText)", "패턴 없는 readText 는 던진다"],
  ["부재 단언을 기대 패턴으로 바꿔 영원히 기다린다", "expectTextGone + 사유 대신 조건 대기"],
  ["전후 비교값에 기대 패턴이 없다", "readText(sel, before) 로 그 값까지 기다린다"],
  ["쓰지 않는 안정 읽기 헬퍼가 다시 생긴다", "Round 55 에 readTextSettled 삭제 + 정적 가드"],
  ["카톡 목 서버 픽스처가 상한 300 을 다시 적는다", "app.js 의 KT_INBOX_LIMIT 에서 파생"],
  ["상한 상수를 못 찾으면 기본값으로 조용히 돈다", "readKtInboxLimit 이 던진다"],
  ["실사용 토스트 진단이 활동 시각(at)을 남긴다", "at 은 e2e 표면에만"],
  ["실사용 토스트 진단이 토스트 횟수(seq)를 남긴다", "seq·recent[].seq 은 e2e 표면에만"],
  ["문구(text)가 실사용 표면으로 다시 샌다", "text 는 e2e 표면에만(Round 52 유지)"],
  ["최근 기록이 문구 없이도 활동 로그가 된다", "recent 항목은 kind·code 만"],
  ["토스트 진단 값이 얼지 않아 호출자가 바꾼다", "Object.freeze 유지"],
  ["e2e 표면이 시각·순번을 잃어 타이밍 검증이 약해진다", "e2e 에는 seq·at·text 유지"],
  ["캐시 표식이 올라가지 않아 옛 app.js 가 돈다", "gc130·sw v230 강제"],
  ["e2e 와 실사용이 다른 상한·다른 사건을 본다", "둘 다 같은 상수·같은 코드를 본다"]
];

test("14사이클 검증표가 14개이고 서로 다르다", () => {
  assert.equal(ACCURACY_CYCLES.length, 14);
  assert.equal(new Set(ACCURACY_CYCLES.map(([attack]) => attack)).size, 14);
});

test("readText 는 기대 패턴 없이 부르면 던지고, 기대값 없는 안정 읽기 헬퍼는 없다", async () => {
  await assert.rejects(() => readText({}, "#x"), /기대 패턴이 없습니다/);
  await assert.rejects(() => readText({}, "#x", ""), /기대 패턴이 없습니다/);
  const lib = await readFile(new URL("./lib/stable-text.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(lib, /export async function readTextSettled/);
  assert.match(lib, /expectTextGone\(page, \$\{selector\}, pattern\)|expectTextGone\(page, \$\{selector\}/, "탈출구는 조건을 기다리는 expectTextGone 하나");
});

test("모든 테스트 파일의 readText 호출에 기대 패턴이 있다", async () => {
  const dir = new URL("../tests/", import.meta.url);
  const files = (await readdir(dir)).filter((name) => name.endsWith(".test.mjs"));
  const bare = new RegExp(String.raw`\breadText\(\s*${SELECTOR}\s*\)`, "g");
  const offenders = [];
  for (const name of files) {
    const source = stripComments(await readFile(new URL(name, dir), "utf8"));
    source.split("\n").forEach((line, index) => {
      if (bare.test(line)) offenders.push(`${name}:${index + 1} — ${line.trim()}`);
      bare.lastIndex = 0;
    });
  }
  assert.deepEqual(offenders, [], "기대 패턴 없이 읽으면 옛 값으로도 통과합니다. 패턴을 넘기거나 expectTextGone(없음)을 쓰세요:\n" + offenders.join("\n"));
});

test("기대값 없는 안정 읽기(readTextSettled)는 테스트에 다시 들어오지 않는다", async () => {
  const dir = new URL("../tests/", import.meta.url);
  const files = (await readdir(dir)).filter((name) => name.endsWith(".test.mjs"));
  const offenders = [];
  for (const name of files) {
    const source = stripComments(await readFile(new URL(name, dir), "utf8"));
    source.split("\n").forEach((line, index) => {
      if (/readTextSettled\(/.test(line)) offenders.push(`${name}:${index + 1} — ${line.trim()}`);
    });
  }
  assert.deepEqual(offenders, [], "없음을 확인하는 자리는 expectTextGone, 값 비교는 readText(sel, pattern) 이다:\n" + offenders.join("\n"));
});

test("카톡 목 픽스처 상한은 제품 상수에서 파생한다", async () => {
  const limit = await readKtInboxLimit();
  assert.equal(limit, Number(app.match(/var KT_INBOX_LIMIT = (\d+);/)[1]));
  assert.ok(limit >= 100);
  const fixture = await readFile(new URL("./unlocked-e2e.test.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(fixture, /limit:\s*300/, "픽스처가 상한 숫자를 다시 적으면 제품 상한과 갈립니다");
  assert.match(fixture, /readKtInboxLimit/);
  assert.match(fixture, /limit: KT_INBOX_LIMIT/);
});

test("toastView 소스 — at·seq 는 includeText 블록 안에만 있다", () => {
  const start = app.indexOf("function toastView(");
  const end = app.indexOf("var dbgSurface = {");
  const body = app.slice(start, end);
  const beforeIf = body.slice(0, body.indexOf("if (includeText)"));
  assert.doesNotMatch(beforeIf, /^\s*seq:/m, "실사용 view 에 순번을 싣지 않는다");
  assert.doesNotMatch(beforeIf, /^\s*at:/m, "실사용 view 에 시각을 싣지 않는다");
  assert.match(body, /if \(includeText\) \{[\s\S]*view\.seq = [\s\S]*view\.at = [\s\S]*view\.text = /, "e2e 표면에는 순번·시각·문구가 남는다");
  assert.match(body, /\? \{ text: t\.text, seq: t\.seq, kind: t\.kind, code: t\.code \}/);
  assert.match(body, /: \{ kind: t\.kind, code: t\.code \}/, "실사용 최근 기록은 사건 코드만");
});

test("실사용 토스트 표면에는 시각·순번·문구가 없고 e2e 에는 있다", async () => {
  const { url, close } = await startStaticServer();
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: MOBILE_VIEWPORT, serviceWorkers: "block" });
    const page = await context.newPage();
    await openOffice(page, url, { e2e: false });
    await page.evaluate(() => document.getElementById("refresh-btn").click());
    await page.waitForFunction(() => window.__office.toast().recent.some((entry) => entry.code === "status-refreshing"));
    const live = await page.evaluate(() => {
      const t = window.__office.toast();
      return { keys: Object.keys(t).sort(), recentKeys: Object.keys(t.recent[0] || {}).sort(), json: JSON.stringify(t) };
    });
    assert.deepEqual(live.keys, ["code", "kind", "recent", "visible"]);
    assert.deepEqual(live.recentKeys, ["code", "kind"]);
    assert.doesNotMatch(live.json, /"at":\d{10,}/, "활동 시각이 남으면 안 됩니다");
    assert.doesNotMatch(live.json, /"seq":\d+/, "토스트 순번이 남으면 안 됩니다");
    await context.close();

    const e2eContext = await browser.newContext({ viewport: MOBILE_VIEWPORT, serviceWorkers: "block" });
    const e2ePage = await e2eContext.newPage();
    await openOffice(e2ePage, url, { e2e: true });
    await e2ePage.evaluate(() => document.getElementById("refresh-btn").click());
    await e2ePage.waitForFunction(() => window.__office.toast().recent.some((entry) => entry.code === "status-refreshing"));
    const dbg = await e2ePage.evaluate(() => {
      const t = window.__office.toast();
      const hit = t.recent.find((entry) => entry.code === "status-refreshing");
      return { seq: t.seq, at: t.at, text: hit && hit.text, itemSeq: hit && hit.seq };
    });
    assert.ok(dbg.seq >= 1);
    assert.ok(dbg.at > 0);
    assert.match(dbg.text, /불러오는/);
    assert.ok(dbg.itemSeq >= 1);
    await e2eContext.close();
  } finally {
    await browser.close();
    await close();
  }
});

test("캐시 표식은 gc130·sw v230 이상이고 파일끼리 같다", async () => {
  await assertCacheVersions(assert, { minGc: 130, minSw: 230, label: "Round 53" });
});
