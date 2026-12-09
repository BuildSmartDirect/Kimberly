import { conversations, messages, withTenant } from "@kimberly/db";
import { and, eq } from "drizzle-orm";
import { notFound } from "next/navigation";

import { toUIMessage } from "@/brain/chat";
import { db } from "@/lib/db";
import { getCurrentUserOrRedirect } from "@/lib/auth-context";

import { ChatClient } from "../chat-client";

export default async function ConversationPage({
  params,
}: {
  params: Promise<{ conversationId: string }>;
}) {
  const { conversationId } = await params;
  const user = await getCurrentUserOrRedirect(["owner", "admin", "staff", "read_only"]);

  const [conversation] = await withTenant(db, user.tenantId, (tx) =>
    tx
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, conversationId), eq(conversations.userId, user.id)))
      .limit(1),
  );
  if (!conversation) notFound();

  const history = await withTenant(db, user.tenantId, (tx) =>
    tx.select().from(messages).where(eq(messages.conversationId, conversation.id)).orderBy(messages.createdAt),
  );

  return <ChatClient conversationId={conversation.id} initialMessages={history.map(toUIMessage)} />;
}
