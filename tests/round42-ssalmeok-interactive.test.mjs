import test from "node:test";
import { encryptStatusBody, mockOfficeRoutes } from "./lib/office-mocks.mjs";
import assert from "node:assert/strict";

import { readFile } from "node:fs/promises";

import { launchBrowser } from "./lib/shared-browser.mjs";
import { expectText } from "./lib/stable-text.mjs";
import { waitForArrival } from "./lib/server-arrival.mjs";
import { officeUrl } from "./lib/office-page.mjs";
import { startStatusServer } from "./lib/status-server.mjs";
import { kstDayText } from "./lib/kst-day.mjs";

/* Round 42 — 🪙 쌀먹 대시보드 인터랙티브 강화.
   1. (삭제됨) 추천코드 원클릭 📋 복사 — 추천코드 패널을 그리지 않게 되면서(2026-12-10
      사용자 지시) 복사 버튼·미완료 필터 e2e는 이 파일에서 빠졌다.
   2. 경품 D-Day → 기존 일정 등록 시트(#cal-modal)로 캘린더 등록
   3. 🤖 뮤즈 응모 — 릴레이 서버 응모 기록을 경품 패널 아래에 함께 그린다
   4. 모바일 390×844 · 데스크톱 1440×900 실측 가로 스크롤 0px */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");

const TEST_PASS = "round42-ssal-pass";

const encryptStatusFixture = (payload) => encryptStatusBody(payload, TEST_PASS);

const STATUS_ENVELOPE = encryptStatusFixture({
  generatedAt: new Date().toISOString(),
  agent: { name: "자비스", state: "가동 중" },
  rooms: [], timeline: [], selfImprovements: { updatedAt: new Date().toISOString(), meetings: [] },
  dashboard: { updatedAt: "2026-12-05 08:40", openTasks: [], routines: [], calendar: { events: [] }, pickleActivities: [] }
});

const SSALMEOK = {
  ok: true, configured: true, updated_at: "2026-12-05T08:37:00+09:00", source: "test",
  summary: {
    total_earned: 20712, today_earned: 8133, referral_total: 0, naverpay_total: 12579,
    pharma_points: 6000, pharma_pending: 4000, survey_points: 2133,
    survey_joined: 3, survey_total: 3, prize_count: 3, coupang_points: 24954
  },
  referral_codes: [
    { panel: "키위서베이", code: "nrXEDaJeIV", rule: "추천인 가입 적립" },
    { panel: "티패널", code: "82731785", rule: "추천 가입 보너스" }
  ],
  daily_income: [{ date: "12/05", amount: 8133, detail: "팜빌 퀴즈" }],
  surveys: [
    { name: "키위서베이", url: "https://kiwisurvey.kr", status: "가입 완료", done: true, note: "" },
    { name: "티패널", url: "https://tpanel.kr", status: "가입 완료", done: true, note: "" },
    { name: "서베이링크", url: "https://www.surveylink.co.kr", status: "원격 접속 차단", done: false, note: "직접 접속 필요" }
  ],
  routines: [{ name: "참스토어 출석체크", schedule: "매일 08:30", state: "on", status: "", note: "" }],
  counts: {}
};

const PRIZE_DUE = kstDayText(2);
const EVENTS = {
  ok: true, configured: true, updated_at: "2026-12-05T07:10:00+09:00",
  items: [
    { id: "e1", owner: "오공", event: "동해소주 리뷰 이벤트", deadline: kstDayText(8) + " 23:30", draw_date: "", status: "응모완료", link: "", note: "" },
    { id: "e2", owner: "우현", event: "크리스마스 경품", deadline: PRIZE_DUE, draw_date: "", status: "발표대기", link: "", note: "" }
  ],
  counts: { 응모완료: 1, 발표대기: 1 }, owners: { 오공: 1, 우현: 1 }
};

/* ── 정적 계약 ─────────────────────────────────────────────────── */

test("없앤 네 패널의 버튼이 마크업에 없고, 캘린더·뮤즈 응모는 배선돼 있다", () => {
  /* 추천코드·최근 수익·설문 패널·쌀먹 루틴은 마크업에서 빠졌다(2026-12-10 사용자 지시). */
  assert.doesNotMatch(html, /id="dash-ssal-surveys-filter"/, "설문 미완료 필터 버튼이 남아 있습니다");
  for (const id of ["dash-ssal-codes", "dash-ssal-income", "dash-ssal-surveys", "dash-ssal-routines"]) {
    assert.doesNotMatch(html, new RegExp(`id="${id}"`), `${id} 패널이 남아 있습니다`);
  }
  /* 경품 캘린더 접수는 그대로 배선돼 있다. */
  assert.match(app, /data-prize-cal=/, "경품 캘린더 버튼이 없습니다");
  assert.match(app, /function openCalendarSheet\(/, "일정 시트 공통 진입점이 없습니다");
  assert.match(app, /calState\.source === "prize"/, "경품 접수 분기가 없습니다");
  assert.match(css, /\.ssal-copy, \.ssal-prize-cal, \.ssal-filter \{/);
  /* 🤖 뮤즈 응모 섹션 — 릴레이 서버에서 세션 토큰만으로 읽는다(키 없음). */
  assert.match(html, /id="dash-ssal-entries"/, "뮤즈 응모 목록이 없습니다");
  assert.match(app, /"\/api\/ssalmeok-entries\/list"/, "뮤즈 응모 조회 경로가 없습니다");
  assert.match(app, /function loadSsalEntries\(/, "뮤즈 응모 조회 함수가 없습니다");
  assert.match(app, /function paintSsalEntries\(/, "뮤즈 응모 그리기 함수가 없습니다");
  assert.match(app, /아직 Muse 응모 기록이 없어요/, "뮤즈 응모 빈 상태 문구가 없습니다");
});

/* ── 실측 ──────────────────────────────────────────────────────── */

async function openDashboard(browser, url, viewport) {
  const context = await browser.newContext({ viewport, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  const posts = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  page.on("request", req => {
    if (req.method() === "POST" && req.url().includes("script.google.com")) {
      try { posts.push(JSON.parse(req.postData() || "{}")); } catch { /* form POST */ }
    }
  });
  await page.addInitScript(() => {
    window.__copied = [];
    try {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: text => { window.__copied.push(String(text)); return Promise.resolve(); } }
      });
    } catch { /* 폴백 경로가 쓰인다 */ }
  });
  await mockOfficeRoutes(page, {
    statusKey: TEST_PASS,
    ssalmeok: SSALMEOK,
    ssalEntries: { ok: true, items: [] },
    events: EVENTS,
    appsScript: () => ({ ok: true, read_via: "post", items: [] })
  });
  await page.goto(officeUrl(url, { e2e: true }), { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    sessionStorage.setItem("jabis-office-google-session", "round42-token");
    sessionStorage.setItem("jabis-office-pass", "google-session");
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
  await page.waitForFunction(() => (document.getElementById("dash-ssal-prizes")?.textContent || "").includes("동해소주"));
  return { context, page, errors, posts };
}

async function withDashboard(viewport, run) {
  const { server, url } = await startStatusServer(STATUS_ENVELOPE);
  const browser = await launchBrowser();
  const opened = await openDashboard(browser, url, viewport);
  try {
    await run(opened, viewport);
  } finally {
    await opened.context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

const MOBILE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

for (const viewport of [MOBILE, DESKTOP]) {
  const label = viewport.width === 390 ? "모바일 390×844" : "데스크톱 1440×900";

  test(`${label} — 경품 D-Day 를 일정 등록 시트로 접수한다`, async () => {
    await withDashboard(viewport, async ({ page, posts, errors }) => {
      /* Round 92 — 경품 패널은 접힌 피클 실적 안에 있다. 펼치고 접수한다. */
      await page.evaluate(() => { document.getElementById("dash-ssal-legacy").open = true; });
      const cal = page.locator('[data-prize-cal]').first();
      assert.equal(await cal.count(), 1);
      await cal.click();
      await page.waitForSelector("#cal-modal:not([hidden]) #cal-summary");
      assert.match(await page.inputValue("#cal-summary"), /크리스마스 경품 마감/);
      assert.equal(await page.inputValue("#cal-date"), PRIZE_DUE);
      await expectText(page, "#cal-chip", /경품/);
      await page.click("#cal-submit");
      await page.waitForFunction(() => document.getElementById("cal-modal").hidden === true);
      /* 모달은 낙관적으로 닫힌다 — CALENDAR_ADD 행은 뒤에 도착한다(Round 60). */
      const sent = await waitForArrival(
        () => posts.find(p => String(p.task || p["0"] || p.text || "").includes("CALENDAR_ADD")),
        "CALENDAR_ADD 접수"
      );
      assert.ok(sent, "일정 등록이 작업함으로 가지 않았습니다: " + JSON.stringify(posts));
      assert.deepEqual(errors.filter(text => !text.startsWith("Failed to load resource")), [],
        "외부 뉴스 CSV 로딩 실패는 샌드박스 네트워크 탓 — 스크립트 오류만 본다");
    });
  });

  test(`${label} — 쌀먹 카드에서 가로 스크롤이 0px 다`, async () => {
    await withDashboard(viewport, async ({ page }) => {
      const overflow = await page.evaluate(() =>
        document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 1, `가로 스크롤이 생겼습니다: ${overflow}px`);
      const card = await page.evaluate(() => {
        const el = document.getElementById("dash-ssalmeok");
        return el ? { w: el.scrollWidth - el.clientWidth } : null;
      });
      assert.ok(card && card.w <= 1, `카드 안에서 가로 스크롤: ${card && card.w}px`);
    });
  });
}
