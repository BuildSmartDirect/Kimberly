import "server-only";

import { sql } from "drizzle-orm";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { env } from "@/lib/env";
import * as schema from "./schema";

export type Database = PostgresJsDatabase<typeof schema>;

let cached: Database | undefined;

/** Lazily created so importing this module never opens a connection by itself. */
export function getDb(): Database {
  if (!cached) {
    const client = postgres(env.JADEN_DATABASE_URL, { prepare: false });
    cached = drizzle(client, { schema });
  }
  return cached;
}

/**
 * Runs `fn` inside a transaction with `app.current_tenant_id` set for the
 * duration, so every tenant-scoped RLS policy in schema.ts applies. Jaden is
 * single-tenant today (JADEN_TENANT_ID), but the tables and policies are
 * written to support more than one without changes later.
 */
export async function withTenant<T>(
  db: Database,
  tenantId: string,
  fn: (tx: Database) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.current_tenant_id', ${tenantId}, true)`);
    return fn(tx as unknown as Database);
  });
}
