/* 카톡 브릿지 이중화 v2 — `kakao-server.json` · ktApi 리졸버 · 서비스워커 무캐시.

   왜 필요한가
   -----------
   공기폰 메신저봇R v3 은 `kakao-server.json` 의 `active`(main=us · sub=sub)를 읽어 붙을 서버를
   고른다. 화면(비서실 카톡 탭)이 같은 파일을 따르지 않으면, 브릿지는 sub 로 옮겨 갔는데 화면은
   us 의 발신 큐·수신함을 보여 주는 두 갈래 상태가 된다. 그래서

     1. `kakao-server.json` — 서버 주소 두 개와 전환 epoch(개인정보·시크릿 없음).
     2. `app.js` — 카톡 프록시(`/api/office/kakao/*`)만 그 파일이 고른 서버로 보내는 전용 리졸버
        (30초 메모리 캐시 · us/sub 화이트리스트 · 실패 시 안전 폴백).
     3. `sw.js` — 그 파일을 **절대 캐시하지 않는다**(network-only). cache-first 에 맡기면 전환 뒤에도
        화면이 옛 서버를 붙잡는다.

   이 파일이 고정하는 것
   --------------------
   A. 파일·코드·CSP·허용 경로 계약(정적 검사) — 저장소 값이 아니라 **모양**을 본다. `active` 는
      운영 중에 바뀌므로(전환 = main → sub) 그 값을 못 박으면 전환 커밋 하나로 테스트가 깨진다.
   B. 실제 브라우저 — active 가 main 이면 카톡만 us 로, sub 이면 sub 로, 404 면 us 로 폴백,
      허용 밖 주소(evil)는 절대 불러 주지 않는다, 30초 안에 파일을 두 번 받지 않는다.
*/

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { CORS_HEADERS } from "./lib/office-mocks.mjs";
import { startOfficeRun } from "./lib/office-run.mjs";
import { KAKAO_BRIDGE_SUB, KAKAO_BRIDGE_US } from "./lib/kakao-server-fixture.mjs";

const TEST_PASS = "round93-pass";
const KAKAO_PREFIX = "/api/office/kakao/";

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const sw = await readFile(new URL("../sw.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const validator = await readFile(new URL("../scripts/validate-change-set.mjs", import.meta.url), "utf8");
const config = JSON.parse(await readFile(new URL("../kakao-server.json", import.meta.url), "utf8"));

/* 함수 본문만 잘라 계약을 본다(주석·다른 함수와 섞이지 않게) — 기존 테스트와 같은 방식. */
function bodyOf(source, marker) {
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `${marker} 를 찾지 못했습니다`);
  const open = source.indexOf("{", start + marker.length);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  throw new Error(`${marker} 본문의 끝을 찾지 못했습니다`);
}

async function until(check, timeoutMs = 12000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

/* ── A-1. 설정 파일 모양 ─────────────────────────────────────────────────── */

test("kakao-server.json — 서버 두 개(us·sub)·전환 epoch·drain 뿐이고 시크릿이 없다", () => {
  assert.deepEqual(Object.keys(config).sort(), ["active", "drain_timeout_sec", "servers", "switch_epoch"]);
  assert.ok(["main", "sub"].includes(config.active), `active 는 main/sub 여야 합니다: ${JSON.stringify(config.active)}`);
  assert.ok(Number.isInteger(config.switch_epoch) && config.switch_epoch >= 1, "switch_epoch 는 1 이상 정수");
  assert.ok(Number.isFinite(config.drain_timeout_sec) && config.drain_timeout_sec > 0, "drain_timeout_sec 는 양수");
  assert.deepEqual(config.servers, { main: KAKAO_BRIDGE_US, sub: KAKAO_BRIDGE_SUB });
  /* 공개 저장소 — 이 파일에 개인정보·키가 들어오면 그대로 공개된다. */
  assert.doesNotMatch(JSON.stringify(config), /한|@|token|key|secret|password/i, "설정 파일에 개인정보·시크릿 같은 값이 있습니다");
});

test("공개 저장소 변경 검사가 kakao-server.json 을 허용 목록에 두고 있다 — 없으면 CI 가 새 경로로 막는다", () => {
  assert.match(validator, /"kakao-server\.json"/);
});

/* ── A-2. 제품 코드 계약 ────────────────────────────────────────────────── */

test("ktApi 는 카톡 전용 리졸버(ktBridgeBase)를 거치고 브레인 주소를 직접 쓰지 않는다", () => {
  const ktApi = bodyOf(app, "function ktApi(");
  assert.match(ktApi, /ktBridgeBase\(\)/, "카톡 프록시가 kakao-server.json 리졸버를 거치지 않습니다");
  assert.doesNotMatch(ktApi, /fetchWithTimeout\(cfg\.apiUrl/, "카톡 프록시가 브레인 기본 주소(us)를 직접 쓰면 이중화가 무력화됩니다");
  assert.match(app, /var KT_BRIDGE_CFG_URL = "kakao-server\.json";/);
  assert.match(app, /var KT_BRIDGE_CFG_TTL_MS = 30000;/, "30초 메모리 캐시가 계약입니다 — 폴링마다 파일을 받으면 안 됩니다");
  assert.match(app, /var KT_BRIDGE_US = "https:\/\/ai-debate-room-us\.onrender\.com";/);
  assert.match(app, /var KT_BRIDGE_SUB = "https:\/\/ai-debate-room-sub\.onrender\.com";/);
  assert.match(app, /KT_BRIDGE_SERVERS = \[KT_BRIDGE_US, KT_BRIDGE_SUB\]/, "허용 서버는 us·sub 둘뿐이어야 합니다");
  assert.match(app, /fetchWithTimeout\(KT_BRIDGE_CFG_URL, \{ cache: "no-store"/, "설정 파일은 no-store 로 읽어야 합니다");
});

test("리졸버는 값이 이상하면 us 로, 못 읽으면 마지막 확인값으로 물러선다", () => {
  const base = bodyOf(app, "function ktBridgeBase(");
  assert.match(base, /ktBridge\.pending/, "동시 호출이 파일을 여러 번 받지 않게 한 벌을 나눠 써야 합니다");
  assert.match(base, /resp\.ok/, "응답 실패를 성공으로 읽으면 안 됩니다");
  assert.match(base, /discard: true/, "허용 밖·깨진 값은 지난 값을 버리고 기본값으로 가야 합니다");
  assert.match(base, /KT_BRIDGE_US/, "기본값(us) 폴백이 없습니다");
  const allowed = bodyOf(app, "function ktBridgeAllowed(");
  assert.match(allowed, /new URL\(String\(url == null \? "" : url\)\.trim\(\)\)\.origin/, "주소는 origin 으로 정규화해 비교해야 합니다");
  assert.match(allowed, /KT_BRIDGE_SERVERS\[i\]/, "허용 목록과 비교하지 않습니다");
});

test("카톡이 아닌 비서실 API 는 그대로 브레인 주소(us)를 쓴다 — 방 요약 등", () => {
  assert.match(app, /cfg\.apiUrl\.replace\(\/\\\/\+\$\/, ""\) \+ "\/api\/office\/chat"/, "방 요약은 기존 브레인 API 를 써야 합니다");
});

test("서비스워커는 kakao-server.json 을 네트워크에서만 받고 캐시 목록에 넣지 않는다", () => {
  assert.match(sw, /kakao-server\\\.json\$\/\.test\(url\.pathname\)/, "kakao-server.json 바이패스가 없습니다");
  assert.match(sw, /fetch\(req, \{ cache: "no-store" \}\)/, "바이패스가 no-store 로 받지 않습니다");
  const bypassAt = sw.indexOf("kakao-server\\.json$/.test(url.pathname)");
  const cacheFirstAt = sw.indexOf("return cache.match(req).then(function (hit) {");
  assert.ok(bypassAt > 0 && cacheFirstAt > bypassAt, "바이패스가 정적 자산 cache-first 규칙보다 **앞**에 있어야 합니다");
  assert.doesNotMatch(sw, /"\.\/kakao-server\.json/, "설정 파일을 미리 캐시(ASSETS)하면 전환이 반영되지 않습니다");
});

test("index.html CSP 가 us·sub 두 서버를 모두 허용한다 — 한쪽이 빠지면 전환이 막힌다", () => {
  const csp = (html.match(/http-equiv="Content-Security-Policy" content="([^"]*)"/) || [])[1] || "";
  assert.match(csp, /connect-src[^;]*https:\/\/ai-debate-room-us\.onrender\.com/);
  assert.match(csp, /connect-src[^;]*https:\/\/ai-debate-room-sub\.onrender\.com/);
});

/* ── B. 실브라우저 — 어느 서버로 나가는가 ────────────────────────────────── */

const KAKAO_STUB = {
  ok: true,
  rooms: [],
  known_rooms: [],
  items: [],
  messages: [],
  outbox_counts: { pending: 0, sending: 0, sent: 0, failed: 0, queued: 0 },
  bridge_silent_sec: 0,
  has_more: false
};

function kakaoServerConfig(active, servers = { main: KAKAO_BRIDGE_US, sub: KAKAO_BRIDGE_SUB }) {
  return { active, switch_epoch: 1, drain_timeout_sec: 30, servers };
}

/* 설정 파일 요청을 갈아 끼운다 — 저장소/테스트 서버의 고정값(sub) 대신 이 시나리오의 값을 준다. */
function serveConfig(page, body, { status = 200, hits = null } = {}) {
  return page.route("**/kakao-server.json", (route) => {
    if (hits) hits.push({ at: Date.now(), url: route.request().url() });
    return route.fulfill({
      status,
      contentType: "application/json; charset=utf-8",
      headers: { ...CORS_HEADERS, "cache-control": "no-store" },
      body: typeof body === "string" ? body : JSON.stringify(body)
    });
  });
}

/* 한 origin 으로 나간 요청을 모으고, 브릿지 프록시가 기대하는 봉투로 답한다. */
async function trackOrigin(page, origin, seen) {
  await page.route(`${origin}/**`, (route) => {
    const url = new URL(route.request().url());
    seen.push({ origin, path: url.pathname, method: route.request().method() });
    /* 분담 전환 뒤 오피스 기본 API 도 us 라, 카톡이 아닌 호출은 공용 목으로 넘긴다. */
    if (!url.pathname.startsWith(KAKAO_PREFIX)) return route.fallback();
    return route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      headers: CORS_HEADERS,
      body: JSON.stringify(KAKAO_STUB)
    });
  });
}

async function unlock(page) {
  await page.evaluate((pass) => {
    sessionStorage.setItem("jabis-office-google-session", "round93-token");
    sessionStorage.setItem("jabis-office-pass", pass);
  }, TEST_PASS);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.documentElement.classList.contains("locked"), null, { timeout: 20000 });
}

async function openKakao(run) {
  await run.page.click('[data-screen="kakao"]');
  await run.page.waitForFunction(() => document.documentElement.dataset.view === "kakao");
}

test("active=main — 카톡 프록시도 us 로 가고, 비서실 기본 API 도 us(본체)를 본다", async () => {
  const run = await startOfficeRun();
  const us = [];
  try {
    const control = await run.mock({ statusKey: TEST_PASS });
    await serveConfig(run.page, kakaoServerConfig("main"));
    await trackOrigin(run.page, KAKAO_BRIDGE_US, us);
    await run.open();
    await unlock(run.page);
    await openKakao(run);

    assert.ok(await until(() => us.some((item) => item.path.startsWith(KAKAO_PREFIX))), "us 로 카톡 프록시가 가지 않았습니다");
    assert.ok(control.calls.some((item) => item.pathname === "/api/office/status"), "비서실 기본 API 가 us 로 가지 않았습니다");
    assert.equal(control.kakao.length, 0, `active=main 인데 sub 로 카톡 프록시가 나갔습니다: ${JSON.stringify(control.kakao)}`);
  } finally {
    await run.close();
  }
});

test("active=sub — 카톡 프록시는 sub 로 가고, us 에는 카톡 호출이 가지 않는다", async () => {
  const run = await startOfficeRun();
  const us = [];
  try {
    const control = await run.mock({ statusKey: TEST_PASS, kakao: { messages: [] } });
    await serveConfig(run.page, kakaoServerConfig("sub"));
    await trackOrigin(run.page, KAKAO_BRIDGE_US, us);
    await run.open();
    await unlock(run.page);
    await openKakao(run);

    assert.ok(await until(() => control.kakao.some((item) => /\/api\/office\/kakao\/(status|inbox)/.test(item.url))),
      "active=sub 인데 카톡 프록시가 sub 로 가지 않았습니다");
    assert.ok(us.every((item) => !item.path.startsWith(KAKAO_PREFIX)),
      `active=sub 인데 카톡 프록시가 us 로 나갔습니다: ${us.map((item) => item.path).join(", ")}`);
  } finally {
    await run.close();
  }
});

test("설정 파일이 404(아직 미배포·전환 전)면 기본값 us 로 안전하게 폴백한다", async () => {
  const run = await startOfficeRun();
  const us = [];
  try {
    const control = await run.mock({ statusKey: TEST_PASS });
    await serveConfig(run.page, "not found", { status: 404 });
    await trackOrigin(run.page, KAKAO_BRIDGE_US, us);
    await run.open();
    await unlock(run.page);
    await openKakao(run);

    assert.ok(await until(() => us.some((item) => item.path.startsWith(KAKAO_PREFIX))), "404 일 때 us 폴백이 없습니다");
    assert.equal(control.kakao.length, 0, "404 인데 sub 로 나갔습니다");
  } finally {
    await run.close();
  }
});

test("허용 밖 주소(evil.example)가 적힌 설정은 따르지 않고 us 로 폴백한다 — 세션 토큰 보호", async () => {
  const run = await startOfficeRun();
  const us = [];
  const evil = [];
  try {
    await run.mock({ statusKey: TEST_PASS });
    await serveConfig(run.page, kakaoServerConfig("main", { main: "https://evil.example/collect", sub: KAKAO_BRIDGE_SUB }));
    await trackOrigin(run.page, KAKAO_BRIDGE_US, us);
    await trackOrigin(run.page, "https://evil.example", evil);
    await run.open();
    await unlock(run.page);
    await openKakao(run);

    assert.ok(await until(() => us.some((item) => item.path.startsWith(KAKAO_PREFIX))), "허용 밖 주소일 때 us 폴백이 없습니다");
    assert.equal(evil.length, 0, `허용 밖 서버로 요청이 나갔습니다: ${JSON.stringify(evil)}`);
  } finally {
    await run.close();
  }
});

test("30초 메모리 캐시 — 카톡을 여러 번 새로고침해도 설정 파일은 한 번만 받는다", async () => {
  const run = await startOfficeRun();
  const us = [];
  const hits = [];
  try {
    await run.mock({ statusKey: TEST_PASS });
    await serveConfig(run.page, kakaoServerConfig("main"), { hits });
    await trackOrigin(run.page, KAKAO_BRIDGE_US, us);
    await run.open();
    await unlock(run.page);
    await openKakao(run);
    assert.ok(await until(() => hits.length > 0), "설정 파일을 읽지 않았습니다");
    assert.ok(await until(() => us.some((item) => item.path.startsWith(KAKAO_PREFIX))), "카톡 프록시가 나가지 않았습니다");

    for (let i = 0; i < 2; i += 1) {
      const before = us.length;
      await run.page.click("#kt-refresh");
      /* 새로고침이 실제로 돈 것을 보고(요청 수 증가) 다음 번으로 넘어간다. */
      await until(() => us.length > before, 8000);
    }
    assert.equal(hits.length, 1, `30초 안에 설정 파일을 ${hits.length}번 받았습니다 — 메모리 캐시가 동작하지 않습니다`);
  } finally {
    await run.close();
  }
});
