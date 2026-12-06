import test from "node:test";
import assert from "node:assert/strict";

import { CORS_HEADERS, encryptStatusBody, mockOfficeRoutes } from "./lib/office-mocks.mjs";
import { launchBrowser } from "./lib/shared-browser.mjs";
import { officeUrl } from "./lib/office-page.mjs";
import { startStatusServer } from "./lib/status-server.mjs";
import { kstDayText } from "./lib/kst-day.mjs";

/* Round 75 — 3단계 [실전성·완성도]: 뉴스 카드 순서·최근 N일 창을 **실제 브라우저 시간대**에서 고정.

   Round 74 는 뉴스 날짜 계층을 KST 한 축으로 모았지만, 기기 시간대 무관성은 Node 프로세스의
   `TZ=UTC` / `TZ=Asia/Seoul` 대조로만 확인했다. 그건 브라우저 `Intl`·`Date` 구현이 아니라 Node 의
   것이다. 이 파일은 Playwright context 에 `timezoneId` 를 걸어 **같은 화면**을 두 시간대에서 열고,
   DOM 카드 순서와 `newsRecent(7)` 창이 같은지 본다.

   픽스처 날짜는 KST 오늘에서 상대 날짜로 만든다 — 그 날이 지나도 판정이 뒤집히지 않게(Round 75).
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

/* KST 오늘 00:30 — UTC 로는 전날 15:30 이다. UTC 기기에서 '적힌 날짜'와 '한국 날짜'가 갈리는 값. */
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
    { date: kstTodayDayStartIso(), title: "자정 경계 뉴스", category: "AI" },   /* KST 오늘 00:30 */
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

/* `/health` 폴링은 겹친 요청을 대기열에 넣는다 — refresh 한 번이 옛 응답에 붙을 수 있어
   값이 바뀔 때까지 다시 두드린다(고정 대기 대신 상태를 본다). */
async function waitHealthAlarm(page, expected) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (await page.evaluate(() => window.__office.health().stateKeyAlarm) === expected) return;
    await page.evaluate(() => window.__office.refreshHealth());
    await page.waitForTimeout(200);
  }
  assert.fail(`stateKeyAlarm 이 ${expected} 로 바뀌지 않았습니다`);
}

async function openNews(browser, timezoneId) {
  const { server, url } = await startStatusServer(encryptStatusBody(statusFixture(), PASS));
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });

  await page.route("https://docs.google.com/**", route => route.fulfill({
    status: 200,
    contentType: "text/csv; charset=utf-8",
    headers: CORS_HEADERS,
    body: newsCsv()
  }));
  await mockOfficeRoutes(page, {
    status: { ok: true, pin_required: false, pin_valid: true, status_key: PASS },
    tasks: [],
    newsAnalyses: { ok: true, items: [] }
  });

  await page.goto(officeUrl(url, { e2e: true }), { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__office && window.__office.ready);
  /* Google 로그인 콜백과 같은 이벤트 — 잠금이 풀릴 때까지 다시 보낸다(핸들러는 멱등). */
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

test("UTC 브라우저에서도 뉴스 카드 순서가 KST 날짜 한 축이다", async () => {
  const browser = await launchBrowser();
  try {
    const { context, page, server, errors } = await openNews(browser, "UTC");
    try {
      const timezone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
      assert.equal(timezone, "UTC", "context timezoneId 가 적용되지 않았습니다");
      const titles = await page.locator("#news-grid .news-card .news-title").allTextContents();
      /* 한국 날짜 내림차순 — 내일(12/08) → 자정 경계 ISO(12/07 00:30) → 오늘(12/07) → 어제 → 6일 전 → 7일 전. */
      assert.deepEqual(titles, ["내일 뉴스", "자정 경계 뉴스", "오늘 뉴스", "어제 뉴스", "6일 전 뉴스", "7일 전 뉴스"]);
      const dates = await page.locator("#news-grid .news-card .news-date").allTextContents();
      assert.equal(dates[1], kstTodayDayStartIso(), "ISO 표기는 화면에 적힌 그대로 보인다");
    } finally {
      await context.close();
      await server.close();
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test("최근 7일 창(newsRecent)이 UTC/KST 브라우저에서 같은 답을 낸다", async () => {
  const browser = await launchBrowser();
  try {
    const results = {};
    for (const timezoneId of ["UTC", "Asia/Seoul"]) {
      const { context, page, server } = await openNews(browser, timezoneId);
      try {
        results[timezoneId] = await page.evaluate(() => window.__office.newsRecent(7).map(row => row.title));
        const rows = await page.locator("#news-grid .news-card .news-title").allTextContents();
        assert.equal(rows.length, 6);
      } finally {
        await context.close();
        await server.close();
      }
    }
    assert.deepEqual(results.UTC, ["자정 경계 뉴스", "오늘 뉴스", "어제 뉴스", "6일 전 뉴스"]);
    assert.deepEqual(results["Asia/Seoul"], results.UTC, "시간대가 다르면 창이 달라졌습니다");
  } finally {
    await browser.close();
  }
});

test("/health 의 시각 키 경보가 헤더 배지를 '점검 필요'로 바꾼다", async () => {
  const browser = await launchBrowser();
  const { server, url } = await startStatusServer(encryptStatusBody(statusFixture(), PASS));
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await context.newPage();
  let alarm = true;
  try {
    await mockOfficeRoutes(page, {
      status: { ok: true, pin_required: false, pin_valid: true, status_key: PASS },
      tasks: [],
      handlers: {
        "/health": () => ({
          status: "ok",
          office_health_state: "ok",
          office_health_reason: "ok",
          state_time_keys: { version: 16, ok: true },
          state_key_drift: { checked: true, files: 5, unrecognized: alarm ? 1 : 0, alarm }
        })
      }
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

    /* 경보가 풀리면 배지는 현황 문구로 돌아간다 — '점검 필요'가 영원히 남지 않는다. */
    alarm = false;
    await waitHealthAlarm(page, false);
    await page.waitForFunction(() => document.getElementById("badge-text").textContent !== "점검 필요");
    assert.equal(await page.getAttribute("#badge", "title"), "");
  } finally {
    await context.close();
    await server.close();
    await browser.close();
  }
});
