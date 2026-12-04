import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* Round 21 — 정확성·논리: 📰 뉴스 기간별 분석의 접수 상태 판정.

   1. 기간 키는 **토큰**으로 읽는다. 예전 `indexOf("period=6m")` 는 본문·다른 문자열에
      우연히 들어간 글자에도 걸릴 수 있었다.
   2. 접수 직후 시트 목록이 도착하기 전에도 같은 기간을 두 번 접수하지 않는다(3분 기억).
   3. 그 기억은 시트에 실제 pending/running 행이 보이면 그 행을 우선한다. */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

function extractFn(name) {
  const start = app.indexOf("function " + name + "(");
  assert.ok(start >= 0, `${name} 함수를 찾지 못했습니다`);
  let depth = 0;
  const open = app.indexOf("{", start);
  for (let i = open; i < app.length; i += 1) {
    if (app[i] === "{") depth += 1;
    else if (app[i] === "}") {
      depth -= 1;
      if (depth === 0) return app.slice(start, i + 1);
    }
  }
  throw new Error(`${name} 함수 본문이 닫히지 않았습니다`);
}

/* pendingNewsRequest 는 tasks·newsRequested·taskKind 를 쓴다 — 시트/분류는 스텁으로 둔다. */
/* NEWS_PERIODS 는 여러 줄 배열 — 첫 `];` 까지를 그대로 옮긴다. */
const periodsStart = app.indexOf("var NEWS_PERIODS = [");
assert.ok(periodsStart >= 0, "NEWS_PERIODS 를 찾지 못했습니다");
const periodsEnd = app.indexOf("];", periodsStart);
const prelude = `
  ${app.slice(periodsStart, periodsEnd + 2)}
  var tasks = [];
  var newsRequested = {};
  function taskKind(t) { return (t && t._kind) || "jarvis"; }
` + extractFn("newsPeriodMeta");
const api = new Function(
  prelude + extractFn("newsTaskPeriod") + "\n" + extractFn("pendingNewsRequest") +
    "\nreturn { newsTaskPeriod: newsTaskPeriod, pendingNewsRequest: pendingNewsRequest, tasks: function () { return tasks; }, setTasks: function (v) { tasks = v; }, newsRequested: function () { return newsRequested; } };"
)();

test("기간 키는 period= 토큰으로만 읽는다", () => {
  assert.equal(api.newsTaskPeriod({ Task: "[뉴스분석] period=6m 기간=6개월 2026-06-08~2026-12-04" }), "6m");
  assert.equal(api.newsTaskPeriod({ Task: "[뉴스분석] period=1w 기간=1주일" }), "1w");
  assert.equal(api.newsTaskPeriod({ Task: "[뉴스분석] period=1y" }), "1y", "문장 끝도 토큰이다");
  assert.equal(api.newsTaskPeriod({ Task: "[뉴스분석]\nperiod=3m 기간=3개월" }), "3m", "줄 머리도 토큰이다");
  assert.equal(api.newsTaskPeriod({ Task: "[뉴스분석] PERIOD=1W 기간=1주일" }), "1w", "대문자도 받는다");
  assert.equal(api.newsTaskPeriod({ Task: "[뉴스분석] period=6months 기간=6개월" }), "", "period=6m 뒤에 글자가 붙으면 다른 키다");
  assert.equal(api.newsTaskPeriod({ Task: "[뉴스분석] period=1m2 기간" }), "", "부분 일치 금지");
  assert.equal(api.newsTaskPeriod({ Task: "[뉴스분석] 기간=6개월 (기간만 적힘)" }), "");
  assert.equal(api.newsTaskPeriod({ Task: "" }), "");
  assert.equal(api.newsTaskPeriod(null), "");
});

test("시트에 pending 행이 있으면 그 행을 돌려주고, 없으면 접수 기억(3분)을 쓴다", () => {
  const row = { Id: 77, Task: "[뉴스분석] period=6m 기간=6개월", Status: "pending", _kind: "news" };
  api.setTasks([row]);
  assert.equal(api.pendingNewsRequest("6m"), row);
  assert.equal(api.pendingNewsRequest("1w"), null);

  /* 다른 방·끝난 행은 접수 중이 아니다. */
  api.setTasks([
    { Id: 78, Task: "[뉴스분석] period=1w", Status: "done", _kind: "news" },
    { Id: 79, Task: "period=3m", Status: "pending", _kind: "jarvis" },
  ]);
  assert.equal(api.pendingNewsRequest("1w"), null);
  assert.equal(api.pendingNewsRequest("3m"), null);

  /* 접수 직후 — 시트 목록이 아직 안 와도 3분은 '접수 중'으로 본다. */
  api.setTasks([]);
  api.newsRequested()["1y"] = Date.now();
  const local = api.pendingNewsRequest("1y");
  assert.ok(local && local.local === true, "접수 기억을 쓰지 않습니다");
  assert.equal(api.pendingNewsRequest("1m"), null);

  /* 3분이 지나면 기억은 끝난다 — 영원히 '접수 중'으로 막지 않는다. */
  api.newsRequested()["1y"] = Date.now() - 180001;
  assert.equal(api.pendingNewsRequest("1y"), null);

  /* 시트 행이 도착하면 기억보다 그 행을 우선한다(진짜 Id 를 보여 준다). */
  const done = { Id: 80, Task: "[뉴스분석] period=1y 기간=1년", Status: "pending", _kind: "news" };
  api.setTasks([done]);
  api.newsRequested()["1y"] = Date.now();
  assert.equal(api.pendingNewsRequest("1y"), done);
});
