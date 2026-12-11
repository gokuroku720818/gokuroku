import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("failed service worker installs clean up the candidate cache and preserve the active worker", async () => {
  const source = await readFile(new URL("../sw.js", import.meta.url), "utf8");
  /* Round 84 — 필수 자산 addAll 뒤에 선택 자산(있으면 좋은 것) 단계가 붙는다. 실패 시 롤백 계약은
     그대로다: 후보 캐시를 지우고 install 을 거절해 옛 워커를 지킨다. */
  assert.match(source, /cache\.addAll\(assetRequests\)/);
  assert.match(source, /new Request\(url, \{ cache: "reload" \}\)/, "설치 자산은 HTTP 캐시를 건너뛰고 받아야 한다");
  assert.match(source, /var OPTIONAL_ASSETS = \[/);
  assert.match(source, /caches\.delete\(CACHE\)\.then\(function \(\) \{ throw error; \}\)/);
});

test("service worker only removes caches owned by this app", async () => {
  const source = await readFile(new URL("../sw.js", import.meta.url), "utf8");
  assert.match(source, /var CACHE_PREFIX = "jabis-office-";/);
  assert.match(source, /key\.indexOf\(CACHE_PREFIX\) === 0 && key !== CACHE/);
});

test("all cache lookups are scoped to this app cache", async () => {
  const source = await readFile(new URL("../sw.js", import.meta.url), "utf8");
  assert.match(source, /caches\.open\(CACHE\)/);
  assert.doesNotMatch(source, /caches\.match\(req\)/);
});

test("service worker only stores successful responses", async () => {
  const source = await readFile(new URL("../sw.js", import.meta.url), "utf8");
  assert.match(source, /if \(res && res\.ok\)/);
  assert.match(source, /res\.status === 200/);
});

/* L5 — sw.js의 activate가 clients.claim()을 부르면 첫 방문에도 controllerchange가 한 번 발생한다.
   그때까지 이미 새 코드로 그려진 화면이므로 새로고침하지 않고, 제어권이 이미 있던 뒤의 교체만 새로고침한다. */
test("first service worker claim does not reload the page, later swaps do", async () => {
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
  const start = app.indexOf("var hadController = !!navigator.serviceWorker.controller;");
  assert.notEqual(start, -1, "controllerchange 핸들러에 최초 제어권 가드가 없습니다");
  const handler = app.slice(start, start + 400);
  assert.match(handler, /if \(!hadController\) \{ hadController = true; return; \}/,
    "최초 claim에서도 새로고침합니다");
  assert.match(handler, /location\.reload\(\);/, "이후 워커 교체에서는 새로고침해야 합니다");
});
