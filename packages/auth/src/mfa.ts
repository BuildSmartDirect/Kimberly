import { MfaRequiredError } from "./errors";
import type { Role } from "./roles";
import { verifyStepUpCookieValue } from "./step-up-cookie";

/** CLAUDE.md requires MFA for owner/admin roles specifically — staff/read_only sign in through Clerk alone. */
export const MFA_REQUIRED_ROLES: Role[] = ["owner", "admin"];

export function roleRequiresMfa(role: Role): boolean {
  return MFA_REQUIRED_ROLES.includes(role);
}

/**
 * Clerk's session claims include `fva`: [firstFactorAge, secondFactorAge] in
 * minutes since each factor was verified, with -1 meaning "not verified this
 * session". That claim is only ever populated by Clerk's own native MFA,
 * which requires a paid Clerk plan in production — Kimberly's Clerk app
 * stays on the free plan, so this is kept only as a fallback (nothing
 * breaks if Clerk Pro is purchased later and its native MFA turned on).
 *
 * The primary check is Kimberly's own TOTP step-up: a signed cookie proving
 * this exact Clerk session already completed a TOTP/recovery-code check
 * (see ./step-up-cookie and ./totp). `stepUp` is omitted by callers that
 * can't cheaply read cookies/env (falls back to the Clerk claim only).
 */
export type SessionClaimsWithMfa = {
  fva?: [number, number];
};

export type StepUpCheckInput = {
  cookieValue: string | undefined;
  clerkSessionId: string;
  secretHex: string;
};

export function hasVerifiedSecondFactor(
  sessionClaims: SessionClaimsWithMfa | null | undefined,
  stepUp?: StepUpCheckInput,
): boolean {
  const secondFactorAge = sessionClaims?.fva?.[1];
  if (typeof secondFactorAge === "number" && secondFactorAge >= 0) return true;
  if (!stepUp) return false;
  return verifyStepUpCookieValue(stepUp.cookieValue, stepUp.clerkSessionId, stepUp.secretHex);
}

export function requireVerifiedSecondFactor(
  sessionClaims: SessionClaimsWithMfa | null | undefined,
  stepUp?: StepUpCheckInput,
): void {
  if (!hasVerifiedSecondFactor(sessionClaims, stepUp)) throw new MfaRequiredError();
}
