import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  scanHtmlSinks, TEXT_HELPERS, CONST_TABLES, CONST_TEXT, NUMERIC_NAMES,
  CSS_URL_PROPS, CSS_URL_PROP_NAMES, DOM_WRITE_RULES, CSS_CUSTOM_PROP_RE, DIMENSION_UNIT,
  normalizeCssText, isDangerousCss,
} from "./lib/html-sink-scan.mjs";

/* Round 5 — XSS·DOM 주입 전수 검사.

   카톡 방 이름·메시지·발신자, AI 답장 초안 칩, 할 일 카드, 작업함 시트 셀, 브레인 대화,
   옵시디언 노트, 대시보드 수치까지 모두 서버(카톡·구글 시트·LLM)에서 온 값이다.
   이 값이 innerHTML 문자열이나 href 속성으로 그대로 들어가면 실행 코드가 된다.

   이 파일이 고정하는 계약
   1. `esc()` 는 태그·따옴표를 모두 엔티티로 바꾼다.
   2. `safeUrl()` 은 http(s) 외 스킴(javascript:·data:·vbscript:)과 공백·제어문자 우회를 막는다.
   3. 앱의 모든 데이터 href 는 `safeUrl` 을 거친다.
   4. 마크다운 변환기는 원문 HTML 을 먼저 이스케이프한다.
   5. 앱의 HTML 대입 지점은 `setHTML()` 하나뿐이고(파일 전체에서 innerHTML 대입 1곳),
      `outerHTML`·`insertAdjacentHTML`·`document.write` 는 쓰지 않는다.
   6. **전수 검사**: `setHTML()` 의 두 번째 인자와, 이름이 *HTML 인 모든 빌더 본문의
      `return`·`+=`·`.push()` 식을 토큰 단위로 훑어, 문자열에 이어 붙는 값이
      리터럴·esc/safeUrl/mdToHTML 계열·등록된 빌더·화이트리스트(반복 인덱스, 고정 문구 상수,
      고정 문구 헬퍼) 밖이면 실패한다. 새 렌더 지점이 생겨도 자동으로 검사 대상이 된다.
   7. 화이트리스트는 리터럴 상수 표와 고정 문구 함수뿐이다 — 데이터를 담는 표는 올릴 수 없다.
   8. **DOM 속성·스타일 전수 검사**: `setAttribute(이름, 값)`, `x.href|src = 값`, `x.style.cssText = 값`도
      같은 검사기의 규칙표(`DOM_WRITE_RULES`)를 지난다. URL 속성은 `safeUrl()`을 거친 값(또는 안전한
      리터럴·브라우저가 만든 blob URL)만, `style.cssText`는 리터럴·숫자만, `on*` 이벤트 핸들러 속성은
      아예 값을 넣지 않는다.
   9. **CSS 커스텀 프로퍼티(Round 8)**: `style.setProperty("--이름", 값)`의 값도 css 검사를 지난다.
      `--이름`은 `background: var(--이름)`으로 쓰이면 `url()`을 실을 수 있어서, 리터럴(위험 CSS 제외)·
      `var()`·`safeUrl()` 조합·숫자 강제 변환 치수식(`Math.round(h) + "px"`)만 통과한다.
   10. **금지 싱크(Round 8)**: `outerHTML` 대입, `insertAdjacentHTML()`, `document.write|writeln()`, `eval()`,
      `new Function()`, 그리고 `setHTML()` 밖의 `innerHTML` 대입은 검사기가 위반으로 잡는다. */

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
    assert.ok(!/[\"']/.test(out), `따옴표가 남아 속성을 빠져나갈 수 있습니다: ${out}`);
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
    assert.equal(api.safeUrl(bad, "#"), "#", `차단되지 않았습니다: ${JSON.stringify(bad)}`);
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

/* ---------- 5. HTML 대입 단일 통로 ---------- */

test("innerHTML 대입은 setHTML() 안 한 곳뿐이고, 다른 DOM 주입 API 는 쓰지 않는다", () => {
  const sinks = app.match(/\.innerHTML\s*=/g) || [];
  assert.equal(sinks.length, 1, `innerHTML 대입이 ${sinks.length}곳입니다 — 모두 setHTML() 로 보내야 합니다`);

  const body = extractFn("setHTML");
  assert.match(body, /el\.innerHTML = markup == null \? "" : String\(markup\)/,
    "setHTML 은 null/undefined 를 빈 화면으로 만들고 나머지는 문자열로 바꿔 넣어야 합니다");
  const inside = body.match(/\.innerHTML\s*=/g) || [];
  assert.equal(inside.length, 1, "innerHTML 대입은 setHTML 본문 안에 있어야 합니다");

  for (const banned of [/\.outerHTML\s*=/, /insertAdjacentHTML\s*\(/, /document\.write\s*\(/]) {
    assert.doesNotMatch(app, banned, `금지된 DOM 주입 API: ${banned}`);
  }
});

test("setHTML() 은 null 요소·null 마크업에서도 터지지 않는다", () => {
  const setHTML = new Function(extractFn("setHTML") + "\nreturn setHTML;")();
  assert.equal(setHTML(null, "<b>x</b>"), null, "없는 요소는 조용히 넘어간다");
  assert.equal(setHTML(undefined, "<b>x</b>"), null);

  const el = { innerHTML: "<i>이전</i>" };
  setHTML(el, null);
  assert.equal(el.innerHTML, "", "null 마크업은 빈 화면");
  setHTML(el, undefined);
  assert.equal(el.innerHTML, "");
  setHTML(el, 0);
  assert.equal(el.innerHTML, "0", "숫자도 문자열로 들어간다");
  setHTML(el, "<b>본문</b>");
  assert.equal(el.innerHTML, "<b>본문</b>");
  assert.equal(setHTML(el, "<b>본문</b>"), el, "요소를 그대로 돌려준다");
});

/* ---------- 6. app.js 전체 전수 검사 ---------- */

test("모든 setHTML 인자와 *HTML 빌더가 escaping 없이 값을 붙이지 않는다 (전수 검사)", () => {
  const result = scanHtmlSinks(app);

  assert.ok(result.setHtmlCalls >= 40, `HTML 대입 지점이 ${result.setHtmlCalls}곳뿐입니다 — 검사기가 파일을 잘못 읽었을 수 있습니다`);
  assert.ok(result.builders.length >= 30, `검사한 *HTML 빌더가 ${result.builders.length}개뿐입니다`);

  const lines = result.violations.map(v => `- [${v.where}] ${v.message}\n    ${v.expr}`);
  assert.equal(result.violations.length, 0,
    "escaping 없이 값이 HTML 로 들어가는 지점이 있습니다. esc()/safeUrl() 로 감싸거나,\n" +
    "고정 문구라면 tests/lib/html-sink-scan.mjs 의 화이트리스트에 근거와 함께 올리세요.\n\n" +
    lines.join("\n"));
});

/* ---------- 8. DOM 속성·스타일 주입 ---------- */

test("앱의 속성·스타일 쓰기도 전부 규칙을 지난다 (전수 검사)", () => {
  const result = scanHtmlSinks(app);
  assert.ok(result.domWrites.attribute >= 25, `setAttribute 검사 지점이 ${result.domWrites.attribute}곳뿐입니다`);
  assert.ok(result.domWrites.property >= 2, `속성 프로퍼티 쓰기 검사 지점이 ${result.domWrites.property}곳뿐입니다`);
  const lines = result.violations.map(v => `- [${v.where}] ${v.message}\n    ${v.expr}`);
  assert.equal(result.violations.length, 0, "속성·스타일로 값이 그대로 들어가는 지점이 있습니다.\n\n" + lines.join("\n"));
});

test("검사기는 URL·핸들러·cssText 주입을 실제로 잡아낸다", () => {
  const cases = [
    ["href 에 원본 값", 'function f(el, u) { el.setAttribute("href", u); }', 1],
    ["src 에 원본 값", 'function f(img, u) { img.src = u; }', 1],
    ["cssText 에 원본 값", 'function f(el, u) { el.style.cssText = u; }', 1],
    ["onclick 핸들러", 'function f(el, u) { el.setAttribute("onclick", u); }', 1],
    ["동적 속성 이름", 'function f(el, k, u) { el.setAttribute(k, u); }', 1],
    ["javascript: 리터럴", 'function f(el) { el.setAttribute("href", "javascript:alert(1)"); }', 1],
    ["data:text/html 리터럴", 'function f(el) { el.setAttribute("src", "data:text/html,<script>alert(1)</script>"); }', 1],
    ["CSS url() 리터럴", 'function f(el) { el.style.cssText = "background: url(javascript:alert(1))"; }', 1],
    ["srcdoc", 'function f(fr, u) { fr.setAttribute("srcdoc", u); }', 1],
    /* Round 7 — 네임스페이스 속성·이미지 스타일도 같은 규칙을 지난다 */
    ["setAttributeNS xlink:href 에 원본 값", 'function f(el, u) { el.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", u); }', 1],
    ["setAttributeNS onclick", 'function f(el, u) { el.setAttributeNS(null, "onclick", u); }', 1],
    ["setAttributeNS 동적 이름", 'function f(el, k, u) { el.setAttributeNS(null, k, u); }', 1],
    ["setAttributeNS 안전한 href", 'function f(el, u) { el.setAttributeNS(null, "href", safeUrl(u)); }', 0],
    ["style.backgroundImage 에 원본 값", 'function f(el, u) { el.style.backgroundImage = u; }', 1],
    ["style.background 에 원본 값", 'function f(el, u) { el.style.background = u; }', 1],
    ["style.backgroundImage 의 javascript: url", 'function f(el) { el.style.backgroundImage = "url(javascript:alert(1))"; }', 1],
    ["style.backgroundImage 의 safeUrl 조합", 'function f(el, u) { el.style.backgroundImage = "url(" + safeUrl(u) + ")"; }', 0],
    ["style.setProperty(background-image) 원본 값", 'function f(el, u) { el.style.setProperty("background-image", u); }', 1],
    ["style.setProperty(background) url() 리터럴", 'function f(el) { el.style.setProperty("background", "url(https://e.example/x.png)"); }', 1],
    ["style.setProperty 동적 이름", 'function f(el, k, u) { el.style.setProperty(k, u); }', 1],
    ["style.setProperty(--cmd-h) 계산값", 'function f(el) { el.style.setProperty("--cmd-h", Math.round(el.y) + "px"); }', 0],
    ["style.setProperty(color) 원본 값", 'function f(el, u) { el.style.setProperty("color", u); }', 0],
    ["safeUrl 을 거친 href", 'function f(el, u) { el.setAttribute("href", safeUrl(u)); }', 0],
    ["고정 링크 리터럴", 'function f(el) { el.setAttribute("href", "#"); }', 0],
    ["aria 속성", 'function f(el, u) { el.setAttribute("aria-label", u); }', 0],
    ["dataset 은 속성이 아니다", 'function f(box, u) { box.dataset.src = u; }', 0],
    ["고정 스타일 리터럴", 'function f(el) { el.style.cssText = "color: red"; }', 0],
    ["브라우저가 만든 blob URL", 'function f(a, blob) { var url = URL.createObjectURL(blob); a.href = url; }', 0],
  ];
  for (const [label, src, expected] of cases) {
    const result = scanHtmlSinks(src);
    assert.equal(result.violations.length, expected,
      `${label}: 위반 ${result.violations.length}건 (기대 ${expected}) — ${result.violations.map(v => v.message).join(" / ")}`);
  }
});

test("Round 7 — 네임스페이스 속성·이미지 스타일 규칙표가 앱 전체에 적용된다", () => {
  /* 앱은 아직 이 API 를 쓰지 않는다. 쓰게 되면 위 전수 검사가 자동으로 잡는다. */
  assert.doesNotMatch(app, /setAttributeNS\s*\(/, "setAttributeNS 를 쓰면 규칙표 검사를 통과해야 합니다");
  /* 규칙표가 이미지 계열 스타일마다 css 검사를 두는지 직접 확인한다. */
  for (const prop of CSS_URL_PROPS) {
    const rule = DOM_WRITE_RULES.property.find(r => r.test(prop, "style"));
    assert.ok(rule, `.style.${prop} 쓰기가 규칙표에 없습니다`);
    assert.equal(rule.mode, "css", `.style.${prop} 는 css 모드로 검사해야 합니다`);
  }
  /* dataset·classList 는 값이 아니라 기술자라 검사 대상이 아니다(SAFE_OWNERS). */
  assert.equal(scanHtmlSinks('function f(box, u) { box.dataset.backgroundImage = u; }').violations.length, 0);
  const raw = scanHtmlSinks("function f(el, u) { el.style.backgroundImage = u; }");
  assert.equal(raw.violations.length, 1, "style.backgroundImage 의 원본 대입을 잡지 못했습니다");
  /* setProperty 는 리터럴 이름 + URL 을 싣지 않는 스타일만 쓴다(--cmd-h, --chrome-h). */
  const props = [...app.matchAll(/\.style\.setProperty\(\s*["']([^"']+)["']/g)].map(m => m[1]);
  assert.ok(props.length >= 2, `style.setProperty 호출이 ${props.length}곳뿐입니다`);
  for (const name of props) {
    assert.ok(!CSS_URL_PROP_NAMES.includes(name.toLowerCase()), `URL 을 실을 수 있는 스타일을 setProperty 로 넣습니다: ${name}`);
  }
  assert.ok(CSS_URL_PROP_NAMES.includes("background-image") && CSS_URL_PROP_NAMES.includes("background"));
  /* 새 이름을 규칙표에만 넣고 setProperty 표에 빠뜨리면 여기서 걸린다. */
  assert.equal(CSS_URL_PROPS.map(n => n.replace(/[A-Z]/g, c => "-" + c.toLowerCase())).sort().join(","),
    CSS_URL_PROP_NAMES.slice().sort().join(","), "style 프로퍼티 표와 setProperty 이름 표가 어긋났습니다");
});

test("Round 8 — CSS 커스텀 프로퍼티 값도 css 검사를 지난다", () => {
  /* app.js 의 유일한 setProperty 두 곳은 `Math.round(…) + "px"` 치수식이다. */
  const props = [...app.matchAll(/\.style\.setProperty\(\s*["']([^"']+)["']/g)].map(m => m[1]);
  assert.ok(props.some(name => CSS_CUSTOM_PROP_RE.test(name)), "커스텀 프로퍼티 설정 지점이 없습니다");

  const cases = [
    ["원본 값", 'function f(el, u) { el.style.setProperty("--x", u); }', 1],
    ["url() 리터럴", 'function f(el) { el.style.setProperty("--x", "url(javascript:alert(1))"); }', 1],
    ["expression() 리터럴", 'function f(el) { el.style.setProperty("--x", "expression(alert(1))"); }', 1],
    ["@import 리터럴", 'function f(el) { el.style.setProperty("--x", "@import url(https://evil.example/x.css)"); }', 1],
    ["safeUrl 로 만든 url()", 'function f(el, u) { el.style.setProperty("--x", "url(" + safeUrl(u) + ")"); }', 0],
    ["위험 조각과 safeUrl 의 조합", 'function f(el, u) { el.style.setProperty("--x", "url(javascript:alert(1));z:" + safeUrl(u)); }', 1],
    ["Math.round 치수식", 'function f(el, h) { el.style.setProperty("--x", Math.round(h) + "px"); }', 0],
    ["Math.max 두 치수", 'function f(el, w, h) { el.style.setProperty("--x", Math.round(w) + "px " + Math.round(h) + "px"); }', 0],
    ["Number 치수식", 'function f(el, h) { el.style.setProperty("--x", Number(h) + "px"); }', 0],
    ["숫자 리터럴", 'function f(el) { el.style.setProperty("--x", 12); }', 0],
    ["단위 리터럴", 'function f(el) { el.style.setProperty("--x", "1.5rem"); }', 0],
    ["다른 변수 참조", 'function f(el) { el.style.setProperty("--x", "var(--cmd-h)"); }', 0],
    ["동적 템플릿", 'function f(el, h) { el.style.setProperty("--x", `${h}px`); }', 1],
    ["단위만 덧붙이기", 'function f(el, u) { el.style.setProperty("--x", u + "px"); }', 1],
    ["단위 뒤에 원본 값", 'function f(el, u) { el.style.setProperty("--x", "1px " + u); }', 1],
    ["숫자 변환 함수가 아닌 호출", 'function f(el, u) { el.style.setProperty("--x", u.trim()); }', 1],
    ["동적 이름은 여전히 잡음", 'function f(el, k, u) { el.style.setProperty(k, u); }', 1],
  ];
  for (const [label, src, expected] of cases) {
    const result = scanHtmlSinks(src);
    assert.equal(result.violations.length, expected,
      `${label}: 위반 ${result.violations.length}건 (기대 ${expected}) — ${result.violations.map(v => v.message).join(" / ")}`);
  }

  /* 치수식 판정은 단위 문자열만 허용한다 — `url(` 이 섞이면 치수식이 아니다. */
  assert.ok(DIMENSION_UNIT.test("px"));
  assert.ok(DIMENSION_UNIT.test(" px  rem "));
  assert.ok(!DIMENSION_UNIT.test("url(x)"));
  assert.ok(!DIMENSION_UNIT.test(";background:url(x)"));
  /* 치수식도 단위 뒤에 문자열을 붙이면 통과하지 않는다. */
  assert.equal(scanHtmlSinks('function f(el, h, u) { el.style.setProperty("--x", Math.round(h) + "px " + u); }').violations.length, 1);
});

test("Round 8 — 우회 싱크(outerHTML·insertAdjacentHTML·document.write·eval·new Function)를 잡는다", () => {
  /* 앱은 이 통로를 하나도 쓰지 않는다 — 쓰면 단일 통로(setHTML) 검사가 우회된다. */
  const result = scanHtmlSinks(app);
  assert.equal(result.domWrites.banned, 0,
    "금지 싱크를 쓰는 지점이 있습니다: " + result.violations.map(v => v.where).join(", "));
  for (const banned of [/\.outerHTML\s*=/, /insertAdjacentHTML\s*\(/, /document\.write(?:ln)?\s*\(/,
    /(^|[^.\w$])eval\s*\(/, /new\s+Function\s*\(/]) {
    assert.doesNotMatch(app, banned, `금지된 우회 싱크: ${banned}`);
  }

  const cases = [
    ["outerHTML 대입", 'function f(el, u) { el.outerHTML = u; }'],
    ["outerHTML 고정 마크업", 'function f(el) { el.outerHTML = "<b>x</b>"; }'],
    ["insertAdjacentHTML", 'function f(el, u) { el.insertAdjacentHTML("beforeend", u); }'],
    ["document.write", 'function f(u) { document.write(u); }'],
    ["document.writeln", 'function f() { document.writeln("<b>x</b>"); }'],
    ["eval", 'function f(u) { eval(u); }'],
    ["new Function", 'function f(u) { var g = new Function(u); }'],
    ["setHTML 밖 innerHTML", 'function f(el, u) { el.innerHTML = u; }'],
  ];
  for (const [label, src] of cases) {
    const r = scanHtmlSinks(src);
    assert.ok(r.violations.length >= 1, `${label} 을(를) 잡지 못했습니다`);
    assert.ok(r.domWrites.banned >= 1, `${label} 이 금지 싱크로 세어지지 않았습니다`);
  }

  /* setHTML 본문의 innerHTML 대입은 단일 통로라 허용한다. */
  const setHtmlFn = extractFn("setHTML");
  const wrapped = "var document = { write: function () {} };\n" + setHtmlFn;
  const ok = scanHtmlSinks(wrapped);
  assert.equal(ok.domWrites.banned, 0, "setHTML 본문의 innerHTML 대입을 금지 싱크로 오판했습니다");

  /* setter 이름을 부르는 다른 객체 메서드(document.writer 등)나 변수 이름은 오판하지 않는다. */
  assert.equal(scanHtmlSinks('function f(x) { x.write(1); }').domWrites.banned, 0);
  assert.equal(scanHtmlSinks('function f(s) { var evaluated = 1; return evaluated + s; }').violations.length, 0);
});

test("실제 앱의 URL 쓰기는 safeUrl·blob URL 로만 이루어진다", () => {
  assert.match(app, /a\.href\s*=\s*safeUrl\(rec\.url, "#"\)/);
  assert.match(app, /a\.href\s*=\s*safeUrl\(x\.url\)/);
  assert.match(app, /var url = URL\.createObjectURL\(blob\)[\s\S]{0,160}?a\.href = url;/);
  assert.doesNotMatch(app, /\.(href|src)\s*=\s*(rec\.url|s\.url|x\.url|draft\.url|t\.url)/,
    "서버·LLM 에서 온 URL 은 safeUrl 을 거쳐야 합니다");
});

/* ---------- 7. 화이트리스트 위생 ---------- */

test("화이트리스트의 상수 표는 리터럴로만 정의되어 있다", () => {
  for (const name of [...CONST_TABLES, ...CONST_TEXT]) {
    const at = app.indexOf(`var ${name} =`);
    assert.ok(at >= 0, `${name} 정의를 찾지 못했습니다`);
    let depth = 0, end = at;
    for (let i = app.indexOf("=", at) + 1; i < app.length; i++) {
      const c = app[i];
      if (c === "{" || c === "[") depth++;
      else if (c === "}" || c === "]") { depth--; if (depth === 0) { end = i + 1; break; } }
      else if (c === ";" && depth === 0) { end = i; break; }
    }
    const def = app.slice(at, end).replace(/\s+/g, " ");
    /* 함수 호출·연결(+)·외부 값 참조 없이 문자열/숫자 리터럴만 있어야 한다 */
    const stripped = def.replace(/(["'])(?:\\.|(?!\1)[^\\])*\1/g, '""');
    assert.doesNotMatch(stripped, /\(/, `${name} 에 함수 호출이 있습니다: ${def.slice(0, 120)}`);
    assert.doesNotMatch(stripped, /\+/, `${name} 에 값 연결(+)이 있습니다: ${def.slice(0, 120)}`);
  }
});

test("고정 문구 헬퍼는 app.js 에 실제로 있고, 데이터를 HTML 로 붙이지 않는다", () => {
  for (const name of TEXT_HELPERS) {
    assert.ok(app.includes(`function ${name}(`), `화이트리스트 헬퍼 ${name} 이(가) 없습니다`);
  }
  /* 반복 인덱스는 루프 변수 이름만 허용한다 */
  for (const name of NUMERIC_NAMES) {
    assert.ok(/^(i|j|k|n)$/.test(name), `반복 인덱스가 아닌 이름이 숫자 화이트리스트에 있습니다: ${name}`);
  }
});

test("앱의 모든 데이터 href 는 safeUrl 을 거친다", () => {
  const hrefAssignments = app.match(/href="' \+ [^+]+\+ '"/g) || [];
  for (const line of hrefAssignments) {
    assert.match(line, /safeUrl\(/, `safeUrl 없는 href 가 있습니다: ${line}`);
  }
  assert.match(app, /a\.href = safeUrl\(rec\.url/, "옵시디언 저장 링크");
  assert.doesNotMatch(app, /\.href = rec\.url;/, "저장 결과 URL 도 safeUrl 을 거쳐야 합니다");
  assert.doesNotMatch(app, /\.href = x\.url;/, "뉴스 URL 도 safeUrl 을 거쳐야 합니다");
});

test("AI 답장·요약 본문은 mdToHTML/brainBodyHTML 로만 렌더링한다", () => {
  assert.match(app, /<div>' \+ mdToHTML\(s\.text\) \+ "<\/div><\/article>"/);
  assert.match(app, /brainBodyHTML\(t\.reply\.text \|\| ""\)/, "옵시디언 검색 답변" );
  assert.doesNotMatch(app, /setHTML\([^)]*,\s*r\.text\s*\)/, "LLM 답장을 그대로 HTML 로 넣으면 XSS");
  assert.doesNotMatch(app, /setHTML\([^)]*,\s*s\.text\s*\)/, "요약 본문을 그대로 HTML 로 넣으면 XSS");
});

test("사용자 입력을 textContent 로만 넣는 곳도 유지된다", () => {
  assert.match(app, /document\.getElementById\("tm-title"\)\.textContent/);
  assert.match(app, /document\.getElementById\("tm-reply"\)\.textContent/);
  assert.match(app, /document\.getElementById\("tm-result"\)\.textContent/);
});

/* ---------- 11. CSS 백슬래시 이스케이프 정규화 (Round 9) ---------- */

test("Round 9 — normalizeCssText 는 CSS 이스케이프·주석을 브라우저가 읽는 글자로 되돌린다", () => {
  /* 16진 이스케이프: `u\72 l(` → `url(` (이스케이프 뒤 공백 1개는 구분자로 소비된다) */
  assert.equal(normalizeCssText("u\\72 l(x)"), "url(x)");
  /* 6자리 0 패딩 */
  assert.equal(normalizeCssText("\\000075 rl(x)"), "url(x)");
  /* 비-16진 문자 이스케이프는 그 문자 자체 */
  assert.equal(normalizeCssText("url\\(x\\)"), "url(x)");
  /* 주석은 토큰화 전에 지워진다 — `u/* * /rl(` 도 `url(` 이 된다(공백 없이 쓴 주석) */
  assert.equal(normalizeCssText("u/**/rl(x)"), "url(x)");
  /* 일반 값은 그대로(오탐 방지) */
  assert.equal(normalizeCssText("color: red"), "color: red");
  assert.equal(normalizeCssText("content: '\\201C'"), "content: '“'");
  /* 이스케이프가 없으면 원문 그대로 돌려준다 */
  const plain = "background: linear-gradient(90deg, #fff, #000)";
  assert.equal(normalizeCssText(plain), plain);
  /* 잘못게 된 코드포인트·빈 문자열도 안전하게 처리 */
  assert.equal(normalizeCssText(""), "");
  assert.equal(normalizeCssText(null), "");
  assert.equal(normalizeCssText("a\\110000b"), "a\uFFFDb");
  assert.equal(normalizeCssText("a\\0 b"), "a\uFFFDb");
});

test("Round 9 — 이스케이프·주석으로 흐린 위험 CSS 도 위반으로 잡는다", () => {
  /* 위험 판정만 보려고 다른 위험 요소(javascript: 등)는 넣지 않고 `//호스트/파일` 만 쓴다. */
  const cases = [
    ["16진 이스케이프 url(", 'function f(el) { el.style.cssText = "background: u\\72 l(//evil.example/x.png)"; }'],
    ["6자리 0 패딩 url(", 'function f(el) { el.style.cssText = "background: \\000075 rl(//evil.example/x.png)"; }'],
    ["괄호 이스케이프 url\\28", 'function f(el) { el.style.cssText = "background: url\\28 //evil.example/x.png\\29"; }'],
    ["주석으로 끊은 url(", 'function f(el) { el.style.cssText = "background: u/**/rl(//evil.example/x.png)"; }'],
    ["이스케이프 expression(", 'function f(el) { el.style.cssText = "width: expr\\65 ssion(alert(1))"; }'],
    ["커스텀 프로퍼티의 이스케이프 url(", 'function f(el) { el.style.setProperty("--x", "\\75 rl(//evil.example/x.png)"); }'],
  ];
  for (const [label, src] of cases) {
    const r = scanHtmlSinks(src);
    assert.ok(r.violations.length >= 1, `${label} 을(를) 잡지 못했습니다`);
    assert.match(r.violations[0].message, /위험한 CSS/, `${label}: ${r.violations[0].message}`);
  }
  /* 정상적인 이스케이프(따옴표 문자 등)는 걸리지 않는다 */
  const ok = scanHtmlSinks("function f(el) { el.style.cssText = \"content: '\\201C'\"; }");
  assert.equal(ok.violations.length, 0, ok.violations.map(v => v.message).join(" / "));
  assert.equal(isDangerousCss("content: '\\201C'"), false);
  assert.equal(isDangerousCss("background: u\\72 l(x)"), true);
  assert.equal(isDangerousCss("color: red"), false);
});

test("Round 9 — 스캐너의 CSS 검사 호출부는 모두 이스케이프 정규화를 거친다", async () => {
  /* 새 css 검사 지점이 DANGEROUS_CSS 를 직접 부르면 이스케이프 우회가 다시 열린다. */
  const scanner = await readFile(new URL("./lib/html-sink-scan.mjs", import.meta.url), "utf8");
  const body = scanner.slice(scanner.indexOf("export function isDangerousCss"));
  const inside = body.slice(0, body.indexOf("\n}"));
  const total = (scanner.match(/DANGEROUS_CSS\.test\(/g) || []).length;
  const inHelper = (inside.match(/DANGEROUS_CSS\.test\(/g) || []).length;
  assert.equal(total, inHelper, "isDangerousCss 밖에서 DANGEROUS_CSS 를 직접 검사하는 지점이 있습니다");
  assert.equal(inHelper, 2, "원문과 정규화 본문을 모두 검사해야 합니다");
  assert.match(inside, /normalizeCssText\(/);
});
