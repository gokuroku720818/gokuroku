import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* 📰 뉴스 탭 기간별 분석 계약 —
   1주일/1개월/3개월/6개월/1년 버튼 → 작업함 `Room=news-analysis` 접수
   → 자비스가 올린 `news_analyses.json` 을 `/api/office/news-analyses` 로 읽어 아코디언으로 표시. */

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

test("뉴스 탭에 기간별 분석 자리(버튼 그룹·아코디언 목록)가 있다", () => {
  for (const id of ["news-period-title", "news-period-btns", "news-period-list", "news-period-foot"]) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} 가 index.html에 없습니다`);
  }
  assert.match(html, /기간별 뉴스 분석/);
});

test("기간은 1주일·1개월·3개월·6개월·1년 다섯 가지다", () => {
  for (const [key, label] of [["1w", "1주일"], ["1m", "1개월"], ["3m", "3개월"], ["6m", "6개월"], ["1y", "1년"]]) {
    assert.match(app, new RegExp(`key: "${key}", label: "${label}", days: \\d+`), `${label} 기간이 없습니다`);
  }
});

test("기간 버튼은 Room=news-analysis 행을 접수한다", () => {
  const req = bodyOf(app, "function requestNewsAnalysis(");
  assert.match(req, /postTask\(newsAnalysisTaskText\(p\.key\), "news-analysis"/);
  const text = bodyOf(app, "function newsAnalysisTaskText(");
  assert.match(text, /\[뉴스분석\] period=/);
  assert.match(text, /기간=/);
  /* 접수 문구는 서브봇 접두사를 쓰지 않는다 — 우현봇이 Room 으로 집는다 */
  assert.doesNotMatch(text, /서브봇/);
});

test("분석 결과는 아코디언(details)으로 펼치고 본문은 mdToHTML 로만 그린다", () => {
  const acc = bodyOf(app, "function newsAnalysisAccordionHTML(");
  assert.match(acc, /<details class="news-acc"/);
  assert.match(acc, /<summary>/);
  assert.match(acc, /mdToHTML\(report\.markdown\)/);
  assert.doesNotMatch(acc, /innerHTML\s*=/, "innerHTML 직접 대입 금지");
});

test("결과는 오피스 세션으로 /api/office/news-analyses 에서 5분 캐시로 읽는다", () => {
  const load = bodyOf(app, "function loadNewsAnalyses(");
  assert.match(load, /\/api\/office\/news-analyses/);
  assert.match(load, /officeAuthHeaders\(headers\)/);
  assert.match(load, /NEWS_ANALYSIS_TTL_MS/);
  assert.match(bodyOf(app, "function newsLatestRow("), /stampSortMs\(row\.created_at\)/, "최신 결과를 시각으로 고르지 않습니다");
  assert.match(bodyOf(app, "function newsAnalysisFor("), /newsLatestRow\(newsAnalyses\.items, key\)/);
  assert.match(css, /\.news-acc\s*\{/);
  assert.match(css, /\.news-acc\[open\] summary::before/);
});

test("기간별 아코디언의 빈 데이터·긴 제목 에지 케이스", () => {
  const acc = bodyOf(app, "function newsAnalysisAccordionHTML(");
  /* 결과가 없어도 다섯 기간이 모두 보이고, 각 칸에 요청 버튼이 있다(빈 화면 금지) */
  assert.match(acc, /결과 없음/);
  assert.match(acc, /data-news-period=/);
  assert.match(acc, /분석 요청/);
  /* 요청만 접수된 상태는 Id 를 보여 주고 결과를 기다리게 한다 */
  assert.match(acc, /pendingNewsRequest/);
  assert.match(acc, /작업함에 접수했어요/);
  /* 서버가 준 제목은 한 줄로 자른다(아주 긴 제목이 요약줄을 밀지 않게) */
  assert.match(acc, /news-acc-title/);
  assert.match(css, /\.news-acc-title\{[^}]*text-overflow:ellipsis/);
  /* 접힌 아코디언은 본문을 그리지 않는다(details) */
  assert.match(acc, /<details class="news-acc"/);
});

test("주간 인텔리전스(이번 주 뉴스가 말하는 것)는 화면·코드에서 완전히 걷어 냈다", () => {
  assert.doesNotMatch(html, /news-weekly|WEEKLY INTELLIGENCE|이번 주 뉴스가 말하는 것/);
  assert.doesNotMatch(app, /generateWeeklyNewsDigest|renderWeeklyStats|restoreWeeklyResult|newsWeekKey|WEEKLY_TIMEOUT_MS/);
  assert.doesNotMatch(css, /\.news-weekly|\.news-stat-main|\.news-stat-chip/);
  /* 새 기간별 분석은 그대로 남는다 */
  assert.match(html, /news-period-title/);
});

test("기간 분석은 확인 모달을 한 번 거친 뒤에만 접수한다", () => {
  /* 모바일에서 흐름을 끊는 window.confirm 은 쓰지 않는다 — 앱 안 모달로 묻는다. */
  assert.doesNotMatch(app, /window\.confirm\(/);
  assert.match(html, /id="news-confirm"/);
  assert.match(html, /id="news-confirm-text"/);
  assert.match(html, /id="news-confirm-yes">접수</);
  assert.match(html, /id="news-confirm-no">취소</);
  const openFn = bodyOf(app, "function openNewsConfirm(");
  assert.match(openFn, /meta\.label \+ " 뉴스 분석을 접수할까요\?"/, "확인 문구가 '<기간> 뉴스 분석을 접수할까요?' 가 아닙니다");
  assert.match(openFn, /newsConfirmState\.key = meta\.key/, "확인 대기 중인 기간을 기억하지 않습니다");
  const bindFn = bodyOf(app, "function bindNewsConfirm(");
  assert.match(bindFn, /requestNewsAnalysis\(key, btn\)/, "[접수]를 눌렀을 때만 접수해야 합니다");
  /* 위임 묶음은 잠금 해제 때 바로 붙는다(현황 로드 실패에도 버튼이 죽지 않게) — setupNewsBoard 도 같은 묶음을 부른다. */
  const handler = bodyOf(app, "function bindNewsBoard(");
  assert.match(handler, /openNewsConfirm\(meta,b\)/, "버튼 위임에서 확인을 거치지 않습니다");
  assert.match(bodyOf(app, "function setupNewsBoard("), /bindNewsBoard\(\)/);
  assert.match(bodyOf(app, "function startOffice("), /bindNewsBoard\(\)/);
  const request = bodyOf(app, "function requestNewsAnalysis(");
  assert.doesNotMatch(request, /openNewsConfirm|confirm\(/, "확인은 요청 함수가 아니라 버튼 진입점에서 한 번만 한다");
  /* ESC 로도 닫힌다(모달이 먼저 소비) */
  const esc = app.slice(app.indexOf('document.addEventListener("keydown"'));
  assert.match(esc, /newsBox && !newsBox\.hidden/);
});

test("대기 중인 뉴스 분석은 상태 배지 옆 ✕ 접수 취소로 되돌린다", () => {
  const acc = bodyOf(app, "function newsAnalysisAccordionHTML(");
  assert.match(acc, /data-news-cancel=/);
  assert.match(acc, /✕ 접수 취소/);
  assert.match(acc, /newsCancelWaiting\(pending\)/, "이미 취소를 요청한 행은 '취소 요청됨'으로 보여 준다");
  assert.match(acc, /취소 요청됨/);
  /* 접수 직후(행 번호 없음)에는 취소 버튼을 그리지 않는다 */
  assert.match(acc, /pending && !pending\.local/);
  const cancel = bodyOf(app, "function cancelNewsAnalysis(");
  assert.match(cancel, /cancelTask\(id, key, btn\)/, "작업함 취소(TASK_CANCEL)를 그대로 쓴다");
  const handler = bodyOf(app, "function bindNewsBoard(");
  assert.match(handler, /ev\.preventDefault\(\);ev\.stopPropagation\(\);/, "취소 클릭이 아코디언을 접지 않게 막는다");
  assert.match(css, /\.news-acc-cancel\s*\{/);
});
