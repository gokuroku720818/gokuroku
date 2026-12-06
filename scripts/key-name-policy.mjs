#!/usr/bin/env node
/* 쌀먹 키 이름 표기 검문 — **계약이 정본**(Round 77~78).
 *
 * 계약 `key_name_policy` 는 "사람 눈에는 `updated_at` 으로 읽히지만 바이트가 다른 이름"을 판정하는
 * 재료(문자 검문 표 `char_checks`·ASCII 상한·구분자·반복 접기·붙여쓰기 비교·이유 문구)와 **답 표**
 * (`vectors`)를 담는다. 볼트 검사기(`tools/check_state_files.py`)와 백엔드(`office_ssalmeok.py`)는
 * 그 표에서 파생해 판정하고, 화면 저장소인 이 저장소도 같은 표로 **같은 답**을 내야 한다 — 한쪽만
 * 늘리면 `updated-at` 이 어느 화면에서는 시각 필드, 다른 화면에서는 모르는 키가 된다.
 *
 * Round 78 — 문자 분류를 코드 분기로 늘어놓지 않고 계약 `char_checks` 를 **순서대로** 도는 루프로
 * 읽는다(보이지 않는 문자 → 비-ASCII 공백 → 그 밖의 비-ASCII). 정규화는 문자열 `trim()` 을 쓰지
 * 않는다 — JS `trim()` 은 NBSP·전각 공백까지 지워, 끝에 그런 글자가 붙은 이름을 정상 이름으로
 * 오인한다(Python `str.strip()` 과 같은 함정). 공백은 분류가 맡고 정규화는 밑줄로 접는다.
 *
 * 사용:
 *   import { loadPolicy, createKeyNamePolicy } from "./key-name-policy.mjs";
 *   node scripts/key-name-policy.mjs --check   # 계약 vectors 를 전부 실행(불일치면 종료 1)
 *   node scripts/key-name-policy.mjs --json    # vectors 실행 결과
 *
 * 종료 코드: 0 = 전부 일치, 1 = 불일치, 2 = 계약을 읽지 못함.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, "..");
export const CONTRACT_REL = "contracts/ssalmeok.contract.json";

/** 계약 객체 → 표에 적힌 이름들(네 목록의 합집합). */
export function timeTableNames(contract) {
  const table = contract?.state_time_keys || {};
  const levels = table.levels || {};
  return new Set([
    ...(Array.isArray(table.explicit) ? table.explicit : []),
    ...(Array.isArray(levels.file) ? levels.file : []),
    ...(Array.isArray(levels.row) ? levels.row : []),
    ...(Array.isArray(table.not_update) ? table.not_update : [])
  ]);
}

const CAMEL = /(?<=[a-z0-9])([A-Z])/g;
const COMPACT = /[^a-z0-9]/g;

/** 키 이름 비교용 정규화 — camelCase·대문자·계약 구분자·반복 밑줄을 한 형태로. */
export function createKeyNamePolicy(contract) {
  const policy = contract?.key_name_policy;
  if (!policy || typeof policy !== "object") throw new Error("계약에 key_name_policy 가 없습니다");
  const reasons = policy.reasons || {};
  for (const name of ["invisible", "space", "non_ascii", "separator", "compacted"]) {
    if (typeof reasons[name] !== "string" || !reasons[name]) throw new Error(`key_name_policy.reasons.${name} 이 없습니다`);
  }
  const asciiMax = Number(policy.ascii_max_codepoint);
  const separators = Array.isArray(policy.separators) ? policy.separators.slice() : [];
  /* 문자 검문 — 계약 표를 순서대로. `u` 플래그로 코드포인트 단위로 읽는다. */
  const charChecks = (Array.isArray(policy.char_checks) ? policy.char_checks : [])
    .filter(item => item && typeof item.reason === "string" && typeof item.regex === "string")
    .map(item => ({ reason: item.reason, pattern: new RegExp(item.regex, "u") }));
  const spaceRule = charChecks.find(item => item.reason === "space") || null;
  const collapse = policy.collapse_repeats !== false;
  const compactMatch = policy.compact_match !== false;
  const table = contract?.state_time_keys || {};
  const explicit = new Set(Array.isArray(table.explicit) ? table.explicit : []);
  const suffixes = Array.isArray(table.suffixes) ? table.suffixes.slice() : [];
  const levels = table.levels || {};
  const fileKeys = new Set(Array.isArray(levels.file) ? levels.file : []);
  const notUpdate = new Set(Array.isArray(table.not_update) ? table.not_update : []);
  const names = timeTableNames(contract);
  const compactNames = new Set([...names].map(name => name.replace(COMPACT, "")));
  const compactKey = value => String(value).toLowerCase().replace(COMPACT, "");

  function stripSeparators(text) {
    let out = text;
    for (const separator of separators) out = out.split(separator).join("_");
    if (collapse) out = out.replace(/_{2,}/g, "_");
    return out.replace(/^_+|_+$/g, "");
  }

  function normalize(name) {
    /* `trim()` 하지 않는다 — 공백도 '같은 자리로 모으는' 대상이라 아래에서 밑줄로 접는다. */
    const text = String(name == null ? "" : name);
    if (!text) return "";
    const folded = spaceRule ? text.replace(spaceRule.pattern, "_") : text;
    return stripSeparators(folded.replace(CAMEL, "_$1").toLowerCase());
  }

  function cleanName(name, normalized) {
    const text = String(name == null ? "" : name);
    if (!text) return false;
    return text.replace(CAMEL, "_$1").toLowerCase() === normalized;
  }

  function isTimeField(name) {
    const text = normalize(name);
    if (!text) return false;
    if (explicit.has(text) || suffixes.some(suffix => text.endsWith(suffix))) return true;
    return compactMatch && compactNames.has(compactKey(text));
  }

  function disguiseReason(name) {
    const text = String(name == null ? "" : name);
    if (!text) return "";
    for (const rule of charChecks) {
      if (rule.pattern.test(text)) {
        const label = reasons[rule.reason];
        if (label) return label;
      }
    }
    for (const char of text) {
      if (char.codePointAt(0) > asciiMax) return reasons.non_ascii;
    }
    const normalized = normalize(text);
    if (names.has(normalized)) return cleanName(text, normalized) ? "" : reasons.separator;
    if (compactMatch && compactNames.has(compactKey(text))) return reasons.compacted;
    return "";
  }

  function isUpdateCandidate(name) {
    const text = normalize(name);
    if (!text || disguiseReason(name)) return false;
    return fileKeys.has(text) && !notUpdate.has(text);
  }

  return { reasons, normalize, isTimeField, disguiseReason, isUpdateCandidate, names };
}

/** 계약 파일을 읽어 정책 객체를 만든다. */
export function loadPolicy(path = join(REPO_ROOT, CONTRACT_REL)) {
  const contract = JSON.parse(readFileSync(path, "utf8"));
  return { contract, policy: createKeyNamePolicy(contract) };
}

/** 계약 `vectors` 를 전부 실행 — 불일치 목록을 돌려준다(빈 배열이면 같은 답). */
export function checkVectors(contract, policy = createKeyNamePolicy(contract)) {
  const vectors = Array.isArray(contract?.key_name_policy?.vectors) ? contract.key_name_policy.vectors : [];
  const mismatches = [];
  for (const vector of vectors) {
    const expectedTime = vector.time_field;
    const expectedReason = vector.reason == null ? "" : vector.reason;
    const actualTime = policy.isTimeField(vector.key);
    const actualReason = policy.disguiseReason(vector.key);
    if (actualTime !== expectedTime || actualReason !== expectedReason) {
      mismatches.push({ key: vector.key, expected: { time_field: expectedTime, reason: expectedReason },
                        actual: { time_field: actualTime, reason: actualReason } });
    }
  }
  return { total: vectors.length, mismatches };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  let loaded;
  try {
    loaded = loadPolicy();
  } catch (error) {
    console.error(`key-name-policy: 계약을 읽지 못했습니다 — ${error.message}`);
    process.exit(2);
  }
  const result = checkVectors(loaded.contract, loaded.policy);
  const output = { ok: result.mismatches.length === 0, version: Number(loaded.contract.version) || 0,
                   vectors: result.total, mismatches: result.mismatches };
  if (args.includes("--json") || args.includes("--check")) {
    console.log(JSON.stringify(output, null, 2));
  } else {
    console.log(`키 이름 표기 검문 — 계약 v${output.version} · vectors ${output.vectors} · 불일치 ${output.mismatches.length}`);
  }
  process.exit(output.ok ? 0 : 1);
}
