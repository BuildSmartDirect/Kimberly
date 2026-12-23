import { describe, expect, it, vi } from "vitest";

import { createStepUpCookieValue, verifyStepUpCookieValue } from "./step-up-cookie";

const SECRET = "a".repeat(64);
const OTHER_SECRET = "b".repeat(64);

describe("step-up cookie", () => {
  it("verifies a freshly created cookie for the same Clerk session", () => {
    const value = createStepUpCookieValue("sess_1", SECRET);
    expect(verifyStepUpCookieValue(value, "sess_1", SECRET)).toBe(true);
  });

  it("rejects a cookie for a different Clerk session id", () => {
    const value = createStepUpCookieValue("sess_1", SECRET);
    expect(verifyStepUpCookieValue(value, "sess_2", SECRET)).toBe(false);
  });

  it("rejects a cookie signed with a different secret", () => {
    const value = createStepUpCookieValue("sess_1", SECRET);
    expect(verifyStepUpCookieValue(value, "sess_1", OTHER_SECRET)).toBe(false);
  });

  it("rejects a tampered payload", () => {
    const value = createStepUpCookieValue("sess_1", SECRET);
    const [payload, signature] = value.split(".");
    const tamperedPayload = Buffer.from(JSON.stringify({ clerkSessionId: "sess_2", exp: Date.now() + 1000 })).toString(
      "base64url",
    );
    expect(verifyStepUpCookieValue(`${tamperedPayload}.${signature}`, "sess_2", SECRET)).toBe(false);
    expect(payload).toBeTruthy();
  });

  it("rejects undefined/empty/malformed values", () => {
    expect(verifyStepUpCookieValue(undefined, "sess_1", SECRET)).toBe(false);
    expect(verifyStepUpCookieValue("", "sess_1", SECRET)).toBe(false);
    expect(verifyStepUpCookieValue("not-a-valid-cookie", "sess_1", SECRET)).toBe(false);
  });

  it("rejects an expired cookie", () => {
    vi.useFakeTimers();
    try {
      const value = createStepUpCookieValue("sess_1", SECRET);
      vi.advanceTimersByTime(13 * 60 * 60 * 1000); // past the 12h TTL
      expect(verifyStepUpCookieValue(value, "sess_1", SECRET)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
