import test from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, pbkdf2Sync, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { readText } from "./lib/stable-text.mjs";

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
  assert.match(html, /🪙 쌀먹 대시보드/);
  assert.match(html, /id="dash-ssal-summary"/);
  assert.match(html, /id="dash-ssal-codes"/);
  assert.match(html, /id="dash-ssal-income"/);
  assert.match(html, /id="dash-ssal-surveys"/);
  assert.match(html, /id="dash-ssal-routines"/);
  assert.match(html, /id="dash-ssal-prizes"/);
  assert.match(html, /id="dash-ssal-note"/);
  assert.match(html, /id="dash-ssal-refresh"/);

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

const root = fileURLToPath(new URL("../", import.meta.url));
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png"
};

/* 현황(status.enc.json)을 실제로 복호화해야 잠금 해제 뒤 paintDashboard 가 돌아
   경품(/api/office/events)·자동화·브리핑까지 함께 읽는다. 비밀번호는 서버가
   `/api/office/status` 의 `status_key` 로 내려 주는 값과 같아야 한다. */
const TEST_PASS = "round41-ssal-pass";

function encryptStatusFixture(payload, password = TEST_PASS) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const iter = 150000;
  const key = pbkdf2Sync(password, salt, iter, 32, "sha256");
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plaintext = JSON.stringify(payload);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return JSON.stringify({
    v: 1, alg: "AES-GCM-256", kdf: "PBKDF2-SHA256", iter,
    salt: salt.toString("base64"), iv: iv.toString("base64"), ct: ct.toString("base64"),
    generatedAt: payload.generatedAt
  });
}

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

const EVENTS = {
  ok: true, configured: true, updated_at: "2026-12-05T07:10:00+09:00",
  items: [
    { id: "e1", owner: "오공", event: "동해소주 리뷰 이벤트", deadline: "2026-12-13 23:30", draw_date: "2026-12-20", status: "응모완료", link: "https://example.com/a", note: "" },
    { id: "e2", owner: "우현", event: "크리스마스 경품", deadline: "2026-12-09", draw_date: "", status: "발표대기", link: "", note: "" },
    { id: "e3", owner: "오공", event: "지난 이벤트", deadline: "2026-11-20", draw_date: "", status: "당첨", link: "", note: "" }
  ],
  counts: { 응모완료: 1, 발표대기: 1, 당첨: 1, 미당첨: 0 },
  owners: { 오공: 2, 우현: 1 }
};

async function startServer(statusEnvelope) {
  const server = createServer(async (req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    if (pathname === "/data/status.enc.json" && statusEnvelope) {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(statusEnvelope);
      return;
    }
    const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const file = normalize(join(root, relative));
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    try {
      const body = await readFile(file);
      res.writeHead(200, { "content-type": mime[extname(file)] || "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404).end("not found");
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}

async function openDashboard(browser, url, viewport, options = {}) {
  const context = await browser.newContext({ viewport, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.route("https://ai-debate-room-us.onrender.com/**", async route => {
    const pathname = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({
      status, contentType: "application/json; charset=utf-8",
      headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body)
    });
    if (pathname.endsWith("/api/office/ssalmeok")) {
      if (options.ssalStatus && options.ssalStatus !== 200) return json({ ok: false, error: "boom" }, options.ssalStatus);
      return json(options.ssalmeok || SSALMEOK);
    }
    if (pathname.endsWith("/api/office/events")) return json(options.events || EVENTS);
    if (pathname.endsWith("/api/office/status")) return json({ ok: true, pin_required: false, pin_valid: true, status_key: TEST_PASS });
    if (pathname.endsWith("/api/office/dashboard")) return json({ ok: true, found: false, updated_at: "" });
    if (pathname.endsWith("/api/office/briefings")) return json({ ok: true, items: [] });
    if (pathname.endsWith("/api/office/automations")) return json({ ok: true, routines: [] });
    if (pathname.endsWith("/api/office/open-memos")) return json({ ok: true, items: [] });
    return json({ ok: false, error: "not_found" });
  });
  await page.route("https://script.google.com/**", route => route.fulfill({
    status: 200, contentType: "application/javascript; charset=utf-8",
    headers: { "access-control-allow-origin": "*" },
    body: route.request().url().includes("callback")
      ? "cb(" + JSON.stringify({ ok: false, error: "unauthorized" }) + ");"
      : JSON.stringify({ ok: false, error: "unauthorized" })
  }));
  await page.route("https://accounts.google.com/**", route => route.fulfill({
    status: 200, contentType: "text/javascript; charset=utf-8", body: "/* gsi stubbed */"
  }));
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
  const { server, url } = await startServer(STATUS_ENVELOPE);
  const browser = await chromium.launch({ headless: true });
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
  test(`${viewport.label} — 요약·추천코드·수익·설문·루틴·경품을 한 카드에 그린다`, async () => {
    await withDashboard(viewport, {}, async ({ page, errors }) => {
      await page.waitForFunction(() =>
        (document.getElementById("dash-ssal-surveys")?.textContent || "").includes("키위서베이"));
      await page.waitForFunction(() =>
        (document.getElementById("dash-ssal-prizes")?.textContent || "").includes("동해소주"));

      const summary = await readText(page, "#dash-ssal-summary", /총 누적/);
      assert.match(summary, /총 누적/);
      assert.match(summary, /20,712/);
      assert.match(summary, /8,133/);
      assert.match(summary, /12,579/);
      assert.match(summary, /24,954/);
      assert.match(summary, /13\/14/);
      assert.match(summary, /34건/);

      assert.match(await readText(page, "#dash-ssal-codes", /nrXEDaJeIV/), /nrXEDaJeIV/);
      assert.match(await readText(page, "#dash-ssal-codes", /추천인 가입 적립/), /추천인 가입 적립/);
      assert.match(await readText(page, "#dash-ssal-income", /12\/05/), /12\/05/);
      assert.match(await readText(page, "#dash-ssal-income", /8,133/), /8,133/);
      assert.match(await readText(page, "#dash-ssal-surveys", /서베이링크/), /서베이링크/);
      assert.equal(await readText(page, "#dash-ssal-surveys-count", "2/3"), "2/3");
      assert.match(await readText(page, "#dash-ssal-routines", /참스토어 출석체크/), /참스토어 출석체크/);
      assert.match(await readText(page, "#dash-ssal-routines", /정지/), /정지/);
      const prizes = await readText(page, "#dash-ssal-prizes", /동해소주 리뷰 이벤트/);
      assert.match(prizes, /동해소주 리뷰 이벤트/);
      assert.match(prizes, /크리스마스 경품/);
      /* 지난 마감(11/20)은 '앞으로 올' 목록에 넣지 않는다. */
      assert.doesNotMatch(prizes, /지난 이벤트/);
      assert.equal(await readText(page, "#dash-ssal-tag", "설문 2/3"), "설문 2/3");
      assert.match(await readText(page, "#dash-ssal-note", /기준 12\/05 08:37/), /기준 12\/05 08:37/);

      /* 주입 시도는 텍스트로만 남는다. */
      assert.equal(await page.locator("#dash-ssalmeok img, #dash-ssalmeok script").count(), 0);
      assert.equal(await page.evaluate(() => window.__ssalXss), undefined);

      const overflow = await page.evaluate(() =>
        document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 1, `가로 스크롤이 생겼습니다: ${overflow}px`);
      assert.deepEqual(errors, []);
    });
  });
}

test("데스크톱 1440×900 — 타일과 패널이 여러 열로 펼쳐진다", async () => {
  await withDashboard({ width: 1440, height: 900 }, {}, async ({ page }) => {
    await page.waitForFunction(() =>
      (document.getElementById("dash-ssal-surveys")?.textContent || "").includes("키위서베이"));
    const boxes = await page.evaluate(() => {
      const pick = id => {
        const el = document.querySelector(id);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width) };
      };
      return {
        codes: pick("#dash-ssalmeok .ssal-panel"),
        panels: Array.from(document.querySelectorAll("#dash-ssalmeok .ssal-panel")).map(el => {
          const r = el.getBoundingClientRect();
          return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width) };
        }),
        tiles: Array.from(document.querySelectorAll("#dash-ssal-summary .ssal-tile")).map(el => {
          const r = el.getBoundingClientRect();
          return { x: Math.round(r.x), y: Math.round(r.y) };
        })
      };
    });
    assert.ok(boxes.panels.length >= 5);
    const firstRow = boxes.panels.filter(p => p.y === boxes.panels[0].y);
    assert.ok(firstRow.length >= 2, "데스크톱에서 패널이 한 열로만 쌓였습니다");
    assert.ok(boxes.tiles.length === 8);
    const tileRow = boxes.tiles.filter(t => t.y === boxes.tiles[0].y);
    assert.ok(tileRow.length >= 4, "요약 타일이 4열 이상으로 펼쳐지지 않았습니다");
  });
});

test("모바일 390×844 — 응답이 실패해도 카드가 깨지지 않고 이유를 보여 준다", async () => {
  await withDashboard({ width: 390, height: 844 }, { ssalStatus: 503 }, async ({ page, errors }) => {
    await page.waitForFunction(() =>
      (document.getElementById("dash-ssal-note")?.textContent || "").includes("불러오지 못했어요"));
    assert.match(await readText(page, "#dash-ssal-note", /state 브랜치 ssalmeok\.json/), /state 브랜치 ssalmeok\.json/);
    assert.match(await readText(page, "#dash-ssal-summary", /불러오지 못했어요/), /불러오지 못했어요/);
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
  await withDashboard({ width: 390, height: 844 }, { ssalmeok: empty }, async ({ page, errors }) => {
    await page.waitForFunction(() =>
      (document.getElementById("dash-ssal-codes")?.textContent || "").includes("추천코드가 없습니다"));
    assert.match(await readText(page, "#dash-ssal-surveys", /설문 패널 기록이 없습니다/), /설문 패널 기록이 없습니다/);
    assert.match(await readText(page, "#dash-ssal-income", /수익 내역이 아직 없습니다/), /수익 내역이 아직 없습니다/);
    assert.match(await readText(page, "#dash-ssal-routines", /루틴 기록이 없습니다/), /루틴 기록이 없습니다/);
    /* 값이 비어도 타일은 0 으로 그린다(빈칸·undefined 금지). */
    const summary = await readText(page, "#dash-ssal-summary", /총 누적/);
    assert.match(summary, /총 누적/);
    assert.match(summary, /0\/0/);
    assert.equal(await readText(page, "#dash-ssal-tag", "총 0"), "총 0");
    assert.deepEqual(errors, []);
  });
});
