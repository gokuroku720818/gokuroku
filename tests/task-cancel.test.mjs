import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* 작업함 취소 계약 — 앱은 시트를 직접 고칠 수 없으므로(Apps Script 쓰기=새 행)
   [서브봇] TASK_CANCEL #<Id> 행으로 접수하고, 서브봇 워커가 대상 행을 canceled 로 바꾼다.
   대기(pending) 행에만 버튼이 있고, 두 번 눌러야 요청이 나간다. */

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

test("대기·처리 중 행에 취소(중단) 버튼이 붙고, 끝난 행에는 붙지 않는다", () => {
  const item = bodyOf(app, "function taskItemHTML");
  assert.match(item, /openState && !cancelling/, "대기·처리 중 공통 조건");
  assert.match(item, /var openState = taskOpenState\(t\)/, "판정은 공통 헬퍼(taskOpenState)로");
  assert.match(item, /data-task-cancel=/, "취소 버튼");
  assert.match(item, /취소 요청/, "요청 후 표시");
  assert.match(app, /function taskOpenState/, "pending·running 공통 판정");
  assert.match(bodyOf(app, "function taskOpenState"), /status === "pending" \|\| status === "running"/);
  assert.match(app, /function statusLabel/, "상태 문구");
  assert.match(bodyOf(app, "function statusLabel"), /canceled/, "canceled → 취소됨");
  assert.match(css, /\.tr-cancel \{/);
  assert.match(css, /\.tr-status\.canceled/);
});

test("한 번 누르면 확인만 하고, 두 번째 클릭에만 작업함에 접수한다", () => {
  const bind = bodyOf(app, "function bindTaskCancel");
  assert.match(bind, /stopPropagation\(\)/, "행 클릭(상세 열기)으로 번지지 않는다");
  assert.match(bind, /cancelArm\.id !== arm/, "첫 클릭은 확인 단계(행 키 기준)");
  assert.match(bind, /정말 취소\?/, "확인 문구");
  assert.doesNotMatch(bind, /postTask/, "확인 단계에서는 아무것도 보내지 않는다");
  assert.match(bind, /cancelTask\(id, key, b\)/, "두 번째 클릭은 취소 요청");

  const cancel = bodyOf(app, "function cancelTask");
  assert.match(cancel, /postTask\("\[서브봇\] TASK_CANCEL #" \+ String\(id\)\.trim\(\), "ceo"/, "서브봇 접수 경로·표식");
  assert.match(cancel, /taskIdOk\(id\)/, "숫자 번호만 접수(줄 주입 차단)");
  assert.match(cancel, /rememberCancelRequest\(id\)/, "시트 반영 전 화면 표시(Id 정규화 키)");
  assert.match(bodyOf(app, "function rememberCancelRequest"), /cancelMemory\.remember\(id\)/, "기억은 공용 엔진이 tombstone 을 피해 새 시각으로 넣는다");
  assert.match(cancel, /refreshTasksSoon\(\)/, "접수 뒤 작업함 다시 읽기(공통 헬퍼)");
  assert.doesNotMatch(cancel, /fetch\(/, "Apps Script 직접 쓰기 없음");
});
