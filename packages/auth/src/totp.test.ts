import { TOTP, Secret } from "otpauth";
import { describe, expect, it } from "vitest";

import {
  buildTotpUri,
  findMatchingRecoveryCode,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  verifyTotpCode,
} from "./totp";

describe("TOTP secret/code", () => {
  it("generates a base32 secret", () => {
    const secret = generateTotpSecret();
    expect(() => Secret.fromBase32(secret)).not.toThrow();
  });

  it("verifies a code generated for the same secret", () => {
    const secret = generateTotpSecret();
    const code = new TOTP({ secret: Secret.fromBase32(secret) }).generate();
    expect(verifyTotpCode(secret, code)).toBe(true);
  });

  it("rejects a code generated for a different secret", () => {
    const secret = generateTotpSecret();
    const otherCode = new TOTP({ secret: Secret.fromBase32(generateTotpSecret()) }).generate();
    expect(verifyTotpCode(secret, otherCode)).toBe(false);
  });

  it("rejects a malformed code", () => {
    const secret = generateTotpSecret();
    expect(verifyTotpCode(secret, "not-a-code")).toBe(false);
  });

  it("tolerates one time-step of clock drift", () => {
    const secret = generateTotpSecret();
    const totp = new TOTP({ secret: Secret.fromBase32(secret) });
    const codeOneStepAgo = totp.generate({ timestamp: Date.now() - 30_000 });
    expect(verifyTotpCode(secret, codeOneStepAgo)).toBe(true);
  });

  it("builds an otpauth:// URI naming Kimberly as the issuer", () => {
    const uri = buildTotpUri(generateTotpSecret(), "owner@example.com");
    expect(uri).toMatch(/^otpauth:\/\/totp\//);
    expect(uri).toContain("Kimberly");
  });
});

describe("recovery codes", () => {
  it("generates 10 distinct codes", () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
  });

  it("finds a matching hashed code and is case/whitespace-insensitive", () => {
    const [code] = generateRecoveryCodes();
    const hashed = [hashRecoveryCode(code!)];
    expect(findMatchingRecoveryCode(code!.toLowerCase(), hashed)).toBe(0);
    expect(findMatchingRecoveryCode(`  ${code} `, hashed)).toBe(0);
  });

  it("returns -1 when no code matches", () => {
    const hashed = [hashRecoveryCode("AAAAA-BBBBB")];
    expect(findMatchingRecoveryCode("ZZZZZ-ZZZZZ", hashed)).toBe(-1);
  });
});
