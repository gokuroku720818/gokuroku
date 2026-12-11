/* R4b — 라이트 테마 대비·하단 바 --cmd-h 연결·z-index 정리 계약을 고정한다. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");

test("작업 상태 칩은 라이트 테마에서도 읽힌다 (R4b H)", () => {
  assert.match(css, /html\[data-theme="light"\] \.tr-status\.failed, html\[data-theme="light"\] \.tm-chip\.failed \{ background: #fee2e2; color: #a12b2b; \}/);
  assert.match(css, /html\[data-theme="light"\] \.tr-cancel:hover, html\[data-theme="light"\] \.tr-cancel\.armed \{ background: #fad4d4;/);
  assert.match(css, /html\[data-theme="light"\] \.lock-error \{ color: #b52b2b; \}/);
  assert.match(css, /html\[data-theme="light"\] \.b-mini-btn:not\(\.primary\) \{ background: #ffffff; color: #22374d; \}/);
});

test("하단 바는 모바일 지시 바 높이(--cmd-h)를 따라간다 (R4b H)", () => {
  assert.match(css, /html\[data-layout="mobile"\] \.update-bar \{ bottom: calc\(var\(--cmd-h, calc\(96px \+ env\(safe-area-inset-bottom, 0px\)\)\) \+ 8px\)/);
  assert.match(css, /html\[data-layout="mobile"\] \.load-bar \{ bottom: calc\(var\(--cmd-h, calc\(96px \+ env\(safe-area-inset-bottom, 0px\)\)\) \+ 58px\)/);
  assert.match(css, /html\[data-theme="light"\] \.update-bar \{ background: linear-gradient\(180deg, rgba\(255, 255, 255, \.98\)/);
});

test("모바일 입력창은 16px 이상이다 (R4b H)", () => {
  assert.match(css, /html\[data-layout="mobile"\] \.cal-field input, html\[data-layout="mobile"\] \.cal-field textarea \{ font-size: 16px; \}/);
  assert.match(css, /html\[data-layout="mobile"\] \.b-cfg input \{ font-size: 16px; \}/);
});

test("키보드 포커스는 보이고 모달이 최상위다 (R4b M)", () => {
  assert.match(css, /\.task-row:focus-visible \{ outline: 2px solid var\(--accent\); outline-offset: -2px; \}/);
  assert.match(css, /\.task-modal \{\n  position: fixed; inset: 0; z-index: 80;/);
  assert.match(css, /\.gc-avatar \{[^}]*var\(--gc-persona,var\(--accent\)\)/);
});
