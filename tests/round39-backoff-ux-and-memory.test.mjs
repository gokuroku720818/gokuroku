import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createCipheriv, pbkdf2Sync, randomBytes } from "node:crypto";
import { chromium } from "playwright";
import { makeMemoryApi, envelopeOf, memoryBlock } from "./lib/memory-harness.mjs";
import { assertCacheVersions } from "./lib/cache-version.mjs";
import { MOBILE_VIEWPORT, startStaticServer } from "./lib/office-page.mjs";
import { readText } from "./lib/stable-text.mjs";

/* Round 39 — 3단계 [실전성·완성도] 10사이클 · 2) 백오프 실사용 UX 와 저장 기억 실측.
 *
 * 1) 백오프는 서버를 아끼지만 화면이 조용하면 사용자는 '멈췄다'고 읽는다. 결과 재읽기·watch 가
 *    429/백오프로 밀리면 **재시도 예정 시각과 남은 시간**, 그리고 **수동 재시도 버튼**을 보여 주고,
 *    누르면 쿨다운을 즉시 풀어 한 번 시도한다(그 시도가 실패하면 같은 규칙으로 다시 물러난다).
 * 2) 두 백오프(watch·결과 재읽기)는 같은 규칙 함수 두 개를 쓴다 — 한쪽만 고쳐 다른 쪽이
 *    30초 고정으로 남는 일을 막는다.
 * 3) `persistedMemory` 는 세션 삭제 목록에 상한을 두고, 저장을 **한 번만** 하며(이중 저장 제거),
 *    500건 이상에서도 실측 시간 안에 끝난다.
 */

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

function makeMemory(ls, now, key, opts) {
  const body = [extractFn("taskIdKey"), memoryBlock()].join("\n");
  return new Function(
    "localStorage", "Date", "taskIdKey", "MERGE_TOMBSTONE_TTL_MS", "MERGE_TOMBSTONE_MAX", "MERGE_TOMBSTONE_SPILL_MAX",
    body + "\nreturn persistedMemory(arguments[6], arguments[7]);"
  )(ls, { now: () => now.value }, idKey, 24 * 60 * 60 * 1000, 200, 400, key, { ...opts });
}

/* ── 1. 세션 삭제 목록 상한 ───────────────────────────────────────── */

test("세션 삭제 목록도 상한(200) 안에서만 자란다 — 최근 것이 남는다", () => {
  const now = { value: 1_800_000_000_000 };
  const memory = makeMemory(fakeStorage(), now, "jabis-office-task-cancel-v1", { ttlMs: 15 * 60 * 1000 });
  const drops = [];
  for (let id = 1; id <= 260; id += 1) drops.push(String(id));
  memory.save(drops);
  const kept = memory.drops();
  assert.equal(kept.length, 200, "세션 목록이 무한히 자라면 메모리·병합 비용도 자란다");
  assert.equal(kept.includes("260"), true, "최근에 지운 키는 남는다");
  assert.equal(kept.includes("1"), false, "가장 오래된 키부터 버린다");
});

/* ── 2. 이중 저장 제거 ───────────────────────────────────────────── */

test("저장은 한 번만 한다 — 병합 뒤 prune 이 또 쓰지 않는다", () => {
  const now = { value: 1_800_000_000_000 };
  const key = "jabis-office-cancel-refused-v1";
  const ls = fakeStorage({ [key]: JSON.stringify({ "7": now.value - 1000 }) });
  const memory = makeMemory(ls, now, key, { ttlMs: 24 * 60 * 60 * 1000, max: 200 });
  memory.load();
  ls.writes.length = 0;
  memory.remember("12");
  memory.save();
  assert.equal(ls.writes.filter((name) => name === key).length, 1, "같은 순간에 두 번 쓰지 않는다");
  assert.equal(ls.writes.filter((name) => name === key + "-drop-v1").length, 0, "지운 적 없으면 표식도 쓰지 않는다");
  assert.ok(envelopeOf(ls, key).items["12"] > 0);
  assert.ok(envelopeOf(ls, key).items["7"] > 0, "다른 탭의 살아 있는 값은 남는다");
});

test("만료 값은 병합 단계에서 함께 걸러진다 — 저장본에 남지 않는다", () => {
  const now = { value: 1_800_000_000_000 };
  const key = "jabis-office-task-cancel-v1";
  const ls = fakeStorage({
    [key]: JSON.stringify({ "5": now.value - 20 * 60 * 1000, "6": now.value - 60 * 1000 })
  });
  const memory = makeMemory(ls, now, key, { ttlMs: 15 * 60 * 1000 });
  memory.load();
  memory.save();
  const saved = envelopeOf(ls, key).items;
  assert.equal(saved["5"], undefined, "수명이 지난 값은 다른 탭이 남겼어도 버린다");
  assert.ok(saved["6"] > 0);
});

/* ── 3. 다량 행 성능 실측 ────────────────────────────────────────── */

test("1,200건(500건 이상) 저장·복원이 실측 시간 안에 끝난다", () => {
  const now = { value: 1_800_000_000_000 };
  const key = "jabis-office-cancel-refused-v1";
  const saved = {};
  for (let id = 1; id <= 1200; id += 1) saved[String(id)] = now.value - (1300 - id) * 1000;
  const ls = fakeStorage({ [key]: JSON.stringify(saved) });
  const memory = makeMemory(ls, now, key, { ttlMs: 24 * 60 * 60 * 1000, max: 200 });

  const loadStart = Date.now();
  memory.load();
  const loadMs = Date.now() - loadStart;
  assert.equal(Object.keys(memory.store).length, 200, "복원 때 상한을 지킨다");

  const saveStart = Date.now();
  memory.remember("9999");
  memory.save();
  const saveMs = Date.now() - saveStart;

  assert.ok(loadMs < 1500, `복원이 느립니다: ${loadMs}ms (1,200건)`);
  assert.ok(saveMs < 1500, `저장이 느립니다: ${saveMs}ms (1,200건)`);
  assert.equal(Object.keys(envelopeOf(ls, key).items).length, 200);
  /* 실측값은 실패했을 때만 보이면 충분하다 — 통과 시 로그를 늘리지 않는다. */
});

/* ── 4. 백오프 규칙 공용화 ───────────────────────────────────────── */

test("watch 와 결과 재읽기가 같은 규칙 함수를 쓴다 — 복사본이 없다", () => {
  for (const name of ["newsWatchDelay", "newsAnalysesRetryDelay"]) {
    const body = extractFn(name);
    assert.match(body, /backoffDelay\(/, `${name} 이 공용 규칙을 쓰지 않습니다`);
    assert.equal(body.includes("Math.pow("), false, `${name} 에 간격 계산이 복사돼 있습니다`);
  }
  for (const name of ["noteNewsPoll", "noteNewsAnalyses"]) {
    assert.match(extractFn(name), /nextBackoffFails\(/, `${name} 이 공용 실패 수 규칙을 쓰지 않습니다`);
  }
});

function makeBackoffPair(now) {
  const source = [
    "var newsWatchBackoff = { fails: 0, retryAt: 0 };",
    "var NEWS_WATCH_BASE_MS = 30000, NEWS_WATCH_MAX_MS = 600000;",
    "var newsAnalysesFails = 0, newsAnalyses = { retryAt: 0 };",
    "var newsSyncJobs = [];",
    "function armNewsSync() {} function addLive() {}",
    "function newsJobsOf(kind) { return newsSyncJobs.filter(function (job) { return job.kind === kind; }); }",
    extractFn("nextBackoffFails"),
    extractFn("backoffDelay"),
    extractFn("newsWatchDelay"),
    extractFn("newsAnalysesRetryDelay"),
    extractFn("noteNewsPoll"),
    extractFn("noteNewsAnalyses"),
    "return { watch: function (ok, reason) { return noteNewsPoll(ok, reason); },",
    "  analyses: function (ok, status) { return noteNewsAnalyses(ok, status); },",
    "  watchFails: function () { return newsWatchBackoff.fails; },",
    "  analysesFails: function () { return newsAnalysesFails; } };"
  ].join("\n");
  return new Function("Date", source)({ now: () => now.value });
}

test("같은 실패 순서면 두 백오프의 간격이 같다 — 429 는 한 번에 8배(240초)", () => {
  const now = { value: 1_800_000_000_000 };
  const pair = makeBackoffPair(now);
  const steps = [
    ["throttled", 429], ["network", 0], ["network", 0], ["network", 0], ["network", 0], ["network", 0]
  ];
  for (const [reason, status] of steps) {
    now.value += 1000;
    const watch = pair.watch(false, reason);
    const analyses = pair.analyses(false, status);
    assert.equal(watch, analyses, `${reason}: watch ${watch}ms ≠ 결과 ${analyses}ms`);
  }
  assert.equal(pair.watchFails(), pair.analysesFails());
  now.value += 1000;
  pair.watch(true);
  pair.analyses(true, 0);
  assert.equal(pair.watch(false, "network"), pair.analyses(false, 0), "성공 뒤 다시 실패해도 같은 규칙");
});

/* ── 5. e2e — 429 지연 안내와 수동 재시도 (390×844) ──────────────── */

const TEST_PASS = "round39-pass";

/* 현황(status.enc.json)을 이 테스트의 비밀번호로 암호화한다 — 대시보드가 현황을 받아야
   `paintData()` 가 뉴스 보드를 세우고 결과 재읽기가 시작된다(실사용과 같은 경로).
   앱의 decryptStatus 와 같은 규격: PBKDF2-SHA256 → AES-256-GCM, ct 뒤에 16바이트 인증 태그. */
function encryptedStatus(pass, payload) {
  const salt = randomBytes(16), iv = randomBytes(12), iter = 150000;
  const key = pbkdf2Sync(pass, salt, iter, 32, "sha256");
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final(), cipher.getAuthTag()]);
  return { salt: salt.toString("base64"), iv: iv.toString("base64"), ct: ct.toString("base64"), iter };
}

test("모바일 — 429 백오프 중 예정 시각·남은 시간을 보여 주고, [지금 다시]가 즉시 재시도한다", async () => {
  const { server, url, close } = await startStaticServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: MOBILE_VIEWPORT, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  const state = { fail429: true, analyses: 0 };
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    /* 429 는 이 테스트가 일부러 만든 응답이다 — 브라우저가 남기는 네트워크 로그는 오류가 아니다. */
    if (message.type() === "error" && !/status of 429/.test(message.text())) errors.push(message.text());
  });
  try {
    await page.route("**/data/status.enc.json*", (route) => route.fulfill({
      status: 200, contentType: "application/json; charset=utf-8",
      body: JSON.stringify(encryptedStatus(TEST_PASS, { agent: { state: "가동 중" }, updatedAt: "2026-12-05 07:40:00" }))
    }));
    await page.route("https://ai-debate-room-us.onrender.com/**", async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      const cors = { "access-control-allow-origin": "*" };
      if (pathname.endsWith("/api/office/status")) {
        await route.fulfill({ status: 200, contentType: "application/json; charset=utf-8", headers: cors,
          body: JSON.stringify({ ok: true, pin_required: false, pin_valid: true, status_key: TEST_PASS }) });
        return;
      }
      if (pathname.endsWith("/api/office/news-analyses")) {
        state.analyses += 1;
        if (state.fail429) {
          await route.fulfill({ status: 429, contentType: "application/json; charset=utf-8", headers: cors,
            body: JSON.stringify({ ok: false, error: "throttled" }) });
          return;
        }
        await route.fulfill({ status: 200, contentType: "application/json; charset=utf-8", headers: cors,
          body: JSON.stringify({ ok: true, items: [], updated_at: "2026-12-05 07:40:00" }) });
        return;
      }
      await route.fulfill({ status: 200, contentType: "application/json; charset=utf-8", headers: cors,
        body: JSON.stringify({ ok: true, items: [] }) });
    });
    await page.route("https://script.google.com/**", async (route) => {
      const u = new URL(route.request().url());
      const payload = { ok: true, tasks: [] };
      await route.fulfill({ status: 200, contentType: "application/javascript; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: (u.searchParams.get("callback") ? u.searchParams.get("callback") + "(" : "") +
          JSON.stringify(payload) + (u.searchParams.get("callback") ? ");" : "") });
    });
    await page.route("https://accounts.google.com/**", (route) => route.fulfill({
      status: 200, contentType: "text/javascript; charset=utf-8", body: "/* gsi stubbed */" }));

    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => {
      sessionStorage.setItem("jabis-office-google-session", "round39-token");
      sessionStorage.setItem("jabis-office-pass", "google-session");
      window.dispatchEvent(new Event("office-google-authenticated"));
    });
    await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
    await page.click('[data-screen="news"]');

    /* 429 → 백오프: 다음 시도 시각과 남은 시간, 그리고 수동 재시도 버튼이 보인다. */
    await page.waitForSelector("#news-backoff:not([hidden]) .news-backoff-retry", { timeout: 10000 });
    /* 안내 문구는 남은 시간을 다시 그리며 바뀐다 (Round 49) — 한 번 읽으면 재그리기 경계에서
       `약 N분`이 아직 없을 수 있다. 두 문구가 함께 보이는 순간까지 기다린 뒤 읽는다. */
    await page.waitForFunction(() => {
      const box = document.querySelector("#news-backoff:not([hidden])");
      const text = (box && box.textContent) || "";
      return /자동 재시도/.test(text) && /약 \d+분/.test(text);
    }, null, { timeout: 5000 });
    const text = await readText(page, "#news-backoff", /자동 재시도/);
    assert.match(text, /자동 재시도/);
    assert.match(text, /약 \d+분/);
    const info = await page.evaluate(() => window.__office.news());
    assert.equal(info.backoff, "result");
    assert.ok(info.retryInMs > 60000, `남은 시간이 보이지 않습니다: ${info.retryInMs}`);

    /* 쿨다운 중에는 스스로 다시 두드리지 않는다. */
    const before = state.analyses;
    await page.waitForTimeout(1200);
    assert.equal(state.analyses, before, "백오프 중에 요청이 나갔습니다");

    /* [지금 다시] — 쿨다운을 즉시 풀고 바로 한 번 시도, 성공하면 안내가 사라진다. */
    state.fail429 = false;
    await page.click("#news-backoff [data-news-retry]");
    await page.waitForFunction(() => window.__office.news().backoff === "", null, { timeout: 8000 });
    assert.ok(state.analyses > before, "수동 재시도가 즉시 요청하지 않았습니다");
    assert.equal(await page.isVisible("#news-backoff"), false, "성공했는데 지연 안내가 남아 있습니다");

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, "가로 스크롤이 생겼습니다: " + overflow);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await close();
  }
});

/* ── 6. 캐시 버전 ───────────────────────────────────────────────── */

test("에셋·캐시 버전이 한 헬퍼에서 검증된다 (gc109 · v209)", async () => {
  await assertCacheVersions(assert, { minGc: 109, minSw: 209, label: "Round 39" });
});
