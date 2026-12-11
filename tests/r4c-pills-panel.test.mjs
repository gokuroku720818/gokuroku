/* R4c — 담당 pill 라이트 대비·채팅 패널 층·모바일 입력 16px 계약을 고정한다. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");

test("채팅·카카오 화면 패널은 패널 층(z 45)에 있다 (R4c H)", () => {
  assert.match(css, /html\[data-view="chat"\] \.panel\{position:fixed;inset:var\(--chrome-h,112px\) 12px 12px;z-index:45;/);
  assert.match(css, /html\[data-view="kakao"\] \.panel\{position:fixed;inset:var\(--chrome-h,112px\) 12px 12px;z-index:45;/);
});

test("담당 pill은 라이트 테마에서도 읽힌다 (R4c H)", () => {
  assert.match(css, /html\[data-theme="light"\] \.owner-pill\.is-on \{ color: #0f4463;/);
  assert.match(css, /html\[data-theme="light"\] \.owner-pill\[data-owner="uwon"\]\.is-on \{ color: #8c1d4c;/);
  assert.match(css, /html\[data-theme="light"\] \.tf-pill\.is-on \{ color: #0f4463;/);
  assert.match(css, /html\[data-theme="light"\] \.tf-pill\[data-task-filter="uwon"\]\.is-on \{ color: #8c1d4c;/);
});

test("모바일 입력창은 16px, 포커스는 보인다 (R4c H+M)", () => {
  assert.match(css, /html\[data-layout="mobile"\] \.gc-input-row textarea \{ font-size: 16px; \}/);
  assert.match(css, /html\[data-layout="mobile"\] \.dash-memo-form input,\nhtml\[data-layout="mobile"\] \.dash-memo-form textarea \{ font-size: 16px; \}/);
  assert.match(css, /\.uwon-turn:focus-visible \{ outline: 2px solid var\(--accent\); outline-offset: 1px; \}/);
  assert.doesNotMatch(css, /\.uwon-turn:hover, \.uwon-turn:focus-visible \{[^}]*outline: none;/);
});

test("옵시디언 말풍선은 긴 문자열을 감싼다 (R4c M)", () => {
  assert.match(css, /\.gc-obs-q \{[^}]*overflow-wrap: anywhere; \}/);
  assert.match(css, /\.gc-obs-card \{[^}]*overflow-wrap: anywhere; \}/);
});
