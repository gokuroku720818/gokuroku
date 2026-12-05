import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const sw = await readFile(new URL("../sw.js", import.meta.url), "utf8");
const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
const manifestSource = await readFile(new URL("../manifest.json", import.meta.url), "utf8");

/* 중괄호 짝을 세어 함수 본문만 잘라 낸다. 모놀리식 app.js에서 배선이 빠지지 않았는지 보는 검사다.
   동작 자체는 잠금 해제 뒤에만 일어나 브라우저 자동 검증이 불가하므로, 계약(호출 관계)을 고정한다. */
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

test("새로고침으로 받은 현황이 모바일 부서 목록에도 반영된다 (4차 A)", () => {
  const paint = bodyOf(app, "function paintData(");
  assert.match(paint, /if \(isMobile\) buildMobileStatus\(\);/, "paintData가 모바일 목록을 다시 그리지 않습니다");
});

test("모바일 부서 목록을 다시 그려도 스크롤 위치를 잃지 않는다 (4차 A-1)", () => {
  const build = bodyOf(app, "function buildMobileStatus(");
  assert.match(build, /var keepTop = el\.scrollTop \|\| 0;/);
  assert.match(build, /if \(keepTop\) el\.scrollTop = keepTop;/);
});

test("모바일 부서 목록의 행 클릭은 컨테이너에서 한 번만 받는다 (4차 A-2)", () => {
  const build = bodyOf(app, "function buildMobileStatus(");
  assert.match(build, /data-ms-bound/);
  assert.match(build, /closest\("button\[data-ms\]"\)/);
  assert.doesNotMatch(build, /\.addEventListener\("click", function \(\) \{ openPanel/,
    "행마다 클릭 핸들러를 새로 붙이면 다시 그릴 때마다 리스너가 쌓입니다");
  assert.doesNotMatch(build, /data-room/, "정리된 부서 방 버튼이 남아 있습니다");
  assert.match(build, /setAttribute\("data-ms", "groupchat"\)/);
  assert.match(build, /openPanel\(\{ type: "groupchat", id: "groupchat" \}\)/);
  assert.doesNotMatch(build, /data-ms", "brain|data-ms", "debate/);
});

test("작업함 폴링은 숨은 탭에서 요청을 보내지 않는다 (4차 C)", () => {
  const poll = bodyOf(app, "function startTaskPolling(");
  assert.match(poll, /if \(document\.hidden\) return;/);
  assert.match(poll, /setInterval\(function \(\) \{[\s\S]*?loadTasks\(\);[\s\S]*?\}, TASK_POLL_MS\);/);
  assert.doesNotMatch(app, /setInterval\(function \(\) \{ loadTasks\(\); \}, TASK_POLL_MS\);/,
    "숨김 검사 없이 폴링하는 옛 타이머가 남아 있습니다");
});

test("탭 복귀·네트워크 복구 시 잠금 상태를 확인한 뒤에만 다시 받는다 (4차 C-2)", () => {
  assert.match(bodyOf(app, "function isUnlocked("), /officeStarted && !!getPass\(\)/);
  const resume = bodyOf(app, "function refreshAfterReconnect(");
  assert.match(resume, /if \(!isUnlocked\(\)\) return;/);
  assert.match(resume, /loadTasks\(\);/);
  const poll = bodyOf(app, "function startTaskPolling(");
  assert.match(poll, /addEventListener\("visibilitychange"/);
  assert.match(poll, /addEventListener\("online", function \(\) \{[\s\S]*?if \(!isUnlocked\(\)\) return;[\s\S]*?refreshAfterReconnect\(\);/);
});

test("현황이 비었거나 오래됐을 때만 재연결 시 현황을 다시 받는다", () => {
  const resume = bodyOf(app, "function refreshAfterReconnect(");
  assert.match(resume, /statusLoad\.mode !== "live" \|\| Date\.now\(\) - statusLoad\.at > 60000/);
  assert.match(resume, /reportStatusLoad\(true\)/);
});

test("배포마다 앱 스크립트 버전과 서비스워커 캐시 이름을 함께 올린다", () => {
  const version = html.match(/app\.js\?v=([A-Za-z0-9._-]+)/);
  assert.ok(version, "index.html에서 app.js 버전 쿼리를 찾지 못했습니다");
  assert.ok(sw.includes(`./app.js?v=${version[1]}`), "sw.js 프리캐시 URL의 앱 버전이 index.html과 다릅니다");
  assert.match(sw, /var CACHE = CACHE_PREFIX \+ "v\d+";/);
});

test("브레인 서버 기본 주소는 app.js·index.html이 같고 옛 주소는 자동 이관한다", () => {
  const appDefault = app.match(/var DEFAULT_BRAIN_API = "([^"]+)"/);
  const htmlDefault = html.match(/var API = "([^"]+)"/);
  assert.ok(appDefault, "app.js에서 DEFAULT_BRAIN_API를 찾지 못했습니다");
  assert.ok(htmlDefault, "index.html에서 브레인 API 상수를 찾지 못했습니다");
  assert.equal(appDefault[1], htmlDefault[1], "app.js와 index.html의 기본 서버 주소가 다릅니다");
  assert.match(appDefault[1], /^https:\/\/[a-z0-9-]+\.onrender\.com$/, "기본 주소가 onrender.com HTTPS 주소가 아닙니다");
  const legacy = app.match(/var LEGACY_BRAIN_APIS = \[([^\]]+)\]/);
  assert.ok(legacy, "LEGACY_BRAIN_APIS를 찾지 못했습니다");
  assert.ok(!legacy[1].includes(appDefault[1]), "현재 기본 주소가 옛 주소 목록에 들어 있습니다");
  assert.ok(legacy[1].includes("https://ai-debate-room-lm4j.onrender.com"),
    "싱가포르 시절 주소가 옛 주소 목록에 있어야 저장된 설정이 새 주소로 이관됩니다");
});

test("캐릭터 아바타 그리기 코드는 제거됐다(프레임마다 그라디언트를 쌓던 위험도 함께 사라짐)", () => {
  assert.doesNotMatch(app, /function drawAvatar3D\(/);
  assert.match(app, /function addStops\(/);
});

test("render는 매 프레임 getBoundingClientRect를 호출하지 않고 잠금·숨김 시 루프를 멈춘다", () => {
  const renderBody = bodyOf(app, "function render(");
  assert.doesNotMatch(renderBody, /getBoundingClientRect\(/);
  assert.match(app, /function shouldAnimate\(/);
  assert.match(app, /function ensureLoop\(/);
});

test("피클 대화 패널은 부분 갱신(gcPaint)으로 입력 중 초안을 지킨다", () => {
  assert.match(app, /function gcPaint\(/);
  assert.match(bodyOf(app, "function groupChatHTML("), /id="b-thread-wrap"/);
  assert.doesNotMatch(app, /function refreshBrainPanel\(/, "삭제한 브레인 패널 갱신 함수가 남아 있습니다");
});

test("Apps Script API는 JSONP·no-cors 대신 CORS fetch와 AbortController로 실제 응답을 검증한다", () => {
  const helper = bodyOf(app, "function fetchTasksJson(");
  assert.match(helper, /\bfetch\(/);
  assert.match(helper, /AbortController/);
  for (const fn of ["function readTasksViaQuery(", "function readTasksViaPost(", "function postTask("]) {
    const body = bodyOf(app, fn);
    assert.doesNotMatch(body, /createElement\("script"\)/);
    assert.doesNotMatch(body, /mode:\s*"no-cors"/);
    assert.match(body, /fetchTasksJson\(/);
  }
  /* verifyPass는 Google 세션을 백엔드에 확인하므로 작업함 API가 아니라
     자체 fetch + AbortController로 /api/office/status를 부른다. */
  const verify = bodyOf(app, "function verifyPass(");
  assert.doesNotMatch(verify, /createElement\("script"\)/);
  assert.doesNotMatch(verify, /mode:\s*"no-cors"/);
  assert.match(verify, /\bfetch\(/);
  assert.match(verify, /AbortController/);
});

test("접속 PIN은 sessionStorage에만 보관되고 잠금 시 함께 지워진다", () => {
  assert.match(html, /dataset\.reauth/);
  assert.match(app, /var BRAIN_PIN_KEY = "jabis-office-brain-pin-v1";/);
  assert.match(bodyOf(app, "function dropPass("), /BRAIN_PIN_KEY/);
  assert.doesNotMatch(bodyOf(app, "function saveBrainCfg("), /localStorage\.setItem\(BRAIN_PIN_KEY/,
    "PIN을 localStorage에 남기면 탭을 닫아도 남습니다");
  assert.match(bodyOf(app, "function saveBrainCfg("), /sessionStorage\.setItem\(BRAIN_PIN_KEY/);
});

test("작업함 갱신 문구는 실제 성공 시각을 쓰고 연속 실패를 알린다 (5차 B)", () => {
  const foot = bodyOf(app, "function tasksFootText(");
  assert.match(foot, /tasksStamp\(\)/, "마지막 성공 시각 보조 함수를 쓰지 않습니다");
  assert.doesNotMatch(foot, /kst\(\)/, "현재 시계로 '갱신'을 표시하면 실패 중에도 방금 갱신처럼 보입니다");
  assert.match(foot, /tasksFail >= 2/, "연속 실패 임계가 없습니다");
  assert.match(bodyOf(app, "function tasksStamp("), /tasksAt/, "마지막 성공 시각(tasksAt)을 쓰지 않습니다");
  const paint = bodyOf(app, "function paintTasks(");
  assert.doesNotMatch(paint, /kst\(\)/, "paintTasks가 현재 시계로 갱신 시각을 덮어씁니다");
  const load = bodyOf(app, "function loadTasks(");
  assert.match(bodyOf(app, "function applyTasksPayload("), /tasksFail = 0;/, "성공 시 실패 카운터를 초기화하지 않습니다");
  assert.match(load, /readTasksVia(Query|Post)\(done\)/);
  assert.match(bodyOf(app, "function tasksFailed("), /tasksFail\+\+;/, "실패를 세지 않습니다");
  assert.match(load, /tasksHaveKey\(\)/, "작업함 키가 없을 때 이유를 남기지 않습니다");
  const board = bodyOf(app, "function tasksHTML(");
  assert.match(board, /tasksFootText\(\)/);
  assert.match(board, /작업함 연결 지연/);
});

test("상세 패널은 ESC로 닫히고 열기 전 포커스로 돌아간다 (5차 A)", () => {
  const open = bodyOf(app, "function openPanel(");
  assert.match(open, /panelOpener = opener/, "열기 전 포커스를 저장하지 않습니다");
  const close = bodyOf(app, "function closePanel(");
  assert.match(close, /wasOpen/);
  assert.match(close, /back\.isConnected/, "사라진 요소로 포커스를 되돌리려 합니다");
  assert.match(close, /back\.focus\(\)/);
  assert.match(app, /if \(ev\.key !== "Escape" \|\| ev\.isComposing\) return;/,
    "ESC 핸들러가 한글 조합 중인 키를 가로챕니다");
  assert.match(app, /if \(draft\.trim\(\)\) return;/, "입력 중인 초안을 ESC가 지웁니다");
  assert.match(app, /if \(taskModal && !taskModal\.hidden\) return;/);
  assert.match(app, /if \(toolsMenu && !toolsMenu\.hidden\) return;/);
});

/* 문서 단위 keydown 리스너는 등록 순서대로 모두 실행된다. 모달이 먼저 닫혀 hidden이 되면
   패널 핸들러의 '모달 열림' 검사가 통과해 같은 ESC로 패널까지 닫히던 버그의 회귀 검사. */
test("작업 모달의 ESC는 모달만 닫고 뒤의 상세 패널은 남긴다 (모달 ESC 버그)", () => {
  const modalStart = app.indexOf("if (!taskModal || taskModal.hidden) return;");
  assert.notEqual(modalStart, -1, "작업 모달 ESC 핸들러를 찾지 못했습니다");
  const modalBlock = app.slice(modalStart, app.indexOf("/* ===================== 9. 패널", modalStart));
  assert.match(modalBlock, /ev\.preventDefault\(\)/, "모달 ESC가 이벤트를 소비 표시하지 않아 패널 핸들러까지 실행됩니다");
  assert.match(modalBlock, /closeTaskDetail\(\)/);

  const panelStart = app.indexOf("/* ESC — 작업 모달·도구 메뉴가 열려 있으면");
  assert.notEqual(panelStart, -1, "패널 ESC 핸들러를 찾지 못했습니다");
  const panelBlock = app.slice(panelStart, panelStart + 1200);
  assert.match(panelBlock, /if \(ev\.defaultPrevented\) return;/, "이미 처리된 ESC를 패널 핸들러가 다시 처리합니다");
  assert.match(panelBlock, /closePanel\(\)/);

  const toolsStart = app.indexOf("if (ev.key !== \"Escape\" || ev.isComposing || ev.defaultPrevented) return;");
  assert.notEqual(toolsStart, -1, "도구 메뉴 ESC 핸들러가 ESC를 소비 표시하지 않습니다");
  assert.match(app.slice(toolsStart, toolsStart + 260), /closeToolsMenu\(\);/);
});

test("앱 이름은 app.js의 APP_NAME 한 곳에서 정하고 탭 제목이 잠금 전후로 같다 (M2)", () => {
  assert.match(app, /var APP_NAME = "피클 비서실 · Pickle Office";/);
  assert.match(app, /document\.title = APP_NAME;/, "시작할 때 문서 제목을 정하지 않습니다");
  assert.doesNotMatch(app, /document\.title = "/, "문서 제목을 다른 곳에서 다시 덮어씁니다");
  assert.equal((html.match(/<title>([^<]*)<\/title>/) || [])[1], "피클 비서실 · Pickle Office");
  assert.doesNotMatch(html, /명왕 개인비서|자비스 비서실/, "index.html에 옛 앱 이름이 남아 있습니다");
  const manifest = JSON.parse(manifestSource);
  assert.equal(manifest.name, "피클 비서실 · Pickle Office");
  assert.equal(manifest.short_name, "피클 비서실");
});

test("피클 대화 화면은 대화 피드·작업함 보드·방 전환을 한 화면에 묶는다", () => {
  const panel = bodyOf(app, "function groupChatHTML(");
  /* 피클 대화 화면은 방 목록 + 좌 대화 피드 + 우 작업함 보드의 통합 화면이다 */
  assert.match(panel, /gc-split-layout/);
  assert.match(panel, /gc-board-list/);
  assert.match(panel, /data-gc-tab-btn/);
  assert.match(panel, /GC_TAB_ORDER\.forEach/);
  assert.match(bodyOf(app, "function gcSendMessage("), /postTask\(/);
  assert.doesNotMatch(app, /function askWork\(/, "비서실 숙의(council) 화면은 삭제했습니다");
});

test("피드 다시 그리기는 작업 카드 핸들러를 다시 붙인다", () => {
  /* gcPaint가 setHTML로 피드를 교체하므로 bindTaskRows를 같이 호출하지 않으면
     카드·취소·결과물 버튼이 눌러도 아무 반응이 없다(2026-12-02 사용자 보고). */
  const paint = bodyOf(app, "function gcPaint(");
  assert.match(paint, /setHTML\(thread, gcFeedHTML\(\)\)/, "피드를 다시 그리는 지점이 바뀌었습니다");
  assert.match(paint, /bindTaskRows\(thread\)/, "다시 그린 작업 카드에 버튼 핸들러를 붙이지 않습니다");
});

test("대화 비우기(🧹)는 한 번 더 눌러야만 실행한다 (M6)", () => {
  assert.match(app, /var CLEAR_CONFIRM_MS = 3000;/);
  assert.match(bodyOf(app, "function armClearOrRun("), /한 번 더 누르면/);
  assert.match(bodyOf(app, "function armClearOrRun("), /data-armed-at/);
  assert.match(bodyOf(app, "function armClearOrRun("), /CLEAR_CONFIRM_MS/);
  const calls = (app.match(/armClearOrRun\(/g) || []).length;
  assert.ok(calls >= 2, `비우기 확인 절차가 핸들러에 연결되지 않았습니다 (호출 ${calls}곳)`);
  assert.doesNotMatch(app, /window\.confirm\(/, "window.confirm은 모바일에서 흐름을 끊습니다");
});

test("창 크기 변경은 디바운스되고 닫아 둔 패널을 강제로 열지 않는다 (M7)", () => {
  assert.match(app, /var RESIZE_DEBOUNCE_MS = 150/);
  assert.match(app, /addEventListener\("resize", function \(\) \{\s*if \(resizeTimer\) clearTimeout\(resizeTimer\);\s*resizeTimer = setTimeout\(function \(\) \{ resizeTimer = 0; applyLayout\(\); \}, RESIZE_DEBOUNCE_MS\);/);
  const layout = bodyOf(app, "function applyLayout(");
  assert.doesNotMatch(layout, /panel\.hidden = false/, "resize마다 닫아 둔 패널을 다시 엽니다");
});

test("옵시디언 보관은 HTTP 오류·세션 만료·커밋 실패를 숨기지 않고 실제 저장 경로를 보여 준다", () => {
  const post = bodyOf(app, "function postObsidianSave(");
  assert.match(post, /Authorization|officeAuthHeaders/, "인증 헤더를 붙이지 않습니다");
  assert.match(post, /res\.status === 401/);
  assert.match(post, /handleOfficeSessionExpired\(\)/);
  assert.match(post, /!res\.ok/);
  assert.match(bodyOf(app, "function handleOfficeSessionExpired("), /OFFICE_SESSION_KEY/);
  const after = bodyOf(app, "function afterObsidianSave(");
  assert.match(after, /j\.path/, "실제 저장 경로를 보여 주지 않습니다");
  assert.match(after, /j\.commit_error/, "커밋 실패 이유를 숨깁니다");
  assert.match(bodyOf(app, "function taskResultDoc("), /postObsidianSave\(|Result|Reply/);
});

test("피클 대화에 🕵️ 서브봇·🔄 3대장 릴레이 방이 있고 접두사로 작업함에 등록된다", () => {
  /* 방 목록·안내문이 실제로 그려지는지, 전송할 때 각 방의 접두사가 붙는지 고정한다. */
  const targets = app.match(/var GC_TARGETS = \[[\s\S]*?\];/);
  assert.ok(targets, "GC_TARGETS 정의를 찾지 못했습니다");
  for (const key of ["jarvis", "servant", "uwon", "relay"]) {
    assert.ok(targets[0].includes(`["${key}"`), `GC_TARGETS 에 ${key} 방이 없습니다`);
  }
  assert.match(app, /var SERVANT_TAG = "\[서브봇\]";/);
  /* 1단계 우현봇이 `[릴레이 1단계` 로 시작하는 행을 집는다 — 접두사 앞부분이 바뀌면 바통이 끊긴다 */
  assert.match(app, /var RELAY_PREFIX = "\[릴레이 1단계: 우현피클→자비스→서브봇→자비스\]";/);
  const prefix = bodyOf(app, "function gcTaskPrefix(");
  assert.match(prefix, /SERVANT_TAG/);
  assert.match(prefix, /RELAY_PREFIX/);
  const send = bodyOf(app, "function gcSendMessage(");
  assert.match(send, /var payload = gcTaskPrefix\(kind\) \+ text;/, "방 접두사가 빠지면 워커가 집지 못합니다");
  /* 방은 `taskPostRoom` 한 곳이 정한다(Round 41) — `rule.room` 을 그대로 쓰면 키워드가 붙은
     릴레이 지시가 `ceo` 방으로 가 1단계 워커가 집지 못했다. */
  assert.match(send, /var room = taskPostRoom\(kind, rule\.room\)/, "방 결정을 taskPostRoom 으로 모아야 합니다");
  assert.match(send, /postTask\(payload, room/, "접두사를 붙인 payload 를 정해진 방으로 보내야 합니다");
  assert.match(send, /taskSendBlocked\(payload, room\)/, "연타(더블 클릭) 중복 전송을 막아야 합니다");
  assert.match(bodyOf(app, "function groupChatHTML("), /GC_TAB_ORDER\.forEach/);
  assert.match(app, /relay: "🔄 3대장 릴레이/);
});

test("릴레이는 4단계(우현→자비스→서브봇→자비스)와 현재 담당자를 함께 보여 준다", () => {
  const stepsStart = app.indexOf("var RELAY_STEPS");
  const steps = app.slice(stepsStart, app.indexOf("];", stepsStart));
  for (const role of ["1단계 프롬프트 변환", "2단계 초안", "3단계 팩트체크·실전팁", "4단계 최종 정리"]) {
    assert.ok(steps.includes(role), `${role} 단계가 없습니다`);
  }
  const stage = bodyOf(app, "function relayStage(");
  assert.match(stage, /\[1-4\]/, "릴레이 단계를 1~4로 읽지 않습니다");
  assert.match(stage, /Assignee/, "단계 표기가 없을 때 담당으로 추정하지 않습니다");
  const legacy = bodyOf(app, "function isLegacyRelay(");
  assert.match(legacy, /hasRelayMark/, "옛 3단계 행 구분이 없습니다");
  const strip = bodyOf(app, "function gcRelayStripHTML(");
  assert.match(strip, /relayStepsFor\(t\)/);
  assert.match(strip, /gc-relay-step/);
  assert.match(strip, /gc-relay-owner/);
  assert.match(strip, /taskOwnerKey\(t\)/, "현재 담당자를 단계에서 계산하지 않습니다");
  /* 새 순서: 1 우현 · 2 자비스 · 3 서브봇 · 4 자비스 */
  const ownerKey = bodyOf(app, "function taskOwnerKey(");
  assert.match(ownerKey, /st === 1\) return "uwon"/);
  assert.match(ownerKey, /st === 3\) return "servant"/);
  assert.match(bodyOf(app, "function gcTaskTurnHTML("), /gcRelayStripHTML\(t\)/);
  assert.match(bodyOf(app, "function gcBoardCardHTML("), /gc-tc-stage/);
});

test("접두사가 붙은 지시는 제목에서 걷어 내고 담당 이름과 함께 보여 준다", () => {
  const title = bodyOf(app, "function taskTitle(");
  assert.match(title, /우현피클\|서브봇\|자비스\|옵시디언 검색\|릴레이/, "담당·단계 접두사를 제목에서 걷어 내지 않습니다");
  const kind = bodyOf(app, "function taskKind(");
  assert.match(kind, /\[릴레이/);
  assert.match(kind, /SERVANT_TAG/);
  assert.match(kind, /PARTNER_TAG/);
});

test("대시보드 지시 대상 토글도 서브봇·3대장 릴레이를 고를 수 있다", () => {
  for (const owner of ["servant", "relay"]) {
    assert.match(html, new RegExp(`data-owner="${owner}"`), `대시보드에 ${owner} 지시 대상 버튼이 없습니다`);
  }
  const setOwner = bodyOf(app, "function setTaskOwner(");
  assert.match(setOwner, /"servant"/);
  assert.match(setOwner, /"relay"/);
  const submit = bodyOf(app, "function submitText(");
  assert.match(submit, /gcSendMessage\(text\)/, "자비스 대상이면 피클 대화로 접수해야 합니다");
  assert.match(submit, /gcRelaySend\(text\)/, "릴레이 대상이면 릴레이 채팅방으로 접수해야 합니다");
  assert.match(submit, /gcTab = "uwon"/, "우현 대상이면 우현 방으로 보내야 합니다");
  const issue = bodyOf(app, "function issueCommand(");
  assert.match(issue, /gcTaskPrefix\(kind\)/);
});

test("작업함 결과물 모달은 📋 전문 복사·💾 옵시디언 업로드 버튼을 제공한다", () => {
  /* 사용자 요청(2026-12-03): 작업함 결과물을 그대로 복사하거나 옵시디언에 올린다. */
  assert.match(html, /id="tm-copy"[^>]*>📋 전문 복사</, "결과물 전문 복사 버튼이 없습니다");
  assert.match(html, /id="tm-obsidian"[^>]*>💾 옵시디언 업로드</, "옵시디언 업로드 버튼이 없습니다");

  const doc = bodyOf(app, "function taskResultDoc(");
  assert.match(doc, /taskReplyText\(t\)/);
  assert.match(doc, /taskResultText\(t\)/);
  assert.match(doc, /taskTitle\(t\)/, "복사 본문에 제목을 넣지 않습니다");

  /* 클립보드는 권한·보안 컨텍스트에 따라 실패하므로 textarea 폴백이 있어야 한다. */
  const clipboard = bodyOf(app, "function copyTextToClipboard(");
  assert.match(clipboard, /navigator\.clipboard[\s\S]*writeText/);
  assert.match(clipboard, /execCommand\("copy"\)/);
  assert.match(clipboard, /createElement\("textarea"\)/);

  const copy = bodyOf(app, "function copyTaskResult(");
  assert.match(copy, /copyTextToClipboard\(/);
  assert.match(copy, /결과물 전문을 복사했어요/);
  assert.match(copy, /아직 복사할 결과물이 없습니다/);

  const upload = bodyOf(app, "function uploadTaskToObsidian(");
  assert.match(upload, /postObsidianSave\(/);
  assert.match(upload, /afterObsidianSave\(/);
  assert.match(upload, /taskSavedPaths\[t\.__k \|\| t\.Id\]/, "저장 경로를 작업 건에 남기지 않습니다");
  assert.match(upload, /\[결과물\]/);
  assert.match(upload, /\[담당\]/);

  const open = bodyOf(app, "function openTaskDetail(");
  assert.match(open, /paintTaskResultActions\(t\)/, "모달을 열 때 버튼 상태를 맞추지 않습니다");
  const paint = bodyOf(app, "function paintTaskResultActions(");
  assert.match(paint, /disabled = !has/, "결과물이 없어도 버튼이 눌립니다");

  /* 보드 카드·릴레이 스레드는 다시 그려지므로 그릴 때마다 핸들러를 다시 붙인다. */
  const binder = bodyOf(app, "function bindTaskResultActions(");
  assert.match(binder, /data-task-copy/);
  assert.match(binder, /data-task-save/);
  assert.match(binder, /copyTaskResult\(/);
  assert.match(binder, /uploadTaskToObsidian\(/);
  assert.match(bodyOf(app, "function bindTaskRows("), /bindTaskResultActions\(root\)/);
  assert.match(bodyOf(app, "function bindAgentFeed("), /bindTaskResultActions\(root\)/);
  assert.match(bodyOf(app, "function gcBoardCardHTML("), /data-task-copy/, "보드 카드에 복사 버튼이 없습니다");
  assert.match(bodyOf(app, "function relayThreadHTML("), /data-task-save/, "릴레이 스레드에 업로드 버튼이 없습니다");
});

test("작업함 읽기는 비밀번호를 URL에 싣지 않는 POST 본문 경로를 먼저 쓴다 (M3)", () => {
  /* 계약: 스크립트가 목록 응답에 read_via:"post"를 붙이면 그다음부터 POST 본문으로 읽는다.
     붙이지 않으면 예전 GET ?pw= 경로를 그대로 쓴다(백엔드 호환). */
  const load = bodyOf(app, "function loadTasks(");
  assert.doesNotMatch(load, /\?pw=/, "loadTasks가 직접 비밀번호를 URL에 붙입니다");
  assert.match(load, /readTasksViaPost\(done\)/);
  assert.match(load, /readTasksViaQuery\(done\)/);
  assert.match(load, /tasksHaveKey\(\)/, "현황 키가 없을 때 조용히 unauthorized로 죽습니다");

  const post = bodyOf(app, "function readTasksViaPost(");
  assert.match(post, /method: "POST"/);
  assert.match(post, /action: "list"/);
  assert.match(post, /pw: getTaskPass\(\)/);
  assert.doesNotMatch(post, /https?:\/\/[^\s"']*\?pw=/, "POST 읽기 URL에 비밀번호가 남습니다");
  assert.match(post, /tasksReadMode = "query"/, "POST 읽기 실패 시 세션 폴백 표시가 없습니다");

  const query = bodyOf(app, "function readTasksViaQuery(");
  assert.match(query, /read_via === "post"/, "스크립트의 POST 읽기 지원 표시를 읽지 않습니다");
  assert.match(query, /tasksReadMode = "post"/);

  /* 쓰기는 이미 POST 본문 — 회귀 방지 */
  assert.match(bodyOf(app, "function postTask("), /pw: getTaskPass\(\)/);
});

test("접속 PIN은 DOM 값으로 그려지지 않고 placeholder로만 알린다 (M5)", () => {
  for (const fn of ["function groupChatHTML("]) {
    assert.doesNotMatch(bodyOf(app, fn), /esc\(cfg\.pin\)/, `${fn}이 PIN을 DOM 값으로 그립니다`);
  }
  const field = bodyOf(app, "function pinFieldHTML(");
  assert.match(field, /value=""/, "PIN 입력란 값이 비어 있지 않습니다");
  assert.match(field, /autocomplete="new-password"/);
  assert.match(field, /data-pin-saved=/);
  assert.match(field, /data-pin-clear/);

  const readPin = bodyOf(app, "function readPinFromForm(");
  assert.match(readPin, /loadBrainCfg\(\)\.pin/, "빈 입력란일 때 저장된 PIN을 유지하지 않습니다");
  assert.match(readPin, /pinEl\.value = ""/, "저장 뒤 입력란을 비우지 않습니다");
  const saves = (app.match(/var nextPin = readPinFromForm\(\);/g) || []).length;
  assert.ok(saves >= 1, `연결 설정이 공통 PIN 처리를 쓰지 않습니다 (${saves}곳)`);
});

test("릴레이 4단계 이름은 모바일에서도 2×2로 모두 보인다", () => {
  const cssNow = css;
  assert.match(cssNow, /html\[data-layout="mobile"\] \.gc-agent-pipe \{ flex-wrap: wrap;/);
  assert.match(cssNow, /html\[data-layout="mobile"\] \.gc-pipe-step \{ flex: 1 1 calc\(50% - 5px\); min-width: 0; \}/);
  assert.match(cssNow, /html\[data-layout="mobile"\] \.gc-agent-pipe \.gc-pipe-arrow \{ display: none; \}/);
  /* 단계 표기는 4단계까지 읽고, 4단계 접두사도 제목에서 걷어 낸다 */
  assert.match(bodyOf(app, "function relayStage("), /\[1-4\]/);
  assert.match(bodyOf(app, "function taskTitle("), /\[1-4\][\s\S]{0,8}단계/);
  assert.match(bodyOf(app, "function relayEmptyHTML("), /팩트체크·실전팁/);
  /* 담당 계산: 1 우현 · 2 자비스 · 3 서브봇 · 4 자비스 */
  const ownerKey = bodyOf(app, "function taskOwnerKey(");
  assert.match(ownerKey, /st === 1\) return "uwon"/);
  assert.match(ownerKey, /st === 3\) return "servant"/);
});

test("릴레이 지시는 어느 입구에서 보내도 Room=relay 로 간다", () => {
  const fn = bodyOf(app, "function taskPostRoom(");
  assert.match(fn, /kind === "relay"\) return RELAY_ROOM/, "릴레이는 Room=relay 로 보내야 우현봇이 집습니다");
  assert.match(bodyOf(app, "function issueCommand("), /postTask\(payload, taskPostRoom\(kind, rule\.room\)/);
  assert.match(bodyOf(app, "function ktAddTodo("), /postTask\(text, taskPostRoom\(pick\.key, "ceo"\)/);
});
