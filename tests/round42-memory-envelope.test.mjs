import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { extractFn, fakeStorage, makeMemoryApi, envelopeOf } from "./lib/memory-harness.mjs";

/* Round 42 — 단순화·효율
   1) 저장 기억의 2층 직렬화(값 키 + `-drop-v1` + `-drop-spill-v1`)를 한 봉투
      `{v:2, items, drops, spill}` 로 합쳤다 — 저장 한 번에 직렬화·setItem 1회.
      옛 두 키는 읽을 때 흡수해 지운다(마이그레이션).
   2) 뉴스 동기화 일정표의 6종 해석을 `NEWS_JOB_TABLE` 한 곳으로 모았다. */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

test("저장 경로는 봉투 하나 — setItem·직렬화가 한 곳이다", () => {
  const write = extractFn("writeEnvelope");
  assert.match(write, /localStorage\.setItem\(key/);
  assert.match(write, /v: MEMORY_VERSION/);
  /* 저장 기억들이 쓰는 키는 봉투 키 하나뿐이다(옛 표식 키는 읽기·정리만). */
  const block = app.slice(app.indexOf("function writeEnvelope"), app.indexOf("function persistedMemory"));
  assert.doesNotMatch(block, /localStorage\.setItem\(tombstone/);
  assert.doesNotMatch(block, /localStorage\.setItem\(key \+/);
});

test("한 번 저장하면 키 하나에 값·표식이 함께 남는다", () => {
  const now = { value: 1_800_000_000_000 };
  const ls = fakeStorage();
  const key = "jabis-office-task-cancel-v1";
  const api = makeMemoryApi(ls, now);
  api.merge(key, { 7: now.value - 1000 });
  api.merge(key, {}, ["9"]);
  const env = envelopeOf(ls, key);
  assert.equal(env.isEnvelope, true, "v2 봉투로 저장해야 합니다");
  assert.ok(env.items["7"] > 0);
  assert.ok(env.drops["9"] > 0);
  assert.deepEqual(ls.writes.filter(name => name !== key), [], "옛 표식 키에는 쓰지 않는다");
});

test("옛 두 키는 읽을 때 흡수되고 다음 저장에서 사라진다", () => {
  const now = { value: 1_800_000_000_000 };
  const key = "jabis-office-news-awaiting-v1";
  const ls = fakeStorage({
    [key]: JSON.stringify({ "1m": now.value - 60_000 }),
    [key + "-drop-v1"]: JSON.stringify({ "2m": now.value - 30_000 })
  });
  const api = makeMemoryApi(ls, now);
  const store = { "1m": now.value - 60_000, "2m": now.value - 40_000 };
  api.apply(key, store);
  assert.equal(store["2m"], undefined, "옛 표식이 부활을 막는다");
  assert.equal(ls.data[key + "-drop-v1"], undefined, "흡수한 옛 키는 지운다");
  assert.ok(envelopeOf(ls, key).drops["2m"] > 0);
});

test("뉴스 일정표는 6종을 표 하나로 해석한다", () => {
  const table = app.match(/var NEWS_JOB_TABLE = \{[\s\S]*?\n  \};/);
  assert.ok(table, "NEWS_JOB_TABLE 정의를 찾지 못했습니다");
  for (const kind of ["tasks", "request", "watch", "result", "tick", "retry"]) {
    assert.ok(table[0].includes(kind + ":"), `표에 ${kind} 가 없습니다`);
  }
  const run = extractFn("runNewsSync");
  assert.match(run, /newsJobSpec\(job\.kind\)/);
  assert.doesNotMatch(run, /job\.kind === "/, "종류 문자열 해석이 표 밖에 남아 있습니다");
  assert.match(extractFn("noteNewsPoll"), /newsJobsOf\("watch"\)/);
});
