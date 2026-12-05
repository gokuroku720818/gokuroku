import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

/* Round 32 (추가 지시) — 📓 옵시디언 퀵 메모 인박스 카드.
   본폰이 볼트 state 브랜치 `06_Archive/_system/dashboard.json` 에 올린
   `obsidianInbox` 를 백엔드(`/api/office/dashboard`)가 정리해 내려주고,
   비서실 대시보드 카드가 대기 건수·최근 커밋·최근 제목을 보여 준다.
   · 필드가 없으면 '아직 기록 없음', 실패하면 '불러오지 못했어요' — 깨지지 않는다.
   · 제목은 반드시 텍스트로만 그린다(HTML 주입 금지). */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const sw = await readFile(new URL("../sw.js", import.meta.url), "utf8");

function bodyOf(source, marker) {
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `${marker} 를 찾지 못했습니다`);
  const open = source.indexOf("{", start + marker.length);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  throw new Error(`${marker} 본문의 끝을 찾지 못했습니다`);
}

test("대시보드 카드와 데이터 계약이 한 곳에 정의되어 있다", () => {
  assert.match(html, /id="dash-obsidian-inbox"/);
  assert.match(html, /📓 옵시디언 퀵 메모/);
  assert.match(html, /id="dash-obsidian-tag"/);
  assert.match(html, /id="dash-obsidian-list"/);
  assert.match(html, /id="dash-obsidian-note"/);
  assert.match(html, /id="dash-obsidian-refresh"/);

  const load = bodyOf(app, "function loadObsidianInbox(");
  assert.match(load, /"\/api\/office\/dashboard"/);
  assert.match(load, /j\.found === true && j\.obsidianInbox/, "found·블록이 없으면 '기록 없음'으로 떨어진다");
  const apply = bodyOf(app, "function oiApply(");
  assert.match(apply, /oiCount\(box\.pendingCount\)/);
  assert.match(apply, /oiTitles\(box\.recentTitles\)/);
  assert.match(apply, /oiLastAt\(box\.lastCommittedAt\)/);

  const titles = bodyOf(app, "function oiTitles(");
  assert.match(titles, /Array\.isArray\(raw\)/, "배열이 아니면 빈 목록");
  assert.match(titles, /OI_TITLES_MAX/);
  assert.match(titles, /replace\(\/\\s\+\/g, " "\)/);

  const count = bodyOf(app, "function oiCount(");
  assert.match(count, /isFinite\(n\)/);
  assert.match(count, /n < 0/);
  assert.match(count, /Math\.min\(99999/);

  const paint = bodyOf(app, "function paintObsidianInbox(");
  assert.match(paint, /esc\(t\)/, "제목은 반드시 이스케이프해 그린다");
  assert.match(paint, /아직 퀵 메모 동기화 기록이 없습니다/);
  assert.match(paint, /불러오지 못했어요/);
  assert.match(paint, /대기 " \+ oiState\.pending \+ "건/);
  assert.match(paint, /shortWhen\(oiState\.last\)/);

  /* 현황(status.enc.json) 로드 실패 세션에서도 카드가 뜬다 — 잠금 해제 때 바로 부른다. */
  assert.match(bodyOf(app, "function startOffice("), /loadObsidianInbox\(false\)/);
  assert.match(bodyOf(app, "function paintDashboard("), /loadObsidianInbox\(false\)/);
  /* 본폰이 status.enc.json 의 dashboard 안에 같은 블록을 실어 보내는 길도 읽는다. */
  assert.match(bodyOf(app, "function applyStatusObsidianInbox("), /dash\.obsidianInbox \|\| dash\.obsidian_inbox/);
  assert.match(bodyOf(app, "function paintDashboard("), /applyStatusObsidianInbox\(dash\)/);
  assert.match(css, /\.oi-list \.oi-title\{/);
  assert.match(css, /\.oi-list \.oi-empty\{/);
});

test("에셋·캐시 버전을 올렸다", () => {
  const v = html.match(/\?v=([0-9a-z]+)/);
  assert.ok(v, "index.html 에 ?v= 가 없습니다");
  assert.match(sw, new RegExp(`styles\\.css\\?v=${v[1]}`));
  assert.match(sw, new RegExp(`app\\.js\\?v=${v[1]}`));
  const cache = sw.match(/CACHE_PREFIX \+ "(v[0-9]+)"/);
  assert.ok(cache && Number(cache[1].slice(1)) >= 197, "sw 캐시를 올려야 합니다: " + (cache && cache[1]));
});

/* ── 모바일 390×844 실측 ─────────────────────────────────────────── */

const root = fileURLToPath(new URL("../", import.meta.url));
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png"
};

async function startServer() {
  const server = createServer(async (req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const file = normalize(join(root, relative));
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    try {
      const body = await readFile(file);
      res.writeHead(200, { "content-type": mime[extname(file)] || "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404).end("not found");
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}

async function openDashboard(browser, url, dashboardBody) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("https://ai-debate-room-us.onrender.com/**", async route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.endsWith("/api/office/status")) {
      await route.fulfill({
        status: 200, contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ ok: true, pin_required: false, pin_valid: true })
      });
      return;
    }
    if (pathname.endsWith("/api/office/dashboard")) {
      const status = dashboardBody && dashboardBody.__status ? dashboardBody.__status : 200;
      await route.fulfill({
        status, contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: status === 200 ? JSON.stringify(dashboardBody) : "{}"
      });
      return;
    }
    await route.fulfill({
      status: 200, contentType: "application/json; charset=utf-8",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ ok: false, error: "not_found" })
    });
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
    sessionStorage.setItem("jabis-office-google-session", "round32-oi-token");
    sessionStorage.setItem("jabis-office-pass", "google-session");
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
  return { context, page, errors };
}

test("모바일 390×844 — 대기 건수·최근 커밋·최근 제목을 카드에 보여 준다", async () => {
  const { server, url } = await startServer();
  const browser = await chromium.launch({ headless: true });
  const { context, page, errors } = await openDashboard(browser, url, {
    ok: true, found: true, updated_at: "2026-12-05T10:02:00+09:00",
    obsidianInbox: {
      pendingCount: 3, totalCount: 128,
      lastCommittedAt: "2026-12-05T09:58:12+09:00",
      recentTitles: [
        "약국 재고 정리",
        "<img src=x onerror=\"window.__oiXss=1\">",
        "12월 카드값 확인"
      ],
      inboxPath: "00_Inbox/퀵메모", source: "quick-memo"
    }
  });
  try {
    await page.waitForFunction(() => document.getElementById("dash-obsidian-tag")?.textContent.includes("대기 3건"));
    assert.equal(await readText(page, "#dash-obsidian-tag", "대기 3건"), "대기 3건");
    const list = await readText(page, "#dash-obsidian-list", /약국 재고 정리/);
    assert.match(list, /약국 재고 정리/);
    assert.match(list, /12월 카드값 확인/);
    const note = await readText(page, "#dash-obsidian-note", /최근 커밋 12\/05 09:58/);
    assert.match(note, /최근 커밋 12\/05 09:58/);
    assert.match(note, /누적 128건/);
    /* 주입 시도는 텍스트로만 남는다 — 요소가 만들어지지 않고 스크립트도 실행되지 않는다. */
    assert.equal(await page.locator("#dash-obsidian-list img").count(), 0);
    assert.equal(await page.evaluate(() => window.__oiXss), undefined);
    assert.ok((await page.locator("#dash-obsidian-list .oi-title").count()) === 3);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, "가로 스크롤이 생겼습니다: " + overflow);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test("모바일 390×844 — 블록이 없거나 모양이 틀려도 카드가 깨지지 않는다", async () => {
  const { server, url } = await startServer();
  const browser = await chromium.launch({ headless: true });

  /* 1) 파일은 있지만 obsidianInbox 가 없다. */
  let opened = await openDashboard(browser, url, { ok: true, found: false, updated_at: "" });
  try {
    await opened.page.waitForFunction(() => document.getElementById("dash-obsidian-note")?.textContent.includes("본폰이 올리면"));
    assert.equal(await readText(opened.page, "#dash-obsidian-tag", "기록 없음"), "기록 없음");
    assert.match(await readText(opened.page, "#dash-obsidian-list", /아직 퀵 메모 동기화 기록이 없습니다/), /아직 퀵 메모 동기화 기록이 없습니다/);
    assert.deepEqual(opened.errors, []);
  } finally {
    await opened.context.close();
  }

  /* 2) 건수·제목이 낯선 모양이어도 숫자와 텍스트로 다듬는다. */
  opened = await openDashboard(browser, url, {
    ok: true, found: true,
    obsidianInbox: { pendingCount: "abc", lastCommittedAt: "어제쯤", recentTitles: { 0: "배열 아님" }, totalCount: -4 }
  });
  try {
    await opened.page.waitForFunction(() => document.getElementById("dash-obsidian-tag")?.textContent === "대기 0건");
    assert.match(await readText(opened.page, "#dash-obsidian-list", /대기 중인 퀵 메모가 없습니다/), /대기 중인 퀵 메모가 없습니다/);
    assert.doesNotMatch(await readTextSettled(opened.page, "#dash-obsidian-note", "값이 깨진 payload 에서 최근 커밋 문구가 안 나오는지 보는 부재 단언"), /최근 커밋/);
    assert.deepEqual(opened.errors, []);
  } finally {
    await opened.context.close();
  }

  /* 3) 서버가 실패해도 '기록 없음'으로 단정하지 않는다. */
  opened = await openDashboard(browser, url, { __status: 500 });
  try {
    await opened.page.waitForFunction(() => document.getElementById("dash-obsidian-list")?.textContent.includes("불러오지 못했어요"));
    assert.equal(await readText(opened.page, "#dash-obsidian-tag", "—"), "—");
    assert.deepEqual(opened.errors, []);
  } finally {
    await opened.context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

/* ── status.enc.json 경로(본폰이 현황에 함께 실어 보내는 경우) ───────── */

import { pbkdf2Sync, randomBytes, createCipheriv } from "node:crypto";
import { readText, readTextSettled } from "./lib/stable-text.mjs";

function encryptStatus(pass, payload) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = pbkdf2Sync(pass, salt, 150000, 32, "sha256");
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1, alg: "AES-GCM-256", kdf: "PBKDF2-SHA256", iter: 150000,
    salt: salt.toString("base64"), iv: iv.toString("base64"),
    ct: Buffer.concat([body, tag]).toString("base64")
  };
}

test("모바일 390×844 — status.enc.json 의 obsidianInbox 도 카드에 뜬다", async () => {
  const { server, url } = await startServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const envelope = encryptStatus("round32-status-pass", {
    generatedAt: "2026-12-05T10:05:00+09:00",
    dashboard: {
      updatedAt: "2026-12-05 10:04",
      openTasks: [],
      obsidianInbox: {
        pendingCount: 3,
        lastCommittedAt: "2026-12-05T00:58:00+09:00",
        recentTitles: ["빈돈이 산책", "약국 발주", "주하 준비물"],
        totalCount: 3
      }
    }
  });
  try {
    await page.route("**/data/status.enc.json*", route => route.fulfill({
      status: 200, contentType: "application/json; charset=utf-8",
      body: JSON.stringify(envelope)
    }));
    await page.route("https://ai-debate-room-us.onrender.com/**", async route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname.endsWith("/api/office/status")) {
        await route.fulfill({
          status: 200, contentType: "application/json; charset=utf-8",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify({ ok: true, pin_required: false, pin_valid: true, status_key: "round32-status-pass" })
        });
        return;
      }
      if (pathname.endsWith("/api/office/dashboard")) {
        /* 볼트 dashboard.json 은 아직 없다 — status 쪽 값이 덮이면 안 된다. */
        await route.fulfill({
          status: 200, contentType: "application/json; charset=utf-8",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify({ ok: true, found: false, obsidianInbox: null })
        });
        return;
      }
      await route.fulfill({
        status: 200, contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ ok: false, error: "not_found" })
      });
    });
    await page.route("https://script.google.com/**", route => route.fulfill({
      status: 200, contentType: "application/javascript; charset=utf-8",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ ok: false, error: "unauthorized" })
    }));
    await page.route("https://accounts.google.com/**", route => route.fulfill({
      status: 200, contentType: "text/javascript; charset=utf-8", body: "/* gsi stubbed */"
    }));
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => {
      sessionStorage.setItem("jabis-office-google-session", "round32-oi-token");
      sessionStorage.setItem("jabis-office-pass", "google-session");
    });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
    await page.waitForFunction(() => document.getElementById("dash-obsidian-tag")?.textContent.includes("대기 3건"));
    assert.equal(await readText(page, "#dash-obsidian-tag", "대기 3건"), "대기 3건");
    assert.match(await readText(page, "#dash-obsidian-list", /빈돈이 산책/), /빈돈이 산책/);
    assert.match(await readText(page, "#dash-obsidian-note", /최근 커밋 12\/05 00:58/), /최근 커밋 12\/05 00:58/);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
