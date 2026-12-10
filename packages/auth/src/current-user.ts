import type { Database } from "@kimberly/db";
import { users, withClerkUserId } from "@kimberly/db";
import { eq } from "drizzle-orm";

import { isRole, type Role } from "./roles";

export type CurrentUser = {
  id: string;
  tenantId: string;
  clerkUserId: string;
  email: string;
  role: Role;
};

/**
 * A signed-in Clerk user with no row in `users` is not provisioned for
 * Kimberly yet — treated the same as signed-out (deny by default), not an error.
 */
export async function getCurrentUser(db: Database, clerkUserId: string | null): Promise<CurrentUser | null> {
  if (!clerkUserId) return null;

  const [row] = await withClerkUserId(db, clerkUserId, (tx) =>
    tx.select().from(users).where(eq(users.clerkUserId, clerkUserId)).limit(1),
  );
  if (!row || !isRole(row.role)) return null;

  return {
    id: row.id,
    tenantId: row.tenantId,
    clerkUserId: row.clerkUserId,
    email: row.email,
    role: row.role,
  };
}
