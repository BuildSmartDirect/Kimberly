import type { Database } from "@kimberly/db";
import { describe, expect, it } from "vitest";

import { ForbiddenError, UnauthenticatedError } from "./errors";
import { requireOwner, requireRole } from "./require-role";

type UserRow = {
  id: string;
  tenantId: string;
  clerkUserId: string;
  email: string;
  role: string;
};

/** Minimal stand-in for `withClerkUserId`'s `tx.select().from(users).where().limit(1)` chain. */
function fakeDb(rows: UserRow[]): Database {
  const tx = {
    execute: () => Promise.resolve(),
    select: () => ({
      from: () => ({
        where: () => ({
          limit: () => Promise.resolve(rows),
        }),
      }),
    }),
  };
  return {
    transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(tx),
  } as unknown as Database;
}

const OWNER_ROW: UserRow = {
  id: "user-1",
  tenantId: "tenant-1",
  clerkUserId: "clerk-owner",
  email: "owner@example.com",
  role: "owner",
};

const READ_ONLY_ROW: UserRow = {
  id: "user-2",
  tenantId: "tenant-1",
  clerkUserId: "clerk-read-only",
  email: "read-only@example.com",
  role: "read_only",
};

describe("requireRole", () => {
  it("throws UnauthenticatedError when there is no Clerk session", async () => {
    const db = fakeDb([]);
    await expect(requireRole(db, null, ["owner"])).rejects.toThrow(UnauthenticatedError);
  });

  it("throws UnauthenticatedError when the Clerk user has no users row", async () => {
    const db = fakeDb([]);
    await expect(requireRole(db, "clerk-unknown", ["owner"])).rejects.toThrow(UnauthenticatedError);
  });

  it("throws ForbiddenError when the user's role isn't allowed", async () => {
    const db = fakeDb([READ_ONLY_ROW]);
    await expect(requireRole(db, "clerk-read-only", ["owner", "admin"])).rejects.toThrow(ForbiddenError);
  });

  it("returns the user when the role is allowed", async () => {
    const db = fakeDb([OWNER_ROW]);
    const user = await requireRole(db, "clerk-owner", ["owner", "admin"]);
    expect(user.role).toBe("owner");
    expect(user.tenantId).toBe("tenant-1");
  });

  it("requireOwner rejects non-owner roles", async () => {
    const db = fakeDb([READ_ONLY_ROW]);
    await expect(requireOwner(db, "clerk-read-only")).rejects.toThrow(ForbiddenError);
  });
});
