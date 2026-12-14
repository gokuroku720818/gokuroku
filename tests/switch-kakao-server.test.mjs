import test from "node:test";
import assert from "node:assert/strict";
import { buildNextConfig } from "../scripts/switch-kakao-server.mjs";

test("switch-kakao-server buildNextConfig 는 active 를 교체하고 switch_epoch 를 1 올린다", () => {
  const cur = {
    active: "sub",
    switch_epoch: 2,
    drain_timeout_sec: 30,
    servers: {
      main: "https://ai-debate-room-us.onrender.com",
      sub: "https://ai-debate-room-sub.onrender.com"
    }
  };
  const next = buildNextConfig(cur, "main");
  assert.equal(next.active, "main");
  assert.equal(next.switch_epoch, 3);
  assert.equal(next.drain_timeout_sec, 30);
  assert.deepEqual(next.servers, cur.servers);
});

test("switch-kakao-server buildNextConfig 는 main/sub 외의 대상과 잘못된 epoch 를 거부한다", () => {
  const cur = {
    active: "sub",
    switch_epoch: 2,
    drain_timeout_sec: 30,
    servers: {
      main: "https://ai-debate-room-us.onrender.com",
      sub: "https://ai-debate-room-sub.onrender.com"
    }
  };
  assert.throws(() => buildNextConfig(cur, "evil"), /허용되지 않은 대상/);
  assert.throws(() => buildNextConfig({ ...cur, switch_epoch: 0 }, "main"), /정수가 아닙니다/);
});
