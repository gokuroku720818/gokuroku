#!/usr/bin/env node
/* 캐시 버전 단일 파생 — `version.json` 하나에서 7곳을 만들고 검사한다 (Round 79).
 *
 * 왜 필요한가
 *   Round 78 까지 캐시 버전은 매 라운드 손으로 **여섯 곳**을 고쳐야 했다.
 *     · index.html: styles.css / contract-generated.js / app.js 의 `?v=`
 *     · sw.js: 같은 세 자산의 `?v=` + `CACHE_PREFIX + "v…"` 캐시 이름
 *   한 곳을 빠뜨리면 화면은 새 `app.js` 를 받는데 서비스워커는 옛 파일을 캐시하거나(또는 반대로),
 *   옛 캐시가 남아 사용자가 새로고침을 두 번 해야 한다. 눈으로는 잘 보이지 않는 종류의 실수다.
 *   이제 기준 값은 `version.json` 의 두 필드뿐이다.
 *     `gc`    — 화면·자산 버전 번호(예: 152 → `20261207gc152`)
 *     `stamp` — 빌드 날짜 8자리(예: `20261207`)
 *   서비스워커 캐시 번호는 `gc + SW_OFFSET`(100) 으로 **파생**한다 — 정책은 테스트 헬퍼
 *   (`tests/lib/cache-version.mjs`)와 이 파일 두 곳뿐이고, 테스트가 둘이 같은지 본다.
 *
 * 사용
 *   node scripts/cache-version.mjs --check          # 지금 파일이 version.json 과 맞는가(기본)
 *   node scripts/cache-version.mjs --write          # 파생 값으로 7곳을 다시 쓴다(빠진 곳·옛 값 교정)
 *   node scripts/cache-version.mjs --bump           # gc+1, 날짜=오늘(KST) 로 올리고 다시 쓴다
 *   node scripts/cache-version.mjs --bump --dry-run # 올릴 값만 보여 준다(파일은 그대로)
 *
 * `--check` 는 `scripts/validate-change-set.mjs`(= CI 의 변경 검사 단계)가 모든 PR 에서 부른다.
 * 그래서 버전을 올리지 않은 채 `app.js`·`index.html`·`sw.js` 를 고친 PR 은 CI 에서 바로 막힌다.
 */
import { readFile, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";

export const SW_OFFSET = 100;
export const VERSION_FILE = "version.json";
/* 파생 값이 들어가는 파일과 그 안의 `?v=` 자리 수 — 파일이 늘면 여기만 고친다. */
export const VERSIONED_FILES = { "index.html": 3, "sw.js": 3 };
/* 각 파일이 반드시 같은 버전으로 가리켜야 하는 자산 — 화면 태그·서비스워커 캐시 목록. */
export const VERSIONED_ASSETS = {
  "index.html": ["styles.css", "contract-generated.js", "app.js"],
  "sw.js": ["styles.css", "app.js", "contract-generated.js"]
};
const TOKEN_RE = /\?v=([0-9A-Za-z]+)/g;
const GC_ANY_RE = /gc(\d+)/g;
const SW_CACHE_RE = /CACHE_PREFIX\s*\+\s*"v(\d+)"/;
const SW_CACHE_WRITE_RE = /(CACHE_PREFIX\s*\+\s*")v\d+(")/;

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/* version.json 한 벌 → 파생 값. 잘못된 값은 던진다(검사기가 그 문장을 그대로 보여 준다). */
export function deriveVersion(record) {
  const gc = Number(record && record.gc);
  if (!Number.isInteger(gc) || gc < 100) throw new Error(`version.json 의 gc 는 100 이상 정수여야 합니다: ${JSON.stringify(record && record.gc)}`);
  const stamp = String(record && record.stamp ? record.stamp : "");
  if (!/^\d{8}$/.test(stamp)) throw new Error(`version.json 의 stamp 는 YYYYMMDD 8자리여야 합니다: ${JSON.stringify(record && record.stamp)}`);
  const sw = gc + SW_OFFSET;
  const token = `${stamp}gc${gc}`;
  return { gc, stamp, sw, token, cache: `v${sw}` };
}

/* 파일 묶음({이름: 본문})과 기준 값 → {ok, errors, version}. 읽기가 아니라 판정만 한다(테스트용). */
export function checkCacheVersion({ record, files }) {
  let version;
  try {
    version = deriveVersion(record);
  } catch (error) {
    return { ok: false, errors: [error.message], version: null };
  }
  const errors = [];
  for (const [name, places] of Object.entries(VERSIONED_FILES)) {
    const text = files && typeof files[name] === "string" ? files[name] : null;
    if (text === null) {
      errors.push(`${name} 본문이 없습니다`);
      continue;
    }
    const tokens = [...text.matchAll(TOKEN_RE)].map((match) => match[1]);
    if (tokens.length !== places) {
      errors.push(`${name} 의 ?v= 가 ${tokens.length}곳입니다 — ${places}곳이어야 합니다`);
    }
    for (const token of new Set(tokens)) {
      if (token !== version.token) {
        errors.push(`${name}: ?v=${token} — 기대 ?v=${version.token} (node scripts/cache-version.mjs --write)`);
      }
    }
    for (const asset of VERSIONED_ASSETS[name]) {
      if (!text.includes(`${asset}?v=${version.token}`)) {
        errors.push(`${name}: ${asset} 가 ?v=${version.token} 로 캐시되지 않습니다`);
      }
    }
    /* `?v=` 밖에 남은 gc 번호(주석·손 사본)도 같은 값이어야 한다 — 반쯤 올린 상태를 잡는다. */
    const stray = [...new Set([...text.matchAll(GC_ANY_RE)].map((match) => Number(match[1])))]
      .filter((number) => number !== version.gc);
    if (stray.length) {
      errors.push(`${name}: 파생 값 밖의 gc 번호 ${stray.map((n) => `gc${n}`).join("·")} — 여기도 ${version.gc} 이어야 합니다`);
    }
  }
  const sw = files && typeof files["sw.js"] === "string" ? files["sw.js"] : "";
  const cache = sw.match(SW_CACHE_RE);
  if (!cache) {
    errors.push(`sw.js: CACHE_PREFIX + "v…" 캐시 이름을 찾지 못했습니다`);
  } else if (cache[1] !== String(version.sw)) {
    errors.push(`sw.js: 캐시 이름 v${cache[1]} — 기대 v${version.sw} (gc+${SW_OFFSET})`);
  }
  return { ok: errors.length === 0, errors, version };
}

/* 파일 묶음 → 파생 값으로 다시 쓴 묶음. 이미 맞는 파일은 글자 하나 바뀌지 않는다(멱등). */
export function rewriteCacheVersion({ record, files }) {
  const version = deriveVersion(record);
  const out = {};
  for (const [name, text] of Object.entries(files || {})) {
    out[name] = String(text)
      .replace(TOKEN_RE, `?v=${version.token}`)
      .replace(SW_CACHE_WRITE_RE, `$1${version.cache}$2`);
  }
  const changed = Object.keys(out).filter((name) => out[name] !== files[name]);
  return { version, files: out, changed };
}

/* 오늘(KST) 8자리 — `--bump` 만 쓴다. 검사 경로는 시계를 읽지 않는다(결과가 날마다 흔들리지 않게). */
export function todayStamp(now = new Date()) {
  const kst = new Date(now.getTime() + 9 * 3600 * 1000);
  const pad = (value) => String(value).padStart(2, "0");
  return `${kst.getUTCFullYear()}${pad(kst.getUTCMonth() + 1)}${pad(kst.getUTCDate())}`;
}

/* 다음 기준 값 — `--bump`. gc 는 올리고 stamp 는 오늘로 맞춘다. */
export function bumpRecord(record, { step = 1, now = new Date() } = {}) {
  const current = deriveVersion(record);
  return { gc: current.gc + Math.max(1, Number(step) || 1), stamp: todayStamp(now) };
}

export async function readVersionFile(root = REPO_ROOT) {
  const text = await readFile(resolve(root, VERSION_FILE), "utf8");
  return JSON.parse(text);
}

/* 디스크의 파일을 읽어 `checkCacheVersion` 에 넘긴다 — CLI·CI 공용 입구. */
export async function checkRepoCacheVersion(root = REPO_ROOT) {
  let record;
  try {
    record = await readVersionFile(root);
  } catch (error) {
    return { ok: false, errors: [`${VERSION_FILE} 를 읽지 못했습니다: ${error.code || error.message}`], version: null };
  }
  const files = {};
  const errors = [];
  for (const name of Object.keys(VERSIONED_FILES)) {
    try {
      files[name] = await readFile(resolve(root, name), "utf8");
    } catch (error) {
      errors.push(`${name} 를 읽지 못했습니다: ${error.code || error.message}`);
    }
  }
  const result = errors.length ? { ok: false, errors, version: null } : checkCacheVersion({ record, files });
  if (errors.length) result.errors = errors.concat(result.errors || []);
  return result;
}

/* 동기 입구 — `validate-change-set.mjs` 처럼 동기 흐름에서 부르는 검사기가 쓴다(같은 판정). */
export function checkRepoCacheVersionSync(root = REPO_ROOT) {
  let record;
  try {
    record = JSON.parse(readFileSync(resolve(root, VERSION_FILE), "utf8"));
  } catch (error) {
    return { ok: false, errors: [`${VERSION_FILE} 를 읽지 못했습니다: ${error.code || error.message}`], version: null };
  }
  const files = {};
  const errors = [];
  for (const name of Object.keys(VERSIONED_FILES)) {
    try {
      files[name] = readFileSync(resolve(root, name), "utf8");
    } catch (error) {
      errors.push(`${name} 를 읽지 못했습니다: ${error.code || error.message}`);
    }
  }
  const result = checkCacheVersion({ record, files });
  if (errors.length) result.errors = errors.concat(result.errors || []);
  result.ok = result.errors.length === 0;
  return result;
}

async function writeFiles(root, files, changed) {
  for (const name of changed) await writeFile(resolve(root, name), files[name], "utf8");
  return changed;
}

async function main(argv) {
  const flag = (name) => argv.includes(name);
  const root = REPO_ROOT;
  const record = await readVersionFile(root).catch(() => null);
  if (!record) {
    console.error(`${VERSION_FILE} 를 읽지 못했습니다 — 기준 값 파일이 없으면 캐시 버전을 파생할 수 없습니다.`);
    return 1;
  }
  const files = {};
  for (const name of Object.keys(VERSIONED_FILES)) {
    files[name] = await readFile(resolve(root, name), "utf8");
  }
  if (flag("--bump")) {
    const stepIndex = argv.indexOf("--step");
    const step = stepIndex >= 0 ? Number(argv[stepIndex + 1]) : 1;
    const next = bumpRecord(record, { step });
    const plan = rewriteCacheVersion({ record: next, files });
    if (flag("--dry-run")) {
      console.log(`다음 버전: gc${next.gc} / sw v${plan.version.sw} / ${plan.version.token} — 바뀔 파일 ${plan.changed.join(", ") || "없음"}`);
      return 0;
    }
    await writeFile(resolve(root, VERSION_FILE), `${JSON.stringify(next, null, 2)}\n`, "utf8");
    await writeFiles(root, plan.files, plan.changed);
    console.log(`캐시 버전을 gc${next.gc} / sw v${plan.version.sw} (${plan.version.token}) 로 올렸습니다 — ${plan.changed.length}개 파일`);
    return 0;
  }
  if (flag("--write")) {
    const plan = rewriteCacheVersion({ record, files });
    if (!plan.changed.length) {
      console.log(`이미 파생 값과 같습니다 — gc${plan.version.gc} / sw v${plan.version.sw} (${plan.version.token}), 7곳`);
      return 0;
    }
    await writeFiles(root, plan.files, plan.changed);
    console.log(`캐시 버전 7곳을 다시 썼습니다 — gc${plan.version.gc} / sw v${plan.version.sw} (${plan.version.token}), ${plan.changed.join(", ")}`);
    return 0;
  }
  const result = checkCacheVersion({ record, files });
  if (!result.ok) {
    for (const error of result.errors) console.error(`캐시 버전 불일치: ${error}`);
    return 1;
  }
  const { gc, sw, token } = result.version;
  console.log(`OK · 캐시 버전 gc${gc} / sw v${sw} · ${token} · ${Object.values(VERSIONED_FILES).reduce((a, b) => a + b, 0)}곳 + 캐시 이름 1곳`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((error) => {
    console.error(error && error.message ? error.message : error);
    process.exitCode = 2;
  });
}
