import "server-only";

import type { Database } from "@kimberly/db";
import { documentChunks, documents, withTenant } from "@kimberly/db";
import { eq } from "drizzle-orm";
import { writeAudit } from "@kimberly/logger";

import { embedForStorage } from "./embeddings";

export type DocumentFileType = "pdf" | "docx" | "txt" | "md";

export const ALLOWED_FILE_TYPES: DocumentFileType[] = ["pdf", "docx", "txt", "md"];
export const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024;

// A deliberate simplification over token-aware/semantic chunking — fixed-size
// character windows with overlap so a fact split across a chunk boundary is
// still findable from either side.
const CHUNK_SIZE = 2000;
const CHUNK_OVERLAP = 200;

export function chunkText(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  const chunks: string[] = [];
  let start = 0;
  while (start < trimmed.length) {
    const end = Math.min(start + CHUNK_SIZE, trimmed.length);
    chunks.push(trimmed.slice(start, end));
    if (end >= trimmed.length) break;
    start = end - CHUNK_OVERLAP;
  }
  return chunks;
}

async function extractDocumentText(fileType: DocumentFileType, bytes: Buffer): Promise<string> {
  switch (fileType) {
    case "pdf": {
      const { extractText, getDocumentProxy } = await import("unpdf");
      const proxy = await getDocumentProxy(new Uint8Array(bytes));
      const { text } = await extractText(proxy, { mergePages: true });
      return text;
    }
    case "docx": {
      const mammoth = await import("mammoth");
      const { value } = await mammoth.extractRawText({ buffer: bytes });
      return value;
    }
    case "txt":
    case "md":
      return bytes.toString("utf-8");
  }
}

/**
 * Extracts, chunks, and embeds an already-uploaded document's bytes, inserting
 * document_chunks and transitioning the document's status to "ready" or
 * "failed". Runs synchronously inside the upload request — Inngest doesn't
 * arrive until Phase 4B, and ordinary office documents are small enough to
 * process within one request.
 */
export async function processDocument(
  db: Database,
  params: { tenantId: string; documentId: string; fileType: DocumentFileType; bytes: Buffer },
): Promise<void> {
  await withTenant(db, params.tenantId, (tx) =>
    tx.update(documents).set({ status: "processing", updatedAt: new Date() }).where(eq(documents.id, params.documentId)),
  );

  try {
    const text = await extractDocumentText(params.fileType, params.bytes);
    const chunks = chunkText(text);
    if (chunks.length === 0) {
      throw new Error("No extractable text found in this document");
    }

    const embeddings = await embedForStorage(chunks);
    if (embeddings.length !== chunks.length) {
      throw new Error("Voyage returned a different number of embeddings than chunks");
    }

    await withTenant(db, params.tenantId, (tx) =>
      tx.insert(documentChunks).values(
        chunks.map((content, index) => ({
          documentId: params.documentId,
          tenantId: params.tenantId,
          chunkIndex: index,
          content,
          // Safe: length checked against chunks.length above.
          embedding: embeddings[index] as number[],
        })),
      ),
    );

    await withTenant(db, params.tenantId, (tx) =>
      tx.update(documents).set({ status: "ready", updatedAt: new Date() }).where(eq(documents.id, params.documentId)),
    );
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : "Failed to process document";
    await withTenant(db, params.tenantId, (tx) =>
      tx
        .update(documents)
        .set({ status: "failed", errorMessage, updatedAt: new Date() })
        .where(eq(documents.id, params.documentId)),
    );
    throw err;
  }
}

export async function deleteDocument(
  db: Database,
  params: { tenantId: string; documentId: string; actorUserId: string | null },
): Promise<void> {
  await withTenant(db, params.tenantId, (tx) => tx.delete(documents).where(eq(documents.id, params.documentId)));

  await writeAudit(db, {
    tenantId: params.tenantId,
    actorUserId: params.actorUserId,
    action: "document.delete",
    target: `document:${params.documentId}`,
    result: "success",
  });
}
