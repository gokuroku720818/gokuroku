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
*/

import { createCipheriv, pbkdf2Sync, randomBytes } from "node:crypto";

export const STATUS_KDF_ITER = 150000;

export const OFFICE_API_ORIGIN = "https://ai-debate-room-us.onrender.com";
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
  "/api/office/market-quotes": "marketQuotes",
  "/api/office/group-chat": "groupChat"
};

const CORS = { "access-control-allow-origin": "*" };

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
  "status", "ssalmeok", "events", "dashboard", "briefings", "automations", "openMemos",
  "newsAnalyses", "marketQuotes", "groupChat", "statusKey", "handlers", "fallback",
  "tasks", "pass", "postId", "onPost", "appsScript", "office", "gsi"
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

/* 페이지에 오피스 API·Apps Script·GSI 목을 한 번에 건다.
 *
 * options
 * - status / ssalmeok / events / dashboard / briefings / automations / openMemos /
 *   newsAnalyses / marketQuotes / groupChat : 그 경로의 응답(값 또는 함수)
 * - statusKey : `/status` 응답의 `status_key`(그리고 따로 주지 않으면 Apps Script 비밀번호)
 * - handlers : `{ "/api/office/...": (ctx) => 응답 }` — 경로별 맞춤. 경로는 endsWith 로 맞춘다
 * - fallback : 위에 없는 오피스 경로의 응답(기본 `{ok:false,error:"not_found"}` 200)
 * - tasks / pass / postId / onPost / appsScript : Apps Script 목
 * - office : 오피스 경로 판정을 통째로 직접 하는 함수(ctx). 넘기면 위 표는 쓰지 않는다
 * - gsi : false 면 GSI 스텁을 걸지 않는다
 *
 * 모르는 옵션 키는 던진다(Round 56) — 오타를 조용히 무시하면 그 경로만 기본 응답을 받는다.
 *
 * 돌려주는 값: `{ calls, posts, options }` — calls 는 오피스 호출 기록, posts 는 Apps Script POST 본문.
 */
export async function mockOfficeRoutes(page, options = {}) {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("mockOfficeRoutes: 옵션은 객체여야 합니다");
  }
  assertKnownOptions(options);
  assertHandlerKeys(options.handlers);
  const calls = [];
  const posts = [];
  const control = { calls, posts, options };

  await page.route(`${OFFICE_API_ORIGIN}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const method = request.method();
    const body = method === "POST" ? readPostedBody(request) : {};
    const ctx = { route, request, url, pathname, method, body, control, options };
    calls.push({ method, pathname, at: Date.now() });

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

    await fulfill(
      route,
      replyOf(options.fallback === undefined ? { ok: false, error: "not_found" } : options.fallback, ctx)
    );
  });

  if (options.appsScript !== false) {
    await page.route(`${APPS_SCRIPT_ORIGIN}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    let body = {};
    if (method === "POST") {
      body = readPostedBody(request);
      posts.push(body);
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
    let tasks = resolve(options.tasks === undefined ? [] : options.tasks, ctx);
    if (!Array.isArray(tasks)) tasks = [];
    const isList = method !== "POST" || body.action === "list" || body.action === "tasks";
    const payload = authorized
      ? isList
        ? { ok: true, tasks }
        : { ok: true, id: options.postId === undefined ? 1 : options.postId }
      : { ok: false, error: "unauthorized" };
    const callback = url.searchParams.get("callback");
    await route.fulfill({
      status: 200,
      contentType: "application/javascript; charset=utf-8",
      headers: CORS,
      body: callback ? `${callback}(${JSON.stringify(payload)});` : JSON.stringify(payload)
    });
    });
  }

  if (options.gsi !== false) {
    await page.route(`${GSI_ORIGIN}/**`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: GSI_STUB
      })
    );
  }

  return control;
}
