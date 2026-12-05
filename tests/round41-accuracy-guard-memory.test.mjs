import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createCipheriv, pbkdf2Sync, randomBytes } from "node:crypto";
import { chromium } from "playwright";
import { makeMemoryApi, envelopeOf, memoryBlock } from "./lib/memory-harness.mjs";
import { assertCacheVersions } from "./lib/cache-version.mjs";
import { MOBILE_VIEWPORT, openOffice, startStaticServer } from "./lib/office-page.mjs";
import { readText } from "./lib/stable-text.mjs";

/* Round 41 — 1단계 [정확성·논리] 11사이클.
 *
 * 1) 재시도 가드(20초)의 **라벨·busy 정합**:
 *    - 요청이 도는 동안(busy) 안내가 사라지지 않고 버튼이 비활성 `재시도 중…` 으로 남는다.
 *    - 최소 간격 동안 라벨은 `잠시 후 다시` — 초 단위 숫자를 쓰지 않는다(그린 순간의 숫자가
 *      멈춰 서면 20초가 지나도 잠긴 것처럼 보였다).
 *    - 최소 간격이 끝나는 순간 일정표(`newsSyncJobs`)의 '다시 그리기' 한 칸이 버튼을 연다.
 *      새 타이머를 만들지 않는다(타이머 하나 원칙).
 * 2) `persistedMemory` 의 **TTL 결합**과 **과잉 망각**:
 *    - `stampPastTombstones` 가 그 기억의 TTL 로 표식을 다시 쓴다(24시간 기본값으로 늘리지 않는다).
 *    - 200 상한을 넘긴 표식은 키를 그대로 두 번째 칸에 옮긴다 — 시각 하나로 뭉개 그 시각보다
 *      먼저 기억된 **다른** 기억까지 잊지 않는다.
 * 3) `evDueDate` 의 연도 범위가 백엔드·검사기(1900~2100)와 같다.
 */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

function extractFn(name) {
  const start = app.indexOf("function " + name + "(");
  assert.ok(start >= 0, `${name} 함수를 찾지 못했습니다`);
  const open = app.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < app.length; i += 1) {
    if (app[i] === "{") depth += 1;
    else if (app[i] === "}") {
      depth -= 1;
      if (depth === 0) return app.slice(start, i + 1);
    }
  }
  throw new Error(`${name} 함수 본문이 닫히지 않았습니다`);
}

const pad2 = (n) => (n < 10 ? "0" : "") + n;

/* ── 1. 재시도 가드 라벨·busy 정합 ─────────────────────────────────── */

/* `Date.now()` 는 고정 시각, `new Date(x)` 는 진짜 Date — 안내 문구가 시각을 찍기 때문에 둘 다 필요하다. */
function fakeDate(nowRef) {
  const Real = Date;
  class FixedDate extends Real { static now() { return nowRef.value; } }
  return FixedDate;
}

function makeGuardHarness(nowRef, opts = {}) {
  const state = { paints: 0, tasks: 0, results: 0, armed: 0, resolve: null };
  const body = [
    "var NEWS_RETRY_MIN_MS = 20000;",
    "var newsRetry = { at: 0, busy: false, kind: \"\" };",
    "var newsWatchBackoff = { fails: 0, retryAt: 0 };",
    "var newsAnalysesFails = 0; var newsAnalyses = { retryAt: 0 };",
    "var newsAwaiting = {};",
    "var newsSyncJobs = [];",
    "function newsJobsOf(kind) { return newsSyncJobs.filter(function (job) { return job.kind === kind; }); }",
    "function newsDropJobs(kinds) { newsSyncJobs = newsSyncJobs.filter(function (job) { return kinds.indexOf(job.kind) < 0; }); return newsSyncJobs; }",
    "function newsArmJob(kind, at) { newsSyncJobs.push({ kind: kind, at: at }); return newsSyncJobs; }",
    extractFn("esc"),
    extractFn("newsRetryLeft"),
    extractFn("newsRetryBlocked"),
    extractFn("newsBackoffNotice"),
    extractFn("newsBackoffHTML"),
    extractFn("armNewsRetryPaint"),
    extractFn("retryNewsNow"),
    "return { html: newsBackoffHTML, notice: newsBackoffNotice, retry: retryNewsNow,",
    "  blocked: newsRetryBlocked, left: newsRetryLeft, state: newsRetry,",
    "  jobs: function () { return newsSyncJobs; }, watch: newsWatchBackoff, analyses: newsAnalyses };"
  ].join("\n");
  const api = new Function(
    "Date", "window", "armNewsSync", "addLive", "newsHasWaitingCancel",
    "loadTasks", "noteNewsPoll", "paintNewsAnalyses", "loadNewsAnalyses", "isUnlocked", body
  )(
    fakeDate(nowRef),
    { setTimeout(fn) { fn(); return 1; } },
    () => { state.armed += 1; },
    () => {},
    () => !!opts.waitingCancel,
    (done) => { state.tasks += 1; if (done) done(true, {}); },
    () => {},
    () => { state.paints += 1; },
    () => { state.results += 1; return new Promise((resolve) => { state.resolve = resolve; }); },
    () => opts.locked !== true
  );
  return { api, state };
}

test("최소 간격 라벨은 초를 세지 않는다 — 그린 순간의 숫자가 멈춰 서지 않게", () => {
  const now = { value: 1_800_000_000_000 };
  const h = makeGuardHarness(now);
  h.api.analyses.retryAt = now.value + 240000;
  h.api.state.at = now.value - 5000;        /* 5초 전에 한 번 눌렀다 — 최소 간격 안 */
  const first = h.api.html();
  assert.match(first, /잠시 후 다시/, first);
  assert.ok(!/\((\d+)초\)/.test(first), "초 단위 카운트다운이 남아 있습니다: " + first);
  assert.match(first, /disabled/, "가드 중에는 버튼이 비활성입니다");

  /* 최소 간격이 지나면 라벨이 그대로 열린다 — 숫자를 다시 그리지 않아도 된다. */
  h.api.state.at = now.value - 25000;
  const open = h.api.html();
  assert.match(open, /⟳ 지금 다시/, open);
  assert.ok(!/disabled/.test(open), "가드가 끝났는데 버튼이 잠겨 있습니다");
});

test("busy 중에는 안내가 유지되고 버튼이 '재시도 중…' 으로 잠긴다", async () => {
  const now = { value: 1_800_000_000_000 };
  const h = makeGuardHarness(now, { waitingCancel: true });
  h.api.watch.retryAt = now.value + 240000;
  assert.equal(h.api.retry(), true);

  /* 지연 일정은 지워졌지만 안내는 남아야 한다 — 예전에는 통째로 사라졌다. */
  assert.equal(h.api.notice().busy, true, "진행 중인데 안내가 사라졌습니다");
  const html = h.api.html();
  assert.match(html, /작업함 확인 다시 시도 중/, html);
  assert.match(html, /재시도 중…/, html);
  assert.match(html, /disabled/, html);

  h.state.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.api.state.busy, false);

  /* 시도가 또 실패해 재시도가 밀리면 같은 안내·버튼이 돌아오고, 라벨은 최소 간격을 알린다. */
  h.api.analyses.retryAt = now.value + 240000;
  assert.match(h.api.html(), /잠시 후 다시/);
});

test("최소 간격이 끝나는 순간을 일정표 한 칸으로 다시 그린다 — 타이머를 새로 만들지 않는다", async () => {
  const now = { value: 1_800_000_000_000 };
  const h = makeGuardHarness(now);
  h.api.analyses.retryAt = now.value + 240000;
  h.api.retry();
  h.state.resolve();
  await new Promise((resolve) => setImmediate(resolve));

  const paints = h.api.jobs().filter((job) => job.kind === "retry");
  assert.equal(paints.length, 1, "다시 그리기 일정이 하나가 아닙니다");
  assert.equal(paints[0].at, h.api.state.at + 20000 + 400, "최소 간격이 끝난 뒤에 그려야 합니다");
  assert.ok(paints[0].at > h.api.state.at + 20000, "간격보다 먼저 깨어나 잠긴 채 그립니다");

  /* 다시 눌러도 다시 그리기 일정이 쌓이지 않는다. */
  h.api.state.at = 0;
  h.api.retry();
  h.state.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.api.jobs().filter((job) => job.kind === "retry").length, 1);
});

/* ── 2. 저장 기억 — TTL 결합·과잉 망각 ─────────────────────────────── */

function fakeStorage(initial = {}) {
  return {
    data: { ...initial },
    getItem(key) { return Object.prototype.hasOwnProperty.call(this.data, key) ? this.data[key] : null; },
    setItem(key, value) { this.data[key] = String(value); },
    removeItem(key) { delete this.data[key]; }
  };
}

const idKey = (value) => {
  const s = String(value == null ? "" : value).replace(/[\u200b-\u200d\ufeff]/g, "").trim();
  return /^[0-9]+$/.test(s) ? String(Number(s)) : s;
};

function makeMemory(ls, now, key, opts) {
  const body = [extractFn("taskIdKey"), memoryBlock()].join("\n");
  return new Function(
    "localStorage", "Date", "taskIdKey", "MERGE_TOMBSTONE_TTL_MS", "MERGE_TOMBSTONE_MAX",
    "MERGE_TOMBSTONE_SPILL_MAX",
    body + "\nreturn persistedMemory(arguments[6], arguments[7]);"
  )(ls, { now: () => now.value }, idKey, 24 * 60 * 60 * 1000, 200, 400, key, { ...opts });
}

test("표식이 상한을 넘어도 살아 있는 다른 기억을 함께 잊지 않는다 — 과잉 망각 경계", () => {
  const now = { value: 1_800_000_000_000 };
  const ttl = 15 * 60 * 1000;             /* 취소 요청과 같은 15분 기억 */
  const key = "jabis-office-task-cancel-v1";
  const ls = fakeStorage();
  const memory = makeMemory(ls, now, key, { ttlMs: ttl, max: 200 });
  memory.load();
  memory.remember("live1");
  memory.save();

  /* 14분 뒤 — `live1` 은 아직 살아 있다. 그 순간 300건이 몰려 지워진다. */
  now.value += 14 * 60 * 1000;
  const drops = [];
  for (let id = 1000; id < 1300; id += 1) drops.push(String(id));
  memory.save(drops);
  assert.ok(memory.store["live1"] > 0, "같은 탭 메모리에서 살아 있는 값이 지워졌습니다");

  /* 다른 탭이 부팅하며 저장본을 읽는 상황 — 살아 있는 기억은 그대로 살아야 한다. */
  const again = makeMemory(ls, now, key, { ttlMs: ttl, max: 200 });
  again.load();
  assert.ok(again.store["live1"] > 0, "밀려난 표식 때문에 살아 있는 기억까지 잊었습니다(과잉 망각)");
});

test("다시 넣는 값의 표식은 그 기억의 TTL 로 다시 쓴다 — 24시간 기본값으로 늘지 않는다", () => {
  const now = { value: 1_800_000_000_000 };
  const ttl = 15 * 60 * 1000;
  const key = "jabis-office-task-cancel-v1";
  const ls = fakeStorage();
  const memory = makeMemory(ls, now, key, { ttlMs: ttl, max: 200 });
  memory.save(["7", "8"]);                 /* 두 키의 지운 표식(15분짜리 기억) */
  now.value += 2 * 60 * 60 * 1000;         /* 두 시간 뒤 */

  /* `7` 을 옛 시각으로 다시 넣으면 표식을 다시 쓴다 — 이때 `8`(수명 지난 표식)은 함께 버려야 한다. */
  memory.remember("7", now.value - 3 * 60 * 60 * 1000);
  const kept = envelopeOf(ls, key).drops;
  assert.equal(kept["7"], undefined, "다시 넣은 키의 표식이 남았습니다");
  assert.equal(kept["8"], undefined, "기억의 수명(15분)이 지난 표식을 24시간 기준으로 남겼습니다");
});

test("밀려난 칸도 기억의 수명으로 잘린다 — 저장소가 낡은 표식으로 차지 않는다", () => {
  const now = { value: 1_800_000_000_000 };
  const ttl = 15 * 60 * 1000;
  const key = "jabis-office-cancel-refused-v1";
  const ls = fakeStorage();
  const memory = makeMemory(ls, now, key, { ttlMs: ttl, max: 200 });
  /* 한 번의 저장은 세션 삭제 목록 상한(200)까지만 표식을 남긴다 — 여러 번 저장해 260개를 쌓는다. */
  for (let batch = 0; batch < 2; batch += 1) {
    const drops = [];
    for (let id = batch * 130 + 1; id <= batch * 130 + 130; id += 1) drops.push(String(id));
    memory.save(drops);
  }
  assert.ok(Object.keys(envelopeOf(ls, key).spill).length > 0, "상한을 넘긴 표식이 밀려난 칸에 없습니다");

  now.value += 16 * 60 * 1000;             /* 기억 수명이 지났다 */
  memory.save();
  assert.deepEqual(envelopeOf(ls, key).spill, {}, "수명이 지난 밀려난 표식이 남았습니다");
});

/* ── 3. 마감 연도 범위 — 백엔드·검사기와 같은 1900~2100 ─────────────── */

function dueHelpers() {
  return new Function("pad2", "EV_DUE_YEAR_MIN", "EV_DUE_YEAR_MAX",
    extractFn("evDateClean") + "\n" + extractFn("evDueDate") + "\n" + extractFn("evDueRank") +
    "\nreturn { date: evDueDate, rank: evDueRank };")(pad2, 1900, 2100);
}

test("마감 연도는 1900~2100 만 읽는다 — 화면과 서버가 같은 값을 본다", () => {
  const { date, rank } = dueHelpers();
  assert.equal(date("1900-01-01"), "1900-01-01");
  assert.equal(date("2100-12-31"), "2100-12-31");
  assert.equal(date("1899-12-31"), "", "1900년 이전은 서버가 '—'로 내보낸다");
  assert.equal(date("2101-01-01"), "", "2100년 이후도 같은 이유로 버린다");
  assert.equal(date("0050-01-01"), "", "0000년대 표기는 마감이 아니다");
  assert.equal(date("9999"), "", "연 단위 표기도 같은 범위를 본다");
  assert.equal(rank("1899-12-31", "2026-12-05"), 2, "범위 밖은 '마감 없음'으로 정렬한다");
});

/* ── 4. 업무 서버 주소·지시 방 정합 (보안·버그 점검) ──────────────────── */

const DEFAULT_BRAIN_API = "https://ai-debate-room-us.onrender.com";

function brainApiGuard(hostname = "gokuroku720818.github.io") {
  /* Round 43 — 루프백 허용은 '현재 페이지도 루프백'일 때만. 페이지 호스트를 주입해 두 경우를 본다. */
  const loc = { hostname };
  return new Function("DEFAULT_BRAIN_API", "location",
    extractFn("pageIsLoopback") + "\n" + extractFn("brainApiAllowed") + "\nreturn brainApiAllowed;")(DEFAULT_BRAIN_API, loc);
}

test("`?brain_api=` 로는 운영 서버·로컬 주소만 받는다 — 세션 토큰이 임의 주소로 가지 않게", () => {
  const allowed = brainApiGuard("127.0.0.1");   /* 개발 페이지(루프백) */
  assert.equal(allowed(DEFAULT_BRAIN_API), true, "운영 서버를 막았습니다");
  assert.equal(allowed(DEFAULT_BRAIN_API + "/"), true);
  assert.equal(allowed("http://localhost:8000"), true);
  assert.equal(allowed("http://127.0.0.1:5173"), true);
  /* 운영 페이지에서는 루프백 주소도 받지 않는다(Round 43). */
  const production = brainApiGuard("gokuroku720818.github.io");
  assert.equal(production("http://localhost:8000"), false, "운영 페이지가 루프백 주소를 받았습니다");
  assert.equal(production("http://127.0.0.1:5173"), false);
  assert.equal(production(DEFAULT_BRAIN_API), true);
  assert.equal(allowed("https://evil.example"), false, "임의 주소를 받았습니다");
  assert.equal(allowed("http://ai-debate-room-us.onrender.com"), false, "http 로 내려간 운영 주소");
  assert.equal(allowed("https://ai-debate-room-us.onrender.com.evil.example"), false, "이름이 비슷한 다른 호스트");
  assert.equal(allowed("https://ai-debate-room-us.onrender.com@evil.example/"), false, "사용자 정보로 위장한 주소");
  assert.equal(allowed("javascript:alert(1)"), false);
  assert.equal(allowed("//evil.example"), false);
  assert.equal(allowed(""), false);

  /* 링크로 들어온 주소는 저장 전에 같은 판정을 거친다. */
  const hook = app.slice(app.indexOf("function applyQueryBrainApi") >= 0 ? app.indexOf("function applyQueryBrainApi") : app.indexOf("(function applyQueryBrainApi"));
  assert.match(hook.slice(0, 900), /brainApiAllowed\(qApi\)/, "쿼리 주소를 검증 없이 저장합니다");
});

function makeChatHarness() {
  const posted = [];
  const vars = [
    "var gcOwner = \"relay\";",
    "var RELAY_ROOM = \"relay\"; var OBSIDIAN_ROOM = \"obsidian-search\";",
    "var PARTNER_TAG = \"[우현]\"; var SERVANT_TAG = \"[서브봇]\"; var RELAY_PREFIX = \"[릴레이]\";",
    "var OWNER_META = { jarvis: { label: \"자비스\", room: \"ceo\" }, uwon: { label: \"우현\" }, servant: { label: \"서브봇\" }, relay: { label: \"릴레이\" } };",
    "var pendingChat = [];"
  ].join("\n");
  const body = [extractFn("gcTaskPrefix"), extractFn("taskPostRoom"), extractFn("gcSendMessage")].join("\n");
  const api = new Function(
    "matchRule", "taskSendBlocked", "postTask", "addLive", "pushToast", "gcPaint", "loadTasks",
    "setTimeout", "document", "Date", vars + "\n" + body + "\nreturn { send: gcSendMessage };"
  )(
    () => ({ room: "ceo", label: "대표실" }), () => false,
    (text, room, done) => { posted.push({ text: text, room: room }); if (done) done(true, "ok"); },
    () => {}, () => {}, () => {}, () => {}, () => {},
    { getElementById: () => null }, fakeDate({ value: 1_800_000_000_000 })
  );
  return { api: api, posted: posted };
}

test("피클 대화 전송도 `taskPostRoom` 한 곳으로 방을 정한다 — 릴레이가 ceo 방으로 새지 않는다", () => {
  const h = makeChatHarness();
  h.api.send("릴레이 시작해줘");
  assert.equal(h.posted.length, 1);
  assert.equal(h.posted[0].room, "relay", "릴레이 지시가 릴레이 방으로 가지 않았습니다");
  assert.match(h.posted[0].text, /^\[릴레이\] /);
  /* 방 결정이 두 곳(중복 검사·전송)에서 갈리지 않는다. */
  assert.match(extractFn("gcSendMessage"), /postTask\(payload, room,/);
  assert.doesNotMatch(extractFn("gcSendMessage"), /postTask\(payload, rule\.room,/);
});

/* ── 5. e2e — 링크의 서버 주소가 설정을 바꾸지 못한다 ──────────────── */

test("모바일 — `?brain_api=` 임의 주소는 저장되지 않고, 로컬 주소만 저장된다", async () => {
  const { url, close } = await startStaticServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: MOBILE_VIEWPORT, serviceWorkers: "block" });
  const errors = [];
  try {
    const evil = await context.newPage();
    evil.on("pageerror", (error) => errors.push(error.message));
    await openOffice(evil, url + "?brain_api=https%3A%2F%2Fevil.example%2Fcollect");
    const saved = await evil.evaluate(() => {
      try { return localStorage.getItem("jabis-office-brain-cfg-v1") || ""; } catch (e) { return ""; }
    });
    assert.equal(saved.includes("evil.example"), false, "링크의 주소가 저장됐습니다: " + saved);

    const local = await context.newPage();
    local.on("pageerror", (error) => errors.push(error.message));
    await openOffice(local, url + "?brain_api=http%3A%2F%2F127.0.0.1%3A5173");
    const localSaved = await local.evaluate(() => {
      try { return JSON.parse(localStorage.getItem("jabis-office-brain-cfg-v1") || "{}"); } catch (e) { return {}; }
    });
    assert.equal(localSaved.apiUrl, "http://127.0.0.1:5173", "로컬 개발 주소는 받아야 합니다");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await close();
  }
});

/* ── 6. e2e — 최소 간격이 끝나면 버튼이 실제로 열린다 ───────────────── */

const TEST_PASS = "round41-pass";

function encryptedStatus(pass, payload) {
  const salt = randomBytes(16), iv = randomBytes(12), iter = 150000;
  const key = pbkdf2Sync(pass, salt, iter, 32, "sha256");
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final(), cipher.getAuthTag()]);
  return { salt: salt.toString("base64"), iv: iv.toString("base64"), ct: ct.toString("base64"), iter };
}

async function routeOffice(page, handlers) {
  await page.route("**/data/status.enc.json*", (route) => route.fulfill({
    status: 200, contentType: "application/json; charset=utf-8",
    body: JSON.stringify(encryptedStatus(TEST_PASS, { agent: { state: "가동 중" }, updatedAt: "2026-12-05 08:10:00" }))
  }));
  await page.route("https://ai-debate-room-us.onrender.com/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const cors = { "access-control-allow-origin": "*" };
    if (pathname.endsWith("/api/office/status")) {
      return route.fulfill({ status: 200, contentType: "application/json; charset=utf-8", headers: cors,
        body: JSON.stringify({ ok: true, pin_required: false, pin_valid: true, status_key: TEST_PASS }) });
    }
    if (pathname.endsWith("/api/office/news-analyses") && handlers.analyses) {
      return handlers.analyses(route, cors);
    }
    return route.fulfill({ status: 200, contentType: "application/json; charset=utf-8", headers: cors,
      body: JSON.stringify({ ok: true, items: [] }) });
  });
  await page.route("https://accounts.google.com/**", (route) => route.fulfill({
    status: 200, contentType: "text/javascript; charset=utf-8", body: "/* gsi stubbed */" }));
}

async function unlock(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    sessionStorage.setItem("jabis-office-google-session", "round41-token");
    sessionStorage.setItem("jabis-office-pass", "google-session");
    window.dispatchEvent(new Event("office-google-authenticated"));
  });
  await page.waitForFunction(() => !document.documentElement.classList.contains("locked"), null, { timeout: 15000 });
}

test("모바일 — 20초 최소 간격이 끝나면 잠긴 버튼이 스스로 열린다", async () => {
  const { url, close } = await startStaticServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: MOBILE_VIEWPORT, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !/status of 429/.test(message.text())) errors.push(message.text());
  });
  const state = { analyses: 0 };
  try {
    await routeOffice(page, {
      analyses: async (route, cors) => {
        state.analyses += 1;
        await route.fulfill({ status: 429, contentType: "application/json; charset=utf-8", headers: cors,
          body: JSON.stringify({ ok: false, error: "throttled" }) });
      }
    });
    await page.route("https://script.google.com/**", (route) => route.fulfill({
      status: 200, contentType: "application/json; charset=utf-8",
      headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ ok: true, tasks: [] }) }));

    await unlock(page, url);
    await page.click('[data-screen="news"]');
    await page.waitForSelector("#news-backoff:not([hidden]) .news-backoff-retry", { timeout: 15000 });

    await page.click("#news-backoff [data-news-retry]");
    await page.waitForSelector("#news-backoff [data-news-retry][disabled]", { timeout: 8000 });
    const reads = state.analyses;
    /* Round 51 — 요청은 진행 중(`재시도 중…`)과 비활성을 동시에 갖는다. 429 응답이 오기 전에
       한 번 읽으면 부하가 큰 CI 에서 `재시도 중…` 을 읽어 깨진다(단일 읽기 금지, Round 48 의 연장).
       "비활성 + 잠시 후 다시"로 **안정된 뒤** 읽는다. */
    await page.waitForFunction(() => {
      const btn = document.querySelector("#news-backoff [data-news-retry]");
      return !!btn && btn.disabled && /잠시 후 다시/.test(btn.textContent || "");
    }, null, { timeout: 8000 });
    const label = await readText(page, "#news-backoff [data-news-retry]", /잠시 후 다시/);
    assert.match(label, /잠시 후 다시/, label);

    /* 예전에는 이 자리에서 20초가 지나도 라벨·비활성이 멈춰 있었다(다시 그리는 타이머가 없었다). */
    await page.waitForSelector("#news-backoff:not([hidden]) [data-news-retry]:not([disabled])", { timeout: 26000 });
    assert.equal(state.analyses, reads, "다시 그리기만으로 요청이 나갔습니다");
    /* 라벨은 한 번에 읽지 않는다 (Round 48) — 부하가 큰 CI 에서는 다시 그리기 사이로
       `다시 시도 중` 상태가 한 번 스칠 수 있다. "열린 채로 안정되는가"를 기다린다. */
    await page.waitForFunction(() => {
      const btn = document.querySelector("#news-backoff [data-news-retry]");
      return !!btn && !btn.disabled && /⟳ 지금 다시/.test(btn.textContent || "");
    }, null, { timeout: 5000 });

    /* 정말 열렸는가 — 누르면 요청이 한 번 나간다. */
    await page.click("#news-backoff [data-news-retry]");
    for (let i = 0; i < 40 && state.analyses === reads; i += 1) await page.waitForTimeout(100);
    assert.ok(state.analyses > reads, "열린 버튼이 요청을 내지 않았습니다: " + reads + " → " + state.analyses);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, "가로 스크롤이 생겼습니다: " + overflow);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await close();
  }
});

/* ── 7. 캐시 버전 ───────────────────────────────────────────────────── */

test("에셋·캐시 버전이 한 헬퍼에서 검증된다 (gc113 · v213)", async () => {
  await assertCacheVersions(assert, { minGc: 113, minSw: 213, label: "Round 41" });
});
