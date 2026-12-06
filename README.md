# 피클 비서실 · Pickle Office

잠금을 풀면 **개인 업무·뉴스·증시·체크리스트를 통합 관리하는 개인비서 대시보드**가 먼저 열립니다.
화면은 상단 내비게이션의 네 탭 — `대시보드` · `🥒 피클 대화` · `💬 카톡` · `🗞️ 뉴스` — 으로 나뉘고,
피클 대화 탭에서 지시를 보내면 비서실이 답하고 그 결과가 피드와 작업함 보드에 쌓입니다.
(2D 캔버스 오피스·캐릭터 렌더러는 2026-12-05 Round 42 에서 제거했습니다.)

- 사이트: <https://gokuroku720818.github.io/gokuroku/>
- 모바일: 브라우저 메뉴의 **홈 화면에 추가**로 앱처럼 설치 (PWA)

## 대시보드

| 영역 | 내용 |
| --- | --- |
| KPI 2칸 | 열린 일·대기건 · 정기 자동화 가동 수 |
| 📅 네이버 · 구글 캘린더 | 오늘 일정과 캘린더 바로가기 |
| ✅ 열린 일 · 대기 | 상태 배지와 기한이 붙은 체크리스트 |
| 📱 폰 피클 활동 내역 | 본폰 피클(자비스)이 남긴 최근 활동 |
| 📓 옵시디언 퀵 메모 | 볼트 인박스 미처리 메모와 최근 커밋 |
| ⚙️ 정기 자동화 가동 현황 | 자동화별 주기·가동/정지·마지막 실행 |
| 🎁 경품 이벤트 현황 | 오공·우현 통합 경품 목록(담당·상태 필터, ⟳ 시트 동기화 접수) |
| 🗞️ 지난 브리핑 | 날짜별 모닝 브리핑 뷰어 |
| 🪙 쌀먹 대시보드 | 요약 KPI · 추천코드 · 최근 수익 · 설문 패널 · 쌀먹 루틴 · 경품 응모 |

값은 `data/status.enc.json`을 복호화한 `dashboard` 객체에서 그립니다. 평문 원본은 저장소 밖 `/workspace/pickle-office-data/status.json`에 두고,
`python3 /workspace/scripts/update_pickle_office_status.py --dashboard patch.json`으로 필요한 키만 바꿔 다시 암호화합니다(`blog.todayViews` 같은 객체 키는 병합, 목록은 교체).
공개 페이지이므로 실명·상호·연락처·계정은 넣지 않습니다.

## 화면

| 탭 | 내용 |
| --- | --- |
| 대시보드 | KPI·캘린더·열린 일·폰 피클 활동·옵시디언 퀵 메모·자동화·경품·지난 브리핑·쌀먹 |
| 🥒 피클 대화 | 5개 전용 방(자비스 · 우현 · 서브봇 · 릴레이 채팅방 · 옵시디언 검색방) + 작업함 결과물 보드 |
| 💬 카톡 | 카톡 브릿지 세션 프록시로 방 목록·대화·발신·답장 초안·할 일 추출 |
| 🗞️ 뉴스 | 오늘의 뉴스 보드 + 기간별 분석(1주일~1년) 접수·아코디언 |

- 상세 패널은 오른쪽 사이드 패널(모바일은 바텀시트)로 열리고 `Esc`로 닫힙니다. 닫으면 연 버튼으로 포커스가 돌아옵니다.
- 작업함 상세 모달(`#task-modal`)이 떠 있을 때 `Esc`는 **모달만** 닫습니다. 뒤에 있던 상세 패널은 그대로 남아, 모달을 닫았다고 목록까지 사라지지 않습니다.
- 오피스 맵(방·캐릭터) 화면과 `🏢 오피스 맵`·`대시보드로` 버튼은 삭제했습니다. 모바일 하단 상태 목록은 `🥒 피클 대화` 바로가기와 오늘의 기록만 남습니다.

## 업무 지시

지시는 하나의 업무 파이프라인으로 흐릅니다. 입력창 위의 대상 선택(`🤖 자비스` · `🕵️ 서브봇` · `🩷 우현피클` · `🔄 3대장 릴레이`)에 따라 담당이 달라집니다.

| 대상 | 동작 |
| --- | --- |
| 🤖 자비스 | 구글 시트 작업함에 등록되고, 처리 결과가 피드로 돌아옵니다 |
| 🕵️ 서브봇 | `[서브봇]` 접두사로 등록되어 서브폰 피클의 5분 워커가 조사·탐색을 맡습니다 |
| 🩷 우현피클 | 우현피클 작업함으로 전달합니다(자비스는 처리하지 않습니다) |
| 🔄 3대장 릴레이 | `[릴레이 1단계: 우현피클→자비스→서브봇→자비스]` 접두사로 등록되어 1단계 우현봇(프롬프트 변환)부터 바통터치가 시작됩니다. 피드에 1~4단계 진행 띠와 현재 담당자가 표시됩니다 |

시트 작업(`pending`/`running`)은 피드에 `답변 대기`로 먼저 나타나고, 답변이 도착하면 같은 자리에서 채워집니다. 지시·답변 기록은 피드와 작업함 결과물 보드에 함께 쌓입니다.

### 🤝 에이전트 채팅방 (3대장 릴레이)
`🥒 피클 대화` 탭의 네 번째 서브탭입니다. 작업함의 한 행을 **🩷 우현봇 1단계 프롬프트 변환 → 🤖 자비스 2단계 초안 → 🕵️ 서브봇 3단계 팩트체크·실전팁 → 🤖 자비스 4단계 최종 정리** 바통터치 스레드로 펼쳐 보여 주고, 위쪽 파이프라인 띠에 지금 바통을 잡은 단계를 강조합니다(모바일에서는 2×2로 모두 보입니다). 입력창의 대상(🔄 3대장 릴레이 · 🕵️ 서브봇 · 🩷 우현피클 · 🤖 자비스)에 맞는 접두사를 붙여 같은 작업함으로 접수합니다.

## 숙의(council) 화면은 2026-12-04 개편에서 걷어 냈습니다

비서실 하단 지시창은 이제 **피클 대화 방으로 접수**되고, 여러 비서의 반박·보완이 필요한
안건은 `🔄 릴레이 채팅방`(작업함 `Room=relay`)이 4단계로 이어받습니다. 화면에서 쓰지 않게 된
`.gc-work-*`·`.gc-verdict-*`·`.gc-msg-*` 스타일도 함께 지웠습니다(Round 19).
서버의 `/api/office/council`·`/api/office/work` 도 2026-12-04 정리에서 제거했습니다.
현재 프런트가 부르는 오피스 API 는 `auth/google`·`status`·`chat`·`save-obsidian`·
`dashboard`·`events`·`ssalmeok`·`open-memos`·`briefings`·`automations`·`news-analyses`·
`kakao/*` 입니다(`group-chat`·`market-quotes` 는 화면 호출처가 없습니다).
인증은 Render 환경변수 `GOOGLE_CLIENT_ID`·`OFFICE_SESSION_SECRET`·`OFFICE_ALLOWED_EMAIL`
(기본 `jiwoo700@gmail.com`)로 켜는 Google 계정 로그인이고, 브라우저는 `Authorization: Bearer`
세션 토큰만 보냅니다(PIN 입력 없음).

## 작업함 연동 (구글 시트)

입력창의 지시는 **실제 작업함**에 접수됩니다.

```
하단 입력창 ──CORS POST──▶ Google Apps Script 웹앱 ──▶ 구글 시트 'Pickle Office 작업함' Tasks 탭
                                                          │
우측 패널 · 말풍선 ◀──25초마다 CORS GET── 작업함 목록 ◀───┘   (워커가 Reply·Result 기록)
```

- 시트: `Pickle Office 작업함` · ID `1CoolLpr9HjT4eKZn55rQ9Q6LK-yn69hdsMMaGhWC7qA` · 탭 `Tasks`
- 컬럼: `Id | Task | Room | Status | Reply | Result | CreatedAt | UpdatedAt | Assignee` (`Status` = pending/running/done/failed)
- `Room` 별 규격:

| Room | 쓰는 화면 | `Task` 접두사 | 바통/담당 |
|---|---|---|---|
| `relay` | 🔄 릴레이 채팅방 | `[릴레이 1단계: 우현피클→자비스→서브봇→자비스]` (넘길 때 2·3·4로 교체) | 우현 → 자비스 → 서브봇 → 자비스 |

  목록 GET 은 `Assignee`(I열)를 주지 않으므로(Apps Script `readAll_` 이 A~H 만 읽음), 접두사에 단계를 빠뜨린 행은
  `Reply`·`Result` 의 `[n단계 …]` 머리말로 **다음 진행 단계**를 계산합니다(n단계까지 기록 → n+1단계, `done` → 마지막 단계 완료).
  접두사 표기가 있으면 언제나 그것이 우선입니다.
| `obsidian` | 📚 옵시디언 검색방 | `[자비스] [옵시디언 검색] <질문>` | 자비스(본폰 워커) |
| `news-analysis` | 📰 뉴스 기간별 분석 | `[뉴스분석] period=…` | 우현 → 자비스 |
| `ceo`·`research`·`comms`·`lounge` | 일반 작업함 | `[서브봇]`·`[우현피클]` 또는 없음 | 해당 담당 |

  `obsidian` 방은 웹앱이 `Assignee` 열을 직접 쓸 수 없어(Apps Script 미지원) 비어 있을 수 있습니다. 그래도 `Room=obsidian` + `[자비스] [옵시디언 검색]` 접두사로 자비스 워커가 집고, 서브봇 릴레이 워커는 `Assignee=서브봇`이 아니면 집지 않습니다. 취소는 기존처럼 `[서브봇] TASK_CANCEL #<Id>` 행으로 접수합니다.
- 웹앱 주소는 `app.js`의 `TASKS_API` 상수 하나뿐입니다. 시트 권한·API 키는 페이지에 없습니다.
- 웹앱은 **비밀번호 잠금**이 걸려 있습니다. 읽기는 `pw`(GET 쿼리 또는 POST 본문 `{"action":"list",…}`), 쓰기는 POST 본문 `pw`로 검사하고, 틀리면 `{"ok":false,"error":"unauthorized"}`를 돌려줍니다. 비밀번호 원문은 서버 코드에 없고 SHA-256 해시만 둡니다.
- 읽기는 스크립트가 목록 응답에 `read_via:"post"`를 붙이면 그 세션부터 POST 본문으로 보내 비밀번호가 URL에 남지 않습니다. 표시가 없으면 예전 `GET ?pw=`로 폴백합니다(백엔드 호환). 활성화 방법은 `docs/security/tasks-api-post-read.md`.
- 쓰기·읽기 모두 `credentials: "omit"`, `referrerPolicy: "no-referrer"` 기반 CORS `fetch` JSON(`AbortController` 12초 타임아웃)으로 실제 `{"ok":true}` 응답을 검증합니다. (읽기는 `simple` Content-Type / `GET`으로 프리플라이트 없이 동작)
- `done`이 된 항목은 우측 패널 **최근 결과물**에 뜨고, 누르면 `Reply`·`Result` 전문이 모달로 열립니다. 모달 위의 `📋 전문 복사`는 제목·담당·답변·결과물을 한 번에 클립보드로, `💾 옵시디언 업로드`는 `00_Inbox/<날짜> <제목>.md`로 보관한 뒤 저장 경로 링크를 남깁니다(같은 작업은 보드 카드·릴레이 스레드에서도 바로 실행됩니다).
- 진행 중(`pending`/`running`) 작업은 담당 방 비서의 말풍선에 `📥 대기 중` / `⚙ 처리 중`으로 표시됩니다.
- 지시를 처리해 `Reply`·`Result`를 채우는 주체는 정기 액션 `scheduled-actions/pickle-office-task-worker`입니다.

## 구성

```
index.html            화면 구조 (상단 내비게이션 · 대시보드 · 피클 대화 · 뉴스 · 사이드 패널 · 잠금 화면)
styles.css            디자인 · 다크/라이트 테마 · 데스크톱/모바일 레이아웃
app.js                대시보드 렌더 · 피클 대화 피드 · 작업함 연동 · 쌀먹 대시보드
data/status.enc.json  현황 데이터 (PBKDF2 + AES-GCM 암호문)
data/status.json      쓰이지 않는 옛 placeholder — 커밋 가드가 금지하는 경로
tests/                단위 테스트 + Playwright 브라우저 테스트
manifest.json         PWA 매니페스트
sw.js                 오프라인 캐시 워커 (캐시 이름·에셋 버전은 index.html 버전과 함께 올립니다)
icon*.png, icon.svg   앱 아이콘
```

## 접속 잠금 (Google 로그인)

- 첫 접속 시 잠금 화면이 뜨고, **허용된 Google 계정 로그인**으로만 열립니다. 로그인은 Google Identity Services, 검증은 Render 백엔드(`POST /api/office/auth/google` → `GET /api/office/status`)가 합니다. 비밀번호 입력란은 없습니다.
- 로그인하면 세션 토큰과 `jabis-office-pass=google-session`이 현재 탭의 `sessionStorage`에만 저장됩니다. 새로고침하면 저장된 세션을 서버에 다시 확인한 뒤 열고, 인증에 실패하면 잠금 화면에 사유를 표시합니다.
- 백엔드가 내려주는 `status_key`가 현황 복호화 키입니다. 키가 오지 않으면 현황 카드만 비고 실시간 시세·작업함은 정상 동작합니다.
- 대화 기록은 탭 `sessionStorage`에만 보관하고 세션이 만료되면 함께 지웁니다.
- 접속 PIN 입력 UI 와 수동 잠금 버튼은 2026-12-05 Round 42 에서 제거했습니다 — 인증은 Google 세션 하나입니다.
- 현황 데이터는 잠금 해제 시 `data/status.enc.json`을 Web Crypto(PBKDF2-SHA256 150,000회 + AES-GCM)로 복호화합니다.
- 평문 현황은 이 저장소에 두지 않습니다. 저장소 밖 작업 폴더의 `status.json`을 고친 뒤
  `/workspace/scripts/encrypt_pickle_office_status.py`로 `data/status.enc.json`을 다시 만들어 올립니다.

## 현황 갱신하는 법

정기 액션은 아래 한 줄 헬퍼로 갱신합니다(평문 수정 → 암호화 → 커밋·푸시를 한 번에).

```bash
python3 /workspace/scripts/update_pickle_office_status.py \
  --room research --text "블로그 노출·유입 점검 완료 (조회수 46회)"
```

- `--room` 은 `ceo` | `research` | `comms` | `lounge`, `--text` 는 비식별 한 줄, `--state` 는 `done`(기본)·`failed` 등입니다.
- `--text` 에 상호·실명·연락처·이메일·비밀번호가 들어가면 종료코드 2로 거부합니다.
- `--dry-run` 으로 미리 확인할 수 있고, `--json` 은 결과를 한 줄 JSON으로 돌려줍니다.
- 푸시가 거부되거나 rebase 충돌이 나면 원격 암호문을 복호화해 그 위에 이번 항목을 다시 얹은 뒤 재시도합니다(원격의 다른 갱신은 보존).

저장소 밖 평문 `status.json`(예: `/workspace/pickle-office-data/status.json`)의 값을 직접 고친 뒤
`python3 scripts/encrypt_pickle_office_status.py`로 암호문을 다시 만들어도 됩니다. 다음 새로고침에 반영됩니다.

- `agents[]` — 피클(자비스) 이름·역할·소속 방·기본 말풍선
- `rooms[]` — 대표실의 `status`(`active` | `scheduled` | `standby`), `now`, `tasks[]`, `logs[]`, `outputs[]`
- `timeline[]` — 오늘 실제로 진행된 기록
- `generatedAt` — 데이터 기준 시각 (KST, ISO 8601)

## 비식별 원칙

이 저장소는 공개 페이지입니다. 실명·가족 이름·전화번호·주소·상호·이메일·계정·보유 종목 수량·API 키는
어떤 파일에도 넣지 않습니다. 표기는 '오공 님', '자비스', '블로그', '유튜브', '학사 공지'처럼 일반화된 이름만 씁니다.


## 품질·보안 안전망

- PR·브랜치 변경 시 GitHub Actions가 JavaScript 문법, Node 단위 테스트, Playwright Chromium 브라우저 테스트, diff 공백, 변경 파일 허용 목록 및 대표 시크릿 패턴을 검사합니다. 검사 순서는 문법 → 암호화 봉투 → 전체 테스트(브라우저 포함) → 공백 → 경로·시크릿·diff 예산입니다.
- 테스트가 91개 파일(브라우저 33개)로 늘어 `npm test` 한 프로세스로는 오래 걸리고, 브라우저를 쓰는 파일마다 Chromium 을 새로 띄웠습니다. `npm run test:batch` 는 같은 경계로 네 배치를 나눠 돌리고(`--shard i/n`, `--parallel k`, `--list`), **러너가 브라우저 하나만 띄워** 배치 프로세스가 접속하게 합니다(`tests/lib/shared-browser.mjs`). 공유 브라우저가 없거나(단독 실행) 실행 인자가 필요한 테스트는 예전처럼 각자 띄웁니다 — `--no-shared-browser` 로 끌 수 있습니다. 같은 코드로 847개 테스트가 329초 → 282초(약 14% 단축), 배치 4개 동시(`--parallel 2`)에서는 187초였습니다.
- 브라우저 스모크는 잠금 화면 첫 로드, 콘솔/런타임 오류, 데스크톱 및 390px 모바일 가로 넘침을 확인합니다. `tests/unlocked-e2e.test.mjs`는 로그인 콜백이 쓰는 세션 키를 주입하고 테스트 전용 암호문을 복호화해 잠금 해제 후 대시보드·피드·패널·ESC 포커스 흐름과 결재 카드 버튼(재렌더 뒤 클릭)까지 검증합니다.
- 같은 워크플로우의 `concurrency`는 현재 PR·main 모두 `cancel-in-progress: true`입니다. 연속 푸시가 오면 앞선 판정이 취소될 수 있어, main 푸시는 판정이 끝난 뒤 다음 커밋을 올리는 편이 안전합니다(개선안은 저장소 밖에 대기 중이며 `workflows` 권한이 없어 이 저장소에서 직접 바꾸지 못합니다).
- 평문 status.json, .env, .config, 비밀키, 회의 원문/노트 경로는 커밋 가드에서 차단합니다. 시크릿 패턴 검사는 기본 탐지 규칙이며 전용 시크릿 스캐너를 대체하지 않습니다.
- CI는 data/status.enc.json의 AES-GCM-256/PBKDF2-SHA256 봉투 구조와 salt·IV·암호문 길이도 검사합니다. 이는 구조 검사이며 비밀번호를 이용한 실제 복호화 검증은 아닙니다.
- 브라우저 세션·대화 기록은 탭 `sessionStorage`에만 저장하고 기존 `localStorage` 잔여 값을 이전·삭제합니다. 복호화된 현황 데이터의 영구 localStorage 캐시도 제거했습니다. 접속 PIN 입력 UI 는 폐기되어 PIN 을 DOM 에 그리지 않습니다. 작업함 읽기는 스크립트가 알려 오면 `POST` 본문으로 보내 `?pw=`를 없애고, 그 전에는 예전 `GET` 경로를 유지합니다(M3).
- 서비스 워커는 필수 캐시 설치 실패 시 후보 캐시를 삭제하고 설치를 실패 처리하며, 앱 전용 캐시만 정리하고, 정상 HTTP 응답만 캐시하며, 현황 암호문 오프라인/5xx 폴백 시 캐시 사본 또는 `503` 응답을 반환합니다.
- main 직접 푸시/미검증 병합을 실제로 막으려면 GitHub Settings의 main 브랜치 보호에서 Pull Request와 필수 상태 검사(Static + browser safety checks)를 별도로 활성화해야 합니다.

## 자가발전 기능 제거 (2026-12-04)

사용자 지시로 **자가발전 회의·자가발전 스케줄러·코드 자동수정 실행 계약**을 이 저장소에서 제거했습니다.
`selfdev/`(운영 정책·실행 프로토콜·회의/회차 스키마·모델 라우팅 설정), 관련 설계 문서, 입력 검증기와
그 테스트가 함께 삭제됐습니다. 오피스의 AI 엔진은 피클(자비스) 하나이며, 외부 모델 캐릭터·부서 방도
정리했습니다. 품질 게이트(문법·암호화 봉투·전체 테스트·공백·경로/시크릿·diff 예산)는 그대로 유지합니다.
`scripts/validate-selfdev-input.mjs` 는 CI 워크플로가 아직 이 경로를 문법 검사해(워크플로 푸시 권한 없음)
폐기 안내만 돌려주는 스텁으로 남겨 두었습니다.
