/* Round 55 — 3단계 [실전성·완성도] 14사이클: e2e 라우트 목 한 벌·빠른 실패·죽은 헬퍼 정리.

   Round 54 가 읽기·부재 단언을 헬퍼 둘로 모은 뒤 남은 세 가지를 이번 라운드가 정리한다.

   1. **라우트 목 26벌** — 테스트 파일마다 오피스 API·Apps Script·GSI 세 줄을 손으로 적었다.
      한 파일만 고치면 나머지는 옛 응답 모양으로 조용히 통과한다(예: `/status` 에 `status_key` 를
      빠뜨려도 그 테스트만 실패). 이제 `mockOfficeRoutes(page, {status, tasks, ssalmeok, ...})`
      한 번이 세 origin 을 걸고, 파일은 자기 응답만 넘긴다.
   2. **실패가 항상 8초** — `expectText`/`expectTextGone` 은 실패할 때도 기본 8초를 기다린 뒤에야
      단언했다. 일부러 실패를 확인하는 음성 경로는 그 8초를 매번 버렸다. `{ timeout }` 로
      빠르게 실패하고, 숫자가 아닌 timeout 은 조용히 기본값으로 돌지 않고 던진다.
   3. **죽은 탈출구** — `readTextSettled` 는 Round 54 뒤 호출 0곳이었다. 남겨 두면 다음 라운드가
      "언젠가 필요할 것"이라며 기대값 없는 읽기를 다시 그리로 늘린다. 삭제하고 가드만 남긴다.

   아래 14사이클이 위 계약을 하나씩 고정한다.
*/

import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import {
  expectText,
  expectTextGone,
  readText,
  DEFAULT_READ_TIMEOUT_MS
} from "./lib/stable-text.mjs";
import {
  mockOfficeRoutes,
  OFFICE_API_ORIGIN,
  APPS_SCRIPT_ORIGIN,
  GSI_ORIGIN
} from "./lib/office-mocks.mjs";

const CYCLES = [
  ["테스트마다 오피스 라우트 목을 손으로 복사한다", "mockOfficeRoutes 한 벌이 세 origin 을 건다"],
  ["/status 응답에 status_key 를 빠뜨린다", "statusKey 옵션이 한 곳에서 채운다"],
  ["경로별 맞춤 응답이 기본 응답에 덮인다", "handlers 가 기본 표보다 먼저다"],
  ["Apps Script 목의 비밀번호·JSONP 규칙이 파일마다 다르다", "pass·callback 을 헬퍼가 처리한다"],
  ["POST 목록(action:list)이 작업 등록으로 오인된다", "action list 는 목록으로 답한다"],
  ["GSI 스텁을 빠뜨려 콘솔 오류가 쌓인다", "기본으로 accounts.google.com 을 스텁"],
  ["넓은 오피스 라우트(/**) 목이 다시 생긴다", "정적 가드 — 경로별 override 만 허용"],
  ["expectText 실패가 항상 기본 8초를 기다린다", "{ timeout } 으로 빠르게 실패"],
  ["timeout 0·음수·문자열이 조용히 기본값이 된다", "0보다 큰 숫자가 아니면 던진다"],
  ["expectTextGone 이 timeout 을 무시한다", "부재 단언도 같은 옵션을 받는다"],
  ["기본 읽기 상한이 파일마다 다시 적힌다", "DEFAULT_READ_TIMEOUT_MS 한 곳"],
  ["부재 확인을 기대 패턴으로 바꿔 영원히 기다린다", "expectTextGone 이 사라짐을 기다린다"],
  ["호출 0곳인 readTextSettled 가 남아 다시 늘어난다", "Round 55 에 삭제 + 정적 가드"],
  ["mockOfficeRoutes 를 쓰면서 import 를 빠뜨린다", "정적 가드 — 쓰는 파일은 import"],
];

test("14사이클 검증표가 14개이고 서로 다르다", () => {
  assert.equal(CYCLES.length, 14);
  assert.equal(new Set(CYCLES.map(([attack]) => attack)).size, 14);
});

/* ── 브라우저 없는 목 페이지 — route 등록과 핸들러 호출만 흉내 낸다 ───────── */

function fakePage() {
  const routes = [];
  const page = {
    routes,
    async route(pattern, handler) {
      routes.push({ pattern, handler });
    },
    /* pattern 일부로 핸들러를 찾아 가짜 request 로 부른다(나중에 건 규칙이 먼저 — Playwright 와 같다). */
    async call(patternPart, url, { method = "GET", postData = null } = {}) {
      const entry = [...routes].reverse().find((item) => item.pattern.includes(patternPart));
      assert.ok(entry, `${patternPart} 라우트가 등록되지 않았습니다`);
      const request = {
        url: () => url,
        method: () => method,
        postData: () => postData
      };
      const fulfilled = await new Promise((resolve, reject) => {
        const route = { request: () => request, fulfill: (reply) => { resolve(reply); return Promise.resolve(); } };
        Promise.resolve(entry.handler(route)).catch(reject);
      });
      let json = null;
      try { json = JSON.parse(fulfilled.body); } catch { /* JSONP·ndjson 은 문자열로 본다 */ }
      return { ...fulfilled, json };
    }
  };
  return page;
}

async function withPage(options, run) {
  const page = fakePage();
  const control = await mockOfficeRoutes(page, options);
  return run(page, control);
}

/* ── 1~6. mockOfficeRoutes ─────────────────────────────────────────── */

test("기본 응답이 제품 계약 모양을 지킨다 — status·dashboard·목록류", async () => {
  await withPage({ statusKey: "pass-55" }, async (page) => {
    const status = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/status`);
    assert.deepEqual(status.json, { ok: true, pin_required: false, pin_valid: true, status_key: "pass-55" });

    const dashboard = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/dashboard`);
    assert.deepEqual(dashboard.json, { ok: true, found: false, updated_at: "" });

    for (const [path, key] of [
      ["briefings", "items"], ["automations", "routines"], ["open-memos", "items"],
      ["news-analyses", "items"], ["events", "items"]
    ]) {
      const reply = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/${path}`);
      assert.equal(reply.status, 200, path);
      assert.deepEqual(reply.json[key], [], `${path} 의 ${key} 가 빈 배열이어야 합니다`);
    }

    const unknown = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/nope`);
    assert.deepEqual(unknown.json, { ok: false, error: "not_found" });
  });
});

test("값·함수·httpStatus 봉투를 모두 받는다", async () => {
  await withPage(
    {
      ssalmeok: { ok: true, summary: { total_earned: 10 } },
      events: () => ({ ok: true, items: [{ id: "e1" }] }),
      newsAnalyses: { httpStatus: 429, body: { ok: false, error: "throttled" } }
    },
    async (page) => {
      const ssal = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/ssalmeok`);
      assert.equal(ssal.json.summary.total_earned, 10);
      const events = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/events`);
      assert.equal(events.json.items[0].id, "e1");
      const news = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/news-analyses`);
      assert.equal(news.status, 429);
      assert.equal(news.json.error, "throttled");
    }
  );
});

test("handlers 가 기본 표보다 먼저이고, undefined 를 돌려주면 직접 fulfill 한 것으로 본다", async () => {
  let custom = 0;
  await withPage(
    {
      statusKey: "pass-55",
      handlers: {
        "/api/office/open-memos": ({ method, body }) => {
          custom += 1;
          return method === "POST" ? { ok: true, saved: body.memo } : { ok: true, items: [] };
        },
        "/api/office/dashboard": () => undefined
      }
    },
    async (page) => {
      const listed = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/open-memos`);
      assert.deepEqual(listed.json, { ok: true, items: [] });
      const saved = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/open-memos`, {
        method: "POST", postData: JSON.stringify({ memo: { title: "t" } })
      });
      assert.equal(saved.json.saved.title, "t");
      assert.equal(custom, 2, "맞춤 핸들러가 두 번 다 불려야 합니다");
      const status = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/status`);
      assert.equal(status.json.status_key, "pass-55", "맞춤 핸들러가 없으면 기본 표를 쓴다");
    }
  );
});

test("Apps Script 목 — 비밀번호·목록·등록·JSONP 규칙이 한 곳에 있다", async () => {
  const posts = [];
  await withPage(
    {
      statusKey: "pass-55",
      tasks: [{ Id: 1, Task: "일" }],
      postId: 77,
      onPost: (body) => posts.push(body)
    },
    async (page) => {
      const listed = await page.call(APPS_SCRIPT_ORIGIN, `${APPS_SCRIPT_ORIGIN}/exec?pw=pass-55&callback=cb`);
      assert.equal(listed.body, `cb(${JSON.stringify({ ok: true, tasks: [{ Id: 1, Task: "일" }] })});`);
      const denied = await page.call(APPS_SCRIPT_ORIGIN, `${APPS_SCRIPT_ORIGIN}/exec?pw=wrong`);
      assert.deepEqual(denied.json, { ok: false, error: "unauthorized" });
      const created = await page.call(APPS_SCRIPT_ORIGIN, `${APPS_SCRIPT_ORIGIN}/exec`, {
        method: "POST", postData: JSON.stringify({ pw: "pass-55", task: "[서브봇] 일" })
      });
      assert.deepEqual(created.json, { ok: true, id: 77 });
      const viaPostList = await page.call(APPS_SCRIPT_ORIGIN, `${APPS_SCRIPT_ORIGIN}/exec`, {
        method: "POST", postData: JSON.stringify({ pw: "pass-55", action: "list" })
      });
      assert.equal(viaPostList.json.tasks.length, 1, "action:list 는 작업 등록이 아니라 목록이다");
      assert.equal(posts.length, 2, "POST 본문을 기록해야 합니다");
      assert.equal(posts[0].task, "[서브봇] 일");
    }
  );
});

test("GSI·Apps Script 스텁을 끌 수 있다 — 특수한 파일은 직접 등록한다", async () => {
  const page = fakePage();
  await mockOfficeRoutes(page, { gsi: false, appsScript: false });
  assert.equal(page.routes.some((item) => item.pattern.includes(GSI_ORIGIN)), false);
  assert.equal(page.routes.some((item) => item.pattern.includes(APPS_SCRIPT_ORIGIN)), false);
  assert.equal(page.routes.some((item) => item.pattern.includes(OFFICE_API_ORIGIN)), true);
});

test("office 훅은 오피스 경로 판정을 통째로 맡는다", async () => {
  const seen = [];
  await withPage(
    {
      office: async ({ route, pathname }) => {
        seen.push(pathname);
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, custom: true }) });
      }
    },
    async (page) => {
      const reply = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/anything`);
      assert.equal(reply.json.custom, true);
      assert.deepEqual(seen, ["/api/office/anything"]);
    }
  );
});

/* ── 7~11. expectText timeout ─────────────────────────────────────── */

test("expectText 는 timeout 을 기다림에 넘기고, 기본값은 8초 한 곳이다", async () => {
  assert.equal(DEFAULT_READ_TIMEOUT_MS, 8000);
  const calls = [];
  const page = {
    waitForFunction: async (_fn, _arg, options) => { calls.push(options); },
    textContent: async () => "4건"
  };
  await expectText(page, "#x", /4건/);
  assert.deepEqual(calls[0], { timeout: 8000 }, "기본은 8초");
  await expectText(page, "#x", /4건/, { timeout: 250 });
  assert.deepEqual(calls[1], { timeout: 250 }, "넘긴 timeout 그대로");
  await expectText(page, "#x", /4건/, "실패 메시지");
  assert.deepEqual(calls[2], { timeout: 8000 }, "문자열 메시지는 대기 옵션이 아니다");
});

test("timeout 으로 실패는 빨리 끝난다 — 8초를 기다리지 않는다", async () => {
  const page = {
    /* 실제 waitForFunction 처럼 timeout 뒤에 던지는 스텁 */
    waitForFunction: (_fn, _arg, { timeout }) =>
      new Promise((_, reject) => setTimeout(() => reject(new Error(`Timeout ${timeout}ms exceeded`)), timeout)),
    textContent: async () => "3건"
  };
  const started = Date.now();
  await assert.rejects(() => expectText(page, "#x", /4건/, { timeout: 120 }), /Timeout 120ms/);
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 1500, `빠른 실패가 아닙니다: ${elapsed}ms`);
});

test("timeout 이 0·음수·문자열이면 조용히 기본값으로 돌지 않고 던진다", async () => {
  const page = { waitForFunction: async () => {}, textContent: async () => "" };
  for (const bad of [0, -1, "500", Number.NaN]) {
    await assert.rejects(() => expectText(page, "#x", /./, { timeout: bad }), /0보다 큰 숫자/, String(bad));
    await assert.rejects(() => expectTextGone(page, "#x", /./, { timeout: bad }), /0보다 큰 숫자/, String(bad));
  }
});

test("expectTextGone 도 timeout 을 받고, 사라짐을 기다린다", async () => {
  const calls = [];
  const page = {
    waitForFunction: async (_fn, _arg, options) => { calls.push(options); },
    textContent: async () => ""
  };
  await expectTextGone(page, "#toast", /갱신했습니다/, { timeout: 300, message: "남으면 안 됨" });
  assert.deepEqual(calls[0], { timeout: 300 });
});

test("expectText 는 실제 값을 돌려주고, 실패 메시지에 셀렉터·패턴·값이 남는다", async () => {
  const page = { waitForFunction: async () => {}, textContent: async () => "작업함 3건" };
  await assert.rejects(
    () => expectText(page, "#tasks-foot", /4건/),
    (error) => /#tasks-foot/.test(error.message) && /작업함 3건/.test(error.message)
  );
});

/* ── 12~14. 정적 가드 ─────────────────────────────────────────────── */

async function testSources() {
  const dir = new URL("../tests/", import.meta.url);
  const files = (await readdir(dir)).filter((name) => name.endsWith(".test.mjs"));
  const out = [];
  for (const name of files) out.push({ name, source: await readFile(new URL(name, dir), "utf8") });
  return out;
}

function stripComments(source) {
  const noBlock = source.replace(/\/\*[\s\S]*?\*\//g, "");
  return noBlock.split("\n").filter((line) => !line.trim().startsWith("//")).join("\n");
}

test("넓은 오피스 라우트(/**) 목이 테스트에 다시 생기지 않는다", async () => {
  const offenders = [];
  for (const { name, source } of await testSources()) {
    if (name === "round55-practical.test.mjs") continue;
    const code = stripComments(source);
    code.split("\n").forEach((line, index) => {
      /* 경로별 override(`.../api/office/events`)는 허용 — 금지 대상은 origin 전체 목이다. */
      if (/page\.route\(\s*(?:"https:\/\/ai-debate-room-sub\.onrender\.com\/\*\*"|API \+ "\/\*\*")/.test(line)) {
        offenders.push(`${name}:${index + 1} — ${line.trim()}`);
      }
    });
  }
  assert.deepEqual(offenders, [], "오피스 API 목은 mockOfficeRoutes 한 곳으로 모으세요:\n" + offenders.join("\n"));
});

test("표준 status-not_found 블록이 파일마다 다시 복사되지 않는다", async () => {
  const offenders = [];
  for (const { name, source } of await testSources()) {
    if (name === "round55-practical.test.mjs") continue;
    const code = stripComments(source);
    if (/pathname\.endsWith\("\/api\/office\/status"\)/.test(code)) offenders.push(name);
  }
  assert.deepEqual(offenders, [], "orign 전체를 판정하는 순수 status 목은 mockOfficeRoutes 의 statusKey 로 대체하세요:\n" + offenders.join("\n"));
});

test("mockOfficeRoutes 를 쓰는 파일은 모두 import 하고, 죽은 readTextSettled 는 없다", async () => {
  const lib = await readFile(new URL("./lib/stable-text.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(lib, /export async function readTextSettled/);
  const offenders = [];
  for (const { name, source } of await testSources()) {
    const code = stripComments(source);
    if (name !== "round55-practical.test.mjs" && /readTextSettled\(/.test(code)) offenders.push(`${name} — readTextSettled`);
    const uses = /\bmockOfficeRoutes\(/.test(code);
    const imports = /import \{[^}]*\bmockOfficeRoutes\b[^}]*\} from "\.\/lib\/office-mocks\.mjs"/.test(code);
    if (uses && !imports) offenders.push(`${name} — mockOfficeRoutes import`);
  }
  assert.deepEqual(offenders, [], "쓰는 헬퍼는 import 하고, 삭제한 헬퍼는 부르지 않습니다:\n" + offenders.join("\n"));
});
