/* 상태 문자열 별칭표 — 화면(app.js `statusKeyOf`)과 워커(pickup_logic.py `status_key`)의 **단일 정본**.
 *
 * Round 37 까지 두 곳에 같은 표를 손으로 적어 두고, 워커 테스트가 `app.js` 를 정규식으로
 * 긁어 두 표가 같은지만 확인했다(워크스페이스에 app.js 사본이 없으면 그 대조도 건너뛰었다).
 * Round 38 에서 표는 이 파일 하나로 모으고, 화면·워커의 표는 `scripts/status-aliases-sync.mjs`
 * 가 이 파일에서 찍어 낸다. 두 파일의 표는 `@generated:status-aliases … @end:status-aliases`
 * 사이에만 있고, CI(`node --test`)가 `--check` 로 “정본과 같은가”를 확인하므로 한쪽만 고치면
 * 테스트가 실패한다 — 드리프트를 사람의 주의가 아니라 구조로 막는다.
 *
 * 별칭 키는 NFKC → 공백·폭 없는 문자·밑줄·점·가운뎃점·붙임표 제거 → 소문자로 접은 값이다
 * (화면 `statusKeyOf`, 워커 `status_key` 가 같은 규칙). 여기에 없는 값은 소문자 원문을 남긴다.
 */
export const STATUS_ALIAS_GROUPS = {
  running: ["running", "inprogress", "processing", "executing", "started", "working", "진행중", "진행", "실행중", "처리중", "작업중", "시작됨"],
  done: ["done", "completed", "complete", "finished", "success", "succeeded", "완료", "완료됨", "끝남", "성공"],
  failed: ["failed", "fail", "error", "실패", "실패함", "오류"],
  canceled: ["canceled", "cancelled", "취소", "취소됨"],
  pending: ["pending"]
};

/* 정규화 규칙 — 화면·워커가 같은 문자 제거 집합을 쓰는지 테스트가 대조한다. */
export const STATUS_KEY_STRIP = /[\s\u200b-\u200d\ufeff_.·-]+/g;

export const BEGIN_MARK = "@generated:status-aliases";
export const END_MARK = "@end:status-aliases";

const quote = (text) => JSON.stringify(text);

function rows(quoteKey, open, close, trailingComma, tupleComma) {
  return Object.keys(STATUS_ALIAS_GROUPS).map((canonical) => {
    const values = STATUS_ALIAS_GROUPS[canonical].map(quote).join(", ");
    const key = quoteKey ? quote(canonical) : canonical;
    /* 파이썬 튜플은 값이 하나면 쉼표가 있어야 튜플이다 — `("pending")` 은 문자열이다. */
    const inner = tupleComma && STATUS_ALIAS_GROUPS[canonical].length === 1 ? "," : "";
    return `  ${key}: ${open}${values}${inner}${close}${trailingComma ? "," : ""}`;
  });
}

/* 화면(app.js) 블록 — 앱의 다른 선언과 같은 깊이(`indent`, 기본 두 칸)로 찍는다. */
export function renderJsBlock(indent = "  ") {
  const lines = [
    `/* ${BEGIN_MARK} — 정본 scripts/status-aliases.mjs (scripts/status-aliases-sync.mjs 로 갱신) */`,
    "var STATUS_ALIAS_GROUPS = {",
    ...rows(false, "[", "]", true, false),
    "};",
    `/* ${END_MARK} */`
  ];
  return lines.map((line) => (line ? indent + line : line)).join("\n") + "\n";
}

/* 워커(pickup_logic.py) 블록 — 같은 표를 튜플로 찍는다(모듈 최상위라 들여쓰기 없음). */
export function renderPyBlock() {
  return [
    `# ${BEGIN_MARK} — 정본 gokuroku scripts/status-aliases.mjs (scripts/status-aliases-sync.mjs 로 갱신)`,
    "STATUS_ALIAS_GROUPS: Dict[str, Tuple[str, ...]] = {",
    ...rows(true, "(", ")", true, true),
    "}",
    `# ${END_MARK}`
  ].join("\n") + "\n";
}

/* 블록 경계를 찾는다 — 표식이 없거나 짝이 안 맞으면 null(테스트가 그 자체를 실패로 본다).
   경계는 표식 줄의 처음과 끝(줄 끝 개행 앞)이다 — 표식이 주석 한가운데 있어도 줄째로 다룬다. */
export function findBlock(source, begin = BEGIN_MARK, end = END_MARK) {
  const mark = source.indexOf(begin);
  const stopMark = source.indexOf(end, mark + begin.length);
  if (mark < 0 || stopMark < 0) return null;
  const start = source.lastIndexOf("\n", mark) + 1;
  const stop = source.indexOf("\n", stopMark);
  return { start, stop: stop < 0 ? source.length : stop };
}

/* 정본과 파일의 블록이 같은가 — 줄 앞뒤 공백만 무시하고 글자 그대로 비교한다. */
export function blockMatches(source, rendered, begin = BEGIN_MARK, end = END_MARK) {
  const at = findBlock(source, begin, end);
  if (!at) return false;
  const lines = (text) => text.split("\n")
    .filter((line) => !line.includes(begin) && !line.includes(end))
    .map((line) => line.trim()).filter(Boolean);
  return lines(source.slice(at.start, at.stop)).join("\n") === lines(rendered).join("\n");
}

/* 파일의 블록을 정본으로 바꾼다 — 표식 줄에서 다음 표식 줄까지만 건드린다(주변 코드·주석은 그대로). */
export function replaceBlock(source, rendered, begin = BEGIN_MARK, end = END_MARK) {
  const at = findBlock(source, begin, end);
  if (!at) throw new Error(`표식(${begin} … ${end})을 찾지 못했습니다`);
  return source.slice(0, at.start) + rendered + source.slice(at.stop + 1);
}
