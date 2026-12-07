import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { startOfficeRun, newOfficePage } from "./lib/office-run.mjs";
import { activeRouteTargets, OFFICE_API_ORIGIN } from "./lib/route-registry.mjs";
import { injectFailure } from "./lib/failure.mjs";
import { assertCacheVersions } from "./lib/cache-version.mjs";
import { mockOfficeRoutes } from "./lib/office-mocks.mjs";
import { readText } from "./lib/stable-text.mjs";
import { launchBrowser } from "./lib/shared-browser.mjs";
import { selfCheck, CONTRACT_REL, REPO_ROOT } from "../scripts/contract-selfcheck.mjs";
import { checkGenerated } from "../scripts/gen-contract-module.mjs";

/* Round 62 — 2단계 [단순화·효율] 16사이클.

   이 파일이 고정하는 계약
   1. 페이지를 **만드는 순간** 라우트 장부가 켜진다 — 도우미(mock·inject)보다 먼저 건 `page.route`
      까지 같은 장부에 남아, 넓은 규칙이 좁은 규칙을 가리면 등록 시점에 던진다.
   2. `startOfficeRun()` 하나로 서버·브라우저·페이지를 열고 `close()` 하나로 정리한다.
   3. 배포 상태(`/health` 의 `office_health_state`)는 계약 `office_health` 의 값만 화면에 그린다 —
      모르는 상태는 버리고, `degraded` 만 사용자에게 알린다.
   4. 캐시 버전은 `gc135`/`sw v235` 이상이다(이후 라운드는 더 올릴 수 있다).
 */

const app = await readFile(join(REPO_ROOT, "app.js"), "utf8");
const contract = JSON.parse(await readFile(join(REPO_ROOT, CONTRACT_REL), "utf8"));

// ── 0. 캐시 버전 ─────────────────────────────────────────────────────
test("화면·서비스워커 캐시 버전이 gc135/sw235 이상이고 서로 같다", async () => {
  const v = await assertCacheVersions(assert, { minGc: 135, minSw: 235, label: "round62" });
  assert.ok(v.gc >= 135 && v.swVersion >= 235, `${v.asset} / ${v.swCache}`);
});

// ── 1. 페이지 생성 시점 계측 ─────────────────────────────────────────
test("newOfficePage 는 context·page 의 route 를 만들자마자 장부에 연결한다", async () => {
  /* 공용 브라우저 — 러너가 띄운 서버에 접속하고, 없으면 직접 띄운다(Round 71). */
  const browser = await launchBrowser();
  const session = await newOfficePage(browser);
  try {
    assert.ok(session.ledger && Array.isArray(session.ledger.rules), "장부 객체가 있어야 합니다");
    /* 도우미보다 먼저 건 직접 규칙도 장부에 남는다 — 예전에는 mockOfficeRoutes 를 부른 뒤에만 보였다. */
    await session.page.route(`${OFFICE_API_ORIGIN}/api/office/events`, () => {});
    const specs = activeRouteTargets(session.page).map((target) => target.spec);
    assert.ok(specs.includes(`${OFFICE_API_ORIGIN}/api/office/events`), `직접 규칙이 장부에 없습니다: ${specs.join(", ")}`);
    /* 그 위에 넓은 공용 목을 얹으면, 좁은 규칙을 가리므로 등록 시점에 던진다. */
    await assert.rejects(
      () => mockOfficeRoutes(session.page, {}),
      /가려집니다/,
      "도우미보다 먼저 건 규칙이 장부에 없어 가려짐을 놓쳤습니다"
    );
  } finally {
    await session.close();
    await browser.close();
  }
});

test("startOfficeRun 은 서버·브라우저·페이지를 열고 close 로 정리한다", async () => {
  const run = await startOfficeRun();
  try {
    assert.match(run.url, /^http:\/\/127\.0\.0\.1:\d+\//);
    assert.ok(run.page && run.context && run.ledger);
    await run.mock({ statusKey: "round62-pass" });
    /* 공용 목 규칙이 장부에 남는다(페이지와 context 가 같은 장부). */
    assert.ok(activeRouteTargets(run.page).some((target) => target.spec === `${OFFICE_API_ORIGIN}/**`));
    /* 두 번째 탭도 같은 장부를 쓴다. */
    const second = await run.newPage();
    assert.ok(second);
  } finally {
    await run.close();
  }
});

test("실브라우저 — 생성 직후 건 좁은 규칙을 mock 이 가리면 던진다", async () => {
  /* 공용 브라우저 — 러너가 띄운 서버에 접속하고, 없으면 직접 띄운다(Round 71). */
  const browser = await launchBrowser();
  const session = await newOfficePage(browser);
  try {
    await session.page.route(`${OFFICE_API_ORIGIN}/api/office/events`, (route) => route.fulfill({ status: 204, body: "" }));
    await assert.rejects(() => mockOfficeRoutes(session.page, {}), /가려집니다/);
    /* 반대 순서(넓은 목 먼저 → 좁은 주입)는 정상이다. */
    const run = await startOfficeRun({ browser });
    try {
      await run.mock({});
      const control = await injectFailure(run.page, "/api/office/events", { status: 500, times: 1 });
      const status = await run.page.evaluate(async (target) => {
        try { return (await fetch(target, { cache: "no-store" })).status; } catch { return 0; }
      }, `${OFFICE_API_ORIGIN}/api/office/events`);
      assert.equal(status, 500, "주입 규칙이 답하지 않았습니다");
      assert.equal(control.seen("/api/office/events"), 1);
      await control.restore();
    } finally {
      await run.close();
    }
  } finally {
    await session.close();
    await browser.close();
  }
});

// ── 2. 배포 상태 소비 ────────────────────────────────────────────────
function appHealthParser() {
  const generated = checkGenerated(REPO_ROOT);
  assert.equal(generated.ok, true, generated.problems.join("\n"));
  const states = generated.payload.office_health_states;
  const reasons = generated.payload.office_health_reasons;
  assert.ok(states && states.length, "생성 모듈의 OFFICE_HEALTH_STATES 를 읽지 못했습니다");
  assert.ok(reasons && reasons.length, "생성 모듈의 OFFICE_HEALTH_REASONS 를 읽지 못했습니다");
  const start = app.indexOf("function parseOfficeHealth(");
  assert.ok(start >= 0, "parseOfficeHealth 를 찾지 못했습니다");
  const open = app.indexOf("{", start);
  let depth = 0;
  let end = open;
  for (let i = open; i < app.length; i += 1) {
    if (app[i] === "{") depth += 1;
    else if (app[i] === "}") {
      depth -= 1;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  const body = [
    "var OFFICE_HEALTH_STATES = " + JSON.stringify(states) + ";",
    "var OFFICE_HEALTH_REASONS = " + JSON.stringify(reasons) + ";",
    app.slice(start, end)
  ].join("\n");
  return new Function(body + "\nreturn parseOfficeHealth;")();
}

test("계약 v6 이상은 배포 상태·사유 코드 표를 갖고 생성 모듈과 같다", () => {
  const health = contract.office_health;
  assert.ok(contract.version >= 6, "배포 상태 표는 v6 에서 들어왔다: " + contract.version);
  assert.equal(health.field, "office_health_state");
  assert.equal(health.reason_field, "office_health_reason");
  assert.deepEqual(health.states, ["ok", "empty_window", "degraded"]);
  assert.deepEqual(health.reasons, {
    ok: ["ok"],
    empty_window: ["no_active_markers"],
    degraded: ["collect_failed", "split_failed"]
  });
  const generated = checkGenerated(REPO_ROOT);
  assert.equal(generated.ok, true, generated.problems.join("\n"));
  assert.deepEqual(generated.payload.office_health_states, health.states);
  const wanted = [];
  for (const state of health.states) for (const code of health.reasons[state]) wanted.push([state, code]);
  assert.deepEqual(generated.payload.office_health_reasons, wanted);
  const result = selfCheck({ repo: REPO_ROOT });
  assert.deepEqual(result.problems, []);
});

test("화면 파서는 아는 상태·사유만 남기고 모르는 값은 버린다", () => {
  const parse = appHealthParser();
  /* Round 83 — 파서는 워밍(`state_key_warm`)도 함께 돌려준다. 응답에 없으면 '시도 안 함' 기본값이다
     (설정 줄·배지는 이 값이 시도·실패일 때만 뜬다). */
  const idleWarm = { attempted: false, failed: 0, partial: false, reason: "", action: "", shape: false };
  assert.deepEqual(parse({ office_health_state: "ok", office_health_reason: "ok" }),
    { state: "ok", reason: "ok", stateKeyAlarm: false, warm: idleWarm });
  assert.deepEqual(parse({ office_health_state: "degraded", office_health_reason: "collect_failed" }), {
    state: "degraded", reason: "collect_failed", stateKeyAlarm: false, warm: idleWarm
  });
  /* 모르는 사유 코드는 상태만 남긴다 — 서버의 새 어휘를 화면이 그대로 옮기지 않는다. */
  assert.deepEqual(parse({ office_health_state: "degraded", office_health_reason: "boom" }), {
    state: "degraded", reason: "", stateKeyAlarm: false, warm: idleWarm
  });
  /* 모르는 상태는 통째로 버린다(그리지 않는다). */
  assert.equal(parse({ office_health_state: "down" }), null);
  assert.deepEqual(parse({ office_health_state: "ok", office_health_reason: "collect_failed" }), {
    state: "ok", reason: "", stateKeyAlarm: false, warm: idleWarm
  });
  /* Round 75 — 시각 키 표 경보는 상태와 별개 불리언이다. 문자열 "false" 는 참이 아니다. */
  assert.equal(parse({ office_health_state: "ok", office_health_reason: "ok", state_key_drift: { alarm: true } }).stateKeyAlarm, true);
  assert.equal(parse({ office_health_state: "ok", office_health_reason: "ok", state_key_drift: { alarm: "false" } }).stateKeyAlarm, false);
  assert.equal(parse(null), null);
  assert.equal(parse("ok"), null);
});

test("화면에 상태 목록 손 사본을 다시 넣으면 자가 검증이 잡는다", () => {
  const drifted = app + '\nvar OFFICE_HEALTH_STATES = ["ok", "degraded"];\n';
  const result = selfCheck({ repo: REPO_ROOT, appSource: drifted });
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((problem) => problem.includes("손 사본")), result.problems.join("\n"));
});

test("모르는 사유 코드를 계약에 넣으면 자가 검증이 잡는다", () => {
  const broken = JSON.parse(JSON.stringify(contract));
  broken.office_health.reasons.degraded.push("표식 분할 실패");
  const result = selfCheck({ repo: REPO_ROOT, contract: broken });
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((problem) => problem.includes("코드 모양")), result.problems.join("\n"));
});

test("설정 화면은 배포 상태를 코드로만 보여 준다 — 실브라우저", async () => {
  const run = await startOfficeRun();
  try {
    /* CORS·봉투는 공용 목이 붙인다 — `/health` 만 경로별 handler 로 답한다(Round 58 규칙). */
    await run.mock({
      statusKey: "round62-health-pass",
      appsScript: () => ({ ok: false, error: "unauthorized" }),
      handlers: {
        "/health": () => ({ status: "ok", office_health_state: "degraded", office_health_reason: "collect_failed" })
      }
    });
    await run.open({ e2e: true });
    await run.page.evaluate(() => {
      sessionStorage.setItem("jabis-office-google-session", "round62-health-token");
      sessionStorage.setItem("jabis-office-pass", "google-session");
    });
    await run.page.reload({ waitUntil: "networkidle" });
    await run.page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
    await run.page.click('[data-screen="chat"]');
    await run.page.waitForSelector("#b-cfg-btn");
    await run.page.click("#b-cfg-btn");
    const text = await readText(run.page, "#b-cfg-health", /처리 실패/);
    assert.match(text, /배포 상태 이상 · 처리 실패\(collect_failed\)/, text);
  } finally {
    await run.close();
  }
});
