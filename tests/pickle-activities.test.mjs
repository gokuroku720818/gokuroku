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
  assert.match(fn, /out\.sort\(function \(a, b\) \{ return b\.at - a\.at; \}\)/);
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
