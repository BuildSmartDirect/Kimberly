import "server-only";

import { auth } from "@clerk/nextjs/server";
import {
  type CurrentUser,
  ForbiddenError,
  MfaRequiredError,
  requireRole,
  requireVerifiedSecondFactor,
  type Role,
  UnauthenticatedError,
} from "@kimberly/auth";
import { redirect } from "next/navigation";

import { db } from "./db";

/**
 * For server components/layouts: redirects to sign-in with no session or an
 * unprovisioned Clerk user, to /account/security when MFA isn't verified yet
 * (redirecting back to sign-in there would loop forever for an already-signed-in
 * user), to /forbidden when the role isn't allowed.
 * Also enforces MFA as defense-in-depth on top of Clerk's dashboard setting.
 */
export async function getCurrentUserOrRedirect(allowed: Role[]): Promise<CurrentUser> {
  const { userId, sessionClaims } = await auth();

  try {
    requireVerifiedSecondFactor(sessionClaims);
    return await requireRole(db, userId, allowed);
  } catch (err) {
    if (err instanceof UnauthenticatedError) redirect("/sign-in");
    if (err instanceof MfaRequiredError) redirect("/account/security");
    if (err instanceof ForbiddenError) redirect("/forbidden");
    throw err;
  }
}
