/* 자비스 비서실 — 픽셀 오피스 · 오프라인에서도 열리도록 하는 서비스 워커 */
var CACHE = "jabis-office-v50";
var ASSETS = [
  "./",
  "./index.html",
  "./styles.css?v=20261201self4",
  "./app.js?v=20261201self4",
  "./manifest.json",
  "./icon.svg",
  "./icon-180.png",
  "./icon-192.png",
  "./icon-512.png",
  "./data/status.enc.json"
];

/* 새 서비스 워커는 스스로 활성화하지 않는다.
   화면이 "새 버전이 준비됐어요" 배너에서 사용자가 새로고침을 누를 때만 넘어간다. */
self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll(ASSETS).catch(function () { /* 일부 실패해도 설치는 계속 */ });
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
      return Promise.all(keys.map(function (k) {
        if (k !== CACHE) return caches.delete(k);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 문서(HTML)는 항상 새 것을 먼저 — 캐시에 갇힌 옛 화면을 보여 주지 않는다
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); });
        return res;
      }).catch(function () {
        return caches.match(req).then(function (hit) {
          return hit || caches.match("./index.html");
        });
      })
    );
    return;
  }

  // 현황 데이터는 항상 새 것을 먼저, 실패하면 캐시
  if (url.pathname.indexOf("/data/") !== -1) {
    event.respondWith(
      fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); });
        return res;
      }).catch(function () { return caches.match(req); })
    );
    return;
  }

  // 나머지는 캐시를 먼저 보여 주고, 뒤에서 새 파일로 조용히 갱신 (stale-while-revalidate)
  event.respondWith(
    caches.match(req).then(function (hit) {
      var network = fetch(req).then(function (res) {
        if (res && res.status === 200) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      }).catch(function () {
        if (req.mode === "navigate") return caches.match("./index.html");
        return hit;
      });
      return hit || network;
    })
  );
});
