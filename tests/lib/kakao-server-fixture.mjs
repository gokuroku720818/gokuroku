/* e2e 용 카톡 브릿지 서버 선택 고정값 — 저장소의 `kakao-server.json`(배포 값)과 분리한다.

   왜 고정하나
   -----------
   제품은 `kakao-server.json` 의 `active`(main=us · sub=sub)를 읽어 카톡 프록시를 보낼 서버를
   고른다. 그런데 그 파일은 **운영 중에 바뀐다**(이중화 전환 = active 를 main → sub 로). 테스트가
   저장소의 실제 값을 그대로 읽으면, 전환 커밋 하나로 e2e 가 통째로 다른 서버(그 서버를 목으로
   걸어 두지 않은 곳)를 부르기 시작한다 — 제품이 멀쩡한데 전 테스트가 빨개지는, 원인을 찾기
   어려운 실패다.

   그래서 두 목 서버(`startStatusServer`·`startStaticServer`)는 이 파일의 값을 **sub 고정**으로
   서빙한다. 카톡 프록시 목(`mockOfficeRoutes`)이 sub origin 에 걸려 있으므로 기존 테스트는
   예전과 같은 경로로 흐른다. 전환(main)·허용 밖 주소·404 폴백 같은 리졸버 동작은
   `tests/round93-kakao-server-failover.test.mjs` 가 `page.route("**\/kakao-server.json")` 로
   파일을 갈아 끼워 직접 확인한다.
 */

export const KAKAO_BRIDGE_US = "https://ai-debate-room-us.onrender.com";
export const KAKAO_BRIDGE_SUB = "https://ai-debate-room-sub.onrender.com";
export const KAKAO_SERVER_PATH = "/kakao-server.json";

/* 테스트가 서빙하는 값 — 모양은 제품 `kakao-server.json` 과 같다(키 이름이 갈라지면 리졸버가 못 읽는다). */
export const TEST_KAKAO_SERVER = Object.freeze({
  active: "sub",
  switch_epoch: 1,
  drain_timeout_sec: 30,
  servers: Object.freeze({ main: KAKAO_BRIDGE_US, sub: KAKAO_BRIDGE_SUB })
});

/* 요청 경로가 카톡 브릿지 서버 선택 파일인가 — 쿼리(?t=)는 이미 떨어져 나온 pathname 을 받는다. */
export function isKakaoServerPath(pathname) {
  return /(?:^|\/)kakao-server\.json\/?$/.test(String(pathname || ""));
}

export function kakaoServerBody(config = TEST_KAKAO_SERVER) {
  return JSON.stringify(config);
}
