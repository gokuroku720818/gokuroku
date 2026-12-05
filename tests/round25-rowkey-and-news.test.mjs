import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { readText, readTextSettled } from "./lib/stable-text.mjs";

/* Round 25 — 정확성: 행 고유 키(__k)와 뉴스 기간별 최신 선택의 시각 비교.

   고정하는 계약
   1. Tasks 시트를 복사·붙여넣기 해 Id 가 겹쳐도, 사용자가 누른 **그 행**이 모달·복사·취소의
      대상이 된다. 행은 `__k`(위치~Id~CreatedAt)로 식별하고, Id 만 같은 첫 행으로 대신 열리지 않는다.
   2. Id 와 CreatedAt 이 모두 같아도 위치가 다르면 서로 다른 행이다(키가 유일하다).
   3. 기간별 최신 분석은 `created_at` 문자열 비교가 아니라 서버(_date_sort_key)와 같은
      UTC epoch 축(stampMs)으로 고른다 — `-05:00` 오프셋 표기가 사전순으로 이기지 않는다.
*/

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

function extractFn(name) {
  const start = app.indexOf("function " + name + "(");
  assert.ok(start >= 0, `${name} 함수를 찾지 못했습니다`);
  let depth = 0;
  const open = app.indexOf("{", start);
  for (let i = open; i < app.length; i += 1) {
    if (app[i] === "{") depth += 1;
    else if (app[i] === "}") {
      depth -= 1;
      if (depth === 0) return app.slice(start, i + 1);
    }
  }
  throw new Error(`${name} 함수 본문이 닫히지 않았습니다`);
}

const names = ["stampMs", "taskStampMs", "taskRowKey", "newsLatestRow"];
const api = new Function(
  names.map(extractFn).join("\n") +
    "\nreturn {" + names.map(n => `${n}: ${n}`).join(", ") + "};"
)();

/* ── 1. 행 고유 키 ─────────────────────────────────────────────────── */

test("taskRowKey 는 Id·CreatedAt 이 같아도 위치로 행을 가른다", () => {
  const a = { Id: "55", CreatedAt: "2026-12-04 09:00:00" };
  const b = { Id: "55", CreatedAt: "2026-12-04 09:00:00" };
  const keys = [api.taskRowKey(a, 0), api.taskRowKey(b, 1), api.taskRowKey(a, 2)];
  assert.equal(new Set(keys).size, 3, "위치가 다르면 키도 달라야 합니다: " + JSON.stringify(keys));
  assert.notEqual(api.taskRowKey(a, 0), api.taskRowKey(a, 1));
  /* 같은 위치·같은 값이면 같은 키 — 목록을 다시 세워도 같은 행은 같은 키다. */
  assert.equal(api.taskRowKey({ Id: "55", CreatedAt: "2026-12-04 09:00:00" }, 1), keys[1]);
  /* Id 가 비어도 키는 위치로 만들어진다(빈 Id 행은 cleanTaskRow 가 걸러내지만 방어). */
  assert.equal(api.taskRowKey({}, 7).split("~")[0], "7");
});

test("applyTasksPayload 가 모든 행에 __k 를 붙이고 액션은 그 키를 읽는다", () => {
  assert.match(app, /tasks = incoming\.map\(cleanTaskRow\)\.filter\(Boolean\);/);
  assert.match(app, /tasks\.forEach\(function \(t, i\) \{ t\.__k = taskRowKey\(t, i\); \}\);/);
  /* 버튼 → 행 찾기는 Id 첫 행이 아니라 행 고유 키(findTaskRow) 하나로만 한다. */
  assert.match(app, /copyTaskResult\(findTaskRow\(b\.getAttribute\("data-task-key"\)\), b\)/);
  assert.match(app, /uploadTaskToObsidian\(findTaskRow\(b\.getAttribute\("data-task-key"\)\), b\)/);
  assert.match(app, /openTaskDetail\(el\.getAttribute\("data-task-key"\)\)/);
  assert.match(app, /cancelTask\(id, key, b\)/);
  assert.equal(/copyTaskResult\(findTaskById\(/.test(app), false, "결과물 복사가 Id 첫 행으로 돌아가면 안 됩니다");
  assert.equal(/uploadTaskToObsidian\(findTaskById\(/.test(app), false);
  assert.equal(/openTaskDetail\(id\);/.test(app), false, "모달이 키 없이 Id 만으로 열리면 안 됩니다");
});

test("findTaskRow 는 키 하나로만 찾고, 키가 없거나 사라졌으면 Id 로 대신 찾지 않는다", () => {
  const body = extractFn("findTaskRow");
  assert.match(body, /function findTaskRow\(key\)/, "행 신원은 data-task-key 하나뿐입니다");
  assert.match(body, /if \(String\(tasks\[i\]\.__k\) === k\) return tasks\[i\];/);
  assert.equal(/findTaskById/.test(app), false, "죽은 Id 폴백은 남지 않습니다");
  assert.equal(/if \(k\) \{/.test(body), false, "키가 있을 때만 찾는 분기를 두지 않습니다");
  assert.match(body, /if \(!k\) return null;/, "키 없는 행은 열지 않습니다");
});

/* ── 2. 뉴스 기간별 최신 선택 — 시간대 ─────────────────────────────── */

test("stampMs 는 오프셋 표기를 같은 순간으로 읽는다", () => {
  const same = ["2026-12-04T04:26:48Z", "2026-12-04T13:26:48+09:00", "2026-12-03T23:26:48-05:00", "2026-12-04 13:26:48"]
    .map(s => api.stampMs(s));
  assert.equal(new Set(same).size, 1, JSON.stringify(same));
  assert.equal(same[0], Date.UTC(2026, 11, 4, 4, 26, 48));
  assert.equal(api.stampMs(null), 0);
  assert.equal(api.stampMs("2026-02-31 09:00:00"), 0);
  assert.equal(api.taskStampMs({ CreatedAt: "2026-12-04T04:26:48Z" }), same[0]);
});

test("뉴스 최신 선택은 문자열 순서가 아니라 실제 시각이다", () => {
  const items = [
    /* 12-05 13:30 KST — 실제로 가장 늦다. 문자열로는 "2026-12-04…" 라 뒤로 밀린다. */
    { period: "1w", created_at: "2026-12-04T23:30:00-05:00", markdown: "서부" },
    { period: "1w", created_at: "2026-12-05T10:00:00+09:00", markdown: "서울" },
    { period: "1w", created_at: "", markdown: "시각 없음" },
    { period: "1m", created_at: "2026-12-06T10:00:00+09:00", markdown: "다른 기간" },
    { period: "1w", created_at: "2026-12-07T10:00:00+09:00", markdown: "   " }
  ];
  const best = api.newsLatestRow(items, "1w");
  assert.equal(best.markdown, "서부", "실제로 가장 늦은 분석이 뽑혀야 합니다");
  /* 시각이 없거나 깨진 행은 유효한 행을 이기지 못한다. */
  assert.equal(api.newsLatestRow([{ period: "1w", created_at: "", markdown: "빈 시각" },
    { period: "1w", created_at: "2026-02-31 09:00:00", markdown: "깨진 시각" },
    { period: "1w", created_at: "2026-12-01 09:00:00", markdown: "정상" }], "1w").markdown, "정상");
  /* 같은 시각이면 먼저 온 행 — 화면이 새로고침마다 흔들리지 않게. */
  assert.equal(api.newsLatestRow([
    { period: "1w", created_at: "2026-12-04T04:26:48Z", markdown: "먼저" },
    { period: "1w", created_at: "2026-12-04 13:26:48", markdown: "나중" }
  ], "1w").markdown, "먼저");
  assert.equal(api.newsLatestRow(null, "1w"), null);
  assert.equal(api.newsLatestRow([], "1w"), null);
  /* 본문이 문자열이 아니면 분석 결과가 아니다. */
  assert.equal(api.newsLatestRow([{ period: "1w", created_at: "2026-12-04 10:00:00", markdown: { a: 1 } }], "1w"), null);
});

test("newsAnalysisFor 는 newsLatestRow 한 곳을 쓴다(사본 정리)", () => {
  assert.match(app, /function newsAnalysisFor\(key\) \{\s*return newsLatestRow\(newsAnalyses\.items, key\);\s*\}/);
  assert.equal(/String\(row\.created_at \|\| ""\) > String\(best\.created_at/.test(app), false,
    "문자열 비교 사본이 남아 있으면 안 됩니다");
});

/* ── 3. 모바일 390×844 실측 — 겹친 Id ─────────────────────────────── */

const root = fileURLToPath(new URL("../", import.meta.url));
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png"
};
const TEST_PASS = "round25-pass";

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

const DUPLICATE_TASKS = [
  /* Id 61 — 복사·붙여넣기로 생긴 두 사본. 첫 행이 옛 사본, 둘째가 새 사본. */
  { Id: 61, Task: "[서브봇] 겹친 Id 옛 사본", Room: "research", Status: "done", Assignee: "서브봇",
    Reply: "옛 답변", Result: "옛 결과", CreatedAt: "2026-12-04 09:00:00", UpdatedAt: "2026-12-04 09:10:00" },
  { Id: 61, Task: "[서브봇] 겹친 Id 새 사본", Room: "research", Status: "done", Assignee: "서브봇",
    Reply: "새 답변", Result: "새 결과", CreatedAt: "2026-12-04 10:00:00", UpdatedAt: "2026-12-04 10:10:00" },
  /* Id 와 CreatedAt 이 모두 같다 — 위치만이 두 행을 가른다. */
  { Id: "62", Task: "[서브봇] 동일 시각 A", Room: "research", Status: "done", Assignee: "서브봇",
    Reply: "답 A", Result: "결과 A", CreatedAt: "2026-12-04 11:00:00", UpdatedAt: "2026-12-04 11:00:00" },
  { Id: "62", Task: "[서브봇] 동일 시각 B", Room: "research", Status: "done", Assignee: "서브봇",
    Reply: "답 B", Result: "결과 B", CreatedAt: "2026-12-04 11:00:00", UpdatedAt: "2026-12-04 11:00:00" },
  /* Id 63 — 첫 사본은 끝났고, 둘째 사본은 진행 중. Id 로 찾으면 취소 버튼이 '이미 끝난 작업'을 본다. */
  { Id: "63", Task: "[서브봇] 완료된 사본", Room: "research", Status: "done", Assignee: "서브봇",
    Reply: "끝", Result: "끝난 일", CreatedAt: "2026-12-04 12:00:00", UpdatedAt: "2026-12-04 12:00:00" },
  { Id: "63", Task: "[서브봇] 진행 중 사본", Room: "research", Status: "pending", Assignee: "서브봇",
    Reply: "", Result: "", CreatedAt: "2026-12-04 13:00:00", UpdatedAt: "2026-12-04 13:00:00" }
];

test("모바일 390×844 — 겹친 Id 행에서 누른 그 행이 열리고 복사·취소된다", async () => {
  const { server, url } = await startServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  const posted = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.addInitScript(() => {
    window.__copied = [];
    try {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: text => { window.__copied.push(String(text)); return Promise.resolve(); } }
      });
    } catch (err) { /* 클립보드가 없는 브라우저는 앱의 textarea 경로를 쓴다 */ }
  });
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
      const payload = authorized
        ? (req.method() === "POST" && body.action !== "list" ? { ok: true, id: 901 } : { ok: true, tasks: DUPLICATE_TASKS })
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
      sessionStorage.setItem("jabis-office-google-session", "round25-token");
      sessionStorage.setItem("jabis-office-pass", "google-session");
    });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));

    await page.click("#dash-tasks-btn");
    await page.waitForSelector("#panel-body [data-task='62']");

    /* 모든 행·버튼이 행 키를 들고 있고, 겹친 행끼리 키가 다르다. */
    const keys = await page.locator("#panel-body [data-task]").evaluateAll(nodes =>
      nodes.map(n => ({ id: n.getAttribute("data-task"), key: n.getAttribute("data-task-key") })));
    assert.ok(keys.length >= 6, JSON.stringify(keys));
    assert.ok(keys.every(k => k.key && k.key.length > 0), "행 키가 없는 행: " + JSON.stringify(keys));
    assert.equal(new Set(keys.map(k => k.key)).size, keys.length, "행 키가 겹칩니다: " + JSON.stringify(keys));
    const sameMoment = keys.filter(k => k.id === "62").map(k => k.key);
    assert.equal(sameMoment.length, 2);
    assert.notEqual(sameMoment[0], sameMoment[1], "Id·CreatedAt 이 같아도 키는 달라야 합니다");

    /* 1) 둘째 사본(새 사본)을 누르면 새 사본이 열린다 — Id 첫 행(옛 사본)이 아니다. */
    await page.click("#panel-body .task-row:has-text('겹친 Id 새 사본')");
    await page.waitForSelector("#task-modal.open");
    assert.match(await readText(page, "#tm-title", /겹친 Id 새 사본/), /겹친 Id 새 사본/);
    assert.doesNotMatch(await readTextSettled(page, "#tm-result", "새 제목이 그려진 뒤 옛 결과가 안 남았는지 보는 부재 단언"), /옛 결과/);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("task-modal").hidden === true);

    /* 2) 같은 Id 의 다른 사본은 자기 내용으로 열린다. */
    await page.click("#panel-body .task-row:has-text('겹친 Id 옛 사본')");
    await page.waitForSelector("#task-modal.open");
    assert.match(await readText(page, "#tm-title", /겹친 Id 옛 사본/), /겹친 Id 옛 사본/);
    assert.match(await readText(page, "#tm-result", /옛 결과/), /옛 결과/);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("task-modal").hidden === true);

    /* 3) Id·CreatedAt 이 모두 같은 두 행 — 위치 키로 B 가 열리고 결과도 B 만 복사된다. */
    await page.click("#panel-body .task-row:has-text('동일 시각 B')");
    await page.waitForSelector("#task-modal.open");
    assert.match(await readText(page, "#tm-title", /동일 시각 B/), /동일 시각 B/);
    assert.match(await readText(page, "#tm-result", /결과 B/), /결과 B/);
    await page.click("#tm-copy");
    await page.waitForFunction(() => (window.__copied || []).length > 0);
    const copied = await page.evaluate(() => window.__copied);
    assert.ok(copied[0].includes("결과 B"), "복사 본문이 틀렸습니다: " + copied[0].slice(0, 120));
    assert.equal(copied[0].includes("결과 A"), false, "다른 사본의 결과가 섞였습니다");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("task-modal").hidden === true);

    /* 4) 진행 중 사본의 취소 — Id 첫 행은 '완료' 라 Id 로 찾으면 취소가 막힌다. */
    const pendingRow = page.locator("#panel-body .task-row", { hasText: "진행 중 사본" });
    assert.equal(await pendingRow.count(), 1);
    await pendingRow.locator("[data-task-cancel]").click();
    /* 라벨은 한 번에 읽지 않는다 (Round 49) — 부하가 큰 CI 에서는 다시 그리기 사이로
       `취소 중…`·비활성 상태가 한 번 스칠 수 있다. "열린 채로 안정되는가"를 기다린다. */
    await page.waitForFunction(() => {
      const row = [...document.querySelectorAll("#panel-body .task-row")].find(n => n.textContent.includes("진행 중 사본"));
      const btn = row && row.querySelector("[data-task-cancel]");
      return !!btn && !btn.disabled && /정말 취소\?/.test(btn.textContent || "");
    }, null, { timeout: 5000 });
    await pendingRow.locator("[data-task-cancel]").click();
    await page.waitForFunction(() => document.querySelector("#panel-body")?.textContent.includes("취소 요청"));
    assert.ok(posted.some(b => String(b.task || "").includes("TASK_CANCEL") && String(b.task || "").includes("#63")),
      "진행 중 사본(63) 취소가 접수되지 않았습니다: " + JSON.stringify(posted).slice(0, 300));

    /* 5) 연타 — 같은 행을 여러 번 눌러도 모달은 하나. */
    await page.evaluate(() => {
      const row = [...document.querySelectorAll("#panel-body .task-row")].find(n => n.textContent.includes("동일 시각 A"));
      for (let i = 0; i < 5; i += 1) row.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    assert.equal(await page.locator("#task-modal.open").count(), 1);
    assert.match(await readText(page, "#tm-title", /동일 시각 A/), /동일 시각 A/);
    await page.keyboard.press("Escape");

    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
