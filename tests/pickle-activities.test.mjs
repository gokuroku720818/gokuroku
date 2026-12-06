import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* 📱 폰 피클 활동 내역 카드 계약 —
   본폰(@ajiu1) 피클이 status.enc.json 의 dashboard.pickleActivities 에 올린
   비식별 요약({ time, title, summary, status })을 시간순(최신 먼저)으로 보여 준다.
   브라우저 렌더링은 unlocked-e2e 가 보고, 여기서는 구조·정렬 규칙·이스케이프를 고정한다. */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");

function bodyOf(source, marker) {
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `${marker} 를 찾지 못했습니다`);
  const open = source.indexOf("{", start + marker.length);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  throw new Error(`${marker} 본문의 끝을 찾지 못했습니다`);
}

test("index.html 에 📱 폰 피클 활동 내역 카드가 있다", () => {
  for (const id of ["dash-pickle-acts", "dash-pickle-acts-title", "dash-pickle-acts-list", "dash-pickle-acts-tag", "dash-pickle-acts-note"]) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} 가 index.html에 없습니다`);
  }
  assert.match(html, /📱 폰 피클 활동 내역/);
  assert.match(html, /aria-live="polite"/);
});

test("대시보드는 dashboard.pickleActivities 를 읽어 카드에 그린다", () => {
  const paint = bodyOf(app, "function paintDashboard(");
  assert.match(paint, /paintPickleActivities\(dash && dash\.pickleActivities\)/);
  const fn = bodyOf(app, "function paintPickleActivities(");
  assert.match(fn, /setHTML\(box/, "활동 목록은 setHTML 단일 통로로 그립니다");
  assert.match(fn, /esc\(row\.title\)/);
  assert.match(fn, /esc\(row\.summary\)/);
  assert.doesNotMatch(fn, /innerHTML\s*=/, "innerHTML 직접 대입 금지");
});

test("활동 항목은 최신순 정렬이고 최대 20건으로 자른다", () => {
  const fn = bodyOf(app, "function pickleActivities(");
  assert.match(fn, /out\.sort\(function \(a, b\) \{ return \(b\.at - a\.at\) \|\| \(b\.i - a\.i\); \}\)/,
    "최신순 + 같은 시각은 나중에 온 항목이 먼저여야 합니다");
  assert.match(fn, /PICKLE_ACT_MAX/);
  assert.match(app, /var PICKLE_ACT_MAX = 20;/);
  /* 제목이 빈 행은 버린다 — 빈 줄만 쌓이지 않게. */
  assert.match(fn, /if \(!title\) return;/);
});

test("상태 배지는 완료·진행 중·실패·건너뜀을 구분한다", () => {
  for (const [key, label] of [["done", "완료"], ["running", "진행 중"], ["failed", "실패"], ["skipped", "건너뜀"]]) {
    assert.match(app, new RegExp(`\\b${key}: \\{[^}]*label: "${label}"`), `${key} → ${label} 표기가 없습니다`);
  }
});

test("빈 상태와 카드 스크롤 스타일이 있다", () => {
  const fn = bodyOf(app, "function paintPickleActivities(");
  assert.match(fn, /아직 올라온 활동이 없습니다/);
  assert.match(css, /\.pa-list\s*\{[^}]*max-height/);
});

/* ── Round 21 — 정확성·논리: 활동 내역 정렬·상태 배지 ─────────────── */

function fnSource(name) {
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

function makeActivities() {
  const statusStart = app.indexOf("var PICKLE_ACT_STATUS = {");
  assert.ok(statusStart >= 0);
  const statusEnd = app.indexOf("};", statusStart);
  /* Round 73 — 활동 시각도 화면 공통 파서(`stampMs`)가 읽는다. 계약 상수(오프셋 상한)를
     같이 넣어야 브라우저 밖에서도 같은 답이 나온다. */
  const source =
    "var PICKLE_ACT_MAX = 20;\n" +
    "var INSTANT_OFFSET_MAX_MINUTES = 840;\n" +
    app.slice(statusStart, statusEnd + 2) + "\n" +
    [ "stampMs", "pickleActTimeMs", "pickleActivities" ].map(fnSource).join("\n") +
    "\nreturn { pickleActivities: pickleActivities, status: PICKLE_ACT_STATUS };";
  return new Function(source)();
}

test("같은 시각의 활동은 배열에 나중에 온 것이 먼저 나온다(정렬 고정)", () => {
  const api = makeActivities();
  const rows = [
    { time: "2026-12-04 09:00", title: "먼저 올린 일", status: "done" },
    { time: "2026-12-04 09:00", title: "나중 올린 일", status: "done" },
    { time: "2026-12-04 10:00", title: "가장 최근", status: "running" }
  ];
  assert.deepEqual(api.pickleActivities(rows).map((r) => r.title), ["가장 최근", "나중 올린 일", "먼저 올린 일"]);
});

test("취소된 활동도 배지가 있다 — 모르는 상태는 원문을 그대로 짧게", () => {
  const api = makeActivities();
  assert.equal(api.status.canceled.label, "취소");
  assert.equal(api.status.cancelled.label, "취소");
  const list = api.pickleActivities([
    { time: "2026-12-04 09:00", title: "취소된 일", status: "Canceled" },
    { time: "2026-12-04 08:00", title: "처음 보는 상태", status: "blocked_by_policy" }
  ]);
  assert.equal(list[0].status, "canceled", "상태는 소문자로 통일해야 배지가 맞습니다");
  assert.equal(list[1].status, "blocked_by_policy");
});
