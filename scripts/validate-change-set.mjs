#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { checkRepoCacheVersionSync, checkCacheVersion } from "./cache-version.mjs";

const ALLOWED_EXACT = new Set([
  "README.md", "index.html", "app.js", "contract-generated.js", "styles.css", "sw.js",
  "agent-chat.js", "agent-chat.css",
  /* Neon Round 13-18 ES5 모듈 (미연결, 테스트 동반) */
  "morning-briefing.js", "expiry-board.js", "conn-banner.js", "prize-burn-kit.js",
  "grocery-watchlist.js",
  "poll-backoff.js",
  "since-cursor-store.js",
  "poll-scheduler.js",
  "expiry-print.css",
  "trends-sla.js",
  "dashboard-wire.js",
  "manifest.json", "package.json", "package-lock.json", "version.json",
  "data/status.enc.json",
  /* 카톡 브릿지 서버 선택 파일(이중화 v2) — 서버 주소 두 개와 전환 epoch 뿐이다. 개인정보·시크릿 없음. */
  "kakao-server.json",
  /* Round 80 — 저장소에 **이미** 있는 설정 파일. 변경 검사는 '새로 들어오는 경로'를 막는
   * 목록이었지만, 전체 트리 검사(validateTrackedTree)는 지금 있는 파일도 모두 지나가므로
   * 정당한 기존 파일을 명시한다(없으면 첫 전체 검사가 거짓 실패한다). */
  ".gitignore", ".nojekyll", ".gitleaks.toml"
]);
const ALLOWED_PATTERNS = [
  /^icon(?:-[a-z0-9]+)*\.(?:png|svg)$/i,
  /^assets\/[A-Za-z0-9_.-]+\.(?:jpe?g|png|webp|svg)$/i,
  /^tests\/[A-Za-z0-9_./-]+\.mjs$/,
  /^tests\/fixtures\/[A-Za-z0-9_.-]+\.(?:json|md)$/,
  /^scripts\/[A-Za-z0-9_./-]+\.mjs$/,
  /^contracts\/[A-Za-z0-9_.-]+\.(?:json|md)$/,
  /^docs\/[A-Za-z0-9_./-]+\.md$/,
  /^selfdev\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.(?:json|md)$/,
  /^\.github\/workflows\/[A-Za-z0-9_.-]+\.ya?ml$/,
  /^\.github\/dependabot\.yml$/
];

const SENSITIVE_PATHS = [
  { pattern: /(^|\/)\.env(?:\.|$)/i, reason: "민감정보 위험 경로(.env)" },
  { pattern: /(^|\/)\.config(\/|$)/i, reason: "민감정보 위험 경로(.config)" },
  { pattern: /(^|\/)secrets?(\/|$)/i, reason: "민감정보 위험 경로(secrets)" },
  { pattern: /(^|\/)credentials?(\/|$)/i, reason: "민감정보 위험 경로(credentials)" },
  { pattern: /(^|\/)status\.json$/i, reason: "민감정보 위험 경로(평문 status.json)" },
  { pattern: /meeting-raw|meeting-notes/i, reason: "민감정보 위험 경로(회의 원문/노트)" },
  { pattern: /\.(?:pem|key|p12|pfx|keystore)$/i, reason: "민감정보 위험 경로(개인키/인증서)" },
  { pattern: /(^|\/)node_modules(\/|$)/i, reason: "생성 의존성 디렉터리는 커밋 금지" }
];

const RUNTIME_FILES = ["app.js", "index.html", "styles.css", "sw.js", "manifest.json"];
/* 한 회차 자동 개선(자가발전)은 작은 변경을 원칙으로 한다.
   다만 화면 전면 교체처럼 사용자가 직접 승인한 대개편은 네 런타임 파일과 그 이상의 줄 수가 필요하므로
   상한을 4개·800줄로 두고, 그보다 큰 변경은 사람이 나눠서 올린다. */
const MAX_RUNTIME_FILES_PER_CHANGE = 4;
const MAX_RUNTIME_DIFF_LINES = 800;

const SECRET_PATTERNS = [
  ["private-key", /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
  ["github-token", /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/],
  ["openai-token", /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/],
  ["google-api-key", /\bAIza[0-9A-Za-z_-]{30,}\b/],
  ["aws-access-key", /\bAKIA[0-9A-Z]{16}\b/],
  ["slack-token", /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  ["discord-token", /\b[MN][A-Za-z0-9_-]{23,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{20,}\b/]
];

export function classifyPath(input) {
  const path = String(input || "").replaceAll("\\", "/").replace(/^\.\//, "");
  /* Round 81 — 경로 자체의 모양도 검문한다. 허용 목록 정규식은 제어문자(줄바꿈·NUL)를 포함하지
   * 않지만, 파일 이름에 그런 글자가 섞이면 git 출력·사람이 읽는 목록·로그가 서로 다른 경계로
   * 잘려 "검사한 경로"와 "실제 경로"가 갈릴 수 있다. `..` 상위 이동도 명시적으로 막는다
   * (허용 목록이 이미 거부하지만, 거부 이유가 '목록에 없음'이 아니라 '경로가 이상함'이어야 한다). */
  if (!path) return { allowed: false, reason: "빈 경로" };
  if (/[\x00-\x1f\x7f]/.test(path)) return { allowed: false, reason: "경로에 제어문자가 있습니다" };
  if (path.split("/").includes("..")) return { allowed: false, reason: "경로에 상위 이동(..)이 있습니다" };
  for (const item of SENSITIVE_PATHS) {
    if (item.pattern.test(path)) return { allowed: false, reason: item.reason };
  }
  if (ALLOWED_EXACT.has(path) || ALLOWED_PATTERNS.some(pattern => pattern.test(path))) {
    return { allowed: true, reason: "허용 목록" };
  }
  return { allowed: false, reason: "허용 목록에 없는 경로" };
}

export function validatePaths(paths) {
  return paths.map(path => ({ path, ...classifyPath(path) })).filter(item => !item.allowed);
}

export function findSecretPatterns(text) {
  const source = String(text || "");
  return SECRET_PATTERNS.filter(([, pattern]) => pattern.test(source)).map(([name]) => name);
}

export function validateDiffBudget(numstat) {
  const entries = String(numstat || "").split("\n").filter(Boolean);
  const changed = entries.map(line => {
    const [addedText, deletedText, path] = line.split("\t");
    return { path, lines: (Number.parseInt(addedText, 10) || 0) + (Number.parseInt(deletedText, 10) || 0) };
  }).filter(item => RUNTIME_FILES.includes(item.path));
  const totalLines = changed.reduce((sum, item) => sum + item.lines, 0);
  const errors = [];
  if (changed.length > MAX_RUNTIME_FILES_PER_CHANGE) errors.push(`런타임 파일 변경 ${changed.length}개: 최대 ${MAX_RUNTIME_FILES_PER_CHANGE}개까지 허용`);
  if (totalLines > MAX_RUNTIME_DIFF_LINES) errors.push(`런타임 diff ${totalLines}줄: 최대 ${MAX_RUNTIME_DIFF_LINES}줄까지 허용`);
  return errors;
}

/* 캐시 버전 판정 — 파일 묶음을 주면 그것만(순수), 안 주면 디스크의 저장소를 본다. */
export function validateCacheVersionFiles({ record, files } = {}) {
  if (record !== undefined && files !== undefined) return checkCacheVersion({ record, files }).errors;
  return checkRepoCacheVersionSync().errors;
}

/* Round 80 — **직접 push** 구멍. 변경 검사는 `base...HEAD` 의 diff 만 보므로, main 에 여러 커밋을
 * 한 번에 밀면 마지막 커밋만 검사된다(워크플로가 push 에서 BASE_REF=HEAD^ 를 쓴다). 그러면 앞
 * 커밋에 넣은 허용 밖 경로가 검사를 통과한 채 저장소에 남는다 — 머지 뒤에는 되돌릴 수 없는
 * 종류의 실수다. 그래서 diff 와 별개로 **HEAD 의 전체 트리**를 허용 목록에 대조한다. 경로만 보는
 * 검사라 비용이 작고, 지난 라운드에 이미 들어간 파일도 함께 드러난다. */
export const LEGACY_TRACKED = new Set(["data/status.json"]);
const DECOY_KEYS = ["header", "user", "summary", "items", "surveys", "referral_codes", "daily_income", "routines"];
const DECOY_MAX_BYTES = 1024;

/* `data/status.json` 은 2026-11-30 부터 저장소에 있는 **가짜 표지**(`private: true`)다 — 화면이
 * 평문 현황을 읽지 않는다는 사실을 경로로 알리는 파일이라 지우지 않는다. 다만 실제 현황이 적힌
 * 평문이 이 경로로 들어오면 그대로 공개되므로, 예외는 **내용까지 확인**한다. */
export function decoyProblem(text) {
  const source = String(text ?? "");
  if (!source) return "내용을 읽지 못했습니다";
  let data;
  try {
    data = JSON.parse(source);
  } catch {
    return "JSON 이 아닙니다";
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return "객체가 아닙니다";
  if (data.private !== true) return "private: true 표지가 없습니다";
  const leaked = Object.keys(data).filter((key) => DECOY_KEYS.includes(key));
  if (leaked.length) return `현황 필드가 들어 있습니다(${leaked.join(", ")})`;
  if (Buffer.byteLength(source, "utf8") > DECOY_MAX_BYTES) return `가짜 표지로는 너무 큽니다(${Buffer.byteLength(source, "utf8")}B)`;
  return "";
}

/* 트리 경로 목록 → 차단 사유 목록. `read` 는 각 파일의 내용을 주는 함수(테스트는 가짜).
 *
 * Round 81 — **내용까지** 본다. 예전에는 허용 경로의 파일은 이름만 보고 지나갔고, 시크릿 패턴은
 * 변경 diff 에서만 찾았다. 그래서 직접 push 의 앞 커밋이나 지난 라운드에 이미 들어간 토큰은
 * 전체 트리 검사를 통과했다(머지 뒤에는 되돌릴 수 없다). 텍스트 파일만 읽어 같은 패턴으로 검사하고,
 * 읽지 못한 텍스트 파일은 "검사했다"고 말하지 않는다. */
const BINARY_PATH_RE = /\.(?:png|jpe?g|webp|gif|ico|pdf|zip|gz|woff2?|ttf|otf|mp3|mp4|mov|webm)$/i;
/* 내용을 읽어야 하는 경로인가 — 바이너리와 암호문은 담을 것이 없으니 blob 을 받지도 않는다. */
export function needsTreeContentScan(path) {
  return !BINARY_PATH_RE.test(path) && !CONTENT_SCAN_SKIP.has(path);
}
/* 암호화된 현황 파일은 바이트가 무작위에 가까워 패턴 검사의 대상이 아니다(변경 diff 에서도 빠져 있다).
 * 이 파일의 보안은 `validate-encrypted-status.mjs` 가 맡는다. */
const CONTENT_SCAN_SKIP = new Set(["data/status.enc.json"]);

export function validateTrackedTree({ paths, read } = {}) {
  const errors = [];
  const canRead = typeof read === "function";
  for (const path of paths || []) {
    const verdict = classifyPath(path);
    if (!verdict.allowed) {
      if (!LEGACY_TRACKED.has(path)) {
        errors.push(`${path} — ${verdict.reason}`);
        continue;
      }
      const problem = decoyProblem(canRead ? read(path) : null);
      if (problem) errors.push(`${path} — ${problem}`);
      continue;
    }
    /* 읽을 것이 없는 경로는 `read` 를 부르지 않는다 — blob 을 받아 두는 쪽도 같은 목록을 쓴다. */
    if (!canRead || !needsTreeContentScan(path)) continue;
    const text = read(path);
    if (typeof text !== "string") {
      errors.push(`${path} — 내용을 읽지 못해 검사할 수 없습니다`);
      continue;
    }
    if (!text) continue;  // 빈 파일(.nojekyll)은 담을 것이 없다
    const names = findSecretPatterns(text);
    if (names.length) errors.push(`${path} — 추적 파일 내용에 민감 토큰 패턴(${names.join(", ")})`);
  }
  return errors;
}

/* 한 커밋의 파일 내용을 **한 번의 프로세스**로 받는다 — 경로마다 `git show` 를 띄우던 Round 81
 * 경로를 `git cat-file --batch` 한 번으로 바꾼다(Round 82). 같은 저장소 155개 텍스트 파일에서
 * 4.3초 걸리던 호출이 한 번의 spawn 으로 줄고, 파일 수만큼 늘어나던 프로세스·파이프 실패 지점도
 * 하나가 된다. 반환은 `Map<path, Buffer|null>` — 읽지 못한 경로는 `null` 이고, 호출부는 그것을
 * "검사했다"로 읽지 않는다(방어 기준은 그대로다).
 *
 * `--batch` 출력은 `<oid> <type> <size>\n<내용>\n` 의 반복이다. 없는 객체는 `<입력> missing` 한
 * 줄이라 크기 칸이 없고, 그 자리에서 `null` 로 끊는다. 바이트로 읽으므로 UTF-8 이 아닌 파일도
 * 시크릿 패턴을 검사할 수 있고(문자열 변환은 호출부가), 줄바꿈이 든 파일 이름 오해도 없다.
 * 전체 출력이 상한을 넘으면 프로세스가 실패하므로 `null` 이 아니라 예외로 알린다 — 그 경우는
 * "일부 파일을 못 읽었다"가 아니라 "검사를 시작하지 못했다"이다. */
export const CAT_FILE_MAX_BYTES = 64 * 1024 * 1024;

export function readTreeBlobs(paths, { ref = "HEAD", maxBytes = CAT_FILE_MAX_BYTES } = {}) {
  const wanted = (paths || []).filter(path => typeof path === "string" && path);
  const blobs = new Map();
  if (!wanted.length) return blobs;
  const done = spawnSync("git", ["cat-file", "--batch"], {
    input: wanted.map(path => `${ref}:${path}`).join("\n") + "\n",
    maxBuffer: maxBytes,
  });
  if (done.error) throw done.error;
  if (done.status !== 0) {
    const reason = (done.stderr || Buffer.alloc(0)).toString("utf8").trim() || `git cat-file 종료 코드 ${done.status}`;
    throw new Error(reason);
  }
  const buffer = done.stdout || Buffer.alloc(0);
  let offset = 0;
  for (const path of wanted) {
    const headerEnd = buffer.indexOf(0x0a, offset);
    if (headerEnd < 0) {
      blobs.set(path, null);  // 출력이 여기서 끊겼다 — 남은 경로는 읽지 못한 것으로 남긴다
      continue;
    }
    const header = buffer.toString("utf8", offset, headerEnd);
    offset = headerEnd + 1;
    const size = Number(header.split(" ")[2]);
    if (!Number.isInteger(size) || size < 0 || offset + size > buffer.length) {
      blobs.set(path, null);  // `<입력> missing` — 없는 객체
      continue;
    }
    blobs.set(path, buffer.subarray(offset, offset + size));
    offset += size + 1;  // 내용 뒤의 줄바꿈
  }
  return blobs;
}

function runGit(args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function main() {
  const base = process.argv[2] || "origin/main";
  let paths, diff, numstat;
  try {
    paths = runGit(["diff", "--name-only", "-z", "--diff-filter=ACMR", base + "...HEAD"]).split("\0").filter(Boolean);
    diff = runGit(["diff", "--unified=0", base + "...HEAD", "--", ".", ":(exclude)data/status.enc.json"]);
    numstat = runGit(["diff", "--numstat", base + "...HEAD", "--", ...RUNTIME_FILES]);
  } catch (error) {
    console.error("변경 파일 검증을 시작할 수 없습니다. 기준 브랜치와 전체 Git 이력을 확인하세요.");
    console.error(error.stderr?.toString() || error.message);
    process.exit(2);
  }
  const violations = validatePaths(paths);
  const secrets = findSecretPatterns(diff);
  const budgetErrors = validateDiffBudget(numstat);
  /* Round 80 — diff 밖의 구멍(직접 push 의 여러 커밋·지난 라운드)을 전체 트리로 막는다. */
  let tracked = [];
  try {
    tracked = runGit(["ls-tree", "-r", "-z", "--name-only", "HEAD"]).split("\0").filter(Boolean);
  } catch (error) {
    console.error("전체 트리 검사를 시작할 수 없습니다. 기준 브랜치와 전체 Git 이력을 확인하세요.");
    console.error(error.stderr?.toString() || error.message);
    process.exit(2);
  }
  /* Round 82 — 파일마다 `git show` 를 띄우지 않고, 읽을 경로의 blob 을 한 번에 받는다. 읽을 것이
   * 없는 경로(이미지·암호문)는 요청에서 빼고, 받지 못한 경로는 `null` 로 남겨 검사기가 실패로 읽는다. */
  const scanned = tracked.filter(needsTreeContentScan);
  let blobs;
  try {
    blobs = readTreeBlobs(scanned, { ref: "HEAD" });
  } catch (error) {
    console.error("전체 트리 내용 검사를 시작할 수 없습니다. 기준 브랜치와 전체 Git 이력을 확인하세요.");
    console.error(error.message);
    process.exit(2);
  }
  const treeErrors = validateTrackedTree({
    paths: tracked,
    read: (path) => {
      const blob = blobs.get(path);
      return blob ? blob.toString("utf8") : null;
    }
  });
  /* Round 79 — 캐시 버전은 `version.json` 파생 값과 7곳이 모두 같아야 한다. 이 단계는 CI 의
     "변경 검사" 단계가 모든 PR 에서 돌리므로, 버전을 올리지 않은 채 런타임 파일을 고친 PR 이
     화면·서비스워커의 옛 캐시로 배포되는 일을 머지 전에 막는다. */
  const cacheCheck = checkRepoCacheVersionSync();
  const cacheErrors = cacheCheck.ok ? [] : cacheCheck.errors;
  if (violations.length || secrets.length || budgetErrors.length || cacheErrors.length || treeErrors.length) {
    for (const item of violations) console.error(`차단: ${item.path} — ${item.reason}`);
    for (const error of treeErrors) console.error(`차단: 추적 트리 — ${error}`);
    for (const name of secrets) console.error(`차단: 변경 diff에서 민감 토큰 패턴 감지 (${name})`);
    for (const error of budgetErrors) console.error(`차단: ${error}`);
    for (const error of cacheErrors) console.error(`차단: 캐시 버전 — ${error}`);
    if (cacheErrors.length) console.error("고치기: node scripts/cache-version.mjs --bump (또는 --write)");
    process.exit(1);
  }
  const cacheLabel = cacheCheck.version ? ` gc${cacheCheck.version.gc}/sw v${cacheCheck.version.sw}` : "";
  console.log(`변경 파일 ${paths.length}개·추적 파일 ${tracked.length}개: 허용 목록·기본 시크릿 패턴·캐시 버전(${cacheLabel.trim()}) 검사 통과`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
