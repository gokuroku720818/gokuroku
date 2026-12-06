import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { startOfficeRun } from "./lib/office-run.mjs";
import { assertCacheVersions } from "./lib/cache-version.mjs";
import { injectFailure } from "./lib/failure.mjs";
import {
  instrumentRoutes, routeChain, routeTrace, routeUndecidable, trackRoute, OFFICE_API_ORIGIN
} from "./lib/route-registry.mjs";
import { checkGenerated, contractPayload } from "../scripts/gen-contract-module.mjs";
import { selfCheck, CONTRACT_REL, REPO_ROOT } from "../scripts/contract-selfcheck.mjs";

/* Round 63 — 3단계 [실전성·완성도] 16사이클.

   이 파일이 고정하는 계약
   1. 화면 상수는 계약에서 **생성한** `contract-generated.js` 하나다 — index.html 이 app.js 앞에 싣고,
      sw.js 가 같은 버전으로 캐시하며, app.js 에 손 사본이 없다. 캐시는 gc136/sw236.
   2. 배포 상태 변화는 **바뀐 순간** 알린다 — `degraded` 로 들어갈 때·정상으로 돌아올 때 토스트,
      `empty_window` 는 장애가 아니므로 조용히 이력에만 남는다. 설정 화면은 최근 이력을 보여 준다.
   3. 라우트 장부는 **층**과 **`route.fallback()` 사슬**을 본다 — 페이지 규칙과 context 규칙은
      서로 다른 층이라 겹침으로 던지지 않고, 폴백한 규칙은 `answered` 로 세지 않는다.
   4. 실데이터 E2E — 스냅샷·백엔드를 거친 `/api/office/events` 응답(한 자리 시가 두 자리로 온 값)을
      화면이 그대로 그린다. 네이버 워커 키가 필요한 경로는 브라우저가 부르지 않는다.
 */

const app = await readFile(join(REPO_ROOT, "app.js"), "utf8");
const html = await readFile(join(REPO_ROOT, "index.html"), "utf8");
const sw = await readFile(join(REPO_ROOT, "sw.js"), "utf8");
const contract = JSON.parse(await readFile(join(REPO_ROOT, CONTRACT_REL), "utf8"));
const fixtureText = await readFile(join(REPO_ROOT, "tests", "fixtures", "round63-office-events.json"), "utf8");
const fixture = JSON.parse(fixtureText);

// ── 0. 배선·캐시 ─────────────────────────────────────────────────────
test("캐시 버전이 gc136/sw236 이상이고 생성 모듈을 세 파일이 같은 버전으로 가리킨다", async () => {
  const v = await assertCacheVersions(assert, { minGc: 136, minSw: 236, label: "round63" });
  assert.ok(v.gc >= 136, v.asset);
  assert.ok(v.swVersion >= 236, v.swCache);
  assert.match(html, new RegExp(`contract-generated\\.js\\?v=${v.asset}`), "index.html 이 생성 모듈을 싣지 않습니다");
  assert.match(sw, new RegExp(`contract-generated\\.js\\?v=${v.asset}`), "sw.js 가 생성 모듈을 캐시하지 않습니다");
  assert.ok(
    html.indexOf("contract-generated.js") < html.indexOf("app.js?v="),
    "생성 모듈은 app.js **앞**에 실려야 한다"
  );
});

test("contract-generated.js 는 계약에서 만든 바이트 그대로다", () => {
  const result = checkGenerated(REPO_ROOT);
  assert.equal(result.ok, true, result.problems.join("\n"));
  const payload = result.payload;
  assert.equal(payload.version, contract.version);
  assert.equal(payload.core_sha256, contract.fingerprint.value);
  assert.deepEqual(payload.office_health_alerts, contractPayload(contract).office_health_alerts);
  assert.deepEqual(selfCheck({ repo: REPO_ROOT }).problems, []);
});

test("계약 v8 의 알림 정책 — degraded 만 알리고 empty_window 는 조용하다", () => {
  assert.ok(contract.version >= 7, "계약 v7 이상이어야 합니다: " + contract.version);
  const alerts = contract.office_health.alerts;
  assert.deepEqual(alerts.notify_states, ["degraded"]);
  assert.deepEqual(alerts.recover_states, ["ok"]);
  assert.deepEqual(alerts.quiet_states, ["empty_window"]);
  assert.ok(Number.isInteger(alerts.history_max) && alerts.history_max >= 1);
  assert.ok(Number.isInteger(alerts.error_history_max) && alerts.error_history_max >= 1);
});

// ── 1. 상태 변화 토스트·이력 (실브라우저) ──────────────────────────────
test("degraded 로 들어갈 때·정상으로 돌아올 때 토스트, empty_window 는 조용히 이력만", async () => {
  let health = { office_health_state: "ok", office_health_reason: "ok" };
  const run = await startOfficeRun();
  try {
    await run.mock({
      statusKey: "round63-health",
      appsScript: () => ({ ok: false, error: "unauthorized" }),
      handlers: { "/health": () => ({ status: "ok", ...health }) }
    });
    await run.open({ e2e: true });
    await run.page.evaluate(() => {
      sessionStorage.setItem("jabis-office-google-session", "round63-health-token");
      sessionStorage.setItem("jabis-office-pass", "google-session");
      localStorage.removeItem("jabis-office-health-history-v1");
    });
    await run.page.reload({ waitUntil: "networkidle" });
    await run.page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
    await run.page.waitForFunction(() => window.__office && window.__office.health().state === "ok");
    assert.equal(await run.page.evaluate(() => window.__office.toast().seq), 0, "정상 첫 관측은 조용하다");

    await run.page.click('[data-screen="chat"]');
    await run.page.waitForSelector("#b-cfg-btn");
    await run.page.click("#b-cfg-btn");

    health = { office_health_state: "degraded", office_health_reason: "collect_failed" };
    await run.page.evaluate(() => window.__office.refreshHealth());
    await run.page.waitForFunction(() => window.__office.health().state === "degraded");
    await run.page.waitForFunction(() => window.__office.toast().code === "office_health_degraded");
    assert.match(await run.page.$eval("#b-cfg-health", (el) => el.textContent), /처리 실패\(collect_failed\)/);
    assert.match(await run.page.$eval("#b-cfg-health-history", (el) => el.textContent), /이상\(collect_failed\)/);

    /* empty_window — 장애가 아니다. 이력에는 남지만 토스트는 늘지 않는다. */
    const beforeSeq = await run.page.evaluate(() => window.__office.toast().seq);
    health = { office_health_state: "empty_window", office_health_reason: "no_active_markers" };
    await run.page.evaluate(() => window.__office.refreshHealth());
    await run.page.waitForFunction(() => window.__office.health().state === "empty_window");
    assert.equal(await run.page.evaluate(() => window.__office.toast().seq), beforeSeq, "empty_window 는 토스트를 띄우지 않는다");
    assert.match(await run.page.$eval("#b-cfg-health-history", (el) => el.textContent), /장애 아님/);

    /* degraded → ok 는 복구 알림. */
    health = { office_health_state: "degraded", office_health_reason: "split_failed" };
    await run.page.evaluate(() => window.__office.refreshHealth());
    await run.page.waitForFunction(() => window.__office.health().state === "degraded");
    health = { office_health_state: "ok", office_health_reason: "ok" };
    await run.page.evaluate(() => window.__office.refreshHealth());
    await run.page.waitForFunction(() => window.__office.toast().code === "office_health_recovered");
    assert.ok((await run.page.evaluate(() => window.__office.health().history)) <= 5, "이력 상한은 계약 history_max(5)");
  } finally {
    await run.close();
  }
});

// ── 2. 라우트 장부 — 층·폴백 사슬 ─────────────────────────────────────
/* 층 판정은 scope 모양으로 한다(`goto`=page, `newPage`=context). 가짜 scope 도 같은 모양을 갖춘다. */
function fakeScope(layer = "page") {
  const routes = [];
  const scope = {
    routes,
    route: async (pattern, handler) => { routes.push({ pattern, handler }); },
    unroute: async () => {}
  };
  if (layer === "page") scope.goto = async () => {};
  else scope.newPage = async () => {};
  return scope;
}

test("페이지 규칙과 context 규칙은 다른 층 — 넓은 context 규칙이 페이지 규칙을 가리지 않는다", async () => {
  const contextScope = fakeScope("context");
  const pageScope = fakeScope("page");
  instrumentRoutes(contextScope);
  instrumentRoutes(pageScope);
  await trackRoute(contextScope, `${OFFICE_API_ORIGIN}/**`, () => {});
  /* 같은 층이었다면 던졌을 넓은 규칙이 다른 층(page)에 있어도 정상이다. */
  await trackRoute(pageScope, `${OFFICE_API_ORIGIN}/api/office/events`, () => {});
  assert.deepEqual(routeTrace(pageScope).map((entry) => entry.layer), ["page"]);
  assert.deepEqual(routeTrace(contextScope).map((entry) => entry.layer), ["context"]);
});

test("route.fallback() 은 사슬로 남는다 — 폴백한 규칙은 answered 로 세지 않는다", async () => {
  const scope = fakeScope();
  instrumentRoutes(scope);
  await trackRoute(scope, `${OFFICE_API_ORIGIN}/**`, () => {});
  const control = await injectFailure(scope, "/api/office/events", { sequence: [{ status: 500 }, "pass"] });
  const [broad, narrow] = scope.routes.map((entry) => entry.handler);

  const fallbackRoute = { request: () => ({ url: () => `${OFFICE_API_ORIGIN}/api/office/events` }), fulfill: async () => {}, fallback: async () => {} };
  /* 1번: 주입 규칙이 500 으로 답한다. 2번: 폴백 → 공용 목(넓은 규칙)이 답한다. */
  await narrow(fallbackRoute);
  await narrow(fallbackRoute);
  await broad(fallbackRoute);
  const trace = control.trace();
  assert.equal(trace.length, 1, JSON.stringify(trace));
  assert.equal(trace[0].layer, "page");
  assert.equal(trace[0].calls, 2);
  assert.equal(trace[0].fallbacks, 1, "두 번째 요청은 route.fallback() 으로 넘어갔다");
  assert.equal(trace[0].answered, 1);
  assert.equal(control.fallbacks, 1);
});

test("정규식 패턴은 판정해 사슬에 올리고, 파일 글롭은 판정 불가로 밝히며 handler 실행은 센다", async () => {
  /* Round 65 — 예전에는 정규식도 장부에서 조용히 사라져 "안 걸었다"와 구분되지 않았다. 정규식은
     전체 URL 에 시험할 수 있으므로 판정 가능하고, 판정할 수 없는 패턴은 이유와 함께 남긴다. */
  const scope = fakeScope();
  instrumentRoutes(scope);
  let calls = 0;
  await scope.route(/\/api\/office\/events$/, () => { calls += 1; });
  const trace = routeTrace(scope);
  assert.equal(trace.length, 1, "정규식 규칙이 장부에 없습니다");
  assert.equal(trace[0].spec, "/\\/api\\/office\\/events$/");
  assert.equal(routeChain(scope, `${OFFICE_API_ORIGIN}/api/office/events`).length, 1);
  assert.deepEqual(routeChain(scope, `${OFFICE_API_ORIGIN}/api/office/other`), []);
  await scope.route("**/*.png", () => {});
  const undecidable = routeUndecidable(scope);
  assert.equal(undecidable.length, 1);
  assert.equal(undecidable[0].spec, "**/*.png");
  assert.equal(undecidable[0].reason, "file_glob");
  await scope.routes[0].handler({ request: () => ({ url: () => "x" }) });
  assert.equal(calls, 1);
});

// ── 3. 실데이터 E2E — 스냅샷·백엔드 응답을 화면이 그린다 ────────────────
test("E2E: 한 자리 시가 스냅샷·백엔드를 거쳐 화면에 08:26 으로 도착한다", async () => {
  /* 픽스처는 실제 파이프라인으로 만들었다 — 시트 Events 행(한 자리 시) → snapshot.py
     `parse_events` → `events.json` → 백엔드 `/api/office/events`(aiohttp TestClient) 응답.
     다시 만들려면 `tests/fixtures/round63-office-events.json` 의 provenance 주석을 참고한다. */
  for (const item of fixture.items) {
    if (item.updated_at) assert.match(item.updated_at, /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/, "화면은 정규 시각만 받는다");
  }
  assert.equal(fixture.updated_at, "2026-12-06 08:26:00", "한 자리 시가 두 자리로 보정되어야 한다");

  const run = await startOfficeRun();
  try {
    await run.mock({
      statusKey: "round63-e2e",
      appsScript: () => ({ ok: false, error: "unauthorized" }),
      events: fixture
    });
    await run.open({ e2e: true });
    await run.page.evaluate(() => {
      sessionStorage.setItem("jabis-office-google-session", "round63-e2e-token");
      sessionStorage.setItem("jabis-office-pass", "google-session");
    });
    await run.page.reload({ waitUntil: "networkidle" });
    await run.page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
    /* 잠금이 풀린 뒤 경품 카드만 새로 읽는다 — 부팅 자동 로드는 status 복호화 뒤에만 돈다(테스트 봉투는 못 푼다). */
    await run.page.click("#dash-events-refresh");
    await run.page.waitForFunction(() => /08:26:00/.test(document.querySelector("#dash-events-note")?.textContent || ""));
    assert.match(await run.page.$eval("#dash-events-note", (el) => el.textContent), /기준 2026-12-06 08:26:00/);
    assert.match(await run.page.$eval("#dash-events-list", (el) => el.textContent), /착한퀴즈/);
  } finally {
    await run.close();
  }
});

test("브라우저는 네이버 워커 키가 필요한 경로를 부르지 않는다", () => {
  assert.doesNotMatch(app, /\/api\/naver/, "워커 키는 브라우저로 내보내지 않는다 — 워커/브리지가 직접 읽는다");
});
