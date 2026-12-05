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
 */

import { OFFICE_API_ORIGIN } from "./office-mocks.mjs";

const CORS = { "access-control-allow-origin": "*" };
const JSON_TYPE = "application/json; charset=utf-8";
export const ABORT_CODES = [
  "aborted", "internetdisconnected", "failed", "timedout",
  "connectionrefused", "connectionreset", "connectionclosed"
];

/* 경로 → match 함수. Playwright 의 glob 대신 URL 판정을 쓴다.
   `/api/office/events*` 같은 글롭은 `/api/office/events-archive` 까지 삼킨다 — 실패가 엉뚱한
   경로로 새는 것을 막으려고 경로를 **정확히** 비교하고, 접미사가 필요하면 옵션으로 밝힌다. */
export function failureMatcher(path, { origin = OFFICE_API_ORIGIN, prefix = false } = {}) {
  const text = String(path || "").trim();
  if (!text) throw new TypeError("injectFailure: 경로가 필요합니다(예: \"/api/office/events\")");
  /* 정적 서버처럼 포트를 모르는 경로는 "**" 로 시작한다 — 경로 끝만 본다. */
  if (text.startsWith("**")) {
    const suffix = "/" + text.split("*").join("").replace(/^\/+/, "");
    return (url) => url.pathname === suffix || url.pathname.endsWith(suffix);
  }
  let target;
  if (/^https?:\/\//i.test(text)) {
    target = new URL(text.replace(/\*+$/, ""));
  } else {
    target = new URL(text.startsWith("/") ? text : `/${text}`, origin);
  }
  const pathname = target.pathname.replace(/\*+$/, "");
  /* `https://script.google.com` 처럼 origin 만 준 경우는 그 origin 의 모든 경로가 대상이다. */
  const matchesPrefix = prefix || /\*+$/.test(text) || pathname === "/";
  return (url) => {
    if (url.origin !== target.origin) return false;
    return matchesPrefix ? url.pathname.startsWith(pathname) : url.pathname === pathname;
  };
}

function normalizeBody(body, status) {
  if (body === undefined) return { ok: false, error: status >= 500 ? "injected_failure" : "injected" };
  if (typeof body === "function") return body;
  return body;
}

/**
 * 경로 하나에 실패를 주입한다.
 *
 * @param {import("playwright").Page} page
 * @param {string} path `/api/office/...` · 전체 URL · 접미사 `**`(그 경로로 시작하는 모든 요청)
 * @param {object} [options]
 *   - `status` 실패 상태 코드(기본 500). `abort` 를 주면 무시된다.
 *   - `abort` `true`("failed") 또는 Playwright 오류 코드 문자열 — 요청 자체를 끊는다
 *   - `body` 응답 본문(객체·문자열·함수(ctx)). 기본 `{ ok:false, error:"injected_failure" }`
 *   - `contentType` 기본 `application/json; charset=utf-8`
 *   - `headers` CORS 위에 덧붙인다
 *   - `times` 몇 번까지 실패시킬지(기본 무한). 다 쓰면 `route.fallback()` 으로 공용 목이 이어 받는다
 *   - `delayMs` 응답 전 지연(느린 서버 시나리오)
 *   - `passThrough` 지연만 주고 응답은 뒤에 걸린 공용 목에 맡긴다(`route.fallback`) — "느린 성공"
 *   - `origin` 상대 경로의 기준(기본 오피스 API)
 *
 * @returns {{ count: number, restore: () => Promise<void>, seen: () => number }}
 */
export async function injectFailure(page, path, options = {}) {
  if (!page || typeof page.route !== "function") {
    throw new TypeError("injectFailure: Playwright page 가 필요합니다");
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
  const matcher = failureMatcher(path, { origin, prefix });
  const state = { count: 0 };
  const handler = async (route) => {
    if (state.count >= times) {
      /* 주입이 끝났다 — 뒤에 걸린 공용 목이 이 요청을 처리한다. */
      await route.fallback();
      return;
    }
    state.count += 1;
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    if (passThrough) {
      /* "느린 성공" — 응답 내용은 공용 목이 정한다. */
      await route.fallback();
      return;
    }
    if (abortCode) {
      await route.abort(abortCode);
      return;
    }
    const resolved = normalizeBody(body, status);
    const payload = typeof resolved === "function" ? resolved({ route, url: new URL(route.request().url()) }) : resolved;
    await route.fulfill({
      status,
      contentType,
      headers: { ...CORS, ...headers },
      body: typeof payload === "string" ? payload : JSON.stringify(payload)
    });
  };
  await page.route(matcher, handler);
  return {
    get count() { return state.count; },
    seen: () => state.count,
    restore: async () => {
      if (typeof page.unroute === "function") await page.unroute(matcher, handler);
    }
  };
}

/* 여러 경로를 한 번에 — `{ "/api/office/events": { status: 500 }, ... }` */
export async function injectFailures(page, entries, options = {}) {
  const controls = [];
  for (const [path, entry] of Object.entries(entries || {})) {
    controls.push(await injectFailure(page, path, { ...options, ...entry }));
  }
  return {
    controls,
    seen: (key) => controls[key]?.seen?.() ?? 0,
    restore: async () => {
      for (const control of controls.reverse()) await control.restore();
    }
  };
}
