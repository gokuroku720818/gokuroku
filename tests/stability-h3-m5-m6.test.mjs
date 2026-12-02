/* H3(숨은 스테이지 이동 중 고정)·M5(작업함 읽기 레이스)·M6(에이전트 방 표기) 회귀 검사.
   세 검사 모두 잠금 해제 뒤에만 도는 코드라 최소 픽스처로 브라우저에서 직접 확인한다. */
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, pbkdf2Sync, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("../", import.meta.url));
const TEST_PASS = "test-e2e-pass";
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

function statusFixture() {  const now = new Date().toISOString();
  return {
    generatedAt: now,
    agent: { name: "자비스", state: "가동 중" },
    agents: [
      { id: "jarvis", name: "자비스", role: "비서실장", room: "ceo" },
      { id: "research", name: "리서치 비서", role: "자료조사", room: "research" },
      { id: "comms", name: "일정 비서", role: "일정·통신", room: "comms" },
      { id: "care", name: "케어 비서", role: "지원·케어", room: "lounge" },
      { id: "gemini", name: "제미나이 Pro", role: "수석 전략 고문", room: "research" },
      { id: "groq", name: "그록 120B", role: "레드팀 고문", room: "lounge" },
      { id: "claude", name: "클로드", role: "전제·리스크 고문", room: "research" },
      { id: "chatgpt", name: "챗GPT", role: "실행 정리 고문", room: "lounge" }
    ],
    rooms: [
      { id: "ceo", name: "① 대표실", icon: "👔", status: "active", statusLabel: "가동 중", now: "업무 조율 중", tasks: [], logs: [], outputs: [] },
      { id: "research", name: "② 리서치·자료조사실", icon: "📊", status: "active", statusLabel: "조사 중", now: "지표 확인", tasks: [], logs: [], outputs: [] },
      { id: "comms", name: "③ 일정·통신실", icon: "📅", status: "scheduled", statusLabel: "대기", now: "일정 점검", tasks: [], logs: [], outputs: [] },
      { id: "lounge", name: "④ 휴게실", icon: "☕", status: "standby", statusLabel: "충전", now: "휴식 중", tasks: [], logs: [], outputs: [] }
    ],
    timeline: [],
    dashboard: { updatedAt: "2026-12-03 09:13", blog: {}, youtube: {}, market: {}, openTasks: [], routines: [] },
    selfImprovements: { updatedAt: now, meetings: [] }
  };
}

const FRESH_TASKS = [
  { Id: 301, Task: "새 목록 항목", Room: "research", Status: "done", Reply: "새 답변", Result: "새 결과", CreatedAt: "2026-12-03 09:00:00", UpdatedAt: "2026-12-03 09:05:00" },
  {
    Id: 302,
    Task: "[릴레이 1단계: 서브봇→우현피클→자비스] 광주 마케팅 자료 조사",
    Room: "ceo", Status: "pending", Reply: "", Result: "",
    CreatedAt: "2026-12-03 08:00:00", UpdatedAt: "2026-12-03 08:05:00", Assignee: "서브봇"
  }
];
const STALE_TASKS = [
  { Id: 399, Task: "옛 목록 항목", Room: "research", Status: "done", Reply: "옛 답변", Result: "옛 결과", CreatedAt: "2026-12-01 09:00:00", UpdatedAt: "2026-12-01 09:05:00" }
];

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

async function mockRoutes(page, options = {}) {
  const ctl = { armSlow: false, listCount: 0, methods: [] };
  await page.route("https://script.google.com/**", async route => {
    const req = route.request();
    const u = new URL(req.url());
    const cb = u.searchParams.get("callback");
    let payload;
    let tasks = FRESH_TASKS;
    const isList = req.method() === "POST"
      ? (() => { try { return JSON.parse(req.postData() || "{}").action === "list"; } catch { return false; } })()
      : true;
    let body = {};
    if (req.method() === "POST") { try { body = JSON.parse(req.postData() || "{}"); } catch {} }
    if (isList) {
      ctl.listCount += 1;
      ctl.methods.push(req.method());
      if (ctl.armSlow) {
        /* 이 한 번의 읽기는 늦게 도착한다 — 그 사이에 새 읽기가 끝나야 한다(M5) */
        ctl.armSlow = false;
        await new Promise(resolve => setTimeout(resolve, options.slowTaskList || 1200));
        tasks = STALE_TASKS;
      }
      const authorized = req.method() === "POST" ? body.pw === TEST_PASS : u.searchParams.get("pw") === TEST_PASS;
      payload = authorized ? { ok: true, tasks, read_via: "post" } : { ok: false, error: "unauthorized" };
    } else {
      payload = body.pw === TEST_PASS ? { ok: true, id: 900 } : { ok: false, error: "unauthorized" };
    }
    const json = JSON.stringify(payload);
    if (cb) await route.fulfill({ status: 200, contentType: "application/javascript; charset=utf-8", body: `${cb}(${json});` });
    else await route.fulfill({ status: 200, contentType: "application/json; charset=utf-8", headers: { "access-control-allow-origin": "*" }, body: json });
  });
  await page.route("https://ai-debate-room-lm4j.onrender.com/**", route => {
    const pathname = new URL(route.request().url()).pathname;
    if (options.hangMarket && pathname.endsWith("/api/office/market-quotes")) {
      /* 응답도 없고 끊지도 않는 서버 — 타임아웃이 없으면 버튼이 영구 잠긴다(M-3) */
      return new Promise(() => {});
    }
    if (pathname.endsWith("/api/office/group-chat")) {
      const ndjson = [
        JSON.stringify({ type: "context", search_count: 1, obsidian_count: 0, participants: [] }),
        JSON.stringify({ type: "reply", speaker: "gemini", name: "제미나이", role: "전략 설계", emoji: "💎", model: "gemini-3.8-pro", text: "**한 줄 결론**: 이번 주는 발행 리듬을 유지하세요." }),
        JSON.stringify({ type: "done", participants: 1 })
      ].join("\n") + "\n";
      return route.fulfill({ status: 200, contentType: "application/x-ndjson; charset=utf-8", headers: { "access-control-allow-origin": "*" }, body: ndjson });
    }
    return route.fulfill({
      status: 200, contentType: "application/json; charset=utf-8", headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ ok: true, pin_required: false, pin_valid: true, gemini_model: "gemini-3.8-pro", groq_model: "openai/gpt-oss-120b (high)", status_key: TEST_PASS })
    });
  });
  await page.route("https://accounts.google.com/**", route => route.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: "/* gsi stubbed */" }));
  return ctl;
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

async function openPage(viewport, options) {
  const context = await sharedBrowser.newContext({ viewport, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); else console.log("[page]", message.text()); });
  const ctl = await mockRoutes(page, options);
  await page.goto(sharedUrl, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    sessionStorage.setItem("jabis-office-google-session", "e2e-google-token");
    sessionStorage.setItem("jabis-office-pass", "google-session");
  });
  if (options && typeof options.onBeforeReload === "function") options.onBeforeReload(ctl);
  await page.reload({ waitUntil: "networkidle" });  await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
  await page.waitForFunction(() => window.__office && window.__office.loadState().mode === "live");
  return { context, page, errors, ctl };
}

test("숨은 스테이지에서도 비서들이 자리에 앉고 '이동 중'에 고정되지 않는다 (H3)", async () => {
  const { context, page, errors } = await openPage({ width: 390, height: 844 });
  try {
    assert.equal(await page.evaluate(() => window.__office.state().every(c => c.mode !== "walk")), true,
      "잠금 해제 직후 캐릭터가 걷기 상태에 머뭅니다");
    /* 자리 배치 타이머(0.5초 + 8명×0.26초)가 끝난 뒤에도 걷기 상태가 남지 않아야 한다 */
    await page.waitForTimeout(2600);
    const states = await page.evaluate(() => window.__office.state());
    assert.equal(states.filter(c => c.mode === "walk").length, 0, `걷기 상태로 굳은 비서: ${JSON.stringify(states.filter(c => c.mode === "walk"))}`);
    assert.equal(states.filter(c => /이동 중/.test(c.bubble || "")).length, 0,
      `'이동 중' 문구가 남은 비서: ${JSON.stringify(states.map(c => c.bubble))}`);
    /* 모바일 부서 목록의 말풍선도 1초 tick으로 갱신된다 */
    await page.waitForTimeout(1200);
    const bubbles = await page.evaluate(() => Array.from(document.querySelectorAll("#mstatus .ms-bubble")).map(el => el.textContent));
    assert.ok(bubbles.every(text => !/이동 중/.test(text)), `모바일 목록에 이동 중이 남았습니다: ${JSON.stringify(bubbles)}`);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("늦게 도착한 옛 작업함 목록이 새 목록을 덮지 않는다 (M5)", async () => {
  /* 두 읽기를 거의 동시에 띄우고, 첫 읽기만 늦게(옛 목록) 도착시킨다. */
  const { context, page, errors, ctl } = await openPage({ width: 1280, height: 800 }, { slowTaskList: 1200 });
  try {
    ctl.armSlow = true;
    await page.click("#refresh-btn");
    await page.click("#refresh-btn");
    await page.click("#tasks-btn");
    await page.waitForSelector("#panel-body [data-task='301']", { timeout: 8000 });
    assert.ok(ctl.listCount >= 2, "두 번의 읽기가 떠야 레이스를 확인할 수 있습니다");
    /* 늦게 도착한 첫 응답이 화면을 되돌리지 않는지 그 응답이 도착할 때까지 지켜본다 */
    await page.waitForTimeout(1600);
    assert.equal(await page.locator("#panel-body [data-task='399']").count(), 0, "옛 목록이 새 목록을 덮었습니다");
    assert.equal(await page.locator("#panel-body [data-task='301']").count(), 1, "새 목록이 사라졌습니다");
    assert.deepEqual(errors.filter(message => !/status of 500/.test(message)), []);
  } finally {
    await context.close();
  }
});

test("작업함 읽기 경로는 새로고침해도 POST 본문을 유지한다 (M1)", async () => {
  const { context, page, errors, ctl } = await openPage({ width: 1280, height: 800 });
  try {
    await page.waitForFunction(() => sessionStorage.getItem("jabis-office-tasks-read-v1") === "post", null, { timeout: 6000 });
    const before = ctl.methods.length;
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
    await page.waitForFunction(() => window.__office && window.__office.loadState().mode === "live");
    await page.waitForTimeout(600);
    const after = ctl.methods.slice(before);
    assert.ok(after.length >= 1, "새로고침 뒤 작업함을 다시 읽지 않았습니다");
    assert.equal(after.every(method => method === "POST"), true, `새로고침 뒤 읽기 방법: ${JSON.stringify(after)}`);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("시세 서버가 응답하지 않아도 새로고침 버튼은 한도 안에 풀린다 (M3)", async () => {
  const { context, page, errors } = await openPage({ width: 1280, height: 800 }, { hangMarket: true });
  try {
    /* 잠금 해제 직후 자동 조회가 한도를 넘기면 버튼이 반드시 다시 눌리게 돌아와야 한다 */
    await page.waitForFunction(() => {
      const btn = document.getElementById("dash-market-refresh");
      return btn && !btn.disabled && /시세 새로고침/.test(btn.textContent);
    }, null, { timeout: 20000 });
    assert.match(await page.textContent("#dash-market-summary"), /시간 초과|조회/);
    await page.click("#dash-market-refresh");
    await page.waitForFunction(() => document.getElementById("dash-market-refresh").disabled, null, { timeout: 4000 });
    await page.waitForFunction(() => !document.getElementById("dash-market-refresh").disabled, null, { timeout: 20000 });
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("시작 직후 자동 열림이 사용자가 닫은 패널을 되살리지 않는다 (M7)", async () => {
  const { context, page, errors } = await openPage({ width: 1280, height: 800 });
  try {
    await page.click("#tasks-btn");
    await page.waitForSelector("#panel-body [data-task='301']");
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => document.getElementById("panel").hidden), true);
    await page.waitForTimeout(1500);
    assert.equal(await page.evaluate(() => document.getElementById("panel").hidden), true,
      "자동 열림이 방금 닫은 패널을 되살렸습니다");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("브레인 자문실은 입력창으로 질문을 보낸다 (M4·M7)", async () => {
  const { context, page, errors } = await openPage({ width: 1280, height: 800 });
  try {
    await page.click("#dash-brain-btn");
    await page.waitForSelector("#b-form #b-input");
    assert.equal(await page.locator("#b-send").count(), 1, "브레인 패널에 전송 버튼이 없습니다");
    assert.ok(await page.locator("[data-b-chip]").count() >= 1, "예시 질문 칩이 없습니다");

    await page.fill("#b-input", "이번 주 블로그 발행 계획 점검해줘");
    await page.click("#b-send");
    await page.waitForFunction(() => document.querySelectorAll("#b-thread .b-turn").length >= 1, null, { timeout: 8000 });
    /* 스트림 답변이 도착할 때까지 기다렸다가 확인한다 — 첫 턴은 질문 즉시 그려진다 */
    await page.waitForFunction(() => /발행 리듬을 유지/.test(document.getElementById("b-thread")?.textContent || ""), null, { timeout: 8000 });
    const thread = await page.textContent("#b-thread");
    assert.match(thread, /이번 주 블로그 발행 계획 점검해줘/);
    assert.match(thread, /발행 리듬을 유지/);
    assert.equal(await page.inputValue("#b-input"), "", "보낸 뒤 입력창이 비워지지 않습니다");

    /* 🧹는 한 번 더 눌러야 실행한다(M7) */
    await page.click("#b-clear-btn");
    assert.match(await page.textContent("#toast"), /한 번 더 누르면/);
    assert.equal(await page.locator("#b-thread .b-turn").count(), 1, "한 번 눌렀는데 기록이 지워졌습니다");
    await page.click("#b-clear-btn");
    await page.waitForFunction(() => /비웠습니다/.test(document.getElementById("toast").textContent));
    await page.waitForFunction(() => document.querySelectorAll("#b-thread .b-turn").length === 0);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("에이전트 방 이름은 아바타 이모지를 한 번만 쓰고 받침에 맞는 조사를 쓴다 (M6)", async () => {
  const { context, page, errors } = await openPage({ width: 1280, height: 800 });
  try {
    const subjects = await page.evaluate(() => [
      window.__office.subject("명왕서브봇"),
      window.__office.subject("우현피클"),
      window.__office.subject("자비스"),
      window.__office.subject("🕵️ 서브봇")
    ]);
    assert.deepEqual(subjects, ["이", "이", "가", "이"]);

    await page.evaluate(() => window.__office.select({ type: "groupchat", id: "groupchat" }));
    await page.click('[data-gc-tab-btn="agents"]');
    await page.waitForFunction(() => document.querySelector(".gc-shell")?.getAttribute("data-gc-tab") === "agents");
    const names = await page.evaluate(() => Array.from(document.querySelectorAll(".gc-relay-who strong")).map(el => el.textContent.trim()));
    assert.deepEqual(names, ["명왕서브봇", "우현피클", "자비스"], `릴레이 단계 이름이 달라졌습니다: ${JSON.stringify(names)}`);
    const body = await page.evaluate(() => document.querySelector(".gc-shell").textContent);
    assert.doesNotMatch(body, /명왕서브봇가|우현피클가 /, "'서브봇가'·'피클가' 조사가 남아 있습니다");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});
