import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* Round 17 — 잘못 보낸 메시지 취소(대화 피드)와 현황 숫자 표시 경계.

   R16 의 TASK_CANCEL 은 작업함 패널 안의 pending 행에만 작은 '취소' 글자로 있었다.
   대화 화면(메시지를 보낸 자리)에는 아무 취소 버튼이 없었고, running 으로 넘어가면
   사라졌다. 이 파일은 (1) 대화 피드에서 바로 누르는 취소 버튼, (2) running 의 중단 요청,
   (3) "1,234" 같은 꾸민 숫자도 조회수 카드에 그대로 보이는지를 고정한다. */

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

function makeCancel(desired) {
  const source =
    "var cancelRequested = " + JSON.stringify(desired || {}) + ";\n" +
    ["cellText", "scalarCell", "esc", "taskOpenState", "rowKeyHTML", "gcCancelHTML"].map(extractFn).join("\n") +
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
  assert.match(fn, /메시지 중단 요청/);
  assert.match(css, /\.gc-cancel-btn \{/);
  assert.match(css, /min-height: 32px/, "손가락으로 누를 수 있는 크기");
});

test("pending 은 취소, running 은 중단 요청, 끝난 작업은 버튼 없음", () => {
  const api = makeCancel();
  const pending = api.gcCancelHTML({ Id: 7, Status: "pending" });
  assert.match(pending, /data-task-cancel="7"/);
  assert.match(pending, /메시지 취소/);
  assert.match(pending, /data-cancel-arm="정말 취소\?"/);
  assert.match(pending, /잘못 보냈을 때 바로 취소/);

  const running = api.gcCancelHTML({ Id: 8, Status: "running" });
  assert.match(running, /메시지 중단 요청/);
  assert.match(running, /되돌리지 못할 수 있어요/);
  assert.match(running, /data-cancel-arm="정말 중단\?"/);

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
  assert.match(makeCancel({ 8: 1 }).gcCancelHTML({ Id: 8, Status: "running" }), /중단 요청 접수됨/);
});

test("취소 확인(두 번째 누름)은 버튼이 스스로 정한 문구로 바뀐다", () => {
  const fn = extractFn("bindTaskCancel");
  assert.match(fn, /b\.getAttribute\("data-cancel-arm"\)/);
});

function makeCancelTask(status) {
  const calls = { posts: [], toasts: [], live: [], saved: 0, rendered: 0 };
  const source =
    "var cancelRequested = {};\n" +
    "var tasks = [{ Id: \"7\", Status: " + JSON.stringify(status) + ", Task: \"테스트 작업\", __k: \"0~7~\" },\n" +
    "  { Id: \"8\", Status: " + JSON.stringify(status) + ", Task: \"테스트 작업\", __k: \"1~8~\" },\n" +
    "  { Id: \"9\", Status: " + JSON.stringify(status) + ", Task: \"테스트 작업\", __k: \"2~9~\" }];\n" +
    [
      "cellText", "scalarCell", "taskOpenState",
      "findTaskRow", "cancelTask",
    ].map(extractFn).join("\n") +
    "\nreturn cancelTask;";
  const fn = new Function(
    "taskIdOk", "beginBusyButton", "postTask", "pushToast", "addLive",
    "renderPanel", "refreshTasksSoon", "saveCancelRequested", "taskTitle",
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
    (t) => String(t.Task)
  );
  return { fn, calls };
}

test("pending·running 모두 TASK_CANCEL 행을 만들고, 끝난 작업은 보내지 않는다", () => {
  const pending = makeCancelTask("pending");
  pending.fn(7, "0~7~", {});
  assert.deepEqual(pending.calls.posts, [{ text: "[서브봇] TASK_CANCEL #7", room: "ceo" }]);
  assert.match(pending.calls.toasts[0], /취소 요청을 접수/);

  const running = makeCancelTask("running");
  running.fn(8, "1~8~", {});
  assert.deepEqual(running.calls.posts, [{ text: "[서브봇] TASK_CANCEL #8", room: "ceo" }]);
  assert.match(running.calls.toasts[0], /중단 요청을 접수/);
  assert.match(running.calls.toasts[0], /되돌리지 못할 수/);

  for (const status of ["done", "failed", "canceled"]) {
    const finished = makeCancelTask(status);
    finished.fn(9, "2~9~", {});
    assert.equal(finished.calls.posts.length, 0, status);
    assert.match(finished.calls.toasts[0], /이미 끝난 작업/);
  }
});

test("작업함 목록의 취소 버튼도 running 에서 보인다", () => {
  const item = extractFn("taskItemHTML");
  assert.match(item, /openState/, "pending·running 을 같은 조건으로");
  assert.match(item, /taskOpenState\(t\)/, "판정은 공통 헬퍼로");
  assert.match(item, /data-cancel-arm/);
});

/* ── 현황 숫자 ──────────────────────────────────────────────── */

function makeCounts() {
  return new Function(
    ["esc", "dashCount"].map(extractFn).join("\n") + "\nreturn { dashCount: dashCount };"
  )();
}

test("조회수 숫자는 쉼표가 붙어 와도 그대로 보인다", () => {
  const api = makeCounts();
  assert.equal(api.dashCount(1234, "회"), "1,234회");
  assert.equal(api.dashCount("1,234", "회"), "1,234회");
  assert.equal(api.dashCount(" 1234 ", "회"), "1,234회");
  assert.equal(api.dashCount(0, "회"), "0회");
  assert.equal(api.dashCount("", "회"), "—");
  assert.equal(api.dashCount(null, "회"), "—");
  assert.equal(api.dashCount("abc", "회"), "—");
});

test("제거한 성장 추이 카드의 꾸밈 헬퍼(dashStat)는 남지 않는다", () => {
  /* 블로그·유튜브 성장 추이 카드는 작업함 Id 45 로 제거됐다. */
  assert.equal(/function dashStat\(/.test(app), false);
});
