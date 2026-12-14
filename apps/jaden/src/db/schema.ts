import { sql } from "drizzle-orm";
import { check, integer, jsonb, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/**
 * Jaden has no local `tenants` table of its own — Kimberly owns tenant
 * identity, and Jaden never reads Kimberly's database. Every tenant-scoped
 * table here just stores the UUID Kimberly gave it (JADEN_TENANT_ID) and
 * filters by this session GUC, same mechanism packages/db/src/schema.ts uses.
 *
 * This Supabase org auto-enables RLS on every new public table (see Part B's
 * `ensure_rls` trigger finding) — every table below gets an explicit
 * `.enableRLS()` plus a real policy from the start, not bolted on after.
 */
const currentTenantId = sql`nullif(current_setting('app.current_tenant_id', true), '')::uuid`;

export const lists = pgTable(
  "lists",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    pgPolicy("lists_isolation", {
      for: "all",
      using: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();

export const contacts = pgTable(
  "contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    listId: uuid("list_id")
      .notNull()
      .references(() => lists.id),
    email: text("email").notNull(),
    name: text("name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    unsubscribedAt: timestamp("unsubscribed_at", { withTimezone: true }),
  },
  (table) => [
    pgPolicy("contacts_isolation", {
      for: "all",
      using: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();

export const campaigns = pgTable(
  "campaigns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    listId: uuid("list_id")
      .notNull()
      .references(() => lists.id),
    subject: text("subject").notNull(),
    status: text("status").notNull().default("draft"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    pgPolicy("campaigns_isolation", {
      for: "all",
      using: sql`${table.tenantId} = ${currentTenantId}`,
    }),
    check("campaigns_status_check", sql`${table.status} in ('draft', 'sent', 'failed')`),
  ],
).enableRLS();

export const campaignStats = pgTable(
  "campaign_stats",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    campaignId: uuid("campaign_id")
      .notNull()
      .unique()
      .references(() => campaigns.id),
    recipients: integer("recipients").notNull().default(0),
    opens: integer("opens").notNull().default(0),
    clicks: integer("clicks").notNull().default(0),
    bounces: integer("bounces").notNull().default(0),
    unsubscribes: integer("unsubscribes").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    pgPolicy("campaign_stats_isolation", {
      for: "all",
      using: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();

export const unsubscribes = pgTable(
  "unsubscribes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id),
    campaignId: uuid("campaign_id").references(() => campaigns.id),
    unsubscribedAt: timestamp("unsubscribed_at", { withTimezone: true }).notNull().defaultNow(),
    reason: text("reason"),
  },
  (table) => [
    pgPolicy("unsubscribes_isolation", {
      for: "all",
      using: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();

/**
 * Single-row table backing the standard contract's pause/resume/kill and
 * config.get/config.set — there's no real job queue yet to actually pause.
 * Not tenant-scoped: this is Jaden's own operational state, same reasoning
 * Part B used for Kimberly's agents/agent_credentials/agent_health_checks.
 */
export const jadenState = pgTable(
  "jaden_state",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    status: text("status").notNull().default("running"),
    config: jsonb("config").notNull().default({}),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    pgPolicy("jaden_state_no_tenant_scope", { for: "all", using: sql`true` }),
    check("jaden_state_status_check", sql`${table.status} in ('running', 'paused', 'killed')`),
  ],
).enableRLS();
