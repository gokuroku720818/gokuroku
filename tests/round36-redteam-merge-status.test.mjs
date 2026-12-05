import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

/* Round 36 — 레드팀 9사이클.
   1) 상태 문자열 변형(`진행중`·`Running`·`ＩＮ ＰＲＯＧＲＥＳＳ`)에서도 '중단 불가'가 유지되는지.
   2) 취소 요청·거절·결과 대기 localStorage 쓰기가 다중 탭에서 서로를 덮지 않는지(merge-on-write).
   3) `newsAwaiting`(결과 확인 대기)이 새로고침·저장 세션 재부팅 뒤에도 살아 자동 재읽기가 이어지는지.
   4) 뉴스 동기화 300초 마지막 단계와 5분 워커 전이 경계 — 30초 watch 가 전이를 따라잡는지.
   5) `window.__office` 디버그 표면이 실환경에서 내부 제어를 노출하지 않는지. */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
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

/* ── 1. 상태 문자열 정본 ─────────────────────────────────────────── */

function loadStatusKey() {
  /* Round 39 — 표와 제거 정규식이 한 생성 블록에 있다. */
  const block = app.match(/\/\* @generated:status-aliases[\s\S]*?\/\* @end:status-aliases \*\//);
  const alias = app.match(/var STATUS_ALIAS = \(function \(\) \{[\s\S]*?\n  \}\)\(\);/);
  assert.ok(block, "상태 별칭표 생성 블록을 찾지 못했습니다");
  assert.ok(alias, "상태 별칭 맵을 찾지 못했습니다");
  return new Function(block[0] + "\n" + alias[0] + "\n" + extractFn("statusKeyOf") + "\nreturn statusKeyOf;")();
}

test("상태 문자열 변형은 같은 판정으로 접힌다", () => {
  const status = loadStatusKey();
  for (const value of ["running", "Running", "RUNNING", "ＲＵＮＮＩＮＧ", "in progress", "In_Progress", "진행중", "진행 중", "처리 중", "실행중"]) {
    assert.equal(status(value), "running", value);
  }
  assert.equal(status("Pending"), "pending");
  assert.equal(status("ＤＯＮＥ"), "done");
  assert.equal(status("완료"), "done");
  assert.equal(status("FAILED"), "failed");
  assert.equal(status("오류"), "failed");
  assert.equal(status("취소됨"), "canceled");
  /* 모르는 값은 원문을 남긴다 — pending 으로 오인해 취소 버튼을 만들지 않는다. */
  assert.equal(status("보류"), "보류");
  assert.equal(status(""), "");
  assert.equal(status(null), "");
  assert.equal(status({}), "");
});

test("목록 정리·취소 판정·카드 렌더가 모두 상태 정본을 쓴다", () => {
  assert.match(bodyOf(app, "function cleanTaskRow("), /Status: statusKeyOf\(cellText\(t\.Status\)\)/);
  assert.match(bodyOf(app, "function taskOpenState("), /statusKeyOf\(t && t\.Status\)/);
  assert.match(bodyOf(app, "function cancelBlocked("), /statusKeyOf\(t\.Status\) === "running"/);
  assert.match(bodyOf(app, "function reconcileCancelReplies("), /statusKeyOf\(t\.Status\)/);
  /* 워커가 `running` 표기를 바꿔도 카드 판정은 taskOpenState 하나를 거친다. */
  for (const name of ["taskItemHTML", "gcCancelHTML", "relayThreadHTML", "obsTaskHTML"]) {
    assert.match(bodyOf(app, "function " + name + "("), /taskOpenState\(/, name);
  }
});

/* ── 2. 다중 탭 merge-on-write ───────────────────────────────────── */

function makeTab(localStorage) {
  const store = {};
  const api = new Function(
    "localStorage", "taskIdKey", "MERGE_TOMBSTONE_TTL_MS", "MERGE_TOMBSTONE_MAX", "MERGE_TOMBSTONE_SPILL_MAX",
    [extractFn("readPersisted"), extractFn("tombstoneKey"), extractFn("readTombstones"), extractFn("tombstoneSpillKey"), extractFn("readTombstoneSpill"), extractFn("writeTombstoneSpill"), extractFn("writeTombstones"), extractFn("applyTombstones"), extractFn("stampPastTombstones"), extractFn("mergePersisted")].join("\n") +
    "\nreturn { merge: mergePersisted, read: readPersisted };",
  )(
    localStorage,
    (value) => {
      const s = String(value == null ? "" : value).replace(/[\u200b-\u200d\ufeff]/g, "").trim();
      return /^[0-9]+$/.test(s) ? String(Number(s)) : s;
    },
    24 * 60 * 60 * 1000,
    200,
    400
  );
  api.store = store;   /* 탭의 메모리 — generated 함수 밖에서 붙인다 */
  return api;
}

function fakeStorage(initial = {}) {
  return {
    data: { ...initial },
    getItem(key) { return Object.prototype.hasOwnProperty.call(this.data, key) ? this.data[key] : null; },
    setItem(key, value) { this.data[key] = String(value); },
    removeItem(key) { delete this.data[key]; }
  };
}

test("두 탭이 각자 쓴 취소 요청은 서로를 지우지 않는다", () => {
  const ls = fakeStorage();
  const tabA = makeTab(ls);
  const tabB = makeTab(ls);
  const key = "jabis-office-task-cancel-v1";
  const t1 = 1_800_000_000_000;

  tabA.store["92"] = t1;
  tabA.merge(key, tabA.store);
  /* B 는 A 의 쓰기 전에 목록을 읽어 메모리가 비어 있다 — 예전에는 이 쓰기가 A 를 덮었다. */
  tabB.store["93"] = t1 + 1000;
  tabB.merge(key, tabB.store);

  const saved = JSON.parse(ls.data[key]);
  assert.deepEqual(Object.keys(saved).sort(), ["92", "93"]);
  assert.equal(saved["92"], t1);
  assert.equal(tabB.store["92"], t1, "합친 결과가 B 메모리에도 보인다");
});

test("같은 키는 더 늦은 시각이 이기고 `007`·`7` 은 한 키다", () => {
  const ls = fakeStorage({ "k": JSON.stringify({ "007": 100, "9": 500 }) });
  const tab = makeTab(ls);
  tab.store["7"] = 200;
  tab.merge("k", tab.store);
  const saved = JSON.parse(ls.data["k"]);
  assert.equal(saved["7"], 200, "늦은 시각이 이긴다");
  assert.equal(saved["007"], undefined, "같은 행의 옛 표기는 접힌다");
  assert.equal(saved["9"], 500, "다른 탭의 기억은 남는다");
});

test("이번에 지운 키는 병합이 되살리지 않는다", () => {
  const ls = fakeStorage({ "k": JSON.stringify({ "92": 100, "93": 200 }) });
  const tab = makeTab(ls);
  tab.merge("k", tab.store, ["92"]);
  let saved = JSON.parse(ls.data["k"]);
  assert.equal(saved["92"], undefined);
  assert.equal(saved["93"], 200);
  /* 지운 목록 없이 다시 써도(다른 흐름) 저장소의 옛 값이 되살아나지 않게 호출부가 drop 을 넘긴다. */
  tab.merge("k", tab.store, ["92"]);
  saved = JSON.parse(ls.data["k"]);
  assert.equal(saved["92"], undefined);
});

test("깨진 저장 값(배열·문자열·NaN)이 병합을 죽이지 않는다", () => {
  for (const raw of ["[]", "\"nope\"", "null", "{bad json", "{\"x\":\"abc\",\"y\":null}"]) {
    const ls = fakeStorage({ "k": raw });
    const tab = makeTab(ls);
    tab.store["5"] = 100;
    tab.merge("k", tab.store);
    assert.equal(JSON.parse(ls.data["k"])["5"], 100, raw);
  }
});

/* ── 3. 결과 확인 대기 영속화 ────────────────────────────────────── */

function loadAwaiting(ls, now) {
  const block = app.match(/var NEWS_AWAITING_KEY =[\s\S]*?\n  loadNewsAwaiting\(\);/);
  assert.ok(block, "결과 대기 영속화 블록을 찾지 못했습니다");
  const helpers = [extractFn("readPersisted"), extractFn("tombstoneKey"), extractFn("readTombstones"), extractFn("tombstoneSpillKey"), extractFn("readTombstoneSpill"), extractFn("writeTombstoneSpill"), extractFn("writeTombstones"), extractFn("applyTombstones"), extractFn("stampPastTombstones"), extractFn("mergePersisted"), extractFn("persistedMemory")].join("\n");
  const api = new Function(
    "localStorage", "Date", "taskIdKey", "NEWS_RESULT_WAIT_MS", "newsPeriodMeta", "MERGE_TOMBSTONE_TTL_MS", "MERGE_TOMBSTONE_MAX", "MERGE_TOMBSTONE_SPILL_MAX",
    helpers + "\nvar newsAwaiting = {};\n" + block[0] + "\n" + extractFn("newsAwaitingResult") +
    "\nreturn { save: saveNewsAwaiting, load: loadNewsAwaiting, result: newsAwaitingResult, store: function () { return newsAwaiting; } };"
  )(
    ls,
    { now: () => now.value },
    (value) => String(value == null ? "" : value).trim(),
    10 * 60 * 1000,
    (key) => (/^(1w|1m|3m)$/.test(String(key)) ? { key } : null),
    24 * 60 * 60 * 1000,
    200,
    400
  );
  return api;
}

test("결과 대기는 10분 안쪽만 복원되고 부팅 직후 되살아난다", () => {
  const now = { value: 1_800_000_000_000 };
  const key = "jabis-office-news-awaiting-v1";
  const ls = fakeStorage({
    [key]: JSON.stringify({ "1m": now.value - 5 * 60 * 1000, "3m": now.value - 11 * 60 * 1000 })
  });
  const api = loadAwaiting(ls, now);   /* 부팅 시 loadNewsAwaiting() 이 실행된다 */
  assert.ok(api.result("1m") > 0, "5분 전 대기는 살아 있다");
  assert.equal(api.result("3m"), 0, "10분이 지난 대기는 버린다");
  assert.ok(!("3m" in api.store()));
});

test("대기 저장은 다른 탭의 기간을 합치고, 지운 기간은 되살리지 않는다", () => {
  const now = { value: 1_800_000_000_000 };
  const key = "jabis-office-news-awaiting-v1";
  const ls = fakeStorage({ [key]: JSON.stringify({ "1w": now.value - 60_000 }) });
  const api = loadAwaiting(ls, now);
  api.store()["1m"] = now.value;
  api.save();
  let saved = JSON.parse(ls.data[key]);
  assert.ok(saved["1w"] && saved["1m"], "두 탭의 기간이 함께 남는다");

  api.save(["1w"]);
  saved = JSON.parse(ls.data[key]);
  assert.equal(saved["1w"], undefined, "결과가 도착한 기간은 지운다");
  api.save();
  saved = JSON.parse(ls.data[key]);
  assert.equal(saved["1w"], undefined, "지운 기간은 다음 병합에서도 살아나지 않는다");
  assert.ok(saved["1m"]);
});

test("기간 분석 요청은 그 기간의 결과 대기 기억을 지우고 저장한다", () => {
  const request = bodyOf(app, "function requestNewsAnalysis(");
  assert.match(request, /delete newsAwaiting\[p\.key\][\s\S]{0,80}saveNewsAwaiting\(\[p\.key\]\)/);
  const schedule = bodyOf(app, "function scheduleNewsResultSync(");
  assert.match(schedule, /newsAwaitingMemory\.remember\(key\)/);
  assert.match(schedule, /saveNewsAwaiting\(\)/);
  assert.match(app, /\n  loadNewsAwaiting\(\);/);
});

test("결과 파일이 도착하면 대기 기억을 지우고 저장한다", () => {
  const load = bodyOf(app, "function loadNewsAnalyses(");
  assert.match(load, /delete newsAwaiting\[key\][\s\S]{0,80}finishedAwaiting\.push\(key\)/);
  assert.match(load, /if \(finishedAwaiting\.length\) saveNewsAwaiting\(finishedAwaiting\)/);
});

/* ── 4. 300초 단계 · 5분 워커 전이 경계 ─────────────────────────── */

function loadScheduler(initial) {
  const vars = app.match(/var NEWS_SYNC_STEPS = \{[\s\S]*?var newsSyncJobs = \[[^\n]*\n/);
  assert.ok(vars, "동기화 일정표 선언을 찾지 못했습니다");
  const state = {
    now: 1_800_000_000_000, seq: 0, timers: new Map(),
    tasks: 0, results: 0, paints: 0,
    unlocked: initial.unlocked, waiting: initial.waiting
  };
  const window = {
    setTimeout(fn, ms) { const id = ++state.seq; state.timers.set(id, { fn, at: state.now + ms }); return id; },
    clearTimeout(id) { state.timers.delete(id); }
  };
  const DateStub = { now: () => state.now };
  const api = new Function(
    "window", "Date", "loadTasks", "loadNewsAnalyses", "paintNewsAnalyses", "isUnlocked",
    "newsHasWaitingCancel", "newsAwaitingResult", "addLive",
    vars[0] + "var newsAwaiting = {};\nvar newsWatchBackoff = { fails: 0, retryAt: 0 };\nvar NEWS_WATCH_BASE_MS = 30000;\nvar NEWS_WATCH_MAX_MS = 600000;\n" +
      extractFn("nextBackoffFails") + "\n" + extractFn("backoffDelay") + "\n" +
      [extractFn("newsWatchDelay"), extractFn("noteNewsPoll"), extractFn("armNewsSync"), extractFn("newsScheduleSync"), extractFn("runNewsSync"), extractFn("rearmNewsSync")].join("\n") +
      "\nreturn { schedule: newsScheduleSync, rearm: rearmNewsSync, jobs: function () { return newsSyncJobs; }, timers: function () { return newsSyncTimer; } };"
  )(
    window, DateStub,
    (done) => { state.tasks += 1; if (done) done(true, {}); },
    () => { state.results += 1; },
    () => { state.paints += 1; },
    () => state.unlocked,
    () => state.waiting,
    () => 0,
    () => {}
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
  return { api, state, advance };
}

test("취소 단계표는 300초에서 끝나고 그 직전까지는 5회만 읽는다", () => {
  const { api, state, advance } = loadScheduler({ unlocked: true, waiting: true });
  api.schedule("tasks");
  advance(299_999);
  assert.equal(state.tasks, 5, "300초 직전까지는 앞 5단계만");
  advance(1);
  assert.equal(state.tasks, 6, "정확히 300초에 마지막 단계가 돈다");
});

test("단계표가 끝난 뒤에는 30초 watch 가 작업함을 다시 읽어 워커 전이를 따라잡는다", () => {
  const { api, state, advance } = loadScheduler({ unlocked: true, waiting: true });
  api.schedule("tasks");
  advance(300_000);
  assert.equal(state.tasks, 6);
  advance(30_000);
  assert.equal(state.tasks, 7, "300초+30초 watch 가 한 번 더 읽는다");
  advance(30_000);
  assert.equal(state.tasks, 8, "watch 는 기다리는 동안 계속 이어진다");
  /* 워커가 반영해 더 기다릴 일이 없어지면 watch 도 멈춘다(무한 폴링 방지). */
  state.waiting = false;
  advance(30_000);
  assert.equal(state.tasks, 8);
  assert.equal(api.jobs().filter(job => job.kind === "watch").length, 0);
});

test("잠금 중에는 watch 도 작업함을 읽지 않는다", () => {
  const { api, state, advance } = loadScheduler({ unlocked: false, waiting: true });
  api.schedule("tasks");
  advance(600_000);
  assert.equal(state.tasks, 0);
  assert.equal(api.jobs().length, 0);
});

/* ── 5. 디버그 표면 축소 ────────────────────────────────────────── */

test("실환경 표면은 읽기 전용 진단만 남기고 제어 훅은 `?e2e=1` 에만 연다", () => {
  const block = app.slice(app.indexOf("var dbgSurface = {"), app.indexOf("window.__office = Object.freeze(dbgSurface);"));
  assert.ok(block.length > 0);
  assert.match(block, /news: function \(\) \{[\s\S]{0,160}Object\.freeze\(/);
  /* Round 37 — loadState 는 읽기 전용 진단이라 게이트 밖에 둔다. */
  assert.match(block, /loadState: function \(\) \{[\s\S]{0,120}Object\.freeze\(/);
  const gate = block.indexOf("if (dbgControls)");
  assert.ok(gate > 0, "제어 훅은 게이트 안에 있어야 합니다");
  for (const hook of ["chars", "subject", "map", "dispatchCommand", "select", "state", "notice", "stats"]) {
    assert.ok(block.indexOf("dbgSurface." + hook) > gate, `${hook} 는 게이트 안에 있어야 합니다`);
  }
  assert.match(app, /dbgControls = new URLSearchParams\(location\.search\)\.get\("e2e"\) === "1"/);
  assert.doesNotMatch(app, /dbgControls = !!navigator\.webdriver/);
  assert.match(app, /window\.__office = Object\.freeze\(dbgSurface\)/);
});

test("에셋·캐시 버전을 함께 올렸다 (gc106 · v206)", () => {
  const v = html.match(/\?v=([0-9a-z]+)/);
  assert.ok(v, "index.html 에 ?v= 가 없습니다");
  assert.ok(Number(v[1].replace(/^[a-z0-9]*?gc/, "")) >= 106, "gc106 이상: " + v[1]);
  assert.match(sw, new RegExp(`styles\\.css\\?v=${v[1]}`));
  assert.match(sw, new RegExp(`app\\.js\\?v=${v[1]}`));
  const cache = sw.match(/CACHE_PREFIX \+ "(v[0-9]+)"/);
  assert.ok(cache && Number(cache[1].slice(1)) >= 206, "sw 캐시를 올려야 합니다: " + (cache && cache[1]));
});

/* ── 6. 모바일 390×844 실측 — 저장 세션 재부팅 · 다중 탭 ─────────── */

const root = fileURLToPath(new URL("../", import.meta.url));
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png"
};
const TEST_PASS = "round36-pass";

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

/* 외부 API 스텁 — 작업함 시트 · 상태 · 뉴스 분석 · Google 로그인 */
async function stubExternal(context, state) {
  await context.route("https://ai-debate-room-us.onrender.com/**", async route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.endsWith("/api/office/status")) {
      await route.fulfill({
        status: 200, contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ ok: true, pin_required: false, pin_valid: true, status_key: TEST_PASS })
      });
      return;
    }
    await route.fulfill({
      status: 200, contentType: "application/json; charset=utf-8",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ ok: true, items: state.analyses, updated_at: "2026-12-05 05:00:00" })
    });
  });
  await context.route("https://script.google.com/**", async route => {
    const req = route.request();
    const u = new URL(req.url());
    let body = {};
    if (req.method() === "POST") { try { body = JSON.parse(req.postData() || "{}"); } catch {} }
    const authorized = req.method() === "POST" ? body.pw === TEST_PASS : u.searchParams.get("pw") === TEST_PASS;
    const payload = authorized
      ? (req.method() === "POST" && body.action !== "list" ? { ok: true, id: 905 } : { ok: true, tasks: state.tasks })
      : { ok: false, error: "unauthorized" };
    await route.fulfill({
      status: 200, contentType: "application/javascript; charset=utf-8",
      headers: { "access-control-allow-origin": "*" },
      body: (u.searchParams.get("callback") ? u.searchParams.get("callback") + "(" : "") +
        JSON.stringify(payload) + (u.searchParams.get("callback") ? ");" : "")
    });
  });
  await context.route("https://accounts.google.com/**", route => route.fulfill({
    status: 200, contentType: "text/javascript; charset=utf-8", body: "/* gsi stubbed */"
  }));
}

async function bootWithSession(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    sessionStorage.setItem("jabis-office-google-session", "round36-token");
    sessionStorage.setItem("jabis-office-pass", "google-session");
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
}

const NEWS_ROW = (status) => ({
  Id: 700,
  Task: "[뉴스분석] period=1m 기간=1개월 2026-11-05~2026-12-04",
  Room: "news-analysis", Status: status,
  Reply: status === "done" ? "분석 완료" : "",
  Result: "", CreatedAt: "2026-12-05 04:50:00", UpdatedAt: "2026-12-05 05:00:00", Assignee: ""
});

test("모바일 — '결과 확인 중'이 새로고침·저장 세션 재부팅 뒤에도 이어져 결과까지 받는다", async () => {
  const { server, url } = await startServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  const state = { tasks: [NEWS_ROW("pending")], analyses: [] };
  try {
    await stubExternal(context, state);
    await bootWithSession(page, url);
    await page.click('[data-screen="news"]');
    await page.waitForSelector('#news-period-list details[data-period="1m"]');

    /* 워커가 행을 닫는다 → 화면이 결과 파일을 스스로 다시 읽기 시작한다. */
    state.tasks = [NEWS_ROW("done")];
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await page.waitForFunction(() => window.__office.news().awaiting === 1, null, { timeout: 8000 });
    await page.waitForSelector('#news-period-list details[data-period="1m"] .news-acc-state.wait');
    const stored = await page.evaluate(() => localStorage.getItem("jabis-office-news-awaiting-v1"));
    assert.ok(stored && Object.keys(JSON.parse(stored)).includes("1m"), "대기 기간이 저장소에 남는다");

    /* 새로고침(저장 세션 재부팅) — 메모리가 비었다. 저장된 대기로 자동 재읽기가 이어져야 한다. */
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
    await page.waitForFunction(() => window.__office.news().awaiting === 1 && window.__office.news().jobs > 0,
      null, { timeout: 8000 });
    await page.click('[data-screen="news"]');
    await page.waitForSelector('#news-period-list details[data-period="1m"]');
    assert.match(await page.textContent('#news-period-list details[data-period="1m"]'), /결과 확인 중/);

    /* 결과 파일 도착 — 재부팅 뒤 다시 건 결과 단계가 읽어 와 '확인 중'을 끝낸다. */
    state.analyses = [{
      period: "1m", markdown: "## 테스트 뉴스 요약\n반도체 수출이 늘었습니다.",
      created_at: new Date().toISOString()
    }];
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await page.waitForFunction(() => window.__office.news().awaiting === 0, null, { timeout: 20000 });
    const text = await page.textContent('#news-period-list details[data-period="1m"]');
    assert.match(text, /테스트 뉴스 요약/, "결과 본문이 화면에 표시된다");
    const after = await page.evaluate(() => localStorage.getItem("jabis-office-news-awaiting-v1"));
    assert.ok(!after || !Object.keys(JSON.parse(after)).includes("1m"), "끝난 대기는 저장소에서도 지운다");

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, "가로 스크롤이 생겼습니다: " + overflow);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

const PENDING_92 = {
  Id: 92, Task: "[서브봇] 아직 시작 전", Room: "research", Status: "pending",
  Reply: "", Result: "", CreatedAt: "2026-12-05 04:00:00", UpdatedAt: "2026-12-05 04:00:00"
};
const PENDING_93 = {
  Id: 93, Task: "[서브봇] 다른 탭의 작업", Room: "research", Status: "pending",
  Reply: "", Result: "", CreatedAt: "2026-12-05 04:01:00", UpdatedAt: "2026-12-05 04:01:00"
};

test("모바일 — 두 탭이 각자 취소한 기억이 저장소에서 합쳐지고 새로고침 뒤에도 남는다", async () => {
  const { server, url } = await startServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const pageA = await context.newPage();
  const pageB = await context.newPage();
  const errors = [];
  for (const page of [pageA, pageB]) {
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  }
  const state = { tasks: [PENDING_92, PENDING_93], analyses: [] };
  async function openTasks(page, id) {
    await page.click("#dash-tasks-btn");
    await page.waitForSelector(`#panel-body [data-task='${id}']`);
    const button = page.locator(`#panel-body [data-task='${id}'] [data-task-cancel]`);
    await button.click();   /* 확인 단계 */
    await button.click();   /* 실제 요청 */
    await page.waitForFunction(() => /취소 요청을 접수/.test(document.getElementById("toast")?.textContent || ""),
      null, { timeout: 8000 });
  }
  try {
    await stubExternal(context, state);
    await bootWithSession(pageA, url);
    await bootWithSession(pageB, url);   /* B 는 A 의 취소 전에 목록을 읽는다 */

    await openTasks(pageA, 92);
    await openTasks(pageB, 93);

    const saved = await pageB.evaluate(() => JSON.parse(localStorage.getItem("jabis-office-task-cancel-v1") || "{}"));
    assert.ok(saved["92"] && saved["93"], "두 탭의 취소 요청이 함께 남아야 합니다: " + JSON.stringify(saved));

    await pageB.reload({ waitUntil: "networkidle" });
    await pageB.waitForFunction(() => !document.documentElement.classList.contains("locked"));
    await pageB.click("#dash-tasks-btn");
    await pageB.waitForSelector("#panel-body [data-task='92']");
    assert.match(await pageB.textContent("#panel-body [data-task='92']"), /취소 요청/, "A 탭의 요청이 B 에도 보인다");
    assert.match(await pageB.textContent("#panel-body [data-task='93']"), /취소 요청/);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
