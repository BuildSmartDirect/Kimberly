import "server-only";

import type { Database } from "@kimberly/db";
import { conversations, messages, withTenant } from "@kimberly/db";
import { and, eq, gte, sql } from "drizzle-orm";

export const CHAT_RATE_LIMIT_MAX_MESSAGES = 20;
export const CHAT_RATE_LIMIT_WINDOW_MINUTES = 10;

/**
 * No Redis/Upstash in the stack — the messages table already has everything
 * needed for a sliding-window limit per user, so this just counts recent rows.
 */
export async function checkChatRateLimit(
  db: Database,
  tenantId: string,
  userId: string,
): Promise<{ allowed: boolean }> {
  const windowStart = new Date(Date.now() - CHAT_RATE_LIMIT_WINDOW_MINUTES * 60_000);

  const [row] = await withTenant(db, tenantId, (tx) =>
    tx
      .select({ count: sql<number>`count(*)` })
      .from(messages)
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .where(
        and(
          eq(conversations.userId, userId),
          eq(messages.role, "user"),
          gte(messages.createdAt, windowStart),
        ),
      ),
  );

  return { allowed: Number(row?.count ?? 0) < CHAT_RATE_LIMIT_MAX_MESSAGES };
}
