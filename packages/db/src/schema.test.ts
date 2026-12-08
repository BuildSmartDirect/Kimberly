import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";

import { auditLog, tenants } from "./schema";

/**
 * These tests exercise real Postgres behavior (RLS policies, the append-only
 * trigger) that can't be faked with a mock client. They run against the
 * kimberly-dev database and need a role that can create rows, so they're
 * gated on DIRECT_URL (superuser) being set — e.g. `doppler run -- pnpm test`.
 * Skipped automatically when it's absent, such as in CI until a dev DB
 * credential is wired up there (see docs/reviews/phase-1.md).
 */
const directUrl = process.env.DIRECT_URL;
const databaseUrl = process.env.DATABASE_URL;

describe.skipIf(!directUrl)("audit_log append-only enforcement", () => {
  const client = postgres(directUrl ?? "", { prepare: false });
  const db = drizzle(client);

  afterAll(async () => {
    await client.end();
  });

  it("rejects UPDATE via the append-only trigger", async () => {
    const tenantId = randomUUID();
    await db.transaction(async (tx) => {
      await tx.insert(tenants).values({ id: tenantId, name: "Test", slug: `test-${tenantId}` });
      const [row] = await tx
        .insert(auditLog)
        .values({ tenantId, action: "test.action", result: "success" })
        .returning();

      await expect(
        tx.update(auditLog).set({ result: "failure" }).where(sql`${auditLog.id} = ${row!.id}`),
      ).rejects.toThrow(/append-only/);

      tx.rollback();
    }).catch((err) => {
      if (err?.message !== "Rollback") throw err;
    });
  });

  it("rejects DELETE via the append-only trigger", async () => {
    const tenantId = randomUUID();
    await db.transaction(async (tx) => {
      await tx.insert(tenants).values({ id: tenantId, name: "Test", slug: `test-${tenantId}` });
      const [row] = await tx
        .insert(auditLog)
        .values({ tenantId, action: "test.action", result: "success" })
        .returning();

      await expect(
        tx.delete(auditLog).where(sql`${auditLog.id} = ${row!.id}`),
      ).rejects.toThrow(/append-only/);

      tx.rollback();
    }).catch((err) => {
      if (err?.message !== "Rollback") throw err;
    });
  });
});

describe.skipIf(!directUrl || !databaseUrl)("tenant row-level security", () => {
  // Superuser connection (DIRECT_URL) seeds test data; the RLS check itself
  // goes through DATABASE_URL, the same least-privilege kimberly_app
  // connection the running app uses, so this proves what actually happens
  // in production rather than what a superuser session can be told to do.
  const superuser = postgres(directUrl ?? "", { prepare: false });
  const db = drizzle(superuser);

  afterAll(async () => {
    await superuser.end();
  });

  it("hides rows from other tenants when app.current_tenant_id is set", async () => {
    const tenantA = randomUUID();
    const tenantB = randomUUID();

    await db.insert(tenants).values([
      { id: tenantA, name: "Tenant A", slug: `tenant-a-${tenantA}` },
      { id: tenantB, name: "Tenant B", slug: `tenant-b-${tenantB}` },
    ]);

    try {
      const appClient = postgres(databaseUrl ?? "", { prepare: false });
      const appDb = drizzle(appClient);

      const unscoped = await appDb.select().from(tenants);
      expect(unscoped).toHaveLength(0);

      await appDb.transaction(async (tx) => {
        await tx.execute(sql`select set_config('app.current_tenant_id', ${tenantA}, true)`);

        const visible = await tx.select().from(tenants);
        expect(visible).toHaveLength(1);
        expect(visible[0]?.id).toBe(tenantA);
      });

      await appClient.end();
    } finally {
      await db.delete(tenants).where(sql`${tenants.id} in (${tenantA}, ${tenantB})`);
    }
  });
});
