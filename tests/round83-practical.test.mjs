/* Round 83 — 3단계 [실전성·완성도] 16사이클 (화면 저장소 쪽).

   왜 이 파일이 필요한가
   Round 82 까지 `/health` 의 기동 워밍(`state_key_warm`)은 사유 코드만 실었고, 화면은 그 값을
   읽지 않았다. 볼트 토큰이 잘못되거나 저장소 이름이 틀려 워밍이 실패해도 대시보드는 "배포 상태
   정상"만 보여 주었고, 무엇을 고쳐야 하는지는 서버 로그를 열어야 알 수 있었다. 같은 사유를
   통합 리포트(`state_e2e_report.py`)는 자기 목록으로, 백엔드는 자기 코드로 해석해 세 표면이
   서로 다른 말을 할 수 있었다.

   이 파일이 고정하는 계약
   1. 사유 → 조치 코드 표는 계약 v19 `office_health.state_key_warm` 하나다. 생성 모듈이 그 표를
      그대로 싣고, 화면 문구 표(`HEALTH_TEXT.warm`)의 키가 계약 조치 코드와 **정확히** 같다.
   2. `repo_access_error` → `check_repo_access` 안내가 설정 줄과 헤더 배지에 실제로 뜬다.
   3. 부분 실패(`ok true`·`failed > 0`)도 조용히 지나가지 않는다(계약 `partial_action`).
   4. 계약 표 밖의 사유·조치 코드는 그리지 않는다(모르는 코드가 문구가 되지 않게).
   5. 정상 워밍은 화면을 채우지 않는다(안내가 늘 떠 있으면 경보가 아니다).
*/

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { startOfficeRun } from "./lib/office-run.mjs";
import { REPO_ROOT } from "../scripts/gen-contract-module.mjs";

const CONTRACT_PATH = join(REPO_ROOT, "contracts", "ssalmeok.contract.json");
const contract = JSON.parse(await readFile(CONTRACT_PATH, "utf8"));
const appSource = await readFile(join(REPO_ROOT, "app.js"), "utf8");
const WARM = contract.office_health.state_key_warm;
const ACTION_CODES = WARM.action_codes;

/* 화면 문구 표의 키 — `HEALTH_TEXT.warm` 블록의 키만 읽는다(다른 블록의 `warmFailed` 등 제외). */
function warmTextKeys() {
  const start = appSource.indexOf("warm: {");
  assert.ok(start > 0, "HEALTH_TEXT.warm 블록이 없습니다");
  const end = appSource.indexOf("},\n    warmFailed:", start);
  assert.ok(end > start, "HEALTH_TEXT.warm 블록의 끝을 찾지 못했습니다");
  const body = appSource.slice(start, end);
  return [...body.matchAll(/^\s{6}([a-z_]+):/gm)].map((match) => match[1]);
}

async function openWith(run, warm) {
  await run.mock({
    statusKey: "round83-practical",
    appsScript: () => ({ ok: false, error: "unauthorized" }),
    handlers: {
      "/health": () => ({
        status: "ok",
        office_health_state: "ok",
        office_health_reason: "ok",
        office_health_at: new Date().toISOString(),
        features: ["office_round83", "office_warm_action_contract_round83"],
        state_key_warm: warm
      })
    }
  });
  await run.page.addInitScript(() => {
    try {
      sessionStorage.setItem("jabis-office-google-session", "round83-token");
      sessionStorage.setItem("jabis-office-pass", "google-session");
    } catch {
      /* 저장소가 막힌 화면 — 잠금으로 남는다. */
    }
  });
  await run.open({ e2e: true });
  await run.page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
  await run.page.waitForFunction(() => window.__office && window.__office.ready);
  await run.page.waitForFunction(() => window.__office.health().checked);
  /* 설정 상자는 피클 대화 화면 안에 있다 — 열고 한 번 그린 뒤에 읽는다. */
  await run.page.click('[data-screen="chat"]');
  await run.page.waitForSelector("#b-cfg-btn");
  await run.page.click("#b-cfg-btn");
  await run.page.waitForSelector("#b-cfg-warm", { state: "attached" });
}

async function warmLine(run) {
  return run.page.evaluate(() => {
    const el = document.getElementById("b-cfg-warm");
    return { text: el ? el.textContent : null, hidden: el ? el.hidden : null };
  });
}

test("계약 v19 의 조치 표가 생성 모듈·화면 문구와 같은 어휘다", () => {
  assert.equal(contract.version, 19, "계약 버전이 v19 가 아닙니다");
  assert.deepEqual(WARM.reasons.sort(), ["", "branch_missing", "fetch_failed", "obsidian_disabled",
    "repo_access_error", "state_missing"].sort());
  for (const [reason, action] of Object.entries(WARM.actions)) {
    assert.ok(ACTION_CODES.includes(action), `${reason} → ${action} 가 action_codes 밖입니다`);
  }
  assert.ok(ACTION_CODES.includes(WARM.partial_action), "partial_action 이 action_codes 밖입니다");
  const keys = warmTextKeys();
  /* `none` 은 그릴 문구가 없다(정상). 나머지 조치 코드는 모두 한 문장씩 있어야 한다. */
  const expected = ACTION_CODES.filter((code) => code !== "none").sort();
  assert.deepEqual(keys.sort(), expected,
    `HEALTH_TEXT.warm 키와 계약 action_codes 가 다릅니다: ${keys} vs ${expected}`);
});

test("repo_access_error — 설정 줄과 헤더 배지가 저장소 권한을 짚어 준다", async () => {
  const run = await startOfficeRun();
  const errors = [];
  run.page.on("pageerror", (error) => errors.push(error.message));
  try {
    await openWith(run, {
      attempted: true, ok: false, sources: 0, missing: 0, failed: 5, attempts: 0,
      reason: "repo_access_error", partial: false, action: "check_repo_access",
      at: "2026-12-07T10:40:00+09:00"
    });
    const health = await run.page.evaluate(() => window.__office.health());
    assert.equal(health.warm.reason, "repo_access_error");
    assert.equal(health.warm.action, "check_repo_access");
    const line = await warmLine(run);
    assert.equal(line.hidden, false, "워밍 실패 안내가 숨겨져 있습니다");
    assert.match(line.text, /저장소 접근 권한/);
    assert.match(line.text, /볼트 상태 감시 실패/);
    const badge = await run.page.evaluate(() => document.getElementById("badge").textContent.trim());
    assert.equal(badge, "볼트 점검", `배지가 워밍 실패를 알리지 않습니다: ${badge}`);
    assert.deepEqual(errors, []);
  } finally {
    await run.close();
  }
});

test("부분 실패(ok true·failed 1)도 '일부 실패'로 드러난다", async () => {
  const run = await startOfficeRun();
  try {
    await openWith(run, {
      attempted: true, ok: true, sources: 4, missing: 0, failed: 1, attempts: 2,
      reason: "", partial: true, action: "check_network",
      at: "2026-12-07T10:40:00+09:00"
    });
    const health = await run.page.evaluate(() => window.__office.health());
    assert.equal(health.warm.partial, true);
    const line = await warmLine(run);
    assert.equal(line.hidden, false, "부분 실패가 화면에 보이지 않습니다");
    assert.match(line.text, /볼트 상태 일부 실패/);
    assert.match(line.text, /GitHub 연결/);
    const badge = await run.page.evaluate(() => document.getElementById("badge").textContent.trim());
    assert.equal(badge, "볼트 점검");
  } finally {
    await run.close();
  }
});

test("정상 워밍과 '볼트에 없는 파일'(missing)은 조용하다", async () => {
  const run = await startOfficeRun();
  try {
    await openWith(run, {
      attempted: true, ok: true, sources: 4, missing: 1, failed: 0, attempts: 1,
      reason: "", partial: false, action: "none",
      at: "2026-12-07T10:40:00+09:00"
    });
    const line = await warmLine(run);
    assert.equal(line.hidden, true, `정상인데 안내가 떠 있습니다: ${line.text}`);
    const badge = await run.page.evaluate(() => document.getElementById("badge").textContent.trim());
    assert.notEqual(badge, "볼트 점검");
  } finally {
    await run.close();
  }
});

test("계약 표 밖의 사유·조치 코드는 값이 되지 않고 '응답 이상'으로만 경고한다", async () => {
  const run = await startOfficeRun();
  const errors = [];
  run.page.on("pageerror", (error) => errors.push(error.message));
  try {
    await openWith(run, {
      attempted: true, ok: false, sources: 0, missing: 0, failed: 5, attempts: 1,
      /* 백엔드 오타·낡은 배포를 흉내 낸다 — 사유도 조치도 표 밖이다. */
      reason: "made_up_reason", partial: false, action: "made_up_action",
      at: "2026-12-07T10:40:00+09:00"
    });
    const health = await run.page.evaluate(() => window.__office.health());
    assert.equal(health.warm.reason, "", "표 밖 사유가 화면 값이 되었습니다");
    assert.equal(health.warm.action, "", "표 밖 조치 코드가 화면 값이 되었습니다");
    const line = await warmLine(run);
    /* Round 84 — 예전에는 모르는 코드를 만나면 안내를 통째로 숨겼다. 그러면 '표 밖 코드를 보내는
       배포'가 화면에서는 '정상'과 같아진다. 이제 값은 버리되(위 두 단언) 모양이 틀렸다는 사실은
       '응답 이상'으로 남긴다 — 모르는 코드를 문구로 옮기지는 않는다. */
    assert.equal(line.hidden, false, "모양 오류를 조용히 숨겼습니다");
    assert.match(line.text, /볼트 상태 응답 이상/, line.text);
    assert.doesNotMatch(line.text, /made_up/, "모르는 코드가 문구가 되었습니다");
    assert.deepEqual(errors, []);
  } finally {
    await run.close();
  }
});
