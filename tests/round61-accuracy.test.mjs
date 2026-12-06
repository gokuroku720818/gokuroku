import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { chromium } from "playwright";
import { startStatusServer } from "./lib/status-server.mjs";
import { activeRouteTargets, instrumentRoutes, OFFICE_API_ORIGIN, routeUndecidable, trackRoute } from "./lib/route-registry.mjs";
import {
  failureTarget, targetCovers, injectFailure, injectFailures
} from "./lib/failure.mjs";
import { mockOfficeRoutes } from "./lib/office-mocks.mjs";
import { assertCacheVersions } from "./lib/cache-version.mjs";
import { selfCheck, CONTRACT_REL, REPO_ROOT } from "../scripts/contract-selfcheck.mjs";
import { checkGenerated } from "../scripts/gen-contract-module.mjs";

/* Round 61 — 1단계 [정확성·논리] 16사이클.

   이 파일이 고정하는 계약
   1. 라우트 겹침 장부는 `injectFailure` 안이 아니라 **페이지 전체**에 있다 — 테스트가 직접 건
      `page.route`, 공용 목(`mockOfficeRoutes`), 실패 주입이 같은 장부를 쓴다. 넓은 규칙을 좁은
      규칙 뒤에 걸면 어느 입구로 걸든 등록 시점에 던진다.
   2. 자동화 숫자의 **라벨 표**(`labels`·`suffix_keys`)도 계약 v5 가 정본이다. 화면 상수와 한쪽만
      고치면 `contract-selfcheck` 가 잡는다(상한만 맞추고 문구가 갈라지는 것을 막는다).
   3. 캐시 버전은 `gc134`/`sw v234` 이상이다.
 */

const app = await readFile(join(REPO_ROOT, "app.js"), "utf8");
const contract = JSON.parse(await readFile(join(REPO_ROOT, CONTRACT_REL), "utf8"));

// ── 0. 캐시 버전 ─────────────────────────────────────────────────────
test("화면·서비스워커 캐시 버전이 gc134/sw234 이상이고 서로 같다", async () => {
  const v = await assertCacheVersions(assert, { minGc: 134, minSw: 234, label: "round61" });
  /* Round 62 — 정확한 값 대신 하한만 본다(다음 라운드가 버전을 올려도 이 검사는 살아 있다). */
  assert.ok(v.gc >= 134, v.asset);
  assert.ok(v.swVersion >= 234, v.swCache);
});

// ── 1. 라우트 장부 — 페이지 전체 ─────────────────────────────────────
function fakeScope() {
  const routes = [];
  return {
    routes,
    async route(pattern, handler) { routes.push({ pattern, handler }); },
    async unroute(pattern, handler) {
      const at = routes.findIndex((entry) => entry.pattern === pattern && entry.handler === handler);
      if (at !== -1) routes.splice(at, 1);
    }
  };
}

test("직접 건 좁은 규칙 위에 넓은 규칙을 얹으면 등록 시점에 던진다", async () => {
  const scope = fakeScope();
  instrumentRoutes(scope);
  await scope.route(`${OFFICE_API_ORIGIN}/api/office/events`, () => {});
  await assert.rejects(
    () => scope.route(`${OFFICE_API_ORIGIN}/**`, () => {}),
    /좁은 규칙.*가려집니다|가려집니다/,
    "직접 건 page.route 도 장부에 남아야 합니다"
  );
});

test("넓은 규칙을 먼저 걸면 좁은 규칙은 정상 등록된다", async () => {
  const scope = fakeScope();
  await trackRoute(scope, `${OFFICE_API_ORIGIN}/**`, () => {});
  await scope.route(`${OFFICE_API_ORIGIN}/api/office/events`, () => {});
  assert.equal(scope.routes.length, 2);
  const targets = activeRouteTargets(scope);
  assert.equal(targets.length, 2);
  assert.equal(targetCovers(targets[0], targets[1]), true);
  assert.equal(targetCovers(targets[1], targets[0]), false);
});

test("정규식은 판정 가능한 규칙으로 올리고, 함수·파일 글롭은 판정 불가로 남긴다", async () => {
  /* Round 65 — 정규식은 URL 문자열에 시험할 수 있으므로 장부의 판정 가능 목록에 오른다.
     함수 패턴·파일 글롭은 여전히 판정하지 않지만, 조용히 사라지지 않고 `routeUndecidable()` 이 밝힌다. */
  const scope = fakeScope();
  instrumentRoutes(scope);
  await scope.route(/.*\/api\/office\/.*/, () => {});
  await scope.route("**/*.png", () => {});
  await scope.route(() => true, () => {});
  const targets = activeRouteTargets(scope);
  assert.equal(targets.length, 1);
  assert.equal(targets[0].kind, "regex");
  assert.equal(routeUndecidable(scope).length, 2);
});

test("unroute 로 지운 규칙은 장부에서도 사라진다", async () => {
  const scope = fakeScope();
  const handler = () => {};
  await trackRoute(scope, `${OFFICE_API_ORIGIN}/api/office/events`, handler, {
    target: failureTarget("/api/office/events")
  });
  assert.equal(activeRouteTargets(scope).length, 1);
  await scope.unroute(`${OFFICE_API_ORIGIN}/api/office/events`, handler);
  assert.equal(activeRouteTargets(scope).length, 0);
});

// ── 2. 실제 브라우저 — 공용 목 + 주입 + 직접 규칙 ─────────────────────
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

test("공용 목이 건 origin 규칙도 장부에 있어, 그 위의 좁은 주입은 허용되고 소진되면 목이 답한다", async () => {
  await withPage(async ({ page }) => {
    await mockOfficeRoutes(page, { statusKey: "1234" });
    const names = activeRouteTargets(page).map((target) => target.spec);
    assert.ok(names.includes(`${OFFICE_API_ORIGIN}/**`), `공용 목 규칙이 장부에 없습니다: ${names.join(", ")}`);

    const control = await injectFailure(page, "/api/office/events", { status: 500, times: 1 });
    const events = `${OFFICE_API_ORIGIN}/api/office/events`;
    assert.equal(await fetchStatus(page, events), 500, "첫 요청은 주입 규칙(500)");
    assert.equal(await fetchStatus(page, events), 200, "소진 뒤에는 공용 목이 답한다");
    assert.equal(control.seen("/api/office/events"), 1);

    await control.restore();
    const left = activeRouteTargets(page).map((target) => target.spec);
    assert.equal(left.includes("/api/office/events"), false, "restore 뒤에도 장부에 남았습니다");
    assert.equal(left.includes(`${OFFICE_API_ORIGIN}/**`), true, "공용 목 규칙은 남아야 합니다");
  });
});

test("공용 목 뒤에 직접 건 넓은 규칙이 좁은 주입을 가리면 던진다 — 페이지에서도 같은 장부", async () => {
  await withPage(async ({ page }) => {
    await mockOfficeRoutes(page, {});
    await injectFailure(page, "/api/office/events", { status: 500 });
    await assert.rejects(
      () => page.route(`${OFFICE_API_ORIGIN}/**`, () => {}),
      /가려집니다/,
      "직접 건 page.route 가 장부를 거치지 않았습니다"
    );
  });
});

test("injectFailures 로 여러 경로를 걸어도 장부는 경로마다 따로 센다", async () => {
  await withPage(async ({ page }) => {
    await mockOfficeRoutes(page, {});
    const control = await injectFailures(page, {
      "/api/office/status": { status: 500, times: 1 },
      "/api/office/events": { status: 503, times: 1 }
    });
    assert.equal(await fetchStatus(page, `${OFFICE_API_ORIGIN}/api/office/status`), 500);
    assert.equal(await fetchStatus(page, `${OFFICE_API_ORIGIN}/api/office/events`), 503);
    assert.deepEqual(control.counts(), { "/api/office/status": 1, "/api/office/events": 1 });
    await control.restore();
  });
});

// ── 3. 라벨 표 계약화 ────────────────────────────────────────────────
test("계약 v5 는 숫자 라벨 표와 라벨 위치를 갖고, 화면 상수와 같다", () => {
  const metrics = contract.automation_metrics;
  assert.ok(contract.version >= 5, "라벨 표는 v5 에서 들어왔다: " + contract.version);
  assert.deepEqual(metrics.labels, { attempts: "시도", budget_skips: "건너뜀", elapsed_seconds: "초" });
  assert.deepEqual(metrics.suffix_keys, ["elapsed_seconds"]);
  const generated = checkGenerated(REPO_ROOT);
  assert.equal(generated.ok, true, generated.problems.join("\n"));
  assert.deepEqual(generated.payload.auto_metric_labels, [
    ["attempts", "시도"], ["budget_skips", "건너뜀"], ["elapsed_seconds", "초"]
  ]);
  assert.deepEqual(generated.payload.auto_metric_suffix, ["elapsed_seconds"]);
  const result = selfCheck({ repo: REPO_ROOT });
  assert.deepEqual(result.problems, []);
  assert.deepEqual(result.contract.automation_metric_labels, metrics.labels);
  assert.deepEqual(result.contract.automation_metric_suffix_keys, metrics.suffix_keys);
});

test("화면에 라벨 손 사본을 다시 넣으면 자가 검증이 잡는다 — 상한만 맞추고 문구가 갈라지는 것을 막는다", () => {
  const drifted = app + "\nvar AUTO_METRIC_LABELS = [[\"attempts\", \"회차\"]];\n";
  const result = selfCheck({ repo: REPO_ROOT, appSource: drifted });
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((problem) => problem.includes("손 사본")), result.problems.join("\n"));
});

test("계약 라벨을 비우거나 모르는 키를 넣으면 자가 검증이 잡는다", () => {
  const empty = JSON.parse(JSON.stringify(contract));
  empty.automation_metrics.labels.attempts = "";
  assert.ok(selfCheck({ repo: REPO_ROOT, contract: empty }).problems.some((problem) => problem.includes("labels.attempts")));

  const extra = JSON.parse(JSON.stringify(contract));
  extra.automation_metrics.labels.surveys = "건";
  assert.ok(selfCheck({ repo: REPO_ROOT, contract: extra }).problems.some((problem) => problem.includes("labels 키")));

  const suffix = JSON.parse(JSON.stringify(contract));
  suffix.automation_metrics.suffix_keys = ["attempts", "attempts"];
  assert.ok(selfCheck({ repo: REPO_ROOT, contract: suffix }).problems.some((problem) => problem.includes("suffix_keys")));
});
