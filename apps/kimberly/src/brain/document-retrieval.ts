import "server-only";

import type { Database } from "@kimberly/db";
import { documentChunks, documents, withTenant } from "@kimberly/db";
import { cosineDistance, eq } from "drizzle-orm";

import { embedForQuery } from "./embeddings";

const MAX_RELEVANT_CHUNKS = 5;

export type RelevantDocumentChunk = { fileName: string; content: string };

/**
 * Top-N document chunks most relevant to the user's latest message, by
 * embedding similarity, restricted to documents that finished processing.
 * This is untrusted content (uploaded files) — callers must wrap and label it
 * before it reaches the model; see system-prompt.ts.
 */
export async function getRelevantDocumentChunks(
  db: Database,
  tenantId: string,
  queryText: string,
): Promise<RelevantDocumentChunk[]> {
  const queryEmbedding = await embedForQuery(queryText);

  const rows = await withTenant(db, tenantId, (tx) =>
    tx
      .select({ fileName: documents.fileName, content: documentChunks.content })
      .from(documentChunks)
      .innerJoin(documents, eq(documentChunks.documentId, documents.id))
      .where(eq(documents.status, "ready"))
      .orderBy(cosineDistance(documentChunks.embedding, queryEmbedding))
      .limit(MAX_RELEVANT_CHUNKS),
  );

  return rows;
}
