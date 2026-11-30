/* 자비스 비서실 — 오프라인 캐시. 새 버전은 사용자 승인 후 교체 */
var CACHE_PREFIX = "jabis-office-";
var CACHE = CACHE_PREFIX + "v52";
var ASSETS = [
  "./",
  "./index.html",
  "./styles.css?v=20261201self5",
  "./app.js?v=20261201self5",
  "./manifest.json",
  "./icon.svg",
  "./icon-180.png",
  "./icon-192.png",
  "./icon-512.png",
  "./data/status.enc.json"
];

/* 필수 자산 하나라도 캐시에 들어가지 않으면 새 워커 설치를 실패시켜 기존 워커를 유지한다. */
self.addEventListener("install", function (event) {
  event.waitUntil(caches.open(CACHE).then(function (cache) {
    return cache.addAll(ASSETS);
  }));
});

self.addEventListener("message", function (event) {
  if (event.data === "SKIP_WAITING" || (event.data && event.data.type === "SKIP_WAITING")) {
    self.skipWaiting();
  }
});

self.addEventListener("activate", function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.map(function (key) {
      if (key.indexOf(CACHE_PREFIX) === 0 && key !== CACHE) return caches.delete(key);
      return Promise.resolve(false);
    }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  /* HTMLはネットワーク優先。HTTPエラー応答で正常キャッシュを上書きしない。 */
  if (req.mode === "navigate") {
    event.respondWith(caches.open(CACHE).then(function (cache) {
      return fetch(req).then(function (res) {
        if (res && res.ok) cache.put(req, res.clone());
        return res;
      }).catch(function () {
        return cache.match(req).then(function (hit) { return hit || cache.match("./index.html"); });
      });
    }));
    return;
  }

  /* 現況データは正常応答のみ保存し、通信失敗時は同じアプリのキャッシュを使う。 */
  if (url.pathname.indexOf("/data/") !== -1) {
    event.respondWith(caches.open(CACHE).then(function (cache) {
      return fetch(req).then(function (res) {
        if (res && res.ok) cache.put(req, res.clone());
        return res;
      }).catch(function () { return cache.match(req); });
    }));
    return;
  }

  /* 静的資産はアプリ専用キャッシュで cache-first + stale-while-revalidate。 */
  event.respondWith(caches.open(CACHE).then(function (cache) {
    return cache.match(req).then(function (hit) {
      var network = fetch(req).then(function (res) {
        if (res && res.status === 200) cache.put(req, res.clone());
        return res;
      }).catch(function () { return hit; });
      return hit || network;
    });
  }));
});
