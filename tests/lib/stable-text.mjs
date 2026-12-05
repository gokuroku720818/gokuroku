/* 화면 값이 **안정될 때까지** 기다렸다가 읽는다 (Round 50 · Round 53).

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
   기대 패턴과 어긋난 옛 값을 그대로 돌려줄 수 있었다. 이제 규칙은 둘로 나뉜다.

   - `readText(page, sel, pattern)` — 기대 패턴 **필수**. 단언과 같은 식을 넘기면 "그 값이
     나타날 때까지" 기다린 뒤 읽는다. 패턴 없이 부르면 던진다(옛 값으로 조용히 통과하지 않게).
   - `readTextSettled(page, sel, why)` — 기대 패턴을 쓸 수 없는 자리(부재 단언·전후 비교·여러
     값을 이어서 검사)만. 왜 기대값이 없는지 사유를 **글자로** 남기고, 두 프레임 안정된 뒤 읽는다.
     사유가 없으면 던진다 — "그냥 읽기"가 다시 슬그머니 늘지 않게.

   반환값으로 단언하면 실패 메시지에 실제 값이 남고, 기다림은 `waitForFunction` 하나로 모인다.

   Round 54 — 같은 정규식을 두 번 적던 호출(`assert.match(await readText(page, sel, /X/), /X/)`)이
   테스트 전체에 58곳, `waitText` 쪽에 16곳 있었다. 두 번째 사본은 기다린 식을 한 번 더 확인할 뿐이라
   실패 메시지만 길어지고, 패턴을 고칠 때 한쪽만 고치면 단언이 조용히 느슨해진다. 이제 그 자리는
   `expectText(page, sel, pattern)` 하나로 쓴다 — 기다림과 단언이 같은 식을 쓰고, 실패 메시지에는
   실제 값이 남는다. 부재 단언(`assert.doesNotMatch(await readTextSettled(...), /X/)`)도
   `expectTextGone(page, sel, pattern)` 으로 바꿔 **조건 자체를 기다린다**(두 프레임 안정 대기 불필요). */
import assert from "node:assert/strict";

export function escapeRegExp(text) {
  return String(text ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function asRegExp(pattern) {
  return pattern instanceof RegExp ? pattern : new RegExp(escapeRegExp(pattern));
}

async function waitForText(page, selector, pattern, { timeout = 8000 } = {}) {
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
      `readText(${selector}) 에 기대 패턴이 없습니다 — 기다릴 값을 넘기거나, 기대값을 쓸 수 없는 ` +
        `자리면 readTextSettled(page, selector, "사유") 를 쓰세요`
    );
  }
  return waitText(page, selector, pattern, options);
}

/* 기대 패턴을 쓸 수 없는 읽기 — 왜 없는지를 사유로 남긴다(부재 단언·전후 비교·복합 검사). */
export async function readTextSettled(page, selector, why, options = {}) {
  if (typeof why !== "string" || !why.trim()) {
    throw new Error(`readTextSettled(${selector}) 에 사유가 없습니다 — 기대값을 못 쓰는 이유를 적으세요`);
  }
  await page.waitForFunction(
    ({ sel }) => Boolean(document.querySelector(sel)),
    { sel: selector },
    { timeout: options.timeout || 8000 }
  );
  await page.evaluate(async (sel) => {
    const el = document.querySelector(sel);
    let last = el ? el.textContent || "" : null;
    for (let i = 0; i < 30; i += 1) {
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 16)));
      const now = el ? el.textContent || "" : null;
      if (now !== null && now === last) return;
      last = now;
    }
  }, selector);
  return page.textContent(selector);
}

export async function waitTextGone(page, selector, pattern, { timeout = 8000 } = {}) {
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

/* 기다림 + 단언을 한 번에 — 정규식을 두 번 적지 않는다(Round 54). e2e 의 기본 단언. */
export async function expectText(page, selector, pattern, message) {
  const text = await waitText(page, selector, pattern);
  assert.match(text, asRegExp(pattern), message || `${selector} 가 기대 패턴 ${String(pattern)} 과 다릅니다: ${text}`);
  return text;
}

/* 조건을 기다리는 부재 단언 — 사라질 때까지 기다린 뒤 없음을 확인한다(Round 54). */
export async function expectTextGone(page, selector, pattern, message) {
  const text = await waitTextGone(page, selector, pattern);
  assert.doesNotMatch(text, asRegExp(pattern), message || `${selector} 에 남으면 안 되는 문구가 있습니다: ${text}`);
  return text;
}
