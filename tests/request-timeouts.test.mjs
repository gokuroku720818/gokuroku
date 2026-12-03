/* M-3 — 응답이 없는 요청이 버튼·패널을 영구 잠금에 걸리게 하지 않는지 확인한다.
   개별 동작은 tests/stability-h3-m5-m6.test.mjs 의 시세 버튼 검사가 브라우저에서 확인하고,
   여기서는 네 요청이 모두 한도를 갖췄는지 계약을 고정한다. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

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

test("공용 타임아웃 fetch는 AbortController와 타이머 해제를 함께 다룬다", () => {
  assert.match(app, /var STATUS_TIMEOUT_MS = \d+;/);
  assert.match(app, /var BRAIN_TIMEOUT_MS = \d+;/);
  assert.match(app, /var MARKET_TIMEOUT_MS = \d+;/);
  assert.match(app, /var WEEKLY_TIMEOUT_MS = \d+;/);
  const helper = bodyOf(app, "function fetchWithTimeout(");
  assert.match(helper, /new AbortController\(\)/);
  assert.match(helper, /opts\.signal = ctrl\.signal/);
  assert.match(helper, /clearTimeout\(timer\)/);
  assert.match(helper, /ctrl\.abort\(\)/);
});

test("현황 로드·브레인 상태·시세 조회는 타임아웃 fetch를 쓴다", () => {
  assert.match(bodyOf(app, "function loadStatus("), /fetchWithTimeout\([\s\S]{0,160}STATUS_TIMEOUT_MS\)/);
  assert.match(bodyOf(app, "function pingBrainStatus("), /fetchWithTimeout\([\s\S]{0,160}BRAIN_TIMEOUT_MS\)/);
  const market = bodyOf(app, "function refreshMarketQuotes(");
  assert.match(market, /fetchWithTimeout\([\s\S]{0,200}MARKET_TIMEOUT_MS\)/);
  /* 시세 버튼은 실패·시간 초과 모두에서 풀려야 한다 — 진행 표시는 공통 헬퍼가 되돌린다 */
  assert.match(market, /\.finally\(function \(\) \{/);
  assert.match(market, /marketRefreshBusy = false;/);
  assert.match(market, /beginBusyButton\(btn, "조회 중…", "⟳ 시세 새로고침"\)/);
  assert.match(market, /endBusy\(\);/);
  const busy = bodyOf(app, "function beginBusyButton(");
  assert.match(busy, /btn\.disabled = true;/);
  assert.match(busy, /btn\.disabled = false;/);
  assert.match(busy, /btn\.textContent = idle;/);
});

test("주간 뉴스 분석은 전체 시간 한도 뒤 스스로 버튼을 푼다", () => {
  const weekly = bodyOf(app, "function generateWeeklyNewsDigest(");
  assert.match(weekly, /new AbortController\(\)/);
  assert.match(weekly, /WEEKLY_TIMEOUT_MS/);
  assert.match(weekly, /signal:weeklyCtrl\?weeklyCtrl\.signal:undefined/);
  assert.match(weekly, /clearTimeout\(weeklyTimer\);/);
  /* finish()는 버튼을 반드시 되돌린다 */
  assert.match(weekly, /btn\.disabled=false;btn\.textContent="✦ AI 주간 종합분석";/);
  assert.match(weekly, /분석 시간이 초과됐습니다/);
});

test("브레인 상태 확인은 시간 초과와 오프라인을 구분해 알린다", () => {
  const ping = bodyOf(app, "function pingBrainStatus(");
  assert.match(ping, /AbortError/);
  assert.match(ping, /서버 응답이 없습니다/);
  assert.match(ping, /if \(cb\) cb\(false, brainStatus\);/);
});
