import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { openOffice } from "./lib/office-page.mjs";

/* Round 37 — 1단계 [정확성·논리] 10사이클.
   1) 삭제(drop) 기억을 저장소에 남긴다(tombstone) — 삭제 전에 읽어 둔 다른 탭이 나중에 옛 값을
      써도 TTL 안에 부활하지 않는지. 다시 넣은 값은 늦은 시각으로 살아나는지.
   2) `loadNewsAwaiting()` 이 `NEWS_PERIODS` 선언 위치에 기대지 않는지(순서 의존성 제거).
   3) watch 30초 폴링이 429·네트워크 실패에서 지수 백오프하고 성공하면 30초로 돌아오는지.
   4) 디버그 제어 훅이 `?e2e=1` 로만 열리는지(navigator.webdriver 로는 열리지 않는지).
   5) 캐시 버전(gc107 · v207) 정렬. */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const sw = await readFile(new URL("../sw.js", import.meta.url), "utf8");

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

/* ── 1. tombstone 영속화 ─────────────────────────────────────────── */

function makeTabs(ls, now) {
  const body = [
    extractFn("readPersisted"),
    extractFn("tombstoneKey"),
    extractFn("readTombstones"), extractFn("tombstoneSpillKey"), extractFn("readTombstoneSpill"), extractFn("writeTombstoneSpill"),
    extractFn("writeTombstones"),
    extractFn("applyTombstones"),
    extractFn("stampPastTombstones"),
    extractFn("mergePersisted")
  ].join("\n");
  return new Function(
    "localStorage", "Date", "taskIdKey", "MERGE_TOMBSTONE_TTL_MS", "MERGE_TOMBSTONE_MAX", "MERGE_TOMBSTONE_SPILL_MAX",
    body + "\nreturn { merge: mergePersisted, stamp: stampPastTombstones, apply: applyTombstones, read: readPersisted, tombstones: readTombstones };"
  )(ls, { now: () => now.value }, idKey, 24 * 60 * 60 * 1000, 200, 400);
}

test("삭제 전에 읽어 둔 다른 탭이 저장해도 지운 키가 되살아나지 않는다", () => {
  const now = { value: 1_800_000_000_000 };
  const ls = fakeStorage();
  const key = "jabis-office-task-cancel-v1";
  const tabA = makeTabs(ls, now);
  const tabB = makeTabs(ls, now);

  /* 두 탭 모두 키 92 를 알고 있다. */
  tabA.merge(key, { 92: now.value - 60_000 });
  tabB.merge(key, { 92: now.value - 60_000 });

  /* A 가 92 를 지우고 저장한다. */
  tabA.merge(key, {}, ["92"]);
  assert.equal(JSON.parse(ls.data[key])["92"], undefined);

  /* B 는 그 전에 읽어 둔 92 를 메모리에 들고 나중에 저장한다 — 예전에는 이때 부활했다. */
  now.value += 5_000;
  const merged = tabB.merge(key, { 92: now.value - 65_000 });
  assert.equal(merged["92"], undefined, "tombstone 이 다른 탭의 옛 값을 막는다");
  assert.equal(JSON.parse(ls.data[key])["92"], undefined);

  /* A 탭이 닫힌 뒤(새 탭)에도 삭제는 유지된다 — 목록이 세션 메모리에 없어도 된다. */
  const tabC = makeTabs(ls, now);
  assert.equal(tabC.merge(key, { 92: now.value - 65_000 })["92"], undefined);
});

test("지운 키를 다시 넣으면 tombstone 보다 늦은 시각으로 살아난다", () => {
  const now = { value: 1_800_000_000_000 };
  const ls = fakeStorage();
  const key = "jabis-office-news-awaiting-v1";
  const tab = makeTabs(ls, now);
  tab.merge(key, { "1m": now.value - 1000 });
  tab.merge(key, {}, ["1m"]);
  assert.equal(JSON.parse(ls.data[key])["1m"], undefined);

  /* 같은 밀리초에 다시 접수해도 살아나야 한다(같은 값이면 병합이 tombstone 에 막힌다). */
  const stamp = tab.stamp(key, "1m");
  assert.ok(stamp > now.value, "tombstone 보다 늦은 시각");
  const merged = tab.merge(key, { "1m": stamp });
  assert.equal(merged["1m"], stamp);
  assert.equal(JSON.parse(ls.data[key])["1m"], stamp);
});

test("24시간이 지난 tombstone 은 저장되지 않고 병합을 막지 않는다", () => {
  const now = { value: 1_800_000_000_000 };
  const key = "k";
  const old = now.value - 25 * 60 * 60 * 1000;
  const ls = fakeStorage({ [key + "-drop-v1"]: JSON.stringify({ "92": old }) });
  const tab = makeTabs(ls, now);
  const merged = tab.merge(key, { 92: now.value - 60_000 });
  assert.equal(merged["92"], now.value - 60_000, "만료된 삭제 기억은 막지 않는다");
  assert.deepEqual(JSON.parse(ls.data[key + "-drop-v1"]), {}, "만료 tombstone 은 정리된다");
});

test("부팅 때 저장소에 남은 tombstone 을 메모리에도 적용한다", () => {
  const now = { value: 1_800_000_000_000 };
  const key = "jabis-office-news-awaiting-v1";
  const ls = fakeStorage({
    [key]: JSON.stringify({ "1m": now.value - 30_000 }),
    [key + "-drop-v1"]: JSON.stringify({ "1m": now.value - 10_000 })
  });
  const tab = makeTabs(ls, now);
  const store = { "1m": now.value - 30_000 };
  tab.apply(key, store);
  assert.equal(store["1m"], undefined);
});

test("지운 목록의 반복 저장이 삭제 시각을 계속 미루지 않는다", () => {
  const now = { value: 1_800_000_000_000 };
  const ls = fakeStorage();
  const key = "k";
  const tab = makeTabs(ls, now);
  tab.merge(key, {}, ["92"]);
  const first = JSON.parse(ls.data[key + "-drop-v1"])["92"];
  now.value += 10 * 60 * 1000;
  tab.merge(key, {}, ["92"]);
  assert.equal(JSON.parse(ls.data[key + "-drop-v1"])["92"], first);
});

/* ── 2. loadNewsAwaiting 순서 의존성 ─────────────────────────────── */

function loadAwaitingBare(ls, now) {
  const block = app.match(/var NEWS_AWAITING_KEY =[\s\S]*?\n  loadNewsAwaiting\(\);/);
  assert.ok(block, "결과 대기 블록을 찾지 못했습니다");
  const helpers = [
    extractFn("readPersisted"), extractFn("tombstoneKey"), extractFn("readTombstones"), extractFn("tombstoneSpillKey"), extractFn("readTombstoneSpill"), extractFn("writeTombstoneSpill"),
    extractFn("writeTombstones"), extractFn("applyTombstones"), extractFn("stampPastTombstones"),
    extractFn("mergePersisted"), extractFn("persistedMemory")
  ].join("\n");
  /* NEWS_PERIODS·newsPeriodMeta 를 넘기지 않는다 — 참조하면 ReferenceError 로 깨진다. */
  return new Function(
    "localStorage", "Date", "taskIdKey", "MERGE_TOMBSTONE_TTL_MS", "MERGE_TOMBSTONE_MAX", "MERGE_TOMBSTONE_SPILL_MAX", "NEWS_RESULT_WAIT_MS",
    helpers + "\nvar newsAwaiting = {};\n" + block[0] +
      "\nreturn { result: function (k) { return newsAwaiting[k] || 0; } };"
  )(ls, { now: () => now.value }, idKey, 24 * 60 * 60 * 1000, 200, 400, 10 * 60 * 1000);
}

test("결과 대기 복원은 기간 목록 선언 위치에 기대지 않는다", () => {
  const now = { value: 1_800_000_000_000 };
  const ls = fakeStorage({
    "jabis-office-news-awaiting-v1": JSON.stringify({ "1m": now.value - 60_000 })
  });
  const api = loadAwaitingBare(ls, now);
  assert.ok(api.result("1m") > 0, "NEWS_PERIODS 가 없어도 저장된 대기를 복원한다");
});

test("결과 대기 복원은 다른 탭의 tombstone 을 따른다", () => {
  const now = { value: 1_800_000_000_000 };
  const key = "jabis-office-news-awaiting-v1";
  const ls = fakeStorage({
    [key]: JSON.stringify({ "1m": now.value - 60_000 }),
    [key + "-drop-v1"]: JSON.stringify({ "1m": now.value - 30_000 })
  });
  assert.equal(loadAwaitingBare(ls, now).result("1m"), 0);
});

/* ── 3. watch 백오프 ─────────────────────────────────────────────── */

function loadScheduler(initial) {
  const vars = app.match(/var NEWS_SYNC_STEPS = \{[\s\S]*?var newsSyncJobs = \[[^\n]*\n/);
  assert.ok(vars, "동기화 일정표 선언을 찾지 못했습니다");
  const state = {
    now: 1_800_000_000_000, seq: 0, timers: new Map(),
    tasks: 0, results: 0, paints: 0, lives: [],
    unlocked: true, waiting: initial.waiting, fail: false, reason: "network"
  };
  const window = {
    setTimeout(fn, ms) { const id = ++state.seq; state.timers.set(id, { fn, at: state.now + ms }); return id; },
    clearTimeout(id) { state.timers.delete(id); }
  };
  const api = new Function(
    "window", "Date", "loadTasks", "loadNewsAnalyses", "paintNewsAnalyses", "isUnlocked",
    "newsHasWaitingCancel", "newsAwaitingResult", "addLive",
    vars[0] + "\nvar newsWatchBackoff = { fails: 0, retryAt: 0 };\nvar NEWS_WATCH_BASE_MS = 30000;\nvar NEWS_WATCH_MAX_MS = 600000;\nvar newsAwaiting = {};\n" +
      "var newsAnalyses = { retryAt: 0 };\n" +   /* Round 38 — 재무장이 결과 재읽기 백오프도 씻는다 */
      extractFn("nextBackoffFails") + "\n" + extractFn("backoffDelay") + "\n" +
      [
        extractFn("newsWatchDelay"), extractFn("noteNewsPoll"), extractFn("armNewsSync"),
        extractFn("newsScheduleSync"), extractFn("runNewsSync"), extractFn("rearmNewsSync")
      ].join("\n") +
      "\nreturn { schedule: newsScheduleSync, rearm: rearmNewsSync, delay: newsWatchDelay, jobs: function () { return newsSyncJobs; } };"
  )(
    window, { now: () => state.now },
    (done) => { state.tasks += 1; if (state.fail) { if (done) done(false, state.reason); } else if (done) done(true, {}); },
    () => { state.results += 1; },
    () => { state.paints += 1; },
    () => state.unlocked,
    () => state.waiting,
    () => 0,
    (text) => { state.lives.push(text); }
  );
  function advance(ms) {
    const target = state.now + ms;
    for (;;) {
      let nextId = 0, nextAt = Infinity;
      state.timers.forEach((timer, id) => { if (timer.at < nextAt) { nextAt = timer.at; nextId = id; } });
      if (!nextId || nextAt > target) break;
      const timer = state.timers.get(nextId);
      state.timers.delete(nextId);
      state.now = timer.at;
      timer.fn();
    }
    state.now = target;
  }
  const nextAt = () => {
    let at = Infinity;
    state.timers.forEach(timer => { if (timer.at < at) at = timer.at; });
    return at;
  };
  return { api, state, advance, nextAt };
}

test("watch 는 실패가 이어지면 간격을 늘리고 성공하면 30초로 돌아온다", () => {
  const { api, state, advance, nextAt } = loadScheduler({ waiting: true });
  api.schedule("tasks");
  advance(300_000);                      /* 단계표 마지막(300초) */
  assert.equal(state.tasks, 6);
  assert.equal(nextAt() - state.now, 30_000, "정상일 때 watch 는 건강한 30초");

  /* 429 — 한 번에 8배(240초)로 물러난다. */
  state.fail = true; state.reason = "throttled";
  advance(30_000);
  assert.equal(state.tasks, 7);
  assert.equal(nextAt() - state.now, 240_000, "429 뒤에는 240초");

  /* 계속 실패하면 2배씩 — 240 → 480 → 600초(최대 10분). */
  advance(240_000);
  assert.equal(state.tasks, 8);
  assert.equal(nextAt() - state.now, 480_000);
  advance(480_000);
  assert.equal(state.tasks, 9);
  assert.equal(nextAt() - state.now, 600_000, "최대 10분을 넘지 않는다");
  assert.ok(state.lives.some(text => text.includes("폴링 간격")), "지연을 사용자에게도 알린다");

  /* 성공하면 기본 30초로 복귀. */
  state.fail = false;
  advance(600_000);
  assert.equal(state.tasks, 10);
  assert.equal(nextAt() - state.now, 30_000);
  assert.equal(api.delay(), 30_000);
});

test("watch 는 기다릴 일이 없어지면 멈추고 백오프 상태도 남기지 않는다", () => {
  const { api, state, advance } = loadScheduler({ waiting: true });
  api.schedule("tasks");
  advance(300_000);
  state.fail = true; state.reason = "network";
  advance(30_000);
  state.waiting = false;
  advance(600_000);
  assert.equal(api.jobs().filter(job => job.kind === "watch" || job.kind === "tick").length, 0);
  api.rearm();
  assert.equal(state.tasks, 7, "기다릴 일이 없으면 재무장도 요청하지 않는다");
});

test("429 는 POST 읽기를 쿼리(?pw=)로 내리지 않는다", () => {
  assert.match(app, /err && err\.status === 429 \? "throttled" : "network"/);
  const post = app.slice(app.indexOf("function readTasksViaPost("), app.indexOf("function loadTasks("));
  assert.match(post, /payload === "network" \|\| payload === "timeout" \|\| payload === "throttled"/);
});

/* ── 4. 디버그 게이트 ────────────────────────────────────────────── */

const root = fileURLToPath(new URL("../", import.meta.url));
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png"
};

async function startServer() {
  const server = createServer(async (req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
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

test("모바일 — 제어 훅은 ?e2e=1 에서만 열리고 실사용 표면에는 없다", async () => {
  const { server, url } = await startServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const errors = [];
  try {
    /* 자동화 브라우저라도(navigator.webdriver === true) e2e 표시가 없으면 제어 훅은 닫혀 있다. */
    const plain = await context.newPage();
    plain.on("pageerror", error => errors.push(error.message));
    await plain.goto(url, { waitUntil: "networkidle" });
    assert.equal(await plain.evaluate(() => navigator.webdriver), true, "Playwright 는 webdriver 를 켠다");
    const plainSurface = await plain.evaluate(() => ({
      ready: !!window.__office && window.__office.ready === true,
      news: typeof window.__office?.news,
      loadState: typeof window.__office?.loadState,
      stats: typeof window.__office?.stats,
      subject: typeof window.__office?.subject
    }));
    assert.deepEqual(plainSurface, { ready: true, news: "function", loadState: "function", stats: "undefined", subject: "undefined" });

    const e2e = await context.newPage();
    e2e.on("pageerror", error => errors.push(error.message));
    await openOffice(e2e, url);
    const e2eSurface = await e2e.evaluate(() => ({
      stats: typeof window.__office?.stats,
      subject: typeof window.__office?.subject,
      state: typeof window.__office?.state
    }));
    assert.deepEqual(e2eSurface, { stats: "function", subject: "function", state: "function" });

    const overflow = await e2e.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, "가로 스크롤이 생겼습니다: " + overflow);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

/* ── 5. 캐시 버전 ────────────────────────────────────────────────── */

test("에셋·캐시 버전을 함께 올렸다 (gc107 · v207)", () => {
  const v = html.match(/\?v=([0-9a-z]+)/);
  assert.ok(v, "index.html 에 ?v= 가 없습니다");
  assert.ok(Number(v[1].replace(/^[a-z0-9]*?gc/, "")) >= 107, "gc107 이상: " + v[1]);
  assert.match(sw, new RegExp(`styles\\.css\\?v=${v[1]}`));
  assert.match(sw, new RegExp(`app\\.js\\?v=${v[1]}`));
  const cache = sw.match(/CACHE_PREFIX \+ "(v[0-9]+)"/);
  assert.ok(cache && Number(cache[1].slice(1)) >= 207, "sw 캐시를 올려야 합니다: " + (cache && cache[1]));
});
