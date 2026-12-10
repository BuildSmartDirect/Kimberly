import "server-only";

import type { Database } from "@kimberly/db";
import { memories, withTenant } from "@kimberly/db";
import { eq } from "drizzle-orm";
import { writeAudit } from "@kimberly/logger";

import { embedForStorage } from "./embeddings";

export type MemoryKind = "fact" | "rule" | "decision" | "preference";

const REMEMBER_PREFIX = /^remember[:,]?\s+(.+)/is;

/**
 * Detects the owner's explicit "remember ..." directive. Pure text matching —
 * no I/O — so the deterministic capture path doesn't depend on model behavior.
 * Returns the content to save (the words after "remember"), or null if the
 * message isn't a remember directive.
 */
export function extractRememberDirective(message: string): string | null {
  const match = REMEMBER_PREFIX.exec(message.trim());
  return match?.[1]?.trim() || null;
}

/**
 * Shared low-level memory write used by every capture path (the "remember ..."
 * shortcut, an accepted Kimberly-proposed suggestion, and the Memory page's
 * manual add form): embeds the content, inserts the row, and audits it.
 */
export async function createMemory(
  db: Database,
  params: {
    tenantId: string;
    kind: MemoryKind;
    content: string;
    sourceMessageId?: string | null;
    createdByUserId?: string | null;
  },
): Promise<{ id: string }> {
  const [embedding] = await embedForStorage([params.content]);
  if (!embedding) {
    throw new Error("Voyage returned no embedding for the memory content");
  }

  const [row] = await withTenant(db, params.tenantId, (tx) =>
    tx
      .insert(memories)
      .values({
        tenantId: params.tenantId,
        kind: params.kind,
        content: params.content,
        embedding,
        sourceMessageId: params.sourceMessageId ?? null,
        createdByUserId: params.createdByUserId ?? null,
      })
      .returning({ id: memories.id }),
  );
  if (!row) {
    throw new Error("Failed to insert memory");
  }

  await writeAudit(db, {
    tenantId: params.tenantId,
    actorUserId: params.createdByUserId ?? null,
    action: "memory.create",
    target: `memory:${row.id}`,
    // Never log the memory's own content — it's the owner's business data.
    inputsSummary: { kind: params.kind, contentLength: params.content.length },
    result: "success",
  });

  return { id: row.id };
}

/** Re-embeds the new content (so similarity search stays in sync) and audits the change. */
export async function updateMemory(
  db: Database,
  params: { tenantId: string; memoryId: string; content: string; actorUserId: string | null },
): Promise<void> {
  const [embedding] = await embedForStorage([params.content]);
  if (!embedding) {
    throw new Error("Voyage returned no embedding for the memory content");
  }

  await withTenant(db, params.tenantId, (tx) =>
    tx
      .update(memories)
      .set({ content: params.content, embedding, updatedAt: new Date() })
      .where(eq(memories.id, params.memoryId)),
  );

  await writeAudit(db, {
    tenantId: params.tenantId,
    actorUserId: params.actorUserId,
    action: "memory.update",
    target: `memory:${params.memoryId}`,
    inputsSummary: { contentLength: params.content.length },
    result: "success",
  });
}

export async function setMemoryActive(
  db: Database,
  params: { tenantId: string; memoryId: string; active: boolean; actorUserId: string | null },
): Promise<void> {
  await withTenant(db, params.tenantId, (tx) =>
    tx
      .update(memories)
      .set({ active: params.active, updatedAt: new Date() })
      .where(eq(memories.id, params.memoryId)),
  );

  await writeAudit(db, {
    tenantId: params.tenantId,
    actorUserId: params.actorUserId,
    action: params.active ? "memory.activate" : "memory.deactivate",
    target: `memory:${params.memoryId}`,
    result: "success",
  });
}

export async function deleteMemory(
  db: Database,
  params: { tenantId: string; memoryId: string; actorUserId: string | null },
): Promise<void> {
  await withTenant(db, params.tenantId, (tx) => tx.delete(memories).where(eq(memories.id, params.memoryId)));

  await writeAudit(db, {
    tenantId: params.tenantId,
    actorUserId: params.actorUserId,
    action: "memory.delete",
    target: `memory:${params.memoryId}`,
    result: "success",
  });
}
