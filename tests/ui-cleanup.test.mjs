import test from "node:test";
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";

/* 2026-12-04 이지우 님 요청 4건 계약.
   ① 자가발전 회의록·시스템 UI 제거 ② 화면 잠금 버튼만 제거(접속 인증 잠금은 유지)
   ③ 비서실 캐릭터 그림·픽셀 아바타·스프라이트 제거 ④ 자비스 사진 교체(assets/jarvis-avatar.jpg) */

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
const sw = await readFile(new URL("../sw.js", import.meta.url), "utf8");

test("자가발전 회의록·시스템 UI 는 화면과 코드에서 제거됐다", () => {
  assert.doesNotMatch(html, /selfdev-btn/, "상단 자가발전 버튼");
  assert.doesNotMatch(app, /자가발전 회의록|selfdevHTML|selfdevMeetings|sd-meet/, "자가발전 패널 코드");
  assert.doesNotMatch(css, /\.sd-meet|\.sd-notes/, "자가발전 패널 스타일");
});

test("화면 잠금 버튼은 없고, 접속 인증 잠금은 그대로다", () => {
  assert.doesNotMatch(html, /id="lock-btn"/, "수동 잠금 버튼");
  assert.doesNotMatch(app, /lock-btn/, "잠금 버튼 핸들러");
  /* 잠금 화면·세션 검증은 남아 있어야 한다 */
  assert.match(html, /class="lock-screen" id="lock-screen"/);
  assert.match(app, /function showLock\(/);
  assert.match(app, /function verifyPass\(/);
  assert.match(app, /document\.documentElement\.classList\.add\("locked"\)/);
});

test("비서실 캐릭터 그림을 그리지 않는다(픽셀 스프라이트·아바타 캔버스 제거)", () => {
  assert.doesNotMatch(app, /drawChar\(/, "캐릭터 스프라이트 그리기 호출");
  assert.doesNotMatch(app, /drawBubble\(/, "캐릭터 말풍선 그리기 호출");
  assert.doesNotMatch(app, /paintAvatarCanvas|id="p-avatar"/, "비서실 픽셀 아바타 캔버스");
  assert.doesNotMatch(app, /drawAvatar3D\(g, 0, 0/, "패널 아바타 3D 그리기");
});

test("자비스 아이콘은 첨부 사진이고, 오프라인 캐시에도 들어간다", async () => {
  const info = await stat(new URL("../assets/jarvis-avatar.jpg", import.meta.url));
  assert.ok(info.size > 10_000, "자비스 사진 파일이 저장소에 있어야 합니다");
  assert.match(app, /JARVIS_AVATAR = "assets\/jarvis-avatar\.jpg"/);
  assert.match(app, /class="p-avatar-img" src="' \+ esc\(JARVIS_AVATAR\)/, "자비스 프로필은 사진");
  assert.match(app, /p-avatar-initial/, "다른 비서는 글자 표식만");
  assert.match(sw, /"\.\/assets\/jarvis-avatar\.jpg"/, "sw.js ASSETS 등록");
});

test("버전 상향이 index.html·sw.js 에서 함께 이뤄진다", () => {
  const htmlV = html.match(/styles\.css\?v=([0-9a-z]+)/);
  const swV = sw.match(/styles\.css\?v=([0-9a-z]+)/);
  assert.ok(htmlV && swV && htmlV[1] === swV[1], "index.html 과 sw.js 의 ?v= 가 같아야 합니다");
  assert.match(sw, /var CACHE = CACHE_PREFIX \+ "v\d+";/);
  assert.match(sw, new RegExp(`app\\.js\\?v=${htmlV[1]}`));
});

/* ---------- Round 29 정리: 자가발전·외부 모델 캐릭터가 남아 있지 않은가 ---------- */

test("자가발전 회의·스케줄러·코드 자동수정 흔적이 저장소에 남아 있지 않다", async () => {
  const { existsSync } = await import("node:fs");
  const { readFile } = await import("node:fs/promises");
  const root = new URL("../", import.meta.url);
  assert.equal(existsSync(new URL("selfdev/", root)), false, "selfdev/ 가 아직 있습니다");
  for (const doc of [
    "docs/security/selfdev-safety.md",
    "docs/superpowers/specs/2026-12-01-selfdev-safety-design.md",
    "docs/superpowers/specs/2026-12-02-pickle-council-design.md"
  ]) assert.equal(existsSync(new URL(doc, root)), false, doc + " 가 아직 있습니다");
  const stub = await readFile(new URL("scripts/validate-selfdev-input.mjs", root), "utf8");
  assert.match(stub, /selfdev_removed/, "폐기 안내 스텁이 아닙니다");
  assert.doesNotMatch(stub, /readFile|argv\[2\]|spawn/, "검증기가 아직 입력을 처리합니다");
});

test("외부 모델·부서 캐릭터와 방이 앱에서 사라지고 피클(자비스)·대표실만 남는다", () => {
  for (const name of ["gemini", "groq", "claude", "chatgpt", "research", "comms", "lounge", "care"]) {
    assert.doesNotMatch(app, new RegExp(`"${name}"`), `${name} 캐릭터/방 참조가 남아 있습니다`);
  }
  for (const fn of ["noticeEngineName", "modelLabelHTML", "BRAIN_MEMBERS"]) {
    assert.equal(app.includes(fn), false, `${fn} 가 남아 있습니다`);
  }
  assert.match(app, /id: "jarvis"[^]*?room: "ceo"/);
  assert.equal((app.match(/var AGENTS = \[/g) || []).length, 1);
  assert.match(app, /var MAP = \{\s*ceo:/);
  assert.doesNotMatch(html, /gemini_model|groq_model/);
  assert.match(html, /\?v=\d{8}gc\d+/);
  assert.match(sw, /var CACHE = CACHE_PREFIX \+ "v\d+";/);
});

test("오피스 대화는 피클 한 사람만 부른다 (8인 페르소나·모델 선택기 없음)", () => {
  assert.doesNotMatch(app, /직설적이고 장난기|차분하고 신중한 조언자|현실적인 해결사/,
    "제거한 다중 페르소나 프롬프트가 남아 있습니다");
  assert.doesNotMatch(app, /openrouter|nemotron|command-a|cerebras/i, "공급자 이름이 화면 코드에 남아 있습니다");
  assert.match(app, /api\/office\/chat/);
  /* 한 사람(피클) 대화는 채팅 라우트 하나로만 — NDJSON 그룹 스트림 헬퍼는 Round 42 에서 제거됐다. */
  assert.doesNotMatch(app, /streamGroupChat/);
});
