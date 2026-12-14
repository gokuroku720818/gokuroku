/* conn-banner.js - ES5 연결 상태 배너 (Neon Round 17 감독 적용) */
(function (root) {
  "use strict";
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function computeBackoffMs(attempt, opts) {
    opts = opts || {};
    var base = isNum(opts.baseMs) && opts.baseMs > 0 ? opts.baseMs : 1000;
    var max = isNum(opts.maxMs) && opts.maxMs > 0 ? opts.maxMs : 60000;
    var jitter = isNum(opts.jitterRatio) ? Math.min(1, Math.max(0, opts.jitterRatio)) : 0.3;
    var rand = typeof opts.randFn === "function" ? opts.randFn : Math.random;
    if (!isNum(attempt) || attempt <= 0) return 0;
    var capped = Math.min(max, base * Math.pow(2, Math.floor(attempt) - 1));
    var lo = capped * (1 - jitter);
    return Math.min(max, Math.round(lo + Math.min(1, Math.max(0, rand())) * (capped - lo)));
  }
  function createConnState(nowMs) {
    return { state: "ONLINE", consecutiveFailures: 0,
      lastGoodTs: isNum(nowMs) ? nowMs : null, lastErrorCode: "",
      lastLatencyMs: null, nextRetryMs: 0 };
  }
  function transitionConnState(prev, event, nowMs, opts) {
    var next = createConnState(null), k;
    for (k in prev) if (Object.prototype.hasOwnProperty.call(prev, k)) next[k] = prev[k];
    var ts = isNum(nowMs) ? nowMs : Date.now();
    if (event.type === "SUCCESS") {
      next.consecutiveFailures = 0; next.lastGoodTs = ts; next.lastErrorCode = "";
      next.lastLatencyMs = isNum(event.latencyMs) ? event.latencyMs : 0;
      next.nextRetryMs = 0;
      next.state = next.lastLatencyMs >= 2500 ? "SLOW" : "ONLINE";
    } else if (event.type === "BROWSER_OFFLINE") {
      next.state = "OFFLINE"; next.lastErrorCode = "BROWSER_OFFLINE"; next.nextRetryMs = 0;
    } else if (event.type === "BROWSER_ONLINE") {
      if (next.state === "OFFLINE") { next.state = "STALE_ERROR"; next.consecutiveFailures = 0; }
    } else if (event.type === "FAIL") {
      next.lastErrorCode = event.errorCode || (isNum(event.httpStatus) ? "HTTP_" + event.httpStatus : "NETWORK_ERROR");
      if (event.offline) { next.state = "OFFLINE"; next.nextRetryMs = 0; }
      else {
        next.consecutiveFailures += 1;
        next.nextRetryMs = computeBackoffMs(next.consecutiveFailures, opts);
        next.state = next.consecutiveFailures >= 3 ? "DOWN" : "STALE_ERROR";
      }
    } else if (event.type === "RETRY") { next.nextRetryMs = 0; }
    return next;
  }
  function getBannerText(conn) {
    switch (conn.state) {
      case "ONLINE": return "연결 정상";
      case "SLOW": return "응답 지연 — 자동 갱신 유지 중";
      case "OFFLINE": return "오프라인 상태 — 네트워크 연결을 확인하세요";
      case "STALE_ERROR": return "일시적 연결 오류 — 캐시 표시 중" +
        (conn.nextRetryMs > 0 ? " (" + Math.ceil(conn.nextRetryMs / 1000) + "초 후 재시도)" : "");
      case "DOWN": return "릴레이 서버 응답 없음 (연속 " + conn.consecutiveFailures + "회 실패)";
      default: return "연결 상태 확인 중";
    }
  }
  function renderConnBanner(container, conn, opts) {
    if (!container) return;
    var doc = container.ownerDocument || root.document;
    container.setAttribute("role", "status");
    container.setAttribute("aria-live", "polite");
    while (container.firstChild) container.removeChild(container.firstChild);
    if (conn.state === "ONLINE") return;
    var msg = doc.createElement("span");
    msg.textContent = getBannerText(conn);
    container.appendChild(msg);
    var btn = doc.createElement("button");
    btn.setAttribute("type", "button");
    btn.textContent = "다시 시도";
    if (opts && typeof opts.onRetry === "function") {
      btn.addEventListener("click", function () { opts.onRetry(conn); });
    }
    container.appendChild(btn);
  }
  var api = { computeBackoffMs: computeBackoffMs, createConnState: createConnState,
    transitionConnState: transitionConnState, getBannerText: getBannerText,
    renderConnBanner: renderConnBanner };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ConnBanner = api;
}(typeof window !== "undefined" ? window : (typeof global !== "undefined" ? global : {})));
