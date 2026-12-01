#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const REQUIRED_KEYS = ["v", "alg", "kdf", "iter", "salt", "iv", "ct"];

function decodeBase64(value, name) {
  if (typeof value !== "string" || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new Error(`${name}: invalid base64`);
  }
  const bytes = Buffer.from(value, "base64");
  if (bytes.toString("base64") !== value) throw new Error(`${name}: non-canonical base64`);
  return bytes;
}

export function validateEncryptedStatus(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("암호화 현황 데이터는 JSON 객체여야 합니다.");
  }
  const keys = Object.keys(value).sort();
  const allowedKeys = [...REQUIRED_KEYS, "generatedAt"].sort();
  if (REQUIRED_KEYS.some(key => !Object.hasOwn(value, key)) ||
      keys.some(key => !allowedKeys.includes(key))) {
    throw new Error("암호화 현황 데이터 필드 구성이 예상과 다릅니다.");
  }
  if (value.generatedAt !== undefined &&
      (typeof value.generatedAt !== "string" || Number.isNaN(Date.parse(value.generatedAt)))) {
    throw new Error("generatedAt 타임스탬프 형식이 올바르지 않습니다.");
  }
  if (value.v !== 1 || value.alg !== "AES-GCM-256" || value.kdf !== "PBKDF2-SHA256") {
    throw new Error("지원하지 않는 암호화 형식입니다.");
  }
  if (!Number.isInteger(value.iter) || value.iter < 100000) {
    throw new Error("PBKDF2 반복 횟수가 안전 기준보다 낮거나 올바르지 않습니다.");
  }
  if (decodeBase64(value.salt, "salt").length < 16) {
    throw new Error("salt는 최소 16바이트여야 합니다.");
  }
  if (decodeBase64(value.iv, "iv").length !== 12) {
    throw new Error("AES-GCM IV는 12바이트여야 합니다.");
  }
  if (decodeBase64(value.ct, "ct").length < 16) {
    throw new Error("암호문이 너무 짧거나 비어 있습니다.");
  }
  return true;
}

async function main() {
  const path = process.argv[2] || "data/status.enc.json";
  try {
    const parsed = JSON.parse(await readFile(path, "utf8"));
    validateEncryptedStatus(parsed);
    console.log(`${path}: AES-GCM encrypted payload shape OK`);
  } catch (error) {
    console.error(`암호화 현황 데이터 검증 실패: ${error.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
