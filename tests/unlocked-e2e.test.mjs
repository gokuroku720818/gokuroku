import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, pbkdf2Sync, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { officeUrl } from "./lib/office-page.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const TEST_PASS = "test-e2e-pass";
const KAKAO_NOW = Date.now();
const KAKAO_MESSAGES = [
  { id: "in-1", room: "아내♥", sender: "아내♥", msg: "저녁에 조금 늦어", isGroupChat: false, ts: "", received_at: new Date(KAKAO_NOW - 7200 * 1000).toISOString(), received_ms: KAKAO_NOW - 7200 * 1000 },
  { id: "in-2", room: "아내♥", sender: "아내♥", msg: "집에 오는 길에 우유 사다 줘", isGroupChat: false, ts: "", received_at: new Date(KAKAO_NOW - 5400 * 1000).toISOString(), received_ms: KAKAO_NOW - 5400 * 1000 },
  { id: "in-3", room: "친가", sender: "어머니", msg: "주말에 집에 오니?", isGroupChat: true, ts: "", received_at: new Date(KAKAO_NOW - 3600 * 1000).toISOString(), received_ms: KAKAO_NOW - 3600 * 1000 },
  { id: "in-4", room: "처가댁", sender: "장모님", msg: "다음 주 생신 잊지 않았지", isGroupChat: true, ts: "", received_at: new Date(KAKAO_NOW - 1800 * 1000).toISOString(), received_ms: KAKAO_NOW - 1800 * 1000 }
];
/* 메모리 버퍼 밖(지난 날) 대화 — include_archive/before 페이징용 */
const KAKAO_OLD_MESSAGES = [
  { id: "in_old_1", room: "친가", sender: "어머니", msg: "지난주에 보낸 김치 먹었니", isGroupChat: true, ts: "", received_at: new Date(KAKAO_NOW - 5 * 86400 * 1000).toISOString(), received_ms: KAKAO_NOW - 5 * 86400 * 1000, source: "archive" }
];

/* 서버가 들고 있는 발신 이력(읽기 전용 프록시 /api/office/kakao/outbox 가 돌려준다) */
const KAKAO_OUTBOX = [
  { id: "kb_e2e_old", room: "아내♥", msg: "우유 사 갈게", status: "delivered", attempts: 1, created_at: new Date(KAKAO_NOW - 4800 * 1000).toISOString(), created_ms: KAKAO_NOW - 4800 * 1000, finished_at: new Date(KAKAO_NOW - 4700 * 1000).toISOString(), error: "" },
  { id: "kb_e2e_fail", room: "친가", msg: "이번 주말에 갈게", status: "failed", attempts: 3, created_at: new Date(KAKAO_NOW - 4200 * 1000).toISOString(), created_ms: KAKAO_NOW - 4200 * 1000, finished_at: new Date(KAKAO_NOW - 4100 * 1000).toISOString(), error: "no_session_for_room" }
];
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png"
};

function encryptStatusFixture(payload, password = TEST_PASS) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const iter = 150000;
  const key = pbkdf2Sync(password, salt, iter, 32, "sha256");
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plaintext = JSON.stringify(payload);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return {
    v: 1,
    alg: "AES-GCM-256",
    kdf: "PBKDF2-SHA256",
    iter,
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    ct: ct.toString("base64"),
    generatedAt: payload.generatedAt
  };
}

function buildDummyStatus() {
  const now = new Date().toISOString();
  return {
    generatedAt: now,
    agent: { name: "자비스", state: "가동 중" },
    agents: [
      { id: "jarvis", name: "자비스", role: "비서실장", room: "ceo" },
      { id: "research", name: "리서치 비서", role: "자료조사", room: "research" },
      { id: "comms", name: "일정 비서", role: "일정·통신", room: "comms" },
      { id: "care", name: "케어 비서", role: "지원·케어", room: "lounge" },
      { id: "gemini", name: "제미나이 Pro", role: "수석 전략 고문", room: "research" },
      { id: "groq", name: "그록 120B", role: "레드팀 고문", room: "lounge" },
      { id: "claude", name: "클로드", role: "전제·리스크 고문", room: "research" },
      { id: "chatgpt", name: "챗GPT", role: "실행 정리 고문", room: "lounge" }
    ],
    rooms: [
      { id: "ceo", name: "① 대표실", icon: "👔", status: "active", statusLabel: "가동 중", now: "업무 조율 중", tasks: [], logs: [], outputs: [] },
      { id: "research", name: "② 리서치·자료조사실", icon: "📊", status: "active", statusLabel: "조사 중", now: "시장 지표 확인", tasks: [], logs: [], outputs: [] },
      { id: "comms", name: "③ 일정·통신실", icon: "📅", status: "scheduled", statusLabel: "대기", now: "일정 점검", tasks: [], logs: [], outputs: [] },
      { id: "lounge", name: "④ 휴게실", icon: "☕", status: "standby", statusLabel: "충전", now: "휴식 중", tasks: [], logs: [], outputs: [] }
    ],
    timeline: [
      { time: "09:00", room: "research", text: "테스트 현황 점검 완료" }
    ],
    dashboard: {
      updatedAt: "2026-12-01 13:13",
      blog: {
        todayViews: 20,
        yesterdayViews: 58,
        searchShare: "90.0%",
        daumShare: "10.0%",
        updatedAt: "2026-12-01 13:13",
        dailyTrend: [
          { date: "11/24", views: 41 }, { date: "11/25", views: 73 }, { date: "11/26", views: 92 },
          { date: "11/27", views: 73 }, { date: "11/28", views: 73 }, { date: "11/29", views: 50 },
          { date: "11/30", views: 58 }, { date: "12/01", views: 20 }
        ],
        topPosts: [
          { title: "인공눈물 비교", views: 12 },
          { title: "유산균 비교", views: 3 }
        ],
        rankings: ["테스트 키워드 1위", "테스트 키워드 2위"]
      },
      youtube: {
        views28d: "1.1천회",
        subscribers: "4명",
        topShorts: [{ title: "테스트 쇼츠 A", views: 967 }, { title: "테스트 쇼츠 B", views: 36 }]
      },
      market: {
        date: "2026-12-01 (11/30 마감)",
        indices: [{ name: "S&P 500", value: "7,344.73" }, { name: "나스닥", value: "24,479.21" }],
        watchlist: [{ name: "SK하이닉스", value: "1,237,000원" }, { name: "엔비디아", value: "$152.55" }],
        summary: "테스트 증시 요약 문장"
      },
      openTasks: [
        { title: "테스트 결정기한 항목", status: "기한 임박", due: "12/03", tone: "warn" },
        { title: "테스트 대기 항목", status: "대기", due: "12/11", tone: "todo" }
      ],
      routines: [
        { name: "테스트 아침 브리핑", schedule: "매일 08:00", state: "on" },
        { name: "테스트 자가발전", schedule: "3시간마다", state: "paused" }
      ],
      /* 📱 폰 피클 활동 내역 — 본폰 피클이 올리는 비식별 요약(최근 3건 + 오래된 1건) */
      pickleActivities: [
        { time: "2026-12-04 09:12", title: "카톡 요약 전송", summary: "다락방피시방 1시간 요약을 보냈어요", status: "done" },
        { time: "2026-12-04 08:40", title: "모닝 브리핑 정리", summary: "증시·일정 브리핑을 정리했어요", status: "running" },
        { time: "2026-12-03 22:05", title: "옵시디언 야간 정제", summary: "노트 3건을 정리했어요", status: "skipped" },
        { time: "2026-12-03 21:00", title: "<img src=x onerror=alert(1)>", summary: "<script>bad()</script>", status: "failed" }
      ]
    },
    selfImprovements: {
      updatedAt: now,
      meetings: [
        {
          round: 1,
          title: "테스트 자가발전 회차",
          startedAt: now,
          finishedAt: now,
          agenda: "잠금 해제 후 UI 검증",
          participants: [{ name: "제미나이", model: "gemini-3.8-flash" }],
          summary: ["모의 현황 복호화 성공"],
          decisions: [{ what: "E2E 스모크 검증", file: "tests/unlocked-e2e.test.mjs", criteria: "콘솔 에러 0건" }],
          commits: ["0000000"],
          notes: "### 테스트 회의록\n- 정상 복호화 확인"
        }
      ]
    }
  };
}

async function startFixtureServer() {
  const envelope = JSON.stringify(encryptStatusFixture(buildDummyStatus()));
  const server = createServer(async (req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    if (pathname === "/data/status.enc.json") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(envelope);
      return;
    }
    const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const file = normalize(join(root, relative));
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    try {
      const body = await readFile(file);
      res.writeHead(200, { "content-type": mime[extname(file)] || "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404).end("not found");
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}

async function setupMockRoutes(page, extraTasks = [], options = {}) {
  /* options.readViaPost — Apps Script에 POST 읽기 목록(action:"list")이 배포된 상태를 흉내 낸다.
     options.postReadBroken — POST 읽기가 실패하는 상태(클라이언트 폴백 확인용). */
  const seen = { get: [], post: [], kakao: [] };
  const tasks = [
    {
      Id: 101,
      Task: "모의 작업함 테스트 항목",
      Room: "research",
      Status: "done",
      Reply: "테스트 확인 완료",
      Result: "결과물 본문",
      CreatedAt: "2026-12-01 09:00:00",
      UpdatedAt: "2026-12-01 09:05:00"
    },
    ...extraTasks
  ];
  let flakyPostFailed = false;
  await page.route("https://script.google.com/**", async route => {
    const req = route.request();
    const u = new URL(req.url());
    const cb = u.searchParams.get("callback");
    const pw = u.searchParams.get("pw") || "";
    let payload;
    if (req.method() === "POST") {
      let body = {};
      try { body = JSON.parse(req.postData() || "{}"); } catch {}
      seen.post.push({ url: req.url(), body });
      if (body.action === "list") {
        if (options.readViaPost === "broken") payload = { ok: false, error: "unknown_action" };
        else if (options.readViaPost === "flaky" && !flakyPostFailed) {
          /* 첫 POST 읽기만 네트워크 단절로 끊는다 — 서버가 POST를 모르는 것과 구분해야 한다. */
          flakyPostFailed = true;
          seen.flaky = (seen.flaky || 0) + 1;
          await route.abort("failed");
          return;
        }
        else if (options.readViaPost && body.pw === TEST_PASS) payload = { ok: true, tasks, read_via: "post" };
        else payload = { ok: false, error: "unauthorized" };
      } else {
        payload = body.pw === TEST_PASS ? { ok: true, id: 102 } : { ok: false, error: "unauthorized" };
      }
    } else {
      seen.get.push({ url: req.url() });
      payload = pw === TEST_PASS
        ? Object.assign({ ok: true, tasks }, options.readViaPost ? { read_via: "post" } : {})
        : { ok: false, error: "unauthorized" };    }
    const json = JSON.stringify(payload);
    if (cb) {
      await route.fulfill({ status: 200, contentType: "application/javascript; charset=utf-8", body: `${cb}(${json});` });
    } else {
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: json
      });
    }
  });
  await page.route("https://ai-debate-room-us.onrender.com/**", async route => {
    const req = route.request();
    const pathname = new URL(req.url()).pathname;
    if (pathname.endsWith("/api/office/council")) {
      const ndjson = [
        JSON.stringify({
          type: "context", category: "research", full_council: false, search_count: 1, obsidian_count: 0,
          participants: [
            { speaker: "research", name: "리서치", role: "자료 조사", emoji: "🔎", model: "gemini-3.8-flash" },
            { speaker: "gemini", name: "제미나이", role: "전략 설계", emoji: "💎", model: "gemini-3.7-pro" },
            { speaker: "groq", name: "그록", role: "허점 반박", emoji: "⚡", model: "openai/gpt-oss-120b (high)" }
          ]
        }),
        JSON.stringify({ type: "thinking", speaker: "research", name: "리서치", role: "자료 조사", emoji: "🔎" }),
        JSON.stringify({ type: "reply", speaker: "research", name: "리서치", role: "자료 조사", emoji: "🔎", model: "gemini-3.8-flash", text: "리서치 팩트 확인 완료" }),
        JSON.stringify({ type: "reply", speaker: "gemini", name: "제미나이", role: "전략 설계", emoji: "💎", model: "gemini-3.7-pro", text: "제미나이 전략 초안 제안" }),
        JSON.stringify({ type: "reply", speaker: "groq", name: "그록", role: "허점 반박", emoji: "⚡", model: "openai/gpt-oss-120b (high)", text: "그록 현실성 반박 제시" }),
        JSON.stringify({
          type: "verdict", speaker: "pickle", name: "피클", role: "비서실장 · 최종 결재", emoji: "🥒",
          model: "gemini-3.8-pro", text: "피클 최종 결재 보고서 본문입니다.",
          crux: "초기 실행 범위 확정", action_task: "블로그 1주차 초안 작성해줘"
        }),
        JSON.stringify({ type: "done", participants: 3, category: "research" })
      ].join("\n") + "\n";
      await route.fulfill({
        status: 200,
        contentType: "application/x-ndjson; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: ndjson
      });
      return;
    }
    if (pathname.endsWith("/api/office/group-chat")) {
      /* 📚 옵시디언 검색방(mode:"obsidian") — 검색 결과 context → 단일 답변 reply → done */
      let chatBody = {};
      try { chatBody = JSON.parse(req.postData() || "{}"); } catch {}
      if (chatBody.mode === "obsidian") {
        const notes = [
          { path: "10_Projects/광주 여행 코스.md", title: "광주 여행 코스", reference: "[[광주 여행 코스]]", score: 42 },
          { path: "00_Inbox/주말 계획.md", title: "주말 계획", reference: "[[주말 계획]]", score: 31 }
        ];
        const ndjson = [
          JSON.stringify({ type: "context", mode: "obsidian", search_count: 0, obsidian_count: notes.length, notes }),
          JSON.stringify({
            type: "reply", speaker: "obsidian", name: "옵시디언", role: "볼트 검색", emoji: "📚",
            provider: "gemini", model: "gemini-4-hydrogen",
            text: "무등산 코스 노트를 찾았습니다.\n주말 오전 출발을 추천합니다.\n참고 노트: [[광주 여행 코스]]",
            notes
          }),
          JSON.stringify({ type: "done", mode: "obsidian", participants: 1 })
        ].join("\n") + "\n";
        await route.fulfill({
          status: 200,
          contentType: "application/x-ndjson; charset=utf-8",
          headers: { "access-control-allow-origin": "*" },
          body: ndjson
        });
        return;
      }
      const ndjson = [
        JSON.stringify({ type: "context", search_count: 0, obsidian_count: 0, participants: [] }),
        ...["jarvis","research","comms","care","gemini","groq","claude","chatgpt"].map(speaker => JSON.stringify({ type: "reply", speaker, name: speaker, role: "test", emoji: "🤖", text: speaker + " 응답", model: "test-model" })),
        JSON.stringify({ type: "done", participants: 8 })
      ].join("\n") + "\n";
      await route.fulfill({
        status: 200,
        contentType: "application/x-ndjson; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: ndjson
      });
      return;
    }
    if (pathname.endsWith("/api/office/kakao/status")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({
          ok: true, inbound_count: KAKAO_MESSAGES.length, max_inbound: 200,
          outbox_counts: { pending: 1, claimed: 0, delivered: 2, failed: 0 },
          known_rooms: ["아내♥", "친가", "처가댁"], allowed_rooms: [], max_msg_chars: 4000
        })
      });
      return;
    }
    if (pathname.endsWith("/api/office/kakao/outbox")) {
      /* 읽기 전용 발신 이력 — 선점(claim)하는 /api/kakao/outbox 와 다른 계약 */
      const params = new URL(req.url()).searchParams;
      const room = params.get("room") || "";
      const status = params.get("status") || "";
      let list = KAKAO_OUTBOX;
      if (room) list = list.filter(o => o.room === room);
      if (status) list = list.filter(o => o.status === status);
      seen.kakao.push({ url: req.url(), method: "GET" });
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ ok: true, room: room || null, count: list.length, limit: 100, counts: { pending: 0, claimed: 0, delivered: 1, failed: 1 }, items: list })
      });
      return;
    }
    if (pathname.endsWith("/api/office/kakao/inbox")) {
      const params = new URL(req.url()).searchParams;
      const room = params.get("room") || "";
      const before = Number(params.get("before") || 0);
      seen.kakao.push({ url: req.url(), method: "GET" });
      if (before) {
        /* 위로 더 — 지난 날 아카이브에서 이어 읽는 페이지 */
        const older = KAKAO_OLD_MESSAGES.filter(m => (!room || m.room === room) && m.received_ms < before);
        await route.fulfill({
          status: 200,
          contentType: "application/json; charset=utf-8",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify({ ok: true, room: room || null, count: older.length, limit: 300, has_more: false, source: "memory+archive", messages: older })
        });
        return;
      }
      const list = room ? KAKAO_MESSAGES.filter(m => m.room === room) : KAKAO_MESSAGES;
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ ok: true, room: room || null, count: list.length, limit: 300, has_more: room === "친가", source: "memory+archive", messages: list })
      });
      return;
    }
    if (pathname.endsWith("/api/office/kakao/send")) {
      let sendBody = {};
      try { sendBody = JSON.parse(req.postData() || "{}"); } catch {}
      seen.kakao.push({ url: req.url(), method: "POST", body: sendBody });
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ ok: true, id: "kb_e2e_1", status: "pending", room: sendBody.room, created_at: new Date().toISOString() })
      });
      return;
    }
    if (pathname.endsWith("/api/office/chat")) {
      seen.kakao.push({ url: req.url(), method: "POST" });
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({
          ok: true, round: 1, search_count: 0, obsidian_count: 0,
          replies: [
            { speaker: "gemini", name: "제미나이 Pro", model: "gemini-3.8-pro", text: "제미나이 1차 정리입니다." },
            { speaker: "groq", name: "그록 120B", model: "openai/gpt-oss-120b", text: "**요약** 주말 방문 이야기입니다.\n- 어머니께 주말 방문 여부를 답장해야 합니다." }
          ]
        })
      });
      return;
    }
    if (pathname.endsWith("/api/office/save-obsidian")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({
          ok: true,
          committed: true,
          path: "00_Inbox/2026-12-03 모의 작업함 결과물.md",
          filename: "모의 작업함 결과물.md",
          html_url: "https://github.com/gokuroku720818/obsidian-vault/blob/main/00_Inbox/test.md"
        })
      });
      return;
    }
    if (pathname.endsWith("/api/office/news-analyses")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({
          ok: true,
          configured: true,
          updated_at: options.emptyNews ? "" : "2026-12-04 09:40:00",
          items: options.emptyNews ? [] : [
            {
              period: "1w", label: "1주일", title: "이번 주 뉴스 종합",
              range_start: "2026-11-28", range_end: "2026-12-04", created_at: "2026-12-04 09:30:00",
              model: "gemini-3.8-pro", markdown: "## 한 줄 결론\n- 반도체 수요가 강합니다.\n\n## 핵심 흐름\n- HBM 증설"
            },
            {
              period: "3m", label: "3개월", title: "3개월 뉴스",
              range_start: "2026-09-06", range_end: "2026-12-04", created_at: "2026-12-04 09:31:00",
              model: "", markdown: "## 요약\n- 3개월 흐름"
            }
          ]
        })
      });
      return;
    }
    if (pathname.endsWith("/api/office/market-quotes")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({
          ok: true,
          provider: "테스트 시세",
          updatedAt: "2026-12-01T13:13:00+09:00",
          indices: [
            { name: "S&P 500", value: 7344.73, currency: "USD" },
            { name: "나스닥", value: 24479.21, currency: "USD" }
          ],
          watchlist: [
            { name: "SK하이닉스", value: 1237000, currency: "KRW" },
            { name: "엔비디아", value: 152.55, currency: "USD" }
          ],
          availableCounts: { indices: 2, watchlist: 2 }
        })
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ ok: true, pin_required: false, pin_valid: true, gemini_model: "gemini-3.8-pro", groq_model: "openai/gpt-oss-120b (high)", status_key: TEST_PASS })
    });
  });
  /* 테스트 origin은 Google OAuth 허용 목록에 없다. GSI 스크립트는 빈 스텁으로 대체한다. */
  await page.route("https://accounts.google.com/**", route => route.fulfill({
    status: 200, contentType: "text/javascript; charset=utf-8", body: "/* gsi stubbed */"
  }));
  return seen;
}

let sharedServer = null;
let sharedUrl = "";
let sharedBrowser = null;

before(async () => {
  const started = await startFixtureServer();
  sharedServer = started.server;
  /* 내부 제어 훅은 e2e 표시를 붙인 테스트 화면에서만 쓴다(navigator.webdriver 아님). */
  sharedUrl = officeUrl(started.url, { e2e: true });
  sharedBrowser = await chromium.launch({ headless: true });
});

after(async () => {
  if (sharedBrowser) await sharedBrowser.close();
  if (sharedServer) await new Promise(resolve => sharedServer.close(resolve));
});

async function openContext(viewport = { width: 1280, height: 800 }, extraTasks = [], options = {}) {
  const context = await sharedBrowser.newContext({ viewport, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  const seen = await setupMockRoutes(page, extraTasks, options);
  /* 잠금 화면은 요청을 보내지 않는다 — `networkidle` 의 500ms 대기는 테스트 47개에 23초를
     더했다. 문서 준비(DOMContentLoaded)만 기다리고, 데이터는 `unlockPage` 가 기다린다. */
  await page.goto(sharedUrl, { waitUntil: "domcontentloaded" });
  return { context, page, errors, seen };
}

/* 노드 쪽 기록(가로챈 요청)이 조건을 만족할 때까지 잠깐 기다린다 — 고정 대기보다 덜 흔들린다. */
async function until(check, timeoutMs = 4000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (check()) return true;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return check();
}

async function unlockPage(page) {
  /* 잠금 화면은 PIN 입력란 대신 Google 로그인 버튼만 남았다(e5cd790).
     앱은 Google 로그인 콜백(`office-google-authenticated`)을 받으면 **페이지를 새로고침하지 않고**
     세션을 확인해 잠금을 푼다. 예전 테스트는 세션을 심고 새로고침해 문서를 두 번 받았는데,
     그 두 번째 load 가 e2e 실행 시간의 큰 몫이었다. 지금은 실제 로그인 흐름과 같은 이벤트를
     보낸다 — 문서는 한 번만 받고, 테스트가 미리 건 `page.route` 도 요청 시점에 그대로 적용된다. */
  const locked = await page.evaluate(() => document.documentElement.classList.contains("locked"));
  if (locked) {
    await page.evaluate(() => {
      sessionStorage.setItem("jabis-office-google-session", "e2e-google-token");
      sessionStorage.setItem("jabis-office-pass", "google-session");
      window.dispatchEvent(new Event("office-google-authenticated"));
    });
  }
  await page.waitForFunction(() => !document.documentElement.classList.contains("locked"));
  await page.waitForFunction(() => window.__office && window.__office.loadState().mode === "live");
  await page.waitForSelector("#boot", { state: "detached" });
}

test("관제 대시보드가 KPI·추이·체크리스트·정기 자동화를 현황 값으로 그린다", async () => {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    const { context, page, errors } = await openContext(viewport);
    try {
      await unlockPage(page);
      /* 성장 추이·경제 지표 카드는 제거됐다(작업함 Id 45) — 나머지 카드가 현황 값으로 그려지는지만 본다. */
      const dash = await page.evaluate(() => {
        const text = id => (document.getElementById(id) || {}).textContent || "";
        return {
          view: document.documentElement.dataset.view,
          homeVisible: !document.getElementById("work-home").hidden,
          blogKpi: !!document.getElementById("kpi-blog") || !!document.getElementById("dash-blog-views"),
          openCount: text("dash-open-count"),
          openSub: text("dash-open-sub"),
          routineCount: text("dash-routine-count"),
          updated: text("dash-updated"),
          tasks: document.querySelectorAll("#dash-open-tasks li").length,
          warnTasks: document.querySelectorAll("#dash-open-tasks li.warn").length,
          routines: document.querySelectorAll("#dash-routine-list li").length,
          paused: document.querySelectorAll("#dash-routine-list .st.paused").length,
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
        };
      });

      assert.equal(dash.view, "dash", "기본 화면은 대시보드여야 합니다");
      assert.equal(dash.homeVisible, true);
      assert.equal(dash.blogKpi, false, "블로그 오늘 조회수 KPI 는 완전히 제거되어야 합니다");
      assert.equal(dash.openCount, "2건");
      assert.match(dash.openSub, /1건/);
      assert.equal(dash.routineCount, "가동 1건");
      assert.match(dash.updated, /13:13/);
      assert.equal(dash.tasks, 2);
      assert.equal(dash.warnTasks, 1, "기한 임박 항목에 경고 표시가 있어야 합니다");
      assert.equal(dash.routines, 2);
      assert.equal(dash.paused, 1);
      assert.equal(await page.locator("#dash-growth, #dash-market").count(), 0, "제거한 카드가 남아 있습니다");
      assert.ok(dash.overflow <= 1, `가로 넘침 ${dash.overflow}px`);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
});

test("🎁 경품 이벤트 카드 — 필터·상태 칩·⟳ 시트 동기화 접수 (모바일 390×844)", async () => {
  const { context, page, errors, seen } = await openContext({ width: 390, height: 844 });
  try {
    /* 카드가 읽는 응답 구조를 그대로 고정한다 — items·counts·owners·updated_at. */
    await page.route("https://ai-debate-room-us.onrender.com/api/office/events", route => route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({
        ok: true,
        configured: true,
        updated_at: "2026-12-04 09:10",
        source: "Events!A1:Z200",
        items: [
          { id: "1", owner: "우현", event: "환경 퀴즈", deadline: "2026-12-09", draw_date: "2026-12-11", status: "발표대기", link: "https://form.naver.com/x", note: "온누리상품권", updated_at: "" },
          { id: "2", owner: "오공", event: "만족도 조사", deadline: "2026-12-04", draw_date: "2026-12-18", status: "응모완료", link: "https://survey.example/y", note: "", updated_at: "" },
          { id: "3", owner: "오공", event: "과거 응모", deadline: "", draw_date: "2026-12-02", status: "당첨", link: "", note: "", updated_at: "" }
        ],
        counts: { "응모완료": 1, "발표대기": 1, "당첨": 1, "미당첨": 0 },
        owners: { "오공": 2, "우현": 1 }
      })
    }));
    await unlockPage(page);
    await page.waitForFunction(() => document.querySelectorAll("#dash-events-list .ev-row").length === 3);
    assert.match(await page.textContent("#dash-events-note"), /2026-12-04 09:10/, "기준 시각(시트 동기화 시각)을 보인다");

    /* 담당 필터 — 전체 3건 → 오공 2건 → 전체 복귀. */
    await page.click('[data-ev-owner="오공"]');
    await page.waitForFunction(() => document.querySelectorAll("#dash-events-list .ev-row").length === 2);
    await page.click('[data-ev-owner="all"]');
    await page.waitForFunction(() => document.querySelectorAll("#dash-events-list .ev-row").length === 3);

    /* 상태 칩 — 누르면 걸리고, 다시 누르면 풀린다. */
    await page.click('[data-ev-status="응모완료"]');
    await page.waitForFunction(() => {
      const text = document.getElementById("dash-events-list").textContent;
      return /만족도 조사/.test(text) && !/환경 퀴즈/.test(text);
    });
    await page.click('[data-ev-status="응모완료"]');
    await page.waitForFunction(() => document.querySelectorAll("#dash-events-list .ev-row").length === 3);

    /* ⟳ — 카드 다시 읽기 + 시트 동기화(safe_run 키 events)를 작업함으로 접수한다. */
    await page.click("#dash-events-refresh");
    const accepted = await until(() =>
      seen.post.some(post => /"task":"\[서브봇\] RUN events"/.test(JSON.stringify(post.body)))
    );
    assert.ok(accepted, "⟳ 가 [서브봇] RUN events 행을 접수해야 합니다");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("✕ 취소 버튼은 모바일 작업함에서도 확인 단계를 밟는다(미발송)", async () => {
  const { context, page, errors, seen } = await openContext({ width: 390, height: 844 }, [
    { Id: 201, Task: "모의 대기 작업", Room: "research", Status: "pending", CreatedAt: "2026-12-04 09:00:00", UpdatedAt: "2026-12-04 09:00:00" }
  ]);
  try {
    await unlockPage(page);
    await page.click("#dash-tasks-btn");
    await page.waitForSelector("#panel-body [data-task='201']");
    const btn = page.locator("[data-task-cancel='201']");
    assert.equal(await btn.count(), 1, "대기 행에 취소 버튼이 보인다");
    await btn.click();
    await page.waitForFunction(() => {
      const b = document.querySelector("[data-task-cancel='201']");
      return b && /정말 취소\?/.test(b.textContent || "");
    });
    /* 첫 클릭은 확인만 한다 — TASK_CANCEL 행을 만들지 않았는지 Node 쪽 기록으로 고정. */
    const posted = await until(() => seen.post.some(post => /TASK_CANCEL/.test(JSON.stringify(post.body))));
    assert.equal(posted, false, "확인 단계에서는 아무것도 보내지 않는다");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("상단 내비게이션이 대시보드·피클 대화·뉴스를 독립 전환한다", async () => {
  const { context, page, errors } = await openContext();
  try {
    await unlockPage(page);
    await page.click('[data-screen="chat"]');
    await page.waitForFunction(() => document.documentElement.dataset.view === "chat");
    await page.waitForSelector("#panel-body .gc-workflow, #panel-body .gc-quick, #panel-body .gc-msg-card");
    assert.equal(await page.locator("#work-home").isVisible(), false);
    assert.equal(await page.locator("#dash-news").isVisible(), false);
    assert.equal(await page.locator("#panel").isVisible(), true);

    await page.click('[data-screen="news"]');
    await page.waitForFunction(() => document.documentElement.dataset.view === "news");
    assert.equal(await page.locator("#dash-news").isVisible(), true);
    assert.equal(await page.locator("#work-home").isVisible(), false);
    assert.equal(await page.locator("#panel").isVisible(), false);

    await page.click('[data-screen="dashboard"]');
    await page.waitForFunction(() => document.documentElement.dataset.view === "dash");
    assert.equal(await page.locator("#work-home").isVisible(), true);
    assert.equal(await page.locator("#dash-news").isVisible(), false);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});


test("📱 폰 피클 활동 내역 카드가 최신순·상태 배지로 그리고 값을 이스케이프한다", async () => {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    const { context, page, errors } = await openContext(viewport);
    try {
      await unlockPage(page);
      await page.waitForFunction(() => document.querySelectorAll("#dash-pickle-acts-list li").length === 4);
      const card = await page.evaluate(() => {
        const items = Array.from(document.querySelectorAll("#dash-pickle-acts-list li"));
        return {
          titles: items.map(li => (li.querySelector(".ttl") || {}).textContent || ""),
          badges: items.map(li => (li.querySelector(".dash-badge") || {}).textContent || ""),
          whens: items.map(li => (li.querySelector(".dash-due") || {}).textContent || ""),
          tone: items.map(li => li.className),
          injected: document.querySelectorAll("#dash-pickle-acts-list img, #dash-pickle-acts-list script").length,
          tag: (document.getElementById("dash-pickle-acts-tag") || {}).textContent || "",
          note: (document.getElementById("dash-pickle-acts-note") || {}).textContent || ""
        };
      });
      assert.deepEqual(card.titles, ["카톡 요약 전송", "모닝 브리핑 정리", "옵시디언 야간 정제", "<img src=x onerror=alert(1)>"]);
      assert.deepEqual(card.badges, ["완료", "진행 중", "건너뜀", "실패"]);
      assert.deepEqual(card.whens, ["12/04 09:12", "12/04 08:40", "12/03 22:05", "12/03 21:00"]);
      assert.match(card.tone[1], /info/);
      assert.match(card.tone[3], /warn/);
      assert.equal(card.injected, 0, "활동 제목·요약의 HTML이 주입되면 안 됩니다");
      assert.equal(card.tag, "4건");
      assert.match(card.note, /최근 4건/);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
});

test("대시보드 빠른 실행 버튼이 작업함 패널과 피클 대화 화면을 연다", async () => {
  const { context, page, errors } = await openContext();
  try {
    await unlockPage(page);
    await page.click("#dash-tasks-btn");
    await page.waitForSelector("#panel-body [data-task='101']");
    await page.keyboard.press("Escape");
    await page.click("#home-work-btn");
    await page.waitForSelector("#panel-body #gc-form #gc-input");
    assert.equal(await page.locator("#panel-body #b-thread-wrap").count(), 1);
    assert.equal(await page.locator("#dash-brain-btn, #b-form, #b-send").count(), 0, "브레인 자문실 UI가 남아 있습니다");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("unlocked office decrypts fixture status, renders canvas, and opens panels cleanly on desktop and mobile", async () => {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    const { context, page, errors } = await openContext(viewport);
    try {
      await unlockPage(page);

      const canvasBox = await page.locator("#office").boundingBox();
      assert.ok(canvasBox && canvasBox.width <= 2 && canvasBox.height <= 2,
        "내부 캔버스는 렌더러 호환용으로만 남고 화면에는 맵이 노출되지 않아야 합니다");
      assert.ok(await page.locator("#stage").count() === 1);
      assert.equal(await page.locator('[data-screen="chat"]').count(), 1);
      assert.equal(await page.locator('[data-screen="news"]').count(), 1);

      await page.click("#tasks-btn");
      await page.waitForSelector("#panel-body [data-task='101']");
      assert.equal(await page.locator("#brain-btn, #debate-btn, #mode-btn").count(), 0);
      assert.equal(await page.locator("#route-hint").count(), 0);
      assert.equal(await page.locator("#mstatus button[data-ms='brain'], #mstatus button[data-ms='debate']").count(), 0);

      if (viewport.width === 390) {
        await page.click("#p-close");
        const roomButtons = await page.locator("#mstatus button[data-ms='room']").count();
        assert.equal(roomButtons, 0, "정리된 부서 방 버튼이 남아 있습니다");
        assert.equal(await page.locator("#mstatus button[data-ms='debate']").count(), 0);
      }

      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
});

test("화면 밖 스테이지에서는 캔버스 루프가 돌지 않고, 다시 보이면 재개된다", async () => {
  const { context, page, errors } = await openContext();
  try {
    const lockedStats = await page.evaluate(() => window.__office.stats());
    assert.equal(lockedStats.animating, false);

    await unlockPage(page);
    /* 맵이 1×1로 숨겨진 지금 UI에서는 잠금 해제 뒤에도 프레임을 그리지 않는다. */
    await page.waitForTimeout(300);
    const hiddenStats = await page.evaluate(() => window.__office.stats());
    const hiddenBox = await page.locator("#stage").boundingBox();
    assert.ok(hiddenBox && hiddenBox.width <= 2 && hiddenBox.height <= 2, "스테이지는 화면 밖 1×1이어야 합니다");
    assert.equal(hiddenStats.animating, false, "숨겨진 스테이지는 렌더 루프를 돌리지 않아야 합니다");
    assert.equal(hiddenStats.frames, 0, "숨겨진 스테이지에서 프레임이 그려졌습니다");

    /* 스테이지가 화면에 보이는 상태가 되면(크기 변화) 루프가 살아난다. */
    await page.addStyleTag({
      content: ".stage.legacy-render-host { position: fixed !important; left: 0 !important; top: 0 !important; flex: 0 0 auto !important; width: 320px !important; height: 220px !important; min-width: 0 !important; min-height: 0 !important; max-width: none !important; max-height: none !important; opacity: 1 !important; }"
    });
    await page.waitForFunction(() => window.__office.stats().frames > 0, null, { timeout: 5000 });
    const visibleStats = await page.evaluate(() => window.__office.stats());
    assert.equal(visibleStats.animating, true, "보이는 스테이지에서는 렌더 루프가 돌아야 합니다");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("하단 지시창은 피클 대화 방으로 넘겨 작업함에 접수한다", async () => {
  const { context, page, errors } = await openContext();
  const posts = [];
  page.on("request", req => {
    if (req.method() === "POST" && req.url().includes("script.google.com")) {
      try { posts.push(JSON.parse(req.postData() || "{}")); } catch {}
    }
  });
  try {
    await unlockPage(page);
    await page.fill("#cmd-input", "하단 지시창에서 보낸 일");
    await page.click("#cmd-send");
    await page.waitForFunction(() => document.documentElement.dataset.view === "chat");
    await page.waitForSelector(".gc-shell[data-gc-tab='chat'] .gc-turn.gc-pending");
    const sent = posts.find(p => p.task === "하단 지시창에서 보낸 일");
    assert.ok(sent, "지시는 작업함에 접수돼야 합니다(비서실 숙의 스트림 아님)");
    assert.equal(sent.room, "ceo");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("대화 비우기(🧹)는 한 번 더 누를 때만 실행된다 (M6)", async () => {
  const { context, page, errors } = await openContext(undefined, [
    { Id: 301, Task: "대화 비우기 확인", Room: "ceo", Status: "done", Reply: "확인했어요", Result: "", CreatedAt: "2026-12-04 09:00:00", UpdatedAt: "2026-12-04 09:05:00" }
  ]);
  try {
    await unlockPage(page);
    await page.click('[data-screen="chat"]');
    await page.waitForSelector("#b-thread-wrap .gc-task-turn[data-task='301']");

    const before = await page.locator("#b-thread-wrap .gc-task-turn").count();
    await page.click("#b-clear-btn");
    assert.equal(await page.locator("#b-thread-wrap .gc-task-turn").count(), before, "첫 탭으로는 지워지면 안 됩니다");
    assert.equal(await page.textContent("#b-clear-btn"), "⚠️");
    assert.match(await page.textContent("#toast"), /한 번 더 누르면/);

    await page.click("#b-clear-btn");
    await page.waitForFunction(() => document.getElementById("toast")?.textContent.includes("대화를 비웠습니다"));
    assert.equal(await page.locator("#b-thread-wrap .gc-task-turn").count(), 0, "두 번째 탭에서 이 방의 기록이 가려져야 합니다");
    assert.equal(await page.textContent("#b-clear-btn"), "🧹", "비운 뒤 버튼 표시가 돌아와야 합니다");
    /* 작업함 보드에는 그대로 남는다 — 비우기는 대화 피드만 가린다 */
    assert.equal(await page.locator("#gc-board-list .gc-task-card[data-task='301']").count(), 1);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("창 크기를 바꿔도 사용자가 닫은 패널은 다시 열리지 않는다 (M7)", async () => {
  const { context, page, errors } = await openContext();
  try {
    await unlockPage(page);
    await page.click("#tasks-btn");
    await page.waitForSelector("#panel-body [data-task='101']");
    assert.equal(await page.locator("#panel").isVisible(), true);

    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => document.getElementById("panel").hidden), true);

    await page.setViewportSize({ width: 1100, height: 700 });
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => document.getElementById("panel").hidden), true,
      "resize가 닫아 둔 패널을 다시 열었습니다");

    /* 뉴스 화면처럼 패널을 닫고 쓰는 화면에서도 resize가 패널을 덮지 않는다. */
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(400);
    await page.click('[data-screen="news"]');
    await page.waitForFunction(() => document.documentElement.dataset.view === "news");
    assert.equal(await page.locator("#panel").isVisible(), false);
    await page.setViewportSize({ width: 1200, height: 760 });
    await page.waitForTimeout(400);
    assert.equal(await page.locator("#panel").isVisible(), false, "resize가 뉴스 화면 위로 패널을 다시 열었습니다");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("PIN migrates to sessionStorage and the lock screen still gates a new session", async () => {
  const { context, page, errors } = await openContext();
  try {
    await context.addInitScript(() => {
      if (!sessionStorage.getItem("__seeded")) {
        sessionStorage.setItem("__seeded", "1");
        localStorage.setItem("jabis-office-brain-cfg-v1", JSON.stringify({
          apiUrl: "https://ai-debate-room-us.onrender.com",
          pin: "secret-pin"
        }));
        localStorage.setItem("jabis-office-brain-hist-v1", JSON.stringify([
          { id: "t1", question: "q", done: true }
        ]));
      }
    });
    await page.goto(sharedUrl, { waitUntil: "networkidle" });
    await unlockPage(page);

    const afterUnlock = await page.evaluate(() => ({
      localCfg: JSON.parse(localStorage.getItem("jabis-office-brain-cfg-v1") || "{}"),
      localHist: localStorage.getItem("jabis-office-brain-hist-v1"),
      sessionPin: sessionStorage.getItem("jabis-office-brain-pin-v1"),
      sessionHist: sessionStorage.getItem("jabis-office-brain-hist-v1")
    }));
    assert.equal("pin" in afterUnlock.localCfg, false, "PIN은 localStorage에 남지 않습니다");
    assert.equal(afterUnlock.sessionPin, "secret-pin");
    /* 브레인 대화 기록 기능은 삭제했다 — 옛 기록을 새 세션으로 옮기지 않는다. */
    assert.equal(afterUnlock.sessionHist, null);

    /* 수동 잠금 버튼은 제거됐다(실수 방지). 잠금 자체는 세션이 없는 새 접속에서 그대로 남는다. */
    assert.equal(await page.locator("#lock-btn").count(), 0, "화면 잠금 버튼은 없어진다");
    const fresh = await openContext();
    try {
      await fresh.page.goto(sharedUrl, { waitUntil: "networkidle" });
      assert.equal(await fresh.page.evaluate(() => document.documentElement.classList.contains("locked")), true);
      assert.equal(await fresh.page.locator("#lock-screen").isVisible(), true);
      assert.deepEqual(fresh.errors, []);
    } finally {
      await fresh.context.close();
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("side panel closes on Escape and returns focus to the button that opened it", async () => {
  const { context, page, errors } = await openContext();
  try {
    await unlockPage(page);
    await page.click("#tasks-btn");
    await page.waitForSelector("#panel-body [data-task='101']");
    assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), "tasks-btn");

    await page.keyboard.press("Escape");
    const state = await page.evaluate(() => ({
      hidden: document.getElementById("panel").hidden,
      activeId: document.activeElement ? document.activeElement.id : ""
    }));
    assert.equal(state.hidden, true, "ESC로 패널이 닫히지 않았습니다");
    assert.equal(state.activeId, "tasks-btn", "포커스가 연 버튼으로 돌아오지 않았습니다");

    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }

  /* 모바일 바텀시트도 같은 키로 닫히고 백드롭이 함께 사라진다 */
  const mobile = await openContext({ width: 390, height: 844 });
  try {
    await unlockPage(mobile.page);
    await mobile.page.click("#tasks-btn");
    await mobile.page.waitForSelector("#panel.open #panel-body [data-task='101']");
    await mobile.page.keyboard.press("Escape");
    const state = await mobile.page.evaluate(() => ({
      open: document.getElementById("panel").classList.contains("open"),
      backdrop: document.getElementById("backdrop").hidden
    }));
    assert.equal(state.open, false, "모바일 바텀시트가 ESC로 닫히지 않았습니다");
    assert.equal(state.backdrop, true, "닫힌 뒤 백드롭이 남아 있습니다");
    assert.deepEqual(mobile.errors, []);
  } finally {
    await mobile.context.close();
  }
});

test("tasks panel keeps the last success time and reports a stalled connection after two failures", async () => {
  const { context, page, errors } = await openContext();
  try {
    await unlockPage(page);
    await page.click("#tasks-btn");
    await page.waitForSelector("#panel-body [data-task='101']");
    const first = await page.textContent("#tasks-foot");
    assert.match(first, /작업함 1건 · \d{2}:\d{2} 갱신$/);

    const failHandler = route => route.fulfill({
      status: 500,
      contentType: "application/json; charset=utf-8",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ ok: false })
    });
    await page.route("https://script.google.com/**", failHandler);
    await page.click("#refresh-btn");
    await page.waitForTimeout(400);
    await page.click("#refresh-btn");
    await page.waitForFunction(() => /기준 · 연결 지연/.test(document.getElementById("tasks-foot").textContent), null, { timeout: 5000 });
    const stalled = await page.textContent("#tasks-foot");
    assert.match(stalled, /작업함 1건 · \d{2}:\d{2} 기준 · 연결 지연$/);
    assert.match(await page.textContent("#panel-body .p-state"), /작업함 연결 지연/);

    await page.unroute("https://script.google.com/**", failHandler);
    await page.click("#refresh-btn");
    await page.waitForFunction(() => /작업함 연결됨/.test(document.querySelector("#panel-body .p-state").textContent), null, { timeout: 5000 });
    assert.match(await page.textContent("#tasks-foot"), /작업함 1건 · \d{2}:\d{2} 갱신$/);
    /* 500 응답은 이 테스트가 일부러 주입한 실패라 콘솔 오류에서 제외한다. */
    assert.deepEqual(errors.filter(message => !/status of 500/.test(message)), []);
  } finally {
    await context.close();
  }
});

test("작업함 담당 필터가 비었을 때 '작업 없음'이라고 잘못 알리지 않는다", async () => {
  const { context, page, errors } = await openContext();
  try {
    await unlockPage(page);
    await page.click("#tasks-btn");
    await page.waitForSelector("#panel-body [data-task='101']");
    /* 픽스처에는 자비스 작업 1건뿐 — 릴레이 필터는 0건이다. */
    await page.click('#panel-body [data-task-filter="relay"]');
    await page.waitForSelector('#panel-body [data-task-filter="relay"].is-on');
    const all = await page.textContent('#panel-body [data-task-filter="all"]');
    assert.match(all, /1/, "전체 건수는 그대로 보여야 합니다");
    const relay = await page.textContent('#panel-body [data-task-filter="relay"]');
    assert.match(relay, /0/);
    const body = await page.textContent("#panel-body");
    assert.match(body, /이 담당의 처리 중 작업은 없습니다/, body.slice(0, 400));
    assert.match(body, /이 담당의 완료된 작업은 없습니다/);
    /* 진짜 작업이 없을 때(전체)의 문구는 그대로 남는다 */
    assert.doesNotMatch(body, /완료된 작업이 아직 없습니다/);
    await page.click('#panel-body [data-task-filter="all"]');
    await page.waitForSelector("#panel-body [data-task='101']");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("대시보드 수동 새로고침은 실제 결과대로 알린다 — 실패를 '갱신했습니다'라고 하지 않는다", async () => {
  const { context, page, errors } = await openContext();
  try {
    await unlockPage(page);
    await page.waitForSelector("#dash-refresh-btn");
    const before = await page.textContent("#dash-open-count");

    /* 현황(status.enc.json)과 작업함(Apps Script)을 모두 실패시킨다. */
    const failStatus = route => route.fulfill({
      status: 500, contentType: "application/json; charset=utf-8",
      headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ ok: false })
    });
    await page.route("**/data/status.enc.json*", failStatus);
    await page.route("https://script.google.com/**", failStatus);

    await page.click("#dash-refresh-btn");
    /* 실패는 토스트가 아니라 피드에도 남는다 — 시세 토스트에 덮여도 사라지지 않는 신호. */
    await page.waitForFunction(
      () => /새로고침 일부 실패/.test(document.getElementById("live-log").textContent),
      null, { timeout: 8000 }
    );
    const feed = await page.textContent("#live-log");
    assert.match(feed, /현황/);
    assert.match(feed, /작업함/);

    /* 거짓 성공 문구를 쓰지 않는다 */
    const toast = await page.textContent("#toast");
    assert.doesNotMatch(toast, /대시보드 · 작업함 · 시세를 갱신했습니다/, toast);

    /* 실패한 새로고침이 기존 KPI 값을 지우지 않는다(마지막 값 유지) */
    assert.equal(await page.textContent("#dash-open-count"), before);

    /* 버튼은 다시 눌릴 수 있는 상태로 풀린다 */
    await page.waitForFunction(() => !document.getElementById("dash-refresh-btn").disabled, null, { timeout: 8000 });
    assert.deepEqual(errors.filter(message => !/status of 500/.test(message)), []);
  } finally {
    await context.close();
  }
});

test("작업함 읽기는 스크립트가 알려 오면 비밀번호를 URL에 싣지 않고 POST 본문으로 보낸다 (M3)", async () => {
  const { context, page, errors, seen } = await openContext(undefined, [], { readViaPost: true });
  try {
    await unlockPage(page);
    await page.click("#tasks-btn");
    await page.waitForSelector("#panel-body [data-task='101']");
    const getsAfterUnlock = seen.get.length;
    assert.ok(getsAfterUnlock >= 1, "첫 목록은 아직 read_via를 모르니 GET으로 받아야 합니다");
    assert.ok(seen.get.every(item => item.url.includes("pw=")), "GET 계약은 ?pw=를 유지합니다");

    await page.click("#refresh-btn");
    assert.ok(await until(() => seen.post.some(item => item.body.action === "list")), "POST 읽기를 시작하지 않았습니다");
    await page.click("#refresh-btn");
    assert.ok(await until(() => seen.post.filter(item => item.body.action === "list").length >= 2), "두 번째 폴링도 POST로 가지 않았습니다");

    const listPosts = seen.post.filter(item => item.body.action === "list");
    assert.ok(listPosts.length >= 1, "read_via를 확인한 뒤에는 POST 본문으로 읽어야 합니다");
    assert.ok(listPosts.every(item => item.body.pw === TEST_PASS), "POST 본문에 작업함 키를 담아야 합니다");
    assert.ok(listPosts.every(item => !item.url.includes("pw=")), "POST 읽기 URL에는 비밀번호가 없어야 합니다");
    assert.equal(seen.get.length, getsAfterUnlock, "POST 읽기로 바뀐 뒤에는 GET ?pw=를 다시 보내지 않습니다");
    await page.waitForSelector("#panel-body [data-task='101']");
    assert.match(await page.textContent("#tasks-foot"), /\d{2}:\d{2} 갱신$/);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("POST 읽기가 실패하면 이번 세션은 예전 GET 경로로 돌아가 앱이 멈추지 않는다 (M3)", async () => {
  const { context, page, errors, seen } = await openContext(undefined, [], { readViaPost: "broken" });
  try {
    await unlockPage(page);
    await page.click("#tasks-btn");
    await page.waitForSelector("#panel-body [data-task='101']");
    const getsAfterUnlock = seen.get.length;

    await page.click("#refresh-btn");
    assert.ok(await until(() => seen.get.length > getsAfterUnlock), "GET ?pw= 폴백이 일어나지 않았습니다");
    await page.click("#refresh-btn");
    await page.waitForTimeout(400);

    assert.ok(seen.post.some(item => item.body.action === "list"), "먼저 POST 읽기를 시도합니다");
    assert.ok(seen.get.length > getsAfterUnlock, "실패하면 GET ?pw=로 폴백해야 합니다");
    await page.waitForSelector("#panel-body [data-task='101']");
    assert.doesNotMatch(await page.textContent("#tasks-foot"), /연결 지연/);
    /* POST 실패는 일부러 주입한 것이므로 콘솔 오류에서 제외한다. */
    assert.deepEqual(errors.filter(message => !/unknown_action|status of 500/.test(message)), []);
  } finally {
    await context.close();
  }
});

test("접속 PIN은 DOM 값으로 남지 않고 placeholder로만 알린다 (M5)", async () => {
  const { context, page, errors } = await openContext();
  try {
    await context.addInitScript(() => {
      if (!sessionStorage.getItem("__pin_seeded")) {
        sessionStorage.setItem("__pin_seeded", "1");
        sessionStorage.setItem("jabis-office-brain-pin-v1", "secret-pin");
      }
    });
    await page.goto(sharedUrl, { waitUntil: "networkidle" });
    await unlockPage(page);
    await page.click('[data-screen="chat"]');
    await page.waitForSelector("#b-cfg-btn");
    await page.click("#b-cfg-btn");
    await page.waitForSelector("#b-cfg-box:not([hidden]) #b-pin");

    const field = await page.evaluate(() => {
      const el = document.getElementById("b-pin");
      return {
        value: el.value,
        placeholder: el.placeholder,
        autocomplete: el.getAttribute("autocomplete"),
        boxHTML: document.getElementById("b-cfg-box").outerHTML
      };
    });
    assert.equal(field.value, "", "PIN이 입력란 값으로 그려졌습니다");
    assert.match(field.placeholder, /저장됨/);
    assert.notEqual(field.autocomplete, "on");
    assert.doesNotMatch(field.boxHTML, /secret-pin/, "DOM 덤프에 평문 PIN이 남습니다");

    /* 빈 채로 저장하면 기존 PIN이 그대로 유지된다 */
    await page.click("#b-cfg-save");
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => sessionStorage.getItem("jabis-office-brain-pin-v1")), "secret-pin");

    /* 새 PIN을 입력하면 그 값으로 교체되고 입력란은 다시 비워진다 */
    await page.click("#b-cfg-btn");
    await page.waitForSelector("#b-cfg-box:not([hidden]) #b-pin");
    await page.fill("#b-pin", "next-pin");
    await page.click("#b-cfg-save");
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => sessionStorage.getItem("jabis-office-brain-pin-v1")), "next-pin");
    assert.equal(await page.inputValue("#b-pin"), "");

    /* 저장된 PIN 지우기 */
    await page.click("#b-cfg-btn");
    await page.waitForSelector("#b-cfg-box:not([hidden]) #b-pin");
    await page.click('button[data-pin-clear]');
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => sessionStorage.getItem("jabis-office-brain-pin-v1")), null);
    assert.match(await page.getAttribute("#b-pin", "placeholder"), /PIN 입력/);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

/* 🔄 릴레이 채팅방 — 작업함 Room=relay 행 (우현 초안 → 자비스 팩트체크 → 서브봇 예외·실전팁 → 자비스 최종) */
const RELAY_FIXTURES = [
  {
    Id: 211,
    Task: "광주 주말 나들이 코스 정리",
    Room: "relay",
    Status: "pending",
    Reply: "[1단계 우현피클 초안 완료] 무등산 둘레길과 국립아시아문화전당을 후보로 잡았습니다.",
    Result: "[1단계 우현피클 초안 완료]\n" + "- 무등산 둘레길: 왕복 약 2시간, 주차장 혼잡\n".repeat(20),
    CreatedAt: "2026-12-04 09:00:00",
    UpdatedAt: "2026-12-04 09:04:00",
    Assignee: "자비스"
  },
  {
    Id: 212,
    Task: "블로그 글 초안 마감",
    Room: "relay",
    Status: "done",
    Reply: "[1단계 우현피클 초안 완료] 개요를 잡았습니다.\n[2단계 자비스 팩트체크 완료] 수치를 확인했습니다.\n[3단계 서브봇 예외·실전팁 추가] 예외 상황을 정리했습니다.",
    Result: "[4단계 자비스 최종 정리] 최종 초안을 정리했습니다.",
    CreatedAt: "2026-12-03 10:00:00",
    UpdatedAt: "2026-12-03 10:30:00",
    Assignee: "자비스"
  },
  {
    Id: 213,
    Task: "[릴레이 3단계: 자비스 마감] 옛 3단계 행",
    Room: "ceo",
    Status: "done",
    Reply: "[1단계 서브봇 조사 완료] 옛 방식 조사.",
    Result: "[3단계 자비스 마감 완료] 옛 방식 마감.",
    CreatedAt: "2026-11-30 09:00:00",
    UpdatedAt: "2026-11-30 09:20:00",
    Assignee: "자비스"
  },
  {
    Id: 203,
    Task: "[서브봇] 주간 뉴스 클리핑",
    Room: "ceo",
    Status: "done",
    Reply: "3건 정리",
    Result: "",
    CreatedAt: "2026-11-30 08:00:00",
    UpdatedAt: "2026-11-30 08:10:00",
    Assignee: "서브봇"
  }
];

test("💬 피클 대화 — 5개 전용 방이 기록·입력창을 분리하고 초안을 지킨다", async () => {
  const ROOM_TASKS = [
    { Id: 401, Task: "자비스 방 작업", Room: "ceo", Status: "done", Reply: "자비스 답변", Result: "", CreatedAt: "2026-12-04 09:00:00", UpdatedAt: "2026-12-04 09:05:00" },
    { Id: 402, Task: "[우현피클] 우현 방 작업", Room: "ceo", Status: "done", Reply: "우현 답변", Result: "", CreatedAt: "2026-12-04 09:10:00", UpdatedAt: "2026-12-04 09:12:00" },
    { Id: 403, Task: "[서브봇] 서브봇 방 작업", Room: "ceo", Status: "done", Reply: "서브봇 답변", Result: "", CreatedAt: "2026-12-04 09:20:00", UpdatedAt: "2026-12-04 09:22:00" }
  ];
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    const { context, page, errors } = await openContext(viewport, ROOM_TASKS);
    try {
      await unlockPage(page);
      await page.click('[data-screen="chat"]');
      await page.waitForSelector('#b-thread-wrap .gc-task-turn[data-task="401"]');
      assert.equal(await page.locator(".gc-subtab").count(), 5, "방은 5개여야 합니다");
      for (const [tab, name] of [["chat", "자비스"], ["uwon", "우현"], ["servant", "서브봇"], ["agents", "릴레이 채팅방"], ["obsidian", "옵시디언 검색방"]]) {
        assert.match(await page.textContent(`[data-gc-tab-btn="${tab}"]`), new RegExp(name), `${name} 방 버튼이 없습니다`);
      }
      /* 기본 방(자비스)에는 자비스 작업만 보인다 */
      assert.equal(await page.locator('#b-thread-wrap .gc-task-turn[data-task="401"]').count(), 1);
      assert.equal(await page.locator('#b-thread-wrap .gc-task-turn[data-task="402"]').count(), 0);
      assert.equal(await page.locator('#b-thread-wrap .gc-task-turn[data-task="403"]').count(), 0);
      assert.match(await page.textContent("#panel-body .gc-app-bar h2"), /자비스/);

      /* 우현 방 — 우현 작업만, 입력창·안내도 그 방 */
      await page.click('[data-gc-tab-btn="uwon"]');
      await page.waitForFunction(() => document.querySelector(".gc-shell").getAttribute("data-gc-tab") === "uwon");
      assert.equal(await page.locator('#b-thread-wrap .gc-task-turn[data-task="402"]').count(), 1);
      assert.equal(await page.locator('#b-thread-wrap .gc-task-turn[data-task="401"]').count(), 0);
      assert.match(await page.textContent("#panel-body .gc-app-bar h2"), /우현/);
      assert.match(await page.getAttribute("#gc-input", "placeholder"), /우현/);

      /* 방을 옮겨도 초안은 그 방에 남는다 */
      await page.fill("#gc-input", "우현 방 초안");
      await page.click('[data-gc-tab-btn="servant"]');
      await page.waitForFunction(() => document.querySelector(".gc-shell").getAttribute("data-gc-tab") === "servant");
      assert.equal(await page.inputValue("#gc-input"), "", "다른 방 입력창에 초안이 새면 안 됩니다");
      assert.equal(await page.locator('#b-thread-wrap .gc-task-turn[data-task="403"]').count(), 1);
      await page.click('[data-gc-tab-btn="uwon"]');
      await page.waitForFunction(() => document.querySelector(".gc-shell").getAttribute("data-gc-tab") === "uwon");
      assert.equal(await page.inputValue("#gc-input"), "우현 방 초안");

      /* 작업 결과물 보드도 지금 방 작업만 */
      assert.equal(await page.locator('#gc-board-list .gc-task-card[data-task="402"]').count(), 1);
      assert.equal(await page.locator('#gc-board-list .gc-task-card[data-task="403"]').count(), 0);

      if (viewport.width === 390) {
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert.ok(overflow <= 1, `가로 넘침 ${overflow}px`);
      }
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
});

test("🔄 릴레이 채팅방이 4단계 스레드·바통을 그리고 Room=relay 로 접수한다", async () => {
  const { context, page, errors } = await openContext(undefined, RELAY_FIXTURES);
  const posts = [];
  page.on("request", req => {
    if (req.method() === "POST" && req.url().includes("script.google.com")) posts.push(req.postData() || "");
  });
  try {
    await unlockPage(page);
    await page.click('[data-screen="chat"]');
    await page.waitForSelector('[data-gc-tab-btn="agents"]');
    await page.click('[data-gc-tab-btn="agents"]');
    await page.waitForFunction(() => document.querySelector(".gc-shell").getAttribute("data-gc-tab") === "agents");
    assert.equal(await page.locator(".gc-agents-col").isVisible(), true);
    assert.equal(await page.locator(".gc-chat-col").isVisible(), false);
    assert.equal(await page.locator(".gc-board-col").isVisible(), false);

    /* 파이프라인은 4단계 — 가장 최근 pending(211, 담당 자비스)의 바통은 2단계 자비스에 있다 */
    assert.equal(await page.locator("#gc-agent-pipe .gc-pipe-step").count(), 4);
    assert.match(await page.getAttribute('[data-pipe-agent="uwon"]', "class"), /is-past/);
    assert.match(await page.textContent("#gc-agent-pipe"), /1단계 프롬프트 변환/);
    assert.match(await page.textContent("#gc-agent-pipe"), /2단계 초안/);
    assert.match(await page.textContent("#gc-agent-pipe"), /3단계 팩트체크·실전팁/);
    assert.match(await page.textContent("#gc-agent-pipe"), /4단계 최종 정리/);
    assert.equal((await page.textContent("#gc-agents-count")).trim(), "1/3");

    /* 211 — 1단계 완료, 2단계 바통, 3·4단계 대기. 옛 3단계 행(213)은 옛 순서로 보인다. */
    assert.deepEqual(
      await page.locator('.gc-relay-thread[data-task="211"] .gc-relay-pill').allTextContents(),
      ["완료", "바통 보유 중", "대기 중", "대기 중"]
    );
    /* 옛 3단계 행(213)은 옛 순서(서브봇→우현→자비스) 3단계로 그린다 */
    assert.deepEqual(
      await page.locator('.gc-relay-thread[data-task="213"] .gc-relay-pill').allTextContents(),
      ["완료", "기록 없음", "완료"],
      "옛 3단계 행은 3단계로 보여야 합니다"
    );
    assert.match(await page.textContent('.gc-relay-thread[data-task="211"] [data-relay-stage="1"] .gc-relay-text'), /무등산/);
    assert.equal(await page.locator('.gc-relay-thread[data-task="211"] details.gc-relay-more').count(), 1,
      "긴 결과 본문은 접었다 펼 수 있어야 합니다");
    /* 진행 중인 릴레이 스레드에는 취소 버튼이 있다(확인 단계는 기존 규칙 그대로) */
    assert.equal(await page.locator('.gc-relay-thread[data-task="211"] [data-task-cancel="211"]').count(), 1,
      "진행 중 릴레이를 방에서 바로 취소할 수 있어야 합니다");
    assert.equal(await page.locator('.gc-relay-thread[data-task="212"] [data-task-cancel="212"]').count(), 0,
      "끝난 릴레이에는 취소 버튼이 없습니다");
    /* 첫 탭은 확인만, 두 번째 탭에서 TASK_CANCEL 행을 접수한다(그 전에는 아무것도 보내지 않음) */
    await page.click('.gc-relay-thread[data-task="211"] [data-task-cancel="211"]');
    await page.waitForTimeout(300);
    assert.equal(posts.some(p => /TASK_CANCEL #211/.test(p)), false, "첫 탭은 확인만 합니다");
    await page.click('.gc-relay-thread[data-task="211"] [data-task-cancel="211"]');
    await page.waitForFunction(() => document.getElementById("toast")?.textContent.includes("취소"), null, { timeout: 5000 });
    await page.waitForTimeout(300);
    assert.ok(posts.some(p => /TASK_CANCEL #211/.test(p)), "두 번째 탭에서 취소 요청을 접수해야 합니다");

    /* 완료된 212 는 4단계 모두 기록 */
    assert.deepEqual(
      await page.locator('.gc-relay-thread[data-task="212"] .gc-relay-pill').allTextContents(),
      ["완료", "완료", "완료", "완료"]
    );

    /* 전체 에이전트 작업으로 바꾸면 옛 릴레이·담당자만 지정된 작업도 보인다 */
    await page.click('[data-gc-agent-scope="all"]');
    await page.waitForFunction(() => document.querySelectorAll(".gc-relay-thread").length === 4);
    assert.equal((await page.textContent("#gc-agents-total")).trim(), "4건");

    /* 새 주제 → 작업함에 Room=relay 로 접수(Task 에는 접두사를 붙이지 않는다) */
    await page.fill("#gc-agent-input", "광주 주말 코스 조사해줘");
    await page.click("#gc-agents-send");
    await page.waitForFunction(() => !!document.querySelector(".gc-relay-pending"));
    await page.waitForTimeout(500);
    const relayPosted = posts.filter(p => !/TASK_CANCEL/.test(p));
    assert.equal(relayPosted.length, 1);
    const sent = JSON.parse(relayPosted[0]);
    assert.equal(sent.task, "광주 주말 코스 조사해줘");
    assert.equal(sent.room, "relay", "Room=relay 로 접수해야 우현봇이 집어 갑니다");

    /* 대화 탭으로 돌아오면 2열 화면이 그대로다 */
    await page.click('[data-gc-tab-btn="chat"]');
    await page.waitForFunction(() => document.querySelector(".gc-shell").getAttribute("data-gc-tab") === "chat");
    assert.equal(await page.locator(".gc-chat-col").isVisible(), true);
    assert.equal(await page.locator(".gc-agents-col").isVisible(), false);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("모바일에서도 🔄 릴레이 채팅방 전환·빈 상태 예시·가로 넘침이 깨끗하다", async () => {
  const { context, page, errors } = await openContext({ width: 390, height: 844 });
  try {
    await unlockPage(page);
    await page.click('[data-screen="chat"]');
    await page.waitForSelector('[data-gc-tab-btn="agents"]');

    await page.click('[data-gc-tab-btn="agents"]');
    await page.waitForFunction(() => document.querySelector(".gc-shell").getAttribute("data-gc-tab") === "agents");
    assert.equal(await page.locator(".gc-agents-col").isVisible(), true);
    assert.equal(await page.locator(".gc-chat-col").isVisible(), false);
    assert.equal(await page.locator(".gc-board-col").isVisible(), false);
    assert.equal(await page.locator(".gc-agent-pipe").isVisible(), true);

    /* 릴레이가 없으면 예시 3개를 눌러 입력창을 채울 수 있다 */
    assert.equal(await page.locator("[data-gc-relay-example]").count(), 3);
    await page.click('[data-gc-relay-example]');
    assert.match(await page.inputValue("#gc-agent-input"), /광주 주말 나들이 코스/);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `가로 넘침 ${overflow}px`);

    await page.click('[data-gc-tab-btn="chat"]');
    await page.waitForFunction(() => document.querySelector(".gc-shell").getAttribute("data-gc-tab") === "chat");
    assert.equal(await page.locator(".gc-chat-col").isVisible(), true);
    assert.equal(await page.locator(".gc-agents-col").isVisible(), false);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

/* 📚 옵시디언 검색방 — 볼트 고속 검색 (2026-12-03) */
test("📚 옵시디언 검색방은 Room=obsidian 작업함 행으로 접수·표시하고 취소한다", async () => {
  const OBS_TASKS = [
    {
      Id: 301,
      Task: "[자비스] [옵시디언 검색] 광주 여행 코스 노트 찾아줘",
      Room: "obsidian",
      Status: "done",
      Reply: "광주 여행 코스 노트를 찾았습니다",
      Result: "## 광주 여행 코스\n- 무등산 둘레길\n참고: [[광주 여행 코스]] [[주말 계획]]",
      CreatedAt: "2026-12-04 09:00:00",
      UpdatedAt: "2026-12-04 09:03:00"
    },
    {
      Id: 302,
      Task: "[자비스] [옵시디언 검색] 이번 달 블로그 아이디어 모아줘",
      Room: "obsidian",
      Status: "pending",
      Reply: "",
      Result: "",
      CreatedAt: "2026-12-04 10:00:00",
      UpdatedAt: "2026-12-04 10:00:00"
    }
  ];
  const { context, page, errors } = await openContext({ width: 390, height: 844 }, OBS_TASKS);
  const posts = [];
  page.on("request", req => {
    if (req.method() === "POST" && req.url().includes("script.google.com")) {
      try { posts.push(JSON.parse(req.postData() || "{}")); } catch {}
    }
  });
  try {
    await unlockPage(page);
    await page.click('[data-screen="chat"]');
    await page.waitForSelector('[data-gc-tab-btn="obsidian"]');
    await page.click('[data-gc-tab-btn="obsidian"]');
    await page.waitForFunction(() => document.querySelector(".gc-shell").getAttribute("data-gc-tab") === "obsidian");
    assert.equal(await page.locator(".gc-obsidian-col").isVisible(), true, "옵시디언 방이 보여야 합니다");
    assert.equal(await page.locator(".gc-chat-col").isVisible(), false);
    assert.equal(await page.locator(".gc-board-col").isVisible(), false);
    assert.equal(await page.locator('[data-obs-task="301"]').count(), 1, "Room=obsidian 행이 피드에 보여야 합니다");
    assert.equal((await page.textContent("#gc-obs-count")).trim(), "2");

    /* 완료 행 — 접두사를 걷어 낸 질문, Reply/Result 본문, [[노트]] 칩 */
    const done = page.locator('[data-obs-task="301"]');
    const doneText = await done.textContent();
    assert.ok(!doneText.includes("[자비스]") && !doneText.includes("[옵시디언 검색]"), "접두사가 제목에 남아 있습니다");
    assert.match(doneText, /광주 여행 코스 노트 찾아줘/);
    assert.match(await done.locator(".gc-obs-card").textContent(), /무등산 둘레길/);
    assert.deepEqual(
      await done.locator("[data-obs-copy]").allTextContents(),
      ["📄 [[광주 여행 코스]]", "📄 [[주말 계획]]"]
    );

    /* 진행 중 행 — 로딩 안내 + 취소 버튼(두 번 눌러야 접수) */
    const live = page.locator('[data-obs-task="302"]');
    assert.match(await live.textContent(), /자비스가 볼트에서 찾는 중/);
    const cancel = live.locator("[data-task-cancel]");
    assert.equal(await cancel.count(), 1, "진행 중 검색은 취소할 수 있어야 합니다");
    await cancel.click();
    await page.waitForTimeout(200);
    assert.equal(posts.some(p => /TASK_CANCEL #302/.test(p.task || "")), false, "첫 탭은 확인만 합니다");
    await cancel.click();
    await page.waitForFunction(() => document.getElementById("toast")?.textContent.includes("취소"), null, { timeout: 5000 });
    assert.ok(posts.some(p => p.task === "[서브봇] TASK_CANCEL #302" && p.room === "ceo"), "취소 요청이 서브봇 워커 행으로 접수되어야 합니다");

    /* 칩 → 새 질문은 백엔드 검색이 아니라 작업함 Room=obsidian 행으로 */
    await page.click("[data-obs-chip]");
    await page.waitForFunction(() => !!document.querySelector(".gc-obs-pending"));
    const sent = posts.filter(p => (p.task || "").indexOf("[옵시디언 검색]") >= 0).pop();
    assert.ok(sent, "작업함 POST 가 없습니다");
    assert.equal(sent.room, "obsidian", "Room=obsidian 으로 접수해야 자비스가 집습니다");
    assert.match(sent.task, /^\[자비스\] \[옵시디언 검색\] 내가 최근에 적은 메모 요약해줘$/);
    assert.equal(await page.inputValue("#gc-obs-input"), "");
    assert.equal((await page.textContent("#gc-obs-count")).trim(), "3", "접수 중인 질문도 세야 합니다");
    /* 모바일 390×844 — 긴 질문·답변·칩이 가로로 넘치지 않는다 */
    const docW = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(docW <= 1, `문서 가로 넘침 ${docW}px`);
    const feed = await page.locator("#gc-obs-feed").evaluate(el => ({ sw: el.scrollWidth, cw: el.clientWidth }));
    assert.ok(feed.sw <= feed.cw + 1, `옵시디언 피드 가로 넘침 ${feed.sw - feed.cw}px`);

    /* 일반 대화 탭은 그대로다 */
    await page.click('[data-gc-tab-btn="chat"]');
    await page.waitForFunction(() => document.querySelector(".gc-shell").getAttribute("data-gc-tab") === "chat");
    assert.equal(await page.locator(".gc-chat-col").isVisible(), true);
    assert.equal(await page.locator(".gc-obsidian-col").isVisible(), false);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("모바일에서도 📚 옵시디언 검색 탭 전환·빈 안내·가로 넘침이 깨끗하다", async () => {
  const { context, page, errors } = await openContext({ width: 390, height: 844 });
  try {
    await unlockPage(page);
    await page.click('[data-screen="chat"]');
    await page.waitForSelector('[data-gc-tab-btn="obsidian"]');
    await page.click('[data-gc-tab-btn="obsidian"]');
    await page.waitForFunction(() => document.querySelector(".gc-shell").getAttribute("data-gc-tab") === "obsidian");
    assert.equal(await page.locator(".gc-obsidian-col").isVisible(), true);
    assert.equal(await page.locator(".gc-chat-col").isVisible(), false);
    assert.equal(await page.locator(".gc-board-col").isVisible(), false);
    assert.equal(await page.locator("#gc-obs-form").isVisible(), true);
    assert.equal(await page.locator("[data-obs-chip]").count(), 4);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `가로 넘침 ${overflow}px`);

    await page.click('[data-gc-tab-btn="chat"]');
    await page.waitForFunction(() => document.querySelector(".gc-shell").getAttribute("data-gc-tab") === "chat");
    assert.equal(await page.locator(".gc-chat-col").isVisible(), true);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

/* 📋 전문 복사 · 💾 옵시디언 업로드 — 작업함 결과물 (2026-12-03 사용자 요청) */
async function grantClipboard(context) {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(sharedUrl).origin });
}

async function waitClipboard(page, pattern) {
  await page.waitForFunction(
    text => navigator.clipboard.readText().then(current => current.includes(text)),
    pattern,
    { timeout: 5000 }
  );
}

test("작업함 결과물 모달의 📋 전문 복사·💾 옵시디언 업로드가 실제로 동작한다", async () => {
  const { context, page, errors } = await openContext();
  await grantClipboard(context);
  const saves = [];
  page.on("request", req => {
    if (req.method() === "POST" && req.url().includes("/api/office/save-obsidian")) {
      try { saves.push(JSON.parse(req.postData() || "{}")); } catch { saves.push({}); }
    }
  });
  try {
    await unlockPage(page);
    await page.click("#tasks-btn");
    await page.waitForSelector("#panel-body [data-task='101']");
    await page.click("#panel-body [data-task='101']");
    await page.waitForSelector("#task-modal #tm-copy");
    assert.equal((await page.textContent("#tm-copy")).trim(), "📋 전문 복사");
    assert.equal((await page.textContent("#tm-obsidian")).trim(), "💾 옵시디언 업로드");
    assert.equal(await page.isDisabled("#tm-copy"), false, "결과물이 있는데 복사 버튼이 꺼져 있습니다");
    assert.equal(await page.isDisabled("#tm-obsidian"), false);

    /* 📋 전문 복사 — 제목·담당·답변·결과물이 모두 클립보드에 들어간다 */
    await page.click("#tm-copy");
    await page.waitForFunction(() => document.getElementById("toast")?.textContent.includes("결과물 전문을 복사했어요"));
    await waitClipboard(page, "결과물 본문");
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(copied, /^# 🤖 자비스 · 모의 작업함 테스트 항목/, "복사 본문에 제목이 없습니다");
    assert.match(copied, /#101/);
    assert.match(copied, /## 피클 답변\n테스트 확인 완료/);
    assert.match(copied, /## 결과물\n결과물 본문/);

    /* 💾 옵시디언 업로드 — 기존 보관 흐름으로 결과물 전문을 보낸다 */
    await page.click("#tm-obsidian");
    await page.waitForFunction(() => document.getElementById("toast")?.textContent.includes("옵시디언 보관 완료"));
    assert.equal(saves.length, 1, "옵시디언 보관 요청이 한 번 나가지 않았습니다");
    const payload = saves[0];
    assert.match(payload.topic, /모의 작업함 테스트 항목/);
    assert.ok(payload.entries.some(e => /^\[지시\] 모의 작업함 테스트 항목/.test(e)), "지시 내용이 빠졌습니다");
    assert.ok(payload.entries.some(e => /^\[담당\] 자비스/.test(e)), "담당자가 빠졌습니다");
    assert.ok(payload.entries.some(e => e.includes("[피클 답변]") && e.includes("테스트 확인 완료")));
    assert.ok(payload.entries.some(e => e.includes("[결과물]") && e.includes("결과물 본문")));
    await page.waitForFunction(() => /00_Inbox/.test(document.getElementById("tm-saved").textContent));
    assert.match(await page.textContent("#tm-saved"), /00_Inbox\/2026-12-03 모의 작업함 결과물\.md/);
    assert.equal(await page.locator("#tm-saved a").count(), 1, "저장한 노트 링크가 없습니다");

    /* 다시 열어도 저장 경로가 남아 있다 */
    await page.click("#tm-close");
    await page.waitForFunction(() => document.getElementById("task-modal").hidden);
    await page.click("#panel-body [data-task='101']");
    await page.waitForFunction(() => /00_Inbox/.test(document.getElementById("tm-saved").textContent));
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

/* 모달 ESC 회귀 — 작업 모달이 열린 상태에서 ESC는 모달만 닫고, 아래 상세 패널은 남는다.
   예전에는 모달이 먼저 닫혀 hidden이 된 뒤 패널 핸들러가 같은 키를 다시 처리해 목록까지 사라졌다. */
test("작업 모달 ESC는 모달만 닫고 상세 패널은 그대로 둔다", async () => {
  const { context, page, errors } = await openContext();
  try {
    const lockedTitle = await page.title();
    await unlockPage(page);
    assert.equal(await page.title(), lockedTitle, "잠금 해제로 탭 제목이 바뀌었습니다");
    assert.equal(lockedTitle, "피클 비서실 · Pickle Office");

    await page.click("#tasks-btn");
    await page.waitForSelector("#panel-body [data-task='101']");
    assert.equal(await page.evaluate(() => document.getElementById("panel").hidden), false);

    await page.click("#panel-body [data-task='101']");
    await page.waitForFunction(() => document.getElementById("task-modal").hidden === false);

    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("task-modal").hidden === true);
    assert.equal(await page.evaluate(() => document.getElementById("panel").hidden), false,
      "모달을 닫는 ESC가 뒤의 상세 패널까지 닫았습니다");
    assert.equal(await page.locator("#panel-body [data-task='101']").count(), 1,
      "모달을 닫은 뒤 작업 목록이 사라졌습니다");
    assert.equal(await page.title(), lockedTitle);

    /* 패널이 열린 상태에서 한 번 더 누르면 이번에는 패널이 닫힌다 */
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("panel").hidden === true);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("📰 뉴스 탭 — 기간별 분석 버튼이 Room=news-analysis 로 접수되고 결과를 아코디언으로 편다", async () => {
  const { context, page, errors } = await openContext();
  const posts = [];
  page.on("request", req => {
    if (req.method() === "POST" && req.url().includes("script.google.com")) {
      try { posts.push(JSON.parse(req.postData() || "{}")); } catch {}
    }
  });
  try {
    await unlockPage(page);
    await page.click('[data-screen="news"]');
    await page.waitForFunction(() => document.documentElement.dataset.view === "news");
    await page.waitForFunction(() => document.querySelectorAll("#news-period-btns .news-period-btn").length === 5);

    const labels = await page.locator("#news-period-btns .news-period-btn").allTextContents();
    assert.deepEqual(labels.map(t => t.replace(/[⏳✓]/g, "").trim()), ["1주일", "1개월", "3개월", "6개월", "1년"]);

    /* 결과가 있는 기간은 펼친 아코디언으로, 본문은 마크다운이 HTML로 변환돼 보인다 */
    await page.waitForSelector('#news-period-list details[data-period="1w"][open]');
    assert.match(await page.textContent('#news-period-list details[data-period="1w"] .news-acc-body'), /반도체 수요가 강합니다/);
    assert.match(await page.textContent('#news-period-list details[data-period="1w"]'), /분석 완료/);
    assert.ok(await page.locator('#news-period-list details[data-period="1w"] .news-acc-body h4').count() >= 1,
      "마크다운 제목이 HTML로 변환돼야 합니다");
    assert.equal(await page.locator('#news-period-list details[data-period="1w"] .news-acc-body li').count(), 2,
      "마크다운 목록이 HTML로 변환돼야 합니다");

    /* 결과가 없는 기간은 접힌 채 '분석 요청' 버튼을 준다 */
    assert.equal(await page.getAttribute('#news-period-list details[data-period="6m"]', "open"), null);
    assert.equal(await page.locator('#news-period-list details[data-period="6m"] .news-acc-request').count(), 1);

    /* 기간 버튼 → 앱 안 확인 모달을 거쳐 [접수]를 눌렀을 때만 Room=news-analysis 접수 */
    await page.click('#news-period-btns [data-news-period="6m"]');
    await page.waitForFunction(() => document.getElementById("news-confirm").hidden === false);
    assert.match(await page.textContent("#news-confirm-text"), /^6개월 뉴스 분석을 접수할까요\?$/);
    assert.ok(!posts.some(p => p.room === "news-analysis"), "확인 전에 작업함에 접수했습니다");
    await page.click("#news-confirm-yes");
    await page.waitForFunction(() => document.getElementById("news-confirm").hidden === true);
    await page.waitForFunction(() => !!document.getElementById("toast")?.textContent.match(/6개월|접수/));
    await page.waitForTimeout(400);
    const sent = posts.find(p => p.room === "news-analysis");
    assert.ok(sent, "Room=news-analysis 로 접수해야 합니다");
    assert.match(sent.task, /\[뉴스분석\] period=6m 기간=6개월 \d{4}-\d{2}-\d{2}~\d{4}-\d{2}-\d{2}/);
    assert.equal(sent.task.includes("[서브봇]"), false, "뉴스 분석 행은 서브봇 접두사를 쓰지 않습니다");

    if (true) {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 1, `가로 넘침 ${overflow}px`);
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("📰 뉴스 분석 — 확인을 거부하면 접수하지 않고, 대기 중 요청은 ✕ 접수 취소로 되돌린다", async () => {
  const pendingNews = {
    Id: 640, Task: "[뉴스분석] period=1m 기간=1개월 2026-11-05~2026-12-04",
    Room: "news-analysis", Status: "pending", Reply: "", Result: "",
    CreatedAt: "2026-12-04 08:00:00", UpdatedAt: "2026-12-04 08:00:00", Assignee: ""
  };
  const { context, page, errors } = await openContext({ width: 390, height: 844 }, [pendingNews]);
  const posts = [];
  page.on("request", req => {
    if (req.method() === "POST" && req.url().includes("script.google.com")) {
      try { posts.push(JSON.parse(req.postData() || "{}")); } catch {}
    }
  });
  try {
    await unlockPage(page);
    await page.click('[data-screen="news"]');
    await page.waitForFunction(() => document.documentElement.dataset.view === "news");
    await page.waitForFunction(() => document.querySelectorAll("#news-period-list details.news-acc").length === 5);

    /* ① 확인 모달에서 취소하면 접수하지 않는다(ESC 로도 닫힌다) */
    await page.click('#news-period-btns [data-news-period="6m"]');
    await page.waitForFunction(() => document.getElementById("news-confirm").hidden === false);
    assert.match(await page.textContent("#news-confirm-text"), /^6개월 뉴스 분석을 접수할까요\?$/);
    await page.click("#news-confirm-no");
    await page.waitForFunction(() => document.getElementById("news-confirm").hidden === true);
    await page.click('#news-period-btns [data-news-period="6m"]');
    await page.waitForFunction(() => document.getElementById("news-confirm").hidden === false);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("news-confirm").hidden === true);
    await page.waitForTimeout(500);
    assert.ok(!posts.some(p => p.room === "news-analysis"), "확인을 거부했는데 작업함에 접수했습니다");

    /* ② 대기 중 요청에는 상태 배지 옆에 ✕ 접수 취소가 있다(Id 640) */
    await page.waitForSelector('#news-period-list details[data-period="1m"] .news-acc-cancel');
    const cancel = page.locator('#news-period-list details[data-period="1m"] .news-acc-cancel');
    assert.match(await cancel.textContent(), /접수 취소/);
    await cancel.click();
    await page.waitForFunction(() => /취소 요청/.test(document.getElementById("toast")?.textContent || ""));
    const cancelPost = posts.find(p => String(p.task || "").startsWith("[서브봇] TASK_CANCEL #640"));
    assert.ok(cancelPost, "취소는 기존 [서브봇] TASK_CANCEL #<Id> 규격으로 접수해야 합니다");
    /* 취소 버튼을 눌러도 아코디언이 접히지 않는다 */
    assert.notEqual(await page.getAttribute('#news-period-list details[data-period="1m"]', "open"), null,
      "취소 버튼 클릭이 아코디언을 접었습니다");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `가로 넘침 ${overflow}px`);
    assert.deepEqual(errors.filter(text => !/Failed to load resource/.test(text)), []);
  } finally {
    await context.close();
  }
});

test("📰 뉴스 취소 지연 — 취소 접수부터 시트 전이·같은 기간 재접수까지 화면이 따라잡는다", async () => {
  /* Round 31 — 취소는 [서브봇] TASK_CANCEL 행을 만들고 5분 워커가 대상 행을 canceled 로 바꾼다.
     그 사이(시트 pending + '취소 요청됨')에 화면이 멈춘 것처럼 보이지 않고,
     전이가 반영되면 로컬 '접수 중' 기억을 버려 같은 기간을 다시 요청할 수 있어야 한다. */
  const pendingNews = {
    Id: 640, Task: "[뉴스분석] period=1m 기간=1개월 2026-11-05~2026-12-04",
    Room: "news-analysis", Status: "pending", Reply: "", Result: "",
    CreatedAt: "2026-12-04 08:00:00", UpdatedAt: "2026-12-04 08:00:00", Assignee: ""
  };
  const { context, page, errors } = await openContext({ width: 390, height: 844 }, [pendingNews]);
  const posts = [];
  page.on("request", req => {
    if (req.method() === "POST" && req.url().includes("script.google.com")) {
      try { posts.push(JSON.parse(req.postData() || "{}")); } catch {}
    }
  });
  try {
    await unlockPage(page);
    await page.click('[data-screen="news"]');
    await page.waitForFunction(() => document.documentElement.dataset.view === "news");
    await page.waitForSelector('#news-period-list details[data-period="1m"] .news-acc-cancel');
    assert.match(await page.textContent('#news-period-list details[data-period="1m"]'), /요청 접수 · 분석 대기/);

    /* ① 취소 접수 — 같은 기간은 '취소 중'으로 잠기고 확인 버튼이 생긴다 */
    await page.click('#news-period-list details[data-period="1m"] .news-acc-cancel');
    await page.waitForFunction(() => /취소 요청/.test(document.getElementById("toast")?.textContent || ""));
    await page.waitForSelector('#news-period-list details[data-period="1m"] .news-acc-check');
    assert.match(await page.textContent('#news-period-list details[data-period="1m"]'), /취소 요청됨/);
    assert.equal(await page.isDisabled('#news-period-btns [data-news-period="1m"]'), true,
      "취소 대기 중 같은 기간 버튼으로 새 행을 만들 수 있습니다");
    assert.match(await page.textContent('#news-period-btns [data-news-period="1m"]'), /취소 중/);
    assert.equal(await page.locator('#news-period-list details[data-period="1m"] .news-acc-request').count(), 0,
      "취소 대기 중인데 같은 기간 재접수 버튼이 있습니다");

    /* ② 12분 지연 흉내 — 저장된 취소 시각을 앞당기고 다시 열면 경과·지연을 알린다 */
    await page.evaluate(() => {
      const key = "jabis-office-task-cancel-v1";
      const saved = JSON.parse(localStorage.getItem(key) || "{}");
      Object.keys(saved).forEach(id => { saved[id] = Number(saved[id]) - 12 * 60 * 1000; });
      localStorage.setItem(key, JSON.stringify(saved));
    });
    await page.reload({ waitUntil: "networkidle" });
    await page.click('[data-screen="news"]');
    await page.waitForSelector('#news-period-list details[data-period="1m"] .news-acc-check');
    const waitingText = await page.textContent('#news-period-list details[data-period="1m"]');
    assert.match(waitingText, /취소 요청됨 · 12분/);
    assert.match(waitingText, /워커 응답이 늦어지고 있어요/);

    /* ③ 아직 pending 이면 확인 버튼은 '아직 반영 안 됨'을 사실대로 알린다 */
    await page.click('#news-period-list details[data-period="1m"] .news-acc-check');
    await page.waitForFunction(() => /아직 취소가 반영되지 않았어요/.test(document.getElementById("toast")?.textContent || ""));

    /* ④ 워커가 canceled 로 바꾸면 확인 한 번에 화면이 따라잡고 재접수를 연다 */
    pendingNews.Status = "canceled";
    await page.click('#news-period-list details[data-period="1m"] .news-acc-check');
    await page.waitForFunction(() => /취소가 반영됐어요/.test(document.getElementById("toast")?.textContent || ""));
    const doneText = await page.textContent('#news-period-list details[data-period="1m"]');
    assert.match(doneText, /취소를 마쳤어요/);
    assert.match(doneText, /분석 다시 요청/);
    assert.equal(await page.isDisabled('#news-period-btns [data-news-period="1m"]'), false,
      "취소가 반영됐는데 기간 버튼이 계속 잠겨 있습니다");

    /* ⑤ 같은 기간 재접수 — 확인 모달을 거쳐 새 행 1개만 만든다 */
    await page.click('#news-period-list details[data-period="1m"] .news-acc-request');
    await page.waitForFunction(() => document.getElementById("news-confirm").hidden === false);
    assert.match(await page.textContent("#news-confirm-text"), /^1개월 뉴스 분석을 접수할까요\?$/);
    await page.click("#news-confirm-yes");
    await page.waitForFunction(() => document.getElementById("news-confirm").hidden === true);
    await page.waitForFunction(() => /1개월/.test(document.getElementById("toast")?.textContent || ""));
    const newsPosts = posts.filter(p => p.room === "news-analysis");
    assert.equal(newsPosts.length, 1, "재접수가 중복 행을 만들었습니다");
    assert.match(newsPosts[0].task, /\[뉴스분석\] period=1m/);
    assert.equal(posts.filter(p => String(p.task || "").startsWith("[서브봇] TASK_CANCEL #640")).length, 1,
      "취소 요청은 한 번만 접수해야 합니다");

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `가로 넘침 ${overflow}px`);
    assert.deepEqual(errors.filter(text => !/Failed to load resource/.test(text)), []);
  } finally {
    await context.close();
  }
});

test("보드 카드·릴레이 스레드에서도 결과물을 바로 복사한다", async () => {
  const { context, page, errors } = await openContext(undefined, RELAY_FIXTURES);
  await grantClipboard(context);
  try {
    await unlockPage(page);
    await page.click('[data-screen="chat"]');
    await page.waitForSelector('#gc-board-list .gc-task-card[data-task="101"] .gc-tc-copy');

    await page.click('#gc-board-list .gc-task-card[data-task="101"] .gc-tc-copy');
    await waitClipboard(page, "결과물 본문");
    assert.equal(await page.evaluate(() => document.getElementById("task-modal").hidden), true,
      "카드의 복사 버튼이 상세 모달까지 열었습니다");

    /* 🔄 릴레이 채팅방 — 결과가 쌓인 릴레이 스레드 머리에 📋·💾가 있다 */
    await page.click('[data-gc-tab-btn="agents"]');
    await page.waitForFunction(() => document.querySelector(".gc-shell").getAttribute("data-gc-tab") === "agents");
    assert.equal(await page.locator('.gc-relay-thread[data-task="212"] .gc-relay-act').count(), 2,
      "릴레이 스레드에 복사·업로드 버튼이 없습니다");
    const saves = [];
    page.on("request", req => {
      if (req.method() === "POST" && req.url().includes("/api/office/save-obsidian")) {
        try { saves.push(JSON.parse(req.postData() || "{}")); } catch { saves.push({}); }
      }
    });
    await page.click('.gc-relay-thread[data-task="212"] [data-task-copy]');
    await waitClipboard(page, "최종 초안을 정리했습니다");
    await page.click('.gc-relay-thread[data-task="212"] [data-task-save]');
    await page.waitForFunction(() => document.getElementById("toast")?.textContent.includes("옵시디언 보관 완료"));
    assert.equal(saves.length, 1);
    assert.ok(saves[0].entries.some(e => e.includes("[결과물]") && e.includes("최종 초안을 정리했습니다")));
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

/* 💬 카톡 탭 — 카카오톡 브릿지 (2026-12-03 사용자 요청) */
test("💬 카톡 탭이 방 목록·미리보기·말풍선·전송 예약·방 요약을 그리고 outbox를 건드리지 않는다", async () => {
  const { context, page, errors, seen } = await openContext({ width: 1280, height: 800 });
  try {
    await unlockPage(page);
    await page.click('[data-screen="kakao"]');
    await page.waitForFunction(() => document.documentElement.dataset.view === "kakao");
    await page.waitForSelector("#kt-rooms .kt-room");

    assert.equal(await page.locator("#kt-rooms .kt-room").count(), 3, "방 3개가 보여야 합니다");
    assert.equal(await page.locator("#work-home").isVisible(), false);
    assert.equal(await page.locator("#panel").isVisible(), true);

    /* 최근 메시지가 있는 방이 먼저 오고, 데스크톱은 첫 방이 자동으로 열린다 */
    const first = await page.locator("#kt-rooms .kt-room").first().getAttribute("data-kt-room");
    assert.equal(first, "처가댁");
    await page.waitForSelector("#kt-thread .kt-bubble");
    assert.match(await page.locator("#kt-thread").textContent(), /생신/);

    /* ⭐ 즐겨찾기는 맨 위로 고정된다 */
    await page.click('[data-kt-room="친가"]');
    await page.waitForFunction(() => document.getElementById("kt-room-title").textContent === "친가");
    await page.click("#kt-star");
    await page.waitForFunction(() => document.querySelector("#kt-rooms .kt-room").getAttribute("data-kt-room") === "친가");
    assert.match(await page.locator("#kt-thread").textContent(), /어머니/);
    assert.match(await page.locator("#kt-thread").textContent(), /주말에 집에 오니/);

    /* ↑ 이전 대화 더 보기 — 버퍼 밖 지난 날 대화를 아카이브에서 이어 붙인다 */
    await page.waitForSelector("#kt-older");
    await page.click("#kt-older");
    await page.waitForFunction(() => document.getElementById("kt-thread").textContent.includes("지난주에 보낸 김치"));
    assert.equal(await page.locator("#kt-older").count(), 0, "더 없으면 버튼이 사라진다");

    /* 서버 발신 이력(읽기 전용 프록시)으로 실패한 말풍선에는 '실패'가 붙는다 */
    await page.waitForFunction(() => document.querySelectorAll("#kt-thread .kt-row.out").length === 1);
    assert.match(await page.locator("#kt-thread .kt-row.out .kt-bubble").textContent(), /이번 주말에 갈게/);
    assert.match(await page.locator("#kt-thread .kt-row.out .kt-status").textContent(), /실패/);

    /* 발신 예약 → 오른쪽 말풍선 + 대기열 표시 */
    await page.fill("#kt-input", "주말에 갈게요");
    await page.click("#kt-send");
    await page.waitForFunction(() => document.querySelectorAll("#kt-thread .kt-row.out").length === 2);
    assert.match(await page.locator("#kt-thread .kt-row.out .kt-bubble").last().textContent(), /주말에 갈게요/);
    assert.match(await page.locator("#kt-thread .kt-row.out .kt-status").last().textContent(), /발송 예약/);
    assert.ok(
      await until(() => seen.kakao.some(item => item.method === "POST" && item.body && item.body.room === "친가" && item.body.msg === "주말에 갈게요")),
      "전송 예약이 오피스 프록시로 가지 않았습니다"
    );
    assert.match(await page.locator("#kt-queue").textContent(), /발신 대기/);

    /* 다른 방을 열면 서버 발신 이력의 '발송 완료' 상태가 말풍선에 그대로 보인다 */
    await page.click('[data-kt-room="아내♥"]');
    await page.waitForFunction(() => document.getElementById("kt-room-title").textContent === "아내♥");
    await page.waitForFunction(() => document.querySelectorAll("#kt-thread .kt-row.out").length === 1);
    assert.match(await page.locator("#kt-thread .kt-row.out .kt-status").textContent(), /발송 완료/);

    /* 방 요약 — 메시지 묶음을 /api/office/chat으로 보내고 카드로 그린다 */
    await page.click("#kt-sum-btn");
    await page.waitForSelector(".kt-sum-card div");
    assert.match(await page.locator(".kt-sum-card").textContent(), /주말 방문/);
    assert.match(await page.locator(".kt-sum-card").textContent(), /메시지 3건/);

    /* 검색 필터 */
    await page.fill("#kt-search", "우유");
    await page.waitForFunction(() => document.querySelectorAll("#kt-rooms .kt-room").length === 1);
    assert.equal(await page.locator("#kt-rooms .kt-room").first().getAttribute("data-kt-room"), "아내♥");

    /* ⚠️ 선점(claim) 엔드포인트는 절대 부르지 않는다 */
    assert.equal(seen.kakao.some(item => /\/api\/kakao\/outbox/.test(item.url)), false, "outbox 선점 엔드포인트를 호출했습니다");
    assert.equal(seen.kakao.some(item => /\/api\/kakao\/(send|inbox|status)/.test(item.url)), false, "브릿지 키 없이 /api/kakao/* 를 직접 부르면 안 됩니다");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("오프라인이 되면 카톡 머리가 '연결됨'을 내리고 원인·다시 시도를 보여 준다", async () => {
  const { context, page, errors } = await openContext({ width: 390, height: 844 });
  try {
    await unlockPage(page);
    await page.click('[data-screen="kakao"]');
    await page.waitForSelector("#kt-rooms .kt-room");
    assert.match(await page.locator("#kt-chip").textContent(), /연결됨/);

    /* 목(mock) 라우트는 오프라인에서도 응답하므로, 끊긴 회선처럼 요청 자체를 실패시킨다. */
    const abortKakao = route => route.abort("internetdisconnected");
    await page.route("**/api/office/kakao/**", abortKakao);
    await context.setOffline(true);
    const startedAt = Date.now();
    await page.click("#kt-refresh");
    await page.waitForFunction(() => /오프라인/.test(document.getElementById("kt-chip").textContent));
    /* 끊긴 회선에서는 45초 '서버 깨우는 중'을 기다리지 않고 곧바로 원인을 보여 줘야 한다. */
    await page.waitForSelector(".kt-fail", { timeout: 8000 });
    assert.ok(Date.now() - startedAt < 8000, "오프라인 오류가 8초 안에 떠야 합니다");
    assert.match(await page.locator(".kt-fail").first().textContent(), /오프라인입니다 · 인터넷이 연결되면 자동으로 다시 시도합니다/);
    assert.equal(await page.locator("#kt-chip").evaluate(el => el.classList.contains("is-error")), true, "오프라인 배지는 오류색이어야 합니다");
    /* 저장된 방 목록은 그대로 남는다 — 끊겼다고 화면을 비우지 않는다. */
    assert.equal(await page.locator("#kt-rooms .kt-room").count(), 3);

    await page.unroute("**/api/office/kakao/**", abortKakao);
    await context.setOffline(false);
    /* online 핸들러가 스스로 다시 받는다 — 사용자가 '다시 시도'를 또 누를 필요가 없다. */
    await page.waitForFunction(() => /연결됨/.test(document.getElementById("kt-chip").textContent), null, { timeout: 15000 });
    assert.equal(await page.locator(".kt-fail").count(), 0, "연결되면 오류 카드가 사라져야 합니다");
  } finally {
    await context.close();
  }
});

test("모바일 카톡 탭은 목록 ↔ 대화 전환이 되고 가로 넘침·터치 크기가 깨끗하다", async () => {
  const { context, page, errors } = await openContext({ width: 390, height: 844 });
  try {
    await unlockPage(page);
    await page.click('[data-screen="kakao"]');
    await page.waitForSelector("#kt-rooms .kt-room");

    assert.equal(await page.locator(".kt-rooms-col").isVisible(), true);
    assert.equal(await page.locator(".kt-chat-col").isVisible(), false, "모바일은 목록부터 보여야 합니다");
    const roomBox = await page.locator("#kt-rooms .kt-room").first().boundingBox();
    assert.ok(roomBox.height >= 44, `방 행 터치 영역 ${roomBox.height}px`);

    await page.locator("#kt-rooms .kt-room").first().click();
    await page.waitForSelector("#kt-thread .kt-bubble");
    assert.equal(await page.locator(".kt-chat-col").isVisible(), true);
    assert.equal(await page.locator(".kt-rooms-col").isVisible(), false);
    assert.equal(await page.locator("#kt-back").isVisible(), true);
    assert.equal(await page.locator("#kt-input").isVisible(), true);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `가로 넘침 ${overflow}px`);

    /* 안드로이드/iOS 키보드에서 글자가 확대되지 않도록 입력창은 16px 이상 */
    const fontSize = await page.evaluate(() => parseFloat(getComputedStyle(document.getElementById("kt-input")).fontSize));
    assert.ok(fontSize >= 16, `입력창 글자 ${fontSize}px`);

    await page.click("#kt-back");
    await page.waitForFunction(() => document.querySelector(".kt-rooms-col") && getComputedStyle(document.querySelector(".kt-rooms-col")).display !== "none");
    assert.equal(await page.locator(".kt-chat-col").isVisible(), false);

    /* ESC는 카톡 화면에서 대시보드로 돌아간다 */
    await page.locator("#kt-rooms .kt-room").first().click();
    await page.waitForSelector(".kt-chat-col");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.documentElement.dataset.view === "dash");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

/* ✨ 답장 초안 · 📌 할 일 추출 — 오발송 없이 입력창 채우기 / 작업함 접수 (2026-12-03) */
test("카톡 답장 초안은 입력창에만 채우고, 할 일은 고른 담당으로 작업함에 접수한다", async () => {
  const { context, page, errors, seen } = await openContext();
  const draftCalls = [];
  try {
    await page.route("https://ai-debate-room-us.onrender.com/api/office/kakao/suggest-replies", async route => {
      let body = {};
      try { body = JSON.parse(route.request().postData() || "{}"); } catch {}
      draftCalls.push(body);
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({
          ok: true, room: body.room, sent: false, message_count: 2,
          replies: [
            { label: "짧은 확인", text: "네, 알겠습니다." },
            { label: "일정 조율", text: "조금 늦을 것 같아요." }
          ]
        })
      });
    });
    await page.route("https://ai-debate-room-us.onrender.com/api/office/kakao/extract-todos", async route => {
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({
          ok: true, room: "아내♥", message_count: 2,
          todos: [
            { title: "우유 사기", task: "집에 오는 길에 우유 사기" },
            { title: "치과 예약", task: "치과 예약 시간 확인" }
          ]
        })
      });
    });

    await unlockPage(page);
    await page.click('[data-screen="kakao"]');
    await page.waitForSelector("#kt-rooms .kt-room");
    await page.click('[data-kt-room="아내♥"]');
    await page.waitForFunction(() => document.getElementById("kt-room-title").textContent === "아내♥");

    /* ✨ 답장 초안 → 칩 2개, 칩을 누르면 입력창만 바뀐다(발송 없음) */
    await page.fill("#kt-input", "치우면 안 되는 이전 입력");
    await page.click("#kt-suggest-btn");
    await page.waitForSelector(".kt-chip-reply");
    assert.equal(await page.locator(".kt-chip-reply").count(), 2);
    assert.deepEqual(draftCalls[0], { room: "아내♥" }, "초안 요청은 방 이름만 보냅니다");

    await page.locator(".kt-chip-reply").nth(1).click();
    assert.equal(await page.inputValue("#kt-input"), "조금 늦을 것 같아요.");
    assert.equal(await page.evaluate(() => (document.activeElement || {}).id), "kt-input", "칩을 누르면 입력창에 포커스");
    /* 어느 후보가 입력창에 들어갔는지 칩에 남는다 — 다시 열어도 헷갈리지 않게 */
    assert.match(await page.locator(".kt-chip-reply").nth(1).getAttribute("class"), /is-picked/);
    assert.equal(await page.locator(".kt-chip-reply").nth(1).getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator(".kt-chip-reply").nth(0).getAttribute("aria-pressed"), "false");
    assert.match(await page.locator(".kt-chip-reply").nth(1).textContent(), /입력창에 넣음/);
    assert.equal(seen.kakao.some(i => i.method === "POST" && /\/api\/office\/kakao\/send/.test(i.url)), false, "답장 초안은 절대 자동 발송하면 안 됩니다");

    /* 📌 할 일 추출 → 🔄 릴레이 선택 → 작업함 등록(릴레이 1단계 접두사) */
    await page.click("#kt-todo-btn");
    await page.waitForSelector(".kt-todo");
    await page.selectOption("[data-kt-todo-target='0']", "relay");
    await page.click("[data-kt-todo-add='0']");
    await page.waitForSelector(".kt-todo.is-done");
    assert.match(await page.locator(".kt-todo-add").first().textContent(), /✅ 접수됨/);
    assert.ok(
      await until(() => seen.post.some(item => String(item.body.task || "").startsWith("[릴레이 1단계: 우현피클→자비스→서브봇→자비스] "))),
      "릴레이 접두사로 작업함에 접수되지 않았습니다"
    );
    assert.ok(
      await until(() => seen.post.some(item => String(item.body.task || "").endsWith("집에 오는 길에 우유 사기"))),
      "릴레이는 [릴레이 1단계] 접두사를 붙이고 지시문은 그대로 둡니다"
    );
    assert.equal(seen.kakao.some(i => i.method === "POST" && /\/api\/office\/kakao\/send/.test(i.url)), false, "할 일 등록도 카톡을 보내지 않습니다");

    /* 단독 담당(🍊 명왕서브봇)을 골라도 그 담당 접두사로 접수된다 */
    await page.selectOption("[data-kt-todo-target='1']", "subbot");
    await page.click("[data-kt-todo-add='1']");
    await page.waitForFunction(() => document.querySelectorAll(".kt-todo.is-done").length === 2);
    assert.ok(
      await until(() => seen.post.some(item => String(item.body.task || "") === "[서브봇] 치과 예약 시간 확인")),
      "[서브봇] 접두사로 작업함에 접수되지 않았습니다"
    );
    assert.ok(
      await until(() => seen.post.every(item => !String(item.body.task || "").includes("undefined"))),
      "담당 값이 작업 지시문에 새지 않아야 합니다"
    );
    /* 접수 토스트도 고른 담당에 맞게 나온다 */
    assert.match(await page.locator("#toast").textContent(), /명왕서브봇/, "토스트에 고른 담당 이름");

    /* 다른 방으로 옮기면 초안·할 일 패널은 비워진다 */
    await page.click('[data-kt-room="친가"]');
    await page.waitForFunction(() => document.getElementById("kt-room-title").textContent === "친가");
    assert.equal(await page.locator(".kt-chip-reply").count(), 0);
    assert.equal(await page.locator(".kt-todo").count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("전송을 연타해도 같은 메시지는 한 번만 예약된다", async () => {
  const { context, page, errors } = await openContext({ width: 390, height: 844 });
  const sends = [];
  try {
    await page.route("https://ai-debate-room-us.onrender.com/api/office/kakao/send", async route => {
      let body = {};
      try { body = JSON.parse(route.request().postData() || "{}"); } catch {}
      sends.push(body);
      await new Promise(resolve => setTimeout(resolve, 300));
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ ok: true, id: "kb_double_" + sends.length, status: "pending", room: body.room })
      });
    });
    await unlockPage(page);
    await page.click('[data-screen="kakao"]');
    await page.waitForSelector("#kt-rooms .kt-room");
    await page.click('[data-kt-room="아내♥"]');
    await page.waitForFunction(() => document.getElementById("kt-room-title").textContent === "아내♥");

    await page.fill("#kt-input", "한 번만 갈게");
    await page.press("#kt-input", "Enter");
    await page.press("#kt-input", "Enter");
    await page.waitForFunction(() => document.querySelectorAll("#kt-thread .kt-row.out").length >= 1);
    await page.waitForTimeout(600);
    assert.equal(sends.length, 1, `같은 메시지가 ${sends.length}번 예약됐습니다`);
    assert.equal(sends[0].msg, "한 번만 갈게");
    assert.equal(await page.inputValue("#kt-input"), "", "예약되면 입력창은 비워진다");
    assert.match(await page.locator("#kt-send").textContent(), /전송/);
    assert.equal(await page.locator("#kt-send").isEnabled(), true);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("방을 바꾼 뒤 도착한 답장 초안·할 일 응답은 새 방 화면에 표시하지 않는다", async () => {
  const { context, page, errors } = await openContext();
  let releaseDraft;
  const draftGate = new Promise(resolve => { releaseDraft = resolve; });
  const draftCalls = [];
  try {
    /* 초안 응답을 일부러 늦게 보낸다 — 그 사이 사용자가 방을 바꾸는 상황을 재현한다. */
    await page.route("https://ai-debate-room-us.onrender.com/api/office/kakao/suggest-replies", async route => {
      let body = {};
      try { body = JSON.parse(route.request().postData() || "{}"); } catch {}
      draftCalls.push(body);
      await draftGate;
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({
          ok: true, room: body.room, sent: false, message_count: 2,
          replies: [{ label: "짧은 확인", text: "네, 알겠습니다." }]
        })
      });
    });

    await unlockPage(page);
    await page.click('[data-screen="kakao"]');
    await page.waitForSelector("#kt-rooms .kt-room");
    await page.click('[data-kt-room="아내♥"]');
    await page.waitForFunction(() => document.getElementById("kt-room-title").textContent === "아내♥");

    await page.click("#kt-suggest-btn");
    assert.ok(await until(() => draftCalls.length === 1), "답장 초안 요청이 나가지 않았습니다");
    /* 응답이 도착하기 전에 다른 방으로 이동 */
    await page.click('[data-kt-room="친가"]');
    await page.waitForFunction(() => document.getElementById("kt-room-title").textContent === "친가");
    releaseDraft();
    await page.waitForTimeout(600);

    assert.equal(await page.locator(".kt-chip-reply").count(), 0, "늦게 온 초안이 새 방에 뜨면 안 됩니다");
    assert.equal(await page.locator(".kt-draft-busy").count(), 0, "초안 대기 표시가 남으면 안 됩니다");
    assert.deepEqual(errors, []);
  } finally {
    releaseDraft();
    await context.close();
  }
});

test("POST 읽기가 네트워크로 끊겨도 비밀번호를 URL로 싣는 GET으로 내려가지 않는다 (M3)", async () => {
  const { context, page, errors, seen } = await openContext(undefined, [], { readViaPost: "flaky" });
  try {
    await unlockPage(page);
    await page.click("#tasks-btn");
    await page.waitForSelector("#panel-body [data-task='101']");
    const getsBeforeFailure = seen.get.length;
    const postsBeforeFailure = seen.post.filter(item => item.body.action === "list").length;

    /* 첫 POST 읽기는 route.abort 로 끊긴다 — 서버가 POST를 모르는 것이 아니다. */
    await page.click("#refresh-btn");
    assert.ok(await until(() => (seen.flaky || 0) === 1), "POST 읽기 단절을 주입하지 못했습니다");
    await page.waitForTimeout(400);
    assert.equal(seen.get.length, getsBeforeFailure, "일시적 네트워크 오류로 GET ?pw= 폴백이 일어나면 안 됩니다");

    /* 다음 새로고침은 다시 POST로 성공한다 — 세션이 GET으로 내려앉지 않았다. */
    await page.click("#refresh-btn");
    await page.waitForSelector("#panel-body [data-task='101']");
    assert.ok(
      await until(() => seen.post.filter(item => item.body.action === "list").length > postsBeforeFailure + 1),
      "다음 읽기가 POST로 재시도되지 않았습니다"
    );
    assert.equal(seen.get.length, getsBeforeFailure, "POST가 살아 있으면 GET ?pw=를 다시 쓰지 않습니다");
    assert.deepEqual(errors.filter(message => !/ERR_FAILED|ERR_ABORTED|Failed to fetch|status of 500/.test(message)), []);
  } finally {
    await context.close();
  }
});

/* Round 12 레드팀 — offline→online 복귀 순간에 online 자동 재로드·수동 새로고침·깨우기 타이머가
   겹쳐도 카톡 상태 요청이 두 벌 돌지 않고, 배지·오류 카드가 최신 상태로 수렴하는지 본다.
   (예전 ktLoad 는 force 요청을 진행 중인 로드와 합치지 않아 같은 순간에 두 벌이 나갔다.) */
test("online 복귀와 수동 새로고침이 겹쳐도 카톡 요청은 한 벌씩만 돌고 화면은 최신으로 끝난다", async () => {
  const { context, page, errors } = await openContext({ width: 390, height: 844 });
  const stat = { status: 0, active: 0, maxActive: 0, inbox: 0 };
  const onRequest = req => {
    const url = req.url();
    if (!url.includes("/api/office/kakao/")) return;
    if (url.includes("/status")) {
      stat.status += 1;
      stat.active += 1;
      stat.maxActive = Math.max(stat.maxActive, stat.active);
    } else if (url.includes("/inbox")) {
      stat.inbox += 1;
    }
  };
  const onDone = req => {
    if (req.url().includes("/api/office/kakao/status")) stat.active = Math.max(0, stat.active - 1);
  };
  page.on("request", onRequest);
  page.on("requestfinished", onDone);
  page.on("requestfailed", onDone);
  try {
    await unlockPage(page);
    await page.click('[data-screen="kakao"]');
    await page.waitForSelector("#kt-rooms .kt-room");
    await page.waitForFunction(() => /연결됨/.test(document.getElementById("kt-chip").textContent));

    /* 끊긴 회선: 목 라우트도 응답하지 못하게 막고 오프라인으로 만든다. */
    const abortKakao = route => route.abort("internetdisconnected");
    await page.route("**/api/office/kakao/**", abortKakao);
    await context.setOffline(true);
    await page.click("#kt-refresh");
    await page.waitForSelector(".kt-fail", { timeout: 8000 });
    assert.match(await page.textContent("#kt-chip"), /오프라인/);
    assert.equal(await page.locator("#kt-wake").isVisible(), false, "끊긴 회선에서 '깨우는 중'이 남으면 안 됩니다");

    /* 복귀 순간부터 요청을 센다 — online 자동 재로드 + 수동 새로고침을 거의 동시에 일으킨다.
       응답을 잠깐 늦춰 두 로드가 반드시 겹치는 상황을 만든다(예전 코드면 두 벌이 동시에 돈다). */
    await page.unroute("**/api/office/kakao/**", abortKakao);
    await page.route("**/api/office/kakao/status", async route => {
      await new Promise(resolve => setTimeout(resolve, 600));
      await route.fallback();
    });
    stat.status = 0; stat.inbox = 0; stat.active = 0; stat.maxActive = 0;
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await page.click("#kt-refresh");

    await page.waitForFunction(() => /연결됨/.test(document.getElementById("kt-chip").textContent), null, { timeout: 15000 });
    await page.waitForFunction(() => document.querySelectorAll(".kt-fail").length === 0, null, { timeout: 15000 });
    await page.waitForTimeout(600);

    assert.equal(stat.maxActive, 1, `동시에 ${stat.maxActive}벌의 카톡 status 요청이 돌았습니다`);
    assert.ok(stat.status >= 1 && stat.status <= 3, `복귀 직후 status 요청 ${stat.status}건 — 겹친 새로고침은 한 번만 따라붙어야 합니다`);
    assert.equal(await page.locator("#kt-rooms .kt-room").count(), 3, "복구 뒤에도 저장된 방 목록은 그대로여야 합니다");
    assert.equal(await page.locator("#kt-chip").evaluate(el => el.classList.contains("is-error")), false, "복구됐는데 오류색 배지가 남았습니다");
    assert.equal(await page.locator("#kt-wake").isVisible(), false, "복구 뒤 '깨우는 중'이 남았습니다");
    assert.doesNotMatch(await page.textContent("#kt-queue"), /⚠/, "성공한 새로고침 뒤에 오류 문구가 남았습니다");
    assert.deepEqual(errors.filter(message => !/ERR_INTERNET_DISCONNECTED|ERR_FAILED|ERR_ABORTED|Failed to fetch/.test(message)), []);
  } finally {
    await context.close();
  }
});

test("📰 모바일 390×844 — 분석 결과가 하나도 없어도 다섯 기간이 모두 보인다", async () => {
  const { context, page, errors } = await openContext({ width: 390, height: 844 }, [], { emptyNews: true });
  try {
    await unlockPage(page);
    await page.click('[data-screen="news"]');
    await page.waitForFunction(() => document.documentElement.dataset.view === "news");
    await page.waitForFunction(() => document.querySelectorAll("#news-period-list details.news-acc").length === 5);
    const states = await page.locator("#news-period-list .news-acc-state").allTextContents();
    assert.deepEqual(states.map(s => s.trim()), ["결과 없음", "결과 없음", "결과 없음", "결과 없음", "결과 없음"]);
    assert.equal(await page.locator("#news-period-list .news-acc-request").count(), 5,
      "결과가 없으면 기간마다 요청 버튼이 있어야 합니다(빈 화면 금지)");
    /* 주간 인텔리전스 섹션은 사라졌고, 기간별 분석만 남는다 */
    assert.equal(await page.locator(".news-weekly").count(), 0);
    assert.equal(await page.locator("#news-period-title").count(), 1);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `가로 넘침 ${overflow}px`);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("🔄 모바일 390×844 — 릴레이 4단계 파이프가 가로 스크롤 없이 2×2로 다 보인다", async () => {
  const { context, page, errors } = await openContext({ width: 390, height: 844 }, RELAY_FIXTURES);
  try {
    await unlockPage(page);
    await page.click('[data-screen="chat"]');
    await page.waitForSelector('[data-gc-tab-btn="agents"]');
    await page.click('[data-gc-tab-btn="agents"]');
    await page.waitForFunction(() => document.querySelector(".gc-shell").getAttribute("data-gc-tab") === "agents");
    const pipe = page.locator("#gc-agent-pipe");
    assert.equal(await page.locator("#gc-agent-pipe .gc-pipe-step").count(), 4);
    const pipeBox = await pipe.evaluate(el => ({ sw: el.scrollWidth, cw: el.clientWidth }));
    assert.ok(pipeBox.sw <= pipeBox.cw + 1, `파이프 가로 넘침 ${pipeBox.sw - pipeBox.cw}px`);
    const texts = (await page.textContent("#gc-agent-pipe")).replace(/\s+/g, "");
    for (const label of ["1단계프롬프트변환", "2단계초안", "3단계팩트체크·실전팁", "4단계최종정리"]) {
      assert.ok(texts.includes(label), `${label} 가 모바일에 보이지 않습니다`);
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

/* Round 20 — 레드팀: 접두사 3단계 + 아주 긴 제목(본문에 '릴레이 4단계') + 4단계 행이
   모바일 390×844 에서 단계 배지·담당을 정확히 보여 주고 가로로 넘치지 않는지. */
const RELAY_STAGE_EDGE = [
  {
    Id: 214,
    Task: "[릴레이 3단계: 서브봇 팩트체크·실전팁] " + "광주 주말 나들이 코스 비교 ".repeat(14) + "— 릴레이 4단계 기준도 함께 확인",
    Room: "relay",
    Status: "pending",
    Reply: "[1단계 우현피클 초안 완료] 후보를 잡았습니다.\n[2단계 자비스 초안 작성 완료] 초안을 정리했습니다.",
    Result: "[1단계 우현피클 초안 완료]\n" + "- 무등산 둘레길\n".repeat(12),
    CreatedAt: "2026-12-04 09:00:00",
    UpdatedAt: "2026-12-04 09:04:00",
    Assignee: "서브봇"
  },
  {
    Id: 215,
    Task: "[릴레이 4단계: 자비스 최종 정리] 짧은 주제",
    Room: "relay",
    Status: "pending",
    Reply: "[3단계 서브봇 팩트체크·실전팁] 확인했습니다.",
    Result: "",
    CreatedAt: "2026-12-04 09:10:00",
    UpdatedAt: "2026-12-04 09:12:00",
    Assignee: "자비스"
  }
];

test("긴 제목·본문 속 '릴레이 4단계'에 속지 않고 바통 단계를 그린다 (모바일 390×844)", async () => {
  const { context, page, errors } = await openContext({ width: 390, height: 844 }, RELAY_STAGE_EDGE);
  try {
    await unlockPage(page);
    await page.click('[data-screen="chat"]');
    await page.waitForSelector('[data-gc-tab-btn="agents"]');
    await page.click('[data-gc-tab-btn="agents"]');
    await page.waitForFunction(() => document.querySelector(".gc-shell").getAttribute("data-gc-tab") === "agents");
    await page.waitForSelector('.gc-relay-thread[data-task="214"]');

    /* 3단계 접두사 행 — 본문에 '릴레이 4단계'가 있어도 바통은 3단계(서브봇)에 있다. */
    assert.deepEqual(
      await page.locator('.gc-relay-thread[data-task="214"] .gc-relay-pill').allTextContents(),
      ["완료", "완료", "바통 보유 중", "대기 중"],
      "본문의 '릴레이 4단계'를 단계로 오해했습니다"
    );
    /* 4단계 행 — 마지막 단계가 현재 바통이다. */
    assert.deepEqual(
      await page.locator('.gc-relay-thread[data-task="215"] .gc-relay-pill').allTextContents(),
      ["대기 중", "대기 중", "완료", "바통 보유 중"]
    );

    /* 접두사는 화면에서 걷어 내고, 긴 제목은 레이아웃을 밀지 않는다. */
    const title = await page.textContent('.gc-relay-thread[data-task="214"] .gc-relay-user-bubble');
    assert.ok(!title.includes("[릴레이 3단계"), "접두사가 제목에 남아 있습니다");
    assert.match(title, /광주 주말 나들이 코스 비교/);
    const thread = await page.locator('.gc-relay-thread[data-task="214"]').evaluate(el => ({ sw: el.scrollWidth, cw: el.clientWidth }));
    assert.ok(thread.sw <= thread.cw + 1, `릴레이 스레드 가로 넘침 ${thread.sw - thread.cw}px`);
    const doc = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(doc <= 1, `문서 가로 넘침 ${doc}px`);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

/* Round 21 — 접두사에 단계 표기가 없는 릴레이 행. 실제 작업함 GET 은 I열(Assignee)을 주지 않으므로
   화면은 Reply/Result 의 `[n단계 …]` 머리말로 바통 위치를 계산해야 한다(모바일 390×844). */
const RELAY_STAGE_FALLBACK = [
  {
    Id: 221,
    Task: "[릴레이] 챗지피티 연환산매출 정체 이유",
    Room: "relay",
    Status: "pending",
    Reply: "[1단계 우현피클 프롬프트 변환 완료] 프롬프트를 정리했습니다.\n[2단계 자비스 초안 작성 완료] 초안을 정리했습니다.",
    Result: "",
    CreatedAt: "2026-12-04 11:00:00",
    UpdatedAt: "2026-12-04 11:06:00"
  },
  {
    Id: 222,
    Task: "릴레이 최종 정리 부탁 — 주말 나들이 코스",
    Room: "relay",
    Status: "pending",
    Reply: "[1단계 우현피클] 후보를 잡았습니다.\n[2단계 자비스] 초안입니다.",
    Result: "[1단계 우현피클]\n- 무등산\n[2단계 자비스]\n- 초안\n[3단계 서브봇 팩트체크·실전팁] 확인했습니다.",
    CreatedAt: "2026-12-04 11:20:00",
    UpdatedAt: "2026-12-04 11:32:00"
  },
  {
    Id: 223,
    Task: "[릴레이] 끝난 정리",
    Room: "relay",
    Status: "done",
    Reply: "[1단계 우현피클 초안 완료]\n[2단계 자비스 초안 작성 완료]",
    Result: "",
    CreatedAt: "2026-12-04 10:00:00",
    UpdatedAt: "2026-12-04 10:30:00"
  }
];

test("접두사에 단계가 없어도 Reply/Result 머리말로 바통 담당을 계산한다 (모바일 390×844)", async () => {
  const { context, page, errors } = await openContext({ width: 390, height: 844 }, RELAY_STAGE_FALLBACK);
  try {
    await unlockPage(page);
    await page.click('[data-screen="chat"]');
    await page.waitForSelector('[data-gc-tab-btn="agents"]');
    await page.click('[data-gc-tab-btn="agents"]');
    await page.waitForFunction(() => document.querySelector(".gc-shell").getAttribute("data-gc-tab") === "agents");
    await page.waitForSelector('.gc-relay-thread[data-task="221"]');

    /* 1·2단계가 끝났다 → 바통은 3단계 서브봇. 예전에는 1단계(우현)로 보였다. */
    assert.deepEqual(
      await page.locator('.gc-relay-thread[data-task="221"] .gc-relay-pill').allTextContents(),
      ["완료", "완료", "바통 보유 중", "대기 중"]
    );
    const strip221 = page.locator('.gc-task-turn[data-task="221"] .gc-relay-strip').first();
    assert.equal(await strip221.getAttribute("data-stage"), "3");
    assert.match(await strip221.textContent(), /현재 담당.*서브봇/);

    /* 3단계까지 끝났다(Reply·Result 에 나뉘어 기록) → 4단계 자비스가 바통. */
    assert.deepEqual(
      await page.locator('.gc-relay-thread[data-task="222"] .gc-relay-pill').allTextContents(),
      ["완료", "완료", "완료", "바통 보유 중"]
    );
    const strip222 = page.locator('.gc-task-turn[data-task="222"] .gc-relay-strip').first();
    assert.equal(await strip222.getAttribute("data-stage"), "4");
    assert.match(await strip222.textContent(), /현재 담당.*자비스/);

    /* 끝난 행은 마지막 단계 완료 — 머리말이 2단계까지만 있어도 4단계 완료. */
    const strip223 = page.locator('.gc-task-turn[data-task="223"] .gc-relay-strip').first();
    assert.match(await strip223.textContent(), /4단계 완료/);

    /* 모바일 가로 넘침 0 */
    const docW = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(docW <= 1, `문서 가로 넘침 ${docW}px`);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

/* Round 21 — 📚 옵시디언 검색방: 코드 안 [[...]] 는 칩이 아니고, 같은 질문의 옛 답이
   새 접수 말풍선을 지우지 않는다(모바일 390×844). */
const OBS_NOTE_TASKS = [
  {
    Id: 303,
    Task: "[자비스] [옵시디언 검색] 코드 예시가 있는 노트 찾아줘",
    Room: "obsidian",
    Status: "done",
    Reply: "노트를 찾았습니다",
    Result: "실제 노트: [[진짜 노트]] 와 [[광주 코스#일정]]\n```md\n예시: [[코드 안 노트]]\n```\n인라인 `[[인라인 노트]]` 도 예시입니다.",
    CreatedAt: "2026-12-04 09:00:00",
    UpdatedAt: "2026-12-04 09:05:00"
  },
  {
    Id: 304,
    Task: "[자비스] [옵시디언 검색] 지난 회의에서 정한 것 찾아줘",
    Room: "obsidian",
    Status: "done",
    Reply: "지난 회의 정리입니다",
    Result: "[[회의록 11월]]",
    CreatedAt: "2026-12-04 08:00:00",
    UpdatedAt: "2026-12-04 08:04:00"
  }
];

test("옵시디언 답변 칩은 코드 안 링크를 빼고, 같은 질문의 옛 답이 새 접수를 지우지 않는다 (모바일 390×844)", async () => {
  const { context, page, errors } = await openContext({ width: 390, height: 844 }, OBS_NOTE_TASKS);
  const posts = [];
  page.on("request", req => {
    if (req.method() === "POST" && req.url().includes("script.google.com")) {
      try { posts.push(JSON.parse(req.postData() || "{}")); } catch {}
    }
  });
  try {
    await unlockPage(page);
    await page.click('[data-screen="chat"]');
    await page.waitForSelector('[data-gc-tab-btn="obsidian"]');
    await page.click('[data-gc-tab-btn="obsidian"]');
    await page.waitForSelector('[data-obs-task="303"]');

    /* 코드블록·인라인 코드 안의 링크는 칩이 되지 않는다. */
    assert.deepEqual(
      await page.locator('[data-obs-task="303"] [data-obs-copy]').allTextContents(),
      ["📄 [[진짜 노트]]", "📄 [[광주 코스]]"]
    );

    /* 이미 끝난 같은 질문(#304)이 있어도 새 질문은 접수 말풍선으로 보여야 한다. */
    await page.click('[data-obs-chip="지난 회의에서 정한 것 찾아줘"]');
    await page.waitForSelector(".gc-obs-pending");
    assert.equal(await page.locator(".gc-obs-pending").count(), 1, "옛 답이 새 접수 말풍선을 지웠습니다");
    assert.match(await page.textContent(".gc-obs-pending"), /지난 회의에서 정한 것 찾아줘/);
    assert.equal((await page.textContent("#gc-obs-count")).trim(), "3", "접수 중인 질문도 세야 합니다");
    const sent = posts.filter(p => String(p.task || "").includes("[옵시디언 검색]")).pop();
    assert.ok(sent, "작업함 POST 가 없습니다");
    assert.equal(sent.room, "obsidian");
    assert.equal(sent.task, "[자비스] [옵시디언 검색] 지난 회의에서 정한 것 찾아줘");

    const docW = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(docW <= 1, `문서 가로 넘침 ${docW}px`);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

/* Round 21 — 📰 뉴스 분석 응답이 실패했을 때 '분석 없음'으로 단정하지 않는다( 모바일 390×844). */
test("📰 뉴스 분석을 불러오지 못하면 결과 없음이 아니라 확인 실패로 보인다", async () => {
  const { context, page, errors } = await openContext({ width: 390, height: 844 });
  let calls = 0;
  await page.route("https://ai-debate-room-us.onrender.com/api/office/news-analyses", route => {
    calls += 1;
    return route.fulfill({
      status: 500,
      contentType: "application/json; charset=utf-8",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ ok: false, error: "boom" })
    });
  });
  try {
    await unlockPage(page);
    await page.click('[data-screen="news"]');
    await page.waitForFunction(() => document.documentElement.dataset.view === "news");
    await page.waitForFunction(() => /불러오지 못했어요/.test(document.getElementById("news-period-list").textContent));
    const badges = await page.locator("#news-period-list .news-acc-state").allTextContents();
    assert.equal(badges.length, 5);
    assert.ok(badges.every(b => b.trim() === "확인 실패"), `배지가 '결과 없음'으로 단정했습니다: ${badges.join(",")}`);
    assert.equal(await page.locator("#news-period-list .news-acc-request").count(), 0,
      "결과 유무를 모르는 상태에서 재요청 버튼을 권하지 않습니다");
    assert.ok(calls >= 1);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `가로 넘침 ${overflow}px`);
    /* 500 응답은 브라우저가 콘솔에 남긴다 — 의도한 실패이므로 그 줄만 빼고 JS 오류가 없어야 한다. */
    assert.deepEqual(errors.filter(e => !/status of 500/.test(e)), []);
  } finally {
    await context.close();
  }
});

/* Round 21 — 🎁 경품 이벤트: 칩 숫자는 반대쪽 필터를 반영하고, 새로고침이 실패해도
   마지막으로 받은 목록을 숨기지 않는다(모바일 390×844). */
test("🎁 경품 필터 숫자·갱신 실패 표시가 목록과 어긋나지 않는다", async () => {
  const { context, page, errors } = await openContext({ width: 390, height: 844 });
  let failEvents = false;
  await page.route("https://ai-debate-room-us.onrender.com/api/office/events", (route) => {
    if (failEvents) {
      return route.fulfill({
        status: 500,
        contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ ok: false, error: "boom" })
      });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({
        ok: true,
        configured: true,
        updated_at: "2026-12-04 09:10",
        items: [
          { id: "1", owner: "우현", event: "환경 퀴즈", deadline: "2026-12-09", draw_date: "2026-12-11", status: "발표대기", link: "", note: "" },
          { id: "2", owner: "오공", event: "만족도 조사", deadline: "2026-12-06", draw_date: "2026-12-18", status: "응모완료", link: "", note: "" },
          { id: "3", owner: "오공", event: "지난 응모", deadline: "2026-11-20", draw_date: "2026-12-02", status: "응모완료", link: "", note: "" }
        ],
        counts: { "응모완료": 2, "발표대기": 1 },
        owners: { "오공": 2, "우현": 1 }
      })
    });
  });
  try {
    await unlockPage(page);
    await page.waitForFunction(() => document.querySelectorAll("#dash-events-list .ev-row").length === 3);

    /* 오공을 고르면 상태 칩도 오공 안의 수(응모완료 2)만 보인다 — 발표대기(우현)는 사라진다. */
    await page.click('[data-ev-owner="오공"]');
    await page.waitForFunction(() => document.querySelectorAll("#dash-events-list .ev-row").length === 2);
    const chips = (await page.locator("#dash-events-summary [data-ev-status]").allTextContents()).map(t => t.trim());
    assert.deepEqual(chips, ["응모완료 2"], `칩 숫자가 담당 필터를 반영하지 않습니다: ${chips.join(" | ")}`);

    /* 같은 상태 안에서 지난 마감(11/20)은 앞으로 올 마감(12/06) 뒤로 간다. */
    const names = await page.locator("#dash-events-list .ev-name").allTextContents();
    assert.deepEqual(names, ["만족도 조사", "지난 응모"]);

    await page.click('[data-ev-owner="all"]');
    await page.waitForFunction(() => document.querySelectorAll("#dash-events-list .ev-row").length === 3);

    /* 새로고침이 실패해도 마지막 목록은 남고, 갱신 실패를 알린다. */
    failEvents = true;
    await page.click("#dash-events-refresh");
    await page.waitForFunction(() => /갱신하지 못했습니다/.test(document.getElementById("dash-events-list").textContent));
    assert.equal(await page.locator("#dash-events-list .ev-row").count(), 3, "실패한 새로고침이 목록을 지웠습니다");

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `가로 넘침 ${overflow}px`);
    assert.deepEqual(errors.filter(e => !/status of 500/.test(e)), []);
  } finally {
    await context.close();
  }
});

/* ── Round 23 — 실데이터 모양에서 드러난 클릭·정렬 결함 고정 ───────────────── */

test("🔄 릴레이 스레드의 '결과 전문 보기'는 펼쳐지고 작업 상세 모달을 띄우지 않는다", async () => {
  const longBody = "[1단계 우현피클 프롬프트 변환 완료] 원 질문을 사실 정리→원인 6개 분해 구조로 확장했습니다.\n"
    + "[2단계 자비스 초안 작성 완료] WSJ 12-03 보도 기준으로 6개 원인을 수치와 함께 분해했습니다.\n"
    + "[3단계 서브봇 팩트체크·실전팁] " + "수치와 출처를 확인했습니다. ".repeat(20) + "\n"
    + "[4단계 자비스 최종 정리] " + "최종 정리 본문입니다. ".repeat(30);
  const RELAY_TASKS = [{
    Id: 301, Room: "relay", Status: "done", Assignee: "자비스",
    Task: "[릴레이 4단계: 자비스 최종 정리] 챗지피티 연환산매출 정체 이유",
    Reply: "[1단계 …]\n[2단계 …]\n[3단계 …]\n[4단계 …]",
    Result: longBody,
    CreatedAt: "2026-12-04 13:31:00", UpdatedAt: "2026-12-04 14:17:00"
  }];
  const { context, page, errors } = await openContext({ width: 390, height: 844 }, RELAY_TASKS);
  try {
    await unlockPage(page);
    await page.click('[data-screen="chat"]');
    await page.waitForSelector('[data-gc-tab-btn="agents"]');
    await page.click('[data-gc-tab-btn="agents"]');
    await page.waitForFunction(() => document.querySelector(".gc-shell").getAttribute("data-gc-tab") === "agents");
    const thread = page.locator('.gc-relay-thread[data-task="301"]');
    await thread.waitFor();
    assert.equal(await page.locator("#task-modal").isVisible(), false, "들어가자마자 모달이 떠 있습니다");

    /* 카드 안의 접기/펼치기는 그 요소만의 일 — 펼쳐지고 모달은 열리지 않는다. */
    const more = thread.locator("details.gc-relay-more");
    assert.equal(await more.count(), 1, "긴 결과 본문은 접었다 펼 수 있어야 합니다");
    await more.locator("summary").click();
    await page.waitForTimeout(300);
    assert.equal(await more.evaluate(el => el.open), true, "'결과 전문 보기'가 펼쳐지지 않았습니다");
    assert.equal(await page.locator("#task-modal").isVisible(), false, "접기/펼치기 클릭이 작업 상세 모달을 띄웠습니다");

    /* 복사 버튼도 모달을 띄우지 않는다(기존 stopPropagation 유지). */
    await thread.locator("[data-task-copy]").first().click();
    await page.waitForTimeout(200);
    assert.equal(await page.locator("#task-modal").isVisible(), false, "복사 버튼이 모달을 띄웠습니다");

    /* 카드 본문(버튼·details 밖)을 누르면 상세가 열린다 — 기존 동작 유지. */
    await thread.locator(".gc-relay-who").first().click();
    await page.waitForTimeout(200);
    assert.equal(await page.locator("#task-modal").isVisible(), true, "카드 본문 클릭으로 상세가 열려야 합니다");
    await page.click("#tm-close");
    await page.waitForTimeout(200);
    assert.equal(await page.locator("#task-modal").isVisible(), false);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("📋 작업함 '최근 결과물'은 시트 순서와 무관하게 만든 시각 최신 12건을 보여 준다", async () => {
  /* 실제 시트처럼 오래된 행이 먼저 오는 14건 + 기본 101행. */
  const ROWS = Array.from({ length: 14 }, (_, i) => ({
    Id: 401 + i, Room: "research", Status: "done",
    Task: `모의 완료 작업 ${401 + i}`, Reply: "완료",
    CreatedAt: `2026-12-0${1 + Math.floor(i / 5)} ${String(9 + (i % 5)).padStart(2, "0")}:00:00`,
    UpdatedAt: `2026-12-0${1 + Math.floor(i / 5)} ${String(9 + (i % 5)).padStart(2, "0")}:10:00`
  }));
  const { context, page, errors } = await openContext({ width: 390, height: 844 }, ROWS);
  try {
    await unlockPage(page);
    await page.click("#tasks-btn");
    await page.waitForSelector("#panel-body [data-task]");
    await page.waitForTimeout(300);
    const ids = await page.evaluate(() =>
      Array.from(document.querySelectorAll("#panel-body .task-rows [data-task]")).map(el => Number(el.getAttribute("data-task")))
    );
    assert.equal(ids.length, 12, `최근 12건이어야 합니다: ${ids.join(",")}`);
    assert.equal(ids[0], 414, `가장 최근 작업이 맨 위여야 합니다: ${ids.join(",")}`);
    assert.deepEqual(ids, [414, 413, 412, 411, 410, 409, 408, 407, 406, 405, 404, 403], "최신순 12건");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `가로 넘침 ${overflow}px`);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});
