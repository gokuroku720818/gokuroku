# round63 Office events fixture — 실제 파이프라인이 만든 응답

`round63-office-events.json` 은 화면 E2E(`tests/round63-completeness.test.mjs`)가 쓰는
**실데이터** 응답이다. 손으로 쓰지 않았고, 아래 순서로 실제 코드가 만들었다.

1. 시트 `Events` 원본을 옮긴 `state` 브랜치 `06_Archive/_system/events.json`(실제 행)에서
   앞 3행을 가져와, 사람이 시트에 적는 것과 같은 한 자리 시(`2026-12-06 8:26:00`)를
   상태 `updated_at`·첫 행 `UpdatedAt` 에 넣었다.
2. `scheduled-actions/⚙️-자동화-상태-스냅샷/snapshot.py` 의 `parse_events` 가 그 값을
   `2026-12-06 08:26:00` 으로 보정한다(Round 61~62 계약 `instant`).
3. 백엔드 `office_api` 의 `/api/office/events` 핸들러(aiohttp TestClient, `fetch_note_text` 목)가
   `06_Archive/_system/events.json` 을 읽어 응답을 만들었다 — 이 파일이 그 응답 그대로다.
4. 화면은 이 응답을 `/api/office/events` 목으로 받아 `#dash-events-note`·`#dash-events-list` 에 그린다.

다시 만들 때(계약·응답 모양이 바뀌면):

```bash
cd repos/ai-debate-room
python - <<'PY'
# 위 1~3 을 그대로 실행해 tests/fixtures/round63-office-events.json 에 덮어쓴다.
PY
```

픽스처의 모든 `updated_at` 은 `YYYY-MM-DD HH:MM:SS`(두 자리 시)다. 화면은 이 모양만 그리고,
한 자리 시는 스냅샷·백엔드가 보정한다 — 그 보정이 끊기면 E2E 가 `08:26` 을 찾지 못해 실패한다.
