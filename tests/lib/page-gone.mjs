/* 라우트 목 처리 중 페이지가 닫힌 경우 — 테스트 실패로 새지 않게 (Round 59).

   `mockOfficeRoutes.tasks` 가 비동기 함수를 받게 되면서(Round 58) 테스트가 "늦게 오는 응답"을
   직접 만들 수 있게 됐다. 그런데 그 대기 중에 테스트가 페이지를 닫으면(요청 취소·창 닫힘 시나리오)
   Playwright 는 `route.fulfill`·`route.fallback`·`route.abort` 에서 예외를 던진다.

     Error: route.fulfill: Target page, context or browser has been closed

   이 예외는 **제품 결함이 아니라 테스트가 일부러 만든 상태**다. 잡지 않으면 라우트 핸들러의
   거부(rejection)가 테스트 프로세스 전체를 실패시켜, "페이지가 닫히면 화면이 조용히 멈춘다"를
   검증하려던 테스트가 정작 원인과 무관한 실패로 끝난다.

   그래서 라우트 처리 한 벌을 `settleRoute(route, work)` 로 감싼다.
   - 페이지가 닫혔거나(page.isClosed()) 예외가 '닫힘'을 가리키면 → 조용히 끝낸다.
   - 페이지가 살아 있는데 난 오류는 그대로 던진다(목의 버그를 숨기지 않는다).

   판정을 두 겹으로 두는 이유: 페이지가 닫히는 순간에는 `route.request()` 자체가 던질 수 있어
   `page.isClosed()` 를 못 볼 수 있고, 반대로 닫힘 예외 문구만 보면 다른 브라우저 버전의 문구
   변화에 약하다. 둘 중 하나면 닫힘으로 본다.
 */

/* Playwright·브라우저가 '페이지/컨텍스트/브라우저가 닫혔다'를 말하는 문구들. */
const CLOSED_RE = /(?:Target|Page|Browser|Context)\s+(?:page,\s*context\s+or\s+browser\s+)?(?:has\s+been\s+closed|closed)|frame\s+was\s+detached|Cannot\s+find\s+context\s+with\s+specified\s+id|Request\s+context\s+disposed|Target\s+closed/i;

export function isPageClosedError(error) {
  const text = String((error && (error.message || error)) || "");
  return CLOSED_RE.test(text);
}

/* 이 라우트가 붙은 페이지가 이미 닫혔는가 — 확인 자체가 실패하면 닫힌 것으로 본다. */
export function pageGone(route) {
  try {
    const request = route.request();
    const frame = request && request.frame();
    const page = frame && frame.page();
    return Boolean(page && typeof page.isClosed === "function" && page.isClosed());
  } catch {
    return true;
  }
}

/* 라우트 처리 한 벌 — 닫힌 페이지에서 난 예외만 삼킨다. */
export async function settleRoute(route, work) {
  try {
    await work();
  } catch (error) {
    if (pageGone(route) || isPageClosedError(error)) return;
    throw error;
  }
}
