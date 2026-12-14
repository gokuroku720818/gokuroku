#!/usr/bin/env node
/* 성능 예산 게이트 (Neon Round 21 감독 적용). 예산 = 2026-12-15 실측 gz +15%. */
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const BUDGETS = [
  ["index.html", 11000],
  ["app.js", 193000],
  ["agent-chat.js", 21000],
  ["styles.css", 41000],
];
let failed = false;
for (const [file, budget] of BUDGETS) {
  const raw = readFileSync(file);
  const gz = gzipSync(raw, { level: 9 }).length;
  const ok = gz <= budget;
  if (!ok) failed = true;
  console.log(`${ok ? "PASS" : "FAIL"} ${file} gz=${gz} budget=${budget}`);
}
process.exit(failed ? 1 : 0);
