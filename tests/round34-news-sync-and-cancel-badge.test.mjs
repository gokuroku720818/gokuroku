import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

/* Round 34 — 단순화·효율 9사이클.
   1) 뉴스 화면 동기화 타이머 3벌(취소 단계표·결과 단계표·30초 interval)을 **일정표 하나 +
      타이머 하나**로 합쳤다. 겹친 요청이 서로의 타이머를 지우거나 같은 순간에 두 번 폴링하지
      않는지, 취소를 기다리지 않게 되면 스스로 멈추는지 실제 타이머로 확인한다.
   2) 취소 거절(`[CANCEL_REFUSED]`) 판정이 뉴스 카드에만 있어, 일반 작업 카드는 거절 뒤
      '취소' 버튼이 다시 나타나 또 거절되는 요청을 보냈다. 이제 모든 카드가 '중단 불가'를 남긴다. */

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

/* ── 일정표 한 벌 — 가짜 타이머로 돌려 본다 ───────────────────────── */

function loadScheduler(waitingCancel) {
  const vars = app.match(/var NEWS_SYNC_STEPS = \{[\s\S]*?var newsSyncJobs = \[[^\n]*\n/);
  assert.ok(vars, "동기화 일정표 선언을 찾지 못했습니다");
  const state = { now: 1_800_000_000_000, seq: 0, timers: new Map(), tasks: 0, results: 0, paints: 0, waiting: waitingCancel };
  const window = {
    setTimeout(fn, ms) { const id = ++state.seq; state.timers.set(id, { fn, at: state.now + ms }); return id; },
    clearTimeout(id) { state.timers.delete(id); }
  };
  const DateStub = { now: () => state.now };
  const api = new Function(
    "window", "Date", "loadTasks", "loadNewsAnalyses", "paintNewsAnalyses", "isUnlocked", "newsHasWaitingCancel",
    vars[0] + "\nvar newsWatchBackoff = { fails: 0, retryAt: 0 };\nvar NEWS_WATCH_BASE_MS = 30000;\nvar NEWS_WATCH_MAX_MS = 600000;\n" +
      extractFn("nextBackoffFails") + "\n" + extractFn("backoffDelay") + "\n" +
      [extractFn("newsWatchDelay"), extractFn("noteNewsPoll"), extractFn("armNewsSync"), extractFn("newsScheduleSync"), extractFn("runNewsSync")].join("\n") +
      "\nreturn { schedule: newsScheduleSync, jobs: function () { return newsSyncJobs; }, timers: function () { return newsSyncTimer; } };"
  )(
    window, DateStub,
    (done) => { state.tasks += 1; if (done) done(true, {}); },
    () => { state.results += 1; },
    () => { state.paints += 1; },
    () => true,
    () => state.waiting,
    () => {}
  );
  /* 시간을 흘리며 예정된 타이머를 하나씩 실행한다. */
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
test("취소·결과·경과 동기화가 일정표 하나·타이머 하나로 돈다", () => {
  const { api, state, advance } = loadScheduler(true);
  api.schedule("tasks");
  api.schedule("result");
  assert.equal(state.timers.size, 1, `타이머는 한 번에 하나만 살아 있어야 합니다: ${state.timers.size}`);
  assert.equal(api.jobs().length, 11, "취소 6단계 + 결과 5단계");

  advance(1499);
  assert.equal(state.tasks, 0, "1500ms 전에는 작업함을 다시 읽지 않는다");
  advance(1);
  assert.equal(state.tasks, 1, "첫 취소 단계(1500ms)에서 작업함을 읽는다");
  assert.equal(state.results, 0, "결과 단계(4000ms)는 아직이다");

  advance(2500);
  assert.equal(state.results, 1, "4000ms 에 결과 파일을 한 번 읽는다");
  assert.ok(state.paints > 0, "경과 배지도 함께 다시 그린다");

  /* 취소를 기다리는 동안 경과 다시 그리기가 같은 일정표에서 30초마다 이어진다. */
  const before = state.paints;
  advance(60_000);
  assert.ok(state.paints >= before + 2, "30초 간격 경과 다시 그리기");

  /* 5분이 지나면 단계표는 끝난다 — 취소를 기다리는 동안만 tick 이 이어진다. */
  advance(6 * 60_000);
  assert.ok(api.jobs().every(job => job.kind === "tick" || job.kind === "watch"), "단계표는 모두 처리됐다");
  assert.ok(api.jobs().some(job => job.kind === "watch"), "단계표가 끝나면 30초 watch 가 전이를 따라잡는다");
  /* 취소가 시트에 반영되면(기다림 끝) 다음 tick 을 넣지 않아 스스로 멈춘다. */
  state.waiting = false;
  advance(30_000 + 1);
  assert.equal(api.jobs().length, 0, "남은 일정이 없다");
  assert.equal(state.timers.size, 0, "일정이 없으면 타이머도 걸지 않는다");
});

test("같은 종류의 일정은 새로 걸어도 한 벌만 남는다(중복 폴링 없음)", () => {
  const { api, state } = loadScheduler(true);
  api.schedule("tasks");
  api.schedule("tasks");
  api.schedule("tasks");
  assert.equal(api.jobs().length, 6, "취소 일정은 6단계 한 벌");
  assert.equal(state.timers.size, 1);
  api.schedule("result");
  assert.equal(api.jobs().length, 11);
  assert.equal(state.timers.size, 1);
});

test("경과 다시 그리기(tick)는 한 번에 하나만 남는다", () => {
  const { api, advance } = loadScheduler(true);
  api.schedule("tasks");
  advance(1500);
  api.schedule("tasks");   /* 새 단계표 — tick 은 다시 쌓이지 않는다 */
  advance(5000);
  const ticks = api.jobs().filter(job => job.kind === "tick");
  assert.ok(ticks.length <= 1, `tick 이 ${ticks.length}개 쌓였습니다`);
});

test("취소를 기다리지 않으면 작업함을 다시 읽지 않는다", () => {
  const { api, state, advance } = loadScheduler(false);
  api.schedule("tasks");
  advance(300_000);
  assert.equal(state.tasks, 0, "기다리는 취소가 없으면 폴링하지 않는다");
  assert.equal(state.timers.size, 0);
});

/* ── 취소 거절 — 모든 카드가 같은 판정을 쓴다 ─────────────────────── */

function loadRefusal() {
  const vars = app.match(/var CANCEL_REFUSED_TOKEN =[\s\S]*?var cancelRefused = \{\};\n/);
  assert.ok(vars, "취소 거절 상수 블록을 찾지 못했습니다");
  const state = { now: 1_800_000_000_000 };
  const api = new Function(
    "Date", "cellText", "taskIdKey",
    vars[0] +
      /* Round 38 — 판정은 persistedMemory 가 맡는다(엔진은 round38 테스트). 읽기 대역만 둔다. */
      "var cancelRefusedMemory = { at: function (id) { var k = taskIdKey(id), at = Number(cancelRefused[k]) || 0; "
      + "if (!at) return 0; if (Date.now() - at >= CANCEL_REFUSED_TTL_MS) { delete cancelRefused[k]; return 0; } return at; }, "
      + "remember: function (id, when) { cancelRefused[taskIdKey(id)] = when; }, save: function () {}, load: function () {}, prune: function () { return false; } };\n" +
      [extractFn("cancelRefusalAt"), extractFn("cancelBlocked")].join("\n") +
      "\nreturn { at: cancelRefusalAt, blocked: cancelBlocked, remember: function (id, when) { cancelRefused[id] = when; } };"
  )(({ now: () => state.now }), (v) => String(v == null ? "" : v).trim().toLowerCase(),
    (v) => { const s = String(v == null ? "" : v).trim(); return /^[0-9]+$/.test(s) ? String(Number(s)) : s; });
  return { api, state };
}

test("거절 기억은 007·7 을 같은 행으로 보고 하루 뒤 사라진다", () => {
  const { api, state } = loadRefusal();
  api.remember("7", state.now);
  assert.ok(api.at({ Id: "007", Status: "running" }) > 0, "#007 도 같은 행");
  state.now += 9 * 60 * 1000;
  assert.ok(api.at({ Id: "7", Status: "running" }) > 0, "9분은 아직 기억");
  /* Round 35 — 취소 회신 행이 5일 아카이브·목록 상한 밖으로 밀려나도 기억이 남도록
     10분이 아니라 24시간(목록 창보다 길게) 기억한다. */
  state.now += 23 * 60 * 60 * 1000;
  assert.ok(api.at({ Id: "7", Status: "running" }) > 0, "23시간은 아직 기억");
  state.now += 2 * 60 * 60 * 1000;
  assert.equal(api.at({ Id: "7", Status: "running" }), 0, "25시간이 지나면 버린다");
});

test("일반 작업 카드·대화·릴레이·옵시디언 카드가 거절 뒤 '중단 불가'를 남긴다", () => {
  const item = bodyOf(app, "function taskItemHTML(");
  assert.match(item, /var refused = !!cancelRefusalAt\(t\)/);
  assert.match(item, /tr-cancel is-blocked/, "취소 버튼 자리에 '중단 불가' 표식을 남긴다");
  assert.match(item, /중단 불가/);
  const gc = bodyOf(app, "function gcCancelHTML(");
  assert.match(gc, /cancelRefusalAt\(t\)/);
  assert.match(gc, /중단하지 못했어요/);
  const relay = bodyOf(app, "function relayThreadHTML(");
  /* Round 35 — running 행은 워커가 되돌리지 않으므로 릴레이 카드도 취소 버튼을 두지 않는다. */
  assert.match(relay, /open && open !== "running" && !isCancelRequested\(t\) && !cancelRefusalAt\(t\)/);
  const obs = bodyOf(app, "function obsTaskHTML(");
  assert.match(obs, /var refused = open && !cancelled && !!cancelRefusalAt\(t\)/);
  assert.match(obs, /중단 불가/);
  assert.match(obs, /open && !isCancelRequested\(t\) && !refused/);
  /* 같은 요청을 또 보내지 않는다 — cancelTask 의 마지막 방어선. */
  const cancel = bodyOf(app, "function cancelTask(");
  assert.match(cancel, /if \(cancelRefusalAt\(t\)\) \{/);
  assert.match(cancel, /중단할 수 없어요/);
  assert.match(css, /\.tr-cancel\.is-blocked\s*\{/);
});

test("에셋·캐시 버전을 함께 올렸다", () => {
  const v = html.match(/\?v=([0-9a-z]+)/);
  assert.ok(v, "index.html 에 ?v= 가 없습니다");
  assert.ok(Number(v[1].replace(/^[a-z0-9]*?gc/, "")) >= 101, "gc101 이상: " + v[1]);
  assert.match(sw, new RegExp(`styles\\.css\\?v=${v[1]}`));
  assert.match(sw, new RegExp(`app\\.js\\?v=${v[1]}`));
  const cache = sw.match(/CACHE_PREFIX \+ "(v[0-9]+)"/);
  assert.ok(cache && Number(cache[1].slice(1)) >= 201, "sw 캐시를 올려야 합니다: " + (cache && cache[1]));
});

/* ── 모바일 390×844 실측 — 거절된 작업 카드에 취소 버튼이 없다 ────── */

const root = fileURLToPath(new URL("../", import.meta.url));
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png"
};
const TEST_PASS = "round34-pass";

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

const REFUSED_TARGET = {
  Id: 82, Task: "[서브봇] 긴 조사 작업", Room: "research", Status: "running",
  Reply: "", Result: "", CreatedAt: "2026-12-05 03:00:00", UpdatedAt: "2026-12-05 03:02:00"
};
const CANCEL_ROW = {
  Id: 83, Task: "[서브봇] TASK_CANCEL #82", Room: "ceo", Status: "done",
  Reply: "[CANCEL_REFUSED] 이미 시작된 작업 — 중단하지 못했습니다(상태: running)",
  Result: "", CreatedAt: "2026-12-05 03:03:00", UpdatedAt: "2026-12-05 03:04:00"
};
const PENDING_TARGET = {
  Id: 84, Task: "[서브봇] 아직 시작 전", Room: "research", Status: "pending",
  Reply: "", Result: "", CreatedAt: "2026-12-05 03:05:00", UpdatedAt: "2026-12-05 03:05:00"
};

test("모바일 390×844 — 거절된 작업 카드는 '중단 불가', 대기 작업은 취소 버튼", async () => {
  const { server, url } = await startServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  const tasks = [REFUSED_TARGET, CANCEL_ROW, PENDING_TARGET];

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
      sessionStorage.setItem("jabis-office-google-session", "round34-token");
      sessionStorage.setItem("jabis-office-pass", "google-session");
    });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));

    await page.click("#dash-tasks-btn");
    await page.waitForSelector("#panel-body [data-task='82']");
    const refusedRow = page.locator("#panel-body [data-task='82']");
    /* 한 번에 읽지 않는다 (Round 49) — 행이 다시 그려지는 사이 빈/이전 상태를 읽지 않도록
       "중단 불가"가 실제로 그려져 안정될 때까지 기다린다. */
    await page.waitForFunction(() => {
      const row = document.querySelector("#panel-body [data-task='82']");
      return !!row && /중단 불가/.test(row.textContent || "");
    }, null, { timeout: 5000 });
    assert.match(await refusedRow.textContent(), /중단 불가/, "거절된 행은 '중단 불가'를 보여야 합니다");
    assert.equal(await refusedRow.locator("[data-task-cancel]").count(), 0, "거절된 행에 취소 버튼이 다시 생겼습니다");
    const pendingRow = page.locator("#panel-body [data-task='84']");
    assert.equal(await pendingRow.locator("[data-task-cancel]").count(), 1, "아직 시작 전인 행은 취소할 수 있어야 합니다");

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, "가로 스크롤이 생겼습니다: " + overflow);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
