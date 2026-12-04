import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* Round 17 — 잘못 보낸 메시지 취소(대화 피드)와 현황 숫자 표시 경계.

   R16 의 TASK_CANCEL 은 작업함 패널 안의 pending 행에만 작은 '취소' 글자로 있었다.
   대화 화면(메시지를 보낸 자리)에는 아무 취소 버튼이 없었다. 이 파일은 (1) 대화 피드에서
   바로 누르는 취소 버튼, (2) running 행은 워커가 되돌리지 않으므로 '중단 불가'로 남기는
   정책(Round 35 에서 중단 요청 버튼을 없앸다), (3) "1,234" 같은 꾸민 숫자도 조회수 카드에
   그대로 보이는지를 고정한다. */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");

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

/* Round 36 — 상태 정본(statusKeyOf)은 별칭표와 함께 들어간다.
   Round 39 — 제거 정규식까지 생성 블록 안에 있으므로 블록을 통째로 싣는다. */
const statusHelpers =
  app.match(/\/\* @generated:status-aliases[\s\S]*?\/\* @end:status-aliases \*\//)[0] + "\n" +
  app.match(/var STATUS_ALIAS = \(function \(\) \{[\s\S]*?\n  \}\)\(\);/)[0] + "\n" +
  extractFn("statusKeyOf");

function makeCancel(desired) {
  const source =
    "var cancelRequested = " + JSON.stringify(desired || {}) + ";\n" +
    /* Round 34 — 취소 거절('중단 불가') 판정은 모든 카드가 같은 헬퍼를 쓴다. */
    "var cancelRefused = {};\nvar CANCEL_STATE_TTL_MS = 10 * 60 * 1000;\nvar CANCEL_REFUSED_TTL_MS = 24 * 60 * 60 * 1000;\n" +
    /* Round 38 — 기억 판정은 persistedMemory 가 맡는다(엔진은 round38 테스트가 고정). 여기서는 읽기 대역만 둔다. */
    "var cancelMemory = { at: function (id) { var k = taskIdKey(id), at = Number(cancelRequested[k]) || 0; "
    + "if (!at) return 0; if (Date.now() - at >= CANCEL_STATE_TTL_MS) { delete cancelRequested[k]; return 0; } return at; }, "
    + "remember: function (id) { cancelRequested[taskIdKey(id)] = Date.now(); }, save: function () {}, load: function () {}, prune: function () { return false; } };\n" +
    "var cancelRefusedMemory = { at: function (id) { var k = taskIdKey(id), at = Number(cancelRefused[k]) || 0; "
    + "if (!at) return 0; if (Date.now() - at >= CANCEL_REFUSED_TTL_MS) { delete cancelRefused[k]; return 0; } return at; }, "
    + "remember: function (id) { cancelRefused[taskIdKey(id)] = Date.now(); }, save: function () {}, load: function () {}, prune: function () { return false; } };\n" +
    statusHelpers + "\n" +
    ["cellText", "scalarCell", "esc", "taskOpenState", "rowKeyHTML", "taskIdKey", "cancelRefusalAt", "gcCancelHTML"].map(extractFn).join("\n") +
    "\nfunction isCancelRequested(t) { return !!(t && cancelRequested[String(t.Id)]); }" +
    "\nreturn { gcCancelHTML: gcCancelHTML };";
  return new Function(source)();
}

test("대화 피드의 대기 카드에 '메시지 취소' 버튼이 붙는다", () => {
  const turn = extractFn("gcTaskTurnHTML");
  assert.match(turn, /gcCancelHTML\(t\)/, "대기 안내 아래에 취소 버튼을 그립니다");
  const fn = extractFn("gcCancelHTML");
  assert.match(fn, /data-task-cancel="' \+ esc\(t\.Id\)/);
  assert.match(fn, /메시지 취소/);
  /* Round 35 — running 은 워커가 되돌리지 않으므로 중단 요청 버튼 대신 '중단 불가' 안내를 둔다. */
  assert.match(fn, /중단하지 못했어요/);
  assert.match(css, /\.gc-cancel-btn \{/);
  assert.match(css, /min-height: 32px/, "손가락으로 누를 수 있는 크기");
});

test("pending 은 취소, running 은 '중단 불가', 끝난 작업은 버튼 없음", () => {
  const api = makeCancel();
  const pending = api.gcCancelHTML({ Id: 7, Status: "pending" });
  assert.match(pending, /data-task-cancel="7"/);
  assert.match(pending, /메시지 취소/);
  assert.match(pending, /data-cancel-arm="정말 취소\?"/);
  assert.match(pending, /잘못 보냈을 때 바로 취소/);

  /* 워커(`cancel_reply`)는 pending 이 아닌 행의 취소를 거절한다 — 이미 시작된 행에 버튼을 두면
     누를 때마다 TASK_CANCEL 행만 늘고 또 거절된다(Round 35 정책). */
  const running = api.gcCancelHTML({ Id: 8, Status: "running" });
  assert.match(running, /중단하지 못했어요/);
  assert.doesNotMatch(running, /data-task-cancel/);
  assert.doesNotMatch(running, /data-cancel-arm/);

  for (const status of ["done", "failed", "canceled", "cancelled", ""]) {
    assert.equal(api.gcCancelHTML({ Id: 9, Status: status }), "", status);
  }
  assert.equal(api.gcCancelHTML(null), "");
});

test("이미 요청한 작업은 버튼 대신 '요청 접수됨'을 보여 준다", () => {
  const api = makeCancel({ 7: 1 });
  const html = api.gcCancelHTML({ Id: 7, Status: "pending" });
  assert.doesNotMatch(html, /data-task-cancel/, "두 번 접수하지 않게 버튼을 숨깁니다");
  assert.match(html, /취소 요청 접수됨/);
  /* running 은 요청을 접수할 수 있는 상태가 아니다 — 접수됨이 아니라 '중단 불가'로 남는다. */
  assert.match(makeCancel({ 8: 1 }).gcCancelHTML({ Id: 8, Status: "running" }), /중단하지 못했어요/);
});

test("취소 확인(두 번째 누름)은 버튼이 스스로 정한 문구로 바뀐다", () => {
  const fn = extractFn("bindTaskCancel");
  assert.match(fn, /b\.getAttribute\("data-cancel-arm"\)/);
});

function makeCancelTask(status) {
  const calls = { posts: [], toasts: [], live: [], saved: 0, rendered: 0 };
  const source =
    "var cancelRequested = {};\nvar cancelRefused = {};\nvar CANCEL_KEY = \"jabis-office-task-cancel-v1\";\nvar CANCEL_STATE_TTL_MS = 10 * 60 * 1000;\nvar CANCEL_REFUSED_TTL_MS = 24 * 60 * 60 * 1000;\n" +
    "var cancelMemory = { at: function (id) { var k = taskIdKey(id), at = Number(cancelRequested[k]) || 0; "
    + "if (!at) return 0; if (Date.now() - at >= CANCEL_STATE_TTL_MS) { delete cancelRequested[k]; return 0; } return at; }, "
    + "remember: function (id) { cancelRequested[taskIdKey(id)] = Date.now(); }, save: function () {}, load: function () {}, prune: function () { return false; } };\n" +
    "var cancelRefusedMemory = { at: function (id) { var k = taskIdKey(id), at = Number(cancelRefused[k]) || 0; "
    + "if (!at) return 0; if (Date.now() - at >= CANCEL_REFUSED_TTL_MS) { delete cancelRefused[k]; return 0; } return at; }, "
    + "remember: function (id) { cancelRefused[taskIdKey(id)] = Date.now(); }, save: function () {}, load: function () {}, prune: function () { return false; } };\n" +
    "var tasks = [{ Id: \"7\", Status: " + JSON.stringify(status) + ", Task: \"테스트 작업\", __k: \"0~7~\" },\n" +
    "  { Id: \"8\", Status: " + JSON.stringify(status) + ", Task: \"테스트 작업\", __k: \"1~8~\" },\n" +
    "  { Id: \"9\", Status: " + JSON.stringify(status) + ", Task: \"테스트 작업\", __k: \"2~9~\" }];\n" +
    statusHelpers + "\n" +
    [
      "cellText", "scalarCell", "taskOpenState",
      "findTaskRow", "cancelTargetRow", "taskSendFailureText", "taskIdKey", "cancelRefusalAt", "cancelTask",
      "rememberCancelRequest",
    ].map(extractFn).join("\n") +
    "\nreturn cancelTask;";
  const fn = new Function(
    "taskIdOk", "beginBusyButton", "postTask", "pushToast", "addLive",
    "renderPanel", "refreshTasksSoon", "saveCancelRequested", "taskTitle",
    "stampPastTombstones",
    source
  )(
    () => true,
    () => () => {},
    (text, room, done) => { calls.posts.push({ text, room }); done(true); },
    (text) => calls.toasts.push(text),
    (text) => calls.live.push(text),
    () => { calls.rendered += 1; },
    () => {},
    () => { calls.saved += 1; },
    (t) => String(t.Task),
    (key, id) => Date.now()   /* Round 37 — tombstone 보다 늦은 시각(여기서는 tombstone 없음) */
  );
  return { fn, calls };
}

test("pending 은 TASK_CANCEL 행을 만들고, running·끝난 작업은 보내지 않는다", () => {
  const pending = makeCancelTask("pending");
  pending.fn(7, "0~7~", {});
  assert.deepEqual(pending.calls.posts, [{ text: "[서브봇] TASK_CANCEL #7", room: "ceo" }]);
  assert.match(pending.calls.toasts[0], /취소 요청을 접수/);

  /* 워커가 되돌리지 않는 running 은 요청 자체를 만들지 않는다 — 옛 화면·연타의 마지막 방어선. */
  const running = makeCancelTask("running");
  running.fn(8, "1~8~", {});
  assert.equal(running.calls.posts.length, 0, "running 에는 TASK_CANCEL 행을 만들지 않는다");
  assert.match(running.calls.toasts[0], /중단할 수 없어요/);

  for (const status of ["done", "failed", "canceled"]) {
    const finished = makeCancelTask(status);
    finished.fn(9, "2~9~", {});
    assert.equal(finished.calls.posts.length, 0, status);
    assert.match(finished.calls.toasts[0], /이미 끝난 작업/);
  }
});

test("작업함 목록의 취소 버튼은 pending 에만 붙는다 (running 은 '중단 불가')", () => {
  const item = extractFn("taskItemHTML");
  assert.match(item, /openState/, "pending·running 을 같은 조건으로");
  assert.match(item, /taskOpenState\(t\)/, "판정은 공통 헬퍼로");
  assert.match(item, /var blocked = refused \|\| \(openState === "running"\)/);
  assert.match(item, /중단 불가/);
  assert.match(item, /data-cancel-arm/);
});

/* ── 현황 숫자 ──────────────────────────────────────────────── */

test("블로그 오늘 조회수와 그 숫자 꾸밈 헬퍼는 제거됐다 (2026-12-04 사용자 지시)", () => {
  /* KPI 타일을 없애면서 dashCount 도 쓰는 곳이 없어져 함께 지웠다 — 죽은 코드를 남기지 않는다. */
  assert.equal(/function dashCount\(/.test(app), false);
  assert.doesNotMatch(app, /dash-blog-/);
});

test("제거한 성장 추이 카드의 꾸밈 헬퍼(dashStat)는 남지 않는다", () => {
  /* 블로그·유튜브 성장 추이 카드는 작업함 Id 45 로 제거됐다. */
  assert.equal(/function dashStat\(/.test(app), false);
});
