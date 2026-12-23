import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Signs/verifies the cookie that records "this Clerk session already
 * completed MFA step-up." Bound to the exact Clerk session id (not just
 * "signed in") so a brand new sign-in — a new session id — always requires a
 * fresh code; the cookie never carries over across sessions. Plain
 * HMAC-SHA256 over a small JSON payload rather than a full JWT library,
 * since this never needs to be read by anything but this app.
 */
const COOKIE_TTL_MS = 12 * 60 * 60 * 1000; // bounds how long step-up lasts even within one long-lived Clerk session

type StepUpPayload = {
  clerkSessionId: string;
  exp: number;
};

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function sign(payloadB64: string, secretHex: string): string {
  // HMAC-SHA256 signing a cookie with a random 256-bit key, not hashing a
  // user-chosen password for storage — a slow KDF (bcrypt/scrypt) would be
  // the wrong primitive here, not a safer one. CodeQL's js/insufficient-
  // password-hash alert on this line is dismissed as a false positive
  // (see the PR's code scanning alert #2).
  return createHmac("sha256", Buffer.from(secretHex, "hex")).update(payloadB64).digest("base64url");
}

export function createStepUpCookieValue(clerkSessionId: string, secretHex: string): string {
  const payload: StepUpPayload = { clerkSessionId, exp: Date.now() + COOKIE_TTL_MS };
  const payloadB64 = base64url(JSON.stringify(payload));
  return `${payloadB64}.${sign(payloadB64, secretHex)}`;
}

export function verifyStepUpCookieValue(
  cookieValue: string | undefined,
  clerkSessionId: string,
  secretHex: string,
): boolean {
  if (!cookieValue) return false;
  const [payloadB64, signature] = cookieValue.split(".");
  if (!payloadB64 || !signature) return false;

  const expectedSignature = sign(payloadB64, secretHex);
  const actual = Buffer.from(signature);
  const expected = Buffer.from(expectedSignature);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return false;

  let payload: StepUpPayload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    return false;
  }

  return payload.clerkSessionId === clerkSessionId && payload.exp > Date.now();
}
