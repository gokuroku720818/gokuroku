import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* Round 20 — 레드팀: 릴레이 4단계 배지·아코디언 파싱 + taskPostRoom 연타.

   1. 단계는 Task **접두사**에서만 읽는다. 본문(주제)에 '릴레이 4단계'가 들어갔다고
      4단계 담당(자비스)으로 표시되면 바통이 엉뚱한 사람에게 붙는다.
   2. `[n단계]` 표기가 없으면 Assignee 로 추정하고, 부분 표기·옛 3단계 형식도 깨지지 않는다.
   3. 같은 지시의 연타(더블 클릭)는 시트에 같은 행을 두 개 만들지 않는다.
   4. 빈 입력·공백만 입력은 POST 자체를 보내지 않는다. XSS 페이로드는 원문 그대로 전송되고
      (렌더는 esc 가 맡는다) 전송 계층에서 실행되지 않는다. */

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
  const m = app.match(new RegExp(`var ${name} = ("[^"]*"|[^;]+);`));
  assert.ok(m, `${name} 상수를 찾지 못했습니다`);
  return m[1].trim();
}

/* 배열 상수는 여러 줄 — 첫 `];` 까지를 그대로 옮긴다. */
function arrayOf(name) {
  const start = app.indexOf(`var ${name} = [`);
  assert.ok(start >= 0, `${name} 배열을 찾지 못했습니다`);
  const end = app.indexOf("];", start);
  assert.ok(end > start, `${name} 배열이 닫히지 않았습니다`);
  return app.slice(start, end + 2);
}

const consts = [
  `var PARTNER_TAG = ${constOf("PARTNER_TAG")};`,
  `var SERVANT_TAG = ${constOf("SERVANT_TAG")};`,
  `var RELAY_PREFIX = ${constOf("RELAY_PREFIX")};`,
  `var RELAY_ROOM = ${constOf("RELAY_ROOM")};`,
  `var OBSIDIAN_ROOM = ${constOf("OBSIDIAN_ROOM")};`,
  `var TASK_SEND_GUARD_MS = ${constOf("TASK_SEND_GUARD_MS")};`,
  arrayOf("RELAY_STEPS"),
  arrayOf("LEGACY_RELAY_STEPS"),
  arrayOf("TASK_REPLY_FIELDS"),
  arrayOf("TASK_RESULT_FIELDS"),
  "var taskSendLog = {};",
].join("\n");

/* relayStage 는 Round 21 부터 Reply/Result 머리말 보정(relayMarkedStage)과
   옛 3단계 판별(relayStepsFor→isLegacyRelay→hasRelayMark→relayTextBlob)을 함께 쓴다. */
const names = [
  "cellText", "scalarCell", "relayStage", "taskTitle", "taskKind", "taskPostRoom", "gcTaskPrefix",
  "taskSendKey", "taskSendBlocked", "taskSendMark", "obsLinksFrom",
  "relayMarkedStage", "relayStepsFor", "isLegacyRelay", "hasRelayMark", "relayTextBlob",
  "taskFieldText", "taskReplyText", "taskResultText",
];
const api = new Function(
  consts + "\n" +
    names.map(extractFn).join("\n") +
    "\nreturn {" + names.map(n => `${n}: ${n}`).join(", ") + "};"
)();

/* ── 1. 단계 파싱 ─────────────────────────────────────────────────── */

test("접두사의 단계만 읽고 본문의 '릴레이 n단계'에 속지 않는다", () => {
  assert.equal(api.relayStage({ Task: "[릴레이 3단계: 서브봇 팩트체크·실전팁] HBM4 전망", Assignee: "서브봇" }), 3);
  assert.equal(api.relayStage({ Task: "[릴레이 4단계: 자비스 최종 정리] HBM4", Assignee: "자비스" }), 4);
  assert.equal(
    api.relayStage({ Task: "[릴레이 1단계: 우현피클→자비스→서브봇→자비스] 릴레이 4단계 기준을 조사해줘", Assignee: "우현피클" }),
    1,
    "본문의 '4단계'를 접두사로 오해하면 자비스 담당으로 표시됩니다"
  );
  assert.equal(api.relayStage({ Task: "릴레이 3단계가 뭐야? 조사해줘", Assignee: "서브봇" }), 3, "표기가 없으면 Assignee 추정");
  assert.equal(api.relayStage({ Task: "릴레이 4단계 기준 조사", Assignee: "" }), 1);
});

test("부분 표기·옛 3단계 형식·긴 제목도 단계가 깨지지 않는다", () => {
  assert.equal(api.relayStage({ Task: "[릴레이 2단계]", Assignee: "" }), 2);
  assert.equal(api.relayStage({ Task: "  [ 3단계: 서브봇 확인 ] 주제", Assignee: "" }), 3);
  assert.equal(api.relayStage({ Task: "[릴레이 1단계: 서브봇→우현피클→자비스] 옛 흐름", Room: "ceo", Assignee: "" }), 1);
  const longTopic = "가".repeat(6000);
  assert.equal(api.relayStage({ Task: `[릴레이 4단계: 자비스 최종 정리] ${longTopic}`, Assignee: "자비스" }), 4);
  assert.equal(api.relayStage({ Task: longTopic + " 릴레이 2단계", Assignee: "" }), 1);
  assert.equal(api.relayStage({ Task: "[릴레이]", Assignee: "자비스", Status: "done" }), 4);
  assert.equal(api.relayStage({ Task: "[릴레이]", Assignee: "자비스", Status: "pending" }), 2);
  assert.equal(api.relayStage({ Task: "" }), 1);
  assert.equal(api.relayStage(null), 1);
});

test("제목은 접두사만 떼고 본문·XSS 문자열은 그대로 둔다(렌더는 esc 담당)", () => {
  assert.equal(api.taskTitle({ Task: "[릴레이 3단계: 서브봇 팩트체크·실전팁] HBM4 전망" }), "HBM4 전망");
  assert.equal(api.taskTitle({ Task: "[서브봇] 조사해줘" }), "조사해줘");
  assert.equal(api.taskTitle({ Task: "[우현피클] 편지 써줘" }), "편지 써줘");
  const payload = "<img src=x onerror=alert(1)> & <script>alert(2)</script>";
  assert.equal(api.taskTitle({ Task: "[서브봇] " + payload }), payload, "전송 계층은 원문을 보존하고 렌더에서 이스케이프한다");
  assert.equal(api.taskTitle({ Task: "" }), "지시");
});

test("Room 이 1차 기준 — relay 행은 접두사가 서브봇이어도 릴레이로 분류한다", () => {
  assert.equal(api.taskKind({ Room: "relay", Task: "[서브봇] X" }), "relay");
  assert.equal(api.taskKind({ Room: "news-analysis", Task: "1년 분석" }), "news");
  assert.equal(api.taskKind({ Room: "obsidian", Task: "[자비스] [옵시디언 검색] X" }), "obsidian");
  assert.equal(api.taskKind({ Room: "ceo", Task: "[릴레이 2단계: 자비스] X" }), "relay");
  assert.equal(api.taskKind({ Room: "ceo", Task: "[서브봇] X" }), "servant");
  assert.equal(api.taskKind({ Room: "ceo", Task: "[우현피클] X" }), "uwon");
  assert.equal(api.taskKind({ Room: "", Task: "" }), "jarvis");
});

test("릴레이 접수는 어떤 방을 넘겨도 Room=relay 로 고정한다", () => {
  assert.equal(api.taskPostRoom("relay", "ceo"), "relay");
  assert.equal(api.taskPostRoom("relay", "research"), "relay");
  assert.equal(api.taskPostRoom("jarvis", "news-analysis"), "news-analysis");
  assert.equal(api.taskPostRoom("jarvis", ""), "ceo");
  assert.equal(api.gcTaskPrefix("relay"), RELAY_PREFIX + " ");
});

const RELAY_PREFIX = api.gcTaskPrefix("relay").trim();

/* ── 2. 연타 방지 ─────────────────────────────────────────────────── */

test("같은 지시·같은 방의 연타만 막고, 다른 방·시간이 지난 전송은 통과한다", () => {
  const t0 = 1_000_000;
  api.taskSendMark("[서브봇]  조사해줘", "ceo", t0);
  assert.equal(api.taskSendBlocked("[서브봇] 조사해줘", "ceo", t0 + 900), true, "공백만 다른 같은 지시도 연타");
  assert.equal(api.taskSendBlocked("[서브봇] 조사해줘", "relay", t0 + 900), false, "다른 방은 별개");
  assert.equal(api.taskSendBlocked("[서브봇] 조사해줘", "ceo", t0 + 1600), false, "1.5초 뒤에는 다시 보낼 수 있다");
  assert.equal(api.taskSendBlocked("다른 지시", "ceo", t0 + 100), false);
});

test("전송 기록은 40건을 넘으면 1분 지난 것부터 정리한다", () => {
  for (let i = 0; i < 45; i += 1) api.taskSendMark("지시 " + i, "ceo", 2_000_000 + i);
  api.taskSendMark("새 지시", "ceo", 2_000_000 + 120000);
  assert.equal(api.taskSendBlocked("지시 0", "ceo", 2_000_000 + 120000), false);
  assert.equal(api.taskSendBlocked("새 지시", "ceo", 2_000_000 + 120000), true);
});

/* ── 3. postTask 자체의 방어(빈 입력·중복·XSS 원문) ─────────────────── */

const postTask = new Function(
  consts + "\n" +
    ["taskSendKey", "taskSendBlocked", "taskSendMark"].map(extractFn).join("\n") + "\n" +
    `var TASKS_API = "https://sheet.test/exec"; function getTaskPass(){ return "pw"; }\n` +
    `var sent = []; function fetchTasksJson(url, opts, done){ sent.push(JSON.parse(opts.body)); done(true, {ok:true}); }\n` +
    extractFn("postTask") +
    "\nreturn { postTask: postTask, sent: sent };"
)();

test("빈 입력·공백만 입력은 POST 를 보내지 않는다", () => {
  const results = [];
  postTask.postTask("   ", "ceo", (ok, why) => results.push([ok, why]));
  postTask.postTask("", "ceo", (ok, why) => results.push([ok, why]));
  postTask.postTask(null, "ceo", (ok, why) => results.push([ok, why]));
  assert.deepEqual(results, [[false, "empty"], [false, "empty"], [false, "empty"]]);
  assert.equal(postTask.sent.length, 0);
});

test("같은 지시를 연달아 보내면 한 번만 POST 한다", () => {
  const results = [];
  postTask.postTask("[서브봇] 같은 지시", "ceo", ok => results.push(ok));
  postTask.postTask("[서브봇] 같은 지시", "ceo", ok => results.push(ok));
  assert.equal(postTask.sent.length, 1);
  assert.deepEqual(results, [true, false]);
});

test("XSS 페이로드는 시트 본문에 원문 그대로 실린다(전송 계층에서 실행·변형 없음)", () => {
  const payload = '<img src=x onerror="alert(1)"> & javascript:alert(2)';
  postTask.postTask("[서브봇] " + payload, "ceo");
  const body = postTask.sent.at(-1);
  assert.equal(body.task, "[서브봇] " + payload);
  assert.equal(body.room, "ceo");
});

/* ── 4. 옵시디언 검색방 — 접두사·[[노트]] 추출 ───────────────────── */

test("옵시디언 질문은 [자비스] [옵시디언 검색] 두 접두사를 걷어 낸 제목으로 보인다", () => {
  assert.equal(api.taskTitle({ Task: "[자비스] [옵시디언 검색] 광주 여행 코스 노트 찾아줘" }), "광주 여행 코스 노트 찾아줘");
  assert.equal(api.taskTitle({ Task: "[옵시디언 검색] 예전 형식" }), "예전 형식");
  assert.equal(api.taskTitle({ Task: "[자비스] 예전 자비스 접두사" }), "예전 자비스 접두사");
});

test("답변의 [[위키링크]]만 칩으로 뽑고 중복·경로·앵커를 정리한다", () => {
  const links = api.obsLinksFrom("참고: [[광주 여행 코스]] [[주말 계획|주말]] [[광주 여행 코스]] [[노트#섹션]] [[폴더/노트]]");
  assert.deepEqual(links.map(l => l.reference), ["[[광주 여행 코스]]", "[[주말 계획]]", "[[노트]]", "[[폴더/노트]]"]);
  assert.equal(links[0].title, "광주 여행 코스");
  assert.equal(api.obsLinksFrom("링크 없음").length, 0);
  assert.equal(api.obsLinksFrom(null).length, 0);
  const many = api.obsLinksFrom(Array.from({ length: 10 }, (_, i) => `[[노트${i}]]`).join(" "));
  assert.equal(many.length, 6, "칩은 최대 6개");
});
