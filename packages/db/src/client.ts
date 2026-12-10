import { sql } from "drizzle-orm";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";

export type Database = PostgresJsDatabase<typeof schema>;

let cached: Database | undefined;

/**
 * Runtime query client, backed by the pooled connection (DATABASE_URL).
 * Lazily created so importing this module never opens a connection by itself.
 */
export function getDb(databaseUrl: string): Database {
  if (!cached) {
    const client = postgres(databaseUrl, { prepare: false });
    cached = drizzle(client, { schema });
  }
  return cached;
}

/**
 * Runs `fn` inside a transaction with `app.current_tenant_id` set for the
 * duration, so every tenant-scoped RLS policy in schema.ts applies.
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

/**
 * Runs `fn` inside a transaction with `app.current_clerk_user_id` set for the
 * duration — only for the login bootstrap lookup, which must find a user's
 * own row by Clerk ID before their tenant (and so `withTenant`) is known.
 */
export async function withClerkUserId<T>(
  db: Database,
  clerkUserId: string,
  fn: (tx: Database) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.current_clerk_user_id', ${clerkUserId}, true)`);
    return fn(tx as unknown as Database);
  });
}
