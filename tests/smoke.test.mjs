import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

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

test("locked first load renders without uncaught browser errors on desktop and mobile", async () => {
  const { server, url } = await startServer();
  const browser = await chromium.launch({ headless: true });
  try {
    for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
      const context = await browser.newContext({ viewport, serviceWorkers: "block" });
      /* 테스트 origin은 Google OAuth 허용 목록에 없어 GSI 스크립트가 403과 경고를 남긴다.
         검증 대상은 우리 앱이므로 로그인 스크립트는 빈 스텁으로 대체한다. */
      await context.route("https://accounts.google.com/**", route => route.fulfill({
        status: 200, contentType: "text/javascript; charset=utf-8", body: "/* gsi stubbed */"
      }));
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      const response = await page.goto(url, { waitUntil: "networkidle" });
      assert.equal(response.status(), 200);
      assert.equal(await page.title(), "피클 비서실 · Pickle Office");
      assert.equal(await page.locator("#lock-screen").isVisible(), true);
      assert.equal(await page.locator("#google-signin-btn").count(), 1);
      assert.equal(await page.locator("#lock-input, #lock-form").count(), 0,
        "PIN 입력란은 Google 로그인으로 대체되어 남아 있지 않아야 합니다");
      const dimensions = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        content: document.documentElement.scrollWidth
      }));
      assert.ok(dimensions.content <= dimensions.viewport + 1,
        `horizontal overflow at ${viewport.width}px: ${JSON.stringify(dimensions)}`);
      assert.deepEqual(errors, []);
      await context.close();
    }
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});


test("legacy password migrates to tab session and plaintext status cache is removed", async () => {
  const { server, url } = await startServer();
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    await context.addInitScript(() => {
      localStorage.setItem("jabis-office-pass", "legacy-test-password");
      localStorage.setItem("jabis-office-status-v3", JSON.stringify({ privateNote: "must-not-persist" }));
    });
    const page = await context.newPage();
    await page.route("https://script.google.com/**", route => route.abort());
    await page.route("https://accounts.google.com/**", route => route.fulfill({
      status: 200, contentType: "text/javascript; charset=utf-8", body: "/* gsi stubbed */"
    }));
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => sessionStorage.getItem("jabis-office-pass") === "legacy-test-password");
    const storage = await page.evaluate(() => ({
      localPassword: localStorage.getItem("jabis-office-pass"),
      sessionPassword: sessionStorage.getItem("jabis-office-pass"),
      plaintextCache: localStorage.getItem("jabis-office-status-v3")
    }));
    assert.equal(storage.localPassword, null);
    assert.equal(storage.sessionPassword, "legacy-test-password");
    assert.equal(storage.plaintextCache, null);
    await context.close();
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
