/* Round 51 — 3단계 [실전성·완성도] 13사이클: 토스트 상태 훅과 쌀먹 detail 상한 300.

   왜 훅인가: e2e 가 `#toast` 글자를 한 번 읽어 \"작업을 찾지 못했습니다가 안 떴다\"를 확인했다.
   토스트는 3.2초 뒤 사라지고 다른 알림(갱신·재연결·부분 실패)이 덮으므로, 확인 전에 덮이면
   **버그가 있어도 통과**하고 늦게 읽으면 억울하게 깨졌다(플래이크). 이제 화면은 마지막·최근
   토스트를 `window.__office.toast()`(읽기 전용)와 `#toast` 의 `data-toast-seq/state` 로 남기고,
   e2e 는 \"무슨 토스트가 났나\"라는 지속 신호를 본다.

   이 파일이 고정하는 것:
   1. `pushToast` 가 상태 훅(순번·최근 기록)과 `data-toast-*` 속성을 남긴다(문구·동작은 그대로).
   2. `__office.toast()` 가 읽기 전용 진단으로 노출된다(실사용에도 남는다).
   3. 취소 테스트의 부정 단언이 DOM 글자 읽기에서 상태 훅으로 바뀌었다(`작업을 찾지 못했습니다` 가드 유지).
   4. 쌀먹 계약 `detail` 상한이 화면 `SSAL_INCOME_DETAIL_MAX` 와 같다(계약 자가 검사로 확인).
   5. 캐시 표식이 gc128·sw v228 이상이다.
*/

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { assertCacheVersions } from "./lib/cache-version.mjs";
import { selfCheck } from "../scripts/contract-selfcheck.mjs";

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

test("pushToast 는 상태 훅과 data 속성을 남긴다", () => {
  const body = app.slice(app.indexOf("function pushToast(text, code)"), app.indexOf("function pushSessionLog"));
  assert.ok(body, "pushToast 를 찾지 못했습니다");
  assert.match(body, /toastState\.seq \+= 1/, "순번을 남겨야 테스트가 '몇 번째 토스트'를 본다");
  /* Round 52 — 사건 코드(kind·code)가 상태에 함께 남는다. */
  assert.match(body, /toastState\.last = \{ text: message, seq: toastState\.seq, at: Date\.now\(\), kind: kind, code: String\(code \|\| ""\) \}/);
  assert.match(body, /data-toast-kind/);
  assert.match(body, /data-toast-code/);
  assert.match(body, /toastState\.log\.push\(toastState\.last\)/, "최근 기록이 있어야 덮인 뒤에도 확인한다");
  assert.match(body, /TOAST_LOG_MAX/, "기록은 유계여야 한다");
  assert.match(body, /data-toast-seq/);
  assert.match(body, /data-toast-state", "shown"/);
  assert.match(body, /data-toast-state", "hidden"/, "사라진 뒤 상태도 남긴다");
});

test("__office.toast() 는 읽기 전용 진단으로 노출된다", () => {
  assert.match(app, /toast: function \(\) \{ return toastView\(dbgText\); \}/);
  assert.match(app, /recent: Object\.freeze\(toastState\.log\.map/);
  const surface = app.slice(app.indexOf("var dbgSurface = {"), app.indexOf("window.__office = Object.freeze(dbgSurface)"));
  assert.match(surface, /toast: function \(\)/, "읽기 전용 진단은 e2e=1 없이도 남는다");
});

test("취소 e2e 는 토스트 글자 대신 상태 훅을 본다", async () => {
  const source = await readFile(new URL("./round32-task-cancel-stale.test.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(source, /page\.textContent\("#toast"\)/, "DOM 글자 읽기는 덮이면 거짓 통과한다");
  assert.match(source, /__office\.toast\(\)\.recent/);
  assert.match(source, /취소 요청을 접수/, "긍정 신호(접수 토스트)를 확인한다");
  assert.match(source, /작업을 찾지 못했습니다/, "옛 키 회귀 가드는 남긴다");
});

test("추천코드 복사 e2e 는 패널과 함께 빠졌다 — 남은 e2e 는 토스트 글자를 직접 읽지 않는다", async () => {
  /* 추천코드 패널을 그리지 않게 되면서(2026-12-10 사용자 지시) 복사 e2e 자체가
     round42 에서 빠졌다. 남은 e2e(경품 캘린더·가로 스크롤)는 토스트 DOM 글자를
     직접 읽지 않는다는 규칙만 남긴다. */
  const source = await readFile(new URL("./round42-ssalmeok-interactive.test.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(source, /page\.textContent\("#toast"\)/);
  assert.doesNotMatch(source, /data-ssal-copy/, "추천코드 패널이 없어졌는데 복사 e2e 가 남아 있습니다");
});

test("백오프 라벨도 안정된 뒤에 읽는다(요청 중 표기 단일 읽기 금지)", async () => {
  const source = await readFile(new URL("./round41-accuracy-guard-memory.test.mjs", import.meta.url), "utf8");
  const flow = source.slice(source.indexOf("20초 최소 간격이 끝나면"), source.indexOf("에셋·캐시 버전이 한 헬퍼에서"));
  assert.match(flow, /btn\.disabled && \/잠시 후 다시\//, "요청 중(`재시도 중…`)과 비활성을 구분해 기다려야 한다");
});

test("쌀먹 계약 detail 상한과 화면 상한이 같다", async () => {
  /* Round 52 — 상한 숫자는 계약이 정본이다. 테스트가 300 을 다시 적으면 계약을 고칠 때
     이 줄만 옛 값으로 남아 '두 곳이 같은지'를 보는 검사가 조용히 무의미해진다. */
  const result = selfCheck();
  assert.deepEqual(result.problems, [], result.problems.join(" / "));
  assert.ok(Number(result.contract.detail_limit) >= 200);
  assert.equal(result.contract.app_detail_limit, result.contract.detail_limit);
});

test("캐시 표식이 gc128·sw v228 이상이고 파일끼리 같다", async () => {
  await assertCacheVersions(assert, { minGc: 128, minSw: 228, label: "Round 51" });
});
