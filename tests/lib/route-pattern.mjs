/* 라우트 규칙의 **판정** — 이 패턴이 무엇을 받는가, 판정할 수 없으면 왜인가 (Round 66 분리).

   Round 61~65 의 `route-registry.mjs` 는 437줄로 커지며 판정(무엇이 걸렸나)·기록(장부·실행 흔적)·
   리포트(사슬·잔류)가 한 파일에 섞였다. 이 파일은 그중 **순수 판정**만 갖는다 — 장부 상태를 읽지
   않으므로 패턴 하나를 따로 시험할 수 있고, 기록·리포트가 같은 판정을 다시 적지 않는다.
   공개 입구는 여전히 `route-registry.mjs` 하나다(기존 import 경로·이름 100% 유지).
*/

import { failureTarget, matcherForTarget } from "./route-targets.mjs";

/* 패턴 → 규칙 모양. URL 로 판정할 수 없으면 null(장부에는 `undecidable` 로 남는다).
   Round 65 — 정규식은 URL 문자열에 시험할 수 있으므로 **판정 가능**으로 올린다. 함수 패턴과
   상대 파일 글롭은 여전히 판정하지 않는다(추측 금지) — 대신 `undecidableReason()` 으로 이유를
   밝혀 장부·사슬 리포트에서 조용히 사라지지 않게 한다. */
export function patternTarget(pattern, options = {}) {
  if (pattern instanceof RegExp) {
    return { kind: "regex", pattern, origin: null, pathname: "", prefix: false, spec: String(pattern) };
  }
  if (typeof pattern !== "string") return null;
  const text = pattern.trim();
  if (!text) return null;
  if (!text.startsWith("**") && !/^https?:\/\//i.test(text)) return null;
  /* 접미사 글롭(별표 두 개 + 슬래시 + 경로)만 장부에 올린다 — 파일 확장자 글롭은 "무엇이든 될 수
     있다"라 겹침을 추측하지 않는다(Round 61). */
  if (text.startsWith("**") && text.slice(2).includes("*")) return null;
  let target;
  try {
    target = failureTarget(text, options);
  } catch {
    return null;
  }
  if (String(target.pathname).includes("*")) return null;
  return target;
}

/* 판정하지 못한 규칙의 **이유** — 화면·테스트가 "왜 사슬에 없나"를 묻지 않게(Round 65). */
export function undecidableReason(pattern) {
  if (typeof pattern === "function") return "function_pattern";
  if (typeof pattern === "string") {
    const text = pattern.trim();
    if (!text) return "empty_pattern";
    if (!text.startsWith("**") && !/^https?:\/\//i.test(text)) return "relative_file_glob";
    if (text.startsWith("**") && text.slice(2).includes("*")) return "file_glob";
    return "invalid_url_pattern";
  }
  if (pattern instanceof RegExp) return ""; // 판정 가능
  return "unsupported_pattern";
}

/* 장부에 남길 사람이 읽는 이름 — 함수는 이름이 없으면 `[function]`. */
export function describePattern(pattern) {
  if (typeof pattern === "function") return `[function ${pattern.name || "anonymous"}]`;
  if (pattern instanceof RegExp) return String(pattern);
  return String(pattern == null ? "" : pattern);
}

/** 이 scope 가 어느 층인가 — Playwright 는 페이지 규칙을 context 규칙보다 먼저 본다(Round 63). */
export function scopeLayer(scope) {
  if (!scope) return "other";
  if (typeof scope.goto === "function" && typeof scope.newPage !== "function") return "page";
  if (typeof scope.newPage === "function") return "context";
  if (typeof scope.newContext === "function") return "browser";
  return "other";
}

export function samePattern(a, b) {
  return a === b || (typeof a === "string" && typeof b === "string" && a === b);
}

/* 층 순서 — Playwright 는 페이지 규칙을 context 규칙보다 먼저 보고, 같은 층에서는 **나중에 건**
   규칙을 먼저 본다. `routeChain` 이 그 순서를 장부에서 재구성한다. */
export const LAYER_RANK = { page: 0, context: 1, browser: 2, other: 3 };

export function targetMatches(target, url) {
  try {
    return matcherForTarget(target)(url);
  } catch {
    return false;
  }
}
