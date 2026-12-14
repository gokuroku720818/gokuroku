/* e2e 화면 열기 공용 헬퍼 — `?e2e=1` 을 빠뜨리지 않게 한 곳에서 붙인다 (Round 38).
 *
 * Round 37 까지 테스트마다 정적 서버를 새로 만들고 `page.goto(url + "?e2e=1")` 을 손으로
 * 적었다. 한 곳만 빠뜨리면 화면이 실사용 표면으로 열려 제어 훅(`window.__office.stats` 등)이
 * 없고, 실패 원인이 “테스트가 깨졌다”가 아니라 “주소에 표시가 없다”로 나타나 찾기 어려웠다.
 * 이제 앱을 여는 테스트는 `openOffice()`/`officeUrl()` 만 쓰고, 주소 조합은 여기서만 한다.
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

import { isKakaoServerPath, kakaoServerBody } from "./kakao-server-fixture.mjs";

export const MOBILE_VIEWPORT = { width: 390, height: 844 };

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp"
};

export const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

/* 저장소 정적 파일 서버 — 테스트마다 만들던 것을 하나로. 포트는 OS 가 고른다. */
export async function startStaticServer(root = REPO_ROOT) {
  const base = normalize(root);
  const server = createServer(async (req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    /* 카톡 브릿지 서버 선택 파일은 배포 값 대신 테스트 고정값(sub)을 준다(`kakao-server-fixture.mjs`). */
    if (isKakaoServerPath(pathname)) {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(kakaoServerBody());
      return;
    }
    const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const file = normalize(join(base, relative));
    if (!file.startsWith(base)) { res.writeHead(403).end(); return; }
    try {
      const body = await readFile(file);
      res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404).end("not found");
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    server,
    url: `http://127.0.0.1:${server.address().port}/`,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

/* 주소에 e2e 표시를 붙인다 — 이미 붙어 있으면 다시 붙이지 않는다. */
export function officeUrl(base, { e2e = false } = {}) {
  if (!e2e) return base;
  const url = new URL(base);
  if (url.searchParams.get("e2e") === "1") return url.toString();
  url.searchParams.set("e2e", "1");
  return url.toString();
}

/* 화면 열기 — 기본은 실사용과 같은 주소, `{ e2e: true }` 면 제어 훅까지 연 주소.
 *
 * 기본 대기 전략은 `networkidle` 이 아니라 `domcontentloaded` + **앱이 열렸다는 표식**이다
 * (Round 41). 이 앱은 열려 있는 동안 30초 폴링·뉴스 일정이 계속 도는데, CI 처럼 여러 테스트
 * 파일이 동시에 브라우저를 띄우는 부하에서는 500ms 네트워크 정적이 늦게 와 `networkidle`
 * 대기가 먼저 타임아웃나 “화면이 깨졌다”는 오해를 만들었다. 표식(`window.__office.ready`)은
 * 기다리는 조건이 하나라 부하와 무관하게 같은 시점에 열린다. 느린 데이터가 필요한 테스트는
 * 그 데이터를 직접 기다린다(예: `waitForSelector`).
 */
export async function openOffice(page, base, { e2e = true, waitUntil = "domcontentloaded", readyTimeout = 15000 } = {}) {
  await page.goto(officeUrl(base, { e2e }), { waitUntil });
  await page.waitForFunction(() => !!(window.__office && window.__office.ready), null, { timeout: readyTimeout });
  return page;
}
