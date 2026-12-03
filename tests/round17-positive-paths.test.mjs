import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* Round 17 — 정확성·논리 5사이클: **정상 사용을 오탐하지 않는지** 확인한다.

   R16 에서 넣은 입력 경계(oneLine·calDateOk·calTimeOk·30초 쿨다운)는 나쁜 입력을 막는 데는
   성공했지만, 경계가 너무 좁으면 평범한 일정·재시도까지 막는다. 이 파일은
   - 실제 달력(평년 2/28 · 윤년 2/29 · 2100 평년), 00:00~23:59, 종일(시간 비움)
   - 서로 다른 일정을 연달아 접수
   - 자동화 실행 키별 30초 쿨다운(다른 키는 영향 없음, 전송 실패 시 즉시 해제)
   를 실제로 실행해 고정한다. */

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

function bodyOf(name) {
  const fn = extractFn(name);
  return fn.slice(fn.indexOf("{") + 1, fn.lastIndexOf("}"));
}

const names = ["oneLine", "calDateOk", "calTimeOk", "calPayload", "calTaskText", "taskIdOk", "safeRunKey", "briefDateOk"];
const api = new Function(
  names.join(",\n") +
    "\n" +
    names.map(extractFn).join("\n") +
    "\nreturn {" +
    names.map((n) => `${n}: ${n}`).join(", ") +
    "};"
)();

const CAL_PREFIX = "[서브봇] CALENDAR_ADD ";

/* ── 정상 날짜·시간을 막지 않는다 ───────────────────────────────────── */

test("평년 2/28·윤년 2/29·월말 날짜는 모두 통과한다", () => {
  for (const good of [
    "2026-02-28", "2027-02-28", "2100-02-28", "2000-02-29",
    "2024-02-29", "2028-02-29", "2026-04-30", "2026-06-30", "2026-12-31",
  ]) {
    assert.equal(api.calDateOk(good), true, good);
  }
  for (const bad of ["2026-02-29", "2027-02-29", "2100-02-29", "2026-04-31", "2026-06-31"]) {
    assert.equal(api.calDateOk(bad), false, bad);
  }
});

test("00:00·09:30·23:59 는 통과하고 종일(시간 비움)은 시간 검사를 건너뛴다", () => {
  for (const good of ["00:00", "09:30", "23:59"]) assert.equal(api.calTimeOk(good), true, good);
  const allDay = api.calPayload("치과", "2026-12-04", "", "오전 예약");
  assert.equal(allDay.time, "");
  /* ktSubmitCalendar 의 실제 조건: 시간이 비어 있으면 형식 검사를 하지 않는다. */
  const rejectsAllDay = Boolean(allDay.time) && !api.calTimeOk(allDay.time);
  assert.equal(rejectsAllDay, false, "종일 일정이 '시간 형식 오류'로 막히면 안 됩니다");
});

/* ── 연속 접수 ─────────────────────────────────────────────────────── */

test("서로 다른 일정 두 건을 연달아 접수해도 각각 한 줄의 독립 명령이 된다", () => {
  const first = api.calPayload("치과", "2026-12-04", "10:30", "스케일링");
  const second = api.calPayload("주하 유치원", "2026-12-05", "", "준비물 챙기기");
  const line1 = api.calTaskText(first);
  const line2 = api.calTaskText(second);
  assert.notEqual(line1, line2);
  for (const [line, payload] of [[line1, first], [line2, second]]) {
    assert.ok(line.startsWith(CAL_PREFIX), line);
    assert.equal(line.split("\n").length, 1, "작업함 행은 한 줄이어야 합니다");
    assert.deepEqual(JSON.parse(line.slice(CAL_PREFIX.length)), payload);
  }
});

test("제목 80자·메모 500자에서 이모지가 반토막 나지 않는다", () => {
  const title = api.oneLine("가".repeat(79) + "🎉", 80);
  assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])/.test(title), "짝 없는 서로게이트가 남았습니다");
  assert.ok(!/^[\udc00-\udfff]/.test(title), "뒷반쪽만 남았습니다");
  assert.equal(title, "가".repeat(79));
  assert.equal(api.oneLine("a".repeat(80), 80).length, 80, "경계 안쪽은 그대로");
  assert.equal(api.oneLine("🎉".repeat(50), 5), "🎉🎉", "페어 단위로만 자릅니다");
  assert.equal(api.oneLine("짧은 제목", 80), "짧은 제목");
});

/* ── 자동화 실행 30초 쿨다운 ────────────────────────────────────────── */

function makeRunner() {
  const clock = { now: 1_000_000 };
  const posted = [];
  const toasts = [];
  const busy = [];
  const factory = new Function(
    "safeRunKey", "pushToast", "beginBusyButton", "postTask", "addLive", "setTimeout", "Date",
    "var runAcceptedAt = {};\n" + extractFn("runAutomation") + "\nreturn runAutomation;"
  );
  const nextOk = { value: true };
  const run = factory(
    api.safeRunKey,
    (text) => toasts.push(text),
    (btn, text) => { busy.push(text); btn.disabled = true; return () => { btn.disabled = false; }; },
    (text, room, done) => { posted.push({ text, room }); done(nextOk.value); },
    () => {},
    () => {},
    { now: () => clock.now }
  );
  return { run, clock, posted, toasts, busy, nextOk };
}

function button() {
  return { disabled: false, textContent: "▶ 실행" };
}

test("같은 실행 키는 30초 안에서만 막고, 30초가 지나면 다시 접수한다", () => {
  const { run, clock, posted, toasts } = makeRunner();
  const btn = button();

  run("snapshot", "스냅샷", btn);
  assert.deepEqual(posted.map((p) => p.text), ["[서브봇] RUN snapshot"]);
  assert.equal(posted[0].room, "ceo", "작업함 경로로만 접수");

  clock.now += 29_999;
  run("snapshot", "스냅샷", button());
  assert.equal(posted.length, 1, "29.999초는 아직 중복 접수 방지 구간");
  assert.match(toasts.at(-1), /30초/);

  clock.now += 1;
  run("snapshot", "스냅샷", button());
  assert.equal(posted.length, 2, "정확히 30초 뒤에는 정상 재시도");
  assert.equal(toasts.filter((t) => /30초/.test(t)).length, 1);
});

test("다른 실행 키는 서로의 쿨다운에 걸리지 않는다", () => {
  const { run, clock, posted } = makeRunner();
  run("snapshot", "스냅샷", button());
  clock.now += 1_000;
  run("nightly", "야간 정제", button());
  clock.now += 1_000;
  run("archive", "아카이브 정리", button());
  assert.deepEqual(posted.map((p) => p.text), [
    "[서브봇] RUN snapshot",
    "[서브봇] RUN nightly",
    "[서브봇] RUN archive",
  ]);
});

test("전송이 실패하면 쿨다운을 즉시 풀어 바로 다시 시도할 수 있다", () => {
  const { run, clock, posted, toasts, nextOk } = makeRunner();
  nextOk.value = false;
  run("snapshot", "스냅샷", button());
  assert.equal(posted.length, 1);
  assert.match(toasts.at(-1), /보내지 못했습니다/);

  nextOk.value = true;
  clock.now += 1_000; /* 30초가 지나지 않았어도 실패했으므로 재시도 가능해야 한다 */
  run("snapshot", "스냅샷", button());
  assert.equal(posted.length, 2);
});

test("실행 키 모양이 틀리면 작업함에 아무것도 보내지 않는다", () => {
  const { run, posted, toasts } = makeRunner();
  for (const bad of ["", "SNAPSHOT", "snapshot;rm", "../snapshot", "snapshot rm", "가".repeat(3)]) {
    run(bad, "나쁜 키", button());
  }
  assert.equal(posted.length, 0);
  /* 빈 키는 버튼 클릭이 없는 것과 같아 조용히 돌아간다 — 나머지 5개는 안내를 남긴다. */
  assert.equal(toasts.length, 5);
});

/* ── 일정 접수 흐름의 상태 복구(정적 계약) ──────────────────────── */

test("일정 접수는 성공·실패 모두에서 busy 를 풀고, 확인 시트 없이는 보내지 않는다", () => {
  const submit = bodyOf("ktSubmitCalendar");
  assert.match(submit, /calState\.busy = true/);
  const resetAt = submit.indexOf("calState.busy = false");
  assert.ok(resetAt > 0, "busy 를 푸는 자리가 없습니다");
  assert.ok(submit.indexOf("if (!ok)") > resetAt, "실패 분기보다 먼저 busy 를 풉니다");
  assert.match(submit, /postTask\(text, "ceo"/);
  assert.equal((submit.match(/postTask\(/g) || []).length, 1, "접수는 한 경로로만");

  /* 목록 버튼은 모달만 연다 — 목록에서 바로 작업함 행을 만들지 않는다. */
  const open = bodyOf("ktOpenCalendar");
  assert.doesNotMatch(open, /postTask\(/, "확인 시트 없이 등록하지 않습니다");

  /* 쿨다운은 키별로만 — 전역 잠금이면 다른 자동화까지 막힌다. */
  const run = bodyOf("runAutomation");
  assert.match(run, /runAcceptedAt\[safeKey\]/);
  assert.doesNotMatch(run, /runAcceptedAt\["?"?\]\s*&&/, "전역 쿨다운이 아닙니다");
});
