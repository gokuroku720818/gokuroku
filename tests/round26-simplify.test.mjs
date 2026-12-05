import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* Round 26 (2단계 단순화·효율) — 행 신원은 data-task-key 하나, 메모 폼 DOM 조회는 한 곳.

   Round 25 는 겹친 Id 행을 키로 갈랐지만, 키가 없을 때 Id 첫 행으로 넘어가는 폴백을 남겼다.
   정적 앱에서 키 없는 옛 화면은 없으므로 그 경로는 죽은 코드다. 이 파일은 (1) 그 폴백이
   사라지고 행 찾기가 키 단일 경로인지, (2) 메모 폼의 getElementById 반복이 한 헬퍼로
   모였는지, (3) 메모·열린 일 다시 그리기가 한 쌍으로만 불리는지를 고정한다. */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const index = await readFile(new URL("../index.html", import.meta.url), "utf8");
const sw = await readFile(new URL("../sw.js", import.meta.url), "utf8");

function extractFn(name) {
  const start = app.indexOf("function " + name + "(");
  assert.ok(start >= 0, `${name} 함수를 찾지 못했습니다`);
  const open = app.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < app.length; i += 1) {
    if (app[i] === "{") depth += 1;
    else if (app[i] === "}") {
      depth -= 1;
      if (depth === 0) return app.slice(start, i + 1);
    }
  }
  throw new Error(`${name} 함수 본문이 닫히지 않았습니다`);
}

/* ── 1. 행 찾기 — data-task-key 단일 경로 ─────────────────────────── */

test("findTaskRow 는 키 하나만 받고, 키가 없거나 목록에 없으면 null 이다", () => {
  const fn = new Function(
    "var tasks = [{ Id: \"7\", __k: \"0~7~\" }, { Id: \"7\", __k: \"1~7~\" }];\n" + extractFn("findTaskRow") +
    "\nreturn findTaskRow;"
  )();
  assert.equal(fn("1~7~").Id, "7");
  assert.equal(fn("1~7~").__k, "1~7~", "같은 Id 라도 키가 가리키는 사본 하나만");
  assert.equal(fn("9~7~"), null, "없는 키로 다른 사본을 열지 않는다");
  assert.equal(fn(""), null, "키 없는 버튼은 아무 행도 열지 않는다");
  assert.equal(fn(null), null);
});

test("행을 여는 액션은 모두 행 키를 그대로 넘긴다", () => {
  for (const [call, pattern] of [
    ["복사", /copyTaskResult\(findTaskRow\(b\.getAttribute\("data-task-key"\)\), b\)/],
    ["업로드", /uploadTaskToObsidian\(findTaskRow\(b\.getAttribute\("data-task-key"\)\), b\)/],
    ["상세", /openTaskDetail\(el\.getAttribute\("data-task-key"\)\)/],
    ["카드", /openTaskDetail\(key\);/]
  ]) {
    assert.match(app, pattern, call + " 버튼이 키를 넘기지 않습니다");
  }
  assert.equal(/findTaskById/.test(app), false, "죽은 Id 폴백·그 함수가 남아 있습니다");
  assert.equal(/findTaskRow\([^)]*,/.test(app), false, "행 찾기에 두 번째 인자(Id)가 남아 있습니다");
});

test("obsidian 피드는 패널과 같은 바인더 한 벌을 쓴다", () => {
  const body = extractFn("bindObsidianFeed");
  assert.match(body, /bindTaskRows\(root\);/);
  assert.equal(/querySelectorAll\("\[data-task-open\]"\)/.test(body), false,
    "열기 바인딩을 피드에 또 베끼지 않는다");
});

/* ── 2. 메모 폼 — DOM 조회 한 곳 ──────────────────────────────────── */

test("메모 폼 조회는 memoFormEls 한 곳에서만 하고 재사용한다", () => {
  const body = extractFn("memoFormEls");
  assert.match(body, /memoFormRefs\.form\.isConnected/, "다시 그려져 끊긴 참조는 새로 잡는다");
  assert.match(body, /getElementById\("dash-memo-form"\)/);
  for (const name of ["beginMemoEdit", "beginMemoAdd", "closeMemoForm"]) {
    const fn = extractFn(name);
    assert.equal(/getElementById/.test(fn), false, name + " 이 DOM 을 다시 조회합니다");
    assert.match(fn, /memoFormEls\(\)|showMemoForm\(/, name + " 이 공통 헬퍼를 쓰지 않습니다");
  }
  assert.match(extractFn("showMemoForm"), /memoEditId = row \? String\(row\.id\) : "";/);
});

test("메모 저장은 폼 조회 결과를 한 번만 읽는다", () => {
  assert.match(app, /var els = memoFormEls\(\);\n\s*var title = \(els && els\.title/);
  for (const id of ["dash-memo-title", "dash-memo-body"]) {
    const count = (app.match(new RegExp('document\\.getElementById\\("' + id + '"\\)', "g")) || []).length;
    assert.equal(count, 1, id + " 조회가 " + count + "곳입니다");
  }
});

/* ── 3. 메모·열린 일 다시 그리기 한 쌍 ───────────────────────────── */

test("메모 상태가 바뀔 때 두 목록은 paintOpenMemos 한 번으로 그린다", () => {
  assert.equal((app.match(/paintOpenTasks\(openTaskRows\)/g) || []).length, 1,
    "목록 다시 그리기가 여기저기 흩어져 있습니다");
  assert.match(app, /function paintOpenMemos\(\) \{ paintOpenTasks\(openTaskRows\); paintOpenCount\(\); \}/);
  const memoBlock = app.slice(app.indexOf("function loadOpenMemos"), app.indexOf("/* ⚙️ 정기 자동화 상태"));
  assert.equal((memoBlock.match(/paintOpenTasks\(openTaskRows\)/g) || []).length, 1,
    "블록 안에서는 paintOpenMemos 정의 한 곳만 쓴다");
  assert.ok((memoBlock.match(/paintOpenMemos\(\);/g) || []).length >= 6, "상태 갱신 경로마다 한 번씩");
});

/* ── 4. 캐시 버전 — app.js 를 고쳤으면 둘 다 올린다 ───────────────── */

test("app.js 를 고쳤으면 index.html ?v= 와 sw.js CACHE 가 같거나 더 새 버전이다", () => {
  const qv = index.match(/app\.js\?v=([A-Za-z0-9]+)/);
  const cache = sw.match(/var CACHE = CACHE_PREFIX \+ "v([0-9]+)"/);
  assert.ok(qv && cache, "버전 표기를 찾지 못했습니다");
  /* 날짜 접두사는 빌드 날짜다 — 날짜를 고정하면 다음 날 변경이 거짓 실패가 된다(Round 54).
     모양(여덟 자리 날짜 + gc번호)과 번호가 뒤로 가지 않았는지만 본다. */
  const gc = (qv[1].match(/^(\d{8})gc(\d+)$/) || [])[2];
  assert.ok(gc, "index.html ?v= 가 날짜+gc 표기가 아닙니다: " + qv[1]);
  assert.ok(Number(gc) >= 120, "app.js 캐시 번호가 뒤로 갔습니다: " + qv[1]);
  assert.ok(Number(cache[1]) >= 181, "sw.js CACHE 가 올라가지 않았습니다: " + cache[1]);
});
