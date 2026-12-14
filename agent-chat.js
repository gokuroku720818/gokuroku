/* =========================================================
   💬 에이전트채팅방 탭 — 피클(본폰 자비스) ↔ 메타 뮤즈 렌더 채팅 전체 대화
   + 여기서 직접 물어보기 (릴레이 서버 /api/muse-chat 큐, source "agent-chat")

   대시보드 `💬 렌더 채팅 · 핫딜 검증` 카드와 같은 렌더 릴레이(`/api/muse-hotdeal` 큐)
   대화를 말풍선으로 보여 주되, 카드의 최근 30건 상한 없이 최대 200건까지 보여 준다.
   이 탭이 열려 있을 때만 3초마다 signal 을 확인해 바뀐 경우에만 갱신하고, 다른 탭으로 가거나 브라우저 탭이
   숨겨지면 폴링을 멈추고, 다시 열면 재개한다.

   feed 항목은 종류별로 가른다(source·제목 기준, 서버 kind 필드 없음):
   - 진짜 검증(상품 후보, [재검증] 포함): 피클 후보 말풍선(왼쪽) + 뮤즈 검증
     말풍선(왼쪽, ✅ 검증 통과 / ❌ 검증 실패) + 현재가·할인율·판정 이유 + 읽음 표시.
   - 일반 대화(source muse-question·jarvis-reply, 제목 [질문]·[자비스→뮤즈 답변]·
     [대화]): pass/fail 뱃지를 붙이지 않고 평범한 대화 말풍선 하나로 보여 준다.
     본문은 [질문]·[대화]면 result.reason, [답변]이면 note 이고, 본문에 남은
     "pass"/"fail" 이라는 말은 "통과"/"실패" 로 바꿔 화면에 fail 이 보이지 않게 한다.

   여기서 보내기: 아래 입력창의 메시지는 office 세션 Bearer 토큰으로
   POST /api/muse-chat/send (source "agent-chat") 에 간다. 보낸 메시지는
   sessionStorage("jabis-office-agent-chat-v1", 최대 40건)에 남아 새로고침해도
   유지되고, 뮤즈 답변은 GET /api/muse-chat/replies 폴링으로 받아 ack 한다.
   피클도 같은 [대화] 항목을 feed 에서 읽고 답할 수 있다 — muse-chat-signal 훅이
   agent-chat 메시지를 받으면 muse-chat reply 와 함께 feed 에 [대화] 항목을 올린다.

   말풍선은 카카오톡식으로 작고 담백하게: 채팅 영역 최대 560px 가운데 정렬,
   사용자 메시지는 오른쪽 노란 말풍선, 피클·뮤즈는 왼쪽 말풍선 + 아바타/이름,
   날짜 구분선과 말풍선별 시간을 둔다. 이 compact 규칙은 agent-chat.css 에 있고,
   대시보드 카드도 같은 클래스로 같은 모양을 쓴다.
   한 화면 스크롤(2026-12-11): 탭의 대화창은 한 화면 안에 들어오고 목록만
   안에서 스크롤한다(agent-chat.css). 그릴 때 맨 아래 근처에 있었으면 맨
   아래에 붙이고, 위를 읽고 있었으면 스크롤 위치를 유지한다(agentChatPaintList).

   🧹 정리 버튼을 누르면 누른 시각 이전의 메시지를 화면에서만 숨긴다(서버
   데이터는 그대로, "다시 보기"로 되돌릴 수 있다). 정리 시각은 sessionStorage
   에만 남고 대시보드 카드와 같은 키를 써서 두 화면이 같은 정리 상태를 본다.

   app.js 는 IIFE 라 대시보드 카드의 renderChat* 함수를 밖에서 부를 수 없다.
   그래서 말풍선 렌더링은 같은 규칙으로 이 파일에 둔다(같은 말풍선·같은 문구 —
   왼쪽 🥒 피클 후보, 왼쪽 🤖 메타 뮤즈 검증·대화, 판정 전 대기 문구, 읽음 표시).
   달라지는 것은 상한뿐이다: 카드 30건 → 탭 200건.

   인증은 office Google 세션 Bearer 토큰만 쓴다. 브라우저 코드에 API 키
   같은 비밀을 넣지 않는다 — 세션 토큰은 `sessionStorage` 에서만 읽는다.
   ========================================================= */
(function () {
  "use strict";

  var AGENT_CHAT_POLL_MS = 3000;
  var AGENT_CHAT_MAX = 200;
  var AGENT_CHAT_API = "https://ai-debate-room-sub.onrender.com";
  var AGENT_CHAT_SESSION_KEY = "jabis-office-google-session";
  var AGENT_CHAT_CFG_KEY = "jabis-office-brain-cfg-v1";
  var AGENT_CHAT_TIMEOUT_MS = 12000;
  /* 탭에서 보낸 메시지 기록 — 피클 대화 탭의 muse-chat 기록과 같은 방식
     (sessionStorage, 최대 40건). 키만 다르고 같은 릴레이 /api/muse-chat 큐를 쓴다. */
  var AGENT_CHAT_MSG_KEY = "jabis-office-agent-chat-v1";
  var AGENT_CHAT_MSG_MAX = 20;
  var AGENT_CHAT_MAX_MESSAGE = 4000;
  /* 🧹 정리(cutoff) — 버튼을 누른 시각(ms). 이 시각 이전에 만들어진 항목은
     화면에서만 숨긴다. 서버 데이터는 건드리지 않는다. sessionStorage 에만 남고
     탭을 닫으면 사라진다. 대시보드 카드(app.js)와 같은 키를 써서 두 화면이
     같은 정리 상태를 본다. */
  var AGENT_CHAT_CLEAR_KEY = "jabis-office-render-chat-cleared-v1";
  var agentChatClearedAt = 0;
  try { agentChatClearedAt = Number(sessionStorage.getItem(AGENT_CHAT_CLEAR_KEY)) || 0; } catch (e) { agentChatClearedAt = 0; }

  var agentChat = { loaded: false, loading: false, at: 0, items: [], error: "", feedVersion: null, repliedToken: null };
  var agentRoom = { loaded: false, loading: false, at: 0, items: [], readCursors: {}, error: "", latestSeq: -1 };
  var agentChatMode = "room";
  var agentRoomTarget = "all";
  var agentChatTargetsFolded = false;
  var agentChatTimer = 0;
  var agentChatMsgs = [];
  var agentChatPollingReplies = false;
  var agentChatSending = false;

  function esc(s) {
    /* app.js 의 esc 와 같은 규칙 — 눈에 보이지 않는 서식 문자(U+200B 제로폭 공백,
       LRM/RLM, 양방향 임베딩·오버라이드·아이솔레이트, BOM)를 먼저 지우고 HTML 을
       이스케이프한다. 이모지 결합자 U+200D 는 지우지 않는다. */
    return String(s == null ? "" : s)
      .replace(/[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "")
      .replace(/[&<>"']/g, function (c) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
      });
  }

  /* 링크 href — 서버에서 온 URL 은 http(s) 만 허용한다.
     `javascript:`·`data:`·`vbscript:` 같은 스킴은 클릭 한 번으로 실행되므로,
     공백·제어문자를 지운 값으로 스킴을 검사해 쪼개 쓴 우회도 막는다. */
  function safeUrl(u, fallback) {
    var raw = String(u == null ? "" : u).trim();
    var probe = raw.replace(/[\u0000-\u0020\u007f-\u009f]/g, "").toLowerCase();
    if (/^https?:\/\//.test(probe)) return raw;
    return fallback || "";
  }

  function oneLine(value, max) {
    var text = String(value === null || value === undefined ? "" : value)
      /* C0·C1 제어문자, 줄바꿈, 유니코드 줄/문단 구분자, BOM */
      .replace(/[\u0000-\u0020\u007f-\u009f\u2028\u2029\ufeff]+/g, " ")
      .replace(/ {2,}/g, " ")
      .trim();
    if (!(max > 0) || text.length <= max) return text;
    var cut = text.slice(0, max);
    /* 이모지처럼 두 코드 단위(서로게이트 페어)인 글자 중간에서 자르면 짝 없는 반쪽 문자가 남는다. */
    var last = cut.charCodeAt(cut.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
    return cut;
  }

  function emptyStateHTML(cls, text) {
    return '<p class="' + esc(cls) + '">' + esc(text) + "</p>";
  }

  /* HTML 주입 단일 통로 — 이 파일의 innerHTML 대입은 여기 한 곳뿐이다.
     넘어오는 값은 esc()·safeUrl() 또는 아래 *HTML 빌더가 만든 문자열이어야 한다. */
  function setAgentChatHTML(el, markup) {
    if (!el) return null;
    el.innerHTML = markup == null ? "" : String(markup);
    return el;
  }

  /* 한 화면 스크롤(2026-12-11) — 목록이 내부 스크롤 상자가 된 뒤 그리기 전
     사용자가 맨 아래 근처에 있었으면 그린 뒤에도 맨 아래에 붙이고, 위쪽 옛
     대화를 읽고 있었으면 스크롤 위치를 그대로 둔다. innerHTML 을 갈면
     scrollTop 이 0으로 돌아가므로, 붙이지 않을 때는 갈기 전 위치를 되돌린다.
     보내기·모드 전환·탭 열기는 최신 대화가 보이게 맨 아래로 강제한다. */
  var agentChatListForceBottom = false;
  function agentChatListNearBottom(list) {
    if (!list) return true;
    return list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  }
  /* 증분 렌더링 상태 — 전체 다시 그리기 대신 새 항목만 덧붙일 때 쓴다.
     renderedCount 는 지금 화면에 있는 항목 수(날짜 구분선·배너 제외),
     prefixCount 는 항목 앞 배너(정리됨·스테일) 개수다. */
  var agentChatRenderState = { mode: "", listEl: null, clearedAt: -1, hasError: false, hiddenCount: 0, renderedCount: 0, prefixCount: 0, lastDay: "", roomFirstSeq: 0, roomLastSeq: 0, hotdealMaxTs: 0, hotdealKeys: [], hotdealKeySet: {}, hotdealLocalSig: {} };
  function agentChatResetRenderState() {
    agentChatRenderState.mode = "";
    agentChatRenderState.listEl = null;
    agentChatRenderState.clearedAt = -1;
    agentChatRenderState.hasError = false;
    agentChatRenderState.hiddenCount = 0;
    agentChatRenderState.renderedCount = 0;
    agentChatRenderState.prefixCount = 0;
    agentChatRenderState.lastDay = "";
    agentChatRenderState.roomFirstSeq = 0;
    agentChatRenderState.roomLastSeq = 0;
    agentChatRenderState.hotdealMaxTs = 0;
    agentChatRenderState.hotdealKeys = [];
    agentChatRenderState.hotdealKeySet = {};
    agentChatRenderState.hotdealLocalSig = {};
  }
  /* 덧붙이기 단일 통로 — 빌더(esc() 거친 문자열) 출력만 받아 노드로 붙인다.
     이 파일의 조각 파서 호출은 여기 한 곳뿐이다. */
  function agentChatAppendHTML(list, markup) {
    if (!list || !markup) return list;
    var range = document.createRange();
    if (typeof range.selectNodeContents === "function") range.selectNodeContents(list);
    var frag = range.createContextualFragment(String(markup));
    list.appendChild(frag);
    return list;
  }
  function agentChatEnsureToBottomBtn(list) {
    var btn = document.getElementById("agent-chat-to-bottom");
    if (!btn && list) {
      btn = document.createElement("button");
      btn.type = "button";
      btn.id = "agent-chat-to-bottom";
      btn.className = "agent-chat-to-bottom";
      btn.textContent = "↓ 맨 아래로";
      btn.hidden = true;
      btn.addEventListener("click", function () {
        agentChatListForceBottom = true;
        if (list) list.scrollTop = list.scrollHeight;
        btn.hidden = true;
      });
      list.addEventListener("scroll", function () {
        btn.hidden = agentChatListNearBottom(list);
      });
      if (list.parentNode) list.parentNode.insertBefore(btn, list.nextSibling);
    }
    if (btn && list) btn.hidden = agentChatListNearBottom(list);
  }
  function agentChatIsDateDivider(el) {
    if (!el) return false;
    if (el.classList && typeof el.classList.contains === "function") return el.classList.contains("render-chat-date");
    return typeof el.className === "string" && (" " + el.className + " ").indexOf(" render-chat-date ") !== -1;
  }
  /* 전체 그리기 직후 목록에서 항목 앞 배너 개수를 잰다 — 첫 날짜 구분선 앞의
     자식 수(정리됨·스테일 배너). 구분선이 없으면 항목 수와 전체 자식 수 차이. */
  function agentChatDetectPrefixCount(list, renderedCount) {
    if (!list || !list.children) return 0;
    var i;
    for (i = 0; i < list.children.length; i++) {
      if (agentChatIsDateDivider(list.children[i])) return i;
    }
    return Math.max(0, list.children.length - renderedCount);
  }
  /* 상한 초과분만큼 맨 앞 항목을 지운다. 항목을 지워 날짜 구분선만 남으면
     그 구분선도 함께 지운다(고아 구분선 방지). */
  function agentChatTrimOldest(list, trimCount, prefixCount) {
    if (!list || !trimCount || trimCount <= 0) return;
    var start = prefixCount > 0 ? prefixCount : 0;
    var removed = 0;
    while (removed < trimCount && list.children.length > start) {
      var idx = start;
      while (idx < list.children.length && agentChatIsDateDivider(list.children[idx])) idx++;
      if (idx >= list.children.length) break;
      list.removeChild(list.children[idx]);
      removed++;
      while (list.children.length > start && agentChatIsDateDivider(list.children[start])) {
        var next = list.children[start + 1];
        if (!next || agentChatIsDateDivider(next)) list.removeChild(list.children[start]);
        else break;
      }
    }
  }
  function agentRoomVisibleItems(items) {
    var out = [];
    var arr = Array.isArray(items) ? items : [];
    var i;
    for (i = 0; i < arr.length; i++) {
      var it = arr[i];
      if (!it || !String(it.message || "").trim()) continue;
      if (agentChatIsCleared(it)) continue;
      out.push(it);
    }
    return out.length > AGENT_CHAT_MAX ? out.slice(-AGENT_CHAT_MAX) : out;
  }
  function agentChatFeedKey(it) {
    if (!it) return "f:";
    if (it.id != null && it.id !== "") return "f:id:" + String(it.id);
    return "f:" + String(it.created_at || "") + "|" + String(it.title || "");
  }
  function agentChatLocalSig(m) {
    if (!m) return "";
    return String(m.status || "") + "|" + String(m.reply || "") + "|" + String(m.message || "") + "|" + String(m.at || 0);
  }
  /* 핫딜 병합 목록 — agentChatListHTML 과 같은 규칙: feed 200건 자르기 + 내 메시지
     전부 합치기 + 시간 순 정렬. 마지막 slice 는 없다(전체 그리기가 최대 220개를
     그리므로 증분 경로도 같은 개수를 센다). */
  function agentChatMergedHotdealEntries() {
    var entries = [];
    var ord = 0;
    var feed = agentChatVisibleItems(agentChat.items).filter(function (it) { return it && String(it.title || "").trim(); });
    if (feed.length > AGENT_CHAT_MAX) feed = feed.slice(-AGENT_CHAT_MAX);
    var i;
    for (i = 0; i < feed.length; i++) {
      entries.push({ kind: "feed", key: agentChatFeedKey(feed[i]), ts: agentChatItemTs(feed[i].created_at), item: feed[i], sig: "", ord: ord++ });
    }
    var locals = Array.isArray(agentChatMsgs) ? agentChatMsgs : [];
    for (i = 0; i < locals.length; i++) {
      var m = locals[i];
      if (!m || typeof m.message !== "string") continue;
      if (agentChatLocalIsCleared(m)) continue;
      entries.push({ kind: "local", key: "l:" + String(m.id), ts: Number(m.at) || 0, item: m, sig: agentChatLocalSig(m), ord: ord++ });
    }
    entries.sort(function (a, b) { return (a.ts - b.ts) || (a.ord - b.ord); });
    return entries;
  }
  function agentChatPaintList(markup) {
    var list = document.getElementById("agent-chat-list");
    if (!list) return;
    var stick = agentChatListForceBottom || agentChatListNearBottom(list);
    var keepTop = list.scrollTop;
    setAgentChatHTML(list, markup);
    if (stick) list.scrollTop = list.scrollHeight;
    else if (keepTop) list.scrollTop = keepTop;
    agentChatListForceBottom = false;
    agentChatEnsureToBottomBtn(list);
  }
  function agentChatAppendList(markup, trimCount, prefixCount) {
    var list = document.getElementById("agent-chat-list");
    if (!list) return;
    var hasMutation = Boolean(markup) || (trimCount > 0);
    var stick = agentChatListForceBottom || (hasMutation && agentChatListNearBottom(list));
    if (markup) agentChatAppendHTML(list, markup);
    if (trimCount > 0) agentChatTrimOldest(list, trimCount, prefixCount);
    if (stick) list.scrollTop = list.scrollHeight;
    agentChatListForceBottom = false;
    agentChatEnsureToBottomBtn(list);
  }

  function agentChatFailKind(status) {
    if (status === 401 || status === 403) return "auth";
    if (status === 429) return "limit";
    if (!status) return "network";
    return "server";
  }

  function agentChatFailReason(kind) {
    if (kind === "auth") return "Google 세션을 다시 확인해 주세요";
    if (kind === "limit") return "요청이 잠시 많아 막혔어요 · 잠시 뒤 ⟳";
    if (kind === "server") return "서버 응답 오류 · 잠시 뒤 ⟳";
    return "연결을 확인해 주세요";
  }

  function agentChatWon(value) {
    if (value === null || value === undefined || value === "") return "";
    var n = Number(value);
    if (!isFinite(n)) return "";
    if (n <= 0) return "";
    return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",") + "원";
  }

  function agentChatPct(value) {
    if (value === null || value === undefined || value === "") return "";
    var n = Number(value);
    if (!isFinite(n)) return "";
    return String(Math.round(n * 10) / 10) + "%";
  }

  function agentChatTime(iso) {
    var text = String(iso || "");
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) return text.slice(11, 16);
    return "";
  }

  /* KST(UTC+9) 시각 — 로컬 메시지(at, ms epoch)는 서버 ISO 와 같은 KST 날짜·시간으로 본다. */
  function agentChatKstParts(ms) {
    var d = new Date(Number(ms) + 9 * 3600 * 1000);
    return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, da: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes() };
  }

  function agentChatKstTime(ms) {
    if (!ms) return "";
    var k = agentChatKstParts(ms);
    return (k.h < 10 ? "0" : "") + k.h + ":" + (k.mi < 10 ? "0" : "") + k.mi;
  }

  function agentChatDayKeyMs(ms) {
    if (!ms) return "";
    var k = agentChatKstParts(ms);
    return k.y + "-" + (k.mo < 10 ? "0" : "") + k.mo + "-" + (k.da < 10 ? "0" : "") + k.da;
  }

  /* feed 항목의 created_at 은 KST 오프셋(+09:00)이 붙어 있으므로 날짜 부분 그대로가 KST 날짜다. */
  function agentChatDayKeyIso(iso) {
    var text = String(iso || "");
    if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
    return "";
  }

  function agentChatDateLabel(dayKey) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey || "");
    if (!m) return "";
    return Number(m[1]) + "년 " + Number(m[2]) + "월 " + Number(m[3]) + "일";
  }

  /* 정리 시각과 항목 시각 비교 — created_at 을 못 읽는 항목(ts 0)은 새 것으로
     보고 숨기지 않는다(날짜 없는 항목이 정리로 통째로 사라지지 않게). */
  function agentChatItemTs(iso) {
    var ts = Date.parse(String(iso || ""));
    return isFinite(ts) ? ts : 0;
  }
  function agentChatIsCleared(item) {
    if (!agentChatClearedAt) return false;
    var ts = agentChatItemTs(item && item.created_at);
    return ts > 0 && ts <= agentChatClearedAt;
  }
  function agentChatLocalIsCleared(m) {
    return !!(agentChatClearedAt && m && Number(m.at) > 0 && Number(m.at) <= agentChatClearedAt);
  }
  function agentChatVisibleItems(items) {
    return (items || []).filter(function (it) { return it && !agentChatIsCleared(it); });
  }
  function agentChatHiddenCount(items) {
    var n = 0;
    (items || []).forEach(function (it) { if (it && agentChatIsCleared(it)) n += 1; });
    return n;
  }
  function agentChatClearedHTML(hidden) {
    if (!agentChatClearedAt || !(hidden > 0)) return "";
    return '<div class="render-chat-cleared">🧹 정리됨 · ' + hidden + '건 숨김 <button type="button" id="agent-chat-clear-restore">다시 보기</button></div>';
  }
  function agentChatSetClearedAt(ms) {
    agentChatClearedAt = ms > 0 ? ms : 0;
    try {
      if (agentChatClearedAt) sessionStorage.setItem(AGENT_CHAT_CLEAR_KEY, String(agentChatClearedAt));
      else sessionStorage.removeItem(AGENT_CHAT_CLEAR_KEY);
    } catch (e) {}
  }

  /* feed 항목 종류 — source 와 제목으로 가른다. 서버에 kind 필드는 없다.
     대화: source 가 muse-question·jarvis-reply 이거나 제목이 [질문]·[자비스→뮤즈 답변]·
     [대화] 로 시작한다. 그 밖은 진짜 검증(상품 후보, [재검증] 포함)이다.
     대시보드 카드의 renderChatKind 와 같은 규칙이다. */
  var AGENT_CHAT_CHAT_SOURCES = { "muse-question": true, "jarvis-reply": true };
  /* [자비스→뮤즈 답변 1/2] 처럼 뒤에 붙는 말이 있어 닫는 괄호는 빼고 검사한다. */
  var AGENT_CHAT_CHAT_PREFIXES = ["[질문]", "[자비스→뮤즈 답변", "[대화]"];
  function agentChatKind(item) {
    var source = String((item && item.source) || "");
    var title = String((item && item.title) || "");
    if (AGENT_CHAT_CHAT_SOURCES[source]) return "chat";
    for (var i = 0; i < AGENT_CHAT_CHAT_PREFIXES.length; i++) {
      if (title.indexOf(AGENT_CHAT_CHAT_PREFIXES[i]) === 0) return "chat";
    }
    return "deal";
  }

  /* 대화 말풍선 화자 — [답변]은 피클이, [질문]·[대화]는 뮤즈가 쓴 글이다. */
  function agentChatChatSpeaker(item) {
    var title = String((item && item.title) || "");
    if (title.indexOf("[자비스→뮤즈 답변") === 0) return "pickle";
    return "muse";
  }

  /* 대화 말풍선 본문 — 판정 뱃지가 없으므로 본문에 남은 "pass"/"fail" 이라는 말도
     "통과"/"실패" 로 바꿔 화면에 fail 이 보이지 않게 한다. 본문은 [질문]·[대화]면
     result.reason(뮤즈가 적는 본문), [답변]이면 note(피클이 적는 본문)가 길다.
     줄바꿈은 유지해 한 줄씩 <span> 으로 나눈다. */
  function agentChatChatBody(item) {
    var result = (item && item.result) || {};
    var title = String((item && item.title) || "");
    var reason = String(result.reason || "");
    var note = String((item && item.note) || "");
    var body = "";
    if (title.indexOf("[자비스→뮤즈 답변") === 0) body = note || reason;
    else if (reason) body = reason;
    else body = note;
    body = body.replace(/\bfail\b/gi, "실패").replace(/\bpass\b/gi, "통과");
    var lines = body.split(/\n/).map(function (l) {
      return l.replace(/[\u0000-\u0020\u007f-\u009f\u2028\u2029\ufeff]+/g, " ").replace(/ {2,}/g, " ").trim();
    }).filter(function (l) { return l; });
    if (!lines.length) lines = [title ? title : "대화 내용 없음"];
    return lines.map(function (l) { return "<span>" + esc(l) + "</span>"; }).join("");
  }

  /* 렌더 채팅 한 건 → 종류별로 가른다. 대시보드 카드의 renderChatTurnHTML 과 같은 규칙이다. */
  function agentChatTurnHTML(item) {
    if (agentChatKind(item) === "chat") return agentChatChatTurnHTML(item);
    return agentChatDealTurnHTML(item);
  }

  /* 진짜 검증 한 건 → 피클 후보 말풍선(왼쪽) + 뮤즈 검증 말풍선(왼쪽).
     판정이 아직 없으면 뮤즈 자리에는 대기 문구만 둔다. */
  function agentChatDealTurnHTML(item) {
    var result = (item && item.result) || {};
    var verdict = String(result.verdict || "").toLowerCase();
    var when = agentChatTime(item.created_at);
    var url = safeUrl(item.origin_url);
    var reported = [];
    if (agentChatWon(item.reported_price)) reported.push("신고가 " + agentChatWon(item.reported_price));
    else if (item.reported_price !== null && item.reported_price !== undefined && item.reported_price !== "") reported.push("신고가 확인 불가");
    if (agentChatPct(item.reported_discount)) reported.push("신고 할인율 " + agentChatPct(item.reported_discount));
    var html = '<section class="gc-turn render-chat-turn">';
    html += '<div class="gc-agent-row"><span class="gc-avatar" aria-hidden="true">🥒</span><div class="gc-agent-content">' +
      '<span class="gc-agent-name" style="color:#7fd4ff">피클 · 본폰 자비스</span>' +
      '<div class="gc-agent-bubble"><strong>' + esc(item.title || "제목 없음") + '</strong>' +
      (reported.length ? '<span>' + esc(reported.join(" · ")) + '</span>' : "") +
      (url ? '<span><a href="' + esc(safeUrl(url)) + '" target="_blank" rel="noopener noreferrer">쿠팡에서 보기 ↗</a></span>' : "") +
      '</div></div><span class="gc-time">' + esc(when || "시간 없음") + '</span></div>';
    if (verdict === "pass" || verdict === "fail") {
      var ok = verdict === "pass";
      var bits = [];
      if (agentChatWon(result.current_price)) bits.push("현재가 " + agentChatWon(result.current_price));
      else bits.push("현재가 확인 불가");
      if (agentChatPct(result.discount_rate)) bits.push("할인율 " + agentChatPct(result.discount_rate));
      var reasonText = String(result.reason || "").replace(/\s+/g, " ").trim();
      var reason = oneLine(reasonText, 140);
      if (reasonText.length > 140) reason += "…";
      html += '<div class="gc-agent-row"><span class="gc-avatar" aria-hidden="true">🤖</span><div class="gc-agent-content">' +
        '<span class="gc-agent-name" style="color:#a78bfa">메타 뮤즈</span>' +
        '<div class="gc-agent-bubble">' +
        '<strong>' + (ok ? "✅ 검증 통과" : "❌ 검증 실패") + '</strong>' +
        (bits.length ? '<span>' + esc(bits.join(" · ")) + '</span>' : "") +
        (reason ? '<span>' + esc(reason) + '</span>' : "") +
        '</div></div><span class="gc-time">' + esc(agentChatTime(result.received_at) || when || "시간 없음") + '</span></div>';
      html += '<div class="render-chat-read">' + (item.applied ? "✓ 피클이 읽음" : "⏳ 피클 확인 대기") + '</div>';
    } else {
      html += '<div class="render-chat-wait">⏳ 메타 뮤즈 검증 대기 중</div>';
    }
    return html + '</section>';
  }

  /* 일반 대화 한 건 → pass/fail 뱃지 없이 평범한 대화 말풍선 하나.
     "fail" 이라는 말은 본문에서도 지워졌으므로 화면에 보이지 않는다. */
  function agentChatChatTurnHTML(item) {
    var speaker = agentChatChatSpeaker(item);
    var when = agentChatTime(item.created_at);
    var avatar = speaker === "pickle" ? "🥒" : "🤖";
    var name = speaker === "pickle" ? "피클 · 본폰 자비스" : "메타 뮤즈";
    var color = speaker === "pickle" ? "#7fd4ff" : "#a78bfa";
    return '<section class="gc-turn render-chat-turn render-chat-chat">' +
      '<div class="gc-agent-row"><span class="gc-avatar" aria-hidden="true">' + avatar + '</span><div class="gc-agent-content">' +
      '<span class="gc-agent-name" style="color:' + color + '">' + name + '</span>' +
      '<div class="gc-agent-bubble">' + agentChatChatBody(item) + '</div>' +
      '</div><span class="gc-time">' + esc(when || "시간 없음") + '</span></div></section>';
  }

  /* 탭에서 보낸 내 메시지 한 건 → 오른쪽 노란 말풍선 + 뮤즈 답(왼쪽).
     답이 아직 없으면 확인 중 문구만 둔다. */
  function agentChatLocalTurnHTML(m) {
    var when = agentChatKstTime(m.at);
    var html = '<section class="gc-turn render-chat-turn render-chat-mine">';
    html += '<div class="gc-user-row"><span class="gc-time">' + esc(when || "시간 없음") + '</span><div class="gc-user-bubble">' + esc(m.message) + '</div></div>';
    html += '<div class="gc-agent-row"><span class="gc-avatar" aria-hidden="true">🤖</span><div class="gc-agent-content">' +
      '<span class="gc-agent-name" style="color:#a78bfa">메타 뮤즈</span>';
    if (m.reply) {
      var flat = String(m.reply).replace(/\s+/g, " ").trim();
      if (flat.length > 600) flat = flat.slice(0, 600) + "…";
      html += '<div class="gc-agent-bubble">' + esc(flat) + '</div>';
    } else if (m.status === "done") {
      html += '<div class="gc-agent-bubble gc-wait">답변이 도착했는데 본문이 비어 있어요.</div>';
    } else {
      html += '<div class="gc-agent-bubble gc-wait">메타 뮤즈가 확인 중이에요…</div>';
    }
    var rwhen = m.replied_at ? agentChatTime(m.replied_at) : "";
    return html + '</div><span class="gc-time">' + esc(rwhen || when || "시간 없음") + '</span></div></section>';
  }

  /* feed 대화 + 탭에서 보낸 내 메시지 — 시간 순으로 합치고 날짜가 바뀌면 구분선을 넣는다. */
  function agentChatListHTML(items) {
    var rows = agentChatVisibleItems(items).filter(function (it) { return String(it.title || "").trim(); });
    if (rows.length > AGENT_CHAT_MAX) rows = rows.slice(-AGENT_CHAT_MAX);
    var turns = rows.map(function (it) {
      return { ts: Date.parse(it.created_at || "") || 0, day: agentChatDayKeyIso(it.created_at), html: agentChatTurnHTML(it) };
    });
    agentChatMsgs.forEach(function (m) {
      if (!m || typeof m.message !== "string") return;
      if (agentChatLocalIsCleared(m)) return;
      turns.push({ ts: Number(m.at) || 0, day: agentChatDayKeyMs(m.at), html: agentChatLocalTurnHTML(m) });
    });
    turns.sort(function (a, b) { return a.ts - b.ts; });
    var out = "";
    var lastDay = "";
    turns.forEach(function (t) {
      if (t.day && t.day !== lastDay) {
        out += '<div class="render-chat-date">' + esc(agentChatDateLabel(t.day)) + '</div>';
        lastDay = t.day;
      }
      out += t.html;
    });
    return out;
  }

  function agentChatHTML() {
    if (!agentChat.loaded && !agentChat.error) return emptyStateHTML("dash-empty", "에이전트채팅방을 불러오는 중…");
    if (!agentChat.loaded && agentChat.error) return emptyStateHTML("dash-empty", "에이전트채팅방을 불러오지 못했어요 · " + agentChatFailReason(agentChat.error));
    var stale = agentChat.error ? emptyStateHTML("dash-empty", "⚠️ 갱신하지 못했습니다 · 마지막으로 받은 대화입니다") : "";
    var hidden = agentChatHiddenCount(agentChat.items);
    var visibleLocal = [];
    agentChatMsgs.forEach(function (m) {
      if (!m || typeof m.message !== "string") return;
      if (agentChatLocalIsCleared(m)) hidden += 1;
      else visibleLocal.push(m);
    });
    var banner = agentChatClearedHTML(hidden);
    var visible = agentChatVisibleItems(agentChat.items);
    if (!visible.length && !visibleLocal.length) {
      if (hidden > 0) return stale + banner + emptyStateHTML("dash-empty", "정리했어요 · 새 대화가 오면 여기에 보여요");
      return stale + emptyStateHTML("dash-empty", "아직 주고받은 핫딜 검증 대화가 없습니다 · 피클이 후보를 올리면 여기에 쌓이고, 아래에서 직접 물어볼 수도 있어요");
    }
    return stale + banner + agentChatListHTML(agentChat.items);
  }

  /* ── 🤝 3자 공용 대화방 (/api/agent-room/*) ── */
  function agentRoomSpeakerMeta(actor) {
    var key = String(actor || "").toLowerCase();
    if (key === "pickle") return { avatar: "🥒", name: "피클 · 본폰 자비스", color: "#7fd4ff", cls: "" };
    if (key === "muse") return { avatar: "🤖", name: "메타 뮤즈", color: "#a78bfa", cls: "" };
    if (key === "agy") return { avatar: "🚀", name: "아기 (AGY)", color: "#818cf8", cls: " render-chat-bubble-agy" };
    return { avatar: "👤", name: "대표님", color: "#fbbf24", cls: "" };
  }

  function agentRoomTargetLabel(target) {
    var key = String(target || "all").toLowerCase();
    if (key === "pickle") return "@피클";
    if (key === "muse") return "@뮤즈";
    if (key === "agy") return "@아기";
    return "@전체";
  }

  function agentRoomItemHTML(item) {
    var when = agentChatTime(item.created_at);
    var toBadge = '<span class="agent-room-to-badge">' + esc(agentRoomTargetLabel(item.to)) + '</span>';
    var msgText = esc(String(item.message || "")).replace(/\n/g, "<br>");
    var ref = safeUrl(item.ref_url);
    var refHTML = ref
      ? '<a class="agent-room-ref-link" href="' + esc(ref) + '" target="_blank" rel="noopener noreferrer">📎 연결 파일/링크 보기 ↗</a>'
      : "";
    if (String(item.from || "").toLowerCase() === "user") {
      return '<section class="gc-turn render-chat-turn render-chat-mine">' +
        '<div class="gc-user-row"><span class="gc-time">' + esc(when || "시간 없음") + '</span>' +
        '<div class="gc-user-bubble">' + toBadge + msgText + refHTML + '</div></div></section>';
    }
    var meta = agentRoomSpeakerMeta(item.from);
    return '<section class="gc-turn render-chat-turn render-chat-chat">' +
      '<div class="gc-agent-row"><span class="gc-avatar" aria-hidden="true">' + meta.avatar + '</span><div class="gc-agent-content">' +
      '<span class="gc-agent-name" style="color:' + meta.color + '">' + esc(meta.name) + '</span>' +
      '<div class="gc-agent-bubble' + meta.cls + '">' + toBadge + msgText + refHTML + '</div>' +
      '</div><span class="gc-time">' + esc(when || "시간 없음") + '</span></div></section>';
  }

  function agentRoomListHTML(items) {
    var rows = (items || []).filter(function (it) { return it && !agentChatIsCleared(it) && String(it.message || "").trim(); });
    if (rows.length > AGENT_CHAT_MAX) rows = rows.slice(-AGENT_CHAT_MAX);
    var out = "";
    var lastDay = "";
    rows.forEach(function (it) {
      var day = agentChatDayKeyIso(it.created_at);
      if (day && day !== lastDay) {
        out += '<div class="render-chat-date">' + esc(agentChatDateLabel(day)) + '</div>';
        lastDay = day;
      }
      out += agentRoomItemHTML(it);
    });
    return out;
  }

  function agentRoomHTML() {
    if (!agentRoom.loaded && !agentRoom.error) return emptyStateHTML("dash-empty", "3자 대화방을 불러오는 중…");
    if (!agentRoom.loaded && agentRoom.error) return emptyStateHTML("dash-empty", "3자 대화방을 불러오지 못했어요 · " + agentChatFailReason(agentRoom.error));
    var stale = agentRoom.error ? emptyStateHTML("dash-empty", "⚠️ 갱신하지 못했습니다 · 마지막으로 받은 대화입니다") : "";
    var total = (agentRoom.items || []).length;
    var visible = (agentRoom.items || []).filter(function (it) { return it && !agentChatIsCleared(it) && String(it.message || "").trim(); });
    var hidden = Math.max(0, total - visible.length);
    var banner = agentChatClearedHTML(hidden);
    if (!visible.length) {
      if (hidden > 0) return stale + banner + emptyStateHTML("dash-empty", "정리했어요 · 새 대화가 오면 여기에 보여요");
      return stale + emptyStateHTML("dash-empty", "아직 3자 대화방 메시지가 없습니다 · 아래에서 @피클·@뮤즈·@아기에게 바로 말을 걸어보세요");
    }
    return stale + banner + agentRoomListHTML(agentRoom.items);
  }

  function paintAgentRoom() {
    var list = document.getElementById("agent-chat-list");
    var visible = agentRoomVisibleItems(agentRoom.items);
    var hiddenCount = agentChatHiddenCount(agentRoom.items);
    var didIncremental = false;
    var canIncremental = Boolean(list) &&
      agentChatRenderState.mode === "room" &&
      agentChatRenderState.listEl === list &&
      agentChatRenderState.clearedAt === agentChatClearedAt &&
      !agentChatRenderState.hasError &&
      !agentRoom.error &&
      agentRoom.loaded &&
      hiddenCount === agentChatRenderState.hiddenCount &&
      agentChatRenderState.renderedCount > 0 &&
      agentChatRenderState.roomLastSeq > 0 &&
      visible.length > 0 &&
      list.children.length > 0;
    if (canIncremental) {
      var lastSeq = agentChatRenderState.roomLastSeq;
      var visibleFirstSeq = Number(visible[0].seq || 0);
      var visibleLastSeq = Number(visible[visible.length - 1].seq || 0);
      var newItems = [];
      var i;
      for (i = 0; i < visible.length; i++) {
        if (Number(visible[i].seq || 0) > lastSeq) newItems.push(visible[i]);
      }
      var overlap = visible.length - newItems.length;
      var expectedOverlap = Math.min(agentChatRenderState.renderedCount, Math.max(0, AGENT_CHAT_MAX - newItems.length));
      var hasGap = (visibleLastSeq < lastSeq) ||
        (visibleLastSeq <= 0) ||
        (newItems.length >= AGENT_CHAT_MAX) ||
        (visibleFirstSeq > lastSeq && newItems.length > 0) ||
        (visibleFirstSeq < agentChatRenderState.roomFirstSeq) ||
        (overlap !== expectedOverlap);
      if (!hasGap) {
        var markup = "";
        var dayCursor = agentChatRenderState.lastDay;
        var j;
        for (j = 0; j < newItems.length; j++) {
          var item = newItems[j];
          var day = agentChatDayKeyIso(item.created_at);
          if (day && day !== dayCursor) {
            markup += '<div class="render-chat-date">' + esc(agentChatDateLabel(day)) + '</div>';
            dayCursor = day;
          }
          markup += agentRoomItemHTML(item);
        }
        var trimCount = Math.max(0, agentChatRenderState.renderedCount + newItems.length - AGENT_CHAT_MAX);
        agentChatAppendList(markup, trimCount, agentChatRenderState.prefixCount);
        agentChatRenderState.renderedCount = Math.min(AGENT_CHAT_MAX, agentChatRenderState.renderedCount + newItems.length);
        agentChatRenderState.lastDay = dayCursor;
        agentChatRenderState.roomFirstSeq = visibleFirstSeq;
        if (newItems.length) agentChatRenderState.roomLastSeq = Number(newItems[newItems.length - 1].seq || lastSeq);
        didIncremental = true;
      }
    }
    if (!didIncremental) {
      agentChatPaintList(agentRoomHTML());
      agentChatResetRenderState();
      agentChatRenderState.mode = "room";
      agentChatRenderState.listEl = list;
      agentChatRenderState.clearedAt = agentChatClearedAt;
      agentChatRenderState.hasError = Boolean(agentRoom.error);
      agentChatRenderState.hiddenCount = hiddenCount;
      if (list && agentRoom.loaded && !agentRoom.error && visible.length) {
        agentChatRenderState.renderedCount = visible.length;
        agentChatRenderState.prefixCount = agentChatDetectPrefixCount(list, visible.length);
        agentChatRenderState.lastDay = agentChatDayKeyIso(visible[visible.length - 1].created_at);
        agentChatRenderState.roomFirstSeq = Number(visible[0].seq || 0);
        agentChatRenderState.roomLastSeq = Number(visible[visible.length - 1].seq || 0);
      }
    }
    var visible = (agentRoom.items || []).filter(function (it) { return it && !agentChatIsCleared(it) && String(it.message || "").trim(); });
    var tag = document.getElementById("agent-chat-tag");
    if (tag) {
      if (visible.length) {
        var cursors = agentRoom.readCursors || {};
        var latestVisibleSeq = Number(visible[visible.length - 1].seq || 0);
        var readers = "";
        if (latestVisibleSeq > 0) {
          if (Number(cursors.pickle || 0) >= latestVisibleSeq) readers += "🥒";
          if (Number(cursors.muse || 0) >= latestVisibleSeq) readers += "🤖";
          if (Number(cursors.agy || 0) >= latestVisibleSeq) readers += "🚀";
        }
        tag.textContent = "대화 " + visible.length + "건 · " + (readers ? "읽음 " + readers : "실시간");
      } else {
        tag.textContent = (agentRoom.items || []).length > 0 ? "🧹 정리됨" : "대기";
      }
    }
    var sub = document.getElementById("agent-chat-subtitle");
    if (sub) sub.textContent = "피클 · 메타 뮤즈 · 아기(AGY) 3자 실시간 대화 · 여기서 물어볼 수 있어요";
    var notice = document.getElementById("agent-chat-notice");
    if (notice) notice.textContent = "피클·메타 뮤즈·아기(AGY)가 같은 대화방에서 멘션으로 협업해요. 아래 대상을 골라 바로 한마디 보낼 수 있습니다.";
    var note = document.getElementById("agent-chat-note");
    if (note) note.textContent = agentRoom.error && agentRoom.loaded
      ? "갱신 실패 · 마지막 대화입니다 · 아래에서 직접 말 걸 수 있어요"
      : "피클·메타 뮤즈·아기(AGY) 3자 공용 대화방 · 3초마다 자동 갱신";
  }

  function paintActiveAgentChat() {
    var targetsEl = document.getElementById("agent-room-targets");
    var input = document.getElementById("agent-chat-input");
    if (targetsEl) targetsEl.hidden = agentChatMode !== "room" || agentChatTargetsFolded;
    if (input) {
      input.placeholder = agentChatMode === "room" ? "피클·뮤즈·아기에게 말 걸기" : "뮤즈·피클에게 물어보기";
    }
    document.querySelectorAll(".agent-mode-btn").forEach(function (btn) {
      var active = btn.getAttribute("data-ac-mode") === agentChatMode;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    if (agentChatMode === "room") {
      paintAgentRoom();
    } else {
      var sub = document.getElementById("agent-chat-subtitle");
      if (sub) sub.textContent = "피클(본폰 자비스) ↔ 메타 뮤즈 · 렌더 릴레이 핫딜 검증 대화 · 여기서 물어볼 수 있어요";
      var notice = document.getElementById("agent-chat-notice");
      if (notice) notice.textContent = "여기서 보낸 메시지는 릴레이 서버의 메타 뮤즈 큐로 가고, 뮤즈가 답하면 이 방에 표시됩니다. 피클도 릴레이 대화([대화] 항목)로 참여할 수 있어요.";
      paintAgentChat();
    }
  }


  var HOTDEAL_FEED_LIMIT = 60;

  /* 증분 병합 — seq 기준 dedupe(신규 우선), 오름차순, 최신 max 개 유지. */
  function mergeAgentRoomItems(existing, incoming, max) {
    var bySeq = Object.create(null);
    var i, item;
    for (i = 0; i < existing.length; i += 1) {
      item = existing[i];
      if (item && typeof item.seq === "number") bySeq[item.seq] = item;
    }
    for (i = 0; i < incoming.length; i += 1) {
      item = incoming[i];
      if (item && typeof item.seq === "number") bySeq[item.seq] = item;
    }
    var seqs = Object.keys(bySeq).map(Number).sort(function (a, b) { return a - b; });
    if (seqs.length > max) seqs = seqs.slice(seqs.length - max);
    return seqs.map(function (seq) { return bySeq[seq]; });
  }

  /* 증분 응답이 구간을 건너뛰었는지 — 서버 리셋/상한 절단이면 전체 재수신. */
  function detectAgentRoomGap(prevLatestSeq, incoming, serverLatestSeq, limit) {
    if (typeof serverLatestSeq === "number" && serverLatestSeq < prevLatestSeq) return true;
    if (!incoming.length || incoming.length < limit) return false;
    var firstSeq = incoming[0] && incoming[0].seq;
    var lastSeq = incoming[incoming.length - 1] && incoming[incoming.length - 1].seq;
    if (typeof firstSeq === "number" && firstSeq > prevLatestSeq + 1) return true;
    if (typeof lastSeq === "number" && typeof serverLatestSeq === "number" && lastSeq < serverLatestSeq) return true;
    return false;
  }

  function loadAgentRoom(force, opts) {
    if (agentRoom.loading) return;
    if (!force && agentRoom.at && Date.now() - agentRoom.at < AGENT_CHAT_POLL_MS) return;
    /* 증분 수신 — 첫 로드 뒤에는 since 이후 새 메시지만 받는다(전체 200건 재다운로드 방지).
       기본값은 전체 수신이라 수동 새로고침·탭 복귀·오류 복구는 그대로 전체를 받는다. */
    var useIncremental = !!(opts && opts.incremental === true && agentRoom.loaded && !agentRoom.error &&
      typeof agentRoom.latestSeq === "number" && agentRoom.latestSeq >= 0);
    var prevLatestSeq = agentRoom.latestSeq;
    var url = "/api/agent-room/messages?limit=" + AGENT_CHAT_MAX;
    if (useIncremental) url = "/api/agent-room/messages?since=" + encodeURIComponent(prevLatestSeq) + "&limit=" + AGENT_CHAT_MAX;
    agentRoom.loading = true;
    agentChatFetch(url, function (j, status) {
      agentRoom.loading = false;
      if (j && j.ok === true && Array.isArray(j.items)) {
        if (useIncremental && detectAgentRoomGap(prevLatestSeq, j.items, j.latest_seq, AGENT_CHAT_MAX)) {
          agentRoom.at = 0;
          loadAgentRoom(true);
          return;
        }
        agentRoom.at = Date.now();
        if (typeof j.latest_seq === "number") agentRoom.latestSeq = j.latest_seq;
        agentRoom.items = useIncremental ? mergeAgentRoomItems(agentRoom.items || [], j.items, AGENT_CHAT_MAX) : j.items;
        agentRoom.readCursors = j.read_cursors || {};
        agentRoom.loaded = true;
        agentRoom.error = "";
      } else {
        agentRoom.at = Date.now();
        agentRoom.error = agentChatFailKind(status);
      }
      if (agentChatMode === "room") paintAgentRoom();
    });
  }

  /* signal-first 폴링 — 130B signal 로 변경 여부만 보고, 바뀐 경우에만 전체를 받는다.
     signal 이 실패하면(구서버 등) 기존처럼 전체 fetch 로 폴백해 회귀를 막는다. */
  function pollAgentRoomSignal() {
    if (!agentRoom.loaded || agentRoom.error) { loadAgentRoom(true); return; }
    agentChatFetch("/api/agent-room/signal?agent=muse", function (j) {
      if (!j || typeof j.latest_seq !== "number") { loadAgentRoom(true); return; }
      if (j.latest_seq < agentRoom.latestSeq) { loadAgentRoom(true); return; }
      if (j.latest_seq > agentRoom.latestSeq) loadAgentRoom(true, { incremental: true });
    });
  }

  function pollAgentChatSignal() {
    if (!agentChat.loaded || agentChat.error) { loadAgentChat(true); pollAgentChatReplies(); return; }
    agentChatFetch("/api/muse-hotdeal/signal", function (j) {
      if (!j || typeof j.feed_version !== "string") { loadAgentChat(true); return; }
      if (j.feed_version !== agentChat.feedVersion) {
        agentChat.feedVersion = j.feed_version;
        loadAgentChat(true);
      }
    });
    agentChatFetch("/api/muse-chat/signal", function (j) {
      if (!j || typeof j.replied_count !== "number") { pollAgentChatReplies(); return; }
      var token = j.replied_count + ":" + (j.latest_replied_id || "");
      if (token !== agentChat.repliedToken) {
        agentChat.repliedToken = token;
        pollAgentChatReplies();
      }
    });
  }

  function sendAgentRoomMessage(text) {
    var input = document.getElementById("agent-chat-input");
    var button = document.getElementById("agent-chat-send");
    if (agentChatSending) return;
    agentChatSending = true;
    if (button) button.disabled = true;
    agentChatPost("/api/agent-room/post", { from: "user", to: agentRoomTarget, message: text }, function (j, status) {
      agentChatSending = false;
      if (button) button.disabled = false;
      if (j && j.ok === true && j.item) {
        agentRoom.items.push(j.item);
        if (agentRoom.items.length > AGENT_CHAT_MAX) agentRoom.items = agentRoom.items.slice(-AGENT_CHAT_MAX);
        if (typeof j.item.seq === "number" && j.item.seq > agentRoom.latestSeq) agentRoom.latestSeq = j.item.seq;
        agentRoom.loaded = true;
        agentRoom.error = "";
        if (input) {
          input.value = "";
          input.style.height = "auto";
        }
        if (button) button.disabled = true;
        if (agentChatMode === "room") {
          agentChatSendNote(agentRoomTargetLabel(agentRoomTarget) + "에게 보냈어요 · 대화가 이어지면 여기에 표시됩니다");
          agentChatListForceBottom = true;
          paintAgentRoom();
        }
        /* 게이트웨이 즉답(1~2초)을 빠르게 받되 signal-first(130B)로 대역폭을 아낀다. */
        setTimeout(function () { if (agentChatViewOpen() && agentChatMode === "room") pollAgentRoomSignal(); }, 1500);
        setTimeout(function () { if (agentChatViewOpen() && agentChatMode === "room") pollAgentRoomSignal(); }, 4500);
      } else {
        if (agentChatMode === "room") {
          agentChatSendNote(status === 401 || status === 403
            ? "보내지 못했어요 · Google 세션을 다시 확인해 주세요"
            : status === 429
              ? "보내지 못했어요 · 요청이 잠시 많거나 자동 대화 한도(6회)에 도달했어요"
              : "보내지 못했어요 · 연결을 확인하고 다시 시도해 주세요");
        }
      }
    });
  }

  function setAgentChatMode(mode) {
    agentChatResetRenderState();
    agentChatMode = mode === "hotdeal" ? "hotdeal" : "room";
    agentChatSendNote("");
    agentChatListForceBottom = true;
    paintActiveAgentChat();
    if (agentChatMode === "room") loadAgentRoom(false);
    else { loadAgentChat(false); pollAgentChatReplies(); }
  }

  function paintAgentChat() {
    var list = document.getElementById("agent-chat-list");
    var entries = agentChatMergedHotdealEntries();
    var hiddenCount = agentChatHiddenCount(agentChat.items);
    var cap = AGENT_CHAT_MAX + AGENT_CHAT_MSG_MAX;
    var didIncremental = false;
    var canIncremental = Boolean(list) &&
      agentChatRenderState.mode === "hotdeal" &&
      agentChatRenderState.listEl === list &&
      agentChatRenderState.clearedAt === agentChatClearedAt &&
      !agentChatRenderState.hasError &&
      !agentChat.error &&
      agentChat.loaded &&
      hiddenCount === agentChatRenderState.hiddenCount &&
      agentChatRenderState.renderedCount > 0 &&
      entries.length > 0 &&
      list.children.length > 0;
    if (canIncremental) {
      var oldKeys = agentChatRenderState.hotdealKeys;
      var oldSet = agentChatRenderState.hotdealKeySet;
      var oldSig = agentChatRenderState.hotdealLocalSig;
      var maxTs = agentChatRenderState.hotdealMaxTs;
      var existingKeys = [];
      var added = [];
      var mustRebuild = false;
      var i;
      for (i = 0; i < entries.length; i++) {
        var e = entries[i];
        if (oldSet[e.key]) {
          if (e.kind === "local" && oldSig[e.key] !== e.sig) { mustRebuild = true; break; }
          existingKeys.push(e.key);
        } else {
          if (e.ts < maxTs) { mustRebuild = true; break; }
          added.push(e);
        }
      }
      if (!mustRebuild) {
        var expectedKeep = Math.min(oldKeys.length, Math.max(0, cap - added.length));
        if (added.length >= cap || existingKeys.length !== expectedKeep) {
          mustRebuild = true;
        } else {
          var tailStart = oldKeys.length - expectedKeep;
          var k;
          for (k = 0; k < expectedKeep; k++) {
            if (existingKeys[k] !== oldKeys[tailStart + k]) { mustRebuild = true; break; }
          }
          if (!mustRebuild) {
            var m;
            for (m = 0; m < added.length; m++) {
              if (entries[expectedKeep + m].key !== added[m].key) { mustRebuild = true; break; }
            }
          }
        }
      }
      if (!mustRebuild) {
        var markup = "";
        var dayCursor = agentChatRenderState.lastDay;
        var j;
        for (j = 0; j < added.length; j++) {
          var ent = added[j];
          var day = ent.kind === "local" ? agentChatDayKeyMs(ent.item.at) : agentChatDayKeyIso(ent.item.created_at);
          if (day && day !== dayCursor) {
            markup += '<div class="render-chat-date">' + esc(agentChatDateLabel(day)) + '</div>';
            dayCursor = day;
          }
          markup += ent.kind === "local" ? agentChatLocalTurnHTML(ent.item) : agentChatTurnHTML(ent.item);
        }
        var trimCount = Math.max(0, oldKeys.length + added.length - cap);
        agentChatAppendList(markup, trimCount, agentChatRenderState.prefixCount);
        var nextKeys = oldKeys.concat(added.map(function (x) { return x.key; })).slice(-cap);
        var nextSet = {};
        var nextSig = {};
        var n;
        for (n = 0; n < entries.length; n++) {
          nextSet[entries[n].key] = true;
          if (entries[n].kind === "local") nextSig[entries[n].key] = entries[n].sig;
        }
        agentChatRenderState.renderedCount = nextKeys.length;
        agentChatRenderState.lastDay = dayCursor;
        agentChatRenderState.hotdealKeys = nextKeys;
        agentChatRenderState.hotdealKeySet = nextSet;
        agentChatRenderState.hotdealLocalSig = nextSig;
        if (added.length) agentChatRenderState.hotdealMaxTs = added[added.length - 1].ts;
        didIncremental = true;
      }
    }
    if (!didIncremental) {
      agentChatPaintList(agentChatHTML());
      agentChatResetRenderState();
      agentChatRenderState.mode = "hotdeal";
      agentChatRenderState.listEl = list;
      agentChatRenderState.clearedAt = agentChatClearedAt;
      agentChatRenderState.hasError = Boolean(agentChat.error);
      agentChatRenderState.hiddenCount = hiddenCount;
      if (list && agentChat.loaded && !agentChat.error && entries.length) {
        var fullKeys = [];
        var fullSet = {};
        var fullSig = {};
        var p;
        for (p = 0; p < entries.length; p++) {
          fullKeys.push(entries[p].key);
          fullSet[entries[p].key] = true;
          if (entries[p].kind === "local") fullSig[entries[p].key] = entries[p].sig;
        }
        agentChatRenderState.renderedCount = entries.length;
        agentChatRenderState.prefixCount = agentChatDetectPrefixCount(list, entries.length);
        agentChatRenderState.lastDay = entries[entries.length - 1].kind === "local"
          ? agentChatDayKeyMs(entries[entries.length - 1].item.at)
          : agentChatDayKeyIso(entries[entries.length - 1].item.created_at);
        agentChatRenderState.hotdealKeys = fullKeys;
        agentChatRenderState.hotdealKeySet = fullSet;
        agentChatRenderState.hotdealLocalSig = fullSig;
        agentChatRenderState.hotdealMaxTs = entries[entries.length - 1].ts;
      }
    }
    var visible = agentChatVisibleItems(agentChat.items);
    var done = visible.filter(function (it) { return it && it.status === "done"; }).length;
    var tag = document.getElementById("agent-chat-tag");
    if (tag) tag.textContent = visible.length ? "검증완료 " + done + "건 / 전체 " + visible.length + "건 · 최대 200건" : (agentChatHiddenCount(agentChat.items) > 0 ? "🧹 정리됨" : "—");
    var note = document.getElementById("agent-chat-note");
    if (note) note.textContent = agentChat.error && agentChat.loaded
      ? "갱신 실패 · 마지막 대화입니다 · 아래에서 직접 물어볼 수 있어요"
      : "피클(본폰 자비스)과 메타 뮤즈가 렌더 릴레이로 주고받는 핫딜 검증 대화 · 아래에서 직접 물어볼 수 있어요";
  }

  /* app.js 의 loadBrainCfg 와 같은 허용 규칙 — 저장된 API 주소가 운영 서버와
     같은 호스트(https)거나 루프백 페이지의 루프백 주소일 때만 쓰고, 아니면 기본값이다.
     키·토큰을 여기에 적지 않는다. */
  function agentChatApiUrl() {
    var fallback = AGENT_CHAT_API;
    try {
      var raw = localStorage.getItem(AGENT_CHAT_CFG_KEY);
      if (!raw) return fallback;
      var parsed = JSON.parse(raw);
      var url = parsed && typeof parsed.apiUrl === "string" ? parsed.apiUrl.trim().replace(/\/+$/, "") : "";
      if (!url) return fallback;
      var base = new URL(fallback);
      var cand = new URL(url);
      if (cand.protocol === "https:" && cand.host === base.host) return url;
      var host = cand.hostname;
      var loopback = host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
      var pageHost = String(location.hostname || "");
      var pageLoopback = pageHost === "localhost" || pageHost === "127.0.0.1" || pageHost === "[::1]" || pageHost === "::1";
      if (loopback && pageLoopback) return url;
    } catch (e) {}
    return fallback;
  }

  /* feed 읽기 — office Google 세션 토큰만 Authorization: Bearer 에 붙인다.
     토큰이 없으면(잠금 전) 요청을 보내지 않고 auth 실패로 돌린다. */
  function agentChatFetch(path, done) {
    var token = "";
    try { token = sessionStorage.getItem(AGENT_CHAT_SESSION_KEY) || ""; } catch (e) {}
    if (!token) { done(null, 401); return; }
    var ctrl = typeof AbortController === "function" ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) { try { ctrl.abort(); } catch (e) {} } }, AGENT_CHAT_TIMEOUT_MS);
    fetch(agentChatApiUrl() + path, {
      headers: { Authorization: "Bearer " + token, Accept: "application/json" },
      /* ETag/304 재검증을 쓰려면 no-store 가 아니어야 한다(서버 Cache-Control: private, no-cache). */
      cache: "default",
      credentials: "omit",
      signal: ctrl ? ctrl.signal : undefined
    })
      .then(function (r) {
        clearTimeout(timer);
        if (!r.ok) { var e = new Error("HTTP " + r.status); e.status = r.status; throw e; }
        return r.json();
      })
      .then(function (j) { done(j || {}, 200); })
      .catch(function (err) { clearTimeout(timer); done(null, (err && err.status) || 0); });
  }

  /* 보내기(send)·확인(ack) — 읽기와 같은 인증(세션 토큰만 Bearer)이다.
     서버는 send·replies·ack 에 세션 또는 키를 받는다. 브라우저 코드에 키를 넣지 않는다. */
  function agentChatPost(path, body, done) {
    var token = "";
    try { token = sessionStorage.getItem(AGENT_CHAT_SESSION_KEY) || ""; } catch (e) {}
    if (!token) { done(null, 401); return; }
    var ctrl = typeof AbortController === "function" ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) { try { ctrl.abort(); } catch (e) {} } }, AGENT_CHAT_TIMEOUT_MS);
    fetch(agentChatApiUrl() + path, {
      method: "POST",
      headers: { Authorization: "Bearer " + token, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(body || {}),
      cache: "no-store",
      credentials: "omit",
      signal: ctrl ? ctrl.signal : undefined
    })
      .then(function (r) {
        clearTimeout(timer);
        if (!r.ok) { var e = new Error("HTTP " + r.status); e.status = r.status; throw e; }
        return r.json();
      })
      .then(function (j) { done(j || {}, 200); })
      .catch(function (err) { clearTimeout(timer); done(null, (err && err.status) || 0); });
  }

  /* 탭에서 보낸 메시지 기록 — 피클 대화 탭의 muse-chat 기록과 같은 방식이다. */
  function saveAgentChatMsgs() {
    try { sessionStorage.setItem(AGENT_CHAT_MSG_KEY, JSON.stringify(agentChatMsgs.slice(-AGENT_CHAT_MSG_MAX))); } catch (e) {}
  }

  function loadAgentChatMsgs() {
    agentChatMsgs = [];
    try {
      var raw = sessionStorage.getItem(AGENT_CHAT_MSG_KEY);
      if (!raw) return;
      var parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) agentChatMsgs = parsed.filter(function (m) { return m && typeof m.message === "string"; }).slice(-AGENT_CHAT_MSG_MAX);
    } catch (e) { agentChatMsgs = []; }
  }

  function agentChatSendNote(text) {
    var note = document.getElementById("agent-chat-send-note");
    if (note) note.textContent = text || "";
  }

  /* 탭 입력창에서 한 마디 보내기 — 릴레이 서버의 muse-chat 큐로 간다(source "agent-chat").
     답은 아래 pollAgentChatReplies 가 받아 온다. */
  function sendAgentChatMessage(text) {
    var input = document.getElementById("agent-chat-input");
    var button = document.getElementById("agent-chat-send");
    if (agentChatSending) return;
    agentChatSending = true;
    if (button) button.disabled = true;
    agentChatPost("/api/muse-chat/send", { message: text, source: "agent-chat" }, function (j, status) {
      agentChatSending = false;
      if (button) button.disabled = false;
      if (j && j.ok === true) {
        var serverId = j.id ? String(j.id) : ("local-" + Date.now());
        agentChatMsgs.push({ id: serverId, message: text, reply: "", status: "pending", at: Date.now() });
        if (agentChatMsgs.length > AGENT_CHAT_MSG_MAX) agentChatMsgs = agentChatMsgs.slice(-AGENT_CHAT_MSG_MAX);
        saveAgentChatMsgs();
        if (input) input.value = "";
      input.style.height = "auto";
        if (button) button.disabled = true;
        if (agentChatMode === "hotdeal") {
          agentChatSendNote("메타 뮤즈에게 보냈어요 · 답변이 오면 여기에 표시됩니다");
          agentChatListForceBottom = true;
          paintAgentChat();
        }
        setTimeout(function () { if (agentChatViewOpen() && agentChatMode === "hotdeal") pollAgentChatReplies(); }, 8000);
        setTimeout(function () { if (agentChatViewOpen() && agentChatMode === "hotdeal") pollAgentChatReplies(); }, 30000);
      } else {
        if (agentChatMode === "hotdeal") {
          agentChatSendNote(status === 401 || status === 403
            ? "보내지 못했어요 · Google 세션을 다시 확인해 주세요"
            : "보내지 못했어요 · 연결을 확인하고 다시 시도해 주세요");
        }
      }
    });
  }

  /* 답이 도착했는지 확인하고, 받은 답은 ack 로 지운다.
     replies 에는 다른 방(source "office")의 답도 섞여 올 수 있는데, 내 기록에 없는
     id 는 건드리지 않고(ack 도 하지 않고) 그냥 둔다. */
  function pollAgentChatReplies() {
    if (agentChatPollingReplies) return;
    var hasPending = false;
    for (var i = 0; i < agentChatMsgs.length; i++) { if (agentChatMsgs[i].status !== "done") { hasPending = true; break; } }
    if (!hasPending) return;
    agentChatPollingReplies = true;
    agentChatFetch("/api/muse-chat/replies", function (j, status) {
      agentChatPollingReplies = false;
      if (!j || !Array.isArray(j.items)) return;
      var gotReply = false;
      j.items.forEach(function (it) {
        if (!it || it.id == null) return;
        for (var k = 0; k < agentChatMsgs.length; k++) {
          if (String(agentChatMsgs[k].id) !== String(it.id)) continue;
          agentChatMsgs[k].reply = it.reply != null ? String(it.reply) : "";
          agentChatMsgs[k].status = "done";
          agentChatMsgs[k].replied_at = it.replied_at || new Date().toISOString();
          gotReply = true;
          /* 답을 받은 항목은 ack 로 지운다 — 실패해도 무시하고 다음 폴링에서 다시 시도한다 */
          (function (id) {
            agentChatPost("/api/muse-chat/ack", { id: id }, function () {});
          })(it.id);
          break;
        }
      });
      if (gotReply) {
        saveAgentChatMsgs();
        if (agentChatMode === "hotdeal") {
          agentChatSendNote("");
          paintAgentChat();
        }
      }
    });
  }

  function loadAgentChat(force) {
    if (agentChat.loading) return;
    if (!force && agentChat.at && Date.now() - agentChat.at < AGENT_CHAT_POLL_MS) return;
    agentChat.loading = true;
    agentChatFetch("/api/muse-hotdeal/feed?limit=" + HOTDEAL_FEED_LIMIT, function (j, status) {
      agentChat.loading = false;
      if (j && j.ok === true && Array.isArray(j.items)) {
        agentChat.at = Date.now();
        agentChat.items = j.items.filter(function (it) { return it && String(it.title || "").trim(); });
        agentChat.loaded = true;
        agentChat.error = "";
      } else {
        agentChat.at = Date.now();
        agentChat.error = agentChatFailKind(status);
      }
      if (agentChatMode === "hotdeal") paintAgentChat();
    });
  }

  function agentChatViewOpen() {
    return document.documentElement.dataset.view === "agentchat";
  }

  function startAgentChatPolling() {
    if (agentChatTimer) return;
    agentChatTimer = setInterval(function () {
      if (document.hidden) return;
      if (!agentChatViewOpen()) { stopAgentChatPolling(); return; }
      if (agentChatMode === "room") {
        pollAgentRoomSignal();
      } else {
        pollAgentChatSignal();
      }
    }, AGENT_CHAT_POLL_MS);
  }

  function stopAgentChatPolling() {
    if (agentChatTimer) { clearInterval(agentChatTimer); agentChatTimer = 0; }
  }

  function openAgentChatTab() {
    agentChatListForceBottom = true;
    paintActiveAgentChat();
    if (agentChatMode === "room") {
      loadAgentRoom(false);
    } else {
      loadAgentChat(false);
      pollAgentChatReplies();
    }
    startAgentChatPolling();
  }

  function closeAgentChatTab() {
    stopAgentChatPolling();
  }

  function syncAgentChatView() {
    if (agentChatViewOpen()) openAgentChatTab();
    else closeAgentChatTab();
  }

  function initAgentChat() {
    loadAgentChatMsgs();
    var navBtn = document.querySelector('.office-nav [data-screen="agentchat"]');
    if (navBtn) {
      navBtn.addEventListener("click", function () {
        /* app.js 의 showScreen("agentchat") 은 chat·news·kakao 외의 이름을 "dash" 로
           되돌린다. 이 탭의 화면 규칙은 data-view="agentchat" 으로 갈리므로, app.js
           리스너(먼저 달림)가 돈 뒤에 여기서 다시 잡는다. */
        document.documentElement.dataset.view = "agentchat";
        syncAgentChatView();
      });
    }
    var openBtn = document.getElementById("dash-render-chat-open");
    if (openBtn) {
      openBtn.addEventListener("click", function () {
        agentChatMode = "hotdeal";
        if (navBtn) navBtn.click();
        else { document.documentElement.dataset.view = "agentchat"; syncAgentChatView(); }
      });
    }
    var refresh = document.getElementById("agent-chat-refresh");
    if (refresh) {
      refresh.addEventListener("click", function () {
        var idle = refresh.textContent;
        refresh.disabled = true;
        refresh.textContent = "…";
        if (agentChatMode === "room") {
          agentRoom.error = "";
          loadAgentRoom(true);
        } else {
          agentChat.error = "";
          loadAgentChat(true);
        }
        setTimeout(function () { refresh.disabled = false; refresh.textContent = idle; }, 400);
      });
    }
    var clearBtn = document.getElementById("agent-chat-clear");
    if (clearBtn) {
      clearBtn.addEventListener("click", function () {
        /* 서버 데이터는 건드리지 않는다 — 누른 시각 이전 항목만 화면에서 숨긴다. */
        agentChatSetClearedAt(Date.now());
        paintActiveAgentChat();
      });
    }
    document.querySelectorAll(".agent-mode-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        setAgentChatMode(btn.getAttribute("data-ac-mode"));
      });
    });
    document.querySelectorAll(".agent-target-chip").forEach(function (chip) {
      chip.addEventListener("click", function () {
        agentRoomTarget = chip.getAttribute("data-ac-target") || "all";
        document.querySelectorAll(".agent-target-chip").forEach(function (c) {
          var active = c === chip;
          c.classList.toggle("active", active);
          c.setAttribute("aria-pressed", active ? "true" : "false");
        });
      });
    });
    /* "다시 보기" 버튼은 목록 HTML 안에 다시 그려지므로 목록에 위임해서 묶는다. */
    var list = document.getElementById("agent-chat-list");
    if (list) {
      list.addEventListener("click", function (ev) {
        var t = ev.target && ev.target.closest ? ev.target.closest("#agent-chat-clear-restore") : null;
        if (!t) return;
        agentChatSetClearedAt(0);
        paintActiveAgentChat();
      });
    }
    var form = document.getElementById("agent-chat-form");
    if (form) {
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var input = document.getElementById("agent-chat-input");
        if (!input) return;
        var text = String(input.value || "").trim();
        if (!text) return;
        if (text.length > AGENT_CHAT_MAX_MESSAGE) text = text.slice(0, AGENT_CHAT_MAX_MESSAGE);
        if (agentChatMode === "room") sendAgentRoomMessage(text);
        else sendAgentChatMessage(text);
      });
    }
    var acInput = document.getElementById("agent-chat-input");
    if (acInput) {
      var acResize = function () {
        acInput.style.height = "auto";
        acInput.style.height = Math.min(acInput.scrollHeight, 180) + "px";
      };
      var acSyncSend = function () {
        var sendBtn = document.getElementById("agent-chat-send");
        if (sendBtn && !agentChatSending) sendBtn.disabled = !String(acInput.value || "").trim();
      };
      acInput.addEventListener("input", function () { acResize(); acSyncSend(); });
      acInput.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
          ev.preventDefault();
          if (form) form.requestSubmit();
        }
      });
      acResize();
      acSyncSend();
    }
    /* 카톡식 맨밑 바 (gc178) — [+] 대상 칩 접기/펼치기, 이모티콘 팝업 삽입. */
    var plusBtn = document.getElementById("agent-chat-plus");
    if (plusBtn) {
      plusBtn.addEventListener("click", function () {
        if (agentChatMode !== "room") return;
        agentChatTargetsFolded = !agentChatTargetsFolded;
        plusBtn.setAttribute("aria-expanded", agentChatTargetsFolded ? "false" : "true");
        plusBtn.textContent = agentChatTargetsFolded ? "＋" : "－";
        paintActiveAgentChat();
      });
    }
    var emojiBtn = document.getElementById("agent-chat-emoji");
    var emojiPop = document.getElementById("agent-chat-emoji-pop");
    if (emojiBtn && emojiPop) {
      emojiBtn.addEventListener("click", function () {
        var open = emojiPop.hidden;
        emojiPop.hidden = !open;
        emojiBtn.setAttribute("aria-expanded", open ? "true" : "false");
      });
      emojiPop.addEventListener("click", function (ev) {
        var t = ev.target && ev.target.closest ? ev.target.closest("[data-emoji]") : null;
        if (!t) return;
        var input = document.getElementById("agent-chat-input");
        if (!input) return;
        var emoji = t.getAttribute("data-emoji") || "";
        var start = input.selectionStart == null ? input.value.length : input.selectionStart;
        var end = input.selectionEnd == null ? input.value.length : input.selectionEnd;
        input.value = input.value.slice(0, start) + emoji + input.value.slice(end);
        var pos = start + emoji.length;
        try { input.setSelectionRange(pos, pos); } catch (e) {}
        input.focus();
        emojiPop.hidden = true;
        emojiBtn.setAttribute("aria-expanded", "false");
        if (typeof acResize === "function") acResize();
        if (typeof acSyncSend === "function") acSyncSend();
      });
    }
    /* 탭 전환은 data-view 로 본다 — app.js 의 showScreen 이 어느 경로로 화면을
       바꿔도(내비·대시보드 버튼·패널 닫기) 이 탭을 벗어나면 폴링이 멈춘다. */
    if (typeof MutationObserver === "function") {
      var observer = new MutationObserver(function (mutations) {
        for (var i = 0; i < mutations.length; i++) {
          if (mutations[i].attributeName === "data-view") { syncAgentChatView(); return; }
        }
      });
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-view"] });
    }
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && agentChatViewOpen()) {
        if (agentChatMode === "room") loadAgentRoom(true);
        else { loadAgentChat(true); pollAgentChatReplies(); }
      }
    });
    syncAgentChatView();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initAgentChat);
  else initAgentChat();
})();
