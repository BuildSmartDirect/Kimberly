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

const renameTenantInput = z.object({
  name: z.string().trim().min(1).max(200),
});

export type RenameTenantResult = { ok: true } | { ok: false; error: string };

/**
 * Settings pages are not stateless placeholders in Phase 1 — renaming the
 * tenant is the one real owner/admin action that exists this phase, so it's
 * what proves writeAudit() actually runs for a "settings change", per the
 * phase's own test requirement.
 */
export async function renameTenantAction(formData: FormData): Promise<RenameTenantResult> {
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

  const parsed = renameTenantInput.safeParse({ name: formData.get("name") });
  if (!parsed.success) {
    return { ok: false, error: "Enter a valid name." };
  }

  const [before] = await db.select().from(tenants).where(eq(tenants.id, actor.tenantId)).limit(1);
  const previousName = before?.name ?? null;

  await db.update(tenants).set({ name: parsed.data.name }).where(eq(tenants.id, actor.tenantId));

  await writeAudit(db, {
    tenantId: actor.tenantId,
    actorUserId: actor.id,
    action: "tenant.rename",
    target: `tenant:${actor.tenantId}`,
    inputsSummary: { from: previousName, to: parsed.data.name },
    result: "success",
  });

  revalidatePath("/settings");
  return { ok: true };
}

const updateOwnerProfileInput = z.object({
  content: z.string().max(20_000),
});

export type UpdateOwnerProfileResult = { ok: true } | { ok: false; error: string };

export async function updateOwnerProfileAction(formData: FormData): Promise<UpdateOwnerProfileResult> {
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

  const parsed = updateOwnerProfileInput.safeParse({ content: formData.get("content") });
  if (!parsed.success) {
    return { ok: false, error: "Profile text is too long." };
  }

  await withTenant(db, actor.tenantId, (tx) =>
    tx
      .insert(ownerProfile)
      .values({ tenantId: actor.tenantId, content: parsed.data.content, updatedByUserId: actor.id })
      .onConflictDoUpdate({
        target: ownerProfile.tenantId,
        set: { content: parsed.data.content, updatedByUserId: actor.id, updatedAt: new Date() },
      }),
  );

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
