import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { assertCacheVersions } from "./lib/cache-version.mjs";
import { mockOfficeRoutes, httpReply } from "./lib/office-mocks.mjs";
import { injectFailure } from "./lib/failure.mjs";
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

/* Round 62 — 연결 문구는 배포 상태(`/health` 의 office_health_state)도 함께 본다.
   테스트 하네스는 그 값을 두 번째 인자로 넘긴다(없으면 '읽기 전'과 같은 뜻). */
const NO_HEALTH = { checked: false, state: "", reason: "" };
function summary(brainStatus, officeHealth = NO_HEALTH) {
  return new Function(
    "brainStatus", "officeHealth",
    extractFn("brainStatusSummary") + "\nreturn brainStatusSummary();"
  )(brainStatus, officeHealth);
}

test("세션이 필요한 서버에는 '다시 로그인'만 안내한다 (Round 42 — PIN UI 폐기)", () => {
  const session = summary({ checked: true, ok: true, pinRequired: true, pinValid: false });
  assert.match(session.label, /로그인 세션 필요/);
  assert.doesNotMatch(session.label, /PIN/);

  assert.match(summary({ checked: true, ok: true, pinRequired: true, pinValid: true }).label, /연결됨/);
  assert.match(summary({ checked: false, ok: false, pinRequired: false, pinValid: true }).label, /확인 중/);
  /* 표식 처리 실패(degraded)는 연결됨으로 덮지 않는다 — 배포 확인이 목적이다. */
  const degraded = summary(
    { checked: true, ok: true, pinRequired: false, pinValid: true },
    { checked: true, state: "degraded", reason: "collect_failed" }
  );
  assert.match(degraded.label, /점검 필요/);
  /* 표식이 원래 0개(empty_window)는 장애가 아니라 연결 문구를 그대로 둔다. */
  const empty = summary(
    { checked: true, ok: true, pinRequired: false, pinValid: true },
    { checked: true, state: "empty_window", reason: "no_active_markers" }
  );
  assert.match(empty.label, /연결됨/);
});

test("status 응답의 `pin_configured` 를 화면이 다시 해석하지 않는다", () => {
  const body = extractFn("pingBrainStatus");
  assert.ok(body.includes("로그인 세션 필요"), "세션 안내 문구가 없습니다");
  assert.ok(!body.includes("PIN 입력 필요"), "폐기한 PIN 안내가 남아 있습니다");
  assert.ok(!body.includes("pin_configured"), "PIN UI 가 없는데 pin_configured 를 읽습니다");
});

/* ── e2e — 세션 승인 판정 ───────────────────────────────────────────── */

async function routeStatus(page, payload) {
  await mockOfficeRoutes(page, {
    status: () => payload,
    fallback: httpReply({ ok: false, error: "not_found" }, { status: 404 })
  });
  /* 현황 파일이 없는 배포 — 포트를 모르는 origin 이라 경로 끝으로 잡는다(Round 58). */
  await injectFailure(page, "**/data/status.enc.json", { status: 404, body: {} });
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
