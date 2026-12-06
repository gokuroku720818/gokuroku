import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

import { assertCacheVersions } from "./lib/cache-version.mjs";
import { REPO_ROOT, checkGenerated } from "../scripts/gen-contract-module.mjs";
import { selfCheck } from "../scripts/contract-selfcheck.mjs";
import { DEFAULT_BATCHES, listTestFiles, parseShard, readTotals, splitBatches } from "../scripts/test-batch.mjs";

/* Round 70 — 2단계 [단순화·효율] 16사이클.

   이 파일이 고정하는 계약
   1. 계약 `instant.golden_cases` 한 표가 시각 파서의 기대값이다. 화면 `stampMs`(작업함 CreatedAt·
      뉴스 정렬)가 표의 **모든 행**에서 같은 순간(유효) 또는 0(거부)을 낸다 — 한 자리 시·소수 초·
      ±14:00 경계·+14:01 거부까지. 표는 계약 한 곳에만 있으므로 저장소마다 손으로 적지 않는다.
   2. 오프셋 상한은 숫자에서 파생한다 — 자가 검사는 840 을 못 박지 않고, 값의 범위(0~1439)와
      `server_at.pattern` 과의 일치를 본다. 계약을 다른 상한으로 바꾸면 import 가 깨지지 않고
      검사가 그 값을 따라간다.
   3. 캐시 번호는 `gc + 100 = sw` 쌍 정책과 최소값(이번 라운드 gc143·sw v243)만 본다 — 라운드를
      올릴 때 테스트 6곳의 숫자를 손으로 고치지 않는다(아래 회귀 검사가 그 자리를 지킨다).
   4. 91개 테스트 파일은 `scripts/test-batch.mjs` 가 빠짐없이·같은 경계로 나눈다. `npm run test:batch`.
 */

const CONTRACT_PATH = join(REPO_ROOT, "contracts", "ssalmeok.contract.json");
const contract = JSON.parse(await readFile(CONTRACT_PATH, "utf8"));
const appSource = await readFile(join(REPO_ROOT, "app.js"), "utf8");
const moduleText = await readFile(join(REPO_ROOT, "contract-generated.js"), "utf8");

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

const api = buildApi(["stampMs", "taskStampMs"], [
  `var INSTANT_OFFSET_MAX_MINUTES = ${contract.instant.offset_max_minutes};`
].join("\n"));

// ── 1. 계약 골든 표 ↔ 화면 파서 ─────────────────────────────────────
test("계약 v12 의 golden_cases 를 stampMs 가 모두 같은 순간으로 읽는다", () => {
  assert.ok(contract.version >= 12, `계약 v12 이상이어야 합니다: ${contract.version}`);
  const cases = contract.instant.golden_cases;
  assert.ok(Array.isArray(cases) && cases.length >= 9, "golden_cases 가 9개 미만입니다");
  for (const row of cases) {
    const got = api.stampMs(row.input);
    if (row.valid) {
      assert.equal(got, Date.parse(row.kst), `stampMs(${JSON.stringify(row.input)}) = ${got}, 기대 ${Date.parse(row.kst)} (${row.kst})`);
    } else {
      assert.equal(got, null, `거부해야 할 값을 시각으로 읽었습니다: ${JSON.stringify(row.input)}`);
    }
  }
});

test("한 자리 시·소수 초도 계약 표기다 — stampMs 가 초를 버리거나 시를 놓치지 않는다", () => {
  assert.equal(api.stampMs("2026-12-06 8:26:00"), api.stampMs("2026-12-06T08:26:00+09:00"));
  assert.equal(
    api.stampMs("2026-12-06T08:26:00.500+09:00") - api.stampMs("2026-12-06T08:26:00+09:00"),
    500,
    "소수 초를 밀리초로 읽지 않습니다"
  );
  assert.equal(api.taskStampMs({ CreatedAt: "2026-12-06 8:26:00" }), api.stampMs("2026-12-06T08:26:00+09:00"));
});

// ── 2. 캐시 번호 — 쌍 정책과 최소값만 ───────────────────────────────
test("캐시 버전은 gc143/sw243 이상이고 세 파일이 같은 버전을 가리킨다", async () => {
  const v = await assertCacheVersions(assert, { minGc: 143, minSw: 243, label: "round70" });
  assert.equal(v.swVersion, v.gc + 100);
});

test("테스트는 캐시·계약 버전을 손으로 고정하지 않는다 — 다음 라운드에 6곳을 고치지 않게", async () => {
  const names = (await readdir(join(REPO_ROOT, "tests"))).filter((name) => name.endsWith(".test.mjs")).sort();
  for (const name of names) {
    const source = await readFile(join(REPO_ROOT, "tests", name), "utf8");
    assert.ok(!/assert\.equal\(v\.gc, \d+\)/.test(source), `${name}: 캐시 gc 번호를 손으로 고정했습니다`);
    assert.ok(!/assert\.equal\(v\.swVersion, \d+\)/.test(source), `${name}: sw 캐시 번호를 손으로 고정했습니다`);
    assert.ok(!/assert\.equal\(contract\.version, \d+\)/.test(source), `${name}: 계약 버전을 손으로 고정했습니다`);
    assert.ok(!/assert\.match\(moduleText, \/"version":\d+\//.test(source), `${name}: 생성 모듈 버전을 손으로 고정했습니다`);
  }
});

// ── 3. 배치 러너 ────────────────────────────────────────────────────
test("배치 러너는 91개 파일을 빠짐없이 한 번씩, 같은 경계로 나눈다", async () => {
  const files = await listTestFiles();
  assert.ok(files.length >= 90, `테스트 파일이 ${files.length}개뿐입니다`);
  const batches = splitBatches(files, DEFAULT_BATCHES);
  assert.equal(batches.length, DEFAULT_BATCHES);
  assert.deepEqual(batches.flat().sort(), [...files].sort(), "빠지거나 겹친 파일이 있습니다");
  assert.equal(new Set(batches.flat()).size, files.length, "같은 파일이 두 배치에 들어갔습니다");
  assert.deepEqual(splitBatches(files, DEFAULT_BATCHES), batches, "같은 입력에 다른 경계를 냈습니다");
  assert.ok(batches.every((batch) => batch.length > 0));
});

test("배치 러너의 shard·요약 파싱이 계약대로다", async () => {
  assert.deepEqual(parseShard("2/4"), { index: 2, total: 4 });
  assert.equal(parseShard("0/4"), null);
  assert.equal(parseShard("5/4"), null);
  assert.equal(parseShard("2"), null);
  assert.deepEqual(readTotals("# tests 3\n# pass 12\n# fail 1\n"), { pass: 12, fail: 1 });
  assert.deepEqual(readTotals("# pass 5\n# fail 0\n"), { pass: 5, fail: 0 });
  assert.equal(readTotals("no summary"), null);
  const pkg = JSON.parse(await readFile(join(REPO_ROOT, "package.json"), "utf8"));
  assert.match(pkg.scripts["test:batch"], /test-batch\.mjs/);
});

// ── 4. 오프셋 상한 — 숫자 하드코딩 제거 ────────────────────────────
test("자가 검사는 오프셋 상한을 숫자로 못 박지 않고 패턴과 대조한다", () => {
  const loose = JSON.parse(JSON.stringify(contract));
  loose.instant.offset_max_minutes = 900;
  const mismatch = selfCheck({ contract: loose }).problems;
  assert.ok(mismatch.some((problem) => problem.includes("상한과 다릅니다")), `패턴과 다른 상한을 잡지 않습니다: ${mismatch}`);

  const outOfRange = JSON.parse(JSON.stringify(contract));
  outOfRange.instant.offset_max_minutes = 1440;
  const range = selfCheck({ contract: outOfRange }).problems;
  assert.ok(range.some((problem) => problem.includes("0~1439")), `범위 밖 상한을 잡지 않습니다: ${range}`);

  const noGolden = JSON.parse(JSON.stringify(contract));
  delete noGolden.instant.golden_cases;
  const golden = selfCheck({ contract: noGolden }).problems;
  assert.ok(golden.some((problem) => problem.includes("golden_cases")), `골든 표 결손을 잡지 않습니다: ${golden}`);
});

test("생성 모듈은 계약 v12 바이트 그대로다", () => {
  const result = checkGenerated(REPO_ROOT);
  assert.equal(result.ok, true, result.problems.join("\n"));
  assert.ok(moduleText.includes(`"version":${contract.version}`), "생성 모듈 버전이 계약과 다릅니다");
  assert.ok(moduleText.includes(`"instant_offset_max_minutes":${contract.instant.offset_max_minutes}`), "생성 모듈 오프셋 상한이 계약과 다릅니다");
});
