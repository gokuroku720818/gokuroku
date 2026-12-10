/* Round 92 — 🤖 뮤즈 쌀먹 대시보드 (비서실 카드 교체·연동).
   비서실 쌀먹 카드의 주인이 바뀐다 — 피클 실적(볼트 state 브랜치 ssalmeok.json)에서
   뮤즈 대시보드(릴레이 `/api/muse-dashboard/summary`)로. 풀스택 스페이스는 공개 URL이
   없어 iframe 임베드가 안 되므로, 카드가 릴레이 요약을 직접 읽어 메인으로 그린다.
   · 제목은 "🤖 뮤즈 쌀먹 대시보드", 부제는 (응모 · 기프티콘 · 수익).
   · 요약 타일(총 번 돈·오늘 번 돈·기프티콘·응모) + 최근 응모·기프티콘 만료 임박·최근 수익·리뷰 일정.
   · 피클 실적(요약·쿠팡 파트너스·경품·뮤즈 응모)은 접힌 <details> 에 그대로 남는다 — 삭제 없음.
   · 브라우저는 세션 토큰만으로 읽는다(키는 브라우저로 오지 않는다).
   · 이름·내역은 반드시 텍스트로만 그린다(HTML 주입 금지). */

import test from "node:test";
import assert from "node:assert/strict";

import { readFile } from "node:fs/promises";

import { startOfficeRun } from "./lib/office-run.mjs";
import { encryptStatusBody, httpReply } from "./lib/office-mocks.mjs";
import { readText, expectText } from "./lib/stable-text.mjs";
import { kstDayText } from "./lib/kst-day.mjs";

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");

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

const PASS = "round92-muse-dash";
const STATUS = encryptStatusBody({
  generatedAt: new Date().toISOString(),
  agent: { name: "자비스", state: "가동 중" },
  rooms: [], timeline: [], selfImprovements: { updatedAt: new Date().toISOString(), meetings: [] },
  dashboard: { updatedAt: "2026-12-10 20:00", openTasks: [], routines: [], calendar: { events: [] }, pickleActivities: [] }
}, PASS);

/* ── 정적 계약 ─────────────────────────────────────────────────── */

test("카드 제목·안내·뮤즈 자리가 있고 피클 실적은 접힌 채로 남는다", () => {
  assert.match(html, /🤖 뮤즈 쌀먹 대시보드/);
  assert.match(html, /\(응모 · 기프티콘 · 수익\)/);
  assert.match(html, /자세한 내용은 뮤즈 앱의 쌀먹 대시보드에서 확인해 주세요/);
  for (const id of ["dash-ssal-muse-summary", "dash-ssal-muse-entries", "dash-ssal-muse-gifts",
    "dash-ssal-muse-earn", "dash-ssal-muse-reviews"]) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} 가 없습니다`);
  }
  /* 피클 실적은 삭제하지 않고 접은 <details> 안에 그대로 둔다. */
  assert.match(html, /<details class="ssal-legacy" id="dash-ssal-legacy">/);
  assert.doesNotMatch(html, /<details[^>]*\bopen\b/, "피클 실적이 기본으로 펼쳐져 있습니다");
  for (const id of ["dash-ssal-summary", "dash-ssal-coupang", "dash-ssal-prizes", "dash-ssal-entries", "dash-ssal-note"]) {
    assert.match(html, new RegExp(`id="${id}"`), `피클 실적 ${id} 가 사라졌습니다`);
  }
  /* 없앤 네 패널(추천코드·최근 수익·설문·루틴)은 돌아오지 않는다. */
  for (const id of ["dash-ssal-codes", "dash-ssal-income", "dash-ssal-surveys", "dash-ssal-routines"]) {
    assert.doesNotMatch(html, new RegExp(`id="${id}"`), `${id} 패널이 돌아왔습니다`);
  }
  assert.match(css, /\.muse-panel \{/);
  assert.match(css, /\.ssal-legacy \{/);
});

test("뮤즈 요약은 릴레이를 세션 토큰만으로 읽고, 값은 텍스트로만 그린다", () => {
  assert.match(app, /function loadMuseDash\(/);
  assert.match(app, /function paintMuseDash\(/);
  assert.match(app, /fetchDashJson\("\/api\/muse-dashboard\/summary"/);
  const load = bodyOf(app, "function loadMuseDash(");
  assert.doesNotMatch(load, /Authorization|X-API-Key/, "뮤즈 요약 조회에 키가 들어갔습니다");
  for (const fn of ["museEntriesHTML", "museEarningsHTML", "museGiftsHTML", "museReviewsHTML"]) {
    assert.match(bodyOf(app, `function ${fn}(`), /esc\(/, `${fn} 이 esc() 없이 그립니다`);
  }
  /* 뮤즈 요약 타일에 추천·설문은 없다. */
  assert.doesNotMatch(bodyOf(app, "function museSummaryHTML("), /추천|설문/);
  /* 새로고침·시작·그리기가 뮤즈 요약을 함께 부른다. */
  assert.match(bodyOf(app, "function bindSsalmeok("), /loadMuseDash\(true\)/);
  assert.match(bodyOf(app, "function paintDashboard("), /loadMuseDash\(false\)/);
  assert.match(bodyOf(app, "function startOffice("), /loadMuseDash\(false\)/);
});

/* ── 실측(e2e) ─────────────────────────────────────────────────── */

async function openRun(viewport, mocks = {}) {
  const run = await startOfficeRun({ viewport, statusEnvelope: STATUS });
  const errors = [];
  run.page.on("pageerror", (error) => errors.push(error.message));
  run.page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  await run.mock({ statusKey: PASS, appsScript: () => ({ ok: true, tasks: [] }), ...mocks });
  await run.page.addInitScript((pass) => {
    try {
      sessionStorage.setItem("jabis-office-google-session", pass);
      sessionStorage.setItem("jabis-office-pass", "google-session");
    } catch {}
  }, PASS);
  await run.open({ e2e: true });
  await run.page.waitForFunction(() => window.__office && window.__office.ready);
  await run.page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
  return { run, errors };
}

test("모바일 390×844 — 뮤즈 요약 타일·최근 응모·리뷰 일정이 그려진다", async () => {
  const { run, errors } = await openRun({ width: 390, height: 844 });
  try {
    await run.page.waitForFunction(() =>
      (document.getElementById("dash-ssal-muse-summary")?.textContent || "").includes("총 번 돈"));
    const summary = await readText(run.page, "#dash-ssal-muse-summary", /총 번 돈/);
    assert.match(summary, /총 번 돈/);
    assert.match(summary, /16,679원/);
    assert.match(summary, /응모/);
    assert.match(summary, /20건/);
    assert.match(summary, /발표대기 8/);
    const entries = await readText(run.page, "#dash-ssal-muse-entries", /행정안전부/);
    assert.match(entries, /행정안전부 풍수해·지진재해보험 OX 퀴즈/);
    assert.match(entries, /편의점 상품권 5천원/);
    assert.match(entries, /마감 12\/12/);
    const reviews = await readText(run.page, "#dash-ssal-muse-reviews", /코지24/);
    assert.match(reviews, /코지24/);
    assert.match(reviews, /12\/11/);
    /* 기프티콘이 없으면 빈 상태 문구가 뜬다. */
    await expectText(run.page, "#dash-ssal-muse-gifts", /만료 임박 기프티콘이 없어요/);
    /* 피클 실적 <details> 는 접힌 채다. */
    assert.equal(await run.page.evaluate(() => document.getElementById("dash-ssal-legacy").open), false);
    /* 주입 시도는 없다 — 카드 안에 img·script 가 없다. */
    assert.equal(await run.page.locator("#dash-ssalmeok img, #dash-ssalmeok script").count(), 0);
    const overflow = await run.page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `가로 스크롤이 생겼습니다: ${overflow}px`);
    assert.deepEqual(errors.filter((text) => !text.startsWith("Failed to load resource")), []);
  } finally {
    await run.close();
  }
});

test("모바일 390×844 — 요약이 실패해도 뮤즈 자리가 이유를 보이고 피클 실적은 살아 있다", async () => {
  const { run, errors } = await openRun({ width: 390, height: 844 }, {
    museDashboard: httpReply({ ok: false, error: "boom" }, { status: 503 })
  });
  try {
    /* "요약을 불러오지 못했어요"는 초기 상태 문구에도 있어 기다림 조건이 안 된다 —
       503 실패의 이유("서버 응답 오류")가 뜰 때까지 기다린다. */
    await run.page.waitForFunction(() =>
      (document.getElementById("dash-ssal-muse-summary")?.textContent || "").includes("서버 응답 오류"));
    await expectText(run.page, "#dash-ssal-muse-entries", /요약을 불러오지 못했어요/);
    /* 피클 요약은 자기 길(/api/office/ssalmeok)로 살아 있다 — 기본 목은 빈 요약이라 0원 타일. */
    const legacy = await readText(run.page, "#dash-ssal-summary", /네이버페이/);
    assert.match(legacy, /네이버페이/);
    assert.deepEqual(errors.filter((text) => !text.startsWith("Failed to load resource")), []);
  } finally {
    await run.close();
  }
});

test("모바일 390×844 — 주입 문자열은 텍스트로만 남고 D-day 를 그린다", async () => {
  const injected = {
    ok: true, rev: 9, updated_at: "2026-12-10T20:00:00+09:00",
    summary: {
      total_earned: 16679, today_earned: 0, usable_gifticons: 1,
      counts: { entries: 1, won: 0, lost: 0, waiting: 1 },
      recent_entries: [{
        title: "<img src=x onerror=\"window.__museXss=1\">",
        prize: "<script>bad()</script>", deadline: "2026-12-12", applied_at: "2026-12-10", status: "발표대기"
      }],
      recent_earnings: [],
      expiring_gifticons: [{ brand: "<b>스타벅스</b>", product: "아메리카노", expiry_date: kstDayText(3), days_left: 3 }],
      reviews: []
    }
  };
  const { run } = await openRun({ width: 390, height: 844 }, { museDashboard: injected });
  try {
    await run.page.waitForFunction(() =>
      (document.getElementById("dash-ssal-muse-entries")?.textContent || "").includes("<img"));
    assert.equal(await run.page.locator("#dash-ssalmeok img, #dash-ssalmeok script").count(), 0);
    assert.equal(await run.page.evaluate(() => window.__museXss), undefined);
    const gifts = await readText(run.page, "#dash-ssal-muse-gifts", /스타벅스/);
    assert.match(gifts, /D-3/);
    /* esc() 됐으면 textContent 에는 리터럴 "<b>" 가 그대로 보인다 — 태그로 해석되지 않는다.
       진짜 검사는 위의 img·script 개수 0 과 window.__museXss 다. */
    assert.match(gifts, /<b>스타벅스<\/b>/);
  } finally {
    await run.close();
  }
});
