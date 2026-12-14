/* prize-burn-kit.js - ES5 경품 D-day/Render 소진/스파크라인 (Neon Round 18 감독 적용) */
(function (root) {
  "use strict";
  var DAY = 86400000, KST = 9 * 3600000;
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function parseYmd(s) {
    if (typeof s !== "string") return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return null;
    var ms = Date.UTC(+m[1], +m[2] - 1, +m[3]);
    var d = new Date(ms);
    if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return null;
    return Math.floor(ms / DAY);
  }
  function prizeDaysLeft(item, nowMs) {
    if (!item || !isNum(nowMs)) return null;
    var due = parseYmd(item.deadlineDate || item.dueDate || item.endDate || "");
    return due === null ? null : due - Math.floor((nowMs + KST) / DAY);
  }
  function prizeSortKey(item, nowMs) {
    var days = prizeDaysLeft(item, nowMs);
    var bucket = days === null ? 5 : days < 0 ? 4 : days === 0 ? 0 : days <= 3 ? 1 : days <= 7 ? 2 : 3;
    return { bucket: bucket, daysLeft: days, subOrder: days === null ? 999999 : Math.abs(days) };
  }
  function sortPrizes(items, nowMs) {
    return (items || []).slice(0).sort(function (a, b) {
      var ka = prizeSortKey(a, nowMs), kb = prizeSortKey(b, nowMs);
      return ka.bucket - kb.bucket || ka.subOrder - kb.subOrder;
    });
  }
  function prizeBadgeText(item, nowMs) {
    var d = prizeDaysLeft(item, nowMs);
    if (d === null) return "기한 미확인";
    if (d === 0) return "오늘 마감 (D-Day)";
    if (d > 0) return "D-" + d + (d <= 3 ? " (임박)" : "");
    return "마감 (D+" + Math.abs(d) + ")";
  }
  function renderBurnPill(monthMb, dayOfMonth, daysInMonth) {
    if (!isNum(monthMb) || monthMb < 0 || !isNum(dayOfMonth) || dayOfMonth < 1 ||
        !isNum(daysInMonth) || daysInMonth < 28 || daysInMonth > 31 || dayOfMonth > daysInMonth) {
      return { level: "unknown", text: "트래픽 데이터 없음", projectedMb: null };
    }
    var projected = Math.round(monthMb * daysInMonth / dayOfMonth);
    var pct = Math.round(projected / 5000 * 100);
    var level = pct >= 85 ? "urgent" : pct >= 70 ? "warn" : "ok";
    return { level: level, projectedMb: projected,
      text: "예상 " + projected + "MB / 5000MB (" + pct + "%)" };
  }
  function buildSparklinePath(values, width, height) {
    width = width || 120; height = height || 32;
    var clean = (values || []).filter(isNum);
    if (!clean.length) return "";
    var min = Math.min.apply(null, clean), max = Math.max.apply(null, clean);
    var span = max - min;
    return clean.map(function (v, i) {
      var x = clean.length === 1 ? width / 2 : i * width / (clean.length - 1);
      var y = span === 0 ? height / 2 : height - (v - min) / span * height;
      return (i === 0 ? "M" : "L") + Math.round(x * 100) / 100 + "," + Math.round(y * 100) / 100;
    }).join(" ");
  }
  function transitionClaimState(state, event) {
    var table = { entered: { MARK_WON: "won", EXPIRE: "expired" },
                  won: { MARK_CLAIMED: "claimed", EXPIRE: "expired" },
                  claimed: {}, expired: {} };
    var next = (table[state] || {})[event];
    return next ? { ok: true, nextState: next } : { ok: false, nextState: state };
  }
  var api = { prizeDaysLeft: prizeDaysLeft, prizeSortKey: prizeSortKey, sortPrizes: sortPrizes,
    prizeBadgeText: prizeBadgeText, renderBurnPill: renderBurnPill,
    buildSparklinePath: buildSparklinePath, transitionClaimState: transitionClaimState };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.PrizeBurnKit = api;
}(typeof window !== "undefined" ? window : (typeof global !== "undefined" ? global : {})));
