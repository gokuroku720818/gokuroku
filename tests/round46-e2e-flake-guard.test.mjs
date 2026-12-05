import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* Round 46 — e2e 플래이크 재발 방지.
   "📰 뉴스 취소 지연" 테스트가 전체 실행에서 간헐적으로 `waitForFunction: Timeout 30000ms` 로
   깨졌다. 원인은 기다리는 **신호**가 일시적이었던 것이다: ① 로그인 콜백 이벤트를 앱 리스너가
   붙기 전에 보내면 조용히 사라져 화면이 잠긴 채 남고, ② 토스트 문구는 3.2초 뒤 사라지고 다른
   알림(중복 가드·부분 실패·재연결)에 덮인다. 지금은 화면 상태·저장소·시트로 나간 POST 같은
   **지속 신호**로 기다린다. 이 검사는 그 규칙이 코드에서 되돌아가지 않게 지킨다. */

const source = await readFile(new URL("./unlocked-e2e.test.mjs", import.meta.url), "utf8");

function section(startText, endText) {
  const start = source.indexOf(startText);
  assert.ok(start >= 0, `구간을 찾지 못했습니다: ${startText}`);
  const end = source.indexOf(endText, start + startText.length);
  assert.ok(end > start, `구간 끝을 찾지 못했습니다: ${endText}`);
  return source.slice(start, end);
}

test("잠금 해제는 리스너가 늦게 붙어도 이벤트를 다시 보낸다", () => {
  const unlock = section("async function unlockPage(page) {", "test(\"관제 대시보드가");
  assert.match(unlock, /const fire = \(\) => \{/, "로그인 콜백을 한 번만 보내면 늦게 붙은 리스너에서 사라집니다");
  assert.match(unlock, /setInterval\(/, "잠금이 풀릴 때까지 같은 이벤트를 되풀이해야 합니다");
  assert.match(unlock, /clearInterval\(timer\)/, "잠금이 풀린 뒤에는 되풀이를 멈춰야 합니다");
});

test("뉴스 취소 지연 테스트는 토스트 문구가 아니라 지속 신호를 기다린다", () => {
  const flow = section(
    "test(\"📰 뉴스 취소 지연",
    "test(\"보드 카드·릴레이 스레드에서도 결과물을 바로 복사한다\""
  );
  assert.doesNotMatch(flow, /\/취소 요청\/\.test/, "토스트 문구(/취소 요청/)를 기다리면 다른 알림에 덮여 30초 타임아웃이 납니다");
  assert.doesNotMatch(flow, /\/1개월\/\.test/, "토스트 문구(/1개월/)를 기다리면 덮일 수 있습니다");
  assert.match(flow, /TASK_CANCEL #640/, "취소 접수는 시트로 나간 POST 로 확인해야 합니다");
  assert.match(flow, /until\(/, "지속 신호는 노드 쪽 기록과 함께 기다립니다");
  assert.match(flow, /news-acc-check/, "취소 접수 뒤 화면은 확인 버튼으로 기다립니다");
});

test("until 헬퍼는 비동기 검사도 기다린다", () => {
  const helper = section("async function until(check", "async function unlockPage");
  assert.match(helper, /if \(await check\(\)\) return true;/, "Promise 는 항상 참이라 즉시 통과합니다");
  assert.match(helper, /return await check\(\);/, "마지막 확인도 결과를 기다려야 합니다");
});
