# 자가발전 운영 안전 규칙

## 현재 적용되는 저장소 규칙
- 운영 브랜치에 직접 수정하지 않고 Pull Request로 제안한다.
- 변경 파일은 scripts/validate-change-set.mjs의 허용 목록에 포함되어야 한다.
- 런타임 파일(app.js, index.html, styles.css, sw.js, manifest.json)은 한 회차에 최대 4개, 총 diff 800줄까지만 허용한다(자가발전은 작은 변경이 원칙이며, 2026-12-01 실전 관제 대시보드 대개편처럼 사용자가 승인한 화면 전면 교체를 위해 상한을 3개·150줄에서 올렸다). 초과 변경은 CI에서 차단하고 별도 검토로 분리한다.
- 평문 status.json, .env*, .config/, 비밀키, 회의 원문/노트는 커밋하지 않는다.
- data/status.enc.json은 AES-GCM-256 / PBKDF2-SHA256 봉투 형식, salt/IV/암호문 길이 및 반복 횟수를 CI에서 검사한다. 이는 암호문 구조 검증이지 복호화 성공 증명은 아니다.
- 비밀번호·브레인 PIN·브레인 대화 기록은 localStorage에서 sessionStorage로 이전해 탭 세션 동안만 보관하고, 기존 localStorage 값과 잠금 시(`dropPass`) 세션 값을 제거한다.
- 복호화된 status 데이터의 localStorage 저장/오프라인 평문 fallback을 제거한다. 오프라인은 서비스 워커가 보관한 암호문을 세션 비밀번호로 복호화한다.
- Apps Script 통신은 JSONP `<script>` 및 `mode: "no-cors"` 대신 CORS `fetch` JSON(`AbortController` 12초 타임아웃, `payload.ok === true` 검증)을 사용한다. 단, Apps Script `doGet` 계약상 인증/조회(`GET`)의 `?pw=` 쿼리 전달에 따른 URL/로그 노출 가능성은 남아 있으므로 서버 POST 인증 전환 전까지 유의한다.
- data/status.enc.json은 암호문이지만 공개 저장소에 게시되는 데이터다. 암호화 키와 평문 원본은 별도 비밀 저장소/실행 환경에서만 관리한다.
- 품질 게이트가 실패하면 병합하지 않는다. `tests/smoke.test.mjs`(잠금 첫 로드)와 `tests/unlocked-e2e.test.mjs`(테스트 암호문 기반 잠금 해제 후 캔버스·패널·보안 흐름)로 브라우저 E2E를 검증한다.

## 저장소 관리자에게 필요한 설정
GitHub 저장소 Settings → Branches → main 보호 규칙에서 다음을 설정한다.
1. Require a pull request before merging
2. Require status checks to pass before merging
3. 필수 체크: Static + browser safety checks
4. Require branches to be up to date (선택)
5. 관리자 우회도 가능한 한 제한

현재 자동화가 main 직접 푸시를 기술적으로 막는 것은 아니다. 위 브랜치 보호 규칙을 켜야 실제 차단된다.

## 서비스 워커 복구 원칙
- 새 워커의 필수 자산 캐시 설치가 실패하면 새 워커 설치를 실패 처리하고 기존 활성 워커를 유지한다.
- 활성화 시 jabis-office- 캐시만 정리한다.
- 네트워크 오류/HTTP 오류 응답으로 마지막 정상 캐시를 덮어쓰지 않는다.
- 자동 강제 업데이트나 무조건적인 캐시 삭제는 사용하지 않는다.

## 아직 손대지 않은 외부 실행 환경
자가발전 스케줄러, 일회성 회의 스크립트, 평문 마스터 데이터 및 암호화/푸시 헬퍼는 이 저장소에서 확인되지 않았다. 실제 파일이 있는 실행 워크스페이스에 접근하기 전까지 해당 부분은 미수정 상태로 취급한다.
