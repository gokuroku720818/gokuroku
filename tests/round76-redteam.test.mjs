import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { CORS_HEADERS, encryptStatusBody, mockOfficeRoutes } from "./lib/office-mocks.mjs";
import { launchBrowser } from "./lib/shared-browser.mjs";
import { officeUrl } from "./lib/office-page.mjs";
import { startStatusServer } from "./lib/status-server.mjs";
import { kstDayText } from "./lib/kst-day.mjs";

/* Round 76 — 4단계 [레드팀]: 화면의 **시간 축**을 실제 브라우저 극단 시간대에서 고정하고,
   `Intl` 이 없는 기기에서도 KST 축이 유지되는지, 그리고 상태 키 경보가 실제 백엔드 /health
   본문에서 헤더 배지까지 이어지는지 본다.

   1. `Pacific/Kiritimati`(+14)·`America/Los_Angeles`(-8)·`Asia/Seoul` 세 컨텍스트에서 뉴스 카드 순서,
      `newsRecent(7)` 창, 경품 D-Day(예정 목록·캘린더 접수 날짜)가 **같은 답**이다.
   2. `Intl.DateTimeFormat` 이 없거나 던져도 화면이 살아 있고 시계·오늘·D-Day 가 KST(+09:00)다.
   3. `tests/fixtures/round76-health-*.json` 은 백엔드 `bot._health_response_payload()` 가 실제 상태
      파일 픽스처에서 만든 본문이다(워크스페이스 `work/r76/chain_verify.py` 가 생성·대조). 드리프트
      픽스처 → '점검 필요', 정상 픽스처 → 복귀.
*/

const PASS = "google-session";

function statusFixture() {
  return {
    generatedAt: new Date().toISOString(),
    agent: { name: "테스트", state: "가동 중" },
    agents: [],
    rooms: [],
    timeline: [],
    dashboard: { updatedAt: "", calendar: { events: [] }, openTasks: [], routines: [], pickleActivities: [] }
  };
}

function kstTodayDayStartIso() {
  const [y, m, d] = kstDayText(0).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, 30) - 9 * 3600 * 1000).toISOString();
}

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

function newsCsv() {
  const rows = [
    { date: kstDayText(-1), title: "어제 뉴스", category: "시장" },
    { date: kstTodayDayStartIso(), title: "자정 경계 뉴스", category: "AI" },
    { date: kstDayText(0), title: "오늘 뉴스", category: "AI" },
    { date: kstDayText(-6), title: "6일 전 뉴스", category: "기업" },
    { date: kstDayText(-7), title: "7일 전 뉴스", category: "기업" },
    { date: kstDayText(1), title: "내일 뉴스", category: "시장" }
  ];
  const header = ["날짜", "분야", "중요도", "제목", "요약", "변화", "왜 중요한가", "확인할 점", "URL"];
  const lines = [header.join(",")];
  for (const row of rows) {
    lines.push([row.date, row.category, "중", row.title, row.title + " 요약", "", "", "", "https://example.com/" + encodeURIComponent(row.title)]
      .map(csvCell).join(","));
  }
  return lines.join("\n") + "\n";
}

/* 경품 픽스처 — 마감이 KST 오늘·어제·사흘 뒤다. 기기 달력(±14·-8)에서는 '오늘'이 다른 날이다. */
function eventsFixture() {
  const items = [
    { id: "ev-1", event: "오늘 마감", owner: "오공", status: "응모완료", deadline: kstDayText(0) },
    { id: "ev-2", event: "사흘 뒤 마감", owner: "오공", status: "응모완료", deadline: kstDayText(3) },
    { id: "ev-3", event: "어제 마감", owner: "우현", status: "응모완료", deadline: kstDayText(-1) }
  ];
  return { ok: true, configured: true, updated_at: "2026-12-07 04:00:00", items, counts: {}, owners: {} };
}

async function openOffice(browser, timezoneId, { initScript } = {}) {
  const { server, url } = await startStatusServer(encryptStatusBody(statusFixture(), PASS));
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId, serviceWorkers: "block" });
  if (initScript) await context.addInitScript(initScript);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });

  await page.route("https://docs.google.com/**", route => route.fulfill({
    status: 200, contentType: "text/csv; charset=utf-8", headers: CORS_HEADERS, body: newsCsv()
  }));
  await mockOfficeRoutes(page, {
    status: { ok: true, pin_required: false, pin_valid: true, status_key: PASS },
    tasks: [],
    events: eventsFixture(),
    newsAnalyses: { ok: true, items: [] }
  });

  await page.goto(officeUrl(url, { e2e: true }), { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__office && window.__office.ready);
  await page.evaluate(() => {
    const fire = () => {
      sessionStorage.setItem("jabis-office-google-session", "e2e-token");
      sessionStorage.setItem("jabis-office-pass", "google-session");
      window.dispatchEvent(new Event("office-google-authenticated"));
    };
    fire();
    const timer = setInterval(() => {
      if (!document.documentElement.classList.contains("locked")) { clearInterval(timer); return; }
      fire();
    }, 120);
    setTimeout(() => clearInterval(timer), 15000);
  });
  await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
  await page.click('[data-screen="news"]');
  await page.waitForFunction(() => document.documentElement.dataset.view === "news");
  await page.waitForFunction(() => document.querySelectorAll("#news-grid .news-card").length === 6);
  return { context, page, server, errors };
}

async function screenSnapshot(page) {
  return page.evaluate(() => {
    const office = window.__office;
    return {
      today: office.kstToday(),
      clock: office.clock(),
      intlReady: office.intlReady(),
      news: [...document.querySelectorAll("#news-grid .news-card .news-title")].map(node => node.textContent),
      recent: office.newsRecent(7).map(row => row.title),
      prizeRows: [...document.querySelectorAll("#dash-ssal-prizes .ssal-prize-row")].map(node => node.textContent),
      prizeCal: [...document.querySelectorAll("#dash-ssal-prizes [data-prize-cal]")].map(node => node.getAttribute("data-prize-cal")),
      due: office.prizeDue().map(item => `${item.event}:${item.due}`)
    };
  });
}

/* '/health' 폴링은 겹친 refresh 를 대기열에 넣는다 — 값이 바뀔 때까지 상태를 보고 다시 두드린다. */
async function waitHealthAlarm(page, expected) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (await page.evaluate(() => window.__office.health().stateKeyAlarm) === expected) return;
    await page.evaluate(() => window.__office.refreshHealth());
    await page.waitForTimeout(200);
  }
  assert.fail(`stateKeyAlarm 이 ${expected} 로 바뀌지 않았습니다`);
}

/* ── 1. 극단 시간대 ─────────────────────────────────────────────────── */

test("+14·-8 브라우저에서도 뉴스 순서·최근 창·경품 D-Day 가 KST 한 축이다", async () => {
  const browser = await launchBrowser();
  const seen = {};
  try {
    for (const timezoneId of ["Asia/Seoul", "Pacific/Kiritimati", "America/Los_Angeles"]) {
      const { context, page, server, errors } = await openOffice(browser, timezoneId);
      try {
        const timezone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
        assert.equal(timezone, timezoneId, "context timezoneId 가 적용되지 않았습니다");
        seen[timezoneId] = await screenSnapshot(page);
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
        await server.close();
      }
    }
  } finally {
    await browser.close();
  }

  const seoul = seen["Asia/Seoul"];
  assert.deepEqual(seoul.news, ["내일 뉴스", "자정 경계 뉴스", "오늘 뉴스", "어제 뉴스", "6일 전 뉴스", "7일 전 뉴스"]);
  assert.deepEqual(seoul.recent, ["자정 경계 뉴스", "오늘 뉴스", "어제 뉴스", "6일 전 뉴스"]);
  assert.equal(seoul.today, kstDayText(0));
  /* 경품 — '어제 마감'은 예정 목록에서 빠지고, 오늘·사흘 뒤만 온다(마감 오름차순). */
  assert.deepEqual(seoul.due, [
    `오늘 마감:${kstDayText(0)}`,
    `사흘 뒤 마감:${kstDayText(3)}`,
    `어제 마감:${kstDayText(-1)}`
  ]);
  assert.equal(seoul.prizeRows.length, 2, seoul.prizeRows.join(" | "));
  assert.match(seoul.prizeRows[0], /오늘 마감/);
  assert.match(seoul.prizeRows[1], /사흘 뒤 마감/);
  assert.deepEqual(seoul.prizeCal, [kstDayText(0), kstDayText(3)]);

  for (const timezoneId of ["Pacific/Kiritimati", "America/Los_Angeles"]) {
    const other = seen[timezoneId];
    assert.deepEqual(other.news, seoul.news, `${timezoneId}: 뉴스 카드 순서가 달라졌습니다`);
    assert.deepEqual(other.recent, seoul.recent, `${timezoneId}: 최근 7일 창이 달라졌습니다`);
    assert.equal(other.today, seoul.today, `${timezoneId}: '오늘'이 달라졌습니다`);
    assert.deepEqual(other.due, seoul.due, `${timezoneId}: 경품 D-Day 가 달라졌습니다`);
    assert.deepEqual(other.prizeRows, seoul.prizeRows, `${timezoneId}: 경품 패널이 달라졌습니다`);
    assert.deepEqual(other.prizeCal, seoul.prizeCal, `${timezoneId}: 캘린더 접수 날짜가 달라졌습니다`);
    assert.deepEqual(other.clock.wd, seoul.clock.wd, `${timezoneId}: 요일이 달라졌습니다`);
  }
});

/* ── 2. Intl 결손·예외 ──────────────────────────────────────────────── */

test("Intl.DateTimeFormat 이 없어도 화면이 살아 있고 시계·오늘·D-Day 가 KST 다", async () => {
  const browser = await launchBrowser();
  const run = async (label, initScript, expectIntlReady) => {
    const { context, page, server, errors } = await openOffice(browser, "Pacific/Kiritimati", { initScript });
    try {
      const shot = await screenSnapshot(page);
      assert.deepEqual(errors, [], `${label}: 화면 오류가 났습니다`);
      assert.equal(shot.intlReady, expectIntlReady, `${label}: 폴백 경로 판정이 다릅니다`);
      assert.equal(shot.today, kstDayText(0), `${label}: '오늘'이 KST 가 아닙니다`);
      assert.equal(shot.clock.y + "-" + String(shot.clock.m).padStart(2, "0") + "-" + String(shot.clock.d).padStart(2, "0"),
        kstDayText(0), `${label}: 시계가 KST 날짜가 아닙니다`);
      assert.deepEqual(shot.news, ["내일 뉴스", "자정 경계 뉴스", "오늘 뉴스", "어제 뉴스", "6일 전 뉴스", "7일 전 뉴스"],
        `${label}: 뉴스 순서가 달라졌습니다`);
      assert.deepEqual(shot.prizeCal, [kstDayText(0), kstDayText(3)], `${label}: 경품 D-Day 가 달라졌습니다`);
    } finally {
      await context.close();
      await server.close();
    }
  };
  try {
    /* (a) `Intl` 자체가 없는 기기 — 모듈 적재 시점에 ReferenceError 가 나면 빈 화면이 된다. */
    await run("Intl 없음", () => {
      try { delete globalThis.Intl; } catch { /* 아래 정의로 대신 */ }
      if (typeof globalThis.Intl !== "undefined") {
        Object.defineProperty(globalThis, "Intl", { value: undefined, configurable: true, writable: true });
      }
    }, false);
    /* (b) 포맷터가 던지는 기기 — 생성·formatToParts 둘 다 던져도 축은 KST. */
    await run("DateTimeFormat 예외", () => {
      const broken = function () { throw new Error("intl-disabled"); };
      Object.defineProperty(globalThis, "Intl", { value: { DateTimeFormat: broken }, configurable: true, writable: true });
    }, false);
  } finally {
    await browser.close();
  }
});

/* ── 3. 상태 키 경보 — 백엔드 본문 → 헤더 배지 ───────────────────────── */

const DRIFT_HEALTH = JSON.parse(await readFile(new URL("./fixtures/round76-health-drift.json", import.meta.url), "utf8"));
const CLEAN_HEALTH = JSON.parse(await readFile(new URL("./fixtures/round76-health-clean.json", import.meta.url), "utf8"));
const APP_SOURCE = await readFile(new URL("../app.js", import.meta.url), "utf8");

test("KST 축 상수는 한 값(+09:00)이고 시계는 Intl 실패를 상정한다", () => {
  const offsets = [...APP_SOURCE.matchAll(/KST_(?:FIXED_)?OFFSET_MS\s*=\s*([0-9]+)\s*\*\s*60\s*\*\s*60\s*\*\s*1000/g)]
    .map(match => Number(match[1]));
  assert.deepEqual(offsets, [9, 9], `KST 오프셋 상수가 하나로 모이지 않았습니다: ${offsets}`);
  /* 시계 폴백 경로 — 포맷터를 못 만들거나 던져도 UTC+9 산술로 물러난다(빈 화면·기기 축 금지). */
  assert.match(APP_SOURCE, /function kstUtcParts/);
  assert.match(APP_SOURCE, /var KFMT = \(function \(\) \{/);
});

test("픽스처는 같은 계약 세대에서 나온 /health 본문이다", async () => {
  const contract = JSON.parse(await readFile(new URL("../contracts/ssalmeok.contract.json", import.meta.url), "utf8"));
  for (const [label, body] of [["drift", DRIFT_HEALTH], ["clean", CLEAN_HEALTH]]) {
    assert.equal(body.state_time_keys.version, contract.version, `${label}: 계약 버전이 다릅니다`);
    assert.equal(body.state_time_keys.explicit, contract.state_time_keys.explicit.length, `${label}: 키 목록 수`);
    assert.equal(body.state_time_keys.file, contract.state_time_keys.levels.file.length, `${label}: 파일 층 수`);
    assert.equal(body.state_time_keys.row, contract.state_time_keys.levels.row.length, `${label}: 행 층 수`);
    assert.equal(body.state_time_keys.not_update, contract.state_time_keys.not_update.length, `${label}: 마감 키 수`);
    assert.equal(body.state_time_keys.ok, true);
    assert.equal(body._generated.contract_version, contract.version);
  }
  assert.equal(DRIFT_HEALTH.state_key_drift.alarm, true);
  assert.equal(DRIFT_HEALTH.state_key_drift.unrecognized, 4);
  assert.equal(DRIFT_HEALTH.state_key_drift.files, 4);
  assert.equal(CLEAN_HEALTH.state_key_drift.alarm, false);
  assert.equal(CLEAN_HEALTH.state_key_drift.unrecognized, 0);
});

test("백엔드 /health 의 시각 키 경보가 배지를 '점검 필요'로 바꾸고, 정상 본문에서 돌아온다", async () => {
  const browser = await launchBrowser();
  const { server, url } = await startStatusServer(encryptStatusBody(statusFixture(), PASS));
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "Asia/Seoul", serviceWorkers: "block" });
  const page = await context.newPage();
  let body = DRIFT_HEALTH;
  try {
    await mockOfficeRoutes(page, {
      status: { ok: true, pin_required: false, pin_valid: true, status_key: PASS },
      tasks: [],
      handlers: { "/health": () => body }
    });
    await page.goto(officeUrl(url, { e2e: true }), { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__office && window.__office.ready);
    await page.evaluate(() => {
      sessionStorage.setItem("jabis-office-google-session", "e2e-token");
      sessionStorage.setItem("jabis-office-pass", "google-session");
      window.dispatchEvent(new Event("office-google-authenticated"));
    });
    await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));

    await waitHealthAlarm(page, true);
    assert.equal(await page.locator("#badge-text").textContent(), "점검 필요");
    assert.match(await page.getAttribute("#badge", "title"), /시각 키 표 점검 필요/);
    const view = await page.evaluate(() => window.__office.health());
    assert.equal(view.stateKeyAlarm, true);
    assert.equal(view.contractVersion, DRIFT_HEALTH.state_time_keys.version);

    /* 같은 화면이 정상 본문(같은 계약 세대)을 받으면 경보만 꺼지고 배지는 현황 문구로 돌아온다. */
    body = CLEAN_HEALTH;
    await waitHealthAlarm(page, false);
    await page.waitForFunction(() => document.getElementById("badge-text").textContent !== "점검 필요");
    assert.equal(await page.getAttribute("#badge", "title"), "");
  } finally {
    await context.close();
    await server.close();
    await browser.close();
  }
});
