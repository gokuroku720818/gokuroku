import test from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, pbkdf2Sync, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { fakeStorage, makeMemoryApi, envelopeOf, extractFn } from "./lib/memory-harness.mjs";
import { officeUrl } from "./lib/office-page.mjs";
import { readText } from "./lib/stable-text.mjs";

/* Round 43 — 오공육공 검수 반영 프런트 6건.
   5) brainApiAllowed: 운영 페이지에서 루프백 주소 금지(설정 저장·로드에도 같은 검증)
   6) persistedMemory: 옛 키 흡수 상한/TTL/Math.max, 만료 봉투 삭제, spill 1회 읽기
   7) 쌀먹 API 실패 시 추천코드·수익·설문·루틴 패널이 '불러오는 중…'에 고착되지 않음
   8) 경품 마감 비교 KST 통일 + 접수 뒤 버튼 '접수됨(비활성)'
   9) 설정 버튼 툴팁에서 PIN 제거
   10) 미사용 유틸(mulberry32·shade·BRAIN_HIST_KEY) 정리
   11) validate-selfdev-input 직접 실행 판정 pathToFileURL */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const stub = await readFile(new URL("../scripts/validate-selfdev-input.mjs", import.meta.url), "utf8");

const root = fileURLToPath(new URL("../", import.meta.url));
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png"
};
const TEST_PASS = "round43-pass";

function encryptStatusFixture(payload, password = TEST_PASS) {
  const salt = randomBytes(16), iv = randomBytes(12), iter = 150000;
  const key = pbkdf2Sync(password, salt, iter, 32, "sha256");
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final(), cipher.getAuthTag()]);
  return JSON.stringify({
    v: 1, alg: "AES-GCM-256", kdf: "PBKDF2-SHA256", iter,
    salt: salt.toString("base64"), iv: iv.toString("base64"), ct: ct.toString("base64"),
    generatedAt: payload.generatedAt
  });
}

const STATUS_ENVELOPE = encryptStatusFixture({
  generatedAt: new Date().toISOString(),
  agent: { name: "자비스", state: "가동 중" },
  rooms: [], timeline: [], selfImprovements: { updatedAt: new Date().toISOString(), meetings: [] },
  dashboard: { updatedAt: "2026-12-05 08:40", openTasks: [], routines: [], calendar: { events: [] }, pickleActivities: [] }
});

const SSALMEOK = {
  ok: true, configured: true, updated_at: "2026-12-05T08:37:00+09:00", source: "test",
  summary: { total_earned: 1, today_earned: 1, survey_joined: 1, survey_total: 1 },
  referral_codes: [{ panel: "키위서베이", code: "CODE1", rule: "" }],
  daily_income: [{ date: "12/05", amount: 1, detail: "퀴즈" }],
  surveys: [{ name: "키위서베이", url: "", status: "가입 완료", done: true, note: "" }],
  routines: [{ name: "출석체크", schedule: "매일", state: "on", status: "", note: "" }],
  counts: {}
};

const EVENTS = {
  ok: true, configured: true, updated_at: "2026-12-05T07:10:00+09:00",
  items: [
    { id: "e1", owner: "오공", event: "동해소주 리뷰 이벤트", deadline: "2026-12-20", draw_date: "", status: "응모완료", link: "", note: "" }
  ],
  counts: { 응모완료: 1 }, owners: { 오공: 1 }
};

/* ── 5·6·8·9·10·11 정적 계약 ─────────────────────────────────────── */

test("운영 페이지에서는 루프백 업무 서버를 받지 않는다 — 검증이 로드·저장 두 길에 다 있다", () => {
  const block = app.slice(app.indexOf("function pageIsLoopback"), app.indexOf("function loadBrainCfg"));
  assert.match(block, /return loopback && pageIsLoopback\(\);/, "현재 페이지가 루프백일 때만 허용해야 합니다");
  assert.match(app, /if \(!brainApiAllowed\(normalized\)\) normalized = DEFAULT_BRAIN_API;/, "loadBrainCfg 검증 누락");
  assert.match(app, /if \(!brainApiAllowed\(nextUrl\)\) \{/, "설정 저장 검증 누락");
});

test("미사용 유틸과 옛 기억 키를 지웠다", () => {
  assert.doesNotMatch(app, /function mulberry32\(/);
  assert.doesNotMatch(app, /function shade\(/);
  assert.doesNotMatch(app, /BRAIN_HIST_KEY/);
});

test("설정 버튼 툴팁에 PIN 이 남아 있지 않다", () => {
  assert.doesNotMatch(app, /연결 · PIN 설정/);
  assert.match(app, /id="b-cfg-btn" title="연결 설정"/);
  void html;
});

test("경품 마감 비교는 KST 한 곳(kstToday)을 쓰고 접수 기억을 남긴다", () => {
  assert.doesNotMatch(app, /ymd\(new Date\(\)\)/, "기기 로컬 날짜로 경품 마감을 비교하면 KST 자정에 하루가 어긋납니다");
  const sort = extractFn("evSort");
  assert.match(sort, /var today = kstToday\(\);/);
  const prizes = extractFn("ssalPrizesHTML");
  assert.match(prizes, /var today = kstToday\(\);/);
  assert.match(app, /function markPrizeCalDone\(/);
  assert.match(prizes, /is-done/);
  assert.match(prizes, /aria-disabled="true"/);
});

test("쌀먹 실패는 요약뿐 아니라 네 패널에도 보인다", () => {
  assert.match(app, /function ssalSectionHTML\(/);
  for (const box of ["dash-ssal-codes", "dash-ssal-income", "dash-ssal-surveys", "dash-ssal-routines"]) {
    const at = app.indexOf(box);
    const slice = app.slice(at, at + 200);
    assert.match(slice, /ssalSectionHTML\(/, `${box} 가 실패를 모릅니다`);
  }
});

test("validate-selfdev-input 은 pathToFileURL 로 직접 실행을 판정한다", () => {
  assert.match(stub, /import \{ pathToFileURL \} from "node:url";/);
  assert.match(stub, /pathToFileURL\(process\.argv\[1\]\)\.href/);
  assert.doesNotMatch(stub, /`file:\/\/\$\{process\.argv\[1\]\}`/);
});

/* ── 6. persistedMemory 엣지 ─────────────────────────────────────── */

test("옛 표식 흡수는 TTL·상한 200 을 적용하고 같은 키는 Math.max 로 합친다", () => {
  const now = { value: 1_800_000_000_000 };
  const key = "jabis-office-task-cancel-v1";
  const drops = {}, spill = {};
  for (let i = 0; i < 600; i += 1) drops[`k${i}`] = now.value - 1000 - i;
  for (let i = 0; i < 600; i += 1) spill[`s${i}`] = now.value - 2000 - i;
  drops["same"] = now.value - 5000;
  spill["same"] = now.value - 100;          // 같은 키 — 더 늦은 쪽이 남아야 한다
  drops["old"] = now.value - 25 * 60 * 60 * 1000;  // 24시간 밖
  const ls = fakeStorage({
    [key]: JSON.stringify({ v: 2, items: {}, drops: {}, spill: {} }),
    [key + "-drop-v1"]: JSON.stringify(drops),
    [key + "-drop-spill-v1"]: JSON.stringify(spill)
  });
  const api = makeMemoryApi(ls, now);
  api.read(key);   /* 읽기가 옛 키를 흡수한다 */
  const env = envelopeOf(ls, key);
  const total = Object.keys(env.drops).length + Object.keys(env.spill).length;
  assert.ok(total <= 200 + 400, `상한을 넘었습니다: ${total}`);
  assert.equal(env.drops["same"] ?? env.spill["same"], now.value - 100, "같은 키는 늦은 시각으로 합쳐야 합니다");
  assert.equal(env.drops["old"] ?? env.spill["old"], undefined, "24시간 지난 표식이 살아남았습니다");
  assert.equal(ls.getItem(key + "-drop-v1"), null, "흡수한 옛 키는 지워야 합니다");
  assert.equal(ls.getItem(key + "-drop-spill-v1"), null);
});

test("값이 모두 만료된 봉투는 load() 가 저장소에서 지운다", () => {
  const now = { value: 1_800_000_000_000 };
  const key = "jabis-office-task-cancel-v1";
  const ls = fakeStorage({
    [key]: JSON.stringify({ v: 2, items: { "7": now.value - 60 * 60 * 1000, "8": 1 }, drops: {}, spill: {} })
  });
  const api = makeMemoryApi(ls, now);
  const store = {};
  api.memory(key, { ttlMs: 15 * 60 * 1000, store }).load();
  assert.deepEqual(store, {});
  assert.equal(ls.getItem(key), null, "만료된 봉투가 저장소에 남았습니다");
});

test("손상 JSON·잘못된 모양은 던지지 않고 빈 기억으로 떨어진다", () => {
  const now = { value: 1_800_000_000_000 };
  for (const raw of ["{broken", JSON.stringify([1, 2, 3]), JSON.stringify({ v: 2, items: "nope", drops: [], spill: 7 })]) {
    const key = "jabis-office-news-awaiting-v1";
    const ls = fakeStorage({ [key]: raw });
    const api = makeMemoryApi(ls, now);
    const store = {};
    assert.doesNotThrow(() => api.memory(key, { ttlMs: 30 * 60 * 1000, store }).load());
    assert.deepEqual(store, {}, raw);
  }
});

test("readTombstoneSpill 은 봉투를 한 번만 읽는다", () => {
  const now = { value: 1_800_000_000_000 };
  const key = "jabis-office-news-awaiting-v1";
  let reads = 0;
  const ls = fakeStorage({
    [key]: JSON.stringify({ v: 2, items: {}, drops: {}, spill: { "1m": now.value - 1000 } })
  });
  const getItem = ls.getItem.bind(ls);
  ls.getItem = name => { if (name === key) reads += 1; return getItem(name); };
  const api = makeMemoryApi(ls, now);
  const spill = api.readSpill(key, 24 * 60 * 60 * 1000);
  assert.deepEqual(spill, { "1m": now.value - 1000 });
  assert.equal(reads, 1, `봉투를 ${reads}번 읽었습니다`);
});

/* ── 실측 하네스 ─────────────────────────────────────────────────── */

async function startServer() {
  const server = createServer(async (req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    if (pathname === "/data/status.enc.json") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(STATUS_ENVELOPE);
      return;
    }
    const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const file = normalize(join(root, relative));
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    try {
      res.writeHead(200, { "content-type": mime[extname(file)] || "application/octet-stream" });
      res.end(await readFile(file));
    } catch { res.writeHead(404).end("not found"); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { server, port: server.address().port };
}

function stubBrain(page, { ssalmeokStatus = 200 } = {}) {
  return page.route("https://ai-debate-room-us.onrender.com/**", async route => {
    const pathname = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({
      status, contentType: "application/json; charset=utf-8",
      headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body)
    });
    if (pathname.endsWith("/api/office/ssalmeok")) {
      return ssalmeokStatus === 200 ? json(SSALMEOK) : json({ ok: false, error: "state_read_failed" }, ssalmeokStatus);
    }
    if (pathname.endsWith("/api/office/events")) return json(EVENTS);
    if (pathname.endsWith("/api/office/status")) return json({ ok: true, pin_required: false, pin_valid: true, status_key: TEST_PASS });
    if (pathname.endsWith("/api/office/dashboard")) return json({ ok: true, found: false, updated_at: "" });
    if (pathname.endsWith("/api/office/briefings")) return json({ ok: true, items: [] });
    if (pathname.endsWith("/api/office/automations")) return json({ ok: true, routines: [] });
    if (pathname.endsWith("/api/office/open-memos")) return json({ ok: true, items: [] });
    return json({ ok: false, error: "not_found" }, 404);
  });
}

async function drain(page) {
  await page.evaluate(() => {
    sessionStorage.setItem("jabis-office-google-session", "round43-token");
    sessionStorage.setItem("jabis-office-pass", "google-session");
    window.dispatchEvent(new Event("office-google-authenticated"));
  });
  await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
}

test("쌀먹 API 가 실패하면 네 패널 모두 실패를 알리고 '불러오는 중…'에 멈추지 않는다", async () => {
  const { server, port } = await startServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await context.newPage();
  await stubBrain(page, { ssalmeokStatus: 500 });
  await page.route("https://script.google.com/**", route => route.fulfill({
    status: 200, contentType: "application/json; charset=utf-8",
    headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ ok: true, tasks: [] })
  }));
  await page.route("https://accounts.google.com/**", route => route.fulfill({ status: 200, body: "" }));
  try {
    await page.goto(officeUrl(`http://127.0.0.1:${port}/`, { e2e: true }), { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!(window.__office && window.__office.ready));
    await drain(page);
    for (const id of ["dash-ssal-codes", "dash-ssal-income", "dash-ssal-surveys", "dash-ssal-routines"]) {
      await page.waitForFunction(
        box => /불러오지 못했어요/.test((document.getElementById(box) || {}).textContent || ""),
        id, { timeout: 8000 }
      );
      const text = await readText(page, `#${id}`, /불러오지 못했어요/);
      assert.doesNotMatch(text, /불러오는 중…/, `${id} 가 로딩에 고착됐습니다`);
    }
  } finally {
    await context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test("경품 마감을 접수하면 버튼이 '접수됨(비활성)'으로 바뀌고 두 번 접수되지 않는다", async () => {
  const { server, port } = await startServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const posts = [];
  page.on("request", req => {
    if (req.method() === "POST" && req.url().includes("script.google.com")) {
      try { posts.push(JSON.parse(req.postData() || "{}")); } catch { /* form */ }
    }
  });
  await stubBrain(page);
  await page.route("https://script.google.com/**", route => route.fulfill({
    status: 200, contentType: "application/json; charset=utf-8",
    headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ ok: true, id: 1 })
  }));
  await page.route("https://accounts.google.com/**", route => route.fulfill({ status: 200, body: "" }));
  try {
    await page.goto(officeUrl(`http://127.0.0.1:${port}/`, { e2e: true }), { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!(window.__office && window.__office.ready));
    await drain(page);
    await page.waitForSelector("[data-prize-cal]");
    await page.click("[data-prize-cal]");
    await page.waitForSelector("#cal-modal.open");
    await page.click("#cal-submit");
    await page.waitForSelector(".ssal-prize-cal.is-done");
    assert.match(await readText(page, ".ssal-prize-cal.is-done", /접수됨/), /접수됨/);
    assert.equal(await page.locator("[data-prize-cal]").count(), 0, "접수 뒤에도 버튼이 남아 있습니다");
    const before = posts.length;
    assert.ok(before >= 1, "일정 접수 요청이 나가지 않았습니다");
    await page.click(".ssal-prize-cal.is-done");
    await page.waitForTimeout(300);
    assert.equal(posts.length, before, "비활성 버튼을 눌러도 다시 접수되면 안 됩니다");
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("jabis-office-prize-cal-v1") || "{}"));
    assert.ok(Object.keys(stored).some(key => key.startsWith("prize:2026-12-20:")), "접수 기억이 남지 않았습니다");
  } finally {
    await context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test("운영 페이지(비루프백)는 localhost 업무 서버를 저장·로드하지 않는다", async () => {
  const { server, port } = await startServer();
  const browser = await chromium.launch({
    headless: true,
    args: ["--host-resolver-rules=MAP gokuroku.test 127.0.0.1"]
  });
  const context = await browser.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();
  await stubBrain(page);
  await page.route("https://script.google.com/**", route => route.fulfill({
    status: 200, contentType: "application/json; charset=utf-8",
    headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ ok: true, tasks: [] })
  }));
  await page.route("https://accounts.google.com/**", route => route.fulfill({ status: 200, body: "" }));
  try {
    /* ① 저장된 임의 주소는 로드에서 기본값으로 되돌린다 */
    await page.addInitScript(() => {
      localStorage.setItem("jabis-office-brain-cfg-v1", JSON.stringify({ apiUrl: "http://localhost:9999" }));
    });
    const evil = new URL(officeUrl(`http://gokuroku.test:${port}/`, { e2e: true }));
    evil.searchParams.set("brain_api", "http://127.0.0.1:9999");
    await page.goto(evil.toString(), { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!(window.__office && window.__office.ready));
    const cfg = await page.evaluate(() => JSON.parse(localStorage.getItem("jabis-office-brain-cfg-v1") || "{}"));
    assert.equal(cfg.apiUrl, "https://ai-debate-room-us.onrender.com", "운영 페이지가 루프백 주소를 저장했습니다");

    /* ② 설정 저장도 같은 검증을 거친다 */
    await drain(page);
    await page.click('[data-screen="chat"]');
    await page.waitForSelector("#b-cfg-btn");
    await page.click("#b-cfg-btn");
    await page.waitForSelector("#b-cfg-box:not([hidden]) #b-api-url");
    await page.fill("#b-api-url", "http://localhost:9999");
    await page.click("#b-cfg-save");
    await page.waitForFunction(() => /이 주소로는 연결할 수 없습니다/.test((document.getElementById("toast") || {}).textContent || ""));
    const after = await page.evaluate(() => JSON.parse(localStorage.getItem("jabis-office-brain-cfg-v1") || "{}"));
    assert.equal(after.apiUrl, "https://ai-debate-room-us.onrender.com", "설정 저장이 루프백 주소를 통과시켰습니다");
  } finally {
    await context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test("로컬 페이지(127.0.0.1)에서는 localhost 업무 서버를 그대로 쓴다", async () => {
  const { server, port } = await startServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();
  await stubBrain(page);
  await page.route("https://script.google.com/**", route => route.fulfill({
    status: 200, contentType: "application/json; charset=utf-8",
    headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ ok: true, tasks: [] })
  }));
  await page.route("https://accounts.google.com/**", route => route.fulfill({ status: 200, body: "" }));
  try {
    const local = new URL(officeUrl(`http://127.0.0.1:${port}/`, { e2e: true }));
    local.searchParams.set("brain_api", `http://localhost:${port}`);
    await page.goto(local.toString(), { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!(window.__office && window.__office.ready));
    const cfg = await page.evaluate(() => JSON.parse(localStorage.getItem("jabis-office-brain-cfg-v1") || "{}"));
    assert.equal(cfg.apiUrl, `http://localhost:${port}`, "개발 페이지에서 루프백 서버가 막혔습니다");
  } finally {
    await context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
