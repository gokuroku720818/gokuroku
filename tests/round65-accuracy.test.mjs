import test from "node:test";
import assert from "node:assert/strict";

import { startOfficeRun } from "./lib/office-run.mjs";
import { assertCacheVersions } from "./lib/cache-version.mjs";
import { expectText } from "./lib/stable-text.mjs";
import {
  OFFICE_API_ORIGIN,
  instrumentRoutes,
  routeChain,
  routeChainReport,
  routeStalls,
  routeSummary,
  routeUndecidable,
  trackRoute
} from "./lib/route-registry.mjs";

/* Round 65 — 1단계 [정확성·논리] 16사이클.

   이 파일이 고정하는 계약
   1. `/health` 의 서버 관측 시각(`office_health_at`)이 이력의 시각이 된다 — 클라이언트 시계에만
      기대지 않는다. 범위를 크게 벗어난 서버 시각은 버리고 클라이언트 시각으로 물러난다.
   2. 클라이언트가 본 실패는 성공 상태와 구분해 이력에 남는다 — 응답 모양 오류 · 서버 응답 없음 ·
      서버 오류(HTTP). `empty_window`(표식 0개, 장애 아님)와 문구도 섞이지 않는다.
   3. 폴링 요청이 진행 중일 때 들어온 새 요청은 콜백을 즉시 부르지 않고 대기시킨다 — 다음 간격이
      아직 끝나지 않은 요청 위에서 앞당겨지지 않는다.
   4. 라우트 장부: 정규식은 판정해 사슬에 올리고, 판정 불가(함수·파일 글롭)는 이유와 함께 밝힌다.
      답도 폴백도 없이 끝난 핸들러의 요청은 `stalled` 로 드러난다.
 */

const HEALTH_HISTORY_KEY = "jabis-office-health-history-v1";

async function unlock(page, token) {
  await page.addInitScript((value) => {
    try {
      sessionStorage.setItem("jabis-office-google-session", value);
      sessionStorage.setItem("jabis-office-pass", "google-session");
    } catch {
      /* 저장소가 막힌 화면 — 잠금 상태로 남는다(테스트가 바로 실패한다). */
    }
  }, token);
}

async function openWith(run, health) {
  await run.mock({
    statusKey: "round65-health",
    appsScript: () => ({ ok: false, error: "unauthorized" }),
    handlers: { "/health": () => ({ status: "ok", ...health() }) }
  });
  await run.open({ e2e: true });
  await run.page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
  await run.page.waitForFunction(() => window.__office && window.__office.ready);
}

function kstIso(ms) {
  const shifted = new Date(ms + 9 * 60 * 60 * 1000);
  return shifted.toISOString().replace("Z", "+09:00");
}

test("캐시 버전은 gc141/sw241 이다", async () => {
  const v = await assertCacheVersions(assert, { minGc: 141, minSw: 241, label: "round65" });
  assert.equal(v.gc, 141);
  assert.equal(v.swVersion, 241);
});

// ── 1. 서버 관측 시각 ────────────────────────────────────────────────
test("서버가 준 관측 시각(office_health_at)이 이력의 시각이 된다", async () => {
  let health = { office_health_state: "degraded", office_health_reason: "collect_failed" };
  const serverAt = Date.now() - 30 * 1000;
  const run = await startOfficeRun();
  try {
    await unlock(run.page, "round65-server-time");
    await openWith(run, () => health);
    await run.page.waitForFunction(() => window.__office.health().state === "degraded");

    health = { office_health_state: "ok", office_health_reason: "ok", office_health_at: kstIso(serverAt) };
    await run.page.evaluate(() => window.__office.refreshHealth());
    await run.page.waitForFunction(() => window.__office.health().state === "ok");

    const history = await run.page.evaluate(() => window.__office.healthHistory());
    const entry = history.find((item) => item.state === "ok");
    assert.ok(entry, JSON.stringify(history));
    assert.equal(entry.at, serverAt, "서버 시각 대신 클라이언트 시각을 썼습니다");
    assert.ok(Math.abs(Date.now() - serverAt) > 20 * 1000, "테스트 기준 시각이 너무 가깝습니다");
  } finally {
    await run.close();
  }
});

test("범위를 크게 벗어난 서버 시각은 믿지 않고 클라이언트 시각으로 물러난다", async () => {
  let health = { office_health_state: "degraded", office_health_reason: "collect_failed" };
  const run = await startOfficeRun();
  try {
    await unlock(run.page, "round65-server-time-far");
    await openWith(run, () => health);
    await run.page.waitForFunction(() => window.__office.health().state === "degraded");

    health = {
      office_health_state: "empty_window",
      office_health_reason: "no_active_markers",
      office_health_at: "2099-01-01T00:00:00+09:00"
    };
    const before = Date.now();
    await run.page.evaluate(() => window.__office.refreshHealth());
    await run.page.waitForFunction(() => window.__office.health().state === "empty_window");
    const entry = (await run.page.evaluate(() => window.__office.healthHistory()))
      .find((item) => item.state === "empty_window");
    assert.ok(entry, "empty_window 관측이 이력에 없습니다");
    assert.ok(entry.at >= before - 1000 && entry.at <= Date.now() + 1000, `이상한 시각: ${entry.at}`);
  } finally {
    await run.close();
  }
});

// ── 2. 실패 종류 구분 · empty_window 문구 ────────────────────────────
test("모양 오류·서버 응답 없음·서버 오류는 서로 다른 문구와 이력으로 남는다", async () => {
  let health = { office_health_state: "empty_window", office_health_reason: "no_active_markers" };
  const run = await startOfficeRun();
  try {
    await unlock(run.page, "round65-failure-kinds");
    await openWith(run, () => health);
    await run.page.waitForFunction(() => window.__office.health().state === "empty_window");
    await run.page.click('[data-screen="chat"]');
    await run.page.waitForSelector("#b-cfg-btn");
    await run.page.click("#b-cfg-btn");
    const readText = () => run.page.$eval("#b-cfg-health", (el) => el.textContent);
    await expectText(run.page, "#b-cfg-health", /표식 없음 · 장애 아님/);

    /* 1) 응답은 왔지만 계약 모양이 아니다. */
    health = { status: "ok" };
    await run.page.evaluate(() => window.__office.refreshHealth());
    await run.page.waitForFunction(() => /응답 모양이 계약과 다릅니다/.test(document.querySelector("#b-cfg-health")?.textContent || ""));
    assert.doesNotMatch(await readText(), /장애 아님/, "모양 오류가 empty_window 문구와 섞였습니다");

    /* 2) 회선 단절 — 응답 자체가 없다. */
    const aborted = await run.fail("/health", { abort: true });
    await run.page.evaluate(() => window.__office.refreshHealth());
    await run.page.waitForFunction(() => /서버 응답 없음/.test(document.querySelector("#b-cfg-health")?.textContent || ""));
    await aborted.restore();

    /* 3) 서버가 오류 코드로 답한다. */
    const failed = await run.fail("/health", { status: 503 });
    await run.page.evaluate(() => window.__office.refreshHealth());
    await run.page.waitForFunction(() => /서버가 오류로 답했습니다/.test(document.querySelector("#b-cfg-health")?.textContent || ""));
    await failed.restore();

    const history = await run.page.evaluate(() => window.__office.healthHistory());
    const errors = history.filter((item) => item.error).map((item) => item.error);
    assert.deepEqual(errors, ["shape", "network", "http"], JSON.stringify(history));
    assert.ok(history.some((item) => item.state === "empty_window" && item.error === ""), JSON.stringify(history));
  } finally {
    await run.close();
  }
});

// ── 3. 폴링 중첩 — 간격이 앞당겨지지 않는다 ──────────────────────────
test("요청이 진행 중일 때 겹친 폴링은 요청 하나로 합쳐지고, 다음 간격은 끝난 뒤에 센다", async () => {
  let requests = 0;
  const base = 10 * 60 * 1000;
  let slow = false;
  const run = await startOfficeRun();
  try {
    await unlock(run.page, "round65-poll-overlap");
    await run.mock({
      statusKey: "round65-overlap",
      appsScript: () => ({ ok: false, error: "unauthorized" }),
      handlers: {
        "/health": async () => {
          requests += 1;
          if (slow) await new Promise((resolve) => setTimeout(resolve, 450));
          return { status: "ok", office_health_state: "ok", office_health_reason: "ok" };
        }
      }
    });
    await run.open({ e2e: true });
    await run.page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
    await run.page.waitForFunction(() => window.__office && window.__office.ready);
    await run.page.waitForFunction(() => window.__office.health().checked === true);
    const before = requests;
    slow = true;
    const startedAt = Date.now();
    await run.page.evaluate(() => {
      window.__office.tickHealth();
      window.__office.tickHealth();
    });
    /* 요청이 끝나고 콜백이 다음 타이머를 잡을 때까지 기다린다. */
    await run.page.waitForFunction((t0) => window.__office.healthPoll().lastAt >= t0, startedAt);
    await run.page.waitForTimeout(700);
    const poll = await run.page.evaluate(() => window.__office.healthPoll());
    assert.equal(requests, before + 1, "겹친 폴링이 요청을 두 번 보냈습니다");
    assert.ok(
      poll.nextAt - poll.lastAt >= 450 + base * 0.9,
      `다음 간격이 요청이 끝나기 전부터 세어졌습니다: ${JSON.stringify(poll)}`
    );
    assert.equal(poll.scheduled, true);
  } finally {
    await run.close();
  }
});

// ── 4. 라우트 장부 — 판정 불가 표시 · stalled ────────────────────────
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

function fakeRoute(url) {
  const calls = { fulfill: 0, fallback: 0, abort: 0 };
  return {
    calls,
    request: () => ({ url: () => url }),
    fulfill: async () => { calls.fulfill += 1; },
    abort: async () => { calls.abort += 1; },
    fallback: async () => { calls.fallback += 1; }
  };
}

test("정규식 규칙은 사슬에 오르고, 함수·파일 글롭은 이유와 함께 판정 불가로 밝힌다", async () => {
  const scope = fakeScope();
  instrumentRoutes(scope);
  const regex = /\/api\/office\/events$/;
  await trackRoute(scope, regex, (route) => route.fulfill());
  await trackRoute(scope, "**/*.png", () => {});
  const fn = (url) => url.pathname === "/api/office/events";
  await trackRoute(scope, fn, () => {});

  const hit = `${OFFICE_API_ORIGIN}/api/office/events`;
  assert.deepEqual(routeChain(scope, hit).map((entry) => entry.spec), [String(regex)]);
  /* `g` 플래그가 없어도 두 번 판정해 같은 답이어야 한다(정규식 lastIndex 오염 방지). */
  assert.equal(routeChain(scope, hit).length, 1);
  assert.deepEqual(routeChain(scope, `${OFFICE_API_ORIGIN}/api/other`), []);

  const report = routeChainReport(scope, hit);
  assert.equal(report.chain.length, 1);
  assert.deepEqual(report.undecidable.map((entry) => entry.reason).sort(), ["file_glob", "function_pattern"]);
  assert.deepEqual(report.undecidable.map((entry) => entry.spec).sort(), ["**/*.png", "[function fn]"]);

  const controls = routeUndecidable(scope);
  const fileEntry = controls.find((entry) => entry.spec === "**/*.png");
  assert.ok(fileEntry, JSON.stringify(controls));
  await scope.routes[1].handler(fakeRoute(hit));
  const after = routeUndecidable(scope).find((entry) => entry.spec === "**/*.png");
  assert.equal(after.calls, 1, "판정 불가 규칙의 실행도 세야 합니다");
});

test("답도 폴백도 없이 끝난 핸들러는 stalled 로 드러난다", async () => {
  const scope = fakeScope();
  instrumentRoutes(scope);
  await trackRoute(scope, `${OFFICE_API_ORIGIN}/api/office/events`, () => {});
  const [entry] = scope.routes;
  await entry.handler(fakeRoute(`${OFFICE_API_ORIGIN}/api/office/events`));

  const summary = routeSummary(scope);
  assert.equal(summary.calls, 1);
  assert.equal(summary.answered, 0);
  assert.equal(summary.fallbacks, 0);
  assert.equal(summary.inFlight, 0);
  assert.equal(summary.stalled, 1, JSON.stringify(summary));
  assert.deepEqual(routeStalls(scope).map((item) => item.spec), [`${OFFICE_API_ORIGIN}/api/office/events`]);
  const chain = routeChain(scope, `${OFFICE_API_ORIGIN}/api/office/events`);
  assert.equal(chain[0].stalled, 1);
});

test("던진 핸들러도 stalled, 답한 핸들러는 stalled 0 이다", async () => {
  const scope = fakeScope();
  instrumentRoutes(scope);
  await trackRoute(scope, `${OFFICE_API_ORIGIN}/api/office/events`, () => { throw new Error("boom"); });
  await trackRoute(scope, `${OFFICE_API_ORIGIN}/api/office/status`, (route) => route.fulfill());
  const erroring = fakeRoute(`${OFFICE_API_ORIGIN}/api/office/events`);
  const answering = fakeRoute(`${OFFICE_API_ORIGIN}/api/office/status`);

  let thrown = null;
  try {
    await scope.routes[0].handler(erroring);
  } catch (error) {
    thrown = error;
  }
  assert.equal(thrown && thrown.message, "boom", "핸들러 예외가 그대로 전달되지 않았습니다");
  await scope.routes[1].handler(answering);

  const bySpec = Object.fromEntries(routeChainReport(scope, `${OFFICE_API_ORIGIN}/api/office/events`).chain.map((item) => [item.spec, item]));
  assert.equal(bySpec[`${OFFICE_API_ORIGIN}/api/office/events`].stalled, 1);
  const statusChain = routeChain(scope, `${OFFICE_API_ORIGIN}/api/office/status`);
  assert.equal(statusChain[0].answered, 1);
  assert.equal(statusChain[0].stalled, 0);
  assert.deepEqual(routeStalls(scope).map((item) => item.spec), [`${OFFICE_API_ORIGIN}/api/office/events`]);
});

test("영원히 resolve 하지 않는 핸들러의 inFlight 잔류를 오래 머문 것으로 탐지한다", async () => {
  const scope = fakeScope();
  instrumentRoutes(scope);
  await trackRoute(scope, `${OFFICE_API_ORIGIN}/api/office/events`, () => new Promise(() => {}));
  scope.routes[0].handler(fakeRoute(`${OFFICE_API_ORIGIN}/api/office/events`));
  await new Promise((resolve) => setTimeout(resolve, 40));
  const stalls = routeStalls(scope, { staleMs: 10 });
  assert.equal(stalls.length, 1, JSON.stringify(stalls));
  assert.equal(stalls[0].reason, "in_flight");
  assert.equal(stalls[0].inFlight, 1);
  assert.equal(stalls[0].stalled, 0);
  assert.deepEqual(routeStalls(scope, { staleMs: 60 * 1000 }), [], "아직 신선한 요청을 잔류로 셌습니다");
});

test("지연 응답 중에는 inFlight, 응답하면 stalled 없이 정리된다", async () => {
  const scope = fakeScope();
  instrumentRoutes(scope);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await trackRoute(scope, `${OFFICE_API_ORIGIN}/api/office/events`, async (route) => {
    await gate;
    await route.fulfill();
  });
  const route = fakeRoute(`${OFFICE_API_ORIGIN}/api/office/events`);
  const pending = scope.routes[0].handler(route);
  let summary = routeSummary(scope);
  assert.equal(summary.inFlight, 1);
  assert.equal(summary.stalled, 0);
  release();
  await pending;
  summary = routeSummary(scope);
  assert.equal(summary.inFlight, 0);
  assert.equal(summary.stalled, 0);
  assert.equal(summary.answered, 1);
});
