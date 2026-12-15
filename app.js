/* =========================================================
   피클 비서실 · Pickle Office
   2D Canvas 픽셀 아트 탑다운 뷰 + BFS 길찾기 + 업무 지시 연동
   데이터: ./data/status.enc.json (잠금 해제 후 브라우저에서 복호화)
   ========================================================= */
(function () {
  "use strict";

  /* ===================== 0.0 계약 상수 (생성 파일) =====================
     `contract-generated.js` 는 `contracts/ssalmeok.contract.json` 에서 스크립트로 만든다
     (`scripts/gen-contract-module.mjs`, index.html 이 app.js **앞**에 싣는다). 화면은 숫자 상한·
     라벨·배포 상태 어휘를 손으로 적지 않고 이 모듈만 읽는다 — 계약과 화면이 갈라지면
     `scripts/contract-selfcheck.mjs` 와 `round63-completeness` 테스트가 잡는다(Round 63).
     모듈이 없으면(옛 캐시·잘린 배포) 목록이 비어 화면은 숫자·상태를 그리지 않는다 —
     기본값을 지어내는 것보다 아무것도 그리지 않는 편이 정직하다. */
  var SSAL_CONTRACT = (typeof window !== "undefined" && window.SSALMEOK_CONTRACT) || {};
  function contractList(name) {
    var value = SSAL_CONTRACT[name];
    return Array.isArray(value) ? value : [];
  }
  /* 계약 모듈이 실제로 실렸는가 (Round 64). 없으면 숫자 상한·배포 상태 어휘가 비어 화면은
     조용히 아무것도 그리지 않는다 — 그 침묵을 "값이 0"으로 오해하지 않도록, 화면 어딘가에
     **계약 모듈을 읽지 못했다**는 안내를 남긴다(대시보드 카드 + 설정 한 줄 + 세션 첫 토스트). */
  var CONTRACT_READY = !!(SSAL_CONTRACT && typeof SSAL_CONTRACT === "object" &&
    Number(SSAL_CONTRACT.version) > 0 && typeof SSAL_CONTRACT.contract_sha256 === "string" &&
    SSAL_CONTRACT.contract_sha256.length === 64);
  var CONTRACT_NOTICE_TEXT = "계약 모듈(contract-generated.js)을 읽지 못했습니다 — 자동화 숫자·배포 상태를 표시할 수 없습니다. 새로고침해 주세요";
  /* 순간 표기 오프셋의 상한(분, 절댓값) — 계약 `instant.offset_max_minutes` 가 정본이다(Round 69).
     840 = ±14:00 이고, 14시면 분이 00 이어야 한다(+14:01·+15:00·-14:30 은 거부). 작업함 CreatedAt·
     뉴스 정렬·서버 관측 시각 파서가 같은 값을 읽는다. 계약이 없을 때는 표준 최대값(840)으로
     물러난다 — 이력 검문의 5분 fallback 과 같은 이유다(계약 결손이 시각 정렬을 통째로 끄지 않게). */
  var INSTANT_OFFSET_MAX_MINUTES = (function () {
    var value = Number(SSAL_CONTRACT.instant_offset_max_minutes);
    return isFinite(value) && value > 0 && value <= 1440 ? Math.floor(value) : 840;
  })();

  /* ===================== 0. 기본 유틸 ===================== */


  /* 앱 이름은 이 한 곳에서만 정한다 — 탭 제목 · index.html · manifest.json · README가 같은 이름을 쓴다 (M2). */
  var APP_NAME = "피클 비서실 · Pickle Office";
  document.title = APP_NAME;

  var STATUS_URL = "data/status.enc.json";   /* 암호화된 현황 — 잠금 해제 후 브라우저에서 복호화 */
  /* 작업함(Google Sheets + Apps Script) — 공개 웹앱 주소만 씁니다. 개인정보·키 없음 */
  var TASKS_API = "https://script.google.com/macros/s/AKfycby5GPU-Vik26Wt9aLykaTXQWblbVOJmiapn8Yeh8bZrddScq60ejc2fNF3aM09Pxeke/exec";
  var DEFAULT_BRAIN_API = "https://ai-debate-room-sub.onrender.com";
  /* 옛 임시 주소(404/Failed to fetch) — 저장된 설정에 남아 있으면 자동으로 새 주소로 이관 */
  var LEGACY_BRAIN_APIS = ["https://ai-debate-room-us.onrender.com", "https://ai-debate-room.onrender.com", "https://ai-debate-room-lm4j.onrender.com"];
  var BRAIN_CFG_KEY = "jabis-office-brain-cfg-v1";
  var TASK_POLL_MS = 25000;
  var TASK_LIMIT = 30;
  var JARVIS_AVATAR = "assets/jarvis-avatar.jpg";
  var CACHE_KEY = "jabis-office-status-v3";
  var PASS_KEY = "jabis-office-pass";
  var OFFICE_SESSION_KEY = "jabis-office-google-session";
  var statusDecryptKey = "";
  var THEME_KEY = "jabis-office-theme";
  var SOUND_KEY = "jabis-office-sound";
  /* 지시 대상 토글 — 🤖 자비스 / 🩷 우현피클 / 🕵️ 서브봇 / 🔄 3대장 릴레이 (선택값은 이 브라우저에만 저장) */
  var TASK_OWNER_KEY = "jabis-office-task-owner-v1";
  var PARTNER_TAG = "[우현피클]";
  /* 🕵️ 서브봇 — 서브폰 피클의 5분 워커가 이 접두사로 시작하는 pending 행을 집어 갑니다 */
  var SERVANT_TAG = "[서브봇]";
  /* 🔄 3대장 릴레이 — 1단계 우현봇이 `[릴레이 1단계` 접두사를 보고 바통을 잡습니다.
     단계가 넘어가면 담당 쪽이 Task 접두사의 단계 숫자를 2·3·4로 고쳐 씁니다.
     (2026-12-04 개편: 우현봇 프롬프트 변환 → 자비스 초안 → 서브봇 팩트체크·실전팁 → 자비스 최종 정리) */
  var RELAY_PREFIX = "[릴레이 1단계: 우현피클→자비스→서브봇→자비스]";
  var RELAY_STAGES = ["서브봇", "우현피클", "자비스"];
  /* 🔄 릴레이 채팅방 (2026-12-04 개편) — 작업함 `Room=relay` 행 한 건이
     🩷 우현봇 프롬프트 변환 → 🤖 자비스 초안 → 🕵️ 서브봇 팩트체크·실전팁 → 🤖 자비스 최종 정리 순서로 이어진다. */
  var RELAY_ROOM = "relay";
  /* 📚 옵시디언 검색방 — 질문은 작업함 `Room=obsidian` 행으로 접수된다. */
  var OBSIDIAN_ROOM = "obsidian";
  var RELAY_STEPS = [
    { key: "uwon", stage: 1, emoji: "🩷", name: "우현피클", role: "1단계 프롬프트 변환" },
    { key: "jarvis", stage: 2, emoji: "🤖", name: "자비스", role: "2단계 초안" },
    { key: "servant", stage: 3, emoji: "🕵️", name: "서브봇", role: "3단계 팩트체크·실전팁" },
    { key: "jarvis", stage: 4, emoji: "🤖", name: "자비스", role: "4단계 최종 정리" }
  ];
  /* 개편 전(서브봇→우현→자비스) 3단계로 접수된 옛 행 — 그 행은 옛 순서로 보여 준다. */
  var LEGACY_RELAY_STEPS = [
    { key: "subbot", stage: 1, emoji: "🍊", name: "명왕서브봇", role: "1단계 조사" },
    { key: "uwon", stage: 2, emoji: "🩷", name: "우현피클", role: "2단계 검토" },
    { key: "jarvis", stage: 3, emoji: "🤖", name: "자비스", role: "3단계 마감" }
  ];
  /* 에이전트 채팅방 입력창의 시작 대상별 접두사 — 기존 gcTaskPrefix와 같은 표기를 쓴다. */
  var AGENT_ROOM_PREFIX = {
    relay: RELAY_PREFIX + " ",
    subbot: SERVANT_TAG + " ",
    uwon: PARTNER_TAG + " ",
    jarvis: ""
  };
  var RELAY_HINT = "작업함에 Room=relay 로 접수됩니다 · 우현 프롬프트 변환 → 자비스 초안 → 서브봇 팩트체크·실전팁 → 자비스 최종 정리가 이 방에 차례로 쌓입니다";
  var RELAY_EXAMPLES = [
    "광주 주말 나들이 코스 조사해서 일정표로 정리해줘",
    "이번 주 블로그 글감 3개 조사하고 초안까지 마감해줘",
    "새 노트북 살까? 예산 150만원 기준으로 비교 검토해줘"
  ];
  /* 📌 카톡 `할 일 추출` 의 담당 선택지 — 값은 AGENT_ROOM_PREFIX 키와 1:1로 맞춘다.
     자비스는 접두사 없이, 서브봇·우현피클·3대장 릴레이는 각자의 기존 접두사로 작업함에 들어간다. */
  var KT_TODO_TARGETS = [
    { key: "jarvis", label: "🤖 자비스", live: "🤖 자비스", toast: "📋 작업함에 접수했어요 · 자비스가 처리합니다" },
    { key: "subbot", label: "🍊 명왕서브봇", live: "🍊 명왕서브봇", toast: "🍊 명왕서브봇에게 접수했어요 · 서브폰 워커가 처리합니다" },
    { key: "uwon", label: "🩷 우현피클", live: "🩷 우현피클", toast: "🩷 우현피클에게 접수했어요 · 우현피클이 처리합니다" },
    { key: "relay", label: "🔄 3대장 릴레이", live: "🔄 3대장 릴레이", toast: "🔄 3대장 릴레이로 접수했어요 · 1단계 우현피클부터 시작합니다" }
  ];
  var KT_TODO_TARGET_DEFAULT = "jarvis";
  function ktTodoTarget(key) {
    for (var i = 0; i < KT_TODO_TARGETS.length; i++) {
      if (KT_TODO_TARGETS[i].key === key) return KT_TODO_TARGETS[i];
    }
    return KT_TODO_TARGETS[0];
  }

  var $ = function (id) { return document.getElementById(id); };
  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  var pad2 = function (n) { return (n < 10 ? "0" : "") + n; };
  var nowMs = function () { return (window.performance && performance.now) ? performance.now() : Date.now(); };

  function esc(s) {
    /* Round 84 — 눈에 보이지 않는 **서식 문자**(U+200B 제로폭 공백, LRM/RLM, 양방향
       임베딩·오버라이드·아이솔레이트, BOM)를 먼저 지운다. 서버·시트에서 온 이름·내역에 섞이면
       화면의 글자 순서가 뒤집혀 숫자·금액이 다른 값처럼 읽힌다(렌더 무결성). 이모지 결합자
       U+200D 는 지우지 않는다 — 가족·피부색 이모지가 낱개로 갈라진다. */
    return String(s == null ? "" : s)
      .replace(/[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "")
      .replace(/[&<>"']/g, function (c) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
      });
  }

  /* 링크 href — 서버·시트에서 온 URL 은 http(s) 만 허용한다.
     esc() 는 따음표만 막을 뿐 `javascript:`·`data:`·`vbscript:` 같은 스킴의 URL 은
     클릭 한 번으로 실행된다. 공백·제어문자를 지운 값으로 스킴을 검사해
     `java\tscript:` 처럼 쪼개 쓴 우회도 막는다. */
  function safeUrl(u, fallback) {
    var raw = String(u == null ? "" : u).trim();
    var probe = raw.replace(/[\u0000-\u0020\u007f-\u009f]/g, "").toLowerCase();
    if (/^https?:\/\//.test(probe)) return raw;
    return fallback || "";
  }

  /* HTML 주입 단일 통로.
     앱의 모든 innerHTML 대입은 이 함수 하나만 지난다(tests/xss.test.mjs 가 파일 전체를
     훑어 다른 innerHTML 대입이 없는지 검사한다). 넘어오는 값은 esc()·safeUrl()·mdToHTML()
     또는 등록된 *HTML 빌더가 만든 문자열이어야 하고, null/undefined 는 빈 화면이 된다. */
  function setHTML(el, markup) {
    if (!el) return null;
    el.innerHTML = markup == null ? "" : String(markup);
    return el;
  }

  /* 수동 새로고침 버튼의 진행 표시 — 누른 동안 잠그고 문구를 바꿨다가 끝나면 되돌린다.
     대시보드·시세·작업함·카톡·현황 재시도가 같은 마무리(from finally)를 각자 쓰지 않도록
     한 곳에 둔다. idleText 를 생략하면 누를 때의 문구를 기억해 그대로 되돌린다. */
  function beginBusyButton(btn, busyText, idleText) {
    if (!btn) return function () {};
    var idle = idleText == null ? btn.textContent : idleText;
    btn.disabled = true;
    btn.textContent = busyText;
    return function endBusy() {
      btn.disabled = false;
      btn.textContent = idle;
    };
  }

  /* 빈 상태 문구 — 탭마다 클래스만 다르고 조립은 같다(kt-empty·gc-board-empty·p-empty). */
  function emptyStateHTML(cls, text) {
    return '<p class="' + esc(cls) + '">' + esc(text) + "</p>";
  }

  /* 작업함 반영은 즉시 한 번, 서브봇 워커가 행을 집은 뒤(4초) 한 번 더 읽는다. */
  function refreshTasksSoon() {
    loadTasks();
    setTimeout(function () { loadTasks(); }, 4000);
  }

  /* 부분 실패 — 성공이라 말하지 않고 실패한 항목 이름을 토스트와 하단 라이브 배너에 같이
     남긴다. 토스트는 다음 알림에 덮여도 피드에는 남는다. 실패가 없으면 false.

     `staleText` 는 "화면에 남은 값"에 대한 보장 문구다. 마지막 값을 그대로 두는 화면
     (대시보드 KPI·작업함 목록)에서만 넘긴다 — 넘기지 않으면 화면 상태를 단정하지 않고
     실패한 항목 이름만 알린다. 시세처럼 매번 새로 받아야 하는 값을 나중에 이 헬퍼로
     묶더라도, 없는 보장("마지막 값입니다")을 붙이지 않게 하기 위해서다. */
  function reportPartialFailure(scope, failed, opts) {
    if (!failed || !failed.length) return false;
    var names = failed.join(" · ");
    var stale = opts && opts.staleText ? String(opts.staleText) : "";
    pushToast("⚠️ " + names + "을(를) 갱신하지 못했습니다" + (stale ? " · " + stale : ""), "status-names-stale");
    addLive(scope + " 일부 실패 · " + names, "warn");
    return true;
  }

  /* ===================== 0-b. 접속 잠금 · Google 로그인 ===================== */

  var lockBtn = null, lockErr = null;
  var officeStarted = false;
  /* 화면을 옮겨 다녀도 폴링·시계가 겹쳐 돌지 않도록 타이머 id 를 한 곳에 둔다.
     startOffice 가 두 번 불려도(Google 재인증 등) 타이머·리스너는 한 벌만 산다. */
  var taskPollTimer = 0, reconnectBound = false;

  /* 비밀번호와 복호화된 현황은 브라우저 재시작 이후 남지 않도록 탭 세션에만 보관한다.
     기존 localStorage 비밀번호는 최초 실행 시 sessionStorage로 1회 이전 후 제거한다. */
  function getPass() {
    try {
      var current = sessionStorage.getItem(PASS_KEY) || "";
      if (current) {
        localStorage.removeItem(PASS_KEY);
        localStorage.removeItem(CACHE_KEY);
        return current;
      }
      var legacy = localStorage.getItem(PASS_KEY) || "";
      if (legacy) sessionStorage.setItem(PASS_KEY, legacy);
      localStorage.removeItem(PASS_KEY);
      localStorage.removeItem(CACHE_KEY);
      return legacy;
    } catch (e) { return ""; }
  }
  function officeAuthHeaders(headers) {
    headers = headers || {};
    try {
      var token = sessionStorage.getItem(OFFICE_SESSION_KEY) || "";
      if (token) headers.Authorization = "Bearer " + token;
    } catch (e) {}
    return headers;
  }

  function getTaskPass() { return statusDecryptKey || getPass(); }

  function dropPass() {
    statusDecryptKey = "";
    try {
      sessionStorage.removeItem(PASS_KEY);
      sessionStorage.removeItem(OFFICE_SESSION_KEY);
    } catch (e) {}
    try {
      localStorage.removeItem(PASS_KEY);
      localStorage.removeItem(CACHE_KEY);
    } catch (e) {}
  }

  /* 잠금이 풀렸고 이번 탭에 비밀번호가 있을 때만 바깥 요청을 보낸다. */
  function isUnlocked() { return officeStarted && !!getPass(); }

  function lockMessage(text) {
    if (!lockErr) return;
    if (text) { lockErr.textContent = text; lockErr.hidden = false; } else { lockErr.textContent = ""; lockErr.hidden = true; }
  }

  function showLock(text) {
    document.documentElement.classList.add("locked");
    lockMessage(text || "");
  }

  function hideLock() {
    document.documentElement.classList.remove("locked");
    lockMessage("");
  }

  function fetchTasksJson(url, options, done) {
    var ctrl = typeof AbortController === "function" ? new AbortController() : null;
    var timedOut = false;
    var finished = false;
    function finish(ok, payload) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (done) done(ok, payload);
    }
    var timer = setTimeout(function () {
      timedOut = true;
      if (ctrl) { try { ctrl.abort(); } catch (e) {} }
      finish(false, "timeout");
    }, 12000);
    var opts = { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" };
    if (ctrl) opts.signal = ctrl.signal;
    if (options) {
      for (var k in options) if (Object.prototype.hasOwnProperty.call(options, k)) opts[k] = options[k];
    }
    try {
      fetch(url, opts)
        .then(function (r) {
          if (!r.ok) {
            /* 429(쿼터 초과)는 네트워크 끊김과 다르다 — 화면이 폴링 간격을 늘릴 수 있게 구분한다. */
            var error = new Error("http");
            error.status = r.status;
            throw error;
          }
          return r.json();
        })
        .then(function (j) { finish(true, j); })
        .catch(function (err) {
          finish(false, timedOut ? "timeout" : err && err.status === 429 ? "throttled" : "network");
        });
    } catch (e) {
      finish(false, "network");
    }
  }

  /* 요청별 대기 한도(M-3) — 한도가 없으면 응답이 끊긴 뒤 버튼·패널이 영구 대기에 걸린다. */
  var STATUS_TIMEOUT_MS = 15000;
  var BRAIN_TIMEOUT_MS = 12000;

  /* 공용 타임아웃 fetch — 응답 헤더가 오지 않으면 AbortController로 끊는다(M-3).
     버튼 잠금·패널 대기가 영원히 남지 않게 하는 것이 목적이다. */
  function fetchWithTimeout(url, options, ms) {
    var opts = {};
    var source = options || {};
    for (var k in source) if (Object.prototype.hasOwnProperty.call(source, k)) opts[k] = source[k];
    var ctrl = typeof AbortController === "function" ? new AbortController() : null;
    if (ctrl) opts.signal = ctrl.signal;
    var timer = setTimeout(function () { if (ctrl) { try { ctrl.abort(); } catch (e) {} } }, ms || 12000);
    return fetch(url, opts).then(function (r) { clearTimeout(timer); return r; }, function (err) { clearTimeout(timer); throw err; });
  }

  /* Google 로그인 세션을 백엔드에 확인받는다. 허용된 계정이 아니면 잠금은 풀리지 않는다. */
  function verifyPass(done) {
    var googleToken = "";
    try { googleToken = sessionStorage.getItem(OFFICE_SESSION_KEY) || ""; } catch (e) {}
    if (!googleToken) { done(false, "google-session: Google 로그인 세션이 없습니다."); return; }
    var authCtrl = typeof AbortController === "function" ? new AbortController() : null;
    var authTimer = setTimeout(function () { if (authCtrl) authCtrl.abort(); }, 12000);
    fetch(DEFAULT_BRAIN_API + "/api/office/status", {
      method: "GET", cache: "no-store", credentials: "omit",
      headers: { "Authorization": "Bearer " + googleToken, "Accept": "application/json" },
      signal: authCtrl ? authCtrl.signal : undefined
    }).then(function (r) {
      return r.text().then(function (raw) {
        var j = null;
        try { j = raw ? JSON.parse(raw) : null; } catch (e) {}
        if (!r.ok) throw new Error("서버 응답 " + r.status + (j && j.error ? " (" + j.error + ")" : ""));
        if (!j || j.pin_valid !== true) throw new Error("서버가 Google 세션을 승인하지 않았습니다.");
        if (j.status_key) statusDecryptKey = String(j.status_key).trim();
        return j;
      });
    }).then(function (j) {
      clearTimeout(authTimer);
      done(true, j);
    }).catch(function (err) {
      clearTimeout(authTimer);
      var msg = err && err.name === "AbortError" ? "인증 서버 응답 시간 초과" :
        (err && err.message ? err.message : "인증 서버 연결 실패(CORS 또는 네트워크)");
      done(false, "google-session: " + msg);
    });
  }

  /* Web Crypto — PBKDF2(SHA-256) + AES-GCM. scripts/encrypt_pickle_office_status.py 와 같은 형식 */
  function b64Bytes(b64) {
    var bin = atob(b64), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function decryptStatus(pw, env) {
    if (!window.crypto || !window.crypto.subtle) return Promise.reject(new Error("no-webcrypto"));
    var enc = new TextEncoder();
    return crypto.subtle.importKey("raw", enc.encode(pw), { name: "PBKDF2" }, false, ["deriveKey"])
      .then(function (base) {
        return crypto.subtle.deriveKey({
          name: "PBKDF2",
          salt: b64Bytes(env.salt),
          iterations: Number(env.iter) || 150000,
          hash: "SHA-256"
        }, base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
      })
      .then(function (key) {
        return crypto.subtle.decrypt({ name: "AES-GCM", iv: b64Bytes(env.iv) }, key, b64Bytes(env.ct));
      })
      .then(function (buf) { return JSON.parse(new TextDecoder().decode(buf)); });
  }

  /* 캐릭터 캔버스를 철거한 Round 42 이후 남은 호출처가 없던 `mulberry32`(픽셀 노이즈)와
     `shade`(색 밝기)를 Round 43 에서 지웠다. */

  /* KST 시계 */
  /* Round 76 — `Intl` 이 없거나 던지는 기기(구형 웹뷰·`Intl` 제거 브라우저·샌드박스)에서도 화면이
     살아 있어야 한다. 예전에는 이 줄이 모듈 적재 시점이라 `new Intl.DateTimeFormat` 하나가 던지면
     `app.js` 전체가 죽어 **빈 화면**이 됐고, 폴백이 없어 KST 축(오늘·D-Day)도 함께 사라졌다. 이제
     포맷터를 못 만들면 UTC+9 산술로 물러난다 — 축은 같고 표기만 기기 기본이다. */
  var KST_FIXED_OFFSET_MS = 9 * 60 * 60 * 1000;
  var KFMT = (function () {
    try {
      return new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Seoul",
        year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit",
        hour12: false, weekday: "short"
      });
    } catch (e) { return null; }
  })();
  var WD = { Sun: "일", Mon: "월", Tue: "화", Wed: "수", Thu: "목", Fri: "금", Sat: "토" };
  var WD_ORDER = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  /* UTC+9 산술 폴백 — `Intl` 없이도 **같은 KST 날짜·시각**을 낸다(표기만 기기 기본). */
  function kstUtcParts(ms) {
    var t = new Date((ms == null ? Date.now() : ms) + KST_FIXED_OFFSET_MS);
    return {
      y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(),
      h: t.getUTCHours(), mi: t.getUTCMinutes(), s: t.getUTCSeconds(),
      wd: WD[WD_ORDER[t.getUTCDay()]] || ""
    };
  }

  function kst() {
    if (KFMT) {
      try {
        var p = {};
        KFMT.formatToParts(new Date()).forEach(function (x) { p[x.type] = x.value; });
        if (p.year && p.month && p.day) {
          return {
            y: +p.year, m: +p.month, d: +p.day,
            h: (+p.hour) % 24, mi: +p.minute, s: +p.second, wd: WD[p.weekday] || ""
          };
        }
      } catch (e) { /* 포맷터가 죽으면 아래 폴백 — 축은 그대로 */ }
    }
    return kstUtcParts();
  }
  function hhmm() { var k = kst(); return pad2(k.h) + ":" + pad2(k.mi); }
  /* 기기 로캘 표기 시각 — `Intl` 이 없으면 `toLocaleTimeString` 은 기기 기본(또는 ISO)으로 떨어지고,
     드물게 던지는 기기도 있다. 그때는 KST 산술(`hhmm`)로 물러난다(Round 76). */
  function syncClockText() {
    try {
      var text = new Date().toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
      if (text && !/Invalid/i.test(text)) return text;
    } catch (e) { /* 아래 폴백 */ }
    return hhmm();
  }

  /* ===================== 1. 비서 명부 =====================
     캔버스 맵·가구·길찾기(BFS)·3D 벡터 캐릭터 렌더러는 화면 밖 1×1 숨김 호스트에만 남아
     있던 폐기 잔재라 2026-12-05 Round 42 에서 걷어 냈다. 화면은 대시보드 카드와 패널이
     전부이므로, 패널이 쓰는 최소 명부(이름·역할·방·상태 문구)만 남긴다.
     — 방 표시(MAP)는 패널 제목이 방 이름을 찾을 때만 쓴다. */
  var MAP = { ceo: { name: "① 대표실" } };

  var AGENTS = [
    {
      id: "jarvis", name: "자비스", role: "비서실장 · 총괄", room: "ceo",
      bubbles: ["🫡 보고 대기", "📋 지시 정리", "📊 보고 취합"]
    }
  ];

  var chars = AGENTS.map(function (a) {
    return { id: a.id, name: a.name, role: a.role, room: a.room, bubbles: a.bubbles };
  });

  function charById(id) {
    for (var i = 0; i < chars.length; i++) if (chars[i].id === id) return chars[i];
    return null;
  }

  /* 패널 상태 문구 — 진행 중인 작업이 있으면 그 상태, 없으면 시계에 맞춰 도는 문구.
     걷기·말풍선 연출이 사라져 mode 개념 없이 시간만 본다. */
  function bubbleText(ch, tSec) {
    var active = activeTaskIn(ch.room);
    if (active) return active.Status === "running" ? "⚙ 처리 중" : "📥 대기 중";
    if (!ch.bubbles || !ch.bubbles.length) return "대기";
    return ch.bubbles[Math.floor(tSec / 11) % ch.bubbles.length];
  }

  /* 마지막 글자의 받침 유무로 조사를 고른다 — '명왕서브봇가' 대신 '명왕서브봇이' (M-6) */
  function josa(word, withFinal, withoutFinal) {
    var s = String(word || "").split("\n")[0].replace(/[\s"'’”)\]}·.,!?~]+$/, "");
    var code = s ? s.charCodeAt(s.length - 1) : 0;
    var final = code >= 0xac00 && code <= 0xd7a3 ? (code - 0xac00) % 28 !== 0 : false;
    return final ? withFinal : withoutFinal;
  }
  function mdInline(s) {
    var out = esc(s);
    out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
    out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    return out;
  }

  /* 좁은 마크다운(제목·목록·표·인용·구분선) → 안전한 HTML. 원문 HTML은 이스케이프한다.
     브리핑 뷰어와 카톡 요약이 함께 쓴다. */
  function mdToHTML(md) {
    var lines = String(md || "").replace(/\r\n/g, "\n").split("\n");
    var html = "", listTag = null, para = [], tableRows = [], fence = null;
    var SEP = /^\|?[\s:|-]+\|?$/;

    function flushPara() { if (para.length) { html += "<p>" + para.join("<br/>") + "</p>"; para = []; } }
    function flushList() { if (listTag) { html += "</" + listTag + ">"; listTag = null; } }
    function flushTable() {
      if (!tableRows.length) return;
      html += '<div class="md-table"><table>' + tableRows.join("") + "</table></div>";
      tableRows = [];
    }
    function flushAll() { flushPara(); flushList(); flushTable(); }

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (fence !== null) {
        if (/^```/.test(line)) { html += '<pre><code>' + esc(fence.join("\n")) + "</code></pre>"; fence = null; }
        else fence.push(lines[i]);
        continue;
      }
      if (/^```/.test(line)) { flushAll(); fence = []; continue; }
      if (!line) { flushAll(); continue; }

      if (line.charAt(0) === "|") {
        if (SEP.test(line)) continue;
        flushPara(); flushList();
        var cells = line.replace(/^\|/, "").replace(/\|$/, "").split("|");
        var isHead = i + 1 < lines.length && SEP.test(lines[i + 1].trim());
        tableRows.push("<tr>" + cells.map(function (c) {
          var v = mdInline(c.trim());
          return isHead ? "<th>" + v + "</th>" : "<td>" + v + "</td>";
        }).join("") + "</tr>");
        continue;
      }
      flushTable();

      var h = line.match(/^(#{1,4})\s+(.+)$/);
      if (h) {
        flushAll();
        var lv = Math.min(6, h[1].length + 2);
        html += "<h" + lv + ">" + mdInline(h[2]) + "</h" + lv + ">";
        continue;
      }
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) { flushAll(); html += "<hr/>"; continue; }
      if (line.charAt(0) === ">") {
        flushPara(); flushList();
        html += "<blockquote>" + mdInline(line.replace(/^>\s?/, "")) + "</blockquote>";
        continue;
      }
      var ul = line.match(/^[-*•]\s+(.+)$/);
      if (ul) {
        flushPara();
        if (listTag !== "ul") { flushList(); html += "<ul>"; listTag = "ul"; }
        html += "<li>" + mdInline(ul[1]) + "</li>";
        continue;
      }
      var ol = line.match(/^\d+[.)]\s+(.+)$/);
      if (ol) {
        flushPara();
        if (listTag !== "ol") { flushList(); html += "<ol>"; listTag = "ol"; }
        html += "<li>" + mdInline(ol[1]) + "</li>";
        continue;
      }
      if (listTag) flushList();
      para.push(mdInline(line));
    }
    flushAll();
    if (fence !== null) html += '<pre><code>' + esc(fence.join("\n")) + "</code></pre>";
    return html || '<p class="p-hint">기록이 비어 있습니다.</p>';
  }

  /* 주격 조사 — 이름 뒤에 붙여 쓴다 */
  function subject(word) { return josa(word, "이", "가"); }

  /* 화면 상태 — 패널 선택과 모바일 레이아웃 판정 */
  var sel = null;
  var isMobile = document.documentElement.dataset.layout === "mobile";

  /* ===================== 7. 상태 · 데이터 ===================== */

  var data = null;
  var session = { ceo: [] };

  function roomData(id) {
    if (!data || !data.rooms) return null;
    for (var i = 0; i < data.rooms.length; i++) if (data.rooms[i].id === id) return data.rooms[i];
    return null;
  }
  function agentData(id) {
    if (!data || !data.agents) return null;
    for (var i = 0; i < data.agents.length; i++) if (data.agents[i].id === id) return data.agents[i];
    return null;
  }

  /* 현황 로드 상태 — 화면이 '실시간 / 저장된 사본 / 비었음'을 구분해 말할 수 있게 한다.
     1차 회의에서 미뤄 둔 '복호화·로드 실패 시 피드백 0' 항목을 2차에서 처리. */
  var statusLoad = { mode: "unknown", reason: "", at: 0 };
  /* online 복귀·탭 전환·수동 새로고침이 겹치면 현황 요청이 두 벌 나간다.
     나중에 시작한 로드의 결과만 반영해, 늦게 도착한 옛 응답이 화면을 되돌리지 않게 한다. */
  var statusSeq = 0;

  function loadStatus(pw) {
    var key = pw || getPass();
    if (!key) return Promise.resolve(null);
    statusSeq += 1;
    var seq = statusSeq;
    var decryptKey = key === "google-session" ? statusDecryptKey : key;
    if (key === "google-session" && !decryptKey) {
      statusLoad = { mode: "empty", reason: "google-auth", at: Date.now() };
      data = null;
      return Promise.resolve(null);
    }
    statusLoad = { mode: "loading", reason: statusLoad.reason || "", at: Date.now() };
    var fromCache = false;
    return fetchWithTimeout(STATUS_URL + "?t=" + Date.now(), { cache: "no-store" }, STATUS_TIMEOUT_MS)
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        /* 서비스 워커가 네트워크 대신 보관한 암호문을 넘겼다면 '실시간'이 아니다. */
        fromCache = !!(r.headers && r.headers.get && r.headers.get("x-office-cache") === "hit");
        return r.json();
      })
      .then(function (env) { return decryptStatus(decryptKey, env); })
      .then(function (j) {
        if (seq !== statusSeq) return data;  /* 더 새 로드가 이미 시작됐다 */
        data = j;
        statusLoad = fromCache
          ? { mode: "cached", reason: "sw-cache", at: Date.now() }
          : { mode: "live", reason: "", at: Date.now() };
        return j;
      })
      .catch(function (err) {
        if (seq !== statusSeq) return data;  /* 옛 요청의 실패가 새 성공을 지우면 안 된다 */
        var name = (err && err.name) || "";
        var msg = String((err && err.message) || err || "");
        var reason = "network";
        if (/OperationError|DataError|InvalidAccess/.test(name) || /decrypt|aes-gcm|pbkdf/i.test(msg)) reason = "decrypt";
        else if (/^HTTP \d+/.test(msg)) reason = "http";
        else if (name === "SyntaxError") reason = "format";
        /* 복호화된 현황을 localStorage에 저장하지 않는다.
           오프라인 데이터는 서비스 워커가 보관한 암호문을 현재 탭의 비밀번호로 복호화한다. */
        data = null;
        statusLoad = { mode: "empty", reason: reason, at: Date.now() };
        return null;
      });
  }

  function statusReasonText(reason) {
    if (reason === "google-auth") return "현황 복호화 키가 설정되지 않았습니다 (실시간 시세·작업함은 정상 동작)";
    if (reason === "decrypt") return "현황 자료를 열지 못했어요 · 암호 키 확인이 필요합니다";
    if (reason === "http") return "현황 자료를 받지 못했어요 · 서버 응답 오류";
    if (reason === "format") return "현황 자료 형식이 맞지 않아 열지 못했어요";
    return "현황 자료를 받지 못했어요 · 네트워크를 확인해 주세요";
  }

  /* 로드 결과를 화면에 알린다. 말없이 빈 화면/옛 화면을 보여 주지 않는다. */
  function reportStatusLoad(muteToast) {
    var bar = $("load-bar");
    var txt = $("load-bar-text");
    if (statusLoad.mode === "empty") {
      if (bar) bar.hidden = false;
      if (txt) txt.textContent = statusReasonText(statusLoad.reason);
      paintFreshness();
      return;
    }
    if (bar) bar.hidden = true;
    if (statusLoad.mode === "cached") {
      paintFreshness();
      if (!muteToast) {
        pushToast("최신 현황을 받지 못해 저장된 화면을 보여드려요", "status-cached-fallback");
        addLive("현황 새로고침 실패 · 저장된 화면 표시", "warn");
      }
      return;
    }
    paintFreshness();
  }

  /* ===================== 8. HUD ===================== */

  var elClock = $("clock");
  var elDate = $("clock-date");
  var elBadge = $("badge-text");
  /* 헤더 배지의 마지막 정상 문구(현황 agent.state) — 시각 키 경보가 풀리면 이 문구로 돌아간다(Round 75). */
  var officeBadgeState = "가동 중";

  function tickClock() {
    var k = kst();
    elClock.textContent = pad2(k.h) + ":" + pad2(k.mi) + ":" + pad2(k.s);
    elDate.textContent = k.m + "월 " + k.d + "일 (" + k.wd + ") KST";
  }
  setInterval(tickClock, 1000);
  tickClock();

  /* 사운드 */
  var soundOn = false;
  try { soundOn = localStorage.getItem(SOUND_KEY) === "1"; } catch (e) {}
  var audioCtx = null;
  var soundBtn = $("sound-btn");

  function paintSound() {
    var ic = soundBtn.querySelector(".ti");
    if (ic) ic.textContent = soundOn ? "🔊" : "🔇";
    else soundBtn.textContent = soundOn ? "🔊" : "🔇";
    soundBtn.setAttribute("aria-pressed", soundOn ? "true" : "false");
    soundBtn.setAttribute("aria-label", soundOn ? "사운드 끄기" : "사운드 켜기");
  }
  paintSound();

  function blip(freq, dur, type) {
    if (!soundOn) return;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      var o = audioCtx.createOscillator();
      var g = audioCtx.createGain();
      o.type = type || "square";
      o.frequency.value = freq;
      o.connect(g); g.connect(audioCtx.destination);
      var t0 = audioCtx.currentTime;
      g.gain.setValueAtTime(0.05, t0);
      g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
      o.start(t0);
      o.stop(t0 + dur + 0.02);
    } catch (e) {}
  }

  soundBtn.addEventListener("click", function () {
    soundOn = !soundOn;
    try { localStorage.setItem(SOUND_KEY, soundOn ? "1" : "0"); } catch (e) {}
    paintSound();
    if (soundOn) { blip(660, 0.08); setTimeout(function () { blip(880, 0.08); }, 90); }
    if (typeof closeToolsMenu === "function") closeToolsMenu();
  });

  /* 테마 */
  var themeBtn = $("theme-btn");
  function paintTheme() {
    var light = document.documentElement.dataset.theme === "light";
    var ic = themeBtn.querySelector(".ti");
    if (ic) ic.textContent = light ? "☀️" : "🌙";
    else themeBtn.textContent = light ? "☀️" : "🌙";
    themeBtn.setAttribute("aria-label", light ? "어두운 테마로" : "밝은 테마로");
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", light ? "#e9eef6" : "#0b0f18");
  }
  paintTheme();
  themeBtn.addEventListener("click", function () {
    var cur = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = cur;
    try { localStorage.setItem(THEME_KEY, cur); } catch (e) {}
    paintTheme();
    blip(520, 0.07);
    if (typeof closeToolsMenu === "function") closeToolsMenu();
  });

  /* 새로고침 */
  $("refresh-btn").addEventListener("click", function () {
    pushToast("현황을 새로 불러오는 중…", "status-refreshing");
    loadStatus(getPass()).then(function () {
      paintData();
      reportStatusLoad(true);
      loadTasks(function (ok) {
        if (statusLoad.mode === "cached") pushToast("최신 현황을 받지 못해 저장된 화면을 봅니다", "status-cached");
        else if (statusLoad.mode === "empty") pushToast(statusReasonText(statusLoad.reason), "status-empty");
        else pushToast(ok ? "현황 · 작업함 갱신 완료" : "현황 갱신 완료 (작업함 연결 지연)", ok ? "status-refreshed" : "status-partial");
      });
      blip(720, 0.07);
    });
  });

  /* 현황 자료를 못 불러왔을 때 뜨는 경고줄 — 말없이 빈 화면을 두지 않는다 */
  var loadRetry = $("load-retry");
  var loadClose = $("load-close");
  if (loadRetry) {
    loadRetry.addEventListener("click", function () {
      var endBusy = beginBusyButton(loadRetry, "다시 받는 중…", "다시 시도");
      loadStatus(getPass()).then(function (d) {
        endBusy();
        paintData();
        if (d) { reportStatusLoad(true); pushToast("현황 자료를 다시 불러왔습니다"); }
        else { reportStatusLoad(true); pushToast(statusReasonText(statusLoad.reason), "status-retry-empty"); }
      });
    });
  }
  if (loadClose) {
    loadClose.addEventListener("click", function () {
      var bar = $("load-bar");
      if (bar) bar.hidden = true;
    });
  }

  /* ===================== 8.5 작업함(시트 연동) ===================== */

  /* 사용자가 취소를 요청한 행 — 시트 반영(≤5분) 전까지 화면에 '취소 요청'으로 보여 준다.
     15분이 지난 기록은 버려 직접 시트 상태를 믿게 한다. */
  var CANCEL_KEY = "jabis-office-task-cancel-v1";
  /* 취소 요청 기억의 수명 — 워커가 그 안에 반영하거나 거절한다. 예전에는 페이지를 열 때만
     걸러서, 세션 중에 만든 기록은 워커가 멈추면 끝없이 '취소 요청됨'으로 남았다. */
  var CANCEL_REQUEST_TTL_MS = 15 * 60 * 1000;
  /* 행 Id 비교 키 — `#007` 과 `#7` 은 같은 행이다. 워커는 `cancel_target` 을 숫자로 접어
     회신하므로(`#7`), 화면이 원문 `007` 로만 찾으면 거절·완료 답을 놓친다. */
  function taskIdKey(value) {
    var s = String(value == null ? "" : value).replace(/[\u200b-\u200d\ufeff]/g, "").trim();
    return /^[0-9]+$/.test(s) ? String(Number(s)) : s;
  }
  /* ── 다중 탭 저장 병합 (Round 36 레드팀) ───────────────────────────
     두 탭이 같은 localStorage 키를 쓰면 나중에 쓴 탭의 메모리가 통째로 저장돼 다른 탭의
     취소 요청·거절·결과 대기 기억을 덮었다(last-write-wins). 저장 직전에 저장소를 다시 읽어
     키별로 더 늦은 시각을 남기면 두 탭의 기억이 서로를 지우지 않는다. `drop` 은 이번에 지운
     키다 — 지운 기억이 다른 탭의 옛 값 때문에 되살아나지 않게 합친 결과에서 뺀다. */
  /* ── 저장 기억 단일 직렬화 (Round 38 → 42) ─────────────────────────
     한 기억이 저장소에 남기는 것은 세 가지다: 값(items) · 지운 표식(drops) · 밀려난 표식(spill).
     Round 41 까지는 이 셋을 서로 다른 localStorage 키(`key`·`key-drop-v1`·`key-drop-spill-v1`)에
     각각 JSON 으로 써서 저장 한 번에 setItem 3회·직렬화 3회가 필요했고, 중간에 탭이 닫히면
     값과 표식이 서로 다른 시점을 가리켰다. 지금은 한 봉투(`{v:2, items, drops, spill}`)로
     **한 번만** 쓴다. 옛 두 키는 읽을 때 흡수해 봉투로 옮기고 지운다(마이그레이션).
     `ttlMs` 하나가 값과 표식의 수명을 함께 정한다 — 값 15분짜리에 24시간 표식을 남기지 않는다.
     `drops` 는 개수 상한(200)을 넘으면 오래된 것부터 `spill`(400)로 밀려나고, 두 칸 모두
     키를 그대로 들고 있어 다른 탭이 삭제 전에 읽어 둔 값을 정확히 버린다.
     `store` 는 화면이 그대로 들고 쓰는 평범한 객체다 — `store[id] = at` 으로 읽고,
     지울 때는 `save([id])` 가 drop 을 남겨 다른 탭의 옛 값이 되살아나지 않게 한다. */
  var MEMORY_VERSION = 2;
  var MERGE_TOMBSTONE_TTL_MS = 24 * 60 * 60 * 1000;
  var MERGE_TOMBSTONE_MAX = 200;
  /* 개수 상한 밖으로 밀려난 표식의 자리 — **키를 그대로** 들고 있는다. */
  var MERGE_TOMBSTONE_SPILL_MAX = 400;
  function tombstoneKey(key) { return key + "-drop-v1"; }
  function tombstoneSpillKey(key) { return key + "-drop-spill-v1"; }
  function emptyEnvelope() { return { items: {}, drops: {}, spill: {} }; }
  function asMap(value) { return value && typeof value === "object" && !Array.isArray(value) ? value : {}; }
  function parseLoose(raw) {
    try { return asMap(JSON.parse(raw || "{}")); } catch (e) { return {}; }
  }
  function parseEnvelope(raw) {
    if (!raw) return emptyEnvelope();
    try {
      var data = JSON.parse(raw);
      if (data && data.v === MEMORY_VERSION) {
        return { items: asMap(data.items), drops: asMap(data.drops), spill: asMap(data.spill) };
      }
      /* 옛 1층 형식(값만 있는 객체) — 다음 저장에서 봉투로 올린다. */
      return { items: asMap(data), drops: {}, spill: {} };
    } catch (e) { return emptyEnvelope(); }
  }
  /* 옛 두 키를 봉투로 흡수한다 — 읽은 뒤에는 지워 다음 저장이 한 키만 남기게 한다. */
  function absorbLegacyDrops(key, env) {
    var legacyDropRaw = "", legacySpillRaw = "";
    try {
      legacyDropRaw = localStorage.getItem(tombstoneKey(key)) || "";
      legacySpillRaw = localStorage.getItem(tombstoneSpillKey(key)) || "";
    } catch (e) {}
    if (legacyDropRaw || legacySpillRaw) {
      var drop = parseLoose(legacyDropRaw), spill = parseLoose(legacySpillRaw);
      /* 옛 키를 그대로 붓지 않는다 — 같은 키는 더 늦은 시각(`Math.max`)으로 합치고,
         수명 24시간·상한 200 은 봉투와 같은 규칙을 적용한다(Round 43).
         옛 키에 쌓인 수천 개 표식이 상한 없이 돌아오면 다른 탭의 값을 지우는 힘이 커진다. */
      var legacy = {};
      [spill, drop].forEach(function (map) {
        Object.keys(map).forEach(function (id) {
          var at = Number(map[id]) || 0;
          if (at > 0) legacy[id] = Math.max(legacy[id] || 0, at);
        });
      });
      var merged = tombstoneSet(env, MERGE_TOMBSTONE_TTL_MS);
      Object.keys(legacy).forEach(function (id) { merged[id] = Math.max(merged[id] || 0, legacy[id]); });
      splitTombstones(env, pruneByTtl(merged, MERGE_TOMBSTONE_TTL_MS), MERGE_TOMBSTONE_TTL_MS);
      try {
        /* 흡수한 표식을 먼저 봉투에 남긴 뒤 옛 키를 지운다 — 순서가 뒤집히면 마이그레이션 중
           한 번의 읽기에서 표식이 사라져 옛 값이 되살아난다. */
        writeEnvelope(key, env);
        if (legacyDropRaw) localStorage.removeItem(tombstoneKey(key));
        if (legacySpillRaw) localStorage.removeItem(tombstoneSpillKey(key));
      } catch (e) {}
    }
    return env;
  }
  function readEnvelope(key) {
    try { return absorbLegacyDrops(key, parseEnvelope(localStorage.getItem(key))); }
    catch (e) { return emptyEnvelope(); }
  }
  /* 봉투 쓰기 — 이 파일에서 이 기억들을 저장소에 쓰는 **유일한** 경로(직렬화 1회·setItem 1회). */
  function writeEnvelope(key, env) {
    var items = asMap(env.items), drops = asMap(env.drops), spill = asMap(env.spill);
    var empty = !Object.keys(items).length && !Object.keys(drops).length && !Object.keys(spill).length;
    try {
      /* 빈 봉투는 키를 만들지 않는다 — 지운 적 없는 기억이 저장 때마다 빈 파일을 남기지 않게. */
      if (empty) { if (localStorage.getItem(key)) localStorage.removeItem(key); return env; }
      localStorage.setItem(key, JSON.stringify({ v: MEMORY_VERSION, items: items, drops: drops, spill: spill }));
    } catch (e) {}
    return env;
  }
  function pruneByTtl(map, ttlMs) {
    var cut = Date.now() - (Number(ttlMs) > 0 ? Number(ttlMs) : MERGE_TOMBSTONE_TTL_MS);
    Object.keys(map).forEach(function (id) { if (!(Number(map[id]) > cut)) delete map[id]; });
    return map;
  }
  /* 두 칸(목록·밀려난 자리)을 **하나의 집합**으로 — 어느 쪽에 있든 같은 규칙으로 판정한다. */
  function tombstoneSet(env, ttlMs) {
    var out = {};
    Object.keys(asMap(env.spill)).forEach(function (id) { out[id] = Number(env.spill[id]) || 0; });
    Object.keys(asMap(env.drops)).forEach(function (id) {
      out[id] = Math.max(out[id] || 0, Number(env.drops[id]) || 0);
    });
    return pruneByTtl(out, ttlMs);
  }
  /* 상한(200)까지만 `drops` 에, 밀려난 것은 키를 유지한 채 `spill`(400)에 담는다. */
  function splitTombstones(env, tombs, ttlMs) {
    var sorted = Object.keys(tombs).sort(function (a, b) { return (Number(tombs[b]) || 0) - (Number(tombs[a]) || 0); });
    var drops = {}, spill = {}, kept = 0;
    sorted.forEach(function (id) {
      var at = Number(tombs[id]) || 0;
      if (!(at > 0)) return;
      if (kept < MERGE_TOMBSTONE_MAX) { drops[id] = at; kept += 1; }
      else if (Object.keys(spill).length < MERGE_TOMBSTONE_SPILL_MAX) spill[id] = at;
    });
    env.drops = drops;
    env.spill = spill;
    return env;
  }
  /* 밀려난 칸만 읽고 쓰는 보조 경로 — 진단·테스트가 '어느 칸에 있나'를 따로 볼 때 쓴다. */
  function readTombstoneSpill(key, ttlMs) {
    var env = readEnvelope(key);   /* 봉투는 한 번만 읽는다 — 반복문 안 반복 호출 제거(Round 43) */
    var spill = {};
    Object.keys(env.spill).forEach(function (id) { spill[id] = Number(env.spill[id]) || 0; });
    return pruneByTtl(spill, ttlMs);
  }
  function writeTombstoneSpill(key, tombs, ttlMs) {
    var env = readEnvelope(key), spill = {};
    Object.keys(tombs || {}).forEach(function (id) {
      var at = Number(tombs[id]) || 0;
      if (at > 0) spill[id] = at;
    });
    env.spill = pruneByTtl(spill, ttlMs);
    writeEnvelope(key, env);
    return env.spill;
  }
  function readPersisted(key) { return readEnvelope(key).items; }
  function readTombstones(key, ttlMs) { return tombstoneSet(readEnvelope(key), ttlMs); }
  /* 표식만 다시 쓰는 경로(재기억) — 값은 그대로 두고 봉투 하나만 갱신한다. */
  function writeTombstones(key, tombs, ttlMs) {
    var env = readEnvelope(key);
    splitTombstones(env, pruneByTtl(tombs, ttlMs), ttlMs);
    writeEnvelope(key, env);
    return env.drops;
  }
  function applyTombstones(key, store, ttlMs) {
    var tombs = readTombstones(key, ttlMs);
    Object.keys(tombs).forEach(function (id) {
      var k = taskIdKey(id), at = Number(tombs[id]) || 0;
      if (at > 0 && store[k] && store[k] <= at) delete store[k];
    });
    return store;
  }
  /* 다시 넣는 값의 시각 — 표식과 같은 밀리초에 지웠다 다시 넣어도 살아나게 늦춘다.
     표식은 목록과 밀려난 칸을 합쳐 읽으므로, 다시 넣는 키가 어느 쪽에 있든 함께 지운다. */
  function stampPastTombstones(key, id, at, ttlMs) {
    var k = taskIdKey(id), stamp = Number(at) || Date.now();
    var env = readEnvelope(key), tombs = tombstoneSet(env, ttlMs);
    var changed = false;
    /* 읽으면서 수명이 지난 표식이 사라졌으면 그 사실을 저장에 반영한다(아니면 쓰지 않는다). */
    Object.keys(env.drops).forEach(function (id) { if (!(id in tombs)) changed = true; });
    Object.keys(env.spill).forEach(function (id) { if (!(id in tombs)) changed = true; });
    if (tombs[k] && Number(tombs[k]) >= stamp) {
      stamp = Number(tombs[k]) + 1;
      delete tombs[k];
      changed = true;
    }
    if (changed) { splitTombstones(env, tombs, ttlMs); writeEnvelope(key, env); }
    return stamp;
  }
  /* 저장 직전 병합 — 저장소를 다시 읽어 키별로 더 늦은 시각을 남긴다(다중 탭 last-write-wins 방지).
     `drop` 은 이번에 지운 키다. 수명·개수 상한은 **합친 결과에서 한 번만** 적용하고,
     값·표식은 봉투 하나로 한 번만 쓴다. */
  function mergePersisted(key, store, drop, ttlMs, max) {
    var env = readEnvelope(key);
    var ttl = Number(ttlMs) || 0, cut = Date.now() - ttl, merged = {};
    function keep(id, at) {
      at = Number(at) || 0;
      var k = taskIdKey(id);
      if (at > 0 && at > (merged[k] || 0)) merged[k] = at;
    }
    Object.keys(env.items).forEach(function (id) { keep(id, env.items[id]); });
    Object.keys(store).forEach(function (id) { keep(id, store[id]); });
    /* 저장소에 남은 삭제 기억을 먼저 적용한다 — 다른 탭이 옛 값을 다시 써도 되살아나지 않는다. */
    var tombs = tombstoneSet(env, ttlMs);
    Object.keys(tombs).forEach(function (id) {
      var k = taskIdKey(id), at = Number(tombs[id]) || 0;
      if (at > 0 && merged[k] && merged[k] <= at) delete merged[k];
    });
    var now = Date.now();
    (drop || []).forEach(function (id) {
      var k = taskIdKey(id);
      delete merged[k];
      /* 이미 남은 삭제 시각은 미루지 않는다 — 같은 drop 목록을 반복해 넘겨도 기억이 연장되지 않게. */
      if (!(Number(tombs[k]) > 0)) tombs[k] = now;
    });
    if (ttl > 0) {
      Object.keys(merged).forEach(function (id) { if (!(merged[id] > cut)) delete merged[id]; });
    }
    if (max) {
      var keys = Object.keys(merged);
      if (keys.length > max) {
        keys.sort(function (a, b) { return merged[a] - merged[b]; });
        keys.slice(0, keys.length - max).forEach(function (id) { delete merged[id]; });
      }
    }
    env.items = merged;
    splitTombstones(env, tombs, ttlMs);
    writeEnvelope(key, env);
    /* 합친 결과를 메모리에도 반영 — 다른 탭이 남긴 최신 값을 이 탭도 알게 된다. */
    Object.keys(store).forEach(function (id) { delete store[id]; });
    Object.keys(merged).forEach(function (id) { store[id] = merged[id]; });
    return store;
  }
  function persistedMemory(key, opts) {
    var o = opts || {};
    var ttlMs = Number(o.ttlMs) || 0;
    var max = Number(o.max) || 0;
    var store = o.store || {};
    var dropped = [];   /* 이 세션에서 지운 키 — 병합이 다른 탭의 옛 값으로 되살리지 않게 */
    /* 지운 키 목록도 유한하다 (Round 39) — 오래된 것부터 버린다. 버린 키도 저장소 표식이
       남아 있어 다른 탭의 복활은 막힌다. */
    var DROP_MAX = 200;
    function noteDrop(k) {
      var pos = dropped.indexOf(k);
      if (pos >= 0) dropped.splice(pos, 1);
      dropped.push(k);
      if (dropped.length > DROP_MAX) dropped.splice(0, dropped.length - DROP_MAX);
    }
    function alive(at) { return !!at && Date.now() - at <= ttlMs; }
    /* 만료·과다 항목 정리 — 지웠으면 true(저장이 필요한 순간에만 쓴다). */
    function prune() {
      var changed = false;
      Object.keys(store).forEach(function (id) {
        if (!alive(Number(store[id]) || 0)) { delete store[id]; changed = true; }
      });
      if (max) {
        var keys = Object.keys(store);
        if (keys.length > max) {
          keys.sort(function (a, b) { return Number(store[a]) - Number(store[b]); });
          keys.slice(0, keys.length - max).forEach(function (id) { delete store[id]; changed = true; });
        }
      }
      return changed;
    }
    /* 저장소 복원 — 수명 안의 값만, 키는 `007`·`7` 을 같은 행으로 접어, 다른 탭의 삭제를 따른다. */
    function load() {
      var env = readEnvelope(key), cut = Date.now() - ttlMs, expired = 0;
      Object.keys(env.items).forEach(function (id) {
        var at = Number(env.items[id]) || 0;
        if (at > cut) store[taskIdKey(id)] = at;
        else expired += 1;
      });
      var tombs = tombstoneSet(env, ttlMs);
      Object.keys(tombs).forEach(function (id) {
        var k = taskIdKey(id);
        if (Number(tombs[id]) > 0 && store[k] && store[k] <= Number(tombs[id])) delete store[k];
      });
      /* 부팅 때 정리한 결과는 저장소에도 반영한다 — 저장 전까지 상한을 넘긴 채 두지 않는다.
         **만료된 값만 있던 봉투**도 여기서 지운다(예전에는 메모리에 안 올리고 저장소에는 만료값이
         영원히 남았다). 값·표식은 봉투 하나로 한 번만 쓴다. */
      if (prune() || expired) {
        env.items = store;
        splitTombstones(env, tombs, ttlMs);
        writeEnvelope(key, env);
      }
      return store;
    }
    function save(drop) {
      /* 이번에 지운 키만 병합의 drop 으로 넘긴다 — 세션 누적 목록을 매번 넘기면, 이미 만료된
         표식이 방금 지운 것처럼 다시 새 시각으로 찍혀 수명이 끝없이 연장된다(Round 42 회귀). */
      var fresh = (drop || []).map(function (id) { return taskIdKey(id); });
      fresh.forEach(noteDrop);
      /* 병합·만료·상한·표식 분할을 mergePersisted 한 번에서 적용하고 **한 번만** 쓴다. */
      mergePersisted(key, store, fresh, ttlMs, max);
      return store;
    }
    /* 다시 넣는 값 — 표식보다 늦은 시각을 써서 같은 밀리초에 지웠다 넣어도 살아난다. */
    function remember(id, at) {
      var k = taskIdKey(id);
      store[k] = stampPastTombstones(key, k, at, ttlMs);
      var pos = dropped.indexOf(k);
      if (pos >= 0) dropped.splice(pos, 1);
      return store[k];
    }
    /* 살아 있는 값의 시각, 만료면 지우고 0 — 화면은 그때부터 시트 상태를 그대로 믿는다. */
    function at(id) {
      var k = taskIdKey(id), stamp = k ? Number(store[k]) || 0 : 0;
      if (!stamp) return 0;
      if (!alive(stamp)) { delete store[k]; return 0; }
      return stamp;
    }
    return { store: store, load: load, save: save, remember: remember, at: at, prune: prune,
      /* 진단용 — 세션 삭제 목록이 상한 안에 있는지 테스트가 본다. */
      drops: function () { return dropped.slice(); } };
  }
  var cancelRequested = {};
  var cancelMemory = persistedMemory(CANCEL_KEY, { ttlMs: CANCEL_REQUEST_TTL_MS, store: cancelRequested });
  cancelMemory.load();
  function rememberCancelRequest(id) { cancelMemory.remember(id); }
  function saveCancelRequested(drop) { cancelMemory.save(drop); }
  /* 취소 요청 시각 — 15분이 지나면 지우고 0. 화면은 그때부터 시트 상태를 그대로 믿는다. */
  function cancelRequestAt(id) { return cancelMemory.at(id); }
  function isCancelRequested(t) { return !!(t && cancelRequestAt(t.Id)); }

  /* ── 취소 거절 규약 (Round 33 → 34 단일화) ─────────────────────────
     워커는 되돌리지 못한 취소를 `[CANCEL_REFUSED] …(상태: <실제 Status>)`로 답한다
     (`pickup_logic.cancel_reply()` 와 같은 표식). 화면은 이 표식을 **먼저** 읽고, 예전
     한국어 문구(`이미 시작|중단하지 못했`)는 옛 행·옛 워커를 위한 폴백으로만 읽는다.
     Round 33 까지는 이 판정이 뉴스 카드 안에만 있어, 일반 작업 카드는 거절을 읽은 뒤에도
     '취소' 버튼이 다시 나타나 같은 요청을 또 보냈다(누르면 또 거절되는 오조작).
     지금은 방·카드 종류와 무관하게 `reconcileCancelReplies()` 하나가 거절을 읽고,
     모든 카드가 `cancelRefusalAt()` 하나로 '중단 불가'를 판정한다. */
  var CANCEL_REFUSED_TOKEN = "[CANCEL_REFUSED]";
  var CANCEL_REFUSED_TOKEN_RE = /\[\s*CANCEL_REFUSED\s*\]/i;
  var CANCEL_REFUSED_LEGACY_RE = /이미 시작|중단하지 못했/;
  var CANCEL_NOT_FOUND_RE = /찾지 못했/;
  var CANCEL_ROW_RE = /^\[서브봇\]\s*TASK_CANCEL\s*#([0-9]+)/;
  /* 거절 기억과 '취소됨' 안내가 화면에 남는 시간 — 둘 다 워커 회신 한 번을 기억하는 값이라
     한 상수에서 나눠 쓴다(한쪽만 고쳐 두 기억의 수명이 갈리는 일을 막는다). */
  var CANCEL_STATE_TTL_MS = 10 * 60 * 1000;
  /* 거절 기억의 수명 — 거절은 '그 행은 이미 시작됐다'는 뜻이라 다시 취소될 수 없다. 취소 회신
     행(`TASK_CANCEL #<Id>`)이 5일 아카이브·목록 상한 밖으로 밀려나면 화면은 거절을 다시 배울
     기회가 없으므로, 목록 창보다 오래(24시간) 기억하고 저장소에도 남긴다(새로고침·재접속 뒤에도
     '중단 불가'가 유지된다). 무한히 쌓이지 않게 개수 상한을 둔다. */
  var CANCEL_REFUSED_TTL_MS = 24 * 60 * 60 * 1000;
  var CANCEL_REFUSED_MAX = 200;
  /* 워커가 '이미 시작된 작업'으로 거절한 행 — 취소 버튼이 영원히 돌아오지 않게 기억한다. */
  var cancelRefused = {};
  /* 거절 기억 저장 — 메모리 전용이던 Round 34 까지는 새로고침 한 번이면 사라졌다. */
  var CANCEL_REFUSED_KEY = "jabis-office-cancel-refused-v1";
  var cancelRefusedMemory = persistedMemory(CANCEL_REFUSED_KEY, {
    ttlMs: CANCEL_REFUSED_TTL_MS, max: CANCEL_REFUSED_MAX, store: cancelRefused
  });
  function saveCancelRefused() { cancelRefusedMemory.save(); }
  function pruneCancelRefused() { return cancelRefusedMemory.prune(); }
  function loadCancelRefused() { cancelRefusedMemory.load(); }
  loadCancelRefused();

  /* 취소 회신이 '거절'인가 — 구조적 표식을 먼저 보고, 없으면 옛 문구를 읽는다. */
  function cancelRefusedText(text) {
    var value = String(text == null ? "" : text);
    return CANCEL_REFUSED_TOKEN_RE.test(value) || CANCEL_REFUSED_LEGACY_RE.test(value);
  }
  /* 거절을 기억한 시각 — 수명이 지나면 지우고 0(다시 시트 상태를 믿는다). */
  function cancelRefusalAt(t) { return cancelRefusedMemory.at(t && t.Id); }
  /* 이 행에는 취소를 다시 보내지 않는다 — 이미 시작(running)했거나 워커가 거절했다.
     워커는 running 을 되돌리지 않으므로(Round 35) 뉴스·일반 카드 모두 running 을 막는다. */
  function cancelBlocked(t) {
    if (!t || t.local) return false;
    return statusKeyOf(t.Status) === "running" || !!cancelRefusalAt(t);
  }
  /* 워커의 취소 답(`[서브봇] TASK_CANCEL #<Id>` 행)을 방과 무관하게 한 번에 읽는다 —
     거절이면 '중단 불가'로 남기고 요청 기억을 버린다. 대상 행을 찾지 못했으면 요청 기억만
     버린다(그대로 두면 15분 동안 '취소 요청됨'이 돈다). */
  function reconcileCancelReplies() {
    tasks.forEach(function (t) {
      var m = CANCEL_ROW_RE.exec(cellText(t && t.Task));
      if (!m) return;
      var status = statusKeyOf(t.Status);
      if (status !== "done" && status !== "failed") return;
      var text = [taskReplyText(t), taskResultText(t)].join(" ");
      /* 회신의 Id 는 워커가 숫자로 접어 보낸다(`#007` → `#7`) — 화면 기억도 같은 키로 찾는다. */
      var id = taskIdKey(m[1]);
      if (cancelRefusedText(text)) {
        if (cancelRequested[id]) { delete cancelRequested[id]; saveCancelRequested([id]); }
        if (!cancelRefused[id]) { cancelRefused[id] = Date.now(); saveCancelRefused(); }
      } else if (CANCEL_NOT_FOUND_RE.test(text) && cancelRequested[id]) {
        delete cancelRequested[id];
        saveCancelRequested([id]);
      }
    });
    if (pruneCancelRefused()) saveCancelRefused();
  }

  /* 취소 가능 작업 판정 — 작업함 행·대화 피드·취소 요청이 같은 조건을 쓰게 한 곳에 둔다.
     pending 이면 "pending", running 이면 "running", 끝난 작업은 빈 값을 돌려준다. */
  function taskOpenState(t) {
    var status = statusKeyOf(t && t.Status);
    return status === "pending" || status === "running" ? status : "";
  }

  var tasks = [];
  var tasksLoaded = false;
  var tasksAt = 0;        /* 마지막 성공 시각 — 화면에는 이 시각만 '갱신'으로 표시한다 */
  var tasksFail = 0;      /* 연속 실패 횟수 — 2회부터 '연결 지연'으로 알린다 */
  /* 작업함 읽기 경로 (M3) — "" 모름 · "post" 본문 · "query" 쿼리.
     비밀번호를 URL에 싣지 않는 POST 읽기를 Apps Script가 지원하는지 목록 응답의
     read_via 표시로 확인한다. 표시가 없으면 예전 GET ?pw= 경로를 그대로 쓴다. */
  var tasksReadMode = "";
  /* 읽기 경로를 이번 탭에 기억해 새로고침해도 본문 POST를 먼저 쓴다(M-1). */
  var TASKS_READ_KEY = "jabis-office-tasks-read-v1";
  try {
    var savedReadMode = sessionStorage.getItem(TASKS_READ_KEY);
    if (savedReadMode === "post" || savedReadMode === "query") tasksReadMode = savedReadMode;
  } catch (e) {}
  function saveTasksReadMode() {
    try { sessionStorage.setItem(TASKS_READ_KEY, tasksReadMode); } catch (e) {}
  }
  /* 요청 순번 — 동시에 또는 역순으로 도착한 옛 응답이 새 결과를 덮어쓰지 않게 한다(M-5).
     tasksLoading은 지금 읽기가 떠 있는지 알려 화면이 '불러오는 중'을 구분한다. */
  var tasksLoading = false;
  var tasksSeq = 0;
  var tasksKeyMissing = false;   /* 현황 키(status_key)가 없어 작업함을 열 수 없을 때 */
  var seenTaskState = {};
  /* 완료 토스트는 브라우저당 한 번만 — 시트 목록이 done↔pending 으로 흔들리거나
     같은 Id 행이 겹치면 예전 완료를 새 완료로 오인해 같은 토스트가 반복된다.
     seenTaskState 는 이 페이지 안에서만 기억하므로 새로고침·오래된 스냅샷에는
     속수무책이다. localStorage 에 완료 지문을 남겨 같은 완료에는 다시 알리지 않는다.
     지문은 Id~생성시각~수정시각: 워커가 진짜 다시 완료하면 수정시각이 바뀌어 다시 알린다. */
  var DONE_TOAST_KEY = "jabis-office-done-toast-v1";
  var DONE_TOAST_MAX = 200;
  var doneToasted = {};
  try { doneToasted = JSON.parse(localStorage.getItem(DONE_TOAST_KEY) || "{}") || {}; } catch (e) { doneToasted = {}; }
  function doneToastKey(t) {
    return String((t && t.Id) || "") + "~" + String((t && t.CreatedAt) || "") + "~" + String((t && t.UpdatedAt) || "");
  }
  function doneToastedSave() {
    try {
      var keys = Object.keys(doneToasted);
      if (keys.length > DONE_TOAST_MAX) keys.slice(0, keys.length - DONE_TOAST_MAX).forEach(function (k) { delete doneToasted[k]; });
      localStorage.setItem(DONE_TOAST_KEY, JSON.stringify(doneToasted));
    } catch (e) {}
  }
  /* 이미 알린 완료면 true — 부를 때마다 그 완료를 알림済으로 기록한다. */
  function doneToastAlready(t) {
    var key = doneToastKey(t);
    if (doneToasted[key]) return true;
    doneToasted[key] = 1;
    doneToastedSave();
    return false;
  }
  var taskFilter = "all";   /* all | jarvis | uwon — 작업함 패널 필터 */
  var gcFilter = "all";     /* all | jarvis | uwon | done — 피클 대화 화면 작업함 보드 필터 */
  var gcOwner = "jarvis";   /* jarvis | servant | uwon | relay — 지금 방의 담당(입력 접두사) */
  /* 💬 피클 대화의 5개 전용 방 — ①자비스 ②우현 ③서브봇 ④릴레이 채팅방 ⑤옵시디언 검색방.
     방마다 피드·입력창이 분리되고, 방을 바꾸면 해당 방 기록만 보인다. */
  var gcTab = "chat";       /* chat(자비스) | uwon | servant | agents(릴레이) | obsidian */
  var gcAgentScope = "relay";   /* relay | all — 에이전트 채팅방에 보일 작업 범위 */
  var relayPending = [];        /* 시트에 반영되기 전까지 보여 주는 릴레이 말풍선 */
  var pendingChat = [];     /* 전송 직후 시트 반영 전까지 보여 주는 말풍선 */
  /* 대화 비우기 시각 — 이보다 이전 지시·답변은 피드에서 감춘다(작업함 보드에는 그대로 남는다) */
  var gcClearedAt = 0;
  try { gcClearedAt = Number(localStorage.getItem("jabis-office-gc-cleared-v1")) || 0; } catch (e) { gcClearedAt = 0; }

  /* 지시 대상: 기본은 자비스. 우현피클을 고르면 Task 앞에 [우현피클] 을 붙여 보낸다.
     자비스 워커는 이 접두사(또는 시트 I열 담당자)가 붙은 행을 건너뛰고, 우현피클이 처리한다. */
  var taskOwner = "jarvis";
  try {
    var savedOwner = localStorage.getItem(TASK_OWNER_KEY);
    if (savedOwner === "uwon" || savedOwner === "jarvis" || savedOwner === "servant" || savedOwner === "relay" || savedOwner === "muse") taskOwner = savedOwner;
  } catch (e) {}

  /* 지시 종류 — 시트 I열(Assignee)은 웹앱 GET에 오지 않으므로 Task 접두사로 담당 방을 가른다.
     jarvis | servant(🕵️ 서브봇) | uwon(🩷 우현피클) | relay(🔄 3대장 릴레이) */
  /* Room 열이 1차 기준 — `relay`(릴레이 채팅방)·`news-analysis`(뉴스 기간별 분석)는
     Task 접두사와 무관하게 그 방 작업이다. 나머지는 기존 접두사 규칙을 그대로 쓴다. */
  /* 시트 칸 값 정리 — 복사·붙여넣기로 섞이는 폭 없는 문자(U+200B~U+200D·U+FEFF)와 앞뒤
     공백을 지운다. `서브봇\u200b`·` relay ` 을 다른 담당/방으로 읽어 바통을 놓치지 않게. */
  function cellText(v) {
    return scalarCell(v).replace(/[\u200b-\u200d\ufeff]/g, "").trim();
  }

  /* ── 상태 문자열 정본 (Round 36 레드팀) ─────────────────────────────
     시트에 `진행중`·`Running`·`ＩＮ ＰＲＯＧＲＥＳＳ` 처럼 사람이 적은 표기가 오면 예전
     화면은 `running` 만 '중단 불가'로 읽어, 워커가 거절할 행에 취소 버튼을 다시 만들었다.
     NFKC 로 전각을 접고 공백·구두점을 지운 뒤 소문자로 별칭표에 접는다. 모르는 값은 **접은
     키 그대로** 남긴다 — 예전의 `trim()` 은 엔진마다 지우는 문자가 달라(파이썬만
     `\u0085`·`\u001c-\u001f` 를 공백으로 봤다) 같은 Status 가 화면과 워커에서 갈렸다(Round 39).
     알려지지 않은 값도 pending 으로 오인하지 않는다.
     Round 38 — 표는 손으로 적지 않는다. 정본은 `scripts/status-aliases.mjs` 하나이고
     이 블록은 `scripts/status-aliases-sync.mjs` 가 그 정본에서 찍어 낸다. 워커
     (`pickup_logic.py`)도 같은 정본에서 찍으므로 두 표가 갈리면 테스트가 실패한다.
     Round 39 — 제거 정규식(`STATUS_KEY_STRIP_RE`)도 같은 블록이 정본에서 찍는다. 두 엔진의
     `\s` 는 같은 집합이 아니어서(파이썬만 `\u0085`·`\u001c-\u001f` 를 공백으로 본다) 정본은
     코드포인트를 직접 적는다 — 같은 Status 가 화면과 워커에서 다른 키가 되지 않는다. */
  /* @generated:status-aliases — 정본 scripts/status-aliases.mjs (scripts/status-aliases-sync.mjs 로 갱신) */
  var STATUS_ALIAS_GROUPS = {
    running: ["running", "inprogress", "processing", "executing", "started", "working", "진행중", "진행", "실행중", "처리중", "작업중", "시작됨"],
    done: ["done", "completed", "complete", "finished", "success", "succeeded", "완료", "완료됨", "끝남", "성공"],
    failed: ["failed", "fail", "error", "실패", "실패함", "오류"],
    canceled: ["canceled", "cancelled", "취소", "취소됨"],
    pending: ["pending"],
  };
  /* 제거 규칙도 정본에서 찍는다 — statusKeyOf 가 이 정규식 하나를 쓴다. */
  var STATUS_KEY_STRIP_RE = /[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u200b-\u200d\u2028\u2029\u202f\u205f\u3000\ufeff_.\u00b7-]+/g;
  /* @end:status-aliases */
  var STATUS_ALIAS = (function () {
    var map = {};
    Object.keys(STATUS_ALIAS_GROUPS).forEach(function (key) {
      STATUS_ALIAS_GROUPS[key].forEach(function (alias) { map[alias] = key; });
    });
    return map;
  })();
  function statusKeyOf(value) {
    if (value && typeof value === "object") return "";   /* 객체·배열은 상태가 아니다 */
    var s = String(value == null ? "" : value);
    try { s = s.normalize("NFKC"); } catch (e) {}
    var key = s.replace(STATUS_KEY_STRIP_RE, "").toLowerCase();
    return STATUS_ALIAS[key] || key;
  }

  function taskKind(t) {
    var room = cellText(t && t.Room);
    if (room === RELAY_ROOM) return "relay";
    if (room === OBSIDIAN_ROOM) return "obsidian";
    if (room === "news-analysis") return "news";
    var s = cellText(t && t.Task);
    if (s.indexOf("[릴레이") === 0) return "relay";
    if (s.indexOf(SERVANT_TAG) === 0) return "servant";
    if (s.indexOf(PARTNER_TAG) === 0) return "uwon";
    /* 시트 I열(Assignee)이 응답에 실려 오면 접두사 없는 행의 담당을 그 값으로 읽는다.
       지금 Apps Script 목록은 아직 A~H 만 돌려주므로(값이 없으면) 아래는 그대로 자비스다.
       값을 읽는 워커(pickup_logic)와 화면이 같은 담당을 보게 하는 보완 — 우현·서브봇 행을
       '자비스 작업'으로 잘못 분류해 필터에서 숨기지 않는다. */
    var a = cellText(t && t.Assignee);
    if (a === "서브봇") return "servant";
    if (a === "우현피클") return "uwon";
    return "jarvis";
  }
  function isPartnerTask(t) { return taskKind(t) === "uwon"; }
  function isServantTask(t) { return taskKind(t) === "servant"; }
  function isRelayTask(t) { return taskKind(t) === "relay"; }

  /* Reply/Result 에 쌓인 `[n단계 …]` 머리말 중 가장 높은 단계(0 = 없음).
     웹앱의 목록 응답에는 I열(Assignee)이 오지 않으므로(Apps Script `readAll_` 은 A~H 만 읽는다),
     접두사에 단계를 빠뜨린 행은 담당 대신 이 머리말로 바통 위치를 보정한다. */
  /* 줄 머리에 온 머리말만 읽는다 — 본문 속 인용('1단계에서 확인했듯이')이나
     여러 줄에 걸친 문장을 단계 기록으로 오해하지 않기 위해서다. */
  function relayMarkedStage(t) {
    var raw = [taskReplyText(t), taskResultText(t)].filter(Boolean).join("\n");
    if (!raw) return 0;
    var re = /(?:^|\n)[ \t]*\[[ \t]*([1-4])[ \t]*단계[^\]\n]{0,80}\]/g, m, top = 0;
    while ((m = re.exec(raw))) {
      var n = Number(m[1]);
      if (n > top) top = n;
    }
    return top;
  }

  /* 릴레이 단계 — 이 함수 하나가 정본이다(화면·워커·모달 모두 여기서 읽는다).
     1 우현봇 → 2 자비스 → 3 서브봇 → 4 자비스. 판정 순서:
       ① Task 접두사(첫 `]`까지, 최대 80자)의 `[릴레이 n단계…]`·`[n단계 …]` 표기
       ② 옛 3단계 행(Room≠relay)의 옛 표기 — `[릴레이]`·`[서브봇]`·`[우현피클]` 접두사와
          담당(Assignee)은 그 흐름의 번호(1 서브봇 → 2 우현 → 3 자비스)로 읽는다
       ③ Reply/Result 의 `[n단계 …]` 머리말로 계산한 **다음 진행 단계**
          (`done` 이면 마지막 단계 — 옛 3단계 행은 3단계 완료)
       ④ 현재 담당(Assignee) — 시트를 직접 읽는 경로에서만 오는 호환값
       ⑤ 1단계(우현 프롬프트 변환)
     본문(주제)에 우연히 들어간 '릴레이 4단계' 같은 말은 접두사가 아니므로 단계로 읽지 않는다.
     예전에는 개편 행(relayStage)과 옛 행(relayStageOf)이 서로 다른 함수로 판정해,
     같은 행이 부르는 곳에 따라 다른 단계로 보일 수 있었다. */
  function relayStage(t) {
    var s = cellText(t && t.Task);
    var close = s.indexOf("]");
    var head = s.slice(0, close >= 0 ? Math.min(close + 1, 80) : 80);
    var m = head.match(/^\[\s*(?:릴레이\s*)?([1-4])\s*단계/);
    if (m) return Number(m[1]);
    var last = relayStepsFor(t).length; /* 4단계 개편 / 옛 3단계 */
    var done = cellText(t && t.Status).toLowerCase() === "done";
    var a = cellText(t && t.Assignee);
    /* ② 옛 3단계 행 — 방이 relay 로 정해져 있지 않은(그러나 방 값은 있는) 행.
       방 값이 아예 없는 옛 행은 지금처럼 개편 번호로 읽는다(화면 계약 유지). */
    var room = cellText(t && t.Room);
    if (room && room !== RELAY_ROOM) {
      var legacyMark = s.match(/\[\s*([1-4])\s*단계/);
      if (legacyMark) return Number(legacyMark[1]);
      if (s.indexOf(PARTNER_TAG) === 0) return 2;
      if (s.indexOf(SERVANT_TAG) === 0) return 1;
      if (a === "우현피클") return 2;
      if (a === "자비스") return 3;
    }
    var marked = relayMarkedStage(t);
    var fromMarks = marked ? (done ? last : Math.min(marked + 1, last)) : 0;
    if (a === "자비스") return fromMarks >= 3 ? fromMarks : done ? 4 : 2;
    if (a === "서브봇") return 3;
    if (a === "우현피클") return 1;
    if (fromMarks) return fromMarks;
    return 1;
  }
  /* 개편 전 3단계 행 — Room 이 relay 가 아니면서 릴레이 표기가 있는 행(옛 접두사·Reply 기록). */
  function isLegacyRelay(t) {
    if (cellText(t && t.Room) === RELAY_ROOM) return false;
    return hasRelayMark(t) || /^\[릴레이/.test(cellText(t && t.Task));
  }
  function relayStepsFor(t) { return isLegacyRelay(t) ? LEGACY_RELAY_STEPS : RELAY_STEPS; }
  function relayStepsDone(t) { return relayStepsFor(t).length; }

  /* 방 탭 → 담당·이름·설명. key 는 작업함 Task 접두사/필터에 쓰는 담당 키다. */
  var GC_ROOM_META = {
    chat: { key: "jarvis", emoji: "🤖", name: "자비스", desc: "1:1 · 개인 비서에게 맡기고 답변을 받습니다", chipLabel: "🤖 자비스" },
    uwon: { key: "uwon", emoji: "🩷", name: "우현", desc: "1:1 · 우현피클에게 맡깁니다(자비스는 처리하지 않아요)", chipLabel: "🩷 우현" },
    servant: { key: "servant", emoji: "🕵️", name: "서브봇", desc: "1:1 · 서브폰 피클이 조사·탐색을 맡습니다", chipLabel: "🕵️ 서브봇" },
    agents: { key: "relay", emoji: "🔄", name: "릴레이 채팅방", desc: "우현 프롬프트 → 자비스 초안 → 서브봇 팩트체크·실전팁 → 자비스 최종", chipLabel: "🔄 릴레이" },
    obsidian: { key: "", emoji: "📚", name: "옵시디언 검색방", desc: "볼트 노트에서 바로 찾는 초고속 검색", chipLabel: "📚 옵시디언" }
  };
  var GC_TAB_ORDER = ["chat", "uwon", "servant", "agents", "obsidian"];
  /* 마지막으로 보던 방을 기억한다 — 새로고침해도 자던 방으로 돌아온다. */
  try {
    var savedGcRoom = localStorage.getItem("jabis-office-gc-room-v1");
    if (savedGcRoom && GC_TAB_ORDER.indexOf(savedGcRoom) >= 0) {
      gcTab = savedGcRoom;
      if (GC_ROOM_META[gcTab].key) gcOwner = GC_ROOM_META[gcTab].key;
    }
  } catch (e) {}

  var OWNER_META = {
    jarvis: { label: "🤖 자비스", name: "자비스", emoji: "🤖", color: "#7fd4ff" },
    servant: { label: "🕵️ 서브봇", name: "서브봇", emoji: "🕵️", color: "#b8e986" },
    uwon: { label: "🩷 우현피클", name: "우현피클", emoji: "🩷", color: "#e88db7" },
    relay: { label: "🔄 릴레이", name: "릴레이", emoji: "🔄", color: "#f0c674" },
    muse: { label: "🤖 메타 뮤즈", name: "메타 뮤즈", emoji: "🤖", color: "#a78bfa" },
    news: { label: "📰 뉴스 분석", name: "뉴스 분석", emoji: "📰", color: "#8fd3c7" },
    obsidian: { label: "📚 옵시디언", name: "옵시디언", emoji: "📚", color: "#9fc4e8" }
  };

  /* 지금 이 지시를 들고 있는 담당 — 릴레이면 단계에 따라 1→우현피클, 2·4→자비스, 3→서브봇 */
  function taskOwnerKey(t) {
    var k = taskKind(t);
    if (k !== "relay") return k;
    var steps = relayStepsFor(t), st = relayStage(t);
    if (isLegacyRelay(t)) return st === 1 ? "servant" : st === 2 ? "uwon" : "jarvis";
    if (st === 1) return "uwon";
    if (st === 3) return "servant";
    return "jarvis";
  }
  function taskOwnerMeta(t) {
    if (isRelayTask(t)) {
      var st = relayStage(t);
      var stage = OWNER_META[taskOwnerKey(t)];
      var steps = relayStepsFor(t);
      return { label: "🔄 " + st + "단계 " + stage.name, name: "릴레이 " + st + "/" + steps.length + "단계 · " + stage.name, emoji: "🔄", color: "#f0c674" };
    }
    return OWNER_META[taskKind(t)] || OWNER_META.jarvis;
  }

  /* 화면에 보이는 지시 제목 — 정본은 이 함수 하나다.
     담당·단계 접두사(`[릴레이 2단계: …]`, `[2단계]`, `[서브봇]`, `[옵시디언 검색]`)를
     겹쳐 있어도 모두 걷어 내고, 남는 말이 없으면 emptyLabel(기본 "지시")을 쓴다.
     예전에는 릴레이 방이 relayDisplayTitle 로 한 번 더 판정해, 같은 행의 제목이
     부르는 곳에 따라 "지시"/"릴레이 지시"로 갈릴 수 있었다. */
  function taskTitle(t, emptyLabel) {
    var s = String((t && t.Task) || "");
    s = s.replace(/^(?:\s*\[(?:우현피클|서브봇|자비스|옵시디언 검색|릴레이[^\]]*|[1-4]\s*단계[^\]]*)\]\s*)+/, "");
    return s.trim() || emptyLabel || "지시";
  }

  function ownerBadgeHTML(kind) {
    var m = OWNER_META[kind] || OWNER_META.uwon;
    return '<span class="tr-owner tr-owner-' + esc(kind || "uwon") + '">' + m.label + '</span>';
  }

  function filteredTasks() {
    if (taskFilter === "uwon") return tasks.filter(isPartnerTask);
    if (taskFilter === "servant") return tasks.filter(isServantTask);
    if (taskFilter === "relay") return tasks.filter(isRelayTask);
    if (taskFilter === "jarvis") return tasks.filter(function (t) { return taskKind(t) === "jarvis"; });
    return tasks;
  }

  var ROOM_LABEL = { ceo: "대표실" };

  function roomName(id) { return ROOM_LABEL[id] || (MAP[id] ? MAP[id].name : id || "대표실"); }

  function statusLabel(s) {
    if (s === "pending") return "대기";
    if (s === "running") return "처리 중";
    if (s === "done") return "완료";
    if (s === "failed") return "실패";
    if (s === "canceled" || s === "cancelled") return "취소됨";
    return s || "—";
  }

  /* 시트 값은 "2026-11-30 13:48:14" 또는 Date 문자열일 수 있어 둘 다 받아 준다 */
  function fmtTaskTime(v, withDate) {
    var s = String(v || "");
    var m = s.match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
    var d = null;
    if (m) d = { y: m[1], mo: m[2], da: m[3], h: m[4], mi: m[5] };
    else {
      var dt = new Date(s);
      if (!isNaN(dt.getTime())) {
        var k = new Date(dt.getTime() + 9 * 3600 * 1000);
        d = {
          y: String(k.getUTCFullYear()),
          mo: pad2(k.getUTCMonth() + 1),
          da: pad2(k.getUTCDate()),
          h: pad2(k.getUTCHours()),
          mi: pad2(k.getUTCMinutes())
        };
      }
    }
    if (!d) return s ? s.slice(0, 16) : "—";
    return withDate ? d.mo + "/" + d.da + " " + d.h + ":" + d.mi : d.h + ":" + d.mi;
  }

  function tasksIn(roomId) {
    return tasks.filter(function (t) { return !roomId || t.Room === roomId; });
  }

  function activeTaskIn(roomId) {
    for (var i = 0; i < tasks.length; i++) {
      var t = tasks[i];
      if (t.Room === roomId && (t.Status === "pending" || t.Status === "running")) return t;
    }
    return null;
  }

  /* 현황 복호화 키(작업함 비밀번호)가 이번 탭에 있는지. Google 세션 표시값은 키가 아니다. */
  function tasksHaveKey() {
    var key = getTaskPass();
    return !!key && key !== "google-session";
  }

  /* 목록 응답의 행을 화면이 믿을 수 있는 모양으로 세운다 — 객체가 아닌 행( null·문자열·배열 )이나
     Id 가 빈 행은 버린다(누르면 어느 행인지 알 수 없어 남의 행이 열린다). 칸 값은 cellText 로
     폭 없는 문자·앞뒤 공백을 지우고, Status 는 소문자로 맞춘다. */
  function scalarCell(v) {
    if (typeof v === "string") return v;
    if (typeof v === "number" && isFinite(v)) return String(v);
    return ""; /* 객체·배열·불리언은 빈 값 — `[object Object]` 가 화면에 새지 않게 */
  }

  function cleanTaskRow(t) {
    if (!t || typeof t !== "object" || Array.isArray(t)) return null;
    var id = scalarCell(t.Id).trim();
    if (!id) return null;
    var row = {
      Id: id,
      Task: scalarCell(t.Task),
      Room: cellText(t.Room),
      Status: statusKeyOf(cellText(t.Status)),
      CreatedAt: scalarCell(t.CreatedAt),
      UpdatedAt: scalarCell(t.UpdatedAt),
      Assignee: cellText(t.Assignee)
    };
    /* 답변·결과물은 시트가 쓰는 이름이 여러 가지다(Reply/Answer/Output…). 한 곳의 목록만 읽어
       다른 이름으로 와도 본문이 사라지지 않게 한다(2026-12 round22 단일화 규칙). */
    TASK_REPLY_FIELDS.concat(TASK_RESULT_FIELDS).forEach(function (key) {
      var value = scalarCell(t[key]);
      if (value) row[key] = value;
    });
    return row;
  }

  /* 행 고유 키 — 시트를 복사·붙여넣기 해 Id 가 겹쳐도, 버튼이 가리키는 행을 하나로 고정한다.
     Id 만으로 찾으면 목록의 첫 행이 열려 사용자가 누른 행과 다른 내용이 보인다.
     앞의 위치(index)가 키를 유일하게 만들고, Id·CreatedAt 은 화면에서 읽을 때 알아보기 위한 표시다. */
  function taskRowKey(t, i) {
    return String(i) + "~" + String((t && t.Id) || "") + "~" + String((t && t.CreatedAt) || "");
  }

  /* 뉴스 기간 요청 기억 정리 — 시트가 취소를 반영하면 로컬 '요청 중'(3분) 기억을 버린다.
     그것을 남겨 두면 취소된 행이 이미 canceled 인데도 화면은 '분석 대기'를 3분 더 보여 주고
     같은 기간 재접수도 막아, 사용자가 취소가 안 된 줄 알고 다시 누르게 된다. */
  function reconcileNewsRequests() {
    var now = Date.now();
    tasks.forEach(function (t) {
      if (taskKind(t) !== "news") return;
      var key = newsTaskPeriod(t);
      if (!key) return;
      if (t.Status === "canceled" && isCancelRequested(t)) {
        delete newsRequested[key];
        newsCancelled[key] = { at: now, id: t.Id };
        /* 취소가 시트에 반영됐다 — '취소 요청됨' 기다림도 끝낸다(반영된 취소를 15분 더
           기다리는 배지를 남기지 않게). */
        delete cancelRequested[taskIdKey(t.Id)];
        saveCancelRequested([t.Id]);
      } else if (t.Status === "pending" || t.Status === "running") {
        /* 같은 기간 새 요청이 살아 있으면 옛 '취소됨' 안내는 지운다. */
        delete newsCancelled[key];
      }
    });
    Object.keys(newsCancelled).forEach(function (key) { newsCancelledNotice(key); });
  }

  /* 목록 응답을 화면 상태에 반영한다 — GET·POST 어느 경로로 받아도 같은 처리를 쓴다. */
  function applyTasksPayload(payload, done, seq) {
    if (seq != null && seq !== tasksSeq) { if (done) done(false, "stale"); return; }
    tasksLoading = false;
    var incoming = Array.isArray(payload.tasks) ? payload.tasks : [];
    tasks = incoming.map(cleanTaskRow).filter(Boolean);
    tasks.forEach(function (t, i) { t.__k = taskRowKey(t, i); });
    tasksLoaded = true;
    tasksFail = 0;
    tasksAt = Date.now();
    tasksKeyMissing = false;
    var next = {};
    var finishedNews = [];
    tasks.forEach(function (t) {
      next[t.Id] = t.Status;
      var prev = seenTaskState[t.Id];
      /* 뉴스 분석 행이 끝났으면 결과 파일을 스스로 다시 읽는다 — 서버 state 파일은 워커가
         행을 닫은 뒤에 올라올 수 있어 몇 차례 확인한다(아래 scheduleNewsResultSync). */
      if (prev && prev !== t.Status && t.Status === "done" && taskKind(t) === "news") {
        var donePeriod = newsTaskPeriod(t);
        /* 이 기간의 로컬 '접수 중'(3분) 기억은 이제 낡았다 — 남겨 두면 방금 끝난 분석 위에
           '새 분석 대기'가 허깨비로 붙는다. */
        if (donePeriod) { delete newsRequested[donePeriod]; delete newsCancelled[donePeriod]; }
        if (donePeriod && finishedNews.indexOf(donePeriod) < 0) finishedNews.push(donePeriod);
      }
      if (prev && prev !== t.Status && t.Status === "done" && !doneToastAlready(t)) {
        var doneMeta = taskOwnerMeta(t);
        var donePrefix = taskKind(t) === "jarvis" ? "작업함 완료 · " : doneMeta.label + " 완료 · ";
        addLive(donePrefix + taskTitle(t), "done");
        /* TASK_CANCEL 행은 내부 제어 행이다 — 완료돼도 "답변 도착" 팝업이 아니다.
           취소 요청 때는 이미 "🛑 취소 요청을 접수했어요" 토스트가 나가고, 완료 여부는
           reconcileCancelReplies 가 조용히 처리한다. 같은 대상(#2)을 여러 번 눌러 생긴
           여러 TASK_CANCEL 행이 차례로 완료될 때마다 같은 팝업이 반복되는 것을 막는다
           (사용자 제보: "서브봇 답변 도착 · TASK_CANCEL #2" 팝업이 계속 뜸 — gc161의
           Id~생성~수정시각 지문은 행마다 Id가 달라 막지 못한다). */
        if (!CANCEL_ROW_RE.test(cellText(t && t.Task))) {
          var doneToast = taskKind(t) === "jarvis" ? "작업 완료 · " : doneMeta.label + " 답변 도착 · ";
          pushToast(doneToast + taskTitle(t));
        }
      }
    });
    seenTaskState = next;
    reconcileCancelReplies();
    reconcileNewsRequests();
    reconcileRelayPending();
    reconcilePendingChat();
    reconcileObsPending();
    paintTasks();
    /* 경품 '일정 등록' 버튼은 작업함 행도 본다 — 작업함이 늦게 도착하면 지금 막아야 한다(Round 44). */
    if (typeof paintSsalPrizes === "function") paintSsalPrizes();
    if (finishedNews.length) scheduleNewsResultSync(finishedNews);
    if (done) done(true, payload);
  }

  function tasksFailed(done, payload, seq) {
    if (seq != null && seq !== tasksSeq) { if (done) done(false, "stale"); return; }
    tasksLoading = false;
    /* 실패해도 화면은 조용히 옛 시각을 유지한다. 연속 실패는 따로 세어 2회부터 알린다. */
    tasksFail++;
    paintTasks();
    if (done) done(false, payload);
  }

  /* 예전 계약: 읽기는 GET 쿼리(?pw=). 스크립트가 POST 읽기를 지원하면 read_via로 알려 준다. */
  function readTasksViaQuery(done) {
    var seq = tasksSeq;
    fetchTasksJson(TASKS_API + "?limit=" + TASK_LIMIT + "&pw=" + encodeURIComponent(getTaskPass()) + "&t=" + Date.now(), null, function (ok, payload) {
      if (ok && payload && payload.ok === true && Array.isArray(payload.tasks)) {
        if (payload.read_via === "post" && tasksReadMode !== "query") { tasksReadMode = "post"; saveTasksReadMode(); }
        applyTasksPayload(payload, done, seq);
        return;
      }
      tasksFailed(done, payload, seq);
    });
  }

  /* 새 계약: 읽기도 POST 본문 — 비밀번호가 URL·Referer·액세스 로그에 남지 않는다 (M3). */
  function readTasksViaPost(done) {
    var seq = tasksSeq;
    fetchTasksJson(TASKS_API, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "list", limit: TASK_LIMIT, pw: getTaskPass(), t: Date.now() })
    }, function (ok, payload) {
      if (ok && payload && payload.ok === true && Array.isArray(payload.tasks)) {
        applyTasksPayload(payload, done, seq);
        return;
      }
      /* 네트워크 끊김·시간 초과·쿼터(429)는 'POST 미지원'의 증거가 아니다. 이때 GET ?pw= 로 내려가면
         잠깐 끊긴 것 때문에 비밀번호가 URL·Referer·액세스 로그에 남는다. 다시 POST 로 시도한다. */
      if (payload === "network" || payload === "timeout" || payload === "throttled") {
        tasksFailed(done, payload, seq);
        return;
      }
      /* 스크립트가 아직 POST 읽기를 모르면 이번 세션은 쿼리 경로로 돌아간다(호환). */
      tasksReadMode = "query";
      saveTasksReadMode();
      readTasksViaQuery(done);
    });
  }

  /* CORS fetch로 읽는다 — 응답 상태를 직접 확인해 오류를 구분한다 */
  function loadTasks(done) {
    if (!TASKS_API) { if (done) done(false); return; }
    if (!tasksHaveKey()) {
      /* 현황 키가 없으면 작업함은 조용히 unauthorized가 된다 — 화면에 이유를 남긴다 (M3). */
      tasksKeyMissing = true;
      paintTasks();
      if (done) done(false, "no-key");
      return;
    }
    tasksKeyMissing = false;
    tasksSeq++;
    tasksLoading = true;
    if (tasksReadMode === "post") readTasksViaPost(done);
    else readTasksViaQuery(done);
    /* 🤖 메타 뮤즈 답장도 같은 25초 주기로 확인한다(시트 작업함 흐름과 별개). */
    pollMuseChatReplies();
  }

  /* 지시를 하나 보내는 문 — 빈 입력·공백만 입력은 보내지 않고, 같은 내용의 연타(더블 클릭·
     중복 탭)는 1.5초 안에서 한 번만 보낸다. 시트 POST 는 멱등이 아니라 연타가 곧 중복 행이다. */
  var TASK_SEND_GUARD_MS = 1500;
  var taskSendLog = {};
  function taskSendKey(text, roomId) {
    return String(roomId || "ceo") + "\u0000" + String(text || "").replace(/\s+/g, " ").trim();
  }
  function taskSendBlocked(text, roomId, now) {
    var at = taskSendLog[taskSendKey(text, roomId)];
    return !!at && (now || Date.now()) - at < TASK_SEND_GUARD_MS;
  }
  function taskSendMark(text, roomId, now) {
    var t = now || Date.now();
    taskSendLog[taskSendKey(text, roomId)] = t;
    var keys = Object.keys(taskSendLog);
    if (keys.length > 40) {
      for (var i = 0; i < keys.length; i++) {
        if (t - taskSendLog[keys[i]] > 60000) delete taskSendLog[keys[i]];
      }
    }
  }

  /* 쓰기는 simple Content-Type CORS POST로 보내고 JSON 응답의 ok 여부를 검증한다 */
  function postTask(text, roomId, done) {
    if (!TASKS_API) { if (done) done(false); return; }
    var payload = String(text == null ? "" : text);
    if (!payload.trim()) { if (done) done(false, "empty"); return; }
    var room = roomId || "ceo";
    var now = Date.now();
    if (taskSendBlocked(payload, room, now)) { if (done) done(false, "duplicate"); return; }
    taskSendMark(payload, room, now);
    var body = JSON.stringify({ task: payload, room: room, pw: getTaskPass() });
    fetchTasksJson(TASKS_API, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: body
    }, function (ok, res) {
      taskSendMark(payload, room, Date.now());
      if (done) done(!!(ok && res && res.ok === true), res);
    });
  }

  function taskLogs(roomId) {
    var out = [];
    tasksIn(roomId).slice(0, 4).forEach(function (t) {
      var when = fmtTaskTime(t.UpdatedAt || t.CreatedAt);
      var meta = taskOwnerMeta(t);
      var what = (taskKind(t) === "jarvis" ? "" : meta.emoji + " ") + taskStateText(t);
      out.push({ time: when, text: what, state: t.Status });
    });
    return out;
  }

  var TASK_REPLY_FIELDS = ["Reply","reply","Answer","answer","Response","response","PickleReply","PickleAnswer","FinalAnswer"];
  var TASK_RESULT_FIELDS = ["Result","result","Output","output","Artifact","artifact","Deliverable"];
  /* 시트는 같은 값을 여러 열 이름으로 내려 준다(Reply/Answer/FinalAnswer …).
     담당·결과 두 무리만 다르므로 읽는 헬퍼를 하나로 합쳤다. */
  function taskFieldText(t, fields){
    if (!t) return "";
    for (var i = 0; i < fields.length; i++) {
      var v = t[fields[i]];
      if (v != null && String(v).trim()) return String(v).trim();
    }
    return "";
  }
  function taskReplyText(t){ return taskFieldText(t, TASK_REPLY_FIELDS); }
  function taskResultText(t){ return taskFieldText(t, TASK_RESULT_FIELDS); }
  /* 작업 상태 문구 — 목록·로그·상세가 같은 표현을 쓰도록 한 곳에 둔다. */
  function taskStateText(t){
    return statusLabel(t && t.Status) + " · " + taskTitle(t);
  }
  function taskItemHTML(t) {
    var reply=taskReplyText(t), result=taskResultText(t);
    var kind=taskKind(t), meta=taskOwnerMeta(t);
    var openState = taskOpenState(t);
    var cancelling = isCancelRequested(t) && openState;
    /* 워커가 '이미 시작된 작업'으로 취소를 거절한 행 — '취소' 버튼을 다시 돌려놓지 않는다
       (누르면 TASK_CANCEL 행만 하나 더 생기고 또 거절되는 오조작). 워커는 running 을
       되돌리지 않으므로(cancel_reply 는 pending 이 아닌 행을 모두 거절) 아직 running 인 행도
       같은 '중단 불가'로 보인다 — 뉴스 카드와 같은 판정이다. */
    var refused = !!cancelRefusalAt(t);
    var blocked = refused || (openState === "running");
    var preview=reply||result;
    var previewHTML=preview?'<span class="tr-preview">'+esc(preview.replace(/\s+/g," ").slice(0,150))+(preview.length>150?"…":"")+'</span>':'<span class="tr-preview muted">'+(t.Status==="done"?"답변 본문이 시트에 저장되지 않았습니다.":(kind==="jarvis"?"답변 대기 중":meta.label+" 답변 대기 중"))+'</span>';
    return '<li class="task-row '+(t.Status==="done"?"has-answer":"")+(kind==="uwon"?" is-partner":"")+(kind==="relay"?" is-relay":"")+(kind==="servant"?" is-servant":"")+'" data-task="' + esc(t.Id) + '"' + rowKeyHTML(t) + ' role="button" tabindex="0" aria-label="작업 상세 및 피클 답변 보기">' +
      '<span class="tr-status ' + esc(cancelling ? "canceled" : t.Status) + '">' + esc(cancelling ? "취소 요청" : statusLabel(t.Status)) + '</span>' +
      '<span class="tr-body"><span class="tr-title">' + (kind==="jarvis"?"":ownerBadgeHTML(kind)+" ") + esc(taskTitle(t)) + '</span>' +
      '<span class="tr-meta">' + esc(meta.name) + ' · ' + esc(roomName(t.Room)) + ' · ' + esc(fmtTaskTime(t.CreatedAt, true)) + '</span>'+previewHTML+'</span>' +
      (openState && blocked
        ? '<span class="tr-cancel is-blocked" aria-label="이 작업은 시작되어 중단할 수 없습니다">⏳ 중단 불가</span>'
        : openState && !cancelling
        ? '<button type="button" class="tr-cancel" data-task-cancel="' + esc(t.Id) + '"' + rowKeyHTML(t) + ' data-cancel-arm="정말 취소?" aria-label="이 작업 취소">✕ 취소</button>'
        : '<span class="tr-go" aria-hidden="true">답변 보기 ›</span>') + '</li>';
  }

  function liveOutputsHTML(roomId, staticOuts) {
    var live = tasksIn(roomId);
    var html = '<div class="p-sec"><h3>최근 결과물 <span>' + live.length + "</span></h3>";
    if (live.length) {
      html += '<ul class="task-rows">';
      live.slice(0, 6).forEach(function (t) { html += taskItemHTML(t); });
      html += "</ul>";
    } else if (staticOuts && staticOuts.length) {
      html += '<ul class="out-list">';
      staticOuts.forEach(function (o) { html += "<li>" + esc(o) + "</li>"; });
      html += "</ul>";
    } else {
      html += '<p class="p-hint">아직 결과물이 없습니다.</p>';
    }
    html += '<p class="p-hint">항목을 누르면 답변·결과물 전문이 열립니다.</p>';
    return html + "</div>";
  }

  /* 필터 막대 — 전체 / 🤖 자비스 / 🕵️ 서브봇 / 🩷 우현피클 / 🔄 3대장 릴레이 */
  function taskFilterBarHTML() {
    var counts = { jarvis: 0, servant: 0, uwon: 0, relay: 0 };
    tasks.forEach(function (t) { counts[taskKind(t)] = (counts[taskKind(t)] || 0) + 1; });
    var defs = [["all", "📋 전체", tasks.length], ["jarvis", "🤖 자비스", counts.jarvis], ["servant", "🕵️ 서브봇", counts.servant], ["uwon", "🩷 우현피클", counts.uwon], ["relay", "🔄 3대장 릴레이", counts.relay]];
    var html = '<div class="task-filter" role="group" aria-label="작업함 담당 필터">';
    defs.forEach(function (d) {
      var on = taskFilter === d[0];
      html += '<button type="button" class="tf-pill' + (on ? " is-on" : "") + '" data-task-filter="' + esc(d[0]) + '" aria-pressed="' + (on ? "true" : "false") + '">' +
        esc(d[1]) + ' <b>' + esc(d[2]) + '</b></button>';
    });
    return html + "</div>";
  }

  /* 🩷 우현피클 전용 채팅 뷰 — 시트에 쌓인 같은 행을 지시·답변 말풍선으로 보여 준다 */
  function uwonThreadHTML(list) {
    var items = list.slice().sort(function (a, b) { return (idNum(a.Id) - idNum(b.Id)) || (taskSortMs(a) - taskSortMs(b)); });
    if (!items.length) {
      return '<div class="uwon-empty"><div class="uwon-empty-icon">🩷</div><strong>아직 우현피클에게 보낸 지시가 없습니다.</strong>' +
        '<p>아래 입력창에서 <b>🩷 우현피클</b>을 고르고 일을 맡기면 이 자리에 채팅처럼 쌓입니다.</p></div>';
    }
    var html = '<div class="uwon-thread">';
    items.forEach(function (t) {
      var reply = taskReplyText(t), result = taskResultText(t);
      var body = reply || result;
      var state = uwonWaitText(t);
      html += '<section class="uwon-turn" data-task="' + esc(t.Id) + '"' + rowKeyHTML(t) + ' role="button" tabindex="0" aria-label="지시·답변 전문 보기">';
      html += '<div class="uwon-row me"><div class="uwon-bubble me">' + esc(taskTitle(t)) + '</div>' +
        '<span class="uwon-time">' + esc(fmtTaskTime(t.CreatedAt, true)) + '</span></div>';
      html += '<div class="uwon-row partner"><span class="uwon-face" aria-hidden="true">🩷</span><div class="uwon-stack">' +
        '<span class="uwon-name">우현피클 <span class="uwon-tag ' + esc(t.Status || "pending") + '">' + esc(statusLabel(t.Status)) + '</span></span>' +
        '<div class="uwon-bubble partner">' + (body ? esc(String(body).replace(/\s+/g, " ").slice(0, 320)) + (abodyLen(body) > 320 ? "…" : "") : '<span class="uwon-wait">' + esc(state) + '</span>') + '</div>' +
        '</div></div>';
      html += '</section>';
    });
    html += "</div>";
    return html;
  }

  function abodyLen(v) { return String(v || "").replace(/\s+/g, " ").length; }

  /* 우현피클 답변 대기 문구 — 상태별 문장을 표로 한 곳에 둔다. */
  var UWON_WAIT_TEXT = {
    pending: "아직 받지 않았어요 · 우현피클이 확인하면 답이 옵니다",
    running: "우현피클이 처리 중이에요",
    failed: "처리하지 못했어요"
  };
  function uwonWaitText(t) { return UWON_WAIT_TEXT[t && t.Status] || "답변 본문이 비어 있어요"; }

  function tasksHTML() {
    var list = filteredTasks();
    var open = list.filter(function (t) { return t.Status === "pending" || t.Status === "running"; });
    /* 취소된 행도 '지난 일'에 남긴다 — 어느 목록에도 없으면 취소한 작업이 사라진 것처럼 보인다. */
    /* 최근 결과물 — 시트는 오래된 행부터 오므로 그대로 slice 하면 옛 작업만 보인다.
       만든 시각(없으면 Id) 내림차순으로 세워 진짜 최근 12건을 보여 준다. */
    var done = list.filter(function (t) { return t.Status === "done" || t.Status === "failed" || t.Status === "canceled" || t.Status === "cancelled"; })
      .slice().sort(function (a, b) { return (taskSortMs(b) - taskSortMs(a)) || (idNum(b.Id) - idNum(a.Id)); });
    /* 담당 필터 때문에 비었는지, 정말 작업이 없는지 구분한다 —
       "완료된 작업이 아직 없습니다"라고 하면 다른 담당의 작업은 있는데 없다고 알리는 셈이다. */
    var filterEmpty = taskFilter !== "all" && !list.length && tasks.length > 0;
    var html = "";
    html += '<div class="p-head">';
    html += '<span class="p-avatar" style="display:grid;place-items:center;font-size:20px">📋</span>';
    html += '<div class="p-title"><h2>작업함</h2><p>구글 시트 · 실시간 연동</p></div>';
    html += '<button class="p-close" id="p-close" type="button" aria-label="닫기">✕</button>';
    html += "</div>";
    var stateText = tasksLoaded
      ? (tasksFail >= 2 ? "작업함 연결 지연 · " + tasksStamp() + " 기준" : "작업함 연결됨")
      : "작업함 불러오는 중…";
    html += '<div class="p-state"><span class="live-dot"></span>' + stateText + "</div>";
    /* watch 지연 안내 — 작업함을 보는 사람에게도 '지금 멈춘 것이 아니다'를 알린다(Round 40). */
    html += '<div class="p-backoff" id="tasks-backoff" role="status" aria-live="polite" hidden></div>';
    html += '<p class="p-now">' + (open.length ? open.length + "건 처리 대기·진행 중" : (filterEmpty ? "이 담당의 대기 중 작업 없음 · 전체 " + tasks.length + "건" : "대기 중인 작업이 없습니다")) + "</p>";
    html += taskFilterBarHTML();

    if (taskFilter === "uwon") {
      html += '<div class="p-sec"><h3>🩷 우현피클과의 작업 <span>' + list.length + "</span></h3>";
      html += uwonThreadHTML(list);
      html += '<p class="p-hint">답변은 구글 시트 <b>작업함</b>의 같은 행에 쌓입니다. 항목을 누르면 답변·결과물 전문이 열립니다.</p></div>';
      html += '<p class="p-foot" id="tasks-foot">' + tasksFootText() + "</p>";
      return html;
    }

    html += '<div class="p-sec"><h3>처리 중 <span>' + open.length + "</span></h3>";
    if (open.length) {
      html += '<ul class="task-rows">';
      open.forEach(function (t) { html += taskItemHTML(t); });
      html += "</ul>";
    } else {
      html += '<p class="p-hint">' + (filterEmpty ? "이 담당의 처리 중 작업은 없습니다. 위 \"전체\"를 눌러 보세요." : "지금 대기하는 지시가 없습니다. 아래 입력창에 업무를 넣어 보세요.") + "</p>";
    }
    html += "</div>";

    html += '<div class="p-sec"><h3>최근 결과물 <span>' + done.length + "</span></h3>";
    if (done.length) {
      html += '<ul class="task-rows">';
      done.slice(0, 12).forEach(function (t) { html += taskItemHTML(t); });
      html += "</ul>";
    } else {
      html += '<p class="p-hint">' + (filterEmpty ? "이 담당의 완료된 작업은 없습니다. 전체 " + tasks.length + "건은 위 \"전체\"에서 볼 수 있습니다." : "완료된 작업이 아직 없습니다.") + "</p>";
    }
    html += "</div>";

    html += '<p class="p-foot" id="tasks-foot">' + tasksFootText() + "</p>";
    return html;
  }

  function bindTaskRows(root) {
    if (!root) return;
    bindTaskResultActions(root);
    bindTaskCancel(root);
    /* 백오프 안내의 [⟳ 지금 다시] — 작업함 패널에서도 같은 수동 재시도를 쓴다(한 번만 묶는다). */
    if (root.getAttribute("data-news-retry-bound") !== "1") {
      root.setAttribute("data-news-retry-bound", "1");
      root.addEventListener("click", function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest("[data-news-retry]") : null;
        if (!btn) return;
        ev.preventDefault();
        ev.stopPropagation();
        retryNewsNow();
      });
    }
    var openers = root.querySelectorAll("[data-task-open]");
    for (var o = 0; o < openers.length; o++) {
      (function (el) {
        el.addEventListener("click", function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          openTaskDetail(el.getAttribute("data-task-key"));
        });
      })(openers[o]);
    }
    var rows = root.querySelectorAll("[data-task]");
    for (var i = 0; i < rows.length; i++) {
      (function (el) {
        var key = el.getAttribute("data-task-key");
        /* 카드 전체를 눌러 상세를 여는 핸들러 — 카드 안의 버튼·접기/펼치기·링크는
           그 요소의 일이다(예: 릴레이 스레드의 '결과 전문 보기'). 여기서 같이 받으면
           details 가 열리면서 그 위에 작업 상세 모달이 떠 화면을 가린다. */
        var open = function (ev) {
          var t = ev && ev.target;
          /* preventDefault 를 먼저 부르면 <summary> 의 펼치기까지 막힌다 — 남의 요소일 때는
             아무것도 하지 않고 빠져나간 뒤, 카드 본문일 때만 기본 동작을 막는다. */
          if (t && t.closest && t.closest("button, a, summary, details, input, textarea, select, label")) return;
          if (ev) ev.preventDefault();
          openTaskDetail(key);
        };
        el.addEventListener("click", open);
        el.addEventListener("keydown", function (ev) {
          if (ev.key === "Enter" || ev.key === " ") open(ev);
        });
      })(rows[i]);
    }
  }

  /* 필터 막대 버튼 — 담당별 작업함 전환 */
  function bindTaskFilters() {
    var btns = panelBody.querySelectorAll("[data-task-filter]");
    for (var i = 0; i < btns.length; i++) {
      (function (el) {
        el.addEventListener("click", function () {
          var v = el.getAttribute("data-task-filter");
          taskFilter = (v === "uwon" || v === "jarvis" || v === "servant" || v === "relay") ? v : "all";
          renderPanel();
          blip(720, 0.04);
        });
      })(btns[i]);
    }
  }

  var taskSig = "";

  /* 마지막 성공 시각을 한국 시각 HH:MM으로. 성공 전에는 빈 문자열. */
  function tasksStamp() {
    if (!tasksAt) return "";
    var p = kstParts(new Date(tasksAt));
    return p ? ((p.hour === "24" ? "00" : p.hour) + ":" + p.minute) : "";
  }

  /* 현재 시계가 아니라 실제 성공 시각을 쓴다. 실패 중에도 방금 갱신된 것처럼 보이지 않게 한다. */
  function tasksFootText() {
    if (tasksKeyMissing) return "작업함 키 없음 · 현황 키(status_key)를 받지 못해 열 수 없습니다";
    var stamp = tasksStamp();
    if (!stamp) return tasksFail ? "작업함 연결 지연 · 다시 시도합니다" : "작업함 불러오는 중…";
    return "작업함 " + tasks.length + "건 · " + stamp + (tasksFail >= 2 ? " 기준 · 연결 지연" : " 갱신");
  }

  function paintTasks() {
    var foot = document.getElementById("tasks-foot");
    if (foot) foot.textContent = tasksFootText();
    /* 뉴스 탭의 기간별 분석 버튼·아코디언 상태(요청 접수/결과 도착)도 작업함 변화에 맞춘다 */
    if (document.getElementById("news-period-list")) paintNewsAnalyses();
    /* 지연 상태가 바뀔 때만 패널을 다시 그린다(1회 실패로 깜빡이지 않게). */
    var sig = tasks.map(function (t) { return t.Id + ":" + t.Status + ":" + (t.UpdatedAt || ""); }).join("|") +
      "|f" + (tasksFail >= 2 ? 1 : 0) + "|k" + (tasksKeyMissing ? 1 : 0);
    if (sig === taskSig) return;
    taskSig = sig;
    if (!sel) return;
    /* 피클 대화 화면은 입력 중인 초안을 지키려고 피드·보드만 다시 그린다 */
    if (sel.type === "groupchat") { gcPaint(); return; }
    renderPanel();
  }

  var taskModal = $("task-modal");
  var taskModalTask = null;
  var taskSavedPaths = {};

  /* 버튼이 들고 있는 행 키로 정확한 행을 찾는다. 목록에서 사라졌으면 null — Id 로
     넘어가지 않는다(겹친 Id 의 다른 사본이 열리면 안 된다). 키 없는 행은 열지 않는다. */
  function findTaskRow(key) {
    var k = key == null ? "" : String(key);
    if (!k) return null;
    for (var i = 0; i < tasks.length; i++) if (String(tasks[i].__k) === k) return tasks[i];
    return null;
  }

  function rowKeyHTML(t) { return ' data-task-key="' + esc((t && t.__k) || "") + '"'; }

  /* 결과물 전문 — 모달 복사와 옵시디언 업로드가 같은 본문을 쓴다.
     결과물(Result)이 없으면 피클 답변(Reply)을 본문으로 삼는다. */
  function taskResultDoc(t) {
    var meta = taskOwnerMeta(t);
    var reply = taskReplyText(t), result = taskResultText(t);
    var lines = [
      "# " + meta.label + " · " + taskTitle(t),
      "- 담당: " + meta.name,
      "- 방: " + roomName(t.Room) + " · 접수 " + fmtTaskTime(t.CreatedAt, true) +
        (t.UpdatedAt ? " · 갱신 " + fmtTaskTime(t.UpdatedAt, true) : ""),
      "- 상태: " + statusLabel(t.Status) + " · #" + t.Id
    ];
    if (reply) lines.push("", "## 피클 답변", reply);
    if (result) lines.push("", "## 결과물", result);
    return { title: taskTitle(t), body: result || reply, text: lines.join("\n") };
  }

  /* navigator.clipboard는 보안 컨텍스트·권한이 없으면 실패한다.
     실패하면 textarea + execCommand("copy")로 한 번 더 시도한다. */
  function copyTextToClipboard(text) {
    function withTextarea() {
      return new Promise(function (resolve, reject) {
        var ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.top = "-1000px";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        try {
          ta.select();
          ta.setSelectionRange(0, text.length);
          if (document.execCommand("copy")) resolve();
          else reject(new Error("브라우저가 복사를 허용하지 않았습니다"));
        } catch (err) { reject(err); }
        finally { document.body.removeChild(ta); }
      });
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(withTextarea);
    }
    return withTextarea();
  }

  function copyTaskResult(t, btn) {
    if (!t) return;
    var doc = taskResultDoc(t);
    if (!doc.body) { pushToast("아직 복사할 결과물이 없습니다"); return; }
    if (btn && btn.getAttribute("data-busy") === "1") return;
    if (btn) btn.setAttribute("data-busy", "1");
    copyTextToClipboard(doc.text)
      .then(function () {
        pushToast("📋 결과물 전문을 복사했어요");
        addLive("결과물 전문 복사 · " + doc.title.slice(0, 32), "done");
        blip(880, 0.06);
      })
      .catch(function (err) {
        pushToast("❌ 복사하지 못했습니다 · " + String((err && err.message) || "브라우저 권한").slice(0, 90), "result-copy-fail");
      })
      .finally(function () { if (btn) btn.removeAttribute("data-busy"); });
  }

  /* 작업함 한 건을 옵시디언 00_Inbox로 — 공통 보관 흐름을 쓴다. */
  function uploadTaskToObsidian(t, btn) {
    if (!t) return;
    var doc = taskResultDoc(t);
    if (!doc.body) { pushToast("아직 옵시디언에 올릴 결과물이 없습니다"); return; }
    if (btn && btn.getAttribute("data-busy") === "1") return;
    if (btn) { btn.setAttribute("data-busy", "1"); btn.disabled = true; }
    var meta = taskOwnerMeta(t);
    var entries = ["[지시] " + taskTitle(t), "[담당] " + meta.name + " · " + roomName(t.Room) + " · #" + t.Id];
    var reply = taskReplyText(t), result = taskResultText(t);
    if (reply) entries.push("[피클 답변]\n" + reply);
    if (result) entries.push("[결과물]\n" + result);
    pushToast("💾 옵시디언 00_Inbox에 업로드 중…");
    postObsidianSave({ topic: taskTitle(t).slice(0, 60), entries: entries })
      .then(function (j) {
        afterObsidianSave(j, {
          onCommitted: function (res) {
            taskSavedPaths[t.__k || t.Id] = { path: res.path || "", url: res.html_url || "", at: Date.now() };
            if (taskModalTask && String(taskModalTask.__k || taskModalTask.Id) === String(t.__k || t.Id)) paintTaskResultActions(taskModalTask);
          }
        });
      })
      .catch(function (err) {
        var msg = String((err && err.message) || "네트워크 오류");
        pushToast("❌ 옵시디언 업로드 실패 · " + msg.slice(0, 120), "obsidian-upload-fail");
        addLive("옵시디언 업로드 실패 · " + msg.slice(0, 80), "error");
      })
      .finally(function () { if (btn) { btn.removeAttribute("data-busy"); btn.disabled = false; } });
  }

  /* 모달 버튼 — 결과물이 없으면 비활성, 저장한 노트가 있으면 경로를 남긴다. */
  function paintTaskResultActions(t) {
    var has = !!(t && taskResultDoc(t).body);
    var copyBtn = document.getElementById("tm-copy");
    var obsBtn = document.getElementById("tm-obsidian");
    if (copyBtn) copyBtn.disabled = !has;
    if (obsBtn) obsBtn.disabled = !has;
    var saved = document.getElementById("tm-saved");
    if (!saved) return;
    var rec = t && taskSavedPaths[t.__k || t.Id];
    saved.textContent = "";
    saved.hidden = !rec;
    if (!rec) return;
    saved.appendChild(document.createTextNode("💾 옵시디언 저장됨 · "));
    if (rec.url) {
      var a = document.createElement("a");
      a.href = safeUrl(rec.url, "#");
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = rec.path || "노트 열기";
      saved.appendChild(a);
    } else {
      saved.appendChild(document.createTextNode(rec.path || "00_Inbox"));
    }
  }

  /* 보드 카드·릴레이 스레드의 📋·💾 버튼 — 다시 그린 뒤에도 살아 있게 여기서 다시 붙인다. */
  function bindTaskResultActions(root) {
    if (!root) return;
    var copiers = root.querySelectorAll("[data-task-copy]");
    for (var i = 0; i < copiers.length; i++) {
      (function (b) {
        b.addEventListener("click", function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          copyTaskResult(findTaskRow(b.getAttribute("data-task-key")), b);
        });
      })(copiers[i]);
    }
    var savers = root.querySelectorAll("[data-task-save]");
    for (var j = 0; j < savers.length; j++) {
      (function (b) {
        b.addEventListener("click", function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          uploadTaskToObsidian(findTaskRow(b.getAttribute("data-task-key")), b);
        });
      })(savers[j]);
    }
  }

  /* 작업함 행 취소 — 앱은 시트를 직접 고칠 수 없다(Apps Script 는 쓰기=새 행만).
     그래서 [서브봇] TASK_CANCEL #<Id> 행으로 접수하고, 서브봇 워커가 대상 행을 canceled 로 바꾼다.
     잘못 누르지 않게 첫 클릭은 '정말 취소?' 확인이고, 두 번째 클릭에만 요청을 보낸다. */
  var cancelArm = { id: "", timer: 0 };

  function bindTaskCancel(root) {
    if (!root) return;
    var btns = root.querySelectorAll("[data-task-cancel]");
    for (var i = 0; i < btns.length; i++) {
      (function (b) {
        /* 같은 버튼에 취소 핸들러가 두 번 붙으면 첫 탭(확인)이 곧바로 취소로 넘어간다. */
        if (b.getAttribute("data-cancel-bound") === "1") return;
        b.setAttribute("data-cancel-bound", "1");
        b.addEventListener("click", function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          var id = b.getAttribute("data-task-cancel");
          var key = b.getAttribute("data-task-key") || "";
          var arm = key || id;
          if (cancelArm.id !== arm) {
            cancelArm.id = arm;
            clearTimeout(cancelArm.timer);
            cancelArm.timer = setTimeout(function () { cancelArm.id = ""; renderPanel(); }, 6000);
            b.textContent = b.getAttribute("data-cancel-arm") || "정말 취소?";
            b.classList.add("armed");
            return;
          }
          clearTimeout(cancelArm.timer);
          cancelArm.id = "";
          cancelTask(id, key, b);
        });
      })(btns[i]);
    }
  }

  /* 취소 대상 행 — 화면 키(그린 시점의 위치)로 먼저 찾고, 목록이 그새 새로고침돼
     위치가 밀렸으면 작업 번호로 다시 찾는다. 취소는 어차피 서버가 `#<Id>` 로 처리하므로
     Id 로 찾아도 같은 일이고, 새로고침 한 번에 취소 버튼이 '작업을 찾지 못했습니다'로
     죽는 것보다 낫다. */
  function cancelTargetRow(id, key) {
    var t = findTaskRow(key);
    if (t || !id) return t;
    for (var i = 0; i < tasks.length; i++) if (String(tasks[i].Id) === String(id).trim()) return tasks[i];
    return null;
  }
  /* 작업 접수 실패 문구 — 연타(중복)·시간 초과·연결 실패를 같은 문구로 뭉개지 않는다. */
  function taskSendFailureText(payload, what) {
    var reason = String(payload == null ? "" : payload);
    if (reason === "duplicate") return "방금 같은 요청을 보냈어요 · 잠시 뒤 다시 시도해 주세요";
    if (reason === "timeout") return what + " 응답이 늦어지고 있어요 · 잠시 뒤 ⟳ 새로고침으로 확인해 주세요";
    if (reason === "throttled") return what + " 요청이 잠시 몰렸어요 · 1~2분 뒤 다시 시도해 주세요";
    return what + " 연결을 확인해 주세요";
  }

  function cancelTask(id, key, btn) {
    var t = cancelTargetRow(id, key);
    if (!t) { pushToast("작업을 찾지 못했습니다 · 새로고침해 주세요", "task-cancel-missing"); return; }
    /* 워커가 이미 중단 불가로 답한 행 — TASK_CANCEL 행을 또 만들지 않는다(버튼을 숨겨도
       옛 화면·연타로 들어올 수 있어 마지막에 한 번 더 막는다). */
    if (cancelRefusalAt(t)) {
      pushToast("이미 시작된 작업은 중단할 수 없어요 · 끝나면 결과가 표시됩니다");
      renderPanel();
      return;
    }
    var state = taskOpenState(t);
    if (!state) {
      pushToast("이미 끝난 작업은 취소할 수 없습니다");
      return;
    }
    /* 이미 시작(running)된 일은 워커가 되돌리지 않는다(`cancel_reply`) — 옛 화면·연타로
       들어와도 TASK_CANCEL 행만 늘리지 않도록 여기서 막는다. */
    if (state === "running") {
      pushToast("이미 시작된 작업은 중단할 수 없어요 · 끝나면 결과가 표시됩니다");
      renderPanel();
      return;
    }
    if (!taskIdOk(id)) { pushToast("작업 번호가 올바르지 않아 취소하지 않았습니다"); return; }
    var endBusy = beginBusyButton(btn, "요청 중…", "✕ 취소");
    postTask("[서브봇] TASK_CANCEL #" + String(id).trim(), "ceo", function (ok, fail) {
      /* 같은 취소를 1.5초 안에 두 번 눌렀다(연타, 또는 다시 그리기 사이 같은 클릭이 두 번 도달).
         첫 요청은 이미 시트로 나갔으므로 '보내지 못했어요'는 거짓이다 — 접수된 것으로 알리고
         같은 기억을 다시 찍어 15분 대기 창이 끊기지 않게 한다(Round 46). */
      if (!ok && String(fail) === "duplicate") {
        rememberCancelRequest(id);
        saveCancelRequested();
        renderPanel();
        refreshTasksSoon();
        pushToast("🛑 취소 요청을 이미 접수했어요 · 워커가 곧 취소합니다", "task-cancel-accepted");
        return;
      }
      if (!ok) {
        endBusy();
        pushToast("❌ " + taskSendFailureText(fail, "취소 요청을 보내지 못했어요 ·"));
        return;
      }
      rememberCancelRequest(id);
      saveCancelRequested();
      renderPanel();
      refreshTasksSoon();
      pushToast("🛑 취소 요청을 접수했어요 · 워커가 곧 취소합니다", "task-cancel-accepted");
      addLive("🛑 작업 취소 요청 · " + taskTitle(t).slice(0, 40), "warn");
    });
  }

  function openTaskDetail(key) {
    var t = findTaskRow(key);
    if (!t || !taskModal) return;
    var st = document.getElementById("tm-status");
    st.textContent = statusLabel(t.Status);
    st.className = "tm-chip " + (t.Status || "pending");
    var ownerMeta = taskOwnerMeta(t);
    document.getElementById("tm-title").textContent = (taskKind(t) === "jarvis" ? "" : ownerMeta.emoji + " ") + taskTitle(t);
    document.getElementById("tm-meta").textContent = ownerMeta.name + " · " + roomName(t.Room) + " · 접수 " + fmtTaskTime(t.CreatedAt, true) +
      (t.UpdatedAt ? " · 갱신 " + fmtTaskTime(t.UpdatedAt, true) : "") + " · #" + t.Id;
    if (taskKind(t) === "relay") {
      document.getElementById("tm-meta").textContent += " · 🔄 3대장 릴레이 " + relayStage(t) + "단계/" + relayStepsFor(t).length;
    }
    document.getElementById("tm-task").textContent = taskTitle(t);
    var reply=taskReplyText(t),result=taskResultText(t);
    document.getElementById("tm-reply").textContent = reply || (t.Status === "done" ? "피클 답변이 작업함 시트에 저장되지 않았습니다. 자동화 측에서 Reply/Answer 필드 저장 여부를 확인해야 합니다." : "아직 답변이 없습니다.");
    document.getElementById("tm-result").textContent = result || (t.Status === "done" ? "별도 결과물 없음" : "처리가 끝나면 여기에 결과물 전문이 표시됩니다.");
    taskModalTask = t;
    paintTaskResultActions(t);
    taskModal.hidden = false;
    taskModal.classList.add("open");
    var closeBtn = document.getElementById("tm-close");
    if (closeBtn) closeBtn.focus();
  }

  function closeTaskDetail() {
    if (!taskModal) return;
    taskModalTask = null;
    taskModal.classList.remove("open");
    taskModal.hidden = true;
  }

  if (taskModal) {
    taskModal.addEventListener("click", function (ev) {
      if (ev.target === taskModal) closeTaskDetail();
    });
    var tmClose = document.getElementById("tm-close");
    if (tmClose) tmClose.addEventListener("click", closeTaskDetail);
    var tmCopy = document.getElementById("tm-copy");
    if (tmCopy) tmCopy.addEventListener("click", function () { copyTaskResult(taskModalTask, tmCopy); });
    var tmObsidian = document.getElementById("tm-obsidian");
    if (tmObsidian) tmObsidian.addEventListener("click", function () { uploadTaskToObsidian(taskModalTask, tmObsidian); });
  }
  /* 모달 ESC — 모달만 닫고 아래 상세 패널은 그대로 둔다. 이 이벤트를 소비했다는 표시로
     preventDefault를 남겨야 뒤에 등록된 패널 ESC 핸들러가 같은 키를 다시 처리하지 않는다. */
  document.addEventListener("keydown", function (ev) {
    if (ev.key !== "Escape" || ev.isComposing) return;
    var newsBox = $("news-confirm");
    if (newsBox && !newsBox.hidden) {
      ev.preventDefault();
      closeNewsConfirm();
      return;
    }
    if (!taskModal || taskModal.hidden) return;
    ev.preventDefault();
    closeTaskDetail();
  });

  /* ===================== 9. 패널 ===================== */

  var panel = $("panel");
  var panelBody = $("panel-body");
  var backdrop = $("backdrop");
  var panelOpener = null;   /* 패널을 열기 전 포커스 — 닫을 때 여기로 돌려준다 */

  function statusOf(id) {
    var ch = charById(id);
    if (ch) return { dot: "", label: bubbleText(ch, nowSec()) };
    return { dot: "idle", label: "대기" };
  }

  function nowSec() { return nowMs() / 1000; }

  /* 비서 프로필 — 자비스는 홀로그램 사진, 다른 비서는 글자 표식만 둔다(픽셀 그림 제거). */
  function agentAvatarHTML(ch) {
    if (!ch) return "";
    if (ch.id === "jarvis") {
      return '<span class="p-avatar"><img class="p-avatar-img" src="' + esc(JARVIS_AVATAR) +
        '" alt="자비스 프로필" loading="lazy" decoding="async"></span>';
    }
    return '<span class="p-avatar p-avatar-initial" aria-hidden="true">' + esc(String(ch.name || "?").slice(0, 1)) + "</span>";
  }

  /* 비서·부서 패널이 함께 쓰는 머리·일정·로그 블록 — 두 패널이 같은 HTML 을 두 번 적지 않는다.
     값은 헬퍼 안에서 이스케이프한다(HTML 조각은 여기서 직접 만든다). */
  function panelHeadHTML(agentCh, room, title, subtitle, dot, label) {
    var avatar = agentCh
      ? agentAvatarHTML(agentCh)
      : '<span class="p-avatar" style="display:grid;place-items:center;font-size:20px">' + esc(room.icon || "🏢") + "</span>";
    return '<div class="p-head">' + avatar +
      '<div class="p-title"><h2>' + esc(title) + "</h2><p>" + esc(subtitle) + "</p></div>" +
      '<button class="p-close" id="p-close" type="button" aria-label="닫기">✕</button>' +
      '</div><div class="p-state ' + (dot ? esc(dot) : "") + '"><span class="live-dot"></span>' + esc(label) + "</div>";
  }
  function panelScheduleHTML(tasks, emptyText) {
    var html = '<div class="p-sec"><h3>업무 스케줄 <span>' + tasks.length + '</span></h3><ul class="task-list">';
    tasks.forEach(function (t) {
      html += "<li><div class=\"t-top\"><strong>" + esc(t.name) + "</strong><span class=\"t-sched\">" + esc(t.schedule) + "</span></div>";
      if (t.detail) html += "<p>" + esc(t.detail) + "</p>";
      if (t.last) html += '<span class="t-last">' + esc(t.last) + "</span>";
      html += "</li>";
    });
    if (!tasks.length && emptyText) html += "<li><p>" + esc(emptyText) + "</p></li>";
    html += "</ul></div>";
    return html;
  }
  function panelLogsHTML(logs, max) {
    var html = '<div class="p-sec"><h3>작업 로그 <span>' + logs.length + '</span></h3><ul class="log-list">';
    logs.slice(0, max).forEach(function (l, i) {
      var fresh = l.fresh && i < 3 ? ' class="fresh"' : "";
      html += "<li" + fresh + "><time>" + esc(l.time) + "</time><span>" + esc(l.text) + "</span></li>";
    });
    if (!logs.length) html += "<li><time>–</time><span>아직 기록이 없습니다</span></li>";
    html += "</ul></div>";
    return html;
  }

  function agentHTML(id) {
    var ch = charById(id);
    var room = roomData(ch.room) || {};
    var st = statusOf(id);
    var tasks = (room.tasks || []).slice(0, 4);
    var logs = (session[ch.room] || []).concat(taskLogs(ch.room)).concat(room.logs || []);

    var html = panelHeadHTML(
      ch, room,
      ch.name,
      ch.role + " · " + (room.name || ""),
      st.dot, st.label
    );
    if (room.now) html += '<p class="p-now">' + esc(room.now) + "</p>";
    if (tasks.length) html += panelScheduleHTML(tasks, "");
    html += panelLogsHTML(logs, 8);
    html += liveOutputsHTML(ch.room, room.outputs || []);
    html += '<p class="p-foot">작업함 시트와 실시간 연동 · 비식별 정보만 표시합니다.</p>';
    return html;
  }

  function roomHTML(id) {
    var m = MAP[id];
    var room = roomData(id) || {};
    var ch = (function () {
      for (var i = 0; i < chars.length; i++) if (chars[i].room === id) return chars[i];
      return null;
    })();
    var st = ch ? statusOf(ch.id) : { dot: "idle", label: room.statusLabel || "–" };
    var tasks = room.tasks || [];
    var logs = (session[id] || []).concat(taskLogs(id)).concat(room.logs || []);

    var html = panelHeadHTML(
      null, room,
      room.name || m.name,
      (ch ? ch.name + " 담당" : "담당 비서 없음") + " · " + (room.statusLabel || ""),
      st.dot, st.label
    );
    if (room.now) html += '<p class="p-now">' + esc(room.now) + "</p>";
    html += panelScheduleHTML(tasks, "등록된 스케줄이 없습니다");
    html += panelLogsHTML(logs, 10);
    html += liveOutputsHTML(id, room.outputs || []);
    html += '<p class="p-foot">작업함 시트와 실시간 연동 · 비식별 정보만 표시합니다.</p>';
    return html;
  }

  /* ===================== 💬 카톡 (카카오톡 브릿지) =====================
     · 오피스 세션(Bearer)으로 `/api/office/kakao/*` 프록시만 쓴다. 브릿지 키는 브라우저에 두지 않는다.
     · ⚠️ GET /api/kakao/outbox 는 조회가 아니라 발신 큐 '선점(claim)'이다. 부르면 공기폰 메신저봇R의
       발송이 끊기므로 절대 호출하지 않고, 대기열 상태는 status 의 outbox_counts 로만 보여 준다.
     · 보낸 말풍선의 실제 상태(발송 예약 → 전송 중 → 발송 완료 / 실패)는 선점하지 않는
       읽기 전용 프록시 `/api/office/kakao/outbox`(서버 `GET /api/kakao/outbox/history`)로 확인한다.
     ================================================================== */

  var KT_FAV_KEY = "jabis-office-kakao-fav-v1";
  var KT_SEEN_KEY = "jabis-office-kakao-seen-v1";
  var KT_SENT_KEY = "jabis-office-kakao-sent-v1";
  var KT_SUM_KEY = "jabis-office-kakao-summary-v1";
  var KT_POLL_MS = 20000;
  var KT_TIMEOUT_MS = 15000;
  var KT_WAKE_TIMEOUT_MS = 12000;   /* 첫 시도 — 잠든 Render를 깨우는 데는 짧다 */
  var KT_WAKE_WAIT_MS = 45000;      /* 두 번째 시도 — 깨는 중인 서버를 기다린다 */
  var KT_SUM_TIMEOUT_MS = 90000;
  var KT_DRAFT_TIMEOUT_MS = 60000;  /* 초안·할 일 추출 — 잠든 Render를 깨우고 모델이 답할 때까지 */

  function ktRead(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      var value = raw ? JSON.parse(raw) : null;
      return value == null ? fallback : value;
    } catch (e) { return fallback; }
  }
  function ktWrite(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {} }

  /* 카톡 목록 한 번에 받는 건수 — 첫 페이지와 '이전 대화'가 같은 상한을 쓰도록 한 곳에서 정한다.
     (Round 52 — 두 URL 에 `limit=300` 이 각각 적혀 있어 한쪽만 고치면 페이지 경계가 어긋났다.) */
  var KT_INBOX_LIMIT = 300;
  var ktState = {
    loading: false, error: "", listError: "", status: null, messages: [], loadedAt: "",
    room: "", roomMessages: [], roomLoading: false, roomError: "", olderLoading: false, olderError: "", hasMore: false,
    query: "", mobileOpen: false,
    fav: ktRead(KT_FAV_KEY, []), seen: ktRead(KT_SEEN_KEY, {}),
    sent: ktSentFromStore(), summary: ktRead(KT_SUM_KEY, {}),
    summaryBusy: false, timer: 0, waking: false,
    /* 목록 로드 한 벌 — 진행 중 요청/따라붙을 새로고침 예약(online·수동·폴링 경합 방지) */
    loadPromise: null, reloadQueued: false, kakaoVersion: null,
    sending: false  /* 예약 요청이 끝나기 전에 Enter 를 또 눌러도 같은 메시지가 두 번 가지 않게 */
  };

  /* ✨ 답장 초안 · 📌 할 일 추출 — 서버는 초안/후보만 만들고 발송은 절대 하지 않는다.
     replies 칩은 입력창에 텍스트만 채우고, todos 는 사용자가 고른 담당으로 작업함에 등록한다. */
  /* picked — 마지막에 입력창에 채운 초안 번호. 칩에 표시해 두어 어떤 후보가 들어갔는지 바로 보인다. */
  var ktDraft = { replies: [], todos: [], busy: "", error: "", failed: "", target: {}, registered: {}, calRegistered: {}, picked: -1 };

  /* 예전 버전은 발신 기록에 상태가 없었다. 최근 것만 '발송 예약'으로 살리고,
     오래된 기록은 서버 발신 이력(/api/office/kakao/outbox)이 대신한다. */
  function ktSentFromStore() {
    var list = ktRead(KT_SENT_KEY, []);
    if (!Array.isArray(list)) return [];
    var now = Date.now(), out = [];
    list.forEach(function (s) {
      if (!s || !s.room || !s.msg) return;
      var ms = Number(s.ms || 0);
      if (!s.status && now - ms > 1800000) return;
      out.push({
        id: String(s.id || "out-" + ms), room: String(s.room), msg: String(s.msg),
        ms: ms, status: String(s.status || "pending"), error: String(s.error || "")
      });
    });
    return out.slice(-200);
  }

  /* 카톡 시각 → epoch(ms). 서버는 `received_ms`(숫자)를 주고, 옛 기록·시트 행은
     `received_at`(ISO)만 준다. 문자열은 화면 공통 파서(`stampMs`, 계약 `instant.golden_cases`)
     로만 읽는다 — `Date.parse` 폴백은 오프셋 없는 값을 브라우저 시간대로 읽어 서버(KST)와
     갈렸고(`2026-12-06 08:26` 이 UTC 브라우저에서 9시간 이르게 정렬), 계약 밖 표기를
     통과시켰다(Round 73). 읽을 수 없는 값은 0 — 이 함수의 호출부는 정렬·id 대체에만 쓴다. */
  function ktMs(value) {
    if (typeof value === "number") return isFinite(value) ? value : 0;
    var t = stampMs(value);
    return t === null ? 0 : t;
  }
  function ktDayKey(ms) {
    var d = new Date(ms + 9 * 3600 * 1000);
    return d.getUTCFullYear() + "-" + pad2(d.getUTCMonth() + 1) + "-" + pad2(d.getUTCDate());
  }
  function ktClock(ms) {
    var d = new Date(ms + 9 * 3600 * 1000);
    return pad2(d.getUTCHours()) + ":" + pad2(d.getUTCMinutes());
  }
  function ktDayLabel(ms) {
    var d = new Date(ms + 9 * 3600 * 1000);
    var today = kst();
    var key = ktDayKey(ms), todayKey = today.y + "-" + pad2(today.m) + "-" + pad2(today.d);
    var head = (d.getUTCMonth() + 1) + "월 " + d.getUTCDate() + "일";
    if (key === todayKey) return head + " · 오늘";
    var y = new Date(ms + 9 * 3600 * 1000 - 86400000);
    if (ktDayKey(y.getTime()) === todayKey) return head + " · 어제";
    return d.getUTCFullYear() + "년 " + head;
  }
  function ktTimeLabel(ms) {
    var today = kst(), todayKey = today.y + "-" + pad2(today.m) + "-" + pad2(today.d);
    if (ktDayKey(ms) === todayKey) return ktClock(ms);
    var d = new Date(ms + 9 * 3600 * 1000);
    return (d.getUTCMonth() + 1) + "/" + d.getUTCDate();
  }

  function ktLastByRoom() {
    var map = {};
    ktState.messages.forEach(function (m) {
      var room = String(m.room || "");
      if (!room) return;
      var ms = ktMs(m.received_ms || m.received_at);
      if (!map[room] || ms >= map[room].ms) map[room] = { ms: ms, msg: m };
    });
    return map;
  }

  function ktRoomRows() {
    var last = ktLastByRoom(), names = {}, i;
    var known = (ktState.status && ktState.status.known_rooms) || [];
    for (i = 0; i < known.length; i++) names[known[i]] = 1;
    ktState.messages.forEach(function (m) { if (m.room) names[m.room] = 1; });
    ktState.fav.forEach(function (r) { if (r) names[r] = 1; });
    ktState.sent.forEach(function (s) { if (s.room) names[s.room] = 1; });
    var q = String(ktState.query || "").trim().toLowerCase();
    var rows = Object.keys(names).map(function (room) {
      var hit = last[room];
      var text = hit ? String(hit.msg.msg || "") : "";
      var seenMs = Number(ktState.seen[room] || 0);
      var unread = 0;
      ktState.messages.forEach(function (m) {
        if (String(m.room || "") === room && ktMs(m.received_ms || m.received_at) > seenMs) unread += 1;
      });
      return { room: room, ms: hit ? hit.ms : 0, text: text, unread: unread, fav: ktState.fav.indexOf(room) >= 0 };
    }).filter(function (r) {
      if (!q) return true;
      return r.room.toLowerCase().indexOf(q) >= 0 || r.text.toLowerCase().indexOf(q) >= 0;
    });
    rows.sort(function (a, b) {
      if (a.fav !== b.fav) return a.fav ? -1 : 1;
      if (a.ms !== b.ms) return b.ms - a.ms;
      return a.room.localeCompare(b.room, "ko");
    });
    return rows;
  }

  function ktRoomsHTML() {
    var rows = ktRoomRows(), html = "";
    /* 목록을 못 불러왔을 때 — 빈 화면 대신 원인과 원클릭 재시도를 남긴다. */
    if (ktState.listError) {
      html += '<div class="kt-fail" role="alert"><p>⚠️ 카톡을 불러오지 못했습니다</p><span>' + esc(ktState.listError) + "</span>" +
        '<button type="button" class="kt-retry" id="kt-retry">↻ 다시 시도</button></div>';
    }
    if (!rows.length) {
      if (ktState.listError) return html;
      return emptyStateHTML("kt-empty", ktState.query ? "검색 결과가 없습니다." : (ktState.loading ? "카톡을 불러오는 중…" : "아직 받은 카톡이 없습니다. 공기폰 메신저봇R이 켜져 있는지 확인해 주세요."));
    }
    return html + rows.map(function (r) {
      return '<button type="button" class="kt-room' + (r.room === ktState.room ? " is-on" : "") + '" data-kt-room="' + esc(r.room) + '">' +
        '<span class="kt-room-face" aria-hidden="true">' + (r.fav ? "⭐" : "💬") + "</span>" +
        '<span class="kt-room-main"><strong>' + esc(r.room) + "</strong><em>" + esc(r.text || "대화 없음") + "</em></span>" +
        '<span class="kt-room-meta">' + (r.ms ? "<time>" + esc(ktTimeLabel(r.ms)) + "</time>" : "") +
        (r.unread ? '<b class="kt-badge" aria-label="새 메시지 ' + esc(r.unread) + '건">' + (r.unread > 99 ? "99+" : esc(r.unread)) + "</b>" : "") +
        "</span></button>";
    }).join("");
  }

  /* 받은 메시지 + 이 앱에서 예약한 발신을 시간순으로 합친다. 같은 말이 다시 수신되면 한 번만 그린다. */
  function ktTimeline() {
    var room = ktState.room, out = [];
    ktState.roomMessages.forEach(function (m) {
      out.push({ id: m.id || "in-" + ktMs(m.received_at), dir: "in", sender: String(m.sender || room), text: String(m.msg || ""), ms: ktMs(m.received_ms || m.received_at) });
    });
    ktState.sent.forEach(function (s) {
      if (s.room !== room) return;
      var twin = out.some(function (m) { return m.dir === "in" && m.text === s.msg && Math.abs(m.ms - s.ms) < 120000; });
      if (!twin) out.push({ id: s.id, dir: "out", sender: "나", text: String(s.msg || ""), ms: Number(s.ms || 0), status: String(s.status || "pending"), error: String(s.error || "") });
    });
    out.sort(function (a, b) { return a.ms - b.ms; });
    return out;
  }

  function ktThreadHTML() {
    if (!ktState.room) {
      return '<div class="kt-blank"><span aria-hidden="true">💬</span><strong>카톡방을 고르면 대화가 열립니다</strong><p>왼쪽 목록에서 방을 선택하거나 검색해 보세요. 받은 메시지는 브릿지가 보관한 최근 200건까지 보입니다.</p></div>';
    }
    var items = ktTimeline();
    if (!items.length) {
      if (ktState.roomError) {
        return '<div class="kt-fail" role="alert"><p>⚠️ 대화를 불러오지 못했습니다</p><span>' + esc(ktState.roomError) + "</span>" +
          '<button type="button" class="kt-retry" id="kt-room-retry">↻ 다시 시도</button></div>';
      }
      return emptyStateHTML("kt-empty", ktState.roomLoading ? "대화를 불러오는 중…" : "이 방에는 아직 보관된 메시지가 없습니다.");
    }
    var html = ktOlderHTML(), day = "";
    items.forEach(function (it) {
      var key = ktDayKey(it.ms);
      if (key !== day) { day = key; html += '<div class="kt-day"><span>' + esc(ktDayLabel(it.ms)) + "</span></div>"; }
      if (it.dir === "out") {
        var label = ktOutStatusText(it);
        html += '<div class="kt-row out is-' + esc(it.status || "pending") + '"><time>' + esc(ktClock(it.ms)) + '</time>' +
          '<div class="kt-out"><div class="kt-bubble">' + esc(it.text) + "</div>" +
          '<span class="kt-status st-' + esc(it.status || "pending") + '"' + (it.error ? ' title="' + esc(it.error) + '"' : "") + ">" + esc(label) + "</span></div></div>";
      } else {
        html += '<div class="kt-row in"><div class="kt-in"><span class="kt-who">' + esc(it.sender) + '</span><div class="kt-bubble">' + esc(it.text) + "</div></div>" +
          '<time>' + esc(ktClock(it.ms)) + "</time></div>";
      }
    });
    return html;
  }

  /* 위로 더 — 메모리 버퍼를 넘어선 과거 대화를 서버 아카이브에서 이어 읽는다.
     실패하면 버튼을 무한 로딩으로 두지 않고, 원인과 원클릭 재시도를 그 자리에 남긴다. */
  function ktOlderHTML() {
    if (ktState.olderError) {
      return '<div class="kt-older is-error"><p role="alert">' + esc(ktState.olderError) + "</p>" +
        '<button type="button" id="kt-older-retry">↻ 이전 대화 다시 시도</button></div>';
    }
    if (!ktState.hasMore && !ktState.olderLoading) return "";
    return '<div class="kt-older"><button type="button" id="kt-older"' + (ktState.olderLoading ? " disabled" : "") + ">" +
      (ktState.olderLoading ? "이전 대화 불러오는 중…" : "↑ 이전 대화 더 보기") + "</button></div>";
  }

  /* 발신 말풍선 상태 — 서버가 들고 있는 실제 발송 단계를 그대로 보여 준다. */
  function ktOutStatusText(it) {
    var status = String((it && it.status) || "pending");
    if (status === "delivered") return "✓ 발송 완료";
    if (status === "failed") return "실패" + (it.error ? " · " + String(it.error).slice(0, 40) : "");
    if (status === "claimed") return "전송 중";
    return "발송 예약";
  }

  /* 읽기 전용 발신 이력(`GET /api/office/kakao/outbox`)을 로컬 예약 목록에 합친다.
     ⚠️ 선점(claim)하는 `/api/kakao/outbox` 와 달리 이 프록시는 큐를 건드리지 않는다. */
  function ktMergeOutbox(res) {
    if (!res || !Array.isArray(res.items)) return;
    var byId = {};
    res.items.forEach(function (o) {
      if (!o || !o.id) return;
      byId[String(o.id)] = {
        id: String(o.id), room: String(o.room || ""), msg: String(o.msg || ""),
        ms: Number(o.created_ms || 0) || ktMs(o.created_at), status: String(o.status || "pending"),
        error: String(o.error || "")
      };
    });
    var next = [], seen = {};
    ktState.sent.forEach(function (s) {
      var id = String(s.id), hit = byId[id];
      if (seen[id]) return;
      next.push(hit || s);
      seen[id] = 1;
    });
    Object.keys(byId).forEach(function (id) {
      if (seen[id]) return;
      next.push(byId[id]);
      seen[id] = 1;
    });
    next.sort(function (a, b) { return Number(a.ms || 0) - Number(b.ms || 0); });
    ktState.sent = next.slice(-200);
    ktWrite(KT_SENT_KEY, ktState.sent);
  }

  function ktSummaryHTML() {
    if (ktState.summaryBusy) return '<article class="kt-sum-card busy"><p>✦ 방 요약을 만들고 있습니다… (제미나이 · 그록)</p></article>';
    var s = ktState.room ? ktState.summary[ktState.room] : null;
    if (!s || !s.text) return "";
    return '<article class="kt-sum-card"><header><strong>✦ 방 요약</strong><span>' + esc(s.at ? ktTimeLabel(s.at) + " · 메시지 " + (s.count || 0) + "건" : "") +
      '</span><button type="button" id="kt-sum-clear" aria-label="요약 닫기">✕</button></header><div>' + mdToHTML(s.text) + "</div></article>";
  }

  /* ✨ 답장 초안 · 📌 할 일 추출 패널 — 초안은 칩, 할 일은 담당 선택 + 작업함 등록 버튼.
     ※ 칩은 입력창에 텍스트만 채운다. 전송은 사용자가 직접 눌러야 한다. */
  function ktDraftHTML() {
    var d = ktDraft, html = "";
    if (!ktState.room) return "";
    if (d.busy === "replies") html += '<div class="kt-draft-busy">✨ 답장 초안을 만드는 중…</div>';
    if (d.busy === "todos") html += '<div class="kt-draft-busy">📌 할 일을 뽑는 중…</div>';
    if (d.error) {
      html += '<p class="kt-draft-err" role="status">' + esc(d.error) +
        (d.failed ? ' <button type="button" class="kt-retry" data-kt-draft-retry="' + esc(d.failed) + '">↻ 다시 시도</button>' : "") + "</p>";
    }
    if (d.replies.length) {
      html += '<article class="kt-draft-card"><header><strong>✨ 답장 초안</strong><span>칩을 누르면 입력창에 채워집니다 · 전송은 직접</span>' +
        '<button type="button" class="kt-draft-x" data-kt-draft-close="replies" aria-label="답장 초안 닫기">✕</button></header><div class="kt-chips">';
      d.replies.forEach(function (r, i) {
        var picked = d.picked === i;
        html += '<button type="button" class="kt-chip-reply' + (picked ? " is-picked" : "") + '" data-kt-reply="' + i + '" aria-pressed="' + (picked ? "true" : "false") + '"><b>' + esc(r.label) + (picked ? " · 입력창에 넣음" : "") + "</b><span>" + esc(r.text) + "</span></button>";
      });
      html += "</div></article>";
    }
    if (d.todos.length || d.todoEmpty) {
      html += '<article class="kt-draft-card kt-draft-todos"><header><strong>📌 할 일 추출</strong><span>담당을 고르고 작업함에 넣으면 바로 접수됩니다</span>' +
        '<button type="button" class="kt-draft-x" data-kt-draft-close="todos" aria-label="할 일 목록 닫기">✕</button></header>';
      if (d.todoEmpty) html += '<p class="kt-draft-err">이 대화에서 챙길 일을 찾지 못했습니다.</p>';
      html += '<ul class="kt-todos">';
      d.todos.forEach(function (t, i) {
        var done = !!d.registered[t.task];
        var calDone = !!d.calRegistered[t.task];
        var target = ktTodoTarget(d.target[t.task]).key;
        var options = KT_TODO_TARGETS.map(function (o) {
          return '<option value="' + esc(o.key) + '"' + (target === o.key ? " selected" : "") + '>' + esc(o.label) + '</option>';
        }).join("");
        html += '<li class="kt-todo' + (done ? " is-done" : "") + '"><div class="kt-todo-main"><strong>' + esc(t.title) + "</strong><span>" + esc(t.task) + "</span></div>" +
          '<div class="kt-todo-acts"><select data-kt-todo-target="' + i + '" aria-label="작업함 담당"' + (done ? " disabled" : "") + '>' +
          options + "</select>" +
          '<button type="button" class="kt-todo-add" data-kt-todo-add="' + i + '"' + (done || d.busy === "todo:" + i ? " disabled" : "") + '>' +
          (done ? "✅ 접수됨" : d.busy === "todo:" + i ? "등록 중…" : "작업함 등록") + "</button>" +
          '<button type="button" class="kt-todo-cal' + (calDone ? " is-done" : "") + '" data-kt-todo-cal="' + i + '"' +
          (calDone ? " disabled" : "") + ' aria-label="일정으로 등록 — 확인창에서 날짜·시간을 고칩니다">' +
          (calDone ? "📅 접수됨" : "📅 일정 등록") + "</button></div></li>";
      });
      html += "</ul></article>";
    }
    return html;
  }

  function ktPaintDraft() {
    var box = document.getElementById("kt-draft");
    if (box) setHTML(box, ktDraftHTML());
  }

  function ktQueueText() {
    var c = (ktState.status && ktState.status.outbox_counts) || {};
    var waiting = (c.pending || 0) + (c.claimed || 0), failed = c.failed || 0;
    if (!waiting && !failed) return "";
    return "⏳ 공기폰 발신 대기 " + waiting + "건" + (failed ? " · 실패 " + failed + "건" : "");
  }
  /* 공기폰(메신저봇R) 생존 신호 — 서버 status 의 last_bridge_seen_at·bridge_silent_seconds 를 읽는다.
     15분 넘게 응답이 없거나(bridge_alert_active) 발신이 밀려 있으면 상단에 경고 배지를 띄운다. */
  function ktBridgeNotice() {
    var st = ktState.status || {};
    if (!st.last_bridge_seen_at) return "";
    var silent = Number(st.bridge_silent_seconds || 0);
    var limit = Number(st.bridge_silent_alert_seconds || 900);
    var stale = Number(st.stale_outbox_count || 0);
    if (!st.bridge_alert_active && !(silent >= limit)) return "";
    var mins = Math.max(1, Math.round(silent / 60));
    var text = "⚠️ 공기폰 연결 지연 (마지막 응답 " + mins + "분 전)";
    if (stale > 0) text += " · 미전송 " + stale + "건 대기";
    return text;
  }
  function ktChipText() {
    /* 오프라인이면 화면에 남은 것은 저장된 대화다 — '연결됨'이라고 말하지 않는다. */
    if (isOffline()) return "오프라인 · 저장된 대화";
    if (ktState.waking) return "서버 깨우는 중…";
    if (ktState.error) return "연결 오류";
    if (!ktState.status) return ktState.loading ? "연결 중…" : "대기";
    return "연결됨 · 받은 " + (ktState.status.inbound_count || 0) + "/" + (ktState.status.max_inbound || 200) + "건";
  }
  /* 네트워크가 끊긴 상태인지 — 문구·배지 색을 한 곳에서 같은 기준으로 정한다. */
  function isOffline() {
    return typeof navigator !== "undefined" && navigator.onLine === false;
  }
  /* 알림 줄(대기열·브리지 경고)은 같은 규칙으로 채운다 — 문구가 없으면 숨긴다. */
  function ktSetNotice(id, text) {
    var el = document.getElementById(id);
    if (!el) return;
    el.textContent = text || "";
    el.hidden = !text;
  }

  function kakaoHTML() {
    var html = '<div class="kt-shell' + (ktState.mobileOpen ? " kt-open" : "") + '" id="kt-shell">';
    html += '<header class="kt-head"><span class="kt-logo" aria-hidden="true">💬</span><div class="kt-head-t">' +
      '<h2>카톡 <span class="kt-chip' + (ktState.error ? " is-error" : "") + '" id="kt-chip">' + esc(ktChipText()) + "</span></h2>" +
      '<p>메신저봇R 브릿지로 받은 카톡 · 보낸 메시지는 공기폰이 전송합니다</p></div>' +
      '<div class="kt-head-actions"><button type="button" class="b-icon-btn" id="kt-refresh" title="새로고침" aria-label="카톡 새로고침">⟳</button>' +
      '<button type="button" class="p-close" id="kt-close" aria-label="카톡 닫기">✕</button></div></header>';
    var bridgeNotice = ktBridgeNotice();
    html += '<p class="kt-bridge" id="kt-bridge" role="status"' + (bridgeNotice ? "" : " hidden") + ">" + esc(bridgeNotice) + "</p>";
    html += '<p class="kt-wake" id="kt-wake"' + (ktState.waking ? "" : " hidden") + '>⏳ Render 서버를 깨우는 중입니다 · 보통 20~40초 걸립니다</p>';
    html += '<div class="kt-body"><aside class="kt-rooms-col" aria-label="카톡방 목록"><div class="kt-search">' +
      '<label class="sr" for="kt-search">카톡방 검색</label><input id="kt-search" type="search" placeholder="방 이름 · 메시지 검색" value="' + esc(ktState.query) + '" autocomplete="off" /></div>' +
      '<div class="kt-rooms" id="kt-rooms">' + ktRoomsHTML() + "</div></aside>";
    html += '<section class="kt-chat-col" aria-label="카톡 대화"><div class="kt-room-head">' +
      '<button type="button" class="kt-back" id="kt-back" aria-label="방 목록으로">←</button>' +
      '<div class="kt-room-title"><strong id="kt-room-title">' + esc(ktState.room || "카톡") + "</strong>" +
      '<span id="kt-room-sub">' + (ktState.room ? "최근 메시지 " + ktTimeline().length + "건" : "방을 선택하세요") + "</span></div>" +
      '<button type="button" class="kt-star" id="kt-star" title="즐겨찾기" aria-label="즐겨찾기 고정" aria-pressed="' + (ktState.fav.indexOf(ktState.room) >= 0 ? "true" : "false") + '">' +
      (ktState.fav.indexOf(ktState.room) >= 0 ? "★" : "☆") + "</button>" +
      '<button type="button" class="kt-sum-btn" id="kt-sum-btn"' + (ktState.room ? "" : " disabled") + ' title="방 요약">✦ 요약</button></div>';
    html += '<div class="kt-sum" id="kt-sum">' + ktSummaryHTML() + "</div>";
    html += '<div class="kt-thread" id="kt-thread">' + ktThreadHTML() + "</div>";
    html += '<div class="kt-tools"><button type="button" class="kt-tool" id="kt-suggest-btn"' + (ktState.room ? "" : " disabled") + '>✨ 답장 초안</button>' +
      '<button type="button" class="kt-tool" id="kt-todo-btn"' + (ktState.room ? "" : " disabled") + '>📌 할 일 추출</button></div>';
    html += '<div class="kt-draft" id="kt-draft">' + ktDraftHTML() + "</div>";
    html += '<form class="kt-form" id="kt-form" autocomplete="off"><label class="sr" for="kt-input">보낼 메시지</label>' +
      '<textarea id="kt-input" rows="1" maxlength="4000" placeholder="' + (ktState.room ? esc(ktState.room) + "에 보낼 메시지" : "방을 고르면 보낼 수 있습니다") + '"' + (ktState.room ? "" : " disabled") + "></textarea>" +
      '<button type="submit" id="kt-send"' + (ktState.room ? "" : " disabled") + ">전송</button></form>" +
      '<p class="kt-queue" id="kt-queue"' + (ktQueueText() ? "" : " hidden") + ">" + esc(ktQueueText()) + "</p></section></div></div>";
    return html;
  }

  function ktPaint() {
    if (!sel || sel.type !== "kakao") return;
    var thread = document.getElementById("kt-thread");
    if (thread) {
      var near = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 160, keep = thread.scrollTop;
      setHTML(thread, ktThreadHTML());
      if (!near) thread.scrollTop = keep;
    }
    var rooms = document.getElementById("kt-rooms");
    if (rooms) setHTML(rooms, ktRoomsHTML());
    var blank = document.getElementById("kt-wake");
    if (blank) blank.hidden = !ktState.waking;
    var sum = document.getElementById("kt-sum");
    if (sum) setHTML(sum, ktSummaryHTML());
    ktPaintDraft();
    var title = document.getElementById("kt-room-title");
    if (title) title.textContent = ktState.room || "카톡";
    var sub = document.getElementById("kt-room-sub");
    if (sub) sub.textContent = ktState.room ? "최근 메시지 " + ktTimeline().length + "건" : "방을 선택하세요";
    var star = document.getElementById("kt-star");
    if (star) { var on = ktState.fav.indexOf(ktState.room) >= 0; star.textContent = on ? "★" : "☆"; star.setAttribute("aria-pressed", on ? "true" : "false"); }
    var chip = document.getElementById("kt-chip");
    if (chip) { chip.textContent = ktChipText(); chip.classList.toggle("is-error", !!ktState.error || isOffline()); }
    var queue = ktQueueText();
    ktSetNotice("kt-queue", ktState.error ? "⚠ " + ktState.error : queue);
    ktSetNotice("kt-bridge", ktBridgeNotice());
    var shell = document.getElementById("kt-shell");
    if (shell) shell.classList.toggle("kt-open", !!ktState.room && (!!ktState.mobileOpen || !isMobile));
    var input = document.getElementById("kt-input"), send = document.getElementById("kt-send"), sumBtn = document.getElementById("kt-sum-btn");
    if (input) { input.disabled = !ktState.room; input.placeholder = ktState.room ? ktState.room + "에 보낼 메시지" : "방을 고르면 보낼 수 있습니다"; }
    if (send) { send.disabled = !ktState.room || ktState.sending; send.textContent = ktState.sending ? "…" : "전송"; }
    if (sumBtn) sumBtn.disabled = !ktState.room;
    var sugBtn = document.getElementById("kt-suggest-btn"), todoBtn = document.getElementById("kt-todo-btn");
    if (sugBtn) sugBtn.disabled = !ktState.room || !!ktDraft.busy;
    if (todoBtn) todoBtn.disabled = !ktState.room || !!ktDraft.busy;
  }

  function ktScrollThread(force) {
    var thread = document.getElementById("kt-thread");
    if (thread && force) thread.scrollTop = thread.scrollHeight;
  }

  function ktMarkSeen(room) {
    var top = 0;
    ktState.roomMessages.forEach(function (m) { top = Math.max(top, ktMs(m.received_ms || m.received_at)); });
    if (!room || !top) return;
    ktState.seen[room] = Math.max(Number(ktState.seen[room] || 0), top);
    ktWrite(KT_SEEN_KEY, ktState.seen);
  }

  /* 네트워크 실패를 사용자가 바로 이해할 수 있는 한 문장으로 바꾼다.
     Render 무료 서버는 잠들면 5xx·시간초과가 나므로 그 경우를 따로 안내한다. */
  function ktErrText(err, fallback) {
    var msg = String((err && err.message) || "").trim();
    if (isOffline()) return "오프라인입니다 · 인터넷이 연결되면 자동으로 다시 시도합니다";
    if (err && err.name === "AbortError") return "응답이 너무 늦습니다 · 서버가 깨어나는 중일 수 있어요, 다시 시도해 주세요";
    var status = Number(err && err.status) || 0;
    if (status >= 500) return "서버가 잠시 응답하지 않습니다(콜드 스타트일 수 있음) · 잠시 뒤 다시 시도해 주세요";
    if (!status && /Failed to fetch|NetworkError|Load failed|fetch/i.test(msg)) return "서버에 연결하지 못했습니다 · 다시 시도해 주세요";
    return (msg || fallback || "연결하지 못했습니다").slice(0, 120);
  }

  /* 잠든 Render를 깨워 한 번 더 기다릴 가치가 있는 실패인지 — 시간초과·5xx·네트워크 자체 실패.
     끊긴 회선이면 기다릴 서버가 없다: 45초 '깨우는 중'을 붙잡지 않고 곧바로 오프라인을 알린다. */
  function ktCanWake(err) {
    if (!err) return false;
    if (isOffline()) return false;
    if (err.name === "AbortError") return true;
    var status = Number(err.status) || 0;
    if (status >= 500) return true;
    return !status && /Failed to fetch|NetworkError|Load failed/i.test(String(err.message || ""));
  }

  /* ── 카톡 브릿지 서버 선택 (이중화 v2) ─────────────────────────────────────────
     공기폰 메신저봇R v3 은 `kakao-server.json` 의 `active`(main=us·sub)를 읽어 붙을 서버를 고른다.
     화면의 카톡 프록시(`/api/office/kakao/*`)도 같은 파일을 따라야 수신함·발신 큐가 한 서버에 모인다.
     · 30초 메모리 캐시 — 20초 폴링마다 파일을 다시 받지 않는다(파일은 sw.js 가 캐시하지 않는다).
     · 주소는 **us·sub 두 개만** 받는다 — 설정 파일이 오염돼도 오피스 세션 토큰이 다른 곳으로 가지 않게.
     · 파일을 못 읽으면 마지막으로 확인된 서버, 한 번도 못 읽었으면 us.
       (전환 전 카톡 브릿지가 살아 있는 곳이 us 다. 다른 비서실 API 의 기본값 sub 와 다른 이유다 —
        이 리졸버는 카톡 브릿지 호출에만 붙는다.)
     ────────────────────────────────────────────────────────────────────────── */
  var KT_BRIDGE_CFG_URL = "kakao-server.json";
  var KT_BRIDGE_CFG_TTL_MS = 30000;
  var KT_BRIDGE_CFG_TIMEOUT_MS = 5000;
  var KT_BRIDGE_US = "https://ai-debate-room-us.onrender.com";
  var KT_BRIDGE_SUB = "https://ai-debate-room-sub.onrender.com";
  var KT_BRIDGE_SERVERS = [KT_BRIDGE_US, KT_BRIDGE_SUB];
  var ktBridge = { base: "", at: 0, pending: null };

  /* 허용 서버인가 — 값은 목록의 표준 문자열로 돌려준다(대소문자·끝 슬래시·기본 포트만 흡수).
     `https://ai-debate-room-us.onrender.com.evil.example` 같은 덧붙임은 origin 이 달라 걸린다. */
  function ktBridgeAllowed(url) {
    var origin;
    try { origin = new URL(String(url == null ? "" : url).trim()).origin; } catch (e) { return ""; }
    for (var i = 0; i < KT_BRIDGE_SERVERS.length; i++) {
      if (origin.toLowerCase() === KT_BRIDGE_SERVERS[i].toLowerCase()) return KT_BRIDGE_SERVERS[i];
    }
    return "";
  }

  /* 설정 객체 → 쓸 서버 주소. 모양이 어긋나거나 허용 밖 주소면 ""(판단은 부르는 쪽이 한다). */
  function ktBridgePick(cfg) {
    if (!cfg || typeof cfg !== "object") return "";
    var servers = cfg.servers;
    if (!servers || typeof servers !== "object") return "";
    var active = String(cfg.active == null ? "" : cfg.active).trim();
    if (!active) return "";
    return ktBridgeAllowed(servers[active]);
  }

  /* 카톡 프록시를 보낼 서버 — 30초 캐시, 동시 호출은 한 번의 읽기를 나눠 쓴다. */
  function ktBridgeBase() {
    var now = Date.now();
    if (ktBridge.base && now - ktBridge.at < KT_BRIDGE_CFG_TTL_MS) return Promise.resolve(ktBridge.base);
    if (ktBridge.pending) return ktBridge.pending;
    var lastGood = ktBridge.base || KT_BRIDGE_US;
    ktBridge.pending = fetchWithTimeout(KT_BRIDGE_CFG_URL, { cache: "no-store", credentials: "same-origin" }, KT_BRIDGE_CFG_TIMEOUT_MS)
      .then(function (resp) {
        /* 못 받았으면(404·5xx·오프라인) 지난 확인값을 쓴다 — 전환 직후 일시 실패로 옛 서버에
           다시 붙어 발신이 두 갈래로 갈라지는 편보다, 마지막으로 맞춘 서버에 붙는 편이 안전하다. */
        if (!resp || !resp.ok) return { base: lastGood };
        return resp.text().then(function (raw) {
          var cfg = null;
          try { cfg = raw ? JSON.parse(raw) : null; } catch (e) { cfg = null; }
          var picked = ktBridgePick(cfg);
          /* 값이 이상하면(파싱 실패·허용 밖 주소) 지난 값을 버리고 기본값 us 로 물러선다. */
          return picked ? { base: picked } : { base: KT_BRIDGE_US, discard: true };
        });
      })
      .catch(function () { return { base: lastGood }; })
      .then(function (out) {
        ktBridge.base = out.discard ? "" : out.base;
        ktBridge.at = out.discard ? 0 : Date.now();
        ktBridge.pending = null;
        return out.base;
      });
    return ktBridge.pending;
  }

  function ktApi(path, options, timeoutMs) {
    var opts = options || {};
    var headers = { "Accept": "application/json" };
    officeAuthHeaders(headers);
    if (opts.body != null) headers["Content-Type"] = "application/json";
    opts.headers = headers;
    opts.cache = "no-store";
    /* 카톡 브릿지 호출만 `kakao-server.json` 이 고른 서버로 간다. 다른 비서실 API
       (`/api/office/chat`·에이전트방 등)는 지금처럼 loadBrainCfg().apiUrl 을 쓴다. */
    return ktBridgeBase().then(function (base) {
      return fetchWithTimeout(String(base || KT_BRIDGE_US).replace(/\/+$/, "") + path, opts, timeoutMs || KT_TIMEOUT_MS);
    }).then(function (resp) {
      return resp.text().then(function (raw) {
        var json = null;
        try { json = raw ? JSON.parse(raw) : null; } catch (e) {}
        if (!resp.ok || !json || json.ok === false) {
          var status = resp.status;
          var err = new Error(status === 401
            ? "오피스 세션이 만료됐습니다 · 새로고침 후 다시 로그인해 주세요"
            : ((json && (json.message || json.error)) || ("서버 응답 " + status)));
          err.status = status;
          throw err;
        }
        return json;
      });
    });
  }

  /* Render 무료 서버는 15분 쉬면 잠에서 깨는 데 20~40초 걸린다.
     짧게 먼저 찧어 보고, 시간초과·5xx·네트워크 실패면 '깨우는 중'으로 알린 뒤
     더 길게 한 번 더 기다린다. 두 번째도 실패하면 화면이 원인과 재시도를 보여 준다. */
  function ktStatusOnce() {
    return ktApi("/api/office/kakao/status", null, KT_WAKE_TIMEOUT_MS).catch(function (err) {
      if (!ktCanWake(err)) throw err;
      ktState.waking = true;
      ktPaint();
      return ktApi("/api/office/kakao/status", null, KT_WAKE_WAIT_MS).then(function (st) {
        ktState.waking = false;
        return st;
      }, function (err2) {
        ktState.waking = false;
        throw err2;
      });
    });
  }

  function ktLoad(opts) {
    if (!isUnlocked()) return Promise.resolve();
    var force = !!(opts && opts.forceRoom);
    /* 폴링·탭 전환·새로고침·online 복귀가 겹치면 요청이 두 벌 나가 상태(깨우는 중·오류/연결됨)가
       서로를 덮어썼다. 진행 중이면 새 요청을 만들지 않고, 강제 새로고침만 **끝난 뒤 한 번** 다시 받는다.
       (예전엔 force 요청을 그대로 보내 같은 순간에 두 벌이 돌았다.) */
    if (ktState.loading) {
      if (force) ktState.reloadQueued = true;
      return ktState.loadPromise || Promise.resolve();
    }
    ktState.loading = true;
    ktState.reloadQueued = false;
    if (!ktState.status) ktPaint();
    var run = ktStatusOnce()
      .then(function (st) {
        ktState.status = st;
        if (st && typeof st.kakao_version === "string") ktState.kakaoVersion = st.kakao_version;
        ktState.waking = false;
        return Promise.all([
          ktApi("/api/office/kakao/inbox?limit=200"),
          ktApi("/api/office/kakao/outbox?limit=100").catch(function () { return null; })
        ]);
      })
      .then(function (res) {
        ktState.messages = Array.isArray(res[0].messages) ? res[0].messages : [];
        ktMergeOutbox(res[1]);
        ktState.loadedAt = hhmm();
        ktState.error = "";
        ktState.listError = "";
        ktState.loading = false;
        if (!ktState.room) {
          var rows = ktRoomRows(), pick = ktState.fav[0] || (rows.length ? rows[0].room : "");
          if (pick && !isMobile) ktState.room = pick;
        }
        ktPaint();
        if (ktState.room && (force || !ktState.roomMessages.length)) ktLoadRoom(ktState.room);
        else if (ktState.room && (!isMobile || ktState.mobileOpen)) ktMarkSeen(ktState.room);
      })
      .catch(function (err) {
        ktState.loading = false;
        ktState.waking = false;
        /* 빈 방 목록에 "아직 카톡이 없다"고 거짓말하지 않도록 원인을 따로 남긴다. */
        ktState.listError = ktErrText(err, "카톡 방 목록을 불러오지 못했습니다");
        ktState.error = ktState.listError;
        ktPaint();
      })
      .then(function () {
        /* 진행 중에 들어온 새로고침 요청은 한 번만 따라붙는다 — 연속해도 요청은 늘지 않는다. */
        if (!ktState.reloadQueued) return;
        ktState.reloadQueued = false;
        return ktLoad({ forceRoom: true });
      });
    ktState.loadPromise = run;
    return run;
  }

  function ktLoadRoom(room) {
    if (!room) return;
    /* 같은 방을 이미 불러오는 중이면(폴링+방 클릭) 요청을 겹쳐 보내지 않는다. */
    if (room === ktState.room && ktState.roomLoading) return;
    if (ktState.room !== room) ktClearDraft();
    ktState.room = room;
    ktState.roomLoading = true;
    ktState.roomError = "";
    ktState.olderError = "";
    ktPaint();
    ktState.hasMore = false;
    return ktApi("/api/office/kakao/inbox?room=" + encodeURIComponent(room) + "&limit=" + KT_INBOX_LIMIT + "&include_archive=1")
      .then(function (res) {
        if (ktState.room !== room) return;
        ktState.roomMessages = Array.isArray(res.messages) ? res.messages : [];
        ktState.hasMore = !!res.has_more;
        ktState.roomLoading = false;
        ktState.roomError = "";
        ktState.error = "";
        if (!isMobile || ktState.mobileOpen) ktMarkSeen(room);
        ktPaint();
        ktScrollThread(true);
        return ktApi("/api/office/kakao/outbox?room=" + encodeURIComponent(room) + "&limit=100")
          .then(function (out) {
            if (ktState.room !== room) return;
            ktMergeOutbox(out);
            ktPaint();
          })
          .catch(function () {});
      })
      .catch(function (err) {
        if (ktState.room !== room) return;
        ktState.roomLoading = false;
        ktState.roomError = ktErrText(err, "대화를 불러오지 못했습니다");
        ktState.error = ktState.roomError;
        ktPaint();
      });
  }

  /* 위로 더: 가장 오래된 메시지보다 이전 것을 서버(메모리+아카이브)에서 가져와 붙인다. */
  function ktLoadOlder() {
    var room = ktState.room;
    if (!room || ktState.olderLoading) return;
    var oldest = 0;
    ktState.roomMessages.forEach(function (m) {
      var ms = ktMs(m.received_ms || m.received_at);
      if (ms && (!oldest || ms < oldest)) oldest = ms;
    });
    if (!oldest) { ktState.hasMore = false; ktPaint(); return; }
    ktState.olderLoading = true;
    ktState.olderError = "";
    ktPaint();
    ktApi("/api/office/kakao/inbox?room=" + encodeURIComponent(room) + "&limit=" + KT_INBOX_LIMIT + "&include_archive=1&before=" + (oldest + 1))
      .then(function (res) {
        if (ktState.room !== room) return;
        var known = {}, merged = [];
        ktState.roomMessages.forEach(function (m) { known[String(m.id)] = 1; merged.push(m); });
        (Array.isArray(res.messages) ? res.messages : []).forEach(function (m) {
          if (!known[String(m.id)]) { known[String(m.id)] = 1; merged.push(m); }
        });
        merged.sort(function (a, b) { return ktMs(a.received_ms || a.received_at) - ktMs(b.received_ms || b.received_at); });
        var added = merged.length - ktState.roomMessages.length;
        ktState.roomMessages = merged;
        ktState.olderLoading = false;
        ktState.olderError = "";
        ktState.hasMore = !!res.has_more && added > 0;
        ktPaint();
        if (!added) pushToast("더 불러올 이전 대화가 없습니다");
      })
      .catch(function (err) {
        if (ktState.room !== room) return;
        ktState.olderLoading = false;
        /* 무한 로딩으로 두지 않는다 — 버튼 자리에 원인과 재시도를 남긴다. */
        ktState.olderError = ktErrText(err, "이전 대화를 불러오지 못했습니다");
        ktState.hasMore = true;
        ktPaint();
        pushToast("❌ " + ktState.olderError.slice(0, 90), "kakao-history-fail");
      });
  }

  function ktSend(raw) {
    var msg = String(raw || "").trim(), room = ktState.room;
    if (!room) { pushToast("💬 먼저 카톡방을 골라 주세요"); return; }
    if (!msg) return;
    /* 응답 전에 Enter 가 한 번 더 들어오면 같은 메시지가 두 번 예약된다 — 첫 요청이 끝날 때까지 막는다. */
    if (ktState.sending) return;
    ktState.sending = true;
    var btn = document.getElementById("kt-send");
    if (btn) { btn.disabled = true; btn.textContent = "…"; }
    ktApi("/api/office/kakao/send", { method: "POST", body: JSON.stringify({ room: room, msg: msg }) })
      .then(function (res) {
        ktState.sent.push({
          id: res.id || "out-" + Date.now(), room: room, msg: msg, ms: Date.now(),
          status: String(res.status || "pending"), error: ""
        });
        ktState.sent = ktState.sent.slice(-200);
        ktWrite(KT_SENT_KEY, ktState.sent);
        var input = document.getElementById("kt-input");
        if (input) input.value = "";
        ktState.error = "";
        ktPaint();
        ktScrollThread(true);
        pushToast("💬 " + room + " · 발송을 예약했습니다");
        /* 잠시 뒤: 공기폰이 가져갔는지(전송 중), 보냈는지(발송 완료) 서버 이력으로 확인한다. */
        setTimeout(function () {
          if (!isUnlocked()) return;
          ktApi("/api/office/kakao/status").then(function (st) { ktState.status = st; ktPaint(); }).catch(function () {});
          ktApi("/api/office/kakao/outbox?room=" + encodeURIComponent(room) + "&limit=100")
            .then(function (out) { ktMergeOutbox(out); ktPaint(); }).catch(function () {});
        }, 2500);
      })
      .catch(function (err) { pushToast("❌ " + ktErrText(err, "전송 예약에 실패했습니다").slice(0, 90), "kakao-send-schedule-fail"); })
      .then(function () {
        ktState.sending = false;
        var b = document.getElementById("kt-send");
        if (b) { b.disabled = !ktState.room; b.textContent = "전송"; }
      });
  }

  function ktToggleFav() {
    var room = ktState.room;
    if (!room) return;
    var i = ktState.fav.indexOf(room);
    if (i >= 0) ktState.fav.splice(i, 1); else ktState.fav.unshift(room);
    ktState.fav = ktState.fav.slice(0, 20);
    ktWrite(KT_FAV_KEY, ktState.fav);
    ktPaint();
    pushToast(i >= 0 ? "⭐ 즐겨찾기에서 뺐습니다" : "⭐ 즐겨찾기 맨 위에 고정했습니다");
  }

  function ktSummarize() {
    var room = ktState.room;
    if (!room || ktState.summaryBusy) return;
    var items = ktTimeline();
    if (!items.length) { pushToast("요약할 대화가 없습니다"); return; }
    var lines = [], used = 0;
    for (var i = items.length - 1; i >= 0; i--) {
      var line = (items[i].dir === "out" ? "나" : items[i].sender) + ": " + String(items[i].text).replace(/\s+/g, " " ).slice(0, 200);
      if (used + line.length > 5200) break;
      lines.unshift(line); used += line.length + 1;
    }
    ktState.summaryBusy = true;
    ktPaint();
    var cfg = loadBrainCfg(), headers = { "Content-Type": "application/json" };
    officeAuthHeaders(headers);
    fetchWithTimeout(cfg.apiUrl.replace(/\/+$/, "") + "/api/office/chat", {
      method: "POST", headers: headers, cache: "no-store",
      body: JSON.stringify({
        message: "카카오톡 방 '" + room + "'의 최근 대화를 정리해 주세요. ① 무슨 이야기인지 2~3줄 ② 내가 답해야 할 것 ③ 일정·할 일이 있으면 날짜와 함께. 대화에 없는 내용은 지어내지 마세요.\n\n[대화]\n" + lines.join("\n"),
        history: [], mode: "chat", round: 1, stream: false, use_search: false, use_obsidian: false
      })
    }, KT_SUM_TIMEOUT_MS).then(function (resp) {
      return resp.json().then(function (j) {
        if (!resp.ok || !j || j.ok === false) throw new Error((j && (j.message || j.error)) || "요약 서버 응답 " + resp.status);
        return j;
      });
    }).then(function (j) {
      var replies = Array.isArray(j.replies) ? j.replies : [];
      var last = replies.length ? replies[replies.length - 1] : null;
      if (!last || !last.text) throw new Error("요약 결과가 비어 있습니다");
      ktState.summary[room] = { text: String(last.text), at: Date.now(), count: items.length, model: last.model || last.name || "" };
      ktWrite(KT_SUM_KEY, ktState.summary);
      ktState.summaryBusy = false;
      ktPaint();
      pushToast("✦ 방 요약을 만들었습니다");
    }).catch(function (err) {
      ktState.summaryBusy = false;
      ktPaint();
      pushToast("❌ " + String((err && err.message) || "요약하지 못했습니다").slice(0, 90), "kakao-summary-fail");
    });
  }

  /* 방을 바꾸거나 닫을 때는 이전 방의 초안·할 일을 버린다(대화가 섞여 보이지 않게). */
  function ktClearDraft() {
    ktDraft.replies = []; ktDraft.todos = []; ktDraft.todoEmpty = false;
    ktDraft.busy = ""; ktDraft.error = ""; ktDraft.failed = ""; ktDraft.target = {}; ktDraft.registered = {};
    ktDraft.calRegistered = {};
    closeCalendar();
    ktPaintDraft();
  }

  /* 한쪽 카드만 닫는다 — 다른 카드(초안/할 일)는 그대로 둔다. */
  function ktCloseDraft(kind) {
    if (kind === "todos") { ktDraft.todos = []; ktDraft.todoEmpty = false; }
    else { ktDraft.replies = []; }
    ktDraft.error = ""; ktDraft.failed = "";
    ktPaint();
  }

  /* ✨ 답장 초안 — 서버는 후보만 만들고 발송하지 않는다. 받은 후보는 칩으로만 보여 준다.
     응답이 늦게 오는 사이 사용자가 방을 바꿨다면, 다른 사람에게 보낼 초안이 새 방에 뜨지 않도록 버린다. */
  function ktSuggestReplies() {
    var room = ktState.room;
    if (!room || ktDraft.busy) return;
    ktDraft.replies = []; ktDraft.error = ""; ktDraft.failed = ""; ktDraft.picked = -1; ktDraft.busy = "replies";
    ktPaint();
    ktApi("/api/office/kakao/suggest-replies", { method: "POST", body: JSON.stringify({ room: room }) }, KT_DRAFT_TIMEOUT_MS)
      .then(function (res) {
        if (ktState.room !== room) return;   /* 방을 바꾸면 늦게 온 후보를 버린다 */
        ktDraft.busy = "";
        ktDraft.replies = (Array.isArray(res.replies) ? res.replies : []).filter(function (r) { return r && String(r.text || "").trim(); });
        if (!ktDraft.replies.length) { ktDraft.error = "답장 후보를 받지 못했습니다."; ktDraft.failed = "replies"; }
        ktPaint();
        if (ktDraft.replies.length) pushToast("✨ 답장 후보 " + ktDraft.replies.length + "개 · 칩을 눌러 입력창에 채우세요");
      })
      .catch(function (err) {
        if (ktState.room !== room) return;
        ktDraft.busy = "";
        ktDraft.failed = "replies";
        ktDraft.error = "❌ " + ktErrText(err, "답장 초안을 만들지 못했습니다");
        ktPaint();
      });
  }

  /* 칩 → 입력창에 텍스트만 채우고 포커스. 절대 자동 전송(ktSend)하지 않는다. */
  function ktFillReply(index) {
    var r = ktDraft.replies[index], input = document.getElementById("kt-input");
    if (!r || !input) return;
    input.value = String(r.text || "");
    input.focus();
    try { input.setSelectionRange(input.value.length, input.value.length); } catch (e) {}
    ktDraft.picked = index;
    ktPaintDraft();
    pushToast("✍️ 입력창에 채웠어요 · 확인하고 직접 전송하세요");
    blip(760, 0.04);
  }

  /* 📌 할 일 추출 — 후보만 받아 두고, 작업함 등록은 행별 버튼으로 하나씩 한다.
     초안과 같은 이유로, 응답 전에 방을 바꿨다면 늦게 온 후보를 버린다. */
  function ktExtractTodos() {
    var room = ktState.room;
    if (!room || ktDraft.busy) return;
    ktDraft.todos = []; ktDraft.todoEmpty = false; ktDraft.registered = {}; ktDraft.target = {};
    ktDraft.calRegistered = {};
    ktDraft.error = ""; ktDraft.failed = ""; ktDraft.busy = "todos";
    ktPaint();
    ktApi("/api/office/kakao/extract-todos", { method: "POST", body: JSON.stringify({ room: room }) }, KT_DRAFT_TIMEOUT_MS)
      .then(function (res) {
        if (ktState.room !== room) return;   /* 방을 바꾸면 늦게 온 후보를 버린다 */
        ktDraft.busy = "";
        ktDraft.todos = (Array.isArray(res.todos) ? res.todos : []).filter(function (t) { return t && String(t.task || "").trim(); });
        ktDraft.todoEmpty = !ktDraft.todos.length;
        ktPaint();
        if (ktDraft.todos.length) pushToast("📌 챙길 일 " + ktDraft.todos.length + "개 · 담당을 고르고 작업함에 넣으세요");
      })
      .catch(function (err) {
        if (ktState.room !== room) return;
        ktDraft.busy = "";
        ktDraft.failed = "todos";
        ktDraft.error = "❌ " + ktErrText(err, "할 일을 뽑지 못했습니다");
        ktPaint();
      });
  }

  /* 할 일 → 기존 작업함 등록 경로(postTask, Apps Script doPost)를 그대로 재쓴다.
     담당별 접두사는 AGENT_ROOM_PREFIX 한 곳에서 가져온다 — 자비스는 없음, 서브봇 [서브봇],
     우현피클 [우현피클], 3대장 릴레이는 [릴레이 1단계: 우현피클→자비스→서브봇→자비스]. */
  function ktAddTodo(index) {
    var t = ktDraft.todos[index];
    if (!t || !t.task || ktDraft.registered[t.task] || ktDraft.busy) return;
    var pick = ktTodoTarget(ktDraft.target[t.task]);
    var text = AGENT_ROOM_PREFIX[pick.key] + t.task;
    ktDraft.busy = "todo:" + index;
    ktPaint();
    postTask(text, taskPostRoom(pick.key, "ceo"), function (ok) {
      ktDraft.busy = "";
      if (!ok) {
        pushToast("❌ 작업함 등록 실패 · 연결을 확인해 주세요", "task-send-fail");
        ktPaint();
        return;
      }
      ktDraft.registered[t.task] = pick.key;
      ktPaint();
      refreshTasksSoon();
      pushToast(pick.toast);
      addLive(pick.live + " 작업함 접수 · " + String(t.title || t.task).slice(0, 40), "task");
    });
  }

  /* 📅 카톡 할 일 → 일정 등록 확인 시트.
     목록 버튼은 모달만 열고, 작업함 POST 는 시트의 '등록'을 눌렀을 때만 나간다(자동 등록 금지).
     참석자 초대·외부 발송은 하지 않고, 서브봇 워커가 구글 캘린더에 넣는다. */
  var calModal = document.getElementById("cal-modal");
  var calState = { key: "", busy: false, source: "kt" };

  function kstToday() {
    var k = kst();
    return k.y + "-" + pad2(k.m) + "-" + pad2(k.d);
  }

  /* ===== 입력 경계(레드팀 R16) — 화면에서 받은 값을 작업함 한 줄로 옮기기 전에 다듬는다.
     작업함 행은 `[서브봇] CALENDAR_ADD {JSON}` 처럼 한 줄 명령이고 워커가 줄 단위로 읽는다.
     제목·메모에 개행·제어문자·줄바꿈 유니코드가 섞이면 한 행이 둘로 갈라져 다른 명령을
     끼워 넣을 수 있으므로, 여기서 한 줄로 접는다(값은 지우지 않고 공백으로 바꾼다). */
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

  /* 실제 달력 날짜만 통과 — 2026-02-31·2026-13-01·전각 숫자는 거절한다. */
  function calDateOk(value) {
    var text = String(value || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
    var y = Number(text.slice(0, 4)), m = Number(text.slice(5, 7)), d = Number(text.slice(8, 10));
    if (y < 2000 || y > 2100) return false;
    var at = new Date(Date.UTC(y, m - 1, d));
    return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d;
  }

  function calTimeOk(value) {
    return /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(String(value || ""));
  }

  /* 일정 payload — 모든 문자열을 한 줄로 접고 길이를 자른 뒤 JSON 한 줄로 만든다. */
  function calPayload(title, date, time, memo) {
    return {
      title: oneLine(title, 80),
      date: String(date || "").trim(),
      time: String(time || "").trim(),
      memo: oneLine(memo, 500)
    };
  }

  function calTaskText(payload) {
    return "[서브봇] CALENDAR_ADD " + JSON.stringify(payload);
  }

  /* 작업함 행 번호 — 숫자만. 개행·`#`·공백이 섞이면 다른 행 명령을 끼워 넣을 수 있다. */
  function taskIdOk(value) {
    return /^[0-9]{1,12}$/.test(String(value || "").trim());
  }

  /* 수동 실행 키 — 허용 목록(safe_run.json)의 키 모양만 통과시킨다. */
  function safeRunKey(value) {
    var key = String(value || "");
    return /^[a-z0-9][a-z0-9_-]{0,31}$/.test(key) ? key : "";
  }

  function briefDateOk(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ""));
  }

  function calError(text) {
    var el = document.getElementById("cal-err");
    if (!el) return;
    el.textContent = text || "";
    el.hidden = !text;
  }

  /* 날짜·시간이 있는 후보면 그 값으로, 없으면 오늘 날짜·종일로 채운다(사용자가 고칠 수 있다). */
  /* 일정 시트를 여는 한 곳 — 카톡 할 일(kt)과 경품 마감(prize)이 같은 폼·같은 접수 경로를 쓴다.
     source 는 '어디서 열었나'만 구분하고, 검문·payload·POST 는 그대로 공유한다. */
  function openCalendarSheet(opts) {
    var o = opts || {};
    if (!calModal || calState.busy) return false;
    calState.key = o.key || "";
    calState.source = o.source === "prize" ? "prize" : "kt";
    var chip = document.getElementById("cal-chip");
    if (chip) chip.textContent = calState.source === "prize" ? "🎁 경품 마감" : "📅 일정";
    var titleEl = document.getElementById("cal-summary");
    var dateEl = document.getElementById("cal-date");
    var timeEl = document.getElementById("cal-time");
    var memoEl = document.getElementById("cal-memo");
    if (titleEl) titleEl.value = String(o.title || "").slice(0, 80);
    if (dateEl) dateEl.value = o.date || kstToday();
    if (timeEl) timeEl.value = o.time || "";
    if (memoEl) memoEl.value = String(o.memo || "").slice(0, 500);
    calError("");
    var submit = document.getElementById("cal-submit");
    if (submit) submit.disabled = false;
    calModal.hidden = false;
    calModal.classList.add("open");
    if (titleEl) titleEl.focus();
    return true;
  }

  function ktOpenCalendar(index) {
    var t = ktDraft.todos[index];
    if (!t || !calModal || calState.busy) return;
    var when = String(t.when || "");
    var date = /^\d{4}-\d{2}-\d{2}/.test(when) ? when.slice(0, 10) : "";
    var time = when.length >= 16 ? when.slice(11, 16) : "";
    calState.key = t.task;
    openCalendarSheet({
      source: "kt", key: t.task,
      title: String(t.title || t.task).slice(0, 80),
      date: date || kstToday(), time: time, memo: String(t.task).slice(0, 500)
    });
  }

  function closeCalendar() {
    if (!calModal) return;
    calState.key = "";
    calModal.classList.remove("open");
    calModal.hidden = true;
  }

  function ktSubmitCalendar() {
    if (calState.busy || !calState.key) return;
    var payload = calPayload(
      (document.getElementById("cal-summary") || {}).value,
      (document.getElementById("cal-date") || {}).value,
      (document.getElementById("cal-time") || {}).value,
      (document.getElementById("cal-memo") || {}).value
    );
    var title = payload.title;
    if (!title) { calError("제목을 적어 주세요."); return; }
    if (!calDateOk(payload.date)) { calError("날짜를 골라 주세요."); return; }
    if (payload.time && !calTimeOk(payload.time)) { calError("시간은 HH:MM 형식이어야 합니다."); return; }
    /* 경품 마감이면 원본 키를 함께 싣는다 — 작업함 행이 제목과 무관한 정본 키를 남겨,
       다른 기기에서 제목이 달라도 같은 마감으로 막힌다(Round 45). */
    if (calState.source === "prize" && calState.key) {
      var prizeTag = oneLine(calState.key, 120);
      payload.prize_key = prizeTag;
      /* 시트를 연 뒤 다른 기기가 먼저 접수했을 수 있다 — 보내기 직전에 한 번 더 본다. */
      var lateBlocked = prizeCalTaskState("", "", prizeTag);
      if (lateBlocked) {
        calError(lateBlocked === "done" ? "이미 접수된 마감입니다" : "이미 접수 중인 마감입니다");
        paintSsalPrizes();
        return;
      }
    }
    var text = calTaskText(payload);
    var key = calState.key;
    calState.busy = true;
    var submit = document.getElementById("cal-submit");
    var endBusy = beginBusyButton(submit, "접수 중…", "📅 등록");
    calError("");
    postTask(text, "ceo", function (ok) {
      calState.busy = false;
      endBusy();
      if (!ok) { calError("등록 요청을 보내지 못했습니다 · 연결을 확인해 주세요"); return; }
      var source = calState.source;
      closeCalendar();
      if (source === "prize") {
        markPrizeCalDone(key);
        paintSsalPrizes();
        refreshTasksSoon();
        pushToast("🎁 경품 마감을 일정으로 접수했어요 · 서브봇 워커가 캘린더에 넣습니다");
        addLive("🎁 경품 마감 일정 접수 · " + title.slice(0, 40), "task");
        return;
      }
      ktDraft.calRegistered[key] = true;
      ktPaint();
      refreshTasksSoon();
      pushToast("📅 일정 등록을 접수했어요 · 서브봇 워커가 캘린더에 넣습니다");
      addLive("📅 일정 등록 접수 · " + title.slice(0, 40), "task");
    });
  }

  if (calModal) {
    calModal.addEventListener("click", function (ev) { if (ev.target === calModal) closeCalendar(); });
    var calCloseBtn = document.getElementById("cal-close");
    if (calCloseBtn) calCloseBtn.addEventListener("click", closeCalendar);
    var calCancelBtn = document.getElementById("cal-cancel");
    if (calCancelBtn) calCancelBtn.addEventListener("click", closeCalendar);
    var calForm = document.getElementById("cal-form");
    if (calForm) calForm.addEventListener("submit", function (ev) { ev.preventDefault(); ktSubmitCalendar(); });
    /* ESC — 이 모달만 닫는다. 뒤의 작업 상세 모달·패널 핸들러는 그대로 둔다. */
    document.addEventListener("keydown", function (ev) {
      if (ev.key !== "Escape" || ev.isComposing) return;
      if (calModal.hidden) return;
      ev.preventDefault();
      closeCalendar();
    });
  }

  function bindKakaoEvents() {
    var shell = document.getElementById("kt-shell");
    if (!shell) return;
    shell.addEventListener("click", function (ev) {
      var t = ev.target;
      var roomBtn = t && t.closest ? t.closest("[data-kt-room]") : null;
      if (roomBtn) { ktState.mobileOpen = true; ktLoadRoom(roomBtn.getAttribute("data-kt-room")); blip(760, 0.04); return; }
      if (t.closest("#kt-back")) { ktState.mobileOpen = false; ktPaint(); return; }
      if (t.closest("#kt-star")) { ktToggleFav(); return; }
      if (t.closest("#kt-sum-btn")) { ktSummarize(); return; }
      if (t.closest("#kt-suggest-btn")) { ktSuggestReplies(); return; }
      if (t.closest("#kt-todo-btn")) { ktExtractTodos(); return; }
      var draftX = t.closest("[data-kt-draft-close]");
      if (draftX) { ktCloseDraft(draftX.getAttribute("data-kt-draft-close")); return; }
      var draftRetry = t.closest("[data-kt-draft-retry]");
      if (draftRetry) {
        if (draftRetry.getAttribute("data-kt-draft-retry") === "todos") ktExtractTodos(); else ktSuggestReplies();
        return;
      }
      var replyChip = t.closest("[data-kt-reply]");
      if (replyChip) { ktFillReply(Number(replyChip.getAttribute("data-kt-reply"))); return; }
      var addBtn = t.closest("[data-kt-todo-add]");
      if (addBtn) { ktAddTodo(Number(addBtn.getAttribute("data-kt-todo-add"))); return; }
      var calBtn = t.closest("[data-kt-todo-cal]");
      if (calBtn) { ktOpenCalendar(Number(calBtn.getAttribute("data-kt-todo-cal"))); return; }
      if (t.closest("#kt-sum-clear")) { delete ktState.summary[ktState.room]; ktWrite(KT_SUM_KEY, ktState.summary); ktPaint(); return; }
      if (t.closest("#kt-older")) { ktLoadOlder(); blip(720, 0.04); return; }
      if (t.closest("#kt-older-retry")) { ktLoadOlder(); blip(720, 0.04); return; }
      if (t.closest("#kt-room-retry")) { ktLoadRoom(ktState.room); blip(720, 0.04); return; }
      if (t.closest("#kt-retry")) { ktState.listError = ""; ktPaint(); ktLoad({ forceRoom: true }); blip(700, 0.04); return; }
      if (t.closest("#kt-refresh")) {
        var ktRefreshBtn = t.closest("#kt-refresh");
        var endKtBusy = beginBusyButton(ktRefreshBtn, "…", "⟳");
        var pending = ktLoad({ forceRoom: true });
        if (pending && pending.then) pending.then(endKtBusy, endKtBusy); else endKtBusy();
        blip(700, 0.04);
        return;
      }
      if (t.closest("#kt-close")) { showScreen("dashboard"); return; }
    });
    var search = document.getElementById("kt-search");
    if (search) search.addEventListener("input", function () {
      ktState.query = search.value;
      var box = document.getElementById("kt-rooms");
      if (box) setHTML(box, ktRoomsHTML());
    });
    /* 할 일 행의 담당 선택은 다시 그려져도 유지되도록 상태에 기억한다. */
    shell.addEventListener("change", function (ev) {
      var picker = ev.target && ev.target.closest ? ev.target.closest("[data-kt-todo-target]") : null;
      if (!picker) return;
      var item = ktDraft.todos[Number(picker.getAttribute("data-kt-todo-target"))];
      if (item) ktDraft.target[item.task] = ktTodoTarget(picker.value).key;
    });
    var form = document.getElementById("kt-form");
    if (form) form.addEventListener("submit", function (ev) { ev.preventDefault(); var inp = document.getElementById("kt-input"); ktSend(inp ? inp.value : ""); });
    var input = document.getElementById("kt-input");
    if (input) input.addEventListener("keydown", function (ev) {
      if (ev.key !== "Enter" || ev.shiftKey || ev.isComposing) return;
      ev.preventDefault(); ktSend(input.value);
    });
  }

  /* 카톡 화면이 열려 있을 때만 20초마다 status 의 kakao_version 만 확인하고,
     바뀐 경우에만 전체를 받는다(signal-first, Render 대역폭 절감).
     버전이 없거나(구서버) 조회가 실패하면 기존처럼 전체 fetch 로 폴백한다. */
  function ktPollSignal() {
    if (!ktState.status || ktState.listError || ktState.kakaoVersion === null) {
      ktLoad({ forceRoom: !!ktState.room });
      return;
    }
    ktApi("/api/office/kakao/status").then(function (st) {
      if (!st || typeof st.kakao_version !== "string" || st.kakao_version !== ktState.kakaoVersion) {
        ktLoad({ forceRoom: !!ktState.room });
      }
    }).catch(function () { ktLoad({ forceRoom: !!ktState.room }); });
  }

  function ktStartPolling() {
    if (ktState.timer) return;
    ktState.timer = setInterval(function () {
      if (document.hidden || !isUnlocked()) return;
      if (document.documentElement.dataset.view !== "kakao") return;
      if (!sel || sel.type !== "kakao") return;
      ktPollSignal();
    }, KT_POLL_MS);
  }

  /* 탭을 떠날 때 폴링을 끄고, 다시 열 때 ktStartPolling 이 한 벌만 새로 건다. */
  function ktStopPolling() {
    if (!ktState.timer) return;
    clearInterval(ktState.timer);
    ktState.timer = 0;
  }

  function ktOpen() {
    ktStartPolling();
    if (ktState.status && ktState.messages.length) { ktPaint(); if (ktState.room) ktLoadRoom(ktState.room); return; }
    ktLoad();
  }

  function renderPanel() {
    if (!sel) {
      setHTML(panelBody, emptyStateHTML("p-empty", "방이나 비서를 누르면 상세 정보가 여기에 표시됩니다."));
      panelBody.classList.remove("b-panel");
      return;
    }
    if (sel.type === "agent") {
      setHTML(panelBody, agentHTML(sel.id));
    } else if (sel.type === "tasks") {
      setHTML(panelBody, tasksHTML());
      bindTaskFilters();
      paintTasksBackoff();
    } else if (sel.type === "groupchat") {
      setHTML(panelBody, groupChatHTML());
      bindGroupChatEvents();
    } else if (sel.type === "kakao") {
      setHTML(panelBody, kakaoHTML());
      bindKakaoEvents();
    } else {
      setHTML(panelBody, roomHTML(sel.id));
    }
    bindTaskRows(panelBody);
    /* 카톡 화면만 대화 영역을 스크롤시키고 입력바를 아래에 고정한다(M-4) */
    panelBody.classList.toggle("b-panel", sel.type === "kakao");
    var close = document.getElementById("p-close");
    if (close) close.addEventListener("click", function () { closePanel(); });
    if (isMobile && sel.type !== "groupchat" && sel.type !== "kakao") panel.scrollTop = 0;
  }

  var gcRedirecting = false;
  /* 좁은·넓은 화면 모두 '피클 대화'는 전용 화면으로 연다(다른 화면에서 패널로 뜨지 않게) */
  function openPanel(target) {
    if (target && target.type === "groupchat" && !gcRedirecting && document.documentElement.dataset.view !== "chat") {
      gcRedirecting = true;
      showScreen("chat");
      gcRedirecting = false;
      return;
    }
    var opener = document.activeElement;
    panelOpener = opener && opener !== document.body && opener !== document.documentElement ? opener : null;
    sel = target;
    panel.classList.toggle("brain-wide", !!(target && target.type === "groupchat"));
    renderPanel();
    if (isMobile) {
      panel.hidden = false;
      panel.classList.add("open");
      backdrop.hidden = false;
    } else {
      panel.hidden = false;
    }
  }

  function closePanel() {
    var closed = sel;
    var wasOpen = !panel.hidden || panel.classList.contains("open");
    panel.classList.remove("open");
    panel.classList.remove("brain-wide");
    if (isMobile) {
      backdrop.hidden = true;
      setTimeout(function () { if (!panel.classList.contains("open")) { /* 유지 */ } }, 260);
    } else {
      panel.hidden = true;
    }
    sel = null;
    renderPanel();
    /* 카톡 패널을 닫으면 20초 폴링도 함께 며춘다(다시 열 때 ktOpen 이 새로 건다). */
    if (closed && closed.type === "kakao") ktStopPolling();
    /* 피클 대화 화면에서 다른 패널(작업함 등)을 닫으면 대화 화면으로 돌아온다 */
    if (closed && closed.type !== "groupchat" && document.documentElement.dataset.view === "chat") {
      showScreen("chat");
      return;
    }
    /* 포커스가 패널 안(또는 body)에 남아 있을 때만 연 곳으로 되돌린다. */
    var back = panelOpener;
    panelOpener = null;
    if (!wasOpen || !back || !back.isConnected || typeof back.focus !== "function") return;
    var active = document.activeElement;
    if (!active || active === document.body || panel.contains(active)) {
      try { back.focus(); } catch (e) {}
    }
  }

  var panelBtn = $("panel-btn");
  panelBtn.addEventListener("click", function () {
    if (isMobile) {
      if (panel.classList.contains("open")) closePanel();
      else openPanel(sel || { type: "agent", id: "jarvis" });
      return;
    }
    if (panel.hidden) {
      panel.hidden = false;
      openPanel(sel || { type: "agent", id: "jarvis" });
    } else {
      closePanel();
    }
  });

  /* 도구 더보기 메뉴 — 상단 툴 8개를 유지하려고 사운드·테마를 메뉴로 옮겼다
     (2차 회의 합의: 9번째 버튼을 밀어 넣지 말고 메뉴로 정리). */
  var moreBtn = $("more-btn");
  var toolsMenu = $("tools-menu");
  function closeToolsMenu() {
    if (!toolsMenu || toolsMenu.hidden) return;
    toolsMenu.hidden = true;
    if (moreBtn) moreBtn.setAttribute("aria-expanded", "false");
  }
  if (moreBtn && toolsMenu) {
    moreBtn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      var willOpen = toolsMenu.hidden;
      toolsMenu.hidden = !willOpen;
      moreBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
      blip(640, 0.04);
    });
    document.addEventListener("click", function (ev) {
      if (toolsMenu.hidden) return;
      if (toolsMenu.contains(ev.target) || moreBtn.contains(ev.target)) return;
      closeToolsMenu();
    });
    document.addEventListener("keydown", function (ev) {
      if (ev.key !== "Escape" || ev.isComposing || ev.defaultPrevented) return;
      if (toolsMenu.hidden) return;
      ev.preventDefault();
      closeToolsMenu();
    });
  }

  /* ESC — 작업 모달·도구 메뉴가 열려 있으면 각자의 핸들러에 먼저 양보하고,
     상세 패널은 읽는 중일 때만 닫는다. 입력 중인 초안은 지키기 위해
     내용이 있는 입력 요소에 포커스가 있으면 닫지 않는다. */
  document.addEventListener("keydown", function (ev) {
    if (ev.key !== "Escape" || ev.isComposing) return;
    /* 앞선 핸들러(작업 모달·도구 메뉴)가 이 키를 이미 처리했으면 패널은 건드리지 않는다 */
    if (ev.defaultPrevented) return;
    if (taskModal && !taskModal.hidden) return;
    if (toolsMenu && !toolsMenu.hidden) return;
    if (panel.hidden && !panel.classList.contains("open")) return;
    /* 피클 대화 화면 자체는 ESC로 닫지 않는다(상단 탭으로 이동) — 다른 패널만 닫힌다 */
    if (sel && sel.type === "groupchat" && document.documentElement.dataset.view === "chat") return;
    /* 카톡 화면은 ESC로 대시보드로 돌아간다 */
    if (document.documentElement.dataset.view === "kakao") { showScreen("dashboard"); return; }
    var t = ev.target;
    var editing = t && t !== panel && panel.contains(t) &&
      (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
    if (editing) {
      var draft = typeof t.value === "string" ? t.value : (t.textContent || "");
      if (draft.trim()) return;
    }
    closePanel();
  });

  /* 피클 대화 진입 버튼 */
  var groupChatBtn = $("group-chat-btn");
  if (groupChatBtn) {
    /* 모바일은 상단 도구바 폭을 보존하고, 하단 상태 목록의 별도 진입점을 사용 */
    if (document.documentElement.dataset.layout === "mobile") groupChatBtn.style.display = "none";
    groupChatBtn.addEventListener("click", function () {
      showScreen("chat");
      blip(780, 0.05);
    });
  }

  var homeWorkBtn = $("home-work-btn"), homeNewsBtn = $("home-news-btn"), workHome = $("work-home");
  function showScreen(name){
    var root=document.documentElement;
    root.dataset.view=name==="chat"?"chat":name==="news"?"news":"dash";
    if(name==="kakao")root.dataset.view="kakao";
    /* 카톡 화면을 떠나면(대시보드·소식·피클 대화 모두) 20초 폴링을 멈춘다. */
    if(name!=="kakao")ktStopPolling();
    document.querySelectorAll(".office-nav [data-screen]").forEach(function(b){b.classList.toggle("active",b.getAttribute("data-screen")===name);});
    if(name==="chat"){openPanel({type:"groupchat",id:"groupchat"});var gi=document.getElementById("gc-input");if(gi)setTimeout(function(){gi.focus();},30);else if(input)input.focus();}
    else if(name==="kakao"){if(!(sel&&sel.type==="kakao"))openPanel({type:"kakao",id:"kakao"});ktOpen();}
    else if(!panel.hidden||panel.classList.contains("open"))closePanel();
    if(workHome)workHome.hidden=name!=="dashboard";
  }
  if(homeWorkBtn)homeWorkBtn.addEventListener("click",function(){showScreen("chat");});
  if(homeNewsBtn)homeNewsBtn.addEventListener("click",function(){showScreen("news");});
  var dashNewsBtn=$("dash-news-btn");if(dashNewsBtn)dashNewsBtn.addEventListener("click",function(){showScreen("news");});
  document.querySelectorAll(".office-nav [data-screen]").forEach(function(b){b.addEventListener("click",function(){showScreen(b.getAttribute("data-screen"));blip(700,0.04);});});
    var dashTasksBtn = $("dash-tasks-btn");
  if (dashTasksBtn) dashTasksBtn.addEventListener("click", function () { openPanel({ type: "tasks", id: "tasks" }); loadTasks(); blip(740, 0.05); });

  /* 작업함 패널 버튼 */
  var tasksBtn = $("tasks-btn");
  if (tasksBtn) {
    tasksBtn.addEventListener("click", function () {
      taskFilter = "all";
      openPanel({ type: "tasks", id: "tasks" });
      loadTasks();
      blip(740, 0.05);
    });
  }

  /* 🩷 우현피클 작업함 바로가기 — 우현피클에게 보낸 지시와 답변만 채팅처럼 */
  var uwonBtn = $("uwon-btn");
  if (uwonBtn) {
    uwonBtn.addEventListener("click", function () {
      taskFilter = "uwon";
      openPanel({ type: "tasks", id: "tasks" });
      loadTasks();
      blip(780, 0.05);
    });
  }

  backdrop.addEventListener("click", function () {
    closePanel();
    panel.hidden = true;
  });

  /* 모바일 하단 부서 상태 */
  function buildMobileStatus() {
    var el = $("mstatus");
    if (!el) return;
    /* 다시 그릴 때 사용자가 보던 스크롤 위치를 잃지 않는다(4차 회의 A-1 가드). */
    var keepTop = el.scrollTop || 0;
    setHTML(el, "");
    var gc = document.createElement("button");
    gc.type = "button";
    gc.setAttribute("data-ms", "groupchat");
    setHTML(gc, '<i style="background:#7fd4ff"></i>' +
      '<span class="ms-room">🥒 피클 대화</span>' +
      '<span class="ms-bubble">질문·업무 지시·답변</span>');
    el.appendChild(gc);

    /* 행 클릭은 목록 컨테이너에서 한 번만 받는다(4차 회의 A-2 가드).
       다시 그려도 리스너가 쌓이지 않고, 새로 만든 버튼도 그대로 동작한다. */
    if (!el.getAttribute("data-ms-bound")) {
      el.setAttribute("data-ms-bound", "1");
      el.addEventListener("click", function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest("button[data-ms]") : null;
        if (!btn || !el.contains(btn)) return;
        if (btn.getAttribute("data-ms") === "groupchat") {
          openPanel({ type: "groupchat", id: "groupchat" });
        }
      });
    }

    var tl = (data && data.timeline) || [];
    if (tl.length) {
      var box = document.createElement("div");
      box.className = "ms-timeline";
      var h = "<h3>오늘의 기록</h3><ul>";
      tl.forEach(function (t) {
        var room = roomData(t.room);
        h += "<li><time>" + esc(t.time) + "</time><span>" + esc(t.text) + "</span></li>";
      });
      h += "</ul>";
      setHTML(box, h);
      el.appendChild(box);
    }
    if (keepTop) el.scrollTop = keepTop;
  }

  /* ===================== 10. 라이브 로그 · 토스트 ===================== */

  var liveEl = $("live-log");
  var toastEl = $("toast");
  var toastTimer = null;
  /* Round 51 — 토스트 상태 훅. 문구는 3.2초 뒤 사라지고 다른 알림이 덮으므로, e2e 가 `#toast`
     글자를 한 번 읽어 "안 떴다"를 확인하면 타이밍·중복 알림에 흔들린다(부정 단언은 특히 위험하다 —
     확인 전에 다른 토스트가 덮으면 통과해 버린다). 마지막·최근 토스트를 값으로 남겨 테스트가
     "무슨 일이 있었나"를 지속 신호로 본다(화면 동작·문구는 그대로, 읽기 전용 진단만 추가). */
  var toastState = { seq: 0, last: null, log: [] };
  var TOAST_LOG_MAX = 5;
  /* Round 52 — 토스트 프라이버시 경계·사건 코드.
     Round 51 의 `__office.toast()` 는 실사용 화면에도 남는 읽기 전용 진단인데, 최근 5개 토스트의
     **문구 원문**을 그대로 돌려주었다. 토스트에는 서버 응답·커밋 오류·업로드 실패 사유가 섞이므로
     확장·주입 스크립트가 `window.__office` 를 훑어 화면에 3.2초만 뜨는 문구를 계속 읽어 갈 수 있었다.
     지금은 문구(`text`)를 `?e2e=1` 로 연 테스트 표면에서만 돌려주고, 실사용에는 사건 코드
     (`kind`·`code`)만 남긴다. 문구가 바뀌어도 e2e·진단이 같은 사건을 가리킨다.
     문구에 섞이는 자격 증명 모양(질의 token=·Bearer·API 키)은 화면에도 남기지 않는다. */
  var TOAST_TEXT_MAX = 240;
  function toastKindOf(message) {
    var s = String(message || "");
    if (s.indexOf("❌") === 0) return "error";
    if (s.indexOf("⚠") === 0) return "warn";
    if (s.indexOf("✅") === 0) return "ok";
    if (s.indexOf("🛑") === 0) return "action";
    return "info";
  }
  function toastDetail(text) {
    var s = String(text == null ? "" : text)
      .replace(/[\u0000-\u001f\u007f]+/g, " ")
      .replace(/\s{2,}/g, " ")
      .trim();
    s = s.replace(/([?&](?:token|key|code|secret|password|pw|access_token|refresh_token)=)[^&\s]*/gi, "$1***");
    s = s.replace(/\b(Bearer|token|apikey|api_key)\s+[A-Za-z0-9._~+\/-]{12,}/gi, "$1 ***");
    s = s.replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{30,})\b/g, "***");
    return s.length > TOAST_TEXT_MAX ? s.slice(0, TOAST_TEXT_MAX - 1) + "…" : s;
  }

  function addLive(text, kind) {
    var li = document.createElement("li");
    li.className = kind || "";
    setHTML(li, "<time>" + hhmm() + "</time><span>" + esc(text) + "</span>");
    liveEl.insertBefore(li, liveEl.firstChild);
    while (liveEl.children.length > 3) liveEl.removeChild(liveEl.lastChild);
  }

  /* `code` 는 사건 코드(선택) — 문구 대신 안정된 이름으로 e2e·진단이 같은 일을 가리킨다. */
  function pushToast(text, code) {
    var message = toastDetail(text);
    var kind = toastKindOf(message);
    toastState.seq += 1;
    toastState.last = { text: message, seq: toastState.seq, at: Date.now(), kind: kind, code: String(code || "") };
    toastState.log.push(toastState.last);
    if (toastState.log.length > TOAST_LOG_MAX) toastState.log.splice(0, toastState.log.length - TOAST_LOG_MAX);
    toastEl.textContent = message;
    /* 상태 속성 — DOM 만 보는 e2e·디버깅이 "몇 번째·보이는 중·무슨 사건"을 읽는다(문구가 바뀌어도 안정). */
    toastEl.setAttribute("data-toast-seq", String(toastState.seq));
    toastEl.setAttribute("data-toast-state", "shown");
    toastEl.setAttribute("data-toast-kind", kind);
    toastEl.setAttribute("data-toast-code", toastState.last.code);
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove("show");
      toastEl.setAttribute("data-toast-state", "hidden");
    }, 3200);
  }

  function pushSessionLog(roomId, text, state) {
    if (!session[roomId]) session[roomId] = [];
    session[roomId].unshift({ time: hhmm(), text: text, state: state || "done", fresh: true });
    if (session[roomId].length > 14) session[roomId].length = 14;
    if (sel) {
      var ch = sel.type === "agent" ? charById(sel.id) : null;
      var target = sel.type === "room" ? sel.id : (ch ? ch.room : null);
      if (target === roomId) renderPanel();
    }
  }

  /* ===================== 11. 업무 지시 =====================
     지시는 모두 피클(자비스)이 받는다. 키워드별 연출 규칙(RULES)·가상 연출(dispatchCommand)은
     실제 작업함 등록과 무관한 화면 흉내였으므로 2026-12-05 Round 42 에서 제거했다. */

  /* ===================== 11.5 업무 서버 연결 상태 ===================== */

  var brainStatus = { checked: false, ok: false, pinRequired: false, pinValid: true, msg: "연결 확인 중…" };
  /* 배포 상태 — `/health` 의 `office_health_state`·`office_health_reason` (Round 62).
     계약 `office_health` 가 정본이고, 화면은 **이 목록 안의 값만** 그린다. 모르는 상태·사유는
     버린다(서버가 새 값을 내보내도 화면이 이상한 문구를 만들지 않게). 상태는 셋뿐이다:
       ok           — 창 안 배포 표식이 있다(정상)
       empty_window — 표식이 원래 0개(장애 아님, 설정 화면에만 표시)
       degraded     — 서버가 표식 처리(수집·분할)에 실패했다(사용자에게 알린다)
     사유는 사람 문장이 아니라 짧은 코드다 — 문장을 그리면 로그·진단 문구가 바뀔 때마다 화면이 흔들린다. */
  /* 상태·사유 목록은 계약 생성 모듈이 정본이다 — 손 사본을 두지 않는다(Round 63). */
  var OFFICE_HEALTH_STATES = contractList("office_health_states");
  var OFFICE_HEALTH_REASONS = contractList("office_health_reasons");
  /* Round 83 — 기동 워밍(`state_key_warm`) 사유 → 조치 코드. 계약 v19 의 한 표가 정본이고,
     화면은 그 코드로만 안내 문구를 고른다(표에 없는 사유·코드는 그리지 않는다). */
  var OFFICE_HEALTH_WARM_ACTIONS = (SSAL_CONTRACT.office_health_warm_actions &&
    typeof SSAL_CONTRACT.office_health_warm_actions === "object")
    ? SSAL_CONTRACT.office_health_warm_actions : {};
  var OFFICE_HEALTH_WARM_CODES = contractList("office_health_warm_action_codes");
  var OFFICE_HEALTH_WARM_PARTIAL = (typeof SSAL_CONTRACT.office_health_warm_partial_action === "string")
    ? SSAL_CONTRACT.office_health_warm_partial_action : "";
  /* 알림 정책 — 언제 알리고(notify)·언제 조용하고(quiet)·언제 복구를 알리는가(recover),
     이력은 몇 개까지 남기는가. 계약 `office_health.alerts` 가 정본이다(Round 63). */
  var OFFICE_HEALTH_ALERTS = (SSAL_CONTRACT.office_health_alerts && typeof SSAL_CONTRACT.office_health_alerts === "object")
    ? SSAL_CONTRACT.office_health_alerts : {};
  /* 서버 관측 시각(`office_health_at`)의 채택 범위 — 계약 `office_health.server_at` 이 정본이다(Round 66).
     화면은 숫자를 손으로 적지 않고 이 값만 읽는다. 계약이 없거나 모양이 틀리면 0 으로 물러나
     서버 시각을 채택하지 않는다(클라이언트 시각 사용 — 안전한 쪽). */
  var OFFICE_HEALTH_SERVER_AT = (SSAL_CONTRACT.office_health_server_at && typeof SSAL_CONTRACT.office_health_server_at === "object")
    ? SSAL_CONTRACT.office_health_server_at : null;
  /* 화면 문구 표 — 상태·이력·실패 문구가 흩어져 있으면 같은 사건을 두 이름으로 그리거나 한쪽만
     고치게 된다(Round 66). 배포 상태와 관련해 화면이 그리는 문장은 모두 이 한 표에서 나온다.
     `{reason}` 은 계약이 아는 사유 코드로만 채워지고, 모르면 `reasonUnknown` 이다. */
  var HEALTH_TEXT = {
    pending: "배포 상태 확인 중…",
    unknown: "배포 상태 확인 불가 · 알 수 없는 응답 코드",
    noContract: "계약 모듈 없음 · 배포 상태를 확인할 수 없습니다",
    historyEmpty: "상태 이력 없음",
    historyPrefix: "최근 상태: ",
    /* 한 줄에 하나씩 — 예전에는 ' · ' 로 이어 붙여 8줄이 한 문단으로 뭉개졌다. 좁은 화면에서
       어디가 한 관측인지 읽기 어렵고, 긴 목록이 설정 상자를 밀어냈다(Round 67). */
    historyJoin: "\n",
    reasonUnknown: "사유 미상",
    /* Round 83 — 기동 워밍 안내. **조치 코드**(계약 `state_key_warm.actions`) → 한 문장.
       코드는 계약이 정하고 문장은 화면이 만든다 — `/health` 는 공개 응답이라 서버가 문장을 만들지
       않는다. 표에 없는 코드는 그리지 않고 `warmUnknown` 으로 물러난다. */
    warm: {
      set_token: "서버 토큰(OBSIDIAN_GITHUB_TOKEN) 설정을 확인하세요",
      check_network: "GitHub 연결이 불안정합니다 · 잠시 뒤 자동으로 다시 확인합니다",
      run_snapshot: "볼트에 상태 파일이 아직 없습니다 · 상태 스냅샷을 한 번 실행하세요",
      check_branch: "볼트의 state 브랜치가 보이지 않습니다 · 동기화 상태를 확인하세요",
      check_repo_access: "볼트 저장소 접근 권한을 확인하세요(저장소 이름·토큰 권한)"
    },
    warmFailed: "볼트 상태 감시 실패",
    warmPartial: "볼트 상태 일부 실패",
    warmShapeHead: "볼트 상태 응답 이상",
    warmShape: "서버가 보낸 점검 결과의 모양이 올바르지 않습니다 · 서버 배포를 확인해 주세요",
    warmUnknown: "볼트 상태를 점검하지 못했습니다",
    /* 설정 화면 한 줄 — 계약 상태 셋. */
    state: {
      ok: "배포 상태 정상",
      empty_window: "배포 표식 없음 · 장애 아님(표식이 원래 0개)",
      degraded: "배포 상태 이상 · 처리 실패({reason})"
    },
    /* 이력 한 줄 — 상태 이름과 (아는) 사유 코드만. */
    stateHistory: {
      ok: "정상",
      empty_window: "표식 없음 · 장애 아님",
      degraded: "이상({reason})"
    },
    /* 클라이언트가 본 실패 — 짧은 이력 이름과 설정 화면 문구를 한 항목에 둔다. */
    error: {
      shape: { history: "응답 모양 오류", text: "배포 상태 확인 실패 · 응답 모양이 계약과 다릅니다" },
      network: { history: "연결 실패 · 서버 응답 없음", text: "배포 상태 확인 실패 · 서버 응답 없음" },
      http: { history: "연결 실패 · 서버 오류", text: "배포 상태 확인 실패 · 서버가 오류로 답했습니다" }
    }
  };
  function healthTextFill(template, reason) {
    /* 함수 치환 — 사유 문자열에 `$&` 같은 치환 패턴이 들어와도 문장이 바뀌지 않게. */
    return template.replace("{reason}", function () { return reason || HEALTH_TEXT.reasonUnknown; });
  }
  function healthStateText(state, reason) {
    var template = HEALTH_TEXT.state[state];
    return template ? healthTextFill(template, reason) : HEALTH_TEXT.unknown;
  }
  /* Round 83 — 워밍 안내. `warm` 은 `/health` 의 `state_key_warm` 중 화면이 그리는 값만 담는다:
     시도했는가·실패 수·부분 실패·사유·조치 코드. 상태(배포 표식)와 다른 사건이므로 한 칸에 섞지 않는다. */
  var officeHealth = { checked: false, state: "", reason: "", error: "", stateKeyAlarm: false,
    warm: { attempted: false, failed: 0, partial: false, reason: "", action: "", shape: false } };
  /* 마지막으로 **서버가 답한** 상태 — 모양 오류가 끼어도 복구 알림(degraded → ok)의 출발점을
     잃지 않게 한다(Round 65). 이력의 항목 구분에는 쓰지 않는다(그건 `error` 의 몫). */
  var officeHealthLastState = "";
  var officeHealthPending = false;
  /* 늦게 도착한 옛 응답이 새 응답을 덮지 않게 — 요청 순번(Round 64). */
  var officeHealthSeq = 0;
  var officeHealthApplied = 0;
  /* 상태 이력 — 같은 상태가 이어지는 동안에는 쌓지 않고, 상태나 사유가 바뀐 관측만 남긴다.
     `empty_window` 도 이력에는 남긴다(장애는 아니지만 "그때 표식이 0개였다"는 사실은 이력이다). */
  var OFFICE_HEALTH_HISTORY_KEY = "jabis-office-health-history-v1";
  var officeHealthHistory = [];
  var officeHealthHistoryLoaded = false;
  /* 이력 검문 상수 (Round 64) — `localStorage` 는 손님 코드가 닿는 자리다. 확장·주입 스크립트·
     옛 버전이 남긴 값이 그대로 설정 화면 문구가 되므로, 읽을 때 **시각·상태·사유**를 검문한다.
       - 시각: 2024-01-01 이전이거나 계약 `future_seconds` 보다 미래인 관측은 버린다(위조·시계 오차).
       - 상태: 계약의 상태 목록 밖은 버린다(모르는 값이 문구가 되지 않게).
       - 사유: 그 상태의 계약 사유 코드만 남긴다(자유 문장·`<img onerror>` 같은 문자열 차단).
       - 배열: 마지막 200개만 본다(오염된 거대 배열이 화면을 멈추지 않게). */
  var HEALTH_HISTORY_MIN_AT = Date.UTC(2024, 0, 1);
  var HEALTH_HISTORY_RAW_MAX = 200;
  var HEALTH_TEXT_MAX = 24;
  /* 여러 탭이 같은 상태 변화를 동시에 보면 토스트가 탭 수만큼 뜬다 — 최근 알림 하나를 적어 두고
     같은 사건이 60초 안에 또 오면 띄우지 않는다(Round 64). */
  var HEALTH_NOTIFY_KEY = "jabis-office-health-notify-v1";
  var HEALTH_NOTIFY_DEDUPE_MS = 60 * 1000;
  /* 상태 변화 알림은 부팅 1회 확인으로는 알 수 없다 — 화면이 보일 때만 주기적으로 더 본다.
     Round 64 — 고정 10분 대신 **실패하면 두 배씩 늘리고 60분에서 멈춘다**(지수 백오프). 무료
     서버를 깨우지 않으려는 시도가 실패를 반복할 때 10분마다 계속 두드리지 않게. */
  var HEALTH_POLL_BASE_MS = 10 * 60 * 1000;
  var HEALTH_POLL_MAX_MS = 60 * 60 * 1000;
  var HEALTH_POLL_JITTER = 0.1;
  var healthPoll = { failures: 0, delay: HEALTH_POLL_BASE_MS, lastAt: 0, nextAt: 0, timer: null };
  /* 서버가 본 관측 시각(`office_health_at`)을 이력 시각으로 쓴다 — 클라이언트 `Date.now()` 하나에만
     기대지 않게(Round 65). 다만 서버 시계가 크게 틀린 값(연도 오타·테스트 목)을 그대로 믿으면
     이력이 미래/과거로 검문되므로, 계약 `office_health.server_at` 의 과거·미래 창 안일 때만
     채택하고 아니면 클라이언트 시각으로 물러난다(Round 66 — 범위 값은 계약이 정본).
     과거 1시간은 9시간(KST/UTC 혼동)을 채택하지 않을 만큼 짧고, 화면이 늦게 열려도 서버 관측을
     살릴 만큼 넉넉하다. */
  function healthServerAtLimit(name) {
    if (!OFFICE_HEALTH_SERVER_AT) return 0;
    var seconds = Number(OFFICE_HEALTH_SERVER_AT[name]);
    if (!isFinite(seconds) || seconds < 0) return 0;
    return Math.round(seconds * 1000);
  }
  var HEALTH_SERVER_AT_PAST_MS = healthServerAtLimit("past_seconds");
  var HEALTH_SERVER_AT_FUTURE_MS = healthServerAtLimit("future_seconds");
  /* 이력 검문의 미래 허용치도 **같은 계약 상수**(`future_seconds`)를 쓴다 — 방금 채택한 서버
     시각이 이력에서 다시 잘리지 않게(Round 67). 예전에는 5분을 따로 적어 두어, `future_seconds`
     를 바꾸면 두 값이 조용히 갈라지는 암묵 결합이 있었다. */
  /* 계약이 없거나 `future_seconds` 가 모자라면 위 값이 0 이 된다 — 그러면 방금 남긴 이력이
     "지금보다 1ms 미래"라는 이유로 전부 잘려 이력이 비고, 서버 시각 채택도 조용히 꺼진다.
     계약 결손은 서버 장애와 다른 사건이므로 화면 전체를 멈추지 않고, 이력 검문만 안전한
     기본값(5분)으로 물러난다(Round 68). 서버 시각을 **채택**하는 쪽은 아래 `healthServerAt`
     이 창이 둘 다 양수일 때만 허용한다 — 기본값으로 남의 시계를 믿지는 않는다. */
  var HEALTH_HISTORY_SKEW_FALLBACK_MS = 5 * 60 * 1000;
  var HEALTH_HISTORY_SKEW_MS = HEALTH_SERVER_AT_FUTURE_MS > 0
    ? HEALTH_SERVER_AT_FUTURE_MS
    : HEALTH_HISTORY_SKEW_FALLBACK_MS;
  var HEALTH_AT_TEXT_MAX = 40;
  /* 서버 시각의 **모양**도 계약이 정본이다(`server_at.pattern`, Round 67). `Date.parse` 는
     `2026-12-06 13:43:18`·`2026-12-06T13:43:18`(오프셋 없음)까지 받아 주므로, 시간대를 잃은
     값이 KST 로 오해되거나 기기 시간대로 읽힐 수 있다. 오프셋(`+09:00`·`Z`)이 있는 값만 읽는다. */
  var HEALTH_SERVER_AT_FIELD = (OFFICE_HEALTH_SERVER_AT && typeof OFFICE_HEALTH_SERVER_AT.field === "string")
    ? OFFICE_HEALTH_SERVER_AT.field : "";
  var HEALTH_AT_RE = null;
  try {
    HEALTH_AT_RE = (OFFICE_HEALTH_SERVER_AT && typeof OFFICE_HEALTH_SERVER_AT.pattern === "string" && OFFICE_HEALTH_SERVER_AT.pattern)
      ? new RegExp(OFFICE_HEALTH_SERVER_AT.pattern) : null;
  } catch (e) {
    HEALTH_AT_RE = null;
  }
  /* 응답을 기다리는 동안 들어온 새 요청의 콜백 — 요청이 끝난 뒤에 한꺼번에 부른다(Round 65).
     예전에는 `officeHealthPending` 이면 콜백을 **즉시** 불렀다. 그 콜백이 폴링 예약이면 아직
     진행 중인 요청 위에서 다음 타이머를 잡아, 관측 간격이 요청이 끝나기 전부터 세어져 앞당겨졌다. */
  var officeHealthWaiters = [];
  /* 클라이언트 쪽 실패의 종류 — 이력·문구가 서로 다른 사건을 같은 말로 뭉개지 않게(Round 65).
     어휘의 정본은 계약 `office_health.client_errors` 다(Round 67) — 손 사본 대신 생성 모듈을
     읽고, 문구 표(`HEALTH_TEXT.error`)의 키가 이 목록과 정확히 같은지는 계약 자가 검사가 본다. */
  var HEALTH_ERROR_KINDS = contractList("office_health_client_errors");

  function healthAlertStates(name) {
    var list = OFFICE_HEALTH_ALERTS[name];
    if (!Array.isArray(list)) return [];
    return list.filter(function (state) {
      return typeof state === "string" && OFFICE_HEALTH_STATES.indexOf(state) !== -1;
    });
  }

  /* 이력 상한 — 종류별로 따로 센다(Round 66). 정상 관측(`state`)과 클라이언트가 본 실패(`error`)가
     한 칸을 나눠 쓰면, 실패가 이어질 때 정상 이력이 통째로 밀려나 "마지막 정상 상태"를 잃는다.
     상한도 계약(`office_health.alerts`)이 정본이고, 여기서는 모양만 검문한다. */
  function healthHistoryMax(kind) {
    var name = kind === "error" ? "error_history_max" : "history_max";
    var fallback = kind === "error" ? 3 : 5;
    var max = Number(OFFICE_HEALTH_ALERTS[name]);
    if (!isFinite(max) || max < 1 || max > 20) return fallback;
    return Math.floor(max);
  }

  /* 이력 목록을 종류별 상한으로 자른다 — 마지막 `history_max` 개의 정상 관측 + 마지막
     `error_history_max` 개의 실패 관측을 남기고 시각으로 다시 정렬한다. 합친 목록의 길이는
     두 상한의 합까지 커질 수 있다(정상 이력이 실패 때문에 사라지지 않는 쪽을 택했다). */
  function trimHealthHistory(list) {
    var all = (list || []).slice().sort(function (a, b) { return a.at - b.at; });
    var stateMax = healthHistoryMax("state");
    var errorMax = healthHistoryMax("error");
    var states = [];
    var errors = [];
    for (var i = all.length - 1; i >= 0; i -= 1) {
      var entry = all[i];
      if (!entry) continue;
      if (entry.error) {
        if (errors.length < errorMax) errors.push(entry);
      } else if (states.length < stateMax) {
        states.push(entry);
      }
    }
    return states.concat(errors).sort(function (a, b) { return a.at - b.at; });
  }

  /* 저장소에서 읽은 문자열 하나 — 제어문자·방향 제어·줄바꿈을 지우고 길이를 자른다. 화면 문구가
     되는 값이라 눈에 안 보이는 문자로 문장을 흔들지 못하게 한다(Round 64). */
  function healthText(value, max) {
    var text = String(value == null ? "" : value).slice(0, max);
    return text.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\ufeff]/g, "").trim();
  }

  /* 계약 어휘가 실제로 실렸는가 (Round 69) — 계약 모듈 전체가 404·잘린 배포면 상태·실패 어휘가
     빈 배열이 된다. 그때 어휘 대신 **코드 모양**만 보고 이력을 남긴다. 어휘 부재만으로 이력을
     버리면 계약 결손 한 번에 지난 관측이 조용히 사라지고, 사용자는 "원래 이력이 없었다"와
     구분할 수 없다. */
  function healthVocabReady() {
    return OFFICE_HEALTH_STATES.length > 0 && HEALTH_ERROR_KINDS.length > 0;
  }
  var HEALTH_CODE_RE = /^[a-z][a-z0-9_]{0,31}$/;

  function healthReasonKnown(state, reason) {
    if (!reason) return false;
    for (var i = 0; i < OFFICE_HEALTH_REASONS.length; i++) {
      if (OFFICE_HEALTH_REASONS[i][0] === state && OFFICE_HEALTH_REASONS[i][1] === reason) return true;
    }
    return false;
  }

  /* 이력 한 항목 검문 — 통과하지 못하면 null.
     Round 65 — 서버가 답한 상태(성공)뿐 아니라 **클라이언트가 본 실패**(모양 오류·네트워크·HTTP)도
     이력의 한 종류다. 실패 항목은 상태가 비고 `error` 가 종류를 밝힌다. 계약에 없는 상태·모르는
     실패 코드는 여전히 버린다(손님 값이 문구가 되지 않게). */
  function cleanHealthHistoryEntry(entry, now) {
    if (!entry || typeof entry !== "object") return null;
    if (typeof entry.at !== "number" || !isFinite(entry.at)) return null;
    var at = Math.round(entry.at);
    if (at < HEALTH_HISTORY_MIN_AT || at > now + HEALTH_HISTORY_SKEW_MS) return null;
    var state = typeof entry.state === "string" ? entry.state.slice(0, HEALTH_TEXT_MAX) : "";
    var reason = healthText(entry.reason, HEALTH_TEXT_MAX);
    var error = typeof entry.error === "string" ? healthText(entry.error, HEALTH_TEXT_MAX) : "";
    if (healthVocabReady()) {
      if (OFFICE_HEALTH_STATES.indexOf(state) < 0) {
        state = "";
        if (HEALTH_ERROR_KINDS.indexOf(error) < 0) return null;
        reason = "";
      } else {
        if (reason && !healthReasonKnown(state, reason)) reason = "";
        error = "";
      }
    } else {
      /* 계약 어휘 부재 — 닫힌 목록 대신 코드 모양(`ok`·`http` 같은 짧은 코드)만 본다.
         문장·태그 조각이 이력의 문구가 되지 않게 하는 검문은 그대로다(Round 69). */
      if (state && !HEALTH_CODE_RE.test(state)) state = "";
      if (state) {
        reason = HEALTH_CODE_RE.test(reason) ? reason : "";
        error = "";
      } else {
        if (!HEALTH_CODE_RE.test(error)) return null;
        reason = "";
      }
    }
    return { at: at, state: state, reason: reason, error: error };
  }

  function healthEntryKey(entry) {
    return entry.at + "|" + entry.state + "|" + entry.reason + "|" + (entry.error || "");
  }

  function cleanHealthHistory(parsed, now) {
    if (!Array.isArray(parsed)) return [];
    var list = parsed.length > HEALTH_HISTORY_RAW_MAX ? parsed.slice(-HEALTH_HISTORY_RAW_MAX) : parsed;
    var out = [];
    var seen = {};
    for (var i = 0; i < list.length; i++) {
      var entry = cleanHealthHistoryEntry(list[i], now);
      if (!entry) continue;
      var key = healthEntryKey(entry);
      if (seen[key]) continue;
      seen[key] = true;
      out.push(entry);
    }
    /* 저장 순서를 믿지 않고 시각으로 정렬한다 — 위조된 배열이 화면에서 "최근"을 바꾸지 못하게. */
    return trimHealthHistory(out);
  }

  function readStoredHealthHistory() {
    var raw = null;
    try { raw = localStorage.getItem(OFFICE_HEALTH_HISTORY_KEY); } catch (e) { return []; }
    if (!raw) return [];
    var parsed = null;
    try { parsed = JSON.parse(raw); } catch (e) { return []; }
    return cleanHealthHistory(parsed, Date.now());
  }

  function loadOfficeHealthHistory() {
    officeHealthHistoryLoaded = true;
    officeHealthHistory = readStoredHealthHistory();
  }

  function saveOfficeHealthHistory() {
    try { localStorage.setItem(OFFICE_HEALTH_HISTORY_KEY, JSON.stringify(officeHealthHistory)); } catch (e) {}
  }

  /* 두 이력을 시각·상태·사유로 합친다 — 다른 탭이 같은 순간에 쓴 항목을 덮지 않게(Round 64). */
  function mergeHealthHistory(current, extra) {
    var all = [];
    var seen = {};
    var push = function (entry) {
      if (!entry) return;
      var key = healthEntryKey(entry);
      if (seen[key]) return;
      seen[key] = true;
      all.push(entry);
    };
    var i;
    for (i = 0; i < (current || []).length; i++) push(current[i]);
    for (i = 0; i < (extra || []).length; i++) push(extra[i]);
    return trimHealthHistory(all);
  }

  function recordOfficeHealth(entry) {
    var base = officeHealthHistoryLoaded ? officeHealthHistory : readStoredHealthHistory();
    officeHealthHistory = mergeHealthHistory(base, [entry]);
    officeHealthHistoryLoaded = true;
    saveOfficeHealthHistory();
  }

  /* 이 알림을 내가 띄울 차례인가 — 같은 사건(종류·상태·사유)이 60초 안에 이미 떴으면 다른 탭이
     띄운 것으로 보고 건너뛴다. 이 표식도 저장소 값이라 읽을 때 모양을 검문한다. */
  function claimHealthNotice(kind, state, reason) {
    var now = Date.now();
    var key = kind + "|" + state + "|" + reason;
    var last = null;
    try { last = JSON.parse(localStorage.getItem(HEALTH_NOTIFY_KEY) || "null"); } catch (e) { last = null; }
    if (last && typeof last === "object" && last.key === key && typeof last.at === "number" &&
        isFinite(last.at) && last.at <= now && now - last.at < HEALTH_NOTIFY_DEDUPE_MS) {
      return false;
    }
    try { localStorage.setItem(HEALTH_NOTIFY_KEY, JSON.stringify({ key: key, at: now })); } catch (e) {}
    return true;
  }

  /* 다른 탭이 이력을 바꿨다 — 토스트 없이 이력만 다시 읽어 설정 화면을 맞춘다. */
  function watchOfficeHealthStorage() {
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    window.addEventListener("storage", function (event) {
      if (!event || event.key !== OFFICE_HEALTH_HISTORY_KEY) return;
      officeHealthHistory = readStoredHealthHistory();
      officeHealthHistoryLoaded = true;
      paintOfficeHealthText();
    });
  }

  /* 이력 한 줄 — 상태 이름과 (아는) 사유 코드만. `empty_window` 는 장애가 아니라고 적는다.
     Round 65 — 클라이언트가 본 실패도 종류별로 적는다. '모양 오류'(응답은 왔지만 계약과 다름)와
     '서버 응답 없음'(네트워크)·'서버 오류'(HTTP 4xx/5xx)는 서로 다른 사건이다. */
  function officeHealthHistoryLabel(entry) {
    if (!entry) return "";
    var failure = entry.error && HEALTH_TEXT.error[entry.error];
    if (failure) return failure.history;
    var template = HEALTH_TEXT.stateHistory[entry.state];
    if (template) return healthTextFill(template, entry.reason);
    return entry.state;
  }

  /* 설정 화면 한 줄에 쓸 실패 문구 — `empty_window`(정상, 장애 아님)와 섞이지 않게 따로 둔다. */
  function healthErrorText(kind) {
    var failure = HEALTH_TEXT.error[kind];
    return failure ? failure.text : HEALTH_TEXT.unknown;
  }

  function officeHealthHistoryText() {
    if (!officeHealthHistoryLoaded) loadOfficeHealthHistory();
    if (!officeHealthHistory.length) return HEALTH_TEXT.historyEmpty;
    return HEALTH_TEXT.historyPrefix + officeHealthHistory.slice().reverse().map(function (entry) {
      var when = new Date(entry.at);
      var stamp = isNaN(when.getTime()) ? "" :
        ((when.getMonth() + 1) < 10 ? "0" : "") + (when.getMonth() + 1) + "/" +
        (when.getDate() < 10 ? "0" : "") + when.getDate() + " " +
        (when.getHours() < 10 ? "0" : "") + when.getHours() + ":" +
        (when.getMinutes() < 10 ? "0" : "") + when.getMinutes();
      return (stamp ? stamp + " " : "") + officeHealthHistoryLabel(entry);
    }).join(HEALTH_TEXT.historyJoin);
  }

  /* 관측 하나를 이력에 남기고, 정책에 따라 토스트를 한 번 띄운다.
     - notify_states 로 **새로 들어갈 때**(첫 관측 포함) 알린다.
     - 알림 대상 상태에서 recover_states 로 돌아오면 복구를 알린다.
     - quiet_states(empty_window)는 장애가 아니므로 알리지 않는다 — 이력에만 남는다. */
  function noteOfficeHealth(previous, next) {
    /* Round 65 — `next.state` 가 비어도 `next.error`(모양 오류·네트워크·HTTP)가 있으면 관측이다.
       예전에는 성공 상태만 이력에 남겨, "서버가 죽어 있었다"는 사실이 화면 이력에서 사라졌다. */
    if (!next || (!next.state && !next.error)) return;
    if (!officeHealthHistoryLoaded) loadOfficeHealthHistory();
    var before = previous && previous.checked ? (previous.state || officeHealthLastState) : "";
    var beforeKey = previous
      ? (previous.state || "") + "|" + (previous.reason || "") + "|" + (previous.error || "")
      : "";
    var nextKey = (next.state || "") + "|" + (next.reason || "") + "|" + (next.error || "");
    if (beforeKey === nextKey) return;
    recordOfficeHealth({
      at: next.at || Date.now(),
      state: next.state || "",
      reason: next.reason || "",
      error: next.error || ""
    });
    /* 실패는 이력에만 남기고 토스트로 알리지 않는다 — 알림 정책은 서버가 답한 상태(degraded)의 몫이다. */
    if (!next.state) return;
    if (healthAlertStates("quiet_states").indexOf(next.state) !== -1) return;
    var notify = healthAlertStates("notify_states");
    var recover = healthAlertStates("recover_states");
    if (notify.indexOf(next.state) !== -1 && before !== next.state) {
      if (!claimHealthNotice("degraded", next.state, next.reason || "")) return;
      pushToast("⚠ 업무 서버 상태 점검 필요 · " + officeHealthHistoryLabel({ state: next.state, reason: next.reason }), "office_health_degraded");
    } else if (recover.indexOf(next.state) !== -1 && notify.indexOf(before) !== -1 && before !== next.state) {
      if (!claimHealthNotice("recovered", next.state, next.reason || "")) return;
      pushToast("✅ 업무 서버 상태 정상으로 돌아왔습니다", "office_health_recovered");
    }
  }

  /* 달력 검문(Round 68) — 정규식이 자릿수를 통과시킨 값이 실제 달력에 있는지 본다. */
  function healthCalendarOk(text) {
    /* `Date.parse` 는 2026-02-30 을 3월 2일로, 2026-04-31 을 5월 1일로, 평년 2026-02-29 를
       3월 1일로 **조용히 굴린다**(V8). 정규식은 자릿수만 보므로 월·일 범위(01~31)를 통과한
       값이 다음 달로 넘어가면 서버 시각이 다른 순간을 가리키게 된다. 연/월/일을 UTC 로
       왕복해 같은 값이 돌아오는지 보고, 시·분·초도 24시·60분·60초를 거부한다(Round 68). */
    var m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})/.exec(String(text || ""));
    if (!m) return false;
    var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    var h = Number(m[4]), mi = Number(m[5]), s = Number(m[6]);
    if (mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59 || s > 59) return false;
    var probe = new Date(0);
    probe.setUTCFullYear(y, mo - 1, d);
    probe.setUTCHours(0, 0, 0, 0);
    return probe.getUTCFullYear() === y && probe.getUTCMonth() === mo - 1 && probe.getUTCDate() === d;
  }

  /* 서버 관측 시각 — `office_health_at` 이 계약의 엄격한 ISO 8601(타임존 오프셋 필수)이고
     달력에 있는 날짜이며 지금과 가까울 때만 채택한다(Round 65~68). 필드 이름·모양·창 모두
     계약이 정본이다. 정규식을 통과하지 못한 값(공백 구분·오프셋 없음·소문자 z)·달력에 없는
     날짜(2026-02-30)·파싱 실패·범위 밖(서버 시계 오류·테스트 목)은 0 → 호출부가 클라이언트
     시각으로 물러난다. */
  function healthServerAt(payload) {
    if (!payload || !HEALTH_SERVER_AT_FIELD || !HEALTH_AT_RE) return 0;
    /* 계약 결손·창 오류 가드 — 과거·미래 창 중 하나라도 양수가 아니면 서버 시각을 채택하지
       않고 클라이언트 시각으로 물러난다(0 은 "채택 안 함"의 명시적 값). */
    if (!HEALTH_SERVER_AT_PAST_MS || !HEALTH_SERVER_AT_FUTURE_MS) return 0;
    var raw = payload[HEALTH_SERVER_AT_FIELD];
    if (typeof raw !== "string") return 0;
    var text = healthText(raw, HEALTH_AT_TEXT_MAX);
    if (!HEALTH_AT_RE.test(text)) return 0;
    if (!healthCalendarOk(text)) return 0;
    var ms = stampMs(text);
    if (ms === null) return 0;
    var now = Date.now();
    if (ms < now - HEALTH_SERVER_AT_PAST_MS || ms > now + HEALTH_SERVER_AT_FUTURE_MS) return 0;
    return Math.round(ms);
  }

  /* 서버 응답 → 아는 상태·사유만. 모양이 다르면 null(화면은 '확인 중'으로 남는다). */
  function parseOfficeHealth(payload) {
    if (!payload || typeof payload !== "object") return null;
    /* 문자열 타입만 받는다 — 객체·배열을 `String()` 으로 접으면 `[object Object]` 가 상태 후보가 된다.
       길이를 먼저 자르고(거대 문자열), 제어문자·방향 제어를 지운다(Round 64). 이 함수는 따로
       떼어 시험하는 테스트가 있어(round62) 밖의 헬퍼에 기대지 않고 스스로 다듬는다. */
    var clean = function (value) {
      return String(value).slice(0, 24).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\ufeff]/g, "").trim().toLowerCase();
    };
    var state = typeof payload.office_health_state === "string" ? clean(payload.office_health_state) : "";
    if (OFFICE_HEALTH_STATES.indexOf(state) < 0) return null;
    var reason = typeof payload.office_health_reason === "string" ? clean(payload.office_health_reason) : "";
    var known = false;
    for (var i = 0; i < OFFICE_HEALTH_REASONS.length; i++) {
      if (OFFICE_HEALTH_REASONS[i][0] === state && OFFICE_HEALTH_REASONS[i][1] === reason) { known = true; break; }
    }
    /* 사유가 목록 밖이면 상태만 남긴다 — 모르는 코드를 화면에 옮기지 않는다. */
    /* Round 75 — 백엔드가 상태 파일에서 **이름 규칙 밖 시각 키**를 보았는가(`state_key_drift.alarm`).
       이 값은 배지(업무 서버 연결 문구)가 '표를 늘려야 한다'를 알리는 근거다 — 리포트를 열기 전에
       사람이 본다. 객체·문자열을 불리언으로 접지 않는다(`"false"` 가 참이 되는 함정 방지). */
    var drift = payload.state_key_drift;
    var stateKeyAlarm = !!(drift && typeof drift === "object" && drift.alarm === true);
    /* Round 83 — 기동 워밍. 사유·조치가 계약 표 밖이면 **그리지 않는다**(모르는 코드가 문구가 되지
       않게). 숫자는 정수로만 받고 위아래를 자른다 — `NaN`·문자열이 배지 판정을 흔들지 않게.
       Round 84 — 표 안의 값이라도 **타입과 필드 사이의 모순**은 따로 본다. `partial: "false"` 는
       `=== true` 에서 사라져 경고가 꺼지고(`state_e2e_report.py` 는 `bool()` 로 읽어 켜진다 —
       같은 응답이 표면마다 다르다), `reason` 과 `sources` 가 모순이면 "정상인데 브랜치 확인"이
       초록이 된다. 모양이 틀린 블록은 값 대신 `shape: true` 로 표시해 배지·설정 줄이 '점검 필요'를
       띄운다 — 모르는 응답을 조용히 '정상'으로 접지 않는다. */
    var warmRaw = payload.state_key_warm && typeof payload.state_key_warm === "object" ? payload.state_key_warm : null;
    var warm = { attempted: false, failed: 0, partial: false, reason: "", action: "", shape: false };
    /* 계약에 워밍 표가 없는 옛 캐시(v18 이하)에서는 판정하지 않는다 — 표가 없는데 '모양 오류'를
       띄우면 정상 배포가 빨개진다. 표가 있는 배포에서만 검문한다. */
    if (warmRaw && OFFICE_HEALTH_WARM_CODES.length) {
      var has = function (key) { return Object.prototype.hasOwnProperty.call(warmRaw, key); };
      /* Round 82 이전 백엔드는 `partial`·`action` 이 없는 블록을 보낸다. 그 블록은 '모양 오류'가
         아니라 **옛 계약**이다 — 아는 필드만 검문하고, 조치는 사유에서 계약 표로 파생한다.
         (두 필드가 하나라도 있으면 현행 블록으로 보고 전부 검문한다.) */
      var legacy = !has("partial") && !has("action");
      var wReason = typeof warmRaw.reason === "string" ? clean(warmRaw.reason) : "";
      var wAction = typeof warmRaw.action === "string" ? clean(warmRaw.action) : "";
      var wholeCount = function (value) {
        return typeof value === "number" && isFinite(value) && Math.floor(value) === value && value >= 0;
      };
      var boolOk = typeof warmRaw.attempted === "boolean" && typeof warmRaw.ok === "boolean" &&
        (legacy || typeof warmRaw.partial === "boolean");
      var countsOk = wholeCount(warmRaw.sources) && wholeCount(warmRaw.failed) && wholeCount(warmRaw.attempts) &&
        (legacy ? (!has("missing") || wholeCount(warmRaw.missing)) : wholeCount(warmRaw.missing));
      var reasonKnown = typeof warmRaw.reason === "string" &&
        (wReason === "" || Object.prototype.hasOwnProperty.call(OFFICE_HEALTH_WARM_ACTIONS, wReason));
      var actionKnown = legacy ? true : (typeof warmRaw.action === "string" &&
        (wAction === "" || OFFICE_HEALTH_WARM_CODES.indexOf(wAction) !== -1));
      var partial = legacy ? false : warmRaw.partial === true;
      var expected = wReason ? OFFICE_HEALTH_WARM_ACTIONS[wReason]
        : (partial ? OFFICE_HEALTH_WARM_PARTIAL : OFFICE_HEALTH_WARM_ACTIONS[""]);
      var consistent = !(partial && !(wReason === "" && warmRaw.failed > 0 && warmRaw.sources > 0)) &&
        !(wReason && warmRaw.sources > 0) &&
        (partial || !(warmRaw.sources > 0 && warmRaw.failed > 0)) &&
        (legacy || wAction === expected);
      if (boolOk && countsOk && reasonKnown && actionKnown && consistent) {
        warm = {
          attempted: warmRaw.attempted,
          failed: Math.min(999, warmRaw.failed),
          partial: partial,
          reason: wReason,
          action: legacy ? expected : wAction,
          shape: false
        };
      } else {
        /* 모양이 틀렸다 — 시도했다는 사실만 남기고 '무엇을 해야 하는지'는 말하지 않는다. */
        warm = {
          attempted: warmRaw.attempted === true,
          failed: wholeCount(warmRaw.failed) ? Math.min(999, warmRaw.failed) : 0,
          partial: false,
          reason: "",
          action: "",
          shape: true
        };
      }
    }
    return { state: state, reason: known ? reason : "", stateKeyAlarm: stateKeyAlarm, warm: warm };
  }

  /* 요청이 끝난 뒤 대기 콜백을 한꺼번에 부른다. 콜백 하나가 던져도 나머지는 부른다. */
  function settleOfficeHealthWaiters() {
    var waiting = officeHealthWaiters;
    officeHealthWaiters = [];
    for (var i = 0; i < waiting.length; i += 1) {
      try { waiting[i](officeHealth); } catch (e) {}
    }
  }

  function loadOfficeHealth(cb) {
    /* 중복 호출 방지 — 부팅·설정 열기가 겹치면 늦게 실패한 요청이 성공 값을 '확인 중'으로 되돌렸다.
       Round 65 — 겹친 호출의 콜백을 **즉시** 부르지 않고 대기열에 넣는다. 즉시 부르면 폴링
       예약이 아직 진행 중인 요청 위에서 다음 간격을 세어, 관측 간격이 요청 시간만큼 앞당겨진다. */
    if (typeof cb === "function") officeHealthWaiters.push(cb);
    if (officeHealthPending) return;
    officeHealthPending = true;
    /* 실제 요청이 시작된 시각 — 탭 복귀 판정과 백오프가 '요청을 보낸 순간'을 기준으로 삼는다. */
    healthPoll.lastAt = Date.now();
    var seq = ++officeHealthSeq;
    var cfg = loadBrainCfg();
    var target = cfg.apiUrl.replace(/\/+$/, "") + "/health";
    fetchWithTimeout(target, { headers: {} }, BRAIN_TIMEOUT_MS)
      .then(function (r) {
        /* 5xx·4xx 도 '확인 실패'다 — 예전에는 null 로 접혀 성공 경로(모양 오류)로 흘렀고, 폴링은
           실패로 세지 못했다(백오프가 영원히 10분). Round 64 에서 실패로 분류한다. */
        if (!r.ok) {
          var httpError = new Error("HTTP " + r.status);
          httpError.healthKind = "http";
          throw httpError;
        }
        return r.json();
      })
      .then(function (j) {
        officeHealthPending = false;
        /* 늦게 도착한 옛 요청의 답은 버린다 — 새 답을 옛 답이 덮지 않게(Round 64). */
        if (seq < officeHealthApplied) { settleOfficeHealthWaiters(); return; }
        officeHealthApplied = seq;
        healthPoll.failures = 0;
        var parsed = parseOfficeHealth(j);
        var serverAt = healthServerAt(j);
        var observedAt = serverAt || Date.now();
        var previous = officeHealth;
        /* Round 65 — 서버가 본 시각을 이력의 `at` 으로 쓴다(범위를 벗어나면 클라이언트 시각).
           모양 오류는 상태가 아니라 `error: "shape"` 로 남긴다 — '표식 없음(empty_window)'과
           다른 사건이고, 이력·설정 문구가 둘을 같은 말로 뭉개지 않는다. */
        officeHealth = parsed
          ? { checked: true, state: parsed.state, reason: parsed.reason, error: "",
              stateKeyAlarm: parsed.stateKeyAlarm, warm: parsed.warm, at: observedAt }
          : { checked: true, state: "", reason: "", error: "shape", stateKeyAlarm: false,
              warm: { attempted: false, failed: 0, partial: false, reason: "", action: "", shape: false }, at: observedAt };
        noteOfficeHealth(previous, officeHealth);
        if (parsed) officeHealthLastState = parsed.state;
        paintOfficeHealthText();
        /* Round 64 — `selectedScreen` 은 이 파일에 없는 이름이었다(ReferenceError). 그 예외가 아래 catch 로
           흘러 성공한 응답이 '실패'로 기록되고 콜백도 불리지 않았다 — 폴링 예약·백오프가 성공을 실패로
           세지 않게 실제 선택 변수(`sel`)를 본다. */
        if (sel && sel.type === "groupchat") gcPaint();
        settleOfficeHealthWaiters();
      })
      .catch(function (err) {
        officeHealthPending = false;
        if (seq < officeHealthApplied) { settleOfficeHealthWaiters(); return; }
        officeHealthApplied = seq;
        healthPoll.failures += 1;
        var kind = err && err.healthKind === "http" ? "http" : "network";
        /* 이미 읽은 값이 있으면 지우지 않는다 — 늦게 실패한 요청이 화면을 되돌리지 않게.
           다만 `error` 는 이번 관측의 실패를 밝힌다(설정 문구는 실패를 먼저 말한다). */
        var previous = officeHealth;
        officeHealth = {
          checked: !!previous.checked,
          state: previous.state || "",
          reason: previous.reason || "",
          error: kind,
          stateKeyAlarm: !!previous.stateKeyAlarm,
          /* 워밍 값은 이번 관측의 실패와 별개다 — 서버가 준 마지막 워밍 결과를 지우지 않는다. */
          warm: previous.warm || { attempted: false, failed: 0, partial: false, reason: "", action: "", shape: false },
          at: Date.now()
        };
        noteOfficeHealth(previous, officeHealth);
        paintOfficeHealthText();
        settleOfficeHealthWaiters();
      });
  }

  /* 설정 화면이 열려 있으면 한 줄만 갱신 — 화면 전체를 다시 그리지 않는다. */
  function paintOfficeHealthText() {
    var el = document.getElementById("b-cfg-health");
    if (el) el.textContent = officeHealthText();
    var historyEl = document.getElementById("b-cfg-health-history");
    if (historyEl) historyEl.textContent = officeHealthHistoryText();
    var warmEl = document.getElementById("b-cfg-warm");
    if (warmEl) {
      var warmText = officeHealthWarmText();
      warmEl.textContent = warmText;
      warmEl.hidden = !warmText;
    }
    paintBadge();
  }

  /* Round 83 — 기동 워밍이 **사람이 할 일**을 알려야 한다. 배포 상태(`officeHealth`)와 달리 이 줄은
     워밍이 시도됐고 하나라도 실패했을 때만 뜬다(정상·'없는 파일'은 조용하다 — 정상이 화면을
     채우지 않게). 조치 코드는 계약이 정하고, 표에 없는 코드는 일반 문구로 물러난다. */
  function officeHealthWarmText() {
    if (!CONTRACT_READY) return "";
    var warm = (officeHealth && officeHealth.warm) || {};
    if (!warm.attempted) return "";
    if (!warm.shape && !(warm.failed > 0) && !warm.partial) return "";
    /* Round 84 — 모양이 틀린 응답은 "일부 실패"가 아니라 "무엇을 보고 있는지 모른다"다. */
    var hint = warm.shape ? HEALTH_TEXT.warmShape : (HEALTH_TEXT.warm[warm.action] || HEALTH_TEXT.warmUnknown);
    var head = warm.shape ? HEALTH_TEXT.warmShapeHead
      : (warm.partial ? HEALTH_TEXT.warmPartial : HEALTH_TEXT.warmFailed);
    return "⚠ " + head + " · " + hint;
  }

  /* 헤더 배지 — 평소에는 현황의 agent.state('가동 중'). 상태 파일의 시각 키 표에 구멍이 보이면
     (`/health` 의 state_key_drift.alarm) '점검 필요'로 바뀐다. 리포트·설정 화면을 열지 않아도
     표를 늘려야 한다는 사실이 화면 맨 위에 남는다(Round 75). */
  function paintBadge(stateText) {
    if (!elBadge) return;
    if (stateText) officeBadgeState = stateText;
    var badge = document.getElementById("badge");
    if (officeHealth.checked && officeHealth.stateKeyAlarm) {
      elBadge.textContent = "점검 필요";
      if (badge) badge.title = "상태 파일의 시각 키 표 점검 필요 · 설정에서 자세히";
      return;
    }
    /* Round 83 — 볼트 워밍이 실패했으면 헤더에서도 보인다(설정을 열지 않아도). 사유 코드가 아니라
       조치의 종류만 알린다 — 상세 안내는 설정 한 줄이 맡는다. */
    if (officeHealth.checked && officeHealth.warm && officeHealth.warm.attempted &&
        (officeHealth.warm.shape || (officeHealth.warm.failed > 0) || officeHealth.warm.partial)) {
      elBadge.textContent = "볼트 점검";
      if (badge) badge.title = officeHealthWarmText() + " · 설정에서 자세히";
      return;
    }
    elBadge.textContent = officeBadgeState || "가동 중";
    if (badge) badge.title = "";
  }

  /* 다음 폴링 간격 — 실패 n회면 10·20·40·60분(상한). 성공하면 0으로 돌아가 10분. */
  function healthPollDelayFor(failures) {
    var delay = HEALTH_POLL_BASE_MS;
    var count = Number(failures);
    if (!isFinite(count) || count < 0) count = 0;
    count = Math.min(Math.floor(count), 8);
    for (var i = 0; i < count; i++) {
      if (delay >= HEALTH_POLL_MAX_MS) break;
      delay = delay * 2;
    }
    return Math.min(delay, HEALTH_POLL_MAX_MS);
  }

  /* 같은 순간에 여러 탭·기기가 두드리지 않게 ±10% 흔든다(무료 서버의 동시 기상). */
  function healthPollJitter(delay) {
    var ratio = 1 + (Math.random() * 2 - 1) * HEALTH_POLL_JITTER;
    return Math.max(1000, Math.round(delay * ratio));
  }

  /* `delay` 는 **정책값**(10·20·40·60분)이고, 실제 타이머는 ±10% 흔든 값으로 건다.
     진단(`healthPoll()`)은 정책값을 돌려줘 테스트·사람이 백오프 단계를 그대로 읽는다. */
  function scheduleHealthPoll(delay) {
    healthPoll.delay = delay;
    var wait = healthPollJitter(delay);
    healthPoll.nextAt = Date.now() + wait;
    if (healthPoll.timer) { clearTimeout(healthPoll.timer); healthPoll.timer = null; }
    if (typeof setTimeout !== "function") return;
    healthPoll.timer = setTimeout(function () {
      healthPoll.timer = null;
      tickHealthPoll();
    }, wait);
  }

  function healthPollDue() {
    try {
      if (typeof document !== "undefined" && document.visibilityState && document.visibilityState !== "visible") return false;
      if (!isUnlocked()) return false;
    } catch (e) { return false; }
    return true;
  }

  /* 바뀐 순간을 알리려면 부팅 1회로는 부족하다 — 화면이 보이고 잠금이 풀린 동안만 주기적으로
     다시 읽는다. 백그라운드 탭은 서버를 깨우지 않는다(무료 서버·배터리). 실패가 이어지면
     간격을 늘려 서버·회선이 죽은 동안 두드리지 않는다(Round 64). */
  function tickHealthPoll() {
    if (!healthPollDue()) {
      scheduleHealthPoll(healthPollDelayFor(healthPoll.failures));
      return;
    }
    /* `lastAt` 은 `loadOfficeHealth()` 가 **요청을 실제로 시작할 때** 기록한다(Round 65).
       여기서 먼저 적으면, 겹친 요청에 밀려 대기한 시간까지 "확인한 시각"으로 세어 탭 복귀
       판정이 실제 관측보다 이르게 움직인다. */
    loadOfficeHealth(function () {
      scheduleHealthPoll(healthPollDelayFor(healthPoll.failures));
    });
  }

  function startHealthPolling() {
    /* 이력은 부팅 때 한 번 읽는다 — 설정 화면을 열기 전에도 "최근 상태"와 중복 알림 표식의
       기준이 준비되어야 한다(Round 64). */
    if (!officeHealthHistoryLoaded) loadOfficeHealthHistory();
    scheduleHealthPoll(HEALTH_POLL_BASE_MS);
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      /* 탭으로 돌아왔을 때 — 마지막 확인이 10분 넘게 지났으면 기다리지 않고 한 번 본다. */
      document.addEventListener("visibilitychange", function () {
        try {
          if (document.visibilityState !== "visible" || !isUnlocked()) return;
          if (Date.now() - healthPoll.lastAt < HEALTH_POLL_BASE_MS) return;
        } catch (e) { return; }
        tickHealthPoll();
      });
    }
    watchOfficeHealthStorage();
  }

  /* 설정 화면 한 줄 — 상태 이름과 (아는) 사유 코드만. 서버의 다른 필드는 읽지 않는다. */
  function officeHealthText() {
    if (!CONTRACT_READY) return HEALTH_TEXT.noContract;
    /* 실패를 먼저 말한다 — 마지막 성공 상태만 보여 주면 "지금 확인이 안 된다"는 사실이 숨는다.
       `empty_window` 는 실패가 아니므로(error 없음) 아래 상태 문구로 간다(Round 65). */
    if (officeHealth.error) return healthErrorText(officeHealth.error);
    if (!officeHealth.checked) return HEALTH_TEXT.pending;
    return healthStateText(officeHealth.state, officeHealth.reason);
  }
  var brainCfgOpen = false;
  function normalizeBrainApi(url) {
    var v = String(url == null ? "" : url).trim().replace(/\/+$/, "");
    if (!v) return DEFAULT_BRAIN_API;
    for (var i = 0; i < LEGACY_BRAIN_APIS.length; i++) {
      if (v.toLowerCase() === LEGACY_BRAIN_APIS[i].toLowerCase()) return DEFAULT_BRAIN_API;
    }
    return v;
  }
  /* 지금 화면이 루프백(로컬 개발)에서 열렸는가 — 운영 페이지에서는 루프백 주소를 받지 않는다. */
  function pageIsLoopback() {
    try {
      var host = location.hostname;
      return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
    } catch (e) { return false; }
  }

  /* 업무 서버 주소로 받아도 되는 곳인가 — 운영 서버·로컬(개발)만 (Round 41 보안 점검 → Round 43).
     설정 화면에서 사용자가 직접 적는 주소는 사용자의 선택이지만, **손님이 준 링크의**
     `?brain_api=` 는 다르다. 이 주소로는 `officeAuthHeaders` 의 세션 토큰이 따라 나가므로,
     임의 주소를 받아 주면 링크 하나로 토큰을 남의 서버에 넘길 수 있다.
     루프백(localhost·127.0.0.1)은 **현재 페이지도 루프백일 때만** 허용한다 — 운영 페이지에서
     localhost 를 허용하면 피싱 페이지·로컬 서버로 세션 토큰을 보낼 수 있다(Round 43). */
  function brainApiAllowed(url) {
    var v = String(url == null ? "" : url).trim();
    if (!/^https?:\/\//i.test(v)) return false;
    var parsed, base;
    try { parsed = new URL(v); base = new URL(DEFAULT_BRAIN_API); } catch (e) { return false; }
    /* 운영 서버는 https 로만 — 같은 호스트라도 http 로 내려가면 토큰이 평문으로 간다. */
    if (parsed.protocol === "https:" && parsed.host === base.host) return true;
    var host = parsed.hostname;
    var loopback = host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
    return loopback && pageIsLoopback();
  }

  function loadBrainCfg() {
    var cfg = { apiUrl: DEFAULT_BRAIN_API };
    var hadLegacyPin = false;
    try {
      var raw = localStorage.getItem(BRAIN_CFG_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed.apiUrl === "string" && parsed.apiUrl.trim()) cfg.apiUrl = parsed.apiUrl.trim();
        /* 2026-12-05 Round 42 — 접속 PIN 입력 UI 는 폐기됐다(Google 세션 단일 인증).
           옛 설정에 남은 pin 키는 저장할 때 지운다. */
        if (parsed && Object.prototype.hasOwnProperty.call(parsed, "pin")) hadLegacyPin = true;
      }
    } catch (e) {}
    var normalized = normalizeBrainApi(cfg.apiUrl);
    /* 저장된 주소가 허용 목록 밖이면(예전에 저장된 임의 주소·운영 페이지의 localhost) 운영 기본값으로 돌린다. */
    if (!brainApiAllowed(normalized)) normalized = DEFAULT_BRAIN_API;
    if (normalized !== cfg.apiUrl || hadLegacyPin) {
      cfg.apiUrl = normalized;
      saveBrainCfg(cfg);   /* 옛 임시 주소·평문 PIN 설정을 분리 정리 */
    }
    return cfg;
  }

  function saveBrainCfg(next) {
    var apiUrl = (next && next.apiUrl) || DEFAULT_BRAIN_API;
    try { localStorage.setItem(BRAIN_CFG_KEY, JSON.stringify({ apiUrl: apiUrl })); } catch (e) {}
  }

  /* URL 쿼리(?brain_api=...)가 있으면 서버 주소를 1회 저장 후 주소창에서 정리 */
  (function applyQueryBrainApi() {
    try {
      var u = new URL(location.href);
      var qApi = u.searchParams.get("brain_api");
      /* 임의 주소는 받지 않는다 — 세션 토큰이 그 주소로 나간다(위 brainApiAllowed 주석). */
      if (qApi && brainApiAllowed(qApi)) {
        var cur = loadBrainCfg();
        cur.apiUrl = normalizeBrainApi(qApi);
        saveBrainCfg(cur);
        u.searchParams.delete("brain_api");
        if (window.history && window.history.replaceState) {
          window.history.replaceState(null, "", u.pathname + u.search + u.hash);
        }
      }
    } catch (e) {}
  })();

  /* 부팅 때 한 번 저장된 주소를 검증한다 — 예전에 저장된 임의 주소·운영 페이지의 localhost 가
     저장소에 그대로 남아 있지 않게 loadBrainCfg 의 정리(saveBrainCfg)를 태운다(Round 43). */
  loadBrainCfg();

  function pingBrainStatus(cb) {
    var cfg = loadBrainCfg();
    var headers = {};
    officeAuthHeaders(headers);
    fetchWithTimeout(cfg.apiUrl.replace(/\/+$/, "") + "/api/office/status", { headers: headers }, BRAIN_TIMEOUT_MS)
      .then(function (r) { return r.json(); })
      .then(function (j) {
        brainStatus = {
          checked: true,
          ok: !!(j && j.ok),
          pinRequired: !!(j && j.pin_required),
          pinValid: j ? j.pin_valid !== false : true,
          msg: (j && j.ok) ? ((j.pin_required && !j.pin_valid) ? "로그인 세션 필요" : "업무 처리 서버 준비 완료") : "응답 이상"
        };
        if (sel && sel.type === "groupchat") gcPaint();
        /* 연결이 확인되면 배포 상태도 한 번 읽는다 — 실패해도 연결 판정은 그대로 둔다(별도 경고). */
        loadOfficeHealth();
        if (cb) cb(true, brainStatus);
      })
      .catch(function (err) {
        brainStatus.checked = true;
        brainStatus.ok = false;
        brainStatus.msg = (err && err.name === "AbortError")
          ? "서버 응답이 없습니다 · 잠시 뒤 다시 시도해 주세요"
          : "서버 깨우는 중이거나 오프라인";
        if (sel && sel.type === "groupchat") gcPaint();
        if (cb) cb(false, brainStatus);
      });
  }

  /* 안전한 경량 마크다운 변환 — 반드시 esc() 선행 후 **굵게**·목록만 변환 */
  function formatBrainText(raw) {
    var lines = String(raw || "").replace(/\r\n/g, "\n").split("\n");
    var html = "";
    var inList = false;
    function inlineFmt(s) {
      return esc(s).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    }
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) {
        if (inList) { html += "</ul>"; inList = false; }
        continue;
      }
      var bullet = line.match(/^(?:[-*•]|\d+[.)])\s+(.+)$/);
      if (bullet) {
        if (!inList) { html += "<ul>"; inList = true; }
        html += "<li>" + inlineFmt(bullet[1]) + "</li>";
      } else {
        if (inList) { html += "</ul>"; inList = false; }
        html += "<p>" + inlineFmt(line) + "</p>";
      }
    }
    if (inList) html += "</ul>";
    return html || "<p>" + esc(raw) + "</p>";
  }

  /* ── 모델 폴백 안내 분리 ───────────────────────────────
     서버가 폴백으로 답할 때 본문에 섞어 보내는
     "_(안내: … 모델이 대신 응답했습니다.)_" 줄을 답변에서 떼어 내
     작은 배지로만 보여 준다. 모르는 형식이면 본문을 건드리지 않는다. */
  var NOTICE_HEAD_RE = /^\(?\s*안내\s*[:：]/;
  var NOTICE_FALLBACK_RE = /모델이?\s*대신\s*응답|대신\s*응답했습니다/;

  function splitModelNotice(raw) {
    var src = String(raw == null ? "" : raw).replace(/\r\n/g, "\n");
    var notice = "";
    var kept = [];
    var lines = src.split("\n");
    for (var i = 0; i < lines.length; i++) {
      var probe = lines[i].trim().replace(/^[_*~>·•\-\s]+/, "");
      if (NOTICE_HEAD_RE.test(probe) && NOTICE_FALLBACK_RE.test(probe)) {
        if (!notice) notice = probe;
        continue;
      }
      kept.push(lines[i]);
    }
    var body = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();

    /* 안내가 문단 속에 섞인 경우 — 그 조각만 떼어 낸다 */
    if (!notice && NOTICE_FALLBACK_RE.test(src)) {
      var inline = src.match(/[_*(]*\s*안내\s*[:：][^)\n]*\)?[_*]*/);
      if (inline && NOTICE_HEAD_RE.test(inline[0].replace(/^[_*(\s]+/, ""))) {
        notice = inline[0];
        body = src.replace(inline[0], "").replace(/\n{3,}/g, "\n\n").trim();
      }
    }

    notice = notice
      .replace(/^[_*(\s]+/, "")
      .replace(/^\(?\s*안내\s*[:：]\s*/, "")
      .replace(/[\s_*]+$/, "")
      .replace(/[)\]]+$/, "")
      .trim();

    return { text: body, notice: notice };
  }

  function brainBodyHTML(raw) {
    var s = splitModelNotice(raw);
    var html = s.text ? formatBrainText(s.text) : "";
    if (s.notice) {
      html += '<div class="b-notice" title="' + esc(s.notice) + '">대체 응답</div>';
    }
    return html || formatBrainText(raw);
  }

  function brainStatusSummary() {
    if (!brainStatus.checked) return { dot: "idle", label: "업무 서버 연결 확인 중…" };
    if (!brainStatus.ok) return { dot: "idle", label: "업무 서버 대기 중 (첫 호출 시 자동 기상)" };
    /* 표식 처리 실패는 화면이 조용히 넘기지 않는다(배포 확인이 목적). empty_window 는 장애가 아니라
       연결 문구를 그대로 두고 설정 화면에서만 설명한다. */
    if (officeHealth.checked && officeHealth.state === "degraded") {
      return { dot: "idle", label: "업무 서버 상태 점검 필요 · 자비스에게 알려 주세요" };
    }
    /* Round 75 — 상태 파일에 이름 규칙 밖 시각 키가 보이면 표를 늘려야 한다. 서버 상태는 정상이어도
       감시 범위가 빈 것이므로 배지를 조용히 두지 않는다. */
    if (officeHealth.checked && officeHealth.stateKeyAlarm) {
      return { dot: "idle", label: "시각 키 표 점검 필요 · 자비스에게 알려 주세요" };
    }
    /* 필요한 것이 PIN 인지(설정에서 입력) 로그인 세션인지(다시 로그인) 구분해 안내한다 —
       구글 로그인만 쓰는 서버에 'PIN 입력'을 권하면 사용자는 없는 설정을 찾게 된다. */
    if (brainStatus.pinRequired && !brainStatus.pinValid) {
      return { dot: "idle", label: "로그인 세션 필요 · 다시 로그인" };
    }
    return { dot: "", label: "업무 서버 연결됨" };
  }

  /* ── 시간 정렬 키 ──────────────────────────────────────────────
     시트 CreatedAt("2026-12-02 16:07:00", KST)과 로컬 작업 id(wk-<ms>)를
     같은 축으로 세워 대화 피드에 시간순으로 섞는다. */
  function stampMs(value) {
    /* 시각 문자열 → epoch(ms). **읽을 수 없으면 null**, 실제 epoch 0 은 0 이다(계약
       `instant.sentinel`). Round 71 까지는 둘 다 0 이라 `stampMs(...) >= since` 같은 비교에서
       깨진 값이 '요청 뒤에 생긴 값'으로 통과했다. 오프셋(Z · +09:00 · -0500)이 있으면 그대로
       읽고, 없으면 시트 관례대로 KST 로 본다. 달력에 없는 날짜(2026-02-31)는 null — Date.UTC 가
       3월 3일로 굴려 '최근 결과물' 맨 앞에 앉히면 안 된다. 오프셋 상한도 계약
       `instant.offset_max_minutes`(±14:00, 14시면 분 00)를 넘으면 null 이다.
       계약 밖 표기(`Dec 6, 2026`·`2026/12/06`)는 `Date.parse` 로 넘기지 않는다 — 서버가 버리는
       값을 화면만 읽으면 같은 파일이 두 곳에서 다르게 정렬된다(Round 72). */
    var s = String(value == null ? "" : value);
    /* 값의 일부가 아닌 문자 — BOM(U+FEFF)·제로폭 공백(U+200B). JS `trim` 은 U+FEFF 를 지우므로
       손대지 않으면 화면만 값을 읽어 서버(거부)와 갈린다(계약 `instant.edge_noise`). */
    if (/[\uFEFF\u200B]/.test(s)) return null;
    s = s.trim();
    if (!s) return null;
    if (/[\u0000-\u001F\u007F]/.test(s)) return null;      /* 다듬은 뒤 남은 제어문자 */
    if (/\.\d{7,}/.test(s)) return null;                    /* 소수 초 7자리 이상 */
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/);
    if (!m) return null;
    var y = +m[1], mo = +m[2], da = +m[3], hh = +(m[4] || 0), mi = +(m[5] || 0), ss = +(m[6] || 0);
    if (mo < 1 || mo > 12 || da < 1 || hh > 23 || mi > 59 || ss > 59) return null;
    var probe = new Date(Date.UTC(y, mo - 1, da));
    if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== da) return null;
    /* 소수 초는 밀리초까지 읽는다 — 버리면 같은 초의 두 값이 같은 순간으로 붙는다(Round 70). */
    var frac = Number(((m[7] || "") + "000").slice(0, 3));
    var offsetMinutes = 540; /* 오프셋 없는 값 = KST */
    if (m[8] === "Z") offsetMinutes = 0;
    else if (m[8]) {
      var digits = m[8].slice(1).replace(":", "");
      var oh = +digits.slice(0, 2), om = +digits.slice(2);
      var total = oh * 60 + om;
      if (om > 59 || total > INSTANT_OFFSET_MAX_MINUTES) return null;
      offsetMinutes = (m[8].charAt(0) === "-" ? -1 : 1) * total;
    }
    return Date.UTC(y, mo - 1, da, hh, mi, ss) - offsetMinutes * 60000 + frac;
  }

  /* 정렬용 숫자 — null(읽을 수 없음)은 가장 이른 값(-Infinity)으로 둔다. epoch 0 은 0 그대로라
     '값이 없다'와 '1970년'이 정렬에서 섞이지 않는다. */
  function stampSortMs(value) {
    var ms = stampMs(value);
    return ms === null ? -Infinity : ms;
  }

  function taskStampMs(t) { return stampMs(t && t.CreatedAt); }
  function taskSortMs(t) { return stampSortMs(t && t.CreatedAt); }

  /* Id 정렬 키 — 숫자가 아니면 0. comparator 가 NaN 을 돌려주면 정렬이 멈춘 것처럼 보인다. */
  function idNum(v) {
    var n = Number(String(v == null ? "" : v).trim());
    return isFinite(n) ? n : 0;
  }

  /* 작업 결과물 보드는 지금 방의 작업만 보여 주고, 필터는 그 안의 상태(전체/진행/완료)만 가른다. */
  function gcFilteredTasks() {
    var list = roomTasks();
    if (gcFilter === "done") return list.filter(function (t) { return t.Status === "done"; });
    if (gcFilter === "open") return list.filter(function (t) { return t.Status === "pending" || t.Status === "running"; });
    return list;
  }

  /* 🔄 3대장 릴레이 단계 띠 — 1단계 우현피클 → 2단계 자비스 → 3단계 서브봇 → 4단계 자비스와 현재 담당자 */
  function gcRelayStripHTML(t) {
    if (!isRelayTask(t)) return "";
    var stage = relayStage(t);
    var done = t.Status === "done";
    var failed = t.Status === "failed";
    var steps = relayStepsFor(t);
    var html = '<div class="gc-relay-strip" data-stage="' + stage + '" aria-label="릴레이 ' + stage + '단계 진행 중">';
    steps.forEach(function (step, i) {
      var n = i + 1;
      var cls = done ? "is-done" : n < stage ? "is-done" : n === stage ? (failed ? "is-fail" : "is-now") : "";
      html += '<span class="gc-relay-step ' + cls + '"><b>' + n + '</b>' + esc(step.name) + '</span>';
      if (n < steps.length) html += '<i class="gc-relay-arrow" aria-hidden="true">→</i>';
    });
    var owner = OWNER_META[taskOwnerKey(t)] || OWNER_META.jarvis;
    html += '<span class="gc-relay-owner ' + (done ? "done" : failed ? "failed" : "") + '">' +
      (done ? "✅ " + steps.length + "단계 완료" : failed ? "⚠️ " + stage + "단계 실패" : "⏳ 현재 담당 " + owner.emoji + " " + esc(owner.name)) + '</span></div>';
    return html;
  }

  /* 시트에 들어가기 전(전송 중) 말풍선 — 보낸 즉시 대화에 나타난다 */
  function gcPendingTurnHTML(p) {
    var meta = OWNER_META[p.target] || OWNER_META.jarvis;
    var name = p.target === "relay" ? "릴레이 1단계 · " + RELAY_STEPS[0].name : meta.name;
    var html = '<section class="gc-turn gc-task-turn gc-pending">';
    html += '<div class="gc-user-row"><div class="gc-user-bubble">' + esc(p.text) + '</div><span class="gc-time">' + esc(hhmm()) + " · " + esc(name) + '</span></div>';
    html += '<div class="gc-agent-row"><span class="gc-avatar" aria-hidden="true">' + meta.emoji + '</span><div class="gc-agent-content">' +
      '<span class="gc-agent-name" style="color:' + meta.color + '">' + esc(name) + ' <span>' + (p.failed ? "전송 실패" : (p.target === "muse" ? "메타 뮤즈에게 전송 중" : "작업함 등록 중")) + '</span></span>' +
      '<div class="gc-agent-bubble gc-wait">' + (p.target === "muse" ? (p.failed ? "메타 뮤즈에게 보내지 못했어요. 잠시 뒤 다시 보내 주세요." : "메타 뮤즈에게 보내는 중이에요…") : (p.failed ? "작업함에 넣지 못했어요. 잠시 뒤 다시 보내 주세요." : "작업함에 넣는 중이에요…")) +
      (p.failed ? "" : '<span class="gc-typing" aria-hidden="true"><span></span><span></span><span></span></span>') + '</div></div></div>';
    return html + '</section>';
  }

  /* 작업함 시트의 한 행 → 지시 말풍선 + 답변 말풍선 */
  /* 대화 피드에서 바로 누르는 취소 — 잘못 보낸 메시지를 작업함까지 찾아가지 않고 되돌린다.
     pending 만 실제 취소다. running 은 워커가 되돌리지 않으므로(`cancel_reply`), 뉴스 카드와
     같이 '중단 불가'로 알리고 요청 버튼을 두지 않는다(눌러도 거절만 돌아온다). */
  function gcCancelHTML(t) {
    var open = taskOpenState(t);
    if (!open) return "";
    var running = open === "running";
    if (running || cancelRefusalAt(t)) {
      return '<div class="gc-task-actions"><span class="gc-cancel-note">⏳ 이미 시작된 작업이라 중단하지 못했어요 · 끝나면 답변이 도착합니다</span></div>';
    }
    if (isCancelRequested(t)) {
      return '<div class="gc-task-actions"><span class="gc-cancel-note">🛑 취소 요청 접수됨 · 워커가 확인하면 상태가 바뀝니다</span></div>';
    }
    return '<div class="gc-task-actions">' +
      '<button type="button" class="gc-cancel-btn" data-task-cancel="' + esc(t.Id) + '"' + rowKeyHTML(t) + ' data-cancel-arm="정말 취소?" aria-label="이 메시지 취소">✕ 메시지 취소</button>' +
      '<span class="gc-cancel-hint">잘못 보냈을 때 바로 취소할 수 있어요</span></div>';
  }

  function gcTaskTurnHTML(t) {
    var kind = taskKind(t);
    var meta = taskOwnerMeta(t);
    var reply = taskReplyText(t), result = taskResultText(t);
    var body = reply || result;
    var name = meta.name;
    var persona = meta.color;
    var html = '<section class="gc-turn gc-task-turn' + (kind === "relay" ? " gc-relay-turn" : "") + '" data-task="' + esc(t.Id) + '"' + rowKeyHTML(t) + ' role="button" tabindex="0" aria-label="지시와 답변 상세 보기">';
    html += '<div class="gc-user-row"><div class="gc-user-bubble">' + esc(taskTitle(t)) + '</div><span class="gc-time">' + esc(fmtTaskTime(t.CreatedAt)) + " · " + esc(name) + '</span></div>';
    html += gcRelayStripHTML(t);
    html += '<div class="gc-agent-row"><span class="gc-avatar" aria-hidden="true">' + meta.emoji + '</span><div class="gc-agent-content">';
    html += '<span class="gc-agent-name" style="color:' + persona + '">' + esc(name) + ' <span>' + esc(statusLabel(t.Status)) + " · " + esc(roomName(t.Room)) + '</span></span>';
    if (body) {
      var flat = String(body).replace(/\s+/g, " ").trim();
      html += '<div class="gc-agent-bubble">' + esc(flat.length > 420 ? flat.slice(0, 420) + "…" : flat) + '</div>';
      if (result) html += '<button type="button" class="gc-open-result" data-task-open="' + esc(t.Id) + '"' + rowKeyHTML(t) + '>📄 결과물 전문 보기</button>';
    } else if (t.Status === "pending" || t.Status === "running") {
      var waitText = kind === "jarvis" ? "작업함에 접수됐어요. 처리가 끝나면 답변이 여기로 도착합니다."
        : kind === "relay" ? "🔄 " + relayStage(t) + "단계 " + meta.name.replace(/^릴레이 \d단계 · /, "") + subject(meta.name.replace(/^릴레이 \d단계 · /, "")) + " 이어받으면 진행 상황이 여기에 쌓입니다."
        : meta.label + subject(meta.label) + " 확인하면 여기에 답이 도착합니다.";
      html += '<div class="gc-agent-bubble gc-wait">' + esc(waitText) +
        '<span class="gc-typing" aria-hidden="true"><span></span><span></span><span></span></span></div>';
      html += gcCancelHTML(t);
    } else if (t.Status === "failed") {
      html += '<div class="gc-agent-bubble gc-wait">처리하지 못했어요. 작업함에서 상태를 확인해 주세요.</div>';
    } else {
      html += '<div class="gc-agent-bubble gc-wait">답변 본문이 시트에 저장되지 않았어요.</div>';
    }
    return html + '</div></div></section>';
  }

  /* 비서실 릴레이 숙의 한 건 → 발화 카드 + 🥒 피클 최종 결재 카드 */
  /* 방마다 다른 빈 상태 — 지금 방에서 무엇을 할 수 있는지 한 줄로 알려 준다. */
  var GC_ROOM_EMPTY = {
    chat: { icon: "🤖", title: "자비스와의 대화가 비어 있습니다.", body: "아래에 일을 적으면 작업함에 등록되고, 자비스가 처리한 답변이 이 방으로 돌아옵니다." },
    uwon: { icon: "🩷", title: "우현과의 대화가 비어 있습니다.", body: "우현피클에게 맡길 일을 적어 주세요. 작업함에 [우현피클] 접두사로 들어가고 우현피클이 처리합니다." },
    servant: { icon: "🕵️", title: "서브봇과의 대화가 비어 있습니다.", body: "자료조사·탐색을 적어 주세요. 서브폰의 5분 워커가 [서브봇] 행을 집어 처리합니다." },
    agents: { icon: "🔄", title: "아직 릴레이가 없습니다.", body: "새 주제를 보내면 작업함에 Room=relay 로 접수되고 우현 프롬프트 변환 → 자비스 초안 → 서브봇 팩트체크·실전팁 → 자비스 최종 정리 순서로 이어집니다." },
    obsidian: { icon: "📚", title: "옵시디언 검색방", body: "볼트에 쌓인 노트에서 바로 찾아 답합니다." }
  };
  function gcEmptyHTML() {
    var meta = GC_ROOM_EMPTY[gcTab] || GC_ROOM_EMPTY.chat;
    return '<div class="gc-empty"><div class="gc-empty-icon">' + esc(meta.icon) + '</div><strong>' + esc(meta.title) + '</strong>' +
      '<p>' + esc(meta.body) + '</p>' +
      '<div class="gc-quick"><span>오늘 일정</span><span>증시 브리핑</span><span>블로그 조회수</span><span>광주 날씨</span></div></div>';
  }

  /* 지금 방에 해당하는 작업함 행 — 1:1 방은 담당(kind)으로, 릴레이 방은 Room=relay/릴레이 표시로 가른다. */
  function roomTaskKind() {
    var meta = GC_ROOM_META[gcTab];
    return meta ? meta.key : "";
  }
  function roomTasks() {
    var kind = roomTaskKind();
    if (!kind) return [];
    if (kind === "relay") return relayTasks();
    return tasks.filter(function (t) { return taskKind(t) === kind; });
  }

  /* 대화 피드 — 지금 방의 작업(지시→답변)만 시간순으로 보여 준다.
     방을 바꿔도 다른 방의 기록은 섞이지 않는다. */
  /* 메타 뮤즈 대화 한 건 → 지시 말풍선 + 답변 말풍선 (gcTaskTurnHTML 패턴) */
  function museChatTurnHTML(m) {
    var meta = OWNER_META.muse;
    var k = kstUtcParts(m.at || Date.now());
    var when = pad2(k.h) + ":" + pad2(k.mi);
    var html = '<section class="gc-turn gc-task-turn">';
    html += '<div class="gc-user-row"><div class="gc-user-bubble">' + esc(m.message) + '</div><span class="gc-time">' + esc(when) + " · " + esc(meta.name) + '</span></div>';
    html += '<div class="gc-agent-row"><span class="gc-avatar" aria-hidden="true">' + meta.emoji + '</span><div class="gc-agent-content">' +
      '<span class="gc-agent-name" style="color:' + meta.color + '">' + esc(meta.name) + ' <span>' + (m.status === "done" ? "답변 도착" : "확인 중") + '</span></span>';
    if (m.reply) {
      var flat = String(m.reply).replace(/\s+/g, " ").trim();
      html += '<div class="gc-agent-bubble">' + esc(flat.length > 420 ? flat.slice(0, 420) + "…" : flat) + '</div>';
    } else if (m.status === "done") {
      html += '<div class="gc-agent-bubble gc-wait">답변이 도착했는데 본문이 비어 있어요.</div>';
    } else {
      html += '<div class="gc-agent-bubble gc-wait">메타 뮤즈가 확인 중이에요…<span class="gc-typing" aria-hidden="true"><span></span><span></span><span></span></span></div>';
    }
    return html + '</div></div></section>';
  }

  /* 메타 뮤즈 방 피드 — 시트 작업함(roomTasks)은 보이지 않는다. 대화 비우기(gcClearedAt) 이후 기록만 보인다. */
  function museChatFeedHTML() {
    var rows = [];
    museChat.forEach(function (m) {
      if (m.at && m.at <= gcClearedAt) return;
      rows.push({ ts: m.at || 0, seq: 1, html: museChatTurnHTML(m) });
    });
    pendingChat.forEach(function (p) {
      if (p.target !== "muse") return;
      rows.push({ ts: p.at, seq: 2, html: gcPendingTurnHTML(p) });
    });
    if (!rows.length) {
      return '<div class="gc-empty"><div class="gc-empty-icon">🤖</div><strong>메타 뮤즈와의 대화가 비어 있습니다.</strong>' +
        '<p>아래에 물어보면 구글 시트 작업함이 아니라 릴레이 서버의 메타 뮤즈 큐로 가고, 답변이 이 방에 표시됩니다. 본폰 자비스(🤖 자비스)와는 다른 대상이에요.</p></div>';
    }
    rows.sort(function (a, b) { return (a.ts - b.ts) || (a.seq - b.seq); });
    if (rows.length > 40) rows = rows.slice(-40);
    return rows.map(function (r) { return r.html; }).join("");
  }

  function gcFeedHTML() {
    if (gcOwner === "muse") return museChatFeedHTML();
    var kind = roomTaskKind();
    var rows = [];
    roomTasks().forEach(function (t) {
      var stamp = taskStampMs(t);
      /* 읽을 수 없는 시각(null)은 '지운 시각 이후'라고 말할 수 없다 — 내보내지 않는다. */
      if (stamp !== null && stamp > gcClearedAt) rows.push({ ts: stamp, seq: 1, html: gcTaskTurnHTML(t) });
    });
    pendingChat.forEach(function (p) {
      if (p.target !== kind) return;
      rows.push({ ts: p.at, seq: 2, html: gcPendingTurnHTML(p) });
    });
    if (!rows.length) return gcEmptyHTML();
    rows.sort(function (a, b) { return (a.ts - b.ts) || (a.seq - b.seq); });
    if (rows.length > 40) rows = rows.slice(-40);
    return rows.map(function (r) { return r.html; }).join("");
  }

  function gcBoardCardHTML(t) {
    var kind = taskKind(t), meta = taskOwnerMeta(t);
    var reply = taskReplyText(t), result = taskResultText(t);
    var preview = String(reply || result || "").replace(/\s+/g, " ").trim();
    var stageBadge = kind === "relay" ? '<span class="gc-tc-stage">🔄 ' + esc(relayStage(t)) + '단계/' + esc(relayStepsFor(t).length) + '</span>' : '';
    var html = '<article class="gc-task-card ' + esc(t.Status || "pending") + (kind === "uwon" ? " is-partner" : kind === "relay" ? " is-relay" : kind === "servant" ? " is-servant" : "") + '" data-task="' + esc(t.Id) + '"' + rowKeyHTML(t) + ' role="button" tabindex="0" aria-label="작업 결과물 상세 보기">';
    html += '<div class="gc-tc-top"><span class="gc-tc-owner">' + esc(meta.label) + '</span>' + stageBadge +
      '<span class="gc-tc-status ' + esc(t.Status) + '">' + esc(statusLabel(t.Status)) + '</span>' +
      '<span class="gc-tc-time">' + esc(fmtTaskTime(t.UpdatedAt || t.CreatedAt, true)) + '</span></div>';
    html += '<p class="gc-tc-title">' + esc(taskTitle(t)) + '</p>';
    html += preview
      ? '<p class="gc-tc-reply">' + esc(preview.length > 160 ? preview.slice(0, 160) + "…" : preview) + '</p>'
      : '<p class="gc-tc-reply muted">' + (t.Status === "done" ? "답변 본문이 시트에 저장되지 않았습니다." : (kind === "jarvis" ? "답변 대기 중" : meta.label + " 답변 대기 중")) + '</p>';
    html += '<div class="gc-tc-foot"><span class="gc-tc-id">#' + esc(t.Id) + " · " + esc(roomName(t.Room)) + '</span>';
    if (result) html += '<button type="button" class="gc-tc-copy" data-task-copy="' + esc(t.Id) + '"' + rowKeyHTML(t) + ' title="결과물 전문 복사" aria-label="결과물 전문 복사">📋 복사</button>';
    html += result ? '<button type="button" class="gc-tc-open" data-task-open="' + esc(t.Id) + '"' + rowKeyHTML(t) + '>📄 결과물 전문</button>' : '<span class="gc-tc-hint">답변 보기 ›</span>';
    return html + '</div></article>';
  }

  function gcBoardHTML() {
    var list = gcFilteredTasks().slice().sort(function (a, b) { return (taskSortMs(b) - taskSortMs(a)) || (idNum(b.Id) - idNum(a.Id)); });
    if (!list.length) {
      return emptyStateHTML("gc-board-empty", roomTasks().length ? "이 필터에 해당하는 작업이 없습니다." : "이 방에는 아직 작업 결과물이 없습니다. 왼쪽에 일을 적어 보내 보세요.");
    }
    return list.map(gcBoardCardHTML).join("");
  }

  function gcBoardFiltersHTML() {
    var list = roomTasks();
    var open = list.filter(function (t) { return t.Status === "pending" || t.Status === "running"; }).length;
    var done = list.filter(function (t) { return t.Status === "done"; }).length;
    var defs = [["all", "📋 전체", list.length], ["open", "⏳ 진행", open], ["done", "✅ 완료", done]];
    return defs.map(function (d) {
      var on = gcFilter === d[0];
      return '<button type="button" class="gc-filter' + (on ? " is-on" : "") + '" data-gc-filter="' + esc(d[0]) + '" aria-pressed="' + (on ? "true" : "false") + '">' + esc(d[1]) + ' <b>' + esc(d[2]) + '</b></button>';
    }).join("");
  }

  function gcStatusText() {
    if (!tasksLoaded) return tasksFail ? "작업함 연결 지연 · 다시 시도합니다" : "작업함 불러오는 중…";
    var open = tasks.filter(function (t) { return t.Status === "pending" || t.Status === "running"; }).length;
    var stamp = tasksStamp();
    return "작업함 " + tasks.length + "건" + (open ? " · 처리 중 " + open + "건" : " · 대기 없음") + (stamp ? " · " + stamp + " 갱신" : "") + (tasksFail >= 2 ? " · 연결 지연" : "");
  }

  var GC_OWNER_HINT = {
    jarvis: "🤖 자비스 · 구글 시트 작업함에 등록하고 처리 결과를 이 대화로 가져옵니다",
    servant: "🕵️ 서브봇 · 서브폰 피클이 자료조사·탐색을 맡습니다 (5분 워커가 집어 갑니다)",
    uwon: "🩷 우현피클 · 우현피클 작업함으로 전달합니다 (자비스는 처리하지 않아요)",
    relay: "🔄 3대장 릴레이 · 1단계 우현(프롬프트) → 2단계 자비스(초안) → 3단계 서브봇(팩트체크·실전팁) → 4단계 자비스(최종)가 바통을 이어받습니다",
    muse: "🤖 메타 뮤즈 · 메타 Muse에게 직접 물어보고 답을 이 대화로 가져옵니다",
  };
  var GC_TARGETS = [["jarvis", "🤖 자비스"], ["servant", "🕵️ 서브봇"], ["uwon", "🩷 우현피클"], ["relay", "🔄 3대장 릴레이"], ["muse", "🤖 메타 뮤즈"]];
  var GC_PLACEHOLDER = {
    jarvis: "🤖 자비스에게 질문하거나 업무를 맡겨 주세요.",
    servant: "🕵️ 서브봇에게 조사·탐색할 일을 적어 주세요.",
    uwon: "🩷 우현피클에게 맡길 일을 적어 주세요.",
    relay: "🔄 3대장에게 맡길 일을 적어 주세요. 우현피클→자비스→서브봇→자비스 순서로 이어받습니다.",
    muse: "🤖 메타 뮤즈에게 물어보세요.",
  };
  function gcPlaceholder(kind) { return GC_PLACEHOLDER[kind] || GC_PLACEHOLDER.jarvis; }
  var GC_CHIPS = ["오늘 일정 정리해줘", "증시 브리핑 확인해줘", "블로그 조회수 알려줘", "광주 날씨 알려줘", "내일 할 일 정리해줘"];

  /* ── 🤝 피클 3대장 릴레이 채팅방 ───────────────────────────────
     작업함 시트의 한 행을 🩷 우현봇 → 🤖 자비스 → 🕵️ 서브봇 → 🤖 자비스의
     바통터치 대화로 풀어 보여 준다. 각 단계 담당이 Task의 단계 표기를
     [릴레이 2단계: …]처럼 바꾸고 다음 담당자에게 넘긴다. */
  function relayTextBlob(t) {
    return [String((t && t.Task) || ""), taskReplyText(t), taskResultText(t)].join("\n");
  }

  /* Task/Reply/Result 어디에든 단계 표시가 있으면 릴레이 작업으로 본다. */
  function hasRelayMark(t) {
    var s = relayTextBlob(t);
    return /\[릴레이/.test(s) || /\[\s*[1-4]단계/.test(s);
  }

  /* 메인 구현의 isRelayTask(접두사 기준)와 합쳐, Reply/Result에 단계 흔적만 있어도 릴레이 방에 모은다. */
  function isRelayMarked(t) { return hasRelayMark(t); }

  /* 담당자(Assignee)나 [서브봇]·[우현피클] 접두사만 있는 작업 — '전체 에이전트 작업'에서 보여 준다. */
  function isAgentOwnedTask(t) {
    if (isRelayTask(t) || hasRelayMark(t)) return true;
    var a = cellText(t && t.Assignee);
    if (a === "서브봇" || a === "우현피클" || a === "자비스") return true;
    return taskKind(t) !== "jarvis";
  }

  /* 진행 중이면 지금 바통을 쥔 단계(1~4), 끝났으면 0. */
  function relayLiveStage(t) {
    var st = String((t && t.Status) || "pending");
    if (st === "done" || st === "failed") return 0;
    return relayStage(t);
  }

  /* Reply/Result를 [1단계 …] [2단계 …] [3단계 …] 머리말로 잘라 단계별 본문으로 나눈다. */
  function relayStageParts(t) {
    var raw = [taskReplyText(t), taskResultText(t)].filter(Boolean).join("\n\n");
    var out = {};
    if (!raw) return out;
    var re = /\[(\d)단계[^\]\n]*\]/g;
    var marks = [], m;
    while ((m = re.exec(raw))) {
      var stage = Number(m[1]);
      if (stage < 1 || stage > 4) continue;
      marks.push({ stage: stage, start: m.index, bodyStart: re.lastIndex });
    }
    if (!marks.length) {
      out[relayStage(t)] = raw.trim();
      return out;
    }
    marks.forEach(function (mk, i) {
      var end = i + 1 < marks.length ? marks[i + 1].start : raw.length;
      var body = raw.slice(mk.bodyStart, end).trim();
      if (!body) return;
      out[mk.stage] = out[mk.stage] ? out[mk.stage] + "\n\n" + body : body;
    });
    return out;
  }

  function relayTasks() {
    return tasks.filter(function (t) { return isRelayTask(t) || isRelayMarked(t); });
  }

  function agentScopedTasks() {
    return tasks.filter(gcAgentScope === "all" ? isAgentOwnedTask : function (t) { return isRelayTask(t) || isRelayMarked(t); });
  }

  function relayActiveTask() {
    var live = relayTasks().filter(function (t) { return t.Status === "pending" || t.Status === "running"; });
    live.sort(function (a, b) { return (taskSortMs(b) - taskSortMs(a)) || (idNum(b.Id) - idNum(a.Id)); });
    return live[0] || null;
  }

  function relayBadgeText() {
    var all = relayTasks();
    var active = all.filter(function (t) { return t.Status === "pending" || t.Status === "running"; }).length;
    return active + "/" + all.length;
  }

  function relayPipelineHTML() {
    var latest = relayActiveTask();
    var hold = latest ? relayLiveStage(latest) : 0;
    var steps = latest ? relayStepsFor(latest) : RELAY_STEPS;
    var html = '<div class="gc-agent-pipe" id="gc-agent-pipe" role="list" aria-label="릴레이 진행">';
    steps.forEach(function (a, i) {
      if (i) html += '<span class="gc-pipe-arrow" aria-hidden="true">→</span>';
      var cls = hold === a.stage ? " is-hold" : (hold > a.stage ? " is-past" : "");
      html += '<div class="gc-pipe-step' + cls + '" role="listitem" data-pipe-agent="' + esc(a.key) + '">' +
        '<span class="gc-pipe-emoji" aria-hidden="true">' + esc(a.emoji) + '</span>' +
        '<span class="gc-pipe-name">' + esc(a.name) + '<small>' + esc(a.role) + '</small></span>' +
        (hold === a.stage ? '<b class="gc-pipe-baton">바통</b>' : "") + '</div>';
    });
    html += '</div>';
    if (latest) {
      html += '<p class="gc-pipe-note">최근 릴레이 · <b>' + esc(taskTitle(latest, "릴레이 지시")) + '</b> — ' +
        esc(steps[hold - 1] ? steps[hold - 1].name : "우현피클") +
        esc(subject(steps[hold - 1] ? steps[hold - 1].name : "우현피클")) + ' 진행 중</p>';
    } else {
      html += '<p class="gc-pipe-note muted">진행 중인 릴레이가 없습니다. 아래에서 새 릴레이를 시작해 보세요.</p>';
    }
    return html;
  }

  function relayTurnHTML(t, agent, parts) {
    var body = parts[agent.stage] || "";
    var live = relayLiveStage(t);
    var hold = live === agent.stage;
    var complete = !!body && !hold;
    var pill = hold ? "바통 보유 중" : complete ? "완료" : (live ? "대기 중" : "기록 없음");
    var cls = hold ? "hold" : complete ? "done" : "wait";
    var html = '<div class="gc-relay-stage-row' + (hold ? " is-hold" : "") + '" data-relay-stage="' + esc(agent.stage) + '">' +
      '<span class="gc-relay-avatar" aria-hidden="true">' + esc(agent.emoji) + '</span>' +
      '<div class="gc-relay-stage-body">' +
      '<div class="gc-relay-who"><strong>' + esc(agent.name) + '</strong>' +
      '<span class="gc-relay-role">' + esc(agent.role) + '</span>' +
      '<span class="gc-relay-pill ' + cls + '">' + esc(pill) + '</span></div>';
    if (body) {
      var flat = String(body).replace(/\s+/g, " ").trim();
      var short = flat.length > 360 ? flat.slice(0, 360) + "…" : flat;
      html += '<div class="gc-relay-text">' + esc(short) + '</div>';
      if (flat.length > 360) {
        html += '<details class="gc-relay-more"><summary>결과 전문 보기</summary><div class="gc-relay-full">' + esc(body) + '</div></details>';
      }
    } else if (hold) {
      html += '<div class="gc-relay-wait">' + esc(agent.name) + esc(subject(agent.name)) + ' 바통을 이어받았습니다. 처리 결과가 여기에 쌓입니다.' +
        '<span class="gc-typing" aria-hidden="true"><span></span><span></span><span></span></span></div>';
    } else {
      html += '<div class="gc-relay-wait muted">아직 이 단계 기록이 없습니다.</div>';
    }
    return html + '</div></div>';
  }

  function relayThreadHTML(t) {
    var parts = relayStageParts(t);
    var open = taskOpenState(t);
    var html = '<section class="gc-relay-thread ' + esc(t.Status || "pending") + '" data-task="' + esc(t.Id) + '"' + rowKeyHTML(t) + '>';
    var acts = "";
    if (taskResultText(t) || taskReplyText(t)) {
      acts += '<button type="button" class="gc-relay-act" data-task-copy="' + esc(t.Id) + '"' + rowKeyHTML(t) + ' title="결과물 전문 복사" aria-label="결과물 전문 복사">📋</button>' +
        '<button type="button" class="gc-relay-act" data-task-save="' + esc(t.Id) + '"' + rowKeyHTML(t) + ' title="옵시디언 업로드" aria-label="옵시디언 업로드">💾</button>';
    }
    if (open && open !== "running" && !isCancelRequested(t) && !cancelRefusalAt(t)) {
      acts += '<button type="button" class="gc-relay-act gc-relay-cancel" data-task-cancel="' + esc(t.Id) + '"' + rowKeyHTML(t) + ' data-cancel-arm="정말 취소?" title="릴레이 취소"' +
        ' aria-label="릴레이 취소">✕</button>';
    }
    var headActs = acts ? '<span class="gc-relay-acts">' + acts + "</span>" : "";
    html += '<div class="gc-relay-thread-head"><span class="gc-relay-id">#' + esc(t.Id) + '</span>' +
      '<span class="gc-relay-status ' + esc(t.Status || "pending") + '">' + esc(statusLabel(t.Status)) + '</span>' +
      '<span class="gc-relay-time">' + esc(fmtTaskTime(t.UpdatedAt || t.CreatedAt, true)) + '</span>' + headActs + '</div>';
    html += '<div class="gc-relay-user"><span class="gc-relay-face" aria-hidden="true">👤</span>' +
      '<div class="gc-relay-user-bubble"><span class="gc-relay-user-tag">지시</span>' + esc(taskTitle(t, "릴레이 지시")) + '</div></div>';
    relayStepsFor(t).forEach(function (a) { html += relayTurnHTML(t, a, parts); });
    return html + '</section>';
  }

  function relayPendingHTML(p) {
    var label = p.target === "relay" ? "🤝 3대장 릴레이" : p.target === "subbot" ? "🍊 명왕서브봇" : p.target === "uwon" ? "🩷 우현피클" : "🤖 자비스";
    return '<section class="gc-relay-thread gc-relay-pending">' +
      '<div class="gc-relay-user"><span class="gc-relay-face" aria-hidden="true">👤</span>' +
      '<div class="gc-relay-user-bubble"><span class="gc-relay-user-tag">지시</span>' + esc(p.text) + '</div></div>' +
      '<div class="gc-relay-pending-note">' + (p.failed ? "작업함에 넣지 못했어요. 잠시 뒤 다시 보내 주세요." : esc(label) + ' · 작업함 등록 중…') + '</div></section>';
  }

  function relayEmptyHTML() {
    return '<div class="gc-agents-empty"><div class="gc-empty-icon">🔄</div>' +
      '<strong>아직 릴레이가 없습니다.</strong>' +
      '<p>새 주제를 보내면 작업함에 <b>Room=relay</b> 로 접수되어 🩷 우현 프롬프트 변환 → 🤖 자비스 초안 → 🕵️ 서브봇 팩트체크·실전팁 → 🤖 자비스 최종 정리 순서로 이어집니다. 아래 예시를 눌러 시작해 보세요.</p>' +
      '<div class="gc-relay-examples">' + RELAY_EXAMPLES.map(function (ex) {
        return '<button type="button" class="gc-relay-example" data-gc-relay-example="' + esc(ex) + '">💡 ' + esc(ex) + '</button>';
      }).join("") + '</div></div>';
  }

  function agentsFeedHTML() {
    var list = agentScopedTasks().slice().sort(function (a, b) {
      return (taskSortMs(b) - taskSortMs(a)) || (idNum(b.Id) - idNum(a.Id));
    });
    if (!list.length && !relayPending.length) return relayEmptyHTML();
    var html = "";
    relayPending.forEach(function (p) { html += relayPendingHTML(p); });
    list.forEach(function (t) { html += relayThreadHTML(t); });
    return html;
  }

  function agentScopeButtonsHTML() {
    var defs = [["relay", "🤝 릴레이만"], ["all", "🗂 전체 에이전트 작업"]];
    return defs.map(function (d) {
      var on = gcAgentScope === d[0];
      return '<button type="button" class="gc-agent-scope' + (on ? " is-on" : "") + '" data-gc-agent-scope="' + esc(d[0]) + '" aria-pressed="' + (on ? "true" : "false") + '">' + esc(d[1]) + '</button>';
    }).join("");
  }

  function agentsHTML() {
    var html = '<section class="gc-agents-col" aria-label="피클 3대장 에이전트 채팅방">';
    html += '<div class="gc-agents-head"><div class="gc-agents-title"><h3>🔄 릴레이 채팅방</h3>' +
      '<p>Room=relay 접수 → 우현 프롬프트 변환 → 자비스 초안 → 서브봇 팩트체크·실전팁 → 자비스 최종 정리</p></div></div>';
    html += '<div class="gc-agents-pipe-wrap" id="gc-agent-pipe-wrap">' + relayPipelineHTML() + '</div>';
    html += '<div class="gc-agents-bar"><div class="gc-agent-scopes" id="gc-agent-scopes" role="group" aria-label="작업 범위">' + agentScopeButtonsHTML() + '</div>' +
      '<span class="gc-agents-total" id="gc-agents-total">' + agentScopedTasks().length + '건</span></div>';
    html += '<div class="gc-agents-feed" id="gc-agents-feed">' + agentsFeedHTML() + '</div>';
    html += '<div class="gc-agents-composer">' +
      '<form class="gc-input-row" id="gc-agents-form" autocomplete="off">' +
      '<label class="sr" for="gc-agent-input">릴레이로 맡길 새 주제</label>' +
      '<textarea id="gc-agent-input" rows="1" maxlength="1000" placeholder="🔄 새 주제를 적어 주세요. 예: 광주 주말 코스 조사해서 일정표로 정리해줘"></textarea>' +
      '<button type="submit" id="gc-agents-send">릴레이 시작</button></form>' +
      '<p class="gc-hint" id="gc-agents-hint">' + esc(RELAY_HINT) + '</p></div>';
    return html + '</section>';
  }

  function bindAgentFeed(root) {
    if (!root) return;
    bindTaskResultActions(root);
    bindTaskCancel(root);
    var exs = root.querySelectorAll("[data-gc-relay-example]");
    for (var i = 0; i < exs.length; i++) {
      (function (b) {
        b.addEventListener("click", function () {
          var field = document.getElementById("gc-agent-input");
          if (field) {
            field.value = b.getAttribute("data-gc-relay-example") || "";
            field.focus();
            gcAutoGrow(field);
          }
          blip(760, 0.04);
        });
      })(exs[i]);
    }
  }

  /* 같은 지시 행이 시트에 나타나면 등록 중 말풍선을 걷어 낸다. */
  function reconcileRelayPending() {
    relayPending = relayPending.filter(function (p) {
      if (p.failed) return Date.now() - p.at < 8000;
      var hit = tasks.some(function (t) {
        return String(t.Task || "").indexOf(String(p.text).slice(0, 24)) >= 0
          && (String(t.Room || "") === RELAY_ROOM || isRelayMarked(t));
      });
      return !hit && Date.now() - p.at < 180000;
    });
  }

  /* 🔄 릴레이 시작 — 작업함에 `Room=relay` 행으로 접수한다.
     작업함 C열(Room)이 relay 인 pending 행을 우현봇이 집어 1단계 초안을 쓴다.
     (예전 `[릴레이 1단계: 서브봇→…]` 접두사 행은 옛 순서로 계속 읽는다.) */
  function gcRelaySend(raw) {
    var text = String(raw || "").trim();
    if (!text) return false;
    if (taskSendBlocked(text, RELAY_ROOM)) {
      pushToast("방금 같은 지시를 보냈어요 · 중복 전송을 막았습니다");
      return false;
    }
    var item = { id: "gcr-" + Date.now() + "-" + Math.floor(Math.random() * 1000), text: text, target: "relay", at: Date.now(), failed: false };
    relayPending.push(item);
    if (relayPending.length > 6) relayPending.shift();
    gcPaint();
    var feed = document.getElementById("gc-agents-feed");
    if (feed) feed.scrollTop = 0;
    postTask(text, RELAY_ROOM, function (ok, payload) {
      if (!ok) {
        item.failed = true;
        addLive("릴레이 작업함 전송 실패 · 잠시 뒤 다시 시도합니다", "warn");
        pushToast("작업함 전송 실패 · 연결을 확인해 주세요" + (payload && payload.error === "unauthorized" ? " (인증 확인)" : ""), "task-send-fail");
        gcPaint();
        return;
      }
      addLive("🔄 릴레이 접수 · Room=relay (우현 프롬프트 변환 대기)", "task");
      pushToast("🔄 릴레이를 시작했어요 · 우현(프롬프트) → 자비스(초안) → 서브봇(팩트체크·실전팁) → 자비스(최종) 순서로 이 방에 쌓입니다", "relay-started");
      loadTasks();
      setTimeout(function () { loadTasks(); }, 6000);
      setTimeout(function () { loadTasks(); }, 20000);
    });
    return true;
  }

  /* ===== 📚 옵시디언 검색방 (Round 20 개편) =====
     백엔드 검색 API 를 직접 부르지 않고 `Pickle Office 작업함`(Tasks) `Room=obsidian` 행으로 접수한다.
     자비스 워커가 볼트를 뒤져 `E Reply`(한 줄 요약)와 `F Result`(상세)를 채우면 이 방이 그대로 보여 준다.
     기록 규격: Room=obsidian, Task="[자비스] [옵시디언 검색] <질문>", Status=pending→done,
     취소는 기존과 같이 `[서브봇] TASK_CANCEL #<Id>` 행(서브봇 워커가 처리).
     (Apps Script 가 Assignee 열 쓰기를 지원하는지 확인할 수 없어, Assignee 가 비어도 자비스 워커가
      Room=obsidian + Task 접두사로 집을 수 있게 설계했다.) */
  var OBSIDIAN_TAG = "[옵시디언 검색]";
  var OBSIDIAN_PREFIX = "[자비스] " + OBSIDIAN_TAG;
  var OBS_KEY = "jabis-office-obsidian-v1";
  var obsLegacy = [];   /* 개편 전 로컬 기록 — 읽기 전용 호환 */
  try {
    var obsSaved = JSON.parse(localStorage.getItem(OBS_KEY) || "[]");
    if (Array.isArray(obsSaved)) obsLegacy = obsSaved.slice(-20);
  } catch (e) { obsLegacy = []; }
  /* 시트에 행이 나타나기 전 보여 주는 낙관적 질문 — 행이 보이면 걷어 낸다. */
  var obsPending = [];
  var OBS_CHIPS = ["내가 최근에 적은 메모 요약해줘", "지난 회의에서 정한 것 찾아줘", "이번 달 블로그 아이디어 모아줘", "여행 계획 노트 보여줘"];

  function obsNoteChipHTML(n) {
    var title = String((n && n.title) || "").trim() || String((n && n.path) || "").replace(/\.md$/i, "").split("/").pop() || "노트";
    var ref = String((n && n.reference) || "").trim() || ("[[" + title + "]]");
    return '<button type="button" class="gc-obs-note" data-obs-copy="' + esc(ref) + '" title="' + esc((n && n.path) || ref) + '">📄 ' + esc(ref) + "</button>";
  }

  /* 답변 본문(Result/Reply)에서 [[위키링크]]만 뽑아 복사 칩으로 — 서버가 따로 주지 않아도 된다.
     · 별칭 `[[노트|별칭]]`·헤딩 `[[노트#제목]]`·경로 `[[폴더/노트]]` 는 노트 이름만 남긴다.
     · 같은 노트가 여러 번 나와도 칩은 하나(최대 6개).
     · 코드블록·인라인 코드 안의 `[[...]]` 는 링크가 아니라 예시/코드이므로 칩으로 만들지 않는다.
     · 노트 이름은 한 줄·120자까지만 인정한다(줄바꿈을 건너뛰어 문장을 삼키지 않게). */
  function obsLinksFrom(text) {
    var s = String(text || "");
    s = s.replace(/```[\s\S]*?(?:```|$)/g, " ").replace(/~~~[\s\S]*?(?:~~~|$)/g, " ");
    s = s.replace(/`[^`\n]*`/g, " ");
    var out = [], seen = {};
    var re = /\[\[([^\[\]|#\n]{1,120})(?:[|#][^\]\n]*)?\]\]/g, m;
    while ((m = re.exec(s))) {
      var name = m[1].trim();
      if (!name || seen[name]) continue;
      seen[name] = 1;
      out.push({ title: name, reference: "[[" + name + "]]" });
      if (out.length >= 6) break;
    }
    return out;
  }

  function obsTasks() {
    return tasks.filter(function (t) { return taskKind(t) === OBSIDIAN_ROOM; })
      .sort(function (a, b) { return taskSortMs(a) - taskSortMs(b); })
      .slice(-20);
  }

  var OBS_STATE_TEXT = {
    pending: "자비스가 볼트에서 찾는 중",
    running: "자비스가 답을 정리하는 중",
    done: "답변 도착",
    canceled: "취소됨",
    failed: "답변 실패"
  };

  function obsTaskHTML(t) {
    var id = esc(t.Id);
    var keyAttr = rowKeyHTML(t);
    var q = taskTitle(t);
    var reply = taskReplyText(t).trim(), result = taskResultText(t).trim();
    var body = result || reply;
    var status = String(t.Status || "pending");
    var open = taskOpenState(t);
    var cancelled = open && isCancelRequested(t);
    var refused = open && !cancelled && !!cancelRefusalAt(t);
    var stateText = cancelled ? "취소 요청됨 · 워커가 곧 취소합니다"
      : refused ? "중단 불가 · 이미 시작된 검색이에요"
      : (OBS_STATE_TEXT[status] || status);
    var links = obsLinksFrom(body);
    var html = '<div class="gc-obs-turn" data-obs-task="' + id + '">';
    html += '<div class="gc-obs-q"><span class="gc-obs-time">' + esc(fmtTaskTime(t.CreatedAt)) + " · #" + id + " · " +
      esc(stateText) + "</span>" + esc(q) + "</div>";
    if (links.length) html += '<div class="gc-obs-notes">' + links.map(obsNoteChipHTML).join("") + "</div>";
    if (body) {
      var summary = reply && result && reply.replace(/\s+/g, " ").trim() !== result.replace(/\s+/g, " ").trim()
        ? reply.replace(/\s+/g, " ").slice(0, 140) : "볼트 검색 결과";
      html += '<div class="gc-obs-card"><div class="gc-obs-card-head"><span class="gc-obs-speaker">📚 자비스</span>' +
        '<span class="gc-obs-model">Room=obsidian</span>' +
        (open ? "" : '<span class="gc-obs-model">' + esc(fmtTaskTime(t.UpdatedAt || t.CreatedAt, true)) + "</span>") + "</div>" +
        '<div class="gc-obs-role">' + esc(summary) + "</div>" +
        '<div class="b-body gc-obs-body">' + brainBodyHTML(body) + "</div>" +
        '<div class="gc-obs-notes">' +
          '<button type="button" class="gc-obs-note" data-task-copy="' + id + '"' + keyAttr + ' title="답변 전체 복사">📋 답변 복사</button>' +
          '<button type="button" class="gc-obs-note" data-task-open="' + id + '"' + keyAttr + '>📄 전문 보기</button>' +
        "</div></div>";
    } else if (open) {
      html += '<div class="gc-obs-loading">📚 작업함에 접수됨 · 자비스가 볼트에서 노트를 찾고 답을 씁니다…</div>';
    } else if (status === "canceled") {
      html += '<div class="gc-obs-loading">취소된 검색입니다.</div>';
    } else {
      html += '<div class="gc-obs-loading">아직 답변이 기록되지 않았습니다.</div>';
    }
    /* running 은 워커가 되돌리지 않는다(`cancel_reply`) — 거절과 같이 취소 버튼을 두지 않는다. */
    if (open && !isCancelRequested(t) && !refused && status !== "running") {
      html += '<div class="gc-obs-notes"><button type="button" class="gc-obs-note" data-task-cancel="' + id + '"' + keyAttr +
        ' data-cancel-arm="정말 취소?" aria-label="이 검색 취소">✕ 검색 취소</button></div>';
    }
    return html + "</div>";
  }

  function obsPendingHTML(p) {
    return '<div class="gc-obs-turn gc-obs-pending">' +
      '<div class="gc-obs-q"><span class="gc-obs-time">' + esc(p.time) + " · " + (p.failed ? "접수 실패" : "작업함에 넣는 중") + "</span>" + esc(p.question) + "</div>" +
      (p.failed
        ? '<div class="gc-obs-err">작업함에 넣지 못했어요. 잠시 뒤 다시 보내 주세요.</div>'
        : '<div class="gc-obs-loading">📚 작업함에 넣는 중이에요…</div>') + "</div>";
  }

  /* 개편 전 로컬 기록 — 답변 본문·참고 노트 칩을 그대로 보여 준다(읽기 전용). */
  function obsTurnHTML(t) {
    var notes = Array.isArray(t.notes) ? t.notes : [];
    var html = '<div class="gc-obs-turn" data-obs-id="' + esc(t.id) + '">';
    html += '<div class="gc-obs-q"><span class="gc-obs-time">' + esc(t.time || "") + "</span>" + esc(t.question) + "</div>";
    if (notes.length) html += '<div class="gc-obs-notes">' + notes.slice(0, 6).map(obsNoteChipHTML).join("") + "</div>";
    if (t.reply) {
      html += '<div class="gc-obs-card"><div class="gc-obs-card-head">' +
        '<span class="gc-obs-speaker">' + esc(t.reply.emoji || "📚") + " " + esc(t.reply.name || "옵시디언") + "</span>" +
        '<span class="gc-obs-model">' + esc(t.reply.model || t.reply.provider || "") + "</span></div>" +
        '<div class="gc-obs-role">' + esc(t.reply.role || "볼트 검색") + (notes.length ? " · 노트 " + notes.length + "건 참고" : "") + "</div>" +
        '<div class="b-body gc-obs-body">' + brainBodyHTML(t.reply.text || "") + "</div></div>";
    }
    if (t.error) html += '<div class="gc-obs-err">' + esc(t.error) + "</div>";
    return html + "</div>";
  }

  function obsLivingCount() {
    return obsTasks().length + obsPending.filter(function (p) { return !p.failed && Date.now() - p.at < 180000; }).length;
  }

  function obsidianFeedHTML() {
    var list = obsTasks();
    var live = obsPending.filter(function (p) { return Date.now() - p.at < 180000; });
    if (!list.length && !live.length && !obsLegacy.length) {
      return '<div class="gc-obs-empty"><strong>📚 옵시디언 검색방</strong>' +
        "질문은 <b>작업함(Room=obsidian)</b>에 접수되고, 자비스가 볼트 노트를 찾아 이 방에 답합니다.<br/>" +
        "답변에 나온 [[노트]] 칩을 누르면 위키링크를 복사합니다.<br/><br/>" +
        "아래 예시를 누르거나 질문을 적어 보세요.</div>";
    }
    var html = "";
    if (obsLegacy.length) {
      html += '<details class="gc-obs-legacy"><summary>🗂 개편 전 검색 기록 ' + obsLegacy.length + "건</summary>" +
        obsLegacy.map(obsTurnHTML).join("") + "</details>";
    }
    html += list.map(obsTaskHTML).join("");
    html += live.map(obsPendingHTML).join("");
    return html;
  }

  /* 시트에 새 행이 나타나면 낙관적 질문 말풍선을 걷어 낸다.
     같은 질문을 전에 했어도 그 옛 답(이미 보던 행)은 새 접수의 증거가 아니다 —
     보낼 때 이미 있던 Id 는 `known` 에 담아 두고 건너뛴다. */
  function reconcileObsPending() {
    if (!obsPending.length) return;
    var now = Date.now();
    obsPending = obsPending.filter(function (p) {
      if (p.failed) return now - p.at < 45000;
      var want = String(p.question).replace(/\s+/g, " ").trim();
      for (var i = 0; i < tasks.length; i++) {
        var t = tasks[i];
        if (taskKind(t) !== OBSIDIAN_ROOM) continue;
        if (p.known && p.known[String(t.Id)]) continue;
        if (taskTitle(t).replace(/\s+/g, " ").trim() === want) return false;
      }
      return now - p.at < 180000;
    });
  }

  function bindObsidianFeed(root) {
    if (!root) return;
    /* 피드의 작업 카드도 패널과 같은 바인더를 쓴다(열기·복사·취소·업로드 한 벌). */
    bindTaskRows(root);
    var chips = root.querySelectorAll("[data-obs-copy]");
    for (var i = 0; i < chips.length; i++) {
      (function (b) {
        b.addEventListener("click", function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          var ref = b.getAttribute("data-obs-copy") || "";
          copyTextToClipboard(ref)
            .then(function () { pushToast("📋 " + ref + " 복사됨"); })
            .catch(function () { pushToast("복사하지 못했습니다 · 길게 눌러 직접 복사해 주세요"); });
          blip(760, 0.04);
        });
      })(chips[i]);
    }
  }

  function paintObsidianFeed() {
    var box = document.getElementById("gc-obs-feed");
    if (!box) return;
    var near = box.scrollHeight - box.scrollTop - box.clientHeight < 140;
    setHTML(box, obsidianFeedHTML());
    bindObsidianFeed(box);
    if (near) box.scrollTop = box.scrollHeight;
    var cnt = document.getElementById("gc-obs-count");
    if (cnt) cnt.textContent = obsLivingCount() ? String(obsLivingCount()) : "";
  }

  /* 질문 → 작업함 `Room=obsidian` 행. 백엔드 검색 호출은 하지 않는다. */
  function askObsidian(raw) {
    /* 입력창 maxlength 와 같은 500자 상한 — 붙여넣기·칩·프로그램 호출도 같은 규격을 지킨다. */
    var q = String(raw || "").trim().slice(0, 500);
    if (!q) { pushToast("📚 볼트에 물어볼 내용을 적어 주세요"); return; }
    var payload = OBSIDIAN_PREFIX + " " + q;
    if (taskSendBlocked(payload, OBSIDIAN_ROOM)) {
      pushToast("방금 같은 질문을 보냈어요 · 중복 접수를 막았습니다");
      return;
    }
    var known = {};
    tasks.forEach(function (t) { known[String(t.Id)] = 1; });
    var item = { time: hhmm(), question: q, at: Date.now(), failed: false, known: known };
    obsPending.push(item);
    if (obsPending.length > 6) obsPending.shift();
    paintObsidianFeed();
    blip(880, 0.05);
    postTask(payload, OBSIDIAN_ROOM, function (ok, res) {
      if (res === "duplicate") { pushToast("방금 같은 질문을 보냈어요 · 중복 접수를 막았습니다"); return; }
      if (!ok) {
        item.failed = true;
        addLive("옵시디언 검색 접수 실패 · 잠시 뒤 다시 시도합니다", "warn");
        pushToast("작업함에 넣지 못했어요 · 연결을 확인해 주세요", "obsidian-ask-fail");
        paintObsidianFeed();
        return;
      }
      addLive("📚 옵시디언 검색 접수 · " + q.slice(0, 32), "task");
      pushToast("📚 작업함에 접수했어요 · 자비스가 볼트에서 찾아 이 방에 답합니다");
      loadTasks();
      setTimeout(function () { loadTasks(); }, 5000);
      setTimeout(function () { loadTasks(); }, 15000);
    });
  }

  function obsidianHTML() {
    var obsN = obsLivingCount();
    var html = '<section class="gc-obsidian-col" aria-label="📚 옵시디언 검색">';
    html += '<div class="gc-obs-head"><div class="gc-obs-title"><h3>📚 옵시디언 검색 <span class="gc-obs-total" id="gc-obs-count">' + (obsN ? esc(obsN) : "") + "</span></h3>" +
      "<p>질문은 작업함 Room=obsidian 으로 접수 · 자비스가 볼트에서 찾아 답합니다</p></div></div>";
    html += '<div class="gc-obs-feed" id="gc-obs-feed">' + obsidianFeedHTML() + "</div>";
    html += '<div class="gc-obs-composer"><form class="gc-input-row" id="gc-obs-form" autocomplete="off">' +
      '<label class="sr" for="gc-obs-input">옵시디언에 물어볼 질문</label>' +
      '<textarea id="gc-obs-input" rows="1" maxlength="500" placeholder="📚 볼트에 물어보세요. 예: 지난주에 정리한 광주 여행 코스 노트 찾아줘"></textarea>' +
      '<button type="submit" id="gc-obs-send">검색</button></form>' +
      '<div class="gc-chips" id="gc-obs-chips" role="group" aria-label="빠른 질문">' +
      OBS_CHIPS.map(function (c) { return '<button type="button" class="gc-chip" data-obs-chip="' + esc(c) + '">' + esc(c) + "</button>"; }).join("") + "</div>" +
      '<p class="gc-hint" id="gc-obs-hint">볼트는 읽기만 합니다 · 답변·참고 노트는 이 방과 작업함에 남습니다</p></div>';
    return html + "</section>";
  }

  function groupChatHTML() {
    var cfg = loadBrainCfg(), st = brainStatusSummary();
    var room = GC_ROOM_META[gcTab] || GC_ROOM_META.chat;
    var html = '<div class="gc-shell" data-gc-tab="' + esc(gcTab) + '">';
    html += '<div class="p-head gc-head gc-app-bar"><span class="p-avatar gc-room-avatar">' + esc(room.emoji) + '</span>' +
      '<div class="p-title"><h2>' + esc(room.name) + '<span class="gc-live" aria-hidden="true"><i></i>LIVE</span></h2>' +
      '<p>' + esc(room.desc) + '</p></div>' +
      '<div class="gc-app-actions">' +
      '<button type="button" class="b-icon-btn" id="gc-refresh" title="작업함 새로고침" aria-label="작업함 새로고침">⟳</button>' +
      '<button type="button" class="b-icon-btn" id="b-clear-btn" title="대화 기록 비우기" aria-label="대화 비우기">🧹</button>' +
      '<button type="button" class="b-icon-btn" id="b-cfg-btn" title="연결 설정" aria-label="업무 서버 연결 설정">⚙️</button>' +
      '<button type="button" class="p-close" id="gc-close" aria-label="피클 대화 닫기">✕</button></div></div>';
    html += '<div class="gc-subbar"><span class="gc-status" id="gc-status"><span class="live-dot"></span>' + esc(gcStatusText()) + '</span>' +
      '<span class="gc-workflow"><span>지시 접수</span><i>→</i><span>작업함 처리</span><i>→</i><span>이 방으로 답변</span></span></div>';
    html += '<div class="b-cfg" id="b-cfg-box"' + (brainCfgOpen ? "" : " hidden") + '><label>Render 서버 URL<input id="b-api-url" type="url" value="' + esc(cfg.apiUrl) + '" /></label><div class="b-cfg-row"><button type="button" class="b-mini-btn primary" id="b-cfg-save">저장 · 연결 테스트</button><button type="button" class="b-mini-btn" id="b-cfg-reset">기본 URL 복원</button></div><p class="b-cfg-health" id="b-cfg-health">' + esc(officeHealthText()) + '</p><p class="b-cfg-health" id="b-cfg-warm"' + (officeHealthWarmText() ? "" : " hidden") + '>' + esc(officeHealthWarmText()) + '</p><p class="b-cfg-health" id="b-cfg-health-history">' + esc(officeHealthHistoryText()) + '</p></div>';
    html += '<div class="gc-subtabs" role="tablist" aria-label="피클 대화 방 전환">';
    GC_TAB_ORDER.forEach(function (tab) {
      var meta = GC_ROOM_META[tab];
      var badge = "";
      if (tab === "chat" || tab === "uwon" || tab === "servant") {
        var n = tasks.filter(function (t) { return taskKind(t) === meta.key; }).length;
        badge = n ? '<b id="gc-' + esc(tab) + '-count">' + n + '</b>' : '';
      } else if (tab === "agents") {
        badge = '<b id="gc-agents-count">' + relayBadgeText() + '</b>';
      } else {
        var obsN = obsLivingCount();
        badge = obsN ? '<b id="gc-obs-tab-count">' + esc(obsN) + '</b>' : '';
      }
      var on = gcTab === tab;
      html += '<button type="button" role="tab" class="gc-subtab' + (on ? " is-on" : "") + '" data-gc-tab-btn="' + esc(tab) +
        '" aria-selected="' + (on ? "true" : "false") + '">' + esc(meta.emoji) + ' ' + esc(meta.name) + ' ' + badge + '</button>';
    });
    html += '</div>';
    html += '<div class="gc-split-layout">';
    html += '<section class="gc-chat-col" aria-label="피클 대화 피드">';
    html += '<div class="gc-feed" id="gc-feed"><div class="gc-thread-list" id="b-thread-wrap">' + gcFeedHTML() + '</div></div>';
    html += '<div class="gc-composer">';
    html += '<div class="gc-room-pill"><span aria-hidden="true">' + esc(room.emoji) + '</span>' + esc(room.name) + '에게 보내기</div>';
    html += '<form class="gc-input-row" id="gc-form" autocomplete="off">' +
      '<label class="sr" for="gc-input">' + esc(room.name) + '에게 보낼 메시지</label>' +
      '<textarea id="gc-input" rows="1" maxlength="1000" placeholder="' + esc(gcPlaceholder(gcOwner)) + '"></textarea>' +
      '<button type="submit" id="gc-send">전송</button></form>' +
      '<p class="gc-hint" id="gc-hint">' + esc(GC_OWNER_HINT[gcOwner] || GC_OWNER_HINT.jarvis) + '</p>' +
      '<div class="gc-chips" id="gc-chips" role="group" aria-label="빠른 요청">' +
      GC_CHIPS.map(function (c) { return '<button type="button" class="gc-chip" data-gc-chip="' + esc(c) + '">' + esc(c) + '</button>'; }).join("") + '</div>';
    html += '</div></section>';
    html += '<section class="gc-board-col" aria-label="작업함 결과물">';
    html += '<div class="gc-board-head"><h3>📋 ' + esc(room.name) + ' 작업 결과물 <span id="gc-board-total">' + roomTasks().length + '</span></h3>' +
      '<button type="button" class="gc-board-refresh" id="gc-board-refresh">⟳ 새로고침</button></div>';
    html += '<div class="gc-board-filters" id="gc-board-filters">' + gcBoardFiltersHTML() + '</div>';
    html += '<div class="gc-board-list" id="gc-board-list">' + gcBoardHTML() + '</div>';
    html += '<p class="gc-board-foot" id="gc-board-foot">' + esc(tasksFootText()) + '</p>';
    html += '</section>';
    html += agentsHTML();
    html += obsidianHTML();
    html += '</div>';
    return html + '</div>';
  }

  /* 화면 전체를 다시 그리지 않고 피드·보드만 갱신한다(입력 중인 초안 보존) */
  function gcPaint() {
    if (!sel || sel.type !== "groupchat") return;
    var feedBox = document.getElementById("gc-feed");
    var near = feedBox ? (feedBox.scrollHeight - feedBox.scrollTop - feedBox.clientHeight < 140) : true;
    var keepTop = feedBox ? feedBox.scrollTop : 0;
    var boardBox = document.getElementById("gc-board-list");
    var keepBoardTop = boardBox ? boardBox.scrollTop : 0;
    var thread = document.getElementById("b-thread-wrap");
    if (thread) { setHTML(thread, gcFeedHTML()); bindTaskRows(thread); }
    var board = boardBox;
    if (board) { setHTML(board, gcBoardHTML()); bindTaskRows(board); }
    var filt = document.getElementById("gc-board-filters");
    if (filt) { setHTML(filt, gcBoardFiltersHTML()); bindGcFilterButtons(filt); }
    var st = document.getElementById("gc-status");
    if (st) setHTML(st, '<span class="live-dot"></span>' + esc(gcStatusText()));
    var tot = document.getElementById("gc-board-total");
    if (tot) tot.textContent = roomTasks().length;
    /* 방 탭 배지 — 지금 방과 다른 방의 건수도 함께 갱신한다 */
    GC_TAB_ORDER.forEach(function (tab) {
      var el = document.getElementById("gc-" + tab + "-count");
      if (!el) return;
      if (tab === "agents") { el.textContent = relayBadgeText(); return; }
      if (tab === "obsidian") { el.textContent = obsLivingCount() ? String(obsLivingCount()) : ""; return; }
      var key = GC_ROOM_META[tab].key;
      var n = tasks.filter(function (t) { return taskKind(t) === key; }).length;
      el.textContent = String(n);
    });
    var foot = document.getElementById("gc-board-foot");
    if (foot) foot.textContent = tasksFootText();
    /* 🔄 릴레이 채팅방 — 파이프라인·피드·배지도 같은 시점에 갱신한다 */
    var pipeWrap = document.getElementById("gc-agent-pipe-wrap");
    if (pipeWrap) setHTML(pipeWrap, relayPipelineHTML());
    var agentBox = document.getElementById("gc-agents-feed");
    if (agentBox) {
      /* 최신 릴레이가 위에 쌓이는 피드라 위쪽 위치를 지킨다. */
      var keepAgentTop = agentBox.scrollTop;
      setHTML(agentBox, agentsFeedHTML());
      bindAgentFeed(agentBox);
      agentBox.scrollTop = keepAgentTop;
    }
    var scopeBtns = document.querySelectorAll("[data-gc-agent-scope]");
    for (var sb = 0; sb < scopeBtns.length; sb++) {
      var scopeOn = scopeBtns[sb].getAttribute("data-gc-agent-scope") === gcAgentScope;
      scopeBtns[sb].classList.toggle("is-on", scopeOn);
      scopeBtns[sb].setAttribute("aria-pressed", scopeOn ? "true" : "false");
    }
    var agentTotal = document.getElementById("gc-agents-total");
    if (agentTotal) agentTotal.textContent = agentScopedTasks().length + "건";
    if (gcTab === "obsidian") paintObsidianFeed();
    /* 다시 그리기 전 위치를 되살린다 — 위로 올려 읽는 중이면 그 자리를 지킨다 */
    if (board) board.scrollTop = keepBoardTop;
    if (feedBox) feedBox.scrollTop = near ? feedBox.scrollHeight : keepTop;
  }

  function paintGcOwnerUI() {
    var pills = document.querySelectorAll("[data-gc-owner]");
    for (var i = 0; i < pills.length; i++) {
      var on = pills[i].getAttribute("data-gc-owner") === gcOwner;
      pills[i].classList.toggle("is-on", on);
      pills[i].setAttribute("aria-pressed", on ? "true" : "false");
    }
    var hint = document.getElementById("gc-hint");
    if (hint) hint.textContent = GC_OWNER_HINT[gcOwner] || GC_OWNER_HINT.jarvis;
    var field = document.getElementById("gc-input");
    if (field) field.placeholder = gcPlaceholder(gcOwner);
  }

  function setGcOwner(next) {
    if (next !== "jarvis" && next !== "servant" && next !== "uwon" && next !== "relay" && next !== "muse") return;
    gcOwner = next;
    if (next === "jarvis" || next === "servant" || next === "uwon" || next === "relay" || next === "muse") {
      taskOwner = next;
      try { localStorage.setItem(TASK_OWNER_KEY, next); } catch (e) {}
      if (cmdOwnerHint) paintOwnerUI();
    }
    paintGcOwnerUI();
  }

  /* 방 전환 — 방마다 입력창·피드가 다르므로 패널을 다시 그리고, 초안은 방별로 기억한다. */
  var gcDrafts = {};
  function gcFieldId() { return gcTab === "agents" ? "gc-agent-input" : gcTab === "obsidian" ? "gc-obs-input" : "gc-input"; }
  function rememberDraft() {
    var el = document.getElementById(gcFieldId());
    if (el) gcDrafts[gcTab] = el.value;
  }
  function setGcTab(next) {
    var target = GC_ROOM_META[next] ? next : "chat";
    if (target === gcTab) return;
    rememberDraft();
    gcTab = target;
    try { localStorage.setItem("jabis-office-gc-room-v1", gcTab); } catch (e) {}
    var meta = GC_ROOM_META[gcTab];
    if (meta && meta.key) setGcOwner(meta.key);
    renderPanel();
    var field = document.getElementById(gcFieldId());
    if (field) {
      field.value = gcDrafts[gcTab] || "";
      if (!isMobile) field.focus();
      gcAutoGrow(field);
    }
    var feedBox = document.getElementById(gcTab === "agents" ? "gc-agents-feed" : gcTab === "obsidian" ? "gc-obs-feed" : "gc-feed");
    if (feedBox) setTimeout(function () { feedBox.scrollTop = gcTab === "agents" ? 0 : feedBox.scrollHeight; }, 20);
  }

  function bindGcFilterButtons(root) {
    if (!root) return;
    var btns = root.querySelectorAll("[data-gc-filter]");
    for (var i = 0; i < btns.length; i++) {
      (function (el) {
        el.addEventListener("click", function () {
          var v = el.getAttribute("data-gc-filter");
          gcFilter = (v === "open" || v === "done") ? v : "all";
          gcPaint();
          blip(720, 0.04);
        });
      })(btns[i]);
    }
  }

  /* 지시 대상에 따라 시트 Task 앞에 붙일 접두사 — 워커들이 이 표시를 보고 자기 담당 행만 집어 간다 */
  function gcTaskPrefix(kind) {
    if (kind === "muse") return "";
    if (kind === "uwon") return PARTNER_TAG + " ";
    if (kind === "servant") return SERVANT_TAG + " ";
    if (kind === "relay") return RELAY_PREFIX + " ";
    return "";
  }

  /* 지시가 들어갈 작업함 방 — 🔄 릴레이는 반드시 `Room=relay` 로 보낸다.
     키워드 방(대표실/…)으로 보내면 [릴레이] 접두사만 남아 옛 3단계 흐름으로 읽히고
     우현봇(1단계)이 집지 않는다. 나머지 담당은 기존 방 규칙 그대로. */
  function taskPostRoom(kind, roomId) {
    if (kind === "relay") return RELAY_ROOM;
    /* 방이 고정된 작업은 호출부가 roomId 를 빼먹어도 잘못된 방(ceo)으로 새지 않는다. */
    if (kind === "obsidian") return OBSIDIAN_ROOM;
    if (kind === "news") return "news-analysis";
    return roomId || "ceo";
  }

  /* 시트 작업함에 넣는 낙관적 말풍선 — 실패하면 그 자리에서 실패로 바꾼다 */
  function gcSendMessage(raw) {
    var text = String(raw || "").trim();
    if (!text) return;
    var kind = gcOwner;
    var meta = OWNER_META[kind] || OWNER_META.jarvis;
    var payload = gcTaskPrefix(kind) + text;
    /* 방 결정은 `taskPostRoom` 한 곳만 한다. 남은 방은 대표실 하나라 키워드 분기(RULES)는
       2026-12-05 Round 42 에서 제거했다. */
    var room = taskPostRoom(kind, "ceo");
    if (taskSendBlocked(payload, room)) {
      pushToast("방금 같은 지시를 보냈어요 · 중복 전송을 막았습니다");
      return;
    }
    var item = {
      id: "gcp-" + Date.now() + "-" + Math.floor(Math.random() * 1000),
      text: text, target: kind, at: Date.now(), failed: false
    };
    pendingChat.push(item);
    if (pendingChat.length > 6) pendingChat.shift();
    gcPaint();
    var feedBox = document.getElementById("gc-feed");
    if (feedBox) feedBox.scrollTop = feedBox.scrollHeight;
    /* 🤖 메타 뮤즈는 시트 작업함(postTask)으로 가지 않고 릴레이 서버의 muse-chat 큐로 간다 */
    if (kind === "muse") {
      sendMuseChat(text, item);
      return;
    }
    postTask(payload, room, function (ok) {
      if (!ok) {
        item.failed = true;
        addLive("작업함 전송 실패 · 잠시 뒤 다시 시도합니다", "warn");
        pushToast("작업함 전송 실패 · 연결을 확인해 주세요", "task-send-fail");
        gcPaint();
        return;
      }
      addLive(kind === "jarvis" ? "작업함에 접수됨 (처리 대기 중)" : meta.label + " 작업함에 접수됨 (처리 대기 중)", "task");
      pushToast(kind === "jarvis" ? "작업함에 접수했어요 · 답변이 오면 이 대화에 표시됩니다"
        : kind === "relay" ? "🔄 3대장 릴레이 시작 · 1단계 우현피클이 이어받으면 이 대화에 표시됩니다"
        : meta.label + "에게 전달했어요 · 답변이 오면 이 대화에 표시됩니다");
      loadTasks();
      setTimeout(function () { loadTasks(); }, 4000);
      setTimeout(function () { loadTasks(); }, 15000);
    });
  }


  /* ── 🤖 메타 뮤즈 채팅 (릴레이 서버 /api/muse-chat 큐) ─────────────
     본폰 자비스(🤖 자비스)와는 다른 대상이다. 구글 시트 작업함으로 가지 않고
     릴레이 서버의 muse-chat 큐로 가며, 메타 Muse가 답하면 같은 피클 대화
     피드에 표시된다. 대화 기록은 이 탭의 sessionStorage에만 둔다(최대 40건).
     브라우저 코드에 X-API-Key나 어떤 비밀키도 넣지 않는다 — Google 로그인
     세션 토큰만 officeAuthHeaders로 Authorization: Bearer에 붙인다. */
  var MUSE_CHAT_KEY = "jabis-office-muse-chat-v1";
  var MUSE_CHAT_MAX = 40;
  var museChat = [];
  var museChatPolling = false;
  function saveMuseChat() {
    try { sessionStorage.setItem(MUSE_CHAT_KEY, JSON.stringify(museChat.slice(-MUSE_CHAT_MAX))); } catch (e) {}
  }
  function loadMuseChat() {
    museChat = [];
    try {
      var raw = sessionStorage.getItem(MUSE_CHAT_KEY);
      if (!raw) return;
      var parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) museChat = parsed.filter(function (m) { return m && typeof m.message === "string"; }).slice(-MUSE_CHAT_MAX);
    } catch (e) { museChat = []; }
  }
  loadMuseChat();
  function museChatApiUrl() {
    return String(loadBrainCfg().apiUrl || DEFAULT_BRAIN_API).replace(/\/+$/, "");
  }
  /* 메타 뮤즈에게 한 마디 보내기 — 시트 작업함(postTask)을 타지 않는다 */
  function sendMuseChat(text, item) {
    fetchWithTimeout(museChatApiUrl() + "/api/muse-chat/send", {
      method: "POST",
      headers: officeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ message: text, source: "office" })
    }, 12000).then(function (r) {
      return r.json().then(function (j) { return { status: r.status, ok: r.ok, body: j }; });
    }).then(function (res) {
      if (!res.ok || !res.body || res.body.ok !== true) throw new Error("muse-chat send " + res.status);
      var serverId = res.body.id ? String(res.body.id) : item.id;
      museChat.push({ id: serverId, message: text, reply: "", status: "pending", at: Date.now() });
      if (museChat.length > MUSE_CHAT_MAX) museChat = museChat.slice(-MUSE_CHAT_MAX);
      saveMuseChat();
      pendingChat = pendingChat.filter(function (p) { return p !== item; });
      addLive("메타 뮤즈에게 보냄 · 답변이 오면 이 대화에 표시됩니다", "task");
      pushToast("메타 뮤즈에게 보냈어요 · 답변이 오면 이 대화에 표시됩니다");
      gcPaint();
      loadTasks();
      setTimeout(function () { loadTasks(); }, 4000);
      setTimeout(function () { loadTasks(); }, 15000);
    }).catch(function () {
      item.failed = true;
      addLive("메타 뮤즈 전송 실패 · 잠시 뒤 다시 시도합니다", "warn");
      pushToast("메타 뮤즈에게 보내지 못했어요 · 연결을 확인해 주세요", "muse-chat-send-fail");
      gcPaint();
    });
  }
  /* 답이 도착했는지 확인하고, 받은 답은 ack로 지운다 */
  function pollMuseChatReplies() {
    if (museChatPolling) return;
    var hasPending = false;
    for (var i = 0; i < museChat.length; i++) { if (museChat[i].status !== "done") { hasPending = true; break; } }
    if (!hasPending) return;
    museChatPolling = true;
    fetchWithTimeout(museChatApiUrl() + "/api/muse-chat/replies", {
      method: "GET",
      headers: officeAuthHeaders({ "Accept": "application/json" })
    }, 12000).then(function (r) {
      if (!r.ok) throw new Error("muse-chat replies " + r.status);
      return r.json();
    }).then(function (j) {
      var items = (j && Array.isArray(j.items)) ? j.items : [];
      var gotReply = false;
      items.forEach(function (it) {
        if (!it || it.id == null) return;
        for (var k = 0; k < museChat.length; k++) {
          if (String(museChat[k].id) !== String(it.id)) continue;
          museChat[k].reply = it.reply != null ? String(it.reply) : "";
          museChat[k].status = "done";
          museChat[k].replied_at = it.replied_at || new Date().toISOString();
          gotReply = true;
          /* 답을 받은 항목은 ack로 지운다 — 실패해도 무시하고 다음 폴링에서 다시 시도한다 */
          (function (id) {
            fetchWithTimeout(museChatApiUrl() + "/api/muse-chat/ack", {
              method: "POST",
              headers: officeAuthHeaders({ "Content-Type": "application/json" }),
              body: JSON.stringify({ id: id })
            }, 12000).catch(function () {});
          })(it.id);
          break;
        }
      });
      if (gotReply) { saveMuseChat(); gcPaint(); }
      museChatPolling = false;
    }).catch(function () {
      /* 인증 실패(401/403)·네트워크 오류는 조용히 무시한다 */
      museChatPolling = false;
    });
  }

  /* 시트에 같은 지시 행이 나타나면 전송 중 말풍선을 걷어 낸다 */
  function reconcilePendingChat() {
    if (!pendingChat.length) return;
    var now = Date.now();
    pendingChat = pendingChat.filter(function (p) {
      if (p.failed) return now - p.at < 45000;
      var want = p.text.replace(/\s+/g, " ").trim();
      for (var i = 0; i < tasks.length; i++) {
        var t = tasks[i];
        if (taskKind(t) !== p.target) continue;
        if (taskTitle(t).replace(/\s+/g, " ").trim() === want) return false;
      }
      return now - p.at < 180000;
    });
  }

  function gcAutoGrow(field) {
    if (!field) return;
    field.style.height = "auto";
    field.style.height = Math.min(110, field.scrollHeight) + "px";
  }

  /* 🧹 대화 비우기는 로컬 기록을 되돌릴 수 없이 지운다(M6).
     window.confirm 대신 버튼을 두 번 눌러야 실행하고, 3초가 지나면
     스스로 풀린다. 버튼 자체에 시각을 새겨 다시 그려지면 자동으로 해제된다. */
  var CLEAR_CONFIRM_MS = 3000;
  function resetClearButton(btn) {
    if (!btn) return;
    btn.removeAttribute("data-armed-at");
    btn.textContent = "🧹";
    btn.setAttribute("title", "대화 기록 비우기");
    btn.setAttribute("aria-label", "대화 비우기");
  }
  function armClearOrRun(btn, label) {
    if (!btn) return true;
    var now = Date.now();
    var armedAt = Number(btn.getAttribute("data-armed-at") || 0);
    if (!armedAt || now - armedAt > CLEAR_CONFIRM_MS) {
      btn.setAttribute("data-armed-at", String(now));
      btn.textContent = "⚠️";
      btn.setAttribute("title", "한 번 더 누르면 " + label);
      btn.setAttribute("aria-label", "한 번 더 누르면 " + label);
      pushToast("🧹 한 번 더 누르면 " + label + " · 3초 안에 다시 눌러 주세요");
      setTimeout(function () {
        if (btn.getAttribute("data-armed-at") !== String(now)) return;
        resetClearButton(btn);
      }, CLEAR_CONFIRM_MS);
      return false;
    }
    resetClearButton(btn);
    return true;
  }

  function bindGroupChatEvents() {
    var closeBtn = document.getElementById("gc-close");
    if (closeBtn) closeBtn.addEventListener("click", function () { showScreen("dashboard"); blip(660, 0.04); });

    function refreshBoard() {
      var rb = document.getElementById("gc-board-refresh");
      var endBusy = beginBusyButton(rb, "갱신 중…", "⟳ 새로고침");
      loadTasks(function () {
        endBusy();
        gcPaint();
      });
      blip(720, 0.04);
    }
    var gcRefresh = document.getElementById("gc-refresh");
    if (gcRefresh) gcRefresh.addEventListener("click", refreshBoard);
    var boardRefresh = document.getElementById("gc-board-refresh");
    if (boardRefresh) boardRefresh.addEventListener("click", refreshBoard);

    var form = document.getElementById("gc-form");
    var field = document.getElementById("gc-input");
    if (form && field) {
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var v = field.value;
        if (!v.trim()) { field.focus(); return; }
        field.value = "";
        gcAutoGrow(field);
        gcSendMessage(v);
        blip(820, 0.05);
      });
      field.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
          ev.preventDefault();
          if (field.value.trim()) form.dispatchEvent(new Event("submit", { cancelable: true }));
        }
      });
      field.addEventListener("input", function () { gcAutoGrow(field); });
    }

    var chips = document.querySelectorAll("[data-gc-chip]");
    for (var i = 0; i < chips.length; i++) {
      (function (b) {
        b.addEventListener("click", function () {
          var v = b.getAttribute("data-gc-chip");
          gcSendMessage(v);
          blip(820, 0.05);
        });
      })(chips[i]);
    }

    var tabs = document.querySelectorAll("[data-gc-tab-btn]");
    for (var k = 0; k < tabs.length; k++) {
      (function (b) {
        b.addEventListener("click", function () {
          setGcTab(b.getAttribute("data-gc-tab-btn"));
          blip(700, 0.04);
        });
      })(tabs[k]);
    }

    var relayScopes = document.querySelectorAll("[data-gc-agent-scope]");
    for (var rs = 0; rs < relayScopes.length; rs++) {
      (function (b) {
        b.addEventListener("click", function () {
          gcAgentScope = b.getAttribute("data-gc-agent-scope") === "all" ? "all" : "relay";
          gcPaint();
          blip(720, 0.04);
        });
      })(relayScopes[rs]);
    }

    var agentForm = document.getElementById("gc-agents-form");
    var agentField = document.getElementById("gc-agent-input");
    if (agentForm && agentField) {
      agentForm.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var v = agentField.value;
        if (!v.trim()) { agentField.focus(); return; }
        agentField.value = "";
        gcAutoGrow(agentField);
        gcRelaySend(v);
        blip(820, 0.05);
      });
      agentField.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
          ev.preventDefault();
          if (agentField.value.trim()) agentForm.dispatchEvent(new Event("submit", { cancelable: true }));
        }
      });
      agentField.addEventListener("input", function () { gcAutoGrow(agentField); });
    }
    bindAgentFeed(document.getElementById("gc-agents-feed"));

    /* 📚 옵시디언 검색방 — 질문 입력·빠른 질문·참고 노트 칩 */
    var obsForm = document.getElementById("gc-obs-form");
    var obsField = document.getElementById("gc-obs-input");
    if (obsForm && obsField) {
      obsForm.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var v = obsField.value;
        if (!v.trim()) { obsField.focus(); return; }
        obsField.value = "";
        gcAutoGrow(obsField);
        askObsidian(v);
        blip(820, 0.05);
      });
      obsField.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
          ev.preventDefault();
          if (obsField.value.trim()) obsForm.dispatchEvent(new Event("submit", { cancelable: true }));
        }
      });
      obsField.addEventListener("input", function () { gcAutoGrow(obsField); });
    }
    var obsChips = document.querySelectorAll("[data-obs-chip]");
    for (var ob = 0; ob < obsChips.length; ob++) {
      (function (b) {
        b.addEventListener("click", function () {
          askObsidian(b.getAttribute("data-obs-chip"));
          blip(820, 0.05);
        });
      })(obsChips[ob]);
    }
    bindObsidianFeed(document.getElementById("gc-obs-feed"));

    bindGcFilterButtons(document.getElementById("gc-board-filters"));

    /* ⚙️ 연결 설정 · 🧹 대화 비우기 */
    var cfgBtn = document.getElementById("b-cfg-btn");
    if (cfgBtn) cfgBtn.addEventListener("click", function () {
      brainCfgOpen = !brainCfgOpen;
      var box = document.getElementById("b-cfg-box");
      if (box) box.hidden = !brainCfgOpen;
      /* 열 때 한 줄을 지금 값으로 맞추고, 아직 못 읽었으면 한 번 더 읽는다. */
      paintOfficeHealthText();
      if (brainCfgOpen && !officeHealth.checked) loadOfficeHealth();
    });
    var clearBtn = document.getElementById("b-clear-btn");
    if (clearBtn) clearBtn.addEventListener("click", function () {
      if (!armClearOrRun(clearBtn, "대화를 비웁니다")) return;
      /* 📚 옵시디언 검색방은 자기 기록만 비운다(볼트 노트는 읽기 전용) */
      if (gcTab === "obsidian") {
        /* 개편 전 로컬 기록만 지운다 — 작업함 Room=obsidian 행(자비스 답변)은 시트에 그대로 남는다. */
        obsLegacy = [];
        try { localStorage.removeItem(OBS_KEY); } catch (e) {}
        obsPending = [];
        paintObsidianFeed();
        pushToast("📚 기기 기록만 비웠습니다 · 작업함의 검색 답변은 그대로입니다");
        return;
      }
      pendingChat = [];
      gcClearedAt = Date.now();
      try { localStorage.setItem("jabis-office-gc-cleared-v1", String(gcClearedAt)); } catch (e) {}
      gcPaint();
      pushToast("대화를 비웠습니다 · 작업함 기록은 오른쪽 보드에 남아 있어요");
    });
    var saveCfgBtn = document.getElementById("b-cfg-save");
    if (saveCfgBtn) saveCfgBtn.addEventListener("click", function () {
      var urlEl = document.getElementById("b-api-url");
      var nextUrl = (urlEl ? urlEl.value : "").trim().replace(/\/+$/, "") || DEFAULT_BRAIN_API;
      /* 설정 저장도 같은 허용 검증을 거친다 — 링크·수기 입력으로 세션 토큰이 임의 주소에 가지 않게. */
      if (!brainApiAllowed(nextUrl)) {
        pushToast("⚠ 이 주소로는 연결할 수 없습니다 · 운영 서버 또는 로컬(localhost)만 허용");
        return;
      }
      saveBrainCfg({ apiUrl: nextUrl });
      pushToast("연결 테스트 중…");
      pingBrainStatus(function (ok, st) {
        if (ok && st.pinValid) {
          brainCfgOpen = false;
          var box = document.getElementById("b-cfg-box");
          if (box) box.hidden = true;
          pushToast("✅ 업무 서버 연결 확인!");
        } else if (ok && !st.pinValid) {
          pushToast("⚠ 로그인 세션이 필요합니다 · 다시 로그인해 주세요");
        } else {
          pushToast("⚠ 서버 응답 대기 중 — 주소와 Render 상태를 확인해 주세요");
        }
        var healthEl = document.getElementById("b-cfg-health");
        if (healthEl) healthEl.textContent = officeHealthText();
        var healthHistoryEl = document.getElementById("b-cfg-health-history");
        if (healthHistoryEl) healthHistoryEl.textContent = officeHealthHistoryText();
      });
    });
    var resetCfgBtn = document.getElementById("b-cfg-reset");
    if (resetCfgBtn) resetCfgBtn.addEventListener("click", function () {
      var urlEl = document.getElementById("b-api-url");
      if (urlEl) urlEl.value = DEFAULT_BRAIN_API;
    });

    gcAutoGrow(field);

    var feedBox = document.getElementById("gc-feed");
    if (feedBox) setTimeout(function () { feedBox.scrollTop = feedBox.scrollHeight; }, 20);
  }

  function downloadMarkdownFile(filename, text) {
    try {
      var blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = filename || "brain-note.md";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    } catch (e) {}
  }

  /* 옵시디언 보관 공통 요청 — 인증 헤더·HTTP 상태·세션 만료를 한 곳에서 다룬다.
     Render 무료 인스턴스는 콜드 스타트가 50초를 넘기므로 75초까지 기다린다. */
  function postObsidianSave(payload) {
    var cfg = loadBrainCfg();
    var headers = { "Content-Type": "application/json", "Accept": "application/json" };
    officeAuthHeaders(headers);
    var ctrl = typeof AbortController === "function" ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) { try { ctrl.abort(); } catch (e) {} } }, 75000);
    var req = {
      method: "POST",
      headers: headers,
      cache: "no-store",
      credentials: "omit",
      body: JSON.stringify(payload)
    };
    if (ctrl) req.signal = ctrl.signal;
    return fetch(cfg.apiUrl.replace(/\/+$/, "") + "/api/office/save-obsidian", req)
      .then(function (resp) {
        return resp.text().then(function (raw) {
          var body = null;
          try { body = raw ? JSON.parse(raw) : null; } catch (e) {}
          return { status: resp.status, ok: resp.ok, body: body };
        });
      })
      .then(function (res) {
        clearTimeout(timer);
        if (res.status === 401) {
          handleOfficeSessionExpired();
          return { expired: true, committed: false };
        }
        if (!res.ok || !res.body || res.body.ok === false) {
          var why = (res.body && (res.body.message || res.body.error)) || ("서버 응답 " + res.status);
          throw new Error(String(why));
        }
        return res.body;
      }, function (err) {
        clearTimeout(timer);
        if (err && err.name === "AbortError") throw new Error("서버 응답 시간 초과 — 잠시 뒤 다시 시도해 주세요");
        throw new Error((err && err.message) || "네트워크 오류");
      });
  }

  /* 서버 응답을 사용자에게 정확히 알린다 — 실제 저장 경로를 보여 주고, 커밋이 막히면 이유를 숨기지 않는다. */
  function afterObsidianSave(j, opts) {
    opts = opts || {};
    if (!j || j.expired) return false;
    if (j.committed) {
      pushToast("✅ 옵시디언 보관 완료 · " + (j.path || "00_Inbox"));
      addLive("옵시디언 보관 완료 · " + (j.path || "00_Inbox"), "done");
      blip(880, 0.08);
      if (opts.onCommitted) opts.onCommitted(j);
      return true;
    }
    if (j.markdown) downloadMarkdownFile(j.filename || "brain-note.md", j.markdown);
    if (j.commit_error) {
      pushToast("⚠ GitHub 커밋 실패 · " + String(j.commit_error).slice(0, 100) + " (Markdown으로 내려받음)", "obsidian-commit-fail");
      addLive("옵시디언 커밋 실패 · " + String(j.commit_error).slice(0, 80), "error");
    } else {
      pushToast("💾 저장소 토큰이 없어 Markdown 파일로 내려받았습니다");
    }
    return false;
  }

  /* Google 세션이 만료되면 조용히 .md로 빠지지 않고 다시 로그인하게 한다. */
  function handleOfficeSessionExpired() {
    try { sessionStorage.removeItem(OFFICE_SESSION_KEY); } catch (e) {}
    try { sessionStorage.removeItem(PASS_KEY); } catch (e) {}
    pushToast("🔐 로그인 세션이 만료됐습니다. 다시 로그인해 주세요", "auth-expired");
    addLive("로그인 세션 만료 · 다시 로그인해 주세요", "error");
    setTimeout(function () { location.reload(); }, 1400);
  }

  /* ===================== 12. 입력 · 칩 · 터치 ===================== */

  var form = $("cmd-form");
  var input = $("cmd-input");

  /* ── 지시 대상 토글: 🤖 자비스 / 🕵️ 서브봇 / 🩷 우현피클 / 🔄 3대장 릴레이 ──
     고른 대상에 맞춰 Task 앞 접두사를 붙이고, 각 워커는 자기 담당 행만 집어 갑니다. */
  var cmdOwner = $("cmd-owner");
  var cmdOwnerHint = $("cmd-owner-hint");
  var OWNER_HINT = {
    jarvis: "🤖 자비스가 직접 처리해요",
    servant: "🕵️ 서브봇이 조사·탐색을 맡아요 (5분 워커)",
    uwon: "🩷 우현피클 작업함으로 보내요 (자비스는 처리하지 않아요)",
    relay: "🔄 우현→자비스→서브봇→자비스 4단계로 이어받아요",
    muse: "🤖 메타 뮤즈에게 직접 물어봐요 · 릴레이 서버 큐로 갑니다"
  };

  function paintOwnerUI() {
    if (cmdOwner) {
      var pills = cmdOwner.querySelectorAll("[data-owner]");
      for (var i = 0; i < pills.length; i++) {
        var on = pills[i].getAttribute("data-owner") === taskOwner;
        pills[i].classList.toggle("is-on", on);
        pills[i].setAttribute("aria-pressed", on ? "true" : "false");
      }
    }
    if (cmdOwnerHint) cmdOwnerHint.textContent = OWNER_HINT[taskOwner] || OWNER_HINT.jarvis;
    if (input) {
      input.placeholder = taskOwner === "uwon" ? "🩷 우현피클에게 맡길 일을 적어 주세요."
        : taskOwner === "servant" ? "🕵️ 서브봇에게 조사·탐색할 일을 적어 주세요."
        : taskOwner === "relay" ? "🔄 3대장에게 맡길 일을 적어 주세요."
        : taskOwner === "muse" ? "🤖 메타 뮤즈에게 물어보세요."
        : "피클에게 질문하거나 업무를 맡겨 주세요.";
    }
  }

  function setTaskOwner(next) {
    if (next !== "uwon" && next !== "jarvis" && next !== "servant" && next !== "relay" && next !== "muse") return;
    taskOwner = next;
    try { localStorage.setItem(TASK_OWNER_KEY, next); } catch (e) {}
    paintOwnerUI();
    pushToast((OWNER_META[next] || OWNER_META.jarvis).label + " 지시 대상");
  }

  if (cmdOwner) {
    cmdOwner.addEventListener("click", function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest("[data-owner]") : null;
      if (!btn) return;
      setTaskOwner(btn.getAttribute("data-owner"));
      blip(760, 0.04);
    });
  }
  paintOwnerUI();

  /* 하단 지시창 — 대상에 맞는 피클 대화 방으로 넘겨 작업함에 접수하고 답변을 그 방에서 받는다.
     (예전에는 비서실 숙의(council) 스트림을 직접 불렀지만, 그 화면은 없앴다.) */
  function submitText(raw) {
    var text = String(raw || "").trim();
    if (!text) return;
    if (taskOwner === "relay") {
      showScreen("chat");
      gcTab = "agents";
      renderPanel();
      gcRelaySend(text);
      return;
    }
    if (taskOwner === "servant") {
      showScreen("chat");
      gcTab = "servant";
      gcOwner = "servant";
      renderPanel();
      gcSendMessage(text);
      return;
    }
    if (taskOwner === "uwon") {
      showScreen("chat");
      gcTab = "uwon";
      gcOwner = "uwon";
      renderPanel();
      gcSendMessage(text);
      return;
    }
    if (taskOwner === "muse") {
      showScreen("chat");
      gcTab = "chat";
      gcOwner = "muse";
      renderPanel();
      gcSendMessage(text);
      return;
    }
    showScreen("chat");
    gcTab = "chat";
    gcOwner = "jarvis";
    renderPanel();
    gcSendMessage(text);
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var v = input.value;
    if (!v.trim()) { input.focus(); return; }
    submitText(v);
    input.value = "";
  });

  var CHIPS = [
    "요즘 HBM4 전망 어때?",
    "🗣️ AI 반도체 vs 빅테크 토론해봐",
    "업무 자동화 아이디어 추천해줘",
    "오늘 점심 메뉴 추천해줘",
    "오늘 일정 정리해줘",
    "증시 브리핑 확인해줘",
    "커피 마시면서 쉬어"
  ];
  var chipsEl = $("chips");
  CHIPS.forEach(function (c) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.textContent = c;
    b.addEventListener("click", function () {
      submitText(c);
      blip(820, 0.05);
    });
    chipsEl.appendChild(b);
  });

  /* 레이아웃 재계산 */
  function applyLayout() {
    var q = null;
    try { q = new URLSearchParams(location.search).get("layout"); } catch (e) {}
    if (q === "mobile") {
      document.documentElement.dataset.layout = "mobile";
      if (window.innerWidth > 470) document.documentElement.classList.add("sim-mobile");
    } else if (q === "desktop") {
      document.documentElement.dataset.layout = "desktop";
      document.documentElement.classList.remove("sim-mobile");
    } else {
      document.documentElement.dataset.layout = window.matchMedia("(max-width: 880px)").matches ? "mobile" : "desktop";
    }
    isMobile = document.documentElement.dataset.layout === "mobile";
    paintFreshness();
    if (isMobile && data) buildMobileStatus();
    if (!isMobile) {
      panel.classList.remove("open");
      backdrop.hidden = true;
      /* 사용자가 닫아 둔 패널을 창 크기 변경만으로 다시 열지 않는다(M7).
         패널 표시는 openPanel이 열 때만 맡는다. */
    }
  }
  var RESIZE_DEBOUNCE_MS = 150, resizeTimer = 0;
  /* U-1·U-3 — 실제 레이아웃 높이를 재서 CSS 변수로 넘긴다.
     --cmd-h: 하단 지시 바 높이(토스트가 바를 덮지 않게)
     --chrome-h: 헤더·화면 내비게이션 아래 시작점(피클 대화 패널이 내비를 덮지 않게) */
  function watchChrome() {
    var root = document.documentElement;
    var cmd = document.querySelector(".cmd");
    var nav = document.querySelector(".office-nav");
    function applyCmd() {
      if (!cmd) return;
      root.style.setProperty("--cmd-h", Math.round(cmd.getBoundingClientRect().height) + "px");
    }
    function applyChrome() {
      if (!nav) return;
      /* gc198 데스크톱 사이드바는 전체 높이라 nav.bottom 이 뷰포트 바닥이다.
         패널 시작점은 헤더 아래로 잡아야 화면 밖으로 밀리지 않는다. */
      var anchor = nav;
      if (root.getAttribute("data-layout") === "desktop") {
        anchor = document.querySelector(".hud") || nav;
      }
      var rect = anchor.getBoundingClientRect();
      if (rect.height <= 0) return;
      root.style.setProperty("--chrome-h", Math.round(rect.bottom + 6) + "px");
    }
    function apply() { applyCmd(); applyChrome(); }
    apply();
    if (typeof ResizeObserver === "function") {
      var ro = new ResizeObserver(apply);
      if (cmd) ro.observe(cmd);
      var hud = document.querySelector(".hud");
      if (hud) ro.observe(hud);
      if (nav) ro.observe(nav);
    } else {
      window.addEventListener("resize", apply);
    }
  }
  window.addEventListener("resize", function () {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { resizeTimer = 0; applyLayout(); }, RESIZE_DEBOUNCE_MS);
  });

  /* ===================== 13. 데이터 반영 · 부팅 ===================== */

  /* ── 현황 데이터 기준 시각 (5분 주기 워커가 갱신) ── */
  function kstParts(d) {
    /* Round 76 — `Intl` 이 없거나 던져도 KST 축은 지킨다(UTC+9 산술). 예전에는 null 을 돌려
       호출부가 "시각"만 남겨, 기준 시각이 사라진 화면과 진짜 시각 미상을 구분할 수 없었다. */
    try {
      var o = {};
      new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul", hour12: false,
        month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit"
      }).formatToParts(d).forEach(function (p) { o[p.type] = p.value; });
      if (o.month && o.day && o.hour && o.minute) return o;
    } catch (e) { /* 아래 폴백 */ }
    try {
      var k = kstUtcParts(d.getTime());
      if (isNaN(k.y)) return null;
      return {
        month: pad2(k.m), day: pad2(k.d),
        hour: pad2(k.h === 0 ? 24 : k.h), minute: pad2(k.mi)
      };
    } catch (e) { return null; }
  }

  function paintFreshness() {
    var el = $("freshness-text");
    var box = $("freshness");
    if (!el || !box) return;
    var cached = statusLoad.mode === "cached";
    box.dataset.src = statusLoad.mode === "live" ? "live" : (cached ? "cache" : (statusLoad.mode === "empty" ? "none" : statusLoad.mode));
    if (!data) {
      el.textContent = statusLoad.mode === "empty" ? "자료 없음" : "자료 --:--";
      box.className = "freshness" + (statusLoad.mode === "empty" ? " stale" : "");
      box.title = statusLoad.mode === "empty" ? statusReasonText(statusLoad.reason) : "현황 데이터 기준 시각";
      return;
    }
    var stamp = data.generatedAt || data.updatedAt;
    var d = stamp ? new Date(stamp) : null;
    if (!d || isNaN(d.getTime())) {
      el.textContent = (cached ? "캐시 · " : "") + "자료 시각 없음";
      box.className = "freshness warn" + (cached ? " cached" : "");
      box.title = "현황 데이터에 기준 시각이 없습니다.";
      return;
    }
    var t = kstParts(d);
    var n = kstParts(new Date());
    var suffix = document.documentElement.dataset.layout === "mobile" ? "" : " 기준";
    var text = t ? ((t.hour === "24" ? "00" : t.hour) + ":" + t.minute + suffix) : "시각";
    if (t && n && !(t.month === n.month && t.day === n.day)) text = t.month + "/" + t.day + " " + text;
    el.textContent = (cached ? "캐시 " : "자료 ") + text;
    var ageH = (Date.now() - d.getTime()) / 3600000;
    box.className = "freshness" + (ageH >= 24 ? " stale" : ageH >= 6 ? " warn" : "") + (cached ? " cached" : "");
    box.title = (cached ? "서버에서 새로 받지 못해 저장된 사본을 보여줍니다 · " : "현황 데이터 기준 시각 · ") +
      stamp + (ageH >= 6 ? " (오래된 자료)" : "");
  }

  /* ===================== 12.9 실전 관제 대시보드 ===================== */
  /* 잠금 해제 후 받은 현황(data)의 dashboard 객체를 KPI·추이·체크리스트로 그립니다.
     값이 없으면 '—'로 두고 빈 화면 대신 무엇이 비었는지 남깁니다. */

  function dashText(id, text) {
    var el = document.getElementById(id);
    if (el) el.textContent = text;
  }

  /* 📱 폰 피클 활동 내역 — 본폰(@ajiu1) 피클이 작업을 마칠 때마다 status.enc.json 의
     dashboard.pickleActivities 에 비식별 요약을 쌓는다. 화면은 그 배열만 읽어 시간순(최신 먼저)으로 보여 준다.
     항목: { time: "YYYY-MM-DD HH:MM", title: "한 줄 제목", summary: "짧은 설명", status: "done|running|failed|skipped|info" } */
  var PICKLE_ACT_MAX = 20;
  var PICKLE_ACT_STATUS = {
    done: { cls: "ok", label: "완료" },
    ok: { cls: "ok", label: "완료" },
    running: { cls: "info", label: "진행 중" },
    progress: { cls: "info", label: "진행 중" },
    pending: { cls: "todo", label: "대기" },
    queued: { cls: "todo", label: "대기" },
    failed: { cls: "warn", label: "실패" },
    error: { cls: "warn", label: "실패" },
    skipped: { cls: "", label: "건너뜀" },
    canceled: { cls: "", label: "취소" },
    cancelled: { cls: "", label: "취소" },
    info: { cls: "info", label: "알림" }
  };

  /* 활동 시각 → 정렬 키. 본폰 피클은 `time` 을 KST 벽시계(`YYYY-MM-DD HH:MM`)로 적는다.
     예전에는 `new Date(y, m, d, …)` 로 읽어 **브라우저 시간대** 기준이 됐고(UTC 기기에서 9시간
     이르게 정렬), 마지막에 `Date.parse` 폴백이 남아 있었다. 화면 공통 파서(`stampMs`) 하나로
     읽어 계약 `instant.golden_cases` 의 답(오프셋 없으면 KST)을 그대로 쓴다(Round 73). */
  function pickleActTimeMs(value) {
    var parsed = stampMs(value);
    return parsed === null ? 0 : parsed;
  }

  /* 서버가 보낸 배열을 화면용으로 정리한다 — 잘못된 행은 버리고, 시간 내림차순으로 최대 20건. */
  function pickleActivities(rows) {
    var list = Array.isArray(rows) ? rows : [];
    var out = [];
    list.forEach(function (row) {
      if (!row || typeof row !== "object") return;
      var title = String(row.title == null ? "" : row.title).trim();
      if (!title) return;
      var status = String(row.status == null ? "" : row.status).trim().toLowerCase();
      out.push({
        time: String(row.time == null ? "" : row.time).trim(),
        title: title,
        summary: String(row.summary == null ? "" : row.summary).trim(),
        status: status,
        at: pickleActTimeMs(row.time),
        i: out.length
      });
    });
    /* 같은 시각이면 배열에 나중에 온 것이 더 최근이다 — 정렬이 흔들리지 않게 순번으로 가른다. */
    out.sort(function (a, b) { return (b.at - a.at) || (b.i - a.i); });
    return out.map(function (row) { delete row.i; return row; }).slice(0, PICKLE_ACT_MAX);
  }

  function paintPickleActivities(rows) {
    var box = document.getElementById("dash-pickle-acts-list");
    if (!box) return;
    var list = pickleActivities(rows);
    var tag = document.getElementById("dash-pickle-acts-tag");
    var note = document.getElementById("dash-pickle-acts-note");
    if (tag) tag.textContent = list.length ? list.length + "건" : "—";
    if (note) note.textContent = list.length
      ? "최근 " + list.length + "건 · 최신순 · 비식별 요약만 표시합니다"
      : "본폰 피클이 활동을 올리면 여기에 표시됩니다";
    if (!list.length) {
      setHTML(box, '<li class="dash-empty">아직 올라온 활동이 없습니다</li>');
      return;
    }
    setHTML(box, list.map(function (row) {
      var tone = PICKLE_ACT_STATUS[row.status] || { cls: "", label: row.status ? row.status.slice(0, 8) : "기록" };
      var when = shortWhen(row.time);
      return '<li class="' + esc(tone.cls) + '">' +
        '<span class="dot" aria-hidden="true"></span>' +
        '<div class="body"><span class="ttl">' + esc(row.title) + '</span>' +
        (row.summary ? '<span class="note">' + esc(row.summary) + '</span>' : "") + '</div>' +
        '<div class="meta"><span class="dash-badge ' + esc(tone.cls) + '">' + esc(tone.label) + '</span>' +
        (when ? '<span class="dash-due">' + esc(when) + '</span>' : "") + '</div></li>';
    }).join(""));
  }

  /* 🗒️ 열린 일 메모 — '열린 일 · 대기' 카드를 메모장처럼 쓴다(작업함 Id 44).
     서버(볼트 state `open_memos.json`)가 원본이고, 오프라인·미인증이면 기기(localStorage)에
     보관했다가 연결되면 `replace` 로 올린다. 상태 목록 항목도 ✓ 로 숨길 수 있다. */
  var MEMOS_KEY = "jabis-open-memos-v1";
  var MEMOS_TTL_MS = 5 * 60 * 1000;
  var MEMOS_MAX = 200;
  var memos = {
    loaded: false, loading: false, at: 0, items: [], hidden: [], hiddenAt: {}, hiddenRev: {},
    deleted: [], unhidden: [], pending: false, error: "", saving: false
  };
  var openTaskRows = [];
  var memoEditId = "";
  var memoFormRefs = null;

  /* 기기에서 고친 시각 — 서버와 같은 KST 벽시계 표기(`YYYY-MM-DD HH:MM:SS`).
     오프라인 수정도 이 시각으로 견주어야 다른 기기의 더 늦은 수정을 덮지 않는다. */
  function memoStamp() {
    var iso = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString();
    return iso.slice(0, 10) + " " + iso.slice(11, 19);
  }

  /* 서버 응답·기기 저장이 깨져도 화면에 이상한 행이 들어오지 않게 모양을 맞춘다. */
  function memoPayloadRows(list) {
    var out = [], seen = {};
    (Array.isArray(list) ? list : []).forEach(function (row) {
      if (out.length >= MEMOS_MAX || !row || typeof row !== "object") return;
      var id = String(row.id == null ? "" : row.id).trim().slice(0, 40);
      if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || seen[id]) return;
      var title = String(row.title == null ? "" : row.title);
      var body = String(row.memo == null ? "" : row.memo);
      if (!title.trim() && !body.trim()) return;
      seen[id] = 1;
      out.push({
        id: id, title: title.slice(0, 120), memo: body.slice(0, 4000),
        created_at: String(row.created_at == null ? "" : row.created_at),
        updated_at: String(row.updated_at == null ? "" : row.updated_at),
        rev: memoRev(row.rev)
      });
    });
    return out;
  }

  function memoPayloadKeys(list) {
    var out = [];
    (Array.isArray(list) ? list : []).forEach(function (key) {
      var text = typeof key === "string" ? key.trim().slice(0, 200) : "";
      if (text && out.indexOf(text) < 0) out.push(text);
    });
    return out.slice(0, MEMOS_MAX);
  }

  function memoPayloadHiddenAt(value) {
    var out = {};
    if (!value || typeof value !== "object" || Array.isArray(value)) return out;
    Object.keys(value).slice(0, MEMOS_MAX).forEach(function (key) {
      var text = String(key || "").trim().slice(0, 200);
      var stamp = String(value[key] == null ? "" : value[key]).trim().slice(0, 19);
      if (text && stamp) out[text] = stamp;
    });
    return out;
  }

  /* 서버 발급 리비전 — 0 이면 '아직 서버가 번호를 주지 않은 기기 사본'. 병합은 이 번호로만
     하므로 기기 시계가 앞서거나 뒤처져도 새 수정이 묻히지 않는다. */
  function memoRev(value) {
    var n = Number(value);
    return isFinite(n) && n > 0 && Math.floor(n) === n ? Math.floor(n) : 0;
  }

  function memoPayloadHiddenRev(value) {
    var out = {};
    if (!value || typeof value !== "object" || Array.isArray(value)) return out;
    Object.keys(value).slice(0, MEMOS_MAX).forEach(function (key) {
      var text = String(key || "").trim().slice(0, 200);
      var rev = Number(value[key]);
      /* 0 은 '기기에서 새로 숨김' 표식이라 버리면 안 된다(서버가 업로드 때 번호를 발급). */
      if (text && isFinite(rev) && rev >= 0 && Math.floor(rev) === rev) out[text] = Math.floor(rev);
    });
    return out;
  }

  function memoPayloadTombstones(list, keyName, timeName) {
    var out = [], seen = {};
    (Array.isArray(list) ? list : []).forEach(function (row) {
      if (out.length >= MEMOS_MAX || !row || typeof row !== "object") return;
      var name = String(row[keyName] == null ? "" : row[keyName]).trim().slice(0, 200);
      if (!name || seen[name]) return;
      seen[name] = 1;
      var item = {};
      item[keyName] = name;
      item[timeName] = String(row[timeName] == null ? "" : row[timeName]).trim().slice(0, 19);
      var rev = memoRev(row.rev);
      if (rev) item.rev = rev;
      out.push(item);
    });
    return out;
  }

  function rememberMemoDelete(id) {
    var name = String(id || "").trim();
    if (!name) return;
    var rev = 0;
    memos.items.forEach(function (m) { if (String(m.id) === name) rev = memoRev(m.rev); });
    memos.deleted = memos.deleted.filter(function (row) { return row && row.id !== name; });
    var row = { id: name, deleted_at: memoStamp() };
    if (rev) row.rev = rev;
    memos.deleted.push(row);
    if (memos.deleted.length > MEMOS_MAX) memos.deleted = memos.deleted.slice(-MEMOS_MAX);
  }

  function rememberThreadHide(key) {
    var name = String(key || "").trim();
    if (!name) return;
    memos.hiddenAt[name] = memoStamp();
    /* 0 = '이번에 새로 숨김' — 업로드할 때 서버가 새 리비전을 발급한다. 기기 시계가
       뒤처져 있어도 이미 있던 숨김 해제를 이기게 하는 표식이다. */
    memos.hiddenRev[name] = 0;
    memos.unhidden = memos.unhidden.filter(function (row) { return row && row.key !== name; });
  }

  function openMemosLocalRead() {
    try {
      var raw = localStorage.getItem(MEMOS_KEY);
      if (!raw) return null;
      var j = JSON.parse(raw);
      if (!j || typeof j !== "object") return null;
      return {
        items: memoPayloadRows(j.items),
        hidden: memoPayloadKeys(j.hidden_threads),
        hiddenAt: memoPayloadHiddenAt(j.hidden_at),
        hiddenRev: memoPayloadHiddenRev(j.hidden_rev),
        deleted: memoPayloadTombstones(j.deleted, "id", "deleted_at"),
        unhidden: memoPayloadTombstones(j.unhidden, "key", "unhidden_at"),
        pending: !!j.pending
      };
    } catch (e) { return null; }
  }

  function openMemosLocalWrite() {
    try {
      localStorage.setItem(MEMOS_KEY, JSON.stringify({
        items: memos.items, hidden_threads: memos.hidden, hidden_at: memos.hiddenAt,
        hidden_rev: memos.hiddenRev,
        deleted: memos.deleted, unhidden: memos.unhidden, pending: memos.pending, at: Date.now()
      }));
    } catch (e) { /* 저장 공간이 없으면 서버 값만 쓴다 */ }
  }

  function applyMemosPayload(j) {
    if (!j || j.ok !== true) return false;
    memos.items = memoPayloadRows(j.items);
    memos.hidden = memoPayloadKeys(j.hidden_threads);
    memos.hiddenAt = memoPayloadHiddenAt(j.hidden_at);
    memos.hiddenRev = memoPayloadHiddenRev(j.hidden_rev);
    /* 서버가 tombstone 을 받아 저장했다면 기기에 남은 표식은 지운다. 옛 서버 응답
       (필드 없음)에서는 지우지 않아 다음 시도에 다시 올린다. */
    if (Array.isArray(j.deleted) && Array.isArray(j.unhidden)) {
      memos.deleted = [];
      memos.unhidden = [];
    }
    memos.loaded = true;
    memos.error = "";
    memos.at = Date.now();
    memos.pending = false;
    openMemosLocalWrite();
    return true;
  }

  function memosReplaceBody(local) {
    return {
      op: "replace", items: local.items, hidden_threads: local.hidden,
      hidden_at: local.hiddenAt, hidden_rev: local.hiddenRev,
      deleted: local.deleted, unhidden: local.unhidden
    };
  }

  /* 로그인 만료(401/403)인지 — 네트워크 끊김과 안내 문구가 달라야 한다. */
  function memoNeedsLogin(err) {
    var status = Number(err && err.status);
    return status === 401 || status === 403 || (err && err.code === "pin_required");
  }

  function memosPost(body) {
    var headers = { "Content-Type": "application/json" };
    officeAuthHeaders(headers);
    return fetchWithTimeout(dashApiUrl() + "/api/office/open-memos", {
      method: "POST", headers: headers, body: JSON.stringify(body)
    }, DASH_VIEW_TIMEOUT_MS).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok || !j || j.ok !== true) {
          var err = new Error((j && j.message) || ("HTTP " + r.status));
          err.status = r.status;
          err.code = (j && j.error) || "";
          throw err;
        }
        return j;
      });
    });
  }

  function loadOpenMemos(force) {
    if (!isUnlocked() || memos.loading) return;
    if (!force && memos.at && Date.now() - memos.at < MEMOS_TTL_MS) return;
    var local = openMemosLocalRead();
    if (local && !memos.loaded) {
      memos.items = local.items;
      memos.hidden = local.hidden;
      memos.hiddenAt = local.hiddenAt;
      memos.hiddenRev = local.hiddenRev;
      memos.deleted = local.deleted;
      memos.unhidden = local.unhidden;
      memos.pending = local.pending;
    }
    memos.loading = true;
    var headers = {};
    officeAuthHeaders(headers);
    fetchWithTimeout(dashApiUrl() + "/api/office/open-memos", { headers: headers, cache: "no-store" }, DASH_VIEW_TIMEOUT_MS)
      .then(function (r) {
        if (!r.ok) { var err = new Error("HTTP " + r.status); err.status = r.status; throw err; }
        return r.json();
      })
      .then(function (j) {
        memos.loading = false;
        var flush = !!(local && local.pending);
        if (!j || j.ok !== true) { memos.error = "load"; paintOpenMemos(); return; }
        /* 저장이 떠 있는 동안 도착한 목록은 **저장 전** 서버 상태다 — 지금 덮으면 방금 기기에서
           고친 메모(`local-…`)가 사라지고, 저장이 실패하면 그대로 유실된다. 저장 응답이 최종값을
           주므로 목록은 건드리지 않고 시각만 새로 잡는다. */
        if (memos.saving) { memos.at = Date.now(); paintOpenMemos(); return; }
        /* 기기에만 있던 변경을 서버로 올린다. 서버 목록을 먼저 덮어쓰면 replace 가
           실패했을 때 기기 목록이 사라지므로, 기기 목록을 그대로 올리고 응답을 최종값으로 쓴다. */
        if (flush && local) {
          return memosPost(memosReplaceBody(local))
            .then(function (saved) {
              applyMemosPayload(saved);
              pushToast("🗒️ 기기에 있던 메모를 서버에 함께 저장했어요");
            })
            .catch(function (err) {
              memos.pending = true;
              memos.error = memoNeedsLogin(err) ? "auth" : (isOffline() ? "offline" : "");
              memos.loaded = true;
              openMemosLocalWrite();
            });
        }
        applyMemosPayload(j);
      })
      .then(function () { paintOpenMemos(); })
      .catch(function (err) {
        memos.loading = false;
        /* 저장 중이면 기기 상태가 이미 최신이다 — 옛 스냅샷(local)으로 되돌리지 않는다. */
        if (memos.saving) return;
        memos.error = memoNeedsLogin(err) ? "auth" : "load";
        if (local) {
          memos.items = local.items;
          memos.hidden = local.hidden;
          memos.hiddenAt = local.hiddenAt;
          memos.hiddenRev = local.hiddenRev;
          memos.deleted = local.deleted;
          memos.unhidden = local.unhidden;
          memos.pending = local.pending;
          memos.loaded = true;
        }
        paintOpenMemos();
      });
  }

  /* 저장 실패 안내 — 로그인 만료·오프라인·서버 오류를 같은 문구로 뭉개지 않는다. */
  function memoFailure(err) {
    memos.saving = false;
    memos.pending = true;
    memos.error = memoNeedsLogin(err) ? "auth" : (isOffline() ? "offline" : "save");
    openMemosLocalWrite();
    paintOpenMemos();
    if (memoNeedsLogin(err)) {
      pushToast("🔐 로그인이 만료됐어요 · 메모는 기기에 저장했고, 다시 로그인하면 함께 올립니다");
    } else if (isOffline()) {
      pushToast("📴 오프라인 · 기기에 저장했어요. 연결되면 서버에 함께 저장합니다");
    } else {
      pushToast("기기에 저장했어요 · 서버에 못 보냈습니다(" + String((err && err.message) || "연결").slice(0, 60) + ")", "memo-save-fail");
    }
  }

  /* 기기 저장으로 먼저 반영하고 서버에 보낸다. 실패하면 pending 을 남겨 다음에 올린다. */
  function memoMutate(body, localChange, okText) {
    if (memos.saving) { pushToast("저장 중이에요 · 잠시만 기다려 주세요"); return; }
    memos.saving = true;
    if (localChange) { localChange(); openMemosLocalWrite(); }
    paintOpenMemos();
    /* 오프라인이면 12초 타임아웃을 기다리지 않고 바로 기기 저장으로 안내한다. */
    if (isOffline()) {
      memos.saving = false;
      memos.pending = true;
      memos.error = "offline";
      openMemosLocalWrite();
      paintOpenMemos();
      pushToast((okText || "🗒️ 메모를 저장했어요") + " · 오프라인이라 기기에만 저장했습니다");
      return;
    }
    memosPost(body).then(function (j) {
      /* 앞서 기기에만 저장한 변경(pending)이 남아 있으면, 방금 저장한 한 건만 반영하면
         그 사이 기기에 있던 메모가 서버 응답으로 덮여 사라진다 — 목록 전체를 `replace` 로 올린다.
         replace 가 끝날 때까지 saving 을 유지해 연타가 중간 상태를 건드리지 않게 한다. */
      if (memos.pending) {
        return memosPost(memosReplaceBody(memos))
          .then(function (saved) {
            memos.saving = false;
            applyMemosPayload(saved);
            paintOpenMemos();
            if (okText) pushToast(okText);
          })
          .catch(function (err) {
            memos.saving = false;
            memos.pending = true;
            memos.error = memoNeedsLogin(err) ? "auth" : (isOffline() ? "offline" : "save");
            openMemosLocalWrite();
            paintOpenMemos();
            if (okText) pushToast(okText + " (기기에만 저장됨)");
          });
      }
      memos.saving = false;
      applyMemosPayload(j);
      paintOpenMemos();
      if (okText) pushToast(okText);
    }).catch(memoFailure);
  }

  function memoTitleOf(title, memo) {
    var t = String(title || "").trim();
    if (t) return t;
    return String(memo || "").trim().split("\n")[0].slice(0, 120);
  }

  function addMemo(title, memo) {
    var text = String(memo || "").trim();
    var head = memoTitleOf(title, text);
    if (!head && !text) { pushToast("메모 내용을 적어 주세요"); return false; }
    memoMutate({ op: "add", memo: { title: head, memo: text } }, function () {
      var stamp = memoStamp();
      memos.items.unshift({ id: "local-" + Date.now(), title: head, memo: text, created_at: stamp, updated_at: stamp, rev: 0 });
    }, "🗒️ 메모를 저장했어요");
    return true;
  }

  function updateMemo(id, title, memo) {
    var text = String(memo || "").trim();
    var head = memoTitleOf(title, text);
    if (!head && !text) { pushToast("메모 내용을 적어 주세요"); return false; }
    memoMutate({ op: "update", id: id, memo: { title: head, memo: text } }, function () {
      var stamp = memoStamp();
      memos.items = memos.items.map(function (m) {
        return String(m.id) === String(id) ? { id: m.id, title: head, memo: text, created_at: m.created_at || "", updated_at: stamp, rev: memoRev(m.rev) } : m;
      });
    }, "🗒️ 메모를 고쳤어요");
    return true;
  }

  function completeMemo(id) {
    memoMutate({ op: "done", id: id }, function () {
      memos.items = memos.items.filter(function (m) { return String(m.id) !== String(id); });
      rememberMemoDelete(id);
    }, "✓ 메모를 완료했습니다");
  }

  function threadKey(row) { return String((row && row.title) || "") + "|" + String((row && row.note) || ""); }

  function hideThread(key) {
    if (!key) return;
    memoMutate({ op: "hide-thread", key: key }, function () {
      if (memos.hidden.indexOf(key) < 0) memos.hidden = memos.hidden.concat([key]);
      rememberThreadHide(key);
    }, "✓ 목록에서 숨겼습니다 (메모 서버에 함께 저장)");
  }

  function visibleOpenRows(rows) {
    var hidden = {};
    (memos.hidden || []).forEach(function (k) { hidden[k] = 1; });
    return (Array.isArray(rows) ? rows : []).filter(function (row) { return row && !hidden[threadKey(row)]; });
  }

  /* 메모·열린 일 두 목록은 늘 함께 바뀐다 — 다시 그리기 한 쌍을 한 이름으로. */
  function paintOpenMemos() { paintOpenTasks(openTaskRows); paintOpenCount(); }

  function paintOpenCount() {
    var visible = visibleOpenRows(openTaskRows);
    var warn = visible.filter(function (t) { return t && t.tone === "warn"; }).length;
    var memoCount = memos.items.length;
    var total = memoCount + visible.length;
    dashText("dash-open-count", total ? total + "건" : "—");
    dashText("dash-open-sub", total
      ? (memoCount
        ? "메모 " + memoCount + "건" + (warn ? " · 기한 임박 " + warn + "건" : "")
        : (warn ? "기한 임박·확인 " + warn + "건" : "기한 임박 없음"))
      : "열린 일 없음");
    dashText("dash-tasks-tag", total ? total + "건" : "—");
    var note = document.getElementById("dash-memo-note");
    if (note) {
      note.textContent = memos.error === "auth"
        ? "로그인이 만료됐어요 · 다시 로그인하면 기기 메모를 함께 올립니다"
        : memos.error === "offline"
          ? "오프라인 · 기기에 저장했어요. 연결되면 서버에 함께 저장합니다"
          : memos.pending
            ? "기기에만 저장됨 · 서버에 연결되면 함께 저장합니다 (눌러서 다시 시도)"
            : (memos.error ? "메모 목록을 새로 받지 못했어요 · 마지막 값 표시 (눌러서 다시 시도)" : "메모는 서버에 저장되어 폰·PC가 함께 봅니다");
      note.classList.toggle("is-action", !!(memos.pending || memos.error));
      note.title = (memos.pending || memos.error) ? "눌러서 메모 동기화를 다시 시도합니다" : "";
      note.tabIndex = (memos.pending || memos.error) ? 0 : -1;
      if (memos.pending || memos.error) note.setAttribute("role", "button");
      else note.removeAttribute("role");
    }
    var saveBtn = document.getElementById("dash-memo-save");
    if (saveBtn) saveBtn.disabled = !!memos.saving;
  }

  function paintOpenTasks(rows) {
    var box = document.getElementById("dash-open-tasks");
    if (!box) return;
    openTaskRows = Array.isArray(rows) ? rows : openTaskRows;
    setHTML(box, "");
    var visible = visibleOpenRows(openTaskRows);
    if (!memos.items.length && !visible.length) { setHTML(box, '<li class="dash-empty">열린 일이 없습니다</li>'); return; }
    memos.items.forEach(function (m) {
      if (!m) return;
      var li = document.createElement("li");
      li.className = "memo";
      var body = String(m.memo || "");
      setHTML(li, '<span class="dot" aria-hidden="true"></span>' +
        '<div class="body"><span class="ttl">' + esc(m.title || "메모") + '</span>' +
        (body ? '<span class="note">' + esc(body.length > 300 ? body.slice(0, 300) + "…" : body) + '</span>' : "") + '</div>' +
        '<div class="meta">' +
        '<span class="dash-badge memo">메모</span>' +
        '<button type="button" class="dash-memo-act" data-memo-edit="' + esc(m.id) + '" aria-label="메모 수정" title="수정"' + (memos.saving ? " disabled" : "") + '>✎</button>' +
        '<button type="button" class="dash-memo-act" data-memo-done="' + esc(m.id) + '" aria-label="메모 완료·제거" title="완료·제거"' + (memos.saving ? " disabled" : "") + '>✓</button>' +
        '</div>');
      box.appendChild(li);
    });
    visible.forEach(function (row) {
      if (!row) return;
      var tone = row.tone === "warn" || row.tone === "info" || row.tone === "ok" ? esc(row.tone) : "todo";
      var key = threadKey(row);
      var li = document.createElement("li");
      li.className = tone;
      setHTML(li, '<span class="dot" aria-hidden="true"></span>' +
        '<div class="body"><span class="ttl">' + esc(row.title || "—") + '</span>' +
        (row.note ? '<span class="note">' + esc(row.note) + '</span>' : "") + '</div>' +
        '<div class="meta">' +
        (row.status ? '<span class="dash-badge ' + tone + '">' + esc(row.status) + '</span>' : "") +
        (row.due ? '<span class="dash-due">' + esc(row.due) + '</span>' : "") +
        '<button type="button" class="dash-memo-act" data-thread-hide="' + esc(key) + '" aria-label="이 항목 숨기기" title="완료·숨기기"' + (memos.saving ? " disabled" : "") + '>✓</button>' +
        '</div>');
      box.appendChild(li);
    });
  }

  function memoFormEls() {
    if (memoFormRefs && memoFormRefs.form && memoFormRefs.form.isConnected) return memoFormRefs;
    var form = document.getElementById("dash-memo-form");
    if (!form) { memoFormRefs = null; return null; }
    memoFormRefs = {
      form: form,
      title: document.getElementById("dash-memo-title"),
      body: document.getElementById("dash-memo-body")
    };
    return memoFormRefs;
  }

  /* 메모 폼 열기 — 수정할 메모(row)가 없으면 새 메모. DOM 조회는 memoFormEls 한 곳만 한다. */
  function showMemoForm(row) {
    var els = memoFormEls();
    if (!els || !els.title || !els.body) return;
    memoEditId = row ? String(row.id) : "";
    els.title.value = row ? String(row.title || "") : "";
    els.body.value = row ? String(row.memo || "") : "";
    els.form.hidden = false;
    els.title.focus();
  }

  function beginMemoEdit(id) {
    var row = null;
    memos.items.forEach(function (m) { if (String(m.id) === String(id)) row = m; });
    if (row) showMemoForm(row);
  }

  function beginMemoAdd() { showMemoForm(null); }

  function closeMemoForm() {
    memoEditId = "";
    var els = memoFormEls();
    if (!els) return;
    els.form.hidden = true;
    if (els.title) els.title.value = "";
    if (els.body) els.body.value = "";
  }

  (function bindMemos() {
    var addBtn = document.getElementById("dash-memo-add");
    if (addBtn) addBtn.addEventListener("click", function (ev) { ev.preventDefault(); beginMemoAdd(); });
    var form = document.getElementById("dash-memo-form");
    if (form) form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (!isUnlocked()) { pushToast("🔐 로그인하면 메모를 저장할 수 있어요 · 적은 내용은 화면에 그대로 남아 있습니다"); return; }
      var els = memoFormEls();
      var title = (els && els.title ? els.title.value : "");
      var body = (els && els.body ? els.body.value : "");
      var ok = memoEditId ? updateMemo(memoEditId, title, body) : addMemo(title, body);
      if (ok) closeMemoForm();
    });
    var cancelBtn = document.getElementById("dash-memo-cancel");
    if (cancelBtn) cancelBtn.addEventListener("click", function (ev) { ev.preventDefault(); closeMemoForm(); });
    /* 안내 줄을 누르면 기기에만 있는 변경을 지금 다시 올려 본다(연결이 돌아온 뒤 즉시). */
    var note = document.getElementById("dash-memo-note");
    var retryMemoSync = function () {
      if (!isUnlocked() || (!memos.pending && !memos.error)) return;
      if (memos.error === "auth") {
        /* 세션이 만료된 상태에서 다시 눌러도 401 이 반복된다 — 새로고침해 Google 로그인으로 보낸다.
           기기에 저장한 메모는 localStorage 에 남아 다시 로그인하면 함께 올라간다. */
        pushToast("🔐 로그인이 만료됐어요 · 새로고침한 뒤 Google 로그인해 주세요");
        setTimeout(function () { location.reload(); }, 900);
        return;
      }
      pushToast("메모 동기화를 다시 시도합니다…");
      memos.at = 0;
      loadOpenMemos(true);
    };
    if (note) {
      note.addEventListener("click", retryMemoSync);
      note.addEventListener("keydown", function (ev) {
        if (ev.key !== "Enter" && ev.key !== " ") return;
        ev.preventDefault();
        retryMemoSync();
      });
    }
    var box = document.getElementById("dash-open-tasks");
    if (box) box.addEventListener("click", function (ev) {
      var t = ev.target && ev.target.closest ? ev.target.closest("[data-memo-edit],[data-memo-done],[data-thread-hide]") : null;
      if (!t) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (!isUnlocked()) { pushToast("🔐 로그인하면 메모를 고칠 수 있어요 · 적은 내용은 화면에 그대로 남아 있습니다"); return; }
      var editId = t.getAttribute("data-memo-edit");
      if (editId) return beginMemoEdit(editId);
      var doneId = t.getAttribute("data-memo-done");
      if (doneId) return completeMemo(doneId);
      var key = t.getAttribute("data-thread-hide");
      if (key) return hideThread(key);
    });
  })();

  /* ⚙️ 정기 자동화 상태 · 🗞️ 지난 브리핑 — 개인 운영 자료라 공개 저장소가 아니라
     비공개 옵시디언 볼트에 두고, 오피스 세션으로 인증한 백엔드에서 읽어 온다. */
  var autos = { loaded: false, loading: false, at: 0, rows: [] };
  var briefs = { loaded: false, loading: false, at: 0, items: [], date: "", markdown: "", busy: "", error: "" };
  var DASH_VIEW_TIMEOUT_MS = 12000;
  var DASH_VIEW_TTL_MS = 5 * 60 * 1000;

  function dashApiUrl() {
    var cfg = loadBrainCfg();
    return String(cfg.apiUrl || DEFAULT_BRAIN_API).replace(/\/+$/, "");
  }

  /* "2026-12-04 05:52" · "2026-12-04T06:00:00+09:00" → "12/04 05:52" */
  function shortWhen(value) {
    var s = String(value || "");
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
    if (m) return m[2] + "/" + m[3] + " " + m[4] + ":" + m[5];
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) return m[2] + "/" + m[3];
    return s ? s.slice(0, 16) : "";
  }

  function autoResultText(v) {
    if (v === "ok") return "성공";
    if (v === "failed") return "실패";
    if (v === "skipped") return "건너뜀";
    if (v === "stale") return "기록 멈춤";
    return "기록 없음";
  }

  /* 자동화 회차 숫자 — 서버(스냅샷·백엔드)가 이미 숫자만 걸러 내려주지만 화면은 한 번 더 본다.
     상태 파일은 사람 손도 거치므로 `null`·`"3"`·NaN·음수·거대값이 올 수 있고, `Number(null)` 은
     0 이라 타입 확인 없이 쓰면 "시도 0"으로 거짓말을 한다. 값이 하나도 없으면 빈 문자열이다.
     상한의 정본은 `contracts/ssalmeok.contract.json` 의 `automation_metrics` — 백엔드·스냅샷·
     볼트 검사기가 같은 값을 읽고, 이 화면 상수는 `scripts/contract-selfcheck.mjs` 가 계약과
     대조한다(한쪽만 고치면 테스트가 잡는다). */
  /* 상한·라벨·접미사 위치는 계약 생성 모듈(`contract-generated.js`)에서 온다 — 손 사본 없음(Round 63).
     모듈이 없으면 목록이 비어 `autoMetricsText` 는 빈 문자열을 돌려준다(0 으로 거짓말하지 않는다). */
  var AUTO_METRIC_LABELS = contractList("auto_metric_labels");
  var AUTO_METRIC_MAX = (SSAL_CONTRACT.auto_metric_max && typeof SSAL_CONTRACT.auto_metric_max === "object")
    ? SSAL_CONTRACT.auto_metric_max : {};
  var AUTO_METRIC_SUFFIX = contractList("auto_metric_suffix");
  function autoMetricsText(m) {
    if (!m || typeof m !== "object" || Array.isArray(m)) return "";
    var parts = [];
    AUTO_METRIC_LABELS.forEach(function (pair) {
      var key = pair[0];
      var n = m[key];
      if (typeof n !== "number" || !isFinite(n) || n < 0 || n > AUTO_METRIC_MAX[key]) return;
      if (AUTO_METRIC_SUFFIX.indexOf(key) !== -1) parts.push((Math.round(n * 10) / 10) + pair[1]);
      else parts.push(pair[1] + " " + Math.floor(n));
    });
    return parts.join(" · ");
  }

  function fetchDashJson(path, done) {
    var headers = {};
    officeAuthHeaders(headers);
    /* 핫딜 signal/feed 는 ETag/304 재검증, 나머지는 기존대로 no-store. */
    var cacheMode = path.indexOf("/api/muse-hotdeal/") === 0 ? "default" : "no-store";
    fetchWithTimeout(dashApiUrl() + path, { headers: headers, cache: cacheMode }, DASH_VIEW_TIMEOUT_MS)
      .then(function (r) { if (!r.ok) { var e = new Error("HTTP " + r.status); e.status = r.status; throw e; } return r.json(); })
      /* 두 번째 인자는 HTTP 상태(네트워크 실패면 0) — 어느 데이터가 왜 실패했는지 화면이 구분한다. */
      .then(function (j) { done(j || {}, 200); })
      .catch(function (err) { done(null, (err && err.status) || 0); });
  }

  /* 자동화·브리핑 두 패널의 공통 준비 — 잠금 전·로딩 중·5분 캐시 안이면 false. */
  function dashViewStart(view, force) {
    if (view.loading || !isUnlocked()) return false;
    if (!force && view.at && Date.now() - view.at < DASH_VIEW_TTL_MS) return false;
    view.loading = true;
    return true;
  }

  function loadAutomations(force) {
    if (!dashViewStart(autos, force)) return;
    fetchDashJson("/api/office/automations", function (j) {
      autos.loading = false;
      autos.at = Date.now();
      if (j && j.ok === true && Array.isArray(j.routines)) {
        autos.rows = j.routines;
        autos.loaded = true;
      }
      paintDashboard();
    });
  }

  function loadBriefings(force, done) {
    if (!dashViewStart(briefs, force)) { if (done) done(); return; }
    fetchDashJson("/api/office/briefings", function (j) {
      briefs.loading = false;
      briefs.at = Date.now();
      if (j && j.ok === true && Array.isArray(j.items)) {
        briefs.items = j.items.filter(function (x) { return x && /^\d{4}-\d{2}-\d{2}$/.test(String(x.date || "")); });
        briefs.loaded = true;
        briefs.error = "";
        if (!briefs.date && briefs.items.length) loadBriefingDate(briefs.items[0].date);
      } else {
        briefs.error = "load";
      }
      paintBriefings();
      if (done) done();
    });
  }

  function loadBriefingDate(date) {
    if (!date || briefs.busy) return;
    if (!briefDateOk(date)) return;   /* 서버가 준 날짜만 연다 — 경로·쿼리 조작 차단 */
    briefs.busy = date;
    briefs.date = date;
    paintBriefings();
    fetchDashJson("/api/office/briefings?date=" + encodeURIComponent(date), function (j) {
      briefs.busy = "";
      if (briefs.date !== date) return;   /* 그 사이 다른 날짜를 골랐으면 늦은 응답은 버린다 */
      briefs.markdown = j && j.ok === true && j.found ? String(j.markdown || "") : "";
      briefs.error = j && j.ok === true ? "" : "load";
      paintBriefings();
    });
  }

  function briefingsHTML() {
    var dates = "";
    if (!briefs.items.length) {
      var waiting = briefs.loading || (!briefs.loaded && !briefs.error);
      var emptyText = waiting ? "불러오는 중…" : (briefs.error ? "불러오지 못했어요" : "아카이브 없음");
      dates = '<span class="brief-none">' + emptyText + "</span>";
    } else {
      briefs.items.slice(0, 14).forEach(function (item) {
        var on = item.date === briefs.date;
        dates += '<button type="button" class="brief-day' + (on ? " is-on" : "") + '" data-brief-date="' + esc(item.date) + '" aria-pressed="' + (on ? "true" : "false") + '">' +
          '<b>' + esc(shortWhen(item.date)) + '</b><span>' + esc(item.date.slice(0, 4)) + '</span></button>';
      });
    }
    var body;
    if (briefs.busy) body = emptyStateHTML("dash-empty", "브리핑을 불러오는 중…");
    else if (briefs.error) body = emptyStateHTML("dash-empty", "브리핑을 불러오지 못했어요 · ⟳ 로 다시 시도해 주세요");
    else if (briefs.markdown) body = '<div class="brief-md">' + mdToHTML(briefs.markdown) + "</div>";
    else if (briefs.items.length) body = emptyStateHTML("dash-empty", "이 날짜의 브리핑 본문이 비어 있습니다");
    else body = emptyStateHTML("dash-empty", "아직 브리핑 아카이브가 없습니다 · 매일 08:00 브리핑이 여기에 쌓입니다");
    return { dates: dates, body: body };
  }

  function paintBriefings() {
    var datesBox = document.getElementById("dash-brief-dates");
    var bodyBox = document.getElementById("dash-brief-body");
    if (!datesBox || !bodyBox) return;
    var parts = briefingsHTML();
    setHTML(datesBox, parts.dates);
    setHTML(bodyBox, parts.body);
    var tag = document.getElementById("dash-brief-tag");
    if (tag) tag.textContent = briefs.items.length ? briefs.items.length + "일" : "—";
    /* 다시 그려도 리스너가 쌓이지 않게 컨테이너에 한 번만 건다(onclick 은 교체). */
    datesBox.onclick = function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest("[data-brief-date]") : null;
      if (btn) loadBriefingDate(btn.getAttribute("data-brief-date"));
    };
    var refresh = document.getElementById("dash-brief-refresh");
    if (refresh) refresh.onclick = function () {
      var end = beginBusyButton(refresh, "…", "⟳");
      briefs.loaded = false;
      briefs.date = "";
      briefs.markdown = "";
      loadBriefings(true, end);
    };
  }

  /* 🎁 경품 이벤트 현황 — 작업함 시트 `Events` 탭을 읽기 전용으로 옮긴 상태 파일
     (`/api/office/events`)을 그린다. 오공·우현 통합 목록을 담당·상태로 걸러 본다. */
  var evState = {
    loaded: false, loading: false, at: 0, items: [], counts: {}, owners: {},
    updated: "", error: "", owner: "all", status: "all"
  };
  var EV_STATUS_ORDER = ["당첨", "발표대기", "응모완료", "미당첨", "기타"];
  var EV_OWNER_CHOICES = [{ key: "all", label: "전체" }, { key: "오공", label: "오공" }, { key: "우현", label: "우현" }];

  function loadEvents(force) {
    if (!dashViewStart(evState, force)) return;
    fetchDashJson("/api/office/events", function (j, status) {
      evState.loading = false;
      if (j && j.ok === true && Array.isArray(j.items)) {
        evState.at = Date.now();   /* 성공만 5분 캐시 — 실패가 갱신을 5분씩 막지 않게 */
        evState.items = j.items.filter(function (it) { return it && String(it.event || "").trim(); });
        evState.counts = j.counts && typeof j.counts === "object" ? j.counts : {};
        evState.owners = j.owners && typeof j.owners === "object" ? j.owners : {};
        evState.updated = String(j.updated_at || "");
        evState.loaded = true;
        evState.error = "";
      } else {
        evState.at = Date.now() - DASH_VIEW_TTL_MS + 30000;  /* 30초 뒤 재시도 */
        evState.error = ssalFailKind(status);
      }
      paintEvents();
    });
  }

  /* 담당 이름은 '오공'·'우현'으로 묶는다(시트에 '오공육공'·'김우현'처럼 적혀도 같은 사람). */
  function evOwnerOf(item) {
    var owner = String((item && item.owner) || "").trim();
    if (!owner) return "기타";
    if (owner.indexOf("오공") >= 0) return "오공";
    if (owner.indexOf("우현") >= 0) return "우현";
    return owner;
  }

  function evStatusOf(item) {
    var status = String((item && item.status) || "").trim();
    return EV_STATUS_ORDER.indexOf(status) >= 0 ? status : "기타";
  }

  function evRows() {
    return evState.items.filter(function (item) {
      if (evState.owner !== "all" && evOwnerOf(item) !== evState.owner) return false;
      if (evState.status !== "all" && evStatusOf(item) !== evState.status) return false;
      return true;
    });
  }

  /* 보여 주는 순서 — 당첨 → 발표대기 → 응모완료 → 미당첨 → 기타, 같은 상태 안에서는 **앞으로 올** 마감 임박 순.
     이미 지난 마감은 '임박'이 아니므로 같은 상태 안에서 뒤로 보낸다. */
  /* 마감 표기를 정렬용 날짜 하나로 접는다 (Round 40).
     `2026-12-13 23:30` → `2026-12-13`, `2027-01`(월 단위) → 그 달 **말일**(`2027-01-31`),
     `2027`(연 단위) → `2027-12-31`. 예전에는 날짜 접두사만 인식해 월 단위 마감이
     "마감 없음"으로 맨 뒤로 밀렸다 — 아직 오지 않은 마감이 지난 마감보다 뒤에 서는 셈이었다.
     읽을 수 없는 값은 빈 문자열(마감 없음)로 두고 정렬에서 맨 뒤로 보낸다. */
  /* 마감 날짜의 연도 범위 — 백엔드(`office_api._month_text`·`_human_date`)와 검사기
     (`check_state_files._valid_date`)가 받는 1900~2100 과 **같은 범위**만 읽는다. 예전에는
     화면만 `0000`~`9999` 를 받아, 서버가 '—'로 내보내는 `0050-01-01` 같은 값이 화면에서는
     성한 마감으로 정렬됐다(같은 파일을 두 화면이 다르게 해석). */
  var EV_DUE_YEAR_MIN = 1900, EV_DUE_YEAR_MAX = 2100;
  /* 시트에서 사람이 적은 날짜의 꼬리 주석·점·한국어 표기를 백엔드(`_date_note_free`·`_human_date`)와
     같은 규칙으로 접는다(Round 45). 예전에는 화면만 `2026-12-31(회차)`·`2026.12.31`·`2026년 12월 31일`
     을 읽지 못해, 백엔드가 정상으로 내보내는 마감을 '마감 없음'으로 밀어냈다(같은 값을 세 곳이
     다르게 해석). 일정 등록 키(`prizeCalKey`)도 여기서 나온 날짜를 쓰므로 함께 정확해진다. */
  function evDateClean(value) {
    /* Round 72 — BOM·제로폭 공백은 값의 일부가 아니지만 **지우지 않는다**. JS `trim` 은 U+FEFF 를
       지우므로 손대지 않으면 화면만 날짜로 읽어 서버(거부)와 갈린다. 다듬은 뒤 남은 제어문자도
       깨진 값이다(계약 `instant.edge_noise`). */
    var raw = String(value == null ? "" : value);
    if (/[\uFEFF\u200B]/.test(raw) || /[\u0000-\u001F\u007F]/.test(raw.trim())) return "";
    var s = raw.trim().replace(/^["']|["']$/g, "");
    s = s.replace(/\s*[\(\[（【][^()\[\]（）【】]{0,20}[\)\]）】]\s*$/, "").trim();
    var dot = s.match(/^(\d{4})\.(\d{1,2})\.(\d{1,2})$/);
    if (dot) s = dot[1] + "-" + pad2(Number(dot[2])) + "-" + pad2(Number(dot[3]));
    var ko = s.match(/^(\d{4})년\s*(\d{1,2})월(?:\s*(\d{1,2})일)?\s*(?:호|초|중|말)?$/);
    if (ko) s = ko[1] + "-" + pad2(Number(ko[2])) + (ko[3] ? "-" + pad2(Number(ko[3])) : "");
    /* `24:00` 은 그날의 끝이다 — 백엔드(`_date_note_free`)·볼트 검사기와 같이 **같은 날짜**로
       낮춘다(Round 71). 실제 볼트의 마감에 이 표기가 있으므로, 화면만 시 상한(23)에 걸러
       '마감 없음'으로 밀어내면 서버가 정상으로 내보내는 마감이 사라진다. */
    var endOfDay = s.match(/^(\d{4}-\d{1,2}-\d{1,2})[ T]24:00(?::00)?$/);
    if (endOfDay) s = endOfDay[1];
    return s;
  }
  function evDueDate(value) {
    var s = evDateClean(value);
    /* Round 71 — 시각이 붙은 값은 **계약 `instant` 규칙 하나**로 읽는다. 예전에는 날짜 앞부분만
       떼어 써서 두 가지가 갈렸다. (가) 오프셋이 큰 값(`2026-12-05T13:43:18-14:00`)의 한국 날짜는
       12/06 인데 화면은 적힌 날짜 12/05 로 D-Day 를 셌다. (나) 시·분이 틀린 값(`2026-12-06 8:60:00`)은
       백엔드가 빈 값으로 내보내는데 화면은 마감으로 그렸다. 계약의 골든 표(`instant.golden_cases`)가
       기대 날짜(`due`)까지 적고 있으니, 화면은 표의 답과 같은 날짜를 내야 한다. */
    var full = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?(Z|z|[+-]\d{2}:?\d{2})?)?$/.exec(s);
    if (full) {
      var fy = Number(full[1]);
      if (fy < EV_DUE_YEAR_MIN || fy > EV_DUE_YEAR_MAX) return "";   /* 백엔드·검사기와 같은 범위 */
      var fmo = Number(full[2]), fday = Number(full[3]);
      if (fmo < 1 || fmo > 12) return "";
      var fLast = new Date(fy, fmo, 0).getDate();      /* 그 달의 마지막 날(윤년 포함) */
      if (fday < 1 || fday > fLast) return "";
      if (full[4] === undefined) return fy + "-" + pad2(fmo) + "-" + pad2(fday);
      var fh = Number(full[4]), fmi = Number(full[5]), fs = Number(full[6] || 0);
      if (fh > 23 || fmi > 59 || fs > 59) return "";
      var zoneMinutes = 540;                          /* 오프셋 없는 값 = KST */
      if (full[8]) {
        if (full[8] === "Z" || full[8] === "z") zoneMinutes = 0;
        else {
          var zdigits = full[8].slice(1).replace(":", "");
          var zh = Number(zdigits.slice(0, 2)), zm = Number(zdigits.slice(2));
          if (zm > 59 || zh * 60 + zm > INSTANT_OFFSET_MAX_MINUTES) return "";
          zoneMinutes = (full[8].charAt(0) === "-" ? -1 : 1) * (zh * 60 + zm);
        }
      }
      /* 적힌 순간 → 한국 날짜. 자정 경계(`2026-12-05T23:26:00Z` = 12/06)를 백엔드와 같게 본다. */
      var kst = new Date(Date.UTC(fy, fmo - 1, fday, fh, fmi, fs) + (540 - zoneMinutes) * 60000);
      var ky = kst.getUTCFullYear();
      if (ky < EV_DUE_YEAR_MIN || ky > EV_DUE_YEAR_MAX) return "";   /* KST 로 넘어가 범위를 벗어남 */
      return ky + "-" + pad2(kst.getUTCMonth() + 1) + "-" + pad2(kst.getUTCDate());
    }
    /* 날짜 없이 연·월만 적은 표기(`2026-12`·`2027-01 초`) — 화면은 그 달 말일을 마감으로 본다.
       예전에는 앞부분만 맞으면 뒤를 무시해(`(?=[ T]|$)`) `2026-12-31 추가 모집`·소수 7자리 순간
       (`2026-12-06T08:26:00.1234567+09:00`)까지 마감으로 그렸다 — 백엔드는 같은 값을 빈 값으로
       내보내므로 D-Day 가 갈렸다. 이제 연·월·(초|중|말) 꼬리만 받는다(Round 72). */
    var m = s.match(/^(\d{4})(?:-(\d{1,2}))?(?:\s*(?:초|중|말))?$/);
    if (!m) return "";
    var y = Number(m[1]);
    if (y < EV_DUE_YEAR_MIN || y > EV_DUE_YEAR_MAX) return "";   /* 백엔드·검사기와 같은 범위 */
    if (m[2] === undefined) return y + "-12-31";      /* 연 단위는 그 해 말일 */
    var mo = Number(m[2]);
    if (mo < 1 || mo > 12) return "";
    var last = new Date(y, mo, 0).getDate();          /* 그 달의 마지막 날(윤년 포함) */
    return y + "-" + pad2(mo) + "-" + pad2(last);
  }
  function evDueRank(value, today) {
    var key = evDueDate(value);
    if (!key) return 2;                               /* 마감 없음·이상값은 맨 뒤 */
    return key < today ? 1 : 0;                       /* 지난 마감은 앞으로 올 마감 뒤 */
  }
  function evSort(rows) {
    function rank(row) { var at = EV_STATUS_ORDER.indexOf(evStatusOf(row)); return at < 0 ? 99 : at; }
    var today = kstToday();
    return rows.slice().sort(function (a, b) {
      var diff = rank(a) - rank(b);
      if (diff) return diff;
      var pa = evDueRank(a && a.deadline, today), pb = evDueRank(b && b.deadline, today);
      if (pa !== pb) return pa - pb;
      var da = evDueDate(a && a.deadline), db = evDueDate(b && b.deadline);
      if (da !== db) return (da || "9999").localeCompare(db || "9999");
      return String((a && a.event) || "").localeCompare(String((b && b.event) || ""));
    });
  }

  /* 개수는 한 바퀴 돌기로 — 담당·상태 칩이 같은 순회를 쓰게 한다.
     칩 숫자는 **반대쪽 필터를 반영**한다(담당을 고르면 상태 숫자가 그 담당 안의 수). */
  function evCount(matcher) {
    var n = 0;
    evState.items.forEach(function (item) { if (matcher(item)) n += 1; });
    return n;
  }

  function evOwnerCount(key) {
    var status = evState.status;
    function match(item) {
      if (status !== "all" && evStatusOf(item) !== status) return false;
      return key === "all" || evOwnerOf(item) === key;
    }
    return evCount(match);
  }

  function evStatusCount(status) {
    var owner = evState.owner;
    return evCount(function (item) {
      if (evStatusOf(item) !== status) return false;
      return owner === "all" || evOwnerOf(item) === owner;
    });
  }

  /* 추첨일 자리 표기 — 시트가 `미공지`·`미정`·`없음`·`-`·`—`·`–` 로 적은 값은 '아직 안 정해짐'이다.
     백엔드(`_safe_date_text(placeholders=…)`)가 이 표기를 그대로 내려 주고 검사기도 같은 목록을
     받으므로 세 곳이 같은 값을 본다(Round 48). 화면은 뜻이 같은 표기를 한 문구('미공지')로 모아
     보여 주되, 빈 값(기록 없음)과는 구분한다 — 예전에는 둘 다 아무것도 안 보였다. */
  var EV_DRAW_PLACEHOLDERS = ["미공지", "미정", "없음", "-", "—", "–"];
  function evDrawText(value) {
    var s = String(value == null ? "" : value).trim();
    if (!s) return "";
    return EV_DRAW_PLACEHOLDERS.indexOf(s) >= 0 ? "미공지" : shortWhen(s);
  }
  function evRowHTML(item) {
    var status = evStatusOf(item);
    var owner = evOwnerOf(item);
    var url = safeUrl(item.link);
    return '<li class="ev-row st-' + esc(status) + '">' +
      '<span class="ev-status">' + esc(status) + '</span>' +
      '<div class="ev-main"><strong class="ev-name">' + esc(item.event || "—") + '</strong>' +
      '<span class="ev-meta">' + esc(owner +
        (item.deadline ? " · 마감 " + shortWhen(String(item.deadline)) : "") +
        (item.draw_date ? " · 발표 " + evDrawText(item.draw_date) : "")) + '</span>' +
      (item.note ? '<span class="ev-note">' + esc(item.note) + '</span>' : "") + '</div>' +
      (url ? '<a class="ev-link" href="' + esc(safeUrl(item.link)) + '" target="_blank" rel="noopener noreferrer">응모 링크 ↗</a>' : "") +
      '</li>';
  }

  function eventsHTML() {
    if (!evState.loaded && !evState.error) return emptyStateHTML("dash-empty", "경품 이벤트를 불러오는 중…");
    /* 한 번도 못 받았을 때만 오류 화면 — 이전 목록이 있으면 마지막 값이라도 보여 준다. */
    if (!evState.loaded && evState.error) return emptyStateHTML("dash-empty", "경품 이벤트(events.json)를 불러오지 못했어요 · " + ssalFailReason(evState.error));
    var stale = evState.error ? emptyStateHTML("dash-empty", "⚠️ 갱신하지 못했습니다 · 마지막으로 받은 목록입니다") : "";
    if (!evState.items.length) return stale + emptyStateHTML("dash-empty", "등록된 경품 이벤트가 없습니다 · 시트 Events 탭에 기록하면 여기에 쌓입니다");
    var rows = evSort(evRows());
    if (!rows.length) return stale + emptyStateHTML("dash-empty", "이 조건에 맞는 이벤트가 없습니다");
    return stale + rows.map(evRowHTML).join("");
  }

  function evFiltersHTML() {
    var ownerHTML = EV_OWNER_CHOICES.map(function (choice) {
      var on = evState.owner === choice.key;
      return '<button type="button" class="ev-filter' + (on ? " is-on" : "") + '" data-ev-owner="' + esc(choice.key) +
        '" aria-pressed="' + (on ? "true" : "false") + '">' + esc(choice.label) + ' <b>' + esc(evOwnerCount(choice.key)) + '</b></button>';
    }).join("");
    var total = evState.items.length;
    return '<span class="ev-filter-label">담당</span>' + ownerHTML + '<span class="ev-total">전체 ' + esc(total) + '건</span>';
  }

  function evSummaryHTML() {
    return EV_STATUS_ORDER.map(function (status) {
      var count = evStatusCount(status);
      var on = evState.status === status;
      /* 0건 칩은 숨긴다 — 단, 지금 걸러 둔 상태는 0이 돼도 남겨야 해제할 수 있다. */
      if (!count && !on) return "";
      return '<li><button type="button" class="ev-status-chip st-' + esc(status) + (on ? " is-on" : "") +
        '" data-ev-status="' + esc(status) + '" aria-pressed="' + (on ? "true" : "false") +
        '">' + esc(status) + ' <b>' + esc(count) + '</b></button></li>';
    }).join("");
  }

  function bindEventsControls() {
    var filters = document.getElementById("dash-events-filters");
    if (filters) filters.onclick = function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest("[data-ev-owner]") : null;
      if (!btn) return;
      var key = btn.getAttribute("data-ev-owner");
      evState.owner = key === "오공" || key === "우현" ? key : "all";
      paintEvents();
    };
    var summary = document.getElementById("dash-events-summary");
    if (summary) summary.onclick = function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest("[data-ev-status]") : null;
      if (!btn) return;
      var key = btn.getAttribute("data-ev-status");
      if (EV_STATUS_ORDER.indexOf(key) < 0) key = "all";
      /* 같은 상태를 다시 누르면 해제(전체) — 칩 하나로 걸렀다 풀 수 있게. */
      evState.status = key === evState.status ? "all" : key;
      paintEvents();
    };
    var refresh = document.getElementById("dash-events-refresh");
    if (refresh) refresh.onclick = function () {
      var end = beginBusyButton(refresh, "…", "⟳");
      /* loaded 는 그대로 둔다 — 새로고침이 실패해도 마지막 목록을 계속 보여 주기 위해서다. */
      evState.error = "";
      loadEvents(true);
      requestEventsSync();   /* 시트 쪽 동기화도 접수 — 1시간 주기를 기다리지 않는다 */
      setTimeout(end, 400);
    };
  }

  function paintEvents() {
    var list = document.getElementById("dash-events-list");
    if (list) setHTML(list, eventsHTML());
    var filters = document.getElementById("dash-events-filters");
    if (filters) setHTML(filters, evFiltersHTML());
    var summary = document.getElementById("dash-events-summary");
    if (summary) setHTML(summary, evSummaryHTML());
    var mine = evRows();
    dashText("dash-events-tag", evState.items.length ? mine.length + "/" + evState.items.length + "건" : "—");
    dashText("dash-events-note", evState.updated
      ? "기준 " + evState.updated + " · 시트 Events 탭(읽기 전용)"
      : "시트 Events 탭 · 읽기 전용");
    bindEventsControls();
    paintSsalPrizes();   /* 🪙 쌀먹 카드의 경품 패널도 같은 목록을 쓴다 — 함께 갱신 */
    paintToday();   /* gc165 — 오늘 마감 경품이 바뀌면 오늘 뷰도 함께 갱신 */
  }

  /* 🎁 경품이벤트현황 · 릴레이 등록 — 쌀먹 cron이 릴레이 서버(`/api/prize-events`)
     에 등록한 경품·자동화 이벤트를 office 세션으로 읽어 그린다. 시트 Events 탭을
     그리는 경품 카드(dash-events)와는 다른 목록이다: 여기는 cron 등록분만,
     저기는 오공·우현 응모 현황만 보인다. 브라우저 코드에 키를 넣지 않는다 —
     `fetchDashJson` 이 office 세션 토큰만 Authorization: Bearer 에 붙인다.
     마감 지난 건은 `expired` 로 "마감됨"을 달고 진행 중 건 아래에 두고,
     `archived` 건은 보드에서 아예 그리지 않는다(삭제 API가 없어 화면에서만 숨긴다). */
  var prizeEvents = { loaded: false, loading: false, at: 0, items: [], error: "" };
  function loadPrizeEvents(force) {
    if (!dashViewStart(prizeEvents, force)) return;
    fetchDashJson("/api/prize-events/list", function (j, status) {
      prizeEvents.loading = false;
      if (j && j.ok === true && Array.isArray(j.items)) {
        prizeEvents.at = Date.now();   /* 성공만 5분 캐시 — 실패가 갱신을 5분씩 막지 않게 */
        prizeEvents.items = j.items.filter(function (it) { return it && String(it.title || "").trim(); });
        prizeEvents.loaded = true;
        prizeEvents.error = "";
      } else {
        prizeEvents.at = Date.now() - DASH_VIEW_TTL_MS + 30000;  /* 30초 뒤 재시도 */
        prizeEvents.error = ssalFailKind(status);
      }
      paintPrizeEvents();
    });
  }
  function prizeEventDDay(deadline) {
    var due = evDueDate(deadline);
    if (!due) return "";
    var today = kstToday();
    if (due < today) return "마감됨";
    var diff = Math.round((stampMs(due) - stampMs(today)) / 86400000);
    return diff === 0 ? "D-day" : "D-" + diff;
  }
  function prizeEventMetaText(item, deadline) {
    var parts = [];
    if (item.organizer) parts.push(String(item.organizer));
    if (item.category) parts.push(String(item.category));
    if (deadline) parts.push("마감 " + deadline + " (" + prizeEventDDay(deadline) + ")");
    else parts.push("마감 미정");
    if (item.created_at) parts.push("등록 " + String(item.created_at).slice(0, 10));
    return parts.join(" · ");
  }
  function prizeEventRowHTML(item) {
    var deadline = String(item.deadline || "");
    var expired = !!item.expired || (deadline ? deadline < kstToday() : false);
    var archived = !!item.archived;
    var badge = archived ? "보관됨" : expired ? "마감됨" : "진행중";
    var meta = prizeEventMetaText(item, deadline);
    var url = safeUrl(item.source_url);
    return '<li class="ev-row' + (expired || archived ? " st-기타" : "") + '">' +
      '<span class="ev-status">' + esc(badge) + '</span>' +
      '<div class="ev-main"><strong class="ev-name">' + esc(item.title || "—") + '</strong>' +
      '<span class="ev-meta">' + esc(meta) + '</span>' +
      (item.prize ? '<span class="ev-note">🎁 ' + esc(item.prize) + '</span>' : "") +
      (item.how_to ? '<span class="ev-note">' + esc(item.how_to) + '</span>' : "") + '</div>' +
      (url ? '<a class="ev-link" href="' + esc(safeUrl(url)) + '" target="_blank" rel="noopener noreferrer">출처 ↗</a>' : "") +
      '</li>';
  }
  function prizeEventsHTML() {
    if (!prizeEvents.loaded && !prizeEvents.error) return emptyStateHTML("dash-empty", "경품이벤트현황을 불러오는 중…");
    if (!prizeEvents.loaded && prizeEvents.error) return emptyStateHTML("dash-empty", "경품이벤트현황을 불러오지 못했어요 · " + ssalFailReason(prizeEvents.error));
    var stale = prizeEvents.error ? emptyStateHTML("dash-empty", "⚠️ 갱신하지 못했습니다 · 마지막으로 받은 목록입니다") : "";
    /* 보관됨은 보드에서 아예 그리지 않는다 — 삭제 API가 없어 화면에서만 숨긴다.
       보관됨만 남았으면 빈 목록으로 본다. */
    var rows = prizeEvents.items.filter(function (it) { return !it.archived; });
    if (!rows.length) return stale + emptyStateHTML("dash-empty", "등록된 경품 이벤트가 없습니다 · 쌀먹 cron이 새 이벤트를 찾으면 여기에 쌓입니다");
    return stale + rows.map(prizeEventRowHTML).join("");
  }
  function paintPrizeEvents() {
    var list = document.getElementById("dash-prize-events-list");
    if (list) setHTML(list, prizeEventsHTML());
    var visible = prizeEvents.items.filter(function (it) { return !it.archived; });
    var active = visible.filter(function (it) { return !it.expired; }).length;
    dashText("dash-prize-events-tag", visible.length ? "진행중 " + active + "건 / 전체 " + visible.length + "건" : "—");
    dashText("dash-prize-events-note", prizeEvents.error && prizeEvents.loaded
      ? "갱신 실패 · 마지막 목록입니다 · 릴레이 서버 등록(읽기 전용)"
      : "쌀먹 cron이 릴레이 서버에 등록한 이벤트 · 읽기 전용");
    var refresh = document.getElementById("dash-prize-events-refresh");
    if (refresh) refresh.onclick = function () {
      var end = beginBusyButton(refresh, "…", "⟳");
      prizeEvents.error = "";
      loadPrizeEvents(true);
      setTimeout(end, 400);
    };
    paintToday();   /* gc165 — 릴레이 등록 경품이 바뀌면 오늘 뷰도 함께 갱신 */
  }

  /* 💬 렌더 채팅 · 핫딜 검증 — 피클(본폰 자비스)과 메타 뮤즈가 렌더 릴레이
     (`/api/muse-hotdeal` 큐)로 주고받는 내용을 대시보드에서 말풍선으로 읽기만 한다.
     여기서 메시지를 보낼 수 없다(읽기 전용): 소통은 렌더에서만 일어나고, 비서실은
     `feed` 로 읽어 보여주기만 한다. 브라우저 코드에 키를 넣지 않는다 —
     `fetchDashJson` 이 office 세션 토큰만 Authorization: Bearer 에 붙인다.
     feed 항목은 종류별로 가른다: 진짜 검증은 피클 후보(왼쪽) + 뮤즈 검증(왼쪽,
     ✅/❌ + 현재가·할인율·이유) + 읽음 표시, 일반 대화([질문]·[자비스→뮤즈 답변]·
     [대화])는 pass/fail 뱃지 없이 평범한 대화 말풍선 하나로 보인다.
     날짜 구분선과 말풍선별 시간을 둔다(에이전트채팅방 탭과 같은 규칙). 28초마다 signal 을 확인해 바뀐 경우에만 갱신한다.
     🧹 정리 버튼을 누르면 누른 시각 이전 항목을 화면에서만 숨긴다(서버 데이터는
     그대로, 다시 보기로 되돌릴 수 있다). 정리 시각은 sessionStorage 에만 남고
     에이전트채팅방 탭과 공유한다. */
  var RENDER_CHAT_POLL_MS = 28000;
  var RENDER_CHAT_MAX = 30;
  var renderChat = { loaded: false, loading: false, at: 0, items: [], error: "", feedVersion: null };
  var renderChatTimer = 0;
  /* 🧹 정리(cutoff) — 버튼을 누른 시각(ms). 에이전트채팅방 탭과 같은 키를 쓴다. */
  var RENDER_CHAT_CLEAR_KEY = "jabis-office-render-chat-cleared-v1";
  var renderChatClearedAt = 0;
  try { renderChatClearedAt = Number(sessionStorage.getItem(RENDER_CHAT_CLEAR_KEY)) || 0; } catch (e) { renderChatClearedAt = 0; }
  function renderChatWon(value) {
    if (value === null || value === undefined || value === "") return "";
    var n = Number(value);
    if (!isFinite(n)) return "";
    if (n <= 0) return "";
    return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",") + "원";
  }
  function renderChatPct(value) {
    if (value === null || value === undefined || value === "") return "";
    var n = Number(value);
    if (!isFinite(n)) return "";
    return String(Math.round(n * 10) / 10) + "%";
  }
  function renderChatTime(iso) {
    var text = String(iso || "");
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) return text.slice(11, 16);
    return "";
  }

  function renderChatDayKeyIso(iso) {
    var text = String(iso || "");
    if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
    return "";
  }
  function renderChatDateLabel(dayKey) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey || "");
    if (!m) return "";
    return Number(m[1]) + "년 " + Number(m[2]) + "월 " + Number(m[3]) + "일";
  }

  /* feed 항목 종류 — source 와 제목으로 가른다. 서버에 kind 필드는 없다.
     대화: source 가 muse-question·jarvis-reply 이거나 제목이 [질문]·[자비스→뮤즈 답변]·
     [대화] 로 시작한다. 그 밖은 진짜 검증(상품 후보, [재검증] 포함)이다.
     에이전트채팅방 탭의 agentChatKind 와 같은 규칙이다. */
  var RENDER_CHAT_CHAT_SOURCES = { "muse-question": true, "jarvis-reply": true };
  var RENDER_CHAT_CHAT_PREFIXES = ["[질문]", "[자비스→뮤즈 답변", "[대화]"];
  function renderChatKind(item) {
    var source = String((item && item.source) || "");
    var title = String((item && item.title) || "");
    if (RENDER_CHAT_CHAT_SOURCES[source]) return "chat";
    for (var i = 0; i < RENDER_CHAT_CHAT_PREFIXES.length; i++) {
      if (title.indexOf(RENDER_CHAT_CHAT_PREFIXES[i]) === 0) return "chat";
    }
    return "deal";
  }

  /* 대화 말풍선 화자 — [답변]은 피클이, [질문]·[대화]는 뮤즈가 쓴 글이다. */
  function renderChatChatSpeaker(item) {
    var title = String((item && item.title) || "");
    if (title.indexOf("[자비스→뮤즈 답변") === 0) return "pickle";
    return "muse";
  }

  /* 대화 말풍선 본문 — 판정 뱃지가 없으므로 본문에 남은 "pass"/"fail" 이라는 말도
     "통과"/"실패" 로 바꿔 화면에 fail 이 보이지 않게 한다. 본문은 [질문]·[대화]면
     result.reason(뮤즈가 적는 본문), [답변]이면 note(피클이 적는 본문)가 길다.
     줄바꿈은 유지해 한 줄씩 <span> 으로 나눈다. */
  function renderChatLineHTML(line) {
    return "<span>" + esc(line) + "</span>";
  }
  function renderChatChatLines(item) {
    var result = (item && item.result) || {};
    var title = String((item && item.title) || "");
    var reason = String(result.reason || "");
    var note = String((item && item.note) || "");
    var picked = "";
    if (title.indexOf("[자비스→뮤즈 답변") === 0) picked = note || reason;
    else if (reason) picked = reason;
    else picked = note;
    var body = picked.replace(/\bfail\b/gi, "실패").replace(/\bpass\b/gi, "통과");
    var lines = [];
    var rawLines = body.split(/\n/);
    for (var j = 0; j < rawLines.length; j++) {
      var cleaned = rawLines[j].replace(/[\u0000-\u0020\u007f-\u009f\u2028\u2029\ufeff]+/g, " ").replace(/ {2,}/g, " ").trim();
      if (cleaned) lines.push(cleaned);
    }
    if (!lines.length) lines = [title ? title : "대화 내용 없음"];
    return lines;
  }
  function renderChatChatBodyHTML(item) {
    return renderChatChatLines(item).map(renderChatLineHTML).join("");
  }
  /* 렌더 채팅 한 건 → 종류별로 가른다. 에이전트채팅방 탭의 agentChatTurnHTML 과 같은 규칙이다. */
  function renderChatTurnHTML(item) {
    if (renderChatKind(item) === "chat") return renderChatChatTurnHTML(item);
    return renderChatDealTurnHTML(item);
  }

  /* 진짜 검증 한 건 → 피클 후보 말풍선(왼쪽) + 뮤즈 검증 말풍선(왼쪽).
     판정이 아직 없으면 뮤즈 자리에는 대기 문구만 둔다. */
  function renderChatDealTurnHTML(item) {
    var result = (item && item.result) || {};
    var verdict = String(result.verdict || "").toLowerCase();
    var when = renderChatTime(item.created_at);
    var url = safeUrl(item.origin_url);
    var reported = [];
    if (renderChatWon(item.reported_price)) reported.push("신고가 " + esc(renderChatWon(item.reported_price)));
    else if (item.reported_price !== null && item.reported_price !== undefined && item.reported_price !== "") reported.push("신고가 확인 불가");
    if (renderChatPct(item.reported_discount)) reported.push("신고 할인율 " + esc(renderChatPct(item.reported_discount)));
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
      if (renderChatWon(result.current_price)) bits.push("현재가 " + esc(renderChatWon(result.current_price)));
      else bits.push("현재가 확인 불가");
      if (renderChatPct(result.discount_rate)) bits.push("할인율 " + esc(renderChatPct(result.discount_rate)));
      var reasonText = String(result.reason || "").replace(/\s+/g, " ").trim();
      var reason = oneLine(reasonText, 140);
      if (reasonText.length > 140) reason += "…";
      html += '<div class="gc-agent-row"><span class="gc-avatar" aria-hidden="true">🤖</span><div class="gc-agent-content">' +
        '<span class="gc-agent-name" style="color:#a78bfa">메타 뮤즈</span>' +
        '<div class="gc-agent-bubble">' +
        '<strong>' + (ok ? "✅ 검증 통과" : "❌ 검증 실패") + '</strong>' +
        (bits.length ? '<span>' + esc(bits.join(" · ")) + '</span>' : "") +
        (reason ? '<span>' + esc(reason) + '</span>' : "") +
        '</div></div><span class="gc-time">' + esc(renderChatTime(result.received_at) || when || "시간 없음") + '</span></div>';
      html += '<div class="render-chat-read">' + (item.applied ? "✓ 피클이 읽음" : "⏳ 피클 확인 대기") + '</div>';
    } else {
      html += '<div class="render-chat-wait">⏳ 메타 뮤즈 검증 대기 중</div>';
    }
    return html + '</section>';
  }

  /* 일반 대화 한 건 → pass/fail 뱃지 없이 평범한 대화 말풍선 하나.
     "fail" 이라는 말은 본문에서도 지워졌으므로 화면에 보이지 않는다. */
  function renderChatChatTurnHTML(item) {
    var speaker = renderChatChatSpeaker(item);
    var when = renderChatTime(item.created_at);
    var avatar = speaker === "pickle" ? "🥒" : "🤖";
    var name = speaker === "pickle" ? "피클 · 본폰 자비스" : "메타 뮤즈";
    var color = speaker === "pickle" ? "#7fd4ff" : "#a78bfa";
    return '<section class="gc-turn render-chat-turn render-chat-chat">' +
      '<div class="gc-agent-row"><span class="gc-avatar" aria-hidden="true">' + avatar + '</span><div class="gc-agent-content">' +
      '<span class="gc-agent-name" style="color:' + color + '">' + name + '</span>' +
      '<div class="gc-agent-bubble">' + renderChatChatBodyHTML(item) + '</div>' +
      '</div><span class="gc-time">' + esc(when || "시간 없음") + '</span></div></section>';
  }
  /* 정리 시각과 항목 시각 비교 — created_at 을 못 읽는 항목(ts 0)은 새 것으로
     보고 숨기지 않는다. 에이전트채팅방 탭의 agentChat* 와 같은 규칙이다. */
  function renderChatItemTs(iso) {
    var ts = stampMs(iso);
    return ts === null ? 0 : ts;
  }
  function renderChatIsCleared(item) {
    if (!renderChatClearedAt) return false;
    var ts = renderChatItemTs(item && item.created_at);
    return ts > 0 && ts <= renderChatClearedAt;
  }
  function renderChatVisibleItems(items) {
    return (items || []).filter(function (it) { return it && !renderChatIsCleared(it); });
  }
  function renderChatHiddenCount(items) {
    var n = 0;
    (items || []).forEach(function (it) { if (it && renderChatIsCleared(it)) n += 1; });
    return n;
  }
  function renderChatClearedHTML(n) {
    if (!renderChatClearedAt || !(n > 0)) return "";
    return '<div class="render-chat-cleared">🧹 정리됨 · ' + n + '건 숨김 <button type="button" id="dash-render-chat-clear-restore">다시 보기</button></div>';
  }
  function renderChatSetClearedAt(ms) {
    renderChatClearedAt = ms > 0 ? ms : 0;
    try {
      if (renderChatClearedAt) sessionStorage.setItem(RENDER_CHAT_CLEAR_KEY, String(renderChatClearedAt));
      else sessionStorage.removeItem(RENDER_CHAT_CLEAR_KEY);
    } catch (e) {}
  }
  function renderChatListHTML(items) {
    var rows = renderChatVisibleItems(items).filter(function (it) { return String(it.title || "").trim(); });
    if (rows.length > RENDER_CHAT_MAX) rows = rows.slice(-RENDER_CHAT_MAX);
    var out = "";
    var lastDay = "";
    rows.forEach(function (it) {
      var day = renderChatDayKeyIso(it.created_at);
      if (day && day !== lastDay) {
        out += '<div class="render-chat-date">' + esc(renderChatDateLabel(day)) + '</div>';
        lastDay = day;
      }
      out += renderChatTurnHTML(it);
    });
    return out;
  }
  function renderChatHTML() {
    if (!renderChat.loaded && !renderChat.error) return emptyStateHTML("dash-empty", "렌더 채팅을 불러오는 중…");
    if (!renderChat.loaded && renderChat.error) return emptyStateHTML("dash-empty", "렌더 채팅을 불러오지 못했어요 · " + ssalFailReason(renderChat.error));
    var stale = renderChat.error ? emptyStateHTML("dash-empty", "⚠️ 갱신하지 못했습니다 · 마지막으로 받은 대화입니다") : "";
    var hidden = renderChatHiddenCount(renderChat.items);
    var banner = renderChatClearedHTML(hidden);
    if (!renderChatVisibleItems(renderChat.items).length) {
      if (hidden > 0) return stale + banner + emptyStateHTML("dash-empty", "정리했어요 · 새 대화가 오면 여기에 보여요");
      return stale + emptyStateHTML("dash-empty", "아직 주고받은 핫딜 검증 대화가 없습니다 · 피클이 후보를 올리면 여기에 쌓입니다");
    }
    return stale + banner + renderChatListHTML(renderChat.items);
  }
  function paintRenderChat() {
    var list = document.getElementById("dash-render-chat-list");
    if (list) setHTML(list, renderChatHTML());
    var visible = renderChatVisibleItems(renderChat.items);
    var done = visible.filter(function (it) { return it && it.status === "done"; }).length;
    dashText("dash-render-chat-tag", visible.length ? "검증완료 " + done + "건 / 전체 " + visible.length + "건" : (renderChatHiddenCount(renderChat.items) > 0 ? "🧹 정리됨" : "—"));
    dashText("dash-render-chat-note", renderChat.error && renderChat.loaded
      ? "갱신 실패 · 마지막 대화입니다 · 렌더 릴레이 읽기 전용 — 여기서 보낼 수 없습니다"
      : "피클(본폰 자비스)과 메타 뮤즈가 렌더 릴레이로 주고받는 핫딜 검증 대화 · 읽기 전용 — 여기서 보낼 수 없습니다");
    var refresh = document.getElementById("dash-render-chat-refresh");
    if (refresh) refresh.onclick = function () {
      var end = beginBusyButton(refresh, "…", "⟳");
      renderChat.error = "";
      loadRenderChat(true);
      setTimeout(end, 400);
    };
    var clearBtn = document.getElementById("dash-render-chat-clear");
    if (clearBtn) clearBtn.onclick = function () {
      /* 서버 데이터는 건드리지 않는다 — 누른 시각 이전 항목만 화면에서 숨긴다. */
      renderChatSetClearedAt(Date.now());
      paintRenderChat();
    };
    var restoreBtn = document.getElementById("dash-render-chat-clear-restore");
    if (restoreBtn) restoreBtn.onclick = function () {
      renderChatSetClearedAt(0);
      paintRenderChat();
    };
  }
  function loadRenderChat(force) {
    if (renderChat.loading || !isUnlocked()) return;
    if (!force && renderChat.at && Date.now() - renderChat.at < RENDER_CHAT_POLL_MS) return;
    renderChat.loading = true;
    fetchDashJson("/api/muse-hotdeal/feed?limit=30", function (j, status) {
      renderChat.loading = false;
      if (j && j.ok === true && Array.isArray(j.items)) {
        renderChat.at = Date.now();
        renderChat.items = j.items.filter(function (it) { return it && String(it.title || "").trim(); });
        renderChat.loaded = true;
        renderChat.error = "";
      } else {
        renderChat.at = Date.now();
        renderChat.error = ssalFailKind(status);
      }
      paintRenderChat();
    });
  }
  function pollRenderChatSignal() {
    if (!renderChat.loaded || renderChat.error || !isUnlocked()) { loadRenderChat(true); return; }
    fetchDashJson("/api/muse-hotdeal/signal", function (j) {
      if (!j || typeof j.feed_version !== "string") { loadRenderChat(true); return; }
      if (j.feed_version !== renderChat.feedVersion) {
        renderChat.feedVersion = j.feed_version;
        loadRenderChat(true);
      }
    });
  }
  function startRenderChatPolling() {
    if (renderChatTimer) return;
    renderChatTimer = setInterval(function () {
      if (document.hidden) return;
      pollRenderChatSignal();
    }, RENDER_CHAT_POLL_MS);
  }

  /* 🪙 쌀먹 대시보드 — 본폰 자비스(@ajiu1)가 미니앱으로 모아 볼트 state 브랜치
     `06_Archive/_system/ssalmeok.json` 에 올린 실적을 백엔드(`/api/office/ssalmeok`)가
     정리해 내려준다. 경품 '목록'은 기존 `/api/office/events`(evState)를 그대로 함께
     쓴다 — 두 파일은 서로를 모르고 따로 갱신되므로 한 응답에 억지로 합치지 않고
     화면에서 나란히 보여 준다. 추천코드·설문 패널·최근 수익·쌀먹 루틴은 화면에서
     그리지 않는다(2026-12-10 사용자 지시 — 데이터는 백엔드에서 계속 받지만
     요약 타일·패널 렌더링만 제외한다). 남는 것은 요약(네이버페이·쿠팡·약사몰·경품),
     🛒 쿠팡 파트너스, 🎁 경품 응모 + 🤖 뮤즈 응모다.
     응답 계약: { ok, updated_at, source, summary{11}, referral_codes[], daily_income[],
                  surveys[], routines[], counts{} } — 낯선 모양도 여기서 한 번 더 다듬는다. */
  var ssal = {
    loaded: false, loading: false, at: 0, error: "",
    summary: {}, codes: [], income: [], surveys: [], routines: [], updated: "", source: "",
    /* 🛒 쿠팡 파트너스(AF6947767) — 계약의 선택 필드. 응답에 없으면 null('기록 없음'). */
    coupang: null,
    /* 설문 '미완료만' 토글 — 기본은 전체. 탭을 닫으면 다시 전체로 돌아간다(저장하지 않는다). */
    surveyTodoOnly: false
  };
  var SSAL_AMOUNT_MAX = 999999999;
  var SSAL_CODES_MAX = 20;
  /* 수익 내역 한 줄 상한 — 계약(`contracts/ssalmeok.contract.json` `text_limits.daily_income.detail`)과
     같은 값이어야 한다. 두 곳이 갈라지면 계약 자가 검사(`scripts/contract-selfcheck.mjs`)가 잡는다
     (Round 51 — 200 에서 300 으로 상향, 백엔드는 300 자까지 보내는데 화면이 200 에서 잘랐다). */
  var SSAL_INCOME_DETAIL_MAX = 300;
  var SSAL_INCOME_MAX = 12;
  var SSAL_SURVEYS_MAX = 14;
  var SSAL_ROUTINES_MAX = 12;
  var SSAL_PRIZE_ROWS_MAX = 3;
  /* 🛒 쿠팡 파트너스 — 계약(`contracts/ssalmeok.contract.json` `coupang_partners`)과 같은 값이어야 한다.
     기준액(누적 판매 15만 원)은 서버가 파일 값으로 내려 주지만, 값이 비거나 0 이면 이 기본값으로
     진행률을 그린다(0 으로 나누면 NaN). 계약 자가 검사가 이 두 상수를 계약과 대조한다(Round 54). */
  var SSAL_CP_TARGET_DEFAULT = 150000;
  var SSAL_CP_CHANNELS_MAX = 8;
  /* 🎁 경품 마감 '일정 등록' 기억 — 한 번 접수한 마감은 버튼을 '접수됨(비활성)'으로 바꾸어
     연타·새로고침으로 같은 일정을 두 번 접수하지 않게 한다(Round 43). 60일 뒤 지운다. */
  var PRIZE_CAL_KEY = "jabis-office-prize-cal-v1";
  var PRIZE_CAL_TTL_MS = 60 * 24 * 60 * 60 * 1000;
  var prizeCalRegistered = (function () {
    var out = {};
    try {
      var raw = JSON.parse(localStorage.getItem(PRIZE_CAL_KEY) || "{}");
      var cut = Date.now() - PRIZE_CAL_TTL_MS;
      Object.keys(raw || {}).forEach(function (key) {
        var at = Number(raw[key]) || 0;
        if (at > cut) out[key] = at;
      });
    } catch (e) { out = {}; }
    return out;
  })();
  /* 원본 경품 키 — 날짜+경품 이름을 한 줄로 접어 만든 **안정 키**다. 화면에 보이는 제목은
     모달에서 고칠 수 있지만 이 키는 버튼이 들고 있는 원본 값이라, 제목을 고쳐 접수해도
     같은 날짜·같은 경품이면 다른 기기에서도 같은 마감으로 판정된다(Round 45). */
  function prizeCalKey(due, name) {
    return "prize:" + oneLine(String(due || ""), 20) + ":" + oneLine(ssalText(name, 60), 60);
  }
  function prizeCalDone(key) { return !!prizeCalRegistered[key]; }
  function markPrizeCalDone(key) {
    if (!key) return;
    prizeCalRegistered[key] = Date.now();
    try { localStorage.setItem(PRIZE_CAL_KEY, JSON.stringify(prizeCalRegistered)); } catch (e) {}
  }
  /* 🔁 작업함(서버) 기준 중복 방지 — localStorage 기억은 그 브라우저에만 있어 다른 기기·
     시크릿 창에서는 같은 경품 마감을 또 접수할 수 있었다(Round 44). 이미 같은 마감의
     `[서브봇] CALENDAR_ADD` 행이 살아 있으면(pending·running·done) 서버를 정본으로 본다.
     취소(canceled)·실패 행은 다시 접수할 수 있게 통과시키고, 제목이 비슷한 다른 경품은
     날짜+제목이 둘 다 같아야 같은 마감으로 본다. */
  var PRIZE_CAL_TASK_PREFIX = "[서브봇] CALENDAR_ADD ";
  var PRIZE_CAL_TASK_LIVE = { pending: 1, running: 1, done: 1 };
  function prizeCalTitle(name) { return oneLine("🎁 " + ssalText(name, 60) + " 마감", 80); }
  function prizeCalTaskState(due, name, tag) {
    /* tag(원본 키)를 주면 제목·날짜를 보지 않고 키만 비교한다 — 모달에서 제목을 고쳐도
       같은 마감이다. 키가 없는 옛 행은 종전처럼 날짜+제목으로 본다(하위호환). */
    var wantTag = tag ? oneLine(tag, 120) : "";
    if (!wantTag && !due) return "";
    if (!Array.isArray(tasks)) return "";
    var want = due ? prizeCalTitle(name) : "";
    for (var i = 0; i < tasks.length; i++) {
      var t = tasks[i];
      if (!t || !PRIZE_CAL_TASK_LIVE[t.Status]) continue;
      var text = String(t.Task || "");
      if (text.indexOf(PRIZE_CAL_TASK_PREFIX) !== 0) continue;
      var payload;
      try { payload = JSON.parse(text.slice(PRIZE_CAL_TASK_PREFIX.length)); } catch (e) { continue; }
      if (!payload || typeof payload !== "object") continue;
      if (wantTag && oneLine(payload.prize_key, 120) === wantTag) {
        return t.Status === "done" ? "done" : "pending";
      }
      if (!due) continue;
      if (String(payload.date || "").trim() !== String(due)) continue;
      if (oneLine(payload.title, 80) === want) return t.Status === "done" ? "done" : "pending";
    }
    return "";
  }
  /* 이 버튼을 지금 막아야 하는가 — "local"(이 브라우저) / "task"(작업함) / "" */
  function prizeCalBlocked(due, name, key) {
    var tag = key || prizeCalKey(due, name);
    if (prizeCalDone(tag)) return "local";
    return prizeCalTaskState(due, name, tag) ? "task" : "";
  }
  var SSAL_SUMMARY_KEYS = [
    "total_earned", "today_earned", "naverpay_total", "referral_total",
    "pharma_points", "pharma_pending", "survey_points", "survey_joined",
    "survey_total", "prize_count", "coupang_points"
  ];

  function ssalAmount(v) {
    var n = Number(v);
    if (!isFinite(n) || n < 0) return 0;
    return Math.min(SSAL_AMOUNT_MAX, Math.floor(n));
  }
  function ssalMoney(v) {
    return ssalAmount(v).toLocaleString("ko-KR");
  }
  function ssalText(v, max) {
    if (v == null || typeof v === "object") return "";
    return String(v).replace(/\s+/g, " ").trim().slice(0, max || 80);
  }
  function ssalRows(raw, max) {
    return (Array.isArray(raw) ? raw : []).slice(0, max).filter(function (x) {
      return x && typeof x === "object" && !Array.isArray(x);
    });
  }
  /* 수익 날짜 — 서버가 `MM/DD` 로 주지만 응답이 낯설어도 화면이 깨지지 않게 한 번 더 접는다. */
  function ssalDay(v) {
    var s = ssalText(v, 20);
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[2] + "/" + m[3];
    m = s.match(/^(\d{1,2})\/(\d{1,2})$/);
    if (m) return pad2(Number(m[1])) + "/" + pad2(Number(m[2]));
    return "";
  }

  function ssalApply(j) {
    var raw = j && j.summary && typeof j.summary === "object" ? j.summary : {};
    var summary = {};
    SSAL_SUMMARY_KEYS.forEach(function (key) { summary[key] = ssalAmount(raw[key]); });
    ssal.summary = summary;
    ssal.codes = ssalRows(j && j.referral_codes, SSAL_CODES_MAX).map(function (row) {
      return {
        panel: ssalText(row.panel, 40),
        code: ssalText(row.code, 40),
        rule: ssalText(row.rule, 120)
      };
    }).filter(function (row) { return row.code; });
    ssal.income = ssalRows(j && j.daily_income, 60).map(function (row) {
      return { date: ssalDay(row.date), amount: ssalAmount(row.amount), detail: ssalText(row.detail, SSAL_INCOME_DETAIL_MAX) };
    }).filter(function (row) { return row.date || row.detail; });
    ssal.surveys = ssalRows(j && j.surveys, 60).map(function (row) {
      return {
        name: ssalText(row.name, 40), url: safeUrl(row.url), status: ssalText(row.status, 60),
        done: row.done === true || row.done === "true", note: ssalText(row.note, 200)
      };
    }).filter(function (row) { return row.name; });
    ssal.routines = ssalRows(j && j.routines, 60).map(function (row) {
      return {
        name: ssalText(row.name || row.title, 40), schedule: ssalText(row.schedule, 120),
        state: ssalText(row.state, 10).toLowerCase(), status: ssalText(row.status, 120),
        note: ssalText(row.note, 200)
      };
    }).filter(function (row) { return row.name; });
    ssal.updated = ssalText(j && j.updated_at, 40);
    ssal.source = ssalText(j && j.source, 80);
    ssal.coupang = ssalCoupangApply(j && j.coupang_partners);
    ssal.loaded = true;
    ssal.error = "";
  }

  /* 쿠팡 파트너스 블록 — 응답이 낯설거나(배열·문자열) 없으면 null 로 두고 화면은 '기록 없음'.
     금액·횟수는 다른 수치와 같은 정수 규칙(ssalAmount)을 쓰고, 기준액이 0 이면 계약 기본값으로
     되돌린다. 승인은 불리언·"true" 만 참으로 읽는다(문자열 "false" 가 참이 되는 함정 회피). */
  function ssalCoupangApply(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    var channels = [];
    (Array.isArray(raw.channels) ? raw.channels : []).forEach(function (item) {
      if (channels.length >= SSAL_CP_CHANNELS_MAX) return;
      var text = ssalText(item, 100);
      if (text && channels.indexOf(text) < 0) channels.push(text);
    });
    return {
      partner_id: ssalText(raw.partner_id, 20),
      clicks: ssalAmount(raw.clicks),
      orders: ssalAmount(raw.orders),
      sales: ssalAmount(raw.sales_amount),
      commission: ssalAmount(raw.commission),
      target: ssalAmount(raw.approval_target) || SSAL_CP_TARGET_DEFAULT,
      approved: raw.approved === true || raw.approved === "true",
      channels: channels,
      updated: ssalText(raw.updated_at, 40)
    };
  }

  function loadSsalmeok(force) {
    if (!dashViewStart(ssal, force)) return;
    fetchDashJson("/api/office/ssalmeok", function (j, status) {
      ssal.loading = false;
      if (j && j.ok === true) {
        ssal.at = Date.now();   /* 성공만 5분 캐시 — 실패가 갱신을 5분씩 막지 않게 */
        ssalApply(j);
      } else {
        ssal.at = Date.now() - DASH_VIEW_TTL_MS + 30000;  /* 30초 뒤 재시도 */
        ssal.error = ssalFailKind(status);
      }
      paintSsalmeok();
    });
  }

  /* 실패 이유 — 파일 이름만으로는 '로그인이 풀렸나 / 한도인가 / 연결인가'를 알 수 없다.
     화면은 어느 파일(ssalmeok.json·events.json)이 왜 실패했는지 따로 적는다(Round 44). */
  function ssalFailKind(status) {
    if (status === 401 || status === 403) return "auth";
    if (status === 429) return "limit";
    if (!status) return "network";
    return "server";
  }
  function ssalFailReason(kind) {
    if (kind === "auth") return "Google 세션을 다시 확인해 주세요";
    if (kind === "limit") return "요청이 잠시 많아 막혔어요 · 잠시 뒤 ⟳";
    if (kind === "server") return "서버 응답 오류 · 잠시 뒤 ⟳";
    return "연결을 확인해 주세요";
  }

  function ssalTileHTML(label, value, foot) {
    return '<li class="ssal-tile"><span class="ssal-tile-label">' + esc(label) + '</span>' +
      '<strong class="ssal-tile-value">' + esc(value) + '</strong>' +
      '<span class="ssal-tile-foot">' + esc(foot) + '</span></li>';
  }

  function ssalSummaryHTML() {
    var s = ssal.summary;
    /* 추천코드·설문·수익·루틴 패널을 그리지 않으므로 그쪽 요약 타일(총 누적·오늘·
       설문 가입·추천 적립)도 함께 그리지 않는다 — 남는 것은 채널별 실적과 경품뿐이다. */
    return "".concat(
      ssalTileHTML("네이버페이", ssalMoney(s.naverpay_total), "원"),
      ssalTileHTML("쿠팡", ssalMoney(s.coupang_points), "P"),
      ssalTileHTML("약사몰", ssalMoney(s.pharma_points), "예정 " + ssalMoney(s.pharma_pending)),
      ssalTileHTML("경품", ssalMoney(s.prize_count) + "건", "응모·당첨")
    );
  }

  function ssalCoupangPct(cp) {
    if (!cp) return 0;
    if (cp.approved) return 100;
    var target = ssalAmount(cp.target) || SSAL_CP_TARGET_DEFAULT;
    var pct = (ssalAmount(cp.sales) / target) * 100;
    return Math.max(0, Math.min(100, Math.round(pct * 10) / 10));
  }
  /* 진행 문구·남은 금액 — 화면 문자열은 빌더에서 esc() 한 번만 거치도록 여기서 완성한다. */
  function ssalCoupangLine(cp) {
    var target = ssalAmount(cp.target) || SSAL_CP_TARGET_DEFAULT;
    var sales = ssalAmount(cp.sales);
    if (cp.approved) return "누적 판매 " + ssalMoney(sales) + "원 · 최종 승인 완료";
    return "누적 판매 " + ssalMoney(sales) + "원 / " + ssalMoney(target) + "원 · 남은 " +
      ssalMoney(Math.max(0, target - sales)) + "원";
  }
  function ssalCoupangHeadline(cp) {
    if (cp.approved) return "최종 승인 완료 🎉";
    return "최종 승인까지 " + String(ssalCoupangPct(cp)) + "%";
  }
  function ssalCoupangChannels(cp) {
    return cp.channels.length ? cp.channels.join(" · ") : "등록된 활동 채널이 없습니다";
  }
  function ssalCoupangKpiHTML(label, value, foot) {
    return '<li class="ssal-cp-kpi"><span class="ssal-cp-kpi-label">' + esc(label) + '</span>' +
      '<b class="ssal-cp-kpi-value">' + esc(value) + '</b>' +
      '<span class="ssal-cp-kpi-foot">' + esc(foot) + '</span></li>';
  }
  /* 🛒 쿠팡 파트너스 — 클릭·구매·합산 판매액·예상 수익과 '누적 판매 15만 원 최종 승인' 진행률.
     네이버페이·약사몰과 달리 이 값은 원 단위 실적이 따로 쌓이는 별도 계정(AF6947767)이다. */
  function ssalCoupangHTML() {
    var cp = ssal.coupang;
    if (!cp) return '<li class="ssal-empty">쿠팡 파트너스 기록이 아직 없습니다</li>';
    var width = Math.round(ssalCoupangPct(cp));
    return '<li class="ssal-cp">' +
      '<div class="ssal-cp-head"><span class="ssal-cp-id">쿠팡 파트너스 ' + esc(cp.partner_id || "—") + '</span>' +
        (cp.approved
          ? '<span class="ssal-cp-badge is-on">최종 승인</span>'
          : '<span class="ssal-cp-badge">승인 대기</span>') + '</div>' +
      '<ul class="ssal-cp-kpis">' +
        ssalCoupangKpiHTML("클릭", ssalMoney(cp.clicks), "회") +
        ssalCoupangKpiHTML("구매", ssalMoney(cp.orders), "건") +
        ssalCoupangKpiHTML("합산 판매액", ssalMoney(cp.sales), "원") +
        ssalCoupangKpiHTML("예상 수익", ssalMoney(cp.commission), "원") +
      '</ul>' +
      '<div class="ssal-cp-track" role="progressbar" aria-valuemin="0" aria-valuemax="100"' +
        ' aria-valuenow="' + esc(String(width)) + '" aria-label="쿠팡 파트너스 최종 승인 진행률">' +
        '<span class="ssal-cp-fill' + (cp.approved ? " is-on" : "") + '" style="width:' +
          esc(String(width)) + '%"></span></div>' +
      '<p class="ssal-cp-note"><b>' + esc(ssalCoupangHeadline(cp)) + '</b> · ' + esc(ssalCoupangLine(cp)) + '</p>' +
      '<p class="ssal-cp-channels">채널 · ' + esc(ssalCoupangChannels(cp)) + '</p>' +
      (cp.updated ? '<p class="ssal-cp-stamp">기준 ' + esc(shortWhen(cp.updated)) + '</p>' : "") +
      '</li>';
  }

  function ssalCodesHTML() {
    if (!ssal.codes.length) return '<li class="ssal-empty">등록된 추천코드가 없습니다</li>';
    return ssal.codes.map(function (row) {
      return '<li class="ssal-code"><span class="ssal-code-panel">' + esc(row.panel || "—") + '</span>' +
        '<b class="ssal-code-value">' + esc(row.code) + '</b>' +
        '<button type="button" class="ssal-copy" data-ssal-copy="' + esc(row.code) + '"' +
        ' aria-label="' + esc(row.panel || row.code) + ' 추천코드 복사">📋 복사</button>' +
        (row.rule ? '<span class="ssal-code-rule">' + esc(row.rule) + '</span>' : "") + '</li>';
    }).join("");
  }

  /* 클립보드 복사 — HTTPS 가 아니거나 권한이 거부되면 임시 textarea + execCommand 로 폴백한다. */
  function ssalCopyText(text) {
    var value = String(text || "");
    if (!value) return Promise.reject(new Error("empty"));
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(value).catch(function () { return ssalCopyFallback(value); });
    }
    return ssalCopyFallback(value);
  }
  function ssalCopyFallback(value) {
    return new Promise(function (resolve, reject) {
      var area = document.createElement("textarea");
      area.value = value;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.left = "-9999px";
      area.style.top = "0";
      document.body.appendChild(area);
      try {
        area.select();
        var ok = document.execCommand && document.execCommand("copy");
        ok ? resolve() : reject(new Error("copy_failed"));
      } catch (e) { reject(e); }
      finally { if (area.parentNode) area.parentNode.removeChild(area); }
    });
  }
  /* 복사 완료 피드백 — 버튼 글자만 잠깐 바꾸고 원래대로 돌린다(다시 그려져도 안전). */
  function ssalCopyFeedback(btn, ok) {
    if (!btn) return;
    if (!btn.getAttribute("data-label")) btn.setAttribute("data-label", btn.textContent || "📋 복사");
    btn.textContent = ok ? "✅ 복사됨" : "⚠ 복사 실패";
    btn.classList.toggle("is-copied", !!ok);
    setTimeout(function () {
      if (!btn.isConnected) return;
      btn.textContent = btn.getAttribute("data-label") || "📋 복사";
      btn.classList.remove("is-copied");
    }, 1600);
  }

  function ssalIncomeHTML() {
    if (!ssal.income.length) return '<li class="ssal-empty">수익 내역이 아직 없습니다</li>';
    return ssal.income.slice(0, SSAL_INCOME_MAX).map(function (row) {
      return '<li class="ssal-income"><span class="ssal-income-date">' + esc(row.date || "—") + '</span>' +
        '<b class="ssal-income-amount">+' + esc(ssalMoney(row.amount)) + '</b>' +
        '<span class="ssal-income-detail">' + esc(row.detail || "") + '</span></li>';
    }).join("");
  }

  function ssalSurveyRows() {
    if (!ssal.surveyTodoOnly) return ssal.surveys;
    return ssal.surveys.filter(function (row) { return !row.done; });
  }

  function ssalSurveysHTML() {
    if (!ssal.surveys.length) return '<li class="ssal-empty">설문 패널 기록이 없습니다</li>';
    var rows = ssalSurveyRows();
    if (!rows.length) return '<li class="ssal-empty">미완료 설문이 없습니다 · 모두 마쳤어요 🎉</li>';
    return rows.map(function (row) {
      var name = row.url
        ? '<a class="ssal-panel-link" href="' + esc(safeUrl(row.url)) + '" target="_blank" rel="noopener noreferrer">' + esc(row.name) + '</a>'
        : '<span class="ssal-panel-name">' + esc(row.name) + '</span>';
      return '<li class="ssal-survey' + (row.done ? " is-done" : "") + '">' +
        '<span class="ssal-survey-state">' + (row.done ? "완료" : "대기") + '</span>' +
        '<span class="ssal-survey-main">' + name +
        (row.status ? '<span class="ssal-survey-status">' + esc(row.status) + '</span>' : "") + '</span>' +
        (row.note ? '<span class="ssal-survey-note">' + esc(row.note) + '</span>' : "") + '</li>';
    }).join("");
  }

  function ssalRoutinesHTML() {
    if (!ssal.routines.length) return '<li class="ssal-empty">쌀먹 루틴 기록이 없습니다</li>';
    return ssal.routines.slice(0, SSAL_ROUTINES_MAX).map(function (row) {
      var paused = row.state === "paused" || row.state === "off";
      return '<li class="ssal-routine">' +
        '<span class="ssal-routine-state ' + (paused ? "off" : "on") + '">' + (paused ? "정지" : "가동") + '</span>' +
        '<span class="ssal-routine-main"><span class="ssal-routine-name">' + esc(row.name) + '</span>' +
        (row.schedule ? '<span class="ssal-routine-schedule">' + esc(row.schedule) + '</span>' : "") + '</span>' +
        (row.status || row.note ? '<span class="ssal-routine-note">' + esc(row.status || row.note) + '</span>' : "") + '</li>';
    }).join("");
  }

  /* 🎁 경품 — 목록은 이미 불러 둔 evState(/api/office/events)를 그대로 쓴다. 상태별 건수와
     '앞으로 올' 마감 가까운 3건만 골라 보여 주고, 전체 필터·목록은 경품 카드가 맡는다. */
  function ssalPrizesHTML() {
    if (!evState.loaded && !evState.error) return '<li class="ssal-empty">경품 이벤트를 불러오는 중…</li>';
    if (!evState.loaded) return ssalFailedHTML("events.json", evState.error);
    if (!evState.items.length) return '<li class="ssal-empty">등록된 경품 이벤트가 없습니다</li>';
    var chips = EV_STATUS_ORDER.filter(function (status) { return status !== "기타"; }).map(function (status) {
      var count = ssalAmount(evState.counts[status]);
      return '<span class="ssal-prize-chip st-' + esc(status) + '">' + esc(status) + ' <b>' + esc(count) + '</b></span>';
    }).join("");
    var today = kstToday();
    var soon = evState.items.filter(function (item) {
      var due = evDueDate(item && item.deadline);
      return !!due && due >= today;
    }).sort(function (a, b) {
      return evDueDate(a && a.deadline).localeCompare(evDueDate(b && b.deadline));
    }).slice(0, SSAL_PRIZE_ROWS_MAX).map(function (item) {
      var evName = ssalText(item.event, 60) || "경품";
      var due = evDueDate(item && item.deadline);
      /* D-Day 캘린더 등록 — 기존 일정 등록 확인 시트(#cal-modal)를 그대로 쓰고, 누를 때만 접수한다.
         이미 접수한 마감은 버튼을 '접수됨(비활성)'으로 바꿔 중복 등록을 막는다(Round 43). */
      var calKey = prizeCalKey(due, evName);
      var calBlocked = prizeCalBlocked(due, evName, calKey);
      var calBtn = !due ? ""
        : calBlocked
          ? '<span class="ssal-prize-cal is-done" aria-disabled="true" title="' +
            (calBlocked === "task" ? "작업함에 이미 접수된 마감입니다" : "이미 일정으로 접수했습니다") + '">접수됨</span>'
          : '<button type="button" class="ssal-prize-cal" data-prize-cal="' + esc(due) + '"' +
            ' data-prize-name="' + esc(evName) + '" data-prize-key="' + esc(calKey) + '"' +
            ' aria-label="' + esc(evName) + ' 마감을 캘린더에 등록">📅</button>';
      return '<li class="ssal-prize-row"><span class="ssal-prize-name">' + esc(evName) + '</span>' +
        '<span class="ssal-prize-due">마감 ' + esc(shortWhen(String(item.deadline || ""))) + '</span>' + calBtn +
        '</li>';
    }).join("");
    return '<li class="ssal-prize-chips" aria-label="경품 상태별 건수">' + chips + '</li>' +
      (soon || '<li class="ssal-empty">예정된 마감이 없습니다</li>');
  }

  function ssalWaitingHTML() {
    return '<li class="ssal-empty">불러오는 중…</li>';
  }
  function ssalFailedHTML(file, kind) {
    var name = file || "ssalmeok.json";
    var label = name === "events.json" ? "경품 이벤트" : "쌀먹 현황";
    return '<li class="ssal-empty">' + esc(label) + '(' + esc(name) + ')을 불러오지 못했어요 · ' +
      esc(ssalFailReason(kind)) + '</li>';
  }
  /* 섹션 공통 — 아직 못 불러왔으면 '불러오는 중'이 아니라 실패를 보여 준다.
     예전에는 요약만 실패를 알고 추천코드·수익·설문·루틴 패널은 영원히 '불러오는 중…'에
     머물렀다(Round 43). 실패 문구는 어느 파일인지(ssalmeok.json)·이유까지 적는다(Round 44).
     네 패널을 그리지 않게 된 지금은 쿠팡 파트너스 패널이 이 공통 래퍼를 쓴다. */
  function ssalSectionHTML(builder) {
    if (!ssal.loaded) return ssal.error ? ssalFailedHTML("ssalmeok.json", ssal.error) : ssalWaitingHTML();
    return builder();
  }
  function paintSsalPrizes() {
    var box = document.getElementById("dash-ssal-prizes");
    if (box) setHTML(box, ssalPrizesHTML());
  }

  /* 🤖 뮤즈 응모 — 릴레이 서버(`/api/ssalmeok-entries`)에 쌓인 Muse 응모 기록을
     경품 패널 아래에 함께 보여 준다. 시트 Events 목록(evState)과는 다른 목록이다:
     여기는 Muse가 직접 응모한 내역만, 저기는 시트에 적힌 응모 현황만 보인다.
     경품이벤트현황(`/api/prize-events/list`)과 같은 fetch 패턴 — 브라우저 코드에
     키를 넣지 않고 `fetchDashJson` 이 office 세션 토큰만 Authorization: Bearer 에
     붙인다. 대시보드를 그릴 때(5분 캐시)와 쌀먹 카드 ⟳ 를 누를 때 조회한다.
     응답 모양은 { ok, items[] } — 항목은 { title, prize, deadline, entered_at,
     source_url } 이고, 날짜가 없으면 빈칸이 아니라 '미정'/'확인 불가'로 적는다. */
  var SSAL_ENTRIES_MAX = 5;
  var ssalEntries = { loaded: false, loading: false, at: 0, items: [], error: "" };
  function loadSsalEntries(force) {
    if (!dashViewStart(ssalEntries, force)) return;
    fetchDashJson("/api/ssalmeok-entries/list", function (j, status) {
      ssalEntries.loading = false;
      var rows = (j && Array.isArray(j.items)) ? j.items
        : (j && Array.isArray(j.entries)) ? j.entries : null;
      if (j && j.ok === true && rows) {
        ssalEntries.at = Date.now();   /* 성공만 5분 캐시 — 실패가 갱신을 5분씩 막지 않게 */
        ssalEntries.items = rows.map(function (row) {
          if (!row || typeof row !== "object" || Array.isArray(row)) return null;
          return {
            title: ssalText(row.title || row.event || row.name, 60),
            prize: ssalText(row.prize, 60),
            deadline: ssalText(row.deadline || row.due || row.due_date, 20),
            entered: ssalText(row.entered_at || row.created_at || row.date || row.entered, 20),
            url: safeUrl(row.source_url || row.url)
          };
        }).filter(function (row) { return row && (row.title || row.prize); }).slice(0, SSAL_ENTRIES_MAX);
        ssalEntries.loaded = true;
        ssalEntries.error = "";
      } else {
        ssalEntries.at = Date.now() - DASH_VIEW_TTL_MS + 30000;  /* 30초 뒤 재시도 */
        ssalEntries.error = ssalFailKind(status);
      }
      paintSsalEntries();
    });
  }
  function ssalEntriesHTML() {
    if (!ssalEntries.loaded && !ssalEntries.error) return '<li class="ssal-empty">응모 기록을 불러오는 중…</li>';
    if (!ssalEntries.loaded && ssalEntries.error) return '<li class="ssal-empty">응모 기록을 불러오지 못했어요 · ' +
      esc(ssalFailReason(ssalEntries.error)) + '</li>';
    var stale = ssalEntries.error ? '<li class="ssal-empty">⚠️ 갱신하지 못했습니다 · 마지막으로 받은 목록입니다</li>' : "";
    if (!ssalEntries.items.length) return stale + '<li class="ssal-empty">아직 Muse 응모 기록이 없어요</li>';
    return stale + ssalEntries.items.map(function (item) {
      var name = item.url
        ? '<a class="ssal-panel-link" href="' + esc(safeUrl(item.url)) + '" target="_blank" rel="noopener noreferrer">' + esc(item.title || "경품 응모") + '</a>'
        : '<span class="ssal-panel-name">' + esc(item.title || "경품 응모") + '</span>';
      /* 값은 그 자리에서 esc() 로 감싼다 — 배열에 모아 join 뒤에 esc() 하면
         정적 XSS 검사(html-sink-scan)가 값을 추적하지 못한다. */
      var meta = [];
      if (item.prize) meta.push("🎁 " + esc(item.prize));
      meta.push("마감 " + esc(shortWhen(item.deadline) || "미정"));
      meta.push("응모 " + esc(shortWhen(item.entered) || "확인 불가"));
      return '<li class="ssal-entry">' + name +
        '<span class="ssal-entry-meta">' + esc(meta.join(" · ")) + '</span></li>';
    }).join("");
  }
  function paintSsalEntries() {
    var box = document.getElementById("dash-ssal-entries");
    if (box) setHTML(box, ssalEntriesHTML());
  }

  function paintSsalmeok() {
    var summaryBox = document.getElementById("dash-ssal-summary");
    if (!summaryBox) return;
    if (!ssal.loaded && ssal.error) setHTML(summaryBox, ssalFailedHTML("ssalmeok.json", ssal.error));
    else if (!ssal.loaded) setHTML(summaryBox, ssalWaitingHTML());
    else setHTML(summaryBox, ssalSummaryHTML());
    /* 추천코드·최근 수익·설문 패널·쌀먹 루틴 패널은 그리지 않는다(2026-12-10 사용자 지시).
       쿠팡 파트너스와 경품만 그리고, 경품 아래 🤖 뮤즈 응모도 함께 갱신한다. */
    var coupangBox = document.getElementById("dash-ssal-coupang");
    if (coupangBox) setHTML(coupangBox, ssalSectionHTML(ssalCoupangHTML));
    paintSsalPrizes();
    paintSsalEntries();
    dashText("dash-ssal-tag", !ssal.loaded ? "—" : "경품 " + ssalMoney(ssal.summary.prize_count) + "건");
    dashText("dash-ssal-note", !ssal.loaded
      ? (ssal.error
        ? "state 브랜치 ssalmeok.json 을 불러오지 못했어요 · " + ssalFailReason(ssal.error)
        : "state 브랜치 ssalmeok.json · 읽기 전용")
      : (ssal.updated ? "기준 " + shortWhen(ssal.updated) + " · " : "") + "state 브랜치 ssalmeok.json · 읽기 전용" +
        (evState.error && !evState.loaded ? " · events.json 도 불러오지 못했어요" : ""));
  }
  (function bindSsalmeok() {
    var btn = document.getElementById("dash-ssal-refresh");
    if (btn) btn.addEventListener("click", function () {
      var end = beginBusyButton(btn, "…", "⟳");
      ssal.error = "";
      paintSsalmeok();
      loadSsalmeok(true);
      loadMuseDash(true);
      loadEvents(true);
      loadSsalEntries(true);
      setTimeout(end, 400);
    });
    /* 다시 그려도 리스너가 쌓이지 않게 카드 한 곳에서 위임한다. */
    var board = document.getElementById("dash-ssalmeok");
    if (!board) return;
    board.addEventListener("click", function (ev) {
      var t = ev.target;
      if (!t || !t.closest) return;
      var calBtn = t.closest("[data-prize-cal]");
      if (calBtn) {
        var due = calBtn.getAttribute("data-prize-cal") || "";
        var name = calBtn.getAttribute("data-prize-name") || "경품";
        var calKey = calBtn.getAttribute("data-prize-key") || prizeCalKey(due, name);
        var calBlocked = prizeCalBlocked(due, name, calKey);
        if (calBlocked) {
          pushToast(calBlocked === "task" ? "🎁 작업함에 이미 접수된 마감입니다" : "🎁 이미 일정으로 접수한 마감입니다");
          paintSsalPrizes();
          return;
        }
        openCalendarSheet({
          source: "prize",
          key: calKey,
          title: "🎁 " + name + " 마감",
          date: due, time: "",
          memo: "경품 응모 마감 · " + name
        });
        return;
      }
    });
  })();

  /* 🤖 뮤즈 쌀먹 대시보드 — 뮤즈 앱(스페이스)의 쌀먹 대시보드 요약을 릴레이
     `/api/muse-dashboard/summary` 로 받아 카드 맨 위에 그린다(풀스택 스페이스는 공개 URL이
     없어 iframe 임베드가 안 된다). 피클 실적은 아래 접힌 <details> 에 그대로 남는다.
     응답 계약: { ok, rev, updated_at,
                  summary: { total_earned, today_earned, usable_gifticons,
                             counts: { entries, won, lost, waiting },
                             recent_entries: [{ title, prize, deadline, applied_at, status }],
                             recent_earnings: [{ date, title, kind, amount }],
                             expiring_gifticons: [{ brand, product, expiry_date, days_left }],
                             reviews: [{ platform, product, due_date, note }] } }
     세션 토큰만으로 읽는다(키는 브라우저로 오지 않는다). */
  var museDash = { loaded: false, loading: false, at: 0, error: "", summary: null, rev: 0, updated: "" };
  var MUSE_DASH_ENTRIES_MAX = 5;
  var MUSE_DASH_EARN_MAX = 5;
  var MUSE_DASH_GIFTS_MAX = 5;
  var MUSE_DASH_REVIEWS_MAX = 3;

  function museDaysLeft(dateStr) {
    var m = String(dateStr || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    var now = new Date(Date.now() + 9 * 60 * 60 * 1000);   /* KST 오늘 기준 */
    var today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    var due = Date.UTC(+m[1], +m[2] - 1, +m[3]);
    return Math.round((due - today) / 86400000);
  }

  function museSummaryHTML() {
    var s = museDash.summary || {};
    var c = (s.counts && typeof s.counts === "object") ? s.counts : {};
    return ssalTileHTML("총 번 돈", ssalMoney(s.total_earned) + "원", "리뷰·적립·당첨 합산") +
      ssalTileHTML("오늘 번 돈", ssalMoney(s.today_earned) + "원", "") +
      ssalTileHTML("기프티콘", ssalMoney(s.usable_gifticons) + "개", "미사용") +
      ssalTileHTML("응모", ssalMoney(c.entries) + "건", "당첨 " + ssalMoney(c.won) + " · 발표대기 " + ssalMoney(c.waiting));
  }

  function museEntriesHTML() {
    var s = museDash.summary || {};
    var rows = ssalRows(s.recent_entries, MUSE_DASH_ENTRIES_MAX);
    if (!rows.length) return '<li class="ssal-empty">아직 뮤즈 응모 기록이 없어요</li>';
    return rows.map(function (r) {
      var due = ssalDay(r.deadline);
      var meta = [ssalText(r.prize, 40), due ? "마감 " + due : "마감 미정", ssalText(r.status, 20) || "발표대기"]
        .filter(Boolean).join(" · ");
      return '<li class="ssal-panel-row"><span class="ssal-panel-name">' + esc(ssalText(r.title, 60) || "이름 없음") + '</span>' +
        '<span class="ssal-panel-meta">' + esc(meta) + '</span></li>';
    }).join("");
  }

  function museEarningsHTML() {
    var s = museDash.summary || {};
    var rows = ssalRows(s.recent_earnings, MUSE_DASH_EARN_MAX);
    if (!rows.length) return '<li class="ssal-empty">아직 수익 기록이 없어요</li>';
    return rows.map(function (r) {
      return '<li class="ssal-panel-row"><span class="ssal-panel-name">' + esc(ssalText(r.title, 60) || "수익") + '</span>' +
        '<span class="ssal-panel-meta">' + esc([ssalDay(r.date), ssalText(r.kind, 20)].filter(Boolean).join(" · ")) +
        ' · +' + esc(ssalMoney(r.amount)) + '원</span></li>';
    }).join("");
  }

  function museGiftsHTML() {
    var s = museDash.summary || {};
    var rows = ssalRows(s.expiring_gifticons, MUSE_DASH_GIFTS_MAX);
    if (!rows.length) return '<li class="ssal-empty">만료 임박 기프티콘이 없어요</li>';
    return rows.map(function (r) {
      var left = museDaysLeft(r.expiry_date);
      var when = left == null ? "만료일 미정" : (left < 0 ? "만료됨" : left === 0 ? "오늘 만료" : "D-" + left);
      return '<li class="ssal-panel-row"><span class="ssal-panel-name">' + esc(ssalText(r.brand, 20) + " " + ssalText(r.product, 40)) + '</span>' +
        '<span class="ssal-panel-meta">' + esc(ssalDay(r.expiry_date) + " · " + when) + '</span></li>';
    }).join("");
  }

  function museReviewsHTML() {
    var s = museDash.summary || {};
    var rows = ssalRows(s.reviews, MUSE_DASH_REVIEWS_MAX);
    if (!rows.length) return '<li class="ssal-empty">대기 중인 리뷰 일정이 없어요</li>';
    return rows.map(function (r) {
      return '<li class="ssal-panel-row"><span class="ssal-panel-name">' + esc(ssalText(r.platform, 20) + " · " + ssalText(r.product, 40)) + '</span>' +
        '<span class="ssal-panel-meta">' + esc(ssalDay(r.due_date) + (r.note ? " · " + ssalText(r.note, 30) : "")) + '</span></li>';
    }).join("");
  }

  function paintMuseDash() {
    var box = document.getElementById("dash-ssal-muse-summary");
    if (!box) return;
    var entriesBox = document.getElementById("dash-ssal-muse-entries");
    var giftsBox = document.getElementById("dash-ssal-muse-gifts");
    var earnBox = document.getElementById("dash-ssal-muse-earn");
    var reviewsBox = document.getElementById("dash-ssal-muse-reviews");
    if (museDash.loading) {
      setHTML(box, '<li class="ssal-empty">불러오는 중…</li>');
      setHTML(entriesBox, '<li class="ssal-empty">불러오는 중…</li>');
      setHTML(giftsBox, '<li class="ssal-empty">불러오는 중…</li>');
      setHTML(earnBox, '<li class="ssal-empty">불러오는 중…</li>');
      setHTML(reviewsBox, '<li class="ssal-empty">불러오는 중…</li>');
      return;
    }
    if (museDash.error || !museDash.summary) {
      var reason = museDash.error ? ssalFailReason(museDash.error) : "요약이 없습니다";
      var fail = '<li class="ssal-empty">요약을 불러오지 못했어요 · ' + esc(reason) + '</li>';
      setHTML(box, fail);
      setHTML(entriesBox, fail);
      setHTML(giftsBox, fail);
      setHTML(earnBox, fail);
      setHTML(reviewsBox, fail);
      return;
    }
    setHTML(box, museSummaryHTML());
    setHTML(entriesBox, museEntriesHTML());
    setHTML(giftsBox, museGiftsHTML());
    setHTML(earnBox, museEarningsHTML());
    setHTML(reviewsBox, museReviewsHTML());
  }

  function loadMuseDash(force) {
    if (!dashViewStart(museDash, force)) { paintMuseDash(); return; }
    paintMuseDash();
    fetchDashJson("/api/muse-dashboard/summary", function (j, status) {
      museDash.loading = false;
      if (j && j.ok && j.summary && typeof j.summary === "object") {
        museDash.at = Date.now();   /* 성공만 5분 캐시 — 실패가 갱신을 5분씩 막지 않게 */
        museDash.summary = j.summary;
        museDash.rev = ssalAmount(j.rev);
        museDash.updated = ssalText(j.updated_at, 40);
        museDash.error = "";
        museDash.loaded = true;
      } else {
        museDash.at = Date.now() - DASH_VIEW_TTL_MS + 30000;  /* 30초 뒤 재시도 */
        museDash.summary = null;
        museDash.error = ssalFailKind(status);
      }
      paintMuseDash();
    });
  }

  /* 📓 옵시디언 퀵 메모 인박스 — 본폰이 볼트 `state` 브랜치 `06_Archive/_system/dashboard.json`
     에 올린 현황을 백엔드(`/api/office/dashboard`)가 정리해 준다(볼트 토큰은 브라우저로 오지 않는다).
     응답 계약: { ok, found, updated_at,
                  obsidianInbox: { pendingCount, lastCommittedAt, recentTitles, totalCount?, ... } }
     낯선 모양(배열 아님·문자열 숫자·음수·긴 제목)도 화면을 깨뜨리지 않게 여기서 한 번 더 다듬는다. */
  var oiState = {
    loaded: false, loading: false, at: 0, found: false, pending: 0, total: 0,
    last: "", titles: [], updated: "", error: "", fromStatus: false
  };
  var OI_TITLES_MAX = 5;
  function oiCount(v) {
    var n = Number(v);
    if (!isFinite(n) || n < 0) return 0;
    return Math.min(99999, Math.floor(n));
  }
  function oiTitles(raw) {
    var out = [];
    (Array.isArray(raw) ? raw : []).forEach(function (v) {
      if (out.length >= OI_TITLES_MAX || v == null) return;
      var text = String(typeof v === "object" ? "" : v).replace(/\s+/g, " ").trim().slice(0, 80);
      if (text && out.indexOf(text) < 0) out.push(text);
    });
    return out;
  }
  /* 최근 커밋 시각 — 화면이 읽을 수 있는 표기만 받는다(서버가 정리하지만 응답이 낯설어도
     '어제쯤' 같은 문장을 '최근 커밋'으로 보여 주지 않는다). */
  function oiLastAt(v) {
    var m = String(v == null ? "" : v).match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/);
    return m ? m[1] + " " + m[2] + ":00" : "";
  }
  function paintObsidianInbox() {
    var list = document.getElementById("dash-obsidian-list");
    if (!list) return;
    if (oiState.error) {
      setHTML(list, '<li class="oi-empty">현황을 불러오지 못했어요 · ⟳ 새로고침으로 다시 시도해 주세요</li>');
    } else if (oiState.loading && !oiState.loaded) {
      setHTML(list, '<li class="oi-empty">퀵 메모 현황을 확인하고 있습니다…</li>');
    } else if (!oiState.found) {
      setHTML(list, '<li class="oi-empty">아직 퀵 메모 동기화 기록이 없습니다</li>');
    } else if (!oiState.titles.length) {
      setHTML(list, '<li class="oi-empty">대기 중인 퀵 메모가 없습니다</li>');
    } else {
      setHTML(list, oiState.titles.map(function (t) { return '<li class="oi-title">' + esc(t) + '</li>'; }).join(""));
    }
    dashText("dash-obsidian-tag", oiState.error ? "—" : oiState.found ? "대기 " + oiState.pending + "건" : "기록 없음");
    dashText("dash-obsidian-note", oiState.error
      ? "state 브랜치 dashboard.json · 마지막으로 받은 값이 없습니다"
      : oiState.found
        ? (oiState.last ? "최근 커밋 " + shortWhen(oiState.last) + " · " : "") +
          (oiState.total ? "누적 " + oiState.total + "건 · " : "") + "state 브랜치 dashboard.json"
        : "state 브랜치 dashboard.json · 본폰이 올리면 자동으로 표시됩니다");
  }
  /* 블록을 화면 상태로 옮긴다 — status.enc.json(본폰)과 볼트 dashboard.json(백엔드) 두 길이
     같은 모양을 쓰므로 적용은 한 곳에서 한다. */
  function oiApply(box, updated) {
    oiState.found = !!box;
    oiState.pending = box ? oiCount(box.pendingCount) : 0;
    oiState.total = box ? oiCount(box.totalCount) : 0;
    oiState.last = box ? oiLastAt(box.lastCommittedAt) : "";
    oiState.titles = box ? oiTitles(box.recentTitles) : [];
    oiState.updated = String(updated || "");
    oiState.loaded = true;
    oiState.error = "";
    paintObsidianInbox();
  }
  /* 본폰이 status.enc.json 의 dashboard 안에 obsidianInbox 를 함께 실어 보내면 그 값을 쓴다 —
     볼트 `dashboard.json`(state)을 아직 올리지 않았어도 카드가 바로 뜬다. */
  function applyStatusObsidianInbox(dash) {
    var box = dash && (dash.obsidianInbox || dash.obsidian_inbox);
    var has = !!box && typeof box === "object" && !Array.isArray(box);
    oiState.fromStatus = has;
    if (!has) return;
    oiApply(box, dash.obsidianInboxUpdatedAt || dash.updatedAt || "");
  }
  function loadObsidianInbox(force) {
    if (!dashViewStart(oiState, force)) return;
    fetchDashJson("/api/office/dashboard", function (j) {
      oiState.loading = false;
      if (j && j.ok === true) {
        oiState.at = Date.now();   /* 성공만 5분 캐시 — 실패가 갱신을 5분씩 막지 않게 */
        var box = j.found === true && j.obsidianInbox && typeof j.obsidianInbox === "object" ? j.obsidianInbox : null;
        /* status.enc.json 에 이미 값이 있는데 볼트 파일이 아직 없으면 '기록 없음'으로 덮지 않는다. */
        if (!box && oiState.fromStatus) { paintObsidianInbox(); return; }
        if (box && oiState.fromStatus) return;   /* 본폰 값이 더 최신 — 덮지 않는다 */
        oiApply(box, j.updated_at || "");
      } else {
        oiState.at = Date.now() - DASH_VIEW_TTL_MS + 30000;  /* 30초 뒤 재시도 */
        oiState.error = "load";
      }
      paintObsidianInbox();
    });
  }
  (function bindObsidianInbox() {
    var btn = document.getElementById("dash-obsidian-refresh");
    if (!btn) return;
    btn.addEventListener("click", function () {
      var end = beginBusyButton(btn, "…", "⟳");
      oiState.error = "";
      paintObsidianInbox();
      loadObsidianInbox(true);
      setTimeout(end, 400);
    });
  })();

  /* 자동화 수동 실행 — 허용 목록(safe_run)이 있는 액션만 버튼이 그려진다.
     버튼은 5초 뒤 다시 눌리므로, 같은 키는 30초 안에 한 번만 접수해 중복 실행 행을 막는다. */
  var runAcceptedAt = {};

  /* 🎁 경품 카드 ⟳ — 카드는 /api/office/events 를 바로 다시 읽고, 시트 동기화(Events 탭 →
     events.json)는 허용 키 `events` 를 작업함으로 접수해 5분 워커가 돌리게 한다(1시간
     주기를 기다리지 않기). 자동화 버튼(runAutomation)과 같은 30초 접수 쿨다운을 쓴다. */
  function requestEventsSync() {
    var safeKey = safeRunKey("events");
    if (!safeKey) return;
    var now = Date.now();
    if (runAcceptedAt[safeKey] && now - runAcceptedAt[safeKey] < 30000) return;
    runAcceptedAt[safeKey] = now;
    postTask("[서브봇] RUN " + safeKey, "ceo", function (ok) {
      if (!ok) {
        delete runAcceptedAt[safeKey];
        pushToast("❌ 시트 동기화 접수를 보내지 못했습니다 · 카드는 저장된 자료를 다시 읽었어요");
        return;
      }
      pushToast("🎁 시트 동기화도 접수했어요 · 워커가 반영하면 새 이벤트가 보입니다");
      addLive("🎁 경품 이벤트 동기화 접수", "task");
    });
  }

  function runAutomation(key, name, btn) {
    if (!key || !btn || btn.disabled) return;
    var safeKey = safeRunKey(key);
    if (!safeKey) { pushToast("❌ 실행 키가 올바르지 않습니다"); return; }
    var now = Date.now();
    if (runAcceptedAt[safeKey] && now - runAcceptedAt[safeKey] < 30000) {
      pushToast("방금 실행을 접수했어요 · 30초 뒤에 다시 시도해 주세요");
      return;
    }
    runAcceptedAt[safeKey] = now;
    var endBusy = beginBusyButton(btn, "접수 중…");
    postTask("[서브봇] RUN " + safeKey, "ceo", function (ok) {
      if (!ok) {
        delete runAcceptedAt[safeKey];
        endBusy();
        pushToast("❌ 실행 요청을 보내지 못했습니다 · 연결을 확인해 주세요");
        return;
      }
      btn.textContent = "접수됨";
      pushToast("▶ " + name + " 실행을 접수했어요 · 서브봇 워커가 처리합니다");
      addLive("▶ 자동화 실행 접수 · " + name.slice(0, 40), "task");
      setTimeout(endBusy, 5000);
    });
  }

  function paintRoutines(rows) {
    /* 계약 모듈이 없으면 회차 숫자·배포 상태가 조용히 빈다 — 카드 안에 이유를 적는다(Round 64). */
    var contractNote = document.getElementById("dash-contract-note");
    if (contractNote) {
      contractNote.hidden = CONTRACT_READY;
      contractNote.textContent = CONTRACT_READY ? "" : CONTRACT_NOTICE_TEXT;
    }
    var box = document.getElementById("dash-routine-list");
    if (!box) return;
    var live = autos.loaded && autos.rows.length ? autos.rows : null;
    var list = (live || (Array.isArray(rows) ? rows : [])).filter(Boolean);
    if (!list.length) { setHTML(box, '<li class="dash-empty">등록된 정기 자동화가 없습니다</li>'); return; }
    setHTML(box, list.map(function (row) {
      var on = row.state !== "paused" && row.state !== "off";
      var nameHTML = '<span class="nm">' + esc(row.name || "—") + '</span>';
      var schedHTML = '<span class="sc">' + esc(row.schedule || "") + '</span>';
      var stateHTML = '<span class="st ' + (on ? "on" : "paused") + '">' + (on ? "가동" : "정지") + '</span>';
      if (!live) return "<li>" + nameHTML + schedHTML + stateHTML + "</li>";
      var hist = Array.isArray(row.history) ? row.history : [];
      var result = String(row.last_result || "");
      var histHTML = "";
      if (hist.length) {
        histHTML = '<details class="rt-hist"><summary>최근 이력 ' + esc(hist.length) + '회</summary><ol>' +
          hist.map(function (h) {
            var r = String((h && h.result) || "");
            return '<li class="rt-h ' + esc(r || "unknown") + '"><span>' + esc(shortWhen(h && h.at) || "—") + '</span>' +
              '<b>' + esc(autoResultText(r)) + '</b>' + (h && h.note ? '<em>' + esc(h.note) + '</em>' : "") + '</li>';
          }).join("") + "</ol></details>";
      }
      var metricText = autoMetricsText(row.last_metrics);
      return '<li class="rt-row"><div class="rt-top">' + nameHTML + schedHTML + stateHTML + '</div>' +
        '<div class="rt-meta"><span class="rt-last ' + esc(result || "none") + '">마지막 ' + esc(shortWhen(row.last_run_at) || "기록 없음") +
          (result ? " · " + esc(autoResultText(result)) : "") + '</span>' +
        (metricText ? '<span class="rt-metrics">' + esc(metricText) + '</span>' : "") +
        (row.next_run_at ? '<span class="rt-next">다음 ' + esc(shortWhen(row.next_run_at)) + '</span>' : "") + '</div>' +
        histHTML +
        (row.safe_run && row.run_key ? '<button type="button" class="rt-run" data-run-key="' + esc(row.run_key) + '">▶ 실행</button>' : "") +
        "</li>";
    }).join(""));
    /* 행을 다시 그려도 버튼 리스너가 쌓이지 않게 목록에 한 번만 건다. */
    box.onclick = function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest("[data-run-key]") : null;
      if (!btn) return;
      var row = btn.closest(".rt-row");
      var nm = row && row.querySelector(".nm");
      runAutomation(btn.getAttribute("data-run-key"), (nm && nm.textContent) || "자동화", btn);
    };
  }


  /* Google Sheets 뉴스브리핑 */
  var NEWS_CSV_URL = "https://docs.google.com/spreadsheets/d/e/2PACX-1vTayzJjIE18nB9QdjKHS4ZtEaLz4NqPJOjyTbDNilh7ALOUeYxjkDgFS-DB0MOTvQZXxmkFGuKmXo0-/pub?gid=0&single=true&output=csv";
  var newsRows = [], newsLoaded = false, newsLoading = false, newsTimer = 0;
  function parseNewsCsv(source) {
    var rows=[], row=[], cell="", quoted=false; source=String(source||"").replace(/^\uFEFF/,"");
    for(var i=0;i<source.length;i++){var ch=source[i],next=source[i+1];
      if(quoted){if(ch==='"'&&next==='"'){cell+='"';i++;}else if(ch==='"')quoted=false;else cell+=ch;}
      else if(ch==='"')quoted=true;else if(ch===","){row.push(cell);cell="";}
      else if(ch==="\n"){row.push(cell.replace(/\r$/,""));rows.push(row);row=[];cell="";}else cell+=ch;}
    if(cell.length||row.length){row.push(cell.replace(/\r$/,""));rows.push(row);}
    return rows.filter(function(r){return r.some(function(v){return String(v||"").trim();});});
  }
  function newsNorm(v){return String(v||"").toLowerCase().replace(/[\s_\-·()[\]{}]/g,"");}
  function newsField(headers,aliases){
    for(var pass=0;pass<2;pass++)for(var i=0;i<headers.length;i++){var h=newsNorm(headers[i]);
      for(var j=0;j<aliases.length;j++){var a=newsNorm(aliases[j]);if(pass?h.indexOf(a)>=0:h===a)return i;}}
    return -1;
  }
  function newsLooksLikeDate(v){
    if(v===null||v===undefined||String(v).trim()==="")return false;
    if(typeof v==="number"||(typeof v==="string"&&/^\d{5}(?:\.\d+)?$/.test(String(v).trim())))return Number(v)>20000&&Number(v)<80000;
    var s=String(v).trim();
    return /(?:19|20)\d{2}\s*[.\/\-년]\s*\d{1,2}\s*[.\/\-월]\s*\d{1,2}/.test(s)
      ||/^\d{1,2}\/\d{1,2}\/(?:19|20)\d{2}/.test(s)
      ||/^\d{4}-\d{2}-\d{2}T/.test(s);
  }
  function normalizeNewsRows(matrix){
    if(!matrix.length)return [];var headerAt=0,titleAliases=["제목","뉴스제목","기사제목","headline","title","뉴스","이슈"];
    for(var h=0;h<Math.min(matrix.length,8);h++)if(newsField(matrix[h],titleAliases)>=0){headerAt=h;break;}
    var headers=matrix[headerAt].map(function(v){return String(v||"").trim();});
    var ix={date:newsField(headers,["날짜","일자","작성일","발행일","수집일","수집일시","등록일","등록일시","생성일","생성일시","게시일","게시일시","기준일","일시","타임스탬프","시간","date","datetime","createdat","createdtime","publishedat","publishedtime","timestamp"]),
      category:newsField(headers,["분야","카테고리","구분","분류","category","sector"]),
      importance:newsField(headers,["중요도","우선순위","등급","importance","priority","중요"]),
      title:newsField(headers,titleAliases),
      summary:newsField(headers,["요약","한줄요약","핵심요약","summary","description","내용"]),
      changed:newsField(headers,["변화","무엇이바뀌었나","주요변화","changed","whatchanged"]),
      why:newsField(headers,["중요한이유","왜중요한가","의미","영향","why","significance"]),
      check:newsField(headers,["확인포인트","추가확인","체크포인트","확인할것","watch"]),
      url:newsField(headers,["원문","원문링크","링크","출처","url","link","source"])};
    if(ix.title<0)ix.title=headers.length>1?1:0;
    // 날짜 헤더명이 예상과 다르거나 잘못된 열을 가리키면 실제 값 패턴으로 날짜 열을 자동 탐색
    var dateHits=0;if(ix.date>=0)for(var r=headerAt+1;r<Math.min(matrix.length,headerAt+101);r++)if(newsLooksLikeDate(matrix[r][ix.date]))dateHits++;
    if(ix.date<0||dateHits<3){
      var bestCol=-1,bestHits=0;
      for(var c=0;c<headers.length;c++){if(c===ix.title)continue;var hits=0;
        for(var rr=headerAt+1;rr<Math.min(matrix.length,headerAt+101);rr++)if(newsLooksLikeDate(matrix[rr][c]))hits++;
        if(hits>bestHits){bestHits=hits;bestCol=c;}
      }
      if(bestCol>=0&&bestHits>=3)ix.date=bestCol;
    }
    if(ix.summary<0)for(var ss=0;ss<headers.length;ss++)if(ss!==ix.title&&ss!==ix.date&&ss!==ix.category&&ss!==ix.url){ix.summary=ss;break;}
    var out=[];matrix.slice(headerAt+1).forEach(function(r){var get=function(k){return ix[k]>=0?String(r[ix[k]]||"").trim():"";};
      var title=get("title");if(title)out.push({date:get("date"),category:get("category"),importance:get("importance"),title:title,summary:get("summary"),changed:get("changed"),why:get("why"),check:get("check"),url:get("url")});});
    return out;
  }
  /* 뉴스 시트 날짜 — **KST 하루 한 축** (Round 74).
     시트의 날짜는 날(day) 단위다(카드에 시각을 그리지 않는다). 그 하루가 어느 순간인지는 기기
     시간대가 아니라 KST 가 정한다 — 예전에는 `new Date(y, m-1, d)`(브라우저 달력 자정)라 UTC 기기에서
     하루가 9시간 일찍 앉았고, `newsRecent` 의 '최근 N일' 창도 기기 달력으로 잘렸다. 표기도 세
     정규식(한국어·슬래시·미국식)으로 나뉘어 있었다. 지금은 (1) 시트 표기를 읽는 정규식 하나와
     (2) 순간 표기(ISO·오프셋)를 읽는 공통 파서(`stampMs`) 둘로만 나누고, 둘 다 `kstDayMs` 로
     내려 앉힌다. 순간 표기는 **한국 날짜**로 낮춘다(계약 `instant.golden_cases` 의 `due` 규칙과
     같다 — `2026-12-05T23:26:00Z` 는 12/06 이다). */
  var KST_OFFSET_MS = 9 * 60 * 60 * 1000; /* 뉴스 시트 날짜의 시간대 — `stampMs` 의 '오프셋 없는 값 = KST' 와 같은 축. 시계 폴백의 `KST_FIXED_OFFSET_MS` 와 같은 값이어야 한다(round76 테스트가 둘을 맞춘다) */
  var SHEET_DAY_RE = /^(?:(\d{4})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})\s*(?:일)?|(\d{1,2})\/(\d{1,2})\/(\d{4}))(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/;
  function kstDayMs(y, mo, da) {
    /* 달력에 없는 날(2026-02-30)은 0 — 화면이 다음 달로 굴려 정렬하지 않는다. */
    var probe = new Date(Date.UTC(y, mo - 1, da));
    if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== da) return 0;
    return Date.UTC(y, mo - 1, da) - KST_OFFSET_MS;
  }
  function kstDayOf(ms) {
    /* 순간(epoch ms) → 그 순간이 속한 **한국 날짜**의 KST 자정. 기기 시간대와 무관하다. */
    var k = new Date(ms + KST_OFFSET_MS);
    return kstDayMs(k.getUTCFullYear(), k.getUTCMonth() + 1, k.getUTCDate());
  }
  function kstDayStart(offsetDays, nowMs) {
    /* 오늘(또는 nowMs)의 한국 날짜에서 offsetDays 만큼 옮긴 날의 KST 자정 — `newsRecent` 창. */
    var k = new Date((nowMs == null ? Date.now() : nowMs) + KST_OFFSET_MS);
    return Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() + offsetDays) - KST_OFFSET_MS;
  }
  function newsDateValue(v) {
    if (v === null || v === undefined || v === "") return 0;
    if (v instanceof Date) return isNaN(v.getTime()) ? 0 : kstDayOf(v.getTime());
    if (typeof v === "number" || (typeof v === "string" && /^\d{5}(?:\.\d+)?$/.test(v.trim()))) {
      var serial = Number(v);
      if (serial > 20000 && serial < 80000) return Date.UTC(1899, 11, 30) + serial * 86400000 - KST_OFFSET_MS;
    }
    var s0 = String(v);
    /* 값의 일부가 아닌 문자(BOM·제로폭)와 제어문자 — JS `trim` 이 BOM 을 조용히 지우므로
       다듬기 전에 본다(계약 `instant.edge_noise`, Round 72~73). */
    if (/[\uFEFF\u200B]/.test(s0)) return 0;
    var s = s0.trim().replace(/^["']|["']$/g, "");
    if (/[\u0000-\u001F\u007F]/.test(s)) return 0;
    var m = s.match(SHEET_DAY_RE);
    /* ISO 순간(`2026-12-06T…`)은 시트 표기가 아니다 — 적힌 날짜가 아니라 오프셋을 적용한
       **한국 날짜**가 그 값의 날이다(공통 파서로 넘긴다). */
    if (m && !/^[Tt]/.test(s.slice(m[0].length))) {
      return m[1] ? kstDayMs(Number(m[1]), Number(m[2]), Number(m[3])) : kstDayMs(Number(m[6]), Number(m[4]), Number(m[5]));
    }
    var parsed = stampMs(s);
    return parsed === null ? 0 : kstDayOf(parsed);
  }
  function renderNews(){
    var grid=document.getElementById("news-grid"),category=document.getElementById("news-category"),search=document.getElementById("news-search");if(!grid||!category||!search)return;
    var selected=category.value,q=search.value.trim().toLowerCase();
    var filtered=newsRows.filter(function(x){return(!selected||x.category===selected)&&(!q||[x.title,x.summary,x.changed,x.why,x.check,x.category].join(" ").toLowerCase().indexOf(q)>=0);});
    document.getElementById("news-count").textContent=filtered.length+"건";setHTML(grid, "");
    if(!filtered.length){var empty=document.createElement("div");empty.className="news-state";empty.textContent=newsRows.length?"조건에 맞는 뉴스가 없습니다.":"시트에 표시할 뉴스가 없습니다.";grid.appendChild(empty);return;}
    filtered.slice(0,30).forEach(function(x){var card=document.createElement("article");card.className="news-card";
      var meta=document.createElement("div");meta.className="news-meta";
      [[x.category||"기타","news-category"],[x.date,"news-date"],[x.importance,"news-importance"]].forEach(function(pair){if(!pair[0])return;var el=document.createElement("span");el.className=pair[1];el.textContent=pair[0];meta.appendChild(el);});
      card.appendChild(meta);var title=document.createElement("h3");title.className="news-title";title.textContent=x.title;card.appendChild(title);
      if(x.summary){var p=document.createElement("p");p.className="news-summary";p.textContent=x.summary;card.appendChild(p);}
      [["핵심 변화",x.changed],["왜 중요한가",x.why],["확인할 점",x.check]].forEach(function(part){if(!part[1])return;var p=document.createElement("p");p.className="news-detail";var b=document.createElement("strong");b.textContent=part[0]+" · ";p.appendChild(b);p.appendChild(document.createTextNode(part[1]));card.appendChild(p);});
      if(safeUrl(x.url)){var a=document.createElement("a");a.className="news-link";a.href=safeUrl(x.url);a.target="_blank";a.rel="noopener noreferrer";a.textContent="원문 보기 ↗";card.appendChild(a);}grid.appendChild(card);});
  }
  function loadNews(force){
    if(newsLoading||(!force&&newsLoaded))return;var grid=document.getElementById("news-grid"),stamp=document.getElementById("news-updated");if(!grid||!stamp)return;
    newsLoading=true;if(!newsLoaded){grid.textContent="Google Sheets에서 뉴스를 불러오는 중…";stamp.textContent="동기화 중";}
    fetch(NEWS_CSV_URL+"&_="+Date.now(),{cache:"no-store",credentials:"omit",referrerPolicy:"no-referrer"})
      .then(function(r){if(!r.ok)throw new Error("HTTP "+r.status);return r.text();})
      .then(function(csv){var matrix=parseNewsCsv(csv);if(!matrix.length)throw new Error("빈 CSV");
        newsRows=normalizeNewsRows(matrix).sort(function(a,b){return newsDateValue(b.date)-newsDateValue(a.date);});
        var cats=Array.from(new Set(newsRows.map(function(x){return x.category;}).filter(Boolean))).sort(),select=document.getElementById("news-category"),prev=select.value;
        setHTML(select, '<option value="">전체 분야</option>');cats.forEach(function(name){var o=document.createElement("option");o.value=name;o.textContent=name;select.appendChild(o);});
        if(cats.indexOf(prev)>=0)select.value=prev;newsLoaded=true;renderNews();
        stamp.textContent="동기화 "+syncClockText();})
      .catch(function(){if(!newsLoaded)setHTML(grid, '<div class="news-state news-error">뉴스 시트에 연결하지 못했습니다. 시트 게시 상태 또는 네트워크를 확인해 주세요.</div>');stamp.textContent=newsLoaded?"갱신 실패 · 기존 자료 표시":"연결 실패";})
      .finally(function(){newsLoading=false;});
  }
  /* 기간 버튼·취소·확인 클릭은 한 번만 위임으로 묶는다. 예전에는 이 묶음이 `paintData()`
     안에서만 불려, 현황(status.enc.json)을 못 받은 세션(오프라인·복호화 실패)에서는
     뉴스 탭 버튼이 화면에 보이는데 눌러도 아무 일이 없었다. 이제 잠금 해제 때 바로 묶는다. */
  var newsBoardBound = false;
  function bindNewsBoard(){
    if(newsBoardBound)return;
    var shell=document.getElementById("dash-news");
    if(!shell)return;
    newsBoardBound=true;
    shell.setAttribute("data-news-period-bound","1");
    shell.addEventListener("click",function(ev){
      var hit=ev.target&&ev.target.closest?ev.target:null;
      if(!hit)return;
      /* 취소 버튼이 아코디언 summary 안에 있어도 접히지 않게 기본 동작을 막는다. */
      var c=hit.closest("[data-news-cancel]");
      if(c){ev.preventDefault();ev.stopPropagation();
        cancelNewsAnalysis(c.getAttribute("data-news-cancel"),c.getAttribute("data-news-key"),c,c.getAttribute("data-news-period"));return;}
      /* 취소 반영 확인 — 워커가 밀릴 때 사용자가 직접 최신 시트 상태를 다시 읽는다. */
      var chk=hit.closest("[data-news-check]");
      if(chk){ev.preventDefault();ev.stopPropagation();
        var endCheck=beginBusyButton(chk,"확인 중…","⟳ 확인");
        loadTasks(function(ok){endCheck();paintNewsAnalyses();
          if(!ok){pushToast("❌ 상태를 확인하지 못했어요 · 연결을 확인해 주세요");return;}
          pushToast(newsHasWaitingCancel()
            ? "아직 취소가 반영되지 않았어요 · 워커 차례를 기다리는 중입니다"
            : "취소가 반영됐어요 · 이제 같은 기간을 다시 요청할 수 있습니다");
        });return;}
      /* 백오프 수동 재시도 — 쿨다운을 즉시 풀고 한 번 두드린다(Round 39).
         버튼은 안내 줄 안에 있어 아코디언 summary 바깥이다 — 기본 동작만 막고 처리한다. */
      var retry=hit.closest("[data-news-retry]");
      if(retry){ev.preventDefault();ev.stopPropagation();retryNewsNow();return;}
      var b=hit.closest("[data-news-period]");
      if(!b)return;
      var meta=newsPeriodMeta(b.getAttribute("data-news-period"));
      if(!meta)return;
      openNewsConfirm(meta,b);
    });
    bindNewsConfirm();
  }

  function setupNewsBoard(){
    bindNewsBoard();
    if(newsTimer)return;var category=document.getElementById("news-category"),search=document.getElementById("news-search"),refresh=document.getElementById("news-refresh");
    if(category)category.addEventListener("change",renderNews);if(search)search.addEventListener("input",renderNews);
    if(refresh)refresh.addEventListener("click",function(){loadNews(true);loadNewsAnalyses(true);});
    loadNews(true);loadNewsAnalyses(false);
    paintNewsAnalyses();
    newsTimer=window.setInterval(function(){loadNews(true);},300000);
  }


  /* ===== 📰 기간별 뉴스 분석 (1주일/1개월/3개월/6개월/1년) =====
     버튼 → 작업함 `Room=news-analysis` 행 접수(자비스가 분석해 `news_analyses.json`에 올림)
     → `GET /api/office/news-analyses` 로 읽어 아코디언(details)으로 펼쳐 본다. */
  var NEWS_PERIODS = [
    { key: "1w", label: "1주일", days: 7 },
    { key: "1m", label: "1개월", days: 30 },
    { key: "3m", label: "3개월", days: 90 },
    { key: "6m", label: "6개월", days: 180 },
    { key: "1y", label: "1년", days: 365 }
  ];
  var newsAnalyses = { loaded: false, loading: false, at: 0, retryAt: 0, items: [], error: "" };
  var NEWS_ANALYSIS_TTL_MS = 5 * 60 * 1000;
  /* 결과 파일 재읽기 백오프 — 간격 규칙은 watch 와 같은 `backoffDelay` 하나를 쓴다(Round 39).
     429(백엔드 일시 제한)는 한 번에 8배(240초)로 물러나고, 그 밖의 실패는 2배씩 늘어 최대
     10분, 성공하면 30초로 돌아온다. */
  var newsAnalysesFails = 0;
  function newsAnalysesRetryDelay() {
    return backoffDelay(newsAnalysesFails, NEWS_WATCH_BASE_MS, NEWS_WATCH_MAX_MS);
  }
  function noteNewsAnalyses(ok, status) {
    if (ok) { newsAnalysesFails = 0; newsAnalyses.retryAt = 0; return 0; }
    newsAnalysesFails = nextBackoffFails(newsAnalysesFails, status);
    var delay = newsAnalysesRetryDelay();
    newsAnalyses.retryAt = Date.now() + delay;
    return delay;
  }
  /* 접수 직후 시트 목록이 도착하기 전의 기억 — 같은 기간을 연달아 눌러도 행이 두 개 생기지 않는다. */
  var newsRequested = {};
  /* 최근에 취소가 반영된 기간 — "취소됨"을 알리고 같은 기간 재접수를 막지 않는다. */
  var newsCancelled = {};
  /* 취소 요청이 시트에 반영되길 기다리는 시간 — 이만큼 지나도 pending 이면 화면이 '지연'을 알린다. */
  var NEWS_CANCEL_LATE_MS = 10 * 60 * 1000;

  function newsPeriodMeta(key) {
    for (var i = 0; i < NEWS_PERIODS.length; i++) if (NEWS_PERIODS[i].key === key) return NEWS_PERIODS[i];
    return null;
  }
  function ymd(d) {
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }
  function newsPeriodRange(key) {
    var p = newsPeriodMeta(key) || NEWS_PERIODS[0];
    var end = new Date();
    var start = new Date();
    start.setDate(start.getDate() - (p.days - 1));
    return { from: ymd(start), to: ymd(end) };
  }
  /* 작업함 행 접수 문구 — 자비스가 기간·범위를 그대로 읽고 분석한다(사람이 읽어도 명확하게). */
  function newsAnalysisTaskText(key) {
    var p = newsPeriodMeta(key) || NEWS_PERIODS[0];
    var r = newsPeriodRange(key);
    return "[뉴스분석] period=" + p.key + " 기간=" + p.label + " " + r.from + "~" + r.to;
  }
  /* 기간 키는 **토큰으로** 비교한다 — `period=1m` 이 `period=1m…` 같은 다른 문자열에 걸리지 않게. */
  function newsTaskPeriod(t) {
    var m = String((t && t.Task) || "").match(/(?:^|\s)period=([0-9a-z]+)(?:\s|$)/i);
    if (!m) return "";
    var key = m[1].toLowerCase();
    return newsPeriodMeta(key) ? key : "";
  }
  function pendingNewsRequest(key) {
    for (var i = 0; i < tasks.length; i++) {
      var t = tasks[i];
      if (taskKind(t) !== "news") continue;
      if (t.Status !== "pending" && t.Status !== "running") continue;
      if (newsTaskPeriod(t) === key) return t;
    }
    var at = Number(newsRequested[key]) || 0;
    if (at && Date.now() - at < 180000) return { Id: "접수 중", Task: "", Status: "pending", local: true };
    return null;
  }
  /* 취소 요청 경과(분) — 시트 반영 전 화면이 '몇 분째'인지 보여 준다. */
  function newsCancelWait(t) {
    var at = cancelRequestAt(t && t.Id);
    return at ? Math.max(0, Math.floor((Date.now() - at) / 60000)) : 0;
  }
  function newsCancelLate(t) {
    var at = cancelRequestAt(t && t.Id);
    return !!at && Date.now() - at >= NEWS_CANCEL_LATE_MS;
  }
  /* 취소가 반영된 기간의 안내 — 10분이 지나면 조용히 사라진다(거절 기억과 같은 수명). */
  function newsCancelledNotice(key) {
    var rec = newsCancelled[key];
    if (!rec) return null;
    if (Date.now() - (Number(rec.at) || 0) > CANCEL_STATE_TTL_MS) { delete newsCancelled[key]; return null; }
    return rec;
  }
  /* 대기 중이지만 취소를 접수한 행 — 재접수 안내·버튼 상태가 이 값을 쓴다. */
  function newsCancelWaiting(t) { return !!(t && !t.local && isCancelRequested(t)); }
  /* 기간별 최신 분석 — created_at 을 문자열로 비교하면 `2026-12-04T23:30:00-05:00` 같은
     오프셋 표기가 사전순으로 이겨 실제로는 더 이른 분석이 '최신'으로 뽑힌다. 서버(_date_sort_key)와
     같은 UTC epoch 축(stampMs)으로 비교하고, 같은 시각이면 먼저 온 행을 남긴다. */
  function newsLatestRow(items, key) {
    var best = null;
    (Array.isArray(items) ? items : []).forEach(function (row) {
      if (!row || row.period !== key) return;
      if (typeof row.markdown !== "string" || !row.markdown.trim()) return;
      if (!best || stampSortMs(row.created_at) > stampSortMs(best.created_at)) best = row;
    });
    return best;
  }
  function newsAnalysisFor(key) {
    return newsLatestRow(newsAnalyses.items, key);
  }
  function newsPeriodButtonsHTML() {
    return NEWS_PERIODS.map(function (p) {
      var pendingTask = pendingNewsRequest(p.key);
      var pending = !!pendingTask;
      var blocked = cancelBlocked(pendingTask);
      var cancelling = !blocked && newsCancelWaiting(pendingTask);
      var report = newsAnalysisFor(p.key);
      var cls = "news-period-btn" + (pending ? " is-wait" : report ? " is-ready" : "");
      return '<button type="button" class="' + cls + '" data-news-period="' + esc(p.key) + '"' +
        (pending ? " disabled" : "") + ' aria-label="' + esc(p.label) + " 뉴스 분석" + (blocked ? " 분석 중 · 중단 불가" : cancelling ? " 취소 처리 중" : pending ? " 요청 처리 중" : report ? " 결과 보기" : " 요청") + '">' +
        esc(p.label) + (blocked ? " 분석 중" : cancelling ? " 취소 중" : pending ? " ⏳" : report ? " ✓" : "") + "</button>";
    }).join("");
  }
  function newsAnalysisAccordionHTML() {
    return NEWS_PERIODS.map(function (p) {
      var report = newsAnalysisFor(p.key);
      var pending = pendingNewsRequest(p.key);
      var blocked = cancelBlocked(pending);
      var cancelling = !blocked && newsCancelWaiting(pending);
      var cancelled = newsCancelledNotice(p.key);
      var badge = report ? '<span class="news-acc-state ready">분석 완료</span>' +
            (report.created_at ? '<span class="news-acc-time">' + esc(shortWhen(report.created_at)) + "</span>" : "")
        : pending ? '<span class="news-acc-state ' + (blocked ? "blocked" : "wait") + '">' + (blocked ? "이미 시작됨 · 중단 불가" : cancelling ? "취소 접수 · 반영 대기" : "요청 접수 · 분석 대기") + '</span>'
        : cancelled ? '<span class="news-acc-state">취소됨</span>'
        : newsAwaitingResult(p.key) ? '<span class="news-acc-state wait">분석 완료 · 결과 확인 중</span>'
        : newsAnalyses.error ? '<span class="news-acc-state wait">확인 실패</span>'
        : '<span class="news-acc-state">결과 없음</span>';
      /* 결과가 있거나 새 요청이 대기 중이면 함께 보여 준다 — 배지만 '분석 완료'면
         새 요청이 사라진 줄 알고 다시 누르게 된다(같은 기간 행이 두 개 생긴다). */
      if (report && pending) badge += '<span class="news-acc-state wait">' + (blocked ? "새 분석 진행 중" : "새 분석 대기") + '</span>';
      if (report && !pending && newsAwaitingResult(p.key)) badge += '<span class="news-acc-state wait">새 결과 확인 중</span>';
      var title = report ? String(report.title || "").trim() : "";
      var titleHTML = report && title && title !== p.label + " 뉴스 분석"
        ? '<span class="news-acc-title" title="' + esc(title) + '">' + esc(title) + '</span>' : "";
      /* 대기·진행 중인 요청은 상태 배지 옆에서 바로 취소한다 — 접수 직후(아직 행 번호 없음)에는 숨긴다.
         취소를 접수한 뒤에는 경과(분)와 ⟳ 확인을 보여 준다 — 워커가 밀려도 화면이 멈춘 것처럼 보이지 않게. */
      var cancelHTML = "";
      if (pending && !pending.local && !blocked) {
        var waitMin = newsCancelWait(pending);
        cancelHTML = cancelling
          ? '<span class="news-acc-cancel is-sent">취소 요청됨' + (waitMin >= 1 ? " · " + esc(waitMin) + "분" : "") + '</span>' +
            '<button type="button" class="news-acc-check" data-news-check="' + esc(pending.Id) +
            '" aria-label="' + esc(p.label) + ' 취소 반영 여부 확인">⟳ 확인</button>'
          : '<button type="button" class="news-acc-cancel" data-news-cancel="' + esc(pending.Id) +
            '" data-news-key="' + esc(pending.__k || "") + '" data-news-period="' + esc(p.key) + '" aria-label="' + esc(p.label) +
            ' 뉴스 분석 접수 취소">✕ 접수 취소</button>';
      }
      var body;
      if (report) {
        body = '<div class="news-acc-meta">' +
          (report.range_start || report.range_end ? esc(report.range_start + " ~ " + report.range_end) + " · " : "") +
          (report.model ? esc(report.model) + " · " : "") + "자비스 분석</div>" +
          '<div class="news-acc-body">' + mdToHTML(report.markdown) + "</div>" +
          (pending ? '<p class="news-acc-note">' + (blocked
            ? "새 분석 요청 #" + esc(pending.Id) + "이 이미 시작되어 중단하지 못했습니다 · 끝나면 이 칸에 표시됩니다."
            : cancelling
              ? "새 분석 요청 #" + esc(pending.Id) + " 취소를 접수했어요 · 워커가 반영하면 다시 요청할 수 있습니다."
              : "새 분석 요청 #" + esc(pending.Id) + "을 기다리는 중입니다(위 결과는 이전 분석).") + "</p>" :
            newsAwaitingResult(p.key) ? '<p class="news-acc-note">새 분석이 끝났어요 · 결과를 불러오는 중입니다(위 결과는 이전 분석).</p>' : "");
      } else if (pending) {
        body = pending.local
          ? '<p class="news-acc-empty">작업함에 접수하는 중입니다. 자비스가 분석을 마치면 결과가 이 칸에 표시됩니다.</p>'
          : blocked
            ? '<p class="news-acc-empty">' + (cancelRefusalAt(pending)
                ? "취소를 요청했지만 이미 시작되어 중단하지 못했습니다(#" + esc(pending.Id) + "). 끝나면 결과가 이 칸에 표시됩니다."
                : "이미 분석이 시작됐어요(#" + esc(pending.Id) + "). 시작된 분석은 중단할 수 없고, 끝나면 결과가 이 칸에 표시됩니다.") +
              " · 같은 기간을 다시 접수할 필요가 없습니다.</p>"
          : cancelling
            ? '<p class="news-acc-empty">취소를 접수했어요(#' + esc(pending.Id) + " · " + esc(newsCancelWait(pending)) + "분 경과). " +
              "워커가 반영하면 이 칸에서 다시 요청할 수 있습니다." +
              (newsCancelLate(pending) ? ' <b>워커 응답이 늦어지고 있어요</b> · ⟳ 확인을 눌러 최신 상태를 다시 읽어 주세요.' : "") + "</p>"
            : '<p class="news-acc-empty">작업함에 접수했어요(#' + esc(pending.Id) + "). 자비스가 분석을 마치면 결과가 이 칸에 표시됩니다.</p>";
      } else if (cancelled) {
        body = '<p class="news-acc-empty">접수 #' + esc(cancelled.id) + ' 취소를 마쳤어요 · 같은 기간을 다시 요청할 수 있습니다.</p>' +
          '<button type="button" class="news-acc-request" data-news-period="' + esc(p.key) + '">' + esc(p.label) + " 분석 다시 요청</button>";
      } else if (newsAwaitingResult(p.key)) {
        body = '<p class="news-acc-empty">분석이 끝났어요 · 결과를 불러오는 중입니다. 잠시 뒤 이 칸에 표시됩니다.</p>';
      } else if (newsAnalyses.error) {
        /* 읽기 실패를 "분석 없음"으로 단정하지 않는다 — 결과가 있는데 못 불러온 것일 수 있다.
           백오프 중이면 아래 안내 줄의 [⟳ 지금 다시]가 바로 재시도 통로다(Round 39). */
        body = '<p class="news-acc-empty">결과를 확인하지 못했어요 · ' +
          (newsBackoffNotice() ? '아래 ⟳ 지금 다시로 바로 재시도할 수 있어요.' : '⟳ 새로고침으로 다시 시도해 주세요.') + '</p>';
      } else {
        body = '<p class="news-acc-empty">아직 이 기간 분석이 없습니다. 위 기간 버튼을 누르면 분석을 요청합니다.</p>' +
          '<button type="button" class="news-acc-request" data-news-period="' + esc(p.key) + '">' + esc(p.label) + " 분석 요청</button>";
      }
      /* 결과가 있거나 요청이 대기·취소 중이면 펼쳐 둔다 — 상태·경과·취소 안내가 보여야 한다. */
      return '<details class="news-acc" data-period="' + esc(p.key) + '"' + (report || pending || cancelled || newsAwaitingResult(p.key) ? " open" : "") + ">" +
        '<summary><span class="news-acc-label">' + esc(p.label) + "</span>" + titleHTML + badge + cancelHTML + "</summary>" +
        body + "</details>";
    }).join("");
  }
  function paintNewsAnalyses() {
    var btns = document.getElementById("news-period-btns");
    if (btns) setHTML(btns, newsPeriodButtonsHTML());
    var list = document.getElementById("news-period-list");
    if (list) {
      if (!newsAnalyses.loaded && newsAnalyses.loading) {
        setHTML(list, '<div class="news-state">기간별 분석 결과를 확인하고 있습니다…</div>');
      } else if (!newsAnalyses.loaded && newsAnalyses.error) {
        setHTML(list, '<div class="news-state news-error">분석 결과를 불러오지 못했어요 · 잠시 뒤 ⟳ 새로고침</div>' + newsAnalysisAccordionHTML());
      } else {
        setHTML(list, newsAnalysisAccordionHTML());
      }
    }
    var foot = document.getElementById("news-period-foot");
    if (foot) {
      foot.textContent = newsAnalyses.loaded
        ? (newsAnalyses.error ? "⚠️ 갱신 실패 · 마지막으로 받은 결과입니다 · " : "") +
          (newsAnalyses.updated_at ? "결과 기준 " + newsAnalyses.updated_at + " · " : "") + "기간을 고르면 작업함에 분석을 접수합니다 · 비식별 요약만 표시합니다"
        : "결과는 분석이 끝나면 자동으로 표시됩니다 · 비식별 요약만 표시합니다";
    }
    /* 백오프 안내 — 지연 중일 때만 자리를 차지한다. 다시 시도가 성공하면 빈 문자열로 사라진다. */
    var back = document.getElementById("news-backoff");
    if (back) {
      var backHTML = newsBackoffHTML();
      setHTML(back, backHTML);
      back.hidden = !backHTML;
    }
    paintTasksBackoff();   /* 작업함 패널이 열려 있으면 watch 지연 안내도 같은 순간에 맞춘다 */
  }
  function loadNewsAnalyses(force) {
    if (!isUnlocked()) return;
    if (newsAnalyses.loading) return;
    /* 백오프 중이면 강제 재읽기도 기다린다 — 429 뒤 결과 단계가 몰아쳐도 서버를 다시 두드리지 않는다. */
    if (newsAnalyses.retryAt && Date.now() < newsAnalyses.retryAt) return;
    if (!force && newsAnalyses.at && Date.now() - newsAnalyses.at < NEWS_ANALYSIS_TTL_MS) return;
    newsAnalyses.loading = true;
    newsAnalyses.error = "";
    paintNewsAnalyses();
    var headers = {};
    officeAuthHeaders(headers);
    return fetchWithTimeout(dashApiUrl() + "/api/office/news-analyses", { headers: headers, cache: "no-store" }, DASH_VIEW_TIMEOUT_MS)
      .then(function (r) {
        if (!r.ok) { var err = new Error("HTTP " + r.status); err.status = r.status; throw err; }  /* 429 를 상태까지 남긴다 */
        return r.json();
      })
      .then(function (j) {
        newsAnalyses.loading = false;
        if (j && j.ok === true && Array.isArray(j.items)) {
          newsAnalyses.at = Date.now();   /* 성공만 5분 캐시 — 실패가 갱신을 5분씩 막지 않게 */
          noteNewsAnalyses(true);
          newsAnalyses.items = j.items;
          newsAnalyses.updated_at = String(j.updated_at || "");
          newsAnalyses.loaded = true;
          newsAnalyses.error = "";
          /* 결과가 실제로 도착한 기간만 '결과 확인 중'에서 뺀다 — 행만 닫히고 파일이 늦게
             올라오는 경우 다음 단계가 다시 읽는다. */
          var finishedAwaiting = [];
          Object.keys(newsAwaiting).forEach(function (key) {
            var row = newsLatestRow(newsAnalyses.items, key);
            var since = Number(newsAwaiting[key]) || 0;
            /* 요청 완료 뒤에 만들어진 결과만 '확인 중'을 끝낸다 — 이전 분석이 이미 있는
               기간에서 옛 결과를 새 결과로 오인하지 않게(5분 시계 오차 허용). */
            /* 읽을 수 없는 시각(null)은 '요청 뒤에 만들어진 결과'라고 증명하지 못한다 — 기다림을 끝내지 않는다. */
            var createdMs = row ? stampMs(row.created_at) : null;
            if (row && (!since || (createdMs !== null && createdMs >= since - 5 * 60 * 1000))) {
              delete newsAwaiting[key];
              finishedAwaiting.push(key);
            }
          });
          if (finishedAwaiting.length) saveNewsAwaiting(finishedAwaiting);
        } else {
          /* 형식이 다른 응답도 실패다 — 같은 백오프 축으로 물러난다. */
          newsAnalyses.at = Date.now() - NEWS_ANALYSIS_TTL_MS + noteNewsAnalyses(false, 0);
          newsAnalyses.error = "load";
        }
        paintNewsAnalyses();
      })
      .catch(function (err) {
        newsAnalyses.loading = false;
        newsAnalyses.at = Date.now() - NEWS_ANALYSIS_TTL_MS + noteNewsAnalyses(false, err && err.status);
        newsAnalyses.error = "load";
        if (Number(err && err.status) === 429) addLive("뉴스 결과 확인 지연 · 잠시 뒤 다시 시도합니다", "warn");
        paintNewsAnalyses();
      });
  }
  /* ── 백오프 실사용 안내·수동 재시도 (Round 39) ─────────────────────
     백오프는 서버를 아끼지만, 화면이 조용하면 사용자는 '멈췄다'고 읽는다. 다음 시도 시각(과
     남은 시간)을 보여 주고, [⟳ 지금 다시] 를 누르면 쿨다운을 **즉시 풀고** 한 번 시도한다.
     수동 재시도 한 번은 서버 부담도 한 번뿐이고, 그 시도가 또 실패하면 같은 규칙으로 다시
     물러난다(규칙을 우회하지 않는다). */
  function newsBackoffNotice() {
    if (!isUnlocked()) return null;
    var now = Date.now(), at = 0, kind = "";
    var analyses = Number(newsAnalyses.retryAt) || 0;
    if (analyses > now) { at = analyses; kind = "result"; }
    /* 작업함 폴링이 실패로 밀렸는가 — watch 일정이 아직 없어도(단계표 진행 중) 다음 읽기가
       백오프로 밀린 사실은 같다. `retryAt` 하나로 판정하면 안내가 사라졌다 생기는 일이 없다. */
    var watchAt = Number(newsWatchBackoff.retryAt) || 0;
    if (watchAt > now && (!at || watchAt < at)) { at = watchAt; kind = "watch"; }
    /* 수동 재시도가 도는 동안에는 지연 일정을 지웠어도 안내를 유지한다 (Round 41) — 예전에는
       요청을 보내는 순간 안내(와 버튼)가 통째로 사라져 '눌렀는데 아무 일도 없다'로 읽혔다.
       버튼은 비활성 `재시도 중…` 으로 남아 진행 중임을 보여 준다. */
    if (!at && newsRetry.busy) return { at: 0, inMs: 0, kind: newsRetry.kind || "", busy: true };
    if (!at) return null;
    return { at: at, inMs: at - now, kind: kind };
  }
  /* ── 수동 재시도 가드 (Round 40) ────────────────────────────────
     [⟳ 지금 다시] 연타는 매번 쿨다운을 풀어 서버를 두드린다. 한 번 누르면 요청이 끝날
     때까지(busy) 다시 받지 않고, 끝난 뒤에도 최소 간격(NEWS_RETRY_MIN_MS) 동안은 받지 않는다.
     그 시도가 또 실패하면 같은 백오프 규칙으로 다시 물러나므로, 연타가 규칙의 우회로가 되지 않는다. */
  var NEWS_RETRY_MIN_MS = 20000;
  /* `kind` 은 진행 중에도 안내 문구를 유지하려고 마지막 지연 종류를 든다('작업함 확인'/'결과 다시 읽기'). */
  var newsRetry = { at: 0, busy: false, kind: "" };
  function newsRetryLeft(now) {
    var t = Number(now) || Date.now();
    var left = newsRetry.at ? NEWS_RETRY_MIN_MS - (t - newsRetry.at) : 0;
    return newsRetry.busy ? Math.max(left, 1000) : Math.max(0, left);
  }
  function newsRetryBlocked(now) { return newsRetry.busy || newsRetryLeft(now) > 0; }
  /* ── 안내·버튼 라벨 (Round 41) ────────────────────────────────────
     예전에는 최소 간격을 `잠시 후 (N초)` 로 앞자리부터 세어 보여 주었다. 그 숫자는 **그린 순간**의
     값이라 화면을 다시 그리지 않으면 20초가 지나도 그대로 멈춰 있었고, 버튼도 비활성인 채 남아
     "영영 잠겼다"로 읽혔다. 지금은 라벨에 초를 쓰지 않고(`잠시 후 다시`), 최소 간격이 끝나는
     순간에 맞춰 한 번만 다시 그려 버튼을 연다 — 새 타이머를 만들지 않고 일정표(`newsSyncJobs`)에
     '다시 그리기' 한 칸을 넣는다(타이머 하나 원칙). 자동 재시도 시각은 분 단위로만 적는다. */
  function newsBackoffHTML(noticeOpt) {
    var notice = noticeOpt || newsBackoffNotice();
    if (!notice) return "";
    var what = notice.kind === "watch" ? "작업함 확인" : "결과 다시 읽기";
    /* 연타·진행 중에는 버튼을 비활성으로 — 눌러도 요청이 나가지 않는다(가드가 한 번 더 막는다). */
    var blocked = newsRetryBlocked();
    var label = newsRetry.busy ? "재시도 중…" : (blocked ? "잠시 후 다시" : "⟳ 지금 다시");
    var text = newsRetry.busy ? what + " 다시 시도 중" : (function () {
      var when = new Date(notice.at).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      var mins = Math.max(1, Math.ceil(notice.inMs / 60000));
      return what + " 지연 · " + when + "에 자동 재시도 (약 " + mins + "분)";
    })();
    return '<span class="news-backoff-text">' + esc(text) + '</span>' +
      '<button type="button" class="news-backoff-retry" data-news-retry="1"' + (blocked ? " disabled" : "") +
      ' aria-label="지금 다시 시도">' + esc(label) + '</button>';
  }
  /* 수동 재시도 — 쿨다운을 지우고 지금 한 번 두드린다. 지연이 watch(작업함 확인)면 작업함도
     바로 한 번 읽는다(결과 재읽기만 읽고 작업함은 옛 채로 두지 않게). */
  function retryNewsNow() {
    if (newsRetryBlocked()) return false;
    var now = Date.now();
    var notice = newsBackoffNotice();
    newsRetry.at = now;
    newsRetry.busy = true;
    /* 진행 중에도 같은 종류(작업함/결과)의 안내를 이어 보여 준다 — 지연 일정은 지워지지만
       라벨이 '무엇을 다시 시도하는지'는 남아야 한다. */
    newsRetry.kind = notice && notice.kind ? notice.kind : "";
    /* 지우기 전에 지연 종류를 기억한다 — watch 지연이면 작업함을 실제로 한 번 읽는다. */
    var watchDelayed = (Number(newsWatchBackoff.retryAt) || 0) > now ||
      newsJobsOf("watch").some(function (job) { return job.at > now; });
    newsAnalysesFails = 0;
    newsAnalyses.retryAt = 0;
    newsWatchBackoff.fails = 0;
    newsWatchBackoff.retryAt = 0;
    newsDropJobs(["watch"]);
    armNewsSync();
    addLive("뉴스 동기화 수동 재시도", "task");
    var pending = [];
    if (watchDelayed || newsHasWaitingCancel()) {
      pending.push(new Promise(function (resolve) {
        loadTasks(function (ok, payload) { noteNewsPoll(ok, payload); resolve(); });
      }));
    }
    var read = loadNewsAnalyses(true);
    if (read && typeof read.then === "function") pending.push(read);
    var finish = function () {
      newsRetry.busy = false;
      newsRetry.at = Date.now();   /* 완료 시점부터 최소 간격을 센다 */
      armNewsRetryPaint();
      paintNewsAnalyses();
    };
    if (pending.length) Promise.all(pending).then(finish, finish);
    else window.setTimeout(finish, 0);
    paintNewsAnalyses();
    return true;
  }
  /* 최소 간격이 끝나는 순간 한 번만 다시 그린다 — 버튼이 `disabled` 인 채로 남지 않게.
     일정표 한 칸(`retry`)일 뿐이라 요청을 내지 않고, `runNewsSync` 가 그 칸을 처리한다. */
  function armNewsRetryPaint() {
    newsDropJobs(["retry"]);
    if (!newsRetry.at) return;
    /* 사람이 그리는 시점이 아니라 일정표 시각부터 250ms 를 여유 있게 넘겨 그린다 —
       일정표는 `at <= now + 250` 을 이미 지난 일로 보므로 조금 일찍 깨어도 잠긴 채 그리지 않는다. */
    newsArmJob("retry", newsRetry.at + NEWS_RETRY_MIN_MS + 400);
    armNewsSync();
  }
  /* 작업함 패널의 지연 안내 (Round 40) — watch 지연은 작업함을 보는 사람에게도 보여야 한다.
     뉴스 화면과 같은 안내·같은 [⟳ 지금 다시] 버튼을 쓰되, watch 종류만 그린다. */
  function paintTasksBackoff() {
    var el = document.getElementById("tasks-backoff");
    if (!el) return;
    var notice = newsBackoffNotice();
    var html = notice && notice.kind === "watch" ? newsBackoffHTML(notice) : "";
    setHTML(el, html);
    el.hidden = !html;
  }
  /* 접수 전 한 번 확인 — 연타·오조작으로 작업함에 행이 쌓이지 않게 한다.
     window.confirm 은 모바일에서 흐름을 끊어(앱 규칙) 모달로 묻고, [접수]를 눌렀을 때만 진행한다. */
  var newsConfirmState = { key: "", btn: null };
  function newsConfirmEls() {
    return {
      box: $("news-confirm"),
      text: $("news-confirm-text"),
      yes: $("news-confirm-yes"),
      no: $("news-confirm-no"),
      close: $("news-confirm-close")
    };
  }
  function openNewsConfirm(meta, btn) {
    var els = newsConfirmEls();
    if (!els.box || !els.text) return;
    newsConfirmState.key = meta.key;
    newsConfirmState.btn = btn || null;
    els.text.textContent = meta.label + " 뉴스 분석을 접수할까요?";
    els.box.hidden = false;
    els.box.classList.add("open");
    if (els.yes) els.yes.focus();
  }
  function closeNewsConfirm() {
    var els = newsConfirmEls();
    newsConfirmState.key = "";
    newsConfirmState.btn = null;
    if (!els.box) return;
    els.box.classList.remove("open");
    els.box.hidden = true;
  }
  function bindNewsConfirm() {
    var els = newsConfirmEls();
    if (!els.box || els.box.getAttribute("data-bound") === "1") return;
    els.box.setAttribute("data-bound", "1");
    if (els.yes) els.yes.addEventListener("click", function () {
      var key = newsConfirmState.key, btn = newsConfirmState.btn;
      closeNewsConfirm();
      if (key) requestNewsAnalysis(key, btn);
    });
    if (els.no) els.no.addEventListener("click", closeNewsConfirm);
    if (els.close) els.close.addEventListener("click", closeNewsConfirm);
    els.box.addEventListener("click", function (ev) {
      if (ev.target === els.box) closeNewsConfirm();   /* 바깥을 눌러도 닫는다 */
    });
  }

  /* 취소를 기다리는 뉴스 행이 있는가 — 정기 다시 읽기·경과 표시를 언제 멈출지 정한다. */
  function newsHasWaitingCancel() {
    for (var i = 0; i < NEWS_PERIODS.length; i++) {
      if (newsCancelWaiting(pendingNewsRequest(NEWS_PERIODS[i].key))) return true;
    }
    return false;
  }
  /* ── 뉴스 동기화 스케줄러 (Round 34 단일화) ─────────────────────────
     예전에는 뉴스 화면을 다시 읽는 타이머가 세 벌이었다.
       ① 취소 접수 뒤 다시 읽기 — 단계표 `NEWS_CANCEL_SYNC_STEPS`(지금은 없음)
       ② 분석 완료 뒤 결과 다시 읽기 — 단계표 `NEWS_RESULT_SYNC_STEPS`(지금은 없음)
       ③ 경과(분) 다시 그리기 — 30초 `setInterval`(지금은 없음)
     셋이 같은 화면을 건드려 한쪽이 다른 쪽 타이머를 지우거나 같은 순간에 같은 요청을 두 번
     보냈고, 단계를 하나 더 넣으려면 세 곳을 고쳐야 했다. 지금은 **일정표 하나**
     (`NEWS_SYNC_STEPS`)에 할 일을 적고, 타이머 하나가 가장 이른 일정을 처리한다.
     경과 다시 그리기도 별도 interval 이 아니라 같은 일정표에 `tick` 으로 들어간다. */
  var NEWS_SYNC_STEPS = {
    tasks: [1500, 5000, 30000, 90000, 180000, 300000],   /* 취소 접수 → 시트 전이 따라잡기 */
    request: [6000],                                     /* 접수 직후 → 새 행이 목록에 올라오는지 */
    result: [4000, 15000, 45000, 120000, 300000]         /* 분석 완료 → 결과 파일 도착 확인 */
  };
  var NEWS_SYNC_TICK_MS = 30000;   /* 경과(분)·배지 다시 그리기 간격 */
  var newsSyncTimer = 0;           /* 다음 일정 **하나**만 든다 */
  /* 뉴스 동기화 일정표 — 종류별로 '무엇을 하는가'를 표 하나에 적는다(Round 42).
     예전에는 runNewsSync·rearmNewsSync·noteNewsPoll 이 종류 문자열을 각자 해석해,
     새 종류를 넣을 때 세 곳을 같이 고쳐야 했다.
       tasks   — 작업함을 다시 읽는다
       request — 사용자가 방금 접수한 요청: 대기 취소가 없어도 강제로 읽는다
       watch   — 단계표가 끝난 뒤의 감시: 작업함만 다시 읽는다
       result  — 기간별 분석 결과를 다시 읽는다
       tick    — 요청 없이 경과(분)만 다시 그린다
       retry   — 재시도 가드가 풀린 순간 버튼을 연다(요청 없음) */
  var NEWS_JOB_TABLE = {
    tasks: { tasks: true, paint: true },
    request: { tasks: true, force: true, paint: true },
    watch: { tasks: true },
    result: { result: true },
    tick: { paint: true },
    retry: { paint: true }
  };
  function newsJobSpec(kind) { return NEWS_JOB_TABLE[kind] || {}; }
  function newsJobsOf(kind) {
    return newsSyncJobs.filter(function (job) { return job.kind === kind; });
  }
  function newsDropJobs(kinds) {
    var drop = {};
    kinds.forEach(function (k) { drop[k] = true; });
    newsSyncJobs = newsSyncJobs.filter(function (job) { return !drop[job.kind]; });
    return newsSyncJobs;
  }
  function newsArmJob(kind, at) { newsSyncJobs.push({ kind: kind, at: at }); return newsSyncJobs; }
  var newsSyncJobs = [];           /* { kind: NEWS_JOB_TABLE 의 키, at: epoch ms } */


  /* ── 폴링 백오프 공용 규칙 (Round 37 → 39 공용화) ─────────────────
     300초 단계표가 끝난 뒤의 `watch` 는 기다리는 일이 끝날 때까지 30초마다 작업함을 읽고,
     결과 재읽기(`loadNewsAnalyses`)도 실패하면 물러난다. Round 38 까지 두 곳이 실패 횟수·
     간격 계산을 각자 복사해 두어, 한쪽만 고치면 다른 쪽이 30초 고정으로 남았다. 지금은
     규칙 두 함수(`nextBackoffFails`·`backoffDelay`)가 정하고, 각자는 자기 실패 수와 다음
     시각만 든다. 429(쿼터·프록시 제한)는 한 번에 8배(실패 3회분)로, 그 밖의 실패는 2배씩
     늘려 최대 10분까지 물러나고, 성공하면 기본 30초로 돌아온다. */
  var NEWS_WATCH_BASE_MS = 30000;
  var NEWS_WATCH_MAX_MS = 10 * 60 * 1000;
  /* 실패 수 상한 5 → 2^5 = 32배(최대 16분)지만 아래에서 10분으로 잘린다. */
  function nextBackoffFails(fails, status) {
    var next = Math.min((Number(fails) || 0) + 1, 5);
    return Number(status) === 429 ? Math.max(next, 3) : next;
  }
  function backoffDelay(fails, base, max) {
    return Math.min(max, base * Math.pow(2, Math.min(Math.max(Number(fails) || 0, 0), 5)));
  }

  var newsWatchBackoff = { fails: 0, retryAt: 0 };   /* 작업함 폴링(watch) */
  function newsWatchDelay() { return backoffDelay(newsWatchBackoff.fails, NEWS_WATCH_BASE_MS, NEWS_WATCH_MAX_MS); }
  function noteNewsPoll(ok, reason) {
    if (ok) { newsWatchBackoff.fails = 0; newsWatchBackoff.retryAt = 0; return 0; }
    newsWatchBackoff.fails = nextBackoffFails(newsWatchBackoff.fails, reason === "throttled" ? 429 : 0);
    var delay = newsWatchDelay(), now = Date.now();
    newsWatchBackoff.retryAt = now + delay;
    newsJobsOf("watch").forEach(function (job) {
      if (job.at < now + delay) job.at = now + delay;
    });
    armNewsSync();
    if (newsWatchBackoff.fails === 3) addLive("뉴스 동기화 지연 · 폴링 간격을 늘려 다시 시도합니다", "warn");
    return delay;
  }

  /* 분석이 끝난 기간 — 결과 파일이 아직 안 올라왔을 수 있어 잠시 '결과 확인 중'으로 보여 주고,
     몇 차례 더 읽는다. 예전에는 ⟳ 새로고침을 직접 눌러야만 결과가 보였고, 그 전에는
     '아직 이 기간 분석이 없습니다'라는 잘못된 안내가 떴다. */
  var newsAwaiting = {};
  var NEWS_RESULT_WAIT_MS = 10 * 60 * 1000;
  /* 결과 확인 대기 영속화 (Round 36) — 예전에는 메모리 전용이라 '분석 완료 · 결과 확인 중'에서
     새로고침하면 자동 재읽기가 사라지고 수동 새로고침만 남았다. 저장소에도 남겨 부팅 때
     되살리고, 잠금 해제 뒤 `rearmNewsSync()` 가 결과 단계표를 다시 건다. */
  var NEWS_AWAITING_KEY = "jabis-office-news-awaiting-v1";
  var newsAwaiting = {};
  var newsAwaitingMemory = persistedMemory(NEWS_AWAITING_KEY, { ttlMs: NEWS_RESULT_WAIT_MS, store: newsAwaiting });
  /* 이 세션에서 지운 기간 — `saveNewsAwaiting([기간])` 이 병합에 drop 으로 넘긴다. */
  function saveNewsAwaiting(drop) { newsAwaitingMemory.save(drop); }
  function loadNewsAwaiting() { newsAwaitingMemory.load(); }
  loadNewsAwaiting();

  function newsAwaitingResult(key) { return newsAwaitingMemory.at(key); }
  /* 가장 이른 일정으로 타이머 하나만 다시 건다 — 일정이 없으면 타이머도 없다. */
  function armNewsSync() {
    var next = 0;
    newsSyncJobs.forEach(function (job) { if (!next || job.at < next) next = job.at; });
    if (newsSyncTimer) { window.clearTimeout(newsSyncTimer); newsSyncTimer = 0; }
    if (!next) return;
    newsSyncTimer = window.setTimeout(runNewsSync, Math.max(0, next - Date.now()));
  }
  /* 같은 종류의 옛 일정은 버리고 새 단계표로 다시 건다 — 두 요청이 겹쳐도 한 벌만 남는다. */
  function newsScheduleSync(kind) {
    var steps = NEWS_SYNC_STEPS[kind] || [];
    if (!steps.length) return;
    var now = Date.now();
    newsDropJobs([kind]);
    steps.forEach(function (ms) { newsArmJob(kind, now + ms); });
    armNewsSync();
  }
  /* 지금 할 일정을 모두 처리하고, 취소를 기다리는 동안에는 경과 다시 그리기를 다시 넣는다. */
  function runNewsSync() {
    newsSyncTimer = 0;
    var now = Date.now();
    var due = newsSyncJobs.filter(function (job) { return job.at <= now + 250; });
    if (!due.length) { armNewsSync(); return; }
    if (!isUnlocked()) { newsSyncJobs = []; return; }   /* 잠금 중에는 아무 요청도 보내지 않는다 */
    newsSyncJobs = newsSyncJobs.filter(function (job) { return job.at > now + 250; });
    /* 이번에 처리할 종류를 표에서 한 번에 접는다 — 종류별 해석은 NEWS_JOB_TABLE 한 곳에만 있다. */
    var wantTasks = false, forceTasks = false, wantResult = false;
    due.forEach(function (job) {
      var spec = newsJobSpec(job.kind);
      if (spec.tasks) wantTasks = true;
      if (spec.force) forceTasks = true;
      if (spec.result) wantResult = true;
    });
    var waitingCancel = newsHasWaitingCancel();   /* 한 번만 센다 — 두 번 세면 화면 상태가 갈릴 수 있다 */
    if (wantResult) loadNewsAnalyses(true);
    if (wantTasks && (forceTasks || waitingCancel)) loadTasks(function (ok, payload) { noteNewsPoll(ok, payload); paintNewsAnalyses(); });
    else paintNewsAnalyses();
    /* 경과(분)를 계속 다시 그려야 하는 동안만 다음 일정을 **하나만** 넣는다 —
       예전 tasks 단계와 tick 이 겹쳐 두 벌이 쌓이면 같은 30초에 두 번 그렸다.
       단계표(마지막 300초)가 다 돈 뒤에는 tick 대신 `watch` 를 걸어 30초마다 작업함도 다시
       읽는다 — 5분 주기 워커의 전이가 300초 단계 직후에 와도 다음 30초 안에 반영된다.
       watch 간격은 폴링 실패(429·네트워크)에 따라 늘어난다(`newsWatchDelay`). */
    newsDropJobs(["tick", "watch"]);
    if (waitingCancel) {
      var stepsLeft = newsSyncJobs.some(function (job) { return newsJobSpec(job.kind).tasks; });
      newsArmJob(stepsLeft ? "tick" : "watch", now + (stepsLeft ? NEWS_SYNC_TICK_MS : newsWatchDelay()));
    }
    armNewsSync();
  }
  /* 잠금·오프라인으로 멈춘 뉴스 일정을 되살린다 — 잠금 해제(unlock)·네트워크 복구(online)·
     탭 복귀 때 부른다. `runNewsSync()` 는 잠금 중에 요청을 보내지 않으려고 예약을 비우는데,
     예전에는 그 뒤로 아무도 다시 걸지 않아 취소를 기다리던 카드가 영원히 '취소 접수 · 반영 대기'에
     멈췄다(새로고침 전까지). 지금은 화면이 아직 기다리는 일(취소 접수·결과 확인)에서만 지금
     시각 기준으로 일정을 다시 만든다 — 기다리는 일이 없으면 아무 요청도 만들지 않는다. */
  function rearmNewsSync(opts) {
    if (!isUnlocked()) return;
    /* 네트워크 복구·잠금 해제·탭 복귀는 폴링 실패를 씻을 기회다 — 기본 30초 간격으로 돌아간다.
       다만 부팅 직후(`loadTasks` 가 돌아온 뒤)의 재무장은 '회복'이 아니다 — 그 순간 진행 중인
       429 백오프를 씻으면 화면이 안내를 지우고 곷바로 다시 두드린다. 그래서 `resetBackoff: false`
       로 부를 수 있게 둔다(Round 39). */
    if (!opts || opts.resetBackoff !== false) {
      newsWatchBackoff.fails = 0;
      newsWatchBackoff.retryAt = 0;
      newsAnalysesFails = 0;
      newsAnalyses.retryAt = 0;
    }
    var awaiting = false;
    Object.keys(newsAwaiting).forEach(function (key) { if (newsAwaitingResult(key)) awaiting = true; });
    var waitingCancel = newsHasWaitingCancel();
    if (awaiting) newsScheduleSync("result");
    if (waitingCancel) {
      newsScheduleSync("tasks");
      /* 경과(분) 다시 그리기 tick 도 한 번 걸어 둔다 — 단계표가 다 돈 뒤에도 기다리는 동안 계속된다. */
      newsDropJobs(["tick"]);
      newsArmJob("tick", Date.now());
    }
    armNewsSync();
  }
  function scheduleNewsResultSync(periods) {
    (periods || []).forEach(function (key) {
      if (key && newsPeriodMeta(key)) newsAwaitingMemory.remember(key);   /* 다시 기다리는 기간 — 지운 기록도 푼다 */
    });
    if (!periods || !periods.length) return;
    saveNewsAwaiting();
    newsScheduleSync("result");
    if (document.getElementById("news-period-list")) paintNewsAnalyses();
  }
  /* 취소 접수 뒤 화면 따라잡기 — 5분 워커가 반영하는 순간을 한 번만 확인하고 끝내면
     화면이 '취소 요청됨'에 멈춰 취소가 안 된 줄 안다. 몇 차례 다시 읽고,
     그동안 30초마다 경과(분)를 다시 그려 '지금도 기다리는 중'임을 보여 준다. */


  /* 접수 취소 — 작업함 취소와 같은 `[서브봇] TASK_CANCEL #<Id>` 규격을 그대로 쓴다. */
  function cancelNewsAnalysis(id, key, btn, period) {
    /* 이미 시작됐거나 워커가 중단 불가로 답한 행 — TASK_CANCEL 행을 또 만들지 않는다.
       (버튼을 숨겨도 옛 화면·연타로 들어올 수 있어 한 번 더 막는다.) */
    if (cancelBlocked(findTaskRow(key))) {
      pushToast("이미 시작된 뉴스 분석은 중단할 수 없어요 · 끝나면 결과가 표시됩니다");
      paintNewsAnalyses();
      return;
    }
    cancelTask(id, key, btn);
    /* 취소를 접수했으면 그 기간의 '접수 중' 기억은 더 이상 유효하지 않다 —
       행이 아직 pending 이라 같은 기간 재접수는 계속 막히고, 안내만 '취소 대기'로 바뀐다. */
    if (period) { delete newsRequested[period]; delete newsCancelled[period]; }
    newsScheduleSync("tasks");
  }

  /* 기간 분석 요청 — 작업함 `Room=news-analysis` 행을 만든다(자동 발신·결제 없음). */
  function requestNewsAnalysis(key, btn) {
    var p = newsPeriodMeta(key);
    if (!p) return;
    var waiting = pendingNewsRequest(p.key);
    if (waiting) {
      /* 취소를 접수한 행이 아직 시트에 남아 있으면 바로 재접수하지 않는다 — 같은 기간 분석이
         두 번 돌고 행이 두 개 생긴다. 취소가 반영된 뒤에만 다시 요청하게 안내한다. */
      pushToast(cancelBlocked(waiting)
        ? "이미 " + p.label + " 분석이 진행 중이에요 · 시작된 분석은 중단할 수 없고, 끝나면 결과가 표시됩니다"
        : newsCancelWaiting(waiting)
          ? "취소 처리 중이에요 · " + p.label + " 요청 #" + waiting.Id + " 취소가 반영되면 다시 접수할 수 있습니다"
          : "이미 " + p.label + " 분석을 요청했어요 · 결과를 기다리는 중입니다");
      return;
    }
    var endBusy = beginBusyButton(btn, "접수 중…", btn ? btn.textContent : "");
    postTask(newsAnalysisTaskText(p.key), "news-analysis", function (ok, payload) {
      endBusy();
      if (!ok) {
        pushToast(String(payload) === "duplicate" || String(payload) === "timeout"
          ? "📰 " + taskSendFailureText(payload, "뉴스 분석 요청을 넣지 못했어요 ·")
          : "뉴스 분석 요청을 넣지 못했어요 · 연결을 확인해 주세요" + (payload && payload.error === "unauthorized" ? " (인증)" : ""));
        return;
      }
      newsRequested[p.key] = Date.now();
      delete newsAwaiting[p.key];
      saveNewsAwaiting([p.key]);
      pushToast("📰 " + p.label + " 뉴스 분석을 접수했어요 · 자비스가 분석을 마치면 이 화면에 표시됩니다");
      addLive("뉴스 기간 분석 접수 · " + p.label, "task");
      loadTasks();
      paintNewsAnalyses();
      /* 접수 직후 목록이 한 번에 안 올 수도 있다 — 같은 일정표의 6초 뒤 단계로 따라잡는다. */
      newsScheduleSync("request");
    });
  }


  function newsRecent(days){
    /* '최근 N일'은 **한국 날짜** 기준 — 기기 달력으로 자르면 UTC 기기에서 하루가 어긋난다(Round 74). */
    var end=kstDayStart(1),start=kstDayStart(-(days-1));
    return newsRows.filter(function(x){var t=newsDateValue(x.date);return !!t&&t>=start&&t<end;}).sort(function(a,b){return newsDateValue(b.date)-newsDateValue(a.date);}).slice(0,100);
  }
  function newsContextForQuestion(q){q=String(q||"");if(!/(뉴스|시사|증시|주가|시장|경제|금리|환율|반도체|AI|인공지능|기업|산업|실적|하이닉스|삼성전자|나스닥|코스피|코스닥|전망|이슈|최근|요즘)/i.test(q))return "";
    var tokens=q.toLowerCase().match(/[가-힣a-z0-9]{2,}/g)||[],ranked=newsRows.map(function(x){var h=[x.title,x.summary,x.changed,x.why,x.check,x.category].join(" ").toLowerCase();return{x:x,s:tokens.reduce(function(n,t){return n+(h.indexOf(t)>=0?1:0);},0)};}).filter(function(z){return z.s>0;}).sort(function(a,b){return b.s-a.s||newsDateValue(b.x.date)-newsDateValue(a.x.date);});
    var rows=(ranked.length?ranked.slice(0,10).map(function(z){return z.x;}):newsRecent(7).slice(0,8));if(!rows.length)return "";
    return "\n\n[피클오피스 뉴스브리핑 참고자료]\n"+rows.map(function(x,i){return(i+1)+". ["+(x.date||"날짜 미상")+" · "+(x.category||"기타")+" · "+(x.importance||"중요도 미기재")+"] "+x.title+(x.summary?"\n요약: "+x.summary:"")+(x.changed?"\n변화: "+x.changed:"")+(x.why?"\n의미: "+x.why:"")+(x.check?"\n확인: "+x.check:"")+(x.url?"\n원문: "+x.url:"");}).join("\n")+"\n관련된 내용만 근거로 사용하고 시트 자료와 일반 지식을 구분하세요. 없는 사실·수치·인과관계는 만들지 말고 날짜와 불확실성을 밝혀주세요.";}





  /* 📱 폰 피클 활동 내역 — 본폰이 status.enc.json 을 갱신한 뒤 누르면 다시 복호화해 읽는다. */
  var pickleActsRefresh = $("dash-pickle-acts-refresh");
  if (pickleActsRefresh) pickleActsRefresh.addEventListener("click", function () {
    if (!isUnlocked()) { pushToast("로그인 후 새로고침할 수 있습니다."); return; }
    var endBusy = beginBusyButton(pickleActsRefresh, "…", "⟳");
    loadStatus(getPass()).then(function (d) {
      if (d) { paintDashboard(); pushToast("📱 폰 피클 활동을 새로 불러왔습니다"); }
      else { reportStatusLoad(true); pushToast(statusReasonText(statusLoad.reason)); }
    }).finally(endBusy);
  });

  var dashRefreshButton = $("dash-refresh-btn");
  if (dashRefreshButton) {
    dashRefreshButton.addEventListener("click", function () {
      if (!isUnlocked()) {
        pushToast("로그인 후 새로고침할 수 있습니다.");
        return;
      }
      var endDashBusy = beginBusyButton(dashRefreshButton, "갱신 중…", "⟳ 새로고침");
      pushToast("대시보드를 새로 불러오는 중…");
      /* 실제 결과를 모아서 알린다 — 현황/작업함이 실패해도 "갱신했습니다"라고 하면
         화면의 옛 KPI·건수를 방금 받은 값으로 오해한다(수동 새로고침 경계). */
      var statusOk = false, tasksOk = false;
      Promise.all([
        loadStatus(getPass()).then(function (d) {
          statusOk = !!d && statusLoad.mode === "live";
          paintData();
          reportStatusLoad(true);
        }),
        new Promise(function (resolve) {
          /* 같은 순간 다른 읽기가 먼저 시작돼 이 요청이 밀리면 'stale' 로 돌아온다.
             그때는 그 응답이 화면을 채우므로 실패로 세지 않는다. */
          loadTasks(function (ok, payload) { tasksOk = !!ok || payload === "stale"; resolve(); });
        })
      ]).then(function () {
        if (typeof loadNews === "function") loadNews(true);
        if (statusOk && tasksOk) {
          pushToast("대시보드 · 작업함을 갱신했습니다.");
        } else {
          var missing = [];
          if (!statusOk) missing.push("현황");
          if (!tasksOk) missing.push("작업함");
          /* KPI·건수는 실패해도 지우지 않고 그대로 두므로 마지막 값 보장을 붙인다. */
          reportPartialFailure("대시보드 새로고침", missing, { staleText: "화면은 마지막 값입니다" });
        }
        blip(720, 0.07);
      }).catch(function () {
        /* 끊긴 회선이면 '일부 항목'이 아니라 원인을 말한다 — 연결되면 online 핸들러가 다시 받는다. */
        pushToast(isOffline() ? "오프라인입니다 · 인터넷이 연결되면 다시 시도해 주세요" : "일부 항목을 새로고침하지 못했습니다.");
      }).finally(function () {
        endDashBusy();
      });
    });
  }

  /* ===================== gc165 — 오늘 뷰 + 카드 접기/순서 =====================
     첫 화면이 길어 자주 보는 카드만 위에 두고 나머지는 접어둘 수 있게 한다.
     · 접기/펼치기 + 위/아래 이동 버튼은 JS가 각 카드 머리에 붙인다(index.html은 건드리지 않는다).
       카드 전체 클릭 핸들러는 버튼에서 온 클릭을 이미 건너뛰므로(1923행 근처) 같이 열리지 않는다.
     · 접힘·순서는 localStorage에 저장해 새로고침 뒤에도 유지한다.
     · 순서는 `.dash-grid` 안에서만 바꾼다 — 그리드 밖 카드(쌀먹)는 전체 너비 자리라
       그리드로 옮기면 레이아웃이 깨진다. 쌀먹·오늘 카드는 접기만 된다.
     · 오늘 뷰는 KST 오늘 날짜(`kstToday`)로 경품 마감·할 일 기한·일정을 모아 보여 준다. */
  var DASH_CARD_ORDER_KEY = "jabis-office-dash-order-v1";
  var DASH_CARD_COLLAPSED_KEY = "jabis-office-dash-collapsed-v1";
  var DASH_GRID_CARD_IDS = ["dash-calendar", "dash-tasks", "dash-pickle-acts", "dash-obsidian-inbox",
    "dash-routines", "dash-events", "dash-prize-events", "dash-render-chat", "dash-briefings"];
  var DASH_COLLAPSIBLE_CARD_IDS = DASH_GRID_CARD_IDS.concat(["dash-ssalmeok", "dash-today"]);
  var todayCalEvents = [];   /* paintDashboard가 받은 캘린더 일정 — 오늘 뷰가 다시 읽는다 */

  function dashPrefsRead(key) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (e) { return null; }
  }
  function dashPrefsWrite(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* 저장 실패해도 화면은 그대로 */ }
  }

  /* 저장된 순서 — 모르는 id·빠진 카드는 버리고, 저장에 없던 새 카드는 맨 뒤에 둔다. */
  function dashCardOrder() {
    var saved = dashPrefsRead(DASH_CARD_ORDER_KEY);
    var order = [];
    if (Array.isArray(saved)) {
      saved.forEach(function (id) {
        if (DASH_GRID_CARD_IDS.indexOf(id) >= 0 && order.indexOf(id) < 0) order.push(id);
      });
    }
    DASH_GRID_CARD_IDS.forEach(function (id) { if (order.indexOf(id) < 0) order.push(id); });
    return order;
  }
  function applyDashCardOrder() {
    var grid = document.querySelector(".dash-grid");
    if (!grid) return;
    dashCardOrder().forEach(function (id) {
      var card = document.getElementById(id);
      if (card && card.parentNode === grid) grid.appendChild(card);
    });
  }
  function moveDashCard(id, dir) {
    var grid = document.querySelector(".dash-grid");
    var card = document.getElementById(id);
    if (!grid || !card || card.parentNode !== grid) return;
    var order = dashCardOrder();
    var at = order.indexOf(id), to = at + dir;
    if (at < 0 || to < 0 || to >= order.length) return;
    order.splice(at, 1);
    order.splice(to, 0, id);
    dashPrefsWrite(DASH_CARD_ORDER_KEY, order);
    applyDashCardOrder();
    syncDashCardTools();
  }

  function dashCollapsedSet() {
    var saved = dashPrefsRead(DASH_CARD_COLLAPSED_KEY);
    var out = {};
    if (saved && typeof saved === "object") {
      Object.keys(saved).forEach(function (id) { if (saved[id]) out[id] = true; });
    }
    return out;
  }
  function applyDashCardCollapsed() {
    var collapsed = dashCollapsedSet();
    DASH_COLLAPSIBLE_CARD_IDS.forEach(function (id) {
      var card = document.getElementById(id);
      if (card) card.classList.toggle("is-collapsed", !!collapsed[id]);
    });
    syncDashCardTools();
  }
  function toggleDashCard(id) {
    var card = document.getElementById(id);
    if (!card) return;
    var collapsed = dashCollapsedSet();
    if (collapsed[id]) delete collapsed[id]; else collapsed[id] = true;
    dashPrefsWrite(DASH_CARD_COLLAPSED_KEY, collapsed);
    applyDashCardCollapsed();
  }

  /* 머리 버튼 문구·맨 위/맨 아래 비활성화 — 순서·접힘이 바뀔 때마다 맞춘다. */
  function syncDashCardTools() {
    var collapsed = dashCollapsedSet();
    var order = dashCardOrder();
    DASH_COLLAPSIBLE_CARD_IDS.forEach(function (id) {
      var card = document.getElementById(id);
      if (!card) return;
      var toggle = card.querySelector('[data-dash-toggle="' + id + '"]');
      if (toggle) {
        var isCol = !!collapsed[id];
        toggle.textContent = isCol ? "▸ 펼치기" : "▾ 접기";
        toggle.setAttribute("aria-expanded", isCol ? "false" : "true");
        toggle.title = isCol ? "카드 펼치기" : "카드 접기";
      }
      var at = order.indexOf(id);
      var up = card.querySelector('[data-dash-move="' + id + '"][data-dash-dir="-1"]');
      var down = card.querySelector('[data-dash-move="' + id + '"][data-dash-dir="1"]');
      if (up) up.disabled = at <= 0;
      if (down) down.disabled = at < 0 || at >= order.length - 1;
    });
  }

  /* 머리 오른쪽 도구 — DOM API로만 붙인다(HTML 문자열을 만들지 않는다).
     속성 이름은 리터럴로만 적는다 — 동적 키(setAttribute(key, …))는 XSS 검사기가
     어떤 속성인지 알 수 없어 위반으로 본다. */
  function dashCardToolButton(label, attrs) {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "dash-card-tool";
    btn.textContent = label;
    if (attrs.move) btn.setAttribute("data-dash-move", attrs.move);
    if (attrs.dir) btn.setAttribute("data-dash-dir", attrs.dir);
    if (attrs.toggle) btn.setAttribute("data-dash-toggle", attrs.toggle);
    if (attrs.label) btn.setAttribute("aria-label", attrs.label);
    if (attrs.title) btn.setAttribute("title", attrs.title);
    return btn;
  }
  function buildDashCardTools() {
    DASH_COLLAPSIBLE_CARD_IDS.forEach(function (id) {
      var card = document.getElementById(id);
      if (!card) return;
      var head = card.querySelector(".dash-card-head");
      if (!head || head.querySelector(".dash-card-tools")) return;
      var tools = document.createElement("div");
      tools.className = "dash-card-tools";
      if (DASH_GRID_CARD_IDS.indexOf(id) >= 0) {
        tools.appendChild(dashCardToolButton("↑", { move: id, dir: "-1", label: "카드 위로 이동", title: "위로 이동" }));
        tools.appendChild(dashCardToolButton("↓", { move: id, dir: "1", label: "카드 아래로 이동", title: "아래로 이동" }));
      }
      tools.appendChild(dashCardToolButton("▾ 접기", { toggle: id, label: "카드 접기·펼치기" }));
      head.appendChild(tools);
    });
    /* 그리드 안 버튼은 그리드 위임 한 번으로 받는다. 그리드 밖 카드(쌀먹·오늘)는 각자 묶는다. */
    var grid = document.querySelector(".dash-grid");
    if (grid && !grid.getAttribute("data-dash-tools-bound")) {
      grid.setAttribute("data-dash-tools-bound", "1");
      grid.addEventListener("click", function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest("[data-dash-move],[data-dash-toggle]") : null;
        if (!btn) return;
        if (btn.getAttribute("data-dash-move")) moveDashCard(btn.getAttribute("data-dash-move"), Number(btn.getAttribute("data-dash-dir")) || 0);
        else if (btn.getAttribute("data-dash-toggle")) toggleDashCard(btn.getAttribute("data-dash-toggle"));
      });
    }
    ["dash-ssalmeok", "dash-today"].forEach(function (id) {
      var card = document.getElementById(id);
      if (!card || card.getAttribute("data-dash-tools-bound")) return;
      card.setAttribute("data-dash-tools-bound", "1");
      card.addEventListener("click", function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest("[data-dash-toggle]") : null;
        if (btn) toggleDashCard(btn.getAttribute("data-dash-toggle"));
      });
    });
  }

  /* 할 일 기한 — 서버는 "MM-DD"(예: 12-10)로 내려 준다(테스트 픽스처와 같다).
     "YYYY-MM-DD"·"오늘" 표기도 오늘로 본다. 그 밖은 날짜를 알 수 없어 제외한다. */
  function todayTaskDue(due) {
    var s = String(due == null ? "" : due).trim();
    if (!s) return false;
    if (s === "오늘") return true;
    var today = kstToday();
    if (s === today) return true;
    var md = /^(\d{1,2})-(\d{1,2})$/.exec(s);
    if (md) return pad2(Number(md[1])) + "-" + pad2(Number(md[2])) === today.slice(5);
    return false;
  }

  /* 오늘 마감인 경품 — 시트 Events(오공·우현) + 릴레이 등록분. 보관됨은 보드에서 숨긴다. */
  function todayPrizeItems() {
    var today = kstToday();
    var out = [];
    evSort(evState.items || []).forEach(function (item) {
      if (!item || evDueDate(item.deadline) !== today) return;
      out.push({
        title: item.event, card: "dash-events",
        meta: evOwnerOf(item) + (item.status ? " · " + evStatusOf(item) : ""),
        ext: safeUrl(item.link), extLabel: "응모 링크 ↗"
      });
    });
    (prizeEvents.items || []).forEach(function (item) {
      if (!item || item.archived || evDueDate(item.deadline) !== today) return;
      out.push({
        title: item.title, card: "dash-prize-events",
        meta: ["릴레이 등록", item.organizer || "", item.category || ""].filter(function (x) { return x; }).join(" · "),
        ext: safeUrl(item.source_url), extLabel: "출처 ↗"
      });
    });
    return out;
  }
  function todayTaskItems() {
    return visibleOpenRows(openTaskRows).filter(function (row) {
      return row && todayTaskDue(row.due);
    }).map(function (row) {
      return {
        title: row.title, card: "dash-tasks",
        meta: [row.status || "", row.note || ""].filter(function (x) { return x; }).join(" · "),
        ext: "", extLabel: ""
      };
    });
  }
  function todayCalItems() {
    var today = kstToday();
    return (todayCalEvents || []).filter(function (ev) {
      return ev && String(ev.date || "") === today;
    }).map(function (ev) {
      var label = ev.source === "google" ? "구글" : ev.source === "holiday" ? "공휴일" : "네이버";
      return {
        title: (ev.time && ev.time !== "종일" ? ev.time + " " : "") + (ev.title || ""),
        card: "dash-calendar",
        meta: label + (ev.note ? " · " + ev.note : ""),
        ext: "", extLabel: ""
      };
    });
  }

  function todayGroupHTML(icon, label, cardId, items, emptyText) {
    var head = '<h3><span>' + esc(icon) + " " + esc(label) + (items.length ? " · " + esc(items.length) + "건" : "") + '</span>' +
      '<a class="today-more" href="#' + esc(cardId) + '">전체 보기 →</a></h3>';
    if (!items.length) return '<section class="today-group">' + head + '<p class="today-empty">' + esc(emptyText) + '</p></section>';
    var rows = items.map(function (it) {
      /* 내부 앵커는 "#id" 리터럴 + esc(card) 로 만든다 — 데이터 href를 그대로 쓰면
         javascript: 스킴이 들어갈 수 있어 XSS 검사가 safeUrl을 요구한다. 외부 링크는
         만들 때 이미 safeUrl을 거쳤고 여기서 한 번 더 감싼다. */
      return '<li><a class="today-link" href="#' + esc(it.card) + '">' + esc(it.title || "—") + '</a>' +
        (it.meta ? '<span class="today-meta">' + esc(it.meta) + '</span>' : "") +
        (it.ext ? '<a class="today-ext" href="' + esc(safeUrl(it.ext)) + '" target="_blank" rel="noopener noreferrer">' + esc(it.extLabel || "링크 ↗") + '</a>' : "") + '</li>';
    }).join("");
    return '<section class="today-group">' + head + '<ul class="today-list">' + rows + '</ul></section>';
  }

  function paintToday() {
    var body = document.getElementById("dash-today-body");
    if (!body) return;
    var k = kst();
    var prizes = todayPrizeItems();
    var tasks = todayTaskItems();
    var cals = todayCalItems();
    setHTML(body,
      todayGroupHTML("🎁", "오늘 마감인 경품", "dash-events", prizes, "오늘 마감인 경품이 없어요") +
      todayGroupHTML("✅", "오늘 할 일", "dash-tasks", tasks, "오늘 할 일은 없어요") +
      todayGroupHTML("📅", "오늘 일정", "dash-calendar", cals, "오늘 일정이 없어요"));
    dashText("dash-today-tag", k.m + "월 " + k.d + "일 (" + k.wd + ") · 마감 " + prizes.length + " · 할 일 " + tasks.length + " · 일정 " + cals.length);
  }

  /* 첫 화면 진입 시 저장된 카드 순서·접힘을 바로 적용한다.
     오늘 뷰는 데이터가 도착하면 paintDashboard·paintEvents·paintPrizeEvents가 그린다 —
     여기서 그리면 로딩 중에 "없어요"가 먼저 깜빡인다. */
  (function initDashCards() {
    buildDashCardTools();
    applyDashCardOrder();
    applyDashCardCollapsed();
  })();

  function paintDashboard() {
    var dash = (data && data.dashboard) || null;
    var tasks = (dash && Array.isArray(dash.openTasks)) ? dash.openTasks : [];
    var routines = (dash && Array.isArray(dash.routines)) ? dash.routines : [];
    /* 정기 자동화는 비공개 볼트 스냅샷(실행 이력·다음 예정)이 있으면 그것을 쓴다. */
    var routineRows = autos.loaded && autos.rows.length ? autos.rows : routines;

    var dashUpdated = (dash && dash.updatedAt) || (data && data.generatedAt ? String(data.generatedAt).slice(0, 16).replace("T", " ") : "");
    dashText("dash-updated", !data
      ? "현황 자료를 기다리는 중입니다"
      : (dashUpdated ? "현황 기준 " + dashUpdated : "현황 기준 시각 없음"));

    /* 📓 옵시디언 퀵 메모 — 본폰이 status.enc.json 에 함께 실어 보낸 값이 있으면 바로 쓴다. */
    applyStatusObsidianInbox(dash);

    /* KPI 1 — 열린 일 (사용자 메모 + 숨기지 않은 상태 항목) */
    openTaskRows = tasks;
    paintOpenCount();

    /* KPI 2 — 정기 자동화 */
    var onCount = routineRows.filter(function (r) { return r && r.state !== "paused" && r.state !== "off"; }).length;
    dashText("dash-routine-count", routineRows.length ? "가동 " + onCount + "건" : "—");
    dashText("dash-routine-sub", routineRows.length
      ? "정지 " + (routineRows.length - onCount) + "건 · 전체 " + routineRows.length + "건"
      : "자동화 없음");

    /* 열린 일 · 정기 자동화 · 캘린더 */
    var cal = (dash && dash.calendar) || {};
    var calEvents = Array.isArray(cal.events) ? cal.events : [];
    todayCalEvents = calEvents;   /* gc165 — 오늘 뷰가 오늘 일정을 읽는다 */
    var calBox = document.getElementById("dash-cal-list");
    if (calBox) {
      setHTML(calBox, "");
      if (!calEvents.length) {
        setHTML(calBox, '<li class="dash-empty">연동된 일정이 없습니다</li>');
      } else {
        calEvents.slice(0, 12).forEach(function (ev) {
          var li = document.createElement("li");
          var src = ev.source || "naver";
          var tone = src === "google" ? "ok" : src === "holiday" ? "warn" : "";
          var label = src === "google" ? "구글" : src === "holiday" ? "공휴일" : "네이버";
          setHTML(li, '<span class="dash-badge ' + tone + '">' + esc(label) + '</span>' +
            '<span class="dash-todo-title">' + esc((ev.date ? ev.date.slice(5) + " " : "") + (ev.time && ev.time !== "종일" ? ev.time + " " : "") + (ev.title || "")) + '</span>' +
            (ev.note ? '<span class="dash-due">' + esc(ev.note) + '</span>' : ""));
          calBox.appendChild(li);
        });
      }
    }
    dashText("dash-cal-tag", calEvents.length ? calEvents.length + "건" : "—");
    dashText("dash-cal-note", cal.updatedAt ? ("네이버·구글 캘린더 연동 · 기준 " + cal.updatedAt) : "네이버 · 구글 캘린더 일정 연동");

    paintOpenTasks(tasks);
    loadOpenMemos(false);
    paintPickleActivities(dash && dash.pickleActivities);
    dashText("dash-routines-tag", routineRows.length ? "가동 " + onCount + "/" + routineRows.length : "—");
    paintRoutines(routines);
    paintBriefings();
    paintEvents();
    loadAutomations(false);
    loadBriefings(false);
    loadEvents(false);
    loadPrizeEvents(false);
    loadSsalEntries(false);
    loadRenderChat(false);
    startRenderChatPolling();
    loadSsalmeok(false);
    loadMuseDash(false);
    loadObsidianInbox(false);
    dashText("dash-foot-note", "비식별 정보만 표시 · " + (dashUpdated ? "기준 " + dashUpdated : "갱신 시각 없음"));
    paintToday();   /* gc165 — 현황·할 일·일정이 도착했으니 오늘 뷰를 그린다 */
  }

  function paintData() {
    if (!data) return;
    paintFreshness();
    var ag = data.agent || {};
    if (ag.state) paintBadge(ag.state);
    paintDashboard();
    setupNewsBoard();
    if (sel) renderPanel();
    /* 새로고침·재시도로 받은 현황을 모바일 부서 목록(오늘의 기록 포함)에도 반영한다.
       예전에는 '다시 시도' 핸들러만 이 함수를 따로 불러, 일반 새로고침 뒤에는 옛 기록이 남았다(4차 A). */
    if (isMobile) buildMobileStatus();
  }

  /* 작업함 폴링 — 탭이 숨겨진 동안에는 요청을 보내지 않는다.
     탭으로 돌아왔을 때(visibilitychange)나 네트워크가 복구됐을 때(online) 한 번 새로 받아,
     숨은 사이 끝난 작업도 바로 알린다. 잠금·미인증 상태에서는 어떤 요청도 보내지 않는다(4차 C). */
  function refreshAfterReconnect() {
    if (!isUnlocked()) return;
    if (statusLoad.mode !== "live" || Date.now() - statusLoad.at > 60000) {
      loadStatus(getPass()).then(function (d) {
        if (!d) return;
        paintData();
        reportStatusLoad(true);
      });
    }
    loadTasks();
    /* 끊긴 사이(또는 잠긴 사이) 멈춘 뉴스 동기화를 다시 건다 — 취소 접수·결과 확인이 멈춘
       화면으로 남지 않게. */
    rearmNewsSync();
    loadOpenMemos(true);
    /* 온라인으로 돌아오면 카톡 화면도 스스로 복구한다(오프라인 안내가 사라진다). */
    if (sel && sel.type === "kakao") ktLoad({ forceRoom: !!ktState.room });
  }

  function startTaskPolling() {
    if (taskPollTimer) return;
    taskPollTimer = setInterval(function () {
      if (document.hidden) return;
      loadTasks();
    }, TASK_POLL_MS);
    if (reconnectBound) return;
    reconnectBound = true;
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") refreshAfterReconnect();
    });
    window.addEventListener("online", function () {
      if (!isUnlocked()) return;
      refreshAfterReconnect();
    });
    /* 끊긴 순간에도 카톡 머리의 '연결됨'이 남지 않게 바로 다시 그린다.
       진행 중이던 깨우기 대기는 끝났다고 보여 주지 않는다(회선이 없으면 기다릴 서버도 없다). */
    window.addEventListener("offline", function () {
      ktState.waking = false;
      if (sel && sel.type === "kakao") ktPaint();
    });
  }

  /* 시작 */
  function startOffice(pw) {
    hideLock();
    showScreen("dashboard");
    bindNewsBoard();   /* 현황 로드가 실패해도 뉴스 기간·취소 버튼이 동작하게 */
    loadStatus(pw).then(function (d) {
      paintData();
      reportStatusLoad();
      addLive("피클 · 비서실 준비가 끝났습니다. 편하게 말씀해 주세요", "agent");
      buildMobileStatus();
      loadTasks(function () { rearmNewsSync({ resetBackoff: false }); });   /* 작업함을 받은 뒤 멈춘 뉴스 취소·결과 동기화를 다시 건다(대기 여부는 목록이 있어야 안다) — 진행 중인 백오프는 건드리지 않는다 */
      loadOpenMemos(false);   /* 현황(status.enc.json)을 못 풀어도 기기·서버 메모는 바로 보여 준다 */
      loadSsalmeok(false);
      loadMuseDash(false);
      loadObsidianInbox(false);
      pingBrainStatus();
      startTaskPolling();
      if (d) {
        var ag = d.agent || {};
        paintBadge(ag.state || "가동 중");
      }

    });
  }

  /* 잠금 화면 · Google 로그인 연결. 화면을 수동으로 잠그는 버튼은 두지 않는다(실수 방지) —
     잠금 자체는 접속 시 세션·비밀번호 검증(showLock·verifyPass)으로 유지된다. */
  lockBtn = $("lock-submit");
  lockErr = $("lock-error");

  if (getPass()) {
    /* 저장된 비밀번호가 있으면 서버 검증을 먼저 받고 연다 */
    if (lockBtn) { lockBtn.disabled = true; lockBtn.textContent = "세션 확인 중…"; }
    lockMessage("저장된 세션을 확인하고 있습니다…");
    verifyPass(function (ok, payload) {
      try { delete document.documentElement.dataset.reauth; } catch (e) {}
      if (lockBtn) { lockBtn.disabled = false; lockBtn.textContent = "잠금 해제"; }
      if (ok) { officeStarted = true; startOffice(getPass()); }
      else if (typeof payload === "string" && payload.indexOf("google-session: ") === 0) {
        showLock("Google 로그인은 완료됐지만 비서실 세션 확인에 실패했습니다. " + payload.slice(16) + " — 새로고침 후 다시 시도해 주세요.");
      }
      else if (payload === "network" || payload === "timeout") showLock("서버에 연결하지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요.");
      else { dropPass(); showLock("저장된 인증 정보가 유효하지 않습니다. Google 계정으로 다시 로그인해 주세요."); }
    });
  } else {
    try { delete document.documentElement.dataset.reauth; } catch (e) {}
    showLock("");
  }

  /* Google 로그인은 페이지 새로고침 없이 현재 앱 인스턴스에 세션을 전달한다.
     GIS 콜백에서 세션 저장 후 이 이벤트를 발생시키면 검증과 화면 전환을 즉시 수행한다. */
  window.addEventListener("office-google-authenticated", function () {
    window.__officeAuthEventHandled = true;
    var token = "";
    try { token = sessionStorage.getItem(OFFICE_SESSION_KEY) || ""; } catch (e) {}
    if (!token) { lockMessage("Google 세션을 브라우저에 저장하지 못했습니다."); return; }
    lockMessage("Google 계정 확인 중…");
    verifyPass(function (ok, payload) {
      if (!ok) {
        lockMessage(typeof payload === "string" && payload.indexOf("google-session: ") === 0
          ? "로그인 확인 실패: " + payload.slice(16)
          : "Google 세션을 확인하지 못했습니다. " + String(payload || ""));
        return;
      }
      if (!officeStarted) {
        officeStarted = true;
        startOffice("google-session");
      } else {
        /* 세션이 끊긴 뒤 화면을 새로고침하지 않고 다시 로그인한 경우 — 목록을 다시 받고
           잠긴 사이 비워진 뉴스 동기화 일정을 되살린다. */
        loadTasks(function () { rearmNewsSync(); });
      }
    });
  });

  /* Round 84 — 서비스 워커 업데이트 확인. Promise 거절(오프라인)을 삼키는 한 곳. */
  function refreshServiceWorkerRegistration(reg) {
    try {
      var pending = reg && typeof reg.update === "function" ? reg.update() : null;
      if (pending && typeof pending.catch === "function") pending.catch(function () {});
    } catch (e) { /* 동기 예외도 같은 이유로 조용히 */ }
  }

  /* ===================== 13. 서비스 워커 · 새 버전 알림 ===================== */
  /* sw.js는 예전부터 있었지만 등록 호출이 없어 실제로는 동작하지 않았다.
     새 버전은 스스로 활성화하지 않고, 배너에서 사용자가 누를 때만 넘긴다. */
  function setupServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    var bar = $("update-bar");
    var applyBtn = $("update-apply");
    var laterBtn = $("update-later");
    var waitingWorker = null;

    function showBar(worker) {
      waitingWorker = worker || null;
      if (!bar || bar.dataset.dismissed === "1") return;
      bar.hidden = false;
    }

    if (applyBtn) {
      applyBtn.addEventListener("click", function () {
        applyBtn.disabled = true;
        applyBtn.textContent = "적용 중…";
        if (waitingWorker && waitingWorker.postMessage) {
          try { waitingWorker.postMessage("SKIP_WAITING"); } catch (e) {}
          setTimeout(function () { location.reload(); }, 2500);
        } else {
          location.reload();
        }
      });
    }
    if (laterBtn) {
      laterBtn.addEventListener("click", function () {
        if (bar) { bar.hidden = true; bar.dataset.dismissed = "1"; }
      });
    }

    /* 최초 방문에서 워커가 clients.claim()으로 제어권을 잡으면 controllerchange가 한 번 발생한다.
       그때는 이미 새 코드로 그려진 화면이라 새로고침이 필요 없다(로그인 흐름이 끊겨 보임). */
    var hadController = !!navigator.serviceWorker.controller;
    var reloading = false;
    navigator.serviceWorker.addEventListener("controllerchange", function () {
      if (reloading) return;
      if (!hadController) { hadController = true; return; }
      reloading = true;
      location.reload();
    });

    window.addEventListener("load", function () {
      navigator.serviceWorker.register("./sw.js", { scope: "./", updateViaCache: "none" }).then(function (reg) {
        if (reg.waiting && navigator.serviceWorker.controller) showBar(reg.waiting);
        reg.addEventListener("updatefound", function () {
          var installing = reg.installing;
          if (!installing) return;
          installing.addEventListener("statechange", function () {
            if (installing.state === "installed" && navigator.serviceWorker.controller) showBar(reg.waiting || installing);
          });
        });
        /* 탭이 다시 보일 때(최대 30분에 1회) 새 버전이 있는지 조용히 확인.
           Round 84 — `update()` 는 Promise 를 돌려주고, 오프라인·DNS 실패에서 **거절**한다.
           try/catch 는 동기 예외만 잡으므로, 거절이 그대로 'unhandled promise rejection'으로
           콘솔에 오류로 남았다(오프라인 탭 전환마다). 조용히 확인하는 자리이므로 거절도 삼킨다. */
        var lastCheck = 0;
        document.addEventListener("visibilitychange", function () {
          if (document.visibilityState !== "visible") return;
          if (Date.now() - lastCheck < 1800000) return;
          lastCheck = Date.now();
          refreshServiceWorkerRegistration(reg);
        });
      }).catch(function () { /* 등록 실패는 조용히 무시 — 화면 동작에는 영향 없음 */ });
    });
  }

  /* 계약 모듈이 없는 배포(옛 캐시·잘린 배포)는 한 번만 크게 알린다 — 숫자·배포 상태가 비어
     있는 이유를 사용자가 추측하지 않게(Round 64). 세션마다 1회. */
  function announceContractMissing() {
    if (CONTRACT_READY) return;
    var key = "jabis-office-contract-notice-v1";
    try {
      if (sessionStorage.getItem(key) === "1") return;
      sessionStorage.setItem(key, "1");
    } catch (e) {}
    pushToast("⚠ " + CONTRACT_NOTICE_TEXT, "office_contract_missing");
  }

  setupServiceWorker();
  applyLayout();
  watchChrome();
  paintDashboard();
  startHealthPolling();
  announceContractMissing();
  /* ── 디버그 표면 (Round 36 표면 축소 → Round 37 게이트 정밀화) ─────────
     실사용 화면에는 읽기 전용 진단(ready·news·loadState)만 남긴다. 내부 제어(명령·패널 열기·
     캐릭터 상태 변경)는 `?e2e=1` 로 연 테스트에서만 연다 — 예전에는 `navigator.webdriver`
     만 보아, 자동화 브라우저로 열린 실사용 화면(확장·주입 스크립트)에서도 제어 훅이 열렸다.
     e2e 테스트는 주소에 `e2e=1` 을 붙여 같은 훅을 쓴다. 돌려주는 값은 얼려 호출자가 내부
     배열·객체를 바꾸지 못하게 한다. */
  /* 문구 원문과 시각·순번은 테스트 표시(`?e2e=1`)에서만 — 실사용 진단은 **지금 보이는 사건**만(Round 53).
     Round 52 는 문구만 감췄는데, `at`(마지막 토스트 시각)과 `seq`(페이지를 열고 난 뒤 토스트 횟수),
     `recent[].seq` 가 남아 확장·주입 스크립트가 활동 시각과 횟수를 복원할 수 있었다. 토스트는
     화면에 3.2초만 뜨는 알림이고, 진단 표면은 그 알림의 **장기 기록**이 되어서는 안 된다. */
  function toastView(includeText) {
    var last = toastState.last;
    var view = {
      kind: last ? last.kind : "",
      code: last ? last.code : "",
      visible: toastEl.classList.contains("show"),
      recent: Object.freeze(toastState.log.map(function (t) {
        return Object.freeze(includeText
          ? { text: t.text, seq: t.seq, kind: t.kind, code: t.code }
          : { kind: t.kind, code: t.code });
      }))
    };
    if (includeText) {
      view.seq = toastState.seq;
      view.at = last ? last.at : 0;
      view.text = last ? last.text : "";
    }
    return Object.freeze(view);
  }
  var dbgSurface = {
    ready: true,
    /* 뉴스 동기화 일정표 — 테스트가 "지금 몇 개의 일정이 걸렸나"를 직접 본다(브라우저 순서까지 확인). */
    news: function () {
      var notice = newsBackoffNotice();
      return Object.freeze({
        jobs: newsSyncJobs.length, timer: !!newsSyncTimer, awaiting: Object.keys(newsAwaiting).length,
        /* Round 39 — 지연 안내·수동 재시도를 테스트가 직접 본다(읽기 전용). */
        retryInMs: notice ? notice.inMs : 0, backoff: notice ? notice.kind : "",
        /* Round 40 — 재시도 가드(진행 중·최소 간격)와 작업함 읽기 횟수(수동 재시도가 실제로
           `loadTasks` 를 불렀는지)를 읽는다. */
        retrying: newsRetry.busy, retryGuardMs: newsRetryLeft(),
        tasksReads: tasksSeq, tasksBackoff: !!(notice && notice.kind === "watch")
      });
    },
    /* 현황 로드 상태 — 읽기 전용 진단이라 실사용에도 남긴다(내부를 바꾸지 않는다). */
    loadState: function () { return Object.freeze({ mode: statusLoad.mode, reason: statusLoad.reason, hasData: !!data }); },
    /* 토스트 상태 — 읽기 전용 진단(Round 51). e2e 는 "문구가 떠 있었나"(일시적) 대신
       "무슨 토스트가 몇 번째로 났나"(지속)를 본다. 최근 5개까지만 돌려준다. */
    toast: function () { return toastView(dbgText); },
    /* 배포 상태 — 읽기 전용 진단(Round 63). 실사용에는 현재 상태·사유와 **이력 개수**만 남기고,
       이력의 시각·내용은 테스트 표면(`?e2e=1`)에서만 돌려준다(토스트 진단과 같은 경계). */
    health: function () {
      return Object.freeze({
        checked: officeHealth.checked,
        state: officeHealth.state,
        reason: officeHealth.reason,
        error: officeHealth.error,
        at: officeHealth.at || 0,
        history: officeHealthHistory.length,
        stateKeyAlarm: !!officeHealth.stateKeyAlarm,
        /* Round 83 — 워밍 안내의 근거(닫힌 값만). 화면이 그리는 것과 같은 값이라 e2e·진단이
           "안내가 떴나"를 문구 대신 값으로 본다. */
        warm: Object.freeze({
          attempted: !!(officeHealth.warm && officeHealth.warm.attempted),
          failed: Number((officeHealth.warm && officeHealth.warm.failed) || 0),
          partial: !!(officeHealth.warm && officeHealth.warm.partial),
          shape: !!(officeHealth.warm && officeHealth.warm.shape),
          reason: String((officeHealth.warm && officeHealth.warm.reason) || ""),
          action: String((officeHealth.warm && officeHealth.warm.action) || "")
        }),
        contractVersion: Number(SSAL_CONTRACT.version) || 0
      });
    }
  };
  var dbgControls = false;
  try {
    dbgControls = new URLSearchParams(location.search).get("e2e") === "1";
  } catch (e) { dbgControls = false; }
  var dbgText = dbgControls;
  if (dbgControls) {
    dbgSurface.chars = chars;
    dbgSurface.subject = subject;
    dbgSurface.map = MAP;
    dbgSurface.select = openPanel;
    dbgSurface.state = function () {
      return Object.freeze(chars.map(function (c) {
        return Object.freeze({ id: c.id, mode: c.mode, bubble: bubbleText(c, nowMs() / 1000) });
      }));
    };
    dbgSurface.notice = splitModelNotice;
    /* 상태 변화 시나리오 — e2e 가 서버 응답을 바꾸고 다시 읽히게 한다(부팅 1회·10분 폴링 기다리지 않음). */
    dbgSurface.healthHistory = function () {
      return Object.freeze(officeHealthHistory.map(function (entry) {
        return Object.freeze({ at: entry.at, state: entry.state, reason: entry.reason, error: entry.error || "" });
      }));
    };
    dbgSurface.refreshHealth = function (cb) { loadOfficeHealth(cb); };
    /* Round 75 — '최근 N일' 창(`newsRecent`)을 실제 브라우저 시간대에서 확인한다. 화면 카드 순서는
       DOM 으로 보지만, 창 판정은 화면에 따로 그려지지 않는다 — 앱이 든 함수 그대로를 읽기 전용으로
       돌려준다(쓰기·네트워크 없음, 테스트 표시에서만). */
    dbgSurface.newsRecent = function (days) {
      return Object.freeze(newsRecent(days).map(function (row) {
        return Object.freeze({ title: row.title, date: row.date });
      }));
    };
    /* Round 76 — KST 축·폴백 상태를 테스트가 직접 본다(읽기 전용). `intlReady` 가 false 면
       `Intl.DateTimeFormat` 을 못 만들어 UTC+9 산술로 돌고 있다는 뜻이다. */
    dbgSurface.kstToday = function () { return kstToday(); };
    dbgSurface.clock = function () { return Object.freeze(kst()); };
    dbgSurface.intlReady = function () { return !!KFMT; };
    dbgSurface.prizeDue = function () {
      return Object.freeze(evState.items.map(function (item) {
        return Object.freeze({ event: String((item && item.event) || ""),
          due: evDueDate(item && item.deadline) });
      }));
    };
    /* 폴링 계획 — 간격·실패 횟수·다음 시각(Round 64). 실패가 이어질 때 간격이 늘어나는지 본다. */
    dbgSurface.healthPoll = function () {
      return Object.freeze({
        delay: healthPoll.delay,
        failures: healthPoll.failures,
        lastAt: healthPoll.lastAt,
        nextAt: healthPoll.nextAt,
        scheduled: !!healthPoll.timer,
        maxDelay: HEALTH_POLL_MAX_MS
      });
    };
    /* 폴링을 지금 한 번 돌린다 — 테스트가 10분을 기다리지 않고 백오프를 확인한다. */
    dbgSurface.tickHealth = function () { tickHealthPoll(); };
    dbgSurface.contractReady = function () { return CONTRACT_READY; };
  }
  window.__office = Object.freeze(dbgSurface);
})();
