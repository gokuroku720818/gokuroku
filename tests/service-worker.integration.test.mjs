import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../sw.js", import.meta.url), "utf8");
const DATA_URL = "https://example.test/app/data/status.enc.json";
/* 캐시 이름은 sw.js에서 직접 읽는다 — 배포마다 버전이 올라가도 테스트가 따라간다. */
const ACTIVE_CACHE = "jabis-office-" + source.match(/var CACHE = CACHE_PREFIX \+ "(v\d+)";/)[1];

function createWorker({ addAllError = null, fetchImpl = async () => ({ ok: true, status: 200, clone() { return this; } }) } = {}) {
  const handlers = new Map();
  const storage = new Map();
  const pending = [];
  const makeCache = name => ({
    entries: new Map(),
    async addAll(urls) {
      if (addAllError) throw addAllError;
      for (const url of urls) this.entries.set(url, { cached: true });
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
    async delete(name) { return storage.delete(name); }
  };
  const self = {
    location: { origin: "https://example.test" },
    registration: { scope: "https://example.test/app/" },
    clients: { async claim() {} },
    skipWaiting() {},
    addEventListener(type, handler) { handlers.set(type, handler); }
  };
  vm.runInNewContext(source, { self, caches, URL, Headers, Response, fetch: fetchImpl, Promise });
  return {
    storage, handlers, pending,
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
  const cache = await (await worker.dispatch("install"), worker.storage.get("jabis-office-v53"));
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
  const cache = worker.storage.get("jabis-office-v53");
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
