import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { startOfficeRun } from "./lib/office-run.mjs";
import { assertCacheVersions } from "./lib/cache-version.mjs";
import { REPO_ROOT } from "../scripts/gen-contract-module.mjs";
import { readHealthTextError, selfCheck } from "../scripts/contract-selfcheck.mjs";

/* Round 68 — 4단계 [레드팀] 16사이클.

   이 파일이 고정하는 계약
   1. `office_health_at` 은 정규식을 통과해도 **달력에 없는 날짜**면 버린다 — `Date.parse` 가
      2026-02-30 을 3월 2일로, 2026-04-31 을 5월 1일로 조용히 굴리는 값은 채택하지 않는다.
      정규식의 월·일·시·분·초 자리도 실제 범위로 좁힌다(계약 v10).
   2. 문구 표 `HEALTH_TEXT.error` 의 값(history·text)은 비어 있거나 공백뿐인 문구·제어문자·
      태그 조각이면 계약 자가 검사가 실패한다. 같은 문구가 두 실패에 붙어도 실패한다.
   3. 계약 결손(`server_at` 없음)에서도 이력 검문의 미래 허용치가 0 이 되지 않는다 —
      안전한 5분 기본값으로 물러나고, 서버 시각 채택은 명시적 가드로 끈다.
   4. 설정 화면 이력 8줄은 극단 뷰포트(320px 폭·가로 844×390·글자 200%)에서도 상자 밖으로
      넘치거나 위아래로 잘리지 않는다 — 상자가 화면보다 크면 상자 안에서 스크롤한다.
 */

const HEALTH_HISTORY_KEY = "jabis-office-health-history-v1";
const contract = JSON.parse(await readFile(join(REPO_ROOT, "contracts", "ssalmeok.contract.json"), "utf8"));
const appSource = await readFile(join(REPO_ROOT, "app.js"), "utf8");
const moduleText = await readFile(join(REPO_ROOT, "contract-generated.js"), "utf8");

async function unlock(page, token) {
  await page.addInitScript((value) => {
    try {
      sessionStorage.setItem("jabis-office-google-session", value);
      sessionStorage.setItem("jabis-office-pass", "google-session");
    } catch {
      /* 저장소가 막힌 화면 — 잠금 상태로 남는다. */
    }
  }, token);
}

async function openWith(run, health) {
  await run.mock({
    statusKey: "round68-redteam",
    appsScript: () => ({ ok: false, error: "unauthorized" }),
    handlers: { "/health": () => ({ status: "ok", ...health() }) }
  });
  await run.open({ e2e: true });
  await run.page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
  await run.page.waitForFunction(() => window.__office && window.__office.ready);
}

function kstIso(ms) {
  return new Date(ms + 9 * 60 * 60 * 1000).toISOString().replace("Z", "+09:00");
}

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

// ── 1. 달력 롤오버 ──────────────────────────────────────────────────
test("캐시 버전은 최소값과 쌍 정책(gc+100=sw)을 지킨다", async () => {
  const v = await assertCacheVersions(assert, { minGc: 142, minSw: 242, label: "round68" });
});

test("계약 v10 의 server_at 패턴은 월·일·시·분·초 자리를 실제 범위로 좁혔다", () => {
  assert.ok(contract.version >= 10, "계약 v10 이상이어야 합니다: " + contract.version);
  const pattern = contract.office_health.server_at.pattern;
  const re = new RegExp(pattern);
  for (const good of [
    "2026-12-06T13:43:18+09:00",
    "2026-12-06T04:43:18Z",
    "2026-12-06T13:43:18.500+09:00",
    "2026-12-06T13:43:18-05:00",
    "2024-02-29T00:00:00+09:00"
  ]) {
    assert.ok(re.test(good), `정상 ISO 8601 을 거부합니다: ${good}`);
  }
  for (const bad of [
    "2026-12-06 13:43:18+09:00",
    "2026-12-06T13:43:18",
    "2026-12-06T13:43:18z",
    "2026-12-06T13:43:18+0900",
    "2026-13-01T00:00:00+09:00",
    "2026-00-10T00:00:00+09:00",
    "2026-12-32T00:00:00+09:00",
    "2026-12-00T00:00:00+09:00",
    "2026-12-06T24:00:00+09:00",
    "2026-12-06T13:60:00+09:00",
    "2026-12-06T13:43:60+09:00"
  ]) {
    assert.ok(!re.test(bad), `범위 밖 자리를 받습니다: ${JSON.stringify(bad)}`);
  }
  assert.ok(moduleText.includes('"version":' + contract.version), "생성 모듈 버전이 계약과 다릅니다");
});

test("달력 왕복 검문은 2026-02-30·2026-04-31·평년 2026-02-29 를 거부한다", () => {
  const healthCalendarOk = new Function(extractFn("healthCalendarOk") + "\nreturn healthCalendarOk;")();
  for (const good of [
    "2026-12-06T13:43:18+09:00",
    "2026-12-06T04:43:18Z",
    "2026-12-06T13:43:18.500+09:00",
    "2024-02-29T00:00:00+09:00",
    "2026-01-31T23:59:59+09:00",
    "2026-02-28T23:59:59+09:00"
  ]) {
    assert.equal(healthCalendarOk(good), true, `실제 달력 시각을 거부합니다: ${good}`);
  }
  for (const bad of [
    "2026-02-30T00:00:00+09:00",  // Date.parse → 3월 2일
    "2026-04-31T10:00:00+09:00",  // Date.parse → 5월 1일
    "2026-02-29T00:00:00+09:00",  // 2026 은 평년 — Date.parse → 3월 1일
    "2026-13-01T00:00:00+09:00",
    "2026-00-10T00:00:00+09:00",
    "2026-12-32T00:00:00+09:00",
    "2026-12-06T24:00:00+09:00",
    "2026-12-06T13:60:00+09:00",
    "2026-12-06T13:43:60+09:00",
    "2026-12-06",
    ""
  ]) {
    assert.equal(healthCalendarOk(bad), false, `달력에 없는 값을 통과시킵니다: ${JSON.stringify(bad)}`);
  }
  /* 실제 `healthServerAt` 이 이 검문을 지나야만 시각을 채택한다. */
  assert.match(appSource, /if\s*\(\s*!healthCalendarOk\(text\)\s*\)\s*return 0;/);
});

test("달력에 없는 서버 시각(2026-02-30)은 채택하지 않고 클라이언트 시각으로 물러난다", async () => {
  let health = { office_health_state: "ok", office_health_reason: "ok" };
  const run = await startOfficeRun();
  try {
    await unlock(run.page, "round68-rollover");
    await openWith(run, () => health);
    await run.page.waitForFunction(() => window.__office.health().state === "ok");

    const before = Date.now();
    health = {
      office_health_state: "degraded",
      office_health_reason: "collect_failed",
      office_health_at: "2026-02-30T00:00:00+09:00"
    };
    await run.page.evaluate(() => window.__office.refreshHealth());
    await run.page.waitForFunction(() => window.__office.health().state === "degraded");
    const after = Date.now();
    const entry = (await run.page.evaluate(() => window.__office.healthHistory()))
      .find((item) => item.state === "degraded");
    assert.ok(entry, "이력 항목이 없습니다");
    assert.ok(
      entry.at >= before - 1000 && entry.at <= after + 1000,
      `달력에 없는 서버 시각을 채택했습니다: ${JSON.stringify(entry)}`
    );
  } finally {
    await run.close();
  }
});

// ── 2. 문구 표 값 검증 ──────────────────────────────────────────────
test("실제 문구 표의 값은 비어 있지 않고 서로 다르다", () => {
  const table = readHealthTextError(appSource);
  assert.ok(table, "HEALTH_TEXT.error 를 읽지 못했습니다");
  const kinds = contract.office_health.client_errors.kinds;
  assert.deepEqual(Object.keys(table).sort(), [...kinds].sort());
  const history = new Set();
  const text = new Set();
  for (const kind of kinds) {
    assert.ok(table[kind].history.trim(), `${kind}.history 가 비었습니다`);
    assert.ok(table[kind].text.trim(), `${kind}.text 가 비었습니다`);
    assert.ok(!history.has(table[kind].history), `${kind}.history 가 중복입니다`);
    assert.ok(!text.has(table[kind].text), `${kind}.text 가 중복입니다`);
    history.add(table[kind].history);
    text.add(table[kind].text);
  }
});

test("계약 자가 검사는 빈 문구·공백뿐·제어문자·태그 조각·중복 문구를 거부한다", () => {
  const original = "text: \"배포 상태 확인 실패 · 응답 모양이 계약과 다릅니다\"";
  assert.ok(appSource.includes(original), "검사할 문구를 찾지 못했습니다");
  const check = (replacement) => {
    const source = appSource.replace(original, replacement);
    assert.notEqual(source, appSource, "문구 치환이 적용되지 않았습니다");
    return selfCheck({ contract, appSource: source }).problems.filter((problem) => problem.includes("HEALTH_TEXT.error"));
  };
  for (const [label, replacement] of [
    ["빈 문구", "text: \"\""],
    ["공백뿐", "text: \"   \""],
    ["제어문자", "text: \"확인\\u0007실패\""],
    ["태그 조각", "text: \"<img src=x onerror=alert(1)>\""],
    ["중복 문구", "text: \"배포 상태 확인 실패 · 서버 응답 없음\""]
  ]) {
    const problems = check(replacement);
    assert.ok(problems.length > 0, `${label} 문구를 거부하지 않았습니다`);
  }
});

// ── 3. 계약 결손 방어 ───────────────────────────────────────────────
test("계약 server_at 이 없어도 이력 미래 허용치는 0 이 되지 않고, 서버 시각은 채택하지 않는다", async () => {
  /* `office_health_server_at` 만 null 로 바꾼 생성 모듈을 내려 준다 — 계약 일부가 빠진 배포. */
  const start = moduleText.indexOf('"office_health_server_at":');
  const end = moduleText.indexOf(',"office_health_client_errors"', start);
  assert.ok(start > 0 && end > start, "생성 모듈에서 server_at 자리를 찾지 못했습니다");
  const broken = moduleText.slice(0, start) + '"office_health_server_at":null' + moduleText.slice(end);

  const now = Date.now();
  const run = await startOfficeRun();
  try {
    await unlock(run.page, "round68-contract-deficit");
    await run.page.addInitScript(({ key, entries }) => {
      try { localStorage.setItem(key, JSON.stringify(entries)); } catch {}
    }, {
      key: HEALTH_HISTORY_KEY,
      entries: [
        { at: now + 100 * 1000, state: "ok", reason: "ok" },              // 5분 기본값 안 — 남아야 한다
        { at: now + 400 * 1000, state: "empty_window", reason: "no_active_markers" } // 기본값 밖 — 버린다
      ]
    });
    await run.mock({
      statusKey: "round68-contract-deficit",
      appsScript: () => ({ ok: false, error: "unauthorized" }),
      handlers: {
        "/health": () => ({
          status: "ok",
          office_health_state: "degraded",
          office_health_reason: "collect_failed",
          office_health_at: kstIso(Date.now() - 40 * 60 * 1000)
        })
      }
    });
    await run.page.route("**/contract-generated.js*", (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript", body: broken })
    );
    await run.open({ e2e: true });
    await run.page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
    await run.page.waitForFunction(() => window.__office && window.__office.ready);
    await run.page.waitForFunction(() => window.__office.health().state === "degraded");

    const history = await run.page.evaluate(() => window.__office.healthHistory());
    const states = history.filter((entry) => entry.state).map((entry) => entry.state);
    assert.ok(states.includes("ok"), `계약 결손에서 future_seconds 가 0 이 되어 이력을 버렸습니다: ${JSON.stringify(history)}`);
    assert.ok(!states.includes("empty_window"), "기본값(5분) 밖의 미래 이력을 남겼습니다");

    const degraded = history.find((entry) => entry.state === "degraded");
    assert.ok(degraded, "서버 상태 관측이 없습니다");
    assert.ok(
      degraded.at >= now - 5000,
      `계약이 없는데 서버 시각을 채택했습니다: ${JSON.stringify(degraded)}`
    );
    assert.equal(await run.page.evaluate(() => window.__office.health().contractVersion), contract.version);
  } finally {
    await run.close();
  }
});

// ── 4. 극단 뷰포트 ──────────────────────────────────────────────────
function seedRows(now) {
  const rows = [];
  for (let index = 0; index < 5; index += 1) {
    rows.push({
      at: now - (60 - index) * 1000,
      state: index % 2 ? "ok" : "empty_window",
      reason: index % 2 ? "ok" : "no_active_markers"
    });
  }
  rows.push({ at: now - 30 * 1000, state: "", reason: "", error: "shape" });
  rows.push({ at: now - 20 * 1000, state: "", reason: "", error: "network" });
  rows.push({ at: now - 10 * 1000, state: "", reason: "", error: "http" });
  return rows;
}

const EXTREMES = [
  { width: 320, height: 640, big: false, label: "320×640" },
  { width: 844, height: 390, big: false, label: "가로 844×390" },
  { width: 390, height: 844, big: true, label: "390×844 · 글자 200%" },
  { width: 320, height: 640, big: true, label: "320×640 · 글자 200%" },
  { width: 844, height: 390, big: true, label: "가로 844×390 · 글자 200%" }
];

for (const viewport of EXTREMES) {
  test(`설정 이력 8줄이 ${viewport.label} 에서 넘치거나 잘리지 않는다`, async () => {
    const run = await startOfficeRun({ viewport: { width: viewport.width, height: viewport.height } });
    try {
      await run.page.addInitScript(({ key, entries }) => {
        try {
          sessionStorage.setItem("jabis-office-google-session", "round68-extreme");
          sessionStorage.setItem("jabis-office-pass", "google-session");
          localStorage.setItem(key, JSON.stringify(entries));
        } catch {}
      }, { key: HEALTH_HISTORY_KEY, entries: seedRows(Date.now()) });
      await openWith(run, () => ({ office_health_state: "ok", office_health_reason: "ok" }));
      if (viewport.big) {
        /* 글자 200% — 설정 상자의 글자만 두 배로 키운다(브라우저 큰 글꼴 설정과 같은 효과). */
        await run.page.addStyleTag({
          content: ".b-cfg-health{font-size:21px !important}.b-cfg label{font-size:21px !important}.b-cfg input{font-size:22px !important}"
        });
      }
      await run.page.click('[data-screen="chat"]');
      await run.page.waitForSelector("#b-cfg-btn");
      await run.page.click("#b-cfg-btn");
      await run.page.waitForSelector("#b-cfg-health-history", { state: "visible" });

      const layout = await run.page.evaluate(() => {
        const history = document.getElementById("b-cfg-health-history");
        const box = document.getElementById("b-cfg-box");
        const input = document.getElementById("b-api-url");
        const style = getComputedStyle(history);
        const boxStyle = getComputedStyle(box);
        box.scrollTop = 0;
        const rect = history.getBoundingClientRect();
        const boxRect = box.getBoundingClientRect();
        /* 상자 안에서 끝까지 스크롤했을 때 이력이 보이는지 — 잘려서 닿을 수 없으면 안 된다. */
        const before = box.scrollTop;
        box.scrollTop = box.scrollHeight;
        const after = box.scrollTop;
        const scrolledRect = history.getBoundingClientRect();
        const scrolledBox = box.getBoundingClientRect();
        const historyVisibleAtBottom = scrolledRect.bottom <= scrolledBox.bottom + 1 && scrolledRect.bottom >= scrolledBox.top;
        /* 다시 위로 — 상자 위쪽의 URL 입력이 화면 안에 있어야 한다. */
        box.scrollTop = 0;
        const inputRect = input.getBoundingClientRect();
        const inputVisibleAtTop = inputRect.top >= boxRect.top - 1 && inputRect.bottom <= boxRect.bottom + 1;
        return {
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          docScrollWidth: document.documentElement.scrollWidth,
          entries: window.__office.healthHistory().length,
          lines: history.textContent.split("\n").length,
          fontSize: style.fontSize,
          lineHeight: Number.parseFloat(style.lineHeight),
          historyHeight: rect.height,
          whiteSpace: style.whiteSpace,
          overflowY: boxStyle.overflowY,
          historyScroll: { w: history.scrollWidth, cw: history.clientWidth },
          boxScroll: { w: box.scrollWidth, cw: box.clientWidth, h: box.scrollHeight, ch: box.clientHeight },
          rect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
          boxRect: { left: boxRect.left, right: boxRect.right, top: boxRect.top, bottom: boxRect.bottom },
          canScroll: after > before,
          historyVisibleAtBottom,
          inputVisibleAtTop
        };
      });

      assert.equal(layout.entries, 8, "정상 5 + 실패 3 이 아닙니다");
      assert.equal(layout.lines, 8, `이력이 8줄이 아닙니다(${layout.lines}줄): ${JSON.stringify(layout)}`);
      assert.equal(layout.whiteSpace, "pre-line", "줄바꿈이 살아 있지 않습니다");
      assert.ok(layout.docScrollWidth <= layout.viewportWidth, "페이지에 가로 스크롤이 생겼습니다");
      assert.ok(layout.historyScroll.w <= layout.historyScroll.cw + 1, "이력 문단이 가로로 넘칩니다");
      assert.ok(layout.boxScroll.w <= layout.boxScroll.cw + 1, "설정 상자가 가로로 넘칩니다");
      assert.ok(layout.rect.left >= layout.boxRect.left - 0.5 && layout.rect.right <= layout.boxRect.right + 0.5, "이력이 상자 밖으로 나갑니다");
      assert.ok(layout.boxRect.top >= 0, `설정 상자 위쪽이 화면 밖으로 잘립니다: ${JSON.stringify(layout.boxRect)}`);
      assert.ok(layout.boxRect.bottom <= layout.viewportHeight, `설정 상자 아래가 화면 밖으로 잘립니다: ${JSON.stringify(layout.boxRect)}`);
      assert.ok(layout.boxRect.left >= 0 && layout.boxRect.right <= layout.viewportWidth, "설정 상자가 화면 좌우로 나갑니다");
      if (!viewport.big) {
        /* 보통 글자에서는 한 관측이 한 줄 — 8줄 높이가 정확히 8×줄 높이다. */
        assert.ok(
          Math.abs(layout.historyHeight - layout.lineHeight * 8) <= 1,
          `8줄 높이가 줄 높이와 다릅니다: ${layout.historyHeight}px (줄 ${layout.lineHeight}px)`
        );
      } else {
        assert.ok(layout.historyHeight >= layout.lineHeight * 8, "글자 200% 에서 이력이 8줄보다 작습니다");
      }
      /* 상자가 화면보다 크면 상자 안에서 스크롤해 위(입력)·아래(이력) 모두 닿아야 한다. */
      if (layout.boxScroll.h > layout.boxScroll.ch + 1) {
        assert.ok(layout.overflowY === "auto" || layout.overflowY === "scroll", "넘치는 설정 상자에 스크롤이 없습니다");
        assert.ok(layout.canScroll, "설정 상자가 스크롤되지 않습니다");
        assert.ok(layout.historyVisibleAtBottom, "스크롤해도 이력 끝이 보이지 않습니다");
        assert.ok(layout.inputVisibleAtTop, "상자 위쪽 입력이 보이지 않습니다");
      }
    } finally {
      await run.close();
    }
  });
}
