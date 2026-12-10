"use server";

import { auth } from "@clerk/nextjs/server";
import {
  ForbiddenError,
  MfaRequiredError,
  requireRole,
  requireVerifiedSecondFactor,
  UnauthenticatedError,
} from "@kimberly/auth";
import { ownerProfile, tenants, withTenant } from "@kimberly/db";
import { writeAudit } from "@kimberly/logger";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { AVAILABLE_MODELS } from "@/brain/models";
import { db } from "@/lib/db";

const updateBusinessInfoInput = z.object({
  name: z.string().trim().min(1).max(200),
  content: z.string().max(20_000),
});

export type UpdateBusinessInfoResult = { ok: true } | { ok: false; error: string };

/**
 * One form, one save: the tenant name and the owner's free-text profile are
 * both "business info" from the owner's point of view, so they share a
 * submit even though they're two different tables underneath. Each still
 * gets its own audit entry, and only for the fields that actually changed —
 * saving unrelated profile edits shouldn't also log a no-op "tenant.rename".
 */
export async function updateBusinessInfoAction(formData: FormData): Promise<UpdateBusinessInfoResult> {
  const { userId, sessionClaims } = await auth();

  // Only auth failures are reported as "Not permitted" — an unexpected error
  // past this point (a DB error, revalidatePath, etc.) must not be
  // mislabeled as a permission denial, so it isn't caught here.
  let actor;
  try {
    requireVerifiedSecondFactor(sessionClaims);
    actor = await requireRole(db, userId, ["owner", "admin"]);
  } catch (err) {
    if (err instanceof UnauthenticatedError || err instanceof ForbiddenError || err instanceof MfaRequiredError) {
      return { ok: false, error: "Not permitted." };
    }
    throw err;
  }

  const parsed = updateBusinessInfoInput.safeParse({
    name: formData.get("name"),
    content: formData.get("content"),
  });
  if (!parsed.success) {
    return { ok: false, error: "Enter a valid tenant name and profile text." };
  }

  const { previousName, previousContent } = await withTenant(db, actor.tenantId, async (tx) => {
    const [tenantRow] = await tx.select().from(tenants).where(eq(tenants.id, actor.tenantId)).limit(1);
    const [profileRow] = await tx
      .select()
      .from(ownerProfile)
      .where(eq(ownerProfile.tenantId, actor.tenantId))
      .limit(1);

    if (tenantRow?.name !== parsed.data.name) {
      await tx.update(tenants).set({ name: parsed.data.name }).where(eq(tenants.id, actor.tenantId));
    }

    await tx
      .insert(ownerProfile)
      .values({ tenantId: actor.tenantId, content: parsed.data.content, updatedByUserId: actor.id })
      .onConflictDoUpdate({
        target: ownerProfile.tenantId,
        set: { content: parsed.data.content, updatedByUserId: actor.id, updatedAt: new Date() },
      });

    return { previousName: tenantRow?.name ?? null, previousContent: profileRow?.content ?? "" };
  });

  if (previousName !== parsed.data.name) {
    await writeAudit(db, {
      tenantId: actor.tenantId,
      actorUserId: actor.id,
      action: "tenant.rename",
      target: `tenant:${actor.tenantId}`,
      inputsSummary: { from: previousName, to: parsed.data.name },
      result: "success",
    });
  }

  if (previousContent !== parsed.data.content) {
    // Never log the profile text itself, only its length — it may contain
    // sensitive business details.
    await writeAudit(db, {
      tenantId: actor.tenantId,
      actorUserId: actor.id,
      action: "settings.update",
      target: "settings:owner_profile",
      inputsSummary: { contentLength: parsed.data.content.length },
      result: "success",
    });
  }

  revalidatePath("/settings");
  return { ok: true };
}

const AVAILABLE_MODEL_IDS = AVAILABLE_MODELS.map((model) => model.id) as [string, ...string[]];
const updateModelInput = z.object({
  model: z.enum(AVAILABLE_MODEL_IDS),
});

export type UpdateModelResult = { ok: true } | { ok: false; error: string };

export async function updateModelAction(formData: FormData): Promise<UpdateModelResult> {
  const { userId, sessionClaims } = await auth();

  let actor;
  try {
    requireVerifiedSecondFactor(sessionClaims);
    actor = await requireRole(db, userId, ["owner", "admin"]);
  } catch (err) {
    if (err instanceof UnauthenticatedError || err instanceof ForbiddenError || err instanceof MfaRequiredError) {
      return { ok: false, error: "Not permitted." };
    }
    throw err;
  }

  const parsed = updateModelInput.safeParse({ model: formData.get("model") });
  if (!parsed.success) {
    return { ok: false, error: "Choose a valid model." };
  }

  const [before] = await withTenant(db, actor.tenantId, (tx) =>
    tx.select().from(ownerProfile).where(eq(ownerProfile.tenantId, actor.tenantId)).limit(1),
  );
  const previousModel = before?.selectedModel ?? null;

  await withTenant(db, actor.tenantId, (tx) =>
    tx
      .insert(ownerProfile)
      .values({ tenantId: actor.tenantId, selectedModel: parsed.data.model, updatedByUserId: actor.id })
      .onConflictDoUpdate({
        target: ownerProfile.tenantId,
        set: { selectedModel: parsed.data.model, updatedByUserId: actor.id, updatedAt: new Date() },
      }),
  );

  await writeAudit(db, {
    tenantId: actor.tenantId,
    actorUserId: actor.id,
    action: "settings.update",
    target: "settings:ai_model",
    inputsSummary: { from: previousModel, to: parsed.data.model },
    result: "success",
  });

  revalidatePath("/settings");
  return { ok: true };
}
