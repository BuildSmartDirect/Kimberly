import "server-only";

import { z } from "zod";

import { env } from "@/lib/env";

/**
 * voyage-4, default output dimension (1024). Must match EMBEDDING_DIMENSIONS
 * in packages/db/src/schema.ts — if either changes, the other needs a migration.
 */
const VOYAGE_MODEL = "voyage-4";
const VOYAGE_EMBEDDINGS_URL = "https://api.voyageai.com/v1/embeddings";

const embeddingsResponseSchema = z.object({
  data: z.array(z.object({ embedding: z.array(z.number()), index: z.number() })),
});

async function requestEmbeddings(
  texts: string[],
  inputType: "query" | "document",
): Promise<number[][]> {
  const response = await fetch(VOYAGE_EMBEDDINGS_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.VOYAGE_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ input: texts, model: VOYAGE_MODEL, input_type: inputType }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Voyage embeddings request failed (${response.status}): ${body}`);
  }

  const parsed = embeddingsResponseSchema.parse(await response.json());
  return parsed.data.sort((a, b) => a.index - b.index).map((item) => item.embedding);
}

/**
 * Embeds text that will be stored and searched against later (a memory's
 * content, a document chunk). Voyage recommends `input_type: "document"` for
 * this side of the asymmetric search pair — see embedForQuery for the other side.
 */
export async function embedForStorage(texts: string[]): Promise<number[][]> {
  return requestEmbeddings(texts, "document");
}

/** Embeds a search query (e.g. the user's latest chat message) before a similarity lookup. */
export async function embedForQuery(text: string): Promise<number[]> {
  const [embedding] = await requestEmbeddings([text], "query");
  if (!embedding) throw new Error("Voyage returned no embedding for the query");
  return embedding;
}
