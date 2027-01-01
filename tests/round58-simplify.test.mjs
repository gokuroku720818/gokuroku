/* Round 58 — 2단계 [단순화·효율] 15사이클: 실패 주입·자산 목록 파싱·손수 라우트의 마지막 정리.

Round 57 이 Apps Script 읽기·카톡 프록시를 목 옵션으로 흡수했지만, 세 곳이 아직 파일마다 복사돼
있었다.

1. **실패 주입** — 500·429·회선 단절을 테스트마다 `page.route` + `fulfill({status, contentType,
   headers, body})` 네 줄로 적었다. CORS 를 빠뜨리면 브라우저가 응답을 버려 "서버가 500"이 아니라
   "요청이 차단됐다"가 되고, 본문 객체를 그대로 넘기면 `[object Object]` 가 된다. 이제
   `injectFailure(page, path, { status, abort, times, delayMs, body, passThrough })` 한 줄이다.
2. **자산 목록 파서** — `status-server.mjs` 가 `var ASSETS = [...]` 문자 그대로에 의존했다.
   `sw.js` 를 `const` 로 바꾸거나 배열을 나누면(스전개·`concat`·`push`) 목 서버가 뜨지 않아
   제품이 멀쩡한데 화면 테스트만 전부 빨개진다.
3. **손수 라우트** — `smoke`·`stability`·round40/41 의 Apps Script 목과 경품 응답 라우트.
   남은 파일에 `page.route("https://script.google.com/**"` 가 다시 나타나면 여기서 보인다.

이 파일이 고정하는 계약:
- 실패 주입 헬퍼의 기본값(500·JSON·CORS), `times` 뒤 공용 목으로의 인계, 경로의 정확 일치
  (`/events` 가 `/events-archive` 를 삼키지 않는다), 접미사·origin 단위 일치.
- 자산 목록은 선언 키워드·분할 배열·주석을 견디고, 읽지 못하면 **던진다**(조용한 빈 목록 금지).
- 테스트 파일에 손수 적은 Apps Script 라우트·CORS 헤더·실패 `fulfill` 이 남아 있지 않다.
*/

import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { APPS_SCRIPT_ORIGIN, GSI_STUB, OFFICE_API_ORIGIN, mockOfficeRoutes } from "./lib/office-mocks.mjs";
import { injectFailure, injectFailures, failureMatcher } from "./lib/failure.mjs";
import { assetExtensions, assetPaths, assertAssetMimeCoverage, missingMimeExtensions, startStatusServer } from "./lib/status-server.mjs";

const TESTS = dirname(fileURLToPath(import.meta.url));

/* ── 0. 브라우저 없는 목 페이지 — 매처(함수)와 fallback 을 흉내 낸다 ─────────── */

/* `**` 는 경로 전체, `*` 는 한 마디 — Playwright 글롭과 같은 뜻으로만 읽는다. */
function globMatcher(pattern) {
  const escaped = String(pattern).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*");
  const re = new RegExp(`^${escaped}$`);
  return (url) => re.test(url.href);
}

function fakePage() {
  const routes = [];
  return {
    routes,
    async route(matcher, handler) {
      routes.push({ matcher, handler });
    },
    async unroute(matcher, handler) {
      const index = routes.findIndex((entry) => entry.matcher === matcher && entry.handler === handler);
      if (index >= 0) routes.splice(index, 1);
    },
    /* 등록의 **역순**으로 판정한다 — Playwright 와 같은 규칙(나중에 건 것이 먼저). */
    async request(url, { method = "GET", postData = null } = {}) {
      for (const entry of [...routes].reverse()) {
        const test = typeof entry.matcher === "function" ? entry.matcher : globMatcher(entry.matcher);
        if (!test(new URL(url))) continue;
        const request = { url: () => url, method: () => method, postData: () => postData };
        let outcome = null;
        let passed = false;
        const route = {
          request: () => request,
          fulfill: async (reply) => { outcome = { ...reply, kind: "fulfill" }; },
          abort: async (code) => { outcome = { kind: "abort", code }; },
          fallback: async () => { passed = true; }
        };
        await entry.handler(route);
        if (passed) continue;
        if (!outcome) continue;
        const json = (() => { try { return JSON.parse(outcome.body); } catch { return null; } })();
        return { ...outcome, json };
      }
      return null;
    }
  };
}

/* ── 1. 실패 주입 ─────────────────────────────────────────────────── */

test("기본값은 500 + JSON + CORS — 실패가 '요청 차단'으로 보이지 않는다", async () => {
  const page = fakePage();
  await injectFailure(page, "/api/office/events");
  const res = await page.request(`${OFFICE_API_ORIGIN}/api/office/events?room=x`);
  assert.equal(res.kind, "fulfill");
  assert.equal(res.status, 500);
  assert.equal(res.contentType, "application/json; charset=utf-8");
  assert.equal(res.headers["access-control-allow-origin"], "*");
  assert.deepEqual(res.json, { ok: false, error: "injected_failure" });
});

test("status·body 를 지정하면 그대로 나가고 본문은 문자열화된다", async () => {
  const page = fakePage();
  await injectFailure(page, "/api/office/news-analyses", { status: 429, body: { ok: false, error: "throttled" } });
  const res = await page.request(`${OFFICE_API_ORIGIN}/api/office/news-analyses`);
  assert.equal(res.status, 429);
  assert.equal(res.body, JSON.stringify({ ok: false, error: "throttled" }));
  assert.equal(typeof res.body, "string", "본문은 문자열이어야 합니다([object Object] 금지)");
});

test("body 함수는 요청 문맥을 받는다", async () => {
  const page = fakePage();
  await injectFailure(page, "/api/office/events", {
    status: 503,
    body: ({ url }) => ({ ok: false, error: "down", path: url.pathname })
  });
  const res = await page.request(`${OFFICE_API_ORIGIN}/api/office/events`);
  assert.equal(res.status, 503);
  assert.equal(res.json.path, "/api/office/events");
});

test("abort 는 요청 자체를 끊는다 — 상태 코드가 아니라 회선 단절", async () => {
  const page = fakePage();
  await injectFailure(page, "/api/office/kakao/", { abort: "internetdisconnected", prefix: true });
  const res = await page.request(`${OFFICE_API_ORIGIN}/api/office/kakao/status`);
  assert.equal(res.kind, "abort");
  assert.equal(res.code, "internetdisconnected");

  const plain = fakePage();
  await injectFailure(plain, APPS_SCRIPT_ORIGIN, { abort: true });
  assert.equal((await plain.request(`${APPS_SCRIPT_ORIGIN}/macros/s/x/exec`)).code, "failed");
});

test("times 를 다 쓰면 공용 목이 이어 받는다 — 한 번 실패하고 다음은 성공", async () => {
  const page = fakePage();
  await mockOfficeRoutes(page, { events: { ok: true, items: [{ id: "1" }] } });
  const failure = await injectFailure(page, "/api/office/events", { status: 500, times: 1 });
  const first = await page.request(`${OFFICE_API_ORIGIN}/api/office/events`);
  const second = await page.request(`${OFFICE_API_ORIGIN}/api/office/events`);
  assert.equal(first.status, 500);
  assert.equal(second.status, 200);
  assert.equal(second.json.items.length, 1);
  assert.equal(failure.seen(), 1);
});

test("경로는 정확히 일치한다 — /events 가 /events-archive 를 삼키지 않는다", async () => {
  const page = fakePage();
  await mockOfficeRoutes(page, {});
  await injectFailure(page, "/api/office/events", { status: 500 });
  const events = await page.request(`${OFFICE_API_ORIGIN}/api/office/events`);
  const archive = await page.request(`${OFFICE_API_ORIGIN}/api/office/events-archive`);
  assert.equal(events.status, 500);
  assert.notEqual(archive.status, 500, "접미사가 붙은 경로가 함께 실패했습니다");
});

test("접미사·origin 단위 주입은 그 경로들에만 걸린다", async () => {
  const page = fakePage();
  await mockOfficeRoutes(page, {});
  await injectFailure(page, "/api/office/kakao/", { abort: "failed", prefix: true });
  assert.equal((await page.request(`${OFFICE_API_ORIGIN}/api/office/kakao/inbox?room=x`)).kind, "abort");
  assert.notEqual((await page.request(`${OFFICE_API_ORIGIN}/api/office/events`)).kind, "abort");

  const originWide = fakePage();
  await mockOfficeRoutes(originWide, {});
  await injectFailure(originWide, APPS_SCRIPT_ORIGIN, { status: 500 });
  assert.equal((await originWide.request(`${APPS_SCRIPT_ORIGIN}/macros/s/a/exec?pw=x`)).status, 500);
  assert.equal((await originWide.request(`${APPS_SCRIPT_ORIGIN}/macros/s/a/exec`)).status, 500);
  assert.equal((await originWide.request(`${OFFICE_API_ORIGIN}/api/office/status`)).status, 200);
});

test("별표 접미사는 접두 일치다", () => {
  const match = failureMatcher("/api/office/kakao/**");
  assert.equal(match(new URL(`${OFFICE_API_ORIGIN}/api/office/kakao/inbox`)), true);
  assert.equal(match(new URL(`${OFFICE_API_ORIGIN}/api/office/events`)), false);
  assert.equal(match(new URL("https://example.com/api/office/kakao/inbox")), false, "다른 origin 은 제외");
});

test("지연만 주고 응답은 공용 목에 맡긴다(passThrough)", async () => {
  const page = fakePage();
  await mockOfficeRoutes(page, { events: { ok: true, items: [] } });
  await injectFailure(page, "/api/office/events", { delayMs: 5, passThrough: true });
  const res = await page.request(`${OFFICE_API_ORIGIN}/api/office/events`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.json.items, []);
});

test("잘못된 옵션은 조용히 무시되지 않는다", async () => {
  const page = fakePage();
  await assert.rejects(() => injectFailure(page, "", {}), /경로/);
  await assert.rejects(() => injectFailure(page, "/x", { times: 0 }), /times/);
  await assert.rejects(() => injectFailure(page, "/x", { abort: "exploded" }), /abort/);
  await assert.rejects(() => injectFailure(null, "/x", {}), /page/);
});

test("여러 경로를 한 번에 걸고 한 번에 되돌린다", async () => {
  const page = fakePage();
  await mockOfficeRoutes(page, {});
  const statusOrigin = `${new URL("http://127.0.0.1:9/").origin}/data/status.enc.json`;
  const failures = await injectFailures(page, {
    [statusOrigin]: { status: 500 },
    [APPS_SCRIPT_ORIGIN]: { status: 500 }
  });
  assert.equal(failures.controls.length, 2);
  assert.equal((await page.request(statusOrigin)).status, 500);
  assert.equal((await page.request(`${APPS_SCRIPT_ORIGIN}/macros/s/x/exec`)).status, 500);
  await failures.restore();
  /* 공용 목은 origin 네 곳(오피스 본체·카톡 서브·Apps Script·GSI)에 한 벌씩 — 주입 두 개가 사라졌는지만 본다. */
  assert.equal(page.routes.length, 4, "주입 라우트가 남았습니다");
});

/* ── 2. 자산 목록 파서 ─────────────────────────────────────────────── */

const SW_VARIANTS = [
  ["var + 큰따옴표(현재 sw.js 모양)", 'var ASSETS = ["./", "./app.js?v=1", "./icon.svg"];',
    ["./", "./app.js?v=1", "./icon.svg"]],
  ["const + 작은따옴표", "const ASSETS = ['./', './index.html', './sw.js'];",
    ["./", "./index.html", "./sw.js"]],
  ["분할 선언 + 스전개", [
    "const CORE = [\"./\", './index.html'];",
    "const ASSETS = [",
    "  ...CORE, // 기본 문서",
    "  './app.js?v=2',",
    "  \"./data/status.enc.json\"",
    "];"
  ].join("\n"), ["./", "./index.html", "./app.js?v=2", "./data/status.enc.json"]],
  ["concat·push 로 덧붙임", [
    "let ASSETS = ['./'];",
    "ASSETS = ASSETS.concat(['./app.js']);",
    "ASSETS.push(['./icon.png']);"
  ].join("\n"), ["./", "./app.js", "./icon.png"]],
  ["주석 속 문자열은 자산이 아니다", 'var ASSETS = ["./a.js"] /* "fake.css" */; // "fake.png"',
    ["./a.js"]]
];

for (const [label, source, expected] of SW_VARIANTS) {
  test(`자산 목록 파서 — ${label}`, () => {
    assert.deepEqual(assetPaths(source), expected);
  });
}

test("자산 목록을 읽지 못하면 조용히 빈 목록이 되지 않는다", () => {
  assert.throws(() => assetPaths("self.addEventListener('install', () => {});"), /ASSETS/);
  assert.throws(() => assetPaths("var ASSETS = [];"), /자산 경로/);
  assert.throws(() => assetPaths(""), /ASSETS/);
});

test("확장자 판정은 쿼리·해시를 뺀다", () => {
  const source = 'const ASSETS = ["./app.js?v=20261206gc131", "./styles.css#x", "./icon.svg"];';
  assert.deepEqual([...assetExtensions(source)].sort(), [".css", ".js", ".svg"]);
});

test("MIME 표에 없는 확장자는 이름을 대며 던진다 — 조용한 octet-stream 금지", () => {
  const root = mkdtempSync(join(tmpdir(), "gc-round58-"));
  writeFileSync(join(root, "sw.js"), 'const ASSETS = ["./index.html", "./font.woff3"];', "utf8");
  const missing = missingMimeExtensions(readFileSync(join(root, "sw.js"), "utf8"));
  assert.deepEqual(missing, [".woff3"]);
  assert.throws(() => assertAssetMimeCoverage(root), /\.woff3/);
});

test("const 로 선언한 sw.js 도 목 서버를 띄운다", async () => {
  const root = mkdtempSync(join(tmpdir(), "gc-round58-"));
  mkdirSync(join(root, "data"), { recursive: true });
  writeFileSync(join(root, "index.html"), "<!doctype html><title>t</title>", "utf8");
  writeFileSync(join(root, "sw.js"), 'const ASSETS = ["./", "./index.html"];', "utf8");
  const started = await startStatusServer(null, { root });
  try {
    const res = await fetch(started.url);
    assert.equal(res.status, 200);
  } finally {
    await new Promise((resolve) => started.server.close(resolve));
  }
});

test("제품 sw.js 의 캐시 목록은 MIME 표로 모두 덮인다", () => {
  const exts = assertAssetMimeCoverage();
  assert.ok(exts.has(".js") && exts.has(".css") && exts.has(".png"));
});

/* ── 3. 손수 적은 라우트·헤더가 다시 늘지 않는다 ───────────────────── */

function testSources() {
  return readdirSync(TESTS).filter((name) => name.endsWith(".test.mjs"))
    .map((name) => ({ name, source: readFileSync(join(TESTS, name), "utf8") }));
}

test("테스트 파일에 손수 건 Apps Script 라우트가 없다", () => {
  const offenders = testSources()
    .filter(({ name }) => name !== "round58-simplify.test.mjs")
    .filter(({ source }) => /page\.route\(\s*[`"']https:\/\/script\.google\.com/.test(source))
    .map(({ name }) => name);
  assert.deepEqual(offenders, [], "Apps Script 목은 `mockOfficeRoutes` 옵션으로 옮기세요: " + offenders.join(", "));
});

test("테스트 파일이 CORS 헤더를 손으로 적지 않는다", () => {
  const offenders = testSources()
    .filter(({ source }) => /"access-control-allow-origin"\s*:\s*"\*"/.test(source))
    .map(({ name }) => name);
  assert.deepEqual(offenders, [], "CORS 는 목·실패 주입 헬퍼가 붙입니다: " + offenders.join(", "));
});

test("테스트 파일이 실패 응답을 손으로 조립하지 않는다", () => {
  const offenders = testSources()
    .filter(({ source }) => /route\.fulfill\(\{[^}]*status:\s*(?:4\d\d|5\d\d)/.test(source))
    .map(({ name }) => name);
  assert.deepEqual(offenders, [], "`injectFailure(...)` 를 쓰세요: " + offenders.join(", "));
});

test("GSI 스텁 본문은 목 헬퍼가 정본이다", () => {
  const offenders = testSources()
    .filter(({ name }) => name !== "round58-simplify.test.mjs")
    .filter(({ source }) => source.includes("gsi stubbed"))
    .map(({ name }) => name);
  assert.deepEqual(offenders, [], "GSI 스텁은 `mockOfficeRoutes` 가 겁니다: " + offenders.join(", "));
  assert.equal(GSI_STUB, "/* gsi stubbed */");
});
