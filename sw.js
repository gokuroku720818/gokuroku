/* 피클 비서실 · Pickle Office — 오프라인 캐시. 새 버전은 사용자 승인 후 교체 */
var CACHE_PREFIX = "jabis-office-";
var CACHE = CACHE_PREFIX + "v298";
/* 설치를 **실패시켜야 하는** 뼈대 자산 — 이 중 하나라도 404 면 새 워커는 화면을 그릴 수 없다. */
var ASSETS = [
  "./",
  "./index.html",
  "./styles.css?v=20261215gc198",
  "./app.js?v=20261215gc198",
  "./contract-generated.js?v=20261215gc198",
  "./agent-chat.js?v=20261215gc198",
  "./agent-chat.css?v=20261215gc198",
  "./morning-briefing.js?v=20261215gc198",
  "./conn-banner.js?v=20261215gc198",
  "./dashboard-wire.js?v=20261215gc198",
  "./manifest.json",
  "./icon.svg",
  "./icon-180.png",
  "./icon-192.png",
  "./icon-512.png"
];
/* Round 84 — 있으면 좋지만 **없어도 화면은 뜨는** 자산. 예전에는 이 둘이 필수 목록에 있어,
   상태 파일 하나가 빠지거나 이름이 바뀐 배포에서 install 이 통째로 실패했다. install 실패는
   "새 워커 없음"이고, 그러면 update 배너도 영원히 뜨지 않는다 — 사용자는 옛 화면에 갇힌다.
   둘 다 런타임 fetch(아바타는 캐시 우선·네트워크 갱신, 현황은 네트워크 우선·캐시 폴백)가
   다시 채우므로, 첫 설치에서 못 받아도 손실이 없다. */
var OPTIONAL_ASSETS = [
  "./assets/jarvis-avatar.jpg",
  "./data/status.enc.json",
  "./icon-maskable-512.png"
];

/* 필수 자산 설치가 실패하면 새 캐시를 지우고 설치를 실패시켜 기존 워커를 유지한다.
   선택 자산은 하나씩 받아 실패를 삼킨다(전체 install 을 막지 않는다). */
self.addEventListener("install", function (event) {
  event.waitUntil(caches.open(CACHE).then(function (cache) {
    var assetRequests = ASSETS.map(function (url) {
      return new Request(url, { cache: "reload" });
    });
    return cache.addAll(assetRequests)
      .then(function () {
        return Promise.all(OPTIONAL_ASSETS.map(function (url) {
          return fetch(url, { cache: "reload" }).then(function (res) {
            if (res && res.ok) return cache.put(url, res.clone()).catch(function () { return null; });
            return null;
          }).catch(function () { return null; });
        }));
      })
      .catch(function (error) {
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
      var mine = key.indexOf(CACHE_PREFIX) === 0 && key !== CACHE;
      if (!mine) return Promise.resolve(false);
      /* 한 캐시를 못 지워도 나머지 정리와 claim 은 계속한다(activate 가 통째로 실패하면
         새 워커가 화면을 제어하지 못한 채 옛 워커만 남는다). */
      return caches.delete(key).catch(function () { return false; });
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

  /* 카톡 브릿지 서버 선택 파일(`kakao-server.json`)은 **캐시하지 않는다** — 무조건 network-only.
     이 파일의 `active`(main=us·sub)가 바뀌면 화면의 카톡 프록시와 공기폰 메신저봇R 이 함께 새
     서버로 옮겨가야 한다. 아래 정적 자산 규칙(cache-first)에 맡기면 한 번 받은 값이 캐시에 남아
     전환(epoch) 뒤에도 화면이 옛 서버를 붙잡는다 — 그것이 이중화의 구멍이었다.
     쿼리(`?t=`)가 붙은 요청도 같은 파일로 보고, 실패하면 캐시 대신 5xx 를 돌려준다(화면 쪽
     리졸버가 마지막 확인값·기본값으로 안전하게 물러선다). */
  if (/(^|\/)kakao-server\.json$/.test(url.pathname)) {
    event.respondWith(fetch(req, { cache: "no-store" }).catch(function () {
      return new Response(JSON.stringify({ ok: false, error: "kakao_server_config_unavailable" }), {
        status: 503,
        statusText: "Service Unavailable",
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "x-office-cache": "bypass" }
      });
    }));
    return;
  }

  /* HTML 은 네트워크 우선. 정상 응답만 캐시하고 5xx·오프라인에는 마지막 정상본을 쓴다.
     주소에 붙는 쿼리(?v=·?pw=)는 캐시 키에서 뺀다 — 같은 index.html 이 이름만 달리해 여러
     벌 쌓이지 않고, 주소에 실린 값이 캐시 키로 남지 않으며, 오프라인 폴백이 늘 최신 HTML 을 찾는다.
     네트워크 요청은 HTTP 캐시를 건너뛴다(`cache: "reload"`). GitHub Pages 는 HTML 을 10분간
     캐시하라고 보내므로, 새 배포 직후에도 옛 문서(옛 ?v=·이미 지운 섹션)가 그대로 와서
     캐시에 다시 들어가는 일이 있었다. 오프라인이면 아래 fromCache() 로 마지막 정상본을 쓴다. */
  if (req.mode === "navigate") {
    var rootPath = new URL("./", self.registration.scope).pathname;
    var rootNoSlash = rootPath.replace(/\/$/, "");
    var indexUrl = new URL("./index.html", self.registration.scope);
    var pageKey = (url.pathname === rootPath || url.pathname === rootNoSlash || url.pathname === indexUrl.pathname)
      ? indexUrl.toString()
      : dataKey(req);
    event.respondWith(caches.open(CACHE).then(function (cache) {
      function fromCache() {
        return cache.match(pageKey).then(function (hit) {
          if (hit) return hit;
          return cache.match(indexUrl.toString());
        });
      }
      return fetch(req, { cache: "reload" }).then(function (res) {
        if (res && res.type === "opaqueredirect") return res;
        if (res && res.ok) {
          return cache.put(pageKey, res.clone()).catch(function () {}).then(function () { return res; });
        }
        /* 서버 오류 화면(5xx·404) 대신 마지막 정상본을 보여 준다. 없으면 그 응답 그대로. */
        return fromCache().then(function (hit) { return hit || res; });
      }).catch(fromCache).then(function (res) {
        return res || new Response("", {
          status: 504,
          statusText: "Gateway Timeout",
          headers: { "Cache-Control": "no-store", "x-office-cache": "miss" }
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

      /* Cache API 응답은 매번 새 Response로 반환하고, 내부 표식은 폴백 응답에만 붙인다.
         캐시에 오류 응답이 들어 있으면(예전 판) 성공으로 쓰지 않고 미스로 다룬다. */
      function cachedOrUnavailable(networkResponse) {
        return cache.match(key).then(function (hit) {
          if (hit && hit.ok) {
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
        if (!res || res.status !== 200) return cachedOrUnavailable(res);
        return cache.put(key, res.clone()).catch(function () {}).then(function () { return res; });
      }).catch(function () {
        return cachedOrUnavailable(null);
      });
    }));
    return;
  }

  /* 정적 자산은 앱 전용 캐시의 cache-first + stale-while-revalidate.
     캐시에도 없고 네트워크도 죽었으면 undefined(respondWith 오류) 대신 504 를 돌려준다.

     Round 84 — 업데이트 대기 중의 **버전 어긋남**을 한 번 더 받쳐 준다. HTML 은 네트워크 우선이라
     새 배포 직후 새 문서(새 ?v= 토큰)가 먼저 캐시에 들어오는데, 그 순간 화면을 제어하는 워커는 아직
     옛 워커다(새 워커는 waiting). 새 문서가 부르는 `app.js?새 토큰` 은 옛 캐시에 없으므로, 그 사이
     오프라인이 되면 자산이 504 로 떨어져 **빈 화면**이 된다. 같은 캐시에서 쿼리만 무시한 옛 자산
     (옛 토큰의 자산)이라도 돌려주면 화면은 옛 코드로 뜬다 — 새 코드로 그려진 척하는 빈 화면보다 낫다.
     표식(`x-office-cache: stale-version`)을 붙여, 진단할 때 어느 쪽이 서빙됐는지 구분한다. */
  event.respondWith(caches.open(CACHE).then(function (cache) {
    return cache.match(req).then(function (hit) {
      var network = fetch(req).then(function (res) {
        if (res && res.status === 200) {
          return cache.put(req, res.clone()).catch(function () {}).then(function () { return res; });
        }
        return res;
      }).catch(function () { return null; });
      if (hit) return hit;
      return network.then(function (res) {
        if (res && res.ok) return res;
        var fallback = url.searchParams.has("v")
          ? cache.match(req, { ignoreSearch: true })
          : Promise.resolve(null);
        return fallback.then(function (sameVersion) {
          if (!sameVersion) {
            return res || new Response("", {
              status: 504,
              statusText: "Gateway Timeout",
              headers: { "Cache-Control": "no-store", "x-office-cache": "miss" }
            });
          }
          var headers = new Headers(sameVersion.headers);
          headers.set("x-office-cache", "stale-version");
          return new Response(sameVersion.body, {
            status: sameVersion.status, statusText: sameVersion.statusText, headers: headers
          });
        });
      });
    });
  }));
});