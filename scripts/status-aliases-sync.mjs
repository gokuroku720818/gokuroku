#!/usr/bin/env node
/* 상태 별칭표 파생 도구 — 정본(`scripts/status-aliases.mjs`)을 화면·워커 파일의 표식 사이에 찍는다.
 *
 *   node scripts/status-aliases-sync.mjs            # app.js(와 워커 사본이 있으면) 를 정본으로 갱신
 *   node scripts/status-aliases-sync.mjs --check    # 고치지 않고 “정본과 같은가”만 본다(CI·테스트)
 *   … --app <path> --python <path>                  # 다른 사본을 대상으로(테스트·진단)
 *
 * 화면은 `app.js`, 워커는 워크스페이스의 scheduled action `pickup_logic.py` 다. 워커 파일은
 * 이 저장소 밖에 있으므로(워크스페이스 전용) 기본 후보 경로에서 찾고, 없으면 건너뛴다 —
 * CI 에서는 app.js 만 검사한다. 경로는 `--python <path>` 로 직접 줄 수 있다.
 *
 * 찍는 것: 상태 별칭표(STATUS_ALIAS_GROUPS) **와** 제거 정규식(STATUS_KEY_STRIP_RE) — Round 39
 * 부터 정규식도 이 정본 하나다. 어느 하나만 어긋나도 `--check` 가 1 로 끝난다(CI 드리프트 차단).
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { blockMatches, renderJsBlock, renderPyBlock, replaceBlock } from "./status-aliases.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..");

const args = process.argv.slice(2);
const check = args.includes("--check");
const pythonAt = args.indexOf("--python");
const appAt = args.indexOf("--app");
/* 경로를 직접 줄 수 있게 둔다 — 테스트가 임시 사본에 정본을 찍어 보거나, 일부러 어긋난
   사본으로 `--check` 가 실패하는지 확인할 때 쓴다(실제 파일은 건드리지 않는다). */
const APP_PATH = appAt >= 0 ? args[appAt + 1] : resolve(repo, "app.js");
const PYTHON_CANDIDATES = [
  resolve(repo, "../../scheduled-actions/📋-pickle-office-작업함-릴레이-워커/pickup_logic.py"),
  "/workspace/scheduled-actions/📋-pickle-office-작업함-릴레이-워커/pickup_logic.py"
].filter(Boolean);

function sync(path, rendered, label) {
  const source = readFileSync(path, "utf8");
  if (blockMatches(source, rendered)) {
    console.log(`${label}: 정본과 같습니다 — ${path}`);
    return true;
  }
  if (check) {
    console.error(`${label}: 정본과 다릅니다 — ${path} (scripts/status-aliases-sync.mjs 로 갱신하세요)`);
    return false;
  }
  writeFileSync(path, replaceBlock(source, rendered));
  console.log(`${label}: 정본으로 갱신했습니다 — ${path}`);
  return true;
}

let ok = sync(APP_PATH, renderJsBlock(), "화면");
/* 워커 사본은 `--python` 으로 직접 줬으면 그것만 본다(없으면 건너뛴다 — CI 에는 워커 사본이 없다). */
const python = pythonAt >= 0
  ? (existsSync(args[pythonAt + 1]) ? args[pythonAt + 1] : null)
  : PYTHON_CANDIDATES.find((path) => existsSync(path));
if (python) ok = sync(python, renderPyBlock(), "워커") && ok;
else console.log("워커(pickup_logic.py) 사본이 없어 건너뜁니다 — 화면 표만 검사했습니다");

process.exit(ok ? 0 : 1);
