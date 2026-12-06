import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

import { chromium } from "playwright";

import { launchBrowser, needsOwnBrowser, sharedEndpoint } from "./lib/shared-browser.mjs";
import { assertCacheVersions } from "./lib/cache-version.mjs";
import { REPO_ROOT } from "../scripts/gen-contract-module.mjs";

/* Round 71 — 3단계 [실전성·완성도] 16사이클.

   이 파일이 고정하는 계약
   1. **공용 브라우저** — 배치 러너가 띄운 Chromium 하나에 33개 테스트 파일이 접속하고, 파일이
      `browser.close()` 를 불러도 서버는 살아 있다(연결만 끊는다). 러너가 없으면(단독 실행) 예전처럼
      자기 브라우저를 띄운다 — 공유는 있으면 좋은 최적화이지 실행 조건이 아니다. 프로세스 인자가
      필요한 테스트(`args`)는 공유하지 않는다.
   2. 계약 v13 골든 표(`instant.golden_cases`)가 소수 3자리·`+0000`·`-00:00`·연 경계를 담고,
      화면의 두 함수가 그 표와 같은 답을 낸다 — `stampMs`(순간, ms)와 `evDueDate`(마감 날짜, KST).
   3. `evDueDate` 는 적힌 날짜가 아니라 **한국 날짜**를 쓴다(오프셋 적용). 시·분이 틀린 값은
      백엔드처럼 빈 값이고, 실제 볼트의 `24:00`·`(회차)`·`2027년 1월호` 는 버리지 않는다.
   4. 배치 러너 도움말·실패 안내가 `i/n` 이다(`<i>/n` 은 셸 리다이렉션으로 읽힌다).
 */

const execFileAsync = promisify(execFile);
const contract = JSON.parse(await readFile(join(REPO_ROOT, "contracts", "ssalmeok.contract.json"), "utf8"));
const appSource = await readFile(join(REPO_ROOT, "app.js"), "utf8");
const batchSource = await readFile(join(REPO_ROOT, "scripts", "test-batch.mjs"), "utf8");
const CASES = contract.instant.golden_cases;

function extractFn(name) {
  const start = appSource.indexOf("function " + name + "(");
  assert.ok(start >= 0, `${name} 함수를 찾지 못했습니다`);
  const open = appSource.indexOf("{", start);
  let depth = 0;
  for (let index = open; index < appSource.length; index += 1) {
    if (appSource[index] === "{") depth += 1;
    else if (appSource[index] === "}") {
      depth -= 1;
      if (depth === 0) return appSource.slice(start, index + 1);
    }
  }
  throw new Error(`${name} 함수 본문이 닫히지 않았습니다`);
}

function buildApi(names, prelude = "") {
  return new Function(
    prelude + names.map(extractFn).join("\n") +
      "\nreturn {" + names.map((name) => `${name}: ${name}`).join(", ") + "};"
  )();
}

const api = buildApi(["stampMs", "stampSortMs", "evDateClean", "evDueDate"], [
  `var INSTANT_OFFSET_MAX_MINUTES = ${contract.instant.offset_max_minutes};`,
  "var EV_DUE_YEAR_MIN = 1900, EV_DUE_YEAR_MAX = 2100;",
  "function pad2(n){ return (n < 10 ? \"0\" : \"\") + n; }"
].join("\n"));

// ── 0. 캐시 버전 ──────────────────────────────────────────────────────
test("캐시 버전이 gc144/sw v244 이상이고 세 파일이 같다", async () => {
  const v = await assertCacheVersions(assert, { minGc: 144, minSw: 244, label: "round71" });
  assert.ok(v.gc >= 144 && v.swVersion >= 244, `${v.asset} / ${v.swCache}`);
});

// ── 1. 골든 표 — 순간(stampMs) ────────────────────────────────────────
test("계약 v13 골든 표를 stampMs 가 모두 같은 순간으로 읽는다", () => {
  assert.ok(contract.version >= 13, `계약 버전: ${contract.version}`);
  assert.ok(CASES.length >= 26, `골든 표 ${CASES.length}행`);
  for (const row of CASES) {
    const got = api.stampMs(row.input);
    if (row.valid) {
      assert.equal(got, Date.parse(row.kst), `stampMs(${row.input}) = ${got}, 기대 ${row.kst}`);
    } else {
      assert.equal(got, null, `거부해야 할 값을 읽었습니다: ${row.input} → ${got}`);
    }
  }
});

test("1970-01-01T00:00:00Z 는 0, 읽을 수 없는 값은 null — Round 72 가 센티널을 나눴다", () => {
  /* 계약 `instant.sentinel`. 예전에는 둘 다 0 이라 `stampMs(...) >= since` 같은 비교에서 깨진 값이
     '요청 뒤에 생긴 값'으로 통과했다. 정렬에서는 null 을 가장 이른 자리(-Infinity)로 보낸다. */
  assert.equal(api.stampMs("1970-01-01T00:00:00Z"), 0);
  assert.equal(api.stampMs("그날"), null);
  assert.equal(api.stampSortMs("그날"), -Infinity);
  assert.equal(api.stampSortMs("1970-01-01T00:00:00Z"), 0);
  assert.equal(api.evDueDate("1970-01-01T00:00:00Z"), "1970-01-01");
});

// ── 2. 골든 표 — 마감 날짜(evDueDate) ────────────────────────────────
test("계약 골든 표의 due 와 evDueDate 가 모든 행에서 같다", () => {
  /* Round 72 — 연-월만 적힌 값(`2026-12`)은 '순간' 표가 아니라 마감 두 층(`deadline.month_cases`)이
     본다. 순간 표에서는 거부(due "")가 맞고, 마감 칸에서는 그 달 말일로 그린다. */
  const monthOnly = new Set(contract.deadline.month_cases.map((row) => row.input));
  for (const row of CASES) {
    if (monthOnly.has(row.input)) continue;
    assert.equal(api.evDueDate(row.input), row.due ?? "", `evDueDate(${row.input})`);
  }
  for (const row of contract.deadline.month_cases) {
    assert.equal(api.evDueDate(row.input), row.due, `evDueDate(${row.input})`);
  }
});

test("evDueDate 는 적힌 날짜가 아니라 한국 날짜를 쓴다", () => {
  assert.equal(api.evDueDate("2026-12-05T23:26:00Z"), "2026-12-06");     // UTC 밤 → KST 다음 날
  assert.equal(api.evDueDate("2026-12-05T13:43:18-14:00"), "2026-12-06"); // 서쪽 14시 → KST 다음 날
  assert.equal(api.evDueDate("1969-12-31T23:59:59Z"), "1970-01-01");      // 음수 epoch
  assert.equal(api.evDueDate("2100-12-31T23:00:00Z"), "");                // KST 로 넘어가면 범위 밖
});

// ── 3. 실제 볼트의 사람 표기 ──────────────────────────────────────────
test("실제 볼트 표기를 버리지 않는다 — 24:00·(회차)·한국어·점 표기", () => {
  assert.equal(api.evDateClean("2026-12-31(회차)"), "2026-12-31");
  assert.equal(api.evDateClean("2026-12-06 24:00"), "2026-12-06");
  assert.equal(api.evDateClean("2026-12-06T24:00:00"), "2026-12-06");
  assert.equal(api.evDateClean("2026.12.31"), "2026-12-31");
  assert.equal(api.evDateClean("2026년 12월 9일"), "2026-12-09");
  assert.equal(api.evDueDate("2026-12-31(회차)"), "2026-12-31");
  assert.equal(api.evDueDate("2026-12-06 24:00"), "2026-12-06");
  assert.equal(api.evDueDate("2027년 1월호"), "2027-01-31");   // 발행월 → 그 달 말일
  assert.equal(api.evDueDate("2027-01 초"), "2027-01-31");
  assert.equal(api.evDueDate("미공지"), "");
});

test("시·분이 틀린 값은 마감으로 그리지 않는다(백엔드와 같은 빈 값)", () => {
  assert.equal(api.evDueDate("2026-12-06 24:26:00"), "");
  assert.equal(api.evDueDate("2026-12-06 8:60:00"), "");
  assert.equal(api.evDueDate("2026-13-01 00:00:00"), "");
  assert.equal(api.evDueDate("2026-02-30 00:00:00"), "");
});

// ── 4. 공용 브라우저 ──────────────────────────────────────────────────
test("단독 실행 — 공용 주소가 없으면 각자 브라우저를 띄운다(예전 길로 되돌아감)", async () => {
  /* 이 파일도 배치 안에서 돌면 러너의 주소를 물려받는다 — 단독 실행을 흉내 내려고 잠시 지운다. */
  const saved = process.env.PLAYWRIGHT_WS_ENDPOINT;
  delete process.env.PLAYWRIGHT_WS_ENDPOINT;
  try {
    assert.equal(sharedEndpoint(), "");
    const browser = await launchBrowser();
    try {
      assert.ok(!browser.shared, "공용 주소가 없는데 공유 브라우저로 표시됐습니다");
      const page = await browser.newPage();
      await page.setContent("<b>단독</b>");
      assert.match(await page.content(), /단독/);
    } finally {
      await browser.close();
    }
  } finally {
    if (saved !== undefined) process.env.PLAYWRIGHT_WS_ENDPOINT = saved;
  }
});

test("공용 브라우저 — 서버에 접속해 쓰고, close 는 연결만 끊는다", async () => {
  const server = await chromium.launchServer({ headless: true, host: "127.0.0.1" });
  const endpoint = server.wsEndpoint().replace("://localhost:", "://127.0.0.1:");
  const before = process.env.PLAYWRIGHT_WS_ENDPOINT;
  process.env.PLAYWRIGHT_WS_ENDPOINT = endpoint;
  try {
    const first = await launchBrowser();
    assert.equal(first.shared, true);
    const page = await first.newPage();
    await page.setContent("<b>공용</b>");
    assert.match(await page.content(), /공용/);
    await first.close();

    /* 파일 하나가 끝나며 close 를 불러도 서버는 남아, 다음 파일(다음 연결)이 바로 붙는다. */
    const second = await launchBrowser();
    assert.equal(second.shared, true);
    const again = await second.newPage();
    await again.setContent("<b>다음</b>");
    assert.match(await again.content(), /다음/);
    await second.close();
  } finally {
    if (before === undefined) delete process.env.PLAYWRIGHT_WS_ENDPOINT;
    else process.env.PLAYWRIGHT_WS_ENDPOINT = before;
    await server.close();
  }
});

test("프로세스 인자가 필요한 테스트는 공유하지 않는다", () => {
  assert.equal(needsOwnBrowser(), false);
  assert.equal(needsOwnBrowser({ headless: true }), false);
  assert.equal(needsOwnBrowser({ headless: true, timeout: 60000 }), false);
  assert.equal(needsOwnBrowser({ args: ["--host-resolver-rules=MAP gokuroku.test 127.0.0.1"] }), true);
  assert.equal(needsOwnBrowser({ executablePath: "/usr/bin/chromium" }), true);
});

// ── 5. 배치 러너 — 공용 브라우저·안내 문구 ───────────────────────────
test("러너가 공용 브라우저를 띄워 자식에게 주소를 넘긴다", () => {
  assert.match(batchSource, /chromium\.launchServer\(/, "러너가 브라우저 서버를 띄우지 않습니다");
  assert.match(batchSource, /PLAYWRIGHT_WS_ENDPOINT: shared\.endpoint/, "자식 프로세스에 주소를 넘기지 않습니다");
  assert.match(batchSource, /--no-shared-browser/, "공유를 끄는 길이 없습니다");
  assert.match(batchSource, /공용 브라우저 1개/);
});

test("배치 안내는 i/n 이다 — `<i>/n` 은 셸 리다이렉션으로 읽힌다", async () => {
  assert.doesNotMatch(batchSource, /<i>\/n/);
  const failure = await execFileAsync(process.execPath, ["scripts/test-batch.mjs", "--shard", "5/4"], { cwd: REPO_ROOT })
    .then(() => null, (error) => error);
  assert.ok(failure, "잘못된 shard 가 통과했습니다");
  assert.match(String(failure.stderr), /--shard 형식은 i\/n 입니다/, String(failure.stderr));
});

test("--list 는 브라우저를 띄우지 않고 배치 경계만 보여 준다", async () => {
  const { stdout } = await execFileAsync(process.execPath, ["scripts/test-batch.mjs", "--list", "--batches", "2"],
    { cwd: REPO_ROOT, env: { ...process.env, PLAYWRIGHT_WS_ENDPOINT: "" } });
  assert.match(stdout, /^배치 1\/2: \d+개/m);
  assert.doesNotMatch(stdout, /공용 브라우저/);
});
