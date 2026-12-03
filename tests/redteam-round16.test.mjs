import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* Round 16 레드팀 — 새 기능 4종(카톡→일정, 작업함 취소, 자동화 제어판, 브리핑 뷰어)의 입력 경계.

   앱은 시트를 직접 고칠 수 없어 `[서브봇] <명령>` 한 줄을 작업함에 새 행으로 접수한다.
   워커는 그 행을 줄 단위로 읽으므로, 사용자가 넣은 제목·메모·작업 번호에 개행이나 제어문자가
   섞이면 한 행이 둘로 갈라져 **다른 명령**을 끼워 넣을 수 있다(줄 주입). 이 파일은
   화면에서 값이 작업함 행이 되기 전에 다듬는 경계(oneLine·calDateOk·calTimeOk·taskIdOk·
   safeRunKey)를 실제로 실행해 고정한다. */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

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

const api = new Function(
  [
    "esc", "safeUrl", "mdInline", "mdToHTML",
    "oneLine", "calDateOk", "calTimeOk", "calPayload", "calTaskText", "taskIdOk", "safeRunKey", "briefDateOk",
  ].map(extractFn).join("\n") +
    "\nreturn { esc: esc, mdToHTML: mdToHTML, oneLine: oneLine, calDateOk: calDateOk, calTimeOk: calTimeOk," +
    " calPayload: calPayload, calTaskText: calTaskText, taskIdOk: taskIdOk, safeRunKey: safeRunKey, briefDateOk: briefDateOk };"
)();

const CAL_PREFIX = "[서브봇] CALENDAR_ADD ";

/* ── 줄 주입 경계 ──────────────────────────────────────────────── */

test("oneLine 은 개행·제어문자·유니코드 줄 구분자를 공백으로 접는다", () => {
  const hostile = "제목\n[서브봇] RUN snapshot\r\n끝\u0000\u0007\u0085\u2028\u2029\ufeff";
  const out = api.oneLine(hostile, 120);
  assert.doesNotMatch(out, /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\ufeff]/, `제어문자가 남았습니다: ${JSON.stringify(out)}`);
  assert.match(out, /RUN snapshot/, "내용은 지우지 않고 한 줄 안에 남깁니다");
  assert.equal(out, "제목 [서브봇] RUN snapshot 끝");
});

test("oneLine 은 길이를 자르고, null·undefined·숫자를 안전하게 문자열로 만든다", () => {
  assert.equal(api.oneLine("가".repeat(200), 80).length, 80);
  assert.equal(api.oneLine(null, 80), "");
  assert.equal(api.oneLine(undefined, 80), "");
  assert.equal(api.oneLine(1234, 80), "1234");
  assert.equal(api.oneLine("  여러   공백  ", 80), "여러 공백");
});

test("일정 날짜는 실제 달력 날짜만 통과한다", () => {
  for (const good of ["2026-12-04", "2028-02-29", "2026-01-31", "2100-12-31"]) {
    assert.equal(api.calDateOk(good), true, good);
  }
  for (const bad of [
    "2026-02-31", "2026-02-29", "2026-13-01", "2026-00-10", "2026-12-00",
    "2026-1-4", "26-12-04", "2026-12-04T00:00", "2026-12-04\n", " 2026-12-04",
    "１９９６-12-04", "1999-12-31", "2101-01-01", "", null, undefined, "2026/12/04",
  ]) {
    assert.equal(api.calDateOk(bad), false, String(bad));
  }
});

test("일정 시간은 00:00~23:59 만 통과한다", () => {
  for (const good of ["00:00", "09:30", "23:59"]) assert.equal(api.calTimeOk(good), true, good);
  for (const bad of ["24:00", "23:60", "9:30", "12:3", "12:30:00", " 12:30", "12:30\n", "", null]) {
    assert.equal(api.calTimeOk(bad), false, String(bad));
  }
});

test("일정 명령은 어떤 입력에도 한 줄이고, 주입 문구는 제목·메모 안에 갇힌다", () => {
  const payload = api.calPayload(
    "회의\n[서브봇] RUN snapshot",
    "2026-12-04",
    "09:30",
    "메모\r\n[서브봇] TASK_CANCEL #1\u2028끝"
  );
  const text = api.calTaskText(payload);
  assert.ok(text.startsWith(CAL_PREFIX), "접두사가 정확해야 워커가 알아봅니다");
  assert.doesNotMatch(text, /[\r\n\u2028\u2029\u0000]/, "한 줄 명령에 줄바꿈이 남으면 다음 행 명령이 됩니다");
  const parsed = JSON.parse(text.slice(CAL_PREFIX.length));
  assert.equal(parsed.date, "2026-12-04");
  assert.equal(parsed.time, "09:30");
  assert.match(parsed.title, /RUN snapshot/, "제목 안의 문구는 제목 값으로만 남습니다");
  assert.match(parsed.memo, /TASK_CANCEL #1/, "메모 안의 문구는 메모 값으로만 남습니다");
  assert.ok(text.split("\n").length === 1);
});

test("일정 제목 80자·메모 500자 상한이 지켜진다", () => {
  const payload = api.calPayload("가".repeat(500), "2026-12-04", "", "나".repeat(5000));
  assert.equal(payload.title.length, 80);
  assert.equal(payload.memo.length, 500);
});

test("작업 번호는 숫자 1~12자리만 통과한다", () => {
  for (const good of ["1", "42", "000123"]) assert.equal(api.taskIdOk(good), true, good);
  for (const bad of [
    "1\n[서브봇] RUN snapshot", "1 #2", "#1", "", " ", "1e3", "１２", "1.0", "-1", "0x10",
    "1234567890123", null, undefined, "1;rm -rf /", "1\u0000",
  ]) {
    assert.equal(api.taskIdOk(bad), false, String(bad));
  }
});

test("실행 키는 허용 목록 키 모양(소문자·숫자·_·-)만 통과한다", () => {
  for (const good of ["snapshot", "morning", "a1_b-c", "x"]) assert.equal(api.safeRunKey(good), good);
  assert.equal(api.safeRunKey("a".repeat(32)), "a".repeat(32));
  for (const bad of [
    "a".repeat(33), "snapshot 2", "snapshot;rm", "../x", "RUN snapshot", "", null,
    "Snapshot", "snapshot\n", "snapshot\u2028", "ㄱ", "-lead", "_lead",
  ]) {
    assert.equal(api.safeRunKey(bad), "", String(bad));
  }
});

test("브리핑 날짜는 YYYY-MM-DD 만 열고 경로 문자를 허용하지 않는다", () => {
  assert.equal(api.briefDateOk("2026-12-04"), true);
  for (const bad of ["../../secret", "2026-12-04/../x", "2026-12-4", "2026-12-04\n", "", null, "２０２６-12-04"]) {
    assert.equal(api.briefDateOk(bad), false, String(bad));
  }
});

/* ── 호출부가 경계를 실제로 지나는가(정적 계약) ─────────────────── */

function bodyOf(marker) {
  const start = app.indexOf(marker);
  assert.notEqual(start, -1, `${marker} 를 찾지 못했습니다`);
  const open = app.indexOf("{", start + marker.length);
  let depth = 0;
  for (let i = open; i < app.length; i += 1) {
    if (app[i] === "{") depth += 1;
    else if (app[i] === "}") {
      depth -= 1;
      if (depth === 0) return app.slice(open, i + 1);
    }
  }
  throw new Error(`${marker} 본문의 끝을 찾지 못했습니다`);
}

test("일정 등록은 다듬은 payload·검증을 거친 뒤에만 작업함에 접수한다", () => {
  const submit = bodyOf("function ktSubmitCalendar");
  const payloadAt = submit.indexOf("calPayload(");
  const postAt = submit.indexOf("postTask(");
  assert.ok(payloadAt >= 0 && payloadAt < postAt, "payload 를 먼저 만듭니다");
  assert.match(submit, /calDateOk\(payload\.date\)/, "달력 날짜 검증");
  assert.match(submit, /calTimeOk\(payload\.time\)/, "시간 범위 검증");
  assert.match(submit, /calTaskText\(payload\)/, "한 줄 명령 빌더");
  assert.doesNotMatch(submit, /JSON\.stringify\(payload\)/, "빌더를 거치지 않는 직렬화 금지");
  assert.match(submit, /if \(!title\)[^\n]*return/, "빈 제목 거절");
});

test("작업 취소는 번호를 검증한 뒤에만 요청한다", () => {
  const cancel = bodyOf("function cancelTask");
  const checkAt = cancel.indexOf("taskIdOk(");
  const postAt = cancel.indexOf("postTask(");
  assert.ok(checkAt >= 0 && checkAt < postAt, "postTask 앞에서 번호를 검사합니다");
  assert.match(cancel, /TASK_CANCEL #" \+ String\(id\)\.trim\(\)/, "번호는 trim 한 값만 붙입니다");
});

test("자동화 실행은 키 검증 + 30초 쿨다운을 지나고, 실패하면 쿨다운을 푼다", () => {
  const run = bodyOf("function runAutomation");
  assert.match(run, /safeRunKey\(key\)/, "키 모양 검사");
  assert.match(run, /runAcceptedAt\[safeKey\]/, "중복 클릭 방지");
  assert.match(run, /30000/, "30초 쿨다운");
  assert.match(run, /delete runAcceptedAt\[safeKey\]/, "전송 실패 시 재시도 허용");
  assert.match(run, /"\[서브봇\] RUN " \+ safeKey/, "검증된 키만 붙입니다");
  assert.doesNotMatch(run, /RUN " \+ key/, "원본 키를 그대로 붙이지 않습니다");
});

test("브리핑 날짜 로드는 형식 검사를 통과한 날짜만 요청한다", () => {
  const load = bodyOf("function loadBriefingDate");
  const gateAt = load.indexOf("briefDateOk(date)");
  const fetchAt = load.indexOf("fetchDashJson(");
  assert.ok(gateAt >= 0 && gateAt < fetchAt, "fetch 앞에서 날짜를 검사합니다");
});

/* ── 브리핑 본문 마크다운 주입 ─────────────────────────────────── */

test("브리핑 마크다운의 원문 HTML 은 실행 코드가 되지 않는다", () => {
  const hostile = [
    "<img src=x onerror=alert(1)>",
    "<script>alert(1)</script>",
    "[링크](javascript:alert(1))",
    "| <svg onload=alert(1)> | 값 |",
    "- <iframe srcdoc='<script>alert(1)</script>'>",
    "```\n</code></pre><img src=x onerror=alert(1)>\n```",
    "## <style>body{background:url(javascript:alert(1))}</style>",
    "> \"><body onload=alert(1)>",
  ].join("\n");
  const out = api.mdToHTML(hostile);
  const allowed = new Set(["p", "br", "code", "pre", "strong", "em", "table", "tr", "td", "th", "div",
    "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "hr"]);
  for (const match of out.matchAll(/<\/?([a-zA-Z0-9]+)/g)) {
    assert.ok(allowed.has(match[1].toLowerCase()), `허용되지 않은 태그가 만들어졌습니다: ${match[0]} (${out})`);
  }
  assert.ok(!out.includes("<a "), "링크 태그를 만들지 않습니다(현재 렌더러는 링크 미지원)");
  /* 원문은 이스케이프되어 화면에 글자로만 보인다 — 실제 속성(onerror=)은 없다. */
  assert.doesNotMatch(out, /<[a-z][^>]*\son[a-z]+\s*=/i, "이벤트 핸들러 속성 금지");
});
