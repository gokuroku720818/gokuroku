/* Round 57 — 1단계 [정확성·논리] 15사이클: MIME 목록을 제품 `sw.js` 캐시 목록과 한 곳에서 파생.

   Round 56 까지 `tests/lib/status-server.mjs` 의 MIME 표와 제품 `sw.js` 의 `ASSETS` 는 서로를
   몰랐다. 그래서 새 자산 형식(예: `.woff2`·`.mp4`)을 캐시 목록에 올리면 목 서버는 그 파일을
   `application/octet-stream` 으로 내보내고, 브라우저는 그 MIME 의 스크립트·폰트를 거부한다 —
   제품은 멀쩡한데 테스트가 "자산이 안 온다"고 깨지는, 원인을 찾기 어려운 실패다.

   이 파일이 고정하는 계약:

   1. `ASSETS` 목록을 읽지 못하면 던진다(조용히 검사를 건너뛰지 않는다).
   2. 캐시 목록의 모든 확장자는 MIME 표에 있어야 하고, 없으면 그 확장자를 이름으로 대며 던진다.
   3. 실제 서버는 그 확장자를 올바른 MIME 으로 내보낸다(새 형식도 octet-stream 이 아니다).
   4. 쿼리(`?v=`)는 확장자 판정에서 빠진다.
*/

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  REPO_ROOT,
  MIME,
  assetPaths,
  assetExtensions,
  missingMimeExtensions,
  assertAssetMimeCoverage,
  mimeTypeFor,
  startStatusServer
} from "./lib/status-server.mjs";

const SW = readFileSync(join(REPO_ROOT, "sw.js"), "utf8");

function fixtureRoot(assets, files) {
  const dir = mkdtempSync(join(tmpdir(), "status-mime-"));
  writeFileSync(join(dir, "sw.js"), `var ASSETS = [\n${assets.map((a) => `  "${a}",`).join("\n")}\n];\n`);
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return dir;
}

/* ── 1. 캐시 목록 읽기 ─────────────────────────────────────────────── */

test("sw.js 의 ASSETS 를 그대로 읽는다 — 첫 항목은 루트(`./`)다", () => {
  const paths = assetPaths(SW);
  assert.ok(paths.length >= 2);
  assert.equal(paths[0], "./");
  assert.ok(paths.includes("./index.html"));
});

test("ASSETS 목록이 없으면 조용히 건너뛰지 않고 던진다", () => {
  assert.throws(() => assetPaths("var OTHER = [];"), /ASSETS/);
});

test("쿼리·해시는 확장자 판정에서 빠진다", () => {
  const dir = fixtureRoot(["./app.js?v=20261206gc131", "./styles.css#x", "./font.woff2"], {});
  const exts = assetExtensions(readFileSync(join(dir, "sw.js"), "utf8"));
  assert.deepEqual([...exts].sort(), [".css", ".js", ".woff2"]);
});

/* ── 2. 정합 검사 ─────────────────────────────────────────────────── */

test("제품 sw.js 의 모든 자산 확장자에 MIME 이 있다", () => {
  assert.deepEqual(missingMimeExtensions(SW), []);
  assert.ok(assetExtensions(SW).size >= 5);
  assert.doesNotThrow(() => assertAssetMimeCoverage(REPO_ROOT));
});

test("MIME 이 없는 확장자는 그 이름을 대며 던진다 — octet-stream 으로 조용히 떨어지지 않는다", async () => {
  const dir = fixtureRoot(["./index.html", "./model.parquet"], { "index.html": "<html>" });
  assert.deepEqual(missingMimeExtensions(readFileSync(join(dir, "sw.js"), "utf8")), [".parquet"]);
  assert.throws(() => assertAssetMimeCoverage(dir), /\.parquet/);
  await assert.rejects(() => startStatusServer(null, { root: dir }), /\.parquet/);
});

/* ── 3. 서버가 실제로 올바른 MIME 을 내보낸다 ──────────────────────── */

test("새 자산 형식도 표에 있으면 올바른 MIME 으로 나간다(font/woff2)", async () => {
  const dir = fixtureRoot(["./index.html", "./font.woff2"], {
    "index.html": "<html>ok</html>",
    "font.woff2": "wOF2"
  });
  const { url, close } = await startStatusServer(null, { root: dir });
  try {
    const res = await fetch(`${url}font.woff2`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "font/woff2");
    const html = await fetch(`${url}`);
    assert.equal(html.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal(html.headers.get("cache-control"), "no-store");
  } finally {
    await close();
  }
});

test("표에 없는 확장자는 마지막 수단으로만 octet-stream 이다 — 캐시 목록 자산은 검사가 먼저 막는다", () => {
  assert.equal(mimeTypeFor("a.unknownext"), "application/octet-stream");
  assert.equal(mimeTypeFor("app.WOFF2"), "font/woff2", "확장자는 대소문자를 가리지 않는다");
});

test("MIME 표는 얼지 않았지만 실수로 지워지면 정합 검사가 잡는다", () => {
  /* 표를 복사해 한 항목을 지우면, 그 확장자가 캐시 목록에 있는 한 검사가 실패해야 한다. */
  const copy = { ...MIME };
  for (const ext of assetExtensions(SW)) delete copy[ext];
  const missing = missingMimeExtensions(SW, copy);
  assert.deepEqual([...missing].sort(), [...assetExtensions(SW)].sort());
});
