/* expiry-board.js - ES5 약국 유효기한 보드 코어 (Neon Round 14 감독 적용, PII 없음) */
(function (root) {
  "use strict";
  var DAY = 86400000, KST = 9 * 3600000;
  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function parseYmd(s) {
    if (typeof s !== "string") return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.replace(/^\s+|\s+$/g, ""));
    if (!m) return null;
    var ms = Date.UTC(+m[1], +m[2] - 1, +m[3]);
    var d = new Date(ms);
    if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return null;
    return Math.floor(ms / DAY);
  }
  function expiryDaysLeft(item, nowMs) {
    if (!isObj(item) || !isNum(nowMs)) return null;
    var exp = parseYmd(item.expiryDate);
    return exp === null ? null : exp - Math.floor((nowMs + KST) / DAY);
  }
  function classifyExpiryTier(daysLeft, returnWindowDays) {
    if (!isNum(daysLeft)) return "invalid";
    var rwd = isNum(returnWindowDays) && returnWindowDays > 0 ? Math.floor(returnWindowDays) : 180;
    if (daysLeft < 0) return "expired";
    if (daysLeft <= 30) return "dispense_warn";
    if (daysLeft <= Math.floor(rwd / 2)) return "return_urgent";
    if (daysLeft <= rwd) return "notice";
    return "ok";
  }
  function emptyStore() { return { schemaVer: 1, items: {}, tombstones: {}, rev: 0, dirty: {} }; }
  function normalize(raw) {
    var s = emptyStore(), k, i, keys;
    if (!isObj(raw)) return s;
    if (isNum(raw.rev) && raw.rev >= 0) s.rev = Math.floor(raw.rev);
    if (isObj(raw.items)) { keys = Object.keys(raw.items);
      for (i = 0; i < keys.length; i += 1) { k = keys[i];
        if (isObj(raw.items[k]) && isNum(raw.items[k].updatedAt)) s.items[k] = raw.items[k]; } }
    if (isObj(raw.tombstones)) { keys = Object.keys(raw.tombstones);
      for (i = 0; i < keys.length; i += 1) { k = keys[i];
        if (isObj(raw.tombstones[k]) && isNum(raw.tombstones[k].deletedAt)) s.tombstones[k] = raw.tombstones[k]; } }
    if (isObj(raw.dirty)) { keys = Object.keys(raw.dirty);
      for (i = 0; i < keys.length; i += 1) if (raw.dirty[keys[i]]) s.dirty[keys[i]] = true; }
    return s;
  }
  function loadExpiryStore(storage, key) {
    key = key || "gokuroku_pharmacy_expiry_v1";
    try {
      var raw = storage.getItem(key);
      if (!raw) return emptyStore();
      var parsed = JSON.parse(raw);
      if (!isObj(parsed) || parsed.schemaVer !== 1) throw new Error("schema");
      return normalize(parsed);
    } catch (e) {
      try { storage.setItem(key + ":corrupt_backup", String(storage.getItem(key) || "").slice(0, 32768)); } catch (e2) {}
      return emptyStore();
    }
  }
  function saveExpiryStore(store, storage, key) {
    key = key || "gokuroku_pharmacy_expiry_v1";
    try { storage.setItem(key, JSON.stringify(normalize(store))); return { ok: true }; }
    catch (e) { return { ok: false, error: e.message }; }
  }
  function pick(a, b, field) {
    if (!a) return b ? { rec: b, src: "remote" } : { rec: null, src: "none" };
    if (!b) return { rec: a, src: "local" };
    if (a[field] !== b[field]) return a[field] > b[field] ? { rec: a, src: "local" } : { rec: b, src: "remote" };
    var da = a.deviceId || "", db = b.deviceId || "";
    if (da !== db) return da > db ? { rec: a, src: "local" } : { rec: b, src: "remote" };
    return { rec: b, src: "equal" };
  }
  function mergeExpiryItems(local, remote) {
    var loc = normalize(local), rem = normalize(remote), out = emptyStore();
    var ids = {}, k;
    [loc.items, rem.items, loc.tombstones, rem.tombstones].forEach(function (o) {
      Object.keys(o).forEach(function (id) { ids[id] = true; });
    });
    out.rev = Math.max(loc.rev, rem.rev);
    Object.keys(ids).forEach(function (id) {
      var item = pick(loc.items[id], rem.items[id], "updatedAt");
      var tomb = pick(loc.tombstones[id], rem.tombstones[id], "deletedAt");
      var src;
      if (tomb.rec && (!item.rec || tomb.rec.deletedAt >= item.rec.updatedAt)) {
        out.tombstones[id] = tomb.rec; src = tomb.src;
      } else if (item.rec) { out.items[id] = item.rec; src = item.src; }
      else return;
      if (loc.dirty[id] && src === "local") out.dirty[id] = true;
    });
    return out;
  }
  var api = { expiryDaysLeft: expiryDaysLeft, classifyExpiryTier: classifyExpiryTier,
    loadExpiryStore: loadExpiryStore, saveExpiryStore: saveExpiryStore, mergeExpiryItems: mergeExpiryItems };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ExpiryBoard = api;
}(typeof window !== "undefined" ? window : (typeof global !== "undefined" ? global : {})));
