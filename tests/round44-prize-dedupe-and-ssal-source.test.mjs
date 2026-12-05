import test from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, pbkdf2Sync, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { extractFn } from "./lib/memory-harness.mjs";
import { officeUrl } from "./lib/office-page.mjs";
import { readText } from "./lib/stable-text.mjs";

/* Round 44 — 레드팀 11사이클: 경품 일정 중복 접수(서버 정본) · 쌀먹 실패 출처 구분.
   1) localStorage 기억이 없는 다른 기기·시크릿 창에서도, 작업함에 같은 마감의
      `[서브봇] CALENDAR_ADD` 행(pending/running/done)이 살아 있으면 '접수됨(비활성)'.
      취소(canceled)·실패 행은 다시 접수할 수 있어야 한다.
   2) 작업함이 늦게 도착해도 버튼이 뒤늦게 잠긴다(서버가 정본).
   3) 쌀먹 실패는 어느 파일(ssalmeok.json / events.json)이 왜 실패했는지 구분해 알린다.
   4) 390×844·1440×900 에서 가로 스크롤 0px. */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const sw = await readFile(new URL("../sw.js", import.meta.url), "utf8");

const root = fileURLToPath(new URL("../", import.meta.url));
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg"
};
const TEST_PASS = "round44-pass";

function encryptStatusFixture(payload, password = TEST_PASS) {
  const salt = randomBytes(16), iv = randomBytes(12), iter = 150000;
  const key = pbkdf2Sync(password, salt, iter, 32, "sha256");
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final(), cipher.getAuthTag()]);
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
  dashboard: { updatedAt: "2026-12-05 08:40", openTasks: [], routines: [], calendar: { events: [] }, pickleActivities: [] }
});

const SSALMEOK = {
  ok: true, configured: true, updated_at: "2026-12-05T08:37:00+09:00", source: "test",
  summary: { total_earned: 1, today_earned: 1, survey_joined: 1, survey_total: 1 },
  referral_codes: [{ panel: "키위서베이", code: "CODE1", rule: "" }],
  daily_income: [{ date: "12/05", amount: 1, detail: "퀴즈" }],
  surveys: [{ name: "키위서베이", url: "", status: "가입 완료", done: true, note: "" }],
  routines: [{ name: "출석체크", schedule: "매일", state: "on", status: "", note: "" }],
  counts: {}
};

const PRIZE_NAME = "동해소주 리뷰 이벤트";
const PRIZE_DUE = "2026-12-20";
const EVENTS = {
  ok: true, configured: true, updated_at: "2026-12-05T07:10:00+09:00",
  items: [
    { id: "e1", owner: "오공", event: PRIZE_NAME, deadline: PRIZE_DUE, draw_date: "", status: "응모완료", link: "", note: "" }
  ],
  counts: { 응모완료: 1 }, owners: { 오공: 1 }
};

const CAL_TASK_TEXT = "[서브봇] CALENDAR_ADD " + JSON.stringify({
  title: "🎁 " + PRIZE_NAME + " 마감", date: PRIZE_DUE, time: "", memo: "경품 응모 마감 · " + PRIZE_NAME
});

function taskRow({ id = "901", text = CAL_TASK_TEXT, status = "pending" } = {}) {
  return { Id: String(id), Task: text, Room: "ceo", Status: status, CreatedAt: "2026-12-05 10:00:00", UpdatedAt: "2026-12-05 10:00:00", Assignee: "서브봇" };
}

/* ── 정적 계약 ─────────────────────────────────────────────────────── */

test("경품 접수 차단은 localStorage 기억과 작업함 행을 함께 본다", () => {
  const fn = extractFn("prizeCalTaskState");
  assert.match(app, /var PRIZE_CAL_TASK_PREFIX = "\[서브봇\] CALENDAR_ADD ";/, "작업함 명령 접두사를 봐야 합니다");
  assert.match(app, /var PRIZE_CAL_TASK_LIVE = \{ pending: 1, running: 1, done: 1 \}/, "살아 있는 행 상태만 차단해야 합니다");
  assert.match(fn, /JSON\.parse\(/, "행의 JSON payload 를 읽어야 합니다");
  const blocked = extractFn("prizeCalBlocked");
  assert.match(blocked, /prizeCalDone\(/, "이 브라우저 기억을 먼저 본다");
  assert.match(blocked, /prizeCalTaskState\(/, "서버(작업함)도 함께 본다");
});

test("쌀먹 실패 문구가 파일 이름과 이유를 구분한다", () => {
  const failed = extractFn("ssalFailedHTML");
  assert.match(failed, /events\.json/);
  assert.match(failed, /ssalmeok\.json/);
  assert.match(app, /function ssalFailKind\(/);
  const events = app.slice(app.indexOf("function loadEvents"), app.indexOf("function loadEvents") + 900);
  assert.match(events, /ssalFailKind\(status\)/, "경품(events.json) 실패 이유를 남겨야 합니다");
});

test("버전 표시는 gc120 / sw v220 이상이다", () => {
  /* 라운드마다 버전이 올라간다 — 이 테스트는 '그때 이상'만 본다(고정 문자열은 다음 라운드에 깨진다). */
  /* 날짜 접두사(빌드 날짜)는 라운드마다 바뀐다 — 고정 문자열 대신 지금 파일이 가리키는 자산을 읽는다. */
  const asset = (html.match(/app\.js\?v=(\d{8}gc\d+)/) || [])[1] || "";
  const gc = Number((asset.match(/gc(\d+)$/) || [])[1]);
  const swv = Number((sw.match(/CACHE_PREFIX \+ "v(\d+)"/) || [])[1]);
  assert.ok(gc >= 120, `gc${gc}`);
  assert.ok(swv >= 220, `v${swv}`);
  assert.match(sw, new RegExp(`app\\.js\\?v=${asset}`));
});

/* ── 실측 하네스 ───────────────────────────────────────────────────── */

async function startServer() {
  const server = createServer(async (req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    if (pathname === "/data/status.enc.json") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(STATUS_ENVELOPE);
      return;
    }
    const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const file = normalize(join(root, relative));
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    try {
      res.writeHead(200, { "content-type": mime[extname(file)] || "application/octet-stream" });
      res.end(await readFile(file));
    } catch { res.writeHead(404).end("not found"); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { server, port: server.address().port };
}

function stubBrain(page, { ssalmeokStatus = 200, eventsStatus = 200 } = {}) {
  return page.route("https://ai-debate-room-us.onrender.com/**", async route => {
    const pathname = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({
      status, contentType: "application/json; charset=utf-8",
      headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body)
    });
    if (pathname.endsWith("/api/office/ssalmeok")) {
      return ssalmeokStatus === 200 ? json(SSALMEOK) : json({ ok: false, error: "state_read_failed" }, ssalmeokStatus);
    }
    if (pathname.endsWith("/api/office/events")) {
      return eventsStatus === 200 ? json(EVENTS) : json({ ok: false, error: "state_read_failed" }, eventsStatus);
    }
    if (pathname.endsWith("/api/office/status")) return json({ ok: true, pin_required: false, pin_valid: true, status_key: TEST_PASS });
    if (pathname.endsWith("/api/office/dashboard")) return json({ ok: true, found: false, updated_at: "" });
    if (pathname.endsWith("/api/office/briefings")) return json({ ok: true, items: [] });
    if (pathname.endsWith("/api/office/automations")) return json({ ok: true, routines: [] });
    if (pathname.endsWith("/api/office/open-memos")) return json({ ok: true, items: [] });
    return json({ ok: false, error: "not_found" }, 404);
  });
}

function stubTasks(page, rows, { delayMs = 0 } = {}) {
  return page.route("https://script.google.com/**", async route => {
    if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs));
    return route.fulfill({
      status: 200, contentType: "application/json; charset=utf-8",
      headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ ok: true, tasks: rows })
    });
  });
}

async function drain(page) {
  await page.evaluate(() => {
    sessionStorage.setItem("jabis-office-google-session", "round44-token");
    sessionStorage.setItem("jabis-office-pass", "google-session");
    window.dispatchEvent(new Event("office-google-authenticated"));
  });
  await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
}

async function withPage(viewport, run) {
  const { server, port } = await startServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport, serviceWorkers: "block" });
  const page = await context.newPage();
  await page.route("https://accounts.google.com/**", route => route.fulfill({ status: 200, body: "" }));
  try {
    await run(page, port);
  } finally {
    await context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

/* ── 1. 다른 기기(작업함에 이미 접수) ─────────────────────────────── */

test("다른 기기에서도 작업함에 접수된 마감은 '접수됨(비활성)'이고 다시 접수되지 않는다", async () => {
  await withPage({ width: 1440, height: 900 }, async (page, port) => {
    const posts = [];
    page.on("request", req => {
      if (req.method() === "POST" && req.url().includes("script.google.com")) {
        try { posts.push(JSON.parse(req.postData() || "{}")); } catch { /* form */ }
      }
    });
    await stubBrain(page);
    await stubTasks(page, [taskRow({ status: "done", id: "880" })]);
    await page.goto(officeUrl(`http://127.0.0.1:${port}/`, { e2e: true }), { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!(window.__office && window.__office.ready));
    await drain(page);
    await page.waitForSelector(".ssal-prize-cal.is-done", { timeout: 8000 });
    assert.match(await readText(page, ".ssal-prize-cal.is-done", /접수됨/), /접수됨/);
    assert.equal(await page.locator("[data-prize-cal]").count(), 0, "서버에 접수된 마감의 버튼이 남아 있습니다");
    assert.match(await page.getAttribute(".ssal-prize-cal.is-done", "title"), /작업함에 이미 접수/);
    const before = posts.length;
    await page.click(".ssal-prize-cal.is-done");
    await page.waitForTimeout(250);
    assert.equal(posts.length, before, "비활성 표시를 눌러 다시 접수되면 안 됩니다");
    const stored = await page.evaluate(() => localStorage.getItem("jabis-office-prize-cal-v1"));
    assert.equal(stored, null, "서버 기준 차단은 브라우저 기억을 새로 만들지 않습니다");
  });
});

test("취소된 일정 행은 다시 접수할 수 있다", async () => {
  await withPage({ width: 390, height: 844 }, async (page, port) => {
    await stubBrain(page);
    await stubTasks(page, [taskRow({ status: "canceled", id: "881" })]);
    await page.goto(officeUrl(`http://127.0.0.1:${port}/`, { e2e: true }), { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!(window.__office && window.__office.ready));
    await drain(page);
    await page.waitForSelector("[data-prize-cal]", { timeout: 8000 });
    await page.click("[data-prize-cal]");
    await page.waitForSelector("#cal-modal.open");
    assert.equal(await page.inputValue("#cal-date"), PRIZE_DUE);
    await page.click("#cal-cancel");
  });
});

test("작업함이 늦게 도착해도 접수된 마감 버튼이 뒤늦게 잠긴다", async () => {
  await withPage({ width: 1440, height: 900 }, async (page, port) => {
    await stubBrain(page);
    await stubTasks(page, [taskRow({ status: "pending", id: "882" })], { delayMs: 1200 });
    await page.goto(officeUrl(`http://127.0.0.1:${port}/`, { e2e: true }), { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!(window.__office && window.__office.ready));
    await drain(page);
    await page.waitForSelector("[data-prize-cal]", { timeout: 8000 });
    await page.waitForSelector(".ssal-prize-cal.is-done", { timeout: 8000 });
    assert.equal(await page.locator("[data-prize-cal]").count(), 0);
  });
});

/* ── 2. 쌀먹 실패 출처 구분 ───────────────────────────────────────── */

test("ssalmeok.json 이 실패하면 그 파일 이름과 이유를, events.json 이 실패하면 그 파일을 알린다", async () => {
  await withPage({ width: 390, height: 844 }, async (page, port) => {
    await stubBrain(page, { ssalmeokStatus: 500 });
    await stubTasks(page, []);
    await page.goto(officeUrl(`http://127.0.0.1:${port}/`, { e2e: true }), { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!(window.__office && window.__office.ready));
    await drain(page);
    for (const id of ["dash-ssal-codes", "dash-ssal-income", "dash-ssal-surveys", "dash-ssal-routines"]) {
      await page.waitForFunction(
        box => /ssalmeok\.json/.test((document.getElementById(box) || {}).textContent || ""),
        id, { timeout: 8000 }
      );
      const text = await readText(page, `#${id}`, /불러오지 못했어요/);
      assert.match(text, /불러오지 못했어요/, `${id}`);
      assert.match(text, /서버 응답 오류|연결을 확인|Google 세션/, `${id} 가 실패 이유를 알리지 않습니다`);
    }
    const note = await readText(page, "#dash-ssal-note", /ssalmeok\.json 을 불러오지 못했어요/);
  });

  await withPage({ width: 390, height: 844 }, async (page, port) => {
    await stubBrain(page, { eventsStatus: 500 });
    await stubTasks(page, []);
    await page.goto(officeUrl(`http://127.0.0.1:${port}/`, { e2e: true }), { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!(window.__office && window.__office.ready));
    await drain(page);
    await page.waitForFunction(() => /events\.json/.test((document.getElementById("dash-ssal-prizes") || {}).textContent || ""), { timeout: 8000 });
    const prizes = await readText(page, "#dash-ssal-prizes", /경품 이벤트\(events\.json\)을 불러오지 못했어요/);
    assert.match(prizes, /경품 이벤트\(events\.json\)을 불러오지 못했어요/);
    assert.match(prizes, /서버 응답 오류|연결을 확인|Google 세션/);
    const note = await readText(page, "#dash-ssal-note", /events\.json 도 불러오지 못했어요/);
  });
});

/* ── 3. 레이아웃 ──────────────────────────────────────────────────── */

for (const [label, viewport] of [["모바일 390×844", { width: 390, height: 844 }], ["데스크톱 1440×900", { width: 1440, height: 900 }]]) {
  test(`${label} 에서 가로 스크롤이 없다`, async () => {
    await withPage(viewport, async (page, port) => {
      await stubBrain(page);
      await stubTasks(page, [taskRow({ status: "done", id: "883" })]);
      await page.goto(officeUrl(`http://127.0.0.1:${port}/`, { e2e: true }), { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => !!(window.__office && window.__office.ready));
      await drain(page);
      await page.waitForSelector(".ssal-prize-cal.is-done", { timeout: 8000 });
      const overflow = await page.evaluate(() => ({
        doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        body: document.body.scrollWidth - document.body.clientWidth
      }));
      assert.ok(overflow.doc <= 0 && overflow.body <= 0, `${label} 가로 스크롤 ${JSON.stringify(overflow)}`);
    });
  });
}
