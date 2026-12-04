import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* ⚙️ 정기 자동화 제어판 · 🗞️ 지난 브리핑 뷰어 계약.
   개인 운영 자료(자동화 이름·실행 이력·브리핑 본문)는 공개 저장소에 두지 않고,
   비공개 옵시디언 볼트를 오피스 세션으로 읽는 백엔드(/api/office/automations·briefings)에서만 받는다. */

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

test("대시보드에 자동화 이력·브리핑 뷰어 자리가 있다", () => {
  for (const id of ["dash-routine-list", "dash-briefings", "dash-brief-dates", "dash-brief-body", "dash-brief-refresh", "dash-brief-tag"]) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} 가 index.html에 없습니다`);
  }
  assert.match(css, /\.rt-meta \{/);
  assert.match(css, /\.brief-day \{/);
});

test("자동화 카드는 마지막 실행·결과·다음 예정·이력 타임라인을 그린다", () => {
  const paint = bodyOf(app, "function paintRoutines");
  assert.match(paint, /last_run_at/, "마지막 실행 시각");
  assert.match(paint, /autoResultText\(result\)/, "성공/실패/건너뜀 문구");
  assert.match(paint, /next_run_at/, "다음 예정 시각");
  assert.match(paint, /rt-hist/, "최근 이력 타임라인");
  assert.match(paint, /history\.slice|hist\.map/, "이력 목록");
  const result = bodyOf(app, "function autoResultText");
  assert.match(result, /"ok"\) return "성공"/);
  assert.match(result, /"failed"\) return "실패"/);
  assert.match(result, /"skipped"\) return "건너뜀"/);
  /* 실행 에이전트가 강제 종료돼 남은 '실행 중' 표식은 서버가 stale 로 내려보낸다 — 화면은 '실패'가 아니라 '기록 멈춤' */
  assert.match(result, /"stale"\) return "기록 멈춤"/);
  assert.match(css, /\.rt-last\.stale \{/);
  assert.match(css, /\.rt-h\.stale b \{/);
});

test("수동 실행은 허용(safe_run) 액션에만 버튼이 있고, 작업함 RUN 행으로만 접수한다", () => {
  const paint = bodyOf(app, "function paintRoutines");
  assert.match(paint, /row\.safe_run && row\.run_key/, "안전 목록에 있는 액션만 버튼");
  assert.match(paint, /data-run-key/, "버튼에 실행 키");
  const run = bodyOf(app, "function runAutomation");
  assert.match(run, /postTask\("\[서브봇\] RUN " \+ safeKey, "ceo"/, "작업함 경로로만 실행");
  assert.match(run, /safeRunKey\(key\)/, "실행 키 모양 검사");
  assert.doesNotMatch(run, /\/api\/office\//, "백엔드에 직접 실행을 걸지 않는다");
  assert.doesNotMatch(run, /fetch\(/, "직접 실행 호출 없음");
});

test("브리핑 뷰어는 날짜 목록과 선택 날짜 본문을 백엔드에서만 읽는다", () => {
  const load = bodyOf(app, "function loadBriefings");
  assert.match(load, /\/api\/office\/briefings"/, "목록 경로");
  const one = bodyOf(app, "function loadBriefingDate");
  assert.match(one, /\/api\/office\/briefings\?date=/, "날짜별 본문 경로");
  assert.match(one, /encodeURIComponent/, "날짜 인코딩");
  assert.match(one, /briefs\.date !== date/, "늦게 온 다른 날짜 응답은 버린다");

  const view = bodyOf(app, "function briefingsHTML");
  assert.match(view, /data-brief-date/, "날짜 버튼");
  assert.match(view, /mdToHTML\(briefs\.markdown\)/, "본문은 마크다운 렌더러로만");
  assert.doesNotMatch(view, /innerHTML/, "직접 innerHTML 금지");

  /* 공개 저장소(GitHub raw)에서 개인 자료를 직접 읽지 않는다 */
  assert.doesNotMatch(app, /raw\.githubusercontent\.com/, "공개 raw 경로로 개인 자료를 읽지 않는다");
});

test("자동화·브리핑 조회는 잠금 해제 뒤 오피스 세션으로만 나가고 5분 캐시를 쓴다", () => {
  const gate = bodyOf(app, "function dashViewStart");
  assert.match(gate, /isUnlocked\(\)/, "잠금 전에는 보내지 않는다");
  assert.match(gate, /DASH_VIEW_TTL_MS/, "5분 캐시");
  for (const name of ["loadAutomations", "loadBriefings"]) {
    assert.match(bodyOf(app, `function ${name}`), /dashViewStart\(/, "공통 준비 게이트를 지난다");
  }
  const fetchJson = bodyOf(app, "function fetchDashJson");
  assert.match(fetchJson, /officeAuthHeaders\(headers\)/, "오피스 세션 헤더");
});
