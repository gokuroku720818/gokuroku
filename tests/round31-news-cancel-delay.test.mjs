import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* Round 31 — 뉴스 탭 `✕ 접수 취소`의 **지연 구간** 정합성.
   앱은 시트를 직접 고칠 수 없어 `[서브봇] TASK_CANCEL #<Id>` 행을 만들고 5분 워커가
   대상 행을 canceled 로 바꾼다. 그 사이(시트 pending + '취소 요청됨') 화면이
   멈춘 것처럼 보이거나, 같은 기간을 다시 접수해 행이 두 개 생기는 것을 막는다. */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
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

test("취소 대기 중 같은 기간 재접수는 막고, '취소 처리 중'이라고 이유를 밝힌다", () => {
  const request = bodyOf(app, "function requestNewsAnalysis(");
  /* 대기 행이 있으면 접수하지 않는다(같은 기간 분석이 두 번 돌고 행이 두 개 생긴다) */
  assert.match(request, /var waiting = pendingNewsRequest\(p\.key\)/);
  assert.match(request, /if \(waiting\) \{/);
  assert.match(request, /newsCancelWaiting\(waiting\)/, "취소 대기와 단순 대기를 구분해야 합니다");
  assert.match(request, /취소 처리 중이에요/);
  assert.match(request, /취소가 반영되면 다시 접수할 수 있습니다/);
  /* 취소를 기다리는 동안에도 postTask 로 새 행을 만들지 않는다 */
  const guard = request.slice(0, request.indexOf("postTask("));
  assert.doesNotMatch(guard, /postTask\(/, "대기 중인데 작업함에 새 행을 만들었습니다");

  /* 기간 버튼도 '취소 중'으로 표시하고 비활성으로 둔다 */
  const buttons = bodyOf(app, "function newsPeriodButtonsHTML(");
  assert.match(buttons, /newsCancelWaiting\(pendingTask\)/);
  assert.match(buttons, /취소 중/);
  assert.match(buttons, /pending \? " disabled" : ""/);
});

test("취소 접수 뒤 경과(분)·지연 안내·⟳ 확인을 보여 준다", () => {
  const acc = bodyOf(app, "function newsAnalysisAccordionHTML(");
  assert.match(acc, /newsCancelWaiting\(pending\)/);
  assert.match(acc, /newsCancelWait\(pending\)/);
  assert.match(acc, /취소 요청됨/);
  assert.match(acc, /data-news-check=/);
  assert.match(acc, /⟳ 확인/);
  assert.match(acc, /newsCancelLate\(pending\)/, "오래 걸린 취소는 지연을 알려야 합니다");
  /* 대기 배지도 '분석 대기'가 아니라 '취소 접수 · 반영 대기' — 무엇을 기다리는지 화면에서 바로 읽힌다 */
  assert.match(acc, /취소 접수 · 반영 대기/);
  assert.match(acc, /워커 응답이 늦어지고 있어요/);
  /* 경과·지연 계산은 한 곳에서 */
  const wait = bodyOf(app, "function newsCancelWait(");
  assert.match(wait, /cancelRequestAt\(t && t\.Id\)/);
  assert.match(bodyOf(app, "function newsCancelLate("), /NEWS_CANCEL_LATE_MS/);
  assert.match(app, /var NEWS_CANCEL_LATE_MS = 10 \* 60 \* 1000;/);
  /* 확인 버튼은 summary 안에서도 아코디언을 접지 않는다 */
  const setup = bodyOf(app, "function bindNewsBoard(");
  assert.match(setup, /closest\("\[data-news-check\]"\)/);
  assert.match(setup, /loadTasks\(function\(ok\)\{endCheck\(\);paintNewsAnalyses\(\);/);
  assert.match(setup, /취소가 반영됐어요 · 이제 같은 기간을 다시 요청할 수 있습니다/);
  assert.match(css, /\.news-acc-check\{/);
  assert.match(css, /\.news-acc-note\{/);
});

test("취소를 접수하면 단계적으로 다시 읽어 시트 전이를 따라잡는다", () => {
  const cancel = bodyOf(app, "function cancelNewsAnalysis(");
  /* 기존 TASK_CANCEL 규격·호출은 그대로 둔다 */
  assert.match(cancel, /cancelTask\(id, key, btn\)/);
  assert.match(cancel, /delete newsRequested\[period\]/, "로컬 '접수 중' 기억을 버려야 재요청이 열린다");
  assert.match(cancel, /newsScheduleSync\("tasks"\)/);

  /* Round 34 — 취소·결과·경과가 한 일정표·한 타이머를 쓴다. */
  const sched = bodyOf(app, "function newsScheduleSync(");
  assert.match(sched, /NEWS_SYNC_STEPS\[kind\]/);
  assert.match(app, /tasks: \[1500, 5000, 30000, 90000, 180000, 300000\]/, "취소 단계표는 하나");
  const run = bodyOf(app, "function runNewsSync(");
  assert.match(run, /loadTasks\(function \(ok, payload\) \{ noteNewsPoll\(ok, payload\); paintNewsAnalyses\(\); \}\)/);
  assert.match(run, /newsHasWaitingCancel\(\)/);
  /* Round 36 — 단계표가 끝난 뒤에는 tick 대신 30초 watch 가 작업함도 다시 읽는다. */
  assert.match(run, /newsArmJob\(stepsLeft \? "tick" : "watch"/, "경과·전이 감시는 별도 interval 이 아니라 같은 일정표에 들어간다");
  /* 종류별 해석은 NEWS_JOB_TABLE 한 곳 — runNewsSync 는 표를 접기만 한다(Round 42). */
  assert.match(run, /if \(spec\.tasks\) wantTasks = true/);
  assert.match(app, /watch: \{ tasks: true \},/);
  /* 타이머는 하나 — 뉴스 일정은 setTimeout 하나로만 걸린다. */
  assert.match(bodyOf(app, "function armNewsSync("), /window\.setTimeout\(runNewsSync/);
  assert.doesNotMatch(app, /setInterval\(function \(\) \{[\s\S]{0,120}paintNewsAnalyses/);
  /* 취소 버튼은 기간 키를 함께 넘겨 로컬 기억을 즉시 지운다 */
  const setup = bodyOf(app, "function bindNewsBoard(");
  assert.match(setup, /c\.getAttribute\("data-news-period"\)/);
  assert.match(app, /function cancelNewsAnalysis\(id, key, btn, period\)/);
  assert.match(bodyOf(app, "function newsAnalysisAccordionHTML("), /data-news-period="' \+ esc\(p\.key\) \+ '"/);
});

test("시트 Status가 canceled 로 바뀌면 화면이 따라잡고 같은 기간 재접수를 연다", () => {
  const rec = bodyOf(app, "function reconcileNewsRequests(");
  assert.match(rec, /t\.Status === "canceled" && isCancelRequested\(t\)/);
  assert.match(rec, /delete newsRequested\[key\]/, "취소된 행의 로컬 기억을 남기면 3분간 재접수가 막힌다");
  assert.match(rec, /newsCancelled\[key\] = \{ at: now, id: t\.Id \}/, "취소 완료 안내를 남긴다");
  assert.match(rec, /delete cancelRequested\[taskIdKey\(t\.Id\)\]/, "반영된 취소를 15분 더 기다리지 않는다");
  assert.match(rec, /delete newsCancelled\[key\]/, "새 요청이 살아나면 옛 '취소됨' 안내를 지운다");
  assert.match(rec, /newsCancelledNotice\(key\)/, "10분 지난 안내는 정리한다");
  /* 목록 응답마다 정리한다 — 취소 전이를 놓치지 않게 */
  assert.match(bodyOf(app, "function applyTasksPayload("), /reconcileNewsRequests\(\);/);

  const acc = bodyOf(app, "function newsAnalysisAccordionHTML(");
  assert.match(acc, /newsCancelledNotice\(p\.key\)/);
  assert.match(acc, /취소를 마쳤어요 · 같은 기간을 다시 요청할 수 있습니다/);
  assert.match(acc, /분석 다시 요청/);
  assert.match(acc, /cancelled \|\| newsAwaitingResult\(p\.key\) \? " open"/, "취소 완료 안내는 펼쳐 보여 준다");
  const notice = bodyOf(app, "function newsCancelledNotice(");
  assert.match(notice, /CANCEL_STATE_TTL_MS/);
  assert.match(app, /var CANCEL_STATE_TTL_MS = 10 \* 60 \* 1000;/, "거절 기억과 '취소됨' 안내는 같은 수명 상수를 쓴다");
});

test("결과가 있는 기간에 새 요청이 대기하면 '새 분석 대기'를 함께 보여 준다", () => {
  const acc = bodyOf(app, "function newsAnalysisAccordionHTML(");
  /* 결과가 있는데 새 요청이 진행·대기 중이면 배지를 함께 붙인다(Round 32: 중단 불가 구분). */
  assert.match(acc, /if \(report && pending\) badge \+= '<span class="news-acc-state wait">' \+ \(blocked \? "새 분석 진행 중" : "새 분석 대기"\)/);
  assert.match(acc, /위 결과는 이전 분석/);
  assert.match(acc, /새 분석 요청 #/);
  /* 결과 본문은 그대로 보여 주고, 대기 안내만 덧붙인다 */
  assert.match(acc, /mdToHTML\(report\.markdown\)/);
});
