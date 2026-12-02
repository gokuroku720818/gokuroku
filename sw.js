/* 피클 비서실 · Pickle Office — 오프라인 캐시. 새 버전은 사용자 승인 후 교체 */
var CACHE_PREFIX = "jabis-office-";
var CACHE = CACHE_PREFIX + "v114";
var ASSETS = [
  "./",
  "./index.html",
  "./styles.css?v=20261203gc15",
  "./app.js?v=20261203gc15",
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

/* 현황 데이터 요청의 캐시 키 — 타임스탬프 쿼리를 뺀 경로만 쓴다. */
function dataKey(req) {
  var key = new URL(req.url);
  key.search = "";
  return key.toString();
}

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

  /* 현황 암호문은 쿼리(?t=)를 뺀 경로 키로 저장한다.
     새로고침마다 쿼리가 달라도 같은 항목을 덮어써 캐시가 늘지 않고,
     네트워크가 끊겼을 때 설치 시점에 받아 둔 마지막 암호문으로 폴백한다.
     쿼리를 지우는 규칙은 현황 파일에만 적용하고, 그 밖의 /data/ 자원은 일반 캐시 규칙을 따른다. */
  if (url.pathname.endsWith("/data/status.enc.json")) {
    event.respondWith(caches.open(CACHE).then(function (cache) {
      var key = dataKey(req);

      /* Cache API 응답은 매번 새 Response로 반환하고, 내부 표식은 폴백 응답에만 붙인다. */
      function cachedOrUnavailable(networkResponse) {
        return cache.match(key).then(function (hit) {
          if (hit) {
            var headers = new Headers(hit.headers);
            headers.set("x-office-cache", "hit");
            return new Response(hit.body, {
              status: hit.status, statusText: hit.statusText, headers: headers
            });
          }
          /* respondWith는 undefined가 아니라 유효한 Response를 받아야 한다. */
          return networkResponse || new Response("", {
            status: 503,
            statusText: "Service Unavailable",
            headers: { "Cache-Control": "no-store", "x-office-cache": "miss" }
          });
        });
      }

      return fetch(req.url, { cache: "no-store" }).then(function (res) {
        /* 네트워크가 5xx/4xx를 반환해도 마지막 정상 암호문을 우선 표시한다. */
        if (!res || !res.ok) return cachedOrUnavailable(res);
        return cache.put(key, res.clone()).catch(function () {}).then(function () { return res; });
      }).catch(function () {
        return cachedOrUnavailable(null);
      });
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
