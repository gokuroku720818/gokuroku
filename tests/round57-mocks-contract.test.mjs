/* Round 57 — 1단계 [정확성·논리] 15사이클: 라우트 목이 흡수한 두 계약(Apps Script 읽기·카톡 프록시).

   Round 56 까지 `unlocked-e2e.test.mjs` 는 Apps Script 읽기 계약과 카톡 프록시 네 갈래를 200줄
   넘게 손으로 적었다. 그 사본은 두 가지 위험이 있었다.

   1. 제품 쪽 계약(예: `read_via:"post"` 표식, 아카이브 페이지의 `has_more:false`)이 바뀌면
      그 파일만 옛 계약으로 남아 조용히 통과한다.
   2. `page.route` 를 직접 걸면 관측(`seen.get`·`seen.post`·`seen.kakao`)도 파일마다 다시 만든다.

   이 파일은 lib 로 올린 계약을 고정한다 — 이제 같은 계약을 쓰는 곳이 한 곳이다.

   - `readViaPost`: `true`(POST 목록 읽기) · `"broken"`(POST 목록 거절 → GET 폴백) ·
     `"flaky"`(첫 POST 목록 회선 단절 → GET 으로 내려가지 않음)
   - `kakao`: status·outbox·inbox(before 페이징)·send 의 응답 모양과 관측 기록
   - 레거시 `{ httpStatus, body }` 봉투는 **계약을 검증하는 테스트에만** 남는다(정적 가드).
*/

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mockOfficeRoutes, httpReply, OFFICE_API_ORIGIN, APPS_SCRIPT_ORIGIN } from "./lib/office-mocks.mjs";

const TESTS = dirname(fileURLToPath(import.meta.url));

const TASKS = [{ Id: 101, Task: "모의 항목", Room: "research", Status: "pending" }];
const MESSAGES = [
  { id: "m1", room: "아내♥", sender: "아내♥", msg: "늦어", received_ms: 2000 },
  { id: "m2", room: "친가", sender: "어머니", msg: "주말에 오니?", received_ms: 1000 }
];
const ARCHIVE = [{ id: "a1", room: "친가", sender: "어머니", msg: "지난주 김치", received_ms: 10, source: "archive" }];
const OUTBOX = [
  { id: "o1", room: "아내♥", msg: "갈게", status: "delivered" },
  { id: "o2", room: "친가", msg: "갈게요", status: "failed" }
];

/* 브라우저 없는 목 페이지 — fulfill 과 abort 둘 다 흉내 낸다. */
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
      let aborted = false;
      const fulfilled = await new Promise((resolve, reject) => {
        const route = {
          request: () => request,
          fulfill: (reply) => { resolve(reply); return Promise.resolve(); },
          abort: () => { aborted = true; resolve({ aborted: true }); return Promise.resolve(); }
        };
        Promise.resolve(entry.handler(route)).catch(reject);
      });
      if (aborted) return { aborted: true, json: null, body: "" };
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

/* ── 1~4. Apps Script 읽기 계약 ─────────────────────────────────────── */

test("readViaPost=true — GET 은 read_via 표식, POST 목록은 작업함을 돌려준다", async () => {
  await withPage({ tasks: TASKS, readViaPost: true, pass: "pw" }, async (page, control) => {
    const get = await page.call(APPS_SCRIPT_ORIGIN, `${APPS_SCRIPT_ORIGIN}/macros/s/x/exec?pw=pw`);
    assert.equal(get.json.read_via, "post");
    assert.deepEqual(get.json.tasks, TASKS);
    assert.equal(control.gets.length, 1);

    const post = await page.call(APPS_SCRIPT_ORIGIN, `${APPS_SCRIPT_ORIGIN}/macros/s/x/exec`,
      { method: "POST", postData: JSON.stringify({ action: "list", pw: "pw" }) });
    assert.equal(post.json.read_via, "post");
    assert.deepEqual(post.json.tasks, TASKS);
    assert.equal(control.posts.length, 1);
    assert.equal(control.postCalls[0].body.action, "list");
  });
});

test("readViaPost=\"broken\" — POST 목록은 unknown_action, GET 은 그대로 읽힌다", async () => {
  await withPage({ tasks: TASKS, readViaPost: "broken", pass: "pw" }, async (page) => {
    const post = await page.call(APPS_SCRIPT_ORIGIN, `${APPS_SCRIPT_ORIGIN}/macros/s/x/exec`,
      { method: "POST", postData: JSON.stringify({ action: "list", pw: "pw" }) });
    assert.equal(post.json.ok, false);
    assert.equal(post.json.error, "unknown_action");
    const get = await page.call(APPS_SCRIPT_ORIGIN, `${APPS_SCRIPT_ORIGIN}/macros/s/x/exec?pw=pw`);
    assert.deepEqual(get.json.tasks, TASKS);
  });
});

test("readViaPost=\"flaky\" — 첫 POST 목록만 끊기고 다음 POST 는 성공한다", async () => {
  await withPage({ tasks: TASKS, readViaPost: "flaky", pass: "pw" }, async (page, control) => {
    const url = `${APPS_SCRIPT_ORIGIN}/macros/s/x/exec`;
    const first = await page.call(APPS_SCRIPT_ORIGIN, url, { method: "POST", postData: JSON.stringify({ action: "list", pw: "pw" }) });
    assert.equal(first.aborted, true);
    assert.equal(control.flaky, 1);
    const second = await page.call(APPS_SCRIPT_ORIGIN, url, { method: "POST", postData: JSON.stringify({ action: "list", pw: "pw" }) });
    assert.equal(second.json.ok, true);
    assert.deepEqual(second.json.tasks, TASKS);
    assert.equal(control.flaky, 1, "단절은 한 번만 주입한다");
  });
});

test("readViaPost 오타는 조용히 무시되지 않고 던진다", async () => {
  const page = fakePage();
  await assert.rejects(() => mockOfficeRoutes(page, { readViaPost: "post" }), /readViaPost/);
});

/* ── 5~8. 카톡 프록시 계약 ─────────────────────────────────────────── */

const kakaoOptions = {
  kakao: {
    messages: MESSAGES,
    archiveMessages: ARCHIVE,
    outbox: OUTBOX,
    limit: 200,
    hasMore: (room) => room === "친가",
    status: { outbox_counts: { pending: 1, claimed: 0, delivered: 2, failed: 0 } }
  }
};

test("kakao status — 방 목록·건수는 메시지에서, outbox_counts 는 설정이 이긴다", async () => {
  await withPage(kakaoOptions, async (page, control) => {
    const res = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/kakao/status`);
    assert.deepEqual(res.json.known_rooms, ["아내♥", "친가"]);
    assert.equal(res.json.inbound_count, 2);
    assert.deepEqual(res.json.outbox_counts, { pending: 1, claimed: 0, delivered: 2, failed: 0 });
    assert.equal(control.kakao.length, 1);
    assert.equal(control.kakao[0].method, "GET");
  });
});

test("kakao inbox — 방 필터, before 는 아카이브에서 읽고 has_more 는 첫 페이지만", async () => {
  await withPage(kakaoOptions, async (page) => {
    const room = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/kakao/inbox?room=친가&limit=200`);
    assert.equal(room.json.count, 1);
    assert.equal(room.json.has_more, true, "친가 첫 페이지는 더 있다");
    assert.equal(room.json.limit, 200);

    const older = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/kakao/inbox?room=친가&before=1001`);
    assert.equal(older.json.count, 1);
    assert.equal(older.json.messages[0].msg, "지난주 김치");
    assert.equal(older.json.has_more, false, "아카이브 페이지는 끝이다");

    const other = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/kakao/inbox?room=아내♥`);
    assert.equal(other.json.has_more, false, "hasMore 규칙 밖의 방은 더 없음");
  });
});

test("kakao outbox — room·status 로 거르고 counts 는 전체 기준이다", async () => {
  await withPage(kakaoOptions, async (page) => {
    const all = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/kakao/outbox`);
    assert.equal(all.json.count, 2);
    assert.deepEqual(all.json.counts, { pending: 0, claimed: 0, delivered: 1, failed: 1 });
    const failed = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/kakao/outbox?status=failed`);
    assert.equal(failed.json.count, 1);
    assert.equal(failed.json.items[0].id, "o2");
    assert.equal(failed.json.counts.failed, 1, "counts 는 필터와 무관한 전체다");
  });
});

test("kakao send — 예약 응답을 주고 관측 기록에 남는다", async () => {
  await withPage(kakaoOptions, async (page, control) => {
    const res = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/kakao/send`,
      { method: "POST", postData: JSON.stringify({ room: "아내♥", msg: "갈게" }) });
    assert.equal(res.json.ok, true);
    assert.equal(res.json.status, "pending");
    assert.equal(res.json.room, "아내♥");
    assert.equal(control.kakao.length, 1);
    assert.equal(control.kakao[0].body.msg, "갈게");
  });
});

test("handlers 가 있으면 카톡 기본 응답보다 먼저 이긴다 — 시나리오 주입 자리", async () => {
  await withPage({
    ...kakaoOptions,
    handlers: {
      "/api/office/kakao/send": () => httpReply({ ok: false, error: "boom" }, { status: 503 })
    }
  }, async (page) => {
    const res = await page.call(OFFICE_API_ORIGIN, `${OFFICE_API_ORIGIN}/api/office/kakao/send`, { method: "POST", postData: "{}" });
    assert.equal(res.status, 503);
    assert.equal(res.json.error, "boom");
  });
});

test("kakao 옵션이 엉뚱한 모양이면 던진다", async () => {
  const page = fakePage();
  await assert.rejects(() => mockOfficeRoutes(page, { kakao: [] }), /kakao 는/);
});

/* ── 9. 레거시 봉투 정리 범위 ──────────────────────────────────────── */

test("`{ httpStatus, body }` 봉투는 계약 검증 테스트에만 남는다", () => {
  /* Round 56 은 레거시 봉투를 "그대로 동작" 계약으로 고정했다(test/round56). Round 57 은
     실제 테스트들이 `httpReply` 로 옮겨졌는지 본다 — 새 레거시 봉투가 다시 늘면 여기서 보인다. */
  const allowed = new Set([
    "round56-redteam-mocks.test.mjs",   /* 레거시 봉투가 계속 동작하는지 검증 */
    "round55-practical.test.mjs",       /* 값·함수·레거시 봉투를 모두 받는지 검증 */
    "round57-mocks-contract.test.mjs"   /* 이 파일(주석) */
  ]);
  const offenders = [];
  for (const name of readdirSync(TESTS).filter((file) => file.endsWith(".test.mjs"))) {
    if (allowed.has(name)) continue;
    const source = readFileSync(join(TESTS, name), "utf8");
    if (/\{\s*httpStatus\s*:/.test(source)) offenders.push(name);
  }
  assert.deepEqual(offenders, [], "레거시 봉투 대신 httpReply(...) 를 쓰세요: " + offenders.join(", "));
});
