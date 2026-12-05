/* Round 28 — 레드팀: 두 기기 동시 편집(오프라인 A + 온라인 B)에서 메모를 잃지 않는가.

   고정하는 계약
   1. A 오프라인 중 B 가 추가한 메모를 A 의 `replace` 가 지우지 않는다.
   2. A 오프라인에서 완료(done)한 메모는 tombstone 으로 전달돼 다시 살아나지 않고,
      같은 사이 B 가 더 늦게 고친 메모는 B 의 것이 남는다.
   3. B 가 숨김 해제(unhide)한 항목을 A 의 옛 숨김 스냅샷이 다시 숨기지 않는다.
   4. 깨진 메모 payload(비객체·중복 id·비배열 hidden)에도 화면이 죽지 않고 정상 행만 그린다.
   5. 저장/완료 연타, 동시 401 만료에도 요청이 중복되지 않고 기기 변경이 보존된다.
   6. 2열 KPI·목록은 200건·6,000자·XSS 문자열에도 넘치지 않고 스크립트를 실행하지 않는다.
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
const TEST_PASS = "round28-conflict-pass";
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

function statusFixture(tasks = [
  { title: "세금 신고", note: "12월 마감", tone: "warn", status: "확인", due: "12-10" },
  { title: "정수기 필터", note: "", tone: "todo", status: "예정", due: "" }
]) {
  return {
    generatedAt: new Date().toISOString(),
    agent: { name: "자비스", state: "가동 중" },
    agents: [{ id: "jarvis", name: "자비스", role: "비서실장", room: "ceo" }],
    rooms: [{ id: "ceo", name: "① 대표실", icon: "👔", status: "active", statusLabel: "가동 중", now: "업무 조율 중", tasks: [], logs: [], outputs: [] }],
    timeline: [],
    dashboard: {
      updatedAt: "2026-12-04 19:40", blog: {}, youtube: {}, market: {},
      routines: [{ name: "아침 브리핑", state: "on" }, { name: "야간 정제", state: "paused" }],
      openTasks: tasks
    },
    selfImprovements: { updatedAt: new Date().toISOString(), meetings: [] }
  };
}

let sharedServer = null, sharedUrl = "", sharedBrowser = null;

async function startServer(statusPayload) {
  const envelope = JSON.stringify(encryptStatusFixture(statusPayload));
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

/* ── 서버 병합 모델 — ai-debate-room `replace` 병합 규칙을 같은 순서로 흉내 낸다. ── */
const stamp = row => String((row && (row.updated_at || row.created_at)) || "");
const hiddenStamp = (map, key) => String((map && map[key]) || "");

function mergeItems(serverItems, clientItems, deleted) {
  const tombs = new Map((deleted || []).map(row => [row.id, String(row.deleted_at || "")]));
  const merged = new Map();
  for (const item of [...serverItems, ...clientItems]) {
    const prev = merged.get(item.id);
    if (!prev || stamp(item) > stamp(prev)) merged.set(item.id, item);
  }
  const out = [];
  for (const [id, item] of merged) {
    if (tombs.has(id) && tombs.get(id) >= stamp(item)) continue;
    out.push(item);
  }
  return out.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || ""))
    || String(b.updated_at || "").localeCompare(String(a.updated_at || ""))).slice(0, 200);
}

function mergeHidden(serverHidden, serverHiddenAt, clientHidden, clientHiddenAt, unhidden) {
  const hiddenAt = {};
  for (const source of [serverHiddenAt || {}, clientHiddenAt || {}]) {
    for (const [key, value] of Object.entries(source)) {
      if (!hiddenAt[key] || String(value) > String(hiddenAt[key])) hiddenAt[key] = String(value);
    }
  }
  const unmade = new Map((unhidden || []).map(row => [row.key, String(row.unhidden_at || "")]));
  const keys = [];
  for (const key of [...serverHidden, ...clientHidden]) if (key && !keys.includes(key)) keys.push(key);
  const out = [];
  for (const key of keys) {
    const un = unmade.get(key);
    if (un !== undefined && (!hiddenAt[key] || un >= hiddenAt[key])) continue;
    out.push(key);
  }
  const keptAt = {};
  for (const key of out) if (hiddenAt[key]) keptAt[key] = hiddenAt[key];
  return { hidden: out.slice(0, 200), hidden_at: keptAt };
}

function memoServer(options = {}) {
  const state = {
    items: options.items ? options.items.map(item => ({ ...item })) : [
      { id: "m-1", title: "장보기", memo: "우유·계란", created_at: "2026-12-04 17:00:00", updated_at: "" },
      { id: "m-2", title: "회의 준비", memo: "", created_at: "2026-12-04 17:10:00", updated_at: "" }
    ],
    hidden: [...(options.hidden || [])],
    hidden_at: { ...(options.hiddenAt || {}) },
    deleted: [],
    unhidden: [],
    now: "2026-12-04 19:00:00",
    ops: [],
    failWrite: !!options.failWrite,
    authWrite: !!options.authWrite,
    brokenRead: !!options.brokenRead
  };

  function response(extra = {}) {
    return {
      ok: true, updated_at: state.now, items: state.items, hidden_threads: state.hidden,
      hidden_at: state.hidden_at, deleted: state.deleted, unhidden: state.unhidden, ...extra
    };
  }

  function apply(body) {
    state.ops.push(body);
    const op = String(body.op || "");
    if (op === "add") {
      const memo = body.memo || {};
      const id = "m-" + (state.items.length + 10) + "-" + state.ops.length;
      state.items.unshift({ id, title: memo.title || "", memo: memo.memo || "", created_at: state.now, updated_at: state.now });
      return response({ removed: id });
    }
    if (op === "update") {
      state.items = state.items.map(item => item.id === body.id
        ? { ...item, title: (body.memo || {}).title || item.title, memo: (body.memo || {}).memo || "", updated_at: state.now }
        : item);
    } else if (op === "done" || op === "delete") {
      state.items = state.items.filter(item => item.id !== body.id);
      state.deleted = state.deleted.filter(row => row.id !== body.id)
        .concat([{ id: body.id, deleted_at: state.now }]);
    } else if (op === "hide-thread") {
      if (!state.hidden.includes(body.key)) state.hidden.push(body.key);
      state.hidden_at[body.key] = state.now;
      state.unhidden = state.unhidden.filter(row => row.key !== body.key);
    } else if (op === "unhide-thread") {
      state.hidden = state.hidden.filter(key => key !== body.key);
      delete state.hidden_at[body.key];
      state.unhidden = state.unhidden.filter(row => row.key !== body.key)
        .concat([{ key: body.key, unhidden_at: state.now }]);
    } else if (op === "replace") {
      const rows = (Array.isArray(body.items) ? body.items : []).filter(item => item && typeof item === "object")
        .map((item, index) => ({
          id: String(item.id || "m-rep-" + index).slice(0, 40),
          title: String(item.title || ""), memo: String(item.memo || ""),
          created_at: String(item.created_at || ""), updated_at: String(item.updated_at || "")
        }));
      const clientHidden = Array.isArray(body.hidden_threads)
        ? body.hidden_threads.filter(key => typeof key === "string") : [];
      if (Array.isArray(body.deleted) || Array.isArray(body.unhidden)) {
        state.deleted = state.deleted.concat((body.deleted || []).filter(row => row && row.id));
        state.unhidden = state.unhidden.concat((body.unhidden || []).filter(row => row && row.key));
        state.items = mergeItems(state.items, rows, state.deleted);
        const mergedHidden = mergeHidden(state.hidden, state.hidden_at, clientHidden, body.hidden_at || {}, state.unhidden);
        state.hidden = mergedHidden.hidden;
        state.hidden_at = mergedHidden.hidden_at;
      } else {
        state.items = rows;
        state.hidden = clientHidden;
      }
    }
    return response();
  }
  return { state, apply };
}

async function mockRoutes(page, server, options = {}) {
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
        try { body = JSON.parse(req.postData() || "{}"); } catch { body = {}; }
        return route.fulfill({ status: 200, contentType: "application/json; charset=utf-8", headers, body: JSON.stringify(server.apply(body)) });
      }
      if (options.brokenRead) {
        return route.fulfill({
          status: 200, contentType: "application/json; charset=utf-8", headers,
          body: JSON.stringify({
            ok: true, updated_at: "2026-12-04 19:00:00",
            items: [
              null, "broken", 7, { title: "", memo: "" }, { id: "bad id!", title: "나쁜 id", memo: "버림" },
              { id: "m-1", title: "정상 메모", memo: "본문", created_at: "2026-12-04 17:00:00", updated_at: "" },
              { id: "m-1", title: "중복", memo: "버림", created_at: "2026-12-04 17:00:00", updated_at: "" }
            ],
            hidden_threads: "not-an-array", hidden_at: [1, 2], deleted: "bad", unhidden: { x: 1 }
          })
        });
      }
      return route.fulfill({
        status: 200, contentType: "application/json; charset=utf-8", headers,
        body: JSON.stringify({
          ok: true, updated_at: "2026-12-04 19:00:00", items: server.state.items,
          hidden_threads: server.state.hidden, hidden_at: server.state.hidden_at,
          deleted: server.state.deleted, unhidden: server.state.unhidden
        })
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
}

before(async () => {
  const started = await startServer(statusFixture());
  sharedServer = started.server;
  sharedUrl = started.url;
  sharedBrowser = await chromium.launch({ headless: true, timeout: 60000 });
});

after(async () => {
  if (sharedBrowser) await sharedBrowser.close();
  if (sharedServer) await new Promise(resolve => sharedServer.close(resolve));
});

async function openPage(options = {}) {
  const context = await sharedBrowser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  /* CI 는 여러 테스트 파일을 동시에 돌려 브라우저가 느려질 때가 있다. 기본 30초(Playwright)는
     `round28-memo-conflict` 에서 1회 타임아웃을 냈다(Round 39 관측, 재실행 통과). 화면을 두 번
     여는 대신 세션을 **첫 문서 전에** 심고 한 번만 열어, 네비게이션 대기 자체를 줄인다. */
  await context.setDefaultTimeout(60000);
  await context.addInitScript(() => {
    try {
      sessionStorage.setItem("jabis-office-google-session", "memo-token");
      sessionStorage.setItem("jabis-office-pass", "google-session");
    } catch (e) { /* about:blank 등 저장소가 없는 문서 */ }
  });
  const page = await context.newPage();
  page.setDefaultNavigationTimeout(60000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  const server = memoServer(options);
  await mockRoutes(page, server, options);
  await page.goto(sharedUrl, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
  await page.waitForFunction(() => window.__office && window.__office.loadState().mode === "live");
  if (!options.brokenRead) {
    const expected = options.expectedMemos === undefined ? 2 : options.expectedMemos;
    await page.waitForFunction(count => document.querySelectorAll("#dash-open-tasks li.memo").length === count, expected);
  }
  return { context, page, errors, server };
}

const listText = (page, pattern) => readText(page, "#dash-open-tasks", pattern);

async function addMemo(page, title, body) {
  await page.click("#dash-memo-add");
  await page.fill("#dash-memo-title", title);
  await page.fill("#dash-memo-body", body);
  await page.click("#dash-memo-save");
  await page.waitForFunction(t => new RegExp(t).test(document.getElementById("dash-open-tasks").textContent), title);
}

test("오프라인 A 복구 replace 가 그사이 B 가 추가한 메모를 지우지 않는다", async () => {
  const { context, page, errors, server } = await openPage();
  try {
    await context.setOffline(true);
    await addMemo(page, "A 오프라인", "지하철에서 적음");
    /* B(온라인)가 같은 사이 새 메모를 저장했다. */
    server.state.items.unshift({
      id: "m-b", title: "B 온라인", memo: "PC 에서 적음",
      created_at: "2027-01-01 00:00:00", updated_at: "2027-01-01 00:00:00"
    });
    await context.setOffline(false);
    await page.waitForFunction(() => /서버에 저장되어/.test(document.getElementById("dash-memo-note").textContent));
    const titles = server.state.items.map(item => item.title);
    assert.ok(titles.includes("A 오프라인") && titles.includes("B 온라인"), JSON.stringify(titles));
    assert.ok(titles.includes("장보기") && titles.includes("회의 준비"), "서버에 원래 있던 메모도 남아야 합니다");
    assert.match(await listText(page, /A 오프라인/), /A 오프라인/);
    assert.match(await listText(page, /B 온라인/), /B 온라인/);
    assert.match(await waitText(page, "#dash-open-count", /6건/), /6건/);
    assert.ok(server.state.ops.some(op => op.op === "replace" && Array.isArray(op.deleted)), "tombstone 동봉 replace");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1), true);
    assert.deepEqual(errors.filter(text => !/Failed to load resource/.test(text)), []);
  } finally {
    await context.close();
  }
});

test("오프라인에서 완료한 메모는 tombstone 으로 지워지고 B 의 새 메모는 남는다", async () => {
  const { context, page, errors, server } = await openPage();
  try {
    await context.setOffline(true);
    await page.click('[data-memo-done="m-1"]');
    await page.waitForFunction(() => !document.getElementById("dash-open-tasks").textContent.includes("장보기"));
    server.state.items.unshift({
      id: "m-b", title: "B 새 메모", memo: "",
      created_at: "2027-01-01 00:00:00", updated_at: "2027-01-01 00:00:00"
    });
    await context.setOffline(false);
    await page.waitForFunction(() => /서버에 저장되어/.test(document.getElementById("dash-memo-note").textContent));
    assert.ok(!server.state.items.some(item => item.id === "m-1"), "완료한 메모가 서버에 남았습니다");
    assert.ok(server.state.items.some(item => item.id === "m-b"), "B 의 새 메모가 사라졌습니다");
    assert.ok(server.state.deleted.some(row => row.id === "m-1"), "삭제 tombstone 이 서버에 저장돼야 합니다");
    assert.doesNotMatch(await readTextSettled(page, "#dash-open-tasks", "삭제한 메모가 목록에서 빠졌는지 보는 부재 단언"), /장보기/);
    assert.match(await listText(page, /B 새 메모/), /B 새 메모/);
    assert.deepEqual(errors.filter(text => !/Failed to load resource/.test(text)), []);
  } finally {
    await context.close();
  }
});

test("오프라인 수정은 서버의 더 늦은 수정을 덮지 않고, 서버의 옛 값은 이긴다", async () => {
  const { context, page, errors, server } = await openPage();
  try {
    /* A 오프라인 — m-2 를 고친다(기기 시각이 서버의 옛 updated_at 17:10 보다 늦다). */
    await context.setOffline(true);
    await page.click('[data-memo-edit="m-2"]');
    await page.fill("#dash-memo-body", "A 가 고침");
    await page.click("#dash-memo-save");
    await page.waitForFunction(() => document.getElementById("dash-open-tasks").textContent.includes("A 가 고침"));

    /* B 가 같은 사이 더 늦게 고쳤다 — 그 사이 m-1 도 B 가 고친 것으로 둔다. */
    server.state.items = server.state.items.map(item => item.id === "m-1"
      ? { ...item, title: "B 가 m-1 수정", updated_at: "2027-01-01 00:00:00" } : item);
    await context.setOffline(false);
    await page.waitForFunction(() => /서버에 저장되어/.test(document.getElementById("dash-memo-note").textContent));
    const byId = Object.fromEntries(server.state.items.map(item => [item.id, item]));
    assert.equal(byId["m-2"].memo, "A 가 고침", "A 의 수정이 서버 옛 값에 덮였습니다");
    assert.equal(byId["m-1"].title, "B 가 m-1 수정", "A 의 옛 사본이 B 의 늦은 수정을 덮었습니다");
    assert.match(await listText(page, /A 가 고침/), /A 가 고침/);
    assert.match(await listText(page, /B 가 m-1 수정/), /B 가 m-1 수정/);
    assert.deepEqual(errors.filter(text => !/Failed to load resource/.test(text)), []);
  } finally {
    await context.close();
  }
});

test("B 의 숨김 해제를 A 의 옛 숨김 스냅샷이 다시 숨기지 않는다", async () => {
  const { context, page, errors, server } = await openPage({
    hidden: ["정수기 필터|"],
    hiddenAt: { "정수기 필터|": "2026-12-04 17:00:00" }
  });
  try {
    /* A 는 숨김 목록을 든 채 오프라인이 된다. */
    await context.setOffline(true);
    await addMemo(page, "A 메모", "숨김과 함께 올라감");
    /* B 가 그 사이 숨김을 해제했다. */
    server.state.hidden = [];
    delete server.state.hidden_at["정수기 필터|"];
    server.state.unhidden = [{ key: "정수기 필터|", unhidden_at: "2027-01-01 00:00:00" }];
    await context.setOffline(false);
    await page.waitForFunction(() => /서버에 저장되어/.test(document.getElementById("dash-memo-note").textContent));
    assert.deepEqual(server.state.hidden, [], "A 의 옛 숨김이 B 의 해제를 덮었습니다");
    assert.ok(server.state.unhidden.some(row => row.key === "정수기 필터|"));
    assert.match(await listText(page, /A 메모/), /A 메모/);
    assert.deepEqual(errors.filter(text => !/Failed to load resource/.test(text)), []);
  } finally {
    await context.close();
  }
});

test("깨진 메모 payload 에도 화면이 죽지 않고 정상 행만 그린다", async () => {
  const { context, page, errors } = await openPage({ brokenRead: true, expectedMemos: 0 });
  try {
    await page.waitForFunction(() => document.querySelectorAll("#dash-open-tasks li.memo").length === 1);
    const text = await listText(page, /정상 메모/);
    assert.match(text, /정상 메모/);
    assert.doesNotMatch(text, /나쁜 id|중복|버림|broken/);
    assert.match(await waitText(page, "#dash-open-count", /3건/), /3건/, "정상 메모 1 + 숨기지 않은 상태 항목 2");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1), true);
    assert.deepEqual(errors.filter(text => !/Failed to load resource/.test(text)), []);
  } finally {
    await context.close();
  }
});

test("저장·완료 연타에도 요청이 중복되지 않고 메모가 하나만 생긴다", async () => {
  const { context, page, errors, server } = await openPage();
  try {
    await page.click("#dash-memo-add");
    await page.fill("#dash-memo-title", "연타 메모");
    await page.fill("#dash-memo-body", "두 번 눌러도 하나");
    await page.evaluate(() => {
      const form = document.getElementById("dash-memo-form");
      form.requestSubmit();
      form.requestSubmit();
    });
    await page.waitForFunction(() => document.getElementById("dash-open-tasks").textContent.includes("연타 메모"));
    const adds = server.state.ops.filter(op => op.op === "add");
    assert.equal(adds.length, 1, "연타로 add 요청이 중복됐습니다");
    assert.equal(server.state.items.filter(item => item.title === "연타 메모").length, 1);
    /* add 저장이 끝나기 전에 완료를 누르면 '저장 중' 가드에 걸린다 — 서버 저장 완료를 기다린다. */
    await page.waitForFunction(() => /서버에 저장되어/.test(document.getElementById("dash-memo-note").textContent));

    await page.evaluate(() => {
      const first = document.querySelector('[data-memo-done="m-1"]');
      const second = document.querySelector('[data-memo-done="m-2"]');
      first.click();
      second.click();
    });
    await page.waitForFunction(() => !document.getElementById("dash-open-tasks").textContent.includes("장보기"));
    /* 화면은 기기 저장으로 먼저 바뀌고 요청은 비동기로 도착한다 — 서버에 닿을 때까지 잠깐 기다린다. */
    let dones = [];
    for (let attempt = 0; attempt < 40; attempt += 1) {
      dones = server.state.ops.filter(op => op.op === "done");
      if (dones.length) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    await new Promise(resolve => setTimeout(resolve, 150));
    dones = server.state.ops.filter(op => op.op === "done");
    assert.equal(dones.length, 1, "연타로 done 요청이 중복됐거나 둘 다 나갔습니다");
    assert.equal(dones[0].id, "m-1");
    assert.ok(server.state.items.some(item => item.id === "m-2"), "연타 중 두 번째 변경이 사라지면 안 됩니다(다시 누를 수 있음)");
    assert.match(await waitText(page, "#toast", /저장 중|완료|저장했어요/), /저장 중|완료|저장했어요/);
    assert.deepEqual(errors.filter(text => !/Failed to load resource/.test(text)), []);
  } finally {
    await context.close();
  }
});

test("동시 401 만료에도 기기의 추가·완료가 모두 보존된다", async () => {
  const { context, page, errors, server } = await openPage({ authWrite: true });
  try {
    await addMemo(page, "만료 중 추가", "기기에 저장");
    await page.waitForFunction(() => /로그인이 만료/.test(document.getElementById("dash-memo-note").textContent));
    await page.click('[data-memo-done="m-1"]');
    await page.waitForFunction(() => !document.getElementById("dash-open-tasks").textContent.includes("장보기"));
    assert.equal(server.state.ops.length, 0, "401 응답은 저장으로 치지 않습니다");

    server.state.authWrite = false;
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await page.waitForFunction(() => /서버에 저장되어/.test(document.getElementById("dash-memo-note").textContent));
    assert.ok(server.state.items.some(item => item.title === "만료 중 추가"), "추가가 사라졌습니다");
    assert.ok(!server.state.items.some(item => item.id === "m-1"), "완료가 사라졌습니다");
    assert.ok(server.state.deleted.some(row => row.id === "m-1"));
    assert.deepEqual(errors.filter(text => !/Failed to load resource/.test(text)), []);
  } finally {
    await context.close();
  }
});

test("2열 KPI·목록은 200건·6,000자·XSS 문자열에도 넘치지 않는다", async () => {
  const many = [];
  for (let index = 0; index < 200; index += 1) {
    many.push({
      id: "m-x" + index,
      title: index === 0 ? '<img src=x onerror="window.__xss=1">' + "가".repeat(6000) : "메모 " + index + " " + "나".repeat(300),
      memo: index === 0 ? "<script>window.__xss=1</script>" + "다".repeat(6000) : "본문",
      created_at: "2026-12-04 12:00:00", updated_at: ""
    });
  }
  const { context, page, errors } = await openPage({ items: many, expectedMemos: 200 });
  try {
    assert.match(await waitText(page, "#dash-open-count", /202건/), /202건/);
    const grid = await page.evaluate(() => getComputedStyle(document.querySelector(".dash-kpis")).gridTemplateColumns.split(" ").filter(Boolean));
    assert.equal(grid.length, 2, "KPI 가 2열이 아닙니다: " + grid.join(" "));
    assert.ok(Math.abs(parseFloat(grid[0]) - parseFloat(grid[1])) <= 1, "두 KPI 열 폭이 다릅니다");
    const tiles = await page.evaluate(() => [...document.querySelectorAll(".dash-kpi")].map(el => el.getBoundingClientRect().width));
    assert.ok(tiles.every(width => width > 100), "KPI 타일이 찌그러졌습니다: " + tiles.join(","));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1), true);
    assert.equal(await page.evaluate(() => window.__xss), undefined, "XSS 문자열이 실행됐습니다");
    assert.match(await listText(page, /<img src=x/), /<img src=x/);
    assert.deepEqual(errors.filter(text => !/Failed to load resource/.test(text)), []);
  } finally {
    await context.close();
  }
});
