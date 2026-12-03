/* app.js 전체 HTML 주입 · DOM 쓰기 전수 검사기.
 *
 * 이 파일은 테스트 전용 도구다. `node --test` 가 실행하는 *.test.mjs 가 아니라
 * tests/xss.test.mjs 가 import 해 쓴다.
 *
 * 검사 대상은 세 가지다.
 *   1) 앱의 모든 HTML 대입 지점 `setHTML(el, 식)` — 인자 식 전체
 *   2) 이름이 *HTML 인 모든 빌더 함수 본문의 `return`·`+=`·`.push(...)` 식
 *   3) DOM 속성·스타일 쓰기 — `setAttribute(이름, 값)`, `setAttributeNS(NS, 이름, 값)`,
 *      `x.href|src|action = 값`, `x.style.cssText = 값`, `x.style.backgroundImage|background = 값`,
 *      `x.style.setProperty("background-image"|"background", 값)` (Round 6·7).
 *      속성도 하나로 스크립트가 실행된다: href/src 의 javascript: URL, onclick 핸들러 문자열,
 *      cssText·이미지 계열 스타일의 url()/expression(). 종류별 검사 모드는 아래
 *      DOM_WRITE_RULES 한 표에서 정한다.
 *
 * 규칙: 문자열로 이어 붙이는 값(잎)은 다음 중 하나여야 한다.
 *   - 문자열/숫자 리터럴
 *   - esc()·safeUrl()·mdToHTML()·mdInline()·brainBodyHTML()·modelLabelHTML()
 *   - 등록된 *HTML 빌더 호출(그 빌더도 같은 검사를 받는다)
 *   - 화이트리스트: 반복 인덱스(i·j·k·n), 고정 문구 상수, 고정 문구 헬퍼
 * 그 밖의 값은 "검증되지 않은 대입"으로 위반 처리한다.
 */

const SANITIZERS = new Set(["esc", "safeUrl", "mdToHTML", "mdInline", "brainBodyHTML", "modelLabelHTML"]);
/* 반복 인덱스·누적 수 — 화면에 숫자로만 쓰인다. */
const NUMERIC_NAMES = new Set(["i", "j", "k", "n"]);
/* 고정 문구만 담은 모듈 상수 (app.js 에서 리터럴로 정의된 것만) */
const CONST_TEXT = new Set(["PIN_SAVED_TEXT", "PIN_EMPTY_TEXT"]);
/* 마크업을 만들지 않고 고정 문구/숫자만 돌려주는 헬퍼 */
const TEXT_HELPERS = new Set([
  "statusOf", "taskOwnerMeta", "tasksStamp", "tasksFootText", "brainStatusSummary",
  "relayBadgeText", "relayStage", "agentScopedTasks", "ktTimeline", "hhmm",
]);
/* 값이 상수 표에서 와도 되는 뿌리 이름 (리터럴로 정의되어 있는지 별도 검사) */
const CONST_TABLES = ["OWNER_META", "BRAIN_MEMBERS", "ROOM_LABEL", "MAP", "RELAY_STEPS", "KT_TODO_TARGETS"];

/* ---------- DOM 쓰기 규칙표 (Round 6) ----------
   새 종류의 DOM 쓰기는 여기 한 줄만 늘린다. mode 가 검사 방식이다.
     url  — URL 이 들어가는 속성: 리터럴(위험 스킴 제외) 또는 safeUrl()/URL.createObjectURL()
     css  — 스타일 문자열: 리터럴(위험 CSS 제외)·숫자·숫자 연결만
     html — 마크업이 들어가는 속성(srcdoc): esc()/빌더 규칙 그대로
     deny — 값을 넣는 것 자체가 코드 실행인 속성(이벤트 핸들러)
   url·css·html 이 아닌 속성(aria-*, data-*, title, class …)은 값을 넣어도 실행되지 않으므로 통과. */
const URL_ATTRS = ["href", "src", "xlink:href", "action", "formaction", "poster", "cite", "background"];
/* style.<이름> = 값 / style.setProperty("<이름>", 값) 중 값이 URL 을 실을 수 있는 스타일.
   background 계열·이미지 계열·cursor 는 `url(…)` 을 받으므로 css 모드로 검사한다.
   (Round 7: style.backgroundImage · style.setProperty("background-image"|"background", …)) */
const CSS_URL_PROPS = [
  "background", "backgroundImage", "borderImage", "borderImageSource",
  "listStyleImage", "cursor", "maskImage", "WebkitMaskImage", "filter",
];
const CSS_URL_PROP_NAMES = [
  "background", "background-image", "border-image", "border-image-source",
  "list-style-image", "cursor", "mask-image", "-webkit-mask-image", "filter",
];
const DOM_WRITE_RULES = {
  attribute: [
    { what: "URL 속성", mode: "url", test: n => URL_ATTRS.includes(n) },
    { what: "HTML 속성", mode: "html", test: n => n === "srcdoc" },
    { what: "style 속성", mode: "css", test: n => n === "style" },
    { what: "이벤트 핸들러 속성", mode: "deny", test: n => /^on/.test(n) },
  ],
  property: [
    /* `x.background = 값` 은 URL 속성, `x.style.background = 값` 은 스타일이다 — owner 로 가른다. */
    { what: "URL 프로퍼티", mode: "url", test: (n, owner) => owner !== "style" && (URL_ATTRS.includes(n) || n === "formAction") },
    { what: "style.cssText", mode: "css", test: n => n === "cssText" },
    /* x.style.backgroundImage = 값 — owner 가 style 일 때만 스타일 규칙을 적용한다. */
    { what: "style 이미지 URL", mode: "css", test: (n, owner) => owner === "style" && CSS_URL_PROPS.includes(n) },
    { what: "srcdoc 프로퍼티", mode: "html", test: n => n === "srcdoc" },
  ],
};
/* 실행으로 이어지는 리터럴 — 이런 값이 그대로 들어가면 규칙 위반 */
const DANGEROUS_URL = /^\s*(javascript|vbscript|file)\s*:|^\s*data\s*:\s*(text\/html|image\/svg)/i;
const DANGEROUS_CSS = /(url\s*\(|expression\s*\(|javascript\s*:|@import|behavior\s*:)/i;
/* 값이 아니라 대상 기술자라서 검사하지 않는 객체(dataset·classList) */
const SAFE_OWNERS = ["dataset", "classList"];

const OPENERS = "([{";
const CLOSERS = ")]}";
const isIdChar = c => c !== undefined && /[A-Za-z0-9_$]/.test(c);

export function tokenize(src) {
  const out = [];
  let i = 0;
  const prevSig = () => (out.length ? out[out.length - 1] : null);
  const regexAllowed = () => {
    const p = prevSig();
    if (!p) return true;
    if (["num", "str", "tpl", "regex"].includes(p.type)) return false;
    if (p.type === "id") return /^(return|typeof|case|in|of|new|delete|void|instanceof)$/.test(p.val);
    return !(p.val === ")" || p.val === "]" || p.val === "}");
  };
  while (i < src.length) {
    const c = src[i];
    if (c === "\n" || c === " " || c === "\t" || c === "\r") { i++; continue; }
    if (c === "/" && src[i + 1] === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "/" && src[i + 1] === "*") { const e = src.indexOf("*/", i + 2); i = e < 0 ? src.length : e + 2; continue; }
    if (c === '"' || c === "'") {
      const start = i; i++;
      while (i < src.length && src[i] !== c) { if (src[i] === "\\") i++; i++; }
      i++;
      out.push({ type: "str", val: src.slice(start, i), start });
      continue;
    }
    if (c === "`") {
      const start = i; i++;
      while (i < src.length && src[i] !== "`") { if (src[i] === "\\") i++; i++; }
      i++;
      out.push({ type: "tpl", val: src.slice(start, i), start });
      continue;
    }
    if (isIdChar(c) && !/[0-9]/.test(c)) {
      const start = i;
      while (i < src.length && isIdChar(src[i])) i++;
      out.push({ type: "id", val: src.slice(start, i), start });
      continue;
    }
    if (/[0-9]/.test(c)) {
      const start = i;
      while (i < src.length && /[0-9a-fA-FxX._n]/.test(src[i])) i++;
      out.push({ type: "num", val: src.slice(start, i), start });
      continue;
    }
    if (c === "/" && regexAllowed()) {
      const start = i; i++;
      let inClass = false;
      while (i < src.length) {
        if (src[i] === "\\") { i += 2; continue; }
        if (src[i] === "[") inClass = true;
        else if (src[i] === "]") inClass = false;
        else if (src[i] === "/" && !inClass) { i++; break; }
        else if (src[i] === "\n") break;
        i++;
      }
      while (i < src.length && /[gimsuy]/.test(src[i])) i++;
      out.push({ type: "regex", val: src.slice(start, i), start });
      continue;
    }
    const two = src.slice(i, i + 2);
    if (["==", "===", "!=", "!==", "<=", ">=", "&&", "||", "+=", "-=", "*=", "/=", "=>", "++", "--"].includes(two)) {
      out.push({ type: "punc", val: two, start: i });
      i += 2;
      continue;
    }
    out.push({ type: "punc", val: c, start: i });
    i++;
  }
  return out;
}

function matchBracket(tokens, i) {
  const open = tokens[i].val;
  const close = { "(": ")", "[": "]", "{": "}" }[open];
  let depth = 0;
  for (let k = i; k < tokens.length; k++) {
    if (tokens[k].type !== "punc") continue;
    if (tokens[k].val === open) depth++;
    else if (tokens[k].val === close) { depth--; if (depth === 0) return k; }
  }
  return tokens.length - 1;
}

function splitTop(tokens, sepSet) {
  const parts = [];
  let cur = [];
  let depth = 0;
  for (const t of tokens) {
    if (t.type === "punc") {
      if (OPENERS.includes(t.val)) depth++;
      else if (CLOSERS.includes(t.val)) depth--;
      else if (depth === 0 && sepSet.has(t.val)) { parts.push(cur); cur = []; continue; }
    }
    cur.push(t);
  }
  parts.push(cur);
  return parts;
}

function stripParens(tokens) {
  let t = tokens;
  while (t.length >= 2 && t[0].type === "punc" && t[0].val === "(" && matchBracket(t, 0) === t.length - 1) {
    t = t.slice(1, -1);
  }
  return t;
}

const flat = tokens => tokens.map(t => t.val).join(" ");

const literalToken = t => t && (t.type === "str" || t.type === "num" || (t.type === "tpl" && !t.val.includes("${")));
const unquote = v => {
  const q = v[0];
  if (q === '"' || q === "'" || q === "`") return v.slice(1, v.lastIndexOf(q));
  return v;
};

export function scanHtmlSinks(src) {
  const tokens = tokenize(src);

  const fns = new Map();
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type !== "id" || tokens[i].val !== "function") continue;
    let k = i + 1, name = "";
    if (tokens[k] && tokens[k].type === "id") { name = tokens[k].val; k++; }
    while (tokens[k] && !(tokens[k].type === "punc" && tokens[k].val === "{")) k++;
    if (!name || !tokens[k]) continue;
    fns.set(name, { name, bodyStart: k + 1, bodyEnd: matchBracket(tokens, k) });
  }
  const builderRe = /^[A-Za-z_$][\w$]*HTML$/;
  const isBuilder = name => builderRe.test(name) && fns.has(name) && !SANITIZERS.has(name);

  function localsOf(fn) {
    const map = new Map();
    const body = tokens.slice(fn.bodyStart, fn.bodyEnd);
    for (let i = 0; i < body.length; i++) {
      const t = body[i];
      if (t.type !== "id") continue;
      const prev = body[i - 1];
      if (prev && prev.type === "punc" && prev.val === ".") continue;
      let k = i + 1;
      if (body[k] && body[k].type === "id" && /^(var|let|const)$/.test(body[k].val)) k++;
      if (!(body[k] && body[k].type === "punc" && body[k].val === "=")) continue;
      let depth = 0, end = k + 1;
      for (; end < body.length; end++) {
        const u = body[end];
        if (u.type !== "punc") continue;
        if (OPENERS.includes(u.val)) depth++;
        else if (CLOSERS.includes(u.val)) { if (depth === 0) break; depth--; }
        else if ((u.val === "," || u.val === ";") && depth === 0) break;
      }
      if (!map.has(t.val)) map.set(t.val, []);
      map.get(t.val).push(body.slice(k + 1, end));
    }
    return map;
  }

  const violations = [];
  const report = (ctx, message, expr) => violations.push({
    where: ctx.where, message, expr: String(expr).replace(/\s+/g, " ").slice(0, 170),
  });

  function splitTopTernary(t) {
    let depth = 0, q = -1;
    for (let i = 0; i < t.length; i++) {
      const u = t[i];
      if (u.type !== "punc") continue;
      if (OPENERS.includes(u.val)) depth++;
      else if (CLOSERS.includes(u.val)) depth--;
      else if (depth === 0 && u.val === "?") { q = i; break; }
    }
    if (q < 0) return null;
    let depth2 = 0, colon = -1, nested = 0;
    for (let i = q + 1; i < t.length; i++) {
      const u = t[i];
      if (u.type !== "punc") continue;
      if (OPENERS.includes(u.val)) depth2++;
      else if (CLOSERS.includes(u.val)) depth2--;
      else if (depth2 === 0 && u.val === "?") nested++;
      else if (depth2 === 0 && u.val === ":") { if (nested === 0) { colon = i; break; } nested--; }
    }
    if (colon < 0) return null;
    return [t.slice(q + 1, colon), t.slice(colon + 1)];
  }

  function isSafeUrlCall(part) {
    const s = stripParens(part);
    return !!(s[0] && s[0].type === "id" && s[0].val === "safeUrl" && s[1] && s[1].val === "(");
  }

  function hasTopOp(t, vals) {
    let depth = 0;
    for (const u of t) {
      if (u.type !== "punc") continue;
      if (OPENERS.includes(u.val)) depth++;
      else if (CLOSERS.includes(u.val)) depth--;
      else if (depth === 0 && vals.includes(u.val)) return true;
    }
    return false;
  }

  function analyzeExpr(tokList, ctx, mode = "html") {
    const t = stripParens(tokList);
    if (!t.length) return;
    const tern = splitTopTernary(t);
    if (tern) { analyzeExpr(tern[0], ctx, mode); analyzeExpr(tern[1], ctx, mode); return; }
    for (const sep of ["+", "||"]) {
      const parts = splitTop(t, new Set([sep]));
      if (parts.length > 1) {
        /* css 모드의 `"url(" + safeUrl(x) + ")"` 는 안전한 조합이다 — safeUrl 이
           http(s) 만 통과시키므로 url() 리터럴만으로 위반 처리하지 않는다. */
        if (sep === "+" && mode === "css" && parts.some(isSafeUrlCall)) return;
        for (const p of parts) analyzeOperand(p, ctx, mode);
        return;
      }
    }
    analyzeOperand(t, ctx, mode);
  }

  /* url·css 모드 — HTML 문자열이 아니지만 값 하나로 스크립트·외부 리소스가 된다.
     리터럴(위험 페이로드 제외)·숫자·safeUrl()/URL.createObjectURL()·지역 변수만 허용한다. */
  function analyzeRestricted(t, ctx, mode) {
    const url = mode === "url";
    if (t.length === 1 && literalToken(t[0])) {
      if (t[0].type === "tpl") return report(ctx, "동적 템플릿을 URL·스타일에 직접 넣지 않습니다", flat(t));
      const lit = unquote(t[0].val);
      if (url && DANGEROUS_URL.test(lit)) return report(ctx, `위험한 URL 스킴이 그대로 들어갑니다: ${lit.slice(0, 40)}`, flat(t));
      if (!url && DANGEROUS_CSS.test(lit)) return report(ctx, `위험한 CSS 가 그대로 들어갑니다: ${lit.slice(0, 40)}`, flat(t));
      return;
    }
    if (t.length === 1 && t[0].type === "id") return resolveIdent(t[0].val, ctx, false, mode);
    if (url && t[0].type === "id" && t[0].val === "safeUrl" && t[1] && t[1].val === "(") return;
    /* 브라우저가 만든 blob: URL 은 위협이 아니다 */
    if (url && t[0].type === "id" && t[0].val === "URL" && t[2] && t[2].val === "createObjectURL") return;
    if (!url && t[0].type === "id" && t[0].val === "String" && t[1] && t[1].val === "(") {
      return analyzeExpr(t.slice(2, matchBracket(t, 1)), ctx, mode);
    }
    if (url) return report(ctx, `URL 에 safeUrl() 을 거치지 않은 값이 들어갑니다: ${flat(t)}`, flat(t));
    report(ctx, `style.cssText 에 리터럴이 아닌 값이 들어갑니다: ${flat(t)}`, flat(t));
  }

  const ARRAY_STEPS = new Set(["forEach", "filter", "some", "every", "sort", "find", "concat", "slice", "indexOf", "includes"]);

  function analyzeOperand(tokList, ctx, mode = "html") {
    const t = stripParens(tokList.slice());
    if (!t.length) return;
    if (mode === "deny") return report(ctx, `${ctx.what || "이벤트 핸들러"}에 값을 넣지 않습니다`, flat(t));
    if (mode === "url" || mode === "css") return analyzeRestricted(t, ctx, mode);
    if (hasTopOp(t, ["?"]) || hasTopOp(t, ["+"]) || hasTopOp(t, ["||"])) return analyzeExpr(t, ctx, mode);
    if (t.length === 1 && (t[0].type === "str" || t[0].type === "num")) return;
    if (t.length === 1 && t[0].type === "tpl" && !t[0].val.includes("${")) return;
    if (t[0].type === "punc" && t[0].val === "{") return; /* 객체 리터럴은 화면 문자열이 아니다 */

    const methodCalls = [];
    for (let i = 1; i < t.length - 1; i++) {
      if (t[i].type === "id" && t[i + 1] && t[i + 1].val === "(" && t[i - 1].val === ".") methodCalls.push(t[i].val);
    }
    if (methodCalls.length && ARRAY_STEPS.has(methodCalls[methodCalls.length - 1])) return;
    /* 배열.map(빌더).join("") — 배열 원소는 빌더가 이스케이프하므로 원본 배열은 그대로 둔다 */
    if (methodCalls[methodCalls.length - 1] === "join") {
      const mapAt = t.findIndex((x, i) => x.val === "map" && t[i + 1] && t[i + 1].val === "(");
      if (mapAt >= 0 && t[mapAt + 2] && t[mapAt + 2].type === "id" && t[mapAt + 3] && t[mapAt + 3].val === ")") return;
    }

    const fnIdx = t.findIndex(x => x.type === "id" && x.val === "function");
    if (fnIdx >= 0) {
      const open = t.findIndex((x, i) => i > fnIdx && x.type === "punc" && x.val === "{");
      if (open > 0) return analyzeOutputs(t.slice(open + 1, matchBracket(t, open)), ctx);
    }
    if (t.length === 1 && t[0].type === "id") return resolveIdent(t[0].val, ctx, false, mode);
    if (t.length === 3 && t[0].type === "id" && t[1].val === "." && t[2].val === "length") return;
    if (t.length === 5 && t[0].type === "id" && t[1].val === "(" && t[3].val === "." && t[4].val === "length") return;

    if (t[0].type === "id" && t[1] && t[1].type === "punc" && t[1].val === "(") {
      const name = t[0].val;
      if (SANITIZERS.has(name) || TEXT_HELPERS.has(name)) return;
      if (isBuilder(name)) return analyzeBuilder(name);
      if (/^(Number|parseInt|parseFloat)$/.test(name)) return;
      if (name === "String") return analyzeExpr(t.slice(2, matchBracket(t, 1)), ctx);
      if (name === "document") return;
      return report(ctx, `검증되지 않은 함수 결과가 HTML 로 들어갑니다: ${name}()`, flat(t));
    }
    if (t[0].type === "id" && t[1] && t[1].type === "punc" && (t[1].val === "." || t[1].val === "[")) {
      const root = t[0].val;
      if (CONST_TABLES.includes(root) || root === "Math") return;
      if (resolveIdent(root, ctx, true)) return;
      return report(ctx, `검증되지 않은 값이 HTML 로 들어갑니다: ${flat(t)}`, flat(t));
    }
    if (t.every(x => x.type === "num" || (x.type === "punc" && "+-*/%().[]".includes(x.val)))) return;
    return report(ctx, `검증되지 않은 식이 HTML 로 들어갑니다: ${flat(t)}`, flat(t));
  }

  function resolveIdent(name, ctx, fromMember, mode = "html") {
    if (ctx.locals && ctx.locals.has(name)) {
      for (const expr of ctx.locals.get(name)) analyzeExpr(expr, ctx, mode);
      return true;
    }
    if (mode === "html" && (NUMERIC_NAMES.has(name) || CONST_TEXT.has(name) || CONST_TABLES.includes(name))) return true;
    if (/^(true|false|null|undefined)$/.test(name)) return true;
    report(ctx, mode === "html"
      ? `출처를 알 수 없는 값이 HTML 로 들어갑니다: ${name}${fromMember ? ".*" : ""}`
      : `출처를 알 수 없는 값이 ${mode === "url" ? "URL" : "스타일"}로 들어갑니다: ${name}${fromMember ? ".*" : ""}`, name);
    return false;
  }

  const analyzed = new Set();
  function analyzeBuilder(name) {
    if (analyzed.has(name) || !fns.has(name) || SANITIZERS.has(name)) return;
    analyzed.add(name);
    const fn = fns.get(name);
    analyzeOutputs(tokens.slice(fn.bodyStart, fn.bodyEnd), { where: name + "()", locals: localsOf(fn) });
  }

  function looksLikeMarkup(t) {
    if (t.some(x => x.type === "str" && /[<>]/.test(x.val))) return true;
    for (let i = 0; i < t.length; i++) {
      const u = t[i];
      if (u.type === "id" && t[i + 1] && t[i + 1].val === "(" && (SANITIZERS.has(u.val) || isBuilder(u.val))) return true;
    }
    if (t.length === 1 && t[0].type === "id") return true;
    return false;
  }

  function stmtEnd(body, i) {
    let depth = 0;
    for (let k = i; k < body.length; k++) {
      const u = body[k];
      if (u.type !== "punc") continue;
      if (OPENERS.includes(u.val)) depth++;
      else if (CLOSERS.includes(u.val)) { if (depth === 0) return k; depth--; }
      else if ((u.val === ";" || u.val === ",") && depth === 0) return k;
    }
    return body.length;
  }

  function analyzeOutputs(body, ctx) {
    for (let i = 0; i < body.length; i++) {
      const t = body[i];
      if (t.type !== "id") continue;
      if (t.val === "return") {
        const expr = body.slice(i + 1, stmtEnd(body, i + 1));
        if (looksLikeMarkup(expr)) analyzeExpr(expr, ctx);
        continue;
      }
      if (body[i + 1] && body[i + 1].type === "punc" && body[i + 1].val === "+=") {
        analyzeExpr(body.slice(i + 2, stmtEnd(body, i + 2)), ctx);
        continue;
      }
      if (t.val === "push" && body[i + 1] && body[i + 1].val === "(" && body[i - 1] && body[i - 1].val === ".") {
        const close = matchBracket(body, i + 1);
        for (const arg of splitTop(body.slice(i + 2, close), new Set([","]))) analyzeExpr(arg, ctx);
        continue;
      }
    }
  }

  const lineOf = pos => src.slice(0, pos).split("\n").length;

  function enclosingFn(index) {
    let best = null;
    for (const fn of fns.values()) {
      if (fn.bodyStart <= index && index <= fn.bodyEnd) {
        if (!best || (fn.bodyEnd - fn.bodyStart) < (best.bodyEnd - best.bodyStart)) best = fn;
      }
    }
    return best;
  }

  const setHtmlCalls = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type !== "id" || t.val !== "setHTML" || !tokens[i + 1] || tokens[i + 1].val !== "(") continue;
    if (tokens[i - 1] && tokens[i - 1].val === "function") continue;
    const close = matchBracket(tokens, i + 1);
    const args = splitTop(tokens.slice(i + 2, close), new Set([","]));
    const line = src.slice(0, t.start).split("\n").length;
    setHtmlCalls.push({ args, line, index: i });
  }

  for (const call of setHtmlCalls) {
    if (call.args.length !== 2) { report({ where: "setHTML" }, "setHTML 인자가 2개가 아닙니다", ""); continue; }
    const fn = enclosingFn(call.index);
    analyzeExpr(call.args[1], { where: `setHTML@${call.line}`, locals: fn ? localsOf(fn) : new Map() });
  }
  for (const name of fns.keys()) if (builderRe.test(name) && name !== "setHTML") analyzeBuilder(name);

  /* setHTML 을 부르는 함수 안에서 지역 변수로 HTML 을 모으는 경우(`var h = ""; h += ...;
     setHTML(el, h)`)도 같은 규칙으로 본다 — 빌더 이름이 *HTML 이 아니어도 검사 대상이다. */
  const sinkFns = new Set();
  for (const call of setHtmlCalls) {
    const fn = enclosingFn(call.index);
    if (fn && fn.name !== "setHTML") sinkFns.add(fn.name);
  }
  for (const name of sinkFns) analyzeBuilder(name);

  /* ---------- 3) DOM 속성·스타일 쓰기 ----------
     속성 이름(또는 프로퍼티 이름)을 규칙표에 대보고, 모드에 따라 값을 검사한다. */
  const domWrites = { attribute: 0, property: 0 };

  function ctxAt(index, where) {
    const fn = enclosingFn(index);
    return { where, locals: fn ? localsOf(fn) : new Map() };
  }

  function applyRule(rule, valueTokens, ctx) {
    if (rule.mode === "deny") return report({ ...ctx, what: rule.what }, `${rule.what}에 값을 넣지 않습니다`, flat(valueTokens));
    analyzeExpr(valueTokens, ctx, rule.mode);
  }

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];

    /* el.setAttribute("href", 값) */
    if (t.type === "id" && t.val === "setAttribute" && tokens[i + 1] && tokens[i + 1].val === "(" &&
        !(tokens[i - 1] && tokens[i - 1].val === "function")) {
      const args = splitTop(tokens.slice(i + 2, matchBracket(tokens, i + 1)), new Set([","]));
      const ctx = ctxAt(i, `setAttribute@${lineOf(t.start)}`);
      if (args.length !== 2) { report(ctx, "setAttribute 인자가 2개가 아닙니다", flat(args.flat())); continue; }
      const key = stripParens(args[0]);
      if (key.length !== 1 || !literalToken(key[0])) {
        report(ctx, "setAttribute 속성 이름이 리터럴이 아닙니다 — 어떤 속성인지 검사할 수 없습니다", flat(args[0]));
        continue;
      }
      domWrites.attribute++;
      const name = unquote(key[0].val).toLowerCase();
      const rule = DOM_WRITE_RULES.attribute.find(r => r.test(name));
      if (rule) applyRule(rule, args[1], ctx);
      continue;
    }

    /* x.href = 값 · x.style.cssText = 값 (dataset·classList 는 값이 아니라 기술자) */
    if (t.type === "punc" && (t.val === "=" || t.val === "+=") &&
        tokens[i - 1] && tokens[i - 1].type === "id" && tokens[i - 2] && tokens[i - 2].val === ".") {
      const owner = tokens[i - 3] && tokens[i - 3].type === "id" ? tokens[i - 3].val : "";
      if (SAFE_OWNERS.includes(owner)) continue;
      const prop = tokens[i - 1].val;
      const rule = DOM_WRITE_RULES.property.find(r => r.test(prop, owner));
      if (!rule) continue;
      domWrites.property++;
      applyRule(rule, tokens.slice(i + 1, stmtEnd(tokens, i + 1)), ctxAt(i, `.${prop}@${lineOf(tokens[i - 1].start)}`));
    }

    /* el.setAttributeNS(NS, "xlink:href", 값) — 이름은 두 번째 인자다. */
    if (t.type === "id" && t.val === "setAttributeNS" && tokens[i + 1] && tokens[i + 1].val === "(" &&
        !(tokens[i - 1] && tokens[i - 1].val === "function")) {
      const args = splitTop(tokens.slice(i + 2, matchBracket(tokens, i + 1)), new Set([","]));
      const ctx = ctxAt(i, `setAttributeNS@${lineOf(t.start)}`);
      if (args.length !== 3) { report(ctx, "setAttributeNS 인자가 3개가 아닙니다", flat(args.flat())); continue; }
      const key = stripParens(args[1]);
      if (key.length !== 1 || !literalToken(key[0])) {
        report(ctx, "setAttributeNS 속성 이름이 리터럴이 아닙니다 — 어떤 속성인지 검사할 수 없습니다", flat(args[1]));
        continue;
      }
      domWrites.attribute++;
      const name = unquote(key[0].val).toLowerCase();
      const rule = DOM_WRITE_RULES.attribute.find(r => r.test(name));
      if (rule) applyRule(rule, args[2], ctx);
      continue;
    }

    /* el.style.setProperty("background-image"|"background", 값) — 이름이 리터럴이어야 검사할 수 있다.
       URL 을 실을 수 있는 스타일만 css 모드로 보고, --cmd-h 같은 변수 설정은 통과시킨다. */
    if (t.type === "id" && t.val === "setProperty" && tokens[i + 1] && tokens[i + 1].val === "(" &&
        tokens[i - 1] && tokens[i - 1].val === "." &&
        !(tokens[i - 2] && tokens[i - 2].val === "function")) {
      const args = splitTop(tokens.slice(i + 2, matchBracket(tokens, i + 1)), new Set([","]));
      const ctx = ctxAt(i, `style.setProperty@${lineOf(t.start)}`);
      if (args.length < 2) { report(ctx, "style.setProperty 인자가 2개 미만입니다", flat(args.flat())); continue; }
      const key = stripParens(args[0]);
      if (key.length !== 1 || !literalToken(key[0])) {
        report(ctx, "style.setProperty 속성 이름이 리터럴이 아닙니다 — 어떤 스타일인지 검사할 수 없습니다", flat(args[0]));
        continue;
      }
      domWrites.property++;
      const name = unquote(key[0].val).toLowerCase();
      if (CSS_URL_PROP_NAMES.includes(name)) applyRule({ what: "style 이미지 URL", mode: "css" }, args[1], ctx);
    }
  }

  return { violations, setHtmlCalls: setHtmlCalls.length, builders: [...analyzed], domWrites };
}

export {
  SANITIZERS, TEXT_HELPERS, CONST_TABLES, CONST_TEXT, NUMERIC_NAMES, DOM_WRITE_RULES, DANGEROUS_URL,
  CSS_URL_PROPS, CSS_URL_PROP_NAMES,
};
