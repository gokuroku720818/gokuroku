/* Round 79 — 3단계 [실전성·완성도] 16사이클 (화면 저장소 쪽).
 *
 * 이 파일이 고정하는 계약
 * 1. **캐시 버전 단일 파생** — 기준 값은 `version.json` 두 필드(`gc`, `stamp`)뿐이고, 서비스워커
 *    캐시 번호는 `gc + SW_OFFSET`(100)으로 파생한다. `index.html` 5곳 + `sw.js` 5곳 + 캐시 이름 1곳,
 *    총 11곳이 모두 같은 값이어야 한다(`node scripts/cache-version.mjs --check`).
 * 2. **어긋남은 바로 잡힌다** — 한 곳만 옛 값이어도 `checkCacheVersion` 이 파일 이름과 기대 값을
 *    말하며 실패하고, `validate-change-set.mjs`(CI 변경 검사)가 같은 판정을 모든 PR 에서 돌린다.
 * 3. **다시 쓰기는 멱등** — 지금 파일에 `--write` 를 돌려도 글자 하나 바뀌지 않는다(손편집 없음의 증거).
 * 4. **정책 한 곳** — `SW_OFFSET` 은 테스트 헬퍼(`tests/lib/cache-version.mjs`)와 파생 스크립트가
 *    같은 값이어야 한다.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  REPO_ROOT, VERSION_FILE, VERSIONED_FILES, SW_OFFSET,
  deriveVersion, checkCacheVersion, rewriteCacheVersion, bumpRecord, todayStamp,
  checkRepoCacheVersionSync
} from "../scripts/cache-version.mjs";
import { SW_VERSION_OFFSET, readCacheVersions } from "./lib/cache-version.mjs";
import { validateCacheVersionFiles } from "../scripts/validate-change-set.mjs";

const record = JSON.parse(readFileSync(join(REPO_ROOT, VERSION_FILE), "utf8"));
const files = Object.fromEntries(
  Object.keys(VERSIONED_FILES).map((name) => [name, readFileSync(join(REPO_ROOT, name), "utf8")])
);

test("version.json 하나가 기준 값이다 — gc·stamp 만 남기고 7곳은 파생이다", () => {
  assert.deepEqual(Object.keys(record).sort(), ["gc", "stamp"]);
  assert.ok(Number.isInteger(record.gc) && record.gc >= 152, `gc${record.gc}`);
  assert.match(record.stamp, /^\d{8}$/);
  const version = deriveVersion(record);
  assert.equal(version.sw, record.gc + 100);
  assert.equal(version.token, `${record.stamp}gc${record.gc}`);
  assert.equal(version.cache, `v${record.gc + 100}`);
});

test("파생 스크립트와 테스트 헬퍼의 캐시 쌍 정책이 같다", () => {
  assert.equal(SW_OFFSET, SW_VERSION_OFFSET, "SW_OFFSET 과 테스트 헬퍼 SW_VERSION_OFFSET 이 갈렸습니다");
});

test("지금 파일 11곳이 모두 version.json 과 같다", () => {
  const result = checkCacheVersion({ record, files });
  assert.deepEqual(result.errors, []);
  assert.equal(result.ok, true);
  const { token } = result.version;
  const tokens = (name) => [...files[name].matchAll(/\?v=([0-9A-Za-z]+)/g)].map((m) => m[1]);
  assert.deepEqual(tokens("index.html"), [token, token, token, token, token]);
  assert.deepEqual(tokens("sw.js"), [token, token, token, token, token]);
  assert.match(files["sw.js"], new RegExp(`CACHE_PREFIX \\+ "v${result.version.sw}"`));
});

test("실제 파일에서 읽은 값이 화면·서비스워커 헬퍼와 같다", async () => {
  const seen = await readCacheVersions();
  assert.equal(seen.gc, record.gc);
  assert.equal(seen.swVersion, record.gc + SW_OFFSET);
});

test("한 곳만 옛 값이어도 파일 이름과 기대 값을 말하며 실패한다", () => {
  /* Round 80 — 기대 값을 소스에 박아 두면 버전을 올릴 때마다 이 테스트가 깨진다(검사기는
   * 제대로 동작하는데 라운드만 진행해도 빨간불). 기대 값은 지금 `version.json` 에서 파생한다. */
  const expected = `${record.stamp}gc${record.gc}`;
  const older = `${record.stamp}gc${record.gc - 1}`;
  const stale = { ...files, "sw.js": files["sw.js"].replace(/gc\d+/g, older.slice(8)) };
  const result = checkCacheVersion({ record, files: stale });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((line) => line.startsWith("sw.js") && line.includes(expected)), result.errors.join("\n"));
  /* index.html 만 옛 값이어도 잡힌다 — 화면이 옛 스크립트를 가리키는 쪽이 더 조용한 실패다. */
  const html = { ...files, "index.html": files["index.html"].replace(/gc\d+/g, `gc${record.gc - 1}`) };
  const htmlResult = checkCacheVersion({ record, files: html });
  assert.equal(htmlResult.ok, false);
  assert.ok(htmlResult.errors.some((line) => line.startsWith("index.html")), htmlResult.errors.join("\n"));
});

test("캐시 이름만 어긋나도 잡힌다 — 서비스워커가 옛 캐시를 쥐는 경우", () => {
  const older = `v${record.gc + 99}`;
  const brothers = { ...files, "sw.js": files["sw.js"].replace(/CACHE_PREFIX \+ "v\d+"/, `CACHE_PREFIX + "${older}"`) };
  const result = checkCacheVersion({ record, files: brothers });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((line) => line.includes(`캐시 이름 ${older}`) && line.includes(`v${record.gc + 100}`)), result.errors.join("\n"));
});

test("자리 수가 모자라거나 남아도 잡힌다", () => {
  const missing = { ...files, "index.html": files["index.html"].replace(/\?v=[0-9A-Za-z]+/, "") };
  assert.equal(checkCacheVersion({ record, files: missing }).ok, false);
  const extra = { ...files, "index.html": files["index.html"].replace(
    '<script src="contract-generated.js?v=', `<link rel="preload" href="app.js?v=${record.stamp}gc${record.gc}" /><script src="contract-generated.js?v=`
  ) };
  const result = checkCacheVersion({ record, files: extra });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((line) => line.includes("6곳") || line.includes("4곳")), result.errors.join("\n"));
});

test("잘못된 기준 값은 조용히 통과하지 않는다", () => {
  for (const broken of [{ gc: "152" }, { gc: 99 }, { gc: 152, stamp: "2026-12-07" }, {}, null]) {
    const result = checkCacheVersion({ record: broken, files });
    assert.equal(result.ok, false, JSON.stringify(broken));
    assert.equal(result.version, null);
  }
});

test("다시 쓰기는 멱등 — 지금 파일에 --write 를 돌려도 글자 하나 바뀌지 않는다", () => {
  const plan = rewriteCacheVersion({ record, files });
  assert.deepEqual(plan.changed, []);
  for (const name of Object.keys(files)) assert.equal(plan.files[name], files[name], name);
  /* 옛 값으로 되돌린 파일은 한 번에 11곳이 같은 값으로 돌아온다. */
  const old = {
    ...files,
    "index.html": files["index.html"].replace(/gc\d+/g, "gc151"),
    "sw.js": files["sw.js"].replace(/CACHE_PREFIX \+ "v\d+"/, 'CACHE_PREFIX + "v251"').replace(/gc\d+/g, "gc151")
  };
  const fixed = rewriteCacheVersion({ record, files: old });
  assert.deepEqual(fixed.changed.sort(), ["index.html", "sw.js"]);
  assert.deepEqual(checkCacheVersion({ record, files: fixed.files }).errors, []);
});

test("--bump 은 gc를 하나 올리고 날짜를 오늘(KST)로 맞춘다", () => {
  const next = bumpRecord({ gc: record.gc, stamp: "20260101" }, { now: new Date("2026-12-07T00:30:00Z") });
  assert.deepEqual(next, { gc: record.gc + 1, stamp: "20261207" });
  /* UTC 15:00 은 KST 다음 날 00:00 — 스탬프가 하루 앞선다(경계 고정). */
  assert.equal(todayStamp(new Date("2026-12-06T15:00:00Z")), "20261207");
  assert.equal(todayStamp(new Date("2026-12-06T14:59:59Z")), "20261206");
  const plan = rewriteCacheVersion({ record: next, files });
  assert.equal(plan.version.sw, record.gc + 101);
  assert.equal(plan.version.token, `20261207gc${record.gc + 1}`);
  assert.deepEqual(plan.changed.sort(), ["index.html", "sw.js"]);
});

test("CI 변경 검사(validate-change-set)가 같은 판정을 돌린다", () => {
  const real = checkRepoCacheVersionSync();
  assert.equal(real.ok, true, (real.errors || []).join("\n"));
  /* 검사기는 파일 묶음을 주면 순수 판정만 한다 — 어긋난 묶음에서 파일 이름이 그대로 드러난다. */
  const broken = validateCacheVersionFiles({ record, files: { ...files, "sw.js": files["sw.js"].replace(/gc\d+/g, "gc150") } });
  assert.ok(broken.some((line) => line.startsWith("sw.js")), broken.join("\n"));
  assert.deepEqual(validateCacheVersionFiles({ record, files }), []);
});

test("캐시 버전 표식은 적어도 Round 79 이전 배포보다 내려가지 않는다", async () => {
  const seen = await readCacheVersions();
  assert.ok(seen.gc >= 152, `gc${seen.gc}`);
  assert.ok(seen.swVersion >= 252, `sw v${seen.swVersion}`);
  assert.equal(seen.swVersion, seen.gc + SW_OFFSET);
});
