/* 작업함 Id 44 — 대시보드 '열린 일 · 대기' 메모장 (모바일 390×844 실측).

   고정하는 계약
   1. 상태(openTasks) 목록과 사용자 메모가 한 카드에 보이고, 메모에는 ✎ 수정 · ✓ 완료/제거가 있다.
   2. 서버(`/api/office/open-memos`)가 원본 — 추가·수정·완료·숨김이 POST 로 저장되고
      응답의 목록으로 화면이 다시 그려진다.
   3. 상태 목록 항목의 ✓ 는 `hide-thread` 키로 저장돼 폰·PC 어디서든 숨는다.
   4. 서버에 못 보내면 기기(localStorage)에 남기고 '기기에만 저장됨'이라고 알린다.
*/
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { readText, readTextSettled, waitText, waitTextEquals } from "./lib/stable-text.mjs";
import { createCipheriv, pbkdf2Sync, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("../", import.meta.url));
const TEST_PASS = "memo-e2e-pass";
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png"
};

function encryptStatusFixture(payload, password = TEST_PASS) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const iter = 150000;
  const key = pbkdf2Sync(password, salt, iter, 32, "sha256");
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final(), cipher.getAuthTag()]);
  return { v: 1, alg: "AES-GCM-256", kdf: "PBKDF2-SHA256", iter, salt: salt.toString("base64"), iv: iv.toString("base64"), ct: ct.toString("base64"), generatedAt: payload.generatedAt };
}

function statusFixture() {
  return {
    generatedAt: new Date().toISOString(),
    agent: { name: "자비스", state: "가동 중" },
    agents: [{ id: "jarvis", name: "자비스", role: "비서실장", room: "ceo" }],
    rooms: [{ id: "ceo", name: "① 대표실", icon: "👔", status: "active", statusLabel: "가동 중", now: "업무 조율 중", tasks: [], logs: [], outputs: [] }],
    timeline: [],
    dashboard: {
      updatedAt: "2026-12-04 18:00", blog: {}, youtube: {}, market: {}, routines: [],
      openTasks: [
        { title: "세금 신고", note: "12월 마감", tone: "warn", status: "확인", due: "12-10" },
        { title: "정수기 필터", note: "", tone: "todo", status: "", due: "" }
      ]
    },
    selfImprovements: { updatedAt: new Date().toISOString(), meetings: [] }
  };
}

let sharedServer = null, sharedUrl = "", sharedBrowser = null;

async function startServer() {
  const envelope = JSON.stringify(encryptStatusFixture(statusFixture()));
  const server = createServer(async (req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    if (pathname === "/data/status.enc.json") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(envelope);
      return;
    }
    const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const file = normalize(join(root, relative));
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    try {
      const body = await readFile(file);
      res.writeHead(200, { "content-type": mime[extname(file)] || "application/octet-stream" });
      res.end(body);
    } catch { res.writeHead(404).end("not found"); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}

/* 서버 저장소 역할 — POST op 를 그대로 적용해 응답한다. */
function memoServer(options = {}) {
  const state = {
    items: [
      { id: "m-1", title: "장보기", memo: "우유·계란", created_at: "2026-12-04 17:00:00", updated_at: "" },
      { id: "m-2", title: "회의 준비", memo: "", created_at: "2026-12-04 17:10:00", updated_at: "" }
    ],
    hidden: ["정수기 필터|"],
    ops: [],
    failWrite: !!options.failWrite
  };
  function apply(body) {
    state.ops.push(body);
    const op = String(body.op || "");
    if (op === "add") {
      const memo = body.memo || {};
      state.items.unshift({ id: "m-" + (state.items.length + 10), title: memo.title || "", memo: memo.memo || "", created_at: "2026-12-04 18:00:00", updated_at: "" });
    } else if (op === "update") {
      state.items = state.items.map(item => item.id === body.id
        ? { ...item, title: (body.memo || {}).title || item.title, memo: (body.memo || {}).memo || "", updated_at: "2026-12-04 18:01:00" }
        : item);
    } else if (op === "done" || op === "delete") {
      state.items = state.items.filter(item => item.id !== body.id);
    } else if (op === "hide-thread") {
      if (!state.hidden.includes(body.key)) state.hidden.push(body.key);
    } else if (op === "unhide-thread") {
      state.hidden = state.hidden.filter(key => key !== body.key);
    } else if (op === "replace") {
      /* 기기에 모아 둔 목록을 올리는 경로 — 서버는 받은 목록으로 교체한다. */
      state.items = (Array.isArray(body.items) ? body.items : [])
        .filter(item => item && (item.title || item.memo))
        .map((item, index) => ({
          id: item.id || "m-rep-" + index,
          title: item.title || "",
          memo: item.memo || "",
          created_at: item.created_at || "",
          updated_at: item.updated_at || ""
        }));
      state.hidden = Array.isArray(body.hidden_threads) ? body.hidden_threads.filter(key => typeof key === "string") : [];
    }
    return { ok: true, updated_at: "2026-12-04 18:01:00", items: state.items, hidden_threads: state.hidden };
  }
  return { state, apply };
}

async function mockRoutes(page, options = {}) {
  const server = memoServer(options);
  await page.route("https://script.google.com/**", route => route.fulfill({
    status: 200, contentType: "application/javascript; charset=utf-8",
    headers: { "access-control-allow-origin": "*" },
    body: "cb({ok:true,tasks:[]});"
  }));
  await page.route("https://ai-debate-room-us.onrender.com/**", async route => {
    const req = route.request();
    const pathname = new URL(req.url()).pathname;
    const headers = { "access-control-allow-origin": "*" };
    if (pathname.endsWith("/api/office/open-memos")) {
      if (req.method() === "POST") {
        if (server.state.failWrite) {
          return route.fulfill({
            status: 503, contentType: "application/json; charset=utf-8", headers,
            body: JSON.stringify({ ok: false, error: "state_write_unavailable", message: "서버 저장이 설정되지 않았습니다." })
          });
        }
        let body = {};
        try { body = JSON.parse(req.postData() || "{}"); } catch {}
        return route.fulfill({ status: 200, contentType: "application/json; charset=utf-8", headers, body: JSON.stringify(server.apply(body)) });
      }
      if (options.failRead) {
        return route.fulfill({ status: 500, contentType: "application/json; charset=utf-8", headers, body: JSON.stringify({ ok: false }) });
      }
      return route.fulfill({
        status: 200, contentType: "application/json; charset=utf-8", headers,
        body: JSON.stringify({ ok: true, updated_at: "2026-12-04 18:00:00", items: server.state.items, hidden_threads: server.state.hidden })
      });
    }
    return route.fulfill({
      status: 200, contentType: "application/json; charset=utf-8", headers,
      body: JSON.stringify({ ok: true, pin_required: false, pin_valid: true, status_key: TEST_PASS })
    });
  });
  await page.route("https://accounts.google.com/**", route => route.fulfill({
    status: 200, contentType: "text/javascript; charset=utf-8", body: "/* gsi stubbed */"
  }));
  return server;
}

before(async () => {
  const started = await startServer();
  sharedServer = started.server;
  sharedUrl = started.url;
  sharedBrowser = await chromium.launch({ headless: true });
});

after(async () => {
  if (sharedBrowser) await sharedBrowser.close();
  if (sharedServer) await new Promise(resolve => sharedServer.close(resolve));
});

async function openPage(options = {}) {
  const context = await sharedBrowser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  const server = await mockRoutes(page, options);
  await page.goto(sharedUrl, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    sessionStorage.setItem("jabis-office-google-session", "memo-token");
    sessionStorage.setItem("jabis-office-pass", "google-session");
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
  await page.waitForFunction(() => window.__office && window.__office.loadState().mode === "live");
  await page.waitForSelector("#dash-open-tasks li");
  return { context, page, errors, server };
}

test("메모 추가·수정·완료와 상태 항목 숨김이 서버에 저장된다 (390×844)", async () => {
  const { context, page, errors, server } = await openPage();
  try {
    const listText = (pattern) => readText(page, "#dash-open-tasks", pattern);
    await page.waitForFunction(() => document.querySelectorAll("#dash-open-tasks li.memo").length === 2);
    assert.match(await listText(/장보기/), /장보기/);
    assert.match(await listText(/회의 준비/), /회의 준비/);
    assert.match(await listText(/세금 신고/), /세금 신고/, "상태 목록 항목이 보여야 합니다");
    assert.doesNotMatch(await readTextSettled(page, "#dash-open-tasks", "숨긴 항목이 없는지 확인하는 부재 단언"), /정수기 필터/, "hidden_threads 의 항목은 숨습니다");
    assert.equal(await waitTextEquals(page, "#dash-open-count", "3건"), "3건", "메모 2 + 보이는 상태 1");
    assert.match(await waitText(page, "#dash-open-sub", /메모 2건/), /메모 2건/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1), true);

    /* 추가 */
    await page.click("#dash-memo-add");
    assert.equal(await page.evaluate(() => document.getElementById("dash-memo-form").hidden), false);
    await page.fill("#dash-memo-title", "전기요금");
    await page.fill("#dash-memo-body", "12/8까지 자동이체 확인");
    await page.click("#dash-memo-save");
    await page.waitForFunction(() => /전기요금/.test(document.getElementById("dash-open-tasks").textContent));
    assert.equal(server.state.ops.at(-1).op, "add");
    assert.equal(server.state.ops.at(-1).memo.title, "전기요금");
    assert.equal(await page.evaluate(() => document.getElementById("dash-memo-form").hidden), true, "저장하면 폼을 닫습니다");
    assert.equal(await waitTextEquals(page, "#dash-open-count", "4건"), "4건");

    /* 수정 — 폼이 기존 값으로 채워진다 */
    await page.click("[data-memo-edit='m-1']");
    assert.equal(await page.inputValue("#dash-memo-title"), "장보기");
    await page.fill("#dash-memo-body", "우유·계란·빵");
    await page.click("#dash-memo-save");
    await page.waitForFunction(() => /우유·계란·빵/.test(document.getElementById("dash-open-tasks").textContent));
    assert.equal(server.state.ops.at(-1).op, "update");
    assert.equal(server.state.ops.at(-1).id, "m-1");

    /* 완료 — 목록에서 사라진다 */
    await page.click("[data-memo-done='m-2']");
    await page.waitForFunction(() => !/회의 준비/.test(document.getElementById("dash-open-tasks").textContent));
    assert.equal(server.state.ops.at(-1).op, "done");
    assert.equal(server.state.ops.at(-1).id, "m-2");

    /* 상태 항목 숨기기 — 키가 그대로 저장된다 */
    const taxRow = page.locator("#dash-open-tasks li", { hasText: "세금 신고" });
    assert.equal(await taxRow.count(), 1);
    await taxRow.locator("[data-thread-hide]").click();
    await page.waitForFunction(() => !/세금 신고/.test(document.getElementById("dash-open-tasks").textContent));
    assert.equal(server.state.ops.at(-1).op, "hide-thread");
    assert.equal(server.state.ops.at(-1).key, "세금 신고|12월 마감");
    assert.deepEqual(server.state.hidden, ["정수기 필터|", "세금 신고|12월 마감"]);

    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 1);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("서버 저장이 안 되면 기기에 남기고, 연결이 돌아오면 함께 올린다", async () => {
  const { context, page, errors, server } = await openPage({ failWrite: true });
  try {
    await page.waitForFunction(() => document.querySelectorAll("#dash-open-tasks li.memo").length === 2);
    await page.click("#dash-memo-add");
    await page.fill("#dash-memo-title", "오프라인 메모");
    await page.fill("#dash-memo-body", "지하철에서 적음");
    await page.click("#dash-memo-save");
    await page.waitForFunction(() => /오프라인 메모/.test(document.getElementById("dash-open-tasks").textContent));
    await page.waitForFunction(() => /기기에만 저장됨/.test(document.getElementById("dash-memo-note").textContent));
    const local = await page.evaluate(() => JSON.parse(localStorage.getItem("jabis-open-memos-v1") || "{}"));
    assert.equal(local.pending, true, "다음 연결 때 올릴 수 있게 pending 을 남깁니다");
    assert.ok((local.items || []).some(item => item.title === "오프라인 메모"));

    /* 연결이 돌아온 뒤 새 메모를 저장하면, 기기에만 있던 메모까지 함께 올라가야 한다.
       한 건만 반영하고 서버 응답으로 목록을 덮으면 오프라인 메모가 사라진다. */
    server.state.failWrite = false;
    await page.click("#dash-memo-add");
    await page.fill("#dash-memo-title", "연결 복구 메모");
    await page.click("#dash-memo-save");
    await page.waitForFunction(() => /연결 복구 메모/.test(document.getElementById("dash-open-tasks").textContent));
    await page.waitForFunction(() => {
      const raw = localStorage.getItem("jabis-open-memos-v1");
      return raw && JSON.parse(raw).pending === false;
    });
    const titles = server.state.items.map(item => item.title);
    assert.ok(titles.includes("오프라인 메모"), "기기에만 있던 메모가 서버로 올라가지 않았습니다: " + JSON.stringify(titles));
    assert.ok(titles.includes("연결 복구 메모"));
    /* 503 은 이 테스트가 일부러 만든 응답 — 브라우저의 리소스 실패 로그만 걸러 낸다. */
    assert.deepEqual(errors.filter(text => !/Failed to load resource/.test(text)), []);
  } finally {
    await context.close();
  }
});

test("목록을 못 받아도 기기에 있던 메모를 보여 준다", async () => {
  const { context, page, errors } = await openPage({ failRead: true });
  try {
    await page.evaluate(() => {
      localStorage.setItem("jabis-open-memos-v1", JSON.stringify({
        items: [{ id: "cached", title: "캐시 메모", memo: "서버 없이", created_at: "", updated_at: "" }],
        hidden_threads: [], pending: false, at: Date.now()
      }));
    });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForFunction(() => /캐시 메모/.test(document.getElementById("dash-open-tasks").textContent));
    assert.match(await waitText(page, "#dash-memo-note", /받지 못했|기기에만/), /받지 못했|기기에만/);
    assert.deepEqual(errors.filter(text => !/Failed to load resource/.test(text)), []);
  } finally {
    await context.close();
  }
});
