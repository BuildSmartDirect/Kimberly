import { describe, expect, it } from "vitest";

import { MfaRequiredError } from "./errors";
import { hasVerifiedSecondFactor, requireVerifiedSecondFactor } from "./mfa";

describe("hasVerifiedSecondFactor", () => {
  it("is false with no session claims", () => {
    expect(hasVerifiedSecondFactor(null)).toBe(false);
    expect(hasVerifiedSecondFactor(undefined)).toBe(false);
  });

  it("is false when the second factor was never verified (-1)", () => {
    expect(hasVerifiedSecondFactor({ fva: [5, -1] })).toBe(false);
  });

  it("is true when the second factor has a verification age", () => {
    expect(hasVerifiedSecondFactor({ fva: [5, 0] })).toBe(true);
    expect(hasVerifiedSecondFactor({ fva: [5, 42] })).toBe(true);
  });
});

describe("requireVerifiedSecondFactor", () => {
  it("throws MfaRequiredError when MFA wasn't verified", () => {
    expect(() => requireVerifiedSecondFactor({ fva: [5, -1] })).toThrow(MfaRequiredError);
  });

  it("does not throw when MFA was verified", () => {
    expect(() => requireVerifiedSecondFactor({ fva: [5, 0] })).not.toThrow();
  });
});
