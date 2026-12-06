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
      }
    }
  }
  if (!Array.isArray(suffixKeys) || suffixKeys.some(key => !metricKeys.includes(key)) || new Set(suffixKeys).size !== suffixKeys.length) {
    problems.push(`automation_metrics.suffix_keys 가 keys 의 중복 없는 부분집합이 아닙니다: ${JSON.stringify(suffixKeys)}`);
  }
  const appLabels = appSource == null ? null : readAppMetricLabels(appSource);
  const appSuffix = appSource == null ? null : readAppStringArray(appSource, "AUTO_METRIC_SUFFIX");
  info.app_automation_metric_labels = appLabels;
  info.app_automation_metric_suffix_keys = appSuffix;
  if (metricKeys.length && appSource != null) {
    if (!appLabels) {
      problems.push("app.js 에서 AUTO_METRIC_LABELS 를 찾지 못했습니다 — 화면 라벨을 계약과 대조할 수 없습니다");
    } else {
      const appKeys = appLabels.map(pair => pair[0]);
      if (JSON.stringify(appKeys) !== JSON.stringify(metricKeys)) {
        problems.push(`app.js AUTO_METRIC_LABELS 키 순서가 계약과 다릅니다: ${appKeys.join(", ")}`);
      }
      for (const [key, label] of appLabels) {
        if (metricLabels[key] !== label) {
          problems.push(`app.js AUTO_METRIC_LABELS.${key}(${JSON.stringify(label)}) 가 계약 labels(${JSON.stringify(metricLabels[key])}) 와 다릅니다`);
        }
      }
    }
    if (!appSuffix) {
      problems.push("app.js 에서 AUTO_METRIC_SUFFIX 를 찾지 못했습니다 — 라벨 위치를 계약과 대조할 수 없습니다");
    } else if (JSON.stringify([...appSuffix].sort()) !== JSON.stringify([...suffixKeys].sort())) {
      problems.push(`app.js AUTO_METRIC_SUFFIX(${appSuffix.join(", ")}) 가 계약 suffix_keys(${suffixKeys.join(", ")}) 와 다릅니다`);
    }
  }
  /* 시각 표기 규칙(instant) — 볼트 검사기·스냅샷·백엔드와 같은 표인가(Round 62).
     계약의 느슨한 예시가 정규 예시로 보정되는지를 저장소 하나에서 확인한다(형제 없이도 성립). */
  const instant = contract?.instant || {};
  info.instant = instant;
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
  const appHealthStates = appSource == null ? null : readAppStringArray(appSource, "OFFICE_HEALTH_STATES");
  const appHealthReasons = appSource == null ? null : readAppPairs(appSource, "OFFICE_HEALTH_REASONS");
  info.app_office_health_states = appHealthStates;
  info.app_office_health_reasons = appHealthReasons;
  if (appSource != null) {
    if (!appHealthStates) {
      problems.push("app.js 에서 OFFICE_HEALTH_STATES 를 찾지 못했습니다 — 화면 상태 목록을 계약과 대조할 수 없습니다");
    } else if (JSON.stringify(appHealthStates) !== JSON.stringify(healthStates)) {
      problems.push(`app.js OFFICE_HEALTH_STATES(${appHealthStates.join(", ")}) 가 계약 states(${healthStates.join(", ")}) 와 다릅니다`);
    }
    if (!appHealthReasons) {
      problems.push("app.js 에서 OFFICE_HEALTH_REASONS 를 찾지 못했습니다 — 화면 사유 코드를 계약과 대조할 수 없습니다");
    } else {
      const wanted = [];
      for (const state of healthStates) for (const code of healthReasons[state] || []) wanted.push([state, code]);
      const got = appHealthReasons.slice().sort();
      const want = wanted.slice().sort();
      if (JSON.stringify(got) !== JSON.stringify(want)) {
        problems.push(`app.js OFFICE_HEALTH_REASONS 가 계약 reasons 와 다릅니다: ${JSON.stringify(appHealthReasons)}`);
      }
    }
  }

  const appMetrics = appSource == null ? null : readAppMetricMax(appSource);
  info.app_automation_metric_limits = appMetrics;
  if (metricKeys.length) {
    if (!appMetrics) {
      problems.push("app.js 에서 AUTO_METRIC_MAX 를 찾지 못했습니다 — 자동화 숫자 상한을 계약과 대조할 수 없습니다");
    } else {
      for (const key of metricKeys) {
        if (appMetrics[key] !== metricLimits[key]) {
          problems.push(`app.js AUTO_METRIC_MAX.${key}(${appMetrics[key]}) 가 계약 automation_metrics.limits(${metricLimits[key]}) 와 다릅니다`);
        }
      }
      const extra = Object.keys(appMetrics).filter(key => !metricKeys.includes(key));
      if (extra.length) problems.push(`app.js AUTO_METRIC_MAX 에 계약에 없는 키가 있습니다: ${extra.join(", ")}`);
    }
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
