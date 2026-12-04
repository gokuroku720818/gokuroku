#!/usr/bin/env node
/* 상태 별칭표 파생 도구 — 정본(`scripts/status-aliases.mjs`)을 화면·워커 파일의 표식 사이에 찍는다.
 *
 *   node scripts/status-aliases-sync.mjs            # app.js(와 워커 사본이 있으면) 를 정본으로 갱신
 *   node scripts/status-aliases-sync.mjs --check    # 고치지 않고 “정본과 같은가”만 본다(CI·테스트)
 *
 * 화면은 `app.js`, 워커는 워크스페이스의 scheduled action `pickup_logic.py` 다. 워커 파일은
 * 이 저장소 밖에 있으므로(워크스페이스 전용) 기본 후보 경로에서 찾고, 없으면 건너뛴다 —
 * CI 에서는 app.js 만 검사한다. 경로는 `--python <path>` 로 직접 줄 수 있다.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve, join } from "node:path";
import { blockMatches, renderJsBlock, renderPyBlock, replaceBlock } from "./status-aliases.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..");

const args = process.argv.slice(2);
const check = args.includes("--check");
const pythonAt = args.indexOf("--python");
const PYTHON_CANDIDATES = [
  pythonAt >= 0 ? args[pythonAt + 1] : "",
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

let ok = sync(join(repo, "app.js"), renderJsBlock(), "화면");
const python = PYTHON_CANDIDATES.find((path) => existsSync(path));
if (python) ok = sync(python, renderPyBlock(), "워커") && ok;
else console.log("워커(pickup_logic.py) 사본이 없어 건너뜁니다 — 화면 표만 검사했습니다");

process.exit(ok ? 0 : 1);
