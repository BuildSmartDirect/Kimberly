"use server";

import { auth } from "@clerk/nextjs/server";
import {
  buildTotpUri,
  createStepUpCookieValue,
  decryptSecret,
  encryptSecret,
  findMatchingRecoveryCode,
  ForbiddenError,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  requireRole,
  roleRequiresMfa,
  UnauthenticatedError,
  verifyTotpCode,
} from "@kimberly/auth";
import { mfaCredentials, withTenant } from "@kimberly/db";
import { writeAudit } from "@kimberly/logger";
import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { z } from "zod";

import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { STEP_UP_COOKIE_NAME } from "@/lib/mfa-step-up";

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;

async function requireMfaEligibleActor() {
  const { userId } = await auth();
  const actor = await requireRole(db, userId, ["owner", "admin"]);
  // Defense in depth: these actions only make sense for roles MFA applies
  // to. requireRole already restricted to owner/admin above, but this keeps
  // the invariant explicit if that allow-list ever changes.
  if (!roleRequiresMfa(actor.role)) throw new ForbiddenError();
  return actor;
}

async function setStepUpCookie(): Promise<void> {
  const { sessionId } = await auth();
  if (!sessionId) return;
  const value = createStepUpCookieValue(sessionId, env.MFA_STEP_UP_SECRET);
  (await cookies()).set(STEP_UP_COOKIE_NAME, value, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: 12 * 60 * 60,
  });
}

function isLocked(lockedUntil: Date | null): boolean {
  return !!lockedUntil && lockedUntil.getTime() > Date.now();
}

/**
 * Ensures a pending (not-yet-enabled) MFA credential row exists for this
 * user and returns what's needed to render the QR code. Idempotent via
 * onConflictDoNothing — safe even if called more than once (e.g. a
 * re-render), since mfaCredentials.userId is unique.
 */
export async function enrollMfaAction(): Promise<{ otpauthUri: string; secretBase32: string }> {
  const actor = await requireMfaEligibleActor();

  const secretBase32 = generateTotpSecret();
  await withTenant(db, actor.tenantId, (tx) =>
    tx
      .insert(mfaCredentials)
      .values({
        tenantId: actor.tenantId,
        userId: actor.id,
        encryptedSecret: encryptSecret(secretBase32, env.MFA_SECRET_ENCRYPTION_KEY),
      })
      .onConflictDoNothing({ target: mfaCredentials.userId }),
  );

  const [row] = await withTenant(db, actor.tenantId, (tx) =>
    tx.select().from(mfaCredentials).where(eq(mfaCredentials.userId, actor.id)).limit(1),
  );
  if (!row) throw new Error("Failed to create MFA enrollment row.");

  const existingSecret = decryptSecret(row.encryptedSecret, env.MFA_SECRET_ENCRYPTION_KEY);
  return { otpauthUri: buildTotpUri(existingSecret, actor.email), secretBase32: existingSecret };
}

const codeInput = z.object({ code: z.string().trim().min(1).max(32) });

export type ConfirmEnrollmentResult = { ok: true; recoveryCodes: string[] } | { ok: false; error: string };

export async function confirmMfaEnrollmentAction(formData: FormData): Promise<ConfirmEnrollmentResult> {
  let actor;
  try {
    actor = await requireMfaEligibleActor();
  } catch (err) {
    if (err instanceof UnauthenticatedError || err instanceof ForbiddenError) {
      return { ok: false, error: "Not permitted." };
    }
    throw err;
  }

  const parsed = codeInput.safeParse({ code: formData.get("code") });
  if (!parsed.success) return { ok: false, error: "Enter the 6-digit code from your authenticator app." };

  const [row] = await withTenant(db, actor.tenantId, (tx) =>
    tx.select().from(mfaCredentials).where(eq(mfaCredentials.userId, actor.id)).limit(1),
  );
  if (!row) return { ok: false, error: "Start enrollment again." };
  if (row.enabledAt) return { ok: false, error: "MFA is already enabled." };
  if (isLocked(row.lockedUntil)) return { ok: false, error: "Too many attempts. Try again later." };

  const secret = decryptSecret(row.encryptedSecret, env.MFA_SECRET_ENCRYPTION_KEY);
  const valid = verifyTotpCode(secret, parsed.data.code);

  if (!valid) {
    const failedAttempts = row.failedAttempts + 1;
    const lockedUntil =
      failedAttempts >= MAX_FAILED_ATTEMPTS ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000) : null;
    await withTenant(db, actor.tenantId, (tx) =>
      tx.update(mfaCredentials).set({ failedAttempts, lockedUntil }).where(eq(mfaCredentials.userId, actor.id)),
    );
    return { ok: false, error: "That code didn't match. Try again." };
  }

  const recoveryCodes = generateRecoveryCodes();
  await withTenant(db, actor.tenantId, (tx) =>
    tx
      .update(mfaCredentials)
      .set({
        enabledAt: new Date(),
        recoveryCodesHashed: recoveryCodes.map(hashRecoveryCode),
        failedAttempts: 0,
        lockedUntil: null,
        updatedAt: new Date(),
      })
      .where(eq(mfaCredentials.userId, actor.id)),
  );

  await writeAudit(db, {
    tenantId: actor.tenantId,
    actorUserId: actor.id,
    action: "mfa.enabled",
    target: `user:${actor.id}`,
    result: "success",
  });

  await setStepUpCookie();
  return { ok: true, recoveryCodes };
}

export type VerifyStepUpResult = { ok: true } | { ok: false; error: string };

export async function verifyTotpStepUpAction(formData: FormData): Promise<VerifyStepUpResult> {
  let actor;
  try {
    actor = await requireMfaEligibleActor();
  } catch (err) {
    if (err instanceof UnauthenticatedError || err instanceof ForbiddenError) {
      return { ok: false, error: "Not permitted." };
    }
    throw err;
  }

  const parsed = codeInput.safeParse({ code: formData.get("code") });
  if (!parsed.success) return { ok: false, error: "Enter the 6-digit code from your authenticator app." };

  const [row] = await withTenant(db, actor.tenantId, (tx) =>
    tx.select().from(mfaCredentials).where(eq(mfaCredentials.userId, actor.id)).limit(1),
  );
  if (!row || !row.enabledAt) return { ok: false, error: "MFA isn't set up yet." };
  if (isLocked(row.lockedUntil)) return { ok: false, error: "Too many attempts. Try again later." };

  const secret = decryptSecret(row.encryptedSecret, env.MFA_SECRET_ENCRYPTION_KEY);
  const valid = verifyTotpCode(secret, parsed.data.code);

  if (!valid) {
    const failedAttempts = row.failedAttempts + 1;
    const lockedUntil =
      failedAttempts >= MAX_FAILED_ATTEMPTS ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000) : null;
    await withTenant(db, actor.tenantId, (tx) =>
      tx.update(mfaCredentials).set({ failedAttempts, lockedUntil }).where(eq(mfaCredentials.userId, actor.id)),
    );
    return { ok: false, error: "That code didn't match. Try again." };
  }

  await withTenant(db, actor.tenantId, (tx) =>
    tx
      .update(mfaCredentials)
      .set({ failedAttempts: 0, lockedUntil: null })
      .where(eq(mfaCredentials.userId, actor.id)),
  );
  await writeAudit(db, {
    tenantId: actor.tenantId,
    actorUserId: actor.id,
    action: "mfa.step_up_verified",
    target: `user:${actor.id}`,
    result: "success",
  });
  await setStepUpCookie();
  return { ok: true };
}

export async function verifyRecoveryCodeAction(formData: FormData): Promise<VerifyStepUpResult> {
  let actor;
  try {
    actor = await requireMfaEligibleActor();
  } catch (err) {
    if (err instanceof UnauthenticatedError || err instanceof ForbiddenError) {
      return { ok: false, error: "Not permitted." };
    }
    throw err;
  }

  const parsed = codeInput.safeParse({ code: formData.get("code") });
  if (!parsed.success) return { ok: false, error: "Enter one of your recovery codes." };

  const [row] = await withTenant(db, actor.tenantId, (tx) =>
    tx.select().from(mfaCredentials).where(eq(mfaCredentials.userId, actor.id)).limit(1),
  );
  if (!row || !row.enabledAt) return { ok: false, error: "MFA isn't set up yet." };
  if (isLocked(row.lockedUntil)) return { ok: false, error: "Too many attempts. Try again later." };

  const matchIndex = findMatchingRecoveryCode(parsed.data.code, row.recoveryCodesHashed);

  if (matchIndex === -1) {
    const failedAttempts = row.failedAttempts + 1;
    const lockedUntil =
      failedAttempts >= MAX_FAILED_ATTEMPTS ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000) : null;
    await withTenant(db, actor.tenantId, (tx) =>
      tx.update(mfaCredentials).set({ failedAttempts, lockedUntil }).where(eq(mfaCredentials.userId, actor.id)),
    );
    return { ok: false, error: "That recovery code didn't match." };
  }

  // Single-use: remove the matched code from storage.
  const remainingCodes = row.recoveryCodesHashed.filter((_, i) => i !== matchIndex);
  await withTenant(db, actor.tenantId, (tx) =>
    tx
      .update(mfaCredentials)
      .set({ recoveryCodesHashed: remainingCodes, failedAttempts: 0, lockedUntil: null })
      .where(eq(mfaCredentials.userId, actor.id)),
  );
  await writeAudit(db, {
    tenantId: actor.tenantId,
    actorUserId: actor.id,
    action: "mfa.recovery_code_used",
    target: `user:${actor.id}`,
    inputsSummary: { remainingRecoveryCodes: remainingCodes.length },
    result: "success",
  });
  await setStepUpCookie();
  return { ok: true };
}
