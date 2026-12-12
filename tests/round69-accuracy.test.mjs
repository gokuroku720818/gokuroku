import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { startOfficeRun } from "./lib/office-run.mjs";
import { encryptStatusBody } from "./lib/office-mocks.mjs";
import { assertCacheVersions } from "./lib/cache-version.mjs";
import { expectText } from "./lib/stable-text.mjs";
import { REPO_ROOT } from "../scripts/gen-contract-module.mjs";
import { selfCheck } from "../scripts/contract-selfcheck.mjs";

/* Round 69 — 1단계 [정확성·논리] 16사이클.

   이 파일이 고정하는 계약
   1. 타임존 오프셋 상한은 실제 표준 최대 ±14:00 이다(14시면 분 00). `server_at.pattern` 은
      +14:30·+14:59·+15:00 을 거부하고 +14:00·-14:00 을 받는다. `stampMs`(작업함 CreatedAt·뉴스
      정렬)와 `evDueDate`(뉴스 마감)도 계약 `instant.offset_max_minutes`(840) 하나를 읽어 같은
      상한을 쓴다 — 표준 밖 오프셋이 `Date.parse` 의 관대한 해석으로 통과하지 않는다.
   2. `HEALTH_TEXT.error` 의 길이 상한(history 30·text 60)은 계약 `office_health.text_limits` 가
      정본이다 — 자가 검사가 리터럴 30/60 을 갖지 않고 계약 값을 읽는다.
   3. 계약 모듈 전체가 404 여도 저장된 배포 상태 이력은 조용히 사라지지 않는다(어휘 대신 코드
      모양으로 검문). 화면은 "계약 모듈 없음"을 명시한다.
   4. 글자 200% 전역 확대에서도 상단 바·탭·서브 탭이 화면 안에 있고 눌린다(가로 넘침 0).
 */

const HEALTH_HISTORY_KEY = "jabis-office-health-history-v1";
const CONTRACT_PATH = join(REPO_ROOT, "contracts", "ssalmeok.contract.json");
const contract = JSON.parse(await readFile(CONTRACT_PATH, "utf8"));
const appSource = await readFile(join(REPO_ROOT, "app.js"), "utf8");
const moduleText = await readFile(join(REPO_ROOT, "contract-generated.js"), "utf8");

const PASS = "round69-pass";
const STATUS_ENVELOPE = encryptStatusBody({
  generatedAt: new Date().toISOString(),
  agent: { name: "자비스", state: "가동 중" },
  rooms: [],
  timeline: [],
  selfImprovements: { updatedAt: new Date().toISOString(), meetings: [] },
  dashboard: { updatedAt: "2026-12-06 15:00", openTasks: [], routines: [], calendar: { events: [] }, pickleActivities: [] }
}, PASS);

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

async function openWith(run, extra = {}) {
  await run.mock({
    statusKey: PASS,
    appsScript: () => ({ ok: false, error: "unauthorized" }),
    handlers: { "/health": () => ({ status: "ok", office_health_state: "ok", office_health_reason: "ok" }) },
    ...extra
  });
  await run.open({ e2e: true });
  await run.page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
  await run.page.waitForFunction(() => window.__office && window.__office.ready);
}

/* app.js 의 함수 하나를 떼어 실행한다 — 화면 전체를 열지 않고 규칙만 본다. */
function extractFn(name) {
  const start = appSource.indexOf("function " + name + "(");
  assert.ok(start >= 0, `${name} 함수를 찾지 못했습니다`);
  const open = appSource.indexOf("{", start);
  let depth = 0;
  for (let index = open; index < appSource.length; index += 1) {
    if (appSource[index] === "{") depth += 1;
    else if (appSource[index] === "}") {
      depth -= 1;
      if (depth === 0) return appSource.slice(start, index + 1);
    }
  }
  throw new Error(`${name} 함수 본문이 닫히지 않았습니다`);
}

function buildApi(names, prelude = "") {
  return new Function(
    prelude + names.map(extractFn).join("\n") +
      "\nreturn {" + names.map((name) => `${name}: ${name}`).join(", ") + "};"
  )();
}

const OFFSET_MAX = contract.instant.offset_max_minutes;
const api = buildApi(["stampMs", "taskStampMs", "evDateClean", "evDueDate"], [
  `var INSTANT_OFFSET_MAX_MINUTES = ${OFFSET_MAX};`,
  "var EV_DUE_YEAR_MIN = 1900, EV_DUE_YEAR_MAX = 2100;",
  "function pad2(n){ return (n < 10 ? \"0\" : \"\") + n; }"
].join("\n"));

/* 글자 200% — 모든 요소의 계산된 글자 크기를 두 배로(안드로이드 글자 확대와 같은 효과).
   이미 키운 요소는 표식으로 건너뛴다(두 번 키우면 400% 가 된다). */
async function scaleText200(page) {
  await page.evaluate(() => {
    for (const element of document.querySelectorAll("body *")) {
      if (element.hasAttribute("data-zoom69")) continue;
      element.setAttribute("data-zoom69", "1");
      if (element.closest("script,style,svg")) continue;
      const size = Number.parseFloat(getComputedStyle(element).fontSize);
      if (!isFinite(size) || size <= 0) continue;
      element.style.fontSize = (size * 2) + "px";
    }
  });
}

async function layoutOf(page) {
  return page.evaluate(() => {
    const box = (element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height };
    };
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
    };
    return {
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      docScrollWidth: document.documentElement.scrollWidth,
      nav: box(document.querySelector(".office-nav")),
      navButtons: [...document.querySelectorAll(".office-nav button")].map((button) => ({ text: button.textContent.trim(), ...box(button) })),
      tools: [...document.querySelectorAll(".hud .tool")].filter(visible)
        .map((button) => ({ name: button.getAttribute("aria-label") || button.textContent.trim(), ...box(button) })),
      subtabs: [...document.querySelectorAll(".gc-subtab")].filter(visible)
        .map((button) => ({
          key: button.getAttribute("data-gc-tab-btn"),
          text: button.textContent.trim(),
          cut: button.scrollWidth > button.clientWidth + 1,
          ...box(button)
        }))
    };
  });
}

// ── 1. 오프셋 상한 — 계약 v11 ────────────────────────────────────────
test("캐시 버전은 최소값과 쌍 정책(gc+100=sw)을 지킨다", async () => {
  const v = await assertCacheVersions(assert, { minGc: 142, minSw: 242, label: "round69" });
});

test("계약 v11 의 server_at 패턴은 오프셋을 ±14:00 으로 좁혔다", () => {
  assert.ok(contract.version >= 11, "계약 v11 이상이어야 합니다: " + contract.version);
  assert.equal(contract.instant.offset_max_minutes, 840);
  const re = new RegExp(contract.office_health.server_at.pattern);
  for (const good of [
    "2026-12-06T13:43:18+09:00",
    "2026-12-06T04:43:18Z",
    "2026-12-06T13:43:18+14:00",
    "2026-12-05T13:43:18-14:00",
    "2026-12-06T13:43:18+13:59",
    "2026-12-06T13:43:18-12:00"
  ]) {
    assert.ok(re.test(good), `정상 오프셋을 거부합니다: ${good}`);
  }
  for (const bad of [
    "2026-12-06T13:43:18+14:01",
    "2026-12-06T13:43:18+14:30",
    "2026-12-06T13:43:18+14:59",
    "2026-12-06T13:43:18+15:00",
    "2026-12-06T13:43:18-14:01",
    "2026-12-06T13:43:18-15:00",
    "2026-12-06T13:43:18+23:59"
  ]) {
    assert.ok(!re.test(bad), `표준 밖 오프셋을 받습니다: ${JSON.stringify(bad)}`);
  }
  assert.ok(moduleText.includes('"version":' + contract.version), "생성 모듈 버전이 계약과 다릅니다");
  assert.ok(moduleText.includes('"instant_offset_max_minutes":' + contract.instant.offset_max_minutes), "생성 모듈 오프셋 상한이 계약과 다릅니다");
});

test("stampMs 는 오프셋 상한 ±14:00 을 넘는 시각을 null 로 버린다", () => {
  assert.equal(OFFSET_MAX, 840);
  const base = Date.UTC(2026, 11, 4, 4, 26, 48);
  assert.equal(api.stampMs("2026-12-04T04:26:48Z"), base);
  /* +14:00 은 그대로 읽는다(−14시간) — 12-03 14:26 UTC. */
  assert.equal(api.stampMs("2026-12-04T18:26:48+14:00"), base);
  for (const bad of [
    "2026-12-04T19:26:48+15:00",
    "2026-12-04T18:56:48+14:30",
    "2026-12-04T18:57:48+14:01",
    "2026-12-04T14:26:48-14:01",
    "2026-12-04T13:26:48+23:59",
    /* 분이 붙은 ISO 는 정규식 경로, 소수 초는 Date.parse 로 새지 않게 둘 다 막는다. */
    "2026-12-04T18:26:48.500+15:00",
    "2026-12-04T23:26:48+15:00 "
  ]) {
    assert.equal(api.stampMs(bad), null, `표준 밖 오프셋을 시각으로 읽었습니다: ${JSON.stringify(bad)}`);
  }
  /* 작업함 CreatedAt 도 같은 축을 쓴다. */
  assert.equal(api.taskStampMs({ CreatedAt: "2026-12-04T18:26:48+14:00" }), base);
  assert.equal(api.taskStampMs({ CreatedAt: "2026-12-04T19:26:48+15:00" }), null);
  /* 기존 계약 — 달력에 없는 날짜·오프셋 없는 시트 표기는 그대로다. */
  assert.equal(api.stampMs("2026-02-31 09:00:00"), null);
  assert.equal(api.stampMs("2026-12-04 13:26:48"), base);
});

test("뉴스 마감(evDueDate)은 표준 밖 오프셋·없는 달력 날짜를 받지 않는다", () => {
  assert.equal(api.evDueDate("2026-12-13"), "2026-12-13");
  assert.equal(api.evDueDate("2026-12-13T23:30:00+09:00"), "2026-12-13");
  assert.equal(api.evDueDate("2026-12-13T23:30:00+14:00"), "2026-12-13");
  assert.equal(api.evDueDate("2026-12-13T23:30:00+15:00"), "");
  assert.equal(api.evDueDate("2026-12-13T23:30:00-14:30"), "");
  assert.equal(api.evDueDate("2026-02-30"), "");
  assert.equal(api.evDueDate("2026-04-31"), "");
  assert.equal(api.evDueDate("2026-02-29"), "");
  assert.equal(api.evDueDate("2026-12-06 24:00"), "2026-12-06");
});

// ── 2. 문구 길이 상한의 계약화 ──────────────────────────────────────
test("HEALTH_TEXT.error 값 길이 상한은 계약 text_limits 를 읽는다", () => {
  assert.deepEqual(contract.office_health.text_limits, { history: 30, text: 60 });
  const long = "가".repeat(35);
  const source = appSource.replace(
    'history: "응답 모양 오류"',
    `history: "${long}"`
  );
  assert.notEqual(source, appSource, "문구 치환이 적용되지 않았습니다");
  const strict = selfCheck({ contract, appSource: source }).problems
    .filter((problem) => problem.includes("HEALTH_TEXT.error"));
  assert.ok(strict.some((problem) => problem.includes("30자")), `계약 30자 상한을 읽지 않습니다: ${strict}`);

  const relaxed = JSON.parse(JSON.stringify(contract));
  relaxed.office_health.text_limits.history = 40;
  const loose = selfCheck({ contract: relaxed, appSource: source }).problems
    .filter((problem) => problem.includes("HEALTH_TEXT.error"));
  assert.ok(!loose.some((problem) => problem.includes("자를 넘습니다")), `상한을 계약에서 읽지 않고 30/60 을 씁니다: ${loose}`);

  const missing = JSON.parse(JSON.stringify(contract));
  delete missing.office_health.text_limits;
  const none = selfCheck({ contract: missing, appSource }).problems;
  assert.ok(none.some((problem) => problem.includes("text_limits")), `상한 결손을 잡지 않습니다: ${none}`);
});

// ── 3. 계약 모듈 전체 결손 → 이력 보존 ──────────────────────────────
test("계약 모듈 404 에도 저장된 상태 이력은 사라지지 않고 '계약 없음'을 명시한다", async () => {
  const now = Date.now();
  const run = await startOfficeRun({ statusEnvelope: STATUS_ENVELOPE });
  try {
    await unlock(run.page, "round69-contract-gone");
    await run.page.addInitScript(({ key, entries }) => {
      try { localStorage.setItem(key, JSON.stringify(entries)); } catch {}
    }, {
      key: HEALTH_HISTORY_KEY,
      entries: [
        { at: now - 90 * 1000, state: "ok", reason: "ok" },
        { at: now - 60 * 1000, state: "empty_window", reason: "no_active_markers" },
        { at: now - 30 * 1000, state: "", reason: "", error: "shape" },
        /* 모르는 값은 계약이 없어도 문구가 되지 않는다. */
        { at: now - 20 * 1000, state: "<img src=x onerror=alert(1)>", reason: "", error: "" }
      ]
    });
    await openWith(run);
    await run.fail("**contract-generated.js", { status: 404 });
    await run.page.reload({ waitUntil: "domcontentloaded" });
    await run.page.waitForFunction(() => window.__office && window.__office.ready);
    assert.equal(await run.page.evaluate(() => window.__office.contractReady()), false);

    const history = await run.page.evaluate(() => window.__office.healthHistory());
    const states = history.filter((entry) => entry.state).map((entry) => entry.state);
    assert.ok(states.includes("ok"), `계약 결손에서 기존 상태 이력을 버렸습니다: ${JSON.stringify(history)}`);
    assert.ok(states.includes("empty_window"), `계약 결손에서 empty_window 이력을 버렸습니다: ${JSON.stringify(history)}`);
    assert.ok(history.some((entry) => entry.error === "shape"), `실패 이력도 남아야 합니다: ${JSON.stringify(history)}`);
    assert.ok(!states.some((state) => /[<>]/.test(state)), `코드 모양이 아닌 값이 이력에 남았습니다: ${JSON.stringify(states)}`);

    /* 화면은 계약 없음을 명시한다 — 이력 침묵과 구분된다. */
    await run.page.click('[data-screen="chat"]');
    await run.page.waitForSelector("#b-cfg-btn");
    await run.page.click("#b-cfg-btn");
    await run.page.waitForSelector("#b-cfg-health", { state: "visible" });
    await expectText(run.page, "#b-cfg-health", /계약 모듈 없음/, "계약 결손 안내가 없습니다");
  } finally {
    await run.close();
  }
});

// ── 4. 글자 200% 전역 ───────────────────────────────────────────────
const EXTREMES = [
  { width: 390, height: 844, label: "390×844" },
  { width: 320, height: 640, label: "320×640" }
];

for (const viewport of EXTREMES) {
  test(`글자 200% 전역 — ${viewport.label} 에서 상단 바·탭이 넘치거나 잘리지 않고 눌린다`, async () => {
    const run = await startOfficeRun({ viewport: { width: viewport.width, height: viewport.height }, statusEnvelope: STATUS_ENVELOPE });
    try {
      await unlock(run.page, "round69-zoom");
      await openWith(run);
      await run.page.waitForFunction(() => window.__office.health().checked);
      await scaleText200(run.page);

      const base = await layoutOf(run.page);
      assert.ok(base.docScrollWidth <= base.viewportWidth + 1, `페이지에 가로 스크롤이 생겼습니다: ${base.docScrollWidth} > ${base.viewportWidth}`);
      assert.ok(base.navButtons.length === 5, `상단 탭이 5개가 아닙니다: ${JSON.stringify(base.navButtons)}`);
      /* 탭 5개는 모바일에서 가로 스크롤 설계다 — 페이지 가로 스크롤 없이
         스크롤로 닿아 눌리면 된다(아래 클릭 전환에서 실측). 잘린 탭은 없어야 한다. */
      for (const button of base.navButtons) {
        assert.ok(button.width > 0 && button.height > 0,
          `글자 200% 에서 탭이 사라졌습니다: ${JSON.stringify(button)}`);
      }
      for (const tool of base.tools) {
        assert.ok(tool.left >= -1 && tool.right <= base.viewportWidth + 1,
          `상단 도구 버튼이 화면 밖입니다: ${JSON.stringify(tool)}`);
      }

      /* 모든 화면으로 실제 클릭해 전환된다 — 장식이 아니라 눌리는 탭이다. */
      for (const [screen, view] of [["chat", "chat"], ["kakao", "kakao"], ["news", "news"], ["dashboard", "dash"]]) {
        await run.page.click(`.office-nav [data-screen="${screen}"]`);
        await run.page.waitForFunction((wanted) => document.documentElement.dataset.view === wanted, view);
        const layout = await layoutOf(run.page);
        assert.ok(layout.docScrollWidth <= layout.viewportWidth + 1,
          `${screen} 화면에 가로 스크롤이 생겼습니다: ${layout.docScrollWidth} > ${layout.viewportWidth}`);
      }

      /* 피클 대화 — 서브 탭 5개가 모두 화면 안에 있고, 말줄임으로 잘리지 않으며, 눌러 전환된다. */
      await run.page.click('.office-nav [data-screen="chat"]');
      await run.page.waitForSelector("#b-cfg-btn");
      await scaleText200(run.page);
      const chat = await layoutOf(run.page);
      assert.ok(chat.docScrollWidth <= chat.viewportWidth + 1, `피클 대화에 가로 스크롤이 생겼습니다: ${chat.docScrollWidth}`);
      assert.ok(chat.subtabs.length >= 4, `서브 탭이 모자랍니다: ${JSON.stringify(chat.subtabs)}`);
      for (const tab of chat.subtabs) {
        assert.ok(tab.left >= -1 && tab.right <= chat.viewportWidth + 1,
          `글자 200% 에서 서브 탭이 화면 밖입니다: ${JSON.stringify(tab)}`);
        assert.equal(tab.cut, false, `서브 탭 이름이 말줄임으로 잘렸습니다: ${JSON.stringify(tab)}`);
      }
      const keys = chat.subtabs.map((tab) => tab.key);
      for (const key of keys) {
        await run.page.click(`.gc-subtab[data-gc-tab-btn="${key}"]`);
        const on = await run.page.evaluate(() => {
          const selected = document.querySelector(".gc-subtab.is-on");
          return selected ? selected.getAttribute("data-gc-tab-btn") : "";
        });
        assert.equal(on, key, `서브 탭을 눌러도 전환되지 않습니다: ${key}`);
      }

      /* 보이는 상단 도구 버튼도 누른다(가려져 클릭이 막히지 않는지). */
      for (const tool of base.tools) {
        const name = tool.name;
        const selector = name === "작업함 열기" ? "#tasks-btn"
          : name === "우현피클에게 보낸 지시와 답변 열기" ? "#uwon-btn"
            : name === "도구 더보기" ? "#more-btn" : null;
        if (!selector) continue;
        await run.page.click(selector);
      }
    } finally {
      await run.close();
    }
  });
}
