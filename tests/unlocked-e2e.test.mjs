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
  const plaintext = JSON.stringify(payload);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return {
    v: 1,
    alg: "AES-GCM-256",
    kdf: "PBKDF2-SHA256",
    iter,
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    ct: ct.toString("base64"),
    generatedAt: payload.generatedAt
  };
}

function buildDummyStatus() {
  const now = new Date().toISOString();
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
      { id: "research", name: "② 리서치·자료조사실", icon: "📊", status: "active", statusLabel: "조사 중", now: "시장 지표 확인", tasks: [], logs: [], outputs: [] },
      { id: "comms", name: "③ 일정·통신실", icon: "📅", status: "scheduled", statusLabel: "대기", now: "일정 점검", tasks: [], logs: [], outputs: [] },
      { id: "lounge", name: "④ 휴게실", icon: "☕", status: "standby", statusLabel: "충전", now: "휴식 중", tasks: [], logs: [], outputs: [] }
    ],
    timeline: [
      { time: "09:00", room: "research", text: "테스트 현황 점검 완료" }
    ],
    selfImprovements: {
      updatedAt: now,
      meetings: [
        {
          round: 1,
          title: "테스트 자가발전 회차",
          startedAt: now,
          finishedAt: now,
          agenda: "잠금 해제 후 UI 검증",
          participants: [{ name: "제미나이", model: "gemini-3.8-flash" }],
          summary: ["모의 현황 복호화 성공"],
          decisions: [{ what: "E2E 스모크 검증", file: "tests/unlocked-e2e.test.mjs", criteria: "콘솔 에러 0건" }],
          commits: ["0000000"],
          notes: "### 테스트 회의록\n- 정상 복호화 확인"
        }
      ]
    }
  };
}

async function startFixtureServer() {
  const envelope = JSON.stringify(encryptStatusFixture(buildDummyStatus()));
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
    } catch {
      res.writeHead(404).end("not found");
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}

async function setupMockRoutes(page) {
  const tasks = [
    {
      Id: 101,
      Task: "모의 작업함 테스트 항목",
      Room: "research",
      Status: "done",
      Reply: "테스트 확인 완료",
      Result: "결과물 본문",
      CreatedAt: "2026-12-01 09:00:00",
      UpdatedAt: "2026-12-01 09:05:00"
    }
  ];
  await page.route("https://script.google.com/**", async route => {
    const req = route.request();
    const u = new URL(req.url());
    const cb = u.searchParams.get("callback");
    const pw = u.searchParams.get("pw") || "";
    let payload;
    if (req.method() === "POST") {
      let body = {};
      try { body = JSON.parse(req.postData() || "{}"); } catch {}
      payload = body.pw === TEST_PASS ? { ok: true, id: 102 } : { ok: false, error: "unauthorized" };
    } else {
      payload = pw === TEST_PASS ? { ok: true, tasks } : { ok: false, error: "unauthorized" };
    }
    const json = JSON.stringify(payload);
    if (cb) {
      await route.fulfill({ status: 200, contentType: "application/javascript; charset=utf-8", body: `${cb}(${json});` });
    } else {
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: json
      });
    }
  });
  await page.route("https://ai-debate-room-lm4j.onrender.com/**", async route => {
    const req = route.request();
    const pathname = new URL(req.url()).pathname;
    if (pathname.endsWith("/api/office/group-chat")) {
      const ndjson = [
        JSON.stringify({ type: "context", search_count: 0, obsidian_count: 0, participants: [] }),
        ...["jarvis","research","comms","care","gemini","groq","claude","chatgpt"].map(speaker => JSON.stringify({ type: "reply", speaker, name: speaker, role: "test", emoji: "🤖", text: speaker + " 응답", model: "test-model" })),
        JSON.stringify({ type: "done", participants: 8 })
      ].join("\n") + "\n";
      await route.fulfill({
        status: 200,
        contentType: "application/x-ndjson; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: ndjson
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ ok: true, pin_required: false, pin_valid: true, gemini_model: "gemini-3.8-pro", groq_model: "openai/gpt-oss-120b (high)" })
    });
  });
}

let sharedServer = null;
let sharedUrl = "";
let sharedBrowser = null;

before(async () => {
  const started = await startFixtureServer();
  sharedServer = started.server;
  sharedUrl = started.url;
  sharedBrowser = await chromium.launch({ headless: true });
});

after(async () => {
  if (sharedBrowser) await sharedBrowser.close();
  if (sharedServer) await new Promise(resolve => sharedServer.close(resolve));
});

async function openContext(viewport = { width: 1280, height: 800 }) {
  const context = await sharedBrowser.newContext({ viewport, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await setupMockRoutes(page);
  await page.goto(sharedUrl, { waitUntil: "networkidle" });
  return { context, page, errors };
}

async function unlockPage(page) {
  await page.fill("#lock-input", TEST_PASS);
  await page.click("#lock-submit");
  await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
  await page.waitForFunction(() => window.__office && window.__office.loadState().mode === "live");
  await page.waitForSelector("#boot", { state: "detached" });
}

test("unlocked office decrypts fixture status, renders canvas, and opens panels cleanly on desktop and mobile", async () => {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    const { context, page, errors } = await openContext(viewport);
    try {
      await unlockPage(page);

      const canvasBox = await page.locator("#office").boundingBox();
      assert.ok(canvasBox && canvasBox.width > 100 && canvasBox.height > 100);

      await page.click("#selfdev-btn");
      await page.waitForSelector("#panel-body .sd-meet");
      await page.click("#tasks-btn");
      await page.waitForSelector("#panel-body [data-task='101']");
      await page.click("#debate-btn");
      await page.waitForSelector("#d-ext-toggle");

      if (viewport.width === 390) {
        await page.click("#p-close");
        const roomButtons = await page.locator("#mstatus button[data-ms='room']").count();
        assert.equal(roomButtons, 4);
        await page.click("#mstatus button[data-ms='debate']");
        await page.waitForSelector("#d-ext-toggle");
      }

      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
});

test("canvas animation loop pauses while locked and resumes after unlock", async () => {
  const { context, page, errors } = await openContext();
  try {
    const lockedStats1 = await page.evaluate(() => window.__office.stats());
    await page.waitForTimeout(150);
    const lockedStats2 = await page.evaluate(() => window.__office.stats());
    assert.equal(lockedStats1.animating, false);
    assert.equal(lockedStats2.animating, false);
    assert.equal(lockedStats1.frames, lockedStats2.frames);

    await unlockPage(page);
    await page.waitForFunction(() => {
      const s = window.__office.stats();
      return s.animating === true && s.frames > 0;
    });
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("debate panel preserves #d-ext-text focus and draft value while debate turns stream", async () => {
  const { context, page, errors } = await openContext();
  try {
    await unlockPage(page);
    await page.click("#debate-btn");
    await page.click("#d-ext-toggle");
    await page.waitForSelector("#d-ext-text");
    await page.focus("#d-ext-text");
    await page.fill("#d-ext-text", "작성 중 초안");
    await page.evaluate(() => window.__office.debate.start("포커스 보존 테스트"));
    await page.waitForFunction(() => window.__office.debate.state().turns.length >= 1, null, { timeout: 25000 });
    const state = await page.evaluate(() => ({
      activeId: document.activeElement ? document.activeElement.id : "",
      draftValue: document.getElementById("d-ext-text")?.value || ""
    }));
    assert.equal(state.activeId, "d-ext-text");
    assert.equal(state.draftValue, "작성 중 초안");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("brain panel preserves #b-pin focus and draft value while brain stream updates", async () => {
  const { context, page, errors } = await openContext();
  try {
    await unlockPage(page);
    await page.click("#brain-btn");
    await page.click("#b-cfg-btn");
    await page.waitForSelector("#b-pin");
    await page.focus("#b-pin");
    await page.fill("#b-pin", "draft-pin");
    await page.evaluate(() => {
      document.getElementById("cmd-input").value = "@브레인 테스트 질문";
      document.getElementById("cmd-form").dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    });
    await page.waitForSelector("#b-thread .b-card.groq .b-body", { timeout: 10000 });
    await page.waitForFunction(() => document.querySelectorAll("#b-thread .b-card:not(.err)").length === 8);
    const state = await page.evaluate(() => ({
      activeId: document.activeElement ? document.activeElement.id : "",
      pinValue: document.getElementById("b-pin")?.value || ""
    }));
    assert.equal(state.activeId, "b-pin");
    assert.equal(state.pinValue, "draft-pin");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("postTask failure from Apps Script shows error toast instead of false success", async () => {
  const { context, page, errors } = await openContext();
  try {
    await unlockPage(page);
    await page.route("https://script.google.com/**", async route => {
      const req = route.request();
      if (req.method() === "POST") {
        await route.fulfill({
          status: 200,
          contentType: "application/json; charset=utf-8",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify({ ok: false, error: "unauthorized" })
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ ok: true, tasks: [] })
      });
    });
    await page.fill("#cmd-input", "@피클 오늘 일정 정리해줘");
    await page.click("#cmd-send");
    await page.waitForFunction(() => {
      const el = document.getElementById("toast");
      return el && el.textContent.includes("작업함 전송 실패");
    }, null, { timeout: 5000 });
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("brain PIN and history migrate to sessionStorage and clear on lock", async () => {
  const { context, page, errors } = await openContext();
  try {
    await context.addInitScript(() => {
      if (!sessionStorage.getItem("__seeded")) {
        sessionStorage.setItem("__seeded", "1");
        localStorage.setItem("jabis-office-brain-cfg-v1", JSON.stringify({
          apiUrl: "https://ai-debate-room-lm4j.onrender.com",
          pin: "secret-pin"
        }));
        localStorage.setItem("jabis-office-brain-hist-v1", JSON.stringify([
          { id: "t1", question: "q", done: true }
        ]));
      }
    });
    await page.goto(sharedUrl, { waitUntil: "networkidle" });
    await unlockPage(page);

    const afterUnlock = await page.evaluate(() => ({
      localCfg: JSON.parse(localStorage.getItem("jabis-office-brain-cfg-v1") || "{}"),
      localHist: localStorage.getItem("jabis-office-brain-hist-v1"),
      sessionPin: sessionStorage.getItem("jabis-office-brain-pin-v1"),
      sessionHist: sessionStorage.getItem("jabis-office-brain-hist-v1")
    }));
    assert.equal("pin" in afterUnlock.localCfg, false);
    assert.equal(afterUnlock.localHist, null);
    assert.equal(afterUnlock.sessionPin, "secret-pin");
    assert.ok(afterUnlock.sessionHist && afterUnlock.sessionHist.includes("t1"));

    await Promise.all([
      page.waitForLoadState("networkidle"),
      page.click("#lock-btn")
    ]);
    await page.waitForFunction(() => document.documentElement.classList.contains("locked"));
    const afterLock = await page.evaluate(() => ({
      pass: sessionStorage.getItem("jabis-office-pass"),
      pin: sessionStorage.getItem("jabis-office-brain-pin-v1"),
      hist: sessionStorage.getItem("jabis-office-brain-hist-v1")
    }));
    assert.deepEqual(afterLock, { pass: null, pin: null, hist: null });
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("side panel closes on Escape and returns focus to the button that opened it", async () => {
  const { context, page, errors } = await openContext();
  try {
    await unlockPage(page);
    await page.click("#tasks-btn");
    await page.waitForSelector("#panel-body [data-task='101']");
    assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), "tasks-btn");

    await page.keyboard.press("Escape");
    const state = await page.evaluate(() => ({
      hidden: document.getElementById("panel").hidden,
      activeId: document.activeElement ? document.activeElement.id : ""
    }));
    assert.equal(state.hidden, true, "ESC로 패널이 닫히지 않았습니다");
    assert.equal(state.activeId, "tasks-btn", "포커스가 연 버튼으로 돌아오지 않았습니다");

    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }

  /* 모바일 바텀시트도 같은 키로 닫히고 백드롭이 함께 사라진다 */
  const mobile = await openContext({ width: 390, height: 844 });
  try {
    await unlockPage(mobile.page);
    await mobile.page.click("#tasks-btn");
    await mobile.page.waitForSelector("#panel.open #panel-body [data-task='101']");
    await mobile.page.keyboard.press("Escape");
    const state = await mobile.page.evaluate(() => ({
      open: document.getElementById("panel").classList.contains("open"),
      backdrop: document.getElementById("backdrop").hidden
    }));
    assert.equal(state.open, false, "모바일 바텀시트가 ESC로 닫히지 않았습니다");
    assert.equal(state.backdrop, true, "닫힌 뒤 백드롭이 남아 있습니다");
    assert.deepEqual(mobile.errors, []);
  } finally {
    await mobile.context.close();
  }
});

test("Escape keeps a panel open while the user is composing a non-empty draft", async () => {
  const { context, page, errors } = await openContext();
  try {
    await unlockPage(page);
    await page.click("#debate-btn");
    await page.click("#d-ext-toggle");
    await page.waitForSelector("#d-ext-text");
    await page.focus("#d-ext-text");
    await page.fill("#d-ext-text", "작성 중 초안");

    await page.keyboard.press("Escape");
    const state = await page.evaluate(() => ({
      hidden: document.getElementById("panel").hidden,
      activeId: document.activeElement ? document.activeElement.id : "",
      draft: document.getElementById("d-ext-text")?.value || ""
    }));
    assert.equal(state.hidden, false, "입력 중인 초안이 있는데 ESC가 패널을 닫았습니다");
    assert.equal(state.activeId, "d-ext-text");
    assert.equal(state.draft, "작성 중 초안");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("tasks panel keeps the last success time and reports a stalled connection after two failures", async () => {
  const { context, page, errors } = await openContext();
  try {
    await unlockPage(page);
    await page.click("#tasks-btn");
    await page.waitForSelector("#panel-body [data-task='101']");
    const first = await page.textContent("#tasks-foot");
    assert.match(first, /작업함 1건 · \d{2}:\d{2} 갱신$/);

    const failHandler = route => route.fulfill({
      status: 500,
      contentType: "application/json; charset=utf-8",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ ok: false })
    });
    await page.route("https://script.google.com/**", failHandler);
    await page.click("#refresh-btn");
    await page.waitForTimeout(400);
    await page.click("#refresh-btn");
    await page.waitForFunction(() => /기준 · 연결 지연/.test(document.getElementById("tasks-foot").textContent), null, { timeout: 5000 });
    const stalled = await page.textContent("#tasks-foot");
    assert.match(stalled, /작업함 1건 · \d{2}:\d{2} 기준 · 연결 지연$/);
    assert.match(await page.textContent("#panel-body .p-state"), /작업함 연결 지연/);

    await page.unroute("https://script.google.com/**", failHandler);
    await page.click("#refresh-btn");
    await page.waitForFunction(() => /작업함 연결됨/.test(document.querySelector("#panel-body .p-state").textContent), null, { timeout: 5000 });
    assert.match(await page.textContent("#tasks-foot"), /작업함 1건 · \d{2}:\d{2} 갱신$/);
    /* 500 응답은 이 테스트가 일부러 주입한 실패라 콘솔 오류에서 제외한다. */
    assert.deepEqual(errors.filter(message => !/status of 500/.test(message)), []);
  } finally {
    await context.close();
  }
});
