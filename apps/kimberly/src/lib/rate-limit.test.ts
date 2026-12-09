import type { Database } from "@kimberly/db";
import { describe, expect, it } from "vitest";

import { CHAT_RATE_LIMIT_MAX_MESSAGES, checkChatRateLimit } from "./rate-limit";

function fakeDb(count: number): Database {
  const tx = {
    execute: () => Promise.resolve(),
    select: () => ({
      from: () => ({
        innerJoin: () => ({
          where: () => Promise.resolve([{ count }]),
        }),
      }),
    }),
  };

  return {
    transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(tx),
  } as unknown as Database;
}

describe("checkChatRateLimit", () => {
  it("allows a user well under the limit", async () => {
    const result = await checkChatRateLimit(fakeDb(2), "tenant-1", "user-1");
    expect(result.allowed).toBe(true);
  });

  it("blocks a user at the limit", async () => {
    const result = await checkChatRateLimit(fakeDb(CHAT_RATE_LIMIT_MAX_MESSAGES), "tenant-1", "user-1");
    expect(result.allowed).toBe(false);
  });

  it("blocks a user over the limit", async () => {
    const result = await checkChatRateLimit(fakeDb(CHAT_RATE_LIMIT_MAX_MESSAGES + 5), "tenant-1", "user-1");
    expect(result.allowed).toBe(false);
  });

  it("allows a user one message under the limit", async () => {
    const result = await checkChatRateLimit(fakeDb(CHAT_RATE_LIMIT_MAX_MESSAGES - 1), "tenant-1", "user-1");
    expect(result.allowed).toBe(true);
  });
});
