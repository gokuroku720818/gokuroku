import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { officeUrl } from "./lib/office-page.mjs";

/* Round 32 레드팀 — 작업함/뉴스 취소가 **옛 DOM(그린 시점 키)에서도** 같은 일을 하는가.
   버튼은 그린 시점의 행 키(`index~Id~CreatedAt`)를 들고 있다. 뒤로가기 캐시(bfcache)로
   되살아난 화면·다른 탭에서 목록이 먼저 바뀐 경우처럼 DOM 이 새 목록보다 오래되면 위치(index)
   키가 어긋나고, 예전에는 `작업을 찾지 못했습니다`로 끝나 취소가 조용히 사라졌다.
   취소는 서버가 `#<Id>` 로 처리하므로 Id 로 다시 찾아 같은 일을 하게 한다.
   또 연타(중복)·시간 초과를 '연결 실패'로 뭉개지 않는다. */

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

test("새로고침으로 위치가 밀린 행도 Id 로 다시 찾아 취소한다", () => {
  const target = bodyOf(app, "function cancelTargetRow(");
  assert.match(target, /findTaskRow\(key\)/, "그린 시점의 키를 먼저 쓴다");
  assert.match(target, /String\(tasks\[i\]\.Id\) === String\(id\)\.trim\(\)/, "키가 어긋나면 Id 로 찾는다");
  assert.match(bodyOf(app, "function cancelTask("), /var t = cancelTargetRow\(id, key\)/);

  /* 실패 문구 — 중복·시간 초과·연결 실패를 구분한다. */
  const fail = bodyOf(app, "function taskSendFailureText(");
  assert.match(fail, /duplicate/, "연타로 막힌 요청을 '연결 실패'로 말하지 않는다");
  assert.match(fail, /방금 같은 요청을 보냈어요/);
  assert.match(fail, /timeout/);
  assert.match(fail, /응답이 늦어지고 있어요/);
  const cancel = bodyOf(app, "function cancelTask(");
  assert.match(cancel, /taskSendFailureText\(fail, "취소 요청을 보내지 못했어요 ·"\)/);
  assert.match(bodyOf(app, "function requestNewsAnalysis("), /taskSendFailureText\(payload, "뉴스 분석 요청을 넣지 못했어요 ·"\)/);
});

test("에셋·캐시 버전을 올렸다", () => {
  const v = html.match(/\?v=([0-9a-z]+)/);
  assert.ok(v, "index.html 에 ?v= 가 없습니다");
  assert.match(sw, new RegExp(`styles\\.css\\?v=${v[1]}`));
  assert.match(sw, new RegExp(`app\\.js\\?v=${v[1]}`));
  const cache = sw.match(/CACHE_PREFIX \+ "(v[0-9]+)"/);
  assert.ok(cache && Number(cache[1].slice(1)) >= 199, "sw 캐시를 올려야 합니다: " + (cache && cache[1]));
});

/* ── 모바일 390×844 실측 ─────────────────────────────────────────── */

const root = fileURLToPath(new URL("../", import.meta.url));
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png"
};
const TEST_PASS = "round32-stale-pass";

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

const BASE_TASKS = [
  { Id: 71, Task: "[뉴스분석] period=1w 기간=1주일 2026-11-28~2026-12-04", Room: "news-analysis", Status: "running",
    Reply: "", Result: "", CreatedAt: "2026-12-04 23:00:00", UpdatedAt: "2026-12-04 23:10:00" },
  { Id: 72, Task: "[릴레이 3단계: 서브봇] 끝난 일", Room: "relay", Status: "done",
    Reply: "끝", Result: "", CreatedAt: "2026-12-04 22:00:00", UpdatedAt: "2026-12-04 22:20:00" },
  { Id: 73, Task: "[뉴스분석] period=3m 기간=3개월 2026-09-04~2026-12-04", Room: "news-analysis", Status: "pending",
    Reply: "", Result: "", CreatedAt: "2026-12-04 23:30:00", UpdatedAt: "2026-12-04 23:30:00" }
];

test("모바일 390×844 — 옛 키를 든 취소 버튼도 Id 로 찾아 접수된다", async () => {
  const { server, url } = await startServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  const posted = [];
  let listCalls = 0;
  const control = { prepend: false };
  page.on("pageerror", error => errors.push(error.message));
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
        body: JSON.stringify({ ok: false, error: "not_found" })
      });
    });
    await page.route("https://script.google.com/**", async route => {
      const req = route.request();
      const u = new URL(req.url());
      let body = {};
      if (req.method() === "POST") { try { body = JSON.parse(req.postData() || "{}"); } catch {} posted.push(body); }
      const authorized = req.method() === "POST" ? body.pw === TEST_PASS : u.searchParams.get("pw") === TEST_PASS;
      let tasks = BASE_TASKS;
      if (req.method() !== "POST" || body.action === "list") {
        listCalls += 1;
        /* 재연결 시점부터 새 행이 맨 앞에 끼어 모든 index 키가 한 칸씩 밀린다. */
        if (control.prepend) {
          tasks = [
            { Id: 80, Task: "[서브봇] 방금 접수된 일", Room: "research", Status: "pending",
              Reply: "", Result: "", CreatedAt: "2026-12-04 23:55:00", UpdatedAt: "2026-12-04 23:55:00" },
            ...BASE_TASKS
          ];
        }
      }
      const payload = authorized
        ? (req.method() === "POST" && body.action !== "list" ? { ok: true, id: 903 } : { ok: true, tasks })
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

    await page.goto(officeUrl(url, { e2e: true }), { waitUntil: "domcontentloaded" });
    await page.evaluate(() => {
      sessionStorage.setItem("jabis-office-google-session", "round32-stale-token");
      sessionStorage.setItem("jabis-office-pass", "google-session");
    });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));

    await page.click("#dash-tasks-btn");
    await page.waitForSelector("#panel-body [data-task='73']");
    await page.keyboard.press("Escape");
    await page.click(".office-nav [data-screen='news']");
    await page.waitForSelector("#news-period-list details[data-period='3m'] [data-news-cancel]");
    const staleKey = await page.getAttribute("#news-period-list details[data-period='3m'] [data-news-cancel]", "data-news-key");
    const staleIndex = Number(String(staleKey).split("~")[0]);
    assert.ok(Number.isInteger(staleIndex), "그린 시점 키를 읽지 못했습니다: " + staleKey);

    /* 재연결 처리 — 목록을 다시 읽어 index 키가 한 칸 밀린다(뉴스 아코디언은 아직 옛 키를 든다). */
    control.prepend = true;
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await page.waitForTimeout(1500);
    /* 뒤로가기 캐시로 되살아난 화면처럼, 새 목록보다 오래된 키를 든 버튼을 재현한다. */
    await page.evaluate(() => {
      const btn = document.querySelector("#news-period-list details[data-period='3m'] [data-news-cancel]");
      if (btn) btn.setAttribute("data-news-key", "0~73~2026-12-04 23:30:00");
    });

    const btn = page.locator("#news-period-list details[data-period='3m'] [data-news-cancel]");
    assert.equal(await btn.count(), 1, "취소 버튼이 사라졌습니다");
    await btn.click();
    await page.waitForFunction(() => document.querySelector("#news-period-list details[data-period='3m']")?.textContent.includes("취소 요청됨"), null, { timeout: 8000 });
    assert.ok(posted.some(b => String(b.task || "").includes("TASK_CANCEL") && String(b.task || "").includes("#73")),
      "위치가 밀린 뒤 취소가 접수되지 않았습니다: " + JSON.stringify(posted).slice(0, 300));
    /* Round 51 — 토스트 문구는 3.2초 뒤 사라지고 다른 알림이 덮는다. "작업을 찾지 못했습니다"가
       화면에 없음을 한 번 읽어 확인하면, 확인 전에 다른 토스트가 덮였을 때도 통과해 버린다.
       상태 훅(`__office.toast()`)의 최근 기록으로 취소 접수 알림이 실제로 났는지를 본다. */
    const toasts = await page.evaluate(() =>
      (window.__office && window.__office.toast ? window.__office.toast().recent : []).map(t => t.text));
    assert.ok(toasts.some(t => /취소 요청을 접수/.test(t)), "취소 접수 토스트가 기록되지 않았습니다: " + JSON.stringify(toasts));
    assert.equal(toasts.some(t => /작업을 찾지 못했습니다/.test(t)), false, "옛 키로 취소를 찾지 못했습니다");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, "가로 스크롤이 생겼습니다: " + overflow);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
