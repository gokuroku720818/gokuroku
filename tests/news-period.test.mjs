import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* 📰 뉴스 탭 기간별 분석 계약 —
   1주일/1개월/3개월/6개월/1년 버튼 → 작업함 `Room=news-analysis` 접수
   → 자비스가 올린 `news_analyses.json` 을 `/api/office/news-analyses` 로 읽어 아코디언으로 표시. */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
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

test("뉴스 탭에 기간별 분석 자리(버튼 그룹·아코디언 목록)가 있다", () => {
  for (const id of ["news-period-title", "news-period-btns", "news-period-list", "news-period-foot"]) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} 가 index.html에 없습니다`);
  }
  assert.match(html, /기간별 뉴스 분석/);
});

test("기간은 1주일·1개월·3개월·6개월·1년 다섯 가지다", () => {
  for (const [key, label] of [["1w", "1주일"], ["1m", "1개월"], ["3m", "3개월"], ["6m", "6개월"], ["1y", "1년"]]) {
    assert.match(app, new RegExp(`key: "${key}", label: "${label}", days: \\d+`), `${label} 기간이 없습니다`);
  }
});

test("기간 버튼은 Room=news-analysis 행을 접수한다", () => {
  const req = bodyOf(app, "function requestNewsAnalysis(");
  assert.match(req, /postTask\(newsAnalysisTaskText\(p\.key\), "news-analysis"/);
  const text = bodyOf(app, "function newsAnalysisTaskText(");
  assert.match(text, /\[뉴스분석\] period=/);
  assert.match(text, /기간=/);
  /* 접수 문구는 서브봇 접두사를 쓰지 않는다 — 우현봇이 Room 으로 집는다 */
  assert.doesNotMatch(text, /서브봇/);
});

test("분석 결과는 아코디언(details)으로 펼치고 본문은 mdToHTML 로만 그린다", () => {
  const acc = bodyOf(app, "function newsAnalysisAccordionHTML(");
  assert.match(acc, /<details class="news-acc"/);
  assert.match(acc, /<summary>/);
  assert.match(acc, /mdToHTML\(report\.markdown\)/);
  assert.doesNotMatch(acc, /innerHTML\s*=/, "innerHTML 직접 대입 금지");
});

test("결과는 오피스 세션으로 /api/office/news-analyses 에서 5분 캐시로 읽는다", () => {
  const load = bodyOf(app, "function loadNewsAnalyses(");
  assert.match(load, /\/api\/office\/news-analyses/);
  assert.match(load, /officeAuthHeaders\(headers\)/);
  assert.match(load, /NEWS_ANALYSIS_TTL_MS/);
  assert.match(bodyOf(app, "function newsAnalysisFor("), /created_at/, "최신 결과를 고르지 않습니다");
  assert.match(css, /\.news-acc\s*\{/);
  assert.match(css, /\.news-acc\[open\] summary::before/);
});
