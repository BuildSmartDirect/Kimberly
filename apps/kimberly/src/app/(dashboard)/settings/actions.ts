"use server";

import { auth } from "@clerk/nextjs/server";
import {
  ForbiddenError,
  MfaRequiredError,
  requireRole,
  requireVerifiedSecondFactor,
  UnauthenticatedError,
} from "@kimberly/auth";
import { tenants } from "@kimberly/db";
import { writeAudit } from "@kimberly/logger";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";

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
