import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Every tenant-scoped table filters rows using this Postgres session variable,
 * set via `SET LOCAL app.current_tenant_id` at the start of each request.
 * Supabase's usual `auth.uid()` RLS pattern assumes Supabase Auth; we authenticate
 * with Clerk instead, so policies read this GUC rather than a Supabase JWT claim.
 *
 * `NULLIF(..., '')` guards against a pooled connection handing back `''` for an
 * unset custom GUC instead of NULL (observed against Supabase's pooler) — without
 * it, `''::uuid` throws and aborts the query, including for policies on tables
 * this request has nothing to do with (Postgres evaluates every permissive
 * policy on a table, not just the one that ends up granting access).
 */
const currentTenantId = sql`nullif(current_setting('app.current_tenant_id', true), '')::uuid`;

/**
 * Set via `withClerkUserId()` only for the login bootstrap lookup in
 * `getCurrentUser`, which must find a user's own row by Clerk ID before their
 * tenant is known (so `currentTenantId` above isn't set yet at that point).
 */
const currentClerkUserId = sql`current_setting('app.current_clerk_user_id', true)`;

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
    pgPolicy("users_self_lookup_by_clerk_id", {
      for: "select",
      using: sql`${table.clerkUserId} = ${currentClerkUserId}`,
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

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    title: text("title").notNull().default("New conversation"),
    archived: boolean("archived").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    pgPolicy("conversations_isolation", {
      for: "all",
      using: sql`${table.tenantId} = ${currentTenantId}`,
    }),
    index("conversations_user_id_idx").on(table.userId),
  ],
).enableRLS();

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id),
    // Denormalized, same pattern as audit_log.tenantId, so the RLS policy
    // below doesn't need a join back through conversations.
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    role: text("role").notNull(),
    content: text("content").notNull(),
    model: text("model"),
    tokensIn: integer("tokens_in"),
    tokensOut: integer("tokens_out"),
    costCents: integer("cost_cents").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    pgPolicy("messages_isolation", {
      for: "all",
      using: sql`${table.tenantId} = ${currentTenantId}`,
    }),
    check("messages_role_check", sql`${table.role} in ('user', 'assistant')`),
    index("messages_conversation_id_idx").on(table.conversationId),
  ],
).enableRLS();

export const ownerProfile = pgTable(
  "owner_profile",
  {
    // One row per tenant; tenantId itself is the primary key so the
    // singleton is a real database constraint, not just app logic.
    tenantId: uuid("tenant_id")
      .primaryKey()
      .references(() => tenants.id),
    content: text("content").notNull().default(""),
    selectedModel: text("selected_model"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    updatedByUserId: uuid("updated_by_user_id").references(() => users.id),
  },
  (table) => [
    pgPolicy("owner_profile_isolation", {
      for: "all",
      using: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();
