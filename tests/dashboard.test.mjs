import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/* 실전 관제 대시보드 계약 — 잠금 해제 뒤에만 그려지므로 브라우저 동작은 unlocked-e2e가 보고,
   여기서는 화면 구조·배선·회귀 방지 규칙을 고정한다. */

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

test("대시보드 KPI·위젯 자리가 index.html에 모두 있다", () => {
  for (const id of [
    "dash-blog-views", "dash-blog-sub", "dash-blog-foot",
    "dash-market-lead", "dash-market-sub", "dash-market-foot",
    "dash-open-count", "dash-routine-count",
    "dash-trend", "dash-top-posts", "dash-rankings", "dash-shorts", "dash-yt-meta",
    "dash-indices", "dash-watchlist", "dash-market-summary",
    "dash-open-tasks", "dash-routine-list",
    "dash-tasks-btn", "dash-brain-btn", "home-work-btn", "home-news-btn"
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} 가 index.html에 없습니다`);
  }
  for (const screen of ["dashboard", "chat", "news"]) {
    assert.match(html, new RegExp(`data-screen="${screen}"`), `${screen} 화면 버튼이 없습니다`);
  }
});

test("홍보 문구형 업무 홈(접수·배정·실행·검증)은 남아 있지 않다", () => {
  assert.doesNotMatch(html, /work-home-flow/);
  assert.doesNotMatch(html, /01<\/b><strong>접수/);
  assert.doesNotMatch(html, /시키신 일을 끝내는 비서실/);
});

test("기본 화면은 대시보드이며 대화·뉴스는 독립 화면으로 전환한다", () => {
  assert.match(html, /<html[^>]*data-view="dash"/);
  assert.match(app, /function showScreen\(name\)/);
  assert.match(app, /root\.dataset\.view=name==="chat"\?"chat":name==="news"\?"news":"dash"/);
  assert.match(html, /id="stage"[^>]*class="stage legacy-render-host"/);
  assert.match(css, /\.stage\.legacy-render-host\s*\{/);
  assert.match(css, /html\[data-view="chat"\] #work-home/);
  assert.match(css, /html\[data-view="news"\] #dash-news/);
  assert.doesNotMatch(html, /id="(?:dash-map-btn|home-map-btn|home-return-btn)"/);
});

test("현황을 새로 받으면 대시보드도 다시 그린다", () => {
  assert.match(bodyOf(app, "function paintData("), /paintDashboard\(\);/);
  assert.match(bodyOf(app, "function paintDashboard("), /data\.dashboard/);
});

test("대시보드에 넣는 값은 모두 esc로 이스케이프한다", () => {
  const paint = bodyOf(app, "function paintDashboard(");
  assert.doesNotMatch(paint, /innerHTML\s*=\s*[^;]*\+\s*(row|blog|mk|yt)\./,
    "현황 값으로 innerHTML을 직접 만들면 공개 페이지에서 마크업이 주입될 수 있습니다");
  for (const fn of ["function dashRows(", "function dashRankedList(", "function paintTrend(", "function paintOpenTasks("]) {
    assert.match(bodyOf(app, fn), /esc\(/);
  }
});

test("대시보드 스타일은 styles.css가 담당하고 인라인 중복 규칙을 두지 않는다", () => {
  assert.match(css, /\.dash-kpis\s*\{/);
  assert.match(css, /\.dash-trend\s*\{/);
  assert.match(css, /\.dash-todo\s*\{/);
  assert.match(css, /html\[data-view="dash"\] \.stage\s*\{/);
  assert.doesNotMatch(html, /\.work-home-flow\{/);
  assert.doesNotMatch(html, /\.stage\{flex:0 0 190px/);
});
