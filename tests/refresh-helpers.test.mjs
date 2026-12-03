/* Round 10 — 수동 새로고침·부분 실패 배너·빈 상태 문구의 공통 헬퍼 계약.
 *
 * 대시보드·작업함(에이전트 채팅방)·카톡 탭이 각자 만들던 세 가지 반복을
 *   - beginBusyButton : 진행 중 잠금 + 문구 교체 + 되돌리기
 *   - reportPartialFailure : 토스트 + 하단 라이브 배너(거짓 '갱신 완료' 금지)
 *   - emptyStateHTML : 빈 상태 문단(클래스만 다름)
 * 한 곳으로 모았다. 헬퍼가 지워지거나 호출부가 손수 만들기로 돌아가면 실패한다.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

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

test("진행 표시 헬퍼는 잠그고, 문구를 바꾸고, 끝나면 원래 문구로 되돌린다", () => {
  const busy = bodyOf(app, "function beginBusyButton(");
  assert.match(busy, /if \(!btn\) return function \(\) \{\};/, "버튼이 없으면 조용히 넘어가야 합니다");
  assert.match(busy, /var idle = idleText == null \? btn\.textContent : idleText;/, "원래 문구를 기억해야 합니다");
  assert.match(busy, /btn\.disabled = true;/);
  assert.match(busy, /btn\.textContent = busyText;/);
  assert.match(busy, /btn\.disabled = false;/);
  assert.match(busy, /btn\.textContent = idle;/);
});

test("수동 새로고침 다섯 곳이 모두 같은 헬퍼를 쓴다", () => {
  const sites = [
    ["function refreshMarketQuotes(", /beginBusyButton\(btn, "조회 중…", "⟳ 시세 새로고침"\)/],
    ["function loadRetry-bind", /beginBusyButton\(loadRetry, "다시 받는 중…", "다시 시도"\)/],
  ];
  for (const [marker, pattern] of sites) {
    const body = marker === "function loadRetry-bind"
      ? app.slice(app.indexOf("var loadRetry = $"), app.indexOf("if (loadClose)"))
      : bodyOf(app, marker);
    assert.match(body, pattern, `${marker} 가 공통 헬퍼를 쓰지 않습니다`);
  }

  const dash = app.slice(app.indexOf('dashRefreshButton.addEventListener("click"'), app.indexOf("function paintDashboard("));
  assert.match(dash, /beginBusyButton\(dashRefreshButton, "갱신 중…", "⟳ 새로고침"\)/);
  assert.match(dash, /endDashBusy\(\);/);

  const board = bodyOf(app, "function refreshBoard(");
  assert.match(board, /beginBusyButton\(rb, "갱신 중…", "⟳ 새로고침"\)/);
  assert.match(board, /endBusy\(\);/);

  const ktClick = app.slice(app.indexOf('if (t.closest("#kt-refresh"))'), app.indexOf('if (t.closest("#kt-close"))'));
  assert.match(ktClick, /beginBusyButton\(ktRefreshBtn, "…", "⟳"\)/);
  assert.match(ktClick, /pending\.then\(endKtBusy, endKtBusy\)/, "실패해도 카톡 새로고침 버튼을 풀어야 합니다");
});

test("손수 만든 진행 표시가 다시 생기지 않는다", () => {
  /* 예전 모양: 직접 disabled·textContent 를 쓰고 finally 에서 되돌린다 */
  assert.doesNotMatch(app, /dashRefreshButton\.disabled = true;/);
  assert.doesNotMatch(app, /rb\.disabled = true;/);
  assert.doesNotMatch(app, /loadRetry\.disabled = true;/);
  assert.doesNotMatch(app, /btn\.textContent = "⟳ 시세 새로고침";\s*\}\);/, "시세 버튼 마무리를 손수 쓰지 않습니다");
});

test("부분 실패는 이름 목록을 토스트와 라이브 배너에 함께 남기고, 없으면 조용하다", () => {
  const helper = bodyOf(app, "function reportPartialFailure(");
  assert.match(helper, /if \(!failed \|\| !failed\.length\) return false;/);
  assert.match(helper, /failed\.join\(" · "\)/);
  assert.match(helper, /pushToast\("⚠️ " \+ names \+ "을\(를\) 갱신하지 못했습니다 · 화면은 마지막 값입니다"\)/);
  assert.match(helper, /addLive\(scope \+ " 일부 실패 · " \+ names, "warn"\)/);
  assert.match(helper, /return true;/);

  /* 대시보드 수동 새로고침은 실패 항목을 모아 헬퍼에 넘긴다 */
  const dash = app.slice(app.indexOf('dashRefreshButton.addEventListener("click"'), app.indexOf("function paintDashboard("));
  assert.match(dash, /if \(!statusOk\) missing\.push\("현황"\);/);
  assert.match(dash, /if \(!tasksOk\) missing\.push\("작업함"\);/);
  assert.match(dash, /reportPartialFailure\("대시보드 새로고침", missing\)/);
  assert.doesNotMatch(app, /addLive\("대시보드 새로고침 일부 실패/, "배너 문구를 호출부마다 만들지 않습니다");
});

test("빈 상태 문구는 한 조립기로 만들고 이스케이프를 지난다", () => {
  const helper = bodyOf(app, "function emptyStateHTML(");
  assert.match(helper, /esc\(cls\)/);
  assert.match(helper, /esc\(text\)/);

  const ktRooms = bodyOf(app, "function ktRoomsHTML(");
  assert.match(ktRooms, /emptyStateHTML\("kt-empty",/);
  assert.doesNotMatch(ktRooms, /<p class="kt-empty">/);

  const ktThread = bodyOf(app, "function ktThreadHTML(");
  assert.match(ktThread, /emptyStateHTML\("kt-empty",/);
  assert.doesNotMatch(ktThread, /<p class="kt-empty">/);

  const board = bodyOf(app, "function gcBoardHTML(");
  assert.match(board, /emptyStateHTML\("gc-board-empty",/);
  assert.doesNotMatch(board, /<p class="gc-board-empty">/);

  assert.match(app, /setHTML\(panelBody, emptyStateHTML\("p-empty",/);
});
