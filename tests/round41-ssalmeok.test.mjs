import test from "node:test";
import { encryptStatusBody, mockOfficeRoutes, httpReply } from "./lib/office-mocks.mjs";
import assert from "node:assert/strict";

import { readFile } from "node:fs/promises";

import { launchBrowser } from "./lib/shared-browser.mjs";
import { readText, expectText } from "./lib/stable-text.mjs";
import { startStatusServer } from "./lib/status-server.mjs";
import { kstDayText } from "./lib/kst-day.mjs";

/* Round 41 — 🪙 쌀먹 대시보드 (비서실 연동).
   본폰 자비스(@ajiu1)가 볼트 state 브랜치 `06_Archive/_system/ssalmeok.json` 에 올린
   설문·리뷰·경품 실적을 백엔드(`/api/office/ssalmeok`)가 정리해 주고, 비서실 대시보드가
   요약 타일 + 5개 패널(추천코드·최근 수익·설문 패널·루틴·경품)로 그린다.
   경품 '목록'은 기존 `/api/office/events` 를 함께 쓴다.
   · 요약 수치는 원 단위 정수로만 그린다(음수·문장은 0).
   · 모바일 390×844·데스크톱 1440×900 모두 가로 스크롤이 없다.
   · 이름·내역은 반드시 텍스트로만 그린다(HTML 주입 금지). */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const sw = await readFile(new URL("../sw.js", import.meta.url), "utf8");

function bodyOf(source, marker) {
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `${marker} 를 찾지 못했습니다`);
  const open = source.indexOf("{", start + marker.length);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  throw new Error(`${marker} 본문의 끝을 찾지 못했습니다`);
}

test("카드 마크업·데이터 계약·캐시 버전이 한 곳에 정의되어 있다", () => {
  assert.match(html, /id="dash-ssalmeok"/);
  /* Round 92 — 카드 주인은 뮤즈 대시보드다(릴레이 요약이 메인, 피클 실적은 접힌 채로 남는다). */
  assert.match(html, /🤖 뮤즈 쌀먹 대시보드/);
  assert.match(html, /id="dash-ssal-summary"/);
  /* 추천코드·최근 수익·설문 패널·쌀먹 루틴 패널은 그리지 않는다(2026-12-10 사용자 지시) —
     마크업에 남아 있으면 안 된다. 경품 패널과 그 아래 🤖 뮤즈 응모만 남는다. */
  for (const id of ["dash-ssal-codes", "dash-ssal-income", "dash-ssal-surveys", "dash-ssal-routines"]) {
    assert.doesNotMatch(html, new RegExp(`id="${id}"`), `${id} 패널이 남아 있습니다`);
  }
  assert.doesNotMatch(html, /설문 · 리뷰 · 경품/, "옛 부제가 남아 있습니다");
  assert.match(html, /\(응모 · 기프티콘 · 수익\)/);
  assert.match(html, /id="dash-ssal-prizes"/);
  assert.match(html, /id="dash-ssal-entries"/);
  assert.match(html, /뮤즈 응모/);
  assert.match(html, /id="dash-ssal-note"/);
  assert.match(html, /id="dash-ssal-refresh"/);

  /* 🤖 뮤즈 응모는 릴레이 서버에서 세션 토큰만으로 읽는다(키 없음). */
  const entries = bodyOf(app, "function loadSsalEntries(");
  assert.match(entries, /"\/api\/ssalmeok-entries\/list"/);
  assert.match(entries, /fetchDashJson/);

  const load = bodyOf(app, "function loadSsalmeok(");
  assert.match(load, /"\/api\/office\/ssalmeok"/);
  assert.match(load, /j\.ok === true/, "ok 가 아니면 마지막 값을 유지하고 오류로 표시한다");

  const apply = bodyOf(app, "function ssalApply(");
  assert.match(apply, /SSAL_SUMMARY_KEYS/, "요약은 정해진 11개 키만 숫자로 받는다");
  assert.match(apply, /ssalAmount\(raw\[key\]\)/);
  assert.match(apply, /row\.name \|\| row\.title/, "루틴은 name·title 둘 다 받는다");

  const amount = bodyOf(app, "function ssalAmount(");
  assert.match(amount, /isFinite\(n\)/);
  assert.match(amount, /n < 0/);
  assert.match(amount, /SSAL_AMOUNT_MAX/);

  const paint = bodyOf(app, "function paintSsalmeok(");
  assert.match(paint, /불러오지 못했어요/);
  assert.match(paint, /state 브랜치 ssalmeok\.json/);
  assert.match(paint, /shortWhen\(ssal\.updated\)/);

  /* 경품 패널은 기존 경품 목록(evState)을 그대로 쓰고, 경품 카드가 갱신될 때 같이 갱신된다. */
  const prizes = bodyOf(app, "function ssalPrizesHTML(");
  assert.match(prizes, /evState\.items/);
  assert.match(prizes, /evDueDate\(item && item\.deadline\)/);
  assert.match(bodyOf(app, "function paintEvents("), /paintSsalPrizes\(\)/);

  /* 잠금 해제 직후·대시보드 다시 그릴 때 모두 부른다. */
  assert.match(bodyOf(app, "function startOffice("), /loadSsalmeok\(false\)/);
  assert.match(bodyOf(app, "function paintDashboard("), /loadSsalmeok\(false\)/);

  /* 제목·내역·상태는 esc() 로만 그린다. */
  ["ssalSurveysHTML", "ssalIncomeHTML", "ssalCodesHTML", "ssalRoutinesHTML"].forEach(name => {
    const body = bodyOf(app, "function " + name + "(");
    assert.match(body, /esc\(/, `${name}: 이스케이프 필요`);
  });

  assert.match(css, /\.ssal-summary\{|\.ssal-summary \{/);
  assert.match(css, /\.ssal-grid\{|\.ssal-grid \{/);
  assert.match(css, /\.ssal-survey \{/);

  const v = html.match(/\?v=([0-9a-z]+)/);
  assert.ok(v, "index.html 에 ?v= 가 없습니다");
  assert.ok(Number(v[1].match(/gc(\d+)$/)[1]) >= 112, "index.html 캐시 버전 gc112 이상: " + v[1]);
  assert.match(sw, new RegExp(`styles\\.css\\?v=${v[1]}`));
  assert.match(sw, new RegExp(`app\\.js\\?v=${v[1]}`));
  const cache = sw.match(/CACHE_PREFIX \+ "(v[0-9]+)"/);
  assert.ok(cache && Number(cache[1].slice(1)) >= 212, "sw 캐시를 올려야 합니다: " + (cache && cache[1]));
});

/* ── 실측(e2e) ─────────────────────────────────────────────────── */

/* 현황(status.enc.json)을 실제로 복호화해야 잠금 해제 뒤 paintDashboard 가 돌아
   경품(/api/office/events)·자동화·브리핑까지 함께 읽는다. 비밀번호는 서버가
   `/api/office/status` 의 `status_key` 로 내려 주는 값과 같아야 한다. */
const TEST_PASS = "round41-ssal-pass";

const encryptStatusFixture = (payload) => encryptStatusBody(payload, TEST_PASS);

const STATUS_ENVELOPE = encryptStatusFixture({
  generatedAt: new Date().toISOString(),
  agent: { name: "자비스", state: "가동 중" },
  rooms: [], timeline: [], selfImprovements: { updatedAt: new Date().toISOString(), meetings: [] },
  dashboard: {
    updatedAt: "2026-12-05 08:40", openTasks: [], routines: [],
    calendar: { events: [] }, pickleActivities: []
  }
});

const SSALMEOK = {
  ok: true,
  configured: true,
  updated_at: "2026-12-05T08:37:00+09:00",
  source: "mini-apps/ssalmeok-dashboard/index.html (갱신 2026-12-05 08:33)",
  summary: {
    total_earned: 20712, today_earned: 8133, referral_total: 0, naverpay_total: 12579,
    pharma_points: 6000, pharma_pending: 4000, survey_points: 2133,
    survey_joined: 13, survey_total: 14, prize_count: 34, coupang_points: 24954
  },
  referral_codes: [
    { panel: "키위서베이", code: "nrXEDaJeIV", earned: 0, rule: "추천인 가입 적립" },
    { panel: "티패널", code: "82731785", earned: 0, rule: "추천 가입 보너스" }
  ],
  daily_income: [
    { date: "12/05", amount: 8133, detail: "팜빌 퀴즈 +6,000P · 설문 13곳 가입" },
    { date: "12/02", amount: 600, detail: "네이버페이 한달사용 5건(+550원)" }
  ],
  surveys: [
    { name: "키위서베이", url: "https://kiwisurvey.kr", status: "가입 완료 · 500P", done: true, note: "추천코드 nrXEDaJeIV" },
    { name: "<img src=x onerror=\"window.__ssalXss=1\">", url: "", status: "가입 완료 · 32P", done: true, note: "<script>bad()</script>" },
    { name: "서베이링크", url: "https://www.surveylink.co.kr", status: "원격 접속 차단", done: false, note: "폰/PC 직접 접속 필요" }
  ],
  routines: [
    { name: "참스토어 출석체크", schedule: "매일 08:30", state: "on", status: "매일 자동 도장", note: "" },
    { name: "네이버 한달사용 포토 리뷰", schedule: "12/11 10:00", state: "paused", status: "대기", note: "" }
  ],
  counts: { referrals: 2, income_rows: 2, surveys_done: 2, surveys_total: 3, routines_on: 1, routines_total: 2 }
};

const SSAL_ENTRIES = {
  ok: true,
  items: [
    { title: "수원시 고향사랑기부제 경품", prize: "스타벅스 쿠폰", deadline: kstDayText(21), entered_at: "2026-12-10T09:05:00+09:00", source_url: "https://example.com/prize-a" },
    { title: "농어촌공사 퀴즈", prize: "농산물 꾸러미", deadline: "", entered_at: "", source_url: "" }
  ]
};

const EVENTS = {
  ok: true, configured: true, updated_at: "2026-12-05T07:10:00+09:00",
  items: [
    { id: "e1", owner: "오공", event: "동해소주 리뷰 이벤트", deadline: kstDayText(6) + " 23:30", draw_date: kstDayText(12), status: "응모완료", link: "https://example.com/a", note: "" },
    { id: "e2", owner: "우현", event: "크리스마스 경품", deadline: kstDayText(2), draw_date: "", status: "발표대기", link: "", note: "" },
    { id: "e3", owner: "오공", event: "지난 이벤트", deadline: kstDayText(-20), draw_date: "", status: "당첨", link: "", note: "" }
  ],
  counts: { 응모완료: 1, 발표대기: 1, 당첨: 1, 미당첨: 0 },
  owners: { 오공: 2, 우현: 1 }
};

async function openDashboard(browser, url, viewport, options = {}) {
  const context = await browser.newContext({ viewport, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await mockOfficeRoutes(page, {
    statusKey: TEST_PASS,
    ssalmeok: options.ssalStatus && options.ssalStatus !== 200
      ? httpReply({ ok: false, error: "boom" }, { status: options.ssalStatus })
      : options.ssalmeok || SSALMEOK,
    ssalEntries: options.ssalEntries || SSAL_ENTRIES,
    events: options.events || EVENTS,
    appsScript: () => ({ ok: false, error: "unauthorized" })
  });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    sessionStorage.setItem("jabis-office-google-session", "round41-ssal-token");
    sessionStorage.setItem("jabis-office-pass", "google-session");
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
  return { context, page, errors };
}

async function withDashboard(viewport, options, run) {
  const { server, url } = await startStatusServer(STATUS_ENVELOPE);
  const browser = await launchBrowser();
  const opened = await openDashboard(browser, url, viewport, options);
  try {
    await run(opened, viewport);
  } finally {
    await opened.context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

const VIEWPORTS = [
  { width: 390, height: 844, label: "모바일 390×844" },
  { width: 1440, height: 900, label: "데스크톱 1440×900" }
];

for (const viewport of VIEWPORTS) {
  test(`${viewport.label} — 요약·쿠팡 파트너스·경품·뮤즈 응모를 한 카드에 그린다`, async () => {
    await withDashboard(viewport, {}, async ({ page, errors }) => {
      await page.waitForFunction(() =>
        (document.getElementById("dash-ssal-prizes")?.textContent || "").includes("동해소주"));
      await page.waitForFunction(() =>
        (document.getElementById("dash-ssal-entries")?.textContent || "").includes("수원시 고향사랑기부제 경품"));

      /* 요약은 채널별 실적과 경품만 남는다 — 총 누적·오늘·설문 가입·추천 적립 타일은 없다. */
      const summary = await readText(page, "#dash-ssal-summary", /네이버페이/);
      assert.match(summary, /네이버페이/);
      assert.match(summary, /12,579/);
      assert.match(summary, /쿠팡/);
      assert.match(summary, /24,954/);
      assert.match(summary, /약사몰/);
      assert.match(summary, /6,000/);
      assert.match(summary, /예정 4,000/);
      assert.match(summary, /경품/);
      assert.match(summary, /34건/);
      assert.doesNotMatch(summary, /총 누적/);
      assert.doesNotMatch(summary, /설문 가입/);
      assert.doesNotMatch(summary, /추천 적립/);

      /* 없앤 네 패널은 DOM 에 없다. */
      for (const id of ["dash-ssal-codes", "dash-ssal-income", "dash-ssal-surveys", "dash-ssal-routines"]) {
        assert.equal(await page.locator(`#${id}`).count(), 0, `${id} 가 남아 있습니다`);
      }

      const prizes = await readText(page, "#dash-ssal-prizes", /동해소주 리뷰 이벤트/);
      assert.match(prizes, /동해소주 리뷰 이벤트/);
      assert.match(prizes, /크리스마스 경품/);
      /* 지난 마감(상대 -20일)은 '앞으로 올' 목록에 넣지 않는다. */
      assert.doesNotMatch(prizes, /지난 이벤트/);
      /* 🤖 뮤즈 응모 — 이벤트명·경품·마감일·응모일. 날짜가 없으면 '미정'/'확인 불가'. */
      const entries = await readText(page, "#dash-ssal-entries", /수원시 고향사랑기부제 경품/);
      assert.match(entries, /스타벅스 쿠폰/);
      /* 마감 픽스처는 오늘+21일 상대 날짜 — 기대값도 같은 기준에서 파생한다. */
      assert.match(entries, new RegExp(`마감 ${kstDayText(21).slice(5).replace("-", "\\/")}`));
      assert.match(entries, /응모 12\/10/);
      assert.match(entries, /농어촌공사 퀴즈/);
      assert.match(entries, /마감 미정/);
      assert.match(entries, /응모 확인 불가/);
      assert.equal(await readText(page, "#dash-ssal-tag", "경품 34건"), "경품 34건");
      await expectText(page, "#dash-ssal-note", /기준 12\/05 08:37/);

      /* 주입 시도는 텍스트로만 남는다. */
      assert.equal(await page.locator("#dash-ssalmeok img, #dash-ssalmeok script").count(), 0);
      assert.equal(await page.evaluate(() => window.__ssalXss), undefined);

      const overflow = await page.evaluate(() =>
        document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 1, `가로 스크롤이 생겼습니다: ${overflow}px`);
      assert.deepEqual(errors.filter(text => !text.startsWith("Failed to load resource")), [],
        "외부 뉴스 CSV 로딩 실패는 샌드박스 네트워크 탓 — 스크립트 오류만 본다");
    });
  });
}

test("데스크톱 1440×900 — 타일과 패널이 여러 열로 펼쳐진다", async () => {
  await withDashboard({ width: 1440, height: 900 }, {}, async ({ page }) => {
    await page.waitForFunction(() =>
      (document.getElementById("dash-ssal-prizes")?.textContent || "").includes("동해소주"));
    /* Round 92 — 펼침은 뮤즈 요약(메인)이 본다. 피클 실적은 접힌 <details> 안에 있다. */
    await page.waitForFunction(() =>
      (document.getElementById("dash-ssal-muse-summary")?.textContent || "").includes("총 번 돈"));
    const boxes = await page.evaluate(() => {
      const pick = id => {
        const el = document.querySelector(id);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width) };
      };
      return {
        panels: Array.from(document.querySelectorAll("#dash-ssalmeok .muse-panel")).map(el => {
          const r = el.getBoundingClientRect();
          return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width) };
        }),
        tiles: Array.from(document.querySelectorAll("#dash-ssal-muse-summary .ssal-tile")).map(el => {
          const r = el.getBoundingClientRect();
          return { x: Math.round(r.x), y: Math.round(r.y) };
        })
      };
    });
    /* 뮤즈 요약 패널은 네 개(최근 응모·기프티콘·최근 수익·리뷰 일정), 요약 타일은 네 개다. */
    assert.equal(boxes.panels.length, 4);
    assert.equal(boxes.tiles.length, 4);
    const tileRow = boxes.tiles.filter(t => t.y === boxes.tiles[0].y);
    assert.ok(tileRow.length >= 4, "요약 타일이 4열 이상으로 펼쳐지지 않았습니다");
  });
});

test("모바일 390×844 — 응답이 실패해도 카드가 깨지지 않고 이유를 보여 준다", async () => {
  await withDashboard({ width: 390, height: 844 }, { ssalStatus: 503 }, async ({ page, errors }) => {
    await page.waitForFunction(() =>
      (document.getElementById("dash-ssal-note")?.textContent || "").includes("불러오지 못했어요"));
    await expectText(page, "#dash-ssal-note", /state 브랜치 ssalmeok\.json/);
    await expectText(page, "#dash-ssal-summary", /불러오지 못했어요/);
    /* 경품 패널은 자기 길(/api/office/events)로 살아 있다. */
    await page.waitForFunction(() =>
      (document.getElementById("dash-ssal-prizes")?.textContent || "").includes("동해소주"));
    const overflow = await page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `가로 스크롤이 생겼습니다: ${overflow}px`);
    /* 콘솔에는 브라우저가 남기는 503 네트워크 경고만 있어야 한다(스크립트 오류 0). */
    assert.deepEqual(errors.filter(text => !text.startsWith("Failed to load resource")), []);
  });
});

test("모바일 390×844 — 파일은 있으나 비어 있으면 '기록 없음'으로 떨어진다", async () => {
  const empty = {
    ok: true, configured: true, updated_at: "",
    summary: {}, referral_codes: [], daily_income: [], surveys: [], routines: [], counts: {}
  };
  await withDashboard({ width: 390, height: 844 }, { ssalmeok: empty, ssalEntries: { ok: true, items: [] } }, async ({ page, errors }) => {
    await page.waitForFunction(() =>
      (document.getElementById("dash-ssal-entries")?.textContent || "").includes("아직 Muse 응모 기록이 없어요"));
    /* 값이 비어도 타일은 0 으로 그린다(빈칸·undefined 금지). */
    const summary = await readText(page, "#dash-ssal-summary", /네이버페이/);
    assert.match(summary, /네이버페이/);
    assert.match(summary, /0건/);
    assert.doesNotMatch(summary, /총 누적/);
    assert.equal(await readText(page, "#dash-ssal-tag", "경품 0건"), "경품 0건");
    await expectText(page, "#dash-ssal-entries", /아직 Muse 응모 기록이 없어요/);
    assert.deepEqual(errors.filter(text => !text.startsWith("Failed to load resource")), [],
        "외부 뉴스 CSV 로딩 실패는 샌드박스 네트워크 탓 — 스크립트 오류만 본다");
  });
});
