/* 라우트 **기록** — 실제 등록·해제와 실행 흔적(inFlight·stalled) (Round 66 분리).

   Round 61~65 의 `route-registry.mjs` 에서 장부 상태와 등록 감싸기만 떼어 냈다. 판정(패턴 해석)은
   `route-pattern.mjs`, 사슬·리포트는 `route-report.mjs` 가 맡는다. 이 파일은 "무엇이 걸렸고 무엇이
   답했나"를 기록할 뿐, 사슬 순서를 계산하지 않는다(기록과 리포트의 경계).
   공개 입구는 여전히 `route-registry.mjs` 하나다.

   여기 남는 규칙 (Round 61~65 그대로):
   - 장부는 scope 마다 있고(WeakMap), `unroute` 로 지운 규칙은 장부에서도 지운다.
   - `newOfficePage` 는 context 장부를 page 와 공유한다(Round 62).
   - 층(layer)이 다른 규칙은 겹침 판정을 하지 않는다(Round 63).
   - handler 는 프록시 라우트를 받아 `fallback()` 호출을 세고, 답한 순간(fulfill·abort·continue_)과
     넘긴 순간(fallback)을 따로 센다. 둘 다 아닌 채 끝난 요청은 `stalled` 다(Round 64~65).
*/

import { patternTarget, describePattern, samePattern, scopeLayer } from "./route-pattern.mjs";
import { targetCovers } from "./route-targets.mjs";

const REGISTRY = new WeakMap();
const PATCHED = new WeakSet();
/* 원래 `route`/`unroute` 는 **scope 마다** 다르다 — 장부(state)는 공유해도 이 둘은 공유하면 안 된다.
   Round 62 에서 페이지·context 가 장부를 공유하게 했을 때, 공유 state 에 마지막으로 감싼 scope 의
   originalRoute 를 덮어써 context 목이 페이지에 걸리는 사고가 났다(두 탭 테스트가 잠김). */
const ORIGINALS = new WeakMap();

export function stateFor(scope) {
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

export function remainingOf(entry) {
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
export function entryTrace(entry) {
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
