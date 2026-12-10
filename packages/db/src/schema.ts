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
  vector,
} from "drizzle-orm/pg-core";

/**
 * voyage-4's default output dimension (it also supports 256/512/2048 via an
 * explicit output_dimension request param — we always omit that param and
 * take the default, so every embedding written here is this length).
 */
export const EMBEDDING_DIMENSIONS = 1024;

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

export const memories = pgTable(
  "memories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    kind: text("kind").notNull(),
    content: text("content").notNull(),
    embedding: vector("embedding", { dimensions: EMBEDDING_DIMENSIONS }).notNull(),
    // Set when a memory was captured from a specific chat turn (e.g. "remember ...").
    // Null for memories added directly on the Memory page.
    sourceMessageId: uuid("source_message_id").references(() => messages.id),
    createdByUserId: uuid("created_by_user_id").references(() => users.id),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    pgPolicy("memories_isolation", {
      for: "all",
      using: sql`${table.tenantId} = ${currentTenantId}`,
    }),
    check("memories_kind_check", sql`${table.kind} in ('fact', 'rule', 'decision', 'preference')`),
    index("memories_tenant_id_idx").on(table.tenantId),
    index("memories_embedding_idx").using("hnsw", table.embedding.op("vector_cosine_ops")),
  ],
).enableRLS();

export const documents = pgTable(
  "documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    fileName: text("file_name").notNull(),
    fileType: text("file_type").notNull(),
    fileSizeBytes: integer("file_size_bytes").notNull(),
    // Path within the Supabase Storage "documents" bucket, e.g. "{tenantId}/{documentId}/{fileName}".
    storagePath: text("storage_path").notNull(),
    status: text("status").notNull().default("pending"),
    errorMessage: text("error_message"),
    uploadedByUserId: uuid("uploaded_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    pgPolicy("documents_isolation", {
      for: "all",
      using: sql`${table.tenantId} = ${currentTenantId}`,
    }),
    check("documents_file_type_check", sql`${table.fileType} in ('pdf', 'docx', 'txt', 'md')`),
    check(
      "documents_status_check",
      sql`${table.status} in ('pending', 'processing', 'ready', 'failed')`,
    ),
    index("documents_tenant_id_idx").on(table.tenantId),
  ],
).enableRLS();

export const documentChunks = pgTable(
  "document_chunks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    // Denormalized, same pattern as messages.tenantId, so the RLS policy
    // below doesn't need a join back through documents.
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    chunkIndex: integer("chunk_index").notNull(),
    content: text("content").notNull(),
    embedding: vector("embedding", { dimensions: EMBEDDING_DIMENSIONS }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    pgPolicy("document_chunks_isolation", {
      for: "all",
      using: sql`${table.tenantId} = ${currentTenantId}`,
    }),
    index("document_chunks_document_id_idx").on(table.documentId),
    index("document_chunks_embedding_idx").using("hnsw", table.embedding.op("vector_cosine_ops")),
  ],
).enableRLS();
