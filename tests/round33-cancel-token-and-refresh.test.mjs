import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

/* Round 33 — 정확성·논리 9사이클 (취소거절토큰·상태전이).
   1) 워커의 취소 거절은 `[CANCEL_REFUSED]` 구조적 표식을 먼저 읽고, 옛 한국어 문구는 폴백으로만
      남긴다 — 문구를 다듬어도 '취소 요청됨' 배지가 돌지 않게.
   2) 취소 요청 기억(15분)은 세션 중에도 만료된다. 예전에는 페이지를 열 때만 걸러서 워커가
      멈추면 배지가 끝없이 남았다.
   3) 행 Id 는 `007`·`7` 을 같은 행으로 본다 — 워커가 숫자로 접어 회신하기 때문.
   4) 분석이 끝나면 결과를 스스로 다시 읽는다 — 예전에는 ⟳ 새로고침을 눌러야만 보였고,
      그 전에는 "아직 이 기간 분석이 없습니다"라는 잘못된 안내가 떴다. */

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

function loadRefusalDetector() {
  const block = app.match(/var CANCEL_REFUSED_TOKEN =[\s\S]*?var CANCEL_ROW_RE =[^\n]*\n/);
  assert.ok(block, "취소 거절 상수 블록을 찾지 못했습니다");
  return new Function(block[0] + extractFn("cancelRefusedText") + "\nreturn cancelRefusedText;")();
}

test("취소 거절은 토큰을 먼저 읽고, 옛 한국어 문구는 폴백으로만 읽는다", () => {
  const refused = loadRefusalDetector();
  for (const text of [
    "[CANCEL_REFUSED] 이미 시작된 작업 — 중단하지 못했습니다(상태: done)",
    "[ cancel_refused ] 소문자·공백",
    "[CANCEL_REFUSED]앞 공백 없음",
    "[CANCEL_REFUSED]",
  ]) {
    assert.equal(refused(text), true, text);
  }
  /* 배포 전 옛 행·옛 워커의 답 — 하위호환. */
  assert.equal(refused("이미 시작된 작업 — 중단하지 못했습니다(상태: running)"), true);
  assert.equal(refused("중단하지 못했습니다"), true);
  /* 거절이 아닌 답을 거절로 읽지 않는다. */
  assert.equal(refused("🛑 #27 취소 완료"), false);
  assert.equal(refused("#27 행을 찾지 못했습니다"), false);
  assert.equal(refused(""), false);
});

test("취소 기억은 15분이 지나면 세션 중에도 사라진다", () => {
  const now = 1_800_000_000_000;
  const make = (map) => new Function(
    "Date",
    "var CANCEL_REQUEST_TTL_MS = 15 * 60 * 1000;\n" +
      "var cancelRequested = " + JSON.stringify(map) + ";\n" +
      /* Round 38 — 판정은 persistedMemory 가 맡는다(엔진은 round38 테스트). 읽기 대역만 둔다. */
      "var cancelMemory = { at: function (id) { var k = taskIdKey(id), at = Number(cancelRequested[k]) || 0; "
      + "if (!at) return 0; if (Date.now() - at >= CANCEL_REQUEST_TTL_MS) { delete cancelRequested[k]; return 0; } return at; }, "
      + "remember: function (id) { cancelRequested[taskIdKey(id)] = Date.now(); }, save: function () {}, load: function () {}, prune: function () { return false; } };\n" +
      ["taskIdKey", "cancelRequestAt", "isCancelRequested"].map(extractFn).join("\n") +
      "\nreturn { isCancelRequested: isCancelRequested, cancelRequestAt: cancelRequestAt, map: cancelRequested };"
  )({ now: () => now });

  const fresh = make({ 7: now - 14 * 60 * 1000 });
  assert.equal(fresh.isCancelRequested({ Id: "7" }), true, "14분은 아직 기다리는 중");
  assert.equal(fresh.isCancelRequested({ Id: "007" }), true, "007·7 은 같은 행");

  const stale = make({ 7: now - 16 * 60 * 1000 });
  assert.equal(stale.isCancelRequested({ Id: "7" }), false, "16분 지난 기억은 버린다");
  assert.equal(stale.cancelRequestAt("7"), 0);
  assert.equal("7" in stale.map, false, "만료된 키는 기억에서 지운다");
});

test("워커 회신의 접힌 Id(#007→#7)를 화면 기억과 맞춘다", () => {
  const now = 1_800_000_000_000;
  const make = (map) => new Function(
    "Date",
    "var CANCEL_REQUEST_TTL_MS = 15 * 60 * 1000;\n" +
      "var cancelRequested = " + JSON.stringify(map) + ";\n" +
      /* Round 38 — 판정은 persistedMemory 가 맡는다(엔진은 round38 테스트). 읽기 대역만 둔다. */
      "var cancelMemory = { at: function (id) { var k = taskIdKey(id), at = Number(cancelRequested[k]) || 0; "
      + "if (!at) return 0; if (Date.now() - at >= CANCEL_REQUEST_TTL_MS) { delete cancelRequested[k]; return 0; } return at; }, "
      + "remember: function (id) { cancelRequested[taskIdKey(id)] = Date.now(); }, save: function () {}, load: function () {}, prune: function () { return false; } };\n" +
      ["taskIdKey", "cancelRequestAt"].map(extractFn).join("\n") +
      "\nreturn { taskIdKey: taskIdKey, cancelRequestAt: cancelRequestAt, map: cancelRequested };"
  )({ now: () => now });

  const api = make({ 7: now - 60 * 1000 });
  assert.equal(api.taskIdKey("007"), "7");
  assert.equal(api.taskIdKey(" A-12 "), "A-12");
  assert.equal(api.cancelRequestAt("007") > 0, true);

  /* 카운트다운 화면(newsCancelWait)도 같은 키를 쓴다 — 원문 007 로만 찾으면 0분이 된다. */
  assert.match(bodyOf(app, "function newsCancelWait("), /cancelRequestAt\(t && t\.Id\)/);
  assert.match(bodyOf(app, "function reconcileCancelReplies("), /taskIdKey\(m\[1\]\)/);
});

test("분석 완료를 감지하면 결과 파일을 스스로 다시 읽는다", () => {
  const apply = bodyOf(app, "function applyTasksPayload(");
  assert.match(apply, /taskKind\(t\) === "news"/);
  assert.match(apply, /delete newsRequested\[donePeriod\]/, "끝난 요청의 로컬 기억을 남기면 허깨비 대기가 붙습니다");
  assert.match(apply, /scheduleNewsResultSync\(finishedNews\)/);

  const sync = bodyOf(app, "function scheduleNewsResultSync(");
  assert.match(sync, /newsAwaitingMemory\.remember\(key\)/, "결과 도착 전까지 '결과 확인 중'으로 보여 준다");
  assert.match(sync, /newsScheduleSync\("result"\)/, "결과 확인도 같은 동기화 일정표를 쓴다");
  /* 실제 결과 읽기는 그 일정표를 처리하는 runNewsSync 가 한다(캐시 5분 무시). */
  const run = bodyOf(app, "function runNewsSync(");
  assert.match(run, /if \(wantResult\) loadNewsAnalyses\(true\)/);
  assert.match(app, /result: \[4000, 15000, 45000, 120000, 300000\]/);

  const acc = bodyOf(app, "function newsAnalysisAccordionHTML(");
  assert.match(acc, /newsAwaitingResult\(p\.key\)/);
  assert.match(acc, /분석 완료 · 결과 확인 중/);
  assert.match(acc, /분석이 끝났어요 · 결과를 불러오는 중입니다/, "결과 도착 전에 '분석 없음'이라고 단정하면 안 됩니다");
  assert.match(acc, /새 결과 확인 중/, "이전 결과가 있는 기간도 새 결과를 기다린다고 알려야 합니다");

  const load = bodyOf(app, "function loadNewsAnalyses(");
  assert.match(load, /stampMs\(row\.created_at\) >= since - 5 \* 60 \* 1000/, "옛 결과를 새 결과로 오인하면 안 됩니다");
});

test("에셋·캐시 버전을 함께 올렸다", () => {
  const v = html.match(/\?v=([0-9a-z]+)/);
  assert.ok(v, "index.html 에 ?v= 가 없습니다");
  assert.match(sw, new RegExp(`styles\\.css\\?v=${v[1]}`));
  assert.match(sw, new RegExp(`app\\.js\\?v=${v[1]}`));
  const cache = sw.match(/CACHE_PREFIX \+ "(v[0-9]+)"/);
  assert.ok(cache && Number(cache[1].slice(1)) >= 200, "sw 캐시를 올려야 합니다: " + (cache && cache[1]));
});

/* ── 모바일 390×844 실측 — 상태 전이가 결과를 스스로 불러온다 ───────── */

const root = fileURLToPath(new URL("../", import.meta.url));
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png"
};
const TEST_PASS = "round33-pass";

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

const PENDING_TASK = {
  Id: 81, Task: "[뉴스분석] period=1m 기간=1개월 2026-11-05~2026-12-04", Room: "news-analysis", Status: "pending",
  Reply: "", Result: "", CreatedAt: "2026-12-04 23:30:00", UpdatedAt: "2026-12-04 23:30:00"
};
const DONE_TASK = { ...PENDING_TASK, Status: "done", Reply: "완료", UpdatedAt: "2026-12-04 23:40:00" };
const RESULT_ITEM = {
  period: "1m", label: "1개월", title: "1개월 뉴스 분석",
  created_at: (() => { const d = new Date(Date.now() + 9 * 3600 * 1000); return d.toISOString().slice(0, 19).replace("T", " "); })(),
  markdown: "## 요약\n- 반도체 수출 회복", range_start: "2026-11-05", range_end: "2026-12-04"
};

test("모바일 390×844 — 분석이 끝나면 새로고침 없이 결과가 나타난다", async () => {
  const { server, url } = await startServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  let tasks = [PENDING_TASK];
  let analyses = [];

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
      if (pathname.endsWith("/api/office/news-analyses")) {
        await route.fulfill({
          status: 200, contentType: "application/json; charset=utf-8",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify({ ok: true, updated_at: "2026-12-04 23:41:00", items: analyses })
        });
        return;
      }
      await route.fulfill({
        status: 200, contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ ok: false, error: "not_found" })
      });
    });
    await page.route("https://script.google.com/**", async route => {
      const req = route.request();
      const u = new URL(req.url());
      let body = {};
      if (req.method() === "POST") { try { body = JSON.parse(req.postData() || "{}"); } catch {} }
      const authorized = req.method() === "POST" ? body.pw === TEST_PASS : u.searchParams.get("pw") === TEST_PASS;
      const payload = authorized
        ? (req.method() === "POST" && body.action !== "list" ? { ok: true, id: 902 } : { ok: true, tasks: tasks })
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
      sessionStorage.setItem("jabis-office-google-session", "round33-token");
      sessionStorage.setItem("jabis-office-pass", "google-session");
    });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));

    /* 작업함을 먼저 읽어 뉴스 행을 화면 상태에 채운다(뉴스 탭은 목록을 스스로 읽지 않는다). */
    await page.click("#dash-tasks-btn");
    await page.waitForSelector("#panel-body [data-task='81']");
    await page.keyboard.press("Escape");
    await page.click(".office-nav [data-screen='news']");
    await page.waitForSelector("#news-period-list details[data-period='1m']");
    const month = page.locator("#news-period-list details[data-period='1m']");
    assert.match(await month.textContent(), /요청 접수 · 분석 대기/);

    /* 분석이 끝났다 — 결과 파일은 곧 올라온다. 새로고침을 누르지 않는다. */
    tasks = [DONE_TASK];
    analyses = [RESULT_ITEM];
    await page.evaluate(() => document.getElementById("dash-tasks-btn").click());
    await page.keyboard.press("Escape");

    await page.waitForFunction(
      () => document.querySelector("#news-period-list details[data-period='1m']")?.textContent.includes("반도체 수출 회복"),
      null, { timeout: 15000 }
    );
    const done = page.locator("#news-period-list details[data-period='1m']");
    assert.doesNotMatch(await done.textContent(), /아직 이 기간 분석이 없습니다|결과 없음/, "끝난 분석을 '없음'으로 보여 주면 안 됩니다");
    assert.doesNotMatch(await done.textContent(), /새 분석 대기/, "끝난 요청의 허깨비 대기가 남았습니다");

    /* 390px 화면이 가로로 넘치지 않는다. */
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, "가로 스크롤이 생겼습니다: " + overflow);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
