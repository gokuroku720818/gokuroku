/* 화면 값이 **안정될 때까지** 기다렸다가 읽는다 (Round 50).

   Round 48~49 는 취소·거절·백오프 배지처럼 늦게 그려지는 라벨 몇 개를 `waitForFunction` 으로
   기다리도록 고쳤다. 대시보드 건수·토스트에는 같은 모양의 단일 읽기
   `assert.match(await page.textContent("#dash-open-count"), /4건/)` 가 남아 있었다. 그 한 번의
   읽기는 목록 응답·기기 저장·다시 그리기 사이에 끼면 이전 값(3건)을 읽고 라운드와 무관하게
   깨진다 — 제품 결함이 아니라 검증이 경합을 기다리지 않은 탓이다.

   `waitText`     : 셀렉터의 textContent 가 패턴에 맞을 때까지 기다린 뒤 같은 값을 돌려준다.
   `waitTextEquals`: 정확히 같은 문자열이 될 때까지 기다린다(건수·배지).
   `waitTextGone` : 패턴이 사라질 때까지 기다린다(목록에서 빠지는 행).

   반환값으로 단언하면 실패 메시지에 실제 값이 남고, 기다림은 `waitForFunction` 하나로 모인다. */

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
