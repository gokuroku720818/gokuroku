/* Round 56 — 4단계 [레드팀] 14사이클(뒷부분): e2e 정적 서버 한 벌.

   Round 55 가 오피스 API 목을 한 벌로 모은 뒤에도, **정적 서버 + `status.enc.json`** 은 23개
   파일이 저마다 복사해 갖고 있었다. 세 모양(정적만 / 안에서 암호화 / 모듈 상수)이었고, 경로
   판정·MIME·`cache-control` 이 파일마다 달랐다. 이 파일은 두 가지를 고정한다.

   1. 실측 — `startStatusServer` 가 현황 본문·정적 파일·루트 밖 차단을 실제 HTTP 로 지킨다.
   2. 정적 가드 — 자기 서버를 다시 만들지 않는다(`function startServer`·`createServer`),
      오피스 origin 전체 목을 손으로 걸지 않는다(`page.route`/`context.route` 둘 다).

   Round 55 의 가드가 `page.route` 만 봐서 `context.route` 로 같은 목을 거는 파일(round36)이
   빠져나갔다. 그 파일도 이번에 `mockOfficeRoutes(context, ...)` 로 옮겼다 — page·context 는
   같은 `route` 표면을 가진다.
*/

import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { startStatusServer, REPO_ROOT, STATUS_PATH } from "./lib/status-server.mjs";

const TEST_DIR = new URL("../tests/", import.meta.url);
const SELF = "round56-redteam-harness.test.mjs";

async function sources() {
  const files = (await readdir(TEST_DIR)).filter((name) => name.endsWith(".test.mjs"));
  const out = [];
  for (const name of files) out.push({ name, source: await readFile(new URL(name, TEST_DIR), "utf8") });
  return out;
}

function stripComments(source) {
  const noBlock = source.replace(/\/\*[\s\S]*?\*\//g, "");
  return noBlock.split("\n").filter((line) => !line.trim().startsWith("//")).join("\n");
}

/* ── 1~4. 정적 가드 ───────────────────────────────────────────────── */

test("테스트가 자기 정적 서버(startServer·createServer)를 다시 만들지 않는다", async () => {
  const offenders = [];
  for (const { name, source } of await sources()) {
    if (name === SELF) continue;
    const code = stripComments(source);
    if (/function\s+startServer\b/.test(code)) offenders.push(`${name} — startServer 정의`);
    if (/\bcreateServer\s*\(/.test(code)) offenders.push(`${name} — createServer`);
  }
  assert.deepEqual(offenders, [], "정적 서버는 tests/lib/status-server.mjs 한 곳입니다:\n" + offenders.join("\n"));
});

test("startStatusServer 를 쓰는 파일은 공용 헬퍼를 import 한다", async () => {
  const offenders = [];
  for (const { name, source } of await sources()) {
    if (name === SELF) continue;
    const code = stripComments(source);
    if (!/\bstartStatusServer\(/.test(code)) continue;
    if (!/import \{[^}]*\bstartStatusServer\b[^}]*\} from "\.\/lib\/status-server\.mjs"/.test(code)) {
      offenders.push(name);
    }
  }
  assert.deepEqual(offenders, [], "startStatusServer 는 ./lib/status-server.mjs 에서 가져옵니다:\n" + offenders.join("\n"));
});

test("오피스 origin 전체 목을 손으로 걸지 않는다 — page·context 둘 다", async () => {
  const offenders = [];
  for (const { name, source } of await sources()) {
    if (name === SELF) continue;
    const code = stripComments(source);
    code.split("\n").forEach((line, index) => {
      if (/\.route\(\s*["']https:\/\/ai-debate-room-sub\.onrender\.com\/\*\*/.test(line)) {
        offenders.push(`${name}:${index + 1} — ${line.trim()}`);
      }
    });
  }
  assert.deepEqual(offenders, [], "오피스 API 목은 mockOfficeRoutes 한 곳입니다:\n" + offenders.join("\n"));
});

test("정적 서버 헬퍼가 저장소 루트와 현황 경로를 한 곳에서 읽는다", () => {
  assert.equal(REPO_ROOT.endsWith("/"), true);
  assert.equal(STATUS_PATH, "/data/status.enc.json");
});

/* ── 5~9. 실측 ───────────────────────────────────────────────────── */

test("현황 본문을 넘기면 그대로 서빙하고 no-store 를 붙인다", async () => {
  const handle = await startStatusServer("{\"v\":1,\"ct\":\"round56\"}");
  try {
    const response = await fetch(new URL(STATUS_PATH, handle.url));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8");
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(await response.text(), "{\"v\":1,\"ct\":\"round56\"}");
  } finally {
    await handle.close();
  }
});

test("객체·Buffer 현황 본문도 같은 JSON 으로 나가고, 나머지는 문자열 그대로다", async () => {
  for (const [body, expected] of [
    [{ v: 1, ok: true }, "{\"v\":1,\"ok\":true}"],
    [Buffer.from("{\"v\":2}"), "{\"v\":2}"]
  ]) {
    const handle = await startStatusServer(body);
    try {
      const response = await fetch(new URL(STATUS_PATH, handle.url));
      assert.equal(await response.text(), expected);
    } finally {
      await handle.close();
    }
  }
});

test("현황 본문을 넘기지 않으면 저장소의 실제 파일을 서빙한다 — 예전 정적 서버와 같다", async () => {
  const handle = await startStatusServer();
  try {
    const response = await fetch(new URL(STATUS_PATH, handle.url));
    assert.equal(response.status, 200, "저장소 data/status.enc.json 이 있어야 합니다");
    const real = await readFile(new URL("../data/status.enc.json", import.meta.url), "utf8");
    assert.equal(await response.text(), real);
  } finally {
    await handle.close();
  }
});

test("정적 파일은 MIME 을 붙이고, 없는 파일은 404·루트 밖은 403 이다", async () => {
  const handle = await startStatusServer();
  try {
    const index = await fetch(new URL("/", handle.url));
    assert.equal(index.status, 200);
    assert.equal(index.headers.get("content-type"), "text/html; charset=utf-8");

    const missing = await fetch(new URL("/no-such-file-56.txt", handle.url));
    assert.equal(missing.status, 404);

    const outside = await fetch(new URL("/..%2f..%2fetc%2fpasswd", handle.url));
    assert.equal(outside.status, 403);
  } finally {
    await handle.close();
  }
});

test("현황 본문 타입이 문자열·Buffer·객체가 아니면 던진다", async () => {
  await assert.rejects(() => startStatusServer(42), /현황 본문/);
  await assert.rejects(() => startStatusServer(true), /현황 본문/);
});
