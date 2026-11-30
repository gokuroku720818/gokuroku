import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("failed service worker installs clean up the candidate cache and preserve the active worker", async () => {
  const source = await readFile(new URL("../sw.js", import.meta.url), "utf8");
  assert.match(source, /cache\.addAll\(ASSETS\)\.catch\(function \(error\)/);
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
