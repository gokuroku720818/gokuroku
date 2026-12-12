import test from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";
import { resolve } from "node:path";
import vm from "node:vm";

import { checkGenerated } from "../scripts/gen-contract-module.mjs";
import { REPO_ROOT } from "../scripts/contract-selfcheck.mjs";
import { startOfficeRun } from "./lib/office-run.mjs";
import { encryptStatusBody } from "./lib/office-mocks.mjs";

/* Round 84 — 4단계 [레드팀] 16사이클 (화면·서비스 워커).

   공격 셋을 고정한다.
   1. 기동 워밍(`state_key_warm`)의 **타입·모순** — Round 83 은 값이 계약 어휘 안인지만 보았다.
      `partial: "false"` 는 화면에서 사라지고 리포트에서는 참이 되어 같은 응답이 표면마다 갈렸다.
      `reason` 과 `sources` 가 모순인 페이로드는 "정상 + 조치"로 초록이었다.
   2. 서버·시트에서 온 텍스트의 **보이지 않는 서식 문자**(양방향 오버라이드·제로폭) — 글자 순서를
      뒤집어 금액·순위를 다른 값처럼 읽히게 한다.
   3. **서비스 워커 업데이트 경계** — 선택 자산 하나의 404 가 install 을 막아 사용자를 옛 화면에
      가두고, 오프라인 `reg.update()` 거절이 콘솔 오류로 남던 자리.

   그리고 실데이터보다 큰 규모(이벤트 200건·수익 60줄, 공격 문자열 포함)를 실제 브라우저로 열어
   XSS·가로 넘침·스크롤 높이를 확인한다.
 */

const app = await readFile(resolve(REPO_ROOT, "app.js"), "utf8");
const swSource = await readFile(resolve(REPO_ROOT, "sw.js"), "utf8");

function extractFn(source, name) {
  const start = source.indexOf("function " + name + "(");
  assert.ok(start >= 0, `${name} 함수를 찾지 못했습니다`);
  const open = source.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`${name} 함수 본문이 닫히지 않았습니다`);
}

function appHealthParser() {
  const generated = checkGenerated(REPO_ROOT);
  assert.equal(generated.ok, true, generated.problems.join("\n"));
  const payload = generated.payload;
  const body = [
    "var OFFICE_HEALTH_STATES = " + JSON.stringify(payload.office_health_states) + ";",
    "var OFFICE_HEALTH_REASONS = " + JSON.stringify(payload.office_health_reasons) + ";",
    "var OFFICE_HEALTH_WARM_ACTIONS = " + JSON.stringify(payload.office_health_warm_actions) + ";",
    "var OFFICE_HEALTH_WARM_CODES = " + JSON.stringify(payload.office_health_warm_action_codes) + ";",
    "var OFFICE_HEALTH_WARM_PARTIAL = " + JSON.stringify(payload.office_health_warm_partial_action) + ";",
    extractFn(app, "parseOfficeHealth")
  ].join("\n");
  return new Function(body + "\nreturn parseOfficeHealth;")();
}

const IDLE_WARM = { attempted: false, failed: 0, partial: false, reason: "", action: "", shape: false };

function goodWarm(overrides = {}) {
  return {
    attempted: true, ok: true, sources: 4, missing: 1, failed: 0, attempts: 1,
    reason: "", partial: false, action: "none", at: "2026-12-07T11:00:00+09:00", ...overrides
  };
}

function healthWith(warm) {
  return { office_health_state: "ok", office_health_reason: "ok", state_key_warm: warm };
}

/* ── 1. 워밍 모양 ───────────────────────────────────────────────────── */

test("워밍 블록이 없으면 '시도 안 함' 그대로다 — 옛 백엔드에서 경고를 만들지 않는다", () => {
  const parse = appHealthParser();
  assert.deepEqual(parse({ office_health_state: "ok", office_health_reason: "ok" }).warm, IDLE_WARM);
});

test("정상·부분 실패 블록은 그대로 읽고, 조치는 계약 표에서만 온다", () => {
  const parse = appHealthParser();
  assert.deepEqual(parse(healthWith(goodWarm())).warm,
    { attempted: true, failed: 0, partial: false, reason: "", action: "none", shape: false });
  const partial = parse(healthWith(goodWarm({ sources: 2, failed: 3, partial: true, action: "check_network" })));
  assert.equal(partial.warm.partial, true);
  assert.equal(partial.warm.action, "check_network");
  assert.equal(partial.warm.shape, false);
});

test("타입이 틀린 워밍은 조용히 '정상'이 되지 않고 shape 로 표시된다", () => {
  const parse = appHealthParser();
  const bads = [
    goodWarm({ partial: "false", action: "none" }),
    goodWarm({ partial: "true", action: "check_network" }),
    goodWarm({ ok: "true" }),
    goodWarm({ attempted: 1 }),
    goodWarm({ sources: "4" }),
    goodWarm({ failed: true }),
    goodWarm({ attempts: -1 }),
    goodWarm({ reason: 3, action: "" }),
    goodWarm({ action: ["none"] }),
    goodWarm({ action: "made_up_code" }),
    goodWarm({ reason: "made_up_reason", action: "" })
  ];
  for (const warm of bads) {
    const parsed = parse(healthWith(warm));
    assert.ok(parsed && parsed.warm, `워밍을 통째로 버렸습니다: ${JSON.stringify(warm)}`);
    assert.equal(parsed.warm.shape, true, `모양 오류를 놓쳤습니다: ${JSON.stringify(warm)}`);
    assert.equal(parsed.warm.action, "", "모양이 틀린 응답에 조치 코드를 붙였습니다");
  }
});

test("모순된 워밍(사유+읽음, 부분 실패 표시 누락, 조치 불일치)도 shape 다", () => {
  const parse = appHealthParser();
  const contradictions = [
    goodWarm({ reason: "branch_missing", sources: 4, failed: 0, action: "check_branch" }),
    goodWarm({ sources: 4, failed: 2, partial: false, action: "none" }),
    goodWarm({ partial: true, failed: 0, action: "check_network" }),
    goodWarm({ action: "set_token" })
  ];
  for (const warm of contradictions) {
    assert.equal(parse(healthWith(warm)).warm.shape, true, JSON.stringify(warm));
  }
});

test("옛 백엔드 블록(partial·action 없음)은 모양 오류가 아니라 옛 계약으로 읽는다", () => {
  const parse = appHealthParser();
  const legacy = { attempted: true, ok: true, sources: 5, failed: 0, attempts: 1,
    reason: "", at: "2026-12-07T06:40:00+09:00" };
  const parsed = parse(healthWith(legacy));
  assert.equal(parsed.warm.shape, false, "옛 계약 블록을 모양 오류로 몰았습니다");
  assert.equal(parsed.warm.action, "none");
  assert.equal(parsed.warm.partial, false);
  /* 옛 블록이라도 사유와 관측의 모순은 그대로 검문한다. */
  const contradictory = parse(healthWith({ ...legacy, reason: "branch_missing" }));
  assert.equal(contradictory.warm.shape, true);
  /* 타입은 옛 블록에서도 검문한다. */
  assert.equal(parse(healthWith({ ...legacy, failed: "0" })).warm.shape, true);
});

test("계약에 워밍 표가 없으면 판정하지 않는다(옛 캐시에서 거짓 경고 금지)", () => {
  const body = [
    "var OFFICE_HEALTH_STATES = [\"ok\",\"empty_window\",\"degraded\"];",
    "var OFFICE_HEALTH_REASONS = [[\"ok\",\"ok\"]];",
    "var OFFICE_HEALTH_WARM_ACTIONS = {};",
    "var OFFICE_HEALTH_WARM_CODES = [];",
    "var OFFICE_HEALTH_WARM_PARTIAL = \"\";",
    extractFn(app, "parseOfficeHealth")
  ].join("\n");
  const parse = new Function(body + "\nreturn parseOfficeHealth;")();
  const parsed = parse(healthWith(goodWarm()));
  assert.deepEqual(parsed.warm, IDLE_WARM);
});

/* ── 2. 보이지 않는 서식 문자 ──────────────────────────────────────── */

test("esc 는 양방향·제로폭 서식 문자를 지우고 이모지 결합자는 남긴다", () => {
  const esc = new Function(extractFn(app, "esc") + "\nreturn esc;")();
  const spoof = "12\u202e345\u200b6\u200e7\u200f8\u2066\u2069\ufeff";
  assert.equal(esc(spoof), "12345678");
  assert.equal(esc("가족👨\u200d👩\u200d👧"), "가족👨\u200d👩\u200d👧");
  assert.equal(esc("<b>"), "&lt;b&gt;");
});

/* ── 3. 서비스 워커 업데이트 경계 ───────────────────────────────────── */

function workerHarness({ coreAddAllError = null, fetchImpl } = {}) {
  const handlers = new Map();
  const storage = new Map();
  const pending = [];
  const fetches = [];
  const makeCache = () => ({
    entries: new Map(),
    async addAll(urls) {
      if (coreAddAllError) throw coreAddAllError;
      for (const url of urls) {
        const href = typeof url === "string" ? url : url.url;
        this.entries.set(new URL(href, "https://example.test/app/").toString(), { core: true });
      }
    },
    async put(request, response) { this.entries.set(typeof request === "string" ? request : request.url, response); },
    async match(request, options) {
      const key = typeof request === "string" ? request : request.url;
      if (this.entries.has(key)) return this.entries.get(key);
      if (options && options.ignoreSearch) {
        const base = key.split("?")[0];
        for (const [candidate, value] of this.entries) {
          if (candidate.split("?")[0] === base) return value;
        }
      }
      return undefined;
    },
    async add(url) {
      const res = await fetchImpl(url, {});
      if (!res.ok) throw new Error("404");
      this.entries.set(new URL(url, "https://example.test/app/").toString(), res);
    }
  });
  const caches = {
    async open(name) { if (!storage.has(name)) storage.set(name, makeCache()); return storage.get(name); },
    async keys() { return [...storage.keys()]; },
    async delete(name) { return storage.delete(name); }
  };
  const self = {
    location: { origin: "https://example.test" },
    registration: { scope: "https://example.test/app/" },
    clients: { async claim() {} },
    skipWaiting() {},
    addEventListener(type, handler) { handlers.set(type, handler); }
  };
  const fetchProxy = async (input, init) => {
    fetches.push(String(input));
    return fetchImpl(input, init);
  };
  class RequestStub {
    constructor(url, init = {}) { this.url = String(url); this.cache = init.cache || "default"; }
  }
  vm.runInNewContext(swSource, { self, caches, URL, Headers, Response, Promise, Request: RequestStub, fetch: fetchProxy });
  return {
    storage, handlers, fetches,
    async dispatch(type, event = {}) {
      let dispatching = true;
      event.waitUntil = (promise) => {
        if (!dispatching) throw new Error("waitUntil after dispatch");
        pending.push(Promise.resolve(promise));
      };
      handlers.get(type)(event);
      dispatching = false;
      await Promise.all(pending.splice(0));
      return event;
    }
  };
}

const CACHE_NAME = "jabis-office-" + swSource.match(/var CACHE = CACHE_PREFIX \+ "(v\d+)";/)[1];

test("선택 자산(상태 파일·아바타)이 404·오프라인이어도 install 은 성공한다 — 옛 화면에 갇히지 않는다", async () => {
  for (const broken of ["status.enc.json", "jarvis-avatar.jpg"]) {
    const worker = workerHarness({
      fetchImpl: async (url) => (String(url).includes(broken)
        ? { ok: false, status: 404, clone() { return this; } }
        : new Response("ok", { status: 200 }))
    });
    await worker.dispatch("install");
    const cache = worker.storage.get(CACHE_NAME);
    assert.ok(cache, `${broken} 404 로 install 이 실패했습니다`);
    assert.ok(cache.entries.has("https://example.test/app/index.html"), "핵심 자산이 빠졌습니다");
    assert.ok(worker.fetches.some((url) => url.includes(broken)), `${broken} 을 시도하지 않았습니다`);
  }
});

test("핵심 자산 설치가 실패하면 예전처럼 후보 캐시를 지우고 install 을 거절한다", async () => {
  const worker = workerHarness({ coreAddAllError: new Error("offline"), fetchImpl: async () => new Response("ok") });
  await assert.rejects(worker.dispatch("install"), /offline/);
  assert.deepEqual([...worker.storage.keys()], []);
});

test("필수 목록은 ?v= 자산·셸만이고 선택 자산은 따로다", async () => {
  const core = swSource.match(/var ASSETS = \[([\s\S]*?)\];/)[1];
  assert.doesNotMatch(core, /status\.enc\.json|jarvis-avatar/);
  const optional = swSource.match(/var OPTIONAL_ASSETS = \[([\s\S]*?)\];/)[1];
  assert.match(optional, /status\.enc\.json/);
  assert.match(optional, /jarvis-avatar\.jpg/);
  for (const asset of [...optional.matchAll(/"\.\/([^"]*)"/g)].map((m) => m[1])) {
    await access(resolve(REPO_ROOT, asset));  // 지금 저장소에는 있어야 한다
  }
});

test("오프라인 reg.update() 거절은 콘솔 오류로 새지 않는다", async () => {
  const refresh = new Function(extractFn(app, "refreshServiceWorkerRegistration")
    + "\nreturn refreshServiceWorkerRegistration;")();
  const rejections = [];
  const onRejection = (reason) => rejections.push(reason);
  process.on("unhandledRejection", onRejection);
  try {
    refresh({ update: () => Promise.reject(new TypeError("Failed to fetch")) });
    refresh({ update: () => { throw new Error("sync"); } });
    refresh(null);
    await new Promise((done) => setTimeout(done, 20));
  } finally {
    process.off("unhandledRejection", onRejection);
  }
  assert.deepEqual(rejections, [], "update() 거절이 처리되지 않았습니다");
});

test("업데이트 대기 중 오프라인 — 새 ?v= 자산이 없으면 같은 캐시의 옛 자산으로 버틴다(빈 화면 금지)", async () => {
  const worker = workerHarness({ fetchImpl: async () => { throw new Error("offline"); } });
  await worker.dispatch("install");
  const cache = worker.storage.get(CACHE_NAME);
  const oldKey = "https://example.test/app/data/rooms.json?v=20261207gc156";
  cache.entries.set(oldKey, new Response("old-data", { status: 200, headers: { "content-type": "application/json" } }));
  let response;
  await worker.dispatch("fetch", {
    request: { method: "GET", url: "https://example.test/app/data/rooms.json?v=20261208gc157", mode: "no-cors" },
    respondWith(promise) { response = promise; }
  });
  const hit = await response;
  assert.equal(hit.status, 200, "새 자산이 오프라인일 때 504 로 떨어졌습니다");
  assert.equal(await hit.text(), "old-data");
  assert.equal(hit.headers.get("x-office-cache"), "stale-version");
});

/* ── 4. 실규모 + 공격 문자열 E2E ────────────────────────────────────── */

const PASS = "round84-scale";
const STATUS = encryptStatusBody({
  generatedAt: new Date().toISOString(),
  agent: { name: "자비스", state: "가동 중" },
  rooms: [], timeline: [],
  selfImprovements: { updatedAt: new Date().toISOString(), meetings: [] },
  dashboard: { updatedAt: "2026-12-07 11:00", openTasks: [], routines: [], calendar: { events: [] }, pickleActivities: [] }
}, PASS);

const HOSTILE = "</strong><img src=x onerror=\"window.__xss=(window.__xss||0)+1\">"
  + "<script>window.__xss=99</script> & <b>굵게</b> ' \" \u202e\u200b\u0000 끝";

function heavyEvents(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: String(index + 1),
    owner: index % 2 ? "오공" : "우현",
    event: `${index + 1}번 ${HOSTILE} ` + "아주 긴 경품 이름 ".repeat(8),
    deadline: index % 4 === 0 ? "2027-01" : "2026-12-20",
    draw_date: "12/20",
    status: ["발표대기", "응모완료", "당첨", "미당첨", "기타"][index % 5],
    link: index % 7 === 0 ? "javascript:alert(1)" : "https://example.com/event",
    note: HOSTILE + " 메모 " + "조건·안내·문의 ".repeat(20),
    updated_at: "2026-12-07 11:00:00"
  }));
}

test("이벤트 200건 공격 문자열 — XSS 0·가로 넘침 0·목록 높이 고정·콘솔 0", async () => {
  const run = await startOfficeRun({ viewport: { width: 390, height: 844 } });
  const errors = [];
  run.page.on("pageerror", (error) => errors.push(error.message));
  run.page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  try {
    const items = heavyEvents(200);
    await run.mock({
      statusKey: PASS,
      appsScript: () => ({ ok: true, tasks: [] }),
      automations: { ok: true, configured: true, updated_at: "2026-12-07 11:00", routines: [] },
      events: {
        ok: true, configured: true, updated_at: "2026-12-07 11:00", count: items.length, items,
        counts: { 발표대기: 40, 응모완료: 40, 당첨: 40, 미당첨: 40, 기타: 40 }, owners: { 오공: 100, 우현: 100 }
      },
      newsAnalyses: { ok: true, configured: true, updated_at: "", items: [] },
      ssalmeok: {
        ok: true, configured: true, updated_at: "2026-12-07 11:00", source: "attack",
        summary: { total_earned: 999999999999, today_earned: 414770 },
        referral_codes: [],
        /* 최근 수익 패널은 그리지 않게 됐다(2026-12-10 사용자 지시) — 공격 문자열이
           화면에 닿지 않으므로 수익 내역은 이 테스트의 공격 표면에서 빠졌다. */
        daily_income: [],
        surveys: [], routines: [], counts: { income_rows: 60 }
      },
      dashboard: { ok: true, found: false, updated_at: "" },
      openMemos: { ok: true, items: [], hidden_threads: [] },
      briefings: { ok: true, items: [] },
      handlers: {
        "/health": () => ({
          status: "ok", office_health_state: "ok", office_health_reason: "ok",
          features: ["office_round84", "office_warm_shape_round84"],
          state_key_warm: goodWarm()
        })
      }
    });
    await run.page.addInitScript((pass) => {
      try {
        sessionStorage.setItem("jabis-office-google-session", pass);
        sessionStorage.setItem("jabis-office-pass", "google-session");
      } catch {}
    }, PASS);
    await run.open({ e2e: true });
    await run.page.waitForFunction(() => window.__office && window.__office.ready);
    await run.page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
    /* 대시보드 첫 그리기는 잠금 해제 전에 지나갈 수 있다 — 사용자가 ⟳ 를 누르는 것과 같은 경로. */
    await run.page.evaluate(() => {
      const events = document.getElementById("dash-events-refresh");
      if (events) events.click();
      const ssal = document.getElementById("dash-ssal-refresh");
      if (ssal) ssal.click();
    });
    await run.page.waitForFunction(() => {
      const box = document.getElementById("dash-ssal-coupang");
      return box && box.querySelectorAll(":scope > li").length > 0;
    }, null, { timeout: 15000 });
    await run.page.waitForFunction(() => {
      const tag = (document.getElementById("dash-events-tag") || {}).textContent || "";
      return tag.includes("200");
    }, null, { timeout: 15000 });

    const dash = await run.page.evaluate(() => {
      const list = document.getElementById("dash-events-list");
      const ssal = document.getElementById("dash-ssalmeok");
      const coupang = document.getElementById("dash-ssal-coupang");
      return {
        xss: window.__xss || 0,
        rows: list ? list.querySelectorAll(":scope > li").length : 0,
        listHeight: list ? Math.round(list.getBoundingClientRect().height) : 0,
        listScroll: list ? list.scrollHeight : 0,
        ssalHeight: ssal ? Math.round(ssal.getBoundingClientRect().height) : 0,
        coupangRows: coupang ? coupang.querySelectorAll(":scope > li").length : 0,
        imgs: document.querySelectorAll("#dash-events-list img, #dash-ssal-coupang img").length,
        scripts: document.querySelectorAll("#dash-events-list script, #dash-ssal-coupang script").length,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        links: Array.from(document.querySelectorAll("#dash-events-list a")).map((a) => a.getAttribute("href")),
        bidi: /[\u202a-\u202e\u2066-\u2069\u200b]/.test(
          (document.getElementById("dash-events-list") || {}).textContent || "")
      };
    });
    assert.equal(dash.xss, 0, "주입한 문자열이 실행됐습니다");
    assert.equal(dash.imgs, 0, "이벤트 목록에 <img> 가 만들어졌습니다");
    assert.equal(dash.scripts, 0, "이벤트 목록에 <script> 가 만들어졌습니다");
    assert.equal(dash.rows, 200, `이벤트 행 ${dash.rows}건`);
    assert.ok(dash.overflow <= 1, `가로 넘침 ${dash.overflow}px`);
    assert.ok(dash.links.every((href) => href && !/^javascript:/i.test(href)), "javascript: 링크가 남았습니다");
    assert.equal(dash.coupangRows, 1, `쿠팡 파트너스 '기록 없음' 1줄: ${dash.coupangRows}`);
    assert.ok(dash.listHeight <= 360, `목록 높이가 고정 상한을 넘었습니다: ${dash.listHeight}px`);
    assert.ok(dash.listScroll > dash.listHeight, "200건이 내부 스크롤로 들어가지 않았습니다");
    assert.ok(dash.ssalHeight < 6000, `쌀먹 카드 ${dash.ssalHeight}px`);
    assert.equal(dash.bidi, false, "보이지 않는 서식 문자가 화면까지 왔습니다");
    /* 외부 뉴스 CSV 로딩 실패는 샌드박스 네트워크 탓 — 스크립트 오류만 본다. */
    const scriptErrors = errors.filter(text => !text.startsWith("Failed to load resource"));
    assert.deepEqual(scriptErrors, [], scriptErrors.join(" | "));
  } finally {
    await run.close();
  }
});
