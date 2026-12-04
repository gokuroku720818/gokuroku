#!/usr/bin/env node
/* 자가발전 실행 계약은 2026-12-04 사용자 지시로 제거했습니다.
   이 파일은 CI 워크플로가 아직 `node --check` 로 이 경로를 가리켜(워크플로 푸시 권한 없음)
   문법 검사만 통과시키는 **폐기 안내 스텁**입니다. 새 실행은 받지 않습니다. */
export function validateMeetingInput(input) {
  return {
    ok: false,
    error: "selfdev_removed",
    message: "자가발전 회의·코드 자동수정 실행 계약은 제거되었습니다. 이 검증기는 더 이상 입력을 받지 않습니다.",
    input: input == null ? null : "ignored",
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.error("자가발전 실행 계약은 제거되었습니다 (2026-12-04).");
  process.exit(2);
}
