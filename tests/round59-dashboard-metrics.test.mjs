import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { chromium } from "playwright";
import { encryptStatusBody, mockOfficeRoutes, httpReply } from "./lib/office-mocks.mjs";
import { expectText, expectTextGone } from "./lib/stable-text.mjs";
import { startStatusServer } from "./lib/status-server.mjs";
import { assertCacheVersions } from "./lib/cache-version.mjs";
import { checkGenerated } from "../scripts/gen-contract-module.mjs";
import { REPO_ROOT } from "../scripts/contract-selfcheck.mjs";

/* Round 59 — ⚙️ 정기 자동화 카드의 회차 숫자(시도·건너뜀·초).

   릴레이 워커가 `state/last_run.json` 에 남기는 `attempts`·`budget_skips`·`elapsed_seconds` 를
   스냅샷(`⚙️-자동화-상태-스냅샷`)이 `routines[].last_metrics` 로 옮기고, 백엔드
   (`/api/office/automations`)가 숫자만 걸러 내보낸다. 이 파일은 **화면까지 도착해 실제로 그려지는지**,
   그리고 숫자가 아닌 값이 와도 화면이 거짓 숫자를 만들지 않는지를 실측한다.

   Round 58 의 약점이 "성공 회차 숫자는 남지만 대시보드가 그 필드를 쓰는지는 범위 밖"이었다.
   Round 59 는 그 마지막 칸을 닫는다.
 */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");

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

test("자동화 카드는 회차 숫자를 그릴 자리와 이스케이프를 갖는다", () => {
  const paint = bodyOf(app, "function paintRoutines");
  assert.match(paint, /autoMetricsText\(row\.last_metrics\)/, "last_metrics 를 읽는다");
  assert.match(paint, /rt-metrics/, "숫자 전용 자리");
  assert.match(css, /\.rt-metrics \{/);
  const helper = bodyOf(app, "function autoMetricsText");
  assert.match(helper, /typeof n !== "number"/, "숫자 타입을 확인한다(Number(null)===0 방지)");
  assert.match(helper, /isFinite\(n\)/, "NaN·Infinity 를 거른다");
  /* 라벨은 헬퍼 밖 생성 모듈(`contract-generated.js`)에 한 번만 있다 — 본문에는 키만 있다(Round 63). */
  const labels = checkGenerated(REPO_ROOT).payload.auto_metric_labels;
  assert.deepEqual(labels, [["attempts", "시도"], ["budget_skips", "건너뜀"], ["elapsed_seconds", "초"]]);
});

test("런타임 변경에 맞춰 캐시 버전이 올라갔다", async () => {
  await assertCacheVersions(assert, { minGc: 132, minSw: 232, label: "round59" });
  assert.match(html, /⚙️ 정기 자동화 가동 현황/);
});

/* ── 실측(e2e) ─────────────────────────────────────────────────── */

const TEST_PASS = "round59-metrics-pass";
const STATUS_ENVELOPE = encryptStatusBody(
  {
    generatedAt: new Date().toISOString(),
    agent: { name: "자비스", state: "가동 중" },
    rooms: [],
    timeline: [],
    selfImprovements: { updatedAt: new Date().toISOString(), meetings: [] },
    dashboard: {
      updatedAt: "2026-12-06 08:08",
      openTasks: [],
      routines: [],
      calendar: { events: [] },
      pickleActivities: []
    }
  },
  TEST_PASS
);

const AUTOMATIONS = {
  ok: true,
  configured: true,
  updated_at: "2026-12-06 08:08:45",
  routines: [
    {
      name: "📋 Pickle Office 작업함 릴레이 워커",
      schedule: "5분마다",
      state: "on",
      last_run_at: "2026-12-06 08:04",
      last_result: "failed",
      last_metrics: { attempts: 3, budget_skips: 0, elapsed_seconds: 41.6 },
      safe_run: false,
      run_key: "",
      history: [{ at: "2026-12-06 08:04", result: "failed", note: "시트 읽기 실패(rate_limited)" }]
    },
    {
      name: "🌅 출근 전 모닝 브리핑",
      schedule: "매일 08:00",
      state: "on",
      last_run_at: "2026-12-06 08:01",
      last_result: "ok",
      last_metrics: { attempts: 1, elapsed_seconds: 38 },
      safe_run: false,
      run_key: "",
      history: [{ at: "2026-12-06 08:01", result: "ok", note: "38s" }]
    },
    {
      name: "깨진 숫자 자동화",
      schedule: "매일 09:00",
      state: "on",
      last_run_at: "2026-12-06 09:00",
      last_result: "ok",
      last_metrics: { attempts: true, budget_skips: "2", elapsed_seconds: 1000000000 },
      safe_run: false,
      run_key: "",
      history: []
    },
    {
      name: "숫자 없는 자동화",
      schedule: "매일 10:00",
      state: "on",
      last_run_at: "2026-12-06 10:00",
      last_result: "ok",
      safe_run: false,
      run_key: "",
      history: []
    }
  ]
};

const VIEWPORTS = [
  { width: 390, height: 844, label: "모바일" },
  { width: 1440, height: 900, label: "데스크톱" }
];

async function rowTexts(page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll("#dash-routine-list .rt-row")).map((row) => ({
      name: (row.querySelector(".nm")?.textContent || "").trim(),
      text: row.textContent || "",
      metrics: (row.querySelector(".rt-metrics")?.textContent || "").trim()
    }))
  );
}

for (const viewport of VIEWPORTS) {
  test(`${viewport.label} — 마지막 실행 옆에 시도·건너뜀·초를 숫자로 그린다`, async () => {
    const { server, url } = await startStatusServer(STATUS_ENVELOPE);
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport, serviceWorkers: "block" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    try {
      await mockOfficeRoutes(page, {
        statusKey: TEST_PASS,
        automations: AUTOMATIONS,
        events: { ok: true, configured: true, updated_at: "", items: [], counts: {}, owners: {} },
        appsScript: () => ({ ok: false, error: "unauthorized" })
      });
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await page.evaluate(() => {
        sessionStorage.setItem("jabis-office-google-session", "round59-metrics-token");
        sessionStorage.setItem("jabis-office-pass", "google-session");
      });
      await page.reload({ waitUntil: "networkidle" });
      await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));

      await expectText(page, "#dash-routine-list", /릴레이 워커/);
      await expectText(page, "#dash-routine-list", /시도 3/);
      await expectText(page, "#dash-routine-list", /건너뜀 0/);
      await expectText(page, "#dash-routine-list", /41\.6초/);

      const rows = await rowTexts(page);
      const relay = rows.find((row) => row.name.includes("릴레이 워커"));
      assert.ok(relay, "릴레이 워커 행이 없습니다");
      assert.equal(relay.metrics, "시도 3 · 건너뜀 0 · 41.6초");
      assert.match(relay.text, /실패/, "결과 문구와 함께 그린다");

      const briefing = rows.find((row) => row.name.includes("모닝 브리핑"));
      assert.equal(briefing.metrics, "시도 1 · 38초", "초는 소수 한 자리로 정리한다");

      const broken = rows.find((row) => row.name.includes("깨진 숫자"));
      assert.equal(broken.metrics, "", "bool·문자열·거대값은 그리지 않는다");
      assert.doesNotMatch(broken.text, /시도 0|시도 1|1000000000/);

      const empty = rows.find((row) => row.name.includes("숫자 없는"));
      assert.equal(empty.metrics, "", "숫자가 없으면 자리도 없다");

      assert.deepEqual(errors, [], `화면 오류: ${errors.join(" | ")}`);
    } finally {
      await context.close();
      await browser.close();
      await new Promise((resolve) => server.close(resolve));
    }
  });
}

test("자동화 조회가 실패해도 숫자 자리는 조용히 비어 있다", async () => {
  const { server, url } = await startStatusServer(STATUS_ENVELOPE);
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    await mockOfficeRoutes(page, {
      statusKey: TEST_PASS,
      automations: httpReply({ ok: false, error: "boom" }, { status: 500 }),
      events: { ok: true, configured: true, updated_at: "", items: [], counts: {}, owners: {} }
    });
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => {
      sessionStorage.setItem("jabis-office-google-session", "round59-metrics-token");
      sessionStorage.setItem("jabis-office-pass", "google-session");
    });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
    /* 조회가 실패하면 그릴 숫자가 없다 — 잠금 해제 뒤 잠시 기다려도 '시도 N'이 나타나지 않아야 한다. */
    await expectTextGone(page, "#dash-routine-list", /시도 \d/, { timeout: 900 });
  } finally {
    await page.close();
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
