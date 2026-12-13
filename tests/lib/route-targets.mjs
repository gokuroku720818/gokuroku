/* 경로 규칙 모양 — 실패 주입(`failure.mjs`)과 라우트 장부(`route-registry.mjs`)가 함께 쓴다 (Round 61).

   Round 60 까지 이 세 함수는 `failure.mjs` 안에 있었고, 장부도 그 파일 안에만 있었다. 라우트 장부가
   `office-mocks.mjs` 의 라우트까지 보려면 두 모듈이 서로를 부르지 않아야 해서, 순수 계산인 이 파일을
   아래에 두고 양쪽이 가져다 쓴다. 공개 이름(`failureTarget`·`matcherForTarget`·`targetCovers`)과
   동작은 그대로다 — `failure.mjs` 가 다시 내보낸다.
*/

export const OFFICE_API_ORIGIN = "https://ai-debate-room-sub.onrender.com";

/* 경로 → target(origin·pathname·prefix) → match 함수. Playwright 의 glob 대신 URL 판정을 쓴다.
   `/api/office/events*` 같은 글롭은 `/api/office/events-archive` 까지 삼킨다 — 실패가 엉뚱한
   경로로 새는 것을 막으려고 경로를 **정확히** 비교하고, 접미사가 필요하면 옵션으로 밝힌다. */
export function failureTarget(path, { origin = OFFICE_API_ORIGIN, prefix = false } = {}) {
  const text = String(path || "").trim();
  if (!text) throw new TypeError("injectFailure: 경로가 필요합니다(예: \"/api/office/events\")");
  /* 정적 서버처럼 포트를 모르는 경로는 "**" 로 시작한다 — 경로 끝만 본다. */
  if (text.startsWith("**")) {
    const suffix = "/" + text.split("*").join("").replace(/^\/+/, "");
    return { kind: "suffix", origin: null, pathname: suffix, prefix: true, spec: text };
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
  return { kind: "url", origin: target.origin, pathname, prefix: matchesPrefix, spec: text };
}

export function matcherForTarget(target) {
  if (target.kind === "suffix") {
    return (url) => url.pathname === target.pathname || url.pathname.endsWith(target.pathname);
  }
  /* Round 65 — 정규식 패턴은 Playwright 처럼 **전체 URL 문자열**에 시험한다. `g`·`y` 플래그는
     `test()` 가 `lastIndex` 를 옮기므로 앞뒤로 되돌려 다음 판정이 첫 위치에서 시작하게 한다. */
  if (target.kind === "regex") {
    return (url) => {
      const pattern = target.pattern;
      const text = url.href;
      pattern.lastIndex = 0;
      const matched = pattern.test(text);
      pattern.lastIndex = 0;
      return matched;
    };
  }
  return (url) => {
    if (url.origin !== target.origin) return false;
    return target.prefix ? url.pathname.startsWith(target.pathname) : url.pathname === target.pathname;
  };
}

/** `a` 가 `b` 의 모든 URL 을 받는가 — 넓은 규칙이 좁은 규칙을 가리는지 판정한다.
 *  정규식은 포함 관계를 계산할 수 없다 — 같은 객체일 때만 참으로 본다(추측으로 막지 않는다). */
export function targetCovers(a, b) {
  if (a.kind === "regex" || b.kind === "regex") return a === b;
  if (a.kind === "suffix") return b.pathname.endsWith(a.pathname);
  if (b.kind === "suffix") return false;
  if (a.origin !== b.origin) return false;
  return a.prefix ? b.pathname.startsWith(a.pathname) : b.pathname === a.pathname;
}
