/* e2e 공용 픽스처·헬퍼 — 라운드 파일마다 복사돼 있던 것을 한 곳으로 (Round 54).

   Round 38 이 `tests/lib/office-page.mjs` 로 정적 서버·`?e2e=1` 주소를 모았지만, **상태 payload
   암호화**(`encryptStatusFixture`)는 12개 테스트 파일에 그대로 복사돼 있었다. 두 가지 모양이었다.

   - `{v, alg, kdf, iter, salt, iv, ct, generatedAt}` 객체를 돌려주고 부르는 쪽이 `JSON.stringify`
   - 같은 것을 안에서 `JSON.stringify` 해 문자열로 돌려줌

   같은 PBKDF2 150000회·AES-GCM-256 규칙이 12벌이면, 제품의 복호화 규칙이 바뀔 때 한 벌만 고쳐도
   나머지 11개 테스트는 옛 규칙으로 조용히 통과한다. 이제 규칙은 여기 한 곳이고, 각 파일은 자기
   비밀번호(`TEST_PASS`)만 바인딩한다.

   `listText`(`readText(page, "#dash-open-tasks", pattern)`) 세 벌도 사라졌다 — 이제 그 자리는
   `expectText(page, "#dash-open-tasks", pattern)` 한 줄이다(기다림+단언).
*/

import { createCipheriv, pbkdf2Sync, randomBytes } from "node:crypto";

export const STATUS_KDF_ITER = 150000;

/* 상태 payload → 암호화 봉투 객체. 비밀번호가 다르면 제품이 복호화에 실패한다(그 자체가 테스트). */
export function encryptStatusEnvelope(payload, password) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = pbkdf2Sync(password, salt, STATUS_KDF_ITER, 32, "sha256");
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plaintext = JSON.stringify(payload);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return {
    v: 1,
    alg: "AES-GCM-256",
    kdf: "PBKDF2-SHA256",
    iter: STATUS_KDF_ITER,
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    ct: ct.toString("base64"),
    generatedAt: payload.generatedAt
  };
}

/* 상태 payload → data/status.enc.json 에 그대로 쓰는 본문(문자열). */
export function encryptStatusBody(payload, password) {
  return JSON.stringify(encryptStatusEnvelope(payload, password));
}
