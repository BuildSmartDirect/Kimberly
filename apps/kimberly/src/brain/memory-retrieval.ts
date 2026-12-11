import "server-only";

import type { Database } from "@kimberly/db";
import { cosineDistance, memories, withTenant } from "@kimberly/db";
import { and, eq } from "drizzle-orm";

import { embedForQuery } from "./embeddings";

const MAX_RELEVANT_MEMORIES = 5;

type MemoryRow = { id: string; kind: string; content: string };

function formatMemories(rows: MemoryRow[]): string {
  return rows.map((row) => `- [${row.kind}] ${row.content}`).join("\n");
}

/**
 * Always includes every active "rule" memory (per spec: rules are never
 * optional context), unioned with the memories most relevant to the user's
 * latest message by embedding similarity — deduped, rules first.
 */
export async function getRelevantMemories(
  db: Database,
  tenantId: string,
  queryText: string,
): Promise<string | null> {
  const activeRules = await withTenant(db, tenantId, (tx) =>
    tx
      .select({ id: memories.id, kind: memories.kind, content: memories.content })
      .from(memories)
      .where(and(eq(memories.active, true), eq(memories.kind, "rule"))),
  );

  const queryEmbedding = await embedForQuery(queryText);
  const relevant = await withTenant(db, tenantId, (tx) =>
    tx
      .select({ id: memories.id, kind: memories.kind, content: memories.content })
      .from(memories)
      .where(eq(memories.active, true))
      .orderBy(cosineDistance(memories.embedding, queryEmbedding))
      .limit(MAX_RELEVANT_MEMORIES),
  );

  const seen = new Set<string>();
  const combined = [...activeRules, ...relevant].filter((row) => {
    if (seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  });

  if (combined.length === 0) return null;
  return formatMemories(combined);
}
