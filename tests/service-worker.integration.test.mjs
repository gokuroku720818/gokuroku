import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../sw.js", import.meta.url), "utf8");
const DATA_URL = "https://example.test/app/data/status.enc.json";
/* 캐시 이름은 sw.js에서 직접 읽는다 — 배포마다 버전이 올라가도 테스트가 따라간다. */
const ACTIVE_CACHE = "jabis-office-" + source.match(/var CACHE = CACHE_PREFIX \+ "(v\d+)";/)[1];

function createWorker({ addAllError = null, fetchImpl = async () => ({ ok: true, status: 200, clone() { return this; } }), deleteError = null } = {}) {
  const handlers = new Map();
  const storage = new Map();
  const pending = [];
  let claims = 0;
  const makeCache = name => ({
    entries: new Map(),
    async addAll(urls) {
      if (addAllError) throw addAllError;
      for (const url of urls) this.entries.set(typeof url === "string" ? url : url.url, { cached: true });
    },
    async put(request, response) { this.entries.set(typeof request === "string" ? request : request.url, response); },
    async match(request) { return this.entries.get(typeof request === "string" ? request : request.url); }
  });
  const caches = {
    async open(name) {
      if (!storage.has(name)) storage.set(name, makeCache(name));
      return storage.get(name);
    },
    async keys() { return [...storage.keys()]; },
    async delete(name) {
      if (deleteError && name === deleteError) throw new Error("cache delete failed");
      return storage.delete(name);
    }
  };
  const self = {
    location: { origin: "https://example.test" },
    registration: { scope: "https://example.test/app/" },
    clients: { async claim() { claims += 1; } },
    skipWaiting() {},
    addEventListener(type, handler) { handlers.set(type, handler); }
  };
  /* sw.js는 install 때 new Request(url, { cache: "reload" })를 쓴다 — vm 샌드박스에는
     Request가 없어서 최소 형태로 넣어 준다(실제 브라우저에는 있음). */
  function Request(url, init) { this.url = url; this.cache = init && init.cache; }
  vm.runInNewContext(source, { self, caches, URL, Headers, Response, Request, fetch: fetchImpl, Promise });
  return {
    storage, handlers, pending,
    claims: () => claims,
    async dispatch(type, event = {}) {
      let dispatching = true;
      event.waitUntil = promise => {
        if (!dispatching) throw new Error("waitUntil called after event dispatch");
        pending.push(Promise.resolve(promise));
      };
      handlers.get(type)(event);
      dispatching = false;
      await Promise.all(pending.splice(0));
      return event;
    }
  };
}

test("failed install deletes only the candidate cache and rejects installation", async () => {
  const worker = createWorker({ addAllError: new Error("offline") });
  await assert.rejects(worker.dispatch("install"), /offline/);
  assert.deepEqual([...worker.storage.keys()], []);
});

test("activation deletes old app caches but preserves unrelated origin caches", async () => {
  const worker = createWorker();
  await worker.storage.set("jabis-office-v1", {});
  await worker.storage.set("another-app-v9", {});
  await worker.storage.set(ACTIVE_CACHE, {});
  await worker.dispatch("activate");
  assert.deepEqual([...worker.storage.keys()].sort(), ["another-app-v9", ACTIVE_CACHE].sort());
});

test("HTTP error responses are not written into the app cache", async () => {
  const worker = createWorker({ fetchImpl: async () => ({ ok: false, status: 503, clone() { return this; } }) });
  const request = { method: "GET", url: "https://example.test/app/app.js", mode: "no-cors" };
  let response;
  await worker.dispatch("fetch", { request, respondWith(promise) { response = promise; } });
  assert.equal((await response).status, 503);
  const cache = worker.storage.get(ACTIVE_CACHE);
  assert.equal(cache.entries.size, 0);
});

test("successful static asset responses are cached without late waitUntil calls", async () => {
  const worker = createWorker({ fetchImpl: async () => ({ ok: true, status: 200, clone() { return { cached: true }; } }) });
  const request = { method: "GET", url: "https://example.test/app/app.js", mode: "no-cors" };
  let response;
  await worker.dispatch("fetch", { request, respondWith(promise) { response = promise; } });
  assert.equal((await response).status, 200);
  const cache = worker.storage.get(ACTIVE_CACHE);
  assert.equal(cache.entries.get(request.url).cached, true);
});

test("status data is cached under a query-free key so refreshes do not pile up entries", async () => {
  const worker = createWorker({ fetchImpl: async () => new Response("cipher", { status: 200 }) });
  for (const stamp of ["1", "2"]) {
    const request = { method: "GET", url: `${DATA_URL}?t=${stamp}`, mode: "no-cors" };
    let response;
    await worker.dispatch("fetch", { request, respondWith(promise) { response = promise; } });
    assert.equal((await response).status, 200);
  }
  const cache = worker.storage.get(ACTIVE_CACHE);
  assert.deepEqual([...cache.entries.keys()], [DATA_URL]);
});

test("offline status data falls back to the cached copy and is marked as a cache hit", async () => {
  const worker = createWorker({ fetchImpl: async () => { throw new Error("offline"); } });
  await worker.dispatch("install");
  const cache = worker.storage.get(ACTIVE_CACHE);
  /* 설치 시 addAll은 상대 경로를 스코프 기준 절대 URL 키로 저장한다( 실제 Cache API 동작 ). */
  cache.entries.set(DATA_URL, new Response("cipher", { status: 200, headers: { "content-type": "application/json" } }));
  const request = { method: "GET", url: `${DATA_URL}?t=99`, mode: "no-cors" };
  let response;
  await worker.dispatch("fetch", { request, respondWith(promise) { response = promise; } });
  const hit = await response;
  assert.equal(await hit.text(), "cipher");
  assert.equal(hit.headers.get("x-office-cache"), "hit");
});

test("offline status data without a cached copy returns a valid unavailable response", async () => {
  const worker = createWorker({ fetchImpl: async () => { throw new Error("offline"); } });
  const request = { method: "GET", url: `${DATA_URL}?t=7`, mode: "no-cors" };
  let response;
  await worker.dispatch("fetch", { request, respondWith(promise) { response = promise; } });
  const unavailable = await response;
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.headers.get("x-office-cache"), "miss");
});

test("HTTP 503 falls back to the last known-good cached status envelope", async () => {
  const worker = createWorker({ fetchImpl: async () => new Response("maintenance", { status: 503 }) });
  const cache = await (await worker.dispatch("install"), worker.storage.get(ACTIVE_CACHE));
  cache.entries.set(DATA_URL, new Response("cipher", { status: 200 }));
  const request = { method: "GET", url: `${DATA_URL}?t=8`, mode: "no-cors" };
  let response;
  await worker.dispatch("fetch", { request, respondWith(promise) { response = promise; } });
  const fallback = await response;
  assert.equal(fallback.status, 200);
  assert.equal(await fallback.text(), "cipher");
  assert.equal(fallback.headers.get("x-office-cache"), "hit");
});

test("status envelope routing matches the exact filename, not a similarly named path", async () => {
  const worker = createWorker({ fetchImpl: async () => new Response("body", { status: 200 }) });
  const request = { method: "GET", url: "https://example.test/app/data/status.enc.json.backup?t=1", mode: "no-cors" };
  let response;
  await worker.dispatch("fetch", { request, respondWith(promise) { response = promise; } });
  await response;
  const cache = worker.storage.get(ACTIVE_CACHE);
  assert.deepEqual([...cache.entries.keys()], [request.url]);
});

test("query-free keys apply only to the status envelope, so other data files keep their own keys", async () => {
  const worker = createWorker({ fetchImpl: async () => new Response("body", { status: 200 }) });
  for (const name of ["status.enc.json", "rooms.json"]) {
    const request = { method: "GET", url: `https://example.test/app/data/${name}?t=1`, mode: "no-cors" };
    let response;
    await worker.dispatch("fetch", { request, respondWith(promise) { response = promise; } });
    await response;
  }
  const cache = worker.storage.get(ACTIVE_CACHE);
  assert.deepEqual([...cache.entries.keys()].sort(), [
    "https://example.test/app/data/rooms.json?t=1",
    DATA_URL
  ]);
});

/* ── Round 13: 캐시·네트워크 폴백 우선순위 ───────────────────────────── */

const INDEX_URL = "https://example.test/app/index.html";

function navigateRequest(url) {
  return { method: "GET", url, mode: "navigate" };
}

async function respond(worker, request) {
  let response;
  await worker.dispatch("fetch", { request, respondWith(promise) { response = promise; } });
  return response;
}

test("navigation stores fresh HTML under the query-free index key, not the address with ?pw=", async () => {
  const worker = createWorker({ fetchImpl: async () => new Response("<html>new</html>", { status: 200 }) });
  const response = await respond(worker, navigateRequest("https://example.test/app/?pw=1234"));

  assert.equal(response.status, 200);
  const cache = worker.storage.get(ACTIVE_CACHE);
  assert.deepEqual([...cache.entries.keys()], [INDEX_URL],
    "주소에 붙은 쿼리(비밀번호 포함)가 캐시 키로 남으면 안 됩니다");
  assert.equal(await (await cache.entries.get(INDEX_URL)).text(), "<html>new</html>");
});

test("offline navigation with a query falls back to the installed index.html", async () => {
  const worker = createWorker({ fetchImpl: async () => { throw new Error("offline"); } });
  await worker.dispatch("install");
  const cache = worker.storage.get(ACTIVE_CACHE);
  cache.entries.set(INDEX_URL, new Response("<html>offline shell</html>", { status: 200 }));

  const response = await respond(worker, navigateRequest("https://example.test/app/?v=20261204gc42"));

  assert.equal(response.status, 200);
  assert.equal(await response.text(), "<html>offline shell</html>");
});

test("server error page on navigation does not replace the cached app shell", async () => {
  const worker = createWorker({ fetchImpl: async () => new Response("maintenance", { status: 503 }) });
  await worker.dispatch("install");
  const cache = worker.storage.get(ACTIVE_CACHE);
  cache.entries.set(INDEX_URL, new Response("<html>shell</html>", { status: 200, headers: { "x-test": "shell" } }));

  const response = await respond(worker, navigateRequest("https://example.test/app/"));

  assert.equal(response.status, 200);
  assert.equal(await response.text(), "<html>shell</html>");
  const kept = cache.entries.get(INDEX_URL);
  assert.equal(kept.status, 200);
  assert.equal(kept.headers.get("x-test"), "shell", "오류 응답을 캐시에 덮어쓰면 안 됩니다");
});

test("offline navigation without any cached shell returns a valid 504, never undefined", async () => {
  const worker = createWorker({ fetchImpl: async () => { throw new Error("offline"); } });
  const response = await respond(worker, navigateRequest("https://example.test/app/"));

  assert.equal(response.status, 504);
  assert.equal(response.headers.get("x-office-cache"), "miss");
});

test("offline static asset without a cached copy returns a valid 504, never undefined", async () => {
  const worker = createWorker({ fetchImpl: async () => { throw new Error("offline"); } });
  const response = await respond(worker, {
    method: "GET", url: "https://example.test/app/app.js?v=20261204gc42", mode: "no-cors"
  });

  assert.equal(response.status, 504);
  assert.equal(response.headers.get("x-office-cache"), "miss");
});

test("a failing old-cache delete does not stop cleanup of the rest or clients.claim()", async () => {
  const worker = createWorker({ deleteError: "jabis-office-v140" });
  worker.storage.set("jabis-office-v140", {});
  worker.storage.set("jabis-office-v141", {});
  worker.storage.set("another-app-v9", {});

  await worker.dispatch("activate");

  assert.deepEqual([...worker.storage.keys()].sort(), ["another-app-v9", "jabis-office-v140"].sort(),
    "못 지운 캐시만 남고 나머지 구버전 캐시는 정리되어야 합니다");
  assert.equal(worker.claims(), 1, "정리 도중 오류가 나도 새 워커가 화면을 제어해야 합니다");
});

test("a cached non-OK status envelope is treated as a miss, not served as data", async () => {
  const worker = createWorker({ fetchImpl: async () => new Response("", { status: 503 }) });
  const cache = worker.storage.get(ACTIVE_CACHE) || (await worker.dispatch("install"), worker.storage.get(ACTIVE_CACHE));
  cache.entries.set(DATA_URL, new Response("bad", { status: 404 }));

  const response = await respond(worker, { method: "GET", url: `${DATA_URL}?t=9`, mode: "no-cors" });

  assert.equal(response.status, 503, "오류 응답을 캐시 적중으로 돌려주면 안 됩니다");
  assert.notEqual(response.status, 404);
});

/* 카톡 브릿지 이중화 v2 — 서버 선택 파일(`kakao-server.json`)은 **캐시하지 않는다**.
   cache-first 로 잡히면 전환(active: main → sub) 뒤에도 화면이 옛 서버를 붙잡는다. */
function configRequest(url = "https://example.test/app/kakao-server.json") {
  return { method: "GET", url, mode: "no-cors" };
}

test("kakao-server.json 은 캐시를 건너뛰고 매번 네트워크에서 받는다", async () => {
  const calls = [];
  let active = "main";
  const worker = createWorker({
    fetchImpl: async (request, init) => {
      calls.push({ url: typeof request === "string" ? request : request.url, cache: init && init.cache });
      return new Response(JSON.stringify({ active, servers: {} }), {
        status: 200, headers: { "content-type": "application/json" }
      });
    }
  });
  await worker.dispatch("install");
  calls.length = 0;   /* install 이 미리 받는 자산(cache: reload)은 이 계약과 무관하다 */
  const first = await respond(worker, configRequest());
  assert.equal(first.status, 200);
  active = "sub";
  /* 쿼리(?t=)가 붙어도 같은 파일로 본다 — 주소에 값이 실린 요청이 캐시 길로 새지 않게. */
  const second = await respond(worker, configRequest("https://example.test/app/kakao-server.json?t=42"));

  assert.deepEqual(calls.map((call) => call.cache), ["no-store", "no-store"],
    "설정 파일은 no-store(네트워크 전용)로 받아야 합니다");
  assert.equal(await second.text(), JSON.stringify({ active: "sub", servers: {} }),
    "전환 뒤 새 값을 그대로 받아야 합니다");
  const cache = worker.storage.get(ACTIVE_CACHE);
  const cached = cache ? [...cache.entries.keys()].filter((key) => key.includes("kakao-server.json")) : [];
  assert.deepEqual(cached, [], "설정 파일을 캐시에 넣으면 전환이 반영되지 않습니다");
});

test("kakao-server.json 을 못 받으면 캐시 대신 503 (화면 리졸버가 마지막 값·기본값으로 물러선다)", async () => {
  const worker = createWorker({ fetchImpl: async () => { throw new Error("offline"); } });
  const response = await respond(worker, configRequest());

  assert.equal(response.status, 503);
  assert.equal(response.headers.get("x-office-cache"), "bypass");
});
