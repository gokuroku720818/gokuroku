import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* 💬 렌더 채팅 · 핫딜 검증 (Round 89) — 대시보드 말풍선 대화방.

   피클(본폰 자비스)과 메타 뮤즈가 렌더 릴레이(`/api/muse-hotdeal` 큐)로 주고받는
   내용을 비서실에서 말풍선으로 읽기만 한다. 이 파일이 고정하는 계약:
   - 대시보드 카드 자리와 읽기 전용 문구 — 보내기 입력·버튼이 없다.
   - 목록은 `GET /api/muse-hotdeal/feed` 로만 읽고, 브라우저 코드에 키가 없다.
   - 28초마다 갱신한다(대시보드 5분 캐시와는 다른 주기).
   - 피클 후보는 왼쪽 말풍선, 뮤즈 검증 결과는 오른쪽 말풍선, 피클이 읽은 건은
     읽음 표시, 판정 전에는 대기 문구만 보인다.
   - 제목·이유·링크는 이스케이프되고 `javascript:` 링크는 빠진다.
   - 목록은 최근 30건까지만 그린다. */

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

function makeRender(initial) {
  const source =
    extractFn("esc") + "\n" + extractFn("safeUrl") + "\n" + extractFn("oneLine") + "\n" +
    extractFn("emptyStateHTML") + "\n" + extractFn("ssalFailReason") + "\n" +
    extractFn("renderChatWon") + "\n" + extractFn("renderChatPct") + "\n" +
    extractFn("renderChatTime") + "\n" + extractFn("renderChatTurnHTML") + "\n" +
    extractFn("renderChatListHTML") + "\n" + extractFn("renderChatHTML") + "\n" +
    "var RENDER_CHAT_MAX = 30;\n" +
    "var renderChat = " + JSON.stringify({ loaded: true, loading: false, at: 0, items: [], error: "", ...initial }) + ";\n" +
    "\nreturn { renderChatTurnHTML: renderChatTurnHTML, renderChatListHTML: renderChatListHTML, renderChatHTML: renderChatHTML };";
  return new Function(source)();
}

const DONE = {
  id: "mh_1", status: "done", applied: false,
  title: "켈로그 아몬드 푸레이크 600g",
  origin_url: "https://www.coupang.com/vp/products/1234",
  reported_price: 9180, reported_discount: 58.7, source: "다사자",
  result: { verdict: "pass", current_price: 4640, discount_rate: 49.5, reason: "역대 최저가와 동률", received_at: "2026-12-10T09:15:00+09:00" },
  created_at: "2026-12-10T09:10:00+09:00", acked_at: "",
};
const PENDING = {
  id: "mh_2", status: "pending", applied: false,
  title: "락앤락 실리콘 멀티 찜기 1.2L",
  origin_url: "https://www.coupang.com/vp/products/5678",
  reported_price: 9900, reported_discount: 31, source: "다사자",
  result: {}, created_at: "2026-12-10T09:20:00+09:00", acked_at: "",
};

test("카드 자리가 대시보드에 있고 읽기 전용임을 밝힌다", () => {
  for (const id of ["dash-render-chat", "dash-render-chat-list", "dash-render-chat-tag", "dash-render-chat-note", "dash-render-chat-refresh"]) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} 가 index.html 에 없습니다`);
  }
  assert.match(html, /렌더 채팅 · 핫딜 검증/);
  assert.match(html, /읽기 전용 — 여기서 보낼 수 없습니다/);
  const card = html.slice(html.indexOf('id="dash-render-chat"'), html.indexOf('id="dash-briefings"'));
  assert.doesNotMatch(card, /<(form|input|textarea)/, "읽기 전용 카드에 보내기 입력이 있으면 안 됩니다");
  assert.match(css, /\.render-chat-list \{/);
  assert.match(css, /\.render-chat-read \{/);
});

test("목록은 feed 로만 읽고 키를 싣지 않으며 28초마다 갱신한다", () => {
  const load = extractFn("loadRenderChat");
  assert.match(load, /\/api\/muse-hotdeal\/feed/);
  assert.match(load, /fetchDashJson\(/);
  assert.doesNotMatch(load, /X-API-Key|OFFICE_STATUS_KEY|BRIDGE_SECRET/, "브라우저 코드에 키가 있으면 안 됩니다");
  assert.match(extractFn("paintDashboard"), /loadRenderChat\(false\)/);
  assert.match(extractFn("paintDashboard"), /startRenderChatPolling\(\)/);
  assert.match(app, /var RENDER_CHAT_POLL_MS = 28000;/);
  assert.match(extractFn("startRenderChatPolling"), /setInterval\(function \(\) \{[\s\S]*?loadRenderChat\(true\)/);
  assert.match(extractFn("startRenderChatPolling"), /RENDER_CHAT_POLL_MS/);
  assert.doesNotMatch(app.slice(app.indexOf("function loadRenderChat"), app.indexOf("function startRenderChatPolling")), /muse-chat\/send|postTask/, "렌더 채팅 뷰에서 보내는 경로가 있으면 안 됩니다");
});

test("피클 후보는 왼쪽, 뮤즈 검증은 오른쪽 말풍선으로 보인다", () => {
  const { renderChatTurnHTML } = makeRender({});
  const out = renderChatTurnHTML(DONE);
  assert.match(out, /피클 · 본폰 자비스/);
  assert.match(out, /켈로그 아몬드 푸레이크 600g/);
  assert.match(out, /신고가 9,180원/);
  assert.match(out, /신고 할인율 58\.7%/);
  assert.match(out, /쿠팡에서 보기 ↗/);
  assert.match(out, /메타 뮤즈/);
  assert.match(out, /✅ 검증 통과/);
  assert.match(out, /현재가 4,640원/);
  assert.match(out, /할인율 49\.5%/);
  assert.match(out, /역대 최저가와 동률/);
  assert.match(out, /⏳ 피클 확인 대기/);
  /* 왼쪽(피클)이 오른쪽(뮤즈)보다 먼저 나온다 — 말풍선 순서가 대화 순서다. */
  assert.ok(out.indexOf("피클 · 본폰 자비스") < out.indexOf("✅ 검증 통과"));

  const read = renderChatTurnHTML({ ...DONE, applied: true, acked_at: "2026-12-10T09:16:00+09:00" });
  assert.match(read, /✓ 피클이 읽음/);
  assert.doesNotMatch(read, /피클 확인 대기/);

  const failed = renderChatTurnHTML({ ...DONE, result: { ...DONE.result, verdict: "fail", current_price: 8100, discount_rate: 12.3, reason: "역대 최저가 아님" } });
  assert.match(failed, /❌ 검증 실패/);
  assert.match(failed, /현재가 8,100원/);
});

test("판정 전에는 뮤즈 말풍선 대신 대기 문구만 보인다", () => {
  const { renderChatTurnHTML } = makeRender({});
  const out = renderChatTurnHTML(PENDING);
  assert.match(out, /락앤락 실리콘 멀티 찜기 1\.2L/);
  assert.match(out, /⏳ 메타 뮤즈 검증 대기 중/);
  assert.doesNotMatch(out, /검증 통과|검증 실패/);
  assert.doesNotMatch(out, /피클이 읽음|피클 확인 대기/);
});

test("제목·이유는 이스케이프되고 javascript: 링크는 빠진다", () => {
  const { renderChatTurnHTML } = makeRender({});
  const out = renderChatTurnHTML({
    ...DONE,
    title: "<script>alert(1)</script> 특가",
    origin_url: "javascript:alert(1)",
    result: { ...DONE.result, reason: "<img src=x onerror=alert(1)> 최저가" },
  });
  assert.doesNotMatch(out, /<script>/);
  assert.doesNotMatch(out, /<img src=x/);
  assert.match(out, /&lt;script&gt;/);
  assert.match(out, /&lt;img src=x/);
  assert.doesNotMatch(out, /javascript:/);
  assert.doesNotMatch(out, /쿠팡에서 보기/);
});

test("판정 이유는 140자로 접어 두 줄 안에 둔다", () => {
  const { renderChatTurnHTML } = makeRender({});
  const long = "가".repeat(200);
  const out = renderChatTurnHTML({ ...DONE, result: { ...DONE.result, reason: long } });
  assert.match(out, /가{140}…/);
  assert.doesNotMatch(out, /가{141}/);
});

test("목록은 최근 30건까지만 시간 순으로 그린다", () => {
  const { renderChatListHTML } = makeRender({});
  const items = Array.from({ length: 35 }, (_, i) => ({ ...PENDING, id: "mh_" + i, title: "상품 " + i }));
  const out = renderChatListHTML(items);
  assert.match(out, /상품 5/);
  assert.match(out, /상품 34/);
  assert.doesNotMatch(out, /상품 4<\/strong>/);
  assert.ok(out.indexOf("상품 5") < out.indexOf("상품 34"));
});

test("빈·오류·로딩 문구가 상태를 구분한다", () => {
  const loading = makeRender({ loaded: false, error: "" });
  assert.match(loading.renderChatHTML(), /렌더 채팅을 불러오는 중/);
  const failed = makeRender({ loaded: false, error: "auth" });
  assert.match(failed.renderChatHTML(), /Google 세션을 다시 확인해 주세요/);
  const empty = makeRender({ loaded: true, items: [] });
  assert.match(empty.renderChatHTML(), /아직 주고받은 핫딜 검증 대화가 없습니다/);
  const stale = makeRender({ loaded: true, error: "network", items: [DONE] });
  assert.match(stale.renderChatHTML(), /갱신하지 못했습니다 · 마지막으로 받은 대화입니다/);
  assert.match(stale.renderChatHTML(), /켈로그 아몬드 푸레이크 600g/);
});
