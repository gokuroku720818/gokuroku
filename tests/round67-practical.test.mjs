import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { startOfficeRun } from "./lib/office-run.mjs";
import { assertCacheVersions } from "./lib/cache-version.mjs";
import { expectText } from "./lib/stable-text.mjs";
import { REPO_ROOT } from "../scripts/gen-contract-module.mjs";
import { readHealthTextErrorKeys } from "../scripts/contract-selfcheck.mjs";

/* Round 67 — 3단계 [실전성·완성도] 16사이클.

   이 파일이 고정하는 계약
   1. 클라이언트 실패 어휘(shape·network·http)는 계약 `office_health.client_errors` 하나가 정본이다 —
      화면 상수·문구 표 키·생성 모듈이 모두 같은 목록을 쓰고, 목록 밖의 값은 이력에서 버린다.
   2. `office_health_at` 은 타임존 오프셋(`+09:00`·`Z`)이 있는 엄격한 ISO 8601 만 채택한다.
      공백 구분·오프셋 없음·소문자 z·달력에 없는 날짜는 클라이언트 시각으로 물러난다.
   3. 이력 검문의 미래 허용치는 계약 `future_seconds` 하나다 — 화면에 5분 사본이 없다.
   4. 설정 화면 이력은 최대 8줄(정상 5 + 실패 3)을 **한 줄에 한 관측**으로 그린다. 실제 모바일
      뷰포트(390×844 / 360×740)에서 가로 넘침·가림·스크롤 깨짐이 없다.
 */

const HEALTH_HISTORY_KEY = "jabis-office-health-history-v1";
const CONTRACT_PATH = join(REPO_ROOT, "contracts", "ssalmeok.contract.json");
const contract = JSON.parse(await readFile(CONTRACT_PATH, "utf8"));
const appSource = await readFile(join(REPO_ROOT, "app.js"), "utf8");

async function unlock(page, token) {
  await page.addInitScript((value) => {
    try {
      sessionStorage.setItem("jabis-office-google-session", value);
      sessionStorage.setItem("jabis-office-pass", "google-session");
    } catch {
      /* 저장소가 막힌 화면 — 잠금 상태로 남는다. */
    }
  }, token);
}

async function openWith(run, health) {
  await run.mock({
    statusKey: "round67-practical",
    appsScript: () => ({ ok: false, error: "unauthorized" }),
    handlers: { "/health": () => ({ status: "ok", ...health() }) }
  });
  await run.open({ e2e: true });
  await run.page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
  await run.page.waitForFunction(() => window.__office && window.__office.ready);
}

function kstIso(ms) {
  return new Date(ms + 9 * 60 * 60 * 1000).toISOString().replace("Z", "+09:00");
}

/* 관측 시각을 응답에 실어 한 번 새로고침하고, 그 관측이 남긴 이력 항목 하나를 돌려준다. */
async function observe(run, setHealth, at, state = "ok", reason = "ok") {
  setHealth(state, reason, at);
  const before = Date.now();
  await run.page.evaluate(() => window.__office.refreshHealth());
  await run.page.waitForFunction((next) => window.__office.health().state === next, state);
  const after = Date.now();
  const history = await run.page.evaluate(() => window.__office.healthHistory());
  const matched = history.filter((entry) => entry.state === state && entry.reason === reason);
  const entry = matched.length ? matched[matched.length - 1] : history[history.length - 1];
  return { entry, before, after, history };
}

// ── 1. 계약 v9 — 실패 어휘 단일화 ────────────────────────────────────
test("캐시 버전은 gc142/sw242 이다", async () => {
  const v = await assertCacheVersions(assert, { minGc: 142, minSw: 242, label: "round67" });
  assert.equal(v.gc, 142);
  assert.equal(v.swVersion, 242);
});

test("계약 v9 의 client_errors.kinds 가 화면 상수·문구 표·생성 모듈과 한 벌이다", async () => {
  assert.equal(contract.version, 11);
  const kinds = contract.office_health.client_errors.kinds;
  assert.deepEqual(kinds, ["shape", "network", "http"]);
  assert.equal(new Set(kinds).size, kinds.length);

  const generated = await readFile(join(REPO_ROOT, "contract-generated.js"), "utf8");
  assert.match(generated, /"office_health_client_errors":\["shape","network","http"\]/);

  assert.match(appSource, /var\s+HEALTH_ERROR_KINDS\s*=\s*contractList\(\s*"office_health_client_errors"\s*\)/);
  assert.doesNotMatch(appSource, /var\s+HEALTH_ERROR_KINDS\s*=\s*\[/, "실패 어휘의 손 사본이 남아 있습니다");
  assert.deepEqual(readHealthTextErrorKeys(appSource), kinds, "HEALTH_TEXT.error 키가 계약 어휘와 다릅니다");
});

test("목록 밖의 실패 코드는 이력에서 버린다 — 저장소에 심은 값이 문구가 되지 않는다", async () => {
  const now = Date.now();
  const run = await startOfficeRun();
  try {
    await unlock(run.page, "round67-error-vocabulary");
    await run.page.addInitScript(({ key, entries }) => {
      try { localStorage.setItem(key, JSON.stringify(entries)); } catch {}
    }, {
      key: HEALTH_HISTORY_KEY,
      entries: [
        { at: now - 4000, state: "", reason: "", error: "shape" },
        { at: now - 3000, state: "", reason: "", error: "network" },
        { at: now - 2000, state: "", reason: "", error: "http" },
        { at: now - 1000, state: "", reason: "", error: "timeout" },
        { at: now - 900, state: "", reason: "", error: "<img src=x onerror=alert(1)>" }
      ]
    });
    await openWith(run, () => ({ office_health_state: "ok", office_health_reason: "ok" }));
    const kept = await run.page.evaluate(() => window.__office.healthHistory());
    const errors = kept.filter((entry) => entry.error).map((entry) => entry.error);
    assert.deepEqual(errors, ["shape", "network", "http"], `목록 밖 코드가 남았습니다: ${JSON.stringify(errors)}`);
  } finally {
    await run.close();
  }
});

// ── 2. 엄격한 ISO 8601 ───────────────────────────────────────────────
test("계약 패턴은 오프셋 있는 ISO 8601 만 받고, 시간대를 잃은 모양은 거부한다", () => {
  const pattern = contract.office_health.server_at.pattern;
  const re = new RegExp(pattern);
  for (const good of ["2026-12-06T13:43:18+09:00", "2026-12-06T04:43:18Z", "2026-12-06T13:43:18.500+09:00", "2026-12-06T13:43:18-05:00"]) {
    assert.ok(re.test(good), `정상 ISO 8601 을 거부합니다: ${good}`);
  }
  for (const bad of [
    "2026-12-06 13:43:18+09:00",
    "2026-12-06T13:43:18",
    "2026-12-06",
    "2026-12-06T13:43",
    "2026-12-06T13:43:18z",
    "2026-12-06T13:43:18+0900",
    "2026-12-06T13:43:18+09:00 "
  ]) {
    assert.ok(!re.test(bad), `오프셋 없는·모양이 다른 시각을 받습니다: ${JSON.stringify(bad)}`);
  }
});

test("오프셋 있는 서버 시각은 그대로, 없는 시각은 클라이언트 시각으로 물러난다", async () => {
  let health = { office_health_state: "ok", office_health_reason: "ok" };
  const setHealth = (state, reason, at) => {
    health = { office_health_state: state, office_health_reason: reason, office_health_at: at };
  };
  const run = await startOfficeRun();
  try {
    await unlock(run.page, "round67-iso-strict");
    await openWith(run, () => health);
    await run.page.waitForFunction(() => window.__office.health().state === "ok");

    /* +09:00 — 서버 시각을 그대로 쓴다(40분 전, 계약 past_seconds 안).
       상태를 바꿔야 새 관측으로 기록된다 — 같은 상태·사유가 이어지면 이력에 쌓지 않는다. */
    const inside = Date.now() - 40 * 60 * 1000;
    let seen = await observe(run, setHealth, kstIso(inside), "degraded", "collect_failed");
    assert.equal(seen.entry.at, inside, "오프셋 있는 서버 시각을 쓰지 않았습니다");

    /* Z 표기도 ISO 8601 이다 — 같은 순간을 가리키면 같은 ms 다. */
    const utc = Date.now() - 30 * 60 * 1000;
    const utcText = new Date(utc).toISOString().replace(/\.\d{3}Z$/, "Z");
    seen = await observe(run, setHealth, utcText, "empty_window", "no_active_markers");
    assert.equal(seen.entry.at, Date.parse(utcText), "Z 표기 서버 시각을 쓰지 않았습니다");

    /* 오프셋 없음·공백 구분·소문자 z — 모두 클라이언트 시각으로 물러난다. */
    const stale = new Date(Date.now() - 20 * 60 * 1000).toISOString();
    const cases = [
      { at: stale.replace("Z", "").replace("T", " "), state: "ok", reason: "ok" },
      { at: stale.replace("Z", ""), state: "degraded", reason: "split_failed" },
      { at: stale.replace("Z", "z"), state: "empty_window", reason: "no_active_markers" }
    ];
    for (const item of cases) {
      seen = await observe(run, setHealth, item.at, item.state, item.reason);
      assert.ok(
        seen.entry && seen.entry.at >= seen.before - 1000 && seen.entry.at <= seen.after + 1000,
        `모양이 틀린 서버 시각을 채택했습니다(${item.at}): ${JSON.stringify(seen.entry)}`
      );
    }
  } finally {
    await run.close();
  }
});

test("이력 검문의 미래 허용치는 계약 future_seconds 하나다 — 300초 안은 남고 밖은 버린다", async () => {
  const now = Date.now();
  const run = await startOfficeRun();
  try {
    await unlock(run.page, "round67-history-skew");
    await run.page.addInitScript(({ key, entries }) => {
      try { localStorage.setItem(key, JSON.stringify(entries)); } catch {}
    }, {
      key: HEALTH_HISTORY_KEY,
      entries: [
        { at: now + 200 * 1000, state: "ok", reason: "ok" },
        { at: now + 400 * 1000, state: "empty_window", reason: "no_active_markers" }
      ]
    });
    await openWith(run, () => ({ office_health_state: "degraded", office_health_reason: "collect_failed" }));
    const history = await run.page.evaluate(() => window.__office.healthHistory());
    const states = history.filter((entry) => entry.state).map((entry) => entry.state);
    assert.ok(states.includes("ok"), "future_seconds 안(200초 뒤)의 관측을 버렸습니다");
    assert.ok(!states.includes("empty_window"), "future_seconds 밖(400초 뒤)의 관측을 남겼습니다");
    assert.equal(contract.office_health.server_at.future_seconds, 300);
    assert.match(appSource, /var\s+HEALTH_HISTORY_SKEW_MS\s*=\s*HEALTH_SERVER_AT_FUTURE_MS\s*>\s*0/);
    assert.match(appSource, /HEALTH_HISTORY_SKEW_FALLBACK_MS/);
    assert.doesNotMatch(appSource, /var\s+HEALTH_HISTORY_SKEW_MS\s*=\s*[0-9]/, "5분 사본이 남아 있습니다");
  } finally {
    await run.close();
  }
});

// ── 3. 설정 화면 8줄 모바일 레이아웃 ────────────────────────────────
function seedRows(now) {
  const rows = [];
  for (let index = 0; index < 5; index += 1) {
    rows.push({
      at: now - (60 - index) * 1000,
      state: index % 2 ? "ok" : "empty_window",
      reason: index % 2 ? "ok" : "no_active_markers"
    });
  }
  rows.push({ at: now - 30 * 1000, state: "", reason: "", error: "shape" });
  rows.push({ at: now - 20 * 1000, state: "", reason: "", error: "network" });
  rows.push({ at: now - 10 * 1000, state: "", reason: "", error: "http" });
  return rows;
}

for (const viewport of [{ width: 390, height: 844 }, { width: 360, height: 740 }]) {
  test(`설정 화면 이력 8줄이 ${viewport.width}×${viewport.height} 에서 넘치거나 가리지 않는다`, async () => {
    const run = await startOfficeRun({ viewport });
    try {
      await run.page.addInitScript(({ key, entries }) => {
        try {
          sessionStorage.setItem("jabis-office-google-session", "round67-mobile");
          sessionStorage.setItem("jabis-office-pass", "google-session");
          localStorage.setItem(key, JSON.stringify(entries));
        } catch {}
      }, { key: HEALTH_HISTORY_KEY, entries: seedRows(Date.now()) });
      await openWith(run, () => ({ office_health_state: "ok", office_health_reason: "ok" }));
      await run.page.click('[data-screen="chat"]');
      await run.page.waitForSelector("#b-cfg-btn");
      await run.page.click("#b-cfg-btn");
      await run.page.waitForSelector("#b-cfg-health-history", { state: "visible" });

      const layout = await run.page.evaluate(() => {
        const history = document.getElementById("b-cfg-health-history");
        const head = document.getElementById("b-cfg-health");
        const box = document.getElementById("b-cfg-box");
        history.scrollIntoView({ block: "center" });
        const rect = history.getBoundingClientRect();
        const boxRect = box.getBoundingClientRect();
        const style = getComputedStyle(history);
        return {
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          docScrollWidth: document.documentElement.scrollWidth,
          entries: window.__office.healthHistory().length,
          lines: history.textContent.split("\n").length,
          text: history.textContent,
          fontSize: style.fontSize,
          lineHeight: parseFloat(style.lineHeight),
          whiteSpace: style.whiteSpace,
          overflow: style.overflow,
          rect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, height: rect.height },
          boxRect: { left: boxRect.left, right: boxRect.right, top: boxRect.top, bottom: boxRect.bottom },
          historyScroll: { w: history.scrollWidth, cw: history.clientWidth, h: history.scrollHeight, ch: history.clientHeight },
          headScroll: { w: head.scrollWidth, cw: head.clientWidth },
          boxScroll: { w: box.scrollWidth, cw: box.clientWidth },
          visible: rect.width > 0 && rect.height > 0
        };
      });

      assert.equal(layout.entries, 8, "정상 5 + 실패 3 이 아닙니다");
      assert.equal(layout.lines, 8, `이력이 8줄이 아닙니다(${layout.lines}줄): ${JSON.stringify(layout.text)}`);
      assert.equal(layout.whiteSpace, "pre-line", "줄바꿈이 살아 있지 않습니다");
      /* 한 관측이 한 줄 — 시각·문구가 접히지 않는다(접히면 높이가 줄 수보다 커진다). */
      assert.ok(
        Math.abs(layout.rect.height - layout.lineHeight * 8) <= 1,
        `8줄 높이가 줄 높이와 다릅니다: ${layout.rect.height}px (줄 ${layout.lineHeight}px)`
      );
      /* 가로 넘침·가림·스크롤 깨짐 없음. */
      assert.ok(layout.docScrollWidth <= layout.viewportWidth, "페이지에 가로 스크롤이 생겼습니다");
      assert.ok(layout.historyScroll.w <= layout.historyScroll.cw + 1, "이력 문단이 가로로 넘칩니다");
      assert.ok(layout.headScroll.w <= layout.headScroll.cw + 1, "상태 한 줄이 가로로 넘칩니다");
      assert.ok(layout.boxScroll.w <= layout.boxScroll.cw + 1, "설정 상자가 가로로 넘칩니다");
      assert.equal(layout.overflow, "visible", "이력이 잘려 보입니다");
      assert.ok(layout.rect.left >= layout.boxRect.left - 0.5 && layout.rect.right <= layout.boxRect.right + 0.5, "이력이 설정 상자 밖으로 나갑니다");
      assert.ok(layout.rect.top >= 0 && layout.rect.bottom <= layout.viewportHeight, `이력이 화면 밖으로 나갑니다: ${JSON.stringify(layout.rect)}`);
      assert.ok(layout.boxRect.bottom <= layout.viewportHeight, "설정 상자가 화면 아래로 잘립니다");
      await expectText(run.page, "#b-cfg-health-history", /연결 실패 · 서버 오류/);
      await expectText(run.page, "#b-cfg-health-history", /표식 없음 · 장애 아님/);
    } finally {
      await run.close();
    }
  });
}
