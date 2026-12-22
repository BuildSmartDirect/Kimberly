import "server-only";

import { anthropic } from "@ai-sdk/anthropic";
import type { Database } from "@kimberly/db";
import { conversations, messages, withTenant } from "@kimberly/db";
import { convertToModelMessages, isStepCount, streamText, tool, type UIMessage } from "ai";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { callAgentReadTool } from "./agents";
import { calculateCostCents } from "./pricing";

/**
 * No `execute` on purpose: this surfaces as a pending tool call the chat UI
 * renders as an Accept/Reject card (chat-client.tsx). Accepting calls
 * acceptProposedMemoryAction directly — the model never needs the outcome,
 * so the tool loop doesn't continue after this call either way.
 */
const proposeMemoryTool = tool({
  description:
    "Suggest a fact, rule, decision, or preference worth remembering long-term. The owner sees this as a suggestion and must accept it before it's saved — never assume it was saved.",
  inputSchema: z.object({
    kind: z.enum(["fact", "rule", "decision", "preference"]),
    content: z.string().min(1).max(20_000),
  }),
});

/**
 * The only path the chat brain has to call out to a registered agent. Always
 * read-tier: callAgentReadTool() itself refuses anything not declared
 * read-tier in the agent's own manifest, so act/approve tools stay
 * unreachable from chat regardless of what the model asks for.
 */
function callAgentToolDefinition(db: Database) {
  return tool({
    description:
      "Call a read-only tool on a registered agent (e.g. Jaden) to check its current status, " +
      "metrics, or data. Only works for tools declared read-tier in that agent's manifest — " +
      "you cannot use this to pause, resume, kill, or change an agent's configuration.",
    inputSchema: z.object({
      agentId: z.string().min(1),
      toolName: z.string().min(1),
      input: z.record(z.unknown()).optional(),
    }),
    execute: async ({ agentId, toolName, input }) => {
      try {
        return await callAgentReadTool(db, agentId, toolName, input);
      } catch (error) {
        return { error: error instanceof Error ? error.message : "Tool call failed" };
      }
    },
  });
}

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
    tools: { propose_memory: proposeMemoryTool, call_agent_tool: callAgentToolDefinition(input.db) },
    // streamText() stops after one step by default — without this, a turn
    // that calls call_agent_tool ends right after the tool executes, with no
    // second step for the model to turn that result into a reply, so `text`
    // comes back empty. 5 steps leaves room for a couple of chained tool
    // calls (e.g. list campaigns, then get one's stats) plus the final reply.
    stopWhen: isStepCount(5),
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
