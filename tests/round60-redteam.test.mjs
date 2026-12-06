import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { chromium } from "playwright";
import { startStatusServer } from "./lib/status-server.mjs";
import {
  failureTarget, targetCovers, injectFailure
} from "./lib/failure.mjs";
import { waitForArrival } from "./lib/server-arrival.mjs";
import { assertCacheVersions } from "./lib/cache-version.mjs";
import { selfCheck, CONTRACT_REL, REPO_ROOT } from "../scripts/contract-selfcheck.mjs";
import { checkGenerated } from "../scripts/gen-contract-module.mjs";

/* Round 60 — 4단계 [레드팀] 15사이클.

   이 파일이 고정하는 계약
   1. 자동화 숫자 상한(`attempts` 1000 · `budget_skips` 1000 · `elapsed_seconds` 86400)의 정본은
      `contracts/ssalmeok.contract.json` 의 `automation_metrics` 이고, 화면(`AUTO_METRIC_MAX`)·
      백엔드·스냅샷·볼트 검사기가 같은 값을 본다. 한쪽만 고치면 계약 자가 검증이 잡는다.
   2. `injectFailure` 의 경로 규칙은 **겹칠 수 있다** — origin 단위 규칙 위에 정확 경로 규칙을
      얹으면 좁은 규칙이 먼저 답하고, 소진되면 `route.fallback()` 으로 넓은 규칙이 이어 받는다.
      반대로 넓은 규칙을 나중에 걸면 좁은 규칙이 조용히 가려지므로 그때는 던진다.
   3. 목록 화면의 낙관 갱신 경합은 공용 헬퍼(`waitForArrival`)로 서버 도착을 기다린 뒤 단언한다.
   4. 숫자 상한은 화면에서도 경계값을 지킨다 — 정확히 상한은 그리고, 1 큰 값·소수 시도·NaN 은 버린다.
 */

const app = await readFile(join(REPO_ROOT, "app.js"), "utf8");
const contract = JSON.parse(await readFile(join(REPO_ROOT, CONTRACT_REL), "utf8"));

// ── 1. 계약 단일화 ────────────────────────────────────────────────────
test("자동화 숫자 상한은 계약 automation_metrics 한 벌이고 화면 상수와 같다", () => {
  const metrics = contract.automation_metrics;
  assert.ok(metrics, "계약에 automation_metrics 가 없습니다");
  assert.equal(metrics.field, "last_metrics");
  assert.deepEqual(metrics.keys, ["attempts", "budget_skips", "elapsed_seconds"]);
  assert.equal(metrics.limits.attempts, 1000);
  assert.equal(metrics.limits.budget_skips, 1000);
  assert.equal(metrics.limits.elapsed_seconds, 86400);
  const generated = checkGenerated(REPO_ROOT);
  assert.equal(generated.ok, true, generated.problems.join("\n"));
  assert.deepEqual(generated.payload.auto_metric_max, metrics.limits, "생성 모듈의 자동화 숫자 상한이 계약과 다릅니다");
  const result = selfCheck({ repo: REPO_ROOT });
  assert.deepEqual(result.problems, []);
  assert.equal(result.contract.automation_metric_limits.attempts, 1000);
});

test("계약의 숫자 상한을 손으로 고치면 자가 검증이 잡는다", () => {
  const broken = JSON.parse(JSON.stringify(contract));
  broken.automation_metrics.limits.elapsed_seconds = 1;
  const result = selfCheck({ repo: REPO_ROOT, contract: broken });
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((problem) => problem.includes("fingerprint.value")), result.problems.join("\n"));
});

test("화면에 상수 손 사본을 다시 넣으면 자가 검증이 잡는다", () => {
  const drifted = app + "\nvar AUTO_METRIC_MAX = { attempts: 999, budget_skips: 1000, elapsed_seconds: 86400 };\n";
  const result = selfCheck({ repo: REPO_ROOT, appSource: drifted });
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((problem) => problem.includes("손 사본")), result.problems.join("\n"));
});

// ── 2. 경로 규칙 겹침 ─────────────────────────────────────────────────
test("규칙 모양이 넓고 좁음을 계산한다", () => {
  const originOf = "http://127.0.0.1:9";
  const broad = failureTarget(originOf);
  const narrow = failureTarget(`${originOf}/api/office/events`);
  const other = failureTarget(`${originOf}/api/office/events-archive`);
  assert.equal(targetCovers(broad, narrow), true, "origin 규칙은 그 아래 모든 경로를 받는다");
  assert.equal(targetCovers(narrow, broad), false);
  assert.equal(targetCovers(narrow, other), false, "정확 경로는 접두사가 비슷한 다른 경로를 받지 않는다");
  assert.equal(targetCovers(failureTarget("/api/office"), failureTarget("/api/office/events")), false,
    "접두사가 비슷해도 정확 경로 규칙은 다른 경로를 받지 않는다");
  assert.equal(targetCovers(failureTarget("/api/office/*"), failureTarget("/api/office/events")), true);
  assert.equal(targetCovers(failureTarget("/api/office", { prefix: true }), failureTarget("/api/office/events")), true);
  assert.equal(targetCovers(failureTarget("/api/office", { origin: "https://a.test" }), failureTarget("/api/office", { origin: "https://b.test" })), false);
});

async function fetchStatus(page, path) {
  return page.evaluate(async (target) => {
    try {
      const response = await fetch(target, { cache: "no-store" });
      return response.status;
    } catch {
      return 0;
    }
  }, path);
}

async function withPage(run) {
  const { server, url } = await startStatusServer();
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await run({ page, url });
  } finally {
    await page.close();
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

test("origin 규칙 위에 정확 경로 규칙을 얹으면 좁은 규칙이 먼저 답하고, 소진되면 넓은 규칙이 이어 받는다", async () => {
  await withPage(async ({ page, url }) => {
    const events = new URL("/api/office/events", url).href;
    const broad = await injectFailure(page, url, { status: 503, times: 2 });
    const narrow = await injectFailure(page, events, { status: 500, times: 1 });

    assert.equal(await fetchStatus(page, "/api/office/events"), 500, "첫 요청은 좁은 규칙(500)");
    assert.equal(await fetchStatus(page, "/api/office/events"), 503, "소진 뒤에는 넓은 규칙(503)으로 넘어간다");
    assert.equal(narrow.seen(events), 1, "좁은 규칙 카운터는 1");
    assert.equal(broad.seen(url), 1, "넓은 규칙 카운터는 fallback 으로 받은 1건만 센다");
    assert.equal(narrow.count, 1);
    assert.equal(broad.count, 1);
  });
});

test("넓은 규칙을 나중에 걸면 좁은 규칙이 조용히 가려진다 — 그 전에 던진다", async () => {
  await withPage(async ({ page, url }) => {
    await injectFailure(page, new URL("/api/office/events", url).href, { status: 500 });
    await assert.rejects(
      () => injectFailure(page, url, { status: 503 }),
      /가려집니다/
    );
  });
});

test("한 번에 거는 여러 경로도 넓은 것부터 걸어야 한다", async () => {
  await withPage(async ({ page, url }) => {
    const broadFirst = await injectFailure(page, [url, new URL("/api/office/events", url).href], { status: 500, times: 1 });
    assert.equal(await fetchStatus(page, "/api/office/events"), 500);
    await broadFirst.restore();

    await assert.rejects(
      () => injectFailure(page, [new URL("/api/office/events", url).href, url], { status: 500 }),
      /가려집니다/
    );
  });
});

test("restore 뒤에는 같은 페이지에 다시 걸 수 있다", async () => {
  await withPage(async ({ page, url }) => {
    const first = await injectFailure(page, url, { status: 500 });
    await first.restore();
    const second = await injectFailure(page, url, { status: 503 });
    assert.equal(await fetchStatus(page, "/api/office/events"), 503);
    assert.equal(second.count, 1);
  });
});

// ── 3. 낙관 갱신 경합 헬퍼 ────────────────────────────────────────────
test("waitForArrival 은 늦게 도착한 값을 기다리고, 없으면 이유를 남기고 던진다", async () => {
  let calls = 0;
  const late = await waitForArrival(() => (++calls >= 3 ? { ok: true } : null), "늦은 도착", { intervalMs: 1 });
  assert.deepEqual(late, { ok: true });
  await assert.rejects(
    () => waitForArrival(() => null, "끝내 안 옴", { timeoutMs: 40, intervalMs: 5 }),
    /끝내 안 옴/
  );
});

// ── 4. 화면 숫자 경계 ─────────────────────────────────────────────────
test("캐시 표식은 Round 60 배포(gc133·sw v233) 이상이고 세 파일이 같은 값을 가리킨다", async () => {
  await assertCacheVersions(assert, { minGc: 133, minSw: 233, label: "round60" });
});

test("화면 숫자 헬퍼는 경계값을 지키고 소수 시도는 내림한다", () => {
  const helper = app.slice(app.indexOf("function autoMetricsText"), app.indexOf("function fetchDashJson"));
  assert.match(helper, /n > AUTO_METRIC_MAX\[key\]/, "상한을 넘으면 버린다");
  assert.match(helper, /Math\.floor\(n\)/, "횟수는 정수로 내림한다");
  assert.match(helper, /isFinite\(n\)/, "NaN·Infinity 를 거른다");
  /* 계약의 키·상한이 생성 모듈의 라벨 표와 같은 순서·이름인지 — 라벨이 빠지면 숫자가 조용히 사라진다. */
  const generated = checkGenerated(REPO_ROOT);
  assert.equal(generated.ok, true, generated.problems.join("\n"));
  assert.deepEqual(generated.payload.auto_metric_labels, [
    ["attempts", "시도"], ["budget_skips", "건너뜀"], ["elapsed_seconds", "초"]
  ]);
});
