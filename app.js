/* =========================================================
   자비스 비서실 — 오피스 맵 & 실시간 현황판
   데이터: ./data/status.json (KST 기준)
   ========================================================= */
(function () {
  "use strict";

  var STATUS_URL = "data/status.json";
  var CACHE_KEY = "jabis-office-status-v1";
  var THEME_KEY = "jabis-office-theme";
  var DAY = 86400000;

  var ROOM_POS = {
    market: { cx: 193, cy: 214 },
    content: { cx: 527, cy: 214 },
    admin: { cx: 130, cy: 540 },
    care: { cx: 341, cy: 540 },
    lab: { cx: 571, cy: 540 }
  };
  var MAP_W = 720;
  var MAP_H = 700;

  var state = {
    data: null,
    selected: null,
    filter: "all",
    expanded: false,
    fetchedAt: null
  };

  var el = {
    clock: document.getElementById("clock"),
    clockDate: document.getElementById("clock-date"),
    agentState: document.getElementById("agent-state"),
    updatedAt: document.getElementById("updated-at"),
    notice: document.getElementById("notice"),
    statTasks: document.getElementById("stat-tasks"),
    statTasksSub: document.getElementById("stat-tasks-sub"),
    statDone: document.getElementById("stat-done"),
    statActive: document.getElementById("stat-active"),
    statActiveSub: document.getElementById("stat-active-sub"),
    statNext: document.getElementById("stat-next"),
    statNextSub: document.getElementById("stat-next-sub"),
    jarvis: document.getElementById("jarvis"),
    bubble: document.getElementById("bubble"),
    mapSay: document.getElementById("map-say-text"),
    panelBody: document.getElementById("panel-body"),
    panelEmpty: document.getElementById("panel-empty"),
    filters: document.getElementById("filters"),
    timeline: document.getElementById("timeline"),
    timelineDate: document.getElementById("timeline-date"),
    timelineFoot: document.getElementById("timeline-foot"),
    expandBtn: document.getElementById("expand-btn"),
    notes: document.getElementById("notes"),
    themeBtn: document.getElementById("theme-btn"),
    refreshBtn: document.getElementById("refresh-btn"),
    toast: document.getElementById("toast")
  };

  /* ---------------- 시간 유틸 (KST 고정) ---------------- */

  function kstParts(date) {
    var fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Seoul",
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
      hour12: false, weekday: "short"
    });
    var p = {};
    fmt.formatToParts(date).forEach(function (x) { p[x.type] = x.value; });
    var dows = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    return {
      y: +p.year, m: +p.month, d: +p.day,
      h: +p.hour % 24, mi: +p.minute, s: +p.second,
      dow: dows[p.weekday] !== undefined ? dows[p.weekday] : 0
    };
  }

  function pad(n) { return (n < 10 ? "0" : "") + n; }

  function wall(date) { // KST 벽시계를 UTC ms 처럼 다루기
    var p = kstParts(date);
    return { p: p, k: Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) };
  }

  function fromK(k) {
    var dt = new Date(k);
    return {
      y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate(),
      h: dt.getUTCHours(), mi: dt.getUTCMinutes(), dow: dt.getUTCDay()
    };
  }

  var DOW_KR = ["일", "월", "화", "수", "목", "금", "토"];

  function hhmm(str, fallback) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(str || ""));
    if (!m) return fallback || [0, 0];
    return [+m[1], +m[2]];
  }

  function nextRun(spec, nowK) {
    if (!spec || spec.type === "none") return null;
    var t, base;
    if (spec.type === "daily") {
      var hm = hhmm(spec.at, [8, 0]);
      var p = fromK(nowK);
      t = Date.UTC(p.y, p.m - 1, p.d, hm[0], hm[1], 0);
      if (t <= nowK) t += DAY;
      return t;
    }
    if (spec.type === "interval") {
      var every = Math.max(1, +spec.every || 60) * 60000;
      var a = hhmm(spec.anchor, [8, 0]);
      var q = fromK(nowK);
      base = Date.UTC(q.y, q.m - 1, q.d, a[0], a[1], 0);
      if (nowK < base) return base;
      return base + Math.ceil((nowK - base) / every) * every;
    }
    if (spec.type === "monthly") {
      var mm = hhmm(spec.at, [9, 0]);
      var r = fromK(nowK);
      t = Date.UTC(r.y, r.m - 1, +spec.day || 1, mm[0], mm[1], 0);
      if (t <= nowK) t = Date.UTC(r.y, r.m, +spec.day || 1, mm[0], mm[1], 0);
      return t;
    }
    if (spec.type === "weekly") {
      var wm = hhmm(spec.at, [9, 0]);
      var s = fromK(nowK);
      t = Date.UTC(s.y, s.m - 1, s.d, wm[0], wm[1], 0);
      var diff = ((+spec.dow || 0) - s.dow + 7) % 7;
      t += diff * DAY;
      if (t <= nowK) t += 7 * DAY;
      return t;
    }
    return null;
  }

  function labelAt(k, nowK) {
    var a = fromK(k), b = fromK(nowK);
    var dayDiff = Math.round((Date.UTC(a.y, a.m - 1, a.d) - Date.UTC(b.y, b.m - 1, b.d)) / DAY);
    var hm = pad(a.h) + ":" + pad(a.mi);
    if (dayDiff === 0) return "오늘 " + hm;
    if (dayDiff === 1) return "내일 " + hm;
    if (dayDiff === 2) return "모레 " + hm;
    if (dayDiff < 7) return a.m + "/" + a.d + "(" + DOW_KR[a.dow] + ") " + hm;
    return a.m + "/" + a.d + " " + hm;
  }

  function relAt(k, nowK) {
    var diff = Math.round((k - nowK) / 60000);
    if (diff <= 0) return "곧";
    if (diff < 60) return diff + "분 후";
    if (diff < 60 * 24) {
      var h = Math.floor(diff / 60), m = diff % 60;
      return h + "시간" + (m ? " " + m + "분" : "") + " 후";
    }
    return Math.round(diff / 1440) + "일 후";
  }

  /* ---------------- 테마 ---------------- */

  function applyTheme(mode) {
    document.documentElement.setAttribute("data-theme", mode);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", mode === "light" ? "#f5f8ff" : "#0a1020");
    try { localStorage.setItem(THEME_KEY, mode); } catch (e) {}
  }

  function initTheme() {
    var saved = null;
    try { saved = localStorage.getItem(THEME_KEY); } catch (e) {}
    if (!saved) {
      saved = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
    }
    applyTheme(saved);
  }

  /* ---------------- 시계 ---------------- */

  function tickClock() {
    var now = new Date();
    var p = kstParts(now);
    el.clock.textContent = pad(p.h) + ":" + pad(p.mi) + ":" + pad(p.s);
    el.clockDate.textContent = p.y + ". " + p.m + ". " + p.d + " (" + DOW_KR[p.dow] + ") KST";
  }

  /* ---------------- 렌더 ---------------- */

  function esc(s) {
    return String(s === undefined || s === null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function roomById(id) {
    if (!state.data) return null;
    for (var i = 0; i < state.data.rooms.length; i++) {
      if (state.data.rooms[i].id === id) return state.data.rooms[i];
    }
    return null;
  }

  function allTasks() {
    var out = [];
    (state.data ? state.data.rooms : []).forEach(function (room) {
      (room.tasks || []).forEach(function (task) { out.push({ room: room, task: task }); });
    });
    return out;
  }

  function renderMap(nowK) {
    var groups = document.querySelectorAll(".room-group");
    Array.prototype.forEach.call(groups, function (g) {
      var id = g.getAttribute("data-room");
      var room = roomById(id);
      if (!room) return;
      g.classList.remove("st-active", "st-scheduled", "st-standby");
      g.classList.add("st-" + (room.status || "standby"));
      if (state.selected === id) g.classList.add("is-selected");
      else g.classList.remove("is-selected");
      var st = g.querySelector(".room-state");
      if (st) st.textContent = room.statusLabel || "";
      g.setAttribute("aria-label", room.name + " · " + (room.statusLabel || ""));
    });
    moveJarvis(state.selected);
  }

  function moveJarvis(roomId) {
    var pos = ROOM_POS[roomId];
    if (!pos) return;
    el.jarvis.style.left = (pos.cx / MAP_W * 100).toFixed(2) + "%";
    el.jarvis.style.top = (pos.cy / MAP_H * 100).toFixed(2) + "%";
  }

  function setBubble(text) {
    if (!text) return;
    el.bubble.classList.remove("show");
    el.bubble.textContent = text;
    if (el.mapSay) el.mapSay.textContent = text;
    window.requestAnimationFrame(function () {
      window.requestAnimationFrame(function () { el.bubble.classList.add("show"); });
    });
  }

  function renderStats(nowK) {
    var tasks = allTasks().filter(function (x) { return x.task.next && x.task.next.type !== "none"; });
    var rooms = state.data ? state.data.rooms : [];
    var activeRooms = rooms.filter(function (r) { return r.status === "active"; }).length;
    var done = ((state.data && state.data.timeline) || []).filter(function (t) { return t.state === "done"; }).length;

    el.statTasks.textContent = tasks.length + "건";
    el.statTasksSub.textContent = rooms.length + "개 방 순환";
    el.statDone.textContent = done + "건";
    el.statActive.textContent = activeRooms + "개 방";
    el.statActiveSub.textContent = rooms.filter(function (r) { return r.status === "active"; })
      .map(function (r) { return r.short || r.name; }).join(" · ") || "지금은 조용해요";

    var next = null;
    tasks.forEach(function (x) {
      var k = nextRun(x.task.next, nowK);
      if (k && (!next || k < next.k)) next = { k: k, room: x.room, task: x.task };
    });
    if (next) {
      el.statNext.textContent = labelAt(next.k, nowK).replace("오늘 ", "").replace("내일 ", "내일 ");
      el.statNextSub.textContent = (next.room.short || next.room.name) + " · " + next.task.name;
    } else {
      el.statNext.textContent = "–";
      el.statNextSub.textContent = "예정된 정기 작업 없음";
    }
  }

  function renderPanel(nowK) {
    var room = roomById(state.selected);
    if (!room) {
      el.panelBody.hidden = true;
      el.panelEmpty.hidden = false;
      el.panelEmpty.querySelector("p").textContent = "방을 선택하면 자세한 업무가 보입니다.";
      return;
    }
    el.panelEmpty.hidden = true;
    el.panelBody.hidden = false;
    el.panelBody.style.setProperty("--accent", room.accent || "var(--sky)");

    var tasksHtml = (room.tasks || []).map(function (t) {
      var k = nextRun(t.next, nowK);
      var nextTag = k ? '<span class="tag tag-next">다음 ' + esc(labelAt(k, nowK).replace(/^오늘 /, "")) + " · " + esc(relAt(k, nowK)) + "</span>" : "";
      var lastTag = t.last ? '<span class="tag">' + esc(t.last) + "</span>" : "";
      return (
        '<div class="task">' +
        '<div class="task-top"><span class="task-name">' + esc(t.name) + "</span>" +
        '<span class="task-when">' + esc(t.schedule) + "</span></div>" +
        (t.detail ? '<p class="task-detail">' + esc(t.detail) + "</p>" : "") +
        ((nextTag || lastTag) ? '<div class="task-meta">' + nextTag + lastTag + "</div>" : "") +
        "</div>"
      );
    }).join("");

    var logs = (room.logs || []);
    var logsHtml = logs.map(function (l) {
      var planned = l.state === "planned";
      return (
        '<li class="log-item' + (planned ? " is-planned" : "") + '">' +
        '<span class="log-mark">' + (planned ? "⏳" : "✅") + "</span>" +
        '<span class="log-time">' + esc(l.time) + "</span>" +
        '<span class="log-text">' + esc(l.text) + "</span></li>"
      );
    }).join("") || '<li class="log-item"><span class="log-text">아직 기록이 없습니다.</span></li>';

    el.panelBody.innerHTML =
      '<div class="panel-head">' +
      '<span class="panel-icon">' + esc(room.icon) + "</span>" +
      "<div><h2>" + esc(room.name) + "</h2>" +
      '<p class="panel-sub">' + esc(room.short || "") + " · " + (room.tasks || []).length + "개 업무</p></div>" +
      '<span class="chip chip-' + esc(room.status) + '">' + esc(room.statusLabel) + "</span>" +
      "</div>" +
      '<p class="panel-now">' + esc(room.now || "") + "</p>" +
      '<div class="panel-block"><p class="section-label">업무 · 스케줄</p>' +
      '<div class="task-list">' + tasksHtml + "</div></div>" +
      '<div class="panel-block"><p class="section-label">최근 기록</p>' +
      '<ul class="log-list">' + logsHtml + "</ul></div>";
  }

  function buildTimeline(nowK) {
    var items = [];
    var todayK = (function () { var p = fromK(nowK); return Date.UTC(p.y, p.m - 1, p.d); })();
    ((state.data && state.data.timeline) || []).forEach(function (t) {
      var hm = hhmm(t.time, [0, 0]);
      var k = todayK + hm[0] * 3600000 + hm[1] * 60000;
      items.push({ k: k, room: t.room, text: t.text, state: t.state || "done", fixed: true, time: t.time });
    });
    allTasks().forEach(function (x) {
      var k = nextRun(x.task.next, nowK);
      if (!k) return;
      var a = fromK(k), b = fromK(nowK);
      if (a.y !== b.y || a.m !== b.m || a.d !== b.d) return; // 오늘 남은 일정만
      items.push({
        k: k, room: x.room.id, text: x.task.name, state: "planned",
        fixed: false, rel: relAt(k, nowK)
      });
    });
    items.sort(function (a, b) { return a.k - b.k; });
    // 같은 방의 중복 예정 항목은 가장 가까운 하나만 남긴다
    var seen = {};
    return items.filter(function (it) {
      if (it.state !== "planned") return true;
      var key = it.room + "|" + it.text;
      if (seen[key]) return false;
      seen[key] = true;
      return true;
    });
  }

  function renderFilters() {
    var rooms = (state.data && state.data.rooms) || [];
    var html = '<button class="chip" type="button" data-filter="all" aria-pressed="' +
      (state.filter === "all") + '">전체</button>';
    rooms.forEach(function (r) {
      html += '<button class="chip" type="button" data-filter="' + esc(r.id) + '" aria-pressed="' +
        (state.filter === r.id) + '">' + esc(r.icon + " " + (r.short || r.name)) + "</button>";
    });
    el.filters.innerHTML = html;
  }

  function renderTimeline(nowK) {
    if (!state.data) {
      el.timeline.innerHTML = '<li class="tl-empty">현황을 불러오는 중입니다…</li>';
      return;
    }
    var items = buildTimeline(nowK).filter(function (it) {
      return state.filter === "all" || it.room === state.filter;
    });
    var limit = state.expanded ? items.length : 6;
    var shown = items.slice(0, limit);

    if (!shown.length) {
      el.timeline.innerHTML = '<li class="tl-empty">아직 기록이 없습니다.</li>';
    } else {
      el.timeline.innerHTML = shown.map(function (it) {
        var room = roomById(it.room) || { name: it.room, accent: "#7cc9ff" };
        var timeTxt = it.fixed ? esc(it.time) : esc(labelAt(it.k, nowK));
        var kind = it.state === "planned"
          ? (it.rel ? it.rel + " 예정" : "예정")
          : "완료";
        return (
          '<li class="tl-item state-' + esc(it.state) + '" style="--accent:' + esc(room.accent || "#7cc9ff") + '">' +
          '<span class="tl-time">' + timeTxt + "</span>" +
          '<span class="tl-mark">' + (it.state === "planned" ? "⏳" : "✓") + "</span>" +
          '<div class="tl-body"><p class="tl-text">' + esc(it.text) + "</p>" +
          '<div class="tl-meta"><span class="tl-room">' + esc(room.name) + "</span>" +
          '<span class="tl-kind">' + esc(kind) + "</span></div></div></li>"
        );
      }).join("");
    }

    if (items.length > 6 && !state.expanded) {
      el.timelineFoot.hidden = false;
      el.timelineFoot.textContent = "외 " + (items.length - 6) + "건 더 있습니다";
    } else {
      el.timelineFoot.hidden = true;
    }
    el.expandBtn.setAttribute("aria-expanded", String(state.expanded));
    el.expandBtn.textContent = state.expanded ? "접기" : "전체 보기";
    el.timelineDate.textContent = state.data.date || "";
  }

  function renderNotes() {
    var notes = (state.data && state.data.notes) || [];
    if (!notes.length) return;
    el.notes.innerHTML = notes.map(function (n) { return "<li>" + esc(n) + "</li>"; }).join("");
  }

  function renderAll() {
    if (!state.data) return;
    var now = new Date();
    var nowK = wall(now).k;
    renderMap(nowK);
    renderStats(nowK);
    renderPanel(nowK);
    renderFilters();
    renderTimeline(nowK);
    renderNotes();
    el.agentState.textContent = (state.data.agent && state.data.agent.state) || "가동 중";
  }

  function selectRoom(id) {
    if (state.selected === id) return;
    state.selected = id;
    var room = roomById(id);
    var nowK = wall(new Date()).k;
    renderMap(nowK);
    renderPanel(nowK);
    if (room) setBubble(room.bubble || room.now || room.name);
    el.jarvis.classList.add("is-moving");
    window.setTimeout(function () { el.jarvis.classList.remove("is-moving"); }, 900);

    if (window.innerWidth <= 960 && room) {
      window.setTimeout(function () {
        var top = el.panelBody.getBoundingClientRect().top + window.scrollY - 72;
        window.scrollTo({ top: top, behavior: "smooth" });
      }, 260);
    }
  }

  /* ---------------- 데이터 ---------------- */

  function showNotice(text) {
    if (!text) { el.notice.hidden = true; return; }
    el.notice.hidden = false;
    el.notice.textContent = text;
  }

  function setUpdated(iso) {
    var d = iso ? new Date(iso) : new Date();
    if (isNaN(d.getTime())) d = new Date();
    var p = kstParts(d);
    el.updatedAt.textContent = pad(p.h) + ":" + pad(p.mi);
  }

  function pickInitialRoom() {
    if (state.selected) return;
    var rooms = (state.data && state.data.rooms) || [];
    if (!rooms.length) return;
    var active = rooms.filter(function (r) { return r.status === "active"; })[0];
    state.selected = (active || rooms[0]).id;
  }

  function loadStatus(bust) {
    var url = STATUS_URL + (bust ? "?t=" + Date.now() : "");
    return fetch(url, { cache: bust ? "no-store" : "default" })
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function (data) {
        state.data = data;
        state.fetchedAt = Date.now();
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch (e) {}
        showNotice("");
        setUpdated(data.generatedAt);
        pickInitialRoom();
        renderAll();
        var room = roomById(state.selected);
        if (room) setBubble(room.bubble || room.now);
        return true;
      })
      .catch(function (err) {
        var cached = null;
        try { cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "null"); } catch (e) {}
        if (cached && cached.rooms) {
          state.data = cached;
          setUpdated(cached.generatedAt);
          pickInitialRoom();
          renderAll();
          showNotice("실시간 데이터를 새로 받지 못해 마지막으로 받은 상태를 보여드립니다. (새로고침을 다시 눌러 주세요)");
        } else {
          showNotice("현황 데이터를 불러오지 못했습니다. 네트워크를 확인한 뒤 새로고침을 눌러 주세요.");
          el.panelEmpty.querySelector("p").textContent = "현황 데이터를 불러오지 못했습니다.";
        }
        return false;
      });
  }

  /* ---------------- 이벤트 ---------------- */

  document.querySelectorAll(".room-group").forEach(function (g) {
    var id = g.getAttribute("data-room");
    g.addEventListener("click", function () { selectRoom(id); });
    g.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " " || e.key === "Spacebar") {
        e.preventDefault();
        selectRoom(id);
      }
    });
    g.addEventListener("mouseenter", function () {
      if (!state.data) return;
      var room = roomById(id);
      if (room) setBubble(room.bubble || room.now || room.name);
    });
    g.addEventListener("mouseleave", function () {
      if (!state.data) return;
      var room = roomById(state.selected);
      if (room) setBubble(room.bubble || room.now || room.name);
    });
  });

  el.filters.addEventListener("click", function (e) {
    var btn = e.target.closest("button[data-filter]");
    if (!btn) return;
    state.filter = btn.getAttribute("data-filter");
    renderFilters();
    renderTimeline(wall(new Date()).k);
  });

  el.expandBtn.addEventListener("click", function () {
    state.expanded = !state.expanded;
    renderTimeline(wall(new Date()).k);
  });

  el.themeBtn.addEventListener("click", function () {
    var next = document.documentElement.getAttribute("data-theme") === "light" ? "dark" : "light";
    applyTheme(next);
    toast(next === "light" ? "라이트 모드" : "다크 모드");
  });

  var refreshing = false;
  el.refreshBtn.addEventListener("click", function () {
    if (refreshing) return;
    refreshing = true;
    el.refreshBtn.classList.add("is-spinning");
    loadStatus(true).then(function (ok) {
      el.refreshBtn.classList.remove("is-spinning");
      refreshing = false;
      toast(ok ? "현황을 새로 받았습니다" : "새로 받지 못했어요 · 잠시 뒤 다시 시도");
    });
  });

  var toastTimer = null;
  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add("show");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () { el.toast.classList.remove("show"); }, 2200);
  }

  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState !== "visible") return;
    if (!state.fetchedAt || Date.now() - state.fetchedAt > 120000) loadStatus(true);
    else renderTimeline(wall(new Date()).k);
  });

  /* ---------------- 시작 ---------------- */

  initTheme();
  tickClock();
  window.setInterval(tickClock, 1000);
  window.setInterval(function () {
    if (state.data) renderTimeline(wall(new Date()).k);
  }, 60000);
  window.setInterval(function () { loadStatus(true); }, 300000);

  loadStatus(false);

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("sw.js").catch(function () {});
    });
  }
})();
