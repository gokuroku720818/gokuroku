/* =========================================================
   💬 에이전트채팅방 탭 — 피클(본폰 자비스) ↔ 메타 뮤즈 렌더 채팅 전체 대화

   대시보드 `💬 렌더 채팅 · 핫딜 검증` 카드와 같은 렌더 릴레이(`/api/muse-hotdeal` 큐)
   대화를 말풍선으로 보여 주되, 카드의 최근 30건 상한 없이 최대 100건까지 보여 준다.
   이 탭이 열려 있을 때만 28초마다 갱신하고, 다른 탭으로 가거나 브라우저 탭이
   숨겨지면 폴링을 멈추고, 다시 열면 재개한다. 읽기 전용이다 — 여기서 메시지를
   보낼 수 없고, 비서실 채팅(Sheet 작업함, `🤖 메타 자비스` 대상)으로 보내는
   기능은 이 탭에 없다.

   app.js 는 IIFE 라 대시보드 카드의 renderChat* 함수를 밖에서 부를 수 없다.
   그래서 말풍선 렌더링은 같은 규칙으로 이 파일에 둔다(같은 말풍선·같은 문구 —
   왼쪽 🥒 피클 후보, 오른쪽 메타 뮤즈 검증, 판정 전 대기 문구, 읽음 표시).
   달라지는 것은 상한뿐이다: 카드 30건 → 탭 100건.

   인증은 office Google 세션 Bearer 토큰만 쓴다. 브라우저 코드에 API 키
   같은 비밀을 넣지 않는다 — 세션 토큰은 `sessionStorage` 에서만 읽는다.
   ========================================================= */
(function () {
  "use strict";

  var AGENT_CHAT_POLL_MS = 28000;
  var AGENT_CHAT_MAX = 100;
  var AGENT_CHAT_API = "https://ai-debate-room-us.onrender.com";
  var AGENT_CHAT_SESSION_KEY = "jabis-office-google-session";
  var AGENT_CHAT_CFG_KEY = "jabis-office-brain-cfg-v1";
  var AGENT_CHAT_TIMEOUT_MS = 12000;

  var agentChat = { loaded: false, loading: false, at: 0, items: [], error: "" };
  var agentChatTimer = 0;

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

  /* 렌더 채팅 한 건 → 피클 후보 말풍선(왼쪽) + 뮤즈 검증 말풍선(오른쪽).
     판정이 아직 없으면 뮤즈 자리에는 대기 문구만 둔다. 대시보드 카드와 같은 출력이다. */
  function agentChatTurnHTML(item) {
    var result = (item && item.result) || {};
    var verdict = String(result.verdict || "").toLowerCase();
    var when = agentChatTime(item.created_at);
    var url = safeUrl(item.origin_url);
    var reported = [];
    if (agentChatWon(item.reported_price)) reported.push("신고가 " + agentChatWon(item.reported_price));
    if (agentChatPct(item.reported_discount)) reported.push("신고 할인율 " + agentChatPct(item.reported_discount));
    var html = '<section class="gc-turn render-chat-turn">';
    html += '<div class="gc-agent-row"><span class="gc-avatar" aria-hidden="true">🥒</span><div class="gc-agent-content">' +
      '<span class="gc-agent-name" style="color:#7fd4ff">피클 · 본폰 자비스 <span>' + esc(when || "시간 없음") + '</span></span>' +
      '<div class="gc-agent-bubble"><strong>' + esc(item.title || "제목 없음") + '</strong>' +
      (reported.length ? '<span>' + esc(reported.join(" · ")) + '</span>' : "") +
      (url ? '<span><a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">쿠팡에서 보기 ↗</a></span>' : "") +
      '</div></div></div>';
    if (verdict === "pass" || verdict === "fail") {
      var ok = verdict === "pass";
      var bits = [];
      if (agentChatWon(result.current_price)) bits.push("현재가 " + agentChatWon(result.current_price));
      if (agentChatPct(result.discount_rate)) bits.push("할인율 " + agentChatPct(result.discount_rate));
      var reasonText = String(result.reason || "").replace(/\s+/g, " ").trim();
      var reason = oneLine(reasonText, 140);
      if (reasonText.length > 140) reason += "…";
      html += '<div class="gc-user-row"><div class="gc-user-bubble">' +
        '<strong>' + (ok ? "✅ 검증 통과" : "❌ 검증 실패") + '</strong>' +
        (bits.length ? '<span>' + esc(bits.join(" · ")) + '</span>' : "") +
        (reason ? '<span>' + esc(reason) + '</span>' : "") +
        '</div><span class="gc-time">메타 뮤즈 · ' + esc(agentChatTime(result.received_at) || when || "시간 없음") + '</span></div>';
      html += '<div class="render-chat-read">' + (item.applied ? "✓ 피클이 읽음" : "⏳ 피클 확인 대기") + '</div>';
    } else {
      html += '<div class="render-chat-wait">⏳ 메타 뮤즈 검증 대기 중</div>';
    }
    return html + '</section>';
  }

  function agentChatListHTML(items) {
    var rows = (items || []).filter(function (it) { return it && String(it.title || "").trim(); });
    if (rows.length > AGENT_CHAT_MAX) rows = rows.slice(-AGENT_CHAT_MAX);
    return rows.map(agentChatTurnHTML).join("");
  }

  function agentChatHTML() {
    if (!agentChat.loaded && !agentChat.error) return emptyStateHTML("dash-empty", "에이전트채팅방을 불러오는 중…");
    if (!agentChat.loaded && agentChat.error) return emptyStateHTML("dash-empty", "에이전트채팅방을 불러오지 못했어요 · " + agentChatFailReason(agentChat.error));
    var stale = agentChat.error ? emptyStateHTML("dash-empty", "⚠️ 갱신하지 못했습니다 · 마지막으로 받은 대화입니다") : "";
    if (!agentChat.items.length) return stale + emptyStateHTML("dash-empty", "아직 주고받은 핫딜 검증 대화가 없습니다 · 피클이 후보를 올리면 여기에 쌓입니다");
    return stale + agentChatListHTML(agentChat.items);
  }

  function paintAgentChat() {
    var list = document.getElementById("agent-chat-list");
    if (list) setAgentChatHTML(list, agentChatHTML());
    var done = agentChat.items.filter(function (it) { return it && it.status === "done"; }).length;
    var tag = document.getElementById("agent-chat-tag");
    if (tag) tag.textContent = agentChat.items.length ? "검증완료 " + done + "건 / 전체 " + agentChat.items.length + "건 · 최대 100건" : "—";
    var note = document.getElementById("agent-chat-note");
    if (note) note.textContent = agentChat.error && agentChat.loaded
      ? "갱신 실패 · 마지막 대화입니다 · 렌더 릴레이 읽기 전용 — 여기서 보낼 수 없습니다"
      : "피클(본폰 자비스)과 메타 뮤즈가 렌더 릴레이로 주고받는 핫딜 검증 대화 · 읽기 전용 — 여기서 보낼 수 없습니다";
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

  function loadAgentChat(force) {
    if (agentChat.loading) return;
    if (!force && agentChat.at && Date.now() - agentChat.at < AGENT_CHAT_POLL_MS) return;
    agentChat.loading = true;
    agentChatFetch("/api/muse-hotdeal/feed", function (j, status) {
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
      paintAgentChat();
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
      loadAgentChat(true);
    }, AGENT_CHAT_POLL_MS);
  }

  function stopAgentChatPolling() {
    if (agentChatTimer) { clearInterval(agentChatTimer); agentChatTimer = 0; }
  }

  function openAgentChatTab() {
    paintAgentChat();
    loadAgentChat(false);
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
        agentChat.error = "";
        loadAgentChat(true);
        setTimeout(function () { refresh.disabled = false; refresh.textContent = idle; }, 400);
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
      if (!document.hidden && agentChatViewOpen()) loadAgentChat(false);
    });
    syncAgentChatView();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initAgentChat);
  else initAgentChat();
})();
