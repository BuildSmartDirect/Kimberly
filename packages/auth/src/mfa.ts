import { MfaRequiredError } from "./errors";

/**
 * Clerk's session claims include `fva`: [firstFactorAge, secondFactorAge] in
 * minutes since each factor was verified, with -1 meaning "not verified this
 * session". Clerk's dashboard "require MFA" setting already blocks sign-in
 * without a second factor; this is a defense-in-depth check on top of that,
 * directly testable without depending on Clerk's own enforcement.
 */
export type SessionClaimsWithMfa = {
  fva?: [number, number];
};

export function hasVerifiedSecondFactor(sessionClaims: SessionClaimsWithMfa | null | undefined): boolean {
  const secondFactorAge = sessionClaims?.fva?.[1];
  return typeof secondFactorAge === "number" && secondFactorAge >= 0;
}

export function requireVerifiedSecondFactor(sessionClaims: SessionClaimsWithMfa | null | undefined): void {
  if (!hasVerifiedSecondFactor(sessionClaims)) throw new MfaRequiredError();
}
