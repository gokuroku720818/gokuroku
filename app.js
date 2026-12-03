/* =========================================================
   피클 비서실 · Pickle Office
   2D Canvas 픽셀 아트 탑다운 뷰 + BFS 길찾기 + 업무 지시 연동
   데이터: ./data/status.enc.json (잠금 해제 후 브라우저에서 복호화)
   ========================================================= */
(function () {
  "use strict";

  /* ===================== 0. 기본 유틸 ===================== */

  var TILE = 16;
  var COLS = 36;
  var ROWS = 24;
  var SCENE_W = COLS * TILE;   // 576
  var SCENE_H = ROWS * TILE;   // 384

  /* 앱 이름은 이 한 곳에서만 정한다 — 탭 제목 · index.html · manifest.json · README가 같은 이름을 쓴다 (M2). */
  var APP_NAME = "피클 비서실 · Pickle Office";
  document.title = APP_NAME;

  var STATUS_URL = "data/status.enc.json";   /* 암호화된 현황 — 잠금 해제 후 브라우저에서 복호화 */
  /* 작업함(Google Sheets + Apps Script) — 공개 웹앱 주소만 씁니다. 개인정보·키 없음 */
  var TASKS_API = "https://script.google.com/macros/s/AKfycby5GPU-Vik26Wt9aLykaTXQWblbVOJmiapn8Yeh8bZrddScq60ejc2fNF3aM09Pxeke/exec";
  var DEFAULT_BRAIN_API = "https://ai-debate-room-us.onrender.com";
  /* 옛 임시 주소(404/Failed to fetch) — 저장된 설정에 남아 있으면 자동으로 새 주소로 이관 */
  var LEGACY_BRAIN_APIS = ["https://ai-debate-room.onrender.com", "https://ai-debate-room-lm4j.onrender.com"];
  var BRAIN_CFG_KEY = "jabis-office-brain-cfg-v1";
  var BRAIN_PIN_KEY = "jabis-office-brain-pin-v1";
  var BRAIN_HIST_KEY = "jabis-office-brain-hist-v1";
  var TASK_POLL_MS = 25000;
  var TASK_LIMIT = 30;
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
  /* 🔄 3대장 릴레이 — 1단계 서브봇이 `[릴레이 1단계` 접두사를 보고 바통을 잡습니다.
     단계가 넘어가면 담당 쪽이 Task 접두사의 단계 숫자를 2·3으로 고쳐 씁니다. */
  var RELAY_PREFIX = "[릴레이 1단계: 서브봇→우현피클→자비스]";
  var RELAY_STAGES = ["서브봇", "우현피클", "자비스"];
  /* 🤝 에이전트 채팅방 — 🍊 서브봇 조사 → 🩷 우현피클 검토 → 🤖 자비스 마감 */
  var RELAY_STEPS = [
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
  var RELAY_TARGET_HINT = {
    relay: "🤝 3대장 릴레이 · [릴레이 1단계: 서브봇→우현피클→자비스]로 접수되어 서브봇 → 우현피클 → 자비스 순으로 바통이 이어집니다",
    subbot: "🍊 명왕서브봇에게 바로 맡깁니다 · [서브봇] 접두사로 접수됩니다",
    uwon: "🩷 우현피클에게 바로 맡깁니다 · [우현피클] 접두사로 접수됩니다",
    jarvis: "🤖 자비스에게 바로 맡깁니다"
  };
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
    { key: "relay", label: "🔄 3대장 릴레이", live: "🔄 3대장 릴레이", toast: "🔄 3대장 릴레이로 접수했어요 · 1단계 서브봇부터 시작합니다" }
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
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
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
    pushToast("⚠️ " + names + "을(를) 갱신하지 못했습니다" + (stale ? " · " + stale : ""));
    addLive(scope + " 일부 실패 · " + names, "warn");
    return true;
  }

  /* ===================== 0-b. 접속 잠금 · Google 로그인 ===================== */

  var lockBtn = null, lockErr = null;
  var officeStarted = false;
  /* 화면을 옮겨 다녀도 폴링·시계가 겹쳐 돌지 않도록 타이머 id 를 한 곳에 둔다.
     startOffice 가 두 번 불려도(Google 재인증 등) 타이머·리스너는 한 벌만 산다. */
  var taskPollTimer = 0, statusTickerTimer = 0, reconnectBound = false;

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
      sessionStorage.removeItem(BRAIN_PIN_KEY);
      sessionStorage.removeItem(BRAIN_HIST_KEY);
    } catch (e) {}
    try {
      localStorage.removeItem(PASS_KEY);
      localStorage.removeItem(CACHE_KEY);
      localStorage.removeItem(BRAIN_HIST_KEY);
    } catch (e) {}
    if (Array.isArray(brainTurns)) brainTurns.length = 0;
  }

  /* 잠금이 풀렸고 이번 탭에 비밀번호가 있을 때만 바깥 요청을 보낸다. */
  function isUnlocked() { return officeStarted && !!getPass(); }

  function lockMessage(text) {
    if (!lockErr) return;
    if (text) { lockErr.textContent = text; lockErr.hidden = false; } else { lockErr.textContent = ""; lockErr.hidden = true; }
  }

  var stageBox = { w: 160, h: 160 };
  var stageVisible = false;
  var stageGlow = null;
  var stageGlowKey = "";
  var rafId = 0;
  var frameSeq = 0;
  var last = nowMs();

  function measureStage() {
    var el = $("stage");
    if (!el) return;
    var r = el.getBoundingClientRect();
    stageBox.w = Math.max(160, Math.floor(r.width));
    stageBox.h = Math.max(160, Math.floor(r.height));
    /* 화면에 실제로 보이는 크기인지 여기서 한 번만 재고, 프레임마다 레이아웃을 읽지 않는다.
       지금은 맵이 화면 밖 1×1(styles.css .legacy-render-host)로 숨겨져 있어 여기서 꺼진다. */
    stageVisible = r.width > 2 && r.height > 2;
    /* 스테이지가 다시 보이면 렌더 루프를 재개한다 */
    ensureLoop();
  }
  function shouldAnimate() {
    if (document.hidden) return false;
    if (document.documentElement.classList.contains("locked")) return false;
    return stageVisible;
  }
  function ensureLoop() {
    if (rafId || !shouldAnimate()) return;
    last = nowMs();
    rafId = requestAnimationFrame(frame);
  }
  document.addEventListener("visibilitychange", ensureLoop);

  function showLock(text) {
    document.documentElement.classList.add("locked");
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    lockMessage(text || "");
  }

  function hideLock() {
    document.documentElement.classList.remove("locked");
    lockMessage("");
    measureStage();
    ensureLoop();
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
        .then(function (r) { if (!r.ok) throw new Error("http"); return r.json(); })
        .then(function (j) { finish(true, j); })
        .catch(function () { finish(false, timedOut ? "timeout" : "network"); });
    } catch (e) {
      finish(false, "network");
    }
  }

  /* 요청별 대기 한도(M-3) — 한도가 없으면 응답이 끊긴 뒤 버튼·패널이 영구 대기에 걸린다. */
  var STATUS_TIMEOUT_MS = 15000;
  var BRAIN_TIMEOUT_MS = 12000;
  var MARKET_TIMEOUT_MS = 12000;
  var WEEKLY_TIMEOUT_MS = 90000;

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

  function mulberry32(a) {
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shade(hex, amt) {
    var n = parseInt(hex.slice(1), 16);
    var r = clamp((n >> 16 & 255) + amt, 0, 255);
    var g = clamp((n >> 8 & 255) + amt, 0, 255);
    var b = clamp((n & 255) + amt, 0, 255);
    return "#" + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
  }

  /* KST 시계 */
  var KFMT = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Seoul",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    hour12: false, weekday: "short"
  });
  var WD = { Sun: "일", Mon: "월", Tue: "화", Wed: "수", Thu: "목", Fri: "금", Sat: "토" };

  function kst() {
    var p = {};
    KFMT.formatToParts(new Date()).forEach(function (x) { p[x.type] = x.value; });
    return {
      y: +p.year, m: +p.month, d: +p.day,
      h: (+p.hour) % 24, mi: +p.minute, s: +p.second, wd: WD[p.weekday] || ""
    };
  }
  function hhmm() { var k = kst(); return pad2(k.h) + ":" + pad2(k.mi); }

  /* ===================== 1. 지도 · 격자 ===================== */

  var MAP = {
    ceo: { name: "① 대표실", cols: [1, 16], rows: [1, 9], floor: "wood", accent: "#8fd3ff" },
    research: { name: "② 리서치·자료조사실", cols: [18, 34], rows: [1, 9], floor: "cool", accent: "#6fe3c0" },
    comms: { name: "③ 일정·통신실", cols: [1, 14], rows: [14, 22], floor: "check", accent: "#ffd166" },
    lounge: { name: "④ 휴게실", cols: [16, 34], rows: [14, 22], floor: "warm", accent: "#ff9ec7" }
  };
  var CORRIDOR = { cols: [1, 34], rows: [11, 12] };
  var DOORS = [[8, 10], [9, 10], [25, 10], [26, 10], [6, 13], [7, 13], [24, 13], [25, 13]];

  var solid = new Uint8Array(COLS * ROWS);
  var walkableList = [];

  function idx(c, r) { return r * COLS + c; }
  function carve(c0, c1, r0, r1) {
    for (var r = r0; r <= r1; r++) for (var c = c0; c <= c1; c++) solid[idx(c, r)] = 0;
  }
  function blockRect(x, y, w, h) {
    var c0 = Math.floor(x / TILE), c1 = Math.floor((x + w - 1) / TILE);
    var r0 = Math.floor(y / TILE), r1 = Math.floor((y + h - 1) / TILE);
    for (var r = r0; r <= r1; r++) for (var c = c0; c <= c1; c++) {
      if (c >= 0 && r >= 0 && c < COLS && r < ROWS) solid[idx(c, r)] = 1;
    }
  }
  function isWall(c, r) {
    if (c < 0 || r < 0 || c >= COLS || r >= ROWS) return true;
    return solid[idx(c, r)] === 1;
  }

  /* ===================== 2. 가구 ===================== */

  var BLOCKING = {
    desk: 1, cabinet: 1, plant: 1, sofa: 1, table: 1, counter: 1,
    vending: 1, cooler: 1, server: 1, bookshelf: 1, shelf: 1,
    board: 1, whiteboard: 1, calendar: 1, rack: 1
  };

  var FURNITURE = [
    /* ---------- 대표실 ---------- */
    { t: "rug", x: 64, y: 96, w: 96, h: 48, c: "#3f6178" },
    { t: "desk", x: 96, y: 64, w: 80, h: 32 },
    { t: "chair", x: 112, y: 48, w: 32, h: 16, c: "#243447" },
    { t: "monitor", x: 120, y: 68, w: 32, h: 12, accent: "#8fd3ff" },
    { t: "papers", x: 104, y: 74, w: 14, h: 8 },
    { t: "cabinet", x: 208, y: 32, w: 48, h: 16 },
    { t: "cabinet", x: 208, y: 140, w: 56, h: 16 },
    { t: "plant", x: 16, y: 120, s: 0 },
    { t: "plant", x: 24, y: 24, s: 0 },
    { t: "chair", x: 32, y: 104, w: 24, h: 16, c: "#4a6b86" },
    { t: "chair", x: 32, y: 128, w: 24, h: 16, c: "#4a6b86" },
    { t: "frame", x: 176, y: 2, w: 32, h: 11, c: "#c9a227" },
    { t: "clock", x: 42, y: 2, w: 11, h: 11 },
    { t: "poster", x: 112, y: 2, w: 24, h: 12, c: "#e8ecf2" },
    { t: "lamp", x: 24, y: 64, w: 12, h: 30 },
    { t: "bookshelf", x: 232, y: 96, w: 24, h: 44 },
    { t: "roundtable", x: 30, y: 120, w: 24, h: 10 },
    { t: "poster", x: 330, y: 162, w: 30, h: 12, c: "#dfe7f2" },
    { t: "poster", x: 176, y: 162, w: 26, h: 12, c: "#e8e2d2" },
    { t: "runner", x: 70, y: 186, w: 436, h: 14, c: "#46587a" },

    /* ---------- 리서치·자료조사실 ---------- */
    { t: "bookshelf", x: 304, y: 16, w: 80, h: 16 },
    { t: "bookshelf", x: 400, y: 16, w: 64, h: 16 },
    { t: "board", x: 464, y: 16, w: 80, h: 16 },
    { t: "desk", x: 320, y: 64, w: 80, h: 32 },
    { t: "chair", x: 336, y: 48, w: 32, h: 16, c: "#2b3d52" },
    { t: "monitor", x: 328, y: 68, w: 24, h: 12, accent: "#6fe3c0" },
    { t: "monitor", x: 356, y: 68, w: 24, h: 12, accent: "#6fe3c0" },
    { t: "desk", x: 432, y: 64, w: 80, h: 32 },
    { t: "chair", x: 448, y: 48, w: 32, h: 16, c: "#2b3d52" },
    { t: "monitor", x: 440, y: 68, w: 20, h: 11, accent: "#9ee6ff" },
    { t: "monitor", x: 462, y: 68, w: 20, h: 11, accent: "#9ee6ff" },
    { t: "monitor", x: 484, y: 68, w: 20, h: 11, accent: "#9ee6ff" },
    { t: "server", x: 504, y: 96, w: 24, h: 48 },
    { t: "server", x: 528, y: 96, w: 24, h: 48 },
    { t: "rug", x: 368, y: 112, w: 80, h: 32, c: "#38465a" },
    { t: "plant", x: 296, y: 128, s: 0 },
    { t: "desk", x: 320, y: 240, w: 48, h: 32 },
    { t: "chair", x: 328, y: 224, w: 32, h: 16, c: "#243a2f" },
    { t: "monitor", x: 330, y: 244, w: 28, h: 12, accent: "#3ddc97" },
    { t: "papers", x: 350, y: 252, w: 12, h: 7 },
    { t: "desk", x: 512, y: 64, w: 48, h: 32 },
    { t: "chair", x: 520, y: 48, w: 32, h: 16, c: "#3d2b22" },
    { t: "monitor", x: 516, y: 68, w: 26, h: 12, accent: "#e79b6a" },
    { t: "papers", x: 542, y: 76, w: 12, h: 7 },

    /* ---------- 일정·통신실 ---------- */
    { t: "whiteboard", x: 24, y: 232, w: 48, h: 32 },
    { t: "calendar", x: 144, y: 232, w: 48, h: 40 },
    { t: "desk", x: 48, y: 288, w: 80, h: 32 },
    { t: "chair", x: 64, y: 272, w: 32, h: 16, c: "#3a3326" },
    { t: "monitor", x: 74, y: 292, w: 28, h: 12, accent: "#ffd166" },
    { t: "phone", x: 50, y: 292, w: 12, h: 8 },
    { t: "chair", x: 56, y: 328, w: 24, h: 16, c: "#33415a" },
    { t: "cabinet", x: 160, y: 336, w: 64, h: 24 },
    { t: "shelf", x: 168, y: 264, w: 64, h: 16 },
    { t: "plant", x: 208, y: 312, s: 0 },
    { t: "clock", x: 200, y: 232, w: 11, h: 11 },

    /* ---------- 휴게실 ---------- */
    { t: "vending", x: 264, y: 232, w: 32, h: 48 },
    { t: "plant", x: 536, y: 336, s: 0 },
    { t: "shelf", x: 416, y: 232, w: 64, h: 16 },
    { t: "cooler", x: 456, y: 232, w: 16, h: 32 },
    { t: "counter", x: 496, y: 240, w: 56, h: 40 },
    { t: "coffee", x: 504, y: 244, w: 24, h: 28 },
    { t: "rug", x: 304, y: 272, w: 128, h: 80, c: "#7a4a3a" },
    { t: "sofa", x: 312, y: 304, w: 96, h: 32 },
    { t: "table", x: 336, y: 344, w: 48, h: 16 },
    { t: "plant", x: 480, y: 328, s: 1 },
    { t: "poster", x: 300, y: 210, w: 28, h: 12, c: "#f0e6d2" },
    { t: "clock", x: 444, y: 210, w: 11, h: 11 },
    { t: "lamp", x: 420, y: 300, w: 12, h: 30 },
    { t: "roundtable", x: 396, y: 268, w: 24, h: 12 }
  ];

  /* 격자 만들기 */
  (function buildGrid() {
    solid.fill(1);
    carve(CORRIDOR.cols[0], CORRIDOR.cols[1], CORRIDOR.rows[0], CORRIDOR.rows[1]);
    Object.keys(MAP).forEach(function (k) {
      var m = MAP[k];
      carve(m.cols[0], m.cols[1], m.rows[0], m.rows[1]);
    });
    DOORS.forEach(function (d) { solid[idx(d[0], d[1])] = 0; });
    FURNITURE.forEach(function (f) {
      if (BLOCKING[f.t]) blockRect(f.x, f.y, f.w, f.h);
    });
    for (var r = 0; r < ROWS; r++) for (var c = 0; c < COLS; c++) {
      if (!solid[idx(c, r)]) walkableList.push({ c: c, r: r });
    }
  })();

  /* ===================== 3. 정적 장면 그리기 ===================== */

  var sceneCanvas = document.createElement("canvas");
  sceneCanvas.width = SCENE_W;
  sceneCanvas.height = SCENE_H;
  var sg = sceneCanvas.getContext("2d");
  var monitors = [];
  var blinkers = [];

  function px(g, x, y, w, h, color) { g.fillStyle = color; g.fillRect(x, y, w, h); }

  function floorRect(r, kind, seed) {
    var x0 = r.cols[0] * TILE, y0 = r.rows[0] * TILE;
    var w = (r.cols[1] - r.cols[0] + 1) * TILE;
    var h = (r.rows[1] - r.rows[0] + 1) * TILE;
    var rnd = mulberry32(seed || 7);
    var i, j;

    if (kind === "wood") {
      px(sg, x0, y0, w, h, "#a97642");
      for (i = 0; i < h; i += 8) {
        px(sg, x0, y0 + i, w, 7, ((i / 8) % 2 === 0) ? "#b3814a" : "#a4713b");
        px(sg, x0, y0 + i + 7, w, 1, "#8a5c30");
        var off = ((i / 8) % 2 === 0) ? 12 : 30;
        for (j = off; j < w; j += 40) px(sg, x0 + j, y0 + i, 1, 7, "#95662f");
      }
      /* 나뭇결 */
      for (i = 0; i < 26; i++) {
        var kx = x0 + Math.floor(rnd() * (w - 12)) + 3;
        var ky = y0 + Math.floor(rnd() * (h - 8)) + 3;
        px(sg, kx, ky, 5, 1, "rgba(120,80,40,.35)");
      }
    } else if (kind === "cool") {
      px(sg, x0, y0, w, h, "#78838f");
      for (j = 0; j < h; j += TILE) {
        for (i = 0; i < w; i += TILE) {
          var tone = (((i + j) / TILE) % 2 === 0) ? "#828d9a" : "#78838f";
          px(sg, x0 + i + 1, y0 + j + 1, TILE - 2, TILE - 2, tone);
          px(sg, x0 + i + 1, y0 + j + 1, TILE - 3, 1, "#8d98a5");
        }
      }
    } else if (kind === "check") {
      for (j = 0; j < h; j += 8) {
        for (i = 0; i < w; i += 8) {
          var mm = (((i / 8) + (j / 8)) % 2 === 0);
          px(sg, x0 + i, y0 + j, 8, 8, mm ? "#74bcae" : "#83c9bb");
        }
      }
      for (j = 0; j < h; j += TILE) px(sg, x0, y0 + j, w, 1, "rgba(70,140,128,.35)");
      for (i = 0; i < w; i += TILE) px(sg, x0 + i, y0, 1, h, "rgba(70,140,128,.35)");
    } else if (kind === "warm") {
      for (j = 0; j < h; j += 8) {
        for (i = 0; i < w; i += 8) {
          var wm = (((i / 8) + (j / 8)) % 2 === 0);
          px(sg, x0 + i, y0 + j, 8, 8, wm ? "#c9906a" : "#d29c76");
        }
      }
      for (j = 0; j < h; j += TILE) px(sg, x0, y0 + j, w, 1, "rgba(160,110,80,.30)");
      for (i = 0; i < w; i += TILE) px(sg, x0 + i, y0, 1, h, "rgba(160,110,80,.30)");
    } else {
      /* 복도 */
      px(sg, x0, y0, w, h, "#8b95a3");
      for (j = 0; j < h; j += 8) {
        for (i = 0; i < w; i += 8) {
          px(sg, x0 + i, y0 + j, 8, 8, (((i / 8) + (j / 8)) % 2 === 0) ? "#8f99a7" : "#8792a0");
        }
      }
      for (i = 0; i < 140; i++) {
        var sx = x0 + Math.floor(rnd() * w), sy = y0 + Math.floor(rnd() * h);
        px(sg, sx, sy, 1, 1, rnd() > 0.5 ? "rgba(255,255,255,.14)" : "rgba(40,50,65,.16)");
      }
    }
  }

  function wallPass() {
    var r, c, x, y;
    /* 벽 기본 */
    for (r = 0; r < ROWS; r++) {
      for (c = 0; c < COLS; c++) {
        if (!solid[idx(c, r)]) continue;
        x = c * TILE; y = r * TILE;
        px(sg, x, y, TILE, TILE, "#3c4757");
        px(sg, x + 1, y + 1, TILE - 2, TILE - 2, "#4a5568");
        /* 벽돌 이음새 */
        px(sg, x + 1, y + 7, TILE - 2, 1, "rgba(38,46,58,.55)");
        px(sg, x + 1, y + 15, TILE - 2, 1, "rgba(38,46,58,.55)");
        var joint = (r % 2 === 0) ? 5 : 11;
        px(sg, x + joint, y + 1, 1, 6, "rgba(38,46,58,.4)");
        px(sg, x + 16 - joint, y + 8, 1, 7, "rgba(38,46,58,.4)");
      }
    }
    /* 바닥과 맞닿는 모서리 */
    for (r = 0; r < ROWS; r++) {
      for (c = 0; c < COLS; c++) {
        if (!solid[idx(c, r)]) continue;
        x = c * TILE; y = r * TILE;
        if (!isWall(c, r + 1)) {
          px(sg, x, y + TILE - 3, TILE, 2, "#66768d");
          px(sg, x, y + TILE - 1, TILE, 1, "#2b3442");
          px(sg, x, y + TILE, TILE, 3, "rgba(8,12,20,.28)");
        }
        if (!isWall(c, r - 1)) px(sg, x, y, TILE, 2, "#5f6f86");
        if (!isWall(c - 1, r)) px(sg, x, y, 2, TILE, "#55647a");
        if (!isWall(c + 1, r)) px(sg, x + TILE - 2, y, 2, TILE, "#3a4657");
      }
    }
  }

  function doorPass() {
    DOORS.forEach(function (d) {
      var x = d[0] * TILE, y = d[1] * TILE;
      /* 문턱 */
      px(sg, x, y, TILE, TILE, "#93a0af");
      px(sg, x + 1, y + 1, TILE - 2, TILE - 2, "#a4b0be");
      px(sg, x, y + TILE - 3, TILE, 3, "#798594");
      px(sg, x, y, TILE, 2, "#b2bdc9");
      /* 문틀 기둥 */
      px(sg, x, y, 2, TILE, "#2a3442");
      px(sg, x + TILE - 2, y, 2, TILE, "#2a3442");
      /* 열린 문짝 */
      px(sg, x + 1, y + 3, 2, TILE - 6, "#6b4a2f");
      px(sg, x + 1, y + 3, 1, TILE - 6, "#8a6242");
      /* 발매트 */
      px(sg, x + 4, y + 6, TILE - 8, 4, "rgba(58,80,102,.30)");
    });
  }

  /* ---------- 가구 그리기 ---------- */

  function fShadow(x, y, w, h, a) {
    px(sg, x + 3, y + h, w - 2, 2, "rgba(6,10,16," + (a || 0.22) + ")");
  }

  function fRug(f) {
    var x = f.x, y = f.y, w = f.w, h = f.h;
    /* 술 장식 */
    for (var t = 4; t < w - 4; t += 3) {
      px(sg, x + t, y - 1, 1, 1, shade(f.c, 34));
      px(sg, x + t, y + h, 1, 1, shade(f.c, 34));
    }
    /* 바탕 */
    px(sg, x + 2, y, w - 4, h, shade(f.c, -12));
    px(sg, x, y + 2, w, h - 4, shade(f.c, -12));
    /* 테두리 */
    px(sg, x + 4, y + 2, w - 8, 2, shade(f.c, 26));
    px(sg, x + 4, y + h - 4, w - 8, 2, shade(f.c, 26));
    px(sg, x + 2, y + 4, 2, h - 8, shade(f.c, 26));
    px(sg, x + w - 4, y + 4, 2, h - 8, shade(f.c, 26));
    /* 안쪽 바탕 */
    px(sg, x + 5, y + 5, w - 10, h - 10, f.c);
    /* 다이아몬드 무늬 */
    var cx = x + Math.floor(w / 2), cy = y + Math.floor(h / 2);
    var rr = Math.min(w, h) / 2 - 7;
    for (var i = 2; i < rr; i += 3) {
      px(sg, cx - i, cy - Math.round(i * 0.5), 2, 2, shade(f.c, 22));
      px(sg, cx + i - 1, cy - Math.round(i * 0.5), 2, 2, shade(f.c, 22));
      px(sg, cx - i, cy + Math.round(i * 0.5), 2, 2, shade(f.c, 22));
      px(sg, cx + i - 1, cy + Math.round(i * 0.5), 2, 2, shade(f.c, 22));
    }
    px(sg, cx - 2, cy - 2, 4, 4, shade(f.c, 30));
  }

  function fDesk(f) {
    fShadow(f.x, f.y, f.w, f.h);
    px(sg, f.x, f.y, f.w, f.h, "#5d3b20");
    px(sg, f.x + 1, f.y + 1, f.w - 2, f.h - 3, "#8a5a30");
    px(sg, f.x + 2, f.y + 2, f.w - 4, f.h - 8, "#a8703c");
    px(sg, f.x + 2, f.y + 2, f.w - 4, 2, "#c28c53");
    px(sg, f.x + 2, f.y + f.h - 6, f.w - 4, 3, "#6b4423");
    px(sg, f.x + 4, f.y + f.h - 4, 6, 2, "#3f2814");
    px(sg, f.x + f.w - 10, f.y + f.h - 4, 6, 2, "#3f2814");
  }

  function fChair(f) {
    fShadow(f.x, f.y, f.w, f.h, 0.16);
    px(sg, f.x, f.y, f.w, f.h, shade(f.c, -22));
    px(sg, f.x + 1, f.y + 1, f.w - 2, f.h - 3, f.c);
    px(sg, f.x + 3, f.y + 3, f.w - 6, f.h - 9, shade(f.c, 16));
    px(sg, f.x + 1, f.y + f.h - 3, f.w - 2, 2, shade(f.c, -34));
  }

  function fMonitor(f) {
    px(sg, f.x - 1, f.y - 1, f.w + 2, f.h + 2, "#141b25");
    px(sg, f.x + 1, f.y + 1, f.w - 2, f.h - 4, "#26313f");
    px(sg, f.x + 2, f.y + 2, f.w - 4, f.h - 6, shade(f.accent, -78));
    px(sg, f.x + f.w / 2 - 3, f.y + f.h - 2, 6, 2, "#0f151d");
    monitors.push({ x: f.x + 2, y: f.y + 2, w: f.w - 4, h: f.h - 6, accent: f.accent, ph: Math.random() * 6 });
  }

  function fPapers(f) {
    px(sg, f.x, f.y, f.w, f.h, "#e8e2cf");
    px(sg, f.x + 1, f.y + 1, f.w - 2, f.h - 2, "#f6f2e2");
    px(sg, f.x + 2, f.y + 3, f.w - 5, 1, "#b9b3a2");
    px(sg, f.x + 2, f.y + 5, f.w - 7, 1, "#b9b3a2");
  }

  function fCabinet(f) {
    fShadow(f.x, f.y, f.w, f.h);
    px(sg, f.x, f.y, f.w, f.h, "#3b4553");
    px(sg, f.x + 1, f.y + 1, f.w - 2, f.h - 2, "#59667a");
    px(sg, f.x + 3, f.y + 3, f.w - 6, 1, "#78879c");
    for (var i = 0; i < 3; i++) {
      px(sg, f.x + 4 + i * ((f.w - 8) / 3), f.y + 6, 2, 4, "#2f3a49");
    }
    px(sg, f.x + 2, f.y + f.h - 3, f.w - 4, 1, "#2f3a49");
  }

  function fPlant(f) {
    var big = f.s === 1;
    var w = big ? 18 : 12, h = big ? 26 : 18, x = f.x, y = f.y;
    px(sg, x + 2, y + h, w - 3, 2, "rgba(6,10,16,.22)");
    /* 화분 */
    px(sg, x + 3, y + h - 8, w - 6, 8, "#8a4b32");
    px(sg, x + 4, y + h - 7, w - 8, 5, "#a85f40");
    px(sg, x + 3, y + h - 8, w - 6, 1, "#c0714f");
    /* 잎 */
    px(sg, x + Math.floor(w / 2) - 2, y + 4, 4, h - 10, "#2f7d4f");
    px(sg, x + 2, y + 6, w - 4, 4, "#2f7d4f");
    px(sg, x + 4, y + 2, w - 8, 4, "#3b8f5c");
    px(sg, x + 1, y + 9, 3, 3, "#3b8f5c");
    px(sg, x + w - 4, y + 9, 3, 3, "#3b8f5c");
    px(sg, x + 3, y + 4, 2, 2, "#57b878");
    px(sg, x + w - 6, y + 6, 2, 2, "#57b878");
  }

  function fBookshelf(f) {
    fShadow(f.x, f.y, f.w, f.h);
    px(sg, f.x, f.y, f.w, f.h, "#3f2a19");
    px(sg, f.x + 1, f.y + 1, f.w - 2, f.h - 2, "#5c3d24");
    var rnd = mulberry32(f.x * 7 + f.y);
    var colors = ["#c0603f", "#3f7fa8", "#d7a63f", "#5f9e6b", "#8a5fa8", "#c9853f", "#4f6f8f"];
    for (var s = 0; s < 2; s++) {
      var sy = f.y + 3 + s * 7;
      px(sg, f.x + 2, sy + 5, f.w - 4, 1, "#33200f");
      for (var bx = f.x + 3; bx < f.x + f.w - 4; bx += 3) {
        var hh = 3 + Math.floor(rnd() * 3);
        px(sg, bx, sy + 5 - hh, 2, hh, colors[Math.floor(rnd() * colors.length)]);
      }
    }
    px(sg, f.x + 1, f.y + 10, f.w - 2, 1, "#7a5330");
  }

  function fBoard(f) {
    fShadow(f.x, f.y, f.w, f.h, 0.16);
    px(sg, f.x, f.y, f.w, f.h, "#2b3a4a");
    px(sg, f.x + 1, f.y + 1, f.w - 2, f.h - 2, "#31465c");
    /* 막대 그래프 */
    var bars = [6, 10, 4, 12, 8, 14];
    for (var i = 0; i < bars.length; i++) {
      var bh = bars[i];
      px(sg, f.x + 6 + i * 8, f.y + f.h - 3 - bh, 5, bh, i % 2 ? "#6fe3c0" : "#8fd3ff");
    }
    px(sg, f.x + 4, f.y + f.h - 3, f.w - 8, 1, "#22303f");
  }

  function fWhiteboard(f) {
    fShadow(f.x, f.y, f.w, f.h, 0.14);
    px(sg, f.x, f.y, f.w, f.h, "#d8dde5");
    px(sg, f.x + 1, f.y + 1, f.w - 2, f.h - 2, "#f2f5f9");
    px(sg, f.x + 3, f.y + 4, 16, 1, "#4b7fb8");
    px(sg, f.x + 3, f.y + 7, 26, 1, "#9aa8b8");
    px(sg, f.x + 3, f.y + 10, 20, 1, "#9aa8b8");
    px(sg, f.x + 3, f.y + 16, 12, 8, "#ffe3a3");
    px(sg, f.x + 18, f.y + 16, 12, 8, "#c9e9d4");
    px(sg, f.x + 33, f.y + 16, 9, 8, "#f6c9d8");
    px(sg, f.x + 2, f.y + f.h - 3, f.w - 4, 2, "#b9c0ca");
  }

  function fCalendar(f) {
    fShadow(f.x, f.y, f.w, f.h, 0.14);
    px(sg, f.x, f.y, f.w, f.h, "#e8e4d6");
    px(sg, f.x + 1, f.y + 1, f.w - 2, 9, "#c95a4a");
    px(sg, f.x + 4, f.y + 4, 12, 1, "#fff4ef");
    for (var r = 0; r < 4; r++) {
      for (var c = 0; c < 6; c++) {
        px(sg, f.x + 4 + c * 7, f.y + 14 + r * 7, 5, 5, "#fbf8ee");
        px(sg, f.x + 4 + c * 7, f.y + 14 + r * 7, 5, 1, "#ddd8c8");
      }
    }
    px(sg, f.x + 11, f.y + 27, 6, 6, "#e05b4a");
    px(sg, f.x + 12, f.y + 28, 4, 4, "#fff2ee");
    px(sg, f.x + f.w - 5, f.y + 2, 1, 10, "#9aa0a8");
  }

  function fPhone(f) {
    px(sg, f.x, f.y, f.w, f.h, "#2c3542");
    px(sg, f.x + 1, f.y + 1, f.w - 2, f.h - 3, "#48566a");
    px(sg, f.x + 2, f.y + 2, 4, 3, "#9fd7ff");
    px(sg, f.x + 7, f.y + 2, 3, 1, "#c9d4e2");
    px(sg, f.x + 7, f.y + 4, 3, 1, "#c9d4e2");
    px(sg, f.x + 2, f.y + 6, f.w - 4, 1, "#1e2733");
  }

  function fSofa(f) {
    fShadow(f.x, f.y, f.w, f.h);
    px(sg, f.x, f.y, f.w, f.h, "#5c4a5f");
    px(sg, f.x + 1, f.y + 1, f.w - 2, f.h - 3, "#8a6f8e");
    px(sg, f.x + 2, f.y + 2, f.w - 4, 8, "#9c7ea1");
    px(sg, f.x + 4, f.y + 11, (f.w - 12) / 2, 14, "#a587a9");
    px(sg, f.x + 8 + (f.w - 12) / 2, f.y + 11, (f.w - 12) / 2, 14, "#a587a9");
    px(sg, f.x + 1, f.y + 9, 3, f.h - 11, "#6d5570");
    px(sg, f.x + f.w - 4, f.y + 9, 3, f.h - 11, "#6d5570");
    px(sg, f.x + 2, f.y + f.h - 3, f.w - 4, 2, "#4b3b4d");
  }

  function fTable(f) {
    fShadow(f.x, f.y, f.w, f.h);
    px(sg, f.x, f.y, f.w, f.h, "#6b4a30");
    px(sg, f.x + 1, f.y + 1, f.w - 2, f.h - 2, "#a97c50");
    px(sg, f.x + 3, f.y + 3, f.w - 6, 2, "#c3966a");
    /* 컵 */
    px(sg, f.x + 8, f.y + 7, 5, 4, "#f2ede0");
    px(sg, f.x + 13, f.y + 8, 1, 2, "#f2ede0");
    px(sg, f.x + 9, f.y + 7, 3, 1, "#6b4a32");
    px(sg, f.x + 26, f.y + 8, 6, 3, "#e5e0d2");
    px(sg, f.x + 27, f.y + 8, 4, 1, "#b5603f");
  }

  function fCounter(f) {
    fShadow(f.x, f.y, f.w, f.h);
    px(sg, f.x, f.y, f.w, f.h, "#4a5462");
    px(sg, f.x + 1, f.y + 1, f.w - 2, f.h - 2, "#67727f");
    for (var i = 0; i < f.w; i += 8) {
      px(sg, f.x + i, f.y + 1, 1, f.h - 2, "rgba(45,54,66,.35)");
    }
    for (var j = 0; j < f.h; j += 8) {
      px(sg, f.x + 1, f.y + j, f.w - 2, 1, "rgba(45,54,66,.35)");
    }
    px(sg, f.x, f.y, f.w, 4, "#8b98a8");
    px(sg, f.x, f.y + f.h - 3, f.w, 3, "#39424e");
  }

  function fCoffee(f) {
    px(sg, f.x, f.y, f.w, f.h, "#2a323d");
    px(sg, f.x + 1, f.y + 1, f.w - 2, f.h - 2, "#59636f");
    px(sg, f.x + 3, f.y + 3, f.w - 6, 6, "#1b222b");
    px(sg, f.x + 4, f.y + 4, f.w - 8, 4, "#54c9c1");
    px(sg, f.x + 4, f.y + 12, f.w - 8, 2, "#2c343f");
    px(sg, f.x + 6, f.y + 15, 4, 4, "#e8e2d4");
    px(sg, f.x + 13, f.y + 15, 4, 4, "#d8d2c4");
    px(sg, f.x + 3, f.y + 22, f.w - 6, 3, "#8a939f");
    blinkers.push({ x: f.x + f.w - 5, y: f.y + 4, c: "#5be08a", ph: Math.random() * 4 });
  }

  function fVending(f) {
    fShadow(f.x, f.y, f.w, f.h);
    px(sg, f.x, f.y, f.w, f.h, "#243040");
    px(sg, f.x + 1, f.y + 1, f.w - 2, f.h - 2, "#37485e");
    px(sg, f.x + 3, f.y + 3, f.w - 6, 22, "#152230");
    var cols = ["#e0574b", "#4f9fd8", "#f0c04a", "#67c98a"];
    for (var r = 0; r < 3; r++) {
      for (var c = 0; c < 3; c++) {
        px(sg, f.x + 5 + c * 8, f.y + 5 + r * 7, 5, 5, cols[(r * 3 + c) % cols.length]);
      }
    }
    px(sg, f.x + 3, f.y + 28, f.w - 6, 9, "#2b3a4c");
    px(sg, f.x + 5, f.y + 30, 6, 2, "#8fb6d6");
    px(sg, f.x + 5, f.y + 34, 14, 3, "#101a26");
    px(sg, f.x + 3, f.y + 40, f.w - 6, 4, "#1b2734");
  }

  function fShelf(f) {
    fShadow(f.x, f.y, f.w, f.h, 0.16);
    px(sg, f.x, f.y, f.w, f.h, "#4a3a2a");
    px(sg, f.x + 1, f.y + 1, f.w - 2, f.h - 2, "#6f563d");
    px(sg, f.x + 2, f.y + 7, f.w - 4, 1, "#3a2c1f");
    var cs = ["#e6e0d0", "#c9a227", "#8fb6d6", "#d88d8d", "#a8d8b0"];
    for (var i = 0; i < f.w - 8; i += 6) {
      px(sg, f.x + 4 + i, f.y + 3, 3, 4, cs[i % cs.length]);
    }
    px(sg, f.x + 2, f.y + f.h - 3, f.w - 4, 2, "#3a2c1f");
  }

  function fCooler(f) {
    fShadow(f.x, f.y, f.w, f.h, 0.16);
    px(sg, f.x, f.y + 8, f.w, f.h - 8, "#c8d2dd");
    px(sg, f.x + 1, f.y + 9, f.w - 2, f.h - 10, "#e3ebf4");
    px(sg, f.x + 2, f.y, f.w - 4, 10, "#9fd0e8");
    px(sg, f.x + 3, f.y + 1, f.w - 6, 8, "#bfe4f4");
    px(sg, f.x + 4, f.y + 16, 3, 3, "#5b9bc4");
    px(sg, f.x + f.w - 6, f.y + 16, 3, 3, "#c95a4a");
    px(sg, f.x + 1, f.y + f.h - 3, f.w - 2, 2, "#8b98a6");
  }

  function fServer(f) {
    fShadow(f.x, f.y, f.w, f.h);
    px(sg, f.x, f.y, f.w, f.h, "#1c242f");
    px(sg, f.x + 1, f.y + 1, f.w - 2, f.h - 2, "#2f3a49");
    for (var i = 0; i < 7; i++) {
      px(sg, f.x + 3, f.y + 3 + i * 6, f.w - 6, 3, "#232d3a");
      px(sg, f.x + 4, f.y + 4 + i * 6, f.w - 8, 1, "#3d4b5e");
    }
    for (var k = 0; k < 4; k++) {
      blinkers.push({
        x: f.x + f.w - 6,
        y: f.y + 5 + k * 12,
        c: k % 2 ? "#5be08a" : "#ffd166",
        ph: Math.random() * 5
      });
    }
    px(sg, f.x, f.y + f.h - 3, f.w, 3, "#151d26");
  }

  function fPoster(f) {
    px(sg, f.x - 1, f.y - 1, f.w + 2, f.h + 2, "#20293a");
    px(sg, f.x, f.y, f.w, f.h, f.c || "#e8ecf2");
    px(sg, f.x + 2, f.y + 2, f.w - 4, 3, "#4b7fb8");
    px(sg, f.x + 2, f.y + 7, f.w - 9, 1, "#a8b4c4");
    px(sg, f.x + 2, f.y + 9, f.w - 6, 1, "#a8b4c4");
    px(sg, f.x + 3, f.y + f.h - 4, 6, 2, "#e0b45a");
  }

  function fClock(f) {
    px(sg, f.x, f.y, f.w, f.h, "#222c3a");
    px(sg, f.x + 1, f.y + 1, f.w - 2, f.h - 2, "#d8dde5");
    px(sg, f.x + 2, f.y + 2, f.w - 4, f.h - 4, "#fdfcf6");
    px(sg, f.x + Math.floor(f.w / 2), f.y + 3, 1, 3, "#26303f");
    px(sg, f.x + Math.floor(f.w / 2) + 1, f.y + Math.floor(f.h / 2), 2, 1, "#26303f");
    px(sg, f.x + Math.floor(f.w / 2), f.y + 9, 1, 1, "#d0554a");
  }

  function fRunner(f) {
    var x = f.x, y = f.y, w = f.w, h = f.h;
    px(sg, x + 2, y, w - 4, h, shade(f.c, -14));
    px(sg, x, y + 2, w, h - 4, shade(f.c, -14));
    px(sg, x + 2, y + 2, w - 4, h - 4, f.c);
    px(sg, x + 2, y + 2, w - 4, 1, shade(f.c, 34));
    px(sg, x + 2, y + h - 3, w - 4, 1, shade(f.c, 34));
    for (var i = 9; i < w - 9; i += 14) {
      px(sg, x + i, y + Math.floor(h / 2) - 2, 2, 1, shade(f.c, 30));
      px(sg, x + i + 1, y + Math.floor(h / 2) - 1, 2, 2, shade(f.c, 30));
      px(sg, x + i, y + Math.floor(h / 2) + 1, 2, 1, shade(f.c, 30));
    }
  }

  function fLamp(f) {
    px(sg, f.x + 2, f.y + f.h - 2, f.w - 4, 2, "rgba(6,10,16,.25)");
    px(sg, f.x + Math.floor(f.w / 2) - 1, f.y + 8, 2, f.h - 10, "#4c5867");
    px(sg, f.x + Math.floor(f.w / 2) - 3, f.y + f.h - 4, 6, 3, "#3c4756");
    px(sg, f.x + 1, f.y, f.w - 2, 8, "#f0e0b0");
    px(sg, f.x + 2, f.y + 1, f.w - 4, 6, "#ffeec2");
    px(sg, f.x, f.y + 7, f.w, 1, "#c9b47e");
  }

  function fTableRound(f) {
    var cx = f.x + Math.floor(f.w / 2), cy = f.y + Math.floor(f.h / 2);
    px(sg, f.x + 3, f.y + f.h, f.w - 6, 2, "rgba(6,10,16,.20)");
    px(sg, cx - 12, cy - 6, 24, 12, "#6b4a30");
    px(sg, cx - 11, cy - 5, 22, 10, "#a97c50");
    px(sg, cx - 9, cy - 4, 18, 8, "#bb8d61");
    px(sg, cx - 5, cy - 2, 5, 4, "#f2ede0");
    px(sg, cx + 3, cy, 4, 3, "#e5e0d2");
  }

  function fFrame(f) {
    px(sg, f.x, f.y, f.w, f.h, "#2c3543");
    px(sg, f.x + 1, f.y + 1, f.w - 2, f.h - 2, f.c);
    px(sg, f.x + 3, f.y + 3, f.w - 6, f.h - 6, "#1d3a52");
    px(sg, f.x + 5, f.y + 5, f.w - 12, 1, "#8fd3ff");
    px(sg, f.x + 5, f.y + 7, f.w - 16, 1, "#3f7ea8");
  }

  var PAINTERS = {
    rug: fRug, desk: fDesk, chair: fChair, monitor: fMonitor, papers: fPapers,
    cabinet: fCabinet, plant: fPlant, bookshelf: fBookshelf, board: fBoard,
    whiteboard: fWhiteboard, calendar: fCalendar, phone: fPhone, sofa: fSofa,
    table: fTable, counter: fCounter, coffee: fCoffee, vending: fVending,
    shelf: fShelf, cooler: fCooler, server: fServer, frame: fFrame,
    poster: fPoster, clock: fClock, lamp: fLamp, roundtable: fTableRound, runner: fRunner
  };

  var LAYER = {
    rug: 0, runner: 0, frame: 1, poster: 1, clock: 1, board: 1, whiteboard: 1, calendar: 1,
    desk: 2, chair: 2, monitor: 3, papers: 3, phone: 3,
    cabinet: 4, bookshelf: 4, server: 4, plant: 4, sofa: 4,
    table: 4, roundtable: 4, counter: 4, coffee: 4, vending: 4, shelf: 4, cooler: 4, lamp: 4
  };

  (function paintScene() {
    px(sg, 0, 0, SCENE_W, SCENE_H, "#090f17");
    /* 바닥 */
    floorRect(CORRIDOR, "corridor", 21);
    Object.keys(MAP).forEach(function (k, i) {
      floorRect(MAP[k], MAP[k].floor, 31 + i * 7);
    });
    doorPass();
    wallPass();
    /* 가구 (레이어 순) */
    FURNITURE
      .map(function (f, i) { return { f: f, i: i, l: LAYER[f.t] == null ? 2 : LAYER[f.t] }; })
      .sort(function (a, b) { return a.l - b.l || a.i - b.i; })
      .forEach(function (o) {
        var p = PAINTERS[o.f.t];
        if (p) p(o.f);
      });
    /* 방 이름은 화면 좌표로 따로 그린다 */
  })();

  /* ===================== 3-b. 3D 조명 · 그림자 오버레이 ===================== */

  /* 캐릭터와 이질감이 없도록 배경·가구에도 부드러운 빛·그림자를 얹는다.
     픽셀 바탕은 그대로 두고, 안티앨리어싱된 반투명 레이어를 3배 해상도로 한 번만 구워 쓴다. */
  var overlayCanvas = document.createElement("canvas");
  var OVL_S = 3;
  overlayCanvas.width = SCENE_W * OVL_S;
  overlayCanvas.height = SCENE_H * OVL_S;

  var FUR3D = {
    desk: 1, cabinet: 1, chair: 1, sofa: 1, table: 1, roundtable: 1, counter: 1,
    vending: 1, cooler: 1, server: 1, bookshelf: 1, shelf: 1, plant: 1,
    board: 1, whiteboard: 1, calendar: 1, lamp: 1, coffee: 1
  };

  function furBox(f) {
    var w = f.w || (f.t === "plant" ? (f.s === 1 ? 18 : 12) : 16);
    var h = f.h || (f.t === "plant" ? (f.s === 1 ? 26 : 18) : 16);
    return { x: f.x, y: f.y, w: w, h: h };
  }

  function buildScene3D() {
    var g = overlayCanvas.getContext("2d");
    g.setTransform(OVL_S, 0, 0, OVL_S, 0, 0);
    g.clearRect(0, 0, SCENE_W, SCENE_H);

    /* --- 방별 조명: 위는 밝고 아래는 어둡게 + 중앙 스포트라이트 --- */
    Object.keys(MAP).forEach(function (k) {
      var m = MAP[k];
      var x0 = m.cols[0] * TILE, y0 = m.rows[0] * TILE;
      var w = (m.cols[1] - m.cols[0] + 1) * TILE, h = (m.rows[1] - m.rows[0] + 1) * TILE;

      var lit = g.createLinearGradient(0, y0, 0, y0 + h);
      lit.addColorStop(0, "rgba(255,248,228,.09)");
      lit.addColorStop(0.42, "rgba(255,248,228,.03)");
      lit.addColorStop(1, "rgba(4,8,16,.12)");
      g.fillStyle = lit;
      g.fillRect(x0, y0, w, h);

      var spot = g.createRadialGradient(x0 + w * 0.5, y0 + h * 0.40, 4, x0 + w * 0.5, y0 + h * 0.40, Math.max(w, h) * 0.60);
      spot.addColorStop(0, "rgba(255,252,240,.09)");
      spot.addColorStop(1, "rgba(255,252,240,0)");
      g.fillStyle = spot;
      g.fillRect(x0, y0, w, h);

      /* 벽에 붙은 쪽 접지 음영 */
      var top = g.createLinearGradient(0, y0, 0, y0 + 13);
      top.addColorStop(0, "rgba(3,7,13,.30)");
      top.addColorStop(1, "rgba(3,7,13,0)");
      g.fillStyle = top;
      g.fillRect(x0, y0, w, 13);

      var left = g.createLinearGradient(x0, 0, x0 + 10, 0);
      left.addColorStop(0, "rgba(3,7,13,.20)");
      left.addColorStop(1, "rgba(3,7,13,0)");
      g.fillStyle = left;
      g.fillRect(x0, y0, 10, h);

      var right = g.createLinearGradient(x0 + w, 0, x0 + w - 10, 0);
      right.addColorStop(0, "rgba(3,7,13,.22)");
      right.addColorStop(1, "rgba(3,7,13,0)");
      g.fillStyle = right;
      g.fillRect(x0 + w - 10, y0, 10, h);
    });

    /* 복도 조명 */
    (function () {
      var m = CORRIDOR;
      var x0 = m.cols[0] * TILE, y0 = m.rows[0] * TILE;
      var w = (m.cols[1] - m.cols[0] + 1) * TILE, h = (m.rows[1] - m.rows[0] + 1) * TILE;
      var gr = g.createLinearGradient(0, y0, 0, y0 + h);
      gr.addColorStop(0, "rgba(4,8,16,.22)");
      gr.addColorStop(0.45, "rgba(225,240,255,.05)");
      gr.addColorStop(1, "rgba(4,8,16,.20)");
      g.fillStyle = gr;
      g.fillRect(x0, y0, w, h);
    })();

    /* --- 가구 접지 그림자 + 상단 하이라이트 + 측면 음영 --- */
    FURNITURE.forEach(function (f) {
      var b = furBox(f);
      if (f.t === "rug" || f.t === "runner") {
        var rg0 = g.createLinearGradient(0, b.y, 0, b.y + b.h);
        rg0.addColorStop(0, "rgba(255,255,255,.10)");
        rg0.addColorStop(0.5, "rgba(255,255,255,0)");
        rg0.addColorStop(1, "rgba(0,0,0,.20)");
        g.fillStyle = rg0;
        roundRect(g, b.x, b.y, b.w, b.h, 3);
        g.fill();
        g.strokeStyle = "rgba(255,255,255,.11)";
        g.lineWidth = 0.6;
        roundRect(g, b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1, 3);
        g.stroke();
        return;
      }
      if (!FUR3D[f.t]) return;

      /* 접지 그림자 */
      var cx = b.x + b.w / 2 + 1.6, cy = b.y + b.h - 1.2;
      var rr = Math.max(b.w, b.h) * 0.50 + 2.5;
      g.save();
      g.translate(cx, cy);
      g.scale(1, 0.36);
      var sh = g.createRadialGradient(0, 0, 0.5, 0, 0, rr);
      sh.addColorStop(0, "rgba(2,5,10,.32)");
      sh.addColorStop(0.58, "rgba(2,5,10,.14)");
      sh.addColorStop(1, "rgba(2,5,10,0)");
      g.fillStyle = sh;
      g.beginPath(); g.arc(0, 0, rr, 0, Math.PI * 2); g.fill();
      g.restore();

      /* 상단 하이라이트 (빛이 위에서 든다) */
      var hi = g.createLinearGradient(0, b.y - 0.8, 0, b.y + 3.6);
      hi.addColorStop(0, "rgba(255,255,255,.24)");
      hi.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = hi;
      roundRect(g, b.x + 0.6, b.y, Math.max(1, b.w - 1.2), Math.min(4, b.h * 0.55), 1.4);
      g.fill();

      /* 오른쪽·아래쪽 음영 */
      var shd = g.createLinearGradient(b.x + b.w - 4, 0, b.x + b.w, 0);
      shd.addColorStop(0, "rgba(0,0,0,0)");
      shd.addColorStop(1, "rgba(0,0,0,.20)");
      g.fillStyle = shd;
      g.fillRect(b.x + b.w - 4, b.y + 1, 4, Math.max(0, b.h - 2));

      var bot = g.createLinearGradient(0, b.y + b.h - 3, 0, b.y + b.h);
      bot.addColorStop(0, "rgba(0,0,0,0)");
      bot.addColorStop(1, "rgba(0,0,0,.20)");
      g.fillStyle = bot;
      g.fillRect(b.x + 1, b.y + Math.max(0, b.h - 3), Math.max(0, b.w - 2), 3);
    });

    /* --- 재질별 반사광 --- */
    FURNITURE.forEach(function (f) {
      var b = furBox(f);
      if (f.t === "monitor") {
        var mg = g.createLinearGradient(b.x, b.y, b.x + b.w, b.y + b.h);
        mg.addColorStop(0, "rgba(255,255,255,.34)");
        mg.addColorStop(0.34, "rgba(255,255,255,.06)");
        mg.addColorStop(1, "rgba(0,0,0,.26)");
        g.fillStyle = mg;
        roundRect(g, b.x, b.y, b.w, b.h, 1.6);
        g.fill();
        g.strokeStyle = "rgba(190,232,255,.22)";
        g.lineWidth = 0.5;
        roundRect(g, b.x + 0.3, b.y + 0.3, b.w - 0.6, b.h - 0.6, 1.6);
        g.stroke();
      } else if (f.t === "coffee" || f.t === "vending" || f.t === "cooler" || f.t === "server") {
        var met = g.createLinearGradient(b.x, 0, b.x + b.w, 0);
        met.addColorStop(0, "rgba(255,255,255,.20)");
        met.addColorStop(0.45, "rgba(255,255,255,.04)");
        met.addColorStop(1, "rgba(0,0,0,.22)");
        g.fillStyle = met;
        roundRect(g, b.x, b.y, b.w, b.h, 1.6);
        g.fill();
        g.strokeStyle = "rgba(230,245,255,.16)";
        g.lineWidth = 0.45;
        roundRect(g, b.x + 0.4, b.y + 0.4, b.w - 0.8, b.h - 0.8, 1.6);
        g.stroke();
      } else if (f.t === "sofa") {
        var sf = g.createLinearGradient(0, b.y, 0, b.y + b.h);
        sf.addColorStop(0, "rgba(255,255,255,.18)");
        sf.addColorStop(0.42, "rgba(255,255,255,.02)");
        sf.addColorStop(1, "rgba(0,0,0,.24)");
        g.fillStyle = sf;
        roundRect(g, b.x + 1, b.y + 1, b.w - 2, b.h - 2, 5);
        g.fill();
        g.strokeStyle = "rgba(255,255,255,.13)";
        g.lineWidth = 0.6;
        roundRect(g, b.x + 2.5, b.y + 2.5, b.w - 5, b.h - 5, 4);
        g.stroke();
      } else if (f.t === "desk") {
        var wd = g.createLinearGradient(b.x, b.y, b.x + b.w * 0.7, b.y + b.h);
        wd.addColorStop(0, "rgba(255,236,200,.14)");
        wd.addColorStop(0.5, "rgba(255,236,200,.02)");
        wd.addColorStop(1, "rgba(70,40,15,.20)");
        g.fillStyle = wd;
        roundRect(g, b.x + 1.5, b.y + 1.5, b.w - 3, b.h - 4, 2.5);
        g.fill();
        g.strokeStyle = "rgba(255,225,180,.16)";
        g.lineWidth = 0.5;
        g.beginPath();
        g.moveTo(b.x + 3, b.y + 2.9);
        g.lineTo(b.x + b.w - 3, b.y + 2.9);
        g.stroke();
      } else if (f.t === "plant") {
        var pxp = b.x + b.w / 2, pyp = b.y + b.h * 0.42;
        var pl = g.createRadialGradient(pxp - 2, pyp - 3, 1, pxp, pyp, 11);
        pl.addColorStop(0, "rgba(180,255,190,.22)");
        pl.addColorStop(1, "rgba(180,255,190,0)");
        g.fillStyle = pl;
        g.beginPath(); g.arc(pxp, pyp, 11, 0, Math.PI * 2); g.fill();
      } else if (f.t === "bookshelf" || f.t === "shelf") {
        var bs = g.createLinearGradient(0, b.y, 0, b.y + b.h);
        bs.addColorStop(0, "rgba(255,235,205,.13)");
        bs.addColorStop(1, "rgba(0,0,0,.16)");
        g.fillStyle = bs;
        roundRect(g, b.x + 0.8, b.y + 0.8, b.w - 1.6, b.h - 1.6, 1.4);
        g.fill();
      }
    });

    /* --- 벽 윗면 하이라이트 (입체 벽) --- */
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        if (!isWall(c, r)) continue;
        if (isWall(c, r + 1)) continue;
        var wx = c * TILE, wy = r * TILE;
        var wg = g.createLinearGradient(0, wy, 0, wy + TILE);
        wg.addColorStop(0, "rgba(255,255,255,.10)");
        wg.addColorStop(0.5, "rgba(255,255,255,.02)");
        wg.addColorStop(1, "rgba(0,0,0,.18)");
        g.fillStyle = wg;
        g.fillRect(wx, wy, TILE, TILE);
      }
    }

    /* --- 바닥 반사광 (따뜻한 창빛) --- */
    var sun = g.createLinearGradient(SCENE_W * 0.55, 0, SCENE_W * 0.9, SCENE_H);
    sun.addColorStop(0, "rgba(255,240,205,.06)");
    sun.addColorStop(1, "rgba(255,240,205,0)");
    g.fillStyle = sun;
    g.fillRect(0, 0, SCENE_W, SCENE_H);
  }

  buildScene3D();

  /* ===================== 4. 캐릭터 ===================== */

  var PAL = {
    jarvis: { look: "jarvis", skin: "#ffe2c6", hair: "#8fdcff", hair2: "#4aa8e0", shirt: "#2f6f9e", shirt2: "#22536f", pants: "#26415a", shoe: "#16212e", accent: "#8fdcff", accent2: "#4aa8e0", phase: 0.0 },
    research: { look: "research", skin: "#f6d9bb", hair: "#333f52", hair2: "#232c3c", shirt: "#2f9d84", shirt2: "#227a66", pants: "#2a3b46", shoe: "#1a252f", accent: "#6fe3c0", accent2: "#2f9d84", phase: 1.3 },
    comms: { look: "comms", skin: "#f3d3ae", hair: "#5d3c22", hair2: "#432a17", shirt: "#c98b2e", shirt2: "#a06c1f", pants: "#3b3126", shoe: "#241c16", accent: "#ffd166", accent2: "#c98b2e", phase: 2.4 },
    care: { look: "care", skin: "#fbdcc1", hair: "#e2779f", hair2: "#c75c86", shirt: "#b3607f", shirt2: "#8f4a66", pants: "#3a2a33", shoe: "#2a1d24", accent: "#ffb0c8", accent2: "#e2779f", phase: 3.6 },
    gemini: { look: "gemini", skin: "#ffe4cc", hair: "#7aa2ff", hair2: "#4f74e8", shirt: "#3b5bdb", shirt2: "#2b44a8", pants: "#23304d", shoe: "#141d30", accent: "#9ad8ff", accent2: "#7aa2ff", phase: 4.5 },
    groq: { look: "groq", skin: "#f8d8bc", hair: "#ff9248", hair2: "#d96b27", shirt: "#2b3648", shirt2: "#1d2533", pants: "#202836", shoe: "#121822", accent: "#ff9248", accent2: "#e2432b", phase: 5.2 },
    claude: { look: "claude", skin: "#f7dcc2", hair: "#7a4b33", hair2: "#4f2f20", shirt: "#b8663f", shirt2: "#8f4a2c", pants: "#4a352a", shoe: "#2a1c14", accent: "#f0a273", accent2: "#c46a3a", phase: 6.1 },
    chatgpt: { look: "chatgpt", skin: "#f3d7b8", hair: "#1f3a32", hair2: "#12241f", shirt: "#0f6b4f", shirt2: "#0a4c38", pants: "#1d2f2a", shoe: "#0f1a17", accent: "#3ddc97", accent2: "#0f8a63", phase: 7.4 }
  };

  var AGENTS = [
    {
      id: "jarvis", name: "자비스", role: "비서실장 · 총괄", room: "ceo",
      seat: { x: 136, y: 66 }, approach: { c: 8, r: 3 }, spawn: { c: 8, r: 6 },
      bubbles: ["🫡 보고 대기", "📋 지시 정리", "📊 보고 취합"],
      wander: [{ c: 4, r: 7 }, { c: 12, r: 8 }, { c: 8, r: 11 }, { c: 20, r: 11 }, { c: 24, r: 7 }],
      pal: PAL.jarvis
    },
    {
      id: "research", name: "리서치 비서", role: "자료조사 · 증시/콘텐츠", room: "research",
      seat: { x: 352, y: 66 }, approach: { c: 22, r: 3 }, spawn: { c: 22, r: 7 },
      bubbles: ["💻 조사중", "📝 문서작성", "📈 지표 확인"],
      wander: [{ c: 20, r: 8 }, { c: 28, r: 7 }, { c: 31, r: 11 }, { c: 22, r: 2 }, { c: 31, r: 2 }],
      pal: PAL.research
    },
    {
      id: "comms", name: "일정 비서", role: "일정·통신 · 행정", room: "comms",
      seat: { x: 88, y: 290 }, approach: { c: 5, r: 17 }, spawn: { c: 5, r: 20 },
      bubbles: ["📅 일정정리", "☎ 통신 확인", "🗂 행정 서류"],
      wander: [{ c: 3, r: 17 }, { c: 11, r: 17 }, { c: 9, r: 21 }, { c: 12, r: 14 }, { c: 12, r: 11 }],
      pal: PAL.comms
    },
    {
      id: "care", name: "케어 비서", role: "지원·케어 · 백업", room: "lounge",
      seat: { x: 536, y: 296 }, approach: { c: 33, r: 18 }, spawn: { c: 33, r: 20 },
      seatType: "rest",
      bubbles: ["☕ 휴식중", "🎧 충전 중", "🌿 숨 고르기"],
      wander: [{ c: 21, r: 18 }, { c: 26, r: 21 }, { c: 31, r: 20 }, { c: 33, r: 14 }, { c: 20, r: 11 }],
      pal: PAL.care
    },
    {
      id: "gemini", name: "제미나이 Pro", role: "수석 전략·구조 고문 (8K 추론)", room: "research",
      seat: { x: 464, y: 66 }, approach: { c: 29, r: 3 }, spawn: { c: 27, r: 7 },
      bubbles: ["💎 브레인 대기", "🧠 가설 구상", "✨ 질문 환영"],
      wander: [{ c: 27, r: 7 }, { c: 28, r: 6 }, { c: 20, r: 11 }, { c: 29, r: 2 }],
      pal: PAL.gemini
    },
    {
      id: "groq", name: "그록 120B", role: "레드팀·실전 검증 고문 (High)", room: "lounge",
      seat: { x: 428, y: 276 }, approach: { c: 26, r: 17 }, spawn: { c: 25, r: 17 },
      seatType: "rest",
      bubbles: ["⚡ 반박 장전", "🔍 팩트 검증", "🎯 Crux 탐색"],
      wander: [{ c: 26, r: 17 }, { c: 21, r: 18 }, { c: 28, r: 7 }, { c: 24, r: 11 }],
      pal: PAL.groq
    },
    {
      id: "claude", name: "클로드", role: "전제·윤리·장기 리스크 고문", room: "research",
      seat: { x: 520, y: 66 }, approach: { c: 32, r: 3 }, spawn: { c: 32, r: 9 },
      bubbles: ["📐 전제 검토", "🖋 구조 노트", "⚖ 장기 리스크"],
      wander: [{ c: 32, r: 3 }, { c: 30, r: 9 }, { c: 27, r: 9 }, { c: 24, r: 8 }, { c: 34, r: 2 }],
      pal: PAL.claude
    },
    {
      id: "chatgpt", name: "챗GPT", role: "균형 비교·실행 정리 고문", room: "lounge",
      seat: { x: 328, y: 242 }, approach: { c: 20, r: 14 }, spawn: { c: 20, r: 18 },
      bubbles: ["✅ 장단점 정리", "📋 실행 체크", "⚖ 균형 비교"],
      wander: [{ c: 21, r: 14 }, { c: 24, r: 18 }, { c: 22, r: 17 }, { c: 20, r: 18 }, { c: 26, r: 16 }],
      pal: PAL.chatgpt
    }
  ];

  var REPORT_TILE = { c: 9, r: 6 };   /* 대표실, 대표 책상 앞 */
  var SPEED = 36;
  var pendingReports = 0;

  var chars = [];

  AGENTS.forEach(function (a, i) {
    var ch = {};
    Object.keys(a).forEach(function (k) { ch[k] = a[k]; });
    ch.x = a.spawn.c * TILE + TILE / 2;
    ch.y = a.spawn.r * TILE + TILE / 2;
    ch.mode = "idle";
    ch.dir = "down";
    ch.bph = i * 1.37 + 0.4;
    ch.nextGreet = nowMs() + 2500 + i * 900;
    ch.walkPhase = 0;
    ch.path = [];
    ch.onArrive = null;
    ch.bubble = null;
    ch.bubbleUntil = 0;
    ch.nextThink = nowMs() + 700 + i * 450;
    ch.working = false;
    chars.push(ch);
  });

  function charById(id) {
    for (var i = 0; i < chars.length; i++) if (chars[i].id === id) return chars[i];
    return null;
  }

  function tileOf(ch) { return { c: Math.floor(ch.x / TILE), r: Math.floor(ch.y / TILE) }; }

  /* --- BFS 길찾기 --- */
  function nearestWalkable(c, r) {
    if (!isWall(c, r)) return { c: c, r: r };
    var best = null, bestD = 1e9;
    for (var i = 0; i < walkableList.length; i++) {
      var w = walkableList[i];
      var d = (w.c - c) * (w.c - c) + (w.r - r) * (w.r - r);
      if (d < bestD) { bestD = d; best = w; }
    }
    return best;
  }

  function findPath(sc, sr, tc, tr) {
    if (isWall(tc, tr)) return null;
    var s0 = nearestWalkable(sc, sr);
    if (!s0) return null;
    var start = idx(s0.c, s0.r), goal = idx(tc, tr);
    if (start === goal) return [];
    var prev = new Int32Array(COLS * ROWS).fill(-1);
    var seen = new Uint8Array(COLS * ROWS);
    var q = [start];
    seen[start] = 1;
    var head = 0, found = false;

    while (head < q.length) {
      var cur = q[head++];
      if (cur === goal) { found = true; break; }
      var cx = cur % COLS, cy = (cur - cx) / COLS;
      var nb = [[cx, cy - 1], [cx + 1, cy], [cx, cy + 1], [cx - 1, cy]];
      for (var k = 0; k < 4; k++) {
        var nx = nb[k][0], ny = nb[k][1];
        if (isWall(nx, ny)) continue;
        var ni = idx(nx, ny);
        if (seen[ni]) continue;
        seen[ni] = 1;
        prev[ni] = cur;
        q.push(ni);
      }
    }
    if (!found) return null;

    var out = [];
    var c2 = goal;
    while (c2 !== start) {
      var cx2 = c2 % COLS, cy2 = (c2 - cx2) / COLS;
      out.push({ c: cx2, r: cy2 });
      c2 = prev[c2];
      if (c2 < 0) return null;
    }
    out.reverse();
    return out;
  }

  function walkToTile(ch, to, onArrive) {
    var t = tileOf(ch);
    var path = findPath(t.c, t.r, to.c, to.r);
    if (path == null) return false;
    ch.path = path.map(function (p) { return { x: p.c * TILE + TILE / 2, y: p.r * TILE + TILE / 2 }; });
    ch.mode = "walk";
    ch.onArrive = onArrive || null;
    return true;
  }

  function stepTo(ch, pt, onArrive) {
    ch.path = [{ x: pt.x, y: pt.y }];
    ch.mode = "walk";
    ch.onArrive = onArrive || null;
  }

  function setBubble(ch, text, ms) {
    ch.bubble = { text: text };
    ch.bubbleUntil = nowMs() + (ms || 3000);
  }

  function bubbleText(ch, tSec) {
    if (ch.bubble && nowMs() < ch.bubbleUntil) return ch.bubble.text;
    if (ch.mode !== "walk") {
      var active = activeTaskIn(ch.room);
      if (active) return active.Status === "running" ? "⚙ 처리 중" : "📥 대기 중";
    }
    if (ch.mode === "walk") return "🚶 이동 중";
    if (ch.mode === "sit") return ch.bubbles[Math.floor(tSec / 7) % ch.bubbles.length];
    if (ch.mode === "stand") return ch.bubbles[Math.floor(tSec / 9) % ch.bubbles.length];
    return ch.bubbles[Math.floor(tSec / 11) % ch.bubbles.length];
  }

  /* 마지막 글자의 받침 유무로 조사를 고른다 — '명왕서브봇가' 대신 '명왕서브봇이' (M-6) */
  function josa(word, withFinal, withoutFinal) {
    var s = String(word || "").split("\n")[0].replace(/[\s"'’”)\]}·.,!?~]+$/, "");
    var code = s ? s.charCodeAt(s.length - 1) : 0;
    var final = code >= 0xac00 && code <= 0xd7a3 ? (code - 0xac00) % 28 !== 0 : false;
    return final ? withFinal : withoutFinal;
  }
  /* 주격 조사 — 이름 뒤에 붙여 쓴다 */
  function subject(word) { return josa(word, "이", "가"); }

  function settleSeat(ch, bubble, holdMs) {
    if (ch.seatType === "rest") {
      ch.mode = "stand"; ch.dir = "up"; ch.working = true;
    } else {
      ch.mode = "sit"; ch.dir = "up"; ch.working = true;
    }
    if (bubble) setBubble(ch, bubble, holdMs || 15000);
    ch.nextThink = nowMs() + (holdMs || 15000);
  }

  function goSeat(ch, bubble, holdMs) {
    if (ch.mode === "sit" || ch.mode === "stand") {
      settleSeat(ch, bubble, holdMs);
      return;
    }
    /* 맵이 화면 밖 1×1로 숨겨져 있으면 렌더 루프가 돌지 않아 걷기가 끝나지 않는다(H3).
       이때는 길찾기 없이 곧바로 자리에 앉혀 '🚶 이동 중'에 영구히 머무는 상태를 막는다. */
    if (!stageVisible) {
      ch.path = [];
      ch.x = ch.seat.x;
      ch.y = ch.seat.y;
      settleSeat(ch, bubble, holdMs);
      return;
    }
    var t = tileOf(ch);
    var path = findPath(t.c, t.r, ch.approach.c, ch.approach.r);
    if (path == null) {
      ch.x = ch.approach.c * TILE + TILE / 2;
      ch.y = ch.approach.r * TILE + TILE / 2;
      stepTo(ch, ch.seat, function () { settleSeat(ch, bubble, holdMs); });
      return;
    }
    ch.path = path.map(function (p) { return { x: p.c * TILE + TILE / 2, y: p.r * TILE + TILE / 2 }; });
    ch.mode = "walk";
    ch.dir = "up";
    ch.onArrive = function () {
      stepTo(ch, ch.seat, function () { settleSeat(ch, bubble, holdMs); });
    };
  }

  function leaveSeat(ch, cb) {
    var pt = { x: ch.approach.c * TILE + TILE / 2, y: ch.approach.r * TILE + TILE / 2 };
    ch.working = false;
    stepTo(ch, pt, cb);
  }

  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

  function routine(ch) {
    if (ch.mode === "walk") return;
    /* 보고가 들어오는 동안은 비서실장이 자리를 지킨다 */
    if (ch.id === "jarvis" && pendingReports > 0) {
      ch.nextThink = nowMs() + 1500;
      return;
    }
    if (ch.mode === "sit" || ch.mode === "stand") {
      leaveSeat(ch, function () { routineFree(ch); });
      return;
    }
    routineFree(ch);
  }

  function routineFree(ch) {
    var r = Math.random();
    if (r < 0.55) { goSeat(ch); return; }
    if (r < 0.85) {
      var spot = pick(ch.wander);
      if (isWall(spot.c, spot.r)) { ch.nextThink = nowMs() + 2500; return; }
      var ok = walkToTile(ch, spot, function () {
        ch.mode = "idle";
        ch.dir = "down";
        setBubble(ch, pick(ch.bubbles), 2800);
        ch.nextThink = nowMs() + 2600 + Math.random() * 2600;
      });
      if (!ok) ch.nextThink = nowMs() + 2200;
      return;
    }
    ch.mode = "idle";
    setBubble(ch, pick(ch.bubbles), 3200);
    ch.nextThink = nowMs() + 3400 + Math.random() * 2600;
  }

  /* --- 이동 --- */
  function updateWalk(ch, dt) {
    if (!ch.path.length) { finishWalk(ch); return; }
    var tgt = ch.path[0];
    var dx = tgt.x - ch.x, dy = tgt.y - ch.y;
    var dist = Math.sqrt(dx * dx + dy * dy);
    var step = SPEED * dt;
    if (dist <= step) {
      ch.x = tgt.x; ch.y = tgt.y;
      ch.path.shift();
      ch.walkPhase += Math.max(1, dist) / 9;
      if (!ch.path.length) finishWalk(ch);
      else if (Math.abs(dx) > Math.abs(dy)) ch.dir = dx > 0 ? "right" : "left";
      else ch.dir = dy > 0 ? "down" : "up";
    } else {
      ch.x += (dx / dist) * step;
      ch.y += (dy / dist) * step;
      ch.walkPhase += step / 4.5;
      if (Math.abs(dx) > Math.abs(dy)) ch.dir = dx > 0 ? "right" : "left";
      else ch.dir = dy > 0 ? "down" : "up";
    }
  }

  function finishWalk(ch) {
    ch.path = [];
    var cb = ch.onArrive;
    ch.onArrive = null;
    if (cb) cb();
    else {
      ch.mode = "idle";
      ch.nextThink = nowMs() + 2500 + Math.random() * 3000;
    }
  }

  /* ===================== 5. 캐릭터 (3D 벡터 렌더) ===================== */

  /* 캐릭터는 16px 도트 대신 '논리 좌표 위의 곡선·그라디언트'로 그린다.
     캔버스 변환(화면배율 × DPR) 위에서 그려지므로 어떤 해상도에서도 안 깨진다. */
  var animT = 0;
  var _rgbCache = {};

  function rgbOf(hex) {
    var key = String(hex || "#888888");
    if (_rgbCache[key]) return _rgbCache[key];
    var h = key.replace("#", "");
    if (h.length === 3) h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2);
    var n = parseInt(h, 16);
    if (isNaN(n)) n = 0x888888;
    var o = { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
    _rgbCache[key] = o;
    return o;
  }
  function mixHex(a, b, t) {
    var A = rgbOf(a), B = rgbOf(b);
    return "rgb(" + Math.round(A.r + (B.r - A.r) * t) + "," +
      Math.round(A.g + (B.g - A.g) * t) + "," +
      Math.round(A.b + (B.b - A.b) * t) + ")";
  }
  function lightC(c, t) { return mixHex(c, "#ffffff", t); }
  function darkC(c, t) { return mixHex(c, "#060a12", t); }
  function rgbaC(c, a) { var o = rgbOf(c); return "rgba(" + o.r + "," + o.g + "," + o.b + "," + a + ")"; }

  /* 부드러운 원형 그라디언트 (타원은 스케일로) */
  function softDisc(g, cx, cy, rx, ry, c0, c1) {
    g.save();
    g.translate(cx, cy);
    g.scale(1, ry / rx);
    var gr = g.createRadialGradient(0, 0, 0.2, 0, 0, rx);
    gr.addColorStop(0, c0);
    gr.addColorStop(1, c1);
    g.fillStyle = gr;
    g.beginPath(); g.arc(0, 0, rx, 0, Math.PI * 2); g.fill();
    g.restore();
  }

  /* 그라디언트 캐시 — 매 프레임 새로 만들지 않는다(같은 ctx·같은 도형 좌표면 재사용)
     캔버스 그라디언트는 '그릴 때의 변환'을 따르므로 캐릭터가 움직여도 그대로 맞는다. */
  var _gradCache = (typeof WeakMap === "function") ? new WeakMap() : null;
  function addStops(gr, list) {
    for (var i = 0; i < list.length; i += 2) gr.addColorStop(list[i], list[i + 1]);
    return gr;
  }
  function cachedGrad(g, key, make) {
    if (!_gradCache) return make();
    var m = _gradCache.get(g);
    if (!m) { m = {}; _gradCache.set(g, m); }
    var v = m[key];
    if (!v) { v = make(); m[key] = v; }
    return v;
  }

  /* 머리 실루엣 — 위가 살짝 좁고 턱이 둥근 타원 */
  function headShape(g, hy, rx, ry) {
    g.beginPath();
    g.moveTo(0, hy - ry);
    g.bezierCurveTo(rx * 0.60, hy - ry, rx, hy - ry * 0.55, rx, hy + ry * 0.06);
    g.bezierCurveTo(rx, hy + ry * 0.62, rx * 0.55, hy + ry, 0, hy + ry);
    g.bezierCurveTo(-rx * 0.55, hy + ry, -rx, hy + ry * 0.62, -rx, hy + ry * 0.06);
    g.bezierCurveTo(-rx, hy - ry * 0.55, -rx * 0.60, hy - ry, 0, hy - ry);
    g.closePath();
  }

  function star4(g, x, y, r) {
    g.beginPath();
    g.moveTo(x, y - r);
    g.quadraticCurveTo(x + r * 0.16, y - r * 0.16, x + r, y);
    g.quadraticCurveTo(x + r * 0.16, y + r * 0.16, x, y + r);
    g.quadraticCurveTo(x - r * 0.16, y + r * 0.16, x - r, y);
    g.quadraticCurveTo(x - r * 0.16, y - r * 0.16, x, y - r);
    g.closePath();
  }

  function heartPath(g, x, y, s) {
    g.beginPath();
    g.moveTo(x, y + s * 0.92);
    g.bezierCurveTo(x - s * 1.55, y - s * 0.22, x - s * 0.58, y - s * 1.2, x, y - s * 0.34);
    g.bezierCurveTo(x + s * 0.58, y - s * 1.2, x + s * 1.55, y - s * 0.22, x, y + s * 0.92);
    g.closePath();
  }

  /* 캐릭터 1명 그리기 — pose: stand | sit */
  function drawAvatar3D(g, x, y, pal, o) {
    o = o || {};
    var sit = o.pose === "sit";
    var dir = o.dir || "down";
    var t = o.t != null ? o.t : animT;
    var ph = pal.phase || 0;
    var walking = !!o.walking;
    var frame = o.frame || 0;
    var blink = o.blink || 0;
    var greet = o.greet || 0;
    var hop = o.hop || 0;
    var talk = o.talk || 0;
    var acc = pal.accent || pal.hair || "#8fd3ff";

    var RX = 5.3, RY = 5.6;
    var hy = sit ? -18.2 : -21.5;
    var sho = sit ? -13.4 : -15.7;
    var hip = sit ? -2.4 : -7.4;

    /* ---------- 접지 그림자 (radial gradient) ---------- */
    g.save();
    g.translate(x + 0.6, y + 1.3);
    g.scale(1, 0.34);
    var shG = cachedGrad(g, pal.look + "|shadow", function () { return addStops(g.createRadialGradient(0, 0, 0.3, 0, 0, 12.5), [0, "rgba(2,6,11,.50)", 0.52, "rgba(2,6,11,.24)", 1, "rgba(2,6,11,0)"]); });
    g.fillStyle = shG;
    g.beginPath(); g.arc(0, 0, 12.5, 0, Math.PI * 2); g.fill();
    g.restore();

    g.save();
    g.translate(x, y - (hop ? Math.sin(Math.min(1, hop) * Math.PI) * 3.6 : 0));
    if (!sit && dir === "left") g.scale(-1, 1);

    var view = sit ? "down" : (dir === "up" ? "up" : (dir === "right" || dir === "left") ? "side" : "down");
    var breathe = Math.sin(t * 1.9 + ph) * 0.4;
    g.translate(0, breathe * 0.55 + (talk && o.nod ? Math.sin(t * 7.2 + ph) * 0.5 : 0));

    var sw = walking ? [0, 1, 0, -1][frame] : 0;

    /* ---------- 팔 ---------- */
    function drawArm(sign, ang, len, dy) {
      g.save();
      g.translate(sign * 4.35, sho + 1.0 + (dy || 0));
      g.rotate(ang);
      var gr = cachedGrad(g, pal.look + "|arm", function () { return addStops(g.createLinearGradient(-1.5, 0, 1.5, 0), [0, lightC(pal.shirt, 0.26), 0.55, pal.shirt, 1, darkC(pal.shirt, 0.30)]); });
      g.fillStyle = gr;
      roundRect(g, -1.45, -0.7, 2.9, len, 1.45);
      g.fill();
      g.strokeStyle = "rgba(6,10,16,.35)";
      g.lineWidth = 0.45;
      roundRect(g, -1.45, -0.7, 2.9, len, 1.45);
      g.stroke();
      /* 소매 끝 */
      g.fillStyle = rgbaC(pal.shirt2 || pal.shirt, 0.85);
      roundRect(g, -1.4, len - 1.9, 2.8, 1.15, 0.55);
      g.fill();
      /* 손 */
      var hg = cachedGrad(g, pal.look + "|hand" + len, function () { return addStops(g.createRadialGradient(-0.45, len + 0.2, 0.15, 0, len + 0.55, 1.8), [0, lightC(pal.skin, 0.30), 1, darkC(pal.skin, 0.24)]); });
      g.fillStyle = hg;
      g.beginPath(); g.ellipse(0, len + 0.45, 1.5, 1.55, 0, 0, Math.PI * 2); g.fill();
      g.restore();
    }

    /* ---------- 다리 ---------- */
    function drawLeg(bx, swing2) {
      g.save();
      g.translate(bx + swing2 * 1.7, hip + 0.4);
      g.rotate(swing2 * 0.17);
      var lg = cachedGrad(g, pal.look + "|leg", function () { return addStops(g.createLinearGradient(-1.6, 0, 1.6, 0), [0, lightC(pal.pants, 0.18), 0.55, pal.pants, 1, darkC(pal.pants, 0.34)]); });
      g.fillStyle = lg;
      roundRect(g, -1.6, 0, 3.2, 7.0, 1.55);
      g.fill();
      g.strokeStyle = "rgba(6,10,16,.30)";
      g.lineWidth = 0.45;
      roundRect(g, -1.6, 0, 3.2, 7.0, 1.55);
      g.stroke();
      /* 신발 */
      var sg2 = cachedGrad(g, pal.look + "|shoe", function () { return addStops(g.createLinearGradient(-2, 5.8, 2, 8.8), [0, lightC(pal.shoe, 0.22), 1, pal.shoe]); });
      g.fillStyle = sg2;
      g.beginPath(); g.ellipse(swing2 * 0.85, 7.3, 2.0, 1.4, 0, 0, Math.PI * 2); g.fill();
      /* 하이라이트 */
      g.fillStyle = "rgba(255,255,255,.10)";
      roundRect(g, -1.15, 0.7, 0.85, 4.0, 0.42);
      g.fill();
      g.restore();
    }

    if (view === "side") drawArm(-1, 0.10 + sw * 0.20, 6.4, 0);
    if (!sit) { drawLeg(-2.45, sw); drawLeg(2.45, -sw); }

    /* ---------- 몸통 ---------- */
    var tg = cachedGrad(g, pal.look + (sit ? "S" : "T") + "|body", function () { return addStops(g.createLinearGradient(-4.6, sho - 1.4, 4.6, hip + 1), [0, lightC(pal.shirt, 0.36), 0.40, pal.shirt, 1, darkC(pal.shirt2 || pal.shirt, 0.24)]); });
    g.fillStyle = tg;
    g.beginPath();
    g.moveTo(-4.9, sho + 1.3);
    g.bezierCurveTo(-5.6, sho - 0.7, -2.7, sho - 1.5, 0, sho - 1.5);
    g.bezierCurveTo(2.7, sho - 1.5, 5.6, sho - 0.7, 4.9, sho + 1.3);
    g.lineTo(4.25, hip + 0.1);
    g.quadraticCurveTo(0, hip + 1.9, -4.25, hip + 0.1);
    g.closePath();
    g.fill();

    /* 가슴 하이라이트 */
    g.save();
    g.globalAlpha = 0.18;
    g.fillStyle = "#ffffff";
    g.beginPath(); g.ellipse(-1.9, sho + 2.3, 2.3, 3.0, -0.28, 0, Math.PI * 2); g.fill();
    g.restore();
    /* 허리 음영 */
    g.fillStyle = "rgba(4,8,14,.20)";
    roundRect(g, -4.2, hip - 1.4, 8.4, 2.8, 1.3);
    g.fill();

    /* ---------- 목 ---------- */
    g.fillStyle = darkC(pal.skin, 0.16);
    roundRect(g, -1.75, hy + RY - 2.4, 3.5, 3.6, 1.5);
    g.fill();

    /* 카라 · 넥타이 (뒷모습 제외) */
    if (view !== "up") {
      g.fillStyle = lightC(pal.shirt, 0.66);
      g.beginPath();
      g.moveTo(-2.15, sho - 1.0); g.lineTo(0, sho + 2.1); g.lineTo(2.15, sho - 1.0);
      g.closePath(); g.fill();
      g.fillStyle = rgbaC(acc, 0.92);
      g.beginPath();
      g.moveTo(-0.72, sho + 1.3); g.lineTo(0.72, sho + 1.3); g.lineTo(0, sho + 3.5);
      g.closePath(); g.fill();
      g.fillStyle = "rgba(255,255,255,.35)";
      g.beginPath();
      g.moveTo(-0.25, sho + 1.4); g.lineTo(0.1, sho + 1.4); g.lineTo(0, sho + 3.1);
      g.closePath(); g.fill();
    }

    /* ---------- 머리 ---------- */
    if (view !== "up") {
      g.fillStyle = darkC(pal.skin, 0.10);
      if (view === "side") {
        g.beginPath(); g.ellipse(-RX + 0.45, hy + 1.0, 0.85, 1.2, 0, 0, Math.PI * 2); g.fill();
      } else {
        g.beginPath(); g.ellipse(-RX + 0.35, hy + 0.9, 0.95, 1.35, 0, 0, Math.PI * 2); g.fill();
        g.beginPath(); g.ellipse(RX - 0.35, hy + 0.9, 0.95, 1.35, 0, 0, Math.PI * 2); g.fill();
      }
    }
    var hgr = cachedGrad(g, pal.look + (sit ? "S" : "T") + "|head", function () { return addStops(g.createRadialGradient(-1.7, hy - RY * 0.55, 0.5, -0.4, hy + 0.4, RX * 1.7), [0, lightC(pal.skin, 0.36), 0.52, pal.skin, 1, darkC(pal.skin, 0.32)]); });
    g.fillStyle = hgr;
    headShape(g, hy, RX, RY);
    g.fill();

    /* ---------- 머리카락 ---------- */
    function hairGrad() {
      return cachedGrad(g, pal.look + (sit ? "S" : "T") + "|hair", function () { return addStops(g.createLinearGradient(-RX, hy - RY * 1.35, RX * 0.8, hy + 1.2), [0, lightC(pal.hair, 0.34), 0.55, pal.hair, 1, darkC(pal.hair2 || pal.hair, 0.26)]); });
    }
    g.fillStyle = hairGrad();
    /* 정수리를 덮는 기본 캡 (모든 방향 공통) — 피부가 위로 새지 않게 */
    g.beginPath();
    g.ellipse(0, hy - RY * 0.05, RX + 0.45, RY * 0.99, 0, Math.PI * 1.0, Math.PI * 2.0);
    g.closePath();
    g.fill();

    if (view === "up") {
      g.beginPath();
      g.moveTo(-RX - 0.55, hy + RY * 0.86);
      g.bezierCurveTo(-RX - 0.9, hy - RY * 1.28, RX + 0.9, hy - RY * 1.28, RX + 0.55, hy + RY * 0.86);
      g.bezierCurveTo(RX * 0.55, hy + RY * 1.10, -RX * 0.55, hy + RY * 1.10, -RX - 0.55, hy + RY * 0.86);
      g.closePath(); g.fill();
      /* 목덜미 */
      g.fillStyle = darkC(pal.skin, 0.28);
      roundRect(g, -1.5, hy + RY * 0.95, 3.0, 2.4, 1.1);
      g.fill();
      /* 정수리 윤기 */
      g.save();
      g.globalAlpha = 0.5;
      g.strokeStyle = "#ffffff";
      g.lineWidth = 0.8;
      g.lineCap = "round";
      g.beginPath();
      g.arc(0, hy + 0.2, RX * 0.72, Math.PI * 1.12, Math.PI * 1.5);
      g.stroke();
      g.restore();
      if (pal.look === "care") {
        g.beginPath();
        g.moveTo(-RX - 0.4, hy + RY * 0.4);
        g.bezierCurveTo(-RX - 2.1, hy + 4.4, -RX - 1.4, hy + 7.2, -RX + 0.4, hy + 7.0);
        g.lineTo(-RX + 1.2, hy + RY * 0.5); g.closePath(); g.fill();
      }
    } else if (view === "side") {
      g.beginPath();
      g.moveTo(-RX - 0.5, hy + RY * 0.58);
      g.bezierCurveTo(-RX - 1.0, hy - RY * 1.16, RX * 0.30, hy - RY * 1.40, RX - 0.15, hy - RY * 0.78);
      g.bezierCurveTo(RX - 1.35, hy - RY * 0.94, RX - 2.35, hy - RY * 0.72, RX - 3.05, hy - RY * 0.30);
      g.bezierCurveTo(RX - 3.55, hy - RY * 0.06, RX - 3.45, hy + RY * 0.30, -RX - 0.5, hy + RY * 0.58);
      g.closePath(); g.fill();
    } else {
      g.beginPath();
      g.moveTo(-RX - 0.45, hy + 0.15);
      g.bezierCurveTo(-RX - 0.75, hy - RY * 1.24, RX + 0.75, hy - RY * 1.24, RX + 0.45, hy + 0.15);
      g.bezierCurveTo(RX * 0.86, hy - 0.95, RX * 0.55, hy - 1.45, RX * 0.18, hy - 1.25);
      g.bezierCurveTo(-RX * 0.18, hy - 1.02, -RX * 0.52, hy - 1.55, -RX * 0.92, hy - 0.72);
      g.bezierCurveTo(-RX * 1.04, hy - 0.42, -RX * 0.99, hy - 0.12, -RX - 0.45, hy + 0.15);
      g.closePath(); g.fill();
    }

    /* 스타일별 머리카락 포인트 */
    if (pal.look === "groq") {
      g.fillStyle = hairGrad();
      if (view !== "up") {
        [-2.4, -0.5, 1.6].forEach(function (bx, i) {
          g.beginPath();
          g.moveTo(bx - 1.0, hy - RY * 0.9);
          g.lineTo(bx + 0.2 + i * 0.1, hy - RY * 1.62 - (i === 1 ? 0.9 : 0));
          g.lineTo(bx + 1.1, hy - RY * 0.86);
          g.closePath(); g.fill();
        });
      }
    } else if (pal.look === "care") {
      g.fillStyle = hairGrad();
      g.beginPath();
      g.moveTo(-RX + 0.2, hy - 0.6);
      g.bezierCurveTo(-RX - 1.9, hy + 3.2, -RX - 1.7, hy + 6.6, -RX + 0.2, hy + 6.4);
      g.lineTo(-RX + 1.5, hy + 5.4);
      g.bezierCurveTo(-RX - 1.0, hy + 4.4, -RX - 0.9, hy + 1.6, -RX - 0.1, hy + 0.2);
      g.closePath(); g.fill();
      g.beginPath();
      g.moveTo(RX - 0.2, hy - 0.6);
      g.bezierCurveTo(RX + 1.9, hy + 3.2, RX + 1.7, hy + 6.6, RX - 0.2, hy + 6.4);
      g.lineTo(RX - 1.5, hy + 5.4);
      g.bezierCurveTo(RX + 1.0, hy + 4.4, RX + 0.9, hy + 1.6, RX + 0.1, hy + 0.2);
      g.closePath(); g.fill();
    } else if (pal.look === "gemini" && view !== "up") {
      g.fillStyle = hairGrad();
      g.beginPath();
      g.moveTo(-RX - 0.2, hy - 1.4);
      g.bezierCurveTo(-1.2, hy - 3.4, 3.2, hy - 2.9, RX + 0.4, hy - 0.5);
      g.bezierCurveTo(1.6, hy - 1.9, -1.6, hy - 1.9, -RX - 0.2, hy - 1.4);
      g.closePath(); g.fill();
    } else if (pal.look === "claude" && view !== "up") {
      /* 단정한 가르마 — 한쪽으로 넘긴 웜브라운 앞머리 */
      g.fillStyle = hairGrad();
      g.beginPath();
      g.moveTo(-RX - 0.1, hy - RY * 0.52);
      g.bezierCurveTo(-1.6, hy - RY * 1.02, 2.4, hy - RY * 1.12, RX + 0.2, hy - RY * 0.46);
      g.bezierCurveTo(RX - 1.4, hy - RY * 0.80, 0.2, hy - RY * 0.74, -RX + 0.6, hy - RY * 0.30);
      g.closePath(); g.fill();
    } else if (pal.look === "chatgpt" && view !== "up") {
      /* 각진 숏컷 — 뚜렷한 가르마 라인 */
      g.fillStyle = hairGrad();
      g.beginPath();
      g.moveTo(-RX - 0.2, hy - RY * 0.44);
      g.lineTo(-2.0, hy - RY * 1.02);
      g.lineTo(1.1, hy - RY * 0.98);
      g.lineTo(RX + 0.2, hy - RY * 0.38);
      g.lineTo(2.3, hy - RY * 0.62);
      g.lineTo(-1.2, hy - RY * 0.66);
      g.closePath(); g.fill();
    }

    /* 머리카락 윤기 */
    g.save();
    g.globalAlpha = 0.42;
    g.strokeStyle = "#ffffff";
    g.lineWidth = 0.75;
    g.lineCap = "round";
    g.beginPath();
    g.arc(-0.7, hy - 1.5, RX * 0.66, Math.PI * 1.06, Math.PI * 1.44);
    g.stroke();
    g.restore();

    /* ---------- 얼굴 ---------- */
    if (view !== "up") {
      var eyeY = hy + 0.95;
      var eye = function (ex, r2) {
        if (blink > 0.55) {
          g.strokeStyle = darkC(pal.skin, 0.66);
          g.lineWidth = 0.8;
          g.lineCap = "round";
          g.beginPath();
          g.moveTo(ex - 1.05, eyeY);
          g.quadraticCurveTo(ex, eyeY + 0.6, ex + 1.05, eyeY);
          g.stroke();
        } else {
          g.fillStyle = "#161e2b";
          g.beginPath();
          g.ellipse(ex, eyeY, 1.02 * (r2 || 1), 1.22 * (1 - 0.66 * blink) * (r2 || 1), 0, 0, Math.PI * 2);
          g.fill();
          g.fillStyle = "rgba(232,246,255,.92)";
          g.beginPath(); g.ellipse(ex - 0.33, eyeY - 0.44, 0.36, 0.42, 0, 0, Math.PI * 2); g.fill();
        }
      };
      if (view === "side") {
        eye(2.05, 0.92);
        g.strokeStyle = darkC(pal.skin, 0.30);
        g.lineWidth = 0.7;
        g.lineCap = "round";
        g.beginPath();
        g.moveTo(RX - 0.15, hy + 1.3);
        g.quadraticCurveTo(RX + 0.45, hy + 2.2, RX - 0.35, hy + 2.45);
        g.stroke();
        g.beginPath();
        g.moveTo(RX - 2.5, hy + 3.5);
        g.quadraticCurveTo(RX - 1.95, hy + 3.95, RX - 1.35, hy + 3.45);
        g.stroke();
        g.fillStyle = "rgba(255,143,168,.22)";
        g.beginPath(); g.ellipse(2.9, hy + 2.7, 1.15, 0.78, 0, 0, Math.PI * 2); g.fill();
      } else {
        eye(-1.95);
        eye(1.95);
        g.strokeStyle = "rgba(122,59,70,.85)";
        g.lineWidth = 0.8;
        g.lineCap = "round";
        g.beginPath();
        g.moveTo(-1.05, hy + 3.35);
        g.quadraticCurveTo(0, hy + 4.05, 1.05, hy + 3.35);
        g.stroke();
        g.fillStyle = "rgba(255,143,168,.22)";
        g.beginPath(); g.ellipse(-3.0, hy + 2.55, 1.25, 0.8, 0, 0, Math.PI * 2); g.fill();
        g.beginPath(); g.ellipse(3.0, hy + 2.55, 1.25, 0.8, 0, 0, Math.PI * 2); g.fill();
      }
    }

    /* ---------- 캐릭터별 헤드 소품 ---------- */
    if (pal.look === "jarvis") {
      /* 블루투스 이어피스 + 마이크 암 */
      g.save();
      g.translate(view === "side" ? -RX - 0.1 : RX + 0.15, hy + 0.85);
      g.rotate(-0.16);
      g.fillStyle = "#151f2b";
      roundRect(g, -0.95, -2.05, 1.95, 4.1, 0.95);
      g.fill();
      g.fillStyle = "rgba(255,255,255,.16)";
      roundRect(g, -0.6, -1.7, 0.55, 2.4, 0.28);
      g.fill();
      softDisc(g, 0, 1.25, 2.2, 2.2, rgbaC(acc, 0.5), rgbaC(acc, 0));
      g.fillStyle = rgbaC(acc, 1);
      g.beginPath(); g.arc(0, 1.25, 0.55, 0, Math.PI * 2); g.fill();
      g.restore();
      if (view !== "up") {
        g.strokeStyle = "#1b2532";
        g.lineWidth = 0.55;
        g.lineCap = "round";
        g.beginPath();
        g.moveTo(RX - 0.45, hy + 2.1);
        g.quadraticCurveTo(RX - 1.3, hy + 3.7, RX - 2.5, hy + 3.6);
        g.stroke();
        g.fillStyle = acc;
        g.beginPath(); g.arc(RX - 2.55, hy + 3.6, 0.42, 0, Math.PI * 2); g.fill();
      }
    } else if (pal.look === "research") {
      /* 3D 뿔테 안경 */
      if (view !== "up") {
        var lensY = eyeY;
        g.save();
        g.lineWidth = 0.95;
        g.strokeStyle = "#1d2b38";
        if (view === "side") {
          g.fillStyle = "rgba(170,255,235,.18)";
          g.beginPath(); g.ellipse(2.05, lensY, 1.85, 1.6, 0, 0, Math.PI * 2); g.fill(); g.stroke();
          g.beginPath(); g.moveTo(0.25, lensY - 0.45); g.lineTo(-RX + 0.5, lensY - 0.85); g.stroke();
          g.strokeStyle = "rgba(255,255,255,.55)"; g.lineWidth = 0.55;
          g.beginPath(); g.arc(2.05, lensY, 1.1, Math.PI * 1.12, Math.PI * 1.5); g.stroke();
        } else {
          [-1.95, 1.95].forEach(function (ex) {
            g.fillStyle = "rgba(170,255,235,.18)";
            g.beginPath(); g.arc(ex, lensY, 1.62, 0, Math.PI * 2); g.fill(); g.stroke();
          });
          g.beginPath(); g.moveTo(-0.36, lensY); g.lineTo(0.36, lensY); g.stroke();
          g.beginPath(); g.moveTo(-3.55, lensY - 0.12); g.lineTo(-RX + 0.25, lensY - 0.5); g.stroke();
          g.beginPath(); g.moveTo(3.55, lensY - 0.12); g.lineTo(RX - 0.25, lensY - 0.5); g.stroke();
          g.strokeStyle = "rgba(255,255,255,.5)"; g.lineWidth = 0.55;
          g.beginPath(); g.arc(-1.95, lensY, 1.0, Math.PI * 1.14, Math.PI * 1.52); g.stroke();
          g.beginPath(); g.arc(1.95, lensY, 1.0, Math.PI * 1.14, Math.PI * 1.52); g.stroke();
        }
        g.restore();
      }
    } else if (pal.look === "comms") {
      /* 통신 헤드셋 + 마이크 붐 */
      g.save();
      g.lineCap = "round";
      g.strokeStyle = "#2a2118";
      g.lineWidth = 1.15;
      g.beginPath();
      g.arc(0, hy + 0.4, RX + 0.95, Math.PI * 1.04, Math.PI * 1.96);
      g.stroke();
      g.strokeStyle = "rgba(255,220,150,.35)";
      g.lineWidth = 0.5;
      g.beginPath();
      g.arc(0, hy + 0.4, RX + 0.95, Math.PI * 1.15, Math.PI * 1.5);
      g.stroke();
      var cupX = view === "side" ? -RX - 0.15 : RX - 0.1;
      g.fillStyle = "#2f2417";
      g.beginPath(); g.ellipse(cupX, hy + 0.95, 1.55, 2.2, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = rgbaC(acc, 0.95);
      g.beginPath(); g.arc(cupX, hy + 0.95, 0.6, 0, Math.PI * 2); g.fill();
      if (view !== "up") {
        g.strokeStyle = "#2a2118";
        g.lineWidth = 0.7;
        g.beginPath();
        g.moveTo(RX - 0.2, hy + 2.9);
        g.quadraticCurveTo(RX - 0.5, hy + 5.4, RX - 2.1, hy + 5.1);
        g.stroke();
        g.fillStyle = "#f3bd63";
        g.beginPath(); g.arc(RX - 2.15, hy + 5.1, 0.55, 0, Math.PI * 2); g.fill();
      }
      g.restore();
    } else if (pal.look === "care") {
      /* 오버이어 헤드폰 */
      g.save();
      g.lineCap = "round";
      g.strokeStyle = "#b85b7c";
      g.lineWidth = 1.35;
      g.beginPath();
      g.arc(0, hy + 0.5, RX + 1.05, Math.PI * 1.03, Math.PI * 1.97);
      g.stroke();
      g.strokeStyle = "rgba(255,220,235,.45)";
      g.lineWidth = 0.45;
      g.beginPath();
      g.arc(0, hy + 0.5, RX + 1.05, Math.PI * 1.12, Math.PI * 1.5);
      g.stroke();
      (view === "side" ? [-1] : [-1, 1]).forEach(function (s) {
        var ex = s * (RX + 0.45);
        var cg = cachedGrad(g, pal.look + "|cup" + s, function () { return addStops(g.createLinearGradient(ex - 1.6, 0, ex + 1.6, 0), [0, "#e48aa8", 0.6, "#c2607f", 1, "#8f3f5c"]); });
        g.fillStyle = cg;
        g.beginPath(); g.ellipse(ex, hy + 1.05, 1.65, 2.25, 0, 0, Math.PI * 2); g.fill();
        g.fillStyle = "rgba(255,255,255,.35)";
        g.beginPath(); g.ellipse(ex - s * 0.5, hy + 0.4, 0.42, 1.05, 0, 0, Math.PI * 2); g.fill();
      });
      g.restore();
    } else if (pal.look === "gemini") {
      /* 떠 있는 프리즘 코어 + 별빛 */
      var py = hy - RY - 3.4 + Math.sin(t * 1.55 + ph) * 0.75;
      softDisc(g, 0, py, 9.5, 9.5, rgbaC(acc, 0.26), rgbaC(acc, 0));
      g.save();
      g.translate(0, py);
      g.rotate(Math.sin(t * 0.6 + ph) * 0.10);
      var dg = cachedGrad(g, pal.look + "|prism", function () { return addStops(g.createLinearGradient(-2.6, -4.4, 2.6, 4.4), [0, "#eaf8ff", 0.42, acc, 1, "#3a3f9e"]); });
      g.fillStyle = dg;
      g.beginPath();
      g.moveTo(0, -4.3); g.lineTo(2.5, 0); g.lineTo(0, 4.3); g.lineTo(-2.5, 0);
      g.closePath(); g.fill();
      g.strokeStyle = "rgba(255,255,255,.55)";
      g.lineWidth = 0.45;
      g.beginPath();
      g.moveTo(0, -4.3); g.lineTo(0, 4.3);
      g.moveTo(-2.5, 0); g.lineTo(2.5, 0);
      g.stroke();
      g.fillStyle = "rgba(255,255,255,.75)";
      g.beginPath(); g.moveTo(0, -4.3); g.lineTo(-2.5, 0); g.lineTo(0, 0); g.closePath(); g.fill();
      g.restore();
      g.fillStyle = rgbaC("#dff2ff", 0.85);
      star4(g, -4.2 + Math.sin(t * 2.1 + ph) * 1.1, py - 2.4 + Math.cos(t * 1.7) * 0.8, 1.25);
      g.fill();
      g.fillStyle = rgbaC(acc, 0.8);
      star4(g, 4.4 + Math.cos(t * 1.9 + ph) * 1.0, py + 2.2 + Math.sin(t * 2.3) * 0.9, 1.0);
      g.fill();
    } else if (pal.look === "groq") {
      /* 각진 고글 바이저 */
      if (view !== "up") {
        var vy = hy + 0.85;
        g.save();
        var vg = cachedGrad(g, pal.look + (sit ? "S" : "T") + "|visor", function () { return addStops(g.createLinearGradient(-RX, vy - 2.2, RX, vy + 2.2), [0, "#0f131b", 0.45, "#3d1a10", 0.72, "#7d2f16", 1, "#11151d"]); });
        g.fillStyle = vg;
        g.beginPath();
        if (view === "side") {
          g.moveTo(-0.4, vy - 1.5);
          g.lineTo(RX + 0.35, vy - 2.1);
          g.lineTo(RX + 0.4, vy + 1.75);
          g.lineTo(-0.4, vy + 2.0);
        } else {
          g.moveTo(-RX + 0.15, vy - 1.45);
          g.lineTo(RX - 0.1, vy - 1.95);
          g.lineTo(RX + 0.2, vy + 1.6);
          g.lineTo(-RX + 0.05, vy + 2.0);
        }
        g.closePath(); g.fill();
        g.fillStyle = rgbaC(acc, 0.55);
        g.beginPath();
        g.moveTo(view === "side" ? RX - 1.9 : -3.5, vy - 1.15);
        g.lineTo(view === "side" ? RX + 0.15 : -0.7, vy - 1.5);
        g.lineTo(view === "side" ? RX + 0.1 : -1.3, vy + 0.15);
        g.closePath(); g.fill();
        g.strokeStyle = "rgba(255,200,150,.35)";
        g.lineWidth = 0.4;
        g.beginPath();
        if (view === "side") { g.moveTo(-0.3, vy - 1.4); g.lineTo(RX + 0.25, vy - 1.95); }
        else { g.moveTo(-RX + 0.3, vy - 1.35); g.lineTo(RX - 0.2, vy - 1.85); }
        g.stroke();
        g.restore();
      }
    } else if (pal.look === "claude") {
      /* 반무테 안경 — 윗테만 굵고 아랫테는 실처럼 가는 웜톤 */
      if (view !== "up") {
        var clY = eyeY;
        g.save();
        g.lineCap = "round";
        if (view === "side") {
          g.fillStyle = "rgba(255,214,170,.16)";
          g.beginPath(); g.ellipse(2.05, clY, 1.85, 1.6, 0, 0, Math.PI * 2); g.fill();
          g.strokeStyle = "#4a2c1c";
          g.lineWidth = 1.0;
          g.beginPath(); g.arc(2.05, clY, 1.8, Math.PI * 1.02, Math.PI * 1.98); g.stroke();
          g.strokeStyle = "rgba(74,44,28,.55)";
          g.lineWidth = 0.45;
          g.beginPath(); g.arc(2.05, clY, 1.75, Math.PI * 0.06, Math.PI * 0.94); g.stroke();
          g.strokeStyle = "#4a2c1c";
          g.lineWidth = 0.8;
          g.beginPath(); g.moveTo(0.3, clY - 0.5); g.lineTo(-RX + 0.6, clY - 0.95); g.stroke();
        } else {
          [-1.95, 1.95].forEach(function (ex) {
            g.fillStyle = "rgba(255,214,170,.16)";
            g.beginPath(); g.arc(ex, clY, 1.62, 0, Math.PI * 2); g.fill();
            g.strokeStyle = "#4a2c1c";
            g.lineWidth = 1.0;
            g.beginPath(); g.arc(ex, clY, 1.56, Math.PI * 1.02, Math.PI * 1.98); g.stroke();
            g.strokeStyle = "rgba(74,44,28,.5)";
            g.lineWidth = 0.42;
            g.beginPath(); g.arc(ex, clY, 1.52, Math.PI * 0.04, Math.PI * 0.96); g.stroke();
          });
          g.strokeStyle = "#4a2c1c";
          g.lineWidth = 0.75;
          g.beginPath(); g.moveTo(-0.38, clY - 0.55); g.quadraticCurveTo(0, clY - 0.95, 0.38, clY - 0.55); g.stroke();
          g.beginPath(); g.moveTo(-3.5, clY - 0.5); g.lineTo(-RX + 0.3, clY - 0.95); g.stroke();
          g.beginPath(); g.moveTo(3.5, clY - 0.5); g.lineTo(RX - 0.3, clY - 0.95); g.stroke();
        }
        g.restore();
      }
    }

    /* 뒷모습에서도 보이는 소품(헤드폰·헤드셋 밴드는 위에서 이미 그림) */

    /* ---------- 가슴·손 소품 ---------- */
    if (pal.look === "comms") {
      /* 캘린더 배지 */
      g.save();
      g.translate(2.9, sho + 3.0);
      var bg2 = cachedGrad(g, pal.look + "|badge", function () { return addStops(g.createLinearGradient(-1.5, -1.5, 1.5, 1.5), [0, "#ffe7a3", 1, "#c98b2e"]); });
      g.fillStyle = bg2;
      roundRect(g, -1.5, -1.55, 3.0, 3.1, 0.7);
      g.fill();
      g.fillStyle = "#7a5316";
      roundRect(g, -1.5, -1.55, 3.0, 0.85, 0.45);
      g.fill();
      g.fillStyle = "rgba(255,255,255,.85)";
      roundRect(g, -0.95, -0.25, 0.7, 0.45, 0.2); g.fill();
      roundRect(g, 0.15, -0.25, 0.7, 0.45, 0.2); g.fill();
      roundRect(g, -0.95, 0.55, 0.7, 0.45, 0.2); g.fill();
      g.restore();
    } else if (pal.look === "claude") {
      /* 가슴 주머니의 만년필 클립 */
      g.save();
      g.translate(-2.6, sho + 3.2);
      g.fillStyle = "rgba(255,238,220,.22)";
      roundRect(g, -1.3, -1.1, 2.6, 2.2, 0.5);
      g.fill();
      g.fillStyle = "#2c1c13";
      roundRect(g, -0.24, -2.5, 0.52, 3.4, 0.26);
      g.fill();
      g.fillStyle = rgbaC(acc, 0.95);
      roundRect(g, -0.3, -2.6, 0.64, 1.0, 0.28);
      g.fill();
      g.restore();
    } else if (pal.look === "chatgpt" && view !== "up") {
      /* 기하학 배지 — 네 모서리가 깎인 다이아 */
      g.save();
      g.translate(3.0, sho + 3.0);
      var dg2 = cachedGrad(g, pal.look + "|badge", function () { return addStops(g.createLinearGradient(-1.6, -1.6, 1.6, 1.6), [0, "#b8ffdf", 0.5, acc, 1, "#0b5a42"]); });
      g.fillStyle = dg2;
      g.beginPath();
      g.moveTo(0, -1.75); g.lineTo(1.45, -0.55); g.lineTo(0, 1.75); g.lineTo(-1.45, -0.55);
      g.closePath(); g.fill();
      g.strokeStyle = "rgba(10,60,45,.55)";
      g.lineWidth = 0.35;
      g.stroke();
      g.fillStyle = "rgba(255,255,255,.75)";
      g.beginPath(); g.moveTo(0, -1.2); g.lineTo(0.55, -0.45); g.lineTo(0, -0.55); g.closePath(); g.fill();
      g.restore();
    }

    /* ---------- 앞쪽 팔 ---------- */
    if (sit) {
      var k = o.working === false ? 0 : Math.sin(t * 8.5 + ph) * 0.55;
      drawArm(-1, -0.36, 6.2, k);
      if (greet) drawArm(1, -2.15 + Math.sin(t * 9.5) * 0.24, 6.2, 0);
      else drawArm(1, 0.36, 6.2, -k);
    } else if (view === "side") {
      if (greet) drawArm(1, -2.4 + Math.sin(t * 9.5) * 0.26, 6.6, 0);
      else drawArm(1, sw * -0.24, 6.6, 0);
    } else {
      var wave = greet ? Math.sin(t * 9.5) * 0.26 : 0;
      drawArm(-1, sw * 0.24, 6.6, 0);
      if (greet) drawArm(1, -2.45 + wave, 6.6, 0);
      /* 발언 중 — 손을 들어 짚는 제스처 */
      else if (talk) drawArm(1, -1.45 + Math.sin(t * 3.6 + ph) * 0.5, 6.6, 0);
      else drawArm(1, sw * -0.24, 6.6, 0);
    }

    /* ---------- 손에 든 소품 ---------- */
    if (pal.look === "jarvis") {
      /* 손목 홀로그램 태블릿 */
      var gx = -7.3, gy = sho + 5.6 + Math.sin(t * 1.9 + ph) * 0.9;
      g.save();
      softDisc(g, gx, gy, 5.5, 4.6, rgbaC(acc, 0.34), rgbaC(acc, 0));
      g.fillStyle = addStops(g.createLinearGradient(gx - 3.2, gy - 2.4, gx + 3.2, gy + 2.4), [0, "rgba(160,232,255,.62)", 1, "rgba(52,140,215,.28)"]);
      roundRect(g, gx - 3.3, gy - 2.3, 6.6, 4.6, 1.2);
      g.fill();
      g.strokeStyle = "rgba(200,242,255,.85)";
      g.lineWidth = 0.45;
      roundRect(g, gx - 3.3, gy - 2.3, 6.6, 4.6, 1.2);
      g.stroke();
      g.fillStyle = "rgba(226,250,255,.9)";
      roundRect(g, gx - 2.3, gy - 1.2, 3.8, 0.55, 0.27); g.fill();
      roundRect(g, gx - 2.3, gy + 0.1, 2.5, 0.55, 0.27); g.fill();
      g.restore();
    } else if (pal.look === "research") {
      /* 떠 있는 미니 차트 */
      var cx2 = 8.2, cy2 = sho + 3.4 + Math.sin(t * 1.7 + ph + 0.6) * 1.0;
      g.save();
      softDisc(g, cx2, cy2, 5.2, 4.6, rgbaC(acc, 0.30), rgbaC(acc, 0));
      g.fillStyle = "rgba(12,42,38,.72)";
      roundRect(g, cx2 - 3.1, cy2 - 2.6, 6.2, 5.2, 1.0);
      g.fill();
      g.strokeStyle = rgbaC(acc, 0.75);
      g.lineWidth = 0.45;
      roundRect(g, cx2 - 3.1, cy2 - 2.6, 6.2, 5.2, 1.0);
      g.stroke();
      var bars = [1.8, 3.0, 2.3];
      for (var bi = 0; bi < 3; bi++) {
        var bh2 = bars[bi] * (0.8 + 0.2 * Math.sin(t * 3 + bi));
        g.fillStyle = bi === 1 ? rgbaC(acc, 0.95) : "rgba(150,255,225,.55)";
        roundRect(g, cx2 - 2.3 + bi * 1.6, cy2 + 1.8 - bh2, 1.1, bh2, 0.4);
        g.fill();
      }
      g.restore();
    } else if (pal.look === "groq") {
      /* 번개 스파크 */
      var lx = 7.6, ly = sho + 4.2 + Math.sin(t * 2.4 + ph) * 0.8;
      g.save();
      softDisc(g, lx, ly, 5.4, 5.4, rgbaC(acc, 0.36), rgbaC(acc, 0));
      g.fillStyle = addStops(g.createLinearGradient(lx - 2, ly - 3, lx + 2, ly + 3), [0, "#ffe9a8", 1, "#ff7a2f"]);
      g.beginPath();
      g.moveTo(lx + 0.4, ly - 3.1);
      g.lineTo(lx - 1.5, ly + 0.4);
      g.lineTo(lx - 0.1, ly + 0.4);
      g.lineTo(lx - 0.7, ly + 3.1);
      g.lineTo(lx + 1.7, ly - 0.6);
      g.lineTo(lx + 0.1, ly - 0.6);
      g.closePath(); g.fill();
      g.restore();
    } else if (pal.look === "care") {
      /* 머그컵 */
      g.save();
      g.translate(-6.6, hip - 1.4);
      g.fillStyle = cachedGrad(g, pal.look + "|mug", function () { return addStops(g.createLinearGradient(-2, -2, 2, 2), [0, "#fff4ef", 0.55, "#f6d7cd", 1, "#cf9c90"]); });
      roundRect(g, -1.7, -2.0, 3.4, 3.6, 0.7); g.fill();
      g.strokeStyle = "#e6b8ab"; g.lineWidth = 0.6;
      g.beginPath(); g.arc(1.9, -0.2, 1.0, -1.1, 1.1); g.stroke();
      g.fillStyle = "rgba(255,255,255,.45)";
      roundRect(g, -1.2, -1.6, 0.7, 2.4, 0.35); g.fill();
      g.fillStyle = "rgba(255,255,255,.22)";
      g.beginPath(); g.ellipse(0, -2.6, 0.9, 1.1, 0, 0, Math.PI * 2); g.fill();
      g.restore();
    } else if (pal.look === "claude") {
      /* 떠 있는 구조 노트 + 만년필 */
      g.save();
      g.translate(-7.2, sho + 5.0 + Math.sin(t * 1.6 + ph) * 0.8);
      softDisc(g, 0, 0, 5.4, 4.8, rgbaC(acc, 0.30), rgbaC(acc, 0));
      g.fillStyle = cachedGrad(g, pal.look + "|note", function () { return addStops(g.createLinearGradient(-3.2, -2.6, 3.0, 2.6), [0, "#fff6ea", 0.6, "#f3ddc4", 1, "#d9b795"]); });
      roundRect(g, -3.5, -2.7, 6.4, 5.2, 0.55); g.fill();
      g.strokeStyle = "rgba(90,58,36,.45)"; g.lineWidth = 0.4;
      roundRect(g, -3.5, -2.7, 6.4, 5.2, 0.55); g.stroke();
      g.fillStyle = "rgba(120,84,56,.6)";
      for (var si = 0; si < 3; si++) { roundRect(g, -3.35, -2.2 + si * 1.55, 0.55, 0.55, 0.24); g.fill(); }
      g.fillStyle = "rgba(120,74,44,.75)";
      roundRect(g, -2.35, -1.85, 4.1, 0.62, 0.3); g.fill();
      g.fillStyle = "rgba(120,74,44,.4)";
      roundRect(g, -2.35, -0.55, 3.4, 0.45, 0.22); g.fill();
      roundRect(g, -2.35, 0.45, 4.2, 0.45, 0.22); g.fill();
      roundRect(g, -2.35, 1.45, 2.7, 0.45, 0.22); g.fill();
      g.save(); g.translate(2.9, 2.4); g.rotate(-0.55);
      g.fillStyle = "#2b1c14"; roundRect(g, -0.3, -3.0, 0.6, 4.4, 0.3); g.fill();
      g.fillStyle = rgbaC(acc, 0.95); roundRect(g, -0.34, -3.1, 0.68, 1.1, 0.3); g.fill();
      g.fillStyle = "#c9b28e"; g.beginPath(); g.moveTo(-0.22, 1.4); g.lineTo(0.22, 1.4); g.lineTo(0, 2.35); g.closePath(); g.fill();
      g.restore(); g.restore();
    } else if (pal.look === "chatgpt") {
      /* 손에 든 체크리스트 태블릿 */
      g.save();
      g.translate(7.8, sho + 4.6 + Math.sin(t * 1.8 + ph + 0.4) * 0.7);
      softDisc(g, 0, 0, 5.6, 5.0, rgbaC(acc, 0.30), rgbaC(acc, 0));
      g.fillStyle = cachedGrad(g, pal.look + "|tablet", function () { return addStops(g.createLinearGradient(-3.2, -3.0, 3.2, 2.6), [0, "rgba(16,74,56,.94)", 1, "rgba(6,38,30,.94)"]); });
      roundRect(g, -3.4, -3.0, 6.6, 5.8, 0.95); g.fill();
      g.strokeStyle = rgbaC(acc, 0.8); g.lineWidth = 0.45;
      roundRect(g, -3.4, -3.0, 6.6, 5.8, 0.95); g.stroke();
      for (var ci = 0; ci < 3; ci++) {
        var ly2 = -1.7 + ci * 1.45;
        g.strokeStyle = rgbaC(acc, ci === 0 ? 0.95 : 0.6); g.lineWidth = 0.42;
        g.beginPath(); g.moveTo(-2.4, ly2); g.lineTo(-2.0, ly2 + 0.42); g.lineTo(-1.2, ly2 - 0.42); g.stroke();
        g.fillStyle = ci === 0 ? "rgba(190,255,226,.85)" : "rgba(150,220,196,.45)";
        roundRect(g, -0.6, ly2 - 0.2, 2.9 - ci * 0.5, 0.42, 0.2); g.fill();
      }
      g.restore();
    }

    /* ---------- 림라이트 ---------- */
    g.save();
    g.strokeStyle = rgbaC(acc, 0.45);
    g.lineWidth = 0.75;
    g.beginPath();
    g.ellipse(0, hy + 0.95, RX * 0.99, RY * 0.99, 0, -0.82, 0.82);
    g.stroke();
    g.strokeStyle = rgbaC(acc, 0.22);
    g.lineWidth = 0.6;
    g.beginPath();
    g.moveTo(4.7, sho + 2.0);
    g.quadraticCurveTo(5.1, sho + 5.5, 4.2, hip - 0.4);
    g.stroke();
    g.restore();

    /* ---------- 인사 중 반짝임 ---------- */
    if (greet) {
      g.fillStyle = rgbaC(acc, 0.85);
      var sp = (t * 1.6) % 1;
      star4(g, 5.8, hy - 3.4 - sp * 4, 1.5 * (1 - sp * 0.5));
      g.fill();
    }

    g.restore();
  }

  /* ===================== 5-c. 캐릭터끼리 인사 ===================== */

  var GREET_A = ["\ud83d\udc4b \uc548\ub155\ud558\uc138\uc694!", "\ud83d\ude4c \uc5b4, \ubc18\uac00\uc6cc\uc694", "\u2728 \uc218\uace0\ud558\uc138\uc694!", "\ud83d\udc4b \uc88b\uc740 \ud558\ub8e8\uc608\uc694"];
  var GREET_B = ["\ud83d\ude0a \ub124, \ubc18\uac00\uc6cc\uc694", "\ud83d\udc4b \ud654\uc774\ud305!", "\ud83d\udca1 \uc88b\uc740 \uc0dd\uac01\uc774\uc5d0\uc694", "\ud83d\ude4c \uace0\uc0dd \ub9ce\uc544\uc694"];
  var greetCd = {};
  var greetCheck = 0;

  function roomAtPoint(x, y) {
    var c = Math.floor(x / TILE), r = Math.floor(y / TILE);
    for (var k in MAP) {
      var m = MAP[k];
      if (c >= m.cols[0] && c <= m.cols[1] && r >= m.rows[0] && r <= m.rows[1]) return k;
    }
    return "corridor";
  }

  function updateGreetings(dt) {
    greetCheck -= dt;
    if (greetCheck > 0) return;
    greetCheck = 0.55;
    var now = nowMs();
    for (var i = 0; i < chars.length; i++) {
      for (var j = i + 1; j < chars.length; j++) {
        var a = chars[i], b = chars[j];
        if (a.mode === "walk" || b.mode === "walk") continue;
        if (now < (a.greetUntil || 0) || now < (b.greetUntil || 0)) continue;
        if (now < (a.nextGreet || 0) || now < (b.nextGreet || 0)) continue;
        var dx = b.x - a.x, dy = b.y - a.y;
        if (dy > 26 || dy < -26) continue;
        var d2 = dx * dx + dy * dy;
        if (d2 > 900 || d2 < 64) continue;
        /* 벽 너머로 손 흔들지 않도록 같은 공간일 때만 */
        if (roomAtPoint(a.x, a.y) !== roomAtPoint(b.x, b.y)) continue;
        var key = a.id + ">" + b.id;
        if (now < (greetCd[key] || 0)) continue;
        dbgSpawn.greet++;
        greetCd[key] = now + 26000;
        a.nextGreet = now + 22000;
        b.nextGreet = now + 22000;
        if (a.mode !== "sit") a.dir = Math.abs(dx) > 5 ? (dx > 0 ? "right" : "left") : "down";
        if (b.mode !== "sit") b.dir = Math.abs(dx) > 5 ? (dx > 0 ? "left" : "right") : "down";
        a.greetUntil = now + 1900;
        b.greetUntil = now + 1900;
        a.bubble = { text: pick(GREET_A) }; a.bubbleUntil = now + 2000;
        b.bubble = { text: pick(GREET_B) }; b.bubbleUntil = now + 2000;
        var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        spawnFx(mx, my - 17, "sparkle", 4, "#ffe9a8");
        spawnFx(mx, my - 13, "heart", 1, "#ff9ec0");
        return;   /* 한 번에 한 쌍만 — 과하지 않게 */
      }
    }
  }

  /* 캐릭터 상태 → 렌더 옵션 */
  function blinkOf(ch, t) {
    var cyc = 4.4 + ((ch.bph || 0) % 3) * 0.85;
    var p = (t + (ch.bph || 0)) % cyc;
    if (p < 0.08) return 1;
    if (p < 0.19) return 1 - (p - 0.08) / 0.11;
    return 0;
  }
  function greetPhase(ch) {
    if (!ch.greetUntil) return 0;
    return nowMs() < ch.greetUntil ? 1 : 0;
  }
  function hopPhase(ch) {
    if (!ch.hopUntil || !ch.hopStart) return 0;
    var now = nowMs();
    if (now >= ch.hopUntil) return 0;
    return Math.min(1, Math.max(0, (now - ch.hopStart) / Math.max(1, ch.hopUntil - ch.hopStart)));
  }

  function drawChar(g, ch, tSec) {
    var blink = blinkOf(ch, tSec);
    var greet = greetPhase(ch);
    var hop = hopPhase(ch);
    if (ch.mode === "sit") {
      drawAvatar3D(g, ch.x, ch.y, ch.pal, {
        pose: "sit", dir: "up", t: tSec, working: ch.working,
        blink: blink, greet: greet, hop: hop
      });
      return;
    }
    var walking = ch.mode === "walk";
    var frame = Math.floor(ch.walkPhase) % 4;
    drawAvatar3D(g, ch.x, ch.y, ch.pal, {
      pose: "stand", dir: ch.dir, frame: frame, walking: walking,
      t: tSec, blink: blink, greet: greet, hop: hop
    });
  }

  /* ===================== 5-b. 이펙트 (반짝이·하트·전구·펄스) ===================== */

  var fxList = [];
  var pulseList = [];
  var FX_MAX = 60;
  var dbgSpawn = { fx: 0, pulse: 0, greet: 0, poke: 0 };

  function spawnFx(x, y, kind, n, color) {
    dbgSpawn.fx++;
    var count = n || 1;
    var list = ["sparkle", "heart", "bulb"];
    for (var i = 0; i < count; i++) {
      if (fxList.length >= FX_MAX) fxList.shift();
      var ang = -Math.PI / 2 + (Math.random() - 0.5) * 1.5;
      var spd = 9 + Math.random() * 12;
      fxList.push({
        x: x + (Math.random() - 0.5) * 8,
        y: y + (Math.random() - 0.5) * 4,
        vx: Math.cos(ang) * spd * 0.5,
        vy: Math.sin(ang) * spd * 0.5,
        age: 0,
        life: 0.75 + Math.random() * 0.5,
        kind: kind || list[Math.floor(Math.random() * list.length)],
        color: color || "#ffe9a8",
        size: 1.1 + Math.random() * 0.9
      });
    }
  }

  function spawnPulse(x, y, color, big, delay) {
    dbgSpawn.pulse++;
    if (pulseList.length > 8) pulseList.shift();
    pulseList.push({
      x: x, y: y, age: -(delay || 0), life: big ? 2.2 : 1.4,
      color: color || "#8fd3ff", max: big ? 30 : 19
    });
  }

  /* 클릭하면 잔물결이 세 번 퍼진다 */
  function ripple(x, y, color, big) {
    spawnPulse(x, y, color, big, 0);
    spawnPulse(x, y, color, big, 0.5);
    spawnPulse(x, y, color, big, 1.0);
  }

  function updateFx(dt) {
    for (var i = fxList.length - 1; i >= 0; i--) {
      var f = fxList[i];
      f.age += dt;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.vy -= 6 * dt;
      if (f.age >= f.life) fxList.splice(i, 1);
    }
    for (var j = pulseList.length - 1; j >= 0; j--) {
      var p = pulseList[j];
      p.age += dt;
      if (p.age >= p.life) pulseList.splice(j, 1);
    }
  }

  function drawFx(g) {
    for (var i = 0; i < pulseList.length; i++) {
      var p = pulseList[i];
      if (p.age < 0) continue;
      var k = p.age / p.life;
      var r = 4 + k * p.max;
      g.save();
      g.globalAlpha = (1 - k) * 0.55;
      g.strokeStyle = p.color;
      g.lineWidth = 1.6 * (1 - k * 0.6);
      g.beginPath();
      g.ellipse(p.x, p.y + 1, r, r * 0.4, 0, 0, Math.PI * 2);
      g.stroke();
      g.restore();
    }
    for (var j = 0; j < fxList.length; j++) {
      var f = fxList[j];
      var k2 = f.age / f.life;
      var a = k2 < 0.2 ? k2 / 0.2 : 1 - (k2 - 0.2) / 0.8;
      g.save();
      g.globalAlpha = Math.max(0, a) * 0.95;
      g.fillStyle = f.color;
      if (f.kind === "heart") {
        heartPath(g, f.x, f.y, f.size * 1.25);
        g.fill();
      } else if (f.kind === "bulb") {
        g.beginPath(); g.arc(f.x, f.y - f.size, f.size * 0.85, 0, Math.PI * 2); g.fill();
        g.fillRect(f.x - f.size * 0.3, f.y - f.size * 0.35, f.size * 0.6, f.size * 0.6);
      } else {
        star4(g, f.x, f.y, f.size * 1.5);
        g.fill();
      }
      g.restore();
    }
  }

  /* ===================== 6. 렌더 ===================== */

  var canvas = $("office");
  var stage = $("stage");
  var ctx = canvas.getContext("2d");
  var view = { s: 1, ox: 0, oy: 0, w: 576, h: 384 };
  var hoverRoom = null, hoverChar = null;
  var sel = null;
  var isMobile = document.documentElement.dataset.layout === "mobile";

  function roundRect(g, x, y, w, h, r) {
    var rr = Math.min(r, w / 2, h / 2);
    g.beginPath();
    g.moveTo(x + rr, y);
    g.lineTo(x + w - rr, y);
    g.quadraticCurveTo(x + w, y, x + w, y + rr);
    g.lineTo(x + w, y + h - rr);
    g.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    g.lineTo(x + rr, y + h);
    g.quadraticCurveTo(x, y + h, x, y + h - rr);
    g.lineTo(x, y + rr);
    g.quadraticCurveTo(x, y, x + rr, y);
    g.closePath();
  }

  function drawRoomOutline(g, id, color, strong) {
    var m = MAP[id];
    var x = m.cols[0] * TILE, y = m.rows[0] * TILE;
    var w = (m.cols[1] - m.cols[0] + 1) * TILE, h = (m.rows[1] - m.rows[0] + 1) * TILE;
    g.save();
    g.lineWidth = (strong ? 2 : 1) / view.s;
    g.strokeStyle = color;
    if (!strong) g.setLineDash([4 / view.s, 4 / view.s]);
    g.strokeRect(x + 1, y + 1, w - 2, h - 2);
    g.restore();
  }

  var glowCache = null;
  function drawGlow(tSec) {
    if (!glowCache) {
      glowCache = [];
      for (var gi = 0; gi < monitors.length; gi++) {
        var gm = monitors[gi];
        var gcx = gm.x + gm.w / 2, gcy = gm.y + gm.h / 2;
        var gr0 = ctx.createRadialGradient(gcx, gcy, 1, gcx, gcy, gm.w * 0.95 + 9);
        gr0.addColorStop(0, rgbaC(gm.accent, 0.32));
        gr0.addColorStop(0.42, rgbaC(gm.accent, 0.15));
        gr0.addColorStop(1, rgbaC(gm.accent, 0));
        var sg0 = ctx.createLinearGradient(gm.x, gm.y, gm.x + gm.w, gm.y + gm.h);
        sg0.addColorStop(0, rgbaC(gm.accent, 0.34));
        sg0.addColorStop(0.6, rgbaC(gm.accent, 0.14));
        sg0.addColorStop(1, rgbaC(gm.accent, 0.06));
        glowCache.push({ glow: gr0, sheet: sg0, r: gm.w * 0.95 + 9, m: gm });
      }
    }
    for (var i = 0; i < glowCache.length; i++) {
      var gc = glowCache[i];
      var m = gc.m;
      var near = null;
      for (var j = 0; j < chars.length; j++) {
        var c = chars[j];
        if (Math.abs(c.seat.x - (m.x + m.w / 2)) < 46 && c.mode === "sit") { near = c; break; }
      }
      var on = !!near;
      var pulse = on ? 0.55 + Math.sin(tSec * 3.2 + m.ph) * 0.12 : 0.20;
      var gcx2 = m.x + m.w / 2, gcy2 = m.y + m.h / 2;
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.fillStyle = gc.glow;
      ctx.beginPath(); ctx.arc(gcx2, gcy2, gc.r, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = on ? 1 : 0.4;
      ctx.fillStyle = gc.sheet;
      roundRect(ctx, m.x, m.y, m.w, m.h, 1.4);
      ctx.fill();
      ctx.restore();
    }
  }

  function drawSteam(tSec) {
    /* 커피머신 김 — 부드러운 원형 그라디언트 */
    var bx = 512, by = 242;
    for (var i = 0; i < 3; i++) {
      var t = (tSec * 0.5 + i * 0.33) % 1;
      var a = 0.28 * (1 - t);
      var yy = by - t * 14;
      var xx = bx + Math.sin(t * 6 + i) * 2.2;
      softDisc(ctx, xx, yy, 2.0 + t * 1.9, 2.0 + t * 1.9, "rgba(255,255,255," + a + ")", "rgba(255,255,255,0)");
    }
  }

  function drawBlinkers(tSec) {
    for (var i = 0; i < blinkers.length; i++) {
      var b = blinkers[i];
      var on = Math.sin(tSec * 2.2 + b.ph) > 0.2;
      ctx.globalAlpha = on ? 0.95 : 0.25;
      ctx.fillStyle = b.c;
      ctx.fillRect(b.x, b.y, 2, 2);
      ctx.globalAlpha = 1;
    }
  }

  function drawBubble(text, sx, sy, accent) {
    var fontPx = isMobile ? 11 : 12;
    ctx.font = "700 " + fontPx + "px " + '"Pretendard", system-ui, -apple-system, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
    var tw = ctx.measureText(text).width;
    var bw = Math.round(tw + 18);
    var bh = fontPx + 10;
    var bx = Math.round(sx - bw / 2);
    var by = Math.round(sy - bh - 7);
    var W = view.w;
    bx = clamp(bx, 4, Math.max(4, W - bw - 4));
    if (by < 3) by = Math.round(sy + 10);
    /* 방 이름표와 겹치면 캐릭터 아래로 내린다 */
    if (overlapsLabel(bx, by, bw, bh)) by = Math.round(sy + 10);

    ctx.fillStyle = "rgba(4,8,14,.42)";
    roundRect(ctx, bx + 1, by + 2, bw, bh, 4); ctx.fill();

    ctx.fillStyle = "#fbf7ec";
    roundRect(ctx, bx, by, bw, bh, 4); ctx.fill();
    ctx.strokeStyle = "#1b2634";
    ctx.lineWidth = 1.4;
    roundRect(ctx, bx + 0.5, by + 0.5, bw - 1, bh - 1, 4); ctx.stroke();

    ctx.fillStyle = accent || "#8fd3ff";
    ctx.fillRect(bx + 3, by + 3, 2, bh - 6);

    ctx.fillStyle = "#1a2330";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(text, bx + 10, by + bh / 2 + 0.5);
  }

  var labelRects = [];

  function measureRoomLabels() {
    var keys = Object.keys(MAP);
    var fontPx = isMobile ? 10 : 11;
    labelRects = [];
    ctx.font = "800 " + fontPx + "px " + '"Pretendard", system-ui, -apple-system, "Malgun Gothic", sans-serif';
    for (var i = 0; i < keys.length; i++) {
      var m = MAP[keys[i]];
      var label = m.name;
      var tw = ctx.measureText(label).width;
      labelRects.push({
        x: view.ox + m.cols[0] * TILE * view.s + 5,
        y: view.oy + m.rows[0] * TILE * view.s + 5,
        w: tw + 18,
        h: fontPx + 9,
        label: label,
        color: m.accent
      });
    }
  }

  function drawRoomLabels() {
    for (var i = 0; i < labelRects.length; i++) {
      var r = labelRects[i];
      ctx.fillStyle = "rgba(7,12,20,.66)";
      roundRect(ctx, r.x, r.y, r.w, r.h, 4); ctx.fill();
      ctx.fillStyle = r.color;
      ctx.fillRect(r.x + 4, r.y + 4, 2, r.h - 8);
      ctx.fillStyle = "#dce9f8";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(r.label, r.x + 10, r.y + r.h / 2 + 0.5);
    }
  }

  function overlapsLabel(bx, by, bw, bh) {
    for (var i = 0; i < labelRects.length; i++) {
      var r = labelRects[i];
      if (bx < r.x + r.w + 2 && bx + bw > r.x - 2 && by < r.y + r.h + 2 && by + bh > r.y - 2) return true;
    }
    return false;
  }

  var dotPattern = null;
  function bgPattern() {
    if (dotPattern) return dotPattern;
    var c = document.createElement("canvas");
    c.width = 24; c.height = 24;
    var g = c.getContext("2d");
    g.fillStyle = "rgba(120,175,235,.05)";
    g.fillRect(0, 0, 1, 1);
    g.fillRect(12, 12, 1, 1);
    dotPattern = ctx.createPattern(c, "repeat");
    return dotPattern;
  }

  function render(tSec, dt) {
    var w = stageBox.w;
    var h = stageBox.h;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var bw = Math.round(w * dpr), bh = Math.round(h * dpr);
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#070c13";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = bgPattern();
    ctx.fillRect(0, 0, w, h);

    var s = Math.min(w / SCENE_W, h / SCENE_H);
    var ox = Math.round((w - SCENE_W * s) / 2);
    var oy = Math.round((h - SCENE_H * s) / 2);
    view.s = s; view.ox = ox; view.oy = oy; view.w = w; view.h = h;

    var gk = w + "x" + h;
    if (!stageGlow || stageGlowKey !== gk) {
      var grd = ctx.createRadialGradient(
        ox + (SCENE_W * s) / 2, oy + (SCENE_H * s) / 2, 40,
        ox + (SCENE_W * s) / 2, oy + (SCENE_H * s) / 2, Math.max(w, h) * 0.62
      );
      grd.addColorStop(0, "rgba(70,125,190,.16)");
      grd.addColorStop(1, "rgba(6,10,16,0)");
      stageGlow = grd;
      stageGlowKey = gk;
    }
    ctx.fillStyle = stageGlow;
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(s, s);
    /* 바탕은 픽셀 그대로 (도트 감성 유지) */
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(sceneCanvas, 0, 0);
    /* 그 위에 3D 조명·그림자 레이어를 부드럽게 얹는다 */
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(overlayCanvas, 0, 0, SCENE_W, SCENE_H);
    drawGlow(tSec);
    drawSteam(tSec);
    drawBlinkers(tSec);

    if (sel && sel.type === "room") drawRoomOutline(ctx, sel.id, MAP[sel.id].accent, true);
    if (hoverRoom && (!sel || sel.type !== "room" || sel.id !== hoverRoom)) {
      drawRoomOutline(ctx, hoverRoom, "rgba(220,235,255,.22)", false);
    }

    var order = chars.slice().sort(function (a, b) { return a.y - b.y; });
    for (var i = 0; i < order.length; i++) {
      var ch = order[i];
      if (sel && sel.type === "agent" && sel.id === ch.id) {
        ctx.save();
        ctx.strokeStyle = "rgba(255,255,255,.85)";
        ctx.lineWidth = 1.4 / s;
        ctx.beginPath();
        ctx.ellipse(ch.x, ch.y - 11, 10, 14.5, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (hoverChar === ch.id) {
        ctx.save();
        ctx.strokeStyle = "rgba(255,255,255,.42)";
        ctx.lineWidth = 1 / s;
        ctx.beginPath();
        ctx.ellipse(ch.x, ch.y - 11, 10, 14.5, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      drawChar(ctx, ch, tSec);
    }
    /* 반짝이·하트·펄스 */
    drawFx(ctx);
    ctx.restore();

    /* 장면 테두리 */
    ctx.strokeStyle = "rgba(140,190,255,.10)";
    ctx.lineWidth = 2;
    ctx.strokeRect(ox - 1, oy - 1, SCENE_W * s + 2, SCENE_H * s + 2);

    /* 말풍선 (화면 좌표) */
    measureRoomLabels();
    for (var k = 0; k < order.length; k++) {
      var c2 = order[k];
      var btxt = bubbleText(c2, tSec);
      if (!btxt) continue;
      var sx = view.ox + c2.x * s;
      var headY = view.oy + (c2.mode === "sit" ? (c2.y - 24) : (c2.y - 28)) * s;
      drawBubble(btxt, sx, headY, c2.pal.hair);
    }

    drawRoomLabels();
  }

  /* ===================== 7. 상태 · 데이터 ===================== */

  var data = null;
  var session = { ceo: [], research: [], comms: [], lounge: [] };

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
        pushToast("최신 현황을 받지 못해 저장된 화면을 보여드려요");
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
    pushToast("현황을 새로 불러오는 중…");
    loadStatus(getPass()).then(function () {
      paintData();
      reportStatusLoad(true);
      loadTasks(function (ok) {
        if (statusLoad.mode === "cached") pushToast("최신 현황을 받지 못해 저장된 화면을 봅니다");
        else if (statusLoad.mode === "empty") pushToast(statusReasonText(statusLoad.reason));
        else pushToast(ok ? "현황 · 작업함 갱신 완료" : "현황 갱신 완료 (작업함 연결 지연)");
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
        else { reportStatusLoad(true); pushToast(statusReasonText(statusLoad.reason)); }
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
  var cancelRequested = {};
  try {
    var savedCancel = JSON.parse(localStorage.getItem(CANCEL_KEY) || "{}");
    var cut = Date.now() - 15 * 60 * 1000;
    Object.keys(savedCancel || {}).forEach(function (id) {
      var at = Number(savedCancel[id]) || 0;
      if (at > cut) cancelRequested[id] = at;
    });
  } catch (e) { cancelRequested = {}; }
  function saveCancelRequested() {
    try { localStorage.setItem(CANCEL_KEY, JSON.stringify(cancelRequested)); } catch (e) {}
  }
  function isCancelRequested(t) { return !!(t && cancelRequested[String(t.Id)]); }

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
  var taskFilter = "all";   /* all | jarvis | uwon — 작업함 패널 필터 */
  var gcFilter = "all";     /* all | jarvis | uwon | done — 피클 대화 화면 작업함 보드 필터 */
  var gcOwner = "jarvis";   /* jarvis | uwon | brain — 피클 대화 입력 대상 */
  var gcTab = "chat";       /* chat | board | agents — 피클 대화 서브 탭 */
  var gcAgentScope = "relay";   /* relay | all — 에이전트 채팅방에 보일 작업 범위 */
  var gcRelayTarget = "relay";  /* relay | subbot | uwon | jarvis — 릴레이 지시 시작 대상 */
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
    if (savedOwner === "uwon" || savedOwner === "jarvis" || savedOwner === "servant" || savedOwner === "relay") taskOwner = savedOwner;
  } catch (e) {}

  /* 지시 종류 — 시트 I열(Assignee)은 웹앱 GET에 오지 않으므로 Task 접두사로 담당 방을 가른다.
     jarvis | servant(🕵️ 서브봇) | uwon(🩷 우현피클) | relay(🔄 3대장 릴레이) */
  function taskKind(t) {
    var s = String((t && t.Task) || "");
    if (s.indexOf("[릴레이") === 0) return "relay";
    if (s.indexOf(SERVANT_TAG) === 0) return "servant";
    if (s.indexOf(PARTNER_TAG) === 0) return "uwon";
    return "jarvis";
  }
  function isPartnerTask(t) { return taskKind(t) === "uwon"; }
  function isServantTask(t) { return taskKind(t) === "servant"; }
  function isRelayTask(t) { return taskKind(t) === "relay"; }

  /* 릴레이 단계(1 서브봇 → 2 우현피클 → 3 자비스) — 접두사에 적힌 단계, 없으면 1단계 */
  function relayStage(t) {
    var m = String((t && t.Task) || "").match(/릴레이\s*([1-3])\s*단계/);
    return m ? Number(m[1]) : 1;
  }

  var OWNER_META = {
    jarvis: { label: "🤖 자비스", name: "자비스", emoji: "🤖", color: "#7fd4ff" },
    servant: { label: "🕵️ 서브봇", name: "서브봇", emoji: "🕵️", color: "#b8e986" },
    uwon: { label: "🩷 우현피클", name: "우현피클", emoji: "🩷", color: "#e88db7" },
    relay: { label: "🔄 3대장 릴레이", name: "3대장 릴레이", emoji: "🔄", color: "#f0c674" }
  };

  /* 지금 이 지시를 들고 있는 담당 — 릴레이면 단계에 따라 1→서브봇, 2→우현피클, 3→자비스 */
  function taskOwnerKey(t) {
    var k = taskKind(t);
    if (k !== "relay") return k;
    var st = relayStage(t);
    return st === 1 ? "servant" : st === 2 ? "uwon" : "jarvis";
  }
  function taskOwnerMeta(t) {
    if (isRelayTask(t)) {
      var st = relayStage(t);
      var stage = OWNER_META[taskOwnerKey(t)];
      return { label: "🔄 " + st + "단계 " + stage.name, name: "릴레이 " + st + "단계 · " + stage.name, emoji: "🔄", color: "#f0c674" };
    }
    return OWNER_META[taskKind(t)] || OWNER_META.jarvis;
  }

  /* 화면에는 접두사를 떼고 보여 준다 — [릴레이 2단계: …] 처럼 단계 표기가 붙어도 함께 걷어 낸다 */
  function taskTitle(t) {
    var s = String((t && t.Task) || "");
    s = s.replace(/^\[(?:우현피클|서브봇|릴레이[^\]]*)\]\s*/, "");
    return s.trim() || "지시";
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

  var ROOM_LABEL = { ceo: "대표실", research: "리서치", comms: "일정·통신", lounge: "휴게실" };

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

  /* 목록 응답을 화면 상태에 반영한다 — GET·POST 어느 경로로 받아도 같은 처리를 쓴다. */
  function applyTasksPayload(payload, done, seq) {
    if (seq != null && seq !== tasksSeq) { if (done) done(false, "stale"); return; }
    tasksLoading = false;
    tasks = payload.tasks;
    tasksLoaded = true;
    tasksFail = 0;
    tasksAt = Date.now();
    tasksKeyMissing = false;
    var next = {};
    tasks.forEach(function (t) {
      next[t.Id] = t.Status;
      var prev = seenTaskState[t.Id];
      if (prev && prev !== t.Status && t.Status === "done") {
        var doneMeta = taskOwnerMeta(t);
        var donePrefix = taskKind(t) === "jarvis" ? "작업함 완료 · " : doneMeta.label + " 완료 · ";
        var doneToast = taskKind(t) === "jarvis" ? "작업 완료 · " : doneMeta.label + " 답변 도착 · ";
        addLive(donePrefix + taskTitle(t), "done");
        pushToast(doneToast + taskTitle(t));
      }
    });
    seenTaskState = next;
    reconcileRelayPending();
    reconcilePendingChat();
    paintTasks();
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
      /* 네트워크 끊김·시간 초과는 'POST 미지원'의 증거가 아니다. 이때 GET ?pw= 로 내려가면
         잠깐 끊긴 것 때문에 비밀번호가 URL·Referer·액세스 로그에 남는다. 다시 POST 로 시도한다. */
      if (payload === "network" || payload === "timeout") {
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
  }

  /* 쓰기는 simple Content-Type CORS POST로 보내고 JSON 응답의 ok 여부를 검증한다 */
  function postTask(text, roomId, done) {
    if (!TASKS_API) { if (done) done(false); return; }
    var body = JSON.stringify({ task: text, room: roomId || "ceo", pw: getTaskPass() });
    fetchTasksJson(TASKS_API, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: body
    }, function (ok, payload) {
      if (done) done(!!(ok && payload && payload.ok === true), payload);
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
    var cancelling = isCancelRequested(t) && t.Status === "pending";
    var preview=reply||result;
    var previewHTML=preview?'<span class="tr-preview">'+esc(preview.replace(/\s+/g," ").slice(0,150))+(preview.length>150?"…":"")+'</span>':'<span class="tr-preview muted">'+(t.Status==="done"?"답변 본문이 시트에 저장되지 않았습니다.":(kind==="jarvis"?"답변 대기 중":meta.label+" 답변 대기 중"))+'</span>';
    return '<li class="task-row '+(t.Status==="done"?"has-answer":"")+(kind==="uwon"?" is-partner":"")+(kind==="relay"?" is-relay":"")+(kind==="servant"?" is-servant":"")+'" data-task="' + esc(t.Id) + '" role="button" tabindex="0" aria-label="작업 상세 및 피클 답변 보기">' +
      '<span class="tr-status ' + esc(cancelling ? "canceled" : t.Status) + '">' + esc(cancelling ? "취소 요청" : statusLabel(t.Status)) + '</span>' +
      '<span class="tr-body"><span class="tr-title">' + (kind==="jarvis"?"":ownerBadgeHTML(kind)+" ") + esc(taskTitle(t)) + '</span>' +
      '<span class="tr-meta">' + esc(meta.name) + ' · ' + esc(roomName(t.Room)) + ' · ' + esc(fmtTaskTime(t.CreatedAt, true)) + '</span>'+previewHTML+'</span>' +
      (t.Status === "pending" && !cancelling
        ? '<button type="button" class="tr-cancel" data-task-cancel="' + esc(t.Id) + '" aria-label="이 작업 취소">취소</button>'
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
    var items = list.slice().sort(function (a, b) { return (Number(a.Id) || 0) - (Number(b.Id) || 0); });
    if (!items.length) {
      return '<div class="uwon-empty"><div class="uwon-empty-icon">🩷</div><strong>아직 우현피클에게 보낸 지시가 없습니다.</strong>' +
        '<p>아래 입력창에서 <b>🩷 우현피클</b>을 고르고 일을 맡기면 이 자리에 채팅처럼 쌓입니다.</p></div>';
    }
    var html = '<div class="uwon-thread">';
    items.forEach(function (t) {
      var reply = taskReplyText(t), result = taskResultText(t);
      var body = reply || result;
      var state = uwonWaitText(t);
      html += '<section class="uwon-turn" data-task="' + esc(t.Id) + '" role="button" tabindex="0" aria-label="지시·답변 전문 보기">';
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
    var done = list.filter(function (t) { return t.Status === "done" || t.Status === "failed" || t.Status === "canceled" || t.Status === "cancelled"; });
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
    var openers = root.querySelectorAll("[data-task-open]");
    for (var o = 0; o < openers.length; o++) {
      (function (el) {
        el.addEventListener("click", function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          openTaskDetail(Number(el.getAttribute("data-task-open")));
        });
      })(openers[o]);
    }
    var rows = root.querySelectorAll("[data-task]");
    for (var i = 0; i < rows.length; i++) {
      (function (el) {
        var id = Number(el.getAttribute("data-task"));
        var open = function (ev) { if (ev) ev.preventDefault(); openTaskDetail(id); };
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

  function findTaskById(id) {
    for (var i = 0; i < tasks.length; i++) if (String(tasks[i].Id) === String(id)) return tasks[i];
    return null;
  }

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
        pushToast("❌ 복사하지 못했습니다 · " + String((err && err.message) || "브라우저 권한").slice(0, 90));
      })
      .finally(function () { if (btn) btn.removeAttribute("data-busy"); });
  }

  /* 작업함 한 건을 옵시디언 00_Inbox로 — 브레인 결재와 같은 보관 흐름을 쓴다. */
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
            taskSavedPaths[t.Id] = { path: res.path || "", url: res.html_url || "", at: Date.now() };
            if (taskModalTask && String(taskModalTask.Id) === String(t.Id)) paintTaskResultActions(taskModalTask);
          }
        });
      })
      .catch(function (err) {
        var msg = String((err && err.message) || "네트워크 오류");
        pushToast("❌ 옵시디언 업로드 실패 · " + msg.slice(0, 120));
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
    var rec = t && taskSavedPaths[t.Id];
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
          copyTaskResult(findTaskById(b.getAttribute("data-task-copy")), b);
        });
      })(copiers[i]);
    }
    var savers = root.querySelectorAll("[data-task-save]");
    for (var j = 0; j < savers.length; j++) {
      (function (b) {
        b.addEventListener("click", function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          uploadTaskToObsidian(findTaskById(b.getAttribute("data-task-save")), b);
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
        b.addEventListener("click", function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          var id = b.getAttribute("data-task-cancel");
          if (cancelArm.id !== id) {
            cancelArm.id = id;
            clearTimeout(cancelArm.timer);
            cancelArm.timer = setTimeout(function () { cancelArm.id = ""; renderPanel(); }, 6000);
            b.textContent = "정말 취소?";
            b.classList.add("armed");
            return;
          }
          clearTimeout(cancelArm.timer);
          cancelArm.id = "";
          cancelTask(id, b);
        });
      })(btns[i]);
    }
  }

  function cancelTask(id, btn) {
    var t = findTaskById(id);
    if (!t || t.Status !== "pending") { pushToast("이미 처리가 시작되어 취소할 수 없습니다"); return; }
    if (btn) { btn.disabled = true; btn.textContent = "취소 요청 중…"; }
    postTask("[서브봇] TASK_CANCEL #" + id, "ceo", function (ok) {
      if (!ok) {
        if (btn) { btn.disabled = false; btn.textContent = "취소"; }
        pushToast("❌ 취소 요청을 보내지 못했습니다 · 연결을 확인해 주세요");
        return;
      }
      cancelRequested[String(id)] = Date.now();
      saveCancelRequested();
      renderPanel();
      loadTasks();
      setTimeout(function () { loadTasks(); }, 4000);
      pushToast("🛑 취소 요청을 접수했어요 · 서브봇 워커가 곧 취소합니다");
      addLive("🛑 작업 취소 요청 · " + taskTitle(t).slice(0, 40), "warn");
    });
  }

  function openTaskDetail(id) {
    var t = findTaskById(id);
    if (!t || !taskModal) return;
    var st = document.getElementById("tm-status");
    st.textContent = statusLabel(t.Status);
    st.className = "tm-chip " + (t.Status || "pending");
    var ownerMeta = taskOwnerMeta(t);
    document.getElementById("tm-title").textContent = (taskKind(t) === "jarvis" ? "" : ownerMeta.emoji + " ") + taskTitle(t);
    document.getElementById("tm-meta").textContent = ownerMeta.name + " · " + roomName(t.Room) + " · 접수 " + fmtTaskTime(t.CreatedAt, true) +
      (t.UpdatedAt ? " · 갱신 " + fmtTaskTime(t.UpdatedAt, true) : "") + " · #" + t.Id;
    if (taskKind(t) === "relay") {
      document.getElementById("tm-meta").textContent += " · 🔄 3대장 릴레이 " + relayStage(t) + "단계/3";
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
    if (!taskModal || taskModal.hidden) return;
    ev.preventDefault();
    closeTaskDetail();
  });

  /* ===================== 9. 패널 ===================== */

  var panel = $("panel");
  var panelBody = $("panel-body");
  var backdrop = $("backdrop");
  var panelOpener = null;   /* 패널을 열기 전 포커스 — 닫을 때 여기로 돌려준다 */
  var userClosedPanel = false;   /* 사용자가 직접 닫은 적 있는지 — 자동 열림 가드(M7) */

  function statusOf(id) {
    var ch = charById(id);
    if (ch && (ch.mode === "sit" || ch.mode === "stand")) return { dot: "", label: bubbleText(ch, nowSec()) };
    if (ch && ch.mode === "walk") return { dot: "idle", label: bubbleText(ch, nowSec()) };
    return { dot: "idle", label: "대기" };
  }

  function nowSec() { return nowMs() / 1000; }

  function agentHTML(id) {
    var ch = charById(id);
    var a = agentData(id) || {};
    var room = roomData(ch.room) || {};
    var st = statusOf(id);
    var tasks = (room.tasks || []).slice(0, 4);
    var logs = (session[ch.room] || []).concat(taskLogs(ch.room)).concat(room.logs || []);
    var outs = room.outputs || [];

    var html = "";
    html += '<div class="p-head">';
    html += '<span class="p-avatar"><canvas id="p-avatar"></canvas></span>';
    html += '<div class="p-title"><h2>' + esc(ch.name) + "</h2><p>" + esc(ch.role) + " · " + esc(room.name || "") + "</p></div>";
    html += '<button class="p-close" id="p-close" type="button" aria-label="닫기">✕</button>';
    html += "</div>";
    html += '<div class="p-state ' + (st.dot || "") + '"><span class="live-dot"></span>' + esc(st.label) + "</div>";
    if (room.now) html += '<p class="p-now">' + esc(room.now) + "</p>";

    if (tasks.length) {
      html += '<div class="p-sec"><h3>업무 스케줄 <span>' + tasks.length + "</span></h3><ul class=\"task-list\">";
      tasks.forEach(function (t) {
        html += "<li><div class=\"t-top\"><strong>" + esc(t.name) + "</strong><span class=\"t-sched\">" + esc(t.schedule) + "</span></div>";
        if (t.detail) html += "<p>" + esc(t.detail) + "</p>";
        if (t.last) html += '<span class="t-last">' + esc(t.last) + "</span>";
        html += "</li>";
      });
      html += "</ul></div>";
    }

    html += '<div class="p-sec"><h3>작업 로그 <span>' + logs.length + "</span></h3>";
    html += '<ul class="log-list">';
    logs.slice(0, 8).forEach(function (l, i) {
      var fresh = l.fresh && i < 3 ? " class=\"fresh\"" : "";
      html += "<li" + fresh + "><time>" + esc(l.time) + "</time><span>" + esc(l.text) + "</span></li>";
    });
    if (!logs.length) html += "<li><time>–</time><span>아직 기록이 없습니다</span></li>";
    html += "</ul></div>";

    html += liveOutputsHTML(ch.room, outs);
    html += '<p class="p-foot">작업함 시트와 실시간 연동 · 비식별 정보만 표시합니다.</p>';
    return html;
  }

  function roomHTML(id) {    var m = MAP[id];
    var room = roomData(id) || {};
    var ch = (function () {
      for (var i = 0; i < chars.length; i++) if (chars[i].room === id) return chars[i];
      return null;
    })();
    var st = ch ? statusOf(ch.id) : { dot: "idle", label: room.statusLabel || "–" };
    var tasks = room.tasks || [];
    var logs = (session[id] || []).concat(taskLogs(id)).concat(room.logs || []);
    var outs = room.outputs || [];

    var html = "";
    html += '<div class="p-head">';
    html += '<span class="p-avatar" style="display:grid;place-items:center;font-size:20px">' + esc(room.icon || "🏢") + "</span>";
    html += '<div class="p-title"><h2>' + esc(room.name || m.name) + "</h2><p>" + (ch ? esc(ch.name) + " 담당" : "담당 비서 없음") + " · " + esc(room.statusLabel || "") + "</p></div>";
    html += '<button class="p-close" id="p-close" type="button" aria-label="닫기">✕</button>';
    html += "</div>";
    html += '<div class="p-state ' + (st.dot || "") + '"><span class="live-dot"></span>' + esc(st.label) + "</div>";
    if (room.now) html += '<p class="p-now">' + esc(room.now) + "</p>";

    html += '<div class="p-sec"><h3>업무 스케줄 <span>' + tasks.length + "</span></h3><ul class=\"task-list\">";
    tasks.forEach(function (t) {
      html += "<li><div class=\"t-top\"><strong>" + esc(t.name) + "</strong><span class=\"t-sched\">" + esc(t.schedule) + "</span></div>";
      if (t.detail) html += "<p>" + esc(t.detail) + "</p>";
      if (t.last) html += '<span class="t-last">' + esc(t.last) + "</span>";
      html += "</li>";
    });
    if (!tasks.length) html += "<li><p>등록된 스케줄이 없습니다</p></li>";
    html += "</ul></div>";

    html += '<div class="p-sec"><h3>작업 로그 <span>' + logs.length + "</span></h3><ul class=\"log-list\">";
    logs.slice(0, 10).forEach(function (l, i) {
      var fresh = l.fresh && i < 3 ? " class=\"fresh\"" : "";
      html += "<li" + fresh + "><time>" + esc(l.time) + "</time><span>" + esc(l.text) + "</span></li>";
    });
    if (!logs.length) html += "<li><time>–</time><span>아직 기록이 없습니다</span></li>";
    html += "</ul></div>";

    html += liveOutputsHTML(id, outs);
    html += '<p class="p-foot">작업함 시트와 실시간 연동 · 비식별 정보만 표시합니다.</p>';
    return html;
  }

  function paintAvatarCanvas(ch) {
    var cv = document.getElementById("p-avatar");
    if (!cv || !ch) return;
    var dpr = Math.min(3, window.devicePixelRatio || 1);
    var W = 52, H = 52;
    if (cv.width !== Math.round(W * dpr)) {
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
    }
    cv.style.width = W + "px";
    cv.style.height = H + "px";
    var g = cv.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    g.imageSmoothingEnabled = true;
    /* 인물 뒤 은은한 광 */
    var bg = g.createRadialGradient(W / 2, H * 0.40, 2, W / 2, H * 0.40, W * 0.66);
    bg.addColorStop(0, rgbaC(ch.pal.accent || ch.pal.hair, 0.26));
    bg.addColorStop(1, "rgba(8,14,22,0)");
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    g.save();
    g.translate(W / 2, H - 5);
    g.scale(1.66, 1.66);
    var phase = (nowMs() / 1000) % 4.2;
    drawAvatar3D(g, 0, 0, ch.pal, {
      pose: "stand", dir: "down", t: phase + (ch.pal.phase || 0),
      blink: phase > 3.6 ? Math.min(1, (phase - 3.6) * 6) : 0,
      greet: 0
    });
    g.restore();
  }

  /* ===================== 9-b. 자가발전 회의록 ===================== */
  /* status.enc.json 의 selfImprovements 에 쌓인 회의 기록을 읽어 보여 준다.
     스케줄 루프(3시간 간격)가 새 회차를 이 목록 맨 앞에 넣으면 그대로 반영된다. */

  var sdOpenRound = null;   /* 펼쳐 둔 회의 카드 (null = 최신 회차) */
  var sdOpenNotes = {};     /* 회차 -> 회의록 전문 펼침 여부 */

  function selfdevMeetings() {
    if (!data) return [];
    var s = data.selfImprovements || data.selfDev || data.selfimprovements;
    var list = null;
    if (Object.prototype.toString.call(s) === "[object Array]") list = s;
    else if (s && Object.prototype.toString.call(s.meetings) === "[object Array]") list = s.meetings;
    if (!list || !list.length) return [];
    return list.slice().sort(function (a, b) { return (Number(b && b.round) || 0) - (Number(a && a.round) || 0); });
  }

  function sdWhen(v) {
    var d = v ? new Date(v) : null;
    if (!d || isNaN(d.getTime())) return v || "";
    var p = kstParts(d);
    if (!p) return v;
    return p.month + "/" + p.day + " " + (p.hour === "24" ? "00" : p.hour) + ":" + p.minute;
  }

  function mdInline(s) {
    var out = esc(s);
    out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
    out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    return out;
  }

  /* 회의록 전문(마크다운) → 안전한 HTML. 원문 HTML은 이스케이프하고
     제목·목록·표·인용·구분선만 해석한다. */
  function mdToHTML(md) {
    var lines = String(md || "").replace(/\r\n/g, "\n").split("\n");
    var html = "", listTag = null, para = [], tableRows = [], fence = null;
    var SEP = /^\|?[\s:|-]+\|?$/;

    function flushPara() { if (para.length) { html += "<p>" + para.join("<br/>") + "</p>"; para = []; } }
    function flushList() { if (listTag) { html += "</" + listTag + ">"; listTag = null; } }
    function flushTable() {
      if (!tableRows.length) return;
      html += '<div class="sd-table"><table>' + tableRows.join("") + "</table></div>";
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

  function sdPartLabel(p) {
    if (!p) return "";
    if (typeof p === "string") return p;
    return p.name || p.speaker || "";
  }

  function selfdevHTML() {
    var list = selfdevMeetings();
    var html = "";
    html += '<div class="p-head">';
    html += '<span class="p-avatar" style="display:grid;place-items:center;font-size:22px">🧬</span>';
    html += '<div class="p-title"><h2>자가발전 회의록</h2><p>4개 엔진 · 재귀 자기개선 루프</p></div>';
    html += '<button class="p-close" id="p-close" type="button" aria-label="닫기">✕</button>';
    html += "</div>";

    if (!list.length) {
      html += '<div class="p-state idle"><span class="live-dot"></span>아직 기록이 없습니다</div>';
      html += '<p class="p-hint">자가발전 루프가 3시간 간격으로 회의를 열면 회의록 전문이 여기에 쌓입니다. 잠금을 해제한 화면에서만 열립니다.</p>';
      return html + '<p class="p-foot">기록은 암호화된 현황 자료(status) 안에 보관됩니다.</p>';
    }

    var latest = list[0];
    var commits = (latest && latest.commits) || [];
    html += '<div class="p-state"><span class="live-dot"></span>' +
      esc((latest.round || "?") + "차 완료") +
      (commits.length ? " · 커밋 " + esc(commits[0]) : "") +
      (latest.finishedAt ? " · " + esc(sdWhen(latest.finishedAt)) : "") + "</div>";

    var loopInfo = (data.selfImprovements && data.selfImprovements.updatedAt) || null;
    html += '<p class="p-now">' + esc("회의 " + list.length + "회 기록 · 3시간 간격으로 계속") +
      (loopInfo ? esc(" · 갱신 " + sdWhen(loopInfo)) : "") + "</p>";

    list.forEach(function (m, idx) {
      var round = m.round || (list.length - idx);
      var open = sdOpenRound === null ? idx === 0 : Number(sdOpenRound) === Number(round);
      var notesOpen = !!sdOpenNotes[round];
      var parts = m.participants || [];
      html += '<article class="sd-meet' + (open ? " open" : "") + '" data-round="' + esc(round) + '">';
      html += '<button class="sd-head" type="button" data-sd-toggle="' + esc(round) + '" aria-expanded="' + (open ? "true" : "false") + '">';
      html += '<span class="sd-badge">' + esc(round) + '차</span>';
      html += '<span class="sd-htext"><strong>' + esc(m.title || (round + "차 자가발전 회의")) + '</strong>';
      html += '<em>' + esc(sdWhen(m.startedAt || m.date)) + (m.durationText ? " · " + esc(m.durationText) : "") +
        (parts.length ? " · " + parts.length + "개 엔진" : "") + "</em></span>";
      html += '<span class="sd-caret" aria-hidden="true">▾</span>';
      html += "</button>";

      if (open) {
        html += '<div class="sd-body">';
        if (m.agenda) html += '<p class="sd-agenda"><b>안건</b> ' + esc(m.agenda) + "</p>";
        if (parts.length) {
          html += '<div class="sd-parts">';
          parts.forEach(function (p) {
            var name = sdPartLabel(p);
            if (!name) return;
            var model = (p && p.model) ? p.model : "";
            html += '<span class="sd-part"><b>' + esc(name) + "</b>" + (model ? '<i>' + esc(model) + "</i>" : "") + "</span>";
          });
          html += "</div>";
        }
        var sum = m.summary || [];
        if (sum.length) {
          html += '<ul class="sd-sum">';
          sum.forEach(function (s) { html += "<li>" + esc(s) + "</li>"; });
          html += "</ul>";
        }
        var dec = m.decisions || [];
        if (dec.length) {
          html += '<div class="sd-dec"><h4>확정 범위</h4><ol>';
          dec.forEach(function (d) {
            if (typeof d === "string") { html += "<li>" + esc(d) + "</li>"; return; }
            html += "<li><strong>" + esc(d.what || d.title || "") + "</strong>";
            if (d.file) html += '<span class="sd-file">' + esc(d.file) + "</span>";
            if (d.criteria) html += '<em class="sd-crit">검증 · ' + esc(d.criteria) + "</em>";
            html += "</li>";
          });
          html += "</ol></div>";
        }
        if (commits.length) {
          html += '<div class="sd-commits">커밋 ';
          commits.forEach(function (c) { html += "<code>" + esc(c) + "</code> "; });
          html += "</div>";
        }
        if (m.notes) {
          html += '<button class="sd-note-btn" type="button" data-sd-notes="' + esc(round) + '" aria-expanded="' + (notesOpen ? "true" : "false") + '">' +
            (notesOpen ? "📄 회의록 전문 접기" : "📄 회의록 전문 보기") + "</button>";
          html += '<div class="sd-notes" data-sd-body="' + esc(round) + '"' + (notesOpen ? "" : " hidden") + ">" +
            mdToHTML(m.notes) + "</div>";
        }
        html += "</div>";
      }
      html += "</article>";
    });

    html += '<p class="p-foot">회의는 4개 엔진(제미나이 · 클로드 페르소나 · 챗GPT 페르소나 · 자비스/그록)이 실제로 응답합니다. 새 회차는 자동으로 맨 위에 쌓입니다.</p>';
    return html;
  }

  function bindSelfdevPanelEvents() {
    var heads = panelBody.querySelectorAll("[data-sd-toggle]");
    for (var i = 0; i < heads.length; i++) {
      (function (el) {
        el.addEventListener("click", function () {
          var r = el.getAttribute("data-sd-toggle");
          sdOpenRound = (sdOpenRound !== null && String(sdOpenRound) === String(r)) ? -1 : Number(r);
          renderPanel();
          blip(660, 0.04);
        });
      })(heads[i]);
    }
    var noteBtns = panelBody.querySelectorAll("[data-sd-notes]");
    for (var j = 0; j < noteBtns.length; j++) {
      (function (el) {
        el.addEventListener("click", function () {
          var r = el.getAttribute("data-sd-notes");
          var body = panelBody.querySelector('[data-sd-body="' + r + '"]');
          var next = !(body && !body.hidden);
          sdOpenNotes[r] = next;
          if (body) body.hidden = !next;
          el.setAttribute("aria-expanded", next ? "true" : "false");
          el.textContent = next ? "📄 회의록 전문 접기" : "📄 회의록 전문 보기";
          blip(700, 0.04);
        });
      })(noteBtns[j]);
    }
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

  var ktState = {
    loading: false, error: "", listError: "", status: null, messages: [], loadedAt: "",
    room: "", roomMessages: [], roomLoading: false, roomError: "", olderLoading: false, olderError: "", hasMore: false,
    query: "", mobileOpen: false,
    fav: ktRead(KT_FAV_KEY, []), seen: ktRead(KT_SEEN_KEY, {}),
    sent: ktSentFromStore(), summary: ktRead(KT_SUM_KEY, {}),
    summaryBusy: false, timer: 0, waking: false,
    /* 목록 로드 한 벌 — 진행 중 요청/따라붙을 새로고침 예약(online·수동·폴링 경합 방지) */
    loadPromise: null, reloadQueued: false,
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

  function ktMs(value) {
    if (typeof value === "number") return value;
    var t = Date.parse(String(value || ""));
    return isNaN(t) ? 0 : t;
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

  function ktApi(path, options, timeoutMs) {
    var cfg = loadBrainCfg(), opts = options || {};
    var headers = { "Accept": "application/json" };
    officeAuthHeaders(headers);
    if (opts.body != null) headers["Content-Type"] = "application/json";
    opts.headers = headers;
    opts.cache = "no-store";
    return fetchWithTimeout(cfg.apiUrl.replace(/\/+$/, "") + path, opts, timeoutMs || KT_TIMEOUT_MS).then(function (resp) {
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
    return ktApi("/api/office/kakao/inbox?room=" + encodeURIComponent(room) + "&limit=300&include_archive=1")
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
    ktApi("/api/office/kakao/inbox?room=" + encodeURIComponent(room) + "&limit=300&include_archive=1&before=" + (oldest + 1))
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
        pushToast("❌ " + ktState.olderError.slice(0, 90));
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
      .catch(function (err) { pushToast("❌ " + ktErrText(err, "전송 예약에 실패했습니다").slice(0, 90)); })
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
      pushToast("❌ " + String((err && err.message) || "요약하지 못했습니다").slice(0, 90));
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
     우현피클 [우현피클], 3대장 릴레이는 [릴레이 1단계: 서브봇→우현피클→자비스]. */
  function ktAddTodo(index) {
    var t = ktDraft.todos[index];
    if (!t || !t.task || ktDraft.registered[t.task] || ktDraft.busy) return;
    var pick = ktTodoTarget(ktDraft.target[t.task]);
    var text = AGENT_ROOM_PREFIX[pick.key] + t.task;
    ktDraft.busy = "todo:" + index;
    ktPaint();
    postTask(text, "ceo", function (ok) {
      ktDraft.busy = "";
      if (!ok) {
        pushToast("❌ 작업함 등록 실패 · 연결을 확인해 주세요");
        ktPaint();
        return;
      }
      ktDraft.registered[t.task] = pick.key;
      ktPaint();
      loadTasks();
      setTimeout(function () { loadTasks(); }, 4000);
      pushToast(pick.toast);
      addLive(pick.live + " 작업함 접수 · " + String(t.title || t.task).slice(0, 40), "task");
    });
  }

  /* 📅 카톡 할 일 → 일정 등록 확인 시트.
     목록 버튼은 모달만 열고, 작업함 POST 는 시트의 '등록'을 눌렀을 때만 나간다(자동 등록 금지).
     참석자 초대·외부 발송은 하지 않고, 서브봇 워커가 구글 캘린더에 넣는다. */
  var calModal = document.getElementById("cal-modal");
  var calState = { key: "", busy: false };

  function kstToday() {
    var k = kst();
    return k.y + "-" + pad2(k.m) + "-" + pad2(k.d);
  }

  function calError(text) {
    var el = document.getElementById("cal-err");
    if (!el) return;
    el.textContent = text || "";
    el.hidden = !text;
  }

  /* 날짜·시간이 있는 후보면 그 값으로, 없으면 오늘 날짜·종일로 채운다(사용자가 고칠 수 있다). */
  function ktOpenCalendar(index) {
    var t = ktDraft.todos[index];
    if (!t || !calModal || calState.busy) return;
    var when = String(t.when || "");
    var date = /^\d{4}-\d{2}-\d{2}/.test(when) ? when.slice(0, 10) : "";
    var time = when.length >= 16 ? when.slice(11, 16) : "";
    calState.key = t.task;
    var titleEl = document.getElementById("cal-summary");
    var dateEl = document.getElementById("cal-date");
    var timeEl = document.getElementById("cal-time");
    var memoEl = document.getElementById("cal-memo");
    if (titleEl) titleEl.value = String(t.title || t.task).slice(0, 80);
    if (dateEl) dateEl.value = date || kstToday();
    if (timeEl) timeEl.value = time || "";
    if (memoEl) memoEl.value = String(t.task).slice(0, 500);
    calError("");
    var submit = document.getElementById("cal-submit");
    if (submit) submit.disabled = false;
    calModal.hidden = false;
    calModal.classList.add("open");
    if (titleEl) titleEl.focus();
  }

  function closeCalendar() {
    if (!calModal) return;
    calState.key = "";
    calModal.classList.remove("open");
    calModal.hidden = true;
  }

  function ktSubmitCalendar() {
    if (calState.busy || !calState.key) return;
    var title = String((document.getElementById("cal-summary") || {}).value || "").trim();
    var date = String((document.getElementById("cal-date") || {}).value || "").trim();
    var time = String((document.getElementById("cal-time") || {}).value || "").trim();
    var memo = String((document.getElementById("cal-memo") || {}).value || "").trim();
    if (!title) { calError("제목을 적어 주세요."); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { calError("날짜를 골라 주세요."); return; }
    if (time && !/^\d{2}:\d{2}$/.test(time)) { calError("시간은 HH:MM 형식이어야 합니다."); return; }
    var payload = { title: title.slice(0, 80), date: date, time: time, memo: memo.slice(0, 500) };
    var text = "[서브봇] CALENDAR_ADD " + JSON.stringify(payload);
    var key = calState.key;
    calState.busy = true;
    var submit = document.getElementById("cal-submit");
    if (submit) { submit.disabled = true; submit.textContent = "접수 중…"; }
    calError("");
    postTask(text, "ceo", function (ok) {
      calState.busy = false;
      if (submit) { submit.disabled = false; submit.textContent = "📅 등록"; }
      if (!ok) { calError("등록 요청을 보내지 못했습니다 · 연결을 확인해 주세요"); return; }
      ktDraft.calRegistered[key] = true;
      closeCalendar();
      ktPaint();
      loadTasks();
      setTimeout(function () { loadTasks(); }, 4000);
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

  /* 카톡 화면이 열려 있을 때만 20초마다 조용히 갱신한다(선점 엔드포인트는 부르지 않음). */
  function ktStartPolling() {
    if (ktState.timer) return;
    ktState.timer = setInterval(function () {
      if (document.hidden || !isUnlocked()) return;
      if (document.documentElement.dataset.view !== "kakao") return;
      if (!sel || sel.type !== "kakao") return;
      ktLoad({ forceRoom: !!ktState.room });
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
      paintAvatarCanvas(charById(sel.id));
    } else if (sel.type === "tasks") {
      setHTML(panelBody, tasksHTML());
      bindTaskFilters();
    } else if (sel.type === "brain") {
      setHTML(panelBody, brainHTML());
      bindBrainPanelEvents();
    } else if (sel.type === "groupchat") {
      setHTML(panelBody, groupChatHTML());
      bindGroupChatEvents();
    } else if (sel.type === "kakao") {
      setHTML(panelBody, kakaoHTML());
      bindKakaoEvents();
    } else if (sel.type === "selfdev") {
      setHTML(panelBody, selfdevHTML());
      bindSelfdevPanelEvents();
    } else {
      setHTML(panelBody, roomHTML(sel.id));
    }
    bindTaskRows(panelBody);
    /* 브레인 자문실만 대화 영역을 스크롤시키고 입력바를 아래에 고정한다(M-4) */
    panelBody.classList.toggle("b-panel", sel.type === "brain" || sel.type === "kakao");
    var close = document.getElementById("p-close");
    if (close) close.addEventListener("click", function () { closePanel(); });
    if (isMobile && sel.type !== "brain" && sel.type !== "groupchat" && sel.type !== "kakao") panel.scrollTop = 0;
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
    panel.classList.toggle("brain-wide", !!(target && (target.type === "brain" || target.type === "groupchat" || target.type === "selfdev")));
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
    /* 사용자가 한 번이라도 직접 닫았으면 시작 직후 자동 열림을 취소한다.
       잠금 해제 뒤 늦게 도는 자동 열림 타이머가 방금 닫은 패널을 되살리던 경합을 막는다. */
    userClosedPanel = true;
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

  /* 자가발전 회의록 패널 버튼 */
  var selfdevBtn = $("selfdev-btn");
  if (selfdevBtn) {
    selfdevBtn.addEventListener("click", function () {
      openPanel({ type: "selfdev", id: "selfdev" });
      blip(860, 0.05);
    });
  }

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
    if(stage)stage.classList.remove("expanded");
    if(workHome)workHome.hidden=name!=="dashboard";
    measureStage();
  }
  if(homeWorkBtn)homeWorkBtn.addEventListener("click",function(){showScreen("chat");});
  if(homeNewsBtn)homeNewsBtn.addEventListener("click",function(){showScreen("news");});
  var dashNewsBtn=$("dash-news-btn");if(dashNewsBtn)dashNewsBtn.addEventListener("click",function(){showScreen("news");});
  document.querySelectorAll(".office-nav [data-screen]").forEach(function(b){b.addEventListener("click",function(){showScreen(b.getAttribute("data-screen"));blip(700,0.04);});});
    var dashTasksBtn = $("dash-tasks-btn");
  if (dashTasksBtn) dashTasksBtn.addEventListener("click", function () { openPanel({ type: "tasks", id: "tasks" }); loadTasks(); blip(740, 0.05); });
  var dashBrainBtn = $("dash-brain-btn");
  if (dashBrainBtn) dashBrainBtn.addEventListener("click", function () { openPanel({ type: "brain", id: "brain" }); pingBrainStatus(); blip(780, 0.05); });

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
  function shortRoomName(id) {
    var r = roomData(id);
    if (r && r.name) return r.name;
    return MAP[id] ? MAP[id].name.replace(/^[①②③④]\s*/, "") : id;
  }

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

    chars.forEach(function (ch) {
      if (ch.id === "gemini" || ch.id === "groq" || ch.id === "claude" || ch.id === "chatgpt") return;
      var b = document.createElement("button");
      b.type = "button";
      b.setAttribute("data-ms", "room");
      b.setAttribute("data-room", ch.room);
      setHTML(b, '<i style="background:' + esc(ch.pal.hair) + '"></i>' +
        '<span class="ms-room">' + esc(shortRoomName(ch.room)) + "</span>" +
        '<span class="ms-bubble" data-b="' + esc(ch.id) + '"></span>');
      el.appendChild(b);
    });

    /* 행 클릭은 목록 컨테이너에서 한 번만 받는다(4차 회의 A-2 가드).
       다시 그려도 리스너가 쌓이지 않고, 새로 만든 버튼도 그대로 동작한다. */
    if (!el.getAttribute("data-ms-bound")) {
      el.setAttribute("data-ms-bound", "1");
      el.addEventListener("click", function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest("button[data-ms]") : null;
        if (!btn || !el.contains(btn)) return;
        var kind = btn.getAttribute("data-ms");
        if (kind === "groupchat") {
          openPanel({ type: "groupchat", id: "groupchat" });
        } else {
          openPanel({ type: "room", id: btn.getAttribute("data-room") });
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

  var lastMStatus = 0;
  function updateMobileStatus(tSec) {
    if (!isMobile) return;
    var n = nowMs();
    if (n - lastMStatus < 600) return;
    lastMStatus = n;
    var el = $("mstatus");
    if (!el) return;
    for (var i = 0; i < chars.length; i++) {
      var ch = chars[i];
      var s = el.querySelector('[data-b="' + ch.id + '"]');
      if (s) s.textContent = bubbleText(ch, tSec);
    }
  }

  /* ===================== 10. 라이브 로그 · 토스트 ===================== */

  var liveEl = $("live-log");
  var toastEl = $("toast");
  var toastTimer = null;

  function addLive(text, kind) {
    var li = document.createElement("li");
    li.className = kind || "";
    setHTML(li, "<time>" + hhmm() + "</time><span>" + esc(text) + "</span>");
    liveEl.insertBefore(li, liveEl.firstChild);
    while (liveEl.children.length > 3) liveEl.removeChild(liveEl.lastChild);
  }

  function pushToast(text) {
    toastEl.textContent = text;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove("show"); }, 3200);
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

  /* ===================== 11. 업무 지시 ===================== */

  var RULES = [
    {
      agent: "care", room: "lounge",
      test: /커피|쉬어|쉬자|휴식|힘들|피곤|숨|산책|간식|점심|저녁|밥|충전|컨디션/,
      label: "휴식·컨디션 케어", workBubble: "☕ 휴식중",
      reply: "잠깐 쉬고 올게요 ☕"
    },
    {
      agent: "comms", room: "comms",
      test: /일정|스케줄|캘린더|달력|학사|공지|학교|행정|세금|민원|서류|출석|전화|약속|예약|정산/,
      label: "일정·통신 정리", workBubble: "📅 일정정리",
      reply: "오늘 일정 3건, 내일 1건으로 정리해 뒀어요"
    },
    {
      agent: "research", room: "research",
      test: /증시|주가|브리핑|시장|반도체|메모리|리서치|조사|블로그|노출|검색|유튜브|쇼츠|콘텐츠|분석|점검|자료/,
      label: "자료조사 · 점검", workBubble: "💻 조사중",
      reply: "확인해서 시트에 정리해 뒀습니다"
    },
    {
      agent: "jarvis", room: "ceo",
      test: /.*/,
      label: "보고 · 요약 정리", workBubble: "🫡 보고중",
      reply: "오늘 진행 상황 정리해서 올렸습니다"
    }
  ];

  function matchRule(text) {
    var t = String(text || "").toLowerCase();
    for (var i = 0; i < RULES.length; i++) {
      if (RULES[i].test.test(t)) return RULES[i];
    }
    return RULES[RULES.length - 1];
  }

  function dispatchCommand(raw) {
    var text = String(raw || "").trim();
    if (!text) return;
    var rule = matchRule(text);
    var agent = charById(rule.agent) || charById("jarvis");
    var jarvis = charById("jarvis");

    addLive(text, "user");
    pushSessionLog(rule.room, rule.label + " 지시 접수", "planned");
    pushToast(agent.name + "에게 지시 · " + rule.label);
    blip(880, 0.06);

    if (jarvis) {
      jarvis.bubble = { text: "📥 지시 접수" };
      jarvis.bubbleUntil = nowMs() + 2600;
      /* 지시를 받을 때는 비서실장이 대표실 책상으로 돌아와 있는다 */
      if (jarvis.id !== agent.id) {
        goSeat(jarvis, "📥 지시 접수", 24000);
      }
    }

    /* 자비스 본인이 담당하는 지시 */
    if (agent.id === "jarvis") {
      if (agent.mode === "sit") setBubble(agent, "🫡 지시 확인 중!", 2400);
      else goSeat(agent, "🫡 지시 확인 중!", 2400);
      agent.working = true;
      setTimeout(function () {
        setBubble(agent, rule.workBubble, 12000);
        pushSessionLog(rule.room, rule.label + " · 보고 취합", "active");
        addLive(agent.name + " · " + rule.reply, "agent");
        blip(660, 0.07);
      }, 2400);
      return;
    }

    /* 다른 부서: 대표실로 걸어와 보고 → 자기 자리로 복귀 */
    agent.bubble = null;

    var onReport = function () {
      agent.mode = "stand";
      agent.dir = "up";
      setBubble(agent, "🫡 지시 확인 중!", 3400);

      setTimeout(function () {
        pushSessionLog(rule.room, rule.label + " · 지시 수령 완료", "done");
        addLive(agent.name + " · 지시 확인, 자리로 복귀", "agent");
        setBubble(agent, "🚶 복귀 중", 2400);

        var back = walkToTile(agent, agent.approach, function () {
          stepTo(agent, agent.seat, function () { settleSeat(agent, rule.workBubble, 20000); });
        });

        if (!back) {
          agent.x = agent.seat.x;
          agent.y = agent.seat.y;
          settleSeat(agent, rule.workBubble, 20000);
        }

        setTimeout(function () {
          pushSessionLog(rule.room, rule.label + " · 보고 도착", "done");
          addLive(agent.name + " · " + rule.reply, "done");
          pendingReports = Math.max(0, pendingReports - 1);
          if (jarvis) {
            jarvis.bubble = { text: "✅ 보고 확인" };
            jarvis.bubbleUntil = nowMs() + 3600;
          }
          pushToast(agent.name + " 보고 · " + rule.reply);
          blip(760, 0.08);
        }, 9000);
      }, 3400);
    };

    pendingReports += 1;

    var goReport = function () {
      var ok = walkToTile(agent, REPORT_TILE, onReport);
      if (!ok) {
        agent.x = agent.seat.x;
        agent.y = agent.seat.y;
        pendingReports = Math.max(0, pendingReports - 1);
        settleSeat(agent, rule.workBubble, 20000);
      }
    };

    /* 앉아 있었다면 먼저 자리에서 일어난다 */
    if (agent.mode === "sit" || agent.mode === "stand") leaveSeat(agent, goReport);
    else goReport();
  }

  /* ===================== 11.5 브레인 자문실 (제미나이 Pro × 그록 120B) ===================== */

  var brainStatus = { checked: false, ok: false, pinRequired: false, pinValid: true, geminiModel: "gemini-3.8-pro", groqModel: "openai/gpt-oss-120b (high)", msg: "연결 확인 중…" };
  var brainCfgOpen = false;
  var brainBusy = false;
  var brainTurns = loadBrainHistory();
  var WORK_ITEMS_KEY = "pickle-office-work-items-v1";
  function loadWorkItems() {
    try { var rows = JSON.parse(localStorage.getItem(WORK_ITEMS_KEY) || "[]"); return Array.isArray(rows) ? rows.slice(-30) : []; }
    catch (e) { return []; }
  }
  var workItems = loadWorkItems();
  var workBusy = false;
  function paintWorkHome() { var count = document.getElementById("work-home-count"); if (count) count.textContent = String(workItems.length); }
  function saveWorkItems() {
    try { localStorage.setItem(WORK_ITEMS_KEY, JSON.stringify(workItems.slice(-30))); } catch (e) {}
    paintWorkHome();
  }
  paintWorkHome();
  function findWorkItem(id) {
    for (var i = 0; i < workItems.length; i++) if (workItems[i].id === id) return workItems[i];
    return null;
  }

  function normalizeBrainApi(url) {
    var v = String(url == null ? "" : url).trim().replace(/\/+$/, "");
    if (!v) return DEFAULT_BRAIN_API;
    for (var i = 0; i < LEGACY_BRAIN_APIS.length; i++) {
      if (v.toLowerCase() === LEGACY_BRAIN_APIS[i].toLowerCase()) return DEFAULT_BRAIN_API;
    }
    return v;
  }

  function loadBrainCfg() {
    var cfg = { apiUrl: DEFAULT_BRAIN_API, pin: "" };
    var hadLegacyPin = false;
    try {
      var raw = localStorage.getItem(BRAIN_CFG_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed.apiUrl === "string" && parsed.apiUrl.trim()) cfg.apiUrl = parsed.apiUrl.trim();
        if (parsed && Object.prototype.hasOwnProperty.call(parsed, "pin")) {
          hadLegacyPin = true;
          if (typeof parsed.pin === "string" && parsed.pin) sessionStorage.setItem(BRAIN_PIN_KEY, parsed.pin);
        }
      }
      cfg.pin = sessionStorage.getItem(BRAIN_PIN_KEY) || "";
    } catch (e) {}
    var normalized = normalizeBrainApi(cfg.apiUrl);
    if (normalized !== cfg.apiUrl || hadLegacyPin) {
      cfg.apiUrl = normalized;
      saveBrainCfg(cfg);   /* 옛 임시 주소·평문 PIN 설정을 분리 정리 */
    }
    return cfg;
  }

  function saveBrainCfg(next) {
    var apiUrl = (next && next.apiUrl) || DEFAULT_BRAIN_API;
    var pin = next && typeof next.pin === "string" ? next.pin : "";
    try { localStorage.setItem(BRAIN_CFG_KEY, JSON.stringify({ apiUrl: apiUrl })); } catch (e) {}
    try {
      if (pin) sessionStorage.setItem(BRAIN_PIN_KEY, pin);
      else sessionStorage.removeItem(BRAIN_PIN_KEY);
    } catch (e) {}
  }

  /* ── 접속 PIN 입력란 (M5) ─────────────────────────────────────
     PIN은 sessionStorage에만 두고 DOM에는 절대 값으로 그리지 않는다.
     저장된 PIN이 있으면 placeholder로만 알리고, 입력란이 비어 있으면 기존 값을 유지한다.
     (비밀번호 관리자가 저장을 제안하지 않도록 autocomplete도 끈다.) */
  var PIN_SAVED_TEXT = "저장됨 · 바꾸려면 새 PIN 입력";
  var PIN_EMPTY_TEXT = "PIN 입력 (없으면 비워두기)";

  function pinFieldHTML(cfg) {
    var hasPin = !!(cfg && cfg.pin);
    return '<input id="b-pin" type="password" value="" autocomplete="new-password"' +
      ' placeholder="' + (hasPin ? PIN_SAVED_TEXT : PIN_EMPTY_TEXT) + '"' +
      ' data-pin-saved="' + (hasPin ? "1" : "0") + '" />' +
      (hasPin ? '<button type="button" class="b-mini-btn" data-pin-clear="1">저장된 PIN 지우기</button>' : "");
  }

  /* 입력란이 비어 있으면 저장된 PIN을 그대로 쓰고, 새로 입력했으면 그것으로 교체한다. */
  function readPinFromForm() {
    var pinEl = document.getElementById("b-pin");
    var typed = pinEl ? String(pinEl.value || "").trim() : "";
    var nextPin = typed || loadBrainCfg().pin;
    if (pinEl) {
      pinEl.value = "";
      pinEl.placeholder = nextPin ? PIN_SAVED_TEXT : PIN_EMPTY_TEXT;
      pinEl.setAttribute("data-pin-saved", nextPin ? "1" : "0");
    }
    return nextPin;
  }

  /* 설정 상자가 다시 그려져도 동작하도록 문서 단위로 한 번 맡는다. */
  document.addEventListener("click", function (e) {
    var btn = e.target && e.target.closest ? e.target.closest("[data-pin-clear]") : null;
    if (!btn) return;
    saveBrainCfg({ apiUrl: loadBrainCfg().apiUrl, pin: "" });
    var pinEl = document.getElementById("b-pin");
    if (pinEl) { pinEl.value = ""; pinEl.placeholder = PIN_EMPTY_TEXT; pinEl.setAttribute("data-pin-saved", "0"); }
    if (btn.parentNode) btn.parentNode.removeChild(btn);
    pushToast("저장된 PIN을 지웠습니다 · 필요하면 새 PIN을 입력해 저장하세요");
  });

  /* URL 쿼리(?brain_api=...)가 있으면 서버 주소를 1회 저장 후 주소창에서 정리 */
  (function applyQueryBrainApi() {
    try {
      var u = new URL(location.href);
      var qApi = u.searchParams.get("brain_api");
      if (qApi && /^https?:\/\//i.test(qApi.trim())) {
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

  function loadBrainHistory() {
    try {
      var raw = sessionStorage.getItem(BRAIN_HIST_KEY);
      if (!raw) {
        var legacy = localStorage.getItem(BRAIN_HIST_KEY);
        if (legacy) {
          sessionStorage.setItem(BRAIN_HIST_KEY, legacy);
          raw = legacy;
        }
      }
      localStorage.removeItem(BRAIN_HIST_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.slice(-20) : [];
    } catch (e) { return []; }
  }

  function saveBrainHistory() {
    try {
      var trimmed = brainTurns.slice(-20).map(function (t) {
        return {
          id: t.id, time: t.time, question: t.question, mode: t.mode, round: t.round,
          searchCount: t.searchCount || 0, obsidianCount: t.obsidianCount || 0,
          gemini: t.gemini || "", geminiModel: t.geminiModel || "",
          groq: t.groq || "", groqModel: t.groqModel || "",
          replies: Array.isArray(t.replies) ? t.replies.slice(-8) : [], memberErrors: Array.isArray(t.memberErrors) ? t.memberErrors.slice(-8) : [],
          crux: t.crux || "", actionTask: t.actionTask || "",
          done: !!t.done, error: t.error || ""
        };
      });
      sessionStorage.setItem(BRAIN_HIST_KEY, JSON.stringify(trimmed));
      localStorage.removeItem(BRAIN_HIST_KEY);
    } catch (e) {}
  }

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
          geminiModel: (j && j.gemini_model) || "gemini-3.8-pro",
          groqModel: (j && j.groq_model) || "openai/gpt-oss-120b (high)",
          msg: (j && j.ok) ? ((j.pin_required && !j.pin_valid) ? "PIN 입력 필요" : "업무 처리 서버 준비 완료") : "응답 이상"
        };
        if (sel && (sel.type === "brain" || sel.type === "groupchat")) refreshBrainPanel();
        if (cb) cb(true, brainStatus);
      })
      .catch(function (err) {
        brainStatus.checked = true;
        brainStatus.ok = false;
        brainStatus.msg = (err && err.name === "AbortError")
          ? "서버 응답이 없습니다 · 잠시 뒤 다시 시도해 주세요"
          : "서버 깨우는 중이거나 오프라인";
        if (sel && (sel.type === "brain" || sel.type === "groupchat")) refreshBrainPanel();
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
     서버(브레인 듀오)가 폴백으로 답할 때 본문에 섞어 보내는
     "_(안내: … 모델이 대신 응답했습니다.)_" 줄을 답변에서 떼어 내
     작은 배지로만 보여 준다. 모르는 형식이면 본문을 건드리지 않는다. */
  var NOTICE_HEAD_RE = /^\(?\s*안내\s*[:：]/;
  var NOTICE_FALLBACK_RE = /모델이?\s*대신\s*응답|대신\s*응답했습니다/;

  function noticeEngineName(notice) {
    var tail = String(notice || "").split(/[→>]/).pop() || notice || "";
    var m = tail.match(/openrouter|nemotron|cohere|command-a|cerebras|gemini|groq|제미나이|그록|코히어/i);
    if (!m) return "";
    var k = m[0].toLowerCase();
    if (k === "nemotron") return "OpenRouter nemotron";
    if (k === "openrouter") return "OpenRouter";
    if (k === "cohere" || k === "command-a" || k === "코히어") return "Cohere";
    if (k === "cerebras") return "Cerebras";
    if (k === "gemini" || k === "제미나이") return "Gemini";
    if (k === "groq" || k === "그록") return "Groq";
    return m[0];
  }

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

    return { text: body, notice: notice, model: noticeEngineName(notice) };
  }

  function modelLabelHTML(raw, fallbackLabel) {
    var label = fallbackLabel || "";
    var s = splitModelNotice(raw);
    if (!s.notice || !s.model) return esc(label);
    return esc(label) + ' <span class="b-model-alt">→ ' + esc(s.model) + "</span>";
  }

  function brainBodyHTML(raw) {
    var s = splitModelNotice(raw);
    var html = s.text ? formatBrainText(s.text) : "";
    if (s.notice) {
      var label = s.model ? ("대체 엔진 응답 · " + s.model) : "대체 엔진 응답";
      html += '<div class="b-notice" title="' + esc(s.notice) + '">' + esc(label) + "</div>";
    }
    return html || formatBrainText(raw);
  }

  function brainStatusSummary() {
    if (!brainStatus.checked) return { dot: "idle", label: "업무 서버 연결 확인 중…" };
    if (!brainStatus.ok) return { dot: "idle", label: "브레인 서버 대기 중 (첫 호출 시 자동 기상)" };
    if (brainStatus.pinRequired && !brainStatus.pinValid) return { dot: "idle", label: "접속 PIN 필요 · ⚙️ 설정에서 입력" };
    return { dot: "", label: brainStatus.geminiModel + " × " + brainStatus.groqModel };
  }

  var BRAIN_MEMBERS = [
    { id: "jarvis", name: "자비스", role: "비서실장", emoji: "🫡", color: "#69b9ed" },
    { id: "research", name: "리서치", role: "자료 검증", emoji: "🔎", color: "#72c9b2" },
    { id: "comms", name: "일정", role: "우선순위", emoji: "📅", color: "#d7ad68" },
    { id: "care", name: "케어", role: "생활 지원", emoji: "☕", color: "#d99cbb" },
    { id: "gemini", name: "제미나이", role: "전략 분석", emoji: "💎", color: "#7aa2ff" },
    { id: "groq", name: "그록", role: "반론 검증", emoji: "⚡", color: "#ff9248" },
    { id: "claude", name: "클로드", role: "전제·리스크", emoji: "🟠", color: "#cf987b" },
    { id: "chatgpt", name: "챗GPT", role: "실행 정리", emoji: "🟢", color: "#54b99b" }
  ];

  function brainThreadHTML() {
    var html = "";

    if (!brainTurns.length) {
      html += '<div class="b-empty-guide">';
      html += "<strong>비서들이 대기 중입니다. 편하게 메시지를 남겨 주세요.</strong><br/>";
      html += "자비스·리서치·일정·케어·제미나이·그록·클로드·챗GPT가 각자 담당 관점으로 답합니다.<br/>";
      html += "답변은 개별 프로필과 말풍선으로 실시간 도착합니다.<br/><br/>";
      html += "💡 업무를 시킬 때는 <code>@피클</code> 또는 <code>오늘 일정 정리해줘</code>처럼 입력하면 피클 비서실로 자동 연결됩니다.";
      html += "</div>";
    } else {
      html += '<div class="b-thread" id="b-thread">';
      brainTurns.forEach(function (t) {
        html += '<div class="b-turn" data-turn="' + esc(t.id) + '">';
        html += '<div class="b-user"><span class="b-user-meta">' + esc(t.time) + (t.round > 1 ? " · 🔥 심화 라운드 " + esc(t.round) : "") + "</span>" + esc(t.question) + "</div>";
        if (t.searchCount > 0 || t.obsidianCount > 0) {
          html += '<div class="b-badges">';
          if (t.searchCount > 0) html += '<span class="b-badge">📰 실시간 웹·뉴스 ' + esc(t.searchCount) + "건</span>";
          if (t.obsidianCount > 0) html += '<span class="b-badge">📚 내 옵시디언 노트 ' + esc(t.obsidianCount) + "건 참고</span>";
          html += "</div>";
        }

        var replies = Array.isArray(t.replies) ? t.replies.slice() : [];
        if (!replies.length) {
          if (t.gemini) replies.push({ speaker: "gemini", name: "제미나이 Pro", role: "전략 분석", emoji: "💎", model: t.geminiModel, text: t.gemini });
          if (t.groq) replies.push({ speaker: "groq", name: "그록 120B", role: "반론 검증", emoji: "⚡", model: t.groqModel, text: t.groq, crux: t.crux });
        }
        replies.forEach(function (r) {
          var member = BRAIN_MEMBERS.find(function (m) { return m.id === r.speaker; }) || { id: "assistant", emoji: "🤖", color: "#8b9bb4", role: "비서" };
          html += '<div class="b-card ' + esc(member.id) + '" style="align-self:flex-start;width:fit-content;max-width:94%;padding:9px 12px;border-radius:3px 13px 13px 13px;background:rgba(255,255,255,.055);border-left:3px solid ' + member.color + '"><div class="b-card-head"><span class="b-speaker">' + esc(r.emoji || member.emoji) + ' ' + esc(r.name || member.name || "비서") + '</span><span class="b-model">' + esc(r.model || r.provider || "") + '</span></div>';
          html += '<div class="b-user-meta">' + esc(r.role || member.role) + '</div><div class="b-body">' + brainBodyHTML(r.text || "") + '</div>';
          if (r.crux) html += '<div class="b-crux"><strong>🎯 핵심 갈림길</strong>' + esc(r.crux) + '</div>';
          html += '</div>';
        });
        if (!t.done) {
          BRAIN_MEMBERS.forEach(function (m) {
            if (replies.some(function (r) { return r.speaker === m.id; })) return;
            html += '<div class="b-card ' + esc(m.id) + '" style="align-self:flex-start;width:fit-content;max-width:94%;padding:9px 12px;border-radius:3px 13px 13px 13px;background:rgba(255,255,255,.035);border-left:3px solid ' + esc(m.color) + ';opacity:.72"><div class="b-card-head"><span class="b-speaker">' + esc(m.emoji) + ' ' + esc(m.name) + '</span><span class="b-model">' + esc(m.role) + '</span></div><div class="b-loading">메시지를 읽고 답변을 준비하고 있습니다…</div></div>';
          });
        }
        (t.memberErrors || []).forEach(function (e) {
          html += '<div class="b-card err"><span class="b-speaker">' + esc(e.name || e.speaker || "비서") + '</span><div class="b-body">' + esc(e.message || "응답을 받지 못했습니다.") + '</div></div>';
        });

        if (t.error) {
          html += '<div class="b-card err">' + esc(t.error) + "</div>";
        }

        if (t.done && !t.error) {
          html += '<div class="b-actions">';
          html += '<button type="button" class="b-act" data-act="deeper" data-id="' + esc(t.id) + '"' + (brainBusy ? " disabled" : "") + ">🔥 한 라운드 더 설전!</button>";
          html += '<button type="button" class="b-act pickle" data-act="pickle" data-id="' + esc(t.id) + '">📋 피클에게 지시</button>';
          html += '<button type="button" class="b-act" data-act="obsidian" data-id="' + esc(t.id) + '">💾 옵시디언 저장</button>';
          html += "</div>";
        }
        html += "</div>";
      });
      html += "</div>";
    }
    return html;
  }

  function brainHTML() {
    var cfg = loadBrainCfg();
    var st = brainStatusSummary();
    var html = '<div class="p-head">';
    html += '<span class="p-avatar" style="display:grid;place-items:center;font-size:20px">🧠</span>';
    html += '<div class="p-title"><h2>비서 단체 채팅방</h2><p>8명의 비서가 각자 답변 · 사용자 메시지에만 응답</p></div>';
    html += '<div class="b-head-actions">';
    html += '<button class="b-icon-btn" id="b-clear-btn" type="button" title="대화 기록 비우기" aria-label="대화 비우기">🧹</button>';
    html += '<button class="b-icon-btn" id="b-cfg-btn" type="button" title="연결 · PIN 설정" aria-label="연결 설정">⚙️</button>';
    html += '<button class="p-close" id="p-close" type="button" aria-label="닫기">✕</button>';
    html += "</div></div>";
    html += '<div class="p-state ' + (st.dot || "") + '" id="b-state"><span class="live-dot"></span>' + esc(st.label) + "</div>";
    html += '<div class="b-roster" style="display:flex;gap:7px;overflow-x:auto;padding:9px 2px 5px;white-space:nowrap">';
    BRAIN_MEMBERS.forEach(function (m) {
      html += '<span title="' + esc(m.role) + '" style="display:inline-flex;align-items:center;gap:5px;padding:5px 8px;border:1px solid ' + esc(m.color) + '66;border-radius:999px;font-size:10px;flex:0 0 auto">' + esc(m.emoji) + ' ' + esc(m.name) + '</span>';
    });
    html += "</div>";

    html += '<div class="b-cfg" id="b-cfg-box"' + (brainCfgOpen ? "" : " hidden") + ">";
    html += '<label>Render 브레인 서버 URL<input id="b-api-url" type="url" value="' + esc(cfg.apiUrl) + '" placeholder="https://ai-debate-room-us.onrender.com" /></label>';
    html += '<label>접속 PIN (서버에 OFFICE_ACCESS_PIN 설정 시)' + pinFieldHTML(cfg) + '</label>';
    html += '<div class="b-cfg-row">';
    html += '<button type="button" class="b-mini-btn primary" id="b-cfg-save">저장 · 연결 테스트</button>';
    html += '<button type="button" class="b-mini-btn" id="b-cfg-reset">기본 URL 복원</button>';
    html += "</div></div>";
    html += '<div id="b-thread-wrap">' + brainThreadHTML() + "</div>";
    /* M-4 — 이 패널에 입력창이 없어 어떤 질문도 보낼 수 없는 막다른 화면이었다.
       askBrainDuo와 같은 스트림을 쓰는 입력바를 붙여 브레인 자문실을 완성한다. */
    html += '<div class="gc-composer b-composer">';
    html += '<form class="gc-input-row" id="b-form" autocomplete="off">';
    html += '<label class="sr" for="b-input">비서들에게 물어볼 안건</label>';
    html += '<textarea id="b-input" rows="1" maxlength="1000" placeholder="비서들에게 물어볼 안건을 적어 주세요. 예: 이번 주 블로그 발행 계획 점검해줘"></textarea>';
    html += '<button type="submit" id="b-send"' + (brainBusy ? " disabled" : "") + ">질문</button></form>";
    html += '<div class="gc-chips" role="group" aria-label="예시 질문">';
    BRAIN_CHIPS.forEach(function (c) {
      html += '<button type="button" class="gc-chip" data-b-chip="' + esc(c) + '">' + esc(c) + "</button>";
    });
    html += "</div>";
    html += '<p class="gc-hint">검색·볼트 대조까지 포함해 20초 안팎 걸립니다 · 비서들은 먼저 말을 걸지 않습니다</p></div>';
    html += '<p class="p-foot">일반 대화는 비서 채팅방, 업무 지시는 피클 작업함으로 연결됩니다.</p>';
    return html;
  }

  /* ── 시간 정렬 키 ──────────────────────────────────────────────
     시트 CreatedAt("2026-12-02 16:07:00", KST)과 로컬 작업 id(wk-<ms>)를
     같은 축으로 세워 대화 피드에 시간순으로 섞는다. */
  function taskStampMs(t) {
    var s = String((t && t.CreatedAt) || "");
    var m = s.match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
    if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 9, +m[5], +(m[6] || 0));
    var d = Date.parse(s);
    return isNaN(d) ? 0 : d;
  }
  function workStampMs(it) {
    var parts = String((it && it.id) || "").split("-");
    var n = Number(parts[1]);
    return isFinite(n) && n > 0 ? n : 0;
  }

  function gcFilteredTasks() {
    if (gcFilter === "jarvis") return tasks.filter(function (t) { return taskKind(t) === "jarvis"; });
    if (gcFilter === "servant") return tasks.filter(isServantTask);
    if (gcFilter === "uwon") return tasks.filter(isPartnerTask);
    if (gcFilter === "relay") return tasks.filter(isRelayTask);
    if (gcFilter === "done") return tasks.filter(function (t) { return t.Status === "done"; });
    return tasks;
  }

  /* 🔄 3대장 릴레이 단계 띠 — 1단계 서브봇 → 2단계 우현피클 → 3단계 자비스와 현재 담당자 */
  function gcRelayStripHTML(t) {
    if (!isRelayTask(t)) return "";
    var stage = relayStage(t);
    var done = t.Status === "done";
    var failed = t.Status === "failed";
    var html = '<div class="gc-relay-strip" data-stage="' + stage + '" aria-label="릴레이 ' + stage + '단계 진행 중">';
    RELAY_STAGES.forEach(function (name, i) {
      var n = i + 1;
      var cls = done ? "is-done" : n < stage ? "is-done" : n === stage ? (failed ? "is-fail" : "is-now") : "";
      html += '<span class="gc-relay-step ' + cls + '"><b>' + n + '</b>' + esc(name) + '</span>';
      if (n < RELAY_STAGES.length) html += '<i class="gc-relay-arrow" aria-hidden="true">→</i>';
    });
    var owner = OWNER_META[taskOwnerKey(t)] || OWNER_META.jarvis;
    html += '<span class="gc-relay-owner ' + (done ? "done" : failed ? "failed" : "") + '">' +
      (done ? "✅ 3단계 완료" : failed ? "⚠️ " + stage + "단계 실패" : "⏳ 현재 담당 " + owner.emoji + " " + esc(owner.name)) + '</span></div>';
    return html;
  }

  /* 시트에 들어가기 전(전송 중) 말풍선 — 보낸 즉시 대화에 나타난다 */
  function gcPendingTurnHTML(p) {
    var meta = OWNER_META[p.target] || OWNER_META.jarvis;
    var name = p.target === "relay" ? "릴레이 1단계 · 서브봇" : meta.name;
    var html = '<section class="gc-turn gc-task-turn gc-pending">';
    html += '<div class="gc-user-row"><div class="gc-user-bubble">' + esc(p.text) + '</div><span class="gc-time">' + esc(hhmm()) + " · " + esc(name) + '</span></div>';
    html += '<div class="gc-agent-row"><span class="gc-avatar" aria-hidden="true">' + meta.emoji + '</span><div class="gc-agent-content">' +
      '<span class="gc-agent-name" style="color:' + meta.color + '">' + esc(name) + ' <span>' + (p.failed ? "전송 실패" : "작업함 등록 중") + '</span></span>' +
      '<div class="gc-agent-bubble gc-wait">' + (p.failed ? "작업함에 넣지 못했어요. 잠시 뒤 다시 보내 주세요." : "작업함에 넣는 중이에요…") +
      (p.failed ? "" : '<span class="gc-typing" aria-hidden="true"><span></span><span></span><span></span></span>') + '</div></div></div>';
    return html + '</section>';
  }

  /* 작업함 시트의 한 행 → 지시 말풍선 + 답변 말풍선 */
  function gcTaskTurnHTML(t) {
    var kind = taskKind(t);
    var meta = taskOwnerMeta(t);
    var reply = taskReplyText(t), result = taskResultText(t);
    var body = reply || result;
    var name = meta.name;
    var persona = meta.color;
    var html = '<section class="gc-turn gc-task-turn' + (kind === "relay" ? " gc-relay-turn" : "") + '" data-task="' + esc(t.Id) + '" role="button" tabindex="0" aria-label="지시와 답변 상세 보기">';
    html += '<div class="gc-user-row"><div class="gc-user-bubble">' + esc(taskTitle(t)) + '</div><span class="gc-time">' + esc(fmtTaskTime(t.CreatedAt)) + " · " + esc(name) + '</span></div>';
    html += gcRelayStripHTML(t);
    html += '<div class="gc-agent-row"><span class="gc-avatar" aria-hidden="true">' + meta.emoji + '</span><div class="gc-agent-content">';
    html += '<span class="gc-agent-name" style="color:' + persona + '">' + esc(name) + ' <span>' + esc(statusLabel(t.Status)) + " · " + esc(roomName(t.Room)) + '</span></span>';
    if (body) {
      var flat = String(body).replace(/\s+/g, " ").trim();
      html += '<div class="gc-agent-bubble">' + esc(flat.length > 420 ? flat.slice(0, 420) + "…" : flat) + '</div>';
      if (result) html += '<button type="button" class="gc-open-result" data-task-open="' + esc(t.Id) + '">📄 결과물 전문 보기</button>';
    } else if (t.Status === "pending" || t.Status === "running") {
      var waitText = kind === "jarvis" ? "작업함에 접수됐어요. 처리가 끝나면 답변이 여기로 도착합니다."
        : kind === "relay" ? "🔄 " + relayStage(t) + "단계 " + meta.name.replace(/^릴레이 \d단계 · /, "") + subject(meta.name.replace(/^릴레이 \d단계 · /, "")) + " 이어받으면 진행 상황이 여기에 쌓입니다."
        : meta.label + subject(meta.label) + " 확인하면 여기에 답이 도착합니다.";
      html += '<div class="gc-agent-bubble gc-wait">' + esc(waitText) +
        '<span class="gc-typing" aria-hidden="true"><span></span><span></span><span></span></span></div>';
    } else if (t.Status === "failed") {
      html += '<div class="gc-agent-bubble gc-wait">처리하지 못했어요. 작업함에서 상태를 확인해 주세요.</div>';
    } else {
      html += '<div class="gc-agent-bubble gc-wait">답변 본문이 시트에 저장되지 않았어요.</div>';
    }
    return html + '</div></div></section>';
  }

  /* 비서실 릴레이 숙의 한 건 → 발화 카드 + 🥒 피클 최종 결재 카드 */
  function gcWorkTurnHTML(t) {
    var msgs = Array.isArray(t.messages) ? t.messages : [];
    var html = '<section class="gc-turn gc-work-card" data-work="' + esc(t.id) + '">' +
      '<div class="gc-user-row"><div class="gc-user-bubble">' + esc(t.question) + '</div><span class="gc-time">' + esc(t.time || "") + (t.round > 1 ? " · 🔥 심화 " + esc(t.round) : "") + '</span></div>';
    if (t.worker || t.searchCount || t.obsidianCount) {
      html += '<div class="gc-meta-badges">';
      if (t.worker) html += '<span class="gc-meta-badge">👥 ' + esc(t.worker) + '</span>';
      if (t.searchCount) html += '<span class="gc-meta-badge">📰 웹 ' + esc(t.searchCount) + '건</span>';
      if (t.obsidianCount) html += '<span class="gc-meta-badge">📚 노트 ' + esc(t.obsidianCount) + '건</span>';
      html += '</div>';
    }
    if (t.obsidianPath) {
      html += '<div class="gc-meta-badges"><a class="gc-meta-badge gc-obsidian-saved" href="' + esc(safeUrl(t.obsidianUrl, "#")) + '" target="_blank" rel="noopener noreferrer">💾 ' + esc(t.obsidianPath) + '</a></div>';
    }
    if (msgs.length) {
      html += '<div class="gc-relay-list">';
      msgs.forEach(function (m) {
        var meta = BRAIN_MEMBERS.find(function (x) { return x.id === m.speaker; }) || { color: "#8b9bb4", emoji: "🤖" };
        var parsed = splitModelNotice(m.text || "");
        var badge = modelLabelHTML(m.text || "", m.model || m.provider || "");
        html += '<div class="gc-msg-card" style="border-left-color:' + meta.color + '"><div class="gc-msg-head"><strong>' +
          esc(m.emoji || meta.emoji) + ' ' + esc(m.name || m.speaker) + '</strong><span class="gc-msg-role">' + esc(m.role || "") +
          '</span><span class="gc-msg-model">' + badge + '</span></div><div class="gc-work-result">' + brainBodyHTML(parsed.text || m.text || "") + '</div></div>';
      });
      html += '</div>';
    }
    if (t.status === "running") html += '<div class="gc-thinking-row">' + esc(t.thinkingText || "비서실 팀이 의견을 조율 중입니다…") + '</div>';
    if (t.error) html += '<div class="gc-error">' + esc(t.error) + '</div>';
    if (t.result || t.status === "done") {
      var vParsed = splitModelNotice(t.result || "");
      html += '<div class="gc-verdict-card"><div class="gc-verdict-head"><span>🥒 피클 최종 결재</span><span class="gc-work-status ' + esc(t.status || "done") + '">' + esc(t.verdictModel || "최종 결론") + '</span></div>';
      if (t.result) html += '<div class="gc-work-result">' + brainBodyHTML(vParsed.text || t.result) + '</div>';
      html += '<div class="gc-pickle-worker">담당: ' + esc(t.worker || t.agent || "총괄") + (t.role ? " · " + esc(t.role) : "") + '</div>';
      if (t.crux) html += '<div class="gc-verdict-crux"><strong>🎯 후속 쟁점:</strong> ' + esc(t.crux) + '</div>';
      if (t.actionTask) html += '<div class="gc-verdict-task"><strong>📋 추천 실행안:</strong> ' + esc(t.actionTask) + '</div>';
      html += '</div>';
    }
    if (t.review) html += '<div class="gc-work-review"><strong>독립 검증</strong>' + brainBodyHTML(t.review) + '</div>';
    if (t.status === "done" && t.result) {
      html += '<div class="gc-work-actions"><button type="button" class="b-act pickle" data-work-dispatch="' + esc(t.id) + '">📋 작업함 등록</button>' +
        '<button type="button" class="b-act" data-work-deeper="' + esc(t.id) + '"' + (workBusy ? " disabled" : "") + '>🔥 심화 재논의</button>' +
        '<button type="button" class="b-act" data-work-save="' + esc(t.id) + '">💾 옵시디언 보관</button></div>';
    }
    return html + '</section>';
  }

  function gcEmptyHTML() {
    return '<div class="gc-empty"><div class="gc-empty-icon">🥒</div><strong>피클 비서실이 대기 중입니다.</strong>' +
      '<p>아래 입력창에서 <b>🤖 자비스</b>·<b>🩷 우현피클</b>·<b>🕵️ 서브봇</b>을 부르면 작업함에 등록되고, 답변이 이 대화로 돌아옵니다.</p>' +
      '<p><b>🔄 3대장 릴레이</b>를 고르면 서브봇이 먼저 조사하고 우현피클이 검토한 뒤 자비스가 마무리하는 3단계 바통터치가 시작됩니다.</p>' +
      '<p><b>🧠 비서실 브레인</b>을 고르면 담당 비서들이 서로 반박·보완한 뒤 🥒 피클이 최종 결론을 냅니다. (<code>@전원</code>으로 전체회의)</p>' +
      '<div class="gc-quick"><span>오늘 일정</span><span>증시 브리핑</span><span>블로그 조회수</span><span>광주 날씨</span></div></div>';
  }

  /* 대화 피드 — 시트 작업(지시→답변)과 비서실 숙의를 시간순으로 합친다 */
  function gcFeedHTML() {
    var rows = [];
    tasks.forEach(function (t) { if (taskStampMs(t) > gcClearedAt) rows.push({ ts: taskStampMs(t), seq: 1, html: gcTaskTurnHTML(t) }); });
    pendingChat.forEach(function (p) { rows.push({ ts: p.at, seq: 2, html: gcPendingTurnHTML(p) }); });
    workItems.forEach(function (it) { if (workStampMs(it) > gcClearedAt) rows.push({ ts: workStampMs(it), seq: 3, html: gcWorkTurnHTML(it) }); });
    if (!rows.length) return gcEmptyHTML();
    rows.sort(function (a, b) { return (a.ts - b.ts) || (a.seq - b.seq); });
    if (rows.length > 40) rows = rows.slice(-40);
    return rows.map(function (r) { return r.html; }).join("");
  }

  function gcBoardCardHTML(t) {
    var kind = taskKind(t), meta = taskOwnerMeta(t);
    var reply = taskReplyText(t), result = taskResultText(t);
    var preview = String(reply || result || "").replace(/\s+/g, " ").trim();
    var stageBadge = kind === "relay" ? '<span class="gc-tc-stage">🔄 ' + relayStage(t) + '단계/3</span>' : '';
    var html = '<article class="gc-task-card ' + esc(t.Status || "pending") + (kind === "uwon" ? " is-partner" : kind === "relay" ? " is-relay" : kind === "servant" ? " is-servant" : "") + '" data-task="' + esc(t.Id) + '" role="button" tabindex="0" aria-label="작업 결과물 상세 보기">';
    html += '<div class="gc-tc-top"><span class="gc-tc-owner">' + esc(meta.label) + '</span>' + stageBadge +
      '<span class="gc-tc-status ' + esc(t.Status) + '">' + esc(statusLabel(t.Status)) + '</span>' +
      '<span class="gc-tc-time">' + esc(fmtTaskTime(t.UpdatedAt || t.CreatedAt, true)) + '</span></div>';
    html += '<p class="gc-tc-title">' + esc(taskTitle(t)) + '</p>';
    html += preview
      ? '<p class="gc-tc-reply">' + esc(preview.length > 160 ? preview.slice(0, 160) + "…" : preview) + '</p>'
      : '<p class="gc-tc-reply muted">' + (t.Status === "done" ? "답변 본문이 시트에 저장되지 않았습니다." : (kind === "jarvis" ? "답변 대기 중" : meta.label + " 답변 대기 중")) + '</p>';
    html += '<div class="gc-tc-foot"><span class="gc-tc-id">#' + esc(t.Id) + " · " + esc(roomName(t.Room)) + '</span>';
    if (result) html += '<button type="button" class="gc-tc-copy" data-task-copy="' + esc(t.Id) + '" title="결과물 전문 복사" aria-label="결과물 전문 복사">📋 복사</button>';
    html += result ? '<button type="button" class="gc-tc-open" data-task-open="' + esc(t.Id) + '">📄 결과물 전문</button>' : '<span class="gc-tc-hint">답변 보기 ›</span>';
    return html + '</div></article>';
  }

  function gcBoardHTML() {
    var list = gcFilteredTasks().slice().sort(function (a, b) { return (taskStampMs(b) - taskStampMs(a)) || (Number(b.Id) - Number(a.Id)); });
    if (!list.length) {
      return emptyStateHTML("gc-board-empty", tasks.length ? "이 필터에 해당하는 작업이 없습니다." : "아직 작업함이 비어 있습니다. 왼쪽 대화창에서 지시를 보내 보세요.");
    }
    return list.map(gcBoardCardHTML).join("");
  }

  function gcBoardFiltersHTML() {
    var counts = { jarvis: 0, servant: 0, uwon: 0, relay: 0 }, done = 0;
    tasks.forEach(function (t) {
      counts[taskKind(t)] = (counts[taskKind(t)] || 0) + 1;
      if (t.Status === "done") done++;
    });
    var defs = [["all", "📋 전체", tasks.length], ["jarvis", "🤖 자비스", counts.jarvis], ["servant", "🕵️ 서브봇", counts.servant], ["uwon", "🩷 우현피클", counts.uwon], ["relay", "🔄 3대장 릴레이", counts.relay], ["done", "✅ 완료", done]];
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
    relay: "🔄 3대장 릴레이 · 1단계 서브봇 → 2단계 우현피클 → 3단계 자비스가 바통을 이어받습니다",
    brain: "🧠 비서실 브레인 · 8명 릴레이 토론 후 🥒 피클 최종 결재를 바로 받습니다"
  };
  var GC_TARGETS = [["jarvis", "🤖 자비스"], ["servant", "🕵️ 서브봇"], ["uwon", "🩷 우현피클"], ["relay", "🔄 3대장 릴레이"], ["brain", "🧠 비서실 브레인"]];
  var GC_PLACEHOLDER = {
    jarvis: "🤖 자비스에게 질문하거나 업무를 맡겨 주세요.",
    servant: "🕵️ 서브봇에게 조사·탐색할 일을 적어 주세요.",
    uwon: "🩷 우현피클에게 맡길 일을 적어 주세요.",
    relay: "🔄 3대장에게 맡길 일을 적어 주세요. 서브봇→우현피클→자비스 순서로 이어받습니다.",
    brain: "🧠 비서실에 물어볼 안건을 적어 주세요."
  };
  function gcPlaceholder(kind) { return GC_PLACEHOLDER[kind] || GC_PLACEHOLDER.jarvis; }
  var GC_CHIPS = ["오늘 일정 정리해줘", "증시 브리핑 확인해줘", "블로그 조회수 알려줘", "광주 날씨 알려줘", "내일 할 일 정리해줘"];
  /* 🧠 브레인 자문실 예시 질문 — 입력창을 비워 둔 채 막히지 않게 한다(M-4) */
  var BRAIN_CHIPS = ["이번 주 블로그 발행 계획 점검해줘", "SK하이닉스 보유 관점 정리해줘", "이번 주 약국 운영에서 놓친 게 있을까?", "주말 가족 일정 우선순위 짜줘"];

  /* ── 🤝 피클 3대장 릴레이 채팅방 ───────────────────────────────
     작업함 시트의 한 행을 🍊 서브봇 → 🩷 우현피클 → 🤖 자비스의
     바통터치 대화로 풀어 보여 준다. 서브봇 워커가 1단계 조사를 마치면
     Task를 [릴레이 2단계: …]로 바꾸고 담당자를 넘긴다. */
  function relayTextBlob(t) {
    return [String((t && t.Task) || ""), taskReplyText(t), taskResultText(t)].join("\n");
  }

  /* Task/Reply/Result 어디에든 단계 표시가 있으면 릴레이 작업으로 본다. */
  function hasRelayMark(t) {
    var s = relayTextBlob(t);
    return /\[릴레이/.test(s) || /\[\s*[123]단계/.test(s);
  }

  /* 메인 구현의 isRelayTask(접두사 기준)와 합쳐, Reply/Result에 단계 흔적만 있어도 릴레이 방에 모은다. */
  function isRelayMarked(t) { return hasRelayMark(t); }

  /* 담당자(Assignee)나 [서브봇]·[우현피클] 접두사만 있는 작업 — '전체 에이전트 작업'에서 보여 준다. */
  function isAgentOwnedTask(t) {
    if (isRelayTask(t) || hasRelayMark(t)) return true;
    var a = String((t && t.Assignee) || "").trim();
    if (a === "서브봇" || a === "우현피클" || a === "자비스") return true;
    return taskKind(t) !== "jarvis";
  }

  /* 단계 표기는 한 곳(relayStage)에서 읽고, 여기서는 [2단계·담당자 같은 변형 표기까지만 넓혀 받는다(L-3). */
  function relayStageOf(t) {
    var s = String((t && t.Task) || "");
    if (/릴레이\s*[1-3]\s*단계/.test(s)) return relayStage(t);
    var m = s.match(/\[\s*([123])단계/);
    if (m) return Number(m[1]);
    if (s.indexOf(PARTNER_TAG) === 0) return 2;
    if (s.indexOf("[서브봇]") === 0) return 1;
    var a = String((t && t.Assignee) || "").trim();
    if (a === "우현피클") return 2;
    if (a === "자비스") return 3;
    return 1;
  }

  /* 진행 중이면 지금 바통을 쥔 단계(1~3), 끝났으면 0. */
  function relayLiveStage(t) {
    var st = String((t && t.Status) || "pending");
    if (st === "done" || st === "failed") return 0;
    return relayStageOf(t);
  }

  function relayDisplayTitle(t) {
    var s = String((t && t.Task) || "");
    s = s.replace(/^\s*\[\s*(?:릴레이\s*)?[123]단계[^\]]*\]\s*/, "");
    s = s.replace(/^\s*\[(?:서브봇|우현피클|자비스)\]\s*/, "");
    return s.trim() || "릴레이 지시";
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
      if (stage < 1 || stage > 3) continue;
      marks.push({ stage: stage, start: m.index, bodyStart: re.lastIndex });
    }
    if (!marks.length) {
      out[relayStageOf(t)] = raw.trim();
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
    live.sort(function (a, b) { return (taskStampMs(b) - taskStampMs(a)) || ((Number(b.Id) || 0) - (Number(a.Id) || 0)); });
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
    var html = '<div class="gc-agent-pipe" id="gc-agent-pipe" role="list" aria-label="피클 3대장 릴레이 진행">';
    RELAY_STEPS.forEach(function (a, i) {
      if (i) html += '<span class="gc-pipe-arrow" aria-hidden="true">→</span>';
      var cls = hold === a.stage ? " is-hold" : (hold > a.stage ? " is-past" : "");
      html += '<div class="gc-pipe-step' + cls + '" role="listitem" data-pipe-agent="' + esc(a.key) + '">' +
        '<span class="gc-pipe-emoji" aria-hidden="true">' + esc(a.emoji) + '</span>' +
        '<span class="gc-pipe-name">' + esc(a.name) + '<small>' + esc(a.role) + '</small></span>' +
        (hold === a.stage ? '<b class="gc-pipe-baton">바통</b>' : "") + '</div>';
    });
    html += '</div>';
    if (latest) {
      html += '<p class="gc-pipe-note">최근 릴레이 · <b>' + esc(relayDisplayTitle(latest)) + '</b> — ' +
        esc(RELAY_STEPS[hold - 1] ? RELAY_STEPS[hold - 1].name : "명왕서브봇") +
        esc(subject(RELAY_STEPS[hold - 1] ? RELAY_STEPS[hold - 1].name : "명왕서브봇")) + ' 진행 중</p>';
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
    var html = '<section class="gc-relay-thread ' + esc(t.Status || "pending") + '" data-task="' + esc(t.Id) + '">';
    var headActs = (taskResultText(t) || taskReplyText(t))
      ? '<span class="gc-relay-acts">' +
        '<button type="button" class="gc-relay-act" data-task-copy="' + esc(t.Id) + '" title="결과물 전문 복사" aria-label="결과물 전문 복사">📋</button>' +
        '<button type="button" class="gc-relay-act" data-task-save="' + esc(t.Id) + '" title="옵시디언 업로드" aria-label="옵시디언 업로드">💾</button></span>'
      : "";
    html += '<div class="gc-relay-thread-head"><span class="gc-relay-id">#' + esc(t.Id) + '</span>' +
      '<span class="gc-relay-status ' + esc(t.Status || "pending") + '">' + esc(statusLabel(t.Status)) + '</span>' +
      '<span class="gc-relay-time">' + esc(fmtTaskTime(t.UpdatedAt || t.CreatedAt, true)) + '</span>' + headActs + '</div>';
    html += '<div class="gc-relay-user"><span class="gc-relay-face" aria-hidden="true">👤</span>' +
      '<div class="gc-relay-user-bubble"><span class="gc-relay-user-tag">지시</span>' + esc(relayDisplayTitle(t)) + '</div></div>';
    RELAY_STEPS.forEach(function (a) { html += relayTurnHTML(t, a, parts); });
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
    return '<div class="gc-agents-empty"><div class="gc-empty-icon">🤝</div>' +
      '<strong>아직 3대장 릴레이가 없습니다.</strong>' +
      '<p>🍊 명왕서브봇이 조사하고 → 🩷 우현피클이 검토하고 → 🤖 자비스가 마감합니다. 아래 예시를 눌러 시작해 보세요.</p>' +
      '<div class="gc-relay-examples">' + RELAY_EXAMPLES.map(function (ex) {
        return '<button type="button" class="gc-relay-example" data-gc-relay-example="' + esc(ex) + '">💡 ' + esc(ex) + '</button>';
      }).join("") + '</div></div>';
  }

  function agentsFeedHTML() {
    var list = agentScopedTasks().slice().sort(function (a, b) {
      return (taskStampMs(b) - taskStampMs(a)) || ((Number(b.Id) || 0) - (Number(a.Id) || 0));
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

  function relayTargetsHTML() {
    var defs = [["relay", "🤝 3대장 릴레이"], ["subbot", "🍊 서브봇"], ["uwon", "🩷 우현피클"], ["jarvis", "🤖 자비스"]];
    return defs.map(function (d) {
      var on = gcRelayTarget === d[0];
      return '<button type="button" class="gc-target' + (on ? " is-on" : "") + '" data-gc-relay-target="' + esc(d[0]) + '" aria-pressed="' + (on ? "true" : "false") + '">' + esc(d[1]) + '</button>';
    }).join("");
  }

  function agentsHTML() {
    var html = '<section class="gc-agents-col" aria-label="피클 3대장 에이전트 채팅방">';
    html += '<div class="gc-agents-head"><div class="gc-agents-title"><h3>🤝 에이전트 채팅방</h3>' +
      '<p>피클 3대장 릴레이 · 서브봇 조사 → 우현피클 검토 → 자비스 마감</p></div></div>';
    html += '<div class="gc-agents-pipe-wrap" id="gc-agent-pipe-wrap">' + relayPipelineHTML() + '</div>';
    html += '<div class="gc-agents-bar"><div class="gc-agent-scopes" id="gc-agent-scopes" role="group" aria-label="작업 범위">' + agentScopeButtonsHTML() + '</div>' +
      '<span class="gc-agents-total" id="gc-agents-total">' + agentScopedTasks().length + '건</span></div>';
    html += '<div class="gc-agents-feed" id="gc-agents-feed">' + agentsFeedHTML() + '</div>';
    html += '<div class="gc-agents-composer"><div class="gc-targets" role="group" aria-label="릴레이 시작 대상">' + relayTargetsHTML() + '</div>' +
      '<form class="gc-input-row" id="gc-agents-form" autocomplete="off">' +
      '<label class="sr" for="gc-agent-input">에이전트에게 보낼 지시</label>' +
      '<textarea id="gc-agent-input" rows="1" maxlength="1000" placeholder="🤝 3대장에게 맡길 일을 적어 주세요. 예: 광주 주말 코스 조사해서 일정표로 정리해줘"></textarea>' +
      '<button type="submit" id="gc-agents-send">전달</button></form>' +
      '<p class="gc-hint" id="gc-agents-hint">' + esc(RELAY_TARGET_HINT[gcRelayTarget] || RELAY_TARGET_HINT.relay) + '</p></div>';
    return html + '</section>';
  }

  function paintRelayTargetUI() {
    var btns = document.querySelectorAll("[data-gc-relay-target]");
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].getAttribute("data-gc-relay-target") === gcRelayTarget;
      btns[i].classList.toggle("is-on", on);
      btns[i].setAttribute("aria-pressed", on ? "true" : "false");
    }
    var hint = document.getElementById("gc-agents-hint");
    if (hint) hint.textContent = RELAY_TARGET_HINT[gcRelayTarget] || RELAY_TARGET_HINT.relay;
    var field = document.getElementById("gc-agent-input");
    if (field) {
      field.placeholder = gcRelayTarget === "relay" ? "🤝 3대장에게 맡길 일을 적어 주세요. 예: 광주 주말 코스 조사해서 일정표로 정리해줘"
        : gcRelayTarget === "subbot" ? "🍊 명왕서브봇에게 맡길 조사·자료 수집을 적어 주세요."
        : gcRelayTarget === "uwon" ? "🩷 우현피클에게 맡길 일을 적어 주세요."
        : "🤖 자비스에게 질문하거나 업무를 맡겨 주세요.";
    }
  }

  function bindAgentFeed(root) {
    if (!root) return;
    bindTaskResultActions(root);
    var exs = root.querySelectorAll("[data-gc-relay-example]");
    for (var i = 0; i < exs.length; i++) {
      (function (b) {
        b.addEventListener("click", function () {
          gcRelayTarget = "relay";
          paintRelayTargetUI();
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
      var hit = tasks.some(function (t) { return String(t.Task || "").indexOf(String(p.text).slice(0, 24)) >= 0; });
      return !hit && Date.now() - p.at < 180000;
    });
  }

  function gcRelaySend(raw) {
    var text = String(raw || "").trim();
    if (!text) return false;
    var target = AGENT_ROOM_PREFIX.hasOwnProperty(gcRelayTarget) ? gcRelayTarget : "relay";
    var item = { id: "gcr-" + Date.now() + "-" + Math.floor(Math.random() * 1000), text: text, target: target, at: Date.now(), failed: false };
    relayPending.push(item);
    if (relayPending.length > 6) relayPending.shift();
    gcPaint();
    var feed = document.getElementById("gc-agents-feed");
    if (feed) feed.scrollTop = 0;
    var label = target === "relay" ? "🤝 3대장 릴레이" : target === "subbot" ? "🍊 명왕서브봇" : target === "uwon" ? "🩷 우현피클" : "🤖 자비스";
    /* 시트의 기존 제출 흐름 그대로 — 접두사가 담당자 배정 역할을 한다. */
    postTask(AGENT_ROOM_PREFIX[target] + text, matchRule(text).room, function (ok) {
      if (!ok) {
        item.failed = true;
        addLive("릴레이 작업함 전송 실패 · 잠시 뒤 다시 시도합니다", "warn");
        pushToast("작업함 전송 실패 · 연결을 확인해 주세요");
        gcPaint();
        return;
      }
      addLive(label + " 작업함에 접수됨 (처리 대기 중)", "task");
      pushToast(label + "에게 전달했어요 · 작업함에 접수되면 이 방에 표시됩니다");
      loadTasks();
      setTimeout(function () { loadTasks(); }, 6000);
      setTimeout(function () { loadTasks(); }, 20000);
    });
    return true;
  }

  /* ===== 📚 옵시디언 검색방 =====
     볼트 검색 전용 방. 일반 피드·작업함·릴레이와 기록을 섞지 않고 이 방만의 로컬 기록을 쓴다.
     호출은 group-chat에 mode:"obsidian"—검색 결과(context)→답변(reply)→done NDJSON을 그대로 받는다. */
  var OBS_KEY = "jabis-office-obsidian-v1";
  var obsTurns = [];
  var obsBusy = false;
  try {
    var obsSaved = JSON.parse(localStorage.getItem(OBS_KEY) || "[]");
    if (Array.isArray(obsSaved)) obsTurns = obsSaved.slice(-20);
  } catch (e) { obsTurns = []; }
  function saveObsTurns() {
    try { localStorage.setItem(OBS_KEY, JSON.stringify(obsTurns.slice(-20))); } catch (e) {}
  }
  var OBS_CHIPS = ["내가 최근에 적은 메모 요약해줘", "지난 회의에서 정한 것 찾아줘", "이번 달 블로그 아이디어 모아줘", "여행 계획 노트 보여줘"];

  function obsNoteChipHTML(n) {
    var title = String((n && n.title) || "").trim() || String((n && n.path) || "").replace(/\.md$/i, "").split("/").pop() || "노트";
    var ref = String((n && n.reference) || "").trim() || ("[[" + title + "]]");
    return '<button type="button" class="gc-obs-note" data-obs-copy="' + esc(ref) + '" title="' + esc((n && n.path) || ref) + '">📄 ' + esc(ref) + "</button>";
  }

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
    if (!t.done && !t.error) html += '<div class="gc-obs-loading">📚 볼트에서 노트를 찾고 답을 쓰는 중…</div>';
    if (t.error) html += '<div class="gc-obs-err">' + esc(t.error) + "</div>";
    return html + "</div>";
  }

  function obsidianFeedHTML() {
    if (!obsTurns.length) {
      return '<div class="gc-obs-empty"><strong>📚 옵시디언 검색방</strong>' +
        "볼트에 쌓인 노트에서 바로 찾아 답합니다. gemini-4-hydrogen (low) 초고속 검색입니다.<br/>" +
        "참고한 노트는 [[노트명]] 칩으로 보여 주고, 칩을 누르면 위키링크를 복사합니다.<br/><br/>" +
        "아래 예시를 누르거나 질문을 적어 보세요.</div>";
    }
    return obsTurns.slice(-20).map(obsTurnHTML).join("");
  }

  function bindObsidianFeed(root) {
    if (!root) return;
    var chips = root.querySelectorAll("[data-obs-copy]");
    for (var i = 0; i < chips.length; i++) {
      (function (b) {
        b.addEventListener("click", function () {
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
    if (cnt) cnt.textContent = obsTurns.length ? String(obsTurns.length) : "";
  }

  /* 이전 질문·답변 3쌍만 맥락으로 보낸다("그 노트 더 자세히"). */
  function obsHistoryPayload() {
    var out = [];
    obsTurns.slice(-3).forEach(function (t) {
      out.push({ speaker: "user", text: String(t.question || "").slice(0, 300) });
      if (t.reply && t.reply.text) out.push({ speaker: "옵시디언", text: String(t.reply.text).slice(0, 300) });
    });
    return out;
  }

  function askObsidian(raw) {
    var q = String(raw || "").trim();
    if (!q) return;
    if (obsBusy) { pushToast("📚 옵시디언 검색이 아직 답을 찾고 있습니다"); return; }
    var turn = { id: "ob-" + Date.now() + "-" + Math.floor(Math.random() * 1000), time: hhmm(), question: q, notes: [], reply: null, done: false, error: "" };
    var historyPayload = obsHistoryPayload();
    obsTurns.push(turn);
    if (obsTurns.length > 20) obsTurns = obsTurns.slice(-20);
    obsBusy = true;
    paintObsidianFeed();
    addLive("옵시디언 검색 · " + q.slice(0, 32), "user");
    blip(880, 0.05);
    streamGroupChat({ message: q, history: historyPayload, mode: "obsidian", stream: true }, function (evt) {
      if (!evt || !evt.type) return;
      if (evt.type === "context") {
        turn.notes = Array.isArray(evt.notes) ? evt.notes : turn.notes;
      } else if (evt.type === "reply") {
        turn.reply = {
          speaker: evt.speaker || "obsidian", name: evt.name || "옵시디언", role: evt.role || "볼트 검색",
          emoji: evt.emoji || "📚", provider: evt.provider || "", model: evt.model || "", text: evt.text || ""
        };
        if (Array.isArray(evt.notes) && evt.notes.length) turn.notes = evt.notes;
      } else if (evt.type === "done") {
        turn.done = true;
      } else if (evt.type === "error") {
        turn.error = evt.message || "옵시디언 검색 오류가 발생했습니다.";
        turn.done = true;
      }
      paintObsidianFeed();
    })
      .then(function () {
        turn.done = true;
        obsBusy = false;
        saveObsTurns();
        paintObsidianFeed();
        addLive("옵시디언 검색 · 답변 도착", "done");
      })
      .catch(function (err) {
        turn.error = (err && err.message) ? err.message : "옵시디언 검색 서버와 연결하지 못했습니다.";
        turn.done = true;
        obsBusy = false;
        saveObsTurns();
        paintObsidianFeed();
        pushToast("❌ " + String(turn.error).slice(0, 100));
      });
  }

  function obsidianHTML() {
    var html = '<section class="gc-obsidian-col" aria-label="📚 옵시디언 검색">';
    html += '<div class="gc-obs-head"><div class="gc-obs-title"><h3>📚 옵시디언 검색 <span class="gc-obs-total" id="gc-obs-count">' + (obsTurns.length ? obsTurns.length : "") + "</span></h3>" +
      "<p>볼트 노트에서 바로 찾는 초고속 검색 · gemini-4-hydrogen (low)</p></div></div>";
    html += '<div class="gc-obs-feed" id="gc-obs-feed">' + obsidianFeedHTML() + "</div>";
    html += '<div class="gc-obs-composer"><form class="gc-input-row" id="gc-obs-form" autocomplete="off">' +
      '<label class="sr" for="gc-obs-input">옵시디언에 물어볼 질문</label>' +
      '<textarea id="gc-obs-input" rows="1" maxlength="500" placeholder="📚 볼트에 물어보세요. 예: 지난주에 정리한 광주 여행 코스 노트 찾아줘"></textarea>' +
      '<button type="submit" id="gc-obs-send">검색</button></form>' +
      '<div class="gc-chips" id="gc-obs-chips" role="group" aria-label="빠른 질문">' +
      OBS_CHIPS.map(function (c) { return '<button type="button" class="gc-chip" data-obs-chip="' + esc(c) + '">' + esc(c) + "</button>"; }).join("") + "</div>" +
      '<p class="gc-hint" id="gc-obs-hint">볼트는 읽기만 합니다 · 참고한 노트와 경로가 칩으로 돌아옵니다</p></div>';
    return html + "</section>";
  }

  function groupChatHTML() {
    var cfg = loadBrainCfg(), st = brainStatusSummary();
    var html = '<div class="gc-shell" data-gc-tab="' + esc(gcTab) + '">';
    html += '<div class="p-head gc-head gc-app-bar"><span class="p-avatar gc-room-avatar">🥒</span>' +
      '<div class="p-title"><h2>피클 비서<span class="gc-live" aria-hidden="true"><i></i>LIVE</span></h2>' +
      '<p>피클에게 직접 지시하고 답변받기 · 작업함 결과물 실시간 관제</p></div>' +
      '<div class="gc-app-actions">' +
      '<button type="button" class="b-icon-btn" id="gc-refresh" title="작업함 새로고침" aria-label="작업함 새로고침">⟳</button>' +
      '<button type="button" class="b-icon-btn" id="b-clear-btn" title="대화 기록 비우기" aria-label="대화 비우기">🧹</button>' +
      '<button type="button" class="b-icon-btn" id="b-cfg-btn" title="연결 · PIN 설정" aria-label="연결 설정">⚙️</button>' +
      '<button type="button" class="p-close" id="gc-close" aria-label="피클 대화 닫기">✕</button></div></div>';
    html += '<div class="gc-subbar"><span class="gc-status" id="gc-status"><span class="live-dot"></span>' + esc(gcStatusText()) + '</span>' +
      '<span class="gc-workflow"><span>안건 접수</span><i>→</i><span>비서 릴레이 토론</span><i>→</i><span>🥒 피클 최종 결재</span></span></div>';
    html += '<div class="b-cfg" id="b-cfg-box"' + (brainCfgOpen ? "" : " hidden") + '><label>Render 서버 URL<input id="b-api-url" type="url" value="' + esc(cfg.apiUrl) + '" /></label><label>접속 PIN' + pinFieldHTML(cfg) + '</label><div class="b-cfg-row"><button type="button" class="b-mini-btn primary" id="b-cfg-save">저장 · 연결 테스트</button><button type="button" class="b-mini-btn" id="b-cfg-reset">기본 URL 복원</button></div></div>';
    html += '<div class="gc-subtabs" role="tablist" aria-label="피클 대화 화면 전환">' +
      '<button type="button" role="tab" class="gc-subtab' + (gcTab === "chat" ? " is-on" : "") + '" data-gc-tab-btn="chat" aria-selected="' + (gcTab === "chat" ? "true" : "false") + '">💬 피클 대화</button>' +
      '<button type="button" role="tab" class="gc-subtab' + (gcTab === "board" ? " is-on" : "") + '" data-gc-tab-btn="board" aria-selected="' + (gcTab === "board" ? "true" : "false") + '">📋 작업함 결과물 <b id="gc-board-count">' + tasks.length + '</b></button>' +
      '<button type="button" role="tab" class="gc-subtab' + (gcTab === "agents" ? " is-on" : "") + '" data-gc-tab-btn="agents" aria-selected="' + (gcTab === "agents" ? "true" : "false") + '">🤝 에이전트 채팅방 <b id="gc-agents-count">' + relayBadgeText() + '</b></button>' +
      '<button type="button" role="tab" class="gc-subtab' + (gcTab === "obsidian" ? " is-on" : "") + '" data-gc-tab-btn="obsidian" aria-selected="' + (gcTab === "obsidian" ? "true" : "false") + '">📚 옵시디언 검색 <b id="gc-obs-tab-count">' + (obsTurns.length ? obsTurns.length : "") + '</b></button></div>';
    html += '<div class="gc-split-layout">';
    html += '<section class="gc-chat-col" aria-label="피클 대화 피드">';
    html += '<div class="gc-feed" id="gc-feed"><div class="gc-thread-list" id="b-thread-wrap">' + gcFeedHTML() + '</div></div>';
    html += '<div class="gc-composer">';
    html += '<div class="gc-targets" role="group" aria-label="지시 대상 선택">';
    GC_TARGETS.forEach(function (d) {
      var on = gcOwner === d[0];
      html += '<button type="button" class="gc-target' + (on ? " is-on" : "") + '" data-gc-owner="' + esc(d[0]) + '" aria-pressed="' + (on ? "true" : "false") + '">' + esc(d[1]) + '</button>';
    });
    html += '</div><form class="gc-input-row" id="gc-form" autocomplete="off">' +
      '<label class="sr" for="gc-input">피클에게 보낼 메시지</label>' +
      '<textarea id="gc-input" rows="1" maxlength="1000" placeholder="' + esc(gcPlaceholder(gcOwner)) + '"></textarea>' +
      '<button type="submit" id="gc-send">전송</button></form>' +
      '<p class="gc-hint" id="gc-hint">' + esc(GC_OWNER_HINT[gcOwner] || GC_OWNER_HINT.jarvis) + '</p>' +
      '<div class="gc-chips" id="gc-chips" role="group" aria-label="빠른 요청">' +
      GC_CHIPS.map(function (c) { return '<button type="button" class="gc-chip" data-gc-chip="' + esc(c) + '">' + esc(c) + '</button>'; }).join("") + '</div>';
    html += '</div></section>';
    html += '<section class="gc-board-col" aria-label="작업함 결과물">';
    html += '<div class="gc-board-head"><h3>📋 작업함 결과물 <span id="gc-board-total">' + tasks.length + '</span></h3>' +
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
    /* 피드에는 작업(숙의) 카드의 📋·🔥·💾 버튼도 함께 그려진다.
       다시 그린 뒤 bindWorkButtons를 빠뜨리면 버튼이 눌러도 아무 반응이 없다. */
    if (thread) { setHTML(thread, gcFeedHTML()); bindTaskRows(thread); bindWorkButtons(thread); }
    var board = boardBox;
    if (board) { setHTML(board, gcBoardHTML()); bindTaskRows(board); }
    var filt = document.getElementById("gc-board-filters");
    if (filt) { setHTML(filt, gcBoardFiltersHTML()); bindGcFilterButtons(filt); }
    var st = document.getElementById("gc-status");
    if (st) setHTML(st, '<span class="live-dot"></span>' + esc(gcStatusText()));
    var tot = document.getElementById("gc-board-total"), cnt = document.getElementById("gc-board-count");
    if (tot) tot.textContent = tasks.length;
    if (cnt) cnt.textContent = tasks.length;
    var foot = document.getElementById("gc-board-foot");
    if (foot) foot.textContent = tasksFootText();
    /* 🤝 에이전트 채팅방 — 파이프라인·피드·배지도 같은 시점에 갱신한다 */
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
    var agentCount = document.getElementById("gc-agents-count");
    if (agentCount) agentCount.textContent = relayBadgeText();
    var obsTabCount = document.getElementById("gc-obs-tab-count");
    if (obsTabCount) obsTabCount.textContent = obsTurns.length ? String(obsTurns.length) : "";
    paintObsidianFeed();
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
    if (next !== "jarvis" && next !== "servant" && next !== "uwon" && next !== "relay" && next !== "brain") return;
    gcOwner = next;
    if (next === "jarvis" || next === "servant" || next === "uwon" || next === "relay") {
      taskOwner = next;
      try { localStorage.setItem(TASK_OWNER_KEY, next); } catch (e) {}
      if (cmdOwnerHint) paintOwnerUI();
    }
    paintGcOwnerUI();
  }

  function setGcTab(next) {
    gcTab = next === "board" ? "board" : next === "agents" ? "agents" : next === "obsidian" ? "obsidian" : "chat";
    var shell = document.querySelector(".gc-shell");
    if (shell) shell.setAttribute("data-gc-tab", gcTab);
    var tabs = document.querySelectorAll("[data-gc-tab-btn]");
    for (var i = 0; i < tabs.length; i++) {
      var on = tabs[i].getAttribute("data-gc-tab-btn") === gcTab;
      tabs[i].classList.toggle("is-on", on);
      tabs[i].setAttribute("aria-selected", on ? "true" : "false");
    }
    if (gcTab === "chat") {
      var feedBox = document.getElementById("gc-feed");
      if (feedBox) setTimeout(function () { feedBox.scrollTop = feedBox.scrollHeight; }, 20);
      var field = document.getElementById("gc-input");
      if (field) field.focus();
      return;
    }
    if (gcTab === "agents") {
      gcPaint();
      var agentFeed = document.getElementById("gc-agents-feed");
      if (agentFeed) setTimeout(function () { agentFeed.scrollTop = 0; }, 20);
      var agentField = document.getElementById("gc-agent-input");
      if (agentField && !isMobile) agentField.focus();
      return;
    }
    if (gcTab === "obsidian") {
      paintObsidianFeed();
      var obsBox = document.getElementById("gc-obs-feed");
      if (obsBox) setTimeout(function () { obsBox.scrollTop = obsBox.scrollHeight; }, 20);
      var obsField = document.getElementById("gc-obs-input");
      if (obsField && !isMobile) obsField.focus();
    }
  }

  function bindGcFilterButtons(root) {
    if (!root) return;
    var btns = root.querySelectorAll("[data-gc-filter]");
    for (var i = 0; i < btns.length; i++) {
      (function (el) {
        el.addEventListener("click", function () {
          var v = el.getAttribute("data-gc-filter");
          gcFilter = (v === "jarvis" || v === "servant" || v === "uwon" || v === "relay" || v === "done") ? v : "all";
          gcPaint();
          blip(720, 0.04);
        });
      })(btns[i]);
    }
  }

  /* 지시 대상에 따라 시트 Task 앞에 붙일 접두사 — 워커들이 이 표시를 보고 자기 담당 행만 집어 간다 */
  function gcTaskPrefix(kind) {
    if (kind === "uwon") return PARTNER_TAG + " ";
    if (kind === "servant") return SERVANT_TAG + " ";
    if (kind === "relay") return RELAY_PREFIX + " ";
    return "";
  }

  /* 시트 작업함에 넣는 낙관적 말풍선 — 실패하면 그 자리에서 실패로 바꾼다 */
  function gcSendMessage(raw) {
    var text = String(raw || "").trim();
    if (!text) return;
    if (gcOwner === "brain") {
      askWork(text);
      return;
    }
    var kind = gcOwner;
    var meta = OWNER_META[kind] || OWNER_META.jarvis;
    var rule = matchRule(text);
    var item = {
      id: "gcp-" + Date.now() + "-" + Math.floor(Math.random() * 1000),
      text: text, target: kind, at: Date.now(), failed: false
    };
    pendingChat.push(item);
    if (pendingChat.length > 6) pendingChat.shift();
    gcPaint();
    var feedBox = document.getElementById("gc-feed");
    if (feedBox) feedBox.scrollTop = feedBox.scrollHeight;
    postTask(gcTaskPrefix(kind) + text, rule.room, function (ok) {
      if (!ok) {
        item.failed = true;
        addLive("작업함 전송 실패 · 잠시 뒤 다시 시도합니다", "warn");
        pushToast("작업함 전송 실패 · 연결을 확인해 주세요");
        gcPaint();
        return;
      }
      addLive(kind === "jarvis" ? "작업함에 접수됨 (처리 대기 중)" : meta.label + " 작업함에 접수됨 (처리 대기 중)", "task");
      pushToast(kind === "jarvis" ? "작업함에 접수했어요 · 답변이 오면 이 대화에 표시됩니다"
        : kind === "relay" ? "🔄 3대장 릴레이 시작 · 1단계 서브봇이 이어받으면 이 대화에 표시됩니다"
        : meta.label + "에게 전달했어요 · 답변이 오면 이 대화에 표시됩니다");
      loadTasks();
      setTimeout(function () { loadTasks(); }, 4000);
      setTimeout(function () { loadTasks(); }, 15000);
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

    var pills = document.querySelectorAll("[data-gc-owner]");
    for (var j = 0; j < pills.length; j++) {
      (function (b) {
        b.addEventListener("click", function () {
          setGcOwner(b.getAttribute("data-gc-owner"));
          if (field) field.focus();
          blip(760, 0.04);
        });
      })(pills[j]);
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

    /* 🤝 에이전트 채팅방 — 시작 대상·작업 범위·릴레이 지시 */
    var relayTargets = document.querySelectorAll("[data-gc-relay-target]");
    for (var rt = 0; rt < relayTargets.length; rt++) {
      (function (b) {
        b.addEventListener("click", function () {
          var v = b.getAttribute("data-gc-relay-target");
          if (AGENT_ROOM_PREFIX.hasOwnProperty(v)) gcRelayTarget = v;
          paintRelayTargetUI();
          var af = document.getElementById("gc-agent-input");
          if (af && !isMobile) af.focus();
          blip(760, 0.04);
        });
      })(relayTargets[rt]);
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

    /* ⚙️ 연결 설정 · 🧹 대화 비우기 — 브레인 패널과 같은 동작 */
    var cfgBtn = document.getElementById("b-cfg-btn");
    if (cfgBtn) cfgBtn.addEventListener("click", function () {
      brainCfgOpen = !brainCfgOpen;
      var box = document.getElementById("b-cfg-box");
      if (box) box.hidden = !brainCfgOpen;
    });
    var clearBtn = document.getElementById("b-clear-btn");
    if (clearBtn) clearBtn.addEventListener("click", function () {
      if (workBusy) { pushToast("업무 처리 중에는 기록을 비울 수 없습니다"); return; }
      if (!armClearOrRun(clearBtn, "대화를 비웁니다")) return;
      /* 📚 옵시디언 검색방은 자기 기록만 비운다(볼트 노트는 읽기 전용) */
      if (gcTab === "obsidian") {
        obsTurns = [];
        saveObsTurns();
        paintObsidianFeed();
        pushToast("📚 옵시디언 검색 기록을 비웠습니다 · 볼트 노트는 그대로입니다");
        return;
      }
      workItems = [];
      pendingChat = [];
      gcClearedAt = Date.now();
      try { localStorage.setItem("jabis-office-gc-cleared-v1", String(gcClearedAt)); } catch (e) {}
      saveWorkItems();
      gcPaint();
      pushToast("대화를 비웠습니다 · 작업함 기록은 오른쪽 보드에 남아 있어요");
    });
    var saveCfgBtn = document.getElementById("b-cfg-save");
    if (saveCfgBtn) saveCfgBtn.addEventListener("click", function () {
      var urlEl = document.getElementById("b-api-url");
      var nextUrl = (urlEl ? urlEl.value : "").trim().replace(/\/+$/, "") || DEFAULT_BRAIN_API;
      var nextPin = readPinFromForm();
      saveBrainCfg({ apiUrl: nextUrl, pin: nextPin });
      pushToast("연결 테스트 중…");
      pingBrainStatus(function (ok, st) {
        if (ok && st.pinValid) {
          brainCfgOpen = false;
          var box = document.getElementById("b-cfg-box");
          if (box) box.hidden = true;
          pushToast("✅ 브레인 서버 연결 확인!");
        } else if (ok && !st.pinValid) {
          pushToast("⚠ PIN이 일치하지 않습니다");
        } else {
          pushToast("⚠ 서버 응답 대기 중 — 주소와 Render 상태를 확인해 주세요");
        }
      });
    });
    var resetCfgBtn = document.getElementById("b-cfg-reset");
    if (resetCfgBtn) resetCfgBtn.addEventListener("click", function () {
      var urlEl = document.getElementById("b-api-url");
      if (urlEl) urlEl.value = DEFAULT_BRAIN_API;
    });

    bindBrainActButtons(panelBody);
    bindWorkButtons(panelBody || panel);
    gcAutoGrow(field);

    var feedBox = document.getElementById("gc-feed");
    if (feedBox) setTimeout(function () { feedBox.scrollTop = feedBox.scrollHeight; }, 20);
  }

  function findTurnById(id) {
    for (var i = 0; i < brainTurns.length; i++) if (brainTurns[i].id === id) return brainTurns[i];
    return null;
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
      pushToast("⚠ GitHub 커밋 실패 · " + String(j.commit_error).slice(0, 100) + " (Markdown으로 내려받음)");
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
    pushToast("🔐 로그인 세션이 만료됐습니다. 다시 로그인해 주세요");
    addLive("로그인 세션 만료 · 다시 로그인해 주세요", "error");
    setTimeout(function () { location.reload(); }, 1400);
  }

  function saveRoundToObsidian(turn, btn) {
    if (!turn) { return; }
    if (btn && btn.getAttribute("data-busy") === "1") return;
    if (btn) { btn.setAttribute("data-busy", "1"); btn.disabled = true; }
    var entries = ["[오공 님] " + turn.question];
    if (Array.isArray(turn.replies) && turn.replies.length) turn.replies.forEach(function (r) { entries.push("[" + (r.name || r.speaker) + "] " + (r.text || "")); });
    else { if (turn.gemini) entries.push("[제미나이 Pro] " + turn.gemini); if (turn.groq) entries.push("[그록 120B] " + turn.groq + (turn.crux ? "\n핵심 쟁점: " + turn.crux : "")); }

    pushToast("💾 옵시디언 00_Inbox에 보관 중…");
    postObsidianSave({ topic: turn.question.slice(0, 60), entries: entries })
      .then(function (j) { afterObsidianSave(j); })
      .catch(function (err) {
        pushToast("❌ 옵시디언 보관 실패 · " + String((err && err.message) || "네트워크 오류").slice(0, 120));
      })
      .finally(function () { if (btn) { btn.removeAttribute("data-busy"); btn.disabled = false; } });
  }

  function bindBrainActButtons(root) {
    var acts = (root || panelBody).querySelectorAll("[data-act]");
    for (var i = 0; i < acts.length; i++) {
      (function (btn) {
        btn.addEventListener("click", function () {
          var act = btn.getAttribute("data-act");
          var t = findTurnById(btn.getAttribute("data-id"));
          if (!t) return;
          if (act === "deeper") {
            askBrainDuo(t.crux || t.question, { mode: "deeper", round: (t.round || 1) + 1, lastCrux: t.crux || "" });
          } else if (act === "pickle") {
            var taskCmd = t.actionTask || t.question;
            issueCommand(taskCmd);
            pushToast("📋 피클에게 업무 지시 완료: " + taskCmd.slice(0, 36));
          } else if (act === "obsidian") {
            saveRoundToObsidian(t, btn);
          }
        });
      })(acts[i]);
    }
  }

  function bindWorkButtons(root) {
    var box = root || panelBody || panel;
    var saves = box.querySelectorAll("[data-work-save]");
    for (var i = 0; i < saves.length; i++) (function (b) { b.addEventListener("click", function () { saveWorkToObsidian(b.getAttribute("data-work-save"), b); }); })(saves[i]);
    var dispatches = box.querySelectorAll("[data-work-dispatch]");
    for (var j = 0; j < dispatches.length; j++) (function (b) { b.addEventListener("click", function () { var it = findWorkItem(b.getAttribute("data-work-dispatch")); if (it) { var cmd = it.actionTask || it.question; issueCommand(cmd); pushToast("📋 작업함 등록 요청: " + cmd.slice(0, 32)); } }); })(dispatches[j]);
    var deepers = box.querySelectorAll("[data-work-deeper]");
    for (var k = 0; k < deepers.length; k++) (function (b) { b.addEventListener("click", function () { var it = findWorkItem(b.getAttribute("data-work-deeper")); if (it) askWork(it.crux ? it.question + " (심화 쟁점: " + it.crux + ")" : it.question, { round: (it.round || 1) + 1 }); }); })(deepers[k]);
  }

  function refreshBrainPanel() {
    if (!sel) return;
    if (sel.type === "groupchat") { gcPaint(); return; }
    if (sel.type !== "brain") return;
    var wrap = document.getElementById("b-thread-wrap");
    if (!wrap) { renderPanel(); return; }
    var inner = panel.querySelector(".panel-inner") || panel;
    var nearBottom = !inner || (inner.scrollHeight - inner.scrollTop - inner.clientHeight < 80);
    var st = brainStatusSummary();
    var stEl = document.getElementById("b-state");
    if (stEl) {
      stEl.className = "p-state " + (st.dot || "");
      setHTML(stEl, '<span class="live-dot"></span>' + esc(st.label));
    }
    var cfgBox = document.getElementById("b-cfg-box");
    if (cfgBox) cfgBox.hidden = !brainCfgOpen;
    setHTML(wrap, brainThreadHTML());
    bindBrainActButtons(wrap);
    bindWorkButtons(wrap);
    var brainSend = document.getElementById("b-send");
    if (brainSend) brainSend.disabled = !!brainBusy;
    if (nearBottom && inner) inner.scrollTop = inner.scrollHeight;
  }

  function bindBrainPanelEvents() {
    /* 🧠 브레인 자문실 입력바 — Enter 전송, Shift+Enter 줄바꿈, 예시 칩 (M-4) */
    var bForm = document.getElementById("b-form");
    var bInput = document.getElementById("b-input");
    if (bForm && bInput) {
      bForm.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var v = bInput.value;
        if (!v.trim()) { bInput.focus(); return; }
        bInput.value = "";
        gcAutoGrow(bInput);
        askBrainDuo(v);
        blip(820, 0.05);
      });
      bInput.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
          ev.preventDefault();
          if (bInput.value.trim()) bForm.dispatchEvent(new Event("submit", { cancelable: true }));
        }
      });
      bInput.addEventListener("input", function () { gcAutoGrow(bInput); });
    }
    var bChips = document.querySelectorAll("[data-b-chip]");
    for (var bc = 0; bc < bChips.length; bc++) {
      (function (b) {
        b.addEventListener("click", function () {
          askBrainDuo(b.getAttribute("data-b-chip"));
          blip(820, 0.05);
        });
      })(bChips[bc]);
    }

    var cfgBtn = document.getElementById("b-cfg-btn");
    if (cfgBtn) cfgBtn.addEventListener("click", function () {
      brainCfgOpen = !brainCfgOpen;
      var box = document.getElementById("b-cfg-box");
      if (box) box.hidden = !brainCfgOpen;
    });

    var clearBtn = document.getElementById("b-clear-btn");
    if (clearBtn) clearBtn.addEventListener("click", function () {
      if (sel && sel.type === "groupchat") {
        if (workBusy) { pushToast("업무 처리 중에는 기록을 비울 수 없습니다"); return; }
        if (!armClearOrRun(clearBtn, "작업 기록을 비웁니다")) return;
        workItems = []; saveWorkItems(); refreshBrainPanel(); pushToast("업무 기록을 비웠습니다."); return;
      }
      if (brainBusy) { pushToast("답변 작성 중에는 비울 수 없습니다"); return; }
      if (!armClearOrRun(clearBtn, "브레인 대화 기록을 비웁니다")) return;
      brainTurns = [];
      saveBrainHistory();
      refreshBrainPanel();
      pushToast("🧹 브레인 대화 기록을 비웠습니다");
    });

    var saveCfgBtn = document.getElementById("b-cfg-save");
    if (saveCfgBtn) saveCfgBtn.addEventListener("click", function () {
      var urlEl = document.getElementById("b-api-url");
      var nextUrl = (urlEl ? urlEl.value : "").trim().replace(/\/+$/, "") || DEFAULT_BRAIN_API;
      var nextPin = readPinFromForm();
      saveBrainCfg({ apiUrl: nextUrl, pin: nextPin });
      pushToast("연결 테스트 중…");
      pingBrainStatus(function (ok, st) {
        if (ok && st.pinValid) {
          brainCfgOpen = false;
          refreshBrainPanel();
          pushToast("✅ 브레인 서버 연결 확인!");
        } else if (ok && !st.pinValid) {
          pushToast("⚠ PIN이 일치하지 않습니다");
        } else {
          pushToast("⚠ 서버 응답 대기 중 — 주소와 Render 상태를 확인해 주세요");
        }
      });
    });

    var resetCfgBtn = document.getElementById("b-cfg-reset");
    if (resetCfgBtn) resetCfgBtn.addEventListener("click", function () {
      var urlEl = document.getElementById("b-api-url");
      if (urlEl) urlEl.value = DEFAULT_BRAIN_API;
    });

    bindBrainActButtons(panelBody);
    bindWorkButtons(panelBody || panel);

    var inner = panel.querySelector(".panel-inner");
    if (inner && brainTurns.length) {
      setTimeout(function () { inner.scrollTop = inner.scrollHeight; }, 20);
    }
  }

  function animateBrainCharacters(phase) {
    var gem = charById("gemini");
    var groq = charById("groq");
    if (phase === "start") {
      if (gem) goSeat(gem, "💎 8K 추론 중…", 35000);
      if (groq) {
        var walkNow = function () {
          var ok = walkToTile(groq, { c: 28, r: 6 }, function () {
            groq.mode = "idle"; groq.dir = "up";
            setBubble(groq, "👀 논리 감시 중", 35000);
            groq.nextThink = nowMs() + 35000;
          });
          if (!ok) setBubble(groq, "👀 논리 감시 중", 35000);
        };
        if (groq.mode === "sit" || groq.mode === "stand") leaveSeat(groq, walkNow);
        else walkNow();
      }
    } else if (phase === "gemini_done") {
      if (gem) setBubble(gem, "✨ 가설 제시 완료!", 7000);
      if (groq) setBubble(groq, "⚡ 숨은 전제 타격 중!", 30000);
    } else if (phase === "done") {
      if (groq) {
        setBubble(groq, "🎯 Crux 도출 완료!", 8000);
        groq.nextThink = nowMs() + 9000;
      }
      if (gem) gem.nextThink = nowMs() + 10000;
    } else if (phase === "error") {
      if (gem) setBubble(gem, "⚠ 연결 대기", 4000);
      if (groq) setBubble(groq, "⚠ 연결 대기", 4000);
    }
  }

  function buildHistoryForApi() {
    var out = [];
    brainTurns.slice(-4).forEach(function (t) {
      if (!t.done || t.error) return;
      out.push({ speaker: "오공 님", text: t.question });
      if (Array.isArray(t.replies) && t.replies.length) t.replies.forEach(function (r) { out.push({ speaker: r.name || r.speaker, text: r.text || "" }); });
      else { if (t.gemini) out.push({ speaker: "제미나이 Pro", text: t.gemini }); if (t.groq) out.push({ speaker: "그록 120B", text: t.groq }); }
    });
    return out.slice(-12);
  }

  function animateCouncil(phase, evt) {
    var slots = [{ c: 26, r: 16 }, { c: 28, r: 17 }, { c: 28, r: 19 }, { c: 26, r: 20 }, { c: 24, r: 18 }, { c: 24, r: 17 }];
    if (phase === "gather" && evt && Array.isArray(evt.participants)) {
      evt.participants.forEach(function (p, idx) {
        var ch = charById(p.speaker);
        if (!ch) return;
        var spot = slots[idx % slots.length];
        var go = function () { walkToTile(ch, spot, function () { ch.mode = "idle"; ch.dir = "down"; setBubble(ch, "💬 회의 합류", 8000); }); };
        if (ch.mode === "sit" || ch.mode === "stand") leaveSeat(ch, go); else go();
      });
    } else if (phase === "thinking" && evt) {
      var tch = charById(evt.speaker === "pickle" ? "jarvis" : evt.speaker);
      if (tch) setBubble(tch, (evt.emoji || "💬") + " 생각 중…", 18000);
    } else if (phase === "reply" && evt) {
      var rch = charById(evt.speaker);
      if (rch) { setBubble(rch, String(evt.text || "").replace(/\s+/g, " ").slice(0, 22), 7000); spawnFx(rch.x, rch.y - 22, "sparkle", 4, rch.pal.accent || "#7fd4ff"); }
    } else if (phase === "verdict") {
      var jch = charById("jarvis");
      if (jch) { setBubble(jch, "✅ 최종 결재 완료!", 9000); spawnFx(jch.x, jch.y - 22, "bulb", 5, "#6fe3c0"); }
    }
  }

  /* 업무 스트림 상한 — 응답이 끊긴 채 남으면 workBusy가 영구히 잠겨
     새 지시가 막힌다(M4). 새 이벤트가 WORK_IDLE_MS 동안 없거나 전체가
     WORK_TOTAL_MS를 넘기면 AbortController로 끊고 finally에서 푼다.
     Render 무료 인스턴스 콜드 스타트(50초+)는 기다리되 무한 대기는 막는다. */
  var WORK_IDLE_MS = 60000;
  var WORK_TOTAL_MS = 300000;

  function askWork(text, opts) {
    var q = String(text || "").trim(); if (!q) return;
    if (workBusy) { pushToast("현재 업무를 처리 중입니다. 완료 후 다시 요청해 주세요."); return; }
    opts = opts || {};
    var cfg = loadBrainCfg(), item = {id:"wk-"+Date.now()+"-"+Math.floor(Math.random()*1000),time:hhmm(),question:q,round:opts.round||1,status:"running",agent:"피클",worker:"TF 소집 중",emoji:"🥒",role:"비서실 숙의",participants:[],messages:[],thinkingText:"비서실 담당 팀 소집 및 자료 확인 중…",result:"",verdictModel:"",crux:"",actionTask:"",review:"",searchCount:0,obsidianCount:0,error:""};
    workItems.push(item); workItems = workItems.slice(-30); saveWorkItems(); workBusy = true;
    if (sel && sel.type === "groupchat") refreshBrainPanel(); else openPanel({type:"groupchat",id:"groupchat"});
    addLive("안건 접수 · " + q.slice(0,32), "user");
    var baseUrl = cfg.apiUrl.replace(/\/+$/,""), headers = {"Content-Type":"application/json"}; officeAuthHeaders(headers);
    var history = workItems.slice(-7,-1).filter(function(x){return x.status==="done";}).map(function(x){return {speaker:"피클",text:x.question+"\n"+x.result.slice(0,1200)};});
    var newsContext=newsContextForQuestion(q), apiQuestion=newsContext?q+newsContext:q;
    var payload = JSON.stringify({message:apiQuestion,history:history,full_council:/@전원|전원\s*회의|전체\s*회의/.test(q),stream:true});

    /* 스트림 감시 — 유휴/전체 시간 초과 시 한 번만 abort한다. */
    var abortCtrl = typeof AbortController === "function" ? new AbortController() : null;
    var idleTimer = 0, totalTimer = 0, timedOut = "";
    function stopWorkGuard() {
      if (idleTimer) { clearTimeout(idleTimer); idleTimer = 0; }
      if (totalTimer) { clearTimeout(totalTimer); totalTimer = 0; }
    }
    function abortWorkStream(why) {
      if (timedOut) return;
      timedOut = why;
      stopWorkGuard();
      if (abortCtrl) { try { abortCtrl.abort(); } catch (e) {} }
    }
    function touchWorkStream() {
      if (!abortCtrl || timedOut) return;
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(function () { abortWorkStream("idle"); }, WORK_IDLE_MS);
    }
    touchWorkStream();
    totalTimer = setTimeout(function () { abortWorkStream("total"); }, WORK_TOTAL_MS);

    function onEvt(ev) {
      if (!ev || !ev.type) return;
      if (ev.type === "context") {
        item.participants = ev.participants || [];
        item.worker = item.participants.map(function(p){ return p.name || p.speaker; }).join(" · ") || "정예 TF";
        item.searchCount = ev.search_count || 0; item.obsidianCount = ev.obsidian_count || 0;
        item.thinkingText = "담당 팀(" + item.worker + ") 의견 교환 시작…";
        animateCouncil("gather", ev);
      } else if (ev.type === "thinking") {
        item.thinkingText = (ev.emoji || "💬") + " " + (ev.name || ev.speaker) + " (" + (ev.role || "") + ") 검토 중…";
        animateCouncil("thinking", ev);
      } else if (ev.type === "reply") {
        item.messages.push({speaker:ev.speaker,name:ev.name,role:ev.role,emoji:ev.emoji,provider:ev.provider,model:ev.model,text:ev.text||""});
        animateCouncil("reply", ev); blip(740, 0.04);
      } else if (ev.type === "member_error") {
        item.messages.push({speaker:ev.speaker,name:ev.name,role:ev.role,emoji:ev.emoji,model:"오류",text:"⚠ " + (ev.message || "응답 실패")});
      } else if (ev.type === "verdict") {
        item.agent = ev.name || "피클"; item.verdictModel = ev.model || ev.provider || "최종 결론";
        item.result = ev.text || ""; item.crux = ev.crux || ""; item.actionTask = ev.action_task || "";
        item.thinkingText = ""; item.status = "done";
        animateCouncil("verdict", ev); blip(920, 0.07);
      } else if (ev.type === "done") {
        item.thinkingText = "";
        if (item.status === "running") item.status = item.result ? "done" : "failed";
      } else if (ev.type === "error") {
        item.status = "failed"; item.error = ev.message || "비서실 숙의 오류";
      }
      if (sel && sel.type === "groupchat") refreshBrainPanel();
    }

    function readNdjson(resp) {
      if (resp.body && resp.body.getReader) {
        var reader = resp.body.getReader(), dec = new TextDecoder("utf-8"), buf = "";
        function pump() {
          return reader.read().then(function(r) {
            if (!r.done) touchWorkStream();
            if (r.done) {
              if (buf.trim()) try { onEvt(JSON.parse(buf.trim())); } catch (e) {}
              if (item.status === "done") addLive("피클 최종 결재 완료 · " + item.worker, "done");
              return;
            }
            buf += dec.decode(r.value, {stream:true});
            var lines = buf.split("\n"); buf = lines.pop();
            lines.forEach(function(ln){ if (ln.trim()) try { onEvt(JSON.parse(ln)); } catch (e) {} });
            return pump();
          });
        }
        return pump();
      }
      return resp.text().then(function(txt) {
        txt.split("\n").forEach(function(ln){ if (ln.trim()) try { onEvt(JSON.parse(ln)); } catch (e) {} });
        if (item.status === "done") addLive("피클 최종 결재 완료 · " + item.worker, "done");
      });
    }

    function fallbackWork() {
      var req = {method:"POST",headers:headers,body:JSON.stringify({message:q,history:history})};
      if (abortCtrl) req.signal = abortCtrl.signal;
      return fetch(baseUrl+"/api/office/work",req)
        .then(function(resp){touchWorkStream();return resp.json().catch(function(){return {};}).then(function(data){
          if(!resp.ok||!data.ok){if(resp.status===401)brainCfgOpen=true;throw new Error(data.message||data.error||("HTTP "+resp.status));}
          item.agent=data.speaker||"피클";item.worker=data.agent||"담당 비서";item.role=data.role||"업무 담당";item.category=data.category||"general";item.result=data.result||"";item.review=data.review||"";item.reviewed=!!data.reviewed;item.searchCount=data.search_count||0;item.obsidianCount=data.obsidian_count||0;item.taskId=data.task_id||"";item.status="done";
          addLive("피클 답변 완료 · "+item.worker+" 담당","done");
        });});
    }

    var councilReq = {method:"POST",headers:headers,body:payload};
    if (abortCtrl) councilReq.signal = abortCtrl.signal;
    fetch(baseUrl+"/api/office/council",councilReq)
      .then(function(resp){
        touchWorkStream();
        if (resp.status === 404) return fallbackWork();
        if (!resp.ok) return resp.json().catch(function(){return {};}).then(function(e){if(resp.status===401)brainCfgOpen=true;throw new Error(e.message||e.error||("HTTP "+resp.status));});
        return readNdjson(resp);
      })
      .catch(function(err){
        item.status="failed";
        if (timedOut === "idle") item.error="응답이 " + Math.round(WORK_IDLE_MS/1000) + "초 동안 없어 업무를 중단했습니다. 잠시 뒤 다시 요청해 주세요.";
        else if (timedOut === "total") item.error="업무 처리 제한 시간(" + Math.round(WORK_TOTAL_MS/60000) + "분)을 넘겨 중단했습니다. 잠시 뒤 다시 요청해 주세요.";
        else item.error=err&&err.message?err.message:"업무 처리에 실패했습니다.";
        addLive("업무 실패 · "+item.error,"error");
      })
      .finally(function(){stopWorkGuard();workBusy=false;if(item.status==="running")item.status="failed";saveWorkItems();if(sel&&sel.type==="groupchat")refreshBrainPanel();pushToast(item.status==="done"?"업무 처리가 완료됐습니다.":(timedOut?"⏱ "+item.error:"업무 처리에 실패했습니다."));});
  }

  function saveWorkToObsidian(id, btn) {
    var item = findWorkItem(id);
    if (!item) { pushToast("보관할 업무를 찾지 못했습니다. 작업함을 새로고침해 주세요"); return; }
    if (!item.result) { pushToast("아직 저장할 결재 내용이 없습니다"); return; }
    if (btn && btn.getAttribute("data-busy") === "1") return;
    if (btn) { btn.setAttribute("data-busy", "1"); btn.disabled = true; }
    var entries = ["[요청] " + item.question, "[참여 TF] " + (item.worker || item.agent)];
    if (Array.isArray(item.messages)) item.messages.forEach(function(m){ entries.push("[" + (m.name || m.speaker) + " · " + (m.model || "") + "]\n" + (m.text || "")); });
    entries.push("[피클 최종 결재]\n" + item.result);
    if (item.crux) entries.push("[핵심 쟁점] " + item.crux);
    if (item.actionTask) entries.push("[실행안] " + item.actionTask);
    if (item.review) entries.push("[독립 검증]\n" + item.review);
    pushToast("💾 옵시디언 00_Inbox에 보관 중…");
    postObsidianSave({ topic: item.question.slice(0, 60), entries: entries })
      .then(function (j) {
        afterObsidianSave(j, {
          onCommitted: function (res) {
            item.obsidianPath = res.path || "";
            item.obsidianUrl = res.html_url || "";
            item.obsidianAt = Date.now();
            saveWorkItems();
            if (sel && sel.type === "groupchat") refreshBrainPanel();
          }
        });
      })
      .catch(function (err) {
        var msg = String((err && err.message) || "네트워크 오류");
        pushToast("❌ 옵시디언 보관 실패 · " + msg.slice(0, 120));
        addLive("옵시디언 보관 실패 · " + msg.slice(0, 80), "error");
      })
      .finally(function () { if (btn) { btn.removeAttribute("data-busy"); btn.disabled = false; } });
  }

  /* group-chat NDJSON 스트림 공통 처리 — 🧠 비서 채팅방과 📚 옵시디언 검색방이 함께 쓴다.
     세션 토큰 헤더·HTTP 상태·NDJSON 줄 분할을 한 곳에 두어 두 방의 파서가 갈라지지 않게 한다. */
  function streamGroupChat(payload, onEvent) {
    var cfg = loadBrainCfg();
    var headers = { "Content-Type": "application/json" };
    officeAuthHeaders(headers);
    function dispatch(line) {
      var s = line.trim();
      if (!s) return;
      try { onEvent(JSON.parse(s)); } catch (e) {}
    }
    return fetch(cfg.apiUrl.replace(/\/+$/, "") + "/api/office/group-chat", {
      method: "POST",
      headers: headers,
      body: JSON.stringify(payload)
    })
      .then(function (resp) {
        if (!resp.ok) {
          return resp.json().catch(function () { return {}; }).then(function (errJson) {
            if (resp.status === 401) {
              brainCfgOpen = true;
              throw new Error(errJson.message || "접속 PIN이 필요합니다. 위 ⚙️ 설정에서 PIN을 입력해 주세요.");
            }
            throw new Error(errJson.message || ("HTTP " + resp.status + " 오류가 발생했습니다."));
          });
        }
        if (resp.body && resp.body.getReader) {
          var reader = resp.body.getReader();
          var decoder = new TextDecoder("utf-8");
          var buf = "";
          function pump() {
            return reader.read().then(function (res) {
              if (res.done) {
                buf += decoder.decode();
                buf.split("\n").forEach(dispatch);
                return;
              }
              buf += decoder.decode(res.value, { stream: true });
              var parts = buf.split("\n");
              buf = parts.pop();
              parts.forEach(dispatch);
              return pump();
            });
          }
          return pump();
        }
        return resp.text().then(function (txt) { txt.split("\n").forEach(dispatch); });
      });
  }

  function askBrainDuo(text, opts) {
    var q = String(text || "").trim();
    if (!q) return;
    if (brainBusy) {
      pushToast("🧠 브레인 듀오가 아직 답변을 작성 중입니다");
      return;
    }
    opts = opts || {};
    var roundNum = opts.round || 1;
    var mode = opts.mode || "chat";
    var turn = {
      id: "bt-" + Date.now() + "-" + Math.floor(Math.random() * 1000),
      time: hhmm(),
      question: q,
      mode: mode,
      round: roundNum,
      searchCount: 0,
      obsidianCount: 0,
      gemini: "",
      geminiModel: "",
      replies: [],
      memberErrors: [],
      groq: "",
      groqModel: "",
      crux: "",
      actionTask: "",
      done: false,
      error: "",
      loadingText: "제1원리 추론 + 검색·볼트 대조 중…"
    };

    var historyPayload = buildHistoryForApi();
    var newsContext=newsContextForQuestion(q), apiQuestion=newsContext?q+newsContext:q;
    brainTurns.push(turn);
    if (brainTurns.length > 20) brainTurns = brainTurns.slice(-20);
    brainBusy = true;

    if (sel && (sel.type === "brain" || sel.type === "groupchat")) refreshBrainPanel();
    else openPanel({ type: "brain", id: "brain" });
    addLive("브레인 질문 · " + q.slice(0, 32), "user");
    animateBrainCharacters("start");
    blip(840, 0.05);

    var wakeTimer = setTimeout(function () {
      if (!turn.gemini && !turn.error) {
        turn.loadingText = "🔌 Render 브레인 서버 깨우는 중… (슬립 복구 시 20~30초 소요)";
        if (sel && (sel.type === "brain" || sel.type === "groupchat")) refreshBrainPanel();
      }
    }, 4500);

    function handleEvent(evt) {
      if (!evt || !evt.type) return;
      if (evt.type === "context") {
        turn.searchCount = evt.search_count || 0;
        turn.obsidianCount = evt.obsidian_count || 0;
      } else if (evt.type === "reply") {
        turn.replies = turn.replies || [];
        turn.replies.push({ speaker: evt.speaker, name: evt.name, role: evt.role, emoji: evt.emoji, provider: evt.provider, model: evt.model, text: evt.text || "", crux: evt.crux || "" });
        if (evt.speaker === "gemini") { clearTimeout(wakeTimer);
        turn.gemini = evt.text || "";
        turn.geminiModel = evt.model || "gemini-3.8-pro";
        animateBrainCharacters("gemini_done");
        blip(740, 0.06);
        }
        if (evt.speaker === "groq") {
        turn.groq = evt.text || "";
        turn.groqModel = evt.model || "openai/gpt-oss-120b (high)";
        turn.crux = evt.crux || "";
        turn.actionTask = evt.action_task || "";
        animateBrainCharacters("done");
        blip(920, 0.08);
        }
      } else if (evt.type === "member_error") {
        turn.memberErrors = turn.memberErrors || [];
        turn.memberErrors.push({ speaker: evt.speaker, name: evt.name, message: evt.message });
      } else if (evt.type === "done") {
        turn.done = true;
      } else if (evt.type === "error") {
        turn.error = evt.message || "브레인 응답 오류가 발생했습니다.";
        turn.done = true;
        animateBrainCharacters("error");
      }
      if (sel && (sel.type === "brain" || sel.type === "groupchat")) refreshBrainPanel();
    }

    streamGroupChat({
      message: apiQuestion,
      history: historyPayload,
      mode: mode,
      round: roundNum,
      last_crux: opts.lastCrux || "",
      use_search: true,
      use_obsidian: true,
      style: sel && sel.type === "groupchat" ? "messenger" : "analysis",
      stream: true
    }, handleEvent)
      .then(function () {
        clearTimeout(wakeTimer);
        turn.done = true;
        brainBusy = false;
        if (!turn.error) {
          brainStatus.checked = true;
          brainStatus.ok = true;
          brainStatus.pinValid = true;
          addLive("브레인 · 제미나이×그록 답변 완료", "done");
        }
        saveBrainHistory();
        if (sel && (sel.type === "brain" || sel.type === "groupchat")) refreshBrainPanel();
      })
      .catch(function (err) {
        clearTimeout(wakeTimer);
        brainBusy = false;
        turn.done = true;
        turn.error = (err && err.message) ? err.message : "브레인 서버와 연결하지 못했습니다.";
        animateBrainCharacters("error");
        saveBrainHistory();
        if (sel && (sel.type === "brain" || sel.type === "groupchat")) refreshBrainPanel();
        if (brainCfgOpen) {
          setTimeout(function () {
            var pinEl = document.getElementById("b-pin");
            if (pinEl) pinEl.focus();
          }, 50);
        }
      });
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
    relay: "🔄 서브봇→우현피클→자비스 3단계로 이어받아요"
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
    /* 피클 대화 입력창의 대상 토글도 같이 맞춘다(브레인을 고른 상태는 건드리지 않는다) */
    if (gcOwner !== "brain" && gcOwner !== taskOwner) {
      gcOwner = taskOwner;
      paintGcOwnerUI();
    }
    if (input) {
      input.placeholder = taskOwner === "uwon" ? "🩷 우현피클에게 맡길 일을 적어 주세요."
        : taskOwner === "servant" ? "🕵️ 서브봇에게 조사·탐색할 일을 적어 주세요."
        : taskOwner === "relay" ? "🔄 3대장에게 맡길 일을 적어 주세요."
        : "피클에게 질문하거나 업무를 맡겨 주세요.";
    }
  }

  function setTaskOwner(next) {
    if (next !== "uwon" && next !== "jarvis" && next !== "servant" && next !== "relay") return;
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

  /* 지시 하나를 화면 연출 + 실제 작업함(시트) 등록으로 보낸다 */
  function issueCommand(raw) {
    var text = String(raw || "").trim();
    if (!text) return;
    var rule = matchRule(text);
    var kind = taskOwner;
    var meta = OWNER_META[kind] || OWNER_META.jarvis;
    var payload = gcTaskPrefix(kind) + text;
    dispatchCommand(text);
    postTask(payload, rule.room, function (ok) {
      if (!ok) {
        addLive("작업함 전송 실패 · 잠시 뒤 다시 시도합니다", "warn");
        pushToast("작업함 전송 실패");
        return;
      }
      var label = kind === "jarvis" ? "작업함" : meta.label + " 작업함";
      addLive(label + "에 접수됨 (처리 대기 중)", "task");
      pushSessionLog(rule.room, (kind === "jarvis" ? "작업함 접수" : meta.label + " 작업 접수") + " · 처리 대기 중", "planned");
      pushToast(kind === "jarvis" ? "작업함 접수 · 처리 대기 중"
        : kind === "relay" ? "🔄 3대장 릴레이 시작 · 1단계 서브봇 대기 중"
        : meta.label + "에게 전달 · 처리 대기 중");
      setTimeout(function () { loadTasks(); }, 3500);
      setTimeout(function () { loadTasks(); }, 12000);
    });
  }

  function submitText(raw) {
    var text = String(raw || "").trim();
    if (!text) return;
    /* 자비스 외 대상(서브봇·우현피클·3대장 릴레이)을 고르면 비서실 채팅 대신 작업함으로 보낸다. */
    if (taskOwner !== "jarvis") {
      issueCommand(text);
      return;
    }
    if (/^(커피\s*마시면서\s*쉬어?|잠깐\s*쉬어|휴식해)$/.test(text)) {
      issueCommand(text);
      return;
    }
    askWork(text);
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

  /* 캔버스 좌표 변환 · 터치 */
  function toScene(ev) {
    var rect = canvas.getBoundingClientRect();
    var x = (ev.clientX - rect.left - view.ox) / view.s;
    var y = (ev.clientY - rect.top - view.oy) / view.s;
    return { x: x, y: y };
  }

  function hitTest(x, y) {
    var best = null, bestD = 1e9;
    for (var i = 0; i < chars.length; i++) {
      var c = chars[i];
      var dx = Math.abs(x - c.x);
      var dy = y - c.y;
      if (dx < 11.5 && dy > -29 && dy < 7) {
        var d = dx + Math.abs(dy);
        if (d < bestD) { bestD = d; best = { type: "agent", id: c.id }; }
      }
    }
    if (best) return best;
    for (var k in MAP) {
      var m = MAP[k];
      var x0 = m.cols[0] * TILE, x1 = (m.cols[1] + 1) * TILE;
      var y0 = m.rows[0] * TILE, y1 = (m.rows[1] + 1) * TILE;
      if (x >= x0 && x < x1 && y >= y0 && y < y1) return { type: "room", id: k };
    }
    return null;
  }

  canvas.addEventListener("pointermove", function (ev) {
    var p = toScene(ev);
    var h = hitTest(p.x, p.y);
    hoverChar = h && h.type === "agent" ? h.id : null;
    hoverRoom = h && h.type === "room" ? h.id : null;
    canvas.style.cursor = h ? "pointer" : "default";
  });
  canvas.addEventListener("pointerleave", function () {
    hoverChar = null; hoverRoom = null;
  });
  /* 클릭하면 캐릭터가 깡충 뛰며 손을 흔들고, 바닥에 펄스 링이 퍼진다 */
  function pokeChar(ch) {
    if (!ch) return;
    dbgSpawn.poke++;
    var now = nowMs();
    ch.hopStart = now;
    ch.hopUntil = now + 470;
    ch.greetUntil = Math.max(ch.greetUntil || 0, now + 900);
    var col = ch.pal.accent || ch.pal.hair;
    ripple(ch.x, ch.y - 0.5, col, true);
    spawnFx(ch.x, ch.y - 22, "sparkle", 5, col);
  }

  canvas.addEventListener("click", function (ev) {
    var p = toScene(ev);
    var h = hitTest(p.x, p.y);
    if (!h) return;
    blip(h.type === "agent" ? 700 : 560, 0.05);
    if (h.type === "agent") {
      pokeChar(charById(h.id));
    } else if (h.type === "room") {
      var rc = (MAP[h.id] && MAP[h.id].accent) || "#8fd3ff";
      ripple(p.x, p.y, rc, true);
      spawnFx(p.x, p.y - 3, "sparkle", 4, rc);
    }
    openPanel(h);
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
    measureStage();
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
      var rect = nav.getBoundingClientRect();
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
  if (typeof ResizeObserver === "function" && stage) {
    new ResizeObserver(measureStage).observe(stage);
  }

  /* ===================== 13. 데이터 반영 · 부팅 ===================== */

  /* ── 현황 데이터 기준 시각 (5분 주기 워커가 갱신) ── */
  function kstParts(d) {
    try {
      var o = {};
      new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul", hour12: false,
        month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit"
      }).formatToParts(d).forEach(function (p) { o[p.type] = p.value; });
      return o;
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

  function dashCount(value, unit) {
    if (value === null || value === undefined || value === "" || isNaN(Number(value))) return "—";
    var n = Number(value);
    return (n >= 1000 ? n.toLocaleString("en-US") : String(n)) + (unit || "");
  }

  function dashRows(id, rows, nameOf, valueOf) {
    var box = document.getElementById(id);
    if (!box) return;
    setHTML(box, "");
    var list = Array.isArray(rows) ? rows : [];
    if (!list.length) { setHTML(box, '<li class="dash-empty">자료 없음</li>'); return; }
    list.forEach(function (row) {
      var li = document.createElement("li");
      setHTML(li, '<span class="nm">' + esc(nameOf(row)) + '</span><span class="vl">' + esc(valueOf(row)) + '</span>');
      box.appendChild(li);
    });
  }

  function dashRankedList(id, rows, limit) {
    var box = document.getElementById(id);
    if (!box) return;
    setHTML(box, "");
    var list = Array.isArray(rows) ? rows.slice(0, limit || 5) : [];
    if (!list.length) { setHTML(box, '<li class="dash-empty">자료 없음</li>'); return; }
    list.forEach(function (row, i) {
      var li = document.createElement("li");
      var views = row && (row.views === 0 || row.views) ? dashCount(row.views, "회") : "";
      setHTML(li, '<span class="n">' + (i + 1) + '</span>' +
        '<span class="t">' + esc((row && row.title) || "—") + '</span>' +
        (views ? '<span class="v">' + esc(views) + '</span>' : ""));
      box.appendChild(li);
    });
  }

  function paintTrend(rows) {
    var box = document.getElementById("dash-trend");
    if (!box) return;
    setHTML(box, "");
    var list = Array.isArray(rows) ? rows.slice(-8) : [];
    if (!list.length) {
      setHTML(box, '<p class="dash-empty">추이 자료 없음</p>');
      box.removeAttribute("aria-label");
      return;
    }
    var max = 1;
    list.forEach(function (row) { var v = Number(row && row.views); if (v > max) max = v; });
    list.forEach(function (row, i) {
      var v = Number(row && row.views) || 0;
      var pct = Math.max(6, Math.round((v / max) * 100));
      var bar = document.createElement("div");
      bar.className = "dash-bar" + (i === list.length - 1 ? " today" : "");
      setHTML(bar, '<b>' + esc(String(v)) + '</b>' +
        '<div class="dash-bar-track"><i style="height:' + pct + '%"></i></div>' +
        '<span>' + esc((row && row.date) || "") + '</span>');
      box.appendChild(bar);
    });
    box.setAttribute("aria-label", "최근 " + list.length + "일 일별 블로그 조회수 " +
      list.map(function (row) { return ((row && row.date) || "") + " " + (Number(row && row.views) || 0); }).join(", "));
  }

  function paintOpenTasks(rows) {
    var box = document.getElementById("dash-open-tasks");
    if (!box) return;
    setHTML(box, "");
    var list = Array.isArray(rows) ? rows : [];
    if (!list.length) { setHTML(box, '<li class="dash-empty">열린 일이 없습니다</li>'); return; }
    list.forEach(function (row) {
      if (!row) return;
      var tone = row.tone === "warn" || row.tone === "info" || row.tone === "ok" ? esc(row.tone) : "todo";
      var li = document.createElement("li");
      li.className = tone;
      setHTML(li, '<span class="dot" aria-hidden="true"></span>' +
        '<div class="body"><span class="ttl">' + esc(row.title || "—") + '</span>' +
        (row.note ? '<span class="note">' + esc(row.note) + '</span>' : "") + '</div>' +
        '<div class="meta">' +
        (row.status ? '<span class="dash-badge ' + tone + '">' + esc(row.status) + '</span>' : "") +
        (row.due ? '<span class="dash-due">' + esc(row.due) + '</span>' : "") +
        '</div>');
      box.appendChild(li);
    });
  }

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
    return "기록 없음";
  }

  function fetchDashJson(path, done) {
    var headers = {};
    officeAuthHeaders(headers);
    fetchWithTimeout(dashApiUrl() + path, { headers: headers, cache: "no-store" }, DASH_VIEW_TIMEOUT_MS)
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (j) { done(j || {}); })
      .catch(function () { done(null); });
  }

  function loadAutomations(force) {
    if (autos.loading || !isUnlocked()) return;
    if (!force && autos.at && Date.now() - autos.at < DASH_VIEW_TTL_MS) return;
    autos.loading = true;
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

  function loadBriefings(force) {
    if (briefs.loading || !isUnlocked()) return;
    if (!force && briefs.at && Date.now() - briefs.at < DASH_VIEW_TTL_MS) return;
    briefs.loading = true;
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
    });
  }

  function loadBriefingDate(date) {
    if (!date || briefs.busy) return;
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
    if (briefs.busy) body = '<p class="dash-empty">브리핑을 불러오는 중…</p>';
    else if (briefs.error) body = '<p class="dash-empty">브리핑을 불러오지 못했어요 · ⟳ 로 다시 시도해 주세요</p>';
    else if (briefs.markdown) body = '<div class="brief-md">' + mdToHTML(briefs.markdown) + "</div>";
    else if (briefs.items.length) body = '<p class="dash-empty">이 날짜의 브리핑 본문이 비어 있습니다</p>';
    else body = '<p class="dash-empty">아직 브리핑 아카이브가 없습니다 · 매일 08:00 브리핑이 여기에 쌓입니다</p>';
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
    var days = datesBox.querySelectorAll("[data-brief-date]");
    for (var i = 0; i < days.length; i++) {
      (function (btn) {
        btn.addEventListener("click", function () { loadBriefingDate(btn.getAttribute("data-brief-date")); });
      })(days[i]);
    }
    var refresh = document.getElementById("dash-brief-refresh");
    if (refresh && refresh.getAttribute("data-bound") !== "1") {
      refresh.setAttribute("data-bound", "1");
      refresh.addEventListener("click", function () {
        var end = beginBusyButton(refresh, "…", "⟳");
        briefs.loaded = false;
        briefs.date = "";
        briefs.markdown = "";
        loadBriefings(true);
        setTimeout(end, 400);
      });
    }
  }

  /* 자동화 수동 실행 — 허용 목록(safe_run)이 있는 액션만 버튼이 그려진다. */
  function runAutomation(key, name, btn) {
    if (!key || !btn || btn.getAttribute("data-busy") === "1") return;
    btn.setAttribute("data-busy", "1");
    btn.disabled = true;
    var idle = btn.textContent;
    btn.textContent = "접수 중…";
    postTask("[서브봇] RUN " + key, "ceo", function (ok) {
      btn.removeAttribute("data-busy");
      if (!ok) {
        btn.disabled = false;
        btn.textContent = idle;
        pushToast("❌ 실행 요청을 보내지 못했습니다 · 연결을 확인해 주세요");
        return;
      }
      btn.textContent = "접수됨";
      pushToast("▶ " + name + " 실행을 접수했어요 · 서브봇 워커가 처리합니다");
      addLive("▶ 자동화 실행 접수 · " + name.slice(0, 40), "task");
      setTimeout(function () { btn.disabled = false; btn.textContent = idle; }, 5000);
    });
  }

  function paintRoutines(rows) {
    var box = document.getElementById("dash-routine-list");
    if (!box) return;
    setHTML(box, "");
    var live = autos.loaded && autos.rows.length ? autos.rows : null;
    var list = live || (Array.isArray(rows) ? rows : []);
    if (!list.length) { setHTML(box, '<li class="dash-empty">등록된 정기 자동화가 없습니다</li>'); return; }
    list.forEach(function (row) {
      if (!row) return;
      var on = row.state !== "paused" && row.state !== "off";
      var li = document.createElement("li");
      if (!live) {
        setHTML(li, '<span class="nm">' + esc(row.name || "—") + '</span>' +
          '<span class="sc">' + esc(row.schedule || "") + '</span>' +
          '<span class="st ' + (on ? "on" : "paused") + '">' + (on ? "가동" : "정지") + '</span>');
        box.appendChild(li);
        return;
      }
      li.className = "rt-row";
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
      setHTML(li, '<div class="rt-top"><span class="nm">' + esc(row.name || "—") + '</span>' +
        '<span class="sc">' + esc(row.schedule || "") + '</span>' +
        '<span class="st ' + (on ? "on" : "paused") + '">' + (on ? "가동" : "정지") + '</span></div>' +
        '<div class="rt-meta"><span class="rt-last ' + esc(result || "none") + '">마지막 ' + esc(shortWhen(row.last_run_at) || "기록 없음") +
          (result ? " · " + esc(autoResultText(result)) : "") + '</span>' +
        (row.next_run_at ? '<span class="rt-next">다음 ' + esc(shortWhen(row.next_run_at)) + '</span>' : "") + '</div>' +
        histHTML +
        (row.safe_run && row.run_key ? '<button type="button" class="rt-run" data-run-key="' + esc(row.run_key) + '">▶ 실행</button>' : ""));
      box.appendChild(li);
    });
    var runs = box.querySelectorAll("[data-run-key]");
    for (var i = 0; i < runs.length; i++) {
      (function (btn) {
        btn.addEventListener("click", function () {
          var name = "자동화";
          var nm = btn.parentNode && btn.parentNode.querySelector(".nm");
          if (nm) name = nm.textContent || name;
          runAutomation(btn.getAttribute("data-run-key"), name, btn);
        });
      })(runs[i]);
    }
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
  function newsDateValue(v){
    if(v===null||v===undefined||v==="")return 0;
    if(v instanceof Date)return isNaN(v.getTime())?0:v.getTime();
    if(typeof v==="number"||(typeof v==="string"&&/^\d{5}(?:\.\d+)?$/.test(v.trim()))){
      var serial=Number(v);if(serial>20000&&serial<80000)return new Date(Date.UTC(1899,11,30)+serial*86400000).getTime();
    }
    var s=String(v).trim().replace(/^["']|["']$/g,"");
    var m=s.match(/^(\d{4})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})\s*(?:일)?(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if(m){var d=new Date(Number(m[1]),Number(m[2])-1,Number(m[3]),Number(m[4]||0),Number(m[5]||0),Number(m[6]||0));return d.getFullYear()===Number(m[1])&&d.getMonth()===Number(m[2])-1&&d.getDate()===Number(m[3])?d.getTime():0;}
    var us=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if(us){var u=new Date(Number(us[3]),Number(us[1])-1,Number(us[2]),Number(us[4]||0),Number(us[5]||0),Number(us[6]||0));return u.getFullYear()===Number(us[3])&&u.getMonth()===Number(us[1])-1&&u.getDate()===Number(us[2])?u.getTime():0;}
    var parsed=Date.parse(s);return isNaN(parsed)?0:parsed;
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
        stamp.textContent="동기화 "+new Date().toLocaleTimeString("ko-KR",{hour:"2-digit",minute:"2-digit"});renderWeeklyStats();restoreWeeklyResult();})
      .catch(function(){if(!newsLoaded)setHTML(grid, '<div class="news-state news-error">뉴스 시트에 연결하지 못했습니다. 시트 게시 상태 또는 네트워크를 확인해 주세요.</div>');stamp.textContent=newsLoaded?"갱신 실패 · 기존 자료 표시":"연결 실패";})
      .finally(function(){newsLoading=false;});
  }
  function setupNewsBoard(){
    if(newsTimer)return;var category=document.getElementById("news-category"),search=document.getElementById("news-search"),refresh=document.getElementById("news-refresh");
    if(category)category.addEventListener("change",renderNews);if(search)search.addEventListener("input",renderNews);
    var weekly=document.getElementById("news-weekly-generate");if(weekly)weekly.addEventListener("click",generateWeeklyNewsDigest);
    if(refresh)refresh.addEventListener("click",function(){loadNews(true);});loadNews(true);newsTimer=window.setInterval(function(){loadNews(true);},300000);
  }


  function newsWeekKey(){var d=new Date();d.setDate(d.getDate()-(d.getDay()+6)%7);d.setHours(0,0,0,0);return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");}
  function newsRecent(days){
    var now=new Date(),end=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1).getTime(),start=new Date(now.getFullYear(),now.getMonth(),now.getDate()-(days-1)).getTime();
    return newsRows.filter(function(x){var t=newsDateValue(x.date);return !!t&&t>=start&&t<end;}).sort(function(a,b){return newsDateValue(b.date)-newsDateValue(a.date);}).slice(0,100);
  }
  function newsContextForQuestion(q){q=String(q||"");if(!/(뉴스|시사|증시|주가|시장|경제|금리|환율|반도체|AI|인공지능|기업|산업|실적|하이닉스|삼성전자|나스닥|코스피|코스닥|전망|이슈|최근|요즘)/i.test(q))return "";
    var tokens=q.toLowerCase().match(/[가-힣a-z0-9]{2,}/g)||[],ranked=newsRows.map(function(x){var h=[x.title,x.summary,x.changed,x.why,x.check,x.category].join(" ").toLowerCase();return{x:x,s:tokens.reduce(function(n,t){return n+(h.indexOf(t)>=0?1:0);},0)};}).filter(function(z){return z.s>0;}).sort(function(a,b){return b.s-a.s||newsDateValue(b.x.date)-newsDateValue(a.x.date);});
    var rows=(ranked.length?ranked.slice(0,10).map(function(z){return z.x;}):newsRecent(7).slice(0,8));if(!rows.length)return "";
    return "\n\n[피클오피스 뉴스브리핑 참고자료]\n"+rows.map(function(x,i){return(i+1)+". ["+(x.date||"날짜 미상")+" · "+(x.category||"기타")+" · "+(x.importance||"중요도 미기재")+"] "+x.title+(x.summary?"\n요약: "+x.summary:"")+(x.changed?"\n변화: "+x.changed:"")+(x.why?"\n의미: "+x.why:"")+(x.check?"\n확인: "+x.check:"")+(x.url?"\n원문: "+x.url:"");}).join("\n")+"\n관련된 내용만 근거로 사용하고 시트 자료와 일반 지식을 구분하세요. 없는 사실·수치·인과관계는 만들지 말고 날짜와 불확실성을 밝혀주세요.";}
  function renderWeeklyStats(){var el=document.getElementById("news-weekly-stats");if(!el)return;var rows=newsRecent(7),counts={};rows.forEach(function(x){var k=x.category||"기타";counts[k]=(counts[k]||0)+1;});setHTML(el, "");var total=document.createElement("span");total.className="news-stat-main";total.textContent=rows.length+"건 수집";el.appendChild(total);Object.keys(counts).sort(function(a,b){return counts[b]-counts[a];}).slice(0,4).forEach(function(k){var s=document.createElement("span");s.className="news-stat-chip";s.textContent=k+" "+counts[k];el.appendChild(s);});}
  function renderWeeklyResult(text,stamp){var box=document.getElementById("news-weekly-result");if(!box)return;setHTML(box, "");var body=document.createElement("div");body.className="news-weekly-body";body.textContent=text;box.appendChild(body);var foot=document.getElementById("news-weekly-foot");if(foot)foot.textContent="AI 분석 · "+stamp+" · 최근 7일 시트 데이터 기준";}
  function restoreWeeklyResult(){try{var v=JSON.parse(localStorage.getItem("pickle-news-weekly-v1")||"null");if(v&&v.week===newsWeekKey()&&v.text)renderWeeklyResult(v.text,v.stamp);}catch(e){}}
  function generateWeeklyNewsDigest(){
    var rows=newsRecent(7);
    if(!rows.length){var valid=newsRows.filter(function(x){return newsDateValue(x.date)>0;}).length;var samples=newsRows.slice(0,5).map(function(x){return x.date||"(날짜 없음)";});var message=newsRows.length?"최근 7일 뉴스가 없습니다. 날짜 변환 성공 "+valid+"/"+newsRows.length+"건 · 날짜 예시: "+samples.join(", "):"뉴스 데이터가 아직 로드되지 않았습니다. 새로고침 후 다시 시도해 주세요.";var box=document.getElementById("news-weekly-result");if(box)box.textContent=message;pushToast(message);return;}
    var btn=document.getElementById("news-weekly-generate"),box=document.getElementById("news-weekly-result");if(btn.disabled)return;
    btn.disabled=true;btn.textContent="분석 생성 중…";box.textContent="최근 7일 뉴스 중 핵심 기사를 추려 분석하고 있습니다…";
    // 백엔드 MAX_MESSAGE_CHARS=6500. 여유를 두고 최대 5,800자로 구성한다.
    function clip(v,n){return String(v||"").replace(/\s+/g," ").trim().slice(0,n);}
    var prompt="[주간 뉴스 인텔리전스 보고서]\n최근 7일 뉴스만 근거로 한국어 보고서를 작성하세요. ① 한 줄 결론 ② 핵심 흐름 3~5개 ③ 투자자·사업자 시사점 ④ 다음 주 확인 지표·일정 ⑤ 자료 한계. 사실과 추론을 구분하고 수치·날짜를 꾸며내지 마세요. 중복 기사는 통합하세요.\n\n";
    var used=0;
    for(var i=0;i<rows.length&&i<35;i++){
      var x=rows[i],item=(i+1)+". "+clip(x.date,24)+" | "+clip(x.category,24)+" | "+clip(x.importance,12)+"\n"
        +clip(x.title,180)+(x.summary?"\n요약: "+clip(x.summary,260):"")
        +(x.changed?"\n변화: "+clip(x.changed,180):"")+(x.why?"\n의미: "+clip(x.why,180):"")
        +(x.check?"\n확인: "+clip(x.check,120):"");
      if(prompt.length+item.length+2>5800)break;
      prompt+=(used?"\n\n":"")+item;used++;
    }
    if(!used){finish("분석할 뉴스 본문이 비어 있습니다.");return;}
    var cfg=loadBrainCfg(),headers={"Content-Type":"application/json"};officeAuthHeaders(headers);
    var answer=[],buf="",finished=false;
    /* 주간분석 버튼이 영구 잠김에 걸리지 않도록 전체 대기 한도를 둔다(M-3). */
    var weeklyCtrl=typeof AbortController==="function"?new AbortController():null;
    var weeklyTimer=setTimeout(function(){if(weeklyCtrl){try{weeklyCtrl.abort();}catch(e){}}finish("분석 시간이 초과됐습니다(" + Math.round(WEEKLY_TIMEOUT_MS/1000) + "초). 잠시 뒤 다시 시도해 주세요.");},WEEKLY_TIMEOUT_MS);
    function finish(err){if(finished)return;finished=true;clearTimeout(weeklyTimer);btn.disabled=false;btn.textContent="✦ AI 주간 종합분석";var out=answer.join("\n\n").trim();if(out){var stamp=new Date().toLocaleString("ko-KR");renderWeeklyResult(out,stamp);try{localStorage.setItem("pickle-news-weekly-v1",JSON.stringify({week:newsWeekKey(),text:out,stamp:stamp}));}catch(e){}}else box.textContent=err||"AI 응답을 받지 못했습니다. 브레인 서버 설정을 확인해 주세요.";}
    function line(s){if(!s.trim())return;try{var ev=JSON.parse(s);if(ev.type==="reply"&&ev.text)answer.push((ev.name||ev.speaker||"AI")+"\n"+ev.text);if(ev.type==="verdict"&&ev.text)answer=[ev.text];if(ev.type==="error")finish(ev.message||"분석 실패");if(ev.type==="done")finish();}catch(e){}}
    fetch(cfg.apiUrl.replace(/\/+$/,"")+"/api/office/group-chat",{method:"POST",headers:headers,signal:weeklyCtrl?weeklyCtrl.signal:undefined,body:JSON.stringify({message:prompt,history:[],mode:"chat",round:1,use_search:false,use_obsidian:false,style:"analysis",stream:true})})
      .then(function(r){
        if(!r.ok)return r.text().then(function(t){var detail=t;try{var j=JSON.parse(t);detail=j.message||j.detail||j.error||t;}catch(e){}throw new Error("HTTP "+r.status+(detail?" · "+String(detail).slice(0,900):""));});
        if(r.body&&r.body.getReader){var reader=r.body.getReader(),dec=new TextDecoder();function pump(){return reader.read().then(function(v){if(v.done){buf+=dec.decode();buf.split("\n").forEach(line);finish();return;}buf+=dec.decode(v.value,{stream:true});var parts=buf.split("\n");buf=parts.pop();parts.forEach(line);return pump();});}return pump();}
        return r.text().then(function(t){t.split("\n").forEach(line);finish();});
      }).catch(function(e){if(finished)return;finish((e&&e.name==="AbortError")?"분석 시간이 초과됐습니다(" + Math.round(WEEKLY_TIMEOUT_MS/1000) + "초). 잠시 뒤 다시 시도해 주세요.":"AI 분석 요청 실패: "+(e.message||"서버 연결 오류"));});
  }

  var marketRefreshBusy = false;
  function refreshMarketQuotes() {
    if (marketRefreshBusy || !isUnlocked()) return;
    marketRefreshBusy = true;
    var btn = $("dash-market-refresh");
    var endBusy = beginBusyButton(btn, "조회 중…", "⟳ 시세 새로고침");
    var cfg = loadBrainCfg(), headers = {};
    officeAuthHeaders(headers);
    fetchWithTimeout(cfg.apiUrl.replace(/\/+$/, "") + "/api/office/market-quotes", { headers: headers, cache: "no-store" }, MARKET_TIMEOUT_MS)
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error((j && j.message) || ("HTTP " + r.status)); return j; }); })
      .then(function (j) {
        var indices = Array.isArray(j.indices) ? j.indices : [];
        var stocks = Array.isArray(j.watchlist) ? j.watchlist : [];
        function fmt(row) {
          if (row.unavailable) return "토스 미지원";
          if (row.value == null || row.value === "") return "—";
          var n = Number(row.value);
          if (!Number.isFinite(n)) return String(row.value);
          return n.toLocaleString("ko-KR", { maximumFractionDigits: 2 }) + (row.currency === "USD" ? " USD" : row.currency === "KRW" ? "원" : "");
        }
        dashRows("dash-indices", indices, function (x) { return x.name; }, fmt);
        dashRows("dash-watchlist", stocks, function (x) { return x.name; }, fmt);
        dashText("dash-market-date", "실시간 조회 " + (j.updatedAt || "").slice(11, 19));
        dashText("dash-market-summary", (j.provider || "실시간 시세") + " · 지수 " + ((j.availableCounts && j.availableCounts.indices) || 0) + "개 / 종목 " + ((j.availableCounts && j.availableCounts.watchlist) || 0) + "개 조회");
        dashText("dash-market-lead", indices[0] ? indices[0].name + " " + fmt(indices[0]) : "—");
        dashText("dash-market-sub", indices.slice(1).map(function (x) { return x.name + " " + fmt(x); }).join(" · ") || "—");
        dashText("dash-market-foot", stocks[0] ? stocks[0].name + " " + fmt(stocks[0]) : "관심종목 —");
        if (j.unavailable && j.unavailable.length) {
          dashText("dash-market-summary", "조회 성공 " + ((((j.availableCounts && j.availableCounts.indices) || 0) + ((j.availableCounts && j.availableCounts.watchlist) || 0))) + "개 · 미조회 " + j.unavailable.map(function (x) { return x.name; }).join(", ") + " · 토스 미지원 지표는 별도 연동 필요");
        }
        pushToast("증시 시세를 갱신했습니다.");
      })
      .catch(function (err) {
        var timedOut = !!(err && err.name === "AbortError");
        pushToast(timedOut ? "증시 조회가 응답하지 않습니다 · 잠시 뒤 다시 시도해 주세요" : "증시 조회 실패: " + (err && err.message ? err.message : "연결 오류"));
        dashText("dash-market-summary", timedOut ? "시세 조회 시간 초과 · 잠시 뒤 다시 시도해 주세요" : "시세 조회 실패 · " + (err && err.message ? err.message : "서버 연결을 확인해 주세요"));
      })
      .finally(function () {
        marketRefreshBusy = false;
        endBusy();
      });
  }

  var marketRefreshButton = $("dash-market-refresh");
  if (marketRefreshButton) marketRefreshButton.addEventListener("click", refreshMarketQuotes);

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
        refreshMarketQuotes();
        if (typeof loadNews === "function") loadNews(true);
        if (statusOk && tasksOk) {
          pushToast("대시보드 · 작업함 · 시세를 갱신했습니다.");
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

  function paintDashboard() {
    var dash = (data && data.dashboard) || null;
    var blog = (dash && dash.blog) || {};
    var yt = (dash && dash.youtube) || {};
    var mk = (dash && dash.market) || {};
    var tasks = (dash && Array.isArray(dash.openTasks)) ? dash.openTasks : [];
    var routines = (dash && Array.isArray(dash.routines)) ? dash.routines : [];
    /* 정기 자동화는 비공개 볼트 스냅샷(실행 이력·다음 예정)이 있으면 그것을 쓴다. */
    var routineRows = autos.loaded && autos.rows.length ? autos.rows : routines;

    var dashUpdated = (dash && dash.updatedAt) || (data && data.generatedAt ? String(data.generatedAt).slice(0, 16).replace("T", " ") : "");
    dashText("dash-updated", !data
      ? "현황 자료를 기다리는 중입니다"
      : (dashUpdated ? "현황 기준 " + dashUpdated : "현황 기준 시각 없음"));

    /* KPI 1 — 블로그 오늘 조회수 */
    dashText("dash-blog-views", blog.todayViews === 0 || blog.todayViews ? dashCount(blog.todayViews, "회") : "—");
    dashText("dash-blog-sub", "네이버 검색 " + (blog.searchShare || "—") + " · 다음 " + (blog.daumShare || "—"));
    dashText("dash-blog-foot", (blog.yesterdayViews === 0 || blog.yesterdayViews ? "어제 " + dashCount(blog.yesterdayViews, "회") : "어제 —") +
      (blog.updatedAt ? " · " + blog.updatedAt + " 기준" : ""));

    /* KPI 2 — 글로벌 증시 */
    var indices = Array.isArray(mk.indices) ? mk.indices : [];
    dashText("dash-market-lead", indices[0] ? indices[0].name + " " + indices[0].value : "—");
    dashText("dash-market-sub", indices.slice(1).map(function (x) { return (x.name || "") + " " + (x.value || ""); }).join(" · ") || "—");
    var watch = Array.isArray(mk.watchlist) ? mk.watchlist : [];
    dashText("dash-market-foot", watch[0] ? watch[0].name + " " + watch[0].value : "관심종목 —");

    /* KPI 3 — 열린 일 */
    var warnCount = tasks.filter(function (t) { return t && t.tone === "warn"; }).length;
    dashText("dash-open-count", tasks.length ? tasks.length + "건" : "—");
    dashText("dash-open-sub", tasks.length
      ? (warnCount ? "기한 임박·확인 " + warnCount + "건" : "기한 임박 없음")
      : "열린 일 없음");

    /* KPI 4 — 정기 자동화 */
    var onCount = routineRows.filter(function (r) { return r && r.state !== "paused" && r.state !== "off"; }).length;
    dashText("dash-routine-count", routineRows.length ? "가동 " + onCount + "건" : "—");
    dashText("dash-routine-sub", routineRows.length
      ? "정지 " + (routineRows.length - onCount) + "건 · 전체 " + routineRows.length + "건"
      : "자동화 없음");

    /* 블로그 · 유튜브 성장 추이 */
    var trend = Array.isArray(blog.dailyTrend) ? blog.dailyTrend : [];
    dashText("dash-growth-tag", trend.length ? "최근 " + trend.length + "일" : "자료 없음");
    paintTrend(trend);
    dashRankedList("dash-top-posts", blog.topPosts, 5);
    var rankBox = document.getElementById("dash-rankings");
    if (rankBox) {
      setHTML(rankBox, "");
      var rankings = Array.isArray(blog.rankings) ? blog.rankings : [];
      if (!rankings.length) setHTML(rankBox, '<li class="dash-empty">순위 자료 없음</li>');
      rankings.forEach(function (row) {
        var li = document.createElement("li");
        if (row && typeof row === "object") {
          var kw = row.keyword || row.name || row.title || "";
          var rk = row.rank || row.position || "";
          li.textContent = kw ? (rk ? kw + " · " + rk : kw) : JSON.stringify(row);
        } else {
          li.textContent = String(row);
        }
        rankBox.appendChild(li);
      });
    }
    dashText("dash-yt-meta", (yt.views28d || yt.subscribers) ? ("· 28일 " + (yt.views28d || "—") + " · 구독자 " + (yt.subscribers || "—")) : "");
    dashRankedList("dash-shorts", yt.topShorts, 3);

    /* 오늘의 증시 */
    dashText("dash-market-date", mk.date || "—");
    dashRows("dash-indices", indices, function (x) { return x.name; }, function (x) { return x.value; });
    dashRows("dash-watchlist", watch, function (x) { return x.name; }, function (x) { return x.value; });
    dashText("dash-market-summary", mk.summary || "요약 없음");

    /* 열린 일 · 정기 자동화 · 캘린더 */
    var cal = (dash && dash.calendar) || {};
    var calEvents = Array.isArray(cal.events) ? cal.events : [];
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

    dashText("dash-tasks-tag", tasks.length ? tasks.length + "건" : "—");
    paintOpenTasks(tasks);
    dashText("dash-routines-tag", routineRows.length ? "가동 " + onCount + "/" + routineRows.length : "—");
    paintRoutines(routines);
    paintBriefings();
    loadAutomations(false);
    loadBriefings(false);
    dashText("dash-foot-note", "비식별 정보만 표시 · " + (dashUpdated ? "기준 " + dashUpdated : "갱신 시각 없음"));
  }

  function paintData() {
    if (!data) return;
    paintFreshness();
    var ag = data.agent || {};
    if (ag.state) elBadge.textContent = ag.state;
    paintDashboard();
    setupNewsBoard();
    if (sel) renderPanel();
    /* 새로고침·재시도로 받은 현황을 모바일 부서 목록(오늘의 기록 포함)에도 반영한다.
       예전에는 '다시 시도' 핸들러만 이 함수를 따로 불러, 일반 새로고침 뒤에는 옛 기록이 남았다(4차 A). */
    if (isMobile) buildMobileStatus();
  }

  function frame(ts) {
    rafId = 0;
    if (!shouldAnimate()) return;
    frameSeq++;
    var t = ts || nowMs();
    var dt = Math.min(0.06, Math.max(0.001, (t - last) / 1000));
    last = t;
    var tSec = t / 1000;

    /* 캐릭터 갱신 */
    for (var i = 0; i < chars.length; i++) {
      var ch = chars[i];
      if (ch.mode === "walk") updateWalk(ch, dt);
      else if (ch.mode === "sit" || ch.mode === "stand") {
        if (nowMs() >= ch.nextThink) routine(ch);
      } else if (ch.mode === "idle") {
        if (nowMs() >= ch.nextThink) routine(ch);
      }
    }

    animT = tSec;
    updateGreetings(dt, tSec);
    updateFx(dt);
    render(tSec, dt);
    updateMobileStatus(tSec);
    refreshPanelStateText(tSec);

    if (shouldAnimate()) rafId = requestAnimationFrame(frame);
  }

  /* 지금 열려 있는 패널의 상태 문구만 다시 쓴다 — 패널 전체를 다시 그리지 않는다. */
  function refreshPanelStateText(tSec) {
    var st = document.querySelector(".p-state");
    if (!st || !sel) return;
    var chip = sel.type === "agent" ? charById(sel.id) : (function () {
      for (var j = 0; j < chars.length; j++) if (chars[j].room === sel.id) return chars[j];
      return null;
    })();
    if (!chip) return;
    var txt = bubbleText(chip, tSec);
    if (st.lastChild && st.lastChild.nodeType === 3) st.lastChild.nodeValue = txt;
  }

  /* 숨은 스테이지에서는 렌더 루프가 돌지 않는다. 그때도 1초마다 상태 문구만 갱신해
     비서 8명이 '🚶 이동 중'에 멈춰 보이지 않게 한다(H3). */
  function startStatusTicker() {
    if (statusTickerTimer) return;
    statusTickerTimer = setInterval(function () {
      if (!officeStarted || document.hidden) return;
      var tSec = nowSec();
      updateMobileStatus(tSec);
      refreshPanelStateText(tSec);
    }, 1000);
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
    loadStatus(pw).then(function (d) {
      paintData();
      reportStatusLoad();
      addLive("피클 · 비서실 준비가 끝났습니다. 편하게 말씀해 주세요", "agent");
      buildMobileStatus();
      loadTasks();
      pingBrainStatus();
      refreshMarketQuotes();
      startTaskPolling();
      startStatusTicker();
      if (d) {
        var ag = d.agent || {};
        elBadge.textContent = ag.state || "가동 중";
      }

      /* 캐릭터들이 자기 자리로 */
      setTimeout(function () {
        chars.forEach(function (ch, i) {
          setTimeout(function () { goSeat(ch); }, i * 260);
        });
      }, 500);

      setTimeout(function () {
        if (!sel && !isMobile && !userClosedPanel) {
          openPanel({ type: "agent", id: "jarvis" });
        }
      }, 900);
    });
  }

  /* 잠금 화면 · Google 로그인 · 잠금 버튼 연결 */
  lockBtn = $("lock-submit");
  lockErr = $("lock-error");
  var lockTool = $("lock-btn");
  if (lockTool) {
    lockTool.addEventListener("click", function () {
      dropPass();
      document.documentElement.classList.add("locked");
      location.reload();
    });
  }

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
      }
    });
  });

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
      navigator.serviceWorker.register("./sw.js", { scope: "./" }).then(function (reg) {
        if (reg.waiting && navigator.serviceWorker.controller) showBar(reg.waiting);
        reg.addEventListener("updatefound", function () {
          var installing = reg.installing;
          if (!installing) return;
          installing.addEventListener("statechange", function () {
            if (installing.state === "installed" && navigator.serviceWorker.controller) showBar(reg.waiting || installing);
          });
        });
        /* 탭이 다시 보일 때(최대 30분에 1회) 새 버전이 있는지 조용히 확인 */
        var lastCheck = 0;
        document.addEventListener("visibilitychange", function () {
          if (document.visibilityState !== "visible") return;
          if (Date.now() - lastCheck < 1800000) return;
          lastCheck = Date.now();
          try { reg.update(); } catch (e) {}
        });
      }).catch(function () { /* 등록 실패는 조용히 무시 — 화면 동작에는 영향 없음 */ });
    });
  }

  setupServiceWorker();
  applyLayout();
  watchChrome();
  paintDashboard();
  measureStage();
  ensureLoop();
  window.__office = {
    ready: true,
    chars: chars,
    subject: subject,
    map: MAP,
    dispatchCommand: dispatchCommand,
    select: openPanel,
    state: function () {
      return chars.map(function (c) {
        return { id: c.id, mode: c.mode, x: Math.round(c.x), y: Math.round(c.y), bubble: bubbleText(c, nowMs() / 1000) };
      });
    },
    findPath: findPath,
    solid: solid,
    notice: splitModelNotice,
    selfdev: {
      open: function () { openPanel({ type: "selfdev", id: "selfdev" }); },
      meetings: function () {
        return selfdevMeetings().map(function (m) {
          return {
            round: m.round, title: m.title, participants: (m.participants || []).length,
            decisions: (m.decisions || []).length, notesChars: (m.notes || "").length,
            commits: m.commits || []
          };
        });
      }
    },
    loadState: function () { return { mode: statusLoad.mode, reason: statusLoad.reason, hasData: !!data }; },
    stats: function () {
      return {
        fx: dbgSpawn.fx, pulses: dbgSpawn.pulse, greetings: dbgSpawn.greet, pokes: dbgSpawn.poke,
        liveFx: fxList.length, livePulses: pulseList.length,
        frames: frameSeq, animating: !!rafId
      };
    }
  };
})();
