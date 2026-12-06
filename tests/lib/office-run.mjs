/* 페이지·서버·브라우저를 **한 번에** 여는 공용 헬퍼 — 생성 시점부터 라우트 장부를 켠다 (Round 62).

   Round 61 의 라우트 장부는 `mockOfficeRoutes`·`injectFailure` 가 부를 때 `page.route` 를 감쌌다.
   그래서 도우미보다 **먼저** 건 직접 `page.route` 는 장부에 없었고, 그 위에 넓은 규칙을 얹어도
   "가려짐"을 계산할 수 없었다.

     const page = await context.newPage();
     await page.route(".../api/office/events", ...);   // 장부에 없음
     await mockOfficeRoutes(page, {...});              // 여기서야 감싼다

   이제 페이지를 만드는 순간이 계측 지점이다. `newOfficePage` 는 context → page 순서로
   `instrumentRoutes` 를 걸고(context 의 장부를 page 와 **공유**한다), 테스트 파일마다 복사돼
   있던 다음 네 줄도 `startOfficeRun()` 한 줄로 접는다.

     const { server, url } = await startStatusServer();
     const browser = await chromium.launch({ headless: true });
     const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
     const page = await context.newPage();

   쓰는 법:

     const office = await startOfficeRun();             // 서버+브라우저+페이지
     await office.mock({ statusKey: TEST_PASS });       // 공용 목(장부 공유)
     await office.open({ e2e: true });                  // 주소에 ?e2e=1 붙여 열기
     ...
     await office.close();                              // 페이지·context·브라우저·서버

   브라우저를 테스트 사이에 나눠 쓰면 `startOfficeRun({ browser })` 로 넘긴다(그때는 닫지 않는다).
   `newOfficePage(browser)` 만 쓰면 서버 없이 페이지·장부만 얻는다.

   Round 71 — 넘기지 않았을 때 띄우는 브라우저도 `launchBrowser()` 로 얻는다. 배치 러너가 공용
   브라우저를 띄워 두면 33개 파일이 그것에 접속만 하고, 없으면 예전처럼 자기 브라우저를 띄운다.
 */

import { launchBrowser } from "./shared-browser.mjs";

import { MOBILE_VIEWPORT, openOffice, officeUrl } from "./office-page.mjs";
import { startStatusServer } from "./status-server.mjs";
import { instrumentRoutes, routeState } from "./route-registry.mjs";
import { mockOfficeRoutes } from "./office-mocks.mjs";
import { injectFailure, injectFailures } from "./failure.mjs";

/**
 * 계측이 켜진 페이지 하나 — context 장부를 page 와 공유한다.
 * `newPage()` 로 만든 추가 페이지(두 탭 시나리오)도 같은 장부를 쓴다.
 */
export async function newOfficePage(browser, { viewport = MOBILE_VIEWPORT, serviceWorkers = "block", contextOptions = {} } = {}) {
  if (!browser || typeof browser.newContext !== "function") {
    throw new TypeError("newOfficePage: 브라우저(launchBrowser 결과)를 넘기세요");
  }
  const context = await browser.newContext({ viewport, serviceWorkers, ...contextOptions });
  instrumentRoutes(context);
  const ledger = routeState(context);
  const page = await context.newPage();
  instrumentRoutes(page, { state: ledger });
  const close = async () => {
    try {
      await context.close();
    } catch {
      /* 이미 닫힌 context — 테스트가 먼저 닫았다. 정리 실패로 결과를 흔들지 않는다. */
    }
  };
  const newPage = async () => {
    const extra = await context.newPage();
    instrumentRoutes(extra, { state: ledger });
    return extra;
  };
  return { context, page, ledger, close, newPage };
}

/** 상태 서버 + 브라우저 + 계측 페이지. `close()` 하나로 셋을 정리한다. */
export async function startOfficeRun({ browser: sharedBrowser, statusEnvelope = undefined, ...pageOptions } = {}) {
  const serverHandle = await startStatusServer(statusEnvelope);
  const browser = sharedBrowser || (await launchBrowser());
  const session = await newOfficePage(browser, pageOptions);
  const { page, context, ledger } = session;
  let closed = false;

  const open = async ({ e2e = true, base = serverHandle.url, waitUntil = "domcontentloaded", readyTimeout } = {}) => {
    await openOffice(page, base, { e2e, waitUntil, ...(readyTimeout ? { readyTimeout } : {}) });
    return page;
  };
  const mock = (options = {}) => mockOfficeRoutes(page, options);
  const fail = (path, options) => injectFailure(page, path, options);
  const failMany = (plan) => injectFailures(page, plan);
  const close = async () => {
    if (closed) return;
    closed = true;
    await session.close();
    if (!sharedBrowser) {
      try {
        await browser.close();
      } catch {
        /* 닫힌 브라우저 */
      }
    }
    await serverHandle.close();
  };

  return {
    server: serverHandle.server,
    url: serverHandle.url,
    browser,
    context,
    page,
    ledger,
    newPage: session.newPage,
    open,
    mock,
    fail,
    failMany,
    close,
    officeUrl,
  };
}
