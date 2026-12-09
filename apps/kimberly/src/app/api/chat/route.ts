import { auth } from "@clerk/nextjs/server";
import {
  ForbiddenError,
  MfaRequiredError,
  requireRole,
  requireVerifiedSecondFactor,
  UnauthenticatedError,
} from "@kimberly/auth";
import { conversations, messages, ownerProfile, withTenant } from "@kimberly/db";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

import { getRecentConversationsSummary } from "@/brain/conversation-summary";
import { resolveModel } from "@/brain/models";
import { streamKimberlyReply, toUIMessage } from "@/brain/chat";
import { assembleSystemPrompt } from "@/brain/system-prompt";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { checkChatRateLimit } from "@/lib/rate-limit";

const uiMessagePart = z.object({ type: z.literal("text"), text: z.string() }).passthrough();

const chatRequestBody = z.object({
  conversationId: z.string().uuid(),
  message: z.object({
    id: z.string().min(1),
    role: z.literal("user"),
    parts: z.array(uiMessagePart).min(1),
  }),
});

function extractText(message: z.infer<typeof chatRequestBody>["message"]): string {
  return message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");
}

export async function POST(request: Request): Promise<Response> {
  const { userId, sessionClaims } = await auth();

  let actor;
  try {
    requireVerifiedSecondFactor(sessionClaims);
    actor = await requireRole(db, userId, ["owner", "admin", "staff", "read_only"]);
  } catch (err) {
    if (err instanceof UnauthenticatedError || err instanceof ForbiddenError || err instanceof MfaRequiredError) {
      return new Response("Not permitted.", { status: 401 });
    }
    throw err;
  }

  const parsed = chatRequestBody.safeParse(await request.json());
  if (!parsed.success) {
    return new Response("Invalid request.", { status: 400 });
  }

  const rateLimit = await checkChatRateLimit(db, actor.tenantId, actor.id);
  if (!rateLimit.allowed) {
    return new Response("Too many messages — slow down.", { status: 429 });
  }

  const [conversation] = await withTenant(db, actor.tenantId, (tx) =>
    tx
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, parsed.data.conversationId), eq(conversations.userId, actor.id)))
      .limit(1),
  );
  if (!conversation) {
    return new Response("Conversation not found.", { status: 404 });
  }

  const history = await withTenant(db, actor.tenantId, (tx) =>
    tx.select().from(messages).where(eq(messages.conversationId, conversation.id)).orderBy(messages.createdAt),
  );

  // Persisted up front, so the user's message survives even if the model call fails.
  await withTenant(db, actor.tenantId, (tx) =>
    tx.insert(messages).values({
      conversationId: conversation.id,
      tenantId: actor.tenantId,
      role: "user",
      content: extractText(parsed.data.message),
    }),
  );

  const [profile] = await withTenant(db, actor.tenantId, (tx) =>
    tx.select().from(ownerProfile).where(eq(ownerProfile.tenantId, actor.tenantId)).limit(1),
  );

  const model = resolveModel(profile?.selectedModel, env.AI_MODEL);
  const recentConversationsSummary = await getRecentConversationsSummary(
    db,
    actor.tenantId,
    actor.id,
    conversation.id,
  );
  const instructions = assembleSystemPrompt({
    ownerProfile: profile?.content ?? null,
    recentConversationsSummary,
  });

  return streamKimberlyReply({
    db,
    tenantId: actor.tenantId,
    conversationId: conversation.id,
    model,
    instructions,
    uiMessages: [...history.map(toUIMessage), parsed.data.message],
  });
}
