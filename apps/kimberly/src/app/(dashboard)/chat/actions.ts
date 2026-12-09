"use server";

import { auth } from "@clerk/nextjs/server";
import {
  ForbiddenError,
  MfaRequiredError,
  requireRole,
  requireVerifiedSecondFactor,
  type Role,
  UnauthenticatedError,
} from "@kimberly/auth";
import { conversations, withTenant } from "@kimberly/db";
import { and, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { db } from "@/lib/db";

export type ChatActionResult = { ok: true } | { ok: false; error: string };

// Any signed-in role can manage their own conversations — this is the user's
// own data, not an admin action.
const ALLOWED_ROLES: Role[] = ["owner", "admin", "staff", "read_only"];

async function requireActor() {
  const { userId, sessionClaims } = await auth();
  requireVerifiedSecondFactor(sessionClaims);
  return requireRole(db, userId, ALLOWED_ROLES);
}

async function withActor<T>(fn: (actor: Awaited<ReturnType<typeof requireActor>>) => Promise<T>): Promise<T | { ok: false; error: string }> {
  try {
    const actor = await requireActor();
    return await fn(actor);
  } catch (err) {
    if (err instanceof UnauthenticatedError || err instanceof ForbiddenError || err instanceof MfaRequiredError) {
      return { ok: false, error: "Not permitted." };
    }
    throw err;
  }
}

export async function createConversationAction(): Promise<void> {
  const result = await withActor(async (actor) => {
    const [conversation] = await withTenant(db, actor.tenantId, (tx) =>
      tx.insert(conversations).values({ tenantId: actor.tenantId, userId: actor.id }).returning(),
    );
    return { ok: true as const, conversationId: conversation!.id };
  });

  if ("conversationId" in result) redirect(`/chat/${result.conversationId}`);
}

const renameConversationInput = z.object({
  conversationId: z.string().uuid(),
  title: z.string().trim().min(1).max(200),
});

export async function renameConversationAction(formData: FormData): Promise<ChatActionResult> {
  const parsed = renameConversationInput.safeParse({
    conversationId: formData.get("conversationId"),
    title: formData.get("title"),
  });
  if (!parsed.success) return { ok: false, error: "Enter a valid title." };

  const result = await withActor(async (actor) => {
    await withTenant(db, actor.tenantId, (tx) =>
      tx
        .update(conversations)
        .set({ title: parsed.data.title })
        .where(and(eq(conversations.id, parsed.data.conversationId), eq(conversations.userId, actor.id))),
    );
    return { ok: true as const };
  });

  revalidatePath("/chat");
  return result;
}

const archiveConversationInput = z.object({
  conversationId: z.string().uuid(),
  archived: z.coerce.boolean(),
});

export async function setConversationArchivedAction(formData: FormData): Promise<ChatActionResult> {
  const parsed = archiveConversationInput.safeParse({
    conversationId: formData.get("conversationId"),
    archived: formData.get("archived"),
  });
  if (!parsed.success) return { ok: false, error: "Invalid request." };

  const result = await withActor(async (actor) => {
    await withTenant(db, actor.tenantId, (tx) =>
      tx
        .update(conversations)
        .set({ archived: parsed.data.archived })
        .where(and(eq(conversations.id, parsed.data.conversationId), eq(conversations.userId, actor.id))),
    );
    return { ok: true as const };
  });

  revalidatePath("/chat");
  return result;
}
