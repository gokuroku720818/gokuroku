import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* 💬 카톡 탭 계약 — 브라우저는 오피스 세션(Bearer)으로 /api/office/kakao/* 프록시만 쓴다.
   ⚠️ GET /api/kakao/outbox 는 발신 큐를 선점(claim)해 공기폰 메신저봇R 발송을 끊으므로
   어떤 경로로도 호출하면 안 된다. 그 계약을 여기서 고정한다. */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
const sw = await readFile(new URL("../sw.js", import.meta.url), "utf8");

/* 함수 본문만 잘라 계약을 검사한다(주석·다른 호출부와 섞이지 않게). */
function bodyOf(source, marker) {
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `${marker} 를 찾지 못했습니다`);
  const open = source.indexOf("{", start + marker.length);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  throw new Error(`${marker} 본문의 끝을 찾지 못했습니다`);
}

test("💬 카톡 탭이 상단 내비게이션에 있고 카톡 화면으로 전환한다", () => {
  assert.match(html, /data-screen="kakao"[^>]*>💬 카톡<\/button>/);
  assert.match(app, /if\(name==="kakao"\)root\.dataset\.view="kakao"/);
  assert.match(app, /openPanel\(\{type:"kakao",id:"kakao"\}\);ktOpen\(\)/);
  assert.match(app, /sel\.type === "kakao"/);
});

test("카톡은 오피스 프록시만 호출하고 브릿지 키·선점 엔드포인트를 쓰지 않는다", () => {
  for (const path of ["/api/office/kakao/status", "/api/office/kakao/inbox", "/api/office/kakao/send"]) {
    assert.ok(app.includes(path), `${path} 를 쓰지 않습니다`);
  }
  assert.doesNotMatch(app, /"\/api\/kakao\//, "브릿지 키가 필요한 /api/kakao/* 를 직접 부르면 안 됩니다");
  assert.doesNotMatch(app, /X-Bridge-Key/, "브릿지 키를 브라우저에 두면 안 됩니다");
  assert.match(app, /outbox 는 조회가 아니라 발신 큐 '선점\(claim\)'/, "선점 금지 이유를 코드에 남겨야 합니다");
  assert.match(app, /ktQueueText[\s\S]*outbox_counts/, "대기열은 status 의 outbox_counts 로만 표시합니다");
});

test("오프라인이면 카톡 머리가 '연결됨' 대신 오프라인을 말하고, 다시 연결되면 스스로 갱신한다", () => {
  const chip = bodyOf(app, "function ktChipText(");
  /* 오프라인 판정이 상태(error)보다 먼저다 — 끊긴 회선이면 원인을 '연결 오류'로 뭉개지 않는다. */
  assert.match(chip, /if \(isOffline\(\)\) return "오프라인/, "오프라인일 때 '연결됨'을 그대로 두면 저장된 대화를 새 대화로 오해합니다");
  assert.ok(chip.indexOf("isOffline()") < chip.indexOf("ktState.error"), "오프라인 판정이 오류 문구보다 앞서야 합니다");
  assert.match(app, /function isOffline\(\) \{\s*return typeof navigator !== "undefined" && navigator\.onLine === false;/);
  assert.match(app, /chip\.classList\.toggle\("is-error", !!ktState\.error \|\| isOffline\(\)\)/, "오프라인 배지도 오류색이어야 눈에 띕니다");
  assert.match(app, /window\.addEventListener\("offline", function \(\) \{\s*ktState\.waking = false;\s*if \(sel && sel\.type === "kakao"\) ktPaint\(\);/, "끊긴 순간 바로 다시 그려야 합니다");
  assert.match(app, /window\.addEventListener\("online", function \(\) \{\s*if \(!isUnlocked\(\)\) return;\s*refreshAfterReconnect\(\);/, "연결되면 카톡 화면이 스스로 복구해야 합니다");
  assert.match(app, /if \(isOffline\(\)\) return "오프라인입니다 · 인터넷이 연결되면 자동으로 다시 시도합니다";/);
  const canWake = bodyOf(app, "function ktCanWake(");
  assert.match(canWake, /if \(isOffline\(\)\) return false;/, "오프라인이면 45초 깨우기 대기를 붙잡지 않습니다");
});

test("카톡 화면 구성 — 검색·⭐즐겨찾기·미확인 배지·말풍선·요약·전송", () => {
  assert.match(app, /id="kt-search"/);
  assert.match(app, /KT_FAV_KEY = "jabis-office-kakao-fav-v1"/);
  assert.match(app, /if \(a\.fav !== b\.fav\) return a\.fav \? -1 : 1;/, "즐겨찾기가 맨 위로 정렬되어야 합니다");
  assert.match(app, /class="kt-badge"/, "미확인 배지");
  assert.match(app, /class="kt-row out is-/, "보낸 말풍선(오른쪽)");
  assert.match(app, /class="kt-row in"/, "받은 말풍선(왼쪽)");
  assert.match(app, /class="kt-day"/, "날짜 구분선");
  assert.match(app, /id="kt-form"/);
  assert.match(app, /ktSummarize/);
  assert.match(app, /\/api\/office\/chat/, "방 요약은 기존 브레인/제미나이 API를 쓴다");
  assert.match(app, /KT_SEEN_KEY = "jabis-office-kakao-seen-v1"/);
  assert.match(app, /KT_WAKE_WAIT_MS = 45000/, "잠든 Render를 기다리는 두 번째 시도");
  assert.match(app, /function ktCanWake\(err\)/, "시간초과·5xx·네트워크 실패만 깨우기 재시도");
  assert.match(app, /err\.name === "AbortError"\) return true/, "첫 시도가 끊기면 깨우는 중으로 다시 시도");
  assert.match(app, /id="kt-wake"/, "서버 깨우는 중 안내");
  assert.match(app, /KT_SENT_KEY = "jabis-office-kakao-sent-v1"/);
});

test("보낸 말풍선은 서버 발신 이력으로 발송 예약→전송 중→발송 완료/실패를 보여 준다", () => {
  /* 선점하지 않는 읽기 전용 프록시만 쓴다(브릿지 키·선점 엔드포인트 금지). */
  assert.match(app, /\/api\/office\/kakao\/outbox/, "읽기 전용 발신 이력 프록시를 써야 합니다");
  assert.match(app, /function ktMergeOutbox/, "서버 이력을 로컬 예약 목록에 합칩니다");
  assert.match(app, /return "발송 예약"/);
  assert.match(app, /return "전송 중"/);
  assert.match(app, /return "✓ 발송 완료"/);
  assert.match(app, /return "실패"/);
  assert.match(app, /class="kt-status st-\' \+ esc\(it\.status/, "상태별 클래스로 색을 구분합니다");
  assert.match(css, /\.kt-status\.st-failed \{ color: #ff9a9a; \}/);
  assert.match(css, /\.kt-out \{ display: flex; flex-direction: column; align-items: flex-end;/);
  /* 상태가 붙은 발신 기록만 남기고 예전(상태 없는) 기록은 버린다 */
  assert.match(app, /function ktSentFromStore/);
});

test("버퍼를 넘어선 과거 대화는 아카이브 페이징으로 이어 읽는다", () => {
  /* 상한은 화면 상수 한 곳이 정본 — 두 URL 이 같은 값을 쓰는지 본다(Round 52). */
  assert.match(app, /var KT_INBOX_LIMIT = 300;/);
  const inboxUrls = app.match(/inbox\?room=" \+ encodeURIComponent\(room\) \+ "&limit=" \+ KT_INBOX_LIMIT \+ "&include_archive=1/g) || [];
  assert.equal(inboxUrls.length, 2, "첫 페이지·이전 페이지 모두 같은 상한을 씁니다");
  assert.match(app, /function ktLoadOlder/, "위로 더 로더가 있어야 합니다");
  assert.match(app, /id="kt-older"/, "이전 대화 더 보기 버튼");
  assert.match(app, /before=" \+ \(oldest \+ 1\)/, "가장 오래된 시각을 커서로 씁니다");
  assert.match(css, /\.kt-older button \{[^}]*min-height: 34px/);
});

test("공기폰 무음 단절·발신 지연은 카톡 탭 상단 배지로 알린다", () => {
  /* 서버 status 의 생존 신호만 읽는다(브릿지 키·선점 엔드포인트 금지). */
  assert.match(app, /function ktBridgeNotice/, "배지 문구를 만드는 함수가 있어야 합니다");
  assert.match(app, /last_bridge_seen_at/);
  assert.match(app, /bridge_silent_seconds/);
  assert.match(app, /stale_outbox_count/);
  assert.match(app, /bridge_alert_active/);
  assert.match(app, /id="kt-bridge"/, "상단 배지 요소");
  assert.match(app, /⚠️ 공기폰 연결 지연 \(마지막 응답 " \+ mins \+ "분 전\)/);
  assert.match(app, /" · 미전송 " \+ stale \+ "건 대기"/, "미전송 대기 건수를 함께 안내합니다");
  assert.match(app, /ktSetNotice\("kt-bridge", ktBridgeNotice\(\)\)/, "지연이 풀리면 배지를 감춥니다");
  assert.match(css, /\.kt-bridge \{[^}]*border: 1px solid rgba\(224, 108, 96, \.45\)/);
});

test("카톡 화면은 데스크톱 2단 · 모바일 목록↔대화 · safe-area를 지킨다", () => {
  assert.match(css, /html\[data-view="kakao"\] \.panel\{position:fixed/);
  assert.match(css, /\.kt-body \{[^}]*grid-template-columns: 288px minmax\(0, 1fr\)/);
  assert.match(css, /\.kt-shell:not\(\.kt-open\) \.kt-chat-col \{ display: none; \}/);
  assert.match(css, /\.kt-shell\.kt-open \.kt-rooms-col \{ display: none; \}/);
  assert.match(css, /\.kt-form \{[^}]*env\(safe-area-inset-bottom\)/);
  assert.match(css, /\.kt-room \{[^}]*min-height: 56px/);
});

test("✨ 답장 초안은 후보만 받아 입력창에 채우고 절대 자동 전송하지 않는다", () => {
  /* 카톡 오발송 금지 — 초안 생성·칩 채우기 어느 경로도 발송 API를 부르면 안 된다. */
  assert.match(app, /id="kt-suggest-btn"/);
  assert.match(app, /\/api\/office\/kakao\/suggest-replies/);
  assert.match(app, /KT_DRAFT_TIMEOUT_MS = 60000/);
  assert.match(app, /function ktSuggestReplies/);
  assert.match(app, /function ktFillReply/, "칩 → 입력창 채우기 함수");
  const suggest = app.slice(app.indexOf("function ktSuggestReplies"), app.indexOf("function ktFillReply"));
  assert.doesNotMatch(suggest, /ktSend\(/, "초안을 받은 뒤 자동 전송하면 안 됩니다");
  assert.doesNotMatch(suggest, /\/api\/office\/kakao\/send/, "초안 경로는 발송 API를 부르지 않습니다");
  const fill = app.slice(app.indexOf("function ktFillReply"), app.indexOf("function ktExtractTodos"));
  assert.match(fill, /input\.value = String\(r\.text/, "입력창에 텍스트만 채웁니다");
  assert.match(fill, /input\.focus\(\)/);
  assert.doesNotMatch(fill, /ktSend\(/, "칩을 눌러도 자동 전송하지 않습니다");
  assert.match(app, /확인하고 직접 전송하세요/);
  assert.match(css, /\.kt-chip-reply \{/);
  /* 초안 카드가 대화창을 다 먹지 않게 전체 높이를 묶고, 그 안에서 스크롤한다 */
  assert.match(css, /\.kt-draft \{[^}]*max-height: 40vh; overflow-y: auto/);
  /* 고른 후보가 어느 칩인지 화면에 남는다 */
  assert.match(app, /is-picked/, "채운 초안 칩 표시");
  assert.match(css, /\.kt-chip-reply\.is-picked \{/);
});

test("전송 버튼을 연타해도 같은 메시지가 두 번 예약되지 않는다", () => {
  assert.match(app, /sending: false/, "전송 중 상태를 들고 있어야 합니다");
  const send = app.slice(app.indexOf("function ktSend"), app.indexOf("function ktToggleFav"));
  const guard = send.indexOf("if (ktState.sending) return;");
  assert.ok(guard >= 0, "전송 중 재진입을 막는 가드가 없습니다");
  assert.ok(send.indexOf("ktState.sending = true") > guard, "가드 뒤에서 전송 중으로 표시해야 합니다");
  assert.match(send, /ktState\.sending = false/, "응답이 오면 다시 보낼 수 있어야 합니다");
  const paint = app.slice(app.indexOf("function ktPaint()"), app.indexOf("function ktScrollThread"));
  assert.match(paint, /send\.disabled = !ktState\.room \|\| ktState\.sending/, "전송 중에는 버튼을 잠그고");
  assert.match(paint, /send\.textContent = ktState\.sending \? "…" : "전송"/, "진행 중임을 버튼에 보여 줍니다");
});

test("📌 할 일 추출은 담당 4종(자비스/명왕서브봇/우현피클/3대장 릴레이)을 골라 작업함에 접수한다", () => {
  assert.match(app, /id="kt-todo-btn"/);
  assert.match(app, /\/api\/office\/kakao\/extract-todos/);
  assert.match(app, /function ktExtractTodos/);
  assert.match(app, /data-kt-todo-target/, "행별 담당 선택");

  /* 담당 4종 — 값은 AGENT_ROOM_PREFIX 키와 같다 */
  const targets = app.slice(app.indexOf("var KT_TODO_TARGETS"), app.indexOf("var KT_TODO_TARGET_DEFAULT"));
  [
    ["jarvis", "🤖 자비스"],
    ["subbot", "🍊 명왕서브봇"],
    ["uwon", "🩷 우현피클"],
    ["relay", "🔄 3대장 릴레이"]
  ].forEach(([key, label]) => {
    assert.match(targets, new RegExp(`key: "${key}"[^}]*label: "${label}"`), `${label} 선택지`);
  });
  assert.equal((targets.match(/key: "/g) || []).length, 4, "담당은 4종입니다");
  /* 셀렉트 옵션은 그 4종 목록에서 그려진다 */
  const card = app.slice(app.indexOf("function ktDraftHTML"), app.indexOf("function ktPaintDraft"));
  assert.match(card, /KT_TODO_TARGETS\.map\(function \(o\)/, "셀렉트 옵션은 4종 목록에서 생성");
  assert.match(card, /value="' \+ esc\(o\.key\) \+ '"/, "옵션 값은 담당 키(이스케이프)");
  assert.match(card, /ktTodoTarget\(d\.target\[t\.task\]\)/, "행별 선택을 상태에서 되살린다");
  assert.match(app, /\u2705 접수됨/, "접수된 행은 완료 표시");

  /* 접수는 기존 작업함 경로(postTask)를 그대로 쓰고, 접두사는 AGENT_ROOM_PREFIX 한 곳에서 가져온다 */
  const prefixes = app.slice(app.indexOf("var AGENT_ROOM_PREFIX"), app.indexOf("var RELAY_TARGET_HINT"));
  assert.match(prefixes, /subbot: SERVANT_TAG \+ " "/, "[서브봇] 접두사");
  assert.match(prefixes, /uwon: PARTNER_TAG \+ " "/, "[우현피클] 접두사");
  assert.match(prefixes, /jarvis: ""/, "자비스는 접두사 없음");
  const add = app.slice(app.indexOf("function ktAddTodo"), app.indexOf("function bindKakaoEvents"));
  assert.match(add, /postTask\(text, taskPostRoom\(pick\.key, "ceo"\)/, "Apps Script 작업함 등록 경로를 그대로 재사용합니다");
  assert.match(add, /AGENT_ROOM_PREFIX\[pick\.key\] \+ t\.task/, "담당별 접두사를 붙입니다");
  assert.match(add, /pick\.toast/, "토스트 문구도 고른 담당에 맞게");
  assert.match(add, /pick\.live \+ " 작업함 접수/, "실시간 로그도 고른 담당 이름으로");

  /* 다시 그려져도 선택이 유지된다 — change 이벤트도 4종을 기억한다 */
  const change = app.slice(app.indexOf('shell.addEventListener("change"'), app.indexOf('var form = document.getElementById("kt-form")'));
  assert.match(change, /ktTodoTarget\(picker\.value\)\.key/, "change 이벤트는 4종 담당을 그대로 기억");
  assert.match(css, /\.kt-tools \{/);
  assert.match(css, /\.kt-todo-add \{/);
});

test("📅 할 일을 일정으로 등록할 때는 확인 시트에서 '등록'을 눌러야만 작업함에 접수한다", () => {
  /* 목록 버튼은 모달만 열고, POST 는 ktSubmitCalendar 안에서만 나간다. */
  const card = app.slice(app.indexOf("function ktDraftHTML"), app.indexOf("function ktPaintDraft"));
  assert.match(card, /data-kt-todo-cal="' \+ i \+ '"/, "행마다 📅 일정 등록 버튼");
  assert.match(card, /📅 일정 등록/, "버튼 문구");
  assert.match(html, /id="cal-modal"/, "확인 모달 자리");
  for (const id of ["cal-summary", "cal-date", "cal-time", "cal-memo", "cal-submit", "cal-cancel"]) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} 입력·버튼`);
  }

  const open = bodyOf(app, "function ktOpenCalendar");
  assert.doesNotMatch(open, /postTask|fetch\(/, "모달을 여는 것만으로는 아무것도 보내지 않는다");
  assert.match(open, /t\.when/, "추출된 날짜·시간으로 미리 채운다");

  const submit = bodyOf(app, "function ktSubmitCalendar");
  assert.match(submit, /postTask\(text, "ceo"/, "등록은 기존 작업함 경로");
  assert.match(submit, /calTaskText\(payload\)/, "서브봇 워커가 처리할 표식(한 줄 빌더)");
  assert.match(bodyOf(app, "function calTaskText"), /\[서브봇\] CALENDAR_ADD /, "표식은 빌더 한 곳에만");
  assert.match(submit, /calPayload\(/, "제목·날짜·시간·메모를 다듬어 JSON 한 줄로");
  assert.match(submit, /calDateOk\(payload\.date\)/, "달력 날짜 검증");
  assert.match(submit, /calTimeOk\(payload\.time\)/, "시간 범위 검증");
  assert.doesNotMatch(submit, /attendees|invite|초대/, "참석자 초대·외부 발송 없음");

  /* 목록 클릭은 모달만 열고, 등록 클릭은 확인 시트로 간다 */
  const bind = app.slice(app.indexOf("function bindKakaoEvents"), app.indexOf("function ktStartPolling"));
  assert.match(bind, /data-kt-todo-cal/, "목록 클릭 배선");
  assert.match(bind, /ktOpenCalendar\(/, "클릭은 모달 열기만");
  assert.match(css, /\.kt-todo-cal \{/);
  assert.match(css, /\.cal-field input/);
});

test("캐시 버전은 index.html 과 sw.js 가 함께 올라간다", () => {
  const htmlVersion = html.match(/app\.js\?v=(\w+)/)[1];
  assert.equal(html.match(/styles\.css\?v=(\w+)/)[1], htmlVersion);
  assert.match(sw, new RegExp(`\\./app\\.js\\?v=${htmlVersion}`));
  assert.match(sw, new RegExp(`\\./styles\\.css\\?v=${htmlVersion}`));
  const cacheVersion = Number(sw.match(/var CACHE = CACHE_PREFIX \+ "v(\d+)";/)[1]);
  assert.ok(cacheVersion >= 123, `캐시 버전 v${cacheVersion}`);
});

/* ── Round 2: 폴링·타이머 생명주기와 문구 헬퍼 단일화 ─────────────────── */

test("카톡 폴링은 화면 생명주기를 따르고 겹친 요청을 한 벌로 합친다", () => {
  assert.match(app, /function ktStopPolling\(\)/, "폴링을 멈추는 문이 있어야 합니다");
  assert.match(app, /clearInterval\(ktState\.timer\)/);
  assert.match(app, /if\(name!=="kakao"\)ktStopPolling\(\);/, "다른 화면으로 가면(피클 대화 포함) 카톡 폴링을 멈춥니다");
  assert.match(app, /if \(closed && closed\.type === "kakao"\) ktStopPolling\(\);/, "패널을 닫아도 멈춥니다");
  assert.match(app, /if \(!sel \|\| sel\.type !== "kakao"\) return;\s*ktPollSignal\(\);/, "패널이 없으면 폴링이 요청하지 않습니다");
  assert.match(app, /kakao_version/, "폴링은 signal-first 다");
  assert.match(app, /if \(ktState\.loading\) \{\s*if \(force\) ktState\.reloadQueued = true;\s*return ktState\.loadPromise \|\| Promise\.resolve\(\);/, "겹친 ktLoad 는 진행 중인 한 벌에 합칩니다");
  assert.match(app, /if \(room === ktState\.room && ktState\.roomLoading\) return;/, "같은 방을 두 번 불러오지 않습니다");
  assert.match(app, /if \(ktState\.timer\) return;\s*ktState\.timer = setInterval/, "폴링 타이머는 한 벌만 겁니다");
});

test("작업함·상태 타이머는 한 벌만 살고, 응답·배지 문구 헬퍼는 한 곳에 모인다", () => {
  assert.match(app, /if \(taskPollTimer\) return;/, "작업함 폴링은 한 벌만");
  /* Round 42 — 캔버스 루프를 대신하던 상태 시계(startStatusTicker)는 렌더러와 함께 제거됐다. */
  assert.doesNotMatch(app, /statusTickerTimer/);
  assert.match(app, /if \(reconnectBound\) return;/, "visibilitychange·online 리스너는 한 번만 겁니다");

  /* 시트 응답 파싱: 같은 필드 목록을 두 함수가 베껴 쓰지 않는다 */
  assert.match(app, /function taskFieldText\(t, fields\)/);
  assert.match(app, /function taskReplyText\(t\)\{ return taskFieldText\(t, TASK_REPLY_FIELDS\); \}/);
  assert.match(app, /function taskResultText\(t\)\{ return taskFieldText\(t, TASK_RESULT_FIELDS\); \}/);
  assert.doesNotMatch(app, /t\.Reply\|\|t\.reply\|\|t\.Answer/, "필드 읽기 사본을 남기지 않습니다");

  /* 상태 배지 문구: 목록·로그·우현피클 대기 문구를 각자 만들지 않는다 */
  assert.match(app, /function taskStateText\(t\)\{\s*return statusLabel\(t && t\.Status\)/);
  assert.match(app, /var UWON_WAIT_TEXT = \{/);
  assert.match(app, /function uwonWaitText\(t\)/);
  assert.match(app, /function ktSetNotice\(id, text\)/);
  assert.doesNotMatch(app, /queue\.hidden = !ktState\.error && !qt/, "ktPaint 의 손수 hidden 처리를 남기지 않습니다");
  assert.match(app, /ktSetNotice\("kt-queue"/);
  assert.match(app, /ktSetNotice\("kt-bridge"/);
});

/* ── Round 3: 네트워크 지연·오프라인·콜드 스타트에서도 무한 로딩/빈 화면 없이 복구 ── */

test("카톡 방 목록이 실패하면 빈 목록 대신 원인과 원클릭 재시도를 보여 준다", () => {
  assert.match(app, /function ktErrText\(err, fallback\)/, "실패 문장을 한 곳에서 만든다");
  assert.match(app, /ktState\.listError = ktErrText\(err/, "목록 오류를 따로 기억");
  assert.match(app, /class="kt-fail" role="alert"><p>⚠️ 카톡을 불러오지 못했습니다/);
  assert.match(app, /id="kt-retry"/, "원클릭 재시도 버튼");
  assert.match(app, /if \(ktState\.listError\) return html;/, "오류일 때 '아직 받은 카톡이 없습니다'로 대신하지 않는다");
  assert.match(app, /if \(t\.closest\("#kt-retry"\)\) \{ ktState\.listError = "";/, "재시도는 오류를 지우고 다시 부른다");
  assert.match(css, /\.kt-fail \{/, "오류 블록 스타일");
  assert.match(css, /\.kt-retry \{/, "재시도 버튼 스타일");
});

test("대화·이전 대화 더 보기도 실패하면 그 자리에 원인과 재시도를 남긴다", () => {
  assert.match(app, /ktState\.roomError = ktErrText\(err/, "방 대화 오류");
  assert.match(app, /id="kt-room-retry"/, "방 대화 재시도 버튼");
  const older = app.slice(app.indexOf("function ktLoadOlder"), app.indexOf("function ktSend"));
  assert.match(older, /ktState\.olderLoading = false;/, "실패하면 로딩 상태를 반드시 푼다");
  assert.match(older, /ktState\.olderError = ktErrText\(err/, "이전 대화 오류를 기억");
  assert.match(app, /id="kt-older-retry"/, "이전 대화 재시도 버튼");
  assert.match(app, /if \(ktState\.olderError\) \{/, "오류가 있으면 무한 로딩 버튼 대신 재시도를 그린다");
  assert.match(css, /\.kt-older\.is-error \{/, "이전 대화 오류 스타일");
});

test("답장 초안·할 일 추출이 실패하면 그 자리에서 다시 시도할 수 있다", () => {
  assert.match(app, /ktDraft\.failed = "replies"/);
  assert.match(app, /ktDraft\.failed = "todos"/);
  assert.match(app, /data-kt-draft-retry=/, "초안/할 일 카드의 재시도 버튼");
  assert.match(app, /draftRetry\.getAttribute\("data-kt-draft-retry"\)/, "재시도 클릭 처리");
  assert.match(app, /ktApi\("\/api\/office\/kakao\/suggest-replies"[\s\S]*KT_DRAFT_TIMEOUT_MS/, "초안은 콜드 스타트를 기다리는 타임아웃을 쓴다");
  assert.match(app, /ktApi\("\/api\/office\/kakao\/extract-todos"[\s\S]*KT_DRAFT_TIMEOUT_MS/, "할 일 추출도 같은 타임아웃");
});

test("콜드 스타트 5xx·시간초과·오프라인에서 자동/원클릭 복구가 이어진다", () => {
  assert.match(app, /function ktCanWake\(err\)/, "깨우기 재시도 판단");
  assert.match(app, /if \(status >= 500\) return true;/, "5xx 콜드 스타트도 한 번 더 기다린다");
  assert.match(app, /err\.status = status/, "HTTP 상태를 오류에 실어 5xx를 구분");
  assert.match(app, /navigator\.onLine === false/);
  assert.match(app, /오프라인입니다 · 인터넷이 연결되면 자동으로 다시 시도합니다/);
  assert.match(app, /if \(sel && sel\.type === "kakao"\) ktLoad\(\{ forceRoom: !!ktState\.room \}\)/, "online 복귀 시 카톡 자동 복구");
});
