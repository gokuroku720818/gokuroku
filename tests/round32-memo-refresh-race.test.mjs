import test from "node:test";
import assert from "node:assert/strict";
import { waitText } from "./lib/stable-text.mjs";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

/* Round 32 레드팀 — 메모 저장 중 도착한 목록 응답이 기기 변경을 덮지 않는가.
   `loadOpenMemos` 는 5분 캐시·재연결(online) 때 강제로 돈다. 저장 POST 가 떠 있는 사이
   목록 GET 이 먼저 도착하면 **저장 전** 서버 목록으로 `memos.items` 를 갈아 끼워, 방금 적은
   메모(local-…)가 사라지고 저장이 실패하면 그대로 유실됐다. 이제 저장 중에는 목록을
   건드리지 않고, 실패 경로도 옛 스냅샷으로 되돌리지 않는다. */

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

test("저장 중 목록 응답은 기기 변경을 덮지 않는다", () => {
  const load = bodyOf(app, "function loadOpenMemos(");
  const guard = load.indexOf("if (memos.saving) { memos.at = Date.now(); paintOpenMemos(); return; }");
  const apply = load.indexOf("applyMemosPayload(j)");
  assert.ok(guard > -1, "저장 중 목록 적용을 막는 가드가 없습니다");
  assert.ok(guard < apply, "가드가 applyMemosPayload 보다 뒤에 있습니다");
  assert.ok(load.indexOf("if (memos.saving) return;") > -1, "실패 경로도 저장 중에는 옛 스냅샷으로 되돌리지 않는다");

  /* 저장 상태는 저장 경로만 푼다 — 목록 가드가 saving 을 건드리면 다음 저장이 영영 잠긴다. */
  assert.doesNotMatch(load.slice(guard, guard + 160), /memos\.saving = false/);
});

test("에셋·캐시 버전을 올렸다", () => {
  const v = html.match(/\?v=([0-9a-z]+)/);
  assert.ok(v, "index.html 에 ?v= 가 없습니다");
  assert.match(sw, new RegExp(`styles\\.css\\?v=${v[1]}`));
  assert.match(sw, new RegExp(`app\\.js\\?v=${v[1]}`));
  const cache = sw.match(/CACHE_PREFIX \+ "(v[0-9]+)"/);
  assert.ok(cache && Number(cache[1].slice(1)) >= 198, "sw 캐시를 올려야 합니다: " + (cache && cache[1]));
});

/* ── 모바일 390×844 실측 ─────────────────────────────────────────── */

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

const BASE_MEMOS = {
  ok: true, configured: true, updated_at: "2026-12-05 09:00:00", rev: 4,
  items: [{ id: "m-1", title: "기존 메모", memo: "어제 적은 것", created_at: "2026-12-04 09:00:00", updated_at: "2026-12-04 09:00:00", rev: 4 }],
  hidden_threads: [], hidden_at: {}, hidden_rev: {}, deleted: [], unhidden: []
};

async function openDashboard(browser, url, { postStatus = 500, failSecondGet = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  const events = { get: 0, post: 0 };
  page.on("pageerror", error => errors.push(error.message));
  await page.route("https://ai-debate-room-us.onrender.com/**", async route => {
    const req = route.request();
    const pathname = new URL(req.url()).pathname;
    if (pathname.endsWith("/api/office/status")) {
      await route.fulfill({
        status: 200, contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ ok: true, pin_required: false, pin_valid: true })
      });
      return;
    }
    if (pathname.endsWith("/api/office/open-memos")) {
      if (req.method() === "POST") {
        events.post += 1;
        await new Promise(resolve => setTimeout(resolve, 1500));   // 저장이 떠 있는 동안 목록 응답이 먼저 도착
        if (postStatus !== 200) {
          await route.fulfill({
            status: postStatus, contentType: "application/json; charset=utf-8",
            headers: { "access-control-allow-origin": "*" },
            body: JSON.stringify({ ok: false, error: "state_write_unavailable" })
          });
          return;
        }
        let sent = {};
        try { sent = JSON.parse(req.postData() || "{}"); } catch { /* 본문이 없으면 기본 제목 */ }
        const savedTitle = (sent.memo && sent.memo.title) || "새로 적은 메모";
        await route.fulfill({
          status: 200, contentType: "application/json; charset=utf-8",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify({ ...BASE_MEMOS, rev: 6, items: [...BASE_MEMOS.items, { id: "m-2", title: savedTitle, memo: (sent.memo && sent.memo.memo) || "", created_at: "2026-12-05 10:00:00", updated_at: "2026-12-05 10:00:00", rev: 6 }] })
        });
        return;
      }
      events.get += 1;
      const fail = failSecondGet && events.get >= 2;
      await route.fulfill({
        status: fail ? 500 : 200, contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: fail ? "{}" : JSON.stringify(BASE_MEMOS)
      });
      return;
    }
    await route.fulfill({
      status: 200, contentType: "application/json; charset=utf-8",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ ok: false, error: "not_found" })
    });
  });
  await page.route("https://script.google.com/**", route => route.fulfill({
    status: 200, contentType: "application/javascript; charset=utf-8",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify({ ok: false, error: "unauthorized" })
  }));
  await page.route("https://accounts.google.com/**", route => route.fulfill({
    status: 200, contentType: "text/javascript; charset=utf-8", body: "/* gsi stubbed */"
  }));
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    sessionStorage.setItem("jabis-office-google-session", "round32-memo-token");
    sessionStorage.setItem("jabis-office-pass", "google-session");
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
  await page.waitForFunction(() => document.getElementById("dash-open-tasks")?.textContent.includes("기존 메모"));
  return { context, page, errors, events };
}

async function addMemo(page, title, body) {
  await page.click("#dash-memo-add");
  await page.fill("#dash-memo-title", title);
  await page.fill("#dash-memo-body", body);
  await page.click("#dash-memo-save");
  await page.waitForFunction(text => document.getElementById("dash-open-tasks")?.textContent.includes(text), title);
}

test("모바일 390×844 — 저장 중 도착한 목록·실패가 새 메모를 지우지 않는다", async () => {
  const { server, url } = await startServer();
  const browser = await chromium.launch({ headless: true });
  const { context, page, errors, events } = await openDashboard(browser, url, { postStatus: 500 });
  try {
    await addMemo(page, "새로 적은 메모", "연결이 끊겨도 남아야 한다");
    const before = events.get;
    /* 저장이 떠 있는 동안 재연결 처리(목록 GET)가 먼저 도착한다. */
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await page.waitForTimeout(2200);
    assert.ok(events.post === 1, "저장 POST 가 나가지 않았습니다: " + JSON.stringify(events));
    assert.ok(events.get > before, "저장 중 목록 GET 이 일어나지 않아 경합을 재현하지 못했습니다");
    assert.match(await waitText(page, "#dash-open-tasks", /새로 적은 메모/), /새로 적은 메모/, "목록 응답이 기기 메모를 지웠습니다");
    assert.match(await waitText(page, "#dash-open-tasks", /기존 메모/), /기존 메모/, "서버 목록도 사라지면 안 됩니다");
    /* 저장이 실패했으니 기기에 pending 으로 남고, 지워지지 않은 채 다음 시도에 올라간다. */
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("jabis-open-memos-v1") || "{}"));
    assert.equal(saved.pending, true);
    assert.ok((saved.items || []).some(item => item.title === "새로 적은 메모"), "기기 저장에서도 새 메모가 사라졌습니다");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test("모바일 390×844 — 저장 중 목록 GET 이 실패해도 옛 스냅샷으로 되돌리지 않는다", async () => {
  const { server, url } = await startServer();
  const browser = await chromium.launch({ headless: true });
  const { context, page, errors } = await openDashboard(browser, url, { postStatus: 200, failSecondGet: true });
  try {
    await addMemo(page, "두 번째 레이스", "GET 실패");
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await page.waitForTimeout(2500);
    assert.match(await waitText(page, "#dash-open-tasks", /두 번째 레이스/), /두 번째 레이스/);
    /* 저장이 성공했으면 서버 응답(rev 6)으로 최종 목록이 갱신된다. */
    assert.match(await waitText(page, "#dash-open-tasks", /두 번째 레이스/), /두 번째 레이스/);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, "가로 스크롤이 생겼습니다: " + overflow);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
