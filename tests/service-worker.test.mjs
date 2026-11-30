import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("service worker fails installation atomically when a required asset is missing", async () => {
  const source = await readFile(new URL("../sw.js", import.meta.url), "utf8");
  assert.match(source, /return cache\.addAll\(ASSETS\);/);
  assert.doesNotMatch(source, /cache\.addAll\(ASSETS\)\.catch/);
});

test("service worker only removes caches owned by this app", async () => {
  const source = await readFile(new URL("../sw.js", import.meta.url), "utf8");
  assert.match(source, /var CACHE_PREFIX = "jabis-office-";/);
  assert.match(source, /key\.indexOf\(CACHE_PREFIX\) === 0 && key !== CACHE/);
});

test("service worker never caches non-successful navigation or data responses", async () => {
  const source = await readFile(new URL("../sw.js", import.meta.url), "utf8");
  assert.match(source, /if \(res && res\.ok\)/);
});
