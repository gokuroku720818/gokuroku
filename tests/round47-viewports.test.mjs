/* Round 47 — 3단계 [실전성·완성도] 12사이클: 실사용 두 화면(390×844·1440×900)과 캐시 버스팅.

   이 앱은 휴대폰 세로 화면과 데스크톱 창을 함께 쓴다. Round 45 까지 e2e 는 주로 390×844 만
   재었고, 1440×900 에서 새 패널이 가로로 넘치는지는 직접 확인하지 않았다. 또 배포 뒤 옛
   `app.js` 가 캐시에 남지 않도록 `?v=` 와 서비스워커 캐시 이름을 올렸는지 검사가 없었다.

   이 파일이 고정하는 것:
   1. 두 화면에서 대시보드·작업함·뉴스·정보 패널·피클 대화를 열어도 `scrollWidth - clientWidth ≤ 1px`.
   2. `index.html`·`sw.js` 의 캐시 표식이 같은 `gc124` 이고 서비스워커 캐시가 `v224` 이상이다.
   3. 캐시 표식이 서로 다르면(한 파일만 올림) 실패한다 — 옛 스크립트가 남는 원인이다.
*/

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { openOffice, startStaticServer } from "./lib/office-page.mjs";

const TEST_PASS = "round47-pass";
const MIN_GC = 124;
const MIN_SW = 224;

async function mockOffice(page) {
  await page.route("https://ai-debate-room-us.onrender.com/**", async route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.endsWith("/api/office/status")) {
      await route.fulfill({
        status: 200, contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ ok: true, pin_required: false, pin_valid: true, status_key: TEST_PASS })
      });
      return;
    }
    await route.fulfill({
      status: 200, contentType: "application/json; charset=utf-8",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ ok: false, error: "not_found" })
    });
  });
  await page.route("https://script.google.com/**", async route => {
    const url = new URL(route.request().url());
    const payload = JSON.stringify({ ok: true, tasks: [] });
    await route.fulfill({
      status: 200, contentType: "application/javascript; charset=utf-8",
      headers: { "access-control-allow-origin": "*" },
      body: (url.searchParams.get("callback") ? url.searchParams.get("callback") + "(" : "") +
        payload + (url.searchParams.get("callback") ? ");" : "")
    });
  });
  await page.route("https://accounts.google.com/**", route => route.fulfill({
    status: 200, contentType: "text/javascript; charset=utf-8", body: "/* gsi stubbed */"
  }));
}

async function unlock(page) {
  await page.evaluate(pass => {
    sessionStorage.setItem("jabis-office-google-session", "round47-token");
    sessionStorage.setItem("jabis-office-pass", pass);
  }, TEST_PASS);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.documentElement.classList.contains("locked"), null, { timeout: 15000 });
}

async function overflow(page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

async function assertSurfaceFits(page, label) {
  const px = await overflow(page);
  assert.ok(px <= 1, `${label}: 가로 넘침 ${px}px`);
}

for (const viewport of [{ width: 390, height: 844, name: "모바일 390×844" }, { width: 1440, height: 900, name: "데스크톱 1440×900" }]) {
  test(`${viewport.name} — 대시보드·작업함·뉴스·정보·피클 대화가 가로로 넘치지 않는다`, async () => {
    const server = await startStaticServer();
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, serviceWorkers: "block" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
      await mockOffice(page);
      await openOffice(page, server.url);
      await unlock(page);
      await assertSurfaceFits(page, `${viewport.name} 대시보드`);

      await page.click("#dash-tasks-btn");
      await page.waitForTimeout(200);
      await assertSurfaceFits(page, `${viewport.name} 작업함`);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(100);

      await page.click('[data-screen="news"]');
      await page.waitForTimeout(250);
      await assertSurfaceFits(page, `${viewport.name} 뉴스`);

      await page.click('[data-screen="chat"]');
      await page.waitForTimeout(250);
      await assertSurfaceFits(page, `${viewport.name} 피클 대화`);

      await page.click('[data-screen="kakao"]');
      await page.waitForTimeout(250);
      await assertSurfaceFits(page, `${viewport.name} 카톡`);

      /* 정보 패널 버튼은 모바일 레이아웃에서 숨는다(styles.css `html[data-layout="mobile"] #panel-btn`). */
      if (viewport.width >= 1000) {
        await page.click('[data-screen="dashboard"]');
        await page.waitForTimeout(150);
        await page.click("#panel-btn");
        await page.waitForTimeout(200);
        await assertSurfaceFits(page, `${viewport.name} 정보 패널`);
        await page.keyboard.press("Escape");
      }

      assert.deepEqual(errors, [], `${viewport.name} 페이지 오류: ${errors.join(" | ")}`);
    } finally {
      await context.close();
      await browser.close();
      await server.close();
    }
  });
}

test("캐시 표식은 gc124·sw v224 이상이고 index.html 과 sw.js 가 같은 값을 가리킨다", async () => {
  const index = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const sw = await readFile(new URL("../sw.js", import.meta.url), "utf8");
  const indexGc = Number((index.match(/app\.js\?v=\d+gc(\d+)/) || [])[1]);
  const swGc = Number((sw.match(/app\.js\?v=\d+gc(\d+)/) || [])[1]);
  const swVersion = Number((sw.match(/CACHE_PREFIX \+ "v(\d+)"/) || [])[1]);
  assert.ok(indexGc >= MIN_GC, `index.html gc${indexGc} — gc${MIN_GC} 이상이어야 합니다`);
  assert.equal(swGc, indexGc, "index.html 과 sw.js 의 gc 표식이 다릅니다 — 한 파일만 올리면 옛 스크립트가 남습니다");
  assert.ok(swVersion >= MIN_SW, `sw v${swVersion} — v${MIN_SW} 이상이어야 합니다`);
  assert.match(index, /styles\.css\?v=\d+gc(\d+)/, "styles.css 캐시 표식도 함께 올려야 합니다");
  assert.match(sw, /styles\.css\?v=\d+gc(\d+)/, "sw.js 의 styles.css 표식도 함께 올려야 합니다");
});
