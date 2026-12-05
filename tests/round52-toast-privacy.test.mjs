/* Round 52 — 4단계 [레드팀] 13사이클: 토스트 진단의 프라이버시 경계와 사건 코드.

   왜 문제인가: Round 51 이 `__office.toast()` 를 "읽기 전용 진단"으로 실사용 화면에도 남겼는데,
   그 값에 최근 5개 토스트의 **문구 원문**이 들어 있었다. 토스트에는 서버 응답 조각·커밋 오류·
   업로드 실패 사유가 섞이므로, 화면에 3.2초만 뜨는 문구를 확장·주입 스크립트가 `window.__office`
   를 훑어 계속 읽어 갈 수 있었다(진단 표면이 오류 원문의 장기 보관소가 된 셈).

   이 파일이 고정하는 방어:
   1. 문구(`text`)는 `?e2e=1` 로 연 테스트 표면에서만 돌려준다 — 실사용에는 `kind`·`code` 만.
   2. 문구에 섞이는 자격 증명 모양(질의 token=·Bearer·API 키)은 화면에도 남기지 않는다.
   3. 사건 코드는 문구가 바뀌어도 같은 일을 가리킨다(`data-toast-kind/code` 속성도 남는다).
   4. 두 표면(실사용·e2e)이 **같은 사건**에 같은 코드를 준다.
*/
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { startStaticServer, openOffice, MOBILE_VIEWPORT } from "./lib/office-page.mjs";
import { assertCacheVersions } from "./lib/cache-version.mjs";

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

function extractFn(name) {
  const start = app.indexOf("function " + name + "(");
  assert.ok(start >= 0, `${name} 함수를 찾지 못했습니다`);
  let depth = 0;
  const open = app.indexOf("{", start);
  for (let i = open; i < app.length; i += 1) {
    if (app[i] === "{") depth += 1;
    else if (app[i] === "}") {
      depth -= 1;
      if (depth === 0) return app.slice(start, i + 1);
    }
  }
  throw new Error(`${name} 함수 본문이 닫히지 않았습니다`);
}

function fnOf(name) {
  /* toastDetail 은 모듈 상수(TOAST_TEXT_MAX)를 읽는다 — 상수도 같은 출처에서 넣는다. */
  const max = app.match(/var TOAST_TEXT_MAX = (\d+);/);
  const prelude = name === "toastDetail" && max ? `var TOAST_TEXT_MAX = ${max[1]};` : "";
  return new Function(prelude + " return " + extractFn(name))();
}

test("토스트 문구는 e2e 표면에서만 돌려준다(소스 계약)", () => {
  const view = extractFn("toastView");
  assert.match(view, /if \(includeText\) \{[\s\S]*view\.text = last \? last\.text : ""/, "문구는 조건부로만 실린다");
  assert.match(view, /kind: last \? last\.kind : ""/, "사건 종류는 실사용에도 남는다");
  assert.match(view, /code: last \? last\.code : ""/, "사건 코드는 실사용에도 남는다");
  assert.match(app, /toast: function \(\) \{ return toastView\(dbgText\); \}/);
  assert.match(app, /var dbgText = dbgControls;/, "문구 게이트는 ?e2e=1 하나에서 파생한다");
  assert.doesNotMatch(app, /navigator\.webdriver[\s\S]{0,120}toastText/i, "자동화 브라우저 표시로 문구를 열지 않는다");
});

test("문구 마스킹 — 질의 자격 증명·Bearer·API 키를 지운다", () => {
  const detail = fnOf("toastDetail");
  assert.equal(detail("❌ 업로드 실패 · https://x.test/a?token=abc123&x=1"), "❌ 업로드 실패 · https://x.test/a?token=***&x=1");
  assert.equal(detail("❌ 실패 https://x.test/a?key=zzz&q=2"), "❌ 실패 https://x.test/a?key=***&q=2");
  assert.equal(detail("❌ 실패 · Bearer abcdefghijklmnop"), "❌ 실패 · Bearer ***");
  /* 토큰 모양은 조각으로 만든다 — 소스에 완성된 토큰을 적으면 시크릿 검사기가 막는다. */
  const token = "ghp_" + "abcdefghijklmnopqrstuvwxyz0123";
  assert.equal(detail("❌ 실패 · " + token), "❌ 실패 · ***");
  assert.equal(detail("줄\n바꿈\u0000값"), "줄 바꿈 값", "제어 문자·접기는 한 줄로");
  const long = detail("가".repeat(400));
  assert.equal(long.length, 240, "긴 오류 원문은 240자에서 끊는다");
  assert.ok(long.endsWith("…"));
});

test("실사용 표면 — 문구는 없고 사건 코드만 남는다", async () => {
  const { url, close } = await startStaticServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: MOBILE_VIEWPORT, serviceWorkers: "block" });
  const errors = [];
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    await openOffice(page, url, { e2e: false });
    await page.evaluate(() => document.getElementById("refresh-btn").click());
    await page.waitForFunction(() => window.__office.toast().recent.some((entry) => entry.code === "status-refreshing"));

    const view = await page.evaluate(() => {
      const t = window.__office.toast();
      const hit = t.recent.find((entry) => entry.code === "status-refreshing");
      return {
        keys: Object.keys(t),
        text: "text" in t,
        code: hit && hit.code,
        kind: hit && hit.kind,
        json: JSON.stringify(t),
        recentText: t.recent.some((entry) => "text" in entry),
        frozen: Object.isFrozen(t)
      };
    });
    assert.equal(view.text, false, "실사용 표면에 문구 원문이 있으면 안 됩니다");
    assert.equal(view.recentText, false, "최근 기록에도 문구가 없어야 합니다");
    assert.equal(view.code, "status-refreshing");
    assert.equal(view.kind, "info");
    assert.equal(view.frozen, true, "돌려준 값은 얼려야 합니다");
    assert.doesNotMatch(view.json, /불러오는/, "사건 코드만으로는 문구를 복원할 수 없어야 합니다");

    /* DOM 은 화면 표시용 문구를 그대로 갖되, 안정된 속성으로 사건을 알린다. */
    const dom = await page.evaluate(() => ({
      text: document.getElementById("toast").textContent,
      code: document.getElementById("toast").getAttribute("data-toast-code"),
      kind: document.getElementById("toast").getAttribute("data-toast-kind"),
      lastCode: window.__office.toast().code,
      lastKind: window.__office.toast().kind
    }));
    assert.ok(dom.text.length > 0, "화면 표시용 문구는 DOM 에 남는다(사용자에게 보이는 알림)");
    assert.equal(dom.code, dom.lastCode, "DOM 속성과 진단 코드가 같은 사건을 가리킨다");
    assert.equal(dom.kind, dom.lastKind);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await close();
  }
});

test("e2e 표면 — 같은 사건에 같은 코드, 문구도 남는다", async () => {
  const { url, close } = await startStaticServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: MOBILE_VIEWPORT, serviceWorkers: "block" });
  const errors = [];
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    await openOffice(page, url);
    await page.evaluate(() => document.getElementById("refresh-btn").click());
    await page.waitForFunction(() => window.__office.toast().recent.some((entry) => entry.code === "status-refreshing"));

    const view = await page.evaluate(() => {
      const t = window.__office.toast();
      return { recent: t.recent.map((entry) => ({ text: entry.text, code: entry.code, kind: entry.kind })) };
    });
    const hit = view.recent.find((entry) => entry.code === "status-refreshing");
    assert.ok(hit, "사건 코드가 최근 기록에 남아야 합니다");
    assert.match(hit.text, /불러오는 중/);
    assert.equal(hit.kind, "info");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await close();
  }
});

test("오류 토스트는 kind·code 로 구분되고 문구 접두사 규칙이 흔들리지 않는다", () => {
  const kindOf = fnOf("toastKindOf");
  assert.equal(kindOf("❌ 업로드 실패"), "error");
  assert.equal(kindOf("⚠️ 일부 실패"), "warn");
  assert.equal(kindOf("✅ 완료"), "ok");
  assert.equal(kindOf("🛑 취소 요청을 접수했어요"), "action");
  assert.equal(kindOf("📚 작업함에 접수했어요"), "info");
  /* 서버 오류 원문을 문구에 붙이는 자리는 코드를 남긴다 — 사건 코드 없는 원문 토스트 금지. */
  for (const code of [
    "result-copy-fail", "obsidian-upload-fail", "kakao-history-fail", "kakao-send-schedule-fail",
    "kakao-summary-fail", "obsidian-commit-fail", "memo-save-fail", "auth-expired",
    "task-cancel-accepted", "task-send-fail"
  ]) {
    assert.ok(app.includes(`"${code}"`), `${code} 사건 코드가 없습니다`);
  }
});

test("캐시 표식이 gc129·sw v229 이상이고 파일끼리 같다", async () => {
  await assertCacheVersions(assert, { minGc: 129, minSw: 229, label: "Round 52" });
});
