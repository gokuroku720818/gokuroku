/* 서버 도착을 기다리는 공용 헬퍼 — 화면 낙관 갱신 경합 (Round 59 #162 → Round 60 전수 점검).

   목록 화면(메모·작업함·뉴스·쌀먹)은 사용자가 누른 순간 **로컬 목록으로 먼저** 그린다. 그래서
   `waitForFunction(... textContent ...)` 가 끝난 직후 `server.state.ops` 나 `posts` 를 읽으면
   아직 비어 있을 수 있다 — 화면은 맞는데 POST 가 뒤늦게 도착하는 경합이다. 이 실패는 CI 에서
   가끔만 나고(PR CI 통과, main push CI 에서 재현) 원인이 제품이 아니라 테스트로 읽힌다.

   반대로 "요청이 나가면 안 된다"는 단언은 반대 방향의 경합이 있다 — 곧바로 읽으면 POST 가 아직
   도착하지 않아 **거짓 통과**한다. 그쪽은 `settle()` 로 짧게 기다린 뒤 단언한다.

   사용:
     const added = await waitForArrival(() => server.state.ops.find(op => op.op === "add"), "메모 추가");
     const sent = await waitForArrival(() => posts.find(p => p.task === "..."), "지시 접수");
     await settle(seeds, 300);            // "나가지 않아야 한다" 단언 앞
     assert.equal(posts.length, before);
*/

/** 조건이 참이 될 때까지 짧게 폴링한다. 값이 없으면 마지막 스냅샷을 보여 주며 던진다. */
export async function waitForArrival(read, label = "서버 도착", { timeoutMs = 4000, intervalMs = 25 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let value = read();
  while (Date.now() < deadline) {
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
    value = read();
  }
  throw new Error(`${label}: 서버에 도착하지 않았습니다 (${timeoutMs}ms) — 마지막 값 ${preview(value)}`);
}

/** `waitForArrival` 의 조건형 — 술어가 참이 되는 순간의 스냅샷을 돌려준다. */
export async function waitUntil(read, predicate, label = "서버 상태", options = {}) {
  const deadline = Date.now() + (options.timeoutMs ?? 4000);
  const intervalMs = options.intervalMs ?? 25;
  let value = read();
  while (Date.now() < deadline) {
    if (predicate(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
    value = read();
  }
  throw new Error(`${label}: 조건이 서버 상태에 나타나지 않았습니다 (${options.timeoutMs ?? 4000}ms) — 마지막 값 ${preview(value)}`);
}

/** "나가지 않아야 한다" 단언 앞의 짧은 침묵 — 그 사이 도착한 요청까지 세게 한다. */
export function settle(ms = 300) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function preview(value) {
  try {
    const text = JSON.stringify(value);
    return text && text.length > 400 ? `${text.slice(0, 400)}…` : text;
  } catch {
    return String(value);
  }
}
