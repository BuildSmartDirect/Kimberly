import type { Database } from "@kimberly/db";

import { type CurrentUser, getCurrentUser } from "./current-user";
import { ForbiddenError, UnauthenticatedError } from "./errors";
import type { Role } from "./roles";

/**
 * Deny by default: throws UnauthenticatedError with no session, ForbiddenError
 * when the signed-in user's role isn't in `allowed`. Callers (server actions,
 * route handlers) decide how to turn that into a redirect or an HTTP status.
 */
export async function requireRole(
  db: Database,
  clerkUserId: string | null,
  allowed: Role[],
): Promise<CurrentUser> {
  const user = await getCurrentUser(db, clerkUserId);
  if (!user) throw new UnauthenticatedError();
  if (!allowed.includes(user.role)) throw new ForbiddenError();
  return user;
}

export async function requireOwner(db: Database, clerkUserId: string | null): Promise<CurrentUser> {
  return requireRole(db, clerkUserId, ["owner"]);
}
