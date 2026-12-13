import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* 💬 렌더 채팅 · 핫딜 검증 (Round 89, 피드백 반영) — 대시보드 말풍선 대화방.

   피클(본폰 자비스)과 메타 뮤즈가 렌더 릴레이(`/api/muse-hotdeal` 큐)로 주고받는
   내용을 비서실에서 말풍선으로 읽기만 한다. 이 파일이 고정하는 계약:
   - 대시보드 카드 자리와 읽기 전용 문구 — 보내기 입력·버튼이 없다.
   - 목록은 `GET /api/muse-hotdeal/feed` 로만 읽고, 브라우저 코드에 키가 없다.
   - 28초마다 signal 을 확인해 바뀐 경우에만 갱신한다(대시보드 5분 캐시와는 다른 주기).
   - feed 항목은 종류별로 가른다: 진짜 검증(상품 후보, [재검증] 포함)은 피클 후보
     왼쪽 말풍선 + 뮤즈 검증 왼쪽 말풍선(✅/❌ + 현재가·할인율·이유) + 읽음 표시,
     일반 대화(source muse-question·jarvis-reply, 제목 [질문]·[자비스→뮤즈 답변]·
     [대화])는 pass/fail 뱃지 없이 평범한 대화 말풍선 하나로 보인다. 대화 항목에는
     "fail" 이라는 말이 본문에서도 보이지 않는다.
   - 판정 전에는 대기 문구만 보인다. 날짜가 바뀌면 날짜 구분선이 보인다.
   - 제목·이유·링크는 이스케이프되고 `javascript:` 링크는 빠진다.
   - 목록은 최근 30건까지만 그린다.
   - 말풍선은 카카오톡식으로 작고 담백하다(채팅 영역 최대 560px, agent-chat.css 공통). */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
const agentCss = await readFile(new URL("../agent-chat.css", import.meta.url), "utf8");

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
    extractFn("renderChatTime") + "\n" + extractFn("renderChatDayKeyIso") + "\n" +
    extractFn("renderChatDateLabel") + "\n" + extractFn("renderChatKind") + "\n" +
    extractFn("renderChatChatSpeaker") + "\n" + extractFn("renderChatLineHTML") + "\n" + extractFn("renderChatChatLines") + "\n" + extractFn("renderChatChatBodyHTML") + "\n" +
    extractFn("renderChatTurnHTML") + "\n" + extractFn("renderChatDealTurnHTML") + "\n" +
    extractFn("renderChatChatTurnHTML") + "\n" +
    "var INSTANT_OFFSET_MAX_MINUTES = 840;\n" + extractFn("stampMs") + "\n" +
    extractFn("renderChatItemTs") + "\n" + extractFn("renderChatIsCleared") + "\n" +
    extractFn("renderChatVisibleItems") + "\n" + extractFn("renderChatHiddenCount") + "\n" +
    extractFn("renderChatClearedHTML") + "\n" + extractFn("renderChatSetClearedAt") + "\n" +
    extractFn("renderChatListHTML") + "\n" + extractFn("renderChatHTML") + "\n" +
    "var RENDER_CHAT_MAX = 30;\n" +
    "var RENDER_CHAT_CHAT_SOURCES = { \"muse-question\": true, \"jarvis-reply\": true };\n" +
    "var RENDER_CHAT_CHAT_PREFIXES = [\"[질문]\", \"[자비스→뮤즈 답변]\", \"[대화]\"];\n" +
    "var renderChatClearedAt = " + JSON.stringify((initial && initial.clearedAt) || 0) + ";\n" +
    "var renderChat = " + JSON.stringify({ loaded: true, loading: false, at: 0, items: [], error: "", ...initial }) + ";\n" +
    "\nreturn { renderChatKind: renderChatKind, renderChatTurnHTML: renderChatTurnHTML, renderChatListHTML: renderChatListHTML, renderChatHTML: renderChatHTML, renderChatSetClearedAt: renderChatSetClearedAt, renderChatVisibleItems: renderChatVisibleItems, renderChatHiddenCount: renderChatHiddenCount, renderChatClearedHTML: renderChatClearedHTML };";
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

test("카드 자리가 대시보드에 있고 읽기 전용임을 밝힌다", () => {
  for (const id of ["dash-render-chat", "dash-render-chat-list", "dash-render-chat-tag", "dash-render-chat-note", "dash-render-chat-refresh", "dash-render-chat-clear"]) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} 가 index.html 에 없습니다`);
  }
  assert.match(html, /렌더 채팅 · 핫딜 검증/);
  assert.match(html, /읽기 전용 — 여기서 보낼 수 없습니다/);
  const card = html.slice(html.indexOf('id="dash-render-chat"'), html.indexOf('id="dash-briefings"'));
  assert.doesNotMatch(card, /<(form|input|textarea)/, "읽기 전용 카드에 보내기 입력이 있으면 안 됩니다");
  assert.match(css, /\.render-chat-list \{/);
  assert.match(css, /\.render-chat-read \{/);
});

test("목록은 feed 로만 읽고 키를 싣지 않으며 28초 signal-first 로 갱신한다", () => {
  const load = extractFn("loadRenderChat");
  assert.match(load, /\/api\/muse-hotdeal\/feed/);
  assert.match(load, /fetchDashJson\(/);
  assert.doesNotMatch(load, /X-API-Key|OFFICE_STATUS_KEY|BRIDGE_SECRET/, "브라우저 코드에 키가 있으면 안 됩니다");
  assert.match(extractFn("paintDashboard"), /loadRenderChat\(false\)/);
  assert.match(extractFn("paintDashboard"), /startRenderChatPolling\(\)/);
  assert.match(app, /var RENDER_CHAT_POLL_MS = 28000;/);
  assert.match(extractFn("startRenderChatPolling"), /setInterval\(function \(\) \{[\s\S]*?pollRenderChatSignal\(\)/);
  assert.match(extractFn("pollRenderChatSignal"), /\/api\/muse-hotdeal\/signal/);
  assert.match(extractFn("startRenderChatPolling"), /RENDER_CHAT_POLL_MS/);
  assert.doesNotMatch(app.slice(app.indexOf("function loadRenderChat"), app.indexOf("function startRenderChatPolling")), /muse-chat\/send|postTask/, "렌더 채팅 뷰에서 보내는 경로가 있으면 안 됩니다");
});

test("진짜 검증은 피클 왼쪽, 뮤즈 검증 왼쪽 말풍선으로 보인다", () => {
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
  /* 뮤즈 검증은 더 이상 오른쪽 노란 말풍선이 아니다 — 왼쪽 말풍선이다. */
  assert.doesNotMatch(out, /gc-user-row/);
  assert.doesNotMatch(out, /gc-user-bubble/);
  /* 왼쪽(피클)이 뮤즈 검증보다 먼저 나온다 — 말풍선 순서가 대화 순서다. */
  assert.ok(out.indexOf("피클 · 본폰 자비스") < out.indexOf("✅ 검증 통과"));

  const read = renderChatTurnHTML({ ...DONE, applied: true, acked_at: "2026-12-10T09:16:00+09:00" });
  assert.match(read, /✓ 피클이 읽음/);
  assert.doesNotMatch(read, /피클 확인 대기/);

  const failed = renderChatTurnHTML({ ...DONE, result: { ...DONE.result, verdict: "fail", current_price: 8100, discount_rate: 12.3, reason: "역대 최저가 아님" } });
  assert.match(failed, /❌ 검증 실패/);
  assert.match(failed, /현재가 8,100원/);
});

test("현재가 0인 fail 항목은 '현재가 확인 불가'로 보이고 '0원'이 안 보인다", () => {
  const { renderChatTurnHTML } = makeRender({});
  /* 옛 fail 항목에 current_price 0이 들어 있으면 화면에 '현재가 0원'이 아니라 '현재가 확인 불가'가 보인다. */
  const zero = renderChatTurnHTML({ ...DONE, result: { verdict: "fail", current_price: 0, discount_rate: 12.3, reason: "현재가를 확인하지 못했어요", received_at: "2026-12-10T09:15:00+09:00" } });
  assert.match(zero, /❌ 검증 실패/);
  assert.match(zero, /현재가 확인 불가/);
  assert.doesNotMatch(zero, /현재가 0원/);
  assert.doesNotMatch(zero, /신고가 0원/);
  /* 신고가 0원도 '신고가 확인 불가'가 된다. */
  const zeroReported = renderChatTurnHTML({ ...DONE, reported_price: 0, result: { verdict: "fail", current_price: 0, discount_rate: 12.3, reason: "가격을 확인하지 못했어요", received_at: "2026-12-10T09:15:00+09:00" } });
  assert.match(zeroReported, /신고가 확인 불가/);
  assert.doesNotMatch(zeroReported, /현재가 0원/);
  assert.doesNotMatch(zeroReported, /신고가 0원/);
  /* current_price가 아예 없어도 '현재가 확인 불가', 정상이면 기존처럼 '현재가 X원'. */
  const missing = renderChatTurnHTML({ ...DONE, result: { verdict: "fail", discount_rate: 12.3, reason: "가격 이력이 없어요", received_at: "2026-12-10T09:15:00+09:00" } });
  assert.match(missing, /현재가 확인 불가/);
  const ok = renderChatTurnHTML({ ...DONE, result: { ...DONE.result, verdict: "fail", current_price: 8100, discount_rate: 12.3, reason: "역대 최저가 아님" } });
  assert.match(ok, /현재가 8,100원/);
});

test("[재검증] 항목도 진짜 검증으로 뱃지가 보인다", () => {
  const { renderChatKind, renderChatTurnHTML } = makeRender({});
  assert.equal(renderChatKind(RECHECK), "deal");
  const out = renderChatTurnHTML(RECHECK);
  assert.match(out, /\[재검증\] 켈로그 아몬드 푸레이크 600g/);
  assert.match(out, /❌ 검증 실패/);
  assert.match(out, /현재가 4,640원/);
});

test("판정 전에는 뮤즈 말풍선 대신 대기 문구만 보인다", () => {
  const { renderChatTurnHTML } = makeRender({});
  const out = renderChatTurnHTML(PENDING);
  assert.match(out, /락앤락 실리콘 멀티 찜기 1\.2L/);
  assert.match(out, /⏳ 메타 뮤즈 검증 대기 중/);
  assert.doesNotMatch(out, /검증 통과|검증 실패/);
  assert.doesNotMatch(out, /피클이 읽음|피클 확인 대기/);
});

test("일반 대화 항목에는 pass/fail 뱃지가 없고 대화 말풍선만 보인다", () => {
  const { renderChatKind, renderChatTurnHTML } = makeRender({});
  assert.equal(renderChatKind(QUESTION), "chat");
  assert.equal(renderChatKind(ANSWER), "chat");
  assert.equal(renderChatKind(DIALOG), "chat");
  assert.equal(renderChatKind(DONE), "deal");
  assert.equal(renderChatKind({ ...DONE, source: "muse-question" }), "chat");

  const q = renderChatTurnHTML(QUESTION);
  assert.match(q, /메타 뮤즈/);
  assert.match(q, /역대 최저가랑 가격 이력을 어떻게 확인해/);
  assert.doesNotMatch(q, /검증 통과|검증 실패|✅|❌/);
  assert.doesNotMatch(q, /피클이 읽음|피클 확인 대기/);

  const a = renderChatTurnHTML(ANSWER);
  assert.match(a, /피클 · 본폰 자비스/);
  assert.match(a, /로우차트: 라이브 브라우저로 열어야 차트 표시/);
  assert.doesNotMatch(a, /검증 통과|검증 실패|✅|❌/);

  const d = renderChatTurnHTML(DIALOG);
  assert.match(d, /메타 뮤즈/);
  assert.match(d, /Q\. 오늘 점심 뭐 먹지\? A\. 김치찌개가 좋겠어요\./);
  assert.doesNotMatch(d, /검증 통과|검증 실패|✅|❌/);
});

test("대화 본문에 남은 pass/fail 이라는 말은 화면에 보이지 않는다", () => {
  const { renderChatTurnHTML } = makeRender({});
  /* QUESTION reason 과 ANSWER note 에는 pass/fail 이라는 말이 들어 있다. */
  const q = renderChatTurnHTML(QUESTION);
  assert.doesNotMatch(q, /\bfail\b/i);
  assert.match(q, /실패로 올리고 있거든/);
  const a = renderChatTurnHTML(ANSWER);
  assert.doesNotMatch(a, /\bfail\b/i);
  assert.doesNotMatch(a, /\bpass\b/i);
  assert.match(a, /통과, 이력 없으면 실패/);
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

test("날짜 구분선은 날짜가 바뀔 때만 보인다", () => {
  const { renderChatListHTML } = makeRender({});
  const next = { ...DONE, id: "mh_3", title: "다음 날 상품", created_at: "2026-12-11T09:00:00+09:00" };
  const out = renderChatListHTML([DONE, next]);
  assert.match(out, /2026년 12월 10일/);
  assert.match(out, /2026년 12월 11일/);
  assert.ok(out.indexOf("2026년 12월 10일") < out.indexOf("켈로그 아몬드 푸레이크"));
  assert.ok(out.indexOf("2026년 12월 11일") < out.indexOf("다음 날 상품"));
  assert.equal(out.match(/render-chat-date/g).length, 2);
  const same = renderChatListHTML([DONE, PENDING]);
  assert.equal(same.match(/render-chat-date/g).length, 1);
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

test("🧹 정리 버튼은 화면에서만 숨기고 다시 보기로 되돌린다", () => {
  assert.match(html, /id="dash-render-chat-clear"/);
  const card = html.slice(html.indexOf('id="dash-render-chat"'), html.indexOf('id="dash-briefings"'));
  assert.match(card, /🧹 정리<\/button>/);
  assert.match(app, /var RENDER_CHAT_CLEAR_KEY = "jabis-office-render-chat-cleared-v1";/);
  /* 탭과 같은 키를 쓴다 — 두 화면이 같은 정리 상태를 본다. */
  assert.match(app, /jabis-office-render-chat-cleared-v1/);
  assert.match(extractFn("renderChatSetClearedAt"), /sessionStorage\.setItem\(RENDER_CHAT_CLEAR_KEY/);
  assert.match(extractFn("renderChatSetClearedAt"), /sessionStorage\.removeItem\(RENDER_CHAT_CLEAR_KEY/);
  assert.doesNotMatch(extractFn("renderChatSetClearedAt"), /fetch|archive/, "정리는 서버를 건드리지 않는다");
  assert.match(extractFn("paintRenderChat"), /getElementById\("dash-render-chat-clear"\)/);
  assert.match(extractFn("paintRenderChat"), /renderChatSetClearedAt\(Date\.now\(\)\)/);
  assert.match(extractFn("paintRenderChat"), /dash-render-chat-clear-restore/);
  assert.match(agentCss, /\.render-chat-cleared\{/);

  /* cutoff 이전 항목은 숨기고, 이후 항목은 보인다. */
  const cleared = makeRender({ items: [DONE, PENDING], clearedAt: Date.parse("2026-12-10T09:15:00+09:00") });
  const out = cleared.renderChatHTML();
  assert.match(out, /🧹 정리됨 · 1건 숨김/);
  assert.match(out, /다시 보기/);
  assert.doesNotMatch(out, /켈로그 아몬드 푸레이크 600g/);
  assert.match(out, /락앤락 실리콘 멀티 찜기 1\.2L/);
  /* 새로 들어온 항목은 다음 폴링 때 정상적으로 보인다. */
  const fresh = makeRender({ items: [DONE, PENDING, { ...PENDING, id: "mh_9", title: "새로 온 상품", created_at: "2026-12-10T09:30:00+09:00" }], clearedAt: Date.parse("2026-12-10T09:15:00+09:00") });
  assert.match(fresh.renderChatHTML(), /새로 온 상품/);
  /* 전부 정리하면 정리 문구가 보인다. */
  const all = makeRender({ items: [DONE], clearedAt: Date.parse("2026-12-10T09:15:00+09:00") });
  assert.match(all.renderChatHTML(), /정리했어요 · 새 대화가 오면 여기에 보여요/);
  assert.doesNotMatch(all.renderChatHTML(), /아직 주고받은 핫딜 검증 대화가 없습니다/);
  /* 날짜 없는 항목은 정리로 사라지지 않는다. */
  const nodate = makeRender({ items: [{ ...DONE, created_at: "" }], clearedAt: Date.parse("2026-12-10T09:15:00+09:00") });
  assert.match(nodate.renderChatHTML(), /켈로그 아몬드 푸레이크 600g/);
  /* 다시 보기는 정리 시각을 지운다. */
  const r = makeRender({ items: [DONE], clearedAt: Date.parse("2026-12-10T09:15:00+09:00") });
  r.renderChatSetClearedAt(0);
  assert.match(r.renderChatHTML(), /켈로그 아몬드 푸레이크 600g/);
  assert.doesNotMatch(r.renderChatHTML(), /정리됨/);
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

test("채팅방은 작고 담백하다 — 최대 560px, 날짜 구분선, 노란 내 말풍선", () => {
  assert.match(agentCss, /\.render-chat-list\{max-width:560px/);
  assert.match(agentCss, /\.render-chat-date\{/);
  assert.match(agentCss, /\.render-chat-list \.gc-user-bubble\{background:#FEE500/);
  assert.match(agentCss, /\.render-chat-list \.gc-agent-bubble,.render-chat-list \.gc-user-bubble\{font-size:12px/);
  assert.match(agentCss, /@media\(max-width:420px\)\{\s*\.office-nav\{gap:4px/);
});
