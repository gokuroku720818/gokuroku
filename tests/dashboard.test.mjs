import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* 실전 관제 대시보드 계약 — 잠금 해제 뒤에만 그려지므로 브라우저 동작은 unlocked-e2e가 보고,
   여기서는 화면 구조·배선·회귀 방지 규칙을 고정한다. */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");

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

test("대시보드 KPI·위젯 자리가 index.html에 모두 있다", () => {
  for (const id of [
    "dash-open-count", "dash-routine-count",
    "dash-open-tasks", "dash-routine-list",
    "dash-tasks-btn", "home-work-btn", "home-news-btn"
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} 가 index.html에 없습니다`);
  }
  for (const screen of ["dashboard", "chat", "news"]) {
    assert.match(html, new RegExp(`data-screen="${screen}"`), `${screen} 화면 버튼이 없습니다`);
  }
});

test("성장 추이·경제 지표 카드는 대시보드에서 제거됐다 (작업함 Id 45)", () => {
  /* 사용자 지시(2026-12-04): 블로그·유튜브 성장 추이와 경제 지표(증시·관심종목)는 보지 않는다. */
  for (const id of ["dash-growth", "dash-market", "kpi-market", "dash-trend", "dash-top-posts",
    "dash-rankings", "dash-shorts", "dash-yt-meta", "dash-indices", "dash-watchlist",
    "dash-market-summary", "dash-market-refresh", "dash-market-lead",
    "kpi-blog", "dash-blog-views", "dash-blog-sub", "dash-blog-foot"]) {
    assert.equal(html.includes(`id="${id}"`), false, `${id} 가 아직 index.html에 있습니다`);
  }
  assert.doesNotMatch(app, /market-quotes/, "제거한 증시 조회를 아직 부릅니다");
  assert.doesNotMatch(app, /function (?:paintTrend|dashRankedList|refreshMarketQuotes|dashCount)\b/);
  assert.doesNotMatch(app, /dash-blog-/, "블로그 조회수 KPI 배선이 아직 남아 있습니다");
});

test("홍보 문구형 업무 홈(접수·배정·실행·검증)은 남아 있지 않다", () => {
  assert.doesNotMatch(html, /work-home-flow/);
  assert.doesNotMatch(html, /01<\/b><strong>접수/);
  assert.doesNotMatch(html, /시키신 일을 끝내는 비서실/);
});

test("기본 화면은 대시보드이며 대화·뉴스는 독립 화면으로 전환한다", () => {
  assert.match(html, /<html[^>]*data-view="dash"/);
  assert.match(app, /function showScreen\(name\)/);
  assert.match(app, /root\.dataset\.view=name==="chat"\?"chat":name==="news"\?"news":"dash"/);
  /* Round 42 — 숨은 1×1 캔버스 스테이지는 폐기 잔재라 마크업·CSS 모두 사라졌다. */
  assert.doesNotMatch(html, /id="stage"/);
  assert.doesNotMatch(css, /legacy-render-host/);
  assert.match(css, /html\[data-view="chat"\] #work-home/);
  assert.match(css, /html\[data-view="news"\] #dash-news/);
  assert.doesNotMatch(html, /id="(?:dash-map-btn|home-map-btn|home-return-btn)"/);
});

test("현황을 새로 받으면 대시보드도 다시 그린다", () => {
  assert.match(bodyOf(app, "function paintData("), /paintDashboard\(\);/);
  assert.match(bodyOf(app, "function paintDashboard("), /data\.dashboard/);
});

test("대시보드에 넣는 값은 모두 esc로 이스케이프한다", () => {
  const paint = bodyOf(app, "function paintDashboard(");
  assert.doesNotMatch(paint, /innerHTML\s*=\s*[^;]*\+\s*(row|blog|mk|yt)\./,
    "현황 값으로 innerHTML을 직접 만들면 공개 페이지에서 마크업이 주입될 수 있습니다");
  assert.match(bodyOf(app, "function paintOpenTasks("), /esc\(/);
});

test("대시보드 스타일은 styles.css가 담당하고 인라인 중복 규칙을 두지 않는다", () => {
  assert.match(css, /\.dash-kpis\s*\{/);
  assert.match(css, /\.dash-todo\s*\{/);
  assert.doesNotMatch(html, /\.work-home-flow\{/);
  assert.doesNotMatch(html, /\.stage\{flex:0 0 190px/);
  assert.doesNotMatch(css, /html\[data-view="dash"\] \.stage\s*\{/);
});

test("index.html에는 인라인 <style> 블록이 없고, 피클 대화 카드 규칙은 styles.css에 있다 (M8)", () => {
  assert.doesNotMatch(html, /<style[\s>]/, "index.html의 인라인 스타일은 styles.css로 옮겼어야 합니다");
  const styleLinks = html.match(/<link[^>]+stylesheet[^>]*>/g) || [];
  assert.equal(styleLinks.length, 2, "외부 스타일시트는 styles.css와 agent-chat.css 둘입니다");
  assert.ok(styleLinks.every((l) => html.indexOf(l) < html.indexOf("<script src=\"app.js")),
    "스타일시트는 app.js보다 먼저 로드되어야 합니다");
  /* 상단 상태 pill은 .gc-subbar 안에서만 쓰므로 비한정 .gc-workflow 규칙을 두지 않는다 */
  assert.match(css, /\.gc-subbar \.gc-workflow\s*\{/);
  assert.doesNotMatch(css, /(^|\n)\.gc-workflow\s*\{/, "비한정 .gc-workflow 규칙이 다시 생기면 pill 디자인을 덮어씁니다");
  assert.match(css, /(^|\n)\.gc-quick\s*\{/);
  /* 숙의(council) 화면을 걷어 낸 뒤 남은 카드·판정 스타일은 다시 들어오지 않는다 */
  for (const rule of [".gc-work-card", ".gc-work-status", ".gc-work-result", ".gc-work-review", ".gc-verdict-card", ".gc-msg-card", ".gc-pickle-worker"]) {
    assert.doesNotMatch(css, new RegExp(rule.replace(".", "\\.") + "[\\s,{.]"), `${rule} 는 화면에서 쓰지 않는 옛 스타일입니다`);
  }
  assert.doesNotMatch(html + app, /gc-pickle-reply|gc-pickle-label|gc-work-hint/,
    "화면에서 쓰지 않는 피클 대화 클래스가 남아 있습니다");
});

test("피클 대화는 5개 전용 방(자비스·우현·서브봇·릴레이·옵시디언)을 배선한다", () => {
  const panel = bodyOf(app, "function groupChatHTML(");
  assert.match(panel, /data-gc-tab-btn="' \+ esc\(tab\)/, "방 버튼을 GC_TAB_ORDER 로 그립니다");
  for (const [tab, name] of [["chat", "자비스"], ["uwon", "우현"], ["servant", "서브봇"], ["agents", "릴레이 채팅방"], ["obsidian", "옵시디언 검색방"]]) {
    assert.match(app, new RegExp(`${tab}: \\{[^}]*name: "${name}"`), `${name} 방 정의가 없습니다`);
  }
  assert.match(app, /var GC_TAB_ORDER = \["chat", "uwon", "servant", "agents", "obsidian"\];/);
  assert.match(panel, /agentsHTML\(\)/, "릴레이 채팅방 본문을 그리지 않습니다");
  assert.match(panel, /obsidianHTML\(\)/, "옵시디언 검색방 본문을 그리지 않습니다");

  /* 방 전환은 패널을 다시 그리고 초안을 방별로 기억한다 */
  const tab = bodyOf(app, "function setGcTab(");
  assert.match(tab, /GC_ROOM_META\[next\]/);
  assert.match(tab, /renderPanel\(\)/);
  assert.match(tab, /gcDrafts/);

  /* 방마다 피드·보드가 그 방 작업만 그린다 */
  assert.match(bodyOf(app, "function roomTasks("), /relayTasks\(\)/);
  assert.match(bodyOf(app, "function gcFeedHTML("), /roomTasks\(\)/);
  assert.match(bodyOf(app, "function gcBoardHTML("), /gcFilteredTasks\(\)/);
  assert.match(bodyOf(app, "function gcFilteredTasks("), /roomTasks\(\)/);

  const paint = bodyOf(app, "function gcPaint(");
  assert.match(paint, /relayPipelineHTML\(\)/, "파이프라인을 다시 그리지 않습니다");
  assert.match(paint, /agentsFeedHTML\(\)/, "릴레이 피드를 다시 그리지 않습니다");
  assert.match(paint, /relayBadgeText\(\)/, "방 배지를 갱신하지 않습니다");

  assert.notEqual(app.indexOf("var RELAY_STEPS"), -1, "릴레이 단계 정의가 없습니다");
  const pipe = bodyOf(app, "function relayPipelineHTML(");
  assert.match(pipe, /data-pipe-agent/, "파이프라인 단계에 담당자 표식이 없습니다");
  assert.match(pipe, /is-hold/, "바통 보유 단계를 강조하지 않습니다");

  const thread = bodyOf(app, "function relayThreadHTML(");
  assert.match(thread, /relayStepsFor\(t\)\.forEach/, "릴레이 턴을 단계별로 그리지 않습니다");
  assert.match(thread, /gc-relay-user-bubble/, "👤 지시 말풍선이 없습니다");

  const turn = bodyOf(app, "function relayTurnHTML(");
  assert.match(turn, /바통 보유 중/);
  assert.match(turn, /대기 중/);
  assert.match(turn, /완료/);
  assert.match(turn, /gc-relay-more/, "결과 전문 펼치기가 없습니다");

  const send = bodyOf(app, "function gcRelaySend(");
  assert.match(send, /postTask\(text, RELAY_ROOM/, "Room=relay 로 접수하지 않습니다");

  assert.match(css, /\.gc-agents-col/, "릴레이 채팅방 스타일이 없습니다");
  assert.match(css, /\.gc-shell\[data-gc-tab="agents"\] \.gc-agents-col/);
  assert.match(css, /\.gc-agent-pipe/, "파이프라인 스타일이 없습니다");
});

test("📚 옵시디언 검색방은 Room=obsidian 작업함 행으로 접수하고 Reply/Result 를 그린다", () => {
  const panel = bodyOf(app, "function groupChatHTML(");
  assert.match(panel, /obsidianHTML\(\)/, "옵시디언 검색방 본문을 그리지 않습니다");

  const paint = bodyOf(app, "function gcPaint(");
  assert.match(paint, /paintObsidianFeed\(\)/, "다시 그릴 때 옵시디언 피드를 갱신하지 않습니다");

  /* 기록 규격 — Room=obsidian + [자비스] [옵시디언 검색] 접두사, Assignee 없이도 자비스가 집는다 */
  assert.match(app, /var OBSIDIAN_ROOM = "obsidian";/);
  assert.match(app, /var OBSIDIAN_TAG = "\[옵시디언 검색\]";/);
  assert.match(app, /var OBSIDIAN_PREFIX = "\[자비스\] " \+ OBSIDIAN_TAG;/);
  const kind = bodyOf(app, "function taskKind(");
  assert.match(kind, /OBSIDIAN_ROOM/, "Room=obsidian 행을 옵시디언 작업으로 분류하지 않습니다");

  /* 전송은 백엔드 검색이 아니라 작업함 POST — room 은 obsidian 고정 */
  const send = bodyOf(app, "function askObsidian(");
  assert.match(send, /postTask\(payload, OBSIDIAN_ROOM/, "작업함에 Room=obsidian 으로 접수하지 않습니다");
  assert.doesNotMatch(send, /streamGroupChat|mode: "obsidian"/, "직접 검색 API 를 아직 부릅니다");
  assert.match(send, /taskSendBlocked\(payload, OBSIDIAN_ROOM\)/, "더블 클릭 중복 접수를 막지 않습니다");

  /* 피드·보드는 시트 행을 읽는다 */
  const feed = bodyOf(app, "function obsidianFeedHTML(");
  assert.match(feed, /obsTasks\(\)/);
  const card = bodyOf(app, "function obsTaskHTML(");
  assert.match(card, /taskReplyText\(t\)/, "Reply 를 읽지 않습니다");
  assert.match(card, /taskResultText\(t\)/, "Result 를 읽지 않습니다");
  assert.match(card, /data-task-cancel/, "진행 중 검색을 취소할 수 없습니다");
  assert.match(card, /brainBodyHTML\(/, "답변 본문 렌더러를 재사용하지 않습니다");
  assert.match(bodyOf(app, "function obsLinksFrom("), /\[\[/, "[[노트]] 링크를 칩으로 뽑지 않습니다");
  assert.match(bodyOf(app, "function obsNoteChipHTML("), /data-obs-copy/);

  /* 개편 전 로컬 기록은 읽기 전용으로 호환 */
  assert.match(app, /var OBS_KEY = "jabis-office-obsidian-v1"/);
  assert.match(app, /obsLegacy/, "개편 전 기록을 읽지 않습니다");
  assert.match(bodyOf(app, "function obsTurnHTML("), /obsNoteChipHTML/);

  const form = bodyOf(app, "function obsidianHTML(");
  assert.match(form, /id="gc-obs-form"/, "질문 입력창이 없습니다");
  assert.match(form, /id="gc-obs-feed"/, "전용 피드가 없습니다");
  assert.match(form, /data-obs-chip/, "빠른 질문 칩이 없습니다");

  assert.match(css, /\.gc-obsidian-col/, "옵시디언 검색방 스타일이 없습니다");
  assert.match(css, /\.gc-shell\[data-gc-tab="obsidian"\] \.gc-obsidian-col/);
  assert.match(css, /\.gc-obs-note/, "참고 노트 칩 스타일이 없습니다");
});
