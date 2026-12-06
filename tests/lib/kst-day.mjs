/* KST '오늘' 기준 상대 날짜 — 고정 날짜 픽스처가 그 날이 지나며 뒤집히지 않게 (Round 75).
 *
 * 2026-12-07 자정에 `prize-events`·`unlocked-e2e` 의 고정 마감일이 과거가 되며 main 테스트가
 * 실제로 뒤집혔다. 같은 함정이 '앞으로 올 마감'을 고정 날짜로 적은 여러 테스트에 남아 있었다.
 * 판정 기준은 화면과 같은 **한국 날짜**(kstToday)다 — 기기 시간대가 아니라 KST 자정에서 센다.
 *
 *     kstDayText(0)   → 오늘 (KST)
 *     kstDayText(-5)  → 5일 전
 *     kstDayText(3)   → 3일 뒤
 *
 * `now` 를 주면 그 순간 기준으로 센다(경계 테스트용). 반환은 `YYYY-MM-DD`.
 */
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

export function kstToday(now = Date.now()) {
  const k = new Date(now + KST_OFFSET_MS);
  return `${k.getUTCFullYear()}-${String(k.getUTCMonth() + 1).padStart(2, "0")}-${String(k.getUTCDate()).padStart(2, "0")}`;
}

export function kstDayText(offsetDays, now = Date.now()) {
  const k = new Date(now + KST_OFFSET_MS);
  const at = new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() + offsetDays));
  return `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, "0")}-${String(at.getUTCDate()).padStart(2, "0")}`;
}
