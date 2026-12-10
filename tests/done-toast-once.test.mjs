import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* 완료 토스트는 브라우저당 한 번만 — 같은 완료(Id~생성시각~수정시각)가
   시트 목록에서 done↔pending 으로 흔들려도 "🕵️ 서브봇 답변 도착" 토스트가
   반복되지 않는다. 워커가 진짜 다시 완료하면 수정시각이 바뀌어 다시 알린다.
   (사용자 제보: 실제 알람 없이 "서브봇 답변 도착" 팝업이 한 번씩 계속 뜸) */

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

function makeApi(max, store, storageImpl) {
  const backing = store || {};
  const storage = storageImpl || {
    getItem: (k) => (k in backing ? backing[k] : null),
    setItem: (k, v) => { backing[k] = String(v); },
  };
  const src = ["doneToastKey", "doneToastedSave", "doneToastAlready"].map(extractFn).join("\n");
  const api = new Function(
    "localStorage",
    "var DONE_TOAST_KEY = \"jabis-office-done-toast-v1\";\n" +
      "var DONE_TOAST_MAX = " + max + ";\n" +
      "var doneToasted = {};\n" +
      "try { doneToasted = JSON.parse(localStorage.getItem(DONE_TOAST_KEY) || \"{}\") || {}; } catch (e) { doneToasted = {}; }\n" +
      src +
      "\nreturn { doneToastKey: doneToastKey, doneToastAlready: doneToastAlready };",
  )(storage);
  return { api, store: backing };
}

const task = (over) => ({
  Id: "12",
  CreatedAt: "2026-12-10 09:00:00",
  UpdatedAt: "2026-12-10 09:05:00",
  ...over,
});

test("doneToastKey 는 Id·생성시각·수정시각으로 완료를 가른다", () => {
  const { api } = makeApi(200);
  const base = api.doneToastKey(task());
  assert.equal(api.doneToastKey(task()), base);
  assert.notEqual(api.doneToastKey(task({ UpdatedAt: "2026-12-10 09:06:00" })), base);
  assert.notEqual(api.doneToastKey(task({ Id: "13" })), base);
  assert.notEqual(api.doneToastKey(task({ CreatedAt: "2026-12-10 09:01:00" })), base);
  assert.equal(typeof api.doneToastKey({}), "string");
});

test("doneToastAlready 는 같은 완료에 두 번째부터 true", () => {
  const { api } = makeApi(200);
  assert.equal(api.doneToastAlready(task()), false);
  assert.equal(api.doneToastAlready(task()), true);
  /* 흔들림: done→pending→done 으로 다시 와도 같은 완료면 알리지 않는다. */
  assert.equal(api.doneToastAlready(task()), true);
  /* 진짜 다시 완료(수정시각 변경)는 새로 알린다. */
  assert.equal(api.doneToastAlready(task({ UpdatedAt: "2026-12-10 09:06:00" })), false);
  assert.equal(api.doneToastAlready(task({ UpdatedAt: "2026-12-10 09:06:00" })), true);
});

test("doneToastAlready 는 localStorage 에 남아 새로고침 뒤에도 반복하지 않는다", () => {
  const { api, store } = makeApi(200);
  assert.equal(api.doneToastAlready(task()), false);
  assert.ok(store["jabis-office-done-toast-v1"].includes("12~2026-12-10 09:00:00~2026-12-10 09:05:00"));
  const reloaded = makeApi(200, store);
  assert.equal(reloaded.api.doneToastAlready(task()), true);
});

test("doneToastAlready 는 상한을 넘으면 가장 오래된 것부터 잊는다", () => {
  const { api } = makeApi(3);
  const first = task({ Id: "1" });
  assert.equal(api.doneToastAlready(first), false);
  assert.equal(api.doneToastAlready(task({ Id: "2" })), false);
  assert.equal(api.doneToastAlready(task({ Id: "3" })), false);
  assert.equal(api.doneToastAlready(task({ Id: "4" })), false);
  /* 상한 3을 넘어 첫 항목이 잊혀 다시 알린다. */
  assert.equal(api.doneToastAlready(first), false);
});

test("doneToastAlready 는 localStorage 가 막혀도 메모리에서라도 한 번만 알린다", () => {
  const throwing = {
    getItem: () => { throw new Error("denied"); },
    setItem: () => { throw new Error("denied"); },
  };
  const { api } = makeApi(200, {}, throwing);
  assert.equal(api.doneToastAlready(task()), false);
  assert.equal(api.doneToastAlready(task()), true);
});

test("applyTasksPayload 의 완료 토스트 분기는 doneToastAlready 로 가드된다", () => {
  const guardAt = app.indexOf("!doneToastAlready(t)");
  assert.ok(guardAt >= 0, "토스트 분기에 doneToastAlready 가드가 없습니다");
  const toastAt = app.indexOf("pushToast(doneToast", guardAt);
  assert.ok(toastAt > guardAt, "가드가 토스트 호출보다 뒤에 있습니다");
  assert.ok(app.includes("답변 도착"), "완료 토스트 문구가 사라지면 안 됩니다");
});

test("완료 토스트는 TASK_CANCEL 내부 제어 행에는 뜨지 않는다", () => {
  /* 같은 대상(#2)을 여러 번 눌러 생긴 여러 TASK_CANCEL 행은 Id가 달라 gc161의
     Id~생성~수정시각 지문으로 막히지 않고 차례로 완료될 때마다 같은 팝업을 띄운다.
     취소 요청 때는 이미 "취소 요청을 접수했어요" 토스트가 나가므로, 완료 토스트는
     제어 행을 건너뛰어야 한다. */
  const toastAt = app.indexOf("pushToast(doneToast");
  assert.ok(toastAt >= 0, "완료 토스트 호출을 찾지 못했습니다");
  const guardAt = app.lastIndexOf("CANCEL_ROW_RE.test(cellText(t && t.Task))", toastAt);
  assert.ok(guardAt >= 0 && guardAt < toastAt, "TASK_CANCEL 행을 거르는 가드가 토스트 호출보다 앞에 없습니다");
  /* 거르는 것은 팝업뿐 — 완료 기록(addLive)은 감사 추적으로 남는다. */
  const liveAt = app.lastIndexOf("addLive(donePrefix", toastAt);
  assert.ok(liveAt >= 0 && liveAt < guardAt, "TASK_CANCEL 행의 완료 기록(addLive)이 토스트 가드보다 앞에 있어야 합니다");
});
