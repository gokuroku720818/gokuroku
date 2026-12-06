/* 라우트 **리포트** — 등록된 규칙의 실행 흔적, 사슬, 잔류 요청 (Round 66 분리).

   기록(`route-ledger.mjs`)이 "무엇이 걸렸고 무엇이 답했나"를 남기면, 이 파일은 그 기록을 사용자가
   묻는 모양으로 바꾼다 — URL 하나가 만나게 될 규칙 사슬, 판정 불가 규칙과 이유, 응답 없이 남은
   요청, scope 전체 합계. 사슬 순서(층·등록 역순) 계산이 기록과 섞이지 않게 떼어 냈다.
   공개 입구는 여전히 `route-registry.mjs` 하나다.
*/

import { LAYER_RANK, targetMatches, undecidableReason } from "./route-pattern.mjs";
import { stateFor, entryTrace, remainingOf } from "./route-ledger.mjs";

/** 등록된 규칙의 실행 흔적 — `{spec, layer, calls, answered, fallbacks, inFlight, stalled, remaining}` (Round 63~65).
 *  `fallbacks` 가 있으면 그 요청은 이 규칙이 답하지 않고 다음(먼저 건) 규칙·층으로 넘어갔다.
 *  `inFlight` 는 아직 답도 폴백도 하지 않은 요청 수다 — 동시 요청의 계수 경합을 이 값으로 본다.
 *  `stalled` 는 핸들러가 끝났는데 답도 폴백도 없던 요청 수다(응답이 영원히 오지 않는 경로).
 *  판정 가능한 규칙만 돌려준다 — 판정 불가 규칙은 `routeUndecidable()` 이 밝힌다(Round 65). */
export function routeTrace(scope) {
  return stateFor(scope).rules.filter((entry) => entry.target).map(entryTrace);
}

/** URL 로 판정할 수 없어 사슬 계산에서 빠진 규칙 — **이유와 실행 흔적**을 함께 돌려준다(Round 65).
 *  `reason` 은 `function_pattern`·`relative_file_glob`·`file_glob`·`invalid_url_pattern`·`unsupported_pattern`. */
export function routeUndecidable(scope) {
  return stateFor(scope).rules
    .filter((entry) => !entry.target)
    .map((entry) => ({ ...entryTrace(entry), reason: undecidableReason(entry.pattern) || "unsupported_pattern" }));
}

/** URL 하나가 만나게 될 규칙 사슬 — `[{order, spec, layer, calls, answered, fallbacks, inFlight, remaining}]`.
 *
 *  Round 64 — 장부가 "무엇이 걸려 있나"만 답했고, "이 요청이 어느 규칙부터 만나는가"는 사람이
 *  등록 순서를 세어 추정해야 했다. 폴백 사슬이 길어지면(페이지 규칙 → context 규칙) 어느 규칙이
 *  답했는지 사후에만 알 수 있었으므로, URL 을 주면 그 사슬을 **순서대로** 돌려준다.
 *  판정할 수 없는 규칙(함수·파일 글롭)은 사슬에 올리지 않는다(추측하지 않는다). */
export function routeChain(scope, url) {
  const text = String(url == null ? "" : url);
  let parsed = null;
  try { parsed = new URL(text); } catch { return []; }
  const candidates = [];
  stateFor(scope).rules.forEach((entry, index) => {
    if (!entry.target) return;
    if (!targetMatches(entry.target, parsed)) return;
    candidates.push({ entry, index });
  });
  candidates.sort((a, b) => {
    const layerA = Object.prototype.hasOwnProperty.call(LAYER_RANK, a.entry.layer) ? LAYER_RANK[a.entry.layer] : 9;
    const layerB = Object.prototype.hasOwnProperty.call(LAYER_RANK, b.entry.layer) ? LAYER_RANK[b.entry.layer] : 9;
    if (layerA !== layerB) return layerA - layerB;
    return b.index - a.index;
  });
  return candidates.map(({ entry }, order) => ({
    order,
    spec: entry.target.spec,
    layer: entry.layer,
    calls: entry.calls,
    answered: entry.answered,
    fallbacks: entry.fallbacks,
    inFlight: entry.inFlight,
    inFlightSince: entry.inFlightSince,
    stalled: entry.stalled,
    remaining: remainingOf(entry),
  }));
}

/** URL 하나의 사슬 + 판정 불가 규칙 — `{chain, undecidable}` (Round 65).
 *  `routeChain` 만 쓰면 판정 불가 규칙이 "없는 것"처럼 보인다. 이 함수는 둘을 함께 돌려준다. */
export function routeChainReport(scope, url) {
  return { chain: routeChain(scope, url), undecidable: routeUndecidable(scope) };
}

/** 응답 없이 남은 요청이 있는 규칙 — **끝났는데 답이 없었던**(stalled) 것과 **아직 진행 중인 채
 *  오래 머문**(inFlight 잔류) 것을 함께 돌려준다 (Round 65).
 *
 *  - `reason: "no_answer"` — 핸들러가 fulfill·abort·continue_·fallback 중 무엇도 부르지 않고
 *    반환했거나 던졌다. Playwright 안에서 그 요청은 응답 없이 끝났다.
 *  - `reason: "in_flight"` — 핸들러가 아직 정리하지 않아 `inFlight` 에 남아 있고, 마지막 요청이
 *    `staleMs`(기본 5초)보다 오래 머물렀다. 멈춘 핸들러(영원히 resolve 하지 않는 약속)의 잔류다.
 *
 *  `now`·`staleMs` 를 넘겨 시험 시간을 고정할 수 있다. */
export function routeStalls(scope, { now = Date.now(), staleMs = 5000 } = {}) {
  const out = [];
  for (const entry of stateFor(scope).rules) {
    if (!entry.target) continue;
    const trace = entryTrace(entry);
    if (entry.stalled > 0) out.push({ ...trace, reason: "no_answer" });
    if (entry.inFlight > 0 && entry.inFlightSince && now - entry.inFlightSince >= staleMs) {
      out.push({ ...trace, reason: "in_flight" });
    }
  }
  return out;
}

/** scope 전체의 합계 — 동시 요청이 장부에 남긴 경합을 한 줄로 본다(Round 64). */
export function routeSummary(scope) {
  const trace = routeTrace(scope);
  const total = (key) => trace.reduce((sum, entry) => sum + (Number(entry[key]) || 0), 0);
  const calls = total("calls");
  const answered = total("answered");
  const fallbacks = total("fallbacks");
  const inFlight = total("inFlight");
  const stalled = total("stalled");
  return {
    rules: trace.length,
    calls,
    answered,
    fallbacks,
    inFlight,
    stalled,
    /* 답도 폴백도 안 한 요청이 있다 = 아직 진행 중. 옛 식(calls-fallbacks)은 이 요청을 답으로 셌다. */
    pending: inFlight,
    resolved: answered + fallbacks,
  };
}
