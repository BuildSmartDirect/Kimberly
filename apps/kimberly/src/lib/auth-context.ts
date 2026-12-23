import "server-only";

import { auth } from "@clerk/nextjs/server";
import {
  type CurrentUser,
  ForbiddenError,
  MfaRequiredError,
  requireRole,
  requireVerifiedSecondFactor,
  type Role,
  roleRequiresMfa,
  UnauthenticatedError,
} from "@kimberly/auth";
import { redirect } from "next/navigation";

import { db } from "./db";
import { getStepUpCheckInput } from "./mfa-step-up";

/**
 * For server components/layouts: redirects to sign-in with no session or an
 * unprovisioned Clerk user, to /mfa-setup when MFA isn't verified yet
 * (redirecting back to sign-in there would loop forever for an already-signed-in
 * user), to /forbidden when the role isn't allowed.
 *
 * MFA is Kimberly's own TOTP step-up (see ./mfa-step-up, @kimberly/auth's
 * mfa.ts), required fresh on every new Clerk session for owner/admin — not
 * Clerk's own native (Pro-gated) MFA, though that still works as a fallback
 * if ever enabled. /mfa-setup lives outside both the (dashboard) route group
 * (so this redirect can't loop back through this same check) and /account's
 * own catch-all (so it can't collide with Clerk's own UserProfile routing).
 */
export async function getCurrentUserOrRedirect(allowed: Role[]): Promise<CurrentUser> {
  const { userId, sessionId, sessionClaims } = await auth();

  try {
    const actor = await requireRole(db, userId, allowed);
    if (roleRequiresMfa(actor.role)) {
      requireVerifiedSecondFactor(sessionClaims, await getStepUpCheckInput(sessionId));
    }
    return actor;
  } catch (err) {
    if (err instanceof UnauthenticatedError) redirect("/sign-in");
    if (err instanceof MfaRequiredError) redirect("/mfa-setup");
    if (err instanceof ForbiddenError) redirect("/forbidden");
    throw err;
  }
}
