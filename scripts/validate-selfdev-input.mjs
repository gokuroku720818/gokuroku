#!/usr/bin/env node
import { pathToFileURL } from "node:url";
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

/* 직접 실행 판정 — 문자열 조합(`file://${argv[1]}`)은 상대 경로·공백·한글·Windows 경로에서
   어긋나 스텁이 조용히 통과한다. `pathToFileURL` 로 정규화해 비교한다(Round 43). */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.error("자가발전 실행 계약은 제거되었습니다 (2026-12-04).");
  process.exit(2);
}
