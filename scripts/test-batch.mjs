#!/usr/bin/env node
/* 테스트 배치 러너 — 90여 개 테스트 파일을 한 명령으로, 끊어서(Round 70).

왜 필요한가
    `npm test` 는 `node --test --test-concurrency=1 tests/*.test.mjs` 로 91개 파일을 **한 프로세스**에
    넣는다. Playwright 를 쓰는 33개 파일이 각자 브라우저를 띄우므로 한 번에 돌리면 시간이 길고,
    중간에 실패하면 어디까지 봤는지 다시 처음부터다. 라운드마다 사람이 `round*.test.mjs` 를 네 덩어리로
    손으로 잘라 네 번 실행하던 것을, 같은 경계를 계산하는 스크립트 하나로 바꾼다.

사용
    node scripts/test-batch.mjs                 # 전체를 4배치로 나눠 차례로 실행(요약 출력)
    node scripts/test-batch.mjs --shard 2/4     # 두 번째 배치만(브라우저·시간 제한에 걸릴 때)
    node scripts/test-batch.mjs --batches 6     # 배치 수 바꾸기
    node scripts/test-batch.mjs --parallel 2    # 두 배치씩 동시에(자원이 넉넉할 때)
    node scripts/test-batch.mjs --list          # 배치 경계만 보기(실행 안 함)
    node scripts/test-batch.mjs --no-shared-browser  # 공용 브라우저 없이(각 파일이 자기 브라우저)

공용 브라우저 (Round 71)
    러너가 `chromium.launchServer()` 로 Chromium **하나**를 띄우고 `PLAYWRIGHT_WS_ENDPOINT` 를
    배치 프로세스에 넘긴다. 테스트 파일은 `tests/lib/shared-browser.mjs` 의 `launchBrowser()`
    로 접속만 하므로 33개 파일이 브라우저를 새로 띄우지 않는다. Playwright 가 설치돼 있지
    않거나 서버를 띄우지 못하면 예전처럼 각 파일이 자기 브라우저를 띄운다(기능 저하 없음).

종료 코드: 0 = 모든 배치 통과, 1 = 실패한 배치 있음, 2 = 테스트 파일을 찾지 못함.
*/

import { spawn } from "node:child_process";
import { readdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, "..");
export const DEFAULT_BATCHES = 4;

function option(argv, name, fallback = null) {
  const at = argv.indexOf(name);
  return at >= 0 && argv[at + 1] && !argv[at + 1].startsWith("--") ? argv[at + 1] : fallback;
}

function flag(argv, name) {
  return argv.includes(name);
}

/** 테스트 파일 목록 — 이름 순으로 고정해 같은 배치 경계가 언제나 같은 파일을 담는다. */
export async function listTestFiles(root = REPO_ROOT) {
  const names = await readdir(resolve(root, "tests"));
  return names
    .filter((name) => name.endsWith(".test.mjs"))
    .sort()
    .map((name) => `tests/${name}`);
}

/** 파일 목록 → 배치 배열. 앞에서부터 같은 크기로 자른다(마지막 배치가 조금 작을 수 있다). */
export function splitBatches(files, batches = DEFAULT_BATCHES) {
  const count = Math.max(1, Math.min(Number(batches) || DEFAULT_BATCHES, files.length || 1));
  const size = Math.ceil(files.length / count);
  const out = [];
  for (let index = 0; index < files.length; index += size) out.push(files.slice(index, index + size));
  return out;
}

/** `--shard i/n` 파싱 — 1부터 센다. 범위를 벗어나면 null. */
export function parseShard(text) {
  const match = /^(\d+)\/(\d+)$/.exec(String(text || "").trim());
  if (!match) return null;
  const index = Number(match[1]);
  const total = Number(match[2]);
  if (!Number.isInteger(index) || !Number.isInteger(total) || total < 1 || index < 1 || index > total) return null;
  return { index, total };
}

/** node --test 결과 출력 → 통과·실패 건수. 출력에 요약이 없으면(null) 실패로 본다. */
export function readTotals(output) {
  const pass = /^# pass (\d+)$/m.exec(output);
  const fail = /^# fail (\d+)$/m.exec(output);
  if (!pass) return null;
  return { pass: Number(pass[1]), fail: fail ? Number(fail[1]) : 0 };
}

function runBatch(files, label, env = {}) {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, ["--test", "--test-concurrency=1", ...files], {
      cwd: REPO_ROOT,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
      process.stdout.write(chunk);
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
      process.stderr.write(chunk);
    });
    child.on("close", (code) => {
      const totals = readTotals(output);
      resolvePromise({ label, files, code, totals });
    });
  });
}

/* 공용 브라우저 — 러너 프로세스가 하나 띄우고 자식에게 주소만 넘긴다 (Round 71).
   실패해도 배치는 그대로 돈다: 주소가 없으면 각 파일이 자기 브라우저를 띄운다. */
async function startSharedBrowser() {
  try {
    const { chromium } = await import("playwright");
    const server = await chromium.launchServer({ headless: true, host: "127.0.0.1" });
    /* launchServer 의 기본 주소는 `ws://localhost:…` 인데, `localhost` 이름 해석이 없는 환경이
       있다(이 샌드박스가 그렇다). 바인딩한 127.0.0.1 로 바꿔 넘긴다 — 같은 서버다. */
    const endpoint = server.wsEndpoint().replace("://localhost:", "://127.0.0.1:");
    return { server, endpoint };
  } catch (error) {
    console.warn(`공용 브라우저를 띄우지 못했습니다(${error.message}) — 각 파일이 자기 브라우저를 띄웁니다.`);
    return null;
  }
}

async function pool(items, width, worker) {
  const results = [];
  let next = 0;
  const runners = Array.from({ length: Math.max(1, width) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

async function main(argv) {
  const files = await listTestFiles();
  if (!files.length) {
    console.error("테스트 파일을 찾지 못했습니다: tests/*.test.mjs");
    return 2;
  }
  const shard = parseShard(option(argv, "--shard", ""));
  if (option(argv, "--shard", null) !== null && !shard) {
    console.error("--shard 형식은 i/n 입니다(예: 2/4)");
    return 2;
  }
  const batches = shard ? shard.total : Math.max(1, Number(option(argv, "--batches", DEFAULT_BATCHES)) || DEFAULT_BATCHES);
  const all = splitBatches(files, batches);
  const selected = shard ? [{ files: all[shard.index - 1] || [], label: `${shard.index}/${shard.total}` }] : all.map((list, index) => ({ files: list, label: `${index + 1}/${all.length}` }));

  if (flag(argv, "--list")) {
    for (const batch of selected) {
      console.log(`배치 ${batch.label}: ${batch.files.length}개`);
      for (const file of batch.files) console.log(`  ${file}`);
    }
    return 0;
  }

  const parallel = Math.max(1, Number(option(argv, "--parallel", 1)) || 1);
  const shared = flag(argv, "--no-shared-browser") ? null : await startSharedBrowser();
  const childEnv = shared ? { PLAYWRIGHT_WS_ENDPOINT: shared.endpoint } : {};
  const started = Date.now();
  let results;
  try {
    results = await pool(selected, parallel, (batch) => runBatch(batch.files, batch.label, childEnv));
  } finally {
    if (shared) await shared.server.close().catch(() => {});
  }
  let totalPass = 0;
  let totalFail = 0;
  let missing = 0;
  const failed = [];
  for (const result of results) {
    if (!result) continue;
    if (!result.totals) {
      missing += 1;
      failed.push(result.label);
      continue;
    }
    totalPass += result.totals.pass;
    totalFail += result.totals.fail;
    if (result.code !== 0 || result.totals.fail > 0) failed.push(result.label);
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(
    `\n배치 요약: ${results.length}개 배치 · ${totalPass} passed · ${totalFail} failed` +
      (missing ? ` · 요약 없음 ${missing}` : "") +
      (shared ? " · 공용 브라우저 1개" : " · 각 파일 자기 브라우저") +
      ` · ${seconds}s`
  );
  if (failed.length) {
    console.error(`실패한 배치: ${failed.join(", ")} — 그 배치만 다시: node scripts/test-batch.mjs --shard i/${shard ? shard.total : all.length}`);
    return 1;
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
