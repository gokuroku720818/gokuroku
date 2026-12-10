import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* 💬 에이전트채팅방 탭 — 렌더 채팅 전체 대화를 말풍선으로 읽기만 하는 전용 탭.

   대시보드 카드(`💬 렌더 채팅 · 핫딜 검증`, Round 89)와 같은 피드·같은 말풍선이지만,
   이 파일이 고정하는 탭만의 계약:
   - 상단 내비게이션에 `에이전트채팅방` 탭이 있고, 탭 화면은 읽기 전용 문구를 밝힌다.
     보내기 입력·버튼이 없다.
   - 목록은 `GET /api/muse-hotdeal/feed` 로만 읽고, 브라우저 코드에 키가 없다.
   - 최근 30건(카드) 상한 없이 최대 100건까지 그린다.
   - 28초마다 갱신하되, 이 탭이 아닐 때·브라우저 탭이 숨겨졌을 때는 폴링을 멈추고,
     다시 열면 재개한다.
   - 피클 후보는 왼쪽 말풍선, 뮤즈 검증 결과는 오른쪽 말풍선, 피클이 읽은 건은
     읽음 표시, 판정 전에는 대기 문구만 보인다.
   - 제목·이유·링크는 이스케이프되고 `javascript:` 링크는 빠진다.
   - app.js 는 IIFE 라 카드의 renderChat* 함수를 밖에서 부를 수 없어, 탭 렌더링은
     `agent-chat.js` 에 같은 규칙으로 둔다(달라지는 것은 상한뿐). */

const agent = await readFile(new URL("../agent-chat.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const css = await readFile(new URL("../agent-chat.css", import.meta.url), "utf8");
const mainCss = await readFile(new URL("../styles.css", import.meta.url), "utf8");

function extractFn(name) {
  const start = agent.indexOf("function " + name + "(");
  assert.ok(start >= 0, `${name} 함수를 찾지 못했습니다`);
  const open = agent.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < agent.length; i += 1) {
    if (agent[i] === "{") depth += 1;
    else if (agent[i] === "}") {
      depth -= 1;
      if (depth === 0) return agent.slice(start, i + 1);
    }
  }
  throw new Error(`${name} 함수 본문이 닫히지 않았습니다`);
}

function makeRender(initial) {
  const source =
    extractFn("esc") + "\n" + extractFn("safeUrl") + "\n" + extractFn("oneLine") + "\n" +
    extractFn("emptyStateHTML") + "\n" + extractFn("agentChatFailReason") + "\n" +
    extractFn("agentChatWon") + "\n" + extractFn("agentChatPct") + "\n" +
    extractFn("agentChatTime") + "\n" + extractFn("agentChatTurnHTML") + "\n" +
    extractFn("agentChatListHTML") + "\n" + extractFn("agentChatHTML") + "\n" +
    "var AGENT_CHAT_MAX = 100;\n" +
    "var agentChat = " + JSON.stringify({ loaded: true, loading: false, at: 0, items: [], error: "", ...initial }) + ";\n" +
    "\nreturn { agentChatTurnHTML: agentChatTurnHTML, agentChatListHTML: agentChatListHTML, agentChatHTML: agentChatHTML };";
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

test("내비게이션에 에이전트채팅방 탭이 있고 화면은 읽기 전용임을 밝힌다", () => {
  assert.match(html, /<button type="button" data-screen="agentchat">에이전트채팅방<\/button>/);
  for (const id of ["agent-chat-board", "agent-chat-list", "agent-chat-tag", "agent-chat-note", "agent-chat-refresh"]) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} 가 index.html 에 없습니다`);
  }
  assert.match(html, /<script src="agent-chat\.js\?v=[0-9A-Za-z]+"><\/script>/);
  assert.match(html, /<link rel="stylesheet" href="agent-chat\.css\?v=[0-9A-Za-z]+" \/>/);
  assert.match(html, /읽기 전용입니다 — 여기서 메시지를 보낼 수 없습니다/);
  assert.match(html, /비서실 채팅\(Sheet 작업함, 🤖 메타 자비스\)으로 보내는 기능은 이 탭에 없습니다/);
  const board = html.slice(html.indexOf('id="agent-chat-board"'), html.indexOf('id="live-log"'));
  assert.doesNotMatch(board, /<(form|input|textarea)/, "읽기 전용 탭에 보내기 입력이 있으면 안 됩니다");
  assert.match(css, /html\[data-view="agentchat"\] #agent-chat-board\{display:block!important/);
  assert.match(css, /#agent-chat-board\{display:none\}/);
  assert.match(css, /\.agent-chat-list\{max-height:none/);
  /* 말풍선 자체는 styles.css 의 대시보드 렌더 채팅 규칙을 재사용한다. */
  assert.match(mainCss, /\.render-chat-list \{/);
  assert.match(mainCss, /\.render-chat-read \{/);
});

test("대시보드 카드에서 탭으로 이동하는 링크가 있다", () => {
  assert.match(html, /id="dash-render-chat-open"/);
  const card = html.slice(html.indexOf('id="dash-render-chat"'), html.indexOf('id="dash-briefings"'));
  assert.match(card, /전체 보기 →/);
});

test("목록은 feed 로만 읽고 키를 싣지 않으며 28초마다 갱신한다", () => {
  const load = extractFn("loadAgentChat");
  assert.match(load, /\/api\/muse-hotdeal\/feed/);
  assert.match(load, /agentChatFetch\(/);
  assert.doesNotMatch(agent, /X-API-Key|OFFICE_STATUS_KEY|BRIDGE_SECRET/, "브라우저 코드에 키가 있으면 안 됩니다");
  assert.match(agent, /var AGENT_CHAT_POLL_MS = 28000;/);
  assert.match(extractFn("startAgentChatPolling"), /setInterval\(function \(\) \{[\s\S]*?loadAgentChat\(true\)/);
  assert.match(extractFn("startAgentChatPolling"), /AGENT_CHAT_POLL_MS/);
  assert.doesNotMatch(agent, /muse-chat\/send|postTask/, "에이전트채팅방에서 보내는 경로가 있으면 안 됩니다");
  /* 세션 토큰만 Bearer 로 붙인다 — 토큰은 sessionStorage 에서만 읽는다. */
  assert.match(extractFn("agentChatFetch"), /Authorization: "Bearer " \+ token/);
  assert.match(extractFn("agentChatFetch"), /sessionStorage\.getItem\(AGENT_CHAT_SESSION_KEY\)/);
});

test("탭이 아닐 때·숨겨졌을 때는 폴링을 멈추고 다시 열면 재개한다", () => {
  assert.match(agent, /MutationObserver/);
  assert.match(agent, /attributeFilter: \["data-view"\]/);
  assert.match(extractFn("syncAgentChatView"), /agentChatViewOpen\(\)/);
  assert.match(extractFn("syncAgentChatView"), /closeAgentChatTab\(\)/);
  assert.match(extractFn("closeAgentChatTab"), /stopAgentChatPolling\(\)/);
  assert.match(extractFn("stopAgentChatPolling"), /clearInterval\(agentChatTimer\)/);
  assert.match(extractFn("startAgentChatPolling"), /if \(document\.hidden\) return;/);
  assert.match(agent, /visibilitychange/);
});

test("피클 후보는 왼쪽, 뮤즈 검증은 오른쪽 말풍선으로 보인다", () => {
  const { agentChatTurnHTML } = makeRender({});
  const out = agentChatTurnHTML(DONE);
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

  const read = agentChatTurnHTML({ ...DONE, applied: true, acked_at: "2026-12-10T09:16:00+09:00" });
  assert.match(read, /✓ 피클이 읽음/);
  assert.doesNotMatch(read, /피클 확인 대기/);

  const failed = agentChatTurnHTML({ ...DONE, result: { ...DONE.result, verdict: "fail", current_price: 8100, discount_rate: 12.3, reason: "역대 최저가 아님" } });
  assert.match(failed, /❌ 검증 실패/);
  assert.match(failed, /현재가 8,100원/);
});

test("판정 전에는 뮤즈 말풍선 대신 대기 문구만 보인다", () => {
  const { agentChatTurnHTML } = makeRender({});
  const out = agentChatTurnHTML(PENDING);
  assert.match(out, /락앤락 실리콘 멀티 찜기 1\.2L/);
  assert.match(out, /⏳ 메타 뮤즈 검증 대기 중/);
  assert.doesNotMatch(out, /검증 통과|검증 실패/);
  assert.doesNotMatch(out, /피클이 읽음|피클 확인 대기/);
});

test("제목·이유는 이스케이프되고 javascript: 링크는 빠진다", () => {
  const { agentChatTurnHTML } = makeRender({});
  const out = agentChatTurnHTML({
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
  const { agentChatTurnHTML } = makeRender({});
  const long = "가".repeat(200);
  const out = agentChatTurnHTML({ ...DONE, result: { ...DONE.result, reason: long } });
  assert.match(out, /가{140}…/);
  assert.doesNotMatch(out, /가{141}/);
});

test("목록은 최근 100건까지만 시간 순으로 그린다 — 카드 30건 상한과 다르다", () => {
  const { agentChatListHTML } = makeRender({});
  const items = Array.from({ length: 105 }, (_, i) => ({ ...PENDING, id: "mh_" + i, title: "상품 " + i }));
  const out = agentChatListHTML(items);
  assert.match(out, /상품 5/);
  assert.match(out, /상품 104/);
  assert.doesNotMatch(out, /상품 4<\/strong>/);
  assert.ok(out.indexOf("상품 5") < out.indexOf("상품 104"));
  assert.match(agent, /var AGENT_CHAT_MAX = 100;/);
});

test("빈·오류·로딩 문구가 상태를 구분한다", () => {
  const loading = makeRender({ loaded: false, error: "" });
  assert.match(loading.agentChatHTML(), /에이전트채팅방을 불러오는 중/);
  const failed = makeRender({ loaded: false, error: "auth" });
  assert.match(failed.agentChatHTML(), /Google 세션을 다시 확인해 주세요/);
  const empty = makeRender({ loaded: true, items: [] });
  assert.match(empty.agentChatHTML(), /아직 주고받은 핫딜 검증 대화가 없습니다/);
  const stale = makeRender({ loaded: true, error: "network", items: [DONE] });
  assert.match(stale.agentChatHTML(), /갱신하지 못했습니다 · 마지막으로 받은 대화입니다/);
  assert.match(stale.agentChatHTML(), /켈로그 아몬드 푸레이크 600g/);
});

test("HTML 주입은 한 곳뿐이고, 이 파일에 보내는 경로는 없다", () => {
  const sinks = agent.match(/\.innerHTML\s*=/g) || [];
  assert.equal(sinks.length, 1, `innerHTML 대입이 ${sinks.length}곳입니다 — setAgentChatHTML 하나로 보내야 합니다`);
  assert.match(extractFn("setAgentChatHTML"), /el\.innerHTML = markup == null \? "" : String\(markup\)/);
  assert.doesNotMatch(agent, /<(form|input|textarea)/);
});
