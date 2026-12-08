import { sql } from "drizzle-orm";
import { check, jsonb, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/**
 * Every tenant-scoped table filters rows using this Postgres session variable,
 * set via `SET LOCAL app.current_tenant_id` at the start of each request.
 * Supabase's usual `auth.uid()` RLS pattern assumes Supabase Auth; we authenticate
 * with Clerk instead, so policies read this GUC rather than a Supabase JWT claim.
 */
const currentTenantId = sql`current_setting('app.current_tenant_id', true)::uuid`;

export const tenants = pgTable(
  "tenants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    pgPolicy("tenants_isolation", {
      for: "all",
      using: sql`${table.id} = ${currentTenantId}`,
    }),
  ],
).enableRLS();

export const roles = pgTable("roles", {
  name: text("name").primaryKey(),
  description: text("description").notNull(),
});

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    clerkUserId: text("clerk_user_id").notNull().unique(),
    email: text("email").notNull(),
    role: text("role")
      .notNull()
      .references(() => roles.name),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    pgPolicy("users_isolation", {
      for: "all",
      using: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();

export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    actorUserId: uuid("actor_user_id").references(() => users.id),
    action: text("action").notNull(),
    target: text("target"),
    inputsSummary: jsonb("inputs_summary"),
    result: text("result").notNull(),
    approvalId: uuid("approval_id"),
    ip: text("ip"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    pgPolicy("audit_log_isolation", {
      for: "all",
      using: sql`${table.tenantId} = ${currentTenantId}`,
    }),
    check("audit_log_result_check", sql`${table.result} in ('success', 'failure', 'denied')`),
  ],
).enableRLS();
