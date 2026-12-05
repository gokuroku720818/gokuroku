import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createCipheriv, pbkdf2Sync, randomBytes } from "node:crypto";
import { chromium } from "playwright";
import { makeMemoryApi, envelopeOf, memoryBlock } from "./lib/memory-harness.mjs";
import { assertCacheVersions } from "./lib/cache-version.mjs";
import { MOBILE_VIEWPORT, startStaticServer } from "./lib/office-page.mjs";
import { readText } from "./lib/stable-text.mjs";

/* Round 40 — 4단계 [레드팀] 10사이클.
 *
 * 1) `[⟳ 지금 다시]` 연타 가드: 누르면 요청이 끝날 때까지 다시 받지 않고(busy), 끝난 뒤에도
 *    최소 간격(20초) 동안 받지 않는다. 지연이 watch(작업함 확인)면 수동 재시도가 `loadTasks` 를
 *    실제로 부른다 — 결과 재읽기만 하고 작업함을 옛 채로 두지 않는다.
 * 2) 월 단위 마감(`2027-01`)은 그 달 말일로 접어 정렬한다. 예전에는 날짜 접두사만 인식해
 *    "마감 없음"으로 맨 뒤로 밀렸다.
 * 3) 지운 표식(tombstone)이 200 상한을 넘어 밀려나도, 밀려난 키를 잃지 않고 아주 오래된 값의
 *    부활을 막는다(Round 41 에서 시각 바닥값 → 키를 그대로 남기는 칸으로 바뀌었다).
 * 4) 작업함 패널에도 watch 지연 안내를 띄운다(뉴스 화면과 같은 문구·같은 버튼).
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

function dueHelpers() {
  return new Function("pad2", "EV_DUE_YEAR_MIN", "EV_DUE_YEAR_MAX", extractFn("evDateClean") + "\n" + extractFn("evDueDate") + "\n" + extractFn("evDueRank") +
    "\nreturn { date: evDueDate, rank: evDueRank };")(pad2, 1900, 2100);
}

/* ── 1. 월 단위 마감 정렬 ───────────────────────────────────────────── */

test("월·연 단위 마감을 말일로 접는다 — '2027-01' 이 마감 없음으로 밀리지 않는다", () => {
  const { date, rank } = dueHelpers();
  assert.equal(date("2027-01"), "2027-01-31");
  assert.equal(date("2028-02"), "2028-02-29", "윤년 2월은 29일");
  assert.equal(date("2026-02"), "2026-02-28");
  assert.equal(date("2027"), "2027-12-31", "연 단위 마감은 그 해 말일");
  assert.equal(date("2026-12-13 23:30"), "2026-12-13", "시각이 붙어도 날짜만 쓴다");
  assert.equal(date(" 2026-12-13 "), "2026-12-13");
  assert.equal(date("2027-13"), "", "13월은 마감 없음");
  assert.equal(date("2027-02-30"), "", "없는 날짜는 마감 없음");
  assert.equal(date(""), "");
  assert.equal(date("마감 미정"), "");

  const today = "2026-12-05";
  assert.equal(rank("2027-01", today), 0, "다음 달 마감은 앞으로 올 마감");
  assert.equal(rank("2026-11", today), 1, "지난 달 마감은 지난 마감");
  assert.equal(rank("", today), 2);
});

test("정렬 — 앞으로 올 마감 → 지난 마감 → 마감 없음, 같은 무리에서는 날짜순", () => {
  const EV_STATUS_ORDER = ["당첨", "발표대기", "응모완료", "미당첨", "기타"];
  const evStatusOf = (row) => (EV_STATUS_ORDER.indexOf(row.status) >= 0 ? row.status : "기타");
  /* 경품 '오늘'은 KST(kstToday) — 테스트는 그 함수를 고정값으로 바꿔 끼운다(Round 43). */
  const evSort = new Function("EV_STATUS_ORDER", "evStatusOf", "pad2", "ymd", "kstToday", "EV_DUE_YEAR_MIN", "EV_DUE_YEAR_MAX",
    extractFn("evDateClean") + "\n" + extractFn("evDueDate") + "\n" + extractFn("evDueRank") + "\n" + extractFn("evSort") +
    "\nreturn evSort;")(EV_STATUS_ORDER, evStatusOf, pad2, () => "2026-12-05", () => "2026-12-05", 1900, 2100);
  const rows = [
    { event: "없음", status: "응모완료", deadline: "" },
    { event: "지난날", status: "응모완료", deadline: "2000-01-01" },
    { event: "먼달", status: "응모완료", deadline: "2099-05" },
    { event: "먼날", status: "응모완료", deadline: "2099-05-02" },
    { event: "이상", status: "응모완료", deadline: "2099-13-01" }
  ];
  assert.deepEqual(evSort(rows).map((row) => row.event), ["먼날", "먼달", "지난날", "없음", "이상"]);
});

/* ── 2. 수동 재시도 가드 (watch 지연 → loadTasks) ───────────────────── */

function makeRetryHarness(nowRef, opts = {}) {
  const state = { tasks: 0, results: 0, paints: 0, noted: [], resolve: null };
  const windowStub = { setTimeout(fn) { fn(); return 1; } };
  const source = [
    "var NEWS_RETRY_MIN_MS = 20000;",
    "var newsRetry = { at: 0, busy: false, kind: \"\" };",
    "var newsWatchBackoff = { fails: 0, retryAt: 0 };",
    "var NEWS_WATCH_BASE_MS = 30000, NEWS_WATCH_MAX_MS = 600000;",
    "var newsAnalysesFails = 0; var newsAnalyses = { retryAt: 0 };",
    "var newsSyncJobs = [];",
    "function newsJobsOf(kind) { return newsSyncJobs.filter(function (job) { return job.kind === kind; }); }",
    "function newsDropJobs(kinds) { newsSyncJobs = newsSyncJobs.filter(function (job) { return kinds.indexOf(job.kind) < 0; }); return newsSyncJobs; }",
    "function newsArmJob(kind, at) { newsSyncJobs.push({ kind: kind, at: at }); return newsSyncJobs; }",
    extractFn("esc"), extractFn("newsRetryLeft"), extractFn("newsRetryBlocked"),
    extractFn("newsBackoffNotice"), extractFn("armNewsRetryPaint"), extractFn("retryNewsNow"),
    "return { retry: retryNewsNow, blocked: newsRetryBlocked, left: newsRetryLeft,",
    "  retryState: newsRetry, watch: newsWatchBackoff, jobs: function () { return newsSyncJobs; } };"
  ].join("\n");
  const api = new Function(
    "Date", "window", "armNewsSync", "addLive", "newsHasWaitingCancel",
    "loadTasks", "noteNewsPoll", "paintNewsAnalyses", "loadNewsAnalyses", "isUnlocked", source
  )(
    { now: () => nowRef.value },
    windowStub,
    () => {},
    () => {},
    () => !!opts.waitingCancel,
    (done) => { state.tasks += 1; if (done) done(true, {}); },
    (ok, reason) => { state.noted.push([ok, reason]); },
    () => { state.paints += 1; },
    () => { state.results += 1; return new Promise((resolve) => { state.resolve = resolve; }); },
    () => true
  );
  return { api, state };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test("watch 지연이면 수동 재시도가 작업함을 실제로 한 번 읽는다", async () => {
  const now = { value: 1_800_000_000_000 };
  const h = makeRetryHarness(now);
  h.api.jobs().push({ kind: "watch", at: now.value + 240000 });
  h.api.watch.retryAt = now.value + 240000;

  assert.equal(h.api.retry(), true);
  assert.equal(h.state.tasks, 1, "watch 지연인데 작업함을 읽지 않았습니다");
  assert.equal(h.state.results, 1, "결과 재읽기도 함께 시도한다");
  assert.equal(h.api.retryState.busy, true, "요청이 끝나기 전에는 진행 중입니다");
  assert.equal(h.api.jobs().some((job) => job.kind === "watch"), false, "지운 watch 일정을 되살리지 않는다");

  /* 진행 중 연타 — 요청이 하나도 더 나가지 않는다. */
  assert.equal(h.api.retry(), false);
  assert.equal(h.state.tasks, 1);

  h.state.resolve();
  await flush();
  await flush();
  assert.equal(h.api.retryState.busy, false);
  assert.ok(h.api.left() > 0, "끝난 뒤에도 최소 간격이 남아야 한다");
  assert.equal(h.api.retry(), false, "최소 간격 안의 연타는 막는다");
  assert.equal(h.state.tasks, 1);

  now.value += 20001;
  assert.equal(h.api.blocked(), false, "최소 간격이 지나면 다시 받는다");
});

test("지연이 결과 재읽기뿐이면 작업함을 두드리지 않는다", async () => {
  const now = { value: 1_800_000_000_000 };
  const h = makeRetryHarness(now);
  h.api.retryState.retryAt = 0;
  h.api.retry();
  assert.equal(h.state.tasks, 0);
  assert.equal(h.state.results, 1);
});

test("취소를 기다리는 행이 있으면 watch 일정이 없어도 작업함을 읽는다", async () => {
  const now = { value: 1_800_000_000_000 };
  const h = makeRetryHarness(now, { waitingCancel: true });
  h.api.retry();
  assert.equal(h.state.tasks, 1);
});

/* ── 3. 지운 표식 바닥값 — 200 상한 밖에서도 부활 방지 ─────────────── */

function fakeStorage(initial = {}) {
  return {
    data: { ...initial },
    writes: [],
    getItem(key) { return Object.prototype.hasOwnProperty.call(this.data, key) ? this.data[key] : null; },
    setItem(key, value) { this.data[key] = String(value); this.writes.push(key); },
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
    "localStorage", "Date", "taskIdKey", "MERGE_TOMBSTONE_TTL_MS", "MERGE_TOMBSTONE_MAX", "MERGE_TOMBSTONE_SPILL_MAX",
    body + "\nreturn persistedMemory(arguments[6], arguments[7]);"
  )(ls, { now: () => now.value }, idKey, 24 * 60 * 60 * 1000, 200, 400, key, { ...opts });
}

test("표식이 200 상한을 넘어도 밀려난 키의 아주 오래된 값은 되살아나지 않는다", () => {
  const now = { value: 1_800_000_000_000 };
  const key = "jabis-office-cancel-refused-v1";
  const ttl = 24 * 60 * 60 * 1000;
  const oldAt = now.value - 60 * 60 * 1000;
  /* 다른 탭이 삭제 전에 읽어 둔 옛 값(키 1)이 저장본에 남아 있다. */
  const ls = fakeStorage({ [key]: JSON.stringify({ "1": oldAt }) });
  const memory = makeMemory(ls, now, key, { ttlMs: ttl, max: 200 });
  memory.load();

  /* 여러 번 저장하며 표식 저장소를 200개 넘게 쌓는다 — 상한을 넘긴 가장 오래된 표식(키 1)이 밀려난다. */
  for (let batch = 0; batch < 5; batch += 1) {
    const drops = [];
    for (let id = batch * 60 + 1; id <= batch * 60 + 60; id += 1) drops.push(String(id));
    memory.save(drops);
    now.value += 1000;
    if (batch === 0) {
      /* 다른 탭이 삭제 전에 읽어 둔 사본을 늦게 올린 상황 — 그 탭의 저장 경로도 병합을 거친다. */
      const staleTab = makeMemory(ls, now, key, { ttlMs: ttl, max: 200 });
      staleTab.store["1"] = oldAt;
      staleTab.save();
    }
  }

  /* 200 상한을 넘긴 가장 오래된 표식(키 1)은 밀려난 칸에 **키 그대로** 남아 있어야 한다. */
  const spill = envelopeOf(ls, key).spill;
  assert.ok(spill["1"] > 0, "밀려난 표식의 키를 잃었습니다");

  /* 다른 탭이 방금 남긴 기억(키 500)은 살아 있어야 한다. */
  const freshTab = makeMemory(ls, now, key, { ttlMs: ttl, max: 200 });
  freshTab.store["500"] = now.value - 100;
  freshTab.save();

  /* 다시 복원해도 옛 값이 살아나지 않는다. */
  const again = makeMemory(ls, now, key, { ttlMs: ttl, max: 200 });
  again.load();
  assert.equal(again.store["1"], undefined, "아주 오래된 값이 부활했습니다");
  assert.ok(again.store["500"] > 0, "살아 있는 값까지 지웠습니다");
});

test("밀려난 표식의 키를 다시 넣으면 살아난다 — 부활 방지가 재등록을 막지 않는다", () => {
  const now = { value: 1_800_000_000_000 };
  const key = "jabis-office-cancel-refused-v1";
  const ttl = 24 * 60 * 60 * 1000;
  const ls = fakeStorage();
  const memory = makeMemory(ls, now, key, { ttlMs: ttl, max: 200 });
  for (let batch = 0; batch < 5; batch += 1) {
    const drops = [];
    for (let id = batch * 60 + 1; id <= batch * 60 + 60; id += 1) drops.push(String(id));
    memory.save(drops);
    now.value += 1000;
  }

  now.value += 1000;
  memory.remember("1");
  memory.save();
  const saved = envelopeOf(ls, key).items;
  assert.ok(saved["1"] > 0, "다시 넣은 값이 밀려난 표식에 지워졌습니다");
});

/* ── 4. e2e — 결과 재읽기 지연에서 연타 가드 ───────────────────────── */

const TEST_PASS = "round40-pass";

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

async function unlock(page, url, seed) {
  if (seed) await page.addInitScript(seed);
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    sessionStorage.setItem("jabis-office-google-session", "round40-token");
    sessionStorage.setItem("jabis-office-pass", "google-session");
    window.dispatchEvent(new Event("office-google-authenticated"));
  });
  await page.waitForFunction(() => !document.documentElement.classList.contains("locked"), null, { timeout: 15000 });
}

test("모바일 — 결과 재읽기 429 뒤 [지금 다시] 한 번, 실패하면 버튼이 잠시 잠긴다", async () => {
  const { server, url, close } = await startStaticServer();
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
        await new Promise((resolve) => setTimeout(resolve, 350));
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
    const before = state.analyses;

    await page.click("#news-backoff [data-news-retry]");
    /* 진행 중에는 안내와 버튼이 남되 비활성 `재시도 중…` 이다(Round 41) — 예전에는 안내가
       통째로 사라져 '눌렀는데 아무 일도 없다'로 읽혔다. 눌러도 요청은 나가지 않는다. */
    await page.waitForFunction(() => window.__office.news().retrying === true, null, { timeout: 3000 });
    await page.waitForSelector("#news-backoff [data-news-retry][disabled]", { timeout: 3000 });
    assert.match(await readText(page, "#news-backoff [data-news-retry]", /재시도 중/), /재시도 중/);
    const busyReads = state.analyses;
    await page.evaluate(() => document.querySelector("#news-backoff [data-news-retry]").click());
    await page.waitForTimeout(200);
    assert.equal(state.analyses, busyReads, "진행 중 버튼이 요청을 하나 더 냈습니다");

    /* 실패하면 같은 규칙으로 다시 물러나고, 버튼은 최소 간격 동안 비활성이다.
       Round 40 은 진행 중(busy)에 안내가 사라졌지만, Round 41 부터는 busy 도 비활성 버튼으로
       보인다 — 먼저 진행이 끝나기를 기다린 뒤 최소 간격 라벨을 본다. */
    await page.waitForFunction(() => window.__office.news().retrying === false, null, { timeout: 8000 });
    await page.waitForSelector("#news-backoff:not([hidden]) [data-news-retry][disabled]", { timeout: 8000 });
    const guard = await page.evaluate(() => window.__office.news());
    assert.ok(guard.retryGuardMs > 0, "가드 남은 시간이 없습니다");
    assert.match(await readText(page, "#news-backoff [data-news-retry]", /잠시 후 다시/), /잠시 후 다시/);
    const after = state.analyses;
    await page.evaluate(() => document.querySelector("#news-backoff [data-news-retry]").click());
    await page.waitForTimeout(700);
    assert.equal(state.analyses, after, "비활성 버튼이 요청을 냈습니다");
    assert.ok(after > before, "첫 수동 재시도가 요청을 내지 않았습니다");

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, "가로 스크롤이 생겼습니다: " + overflow);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await close();
  }
});

test("모바일 — 작업함 패널에도 watch 지연 안내가 뜨고, 재시도가 작업함을 실제로 읽는다", async () => {
  const { server, url, close } = await startStaticServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: MOBILE_VIEWPORT, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !/status of 429/.test(message.text())) errors.push(message.text());
  });
  const state = { tasks: 0 };
  try {
    await routeOffice(page, {});
    await page.route("https://script.google.com/**", async (route) => {
      state.tasks += 1;
      const cors = { "access-control-allow-origin": "*" };
      if (state.tasks === 1) {
        return route.fulfill({ status: 200, contentType: "application/json; charset=utf-8", headers: cors,
          body: JSON.stringify({ ok: true, tasks: [{
            Id: "7", Status: "pending", Room: "news-analysis",
            Task: "[뉴스분석] period=1w 기간=1주일 2026-12-01~2026-12-05",
            CreatedAt: "2026-12-05 07:50:00"
          }] }) });
      }
      return route.fulfill({ status: 429, contentType: "application/json; charset=utf-8", headers: cors,
        body: JSON.stringify({ ok: false, error: "throttled" }) });
    });

    /* 취소를 접수한 뉴스 행 — watch(작업함 폴링) 일정이 서는 조건. */
    await unlock(page, url, () => {
      try {
        localStorage.setItem("jabis-office-task-cancel-v1", JSON.stringify({ "7": Date.now() }));
      } catch (e) {}
    });

    /* 1.5초 단계의 작업함 읽기가 429 → watch 백오프. */
    await page.waitForFunction(() => window.__office.news().tasksBackoff === true, null, { timeout: 15000 });
    await page.click("#dash-tasks-btn");
    await page.waitForSelector("#tasks-backoff:not([hidden]) [data-news-retry]", { timeout: 8000 });
    const text = await readText(page, "#tasks-backoff", /작업함 확인 지연/);
    assert.match(text, /작업함 확인 지연/);

    const reads = await page.evaluate(() => window.__office.news().tasksReads);
    await page.click("#tasks-backoff [data-news-retry]");
    await page.waitForFunction((n) => window.__office.news().tasksReads > n, reads, { timeout: 8000 });
    /* 다시 실패하면 패널 안내도 같은 가드로 잠긴다. */
    await page.waitForSelector("#tasks-backoff:not([hidden]) [data-news-retry][disabled]", { timeout: 8000 });

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, "가로 스크롤이 생겼습니다: " + overflow);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await close();
  }
});

/* ── 5. 캐시 버전 ───────────────────────────────────────────────────── */

test("에셋·캐시 버전이 한 헬퍼에서 검증된다 (gc111 · v211)", async () => {
  await assertCacheVersions(assert, { minGc: 111, minSw: 211, label: "Round 40" });
});
