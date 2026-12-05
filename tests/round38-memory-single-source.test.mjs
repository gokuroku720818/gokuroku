import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import {
  blockMatches,
  renderJsBlock,
  renderPyBlock,
  renderJsBlock as renderScreen,
  STATUS_ALIAS_GROUPS
} from "../scripts/status-aliases.mjs";
import { assertCacheVersions, readCacheVersions } from "./lib/cache-version.mjs";
import { MOBILE_VIEWPORT, officeUrl, openOffice, startStaticServer } from "./lib/office-page.mjs";

/* Round 38 — 2단계 [단순화·효율] 10사이클.
   1) 세 기억(취소 요청·결과 대기·취소 거절)이 `persistedMemory` 한 추상화를 쓴다 — 수명·개수
      정리, 다중 탭 병합, tombstone 적용이 한 곳에서 나오고, 지운 적 없는 기억은 빈
      `…-drop-v1` 키를 만들지 않는다. tombstone 수명은 그 기억의 값 수명과 같다.
   2) `loadNewsAnalyses` 가 429 를 구분해 백오프하고, 성공하면 기본 간격으로 돌아온다.
   3) e2e 는 `?e2e=1` 을 공용 헬퍼로만 붙인다(테스트 안에 맨 문자열이 없다).
   4) 캐시 버전 확인이 공용 헬퍼 하나에서 나온다(gc108 · v208 이상).
   5) 상태 별칭표는 `scripts/status-aliases.mjs` 가 정본이고 화면·워커 블록이 그 파생이다. */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

function extractFn(name) {
  const start = app.indexOf("function " + name + "(");
  assert.ok(start >= 0, `${name} 함수를 찾지 못했습니다`);
  const open = app.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < app.length; i += 1) {
    if (app[i] === "{") depth += 1;
    else if (app[i] === "}") {
      depth -= 1;
      if (depth === 0) return app.slice(start, i + 1);
    }
  }
  throw new Error(`${name} 함수 본문이 닫히지 않았습니다`);
}

function fakeStorage(initial = {}) {
  return {
    data: { ...initial },
    writes: [],
    getItem(key) { return Object.prototype.hasOwnProperty.call(this.data, key) ? this.data[key] : null; },
    setItem(key, value) { this.data[key] = String(value); this.writes.push(key); },
    removeItem(key) { delete this.data[key]; }
  };
}

const idKey = (value) => {
  const s = String(value == null ? "" : value).replace(/[\u200b-\u200d\ufeff]/g, "").trim();
  return /^[0-9]+$/.test(s) ? String(Number(s)) : s;
};

/* ── 1. 저장 기억 단일 추상화 ─────────────────────────────────────── */

function makeMemory(ls, now, key, opts) {
  const body = [
    extractFn("readPersisted"), extractFn("tombstoneKey"), extractFn("readTombstones"), extractFn("tombstoneSpillKey"), extractFn("readTombstoneSpill"), extractFn("writeTombstoneSpill"),
    extractFn("writeTombstones"), extractFn("applyTombstones"), extractFn("stampPastTombstones"),
    extractFn("mergePersisted"), extractFn("persistedMemory")
  ].join("\n");
  return new Function(
    "localStorage", "Date", "taskIdKey", "MERGE_TOMBSTONE_TTL_MS", "MERGE_TOMBSTONE_MAX", "MERGE_TOMBSTONE_SPILL_MAX",
    body + "\nreturn persistedMemory(arguments[6], arguments[7]);"
  )(ls, { now: () => now.value }, idKey, 24 * 60 * 60 * 1000, 200, 400, key, { ...opts });
}

test("한 추상화가 수명 정리·병합·tombstone·조회를 모두 맡는다", () => {
  const now = { value: 1_800_000_000_000 };
  const ls = fakeStorage();
  const key = "jabis-office-task-cancel-v1";
  const a = makeMemory(ls, now, key, { ttlMs: 15 * 60 * 1000 });

  a.remember("007");
  assert.ok(a.at("7") > 0, "`007` 과 `7` 은 같은 행이다");
  a.save();
  assert.ok(JSON.parse(ls.data[key])["7"] > 0, "저장소에 남는다");

  /* 다른 탭이 같은 기기를 본다 — 저장된 값을 복원한다. */
  const b = makeMemory(ls, now, key, { ttlMs: 15 * 60 * 1000 });
  b.load();
  assert.ok(b.at("7") > 0);

  /* 지우면 drop 이 남아, 지우기 전에 읽어 둔 다른 탭의 옛 값도 되살아나지 않는다. */
  b.at("7");
  b.save(["7"]);
  const c = makeMemory(ls, now, key, { ttlMs: 15 * 60 * 1000 });
  c.load();
  assert.equal(c.at("7"), 0);
  delete c.store["7"];
  c.save();
  assert.equal(JSON.parse(ls.data[key])["7"], undefined);

  const stale = makeMemory(ls, now, key, { ttlMs: 15 * 60 * 1000 });
  stale.load();
  stale.store["7"] = now.value - 60_000;      /* 지운 탭이 닫힌 뒤 옛 복사본이 저장해도 */
  stale.save();
  assert.equal(JSON.parse(ls.data[key])["7"], undefined, "tombstone 이 부활을 막는다");

  /* 15분이 지나면 조회도 저장도 버린다. */
  now.value += 16 * 60 * 1000;
  const later = makeMemory(ls, now, key, { ttlMs: 15 * 60 * 1000 });
  later.load();
  later.store["7"] = now.value - 20 * 60 * 1000;
  assert.equal(later.at("7"), 0, "수명이 지난 값은 0");
  later.save();
  assert.equal(JSON.parse(ls.data[key])["7"], undefined);
});

test("지운 적 없는 기억은 빈 `-drop-v1` 키를 만들지 않는다", () => {
  const now = { value: 1_800_000_000_000 };
  const ls = fakeStorage();
  const key = "jabis-office-cancel-refused-v1";
  const memory = makeMemory(ls, now, key, { ttlMs: 24 * 60 * 60 * 1000, max: 200 });
  memory.remember("12");
  memory.save();
  memory.save();
  assert.equal(ls.writes.includes(key + "-drop-v1"), false, "빈 tombstone 파일을 쓰지 않는다");
  assert.equal(ls.data[key + "-drop-v1"], undefined);
  assert.ok(JSON.parse(ls.data[key])["12"] > 0);
});

test("tombstone 수명은 그 기억의 값 수명과 같다", () => {
  const now = { value: 1_800_000_000_000 };
  const ls = fakeStorage();
  const key = "jabis-office-task-cancel-v1";
  const memory = makeMemory(ls, now, key, { ttlMs: 15 * 60 * 1000 });
  memory.save(["31"]);
  assert.ok(JSON.parse(ls.data[key + "-drop-v1"])["31"] > 0, "지운 표식을 남긴다");
  now.value += 16 * 60 * 1000;                  /* 값 수명(15분)이 지나면 표식도 필요 없다 */
  memory.save();
  assert.deepEqual(JSON.parse(ls.data[key + "-drop-v1"]), {}, "기억 수명과 같이 표식도 만료된다");
});

test("개수 상한은 오래된 것부터 버리고 저장소에도 반영한다", () => {
  const now = { value: 1_800_000_000_000 };
  const key = "jabis-office-cancel-refused-v1";
  const saved = {};
  for (let id = 1; id <= 205; id += 1) saved[String(id)] = now.value - (206 - id) * 1000;
  const ls = fakeStorage({ [key]: JSON.stringify(saved) });
  const memory = makeMemory(ls, now, key, { ttlMs: 24 * 60 * 60 * 1000, max: 200 });
  memory.load();
  assert.equal(memory.at("1"), 0, "가장 오래된 기억부터 버린다");
  memory.save();
  assert.equal(Object.keys(JSON.parse(ls.data[key])).length, 200);
});

test("세 기억이 모두 그 추상화로 만들어졌다 — 손으로 반복하던 저장 코드가 없다", () => {
  assert.match(app, /persistedMemory\(CANCEL_KEY/);
  assert.match(app, /persistedMemory\(NEWS_AWAITING_KEY/);
  assert.match(app, /persistedMemory\(CANCEL_REFUSED_KEY/);
  const block = app.slice(app.indexOf("var cancelRequested = {};"), app.indexOf("function isCancelRequested"));
  assert.equal((block.match(/localStorage\.setItem/g) || []).length, 0, "기억마다 저장 코드를 따로 쓰지 않는다");
});

/* ── 2. 결과 파일 재읽기 429 백오프 ───────────────────────────────── */

function makeAnalyses(state, fetch) {
  const vars = app.match(/var newsAnalyses = \{[\s\S]*?var NEWS_ANALYSIS_TTL_MS = 5 \* 60 \* 1000;\n/);
  assert.ok(vars, "결과 캐시 선언을 찾지 못했습니다");
  const api = new Function(
    "Date", "isUnlocked", "paintNewsAnalyses", "fetchWithTimeout", "dashApiUrl",
    "officeAuthHeaders", "DASH_VIEW_TIMEOUT_MS", "newsAwaiting", "newsLatestRow", "stampMs",
    "saveNewsAwaiting", "addLive", "NEWS_WATCH_BASE_MS", "NEWS_WATCH_MAX_MS",
    vars[0] + "\nvar newsAnalysesFails = 0;\n" +
      extractFn("nextBackoffFails") + "\n" + extractFn("backoffDelay") + "\n" +
      [extractFn("newsAnalysesRetryDelay"), extractFn("noteNewsAnalyses"), extractFn("loadNewsAnalyses")].join("\n") +
      "\nreturn { load: loadNewsAnalyses, delay: newsAnalysesRetryDelay, state: newsAnalyses, fails: function () { return newsAnalysesFails; } };"
  )(
    { now: () => state.now },
    () => true,
    () => { state.paints += 1; },
    fetch,
    () => "https://example.test",
    () => {},
    15000,
    state.awaiting,
    () => null,
    () => 0,
    () => {},
    (text) => state.live.push(text),
    30000
    , 10 * 60 * 1000
  );
  return api;
}

function response(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

/* fetchWithTimeout 대역 — 다음 응답(또는 예외)을 Promise 로 돌려준다. */
const fetchStub = (state) => () => {
  state.calls += 1;
  try { return Promise.resolve(state.next()); }
  catch (error) { return Promise.reject(error); }
};

test("429 는 한 번에 8배로 물러나고 결과 단계의 강제 재읽기도 기다린다", async () => {
  const state = { now: 1_800_000_000_000, awaiting: {}, paints: 0, live: [], calls: 0, status: 429, body: {} };
  state.next = () => response(state.status, state.body);
  const api = makeAnalyses(state, fetchStub(state));

  await api.load(false);
  assert.equal(api.fails(), 3, "429 는 실패 3회분으로 본다");
  assert.equal(api.delay(), 240000, "240초 뒤 다시 시도");
  assert.ok(api.state.retryAt >= state.now + 240000);
  assert.ok(state.live.some((text) => text.includes("지연")), "사용자에게도 알린다");

  /* 결과 단계가 force 로 불러도 백오프 중에는 요청하지 않는다. */
  const before = state.calls;
  await api.load(true);
  assert.equal(state.calls, before, "백오프 중에는 강제 재읽기도 막는다");

  /* 백오프가 지나면 다시 시도하고, 성공하면 기본 간격으로 돌아온다. */
  state.now += 240000;
  state.status = 200;
  state.body = { ok: true, items: [] };
  await api.load(true);
  assert.equal(api.fails(), 0);
  assert.equal(api.delay(), 30000);
  assert.equal(api.state.retryAt, 0);
});

test("네트워크 오류도 30초 고정이 아니라 2배씩 늘어난다", async () => {
  const state = { now: 1_800_000_000_000, awaiting: {}, paints: 0, live: [], calls: 0, status: 0, body: {} };
  state.next = () => { throw new Error("network"); };
  const api = makeAnalyses(state, fetchStub(state));
  await api.load(false);
  assert.equal(api.delay(), 60000, "첫 실패는 60초");
  state.now += 60000;                      /* 백오프가 지난 뒤에만 다시 두드린다 */
  await api.load(false);
  assert.equal(api.delay(), 120000);
  state.next = () => response(200, { ok: true, items: [] });
  state.now += 120000;
  await api.load(false);
  assert.equal(api.delay(), 30000, "성공하면 기본 30초");
});

test("결과 재읽기 실패가 5분 캐시를 막지 않는다", async () => {
  const state = { now: 1_800_000_000_000, awaiting: {}, paints: 0, live: [], calls: 0, status: 429, body: {} };
  state.next = () => response(state.status, state.body);
  const api = makeAnalyses(state, fetchStub(state));
  await api.load(false);
  assert.ok(api.state.at <= state.now - 5 * 60 * 1000 + 240000, "실패는 캐시 시각을 과거로 밀어 재시도를 허용한다");
  assert.equal(api.state.error, "load");
});

/* ── 3. e2e 공용 헬퍼 ────────────────────────────────────────────── */

test("주소에 e2e 표시를 한 번만 붙인다", () => {
  const base = "http://127.0.0.1:9/";
  assert.equal(officeUrl(base, { e2e: false }), base);
  assert.equal(officeUrl(base, { e2e: true }), base + "?e2e=1");
  assert.equal(officeUrl(base + "?e2e=1", { e2e: true }), base + "?e2e=1", "두 번 붙이지 않는다");
  assert.match(officeUrl(base + "?x=1", { e2e: true }), /e2e=1/);
});

test("테스트는 `?e2e=1` 을 맨 문자열로 적지 않고 헬퍼를 쓴다", async () => {
  const dir = new URL("../tests/", import.meta.url);
  const files = (await readdir(dir)).filter((name) => name.endsWith(".test.mjs"));
  const offenders = [];
  for (const name of files) {
    const source = await readFile(new URL(name, dir), "utf8");
    source.split("\n").forEach((line, index) => {
      if (!line.includes("e2e=1")) return;
      const trimmed = line.trim();
      /* 주석·테스트 이름·검증 문장은 주소를 만드는 코드가 아니다. */
      if (/^(\*|\/\/|\/\*)/.test(trimmed)) return;
      if (/test\(|assert|readFile|includes\(|match\(/.test(line)) return;
      /* 주소를 실제로 만드는 줄만 잡는다 — goto/URLSearchParams/문자열 연결 대입. */
      if (!/\.goto\(|searchParams|\+\s*"\?e2e=1"|= .*e2e=1/.test(line)) return;
      offenders.push(`${name}:${index + 1} — ${trimmed}`);
    });
  }
  assert.deepEqual(offenders, [], "e2e 주소는 tests/lib/office-page.mjs 로만 만든다");
});

test("모바일 — 헬퍼로 열면 제어 훅이 열리고, 실사용 주소에는 없다", async () => {
  const { url, close } = await startStaticServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: MOBILE_VIEWPORT, serviceWorkers: "block" });
  const errors = [];
  try {
    const e2e = await context.newPage();
    e2e.on("pageerror", (error) => errors.push(error.message));
    await openOffice(e2e, url);
    assert.equal(await e2e.evaluate(() => typeof window.__office?.stats), "function");

    const plain = await context.newPage();
    plain.on("pageerror", (error) => errors.push(error.message));
    await openOffice(plain, url, { e2e: false });
    assert.equal(await plain.evaluate(() => typeof window.__office?.stats), "undefined");
    assert.equal(await plain.evaluate(() => typeof window.__office?.news), "function", "읽기 진단은 남는다");

    const overflow = await e2e.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, "가로 스크롤이 생겼습니다: " + overflow);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await close();
  }
});

/* ── 4. 캐시 버전 ────────────────────────────────────────────────── */

test("에셋·캐시 버전이 한 헬퍼에서 검증된다 (gc108 · v208)", async () => {
  const v = await assertCacheVersions(assert, { minGc: 108, minSw: 208, label: "Round 38" });
  const again = await readCacheVersions();
  assert.equal(v.asset, again.asset, "같은 파일에서 같은 버전이 나온다");
});

/* ── 5. 상태 별칭표 단일 소스 ────────────────────────────────────── */

test("화면 블록은 정본에서 찍은 그대로다", () => {
  assert.ok(blockMatches(app, renderScreen()), "app.js 의 표가 정본과 다릅니다 — scripts/status-aliases-sync.mjs 로 갱신하세요");
  assert.ok(renderJsBlock().includes(`running: ["running"`), "화면은 앱 문법(배열)으로 찍는다");
});

test("워커 블록도 같은 정본에서 나온다 — 워크스페이스 사본이 있으면 대조한다", async () => {
  const candidates = [
    new URL("../../../scheduled-actions/📋-pickle-office-작업함-릴레이-워커/pickup_logic.py", import.meta.url),
    new URL("file:///workspace/scheduled-actions/📋-pickle-office-작업함-릴레이-워커/pickup_logic.py")
  ];
  let source = null;
  for (const candidate of candidates) {
    try { source = await readFile(candidate, "utf8"); break; } catch { /* 다음 후보 */ }
  }
  if (!source) return;   /* 저장소 CI 에는 워커 사본이 없다 — 화면·정본 대조로 충분하다 */
  assert.ok(blockMatches(source, renderPyBlock()), "pickup_logic.py 의 표가 정본과 다릅니다 — scripts/status-aliases-sync.mjs 로 갱신하세요");
});

test("정본과 파일이 어긋나면 `--check` 가 실패한다 (CI 게이트)", () => {
  execFileSync(process.execPath, ["scripts/status-aliases-sync.mjs", "--check"], {
    cwd: new URL("..", import.meta.url), stdio: "pipe"
  });
});

test("정본 표는 화면·워커가 아는 정본 상태 다섯 가지를 모두 담는다", () => {
  assert.deepEqual(Object.keys(STATUS_ALIAS_GROUPS).sort(), ["canceled", "done", "failed", "pending", "running"]);
  assert.deepEqual(STATUS_ALIAS_GROUPS.pending, ["pending"]);
  assert.ok(STATUS_ALIAS_GROUPS.running.includes("진행중"));
});
