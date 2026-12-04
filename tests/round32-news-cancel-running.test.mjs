import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

/* Round 32 — 이미 `running` 인 뉴스 분석 행의 취소 구분.
   앱은 시트를 직접 고칠 수 없어 `[서브봇] TASK_CANCEL #<Id>` 를 만들고 5분 워커가 처리하는데,
   워커는 **이미 시작된 행을 되돌리지 않는다**(취소 요청 행만 `이미 시작된 작업 — 중단하지
   못했습니다`로 닫는다). 그런데 화면은 running 행에도 `✕ 접수 취소`를 보여 주고, 눌러도
   `취소 요청됨 · 워커 응답이 늦어지고 있어요`로 10분을 기다리게 했다. 이제 running 행은
   `이미 시작됨 · 중단 불가`로 구분하고 취소 버튼을 내보내지 않는다. */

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

test("running 행은 취소할 수 없다고 화면이 먼저 구분한다", () => {
  const blocked = bodyOf(app, "function cancelBlocked(");
  assert.match(blocked, /t\.local/, "아직 행 번호가 없는 접수 중 기억은 대상이 아니다");
  assert.match(blocked, /=== "running"/, "이미 시작된 행을 중단 불가로 봐야 합니다");
  assert.match(blocked, /cancelRefusalAt\(t\)/, "워커의 거절 답도 같은 판정을 써야 합니다");

  const refusal = bodyOf(app, "function cancelRefusalAt(");
  assert.match(refusal, /cancelRefusedMemory\.at\(t && t\.Id\)/, "화면 기억도 워커가 접은 Id 키로 찾습니다");
  /* Round 35 — 거절은 5일 아카이브·목록 상한보다 오래(24시간) 기억하고 저장소에도 남긴다. */
  assert.match(app, /var CANCEL_REFUSED_TTL_MS = 24 \* 60 \* 60 \* 1000/, "거절 기억은 목록 창보다 길게(24시간) 유지한다");
  assert.match(app, /persistedMemory\(CANCEL_REFUSED_KEY, \{\s*\n\s*ttlMs: CANCEL_REFUSED_TTL_MS/, "그 수명을 기억 객체에 넘긴다");

  /* 아코디언 — running/거절 행에는 취소 버튼을 만들지 않고 배지를 바꾼다. */
  const acc = bodyOf(app, "function newsAnalysisAccordionHTML(");
  assert.match(acc, /var blocked = cancelBlocked\(pending\)/);
  assert.match(acc, /var cancelling = !blocked && newsCancelWaiting\(pending\)/);
  assert.match(acc, /if \(pending && !pending\.local && !blocked\) \{/, "running 행에 취소 버튼을 내보내면 안 됩니다");
  assert.match(acc, /이미 시작됨 · 중단 불가/);
  assert.match(acc, /news-acc-state ' \+ \(blocked \? "blocked" : "wait"\)/);
  assert.match(acc, /취소를 요청했지만 이미 시작되어 중단하지 못했습니다/);
  assert.match(acc, /시작된 분석은 중단할 수 없고, 끝나면 결과가 이 칸에 표시됩니다/);
  assert.match(acc, /새 분석 진행 중/);
  /* running 행에는 '취소 접수 · 반영 대기'·'워커 응답이 늦어지고 있어요'가 남지 않는다 */
  const cancelOnly = acc.slice(acc.indexOf("if (pending && !pending.local && !blocked)"));
  assert.doesNotMatch(cancelOnly.slice(0, cancelOnly.indexOf("var body;")), /이미 시작됨 · 중단 불가/);

  /* 기간 버튼 — running 이면 '분석 중'으로, '취소 중'이 아니다. */
  const buttons = bodyOf(app, "function newsPeriodButtonsHTML(");
  assert.match(buttons, /var blocked = cancelBlocked\(pendingTask\)/);
  assert.match(buttons, /var cancelling = !blocked && newsCancelWaiting\(pendingTask\)/);
  assert.match(buttons, /blocked \? " 분석 중" : cancelling \? " 취소 중"/);
  assert.match(buttons, /분석 중 · 중단 불가/);

  /* 재접수 안내 — 진행 중에는 "취소 처리 중"이 아니라 "중단할 수 없다"고 말한다. */
  const request = bodyOf(app, "function requestNewsAnalysis(");
  assert.match(request, /cancelBlocked\(waiting\)/);
  assert.match(request, /시작된 분석은 중단할 수 없고/);

  /* 취소 진입점 — 버튼을 숨겨도 옛 화면·연타로 들어오면 한 번 더 막는다. */
  const cancel = bodyOf(app, "function cancelNewsAnalysis(");
  assert.match(cancel, /if \(cancelBlocked\(findTaskRow\(key\)\)\) \{/);
  const guard = cancel.slice(0, cancel.indexOf("cancelTask("));
  assert.doesNotMatch(guard, /postTask|\[서브봇\] TASK_CANCEL #/, "이미 시작된 행에 취소 요청 행을 또 만들었습니다");

  assert.match(css, /\.news-acc-state\.blocked\{/);
});

test("워커가 '이미 시작된 작업'으로 답하면 취소 기억을 버리고 중단 불가로 남긴다", () => {
  const reply = bodyOf(app, "function reconcileCancelReplies(");
  assert.match(reply, /CANCEL_ROW_RE/);
  assert.match(reply, /status !== "done" && status !== "failed"/);
  assert.match(reply, /cancelRefusedText\(text\)/);
  assert.match(reply, /delete cancelRequested\[id\]/, "거절된 요청을 남기면 15분 동안 '취소 요청됨'이 돕니다");
  assert.match(reply, /cancelRefused\[id\] = Date.now\(\)/);
  assert.match(reply, /CANCEL_NOT_FOUND_RE/, "대상 행이 사라진 요청도 기억을 버려야 합니다");
  /* Round 38 — 만료·과다 항목 정리는 persistedMemory 한 곳에서 한다. */
  const prune = bodyOf(app, "function pruneCancelRefused(");
  assert.match(prune, /cancelRefusedMemory\.prune\(\)/, "거절 기억은 만료되면 정리한다");
  assert.match(reply, /pruneCancelRefused\(\)/, "목록을 읽을 때마다 만료 기억을 정리한다");

  assert.match(app, /var CANCEL_ROW_RE = \/\^\\\[서브봇\\\]\\s\*TASK_CANCEL\\s\*#\(\[0-9\]\+\)\//);
  /* Round 33 — 구조적 표식이 먼저, 옛 한국어 문구는 폴백. */
  assert.match(app, /var CANCEL_REFUSED_TOKEN = "\[CANCEL_REFUSED\]"/);
  assert.match(app, /var CANCEL_REFUSED_TOKEN_RE = \/\\\[\\s\*CANCEL_REFUSED\\s\*\\\]\/i/);
  assert.match(app, /var CANCEL_REFUSED_LEGACY_RE = \/이미 시작\|중단하지 못했\//);
  const detector = bodyOf(app, "function cancelRefusedText(");
  assert.match(detector, /CANCEL_REFUSED_TOKEN_RE\.test/);
  assert.match(detector, /\|\| CANCEL_REFUSED_LEGACY_RE\.test/);

  /* 목록 응답마다 — 거절 답을 먼저 읽고, 그다음 취소 반영(canceled)을 본다. */
  const apply = bodyOf(app, "function applyTasksPayload(");
  assert.ok(apply.indexOf("reconcileCancelReplies();") > -1);
  assert.ok(apply.indexOf("reconcileCancelReplies();") < apply.indexOf("reconcileNewsRequests();"));
});

test("에셋·캐시 버전을 함께 올렸다", () => {
  const v = html.match(/\?v=([0-9a-z]+)/);
  assert.ok(v, "index.html 에 ?v= 가 없습니다");
  assert.match(sw, new RegExp(`styles\\.css\\?v=${v[1]}`));
  assert.match(sw, new RegExp(`app\\.js\\?v=${v[1]}`));
  const cache = sw.match(/CACHE_PREFIX \+ "(v[0-9]+)"/);
  assert.ok(cache && Number(cache[1].slice(1)) >= 196, "sw 캐시를 올려야 합니다: " + (cache && cache[1]));
});

/* ── 모바일 390×844 실측 ─────────────────────────────────────────── */

const root = fileURLToPath(new URL("../", import.meta.url));
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png"
};
const TEST_PASS = "round32-pass";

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

const TASKS = [
  /* 71 — 1주일 분석이 이미 시작됨. 취소 버튼 자체가 없어야 한다. */
  { Id: 71, Task: "[뉴스분석] period=1w 기간=1주일 2026-11-28~2026-12-04", Room: "news-analysis", Status: "running",
    Reply: "", Result: "", CreatedAt: "2026-12-04 23:00:00", UpdatedAt: "2026-12-04 23:10:00" },
  /* 72 — 사용자가 취소를 눌렀지만 워커가 이미 시작된 작업이라며 요청 행만 닫았다. */
  { Id: 72, Task: "[뉴스분석] period=1m 기간=1개월 2026-11-04~2026-12-04", Room: "news-analysis", Status: "running",
    Reply: "", Result: "", CreatedAt: "2026-12-04 22:00:00", UpdatedAt: "2026-12-04 22:20:00" },
  { Id: 91, Task: "[서브봇] TASK_CANCEL #72", Room: "ceo", Status: "done",
    Reply: "이미 시작된 작업 — 중단하지 못했습니다(상태: running)", Result: "",
    CreatedAt: "2026-12-04 22:05:00", UpdatedAt: "2026-12-04 22:06:00" },
  /* 73 — 아직 pending. 여기에는 취소 버튼이 있어야 하고, 누르면 요청 행이 만들어진다. */
  { Id: 73, Task: "[뉴스분석] period=3m 기간=3개월 2026-09-04~2026-12-04", Room: "news-analysis", Status: "pending",
    Reply: "", Result: "", CreatedAt: "2026-12-04 23:30:00", UpdatedAt: "2026-12-04 23:30:00" },
  /* 74 — 끝난 분석 행(결과는 서버 JSON 에 있음). */
  { Id: 74, Task: "[뉴스분석] period=6m 기간=6개월 2026-06-04~2026-12-04", Room: "news-analysis", Status: "done",
    Reply: "완료", Result: "", CreatedAt: "2026-12-03 10:00:00", UpdatedAt: "2026-12-03 11:00:00" }
];

test("모바일 390×844 — running 행에는 취소 버튼이 없고, pending 행만 취소를 접수한다", async () => {
  const { server, url } = await startServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  const posted = [];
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
          body: JSON.stringify({
            ok: true, updated_at: "2026-12-04 11:00:00",
            items: [{ period: "6m", label: "6개월", title: "6개월 뉴스 분석", created_at: "2026-12-03 11:00:00",
              markdown: "## 요약\n- 반도체 수출 회복", range_start: "2026-06-04", range_end: "2026-12-04" }]
          })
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
      if (req.method() === "POST") { try { body = JSON.parse(req.postData() || "{}"); } catch {} posted.push(body); }
      const authorized = req.method() === "POST" ? body.pw === TEST_PASS : u.searchParams.get("pw") === TEST_PASS;
      const payload = authorized
        ? (req.method() === "POST" && body.action !== "list" ? { ok: true, id: 902 } : { ok: true, tasks: TASKS })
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
      sessionStorage.setItem("jabis-office-google-session", "round32-token");
      sessionStorage.setItem("jabis-office-pass", "google-session");
    });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));

    /* 작업함을 먼저 읽어 뉴스 행을 화면 상태에 채운다(뉴스 탭은 목록을 스스로 읽지 않는다). */
    await page.click("#dash-tasks-btn");
    await page.waitForSelector("#panel-body [data-task='71']");
    await page.keyboard.press("Escape");
    await page.click(".office-nav [data-screen='news']");
    await page.waitForSelector("#news-period-list details[data-period='1w']");

    /* 1) running — 취소 버튼 없음, 배지는 '이미 시작됨 · 중단 불가'. */
    const week = page.locator("#news-period-list details[data-period='1w']");
    assert.equal(await week.locator("[data-news-cancel]").count(), 0, "running 행에 취소 버튼이 남았습니다");
    assert.match(await week.textContent(), /이미 시작됨 · 중단 불가/);
    assert.doesNotMatch(await week.textContent(), /취소 요청됨|워커 응답이 늦어지고 있어요/);
    assert.equal(await page.locator("#news-period-btns [data-news-period='1w']").textContent().then(t => t.includes("취소 중")), false);
    assert.match(await page.locator("#news-period-btns [data-news-period='1w']").textContent(), /분석 중/);

    /* 2) 취소가 거절된 1개월 행 — 거절 답을 읽어 '취소 요청됨'이 아니라 중단 불가로 남는다. */
    const month = page.locator("#news-period-list details[data-period='1m']");
    assert.equal(await month.locator("[data-news-cancel]").count(), 0);
    assert.match(await month.textContent(), /이미 시작됨 · 중단 불가/);
    assert.match(await month.textContent(), /이미 시작되어 중단하지 못했습니다/);
    assert.doesNotMatch(await month.textContent(), /취소 요청됨 · 워커가 곧/);

    /* 3) pending 행 — 취소 버튼이 있고 누르면 TASK_CANCEL #73 행이 접수된다. */
    const quarter = page.locator("#news-period-list details[data-period='3m']");
    const cancelBtn = quarter.locator("[data-news-cancel]");
    assert.equal(await cancelBtn.count(), 1, "pending 행의 취소 버튼이 사라졌습니다");
    await cancelBtn.click();
    await page.waitForFunction(() => document.querySelector("#news-period-list details[data-period='3m']")?.textContent.includes("취소 요청됨"));
    assert.ok(posted.some(b => String(b.task || "").includes("TASK_CANCEL") && String(b.task || "").includes("#73")),
      "pending 행(73) 취소가 접수되지 않았습니다: " + JSON.stringify(posted).slice(0, 300));
    assert.equal(posted.some(b => String(b.task || "").includes("#71") || String(b.task || "").includes("#72")), false,
      "이미 시작된 행에 취소 요청을 보냈습니다");

    /* 4) 390px 화면이 가로로 넘치지 않는다. */
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, "가로 스크롤이 생겼습니다: " + overflow);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
