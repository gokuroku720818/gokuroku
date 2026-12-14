import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile, cp, readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";

import { startOfficeRun } from "./lib/office-run.mjs";
import { assertCacheVersions } from "./lib/cache-version.mjs";
import { injectFailure } from "./lib/failure.mjs";
import { mockOfficeRoutes } from "./lib/office-mocks.mjs";
import {
  OFFICE_API_ORIGIN, instrumentRoutes, routeChain, routeState, routeSummary, routeTrace, trackRoute
} from "./lib/route-registry.mjs";
import {
  buildModule, checkGenerated, escapeForScript, expectedModule, moduleProblems, parseModule
} from "../scripts/gen-contract-module.mjs";
import { selfCheck, CONTRACT_REL, REPO_ROOT } from "../scripts/contract-selfcheck.mjs";

/* Round 64 — 4단계 [레드팀] 16사이클.

   이 파일이 고정하는 계약
   1. 생성 모듈은 **공격적인 계약 문자열**에서도 안전하다 — `<`/`>`·U+2028/U+2029 는 이스케이프되고,
      데이터 구간은 주석 표식으로 경계가 고정되며, 손편집은 바이트 대조·구조 검사·CLI `--check` 셋 다 실패한다.
   2. `localStorage` 상태 이력은 **믿지 않는다** — 미래·고대 시각, 모르는 상태·사유, 태그 문자열,
      거대 배열이 화면 문구가 되지 않는다. 계약 모듈이 없으면 카드·설정·토스트가 이유를 밝힌다.
   3. 여러 탭이 같은 상태 변화를 보면 토스트는 한 번만 뜨고, 폴링 실패는 지수 백오프(10→20→40→60분)로 물러난다.
   4. 라우트 장부는 **동시 요청**의 폴백을 경합하지 않는다(`answered`/`fallbacks`/`inFlight` 분리) —
      URL 하나의 사슬과 층(context → page) 우선순위까지 재구성한다.
 */

const app = await readFile(join(REPO_ROOT, "app.js"), "utf8");
const contractText = await readFile(join(REPO_ROOT, CONTRACT_REL), "utf8");

// ── 1. 생성 모듈 무결성 ──────────────────────────────────────────────
test("캐시 버전이 최소값·쌍 정책을 지키고 세 파일이 같은 버전을 가리킨다", async () => {
  const v = await assertCacheVersions(assert, { minGc: 142, minSw: 242, label: "round65" });
  const html = v.html;
  assert.match(html, new RegExp(`contract-generated\\.js\\?v=${v.asset}`), "index.html 이 생성 모듈을 싣지 않습니다");
  assert.ok(html.indexOf("contract-generated.js") < html.indexOf("app.js?v="), "생성 모듈은 app.js 앞에 실려야 한다");
});

test("저장소의 생성 모듈은 계약 바이트 그대로이고 CLI --check 도 통과한다", () => {
  const result = checkGenerated(REPO_ROOT);
  assert.equal(result.ok, true, result.problems.join("\n"));
  assert.deepEqual(moduleProblems(readFileSync(join(REPO_ROOT, "contract-generated.js"), "utf8")), []);
  const run = spawnSync(process.execPath, ["scripts/gen-contract-module.mjs", "--check"], {
    cwd: REPO_ROOT,
    encoding: "utf8"
  });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
  assert.deepEqual(selfCheck({ repo: REPO_ROOT }).problems, []);
});

test("손편집한 생성 모듈은 바이트 대조·구조 검사·CLI 가 모두 실패로 잡는다", async () => {
  const dir = await mkdtemp(join(tmpdir(), "round64-contract-"));
  await mkdir(join(dir, "contracts"), { recursive: true });
  await cp(join(REPO_ROOT, CONTRACT_REL), join(dir, "contracts", "ssalmeok.contract.json"));
  const good = expectedModule(dir);
  await writeFile(join(dir, "contract-generated.js"), good, "utf8");
  assert.equal(checkGenerated(dir).ok, true);

  /* 1) 값만 살짝 바꾼 손편집 — 구문은 멀쩡하다. */
  const edited = good.replace('"시도"', '"시도!"');
  await writeFile(join(dir, "contract-generated.js"), edited, "utf8");
  const result = checkGenerated(dir);
  assert.equal(result.ok, false, "손편집이 통과했습니다");
  assert.match(result.problems.join("\n"), /계약과 다릅니다/);

  /* 2) 꼬리에 다른 대입을 덧붙인 손편집 — 구조 검사가 잡는다. */
  const tail = good + "root.SSALMEOK_CONTRACT.version = 999;\n";
  assert.equal(checkGenerated(dir).payload.version, parseModule(good).version);
  assert.ok(moduleProblems(tail).some((problem) => /꼬리/.test(problem)), moduleProblems(tail).join("\n"));

  /* 3) 데이터 구간 표식이 없으면 payload 를 읽지 못한다. */
  assert.equal(parseModule(good.replace("/*@contract-data*/", "")), null);
});

test("계약 문자열 공격은 이스케이프되고, 모듈을 실행해도 원래 문자열로 돌아온다", () => {
  const attackLabel = "</script><img src=x onerror=alert(1)>";
  const attackReason = "a\u2028b\u2029c\u0000d";
  const attackContract = {
    version: 99,
    fingerprint: { value: "f".repeat(64) },
    automation_metrics: {
      keys: ["attempts"],
      limits: { attempts: 10 },
      labels: { attempts: attackLabel },
      suffix_keys: []
    },
    office_health: {
      states: ["ok", "degraded"],
      reasons: { ok: ["ok"], degraded: [attackReason] }
    }
  };
  const text = buildModule(JSON.stringify(attackContract));
  assert.doesNotMatch(text, /<\/script/i, "raw `</script>` 가 남았습니다");
  assert.equal((text.match(/[<>]/g) || []).length, 0, "데이터에 이스케이프되지 않은 <,> 가 있습니다");
  assert.equal(/[\u2028\u2029]/.test(text.slice(text.indexOf("/*@contract-data*/"))), false, "U+2028/29 가 남았습니다");
  assert.deepEqual(moduleProblems(text), [], moduleProblems(text).join("\n"));

  const sandbox = {};
  vm.runInNewContext(text, { window: sandbox });
  const payload = sandbox.SSALMEOK_CONTRACT;
  assert.equal(payload.auto_metric_labels[0][1], attackLabel, "실행 후 문자열이 달라졌습니다");
  assert.equal(payload.office_health_reasons[1][1], attackReason);
  assert.deepEqual(parseModule(text), JSON.parse(JSON.stringify(payload)), "parseModule 이 실행 결과와 다릅니다");
});

test("계약 라벨에 제어문자·태그 조각이 들어오면 자가 검사가 실패한다", () => {
  const broken = JSON.parse(contractText);
  broken.automation_metrics.labels.attempts = "<b>";
  const result = selfCheck({ repo: REPO_ROOT, contract: broken, appSource: app });
  assert.ok(result.problems.some((problem) => /제어문자·태그 조각/.test(problem)), result.problems.join("\n"));
});

test("escapeForScript 는 HTML·JS 경계를 깨는 문자만 바꾸고 값은 그대로다", () => {
  const raw = "<a>&\u2028\u2029</a>";
  const escaped = escapeForScript(raw);
  assert.equal(/[<>\u2028\u2029]/.test(escaped), false, escaped);
  assert.equal(JSON.parse(`"${escaped}"`), raw);
});

// ── 2. 상태 이력 위조·오염 (실브라우저) ────────────────────────────────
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

async function openUnlocked(run, options = {}) {
  await run.mock({
    statusKey: "round64-health",
    appsScript: () => ({ ok: false, error: "unauthorized" }),
    handlers: { "/health": () => ({ status: "ok", office_health_state: "ok", office_health_reason: "ok" }) },
    ...options
  });
  await run.open({ e2e: true });
  await run.page.reload({ waitUntil: "networkidle" });
  await run.page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
}

test("오염된 이력 — 미래·고대 시각, 모르는 상태·사유, 태그 문자열이 화면 문구가 되지 않는다", async () => {
  const now = Date.now();
  const poison = [
    { at: now + 3600 * 1000, state: "ok", reason: "ok" },                        /* 미래 — 버린다 */
    { at: 1e12, state: "degraded", reason: "collect_failed" },                   /* 2001년 — 버린다 */
    { at: now - 90 * 1000, state: "bogus_state", reason: "x" },                  /* 모르는 상태 */
    { at: now - 50 * 1000, state: "degraded", reason: "<img src=x onerror=alert(1)>" },
    { at: "abc", state: "ok", reason: "ok" },
    null, 42, [1, 2], "junk",
    { at: now - 30 * 1000, state: "empty_window", reason: "no_active_markers" },
    { at: now - 20 * 1000, state: "degraded", reason: "split_failed" }
  ];
  const run = await startOfficeRun();
  try {
    await unlock(run.page, "round64-history");
    await openUnlocked(run);
    /* 건강 확인이 성공하면 '첫 관측(ok)'이 이력에 한 줄 붙는다 — 이 테스트는 저장소 검문만 보려고
       /health 를 실패시켜 그 줄을 만들지 않는다. */
    await run.fail("/health", { status: 500 });
    await run.page.evaluate(({ key, entries }) => localStorage.setItem(key, JSON.stringify(entries)), {
      key: HEALTH_HISTORY_KEY,
      entries: poison
    });
    await run.page.reload({ waitUntil: "networkidle" });
    await run.page.waitForFunction(() => !document.documentElement.classList.contains("locked"));

    const history = await run.page.evaluate(() => window.__office.healthHistory());
    /* Round 65 — 부팅 `/health` 실패도 이제 이력에 남는다(실패 종류를 구분). 상태 관측만 골라 본다. */
    const stateful = history.filter((entry) => entry.state);
    assert.equal(stateful.length, 3, JSON.stringify(history));
    assert.deepEqual(stateful.map((entry) => entry.state), ["degraded", "empty_window", "degraded"]);
    assert.deepEqual(stateful.map((entry) => entry.reason), ["", "no_active_markers", "split_failed"]);
    assert.ok(stateful[0].at <= stateful[1].at && stateful[1].at <= stateful[2].at, "시각 오름차순이 아닙니다");
    assert.equal(stateful[0].reason, "", "모르는 사유는 빈 값으로 접혀야 합니다");
    for (const entry of history.filter((item) => !item.state)) {
      assert.equal(entry.error, "http", "실패 이력은 종류를 밝혀야 합니다");
    }

    await run.page.click('[data-screen="chat"]');
    await run.page.waitForSelector("#b-cfg-btn");
    await run.page.click("#b-cfg-btn");
    const text = await run.page.$eval("#b-cfg-health-history", (el) => el.textContent);
    assert.match(text, /이상\(사유 미상\)/, text);
    assert.match(text, /장애 아님/, text);
    assert.doesNotMatch(text, /img|onerror|script/i, "공격 문자열이 화면에 남았습니다");
  } finally {
    await run.close();
  }
});

test("정상 이력은 상한(5)을 넘지 않고, 실패 이력은 별도 칸을 쓴다", async () => {
  const now = Date.now();
  const entries = [];
  for (let index = 0; index < 9; index += 1) {
    entries.push({ at: now - (9 - index) * 1000, state: index % 2 ? "ok" : "empty_window", reason: index % 2 ? "ok" : "no_active_markers" });
  }
  /* 일부러 순서를 섞는다 — 화면은 저장 순서를 믿지 않는다. */
  const shuffled = [entries[4], entries[0], entries[8], entries[2], entries[6], entries[1], entries[7], entries[3], entries[5]];
  const run = await startOfficeRun();
  try {
    await unlock(run.page, "round64-history-cap");
    await openUnlocked(run);
    await run.fail("/health", { status: 500 });
    await run.page.evaluate(({ key, rows }) => localStorage.setItem(key, JSON.stringify(rows)), {
      key: HEALTH_HISTORY_KEY,
      rows: shuffled
    });
    await run.page.reload({ waitUntil: "networkidle" });
    await run.page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
    const history = await run.page.evaluate(() => window.__office.healthHistory());
    /* Round 66 — 정상 관측 5칸·실패 관측 3칸을 따로 쓴다. 이 저장소에는 정상 관측만 있으므로
       정상 상한(5)이 그대로 적용되고, 부팅 실패(HTTP)는 별도 칸(최대 3)에 남는다. */
    const stateful = history.filter((entry) => entry.state);
    assert.equal(stateful.length, 5, `정상 이력 상한이 바뀌었습니다: ${JSON.stringify(history)}`);
    assert.ok(history.filter((entry) => entry.error).length <= 3, "실패 이력 상한(3)을 넘었습니다");
    const ats = stateful.map((entry) => entry.at);
    assert.deepEqual(ats, ats.slice().sort((a, b) => a - b), "오름차순이 아닙니다");
    assert.deepEqual(ats, entries.slice(-5).map((entry) => entry.at), "가장 최근 상태 관측이 아닙니다");
  } finally {
    await run.close();
  }
});

test("모르는 상태 코드는 상태가 아니라 '응답 모양 오류'로 남고, 설정 화면이 그렇게 밝힌다", async () => {
  /* Round 65 — 응답은 왔지만 계약 밖 상태다. 예전에는 이력에서 사라졌고 문구는 '알 수 없는 응답 코드'
     하나로 뭉갰다. 이제 상태(empty_window·degraded)와 구분되는 실패 관측(`error: "shape"`)이다. */
  let health = { office_health_state: "boom_bang", office_health_reason: "ok" };
  const run = await startOfficeRun();
  try {
    await unlock(run.page, "round64-unknown-state");
    await openUnlocked(run, {
      handlers: { "/health": () => ({ status: "ok", ...health }) }
    });
    await run.page.click('[data-screen="chat"]');
    await run.page.waitForSelector("#b-cfg-btn");
    await run.page.click("#b-cfg-btn");
    await run.page.evaluate(() => window.__office.refreshHealth());
    await run.page.waitForFunction(() => /응답 모양이 계약과 다릅니다/.test(document.querySelector("#b-cfg-health")?.textContent || ""));
    const history = await run.page.evaluate(() => window.__office.healthHistory());
    /* 부팅 자동 조회와 수동 refreshHealth() 타이밍에 따라 1~2건이 쌓일 수 있다. */
    assert.ok(history.length >= 1 && history.length <= 2, JSON.stringify(history));
    const last = history[history.length - 1];
    assert.equal(last.state, "");
    assert.equal(last.error, "shape");
  } finally {
    await run.close();
  }
});

// ── 3. 다중 탭 토스트 중복 · 폴링 백오프 ───────────────────────────────
test("두 탭이 같은 degraded 를 보면 토스트는 한 번만 뜨고, 표식이 없으면 다시 뜬다", async () => {
  let health = { office_health_state: "ok", office_health_reason: "ok" };
  const run = await startOfficeRun();
  try {
    await unlock(run.page, "round64-tabs-a");
    await openUnlocked(run, {
      handlers: { "/health": () => ({ status: "ok", ...health }) }
    });
    /* 둘째 탭은 잠금을 풀지 않아도 된다 — 토스트와 `refreshHealth` 는 잠금과 무관하게 돈다.
       (잠금 해제는 서버 인증 목이 필요한데, 목은 첫 탭에만 걸려 있다.) */
    const second = await run.newPage();
    await second.goto(run.officeUrl(run.url, { e2e: true }), { waitUntil: "domcontentloaded" });
    await second.waitForFunction(() => !!(window.__office && window.__office.ready));

    health = { office_health_state: "degraded", office_health_reason: "collect_failed" };
    await run.page.evaluate(() => window.__office.refreshHealth());
    await run.page.waitForFunction(() => window.__office.health().state === "degraded");
    await run.page.waitForFunction(() => window.__office.toast().code === "office_health_degraded");
    const firstSeq = await run.page.evaluate(() => window.__office.toast().seq);

    /* 둘째 탭에는 목이 없다 — 같은 목 헬퍼로 health 만 읽게 한다(같은 응답을 두 탭이 본다). */
    await mockOfficeRoutes(second, {
      statusKey: "round64-tabs-b",
      appsScript: () => ({ ok: false, error: "unauthorized" }),
      handlers: { "/health": () => ({ status: "ok", ...health }) }
    });

    /* 둘째 탭 — 같은 사건. 표식이 60초 안이라 토스트를 띄우지 않는다. */
    const before = await second.evaluate(() => window.__office.toast().seq);
    await second.evaluate(() => window.__office.refreshHealth());
    await second.waitForFunction(() => window.__office.health().state === "degraded");
    assert.equal(await second.evaluate(() => window.__office.toast().seq), before, "둘째 탭이 토스트를 중복으로 띄웠습니다");

    /* 표식을 지우면 같은 변화가 다시 알림이 된다 — 억제가 '표식' 때문임을 확인. */
    health = { office_health_state: "ok", office_health_reason: "ok" };
    await second.evaluate(() => localStorage.removeItem("jabis-office-health-notify-v1"));
    await second.evaluate(() => window.__office.refreshHealth());
    await second.waitForFunction(() => window.__office.health().state === "ok");
    health = { office_health_state: "degraded", office_health_reason: "collect_failed" };
    await second.evaluate(() => window.__office.refreshHealth());
    await second.waitForFunction(() => window.__office.toast().code === "office_health_degraded");
    assert.ok((await second.evaluate(() => window.__office.toast().seq)) > before + 1);
    assert.equal(firstSeq >= 1, true);
  } finally {
    await run.close();
  }
});

test("폴링 실패는 10→20→40→60분으로 물러나고 성공하면 10분으로 돌아온다", async () => {
  const run = await startOfficeRun();
  try {
    await unlock(run.page, "round64-backoff");
    await openUnlocked(run);
    const base = 10 * 60 * 1000;
    const initial = await run.page.evaluate(() => window.__office.healthPoll());
    assert.equal(initial.delay >= base * 0.9 && initial.delay <= base * 1.1, true, JSON.stringify(initial));
    assert.equal(initial.scheduled, true);

    const control = await run.fail("/health", { status: 500 });
    const step = async (previous) => {
      await run.page.evaluate(() => window.__office.tickHealth());
      await run.page.waitForFunction((want) => window.__office.healthPoll().failures >= want, previous.failures + 1);
      return run.page.evaluate(() => window.__office.healthPoll());
    };
    /* 부팅 확인이 이미 실패했을 수 있다 — 지금 실패 횟수에서 한 단계씩 올린다. */
    let poll = await run.page.evaluate(() => window.__office.healthPoll());
    const start = poll.failures;
    poll = await step(poll);
    assert.equal(poll.delay, Math.min(6 * base, base * (2 ** Math.min(start + 1, 8))), JSON.stringify(poll));
    poll = await step(poll);
    poll = await step(poll);
    poll = await step(poll);
    assert.equal(poll.delay, 6 * base, "상한(60분)에서 멈춰야 합니다");
    assert.equal(poll.maxDelay, 6 * base);

    await control.restore();
    await run.page.evaluate(() => window.__office.tickHealth());
    await run.page.waitForFunction(() => window.__office.healthPoll().failures === 0);
    poll = await run.page.evaluate(() => window.__office.healthPoll());
    assert.equal(poll.delay >= base * 0.9 && poll.delay <= base * 1.1, true, JSON.stringify(poll));
    assert.equal(poll.nextAt > Date.now(), true);
  } finally {
    await run.close();
  }
});

// ── 4. 계약 모듈 없음 — 조용한 0 이 아니라 안내 ────────────────────────
test("생성 모듈을 못 읽으면 카드·설정·토스트가 이유를 밝힌다", async () => {
  const run = await startOfficeRun();
  try {
    await unlock(run.page, "round64-no-contract");
    await run.mock({
      statusKey: "round64-no-contract",
      appsScript: () => ({ ok: false, error: "unauthorized" })
    });
    /* 생성 모듈만 실패시킨다 — 배포 캐시가 옛/잘린 파일을 물었을 때와 같은 상태. */
    await run.fail("**/contract-generated.js*", { status: 404 });
    await run.page.goto(run.officeUrl(run.url, { e2e: true }), { waitUntil: "domcontentloaded" });
    await run.page.waitForFunction(() => !!(window.__office && window.__office.ready));
    await run.page.waitForFunction(() => !document.documentElement.classList.contains("locked"));

    assert.equal(await run.page.evaluate(() => window.__office.contractReady()), false);
    await run.page.waitForFunction(() => window.__office.toast().code === "office_contract_missing");
    const toastText = await run.page.evaluate(() => window.__office.toast().text);
    assert.match(toastText, /읽지 못했습니다/);

    const note = await run.page.$eval("#dash-contract-note", (el) => ({ text: el.textContent, hidden: el.hidden }));
    assert.equal(note.hidden, false, "대시보드 안내가 숨겨져 있습니다");
    assert.match(note.text, /계약 모듈/);

    await run.page.click('[data-screen="chat"]');
    await run.page.waitForSelector("#b-cfg-btn");
    await run.page.click("#b-cfg-btn");
    assert.match(await run.page.$eval("#b-cfg-health", (el) => el.textContent), /계약 모듈 없음/);
  } finally {
    await run.close();
  }
});

// ── 5. 라우트 장부 — 동시 요청·URL 사슬·층 우선순위 ────────────────────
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

test("동시 요청에서 아직 답하지 않은 요청은 answered 가 아니라 inFlight 다", async () => {
  const scope = fakeScope();
  instrumentRoutes(scope);
  const control = await injectFailure(scope, "/api/office/events", { status: 500, delayMs: 60 });
  const handler = scope.routes[0].handler;
  const route = fakeRoute(`${OFFICE_API_ORIGIN}/api/office/events`);

  const pending = handler(route);            /* 지연 응답 — 아직 fulfill 전 */
  const mid = control.trace()[0];
  assert.equal(mid.calls, 1);
  assert.equal(mid.answered, 0, "아직 답하지 않은 요청을 answered 로 셌습니다");
  assert.equal(mid.inFlight, 1, JSON.stringify(mid));
  const summary = routeSummary(scope);
  assert.equal(summary.inFlight, 1);
  assert.equal(summary.answered, 0);

  await pending;
  const done = control.trace()[0];
  assert.equal(done.answered, 1);
  assert.equal(done.inFlight, 0);
  assert.equal(route.calls.fulfill, 1);
  assert.equal(control.count, 1);
});

test("동시 요청 두 개가 한 실패 규칙을 거치면 폴백은 요청 단위로 센다", async () => {
  const scope = fakeScope();
  instrumentRoutes(scope);
  const control = await injectFailure(scope, "/api/office/events", { sequence: [{ status: 500 }, "pass"] });
  const handler = scope.routes[0].handler;
  const a = fakeRoute(`${OFFICE_API_ORIGIN}/api/office/events`);
  const b = fakeRoute(`${OFFICE_API_ORIGIN}/api/office/events`);

  await Promise.all([handler(a), handler(b)]);
  const [entry] = control.trace();
  assert.equal(entry.calls, 2);
  assert.equal(entry.answered, 1, "한 요청만 실패로 답해야 합니다");
  assert.equal(entry.fallbacks, 1, "한 요청만 폴백해야 합니다");
  assert.equal(entry.inFlight, 0);
  assert.equal(a.calls.fulfill + b.calls.fulfill, 1);
  assert.equal(a.calls.fallback + b.calls.fallback, 1);
});

test("URL 하나의 사슬 — 페이지 규칙이 먼저, context 규칙이 뒤, 남은 횟수까지 보인다", async () => {
  const ledger = routeState(fakeScope());       /* 빈 장부 하나를 페이지·context 가 공유 */
  const context = fakeScope("context");
  const page = fakeScope("page");
  instrumentRoutes(context, { state: ledger });
  instrumentRoutes(page, { state: ledger });
  await trackRoute(context, `${OFFICE_API_ORIGIN}/**`, () => {});
  const control = await injectFailure(page, "/api/office/events", { times: 2 });
  const url = `${OFFICE_API_ORIGIN}/api/office/events`;

  let chain = control.chain(url);
  assert.deepEqual(chain.map((entry) => entry.layer), ["page", "context"], JSON.stringify(chain));
  assert.deepEqual(chain.map((entry) => entry.injected), [true, false]);
  assert.equal(chain[0].remaining, 2);
  assert.equal(chain[1].remaining, null, "공용 목은 무한이므로 null");

  const route = fakeRoute(url);
  await page.routes[0].handler(route);
  chain = control.chain(url);
  assert.equal(chain[0].answered, 1);
  assert.equal(chain[0].remaining, 1);
  assert.equal(route.calls.fulfill, 1);
  assert.deepEqual(routeChain(page, "https://example.com/elsewhere"), []);
});

test("실브라우저: 페이지 규칙이 fallback 하면 context 규칙이 답한다(층 우선순위)", async () => {
  const run = await startOfficeRun();
  try {
    const probe = `${run.url.replace(/\/+$/, "")}/round64-probe`;
    await run.context.route("**/round64-probe", (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ from: "context" })
    }));
    await run.page.route(probe, (route) => route.fallback());

    const body = await run.page.evaluate(async (url) => {
      const response = await fetch(url, { cache: "no-store" });
      return response.json();
    }, probe);
    assert.equal(body.from, "context", "context 규칙이 답하지 않았습니다");

    const pageTrace = routeTrace(run.page).filter((entry) => entry.spec === probe);
    assert.equal(pageTrace.length, 1);
    assert.equal(pageTrace[0].fallbacks, 1);
    assert.equal(pageTrace[0].answered, 0);

    const contextTrace = routeTrace(run.context).filter((entry) => entry.spec === "**/round64-probe");
    assert.equal(contextTrace.length, 1);
    assert.equal(contextTrace[0].answered, 1, JSON.stringify(contextTrace));
    assert.deepEqual(
      routeChain(run.page, probe).map((entry) => entry.layer),
      ["page", "context"],
      "장부의 사슬 순서가 브라우저 동작과 다릅니다"
    );
  } finally {
    await run.close();
  }
});

test("브라우저는 이력 값을 textContent 로만 그린다 — innerHTML 경로에 넣지 않는다", () => {
  const block = app.slice(app.indexOf("function officeHealthHistoryText"), app.indexOf("function noteOfficeHealth"));
  assert.match(block, /\.textContent = officeHealthHistoryText\(\)|officeHealthHistoryText\(\)/);
  assert.doesNotMatch(block, /innerHTML/);
  assert.doesNotMatch(app, /innerHTML\s*=\s*[^;]*officeHealthHistory/, "이력이 innerHTML 로 들어갑니다");
});
