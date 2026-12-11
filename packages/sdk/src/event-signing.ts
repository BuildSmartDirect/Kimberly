import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Agent -> Kimberly events are signed with HMAC-SHA256 and carry a timestamp
 * (docs/kimberly-agent-spec.md: "X-Kimberly-Signature" / "X-Kimberly-Timestamp"
 * headers). The signature covers the timestamp together with the body, not
 * the body alone — signing the body only would let a captured, still-valid
 * signature be replayed under a freshly-stamped timestamp, defeating the
 * 5-minute freshness check. Binding them together is what actually stops
 * replay; it doesn't change the two headers Kimberly and agents exchange.
 */
const FRESHNESS_WINDOW_SECONDS = 5 * 60;

function hmac(rawBody: string, timestamp: string, secret: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
}

export interface SignedEvent {
  signature: string;
  timestamp: string;
}

export function signEvent(rawBody: string, secret: string): SignedEvent {
  const timestamp = String(Math.floor(Date.now() / 1000));
  return { signature: hmac(rawBody, timestamp, secret), timestamp };
}

export interface VerifyEventSignatureOptions {
  rawBody: string;
  signature: string;
  timestamp: string;
  secret: string;
  /** Unix seconds to treat as "now"; defaults to the real clock. Overridable for tests. */
  now?: number;
}

export function verifyEventSignature({
  rawBody,
  signature,
  timestamp,
  secret,
  now = Math.floor(Date.now() / 1000),
}: VerifyEventSignatureOptions): boolean {
  const timestampSeconds = Number(timestamp);
  if (!Number.isFinite(timestampSeconds)) return false;
  if (Math.abs(now - timestampSeconds) > FRESHNESS_WINDOW_SECONDS) return false;

  const expected = hmac(rawBody, timestamp, secret);
  const expectedBuf = Buffer.from(expected, "hex");
  const actualBuf = Buffer.from(signature, "hex");
  if (expectedBuf.length !== actualBuf.length) return false;
  return timingSafeEqual(expectedBuf, actualBuf);
}
