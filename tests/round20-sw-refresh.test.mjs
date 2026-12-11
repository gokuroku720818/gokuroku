import test from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

/* Round 20 — 레드팀: 서비스 워커 구캐시·강제 갱신.

   위클리 인텔리전스 섹션을 지운 뒤 사용자가 옛 화면을 계속 보는 경우를 공격한다.
   1. GitHub Pages 는 HTML 을 10분 캐시한다 → 배포 직후 새로고침해도 옛 index.html(옛 ?v=,
      지운 섹션)이 HTTP 캐시에서 오면 서비스 워커가 그 옛 문서를 다시 캐시에 넣는다.
      네비게이션 요청은 HTTP 캐시를 건너뛰어야(cache: "reload") 배포가 바로 보인다.
   2. 설치 자산(ASSETS) 중 하나라도 404 면 install 이 통째로 실패해 옛 워커가 남는다.
      지운 기능의 자산이 목록에 남아 있지 않은지, ?v= 가 index.html 과 같은지 확인한다.
   3. 오프라인·5xx 에서는 마지막 정상본으로 폴백해야 한다(강제 갱신이 오프라인을 깨면 안 된다). */

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const source = await readFile(resolve(root, "sw.js"), "utf8");
const indexHtml = await readFile(resolve(root, "index.html"), "utf8");
const appJs = await readFile(resolve(root, "app.js"), "utf8");

const CACHE_VERSION = source.match(/var CACHE = CACHE_PREFIX \+ "(v\d+)";/)[1];

function createWorker(fetchImpl) {
  const handlers = new Map();
  const storage = new Map();
  const pending = [];
  const calls = [];
  const makeCache = () => ({
    entries: new Map(),
    async addAll(urls) { for (const url of urls) this.entries.set(new URL(typeof url === "string" ? url : url.url, "https://example.test/app/").toString(), { ok: true }); },
    async put(request, response) { this.entries.set(typeof request === "string" ? request : request.url, response); },
    async match(request) { return this.entries.get(typeof request === "string" ? request : request.url); }
  });
  const caches = {
    async open(name) {
      if (!storage.has(name)) storage.set(name, makeCache());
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
  /* sw.js는 install 때 new Request(url, { cache: "reload" })를 쓴다 — vm 샌드박스에는
     Request가 없어서 최소 형태로 넣어 준다(실제 브라우저에는 있음). */
  function Request(url, init) { this.url = url; this.cache = init && init.cache; }
  vm.runInNewContext(source, {
    self, caches, URL, Headers, Response, Request, Promise,
    fetch: async (input, init) => { calls.push({ input, init }); return fetchImpl(input, init); }
  });
  return {
    storage, calls,
    async dispatch(type, event = {}) {
      let dispatching = true;
      event.waitUntil = promise => {
        if (!dispatching) throw new Error("waitUntil after dispatch");
        pending.push(Promise.resolve(promise));
      };
      handlers.get(type)(event);
      dispatching = false;
      await Promise.all(pending.splice(0));
      return event;
    }
  };
}

function navigation(url = "https://example.test/app/?v=old") {
  return { method: "GET", url, mode: "navigate" };
}

test("배포 직후 네비게이션은 HTTP 캐시를 건너뛰고 새 HTML 을 캐시에 넣는다", async () => {
  const activeCache = "jabis-office-" + CACHE_VERSION;
  /* 브라우저 HTTP 캐시를 흉내 낸다: cache:"reload" 가 아니면 옛 문서를 준다. */
  const worker = createWorker(async (input, init) => {
    const fresh = init && init.cache === "reload";
    return new Response(fresh ? "<html>new — weekly removed</html>" : "<html>old — weekly intelligence</html>", { status: 200 });
  });
  await worker.dispatch("install");
  const cache = worker.storage.get(activeCache);
  const indexKey = "https://example.test/app/index.html";
  cache.entries.set(indexKey, new Response("<html>old — weekly intelligence</html>", { status: 200 }));

  let response;
  await worker.dispatch("fetch", { request: navigation(), respondWith(promise) { response = promise; } });
  const text = await (await response).text();

  assert.equal(worker.calls.at(-1).init.cache, "reload", "네비게이션은 HTTP 캐시를 건너뛰어야 합니다");
  assert.match(text, /weekly removed/, "옛 HTTP 캐시 문서가 아니라 새 배포 문서를 보여야 합니다");
  assert.match(await cache.entries.get(indexKey).text(), /weekly removed/, "캐시도 새 문서로 교체되어야 합니다");
});

test("오프라인이면 강제 갱신이 실패해도 마지막 정상 HTML 로 폴백한다", async () => {
  const activeCache = "jabis-office-" + CACHE_VERSION;
  const worker = createWorker(async () => { throw new Error("offline"); });
  await worker.dispatch("install");
  const cache = worker.storage.get(activeCache);
  const indexKey = "https://example.test/app/index.html";
  cache.entries.set(indexKey, new Response("<html>last good</html>", { status: 200 }));

  let response;
  await worker.dispatch("fetch", { request: navigation(), respondWith(promise) { response = promise; } });
  assert.equal(await (await response).text(), "<html>last good</html>");
});

test("5xx 응답도 캐시에 넣지 않고 마지막 정상본을 보여 준다", async () => {
  const activeCache = "jabis-office-" + CACHE_VERSION;
  const worker = createWorker(async () => new Response("server error", { status: 503 }));
  await worker.dispatch("install");
  const cache = worker.storage.get(activeCache);
  const indexKey = "https://example.test/app/index.html";
  const cached = new Response("<html>last good</html>", { status: 200 });
  cache.entries.set(indexKey, cached);

  let response;
  await worker.dispatch("fetch", { request: navigation(), replace: false, respondWith(promise) { response = promise; } });
  const hit = await response;
  assert.equal(await hit.text(), "<html>last good</html>");
  assert.equal(cache.entries.get(indexKey), cached, "5xx 로 캐시를 덮지 않습니다");
});

test("설치 자산은 ?v= 까지 index.html 과 같고, 지운 기능의 자산이 남아 있지 않다", async () => {
  assert.doesNotMatch(source, /news-weekly|weekly-intelligence/, "지운 위클리 자산이 캐시 목록에 남으면 install 이 실패합니다");
  const versioned = [...source.matchAll(/\.\/(?:app\.js|styles\.css)\?v=([A-Za-z0-9]+)/g)].map(m => m[1]);
  assert.equal(new Set(versioned).size, 1);
  assert.ok(indexHtml.includes(`?v=${versioned[0]}`), "index.html 과 sw.js 의 ?v= 가 달라 옛 자산이 캐시됩니다");
  assert.ok(!indexHtml.includes("news-weekly"), "지운 섹션이 index.html 에 남아 있습니다");
});

test("설치 자산 목록의 모든 파일이 실제로 존재한다(404 하나로 옛 워커가 남지 않게)", async () => {
  const list = source.match(/var ASSETS = \[([\s\S]*?)\];/)[1];
  const assets = [...list.matchAll(/"\.\/([^"]*)"/g)].map(m => m[1]);
  assert.ok(assets.length > 5);
  for (const asset of assets) {
    const clean = asset.split("?")[0];
    const path = clean === "" ? resolve(root, "index.html") : resolve(root, clean);
    await access(path);  // 없으면 throw → 테스트 실패
  }
});

test("서비스 워커 등록은 스크립트 HTTP 캐시를 쓰지 않는다", () => {
  assert.match(appJs, /serviceWorker\.register\("\.\/sw\.js", \{ scope: "\.\/", updateViaCache: "none" \}\)/);
});
