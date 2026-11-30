# 피클오피스 자가발전 안전망 구현 계획

> For agentic workers: use the executing-plans skill to implement this plan task-by-task. Steps use checkbox syntax.

**Goal:** PR 기반 자동 검증과 변경 경로 보안 가드를 도입하고 서비스 워커 캐시의 실패 격리 능력을 높인다.

**Architecture:** 정적 사이트 저장소에 Node 내장 테스트, Playwright 브라우저 스모크, GitHub Actions 품질 게이트를 추가한다. 서비스 워커는 실패 시 기존 캐시/워커를 보존하도록 수정한다.

**Tech Stack:** GitHub Actions, Node.js 22, node:test, Playwright Chromium, Service Worker API.

**Spec:** docs/superpowers/specs/2026-12-01-selfdev-safety-design.md

## Global Constraints
- 운영 비밀번호, API 키, 평문 상태 파일을 커밋하지 않는다.
- 기존 로그인·복호화 프로토콜 및 현황 데이터 스키마를 변경하지 않는다.
- 테스트를 통과하지 않은 변경을 main에 병합하지 않는다.
- 변경 파일은 명시적 허용 목록에 포함되어야 한다.

## Review Focus
- 잘못된 경로 정규화와 숨김 파일 우회 — 경로 정책 단위 테스트
- 토큰 탐지의 오탐/누락 — 대표 토큰 및 일반 문장 단위 테스트
- 브라우저 첫 로드 시 콘솔 오류 — 잠금 화면 Playwright 테스트
- 모바일 가로 넘침 — 390px 뷰포트 Playwright 테스트
- 캐시 설치 실패 및 타 origin 캐시 삭제 — 서비스 워커 코드 검사와 후속 통합 테스트

---

### Task 1: 변경 경로 및 시크릿 가드
- [x] scripts/validate-change-set.mjs: 허용 목록, 민감 경로 차단, diff 토큰 패턴 검사
- [x] tests/validate-change-set.test.mjs: 정상 경로·차단 경로·토큰 탐지 테스트

### Task 2: 브라우저 스모크 테스트
- [x] tests/smoke.test.mjs: 로컬 정적 서버, 잠금 화면, 데스크톱/모바일 레이아웃 및 오류 검사

### Task 3: 서비스 워커 캐시 안정화
- [x] sw.js: 원자적 캐시 설치, 앱 캐시만 정리, HTTP 오류 응답 캐시 방지

### Task 4: CI 품질 게이트
- [x] .github/workflows/quality-gates.yml: 문법 검사, 단위 테스트, 브라우저 테스트, diff 및 경로/시크릿 검사

### Task 5: 운영 적용 전 검증
- [ ] GitHub Actions 실행 결과 확인
- [ ] PR diff와 허용 목록 예외 검토
- [ ] 저장소 관리자 설정에서 CI 체크를 main 보호 규칙의 필수 상태 검사로 지정
- [ ] 외부 스케줄러 및 실행 러너의 실제 파일에 접근한 뒤 별도 통합 작업 수행
