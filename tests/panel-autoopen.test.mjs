import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

/* Round 42 — 로그인 0.9초 뒤 `jarvis` 패널을 자동으로 열던 연출을 제거했다.
   화면은 사용자가 누른 것만 연다(자동 열림 타이머·복원 가드가 함께 사라졌다). */
test("시작 직후 패널을 자동으로 열지 않는다", () => {
  assert.doesNotMatch(app, /openPanel\(\{ type: "agent", id: "jarvis" \}\)/);
  assert.equal(/openPanel\(\{ type: "agent"/.test(app), false);
  assert.doesNotMatch(app, /userClosedPanel/);
});
