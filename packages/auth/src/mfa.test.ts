import { describe, expect, it } from "vitest";

import { MfaRequiredError } from "./errors";
import { hasVerifiedSecondFactor, requireVerifiedSecondFactor, roleRequiresMfa } from "./mfa";
import { createStepUpCookieValue } from "./step-up-cookie";

const SECRET = "a".repeat(64);

describe("hasVerifiedSecondFactor", () => {
  it("is false with no session claims", () => {
    expect(hasVerifiedSecondFactor(null)).toBe(false);
    expect(hasVerifiedSecondFactor(undefined)).toBe(false);
  });

  it("is false when the second factor was never verified (-1)", () => {
    expect(hasVerifiedSecondFactor({ fva: [5, -1] })).toBe(false);
  });

  it("is true when the second factor has a verification age (Clerk native fallback)", () => {
    expect(hasVerifiedSecondFactor({ fva: [5, 0] })).toBe(true);
    expect(hasVerifiedSecondFactor({ fva: [5, 42] })).toBe(true);
  });

  it("is false with no fva and no step-up info provided", () => {
    expect(hasVerifiedSecondFactor({})).toBe(false);
  });

  it("is true with a valid step-up cookie for this Clerk session, even with no fva", () => {
    const cookieValue = createStepUpCookieValue("sess_1", SECRET);
    expect(
      hasVerifiedSecondFactor({}, { cookieValue, clerkSessionId: "sess_1", secretHex: SECRET }),
    ).toBe(true);
  });

  it("is false when the step-up cookie belongs to a different Clerk session", () => {
    const cookieValue = createStepUpCookieValue("sess_1", SECRET);
    expect(
      hasVerifiedSecondFactor({}, { cookieValue, clerkSessionId: "sess_2", secretHex: SECRET }),
    ).toBe(false);
  });
});

describe("requireVerifiedSecondFactor", () => {
  it("throws MfaRequiredError when MFA wasn't verified", () => {
    expect(() => requireVerifiedSecondFactor({ fva: [5, -1] })).toThrow(MfaRequiredError);
  });

  it("does not throw when MFA was verified", () => {
    expect(() => requireVerifiedSecondFactor({ fva: [5, 0] })).not.toThrow();
  });

  it("does not throw with a valid step-up cookie and no fva", () => {
    const cookieValue = createStepUpCookieValue("sess_1", SECRET);
    expect(() =>
      requireVerifiedSecondFactor({}, { cookieValue, clerkSessionId: "sess_1", secretHex: SECRET }),
    ).not.toThrow();
  });
});

describe("roleRequiresMfa", () => {
  it.each(["owner", "admin"] as const)("is true for %s", (role) => {
    expect(roleRequiresMfa(role)).toBe(true);
  });

  it.each(["staff", "read_only"] as const)("is false for %s", (role) => {
    expect(roleRequiresMfa(role)).toBe(false);
  });
});
