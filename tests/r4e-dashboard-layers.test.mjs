/* R4e — gc170~172 정리·gc173 흡수·지시 폼 대시보드 스코프 계약을 고정한다. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");

test("KPI는 2열이다 — gc173 4열·보정 블록 2열 충돌 해소 (R4e H)", () => {
  assert.match(css, /\.dash-kpis \{\n  display: grid;\n  grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  assert.doesNotMatch(css, /grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/);
  assert.doesNotMatch(css, /supervisor correction block/);
});

test("gc171·gc172 블록은 삭제됐고 피드 높이 제한은 gc171 §5에 남았다 (R4e H/M)", () => {
  assert.doesNotMatch(css, /UI Cleanup Phase 3 final \(gc172\)/);
  assert.match(css, /html\[data-layout="mobile"\] #dash-pickle-acts-list,\nhtml\[data-layout="mobile"\] #dash-obsidian-list,\nhtml\[data-layout="mobile"\] #dash-events-list,\nhtml\[data-layout="mobile"\] #dash-prize-events-list,\nhtml\[data-layout="mobile"\] #dash-render-chat-list \{\n  max-height: 260px;/);
  assert.equal((css.match(/#dash-pickle-acts-list,/g) || []).length, 1, "피드 높이 제한은 한 곳에만 있어야 한다");
});

test("지시 폼은 대시보드 스코프, 포커스 아웃라인은 색상 토큰이다 (R4e H, 감독 S1)", () => {
  assert.match(css, /html\[data-view="dash"\] \.cmd-form \{/);
  assert.match(css, /html\[data-layout="mobile"\]\[data-view="dash"\] \.cmd-form input,/);
  assert.match(css, /html\[data-layout="mobile"\]\[data-view="dash"\] \.cmd-form textarea \{[^}]*font-size: 16px;/);
  assert.doesNotMatch(css, /outline: 2px solid var\(--focus-ring/);
  assert.match(css, /\.office-nav a:focus-visible,\n\.office-nav button:focus-visible \{\n  outline: 2px solid var\(--rd-mint\);/);
  assert.match(css, /\.dash-btn:focus-visible \{\n  outline: 2px solid var\(--rd-mint\);/);
});

test("상단 내비는 가로 스크롤 의도다 — R4d 줄바꿈 규칙은 죽은 선언이라 제거됨 (R4e 감독 S3)", () => {
  assert.match(css, /html\[data-layout="mobile"\] \.office-nav \{\n  display: flex;\n  flex-wrap: nowrap;/);
  assert.doesNotMatch(css, /html\[data-layout="mobile"\] \.office-nav \{ flex-wrap: wrap;/);
});

test("그리드 밖 카드는 margin-bottom을 유지한다 (R4e H)", () => {
  assert.match(css, /\.dash-card \{ margin-bottom: 16px; \}/);
  assert.match(css, /\.dash-grid > \.dash-card \{\n  margin-bottom: 0;\n\}/);
});
