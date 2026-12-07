/* Round 81 — 1단계 [정확성·논리] 16사이클: 전체 트리 검사의 남은 경계.
 *
 * 이 파일이 고정하는 계약
 * 1. **내용까지 보는 전체 트리** — 예전 전체 트리 검사는 경로만 봤고 시크릿 패턴은 변경 diff 에서만
 *    찾았다. 그래서 직접 push 의 앞 커밋이나 지난 라운드에 이미 들어간 토큰은 통과했다. 이제
 *    추적 텍스트 파일을 같은 패턴으로 검사하고, 읽지 못한 텍스트 파일은 "검사했다"고 말하지 않는다.
 *    암호화 현황(`data/status.enc.json`)은 제외하고, 이미지·빈 파일은 담을 것이 없으므로 지나간다.
 * 2. **싣는 속성** — 토큰은 그 자산을 실제로 싣는 태그의 **올바른 속성**에서만 인정한다:
 *    `.css`→`<link href>`, `.js`→`<script src>`. `href` 만 달린 `<script>`·`data-src` 같은
 *    지연 로딩 속성은 브라우저가 싣지 않으므로 통과하지 않는다.
 * 3. **경로 모양** — 제어문자·상위 이동(`..`)이 섞인 경로는 허용 목록 판정 전에 거부한다.
 * 4. **git 경로 파싱** — 트리·diff 경로는 NUL 구분(`-z`)으로 읽어 공백·따옴표·줄바꿈이 이름에
 *    섞여도 경계가 흐트러지지 않는다(검사한 경로 = 실제 경로).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  REPO_ROOT, VERSION_FILE, VERSIONED_FILES, deriveVersion, checkCacheVersion
} from "../scripts/cache-version.mjs";
import { classifyPath, validateTrackedTree } from "../scripts/validate-change-set.mjs";

const record = JSON.parse(readFileSync(join(REPO_ROOT, VERSION_FILE), "utf8"));
const TOKEN = deriveVersion(record).token;
const files = Object.fromEntries(
  Object.keys(VERSIONED_FILES).map((name) => [name, readFileSync(join(REPO_ROOT, name), "utf8")])
);
const errorsOf = (next) => checkCacheVersion({ record, files: { ...files, ...next } }).errors;
const diskReader = (path) => readFileSync(join(REPO_ROOT, path), "utf8");

/* 시크릿 패턴은 소스에 리터럴로 적지 않는다 — 이 파일 자신이 전체 트리 검사에 걸린다. */
const GH_TOKEN = ["ghp_", "abcdefghijklmnopqrstuvwxyz012345"].join("");

test("전체 트리 — 허용 경로의 **내용**에 있는 토큰도 차단한다", () => {
  const leaked = `const token = "${GH_TOKEN}";`;
  const errors = validateTrackedTree({ paths: ["app.js"], read: () => leaked });
  assert.equal(errors.length, 1, errors.join(" / "));
  assert.match(errors[0], /app\.js/);
  assert.match(errors[0], /github-token/);

  assert.deepEqual(validateTrackedTree({ paths: ["app.js"], read: () => "const ok = 1;" }), []);
});

test("전체 트리 — 실제 저장소 파일은 깨끗하고, 읽지 못한 텍스트는 통과시키지 않는다", () => {
  const paths = ["index.html", "app.js", "scripts/validate-change-set.mjs", "data/status.json"];
  assert.deepEqual(validateTrackedTree({ paths, read: diskReader }), []);

  const unreadable = validateTrackedTree({ paths: ["app.js"], read: () => null });
  assert.equal(unreadable.length, 1);
  assert.match(unreadable[0], /읽지 못해/);

  /* 이미지·빈 파일·암호화 현황은 담을 것이 없거나(이미지) 검사 대상이 아니다(암호문). */
  assert.deepEqual(validateTrackedTree({ paths: ["icon-180.png"], read: () => null }), []);
  assert.deepEqual(validateTrackedTree({ paths: [".nojekyll"], read: () => "" }), []);
  assert.deepEqual(validateTrackedTree({ paths: ["data/status.enc.json"], read: () => null }), []);
});

test("싣는 속성 — <link href>·<script src> 만 토큰 자리로 인정한다", () => {
  assert.deepEqual(errorsOf({}), [], "지금 화면이 이미 통과해야 합니다");

  /* `href` 만 달린 <script> 는 브라우저가 싣지 않는다 — 토큰이 있어도 캐시가 갱신되지 않는다. */
  const hrefScript = files["index.html"].replace(
    `<script src="app.js?v=${TOKEN}"></script>`, `<script href="app.js?v=${TOKEN}"></script>`
  );
  assert.notEqual(hrefScript, files["index.html"], "테스트 전제: app.js 태그를 찾지 못했습니다");
  assert.ok(errorsOf({ "index.html": hrefScript }).some((line) => /app\.js 가 참조 자리/.test(line)));

  /* 지연 로딩 속성(`data-src`)도 싣는 자리가 아니다. */
  const dataSrc = files["index.html"].replace(
    `<script src="app.js?v=${TOKEN}"></script>`, `<script data-src="app.js?v=${TOKEN}"></script>`
  );
  assert.ok(errorsOf({ "index.html": dataSrc }).some((line) => /app\.js 가 참조 자리/.test(line)));

  /* `src` 만 달린 <link> 도 마찬가지다(브라우저는 <link href> 만 싣는다). */
  const srcLink = files["index.html"].replace(
    `<link rel="stylesheet" href="styles.css?v=${TOKEN}" />`, `<link rel="stylesheet" src="styles.css?v=${TOKEN}" />`
  );
  assert.notEqual(srcLink, files["index.html"], "테스트 전제: styles.css 태그를 찾지 못했습니다");
  assert.ok(errorsOf({ "index.html": srcLink }).some((line) => /styles\.css 가 참조 자리/.test(line)));

  /* `./` 접두는 그대로 인정한다(서비스워커 목록과 같은 표기). */
  const dotted = files["index.html"].replace(
    `<script src="app.js?v=${TOKEN}"></script>`, `<script src="./app.js?v=${TOKEN}"></script>`
  );
  assert.deepEqual(errorsOf({ "index.html": dotted }), []);
});

test("경로 모양 — 제어문자·상위 이동은 목록 판정 전에 거부한다", () => {
  assert.match(classifyPath("tests/evil\nindex.html").reason, /제어문자/);
  assert.match(classifyPath("app.js\u0000.txt").reason, /제어문자/);
  assert.match(classifyPath("tests/../../.env").reason, /상위 이동/);
  assert.match(classifyPath("").reason, /빈 경로/);
  assert.deepEqual(classifyPath("tests/round81-accuracy.test.mjs"), { allowed: true, reason: "허용 목록" });
});

test("지금 저장소 전체 트리가 새 검사를 통과한다", () => {
  const result = checkCacheVersion({ record, files });
  assert.deepEqual(result.errors, []);
});
