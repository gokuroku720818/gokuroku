import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* Round 17 — 🎁 경품 이벤트 현황 (오공 · 우현 통합) 카드.

   시트 `Events` 탭(김우현 님과 공유)은 스냅샷 액션이 읽기 전용으로 옮기고, 앱은
   `/api/office/events` 로만 받는다. 이 파일은 그 카드의 계약을 고정한다:
   - 담당(전체/오공/우현)·상태(당첨/발표대기/응모완료/미당첨) 필터
   - 상태 배지와 마감·발표일, 응모 링크(https 만), 메모
   - 시트에서 온 값을 그대로 HTML 로 넣지 않는다(XSS). */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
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

function makeEvents(initial) {
  const source =
    "var evState = " + JSON.stringify({ owner: "all", status: "all", items: [], updated: "", error: "", loaded: true, ...initial }) + ";\n" +
    'var EV_STATUS_ORDER = ["당첨", "발표대기", "응모완료", "미당첨", "기타"];\n' +
    'var EV_OWNER_CHOICES = [{ key: "all", label: "전체" }, { key: "오공", label: "오공" }, { key: "우현", label: "우현" }];\n' +
    ["esc", "safeUrl", "shortWhen", "emptyStateHTML", "evOwnerOf", "evStatusOf", "evRows", "evSort",
      "evCount", "evOwnerCount", "evStatusCount", "evRowHTML", "eventsHTML", "evFiltersHTML", "evSummaryHTML"].map(extractFn).join("\n") +
    "\nreturn { state: evState, eventsHTML: eventsHTML, evRowHTML: evRowHTML, evOwnerOf: evOwnerOf, evStatusOf: evStatusOf," +
    " evRows: evRows, evSort: evSort, evFiltersHTML: evFiltersHTML, evSummaryHTML: evSummaryHTML };";
  return new Function(source)();
}

const ROWS = [
  { id: "1", owner: "우현", event: "환경 퀴즈", deadline: "2026-12-09", draw_date: "2026-12-11", status: "발표대기", link: "https://form.naver.com/x", note: "온누리상품권" },
  { id: "2", owner: "오공", event: "만족도 조사", deadline: "2026-12-04", draw_date: "2026-12-18", status: "응모완료", link: "https://survey.gg.go.kr/y", note: "네이버페이" },
  { id: "3", owner: "오공", event: "경품 당첨된 건", deadline: "2026-12-01", draw_date: "2026-12-02", status: "당첨", link: "", note: "" },
];

test("카드 자리가 대시보드에 있고 목록 API 로만 읽는다", () => {
  for (const id of ["dash-events", "dash-events-filters", "dash-events-summary", "dash-events-list", "dash-events-tag", "dash-events-note", "dash-events-refresh"]) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} 가 index.html 에 없습니다`);
  }
  assert.match(html, /경품 이벤트 현황/);
  assert.match(html, /오공 · 우현 통합/);
  const load = extractFn("loadEvents");
  assert.match(load, /\/api\/office\/events/);
  assert.match(load, /dashViewStart\(/);
  assert.doesNotMatch(load, /raw\.githubusercontent|docs\.google\.com/, "시트·볼트를 브라우저에서 직접 읽지 않습니다");
  assert.match(extractFn("paintDashboard"), /loadEvents\(false\)/);
  assert.match(css, /\.ev-row \{/);
  assert.match(css, /\.ev-status-chip\.st-당첨/);
});

test("담당·상태를 한 이름으로 묶는다", () => {
  const ev = makeEvents({});
  assert.equal(ev.evOwnerOf({ owner: "오공육공" }), "오공");
  assert.equal(ev.evOwnerOf({ owner: "김우현" }), "우현");
  assert.equal(ev.evOwnerOf({ owner: "우현" }), "우현");
  assert.equal(ev.evOwnerOf({ owner: "" }), "기타");
  assert.equal(ev.evStatusOf({ status: "당첨" }), "당첨");
  assert.equal(ev.evStatusOf({ status: "이상한값" }), "기타");
  assert.equal(ev.evStatusOf({}), "기타");
});

test("담당 필터는 오공·우현만 정확히 걸러 낸다", () => {
  const ev = makeEvents({ items: ROWS });
  assert.equal(ev.evRows().length, 3);
  ev.state.owner = "오공";
  assert.deepEqual(ev.evRows().map((r) => r.id), ["2", "3"]);
  ev.state.owner = "우현";
  assert.deepEqual(ev.evRows().map((r) => r.id), ["1"]);
});

test("상태 필터는 응모완료·발표대기·당첨을 구분한다", () => {
  const ev = makeEvents({ items: ROWS });
  ev.state.status = "발표대기";
  assert.deepEqual(ev.evRows().map((r) => r.id), ["1"]);
  ev.state.status = "응모완료";
  assert.deepEqual(ev.evRows().map((r) => r.id), ["2"]);
  ev.state.status = "당첨";
  assert.deepEqual(ev.evRows().map((r) => r.id), ["3"]);
});

test("목록은 당첨 → 발표대기 → 응모완료 순, 같은 상태는 마감 임박 순", () => {
  const ev = makeEvents({ items: ROWS });
  assert.deepEqual(ev.evSort(ROWS).map((r) => r.id), ["3", "1", "2"]);
});

test("행은 상태 배지·마감·발표·메모·응모 링크를 보여 준다", () => {
  const ev = makeEvents({ items: ROWS });
  const htmlRow = ev.evRowHTML(ROWS[0]);
  assert.match(htmlRow, /ev-status[^>]*>발표대기/);
  assert.match(htmlRow, /환경 퀴즈/);
  assert.match(htmlRow, /마감 12\/09/);
  assert.match(htmlRow, /발표 12\/11/);
  assert.match(htmlRow, /온누리상품권/);
  assert.match(htmlRow, /href="https:\/\/form\.naver\.com\/x"/);
  assert.match(htmlRow, /rel="noopener noreferrer"/);
  assert.doesNotMatch(ev.evRowHTML(ROWS[2]), /ev-link/, "링크 없는 이벤트에는 링크 버튼이 없습니다");
});

test("시트에서 온 제목·메모·링크는 이스케이프되고 javascript: 링크는 빠진다", () => {
  const ev = makeEvents({ items: ROWS });
  const hostile = ev.evRowHTML({
    id: "9", owner: "오공", event: '<img src=x onerror="alert(1)">',
    deadline: "2026-12-09", status: "응모완료", link: "javascript:alert(1)", note: "<script>bad()</script>",
  });
  assert.doesNotMatch(hostile, /<img src=x/);
  assert.match(hostile, /&lt;img src=x/);
  assert.doesNotMatch(hostile, /<script>/);
  assert.doesNotMatch(hostile, /javascript:/);
  assert.doesNotMatch(hostile, /ev-link/);
});

test("상태별 건수·담당별 건수와 빈·오류·로딩 문구", () => {
  const ev = makeEvents({ items: ROWS });
  assert.match(ev.evSummaryHTML(), /당첨 <b>1<\/b>/);
  assert.match(ev.evSummaryHTML(), /발표대기 <b>1<\/b>/);
  assert.match(ev.evFiltersHTML(), /전체 <b>3<\/b>/);
  assert.match(ev.evFiltersHTML(), /오공 <b>2<\/b>/);
  assert.match(ev.evFiltersHTML(), /우현 <b>1<\/b>/);
  assert.match(ev.eventsHTML(), /ev-row/);

  const empty = makeEvents({ items: [] });
  assert.match(empty.eventsHTML(), /등록된 경품 이벤트가 없습니다/);

  const broken = makeEvents({ items: [], error: "load" });
  assert.match(broken.eventsHTML(), /불러오지 못했어요/);

  const loading = makeEvents({ items: [], loaded: false, error: "" });
  assert.match(loading.eventsHTML(), /불러오는 중/);
});

test("상태 상수는 한 곳에서만 정의한다(시트 값과 맞춘 순서)", () => {
  assert.match(app, /var EV_STATUS_ORDER = \["당첨", "발표대기", "응모완료", "미당첨", "기타"\];/);
  assert.match(app, /var EV_OWNER_CHOICES = \[\{ key: "all", label: "전체" \}, \{ key: "오공", label: "오공" \}, \{ key: "우현", label: "우현" \}\];/);
});

test("카드 ⟳ 는 카드 다시 읽기와 시트 동기화 접수를 함께 한다", () => {
  const bind = extractFn("bindEventsControls");
  assert.match(bind, /loadEvents\(true\)/, "카드는 /api/office/events 를 바로 다시 읽는다");
  assert.match(bind, /requestEventsSync\(\)/, "시트 동기화 접수도 함께");
});

test("시트 동기화는 safe_run 키 events 를 작업함 RUN 행으로 접수한다", () => {
  const calls = [];
  const toast = [];
  const api = new Function(
    "pushToast", "postTask", "addLive",
    'var runAcceptedAt = {};\n' +
    ["safeRunKey", "requestEventsSync"].map(extractFn).join("\n") +
    "\nreturn { requestEventsSync: requestEventsSync };"
  )(
    (m) => toast.push(m),
    (text, room, done) => { calls.push(text); done(true); },
    () => {}
  );
  api.requestEventsSync();
  assert.deepEqual(calls, ["[서브봇] RUN events"], "허용 키 events 로 접수");
  assert.match(toast.join("\\n"), /시트 동기화도 접수/);
  api.requestEventsSync();
  assert.equal(calls.length, 1, "자동화 버튼과 같은 30초 쿨다운 — 두 번 접수하지 않는다");
});
