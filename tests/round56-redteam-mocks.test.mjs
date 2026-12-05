/* Round 56 — 4단계 [레드팀] 14사이클: 라우트 목의 조용한 실수 세 곳(옵션 이름·경로 접미사·봉투).

   Round 55 가 라우트 목을 한 벌로 모은 뒤, 그 한 벌이 **틀린 입력을 어떻게 받는지**는 아무도
   보지 않았다. 한 벌이 된 만큼 한 곳의 관대함이 23개 파일 전체의 관대함이 된다.

   1. 옵션 키 오타(`openMemo`)는 조용히 무시돼 그 경로만 기본 응답을 받았다. 화면이 목록을
      그리지 않는 테스트가 "제품 결함"으로 읽힌다.
   2. `handlers` 경로는 `endsWith` 인데 긴 키를 먼저 보지 않아, 한 키가 다른 키의 접미사이면
      (`/events` vs `/events-archive`) 선언 순서가 답을 바꿨다.
   3. `contentType` 속성이 있으면 봉투로 보았다 — 실제 payload 가 그 속성을 가지면 응답이
      payload 가 아니라 `{ok:false}` 가 됐다.

   아래 14사이클이 세 계약과 기존 계약(값·함수·httpStatus 봉투·fallback·Apps Script)을 고정한다.
*/

import test from "node:test";
import assert from "node:assert/strict";
import { mockOfficeRoutes, httpReply, REPLY, OFFICE_API_ORIGIN, APPS_SCRIPT_ORIGIN } from "./lib/office-mocks.mjs";

const CYCLES = [
  ["옵션 키를 오타내도 조용히 무시된다", "모르는 키는 쓸 수 있는 키와 함께 던진다"],
  ["handlers 키를 `/` 없이 적어 다른 경로를 삼킨다", "`/` 로 시작하지 않는 키는 던진다"],
  ["handlers 키에 쿼리를 붙여 영원히 안 걸린다", "쿼리·해시가 든 키는 던진다"],
  ["`/events` 가 `/events-archive` 요청을 받아 버린다", "가장 긴 키가 이긴다"],
  ["선언 순서를 바꾸면 다른 핸들러가 답한다", "순서와 무관하게 같은 핸들러"],
  ["contentType 속성을 가진 payload 가 봉투로 오독된다", "봉투는 httpStatus·심볼로만 표시"],
  ["contentType 만 있는 객체가 봉투가 된다", "payload 로 그대로 나간다"],
  ["봉투로 Content-Type 을 못 바꾼다", "httpReply 로 타입을 지정한다"],
  ["봉투로 상태 코드를 못 바꾼다", "httpReply({status}) 로 503"],
  ["httpReply 가 아무 status 나 받는다", "100~599 정수가 아니면 던진다"],
  ["기존 {httpStatus, body} 봉투가 깨진다", "레거시 봉투 그대로 동작"],
  ["statusKey 가 다른 응답까지 덮는다", "status 응답에만 실린다"],
  ["Apps Script payload 의 contentType 이 봉투로 오독된다", "payload 그대로 JSONP"],
  ["fallback 이 상태 코드를 못 준다", "fallback 도 httpReply 로 404"]
];

test("14사이클 검증표가 14개이고 서로 다르다", () => {
  assert.equal(CYCLES.length, 14);
  assert.equal(new Set(CYCLES.map(([attack]) => attack)).size, 14);
});

/* ── 브라우저 없는 목 페이지 — route 등록과 핸들러 호출만 흉내 낸다 ───────── */

function fakePage() {
  const routes = [];
  return {
    routes,
    async route(pattern, handler) {
      routes.push({ pattern, handler });
    },
    async call(patternPart, url, { method = "GET", postData = null } = {}) {
      const entry = [...routes].reverse().find((item) => item.pattern.includes(patternPart));
      assert.ok(entry, `${patternPart} 라우트가 등록되지 않았습니다`);
      const request = { url: () => url, method: () => method, postData: () => postData };
      const fulfilled = await new Promise((resolve, reject) => {
        const route = { request: () => request, fulfill: (reply) => { resolve(reply); return Promise.resolve(); } };
        Promise.resolve(entry.handler(route)).catch(reject);
      });
      let json = null;
      try { json = JSON.parse(fulfilled.body); } catch { /* JSONP·문자열 응답 */ }
      return { ...fulfilled, json };
    }
  };
}

async function withPage(options, run) {
  const page = fakePage();
  const control = await mockOfficeRoutes(page, options);
  return run(page, control);
}

/* ── 1~3. 옵션·핸들러 키 검문 ─────────────────────────────────────── */

test("모르는 옵션 키는 쓸 수 있는 키와 함께 던진다 — 오타가 조용히 기본 응답이 되지 않는다", async () => {
  const page = fakePage();
  await assert.rejects(
    () => mockOfficeRoutes(page, { openMemo: [] }),
    (error) => error instanceof TypeError &&
      /`openMemo`/.test(error.message) &&
      /openMemos/.test(error.message) &&
      /알 수 없는 옵션 키/.test(error.message)
  );
  assert.deepEqual(page.routes, [], "검문이 라우트를 하나라도 걸기 전에 끝나야 합니다");
});

test("알려진 키만 있으면 통과한다 — 대소문자까지 정확해야 한다", async () => {
  const page = fakePage();
  await mockOfficeRoutes(page, {
    status: { ok: true }, statusKey: "p", handlers: {}, fallback: { ok: false },
    tasks: [], pass: "", postId: 3, onPost: () => {}, office: undefined, appsScript: undefined,
    ssalmeok: {}, events: {}, dashboard: {}, briefings: {}, automations: {}, openMemos: {},
    newsAnalyses: {}, marketQuotes: {}, groupChat: {}, gsi: false
  });
  assert.ok(page.routes.length >= 1);
});

test("handlers 키가 `/` 로 시작하지 않거나 쿼리를 담으면 던진다", async () => {
  const page = fakePage();
  await assert.rejects(() => mockOfficeRoutes(page, { handlers: { events: () => ({}) } }), /`\/` 로 시작/);
  await assert.rejects(
    () => mockOfficeRoutes(page, { handlers: { "/api/office/events?x=1": () => ({}) } }),
    /쿼리·해시/
  );
  await assert.rejects(() => mockOfficeRoutes(page, { handlers: [] }), /handlers 는/);
});

/* ── 4~5. 접미사 충돌 ─────────────────────────────────────────────── */

test("`/events` 와 `/events-archive` 가 서로를 삼키지 않는다", async () => {
  await withPage(
    {
      handlers: {
        "/events": () => ({ ok: true, which: "events" }),
        "/events-archive": () => ({ ok: true, which: "archive" })
      }
    },
    async (page) => {
      const plain = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/events`);
      assert.equal(plain.json.which, "events");
      const archived = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/events-archive`);
      assert.equal(archived.json.which, "archive");
    }
  );
});

test("겹치는 두 키는 선언 순서와 무관하게 가장 긴 키가 이긴다", async () => {
  const build = (reversed) => {
    const entries = [
      ["/events", () => ({ ok: true, which: "events" })],
      ["/office/archive/events", () => ({ ok: true, which: "deep" })]
    ];
    return Object.fromEntries(reversed ? [...entries].reverse() : entries);
  };
  for (const reversed of [false, true]) {
    await withPage({ handlers: build(reversed) }, async (page) => {
      const deep = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/archive/events`);
      assert.equal(deep.json.which, "deep", `reversed=${reversed} — 긴 키가 이겨야 합니다`);
      const plain = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/events`);
      assert.equal(plain.json.which, "events");
    });
  }
});

/* ── 6~7. 봉투 오독 ───────────────────────────────────────────────── */

test("contentType 속성을 가진 실제 payload 는 봉투가 아니라 JSON payload 로 나간다", async () => {
  const payload = { ok: true, contentType: "video/mp4", items: [{ id: "v1" }] };
  await withPage({ handlers: { "/api/office/media": () => payload } }, async (page) => {
    const reply = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/media`);
    assert.equal(reply.status, 200);
    assert.equal(reply.contentType, "application/json; charset=utf-8", "payload 가 text/video 로 나가면 안 됩니다");
    assert.equal(reply.json.contentType, "video/mp4");
    assert.equal(reply.json.items[0].id, "v1");
  });
});

test("body·status 속성만 가진 객체도 봉투가 아니다 — 명시적 신호 없이는 payload", async () => {
  await withPage(
    { status: { ok: true, pin_required: false, pin_valid: true, body: "설명", status: "정상" } },
    async (page) => {
      const reply = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/status`);
      assert.deepEqual(reply.json, { ok: true, pin_required: false, pin_valid: true, body: "설명", status: "정상" });
      assert.equal(reply.status, 200);
    }
  );
});

/* ── 8~11. httpReply 봉투 ─────────────────────────────────────────── */

test("httpReply 로 Content-Type 을 바꾼다 — CSV 본문이 그대로 나간다", async () => {
  await withPage(
    { handlers: { "/api/office/export": () => httpReply("id,name\n1,가", { contentType: "text/csv; charset=utf-8" }) } },
    async (page) => {
      const reply = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/export`);
      assert.equal(reply.contentType, "text/csv; charset=utf-8");
      assert.equal(reply.body, "id,name\n1,가");
      assert.equal(reply.headers["access-control-allow-origin"], "*", "CORS 는 봉투에서도 붙는다");
    }
  );
});

test("httpReply 로 상태 코드를 바꾼다", async () => {
  await withPage(
    { handlers: { "/api/office/broken": () => httpReply({ ok: false, error: "boom" }, { status: 503 }) } },
    async (page) => {
      const reply = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/broken`);
      assert.equal(reply.status, 503);
      assert.equal(reply.json.error, "boom");
    }
  );
});

test("httpReply 는 status 가 100~599 정수가 아니면 던진다", () => {
  for (const bad of [0, 99, 600, "503", 2.5, Number.NaN]) {
    assert.throws(() => httpReply({}, { status: bad }), /100~599/, String(bad));
  }
  assert.equal(httpReply({}, {}).status, 200);
});

test("기존 {httpStatus, body} 봉투와 심볼 봉투가 같은 모양으로 동작한다", async () => {
  await withPage(
    {
      handlers: {
        "/api/office/legacy": () => ({ httpStatus: 401, body: { ok: false, error: "pin_required" } }),
        "/api/office/symbol": () => httpReply({ ok: false, error: "pin_required" }, { status: 401 })
      }
    },
    async (page) => {
      for (const path of ["legacy", "symbol"]) {
        const reply = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/${path}`);
        assert.equal(reply.status, 401, path);
        assert.equal(reply.json.error, "pin_required", path);
      }
    }
  );
  assert.equal(typeof REPLY, "symbol");
});

/* ── 12~14. 기존 계약 ─────────────────────────────────────────────── */

test("statusKey 는 status 응답에만 실리고 다른 경로의 기본값을 덮지 않는다", async () => {
  await withPage({ statusKey: "pass-56" }, async (page) => {
    const status = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/status`);
    assert.equal(status.json.status_key, "pass-56");
    const dashboard = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/dashboard`);
    assert.equal("status_key" in dashboard.json, false);
    const missing = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/nope`);
    assert.deepEqual(missing.json, { ok: false, error: "not_found" });
  });
});

test("Apps Script payload 의 contentType 은 봉투로 오독되지 않고 JSONP 로 나간다", async () => {
  const payload = { ok: true, contentType: "application/vnd.sheets", items: [] };
  await withPage({ appsScript: () => payload }, async (page) => {
    const reply = await page.call(APPS_SCRIPT_ORIGIN, `${APPS_SCRIPT_ORIGIN}/exec?pw=x&callback=cb`);
    assert.equal(reply.body, `cb(${JSON.stringify(payload)});`);
    assert.equal(reply.contentType, "application/javascript; charset=utf-8");
  });
});

test("fallback 도 httpReply 로 상태 코드와 타입을 준다", async () => {
  await withPage(
    { fallback: httpReply({ ok: false, error: "not_found" }, { status: 404, contentType: "application/json" }) },
    async (page) => {
      const reply = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/unknown`);
      assert.equal(reply.status, 404);
      assert.equal(reply.json.error, "not_found");
    }
  );
});
