import type { Database } from "@kimberly/db";
import { conversations, messages } from "@kimberly/db";
import { describe, expect, it } from "vitest";

import { getRecentConversationsSummary } from "./conversation-summary";

type ConversationRow = { id: string; title: string };

/**
 * Both queries share the same select().from().where().orderBy().limit() shape.
 * The conversations query is keyed by table identity; the per-conversation
 * "first message" query is served from a FIFO queue in call order, since
 * getRecentConversationsSummary issues them in the same order as `recent`.
 */
function fakeDb(conversationRows: ConversationRow[], firstMessages: Array<string | undefined>): Database {
  const messageQueue = [...firstMessages];

  const tx = {
    execute: () => Promise.resolve(),
    select: () => ({
      from: (table: unknown) => ({
        where: () => ({
          orderBy: () => ({
            limit: (n: number) => {
              if (table === conversations) return Promise.resolve(conversationRows.slice(0, n));
              if (table === messages) {
                const content = messageQueue.shift();
                return Promise.resolve(content ? [{ content }] : []);
              }
              return Promise.resolve([]);
            },
          }),
        }),
      }),
    }),
  };

  return {
    transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(tx),
  } as unknown as Database;
}

describe("getRecentConversationsSummary", () => {
  it("returns null when there's no prior history", async () => {
    const db = fakeDb([], []);
    const result = await getRecentConversationsSummary(db, "tenant-1", "user-1", "current-id");
    expect(result).toBeNull();
  });

  it("formats each conversation as a title + truncated snippet", async () => {
    const db = fakeDb([{ id: "c1", title: "Rebar pricing" }], ["What should Q4 margins look like?"]);
    const result = await getRecentConversationsSummary(db, "tenant-1", "user-1", "current-id");
    expect(result).toBe('- "Rebar pricing": What should Q4 margins look like?');
  });

  it("truncates a long first message to 200 characters", async () => {
    const longMessage = "a".repeat(500);
    const db = fakeDb([{ id: "c1", title: "Long one" }], [longMessage]);
    const result = await getRecentConversationsSummary(db, "tenant-1", "user-1", "current-id");
    expect(result).toBe(`- "Long one": ${"a".repeat(200)}`);
  });

  it("includes at most 3 conversations even when more are available", async () => {
    const rows = [1, 2, 3, 4, 5].map((n) => ({ id: `c${n}`, title: `Chat ${n}` }));
    const db = fakeDb(rows, ["hi", "hi", "hi", "hi", "hi"]);
    const result = await getRecentConversationsSummary(db, "tenant-1", "user-1", "current-id");
    expect(result?.split("\n")).toHaveLength(3);
  });

  it("handles a conversation with no user message yet", async () => {
    const db = fakeDb([{ id: "c1", title: "Empty chat" }], [undefined]);
    const result = await getRecentConversationsSummary(db, "tenant-1", "user-1", "current-id");
    expect(result).toBe('- "Empty chat": ');
  });
});
