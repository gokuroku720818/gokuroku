/* 장보기 워치리스트 (Neon Round 24 감독 적용, 미연결). */
(function (root) {
  "use strict";
  var CAP = 12;
  function median(nums) {
    if (!nums.length) return null;
    var s = nums.slice().sort(function (a, b) { return a - b; });
    var m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  function detectDrop(item, current) {
    var prices = (item.history || []).map(function (h) { return h.price; });
    if (prices.length < 3 || !(current > 0)) return false;
    var med = median(prices);
    return (med - current) * 100 >= med * 10;
  }
  function record(item, price, t) {
    item.history = (item.history || []).concat([{ t: t || Date.now(), price: price }]).slice(-CAP);
    return item;
  }
  function load(storage, key) {
    try {
      var raw = storage.getItem(key);
      if (!raw) return { schemaVer: 1, items: {} };
      var parsed = JSON.parse(raw);
      if (!parsed || parsed.schemaVer !== 1 || typeof parsed.items !== "object") throw new Error("schema");
      return parsed;
    } catch (e) {
      try { storage.setItem(key + ":corrupt_backup", String(storage.getItem(key)).slice(0, 32768)); } catch (e2) {}
      return { schemaVer: 1, items: {} };
    }
  }
  var api = { median: median, detectDrop: detectDrop, record: record, load: load, CAP: CAP };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.GroceryWatchlist = api;
})(typeof window !== "undefined" ? window : globalThis);
