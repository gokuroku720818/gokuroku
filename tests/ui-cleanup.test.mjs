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
