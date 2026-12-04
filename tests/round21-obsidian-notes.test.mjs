import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* Round 21 — 정확성·논리: 📚 옵시디언 검색방의 작업함 접수·참고 노트 칩.

   1. 답변의 `[[노트]]` 칩은 **실제 위키링크만** 뽑는다. 코드블록·인라인 코드 안의
      `[[...]]` 는 예시/코드이므로 칩이 되면 안 되고, 줄바꿈을 건너뛰어 문장을 삼키면 안 된다.
   2. 별칭(`[[노트|별칭]]`)·헤딩(`[[노트#제목]]`)·경로(`[[폴더/노트]]`)는 노트 이름만 남기고
      같은 노트가 반복되면 칩은 하나, 최대 6개.
   3. 방이 고정된 작업(relay·obsidian·news)은 호출부가 roomId 를 빠뜨려도 ceo 로 새지 않는다. */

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

function constOf(name) {
  const m = app.match(new RegExp(`var ${name} = ("[^"]*"|[^;\\n]+);`));
  assert.ok(m, `${name} 상수를 찾지 못했습니다`);
  return m[1].trim();
}

const consts = [
  `var RELAY_ROOM = ${constOf("RELAY_ROOM")};`,
  `var OBSIDIAN_ROOM = ${constOf("OBSIDIAN_ROOM")};`,
].join("\n");
const names = ["obsLinksFrom", "taskPostRoom"];
const api = new Function(
  consts + "\n" + names.map(extractFn).join("\n") +
    "\nreturn {" + names.map(n => `${n}: ${n}`).join(", ") + "};"
)();

/* ── 1. 위키링크 추출 ─────────────────────────────────────────────── */

test("별칭·헤딩·경로에서 노트 이름만 남기고 중복은 하나로 합친다", () => {
  const links = api.obsLinksFrom(
    "참고: [[광주 여행 코스]] [[주말 계획|주말]] [[광주 여행 코스]] [[노트#섹션]] [[폴더/노트]] [[폴더/노트|같은 노트]]"
  );
  assert.deepEqual(links.map(l => l.reference), ["[[광주 여행 코스]]", "[[주말 계획]]", "[[노트]]", "[[폴더/노트]]"]);
  assert.deepEqual(links.map(l => l.title), ["광주 여행 코스", "주말 계획", "노트", "폴더/노트"]);
});

test("칩은 최대 6개까지만 만든다", () => {
  const many = api.obsLinksFrom(Array.from({ length: 10 }, (_, i) => `[[노트 ${i}]]`).join(" "));
  assert.equal(many.length, 6);
});

test("코드블록·인라인 코드 안의 [[...]] 는 칩으로 만들지 않는다", () => {
  const text = [
    "실제 노트: [[진짜 노트]] 와 [[광주 코스#일정]]",
    "```md",
    "예시: [[코드 안 노트]] [[또 다른 예시]]",
    "```",
    "인라인 예시는 `[[인라인 노트]]` 입니다.",
    "~~~",
    "[[물결 코드 노트]]",
    "~~~",
  ].join("\n");
  assert.deepEqual(api.obsLinksFrom(text).map(l => l.reference), ["[[진짜 노트]]", "[[광주 코스]]"]);
});

test("닫히지 않은 코드펜스 뒤의 링크도 코드로 보고, 링크가 없으면 빈 배열", () => {
  assert.deepEqual(api.obsLinksFrom("```\n[[안 닫힌 펜스]]").map(l => l.reference), []);
  assert.deepEqual(api.obsLinksFrom("[[앞 노트]]\n```\n[[뒤 노트]]"), [{ title: "앞 노트", reference: "[[앞 노트]]" }]);
  assert.equal(api.obsLinksFrom("링크 없음").length, 0);
  assert.equal(api.obsLinksFrom("").length, 0);
  assert.equal(api.obsLinksFrom(null).length, 0);
});

test("줄바꿈을 건너뛰는 이름·괄호가 섞인 이름·120자 초과는 링크가 아니다", () => {
  assert.equal(api.obsLinksFrom("[[첫 줄\n둘째 줄]]").length, 0, "줄바꿈 이름은 노트가 아니다");
  assert.deepEqual(api.obsLinksFrom("[[[중첩]]]").map(l => l.title), ["중첩"], "대괄호가 이름에 섞이지 않는다");
  assert.equal(api.obsLinksFrom("[[" + "가".repeat(121) + "]]").length, 0, "120자 넘는 이름은 노트가 아니다");
  assert.equal(api.obsLinksFrom("[[" + "가".repeat(120) + "]]").length, 1);
  assert.equal(api.obsLinksFrom("[[  공백 노트  ]]")[0].title, "공백 노트");
});

/* ── 2. 작업함 방 고정 ───────────────────────────────────────────── */

test("방이 고정된 작업은 roomId 를 빠뜨려도 ceo 로 새지 않는다", () => {
  assert.equal(api.taskPostRoom("relay", "ceo"), "relay");
  assert.equal(api.taskPostRoom("obsidian", ""), "obsidian");
  assert.equal(api.taskPostRoom("obsidian", "ceo"), "obsidian");
  assert.equal(api.taskPostRoom("news", ""), "news-analysis");
  assert.equal(api.taskPostRoom("jarvis", "research"), "research");
  assert.equal(api.taskPostRoom("jarvis", ""), "ceo");
  assert.equal(api.taskPostRoom("uwon", undefined), "ceo");
});
