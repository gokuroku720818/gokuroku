/* 라우트 등록 장부 — "이 페이지에 지금 어떤 규칙이 걸려 있나"를 한 곳에 모은다 (Round 61).

   Round 60 은 `injectFailure` 안에만 장부(`ACTIVE_RULES`)를 두었다. 그래서 **테스트가 직접 건**
   `page.route(...)` 는 장부에 없었고, 그 위에 실패 규칙을 얹으면 Playwright 의 "나중 규칙이 먼저"
   규칙 때문에 어느 쪽이 답하는지 계산할 수 없었다.

     await mockOfficeRoutes(page, {...});            // 넓은 origin 규칙 — 장부에 없음
     await page.route(`${OFFICE}/api/office/events`, ...);  // 좁은 규칙 — 장부에 없음
     await injectFailure(page, "/api/office/events", { status: 500 });
       // 겹침을 몰라 통과 → 실패가 좁은 규칙에서 나는지 주입 규칙에서 나는지 알 수 없다

   이제 도우미가 페이지(또는 context)의 `route`/`unroute` 를 **한 번만** 감싸, 실제로 등록된
   문자열 글롭을 규칙 모양(`failureTarget`)으로 바꿔 장부에 남긴다. 장부는 페이지마다 따로 있고
   (WeakMap), `unroute` 로 지운 규칙은 장부에서도 지운다.

   판정하지 않는 것 — 정규식·함수 패턴, URL 이 아닌 상대 글롭(`**\/*.png` 등 파일 패턴). 그런 규칙은
   "무엇을 받는지" 계산할 수 없으므로 장부에 올리지 않는다(추측으로 막지 않는다). 대신 도우미보다
   **먼저** 걸린 규칙은 도우미가 보기 전이라 장부에 없다 — e2e 는 `mockOfficeRoutes` 를 먼저 부른다.
*/

import { failureTarget, targetCovers } from "./route-targets.mjs";

export { failureTarget, matcherForTarget, targetCovers } from "./route-targets.mjs";

export const OFFICE_API_ORIGIN = "https://ai-debate-room-us.onrender.com";

/* 문자열 글롭 → 규칙 모양. 판정할 수 없으면 null. */
export function patternTarget(pattern, options = {}) {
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

const REGISTRY = new WeakMap();
const PATCHED = new WeakSet();

function stateFor(scope) {
  let state = REGISTRY.get(scope);
  if (!state) {
    state = { rules: [], installed: false, originalRoute: null, originalUnroute: null };
    REGISTRY.set(scope, state);
  }
  return state;
}

function samePattern(a, b) {
  return a === b || (typeof a === "string" && typeof b === "string" && a === b);
}

/* 새 규칙이 기존 규칙을 가리는가 — 나중 규칙이 먼저 답하므로, 새 규칙이 더 넓으면 기존 좁은
   규칙은 영원히 답하지 못한다. 그 상황을 등록 시점에 던져 "카운터는 0 인데 실패는 났다"를 막는다. */
function assertNotShadowed(state, target) {
  for (const entry of state.rules) {
    if (targetCovers(entry.target, target)) continue; // 새 규칙이 같거나 좁다 — 정상
    if (targetCovers(target, entry.target)) {
      throw new TypeError(
        `route: 넓은 규칙 ${JSON.stringify(target.spec)} 를 좁은 규칙 ${JSON.stringify(entry.target.spec)} 뒤에 걸면 ` +
        "좁은 규칙이 조용히 가려집니다 — 넓은 규칙을 먼저 거세요"
      );
    }
  }
}

/** 페이지·context 의 `route`/`unroute` 를 감싸 실제 등록을 장부에 남긴다. 여러 번 불러도 한 번만 감싼다. */
export function instrumentRoutes(scope) {
  if (!scope || typeof scope.route !== "function") return scope;
  if (PATCHED.has(scope)) return scope;
  const state = stateFor(scope);
  const originalRoute = scope.route.bind(scope);
  const originalUnroute = typeof scope.unroute === "function" ? scope.unroute.bind(scope) : null;
  state.installed = true;
  state.originalRoute = originalRoute;
  state.originalUnroute = originalUnroute;
  scope.route = async function trackedRoute(pattern, handler) {
    const target = patternTarget(pattern);
    if (target) assertNotShadowed(state, target);
    const result = await originalRoute(pattern, handler);
    if (target) state.rules.push({ target, pattern, handler });
    return result;
  };
  if (originalUnroute) {
    scope.unroute = async function trackedUnroute(pattern, handler) {
      const result = await originalUnroute(pattern, handler);
      state.rules = state.rules.filter(
        (entry) => !(samePattern(entry.pattern, pattern) && (handler === undefined || entry.handler === handler))
      );
      return result;
    };
  }
  PATCHED.add(scope);
  return scope;
}

/** 장부에 남기며 라우트를 건다. `target` 을 주면 패턴(함수·정규식) 대신 그 모양으로 판정한다. */
export async function trackRoute(scope, pattern, handler, { target } = {}) {
  instrumentRoutes(scope);
  const state = stateFor(scope);
  const resolved = target || patternTarget(pattern);
  if (resolved) assertNotShadowed(state, resolved);
  const result = await state.originalRoute(pattern, handler);
  if (resolved) state.rules.push({ target: resolved, pattern, handler });
  return result;
}

/** 지금 장부에 있는 규칙 모양 — 테스트·진단용. */
export function activeRouteTargets(scope) {
  return stateFor(scope).rules.map((entry) => entry.target);
}
