# 피클 비서실 단톡방 연쇄 숙의 및 최종 결재판 구현 계획

- Spec: [2026-12-02-pickle-council-design.md](../specs/2026-12-02-pickle-council-design.md)
- 목표: `pickle-office`에서 `/api/office/council` NDJSON 스트리밍을 연결해 담당 비서들의 릴레이 의견 교환과 비서실장 피클의 최종 결재판 UI, 작업함 등록, 심화 재논의, 옵시디언 저장을 TDD로 구현한다.

## 태스크 목록
- [ ] **Task 1**: `tests/office-wiring.test.mjs` 및 `tests/unlocked-e2e.test.mjs`에 `/api/office/council` 스트리밍·릴레이 말풍선·최종 결재 카드·작업함 등록·503 에러 처리 실패 테스트 추가 (RED 확인)
- [ ] **Task 2**: `index.html`, `sw.js` 버전 동기화(`v74`, `20261202council1`) 및 `styles.css` 단톡방 릴레이·최종 결재 카드 스타일 추가
- [ ] **Task 3**: `app.js`에 `askWork` NDJSON 스트리밍(`/api/office/council` + 404 `/api/office/work` 폴백), `animateCouncil` 오피스 맵 연출, `groupChatThreadHTML` 결재판 렌더링, 액션 버튼(`data-work-dispatch`, `data-work-deeper`, `data-work-save`) 구현
- [ ] **Task 4**: `node --check`, `validate-encrypted-status.mjs`, `node --test tests/*.test.mjs`, `git diff --check`, `validate-change-set.mjs` 전수 통과 후 PR 생성 및 병합
