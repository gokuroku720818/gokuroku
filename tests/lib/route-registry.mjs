/* 라우트 등록 장부 — "이 페이지에 지금 어떤 규칙이 걸려 있나"를 한 곳에 모은다 (Round 61, 확장 Round 63).

   Round 60 은 `injectFailure` 안에만 장부(`ACTIVE_RULES`)를 두었다. 그래서 **테스트가 직접 건**
   `page.route(...)` 는 장부에 없었고, 그 위에 실패 규칙을 얹으면 Playwright 의 "나중 규칙이 먼저"
   규칙 때문에 어느 쪽이 답하는지 계산할 수 없었다.

     await mockOfficeRoutes(page, {...});            // 넓은 origin 규칙 — 장부에 없음
     await page.route(`${OFFICE}/api/office/events`, ...);  // 좁은 규칙 — 장부에 없음
     await injectFailure(page, "/api/office/events", { status: 500 });
       // 겹침을 몰라 통과 → 실패가 좁은 규칙에서 나는지 주입 규칙에서 나는지 알 수 없다

   이제 도우미가 페이지·context 의 `route`/`unroute` 를 **한 번만** 감싸, 실제로 등록된
   문자열 글롭을 규칙 모양(`failureTarget`)으로 바꿔 장부에 남긴다. 장부는 scope 마다 있고
   (WeakMap), `unroute` 로 지운 규칙은 장부에서도 지운다. `newOfficePage` 는 context 장부를
   page 와 공유해, 페이지를 만들자마자 건 `page.route` 까지 한 장부에 남긴다(Round 62).

   Round 63 — 두 가지를 더 본다.
   - **층(layer)**: 페이지 규칙이 context 규칙보다 먼저 답한다. 그래서 겹침 판정은 같은 층
     안에서만 한다 — context 규칙이 페이지 규칙을 덮는 일은 없으므로, 층을 섞어 던지면
     멀쩡한 테스트를 막는다. 각 장부 항목은 `layer`("page"·"context"·"browser"·"other")를 갖는다.
   - **`route.fallback()` 사슬**: 실패 주입은 `times` 를 다 쓰면 `route.fallback()` 으로 공용 목에
     넘긴다. 그때 "이 규칙이 답했나"는 등록만 보고 알 수 없고 **요청이 온 뒤**에야 안다. 장부는
     handler 에 프록시 라우트를 넘겨 `fallback()` 호출을 세고(`fallbacks`), `answered = calls -
     fallbacks` 로 남긴다. `routeTrace(scope)` 가 그 값을 돌려준다.

   판정하지 않는 것 — 정규식·함수 패턴, URL 이 아닌 상대 글롭(`**\/*.png` 등 파일 패턴). 그런 규칙은
   "무엇을 받는지" 계산할 수 없으므로 장부에 올리지 않는다(추측으로 막지 않는다). 이런 규칙도
   handler 는 감싸 `fallbacks` 를 세지만, 겹침 판정·`routeTrace` 의 대상은 아니다. 도우미보다
   **먼저** 건 문자열 규칙은 `newOfficePage` 가 페이지를 만드는 순간 장부를 켜기 때문에 남는다.
*/

import { failureTarget, matcherForTarget, targetCovers } from "./route-targets.mjs";

export { failureTarget, matcherForTarget, targetCovers } from "./route-targets.mjs";

export const OFFICE_API_ORIGIN = "https://ai-debate-room-us.onrender.com";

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

const REGISTRY = new WeakMap();
const PATCHED = new WeakSet();
/* 원래 `route`/`unroute` 는 **scope 마다** 다르다 — 장부(state)는 공유해도 이 둘은 공유하면 안 된다.
   Round 62 에서 페이지·context 가 장부를 공유하게 했을 때, 공유 state 에 마지막으로 감싼 scope 의
   originalRoute 를 덮어써 context 목이 페이지에 걸리는 사고가 났다(두 탭 테스트가 잠김). */
const ORIGINALS = new WeakMap();

function stateFor(scope) {
  let state = REGISTRY.get(scope);
  if (!state) {
    state = { rules: [], installed: false };
    REGISTRY.set(scope, state);
  }
  return state;
}

function originalsFor(scope) {
  return ORIGINALS.get(scope) || null;
}

/** 이 scope 가 어느 층인가 — Playwright 는 페이지 규칙을 context 규칙보다 먼저 본다(Round 63). */
export function scopeLayer(scope) {
  if (!scope) return "other";
  if (typeof scope.goto === "function" && typeof scope.newPage !== "function") return "page";
  if (typeof scope.newPage === "function") return "context";
  if (typeof scope.newContext === "function") return "browser";
  return "other";
}

function samePattern(a, b) {
  return a === b || (typeof a === "string" && typeof b === "string" && a === b);
}

/* 새 규칙이 기존 규칙을 가리는가 — 나중 규칙이 먼저 답하므로, 새 규칙이 더 넓으면 기존 좁은
   규칙은 영원히 답하지 못한다. 그 상황을 등록 시점에 던져 "카운터는 0 인데 실패는 났다"를 막는다.
   같은 층 안에서만 본다 — 페이지 규칙은 context 규칙을 이기지만, 그것은 의도된 층 구조다(Round 63). */
function assertNotShadowed(state, target, layer) {
  for (const entry of state.rules) {
    if (entry.layer !== layer) continue;
    if (targetCovers(entry.target, target)) continue; // 새 규칙이 같거나 좁다 — 정상
    if (targetCovers(target, entry.target)) {
      throw new TypeError(
        `route: 넓은 규칙 ${JSON.stringify(target.spec)} 를 좁은 규칙 ${JSON.stringify(entry.target.spec)} 뒤에 걸면 ` +
        "좁은 규칙이 조용히 가려집니다 — 넓은 규칙을 먼저 거세요"
      );
    }
  }
}

/* handler 에 넘길 라우트 — `fallback()`·`fulfill()`·`abort()` 를 세고 나머지는 원래 라우트 그대로
   위임한다. Proxy 가 어려운 환경(구형 엔진)이면 원래 라우트를 그대로 준다(계수만 포기).

   Round 64 — 예전에는 `answered = calls - fallbacks` 로 셌다. 그 식은 **아직 답하지 않은** 요청
   (지연 응답·동시 요청)을 "답했다"로 세므로, 동시에 들어온 두 요청에서 폴백 계수가 경합하면
   장부가 사실과 다른 답을 준다. 이제 답한 순간(fulfill·abort·continue_)과 넘긴 순간(fallback)을
   따로 세고, 둘 다 아닌 요청은 `inFlight` 로 남긴다. */
function tracedRoute(route, entry, settle, markResolved) {
  const answer = (prop) => function (...args) {
    entry.answered += 1;
    if (markResolved) markResolved();
    if (settle) settle();
    return route[prop](...args);
  };
  try {
    return new Proxy(route, {
      get(target, prop) {
        if (prop === "fallback") {
          return function (...args) {
            entry.fallbacks += 1;
            if (markResolved) markResolved();
            if (settle) settle();
            return target.fallback(...args);
          };
        }
        if ((prop === "fulfill" || prop === "abort" || prop === "continue_") && typeof target[prop] === "function") {
          return answer(prop);
        }
        const value = target[prop];
        return typeof value === "function" ? value.bind(target) : value;
      }
    });
  } catch {
    return route;
  }
}

/* 등록 하나 = 장부 항목 하나. handler 는 원본을 남기고, 감싼 함수를 Playwright 에 건다.
   `meta.remaining()` 이 있으면 그 규칙이 몇 번 더 답할 수 있는지(`주입 실패의 남은 횟수`)를 장부가 읽는다. */
function makeEntry({ target, pattern, handler, layer, meta }) {
  const entry = {
    target, pattern, handler, layer, meta: meta || null,
    /* `stalled` — 요청이 왔고 핸들러도 끝났는데 fulfill·abort·continue_·fallback 어느 것도
       부르지 않은 횟수(Round 65). 그 요청은 Playwright 안에서 답을 못 받은 채 남는다. */
    calls: 0, answered: 0, fallbacks: 0, inFlight: 0, inFlightSince: 0, stalled: 0, firstAt: 0, lastAt: 0,
    wrapped: typeof handler === "function" ? null : handler
  };
  if (typeof handler !== "function") return entry;
  entry.wrapped = function wrappedRoute(route, request) {
    entry.calls += 1;
    entry.inFlight += 1;
    entry.lastAt = Date.now();
    if (!entry.inFlightSince) entry.inFlightSince = entry.lastAt;
    if (!entry.firstAt) entry.firstAt = entry.lastAt;
    /* 한 요청은 한 번만 '정리'된다 — fulfill 뒤 fallback 처럼 둘 다 부르는 핸들러도 inFlight 가 음수가 되지 않게.
       Round 65 — 정리 시점에 답도 폴백도 없었으면 `stalled` 로 센다. 핸들러가 조용히 반환하거나
       던진 요청은 영원히 답이 없는데, 예전에는 inFlight 만 0 으로 돌아가 "정상 종료"와 구분되지 않았다. */
    let settled = false;
    let resolved = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      entry.inFlight = Math.max(0, entry.inFlight - 1);
      if (!entry.inFlight) entry.inFlightSince = 0;
      if (!resolved) entry.stalled += 1;
    };
    const markResolved = () => { resolved = true; };
    let result;
    try {
      result = handler.call(this, tracedRoute(route, entry, settle, markResolved), request);
    } catch (error) {
      settle();
      throw error;
    }
    if (result && typeof result.then === "function") {
      return result.then(
        (value) => { settle(); return value; },
        (error) => { settle(); throw error; }
      );
    }
    settle();
    return result;
  };
  return entry;
}

function remainingOf(entry) {
  try {
    if (entry.meta && typeof entry.meta.remaining === "function") {
      const value = Number(entry.meta.remaining());
      return Number.isFinite(value) ? value : null;
    }
  } catch {
    return null;
  }
  return null;
}

/* `unroute(pattern, handler)` — 등록 때 감싼 함수를 찾아 넘긴다. 원본 핸들러로 불러도 지워진다. */
function wrappedForUnroute(state, pattern, handler) {
  if (handler === undefined) return handler;
  for (const entry of state.rules) {
    if (!samePattern(entry.pattern, pattern)) continue;
    if (entry.handler === handler || entry.wrapped === handler) return entry.wrapped;
  }
  return handler;
}

/**
 * 페이지·context 의 `route`/`unroute` 를 감싸 실제 등록을 장부에 남긴다. 여러 번 불러도 한 번만 감싼다.
 *
 * Round 62 — `{ state }` 를 주면 같은 장부를 쓴다. 페이지와 context 는 규칙이 서로 다른 층에 걸리지만
 * (페이지 규칙이 context 규칙을 이긴다), 어느 층이 어느 층을 가리는지는 **같은 장부**라야 계산된다.
 * `newOfficePage` 는 페이지를 만들자마자 context 장부를 페이지에 넘겨, 도우미보다 **먼저** 건
 * `page.route` 까지 한 장부에 남긴다. 각 항목의 `layer` 가 층을 구분한다(Round 63).
 */
export function instrumentRoutes(scope, { state: shared } = {}) {
  if (!scope || typeof scope.route !== "function") return scope;
  if (PATCHED.has(scope)) return scope;
  const state = shared || stateFor(scope);
  if (shared) REGISTRY.set(scope, shared);
  const layer = scopeLayer(scope);
  const originalRoute = scope.route.bind(scope);
  const originalUnroute = typeof scope.unroute === "function" ? scope.unroute.bind(scope) : null;
  state.installed = true;
  ORIGINALS.set(scope, { route: originalRoute, unroute: originalUnroute });
  scope.route = async function trackedRoute(pattern, handler) {
    const target = patternTarget(pattern);
    const entry = makeEntry({ target, pattern, handler, layer });
    if (target) assertNotShadowed(state, target, layer);
    const result = await originalRoute(pattern, entry.wrapped);
    /* Round 65 — 판정 불가 규칙도 장부에 남긴다(예전에는 조용히 빠져 "장부에 없다"와 "걸지 않았다"가
       같아 보였다). 판정 가능한 규칙만 겹침·사슬 계산에 쓰고, 나머지는 `routeUndecidable()` 로 밝힌다. */
    state.rules.push(entry);
    return result;
  };
  if (originalUnroute) {
    scope.unroute = async function trackedUnroute(pattern, handler) {
      const result = await originalUnroute(pattern, wrappedForUnroute(state, pattern, handler));
      state.rules = state.rules.filter(
        (entry) => !(samePattern(entry.pattern, pattern) && (handler === undefined || entry.handler === handler || entry.wrapped === handler))
      );
      return result;
    };
  }
  PATCHED.add(scope);
  return scope;
}

/** 장부에 남기며 라우트를 건다. `target` 을 주면 패턴(함수·정규식) 대신 그 모양으로 판정한다. */
export async function trackRoute(scope, pattern, handler, { target, meta } = {}) {
  instrumentRoutes(scope);
  const state = stateFor(scope);
  const originals = originalsFor(scope);
  if (!originals) throw new TypeError("trackRoute: 라우트를 감싼 원본을 찾지 못했습니다");
  const resolved = target || patternTarget(pattern);
  const layer = scopeLayer(scope);
  const entry = makeEntry({ target: resolved, pattern, handler, layer, meta });
  if (resolved) assertNotShadowed(state, resolved, layer);
  const result = await originals.route(pattern, entry.wrapped);
  state.rules.push(entry);
  return result;
}

/** 이 scope 가 쓰는 장부 — 페이지에 공유할 때 꺼낸다(Round 62). */
export function routeState(scope) {
  return stateFor(scope);
}

/** 지금 장부에 있는 **판정 가능한** 규칙 모양 — 테스트·진단용. */
export function activeRouteTargets(scope) {
  return stateFor(scope).rules.filter((entry) => entry.target).map((entry) => entry.target);
}

/** 장부 항목 하나의 실행 흔적 — `routeTrace`·`routeUndecidable` 이 같은 모양을 쓴다. */
function entryTrace(entry) {
  return {
    spec: entry.target ? entry.target.spec : describePattern(entry.pattern),
    layer: entry.layer,
    calls: entry.calls,
    answered: entry.answered,
    fallbacks: entry.fallbacks,
    inFlight: entry.inFlight,
    inFlightSince: entry.inFlightSince,
    stalled: entry.stalled,
    remaining: remainingOf(entry),
    firstAt: entry.firstAt,
    lastAt: entry.lastAt,
  };
}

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

/* 층 순서 — Playwright 는 페이지 규칙을 context 규칙보다 먼저 보고, 같은 층에서는 **나중에 건**
   규칙을 먼저 본다. `routeChain` 이 그 순서를 장부에서 재구성한다. */
const LAYER_RANK = { page: 0, context: 1, browser: 2, other: 3 };

function targetMatches(target, url) {
  try {
    return matcherForTarget(target)(url);
  } catch {
    return false;
  }
}

/** URL 하나가 만나게 될 규칙 사슬 — `[{order, spec, layer, calls, answered, fallbacks, inFlight, remaining}]`.
 *
 *  Round 64 — 장부가 "무엇이 걸려 있나"만 답했고, "이 요청이 어느 규칙부터 만나는가"는 사람이
 *  등록 순서를 세어 추정해야 했다. 폴백 사슬이 길어지면(페이지 규칙 → context 규칙) 어느 규칙이
 *  답했는지 사후에만 알 수 있었으므로, URL 을 주면 그 사슬을 **순서대로** 돌려준다.
 *  판정할 수 없는 규칙(정규식·함수·파일 글롭)은 사슬에 올리지 않는다(추측하지 않는다). */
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
