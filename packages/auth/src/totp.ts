import { createHash, randomBytes, randomInt } from "node:crypto";
import { Secret, TOTP } from "otpauth";

/**
 * Standard TOTP (RFC 6238) — works with Google Authenticator and any other
 * authenticator app, not a Google-specific integration. One time-step either
 * side of now is accepted (window: 1) to tolerate clock drift between the
 * phone and the server.
 */
const ISSUER = "Kimberly";
const WINDOW = 1;

export function generateTotpSecret(): string {
  return new Secret({ size: 20 }).base32;
}

/** otpauth:// URI for rendering as a QR code during enrollment. */
export function buildTotpUri(secretBase32: string, accountLabel: string): string {
  const totp = new TOTP({
    issuer: ISSUER,
    label: accountLabel,
    secret: Secret.fromBase32(secretBase32),
  });
  return totp.toString();
}

export function verifyTotpCode(secretBase32: string, token: string): boolean {
  const delta = TOTP.validate({
    token,
    secret: Secret.fromBase32(secretBase32),
    window: WINDOW,
  });
  return delta !== null;
}

const RECOVERY_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I
const RECOVERY_CODE_COUNT = 10;
const RECOVERY_CODE_LENGTH = 10;

function randomRecoveryCode(): string {
  let code = "";
  for (let i = 0; i < RECOVERY_CODE_LENGTH; i++) {
    code += RECOVERY_CODE_ALPHABET[randomInt(RECOVERY_CODE_ALPHABET.length)];
    if (i === 4) code += "-";
  }
  return code;
}

export function generateRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODE_COUNT }, randomRecoveryCode);
}

function normalizeRecoveryCode(code: string): string {
  return code.trim().toUpperCase();
}

export function hashRecoveryCode(code: string): string {
  return createHash("sha256").update(normalizeRecoveryCode(code)).digest("hex");
}

/**
 * Returns the index of the matching hash in `hashedCodes`, or -1 if none
 * match. Callers must remove that index from storage on success — each
 * recovery code is single-use.
 */
export function findMatchingRecoveryCode(code: string, hashedCodes: string[]): number {
  const hashed = hashRecoveryCode(code);
  return hashedCodes.findIndex((candidate) => candidate === hashed);
}

export function generateRandomSecretHex(): string {
  return randomBytes(32).toString("hex");
}
