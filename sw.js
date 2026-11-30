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

/* 필수 자산 설치가 실패하면 새 캐시를 지우고 설치를 실패시켜 기존 워커를 유지한다. */
self.addEventListener("install", function (event) {
  event.waitUntil(caches.open(CACHE).then(function (cache) {
    return cache.addAll(ASSETS).catch(function (error) {
      return caches.delete(CACHE).then(function () { throw error; });
    });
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

  /* HTML은 네트워크 우선. 정상 응답만 캐시하고 네트워크 장애 때 마지막 정상본을 쓴다. */
  if (req.mode === "navigate") {
    event.respondWith(caches.open(CACHE).then(function (cache) {
      return fetch(req).then(function (res) {
        if (res && res.ok) {
          return cache.put(req, res.clone()).catch(function () {}).then(function () { return res; });
        }
        return res;
      }).catch(function () {
        return cache.match(req).then(function (hit) {
          return hit || cache.match(new URL("./index.html", self.registration.scope).toString());
        });
      });
    }));
    return;
  }

  /* 현황 암호문은 정상 응답만 캐시한다. */
  if (url.pathname.indexOf("/data/") !== -1) {
    event.respondWith(caches.open(CACHE).then(function (cache) {
      return fetch(req).then(function (res) {
        if (res && res.ok) event.waitUntil(cache.put(req, res.clone()).catch(function () {}));
        return res;
      }).catch(function () { return cache.match(req); });
    }));
    return;
  }

  /* 정적 자산은 앱 전용 캐시의 cache-first + stale-while-revalidate. */
  event.respondWith(caches.open(CACHE).then(function (cache) {
    return cache.match(req).then(function (hit) {
      var network = fetch(req).then(function (res) {
        if (res && res.status === 200) {
          return cache.put(req, res.clone()).catch(function () {}).then(function () { return res; });
        }
        return res;
      }).catch(function () { return hit; });
      return hit || network;
    });
  }));
});
