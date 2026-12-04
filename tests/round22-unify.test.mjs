import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* Round 22 — 단순화·효율: 릴레이 단계·지시 제목 판정을 한 함수로.

   예전에는 같은 일을 두 함수가 나눠 했다.
     - relayStage(개편 Room=relay 행) / relayStageOf(옛 3단계 행) — 같은 행이 부르는
       곳에 따라 다른 단계로 보일 수 있었다.
     - taskTitle(작업함 목록) / relayDisplayTitle(릴레이 방) — 접두사를 걷어 내는 규칙과
       빈 제목 기본값("지시" / "릴레이 지시")이 갈라져 있었다.
   이제 정본은 relayStage 와 taskTitle 하나뿐이고, 옛 표기는 그 안에서 같은 규칙으로 읽는다. */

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
  arrayOf("RELAY_STEPS"),
  arrayOf("LEGACY_RELAY_STEPS"),
  arrayOf("TASK_REPLY_FIELDS"),
  arrayOf("TASK_RESULT_FIELDS"),
].join("\n");

const names = [
  "cellText",
  "scalarCell",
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
];
const api = new Function(
  consts + "\n" + names.map(extractFn).join("\n") +
    "\nreturn {" + names.map(n => `${n}: ${n}`).join(", ") + "};"
)();

const relayRow = (extra) => Object.assign({ Room: "relay", Status: "pending" }, extra);
const legacyRow = (extra) => Object.assign({ Room: "ceo", Status: "pending" }, extra);

/* ── 1. 이중 판정 함수가 사라졌다 ─────────────────────────────────────── */

test("릴레이 단계·제목 판정 함수는 하나씩만 남는다", () => {
  assert.equal(app.includes("function relayStageOf("), false, "relayStageOf 가 아직 남아 있습니다");
  assert.equal(app.includes("function relayDisplayTitle("), false, "relayDisplayTitle 이 아직 남아 있습니다");
  /* 호출부도 정본만 부른다 */
  assert.equal(/relayStageOf\(|relayDisplayTitle\(/.test(app), false);
  /* 판정 본체를 손으로 다시 만든 자리가 없어야 한다 */
  assert.equal(app.includes("out[relayStageOf(t)]"), false);
});

/* ── 2. 개편 행(4단계) 판정 그대로 ───────────────────────────────────── */

test("개편 행은 접두사 → 머리말 → 담당 순서로 단계를 읽는다", () => {
  assert.equal(api.relayStage(relayRow({ Task: "[릴레이 3단계: 서브봇 팩트체크] 주제" })), 3);
  assert.equal(api.relayStage(relayRow({ Task: "릴레이", Reply: "[1단계 우현피클]", Result: "[2단계 자비스 초안]" })), 3);
  assert.equal(api.relayStage(relayRow({ Task: "릴레이", Reply: "[1단계]", Status: "done" })), 4);
  assert.equal(api.relayStage(relayRow({ Task: "릴레이", Assignee: "서브봇" })), 3);
  assert.equal(api.relayStage(relayRow({ Task: "릴레이", Assignee: "우현피클" })), 1);
  assert.equal(api.relayStage(relayRow({ Task: "릴레이" })), 1);
  assert.equal(api.relayStage(null), 1);
});

test("방 값이 없는 옛 행은 개편 번호로 읽는다(화면 계약 유지)", () => {
  assert.equal(api.relayStage({ Task: "[릴레이]", Assignee: "자비스", Status: "done" }), 4);
  assert.equal(api.relayStage({ Task: "[릴레이]", Assignee: "자비스" }), 2);
});

/* ── 3. 옛 3단계 행도 같은 함수가 옛 번호로 읽는다 ────────────────────── */

test("옛 3단계 행은 옛 번호(1 서브봇 · 2 우현 · 3 자비스)로 읽는다", () => {
  assert.equal(api.relayStage(legacyRow({ Task: "[릴레이 2단계] 옛 정리" })), 2);
  assert.equal(api.relayStage(legacyRow({ Task: "[서브봇] 옛 조사" })), 1);
  assert.equal(api.relayStage(legacyRow({ Task: "[우현피클] 옛 편지" })), 2);
  assert.equal(api.relayStage(legacyRow({ Task: "[릴레이] 옛 정리", Assignee: "자비스" })), 3);
  assert.equal(api.relayStage(legacyRow({ Task: "[릴레이]", Reply: "[1단계 명왕서브봇]" })), 2);
  assert.equal(api.relayStage(legacyRow({ Task: "[릴레이]", Reply: "[1단계]\n[2단계]", Status: "done" })), 3);
});

test("옛 행과 개편 행이 같은 머리말 규칙을 쓴다", () => {
  const reply = "[1단계 우현피클 프롬프트]\n[2단계 자비스 초안]";
  assert.equal(api.relayStage(relayRow({ Task: "릴레이", Reply: reply })), 3);
  assert.equal(api.relayStage(legacyRow({ Task: "[릴레이]", Reply: reply })), 3);
});

/* ── 4. 제목은 한 함수가 접두사를 모두 걷어 낸다 ──────────────────────── */

test("taskTitle 은 겹친 접두사·단계 표기를 모두 걷어 낸다", () => {
  assert.equal(api.taskTitle({ Task: "[릴레이 2단계: 자비스 초안] HBM4 전망" }), "HBM4 전망");
  assert.equal(api.taskTitle({ Task: "[2단계 우현피클] 편지" }), "편지");
  assert.equal(api.taskTitle({ Task: "[서브봇] [릴레이 3단계] 팩트체크" }), "팩트체크");
  assert.equal(api.taskTitle({ Task: "[자비스] [옵시디언 검색] 노트" }), "노트");
  assert.equal(api.taskTitle({ Task: "[릴레이 4단계: 자비스 최종]" }), "지시");
  assert.equal(api.taskTitle({ Task: "" }), "지시");
});

test("릴레이 방의 빈 제목은 emptyLabel 로만 달라진다", () => {
  assert.equal(api.taskTitle({ Task: "[릴레이 2단계: 자비스]" }, "릴레이 지시"), "릴레이 지시");
  assert.equal(api.taskTitle({ Task: "[릴레이 2단계: 자비스] 본문" }, "릴레이 지시"), "본문");
  /* XSS 문자열은 제목 단계에서 손대지 않는다(렌더에서 esc) */
  const payload = "<img src=x onerror=alert(1)>";
  assert.equal(api.taskTitle({ Task: "[서브봇] " + payload }), payload);
});
