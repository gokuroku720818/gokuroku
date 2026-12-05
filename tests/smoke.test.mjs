import test from "node:test";
import assert from "node:assert/strict";

import { chromium } from "playwright";
import { injectFailure } from "./lib/failure.mjs";
import { APPS_SCRIPT_ORIGIN, mockOfficeRoutes } from "./lib/office-mocks.mjs";
import { startStatusServer } from "./lib/status-server.mjs";

/* 잠금 화면은 GSI 스텁이 필요하고(테스트 origin 은 OAuth 허용 목록에 없다), Apps Script 는 부르지
   않는 것이 이 테스트의 전제다. 두 목 모두 공용 헬퍼가 건다 — 손으로 적던 라우트는 Round 58 에
   사라졌다. */
async function mockLockedPage(page) {
  await mockOfficeRoutes(page, { appsScript: false });
  await injectFailure(page, APPS_SCRIPT_ORIGIN, { abort: "failed" });
}

test("locked first load renders without uncaught browser errors on desktop and mobile", async () => {
  const { server, url } = await startStatusServer();
  const browser = await chromium.launch({ headless: true });
  try {
    for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
      const context = await browser.newContext({ viewport, serviceWorkers: "block" });
      const page = await context.newPage();
      /* 테스트 origin은 Google OAuth 허용 목록에 없어 GSI 스크립트가 403과 경고를 남긴다.
         검증 대상은 우리 앱이므로 로그인 스크립트는 공용 목(GSI 스텁)으로 대체한다. */
      await mockLockedPage(page);
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      const response = await page.goto(url, { waitUntil: "networkidle" });
      assert.equal(response.status(), 200);
      assert.equal(await page.title(), "피클 비서실 · Pickle Office");
      assert.equal(await page.locator("#lock-screen").isVisible(), true);
      assert.equal(await page.locator("#google-signin-btn").count(), 1);
      assert.equal(await page.locator("#lock-input, #lock-form").count(), 0,
        "PIN 입력란은 Google 로그인으로 대체되어 남아 있지 않아야 합니다");
      const dimensions = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        content: document.documentElement.scrollWidth
      }));
      assert.ok(dimensions.content <= dimensions.viewport + 1,
        `horizontal overflow at ${viewport.width}px: ${JSON.stringify(dimensions)}`);
      assert.deepEqual(errors, []);
      await context.close();
    }
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test("legacy password migrates to tab session and plaintext status cache is removed", async () => {
  const { server, url } = await startStatusServer();
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    await context.addInitScript(() => {
      localStorage.setItem("jabis-office-pass", "legacy-test-password");
      localStorage.setItem("jabis-office-status-v3", JSON.stringify({ privateNote: "must-not-persist" }));
    });
    const page = await context.newPage();
    await mockLockedPage(page);
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => sessionStorage.getItem("jabis-office-pass") === "legacy-test-password");
    const storage = await page.evaluate(() => ({
      localPassword: localStorage.getItem("jabis-office-pass"),
      sessionPassword: sessionStorage.getItem("jabis-office-pass"),
      plaintextCache: localStorage.getItem("jabis-office-status-v3")
    }));
    assert.equal(storage.localPassword, null);
    assert.equal(storage.sessionPassword, "legacy-test-password");
    assert.equal(storage.plaintextCache, null);
    await context.close();
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
