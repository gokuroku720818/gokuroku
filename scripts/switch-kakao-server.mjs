#!/usr/bin/env node
/* 카톡 브릿지 메인(us) ↔ 서브(sub) 무손실 순환 전환 CLI.
 *
 * 사용법:
 *   node scripts/switch-kakao-server.mjs status
 *   node scripts/switch-kakao-server.mjs main [--dry-run] [--skip-handoff]
 *   node scripts/switch-kakao-server.mjs sub  [--dry-run] [--skip-handoff]
 *
 * 동작 순서(전환 시):
 *   1. 구 서버 POST /api/kakao/handoff/export (옵시디언·스냅샷 강제 백업 + standby=true 로 Split-brain 차단)
 *   2. 새 서버 GET /health 워밍 → POST /api/kakao/handoff/import (최신 스냅샷 즉시 병합 + standby 해제)
 *   3. kakao-server.json 의 active 교체 + switch_epoch 자동 +1
 *
 * 인증: 환경변수 OFFICE_STATUS_KEY 또는 BRIDGE_SECRET 사용(값은 절대 출력하지 않는다).
 */

import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CONFIG_PATH = resolve(REPO_ROOT, "kakao-server.json");
const ALLOWED_TARGETS = new Set(["main", "sub"]);
const HTTP_TIMEOUT_MS = 25_000;

export function buildNextConfig(current, target) {
  if (!ALLOWED_TARGETS.has(target)) {
    throw new Error(`허용되지 않은 대상입니다: ${target} (main 또는 sub)`);
  }
  if (!current || typeof current !== "object" || !current.servers) {
    throw new Error("kakao-server.json 형식이 올바르지 않습니다");
  }
  if (!current.servers[target]) {
    throw new Error(`kakao-server.json servers.${target} 주소가 없습니다`);
  }
  const prevEpoch = Number(current.switch_epoch);
  if (!Number.isInteger(prevEpoch) || prevEpoch < 1) {
    throw new Error(`switch_epoch 가 정수가 아닙니다: ${current.switch_epoch}`);
  }
  return {
    active: target,
    switch_epoch: prevEpoch + 1,
    drain_timeout_sec: Number(current.drain_timeout_sec) || 30,
    servers: {
      main: String(current.servers.main),
      sub: String(current.servers.sub)
    }
  };
}

function resolveBridgeKey() {
  return String(process.env.OFFICE_STATUS_KEY || process.env.BRIDGE_SECRET || "").trim();
}

async function fetchJson(url, { method = "GET", key = "", body = null, timeoutMs = HTTP_TIMEOUT_MS } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const headers = { Accept: "application/json" };
  if (key) headers["X-Bridge-Key"] = key;
  if (body != null) headers["Content-Type"] = "application/json";
  try {
    const resp = await fetch(url, {
      method,
      headers,
      body: body != null ? JSON.stringify(body) : undefined,
      signal: ctrl.signal
    });
    const text = await resp.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    return { ok: resp.ok, status: resp.status, data };
  } finally {
    clearTimeout(timer);
  }
}

async function showStatus(cfg, key) {
  console.log(`[kakao-server.json] active=${cfg.active} switch_epoch=${cfg.switch_epoch} drain=${cfg.drain_timeout_sec}s`);
  for (const name of ["main", "sub"]) {
    const base = String(cfg.servers[name] || "").replace(/\/+$/, "");
    const mark = cfg.active === name ? "ACTIVE" : "standby";
    try {
      const health = await fetchJson(`${base}/health`, { timeoutMs: 12_000 });
      let detail = `health=${health.status}`;
      if (key) {
        const st = await fetchJson(`${base}/api/kakao/status`, { key, timeoutMs: 12_000 });
        if (st.ok && st.data) {
          const sb = st.data.state_backup || {};
          const counts = st.data.state_counts || {};
          const out = st.data.outbox_counts || {};
          detail += ` inbound=${counts.inbound ?? "?"} pending=${out.pending ?? 0} standby=${Boolean(sb.standby)}`;
        } else {
          detail += ` status_http=${st.status}`;
        }
      }
      console.log(`  - ${name.padEnd(4)} (${mark.padEnd(7)}) ${base} :: ${detail}`);
    } catch (err) {
      console.log(`  - ${name.padEnd(4)} (${mark.padEnd(7)}) ${base} :: unreachable (${err.name})`);
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = String(args[0] || "status").trim().toLowerCase();
  const dryRun = args.includes("--dry-run");
  const skipHandoff = args.includes("--skip-handoff");

  const cfg = JSON.parse(await readFile(CONFIG_PATH, "utf8"));
  const key = resolveBridgeKey();

  if (cmd === "status") {
    await showStatus(cfg, key);
    return;
  }
  if (!ALLOWED_TARGETS.has(cmd)) {
    console.error("사용법: node scripts/switch-kakao-server.mjs <status|main|sub> [--dry-run] [--skip-handoff]");
    process.exit(1);
  }
  if (cfg.active === cmd) {
    console.log(`이미 active=${cmd} (switch_epoch=${cfg.switch_epoch}) 상태입니다.`);
    return;
  }

  const fromName = cfg.active;
  const fromBase = String(cfg.servers[fromName]).replace(/\/+$/, "");
  const toBase = String(cfg.servers[cmd]).replace(/\/+$/, "");
  const nextCfg = buildNextConfig(cfg, cmd);

  console.log(`전환 계획: ${fromName}(${fromBase}) → ${cmd}(${toBase}) · switch_epoch ${cfg.switch_epoch} → ${nextCfg.switch_epoch}`);
  if (dryRun) {
    console.log("[dry-run] 실제 서버 호출과 파일 저장을 건너뜁니다.");
    console.log(JSON.stringify(nextCfg, null, 2));
    return;
  }

  if (!skipHandoff) {
    if (!key) {
      console.error("오류: OFFICE_STATUS_KEY(또는 BRIDGE_SECRET) 환경변수가 없습니다. 무손실 핸드오프 없이 설정만 바꾸려면 --skip-handoff 를 지정하세요.");
      process.exit(1);
    }
    console.log(`1/3 구 서버(${fromName}) 상태 백업 + standby 전환 중…`);
    const exp = await fetchJson(`${fromBase}/api/kakao/handoff/export`, {
      method: "POST",
      key,
      body: { standby: true, flush_obsidian: true },
      timeoutMs: 45_000
    });
    if (!exp.ok || !exp.data?.ok) {
      throw new Error(`구 서버 handoff/export 실패 (HTTP ${exp.status})`);
    }
    console.log(`    완료: inbound=${exp.data.state_counts?.inbound ?? "?"} pending=${exp.data.outbox_counts?.pending ?? 0} standby=${exp.data.standby}`);

    console.log(`2/3 새 서버(${cmd}) 워밍 및 최신 스냅샷 병합 중…`);
    await fetchJson(`${toBase}/health`, { timeoutMs: 60_000 }).catch(() => null);
    const imp = await fetchJson(`${toBase}/api/kakao/handoff/import`, {
      method: "POST",
      key,
      body: {},
      timeoutMs: 45_000
    });
    if (!imp.ok || !imp.data?.ok) {
      throw new Error(`새 서버 handoff/import 실패 (HTTP ${imp.status})`);
    }
    console.log(`    완료: restored inbound=${imp.data.restored?.inbound ?? 0} outbox=${imp.data.restored?.outbox ?? 0} total_inbound=${imp.data.state_counts?.inbound ?? "?"}`);
  } else {
    console.log("[skip-handoff] 서버 API 동기화를 건너뛰고 kakao-server.json 만 갱신합니다.");
  }

  console.log("3/3 kakao-server.json 저장 중…");
  await writeFile(CONFIG_PATH, `${JSON.stringify(nextCfg, null, 2)}\n`, "utf8");
  console.log(`전환 파일 갱신 완료: active=${nextCfg.active}, switch_epoch=${nextCfg.switch_epoch}`);
  console.log("다음 단계: git add kakao-server.json && git commit -m \"chore(kakao): switch bridge active=" + nextCfg.active + " (epoch " + nextCfg.switch_epoch + ")\" && git push");
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main().catch((err) => {
    console.error("전환 실패:", err.message || err);
    process.exit(1);
  });
}
