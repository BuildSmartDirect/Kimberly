import { conversations, withTenant } from "@kimberly/db";
import { and, desc, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { getCurrentUserOrRedirect } from "@/lib/auth-context";

import { ConversationSidebar } from "./conversation-sidebar";

export default async function ChatLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUserOrRedirect(["owner", "admin", "staff", "read_only"]);

  const userConversations = await withTenant(db, user.tenantId, (tx) =>
    tx
      .select({ id: conversations.id, title: conversations.title })
      .from(conversations)
      .where(and(eq(conversations.userId, user.id), eq(conversations.archived, false)))
      .orderBy(desc(conversations.updatedAt)),
  );

  return (
    <div className="flex gap-6">
      <ConversationSidebar conversations={userConversations} />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
