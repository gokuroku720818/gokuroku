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

/* 설치는 원자적으로 취급한다. 필수 파일 하나라도 캐시에 들어가지 않으면
   새 워커 설치를 실패시켜 기존 정상 워커를 유지한다. */
self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll(ASSETS);
    })
  );
});

self.addEventListener("message", function (event) {
  if (event.data === "SKIP_WAITING" || (event.data && event.data.type === "SKIP_WAITING")) {
    self.skipWaiting();
  }
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        /* 이 앱의 캐시만 정리한다. 같은 origin의 다른 앱 캐시는 건드리지 않는다. */
        if (key.indexOf(CACHE_PREFIX) === 0 && key !== CACHE) return caches.delete(key);
        return Promise.resolve(false);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  /* HTML은 네트워크 우선. HTTP 오류 응답은 정상 캐시를 덮어쓰지 않는다. */
  if (req.mode === "navigate") {
    event.respondWith(
      caches.open(CACHE).then(function (cache) {
        return fetch(req).then(function (res) {
          if (res && res.ok) {
            var copy = res.clone();
            cache.put(req, copy);
          }
          return res;
        }).catch(function () {
          return cache.match(req).then(function (hit) {
            return hit || cache.match("./index.html");
          });
        });
      })
    );
    return;
  }

  /* 현황 암호문도 정상 응답만 캐시한다. 네트워크 장애 시 마지막 정상본 사용. */
  if (url.pathname.indexOf("/data/") !== -1) {
    event.respondWith(
      caches.open(CACHE).then(function (cache) {
        return fetch(req).then(function (res) {
          if (res && res.ok) {
            var copy = res.clone();
            cache.put(req, copy);
          }
          return res;
        }).catch(function () { return cache.match(req); });
      })
    );
    return;
  }

  /* 정적 자산은 cache-first + stale-while-revalidate. */
  event.respondWith(
    caches.match(req).then(function (hit) {
      var network = fetch(req).then(function (res) {
        if (res && res.status === 200) {
          var copy = res.clone();
          caches.open(CACHE).then(function (cache) { cache.put(req, copy); });
        }
        return res;
      }).catch(function () { return hit; });
      return hit || network;
    })
  );
});
