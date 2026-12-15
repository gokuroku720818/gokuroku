#!/usr/bin/env node
/* 캐시 버전 단일 파생 — `version.json` 하나에서 11곳을 만들고 검사한다 (Round 79).
 *
 * 왜 필요한가
 *   Round 78 까지 캐시 버전은 매 라운드 손으로 **여섯 곳**을 고쳐야 했다.
 *     · index.html: styles.css / contract-generated.js / app.js / agent-chat.js / agent-chat.css 의 `?v=`
 *     · sw.js: 같은 다섯 자산의 `?v=` + `CACHE_PREFIX + "v…"` 캐시 이름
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
/* Round 80 — gc 의 아래·위 경계. 아래는 **되돌리기 금지**(배포된 화면보다 낮은 번호로 내리면
 * 새 캐시 이름이 옛 것과 겹쳐 클라이언트가 옛 자산을 새 것처럼 쥔다), 위는 자리수 이상값. */
export const MIN_GC = 152;
export const MAX_GC = 99999;
/* 파생 값이 들어가는 파일과 그 안의 `?v=` 자리 수 — 파일이 늘면 여기만 고친다. */
export const VERSIONED_FILES = { "index.html": 8, "sw.js": 8 };
/* 각 파일이 반드시 같은 버전으로 가리켜야 하는 자산 — 화면 태그·서비스워커 캐시 목록. */
export const VERSIONED_ASSETS = {
  "index.html": ["styles.css", "contract-generated.js", "app.js", "agent-chat.js", "agent-chat.css", "morning-briefing.js", "conn-banner.js", "dashboard-wire.js"],
  "sw.js": ["styles.css", "app.js", "contract-generated.js", "agent-chat.js", "agent-chat.css", "morning-briefing.js", "conn-banner.js", "dashboard-wire.js"]
};
const TOKEN_RE = /\?v=([0-9A-Za-z]+)/g;
const GC_ANY_RE = /gc(\d+)/g;
const SW_CACHE_RE = /CACHE_PREFIX\s*\+\s*"v(\d+)"/;
const SW_CACHE_ANY_RE = /CACHE_PREFIX\s*\+\s*"v\d+"/g;
const SW_CACHE_WRITE_RE = /(CACHE_PREFIX\s*\+\s*")v\d+(")/g;

const escapeRe = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/* Round 80 — 자산 이름이 **실제 참조 자리**에서 그 토큰을 달았는가.
 * 예전 검사는 `text.includes("app.js?v=토큰")` 였다. 그래서 `<script src="app.js">` 에서 쿼리를
 * 떼고 주석·다른 태그에 `app.js?v=토큰` 을 적어 두면 자리 수(3)와 문자열이 모두 맞아 통과했다 —
 * 화면은 버전 없는 app.js 를 받고 서비스워커는 옛 파일을 캐시에 쥐는, 가장 조용한 실패다.
 * 이제 토큰은 **그 자산을 싣는 태그**에만 인정한다: `.css` 는 `<link>`, `.js` 는 `<script>`,
 * 서비스워커는 미리 캐시 목록의 한 줄(배열 원소). */
const TAG_FOR = (asset) => (/\.css$/i.test(asset) ? "link" : "script");
/* Round 81 — 태그뿐 아니라 **싣는 속성**도 자산 종류를 따른다. 브라우저는 `<link href>` 와
 * `<script src>` 만 싣는다. 예전 정규식은 둘 다 `(?:src|href)` 로 받아, `href` 만 달린 `<script>`
 * (실행되지 않음)나 `data-src` 같은 지연 로딩 속성에 토큰을 적어도 "참조 자리"로 인정했다.
 * `\bsrc` 는 `data-src` 의 `-` 뒤에서도 경계가 서므로 앞에 공백을 요구해 속성 이름을 정확히 본다. */
const ATTR_FOR = (asset) => (/\.css$/i.test(asset) ? "href" : "src");
const ASSET_REF = {
  "index.html": (asset, token) =>
    new RegExp(`<${TAG_FOR(asset)}\\b[^>]*?\\s${ATTR_FOR(asset)}\\s*=\\s*["'](?:\\./)?${escapeRe(asset)}\\?v=${escapeRe(token)}["']`, "i"),
  "sw.js": (asset, token) =>
    new RegExp(`^[ \\t]*["']\\./${escapeRe(asset)}\\?v=${escapeRe(token)}["'],?[ \\t]*$`, "m")
};
const assetRefCount = (text, asset) => [...text.matchAll(new RegExp(`${escapeRe(asset)}\\?v=[0-9A-Za-z]+`, "g"))].length;
export const assetRefPattern = (file, asset, token) => ASSET_REF[file](asset, token);

/* Round 80 — 주석을 걷어 낸 "보이는 본문". 토큰·참조를 세는 일은 주석을 빼고 해야 한다:
 * `<!-- <script src="app.js?v=토큰"> -->` 한 줄과 실제 태그 한 줄이 바이트만 다를 뿐 같은
 * 문자열이어서, 주석을 포함해 검사하면 화면이 싣지 않는 참조를 "있다" 로 센다. */
export function visibleText(file, text) {
  const source = String(text || "");
  if (file === "index.html") return source.replace(/<!--[\s\S]*?-->/g, "");
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^[ \t]*\/\/.*$/gm, "");
}

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/* version.json 한 벌 → 파생 값. 잘못된 값은 던진다(검사기가 그 문장을 그대로 보여 준다). */
export function deriveVersion(record) {
  /* Round 80 — 타입을 좁힌다. 예전에는 `Number(record.gc)` 라서 문자열 `"152"`·`"0152"`·
   * `" 152"`·`"0x98"` 이 모두 152 로 읽혀 **형식이 깨진 기준 값**이 조용히 통과했다(사람이
   * version.json 을 손으로 고치다 만 상태를 검사기가 못 본다). 숫자 정수만 받는다. */
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    throw new Error(`version.json 은 객체여야 합니다: ${JSON.stringify(record)}`);
  }
  const keys = Object.keys(record).sort();
  if (keys.join(",") !== "gc,stamp") {
    throw new Error(`version.json 의 키는 gc·stamp 둘뿐이어야 합니다: ${keys.join(", ") || "없음"}`);
  }
  const gc = record.gc;
  if (typeof gc !== "number" || !Number.isInteger(gc)) {
    throw new Error(`version.json 의 gc 는 정수 숫자여야 합니다: ${JSON.stringify(gc)} (문자열·소수·음수 불가)`);
  }
  if (gc < MIN_GC) throw new Error(`version.json 의 gc 는 ${MIN_GC} 이상이어야 합니다 — 배포본보다 낮추지 않습니다: ${gc}`);
  if (gc > MAX_GC) throw new Error(`version.json 의 gc 가 자리수를 넘었습니다(<= ${MAX_GC}): ${gc}`);
  const stamp = record.stamp;
  if (typeof stamp !== "string" || !/^\d{8}$/.test(stamp)) {
    throw new Error(`version.json 의 stamp 는 YYYYMMDD 8자리 문자열이어야 합니다: ${JSON.stringify(stamp)}`);
  }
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
    const visible = visibleText(name, text);
    const visibleTokens = [...visible.matchAll(TOKEN_RE)].map((match) => match[1]);
    if (visibleTokens.length !== places) {
      errors.push(`${name} 의 ?v= 가 ${visibleTokens.length}곳입니다 — ${places}곳이어야 합니다(주석 제외)`);
    }
    for (const token of new Set(visibleTokens)) {
      if (token !== version.token) {
        errors.push(`${name}: ?v=${token} — 기대 ?v=${version.token} (node scripts/cache-version.mjs --write)`);
      }
    }
    for (const asset of VERSIONED_ASSETS[name]) {
      /* 자산마다 참조는 정확히 한 번, 그리고 그 참조 자리에서 토큰을 달아야 한다. */
      const refs = assetRefCount(visible, asset);
      if (refs !== 1) {
        errors.push(`${name}: ${asset} 참조가 ${refs}곳입니다 — 1곳이어야 합니다`);
      } else if (!assetRefPattern(name, asset, version.token).test(visible)) {
        errors.push(`${name}: ${asset} 가 참조 자리(태그 속성·캐시 목록 원소)에서 ?v=${version.token} 를 달지 않았습니다 — 주석·다른 문자열의 같은 글자는 캐시를 갱신하지 못합니다`);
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
  const swVisible = visibleText("sw.js", sw);
  const cache = swVisible.match(SW_CACHE_RE);
  /* 캐시 이름은 **한 곳**에서만 만든다 — 두 번째 이름(장식·죽은 상수)이 있으면 어느 것이 실제
   * 캐시인지 검사기가 알 수 없고, 첫 번째만 맞춘 채 두 번째가 옛 번호로 남을 수 있다. */
  const cacheNames = [...swVisible.matchAll(SW_CACHE_ANY_RE)].map((match) => match[0]);
  if (!cache) {
    errors.push(`sw.js: CACHE_PREFIX + "v…" 캐시 이름을 찾지 못했습니다`);
  } else if (cache[1] !== String(version.sw)) {
    errors.push(`sw.js: 캐시 이름 v${cache[1]} — 기대 v${version.sw} (gc+${SW_OFFSET})`);
  } else if (cacheNames.length !== 1) {
    errors.push(`sw.js: CACHE_PREFIX + "v…" 가 ${cacheNames.length}곳입니다 — 캐시 이름은 1곳이어야 합니다`);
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
  /* Round 80 — `--step 2.5`·`--step -1`·`--step abc` 는 조용히 1 이 되거나(예전: `|| 1`)
   * 소수 gc 를 만들어 파생 단계에서 터졌다(스택 트레이스로 종료 2). 올리는 폭은 1 이상 정수만 받는다. */
  const width = Number(step);
  if (!Number.isInteger(width) || width < 1) {
    throw new Error(`--step 은 1 이상 정수여야 합니다: ${JSON.stringify(step)}`);
  }
  const next = current.gc + width;
  if (next > MAX_GC) throw new Error(`--step 이 너무 큽니다 — gc 는 ${MAX_GC} 를 넘을 수 없습니다: ${next}`);
  return { gc: next, stamp: todayStamp(now) };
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
    const step = stepIndex >= 0 ? argv[stepIndex + 1] : 1;
    let next;
    try {
      next = bumpRecord(record, { step });
    } catch (error) {
      console.error(error.message);
      return 2;
    }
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
      console.log(`이미 파생 값과 같습니다 — gc${plan.version.gc} / sw v${plan.version.sw} (${plan.version.token}), 11곳`);
      return 0;
    }
    await writeFiles(root, plan.files, plan.changed);
    console.log(`캐시 버전 11곳을 다시 썼습니다 — gc${plan.version.gc} / sw v${plan.version.sw} (${plan.version.token}), ${plan.changed.join(", ")}`);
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
