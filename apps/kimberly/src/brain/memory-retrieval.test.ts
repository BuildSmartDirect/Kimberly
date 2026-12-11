import type { Database } from "@kimberly/db";
import { memories } from "@kimberly/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

type MemoryRow = { id: string; kind: string; content: string };

const { embedForQueryMock } = vi.hoisted(() => ({ embedForQueryMock: vi.fn() }));
vi.mock("./embeddings", () => ({ embedForQuery: embedForQueryMock }));

const { getRelevantMemories } = await import("./memory-retrieval");

/**
 * Two distinct query shapes come from the same table: the active-rules query
 * is select().from().where() with no orderBy/limit, the similarity query adds
 * orderBy().limit(). Distinguish by which chain methods get called.
 */
function fakeDb(activeRules: MemoryRow[], relevant: MemoryRow[]): Database {
  const tx = {
    execute: () => Promise.resolve(),
    select: () => ({
      from: (table: unknown) => ({
        where: () => {
          if (table !== memories) return Promise.resolve([]);
          const whereResult: Promise<MemoryRow[]> & { orderBy?: unknown } = Promise.resolve(activeRules) as never;
          Object.assign(whereResult, {
            orderBy: () => ({
              limit: () => Promise.resolve(relevant),
            }),
          });
          return whereResult;
        },
      }),
    }),
  };

  return { transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(tx) } as unknown as Database;
}

beforeEach(() => {
  embedForQueryMock.mockReset();
  embedForQueryMock.mockResolvedValue([0.1, 0.2, 0.3]);
});

describe("getRelevantMemories", () => {
  it("returns null when there are no active rules or relevant memories", async () => {
    const db = fakeDb([], []);
    const result = await getRelevantMemories(db, "tenant-1", "what's our lead time?");
    expect(result).toBeNull();
  });

  it("always includes active rules, formatted with their kind", async () => {
    const db = fakeDb([{ id: "m1", kind: "rule", content: "always add 5% waste" }], []);
    const result = await getRelevantMemories(db, "tenant-1", "quote this job");
    expect(result).toBe("- [rule] always add 5% waste");
  });

  it("includes relevant non-rule memories found by similarity", async () => {
    const db = fakeDb([], [{ id: "m2", kind: "fact", content: "Dana is the main rebar contact" }]);
    const result = await getRelevantMemories(db, "tenant-1", "who do I call about rebar?");
    expect(result).toBe("- [fact] Dana is the main rebar contact");
  });

  it("dedupes a memory that appears in both the rules and similarity results", async () => {
    const rule = { id: "m1", kind: "rule", content: "always add 5% waste" };
    const db = fakeDb([rule], [rule, { id: "m2", kind: "fact", content: "other fact" }]);
    const result = await getRelevantMemories(db, "tenant-1", "quote this job");
    expect(result).toBe("- [rule] always add 5% waste\n- [fact] other fact");
  });

  it("embeds the query text to search by similarity", async () => {
    const db = fakeDb([], []);
    await getRelevantMemories(db, "tenant-1", "who do I call about rebar?");
    expect(embedForQueryMock).toHaveBeenCalledWith("who do I call about rebar?");
  });
});
