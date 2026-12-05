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

function resolve(value, ctx) {
  return typeof value === "function" ? value(ctx) : value;
}

/* 값 → `{status, body}`. `httpStatus` 가 있으면 상태 코드를 바꾼다. */
function replyOf(value, ctx) {
  const resolved = resolve(value, ctx);
  if (resolved && typeof resolved === "object" && (Number.isInteger(resolved.httpStatus) || resolved.contentType)) {
    return {
      status: Number.isInteger(resolved.httpStatus) ? resolved.httpStatus : 200,
      body: resolved.body === undefined ? { ok: false, error: "mock_error" } : resolved.body,
      contentType: resolved.contentType
    };
  }
  return { status: 200, body: resolved };
}

async function fulfill(route, reply, contentType = "application/json; charset=utf-8") {
  const body = typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body);
  await route.fulfill({
    status: reply.status,
    contentType: reply.contentType || contentType,
    headers: CORS,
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
 * 돌려주는 값: `{ calls, posts, options }` — calls 는 오피스 호출 기록, posts 는 Apps Script POST 본문.
 */
export async function mockOfficeRoutes(page, options = {}) {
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

    const customKey = Object.keys(options.handlers || {}).find((key) => pathname.endsWith(key));
    if (customKey) {
      const handler = options.handlers[customKey];
      const value = typeof handler === "function" ? await handler(ctx) : handler;
      if (value !== undefined) await fulfill(route, replyOf(value, ctx));
      return;
    }

    const key = Object.keys(OFFICE_PATHS).find((path) => pathname.endsWith(path));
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
      /* `{status, body}` 봉투와 순수 payload 둘 다 받는다 — 대부분은 payload 만 돌려준다. */
      const envelope = reply.body !== undefined || reply.status !== undefined || reply.contentType !== undefined;
      const payload = envelope ? reply.body : reply;
      const text = typeof payload === "string" ? payload : JSON.stringify(payload);
      const callback = url.searchParams.get("callback");
      await route.fulfill({
        status: (envelope && reply.status) || 200,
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
