import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* Round 4 레드팀 — XSS·DOM/URL 주입 회귀.

   카톡 방 이름·메시지·발신자, AI 답장 초안 칩, 할 일 카드, 작업함 시트 셀은 모두
   서버(카톡·구글 시트·LLM)에서 온 값이다. 이 값이 innerHTML 문자열이나 href 속성으로
   들어갈 때 실행 코드가 되면 안 된다.

   이 파일이 고정하는 계약
   1. `esc()` 는 태그·따옴표를 모두 엔티티로 바꾼다.
   2. `safeUrl()` 은 http(s) 외 스킴(javascript:·data:·vbscript:)을 막고,
      공백·제어문자로 쪼갠 우회(`java\tscript:`)도 막는다.
   3. 앱의 모든 데이터 href 는 `safeUrl` 을 거친다.
   4. 마크다운 변환기는 원문 HTML 을 먼저 이스케이프한다.
   5. 카톡·작업함·초안·할 일 렌더러는 데이터 값을 `esc()` 로만 넣는다. */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

function extractFn(name) {
  const start = app.indexOf("function " + name + "(");
  assert.ok(start >= 0, `${name} 함수를 찾지 못했습니다`);
  let depth = 0;
  const open = app.indexOf("{", start);
  for (let i = open; i < app.length; i++) {
    if (app[i] === "{") depth++;
    else if (app[i] === "}") {
      depth--;
      if (depth === 0) return app.slice(start, i + 1);
    }
  }
  throw new Error(`${name} 함수 본문이 닫히지 않았습니다`);
}

const api = new Function(
  extractFn("esc") + "\n" + extractFn("safeUrl") + "\n" + extractFn("mdInline") + "\n" +
  extractFn("mdToHTML") + "\nreturn { esc: esc, safeUrl: safeUrl, mdToHTML: mdToHTML };"
)();

const PAYLOADS = [
  '<img src=x onerror=alert(1)>',
  '<script>alert(1)</script>',
  '"><svg onload=alert(1)>',
  "' onmouseover='alert(1)",
  "<iframe srcdoc='<script>alert(1)</script>'>",
];

test("esc() 는 태그·따옴표를 모두 엔티티로 바꾼다", () => {
  for (const payload of PAYLOADS) {
    const out = api.esc(payload);
    assert.ok(!out.includes("<"), `'<' 가 남았습니다: ${out}`);
    assert.ok(!out.includes(">"), `'>' 가 남았습니다: ${out}`);
    assert.ok(!/["']/.test(out), `따옴표가 남아 속성을 빠져나갈 수 있습니다: ${out}`);
  }
  assert.equal(api.esc('<img src=x onerror=alert(1)>'), "&lt;img src=x onerror=alert(1)&gt;");
  assert.equal(api.esc(null), "");
  assert.equal(api.esc(undefined), "");
});

test("esc() 는 이미 엔티티인 & 도 두 번 인코딩해 원문대로 보여 준다", () => {
  assert.equal(api.esc("&lt;script&gt;"), "&amp;lt;script&amp;gt;");
  assert.equal(api.esc("a & b"), "a &amp; b");
});

test("safeUrl() 은 http(s) 만 통과시킨다", () => {
  assert.equal(api.safeUrl("https://github.com/gokuroku720818/gokuroku"), "https://github.com/gokuroku720818/gokuroku");
  assert.equal(api.safeUrl("HTTP://example.com/a?b=1&c=2"), "HTTP://example.com/a?b=1&c=2");
  assert.equal(api.safeUrl("  https://example.com/x  "), "https://example.com/x");
});

test("safeUrl() 은 javascript:·data:·vbscript: 를 막는다", () => {
  for (const bad of [
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    " javaScript:alert(1)",
    "java\tscript:alert(1)",
    "java\nscript:alert(1)",
    "java\u0000script:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "//evil.example.com/path",
    "/relative/path",
    "file:///etc/passwd",
    "",
    null,
    undefined,
  ]) {
    assert.equal(api.safeUrl(bad, "#"), bad == null || String(bad).trim() === "" ? "#" : "#",
      `차단되지 않았습니다: ${JSON.stringify(bad)}`);
  }
});

test("safeUrl() 이 막은 링크는 대체 값으로 떨어진다", () => {
  assert.equal(api.safeUrl("javascript:alert(1)"), "");
  assert.equal(api.safeUrl("javascript:alert(1)", "#"), "#");
  assert.equal(api.safeUrl("https://ok.example.com", "#"), "https://ok.example.com");
});

test("mdToHTML() 은 원문 HTML 을 실행 코드로 만들지 않는다", () => {
  for (const payload of PAYLOADS) {
    const html = api.mdToHTML(payload);
    assert.ok(!/<img|<svg|<iframe|<script/i.test(html), `태그가 살아남았습니다: ${html}`);
    assert.ok(/&lt;|&amp;|&quot;|&#39;/.test(html), "이스케이프 흔적이 없습니다");
  }
  const table = api.mdToHTML("| 항목 | 값 |\n|---|---|\n| <img src=x onerror=alert(1)> | <script>x</script> |");
  assert.ok(!/<img|<script/i.test(table));
  assert.ok(table.includes("&lt;img"));
});

test("mdToHTML() 은 정상 서식은 그대로 살린다", () => {
  const html = api.mdToHTML("# 제목\n\n- 하나\n- 둘\n\n**굵게** 와 `코드`");
  assert.match(html, /<h3>제목<\/h3>/);
  assert.match(html, /<li>하나<\/li>/);
  assert.match(html, /<strong>굵게<\/strong>/);
  assert.match(html, /<code>코드<\/code>/);
});

test("앱의 모든 데이터 href 는 safeUrl 을 거친다", () => {
  const hrefAssignments = app.match(/href="' \+ [^+]+ \+ '"/g) || [];
  for (const line of hrefAssignments) {
    assert.match(line, /safeUrl\(/, `safeUrl 없는 href 가 있습니다: ${line}`);
  }
  assert.doesNotMatch(app, /href="' \+ esc\(t\.obsidianUrl/, "obsidianUrl 은 safeUrl 을 거쳐야 합니다");
  assert.doesNotMatch(app, /\.href = rec\.url;/, "저장 결과 URL 도 safeUrl 을 거쳐야 합니다");
  assert.doesNotMatch(app, /\.href = x\.url;/, "뉴스 URL 도 safeUrl 을 거쳐야 합니다");
  assert.match(app, /a\.href = safeUrl\(rec\.url/, "옵시디언 저장 링크");
  assert.match(app, /data-obs-copy="' \+ esc\(/, "위키링크 칩 속성도 이스케이프");
});

test("카톡 방·발신자·메시지는 esc() 로만 innerHTML 에 들어간다", () => {
  /* 방 목록: room 이름·마지막 메시지 */
  assert.match(app, /data-kt-room="' \+ esc\(r\.room\) \+ '"/);
  assert.match(app, /<strong>' \+ esc\(r\.room\) \+ "<\/strong><em>" \+ esc\(r\.text \|\| "대화 없음"\)/);
  /* 대화 말풍선: 발신자·본문·오류 문구 */
  assert.match(app, /<span class="kt-who">' \+ esc\(it\.sender\)/);
  assert.match(app, /<div class="kt-bubble">' \+ esc\(it\.text\)/);
  assert.match(app, /\(it\.error \? ' title="' \+ esc\(it\.error\)/);
  assert.doesNotMatch(app, /kt-bubble">' \+ it\.text/, "메시지 본문을 그대로 넣으면 XSS");
  assert.doesNotMatch(app, /kt-who">' \+ it\.sender/, "발신자를 그대로 넣으면 XSS");
});

test("답장 초안 칩·할 일 카드는 라벨과 본문을 모두 이스케이프한다", () => {
  assert.match(app, /data-kt-reply="' \+ i \+ '"><b>' \+ esc\(r\.label\) \+ "<\/b><span>" \+ esc\(r\.text\)/);
  assert.match(app, /<strong>' \+ esc\(t\.title\) \+ "<\/strong><span>" \+ esc\(t\.task\)/);
  assert.doesNotMatch(app, /<b>' \+ r\.label/, "초안 라벨을 그대로 넣으면 XSS");
  assert.doesNotMatch(app, /<strong>' \+ t\.title/, "할 일 제목을 그대로 넣으면 XSS");
});

test("작업함 시트 셀(제목·답변·결과·방·상태)은 이스케이프된다", () => {
  assert.match(app, /esc\(taskTitle\(t\)\)/);
  assert.match(app, /esc\(roomName\(t\.Room\)\)/);
  assert.match(app, /esc\(statusLabel\(t\.Status\)\)/);
  assert.match(app, /esc\(preview\.length > 160 \? preview\.slice\(0, 160\) \+ "…" : preview\)/);
  assert.match(app, /'<p class="gc-tc-title">' \+ esc\(taskTitle\(t\)\)/);
  assert.doesNotMatch(app, /<p class="gc-tc-title">' \+ taskTitle\(t\)/, "시트 제목을 그대로 넣으면 XSS");
});

test("AI 답장·요약 본문은 mdToHTML 로만 렌더링한다", () => {
  assert.match(app, /<div>' \+ mdToHTML\(s\.text\) \+ "<\/div><\/article>"/);
  assert.match(app, /brainBodyHTML\(r\.text \|\| ""\)/);
  assert.doesNotMatch(app, /innerHTML = r\.text/, "LLM 답장을 innerHTML 에 직접 넣으면 XSS");
  assert.doesNotMatch(app, /innerHTML = s\.text/, "요약 본문을 innerHTML 에 직접 넣으면 XSS");
});

test("사용자 입력을 textContent 로만 넣는 곳도 유지된다", () => {
  assert.match(app, /document\.getElementById\("tm-title"\)\.textContent/);
  assert.match(app, /document\.getElementById\("tm-reply"\)\.textContent/);
  assert.match(app, /document\.getElementById\("tm-result"\)\.textContent/);
});
