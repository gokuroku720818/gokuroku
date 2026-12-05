/* Round 27 — 오프라인·로그인 만료에서 메모를 잃지 않고 다시 올리는지 (390×844).

   고정하는 계약
   1. 오프라인이면 기다리지 않고 기기에 먼저 저장하고, 연결이 돌아오면 사람 손 없이 `replace` 로 올린다.
   2. 로그인이 만료(401)되면 '로그인이 만료' 라고 알리고, 다시 연결되면 기기 메모를 함께 올린다.
   3. 올리기(replace)가 실패해도 기기에 있던 메모를 서버 응답으로 덮어 지우지 않는다.
   4. 안내 줄을 누르면 지금 다시 동기화를 시도한다.
*/
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { readText, waitText, waitTextEquals } from "./lib/stable-text.mjs";
import { createCipheriv, pbkdf2Sync, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("../", import.meta.url));
const TEST_PASS = "memo-resync-pass";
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
      updatedAt: "2026-12-04 19:40", blog: {}, youtube: {}, market: {}, routines: [],
      openTasks: [{ title: "세금 신고", note: "12월 마감", tone: "warn", status: "확인", due: "12-10" }]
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

/* 서버 저장소 — POST op 를 그대로 적용한다. failWrite/authWrite 로 실패 경로를 만든다. */
function memoServer(options = {}) {
  const state = {
    items: [
      { id: "m-1", title: "장보기", memo: "우유·계란", created_at: "2026-12-04 17:00:00", updated_at: "" },
      { id: "m-2", title: "회의 준비", memo: "", created_at: "2026-12-04 17:10:00", updated_at: "" }
    ],
    hidden: [],
    ops: [],
    failWrite: !!options.failWrite,
    authWrite: !!options.authWrite
  };
  function apply(body) {
    state.ops.push(body);
    const op = String(body.op || "");
    if (op === "add") {
      const memo = body.memo || {};
      const id = "m-" + (state.items.length + 10);
      state.items.unshift({ id, title: memo.title || "", memo: memo.memo || "", created_at: "2026-12-04 19:00:00", updated_at: "" });
      return { ok: true, removed: id, updated_at: "2026-12-04 19:00:00", items: state.items, hidden_threads: state.hidden };
    }
    if (op === "update") {
      state.items = state.items.map(item => item.id === body.id
        ? { ...item, title: (body.memo || {}).title || item.title, memo: (body.memo || {}).memo || "", updated_at: "2026-12-04 19:01:00" }
        : item);
    } else if (op === "done" || op === "delete") {
      state.items = state.items.filter(item => item.id !== body.id);
    } else if (op === "hide-thread") {
      if (!state.hidden.includes(body.key)) state.hidden.push(body.key);
    } else if (op === "unhide-thread") {
      state.hidden = state.hidden.filter(key => key !== body.key);
    } else if (op === "replace") {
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
    return { ok: true, updated_at: "2026-12-04 19:01:00", items: state.items, hidden_threads: state.hidden };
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
        if (server.state.authWrite) {
          return route.fulfill({
            status: 401, contentType: "application/json; charset=utf-8", headers,
            body: JSON.stringify({ ok: false, error: "pin_required", message: "오피스 세션이 필요합니다." })
          });
        }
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
      return route.fulfill({
        status: 200, contentType: "application/json; charset=utf-8", headers,
        body: JSON.stringify({ ok: true, updated_at: "2026-12-04 19:00:00", items: server.state.items, hidden_threads: server.state.hidden })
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
  await page.waitForFunction(() => document.querySelectorAll("#dash-open-tasks li.memo").length === 2);
  return { context, page, errors, server };
}

const noteText = page => readText(page, "#dash-memo-note");

async function addMemo(page, title, body) {
  await page.click("#dash-memo-add");
  await page.fill("#dash-memo-title", title);
  await page.fill("#dash-memo-body", body);
  await page.click("#dash-memo-save");
  await page.waitForFunction(t => new RegExp(t).test(document.getElementById("dash-open-tasks").textContent), title);
}

test("오프라인 메모는 연결이 돌아오면 자동으로 replace 로 올라간다", async () => {
  const { context, page, errors, server } = await openPage();
  try {
    await context.setOffline(true);
    await addMemo(page, "지하철 메모", "오프라인에서 적음");
    await page.waitForFunction(() => /오프라인/.test(document.getElementById("dash-memo-note").textContent));
    const local = await page.evaluate(() => JSON.parse(localStorage.getItem("jabis-open-memos-v1") || "{}"));
    assert.equal(local.pending, true);
    assert.ok((local.items || []).some(item => item.title === "지하철 메모"));
    assert.equal(server.state.ops.length, 0, "오프라인에서는 요청을 보내지 않습니다");

    await context.setOffline(false);
    await page.waitForFunction(() => /서버에 저장되어/.test(document.getElementById("dash-memo-note").textContent));
    const titles = server.state.items.map(item => item.title);
    assert.ok(titles.includes("지하철 메모"), "연결 복구 뒤 replace 로 올라가야 합니다: " + JSON.stringify(titles));
    assert.ok(titles.includes("장보기"), "서버에 있던 메모도 함께 남아야 합니다");
    assert.ok(server.state.ops.some(op => op.op === "replace"), "replace 경로를 써야 합니다");
    assert.match(await waitText(page, "#dash-open-tasks", /지하철 메모/), /지하철 메모/);
    assert.match(await waitText(page, "#dash-open-count", /4건/), /4건/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1), true);
    assert.deepEqual(errors.filter(text => !/Failed to load resource/.test(text)), []);
  } finally {
    await context.close();
  }
});

test("로그인이 만료되면 기기에 저장하고, 다시 연결되면 함께 올린다", async () => {
  const { context, page, errors, server } = await openPage({ authWrite: true });
  try {
    await addMemo(page, "만료 중 메모", "다시 로그인하면 올라감");
    await page.waitForFunction(() => /로그인이 만료/.test(document.getElementById("dash-memo-note").textContent));
    assert.match(await waitText(page, "#toast", /로그인이 만료됐어요/), /로그인이 만료됐어요/);
    const local = await page.evaluate(() => JSON.parse(localStorage.getItem("jabis-open-memos-v1") || "{}"));
    assert.equal(local.pending, true);
    assert.equal(server.state.ops.length, 0, "401 응답은 저장으로 치지 않습니다");

    /* 로그인이 돌아온 상황 — 연결 이벤트가 다시 동기화를 부른다. */
    server.state.authWrite = false;
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await page.waitForFunction(() => /서버에 저장되어/.test(document.getElementById("dash-memo-note").textContent));
    assert.ok(server.state.items.some(item => item.title === "만료 중 메모"));
    assert.ok(server.state.ops.some(op => op.op === "replace"));
    assert.deepEqual(errors.filter(text => !/Failed to load resource/.test(text)), []);
  } finally {
    await context.close();
  }
});

test("replace 가 실패해도 기기에 있던 메모를 덮어 지우지 않는다", async () => {
  const { context, page, errors, server } = await openPage();
  try {
    await context.setOffline(true);
    await addMemo(page, "오프라인 보존", "사라지면 안 됨");
    server.state.failWrite = true;
    await context.setOffline(false);
    await page.waitForFunction(() => /기기에만 저장됨/.test(document.getElementById("dash-memo-note").textContent));

    const local = await page.evaluate(() => JSON.parse(localStorage.getItem("jabis-open-memos-v1") || "{}"));
    assert.equal(local.pending, true, "실패하면 pending 이 남아야 합니다");
    assert.ok((local.items || []).some(item => item.title === "오프라인 보존"), "서버 응답으로 기기 메모를 덮으면 안 됩니다");
    assert.ok(!server.state.items.some(item => item.title === "오프라인 보존"), "이 시점 서버에는 아직 없습니다");
    assert.match(await waitText(page, "#dash-open-tasks", /오프라인 보존/), /오프라인 보존/, "화면에도 남아 있어야 합니다");

    server.state.failWrite = false;
    await page.click("#dash-memo-note");
    await page.waitForFunction(() => /서버에 저장되어/.test(document.getElementById("dash-memo-note").textContent));
    assert.ok(server.state.items.some(item => item.title === "오프라인 보존"));
    assert.deepEqual(errors.filter(text => !/Failed to load resource/.test(text)), []);
  } finally {
    await context.close();
  }
});
