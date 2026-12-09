import "server-only";

import type { Database } from "@kimberly/db";
import { conversations, messages, withTenant } from "@kimberly/db";
import { and, asc, desc, eq, ne } from "drizzle-orm";

const MAX_CONVERSATIONS = 3;
const SNIPPET_LENGTH = 200;

/**
 * Deliberate Phase 2 simplification: title + first-message snippet for the
 * last few conversations, not a full transcript or an extra LLM summarization
 * call. Revisit if this proves too thin once there's real usage.
 */
export async function getRecentConversationsSummary(
  db: Database,
  tenantId: string,
  userId: string,
  excludeConversationId: string,
): Promise<string | null> {
  const recent = await withTenant(db, tenantId, (tx) =>
    tx
      .select({ id: conversations.id, title: conversations.title })
      .from(conversations)
      .where(
        and(
          eq(conversations.userId, userId),
          eq(conversations.archived, false),
          ne(conversations.id, excludeConversationId),
        ),
      )
      .orderBy(desc(conversations.updatedAt))
      .limit(MAX_CONVERSATIONS),
  );

  if (recent.length === 0) return null;

  const lines = await Promise.all(
    recent.map(async (conversation) => {
      const [firstMessage] = await withTenant(db, tenantId, (tx) =>
        tx
          .select({ content: messages.content })
          .from(messages)
          .where(and(eq(messages.conversationId, conversation.id), eq(messages.role, "user")))
          .orderBy(asc(messages.createdAt))
          .limit(1),
      );

      const snippet = firstMessage?.content.slice(0, SNIPPET_LENGTH) ?? "";
      return `- "${conversation.title}": ${snippet}`;
    }),
  );

  return lines.join("\n");
}
