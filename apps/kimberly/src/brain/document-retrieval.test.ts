import type { Database } from "@kimberly/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { RelevantDocumentChunk } from "./document-retrieval";

const { embedForQueryMock } = vi.hoisted(() => ({ embedForQueryMock: vi.fn() }));
vi.mock("./embeddings", () => ({ embedForQuery: embedForQueryMock }));

const { getRelevantDocumentChunks } = await import("./document-retrieval");

function fakeDb(rows: RelevantDocumentChunk[]): Database {
  const tx = {
    execute: () => Promise.resolve(),
    select: () => ({
      from: () => ({
        innerJoin: () => ({
          where: () => ({
            orderBy: () => ({
              limit: () => Promise.resolve(rows),
            }),
          }),
        }),
      }),
    }),
  };

  return { transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(tx) } as unknown as Database;
}

beforeEach(() => {
  embedForQueryMock.mockReset();
  embedForQueryMock.mockResolvedValue([0.1, 0.2, 0.3]);
});

describe("getRelevantDocumentChunks", () => {
  it("returns an empty array when nothing matches", async () => {
    const db = fakeDb([]);
    const result = await getRelevantDocumentChunks(db, "tenant-1", "what's our lead time?");
    expect(result).toEqual([]);
  });

  it("returns the fileName and content of relevant chunks", async () => {
    const db = fakeDb([{ fileName: "quote.pdf", content: "Rebar: $1.20/ft" }]);
    const result = await getRelevantDocumentChunks(db, "tenant-1", "what's the rebar price?");
    expect(result).toEqual([{ fileName: "quote.pdf", content: "Rebar: $1.20/ft" }]);
  });

  it("embeds the query text to search by similarity", async () => {
    const db = fakeDb([]);
    await getRelevantDocumentChunks(db, "tenant-1", "what's the rebar price?");
    expect(embedForQueryMock).toHaveBeenCalledWith("what's the rebar price?");
  });
});
