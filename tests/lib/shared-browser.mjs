/* 공용 브라우저 — 배치 러너가 한 번 띄운 Chromium 에 접속해 쓴다 (Round 71).
 *
 * 왜 필요한가
 *   Playwright 를 쓰는 테스트 파일이 33개이고, 파일마다 `chromium.launch()` 로 브라우저
 *   프로세스를 새로 띄웠다. 파일은 `node --test` 가 각각 다른 프로세스로 돌리므로 한 파일이
 *   브라우저를 닫아도 다음 파일은 다시 띄운다 — 배치 실행 시간의 상당 부분이 기동이고,
 *   `--parallel` 로 배치를 겹치면 브라우저 프로세스가 한꺼번에 늘어 메모리 경합으로 흔들렸다.
 *
 * 쓰는 법
 *   `scripts/test-batch.mjs` 가 `chromium.launchServer()` 로 브라우저 하나를 띄우고
 *   `PLAYWRIGHT_WS_ENDPOINT` 를 자식 프로세스에 넘긴다. 테스트 파일은 `chromium.launch()` 대신
 *   `launchBrowser()` 만 부르면 된다.
 *
 *     const browser = await launchBrowser();      // 공용 서버가 있으면 접속, 없으면 직접 기동
 *     ...
 *     await browser.close();                      // 공용일 때는 **연결만** 끊는다(서버는 남는다)
 *
 *   `PLAYWRIGHT_WS_ENDPOINT` 가 없는 단독 실행(`node --test tests/x.test.mjs`)은 예전처럼
 *   자기 브라우저를 띄운다 — 공유는 러너가 있을 때만 켜지는 최적화이고, 없으면 조용히 원래 길로
 *   돌아간다. `args`·`executablePath` 처럼 **프로세스 인자**가 필요한 테스트는 공유하면 뜻이
 *   달라지므로(예: `--host-resolver-rules`) 그때도 자기 브라우저를 띄운다.
 *
 *   page/context API 는 원본 브라우저 그대로 넘긴다 — 테스트가 쓰는 것은 `newContext`·
 *   `newPage`·`close` 뿐이고, 공용일 때 `close()` 는 이 파일이 만든 context 를 닫고 연결을
 *   끊는다. 서버 프로세스와 다른 파일의 context 는 건드리지 않는다.
 */
import { chromium } from "playwright";

/** 러너가 넘긴 공용 브라우저 주소 — 없으면 빈 문자열. */
export function sharedEndpoint() {
  return String(process.env.PLAYWRIGHT_WS_ENDPOINT || "").trim();
}

/** 공유할 수 없는 실행 옵션인가 — 프로세스 인자·실행 파일이 걸리면 그 테스트만의 브라우저다. */
export function needsOwnBrowser(options = {}) {
  return Object.keys(options).some((key) => key !== "headless" && key !== "timeout");
}

function wrapConnected(browser) {
  let closed = false;
  return {
    /* 공용 연결임을 표시 — 테스트·도우미가 "닫아도 서버는 남는다"를 알 수 있게. */
    shared: true,
    browser,
    newContext: (...args) => browser.newContext(...args),
    newPage: (...args) => browser.newPage(...args),
    contexts: () => browser.contexts(),
    isConnected: () => browser.isConnected(),
    async close() {
      if (closed) return;
      closed = true;
      try {
        await browser.close();
      } catch {
        /* 이미 끊긴 연결 — 정리 실패로 테스트 결과를 흔들지 않는다. */
      }
    }
  };
}

/**
 * 브라우저 하나 — 공용 서버가 있으면 접속하고, 없으면(또는 이 테스트만의 인자가 필요하면)
 * 예전처럼 직접 띄운다. 호출부는 두 경우를 구분하지 않아도 된다.
 */
export async function launchBrowser(options = {}) {
  const endpoint = sharedEndpoint();
  if (!endpoint || needsOwnBrowser(options)) {
    return chromium.launch({ headless: true, ...options });
  }
  const connectOptions = typeof options.timeout === "number" ? { timeout: options.timeout } : {};
  const browser = await chromium.connect(endpoint, connectOptions);
  return wrapConnected(browser);
}
