import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { startOfficeRun } from "./lib/office-run.mjs";
import { assertCacheVersions } from "./lib/cache-version.mjs";
import { expectText } from "./lib/stable-text.mjs";
import { REPO_ROOT } from "../scripts/gen-contract-module.mjs";
import {
  OFFICE_API_ORIGIN,
  activeRouteTargets,
  describePattern,
  failureTarget,
  instrumentRoutes,
  matcherForTarget,
  patternTarget,
  routeChain,
  routeChainReport,
  routeStalls,
  routeState,
  routeSummary,
  routeTrace,
  routeUndecidable,
  scopeLayer,
  targetCovers,
  trackRoute,
  undecidableReason
} from "./lib/route-registry.mjs";

/* Round 66 — 2단계 [단순화·효율] 16사이클.

   이 파일이 고정하는 계약
   1. 배포 상태 문구(상태·이력 라벨·실패 문구)는 app.js 의 **한 표**(`HEALTH_TEXT`)에서만 나온다 —
      같은 사건이 두 문장으로 갈라지지 않는다.
   2. 상태 이력은 정상 관측(`history_max`)과 실패 관측(`error_history_max`)이 **칸을 나눠** 쓴다 —
      실패가 이어져도 마지막 정상 상태가 밀려나지 않고, 그 반대도 같다.
   3. 서버 관측 시각의 채택 범위는 계약 `office_health.server_at` 이 정본이다 — 화면에 숫자 사본이 없다.
   4. `route-registry.mjs` 의 판정·기록·리포트 분리는 **공개 이름·동작을 그대로** 둔다(재내보내기).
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
    statusKey: "round66-simplify",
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

const appSource = await readFile(join(REPO_ROOT, "app.js"), "utf8");
const contract = JSON.parse(await readFile(join(REPO_ROOT, "contracts", "ssalmeok.contract.json"), "utf8"));

// ── 1. 문구 표 단일화 ────────────────────────────────────────────────
test("캐시 버전은 최소값과 쌍 정책(gc+100=sw)을 지킨다", async () => {
  const v = await assertCacheVersions(assert, { minGc: 142, minSw: 242, label: "round66" });
});

test("배포 상태 문구는 app.js 의 한 표에서만 나온다", () => {
  const tableCount = [...appSource.matchAll(/var\s+HEALTH_TEXT\s*=\s*\{/g)].length;
  assert.equal(tableCount, 1, `HEALTH_TEXT 표가 ${tableCount}개입니다 — 한 곳이어야 합니다`);
  /* 표 밖에 같은 문장을 손으로 다시 적으면 같은 사건이 두 문구로 갈라진다. */
  for (const phrase of [
    "배포 상태 정상",
    "배포 표식 없음 · 장애 아님(표식이 원래 0개)",
    "배포 상태 이상 · 처리 실패({reason})",
    "응답 모양 오류",
    "배포 상태 확인 실패 · 응답 모양이 계약과 다릅니다",
    "배포 상태 확인 실패 · 서버 응답 없음",
    "배포 상태 확인 실패 · 서버가 오류로 답했습니다"
  ]) {
    const count = appSource.split(phrase).length - 1;
    assert.equal(count, 1, `"${phrase}" 가 ${count}번 나옵니다 — 표 한 곳에만 있어야 합니다`);
  }
  assert.equal(appSource.split('empty_window: "표식 없음 · 장애 아님"').length - 1, 1, "이력 라벨이 표에 없습니다");
  assert.doesNotMatch(appSource, /function healthErrorText\(kind\)\s*\{[^}]*배포 상태 확인 실패/, "실패 문구가 함수에 손으로 남아 있습니다");
});

test("상태·이력·실패 문구가 표를 통해 같은 사건을 같은 말로 그린다", async () => {
  let health = { office_health_state: "degraded", office_health_reason: "collect_failed" };
  const run = await startOfficeRun();
  try {
    await unlock(run.page, "round66-text-table");
    await openWith(run, () => health);
    await run.page.waitForFunction(() => window.__office.health().state === "degraded");
    await run.page.click('[data-screen="chat"]');
    await run.page.waitForSelector("#b-cfg-btn");
    await run.page.click("#b-cfg-btn");
    await expectText(run.page, "#b-cfg-health", /^배포 상태 이상 · 처리 실패\(collect_failed\)$/);
    await expectText(run.page, "#b-cfg-health-history", /이상\(collect_failed\)/);

    health = { office_health_state: "empty_window", office_health_reason: "no_active_markers" };
    await run.page.evaluate(() => window.__office.refreshHealth());
    await run.page.waitForFunction(() => window.__office.health().state === "empty_window");
    await expectText(run.page, "#b-cfg-health", /^배포 표식 없음 · 장애 아님\(표식이 원래 0개\)$/);
    await expectText(run.page, "#b-cfg-health-history", /표식 없음 · 장애 아님/);

    health = { office_health_state: "ok", office_health_reason: "ok" };
    await run.page.evaluate(() => window.__office.refreshHealth());
    await run.page.waitForFunction(() => window.__office.health().state === "ok");
    await expectText(run.page, "#b-cfg-health", /^배포 상태 정상$/);
    await expectText(run.page, "#b-cfg-health-history", /정상/);
  } finally {
    await run.close();
  }
});

// ── 2. 이력 상한 분리 ────────────────────────────────────────────────
test("정상 5칸·실패 3칸을 따로 남긴다 — 실패가 이어져도 마지막 정상 상태가 밀려나지 않는다", async () => {
  const now = Date.now();
  const rows = [];
  for (let index = 0; index < 6; index += 1) {
    rows.push({ at: now - (20 - index) * 1000, state: index % 2 ? "ok" : "empty_window", reason: index % 2 ? "ok" : "no_active_markers" });
  }
  for (let index = 0; index < 4; index += 1) {
    rows.push({ at: now - (10 - index) * 1000, state: "", reason: "", error: index % 2 ? "network" : "shape" });
  }
  const run = await startOfficeRun();
  try {
    await unlock(run.page, "round66-history-split");
    await openWith(run, () => ({ office_health_state: "ok", office_health_reason: "ok" }));
    /* 부팅 관측을 끊고 저장소 값만 보려고 /health 를 실패시킨다. */
    await run.fail("/health", { status: 500 });
    /* Round 73 — 저장소 씨앗은 **다음 문서의 스크립트보다 먼저** 심는다. 예전에는 지금 페이지에서
       `localStorage.setItem` 하고 곧바로 reload 했는데, 그 사이에 진행 중이던 상태 폴링 응답이
       도착해 앱이 자기 이력을 저장하면 씨앗을 덮어썼다(CI 에서만 간헐 실패). init 스크립트는
       새 문서의 앱 스크립트보다 먼저 돌아 경합이 없다. */
    await run.page.addInitScript(({ key, entries }) => {
      try { localStorage.setItem(key, JSON.stringify(entries)); } catch {
        /* 저장소가 막힌 화면 — 이 테스트는 저장된 이력을 못 읽으므로 아래 단언이 실패한다. */
      }
    }, { key: HEALTH_HISTORY_KEY, entries: rows });
    await run.page.reload({ waitUntil: "networkidle" });
    await run.page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
    await run.page.waitForFunction(() => window.__office.healthHistory().some((entry) => entry.error));
    const history = await run.page.evaluate(() => window.__office.healthHistory());
    const states = history.filter((entry) => entry.state);
    const errors = history.filter((entry) => entry.error);
    assert.equal(states.length, 5, `정상 이력은 5칸이어야 합니다: ${JSON.stringify(history)}`);
    assert.equal(errors.length, 3, `실패 이력은 3칸이어야 합니다: ${JSON.stringify(history)}`);
    assert.deepEqual(
      states.map((entry) => entry.at),
      rows.slice(1, 6).map((entry) => entry.at),
      "가장 최근 정상 관측 5개가 아닙니다"
    );
    /* 부팅 실패(HTTP)가 가장 최근 실패다. 부팅에서 관측이 한 번 더 일어나는 경우(재시도)에는
       그만큼 오래된 씨앗이 밀려난다 — 상한 3과 "최근 실패가 맨 앞"만 고정한다. */
    assert.equal(errors[errors.length - 1].error, "http", `부팅 실패가 최신이 아닙니다: ${JSON.stringify(errors)}`);
    assert.ok(
      errors.some((entry) => entry.error === "shape" || entry.error === "network"),
      `씨앗 실패가 전부 밀려났습니다: ${JSON.stringify(errors)}`
    );
    assert.ok(states.every((entry) => !entry.error), "정상 칸에 실패가 섞였습니다");
  } finally {
    await run.close();
  }
});

// ── 3. 서버 시각 범위는 계약이 정본 ──────────────────────────────────
test("계약 v8 의 server_at 이 생성 모듈·화면에 그대로 이어지고 숫자 사본이 없다", async () => {
  const policy = contract.office_health.server_at;
  assert.ok(contract.version >= 8, "계약 v8 이상이어야 합니다: " + contract.version);
  assert.equal(policy.field, "office_health_at");
  assert.equal(policy.format, "iso8601");
  assert.equal(policy.past_seconds, 3600);
  assert.equal(policy.future_seconds, 300);
  assert.ok(Number.isInteger(contract.office_health.alerts.error_history_max));
  const generated = await readFile(join(REPO_ROOT, "contract-generated.js"), "utf8");
  assert.match(generated, /"office_health_server_at":\{"field":"office_health_at","format":"iso8601","pattern":"[^"]+","past_seconds":3600,"future_seconds":300\}/);
  assert.match(appSource, /var\s+OFFICE_HEALTH_SERVER_AT\s*=\s*\(SSAL_CONTRACT\.office_health_server_at/);
  assert.match(appSource, /healthServerAtLimit\("past_seconds"\)/);
  assert.match(appSource, /healthServerAtLimit\("future_seconds"\)/);
  assert.doesNotMatch(appSource, /HEALTH_SERVER_AT_PAST_MS\s*=\s*\d/, "서버 시각 범의 숫자 사본이 남아 있습니다");
});

test("계약의 과거·미래 창 밖 서버 시각은 버리고 클라이언트 시각으로 물러난다", async () => {
  let health = { office_health_state: "degraded", office_health_reason: "collect_failed" };
  const run = await startOfficeRun();
  try {
    await unlock(run.page, "round66-server-window");
    await openWith(run, () => health);
    await run.page.waitForFunction(() => window.__office.health().state === "degraded");

    /* 계약 past_seconds(3600) 안쪽(40분 전)은 서버 시각을 쓴다. */
    const inside = Date.now() - 40 * 60 * 1000;
    health = { office_health_state: "ok", office_health_reason: "ok", office_health_at: kstIso(inside) };
    await run.page.evaluate(() => window.__office.refreshHealth());
    await run.page.waitForFunction(() => window.__office.health().state === "ok");
    let entry = (await run.page.evaluate(() => window.__office.healthHistory())).find((item) => item.state === "ok");
    assert.equal(entry.at, inside, "계약 창 안의 서버 시각을 쓰지 않았습니다");

    /* 2시간 전은 창 밖 — 클라이언트 시각으로 물러난다. */
    health = {
      office_health_state: "empty_window",
      office_health_reason: "no_active_markers",
      office_health_at: kstIso(Date.now() - 2 * 60 * 60 * 1000)
    };
    const before = Date.now();
    await run.page.evaluate(() => window.__office.refreshHealth());
    await run.page.waitForFunction(() => window.__office.health().state === "empty_window");
    entry = (await run.page.evaluate(() => window.__office.healthHistory())).find((item) => item.state === "empty_window");
    assert.ok(entry && entry.at >= before - 1000 && entry.at <= Date.now() + 1000, `창 밖 서버 시각을 썼습니다: ${JSON.stringify(entry)}`);
  } finally {
    await run.close();
  }
});

// ── 4. route-registry 분리 — 공개 이름·동작 유지 ────────────────────
test("route-registry 공개 이름이 Round 65 와 같다(재내보내기)", () => {
  const publicNames = {
    OFFICE_API_ORIGIN, activeRouteTargets, describePattern, failureTarget, instrumentRoutes,
    matcherForTarget, patternTarget, routeChain, routeChainReport, routeStalls, routeState,
    routeSummary, routeTrace, routeUndecidable, scopeLayer, targetCovers, trackRoute, undecidableReason
  };
  for (const [name, value] of Object.entries(publicNames)) {
    assert.ok(value !== undefined, `${name} 이(가) 공개되지 않았습니다`);
  }
  assert.equal(OFFICE_API_ORIGIN, "https://ai-debate-room-sub.onrender.com");
  assert.equal(scopeLayer({ goto() {}, route() {} }), "page");
});

test("판정·기록·리포트가 파일로 나뉘고, 공개 입구는 얇다", async () => {
  for (const name of ["route-pattern.mjs", "route-ledger.mjs", "route-report.mjs"]) {
    const text = await readFile(join(REPO_ROOT, "tests", "lib", name), "utf8");
    assert.ok(text.split("\n").length <= 260, `${name} 이(가) 다시 커졌습니다 — 층을 나눠 주세요`);
  }
  const barrel = await readFile(join(REPO_ROOT, "tests", "lib", "route-registry.mjs"), "utf8");
  assert.ok(barrel.split("\n").length <= 80, "공개 입구에 구현이 다시 쌓였습니다");
  assert.match(barrel, /export \{[^}]*\} from "\.\/route-ledger\.mjs"/);
  assert.match(barrel, /export \{[^}]*\} from "\.\/route-report\.mjs"/);
});

test("분리 뒤에도 사슬·잔류·합계가 같은 값을 낸다", async () => {
  const scope = {
    goto() {},
    routes: [],
    async route(pattern, handler) { this.routes.push({ pattern, handler }); },
    async unroute() {}
  };
  instrumentRoutes(scope);
  await trackRoute(scope, `${OFFICE_API_ORIGIN}/api/**`, async () => {});
  await trackRoute(scope, `${OFFICE_API_ORIGIN}/api/office/events`, async () => {});
  const chain = routeChain(scope, `${OFFICE_API_ORIGIN}/api/office/events`);
  assert.equal(chain.length, 2, "넓은 규칙과 좁은 규칙이 모두 사슬에 있어야 합니다");
  assert.equal(chain[0].spec.includes("/api/office/events"), true, "좁은(나중) 규칙이 먼저 와야 합니다");
  const report = routeChainReport(scope, `${OFFICE_API_ORIGIN}/api/office/events`);
  assert.equal(report.chain.length, 2);
  assert.deepEqual(report.undecidable, []);
  assert.equal(routeTrace(scope).length, 2);
  assert.equal(activeRouteTargets(scope).length, 2);
  assert.deepEqual(routeUndecidable(scope), []);
  assert.deepEqual(routeStalls(scope), []);
  const summary = routeSummary(scope);
  assert.equal(summary.rules, 2);
  assert.equal(summary.calls, 0);
  assert.equal(routeState(scope).rules.length, 2);
});
