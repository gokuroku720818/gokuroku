/* 정적 파일 서버 + 현황(`data/status.enc.json`) 한 벌 — Round 56.

   Round 55 까지 23개 테스트 파일이 `startServer()` 를 저마다 복사해 갖고 있었다. 세 모양이었다.

   - 현황을 아예 서빙하지 않는 정적 서버(대부분) — 현황은 `page.route` 가 맡는다.
   - `statusFixture()` 를 안에서 암호화해 싣는 서버(작업함 메모 계열).
   - 모듈 상수 `STATUS_ENVELOPE` 를 그대로 싣는 서버(쌀먹 계열).

   한 벌이 아니면 경로 판정(선행 `/` 제거·디코딩·루트 밖 차단)·MIME·`cache-control` 이 파일마다
   조금씩 달라진다. 실제로 Round 55 에 어떤 파일은 `no-store` 를 빠뜨려(브라우저 캐시가 현황을
   재사용) 테스트가 이유 없이 흔들릴 수 있었다. 이제 서버 규칙은 여기 한 곳이고, 파일은 **자기
   현황 본문**만 넘긴다.

     const { server, url } = await startStatusServer();                  // 정적만
     const { server, url } = await startStatusServer(STATUS_ENVELOPE);   // 현황 포함
     const { server, port } = await startStatusServer(encryptStatusBody(statusFixture(), TEST_PASS));

   돌려주는 값: `{ server, url, port, close }`. `close()` 는 `server.close` 를 프로미스로 감싼
   것이고, 기존처럼 `server.close(resolve)` 로 닫아도 된다.

   Round 57 — MIME 목록은 제품 `sw.js` 의 `ASSETS` 와 **한 곳에서 파생**한다.

   MIME 표를 손으로 관리하면, `sw.js` 가 새 자산 형식(예: `.woff2`·`.mp4`·`.webm`)을 캐시 목록에
   올린 순간 이 서버는 그 파일을 `application/octet-stream` 으로 내보낸다. 브라우저는 그 MIME 의
   스크립트·스타일·폰트를 거부하므로, 테스트는 "제품이 자산을 못 받는다"는 상황을 재현하게 된다
   — 원인은 제품이 아니라 목 서버다. 그래서 `startStatusServer` 는 서버를 열기 전에 캐시 목록의
   모든 확장자가 MIME 표에 있는지 확인하고, 없으면 **그 확장자를 이름으로 대며 던진다**
   (조용한 octet-stream 낙하 금지). 표를 넓히는 곳도 이 파일 한 곳이다.

   Round 58 — 캐시 목록 파서가 `var ASSETS = [...]` 문자 그대로에 의존하지 않는다. `const`·`let`,
   분할 선언(`const CORE = [...]; const ASSETS = [...CORE, "./app.js"]`), 뒤에 덧붙이는 모양
   (`ASSETS = ASSETS.concat([...])`·`ASSETS.push([...])`)을 읽고, 주석 속 따옴표는 자산으로
   보지 않는다. `sw.js` 를 다듬었다고 목 서버가 못 뜽 화면 테스트가 전부 빨개지는 일을 막는다.
*/

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { isKakaoServerPath, kakaoServerBody } from "./kakao-server-fixture.mjs";

export const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const STATUS_PATH = "/data/status.enc.json";

/* 확장자 → MIME — 제품이 캐시하는 자산을 모두 덮어야 한다(`assertAssetMimeCoverage`).
   `charset=utf-8` 을 붙이는 형식은 텍스트로 해석되는 것뿐이다. */
export const MIME = Object.freeze({
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wasm": "application/wasm",
  ".pdf": "application/pdf"
});

/* `sw.js` 의 캐시 목록 — `ASSETS` 의 정본. 선언 키워드(`var`·`let`·`const`)와 배열을 나눠 쓰는
   짜임새를 견딘다(Round 58).

   Round 57 까지는 `/var\s+ASSETS\s*=\s*\[([\s\S]*?)\];/` 한 정규식이었다. `sw.js` 를 `const ASSETS`
   로 바꾸거나 배열을 둘로 나누면(`const CORE = [...]; const ASSETS = [...CORE, "./app.js"]`)
   목록을 못 읽어 **테스트 서버가 뜨지 않는다** — 제품이 멀쩡한데 화면 테스트만 전부 빨개진다.

   이제는 작은 해석기다. 선언된 배열 상수를 모아 두고, `ASSETS` 에 대입되는 식에서 문자열을
   뽑으면서 `...다른배열` 은 그 상수로 펼친다. `ASSETS = ASSETS.concat([...])`·`ASSETS.push([...])`
   처럼 뒤에서 덧붙이는 모양도 같은 목록으로 본다. 주석은 먼저 지운다(주석 속 따옴표 문자열이
   자산으로 새지 않게).
 */
export function assetPaths(swSource) {
  const source = stripComments(String(swSource || ""));
  const arrays = arrayConstants(source);
  const found = [];
  const sites = [
    ...source.matchAll(/\bASSETS\s*=(?!=)\s*/g),
    ...source.matchAll(/\bASSETS\s*\.\s*(?:concat|push)\s*\(\s*/g)
  ].sort((a, b) => a.index - b.index);
  if (!sites.length) {
    throw new Error(
      "status-server: sw.js 에서 `ASSETS` 선언을 찾지 못했습니다 — 캐시 정본을 읽지 못하면 MIME 정합도 확인할 수 없습니다"
    );
  }
  for (const site of sites) {
    const start = site.index + site[0].length;
    const literal = /\[/.test(source[start] || "") ? balancedArray(source, start) : null;
    if (!literal) continue;
    found.push(...expandArray(literal.body, arrays, 0));
  }
  if (!found.length) {
    throw new Error(
      "status-server: sw.js 의 `ASSETS` 에서 자산 경로를 하나도 읽지 못했습니다 — 목록이 비었거나 배열이 아닙니다"
    );
  }
  return [...new Set(found)];
}

/* 블록·줄 주석 제거 — 따옴표 안의 `//`(URL)는 건드리지 않는다. */
function stripComments(source) {
  let out = "";
  let quote = "";
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      out += ch;
      if (ch === "\\") { out += source[i + 1] || ""; i += 1; continue; }
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") { quote = ch; out += ch; continue; }
    if (ch === "/" && source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") i += 1;
      out += "\n";
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
      i += 1;
      continue;
    }
    out += ch;
  }
  return out;
}

/* `[` 위치에서 시작하는 배열 리터럴의 본문과 끝 위치 — 중괄호·따옴표를 세며 맞춘다. */
function balancedArray(source, start) {
  if (source[start] !== "[") return null;
  let depth = 0;
  let quote = "";
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (ch === "\\") { i += 1; continue; }
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") { quote = ch; continue; }
    if (ch === "[") depth += 1;
    else if (ch === "]") {
      depth -= 1;
      if (depth === 0) return { body: source.slice(start + 1, i), end: i };
    }
  }
  return null;
}

/* `const NAME = [...]` 로 선언된 배열 상수 — 펼치기(`...NAME`)의 대상. */
function arrayConstants(source) {
  const table = new Map();
  for (const match of source.matchAll(/(?:^|[^.\w$])(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*(?=\[)/g)) {
    const start = match.index + match[0].length;
    const literal = balancedArray(source, start);
    if (literal && !table.has(match[1])) table.set(match[1], literal.body);
  }
  return table;
}

/* 배열 본문 → 문자열 목록. `...이름` 은 그 상수로 펼친다(깊이 제한으로 순환 선언에서 멈춘다). */
function expandArray(body, arrays, depth) {
  const out = [];
  const tokens = body.match(/\.\.\.[A-Za-z_$][\w$]*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g) || [];
  for (const token of tokens) {
    if (token.startsWith("...")) {
      const name = token.slice(3);
      const nested = arrays.get(name);
      if (nested !== undefined && depth < 4) out.push(...expandArray(nested, arrays, depth + 1));
      continue;
    }
    out.push(token.slice(1, -1));
  }
  return out;
}

/* 자산 목록의 확장자(쿼리·해시 제거, 디렉터리 항목 제외). */
export function assetExtensions(swSource) {
  const exts = new Set();
  for (const asset of assetPaths(swSource)) {
    const clean = asset.split("?")[0].split("#")[0];
    const ext = extname(clean).toLowerCase();
    if (ext) exts.add(ext);
  }
  return exts;
}

/* 캐시 목록에 있는데 MIME 표에 없는 확장자 — 비어 있어야 한다. */
export function missingMimeExtensions(swSource, table = MIME) {
  return [...assetExtensions(swSource)].filter((ext) => !Object.prototype.hasOwnProperty.call(table, ext));
}

/**
 * `sw.js` 캐시 목록과 MIME 표의 정합을 확인한다.
 *
 * @returns {Set<string>} 캐시 목록의 확장자
 * @throws {Error} 캐시 목록을 읽지 못했거나, MIME 이 없는 확장자가 있을 때
 */
export function assertAssetMimeCoverage(root = REPO_ROOT) {
  const swPath = join(root, "sw.js");
  if (!existsSync(swPath)) {
    if (root === REPO_ROOT) {
      throw new Error(`status-server: 제품 sw.js 가 없습니다 (${swPath}) — 캐시 목록의 MIME 정합을 확인할 수 없습니다`);
    }
    return new Set(); /* 테스트 전용 루트 — 제품 캐시 목록과 비교할 대상이 없다 */
  }
  const missing = missingMimeExtensions(readFileSync(swPath, "utf8"));
  if (missing.length) {
    throw new Error(
      `status-server: sw.js 가 캐시하는 확장자에 MIME 이 없습니다: ${missing.join(", ")} — ` +
      "그 자산은 application/octet-stream 으로 떨어져 브라우저가 거부합니다. MIME 표에 추가하세요"
    );
  }
  return assetExtensions(readFileSync(swPath, "utf8"));
}

/** 파일 경로 → MIME. 표에 없으면 octet-stream(마지막 수단 — 캐시 자산은 위 검사가 먼저 막는다). */
export function mimeTypeFor(file, table = MIME) {
  return table[extname(String(file)).toLowerCase()] || "application/octet-stream";
}

/* 현황 본문 — 문자열·Buffer 그대로, 객체는 JSON 으로. `null`/`undefined` 면 서빙하지 않는다. */
function normalizeStatusBody(statusBody) {
  if (statusBody === undefined || statusBody === null) return null;
  if (typeof statusBody === "string") return statusBody;
  if (Buffer.isBuffer(statusBody)) return statusBody.toString("utf8");
  if (typeof statusBody === "object") return JSON.stringify(statusBody);
  throw new TypeError(`startStatusServer: 현황 본문은 문자열·Buffer·객체여야 합니다 (받은 값: ${typeof statusBody})`);
}

/* 루트 밖으로 나가는 경로(`..`, 인코딩된 `..`)를 막는다 — `startsWith(root)` 만 보면
   `/repo-other` 같은 형제 디렉터리가 통과한다. */
function resolveInside(root, relative) {
  if (relative === "" || relative === "/") relative = "index.html";
  if (relative.startsWith("/")) relative = relative.slice(1);
  const file = normalize(join(root, relative));
  if (file !== root && !file.startsWith(root.endsWith(sep) ? root : root + sep)) return null;
  return file;
}

/**
 * 정적 서버를 띄운다.
 *
 * @param {string|Buffer|object|null} [statusBody] `data/status.enc.json` 으로 줄 본문. 넘기지 않으면
 *   저장소의 실제 파일을 그대로 서빙한다(예전 정적 서버와 같은 동작 — 테스트 비밀번호로는 복호화되지
 *   않으므로 화면은 잠금 상태로 뜬다). `null` 도 같은 뜻이다.
 * @param {{root?: string, port?: number, host?: string, statusPath?: string}} [options]
 */
export async function startStatusServer(statusBody = null, options = {}) {
  const root = options.root ? String(options.root) : REPO_ROOT;
  const host = options.host || "127.0.0.1";
  const statusPath = options.statusPath || STATUS_PATH;
  const statusText = normalizeStatusBody(statusBody);
  /* 서버를 열기 전에 정합을 본다 — 실패하면 리슨 소켓을 남기지 않는다(포트 누수). */
  assertAssetMimeCoverage(root);

  const server = createServer(async (req, res) => {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    } catch {
      res.writeHead(400).end("bad request");
      return;
    }
    if (statusText !== null && pathname === statusPath) {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(statusText);
      return;
    }
    /* 카톡 브릿지 서버 선택 파일은 배포 값 대신 테스트 고정값(sub)을 준다 — 저장소의 active 가
       바뀌어도 e2e 의 대상 서버가 흔들리지 않게(`tests/lib/kakao-server-fixture.mjs`). */
    if (isKakaoServerPath(pathname)) {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(kakaoServerBody());
      return;
    }
    const file = resolveInside(root, pathname);
    if (!file) {
      res.writeHead(403).end("forbidden");
      return;
    }
    try {
      const body = await readFile(file);
      res.writeHead(200, {
        "content-type": mimeTypeFor(file),
        "cache-control": "no-store"
      });
      res.end(body);
    } catch {
      res.writeHead(404).end("not found");
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port || 0, host, resolve);
  });
  const port = server.address().port;
  return {
    server,
    port,
    url: `http://${host}:${port}/`,
    close: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  };
}
