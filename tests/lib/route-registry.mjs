/* 라우트 등록 장부 — **공개 입구** (Round 61, 분리 Round 66).

   Round 61~65 는 이 파일 하나가 판정·기록·리포트를 모두 가져 437줄이었다. Round 66 에서
   세 층을 파일로 나눴다:
     - `route-pattern.mjs` — 패턴이 무엇을 받는가(판정), 판정 불가 이유
     - `route-ledger.mjs` — 실제 등록·해제, inFlight·stalled 기록
     - `route-report.mjs` — 사슬·판정 불가 목록·잔류 요청·합계

   이 파일은 **이름과 import 경로를 그대로 두기 위한 얇은 재내보내기**다. 테스트·헬퍼는 지금처럼
   `./lib/route-registry.mjs` 하나만 불러 쓴다. 공개 이름은 Round 65 와 같다:

     failureTarget · matcherForTarget · targetCovers · OFFICE_API_ORIGIN
     patternTarget · undecidableReason · describePattern · scopeLayer
     instrumentRoutes · trackRoute · routeState · activeRouteTargets
     routeTrace · routeUndecidable · routeChain · routeChainReport · routeStalls · routeSummary

   장부가 무엇을 하는지는 예전 머리말 그대로다 — 도우미가 페이지·context 의 `route`/`unroute` 를
   한 번만 감싸 실제 등록을 규칙 모양으로 남기고, 겹침은 등록 시점에, 답/폴백/잔류는 요청마다 센다.

     await mockOfficeRoutes(page, {...});            // 넓은 origin 규칙 — 장부에 남는다
     await page.route(`${OFFICE}/api/office/events`, ...);  // 좁은 규칙 — 같은 층에서 가려짐을 검사
     await injectFailure(page, "/api/office/events", { status: 500 });
*/

export { failureTarget, matcherForTarget, targetCovers } from "./route-targets.mjs";
export const OFFICE_API_ORIGIN = "https://ai-debate-room-sub.onrender.com";
export { patternTarget, undecidableReason, describePattern, scopeLayer } from "./route-pattern.mjs";
export { instrumentRoutes, trackRoute, routeState, activeRouteTargets } from "./route-ledger.mjs";
export {
  routeTrace,
  routeUndecidable,
  routeChain,
  routeChainReport,
  routeStalls,
  routeSummary
} from "./route-report.mjs";
