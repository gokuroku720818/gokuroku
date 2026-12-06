/* 계약 파일 로더 — 테스트마다 `readFileSync`·`join(REPO_ROOT, ...)` 두 줄을 반복하지 않게(Round 78).
 *
 * 14개 테스트 파일이 같은 두 줄로 계약을 읽고 있었다. 값이 아니라 **경로 규칙**을 한 곳에 두면
 * 계약 파일 이름이 바뀔 때 고칠 자리가 하나다.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const CONTRACT_REL = "contracts/ssalmeok.contract.json";
export const REPO_ROOT_URL = new URL("../../", import.meta.url);
export const REPO_ROOT = fileURLToPath(REPO_ROOT_URL);

export function loadContract(root = REPO_ROOT_URL) {
  return JSON.parse(readFileSync(new URL(CONTRACT_REL, root), "utf8"));
}
