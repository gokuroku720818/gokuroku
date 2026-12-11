/* R4d — 카톡 탭 모바일 구조·쌀먹 대비·대시보드 라이트 오버라이드 계약을 고정한다. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");

test("서번트·릴레이 pill은 라이트 테마에서도 읽힌다 (R4d H)", () => {
  assert.match(css, /html\[data-theme="light"\] \.owner-pill\[data-owner="servant"\]\.is-on,/);
  assert.match(css, /html\[data-theme="light"\] \.owner-pill\[data-owner="relay"\]\.is-on,/);
  assert.match(css, /html\[data-theme="light"\] \.gc-relay-step\.is-fail \{ border-color: #dc2626; background: #fef2f2; color: #b91c1c; \}/);
  assert.match(css, /html\[data-theme="light"\] \.gc-tc-stage \{ background: #fdf2da; color: #7a5310; \}/);
});

test("카톡 탭은 모바일 레이아웃에서 한 화면씩 보인다 (R4d H)", () => {
  assert.match(css, /html\[data-layout="mobile"\] \.kt-body \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  assert.match(css, /html\[data-layout="mobile"\] \.kt-shell:not\(\.kt-open\) \.kt-chat-col, html\[data-layout="mobile"\] \.kt-shell\.kt-open \.kt-rooms-col, html\[data-layout="mobile"\] \.kt-head-t p \{ display: none; \}/);
  assert.match(css, /html\[data-layout="mobile"\] \.kt-back \{ display: grid; place-items: center; \}/);
  assert.match(css, /html\[data-layout="mobile"\] \.kt-search input, html\[data-layout="mobile"\] \.kt-todo-acts select, html\[data-layout="mobile"\] \.kt-form textarea \{ font-size: 16px; \}/);
});

test("카톡 액션 버튼은 라이트 테마에서 대비를 지킨다 (R4d H7 감독 보완)", () => {
  assert.match(css, /html\[data-theme="light"\] \.kt-todo-add, html\[data-theme="light"\] \.kt-form button \{ background: #14648f; color: #fff; \}/);
});

test("쌀먹 버튼은 완료된 일정에 호버 효과를 주지 않는다 (R4d H)", () => {
  assert.match(css, /\.ssal-copy:hover, \.ssal-prize-cal:not\(\.is-done\):hover, \.ssal-filter:hover/);
  assert.match(css, /\.ssal-copy\.is-copied \{[^}]*color: var\(--ok\); \}/);
  assert.doesNotMatch(css, /\.ssal-prize-cal\.is-done \{[^}]*font: 700 9\.5px var\(--mono\);/);
});

test("감독 기각 항목이 그대로다 — .cmd z 5 유지, 서브탭 원본 유지, 대시 그리드 중복 없음 (R4d)", () => {
  assert.match(css, /\.cmd \{ position: relative; z-index: 5; \}/);
  assert.match(css, /html\[data-layout="mobile"\] \.gc-subtab \{ white-space: normal; overflow-wrap: anywhere; overflow: visible; \}/);
  assert.doesNotMatch(css, /html\[data-layout="mobile"\] \.dash-grid \{ columns: 1; \}/);
});
