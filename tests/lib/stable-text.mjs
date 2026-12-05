/* 화면 값이 **안정될 때까지** 기다렸다가 읽는다 (Round 50 · 53 · 54 · 55).

   Round 48~49 는 취소·거절·백오프 배지처럼 늦게 그려지는 라벨 몇 개를 `waitForFunction` 으로
   기다리도록 고쳤다. 대시보드 건수·토스트에는 같은 모양의 단일 읽기
   `assert.match(await page.textContent("#dash-open-count"), /4건/)` 가 남아 있었다. 그 한 번의
   읽기는 목록 응답·기기 저장·다시 그리기 사이에 끼면 이전 값(3건)을 읽고 라운드와 무관하게
   깨진다 — 제품 결함이 아니라 검증이 경합을 기다리지 않은 탓이다.

   `waitText`     : 셀렉터의 textContent 가 패턴에 맞을 때까지 기다린 뒤 같은 값을 돌려준다.
   `waitTextEquals`: 정확히 같은 문자열이 될 때까지 기다린다(건수·배지).
   `waitTextGone` : 패턴이 사라질 때까지 기다린다(목록에서 빠지는 행).

   Round 53 — "안정될 때까지"만으로는 **이미 안정된 옛 값**을 막지 못한다. 목록을 다시 그리기
   전 화면은 이전 값으로도 안정적이므로, `readText(page, sel)` 는 두 프레임 같은 값을 읽고
   기대 패턴과 어긋난 옛 값을 그대로 돌려줄 수 있었다. 이제 `readText(page, sel, pattern)` 는
   기대 패턴이 **필수**다. 패턴 없이 부르면 던진다(옛 값으로 조용히 통과하지 않게).

   Round 54 — 같은 정규식을 두 번 적던 호출(`assert.match(await readText(page, sel, /X/), /X/)`)이
   테스트 전체에 58곳, `waitText` 쪽에 16곳 있었다. 두 번째 사본은 기다린 식을 한 번 더 확인할 뿐이라
   실패 메시지만 길어지고, 패턴을 고칠 때 한쪽만 고치면 단언이 조용히 느슨해진다. 이제 그 자리는
   `expectText(page, sel, pattern)` 하나로 쓴다 — 기다림과 단언이 같은 식을 쓰고, 실패 메시지에는
   실제 값이 남는다. 부재 단언은 `expectTextGone(page, sel, pattern)` 으로 **조건 자체를 기다린다**.

   Round 55 — 셋을 정리했다.
   1. 기대값을 쓸 수 없는 자리의 탈출구였던 `readTextSettled` 는 호출 0곳이 됐다(Round 54 가
      부재 단언을 `expectTextGone` 으로, 복합 라벨을 `readText(sel, 대표패턴)` 으로 옮긴 뒤).
      쓰지 않는 헬퍼는 "언젠가 필요할 것"이라는 이유로 남겨 두면 다음 라운드가 다시 그리로
      기대값 없는 읽기를 늘린다. 삭제하고, 다시 들어오면 실패하는 가드만 남긴다.
   2. `expectText`/`expectTextGone` 에 `timeout` 옵션. 이제까지 실패는 항상 기본 8초를 기다린
      뒤에야 났다 — 일부러 실패를 확인하는 테스트(가드·음성 경로)는 8초를 세 번씩 버렸고,
      그 지연이 쌓이면 CI 에서 진짜 회귀와 구분이 어려워진다. `{ timeout: 500 }` 처럼 짧게 주면
      **빠르게 실패**한다. 메시지는 기존처럼 네 번째 인자 문자열로도 줄 수 있다.
   3. `timeout` 이 숫자가 아니면 조용히 기본값으로 돌지 않고 던진다 — 0·음수·`"500"` 같은
      실수가 8초 대기로 둔갑하면 왜 느린지 다시 추적해야 한다.

   반환값으로 단언하면 실패 메시지에 실제 값이 남고, 기다림은 `waitForFunction` 하나로 모인다.
*/
import assert from "node:assert/strict";

export const DEFAULT_READ_TIMEOUT_MS = 8000;

export function escapeRegExp(text) {
  return String(text ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function asRegExp(pattern) {
  return pattern instanceof RegExp ? pattern : new RegExp(escapeRegExp(pattern));
}

/* 네 번째 인자 — 문자열이면 실패 메시지, 객체면 `{message, timeout}`. */
function readOptions(value, selector) {
  if (value && typeof value === "object") {
    const { message, timeout } = value;
    if (timeout !== undefined && !(Number.isFinite(timeout) && timeout > 0)) {
      throw new Error(
        `expectText(${selector}) 의 timeout 은 0보다 큰 숫자여야 합니다 — 받은 값: ${JSON.stringify(timeout)}`
      );
    }
    return { message, wait: timeout === undefined ? {} : { timeout } };
  }
  return { message: value, wait: {} };
}

async function waitForText(page, selector, pattern, { timeout = DEFAULT_READ_TIMEOUT_MS } = {}) {
  const re = asRegExp(pattern);
  await page.waitForFunction(
    ({ sel, source, flags }) => {
      const el = document.querySelector(sel);
      return Boolean(el) && new RegExp(source, flags).test(el.textContent || "");
    },
    { sel: selector, source: re.source, flags: re.flags },
    { timeout }
  );
}

export async function waitText(page, selector, pattern, options = {}) {
  await waitForText(page, selector, pattern, options);
  return page.textContent(selector);
}

export async function waitTextEquals(page, selector, expected, options = {}) {
  return waitText(page, selector, new RegExp(`^${escapeRegExp(expected)}$`), options);
}

/* 기대 패턴이 있는 읽기 — e2e 의 기본. 패턴을 빠뜨리면 옛 값으로도 통과할 수 있으므로 던진다. */
export async function readText(page, selector, pattern, options = {}) {
  if (pattern === undefined || pattern === null || pattern === "") {
    throw new Error(
      `readText(${selector}) 에 기대 패턴이 없습니다 — 기다릴 값을 넘기세요. ` +
        `없음을 확인하는 자리면 expectTextGone(page, ${selector}, pattern) 을 쓰세요`
    );
  }
  return waitText(page, selector, pattern, options);
}

export async function waitTextGone(page, selector, pattern, { timeout = DEFAULT_READ_TIMEOUT_MS } = {}) {
  const re = asRegExp(pattern);
  await page.waitForFunction(
    ({ sel, source, flags }) => {
      const el = document.querySelector(sel);
      return Boolean(el) && !new RegExp(source, flags).test(el.textContent || "");
    },
    { sel: selector, source: re.source, flags: re.flags },
    { timeout }
  );
  return page.textContent(selector);
}

/* 기다림 + 단언을 한 번에 — 정규식을 두 번 적지 않는다(Round 54). e2e 의 기본 단언.
 *
 * 네 번째 인자: 실패 메시지 문자열, 또는 `{ message, timeout }`(Round 55 — 빠른 실패). */
export async function expectText(page, selector, pattern, messageOrOptions) {
  const { message, wait } = readOptions(messageOrOptions, selector);
  const text = await waitText(page, selector, pattern, wait);
  assert.match(text, asRegExp(pattern), message || `${selector} 가 기대 패턴 ${String(pattern)} 과 다릅니다: ${text}`);
  return text;
}

/* 조건을 기다리는 부재 단언 — 사라질 때까지 기다린 뒤 없음을 확인한다(Round 54). */
export async function expectTextGone(page, selector, pattern, messageOrOptions) {
  const { message, wait } = readOptions(messageOrOptions, selector);
  const text = await waitTextGone(page, selector, pattern, wait);
  assert.doesNotMatch(text, asRegExp(pattern), message || `${selector} 에 남으면 안 되는 문구가 있습니다: ${text}`);
  return text;
}
