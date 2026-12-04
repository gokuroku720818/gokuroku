import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* Round 23 — 실전성·완성도: 실제 작업함 행 모양으로 웹앱 표시 단계·담당을 고정한다.

   실제 `Tasks` 시트(2026-12-04 16:47, 42행)에는
     · Room=relay `[릴레이 4단계: 자비스 최종 정리] …` done / Assignee 자비스 (Id 41)
     · Room=obsidian `[자비스] [옵시디언 검색] …` done (Id 43)
     · Room=ceo `[릴레이 3단계: 자비스 마무리] …` done (옛 3단계 흐름)
   같은 행이 섞여 있다. 이 파일은 그 **모양**을 그대로 세워 두고, Apps Script 가 I열(Assignee)을
   내려줄 때와 아직 A~H 만 내려줄 때의 판정을 함께 고정한다.

   Assignee 가 오지 않는 지금도 접두사·Reply 머리말만으로 단계가 같은 이유:
   실제 42행은 모두 접두사나 머리말을 갖고 있어 두 응답의 단계 차이가 0이었다(로컬 대조).
   접두사도 머리말도 없이 Assignee 만 있는 행은 웹앱이 1단계로 보지만, 워커는 Assignee 로 집는다.
   그 마지막 틈은 Apps Script 2줄 패치(`read_via:"post"` + I열)로 닫는다. */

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

const names = [
  "cellText", "scalarCell", "taskKind", "relayStage", "relayMarkedStage", "relayStepsFor", "isLegacyRelay",
  "hasRelayMark", "relayTextBlob", "taskFieldText", "taskReplyText", "taskResultText", "taskTitle",
];
const api = new Function(
  [
    `var PARTNER_TAG = ${constOf("PARTNER_TAG")};`,
    `var SERVANT_TAG = ${constOf("SERVANT_TAG")};`,
    `var RELAY_ROOM = ${constOf("RELAY_ROOM")};`,
    `var OBSIDIAN_ROOM = ${constOf("OBSIDIAN_ROOM")};`,
    arrayOf("RELAY_STEPS"),
    arrayOf("LEGACY_RELAY_STEPS"),
    arrayOf("TASK_REPLY_FIELDS"),
    arrayOf("TASK_RESULT_FIELDS"),
  ].join("\n") + "\n" + names.map(extractFn).join("\n") +
    "\nreturn {" + names.map(n => `${n}: ${n}`).join(", ") + "};"
)();

/* Apps Script 목록이 아직 A~H 만 돌려주는 응답 모양 — I열만 빠진다. */
const withoutAssignee = row => ({ ...row, Assignee: "" });

test("실제 42행 모양 — 접두사가 있는 릴레이 행은 Assignee 유무와 무관하게 같은 단계다", () => {
  const rows = [
    { Id: 41, Room: "relay", Status: "done", Assignee: "자비스", Task: "[릴레이 4단계: 자비스 최종 정리] 챗지피티 연환산매출 정체 이유", Reply: "[1단계 우현피클 프롬프트 변환 완료] …\n[2단계 자비스 초안 작성 완료] …\n[3단계 서브봇 팩트체크·실전팁] …\n[4단계 자비스 최종 정리] …", Result: "…" },
    { Id: 901, Room: "relay", Status: "pending", Assignee: "서브봇", Task: "[릴레이 3단계: 서브봇 팩트체크·실전팁] 챗지피티 연환산매출 정체 이유", Reply: "[1단계 …]\n[2단계 …]", Result: "" },
    { Id: 902, Room: "relay", Status: "pending", Assignee: "자비스", Task: "[릴레이 4단계: 자비스 최종 정리] 광주 주말 나들이 코스", Reply: "[1단계 …]\n[2단계 …]\n[3단계 …]", Result: "" },
    { Id: 18, Room: "ceo", Status: "done", Assignee: "자비스", Task: "[릴레이 3단계: 자비스 마무리] 이번주 토요일 신세계 상품권", Reply: "[1단계 …]\n[2단계 …]\n[3단계 …]", Result: "…" },
    { Id: 24, Room: "ceo", Status: "done", Assignee: "자비스", Task: "[릴레이 2단계: 우현피클 검토] 메타 뮤즈 에이전트", Reply: "[1단계 서브봇 조사 완료] …", Result: "…" }
  ];
  const expected = { 41: 4, 901: 3, 902: 4, 18: 3, 24: 2 };
  for (const row of rows) {
    assert.equal(api.relayStage(row), expected[row.Id], `Id ${row.Id} (Assignee 포함)`);
    assert.equal(api.relayStage(withoutAssignee(row)), expected[row.Id], `Id ${row.Id} (A~H 응답)`);
  }
});

test("Assignee만 있는 릴레이 행 — I열이 오면 워커와 같은 3단계, 안 오면 1단계(패치 전 알려진 틈)", () => {
  const row = { Id: 903, Room: "relay", Status: "pending", Assignee: "서브봇", Task: "챗지피티 매출 정체 이유 조사", Reply: "", Result: "" };
  assert.equal(api.relayStage(row), 3, "Assignee=서브봇 이면 서브봇 차례(3단계)로 보여야 합니다");
  assert.equal(api.relayStage(withoutAssignee(row)), 1, "Assignee 가 없으면 지금은 1단계로 보인다 — Apps Script I열 패치로 닫는 틈");
  assert.equal(api.relayStage({ ...row, Assignee: "자비스" }), 2, "Assignee=자비스 이면 2단계(자비스 초안)");
  assert.equal(api.relayStage({ ...row, Status: "done", Assignee: "자비스" }), 4, "끝난 행은 마지막 단계");
});

test("Room=obsidian·news-analysis 행은 접두사가 없어도 그 방 작업으로 읽는다", () => {
  const obs = { Id: 43, Room: "obsidian", Status: "done", Assignee: "", Task: "[자비스] [옵시디언 검색] 카이엔 언제또 엔진오일 갈아야되지?", Reply: "…", Result: "…" };
  assert.equal(api.taskKind(obs), "obsidian");
  assert.equal(api.taskTitle(obs), "카이엔 언제또 엔진오일 갈아야되지?", "접두사 [자비스] [옵시디언 검색] 을 걷어 낸 질문만 남는다");
  assert.equal(api.taskKind({ Room: "news-analysis", Task: "[뉴스분석] period=1w 기간=1주일 …" }), "news");
  assert.equal(api.relayStage(obs), 1, "릴레이가 아닌 행의 단계는 화면에 쓰이지 않는다");
});

test("Assignee 가 오면 접두사 없는 일반 행도 담당 방으로 분류한다(필터에서 숨지 않게)", () => {
  const base = { Room: "ceo", Status: "pending", Task: "부동산 실거래 알려줘" };
  assert.equal(api.taskKind({ ...base }), "jarvis", "값이 없으면 예전처럼 자비스");
  assert.equal(api.taskKind({ ...base, Assignee: "우현피클" }), "uwon");
  assert.equal(api.taskKind({ ...base, Assignee: "서브봇" }), "servant");
  assert.equal(api.taskKind({ ...base, Assignee: "자비스" }), "jarvis");
  /* 방·접두사가 더 세다 — 엉뚱한 Assignee 가 방 분류를 덮지 않는다. */
  assert.equal(api.taskKind({ Room: "relay", Task: "주제", Assignee: "우현피클" }), "relay");
  assert.equal(api.taskKind({ Room: "ceo", Task: "[서브봇] 공기압", Assignee: "우현피클" }), "servant");
  assert.equal(api.taskKind({ Room: "ceo", Task: "[우현피클] 블로그 조회수", Assignee: "서브봇" }), "uwon");
});

test("Reply/Result 머리말만 있는 릴레이 행 — 다음 단계로 보정한다(워커와 같은 규칙)", () => {
  const row = { Room: "relay", Status: "pending", Assignee: "", Task: "릴레이 주제", Reply: "[1단계 우현피클 프롬프트 변환 완료] …", Result: "[2단계 자비스 초안 작성 완료] …" };
  assert.equal(api.relayMarkedStage(row), 2);
  assert.equal(api.relayStage(row), 3, "2단계까지 기록됐으면 바통은 3단계(서브봇)");
  assert.equal(api.relayStage({ ...row, Assignee: "서브봇" }), 3);
  const done = { ...row, Status: "done" };
  assert.equal(api.relayStage(done), 4, "끝난 행은 마지막 단계");
});

test("본문 속 '릴레이 4단계' 같은 말은 단계 표기로 읽지 않는다", () => {
  const row = { Room: "relay", Status: "pending", Task: "릴레이 4단계 기준을 조사해줘", Reply: "", Result: "" };
  assert.equal(api.relayStage(row), 1);
  const bodyQuote = { Room: "relay", Status: "pending", Task: "주제", Reply: "1단계에서 확인했듯이 [릴레이 4단계] 는 아직입니다" };
  assert.equal(api.relayMarkedStage(bodyQuote), 0, "줄 머리가 아닌 인용은 머리말이 아니다");
});
