import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

import { launchBrowser } from "./lib/shared-browser.mjs";
import { mockOfficeRoutes, OFFICE_API_ORIGIN, APPS_SCRIPT_ORIGIN } from "./lib/office-mocks.mjs";
import {
  injectFailure,
  injectFailures,
  normalizeSequenceStep,
  failureMatcher
} from "./lib/failure.mjs";
import { isPageClosedError } from "./lib/page-gone.mjs";
import { startStatusServer } from "./lib/status-server.mjs";

/* Round 59 — 3단계 [실전성·완성도] 15사이클: 실패 주입의 "실패 뒤 성공"을 시퀀스로, 닫힌 페이지를 조용히.

   Round 58 은 실패 주입을 한 입구로 모았지만 두 가지가 테스트마다 손으로 남아 있었다.

   1. **실패 뒤 성공** — `times` 는 그 경로의 소진 횟수 하나뿐이라 `[500, 200]` 같은 "요청마다 다른
      답"은 `handlers` 안의 지역 토글로 되돌아갔다. 경로가 둘이면 카운터도 둘이어야 하는데
      (`status` 만 한 번 실패하고 `events` 는 아직 첫 실패를 써야 함), 한 카운터를 나눠 쓰는
      시나리오는 표현할 수 없었다.
   2. **닫힌 페이지** — `tasks` 가 늦게 답하는 사이 테스트가 페이지를 닫으면 `route.fulfill` 이
      "Target page … has been closed" 로 던진다. 제품 결함이 아니라 테스트가 만든 상태인데,
      그 거부가 테스트 프로세스를 실패시켰다.

   이 파일이 고정하는 계약:
   - `sequence: [500, 200]` — 첫 요청 500, 다음 200(공용 목), 다 쓰면 공용 목.
   - 단계 객체(`times`·`delayMs`·`abort`·`passThrough`)와 `"pass"`.
   - `path` 배열은 **경로별 소진 카운터** — 각자 처음부터, `counts`/`seen(path)` 로 확인.
   - 닫힌 페이지의 응답 실패는 삼킨다(`settleRoute`).
   - 잘못된 시퀀스(빈 배열·모르는 키·잘못된 상태 코드)는 조용히 무시하지 않고 던진다.
 */

async function withPage(run) {
  const { server, url } = await startStatusServer();
  const browser = await launchBrowser();
  const page = await browser.newPage();
  /* 앱을 띄우지 않는다 — 화면이 스스로 보내는 요청이 시퀀스 단계를 미리 소진하면 안 된다. */
  await page.goto(`${url}manifest.json`, { waitUntil: "domcontentloaded" });
  try {
    return await run(page);
  } finally {
    if (!page.isClosed()) await page.close();
    await browser.close();
    await server.close();
  }
}

function fetchJson(page, target) {
  return page.evaluate(async (url) => {
    const response = await fetch(url, { cache: "no-store" });
    let body = null;
    try { body = await response.json(); } catch { body = null; }
    return { status: response.status, body };
  }, target);
}

const STATUS_URL = `${OFFICE_API_ORIGIN}/api/office/status`;
const EVENTS_URL = `${OFFICE_API_ORIGIN}/api/office/events`;

/* ── 시퀀스 ──────────────────────────────────────────────────────── */

test("sequence [500, 200] — 첫 요청만 실패하고 다음은 공용 목이 답한다", async () => {
  await withPage(async (page) => {
    await mockOfficeRoutes(page, {});
    const control = await injectFailure(page, "/api/office/status", { sequence: [500, 200] });
    const first = await fetchJson(page, STATUS_URL);
    const second = await fetchJson(page, STATUS_URL);
    assert.equal(first.status, 500, "첫 요청은 주입한 500");
    assert.deepEqual(first.body, { ok: false, error: "injected_failure" });
    assert.equal(second.status, 200, "둘째 요청은 공용 목의 정상 응답");
    assert.equal(second.body.ok, true);
    assert.equal(control.count, 2, "실제로 소비한 단계 수");
    assert.equal(control.seen(), 2);
  });
});

test("시퀀스를 다 쓰면 그 뒤 요청은 계속 공용 목이 받는다(무한 실패 아님)", async () => {
  await withPage(async (page) => {
    await mockOfficeRoutes(page, {});
    const control = await injectFailure(page, "/api/office/status", { sequence: [503] });
    assert.equal((await fetchJson(page, STATUS_URL)).status, 503);
    assert.equal((await fetchJson(page, STATUS_URL)).status, 200);
    assert.equal((await fetchJson(page, STATUS_URL)).status, 200);
    assert.equal(control.count, 1, "단계 하나만 소비");
  });
});

test("객체 단계 — times 반복·pass·delayMs 를 차례로 적용한다", async () => {
  await withPage(async (page) => {
    await mockOfficeRoutes(page, {});
    const control = await injectFailure(page, "/api/office/status", {
      sequence: [{ status: 503, times: 2 }, "pass", { status: 429, delayMs: 40 }]
    });
    assert.equal((await fetchJson(page, STATUS_URL)).status, 503);
    assert.equal((await fetchJson(page, STATUS_URL)).status, 503, "times:2 는 같은 단계를 두 번");
    assert.equal((await fetchJson(page, STATUS_URL)).status, 200, "\"pass\" 는 공용 목의 성공");
    const started = Date.now();
    assert.equal((await fetchJson(page, STATUS_URL)).status, 429);
    assert.ok(Date.now() - started >= 30, "delayMs 만큼 늦게 답한다");
    assert.equal(control.count, 4);
  });
});

test("단계 abort — 회선 단절도 시퀀스의 한 단계가 된다", async () => {
  await withPage(async (page) => {
    await mockOfficeRoutes(page, {});
    const control = await injectFailure(page, "/api/office/status", {
      sequence: [{ abort: "internetdisconnected" }, 200]
    });
    const error = await page.evaluate(async (url) => {
      try {
        await fetch(url, { cache: "no-store" });
        return "";
      } catch (err) {
        return String(err && err.message || err);
      }
    }, STATUS_URL);
    assert.match(error, /fetch|network|load failed/i, "회선 단절은 fetch 거부로 보인다");
    assert.equal((await fetchJson(page, STATUS_URL)).status, 200);
    assert.equal(control.count, 2);
  });
});

/* ── 경로별 소진 카운터 ──────────────────────────────────────────── */

test("path 배열은 경로마다 따로 소진한다 — 한 번씩만 실패", async () => {
  await withPage(async (page) => {
    await mockOfficeRoutes(page, {});
    const control = await injectFailure(page, ["/api/office/status", "/api/office/events"], { times: 1 });
    assert.equal((await fetchJson(page, STATUS_URL)).status, 500);
    assert.equal((await fetchJson(page, STATUS_URL)).status, 200, "status 의 실패는 한 번뿐");
    assert.equal((await fetchJson(page, EVENTS_URL)).status, 500, "events 는 자기 첫 실패를 아직 쓴다");
    assert.equal((await fetchJson(page, EVENTS_URL)).status, 200);
    assert.deepEqual(control.counts, { "/api/office/status": 1, "/api/office/events": 1 });
    assert.equal(control.seen("/api/office/status"), 1);
    assert.equal(control.seen("/api/office/events"), 1);
    assert.equal(control.seen("/api/office/missing"), 0, "모르는 경로는 0");
    assert.equal(control.count, 2);
  });
});

test("경로 배열 + 시퀀스 — 각 경로가 자기 시퀀스를 처음부터 쓴다", async () => {
  await withPage(async (page) => {
    await mockOfficeRoutes(page, {});
    const control = await injectFailure(page, ["/api/office/status", "/api/office/events"], {
      sequence: [500, 200]
    });
    assert.equal((await fetchJson(page, STATUS_URL)).status, 500);
    assert.equal((await fetchJson(page, EVENTS_URL)).status, 500, "events 도 첫 단계는 500");
    assert.equal((await fetchJson(page, STATUS_URL)).status, 200, "status 의 둘째 단계");
    assert.equal((await fetchJson(page, EVENTS_URL)).status, 200, "events 의 둘째 단계");
    assert.deepEqual(control.counts, { "/api/office/status": 2, "/api/office/events": 2 });
  });
});

test("injectFailures — 경로별 설정과 경로별 소진을 함께 돌려준다", async () => {
  await withPage(async (page) => {
    await mockOfficeRoutes(page, {});
    const failures = await injectFailures(page, {
      "/api/office/status": { sequence: [500] },
      "/api/office/events": { status: 429, times: 2 }
    });
    assert.equal((await fetchJson(page, STATUS_URL)).status, 500);
    assert.equal((await fetchJson(page, EVENTS_URL)).status, 429);
    assert.equal((await fetchJson(page, EVENTS_URL)).status, 429);
    assert.deepEqual(failures.counts(), { "/api/office/status": 1, "/api/office/events": 2 });
  });
});

/* ── 잘못된 입력은 조용히 넘어가지 않는다 ─────────────────────────── */

test("잘못된 시퀀스·옵션은 던진다", async () => {
  await withPage(async (page) => {
    await mockOfficeRoutes(page, {});
    const cases = [
      [{ sequence: [], times: Infinity }, /비어 있지 않은 배열/],
      [{ sequence: [500], times: 2 }, /함께 쓸 수 없습니다/],
      [{ sequence: [99] }, /100~599/],
      [{ sequence: [200.5] }, /100~599/],
      [{ sequence: [{ stat: 500 }] }, /모르는 키/],
      [{ sequence: [{ status: 500, times: 0 }] }, /1 이상의 정수/],
      [{ sequence: [{ abort: "nope" }] }, /알 수 없는 코드/],
      [{ sequence: [{ delayMs: -1 }] }, /0 이상의 유한한 숫자/],
      [{ sequence: [{ headers: "x" }] }, /headers 는 객체/],
      [{ times: 0 }, /times 는 1 이상/],
      [{ delayMs: -5 }, /delayMs/]
    ];
    for (const [options, pattern] of cases) {
      await assert.rejects(
        () => injectFailure(page, "/api/office/status", options),
        pattern,
        JSON.stringify(options)
      );
    }
    await assert.rejects(() => injectFailure(page, "", {}), /경로가 필요합니다/);
    await assert.rejects(() => injectFailure(page, ["/a", "/a"], {}), /같은 경로/);
    await assert.rejects(() => injectFailure(null, "/a", {}), /Playwright page/);
  });
});

test("normalizeSequenceStep — 숫자·pass·객체를 한 모양으로", () => {
  assert.deepEqual(normalizeSequenceStep(503), { status: 503, times: 1 });
  assert.deepEqual(normalizeSequenceStep(200), { status: 200, passThrough: true, times: 1 });
  assert.deepEqual(normalizeSequenceStep("pass"), { passThrough: true, times: 1 });
  assert.deepEqual(normalizeSequenceStep("through"), { passThrough: true, times: 1 });
  assert.deepEqual(normalizeSequenceStep({ abort: true }), { abort: "failed", times: 1 });
  assert.deepEqual(normalizeSequenceStep({ status: 500, times: 3 }), { status: 500, times: 3 });
  assert.deepEqual(normalizeSequenceStep({ status: 200, body: { ok: true, custom: 1 } }), {
    status: 200, body: { ok: true, custom: 1 }, times: 1
  });
  assert.throws(() => normalizeSequenceStep(null), /객체여야/);
  assert.throws(() => normalizeSequenceStep(true), /객체여야/);
});

test("failureMatcher 는 여전히 경로를 정확히 비교한다", () => {
  const match = failureMatcher("/api/office/events");
  assert.equal(match(new URL("https://ai-debate-room-sub.onrender.com/api/office/events")), true);
  assert.equal(match(new URL("https://ai-debate-room-sub.onrender.com/api/office/events-archive")), false);
});

/* ── 닫힌 페이지 ────────────────────────────────────────────────── */

test("isPageClosedError — 닫힘 문구만 닫힘으로 본다", () => {
  assert.equal(isPageClosedError(new Error("route.fulfill: Target page, context or browser has been closed")), true);
  assert.equal(isPageClosedError(new Error("Target closed")), true);
  assert.equal(isPageClosedError(new Error("frame was detached")), true);
  assert.equal(isPageClosedError(new Error("net::ERR_FAILED")), false);
  assert.equal(isPageClosedError(null), false);
});

test("응답 대기 중 페이지가 닫혀도 실패로 새지 않는다 — injectFailure delay", async () => {
  await withPage(async (page) => {
    await mockOfficeRoutes(page, {});
    const control = await injectFailure(page, "/api/office/status", { status: 500, delayMs: 250 });
    await page.evaluate((url) => { fetch(url, { cache: "no-store" }).catch(() => {}); }, STATUS_URL);
    await delay(60);
    await page.close();
    await delay(500);
    assert.equal(control.count, 1, "요청은 주입 단계를 소비했다(닫히기 전에 도착)");
  });
});

test("tasks 가 늦게 답하는 사이 페이지가 닫혀도 목이 예외를 흘리지 않는다", async () => {
  await withPage(async (page) => {
    const control = await mockOfficeRoutes(page, {
      statusKey: "pw",
      tasks: async () => {
        await delay(250);
        return [{ id: 1, title: "늦은 목록" }];
      }
    });
    await page.evaluate((url) => {
      fetch(url, {
        method: "POST",
        headers: { "content-type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ pw: "pw", action: "list" })
      }).catch(() => {});
    }, `${APPS_SCRIPT_ORIGIN}/macros/s/e2e/exec`);
    await delay(60);
    await page.close();
    await delay(500);
    assert.equal(control.posts.length, 1, "POST 는 목에 도착했다");
  });
});

test("페이지가 살아 있으면 늦은 tasks 응답을 그대로 준다", async () => {
  await withPage(async (page) => {
    await mockOfficeRoutes(page, {
      statusKey: "pw",
      tasks: async () => {
        await delay(80);
        return [{ id: 7, title: "정상 목록" }];
      }
    });
    const body = await page.evaluate(async (url) => {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ pw: "pw", action: "list" })
      });
      return response.json();
    }, `${APPS_SCRIPT_ORIGIN}/macros/s/e2e/exec`);
    assert.equal(body.ok, true);
    assert.deepEqual(body.tasks, [{ id: 7, title: "정상 목록" }]);
  });
});
