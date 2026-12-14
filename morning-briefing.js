/* morning-briefing.js - ES5 모닝 브리핑 카드 (Neon Round 13 감독 적용, 신규 네트워크 0) */
(function (root) {
  "use strict";
  var STALE_MS = 6 * 60 * 60 * 1000;
  var WARN_MB = 3500, URGENT_MB = 4250, LIMIT_MB = 5000;
  var MISSING = "데이터 없음 (캐시 대기)";
  var pending = [];
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function slot(id, label, text, state) { return { id: id, label: label, text: text, state: state }; }
  function buildMorningBriefing(sources, nowMs) {
    var src = sources && typeof sources === "object" ? sources : {};
    var slots = [], urgent = 0, allClear = true, i;
    if (typeof src.bridgeOnline === "boolean") {
      slots.push(src.bridgeOnline ? slot("bridge", "카카오 브릿지", "온라인", "ok")
        : slot("bridge", "카카오 브릿지", "오프라인 (단말 확인 필요)", "urgent"));
    } else slots.push(slot("bridge", "카카오 브릿지", MISSING, "missing"));
    if (isNum(src.unreadCount) && src.unreadCount >= 0) {
      slots.push(slot("unread", "미확인 채팅", src.unreadCount + "건", src.unreadCount ? "warn" : "ok"));
    } else slots.push(slot("unread", "미확인 채팅", MISSING, "missing"));
    if (typeof src.topDealTitle === "string" && src.topDealTitle.replace(/^\s+|\s+$/g, "")) {
      var t = src.topDealTitle.replace(/^\s+|\s+$/g, "");
      slots.push(slot("deal", "상위 핫딜", t.length > 80 ? t.slice(0, 77) + "..." : t, "ok"));
    } else slots.push(slot("deal", "상위 핫딜", MISSING, "missing"));
    if (isNum(src.ssalmeokDueToday) && src.ssalmeokDueToday >= 0) {
      slots.push(slot("ssalmeok", "오늘 마감 경품",
        src.ssalmeokDueToday ? src.ssalmeokDueToday + "건 마감 임박" : "0건",
        src.ssalmeokDueToday ? "urgent" : "ok"));
    } else slots.push(slot("ssalmeok", "오늘 마감 경품", MISSING, "missing"));
    if (isNum(src.renderMonthMb) && src.renderMonthMb >= 0) {
      var st = src.renderMonthMb >= URGENT_MB ? "urgent" : src.renderMonthMb >= WARN_MB ? "warn" : "ok";
      slots.push(slot("render", "Render 월간 트래픽", src.renderMonthMb + "MB / " + LIMIT_MB + "MB", st));
    } else slots.push(slot("render", "Render 월간 트래픽", MISSING, "missing"));
    if (isNum(src.oldestTs) && isNum(nowMs)) {
      var age = Math.max(0, nowMs - src.oldestTs);
      if (age > STALE_MS) slots.push(slot("freshness", "캐시 갱신 상태",
        "오래된 캐시 (" + Math.floor(age / 3600000) + "시간 전)", "stale"));
      else slots.push(slot("freshness", "캐시 갱신 상태",
        "정상 (" + Math.floor(age / 60000) + "분 전)", "ok"));
    } else slots.push(slot("freshness", "캐시 갱신 상태", MISSING, "missing"));
    for (i = 0; i < slots.length; i += 1) {
      if (slots[i].state === "urgent") urgent += 1;
      if (slots[i].state !== "ok") allClear = false;
    }
    return { slots: slots, urgentTotal: urgent, allClear: allClear };
  }
  function paint(container, briefing) {
    var doc = container.ownerDocument || root.document;
    if (!doc) return;
    while (container.firstChild) container.removeChild(container.firstChild);
    var section = doc.createElement("section");
    section.className = "mb-card";
    section.setAttribute("aria-label", "모닝 브리핑");
    var title = doc.createElement("h2");
    title.textContent = "모닝 브리핑";
    section.appendChild(title);
    var badge = doc.createElement("span");
    badge.className = "mb-badge";
    badge.textContent = briefing.allClear ? "전체 정상"
      : briefing.urgentTotal > 0 ? "긴급 " + briefing.urgentTotal + "건" : "확인 필요";
    section.appendChild(badge);
    var list = doc.createElement("ul");
    var i, item, label, text;
    for (i = 0; i < briefing.slots.length; i += 1) {
      item = doc.createElement("li");
      item.className = "mb-slot mb-state-" + briefing.slots[i].state;
      label = doc.createElement("span");
      label.textContent = briefing.slots[i].label;
      text = doc.createElement("span");
      text.textContent = briefing.slots[i].text;
      item.appendChild(label);
      item.appendChild(text);
      list.appendChild(item);
    }
    section.appendChild(list);
    container.appendChild(section);
  }
  function renderMorningBriefing(container, briefing) {
    if (!container) return;
    var i;
    for (i = 0; i < pending.length; i += 1) {
      if (pending[i].container === container) { pending[i].briefing = briefing; return; }
    }
    var entry = { container: container, briefing: briefing };
    pending.push(entry);
    var raf = typeof root.requestAnimationFrame === "function"
      ? root.requestAnimationFrame : function (cb) { return setTimeout(cb, 16); };
    raf(function () {
      var idx = pending.indexOf(entry);
      if (idx !== -1) pending.splice(idx, 1);
      paint(container, entry.briefing);
    });
  }
  var api = { buildMorningBriefing: buildMorningBriefing, renderMorningBriefing: renderMorningBriefing };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MorningBriefing = api;
}(typeof window !== "undefined" ? window : (typeof global !== "undefined" ? global : {})));
