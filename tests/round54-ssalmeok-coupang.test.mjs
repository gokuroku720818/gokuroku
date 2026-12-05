import test from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, pbkdf2Sync, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { readText } from "./lib/stable-text.mjs";
import { assertCacheVersions } from "./lib/cache-version.mjs";
import { selfCheck, readAppNumberConst, REPO_ROOT } from "../scripts/contract-selfcheck.mjs";

/* Round 54 — 🛒 쿠팡 파트너스 (AF6947767) 요약 섹션.
   쿠팡 파트너스 가입 직후 실적은 클릭 0·구매 0·수익 0 이고, 누적 판매 15만 원을 넘겨야 최종
   승인된다. 대시보드 쌀먹 카드 안에 클릭·구매·합산 판매액·예상 수익과 진행률 바를 그린다.

   이 파일이 고정하는 것:
   1. 계약(`coupang_partners`)이 파트너 ID·기준액·채널 한도의 정본이고, `optional` 이다.
   2. 화면(`SSAL_CP_TARGET_DEFAULT`·`SSAL_CP_CHANNELS_MAX`)이 계약과 같은 값을 쓴다(자가 검사가 잡는다).
   3. 모바일 390·데스크톱 1440 에서 값·진행률이 그려지고 가로 스크롤이 없다.
   4. 블록이 없는 예전 응답은 '기록 없음', 승인되면 100%, 주입 시도는 텍스트로만 남는다. */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
const contract = JSON.parse(await readFile(join(REPO_ROOT, "contracts/ssalmeok.contract.json"), "utf8"));

const PARTNER = "AF6947767";
const TARGET = contract.coupang_partners.approval_target;

/* ── 1. 정적 계약 ─────────────────────────────────────────────────── */

test("쿠팡 파트너스 섹션 마크업과 계약이 한 곳에 정의되어 있다", () => {
  assert.match(html, /id="dash-ssal-coupang"/);
  assert.match(html, /🛒 쿠팡 파트너스/);
  assert.match(html, /aria-labelledby="dash-ssal-coupang-title"/);
  assert.match(html, /id="dash-ssal-coupang-title"/);

  assert.equal(contract.coupang_partners.optional, true, "예전 정본(필드 없음)도 검증을 통과해야 한다");
  assert.equal(contract.coupang_partners.partner_id, PARTNER);
  assert.equal(contract.coupang_partners.approval_target, 150000);
  assert.deepEqual(contract.coupang_partners.defaults.channels, [
    "threads.com/@javispickle", "blog.naver.com/5g6ong6gong"
  ]);

  assert.equal(readAppNumberConst(app, "SSAL_CP_TARGET_DEFAULT"), contract.coupang_partners.approval_target);
  assert.equal(readAppNumberConst(app, "SSAL_CP_CHANNELS_MAX"), contract.coupang_partners.channels_max);
});

test("계약 자가 검사가 화면의 쿠팡 상수까지 대조한다", () => {
  const ok = selfCheck({ repo: REPO_ROOT });
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.contract.coupang_target, TARGET);
  assert.equal(ok.contract.app_coupang_target, TARGET);

  const drifted = JSON.parse(JSON.stringify(contract));
  drifted.coupang_partners.approval_target = TARGET * 2;
  drifted.fingerprint.value = "";
  const broken = selfCheck({ repo: REPO_ROOT, contract: drifted, appSource: app });
  assert.equal(broken.ok, false);
  assert.ok(broken.problems.some(problem => /SSAL_CP_TARGET_DEFAULT/.test(problem)), broken.problems.join("\n"));
});

test("응답 해석·그리기가 모두 ssalAmount·ssalText·esc 를 지난다", () => {
  const apply = app.slice(app.indexOf("function ssalCoupangApply"), app.indexOf("function loadSsalmeok"));
  assert.match(apply, /ssalAmount\(raw\.sales_amount\)/);
  assert.match(apply, /raw\.approved === true \|\| raw\.approved === "true"/, "문자열 'false' 를 참으로 읽지 않는다");
  assert.match(apply, /SSAL_CP_TARGET_DEFAULT/, "기준액이 0 이면 계약 기본값으로 되돌린다");
  assert.match(apply, /SSAL_CP_CHANNELS_MAX/);

  const builder = app.slice(app.indexOf("function ssalCoupangHTML"), app.indexOf("function ssalCodesHTML"));
  assert.match(builder, /esc\(cp\.partner_id/, "파트너 ID 는 텍스트로만 그린다");
  assert.match(builder, /role="progressbar"/);
  assert.match(builder, /aria-valuenow="' \+ esc\(String\(width\)\)/);
  assert.match(builder, /style="width:' \+\s*\n?\s*esc\(String\(width\)\) \+ '%"/);

  assert.match(css, /\.ssal-cp-track\s*\{/);
  assert.match(css, /\.ssal-cp-fill\s*\{/);
  assert.match(css, /\.ssal-cp-kpis\s*\{/);
});

test("캐시 표식은 gc131·sw v231 이상이고 세 파일이 같은 값을 가리킨다", async () => {
  await assertCacheVersions(assert, { minGc: 131, minSw: 231, label: "round54" });
});

/* ── 2. 실측 하네스 ───────────────────────────────────────────────── */

const root = fileURLToPath(new URL("../", import.meta.url));
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png"
};
const TEST_PASS = "round54-coupang-pass";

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
  dashboard: { updatedAt: "2026-12-06 00:10", openTasks: [], routines: [], calendar: { events: [] }, pickleActivities: [] }
});

const COUPANG = {
  partner_id: PARTNER,
  clicks: 12,
  orders: 2,
  sales_amount: 30000,
  commission: 900,
  approval_target: TARGET,
  approved: false,
  channels: ["threads.com/@javispickle", "blog.naver.com/5g6ong6gong"],
  updated_at: "2026-12-06T00:09:00+09:00"
};

const SSALMEOK = {
  ok: true, configured: true, updated_at: "2026-12-06T00:10:00+09:00", source: "test",
  summary: { total_earned: 27500, today_earned: 14921, survey_joined: 13, survey_total: 14, coupang_points: 24954 },
  referral_codes: [{ panel: "키위서베이", code: "CODE1", rule: "" }],
  daily_income: [{ date: "12/05", amount: 14921, detail: "퀴즈" }],
  surveys: [{ name: "키위서베이", url: "", status: "가입 완료", done: true, note: "" }],
  routines: [{ name: "출석체크", schedule: "매일", state: "on", status: "", note: "" }],
  coupang_partners: COUPANG,
  counts: {}
};

const EVENTS = { ok: true, configured: true, updated_at: "2026-12-06T00:00:00+09:00", items: [], counts: {}, owners: {} };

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
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}

async function openDashboard(browser, url, viewport, ssalmeok) {
  const context = await browser.newContext({ viewport, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.route("https://ai-debate-room-us.onrender.com/**", async route => {
    const pathname = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({
      status, contentType: "application/json; charset=utf-8",
      headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body)
    });
    if (pathname.endsWith("/api/office/ssalmeok")) return json(ssalmeok);
    if (pathname.endsWith("/api/office/events")) return json(EVENTS);
    if (pathname.endsWith("/api/office/status")) return json({ ok: true, pin_required: false, pin_valid: true, status_key: TEST_PASS });
    if (pathname.endsWith("/api/office/dashboard")) return json({ ok: true, found: false, updated_at: "" });
    if (pathname.endsWith("/api/office/briefings")) return json({ ok: true, items: [] });
    if (pathname.endsWith("/api/office/automations")) return json({ ok: true, routines: [] });
    if (pathname.endsWith("/api/office/open-memos")) return json({ ok: true, items: [] });
    return json({ ok: false, error: "not_found" });
  });
  await page.route("https://script.google.com/**", route => route.fulfill({
    status: 200, contentType: "application/javascript; charset=utf-8",
    headers: { "access-control-allow-origin": "*" },
    body: route.request().url().includes("callback")
      ? "cb(" + JSON.stringify({ ok: false, error: "unauthorized" }) + ");"
      : JSON.stringify({ ok: false, error: "unauthorized" })
  }));
  await page.route("https://accounts.google.com/**", route => route.fulfill({
    status: 200, contentType: "text/javascript; charset=utf-8", body: "/* gsi stubbed */"
  }));
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    sessionStorage.setItem("jabis-office-google-session", "round54-coupang-token");
    sessionStorage.setItem("jabis-office-pass", "google-session");
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
  return { context, page, errors };
}

async function withDashboard(viewport, ssalmeok, run) {
  const { server, url } = await startServer();
  const browser = await chromium.launch({ headless: true });
  const opened = await openDashboard(browser, url, viewport, ssalmeok);
  try {
    await run(opened, viewport);
  } finally {
    await opened.context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

const VIEWPORTS = [
  { width: 390, height: 844, label: "모바일 390×844" },
  { width: 1440, height: 900, label: "데스크톱 1440×900" }
];

for (const viewport of VIEWPORTS) {
  test(`${viewport.label} — 쿠팡 파트너스 클릭·구매·판매액·예상 수익과 진행률을 그린다`, async () => {
    await withDashboard(viewport, SSALMEOK, async ({ page, errors }) => {
      await page.waitForFunction(id =>
        (document.getElementById("dash-ssal-coupang")?.textContent || "").includes(id), PARTNER);

      const body = await readText(page, "#dash-ssal-coupang", new RegExp(PARTNER));
      assert.match(body, new RegExp(PARTNER));
      assert.match(body, /클릭/);
      assert.match(body, /12/);
      assert.match(body, /구매/);
      assert.match(body, /합산 판매액/);
      assert.match(body, /30,000/);
      assert.match(body, /예상 수익/);
      assert.match(body, /900/);
      assert.match(body, /최종 승인까지 20%/);
      assert.match(body, /누적 판매 30,000원 \/ 150,000원/);
      assert.match(body, /threads\.com\/@javispickle/);
      assert.match(body, /승인 대기/);

      const track = page.locator("#dash-ssal-coupang .ssal-cp-track");
      assert.equal(await track.getAttribute("aria-valuenow"), "20");
      const width = await page.evaluate(() =>
        document.querySelector("#dash-ssal-coupang .ssal-cp-fill").style.width);
      assert.equal(width, "20%");

      const overflow = await page.evaluate(() =>
        document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 1, `가로 스크롤이 생겼습니다: ${overflow}px`);
      assert.deepEqual(errors, []);
    });
  });
}

test("데스크톱 1440×900 — 네 지표가 한 줄로 펼쳐진다", async () => {
  await withDashboard({ width: 1440, height: 900 }, SSALMEOK, async ({ page }) => {
    await page.waitForFunction(id =>
      (document.getElementById("dash-ssal-coupang")?.textContent || "").includes(id), PARTNER);
    const boxes = await page.evaluate(() =>
      Array.from(document.querySelectorAll("#dash-ssal-coupang .ssal-cp-kpi")).map(el => {
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width) };
      }));
    assert.equal(boxes.length, 4);
    const row = boxes.filter(box => box.y === boxes[0].y);
    assert.equal(row.length, 4, "데스크톱에서 지표가 한 줄로 펼쳐지지 않았습니다");
  });
});

test("승인·주입·기록 없음 — 100%·텍스트·기록 없음으로 갈린다", async () => {
  const approved = {
    ...SSALMEOK,
    coupang_partners: {
      ...COUPANG,
      clicks: 1200,
      orders: 42,
      sales_amount: 160000,
      commission: 4800,
      approved: true,
      channels: ["<img src=x onerror=\"window.__cpXss=1\">"]
    }
  };
  await withDashboard({ width: 390, height: 844 }, approved, async ({ page }) => {
    await page.waitForFunction(() =>
      (document.getElementById("dash-ssal-coupang")?.textContent || "").includes("최종 승인 완료"));
    const body = await readText(page, "#dash-ssal-coupang", /최종 승인 완료/);
    assert.match(body, /160,000/);
    assert.match(body, /4,800/);
    assert.equal(await page.getAttribute("#dash-ssal-coupang .ssal-cp-track", "aria-valuenow"), "100");
    assert.equal(await page.evaluate(() => window.__cpXss), undefined);
    assert.equal(await page.locator("#dash-ssal-coupang img, #dash-ssal-coupang script").count(), 0);
  });

  const legacy = { ...SSALMEOK };
  delete legacy.coupang_partners;
  await withDashboard({ width: 390, height: 844 }, legacy, async ({ page }) => {
    const body = await readText(page, "#dash-ssal-coupang", /기록이 아직 없습니다/);
    assert.match(body, /쿠팡 파트너스 기록이 아직 없습니다/);
    assert.equal(await page.locator("#dash-ssal-coupang .ssal-cp-track").count(), 0);
  });
});
