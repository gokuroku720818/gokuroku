/* 실패 주입 공용 헬퍼 — 500·429·회선 단절을 테스트마다 손으로 적지 않는다(Round 58).

   Round 57 까지 실패 시나리오는 파일마다 같은 네 줄을 복사해 갖고 있었다.

     await page.route("https://script.google.com/**", route => route.fulfill({
       status: 500,
       contentType: "application/json; charset=utf-8",
       headers: { "access-control-allow-origin": "*" },
       body: JSON.stringify({ ok: false })
     }));

   1. CORS 헤더를 빠뜨리면 브라우저가 응답을 버려, 테스트가 보는 실패가 "서버가 500"이 아니라
      "요청이 막혔다"가 된다(원인이 제품이 아니라 목서버인 실패).
   2. `contentType`·`body` 문자열화를 각자 적다 보면 `body: { ok:false }`(객체)를 그대로 넘겨
      응답 본문이 `[object Object]` 가 되는 사고가 난다.
   3. 무엇을 몇 번 실패시켰는지가 지역 변수(`let failEvents = false`)로 흩어져, "실패 뒤 성공"
      시나리오마다 토글 코드가 붙는다.

   이제 `injectFailure(page, path, { status, abort, times, delayMs, body })` 한 줄이다.
   같은 라우트를 나중에 걸면 Playwright 규칙상 **나중 것이 먼저** 이기므로, 공용 목을 건 뒤에
   부르면 그 경로만 실패한다. `times` 를 다 쓰면 `route.fallback()` 으로 공용 목이 이어 받는다
   (예: 한 번 500, 그다음 성공).

   Round 59 — "실패 뒤 성공"을 세는 방식을 넓힌다.

   - **`sequence`** — 요청마다 다른 답을 차례로 준다. `[500, 200]` 처럼 상태 코드 배열이거나,
     `["pass", { status: 503, delayMs: 80 }, { status: 500, times: 2 }]` 처럼 객체 배열이다.
     숫자는 상태 코드이고 **400 미만은 성공 회복**이라 본문은 공용 목이 정한다(`[500, 200]` = 한 번
     실패 뒤 정상). `"pass"`/`"through"` 도 공용 목에 넘김. 객체의 `times` 는 그 단계 반복.
     시퀀스를 다 쓰면 그 뒤 요청은 공용 목이 받는다(무한 실패를 원하면 마지막에 `{ status: 500 }`).
   - **경로별 소진 카운터** — `path` 에 배열을 주면 경로마다 자기 카운터·시퀀스를 갖는다.
     `injectFailure(page, ["/api/office/status", "/api/office/events"], { times: 1 })` 는 두 경로를
     **각각 한 번씩** 실패시킨다(한 카운터를 나눠 쓰지 않는다). 경로별 소진은 `counts`/`seen(path)`.
   - **닫힌 페이지** — 응답 대기 중 테스트가 페이지를 닫으면 `route.fulfill` 이 던진다. 그 예외는
     테스트가 만든 상태이므로 `settleRoute` 가 삼킨다(페이지가 살아 있으면 그대로 던진다).
 */

import {
  OFFICE_API_ORIGIN, failureTarget, matcherForTarget, routeChain, routeTrace, targetCovers, trackRoute
} from "./route-registry.mjs";
import { settleRoute } from "./page-gone.mjs";

/* 경로 모양 계산은 `route-targets.mjs` 로 옮겼고(Round 61), 예전 이름은 그대로 다시 내보낸다. */
export { failureTarget, matcherForTarget, targetCovers } from "./route-registry.mjs";

const CORS = { "access-control-allow-origin": "*" };
const JSON_TYPE = "application/json; charset=utf-8";
export { OFFICE_API_ORIGIN };
export const ABORT_CODES = [
  "aborted", "internetdisconnected", "failed", "timedout",
  "connectionrefused", "connectionreset", "connectionclosed"
];
/* 시퀀스 객체 단계에서 쓸 수 있는 키 — 오타(`stat`·`delay`)를 조용히 무시하지 않는다. */
const STEP_KEYS = new Set(["status", "abort", "body", "contentType", "headers", "delayMs", "passThrough", "times"]);

/* Round 60 — 경로 문자열을 match 함수로만 만들면 "이 규칙이 저 규칙을 가리는가"를 계산할 수 없다.
   그래서 먼저 모양(`failureTarget`)으로 바꾸고, 겹침 판정은 그 모양끼리 한다.

   Round 61 — 등록 장부가 `failure.mjs` 밖(`route-registry.mjs`)으로 나갔다. 이제 테스트가 직접 건
   `page.route` 와 공용 목(`mockOfficeRoutes`)까지 같은 장부에 남아, 어느 규칙이 어느 규칙을 가리는지
   주입 시점에 계산한다. */
export function failureMatcher(path, { origin = OFFICE_API_ORIGIN, prefix = false } = {}) {
  return matcherForTarget(failureTarget(path, { origin, prefix }));
}

function normalizeBody(body, status) {
  if (body === undefined) return { ok: false, error: status >= 500 ? "injected_failure" : "injected" };
  if (typeof body === "function") return body;
  return body;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/* 시퀀스 한 단계 → `{ status, abort, body, contentType, headers, delayMs, passThrough, times }`.
   `times` 는 그 단계를 몇 번 반복할지다(기본 1). 모르는 키·잘못된 값은 던진다.
   숫자(또는 본문 없는 객체)의 400 미만 상태 코드는 **성공 회복**이다 — 그 요청은 공용 목이
   본문을 정하게 넘긴다(`[500, 200]` = 한 번 실패 뒤 정상). 직접 본문을 주려면 `body` 를 적는다. */
export function normalizeSequenceStep(raw, index = 0) {
  const where = `injectFailure: sequence[${index}]`;
  if (typeof raw === "number") {
    if (!Number.isInteger(raw) || raw < 100 || raw > 599) {
      throw new TypeError(`${where} 상태 코드는 100~599 정수입니다 (받은 값: ${raw})`);
    }
    return raw < 400 ? { status: raw, passThrough: true, times: 1 } : { status: raw, times: 1 };
  }
  if (raw === "pass" || raw === "through") return { passThrough: true, times: 1 };
  if (!isPlainObject(raw)) {
    throw new TypeError(`${where} 는 상태 코드 숫자, "pass", 또는 객체여야 합니다 (받은 값: ${JSON.stringify(raw)})`);
  }
  for (const key of Object.keys(raw)) {
    if (!STEP_KEYS.has(key)) {
      throw new TypeError(`${where} 에 모르는 키 ${JSON.stringify(key)} — 쓸 수 있는 키: ${[...STEP_KEYS].join(", ")}`);
    }
  }
  const step = { times: 1 };
  if (raw.status !== undefined) {
    if (!Number.isInteger(raw.status) || raw.status < 100 || raw.status > 599) {
      throw new TypeError(`${where}.status 는 100~599 정수입니다 (받은 값: ${raw.status})`);
    }
    step.status = raw.status;
  }
  if (raw.abort !== undefined) {
    if (raw.abort !== true && typeof raw.abort !== "string") {
      throw new TypeError(`${where}.abort 는 true 또는 오류 코드 문자열입니다 (받은 값: ${raw.abort})`);
    }
    const code = raw.abort === true ? "failed" : raw.abort;
    if (!ABORT_CODES.includes(code)) {
      throw new TypeError(`${where}.abort: 알 수 없는 코드 ${code} — ${ABORT_CODES.join(", ")}`);
    }
    step.abort = code;
  }
  for (const key of ["body", "contentType", "headers"]) {
    if (raw[key] !== undefined) step[key] = raw[key];
  }
  if (step.headers !== undefined && !isPlainObject(step.headers)) {
    throw new TypeError(`${where}.headers 는 객체여야 합니다 (받은 값: ${JSON.stringify(step.headers)})`);
  }
  if (step.contentType !== undefined && typeof step.contentType !== "string") {
    throw new TypeError(`${where}.contentType 은 문자열이어야 합니다 (받은 값: ${JSON.stringify(step.contentType)})`);
  }
  if (raw.passThrough !== undefined) step.passThrough = Boolean(raw.passThrough);
  if (raw.delayMs !== undefined) {
    if (typeof raw.delayMs !== "number" || !Number.isFinite(raw.delayMs) || raw.delayMs < 0) {
      throw new TypeError(`${where}.delayMs 는 0 이상의 유한한 숫자입니다 (받은 값: ${raw.delayMs})`);
    }
    step.delayMs = raw.delayMs;
  }
  if (raw.times !== undefined) {
    if (!Number.isInteger(raw.times) || raw.times < 1) {
      throw new TypeError(`${where}.times 는 1 이상의 정수입니다 (받은 값: ${raw.times})`);
    }
    step.times = raw.times;
  }
  /* 본문을 스스로 정하지 않은 400 미만 단계는 공용 목에 넘긴다 — `[500, 200]` 의 200 은
     "회복(정상 응답)"이지 빈 `{ok:false}` 가 아니다. */
  if (step.passThrough === undefined && step.status !== undefined && step.status < 400 &&
      step.body === undefined && step.abort === undefined) {
    step.passThrough = true;
  }
  return step;
}

/**
 * 경로 하나(또는 여러 경로)에 실패를 주입한다.
 *
 * @param {import("playwright").Page} page
 * @param {string|string[]} path `/api/office/...` · 전체 URL · 접미사 `**`(그 경로로 시작하는 모든 요청).
 *   배열이면 경로마다 소진 카운터를 따로 둔다(각자 `times`/`sequence` 를 처음부터 쓴다).
 * @param {object} [options]
 *   - `status` 실패 상태 코드(기본 500). `abort` 를 주면 무시된다.
 *   - `abort` `true`("failed") 또는 Playwright 오류 코드 문자열 — 요청 자체를 끊는다
 *   - `body` 응답 본문(객체·문자열·함수(ctx)). 기본 `{ ok:false, error:"injected_failure" }`
 *   - `contentType` 기본 `application/json; charset=utf-8`
 *   - `headers` CORS 위에 덧붙인다
 *   - `times` 몇 번까지 실패시킬지(기본 무한). 다 쓰면 `route.fallback()` 으로 공용 목이 이어 받는다
 *   - `sequence` 요청마다 다른 답 — 상태 코드 숫자·`"pass"`·객체(`times` 로 반복)의 배열. `times` 와 함께 쓸 수 없다.
 *     400 미만 상태 코드는 성공 회복(공용 목이 본문을 정함), 직접 본문을 주려면 `body` 를 적는다
 *   - `delayMs` 응답 전 지연(느린 서버 시나리오)
 *   - `passThrough` 지연만 주고 응답은 뒤에 걸린 공용 목에 맡긴다(`route.fallback`) — "느린 성공"
 *   - `origin` 상대 경로의 기준(기본 오피스 API)
 *
 * @returns {{ count: number, counts: Record<string, number>, seen: (path?: string) => number, restore: () => Promise<void> }}
 */
export async function injectFailure(page, path, options = {}) {
  if (!page || typeof page.route !== "function") {
    throw new TypeError("injectFailure: Playwright page 가 필요합니다");
  }
  const paths = (Array.isArray(path) ? path : [path]).map((item) => String(item ?? "").trim());
  if (!paths.length || paths.some((item) => !item)) {
    throw new TypeError("injectFailure: 경로가 필요합니다(예: \"/api/office/events\")");
  }
  if (new Set(paths).size !== paths.length) {
    throw new TypeError(`injectFailure: 같은 경로가 두 번 들어 있습니다 — ${paths.join(", ")}`);
  }
  const {
    status = 500,
    abort = false,
    body,
    contentType = JSON_TYPE,
    headers = {},
    times = Infinity,
    delayMs = 0,
    passThrough = false,
    sequence,
    origin,
    prefix
  } = options || {};
  if (abort && abort !== true && typeof abort !== "string") {
    throw new TypeError(`injectFailure: abort 는 true 또는 오류 코드 문자열입니다 (받은 값: ${abort})`);
  }
  /* `abort: true` 는 "회선이 끊겼다"로 읽히는 기본 코드다. */
  const abortCode = abort === true ? "failed" : abort;
  if (typeof abortCode === "string" && !ABORT_CODES.includes(abortCode)) {
    throw new TypeError(`injectFailure: 알 수 없는 abort 코드 ${abortCode} — ${ABORT_CODES.join(", ")}`);
  }
  if (!(times === Infinity || (Number.isInteger(times) && times > 0))) {
    throw new TypeError(`injectFailure: times 는 1 이상의 정수 또는 Infinity 입니다 (받은 값: ${times})`);
  }
  if (delayMs !== 0 && (typeof delayMs !== "number" || !Number.isFinite(delayMs) || delayMs < 0)) {
    throw new TypeError(`injectFailure: delayMs 는 0 이상의 유한한 숫자입니다 (받은 값: ${delayMs})`);
  }
  if (sequence !== undefined && times !== Infinity) {
    throw new TypeError("injectFailure: sequence 와 times 는 함께 쓸 수 없습니다 — 반복은 단계 객체의 times 로 적으세요");
  }
  let steps;
  if (sequence !== undefined) {
    if (!Array.isArray(sequence) || !sequence.length) {
      throw new TypeError("injectFailure: sequence 는 비어 있지 않은 배열이어야 합니다");
    }
    steps = sequence.map((raw, index) => normalizeSequenceStep(raw, index));
  }
  const base = { status, abort: abortCode, body, contentType, headers, delayMs, passThrough };

  const matchers = paths.map((item) => matcherForTarget(failureTarget(item, { origin, prefix })));
  const targets = paths.map((item) => failureTarget(item, { origin, prefix }));
  const states = paths.map(() => ({ count: 0, index: 0, repeat: 0 }));

  /* 이 경로가 쓸 다음 단계 — 없으면 null(공용 목이 받는다). */
  const nextStep = (state) => {
    if (!steps) return state.count >= times ? null : base;
    while (state.index < steps.length) {
      const step = steps[state.index];
      if (state.repeat < step.times) {
        state.repeat += 1;
        return step;
      }
      state.index += 1;
      state.repeat = 0;
    }
    return null;
  };

  const handlerFor = (state) => async (route) => {
    const step = nextStep(state);
    if (!step) {
      await settleRoute(route, () => route.fallback());
      return;
    }
    state.count += 1;
    const delay = step.delayMs === undefined ? 0 : step.delayMs;
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    if (step.passThrough) {
      await settleRoute(route, () => route.fallback());
      return;
    }
    if (step.abort) {
      await settleRoute(route, () => route.abort(step.abort));
      return;
    }
    const stepStatus = step.status === undefined ? status : step.status;
    await settleRoute(route, async () => {
      const resolved = normalizeBody(step.body === undefined ? body : step.body, stepStatus);
      const payload = typeof resolved === "function"
        ? resolved({ route, url: new URL(route.request().url()) })
        : resolved;
      await route.fulfill({
        status: stepStatus,
        contentType: step.contentType || contentType,
        headers: { ...CORS, ...headers, ...(step.headers || {}) },
        body: typeof payload === "string" ? payload : JSON.stringify(payload)
      });
    });
  };

  /* 이 규칙이 앞으로 몇 번 더 답할 수 있는가 — 사슬(`chain`)이 "지금이면 어느 규칙이 답하나"를
     숫자로 보여 준다(Round 64). 무한(`Infinity`)은 null 로 내보낸다(숫자가 아님). */
  const remainingFor = (state) => {
    if (!steps) {
      if (state.count >= times) return 0;
      return times === Infinity ? null : times - state.count;
    }
    let left = 0;
    for (let index = state.index; index < steps.length; index += 1) {
      const step = steps[index];
      const used = index === state.index ? state.repeat : 0;
      left += Math.max(0, step.times - used);
    }
    return left;
  };

  const handlers = states.map((state) => handlerFor(state));
  for (let index = 0; index < matchers.length; index += 1) {
    /* 장부에 남기며 건다 — 테스트가 직접 건 규칙까지 같은 장부에서 겹침을 본다(Round 61). */
    const state = states[index];
    await trackRoute(page, matchers[index], handlers[index], {
      target: targets[index],
      meta: { remaining: () => remainingFor(state) }
    });
  }
  /* Round 63 — 이 주입이 실제로 답했는지·폴백했는지. `times` 를 다 쓰면 `route.fallback()` 으로
     공용 목이 답하므로, "실패 카운터는 0 인데 요청은 갔다"를 사슬로 확인할 수 있다. */
  const trace = () => routeTrace(page).filter((entry) => targets.some((target) => entry.spec === target.spec));
  /* URL 하나의 사슬 — 페이지 규칙 → context 규칙 순서와 남은 횟수. 주입 규칙은 `injected: true` 로
     표시해, 공용 목이 앞에 서 있는지까지 한 줄씩 보인다(Round 64). */
  const chain = (url) => routeChain(page, url).map((entry) => ({
    ...entry,
    injected: targets.some((target) => entry.spec === target.spec)
  }));
  return {
    /* 경로별 소진 — 반환 시점의 값이 아니라 **읽는 시점**의 값이다(프록시). */
    get count() { return states.reduce((sum, state) => sum + state.count, 0); },
    trace,
    chain,
    get fallbacks() { return trace().reduce((sum, entry) => sum + entry.fallbacks, 0); },
    get answered() { return trace().reduce((sum, entry) => sum + entry.answered, 0); },
    get counts() {
      const now = {};
      for (let index = 0; index < paths.length; index += 1) now[paths[index]] = states[index].count;
      return now;
    },
    seen: (which) => {
      if (which === undefined) return states.reduce((sum, state) => sum + state.count, 0);
      const index = paths.indexOf(String(which).trim());
      return index === -1 ? 0 : states[index].count;
    },
    restore: async () => {
      if (typeof page.unroute !== "function") return;
      /* 장부 정리는 `page.unroute` 를 감싼 추적기가 한다(등록과 같은 입구). */
      for (let index = 0; index < matchers.length; index += 1) {
        await page.unroute(matchers[index], handlers[index]);
      }
    }
  };
}

/* 여러 경로를 한 번에 — `{ "/api/office/events": { status: 500 }, ... }` */
export async function injectFailures(page, entries, options = {}) {
  const controls = [];
  const order = [];
  for (const [path, entry] of Object.entries(entries || {})) {
    order.push(path);
    controls.push(await injectFailure(page, path, { ...options, ...entry }));
  }
  const byPath = (key) => {
    const index = order.indexOf(String(key).trim());
    return index === -1 ? 0 : controls[index].seen();
  };
  return {
    controls,
    seen: byPath,
    trace: () => controls.flatMap((control) => control.trace()),
    counts: () => Object.fromEntries(order.map((path) => [path, byPath(path)])),
    restore: async () => {
      for (const control of controls.reverse()) await control.restore();
    }
  };
}
