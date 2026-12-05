/* Round 45 — 1단계 [정확성·논리] 12사이클: 경품 중복 판정을 '원본 경품 키'로 정밀화.
 *
 * Round 44 는 작업함(`[서브봇] CALENDAR_ADD`) 행을 날짜+**제목**으로 비교했다. 그래서 접수
 * 확인 시트에서 제목을 고쳐 등록하면, 그 행의 제목이 원본과 달라져 다른 기기·나중 방문에서
 * 같은 마감을 다시 접수할 수 있었다. 이제 접수할 때 원본 키(`prize:<마감일>:<경품 이름>`)를
 * payload 에 함께 싣고, 판정은 **키를 먼저** 본다 — 제목이 달라도 같은 날짜·같은 경품이면
 * 같은 마감이다. 키가 없는 옛 행은 종전처럼 날짜+제목으로 본다(하위호환).
 */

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

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const sw = await readFile(new URL("../sw.js", import.meta.url), "utf8");

const root = fileURLToPath(new URL("../", import.meta.url));
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg"
};
const TEST_PASS = "round45-pass";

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
  dashboard: { updatedAt: "2026-12-05 14:20", openTasks: [], routines: [], calendar: { events: [] }, pickleActivities: [] }
});

const SSALMEOK = {
  ok: true, configured: true, updated_at: "2026-12-05T14:00:00+09:00", source: "test",
  summary: { total_earned: 1, today_earned: 1, survey_joined: 1, survey_total: 1 },
  referral_codes: [{ panel: "키위서베이", code: "CODE1", rule: "" }],
  daily_income: [{ date: "12/05", amount: 1, detail: "퀴즈" }],
  surveys: [{ name: "키위서베이", url: "", status: "가입 완료", done: true, note: "" }],
  routines: [{ name: "출석체크", schedule: "매일", state: "on", status: "", note: "" }],
  counts: {}
};

const PRIZE_NAME = "동해소주 리뷰 이벤트";
const OTHER_NAME = "광주사랑 지역화폐 이벤트";
const PRIZE_DUE = "2026-12-20";
const PRIZE_KEY = "prize:" + PRIZE_DUE + ":" + PRIZE_NAME;
const EDIT_TITLE = "내가 고친 제목";
const EVENTS = {
  ok: true, configured: true, updated_at: "2026-12-05T13:00:00+09:00",
  items: [
    { id: "e1", owner: "오공", event: PRIZE_NAME, deadline: PRIZE_DUE, draw_date: "", status: "응모완료", link: "", note: "" },
    { id: "e2", owner: "오공", event: OTHER_NAME, deadline: PRIZE_DUE, draw_date: "", status: "응모완료", link: "", note: "" }
  ],
  counts: { 응모완료: 2 }, owners: { 오공: 2 }
};

function calText({ title, date = PRIZE_DUE, prizeKey = null } = {}) {
  const payload = { title: title || ("🎁 " + PRIZE_NAME + " 마감"), date, time: "", memo: "경품 응모 마감 · " + PRIZE_NAME };
  if (prizeKey) payload.prize_key = prizeKey;
  return "[서브봇] CALENDAR_ADD " + JSON.stringify(payload);
}

let taskSeq = 900;
function taskRow({ text, status = "pending" } = {}) {
  taskSeq += 1;
  return { Id: String(taskSeq), Task: text, Room: "ceo", Status: status, CreatedAt: "2026-12-05 14:00:00", UpdatedAt: "2026-12-05 14:00:00", Assignee: "서브봇" };
}

/* ── 1. 정적 계약 — 키가 제목보다 먼저다 ───────────────────────────── */

test("경품 키는 공백을 접어 만들고, 작업함 판정은 제목보다 원본 키를 먼저 본다", () => {
  const keyFn = extractFn("prizeCalKey");
  assert.match(keyFn, /oneLine\(String\(due/, "마감일을 한 줄로 접어 키에 넣어야 합니다");

  const state = extractFn("prizeCalTaskState");
  assert.match(state, /payload\.prize_key/, "행이 실은 원본 키를 읽어야 합니다");
  const keyAt = state.indexOf("payload.prize_key");
  const titleAt = state.indexOf("payload.title");
  assert.ok(keyAt >= 0 && titleAt > keyAt, "키 비교가 제목 비교보다 먼저여야 합니다");
  assert.match(state, /if \(!due\) continue;/, "키가 없는 옛 행만 날짜+제목으로 봐야 합니다");

  const blocked = extractFn("prizeCalBlocked");
  assert.match(blocked, /prizeCalTaskState\(due, name, tag\)/, "차단 판정이 원본 키를 넘겨야 합니다");

  const submit = extractFn("ktSubmitCalendar");
  assert.match(submit, /payload\.prize_key = prizeTag/, "접수 payload 에 원본 키를 실어야 합니다");
  assert.match(submit, /prizeCalTaskState\("", "", prizeTag\)/, "보내기 직전에 한 번 더 봐야 합니다");
});

test("원본 키는 같은 경품의 다른 표기(앞뒤·중복 공백)를 같은 키로 접는다", () => {
  const keyFn = new Function(
    [extractFn("oneLine"), extractFn("ssalText"), extractFn("prizeCalKey")].join("\n") + "\nreturn prizeCalKey;"
  )();
  assert.equal(keyFn(PRIZE_DUE, "  " + PRIZE_NAME + "  "), PRIZE_KEY);
  assert.equal(keyFn(PRIZE_DUE, PRIZE_NAME.replace(" ", "   ")), PRIZE_KEY);
  assert.notEqual(keyFn("2026-12-21", PRIZE_NAME), PRIZE_KEY, "마감일이 다르면 다른 키입니다");
});

test("작업함 행 판정 — 키가 있으면 제목이 달라도 막고, 키 없는 옛 행은 예전 규칙으로 막는다", () => {
  const stateFn = new Function(
    "tasks",
    [
      'var PRIZE_CAL_TASK_PREFIX = "[서브봇] CALENDAR_ADD ";',
      "var PRIZE_CAL_TASK_LIVE = { pending: 1, running: 1, done: 1 };",
      extractFn("oneLine"), extractFn("ssalText"), extractFn("prizeCalTitle"), extractFn("prizeCalKey"),
      extractFn("prizeCalTaskState")
    ].join("\n") + "\nreturn prizeCalTaskState;"
  );

  // 모달에서 제목을 고쳐 접수한 행 — 키가 같으므로 같은 마감이다.
  const edited = stateFn([taskRow({ text: calText({ title: "🎁 " + EDIT_TITLE + " 마감", prizeKey: PRIZE_KEY }) })]);
  assert.equal(edited(PRIZE_DUE, PRIZE_NAME, PRIZE_KEY), "pending");

  // 옛 버전이 남긴 행(키 없음) — 날짜+원래 제목이 같으면 여전히 막는다.
  const legacy = stateFn([taskRow({ text: calText({}) })]);
  assert.equal(legacy(PRIZE_DUE, PRIZE_NAME, PRIZE_KEY), "pending");

  // 같은 날짜의 다른 경품은 막지 않는다.
  const other = stateFn([taskRow({ text: calText({ title: "🎁 " + OTHER_NAME + " 마감", prizeKey: "prize:" + PRIZE_DUE + ":" + OTHER_NAME }) })]);
  assert.equal(other(PRIZE_DUE, PRIZE_NAME, PRIZE_KEY), "");

  // 취소·실패 행은 다시 접수할 수 있다.
  const canceled = stateFn([taskRow({ text: calText({ prizeKey: PRIZE_KEY }), status: "canceled" })]);
  assert.equal(canceled(PRIZE_DUE, PRIZE_NAME, PRIZE_KEY), "");
  const failed = stateFn([taskRow({ text: calText({ prizeKey: PRIZE_KEY }), status: "failed" })]);
  assert.equal(failed(PRIZE_DUE, PRIZE_NAME, PRIZE_KEY), "");

  // 끝난 행은 'done' 으로 알린다(문구 구분).
  const done = stateFn([taskRow({ text: calText({ prizeKey: PRIZE_KEY }), status: "done" })]);
  assert.equal(done(PRIZE_DUE, PRIZE_NAME, PRIZE_KEY), "done");
});

test("경품 마감 날짜가 백엔드·검사기와 같은 규칙으로 꼬리 주석·점·한국어 표기를 읽는다", () => {
  const ev = new Function(
    [
      "var EV_DUE_YEAR_MIN = 1900, EV_DUE_YEAR_MAX = 2100;",
      'var pad2 = function (n) { return (n < 10 ? "0" : "") + n; };',
      extractFn("evDateClean"), extractFn("evDueDate")
    ].join("\n") + "\nreturn evDueDate;"
  )();
  const cases = [
    ["2026-12-31", "2026-12-31"],
    ["2026-12-31(회차)", "2026-12-31"],     // 시트 꼬리 주석
    ["2026-12-06 24:00", "2026-12-06"],     // 그날의 끝
    ["2026.12.31", "2026-12-31"],           // 점 표기
    ["2026년 12월 31일", "2026-12-31"],     // 한국어 표기
    ["2027년 1월호", "2027-01-31"],          // 연-월은 그 달 말일
    ["2027-01 초", "2027-01-31"],
    ["2101-01-01", ""],                     // 백엔드·검사기와 같은 1900~2100
    ["1899-12-31", ""],
    ["2026-02-29", ""],                     // 달력에 없는 날
    ["아무말", ""]
  ];
  for (const [raw, want] of cases) assert.equal(ev(raw), want, raw);
});

test("버전 표시는 gc122 / sw v222 이상이다", () => {
  /* 날짜 접두사(빌드 날짜)는 라운드마다 바뀐다 — 고정 문자열 대신 지금 파일이 가리키는 자산을 읽는다. */
  const asset = (html.match(/app\.js\?v=(\d{8}gc\d+)/) || [])[1] || "";
  const gc = Number((asset.match(/gc(\d+)$/) || [])[1]);
  const swv = Number((sw.match(/CACHE_PREFIX \+ "v(\d+)"/) || [])[1]);
  assert.ok(gc >= 122, `gc${gc} — gc122 이상이어야 합니다`);
  assert.ok(swv >= 222, `v${swv} — v222 이상이어야 합니다`);
  assert.match(sw, new RegExp(`app\\.js\\?v=${asset}`));
});

/* ── 2. 실측 하네스 ───────────────────────────────────────────────── */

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

function stubBrain(page) {
  return page.route("https://ai-debate-room-us.onrender.com/**", async route => {
    const pathname = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({
      status, contentType: "application/json; charset=utf-8",
      headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body)
    });
    if (pathname.endsWith("/api/office/ssalmeok")) return json(SSALMEOK);
    if (pathname.endsWith("/api/office/events")) return json(EVENTS);
    if (pathname.endsWith("/api/office/status")) return json({ ok: true, pin_required: false, pin_valid: true, status_key: TEST_PASS });
    if (pathname.endsWith("/api/office/dashboard")) return json({ ok: true, found: false, updated_at: "" });
    if (pathname.endsWith("/api/office/briefings")) return json({ ok: true, items: [] });
    if (pathname.endsWith("/api/office/automations")) return json({ ok: true, routines: [] });
    if (pathname.endsWith("/api/office/open-memos")) return json({ ok: true, items: [] });
    return json({ ok: false, error: "not_found" }, 404);
  });
}

/* 작업함 스텁 — `rows` 를 그대로 읽으므로 테스트가 도중에 행을 밀어 넣을 수 있다(늦은 도착). */
async function stubTasks(page, rows) {
  const seen = [];
  page.on("request", req => {
    if (req.method() === "POST" && req.url().includes("script.google.com")) {
      try { seen.push(JSON.parse(req.postData() || "{}")); } catch { /* form */ }
    }
  });
  await page.route("https://script.google.com/**", async route => {
    return route.fulfill({
      status: 200, contentType: "application/json; charset=utf-8",
      headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ ok: true, tasks: rows })
    });
  });
  return { posts: seen };
}

async function drain(page) {
  await page.evaluate(() => {
    sessionStorage.setItem("jabis-office-google-session", "round45-token");
    sessionStorage.setItem("jabis-office-pass", "google-session");
    window.dispatchEvent(new Event("office-google-authenticated"));
  });
  await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
}

async function openOffice(page, port) {
  await page.goto(officeUrl(`http://127.0.0.1:${port}/`, { e2e: true }), { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!(window.__office && window.__office.ready));
  await drain(page);
}

async function withPage(viewport, run) {
  const { server, port } = await startServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport, serviceWorkers: "block" });
  const page = await context.newPage();
  await page.route("https://accounts.google.com/**", route => route.fulfill({ status: 200, body: "" }));
  try {
    await run(page, port, { browser, server: () => `http://127.0.0.1:${port}/` });
  } finally {
    await context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

async function openPrizeSheet(page, name = PRIZE_NAME) {
  const row = page.locator(".ssal-prize-row", { hasText: name });
  await row.locator("[data-prize-cal]").click();
  await page.waitForSelector("#cal-modal.open");
}

/* ── 3. 다른 기기: 제목을 고쳐 접수한 행도 막힌다 ──────────────────── */

test("다른 기기가 제목을 고쳐 접수해도 같은 날짜·같은 경품은 '접수됨(비활성)'", async () => {
  await withPage({ width: 1440, height: 900 }, async (page, port) => {
    const tasks = await stubTasks(page, [
      taskRow({ text: calText({ title: "🎁 " + EDIT_TITLE + " 마감", prizeKey: PRIZE_KEY }), status: "done" })
    ]);
    await stubBrain(page);
    await openOffice(page, port);
    await page.waitForSelector(".ssal-prize-cal.is-done", { timeout: 8000 });

    const done = page.locator(".ssal-prize-row", { hasText: PRIZE_NAME }).locator(".ssal-prize-cal.is-done");
    assert.match(await done.textContent(), /접수됨/);
    assert.match(await done.getAttribute("title"), /작업함에 이미 접수/);
    assert.equal(await page.locator(".ssal-prize-row", { hasText: PRIZE_NAME }).locator("[data-prize-cal]").count(), 0,
      "제목이 달라도 같은 키의 마감 버튼이 남아 있습니다");

    const before = tasks.posts.length;
    await done.click();
    await page.waitForTimeout(200);
    assert.equal(tasks.posts.length, before, "비활성 표시를 눌러 다시 접수되면 안 됩니다");
  });
});

test("같은 날짜라도 다른 경품은 접수할 수 있다", async () => {
  await withPage({ width: 390, height: 844 }, async (page, port) => {
    await stubTasks(page, [taskRow({ text: calText({ prizeKey: PRIZE_KEY }), status: "done" })]);
    await stubBrain(page);
    await openOffice(page, port);
    await page.waitForSelector(".ssal-prize-cal.is-done", { timeout: 8000 });

    const otherRow = page.locator(".ssal-prize-row", { hasText: OTHER_NAME });
    assert.equal(await otherRow.locator("[data-prize-cal]").count(), 1, "다른 경품까지 막혔습니다");
    await otherRow.locator("[data-prize-cal]").click();
    await page.waitForSelector("#cal-modal.open");
    assert.equal(await page.inputValue("#cal-date"), PRIZE_DUE);
    await page.click("#cal-cancel");
  });
});

test("옛 버전이 남긴 행(원본 키 없음)도 날짜+제목이 같으면 막힌다", async () => {
  await withPage({ width: 390, height: 844 }, async (page, port) => {
    await stubTasks(page, [taskRow({ text: calText({}), status: "pending" })]);
    await stubBrain(page);
    await openOffice(page, port);
    await page.waitForSelector(".ssal-prize-cal.is-done", { timeout: 8000 });
    const row = page.locator(".ssal-prize-row", { hasText: PRIZE_NAME });
    assert.equal(await row.locator("[data-prize-cal]").count(), 0);
    assert.match(await row.locator(".ssal-prize-cal.is-done").textContent(), /접수됨/);
  });
});

/* ── 4. 모달에서 제목을 고쳐 접수 → 다른 기기가 막힌다 ─────────────── */

test("모달에서 제목을 고쳐 접수해도 원본 키가 실려 다른 기기에서 다시 접수되지 않는다", async () => {
  await withPage({ width: 1440, height: 900 }, async (page, port, ctx) => {
    const tasks = await stubTasks(page, []);
    await stubBrain(page);
    await openOffice(page, port);
    await page.waitForSelector("[data-prize-cal]", { timeout: 8000 });

    await openPrizeSheet(page);
    await page.fill("#cal-summary", "🎁 " + EDIT_TITLE + " 마감");
    await page.click("#cal-submit");
    await page.waitForFunction(() => !document.getElementById("cal-modal").classList.contains("open"), { timeout: 8000 });

    const sent = tasks.posts.map(body => String(body.task || ""));
    const calendar = sent.find(text => text.indexOf("[서브봇] CALENDAR_ADD ") === 0);
    assert.ok(calendar, "일정 등록 POST 가 없습니다");
    const payload = JSON.parse(calendar.slice("[서브봇] CALENDAR_ADD ".length));
    assert.equal(payload.title, "🎁 " + EDIT_TITLE + " 마감", "사용자가 고친 제목이 그대로 가야 합니다");
    assert.equal(payload.date, PRIZE_DUE);
    assert.equal(payload.prize_key, PRIZE_KEY, "원본 경품 키가 payload 에 실려야 합니다");

    // 그 행을 다른 기기가 읽는 상황 — 제목은 고친 값, 키는 원본.
    const server = ctx.server();
    /* 같은 브라우저의 새 컨텍스트 = 같은 저장소를 모르는 '다른 기기'(메모리 절약). */
    const other = await ctx.browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
    const page2 = await other.newPage();
    await page2.route("https://accounts.google.com/**", route => route.fulfill({ status: 200, body: "" }));
    await stubTasks(page2, [taskRow({ text: calendar, status: "pending" })]);
    stubBrain(page2);
    await page2.goto(officeUrl(server, { e2e: true }), { waitUntil: "domcontentloaded" });
    await page2.waitForFunction(() => !!(window.__office && window.__office.ready));
    await page2.evaluate(() => {
      sessionStorage.setItem("jabis-office-google-session", "round45-token-2");
      sessionStorage.setItem("jabis-office-pass", "google-session");
      window.dispatchEvent(new Event("office-google-authenticated"));
    });
    await page2.waitForFunction(() => !document.documentElement.classList.contains("locked"));
    await page2.waitForSelector(".ssal-prize-cal.is-done", { timeout: 8000 });
    const row2 = page2.locator(".ssal-prize-row", { hasText: PRIZE_NAME });
    assert.equal(await row2.locator("[data-prize-cal]").count(), 0, "다른 기기에서 같은 마감이 다시 열렸습니다");
    assert.match(await row2.locator(".ssal-prize-cal.is-done").textContent(), /접수됨/);
    await other.close();
  });
});

test("시트를 연 사이 다른 기기가 먼저 접수하면 보내지 않고 안내한다", async () => {
  await withPage({ width: 1440, height: 900 }, async (page, port) => {
    const rows = [];
    const tasks = await stubTasks(page, rows);
    await stubBrain(page);
    await openOffice(page, port);
    await page.waitForSelector("[data-prize-cal]", { timeout: 8000 });

    await openPrizeSheet(page);
    await page.fill("#cal-summary", "🎁 " + EDIT_TITLE + " 마감");

    // 다른 기기가 먼저 접수 → 새로고침(online)으로 작업함이 도착한다.
    rows.push(taskRow({ text: calText({ prizeKey: PRIZE_KEY }), status: "pending" }));
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await page.waitForSelector(".ssal-prize-cal.is-done", { timeout: 8000 });

    const before = tasks.posts.length;
    await page.click("#cal-submit");
    await page.waitForTimeout(300);
    assert.equal(tasks.posts.length, before, "이미 접수된 마감인데 POST 가 나갔습니다");
    const err = await readText(page, "#cal-err", /이미 접수/);
    assert.match(err, /이미 접수/);
  });
});
