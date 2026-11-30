import test from "node:test";
import assert from "node:assert/strict";
import { validateEncryptedStatus } from "../scripts/validate-encrypted-status.mjs";

const valid = {
  v: 1,
  alg: "AES-GCM-256",
  kdf: "PBKDF2-SHA256",
  iter: 150000,
  salt: Buffer.alloc(16, 1).toString("base64"),
  iv: Buffer.alloc(12, 2).toString("base64"),
  ct: Buffer.alloc(48, 3).toString("base64")
};

test("accepts the expected AES-GCM encrypted status envelope and timestamp metadata", () => {
  assert.equal(validateEncryptedStatus(valid), true);
  assert.equal(validateEncryptedStatus({ ...valid, generatedAt: "2026-12-01T04:13:59+09:00" }), true);
});

test("rejects plaintext status objects and unexpected fields", () => {
  assert.throws(() => validateEncryptedStatus({ tasks: [], rooms: [] }));
  assert.throws(() => validateEncryptedStatus({ ...valid, plaintext: true }));
});

test("rejects weak KDF settings and invalid AES-GCM IV lengths", () => {
  assert.throws(() => validateEncryptedStatus({ ...valid, iter: 1000 }));
  assert.throws(() => validateEncryptedStatus({ ...valid, iv: Buffer.alloc(16).toString("base64") }));
});

test("rejects malformed or undersized encryption material", () => {
  assert.throws(() => validateEncryptedStatus({ ...valid, salt: "not-base64!" }));
  assert.throws(() => validateEncryptedStatus({ ...valid, salt: Buffer.alloc(8).toString("base64") }));
  assert.throws(() => validateEncryptedStatus({ ...valid, ct: Buffer.alloc(8).toString("base64") }));
});

test("rejects malformed generatedAt metadata", () => {
  assert.throws(() => validateEncryptedStatus({ ...valid, generatedAt: "not-a-date" }));
});
