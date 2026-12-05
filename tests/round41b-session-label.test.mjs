import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { assertCacheVersions } from "./lib/cache-version.mjs";
import { MOBILE_VIEWPORT, openOffice, startStaticServer } from "./lib/office-page.mjs";

/* Round 41 (이어서) — 서버 `/api/office/status` 의 `pin_required` 는 이제 "세션 **또는** PIN 이
 * 필요하다"는 뜻이다(라우트 검문과 같은 기준). 화면이 그 값을 'PIN 입력'으로만 읽으면 구글
 * 로그인만 쓰는 서버에서 없는 설정을 찾게 된다. 필요한 것이 PIN 인지 로그인 세션인지 나눠 안내한다.
 */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

function extractFn(name) {
  const start = app.indexOf("function " + name + "(");
  assert.ok(start >= 0, `${name} 함수를 찾지 못했습니다`);
  const open = app.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < app.length; i += 1) {
    if (app[i] === "{") depth += 1;
    else if (app[i] === "}") {
      depth -= 1;
      if (depth === 0) return app.slice(start, i + 1);
    }
  }
  throw new Error(`${name} 함수 본문이 닫히지 않았습니다`);
}

function summary(brainStatus) {
  return new Function("brainStatus", extractFn("brainStatusSummary") + "\nreturn brainStatusSummary();")(brainStatus);
}

test("세션이 필요한 서버에는 'PIN 입력'이 아니라 '다시 로그인'을 안내한다", () => {
  const session = summary({ checked: true, ok: true, pinRequired: true, pinConfigured: false, pinValid: false });
  assert.match(session.label, /로그인 세션 필요/);
  assert.doesNotMatch(session.label, /PIN/);

  const pin = summary({ checked: true, ok: true, pinRequired: true, pinConfigured: true, pinValid: false });
  assert.match(pin.label, /접속 PIN 필요/);

  assert.match(summary({ checked: true, ok: true, pinRequired: true, pinConfigured: true, pinValid: true }).label, /연결됨/);
  assert.match(summary({ checked: false, ok: false, pinRequired: false, pinConfigured: false, pinValid: true }).label, /확인 중/);
});

test("status 응답의 `pin_configured` 를 함께 읽는다 — 판정 재료를 화면이 버리지 않는다", () => {
  const body = extractFn("pingBrainStatus");
  assert.ok(body.includes("pinConfigured: !!(j && j.pin_configured)"), "pin_configured 를 읽지 않습니다");
  assert.ok(body.includes("로그인 세션 필요"), "세션 안내 문구가 없습니다");
  assert.ok(body.includes("PIN 입력 필요"));
});

/* ── e2e — 세션 승인 판정 ───────────────────────────────────────────── */

async function routeStatus(page, payload) {
  /* 넓은 규칙을 **먼저** 건다 — Playwright 는 나중에 건 규칙을 먼저 본다(구체 규칙이 이겨야 한다). */
  await page.route("https://ai-debate-room-us.onrender.com/**", (route) => route.fulfill({
    status: 404, contentType: "application/json; charset=utf-8", headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify({ ok: false, error: "not_found" })
  }));
  await page.route("https://ai-debate-room-us.onrender.com/api/office/status", (route) => route.fulfill({
    status: 200, contentType: "application/json; charset=utf-8", headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(payload)
  }));
  await page.route("https://accounts.google.com/**", (route) => route.fulfill({
    status: 200, contentType: "text/javascript; charset=utf-8", body: "/* gsi stubbed */" }));
  await page.route("**/data/status.enc.json*", (route) => route.fulfill({
    status: 404, contentType: "application/json; charset=utf-8", body: "{}" }));
}

async function signIn(page, url) {
  await openOffice(page, url);
  await page.evaluate(() => {
    sessionStorage.setItem("jabis-office-google-session", "round41b-token");
    sessionStorage.setItem("jabis-office-pass", "google-session");
    window.dispatchEvent(new Event("office-google-authenticated"));
  });
}

test("모바일 — 서버가 세션을 승인하지 않으면 잠금이 풀리지 않는다", async () => {
  const { url, close } = await startStaticServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: MOBILE_VIEWPORT, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    /* `pin_required: true, pin_valid: false` — 세션이 필요한데 이 토큰은 승인되지 않았다.
       Round 41 이전 status 는 PIN 미설정 서버에서 이 경우에도 pin_valid=true 라고 답해,
       위조·만료 토큰으로 화면 잠금이 풀렸다. */
    await routeStatus(page, { ok: true, pin_required: true, pin_valid: false, pin_configured: false });
    await signIn(page, url);
    await page.waitForTimeout(2500);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("locked")), true,
      "승인되지 않은 세션으로 잠금이 풀렸습니다");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await close();
  }
});

test("모바일 — 승인된 세션이면 잠금이 풀린다", async () => {
  const { url, close } = await startStaticServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: MOBILE_VIEWPORT, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await routeStatus(page, { ok: true, pin_required: true, pin_valid: true, pin_configured: false });
    await signIn(page, url);
    await page.waitForFunction(() => !document.documentElement.classList.contains("locked"), null, { timeout: 15000 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, "가로 스크롤이 생겼습니다: " + overflow);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await close();
  }
});

test("에셋·캐시 버전이 한 헬퍼에서 검증된다 (gc114 · v214)", async () => {
  await assertCacheVersions(assert, { minGc: 114, minSw: 214, label: "Round 41b" });
});
