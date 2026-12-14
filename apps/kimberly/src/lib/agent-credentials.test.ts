import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ env: { AGENT_CREDENTIAL_ENCRYPTION_KEY: "a".repeat(64) } }));

const { encryptSecret, decryptSecret, generateAgentSecret } = await import("./agent-credentials");

describe("agent credential encryption", () => {
  it("round-trips a secret through encrypt/decrypt", () => {
    const secret = generateAgentSecret();
    const encrypted = encryptSecret(secret);
    expect(decryptSecret(encrypted)).toBe(secret);
  });

  it("generates a 32-byte (64 hex char) secret", () => {
    const secret = generateAgentSecret();
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
  });

  it("produces different ciphertext for the same secret on each call (random IV)", () => {
    const secret = "shared-secret-for-jaden";
    expect(encryptSecret(secret)).not.toBe(encryptSecret(secret));
  });

  it("rejects a tampered ciphertext", () => {
    const encrypted = encryptSecret("shared-secret-for-jaden");
    const [iv, authTag, ciphertext] = encrypted.split(":") as [string, string, string];
    const tampered = `${iv}:${authTag}:${ciphertext.slice(0, -2)}00`;
    expect(() => decryptSecret(tampered)).toThrow();
  });

  it("rejects a malformed encrypted value", () => {
    expect(() => decryptSecret("not-the-right-format")).toThrow(/Malformed encrypted secret/);
  });
});
