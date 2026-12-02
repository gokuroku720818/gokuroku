/* M7 — 잠금 해제 직후의 '패널 자동 열기'가 사용자가 방금 닫은 패널을 되살리지 않는지 고정한다. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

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

test("사용자가 닫은 패널은 시작 직후 자동 열림이 되살리지 않는다", () => {
  assert.match(app, /var userClosedPanel = false;/);
  assert.match(bodyOf(app, "function closePanel("), /userClosedPanel = true;/);
  /* 자동 열림 타이머는 사용자가 닫은 적이 없을 때만 돈다 */
  assert.match(app, /if \(!sel && !isMobile && !userClosedPanel\)/);
  assert.doesNotMatch(app, /if \(!sel && !isMobile\) \{\s*openPanel\(\{ type: "agent", id: "jarvis" \}\);/);
});
