import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { kstDayText } from "./lib/kst-day.mjs";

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
  const pad2 = app.match(/var pad2 = function \(n\) \{ return \(n < 10 \? "0" : ""\) \+ n; \};/);
  assert.ok(pad2, "pad2 도우미를 찾지 못했습니다");
  /* 경품 마감 '오늘'은 KST(kstToday)다 — 그 의존(KFMT·WD·kst)도 함께 떠 온다(Round 43).
     Round 76 — KFMT 는 `Intl` 실패를 삼키는 IIFE 로 바뀌었고(폴백 `kstUtcParts`), 떠 오는 단위도
     그 형태를 따라야 한다. */
  const kfmt = app.match(/var KFMT = \(function \(\) \{[\s\S]*?\n  \}\)\(\);/);
  const wd = app.match(/var WD = \{ Sun:[^;]+;/);
  const wdOrder = app.match(/var WD_ORDER = \[[^\]]+\];/);
  assert.ok(kfmt && wd && wdOrder, "KST 시계 정의를 찾지 못했습니다");
  const source =
    pad2[0] + "\n" + kfmt[0] + "\n" + wd[0] + "\n" + wdOrder[0] + "\n" +
    extractFn("kstUtcParts") + "\n" +
    extractFn("kst") + "\n" + extractFn("kstToday") + "\n" +
    "var evState = " + JSON.stringify({ owner: "all", status: "all", items: [], updated: "", error: "", loaded: true, ...initial }) + ";\n" +
    'var EV_STATUS_ORDER = ["당첨", "발표대기", "응모완료", "미당첨", "기타"];\n' +
    'var EV_OWNER_CHOICES = [{ key: "all", label: "전체" }, { key: "오공", label: "오공" }, { key: "우현", label: "우현" }];\n' +
    /* 마감 연도 범위 — evDueDate 가 백엔드·검사기와 같은 1900~2100 을 본다(Round 41). */
    "var EV_DUE_YEAR_MIN = 1900, EV_DUE_YEAR_MAX = 2100;\n" +
    /* 추첨일 자리 표기 — 백엔드·검사기와 같은 목록(Round 48). */
    'var EV_DRAW_PLACEHOLDERS = ["미공지", "미정", "없음", "-", "—", "–"];\n' +
    ["esc", "safeUrl", "shortWhen", "emptyStateHTML", "ymd", "evOwnerOf", "evStatusOf", "evRows", "evDateClean", "evDueDate", "evDueRank", "evSort",
      "evCount", "evOwnerCount", "evStatusCount", "ssalFailKind", "ssalFailReason", "evDrawText",
      "evRowHTML", "eventsHTML", "evFiltersHTML", "evSummaryHTML"].map(extractFn).join("\n") +
    "\nreturn { state: evState, eventsHTML: eventsHTML, evRowHTML: evRowHTML, evOwnerOf: evOwnerOf, evStatusOf: evStatusOf," +
    " evRows: evRows, evSort: evSort, evFiltersHTML: evFiltersHTML, evSummaryHTML: evSummaryHTML };";
  return new Function(source)();
}

const ROWS = [
  { id: "1", owner: "우현", event: "환경 퀴즈", deadline: kstDayText(5), draw_date: "2026-12-11", status: "발표대기", link: "https://form.naver.com/x", note: "온누리상품권" },
  { id: "2", owner: "오공", event: "만족도 조사", deadline: kstDayText(-3), draw_date: "2026-12-18", status: "응모완료", link: "https://survey.gg.go.kr/y", note: "네이버페이" },
  { id: "3", owner: "오공", event: "경품 당첨된 건", deadline: kstDayText(-10), draw_date: "2026-12-02", status: "당첨", link: "", note: "" },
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
  const dueMmDd = ROWS[0].deadline.slice(5, 7) + "/" + ROWS[0].deadline.slice(8, 10);
  assert.match(htmlRow, new RegExp("마감 " + dueMmDd.replace("/", "\\/")));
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
    deadline: kstDayText(5), status: "응모완료", link: "javascript:alert(1)", note: "<script>bad()</script>",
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

  const broken = makeEvents({ items: [], loaded: false, error: "load" });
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

/* ── Round 21 — 정확성·논리: 필터·배지 정합성 ───────────────────────── */

test("칩 숫자는 반대쪽 필터를 반영한다 — 담당을 고르면 상태 숫자가 그 담당 안의 수", () => {
  const ev = makeEvents({ items: ROWS });
  ev.state.owner = "오공";
  /* 오공 행은 만족도 조사(응모완료)·경품 당첨된 건(당첨) 둘뿐 */
  assert.match(ev.evSummaryHTML(), /당첨 <b>1<\/b>/);
  assert.match(ev.evSummaryHTML(), /응모완료 <b>1<\/b>/);
  assert.doesNotMatch(ev.evSummaryHTML(), /발표대기/, "그 담당에 없는 상태 칩은 보이지 않는다");

  /* 상태를 고르면 담당 숫자가 그 상태 안의 수가 된다. */
  ev.state.owner = "all";
  ev.state.status = "응모완료";
  assert.match(ev.evFiltersHTML(), /전체 <b>1<\/b>/);
  assert.match(ev.evFiltersHTML(), /오공 <b>1<\/b>/);
  assert.match(ev.evFiltersHTML(), /우현 <b>0<\/b>/);
});

test("지금 걸러 둔 상태는 0건이 돼도 칩이 남아 해제할 수 있다", () => {
  const ev = makeEvents({ items: ROWS });
  ev.state.owner = "우현";
  ev.state.status = "응모완료";   /* 우현에게는 응모완료가 없다 */
  assert.equal(ev.evRows().length, 0);
  assert.match(ev.eventsHTML(), /이 조건에 맞는 이벤트가 없습니다/);
  assert.match(ev.evSummaryHTML(), /응모완료 <b>0<\/b>/, "해제할 칩이 사라졌습니다");
});

test("같은 상태 안에서 지난 마감은 앞으로 올 마감 뒤로 간다", () => {
  /* 마감을 고정 날짜로 적으면 그 날이 지나는 순간 테스트가 뒤집힌다(2026-12-06 이 지나자 실제로
     '지난 응모'와 순서가 바뀌었다). 판정 기준인 **한국 오늘**에서 상대 날짜를 만든다. */
  const kstDayText = (offset) => {
    const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
    return new Date(Date.parse(today + "T00:00:00Z") + offset * 86400000).toISOString().slice(0, 10);
  };
  const rows = [
    { id: "a", owner: "오공", event: "지난 응모", deadline: kstDayText(-5), status: "응모완료" },
    { id: "b", owner: "오공", event: "이번 주 응모", deadline: kstDayText(3), status: "응모완료" },
    { id: "c", owner: "오공", event: "마감 없음", deadline: "", status: "응모완료" },
  ];
  const ev = makeEvents({ items: rows });
  assert.deepEqual(ev.evSort(rows).map((r) => r.id), ["b", "a", "c"]);
});

test("이전에 받은 목록이 있으면 갱신 실패에도 마지막 목록을 보여 준다", () => {
  const ev = makeEvents({ items: ROWS, error: "load" });
  const html = ev.eventsHTML();
  assert.match(html, /갱신하지 못했습니다/, "갱신 실패 안내가 없습니다");
  assert.match(html, /환경 퀴즈/, "마지막으로 받은 목록을 숨겼습니다");
  const never = makeEvents({ items: [], loaded: false, error: "load" });
  assert.match(never.eventsHTML(), /불러오지 못했어요/);
});

test("실패한 읽기는 5분 캐시를 태우지 않고 30초 뒤 다시 시도한다", () => {
  const load = extractFn("loadEvents");
  assert.match(load, /DASH_VIEW_TTL_MS \+ 30000/, "실패 재시도 간격이 없습니다");
  const news = extractFn("loadNewsAnalyses");
  /* Round 38 — 뉴스 결과 재읽기도 실패를 5분 캐시에 태우지 않고, 429 는 더 길게 물러난다. */
  assert.match(news, /NEWS_ANALYSIS_TTL_MS \+ noteNewsAnalyses\(false/, "뉴스도 같은 규칙을 써야 합니다");
  /* Round 39 — 429 구분은 공용 실패 수 규칙(`nextBackoffFails`) 한 곳에 있고,
     결과 재읽기와 watch 가 같은 규칙을 쓴다. */
  assert.match(extractFn("nextBackoffFails"), /=== 429/, "429 를 구분해 백오프한다");
  assert.match(extractFn("noteNewsAnalyses"), /nextBackoffFails\(/, "공용 규칙을 써야 합니다");
});
