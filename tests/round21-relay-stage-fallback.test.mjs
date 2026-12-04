import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* Round 21 — 정확성·논리: 단계 표기가 빠진 릴레이 행의 바통 위치.

   웹앱의 작업함 목록 GET 은 Apps Script `readAll_` 이 A~H 열만 읽어 **I열(Assignee)이 오지 않는다.**
   그래서 Round 20 의 "표기 없으면 Assignee 로 추정" 분기는 실제 화면에서 거의 죽은 코드였고,
   접두사에 단계를 빠뜨린 행은 실제 담당이 서브봇·자비스여도 항상 1단계(우현)로 보였다.

   이제 Reply(E)/Result(F)에 쌓인 `[1단계 …]` ~ `[4단계 …]` 머리말로 **다음 진행 단계**를 계산한다.
   - n단계까지 기록됐으면 다음은 n+1단계, 4단계까지 찼으면 4단계가 바통을 쥔 채 끝난다.
   - `done` 이면 마지막 단계 완료(옛 3단계 행은 3단계).
   - Assignee 가 오는 경로(시트 직접 읽기)는 그대로 호환한다.
   - 접두사 표기가 있으면 언제나 그것이 우선이다. */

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

/* 배열 상수(RELAY_STEPS·LEGACY_RELAY_STEPS·…필드 목록)는 여러 줄에 걸쳐 있다. */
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
];
const api = new Function(
  consts + "\n" + names.map(extractFn).join("\n") +
    "\nreturn {" + names.map(n => `${n}: ${n}`).join(", ") + "};"
)();

const done = (extra) => Object.assign({ Room: "relay", Status: "done" }, extra);
const pending = (extra) => Object.assign({ Room: "relay", Status: "pending" }, extra);

/* ── 1. 접두사가 없을 때 Reply/Result 머리말로 다음 단계 ───────────── */

test("접두사가 없고 Assignee 도 없으면 Reply 머리말의 다음 단계를 읽는다", () => {
  assert.equal(
    api.relayStage(pending({ Task: "[릴레이] 챗지피티 매출 정체 이유", Reply: "[1단계 우현피클 프롬프트 변환 완료] 프롬프트를 정리했습니다." })),
    2,
    "1단계가 끝났으면 바통은 2단계(자비스)에 있다"
  );
  assert.equal(
    api.relayStage(pending({
      Task: "[릴레이] 챗지피티 매출 정체 이유",
      Reply: "[1단계 우현피클 프롬프트 변환 완료] 프롬프트.\n[2단계 자비스 초안 작성 완료] 초안.",
    })),
    3
  );
  assert.equal(
    api.relayStage(pending({
      Task: "릴레이 정리해줘",
      Reply: "[1단계 우현피클]\n[2단계 자비스]\n[3단계 서브봇 팩트체크·실전팁]",
    })),
    4
  );
});

test("Reply 와 Result 에 나뉘어 쌓인 머리말도 합쳐서 가장 높은 단계를 본다", () => {
  assert.equal(
    api.relayStage(pending({
      Task: "릴레이 팩트체크",
      Reply: "[1단계 우현피클 초안 완료] 후보.\n[2단계 자비스 초안 작성 완료] 초안.",
      Result: "[1단계 우현피클 초안 완료]\n- 무등산",
    })),
    3
  );
  assert.equal(
    api.relayStage(pending({
      Task: "릴레이 팩트체크",
      Reply: "[1단계 우현피클]\n[2단계 자비스]",
      Result: "[3단계 서브봇 팩트체크·실전팁] 확인했습니다.",
    })),
    4
  );
});

test("4단계까지 기록됐어도 진행 중이면 4단계가 바통을 쥔다", () => {
  assert.equal(
    api.relayStage(pending({
      Task: "릴레이 마무리",
      Reply: "[1단계 우현피클]\n[2단계 자비스]\n[3단계 서브봇]\n[4단계 자비스 최종 정리 진행 중]",
    })),
    4
  );
});

/* ── 2. done 이면 마지막 단계 완료 ─────────────────────────────────── */

test("done 이면 머리말이 일부만 있어도 마지막 단계(4단계) 완료로 본다", () => {
  assert.equal(api.relayStage(done({ Task: "릴레이 정리", Reply: "[1단계 우현피클 초안 완료]" })), 4);
  assert.equal(api.relayStage(done({ Task: "릴레이 정리", Result: "[1단계]\n[2단계]" })), 4);
});

test("옛 3단계 형식(Room≠relay)은 done 이면 3단계 완료로 본다", () => {
  const legacy = {
    Task: "[릴레이] 옛 흐름 정리",
    Room: "ceo",
    Status: "done",
    Reply: "[1단계 명왕서브봇 조사 완료]\n[2단계 우현피클 검토 완료]",
  };
  assert.equal(api.relayStage(legacy), 3);
  assert.equal(api.relayStage(Object.assign({}, legacy, { Status: "pending" })), 3, "2단계까지 끝났으면 다음은 3단계");
});

/* ── 3. Assignee 호환(시트 직접 읽기) ──────────────────────────────── */

test("Assignee 가 오면 그 담당을 우선한다 — 단, 자비스의 2·4단계는 머리말로 가른다", () => {
  assert.equal(api.relayStage(pending({ Task: "릴레이", Assignee: "서브봇" })), 3);
  assert.equal(api.relayStage(pending({ Task: "릴레이", Assignee: "우현피클" })), 1);
  assert.equal(api.relayStage(pending({ Task: "릴레이", Assignee: "자비스" })), 2, "머리말이 없으면 기존대로 2단계 추정");
  assert.equal(api.relayStage(done({ Task: "릴레이", Assignee: "자비스" })), 4);
  assert.equal(
    api.relayStage(pending({ Task: "릴레이", Assignee: "자비스", Reply: "[1단계]\n[2단계]\n[3단계 서브봇]" })),
    4,
    "3단계까지 끝났으면 자비스는 4단계(최종 정리) 담당이다"
  );
});

/* ── 4. 접두사 우선·본문 오해 금지 ────────────────────────────────── */

test("접두사 단계 표기가 있으면 머리말보다 우선한다", () => {
  assert.equal(
    api.relayStage(pending({
      Task: "[릴레이 3단계: 서브봇 팩트체크] 오늘 주제",
      Reply: "[1단계 우현피클]\n[2단계 자비스]",
    })),
    3
  );
  assert.equal(
    api.relayStage(pending({ Task: "[ 2단계: 자비스 초안 ] 주제", Reply: "[1단계 우현피클]" })),
    2
  );
});

test("줄 머리가 아닌 인용·문장 속 단계 표기는 머리말로 읽지 않는다", () => {
  assert.equal(
    api.relayStage(pending({
      Task: "릴레이 정리",
      Reply: "이전에 1단계에서 확인했듯이 [1단계 확인] 이 부분은 참고만 하세요.",
      Result: "3단계 서브봇이 확인한 내용입니다. [4단계 기준]은 아직입니다.",
    })),
    1,
    "본문 인용을 머리말로 오해했습니다"
  );
  /* 머리말처럼 보여도 80자를 넘게 늘어지면 머리말이 아니다. */
  const longMark = "[1단계 " + "가".repeat(120) + "]";
  assert.equal(api.relayStage(pending({ Task: "릴레이", Reply: longMark })), 1);
});

test("머리말이 없고 표기도 없으면 1단계(우현 프롬프트 변환) 기본값이다", () => {
  assert.equal(api.relayStage({ Task: "릴레이", Status: "pending" }), 1);
  assert.equal(api.relayStage({ Task: "" }), 1);
  assert.equal(api.relayStage(null), 1);
});

/* ── 5. 옛 3단계 행도 같은 정본(relayStage)에서 판정한다 ───────────── */

test("relayStage 는 옛 3단계 행에서도 Reply 머리말로 다음 단계를 계산한다", () => {
  assert.equal(
    api.relayStage(pending({ Task: "[릴레이] 옛 정리", Room: "ceo", Reply: "[1단계 명왕서브봇 조사 완료]" })),
    2
  );
  assert.equal(
    api.relayStage(pending({ Task: "[릴레이] 옛 정리", Room: "ceo", Reply: "[1단계]\n[2단계 우현피클 검토 완료]" })),
    3
  );
  assert.equal(
    api.relayStage(done({ Task: "[릴레이] 옛 정리", Room: "ceo", Reply: "[1단계]" })),
    3
  );
});
