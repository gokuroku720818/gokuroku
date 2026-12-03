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
  assert.match(app, /err\.name !== "AbortError"/, "첫 시도가 끊기면 깨우는 중으로 다시 시도");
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
  assert.match(app, /inbox\?room=" \+ encodeURIComponent\(room\) \+ "&limit=300&include_archive=1"/);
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
  assert.match(app, /bridge\.hidden = !bn/, "지연이 풀리면 배지를 감춥니다");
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
  assert.match(card, /value="' \+ o\.key \+ '"/, "옵션 값은 담당 키");
  assert.match(card, /ktTodoTarget\(d\.target\[t\.task\]\)/, "행별 선택을 상태에서 되살린다");
  assert.match(app, /\u2705 접수됨/, "접수된 행은 완료 표시");

  /* 접수는 기존 작업함 경로(postTask)를 그대로 쓰고, 접두사는 AGENT_ROOM_PREFIX 한 곳에서 가져온다 */
  const prefixes = app.slice(app.indexOf("var AGENT_ROOM_PREFIX"), app.indexOf("var RELAY_TARGET_HINT"));
  assert.match(prefixes, /subbot: SERVANT_TAG \+ " "/, "[서브봇] 접두사");
  assert.match(prefixes, /uwon: PARTNER_TAG \+ " "/, "[우현피클] 접두사");
  assert.match(prefixes, /jarvis: ""/, "자비스는 접두사 없음");
  const add = app.slice(app.indexOf("function ktAddTodo"), app.indexOf("function bindKakaoEvents"));
  assert.match(add, /postTask\(text, "ceo"/, "Apps Script 작업함 등록 경로를 그대로 재사용합니다");
  assert.match(add, /AGENT_ROOM_PREFIX\[pick\.key\] \+ t\.task/, "담당별 접두사를 붙입니다");
  assert.match(add, /pick\.toast/, "토스트 문구도 고른 담당에 맞게");
  assert.match(add, /pick\.live \+ " 작업함 접수/, "실시간 로그도 고른 담당 이름으로");

  /* 다시 그려져도 선택이 유지된다 — change 이벤트도 4종을 기억한다 */
  const change = app.slice(app.indexOf('shell.addEventListener("change"'), app.indexOf('var form = document.getElementById("kt-form")'));
  assert.match(change, /ktTodoTarget\(picker\.value\)\.key/, "change 이벤트는 4종 담당을 그대로 기억");
  assert.match(css, /\.kt-tools \{/);
  assert.match(css, /\.kt-todo-add \{/);
});

test("캐시 버전은 index.html 과 sw.js 가 함께 올라간다", () => {
  const htmlVersion = html.match(/app\.js\?v=(\w+)/)[1];
  assert.equal(html.match(/styles\.css\?v=(\w+)/)[1], htmlVersion);
  assert.match(sw, new RegExp(`\\./app\\.js\\?v=${htmlVersion}`));
  assert.match(sw, new RegExp(`\\./styles\\.css\\?v=${htmlVersion}`));
  const cacheVersion = Number(sw.match(/var CACHE = CACHE_PREFIX \+ "v(\d+)";/)[1]);
  assert.ok(cacheVersion >= 123, `캐시 버전 v${cacheVersion}`);
});
