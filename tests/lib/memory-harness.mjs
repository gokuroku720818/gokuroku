import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* 공용 메모리 하네스 (Round 42) — `persistedMemory` 주변을 테스트마다 손으로 추출하던 것을
   한 곳으로 모았다. 예전에는 round37~41 테스트가 각자 11~16개 함수 이름 목록을 들고
   `extractFn` 으로 잘라 붙였고, 저장 레이어에 함수 하나가 늘 때마다 다섯 파일을 같이 고쳐야 했다.

   여기서는 앱 원문에서 '저장 기억' 블록 전체를 한 번에 떠서 평가한다. 블록은
   `emptyEnvelope()` 부터 `persistedMemory()` 끝까지이며, 바깥 의존은 `taskIdKey` 하나뿐이다.
   테스트는 `makeMemoryApi(ls, now)` 로 탭 하나를 만들고, 같은 `ls` 로 여러 번 부르면
   서로 다른 탭이 된다(각 호출이 새 함수 스코프). */

export const appSource = await readFile(new URL("../../app.js", import.meta.url), "utf8");

export function extractFn(name, source = appSource) {
  const start = source.indexOf("function " + name + "(");
  assert.ok(start >= 0, `${name} 함수를 찾지 못했습니다`);
  const open = source.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`${name} 함수 본문이 닫히지 않았습니다`);
}

export function fakeStorage(initial = {}) {
  return {
    data: { ...initial },
    writes: [],
    getItem(key) { return Object.prototype.hasOwnProperty.call(this.data, key) ? this.data[key] : null; },
    setItem(key, value) { this.data[key] = String(value); this.writes.push(key); },
    removeItem(key) { delete this.data[key]; }
  };
}

export const taskIdKey = (value) => {
  const s = String(value == null ? "" : value).replace(/[\u200b-\u200d\ufeff]/g, "").trim();
  return /^[0-9]+$/.test(s) ? String(Number(s)) : s;
};

const BEGIN = "  var MEMORY_VERSION = 2;";
const END = "  var cancelRequested = {};";

export function memoryBlock(source = appSource) {
  const a = source.indexOf(BEGIN);
  const b = source.indexOf(END, a + 1);
  assert.ok(a >= 0 && b > a, "저장 기억 블록을 찾지 못했습니다");
  return source.slice(a, b);
}

/* 한 탭의 메모리 API. 같은 저장소(`ls`)로 다시 부르면 새 탭이 된다. */
export function makeMemoryApi(ls, now, opts = {}) {
  const body = [extractFn("taskIdKey"), memoryBlock()].join("\n");
  return new Function(
    "localStorage", "Date",
    body + "\nreturn { read: readPersisted, merge: mergePersisted, stamp: stampPastTombstones," +
      " apply: applyTombstones, tombstones: readTombstones, write: writeTombstones, memory: persistedMemory," +
      " readSpill: readTombstoneSpill };"
  )(
    ls,
    { now: () => now.value }
  );
}

/* 봉투에서 값·지운 표식을 꺼낸다 — 옛 두 키도 함께 본다(마이그레이션 전 저장본). */
export function envelopeOf(ls, key) {
  const raw = ls.getItem(key);
  const legacyDrops = ls.getItem(key + "-drop-v1");
  const legacySpill = ls.getItem(key + "-drop-spill-v1");
  let parsed = {};
  try { parsed = raw ? JSON.parse(raw) : {}; } catch { parsed = {}; }
  const isEnvelope = parsed && parsed.v === 2;
  const items = isEnvelope ? (parsed.items || {}) : (parsed || {});
  const drops = { ...(isEnvelope ? parsed.drops : {}), ...(legacyDrops ? JSON.parse(legacyDrops) : {}) };
  const spill = { ...(isEnvelope ? parsed.spill : {}), ...(legacySpill ? JSON.parse(legacySpill) : {}) };
  const tombs = { ...spill, ...drops };
  return { raw, isEnvelope, items, drops, spill, tombs };
}
