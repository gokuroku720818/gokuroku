/* Round 48 — 4단계 [레드팀] 12사이클: 고부하·악성 입력에서 레이아웃이 버티는가.

   Round 47 은 두 화면(390×844·1440×900)에서 **빈/정상 데이터**로 가로 넘침을 쟀다. 이번
   라운드는 레드팀 관점으로 데이터를 찌른다 — 시트·볼트·LLM 에서 온 값이 길고, 태그가 섞여
   있고, 행이 수백 개일 때 화면이 깨지지 않는가.

   이 파일이 고정하는 것:
   1. 긴 제목(한글 500자·공백 없는 토큰 400자)·XSS 페이로드·대량 행(작업함 200·경품 200·
      쌀먹 설문/수익/루틴 60·뉴스 5기간 10k 본문)에서도 두 화면 전 탭의 가로 넘침 `≤1px`.
   2. 페이로드가 **실행되지 않는다** — `window.__xss` 가 0 이고, 태그가 글자로 보인다.
   3. 페이지 오류 0건 — 값이 이상해도 렌더가 멈추지 않는다.
   4. 추첨일 자리 표기(`미공지`)가 빈 값과 구분되어 보인다.
   5. 캐시 표식이 `gc125`·`sw v225` 이상이고 `index.html`·`sw.js` 가 같은 값을 가리킨다.
*/

import test from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, pbkdf2Sync, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { chromium } from "playwright";
import { openOffice, REPO_ROOT } from "./lib/office-page.mjs";

const TEST_PASS = "round48-pass";
const MIN_GC = 125;
const MIN_SW = 225;
const API = "https://ai-debate-room-us.onrender.com";
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json"
};

const XSS_PAYLOADS = [
  '<img src=x onerror="window.__xss=(window.__xss||0)+1">',
  "<script>window.__xss=(window.__xss||0)+1</script>",
  '"><svg onload="window.__xss=(window.__xss||0)+1">',
  "<iframe srcdoc='<script>window.__xss=1</script>'></iframe>"
];
const LONG_KO = "가".repeat(500);
const LONG_TOKEN = "A".repeat(400);
const LONG_MIXED = ("경품응모" + LONG_TOKEN + "안내").repeat(10);

function heavyTasks() {
  return Array.from({ length: 200 }, (_, n) => ({
    Id: 1000 + n,
    Task: [LONG_KO, XSS_PAYLOADS[n % XSS_PAYLOADS.length], LONG_TOKEN, LONG_MIXED][n % 4],
    Room: n % 3 === 0 ? "research" : n % 3 === 1 ? "ceo" : "uwon",
    Status: n % 4 === 0 ? "pending" : n % 4 === 1 ? "running" : n % 4 === 2 ? "done" : "failed",
    Reply: XSS_PAYLOADS[(n + 1) % XSS_PAYLOADS.length] + " " + LONG_TOKEN,
    Result: LONG_KO + " " + XSS_PAYLOADS[(n + 2) % XSS_PAYLOADS.length],
    Assignee: XSS_PAYLOADS[n % XSS_PAYLOADS.length],
    CreatedAt: "2026-12-05 16:15:00",
    UpdatedAt: "2026-12-05 16:20:00"
  }));
}

function heavyEvents() {
  return Array.from({ length: 200 }, (_, n) => ({
    id: String(n),
    owner: n % 2 ? "우현" : "오공",
    event: [LONG_KO, XSS_PAYLOADS[n % XSS_PAYLOADS.length], LONG_MIXED, LONG_TOKEN][n % 4],
    deadline: n % 5 === 0 ? "2026-12-31" : "2027-01",
    draw_date: ["미공지", "미정", "—", "2026-12-15", "곧 발표"][n % 5],
    status: ["당첨", "발표대기", "응모완료", "미당첨", "이상한값"][n % 5],
    link: n % 3 === 0 ? "https://example.com/" + LONG_TOKEN : n % 3 === 1 ? "javascript:window.__xss=1" : "",
    note: XSS_PAYLOADS[n % XSS_PAYLOADS.length] + " " + LONG_KO,
    updated_at: "2026-12-05 16:15:00"
  }));
}

const SSALMEOK = {
  ok: true,
  updated_at: "2026-12-05 16:15:00",
  source: "Ssalmeok!A1:Z400",
  summary: {
    total_earned: 1234567, today_earned: 9800, naverpay_total: 45000, coupang_points: 12000,
    pharma_points: 33000, pharma_pending: 5000, survey_points: 78000, survey_joined: 42,
    survey_total: 60, prize_count: 17, referral_total: 9000
  },
  referral_codes: Array.from({ length: 60 }, (_, n) => ({
    panel: "패널" + n + LONG_TOKEN,
    code: "CODE-" + n + "-" + LONG_TOKEN,
    rule: LONG_KO + " " + XSS_PAYLOADS[n % XSS_PAYLOADS.length],
    earned: 1000 + n
  })),
  daily_income: Array.from({ length: 60 }, (_, n) => ({
    date: "2026-12-0" + ((n % 5) + 1), amount: 100 + n, detail: LONG_MIXED
  })),
  surveys: Array.from({ length: 60 }, (_, n) => ({
    name: LONG_KO,
    url: n % 2 ? "https://example.com/s/" + LONG_TOKEN : "javascript:window.__xss=1",
    status: XSS_PAYLOADS[n % XSS_PAYLOADS.length],
    done: n % 2 === 0,
    note: LONG_MIXED
  })),
  routines: Array.from({ length: 60 }, (_, n) => ({
    name: LONG_KO + n, state: n % 3 ? "on" : "paused",
    status: "매일 " + n + ":00", note: LONG_MIXED
  }))
};

const NEWS_BODY = ("## 아주 긴 분석 본문\n\n- " + LONG_MIXED + "\n").repeat(40) +
  "\n" + XSS_PAYLOADS.join("\n") + "\n\n| 항목 | 값 |\n| --- | --- |\n| " + LONG_TOKEN + " | 1 |\n";

const NEWS = {
  ok: true,
  updated_at: "2026-12-05 16:15:00",
  items: [
    { period: "1w", label: "1주일", title: LONG_KO, range_start: "2026-11-28", range_end: "2026-12-05", model: "gemini-4-hydrogen", created_at: "2026-12-05 09:00:00", markdown: NEWS_BODY },
    { period: "1m", label: "1개월", title: XSS_PAYLOADS[0], range_start: "2026-11-05", range_end: "2026-12-05", model: "gemini-4-hydrogen", created_at: "2026-12-05 09:10:00", markdown: NEWS_BODY },
    { period: "3m", label: "3개월", range_start: "2026-09-05", range_end: "2026-12-05", model: "x", created_at: "2026-12-05 09:20:00", markdown: NEWS_BODY },
    { period: "6m", label: "6개월", range_start: "2026-06-05", range_end: "2026-12-05", model: "x", created_at: "2026-12-05 09:30:00", markdown: NEWS_BODY },
    { period: "1y", label: "1년", range_start: "2025-12-05", range_end: "2026-12-05", model: "x", created_at: "2026-12-05 09:40:00", markdown: NEWS_BODY }
  ]
};

const OPEN_MEMOS = {
  ok: true, rev: 7, updated_at: "2026-12-05 16:15:00",
  items: Array.from({ length: 60 }, (_, n) => ({
    id: "memo-" + n + "-" + LONG_TOKEN.slice(0, 20),
    title: [LONG_KO, XSS_PAYLOADS[n % XSS_PAYLOADS.length], LONG_MIXED][n % 3],
    body: LONG_MIXED + " " + XSS_PAYLOADS[n % XSS_PAYLOADS.length],
    status: n % 2 ? "열림" : "완료",
    updated_at: "2026-12-05 16:15:00"
  })),
  hidden_threads: [], hidden_at: {}, hidden_rev: {}, deleted: {}, unhidden: {}
};

const DASHBOARD = {
  ok: true, found: false, updated_at: "2026-12-05 16:15:00",
  openTasks: Array.from({ length: 40 }, (_, n) => ({
    title: [LONG_KO, XSS_PAYLOADS[n % XSS_PAYLOADS.length], LONG_MIXED][n % 3],
    status: "열림", due: "12/31", tone: "todo"
  }))
};

/* 현황(status.enc.json) — 브라우저가 비밀번호로 복호화한다. 대시보드는 이 자료가 있어야
   `paintDashboard`(경품·쌀먹·뉴스 로더)까지 간다. 잠금 화면은 실사용과 같은 AES-GCM 형식. */
function buildStatus() {
  return {
    generatedAt: "2026-12-05T16:15:00+09:00",
    agent: { name: "자비스", state: "가동 중" },
    agents: [{ id: "jarvis", name: "자비스", role: "비서실장", room: "ceo" }],
    rooms: [{ id: "ceo", name: "대표실", icon: "👔", status: "active", statusLabel: "가동 중", now: "", tasks: [], logs: [], outputs: [] }],
    timeline: [],
    dashboard: {
      updatedAt: "2026-12-05 16:15",
      openTasks: DASHBOARD.openTasks,
      routines: Array.from({ length: 30 }, (_, n) => ({ name: LONG_KO + n, schedule: "매일 0" + (n % 9) + ":00", state: n % 2 ? "on" : "paused" })),
      pickleActivities: Array.from({ length: 20 }, (_, n) => ({ time: "2026-12-05 09:12", title: LONG_KO, summary: LONG_MIXED, status: "done" }))
    }
  };
}

function encryptStatus(payload, password = TEST_PASS) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const iter = 150000;
  const key = pbkdf2Sync(password, salt, iter, 32, "sha256");
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plaintext = JSON.stringify(payload);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return { v: 1, alg: "AES-GCM-256", kdf: "PBKDF2-SHA256", iter, salt: salt.toString("base64"), iv: iv.toString("base64"), ct: ct.toString("base64"), generatedAt: payload.generatedAt };
}

async function startFixtureServer() {
  const envelope = JSON.stringify(encryptStatus(buildStatus()));
  const server = createServer(async (req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    if (pathname === "/data/status.enc.json") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(envelope);
      return;
    }
    const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const file = normalize(join(REPO_ROOT, relative));
    if (!file.startsWith(normalize(REPO_ROOT))) { res.writeHead(403).end(); return; }
    try {
      const body = await readFile(file);
      res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404).end("not found");
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}/`, close: () => new Promise(r => server.close(r)) };
}

async function mockOffice(page) {
  await page.addInitScript(() => { window.__xss = 0; });
  const json = (body) => ({
    status: 200, contentType: "application/json; charset=utf-8",
    headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body)
  });

  await page.route(API + "/**", async route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.endsWith("/api/office/status")) return route.fulfill(json({ ok: true, pin_required: false, pin_valid: true, status_key: TEST_PASS }));
    if (pathname.endsWith("/api/office/events")) return route.fulfill(json({ ok: true, updated_at: "2026-12-05 16:15:00", source: "Events!A1:Z200", items: heavyEvents(), counts: {}, owners: {} }));
    if (pathname.endsWith("/api/office/ssalmeok")) return route.fulfill(json(SSALMEOK));
    if (pathname.endsWith("/api/office/news-analyses")) return route.fulfill(json(NEWS));
    if (pathname.endsWith("/api/office/open-memos")) return route.fulfill(json(OPEN_MEMOS));
    if (pathname.endsWith("/api/office/dashboard")) return route.fulfill(json(DASHBOARD));
    if (pathname.endsWith("/api/office/automations")) {
      return route.fulfill(json({
        ok: true, updated_at: "2026-12-05 16:15:00",
        routines: Array.from({ length: 30 }, (_, n) => ({
          key: "run" + n, name: LONG_KO + n, schedule: "매일 0" + (n % 9) + ":00",
          state: n % 2 ? "on" : "paused", last_result: "ok", last_run_at: "2026-12-05 08:00:00",
          next_run_at: "2026-12-06 08:00:00", safe_run: true
        }))
      }));
    }
    if (pathname.endsWith("/api/office/briefings")) return route.fulfill(json({ ok: true, dates: [], items: [] }));
    if (pathname.endsWith("/api/office/market-quotes")) return route.fulfill(json({ ok: true, quotes: [] }));
    return route.fulfill(json({ ok: false, error: "not_found" }));
  });

  await page.route("https://script.google.com/**", async route => {
    const url = new URL(route.request().url());
    const cb = url.searchParams.get("callback");
    const payload = JSON.stringify({ ok: true, tasks: heavyTasks() });
    await route.fulfill({
      status: 200, contentType: "application/javascript; charset=utf-8",
      headers: { "access-control-allow-origin": "*" },
      body: (cb ? cb + "(" : "") + payload + (cb ? ");" : "")
    });
  });
  await page.route("https://accounts.google.com/**", route => route.fulfill({
    status: 200, contentType: "text/javascript; charset=utf-8", body: "/* gsi stubbed */"
  }));
}

async function unlock(page) {
  await page.evaluate(pass => {
    sessionStorage.setItem("jabis-office-google-session", "round48-token");
    sessionStorage.setItem("jabis-office-pass", pass);
  }, TEST_PASS);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.documentElement.classList.contains("locked"), null, { timeout: 20000 });
}

async function overflow(page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

async function assertFits(page, label) {
  const px = await overflow(page);
  assert.ok(px <= 1, `${label}: 가로 넘침 ${px}px`);
}

async function assertNoXss(page, label) {
  const fired = await page.evaluate(() => window.__xss || 0);
  assert.equal(fired, 0, `${label}: XSS 페이로드가 실행됐습니다`);
  const visible = await page.evaluate(() => document.body.innerText);
  assert.ok(visible.includes("<img src=x") || visible.includes("<svg onload") || visible.includes("<script>"),
    `${label}: 페이로드가 글자로도 보이지 않습니다 — 값이 통째로 사라졌는지 확인 필요`);
}

for (const viewport of [
  { width: 390, height: 844, name: "모바일 390×844" },
  { width: 1440, height: 900, name: "데스크톱 1440×900" }
]) {
  test(`${viewport.name} — 긴 제목·XSS·대량 행에서도 전 탭이 넘치지 않고 스크립트가 실행되지 않는다`, async () => {
    const server = await startFixtureServer();
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, serviceWorkers: "block" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
      await mockOffice(page);
      await openOffice(page, server.url);
      await unlock(page);
      await page.waitForTimeout(800);

      await assertFits(page, `${viewport.name} 대시보드`);
      await assertNoXss(page, `${viewport.name} 대시보드`);

      /* 작업함 — 200행 + 500자 제목 */
      await page.click("#dash-tasks-btn");
      await page.waitForTimeout(500);
      await assertFits(page, `${viewport.name} 작업함`);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(150);

      /* 뉴스 — 5기간 × 10k 본문(결과가 있으면 아코디언이 펼쳐진 채로 그려진다) */
      await page.click('[data-screen="news"]');
      await page.waitForTimeout(500);
      await assertFits(page, `${viewport.name} 뉴스`);
      await assertNoXss(page, `${viewport.name} 뉴스`);

      /* 피클 대화 */
      await page.click('[data-screen="chat"]');
      await page.waitForTimeout(300);
      await assertFits(page, `${viewport.name} 피클 대화`);

      /* 카톡 */
      await page.click('[data-screen="kakao"]');
      await page.waitForTimeout(300);
      await assertFits(page, `${viewport.name} 카톡`);

      /* 정보 패널 — 데스크톱에만 버튼이 있다. */
      if (viewport.width >= 1000) {
        await page.click('[data-screen="dashboard"]');
        await page.waitForTimeout(200);
        await page.click("#panel-btn");
        await page.waitForTimeout(300);
        await assertFits(page, `${viewport.name} 정보 패널`);
        await page.keyboard.press("Escape");
      }

      assert.deepEqual(errors, [], `${viewport.name} 페이지 오류: ${errors.join(" | ")}`);
    } finally {
      await context.close();
      await browser.close();
      await server.close();
    }
  });
}

test("경품 추첨일 자리 표기는 '발표 미공지'로 보이고 낯선 값은 날짜처럼 보이지 않는다", async () => {
  const server = await startFixtureServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await context.newPage();
  try {
    await mockOffice(page);
    await openOffice(page, server.url);
    await unlock(page);
    await page.waitForTimeout(800);
    const text = await page.evaluate(() => document.body.innerText);
    assert.ok(text.includes("발표 미공지"), "추첨일 '미공지'가 화면에 보이지 않습니다(빈 값과 구분되지 않음)");
    assert.ok(text.includes("발표 미정") === false, "같은 뜻의 표기가 제각각 보입니다 — 한 문구로 모아야 합니다");
    assert.ok(!text.includes("javascript:"), "javascript: 링크가 본문에 새어 나옵니다");
  } finally {
    await context.close();
    await browser.close();
    await server.close();
  }
});

test("캐시 표식은 gc125·sw v225 이상이고 index.html 과 sw.js 가 같은 값을 가리킨다", async () => {
  const index = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const sw = await readFile(new URL("../sw.js", import.meta.url), "utf8");
  const indexGc = Number((index.match(/app\.js\?v=\d+gc(\d+)/) || [])[1]);
  const swGc = Number((sw.match(/app\.js\?v=\d+gc(\d+)/) || [])[1]);
  const swVersion = Number((sw.match(/CACHE_PREFIX \+ "v(\d+)"/) || [])[1]);
  assert.ok(indexGc >= MIN_GC, `index.html gc${indexGc} — gc${MIN_GC} 이상이어야 합니다`);
  assert.equal(swGc, indexGc, "index.html 과 sw.js 의 gc 표식이 다릅니다");
  assert.ok(swVersion >= MIN_SW, `sw v${swVersion} — v${MIN_SW} 이상이어야 합니다`);
  assert.match(index, /styles\.css\?v=\d+gc(\d+)/);
  assert.match(sw, /styles\.css\?v=\d+gc(\d+)/);
});
