/* e2e 공용 픽스처·헬퍼 — 라운드 파일마다 복사돼 있던 것을 한 곳으로 (Round 54~55).

   Round 38 이 `tests/lib/office-page.mjs` 로 정적 서버·`?e2e=1` 주소를 모았지만, **상태 payload
   암호화**(`encryptStatusFixture`)는 12개 테스트 파일에 그대로 복사돼 있었다. 두 가지 모양이었다.

   - `{v, alg, kdf, iter, salt, iv, ct, generatedAt}` 객체를 돌려주고 부르는 쪽이 `JSON.stringify`
   - 같은 것을 안에서 `JSON.stringify` 해 문자열로 돌려줌

   같은 PBKDF2 150000회·AES-GCM-256 규칙이 12벌이면, 제품의 복호화 규칙이 바뀔 때 한 벌만 고쳐도
   나머지 11개 테스트는 옛 규칙으로 조용히 통과한다. 이제 규칙은 여기 한 곳이고, 각 파일은 자기
   비밀번호(`TEST_PASS`)만 바인딩한다.

   `listText`(`readText(page, "#dash-open-tasks", pattern)`) 세 벌도 사라졌다 — 이제 그 자리는
   `expectText(page, "#dash-open-tasks", pattern)` 한 줄이다(기다림+단언).

   Round 55 — 라우트 목. 26개 파일이 같은 세 줄을 저마다 적고 있었다.

   - 오피스 API(`ai-debate-room-us.onrender.com`): 대부분 `status` 하나 + "그 밖에는 not_found".
   - Apps Script(`script.google.com`): 비밀번호 검문 → `{ok:true,tasks}` 또는 `{ok:true,id}`,
     JSONP `callback` 지원.
   - GSI(`accounts.google.com`): 빈 스텁. 빠뜨리면 테스트 origin 이 OAuth 허용 목록에 없어
     콘솔 오류가 쌓이고, 화면 오류를 0건으로 보는 테스트가 이유 없이 깨진다.

   한 벌이 아니면 한 파일만 고쳐도 나머지는 옛 응답 모양으로 조용히 통과한다. 이제 `mockOfficeRoutes`
   가 세 origin 을 한 번에 걸고, 파일은 **자기 응답만** 넘긴다.

     const office = await mockOfficeRoutes(page, {
       statusKey: TEST_PASS,
       tasks: TASKS,                       // 배열 또는 ({method, body, url}) => 배열
       ssalmeok: SSALMEOK,
       handlers: { "/api/office/open-memos": ({ method, body }) => ... },  // 경로별 맞춤
       office: async (ctx) => { ... }      // 경로 판정을 통째로 직접 할 때(기존 핸들러 이관)
     });

   값은 그대로 JSON 200 이 되고, 상태 코드가 필요하면 `{ httpStatus, body }` 를 돌려준다.
   `office` 를 넘기면 그 함수가 오피스 응답을 전부 맡는다(등록·GSI·Apps Script 는 공용).

   Round 56 — 봉투 판정·옵션 이름·경로 접미사 세 곳의 조용한 실수를 막는다.
   - **오타 옵션 키** — `openMemo`(→ `openMemos`)처럼 틀린 키는 지금까지 조용히 무시되고 그
     경로는 기본 응답을 받았다. 화면이 빈 목록을 보는 테스트가 "제품이 목록을 안 그린다"로
     오해된다. 이제 모르는 키는 던진다(쓸 수 있는 키를 함께 보여 준다).
   - **handlers 접미사** — 경로는 `endsWith` 로 맞췄는데, 키를 긴 순서로 보지 않아 `/events`
     와 `/events-archive` 처럼 한쪽이 다른 쪽의 접미사인 두 규칙이 있으면 **선언 순서**가 답을
     바꿨다. 이제 `/` 로 시작하는 키만 받고(접미사가 경로 경계에 붙게), 가장 긴 키가 이긴다.
   - **봉투 오독** — `contentType` 속성이 있으면 봉투로 보았다. 실제 payload 가 `contentType`
     을 가진 순간(예: 업로드 메타데이터) 응답이 payload 대신 `{ok:false}` 로 바뀌었다.
     이제 봉투는 `httpStatus`(정수)나 전용 심볼(`httpReply`)로만 표시한다.

   Round 57 — 테스트 파일에 남아 있던 **Apps Script 읽기 계약**과 **카톡 프록시 네 갈래**를
   옵션으로 흡수한다.

   - Apps Script: `readViaPost` — `true`(POST `action:"list"` 로 읽기: `read_via:"post"`,
     GET 은 `read_via` 만 붙임), `"broken"`(POST 목록을 `unknown_action` 으로 거절 — GET 폴백 확인),
     `"flaky"`(첫 POST 목록만 회선 단절). 관축은 `control.gets`·`control.posts`·`control.flaky`.
   - 카톡: `kakao: { messages, archiveMessages, outbox, limit, status, hasMore }` —
     `/api/office/kakao/status|outbox|inbox|send` 를 계약대로 답한다. 관축은 `control.kakao`.
     경로별로 다른 답이 필요하면 언제든 `handlers` 가 이긴다(가장 구체적인 규칙 우선).

   이 변경은 동작을 새로 만들지 않는다 — `unlocked-e2e.test.mjs` 가 200줄 넘게 손으로 적던
   같은 계약을 한 곳으로 올린 것이다.

   Round 58 — 남은 손수 라우트(Apps Script 목·경품 응답)를 옵션으로 흡수하고, `tasks` 를
   **비동기 함수**로도 받는다(`tasks: async (ctx) => …`). 늦게 도착하는 목록·응답을 테스트가
   직접 만들 수 있어, `stability-h3-m5-m6` 처럼 라우트를 손으로 걸던 곳이 관축(`control`)만 쓰게 된다.
   실패 주입은 이 파일이 아니라 `tests/lib/failure.mjs` 의 `injectFailure` 가 맡는다(목은 정상 응답,
   실패는 그 뒤에 덧입힌다 — 겹칠 때 나중에 건 규칙이 이긴다).

   Round 59 — 라우트 처리 한 벌을 `settleRoute`(`tests/lib/page-gone.mjs`)로 감싼다. `tasks` 가 늦게
   답하는 사이 테스트가 페이지를 닫으면 `route.fulfill` 이 "Target page … has been closed" 예외를
   내는데, 그것은 제품 결함이 아니라 테스트가 만든 상태다. 닫힌 페이지의 응답 실패만 삼키고,
   페이지가 살아 있는데 난 목 오류는 그대로 던진다.
*/

import { createCipheriv, pbkdf2Sync, randomBytes } from "node:crypto";

import { settleRoute } from "./page-gone.mjs";
import { OFFICE_API_ORIGIN, trackRoute } from "./route-registry.mjs";
import { KAKAO_BRIDGE_SUB } from "./kakao-server-fixture.mjs";

/* 오피스 origin 은 라우트 장부(`route-registry.mjs`)와 같은 값이어야 하므로 그쪽이 정본이다. */
export { OFFICE_API_ORIGIN };

export const STATUS_KDF_ITER = 150000;


export const APPS_SCRIPT_ORIGIN = "https://script.google.com";
export const GSI_ORIGIN = "https://accounts.google.com";
export const GSI_STUB = "/* gsi stubbed */";

/* 상태 payload → 암호화 봉투 객체. 비밀번호가 다르면 제품이 복호화에 실패한다(그 자체가 테스트). */
export function encryptStatusEnvelope(payload, password) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = pbkdf2Sync(password, salt, STATUS_KDF_ITER, 32, "sha256");
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plaintext = JSON.stringify(payload);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return {
    v: 1,
    alg: "AES-GCM-256",
    kdf: "PBKDF2-SHA256",
    iter: STATUS_KDF_ITER,
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    ct: ct.toString("base64"),
    generatedAt: payload.generatedAt
  };
}

/* 상태 payload → data/status.enc.json 에 그대로 쓰는 본문(문자열). */
export function encryptStatusBody(payload, password) {
  return JSON.stringify(encryptStatusEnvelope(payload, password));
}

/* 오피스 API 기본 응답 — `/api/office/*` 의 모양은 제품 계약이다(필드가 빠지면 화면이 다르게 분기한다). */
const DEFAULT_OFFICE = {
  status: { ok: true, pin_required: false, pin_valid: true, status_key: "" },
  dashboard: { ok: true, found: false, updated_at: "" },
  briefings: { ok: true, items: [] },
  automations: { ok: true, routines: [] },
  openMemos: { ok: true, items: [], hidden_threads: [] },
  newsAnalyses: { ok: true, items: [] },
  events: { ok: true, configured: true, updated_at: "", items: [], counts: {}, owners: {} },
  ssalmeok: {
    ok: true, configured: false, updated_at: "", source: "test",
    summary: {}, referral_codes: [], daily_income: [], surveys: [], routines: [], counts: {}
  },
  ssalEntries: { ok: true, items: [] },
  museDashboard: {
    ok: true, rev: 1, updated_at: "2026-12-10T20:00:00+09:00",
    summary: {
      total_earned: 16679, today_earned: 0, usable_gifticons: 0,
      counts: { entries: 20, won: 0, lost: 0, waiting: 8 },
      recent_entries: [
        { title: "행정안전부 풍수해·지진재해보험 OX 퀴즈", prize: "편의점 상품권 5천원", deadline: "2026-12-12", applied_at: "2026-12-10", status: "발표대기" },
        { title: "울산문화관광재단 2026 고객 만족도조사", prize: "커피 쿠폰 5천원", deadline: "2026-12-13", applied_at: "2026-12-10", status: "발표대기" }
      ],
      recent_earnings: [
        { date: "2026-12-08", title: "약사몰 4곳 실측 적립", kind: "약사몰 적립", amount: 3800 },
        { date: "2026-12-02", title: "네이버 한달사용 리뷰", kind: "리뷰", amount: 600 }
      ],
      expiring_gifticons: [],
      reviews: [
        { platform: "네이버", product: "코지24", due_date: "2026-12-11", note: "한달사용 리뷰" },
        { platform: "네이버", product: "동해소주", due_date: "2026-12-11", note: "한달사용 리뷰" }
      ]
    }
  },
  marketQuotes: { ok: true, quotes: [] },
  groupChat: { ok: true }
};

const OFFICE_PATHS = {
  "/api/office/status": "status",
  "/api/office/dashboard": "dashboard",
  "/api/office/briefings": "briefings",
  "/api/office/automations": "automations",
  "/api/office/open-memos": "openMemos",
  "/api/office/news-analyses": "newsAnalyses",
  "/api/office/events": "events",
  "/api/office/ssalmeok": "ssalmeok",
  "/api/ssalmeok-entries/list": "ssalEntries",
  "/api/muse-dashboard/summary": "museDashboard",
  "/api/office/market-quotes": "marketQuotes",
  "/api/office/group-chat": "groupChat"
};

const CORS = { "access-control-allow-origin": "*" };
/* 테스트가 `page.route` 로 다른 출처(예: 뉴스 시트 CSV)를 대신 답할 때 쓰는 헤더 —
   파일마다 리터럴을 적으면 CORS 규칙이 흩어진다(round58 검사). */
export const CORS_HEADERS = CORS;

/* 봉투 표시 — payload 객체가 우연히 가진 속성(`contentType`·`status`·`body`)과 절대 섞이지
   않게 심볼을 쓴다. `httpStatus`(정수)는 기존 테스트가 쓰는 명시적 신호라 그대로 인정한다. */
export const REPLY = Symbol.for("pickle.officeMock.reply");

/**
 * 상태 코드·Content-Type 을 지정하는 봉투 — `contentType` 만으로 봉투를 판정하지 않는다.
 *
 *   handlers: { "/api/office/export": () => httpReply("a,b\n1,2", { contentType: "text/csv" }) }
 *   handlers: { "/api/office/broken": () => httpReply({ ok: false }, { status: 503 }) }
 */
export function httpReply(body, options = {}) {
  const status = options.status === undefined ? 200 : options.status;
  if (!Number.isInteger(status) || status < 100 || status > 599) {
    throw new TypeError(`httpReply: status 는 100~599 의 정수여야 합니다 (받은 값: ${status})`);
  }
  const envelope = { [REPLY]: true, status, body };
  if (options.contentType !== undefined) envelope.contentType = String(options.contentType);
  if (options.headers !== undefined) envelope.headers = options.headers;
  return envelope;
}

/* 명시적 봉투인가 — 목록에 없는 속성만 있는 객체는 payload 다. */
function isReplyEnvelope(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if (value[REPLY] === true) return true;
  return Number.isInteger(value.httpStatus) && Object.prototype.hasOwnProperty.call(value, "body");
}

const ALLOWED_OPTIONS = new Set([
  "status", "ssalmeok", "ssalEntries", "museDashboard", "events", "dashboard", "briefings", "automations", "openMemos",
  "newsAnalyses", "marketQuotes", "groupChat", "statusKey", "handlers", "fallback",
  "tasks", "pass", "postId", "onPost", "appsScript", "office", "gsi", "readViaPost", "kakao"
]);

function assertKnownOptions(options) {
  const unknown = Object.keys(options).filter((key) => !ALLOWED_OPTIONS.has(key));
  if (!unknown.length) return;
  const allowed = [...ALLOWED_OPTIONS].sort().join(", ");
  throw new TypeError(
    `mockOfficeRoutes: 알 수 없는 옵션 키 ${unknown.map((key) => `\`${key}\``).join(", ")} — ` +
    `오타라면 조용히 기본 응답을 받게 됩니다. 쓸 수 있는 키: ${allowed}`
  );
}

function assertHandlerKeys(handlers) {
  if (handlers === undefined) return;
  if (!handlers || typeof handlers !== "object" || Array.isArray(handlers)) {
    throw new TypeError("mockOfficeRoutes: handlers 는 { \"/api/office/...\": 응답 } 객체여야 합니다");
  }
  for (const key of Object.keys(handlers)) {
    if (!key.startsWith("/")) {
      throw new TypeError(
        `mockOfficeRoutes: handlers 키 \`${key}\` 는 \`/\` 로 시작해야 합니다 — ` +
        "그래야 접미사가 경로 경계에 붙어 `/events` 가 `/events-archive` 를 삼키지 않습니다"
      );
    }
    if (/[?#]/.test(key)) {
      throw new TypeError(`mockOfficeRoutes: handlers 키 \`${key}\` 에 쿼리·해시를 넣을 수 없습니다`);
    }
  }
}

/* 경로에 걸리는 키 하나 — 가장 긴 키(가장 구체적인 규칙)가 이긴다. 같은 길이로 둘이 걸리면 모호하다. */
function pickPathKey(pathname, keys) {
  const matches = keys.filter((key) => pathname === key || pathname.endsWith(key));
  if (matches.length <= 1) return matches[0];
  matches.sort((a, b) => b.length - a.length);
  if (matches[0].length === matches[1].length) {
    throw new Error(`mockOfficeRoutes: 경로 ${pathname} 에 규칙 둘이 같은 길이로 걸립니다: ${matches.join(", ")}`);
  }
  return matches[0];
}

function resolve(value, ctx) {
  return typeof value === "function" ? value(ctx) : value;
}

/* 값 → `{status, body}`. 봉투(`httpReply`·`{httpStatus, body}`)만 상태 코드를 바꾼다. */
function replyOf(value, ctx) {
  const resolved = resolve(value, ctx);
  if (isReplyEnvelope(resolved)) {
    const status = resolved[REPLY] === true ? resolved.status : resolved.httpStatus;
    return {
      status: Number.isInteger(status) ? status : 200,
      body: resolved.body === undefined ? { ok: false, error: "mock_error" } : resolved.body,
      contentType: resolved.contentType,
      headers: resolved.headers
    };
  }
  return { status: 200, body: resolved };
}

async function fulfill(route, reply, contentType = "application/json; charset=utf-8") {
  const body = typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body);
  await route.fulfill({
    status: reply.status,
    contentType: reply.contentType || contentType,
    headers: { ...CORS, ...(reply.headers || {}) },
    body
  });
}

function readPostedBody(request) {
  try {
    return JSON.parse(request.postData() || "{}");
  } catch {
    return {};
  }
}

/* 카톡 프록시 기본 답 — 경로만 알면 계약이 정해진다(`/api/office/kakao/*`). */
const KAKAO_PATHS = [
  "/api/office/kakao/status",
  "/api/office/kakao/outbox",
  "/api/office/kakao/inbox",
  "/api/office/kakao/send"
];

function outboxCounts(items) {
  const counts = { pending: 0, claimed: 0, delivered: 0, failed: 0 };
  for (const item of items) {
    const key = String((item && item.status) || "");
    if (Object.prototype.hasOwnProperty.call(counts, key)) counts[key] += 1;
  }
  return counts;
}

/* 카톡 경로 하나의 응답 — 설정이 명시한 필드는 그대로 이긴다(픽스처가 계약이다). */
function kakaoPayload(pathKey, ctx) {
  const config = ctx.options.kakao || {};
  const messages = Array.isArray(config.messages) ? config.messages : [];
  const outbox = Array.isArray(config.outbox) ? config.outbox : [];
  const { url, body } = ctx;
  if (pathKey === "/api/office/kakao/status") {
    return {
      ok: true,
      inbound_count: messages.length,
      max_inbound: 200,
      outbox_counts: outboxCounts(outbox),
      known_rooms: [...new Set(messages.map((item) => item && item.room).filter(Boolean))],
      allowed_rooms: [],
      max_msg_chars: 4000,
      ...(config.status || {})
    };
  }
  if (pathKey === "/api/office/kakao/outbox") {
    const room = url.searchParams.get("room") || "";
    const status = url.searchParams.get("status") || "";
    let list = outbox;
    if (room) list = list.filter((item) => item.room === room);
    if (status) list = list.filter((item) => item.status === status);
    return {
      ok: true,
      room: room || null,
      count: list.length,
      limit: config.outboxLimit === undefined ? 100 : Number(config.outboxLimit),
      counts: outboxCounts(outbox),
      items: list
    };
  }
  if (pathKey === "/api/office/kakao/inbox") {
    const room = url.searchParams.get("room") || "";
    const before = Number(url.searchParams.get("before") || 0);
    /* `before` 가 있으면 지난 날 아카이브에서 이어 읽는 페이지다. */
    const source = before ? (Array.isArray(config.archiveMessages) ? config.archiveMessages : []) : messages;
    const list = source.filter(
      (item) => (!room || item.room === room) && (!before || Number(item.received_ms || 0) < before)
    );
    const hasMore = before
      ? Boolean(config.hasMoreArchive)
      : typeof config.hasMore === "function"
        ? Boolean(config.hasMore(room))
        : Boolean(config.hasMore);
    return {
      ok: true,
      room: room || null,
      count: list.length,
      limit: config.limit === undefined ? 300 : Number(config.limit),
      has_more: hasMore,
      source: "memory+archive",
      messages: list
    };
  }
  /* send — 예약 응답. 자동 발송이 아니라 큐에 넣었다는 계약이다. */
  if (typeof config.send === "function") return config.send(ctx);
  return {
    ok: true,
    id: config.sendId === undefined ? "kb_e2e_1" : config.sendId,
    status: "pending",
    room: body && body.room,
    created_at: new Date().toISOString()
  };
}

/* 페이지에 오피스 API·Apps Script·GSI 목을 한 번에 건다.
 *
 * options
 * - status / ssalmeok / ssalEntries / events / dashboard / briefings / automations / openMemos /
 *   newsAnalyses / marketQuotes / groupChat : 그 경로의 응답(값 또는 함수)
 * - statusKey : `/status` 응답의 `status_key`(그리고 따로 주지 않으면 Apps Script 비밀번호)
 * - handlers : `{ "/api/office/...": (ctx) => 응답 }` — 경로별 맞춤. 경로는 endsWith 로 맞춘다
 * - fallback : 위에 없는 오피스 경로의 응답(기본 `{ok:false,error:"not_found"}` 200)
 * - tasks / pass / postId / onPost / appsScript : Apps Script 목
 * - readViaPost : Apps Script 읽기 계약 — true(POST `action:"list"`), "broken"(POST 목록 거절),
 *   "flaky"(첫 POST 목록만 회선 단절). GET 은 `read_via:"post"` 로 배포 상태를 알린다
 * - kakao : `{ messages, archiveMessages, outbox, limit, status, hasMore }` — `/api/office/kakao/*`
 *   네 경로(상태·발신 이력·수신함·보내기)를 계약대로 답한다. `handlers` 가 있으면 그쪽이 이긴다
 * - office : 오피스 경로 판정을 통째로 직접 하는 함수(ctx). 넘기면 위 표는 쓰지 않는다
 * - gsi : false 면 GSI 스텁을 걸지 않는다
 *
 * 모르는 옵션 키는 던진다(Round 56) — 오타를 조용히 무시하면 그 경로만 기본 응답을 받는다.
 *
 * 돌려주는 값: `{ calls, posts, postCalls, gets, kakao, flaky, options }` — calls 는 오피스 호출 기록,
 * posts 는 Apps Script POST 본문(기존 계약), postCalls 는 `{url, body}`, gets 는 Apps Script GET,
 * kakao 는 `/api/office/kakao/*` 호출(오버라이드로 처리된 요청도 포함), flaky 는 주입한 회선 단절 수.
 */
export async function mockOfficeRoutes(page, options = {}) {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("mockOfficeRoutes: 옵션은 객체여야 합니다");
  }
  assertKnownOptions(options);
  assertHandlerKeys(options.handlers);
  if (options.kakao !== undefined && (!options.kakao || typeof options.kakao !== "object" || Array.isArray(options.kakao))) {
    throw new TypeError("mockOfficeRoutes: kakao 는 { messages, archiveMessages, outbox, limit, status, hasMore } 객체여야 합니다");
  }
  if (options.readViaPost !== undefined && ![true, false, "broken", "flaky"].includes(options.readViaPost)) {
    throw new TypeError(`mockOfficeRoutes: readViaPost 는 true·false·"broken"·"flaky" 중 하나여야 합니다 (받은 값: ${JSON.stringify(options.readViaPost)})`);
  }
  const calls = [];
  const posts = [];
  const postCalls = [];
  const gets = [];
  const kakao = [];
  const control = { calls, posts, postCalls, gets, kakao, flaky: 0, options };

  /* Render 분담 전환(2027-01-01) 뒤 오피스 기본 API 는 본체(us), 카톡 프록시는 서브(sub)로
     갈라졌다. 같은 핸들러를 두 origin 에 걸어 카톡 목이 서브 쪽에서도 답하게 한다. */
  const officeHandler = (route) => settleRoute(route, async () => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const method = request.method();
    const body = method === "POST" ? readPostedBody(request) : {};
    const ctx = { route, request, url, pathname, method, body, control, options };
    calls.push({ method, pathname, at: Date.now() });
    if (pathname.startsWith("/api/office/kakao/")) {
      /* 카톡 프록시 관축 — "이 화면이 자동 발송을 하지 않았나"를 로그 하나로 본다. */
      kakao.push(method === "POST" ? { url: request.url(), method, body } : { url: request.url(), method });
    }

    if (options.office) {
      await options.office(ctx);
      return;
    }

    const customKey = pickPathKey(pathname, Object.keys(options.handlers || {}));
    if (customKey) {
      const handler = options.handlers[customKey];
      const value = typeof handler === "function" ? await handler(ctx) : handler;
      if (value !== undefined) await fulfill(route, replyOf(value, ctx));
      return;
    }

    const key = pickPathKey(pathname, Object.keys(OFFICE_PATHS));
    if (key) {
      const name = OFFICE_PATHS[key];
      let value = options[name] === undefined ? DEFAULT_OFFICE[name] : options[name];
      if (name === "status" && options.statusKey !== undefined && value === DEFAULT_OFFICE.status) {
        value = { ...DEFAULT_OFFICE.status, status_key: options.statusKey };
      }
      await fulfill(route, replyOf(value, ctx));
      return;
    }

    if (options.kakao !== undefined) {
      const kakaoKey = pickPathKey(pathname, KAKAO_PATHS);
      if (kakaoKey) {
        await fulfill(route, replyOf(kakaoPayload(kakaoKey, ctx), ctx));
        return;
      }
    }

    await fulfill(
      route,
      replyOf(options.fallback === undefined ? { ok: false, error: "not_found" } : options.fallback, ctx)
    );
  });
  await trackRoute(page, `${OFFICE_API_ORIGIN}/**`, officeHandler);
  await trackRoute(page, `${KAKAO_BRIDGE_SUB}/**`, officeHandler);

  if (options.appsScript !== false) {
    await trackRoute(page, `${APPS_SCRIPT_ORIGIN}/**`, (route) => settleRoute(route, async () => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    let body = {};
    if (method === "POST") {
      body = readPostedBody(request);
      posts.push(body);
      postCalls.push({ url: request.url(), body });
      if (options.onPost) options.onPost(body, { request, url });
    }
    const ctx = { route, request, url, pathname: url.pathname, method, body, control, options };

    if (options.appsScript) {
      const reply = await options.appsScript(ctx);
      if (reply === undefined) return; /* 핸들러가 직접 fulfill 했다 */
      /* `{status, body}` 봉투와 순수 payload 둘 다 받는다 — 대부분은 payload 만 돌려준다.
         Round 56 — `contentType` 만으로 봉투를 판정하지 않는다(실제 payload 가 그 속성을 가질 수 있다). */
      const envelope = isReplyEnvelope(reply) ||
        (reply && typeof reply === "object" && Number.isInteger(reply.status) &&
          Object.prototype.hasOwnProperty.call(reply, "body"));
      const payload = envelope ? reply.body : reply;
      const text = typeof payload === "string" ? payload : JSON.stringify(payload);
      const callback = url.searchParams.get("callback");
      await route.fulfill({
        status: (envelope && (reply.status || reply.httpStatus)) || 200,
        contentType: (envelope && reply.contentType) || "application/javascript; charset=utf-8",
        headers: CORS,
        body: callback ? `${callback}(${text});` : text
      });
      return;
    }

    const pass = options.pass === undefined ? options.statusKey ?? "" : options.pass;
    const authorized = !pass || (method === "POST" ? body.pw === pass : url.searchParams.get("pw") === pass);
    /* Round 58 — `tasks` 가 함수면 비동기일 수 있다(늦게 오는 응답을 테스트가 직접 만든다). */
    let tasks = await resolve(options.tasks === undefined ? [] : options.tasks, ctx);
    if (!Array.isArray(tasks)) tasks = [];
    const isList = method !== "POST" || body.action === "list" || body.action === "tasks";
    /* Round 57 — Apps Script 읽기 계약(POST `action:"list"` 도입 전·후)을 옵션 하나로 흡수한다. */
    const readMode = options.readViaPost || false;
    if (method !== "POST") gets.push({ url: request.url() });
    let payload;
    if (method === "POST" && isList && readMode) {
      if (readMode === "broken") {
        payload = { ok: false, error: "unknown_action" };
      } else if (readMode === "flaky" && control.flaky === 0) {
        /* 첫 POST 읽기만 회선 단절로 끊는다 — 서버가 POST 를 모르는 것과 구분해야 한다. */
        control.flaky += 1;
        await route.abort("failed");
        return;
      } else {
        payload = authorized ? { ok: true, tasks, read_via: "post" } : { ok: false, error: "unauthorized" };
      }
    } else if (authorized) {
      payload = isList
        ? { ok: true, tasks, ...(readMode ? { read_via: "post" } : {}) }
        : { ok: true, id: options.postId === undefined ? 1 : options.postId };
    } else {
      payload = { ok: false, error: "unauthorized" };
    }
    const callback = url.searchParams.get("callback");
    await route.fulfill({
      status: 200,
      contentType: "application/javascript; charset=utf-8",
      headers: CORS,
      body: callback ? `${callback}(${JSON.stringify(payload)});` : JSON.stringify(payload)
    });
    }));
  }

  if (options.gsi !== false) {
    await trackRoute(page, `${GSI_ORIGIN}/**`, (route) =>
      settleRoute(route, () => route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: GSI_STUB
      }))
    );
  }

  return control;
}
