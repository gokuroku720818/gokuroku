import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* 💬 에이전트채팅방 탭 — 렌더 채팅 전체 대화를 말풍선으로 보고, 여기서 직접 물어본다.

   대시보드 카드(`💬 렌더 채팅 · 핫딜 검증`, Round 89)와 같은 피드·같은 말풍선이지만,
   이 파일이 고정하는 탭만의 계약:
   - 상단 내비게이션에 `에이전트채팅방` 탭이 있고, 탭 아래 입력창에서 메시지를 보낼 수 있다.
     보낸 메시지는 릴레이 서버의 muse-chat 큐로 가고(source "agent-chat"), 뮤즈 답변이
     오면 이 방에 표시된다. 보낸 기록은 sessionStorage 에 남아 새로고침해도 유지된다.
   - 목록은 `GET /api/muse-hotdeal/feed` 로만 읽고, 브라우저 코드에 키가 없다.
   - 최근 30건(카드) 상한 없이 최대 200건까지 그린다.
   - 한 화면 스크롤(2026-12-11): 대화창이 한 화면 안에 들어오고 목록만 안에서
     스크롤한다. 보드는 세로 flex, 목록은 남은 높이를 차지하는 내부 스크롤
     상자다. 그릴 때 맨 아래 근처에 있었으면 맨 아래에 붙이고, 위를 읽고
     있었으면 스크롤 위치를 유지한다. 보내기·모드 전환·탭 열기는 맨 아래로 간다.
   - 3초마다 signal 을 확인해 바뀐 경우에만 갱신하되, 이 탭이 아닐 때·숨겨졌을 때는 멈추고,
     다시 열면 재개한다. 답 폴링도 같은 주기에 합친다.
   - feed 항목은 종류별로 가른다: 진짜 검증(상품 후보, [재검증] 포함)은 피클 후보
     왼쪽 말풍선 + 뮤즈 검증 왼쪽 말풍선(✅/❌ + 현재가·할인율·이유) + 읽음 표시,
     일반 대화(source muse-question·jarvis-reply, 제목 [질문]·[자비스→뮤즈 답변]·
     [대화])는 pass/fail 뱃지 없이 평범한 대화 말풍선 하나로 보인다. 대화 항목에는
     "fail" 이라는 말이 본문에서도 보이지 않는다.
   - 판정 전에는 대기 문구만 보인다. 날짜가 바뀌면 날짜 구분선이 보인다.
   - 제목·이유·링크는 이스케이프되고 `javascript:` 링크는 빠진다.
   - 말풍선은 카카오톡식으로 작고 담백하다(채팅 영역 최대 560px, 내 메시지는
     오른쪽 노란 말풍선, 피클·뮤즈는 왼쪽 말풍선 + 아바타/이름).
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

function makeRender(initial, local) {
  const source =
    extractFn("esc") + "\n" + extractFn("safeUrl") + "\n" + extractFn("oneLine") + "\n" +
    extractFn("emptyStateHTML") + "\n" + extractFn("agentChatFailReason") + "\n" +
    extractFn("agentChatWon") + "\n" + extractFn("agentChatPct") + "\n" +
    extractFn("agentChatTime") + "\n" + extractFn("agentChatKstParts") + "\n" +
    extractFn("agentChatKstTime") + "\n" + extractFn("agentChatDayKeyMs") + "\n" +
    extractFn("agentChatDayKeyIso") + "\n" + extractFn("agentChatDateLabel") + "\n" +
    extractFn("agentChatKind") + "\n" + extractFn("agentChatChatSpeaker") + "\n" +
    extractFn("agentChatChatBody") + "\n" + extractFn("agentChatTurnHTML") + "\n" +
    extractFn("agentChatDealTurnHTML") + "\n" + extractFn("agentChatChatTurnHTML") + "\n" +
    extractFn("agentChatLocalTurnHTML") + "\n" +
    extractFn("agentChatItemTs") + "\n" + extractFn("agentChatIsCleared") + "\n" +
    extractFn("agentChatLocalIsCleared") + "\n" + extractFn("agentChatVisibleItems") + "\n" +
    extractFn("agentChatHiddenCount") + "\n" + extractFn("agentChatClearedHTML") + "\n" +
    extractFn("agentChatSetClearedAt") + "\n" +
    extractFn("agentChatListHTML") + "\n" + extractFn("agentChatHTML") + "\n" +
    "var AGENT_CHAT_MAX = 200;\n" +
    "var AGENT_CHAT_CHAT_SOURCES = { \"muse-question\": true, \"jarvis-reply\": true };\n" +
    "var AGENT_CHAT_CHAT_PREFIXES = [\"[질문]\", \"[자비스→뮤즈 답변]\", \"[대화]\"];\n" +
    "var agentChatClearedAt = " + JSON.stringify((initial && initial.clearedAt) || 0) + ";\n" +
    "var agentChat = " + JSON.stringify({ loaded: true, loading: false, at: 0, items: [], error: "", ...initial }) + ";\n" +
    "var agentChatMsgs = " + JSON.stringify(local || []) + ";\n" +
    "\nreturn { agentChatKind: agentChatKind, agentChatTurnHTML: agentChatTurnHTML, agentChatLocalTurnHTML: agentChatLocalTurnHTML, agentChatListHTML: agentChatListHTML, agentChatHTML: agentChatHTML, agentChatSetClearedAt: agentChatSetClearedAt, agentChatVisibleItems: agentChatVisibleItems, agentChatHiddenCount: agentChatHiddenCount, agentChatClearedHTML: agentChatClearedHTML };";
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
const QUESTION = {
  id: "mh_q1", status: "done", applied: true,
  title: "[질문] 역대 최저가·가격 이력 확인 방법 알려줘",
  origin_url: "https://www.coupang.com/vp/products/9594052538?itemId=28640257688",
  reported_price: null, reported_discount: null, source: "muse-question",
  note: "딜이 아니라 피클에게 보내는 질문입니다.",
  result: { verdict: "fail", reason: "[뮤즈가 피클에게 묻는 질문 — 딜 아님] 피클은 역대 최저가랑 가격 이력을 어떻게 확인해? 이력 확인이 안 돼 fail로 올리고 있거든.", received_at: "2026-12-10T09:26:00+09:00" },
  created_at: "2026-12-10T09:25:41+09:00", acked_at: "2026-12-10T09:27:00+09:00",
};
const ANSWER = {
  id: "mh_a1", status: "done", applied: true,
  title: "[자비스→뮤즈 답변 2/2] 400자 요약 (로우차트·폴센트·로켓트루)",
  origin_url: "https://lowchart.co.kr",
  reported_price: null, reported_discount: null, source: "jarvis-reply",
  note: "1) 로우차트: 라이브 브라우저로 열어야 차트 표시. 3) 판정: 라이브 현재 와우가 <= 추적기 최저가면 pass, 이력 없으면 fail.",
  result: { verdict: "fail", reason: "상품 후보가 아닌 피클의 질문 답변 수신 확인.", received_at: "2026-12-10T09:28:00+09:00" },
  created_at: "2026-12-10T09:27:19+09:00", acked_at: "2026-12-10T09:30:00+09:00",
};
const DIALOG = {
  id: "mh_d1", status: "done", applied: false,
  title: "[대화] 오늘 점심 뭐 먹지",
  origin_url: "https://ai-debate-room-sub.onrender.com/api/muse-hotdeal/feed",
  reported_price: null, reported_discount: null, source: "muse-question",
  note: "오늘 점심 뭐 먹지?",
  result: { verdict: "fail", reason: "Q. 오늘 점심 뭐 먹지? A. 김치찌개가 좋겠어요.", received_at: "2026-12-10T10:06:00+09:00" },
  created_at: "2026-12-10T10:05:00+09:00", acked_at: "",
};
const RECHECK = {
  id: "mh_r1", status: "done", applied: true,
  title: "[재검증] 켈로그 아몬드 푸레이크 600g",
  origin_url: "https://www.coupang.com/vp/products/9673144907?itemId=376402536",
  reported_price: 9180, reported_discount: 58.7, source: "muse-recheck",
  result: { verdict: "fail", current_price: 4640, discount_rate: 49.5, reason: "테스트 건의 3,790원/58.7%는 현재가가 아니어서 fail 유지", received_at: "2026-12-10T09:12:00+09:00" },
  created_at: "2026-12-10T09:10:22+09:00", acked_at: "2026-12-10T09:13:00+09:00",
};
const LOCAL_PENDING = {
  id: "mc_1", message: "오늘 점심 뭐 먹지?", reply: "", status: "pending",
  at: Date.parse("2026-12-10T10:04:00+09:00"),
};
const LOCAL_DONE = {
  id: "mc_2", message: "로우차트 주소 알려줘", reply: "lowchart.com/{productId}-{itemId}야.", status: "done",
  at: Date.parse("2026-12-10T09:40:00+09:00"), replied_at: "2026-12-10T09:41:00+09:00",
};

test("내비게이션에 에이전트채팅방 탭이 있고 입력창이 있다", () => {
  assert.match(html, /<button type="button" data-screen="agentchat">에이전트채팅방<\/button>/);
  for (const id of ["agent-chat-board", "agent-chat-list", "agent-chat-tag", "agent-chat-note", "agent-chat-refresh", "agent-chat-clear", "agent-chat-form", "agent-chat-input", "agent-chat-send", "agent-chat-send-note"]) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} 가 index.html 에 없습니다`);
  }
  assert.match(html, /<script src="agent-chat\.js\?v=[0-9A-Za-z]+"><\/script>/);
  assert.match(html, /<link rel="stylesheet" href="agent-chat\.css\?v=[0-9A-Za-z]+" \/>/);
  const board = html.slice(html.indexOf('id="agent-chat-board"'), html.indexOf('id="live-log"'));
  assert.match(board, /<form class="agent-chat-form" id="agent-chat-form">/);
  assert.match(board, /<(?:input|textarea) id="agent-chat-input"[^>]*maxlength="4000"/);
  assert.match(board, /<button type="submit" id="agent-chat-send" class="agent-chat-send" aria-label="보내기">➤<\/button>/);
  assert.match(board, /여기서 물어볼 수 있어요/);
  assert.doesNotMatch(board, /읽기 전용입니다 — 여기서 메시지를 보낼 수 없습니다/, "탭은 더 이상 읽기 전용이 아니다");
  assert.match(css, /html\[data-view="agentchat"\] #agent-chat-board\{display:flex!important;flex-direction:column;flex:1 1 auto;min-height:0;margin:0;overflow:hidden\}/);
  assert.match(css, /html\[data-view="agentchat"\] \.stage-wrap\{display:flex;flex-direction:column;overflow:hidden\}/);
  assert.match(css, /#agent-chat-board\{display:none\}/);
  assert.match(css, /\.agent-chat-list\{max-height:none;overflow-y:auto;flex:1 1 auto;min-height:0;overscroll-behavior:contain/);
  /* 그릴 때 맨 아래 근처면 맨 아래에 붙이고, 위를 읽고 있으면 위치를 유지한다. */
  assert.match(agent, /function agentChatPaintList\(markup\)/);
  assert.match(agent, /agentChatListForceBottom/);
  assert.match(extractFn("paintAgentRoom"), /agentChatPaintList\(agentRoomHTML\(\)\)/);
  assert.match(extractFn("paintAgentChat"), /agentChatPaintList\(agentChatHTML\(\)\)/);
  assert.match(extractFn("openAgentChatTab"), /agentChatListForceBottom = true;/);
  /* 말풍선 자체는 styles.css 의 대시보드 렌더 채팅 규칙을 재사용한다. */
  assert.match(mainCss, /\.render-chat-list \{/);
  assert.match(mainCss, /\.render-chat-read \{/);
});

test("대시보드 카드에서 탭으로 이동하는 링크가 있다", () => {
  assert.match(html, /id="dash-render-chat-open"/);
  const card = html.slice(html.indexOf('id="dash-render-chat"'), html.indexOf('id="dash-briefings"'));
  assert.match(card, /전체 보기 →/);
});

test("목록은 feed 로만 읽고 키를 싣지 않으며 3초 signal-first 로 갱신한다", () => {
  const load = extractFn("loadAgentChat");
  assert.match(load, /\/api\/muse-hotdeal\/feed/);
  assert.match(load, /agentChatFetch\(/);
  assert.doesNotMatch(agent, /X-API-Key|OFFICE_STATUS_KEY|BRIDGE_SECRET/, "브라우저 코드에 키가 있으면 안 됩니다");
  assert.match(agent, /var AGENT_CHAT_POLL_MS = 3000;/);
  assert.match(extractFn("startAgentChatPolling"), /setInterval\(function \(\) \{[\s\S]*?pollAgentChatSignal\(\)/);
  assert.match(extractFn("startAgentChatPolling"), /pollAgentRoomSignal\(\)/);
  assert.match(extractFn("startAgentChatPolling"), /AGENT_CHAT_POLL_MS/);
  assert.match(extractFn("pollAgentRoomSignal"), /\/api\/agent-room\/signal\?agent=muse/);
  assert.match(extractFn("pollAgentChatSignal"), /\/api\/muse-hotdeal\/signal/);
  assert.match(extractFn("pollAgentChatSignal"), /\/api\/muse-chat\/signal/);
  assert.doesNotMatch(agent, /postTask/, "에이전트채팅방에서 시트 작업함으로 보내는 경로는 없다");
  /* 세션 토큰만 Bearer 로 붙인다 — 토큰은 sessionStorage 에서만 읽는다. */
  assert.match(extractFn("agentChatFetch"), /Authorization: "Bearer " \+ token/);
  assert.match(extractFn("agentChatFetch"), /sessionStorage\.getItem\(AGENT_CHAT_SESSION_KEY\)/);
  assert.match(extractFn("agentChatPost"), /method: "POST"/);
  assert.match(extractFn("agentChatPost"), /Authorization: "Bearer " \+ token/);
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

test("탭 입력창의 메시지는 muse-chat 큐로 가고 기록은 sessionStorage 에 남는다", () => {
  assert.match(agent, /var AGENT_CHAT_MSG_KEY = "jabis-office-agent-chat-v1";/);
  assert.match(agent, /var AGENT_CHAT_MSG_MAX = 20;/);
  assert.match(agent, /var AGENT_CHAT_MAX_MESSAGE = 4000;/);
  const send = extractFn("sendAgentChatMessage");
  assert.match(send, /\/api\/muse-chat\/send/);
  assert.match(send, /source: "agent-chat"/);
  assert.match(send, /agentChatMsgs\.push\(/);
  assert.match(send, /saveAgentChatMsgs\(\)/);
  assert.match(send, /agentChatSending = true/);
  assert.match(extractFn("saveAgentChatMsgs"), /sessionStorage\.setItem\(AGENT_CHAT_MSG_KEY/);
  assert.match(extractFn("loadAgentChatMsgs"), /sessionStorage\.getItem\(AGENT_CHAT_MSG_KEY/);
  assert.match(extractFn("initAgentChat"), /getElementById\("agent-chat-form"\)/);
  assert.match(extractFn("initAgentChat"), /addEventListener\("submit"/);
  assert.match(extractFn("initAgentChat"), /sendAgentChatMessage\(text\)/);
  assert.match(extractFn("initAgentChat"), /text\.length > AGENT_CHAT_MAX_MESSAGE/);
  const poll = extractFn("pollAgentChatReplies");
  assert.match(poll, /\/api\/muse-chat\/replies/);
  assert.match(poll, /\/api\/muse-chat\/ack/);
  assert.match(poll, /agentChatMsgs\[k\]\.reply/);
  assert.match(poll, /if \(String\(agentChatMsgs\[k\]\.id\) !== String\(it\.id\)\) continue;/);
});

test("진짜 검증은 피클 왼쪽, 뮤즈 검증 왼쪽 말풍선으로 보인다", () => {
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
  /* 뮤즈 검증은 더 이상 오른쪽 노란 말풍선이 아니다 — 왼쪽 말풍선이다. */
  assert.doesNotMatch(out, /gc-user-row/);
  assert.doesNotMatch(out, /gc-user-bubble/);
  /* 왼쪽(피클)이 뮤즈 검증보다 먼저 나온다 — 말풍선 순서가 대화 순서다. */
  assert.ok(out.indexOf("피클 · 본폰 자비스") < out.indexOf("✅ 검증 통과"));

  const read = agentChatTurnHTML({ ...DONE, applied: true, acked_at: "2026-12-10T09:16:00+09:00" });
  assert.match(read, /✓ 피클이 읽음/);
  assert.doesNotMatch(read, /피클 확인 대기/);

  const failed = agentChatTurnHTML({ ...DONE, result: { ...DONE.result, verdict: "fail", current_price: 8100, discount_rate: 12.3, reason: "역대 최저가 아님" } });
  assert.match(failed, /❌ 검증 실패/);
  assert.match(failed, /현재가 8,100원/);
});

test("현재가 0인 fail 항목은 '현재가 확인 불가'로 보이고 '0원'이 안 보인다", () => {
  const { agentChatTurnHTML } = makeRender({});
  /* 옛 fail 항목에 current_price 0이 들어 있으면 화면에 '현재가 0원'이 아니라 '현재가 확인 불가'가 보인다. */
  const zero = agentChatTurnHTML({ ...DONE, result: { verdict: "fail", current_price: 0, discount_rate: 12.3, reason: "현재가를 확인하지 못했어요", received_at: "2026-12-10T09:15:00+09:00" } });
  assert.match(zero, /❌ 검증 실패/);
  assert.match(zero, /현재가 확인 불가/);
  assert.doesNotMatch(zero, /현재가 0원/);
  assert.doesNotMatch(zero, /신고가 0원/);
  /* 신고가 0원도 '신고가 확인 불가'가 된다. */
  const zeroReported = agentChatTurnHTML({ ...DONE, reported_price: 0, result: { verdict: "fail", current_price: 0, discount_rate: 12.3, reason: "가격을 확인하지 못했어요", received_at: "2026-12-10T09:15:00+09:00" } });
  assert.match(zeroReported, /신고가 확인 불가/);
  assert.doesNotMatch(zeroReported, /현재가 0원/);
  assert.doesNotMatch(zeroReported, /신고가 0원/);
  /* current_price가 아예 없어도 '현재가 확인 불가', 정상이면 기존처럼 '현재가 X원'. */
  const missing = agentChatTurnHTML({ ...DONE, result: { verdict: "fail", discount_rate: 12.3, reason: "가격 이력이 없어요", received_at: "2026-12-10T09:15:00+09:00" } });
  assert.match(missing, /현재가 확인 불가/);
  const ok = agentChatTurnHTML({ ...DONE, result: { ...DONE.result, verdict: "fail", current_price: 8100, discount_rate: 12.3, reason: "역대 최저가 아님" } });
  assert.match(ok, /현재가 8,100원/);
});

test("[재검증] 항목도 진짜 검증으로 뱃지가 보인다", () => {
  const { agentChatKind, agentChatTurnHTML } = makeRender({});
  assert.equal(agentChatKind(RECHECK), "deal");
  const out = agentChatTurnHTML(RECHECK);
  assert.match(out, /\[재검증\] 켈로그 아몬드 푸레이크 600g/);
  assert.match(out, /❌ 검증 실패/);
  assert.match(out, /현재가 4,640원/);
});

test("판정 전에는 뮤즈 말풍선 대신 대기 문구만 보인다", () => {
  const { agentChatTurnHTML } = makeRender({});
  const out = agentChatTurnHTML(PENDING);
  assert.match(out, /락앤락 실리콘 멀티 찜기 1\.2L/);
  assert.match(out, /⏳ 메타 뮤즈 검증 대기 중/);
  assert.doesNotMatch(out, /검증 통과|검증 실패/);
  assert.doesNotMatch(out, /피클이 읽음|피클 확인 대기/);
});

test("일반 대화 항목에는 pass/fail 뱃지가 없고 대화 말풍선만 보인다", () => {
  const { agentChatKind, agentChatTurnHTML } = makeRender({});
  assert.equal(agentChatKind(QUESTION), "chat");
  assert.equal(agentChatKind(ANSWER), "chat");
  assert.equal(agentChatKind(DIALOG), "chat");
  assert.equal(agentChatKind(DONE), "deal");
  assert.equal(agentChatKind({ ...DONE, source: "muse-question" }), "chat");

  const q = agentChatTurnHTML(QUESTION);
  assert.match(q, /메타 뮤즈/);
  assert.match(q, /역대 최저가랑 가격 이력을 어떻게 확인해/);
  assert.doesNotMatch(q, /검증 통과|검증 실패|✅|❌/);
  assert.doesNotMatch(q, /피클이 읽음|피클 확인 대기/);

  const a = agentChatTurnHTML(ANSWER);
  assert.match(a, /피클 · 본폰 자비스/);
  assert.match(a, /로우차트: 라이브 브라우저로 열어야 차트 표시/);
  assert.doesNotMatch(a, /검증 통과|검증 실패|✅|❌/);

  const d = agentChatTurnHTML(DIALOG);
  assert.match(d, /메타 뮤즈/);
  assert.match(d, /Q\. 오늘 점심 뭐 먹지\? A\. 김치찌개가 좋겠어요\./);
  assert.doesNotMatch(d, /검증 통과|검증 실패|✅|❌/);
});

test("대화 본문에 남은 pass/fail 이라는 말은 화면에 보이지 않는다", () => {
  const { agentChatTurnHTML } = makeRender({});
  /* QUESTION reason 과 ANSWER note 에는 pass/fail 이라는 말이 들어 있다. */
  const q = agentChatTurnHTML(QUESTION);
  assert.doesNotMatch(q, /\bfail\b/i);
  assert.match(q, /실패로 올리고 있거든/);
  const a = agentChatTurnHTML(ANSWER);
  assert.doesNotMatch(a, /\bfail\b/i);
  assert.doesNotMatch(a, /\bpass\b/i);
  assert.match(a, /통과, 이력 없으면 실패/);
});

test("내가 보낸 메시지는 오른쪽 노란 말풍선, 뮤즈 답은 왼쪽 말풍선이다", () => {
  const { agentChatLocalTurnHTML } = makeRender({});
  const pending = agentChatLocalTurnHTML(LOCAL_PENDING);
  assert.match(pending, /gc-user-row/);
  assert.match(pending, /gc-user-bubble/);
  assert.match(pending, /오늘 점심 뭐 먹지\?/);
  assert.match(pending, /10:04/);
  assert.match(pending, /메타 뮤즈가 확인 중이에요/);
  assert.ok(pending.indexOf("오늘 점심 뭐 먹지?") < pending.indexOf("메타 뮤즈가 확인 중이에요"));

  const done = agentChatLocalTurnHTML(LOCAL_DONE);
  assert.match(done, /로우차트 주소 알려줘/);
  assert.match(done, /lowchart\.com\/\{productId\}-\{itemId\}야\./);
  assert.doesNotMatch(done, /확인 중이에요/);

  const empty = agentChatLocalTurnHTML({ ...LOCAL_DONE, reply: "" });
  assert.match(empty, /답변이 도착했는데 본문이 비어 있어요/);
});

test("feed 대화와 내 메시지는 시간 순으로 합쳐지고 날짜 구분선이 보인다", () => {
  const { agentChatListHTML } = makeRender({ items: [DONE] }, [LOCAL_DONE]);
  const out = agentChatListHTML([DONE]);
  assert.ok(out.indexOf("켈로그 아몬드 푸레이크") < out.indexOf("로우차트 주소 알려줘"));
  assert.equal(out.match(/render-chat-date/g).length, 1);
  assert.match(out, /2026년 12월 10일/);
  const nextDay = makeRender({ items: [DONE] }, [{ ...LOCAL_DONE, id: "mc_3", message: "다음 날 질문", at: Date.parse("2026-12-11T09:00:00+09:00") }]);
  const two = nextDay.agentChatListHTML([DONE, { ...DONE, id: "mh_3", title: "다음 날 상품", created_at: "2026-12-11T09:00:00+09:00" }]);
  assert.equal(two.match(/render-chat-date/g).length, 2);
  assert.match(two, /2026년 12월 11일/);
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

test("목록은 최근 200건까지만 시간 순으로 그린다 — 카드 30건 상한과 다르다", () => {
  const { agentChatListHTML } = makeRender({});
  const items = Array.from({ length: 205 }, (_, i) => ({ ...PENDING, id: "mh_" + i, title: "상품 " + i }));
  const out = agentChatListHTML(items);
  assert.match(out, /상품 5<\/strong>/);
  assert.match(out, /상품 204<\/strong>/);
  assert.doesNotMatch(out, /상품 4<\/strong>/);
  assert.ok(out.indexOf("상품 5<") < out.indexOf("상품 204<"));
  assert.match(agent, /var AGENT_CHAT_MAX = 200;/);
});

test("🧹 정리 버튼은 화면에서만 숨기고 다시 보기로 되돌린다", () => {
  /* 버튼이 헤더에 있고, 정리 시각은 sessionStorage 키 하나로 탭·카드가 공유한다. */
  assert.match(html, /id="agent-chat-clear"/);
  const board = html.slice(html.indexOf('id="agent-chat-board"'), html.indexOf('id="live-log"'));
  assert.match(board, /🧹 정리<\/button>/);
  assert.match(agent, /var AGENT_CHAT_CLEAR_KEY = "jabis-office-render-chat-cleared-v1";/);
  assert.match(extractFn("agentChatSetClearedAt"), /sessionStorage\.setItem\(AGENT_CHAT_CLEAR_KEY/);
  assert.match(extractFn("agentChatSetClearedAt"), /sessionStorage\.removeItem\(AGENT_CHAT_CLEAR_KEY/);
  assert.doesNotMatch(extractFn("agentChatSetClearedAt"), /fetch|agentChatPost|archive/, "정리는 서버를 건드리지 않는다");
  assert.match(extractFn("initAgentChat"), /getElementById\("agent-chat-clear"\)/);
  assert.match(extractFn("initAgentChat"), /agentChatSetClearedAt\(Date\.now\(\)\)/);
  assert.match(extractFn("initAgentChat"), /agent-chat-clear-restore/);
  assert.match(css, /\.render-chat-cleared\{/);

  /* cutoff 이전 항목은 숨기고, 이후 항목은 보인다. */
  const cleared = makeRender({ items: [DONE, PENDING], clearedAt: Date.parse("2026-12-10T09:15:00+09:00") });
  const out = cleared.agentChatHTML();
  assert.match(out, /🧹 정리됨 · 1건 숨김/);
  assert.match(out, /다시 보기/);
  assert.doesNotMatch(out, /켈로그 아몬드 푸레이크 600g/);
  assert.match(out, /락앤락 실리콘 멀티 찜기 1\.2L/);
  /* 새로 들어온 항목은 다음 폴링 때 정상적으로 보인다. */
  const fresh = makeRender({ items: [DONE, PENDING, { ...PENDING, id: "mh_9", title: "새로 온 상품", created_at: "2026-12-10T09:30:00+09:00" }], clearedAt: Date.parse("2026-12-10T09:15:00+09:00") });
  assert.match(fresh.agentChatHTML(), /새로 온 상품/);
  /* 전부 정리하면 정리 문구가 보인다. */
  const all = makeRender({ items: [DONE], clearedAt: Date.parse("2026-12-10T09:15:00+09:00") });
  assert.match(all.agentChatHTML(), /정리했어요 · 새 대화가 오면 여기에 보여요/);
  assert.doesNotMatch(all.agentChatHTML(), /아직 주고받은 핫딜 검증 대화가 없습니다/);
  /* 날짜 없는 항목은 정리로 사라지지 않는다. */
  const nodate = makeRender({ items: [{ ...DONE, created_at: "" }], clearedAt: Date.parse("2026-12-10T09:15:00+09:00") });
  assert.match(nodate.agentChatHTML(), /켈로그 아몬드 푸레이크 600g/);
  /* 내 메시지도 정리 시각 이전이면 숨긴다. */
  const local = makeRender({ items: [], clearedAt: Date.parse("2026-12-10T10:10:00+09:00") }, [LOCAL_DONE, LOCAL_PENDING]);
  assert.match(local.agentChatHTML(), /🧹 정리됨 · 2건 숨김/);
  assert.doesNotMatch(local.agentChatHTML(), /로우차트 주소 알려줘/);
  assert.doesNotMatch(local.agentChatHTML(), /오늘 점심 뭐 먹지\?/);
  /* 다시 보기는 정리 시각을 지운다. */
  const r = makeRender({ items: [DONE], clearedAt: Date.parse("2026-12-10T09:15:00+09:00") });
  r.agentChatSetClearedAt(0);
  assert.match(r.agentChatHTML(), /켈로그 아몬드 푸레이크 600g/);
  assert.doesNotMatch(r.agentChatHTML(), /정리됨/);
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

test("채팅방은 작고 담백하다 — 최대 560px, 입력창, 390px 내비", () => {
  assert.match(css, /\.render-chat-list\{max-width:560px/);
  assert.match(css, /\.render-chat-date\{/);
  assert.match(css, /\.render-chat-list \.gc-user-bubble\{background:#FEE500/);
  assert.match(css, /\.render-chat-list \.gc-agent-bubble,.render-chat-list \.gc-user-bubble\{font-size:12px/);
  /* 입력창은 보드 세로 flex 맨 아래에 붙는다 — 목록이 스크롤 상자라 sticky가 필요 없다. */
  assert.match(css, /\.agent-chat-form\{display:flex;gap:6px;width:100%;max-width:560px/);
  assert.doesNotMatch(css, /\.agent-chat-form\{position:sticky/);
  assert.match(css, /@media\(max-width:420px\)\{\s*\.office-nav\{gap:4px/);
});

test("입력창은 3줄 높이로 크고 탭은 왼쪽 정렬, 맨 밑 설명란은 없다 (gc176)", () => {
  /* 맨 밑 설명란(#agent-chat-note)은 숨겨 목록 높이를 넘긴다. */
  assert.match(css, /html\[data-view="agentchat"\] #agent-chat-note\{display:none!important\}/);
  /* 모드 탭은 가운데 기둥 안에서 왼쪽에 붙고 내용 너비만 쓴다. */
  assert.match(css, /html\[data-view="agentchat"\] \.agent-chat-modes\{margin:10px 0 0;max-width:none;width:fit-content;grid-template-columns:auto auto\}/);
  /* 입력창 기본 3줄 높이·16px 유지(iOS 줌 방지)·자동 높이 상한 180px, 버튼은 하단 정렬. */
  assert.match(css, /\.agent-chat-form textarea\{min-height:90px;max-height:180px;font-size:16px/);
  assert.match(css, /\.agent-chat-form button\{align-self:flex-end\}/);
  assert.match(agent, /Math\.min\(acInput\.scrollHeight, 180\)/);
});

test("HTML 주입은 한 곳뿐이고, 입력창은 id 로만 묶는다", () => {
  const sinks = agent.match(/\.innerHTML\s*=/g) || [];
  assert.equal(sinks.length, 1, `innerHTML 대입이 ${sinks.length}곳입니다 — setAgentChatHTML 하나로 보내야 합니다`);
  assert.match(extractFn("setAgentChatHTML"), /el\.innerHTML = markup == null \? "" : String\(markup\)/);
  assert.match(agent, /getElementById\("agent-chat-input"\)/);
  assert.match(agent, /getElementById\("agent-chat-send"\)/);
  assert.doesNotMatch(agent, /postTask/);
});

test("입력창은 카톡식 맨밑 바 — [+]·이모티콘·화살표 보내기 (gc178)", () => {
  const board = html.slice(html.indexOf('id="agent-chat-board"'), html.indexOf('id="live-log"'));
  assert.match(board, /<button type="button" id="agent-chat-plus" class="agent-chat-plus" aria-label="받는 대상 접기\/펼치기" aria-expanded="true" aria-controls="agent-room-targets">＋<\/button>/);
  assert.match(board, /<button type="button" id="agent-chat-emoji" class="agent-chat-emoji" aria-label="이모티콘" aria-expanded="false" aria-controls="agent-chat-emoji-pop" aria-haspopup="true">😊<\/button>/);
  assert.match(board, /<div class="agent-chat-emoji-pop" id="agent-chat-emoji-pop" role="group" aria-label="이모티콘 선택" hidden>/);
  assert.match(board, /<button type="button" data-emoji="😀">😀<\/button>/);
  assert.doesNotMatch(board, /agent-chat-hash/, "# 버튼은 없다 — 비서실 채팅방에 # 기능이 없다");
  assert.match(agent, /var agentChatTargetsFolded = false;/);
  assert.match(extractFn("paintActiveAgentChat"), /agentChatMode !== "room" \|\| agentChatTargetsFolded/);
  assert.match(extractFn("initAgentChat"), /getElementById\("agent-chat-plus"\)/);
  assert.match(extractFn("initAgentChat"), /getElementById\("agent-chat-emoji-pop"\)/);
  assert.match(extractFn("initAgentChat"), /data-emoji/);
  assert.match(extractFn("initAgentChat"), /selectionStart/);
  assert.match(css, /\.agent-chat-form \.agent-chat-plus,\.agent-chat-form \.agent-chat-emoji,\.agent-chat-form \.agent-chat-send\{[^}]*border-radius:50%/);
  assert.match(css, /\.agent-chat-form textarea\{[^}]*border-radius:20px/);
  assert.match(css, /\.agent-chat-emoji-pop\{position:absolute/);
  assert.match(css, /\.agent-chat-form textarea\{min-height:90px;max-height:180px;font-size:16px/);
});

test("세팅값 — 폴링 3초·보관 20건·하단 판정 80px, 상한 200건", () => {
  assert.match(agent, /var AGENT_CHAT_POLL_MS = 3000;/);
  assert.match(agent, /var AGENT_CHAT_MSG_MAX = 20;/);
  assert.match(agent, /list\.scrollHeight - list\.scrollTop - list\.clientHeight < 80;/);
  assert.match(agent, /var AGENT_CHAT_MAX = 200;/);
  assert.match(agent, /var AGENT_CHAT_TIMEOUT_MS = 12000;/);
  assert.match(agent, /var AGENT_CHAT_MAX_MESSAGE = 4000;/);
});

test("접근성 — 탭·토글·팝업·상태 ARIA, 모달 설명·캘린더 label·잠금 h2 (gc181)", () => {
  const board = html.slice(html.indexOf('id="agent-chat-board"'), html.indexOf('id="live-log"'));
  assert.match(board, /role="tab" aria-selected="true" aria-controls="agent-chat-list"/);
  assert.match(board, /role="tab" aria-selected="false" aria-controls="agent-chat-list"/);
  assert.match(board, /id="agent-chat-list" role="tabpanel"/);
  assert.match(board, /id="agent-chat-send-note" role="status" aria-live="polite"/);
  assert.match(html, /aria-describedby="news-confirm-text"/);
  assert.match(html, /id="tm-saved" role="status" aria-live="polite"/);
  assert.match(html, /<label class="cal-field" for="cal-summary">/);
  assert.match(html, /<label class="cal-field" for="cal-date">/);
  assert.match(html, /<label class="cal-field" for="cal-time">/);
  assert.match(html, /<label class="cal-field" for="cal-memo">/);
  assert.match(html, /<h2 id="lock-title">피클 비서실<\/h2>/);
  assert.doesNotMatch(html, /<h1 id="lock-title">/);
  assert.match(html, /<script src="https:\/\/accounts.google.com\/gsi\/client" async><\/script>/);
  assert.doesNotMatch(html, /gsi\/client" async defer/);
});

/* ---------- 증분 렌더링 (gc182) ---------- */

function makeIncrementalHarness() {
  function parseTopLevel(markup) {
    var out = [];
    var re = /<(div|section|p)\b[^>]*>([\s\S]*?)<\/\1>/g;
    var m;
    while ((m = re.exec(String(markup || ""))) !== null) {
      var cls = /class="([^"]*)"/.exec(m[0]);
      out.push(makeNode(m[1].toUpperCase(), cls ? cls[1] : ""));
    }
    return out;
  }
  function makeNode(tag, cls) {
    var el = {
      tagName: tag, className: cls || "", id: "", textContent: "",
      hidden: false, scrollTop: 0, scrollHeight: 0, clientHeight: 400,
      children: [], parentNode: null, nextSibling: null,
      _innerHTMLWrites: 0,
      classList: { contains: function (c) { return (" " + el.className + " ").indexOf(" " + c + " ") !== -1; } },
      addEventListener: function () {},
      appendChild: function (node) {
        if (node && node._isFragment) {
          node.children.forEach(function (c) { c.parentNode = el; el.children.push(c); });
        } else {
          node.parentNode = el;
          el.children.push(node);
        }
        el.scrollHeight = el.children.length * 40;
        return node;
      },
      removeChild: function (node) {
        var i = el.children.indexOf(node);
        if (i >= 0) el.children.splice(i, 1);
        node.parentNode = null;
        el.scrollHeight = el.children.length * 40;
        return node;
      },
      insertBefore: function (node, ref) {
        var i = ref ? el.children.indexOf(ref) : -1;
        node.parentNode = el;
        if (i < 0) el.children.push(node);
        else el.children.splice(i, 0, node);
        return node;
      },
    };
    Object.defineProperty(el, "innerHTML", {
      get: function () { return ""; },
      set: function (val) {
        el._innerHTMLWrites += 1;
        el.children = parseTopLevel(val);
        el.children.forEach(function (c) { c.parentNode = el; });
        el.scrollHeight = el.children.length * 40;
      },
    });
    return el;
  }
  var list = makeNode("DIV", "render-chat-list agent-chat-list");
  list.id = "agent-chat-list";
  var parent = makeNode("DIV", "");
  parent.appendChild(list);
  var stubs = {};
  ["agent-chat-tag", "agent-chat-subtitle", "agent-chat-notice", "agent-chat-note"].forEach(function (id) {
    var s = makeNode("SPAN", "");
    s.id = id;
    stubs[id] = s;
  });
  var fragmentCalls = 0;
  var fakeDocument = {
    getElementById: function (id) {
      if (id === "agent-chat-list") return list;
      if (stubs[id]) return stubs[id];
      var found = null;
      parent.children.forEach(function (c) { if (c.id === id) found = c; });
      return found;
    },
    createElement: function (tag) { return makeNode(String(tag || "div").toUpperCase(), ""); },
    createRange: function () {
      return {
        selectNodeContents: function () {},
        createContextualFragment: function (markup) {
          fragmentCalls += 1;
          return { _isFragment: true, children: parseTopLevel(markup) };
        },
      };
    },
  };
  var source =
    extractFn("esc") + "\n" + extractFn("safeUrl") + "\n" + extractFn("oneLine") + "\n" +
    extractFn("emptyStateHTML") + "\n" + extractFn("agentChatFailReason") + "\n" +
    extractFn("agentChatWon") + "\n" + extractFn("agentChatPct") + "\n" +
    extractFn("agentChatTime") + "\n" + extractFn("agentChatKstParts") + "\n" +
    extractFn("agentChatKstTime") + "\n" + extractFn("agentChatDayKeyMs") + "\n" +
    extractFn("agentChatDayKeyIso") + "\n" + extractFn("agentChatDateLabel") + "\n" +
    extractFn("agentChatKind") + "\n" + extractFn("agentChatChatSpeaker") + "\n" +
    extractFn("agentChatChatBody") + "\n" + extractFn("agentChatTurnHTML") + "\n" +
    extractFn("agentChatDealTurnHTML") + "\n" + extractFn("agentChatChatTurnHTML") + "\n" +
    extractFn("agentChatLocalTurnHTML") + "\n" +
    extractFn("agentChatItemTs") + "\n" + extractFn("agentChatIsCleared") + "\n" +
    extractFn("agentChatLocalIsCleared") + "\n" + extractFn("agentChatVisibleItems") + "\n" +
    extractFn("agentChatHiddenCount") + "\n" + extractFn("agentChatClearedHTML") + "\n" +
    extractFn("agentRoomSpeakerMeta") + "\n" + extractFn("agentRoomTargetLabel") + "\n" +
    extractFn("agentRoomItemHTML") + "\n" + extractFn("agentRoomListHTML") + "\n" +
    extractFn("agentRoomHTML") + "\n" +
    extractFn("agentChatListHTML") + "\n" + extractFn("agentChatHTML") + "\n" +
    extractFn("setAgentChatHTML") + "\n" + extractFn("agentChatListNearBottom") + "\n" +
    extractFn("agentChatAppendHTML") + "\n" + extractFn("agentChatEnsureToBottomBtn") + "\n" +
    extractFn("agentChatIsDateDivider") + "\n" + extractFn("agentChatDetectPrefixCount") + "\n" +
    extractFn("agentChatTrimOldest") + "\n" + extractFn("agentChatAppendList") + "\n" +
    extractFn("agentRoomVisibleItems") + "\n" + extractFn("agentChatFeedKey") + "\n" +
    extractFn("agentChatLocalSig") + "\n" + extractFn("agentChatMergedHotdealEntries") + "\n" +
    extractFn("agentChatResetRenderState") + "\n" + extractFn("agentChatPaintList") + "\n" +
    extractFn("paintAgentRoom") + "\n" + extractFn("paintAgentChat") + "\n" +
    "var AGENT_CHAT_MAX = 200;\n" +
    "var AGENT_CHAT_MSG_MAX = 20;\n" +
    "var AGENT_CHAT_CHAT_SOURCES = { \"muse-question\": true, \"jarvis-reply\": true };\n" +
    "var AGENT_CHAT_CHAT_PREFIXES = [\"[질문]\", \"[자비스→뮤즈 답변]\", \"[대화]\"];\n" +
    "var agentChatClearedAt = 0;\n" +
    "var agentChatListForceBottom = false;\n" +
    "var agentChatRenderState = { mode: \"\", listEl: null, clearedAt: -1, hasError: false, hiddenCount: 0, renderedCount: 0, prefixCount: 0, lastDay: \"\", roomFirstSeq: 0, roomLastSeq: 0, hotdealMaxTs: 0, hotdealKeys: [], hotdealKeySet: {}, hotdealLocalSig: {} };\n" +
    "var agentChatMode = \"room\";\n" +
    "var agentRoom = { loaded: false, loading: false, at: 0, items: [], readCursors: {}, error: \"\" };\n" +
    "var agentChat = { loaded: false, loading: false, at: 0, items: [], error: \"\" };\n" +
    "var agentChatMsgs = [];\n" +
    "\nreturn { paintAgentRoom: paintAgentRoom, paintAgentChat: paintAgentChat, agentChatResetRenderState: agentChatResetRenderState, agentRoom: agentRoom, agentChat: agentChat, agentChatRenderState: agentChatRenderState, setMode: function (m) { agentChatMode = m; }, setMsgs: function (arr) { agentChatMsgs = arr; }, setClearedAt: function (ms) { agentChatClearedAt = ms; } };";
  var ctx = new Function("document", source)(fakeDocument);
  return { ctx: ctx, list: list, document: fakeDocument, getFragmentCalls: function () { return fragmentCalls; } };
}

function roomItem(seq, message, createdAt) {
  return { seq: seq, from: "pickle", to: "all", message: message, created_at: createdAt };
}

test("증분 렌더링 싱크 규칙 — innerHTML 대입 1곳·조각 파서 1곳, 금지 싱크 없음 (gc182)", () => {
  assert.equal((agent.match(/\.innerHTML\s*=/g) || []).length, 1, "innerHTML 대입은 setAgentChatHTML 한 곳뿐");
  assert.equal((agent.match(/createContextualFragment/g) || []).length, 1, "조각 파서는 agentChatAppendHTML 한 곳뿐");
  assert.doesNotMatch(agent, /insertAdjacentHTML/, "insertAdjacentHTML 금지");
  assert.doesNotMatch(agent, /\.outerHTML\s*=/, "outerHTML 대입 금지");
  assert.doesNotMatch(agent, /document\.write\s*\(/, "document.write 금지");
  assert.doesNotMatch(agent, /\beval\s*\(/, "eval 금지");
  assert.doesNotMatch(agent, /\bnew\s+Function\b/, "new Function 금지");
  assert.match(agent, /function setAgentChatMode\(mode\) \{\s*agentChatResetRenderState\(\);/, "모드 전환은 렌더 상태를 초기화한다");
});

test("3자 대화방 증분 렌더링 — 폴링은 새 항목만 덧붙이고 기존 노드는 그대로 (gc182)", () => {
  var h = makeIncrementalHarness();
  h.ctx.agentRoom.loaded = true;
  h.ctx.agentRoom.error = "";
  h.ctx.agentRoom.items = [
    roomItem(1, "m1", "2026-12-10T01:00:00+09:00"),
    roomItem(2, "m2", "2026-12-10T02:00:00+09:00"),
  ];
  h.ctx.paintAgentRoom();
  assert.equal(h.list._innerHTMLWrites, 1, "첫 그리기는 전체 다시 그리기");
  assert.equal(h.list.children.length, 3, "날짜 구분선 1개 + 항목 2개");
  var initialNodes = h.list.children.slice();
  h.ctx.paintAgentRoom();
  assert.equal(h.list._innerHTMLWrites, 1, "변화 없는 폴링은 다시 그리지 않는다");
  assert.equal(h.getFragmentCalls(), 0, "변화 없는 폴링은 조각도 만들지 않는다");
  assert.deepEqual(h.list.children, initialNodes);
  h.ctx.agentRoom.items = h.ctx.agentRoom.items.concat([
    roomItem(3, "m3", "2026-12-10T03:00:00+09:00"),
    roomItem(4, "m4", "2026-12-11T04:00:00+09:00"),
  ]);
  h.ctx.paintAgentRoom();
  assert.equal(h.list._innerHTMLWrites, 1, "증분 덧붙이기는 innerHTML을 쓰지 않는다");
  assert.equal(h.getFragmentCalls(), 1, "증분 덧붙이기는 조각을 한 번 만든다");
  for (var i = 0; i < initialNodes.length; i++) {
    assert.strictEqual(h.list.children[i], initialNodes[i], "기존 노드 " + i + "번은 그대로여야 한다");
  }
  assert.equal(h.list.children.length, 6, "기존 3개 + 같은 날 1개 + 새 날짜 구분선 1개 + 새 항목 1개");
  assert.equal(h.list.children[4].classList.contains("render-chat-date"), true, "날짜가 바뀌면 구분선을 넣는다");
});

test("증분 렌더링 스크롤 — 위를 읽으면 위치 유지, 맨 아래면 따라간다 (gc182)", () => {
  var h = makeIncrementalHarness();
  h.ctx.agentRoom.loaded = true;
  h.ctx.agentRoom.error = "";
  var items = [];
  for (var i = 1; i <= 30; i++) items.push(roomItem(i, "msg-" + i, "2026-12-10T01:00:00+09:00"));
  h.ctx.agentRoom.items = items;
  h.ctx.paintAgentRoom();
  h.list.scrollTop = 200;
  h.ctx.agentRoom.items = items.concat([roomItem(31, "msg-31", "2026-12-10T02:00:00+09:00")]);
  h.ctx.paintAgentRoom();
  assert.equal(h.list.scrollTop, 200, "위를 읽고 있으면 스크롤 위치를 그대로 둔다");
  var btn = h.document.getElementById("agent-chat-to-bottom");
  assert.ok(btn && !btn.hidden, "위를 읽고 있으면 맨 아래로 버튼이 보인다");
  h.list.scrollTop = h.list.scrollHeight - h.list.clientHeight - 20;
  h.ctx.agentRoom.items = h.ctx.agentRoom.items.concat([roomItem(32, "msg-32", "2026-12-10T03:00:00+09:00")]);
  h.ctx.paintAgentRoom();
  assert.equal(h.list.scrollTop, h.list.scrollHeight, "맨 아래 근처면 새 메시지와 함께 맨 아래로 간다");
  assert.equal(btn.hidden, true, "맨 아래면 버튼이 숨는다");
});

test("증분 렌더링 상한 200 — 오래된 항목을 지우고 고아 날짜 구분선도 지운다", () => {
  var h = makeIncrementalHarness();
  h.ctx.agentRoom.loaded = true;
  h.ctx.agentRoom.error = "";
  var items = [
    roomItem(1, "day1-a", "2026-12-09T01:00:00+09:00"),
    roomItem(2, "day1-b", "2026-12-09T02:00:00+09:00"),
  ];
  for (var seq = 3; seq <= 200; seq++) items.push(roomItem(seq, "day2-" + seq, "2026-12-10T01:00:00+09:00"));
  h.ctx.agentRoom.items = items;
  h.ctx.paintAgentRoom();
  var seq3Node = h.list.children[4];
  assert.equal(h.list.children.filter(function (c) { return !c.classList.contains("render-chat-date"); }).length, 200);
  assert.equal(h.list.children.filter(function (c) { return c.classList.contains("render-chat-date"); }).length, 2);
  h.ctx.agentRoom.items = items.slice(2).concat([
    roomItem(201, "day2-201", "2026-12-10T02:00:00+09:00"),
    roomItem(202, "day2-202", "2026-12-10T03:00:00+09:00"),
  ]);
  h.ctx.paintAgentRoom();
  assert.equal(h.list._innerHTMLWrites, 1, "상한 정리도 증분 경로로 한다");
  var itemNodes = h.list.children.filter(function (c) { return !c.classList.contains("render-chat-date"); });
  var dividerNodes = h.list.children.filter(function (c) { return c.classList.contains("render-chat-date"); });
  assert.equal(itemNodes.length, 200, "항목은 200건으로 유지한다");
  assert.equal(dividerNodes.length, 1, "남은 항목이 없는 날짜 구분선은 지운다");
  assert.equal(h.list.children[0].classList.contains("render-chat-date"), true, "남은 날짜 구분선이 맨 앞에 온다");
  assert.strictEqual(itemNodes[0], seq3Node, "남은 가장 오래된 노드(seq 3)는 그대로여야 한다");
});

test("증분 렌더링 정리·초기화 — 정리 시각이 바뀌면 전체 다시 그리기 (gc182)", () => {
  var h = makeIncrementalHarness();
  h.ctx.agentRoom.loaded = true;
  h.ctx.agentRoom.error = "";
  h.ctx.agentRoom.items = [
    roomItem(1, "m1", "2026-12-10T01:00:00+09:00"),
    roomItem(2, "m2", "2026-12-10T02:00:00+09:00"),
  ];
  h.ctx.paintAgentRoom();
  assert.equal(h.list._innerHTMLWrites, 1);
  h.ctx.setClearedAt(Date.parse("2026-12-10T01:30:00+09:00"));
  h.ctx.paintAgentRoom();
  assert.equal(h.list._innerHTMLWrites, 2, "정리 시각이 바뀌면 전체 다시 그리기로 정리 상태를 반영한다");
  assert.equal(h.list.children.length, 3, "정리 배너 + 날짜 구분선 + 남은 항목 1개");
  h.ctx.agentChatResetRenderState();
  h.ctx.paintAgentRoom();
  assert.equal(h.list._innerHTMLWrites, 3, "상태 초기화 뒤에는 전체 다시 그리기를 한다");
});

test("핫딜 증분 렌더링 — 내 메시지를 중복하지 않고, 순서가 어긋나면 전체 다시 그리기 (gc182)", () => {
  var h = makeIncrementalHarness();
  h.ctx.setMode("hotdeal");
  h.ctx.agentChat.loaded = true;
  h.ctx.agentChat.error = "";
  h.ctx.agentChat.items = [
    { id: "h1", title: "Deal 1", source: "다사자", origin_url: "", reported_price: null, reported_discount: null, result: {}, created_at: "2026-12-10T01:00:00+09:00", applied: false },
  ];
  h.ctx.setMsgs([{ id: "loc-1", message: "hello", reply: "", status: "pending", at: Date.parse("2026-12-10T02:00:00+09:00") }]);
  h.ctx.paintAgentChat();
  assert.equal(h.list._innerHTMLWrites, 1);
  var countAfterSend = h.list.children.length;
  var localNode = h.list.children[h.list.children.length - 1];
  h.ctx.paintAgentChat();
  assert.equal(h.list._innerHTMLWrites, 1, "변화 없는 폴링은 다시 그리지 않는다");
  assert.equal(h.list.children.length, countAfterSend, "내 메시지를 중복해서 그리지 않는다");
  assert.strictEqual(h.list.children[h.list.children.length - 1], localNode);
  h.ctx.agentChat.items = h.ctx.agentChat.items.concat([
    { id: "h2", title: "Deal 2", source: "다사자", origin_url: "", reported_price: null, reported_discount: null, result: {}, created_at: "2026-12-10T03:00:00+09:00", applied: false },
  ]);
  h.ctx.paintAgentChat();
  assert.equal(h.list._innerHTMLWrites, 1, "시간 순으로 오는 새 항목은 덧붙인다");
  assert.equal(h.list.children.length, countAfterSend + 1);
  h.ctx.agentChat.items = h.ctx.agentChat.items.concat([
    { id: "h-old", title: "Backfilled Deal", source: "다사자", origin_url: "", reported_price: null, reported_discount: null, result: {}, created_at: "2026-12-10T01:30:00+09:00", applied: false },
  ]);
  h.ctx.paintAgentChat();
  assert.equal(h.list._innerHTMLWrites, 2, "시간이 거꾸로 오는 항목은 전체 다시 그리기로 순서를 맞춘다");
});

test("증분 수신 병합·dedupe·trim·gap 탐지", () => {
  const src = extractFn("mergeAgentRoomItems") + "\n" + extractFn("detectAgentRoomGap") +
    "\nreturn { mergeAgentRoomItems, detectAgentRoomGap };";
  const { mergeAgentRoomItems, detectAgentRoomGap } = new Function(src)();
  const items = (seqs) => seqs.map((seq) => ({ seq, message: "m" + seq }));
  assert.deepEqual(mergeAgentRoomItems(items([1, 2, 3]), items([4, 5]), 200).map((i) => i.seq), [1, 2, 3, 4, 5]);
  const deduped = mergeAgentRoomItems(items([1, 2, 3]), [{ seq: 3, message: "new" }, { seq: 4, message: "m4" }], 200);
  assert.equal(deduped.length, 4);
  assert.equal(deduped[2].message, "new");
  const many = Array.from({ length: 198 }, (_, i) => ({ seq: i + 1 }));
  const trimmed = mergeAgentRoomItems(many, items([199, 200, 201, 202, 203]), 200);
  assert.equal(trimmed.length, 200);
  assert.equal(trimmed[0].seq, 4);
  assert.equal(trimmed[199].seq, 203);
  // gap: 상한 절단/서버 리셋이면 true, 연속·결번(삭제)이면 false
  assert.equal(detectAgentRoomGap(100, items(Array.from({ length: 200 }, (_, i) => 151 + i)), 350, 200), true);
  assert.equal(detectAgentRoomGap(100, items(Array.from({ length: 200 }, (_, i) => 101 + i)), 350, 200), true);
  assert.equal(detectAgentRoomGap(100, items(Array.from({ length: 200 }, (_, i) => 101 + i)), 300, 200), false);
  assert.equal(detectAgentRoomGap(100, items([102]), 102, 200), false);
  assert.equal(detectAgentRoomGap(500, items([1, 2, 3]), 3, 200), true);
  // 계약 핀: 증분 URL + feed limit
  assert.match(agent, /messages\?since=" \+ encodeURIComponent\(prevLatestSeq\)/);
  assert.match(agent, /muse-hotdeal\/feed\?limit=" \+ HOTDEAL_FEED_LIMIT/);
});

test("접근성·CSP 보강 핀 (base-uri none, aria-live, 모바일 입력 16px)", async () => {
  assert.match(html, /base-uri 'none'/);
  assert.match(html, /object-src 'none'/);
  assert.match(html, /id="agent-chat-list" role="tabpanel" aria-live="polite" aria-relevant="additions text"/);
  const styles = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(styles, /overflow-x: clip/);
  assert.match(styles, /:focus-visible/);
  assert.match(css, /overflow-wrap: anywhere/);
  assert.match(css, /#agent-chat-input \{ font-size: 16px; \}/);
});
