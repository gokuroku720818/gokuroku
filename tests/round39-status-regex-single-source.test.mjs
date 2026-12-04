import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  blockMatches,
  renderJsBlock,
  renderPyBlock,
  STATUS_ALIAS_GROUPS,
  STATUS_KEY_STRIP_PATTERN
} from "../scripts/status-aliases.mjs";

/* Round 39 — 3단계 [실전성·완성도] 10사이클 · 1) 정규식까지 단일 정본.
 *
 * Round 38 은 상태 별칭 *표* 만 정본으로 모았다. 제거 규칙(어떤 문자를 지우고 비교 키를 만드는가)은
 * 여전히 두 파일에 손으로 적혀 있었고, 화면은 JS `\s`, 워커는 파이썬 `\s` 를 썼다. 두 엔진의 `\s`
 * 는 같은 집합이 아니다(파이썬은 `\u0085`·`\u001c-\u001f` 를 공백으로 본다). 그래서
 * `"\u0085running"` 같은 Status 가 화면에서는 모르는 값, 워커에서는 `running` 으로 갈렸다.
 *
 * 이 파일이 고정하는 계약
 * 1. 정본 규칙은 약어 클래스(`\s`·`\d`·`\w`) 없이 코드포인트로 적는다 — 엔진 해석 차이가 없다.
 * 2. 화면·워커의 정규식은 생성 블록 안에만 있고 정본에서 찍은 그대로다(손으로 적은 사본 없음).
 * 3. 정본과 어긋난 사본은 `status-aliases-sync.mjs --check` 가 1 로 끝난다(CI 드리프트 차단).
 * 4. 같은 입력이면 화면과 워커가 **같은 키**를 낸다(파이썬이 있으면 실제로 맞춰 본다).
 */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const WORKER = new URL("../../../scheduled-actions/📋-pickle-office-작업함-릴레이-워커/pickup_logic.py", import.meta.url)
  .pathname;
const WORKER_FALLBACK = "/workspace/scheduled-actions/📋-pickle-office-작업함-릴레이-워커/pickup_logic.py";

function workerPath() {
  if (existsSync(WORKER)) return WORKER;
  if (existsSync(WORKER_FALLBACK)) return WORKER_FALLBACK;
  return "";
}

/* 화면 쪽 statusKeyOf 와 같은 계산 — 생성 블록을 그대로 평가해 쓴다. */
function jsStatusKey(value) {
  const block = app.match(/\/\* @generated:status-aliases[\s\S]*?\/\* @end:status-aliases \*\//);
  assert.ok(block, "app.js 에서 생성 블록을 찾지 못했습니다");
  const api = new Function(block[0] + "\nreturn { groups: STATUS_ALIAS_GROUPS, strip: STATUS_KEY_STRIP_RE };")();
  const alias = {};
  Object.keys(api.groups).forEach((key) => api.groups[key].forEach((name) => { alias[name] = key; }));
  const s = String(value == null ? "" : value).normalize("NFKC");
  const key = s.replace(api.strip, "").toLowerCase();
  return alias[key] || s.trim().toLowerCase();
}

const PARITY_SAMPLES = [
  "ＰＥＮＤＩＮＧ", "진행 중", "진행중", "취소-됨", "완료.", "in_progress",
  "\u200bpending\u200b", "\ufeffdone", "\u00a0pending\u00a0", "\u3000running\u3000",
  "\u0085running", "\u001c진행중\u001c", "\u2028done\u2029", "done\u000b", "보류"
];

/* ── 1. 정본 규칙 ─────────────────────────────────────────────────── */

test("정본 규칙은 엔진마다 해석이 다른 약어 클래스를 쓰지 않는다", () => {
  assert.equal(typeof STATUS_KEY_STRIP_PATTERN, "string");
  assert.equal(/\\[sSdDwWbB]/.test(STATUS_KEY_STRIP_PATTERN), false,
    "`\\s` 같은 약어 클래스는 JS·파이썬에서 같은 집합이 아닙니다 — 코드포인트로 적으세요");
  assert.match(STATUS_KEY_STRIP_PATTERN, /^\[.*\]\+$/);
  /* 정규식 메타문자로만 이루어진 규칙 — new RegExp 로도, 파이썬 re 로도 같은 뜻이어야 한다. */
  assert.doesNotThrow(() => new RegExp(STATUS_KEY_STRIP_PATTERN));
});

test("정본 규칙은 폭 없는 문자·BOM·가운뎃점까지 지운다", () => {
  const strip = new RegExp(STATUS_KEY_STRIP_PATTERN, "g");
  const stripped = "\u200b\u200c\u200d\ufeff_.·-\u3000\u00a0x".replace(strip, "");
  assert.equal(stripped, "x");
});

/* ── 2. 화면 블록 ─────────────────────────────────────────────────── */

test("화면 정규식은 생성 블록 안에만 있고 정본과 같다", () => {
  assert.ok(blockMatches(app, renderJsBlock()), "app.js 의 블록이 정본과 다릅니다 — node scripts/status-aliases-sync.mjs");
  const block = app.slice(app.indexOf("/* @generated:status-aliases"), app.indexOf("/* @end:status-aliases */"));
  const declared = block.match(/var STATUS_KEY_STRIP_RE = \/(.+)\/g;/);
  assert.ok(declared, "생성 블록에 STATUS_KEY_STRIP_RE 선언이 없습니다");
  assert.equal(declared[1], STATUS_KEY_STRIP_PATTERN);
  assert.equal((app.match(/STATUS_KEY_STRIP_RE/g) || []).length >= 2, true, "선언과 사용이 모두 있어야 합니다");
});

test("statusKeyOf 는 자기 정규식을 다시 적지 않고 생성 블록 하나를 쓴다", () => {
  const start = app.indexOf("function statusKeyOf(");
  assert.ok(start >= 0);
  const body = app.slice(start, start + 600);
  assert.match(body, /s\.replace\(STATUS_KEY_STRIP_RE, ""\)/);
  assert.equal(/replace\(\s*\/\[/.test(body), false, "손으로 적은 문자 집합이 남아 있습니다");
});

test("같은 Status 는 화면에서도 예전과 같이 접힌다", () => {
  assert.equal(jsStatusKey("ＰＥＮＤＩＮＧ"), "pending");
  assert.equal(jsStatusKey("진행 중"), "running");
  assert.equal(jsStatusKey("취소됨"), "canceled");
  assert.equal(jsStatusKey("보류"), "보류");
});

/* ── 3. 워커 블록 · 두 엔진 정합 ──────────────────────────────────── */

test("워커 블록도 정본에서 찍은 그대로다 — 워크스페이스 사본이 있으면 대조한다", async () => {
  const path = workerPath();
  if (!path) return;   /* 저장소 CI 에는 워커 사본이 없다 */
  const source = await readFile(path, "utf8");
  assert.ok(blockMatches(source, renderPyBlock()), "pickup_logic.py 의 블록이 정본과 다릅니다 — status-aliases-sync.mjs");
  assert.equal((source.match(/^STATUS_KEY_STRIP_RE = /gm) || []).length, 1,
    "제거 정규식은 생성 블록 하나에만 있어야 합니다");
});

test("화면과 워커가 같은 문자열에 같은 키를 낸다 (파이썬 실측)", () => {
  const path = workerPath();
  if (!path) return;
  let output;
  try {
    output = execFileSync("python3", ["-c", [
      "import json, sys",
      `sys.path.insert(0, ${JSON.stringify(path.replace(/\/[^/]+$/, ""))})`,
      "import pickup_logic as pl",
      "print(json.dumps([pl.status_key(v) for v in json.load(sys.stdin)], ensure_ascii=False))"
    ].join("\n")], { input: JSON.stringify(PARITY_SAMPLES), encoding: "utf8" });
  } catch (error) {
    if (error && (error.code === "ENOENT" || /No such file/.test(String(error.stderr || "")))) return;
    throw error;
  }
  const workerKeys = JSON.parse(output);
  const screenKeys = PARITY_SAMPLES.map(jsStatusKey);
  assert.deepEqual(workerKeys, screenKeys,
    "같은 Status 가 화면과 워커에서 다른 키가 됩니다 — 제거 정규식이 갈렸습니다");
  /* 이 중 `\u0085`(NEL)는 파이썬 `\s` 만 공백으로 보던 문자 — 예전 규칙이면 여기서 갈렸다. */
  assert.equal(screenKeys[PARITY_SAMPLES.indexOf("\u0085running")], "\u0085running");
});

/* ── 4. 드리프트 차단 ─────────────────────────────────────────────── */

test("정본과 어긋난 사본은 `--check` 가 실패한다 (정규식 드리프트)", async () => {
  const root = new URL("..", import.meta.url);
  const dir = await mkdtemp(join(tmpdir(), "status-aliases-"));
  try {
    const target = join(dir, "app.js");
    await copyFile(new URL("app.js", root), target);
    const source = await readFile(target, "utf8");
    /* 표는 그대로 두고 **정규식만** 옛 `\s` 규칙으로 되돌린다 — 예전에는 이 드리프트를 아무도 못 봤다. */
    const drifted = source.replace(/var STATUS_KEY_STRIP_RE = \/.+\/g;/,
      "var STATUS_KEY_STRIP_RE = /[\\s\\u200b-\\u200d\\ufeff_.·-]+/g;");
    assert.notEqual(drifted, source, "드리프트 사본을 만들지 못했습니다");
    await writeFile(target, drifted);

    assert.throws(() => execFileSync(process.execPath,
      ["scripts/status-aliases-sync.mjs", "--check", "--app", target, "--python", join(dir, "none.py")],
      { cwd: new URL("..", import.meta.url), stdio: "pipe" }), /status-aliases-sync/,
    "정규식만 어긋나도 `--check` 가 실패해야 합니다");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("현재 파일은 `--check` 를 통과한다", () => {
  execFileSync(process.execPath, ["scripts/status-aliases-sync.mjs", "--check"], {
    cwd: new URL("..", import.meta.url), stdio: "pipe"
  });
});
