import "server-only";

import { anthropic } from "@ai-sdk/anthropic";
import type { Database } from "@kimberly/db";
import { conversations, messages, withTenant } from "@kimberly/db";
import { convertToModelMessages, streamText, type UIMessage } from "ai";
import { eq } from "drizzle-orm";

import { calculateCostCents } from "./pricing";

export function toUIMessage(row: { id: string; role: string; content: string }): UIMessage {
  return {
    id: row.id,
    role: row.role as "user" | "assistant",
    parts: [{ type: "text", text: row.content }],
  };
}

export type StreamKimberlyReplyInput = {
  db: Database;
  tenantId: string;
  conversationId: string;
  model: string;
  instructions: string;
  uiMessages: UIMessage[];
};

/**
 * Isolates the AI SDK call from the HTTP route so the route's auth/validation
 * logic stays unit-testable without mocking the SDK.
 */
export async function streamKimberlyReply(input: StreamKimberlyReplyInput): Promise<Response> {
  const result = streamText({
    model: anthropic(input.model),
    instructions: input.instructions,
    messages: await convertToModelMessages(input.uiMessages),
    onEnd: async ({ usage, text }) => {
      const { costCents } = calculateCostCents(input.model, usage.inputTokens ?? 0, usage.outputTokens ?? 0);

      await withTenant(input.db, input.tenantId, async (tx) => {
        await tx.insert(messages).values({
          conversationId: input.conversationId,
          tenantId: input.tenantId,
          role: "assistant",
          content: text,
          model: input.model,
          tokensIn: usage.inputTokens ?? null,
          tokensOut: usage.outputTokens ?? null,
          costCents,
        });
        await tx
          .update(conversations)
          .set({ updatedAt: new Date() })
          .where(eq(conversations.id, input.conversationId));
      });
    },
  });

  // Keep generating server-side even if the client disconnects mid-stream,
  // so the assistant message above still gets persisted.
  void result.consumeStream();

  return result.toUIMessageStreamResponse();
}
