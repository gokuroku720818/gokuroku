/* =========================================================
   자비스 비서실 · 픽셀 오피스
   2D Canvas 픽셀 아트 탑다운 뷰 + BFS 길찾기 + 업무 지시 연동
   데이터: ./data/status.json
   ========================================================= */
(function () {
  "use strict";

  /* ===================== 0. 기본 유틸 ===================== */

  var TILE = 16;
  var COLS = 36;
  var ROWS = 24;
  var SCENE_W = COLS * TILE;   // 576
  var SCENE_H = ROWS * TILE;   // 384

  var STATUS_URL = "data/status.enc.json";   /* 암호화된 현황 — 잠금 해제 후 브라우저에서 복호화 */
  /* 작업함(Google Sheets + Apps Script) — 공개 웹앱 주소만 씁니다. 개인정보·키 없음 */
  var TASKS_API = "https://script.google.com/macros/s/AKfycby5GPU-Vik26Wt9aLykaTXQWblbVOJmiapn8Yeh8bZrddScq60ejc2fNF3aM09Pxeke/exec";
  var DEFAULT_BRAIN_API = "https://ai-debate-room-lm4j.onrender.com";
  /* 옛 임시 주소(404/Failed to fetch) — 저장된 설정에 남아 있으면 자동으로 새 주소로 이관 */
  var LEGACY_BRAIN_APIS = ["https://ai-debate-room.onrender.com"];
  var BRAIN_CFG_KEY = "jabis-office-brain-cfg-v1";
  var BRAIN_HIST_KEY = "jabis-office-brain-hist-v1";
  var BRAIN_MODE_KEY = "jabis-office-input-mode-v1";
  var TASK_POLL_MS = 25000;
  var TASK_LIMIT = 30;
  var CACHE_KEY = "jabis-office-status-v3";
  var PASS_KEY = "jabis-office-pass";
  var THEME_KEY = "jabis-office-theme";
  var SOUND_KEY = "jabis-office-sound";

  var $ = function (id) { return document.getElementById(id); };
  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  var pad2 = function (n) { return (n < 10 ? "0" : "") + n; };
  var nowMs = function () { return (window.performance && performance.now) ? performance.now() : Date.now(); };

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ===================== 0-b. 접속 잠금 · 비밀번호 ===================== */

  var authSeq = 0;
  var lockForm = null, lockInput = null, lockBtn = null, lockErr = null;
  var lockBusy = false;
  var officeStarted = false;

  function getPass() {
    try { return localStorage.getItem(PASS_KEY) || ""; } catch (e) { return ""; }
  }
  function setPass(p) { try { localStorage.setItem(PASS_KEY, p); } catch (e) {} }
  function dropPass() { try { localStorage.removeItem(PASS_KEY); } catch (e) {} }

  function lockMessage(text) {
    if (!lockErr) return;
    if (text) { lockErr.textContent = text; lockErr.hidden = false; } else { lockErr.textContent = ""; lockErr.hidden = true; }
  }

  function showLock(text) {
    document.documentElement.classList.add("locked");
    lockMessage(text || "");
    if (lockForm) { try { lockForm.reset(); } catch (e) {} }
    if (lockInput) setTimeout(function () { try { lockInput.focus(); } catch (e) {} }, 80);
  }

  function hideLock() {
    document.documentElement.classList.remove("locked");
    lockMessage("");
  }

  /* Apps Script 웹앱에 비밀번호를 보내 실제 검증을 받는다 (인증된 조회 = JSONP) */
  function verifyPass(pw, done) {
    if (!TASKS_API) { done(false, "offline"); return; }
    var name = "__officeAuth" + (++authSeq);
    var script = document.createElement("script");
    var finished = false;
    var timer = setTimeout(function () { finish(false, "timeout"); }, 12000);

    function cleanup() {
      clearTimeout(timer);
      try { delete window[name]; } catch (e) { window[name] = undefined; }
      if (script.parentNode) script.parentNode.removeChild(script);
    }
    function finish(ok, payload) {
      if (finished) return;
      finished = true;
      cleanup();
      done(ok, payload);
    }

    window[name] = function (payload) {
      if (payload && payload.ok === true && payload.tasks) finish(true, payload);
      else finish(false, (payload && payload.error) || "unauthorized");
    };
    script.onerror = function () { finish(false, "network"); };
    script.src = TASKS_API + "?limit=1&pw=" + encodeURIComponent(pw) +
      "&callback=" + name + "&t=" + Date.now();
    document.head.appendChild(script);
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

  /* ===================== 4. 캐릭터 ===================== */

  var PAL = {
    jarvis: { skin: "#ffe2c6", hair: "#8fdcff", hair2: "#4aa8e0", shirt: "#2f6f9e", shirt2: "#22536f", pants: "#26415a", shoe: "#16212e" },
    research: { skin: "#f6d9bb", hair: "#333f52", hair2: "#232c3c", shirt: "#2f9d84", shirt2: "#227a66", pants: "#2a3b46", shoe: "#1a252f" },
    comms: { skin: "#f3d3ae", hair: "#5d3c22", hair2: "#432a17", shirt: "#c98b2e", shirt2: "#a06c1f", pants: "#3b3126", shoe: "#241c16" },
    care: { skin: "#fbdcc1", hair: "#e2779f", hair2: "#c75c86", shirt: "#b3607f", shirt2: "#8f4a66", pants: "#3a2a33", shoe: "#2a1d24" },
    gemini: { skin: "#ffe4cc", hair: "#7aa2ff", hair2: "#4f74e8", shirt: "#3b5bdb", shirt2: "#2b44a8", pants: "#23304d", shoe: "#141d30" },
    groq: { skin: "#f8d8bc", hair: "#ff9248", hair2: "#d96b27", shirt: "#2b3648", shirt2: "#1d2533", pants: "#202836", shoe: "#121822" }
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

  /* ===================== 5. 스프라이트 ===================== */

  function drawWalkSprite(g, x, y, dir, frame, pal, walking, bobOn) {
    var cx = Math.round(x), cy = Math.round(y);
    var bob = bobOn ? 1 : 0;
    var top = cy - 18 + bob;
    var sw = walking ? (frame === 1 ? 2 : frame === 3 ? -2 : 0) : 0;

    g.fillStyle = "rgba(6,10,16,.30)";
    g.fillRect(cx - 5, cy - 1, 10, 2);

    /* 다리 */
    g.fillStyle = pal.pants;
    g.fillRect(cx - 3 + sw, top + 13, 3, 4);
    g.fillRect(cx + 1 - sw, top + 13, 3, 4);
    g.fillStyle = pal.shoe;
    g.fillRect(cx - 3 + sw, top + 16, 3, 2);
    g.fillRect(cx + 1 - sw, top + 16, 3, 2);

    /* 몸통 */
    g.fillStyle = pal.shirt;
    g.fillRect(cx - 4, top + 8, 8, 6);
    g.fillStyle = pal.shirt2;
    g.fillRect(cx - 4, top + 12, 8, 2);
    /* 팔 */
    g.fillStyle = pal.shirt;
    g.fillRect(cx - 6, top + 8, 2, 4);
    g.fillRect(cx + 4, top + 8, 2, 4);
    g.fillStyle = pal.skin;
    g.fillRect(cx - 6, top + 12, 2, 2);
    g.fillRect(cx + 4, top + 12, 2, 2);

    /* 머리 */
    g.fillStyle = pal.skin;
    g.fillRect(cx - 4, top + 2, 8, 7);

    if (dir === "up") {
      g.fillStyle = pal.hair;
      g.fillRect(cx - 5, top, 10, 9);
      g.fillStyle = pal.hair2;
      g.fillRect(cx - 5, top + 7, 10, 2);
    } else {
      g.fillStyle = pal.hair;
      g.fillRect(cx - 5, top, 10, 3);
      g.fillRect(cx - 5, top + 2, 2, 5);
      g.fillRect(cx + 3, top + 2, 2, 5);
      g.fillStyle = pal.hair2;
      g.fillRect(cx - 4, top + 2, 2, 1);
      g.fillStyle = "#1b2433";
      if (dir === "left") g.fillRect(cx - 3, top + 4, 1, 2);
      else if (dir === "right") g.fillRect(cx + 2, top + 4, 1, 2);
      else { g.fillRect(cx - 3, top + 4, 1, 2); g.fillRect(cx + 2, top + 4, 1, 2); }
      g.fillStyle = "rgba(210,120,120,.35)";
      g.fillRect(cx - 4, top + 7, 1, 1);
      g.fillRect(cx + 3, top + 7, 1, 1);
    }
  }

  function drawSitSprite(g, x, y, pal, tSec, working) {
    var cx = Math.round(x), cy = Math.round(y);
    /* 의자에 앉은 모습 — 책상 위로 상체만 */
    g.fillStyle = pal.shirt;
    g.fillRect(cx - 5, cy - 4, 10, 4);
    g.fillStyle = pal.shirt2;
    g.fillRect(cx - 5, cy - 1, 10, 1);

    g.fillStyle = pal.skin;
    g.fillRect(cx - 4, cy - 10, 8, 6);

    g.fillStyle = pal.hair;
    g.fillRect(cx - 5, cy - 12, 10, 3);
    g.fillRect(cx - 5, cy - 10, 2, 5);
    g.fillRect(cx + 3, cy - 10, 2, 5);
    g.fillStyle = pal.hair2;
    g.fillRect(cx - 4, cy - 10, 2, 1);

    g.fillStyle = "#1b2433";
    g.fillRect(cx - 3, cy - 7, 1, 2);
    g.fillRect(cx + 2, cy - 7, 1, 2);

    if (working) {
      var k = Math.floor(tSec * 8) % 2;
      g.fillStyle = pal.skin;
      g.fillRect(cx - 4, cy + k, 2, 2);
      g.fillRect(cx + 2, cy + 1 - k, 2, 2);
      g.fillStyle = pal.shirt;
      g.fillRect(cx - 6, cy - 3, 2, 3);
      g.fillRect(cx + 4, cy - 3, 2, 3);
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

  function drawGlow(tSec) {
    for (var i = 0; i < monitors.length; i++) {
      var m = monitors[i];
      var near = null;
      for (var j = 0; j < chars.length; j++) {
        var c = chars[j];
        if (Math.abs(c.seat.x - (m.x + m.w / 2)) < 46 && c.mode === "sit") { near = c; break; }
      }
      var on = !!near;
      var flick = on ? 0.30 + Math.sin(tSec * 3.4 + m.ph) * 0.06 : 0.10;
      ctx.globalAlpha = flick;
      ctx.fillStyle = m.accent;
      ctx.fillRect(m.x, m.y, m.w, m.h);
      ctx.globalAlpha = 1;
      if (on) {
        ctx.globalAlpha = 0.06;
        ctx.fillStyle = m.accent;
        ctx.fillRect(m.x - 6, m.y - 4, m.w + 12, m.h + 10);
        ctx.globalAlpha = 1;
      }
    }
  }

  function drawSteam(tSec) {
    /* 커피머신 김 */
    var bx = 512, by = 242;
    for (var i = 0; i < 3; i++) {
      var t = (tSec * 0.5 + i * 0.33) % 1;
      var a = 0.22 * (1 - t);
      ctx.globalAlpha = a;
      ctx.fillStyle = "#ffffff";
      var yy = by - t * 13;
      var xx = bx + Math.sin(t * 6 + i) * 2;
      ctx.fillRect(Math.round(xx), Math.round(yy), 2, 2);
      ctx.globalAlpha = 1;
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
    var rect = stage.getBoundingClientRect();
    var w = Math.max(160, Math.floor(rect.width));
    var h = Math.max(160, Math.floor(rect.height));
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

    var grd = ctx.createRadialGradient(
      ox + (SCENE_W * s) / 2, oy + (SCENE_H * s) / 2, 40,
      ox + (SCENE_W * s) / 2, oy + (SCENE_H * s) / 2, Math.max(w, h) * 0.62
    );
    grd.addColorStop(0, "rgba(70,125,190,.16)");
    grd.addColorStop(1, "rgba(6,10,16,0)");
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(s, s);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(sceneCanvas, 0, 0);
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
        ctx.strokeStyle = "rgba(255,255,255,.9)";
        ctx.lineWidth = 1.5 / s;
        ctx.beginPath();
        ctx.ellipse(ch.x, ch.y - 8, 9, 12, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (hoverChar === ch.id) {
        ctx.save();
        ctx.strokeStyle = "rgba(255,255,255,.45)";
        ctx.lineWidth = 1 / s;
        ctx.beginPath();
        ctx.ellipse(ch.x, ch.y - 8, 9, 12, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      if (ch.mode === "sit") {
        drawSitSprite(ctx, ch.x, ch.y, ch.pal, tSec, ch.working);
      } else {
        var walking = ch.mode === "walk";
        var frame = Math.floor(ch.walkPhase) % 4;
        var bobOn = walking ? (frame === 1 || frame === 3) : (Math.sin(tSec * 2 + ch.x) > 0.92);
        drawWalkSprite(ctx, ch.x, ch.y, ch.dir, frame, ch.pal, walking, bobOn);
      }
    }
    ctx.restore();

    /* 장면 테두리 */
    ctx.strokeStyle = "rgba(140,190,255,.10)";
    ctx.lineWidth = 2;
    ctx.strokeRect(ox - 1, oy - 1, SCENE_W * s + 2, SCENE_H * s + 2);

    /* 말풍선 (화면 좌표) */
    measureRoomLabels();
    for (var k = 0; k < order.length; k++) {
      var c2 = order[k];
      var sx = view.ox + c2.x * s;
      var headY = view.oy + (c2.mode === "sit" ? (c2.y - 13) : (c2.y - 21)) * s;
      drawBubble(bubbleText(c2, tSec), sx, headY, c2.pal.hair);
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

  function loadStatus(pw) {
    var key = pw || getPass();
    if (!key) return Promise.resolve(null);
    return fetch(STATUS_URL + "?t=" + Date.now(), { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (env) { return decryptStatus(key, env); })
      .then(function (j) {
        data = j;
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(j)); } catch (e) {}
        return j;
      })
      .catch(function () {
        try {
          var raw = localStorage.getItem(CACHE_KEY);
          if (raw) { data = JSON.parse(raw); return data; }
        } catch (e) {}
        return null;
      });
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
    soundBtn.textContent = soundOn ? "🔊" : "🔇";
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
  });

  /* 테마 */
  var themeBtn = $("theme-btn");
  function paintTheme() {
    var light = document.documentElement.dataset.theme === "light";
    themeBtn.textContent = light ? "☀️" : "🌙";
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
  });

  /* 새로고침 */
  $("refresh-btn").addEventListener("click", function () {
    pushToast("현황을 새로 불러오는 중…");
    loadStatus(getPass()).then(function () {
      paintData();
      loadTasks(function (ok) {
        pushToast(ok ? "현황 · 작업함 갱신 완료" : "현황 갱신 완료 (작업함 연결 지연)");
      });
      blip(720, 0.07);
    });
  });

  /* ===================== 8.5 작업함(시트 연동) ===================== */

  var tasks = [];
  var tasksLoaded = false;
  var tasksAt = 0;
  var seenTaskState = {};
  var taskSeq = 0;

  var ROOM_LABEL = { ceo: "대표실", research: "리서치", comms: "일정·통신", lounge: "휴게실" };

  function roomName(id) { return ROOM_LABEL[id] || (MAP[id] ? MAP[id].name : id || "대표실"); }

  function statusLabel(s) {
    if (s === "pending") return "대기";
    if (s === "running") return "처리 중";
    if (s === "done") return "완료";
    if (s === "failed") return "실패";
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

  /* JSONP로 읽는다 — CORS 프리플라이트 없이 어떤 브라우저에서도 동작 */
  function loadTasks(done) {
    if (!TASKS_API) { if (done) done(false); return; }
    var name = "__officeTasks" + (++taskSeq);
    var script = document.createElement("script");
    var finished = false;
    var timer = setTimeout(function () { finish(false); }, 12000);

    function cleanup() {
      clearTimeout(timer);
      try { delete window[name]; } catch (e) { window[name] = undefined; }
      if (script.parentNode) script.parentNode.removeChild(script);
    }
    function finish(ok, payload) {
      if (finished) return;
      finished = true;
      cleanup();
      if (ok && payload && payload.tasks) {
        tasks = payload.tasks;
        tasksLoaded = true;
        tasksAt = Date.now();
        var next = {};
        tasks.forEach(function (t) {
          next[t.Id] = t.Status;
          var prev = seenTaskState[t.Id];
          if (prev && prev !== t.Status && t.Status === "done") {
            addLive("작업함 완료 · " + t.Task, "done");
            pushToast("작업 완료 · " + t.Task);
          }
        });
        seenTaskState = next;
        paintTasks();
      }
      if (done) done(ok, payload);
    }

    window[name] = function (payload) { finish(true, payload); };
    script.onerror = function () { finish(false); };
    script.src = TASKS_API + "?limit=" + TASK_LIMIT + "&callback=" + name +
      "&pw=" + encodeURIComponent(getPass()) + "&t=" + Date.now();
    document.head.appendChild(script);
  }

  /* 쓰기는 no-cors POST — 응답은 못 읽고, 등록 여부는 폴링으로 확인한다 */
  function postTask(text, roomId, done) {
    if (!TASKS_API) { if (done) done(false); return; }
    var body = JSON.stringify({ task: text, room: roomId || "ceo", pw: getPass() });
    try {
      fetch(TASKS_API, {
        method: "POST",
        mode: "no-cors",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: body
      }).then(function () { if (done) done(true); }).catch(function () { if (done) done(false); });
    } catch (e) {
      if (done) done(false);
    }
  }

  function taskLogs(roomId) {
    var out = [];
    tasksIn(roomId).slice(0, 4).forEach(function (t) {
      var when = fmtTaskTime(t.UpdatedAt || t.CreatedAt);
      var what = t.Status === "done" ? "완료 · " + t.Task : t.Status === "failed" ? "실패 · " + t.Task : statusLabel(t.Status) + " · " + t.Task;
      out.push({ time: when, text: what, state: t.Status });
    });
    return out;
  }

  function taskItemHTML(t) {
    return '<li class="task-row" data-task="' + esc(t.Id) + '" role="button" tabindex="0">' +
      '<span class="tr-status ' + esc(t.Status) + '">' + esc(statusLabel(t.Status)) + '</span>' +
      '<span class="tr-body"><span class="tr-title">' + esc(t.Task) + '</span>' +
      '<span class="tr-meta">' + esc(roomName(t.Room)) + ' · ' + esc(fmtTaskTime(t.CreatedAt, true)) + '</span></span>' +
      '<span class="tr-go" aria-hidden="true">›</span></li>';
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

  function tasksHTML() {
    var open = tasks.filter(function (t) { return t.Status === "pending" || t.Status === "running"; });
    var done = tasks.filter(function (t) { return t.Status === "done" || t.Status === "failed"; });
    var html = "";
    html += '<div class="p-head">';
    html += '<span class="p-avatar" style="display:grid;place-items:center;font-size:20px">📋</span>';
    html += '<div class="p-title"><h2>작업함</h2><p>구글 시트 · 실시간 연동</p></div>';
    html += '<button class="p-close" id="p-close" type="button" aria-label="닫기">✕</button>';
    html += "</div>";
    html += '<div class="p-state"><span class="live-dot"></span>' + (tasksLoaded ? "작업함 연결됨" : "작업함 불러오는 중…") + "</div>";
    html += '<p class="p-now">' + (open.length ? open.length + "건 처리 대기·진행 중" : "대기 중인 작업이 없습니다") + "</p>";

    html += '<div class="p-sec"><h3>처리 중 <span>' + open.length + "</span></h3>";
    if (open.length) {
      html += '<ul class="task-rows">';
      open.forEach(function (t) { html += taskItemHTML(t); });
      html += "</ul>";
    } else {
      html += '<p class="p-hint">지금 대기하는 지시가 없습니다. 아래 입력창에 업무를 넣어 보세요.</p>';
    }
    html += "</div>";

    html += '<div class="p-sec"><h3>최근 결과물 <span>' + done.length + "</span></h3>";
    if (done.length) {
      html += '<ul class="task-rows">';
      done.slice(0, 12).forEach(function (t) { html += taskItemHTML(t); });
      html += "</ul>";
    } else {
      html += '<p class="p-hint">완료된 작업이 아직 없습니다.</p>';
    }
    html += "</div>";

    html += '<p class="p-foot" id="tasks-foot">' + (tasks.length ? "작업함 " + tasks.length + "건" : "자동 갱신 25초") + "</p>";
    return html;
  }

  function bindTaskRows(root) {
    if (!root) return;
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

  var taskSig = "";

  function paintTasks() {
    var foot = document.getElementById("tasks-foot");
    if (foot) {
      var k = kst();
      foot.textContent = "작업함 " + tasks.length + "건 · " + pad2(k.h) + ":" + pad2(k.mi) + " 갱신";
    }
    var sig = tasks.map(function (t) { return t.Id + ":" + t.Status + ":" + (t.UpdatedAt || ""); }).join("|");
    if (sig === taskSig) return;
    taskSig = sig;
    if (sel) renderPanel();
  }

  var taskModal = $("task-modal");

  function openTaskDetail(id) {
    var t = null;
    for (var i = 0; i < tasks.length; i++) if (Number(tasks[i].Id) === Number(id)) t = tasks[i];
    if (!t || !taskModal) return;
    var st = document.getElementById("tm-status");
    st.textContent = statusLabel(t.Status);
    st.className = "tm-chip " + (t.Status || "pending");
    document.getElementById("tm-title").textContent = t.Task || "작업";
    document.getElementById("tm-meta").textContent = roomName(t.Room) + " · 접수 " + fmtTaskTime(t.CreatedAt, true) +
      (t.UpdatedAt ? " · 갱신 " + fmtTaskTime(t.UpdatedAt, true) : "") + " · #" + t.Id;
    document.getElementById("tm-task").textContent = t.Task || "—";
    document.getElementById("tm-reply").textContent = t.Reply || (t.Status === "done" ? "(답변 없음)" : "아직 답변이 없습니다.");
    document.getElementById("tm-result").textContent = t.Result || (t.Status === "done" ? "(결과물 없음)" : "처리가 끝나면 여기에 결과물 전문이 표시됩니다.");
    taskModal.hidden = false;
    taskModal.classList.add("open");
    var closeBtn = document.getElementById("tm-close");
    if (closeBtn) closeBtn.focus();
  }

  function closeTaskDetail() {
    if (!taskModal) return;
    taskModal.classList.remove("open");
    taskModal.hidden = true;
  }

  if (taskModal) {
    taskModal.addEventListener("click", function (ev) {
      if (ev.target === taskModal) closeTaskDetail();
    });
    var tmClose = document.getElementById("tm-close");
    if (tmClose) tmClose.addEventListener("click", closeTaskDetail);
  }
  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape" && taskModal && !taskModal.hidden) closeTaskDetail();
  });

  /* ===================== 9. 패널 ===================== */

  var panel = $("panel");
  var panelBody = $("panel-body");
  var backdrop = $("backdrop");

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
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var W = 44, H = 44;
    if (cv.width !== W * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
    cv.style.width = W + "px";
    cv.style.height = H + "px";
    var g = cv.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    g.imageSmoothingEnabled = false;
    g.save();
    g.translate(W / 2, H / 2 + 2);
    g.scale(2, 2);
    drawWalkSprite(g, 0, 10, "down", 0, ch.pal, false, false);
    g.restore();
  }

  function renderPanel() {
    if (!sel) {
      panelBody.innerHTML = '<p class="p-empty">방이나 비서를 누르면 상세 정보가 여기에 표시됩니다.</p>';
      return;
    }
    if (sel.type === "agent") {
      panelBody.innerHTML = agentHTML(sel.id);
      paintAvatarCanvas(charById(sel.id));
    } else if (sel.type === "tasks") {
      panelBody.innerHTML = tasksHTML();
    } else if (sel.type === "brain") {
      panelBody.innerHTML = brainHTML();
      bindBrainPanelEvents();
    } else {
      panelBody.innerHTML = roomHTML(sel.id);
    }
    bindTaskRows(panelBody);
    var close = document.getElementById("p-close");
    if (close) close.addEventListener("click", function () { closePanel(); });
    if (isMobile && sel.type !== "brain") panel.scrollTop = 0;
  }

  function openPanel(target) {
    sel = target;
    panel.classList.toggle("brain-wide", !!(target && target.type === "brain"));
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

  /* 브레인 자문실 패널 버튼 */
  var brainBtn = $("brain-btn");
  if (brainBtn) {
    brainBtn.addEventListener("click", function () {
      openPanel({ type: "brain", id: "brain" });
      pingBrainStatus();
      blip(780, 0.05);
    });
  }

  /* 작업함 패널 버튼 */
  var tasksBtn = $("tasks-btn");
  if (tasksBtn) {
    tasksBtn.addEventListener("click", function () {
      openPanel({ type: "tasks", id: "tasks" });
      loadTasks();
      blip(740, 0.05);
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
    el.innerHTML = "";
    var bb = document.createElement("button");
    bb.type = "button";
    bb.innerHTML = '<i style="background:#7aa2ff"></i>' +
      '<span class="ms-room">🧠 브레인 자문실</span>' +
      '<span class="ms-bubble">제미나이 Pro × 그록 120B</span>';
    bb.addEventListener("click", function () { openPanel({ type: "brain", id: "brain" }); pingBrainStatus(); });
    el.appendChild(bb);

    chars.forEach(function (ch) {
      if (ch.id === "gemini" || ch.id === "groq") return;
      var b = document.createElement("button");
      b.type = "button";
      b.innerHTML = '<i style="background:' + ch.pal.hair + '"></i>' +
        '<span class="ms-room">' + esc(shortRoomName(ch.room)) + "</span>" +
        '<span class="ms-bubble" data-b="' + ch.id + '"></span>';
      b.addEventListener("click", function () { openPanel({ type: "room", id: ch.room }); });
      el.appendChild(b);
    });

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
      box.innerHTML = h;
      el.appendChild(box);
    }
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
    li.innerHTML = "<time>" + hhmm() + "</time><span>" + esc(text) + "</span>";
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
  var inputMode = loadInputMode();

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
    try {
      var raw = localStorage.getItem(BRAIN_CFG_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed.apiUrl === "string" && parsed.apiUrl.trim()) cfg.apiUrl = parsed.apiUrl.trim();
        if (parsed && typeof parsed.pin === "string") cfg.pin = parsed.pin;
      }
    } catch (e) {}
    var normalized = normalizeBrainApi(cfg.apiUrl);
    if (normalized !== cfg.apiUrl) {
      cfg.apiUrl = normalized;
      saveBrainCfg(cfg);   /* 옛 임시 주소로 저장돼 있던 설정을 새 주소로 영구 교체 */
    }
    return cfg;
  }

  function saveBrainCfg(next) {
    try { localStorage.setItem(BRAIN_CFG_KEY, JSON.stringify(next)); } catch (e) {}
  }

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
      var raw = localStorage.getItem(BRAIN_HIST_KEY);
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
          crux: t.crux || "", actionTask: t.actionTask || "",
          done: !!t.done, error: t.error || ""
        };
      });
      localStorage.setItem(BRAIN_HIST_KEY, JSON.stringify(trimmed));
    } catch (e) {}
  }

  function loadInputMode() {
    try {
      var m = localStorage.getItem(BRAIN_MODE_KEY);
      if (m === "auto" || m === "brain" || m === "pickle") return m;
    } catch (e) {}
    return "auto";
  }

  function pingBrainStatus(cb) {
    var cfg = loadBrainCfg();
    var headers = {};
    if (cfg.pin) headers["X-Office-Pin"] = cfg.pin;
    fetch(cfg.apiUrl.replace(/\/+$/, "") + "/api/office/status", { headers: headers })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        brainStatus = {
          checked: true,
          ok: !!(j && j.ok),
          pinRequired: !!(j && j.pin_required),
          pinValid: j ? j.pin_valid !== false : true,
          geminiModel: (j && j.gemini_model) || "gemini-3.8-pro",
          groqModel: (j && j.groq_model) || "openai/gpt-oss-120b (high)",
          msg: (j && j.ok) ? ((j.pin_required && !j.pin_valid) ? "PIN 입력 필요" : "브레인 듀오 준비 완료") : "응답 이상"
        };
        if (sel && sel.type === "brain") renderPanel();
        if (cb) cb(true, brainStatus);
      })
      .catch(function () {
        brainStatus.checked = true;
        brainStatus.ok = false;
        brainStatus.msg = "서버 깨우는 중이거나 오프라인";
        if (sel && sel.type === "brain") renderPanel();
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

  function brainStatusSummary() {
    if (!brainStatus.checked) return { dot: "idle", label: "브레인 서버 연결 확인 중…" };
    if (!brainStatus.ok) return { dot: "idle", label: "브레인 서버 대기 중 (첫 호출 시 자동 기상)" };
    if (brainStatus.pinRequired && !brainStatus.pinValid) return { dot: "idle", label: "접속 PIN 필요 · ⚙️ 설정에서 입력" };
    return { dot: "", label: brainStatus.geminiModel + " × " + brainStatus.groqModel };
  }

  function brainHTML() {
    var cfg = loadBrainCfg();
    var st = brainStatusSummary();
    var html = "";
    html += '<div class="p-head">';
    html += '<span class="p-avatar" style="display:grid;place-items:center;font-size:20px">🧠</span>';
    html += '<div class="p-title"><h2>브레인 자문실</h2><p>제미나이 Pro × 그록 120B 듀오</p></div>';
    html += '<div class="b-head-actions">';
    html += '<button class="b-icon-btn" id="b-clear-btn" type="button" title="대화 기록 비우기" aria-label="대화 비우기">🧹</button>';
    html += '<button class="b-icon-btn" id="b-cfg-btn" type="button" title="연결 · PIN 설정" aria-label="연결 설정">⚙️</button>';
    html += '<button class="p-close" id="p-close" type="button" aria-label="닫기">✕</button>';
    html += "</div></div>";
    html += '<div class="p-state ' + (st.dot || "") + '"><span class="live-dot"></span>' + esc(st.label) + "</div>";

    html += '<div class="b-cfg" id="b-cfg-box"' + (brainCfgOpen ? "" : " hidden") + ">";
    html += '<label>Render 브레인 서버 URL<input id="b-api-url" type="url" value="' + esc(cfg.apiUrl) + '" placeholder="https://ai-debate-room-lm4j.onrender.com" /></label>';
    html += '<label>접속 PIN (서버에 OFFICE_ACCESS_PIN 설정 시)<input id="b-pin" type="password" value="' + esc(cfg.pin) + '" placeholder="PIN 입력 (없으면 비워두기)" /></label>';
    html += '<div class="b-cfg-row">';
    html += '<button type="button" class="b-mini-btn primary" id="b-cfg-save">저장 · 연결 테스트</button>';
    html += '<button type="button" class="b-mini-btn" id="b-cfg-reset">기본 URL 복원</button>';
    html += "</div></div>";

    if (!brainTurns.length) {
      html += '<div class="b-empty-guide">';
      html += "<strong>평소 궁금한 질문·고민·아이디어를 물어보세요!</strong><br/>";
      html += "① <b>제미나이 Pro</b>(8K 추론)가 제1원리 분석·추천을 내고,<br/>";
      html += "② <b>그록 120B</b>(High)가 숨은 전제를 짚어 핵심 결론(Crux)을 정리합니다.<br/><br/>";
      html += "💡 업무를 시킬 때는 <code>@피클</code> 또는 <code>오늘 일정 정리해줘</code>처럼 입력하면 피클 비서실로 자동 연결됩니다.";
      html += "</div>";
    } else {
      html += '<div class="b-thread" id="b-thread">';
      brainTurns.forEach(function (t) {
        html += '<div class="b-turn" data-turn="' + esc(t.id) + '">';
        html += '<div class="b-user"><span class="b-user-meta">' + esc(t.time) + (t.round > 1 ? " · 🔥 심화 라운드 " + t.round : "") + "</span>" + esc(t.question) + "</div>";
        if (t.searchCount > 0 || t.obsidianCount > 0) {
          html += '<div class="b-badges">';
          if (t.searchCount > 0) html += '<span class="b-badge">📰 실시간 웹·뉴스 ' + t.searchCount + "건</span>";
          if (t.obsidianCount > 0) html += '<span class="b-badge">📚 내 옵시디언 노트 ' + t.obsidianCount + "건 참고</span>";
          html += "</div>";
        }

        /* 제미나이 카드 */
        html += '<div class="b-card gemini"><div class="b-card-head"><span class="b-speaker">💎 제미나이 Pro</span><span class="b-model">' + esc(t.geminiModel || "gemini-3.8-pro") + "</span></div>";
        if (t.gemini) {
          html += '<div class="b-body">' + formatBrainText(t.gemini) + "</div>";
        } else if (!t.error) {
          html += '<div class="b-loading">' + esc(t.loadingText || "제1원리 추론 중…") + "</div>";
        }
        html += "</div>";

        /* 그록 카드 */
        if (t.gemini || t.groq) {
          html += '<div class="b-card groq"><div class="b-card-head"><span class="b-speaker">⚡ 그록 120B</span><span class="b-model">' + esc(t.groqModel || "gpt-oss-120b (high)") + "</span></div>";
          if (t.groq) {
            html += '<div class="b-body">' + formatBrainText(t.groq) + "</div>";
            if (t.crux) {
              html += '<div class="b-crux"><strong>🎯 핵심 갈림길 (Crux)</strong>' + esc(t.crux) + "</div>";
            }
          } else if (!t.error) {
            html += '<div class="b-loading">숨은 전제 타격 · 결론 정리 중…</div>';
          }
          html += "</div>";
        }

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
    html += '<p class="p-foot">평소 질문은 브레인 듀오, 업무는 피클 작업함으로 자동 분기됩니다.</p>';
    return html;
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

  function saveRoundToObsidian(turn) {
    if (!turn) return;
    var cfg = loadBrainCfg();
    var headers = { "Content-Type": "application/json" };
    if (cfg.pin) headers["X-Office-Pin"] = cfg.pin;
    var entries = ["[오공 님] " + turn.question];
    if (turn.gemini) entries.push("[제미나이 Pro] " + turn.gemini);
    if (turn.groq) entries.push("[그록 120B] " + turn.groq + (turn.crux ? "\n핵심 쟁점: " + turn.crux : ""));

    pushToast("💾 옵시디언 저장 중…");
    fetch(cfg.apiUrl.replace(/\/+$/, "") + "/api/office/save-obsidian", {
      method: "POST",
      headers: headers,
      body: JSON.stringify({ topic: turn.question.slice(0, 60), entries: entries })
    })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j && j.committed) {
          pushToast("✅ 옵시디언 00_Inbox 저장 완료!");
          addLive("옵시디언 저장 완료 · " + (j.path || "00_Inbox"), "done");
          blip(880, 0.08);
        } else if (j && j.markdown) {
          downloadMarkdownFile(j.filename || "brain-note.md", j.markdown);
          pushToast("💾 .md 파일로 내려받았습니다" + (j.commit_error ? " (원격 커밋 보류)" : ""));
        } else {
          throw new Error("save failed");
        }
      })
      .catch(function () {
        var md = "# " + turn.question + "\n\n" + entries.join("\n\n---\n\n") + "\n";
        downloadMarkdownFile("brain-note.md", md);
        pushToast("💾 로컬 .md 파일로 내려받았습니다");
      });
  }

  function bindBrainPanelEvents() {
    var cfgBtn = document.getElementById("b-cfg-btn");
    if (cfgBtn) cfgBtn.addEventListener("click", function () { brainCfgOpen = !brainCfgOpen; renderPanel(); });

    var clearBtn = document.getElementById("b-clear-btn");
    if (clearBtn) clearBtn.addEventListener("click", function () {
      if (brainBusy) { pushToast("답변 작성 중에는 비울 수 없습니다"); return; }
      brainTurns = [];
      saveBrainHistory();
      renderPanel();
      pushToast("🧹 브레인 대화 기록을 비웠습니다");
    });

    var saveCfgBtn = document.getElementById("b-cfg-save");
    if (saveCfgBtn) saveCfgBtn.addEventListener("click", function () {
      var urlEl = document.getElementById("b-api-url");
      var pinEl = document.getElementById("b-pin");
      var nextUrl = (urlEl ? urlEl.value : "").trim().replace(/\/+$/, "") || DEFAULT_BRAIN_API;
      var nextPin = pinEl ? pinEl.value.trim() : "";
      saveBrainCfg({ apiUrl: nextUrl, pin: nextPin });
      pushToast("연결 테스트 중…");
      pingBrainStatus(function (ok, st) {
        if (ok && st.pinValid) {
          brainCfgOpen = false;
          renderPanel();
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

    var acts = panelBody.querySelectorAll("[data-act]");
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
            saveRoundToObsidian(t);
          }
        });
      })(acts[i]);
    }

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
      if (t.gemini) out.push({ speaker: "제미나이 Pro", text: t.gemini });
      if (t.groq) out.push({ speaker: "그록 120B", text: t.groq });
    });
    return out.slice(-12);
  }

  function askBrainDuo(text, opts) {
    var q = String(text || "").trim();
    if (!q) return;
    if (brainBusy) {
      pushToast("🧠 브레인 듀오가 아직 답변을 작성 중입니다");
      return;
    }
    opts = opts || {};
    var cfg = loadBrainCfg();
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
      groq: "",
      groqModel: "",
      crux: "",
      actionTask: "",
      done: false,
      error: "",
      loadingText: "제1원리 추론 + 검색·볼트 대조 중…"
    };

    var historyPayload = buildHistoryForApi();
    brainTurns.push(turn);
    if (brainTurns.length > 20) brainTurns = brainTurns.slice(-20);
    brainBusy = true;

    openPanel({ type: "brain", id: "brain" });
    addLive("브레인 질문 · " + q.slice(0, 32), "user");
    animateBrainCharacters("start");
    blip(840, 0.05);

    var wakeTimer = setTimeout(function () {
      if (!turn.gemini && !turn.error) {
        turn.loadingText = "🔌 Render 브레인 서버 깨우는 중… (슬립 복구 시 20~30초 소요)";
        if (sel && sel.type === "brain") renderPanel();
      }
    }, 4500);

    var headers = { "Content-Type": "application/json" };
    if (cfg.pin) headers["X-Office-Pin"] = cfg.pin;

    function handleEvent(evt) {
      if (!evt || !evt.type) return;
      if (evt.type === "context") {
        turn.searchCount = evt.search_count || 0;
        turn.obsidianCount = evt.obsidian_count || 0;
      } else if (evt.type === "reply" && evt.speaker === "gemini") {
        clearTimeout(wakeTimer);
        turn.gemini = evt.text || "";
        turn.geminiModel = evt.model || "gemini-3.8-pro";
        animateBrainCharacters("gemini_done");
        blip(740, 0.06);
      } else if (evt.type === "reply" && evt.speaker === "groq") {
        turn.groq = evt.text || "";
        turn.groqModel = evt.model || "openai/gpt-oss-120b (high)";
        turn.crux = evt.crux || "";
        turn.actionTask = evt.action_task || "";
        turn.done = true;
        animateBrainCharacters("done");
        blip(920, 0.08);
      } else if (evt.type === "done") {
        turn.done = true;
      } else if (evt.type === "error") {
        turn.error = evt.message || "브레인 응답 오류가 발생했습니다.";
        turn.done = true;
        animateBrainCharacters("error");
      }
      if (sel && sel.type === "brain") renderPanel();
    }

    fetch(cfg.apiUrl.replace(/\/+$/, "") + "/api/office/chat", {
      method: "POST",
      headers: headers,
      body: JSON.stringify({
        message: q,
        history: historyPayload,
        mode: mode,
        round: roundNum,
        last_crux: opts.lastCrux || "",
        use_search: true,
        use_obsidian: true,
        stream: true
      })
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
                buf.split("\n").forEach(function (line) {
                  var s = line.trim();
                  if (s) { try { handleEvent(JSON.parse(s)); } catch (e) {} }
                });
                return;
              }
              buf += decoder.decode(res.value, { stream: true });
              var parts = buf.split("\n");
              buf = parts.pop();
              parts.forEach(function (line) {
                var s = line.trim();
                if (s) { try { handleEvent(JSON.parse(s)); } catch (e) {} }
              });
              return pump();
            });
          }
          return pump();
        }
        return resp.text().then(function (txt) {
          txt.split("\n").forEach(function (line) {
            var s = line.trim();
            if (s) { try { handleEvent(JSON.parse(s)); } catch (e) {} }
          });
        });
      })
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
        if (sel && sel.type === "brain") renderPanel();
      })
      .catch(function (err) {
        clearTimeout(wakeTimer);
        brainBusy = false;
        turn.done = true;
        turn.error = (err && err.message) ? err.message : "브레인 서버와 연결하지 못했습니다.";
        animateBrainCharacters("error");
        saveBrainHistory();
        if (sel && sel.type === "brain") renderPanel();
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
  var modeBtn = $("mode-btn");
  var routeHint = $("route-hint");
  var sendBtn = $("cmd-send");

  var PICKLE_PREFIX_RE = /^(@피클|\/피클|!피클|!지시|!업무)\s*/i;
  var BRAIN_PREFIX_RE = /^(@브레인|\/브레인|\/질문|!토론|@제미나이|@그록)\s*/i;
  var AUTO_PICKLE_RE = /(오늘\s*일정|내일\s*일정|스케줄|캘린더|학사\s*공지|출석\s*체크|민원|정산\s*서류|블로그\s*노출|증시\s*브리핑|오늘\s*보고|작업함).*(정리|확인|점검|체크|요약|올려|등록)|(커피\s*마시면서\s*쉬|잠깐\s*쉬어|휴식해)/;

  function detectRoute(rawText, mode) {
    var text = String(rawText || "").trim();
    if (PICKLE_PREFIX_RE.test(text)) {
      return { target: "pickle", cleanText: text.replace(PICKLE_PREFIX_RE, "").trim() || text, deeper: false };
    }
    if (BRAIN_PREFIX_RE.test(text)) {
      var isDebate = /^!토론/i.test(text);
      return { target: "brain", cleanText: text.replace(BRAIN_PREFIX_RE, "").trim() || text, deeper: isDebate };
    }
    if (mode === "pickle") return { target: "pickle", cleanText: text, deeper: false };
    if (mode === "brain") return { target: "brain", cleanText: text, deeper: false };
    if (AUTO_PICKLE_RE.test(text)) return { target: "pickle", cleanText: text, deeper: false };
    return { target: "brain", cleanText: text, deeper: false };
  }

  var MODE_META = {
    auto: { label: "✨ 자동", next: "brain" },
    brain: { label: "🧠 브레인", next: "pickle" },
    pickle: { label: "📋 피클", next: "auto" }
  };

  function paintModeUI() {
    var meta = MODE_META[inputMode] || MODE_META.auto;
    if (modeBtn) {
      modeBtn.dataset.mode = inputMode;
      modeBtn.textContent = meta.label;
    }
    var r = detectRoute(input ? input.value : "", inputMode);
    if (routeHint) {
      routeHint.dataset.target = r.target;
      routeHint.textContent = r.target === "pickle" ? "→ 📋 피클 업무" : "→ 🧠 브레인";
    }
    if (sendBtn) {
      sendBtn.dataset.target = r.target;
      sendBtn.textContent = r.target === "pickle" ? "지시" : "질문";
    }
  }

  if (modeBtn) {
    modeBtn.addEventListener("click", function () {
      var meta = MODE_META[inputMode] || MODE_META.auto;
      inputMode = meta.next;
      try { localStorage.setItem(BRAIN_MODE_KEY, inputMode); } catch (e) {}
      paintModeUI();
      blip(700, 0.04);
    });
  }
  if (input) {
    input.addEventListener("input", paintModeUI);
  }
  paintModeUI();

  /* 지시 하나를 화면 연출 + 실제 작업함(시트) 등록으로 보낸다 */
  function issueCommand(raw) {
    var text = String(raw || "").trim();
    if (!text) return;
    var rule = matchRule(text);
    dispatchCommand(text);
    postTask(text, rule.room, function (ok) {
      if (!ok) {
        addLive("작업함 전송 실패 · 잠시 뒤 다시 시도합니다", "warn");
        pushToast("작업함 전송 실패");
        return;
      }
      addLive("작업함에 접수됨 (처리 대기 중)", "task");
      pushSessionLog(rule.room, "작업함 접수 · 처리 대기 중", "planned");
      pushToast("작업함 접수 · 처리 대기 중");
      setTimeout(function () { loadTasks(); }, 3500);
      setTimeout(function () { loadTasks(); }, 12000);
    });
  }

  function submitText(raw) {
    var text = String(raw || "").trim();
    if (!text) return;
    var route = detectRoute(text, inputMode);
    if (route.target === "pickle") {
      issueCommand(route.cleanText);
    } else {
      askBrainDuo(route.cleanText, { mode: route.deeper ? "deeper" : "chat", round: 1 });
    }
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var v = input.value;
    if (!v.trim()) { input.focus(); return; }
    submitText(v);
    input.value = "";
    paintModeUI();
  });

  var CHIPS = [
    "요즘 HBM4 전망 어때?",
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
      var dy = y - (c.y - 10);
      if (dx < 10 && dy > -16 && dy < 10) {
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
  canvas.addEventListener("click", function (ev) {
    var p = toScene(ev);
    var h = hitTest(p.x, p.y);
    if (!h) return;
    blip(h.type === "agent" ? 700 : 560, 0.05);
    if (h.type === "agent" && (h.id === "gemini" || h.id === "groq")) {
      openPanel({ type: "brain", id: "brain" });
      pingBrainStatus();
      return;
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
    if (isMobile && data) buildMobileStatus();
    if (!isMobile) {
      panel.classList.remove("open");
      backdrop.hidden = true;
      panel.hidden = false;
    }
  }
  window.addEventListener("resize", function () { applyLayout(); });

  /* ===================== 13. 데이터 반영 · 부팅 ===================== */

  function paintData() {
    if (!data) return;
    var ag = data.agent || {};
    if (ag.state) elBadge.textContent = ag.state;
    if (ag.name) {
      document.title = "자비스 비서실 · 픽셀 오피스";
    }
    if (sel) renderPanel();
  }

  var last = nowMs();
  function frame(ts) {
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

    render(tSec, dt);
    updateMobileStatus(tSec);

    /* 패널의 상태 문구는 부드럽게 갱신 */
    var st = document.querySelector(".p-state");
    if (st && sel) {
      var chip = sel.type === "agent" ? charById(sel.id) : (function () {
        for (var j = 0; j < chars.length; j++) if (chars[j].room === sel.id) return chars[j];
        return null;
      })();
      if (chip) {
        var txt = bubbleText(chip, tSec);
        if (st.lastChild && st.lastChild.nodeType === 3) st.lastChild.nodeValue = txt;
      }
    }

    requestAnimationFrame(frame);
  }

  /* 시작 */
  function startOffice(pw) {
    hideLock();
    loadStatus(pw).then(function (d) {
      paintData();
      var boot = $("boot");
      if (boot) {
        boot.classList.add("gone");
        setTimeout(function () { if (boot.parentNode) boot.parentNode.removeChild(boot); }, 500);
      }
      addLive("자비스 · 사무실 문 열었습니다. 업무를 지시해 보세요", "agent");
      buildMobileStatus();
      loadTasks();
      pingBrainStatus();
      setInterval(function () { loadTasks(); }, TASK_POLL_MS);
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
        if (!sel && !isMobile) {
          openPanel({ type: "agent", id: "jarvis" });
        }
      }, 900);
    });
  }

  /* 잠금 화면 · 잠금 버튼 연결 */
  lockForm = $("lock-form");
  lockInput = $("lock-input");
  lockBtn = $("lock-submit");
  lockErr = $("lock-error");

  function tryUnlock() {
    if (lockBusy) return;
    var pw = (lockInput.value || "").trim();
    if (!pw) { lockMessage("비밀번호를 입력해 주세요."); lockInput.focus(); return; }
    lockBusy = true;
    lockBtn.disabled = true;
    lockBtn.textContent = "확인 중…";
    verifyPass(pw, function (ok, payload) {
      lockBusy = false;
      lockBtn.disabled = false;
      lockBtn.textContent = "잠금 해제";
      if (!ok) {
        lockMessage(payload === "network" || payload === "timeout"
          ? "서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요."
          : "비밀번호가 맞지 않습니다.");
        try { lockInput.select(); } catch (e) {}
        return;
      }
      setPass(pw);
      hideLock();
      if (!officeStarted) { officeStarted = true; startOffice(pw); }
      else loadStatus(pw).then(paintData);
    });
  }

  if (lockForm) {
    lockForm.addEventListener("submit", function (e) { e.preventDefault(); tryUnlock(); });
  }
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
    verifyPass(getPass(), function (ok, payload) {
      if (ok) { officeStarted = true; startOffice(getPass()); }
      else if (payload === "network" || payload === "timeout") showLock("서버에 연결하지 못했습니다. 비밀번호를 다시 눌러 확인해 주세요.");
      else { dropPass(); showLock("저장된 비밀번호가 만료되었습니다. 다시 입력해 주세요."); }
    });
  } else {
    showLock("");
  }

  applyLayout();
  requestAnimationFrame(frame);
  window.__office = {
    ready: true,
    chars: chars,
    map: MAP,
    dispatchCommand: dispatchCommand,
    select: openPanel,
    state: function () {
      return chars.map(function (c) {
        return { id: c.id, mode: c.mode, x: Math.round(c.x), y: Math.round(c.y), bubble: bubbleText(c, nowMs() / 1000) };
      });
    },
    findPath: findPath,
    solid: solid
  };
})();
