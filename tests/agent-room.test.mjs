import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const agent = await readFile(new URL("../agent-chat.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const css = await readFile(new URL("../agent-chat.css", import.meta.url), "utf8");
const sw = await readFile(new URL("../sw.js", import.meta.url), "utf8");
const version = JSON.parse(await readFile(new URL("../version.json", import.meta.url), "utf8"));

function extractFn(name) {
  const start = agent.indexOf("function " + name + "(");
  assert.ok(start >= 0, `${name} 함수를 찾지 못했습니다`);
  const open = agent.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < agent.length; i += 1) {
    if (agent[i] === "{") depth += 1;
    else if (agent[i] === "}") {
      depth -= 1;
      if (depth === 0) return agent.slice(start, i + 1);
    }
  }
  throw new Error(`${name} 함수 본문이 닫히지 않았습니다`);
}

function makeRoomRender(initial) {
  const source =
    extractFn("esc") + "\n" + extractFn("safeUrl") + "\n" +
    extractFn("emptyStateHTML") + "\n" + extractFn("agentChatFailReason") + "\n" +
    extractFn("agentChatTime") + "\n" + extractFn("agentChatKstParts") + "\n" +
    extractFn("agentChatDayKeyIso") + "\n" + extractFn("agentChatDateLabel") + "\n" +
    extractFn("agentChatItemTs") + "\n" + extractFn("agentChatIsCleared") + "\n" +
    extractFn("agentChatClearedHTML") + "\n" +
    extractFn("agentRoomSpeakerMeta") + "\n" + extractFn("agentRoomTargetLabel") + "\n" +
    extractFn("agentRoomItemHTML") + "\n" + extractFn("agentRoomListHTML") + "\n" +
    extractFn("agentRoomHTML") + "\n" +
    "var AGENT_CHAT_MAX = 100;\n" +
    "var agentChatClearedAt = " + JSON.stringify((initial && initial.clearedAt) || 0) + ";\n" +
    "var agentRoom = " + JSON.stringify({ loaded: true, loading: false, at: 0, items: [], readCursors: {}, error: "", ...initial }) + ";\n" +
    "\nreturn { agentRoomSpeakerMeta: agentRoomSpeakerMeta, agentRoomItemHTML: agentRoomItemHTML, agentRoomListHTML: agentRoomListHTML, agentRoomHTML: agentRoomHTML };";
  return new Function(source)();
}

test("HTML 에 2분할 전환 버튼(3자 대화방 · 핫딜 검증)과 대상 선택 칩이 있다", () => {
  const board = html.slice(html.indexOf('id="agent-chat-board"'), html.indexOf('id="live-log"'));
  assert.match(board, /data-ac-mode="room"[^>]*>.*3자 대화방/);
  assert.match(board, /data-ac-mode="hotdeal"[^>]*>.*핫딜 검증/);
  assert.match(board, /id="agent-room-targets"/);
  for (const target of ["all", "pickle", "muse", "agy"]) {
    assert.match(board, new RegExp(`data-ac-target="${target}"`), `대상 칩 ${target} 누락`);
  }
  assert.match(css, /\.agent-chat-modes/);
  assert.match(css, /\.agent-room-targets/);
  assert.match(css, /\.render-chat-bubble-agy/);
});

test("브라우저 코드에 API 키·비밀값이 없고 agent-room 엔드포인트만 사용한다", () => {
  assert.doesNotMatch(agent, /X-API-Key|BRIDGE_SECRET|OFFICE_STATUS_KEY/);
  assert.match(agent, /\/api\/agent-room\/messages\?limit=/);
  assert.match(agent, /\/api\/agent-room\/post/);
});

test("캐시 버전 gc · sw v 쌍 정책이 일치한다", () => {
  assert.match(html, new RegExp(`agent-chat\\.js\\?v=${version.stamp}gc${version.gc}`));
  assert.match(sw, new RegExp(`CACHE_PREFIX \\+ "v${version.gc + 100}"`));
});

test("3자 대화방 말풍선 렌더링·화자 구분·대상 배지·XSS 방어를 검증한다", () => {
  const { agentRoomListHTML, agentRoomHTML } = makeRoomRender({
    items: [
      {
        seq: 1, id: "arm_1", thread_id: "t1", from: "agy", to: "pickle",
        message: "v3 HTML 반영 부탁해 <script>alert(1)</script>",
        ref_url: "https://desktop-kq9ec87.tail4470b9.ts.net/outputs/v3.html",
        hop: 1, created_at: "2026-12-10T15:50:00+09:00",
      },
      {
        seq: 2, id: "arm_2", thread_id: "t1", from: "pickle", to: "all",
        message: "반영 끝! 확인해줘",
        ref_url: "javascript:alert(1)",
        hop: 2, created_at: "2026-12-10T15:51:00+09:00",
      },
      {
        seq: 3, id: "arm_3", thread_id: "t1", from: "muse", to: "agy",
        message: "검수 통과했습니다",
        ref_url: "",
        hop: 3, created_at: "2026-12-10T15:52:00+09:00",
      },
      {
        seq: 4, id: "arm_4", thread_id: "t1", from: "user", to: "all",
        message: "셋 다 고생했어!",
        ref_url: "",
        hop: 0, created_at: "2026-12-10T15:53:00+09:00",
      },
    ],
  });

  const out = agentRoomListHTML([
    { seq: 1, id: "arm_1", from: "agy", to: "pickle", message: "v3 HTML 반영 부탁해 <script>alert(1)</script>", ref_url: "https://example.com/v3.html", created_at: "2026-12-10T15:50:00+09:00" },
    { seq: 2, id: "arm_2", from: "pickle", to: "all", message: "반영 끝", ref_url: "javascript:alert(1)", created_at: "2026-12-10T15:51:00+09:00" },
    { seq: 3, id: "arm_3", from: "muse", to: "agy", message: "검수 통과", ref_url: "", created_at: "2026-12-10T15:52:00+09:00" },
    { seq: 4, id: "arm_4", from: "user", to: "all", message: "고생했어!", ref_url: "", created_at: "2026-12-10T15:53:00+09:00" },
  ]);

  assert.match(out, /아기 \(AGY\)/);
  assert.match(out, /피클 · 본폰 자비스/);
  assert.match(out, /메타 뮤즈/);
  assert.match(out, /gc-user-bubble/);
  assert.match(out, /@피클/);
  assert.match(out, /@전체/);
  assert.match(out, /@아기/);
  assert.match(out, /https:\/\/example\.com\/v3\.html/);
  assert.doesNotMatch(out, /<script>/);
  assert.doesNotMatch(out, /javascript:alert/);

  const full = agentRoomHTML();
  assert.match(full, /2026년 12월 10일/);
});

test("모드 전환 비동기 가드 · 429 안내 · 핫딜 진입 · 배지 CSS 명시도를 검증한다", () => {
  const pollRepliesFn = extractFn("pollAgentChatReplies");
  const loadChatFn = extractFn("loadAgentChat");
  const sendRoomFn = extractFn("sendAgentRoomMessage");
  const sendChatFn = extractFn("sendAgentChatMessage");
  const paintRoomFn = extractFn("paintAgentRoom");
  const initFn = extractFn("initAgentChat");

  assert.match(pollRepliesFn, /agentChatMode === "hotdeal"/);
  assert.match(loadChatFn, /agentChatMode === "hotdeal"/);
  assert.match(sendRoomFn, /agentChatViewOpen\(\)\s*&&\s*agentChatMode === "room"/);
  assert.match(sendRoomFn, /status === 429/);
  assert.match(sendChatFn, /agentChatViewOpen\(\)\s*&&\s*agentChatMode === "hotdeal"/);
  assert.match(paintRoomFn, /String\(it\.message \|\| ""\)\.trim\(\)/);
  assert.match(initFn, /dash-render-chat-open[\s\S]*?agentChatMode = "hotdeal"/);
  assert.match(css, /\.render-chat-turn \.gc-agent-bubble \.agent-room-to-badge/);
});
