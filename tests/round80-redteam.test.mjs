/* Round 80 — 4단계 [레드팀] 16사이클: 캐시 버전·변경 검사 우회 공격.
 *
 * 이 파일이 고정하는 계약
 * 1. **기준 값의 형식** — `version.json` 의 `gc` 는 정수 숫자, `stamp` 는 8자리 문자열, 키는 둘뿐이다.
 *    문자열 `"152"`·`"0152"`·`"0x98"`, 소수·음수·자리수 초과, 숫자 stamp 는 모두 실패한다.
 *    `gc` 는 배포본보다 **내려갈 수 없다**(되돌리기 금지) — 옛 캐시 이름이 새 것과 겹치는 조용한 실패.
 * 2. **참조 자리** — 토큰은 그 자산을 실제로 싣는 태그(`.css`→`<link>`, `.js`→`<script>`)와
 *    서비스워커 캐시 목록의 한 줄에서만 인정한다. `<script src="app.js">` 에서 쿼리를 떼고
 *    주석·preload·숨은 `<a href>` 에 같은 글자를 적어 두는 우회는 통과하지 않는다.
 * 3. **캐시 이름 한 곳** — `CACHE_PREFIX + "v…"` 가 두 곳이면 어느 것이 실제 캐시인지 알 수 없다.
 * 4. **직접 push 전체 트리** — diff 가 마지막 커밋만 보는 자리(push 시 BASE_REF=HEAD^)에서도,
 *    HEAD 의 모든 추적 파일을 허용 목록에 대조한다. 예외는 `data/status.json`(가짜 표지) 하나뿐이고
 *    그마저 내용이 평문 현황이면 차단한다.
 * 5. **--bump 의 입력** — `--step` 은 1 이상 정수만 받는다(예전엔 소수가 파생 단계에서 터졌다).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  REPO_ROOT, VERSION_FILE, VERSIONED_FILES, MIN_GC, MAX_GC,
  deriveVersion, checkCacheVersion, rewriteCacheVersion, bumpRecord, visibleText
} from "../scripts/cache-version.mjs";
import {
  classifyPath, validateTrackedTree, decoyProblem, LEGACY_TRACKED
} from "../scripts/validate-change-set.mjs";

const record = JSON.parse(readFileSync(join(REPO_ROOT, VERSION_FILE), "utf8"));
const files = Object.fromEntries(
  Object.keys(VERSIONED_FILES).map((name) => [name, readFileSync(join(REPO_ROOT, name), "utf8")])
);
const TOKEN = `${record.stamp}gc${record.gc}`;
const DECOY = readFileSync(join(REPO_ROOT, "data/status.json"), "utf8");

const errorsOf = (next) => checkCacheVersion({ record, files: { ...files, ...next } }).errors;

test("기준 값의 형식 — 숫자 정수·문자열 stamp 만 받는다", () => {
  assert.deepEqual(deriveVersion(record), {
    gc: record.gc, stamp: record.stamp, sw: record.gc + 100,
    token: TOKEN, cache: `v${record.gc + 100}`
  });
  const broken = [
    { gc: "152", stamp: "20261207" },        // 문자열 gc
    { gc: "0152", stamp: "20261207" },       // 앞자리 0 — 사람이 손으로 고치다 만 모양
    { gc: " 152", stamp: "20261207" },       // 공백 섞인 문자열
    { gc: "0x98", stamp: "20261207" },       // 16진 표기(Number 로는 152)
    { gc: 152.5, stamp: "20261207" },        // 소수
    { gc: -152, stamp: "20261207" },         // 음수
    { gc: 152, stamp: 20261207 },            // 숫자 stamp
    { gc: 152, stamp: "2026-12-07" },
    { gc: 152, stamp: "20261207", extra: 1 }, // 키가 둘뿐이 아니다
    { gc: MAX_GC + 1, stamp: "20261207" },
    {}
  ];
  for (const candidate of broken) {
    assert.throws(() => deriveVersion(candidate), undefined, JSON.stringify(candidate));
  }
});

test("되돌리기 금지 — gc 는 배포본보다 내려갈 수 없다", () => {
  assert.equal(deriveVersion({ gc: MIN_GC, stamp: "20261207" }).gc, MIN_GC);
  assert.throws(() => deriveVersion({ gc: MIN_GC - 1, stamp: "20261207" }), /되돌리|낮추지|이상이어야/);
  const rollback = { ...files, "index.html": files["index.html"].replace(/gc\d+/g, `gc${MIN_GC - 1}`) };
  const result = checkCacheVersion({ record: { gc: MIN_GC - 1, stamp: "20261207" }, files: rollback });
  assert.equal(result.ok, false, "옛 번호로 내려간 기준 값이 통과했습니다");
  assert.match(result.errors.join("\n"), /이상이어야/);
});

test("참조 자리 — 주석·preload·숨은 링크에 적은 같은 글자는 통과하지 못한다", () => {
  const html = files["index.html"];
  const script = `<script src="app.js?v=${TOKEN}"></script>`;
  assert.ok(html.includes(script), "index.html 의 app.js 태그 모양이 바뀌었습니다");

  const attacks = {
    "html 주석": html.replace(script, `<!-- ${script} -->\n<script src="app.js"></script>`),
    "preload 로 옮기기": html.replace(script, `<link rel="preload" href="app.js?v=${TOKEN}" as="script" />\n<script src="app.js"></script>`),
    "숨은 a 태그": html.replace(script, `<a href="app.js?v=${TOKEN}" hidden></a>\n<script src="app.js"></script>`),
    "쿼리만 제거": html.replace(script, `<script src="app.js"></script>`)
  };
  for (const [label, body] of Object.entries(attacks)) {
    const errors = errorsOf({ "index.html": body });
    assert.ok(errors.length > 0, `${label} 우회가 통과했습니다`);
    assert.ok(errors.some((line) => line.startsWith("index.html")), `${label}: ${errors.join(" / ")}`);
  }

  const sw = files["sw.js"];
  const entry = `  "./app.js?v=${TOKEN}",`;
  assert.ok(sw.includes(entry), "sw.js 의 app.js 캐시 목록 모양이 바뀌었습니다");
  const swAttacks = {
    "줄 주석": sw.replace(entry, `  "./app.js",\n  // ${entry.trim()}`),
    "블록 주석": sw.replace(entry, `  "./app.js",\n  /* ${entry.trim()} */`),
    "다른 문자열": sw.replace(entry, `  "./app.js",\n  "./app.js?v=${TOKEN}.bak",`)
  };
  for (const [label, body] of Object.entries(swAttacks)) {
    const errors = errorsOf({ "sw.js": body });
    assert.ok(errors.some((line) => line.startsWith("sw.js")), `${label} 우회가 통과했습니다: ${errors.join(" / ")}`);
  }
});

test("주석을 걷어 낸 본문 — 참조 세기가 주석에 속지 않는다", () => {
  const visible = visibleText("index.html", `<!-- <script src="app.js?v=x"></script> -->\n<script src="app.js?v=y"></script>`);
  assert.equal([...visible.matchAll(/\?v=/g)].length, 1);
  const js = visibleText("sw.js", `/* "./a.js?v=1", */\n  "./a.js?v=2",\n// "./a.js?v=3",`);
  assert.equal([...js.matchAll(/\?v=/g)].length, 1);
});

test("캐시 이름은 한 곳 — 두 번째 이름이 있으면 실패한다", () => {
  const sw = files["sw.js"];
  const doubled = sw.replace(
    `var CACHE = CACHE_PREFIX + "v${record.gc + 100}";`,
    `var CACHE = CACHE_PREFIX + "v${record.gc + 100}";\nvar OLD_CACHE = CACHE_PREFIX + "v${record.gc + 99}";`
  );
  assert.notEqual(doubled, sw, "sw.js 의 캐시 상수 모양이 바뀌었습니다");
  const errors = errorsOf({ "sw.js": doubled });
  assert.ok(errors.some((line) => line.includes("1곳이어야")), errors.join(" / "));
  /* 주석에 적힌 이름은 캐시가 아니다 — 거짓 실패를 만들지 않는다. */
  const commented = sw.replace(`var CACHE = CACHE_PREFIX + "v${record.gc + 100}";`,
    `// var CACHE = CACHE_PREFIX + "v1";\nvar CACHE = CACHE_PREFIX + "v${record.gc + 100}";`);
  assert.deepEqual(errorsOf({ "sw.js": commented }), []);
});

test("--bump 의 --step 은 1 이상 정수만 받는다", () => {
  const base = { gc: record.gc, stamp: record.stamp };
  assert.deepEqual(bumpRecord(base, { step: 2, now: new Date("2026-12-07T00:00:00Z") }),
    { gc: record.gc + 2, stamp: "20261207" });
  for (const step of [0, -1, 1.5, "abc", null, undefined]) {
    if (step === undefined) continue; // 기본값은 1
    assert.throws(() => bumpRecord(base, { step }), /--step/, String(step));
  }
  assert.throws(() => bumpRecord({ gc: MAX_GC, stamp: "20261207" }), /넘을 수 없습니다/);
});

test("다시 쓰기는 멱등이고, 두 곳이 어긋나도 한 번에 맞춘다", () => {
  assert.deepEqual(rewriteCacheVersion({ record, files }).changed, []);
  const stale = {
    "index.html": files["index.html"].replaceAll(TOKEN, "20261207gc150"),
    "sw.js": files["sw.js"].replaceAll(TOKEN, "20261207gc150").replace(/CACHE_PREFIX \+ "v\d+"/, 'CACHE_PREFIX + "v250"')
  };
  const fixed = rewriteCacheVersion({ record, files: { ...files, ...stale } });
  assert.deepEqual(fixed.changed.sort(), ["index.html", "sw.js"]);
  assert.deepEqual(checkCacheVersion({ record, files: fixed.files }).errors, []);
});

test("추적 트리 검사 — 허용 밖 경로는 diff 밖(다른 커밋)에 있어도 차단한다", () => {
  const tracked = ["index.html", "app.js", "data/status.enc.json", "tests/round80-redteam.test.mjs", "docs/x.md"];
  assert.deepEqual(validateTrackedTree({ paths: tracked }), []);
  const leaked = validateTrackedTree({ paths: [...tracked, "scripts/../../.env", "secrets/token.txt", "node_modules/a/b.js"] });
  assert.equal(leaked.length, 3, leaked.join(" / "));
  assert.ok(leaked.some((line) => line.includes(".env")));
  /* 지난 라운드에 이미 들어간 허용 밖 파일도 드러난다 — 직접 push 는 머지 뒤에 검사된다. */
  assert.deepEqual(validateTrackedTree({ paths: ["tools/legacy.sh"] }).length, 1);
});

test("기존 추적 파일 예외는 내용까지 확인한다 — 평문 현황이 들어오면 차단", () => {
  const paths = [".gitignore", ".nojekyll", "icon-maskable-512.png", "icon-180.png"];
  assert.deepEqual(paths.map((path) => classifyPath(path)).filter((item) => !item.allowed), []);
  /* `data/status.json` 은 **여전히 차단 경로**다 — 변경(새로 쓰기)은 막고, 전체 트리 검사에서만
   * 내용을 확인한 예외로 지나간다. 둘은 다른 문이다. */
  assert.equal(classifyPath("data/status.json").allowed, false);
  assert.deepEqual([...LEGACY_TRACKED], ["data/status.json"]);
  assert.equal(decoyProblem(DECOY), "", "저장소의 data/status.json 이 가짜 표지가 아닙니다");
  assert.deepEqual(validateTrackedTree({ paths: [...paths, "data/status.json"], read: () => DECOY }), []);
  const real = JSON.stringify({ private: true, summary: { today: 32912 }, items: [] });
  assert.match(decoyProblem(real), /현황 필드/);
  assert.deepEqual(validateTrackedTree({ paths: [...paths, "data/status.json"], read: () => real }).length, 1);
  assert.match(decoyProblem("{"), /JSON/);
  assert.match(decoyProblem(null), /읽지 못했습니다/);
});

test("지금 저장소가 새 검사를 통과한다 — 배포본과 파생 값이 같다", () => {
  const result = checkCacheVersion({ record, files });
  assert.deepEqual(result.errors, []);
  assert.ok(record.gc >= MIN_GC);
  assert.equal(deriveVersion(record).sw, record.gc + 100);
});
