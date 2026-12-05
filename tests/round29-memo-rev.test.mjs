/* Round 29 — 서버 발급 리비전(rev)으로 두 기기 시계 오차에서도 메모 병합이 정확한가.

   고정하는 계약
   1. 기기 시계가 뒤처져(2020년) 있어도, 서버가 그사이 안 고쳤으면 오프라인 수정이 이긴다.
   2. 기기 시계가 앞서(2031년) 있어도 서버가 안 고쳤으면 수정이 이기고, 기록 시각은 서버 시각으로 자른다.
   3. 같은 초 동률에서도 서버 리비전이 같으면 기기 수정이 이긴다(옛 값이 이기지 않는다).
   4. 서버가 그 사이 더 고쳤으면(서버 rev > 기기 rev) 기기 시계가 앞서도 서버 값이 남는다.
   5. 서버에서 지운 메모를 옛 기기 사본(앞선 시계)이 되살리지 못한다.
   6. 새로 숨김(hidden_rev=0)은 시계가 뒤처져도 이미 있던 숨김 해제를 이긴다.
   7. replace payload 에 항목별 rev·hidden_rev 가 실려 서버가 번호로 판정한다.
*/
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, pbkdf2Sync, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { readText } from "./lib/stable-text.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const TEST_PASS = "round29-rev-pass";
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

/* ── 서버 모델 — Round 29 백엔드의 rev 병합 규칙을 같은 순서로 흉내 낸다. ── */
function kstNow() {
  const iso = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString();
  return iso.slice(0, 10) + " " + iso.slice(11, 19);
}
const stampOf = row => String((row && (row.updated_at || row.created_at)) || "");
const clampStamp = value => {
  const text = String(value || "");
  return /^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}$/.test(text) && text <= kstNow() ? text : kstNow();
};
const same = (a, b) => String(a.title) === String(b.title) && String(a.memo) === String(b.memo);

function memoServer(options = {}) {
  const state = {
    items: (options.items || [
      { id: "m-1", title: "장보기", memo: "우유·계란", created_at: "2026-12-04 17:00:00", updated_at: "2026-12-04 17:00:00", rev: 7 },
      { id: "m-2", title: "회의 준비", memo: "", created_at: "2026-12-04 17:10:00", updated_at: "2026-12-04 17:10:00", rev: 7 }
    ]).map(item => ({ ...item })),
    hidden: [...(options.hidden || [])],
    hiddenAt: { ...(options.hiddenAt || {}) },
    hiddenRev: { ...(options.hiddenRev || {}) },
    deleted: [...(options.deleted || [])],
    unhidden: [...(options.unhidden || [])],
    rev: options.rev || 7,
    ops: []
  };

  function response(extra = {}) {
    return {
      ok: true, updated_at: kstNow(), rev: state.rev, items: state.items,
      hidden_threads: state.hidden, hidden_at: state.hiddenAt, hidden_rev: state.hiddenRev,
      deleted: state.deleted, unhidden: state.unhidden, ...extra
    };
  }

  function apply(body) {
    state.ops.push(body);
    const op = String(body.op || "");
    if (op === "add") {
      const memo = body.memo || {};
      const id = "m-" + (state.items.length + 10) + "-" + state.ops.length;
      state.rev += 1;
      state.items.unshift({ id, title: memo.title || "", memo: memo.memo || "", created_at: kstNow(), updated_at: kstNow(), rev: state.rev });
      return response({ removed: id });
    }
    if (op === "update") {
      state.rev += 1;
      state.items = state.items.map(item => item.id === body.id
        ? { ...item, title: (body.memo || {}).title || item.title, memo: (body.memo || {}).memo || "", updated_at: kstNow(), rev: state.rev }
        : item);
    } else if (op === "done" || op === "delete") {
      state.items = state.items.filter(item => item.id !== body.id);
      state.rev += 1;
      state.deleted = state.deleted.filter(row => row.id !== body.id)
        .concat([{ id: body.id, deleted_at: kstNow(), rev: state.rev }]);
    } else if (op === "hide-thread") {
      if (!state.hidden.includes(body.key)) state.hidden.push(body.key);
      state.rev += 1;
      state.hiddenAt[body.key] = kstNow();
      state.hiddenRev[body.key] = state.rev;
      state.unhidden = state.unhidden.filter(row => row.key !== body.key);
    } else if (op === "unhide-thread") {
      state.hidden = state.hidden.filter(key => key !== body.key);
      delete state.hiddenAt[body.key];
      delete state.hiddenRev[body.key];
      state.rev += 1;
      state.unhidden = state.unhidden.filter(row => row.key !== body.key)
        .concat([{ key: body.key, unhidden_at: kstNow(), rev: state.rev }]);
    } else if (op === "replace") {
      const rows = (Array.isArray(body.items) ? body.items : []).filter(item => item && typeof item === "object")
        .map((item, index) => ({
          id: String(item.id || "m-rep-" + index).slice(0, 40),
          title: String(item.title || ""), memo: String(item.memo || ""),
          created_at: String(item.created_at || ""), updated_at: String(item.updated_at || ""),
          rev: Number(item.rev) > 0 ? Number(item.rev) : 0
        }));
      const clientHidden = Array.isArray(body.hidden_threads)
        ? body.hidden_threads.filter(key => typeof key === "string") : [];
      const clientHiddenRev = body.hidden_rev && typeof body.hidden_rev === "object" ? body.hidden_rev : {};
      state.deleted = state.deleted.concat((body.deleted || []).filter(row => row && row.id));
      state.unhidden = state.unhidden.concat((body.unhidden || []).filter(row => row && row.key));

      // 삭제 표식 — 기기가 본 rev 가 서버 항목 rev 이상일 때만 지운다.
      for (const tomb of (body.deleted || [])) {
        const item = state.items.find(row => row.id === tomb.id);
        if (!item) continue;
        const base = Number(tomb.rev) || 0;
        const wins = base > 0 ? base >= item.rev : String(tomb.deleted_at || "") > stampOf(item);
        if (wins) {
          state.items = state.items.filter(row => row.id !== tomb.id);
          state.rev += 1;
          state.deleted.push({ id: tomb.id, deleted_at: clampStamp(tomb.deleted_at), rev: state.rev });
        }
      }
      // 항목 — rev 로만 승자를 가른다.
      const tombs = new Map(state.deleted.map(row => [row.id, row]));
      for (const row of rows) {
        const server = state.items.find(item => item.id === row.id);
        if (!server) {
          const tomb = tombs.get(row.id);
          if (tomb && (Number(row.rev) || 0) < (Number(tomb.rev) || 0)) continue;
          state.rev += 1;
          state.items.push({ ...row, updated_at: clampStamp(row.updated_at), rev: state.rev });
          continue;
        }
        if (same(server, row)) continue;
        const base = Number(row.rev) || 0;
        const wins = base > 0 ? base >= server.rev : row.updated_at > stampOf(server);
        if (wins) {
          state.rev += 1;
          state.items = state.items.map(item => item.id === row.id
            ? { ...item, title: row.title, memo: row.memo, updated_at: clampStamp(row.updated_at), rev: state.rev } : item);
        }
      }
      // 숨김 — hidden_rev 0 은 새 숨김, 양수는 기기가 본 서버 리비전.
      for (const key of clientHidden) {
        if (state.hidden.includes(key)) continue;
        const claim = Object.prototype.hasOwnProperty.call(clientHiddenRev, key) ? Number(clientHiddenRev[key]) : null;
        const tomb = [...state.unhidden].reverse().find(row => row.key === key);
        let wins = true;
        if (claim === null) wins = !tomb || String(tomb.unhidden_at || "") < String(body.hidden_at?.[key] || "");
        else if (claim > 0) wins = !tomb || (Number(tomb.rev) || 0) <= claim;
        if (!wins) continue;
        state.rev += 1;
        state.hidden.push(key);
        state.hiddenAt[key] = clampStamp(body.hidden_at?.[key]);
        state.hiddenRev[key] = state.rev;
        state.unhidden = state.unhidden.filter(row => row.key !== key);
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
        let body = {};
        try { body = JSON.parse(req.postData() || "{}"); } catch { body = {}; }
        return route.fulfill({ status: 200, contentType: "application/json; charset=utf-8", headers, body: JSON.stringify(server.apply(body)) });
      }
      return route.fulfill({
        status: 200, contentType: "application/json; charset=utf-8", headers,
        body: JSON.stringify({
          ok: true, updated_at: kstNow(), rev: server.state.rev, items: server.state.items,
          hidden_threads: server.state.hidden, hidden_at: server.state.hiddenAt, hidden_rev: server.state.hiddenRev,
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
  sharedBrowser = await chromium.launch({ headless: true });
});

after(async () => {
  if (sharedBrowser) await sharedBrowser.close();
  if (sharedServer) await new Promise(resolve => sharedServer.close(resolve));
});

async function openPage(options = {}) {
  const context = await sharedBrowser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  if (options.clock) {
    const offset = new Date(options.clock).getTime() - Date.now();
    await context.addInitScript(({ shift }) => {
      const real = Date.now.bind(Date);
      Date.now = () => real() + shift;
    }, { shift: offset });
  }
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  const server = memoServer(options);
  await mockRoutes(page, server, options);
  await page.goto(sharedUrl, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    sessionStorage.setItem("jabis-office-google-session", "rev-token");
    sessionStorage.setItem("jabis-office-pass", "google-session");
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
  await page.waitForFunction(() => window.__office && window.__office.loadState().mode === "live");
  await page.waitForFunction(() => document.querySelectorAll("#dash-open-tasks li.memo").length >= 2);
  return { context, page, errors, server };
}

const listText = page => readText(page, "#dash-open-tasks");
const noteText = page => readText(page, "#dash-memo-note");
const waitSaved = page => page.waitForFunction(() => /서버에 저장되어/.test(document.getElementById("dash-memo-note").textContent));

async function editMemo(page, id, title, body) {
  await page.click('[data-memo-edit="' + id + '"]');
  await page.fill("#dash-memo-title", title);
  await page.fill("#dash-memo-body", body);
  await page.click("#dash-memo-save");
  await page.waitForFunction(t => document.getElementById("dash-open-tasks").textContent.includes(t), title);
}

test("뒤처진 시계(2020)의 오프라인 수정도 서버가 안 고쳤으면 이긴다", async () => {
  const { context, page, errors, server } = await openPage({ clock: "2020-01-01T00:00:00+09:00" });
  try {
    await context.setOffline(true);
    await editMemo(page, "m-1", "2020 시계 수정", "지하철");
    await context.setOffline(false);
    await waitSaved(page);
    const item = server.state.items.find(row => row.id === "m-1");
    assert.equal(item.title, "2020 시계 수정", "뒤처진 시계 때문에 새 수정이 묻혔습니다");
    assert.equal(item.rev, 8, "새 수정에는 다음 리비전(8)이 발급돼야 합니다");
    assert.match(item.updated_at, /^2020-/, "뒤처진 시계 값은 임의로 앞당기지 않습니다");
    assert.equal(server.state.rev, 8);
    assert.match(await listText(page), /2020 시계 수정/);
    assert.deepEqual(errors.filter(text => !/Failed to load resource/.test(text)), []);
  } finally {
    await context.close();
  }
});

test("앞선 시계(2031)의 수정은 이기되 기록 시각은 서버 시각으로 자른다", async () => {
  const { context, page, errors, server } = await openPage({ clock: "2031-01-01T00:00:00+09:00" });
  try {
    await context.setOffline(true);
    await editMemo(page, "m-2", "2031 시계 수정", "PC");
    await context.setOffline(false);
    await waitSaved(page);
    const item = server.state.items.find(row => row.id === "m-2");
    assert.equal(item.title, "2031 시계 수정");
    assert.equal(item.rev, 8);
    assert.ok(!String(item.updated_at).startsWith("2031"), "앞선 시계가 기록을 미래로 밀었습니다: " + item.updated_at);
    const sent = server.state.ops.find(op => op.op === "replace");
    assert.equal(sent.items.find(row => row.id === "m-2").rev, 7, "기기는 마지막으로 본 서버 rev 를 보내야 합니다");
  } finally {
    await context.close();
  }
});

test("같은 초 동률에서도 서버 rev 가 같으면 기기 수정이 이긴다", async () => {
  const { context, page, errors, server } = await openPage({ clock: "2026-12-04T17:00:00+09:00" });
  try {
    await context.setOffline(true);
    await editMemo(page, "m-1", "같은 초 기기", "동률");
    /* 서버 항목도 같은 초(17:00:00)에 고쳐진 상태로 둔다 — 표기만으로는 가를 수 없다. */
    server.state.items = server.state.items.map(item => item.id === "m-1" ? { ...item, updated_at: "2026-12-04 17:00:00" } : item);
    await context.setOffline(false);
    await waitSaved(page);
    const item = server.state.items.find(row => row.id === "m-1");
    assert.equal(item.title, "같은 초 기기", "같은 초라서 옛 서버 값이 이겼습니다");
    assert.equal(item.rev, 8);
  } finally {
    await context.close();
  }
});

test("서버가 그 사이 더 고쳤으면 앞선 시계의 옛 사본도 서버 값을 못 덮는다", async () => {
  const { context, page, errors, server } = await openPage({ clock: "2031-01-01T00:00:00+09:00" });
  try {
    /* A 가 읽은 뒤 B 가 서버에서 더 고쳤다(rev 8). */
    server.state.rev = 8;
    server.state.items = server.state.items.map(item => item.id === "m-1"
      ? { ...item, title: "B 가 늦게 고침", updated_at: "2026-12-04 18:00:00", rev: 8 } : item);
    await context.setOffline(true);
    await editMemo(page, "m-1", "2031 옛 사본", "덮으면 안 됨");
    await context.setOffline(false);
    await waitSaved(page);
    const item = server.state.items.find(row => row.id === "m-1");
    assert.equal(item.title, "B 가 늦게 고침", "앞선 시계의 옛 사본이 B 의 수정을 덮었습니다");
    assert.equal(item.rev, 8);
  } finally {
    await context.close();
  }
});

test("서버에서 지운 메모를 옛 기기 사본이 되살리지 못한다", async () => {
  const { context, page, errors, server } = await openPage({ clock: "2031-01-01T00:00:00+09:00" });
  try {
    server.state.rev = 8;
    server.state.items = server.state.items.filter(item => item.id !== "m-1");
    server.state.deleted = [{ id: "m-1", deleted_at: "2026-12-04 18:00:00", rev: 8 }];
    await context.setOffline(true);
    /* A 는 아직 m-1 을 들고 있다 — 다른 메모를 고쳐 replace 가 나가게 한다. */
    await editMemo(page, "m-2", "A 수정", "본문");
    await context.setOffline(false);
    await waitSaved(page);
    assert.ok(!server.state.items.some(item => item.id === "m-1"), "지운 메모가 앞선 시계 사본으로 되살아났습니다");
    assert.match(await listText(page), /A 수정/);
  } finally {
    await context.close();
  }
});

test("뒤처진 시계에서 새로 숨김도 이미 있던 숨김 해제를 이긴다", async () => {
  const { context, page, errors, server } = await openPage({
    clock: "2020-01-01T00:00:00+09:00",
    hidden: [], hiddenAt: {},
    unhidden: [{ key: "정수기 필터|", unhidden_at: "2026-12-04 18:00:00", rev: 8 }],
    rev: 8
  });
  try {
    await context.setOffline(true);
    await page.click('[data-thread-hide="정수기 필터|"]');
    await page.waitForFunction(() => !document.getElementById("dash-open-tasks").textContent.includes("정수기 필터"));
    await context.setOffline(false);
    await waitSaved(page);
    assert.ok(server.state.hidden.includes("정수기 필터|"), "새 숨김이 옛 해제에 묻혔습니다");
    assert.equal(server.state.unhidden.length, 0);
    assert.equal(server.state.hiddenRev["정수기 필터|"], 9);
  } finally {
    await context.close();
  }
});

test("replace payload 에 항목 rev·hidden_rev 가 실린다", async () => {
  const { context, page, errors, server } = await openPage({ clock: "2020-01-01T00:00:00+09:00" });
  try {
    await context.setOffline(true);
    await editMemo(page, "m-1", "rev 실림", "본문");
    await context.setOffline(false);
    await waitSaved(page);
    const sent = server.state.ops.filter(op => op.op === "replace").pop();
    assert.ok(sent, "replace 요청이 없습니다");
    assert.ok(Array.isArray(sent.items));
    assert.ok(sent.items.every(row => Object.prototype.hasOwnProperty.call(row, "rev")), "항목 rev 누락");
    assert.equal(sent.items.find(row => row.id === "m-1").rev, 7);
    assert.ok(sent.hidden_rev && typeof sent.hidden_rev === "object", "hidden_rev 누락");
    assert.deepEqual(errors.filter(text => !/Failed to load resource/.test(text)), []);
  } finally {
    await context.close();
  }
});
