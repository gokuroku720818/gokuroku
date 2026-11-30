import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../sw.js", import.meta.url), "utf8");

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
  vm.runInNewContext(source, { self, caches, URL, fetch: fetchImpl, Promise });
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
  await worker.storage.set("jabis-office-v51", {});
  await worker.storage.set("another-app-v9", {});
  await worker.storage.set("jabis-office-v52", {});
  await worker.dispatch("activate");
  assert.deepEqual([...worker.storage.keys()].sort(), ["another-app-v9", "jabis-office-v52"]);
});

test("HTTP error responses are not written into the app cache", async () => {
  const worker = createWorker({ fetchImpl: async () => ({ ok: false, status: 503, clone() { return this; } }) });
  const request = { method: "GET", url: "https://example.test/app/app.js", mode: "no-cors" };
  let response;
  await worker.dispatch("fetch", { request, respondWith(promise) { response = promise; } });
  assert.equal((await response).status, 503);
  const cache = worker.storage.get("jabis-office-v52");
  assert.equal(cache.entries.size, 0);
});

test("successful static asset responses are cached without late waitUntil calls", async () => {
  const worker = createWorker({ fetchImpl: async () => ({ ok: true, status: 200, clone() { return { cached: true }; } }) });
  const request = { method: "GET", url: "https://example.test/app/app.js", mode: "no-cors" };
  let response;
  await worker.dispatch("fetch", { request, respondWith(promise) { response = promise; } });
  assert.equal((await response).status, 200);
  const cache = worker.storage.get("jabis-office-v52");
  assert.equal(cache.entries.get(request.url).cached, true);
});
