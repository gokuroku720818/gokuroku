/* Round 83 — 3단계 [실전성·완성도] 16사이클 — **실데이터 규모**로 여는 대시보드.

   왜 이 파일이 필요한가
   기존 화면 E2E 는 손으로 만든 작은 픽스처(이벤트 몇 건·수익 몇 줄)로 넘침과 오류를 본다.
   라이브 점검(2026-12-07, state 브랜치 `8b6d53647eea`)에서 실제 데이터는 **이벤트 165건·
   루틴 11건·수익 11줄·설문 14개**였고, 그 규모에서 카드 높이·목록·숫자가 처음 드러난다.
   이 파일은 그 규모를 고정해, 데이터가 다시 자랄 때 화면이 조용히 무너지지 않게 한다.

   이 파일이 고정하는 계약
   1. 모바일(390×844)·데스크톱(1440×900) 모두 가로 넘침 0, 콘솔·pageerror 0.
   2. 자동화 카드가 11건을, 경품 카드가 165건을, 쌀먹 카드가 채널별 실적·경품 건수를 그린다.
   3. 카드 높이가 규모에 비례해 폭주하지 않는다(모바일 < 6000px · 데스크톱 < 2500px).
   4. 뉴스는 기간별 분석 두 건을 접었다 펼 수 있다.
*/

import test from "node:test";
import assert from "node:assert/strict";

import { startOfficeRun } from "./lib/office-run.mjs";
import { encryptStatusBody } from "./lib/office-mocks.mjs";

const PASS = "round83-scale";
const STATUS = encryptStatusBody({
  generatedAt: new Date().toISOString(),
  agent: { name: "자비스", state: "가동 중" },
  rooms: [],
  timeline: [],
  selfImprovements: { updatedAt: new Date().toISOString(), meetings: [] },
  dashboard: { updatedAt: "2026-12-07 10:55", openTasks: [], routines: [], calendar: { events: [] }, pickleActivities: [] }
}, PASS);

const SUMMARY_VALUES = {
  total_earned: 482738, today_earned: 414770, referral_total: 222000, naverpay_total: 22579,
  pharma_points: 10100, pharma_pending: 7000, survey_points: 370059, survey_joined: 14,
  survey_total: 14, survey_prize: 106, coupang_points: 0
};

function eventRows(count) {
  const owners = ["오공", "우현"];
  const statuses = ["발표대기", "응모완료"];
  return Array.from({ length: count }, (_, index) => ({
    id: String(index + 1),
    owner: owners[index % 2],
    event: `[${owners[index % 2]}] ${index + 1}번째 경품 이벤트 · 실데이터 규모 점검`,
    deadline: index % 3 === 0 ? "2026-12-07" : "2026-12-20",
    draw_date: "12/20",
    status: statuses[index % 4 === 0 ? 1 : 0],
    link: "https://example.com/event",
    note: "응모방법 모바일 상품권 5,000원(100명) 참여 1회 · 우선순위 고려요소 동작 반도체 / 메모리 판독 / 시장 성장률 · "
      + "경품 응모 조건 · 당첨자 발표는 개별 안내 · 문의는 이벤트 페이지에서 확인해 주세요. ".repeat(2).slice(0, 190),
    updated_at: "2026-12-07 10:21:58"
  }));
}

const ROUTINES = Array.from({ length: 11 }, (_, index) => ({
  name: `정기 자동화 ${index + 1}`,
  schedule: index % 2 ? "매일 08:00" : "1시간마다",
  state: "on",
  last_run_at: "2026-12-07 10:20",
  last_result: "ok",
  next_run_at: "2026-12-07T11:20:57+09:00",
  safe_run: true,
  run_key: `r${index + 1}`,
  history: [{ at: "2026-12-07 09:20", result: "ok", note: "11건" }]
}));

const SSAL = {
  ok: true, configured: true, updated_at: "2026-12-07T09:07:00+09:00", source: "live-scale",
  summary: SUMMARY_VALUES,
  referral_codes: Array.from({ length: 5 }, (_, index) => ({ panel: `패널${index + 1}`, code: `CODE${index + 1}`, earned: 1000 * (index + 1) })),
  daily_income: Array.from({ length: 11 }, (_, index) => ({
    date: `12/${String(7 - Math.floor(index / 3)).padStart(2, "0")}`,
    amount: 40000 - index * 321,
    detail: `수익 항목 ${index + 1} · 설문·리뷰·추천 보상 합산 내역입니다`.repeat(1)
  })),
  surveys: Array.from({ length: 14 }, (_, index) => ({
    name: `설문 패널 ${index + 1}`, url: "https://example.com", status: "가입 완료", done: true,
    note: "최근 설문 참여 확인 · 다음 주기까지 응답 대기"
  })),
  routines: Array.from({ length: 4 }, (_, index) => ({
    name: `쌀먹 루틴 ${index + 1}`, schedule: "매일", state: "on", status: "가동 중", note: ""
  })),
  coupang_partners: { partner_id: "AF0000000", clicks: 0, orders: 0, sales_amount: 0, commission: 0,
    approval_target: 150000, approved: false, channels: [], updated_at: "2026-12-07 09:00" },
  counts: { referrals: 5, income_rows: 11, surveys_done: 14, surveys_total: 14, routines_on: 4, routines_total: 4 }
};

const NEWS = {
  ok: true, configured: true, updated_at: "2026-12-07 09:00",
  items: [
    { period: "1w", label: "1주일", title: "1주일 뉴스 종합 분석 (2026-11-28 ~ 2026-12-04)",
      range_start: "2026-11-28", range_end: "2026-12-04", created_at: "2026-12-04 13:26", model: "jarvis",
      markdown: "## 핵심 요약\n\n1. 코스피가 반등했습니다.\n2. 반도체 수출이 늘었습니다.\n3. 환율이 안정되었습니다." },
    { period: "1m", label: "1개월", title: "1개월 시장·산업 종합 분석",
      range_start: "2026-11-05", range_end: "2026-12-04", created_at: "2026-12-04 22:48", model: "jarvis",
      markdown: "## 1개월 요약\n\n- 자동차·반도체 업종이 시장을 이끌었습니다.\n- 다음 달 전망은 신중합니다." }
  ]
};

const HEALTH = {
  status: "ok", office_health_state: "ok", office_health_reason: "ok",
  office_health_at: new Date().toISOString(),
  features: ["office_round83", "office_warm_action_contract_round83"],
  state_key_warm: { attempted: true, ok: true, sources: 4, missing: 1, failed: 0, attempts: 1,
    reason: "", partial: false, action: "none", at: new Date().toISOString() }
};

function mock(run) {
  return run.mock({
    statusKey: PASS,
    appsScript: () => ({ ok: true, tasks: [] }),
    automations: { ok: true, configured: true, updated_at: "2026-12-07 10:55", routines: ROUTINES },
    events: { ok: true, configured: true, updated_at: "2026-12-07 10:21:58", count: 165,
      items: eventRows(165), counts: { 발표대기: 124, 응모완료: 41, 당첨: 0, 미당첨: 0 },
      owners: { 오공: 83, 우현: 82 } },
    newsAnalyses: NEWS,
    ssalmeok: SSAL,
    dashboard: { ok: true, found: false, updated_at: "" },
    openMemos: { ok: true, items: [], hidden_threads: [] },
    briefings: { ok: true, items: [] },
    handlers: { "/health": () => HEALTH }
  });
}

async function unlock(page) {
  await page.addInitScript((pass) => {
    try {
      sessionStorage.setItem("jabis-office-google-session", pass);
      sessionStorage.setItem("jabis-office-pass", "google-session");
    } catch {}
  }, PASS);
}

for (const viewport of [{ width: 390, height: 844, name: "모바일 390×844" }, { width: 1440, height: 900, name: "데스크톱 1440×900" }]) {
  test(`${viewport.name} — 실데이터 규모(이벤트 165·루틴 11)에서 카드가 그려지고 넘치지 않는다`, async () => {
    const run = await startOfficeRun({ viewport: { width: viewport.width, height: viewport.height }, statusEnvelope: STATUS });
    const errors = [];
    run.page.on("pageerror", (error) => errors.push(error.message));
    run.page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    try {
      await mock(run);
      await unlock(run.page);
      await run.open({ e2e: true });
      await run.page.waitForFunction(() => window.__office && window.__office.ready);
      await run.page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
      await run.page.waitForFunction(() => {
        const events = (document.getElementById("dash-events-tag") || {}).textContent || "";
        const routines = (document.getElementById("dash-routine-count") || {}).textContent || "";
        const ssal = (document.getElementById("dash-ssal-summary") || {}).textContent || "";
        return events.includes("165") && routines.includes("11") && ssal.includes("22,579");
      }, null, { timeout: 20000 });

      const dash = await run.page.evaluate(() => ({
        events: (document.getElementById("dash-events-tag") || {}).textContent.trim(),
        eventRows: document.querySelectorAll("#dash-events-list > li").length,
        routines: (document.getElementById("dash-routine-count") || {}).textContent.trim(),
        routineRows: document.querySelectorAll("#dash-routine-list > li").length,
        ssal: (document.getElementById("dash-ssal-summary") || {}).textContent || "",
        ssalHeight: document.getElementById("dash-ssalmeok").getBoundingClientRect().height,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
      }));
      assert.equal(dash.eventRows, 165, `경품 목록이 165행이 아닙니다: ${dash.eventRows}`);
      assert.match(dash.events, /165\/165건/);
      assert.equal(dash.routineRows, 11);
      assert.match(dash.routines, /가동 11건/);
      /* 요약은 채널별 실적과 경품만 남는다 — 총 누적·오늘 타일은 그리지 않는다. */
      assert.ok(dash.ssal.includes("22,579"), `쌀먹 네이버페이 수치가 그려지지 않았습니다: ${dash.ssal.slice(0, 160)}`);
      assert.ok(dash.ssal.includes("10,100"), `쌀먹 약사몰 수치가 그려지지 않았습니다: ${dash.ssal.slice(0, 160)}`);
      assert.doesNotMatch(dash.ssal, /총 누적/);
      assert.ok(dash.overflow <= 1, `가로 넘침 ${dash.overflow}px`);
      /* 규모 폭주 가드 — 라이브 측정은 모바일 3,800px·데스크톱 1,219px 이었다. */
      const limit = viewport.width <= 560 ? 6000 : 2500;
      assert.ok(dash.ssalHeight > 0 && dash.ssalHeight < limit, `쌀먹 카드가 ${Math.round(dash.ssalHeight)}px 입니다`);

      await run.page.click('[data-screen="news"]');
      await run.page.waitForFunction(() => {
        const el = document.getElementById("news-period-list");
        return el && el.textContent.includes("1주일") && el.textContent.includes("1개월");
      }, null, { timeout: 15000 });
      const news = await run.page.evaluate(() => ({
        list: (document.getElementById("news-period-list") || {}).textContent || "",
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
      }));
      assert.ok(news.list.includes("1주일") && news.list.includes("1개월"));
      assert.ok(news.overflow <= 1, `뉴스 화면 가로 넘침 ${news.overflow}px`);

      /* 외부 뉴스 CSV 로딩 실패는 샌드박스 네트워크 탓 — 스크립트 오류만 본다. */
      const scriptErrors = errors.filter(text => !text.startsWith("Failed to load resource"));
      assert.deepEqual(scriptErrors, [], scriptErrors.join(" | "));
    } finally {
      await run.close();
    }
  });
}
