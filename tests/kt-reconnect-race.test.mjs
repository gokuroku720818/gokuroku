import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* Round 12 레드팀 — 오프라인↔온라인 전환 경합 계약.
   online 복귀 자동 재로드 · 사용자 수동 재시도 · 20초 폴링이 겹칠 때
   (1) 목록 로드는 한 벌만 돌고, (2) 진행 중에 들어온 새로고침은 끝난 뒤 한 번만 따라붙고,
   (3) 끊긴 순간 '깨우는 중' 표시가 남지 않으며, (4) 늦게 온 현황 응답이 새 화면을 덮지 않는다. */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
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

test("카톡 목록 로드는 진행 중이면 새 요청을 만들지 않고 한 번만 따라붙는다", () => {
  const load = bodyOf(app, "function ktLoad(");
  assert.match(load, /if \(ktState\.loading\) \{/, "진행 중 로드를 확인하지 않습니다");
  assert.match(load, /if \(force\) ktState\.reloadQueued = true;/, "수동 새로고침을 예약하지 않습니다");
  assert.match(load, /return ktState\.loadPromise \|\| Promise\.resolve\(\);/, "진행 중인 한 벌을 돌려줘야 합니다");
  assert.match(load, /if \(!ktState\.reloadQueued\) return;[\s\S]*ktLoad\(\{ forceRoom: true \}\)/, "예약된 새로고침을 한 번만 따라붙여야 합니다");
  /* 예전처럼 force 요청을 그대로 병렬로 보내면 안 된다. */
  assert.doesNotMatch(load, /if \(ktState\.loading && !force\) return;/, "force 는 합치지 않고 두 벌을 보내던 동작이 남아 있습니다");
  const stateAt = app.indexOf("var ktState = {");
  assert.notEqual(stateAt, -1, "ktState 를 찾지 못했습니다");
  const state = app.slice(stateAt, stateAt + 900);
  assert.match(state, /loadPromise: null, reloadQueued: false/, "경합 상태를 상태 객체에 둡니다");
});

test("끊긴 순간에는 '서버 깨우는 중' 표시를 내리고 바로 다시 그린다", () => {
  const at = app.indexOf('window.addEventListener("offline", function () {');
  assert.notEqual(at, -1, "offline 핸들러를 찾지 못했습니다");
  const handler = app.slice(at, at + 400);
  assert.match(handler, /ktState\.waking = false;/, "오프라인인데 깨우는 중 표시가 남습니다");
  assert.match(handler, /if \(sel && sel\.type === "kakao"\) ktPaint\(\);/);
});

test("현황 로드는 나중에 시작한 요청의 결과만 반영한다(늦은 실패가 새 성공을 지우지 않는다)", () => {
  const load = bodyOf(app, "function loadStatus(");
  assert.match(load, /statusSeq \+= 1;/, "로드 순번을 올리지 않습니다");
  assert.match(load, /if \(seq !== statusSeq\) return data;/, "옛 응답을 걸러 내지 않습니다");
  const guards = load.match(/if \(seq !== statusSeq\) return data;/g) || [];
  assert.equal(guards.length, 2, "성공·실패 두 경로 모두에서 옛 로드를 걸러야 합니다");
});

test("런타임 캐시 버전과 index.html 의 쿼리가 함께 올라간다", () => {
  const htmlVersions = new Set([...html.matchAll(/(?:app\.js|styles\.css)\?v=([0-9a-z]+)/g)].map(m => m[1]));
  assert.equal(htmlVersions.size, 1, `index.html 의 런타임 쿼리가 서로 다릅니다: ${[...htmlVersions]}`);
  const version = [...htmlVersions][0];
  assert.match(sw, new RegExp(`\\./app\\.js\\?v=${version}`), "sw.js ASSETS 의 app.js 쿼리가 index.html 과 다릅니다");
  assert.match(sw, new RegExp(`\\./styles\\.css\\?v=${version}`), "sw.js ASSETS 의 styles.css 쿼리가 index.html 과 다릅니다");
  const cache = Number((sw.match(/var CACHE = CACHE_PREFIX \+ "v(\d+)";/) || [])[1]);
  assert.ok(cache >= 141, `CACHE 버전이 올라가지 않았습니다: v${cache}`);
});
