#!/usr/bin/env node
/* 쌀먹 계약(`contracts/ssalmeok.contract.json`)을 **저장소 하나로** 검증한다 (Round 49).
 *
 * 백엔드(pytest `check_contract_sync.py --self`)·옵시디언(pytest `test_round49_contract_ci.py`)과
 * 같은 규칙을 JS 로 옮긴 사본이다. 형제 체크아웃(다른 저장소)이 없는 GitHub CI 에서도
 * `node --test tests/*.test.mjs` 가 이 모듈을 불러 계약이 성립하는지 본다.
 *
 * 검사 층:
 *   1. 파일 바이트 지문(sha256)과 `fingerprint.value`(규칙 지문)를 다시 계산해 계약이 스스로를 검증한다.
 *   2. 추첨일 자리 표기 목록·화면 문구가 규약 모양인지 본다.
 *   3. 마감 엄격 규약(자리 표기 금지·정규식·연도 범위)이 실제 날짜/월을 받고 표기는 거부하는지 본다.
 *   4. 화면(`app.js`)의 `EV_DRAW_PLACEHOLDERS` 가 계약 목록과 같은지 본다 — 한쪽만 고치면 실패.
 *
 * 사용: node scripts/contract-selfcheck.mjs [--json]
 * 종료: 0 = 통과, 1 = 불일치, 2 = 파일을 읽지 못함.
 */
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { checkGenerated, parseModule, MODULE_REL } from "./gen-contract-module.mjs";
import { createKeyNamePolicy, checkVectors, timeTableNames } from "./key-name-policy.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, "..");
export const CONTRACT_REL = "contracts/ssalmeok.contract.json";
export const APP_REL = "app.js";
export const PLACEHOLDER_DISPLAY = "미공지";

/** 계약의 규칙 지문을 만드는 정규화 — 키 정렬·공백 없음·UTF-8 (파이썬 `json.dumps(sort_keys=True, separators=(",", ":"))` 과 같은 결과). */
export function canonicalJson(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value && typeof value === "object") {
    const keys = Object.keys(value).sort();
    return "{" + keys.map(key => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}

export function coreDigest(contract) {
  const keys = contract?.fingerprint?.core_keys;
  if (!Array.isArray(keys) || !keys.length) throw new Error("fingerprint.core_keys 가 없습니다");
  const core = {};
  for (const key of keys) {
    if (!(key in contract)) throw new Error(`계약에 ${key} 가 없습니다`);
    core[key] = contract[key];
  }
  return createHash("sha256").update(Buffer.from(canonicalJson(core), "utf8")).digest("hex");
}

export function fileDigest(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

/** `app.js` 의 추첨일 표기 목록 — 화면이 실제로 쓰는 값(주석 처리된 예시는 무시). */
export function readAppPlaceholders(source) {
  const match = String(source || "").match(/var\s+EV_DRAW_PLACEHOLDERS\s*=\s*\[([^\]]*)\]/);
  if (!match) return null;
  const out = [];
  for (const item of match[1].split(",")) {
    const text = item.trim();
    if (!text) continue;
    const quoted = text.match(/^"((?:[^"\\]|\\.)*)"$/) || text.match(/^'((?:[^'\\]|\\.)*)'$/);
    if (!quoted) return null;
    out.push(quoted[1].replace(/\\(["'\\])/g, "$1"));
  }
  return out;
}

/** `app.js` 의 수익 내역 한 줄 상한 — 화면이 실제로 쓰는 값(Round 51). */
export function readAppIncomeDetailMax(source) {
  const match = String(source || "").match(/var\s+SSAL_INCOME_DETAIL_MAX\s*=\s*(\d+)\s*;/);
  return match ? Number.parseInt(match[1], 10) : null;
}

/** `app.js` 의 숫자 상수 하나 — `var 이름 = 123;` (Round 54, 쿠팡 파트너스 기준액·채널 한도). */
export function readAppNumberConst(source, name) {
  const escaped = String(name || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = String(source || "").match(new RegExp("var\\s+" + escaped + "\\s*=\\s*(\\d+)\\s*;"));
  return match ? Number.parseInt(match[1], 10) : null;
}

/** `app.js` 의 자동화 숫자 상한 — 화면이 실제로 쓰는 값(Round 60).
 *  `var AUTO_METRIC_MAX = { attempts: 1000, budget_skips: 1000, elapsed_seconds: 86400 };`
 *  를 숫자 객체로 읽는다. 모양이 낯설면 null — 계약과 맞출 수 없으므로 검사가 실패한다. */
export function readAppMetricMax(source) {
  const match = String(source || "").match(/var\s+AUTO_METRIC_MAX\s*=\s*\{([^}]*)\}/);
  if (!match) return null;
  const out = {};
  for (const part of match[1].split(",")) {
    if (!part.trim()) continue;
    const pair = part.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(\d+(?:\.\d+)?)\s*$/);
    if (!pair) return null;
    out[pair[1]] = Number(pair[2]);
  }
  return out;
}

/** `app.js` 의 `[["키","값"], …]` 쌍 배열 하나 — 이름을 주면 그 상수(Round 61~62). */
export function readAppPairs(source, name = "AUTO_METRIC_LABELS") {
  const escaped = String(name || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = String(source || "").match(new RegExp("var\\s+" + escaped + "\\s*=\\s*\\[([\\s\\S]*?)\\];"));
  if (!match) return null;
  const out = [];
  const pairRe = /\[\s*"((?:[^"\\]|\\.)*)"\s*,\s*"((?:[^"\\]|\\.)*)"\s*\]/g;
  let pair;
  while ((pair = pairRe.exec(match[1])) !== null) out.push([pair[1].replace(/\\(["'\\])/g, "$1"), pair[2].replace(/\\(["'\\])/g, "$1")]);
  return out.length ? out : null;
}

/** `app.js` 의 자동화 숫자 라벨 — `[["attempts","시도"], …]` (Round 61).
 *  화면 문구(단위 이름)도 계약 `automation_metrics.labels` 가 정본이다. 모양이 낯설면 null. */
export function readAppMetricLabels(source) {
  return readAppPairs(source, "AUTO_METRIC_LABELS");
}

/** `app.js` 의 문자열 배열 상수 — `var 이름 = ["a", "b"];` (Round 61, `AUTO_METRIC_SUFFIX`). */
export function readAppStringArray(source, name) {
  const escaped = String(name || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = String(source || "").match(new RegExp("var\\s+" + escaped + "\\s*=\\s*\\[([\\s\\S]*?)\\];"));
  if (!match) return null;
  const out = [];
  const itemRe = /"((?:[^"\\]|\\.)*)"/g;
  let item;
  while ((item = itemRe.exec(match[1])) !== null) out.push(item[1]);
  return out;
}


/** 계약 `office_health.alerts` → 생성 모듈이 담는 모양(정책 키만, 순서 고정). */
export function healthAlertsPayload(alerts = {}) {
  return {
    notify_states: Array.isArray(alerts.notify_states) ? alerts.notify_states.slice() : [],
    recover_states: Array.isArray(alerts.recover_states) ? alerts.recover_states.slice() : [],
    quiet_states: Array.isArray(alerts.quiet_states) ? alerts.quiet_states.slice() : [],
    history_max: Number(alerts.history_max) || 0,
    error_history_max: Number(alerts.error_history_max) || 0,
  };
}

/** 계약 `office_health.server_at` → 생성 모듈이 담는 모양(채택 범위·모양, 순서 고정) — Round 66~67. */
export function healthServerAtPayload(serverAt = {}) {
  return {
    field: String(serverAt.field || ""),
    format: String(serverAt.format || ""),
    pattern: String(serverAt.pattern || ""),
    past_seconds: Number(serverAt.past_seconds) || 0,
    future_seconds: Number(serverAt.future_seconds) || 0,
  };
}

/** 계약 `office_health.client_errors.kinds` → 생성 모듈이 담는 모양(어휘 목록) — Round 67. */
export function healthClientErrorsPayload(clientErrors = {}) {
  return Array.isArray(clientErrors.kinds) ? clientErrors.kinds.slice() : [];
}

/** `app.js` 문구 표 `HEALTH_TEXT.error` 의 **값**을 읽는다 — 키는 계약 어휘와, 값은 화면 문구로
 *  성립하는지 대조하려고(Round 68). 키(shape·network·http)는 계약의 몫이고 history·text 문구는
 *  화면의 몫이지만, 비어 있거나 공백뿐인 문구·제어문자·태그 조각이면 설정 화면에 빈 줄이나 깨진
 *  표시가 생긴다. 모양이 낯설면 null. */
export function readHealthTextError(source) {
  const text = String(source || "");
  const table = text.match(/var\s+HEALTH_TEXT\s*=\s*\{/);
  if (!table) return null;
  const err = text.indexOf("error: {", table.index);
  if (err < 0) return null;
  const open = text.indexOf("{", err);
  let depth = 0;
  let end = -1;
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === "{") depth += 1;
    else if (text[index] === "}") {
      depth -= 1;
      if (depth === 0) { end = index; break; }
    }
  }
  if (end < 0) return null;
  /* 소스의 이스케이프를 실제 값으로 되돌린다 — `"\u0007"` 처럼 **적어 둔** 제어문자도
     화면에서는 제어문자다. 이 처리가 없으면 검사가 눈으로만 통과한다. */
  const unescapeText = (raw) => String(raw).replace(/\\(?:u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|(["'\\\/])|n|r|t)/g, (whole, u4, x2, quote) => {
    if (u4) return String.fromCharCode(Number.parseInt(u4, 16));
    if (x2) return String.fromCharCode(Number.parseInt(x2, 16));
    if (quote) return quote;
    return whole[1] === "n" ? "\n" : whole[1] === "r" ? "\r" : "\t";
  });
  const body = text.slice(open + 1, end);
  const out = {};
  const blockRe = /([A-Za-z_][A-Za-z0-9_]*)\s*:\s*\{([^{}]*)\}/g;
  let block;
  while ((block = blockRe.exec(body)) !== null) {
    const fields = {};
    for (const field of ["history", "text"]) {
      const found = new RegExp(field + '\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"').exec(block[2]);
      if (found) fields[field] = unescapeText(found[1]);
    }
    out[block[1]] = fields;
  }
  return Object.keys(out).length ? out : null;
}

/** 문구 표의 **키**만 — Round 67 테스트와 호환되는 이름. */
export function readHealthTextErrorKeys(source) {
  const table = readHealthTextError(source);
  return table ? Object.keys(table) : null;
}

/** `app.js` 가 생성 모듈 상수를 실제로 읽는가 — 이름과 읽기 모양을 함께 본다(Round 63). */
function requireGeneratedUse(source, problems, entries) {
  for (const [name, pattern] of entries) {
    if (!pattern.test(source)) {
      problems.push(`app.js ${name} 가 생성 모듈(contract-generated.js)을 읽지 않습니다 — 손 사본 대신 계약 생성 값을 쓰세요`);
    }
  }
}


/* 함수 하나의 본문 — `function 이름(` 부터 짝이 맞는 `}` 까지. 없으면 빈 문자열. */
function functionBody(source, name) {
  const start = String(source || "").indexOf("function " + name + "(");
  if (start < 0) return "";
  const open = source.indexOf("{", start);
  if (open < 0) return "";
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    else if (source[index] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  return "";
}

export function selfCheck({ repo = REPO_ROOT, contract, appSource } = {}) {
  const problems = [];
  const path = join(repo, CONTRACT_REL);
  const info = { path, exists: existsSync(path) };
  if (!contract) {
    if (!info.exists) {
      return { ok: false, problems: [`계약 사본이 없습니다: ${path}`], contract: info };
    }
    try {
      contract = JSON.parse(readFileSync(path, "utf8"));
    } catch (error) {
      return { ok: false, problems: [`계약 JSON 을 읽지 못했습니다: ${error.message}`], contract: info };
    }
  }
  info.sha256 = fileDigest(path);

  let core = null;
  try {
    core = coreDigest(contract);
  } catch (error) {
    problems.push(`규칙 지문을 계산할 수 없습니다: ${error.message}`);
  }
  info.core_sha256 = core;
  info.fingerprint_value = contract?.fingerprint?.value;
  if (contract?.fingerprint?.algo !== "sha256") problems.push("fingerprint.algo 가 sha256 이 아닙니다");
  if (core && contract?.fingerprint?.value !== core) {
    problems.push("fingerprint.value 가 규칙 본문과 다릅니다 — 계약을 손으로 고쳤는지 확인하세요");
  }

  const placeholders = contract?.draw_date?.allowed_placeholders;
  info.draw_date_placeholders = placeholders;
  if (!Array.isArray(placeholders) || !placeholders.length) {
    problems.push("draw_date.allowed_placeholders 가 비어 있거나 목록이 아닙니다");
  } else {
    for (const item of placeholders) {
      if (typeof item !== "string" || !item || item !== item.trim() || item.length > 4) {
        problems.push(`추첨일 자리 표기가 규칙에 맞지 않습니다: ${JSON.stringify(item)}`);
      }
    }
    if (new Set(placeholders).size !== placeholders.length) {
      problems.push("draw_date.allowed_placeholders 에 중복이 있습니다");
    }
    if (!placeholders.includes(contract?.draw_date?.placeholder_display)) {
      problems.push("draw_date.placeholder_display 가 허용 표기 목록에 없습니다");
    }
    if (contract?.draw_date?.placeholder_display !== PLACEHOLDER_DISPLAY) {
      problems.push(`draw_date.placeholder_display 는 ${PLACEHOLDER_DISPLAY} 이어야 합니다`);
    }
  }

  const deadline = contract?.deadline || {};
  info.deadline_strict = deadline.strict;
  if (deadline.strict !== true || deadline.allow_placeholders !== false) {
    problems.push("deadline 은 strict=true·allow_placeholders=false 여야 합니다");
  }
  let matcher = null;
  try {
    matcher = deadline.regex ? new RegExp(deadline.regex) : null;
  } catch (error) {
    problems.push(`deadline.regex 가 정규식이 아닙니다: ${error.message}`);
  }
  if (!matcher) {
    problems.push("deadline.regex 가 없습니다");
  } else {
    const [low, high] = Array.isArray(deadline.year_range) ? deadline.year_range : [1900, 2100];
    if (low !== 1900 || high !== 2100) problems.push(`deadline.year_range 는 1900~2100 이어야 합니다: ${low}~${high}`);
    for (const good of ["2026-12-13", "2027-01", "1900-01-01", "2100-12-31"]) {
      if (!matcher.test(good)) problems.push(`deadline.regex 가 정상 날짜를 거부합니다: ${good}`);
    }
    for (const bad of ["미공지", "미정", "없음", "-", "—", "–", "2026-13-01", "2026-00-10", "2026-12-32"]) {
      if (matcher.test(bad)) problems.push(`deadline.regex 가 받으면 안 되는 값을 받습니다: ${bad}`);
    }
    if (Array.isArray(placeholders)) {
      const overlap = placeholders.filter(item => matcher.test(item));
      if (overlap.length) problems.push(`마감 정규식이 추첨일 자리 표기를 받습니다: ${overlap.join(", ")}`);
    }
  }

  if (!Array.isArray(contract?.summary_keys) || !contract.summary_keys.length) problems.push("summary_keys 가 비었습니다");
  if (!Number.isInteger(contract?.amount_max)) problems.push("amount_max 가 정수가 아닙니다");

  // 화면 정합 — 같은 저장소의 app.js 가 계약 목록을 그대로 쓰는가.
  if (appSource === undefined) {
    const appPath = join(repo, APP_REL);
    if (existsSync(appPath)) appSource = readFileSync(appPath, "utf8");
  }
  const screen = appSource == null ? null : readAppPlaceholders(appSource);
  info.app_placeholders = screen;
  // 수익 내역 한 줄 상한 — 화면(`SSAL_INCOME_DETAIL_MAX`)과 계약 `text_limits.daily_income.detail`
  // 이 같은가(Round 51). 백엔드는 계약 값으로 자르므로, 화면만 작게 자르면 긴 메모가 조용히 사라진다.
  // (다른 상한 — 목록 개수·금액 — 은 화면 표시 개수가 계약 상한보다 작을 수 있어 대조하지 않는다.)
  const detailMax = contract?.text_limits?.daily_income?.detail;
  const appDetailMax = appSource == null ? null : readAppIncomeDetailMax(appSource);
  info.detail_limit = detailMax;
  info.app_detail_limit = appDetailMax;
  if (Number.isInteger(detailMax) && detailMax > 0) {
    if (!Number.isInteger(appDetailMax)) {
      problems.push("app.js 에서 SSAL_INCOME_DETAIL_MAX 를 찾지 못했습니다 — 화면 상한을 계약과 대조할 수 없습니다");
    } else if (appDetailMax !== detailMax) {
      problems.push(`app.js SSAL_INCOME_DETAIL_MAX(${appDetailMax}) 가 계약 text_limits.daily_income.detail(${detailMax}) 과 다릅니다`);
    }
  }
  // 쿠팡 파트너스 기준액·채널 한도 — 계약 `coupang_partners` 가 정본이고, 화면은 그 값이 없을 때
  // 기본값으로 진행률을 그린다. 두 숫자가 갈리면 서버가 보내는 값과 화면 폴백이 다른 진행률을 만든다.
  const coupang = contract?.coupang_partners || {};
  const cpTarget = coupang.approval_target;
  const cpChannels = coupang.channels_max;
  const appTarget = appSource == null ? null : readAppNumberConst(appSource, "SSAL_CP_TARGET_DEFAULT");
  const appChannels = appSource == null ? null : readAppNumberConst(appSource, "SSAL_CP_CHANNELS_MAX");
  info.coupang_target = cpTarget;
  info.app_coupang_target = appTarget;
  info.coupang_channels_max = cpChannels;
  info.app_coupang_channels_max = appChannels;
  for (const [label, contractValue, appValue] of [
    ["SSAL_CP_TARGET_DEFAULT", cpTarget, appTarget],
    ["SSAL_CP_CHANNELS_MAX", cpChannels, appChannels],
  ]) {
    if (!Number.isInteger(contractValue) || contractValue <= 0) {
      problems.push(`계약 coupang_partners 에 ${label} 기준 값이 없습니다`);
      continue;
    }
    if (!Number.isInteger(appValue)) {
      problems.push(`app.js 에서 ${label} 를 찾지 못했습니다 — 쿠팡 파트너스 값을 계약과 대조할 수 없습니다`);
    } else if (appValue !== contractValue) {
      problems.push(`app.js ${label}(${appValue}) 가 계약 coupang_partners(${contractValue}) 와 다릅니다`);
    }
  }
  if (Array.isArray(placeholders) && screen) {
    if (screen.length !== placeholders.length || screen.some((item, i) => item !== placeholders[i])) {
      problems.push(`app.js EV_DRAW_PLACEHOLDERS 가 계약과 다릅니다: ${JSON.stringify(screen)}`);
    }
  } else if (Array.isArray(placeholders) && !screen) {
    problems.push("app.js 에서 EV_DRAW_PLACEHOLDERS 를 찾지 못했습니다");
  }

  // 자동화 숫자 상한 — 계약 `automation_metrics` 가 정본이고, 화면(`AUTO_METRIC_MAX`)이 같은 값을 쓴다(Round 60).
  // 네 곳(화면·백엔드·스냅샷·볼트 검사기)이 같은 상한을 각자 적어 두었으므로, 여기서 한 번 더 맞춘다.
  const metrics = contract?.automation_metrics || {};
  const metricKeys = Array.isArray(metrics.keys) ? metrics.keys : [];
  const metricLimits = metrics.limits || {};
  info.automation_metric_limits = metricLimits;
  if (metrics.field !== "last_metrics") problems.push("automation_metrics.field 는 'last_metrics' 여야 합니다");
  if (!metricKeys.length || new Set(metricKeys).size !== metricKeys.length) {
    problems.push("automation_metrics.keys 가 비었거나 중복입니다");
  }
  for (const key of metricKeys) {
    const limit = metricLimits[key];
    if (typeof limit !== "number" || !Number.isFinite(limit) || limit <= 0) {
      problems.push(`automation_metrics.limits.${key} 가 0 보다 큰 숫자가 아닙니다: ${JSON.stringify(limit)}`);
    }
  }
  if (Object.keys(metricLimits).length !== metricKeys.length) {
    problems.push("automation_metrics.limits 키가 keys 와 다릅니다");
  }
  if (!Array.isArray(metrics.integer_keys) || metrics.integer_keys.some(key => !metricKeys.includes(key))) {
    problems.push("automation_metrics.integer_keys 가 keys 의 부분집합이 아닙니다");
  }
  if (!Number.isInteger(metrics.decimals) || metrics.decimals < 0 || metrics.decimals > 3) {
    problems.push(`automation_metrics.decimals 는 0~3 정수여야 합니다: ${JSON.stringify(metrics.decimals)}`);
  }
  /* 라벨 표 — 화면 문구도 계약이 정본이다(Round 61). `labels` 는 키마다 정확히 하나,
     `suffix_keys` 는 값 뒤에 붙는 키(초)다. 화면 상수와 한쪽만 고치면 여기서 잡는다. */
  const metricLabels = metrics.labels || {};
  const suffixKeys = metrics.suffix_keys || [];
  info.automation_metric_labels = metricLabels;
  info.automation_metric_suffix_keys = suffixKeys;
  if (!metricLabels || typeof metricLabels !== "object" || Array.isArray(metricLabels)) {
    problems.push("automation_metrics.labels 가 객체가 아닙니다");
  } else {
    if (JSON.stringify(Object.keys(metricLabels).sort()) !== JSON.stringify([...metricKeys].sort())) {
      problems.push(`automation_metrics.labels 키가 keys 와 다릅니다: ${Object.keys(metricLabels).join(", ")}`);
    }
    for (const key of metricKeys) {
      const label = metricLabels[key];
      if (typeof label !== "string" || !label || label !== label.trim() || label.length > 8) {
        problems.push(`automation_metrics.labels.${key} 가 1~8자 문자열이 아닙니다: ${JSON.stringify(label)}`);
      } else if (/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\ufeff<>]/.test(label)) {
        /* 화면 문구가 되는 값 — 제어문자·방향 제어·태그 조각이 섞이면 표시가 흔들리거나 인라인 시
           스크립트 경계를 흔든다. 생성기가 이스케이프하지만, 계약 자체를 검문한다(Round 64). */
        problems.push(`automation_metrics.labels.${key} 에 제어문자·태그 조각이 있습니다: ${JSON.stringify(label)}`);
      }
    }
  }
  if (!Array.isArray(suffixKeys) || suffixKeys.some(key => !metricKeys.includes(key)) || new Set(suffixKeys).size !== suffixKeys.length) {
    problems.push(`automation_metrics.suffix_keys 가 keys 의 중복 없는 부분집합이 아닙니다: ${JSON.stringify(suffixKeys)}`);
  }
  /* 화면 상수는 이제 **생성 모듈**이 정본이다(Round 63). 생성 파일이 계약과 같은지 보고,
     app.js 가 그 모듈만 읽는지(손 사본이 남았는지) 확인한다. */
  const generated = checkGenerated(repo);
  info.generated_module = { rel: MODULE_REL, ok: generated.ok, problems: generated.problems };
  for (const problem of generated.problems) problems.push(problem);
  const payload = generated.payload || {};
  info.app_automation_metric_labels = payload.auto_metric_labels || null;
  info.app_automation_metric_suffix_keys = payload.auto_metric_suffix || null;
  if (generated.ok && payload) {
    if (JSON.stringify(payload.auto_metric_keys) !== JSON.stringify(metricKeys)) {
      problems.push(`생성 모듈 auto_metric_keys 가 계약 keys 와 다릅니다: ${JSON.stringify(payload.auto_metric_keys)}`);
    }
    if (JSON.stringify(payload.auto_metric_labels) !== JSON.stringify(metricKeys.map(key => [key, metricLabels[key]]))) {
      problems.push(`생성 모듈 auto_metric_labels 가 계약 labels 와 다릅니다: ${JSON.stringify(payload.auto_metric_labels)}`);
    }
    if (JSON.stringify(payload.auto_metric_max) !== JSON.stringify(Object.fromEntries(metricKeys.map(key => [key, metricLimits[key]])))) {
      problems.push(`생성 모듈 auto_metric_max 가 계약 limits 와 다릅니다: ${JSON.stringify(payload.auto_metric_max)}`);
    }
    if (JSON.stringify(payload.auto_metric_suffix) !== JSON.stringify(suffixKeys)) {
      problems.push(`생성 모듈 auto_metric_suffix 가 계약 suffix_keys 와 다릅니다: ${JSON.stringify(payload.auto_metric_suffix)}`);
    }
  }
  if (appSource != null) {
    requireGeneratedUse(appSource, problems, [
      ["AUTO_METRIC_LABELS", /var\s+AUTO_METRIC_LABELS\s*=\s*contractList\(\s*"auto_metric_labels"\s*\)/],
      ["AUTO_METRIC_MAX", /var\s+AUTO_METRIC_MAX\s*=\s*\(SSAL_CONTRACT\.auto_metric_max/],
      ["AUTO_METRIC_SUFFIX", /var\s+AUTO_METRIC_SUFFIX\s*=\s*contractList\(\s*"auto_metric_suffix"\s*\)/],
    ]);
    if (/var\s+AUTO_METRIC_(?:MAX|LABELS|SUFFIX)\s*=\s*(?:\{|\[)/.test(appSource)) {
      problems.push("app.js 에 자동화 숫자 상수의 손 사본이 남아 있습니다 — 생성 모듈(contract-generated.js)만 읽어야 합니다");
    }
  }
  /* 시각 표기 규칙(instant) — 볼트 검사기·스냅샷·백엔드와 같은 표인가(Round 62).
     계약의 느슨한 예시가 정규 예시로 보정되는지를 저장소 하나에서 확인한다(형제 없이도 성립). */
  const instant = contract?.instant || {};
  info.instant = instant;
  /* Round 70 — 오프셋 상한을 840 이라는 숫자로 못 박지 않는다. 값은 계약이 정본이고, 검사기는
     (가) 범위(0~1439분)와 (나) `office_health.server_at.pattern` 과 **같은 상한**인지를 본다.
     840 을 손으로 적어 두면 계약을 정당한 다른 상한(예: 780분 = ±13:00)으로 바꿀 때 검사기가
     먼저 멈춘다 — 계약이 정본이라는 원칙과 어긋난다. */
  const offsetMax = instant.offset_max_minutes;
  info.instant_offset_max_minutes = offsetMax;
  const offsetMaxOk = Number.isInteger(offsetMax) && offsetMax >= 0 && offsetMax <= 23 * 60 + 59;
  if (!offsetMaxOk) {
    problems.push(`instant.offset_max_minutes 는 0~1439 정수(분)여야 합니다: ${JSON.stringify(offsetMax)}`);
  }
  const serverAtPattern = contract?.office_health?.server_at?.pattern;
  if (offsetMaxOk && typeof serverAtPattern === "string" && serverAtPattern) {
    let boundaryRe = null;
    try {
      boundaryRe = new RegExp(serverAtPattern);
    } catch {
      boundaryRe = null;
    }
    if (boundaryRe) {
      const pad2 = (n) => String(n).padStart(2, "0");
      const edgeHours = Math.floor(offsetMax / 60);
      const edgeMinutes = offsetMax % 60;
      const edge = `2026-12-06T13:43:18+${pad2(edgeHours)}:${pad2(edgeMinutes)}`;
      if (!boundaryRe.test(edge)) {
        problems.push(`instant.offset_max_minutes(${offsetMax}) 가 server_at.pattern 의 상한과 다릅니다 — 경계 ${edge} 를 거부합니다`);
      }
      const over = offsetMax + 1;
      if (over <= 23 * 60 + 59) {
        const probe = `2026-12-06T13:43:18+${pad2(Math.floor(over / 60))}:${pad2(over % 60)}`;
        if (boundaryRe.test(probe)) {
          problems.push(`instant.offset_max_minutes(${offsetMax}) 보다 큰 오프셋을 server_at.pattern 이 받습니다 — ${probe}`);
        }
      }
    }
  }
  /* Round 70 — 네 파서가 같은 답을 내는지 대조하는 골든 표(`instant.golden_cases`). 백엔드·볼트
     검사기는 같은 표를 자기 계약 사본에서 읽어 테스트한다. 여기서는 표의 모양과 경계 행이
     실제 상한값과 맞는지만 본다. */
  const golden = instant.golden_cases;
  info.instant_golden_cases = Array.isArray(golden) ? golden.length : null;
  if (!Array.isArray(golden) || golden.length < 9) {
    problems.push(`instant.golden_cases 가 9개 이상의 목록이 아닙니다: ${JSON.stringify(golden)}`);
  } else {
    const seenInputs = new Set();
    golden.forEach((row, index) => {
      const label = `instant.golden_cases[${index}]`;
      if (!row || typeof row !== "object" || Array.isArray(row)) {
        problems.push(`${label} 가 객체가 아닙니다`);
        return;
      }
      if (typeof row.input !== "string" || !row.input.trim()) problems.push(`${label}.input 이 비었습니다`);
      else if (seenInputs.has(row.input)) problems.push(`${label}.input 이 중복입니다: ${JSON.stringify(row.input)}`);
      else seenInputs.add(row.input);
      if (typeof row.valid !== "boolean") {
        problems.push(`${label}.valid 가 true/false 가 아닙니다: ${JSON.stringify(row.valid)}`);
        return;
      }
      /* Round 71 — `due` 는 마감/발표일 칸에 들어갈 **한국 날짜**의 기대값이다. 유효한 입력이면
         `kst` 의 날짜(연도 1900~2100 안일 때), 거부이거나 범위 밖이면 빈 문자열이어야 한다.
         화면(`evDueDate`)·검사기(`_valid_date`)·백엔드(`_safe_date_text(month)`)가 이 값과 같은지
         각 저장소의 테스트가 대조한다. */
      if (typeof row.due !== "string") {
        problems.push(`${label}.due 가 없습니다 — 마감 날짜 기대값이 필요합니다`);
      } else if (row.due) {
        if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(row.due)) {
          problems.push(`${label}.due 가 YYYY-MM-DD 가 아닙니다: ${JSON.stringify(row.due)}`);
        } else if (!row.valid) {
          problems.push(`${label} 는 거부인데 due 가 있습니다: ${JSON.stringify(row.due)}`);
        } else if (typeof row.kst === "string") {
          const year = Number(row.due.slice(0, 4));
          const expected = year >= 1900 && year <= 2100 && row.kst.slice(0, 10) === row.due;
          if (!expected) problems.push(`${label}.due(${row.due}) 가 kst(${row.kst}) 의 날짜와 다릅니다`);
        }
      } else if (row.valid && typeof row.kst === "string") {
        const year = Number(row.kst.slice(0, 4));
        if (year >= 1900 && year <= 2100) {
          problems.push(`${label}.due 가 비었는데 kst(${row.kst}) 의 연도가 마감 범위(1900~2100) 안입니다`);
        }
      }
      if (row.valid) {
        if (typeof row.kst !== "string") problems.push(`${label} 는 유효한데 kst 가 없습니다`);
        else if (!/[+]09:00$/.test(row.kst)) problems.push(`${label}.kst 는 KST(+09:00) 표기여야 합니다: ${JSON.stringify(row.kst)}`);
        else if (Number.isNaN(Date.parse(row.kst))) problems.push(`${label}.kst 가 ISO 8601 이 아닙니다: ${JSON.stringify(row.kst)}`);
      } else if (Object.prototype.hasOwnProperty.call(row, "kst")) {
        problems.push(`${label} 는 거부인데 kst 가 있습니다: ${JSON.stringify(row.kst)}`);
      }
    });
    if (offsetMaxOk) {
      const edgeOffset = `+${String(Math.floor(offsetMax / 60)).padStart(2, "0")}:${String(offsetMax % 60).padStart(2, "0")}`;
      if (!golden.some((row) => row && typeof row.input === "string" && row.input.endsWith(edgeOffset) && row.valid === true)) {
        problems.push(`instant.golden_cases 에 상한 경계(${edgeOffset}) 유효 행이 없습니다`);
      }
      const over = offsetMax + 1;
      if (over <= 23 * 60 + 59) {
        const overOffset = `+${String(Math.floor(over / 60)).padStart(2, "0")}:${String(over % 60).padStart(2, "0")}`;
        if (!golden.some((row) => row && typeof row.input === "string" && row.input.endsWith(overOffset) && row.valid === false)) {
          problems.push(`instant.golden_cases 에 상한 +1분(${overOffset}) 거부 행이 없습니다`);
        }
      }
    }
  }
  const instantRules = {
    hour_pattern: typeof instant.hour_pattern === "string" ? instant.hour_pattern : null,
    minute_pattern: typeof instant.minute_pattern === "string" ? instant.minute_pattern : null,
    hour_max: instant.hour_max,
    hour_digits: instant.hour_digits,
    pad_hour: instant.pad_hour,
  };
  for (const [key, value] of Object.entries(instantRules)) {
    if (value == null) problems.push(`instant.${key} 가 없습니다`);
  }
  let hourRe = null;
  let minuteRe = null;
  try {
    hourRe = instantRules.hour_pattern ? new RegExp("^" + instantRules.hour_pattern + "$") : null;
    minuteRe = instantRules.minute_pattern ? new RegExp("^" + instantRules.minute_pattern + "$") : null;
  } catch (error) {
    problems.push(`instant 패턴이 정규식이 아닙니다: ${error.message}`);
  }
  if (hourRe) {
    for (const good of ["0", "8", "12", "23"]) if (!hourRe.test(good)) problems.push(`instant.hour_pattern 이 정상 시를 거부합니다: ${good}`);
    for (const wrong of ["123", "8:00", "", "08x", " 8"]) if (hourRe.test(wrong)) problems.push(`instant.hour_pattern 이 받으면 안 되는 모양을 받습니다: ${JSON.stringify(wrong)}`);
  }
  if (minuteRe) {
    for (const good of ["00", "26", "59"]) if (!minuteRe.test(good)) problems.push(`instant.minute_pattern 이 정상 분을 거부합니다: ${good}`);
    for (const wrong of ["60", "6", "5", ""]) if (minuteRe.test(wrong)) problems.push(`instant.minute_pattern 이 받으면 안 되는 값을 받습니다: ${JSON.stringify(wrong)}`);
  }
  if (instantRules.hour_max !== 23) problems.push(`instant.hour_max 는 23 이어야 합니다: ${JSON.stringify(instantRules.hour_max)}`);
  if (instantRules.hour_digits !== 2) problems.push(`instant.hour_digits 는 2 여야 합니다: ${JSON.stringify(instantRules.hour_digits)}`);
  if (instantRules.pad_hour !== true) problems.push(`instant.pad_hour 는 true 여야 합니다: ${JSON.stringify(instantRules.pad_hour)}`);
  if (hourRe && minuteRe) {
    const looseRe = new RegExp(
      "^([0-9]{4}-[0-9]{2}-[0-9]{2})[ T](" + instantRules.hour_pattern + "):(" +
        instantRules.minute_pattern + ")(?::([0-5][0-9]))?$"
    );
    const pad = (text) => {
      const found = looseRe.exec(String(text == null ? "" : text));
      if (!found) return "";
      const hour = Number(found[2]);
      if (!Number.isInteger(instantRules.hour_max) || hour > instantRules.hour_max) return "";
      const width = instantRules.pad_hour === true ? instantRules.hour_digits : found[2].length;
      return found[1] + " " + String(hour).padStart(width, "0") + ":" + found[3] + (found[4] ? ":" + found[4] : "");
    };
    const loose = instant.loose_example;
    const canonical = instant.canonical_example;
    info.instant_loose_example = loose;
    info.instant_canonical_example = canonical;
    if (typeof loose !== "string" || typeof canonical !== "string") {
      problems.push("instant.loose_example·canonical_example 이 문자열이 아닙니다");
    } else {
      const padded = pad(loose);
      if (!padded) problems.push(`instant.loose_example 을 시 규칙으로 읽지 못합니다: ${JSON.stringify(loose)}`);
      else if (padded !== canonical) problems.push(`instant 보정 결과가 다릅니다: ${JSON.stringify(loose)} → ${JSON.stringify(padded)} (계약 ${JSON.stringify(canonical)})`);
      if (!looseRe.test(canonical)) problems.push(`instant.canonical_example 이 시 규칙으로 읽히지 않습니다: ${JSON.stringify(canonical)}`);
      for (const wrong of ["2026-12-06 24:26:00", "2026-12-06 8:60:00", "2026-12-06 8:26:00+09:00"]) {
        if (pad(wrong)) problems.push(`instant 규칙이 받으면 안 되는 시각을 보정합니다: ${JSON.stringify(wrong)}`);
      }
    }
  }

  /* 배포 상태 어휘(office_health) — `/health` 필드·상태·사유 코드가 화면 상수와 한 벌인가(Round 62). */
  const health = contract?.office_health || {};
  const healthStates = Array.isArray(health.states) ? health.states : [];
  const healthReasons = health.reasons && typeof health.reasons === "object" ? health.reasons : {};
  info.office_health_states = healthStates;
  info.office_health_reasons = healthReasons;
  if (health.field !== "office_health_state") problems.push(`office_health.field 는 'office_health_state' 여야 합니다: ${JSON.stringify(health.field)}`);
  if (health.reason_field !== "office_health_reason") problems.push(`office_health.reason_field 는 'office_health_reason' 여야 합니다: ${JSON.stringify(health.reason_field)}`);
  const codeRe = /^[a-z][a-z0-9_]{0,31}$/;
  if (!healthStates.length || new Set(healthStates).size !== healthStates.length) {
    problems.push("office_health.states 가 비었거나 중복입니다");
  }
  for (const state of healthStates) {
    if (typeof state !== "string" || !codeRe.test(state)) problems.push(`office_health.states 항목이 코드 모양이 아닙니다: ${JSON.stringify(state)}`);
  }
  if (!healthStates.includes("ok")) problems.push("office_health.states 에 'ok' 가 없습니다");
  if (JSON.stringify(Object.keys(healthReasons).sort()) !== JSON.stringify([...healthStates].sort())) {
    problems.push(`office_health.reasons 키가 states 와 다릅니다: ${Object.keys(healthReasons).join(", ")}`);
  }
  const seenCodes = new Map();
  for (const [state, codes] of Object.entries(healthReasons)) {
    if (!Array.isArray(codes) || !codes.length) {
      problems.push(`office_health.reasons.${state} 가 비었거나 목록이 아닙니다`);
      continue;
    }
    for (const code of codes) {
      if (typeof code !== "string" || !codeRe.test(code)) problems.push(`office_health.reasons.${state} 항목이 코드 모양이 아닙니다: ${JSON.stringify(code)}`);
      if (seenCodes.has(code)) problems.push(`office_health 사유 코드 ${JSON.stringify(code)} 가 두 상태에 있습니다: ${seenCodes.get(code)}·${state}`);
      else seenCodes.set(code, state);
    }
  }
  if (JSON.stringify(healthReasons.ok) !== JSON.stringify(["ok"])) {
    problems.push(`office_health.reasons.ok 는 ['ok'] 여야 합니다: ${JSON.stringify(healthReasons.ok)}`);
  }
  /* 상태 변화 알림 정책(Round 63) — 알림·복구·조용한 상태가 states 의 부분집합이고 서로 겹치지 않는다.
     `empty_window` 는 장애가 아니므로 알림 대상이 될 수 없고, `degraded` 는 반드시 알림 대상이다. */
  const alerts = health.alerts && typeof health.alerts === "object" ? health.alerts : {};
  info.office_health_alerts = alerts;
  for (const key of ["notify_states", "recover_states", "quiet_states"]) {
    const values = alerts[key];
    if (!Array.isArray(values) || !values.length) {
      problems.push(`office_health.alerts.${key} 가 비었거나 목록이 아닙니다`);
      continue;
    }
    if (new Set(values).size !== values.length) problems.push(`office_health.alerts.${key} 에 중복이 있습니다`);
    for (const value of values) {
      if (!healthStates.includes(value)) problems.push(`office_health.alerts.${key} 가 states 밖의 값을 가집니다: ${JSON.stringify(value)}`);
    }
  }
  if (Array.isArray(alerts.notify_states) && Array.isArray(alerts.quiet_states)) {
    const overlap = alerts.notify_states.filter(value => alerts.quiet_states.includes(value));
    if (overlap.length) problems.push(`office_health.alerts 알림 대상과 조용한 상태가 겹칩니다: ${overlap.join(", ")}`);
  }
  if (Array.isArray(alerts.notify_states) && !alerts.notify_states.includes("degraded")) {
    problems.push("office_health.alerts.notify_states 에 degraded 가 없습니다 — 장애를 알리지 않게 됩니다");
  }
  if (Array.isArray(alerts.quiet_states) && !alerts.quiet_states.includes("empty_window")) {
    problems.push("office_health.alerts.quiet_states 에 empty_window 가 없습니다 — 장애 아닌 상태를 알리게 됩니다");
  }
  if (!Number.isInteger(alerts.history_max) || alerts.history_max < 1 || alerts.history_max > 20) {
    problems.push(`office_health.alerts.history_max 는 1~20 정수여야 합니다: ${JSON.stringify(alerts.history_max)}`);
  }
  /* Round 66 — 실패 이력은 정상 이력과 칸을 나눠 쓴다(1~20). 정상 상한보다 클 필요는 없지만
     작아서 실패가 밀려도 안 된다 — 최소 1개는 남긴다. */
  if (!Number.isInteger(alerts.error_history_max) || alerts.error_history_max < 1 || alerts.error_history_max > 20) {
    problems.push(`office_health.alerts.error_history_max 는 1~20 정수여야 합니다: ${JSON.stringify(alerts.error_history_max)}`);
  }
  /* Round 66 — 서버 관측 시각 채택 범위. 필드 이름·형식이 코드 모양이고, 과거·미래 창이
     0보다 크며 하루를 넘지 않아야 한다(시계 오류를 통째로 받아들이지 않게). */
  const serverAt = health.server_at && typeof health.server_at === "object" ? health.server_at : {};
  info.office_health_server_at = serverAt;
  for (const key of ["field", "format"]) {
    if (typeof serverAt[key] !== "string" || !codeRe.test(serverAt[key])) {
      problems.push(`office_health.server_at.${key} 가 코드 모양이 아닙니다: ${JSON.stringify(serverAt[key])}`);
    }
  }
  if (serverAt.format !== "iso8601") {
    problems.push(`office_health.server_at.format 은 iso8601 이어야 합니다: ${JSON.stringify(serverAt.format)}`);
  }
  for (const key of ["past_seconds", "future_seconds"]) {
    if (!Number.isInteger(serverAt[key]) || serverAt[key] < 1 || serverAt[key] > 86400) {
      problems.push(`office_health.server_at.${key} 는 1~86400 정수여야 합니다: ${JSON.stringify(serverAt[key])}`);
    }
  }
  /* Round 67 — 서버 시각의 모양도 계약이 정본이다. 타임존 오프셋(`+09:00`·`Z` 등)이 **없는**
     시각(공백 구분·날짜만·소문자 z)을 받으면 시간대를 잃은 값이 기기 시간대로 해석된다. */
  let atRe = null;
  try {
    atRe = typeof serverAt.pattern === "string" && serverAt.pattern ? new RegExp(serverAt.pattern) : null;
  } catch (error) {
    problems.push(`office_health.server_at.pattern 이 정규식이 아닙니다: ${error.message}`);
  }  if (!atRe) {
    problems.push("office_health.server_at.pattern 이 없습니다 — 오프셋 없는 시각을 거부할 수 없습니다");
  } else {
    const good = Array.isArray(serverAt.examples) ? serverAt.examples : [];
    info.office_health_server_at_examples = good;
    if (!good.length) problems.push("office_health.server_at.examples 가 비었습니다");
    for (const example of good) {
      if (typeof example !== "string" || !atRe.test(example)) {
        problems.push(`office_health.server_at.pattern 이 예시를 거부합니다: ${JSON.stringify(example)}`);
      }
    }
    for (const bad of [
      "2026-12-06 13:43:18+09:00",
      "2026-12-06T13:43:18",
      "2026-12-06",
      "2026-12-06T13:43",
      "2026-12-06T13:43:18z",
      "2026-12-06T13:43:18+09:00 ",
      "2026-12-06T13:43:18+0900",
      /* Round 68 — 자릿수는 맞지만 달력·시계에 없는 값은 정규식 층에서도 거부한다.
         2026-02-30·2026-04-31 은 일 범위(01~31)를 통과하므로 화면의 연/월/일 왕복
         검문(`healthCalendarOk`)이 맡는다 — 그 검문이 붙어 있는지는 아래에서 본다. */
      "2026-13-01T00:00:00+09:00",
      "2026-00-10T00:00:00+09:00",
      "2026-12-32T00:00:00+09:00",
      "2026-12-00T00:00:00+09:00",
      "2026-12-06T24:00:00+09:00",
      "2026-12-06T13:60:00+09:00",
      "2026-12-06T13:43:60+09:00",
      /* Round 69 — 오프셋은 실제 표준 최대 ±14:00 이다. 14시면 분이 00 이어야 하고,
         14시를 넘는 오프셋(+14:30·+14:59·+15:00·-14:01)은 받지 않는다. */
      "2026-12-06T13:43:18+14:01",
      "2026-12-06T13:43:18+14:30",
      "2026-12-06T13:43:18+14:59",
      "2026-12-06T13:43:18+15:00",
      "2026-12-06T13:43:18-14:01",
      "2026-12-06T13:43:18-15:00",
    ]) {
      if (atRe.test(bad)) problems.push(`office_health.server_at.pattern 이 받으면 안 되는 모양을 받습니다: ${JSON.stringify(bad)}`);
    }
    /* Round 69 — 경계값은 반대로 **받아야** 한다. 표준 최대(+14:00)를 거부하면 서버가
       실을 수 있는 정당한 값을 잃는다. */
    for (const edge of ["2026-12-06T13:43:18+14:00", "2026-12-06T13:43:18-14:00", "2026-12-06T13:43:18+13:59"]) {
      if (!atRe.test(edge)) problems.push(`office_health.server_at.pattern 이 경계 오프셋을 거부합니다: ${JSON.stringify(edge)}`);
    }
    /* Round 68 — 정규식은 2026-02-30(2월 30일)·2026-04-31(4월 31일)을 자릿수만으로
       통과시킨다. `Date.parse` 가 3월 2일·5월 1일로 조용히 굴리므로, 화면이 연/월/일
       왕복 일치를 확인하고 `healthServerAt` 이 그 결과를 실제로 쓰는지 정적으로 본다.
       (동작 자체는 round68 단위 테스트가 함수를 떼어 실행해 고정한다.) */
    if (!/function\s+healthCalendarOk\s*\(/.test(appSource)) {
      problems.push("app.js 에 달력 왕복 검문(healthCalendarOk)이 없습니다 — 2026-02-30 이 3월 2일로 굴러갑니다");
    } else if (!/if\s*\(\s*!healthCalendarOk\(text\)\s*\)\s*return 0;/.test(appSource)) {
      problems.push("app.js healthServerAt 이 healthCalendarOk 검문을 쓰지 않습니다");
    }
    if (!/if\s*\(\s*!HEALTH_SERVER_AT_PAST_MS\s*\|\|\s*!HEALTH_SERVER_AT_FUTURE_MS\s*\)\s*return 0;/.test(appSource)) {
      problems.push("app.js healthServerAt 에 계약 창 결손 가드가 없습니다 — 창이 0 이면 서버 시각 채택이 조용히 어긋납니다");
    }
  }
  /* Round 67 — 클라이언트 실패 어휘(`client_errors`)도 계약이 정본이다. 화면의
     `HEALTH_ERROR_KINDS`·문구 표 키·이력 항목의 `error` 값이 모두 이 목록이어야 한다. */
  const clientErrors = health.client_errors && typeof health.client_errors === "object" ? health.client_errors : {};
  const errorKinds = Array.isArray(clientErrors.kinds) ? clientErrors.kinds : [];
  info.office_health_client_errors = errorKinds;
  if (!errorKinds.length || new Set(errorKinds).size !== errorKinds.length) {
    problems.push("office_health.client_errors.kinds 가 비었거나 중복입니다");
  }
  for (const kind of errorKinds) {
    if (typeof kind !== "string" || !codeRe.test(kind)) {
      problems.push(`office_health.client_errors.kinds 항목이 코드 모양이 아닙니다: ${JSON.stringify(kind)}`);
    }
  }
  /* Round 69 — 문구 표 `HEALTH_TEXT.error` 값의 길이 상한도 계약이 정본이다. 자가 검사 안에
     30/60 을 적어 두면 세 저장소의 검사기·화면이 서로 다른 상한을 쓰게 된다. */
  const textLimits = health.text_limits && typeof health.text_limits === "object" ? health.text_limits : {};
  info.office_health_text_limits = textLimits;
  for (const field of ["history", "text"]) {
    const limit = textLimits[field];
    if (!Number.isInteger(limit) || limit < 1 || limit > 120) {
      problems.push(`office_health.text_limits.${field} 는 1~120 정수여야 합니다: ${JSON.stringify(limit)}`);
    }
  }
  if (Number.isInteger(textLimits.history) && Number.isInteger(textLimits.text) && textLimits.history > textLimits.text) {
    problems.push("office_health.text_limits.history 가 text 보다 깁니다 — 한 줄 이력이 설정 문구보다 길 수 없습니다");
  }
  info.app_office_health_states = payload.office_health_states || null;
  info.app_office_health_reasons = payload.office_health_reasons || null;
  if (generated.ok && payload) {
    if (JSON.stringify(payload.office_health_states) !== JSON.stringify(healthStates)) {
      problems.push(`생성 모듈 office_health_states 가 계약 states 와 다릅니다: ${JSON.stringify(payload.office_health_states)}`);
    }
    const wantedPairs = [];
    for (const state of healthStates) for (const code of healthReasons[state] || []) wantedPairs.push([state, code]);
    if (JSON.stringify(payload.office_health_reasons) !== JSON.stringify(wantedPairs)) {
      problems.push(`생성 모듈 office_health_reasons 가 계약 reasons 와 다릅니다: ${JSON.stringify(payload.office_health_reasons)}`);
    }
    if (JSON.stringify(payload.office_health_alerts) !== JSON.stringify(healthAlertsPayload(alerts))) {
      problems.push(`생성 모듈 office_health_alerts 가 계약 alerts 와 다릅니다: ${JSON.stringify(payload.office_health_alerts)}`);
    }
    if (JSON.stringify(payload.office_health_server_at) !== JSON.stringify(healthServerAtPayload(serverAt))) {
      problems.push(`생성 모듈 office_health_server_at 가 계약 server_at 과 다릅니다: ${JSON.stringify(payload.office_health_server_at)}`);
    }
    if (JSON.stringify(payload.office_health_client_errors) !== JSON.stringify(healthClientErrorsPayload(clientErrors))) {
      problems.push(`생성 모듈 office_health_client_errors 가 계약 client_errors.kinds 와 다릅니다: ${JSON.stringify(payload.office_health_client_errors)}`);
    }
    /* Round 69 — 문구 길이 상한과 순간 오프셋 상한도 생성 모듈이 싣는 값이다. */
    if (JSON.stringify(payload.office_health_text_limits) !== JSON.stringify({
      history: Number(textLimits.history) || 0,
      text: Number(textLimits.text) || 0,
    })) {
      problems.push(`생성 모듈 office_health_text_limits 가 계약과 다릅니다: ${JSON.stringify(payload.office_health_text_limits)}`);
    }
    if (payload.instant_offset_max_minutes !== (Number(instant.offset_max_minutes) || 0)) {
      problems.push(`생성 모듈 instant_offset_max_minutes 가 계약과 다릅니다: ${JSON.stringify(payload.instant_offset_max_minutes)}`);
    }
  }
  if (appSource != null) {
    requireGeneratedUse(appSource, problems, [
      ["OFFICE_HEALTH_STATES", /var\s+OFFICE_HEALTH_STATES\s*=\s*contractList\(\s*"office_health_states"\s*\)/],
      ["OFFICE_HEALTH_REASONS", /var\s+OFFICE_HEALTH_REASONS\s*=\s*contractList\(\s*"office_health_reasons"\s*\)/],
      ["OFFICE_HEALTH_ALERTS", /var\s+OFFICE_HEALTH_ALERTS\s*=\s*\(SSAL_CONTRACT\.office_health_alerts/],
      ["OFFICE_HEALTH_SERVER_AT", /var\s+OFFICE_HEALTH_SERVER_AT\s*=\s*\(SSAL_CONTRACT\.office_health_server_at/],
      ["HEALTH_ERROR_KINDS", /var\s+HEALTH_ERROR_KINDS\s*=\s*contractList\(\s*"office_health_client_errors"\s*\)/],
      ["INSTANT_OFFSET_MAX_MINUTES", /var\s+INSTANT_OFFSET_MAX_MINUTES\s*=[\s\S]{0,240}SSAL_CONTRACT\.instant_offset_max_minutes/],
    ]);
    /* Round 69 — 시각 정렬·작업함 CreatedAt(`stampMs`)과 뉴스 마감(`evDueDate`)이 같은 상한을 본다. */
    if (!/total\s*>\s*INSTANT_OFFSET_MAX_MINUTES/.test(appSource)) {
      problems.push("app.js stampMs 가 계약 오프셋 상한(INSTANT_OFFSET_MAX_MINUTES)을 쓰지 않습니다");
    }
    /* Round 71 — `evDueDate` 는 오프셋을 적용해 한국 날짜를 내므로 본문이 길어졌다. 한 줄 모양
       (`offsetTotal > …`)을 요구하는 대신 **함수 본문 안에서** 상한 상수를 읽는지만 본다. */
    if (!functionBody(appSource, "evDueDate").includes("INSTANT_OFFSET_MAX_MINUTES")) {
      problems.push("app.js evDueDate 가 계약 오프셋 상한(INSTANT_OFFSET_MAX_MINUTES)을 쓰지 않습니다");
    }
    if (/var\s+OFFICE_HEALTH_(?:STATES|REASONS)\s*=\s*(?:\{|\[)/.test(appSource)) {
      problems.push("app.js 에 배포 상태 어휘의 손 사본이 남아 있습니다 — 생성 모듈(contract-generated.js)만 읽어야 합니다");
    }
    if (/var\s+HEALTH_ERROR_KINDS\s*=\s*\[/.test(appSource)) {
      problems.push("app.js 에 클라이언트 실패 어휘의 손 사본이 남아 있습니다 — 계약 생성 값을 읽어야 합니다");
    }
    const labelTable = readHealthTextError(appSource);
    const labelKeys = labelTable ? Object.keys(labelTable) : null;
    info.app_health_error_label_keys = labelKeys;
    if (!labelKeys) {
      problems.push("app.js 에서 HEALTH_TEXT.error 문구 표를 찾지 못했습니다");
    } else {
      if (JSON.stringify([...labelKeys].sort()) !== JSON.stringify([...errorKinds].sort())) {
        problems.push(`app.js HEALTH_TEXT.error 키(${labelKeys.join(", ")}) 가 계약 client_errors.kinds(${errorKinds.join(", ")}) 와 다릅니다`);
      }
      /* Round 68 — 키만 맞고 값이 비었거나 깨진 문구면 설정 화면에 빈 줄이 생긴다. 값은
         (1) 비어 있지 않고 앞뒤 공백이 없어야, (2) 제어문자·방향 제어·태그 조각이 없어야,
         (3) 화면 한 줄에 들어갈 길이여야 한다. 같은 실패 문구가 두 종류에 붙으면 하나로
         뭉개지므로 값도 종류마다 달라야 한다. */
      const limits = {};
      for (const field of ["history", "text"]) {
        const limit = textLimits[field];
        limits[field] = Number.isInteger(limit) && limit > 0 ? limit : null;
      }
      const unsafe = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\ufeff<>]/;
      const seenValues = { history: new Map(), text: new Map() };
      for (const kind of labelKeys) {
        const entry = labelTable[kind] || {};
        for (const field of ["history", "text"]) {
          const value = entry[field];
          const where = `HEALTH_TEXT.error.${kind}.${field}`;
          if (typeof value !== "string" || !value) {
            problems.push(`app.js ${where} 가 없거나 비어 있습니다: ${JSON.stringify(value)}`);
            continue;
          }
          if (value !== value.trim()) {
            problems.push(`app.js ${where} 에 앞뒤 공백이 있습니다: ${JSON.stringify(value)}`);
          }
          if (limits[field] != null && value.length > limits[field]) {
            problems.push(`app.js ${where} 가 ${limits[field]}자를 넘습니다: ${JSON.stringify(value)}`);
          }
          if (unsafe.test(value)) {
            problems.push(`app.js ${where} 에 제어문자·태그 조각이 있습니다: ${JSON.stringify(value)}`);
          }
          if (seenValues[field].has(value)) {
            problems.push(`app.js ${where} 문구가 ${seenValues[field].get(value)} 와 같습니다 — 두 실패를 한 문장으로 뭉개지 마세요: ${JSON.stringify(value)}`);
          } else {
            seenValues[field].set(value, where);
          }
        }
      }
    }
    /* 이력 검문의 미래 허용치는 계약 `future_seconds` 하나를 쓴다 — 화면에 5분 사본이 남으면
       한쪽만 바뀌어 방금 채택한 서버 시각이 이력에서 잘린다(Round 67). 다만 계약이 없거나
       `future_seconds` 가 모자라면 0 이 되어 이력이 통째로 잘리므로, 그때만 안전한 기본값으로
       물러난다(Round 68). 서버 시각 **채택**은 위의 창 가드가 따로 막는다. */
    if (!/var\s+HEALTH_HISTORY_SKEW_MS\s*=\s*HEALTH_SERVER_AT_FUTURE_MS\s*>\s*0\s*\?/.test(appSource)) {
      problems.push("app.js HEALTH_HISTORY_SKEW_MS 가 계약 future_seconds 를 쓰지 않습니다");
    }
    if (!/\?\s*HEALTH_SERVER_AT_FUTURE_MS\s*:\s*HEALTH_HISTORY_SKEW_FALLBACK_MS/.test(appSource)) {
      problems.push("app.js HEALTH_HISTORY_SKEW_MS 에 계약 결손 기본값(HEALTH_HISTORY_SKEW_FALLBACK_MS)이 없습니다");
    }
    if (!/var\s+HEALTH_HISTORY_SKEW_FALLBACK_MS\s*=\s*5\s*\*\s*60\s*\*\s*1000\s*;/.test(appSource)) {
      problems.push("app.js HEALTH_HISTORY_SKEW_FALLBACK_MS 가 5분 상수가 아닙니다");
    }
  }

  info.app_automation_metric_limits = payload.auto_metric_max || null;

  /* Round 77~78 — 키 이름 표기 검문(`key_name_policy`)도 계약이 정본이다. 화면 저장소의 JS 판정이
     계약 `vectors` 와 같은 답을 내는지, 답 표가 계약 표의 이름을 빠짐없이 덮는지 본다. 백엔드·볼트
     검사기의 테스트가 같은 표를 실행하므로, 한쪽만 고치면 여기서 멈춘다.
     Round 78 — 문자 검문(`char_checks`)이 **순서대로** 있고, 공백 검문이 NBSP·전각 공백·탭을
     실제로 잡는지, 다섯 가지 이유가 답 표에 한 번씩 나오는지까지 본다(문구만 늘리는 길을 막는다). */
  try {
    const namePolicy = createKeyNamePolicy(contract);
    const vectorResult = checkVectors(contract, namePolicy);
    info.key_name_policy = { vectors: vectorResult.total, mismatches: vectorResult.mismatches.length };
    const policy = contract?.key_name_policy || {};
    const checks = Array.isArray(policy.char_checks) ? policy.char_checks : [];
    if (!checks.length) problems.push("key_name_policy.char_checks 가 비었습니다");
    if (checks[0]?.reason !== "invisible") problems.push("key_name_policy.char_checks 의 첫 검문은 invisible 이어야 합니다");
    const space = checks.find(item => item?.reason === "space");
    if (!space) problems.push("key_name_policy.char_checks 에 space 검문이 없습니다");
    else {
      const pattern = new RegExp(space.regex, "u");
      for (const [probe, label] of [["\u00a0", "NBSP"], ["\u3000", "전각 공백"], ["\t", "탭"]]) {
        if (!pattern.test(probe)) problems.push(`key_name_policy.char_checks(space) 가 ${label} 을 잡지 못합니다`);
      }
    }
    for (const mismatch of vectorResult.mismatches.slice(0, 6)) {
      problems.push(`key_name_policy vector 불일치: ${JSON.stringify(mismatch)}`);
    }
    const covered = new Set((contract?.key_name_policy?.vectors || [])
      .filter(vector => vector.reason === "" && vector.time_field === true)
      .map(vector => vector.key));
    const missing = [...timeTableNames(contract)].filter(name => !covered.has(name)).sort();
    if (missing.length) problems.push(`key_name_policy.vectors 에 계약 표의 이름이 빠졌습니다: ${missing.join(", ")}`);
    const reasonsSeen = new Set((contract?.key_name_policy?.vectors || [])
      .map(vector => vector.reason).filter(reason => typeof reason === "string" && reason));
    const uncovered = ["invisible", "space", "non_ascii", "separator", "compacted"]
      .map(name => policy.reasons?.[name]).filter(label => label && !reasonsSeen.has(label));
    if (uncovered.length) problems.push(`key_name_policy.vectors 가 이유를 한 번도 내지 않습니다: ${uncovered.join(", ")}`);
    /* 사람이 읽는 실례는 코드가 아니라 계약이 정한다 — 정책 객체가 그 답을 내는지 한 번 더 본다. */
    for (const [key, expected] of [["updated-at", namePolicy.reasons.separator],
                                   ["updatedat", namePolicy.reasons.compacted],
                                   ["updated\u00a0_at", namePolicy.reasons.space],
                                   ["updated\u3000at", namePolicy.reasons.space],
                                   ["updated_at", ""], ["updatedAt", ""], ["note", ""]]) {
      const actual = namePolicy.disguiseReason(key);
      if (actual !== expected) problems.push(`key_name_policy 판정이 다릅니다: ${JSON.stringify(key)} → ${JSON.stringify(actual)}`);
    }
    for (const key of ["updated\u00a0_at", "updated_at\u00a0", "updated\u3000at"]) {
      if (namePolicy.isUpdateCandidate(key)) problems.push(`key_name_policy 가 공백 흔들림 이름을 갱신 후보로 채택합니다: ${JSON.stringify(key)}`);
    }
  } catch (error) {
    problems.push(`key_name_policy 검사를 실행하지 못했습니다: ${error.message}`);
  }

  return { ok: problems.length === 0, problems, contract: info };
}

function main() {
  const result = selfCheck();
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(result, null, 2));
  } else if (result.ok) {
    console.log(`계약 자가 검증 통과 — ${result.contract.core_sha256}`);
  } else {
    for (const problem of result.problems) console.error(`contract: ${problem}`);
  }
  process.exit(result.ok ? 0 : result.problems.some(p => p.includes("읽지 못했습니다")) ? 2 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
