/* U-1~U-8 · L-4 · L-7 — 모바일/데스크톱 실화면 보완과 잠금 화면 복구 장치를 계약으로 고정한다. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");

test("토스트는 하단 지시 바 높이(--cmd-h) 위에 뜬다 (U-1)", () => {
  assert.match(css, /--cmd-h: 86px;/);
  assert.match(css, /\.toast \{[^}]*bottom: calc\(var\(--cmd-h, 86px\) \+ 10px\)/);
  assert.match(css, /html\[data-layout="mobile"\] \.toast \{ bottom: calc\(var\(--cmd-h, 96px\) \+ 10px\); \}/);
  /* R4a — JS 측정 전 모바일 기본값은 96px + safe-area (86px 기본값이면 토스트가 바를 덮는다) */
  assert.match(css, /html\[data-layout="mobile"\] \{ --cmd-h: calc\(96px \+ env\(safe-area-inset-bottom\)\); \}/);
  /* 실제 높이를 재서 넘기는 코드가 있어야 한다 */
  assert.match(app, /function watchChrome\(/);
  assert.match(app, /setProperty\("--cmd-h"/);
  assert.match(app, /watchChrome\(\);/);
});

test("모바일 헤더는 앱 이름을 자르지 않는다 (U-2)", () => {
  assert.match(css, /html\[data-layout="mobile"\] \.freshness \{ display: none; \}/);
  assert.match(css, /html\[data-layout="mobile"\] \.brand-text strong \{[^}]*min-width: 6\.2em/);
  assert.match(css, /@media \(max-width: 460px\)/);
  assert.match(css, /html\[data-layout="mobile"\] \.hud-right \{ display: contents; \}/);
});

test("피클 대화 패널은 화면을 채우고, 뉴스 화면에는 라이브 로그를 감춘다 (U-3·U-7)", () => {
  assert.match(css, /html\[data-view="chat"\] \.panel\.brain-wide \{ max-height: none; \}/);
  assert.match(css, /html\[data-view="news"\] \.live \{ display: none; \}/);
  assert.match(css, /html\[data-view="chat"\] \.panel\{position:fixed;inset:var\(--chrome-h,112px\)/);
  assert.match(app, /setProperty\("--chrome-h"/);
});

test("모바일 칩·필터는 줄바꿈으로 모두 보이고 입력창은 44px 이상이다 (U-5·U-6·U-8)", () => {
  assert.match(css, /html\[data-layout="mobile"\] \.cmd-owner \{ flex-wrap: wrap;/);
  assert.match(css, /\.gc-board-filters \{ flex: 0 0 auto; display: flex; flex-wrap: wrap;/);
  assert.match(css, /\.chips \{[^}]*mask-image: linear-gradient\(to right/);
  assert.match(css, /\.gc-input-row textarea \{[^}]*min-height: 44px;/);
  assert.match(css, /html\[data-layout="mobile"\] \.tool \{ width: 30px; height: 30px;/);
  assert.match(css, /html\[data-layout="mobile"\] \.b-icon-btn,[\s\S]{0,80}width: 32px; height: 32px;/);
  /* 320px에서 단계 이름과 지시 대상 pill이 찌그러지지 않는지 */
  assert.match(css, /html\[data-layout="mobile"\] \.gc-pipe-step \{ flex: 1 1 calc\(50% - 5px\); min-width: 0; \}/);
});

test("쓰이지 않는 옛 CSS는 남기지 않는다 (L-4)", () => {
  assert.doesNotMatch(css, /^\.boot \{/m);
  assert.doesNotMatch(css, /^\.boot\.gone/m);
  assert.doesNotMatch(css, /^\.caret \{/m);
  /* 숙의(council) 화면 제거 뒤 남은 미사용 카드·판정·메시지 스타일 (Round 19) */
  for (const dead of [".gc-work-", ".gc-verdict-", ".gc-msg-", ".gc-targets", ".gc-pickle-worker", ".b-card", ".b-act", ".b-composer"]) {
    assert.ok(!css.includes(dead + " "), `${dead}* 규칙이 남아 있습니다`);
  }
});

test("잠금 화면은 GIS 스크립트가 막히면 안내와 '다시 시도'를 준다 (L-7)", () => {
  assert.match(html, /var MAX_TRIES = 24;/);
  assert.match(html, /if \(tries\+\+ < MAX_TRIES\) \{ setTimeout\(initialize, 250\); return; \}/);
  assert.match(html, /function showRetry\(message\)/);
  assert.match(html, /data-gsi-retry/);
  assert.match(html, /script\.onload = function \(\) \{ box\.innerHTML = "";/);
  assert.match(css, /\[data-gsi-retry\] \{[^}]*min-height: 44px/);
});
