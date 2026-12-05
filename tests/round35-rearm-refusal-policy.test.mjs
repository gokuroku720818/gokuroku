import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

/* Round 35 — 실전성·완성도 9사이클.
   1) 잠금 해제·네트워크 복구 때 뉴스 동기화(취소 접수·결과 확인)가 스스로 다시 걸리는지.
      `runNewsSync()` 는 잠금 중에 예약을 비우는데, 예전에는 그 뒤 아무도 다시 걸지 않아
      취소를 기다리던 카드가 새로고침 전까지 멈춰 있었다.
   2) 취소 거절(`[CANCEL_REFUSED]`) 기억이 새로고침·아카이브 상한 너머에서도 남는지(영속화).
   3) running 행의 중단 요청 정책 — 워커가 되돌리지 않으므로 모든 카드가 같은 '중단 불가'. */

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

/* ── 1. 잠금·복구 뒤 재무장 ───────────────────────────────────────── */

function loadScheduler(initial) {
  const vars = app.match(/var NEWS_SYNC_STEPS = \{[\s\S]*?var newsSyncJobs = \[[^\n]*\n/);
  assert.ok(vars, "동기화 일정표 선언을 찾지 못했습니다");
  const state = {
    now: 1_800_000_000_000, seq: 0, timers: new Map(),
    tasks: 0, results: 0, paints: 0,
    unlocked: initial.unlocked, waiting: initial.waiting, awaiting: initial.awaiting
  };
  const window = {
    setTimeout(fn, ms) { const id = ++state.seq; state.timers.set(id, { fn, at: state.now + ms }); return id; },
    clearTimeout(id) { state.timers.delete(id); }
  };
  const DateStub = { now: () => state.now };
  const api = new Function(
    "window", "Date", "loadTasks", "loadNewsAnalyses", "paintNewsAnalyses", "isUnlocked",
    "newsHasWaitingCancel", "newsAwaitingResult",
    vars[0] + "var newsAwaiting = {};" + (initial.awaiting ? 'newsAwaiting["1w"] = 1;' : "") +
      "\nvar newsWatchBackoff = { fails: 0, retryAt: 0 };\nvar NEWS_WATCH_BASE_MS = 30000;\nvar NEWS_WATCH_MAX_MS = 600000;\n" +
      extractFn("nextBackoffFails") + "\n" + extractFn("backoffDelay") + "\n" +
      "var newsAnalyses = { retryAt: 0 };\n" +   /* Round 38 — 재무장이 결과 재읽기 백오프도 씻는다 */
      [extractFn("newsWatchDelay"), extractFn("noteNewsPoll"), extractFn("armNewsSync"), extractFn("newsScheduleSync"), extractFn("runNewsSync"), extractFn("rearmNewsSync")].join("\n") +
      "\nreturn { schedule: newsScheduleSync, rearm: rearmNewsSync, jobs: function () { return newsSyncJobs; }, timers: function () { return newsSyncTimer; } };"
  )(
    window, DateStub,
    (done) => { state.tasks += 1; if (done) done(true, {}); },
    () => { state.results += 1; },
    () => { state.paints += 1; },
    () => state.unlocked,
    () => state.waiting,
    () => (state.awaiting ? state.now : 0),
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

test("잠금 중 예약이 비면 잠금 해제 때 취소 대기 tick 까지 다시 걸린다", () => {
  const { api, state, advance } = loadScheduler({ unlocked: false, waiting: true, awaiting: false });
  api.schedule("tasks");
  advance(1500);
  assert.equal(state.tasks, 0, "잠금 중에는 작업함을 읽지 않는다");
  assert.equal(api.jobs().length, 0, "잠금 중이던 일정은 비운다");
  assert.equal(state.timers.size, 0, "잠금 중에는 타이머도 두지 않는다");

  /* 잠금 해제 — 화면이 아직 취소를 기다리므로 일정과 경과 tick 이 다시 걸린다. */
  state.unlocked = true;
  api.rearm();
  const kinds = api.jobs().map(job => job.kind);
  assert.equal(kinds.filter(kind => kind === "tasks").length, 6, "취소 단계표 6단계가 다시 걸린다");
  assert.equal(kinds.filter(kind => kind === "tick").length, 1, "경과 tick 은 한 번만");
  assert.equal(state.timers.size, 1, "타이머도 하나만");

  advance(1500);
  assert.equal(state.tasks, 1, "재무장 뒤 첫 단계에서 작업함을 다시 읽는다");
});

test("재무장은 기다리는 일이 없으면 아무 요청도 만들지 않는다", () => {
  const { api, state } = loadScheduler({ unlocked: true, waiting: false, awaiting: false });
  api.rearm();
  assert.equal(api.jobs().length, 0);
  assert.equal(state.timers.size, 0);

  const locked = loadScheduler({ unlocked: false, waiting: true, awaiting: true });
  locked.api.rearm();
  assert.equal(locked.api.jobs().length, 0, "잠금 중 재무장은 아무것도 걸지 않는다");
});

test("결과 확인 중이던 기간도 복구 때 다시 읽는다", () => {
  const { api, state, advance } = loadScheduler({ unlocked: true, waiting: false, awaiting: true });
  api.rearm();
  assert.equal(api.jobs().filter(job => job.kind === "result").length, 5, "결과 단계표 5단계");
  advance(4000);
  assert.equal(state.results, 1, "4000ms 에 결과 파일을 다시 읽는다");
});

test("잠금 해제(startOffice)·탭 복귀·온라인 복구가 재무장을 부른다", () => {
  const startOffice = bodyOf(app, "function startOffice(");
  assert.match(startOffice, /rearmNewsSync\(/, "잠금 해제 직후 다시 건다");
  /* 대기 여부는 목록이 있어야 알 수 있다 — 작업함을 받은 뒤에 건다. */
  /* Round 39 — 부팅 직후 재무장은 진행 중인 429 백오프를 씻지 않는다(resetBackoff: false). */
  assert.match(startOffice, /loadTasks\(function \(\) \{ rearmNewsSync\(\{ resetBackoff: false \}\); \}\)/);
  const reconnect = bodyOf(app, "function refreshAfterReconnect(");
  assert.match(reconnect, /rearmNewsSync\(\)/, "온라인·탭 복귀에서 다시 건다");
  assert.match(reconnect, /if \(!isUnlocked\(\)\) return;/, "잠금 중에는 요청을 만들지 않는다");
  /* 새로고침 없이 다시 로그인한 경우(세션이 중간에 지워진 탭)도 목록을 받고 재무장한다. */
  assert.match(app, /office-google-authenticated[\s\S]{0,2600}loadTasks\(function \(\) \{ rearmNewsSync\(\); \}\)/);
  /* 복구 경로는 visibilitychange(visible) 와 online 둘 다 refreshAfterReconnect 로 모인다. */
  const polling = bodyOf(app, "function startTaskPolling(");
  assert.match(polling, /addEventListener\("visibilitychange"/);
  assert.match(polling, /addEventListener\("online"/);
});

/* ── 2. 취소 거절 기억의 영속화 ───────────────────────────────────── */

function loadRefusalStore(store, now) {
  const vars = app.match(/var CANCEL_REFUSED_TOKEN =[\s\S]*?var cancelRefused = \{\};\n/);
  assert.ok(vars, "취소 거절 상수 블록을 찾지 못했습니다");
  const persist = app.match(/var CANCEL_REFUSED_KEY =[\s\S]*?\n  loadCancelRefused\(\);/);
  assert.ok(persist, "거절 기억 저장 블록을 찾지 못했습니다");
  const state = { now };
  const localStorage = {
    data: { ...store },
    getItem(key) { return Object.prototype.hasOwnProperty.call(this.data, key) ? this.data[key] : null; },
    setItem(key, value) { this.data[key] = String(value); },
    removeItem(key) { delete this.data[key]; },
    writes: 0
  };
  const setItem = localStorage.setItem.bind(localStorage);
  localStorage.setItem = (key, value) => { localStorage.writes += 1; setItem(key, value); };
  const api = new Function(
    "Date", "localStorage", "taskIdKey", "MERGE_TOMBSTONE_TTL_MS", "MERGE_TOMBSTONE_MAX", "MERGE_TOMBSTONE_SPILL_MAX",
    [extractFn("readPersisted"), extractFn("tombstoneKey"), extractFn("readTombstones"), extractFn("tombstoneSpillKey"), extractFn("readTombstoneSpill"), extractFn("writeTombstoneSpill"), extractFn("writeTombstones"), extractFn("applyTombstones"), extractFn("stampPastTombstones"), extractFn("mergePersisted"), extractFn("persistedMemory")].join("\n") + "\n" +
      vars[0] + persist[0].trim() + "\n" +
      [extractFn("cancelRefusalAt")].join("\n") +
      "\nreturn { at: cancelRefusalAt, store: function () { return cancelRefused; }, load: loadCancelRefused, prune: pruneCancelRefused, keys: function () { return Object.keys(cancelRefused); } };"
  )(
    { now: () => state.now },
    localStorage,
    (value) => { const s = String(value == null ? "" : value).trim(); return /^[0-9]+$/.test(s) ? String(Number(s)) : s; },
    24 * 60 * 60 * 1000,
    200,
    400
  );
  return { api, state, localStorage };
}

const REFUSED_STORE_KEY = "jabis-office-cancel-refused-v1";

test("거절 기억은 저장소에서 복원되고 24시간이 지난 항목은 버린다", () => {
  const now = 1_800_000_000_000;
  const { api, state } = loadRefusalStore({
    [REFUSED_STORE_KEY]: JSON.stringify({ "7": now - 30 * 60 * 1000, "19": now - 25 * 60 * 60 * 1000 })
  }, now);
  assert.ok(api.at({ Id: "007", Status: "pending" }) > 0, "저장된 거절을 007 로도 찾는다");
  assert.equal(api.at({ Id: "19", Status: "pending" }), 0, "25시간 지난 기억은 쓰지 않는다");
  state.now += 23 * 60 * 60 * 1000;
  assert.ok(api.at({ Id: "7", Status: "pending" }) > 0, "24시간 안쪽은 새로고침 뒤에도 유지");
});

test("거절 기억은 개수 상한(200)을 넘으면 오래된 것부터 버리고 저장한다", () => {
  const now = 1_800_000_000_000;
  const saved = {};
  for (let id = 1; id <= 205; id += 1) saved[String(id)] = now - (206 - id) * 1000;
  const { api, localStorage } = loadRefusalStore({ [REFUSED_STORE_KEY]: JSON.stringify(saved) }, now);
  assert.equal(api.keys().length, 200, "200건까지만 남긴다");
  assert.equal(api.at({ Id: "1", Status: "pending" }), 0, "가장 오래된 기억부터 버린다");
  assert.ok(api.at({ Id: "205", Status: "pending" }) > 0, "가장 최근 기억은 남는다");
  assert.ok(localStorage.writes >= 1, "정리한 결과를 저장소에도 반영한다");
  assert.equal(JSON.parse(localStorage.data[REFUSED_STORE_KEY])["1"], undefined);
});

test("거절을 읽으면 저장소에도 남긴다 — 새로고침·목록 상한 뒤에도 '중단 불가'", () => {
  const reply = bodyOf(app, "function reconcileCancelReplies(");
  assert.match(reply, /cancelRefused\[id\] = Date\.now\(\)[\s\S]{0,80}saveCancelRefused\(\)/, "거절을 읽은 즉시 저장한다");
  assert.match(reply, /pruneCancelRefused\(\)/);
  const load = bodyOf(app, "function loadCancelRefused(");
  assert.match(load, /cancelRefusedMemory\.load\(\)/);
  assert.match(extractFn("persistedMemory"), /taskIdKey\(id\)/, "저장된 키도 `007`·`7` 을 같은 행으로 접는다");
  assert.match(app, /persistedMemory\(CANCEL_REFUSED_KEY/, "한 기억의 복원 규칙은 공용 엔진 하나에서 나온다");
  assert.match(app, /var CANCEL_REFUSED_TTL_MS = 24 \* 60 \* 60 \* 1000/);
  assert.match(app, /var CANCEL_REFUSED_KEY = "jabis-office-cancel-refused-v1"/);
  assert.match(app, /\n  loadCancelRefused\(\);/, "앱을 열 때 저장된 기억을 먼저 읽는다");
  const save = bodyOf(app, "function saveCancelRefused(");
  assert.match(save, /cancelRefusedMemory\.save\(\)/, "저장도 공용 엔진을 거친다");
  /* 저장이 막힌 브라우저(사생활 모드)에서도 화면이 죽지 않는다. */
  assert.match(extractFn("mergePersisted"), /catch \(e\) \{\}/);
});

/* ── 3. running 중단 요청 정책 — 모든 카드가 같은 판정 ────────────── */

test("running 행은 어느 카드에서도 취소 버튼을 만들지 않는다", () => {
  const taskItem = extractFn("taskItemHTML");
  assert.match(taskItem, /var blocked = refused \|\| \(openState === "running"\)/);
  assert.match(taskItem, /openState && blocked[\s\S]{0,200}중단 불가/);
  assert.doesNotMatch(taskItem, /정말 중단\?/, "중단 요청 확인 문구를 남기지 않는다");

  const gc = extractFn("gcCancelHTML");
  assert.match(gc, /if \(running \|\| cancelRefusalAt\(t\)\)/);
  assert.doesNotMatch(gc, /메시지 중단 요청/);

  const relay = extractFn("relayThreadHTML");
  assert.match(relay, /open !== "running"/);
  assert.doesNotMatch(relay, /릴레이 중단 요청/);

  const obs = extractFn("obsTaskHTML");
  assert.match(obs, /!refused && status !== "running"/);
});

test("cancelTask 는 running·거절 행에 TASK_CANCEL 행을 만들지 않는다", () => {
  const cancel = bodyOf(app, "function cancelTask(");
  assert.match(cancel, /if \(cancelRefusalAt\(t\)\) \{/);
  assert.match(cancel, /if \(state === "running"\) \{/);
  const guard = cancel.slice(0, cancel.indexOf("postTask(")).replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(guard, /TASK_CANCEL/, "요청을 보내기 전에 막는다");
});

test("에셋·캐시 버전을 함께 올렸다 (gc103 · v203)", () => {
  const v = html.match(/\?v=([0-9a-z]+)/);
  assert.ok(v, "index.html 에 ?v= 가 없습니다");
  assert.ok(Number(v[1].replace(/^[a-z0-9]*?gc/, "")) >= 103, "gc103 이상: " + v[1]);
  assert.match(sw, new RegExp(`styles\\.css\\?v=${v[1]}`));
  assert.match(sw, new RegExp(`app\\.js\\?v=${v[1]}`));
  const cache = sw.match(/CACHE_PREFIX \+ "(v[0-9]+)"/);
  assert.ok(cache && Number(cache[1].slice(1)) >= 203, "sw 캐시를 올려야 합니다: " + (cache && cache[1]));
});

/* ── 4. 모바일 390×844 실측 — running 행 '중단 불가' ──────────────── */

const root = fileURLToPath(new URL("../", import.meta.url));
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png"
};
const TEST_PASS = "round35-pass";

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

/* 거절 회신 행은 목록 상한(5일 아카이브) 밖으로 밀려난 상태 — 화면은 running 만 보고 판단한다. */
const RUNNING_NO_REPLY = {
  Id: 91, Task: "[서브봇] 오래 걸리는 조사", Room: "research", Status: "running",
  Reply: "", Result: "", CreatedAt: "2026-12-05 02:00:00", UpdatedAt: "2026-12-05 03:00:00"
};
const PENDING_ROW = {
  Id: 92, Task: "[서브봇] 아직 시작 전", Room: "research", Status: "pending",
  Reply: "", Result: "", CreatedAt: "2026-12-05 03:05:00", UpdatedAt: "2026-12-05 03:05:00"
};

test("모바일 390×844 — running 행은 '중단 불가', 새로고침해도 유지", async () => {
  const { server, url } = await startServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  const tasks = [RUNNING_NO_REPLY, PENDING_ROW];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  try {
    await page.route("https://ai-debate-room-us.onrender.com/**", async route => {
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
        body: JSON.stringify({ ok: true, items: [], updated_at: "2026-12-05 03:10:00" })
      });
    });
    await page.route("https://script.google.com/**", async route => {
      const req = route.request();
      const u = new URL(req.url());
      let body = {};
      if (req.method() === "POST") { try { body = JSON.parse(req.postData() || "{}"); } catch {} }
      const authorized = req.method() === "POST" ? body.pw === TEST_PASS : u.searchParams.get("pw") === TEST_PASS;
      const payload = authorized
        ? (req.method() === "POST" && body.action !== "list" ? { ok: true, id: 905 } : { ok: true, tasks })
        : { ok: false, error: "unauthorized" };
      await route.fulfill({
        status: 200, contentType: "application/javascript; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: (u.searchParams.get("callback") ? u.searchParams.get("callback") + "(" : "") +
          JSON.stringify(payload) + (u.searchParams.get("callback") ? ");" : "")
      });
    });
    await page.route("https://accounts.google.com/**", route => route.fulfill({
      status: 200, contentType: "text/javascript; charset=utf-8", body: "/* gsi stubbed */"
    }));

    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => {
      sessionStorage.setItem("jabis-office-google-session", "round35-token");
      sessionStorage.setItem("jabis-office-pass", "google-session");
    });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));

    await page.click("#dash-tasks-btn");
    await page.waitForSelector("#panel-body [data-task='91']");
    const runningRow = page.locator("#panel-body [data-task='91']");
    assert.match(await runningRow.textContent(), /중단 불가/, "running 행은 '중단 불가'로 보인다");
    assert.equal(await runningRow.locator("[data-task-cancel]").count(), 0, "running 행에 취소 버튼이 생겼습니다");
    const pendingRow = page.locator("#panel-body [data-task='92']");
    assert.equal(await pendingRow.locator("[data-task-cancel]").count(), 1, "pending 행은 취소할 수 있어야 합니다");

    /* 새로고침해도 running 은 그대로 '중단 불가' — 상태가 바뀌지 않는 한 버튼이 되살아나지 않는다. */
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
    await page.click("#dash-tasks-btn");
    await page.waitForSelector("#panel-body [data-task='91']");
    assert.equal(await page.locator("#panel-body [data-task='91'] [data-task-cancel]").count(), 0);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, "가로 스크롤이 생겼습니다: " + overflow);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

/* ── 5. 브라우저 순서 실측 — 잠금 → 재로그인 뒤 일정이 실제로 다시 걸린다 ───────── */

const NEWS_ROW = {
  Id: 640, Task: "[뉴스분석] period=1m 기간=1개월 2026-11-05~2026-12-04",
  Room: "news-analysis", Status: "pending", Reply: "", Result: "",
  CreatedAt: "2026-12-05 03:00:00", UpdatedAt: "2026-12-05 03:00:00", Assignee: ""
};

test("브라우저 — 취소 대기 중 세션이 끊기면 일정이 비고, 재로그인에서 다시 걸린다", async () => {
  const { server, url } = await startServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  try {
    await page.route("https://ai-debate-room-us.onrender.com/**", async route => {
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
        body: JSON.stringify({ ok: true, items: [], updated_at: "2026-12-05 03:10:00" })
      });
    });
    await page.route("https://script.google.com/**", async route => {
      const req = route.request();
      const u = new URL(req.url());
      let body = {};
      if (req.method() === "POST") { try { body = JSON.parse(req.postData() || "{}"); } catch {} }
      const authorized = req.method() === "POST" ? body.pw === TEST_PASS : u.searchParams.get("pw") === TEST_PASS;
      const payload = authorized
        ? (req.method() === "POST" && body.action !== "list" ? { ok: true, id: 905 } : { ok: true, tasks: [NEWS_ROW] })
        : { ok: false, error: "unauthorized" };
      await route.fulfill({
        status: 200, contentType: "application/javascript; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: (u.searchParams.get("callback") ? u.searchParams.get("callback") + "(" : "") +
          JSON.stringify(payload) + (u.searchParams.get("callback") ? ");" : "")
      });
    });
    await page.route("https://accounts.google.com/**", route => route.fulfill({
      status: 200, contentType: "text/javascript; charset=utf-8", body: "/* gsi stubbed */"
    }));

    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => {
      sessionStorage.setItem("jabis-office-google-session", "round35-token");
      sessionStorage.setItem("jabis-office-pass", "google-session");
      window.dispatchEvent(new Event("office-google-authenticated"));
    });
    await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));

    await page.click('[data-screen="news"]');
    await page.waitForSelector('#news-period-list details[data-period="1m"] .news-acc-cancel');
    await page.click('#news-period-list details[data-period="1m"] .news-acc-cancel');
    await page.waitForFunction(() => /취소 요청/.test(document.getElementById("toast")?.textContent || ""));
    await page.waitForFunction(() => window.__office.news().jobs > 0, null, { timeout: 5000 });

    /* 세션이 중간에 사라진 탭 — 예약이 비워지고(요청 없음) 아무도 다시 걸지 않던 상태. */
    await page.evaluate(() => sessionStorage.removeItem("jabis-office-pass"));
    await page.waitForFunction(() => {
      const n = window.__office.news();
      return n.jobs === 0 && n.timer === false;
    }, null, { timeout: 12000 });

    /* 새로고침 없이 다시 로그인 — 목록을 받은 뒤 일정(취소 단계·경과 tick)이 다시 걸린다. */
    await page.evaluate(() => {
      sessionStorage.setItem("jabis-office-pass", "google-session");
      window.dispatchEvent(new Event("office-google-authenticated"));
    });
    await page.waitForFunction(() => window.__office.news().jobs > 0, null, { timeout: 8000 });
    await page.waitForSelector('#news-period-list details[data-period="1m"] .news-acc-check');
    assert.match(await page.textContent('#news-period-list details[data-period="1m"]'), /취소 요청됨/);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
