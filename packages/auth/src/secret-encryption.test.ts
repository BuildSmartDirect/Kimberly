import { describe, expect, it } from "vitest";

import { decryptSecret, encryptSecret } from "./secret-encryption";

const KEY = "a".repeat(64);
const OTHER_KEY = "b".repeat(64);

describe("secret encryption", () => {
  it("round-trips a secret through encrypt/decrypt", () => {
    const encrypted = encryptSecret("my-secret-value", KEY);
    expect(decryptSecret(encrypted, KEY)).toBe("my-secret-value");
  });

  it("produces different ciphertext for the same secret on each call (random IV)", () => {
    expect(encryptSecret("same-secret", KEY)).not.toBe(encryptSecret("same-secret", KEY));
  });

  it("fails to decrypt with the wrong key", () => {
    const encrypted = encryptSecret("my-secret-value", KEY);
    expect(() => decryptSecret(encrypted, OTHER_KEY)).toThrow();
  });

  it("rejects a tampered ciphertext", () => {
    const encrypted = encryptSecret("my-secret-value", KEY);
    const [iv, authTag, ciphertext] = encrypted.split(":") as [string, string, string];
    const tampered = `${iv}:${authTag}:${ciphertext.slice(0, -2)}00`;
    expect(() => decryptSecret(tampered, KEY)).toThrow();
  });

  it("rejects a malformed encrypted value", () => {
    expect(() => decryptSecret("not-the-right-format", KEY)).toThrow(/Malformed encrypted secret/);
  });
});
