/* 대시보드 연결 (Neon Round 25 감독 적용). 네트워크 0, DOM 텍스트만 엄격 파싱. */
(function (root) {
  "use strict";
  function safe(fn) { try { return fn(); } catch (e) { return undefined; } }
  function text(id) {
    var el = document.getElementById(id);
    return el ? String(el.textContent || "").replace(/^\s+|\s+$/g, "") : "";
  }
  function parseOldestTs(txt, nowMs) {
    var m = /(\d{1,4})\s*분\s*전/.exec(txt);
    if (m) return nowMs - parseInt(m[1], 10) * 60000;
    m = /(\d{1,3})\s*시간\s*전/.exec(txt);
    if (m) return nowMs - parseInt(m[1], 10) * 3600000;
    if (/방금/.test(txt)) return nowMs;
    return undefined;
  }
  function sources(nowMs) {
    var badge = text("badge-text");
    var unread = /(?:미확인|안읽음)\s*[:：]?\s*(\d{1,5})/.exec(badge);
    return {
      bridgeOnline: /가동 중|정상|온라인/.test(badge) ? true :
        (/중단|오프라인|끊김/.test(badge) ? false : undefined),
      unreadCount: unread ? parseInt(unread[1], 10) : undefined,
      oldestTs: parseOldestTs(text("freshness-text"), nowMs)
    };
  }
  function init() {
    if (/[?&]wire=0(?:&|$)/.test(location.search)) return;
    var bannerEl = document.getElementById("conn-banner-root");
    var briefEl = document.getElementById("morning-briefing-root");
    var conn = safe(function () { return root.ConnBanner.createConnState(Date.now()); });
    function paintBanner() {
      safe(function () {
        root.ConnBanner.renderConnBanner(bannerEl, conn, { onRetry: function () {
          var b = document.getElementById("refresh-btn");
          if (b && !b.disabled) b.click();
        }});
      });
    }
    function paintBrief() {
      safe(function () {
        var now = Date.now();
        root.MorningBriefing.renderMorningBriefing(
          briefEl, root.MorningBriefing.buildMorningBriefing(sources(now), now));
      });
    }
    function setConn(type) {
      safe(function () {
        conn = root.ConnBanner.transitionConnState(conn, { type: type }, Date.now());
        paintBanner();
      });
    }
    if (!navigator.onLine) setConn("BROWSER_OFFLINE"); else paintBanner();
    paintBrief();
    window.addEventListener("offline", function () { setConn("BROWSER_OFFLINE"); });
    window.addEventListener("online", function () { setConn("BROWSER_ONLINE"); paintBrief(); });
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") paintBrief();
    });
    var timer = null;
    safe(function () {
      var obs = new MutationObserver(function () {
        clearTimeout(timer); timer = setTimeout(paintBrief, 250);
      });
      ["freshness-text", "badge-text", "dash-today"].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) obs.observe(el, { childList: true, characterData: true, subtree: true });
      });
    });
    setInterval(function () {
      if (document.visibilityState !== "hidden") paintBrief();
    }, 60000);
  }
  var api = { parseOldestTs: parseOldestTs };
  if (typeof module === "object" && module.exports) module.exports = api;
  else if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})(typeof window !== "undefined" ? window : globalThis);
