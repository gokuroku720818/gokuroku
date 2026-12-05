import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { readText } from "./lib/stable-text.mjs";

/* Round 24 — 레드팀: 악의적/깨진 `Tasks` 행을 작업함 판정·정렬·모달이 어떻게 견디는가.

   고정하는 계약
   1. 시트 칸 값의 폭 없는 문자(U+200B~U+200D·U+FEFF)와 앞뒤 공백은 판정 전에 지운다 —
      `서브봇\u200b` 이 '자비스'로 분류돼 담당 필터에서 사라지면 안 된다.
   2. `taskStampMs` 는 ISO-8601 오프셋(`Z`·`+09:00`·`-0500`)을 실제 시각으로 읽고, 오프셋이
      없으면 KST 로 본다. 달력에 없는 날짜(`2026-02-31`)는 0 — `Date.UTC` 가 3월로 굴려
      '최근 결과물' 맨 앞에 앉히면 안 된다.
   3. 목록 응답의 비객체 행·Id 없는 행은 화면 상태에 들어오지 않고, 객체 칸(dict/list)은
      `[object Object]` 대신 빈 값이 된다.
   4. 모달은 행의 Id 를 **문자열 그대로** 받는다 — `Number()` 로 바꾸면 `A-12`·`007` 같은
      Id 의 행을 눌러도 아무것도 열리지 않는다.
   5. 6,000자 제목·XSS 페이로드·연타 클릭에도 390×844 화면이 깨지지 않고 스크립트가 실행되지
      않는다.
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

function constOf(name) {
  const m = app.match(new RegExp(`var ${name} = ("[^"]*"|[^;\\n]+);`));
  assert.ok(m, `${name} 상수를 찾지 못했습니다`);
  return m[1].trim();
}

function arrayOf(name) {
  const start = app.indexOf(`var ${name} = [`);
  assert.ok(start >= 0, `${name} 배열을 찾지 못했습니다`);
  const end = app.indexOf("];", start);
  return app.slice(start, end + 2);
}

const consts = [
  `var PARTNER_TAG = ${constOf("PARTNER_TAG")};`,
  `var SERVANT_TAG = ${constOf("SERVANT_TAG")};`,
  `var RELAY_ROOM = ${constOf("RELAY_ROOM")};`,
  `var OBSIDIAN_ROOM = ${constOf("OBSIDIAN_ROOM")};`,
  arrayOf("RELAY_STEPS"),
  arrayOf("LEGACY_RELAY_STEPS"),
  arrayOf("TASK_REPLY_FIELDS"),
  arrayOf("TASK_RESULT_FIELDS"),
  /* Round 39 — 표와 제거 정규식은 생성 블록 하나에 있다. */
  app.match(/\/\* @generated:status-aliases[\s\S]*?\/\* @end:status-aliases \*\//)[0],
  app.match(/var STATUS_ALIAS = \(function \(\) \{[\s\S]*?\n  \}\)\(\);/)[0],
  extractFn("statusKeyOf"),
].join("\n");

const names = [
  "cellText",
  "scalarCell",
  "taskKind",
  "isPartnerTask",
  "isServantTask",
  "isRelayTask",
  "relayMarkedStage",
  "relayStage",
  "relayStepsFor",
  "isLegacyRelay",
  "hasRelayMark",
  "relayTextBlob",
  "taskFieldText",
  "taskReplyText",
  "taskResultText",
  "taskTitle",
  "stampMs",
  "taskStampMs",
  "idNum",
  "cleanTaskRow",
  "taskOpenState",
  "relayStageParts",
];
const api = new Function(
  consts + "\n" + names.map(extractFn).join("\n") +
    "\nreturn {" + names.map(n => `${n}: ${n}`).join(", ") + "};"
)();

/* ── 1. 폭 없는 문자·비정규 담당 ─────────────────────────────────────── */

test("폭 없는 문자가 섞인 방·담당도 같은 값으로 읽는다", () => {
  assert.equal(api.cellText(" 서브봇\u200b "), "서브봇");
  assert.equal(api.cellText("\ufeffrelay"), "relay");
  assert.equal(api.cellText({ a: 1 }), "", "객체는 칸 값이 아니다");
  assert.equal(api.cellText(41), "41");

  assert.equal(api.taskKind({ Task: "x", Assignee: "서브봇\u200b" }), "servant");
  assert.equal(api.taskKind({ Task: "x", Assignee: "우현피클\u200d" }), "uwon");
  assert.equal(api.taskKind({ Task: "x", Room: "\u200brelay\u200b" }), "relay");
  assert.equal(api.taskKind({ Task: "\u200b[서브봇] 조사" }), "servant");
  assert.equal(api.taskKind({ Task: "x", Assignee: { name: "서브봇" } }), "jarvis", "객체 담당은 자비스로 떨어진다");
});

test("단계 판정도 같은 정규화를 쓴다", () => {
  assert.equal(api.relayStage({ Room: "relay\u200b", Task: "릴레이", Assignee: "서브봇\u200b" }), 3);
  assert.equal(api.relayStage({ Room: " relay ", Task: "[릴레이 3단계: 서브봇] 조사" }), 3);
  assert.equal(api.relayStage({ Room: "relay", Task: "릴레이", Status: " DONE\u200b ", Reply: "[1단계]" }), 4);
  assert.equal(api.relayStage({ Room: "relay", Task: "릴레이", Status: "done", Assignee: "자비스" }), 4);
  assert.equal(api.relayStage({ Room: "relay", Task: "릴레이", Status: "running" }), 1);
});

test("taskOpenState 도 대소문자·공백에 흔들리지 않는다", () => {
  assert.equal(api.taskOpenState({ Status: " Running " }), "running");
  assert.equal(api.taskOpenState({ Status: "done" }), "");
  assert.equal(api.taskOpenState(null), "");
});

/* ── 2. 최근 결과물 정렬 — 시간대·깨진 날짜 ─────────────────────────── */

test("taskStampMs 는 오프셋을 실제 시각으로 읽는다", () => {
  const same = [
    "2026-12-04T04:26:48Z",
    "2026-12-04T13:26:48+09:00",
    "2026-12-04T13:26:48+0900",
    "2026-12-03T23:26:48-05:00",
    "2026-12-04 13:26:48",
    "2026-12-04T13:26:48"
  ].map(s => api.taskStampMs({ CreatedAt: s }));
  assert.equal(new Set(same).size, 1, "같은 순간은 같은 키: " + JSON.stringify(same));
  assert.equal(same[0], Date.UTC(2026, 11, 4, 4, 26, 48));

  assert.ok(api.taskStampMs({ CreatedAt: "2026-12-04T23:30:00-05:00" }) >
    api.taskStampMs({ CreatedAt: "2026-12-05T10:00:00+09:00" }),
    "-05:00 23:30(12-05 13:30 KST) 이 12-05 10:00 KST 보다 늦다");
});

test("달력에 없는 날짜·빈 값·깨진 문자열은 0 이다", () => {
  for (const CreatedAt of ["2026-02-31 09:00:00", "2026-13-01T00:00:00", "2026-12-04T25:00:00",
    "2026-12-04T13:26:48+99:99", "", null, undefined, "어제",
    "2026-12-04" + "9".repeat(5000), 20261204]) {
    assert.equal(api.taskStampMs({ CreatedAt }), 0, String(CreatedAt));
  }
  /* ISO 가 아닌 모양은 Date.parse 에 맡기는 기존 호완 경로가 남아 있다(날짜만 인식). */
  assert.equal(api.taskStampMs({ CreatedAt: "2026-12-04T23:59:59Z<script>" }), 0, "뒤에 붙은 쓰레기는 통과하지 않는다");
  assert.equal(api.taskStampMs(null), 0);
  assert.equal(api.taskStampMs({ CreatedAt: "2026-12-04" }), Date.UTC(2026, 11, 4, 0, 0, 0) - 9 * 3600 * 1000);
});

test("idNum 은 숫자가 아닌 Id 에서도 comparator 를 망치지 않는다", () => {
  assert.equal(api.idNum("007"), 7);
  assert.equal(api.idNum(41), 41);
  assert.equal(api.idNum("A-12"), 0);
  assert.equal(api.idNum(""), 0);
  assert.equal(api.idNum({}), 0, "객체 Id 는 0");
});

test("최근 결과물 정렬: 오프셋·깨진 날짜·6,000자 제목이 섞여도 시각 순서다", () => {
  const rows = [
    { Id: 1, CreatedAt: "2026-12-04T23:30:00-05:00" },   // 12-05 13:30 KST
    { Id: 2, CreatedAt: "2026-12-05T10:00:00+09:00" },   // 12-05 10:00 KST
    { Id: 3, CreatedAt: "2026-02-31 09:00:00" },         // 깨진 날짜
    { Id: 4, CreatedAt: "" },                            // 빈 값
    { Id: "A-12", CreatedAt: "2026-12-04T04:26:48Z" }     // 12-04 13:26 KST
  ];
  const sorted = rows.slice().sort((a, b) => (api.taskStampMs(b) - api.taskStampMs(a)) || (api.idNum(b.Id) - api.idNum(a.Id)));
  assert.deepEqual(sorted.map(r => r.Id), [1, 2, "A-12", 4, 3], "깨진 날짜·빈 값 동률은 Id 내림차순");
});

/* ── 3. 목록 행 정리 ───────────────────────────────────────────────── */

test("cleanTaskRow 는 비객체·Id 없는 행을 버리고 칸 값을 정리한다", () => {
  for (const bad of [null, undefined, "row", 42, [1, 2], { Task: "Id 없음" }, { Id: "" }, { Id: "   " }]) {
    assert.equal(api.cleanTaskRow(bad), null, JSON.stringify(bad));
  }
  const row = api.cleanTaskRow({
    Id: 41, Task: "[서브봇] 조사", Room: " relay\u200b ", Status: " PENDING ",
    Reply: { text: "객체" }, Result: ["배열"], CreatedAt: 20261204, UpdatedAt: "2026-12-04 09:00:00",
    Assignee: "서브봇\u200b", extra: "버린다"
  });
  assert.deepEqual(row, {
    Id: "41", Task: "[서브봇] 조사", Room: "relay", Status: "pending",
    CreatedAt: "20261204", UpdatedAt: "2026-12-04 09:00:00",
    Assignee: "서브봇"
  }, "객체 칼은 키 자체를 만들지 않는다");
  assert.equal(api.taskKind(row), "relay", "Room=relay 가 담당보다 먼저다");
});


test("시트가 다른 이름으로 준 답변·결과도 살린다(Reply/Answer/Output…)", () => {
  const row = api.cleanTaskRow({ Id: "7", Task: "x", Answer: "답변 본문", Output: "결과 본문", Response: { a: 1 } });
  assert.equal(api.taskReplyText(row), "답변 본문");
  assert.equal(api.taskResultText(row), "결과 본문");
  assert.equal("Response" in row, false, "객체 칼은 본문이 되지 않는다");
});

test("applyTasksPayload 는 정리된 행만 상태에 넣는다", () => {
  assert.match(app, /var incoming = Array\.isArray\(payload\.tasks\) \? payload\.tasks : \[\];/);
  assert.match(app, /tasks = incoming\.map\(cleanTaskRow\)\.filter\(Boolean\);/);
});

/* ── 4. 모달 가드 ─────────────────────────────────────────────────── */

test("행 Id 를 Number() 로 바꾸지 않는다 — A-12·007 도 열린다", () => {
  assert.equal(/openTaskDetail\(Number\(/.test(app), false, "Id 를 숫자로 바꾸면 비정규 Id 행이 열리지 않는다");
  assert.equal(/Number\(el\.getAttribute\("data-task"\)/.test(app), false);
  /* 행을 여는 것은 Id 가 아니라 행 고유 키 하나 — 문자열 그대로 넘긴다. */
  assert.match(app, /var key = el\.getAttribute\("data-task-key"\);\n[\s\S]{0,600}openTaskDetail\(key\)/);
  assert.match(app, /openTaskDetail\(el\.getAttribute\("data-task-key"\)\)/);
});

test("결과 전문 보기(details·summary)는 카드 클릭과 겹치지 않는다", () => {
  const body = extractFn("bindTaskRows");
  assert.match(body, /closest\("button, a, summary, details, input, textarea, select, label"\)/,
    "summary·details 클릭은 모달을 열지 않는다");
});

/* ── 5. 단계별 본문 나누기 — 악의적 머리말 ─────────────────────────── */

test("relayStageParts 는 1~4단계만 나누고 이상한 머리말·거대 본문을 견딘다", () => {
  const parts = api.relayStageParts({
    Room: "relay", Task: "릴레이", Status: "done",
    Reply: "[1단계 우현]\n가\n[2단계 자비스]\n나\n[3단계 서브봇]\n다",
    Result: "[4단계 자비스]\n라"
  });
  assert.deepEqual(Object.keys(parts).sort(), ["1", "2", "3", "4"]);
  assert.equal(parts["3"], "다");
  assert.equal(parts["4"], "라");

  const odd = api.relayStageParts({ Room: "relay", Task: "릴레이", Reply: "[0단계]\n무시\n[9단계]\n무시\n[2단계]\n남는다" });
  assert.deepEqual(odd, { 2: "남는다" });

  const huge = api.relayStageParts({ Room: "relay", Task: "릴레이", Reply: "[1단계]" + "가".repeat(200000) });
  assert.ok(huge["1"].length <= 200001);
});

test("6,000자 제목·XSS 페이로드는 판정 단계에서 손대지 않는다(렌더에서 esc)", () => {
  const longTitle = "가".repeat(6000);
  assert.equal(api.taskTitle({ Task: "[서브봇] " + longTitle }), longTitle);
  const payload = "<img src=x onerror=alert(1)>";
  assert.equal(api.taskTitle({ Task: payload }), payload);
  assert.equal(api.taskKind({ Task: payload }), "jarvis");
});

/* ── 6. 모바일 390×844 실측 ───────────────────────────────────────── */

const root = fileURLToPath(new URL("../", import.meta.url));
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png"
};
const TEST_PASS = "round24-pass";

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

const HOSTILE_TASKS = [
  { Id: "A-12", Task: "[서브봇] 비정상 Id 행", Room: "research", Status: "done", Assignee: "서브봇",
    Reply: "결과 본문", Result: "결과물", CreatedAt: "2026-12-04T04:26:48Z", UpdatedAt: "2026-12-04T04:30:00Z" },
  { Id: 41, Task: "[릴레이 4단계: 자비스 최종 정리] 서부 텍사스 시각", Room: "relay", Status: "done",
    Assignee: "자비스", Reply: "[1단계 …]\n[2단계 …]\n[3단계 …]\n[4단계 …]", Result: "최종",
    CreatedAt: "2026-12-04T23:30:00-05:00", UpdatedAt: "2026-12-05T05:00:00Z" },
  { Id: 42, Task: "[릴레이 4단계: 자비스 최종 정리] 서울 시각", Room: "relay", Status: "done",
    Assignee: "자비스", Result: "옛 결과", CreatedAt: "2026-12-05T10:00:00+09:00", UpdatedAt: "2026-12-05T01:00:00Z" },
  { Id: 43, Task: "[릴레이 3단계: 서브봇 팩트체크] 제로폭 담당", Room: "relay", Status: "pending",
    Assignee: "서브봇\u200b", Reply: "[1단계 …]\n[2단계 …]", Result: "", CreatedAt: "2026-12-05 09:00:00", UpdatedAt: "2026-12-05 09:00:00" },
  { Id: 44, Task: "<img src=x onerror=window.__xss=1>", Room: "ceo", Status: "done",
    Reply: "제목 페이로드", Result: "", CreatedAt: "2026-02-31 09:00:00", UpdatedAt: "" },
  { Id: 45, Task: "긴 제목 " + "가".repeat(6000), Room: "ceo", Status: "done",
    Reply: "긴 제목 본문", Result: "", CreatedAt: "2026-12-01 09:00:00", UpdatedAt: "" },
  null, "broken-row", { Task: "Id 없는 행" }
];

test("모바일 390×844 — 악의적 작업 행이 작업함·정렬·모달을 깨뜨리지 않는다", async () => {
  const { server, url } = await startServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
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
      if (req.method() === "POST") { try { body = JSON.parse(req.postData() || "{}"); } catch {} }
      const authorized = req.method() === "POST" ? body.pw === TEST_PASS : u.searchParams.get("pw") === TEST_PASS;
      const payload = authorized
        ? (req.method() === "POST" && body.action !== "list" ? { ok: true, id: 900 } : { ok: true, tasks: HOSTILE_TASKS })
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
      sessionStorage.setItem("jabis-office-google-session", "round24-token");
      sessionStorage.setItem("jabis-office-pass", "google-session");
    });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));

    await page.click("#dash-tasks-btn");
    await page.waitForSelector("#panel-body [data-task='A-12']");

    /* 정리: 비객체 행·Id 없는 행은 그리지 않는다. */
    const rowCount = await page.locator("#panel-body [data-task]").evaluateAll(nodes => nodes.length);
    assert.equal(rowCount, 6, "정상 6행만 그려야 합니다( null·문자열·Id 없음 제외 )");
    assert.equal(await page.locator("#panel-body [data-task='undefined']").count(), 0);

    /* XSS 페이로드는 글자로만 그려진다. */
    assert.equal(await page.evaluate(() => window.__xss || 0), 0, "제목의 onerror 가 실행되면 안 됩니다");
    assert.match(await readText(page, "#panel-body", /<img src=x onerror=window\.__xss=1>/), /<img src=x onerror=window\.__xss=1>/);

    /* 6,000자 제목 행도 레이아웃을 밀지 않는다(가로 스크롤 없음). */
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `가로 넘침 ${overflow}px`);

    /* 최근 결과물 순서: -05:00 23:30 → +09:00 10:00 → Z 04:26 → 12-01 → 깨진 날짜 */
    const doneTitles = await page.locator("#panel-body .p-sec").nth(1).locator(".tr-title").allTextContents();
    const order = doneTitles.map(text => (text.includes("서부 텍사스") ? "41" : text.includes("서울 시각") ? "42"
      : text.includes("비정상 Id") ? "A-12" : text.includes("긴 제목") ? "45" : text.includes("onerror") ? "44" : text));
    assert.deepEqual(order, ["41", "42", "A-12", "45", "44"], JSON.stringify(doneTitles));

    /* 처리 중: 제로폭 담당(서브봇) 행이 서브봇으로 분류된다. */
    assert.match(await readText(page, "#panel-body", /서브봇/), /서브봇/, "제로폭 담당 행이 서브봇 배지를 받아야 합니다");

    /* 비정규 Id 행을 눌러도 상세 모달이 열린다(Number() 였다면 아무 일도 없었다). */
    await page.click("#panel-body [data-task='A-12']");
    await page.waitForSelector("#task-modal.open");
    assert.match(await readText(page, "#tm-title", /비정상 Id 행/), /비정상 Id 행/);
    assert.match(await readText(page, "#tm-meta", /#A-12/), /#A-12/);

    /* 연타 — 같은 모달이 계속 하나만 열리고 오류가 없다(모달이 열린 뒤의 진짜 클릭은 가로막힌다). */
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("task-modal").hidden === true);
    await page.evaluate(() => {
      const row = document.querySelector("#panel-body [data-task='43']");
      for (let i = 0; i < 5; i += 1) row.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    assert.equal(await page.locator("#task-modal.open").count(), 1);
    assert.match(await readText(page, "#tm-title", /제로폭 담당/), /제로폭 담당/);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("task-modal").hidden === true);

    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
