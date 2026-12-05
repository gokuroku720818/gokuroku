/* 카톡 목록 상한 단일 소스 (Round 53).

   `app.js` 는 첫 페이지·이전 페이지 URL 두 곳에 `KT_INBOX_LIMIT` 하나를 쓴다(Round 52). 그런데
   e2e 의 목 서버 응답 픽스처는 여전히 `limit: 300` 을 손으로 적고 있어, 제품 상한을 바꾸면
   목 응답만 옛 값으로 남았다 — "같은 상한"을 확인하는 검증이 정작 다른 값을 흉내 내는 셈이다.

   그래서 픽스처도 제품 코드에서 파생한다: `app.js` 의 `var KT_INBOX_LIMIT = 300;` 한 줄을 읽는다.
   소스에서 읽을 수 없으면 조용히 기본값을 쓰지 않고 던진다 — 상한을 잃은 채 테스트가 도는 것보다
   멈추는 편이 낫다. */
import { readFile } from "node:fs/promises";

export async function readKtInboxLimit(root = new URL("../../", import.meta.url)) {
  const app = await readFile(new URL("app.js", root), "utf8");
  const match = app.match(/var KT_INBOX_LIMIT = (\d+);/);
  if (!match) throw new Error("app.js 에서 KT_INBOX_LIMIT 상수를 찾지 못했습니다");
  return Number(match[1]);
}
